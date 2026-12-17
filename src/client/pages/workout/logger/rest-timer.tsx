import { lockScreenEnabled } from "../../../lib/rest-notifications";
import { deadline } from "../../../lib/rest-lock";
import { notifyRestTimer, prepareRestAlertAudio } from "../../../lib/rest-alert";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { updateRestTimer } from "../../../db/mutations";
import { formatMmSs } from "../../../lib/time";
import { syncLog } from "../../../sync/sync-logger";
import { PauseIcon, PlayIcon } from "../icons";
import { parseRestTimer } from "./structure";
import type { Session } from "../../../../shared";
import type { RestTimerData } from "./types";

export interface RestTimerState {
  timer: RestTimerData;
  displaySecs: number;
  toggle: () => void;
  /** Unlocked by the log-set gesture so expiry can actually make a sound. */
  audioCtxRef: MutableRefObject<AudioContext | null>;
}

/**
 * The rest clock lives on the session record, not in component state, so it
 * survives a reload mid-rest and stays consistent across tabs. This hook keeps a
 * local seconds counter ticking against it and writes back once on expiry.
 */
export function useRestTimer(session: Session | null | undefined): RestTimerState {
  const audioCtxRef = useRef<AudioContext | null>(null);
  const [displaySecs, setDisplaySecs] = useState<number>(0);

  const timer = useMemo(() => parseRestTimer(session?.restTimer), [session?.restTimer]);

  useEffect(() => {
    const t = parseRestTimer(session?.restTimer);
    if (t.status === "idle") {
      setDisplaySecs(0);
      return;
    }
    if (t.status === "paused") {
      setDisplaySecs(t.remainingSec ?? 0);
      return;
    }
    // running
    const computeRemaining = () => {
      if (!t.startedAt) return t.remainingSec ?? t.durationSec;
      const elapsed = Math.floor((Date.now() - t.startedAt) / 1000);
      return Math.max(0, t.durationSec - elapsed);
    };

    setDisplaySecs(computeRemaining());
    const id = setInterval(() => {
      const remaining = computeRemaining();
      setDisplaySecs(remaining);
      if (remaining <= 0 && session) {
        clearInterval(id);
        const end = deadline(t);
        if (
          end && Date.now() - end <= 30000 && document.hidden && lockScreenEnabled() &&
          "Notification" in window && Notification.permission === "granted" && navigator.serviceWorker?.controller
        ) {
          navigator.serviceWorker.controller.postMessage({ type: "rest-expire", id: session.id, end });
          return;
        }
        const expired: RestTimerData = { ...t, status: "idle", remainingSec: 0 };
        updateRestTimer(session, JSON.stringify(expired)).then((changed) => {
          if (changed && (!end || Date.now() - end <= 30000)) return notifyRestTimer(audioCtxRef);
        }).catch((err) => syncLog({ level: "error", category: "app", message: "rest timer expiry update failed", detail: String(err) }));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [session?.id, session?.restTimer]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = useCallback(async () => {
    if (!session) return;
    const t = parseRestTimer(session.restTimer);
    let updated: RestTimerData;
    if (t.status === "running") {
      const remaining =
        t.startedAt != null
          ? Math.max(0, t.durationSec - Math.floor((Date.now() - t.startedAt) / 1000))
          : (t.remainingSec ?? t.durationSec);
      updated = { ...t, status: "paused", pausedAt: Date.now(), remainingSec: remaining };
    } else if (t.status === "paused") {
      prepareRestAlertAudio(audioCtxRef);
      const alreadyElapsed = t.durationSec - (t.remainingSec ?? t.durationSec);
      updated = {
        ...t,
        status: "running",
        startedAt: Date.now() - alreadyElapsed * 1000,
        pausedAt: null,
      };
    } else {
      return;
    }
    await updateRestTimer(session, JSON.stringify(updated));
  }, [session]);

  return { timer, displaySecs, toggle, audioCtxRef };
}

// ─── Rest Timer Strip ─────────────────────────────────────────────────────────

export interface RestTimerStripProps {
  timer: RestTimerData;
  displaySecs: number;
  onToggle: () => void;
}

export function RestTimerStrip({ timer, displaySecs, onToggle }: RestTimerStripProps) {
  if (timer.status === "idle") return null;

  const progress =
    timer.durationSec > 0
      ? Math.max(0, Math.min(1, displaySecs / timer.durationSec))
      : 0;

  return (
    <div className="relative overflow-hidden border-b border-[var(--border)] bg-[var(--surface)]">
      {/* progress bar */}
      <div
        className="absolute bottom-0 left-0 h-0.5 bg-[var(--accent)] transition-all duration-1000"
        style={{ width: `${progress * 100}%` }}
      />
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-label={timer.status === "running" ? "Pause rest timer" : "Resume rest timer"}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)]"
        >
          {timer.status === "running" ? <PauseIcon /> : <PlayIcon />}
        </button>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-widest text-[var(--text-muted)]">
            Rest
          </p>
          <p className="text-2xl font-bold tabular-nums text-[var(--text)]">
            {formatMmSs(displaySecs)}
          </p>
        </div>
      </div>
    </div>
  );
}
