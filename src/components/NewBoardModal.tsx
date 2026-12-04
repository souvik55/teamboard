import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';

interface NewBoardModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: { name: string; description: string }) => Promise<void>;
}

export function NewBoardModal({ open, onClose, onCreate }: NewBoardModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Board name is required.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await onCreate({ name: name.trim(), description: description.trim() });
      setName('');
      setDescription('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create board.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-board-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-white/15 bg-[#16181F] p-6 text-zinc-100 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-white/10">
          <h2 id="new-board-modal-title" className="text-lg font-bold text-white">
            Create New Board
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new board modal"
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
            <label htmlFor="board-name-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Board Name
            </label>
            <input
              id="board-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Infrastructure Hardening"
              className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="board-desc-input" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Scope &amp; Goals
            </label>
            <textarea
              id="board-desc-input"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional summary used by workspace RAG..."
              className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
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
              {submitting ? 'Creating...' : 'Create Board'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
