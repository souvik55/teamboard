import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { Member, TaskPriority, TaskStatus } from '../types/teamboard';

interface NewTaskModalProps {
  open: boolean;
  members: Member[];
  defaultStatus?: TaskStatus;
  onClose: () => void;
  onCreate: (input: {
    title: string;
    description: string;
    priority: TaskPriority;
    status: TaskStatus;
    assigneeId: string | null;
    dueDate: string;
    category: string;
  }) => Promise<void>;
}

export function NewTaskModal({
  open,
  members,
  defaultStatus = 'backlog',
  onClose,
  onCreate,
}: NewTaskModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>(defaultStatus);
  const [assigneeId, setAssigneeId] = useState<string>(members[0]?.id ?? '');
  const [dueDate, setDueDate] = useState('2026-12-16');
  const [category, setCategory] = useState('Platform');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setError('Please enter a task title.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
        priority,
        status,
        assigneeId: assigneeId || null,
        dueDate,
        category: category.trim() || 'General',
      });
      setTitle('');
      setDescription('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create task.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-task-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-white/15 bg-[#16181F] p-6 text-zinc-100 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <h2 id="new-task-modal-title" className="text-lg font-bold text-white">
            Create New Task
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new task modal"
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
              {error}
            </p>
          )}

          <div>
            <label htmlFor="task-title-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Title
            </label>
            <input
              id="task-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Add Redis sliding-window rate limiter"
              className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="task-desc-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Description
            </label>
            <textarea
              id="task-desc-input"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Context, acceptance criteria, or architectural notes..."
              className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="task-status-select" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Column
              </label>
              <select
                id="task-status-select"
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
              >
                <option value="backlog">Backlog</option>
                <option value="in_progress">In Progress</option>
                <option value="in_review">In Review</option>
                <option value="done">Done</option>
              </select>
            </div>

            <div>
              <label htmlFor="task-priority-select" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Priority
              </label>
              <select
                id="task-priority-select"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
              >
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="task-assignee-select" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Assignee
              </label>
              <select
                id="task-assignee-select"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
              >
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-category-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Category
              </label>
              <input
                id="task-category-input"
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="task-due-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Due Date
              </label>
              <input
                id="task-due-input"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm font-mono text-white focus:border-rose-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-zinc-200 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              {submitting ? 'Creating...' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
