import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { voicePhaseOrb } from "@/components/elise/orb/orb-states";
import type { WakeControl, WakeOutcome, WakeReport } from "@/core/platform/platform";
import type { VoicePhase } from "@/core/voice/session";
import { sessionCommand } from "@/core/voice/session-control";
import { wakeVerdict } from "@/core/voice/wake";
import { asksToShow, WAKE_MODELS, type DetectorState } from "@/core/voice/wake-detector";
import { musicStore } from "@/features/music/store";
import {
  DeviceWakeContext,
  deviceMayInterrupt,
  deviceMayListen,
  onVoiceEnd,
  onVoicePhase,
  publishDeviceCapture,
  requestDeviceWake,
  requestVoiceControl,
  requestVoiceEnd,
} from "@/features/voice/device-wake";
import { logSound, soundLogSince } from "@/features/voice/sound-log";

import { VoskWakeDetector, wav } from "./vosk-detector";

/**
 * "ELISE" in the background (ADR-095): this computer listens locally for the word while the
 * person works in any other app — window hidden, minimized or in the tray — and hands what they
 * said to the app's one voice session. It never shows, focuses or raises the window; only "abrí
 * ELISE" does. Listening needs the person's setting; a pause, a locked screen, a conversation in
 * progress or a missing microphone release the microphone at once.
 */

const MODEL = WAKE_MODELS[0]!;
/** A microphone that failed (unplugged, denied) is tried again after a while, not in a loop. */
const RETRY_MS = 30_000;
/** ADR-137: a microphone that opened and delivered nothing: these many quick tries, then RETRY_MS. */
const STALL_RETRIES = 3;
const STALL_RETRY_MS = 2_000;
/** After a hand-off, the session takes the microphone; if it doesn't, listen again. */
const HANDOFF_MS = 6_000;
/** ADR-109: ELISE said her own name this recently — "ELISE" heard now is her voice, not a call. */
const OWN_NAME_MS = 6_000;

/** Whether ELISE's own recent lines contain her name (her echo must never cut her off). */
const saidOwnName = () =>
  soundLogSince(performance.now() - OWN_NAME_MS).events.some(
    (e) => e.kind === "segment" && /\belis/i.test(e.detail ?? ""),
  );

const OFF: WakeControl = {
  enabled: false,
  paused: false,
  suspended: false,
  chime: true,
  shortcut: "off",
};

/**
 * One output for ELISE's own short sounds (ADR-108): a context per chime opened and closed an
 * audio stream on the device each time, next to the voice. Created on first use, kept.
 */
let chimes: AudioContext | null = null;

/** A short, quiet two-note sound: heard, not announced. */
function tone(kind: "wake" | "error") {
  logSound(`chime:${kind}`);
  try {
    chimes ??= new AudioContext();
    const ctx = chimes;
    void ctx.resume().catch(() => undefined);
    const t = ctx.currentTime + 0.01;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.05, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (kind === "wake" ? 0.26 : 0.35));
    gain.connect(ctx.destination);
    const notes = kind === "wake" ? [880, 1318.5] : [330, 262];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f, t + i * 0.07);
      o.connect(gain);
      o.start(t + i * 0.07);
      o.stop(t + 0.36);
      o.onended = () => o.disconnect();
    });
    setTimeout(() => gain.disconnect(), 600);
  } catch {
    // No audio output: nothing to play.
  }
}

/** What was said after the word, from the existing transcription endpoint (never stored). */
async function transcribe(blob: Blob): Promise<string | null> {
  try {
    const form = new FormData();
    form.append("audio", blob, "speech.wav");
    const res = await fetch("/api/voice/transcribe", { method: "POST", body: form });
    if (!res.ok) return null;
    const lines = (await res.text()).split("\n").filter(Boolean);
    for (const line of lines.reverse()) {
      const e = JSON.parse(line) as { type: string; text?: string };
      if (e.type === "final") return e.text ?? "";
      if (e.type === "error") return null;
    }
    return null;
  } catch {
    return null;
  }
}

// What the listener reports, for the tray (main) and for Settings (this renderer).
let current: WakeReport = "off";
const reportListeners = new Set<() => void>();
const report = (s: WakeReport) => {
  if (s !== current) {
    current = s;
    reportListeners.forEach((l) => l());
  }
  void window.eliseDesktop?.reportWake?.(s).catch(() => undefined);
};

/** The listener's real state (Settings shows it; never a promise it isn't keeping). */
export function useWakeReport(): WakeReport {
  return useSyncExternalStore(
    (l) => (reportListeners.add(l), () => reportListeners.delete(l)),
    () => current,
    () => current,
  );
}

export function reportFor(
  control: WakeControl,
  phase: VoicePhase,
  detector: DetectorState,
  handingOff: boolean,
): WakeReport {
  if (!control.enabled) return "off";
  if (control.paused || control.suspended) return "paused";
  // ADR-137: from the word on (the person still talking, then the transcription) it is a
  // conversation, so the corner Orb is up while they speak.
  if (handingOff || detector === "capturing" || !deviceMayListen(phase)) return "in_conversation";
  if (detector === "listening") return "listening";
  if (detector === "no_microphone" || detector === "mic_denied" || detector === "model_failed")
    return detector;
  return "starting";
}

export function DesktopWake({ children }: { children: ReactNode }) {
  const [control, setControl] = useState<WakeControl>(OFF);

  // The control comes from the main process: the person's setting, the tray's pause, the lock.
  useEffect(() => {
    const bridge = window.eliseDesktop;
    if (!bridge?.getWakeControl) return;
    void bridge.getWakeControl().then(setControl);
    const offEnd = bridge.onVoiceEnd?.(requestVoiceEnd);
    const offControl = bridge.onWakeControl(setControl);
    return () => {
      offEnd?.();
      offControl();
    };
  }, []);

  const controlRef = useRef(control);
  const syncRef = useRef<() => void>(() => undefined);
  // A pause, a lock or the setting turned off releases the microphone at once.
  useEffect(() => {
    controlRef.current = control;
    syncRef.current();
  }, [control]);

  useEffect(() => {
    const detector = new VoskWakeDetector();
    let phase: VoicePhase = "idle";
    let handingOff = false;
    let handoffTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    /** Whether this capture's chime already played (ADR-108). */
    let chimed = false;
    /** ADR-140: this word's facts so far, logged once when it ends (kinds and numbers only). */
    let facts: Omit<WakeOutcome, "outcome"> | null = null;
    const outcome = (o: WakeOutcome["outcome"], more: Partial<WakeOutcome> = {}) => {
      if (!facts) return;
      void window.eliseDesktop
        ?.reportWakeOutcome?.({ ...facts, ...more, outcome: o })
        .catch(() => undefined);
      facts = null;
    };
    /** ADR-109: this capture began over ELISE's reply (paused until it's settled). */
    let interrupting = false;
    /**
     * Heard while she was still preparing the reply (thinking, executing): nothing of hers is
     * playing to stop, so only a confirmed call ("ELISE" plus words, transcribed) may cancel it.
     * A false "ELISE" from noise or the person's own sentence used to throw the reply away and
     * leave her listening again with no answer.
     */
    let overPreparing = false;
    /**
     * The detector was cautious about this word (after false alarms, or with music). Only then may
     * a bare or unreadable "ELISE" over a reply being prepared be let go: a confident one is a
     * call, and the person expects her to stop and listen.
     */
    let guardedCall = false;
    /** ADR-109: this capture is her own voice saying her name: dropped. */
    let ignoring = false;
    /** The paused reply continues (it wasn't a call, or the request didn't need it to stop). */
    const resumeReply = () => {
      if (interrupting) requestVoiceControl("resume");
      interrupting = false;
    };

    const update = () => report(reportFor(controlRef.current, phase, detector.state, handingOff));
    const showOrb = (state: "listening" | "thinking") =>
      void window.eliseDesktop?.reportVoiceOrb?.(state).catch(() => undefined);
    const failed = () =>
      detector.state === "no_microphone" ||
      detector.state === "mic_denied" ||
      detector.state === "model_failed";

    const sync = () => {
      if (disposed) return;
      const c = controlRef.current;
      const on = c.enabled && !c.paused && !c.suspended;
      if (!on) {
        if (detector.state !== "stopped" && !failed()) detector.stop();
        return update();
      }
      // A conversation has the floor: the word isn't listened for (the microphone stays open) —
      // except while ELISE answers, when "ELISE" may cut in (ADR-109).
      if ((!deviceMayListen(phase) && !deviceMayInterrupt(phase)) || handingOff) {
        detector.hold();
        return update();
      }
      if (failed() && Date.now() < retryAt) return update();
      if (detector.state === "stopped" || detector.state === "held" || failed()) {
        void detector.start({
          model: MODEL,
          // ADR-104: through ELISE's own music, without having to shout.
          listenThrough: () => Boolean(musicStore.get().payload?.playing),
          // ADR-109: over her reply, the capture starts at the word, not at her own voice before it.
          overReply: () => deviceMayInterrupt(phase),
          onState: (s) => {
            if (s === "no_microphone" || s === "mic_denied" || s === "model_failed") {
              // The microphone went mid-capture: a reply paused for it goes on.
              resumeReply();
              publishDeviceCapture(null);
              // ADR-137: opened but silent, the audio service may be stuck. It serves ELISE's own
              // sounds too: never while they're in use.
              const stalled = detector.stalls > 0;
              if (stalled && deviceMayListen(phase) && !musicStore.get().payload?.playing)
                void window.eliseDesktop?.resetAudio?.().catch(() => undefined);
              const wait = stalled && detector.stalls <= STALL_RETRIES ? STALL_RETRY_MS : RETRY_MS;
              retryAt = Date.now() + wait;
              if (retryTimer) clearTimeout(retryTimer);
              retryTimer = setTimeout(sync, wait + 100);
            }
            update();
          },
          onDetected: (decision) => {
            // ADR-109: over her own reply — unless she just said her own name (her echo) — her
            // voice freezes at once while the words are checked.
            interrupting = deviceMayInterrupt(phase);
            overPreparing = interrupting && phase !== "speaking";
            guardedCall = decision.guarded;
            facts = {
              guarded: decision.guarded,
              confidence: decision.confidence,
              seconds: 0,
              speechAfter: false,
              transcribeMs: null,
              remainderWords: null,
              look: detector.lastLook,
            };
            if (interrupting && saidOwnName()) {
              logSound("wake:candidate", "own name in her reply, ignored");
              ignoring = true;
              return;
            }
            if (interrupting) requestVoiceControl("pause");
            // ADR-108: a validated candidate chimes now; a guarded one (after false alarms, or
            // with music) stays silent until the transcription confirms it was a call.
            chimed = !decision.guarded;
            if (chimed && controlRef.current.chime) tone("wake");
            // The page's Orb listens with the person from the word on (ADR-104), and so does the
            // corner one (ADR-137): a guarded word too, it's silent but never invisible.
            publishDeviceCapture("listening");
            showOrb("listening");
          },
          onCaptured: (capture) => void handOff(capture),
          // ADR-141: counted with the other outcomes, so false alarms stay measurable.
          onDismissed: (d) =>
            void window.eliseDesktop
              ?.reportWakeOutcome?.({
                outcome: "second_look",
                look: "not_name",
                guarded: d.guarded,
                confidence: d.confidence,
                seconds: 0,
                speechAfter: false,
                transcribeMs: null,
                remainderWords: null,
              })
              .catch(() => undefined),
        });
      }
      update();
    };

    const finishHandOff = () => {
      // Whatever didn't settle it (offline, a failed transcription, a dropped capture): the
      // reply that was paused for it goes on.
      resumeReply();
      publishDeviceCapture(null);
      handingOff = false;
      if (handoffTimer) clearTimeout(handoffTimer);
      handoffTimer = null;
      sync();
    };

    async function handOff(
      capture: Parameters<Parameters<VoskWakeDetector["start"]>[0]["onCaptured"]>[0],
    ) {
      if (facts) {
        facts.seconds = +(capture.audio.length / capture.sampleRate).toFixed(1);
        facts.speechAfter = capture.speechAfter;
      }
      if (ignoring) {
        ignoring = false;
        interrupting = false;
        outcome("ignored");
        return sync();
      }
      // The session takes the conversation: stop listening for the word (the mic stays open).
      handingOff = true;
      publishDeviceCapture("thinking");
      showOrb("thinking");
      detector.hold();
      report("in_conversation");
      if (!navigator.onLine) {
        tone("error");
        outcome("offline");
        return finishHandOff();
      }
      // Development traces: sizes and flags, never words or audio.
      console.debug("[wake] captured", {
        seconds: +(capture.audio.length / capture.sampleRate).toFixed(1),
        speechAfter: capture.speechAfter,
      });
      const reject = () => {
        detector.outcome("rejected");
        outcome("not_a_call", { transcribeMs });
        return finishHandOff();
      };
      // Over a reply still being prepared, a doubtful bare "ELISE" (or one that can't be read) is
      // let go: the reply continues. Not evidence of a false alarm, so detection isn't guarded for
      // it. A confident one interrupts, like over her voice.
      const letGo = overPreparing && guardedCall;
      if (letGo && !capture.speechAfter) {
        outcome("let_go");
        return finishHandOff();
      }
      // ADR-130: every candidate is read, the bare word too. A meeting heard through speakers is
      // below the "speech" bar, so it looked like a word alone: it skipped this check, opened the
      // session and lifted the guard.
      const asked = performance.now();
      const verdict = wakeVerdict(
        await transcribe(wav(capture.audio, capture.sampleRate)),
        interrupting,
      );
      const transcribeMs = Math.round(performance.now() - asked);
      console.debug("[wake] transcribed", { verdict: verdict.kind });
      // Not evidence of a false alarm, but nothing to start on either: a chime already heard
      // gets its answer.
      if (verdict.kind === "unread") {
        if (chimed && controlRef.current.chime) tone("error");
        outcome("unread", { transcribeMs });
        return finishHandOff();
      }
      // The words didn't start with "ELISE" (someone said it mid-sentence, or it wasn't the
      // word): no conversation starts, and the next candidates need more evidence.
      if (verdict.kind === "not_a_call") return reject();
      const { remainder } = verdict;
      if (facts) {
        facts.transcribeMs = transcribeMs;
        facts.remainderWords = remainder.split(/\s+/).filter(Boolean).length;
      }
      // A real call: the guard lifts, and a guarded candidate chimes now.
      detector.outcome("confirmed");
      if (!chimed && controlRef.current.chime) tone("wake");
      chimed = true;
      // ADR-102: "ELISE, dejá de escuchar" — nothing starts (and a session open ends);
      // "desactivá la activación por voz" also turns the setting off (Settings or the tray
      // turn it back on).
      const command = sessionCommand(remainder);
      if (command && command !== "daily_summary") outcome("command");
      // ADR-104: "ELISE, mostrate" — the window to the front, and nothing else starts (a reply
      // that was paused for it goes on: finishHandOff resumes it).
      if (command === "show") {
        void window.eliseDesktop?.showApp?.();
        return finishHandOff();
      }
      // ADR-106: "ELISE, bajá el volumen" — the computer's volume; a paused reply goes on.
      if (command === "volume_up" || command === "volume_down") {
        void window.eliseDesktop
          ?.adjustVolume?.(command === "volume_up" ? "up" : "down")
          .catch(() => undefined);
        return finishHandOff();
      }
      // "ELISE, resumen del día" opens a session like any request: the session handles it.
      if (command && command !== "daily_summary") {
        console.debug("[wake] session command", { command });
        // "ELISE, basta": the reply that was paused stops for good.
        if (interrupting) requestVoiceControl("interrupt");
        interrupting = false;
        if (command === "disable_wake" || command === "enable_wake")
          void window.eliseDesktop
            ?.setPreferences?.({ wakeWord: command === "enable_wake" })
            .catch(() => undefined);
        requestVoiceEnd();
        return finishHandOff();
      }
      // ADR-109: a new request over her reply — that reply ends, this one starts.
      if (interrupting) requestVoiceControl("interrupt");
      interrupting = false;
      // Only an explicit "abrí ELISE" / "mostrame esto en pantalla" shows the window.
      if (asksToShow(remainder)) void window.eliseDesktop?.showApp?.("/");
      // Inicio's session takes it, or on any other page the floating Orb's: the page stays.
      requestDeviceWake(remainder);
      // From here the session's own phase drives the Orb.
      publishDeviceCapture(null);
      handoffTimer = setTimeout(() => {
        // ADR-140: handed over, and no voice session took it (the call went nowhere).
        outcome("no_session");
        finishHandOff();
      }, HANDOFF_MS);
    }

    const offPhase = onVoicePhase((p) => {
      phase = p;
      // The corner Orb follows the conversation (states only, never words).
      const orb = voicePhaseOrb(p)[0];
      if (orb)
        void window.eliseDesktop
          ?.reportVoiceOrb?.(
            orb === "listening" || orb === "user_speaking" || orb === "speaking" ? orb : "thinking",
          )
          .catch(() => undefined);
      // The session took over (or ended): the hand-off is done.
      if (handingOff && !interrupting && !deviceMayListen(p)) {
        outcome("session");
        handingOff = false;
        if (handoffTimer) clearTimeout(handoffTimer);
      }
      sync();
    });
    // ADR-137: the corner Orb tapped while the person still talks: nothing of it goes anywhere.
    const offEnd = onVoiceEnd(() => {
      if (detector.state !== "capturing") return;
      ignoring = false;
      detector.hold();
      finishHandOff();
    });
    // ADR-143: the global shortcut. A press is an unambiguous call: no second look, no
    // transcription to confirm it. Pressed during a conversation, it ends it.
    const offShortcut = window.eliseDesktop?.onVoiceShortcut?.(() => {
      if (handingOff) return;
      if (!deviceMayListen(phase)) return requestVoiceEnd();
      if (detector.state === "capturing") detector.hold(); // a word being checked yields
      if (controlRef.current.chime) tone("wake");
      showOrb("listening");
      requestDeviceWake("");
    });
    syncRef.current = sync;
    const tick = setInterval(sync, 1000);
    sync();
    return () => {
      disposed = true;
      offEnd();
      offShortcut?.();
      offPhase();
      clearInterval(tick);
      if (retryTimer) clearTimeout(retryTimer);
      if (handoffTimer) clearTimeout(handoffTimer);
      detector.stop();
      report("off");
    };
  }, []);

  return (
    <DeviceWakeContext.Provider value={control.enabled || control.shortcut === "on"}>
      {children}
    </DeviceWakeContext.Provider>
  );
}
