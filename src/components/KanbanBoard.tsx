import { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  Clock3,
  Eye,
  GitPullRequest,
  LayoutGrid,
  List,
  MessageSquare,
  Plus,
  Search,
  SignalHigh,
  SignalLow,
  SignalMedium,
} from 'lucide-react';
import type { Board, Comment, Member, Task, TaskPriority, TaskStatus } from '../types/teamboard';
import { computeBoardMetrics } from '../lib/domain';
import { Avatar } from './Avatar';

const COLUMNS: { id: TaskStatus; label: string; icon: typeof CircleDashed; iconColor: string; barColor: string }[] = [
  { id: 'backlog', label: 'Backlog', icon: CircleDashed, iconColor: 'text-zinc-400', barColor: 'bg-zinc-600' },
  { id: 'in_progress', label: 'In Progress', icon: Clock3, iconColor: 'text-sky-400', barColor: 'bg-sky-500' },
  { id: 'in_review', label: 'In Review', icon: Eye, iconColor: 'text-amber-400', barColor: 'bg-amber-500' },
  { id: 'done', label: 'Done', icon: CheckCircle2, iconColor: 'text-emerald-400', barColor: 'bg-emerald-500' },
];

const PRIORITY_META: Record<
  TaskPriority,
  { label: string; className: string; icon: typeof AlertCircle }
> = {
  urgent: { label: 'Urgent', className: 'text-rose-400 font-semibold', icon: AlertCircle },
  high: { label: 'High', className: 'text-amber-400 font-medium', icon: SignalHigh },
  medium: { label: 'Medium', className: 'text-zinc-300 font-medium', icon: SignalMedium },
  low: { label: 'Low', className: 'text-zinc-400 font-normal', icon: SignalLow },
};

interface KanbanBoardProps {
  workspaceName: string;
  boards: Board[];
  board: Board;
  tasks: Task[];
  comments: Comment[];
  members: Member[];
  onSelectBoard: (boardId: string) => void;
  onOpenNewBoard: () => void;
  onSelectTask: (taskId: string) => void;
  onMoveTask: (taskId: string, nextStatus: TaskStatus) => Promise<void>;
  onOpenNewTask: (defaultStatus?: TaskStatus) => void;
}

export function KanbanBoard({
  workspaceName,
  boards,
  board,
  tasks,
  comments,
  members,
  onSelectBoard,
  onOpenNewBoard,
  onSelectTask,
  onMoveTask,
  onOpenNewTask,
}: KanbanBoardProps) {
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const commentCountByTask = new Map<string, number>();
  for (const c of comments) {
    commentCountByTask.set(c.taskId, (commentCountByTask.get(c.taskId) ?? 0) + 1);
  }

  const filteredTasks = tasks.filter((t) => {
    if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        t.title.toLowerCase().includes(q) ||
        t.key.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const metrics = computeBoardMetrics(tasks);

  function nextColumnOf(status: TaskStatus): TaskStatus | null {
    const idx = COLUMNS.findIndex((c) => c.id === status);
    if (idx === -1 || idx >= COLUMNS.length - 1) return null;
    return COLUMNS[idx + 1].id;
  }

  return (
    <div className="space-y-6">
      {/* Studio Board Showcase Header */}
      <section
        aria-label="Featured board overview"
        className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#16181F]"
      >
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(225,29,72,0.18),_#0F1014_70%)]"
        />
        {!backdropFailed && (
          <img
            src="/src/assets/images/netflix_board_backdrop_1796413295320.jpg"
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-40"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0F1014] via-[#0F1014]/90 to-[#0F1014]/45"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#0F1014] via-transparent to-black/30"
        />

        <div className="relative z-10 flex flex-col justify-between gap-6 p-6 sm:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-2.5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-medium text-zinc-300">{workspaceName}</span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-emerald-400 tabular-nums">
                  {metrics.completionPct}% Complete
                </span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span className="font-mono text-zinc-300 tabular-nums">
                  {metrics.total} Tasks
                </span>
                <span className="text-zinc-600" aria-hidden="true">·</span>
                <span
                  className={`font-mono tabular-nums ${
                    metrics.overdueCount > 0 ? 'font-semibold text-rose-400' : 'text-zinc-300'
                  }`}
                >
                  {metrics.overdueCount} Overdue
                </span>
              </div>

              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
                {board.name}
              </h1>
              <p className="text-sm text-zinc-300 max-w-xl leading-relaxed">
                {board.description}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenNewTask('backlog')}
                  className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Task
                </button>
                <button
                  type="button"
                  onClick={onOpenNewBoard}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/15 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Board
                </button>
              </div>
            </div>

            {/* Board Collection Row */}
            <div className="flex flex-wrap items-center gap-5 border-t border-white/10 pt-3 lg:border-t-0 lg:pt-0">
              {boards.map((b) => {
                const isSelected = b.id === board.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onSelectBoard(b.id)}
                    className={`relative pb-1.5 text-[13.5px] whitespace-nowrap shrink-0 transition-colors ${
                      isSelected
                        ? 'font-semibold text-white'
                        : 'font-medium text-zinc-400 hover:text-white'
                    }`}
                  >
                    {b.name}
                    {isSelected && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-0.5 bg-rose-500"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Filter & View Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks by key, title, or tag..."
              aria-label="Filter tasks"
              className="w-64 rounded-lg border border-white/10 bg-[#16181F] py-1.5 pl-8.5 pr-3 text-[13px] text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div
            className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#16181F] p-0.5"
            role="group"
            aria-label="Filter by priority"
          >
            {(['all', 'urgent', 'high', 'medium', 'low'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriorityFilter(p)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                  priorityFilter === p
                    ? 'bg-rose-600 text-white font-semibold'
                    : 'text-zinc-400 hover:text-white hover:bg-white/5'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-[#16181F] p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('board')}
            aria-label="Board view"
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'board'
                ? 'bg-white/15 text-white font-semibold'
                : 'text-zinc-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Board
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'list'
                ? 'bg-white/15 text-white font-semibold'
                : 'text-zinc-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <List className="h-3.5 w-3.5" />
            List
          </button>
        </div>
      </div>

      {viewMode === 'board' ? (
        <div
          className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4"
          data-testid="kanban-columns"
        >
          {COLUMNS.map((col) => {
            const colTasks = filteredTasks
              .filter((t) => t.status === col.id)
              .sort((a, b) => a.order - b.order);
            const isOver = dragOverCol === col.id;
            const ColIcon = col.icon;

            return (
              <section
                key={col.id}
                aria-label={`${col.label} column`}
                data-testid={`column-${col.id}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverCol(col.id);
                }}
                onDragLeave={() => setDragOverCol(null)}
                onDrop={async (e) => {
                  e.preventDefault();
                  setDragOverCol(null);
                  const droppedId = e.dataTransfer.getData('text/plain') || draggedTaskId;
                  setDraggedTaskId(null);
                  if (droppedId) {
                    const existing = tasks.find((t) => t.id === droppedId);
                    if (existing && existing.status !== col.id) {
                      await onMoveTask(droppedId, col.id);
                    }
                  }
                }}
                className={`flex min-h-[440px] flex-col rounded-xl transition-colors ${
                  isOver ? 'bg-white/5 ring-1 ring-rose-500 p-2 -m-2' : ''
                }`}
              >
                {/* Lane Header */}
                <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2.5 px-0.5">
                  <div className="flex items-center gap-2">
                    <ColIcon className={`h-4 w-4 ${col.iconColor}`} aria-hidden="true" />
                    <h2 className="text-[13.5px] font-semibold text-white">{col.label}</h2>
                    <span className="font-mono text-xs text-zinc-400 tabular-nums">
                      {colTasks.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenNewTask(col.id)}
                    aria-label={`Add task to ${col.label}`}
                    className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex flex-1 flex-col gap-3">
                  {colTasks.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-white/10 bg-[#16181F]/60 px-3 py-10 text-center">
                      <p className="text-xs text-zinc-400">
                        No tasks in {col.label.toLowerCase()}.
                      </p>
                    </div>
                  ) : (
                    colTasks.map((task) => {
                      const assignee = task.assigneeId ? memberMap.get(task.assigneeId) : null;
                      const commentCount = commentCountByTask.get(task.id) ?? 0;
                      const nextCol = nextColumnOf(task.status);
                      const priority = PRIORITY_META[task.priority];
                      const PriorityIcon = priority.icon;
                      const topStripeClass =
                        task.priority === 'urgent' ? 'bg-rose-500' : col.barColor;

                      return (
                        <article
                          key={task.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggedTaskId(task.id);
                            e.dataTransfer.setData('text/plain', task.id);
                          }}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setDragOverCol(null);
                          }}
                          className="group relative overflow-hidden rounded-xl border border-white/10 bg-[#16181F] p-3.5 transition-all duration-150 hover:border-white/20 hover:bg-[#1D2029] cursor-grab active:cursor-grabbing"
                        >
                          <div
                            aria-hidden="true"
                            className={`absolute inset-x-0 top-0 h-[2px] ${topStripeClass} opacity-75`}
                          />

                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono text-[11px] font-medium text-zinc-400">
                              {task.key}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] ${priority.className}`}
                            >
                              <PriorityIcon className="h-3 w-3" aria-hidden="true" />
                              {priority.label}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => onSelectTask(task.id)}
                            className="mt-2 block w-full text-left text-[13.5px] font-semibold leading-snug text-white hover:text-rose-400 focus-visible:outline-none focus-visible:underline"
                          >
                            {task.title}
                          </button>

                          <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-zinc-400">
                            <span>{task.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{task.dueDate}</span>
                          </div>

                          <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-2.5">
                            <div className="flex items-center gap-2.5 text-[11px] text-zinc-400">
                              {assignee ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <Avatar
                                    src={assignee.avatarUrl}
                                    name={assignee.name}
                                    size="xs"
                                  />
                                  <span className="text-zinc-200 font-medium">
                                    {assignee.name.split(' ')[0]}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-zinc-500">Unassigned</span>
                              )}
                              {commentCount > 0 && (
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-zinc-400">
                                  <MessageSquare className="h-3 w-3" />
                                  {commentCount}
                                </span>
                              )}
                              {task.linkedPrs.length > 0 && (
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-emerald-400">
                                  <GitPullRequest className="h-3 w-3" />
                                  {task.linkedPrs.length}
                                </span>
                              )}
                            </div>

                            {nextCol && (
                              <button
                                type="button"
                                onClick={() => onMoveTask(task.id, nextCol)}
                                aria-label={`Advance ${task.key} to ${
                                  COLUMNS.find((c) => c.id === nextCol)?.label
                                }`}
                                title={`Move to ${
                                  COLUMNS.find((c) => c.id === nextCol)?.label
                                }`}
                                className="rounded-md p-1 text-zinc-400 opacity-80 group-hover:opacity-100 hover:bg-white/10 hover:text-white transition-colors"
                              >
                                <ArrowRight className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-[#16181F]">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-white/10 bg-[#1B1E27] text-xs font-medium text-zinc-400">
              <tr>
                <th className="px-4 py-3">Key</th>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Assignee</th>
                <th className="px-4 py-3 text-right">Due Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-zinc-400">
                    No tasks match your current filters.
                  </td>
                </tr>
              ) : (
                filteredTasks.map((task) => {
                  const assignee = task.assigneeId ? memberMap.get(task.assigneeId) : null;
                  const priority = PRIORITY_META[task.priority];
                  return (
                    <tr key={task.id} className="hover:bg-[#1D2029] transition-colors">
                      <td className="px-4 py-3 font-mono text-xs text-zinc-400">
                        {task.key}
                      </td>
                      <td className="px-4 py-3 font-medium text-white">
                        <button
                          type="button"
                          onClick={() => onSelectTask(task.id)}
                          className="text-left hover:text-rose-400 hover:underline"
                        >
                          {task.title}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-zinc-300">
                        {COLUMNS.find((c) => c.id === task.status)?.label}
                      </td>
                      <td className={`px-4 py-3 ${priority.className}`}>{priority.label}</td>
                      <td className="px-4 py-3 text-zinc-300">
                        {assignee ? assignee.name : 'Unassigned'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-zinc-400 tabular-nums">
                        {task.dueDate}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
