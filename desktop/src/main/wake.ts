import { app, BrowserWindow, globalShortcut, powerMonitor } from "electron";
import { EventEmitter } from "node:events";

import type { WakeControl, WakeReport } from "@/core/platform/platform";

import { log } from "./log";
import { loadState } from "./store";
import { isWakeOrbWindow } from "./wake-orb";
import { EVENTS } from "../shared/channels";

/**
 * The wake word's control in the main process (ADR-095). The listener itself runs in the app's
 * renderer — it owns the microphone, the local recognizer and the existing voice pipeline — and
 * keeps running with the window hidden. Here: whether it should listen (the person's setting, a
 * pause from the tray, a locked screen or sleep), and what it says it's doing, for the tray.
 * Never audio, never text: only states.
 */
export const wake = new EventEmitter();

let paused = false;
let suspended = false;
let status: WakeReport = "off";
let shortcut: WakeControl["shortcut"] = "off";

export function wakeControl(): WakeControl {
  const p = loadState().preferences;
  return { enabled: p.wakeWord, paused, suspended, chime: p.wakeChime, shortcut };
}

/**
 * ADR-143: the global voice shortcut. Registered in the main process (it works from any app);
 * a press goes to the window, where the voice session lives.
 */
export function applyVoiceShortcut(onPress: () => void) {
  globalShortcut.unregisterAll();
  const key = loadState().preferences.voiceShortcut;
  let ok = true;
  if (key) {
    try {
      ok = globalShortcut.register(key, onPress);
    } catch {
      ok = false;
    }
    if (!ok) log("desktop_shortcut_taken", { key });
  }
  shortcut = !key ? "off" : ok ? "on" : "taken";
  publish();
}

export const wakeStatus = () => status;

function publish() {
  const c = wakeControl();
  for (const w of BrowserWindow.getAllWindows()) {
    // The corner orb only draws while shown: it keeps its throttling (and gets no events).
    if (isWakeOrbWindow(w)) continue;
    w.webContents.send(EVENTS.wake, c);
    // A hidden window that listens must keep its timers and audio running at full rate.
    // So must one the shortcut can open a conversation in (ADR-143).
    w.webContents.setBackgroundThrottling(!c.enabled && c.shortcut !== "on");
  }
  wake.emit("change");
}

export function setWakePaused(next: boolean) {
  paused = next;
  log("desktop_wake_paused", { paused });
  publish();
  return wakeControl();
}

/** The setting changed (Settings → ELISE Desktop). */
export const wakePreferenceChanged = () => publish();

export function reportWake(next: WakeReport) {
  if (next === status) return;
  status = next;
  log("desktop_wake_status", { status });
  wake.emit("change");
}

/** At most this often: a microphone that's really gone must not keep restarting the service. */
const AUDIO_RESET_EVERY_MS = 60_000;
let audioResetAt = 0;

/**
 * ADR-137: a microphone that opens and delivers nothing stayed that way until ELISE restarted.
 * Chromium brings its audio service back by itself the next time it's needed; ELISE's sounds call
 * resume() before playing, which is what they need afterward.
 */
export function resetAudioService() {
  if (Date.now() - audioResetAt < AUDIO_RESET_EVERY_MS) return;
  const service = app.getAppMetrics().find((m) => m.serviceName === "audio.mojom.AudioService");
  if (!service) return;
  audioResetAt = Date.now();
  log("desktop_audio_reset");
  try {
    process.kill(service.pid);
  } catch {
    // Already gone: what was wanted.
  }
}

/** Locked screen or sleep: the microphone is released; it comes back on unlock / resume. */
export function watchSystem() {
  const set = (value: boolean, why: string) => {
    if (suspended === value) return;
    suspended = value;
    log("desktop_wake_suspended", { suspended, why });
    publish();
  };
  powerMonitor.on("lock-screen", () => set(true, "lock"));
  powerMonitor.on("unlock-screen", () => set(false, "unlock"));
  powerMonitor.on("suspend", () => set(true, "suspend"));
  powerMonitor.on("resume", () => set(false, "resume"));
}

/** A window that just loaded learns the current control (and its throttling follows it). */
export function applyWakeTo(win: BrowserWindow) {
  win.webContents.setBackgroundThrottling(!wakeControl().enabled);
}
