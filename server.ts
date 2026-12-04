import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import * as Y from 'yjs';
import { GoogleGenAI, Type } from '@google/genai';
import { createInitialSeedData } from './src/server/seed.ts';
import {
  buildWorkspaceChunks,
  canPerformAction,
  checkPlanEntitlement,
  computeBoardMetrics,
  createIdempotentEventProcessor,
  getPlanConfig,
  nextTaskKey,
  parseMentions,
  rankWorkspaceChunks,
  type RbacAction,
} from './src/lib/domain.ts';
import type {
  BootstrapPayload,
  DomainEvent,
  PlanTier,
  PresenceUser,
  ProposedTask,
  Task,
  TaskPriority,
  TaskStatus,
} from './src/types/teamboard.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_FILE = path.join(__dirname, '.teamboard-data.json');
const PORT = 3000;

function loadStore(): BootstrapPayload {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as BootstrapPayload;
      if (parsed && Array.isArray(parsed.workspaces) && Array.isArray(parsed.tasks)) {
        return parsed;
      }
    }
  } catch {
    // Fall back to deterministic seed if corrupt
  }
  const seed = createInitialSeedData();
  fs.writeFileSync(DATA_FILE, JSON.stringify(seed, null, 2), 'utf-8');
  return seed;
}

const store: BootstrapPayload = loadStore();
const idempotency = createIdempotentEventProcessor();
for (const evt of store.events) {
  idempotency.process(evt);
}

let saveTimer: NodeJS.Timeout | null = null;
function persistStore() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf-8');
    } catch {
      // Ignore disk write contention in dev
    }
  }, 150);
}

// Server-side Yjs CRDT docs per task
const yjsDocs = new Map<string, Y.Doc>();

function getOrCreateYDoc(task: Task): Y.Doc {
  let doc = yjsDocs.get(task.id);
  if (doc) return doc;
  doc = new Y.Doc();
  if (task.yjsUpdateBase64) {
    try {
      Y.applyUpdate(doc, Buffer.from(task.yjsUpdateBase64, 'base64'));
    } catch {
      doc.getText('description').insert(0, task.description || '');
    }
  } else if (task.description) {
    doc.getText('description').insert(0, task.description);
  }
  task.yjsUpdateBase64 = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
  yjsDocs.set(task.id, doc);
  return doc;
}

for (const task of store.tasks) {
  getOrCreateYDoc(task);
}

function makeTraceId(): string {
  return `tr_${crypto.randomBytes(4).toString('hex')}`;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function getGenAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function recordRouteMetric(
  route: string,
  durationMs: number,
  isError: boolean,
  traceId: string,
) {
  let metric = store.metrics.find((m) => m.route === route);
  if (!metric) {
    metric = {
      route,
      requests: 0,
      errors: 0,
      avgLatencyMs: durationMs,
      lastTraceId: traceId,
    };
    store.metrics.unshift(metric);
  }
  metric.requests += 1;
  if (isError) metric.errors += 1;
  metric.avgLatencyMs = Math.round(
    (metric.avgLatencyMs * (metric.requests - 1) + durationMs) / metric.requests,
  );
  metric.lastTraceId = traceId;
}

function appendDomainEvent(evt: Omit<DomainEvent, 'eventId' | 'createdAt'>): DomainEvent {
  const full: DomainEvent = {
    ...evt,
    eventId: makeId('evt'),
    createdAt: new Date().toISOString(),
  };
  const check = idempotency.process(full);
  if (check.accepted) {
    store.events.unshift(full);
    if (store.events.length > 60) store.events.length = 60;
  }
  return full;
}

function appendAuditLog(workspaceId: string, actorId: string, action: string, target: string) {
  store.auditLogs.unshift({
    id: makeId('aud'),
    workspaceId,
    actorId,
    action,
    target,
    createdAt: new Date().toISOString(),
  });
  if (store.auditLogs.length > 60) store.auditLogs.length = 60;
}

function requireActorAndRbac(
  wsId: string,
  actorIdHeader: string | undefined,
  action: RbacAction,
) {
  const actor = store.members.find(
    (m) => m.workspaceId === wsId && m.id === actorIdHeader,
  );
  if (!actor) {
    return { ok: false as const, status: 403, error: 'Actor is not a member of this workspace.' };
  }
  if (!canPerformAction(actor.role, action)) {
    return {
      ok: false as const,
      status: 403,
      error: `Permission denied: role "${actor.role}" cannot perform "${action}".`,
    };
  }
  return { ok: true as const, actor };
}

// WebSocket state
interface WsClientMeta {
  ws: WebSocket;
  userId: string;
  name: string;
  avatarUrl: string;
  workspaceId: string;
  activeTaskId: string | null;
}
const clients = new Map<WebSocket, WsClientMeta>();

function broadcastPresence(workspaceId: string) {
  const active: PresenceUser[] = [];
  for (const meta of clients.values()) {
    if (meta.workspaceId === workspaceId) {
      active.push({
        userId: meta.userId,
        name: meta.name,
        avatarUrl: meta.avatarUrl,
        workspaceId: meta.workspaceId,
        activeTaskId: meta.activeTaskId,
      });
    }
  }
  const msg = JSON.stringify({ type: 'presence:list', workspaceId, users: active });
  for (const meta of clients.values()) {
    if (meta.workspaceId === workspaceId && meta.ws.readyState === WebSocket.OPEN) {
      meta.ws.send(msg);
    }
  }
}

function broadcastWorkspaceSync(workspaceId: string, reason: string) {
  const payload = JSON.stringify({ type: 'workspace:sync', workspaceId, reason });
  for (const meta of clients.values()) {
    if (meta.workspaceId === workspaceId && meta.ws.readyState === WebSocket.OPEN) {
      meta.ws.send(payload);
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Tracing & API Gateway Telemetry Middleware
  app.use('/api', (req, res, next) => {
    const start = Date.now();
    const traceId = makeTraceId();
    res.setHeader('x-trace-id', traceId);
    (req as express.Request & { traceId?: string }).traceId = traceId;

    res.on('finish', () => {
      const routePath = `${req.method} ${req.baseUrl}${req.route?.path || req.path}`;
      recordRouteMetric(routePath, Date.now() - start, res.statusCode >= 400, traceId);
    });
    next();
  });

  app.get('/api/bootstrap', (_req, res) => {
    res.json(store);
  });

  app.post('/api/workspaces/:wsId/boards', (req, res) => {
    const { wsId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'create_board');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const currentBoardCount = store.boards.filter((b) => b.workspaceId === wsId).length;
    const entitlement = checkPlanEntitlement(workspace, 'board', currentBoardCount, 1);
    if (!entitlement.allowed) {
      return res.status(402).json({ error: entitlement.reason });
    }

    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    if (!name) return res.status(400).json({ error: 'Board name is required.' });

    const board = {
      id: makeId('b'),
      workspaceId: wsId,
      name,
      description: description || 'Workspace sprint board.',
    };
    store.boards.push(board);
    appendAuditLog(wsId, auth.actor.id, 'board.created', board.name);
    appendDomainEvent({
      eventType: 'TaskUpdated',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Created board "${board.name}"`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'board_created');
    return res.status(201).json(board);
  });

  app.post('/api/workspaces/:wsId/tasks', (req, res) => {
    const { wsId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'edit_task');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Task title is required.' });

    const boardId = String(req.body?.boardId || '');
    const board = store.boards.find((b) => b.id === boardId && b.workspaceId === wsId);
    if (!board) return res.status(404).json({ error: 'Board not found in this workspace.' });

    const status = (req.body?.status || 'backlog') as TaskStatus;
    const priority = (req.body?.priority || 'medium') as TaskPriority;
    const description = String(req.body?.description || '').trim();
    const category = String(req.body?.category || 'General').trim() || 'General';
    const dueDate = String(req.body?.dueDate || '2026-12-18');
    const assigneeId = req.body?.assigneeId ? String(req.body.assigneeId) : null;

    const wsTasks = store.tasks.filter((t) => t.workspaceId === wsId);
    const prefix = wsId === 'ws-capstone' ? 'CAP' : 'TB';
    const task: Task = {
      id: makeId('t'),
      workspaceId: wsId,
      boardId: board.id,
      key: nextTaskKey(wsTasks, prefix),
      title,
      description,
      status,
      priority,
      assigneeId,
      dueDate,
      category,
      order: wsTasks.filter((t) => t.boardId === board.id && t.status === status).length,
      linkedPrs: [],
      updatedAt: new Date().toISOString(),
    };

    const yDoc = getOrCreateYDoc(task);
    task.yjsUpdateBase64 = Buffer.from(Y.encodeStateAsUpdate(yDoc)).toString('base64');

    store.tasks.push(task);
    appendDomainEvent({
      eventType: 'TaskCreated',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Created ${task.key}: ${task.title}`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'task_created');
    return res.status(201).json(task);
  });

  app.patch('/api/workspaces/:wsId/tasks/:taskId', (req, res) => {
    const { wsId, taskId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'edit_task');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const task = store.tasks.find((t) => t.id === taskId && t.workspaceId === wsId);
    if (!task) return res.status(404).json({ error: 'Task not found in workspace.' });

    const prevStatus = task.status;
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      task.title = req.body.title.trim();
    }
    if (typeof req.body?.description === 'string' && req.body.description !== task.description) {
      task.description = req.body.description;
      const yDoc = getOrCreateYDoc(task);
      yDoc.transact(() => {
        const yText = yDoc.getText('description');
        yText.delete(0, yText.length);
        yText.insert(0, task.description);
      });
      task.yjsUpdateBase64 = Buffer.from(Y.encodeStateAsUpdate(yDoc)).toString('base64');
    }
    if (req.body?.status) task.status = req.body.status as TaskStatus;
    if (req.body?.priority) task.priority = req.body.priority as TaskPriority;
    if (req.body?.assigneeId !== undefined) task.assigneeId = req.body.assigneeId;
    if (typeof req.body?.dueDate === 'string') task.dueDate = req.body.dueDate;
    if (typeof req.body?.category === 'string') task.category = req.body.category;
    if (typeof req.body?.order === 'number') task.order = req.body.order;
    task.updatedAt = new Date().toISOString();

    const moved = prevStatus !== task.status;
    appendDomainEvent({
      eventType: moved ? 'TaskMoved' : 'TaskUpdated',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: moved
        ? `Moved ${task.key} from ${prevStatus} to ${task.status}`
        : `Updated ${task.key}`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'task_updated');
    return res.json(task);
  });

  app.delete('/api/workspaces/:wsId/tasks/:taskId', (req, res) => {
    const { wsId, taskId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'edit_task');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const idx = store.tasks.findIndex((t) => t.id === taskId && t.workspaceId === wsId);
    if (idx === -1) return res.status(404).json({ error: 'Task not found.' });

    const [removed] = store.tasks.splice(idx, 1);
    yjsDocs.delete(taskId);
    appendDomainEvent({
      eventType: 'TaskDeleted',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Deleted ${removed.key}: ${removed.title}`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'task_deleted');
    return res.json({ deletedId: taskId });
  });

  app.post('/api/workspaces/:wsId/tasks/:taskId/comments', (req, res) => {
    const { wsId, taskId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'edit_task');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const task = store.tasks.find((t) => t.id === taskId && t.workspaceId === wsId);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'Comment text is required.' });

    const wsMembers = store.members.filter((m) => m.workspaceId === wsId);
    const mentioned = parseMentions(body, wsMembers);

    const comment = {
      id: makeId('c'),
      workspaceId: wsId,
      taskId: task.id,
      authorId: auth.actor.id,
      body,
      mentions: mentioned.map((m) => m.id),
      createdAt: new Date().toISOString(),
    };
    store.comments.push(comment);

    for (const target of mentioned) {
      store.notifications.unshift({
        id: makeId('n'),
        workspaceId: wsId,
        recipientId: target.id,
        actorId: auth.actor.id,
        taskId: task.id,
        taskKey: task.key,
        message: `${auth.actor.name} mentioned you on ${task.key}: ${body.slice(0, 72)}`,
        read: false,
        createdAt: comment.createdAt,
      });
    }

    appendDomainEvent({
      eventType: 'CommentAdded',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary:
        mentioned.length > 0
          ? `Comment on ${task.key} notifying ${mentioned.map((m) => `@${m.handle}`).join(', ')}`
          : `Comment added to ${task.key}`,
    });

    persistStore();
    broadcastWorkspaceSync(wsId, 'comment_added');
    return res.status(201).json(comment);
  });

  app.post('/api/workspaces/:wsId/notifications/read-all', (req, res) => {
    const { wsId } = req.params;
    const actorId = req.header('x-actor-id');
    for (const n of store.notifications) {
      if (n.workspaceId === wsId && (!actorId || n.recipientId === actorId)) {
        n.read = true;
      }
    }
    persistStore();
    broadcastWorkspaceSync(wsId, 'notifications_read');
    return res.json({ ok: true });
  });

  app.post('/api/workspaces/:wsId/billing/plan', (req, res) => {
    const { wsId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'manage_billing');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const plan = req.body?.plan as PlanTier;
    if (plan !== 'free' && plan !== 'pro') {
      return res.status(400).json({ error: 'Invalid plan tier.' });
    }

    const cfg = getPlanConfig(plan);
    workspace.plan = plan;
    workspace.aiTokenQuota = cfg.aiTokenQuota;
    workspace.maxSeats = cfg.maxSeats;
    workspace.maxBoards = cfg.maxBoards;

    appendAuditLog(wsId, auth.actor.id, 'billing.plan.updated', `Switched to ${plan.toUpperCase()}`);
    appendDomainEvent({
      eventType: 'BillingPlanChanged',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Workspace plan updated to ${plan.toUpperCase()}`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'billing_updated');
    return res.json(workspace);
  });

  app.post('/api/workspaces/:wsId/integrations/api-key/rotate', (req, res) => {
    const { wsId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'manage_api_keys');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const head = crypto.randomBytes(2).toString('hex');
    const tail = crypto.randomBytes(2).toString('hex');
    workspace.apiKeyPreview = `tb_live_${head}...${tail}`;
    appendAuditLog(wsId, auth.actor.id, 'security.api_key.rotated', workspace.apiKeyPreview);
    appendDomainEvent({
      eventType: 'ApiKeyRotated',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Rotated workspace API key (${workspace.apiKeyPreview})`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'api_key_rotated');
    return res.json({ apiKeyPreview: workspace.apiKeyPreview });
  });

  app.post('/api/workspaces/:wsId/integrations/github-pr', (req, res) => {
    const { wsId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'edit_task');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const taskId = String(req.body?.taskId || '');
    const title = String(req.body?.title || '').trim();
    const branch = String(req.body?.branch || 'feat/update').trim();
    const prNumber = Number(req.body?.number || Math.floor(430 + Math.random() * 60));
    if (!title) return res.status(400).json({ error: 'PR title is required.' });

    const task = store.tasks.find((t) => t.id === taskId && t.workspaceId === wsId);
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const workspace = store.workspaces.find((w) => w.id === wsId);
    const pr = {
      id: makeId('pr'),
      number: prNumber,
      title,
      branch,
      status: 'open' as const,
      url: `https://github.com/${workspace?.githubRepo || 'acme/repo'}/pull/${prNumber}`,
    };
    task.linkedPrs.push(pr);
    appendDomainEvent({
      eventType: 'GitHubPrLinked',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Linked PR #${pr.number} to ${task.key}`,
    });
    persistStore();
    broadcastWorkspaceSync(wsId, 'github_pr_linked');
    return res.status(201).json(pr);
  });

  app.post('/api/workspaces/:wsId/events/replay-dlq', (req, res) => {
    const { wsId } = req.params;
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'replay_dlq');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    let replayed = 0;
    for (const evt of store.events) {
      if (evt.workspaceId === wsId && evt.status === 'dlq') {
        evt.status = 'processed';
        evt.payloadSummary = `${evt.payloadSummary} [Replayed cleanly]`;
        replayed += 1;
      }
    }
    appendAuditLog(wsId, auth.actor.id, 'events.dlq.replayed', `${replayed} events recovered`);
    persistStore();
    broadcastWorkspaceSync(wsId, 'dlq_replayed');
    return res.json({ replayed });
  });

  app.post('/api/workspaces/:wsId/system/circuit-breaker', (req, res) => {
    const { wsId } = req.params;
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'replay_dlq');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    store.circuitBreakerOpen = Boolean(req.body?.open);
    appendAuditLog(
      wsId,
      auth.actor.id,
      'resilience.circuit_breaker.toggled',
      `AI circuit breaker ${store.circuitBreakerOpen ? 'OPEN' : 'CLOSED'}`,
    );
    persistStore();
    broadcastWorkspaceSync(wsId, 'circuit_breaker_toggled');
    return res.json({ circuitBreakerOpen: store.circuitBreakerOpen });
  });

  // --- REAL SERVER-SIDE GEMINI AI ENDPOINTS ---

  app.post('/api/workspaces/:wsId/ai/generate-tasks', async (req, res) => {
    const { wsId } = req.params;
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    if (store.circuitBreakerOpen) {
      return res.status(503).json({
        error:
          'AI Service Circuit Breaker is OPEN. Core Kanban boards and CRDT collaboration remain fully operational.',
      });
    }

    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'edit_task');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const entitlement = checkPlanEntitlement(workspace, 'ai_tokens', 0, 800);
    if (!entitlement.allowed) return res.status(402).json({ error: entitlement.reason });

    const brief = String(req.body?.brief || '').trim();
    if (!brief) return res.status(400).json({ error: 'Please provide a feature brief.' });

    try {
      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Break down the following engineering brief into 3 to 5 actionable Kanban tasks with realistic priorities, categories, due dates (after 2026-12-05 in YYYY-MM-DD), and a brief rationale.\n\nBrief:\n${brief}`,
        config: {
          systemInstruction:
            'You are a staff engineering project planner. Return concise, concrete engineering tasks.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                priority: { type: Type.STRING },
                dueDate: { type: Type.STRING },
                status: { type: Type.STRING },
                category: { type: Type.STRING },
                rationale: { type: Type.STRING },
              },
              required: ['title', 'priority', 'dueDate', 'status', 'category', 'rationale'],
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '[]').trim()) as Array<Record<string, string>>;
      const allowedPriorities: TaskPriority[] = ['urgent', 'high', 'medium', 'low'];
      const allowedStatuses: TaskStatus[] = ['backlog', 'in_progress', 'in_review', 'done'];

      const proposals: ProposedTask[] = parsed.slice(0, 6).map((item) => ({
        title: String(item.title || 'Untitled engineering task').slice(0, 110),
        priority: allowedPriorities.includes(item.priority as TaskPriority)
          ? (item.priority as TaskPriority)
          : 'medium',
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate || '') ? item.dueDate : '2026-12-16',
        status: allowedStatuses.includes(item.status as TaskStatus)
          ? (item.status as TaskStatus)
          : 'backlog',
        category: String(item.category || 'Engineering').slice(0, 24),
        rationale: String(item.rationale || 'Generated from sprint specification.'),
      }));

      const tokensUsed = response.usageMetadata?.totalTokenCount ?? 640;
      workspace.aiTokensUsed += tokensUsed;
      persistStore();
      broadcastWorkspaceSync(wsId, 'ai_usage_updated');

      return res.json({ proposals, tokensUsed, aiTokensUsed: workspace.aiTokensUsed });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini request failed.';
      return res.status(502).json({ error: msg });
    }
  });

  app.post('/api/workspaces/:wsId/ai/approve-tasks', (req, res) => {
    const { wsId } = req.params;
    const traceId = (req as express.Request & { traceId?: string }).traceId || makeTraceId();
    const auth = requireActorAndRbac(wsId, req.header('x-actor-id'), 'approve_ai_plan');
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const boardId = String(req.body?.boardId || '');
    const board = store.boards.find((b) => b.id === boardId && b.workspaceId === wsId);
    if (!board) return res.status(404).json({ error: 'Target board not found.' });

    const items = Array.isArray(req.body?.tasks) ? (req.body.tasks as ProposedTask[]) : [];
    if (items.length === 0) return res.status(400).json({ error: 'No tasks selected.' });

    const created: Task[] = [];
    const prefix = wsId === 'ws-capstone' ? 'CAP' : 'TB';

    for (const item of items) {
      const wsTasks = store.tasks.filter((t) => t.workspaceId === wsId);
      const task: Task = {
        id: makeId('t'),
        workspaceId: wsId,
        boardId: board.id,
        key: nextTaskKey(wsTasks, prefix),
        title: item.title,
        description: item.rationale,
        status: item.status || 'backlog',
        priority: item.priority || 'medium',
        assigneeId: auth.actor.id,
        dueDate: item.dueDate || '2026-12-16',
        category: item.category || 'Engineering',
        order: wsTasks.filter((t) => t.boardId === board.id && t.status === (item.status || 'backlog')).length,
        linkedPrs: [],
        updatedAt: new Date().toISOString(),
      };
      const yDoc = getOrCreateYDoc(task);
      task.yjsUpdateBase64 = Buffer.from(Y.encodeStateAsUpdate(yDoc)).toString('base64');
      store.tasks.push(task);
      created.push(task);
    }

    appendDomainEvent({
      eventType: 'AiPlanApproved',
      workspaceId: wsId,
      actorId: auth.actor.id,
      traceId,
      status: 'processed',
      payloadSummary: `Human-approved ${created.length} AI-planned tasks onto "${board.name}"`,
    });
    appendAuditLog(
      wsId,
      auth.actor.id,
      'ai.plan.approved',
      `${created.length} tasks added to ${board.name}`,
    );
    persistStore();
    broadcastWorkspaceSync(wsId, 'ai_plan_approved');
    return res.status(201).json({ created });
  });

  app.post('/api/workspaces/:wsId/ai/weekly-summary', async (req, res) => {
    const { wsId } = req.params;
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    if (store.circuitBreakerOpen) {
      return res.status(503).json({
        error:
          'AI Service Circuit Breaker is OPEN. Core board workflows continue running normally.',
      });
    }

    const entitlement = checkPlanEntitlement(workspace, 'ai_tokens', 0, 600);
    if (!entitlement.allowed) return res.status(402).json({ error: entitlement.reason });

    const boardId = String(req.body?.boardId || '');
    const board = store.boards.find((b) => b.id === boardId && b.workspaceId === wsId);
    const boardTasks = store.tasks.filter(
      (t) => t.workspaceId === wsId && (!boardId || t.boardId === boardId),
    );
    const metrics = computeBoardMetrics(boardTasks);

    const taskSnapshot = boardTasks
      .map((t) => `- ${t.key} [${t.status} | ${t.priority}]: ${t.title} (due ${t.dueDate})`)
      .join('\n');

    try {
      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Summarize weekly engineering progress for workspace "${workspace.name}" (board: "${board?.name || 'All Boards'}"). Completion: ${metrics.completionPct}% (${metrics.byStatus.done}/${metrics.total}), overdue: ${metrics.overdueCount}.\n\nTasks:\n${taskSnapshot}\n\nProvide 3 concise bullet points: Shipped/In Review, Active Risks/Blockers, and Recommended Next Focus.`,
        config: {
          systemInstruction:
            'You are a crisp engineering lead writing a factual weekly status brief based strictly on the provided tasks.',
        },
      });

      const tokensUsed = response.usageMetadata?.totalTokenCount ?? 480;
      workspace.aiTokensUsed += tokensUsed;
      persistStore();
      broadcastWorkspaceSync(wsId, 'ai_usage_updated');

      return res.json({
        summary: response.text ?? '',
        tokensUsed,
        aiTokensUsed: workspace.aiTokensUsed,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini summary request failed.';
      return res.status(502).json({ error: msg });
    }
  });

  app.post('/api/workspaces/:wsId/ai/rag-query', async (req, res) => {
    const { wsId } = req.params;
    const workspace = store.workspaces.find((w) => w.id === wsId);
    if (!workspace) return res.status(404).json({ error: 'Workspace not found.' });

    if (store.circuitBreakerOpen) {
      return res.status(503).json({
        error:
          'AI Service Circuit Breaker is OPEN. Workspace search & Kanban editing remain unaffected.',
      });
    }

    const entitlement = checkPlanEntitlement(workspace, 'ai_tokens', 0, 700);
    if (!entitlement.allowed) return res.status(402).json({ error: entitlement.reason });

    const query = String(req.body?.query || '').trim();
    if (!query) return res.status(400).json({ error: 'Question cannot be empty.' });

    const chunks = buildWorkspaceChunks(wsId, store.tasks, store.comments, store.boards);
    const citations = rankWorkspaceChunks(query, wsId, chunks, 5);
    const contextText =
      citations.length > 0
        ? citations.map((c, idx) => `[${idx + 1}] ${c.label}: ${c.excerpt}`).join('\n')
        : 'No matching records found in this workspace.';

    try {
      const ai = getGenAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Workspace: ${workspace.name}\nQuestion: ${query}\n\nRetrieved Workspace Context (tenant-isolated):\n${contextText}\n\nAnswer the question clearly using ONLY the retrieved context above, citing bracketed references like [1], [2]. If the context doesn't answer it, say so honestly.`,
        config: {
          systemInstruction:
            'You are a multi-tenant workspace RAG assistant. Never invent details outside the provided tenant context.',
        },
      });

      const tokensUsed = response.usageMetadata?.totalTokenCount ?? 550;
      workspace.aiTokensUsed += tokensUsed;
      persistStore();
      broadcastWorkspaceSync(wsId, 'ai_usage_updated');

      return res.json({
        answer: response.text ?? '',
        citations,
        tokensUsed,
        aiTokensUsed: workspace.aiTokensUsed,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini RAG request failed.';
      return res.status(502).json({ error: msg });
    }
  });

  // Frontend Vite / Dist Setup
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type: string;
          workspaceId?: string;
          userId?: string;
          name?: string;
          avatarUrl?: string;
          taskId?: string | null;
          updateBase64?: string;
          actorId?: string;
        };

        if (msg.type === 'presence:join' && msg.workspaceId && msg.userId) {
          clients.set(ws, {
            ws,
            workspaceId: msg.workspaceId,
            userId: msg.userId,
            name: msg.name || 'Teammate',
            avatarUrl: msg.avatarUrl || '',
            activeTaskId: msg.taskId ?? null,
          });
          broadcastPresence(msg.workspaceId);
          return;
        }

        if (msg.type === 'yjs:join' && msg.taskId) {
          const task = store.tasks.find((t) => t.id === msg.taskId);
          if (!task) return;
          const doc = getOrCreateYDoc(task);
          const stateBase64 = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
          ws.send(JSON.stringify({ type: 'yjs:state', taskId: task.id, updateBase64: stateBase64 }));
          const meta = clients.get(ws);
          if (meta) {
            meta.activeTaskId = task.id;
            broadcastPresence(meta.workspaceId);
          }
          return;
        }

        if (msg.type === 'yjs:leave') {
          const meta = clients.get(ws);
          if (meta) {
            meta.activeTaskId = null;
            broadcastPresence(meta.workspaceId);
          }
          return;
        }

        if (msg.type === 'yjs:update' && msg.taskId && msg.updateBase64) {
          const task = store.tasks.find((t) => t.id === msg.taskId);
          if (!task) return;
          const doc = getOrCreateYDoc(task);
          const updateBuf = Buffer.from(msg.updateBase64, 'base64');
          Y.applyUpdate(doc, new Uint8Array(updateBuf), 'remote');
          task.description = doc.getText('description').toString();
          task.yjsUpdateBase64 = Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64');
          task.updatedAt = new Date().toISOString();
          persistStore();

          const out = JSON.stringify({
            type: 'yjs:update',
            taskId: task.id,
            updateBase64: msg.updateBase64,
            actorId: msg.actorId,
          });
          for (const [peer, meta] of clients.entries()) {
            if (
              peer !== ws &&
              meta.workspaceId === task.workspaceId &&
              peer.readyState === WebSocket.OPEN
            ) {
              peer.send(out);
            }
          }
        }
      } catch {
        // Ignore malformed socket frames
      }
    });

    ws.on('close', () => {
      const meta = clients.get(ws);
      clients.delete(ws);
      if (meta) {
        broadcastPresence(meta.workspaceId);
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TeamBoard server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
