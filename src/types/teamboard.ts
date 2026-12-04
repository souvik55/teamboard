export type Role = 'owner' | 'admin' | 'member';

export type PlanTier = 'free' | 'pro';

export type TaskStatus = 'backlog' | 'in_progress' | 'in_review' | 'done';

export type TaskPriority = 'urgent' | 'high' | 'medium' | 'low';

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  plan: PlanTier;
  aiTokensUsed: number;
  aiTokenQuota: number;
  maxSeats: number;
  maxBoards: number;
  apiKeyPreview: string;
  webhookUrl: string;
  githubRepo: string;
}

export interface Member {
  id: string;
  workspaceId: string;
  name: string;
  handle: string;
  email: string;
  role: Role;
  title: string;
  avatarUrl: string;
}

export interface Board {
  id: string;
  workspaceId: string;
  name: string;
  description: string;
}

export interface LinkedPr {
  id: string;
  number: number;
  title: string;
  branch: string;
  status: 'open' | 'merged';
  url: string;
}

export interface Task {
  id: string;
  workspaceId: string;
  boardId: string;
  key: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  dueDate: string;
  category: string;
  order: number;
  linkedPrs: LinkedPr[];
  yjsUpdateBase64?: string;
  updatedAt: string;
}

export interface Comment {
  id: string;
  workspaceId: string;
  taskId: string;
  authorId: string;
  body: string;
  mentions: string[];
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  workspaceId: string;
  recipientId: string;
  actorId: string;
  taskId: string;
  taskKey: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface DomainEvent {
  eventId: string;
  eventType:
    | 'TaskCreated'
    | 'TaskMoved'
    | 'TaskUpdated'
    | 'TaskDeleted'
    | 'CommentAdded'
    | 'DocSynced'
    | 'AiPlanApproved'
    | 'BillingPlanChanged'
    | 'GitHubPrLinked'
    | 'ApiKeyRotated';
  workspaceId: string;
  actorId: string;
  traceId: string;
  status: 'processed' | 'retrying' | 'dlq';
  payloadSummary: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  workspaceId: string;
  actorId: string;
  action: string;
  target: string;
  createdAt: string;
}

export interface RouteMetric {
  route: string;
  requests: number;
  errors: number;
  avgLatencyMs: number;
  lastTraceId: string;
}

export interface ProposedTask {
  title: string;
  priority: TaskPriority;
  dueDate: string;
  status: TaskStatus;
  category: string;
  rationale: string;
}

export interface RagCitation {
  sourceType: 'task' | 'comment' | 'board';
  id: string;
  label: string;
  excerpt: string;
  score: number;
}

export interface PresenceUser {
  userId: string;
  name: string;
  avatarUrl: string;
  workspaceId: string;
  activeTaskId: string | null;
}

export interface BootstrapPayload {
  workspaces: Workspace[];
  members: Member[];
  boards: Board[];
  tasks: Task[];
  comments: Comment[];
  notifications: NotificationItem[];
  events: DomainEvent[];
  auditLogs: AuditLogEntry[];
  metrics: RouteMetric[];
  circuitBreakerOpen: boolean;
}
