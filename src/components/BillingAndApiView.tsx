import { useState } from 'react';
import { KeyRound, RefreshCw } from 'lucide-react';
import { canPerformAction } from '../lib/domain';
import type { Board, Member, PlanTier, Workspace } from '../types/teamboard';

interface BillingAndApiViewProps {
  workspace: Workspace;
  boards: Board[];
  members: Member[];
  currentActor: Member;
  onChangePlan: (plan: PlanTier) => Promise<void>;
  onRotateApiKey: () => Promise<void>;
}

export function BillingAndApiView({
  workspace,
  boards,
  members,
  currentActor,
  onChangePlan,
  onRotateApiKey,
}: BillingAndApiViewProps) {
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const canBill = canPerformAction(currentActor.role, 'manage_billing');
  const canRotate = canPerformAction(currentActor.role, 'manage_api_keys');
  const tokenPct = Math.min(
    100,
    Math.round((workspace.aiTokensUsed / Math.max(1, workspace.aiTokenQuota)) * 100),
  );

  async function handlePlanSwitch(target: PlanTier) {
    setBusy(true);
    setError('');
    setStatusMsg('');
    try {
      await onChangePlan(target);
      setStatusMsg(`Workspace subscription updated to ${target.toUpperCase()} plan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch plan.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRotateKey() {
    setBusy(true);
    setError('');
    setStatusMsg('');
    try {
      await onRotateApiKey();
      setStatusMsg('Rotated workspace REST API key and logged audit entry.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rotate API key.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-white/10 pb-5 space-y-1">
        <h1 className="font-display text-3xl font-bold tracking-tight text-white">
          Billing, Quotas &amp; Developer API
        </h1>
        <p className="text-sm text-zinc-400">
          Stripe test-mode tier enforcement, per-tenant AI token metering, and public REST API credentials.
        </p>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
          {statusMsg}
        </div>
      )}

      {/* Unified Metering Summary Strip */}
      <div className="grid grid-cols-1 divide-y divide-white/10 rounded-xl border border-white/10 bg-[#16181F] md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-5">
          <p className="text-xs font-medium text-zinc-400">AI Token Metering</p>
          <p className="mt-2 font-mono text-xl font-semibold text-white tabular-nums">
            {workspace.aiTokensUsed.toLocaleString()}{' '}
            <span className="text-sm font-normal text-zinc-500">
              / {workspace.aiTokenQuota.toLocaleString()}
            </span>
          </p>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full transition-all ${
                tokenPct > 85 ? 'bg-amber-500' : 'bg-rose-600'
              }`}
              style={{ width: `${tokenPct}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-zinc-400 font-mono tabular-nums">
            {tokenPct}% of monthly {workspace.plan.toUpperCase()} quota used
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-zinc-400">Active Boards</p>
          <p className="mt-2 font-mono text-xl font-semibold text-white tabular-nums">
            {boards.length}{' '}
            <span className="text-sm font-normal text-zinc-500">/ {workspace.maxBoards}</span>
          </p>
          <p className="mt-2 text-xs text-zinc-400">
            Enforced at board creation boundary per tenant.
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-zinc-400">Workspace Seats</p>
          <p className="mt-2 font-mono text-xl font-semibold text-white tabular-nums">
            {members.length}{' '}
            <span className="text-sm font-normal text-zinc-500">/ {workspace.maxSeats}</span>
          </p>
          <p className="mt-2 text-xs text-zinc-400">
            Acting as {currentActor.name} ({currentActor.role}).
          </p>
        </div>
      </div>

      {/* Plan Comparison */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div
          className={`rounded-xl border bg-[#16181F] p-6 space-y-4 ${
            workspace.plan === 'free' ? 'border-rose-500/80 ring-1 ring-rose-500/40' : 'border-white/10'
          }`}
        >
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">
                Free — For early-stage teams
              </h2>
              <p className="text-sm text-zinc-400 mt-0.5 font-mono">$0 / month</p>
            </div>
            {workspace.plan === 'free' && (
              <span className="text-xs font-semibold text-emerald-400">Current Plan</span>
            )}
          </div>
          <ul className="space-y-2 border-t border-white/10 pt-4 text-sm text-zinc-300">
            <li>Up to 2 Kanban boards</li>
            <li>Up to 4 workspace seats</li>
            <li>15,000 monthly Gemini AI tokens</li>
          </ul>
          <button
            type="button"
            disabled={busy || workspace.plan === 'free'}
            onClick={() => handlePlanSwitch('free')}
            className="w-full rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm font-medium text-white hover:bg-white/20 disabled:border-white/10 disabled:bg-white/5 disabled:text-zinc-400 disabled:cursor-default"
          >
            {workspace.plan === 'free'
              ? 'Active Plan'
              : canBill
                ? 'Downgrade to Free'
                : 'Owner Role Required'}
          </button>
        </div>

        <div
          className={`rounded-xl border bg-[#16181F] p-6 space-y-4 ${
            workspace.plan === 'pro' ? 'border-rose-500/80 ring-1 ring-rose-500/40' : 'border-white/10'
          }`}
        >
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">
                Pro — For scaling operations
              </h2>
              <p className="text-sm text-zinc-400 mt-0.5 font-mono">
                $29 / workspace / month (Stripe Test Mode)
              </p>
            </div>
            {workspace.plan === 'pro' && (
              <span className="text-xs font-semibold text-emerald-400">Current Plan</span>
            )}
          </div>
          <ul className="space-y-2 border-t border-white/10 pt-4 text-sm text-zinc-300">
            <li>Up to 50 Kanban boards</li>
            <li>Up to 25 workspace seats with RBAC</li>
            <li>250,000 monthly Gemini AI tokens + RAG priority</li>
          </ul>
          <button
            type="button"
            disabled={busy || workspace.plan === 'pro'}
            onClick={() => handlePlanSwitch('pro')}
            className="w-full rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:border disabled:border-white/10 disabled:bg-white/10 disabled:text-zinc-300 disabled:cursor-default"
          >
            {workspace.plan === 'pro'
              ? 'Active Plan'
              : canBill
                ? 'Upgrade to Pro (Stripe Test)'
                : 'Owner Role Required'}
          </button>
        </div>
      </div>

      {/* Developer API & Webhooks */}
      <section className="rounded-xl border border-white/10 bg-[#16181F] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              Public REST API &amp; GitHub Integration
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              Rotate tenant-scoped API keys or inspect outbound webhook endpoints.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleRotateKey}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-medium text-white hover:bg-white/20 disabled:opacity-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {canRotate ? 'Rotate API Key' : 'Rotate Key (Admin/Owner)'}
          </button>
        </div>

        <div className="grid grid-cols-1 divide-y divide-white/10 rounded-lg border border-white/10 bg-[#0F1014] md:grid-cols-3 md:divide-x md:divide-y-0 text-sm">
          <div className="p-4">
            <p className="text-xs text-zinc-400 flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5" />
              Workspace API Key
            </p>
            <p className="mt-1.5 font-mono text-xs font-medium text-white">
              {workspace.apiKeyPreview}
            </p>
          </div>
          <div className="p-4 min-w-0">
            <p className="text-xs text-zinc-400">Outbound Webhook Target</p>
            <p className="mt-1.5 font-mono text-xs font-medium text-white truncate">
              {workspace.webhookUrl}
            </p>
          </div>
          <div className="p-4">
            <p className="text-xs text-zinc-400">Connected GitHub Repo</p>
            <p className="mt-1.5 font-mono text-xs font-medium text-white">
              {workspace.githubRepo}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
