import { useState, type FormEvent } from 'react';
import { CheckCircle2, FileText, ListPlus, Search, ShieldAlert } from 'lucide-react';
import type { Board, ProposedTask, RagCitation, Workspace } from '../types/teamboard';

interface AiWorkspaceViewProps {
  workspace: Workspace;
  boards: Board[];
  activeBoardId: string;
  circuitBreakerOpen: boolean;
  onGenerateTasks: (brief: string) => Promise<{ proposals: ProposedTask[]; tokensUsed: number }>;
  onApproveTasks: (boardId: string, tasks: ProposedTask[]) => Promise<void>;
  onWeeklySummary: (boardId: string) => Promise<{ summary: string; tokensUsed: number }>;
  onRagQuery: (
    query: string,
  ) => Promise<{ answer: string; citations: RagCitation[]; tokensUsed: number }>;
}

const SAMPLE_RAG_QUERIES = [
  'What did we decide about the login bug?',
  'How does our Kafka DLQ and idempotency work?',
  'What is our circuit breaker degradation strategy?',
];

export function AiWorkspaceView({
  workspace,
  boards,
  activeBoardId,
  circuitBreakerOpen,
  onGenerateTasks,
  onApproveTasks,
  onWeeklySummary,
  onRagQuery,
}: AiWorkspaceViewProps) {
  const [ragInput, setRagInput] = useState('What did we decide about the login bug?');
  const [ragLoading, setRagLoading] = useState(false);
  const [ragError, setRagError] = useState('');
  const [ragResult, setRagResult] = useState<{
    answer: string;
    citations: RagCitation[];
    tokensUsed: number;
  } | null>(null);

  const [brief, setBrief] = useState(
    'Build multi-tenant webhook delivery with HMAC signatures, exponential retry backoff, and a UI log viewer.',
  );
  const [planLoading, setPlanLoading] = useState(false);
  const [planError, setPlanError] = useState('');
  const [proposals, setProposals] = useState<Array<ProposedTask & { selected: boolean }>>([]);
  const [targetBoardId, setTargetBoardId] = useState(activeBoardId);
  const [approveMessage, setApproveMessage] = useState('');

  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [weeklySummary, setWeeklySummary] = useState<string | null>(null);

  async function handleRagSubmit(e: FormEvent) {
    e.preventDefault();
    if (!ragInput.trim()) return;
    setRagLoading(true);
    setRagError('');
    try {
      const res = await onRagQuery(ragInput.trim());
      setRagResult(res);
    } catch (err) {
      setRagError(err instanceof Error ? err.message : 'RAG query failed.');
    } finally {
      setRagLoading(false);
    }
  }

  async function handleGenerateSubmit(e: FormEvent) {
    e.preventDefault();
    if (!brief.trim()) return;
    setPlanLoading(true);
    setPlanError('');
    setApproveMessage('');
    try {
      const res = await onGenerateTasks(brief.trim());
      setProposals(res.proposals.map((p) => ({ ...p, selected: true })));
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Task generation failed.');
    } finally {
      setPlanLoading(false);
    }
  }

  async function handleApproveSelected() {
    const selected = proposals.filter((p) => p.selected);
    if (selected.length === 0) return;
    setPlanError('');
    try {
      await onApproveTasks(targetBoardId, selected);
      setApproveMessage(`Added ${selected.length} approved tasks to the board.`);
      setProposals([]);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Failed to commit approved tasks.');
    }
  }

  async function handleSummaryClick() {
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const res = await onWeeklySummary(targetBoardId);
      setWeeklySummary(res.summary);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Failed to summarize board.');
    } finally {
      setSummaryLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-white/10 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            Workspace AI &amp; RAG Assistant
          </h1>
          <p className="text-sm text-zinc-400">
            Tenant-isolated RAG search, human-approved sprint planning, and weekly progress synthesis.
          </p>
        </div>

        <div className="rounded-lg border border-white/15 bg-[#16181F] px-3.5 py-2 text-xs text-zinc-300 font-mono tabular-nums self-start sm:self-auto">
          Quota: <span className="font-semibold text-white">{workspace.aiTokensUsed.toLocaleString()}</span> /{' '}
          {workspace.aiTokenQuota.toLocaleString()} tokens
        </div>
      </div>

      {circuitBreakerOpen && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-sm text-amber-200"
        >
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
          <div>
            <p className="font-semibold text-white">AI Circuit Breaker is Open</p>
            <p className="mt-0.5 text-amber-200/90">
              AI generation and RAG endpoints are gracefully degraded to protect platform latency. Kanban boards and Yjs CRDT collaboration remain fully operational. You can close the breaker in Reliability.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Workspace RAG Q&A */}
        <section className="rounded-xl border border-white/10 bg-[#16181F] p-6 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              Workspace RAG Knowledge Search
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Retrieves indexed tasks, comments, and board specs strictly inside {workspace.name}.
            </p>
          </div>

          <form onSubmit={handleRagSubmit} className="flex gap-2">
            <input
              type="text"
              value={ragInput}
              onChange={(e) => setRagInput(e.target.value)}
              placeholder="Ask anything about past decisions, tasks, or bugs..."
              aria-label="Ask workspace RAG question"
              className="flex-1 rounded-lg border border-white/15 bg-[#1D2029] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={ragLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Search className="h-4 w-4" />
              {ragLoading ? 'Searching...' : 'Ask'}
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_RAG_QUERIES.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setRagInput(q)}
                className="rounded-lg border border-white/10 bg-[#1D2029] px-2.5 py-1 text-xs text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
              >
                {q}
              </button>
            ))}
          </div>

          {ragError && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
              {ragError}
            </p>
          )}

          {ragResult && (
            <div className="space-y-3 border-t border-white/10 pt-4">
              <div className="text-sm leading-relaxed text-zinc-200 whitespace-pre-line">
                {ragResult.answer}
              </div>

              {ragResult.citations.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-zinc-300">
                    Retrieved Tenant Citations ({ragResult.tokensUsed} tokens)
                  </p>
                  <ul className="divide-y divide-white/10 rounded-lg border border-white/10 bg-[#0F1014]">
                    {ragResult.citations.map((c, idx) => (
                      <li key={c.id} className="px-3 py-2 text-xs">
                        <div className="flex items-center justify-between font-medium text-white">
                          <span>
                            [{idx + 1}] {c.label}
                          </span>
                          <span className="font-mono text-emerald-400 tabular-nums">
                            score {c.score}
                          </span>
                        </div>
                        <p className="mt-0.5 text-zinc-400 line-clamp-2">{c.excerpt}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Weekly Summary */}
        <section className="rounded-xl border border-white/10 bg-[#16181F] p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-white">
                Weekly Progress Digest
              </h2>
              <p className="mt-1 text-xs text-zinc-400">
                Generates a factual engineering summary of shipped work, risks, and blockers.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSummaryClick}
              disabled={summaryLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5" />
              {summaryLoading ? 'Summarizing...' : 'Generate Weekly Summary'}
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-zinc-300">
            <label htmlFor="summary-board-select" className="font-medium">
              Target Board:
            </label>
            <select
              id="summary-board-select"
              value={targetBoardId}
              onChange={(e) => setTargetBoardId(e.target.value)}
              className="rounded-lg border border-white/15 bg-[#1D2029] px-2.5 py-1 text-xs text-white focus:border-rose-500 focus:outline-none"
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id} className="bg-[#16181F] text-white">
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          {summaryError && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
              {summaryError}
            </p>
          )}

          {weeklySummary ? (
            <div className="rounded-lg border border-white/10 bg-[#0F1014] p-4 text-sm leading-relaxed text-zinc-200 whitespace-pre-line">
              {weeklySummary}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-white/10 bg-[#0F1014]/60 p-8 text-center text-xs text-zinc-400">
              Click &ldquo;Generate Weekly Summary&rdquo; to synthesize live board progress.
            </div>
          )}
        </section>
      </div>

      {/* Human-in-the-Loop AI Sprint Planner */}
      <section className="rounded-xl border border-white/10 bg-[#16181F] p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-white">
            AI Task Planner (Human-in-the-Loop Approval)
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Describe a feature or milestone. Gemini proposes structured tasks with priorities and due dates—nothing is written to the board until you review and approve.
          </p>
        </div>

        <form onSubmit={handleGenerateSubmit} className="space-y-3">
          <textarea
            rows={3}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            aria-label="Feature specification brief"
            placeholder="Describe the feature or sprint goal..."
            className="w-full rounded-lg border border-white/15 bg-[#0F1014] p-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-rose-500 focus:outline-none"
          />

          <div className="flex items-center justify-between gap-3">
            <button
              type="submit"
              disabled={planLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              <ListPlus className="h-4 w-4" />
              {planLoading ? 'Drafting Plan...' : 'Draft Proposed Tasks'}
            </button>

            {approveMessage && (
              <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                {approveMessage}
              </span>
            )}
          </div>
        </form>

        {planError && (
          <p className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-3 py-2 text-sm text-rose-200">
            {planError}
          </p>
        )}

        {proposals.length > 0 && (
          <div className="space-y-3 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Review Proposed Tasks ({proposals.filter((p) => p.selected).length} selected)
              </h3>
              <button
                type="button"
                onClick={handleApproveSelected}
                className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Approve &amp; Add Selected
              </button>
            </div>

            <div className="divide-y divide-white/10 rounded-lg border border-white/10 bg-[#0F1014]">
              {proposals.map((p, idx) => (
                <label
                  key={idx}
                  className="flex items-start gap-3 p-3.5 hover:bg-white/5 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={p.selected}
                    onChange={(e) =>
                      setProposals((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, selected: e.target.checked } : item,
                        ),
                      )
                    }
                    className="mt-1 h-4 w-4 rounded border-white/20 bg-[#1D2029] accent-rose-600"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-white">{p.title}</span>
                      <span className="font-mono text-xs text-zinc-400">
                        {p.priority} · {p.category} · due {p.dueDate}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">{p.rationale}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
