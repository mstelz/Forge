import { useState } from "react";
import { RunRecordingSchema, type RunRecording } from "../../../shared/run";
import { formatDistance } from "../../lib/units";
import { formatHms } from "../../lib/time";
import { projectRoute, runPace } from "../../lib/run-route";

export function RunDetail({ id, unit }: { id: string; unit: "km" | "mi" }) {
  const [run, setRun] = useState<RunRecording>();
  const [status, setStatus] = useState<"idle" | "loading" | "locked" | "error">("idle");

  async function load(token: string) {
    setStatus("loading");
    try {
      const response = await fetch("/api/v1/sessions/" + encodeURIComponent(id) + "/run", {
        cache: "no-store", redirect: "error",
        headers: token ? { Authorization: "Bearer " + token } : {},
      });
      if (response.status === 401) return setStatus("locked");
      if (!response.ok) throw new Error();
      const data = RunRecordingSchema.parse(await response.json());
      if (data.id !== id) throw new Error();
      setRun(data);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }

  if (!run) return (
    <form className="space-y-2" onSubmit={event => {
      event.preventDefault();
      void load(String(new FormData(event.currentTarget).get("token") ?? "").trim());
    }}>
      {status === "locked" && <label className="block text-sm">Enter the Forge server token to view this route
        <input name="token" type="password" autoComplete="off" required className="mt-2 w-full rounded-lg bg-[var(--surface)] p-3" />
      </label>}
      {status === "error" && <p role="alert" className="text-sm">Run details unavailable. Check your connection and try again.</p>}
      <button disabled={status === "loading"} className="min-h-11 text-sm font-semibold text-[var(--accent)]">
        {status === "loading" ? "Loading…" : "View route and run details"}
      </button>
    </form>
  );

  const track = projectRoute(run.points);
  const start = track[0], end = track.at(-1);
  return (
    <section className="space-y-3 rounded-[var(--radius-card)] bg-[var(--surface)] p-4">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Run details</h3>
        <button className="min-h-11 text-sm text-[var(--accent)]" onClick={() => setRun(undefined)}>Hide details</button>
      </div>
      {start && end ? <figure>
        <svg viewBox="0 0 320 180" role="img" aria-label="GPS track with north at the top" className="w-full rounded-xl bg-black/10">
          <polyline fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round"
            points={track.map(p => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" ")} />
          <circle cx={start.x} cy={start.y} r="6" fill="var(--surface)" stroke="var(--accent)" strokeWidth="2" />
          <circle cx={end.x} cy={end.y} r="4" fill="var(--text)" />
        </svg>
        <figcaption className="mt-1 text-xs text-[var(--text-muted)]">○ Start · ● Finish · North up</figcaption>
      </figure> : <p className="text-sm">No GPS track recorded.</p>}
      {run.avgHeartRate != null && <p className="text-sm">Average heart rate · {Math.round(run.avgHeartRate)} bpm</p>}
      {run.intervals.length > 0 && <table className="w-full text-right text-sm tabular-nums">
        <thead className="text-xs text-[var(--text-muted)]"><tr>
          <th className="text-left">Interval</th><th>Time</th><th>Distance</th><th>Pace</th>
        </tr></thead>
        <tbody>{run.intervals.map((part, i) => <tr key={i} className="border-t border-[var(--border)]">
          <th className="py-2 text-left font-medium">{i + 1} {part.kind}</th>
          <td>{formatHms(part.durationSec)}</td><td>{formatDistance(part.distanceM, unit)}</td>
          <td>{runPace(part.durationSec, part.distanceM, unit)}</td>
        </tr>)}</tbody>
      </table>}
    </section>
  );
}
