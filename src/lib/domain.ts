import type {
  Comment,
  DomainEvent,
  Member,
  PlanTier,
  RagCitation,
  Role,
  Task,
  TaskPriority,
  TaskStatus,
  Workspace,
} from '../types/teamboard.ts';

export type RbacAction =
  | 'manage_billing'
  | 'manage_members'
  | 'delete_workspace'
  | 'create_board'
  | 'edit_task'
  | 'approve_ai_plan'
  | 'replay_dlq'
  | 'manage_api_keys';

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<RbacAction>> = {
  owner: new Set([
    'manage_billing',
    'manage_members',
    'delete_workspace',
    'create_board',
    'edit_task',
    'approve_ai_plan',
    'replay_dlq',
    'manage_api_keys',
  ]),
  admin: new Set([
    'manage_members',
    'create_board',
    'edit_task',
    'approve_ai_plan',
    'replay_dlq',
    'manage_api_keys',
  ]),
  member: new Set(['edit_task', 'approve_ai_plan']),
};

export function canPerformAction(role: Role, action: RbacAction): boolean {
  return ROLE_PERMISSIONS[role].has(action);
}

export function parseMentions(text: string, members: Member[]): Member[] {
  const matches = text.match(/@([a-zA-Z0-9._-]+)/g);
  if (!matches) return [];
  const seen = new Set<string>();
  const mentioned: Member[] = [];

  for (const raw of matches) {
    const token = raw.slice(1).toLowerCase();
    const match = members.find(
      (m) =>
        m.handle.toLowerCase() === token ||
        m.name.toLowerCase().split(' ')[0] === token,
    );
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      mentioned.push(match);
    }
  }
  return mentioned;
}

export interface EntitlementResult {
  allowed: boolean;
  reason?: string;
}

export function checkPlanEntitlement(
  workspace: Workspace,
  resource: 'board' | 'seat' | 'ai_tokens',
  currentUsage: number,
  delta = 1,
): EntitlementResult {
  if (resource === 'board') {
    if (currentUsage + delta > workspace.maxBoards) {
      return {
        allowed: false,
        reason: `Plan limit reached (${workspace.maxBoards} boards on ${workspace.plan.toUpperCase()} plan). Upgrade to Pro for unlimited boards.`,
      };
    }
    return { allowed: true };
  }

  if (resource === 'seat') {
    if (currentUsage + delta > workspace.maxSeats) {
      return {
        allowed: false,
        reason: `Seat limit reached (${workspace.maxSeats} seats on ${workspace.plan.toUpperCase()} plan).`,
      };
    }
    return { allowed: true };
  }

  if (workspace.aiTokensUsed + delta > workspace.aiTokenQuota) {
    return {
      allowed: false,
      reason: `Monthly AI token quota exhausted (${workspace.aiTokensUsed.toLocaleString()} / ${workspace.aiTokenQuota.toLocaleString()} tokens).`,
    };
  }
  return { allowed: true };
}

export function getPlanConfig(plan: PlanTier): {
  aiTokenQuota: number;
  maxSeats: number;
  maxBoards: number;
} {
  if (plan === 'pro') {
    return {
      aiTokenQuota: 250000,
      maxSeats: 25,
      maxBoards: 50,
    };
  }
  return {
    aiTokenQuota: 15000,
    maxSeats: 4,
    maxBoards: 2,
  };
}

export interface WorkspaceDocumentChunk {
  sourceType: 'task' | 'comment' | 'board';
  id: string;
  workspaceId: string;
  label: string;
  text: string;
}

const STOP_WORDS = new Set([
  'the',
  'is',
  'at',
  'which',
  'on',
  'a',
  'an',
  'and',
  'or',
  'to',
  'of',
  'in',
  'for',
  'with',
  'about',
  'what',
  'did',
  'we',
  'how',
  'why',
]);

function tokenize(input: string): string[] {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

export function buildWorkspaceChunks(
  workspaceId: string,
  tasks: Task[],
  comments: Comment[],
  boards: { id: string; workspaceId: string; name: string; description: string }[],
): WorkspaceDocumentChunk[] {
  const chunks: WorkspaceDocumentChunk[] = [];

  for (const board of boards) {
    if (board.workspaceId !== workspaceId) continue;
    chunks.push({
      sourceType: 'board',
      id: board.id,
      workspaceId,
      label: `Board: ${board.name}`,
      text: `${board.name}. ${board.description}`,
    });
  }

  for (const task of tasks) {
    if (task.workspaceId !== workspaceId) continue;
    chunks.push({
      sourceType: 'task',
      id: task.id,
      workspaceId,
      label: `${task.key}: ${task.title}`,
      text: `${task.key} ${task.title} [${task.status}, ${task.priority}, ${task.category}]. ${task.description}`,
    });
  }

  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  for (const comment of comments) {
    if (comment.workspaceId !== workspaceId) continue;
    const parent = taskMap.get(comment.taskId);
    chunks.push({
      sourceType: 'comment',
      id: comment.id,
      workspaceId,
      label: parent ? `Comment on ${parent.key}` : 'Task Comment',
      text: comment.body,
    });
  }

  return chunks;
}

export function rankWorkspaceChunks(
  query: string,
  workspaceId: string,
  chunks: WorkspaceDocumentChunk[],
  topK = 5,
): RagCitation[] {
  const queryTerms = tokenize(query);
  const scoped = chunks.filter((c) => c.workspaceId === workspaceId);

  const scored: RagCitation[] = scoped.map((chunk) => {
    const chunkTerms = tokenize(chunk.text);
    const termSet = new Set(chunkTerms);
    let hits = 0;
    for (const qt of queryTerms) {
      if (termSet.has(qt)) {
        hits += 2;
      } else if (chunkTerms.some((ct) => ct.includes(qt) || qt.includes(ct))) {
        hits += 1;
      }
    }
    const normalizedScore =
      queryTerms.length > 0 ? Math.min(0.99, hits / (queryTerms.length * 2)) : 0.1;

    return {
      sourceType: chunk.sourceType,
      id: chunk.id,
      label: chunk.label,
      excerpt: chunk.text.slice(0, 180),
      score: Number(normalizedScore.toFixed(2)),
    };
  });

  return scored
    .filter((s) => s.score > 0 || queryTerms.length === 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export interface BoardMetrics {
  total: number;
  byStatus: Record<TaskStatus, number>;
  byPriority: Record<TaskPriority, number>;
  completionPct: number;
  overdueCount: number;
}

export function computeBoardMetrics(
  tasks: Task[],
  referenceDateIso = new Date().toISOString().slice(0, 10),
): BoardMetrics {
  const byStatus: Record<TaskStatus, number> = {
    backlog: 0,
    in_progress: 0,
    in_review: 0,
    done: 0,
  };
  const byPriority: Record<TaskPriority, number> = {
    urgent: 0,
    high: 0,
    medium: 0,
    low: 0,
  };

  let overdueCount = 0;
  for (const task of tasks) {
    byStatus[task.status] += 1;
    byPriority[task.priority] += 1;
    if (task.status !== 'done' && task.dueDate && task.dueDate < referenceDateIso) {
      overdueCount += 1;
    }
  }

  const total = tasks.length;
  const completionPct = total === 0 ? 0 : Math.round((byStatus.done / total) * 100);

  return {
    total,
    byStatus,
    byPriority,
    completionPct,
    overdueCount,
  };
}

export function createIdempotentEventProcessor() {
  const processedIds = new Set<string>();

  return {
    process(event: DomainEvent): { accepted: boolean; reason?: string } {
      if (processedIds.has(event.eventId)) {
        return { accepted: false, reason: 'duplicate_event' };
      }
      processedIds.add(event.eventId);
      return { accepted: true };
    },
    size(): number {
      return processedIds.size;
    },
  };
}

export function nextTaskKey(tasks: Task[], prefix = 'TB'): string {
  let maxNum = 100;
  for (const t of tasks) {
    const match = t.key.match(/-(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `${prefix}-${maxNum + 1}`;
}
