import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { z } from "zod";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { android } from "../../lib/android";
import { reconcileNow } from "../../sync/reconcile";

const statusSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  lastSyncAt: z.int().nullable(),
  lastAccepted: z.int().nullable(),
  error: z.string().nullable(),
  redirectUri: z.url().nullable(),
});
type Status = z.infer<typeof statusSchema>;
type Action = "status" | "connect" | "sync" | "disconnect";

class RequestError extends Error {}

export function callbackSuggestion(origin: string) {
  const { hostname, protocol } = new URL(origin);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  const domain = protocol === "https:" && /\.[a-z]{2,}$/i.test(hostname) &&
    !/\.(local|lan|internal|home|test|arpa|localhost)$/i.test(hostname);
  if (!loopback && !domain) return null;
  return origin + "/api/v1/google-health/callback";
}

export async function googleRequest(action: Action, token: string) {
  const post = action !== "status";
  const response = await fetch(`/api/v1/google-health/${action}`, {
    method: post ? "POST" : "GET",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(post ? { "Content-Type": "application/json" } : {}),
    },
    body: post ? "{}" : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(action === "sync" ? 120000 : 15000),
  });
  if (response.status === 401) return { type: "locked" } as const;
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    if (typeof data?.error === "string") throw new RequestError(data.error);
    throw new Error();
  }
  if (action === "disconnect") return { type: action } as const;
  const data = await response.json();
  if (action === "status") return { type: action, status: statusSchema.parse(data) } as const;
  if (action === "sync") return { type: action, accepted: z.int().nonnegative().parse(data.accepted) } as const;

  const url = new URL(data.url);
  if (url.origin !== "https://accounts.google.com" || url.username || url.password) throw new Error();
  return { type: action, url: url.href } as const;
}

const primary = "min-h-11 font-semibold text-[var(--accent)] disabled:opacity-40";

export function GoogleHealth() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState<Action | null>("status");
  const [token, setToken] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const outcome = params.get("googleHealth");
    if (!outcome) return;
    card.current?.scrollIntoView({ block: "center" });
    if (outcome === "error") setMessage("Google Health connection failed or was canceled. Try again.");
    setParams(current => {
      const next = new URLSearchParams(current);
      next.delete("googleHealth");
      return next;
    }, { replace: true });
  }, [params, setParams]);

  async function request(action: Action, active = () => true) {
    setPending(action);
    if (action !== "status") setMessage("");
    try {
      const result = await googleRequest(action, token?.trim() ?? "");
      if (!active()) return;
      switch (result.type) {
        case "locked":
          setToken("");
          setStatus(undefined);
          setMessage("Enter the Forge server token to manage Google Health.");
          break;
        case "status":
          setStatus(result.status);
          if (result.status.lastSyncAt && result.status.lastSyncAt !== status?.lastSyncAt) void reconcileNow();
          break;
        case "connect":
          window.location.assign(result.url);
          break;
        case "sync":
          setMessage(result.accepted === 0 ? "You're up to date." : `Added or updated ${result.accepted} record${result.accepted === 1 ? "" : "s"}.`);
          setRefresh(n => n + 1);
          break;
        case "disconnect":
          setStatus(undefined);
          setMessage("Disconnected. Imported records remain in Forge.");
          setRefresh(n => n + 1);
          break;
      }
    } catch (error) {
      if (active()) {
        setMessage(error instanceof RequestError ? error.message : "Couldn't reach Google Health through Forge. Check your connection and try again.");
        if (action === "sync" || action === "disconnect") setRefresh(n => n + 1);
      }
    } finally {
      if (active()) {
        setPending(null);
        setConfirm(false);
      }
    }
  }

  useEffect(() => {
    let active = true;
    void request("status", () => active);
    return () => { active = false; };
  }, [refresh]);

  // The callback starts the first import asynchronously.
  useEffect(() => {
    if (!status?.configured || !status.connected || status.lastSyncAt || status.error || pending || message) return;
    const timer = window.setTimeout(() => setRefresh(n => n + 1), 5000);
    return () => window.clearTimeout(timer);
  }, [status, pending, message]);

  const callback = status?.redirectUri ?? callbackSuggestion(window.location.origin);
  const registeredOrigin = callback && new URL(callback).origin;
  return (
    <div ref={card} className="mx-4 space-y-2 rounded-[var(--radius-card)] bg-[var(--surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-[var(--text)]">Server imports</h3>
        {status?.connected && <span className="font-semibold text-[var(--accent)]">Connected</span>}
      </div>
      {!status?.connected && <p>Forge reads workouts, distance, average heart rate and body weight from Google Health and stores them on this server. Anyone with access to this Forge history can see them. Forge sends no changes back to Google.</p>}
      {status && !status.configured && <details>
        <summary className="cursor-pointer py-2 font-semibold text-[var(--accent)]">Set up Google Health on this server</summary>
        <p>Enable the Google Health API in Google Cloud. Create a web OAuth client and register the redirect URI.</p>
        {callback
          ? <code className="my-2 block select-all break-all rounded-lg bg-[var(--surface-elevated)] p-2">{callback}</code>
          : <p className="my-2">Open Forge on an HTTPS domain you own or on localhost to see the redirect URI. Google doesn't accept a private network IP.</p>}
        <p className="[overflow-wrap:anywhere]">Set GOOGLE_HEALTH_CLIENT_ID, GOOGLE_HEALTH_CLIENT_SECRET, GOOGLE_HEALTH_REDIRECT_URI and GOOGLE_HEALTH_ENCRYPTION_KEY on the server, then restart Forge.</p>
        <button type="button" className={primary} disabled={!!pending} onClick={() => setRefresh(n => n + 1)}>Check setup</button>
      </details>}
      {status?.configured && !status.connected && <p>Forge starts with the last 30 days, then checks every 15 minutes. To avoid duplicates, use one import source per activity.</p>}
      {status?.connected && status.configured && <p>
        {status.lastSyncAt
          ? `Last synced ${new Date(status.lastSyncAt).toLocaleString()} · Checks every 15 minutes`
          : status.error ? "No completed imports yet." : "Waiting for the first import…"}
      </p>}
      {status?.error && <p role="alert">{status.error}</p>}
      {message && message !== status?.error && <p role="status">{message}</p>}
      {!status && <form onSubmit={event => { event.preventDefault(); setMessage(""); setRefresh(n => n + 1); }}>
        {token !== null && <input type="password" autoComplete="off" placeholder="FORGE_TOKEN" aria-label="Forge server token for Google Health"
          className="w-full rounded-lg border border-[var(--border)] p-2" required
          value={token} onChange={event => setToken(event.target.value)} />}
        <button className={primary} disabled={!!pending}>{pending ? "Checking connection…" : token !== null ? "Unlock" : "Try again"}</button>
      </form>}
      {status?.configured && (!status.connected || status.error) && (android || registeredOrigin !== window.location.origin
        ? <p className="break-all">To connect, open Forge settings in your browser at {registeredOrigin}/settings.</p>
        : <button type="button" disabled={!!pending} className={primary} onClick={() => void request("connect")}>
            {pending === "connect" ? "Opening Google…" : status.connected ? "Reconnect Google Health" : "Connect Google Health"}
          </button>)}
      {status?.connected && <div className="flex justify-between gap-3">
        {status.configured && <button type="button" disabled={!!pending} className={primary} onClick={() => void request("sync")}>{pending === "sync" ? "Syncing…" : "Sync now"}</button>}
        <button type="button" disabled={!!pending} className="min-h-11 font-semibold disabled:opacity-40" onClick={() => setConfirm(true)}>Disconnect</button>
      </div>}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title="Disconnect Google Health?"
        description="This stops Google Health imports for this server. Existing workouts and weight entries stay in Forge."
        pending={!!pending} tone="danger" confirmLabel="Disconnect" onConfirm={() => void request("disconnect")} />
    </div>
  );
}
