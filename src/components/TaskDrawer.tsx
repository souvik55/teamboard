import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as Y from 'yjs';
import { GitPullRequest, Send, Trash2, Wifi, WifiOff, X } from 'lucide-react';
import type {
  Comment,
  Member,
  PresenceUser,
  Task,
  TaskPriority,
  TaskStatus,
} from '../types/teamboard';
import { Avatar } from './Avatar';

interface TaskDrawerProps {
  task: Task | null;
  members: Member[];
  comments: Comment[];
  activePresence: PresenceUser[];
  currentActor: Member;
  wsSocket: WebSocket | null;
  onClose: () => void;
  onUpdateTask: (taskId: string, patch: Partial<Task>) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onAddComment: (taskId: string, body: string) => Promise<void>;
  onLinkPr: (taskId: string, title: string, branch: string) => Promise<void>;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function TaskDrawer({
  task,
  members,
  comments,
  activePresence,
  currentActor,
  wsSocket,
  onClose,
  onUpdateTask,
  onDeleteTask,
  onAddComment,
  onLinkPr,
}: TaskDrawerProps) {
  const [crdtText, setCrdtText] = useState('');
  const [offlineMode, setOfflineMode] = useState(false);
  const [pendingOfflineEdits, setPendingOfflineEdits] = useState(0);
  const [commentBody, setCommentBody] = useState('');
  const [prTitle, setPrTitle] = useState('');
  const [prBranch, setPrBranch] = useState('feat/update');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);

  const yDocRef = useRef<Y.Doc | null>(null);
  const taskIdRef = useRef<string | null>(null);
  const offlineRef = useRef(offlineMode);
  offlineRef.current = offlineMode;

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const taskId = task?.id ?? null;

  useEffect(() => {
    if (!task) {
      yDocRef.current = null;
      taskIdRef.current = null;
      return;
    }

    const doc = new Y.Doc();
    yDocRef.current = doc;
    taskIdRef.current = task.id;
    setConfirmDelete(false);
    setActionError('');

    const storageKey = `teamboard_yjs_${task.id}`;
    const cachedUpdate = localStorage.getItem(storageKey);

    if (task.yjsUpdateBase64) {
      try {
        Y.applyUpdate(doc, base64ToUint8(task.yjsUpdateBase64), 'init');
      } catch {
        // Wait for authoritative yjs:state from WebSocket
      }
    }

    if (cachedUpdate) {
      try {
        Y.applyUpdate(doc, base64ToUint8(cachedUpdate), 'offline-cache');
      } catch {
        // Ignore stale local cache
      }
    }

    setCrdtText(doc.getText('description').toString() || task.description || '');

    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === 'remote' || origin === 'init') return;
      const fullBase64 = uint8ToBase64(Y.encodeStateAsUpdate(doc));
      localStorage.setItem(storageKey, fullBase64);

      if (!offlineRef.current && wsSocket && wsSocket.readyState === WebSocket.OPEN) {
        wsSocket.send(
          JSON.stringify({
            type: 'yjs:update',
            taskId: task.id,
            updateBase64: uint8ToBase64(update),
            actorId: currentActor.id,
          }),
        );
      } else if (offlineRef.current) {
        setPendingOfflineEdits((c) => c + 1);
      }
    };

    doc.on('update', onDocUpdate);

    if (!offlineRef.current && wsSocket && wsSocket.readyState === WebSocket.OPEN) {
      wsSocket.send(JSON.stringify({ type: 'yjs:join', taskId: task.id }));
    }

    const handleWsMessage = (event: MessageEvent) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type: string;
          taskId?: string;
          updateBase64?: string;
        };
        if (
          (msg.type === 'yjs:state' || msg.type === 'yjs:update') &&
          msg.taskId === task.id &&
          msg.updateBase64 &&
          !offlineRef.current
        ) {
          Y.applyUpdate(doc, base64ToUint8(msg.updateBase64), 'remote');
          setCrdtText(doc.getText('description').toString());
          localStorage.setItem(storageKey, uint8ToBase64(Y.encodeStateAsUpdate(doc)));
        }
      } catch {
        // Ignore non-Yjs packets
      }
    };

    wsSocket?.addEventListener('message', handleWsMessage);

    return () => {
      doc.off('update', onDocUpdate);
      wsSocket?.removeEventListener('message', handleWsMessage);
      if (wsSocket && wsSocket.readyState === WebSocket.OPEN) {
        wsSocket.send(JSON.stringify({ type: 'yjs:leave', taskId: task.id }));
      }
      doc.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, wsSocket]);

  if (!task) return null;

  const taskComments = comments.filter((c) => c.taskId === task.id);
  const viewingPeers = activePresence.filter(
    (p) => p.activeTaskId === task.id && p.userId !== currentActor.id,
  );

  function handleCrdtTextChange(nextVal: string) {
    setCrdtText(nextVal);
    const doc = yDocRef.current;
    if (!doc) return;
    doc.transact(() => {
      const yText = doc.getText('description');
      yText.delete(0, yText.length);
      yText.insert(0, nextVal);
    }, 'local-input');
  }

  function handleToggleOffline() {
    if (!offlineMode) {
      setOfflineMode(true);
      return;
    }
    setOfflineMode(false);
    const doc = yDocRef.current;
    if (doc && task && wsSocket && wsSocket.readyState === WebSocket.OPEN) {
      const mergedBase64 = uint8ToBase64(Y.encodeStateAsUpdate(doc));
      wsSocket.send(
        JSON.stringify({
          type: 'yjs:update',
          taskId: task.id,
          updateBase64: mergedBase64,
          actorId: currentActor.id,
        }),
      );
      wsSocket.send(JSON.stringify({ type: 'yjs:join', taskId: task.id }));
      setPendingOfflineEdits(0);
    }
  }

  async function handleCommentSubmit(e: FormEvent) {
    e.preventDefault();
    if (!task || !commentBody.trim()) return;
    setSubmittingComment(true);
    setActionError('');
    try {
      await onAddComment(task.id, commentBody.trim());
      setCommentBody('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to post comment.');
    } finally {
      setSubmittingComment(false);
    }
  }

  async function handlePrSubmit(e: FormEvent) {
    e.preventDefault();
    if (!task || !prTitle.trim()) return;
    setActionError('');
    try {
      await onLinkPr(task.id, prTitle.trim(), prBranch.trim() || 'feat/update');
      setPrTitle('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to link PR.');
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/75 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-drawer-title"
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-white/10 bg-[#16181F] text-zinc-100 shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5 text-xs">
            <span className="font-mono font-semibold text-white">{task.key}</span>
            <span className="text-zinc-600">/</span>
            <span className="text-zinc-300 font-medium">{task.category}</span>
            {viewingPeers.length > 0 && (
              <span className="ml-2 flex items-center gap-1.5 text-xs text-emerald-400">
                {viewingPeers.map((p) => (
                  <Avatar key={p.userId} src={p.avatarUrl} name={p.name} size="xs" />
                ))}
                <span>viewing</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label={`Delete ${task.key}`}
                className="rounded-lg p-2 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onDeleteTask(task.id)}
                  className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg border border-white/15 px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/10"
                >
                  Cancel
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close task details"
              className="rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {actionError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
              {actionError}
            </div>
          )}

          <div>
            <h2 id="task-drawer-title" className="text-xl font-bold text-white leading-snug">
              {task.title}
            </h2>
          </div>

          {/* Metadata Controls */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="drawer-status" className="block text-[11px] font-medium text-zinc-400 mb-1">
                Status
              </label>
              <select
                id="drawer-status"
                value={task.status}
                onChange={(e) => onUpdateTask(task.id, { status: e.target.value as TaskStatus })}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-2.5 py-1.5 text-[13px] text-white focus:border-rose-500 focus:outline-none"
              >
                <option value="backlog">Backlog</option>
                <option value="in_progress">In Progress</option>
                <option value="in_review">In Review</option>
                <option value="done">Done</option>
              </select>
            </div>

            <div>
              <label htmlFor="drawer-priority" className="block text-[11px] font-medium text-zinc-400 mb-1">
                Priority
              </label>
              <select
                id="drawer-priority"
                value={task.priority}
                onChange={(e) =>
                  onUpdateTask(task.id, { priority: e.target.value as TaskPriority })
                }
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-2.5 py-1.5 text-[13px] text-white focus:border-rose-500 focus:outline-none"
              >
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <div>
              <label htmlFor="drawer-assignee" className="block text-[11px] font-medium text-zinc-400 mb-1">
                Assignee
              </label>
              <select
                id="drawer-assignee"
                value={task.assigneeId ?? ''}
                onChange={(e) =>
                  onUpdateTask(task.id, { assigneeId: e.target.value || null })
                }
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-2.5 py-1.5 text-[13px] text-white focus:border-rose-500 focus:outline-none"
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
              <label htmlFor="drawer-due" className="block text-[11px] font-medium text-zinc-400 mb-1">
                Due Date
              </label>
              <input
                id="drawer-due"
                type="date"
                value={task.dueDate}
                onChange={(e) => onUpdateTask(task.id, { dueDate: e.target.value })}
                className="w-full rounded-lg border border-white/15 bg-[#1D2029] px-2.5 py-1.5 text-[13px] font-mono text-white focus:border-rose-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Yjs CRDT Collaborative Description */}
          <div className="border-t border-white/10 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <label
                htmlFor="crdt-description-editor"
                className="text-sm font-semibold text-white"
              >
                Collaborative Spec (Yjs CRDT)
              </label>

              <button
                type="button"
                onClick={handleToggleOffline}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  offlineMode
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-white/15 bg-[#1D2029] text-zinc-200 hover:bg-white/10'
                }`}
              >
                {offlineMode ? (
                  <>
                    <WifiOff className="h-3.5 w-3.5" />
                    Offline Queued ({pendingOfflineEdits}) · Reconnect &amp; Merge
                  </>
                ) : (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-emerald-400" />
                    CRDT Live Sync · Simulate Offline
                  </>
                )}
              </button>
            </div>

            <textarea
              id="crdt-description-editor"
              rows={5}
              value={crdtText}
              onChange={(e) => handleCrdtTextChange(e.target.value)}
              placeholder="Write technical notes here. Edits sync via Yjs CRDT over WebSocket or queue offline..."
              className="w-full rounded-lg border border-white/15 bg-[#0F1014] p-3.5 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-zinc-400">
              Backed by Yjs conflict-free replicated state vectors and localStorage offline persistence.
            </p>
          </div>

          {/* Linked GitHub PRs */}
          <div className="border-t border-white/10 pt-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Linked GitHub Pull Requests</h3>
            {task.linkedPrs.length > 0 ? (
              <ul className="divide-y divide-white/10 rounded-lg border border-white/10 bg-[#0F1014]">
                {task.linkedPrs.map((pr) => (
                  <li
                    key={pr.id}
                    className="flex items-center justify-between px-3.5 py-2.5 text-sm"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <GitPullRequest className="h-4 w-4 shrink-0 text-emerald-400" />
                      <span className="font-mono text-xs text-zinc-400">#{pr.number}</span>
                      <span className="truncate font-medium text-white">{pr.title}</span>
                    </div>
                    <span className="ml-3 shrink-0 font-mono text-xs text-zinc-400">
                      {pr.branch} · {pr.status}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-zinc-400">No pull requests linked yet.</p>
            )}

            <form onSubmit={handlePrSubmit} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={prTitle}
                onChange={(e) => setPrTitle(e.target.value)}
                placeholder="Link PR title (e.g. fix(ws): reconnect jitter)"
                aria-label="Pull request title"
                className="flex-1 min-w-[200px] rounded-lg border border-white/15 bg-[#1D2029] px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
              />
              <input
                type="text"
                value={prBranch}
                onChange={(e) => setPrBranch(e.target.value)}
                placeholder="Branch"
                aria-label="Pull request branch"
                className="w-36 rounded-lg border border-white/15 bg-[#1D2029] px-3 py-1.5 text-xs font-mono text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
              >
                Link PR
              </button>
            </form>
          </div>

          {/* Comments & @Mentions */}
          <div className="border-t border-white/10 pt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                Comments ({taskComments.length})
              </h3>
              <span className="text-xs text-zinc-400">
                Mention teammates with {members.map((m) => `@${m.handle}`).join(', ')}
              </span>
            </div>

            <div className="space-y-2.5">
              {taskComments.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  No comments yet. Mention a teammate to trigger an event-driven notification.
                </p>
              ) : (
                taskComments.map((c) => {
                  const author = memberMap.get(c.authorId);
                  return (
                    <div
                      key={c.id}
                      className="rounded-lg border border-white/10 bg-[#0F1014] p-3.5"
                    >
                      <div className="flex items-center justify-between text-xs text-zinc-400 mb-1.5">
                        <span className="inline-flex items-center gap-2 font-medium text-white">
                          <Avatar
                            src={author?.avatarUrl}
                            name={author?.name ?? 'User'}
                            size="xs"
                          />
                          {author?.name ?? 'Teammate'}
                        </span>
                        <span className="font-mono tabular-nums">
                          {new Date(c.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-sm text-zinc-300 leading-relaxed">{c.body}</p>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={handleCommentSubmit} className="flex gap-2">
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Write a comment... (e.g. @maya please verify DLQ metrics)"
                aria-label="Add comment"
                className="flex-1 rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={submittingComment || !commentBody.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                Post
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
