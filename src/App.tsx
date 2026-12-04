import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Bot,
  ChevronRight,
  CreditCard,
  Kanban,
  Layers,
  Menu,
  Plus,
  X,
} from 'lucide-react';
import type {
  BootstrapPayload,
  PlanTier,
  PresenceUser,
  ProposedTask,
  RagCitation,
  Task,
  TaskPriority,
  TaskStatus,
} from './types/teamboard';
import { Avatar } from './components/Avatar';
import { KanbanBoard } from './components/KanbanBoard';
import { TaskDrawer } from './components/TaskDrawer';
import { AiWorkspaceView } from './components/AiWorkspaceView';
import { BillingAndApiView } from './components/BillingAndApiView';
import { ReliabilityAndEventsView } from './components/ReliabilityAndEventsView';
import { NewTaskModal } from './components/NewTaskModal';
import { NewBoardModal } from './components/NewBoardModal';

type NavSection = 'board' | 'ai' | 'reliability' | 'billing';

export default function App() {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [activeWorkspaceId, setActiveWorkspaceId] = useState('ws-acme');
  const [activeBoardId, setActiveBoardId] = useState('b-platform');
  const [activeActorId, setActiveActorId] = useState('u-alex');
  const [activeSection, setActiveSection] = useState<NavSection>('board');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskStatus, setNewTaskStatus] = useState<TaskStatus>('backlog');
  const [newBoardOpen, setNewBoardOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toastError, setToastError] = useState('');

  const [wsConnected, setWsConnected] = useState(false);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const wsRef = useRef<WebSocket | null>(null);

  const fetchBootstrap = useCallback(async () => {
    try {
      const res = await fetch('/api/bootstrap');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as BootstrapPayload;
      setData(payload);
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBootstrap();
  }, [fetchBootstrap]);

  const activeWorkspace = useMemo(
    () => data?.workspaces.find((w) => w.id === activeWorkspaceId) ?? data?.workspaces[0] ?? null,
    [data, activeWorkspaceId],
  );

  const workspaceMembers = useMemo(
    () => data?.members.filter((m) => m.workspaceId === activeWorkspace?.id) ?? [],
    [data, activeWorkspace],
  );

  const activeActor = useMemo(
    () =>
      workspaceMembers.find((m) => m.id === activeActorId) ?? workspaceMembers[0] ?? null,
    [workspaceMembers, activeActorId],
  );

  const workspaceBoards = useMemo(
    () => data?.boards.filter((b) => b.workspaceId === activeWorkspace?.id) ?? [],
    [data, activeWorkspace],
  );

  const activeBoard = useMemo(
    () => workspaceBoards.find((b) => b.id === activeBoardId) ?? workspaceBoards[0] ?? null,
    [workspaceBoards, activeBoardId],
  );

  const boardTasks = useMemo(
    () =>
      data?.tasks.filter(
        (t) => t.workspaceId === activeWorkspace?.id && t.boardId === activeBoard?.id,
      ) ?? [],
    [data, activeWorkspace, activeBoard],
  );

  const workspaceComments = useMemo(
    () => data?.comments.filter((c) => c.workspaceId === activeWorkspace?.id) ?? [],
    [data, activeWorkspace],
  );

  const actorNotifications = useMemo(
    () =>
      data?.notifications.filter(
        (n) =>
          n.workspaceId === activeWorkspace?.id &&
          (!activeActor || n.recipientId === activeActor.id),
      ) ?? [],
    [data, activeWorkspace, activeActor],
  );

  const unreadCount = actorNotifications.filter((n) => !n.read).length;

  const selectedTask = useMemo(
    () =>
      data?.tasks.find(
        (t) => t.id === selectedTaskId && t.workspaceId === activeWorkspace?.id,
      ) ?? null,
    [data, selectedTaskId, activeWorkspace],
  );

  useEffect(() => {
    if (!activeWorkspace || !activeActor) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let closedByCleanup = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      const socket = new WebSocket(wsUrl);
      wsRef.current = socket;

      socket.addEventListener('open', () => {
        setWsConnected(true);
        socket.send(
          JSON.stringify({
            type: 'presence:join',
            workspaceId: activeWorkspace!.id,
            userId: activeActor!.id,
            name: activeActor!.name,
            avatarUrl: activeActor!.avatarUrl,
            taskId: selectedTaskId,
          }),
        );
      });

      socket.addEventListener('message', (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type: string;
            workspaceId?: string;
            users?: PresenceUser[];
          };
          if (msg.type === 'presence:list' && msg.workspaceId === activeWorkspace!.id) {
            setPresenceUsers(msg.users ?? []);
          } else if (
            msg.type === 'workspace:sync' &&
            msg.workspaceId === activeWorkspace!.id
          ) {
            fetchBootstrap();
          }
        } catch {
          // Ignore invalid socket packet
        }
      });

      socket.addEventListener('close', () => {
        setWsConnected(false);
        if (!closedByCleanup) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      });
    }

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace?.id, activeActor?.id, fetchBootstrap]);

  async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-actor-id': activeActor?.id ?? '',
        ...(options?.headers ?? {}),
      },
    });
    const body = (await res.json()) as T & { error?: string };
    if (!res.ok) {
      throw new Error(body.error || `Request failed (${res.status})`);
    }
    return body;
  }

  function handleSelectWorkspace(wsId: string) {
    setActiveWorkspaceId(wsId);
    setSelectedTaskId(null);
    const firstBoard = data?.boards.find((b) => b.workspaceId === wsId);
    if (firstBoard) setActiveBoardId(firstBoard.id);
    const firstMember = data?.members.find((m) => m.workspaceId === wsId);
    if (firstMember) setActiveActorId(firstMember.id);
    setMobileMenuOpen(false);
  }

  async function handleCreateTask(input: {
    title: string;
    description: string;
    priority: TaskPriority;
    status: TaskStatus;
    assigneeId: string | null;
    dueDate: string;
    category: string;
  }) {
    if (!activeWorkspace || !activeBoard) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/tasks`, {
      method: 'POST',
      body: JSON.stringify({ ...input, boardId: activeBoard.id }),
    });
    await fetchBootstrap();
  }

  async function handleMoveTask(taskId: string, nextStatus: TaskStatus) {
    if (!activeWorkspace) return;
    try {
      setToastError('');
      await apiRequest(`/api/workspaces/${activeWorkspace.id}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await fetchBootstrap();
    } catch (err) {
      setToastError(err instanceof Error ? err.message : 'Unable to move task.');
    }
  }

  async function handleUpdateTask(taskId: string, patch: Partial<Task>) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await fetchBootstrap();
  }

  async function handleDeleteTask(taskId: string) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/tasks/${taskId}`, {
      method: 'DELETE',
    });
    setSelectedTaskId(null);
    await fetchBootstrap();
  }

  async function handleAddComment(taskId: string, body: string) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/tasks/${taskId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    });
    await fetchBootstrap();
  }

  async function handleLinkPr(taskId: string, title: string, branch: string) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/integrations/github-pr`, {
      method: 'POST',
      body: JSON.stringify({ taskId, title, branch }),
    });
    await fetchBootstrap();
  }

  async function handleCreateBoard(input: { name: string; description: string }) {
    if (!activeWorkspace) return;
    const created = await apiRequest<{ id: string }>(
      `/api/workspaces/${activeWorkspace.id}/boards`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    await fetchBootstrap();
    setActiveBoardId(created.id);
    setActiveSection('board');
  }

  async function handleMarkNotificationsRead() {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/notifications/read-all`, {
      method: 'POST',
    });
    await fetchBootstrap();
  }

  async function handleGenerateTasks(brief: string) {
    if (!activeWorkspace) throw new Error('No active workspace.');
    const res = await apiRequest<{ proposals: ProposedTask[]; tokensUsed: number }>(
      `/api/workspaces/${activeWorkspace.id}/ai/generate-tasks`,
      { method: 'POST', body: JSON.stringify({ brief }) },
    );
    await fetchBootstrap();
    return res;
  }

  async function handleApproveTasks(boardId: string, tasks: ProposedTask[]) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/ai/approve-tasks`, {
      method: 'POST',
      body: JSON.stringify({ boardId, tasks }),
    });
    await fetchBootstrap();
  }

  async function handleWeeklySummary(boardId: string) {
    if (!activeWorkspace) throw new Error('No active workspace.');
    const res = await apiRequest<{ summary: string; tokensUsed: number }>(
      `/api/workspaces/${activeWorkspace.id}/ai/weekly-summary`,
      { method: 'POST', body: JSON.stringify({ boardId }) },
    );
    await fetchBootstrap();
    return res;
  }

  async function handleRagQuery(query: string) {
    if (!activeWorkspace) throw new Error('No active workspace.');
    const res = await apiRequest<{
      answer: string;
      citations: RagCitation[];
      tokensUsed: number;
    }>(`/api/workspaces/${activeWorkspace.id}/ai/rag-query`, {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    await fetchBootstrap();
    return res;
  }

  async function handleChangePlan(plan: PlanTier) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/billing/plan`, {
      method: 'POST',
      body: JSON.stringify({ plan }),
    });
    await fetchBootstrap();
  }

  async function handleRotateApiKey() {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/integrations/api-key/rotate`, {
      method: 'POST',
    });
    await fetchBootstrap();
  }

  async function handleReplayDlq() {
    if (!activeWorkspace) return 0;
    const res = await apiRequest<{ replayed: number }>(
      `/api/workspaces/${activeWorkspace.id}/events/replay-dlq`,
      { method: 'POST' },
    );
    await fetchBootstrap();
    return res.replayed;
  }

  async function handleToggleCircuitBreaker(open: boolean) {
    if (!activeWorkspace) return;
    await apiRequest(`/api/workspaces/${activeWorkspace.id}/system/circuit-breaker`, {
      method: 'POST',
      body: JSON.stringify({ open }),
    });
    await fetchBootstrap();
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0F1014] flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-3">
          <div className="h-6 w-32 animate-pulse rounded bg-[#1D2029]" />
          <div className="h-32 w-full animate-pulse rounded-xl bg-[#16181F]" />
        </div>
      </div>
    );
  }

  if (loadError || !data || !activeWorkspace || !activeActor) {
    return (
      <div className="min-h-screen bg-[#0F1014] flex items-center justify-center p-6">
        <div className="max-w-md rounded-xl border border-rose-500/30 bg-[#16181F] p-6 text-center space-y-3 shadow-2xl">
          <h1 className="text-lg font-semibold text-white">Unable to load TeamBoard</h1>
          <p className="text-sm text-rose-400">{loadError || 'Workspace state unavailable.'}</p>
          <button
            type="button"
            onClick={fetchBootstrap}
            className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const navItems: { id: NavSection; label: string; icon: typeof Kanban }[] = [
    { id: 'board', label: 'Board', icon: Kanban },
    { id: 'ai', label: 'AI & RAG', icon: Bot },
    { id: 'reliability', label: 'Reliability', icon: Activity },
    { id: 'billing', label: 'Billing & API', icon: CreditCard },
  ];

  return (
    <div className="min-h-screen bg-[#0F1014] text-zinc-100 flex flex-col">
      {/* Dark Studio Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0F1014]/90 backdrop-blur-md">
        <div className="mx-auto flex h-15 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-8">
          {/* Left: Brand Wordmark + Concise Navigation Links */}
          <div className="flex items-center gap-6 lg:gap-8 min-w-0">
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="md:hidden rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 hover:text-white"
              >
                <Menu className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => setActiveSection('board')}
                className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded-lg"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-rose-600 text-white">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
                <span className="font-display text-lg font-bold tracking-tight text-white">
                  TeamBoard
                </span>
              </button>
            </div>

            <nav aria-label="Workspace navigation" className="hidden md:flex items-center gap-5 lg:gap-6">
              {navItems.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={`relative py-4.5 text-[13.5px] whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'font-semibold text-white'
                        : 'font-medium text-zinc-400 hover:text-white'
                    }`}
                  >
                    {item.label}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-0.5 bg-rose-500"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Right: Tenant Switcher, Live WS Presence, Notifications, RBAC Profile, Primary CTA */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {/* Live WS Indicator */}
            <div
              className="hidden xl:flex items-center gap-2 pr-2 text-xs text-zinc-400"
              title="Real-time WebSocket presence"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
                aria-hidden="true"
              />
              <span className="whitespace-nowrap font-mono text-[11px] tabular-nums">
                {wsConnected
                  ? `Live · ${Math.max(1, presenceUsers.length)}`
                  : 'Reconnecting'}
              </span>
            </div>

            {/* Tenant Workspace Switcher */}
            <div className="hidden sm:block">
              <label htmlFor="workspace-switcher" className="sr-only">
                Workspace Tenant
              </label>
              <select
                id="workspace-switcher"
                value={activeWorkspace.id}
                onChange={(e) => handleSelectWorkspace(e.target.value)}
                aria-label="Workspace Tenant"
                className="rounded-lg border border-white/10 bg-[#16181F] px-2.5 py-1.5 text-xs font-medium text-zinc-100 hover:border-white/25 focus:border-rose-500 focus:outline-none"
              >
                {data.workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id} className="bg-[#16181F] text-white">
                    {ws.name} ({ws.plan.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotificationsOpen((v) => !v)}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative rounded-lg p-2 text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                <Bell className="h-4.5 w-4.5" />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[10px] font-bold text-white tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-white/15 bg-[#16181F] p-3.5 shadow-2xl z-40">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2 mb-2">
                    <span className="text-xs font-semibold text-white">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={handleMarkNotificationsRead}
                        className="text-xs font-medium text-rose-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  {actorNotifications.length === 0 ? (
                    <p className="py-4 text-center text-xs text-zinc-400">
                      No notifications for {activeActor.name}.
                    </p>
                  ) : (
                    <ul className="max-h-64 overflow-y-auto divide-y divide-white/10">
                      {actorNotifications.map((n) => (
                        <li key={n.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTaskId(n.taskId);
                              setActiveSection('board');
                              setNotificationsOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-2 rounded-lg hover:bg-white/10 ${
                              !n.read ? 'bg-rose-500/10' : ''
                            }`}
                          >
                            <p className="text-xs text-zinc-100">{n.message}</p>
                            <p className="mt-0.5 font-mono text-[11px] text-zinc-400">
                              {n.taskKey} · {n.read ? 'Read' : 'Unread'}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* RBAC Profile Switcher */}
            <div className="hidden lg:flex items-center gap-2 pl-1">
              <Avatar src={activeActor.avatarUrl} name={activeActor.name} size="sm" />
              <label htmlFor="actor-role-switcher" className="sr-only">
                Signed-in Member (RBAC)
              </label>
              <select
                id="actor-role-switcher"
                value={activeActor.id}
                onChange={(e) => setActiveActorId(e.target.value)}
                aria-label="Signed-in Member (RBAC)"
                className="max-w-[155px] rounded-lg border border-white/10 bg-[#16181F] px-2 py-1.5 text-xs font-medium text-zinc-100 hover:border-white/25 focus:border-rose-500 focus:outline-none"
              >
                {workspaceMembers.map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#16181F] text-white">
                    {m.name} ({m.role})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setNewTaskStatus('backlog');
                setNewTaskOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              New Task
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="flex h-full w-72 flex-col justify-between bg-[#0F1014] border-r border-white/15 p-5 shadow-2xl">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <span className="font-display text-lg font-bold tracking-tight text-white">
                  TeamBoard
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="mobile-workspace-switcher"
                  className="block text-[11px] font-medium text-zinc-400"
                >
                  Workspace Tenant
                </label>
                <select
                  id="mobile-workspace-switcher"
                  value={activeWorkspace.id}
                  onChange={(e) => handleSelectWorkspace(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#16181F] px-2.5 py-2 text-xs font-medium text-white focus:border-rose-500 focus:outline-none"
                >
                  {data.workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id} className="bg-[#16181F] text-white">
                      {ws.name} ({ws.plan.toUpperCase()})
                    </option>
                  ))}
                </select>
              </div>

              <nav aria-label="Mobile workspace navigation" className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                        isActive
                          ? 'bg-rose-500/15 text-white'
                          : 'text-zinc-400 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              <div className="space-y-1.5 border-t border-white/10 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-zinc-400">Boards</span>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setNewBoardOpen(true);
                    }}
                    aria-label="Create new board"
                    className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="space-y-1">
                  {workspaceBoards.map((board) => (
                    <button
                      key={board.id}
                      type="button"
                      onClick={() => {
                        setActiveBoardId(board.id);
                        setActiveSection('board');
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs ${
                        activeBoard?.id === board.id && activeSection === 'board'
                          ? 'bg-white/10 font-semibold text-white'
                          : 'text-zinc-400 hover:bg-white/5 hover:text-white'
                      }`}
                    >
                      <span className="truncate">{board.name}</span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-white/10 pt-4 space-y-2">
              <label
                htmlFor="mobile-actor-role-switcher"
                className="block text-[11px] font-medium text-zinc-400"
              >
                Signed-in Member (RBAC)
              </label>
              <div className="flex items-center gap-2.5">
                <Avatar src={activeActor.avatarUrl} name={activeActor.name} size="sm" />
                <select
                  id="mobile-actor-role-switcher"
                  value={activeActor.id}
                  onChange={(e) => setActiveActorId(e.target.value)}
                  className="flex-1 rounded-lg border border-white/10 bg-[#16181F] px-2 py-1.5 text-xs font-medium text-white focus:border-rose-500 focus:outline-none"
                >
                  {workspaceMembers.map((m) => (
                    <option key={m.id} value={m.id} className="bg-[#16181F] text-white">
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <button
            type="button"
            aria-label="Dismiss menu backdrop"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/70 backdrop-blur-[2px]"
          />
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 px-4 py-6 sm:px-8 max-w-[1440px] w-full mx-auto">
        {toastError && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between rounded-lg border border-red-500/30 bg-[#2A1215] px-4 py-2.5 text-sm text-red-200"
          >
            <span>{toastError}</span>
            <button
              type="button"
              onClick={() => setToastError('')}
              className="text-xs font-medium underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeSection === 'board' && activeBoard && (
          <KanbanBoard
            workspaceName={activeWorkspace.name}
            boards={workspaceBoards}
            board={activeBoard}
            tasks={boardTasks}
            comments={workspaceComments}
            members={workspaceMembers}
            onSelectBoard={(boardId) => setActiveBoardId(boardId)}
            onOpenNewBoard={() => setNewBoardOpen(true)}
            onSelectTask={(id) => setSelectedTaskId(id)}
            onMoveTask={handleMoveTask}
            onOpenNewTask={(status) => {
              setNewTaskStatus(status ?? 'backlog');
              setNewTaskOpen(true);
            }}
          />
        )}

        {activeSection === 'ai' && (
          <AiWorkspaceView
            workspace={activeWorkspace}
            boards={workspaceBoards}
            activeBoardId={activeBoard?.id ?? ''}
            circuitBreakerOpen={data.circuitBreakerOpen}
            onGenerateTasks={handleGenerateTasks}
            onApproveTasks={handleApproveTasks}
            onWeeklySummary={handleWeeklySummary}
            onRagQuery={handleRagQuery}
          />
        )}

        {activeSection === 'reliability' && (
          <ReliabilityAndEventsView
            events={data.events.filter((e) => e.workspaceId === activeWorkspace.id)}
            auditLogs={data.auditLogs.filter((a) => a.workspaceId === activeWorkspace.id)}
            metrics={data.metrics}
            members={workspaceMembers}
            circuitBreakerOpen={data.circuitBreakerOpen}
            onReplayDlq={handleReplayDlq}
            onToggleCircuitBreaker={handleToggleCircuitBreaker}
          />
        )}

        {activeSection === 'billing' && (
          <BillingAndApiView
            workspace={activeWorkspace}
            boards={workspaceBoards}
            members={workspaceMembers}
            currentActor={activeActor}
            onChangePlan={handleChangePlan}
            onRotateApiKey={handleRotateApiKey}
          />
        )}
      </main>

      {/* Drawers & Modals */}
      <TaskDrawer
        task={selectedTask}
        members={workspaceMembers}
        comments={workspaceComments}
        activePresence={presenceUsers}
        currentActor={activeActor}
        wsSocket={wsRef.current}
        onClose={() => setSelectedTaskId(null)}
        onUpdateTask={handleUpdateTask}
        onDeleteTask={handleDeleteTask}
        onAddComment={handleAddComment}
        onLinkPr={handleLinkPr}
      />

      <NewTaskModal
        open={newTaskOpen}
        members={workspaceMembers}
        defaultStatus={newTaskStatus}
        onClose={() => setNewTaskOpen(false)}
        onCreate={handleCreateTask}
      />

      <NewBoardModal
        open={newBoardOpen}
        onClose={() => setNewBoardOpen(false)}
        onCreate={handleCreateBoard}
      />
    </div>
  );
}
