import { useEffect, useState } from "react";
import type { Billing, PlanInfo } from "../../../prefill-notes/apps/notes-web/src/api";
import "./plan-card.css";

type Account = { plan: { id: string; name: string; storage_limit_bytes: number; storage_used_bytes: number } };
type Period = "month" | "year";
type PlanIntent = { plan: "personal" | "pro"; period: Period };
function readPlanIntent(): PlanIntent | null {
  try {
    const value = JSON.parse(sessionStorage.getItem("prefill-plan-intent") || "null");
    return value && ["personal", "pro"].includes(value.plan) && ["month", "year"].includes(value.period) ? value as PlanIntent : null;
  } catch { return null; }
}
type PlanApi<T> = {
  billing: () => Promise<Billing>;
  me: () => Promise<T | null>;
  checkout: (plan: string, interval: Period) => Promise<{ url: string }>;
  changePlan: (plan: string, interval: Period) => Promise<unknown>;
  cancelPlan: () => Promise<unknown>;
  resumePlan: () => Promise<unknown>;
  billingPortal: () => Promise<{ url: string }>;
  computeOverage: (capCents: number) => Promise<{ url: string | null }>;
};

export function planBytes(bytes: number): string {
  if (bytes >= 1073741824) return `${+(bytes / 1073741824).toFixed(1)} GB`;
  if (bytes >= 1048576) return `${+(bytes / 1048576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${+(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
const price = (cents: number) => `$${+(cents / 100).toFixed(2)}`;
type Compute = {
  limits: { hours_monthly: number; concurrent: number; timeout_minutes: number; max_weight: number };
  used_weighted_seconds: number; reserved_weighted_seconds: number; remaining_weighted_seconds: number;
  active: number; overage_enabled: boolean; cycle_end?: string;
};
const hours = (seconds: number) => `${+(seconds / 3600).toFixed(2)} h`;

/** Shared account screen for every product. Billing and limits come from Accounts. */
export function PlanCard<T extends Account>({ me, api, describeError, onChanged, onBack }: {
  me: T; api: PlanApi<T>; describeError: (error: unknown) => string;
  onChanged: (me: T) => void; onBack: () => void;
}) {
  const [billing, setBilling] = useState<Billing | null>(null);
  const [loadError, setLoadError] = useState("");
  const [intent] = useState(readPlanIntent);
  const [period, setPeriod] = useState<Period>(intent?.period ?? "month");
  useEffect(() => {
    try { sessionStorage.removeItem("prefill-plan-intent"); } catch { /* Storage may be unavailable. */ }
  }, []);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [pendingSwitch, setPendingSwitch] = useState<PlanInfo | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cap, setCap] = useState("");
  const [compute, setCompute] = useState<Compute | null>(null);
  const [computeFailed, setComputeFailed] = useState(false);

  function load() {
    setLoadError("");
    api.billing().then(setBilling, e => setLoadError(describeError(e)));
  }
  useEffect(() => {
    load();
    const controller = new AbortController();
    const refreshUsage = () => fetch("/code/api/compute", { credentials: "same-origin", headers: { "x-prefill-app": "code" }, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error("Compute usage unavailable");
        const result = await response.json() as Compute;
        if (!result.limits || !Number.isFinite(result.used_weighted_seconds)) throw Error("Invalid compute usage");
        setComputeFailed(false);
        setCompute(result);
      }).catch(() => { if (!controller.signal.aborted) setComputeFailed(true); });
    void refreshUsage();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshUsage();
    }, 30000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [me.plan.id]);
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) { setBusy(""); setError(""); load(); }
    };
    addEventListener("pageshow", onShow);
    return () => removeEventListener("pageshow", onShow);
  }, []);

  const current = billing?.current;
  async function updateOverage(cents: number) {
    if (busy || !Number.isSafeInteger(cents) || cents < 0 || cents > 100000) return;
    setBusy("overage"); setError("");
    try {
      const result = await api.computeOverage(cents);
      if (result.url) { location.assign(result.url); return; }
      setBilling(await api.billing());
      setCap("");
    } catch (e) { setError(describeError(e)); }
    finally { setBusy(""); }
  }
  const capCents = Math.round(Number(cap) * 100);
  const validCap = /^\d+(?:\.\d{1,2})?$/.test(cap) && capCents > 0 && capCents <= 100000;
  const used = current?.storage_used_bytes ?? me.plan.storage_used_bytes;
  const limit = me.plan.storage_limit_bytes;
  const ratio = limit > 0 ? used / limit : 0;
  const free = billing?.plans.find(p => p.id === "free");
  const date = current?.renews_at ? new Date(current.renews_at).toLocaleDateString(undefined, { dateStyle: "long" }) : "the end of the period";

  async function go(key: string, start: () => Promise<{ url: string }>) {
    if (busy) return;
    setBusy(key); setError("");
    try { location.assign((await start()).url); }
    catch (e) { setError(describeError(e)); setBusy(""); }
  }
  async function change(key: string, action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(key); setError("");
    try {
      await action();
      setConfirmCancel(false);
      await new Promise(resolve => setTimeout(resolve, 2500));
      const latest = await api.me();
      if (latest) onChanged(latest);
      setBilling(await api.billing());
    } catch (e) { setError(describeError(e)); load(); }
    finally { setBusy(""); }
  }

  function selectPlan(plan: PlanInfo) {
    if (current?.subscribed) setPendingSwitch(plan);
    else void go(plan.id, () => api.checkout(plan.id, period));
  }

  return <section className="account-plan" aria-labelledby="plan">
    <div className="account-plan-heading">
      <div><h2 id="plan">Plan and usage</h2><p>One plan covers every prefill app.</p></div>
      <span className="account-plan-badge">{me.plan.name}</span>
    </div>
    <div className="account-plan-usage">
      <div className="account-plan-line"><strong>Shared storage</strong><span>{planBytes(used)} of {planBytes(limit)}</span></div>
      <div className="account-plan-meter" role="meter" aria-label="Shared storage used" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}>
        <span style={{ width: `${Math.min(100, ratio * 100)}%` }} />
      </div>
      {ratio >= .8 && <p role="status" className="account-plan-warning">{ratio >= 1 ? "Storage is full. You can still read, export and delete your data." : "You have used at least 80% of your storage."}</p>}
    </div>
    <div className="account-plan-usage">
      <div className="account-plan-line"><strong>Cloud compute</strong><span>{compute ? `${hours(compute.used_weighted_seconds)} of ${compute.limits.hours_monthly} h` : "Usage"}</span></div>
      {compute ? <>
        <div className="account-plan-meter" role="meter" aria-label="Monthly cloud compute used" aria-valuemin={0}
          aria-valuemax={compute.limits.hours_monthly * 3600} aria-valuenow={Math.min(compute.used_weighted_seconds, compute.limits.hours_monthly * 3600)}>
          <span style={{ width: `${Math.min(100, compute.used_weighted_seconds / (compute.limits.hours_monthly * 3600) * 100)}%` }} />
        </div>
        <p className="account-plan-muted">{hours(compute.remaining_weighted_seconds)} remaining · {compute.active} active · up to {compute.limits.max_weight}× VM size</p>
        {compute.cycle_end && <p className="account-plan-muted">Resets {new Date(compute.cycle_end).toLocaleDateString(undefined, { dateStyle: "long" })} · No rollover</p>}
        {compute.reserved_weighted_seconds > 0 && <p className="account-plan-muted">{hours(compute.reserved_weighted_seconds)} reserved for current runs. Unused time returns when runs stop.</p>}
        {compute.used_weighted_seconds >= compute.limits.hours_monthly * 3600 && <p role="status" className="account-plan-warning">{compute.overage_enabled ? "Included hours used. Additional usage is billed up to your cap." : "Monthly cloud compute limit reached. Local runs remain available."}</p>}
        {compute.used_weighted_seconds < compute.limits.hours_monthly * 3600 && compute.used_weighted_seconds >= compute.limits.hours_monthly * 3600 * .8 && <p role="status" className="account-plan-warning">You have used at least 80% of your monthly cloud compute.</p>}
      </> : <p className="account-plan-muted">{computeFailed ? "Cloud compute usage is currently unavailable." : "Loading cloud compute usage…"}</p>}
    </div>
    {current?.files_deletion_at && <p role="status" className="account-plan-warning">
      Your paid plan has ended. Cleanup is scheduled for {new Date(current.files_deletion_at).toLocaleDateString(undefined, { dateStyle: "long" })}. Export or free space before then. <a href="/drive/">Review files in Drive</a>
    </p>}
    {current?.renews_at && <p className="account-plan-muted">{current.cancels ? "Ends" : "Renews"} on {date}{current.interval ? ` · billed ${current.interval === "year" ? "yearly" : "monthly"}` : ""}{current.status === "past_due" ? " · payment past due" : ""}</p>}
    {loadError && <p role="alert">{loadError} <button type="button" onClick={load}>Retry</button></p>}
    {!billing && !loadError && <p className="account-plan-muted">Loading plans…</p>}
    {billing && <>
      <div className="account-plan-line"><h3>Choose a plan</h3>
        <div className="account-plan-period" role="group" aria-label="Billing period">
          {(["month", "year"] as const).map(p => <button type="button" key={p} aria-pressed={period === p} disabled={!!busy} onClick={() => { setPendingSwitch(null); setPeriod(p); }}>{p === "month" ? "Monthly" : "Yearly"}</button>)}
        </div>
      </div>
      {intent && <p className="account-plan-muted" role="status">Review your requested plan and billing period before upgrading.</p>}
      {!billing.enabled && <p className="account-plan-muted">Paid checkout is currently unavailable.</p>}
      {pendingSwitch && current?.subscribed && <div className="account-plan-overage" role="group" aria-label="Confirm plan change">
        <h3>Switch to {pendingSwitch.name}?</h3>
        <p>Your new price is {price(period === "year" ? pendingSwitch.price_yearly_cents : pendingSwitch.price_monthly_cents)} per {period}. Polar will prorate the remaining time on your current plan. A charge or credit may apply.</p>
        <button type="button" className="account-plan-action" disabled={!!busy} onClick={() => {
          setPendingSwitch(null);
          void change(pendingSwitch.id, () => api.changePlan(pendingSwitch.id, period));
        }}>Confirm change</button>{" "}
        <button type="button" disabled={!!busy} onClick={() => setPendingSwitch(null)}>Keep current plan</button>
      </div>}
      <div className="account-plan-options">
        {billing.plans.map(p => {
          const here = me.plan.id === p.id;
          const short = Math.max(0, used - p.storage_limit_bytes);
          const samePeriod = current?.interval === period;
          const cents = period === "year" ? p.price_yearly_cents : p.price_monthly_cents;
          return <article className={"account-plan-option" + (here ? " current" : "")} key={p.id}>
            <div className="account-plan-line"><h4>{p.name}</h4><span>{here && <span className="account-plan-badge">Current plan</span>}{intent?.plan === p.id && !here && <span className="account-plan-badge">Requested plan</span>}</span></div>
            <p className="account-plan-price">{p.paid ? <>{price(cents)} <small>/ {period}</small></> : <>Free <small>forever</small></>}</p>
            <ul><li>{planBytes(p.storage_limit_bytes)} shared storage</li>
              <li>{p.compute_hours_monthly} hours of cloud compute per month</li>
              {(p.id === "free" || p.id === "personal") && <li>Standard cloud VM</li>}
              {p.id === "pro" && <li>Standard, 2× and 4× cloud VMs</li>}
              {!p.paid && <li>All prefill apps</li>}
            </ul>
            {p.paid && (!here || !samePeriod) && <button type="button" className="account-plan-action" disabled={!billing.enabled || !!busy || short > 0 || cents <= 0} onClick={() => selectPlan(p)}>
              {busy === p.id ? "Opening…" : current?.subscribed ? `Switch to ${p.name} ${period === "year" ? "yearly" : "monthly"}` : `Upgrade to ${p.name}`}
            </button>}
            {short > 0 && !here && <p className="account-plan-warning">Free up {planBytes(short)} before switching to this plan. <button type="button" onClick={onBack}>Back to workspace</button></p>}
          </article>;
        })}
      </div>
      <p className="account-plan-muted"><a href="/pricing/">Compare public pricing</a>. Cloud VMs stop after 5 minutes of idle time. Local runs are unlimited. Bring your own model key with zero markup. Self hosting is free.</p>
      {billing.overage_enabled && me.plan.id !== "free" && <div className="account-plan-overage">
        <h3>Cloud compute overage</h3>
        <p className="account-plan-muted">Opt in to additional weighted cloud hours at $0.04 per hour. Set a monthly spending cap. Runs stop when the cap is reached.</p>
        {current?.compute_overage_active && <p role="status">Enabled · monthly cap {price(current.compute_overage_cap_cents)}</p>}
        <form onSubmit={event => { event.preventDefault(); if (validCap) void updateOverage(capCents); }}>
          <label htmlFor="compute-overage-cap">Monthly cap in USD</label>
          <div className="account-plan-line">
            <input id="compute-overage-cap" type="number" min="0.01" max="1000" step="0.01" value={cap} onChange={event => setCap(event.target.value)} placeholder="Enter a cap" required />
            <button className="account-plan-action" type="submit" disabled={!!busy || !validCap}>{current?.compute_overage_active ? "Update cap" : "Opt in to overage"}</button>
          </div>
        </form>
        {current?.compute_overage_active && <button type="button" disabled={!!busy} onClick={() => void updateOverage(0)}>Disable overage</button>}
      </div>}
      {billing.enabled && current?.subscribed && free && <div className="account-plan-manage">
        {current.cancels ? <button type="button" disabled={!!busy} onClick={() => void change("resume", api.resumePlan)}>Keep my plan</button> :
          confirmCancel ? <>
            <p>Your plan ends on {date}. The free plan includes {planBytes(free.storage_limit_bytes)} of storage.</p>
            {used > free.storage_limit_bytes && <p className="account-plan-warning">Export or free space before the scheduled cleanup date.</p>}
            <button type="button" disabled={!!busy} onClick={() => void change("cancel", api.cancelPlan)}>Confirm cancellation</button>
            <button type="button" onClick={() => setConfirmCancel(false)}>Keep my plan</button>
          </> : <button type="button" onClick={() => setConfirmCancel(true)}>Cancel plan</button>}
      </div>}
      {current?.can_manage && <button type="button" disabled={!!busy} onClick={() => void go("portal", api.billingPortal)}>Manage billing, card and invoices</button>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
