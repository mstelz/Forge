import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/confirm-dialog";

type Device = "wear" | "health-connect";
type Action = "code" | "device";

export async function manageDevice(action: Action, token: string, device: Device) {
  const response = await fetch(`/api/v1/${device}/${action}`, {
    method: action === "code" ? "POST" : "DELETE",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401) return "unauthorized";
  if (!response.ok) throw new Error("Pairing request failed");
  if (action === "device") return null;
  const { code } = await response.json();
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) throw new Error("Invalid pairing code");
  return code;
}

export function DevicePairing({ device }: { device: Device }) {
  const phone = device === "health-connect";
  const name = phone ? "phone" : "watch";
  const [code, setCode] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    const timeout = window.setTimeout(() => setCode(null), 300000);
    return () => window.clearTimeout(timeout);
  }, [code]);

  async function request(action: Action) {
    setPending(true);
    setMessage("");
    setCode(null);
    try {
      const result = await manageDevice(action, token?.trim() ?? "", device);
      if (result === "unauthorized") {
        setToken("");
        setMessage("Enter your Forge server token and try again.");
      } else {
        setToken(null);
        setCode(result);
        if (!result) setMessage(phone ? "Phone access revoked." : "Watch access revoked.");
      }
    } catch {
      setMessage("Couldn’t update device access. Check your server connection and try again.");
    } finally {
      setPending(false);
      setConfirm(false);
    }
  }

  return (
    <div className="mx-4 rounded-[var(--radius-card)] bg-[var(--surface)] px-4 pt-3 pb-1">
      <p className="text-sm font-medium">{phone ? "Health Connect" : "Watch pairing"}</p>
      <p className="mt-1 text-xs text-[var(--text-muted)]">
        {phone ? "Open Settings → Health Connect in the Forge Android app to send workouts or import activities and body weight from connected apps. Only the older Forge Health app needs a phone code." :
          "Pair one watch to log sets, adjust rests and upload runs with GPS and heart rate. Pair again to enable run uploads on an older pairing. This replaces the previous watch."}
      </p>
      {token !== null && (
        <input type="password" autoComplete="off" placeholder="FORGE_TOKEN" aria-label="Forge server token"
          className="mt-2 w-full rounded-lg border border-[var(--border)] p-2"
          value={token} onChange={event => setToken(event.target.value)} />
      )}
      <div role="status" className="mt-2 text-xs text-[var(--text-muted)]">
        {message}
        {code && <>
          <p className="break-all">On your {name}, enter your HTTPS server address ({window.location.host}) and this one-time code within five minutes.</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums tracking-widest text-[var(--accent)]">{code}</p>
        </>}
      </div>
      <div className="flex justify-between gap-3 text-xs font-semibold">
        <button type="button" disabled={pending} onClick={() => void request("code")}
          className="min-h-11 text-[var(--accent)] disabled:opacity-40">{code ? "Get new code" : "Get pairing code"}</button>
        <button type="button" disabled={pending} onClick={() => setConfirm(true)}
          className="min-h-11 text-[var(--text-muted)] disabled:opacity-40">Revoke access</button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Revoke ${name} access?`}
        description={phone ? "Stops future phone sync. Existing Health Connect records remain." : "The watch will need a new code to access your workout."}
        pending={pending} tone="danger" confirmLabel="Revoke access" onConfirm={() => void request("device")} />
    </div>
  );
}
