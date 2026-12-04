import { useState } from 'react';
import { RotateCcw, ShieldCheck, ShieldOff } from 'lucide-react';
import type {
  AuditLogEntry,
  DomainEvent,
  Member,
  RouteMetric,
} from '../types/teamboard';

interface ReliabilityAndEventsViewProps {
  events: DomainEvent[];
  auditLogs: AuditLogEntry[];
  metrics: RouteMetric[];
  members: Member[];
  circuitBreakerOpen: boolean;
  onReplayDlq: () => Promise<number>;
  onToggleCircuitBreaker: (open: boolean) => Promise<void>;
}

export function ReliabilityAndEventsView({
  events,
  auditLogs,
  metrics,
  members,
  circuitBreakerOpen,
  onReplayDlq,
  onToggleCircuitBreaker,
}: ReliabilityAndEventsViewProps) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const dlqCount = events.filter((e) => e.status === 'dlq').length;

  async function handleReplay() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const count = await onReplayDlq();
      setMessage(`Replayed ${count} dead-letter event(s) cleanly.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Replay failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleBreaker() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await onToggleCircuitBreaker(!circuitBreakerOpen);
      setMessage(
        !circuitBreakerOpen
          ? 'AI Circuit Breaker opened — AI calls now fail fast while Kanban remains healthy.'
          : 'AI Circuit Breaker closed — AI endpoints restored.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to toggle breaker.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-white/10 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-bold tracking-tight text-white">
            Events, Observability &amp; Reliability
          </h1>
          <p className="text-sm text-zinc-400">
            Domain outbox stream, dead-letter queue recovery, circuit breaker chaos toggle, and OpenTelemetry route traces.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || dlqCount === 0}
            onClick={handleReplay}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/20 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Replay DLQ ({dlqCount})
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleBreaker}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              circuitBreakerOpen
                ? 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                : 'bg-rose-600 text-white hover:bg-rose-500'
            }`}
          >
            {circuitBreakerOpen ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5" />
                Close AI Circuit Breaker
              </>
            ) : (
              <>
                <ShieldOff className="h-3.5 w-3.5" />
                Trip AI Circuit Breaker
              </>
            )}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {message && (
        <div className="rounded-lg border border-white/15 bg-[#16181F] px-4 py-3 text-sm text-zinc-100">
          {message}
        </div>
      )}

      {/* Event Stream */}
      <section className="rounded-xl border border-white/10 bg-[#16181F] overflow-hidden">
        <div className="border-b border-white/10 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            Domain Event Outbox &amp; DLQ ({events.length})
          </h2>
          <span className="text-xs text-zinc-400">Idempotent consumer deduplication active</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-[#1B1E27] font-medium text-zinc-300">
              <tr>
                <th className="px-4 py-3">Event Type</th>
                <th className="px-4 py-3">Summary</th>
                <th className="px-4 py-3">Trace ID</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {events.map((evt) => (
                <tr key={evt.eventId} className="hover:bg-[#1D2029] transition-colors">
                  <td className="px-4 py-2.5 font-mono font-medium text-white">
                    {evt.eventType}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-300">{evt.payloadSummary}</td>
                  <td className="px-4 py-2.5 font-mono text-zinc-400">{evt.traceId}</td>
                  <td
                    className={`px-4 py-2.5 font-medium ${
                      evt.status === 'dlq'
                        ? 'text-rose-400'
                        : evt.status === 'retrying'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {evt.status === 'dlq' ? 'DLQ (Failed)' : evt.status}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-400 tabular-nums">
                    {new Date(evt.createdAt).toLocaleTimeString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Route Telemetry */}
        <section className="rounded-xl border border-white/10 bg-[#16181F] overflow-hidden">
          <div className="border-b border-white/10 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-white">API Gateway Route Metrics</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left text-xs">
              <thead className="border-b border-white/10 bg-[#1B1E27] font-medium text-zinc-300">
                <tr>
                  <th className="w-1/2 px-3 py-3">Route</th>
                  <th className="w-16 px-2 py-3 text-right">Reqs</th>
                  <th className="w-14 px-2 py-3 text-right">Errs</th>
                  <th className="w-20 px-3 py-3 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {metrics.map((m) => (
                  <tr key={m.route} className="hover:bg-[#1D2029] transition-colors">
                    <td className="truncate px-3 py-2.5 font-mono text-white" title={m.route}>
                      {m.route}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                      {m.requests}
                    </td>
                    <td
                      className={`px-2 py-2.5 text-right font-mono tabular-nums whitespace-nowrap ${
                        m.errors > 0 ? 'text-rose-400 font-semibold' : 'text-zinc-400'
                      }`}
                    >
                      {m.errors}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-zinc-300 whitespace-nowrap">
                      {m.avgLatencyMs} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Security Audit Trail */}
        <section className="rounded-xl border border-white/10 bg-[#16181F] overflow-hidden">
          <div className="border-b border-white/10 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-white">Security &amp; RBAC Audit Log</h2>
          </div>
          <div className="divide-y divide-white/10">
            {auditLogs.length === 0 ? (
              <p className="p-5 text-xs text-zinc-400">No audit entries recorded yet.</p>
            ) : (
              auditLogs.map((log) => {
                const actor = memberMap.get(log.actorId);
                return (
                  <div key={log.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                    <div>
                      <span className="font-mono font-medium text-white">{log.action}</span>
                      <span className="mx-1.5 text-zinc-600">·</span>
                      <span className="text-zinc-300">{log.target}</span>
                      <span className="ml-2 text-zinc-400">
                        by {actor ? `${actor.name} (${actor.role})` : log.actorId}
                      </span>
                    </div>
                    <span className="font-mono text-zinc-400 tabular-nums shrink-0 ml-3">
                      {new Date(log.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
