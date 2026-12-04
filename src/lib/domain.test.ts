import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWorkspaceChunks,
  canPerformAction,
  checkPlanEntitlement,
  computeBoardMetrics,
  createIdempotentEventProcessor,
  nextTaskKey,
  parseMentions,
  rankWorkspaceChunks,
} from './domain.ts';
import type { Comment, DomainEvent, Member, Task, Workspace } from '../types/teamboard.ts';

const members: Member[] = [
  {
    id: 'u-1',
    workspaceId: 'ws-1',
    name: 'Alex Rivera',
    handle: 'alex',
    email: 'alex@acme.dev',
    role: 'owner',
    title: 'Staff Architect',
    avatarUrl: '/a.jpg',
  },
  {
    id: 'u-2',
    workspaceId: 'ws-1',
    name: 'Maya Lin',
    handle: 'maya',
    email: 'maya@acme.dev',
    role: 'admin',
    title: 'Product Engineer',
    avatarUrl: '/m.jpg',
  },
];

const freeWorkspace: Workspace = {
  id: 'ws-free',
  name: 'Capstone Lab',
  slug: 'capstone-lab',
  plan: 'free',
  aiTokensUsed: 14000,
  aiTokenQuota: 15000,
  maxSeats: 4,
  maxBoards: 2,
  apiKeyPreview: 'tb_live_free...91a',
  webhookUrl: 'https://example.com/hook',
  githubRepo: 'team/capstone',
};

test('RBAC restricts billing and workspace deletion to owner', () => {
  assert.equal(canPerformAction('owner', 'manage_billing'), true);
  assert.equal(canPerformAction('admin', 'manage_billing'), false);
  assert.equal(canPerformAction('member', 'manage_billing'), false);
  assert.equal(canPerformAction('admin', 'create_board'), true);
  assert.equal(canPerformAction('member', 'create_board'), false);
  assert.equal(canPerformAction('member', 'edit_task'), true);
});

test('parseMentions extracts unique matching workspace members', () => {
  const hits = parseMentions('Hey @maya, please review with @alex and @maya!', members);
  assert.equal(hits.length, 2);
  assert.deepEqual(
    hits.map((m) => m.id),
    ['u-2', 'u-1'],
  );
});

test('checkPlanEntitlement enforces board and AI token limits', () => {
  assert.equal(checkPlanEntitlement(freeWorkspace, 'board', 1, 1).allowed, true);
  assert.equal(checkPlanEntitlement(freeWorkspace, 'board', 2, 1).allowed, false);
  assert.equal(checkPlanEntitlement(freeWorkspace, 'ai_tokens', 0, 500).allowed, true);
  assert.equal(checkPlanEntitlement(freeWorkspace, 'ai_tokens', 0, 1500).allowed, false);
});

test('rankWorkspaceChunks enforces strict multi-tenant isolation', () => {
  const tasks: Task[] = [
    {
      id: 't-1',
      workspaceId: 'ws-1',
      boardId: 'b-1',
      key: 'TB-101',
      title: 'Fix login OAuth refresh token bug',
      description: 'Decided to rotate refresh tokens on every exchange.',
      status: 'done',
      priority: 'high',
      assigneeId: 'u-1',
      dueDate: '2026-12-10',
      category: 'Security',
      order: 0,
      linkedPrs: [],
      updatedAt: '2026-12-01T10:00:00Z',
    },
    {
      id: 't-2',
      workspaceId: 'ws-other',
      boardId: 'b-2',
      key: 'CL-101',
      title: 'Login bug secret tenant note',
      description: 'Must never leak across tenant boundaries.',
      status: 'in_progress',
      priority: 'urgent',
      assigneeId: null,
      dueDate: '2026-12-02',
      category: 'Auth',
      order: 0,
      linkedPrs: [],
      updatedAt: '2026-12-01T10:00:00Z',
    },
  ];
  const comments: Comment[] = [];
  const chunksWs1 = buildWorkspaceChunks('ws-1', tasks, comments, []);
  const results = rankWorkspaceChunks('login OAuth bug', 'ws-1', chunksWs1, 5);
  assert.equal(results.length, 1);
  assert.equal(results[0].id, 't-1');
});

test('computeBoardMetrics calculates completion and overdue counts accurately', () => {
  const tasks: Task[] = [
    {
      id: 't-1',
      workspaceId: 'ws-1',
      boardId: 'b-1',
      key: 'TB-101',
      title: 'Done item',
      description: '',
      status: 'done',
      priority: 'medium',
      assigneeId: null,
      dueDate: '2026-12-01',
      category: 'Core',
      order: 0,
      linkedPrs: [],
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 't-2',
      workspaceId: 'ws-1',
      boardId: 'b-1',
      key: 'TB-102',
      title: 'Overdue item',
      description: '',
      status: 'in_progress',
      priority: 'urgent',
      assigneeId: null,
      dueDate: '2026-12-01',
      category: 'Core',
      order: 1,
      linkedPrs: [],
      updatedAt: '2026-12-01T00:00:00Z',
    },
  ];

  const metrics = computeBoardMetrics(tasks, '2026-12-04');
  assert.equal(metrics.total, 2);
  assert.equal(metrics.completionPct, 50);
  assert.equal(metrics.overdueCount, 1);
  assert.equal(metrics.byPriority.urgent, 1);
});

test('idempotent event processor rejects duplicate event deliveries', () => {
  const processor = createIdempotentEventProcessor();
  const evt: DomainEvent = {
    eventId: 'evt-abc',
    eventType: 'TaskCreated',
    workspaceId: 'ws-1',
    actorId: 'u-1',
    traceId: 'tr-1',
    status: 'processed',
    payloadSummary: 'Created TB-101',
    createdAt: '2026-12-04T00:00:00Z',
  };
  assert.equal(processor.process(evt).accepted, true);
  assert.equal(processor.process(evt).accepted, false);
  assert.equal(processor.size(), 1);
  assert.equal(nextTaskKey([], 'TB'), 'TB-101');
});
