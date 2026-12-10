import { z } from "zod";

import type { HomeRuntimeStatus } from "@/core/home/runtime";

import type { DiscoveredDevice, DiscoveryStep } from "../home/discovery";

/**
 * One ELISE, several surfaces (ADR-081). Product code asks "does this platform support X?",
 * never "is this Electron?". Web, Desktop and (later) Mobile each answer with a capability set
 * and a bridge protocol version; features gate on those, not on version strings.
 */
export const PLATFORM_KINDS = ["web", "desktop", "mobile"] as const;
export type PlatformKind = (typeof PLATFORM_KINDS)[number];

/** What a native surface can add on top of ELISE. Versioned names: a new shape is a new key. */
export const PLATFORM_CAPABILITIES = [
  "home_hub",
  "local_runtime",
  "native_notifications",
  "open_external",
  "start_at_login",
  "auto_update",
  "snapshot_cache",
  /** "ELISE" heard on this computer, locally, with the window hidden (ADR-095). */
  "wake_word",
] as const;
export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

/** The renderer ↔ Desktop bridge contract. Bump on any breaking change to its methods. */
export const DESKTOP_BRIDGE_PROTOCOL_VERSION = 1;
/** The Desktop main process ↔ local runtime contract (ADR-081): independent of Electron. */
export const LOCAL_RUNTIME_PROTOCOL_VERSION = 1;

export interface PlatformInfo {
  kind: PlatformKind;
  capabilities: readonly PlatformCapability[];
  bridgeProtocolVersion: number | null;
}

export const WEB_PLATFORM: PlatformInfo = {
  kind: "web",
  capabilities: [],
  bridgeProtocolVersion: null,
};

export type FeatureSupport = "supported" | "unsupported" | "update_required";

/**
 * Whether a feature can run here. A Desktop that speaks an older protocol, or lacks the
 * capability while being Desktop, needs an update; any other platform simply doesn't offer it.
 */
export function featureSupport(
  platform: PlatformInfo,
  need: { capability: PlatformCapability; minProtocol?: number },
): FeatureSupport {
  if (platform.kind !== "desktop") return "unsupported";
  const protocol = platform.bridgeProtocolVersion ?? 0;
  if (protocol < (need.minProtocol ?? 1)) return "update_required";
  return platform.capabilities.includes(need.capability) ? "supported" : "update_required";
}

/** Connectivity is never one boolean: the cloud can be down while the home still answers. */
export interface EliseConnectivity {
  internet: "online" | "offline" | "unknown";
  cloud: "online" | "degraded" | "offline";
  localRuntime: "online" | "degraded" | "offline";
  home: "online" | "degraded" | "offline" | "not_configured";
}

export interface DesktopInfo {
  desktopVersion: string;
  rendererVersion: string;
  bridgeProtocolVersion: number;
  localRuntimeVersion: string | null;
  localRuntimeProtocolVersion: number;
  platform: "windows" | "macos" | "linux";
  arch: string;
  capabilities: PlatformCapability[];
  installationId: string;
  /** The ELISE Cloud this build talks to (baked at build time; public). */
  cloudOrigin: string;
  channel: "stable" | "beta";
}

export type DesktopUpdateState = (
  | { status: "idle" | "checking" | "not_available" | "unsupported" }
  | { status: "available" | "downloading"; version?: string }
  | { status: "ready"; version?: string }
  | { status: "error"; message: string }
) & {
  /** ELISE Cloud no longer serves this bridge protocol: updating is required (ADR-081). */
  required?: boolean;
};

export interface DesktopPreferences {
  startAtLogin: boolean;
  keepInBackground: boolean;
  notifications: boolean;
  /**
   * Listen for "ELISE" on this computer (ADR-095): off until the person turns it on (their
   * consent); detection is local, nothing is sent before the word.
   */
  wakeWord: boolean;
  /** A short, quiet sound when "ELISE" is heard. */
  wakeChime: boolean;
  /** ELISE's Orb in the screen's corner during a background voice conversation. */
  wakeOrb: boolean;
  /** ADR-102: which corner of the screen in use it shows in. */
  wakeOrbCorner: WakeOrbCorner;
  /**
   * ADR-143: a global key combination that opens a voice conversation from any app (and ends
   * one that's open). On by default; null turns it off. Independent of the wake word.
   */
  voiceShortcut: VoiceShortcut | null;
}

export const WAKE_ORB_CORNERS = ["bottom-right", "bottom-left", "top-right", "top-left"] as const;
export type WakeOrbCorner = (typeof WAKE_ORB_CORNERS)[number];

/** ADR-143: the offered combinations (Electron accelerators). The first is the default. */
export const VOICE_SHORTCUTS = [
  "CommandOrControl+Shift+Space",
  "CommandOrControl+Alt+Space",
  "Alt+Space",
  "F9",
] as const;
export type VoiceShortcut = (typeof VOICE_SHORTCUTS)[number];

/**
 * Whether this computer should be listening for "ELISE" now (main → renderer): the person's
 * setting, a pause from the tray, and the system (locked screen, sleep).
 */
export interface WakeControl {
  enabled: boolean;
  paused: boolean;
  /** The screen is locked or the computer is going to sleep: never listen then. */
  suspended: boolean;
  chime: boolean;
  /** ADR-143: the voice shortcut — "taken" when another app already holds that combination. */
  shortcut: "off" | "on" | "taken";
}

/** What the listener is doing (renderer → main), for the tray and settings — never audio. */
/** The corner Orb's states during a background voice conversation (ADR-095). */
export const VOICE_ORB_STATES = ["listening", "user_speaking", "thinking", "speaking"] as const;
export type VoiceOrbState = (typeof VOICE_ORB_STATES)[number];

export type WakeReport =
  | "off"
  | "starting"
  | "listening"
  | "paused"
  | "in_conversation"
  | "no_microphone"
  | "mic_denied"
  | "model_failed";

/**
 * How one detected "ELISE" ended (ADR-140): why a call went nowhere, and how often the word fires
 * on its own. Kinds and numbers only: never the words, never audio.
 */
export const WAKE_OUTCOMES = [
  "offline", // no connection: nothing could be read
  "let_go", // a doubtful word over a reply being prepared: the reply went on
  "ignored", // her own name in her reply
  "unread", // the transcription failed or timed out
  "not_a_call", // the words didn't open with "ELISE": a false activation
  "second_look", // ADR-141: a near word, caught on the device before any Orb or sound
  "command", // "ELISE, mostrate", "bajá el volumen"…: handled without a session
  "session", // the voice session took the request
  "no_session", // handed over, but no session picked it up in time
] as const;

export interface WakeOutcome {
  outcome: (typeof WAKE_OUTCOMES)[number];
  /** The detector was cautious (recent false alarms, or music). */
  guarded: boolean;
  /** Recognizer confidence for the word, when it gave one. */
  confidence: number | null;
  /** Seconds of audio captured, and whether there was speech after the word. */
  seconds: number;
  speechAfter: boolean;
  /** How long the transcription took (ms), when there was one. */
  transcribeMs: number | null;
  /** Words after "ELISE" (a count, never the words). */
  remainderWords: number | null;
  /** ADR-143: why the second look let it through (a kind, never the words). */
  look?: WakeLook;
}

/** ADR-143: how the second look judged a candidate. "not_name" never reaches the Orb. */
export const WAKE_LOOKS = ["name", "split", "doubtful", "silent", "skipped", "not_name"] as const;
export type WakeLook = (typeof WAKE_LOOKS)[number];

export interface DesktopSession {
  signedIn: boolean;
  userId: string | null;
  workspaceId: string | null;
}

/** The local Home as the runtime sees it: no secrets, no raw provider output. */
export interface HomeHubLocalState {
  /** The managed Home runtime on this computer (ADR-082). */
  runtime: HomeRuntimeStatus;
  /** Linked to the person's home in ELISE Cloud. */
  paired: boolean;
  providerConnected: boolean;
  devices: number;
}

/** A device as the local runtime knows it (keyed by the provider's stable key). */
export interface LocalHomeDevice {
  providerKey: string;
  name: string;
  type: string;
  capabilities: unknown[];
  state: Record<string, unknown>;
  available: boolean;
}

export const localHomeCommandSchema = z.object({
  providerKey: z.string().min(1).max(200),
  actions: z
    .array(
      z.object({ type: z.string().max(40), value: z.unknown(), relative: z.boolean().optional() }),
    )
    .min(1)
    .max(6),
});
export type LocalHomeCommand = z.infer<typeof localHomeCommandSchema>;

export const irLearnRequestSchema = z
  .object({
    /** The controller, as the local runtime knows it. */
    providerKey: z.string().min(1).max(300),
    device: z.string().regex(/^elise_[0-9a-f]{12}$/),
    command: z.string().regex(/^[a-z0-9_]{1,40}$/),
  })
  .strict();
export type IrLearnRequest = z.infer<typeof irLearnRequestSchema>;
export type IrLearnResult =
  | { ok: true }
  | {
      ok: false;
      error: "bad_name" | "not_found" | "offline" | "busy" | "no_signal" | "not_allowed";
    };

export type LocalHomeResult =
  { ok: true; state: Record<string, unknown> | null } | { ok: false; error: string };

/**
 * window.eliseDesktop (ADR-081): narrow, typed, versioned. Renderer code never sees channel
 * names; every call is validated again in the main process.
 */
export interface EliseDesktopBridge {
  readonly protocolVersion: number;
  getDesktopInfo(): Promise<DesktopInfo>;
  getConnectivity(): Promise<EliseConnectivity>;
  onConnectivity(listener: (c: EliseConnectivity) => void): () => void;
  openExternal(url: string): Promise<void>;
  getSession(): Promise<DesktopSession>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  onSession(listener: (s: DesktopSession) => void): () => void;
  /** Short-lived: the renderer never holds the refresh token. */
  getAccessToken(): Promise<string | null>;
  getUpdateState(): Promise<DesktopUpdateState>;
  onUpdate(listener: (s: DesktopUpdateState) => void): () => void;
  checkForUpdates(): Promise<void>;
  installUpdate(): Promise<void>;
  getPreferences(): Promise<DesktopPreferences>;
  setPreferences(patch: Partial<DesktopPreferences>): Promise<DesktopPreferences>;
  getHomeHubState(): Promise<HomeHubLocalState | null>;
  onHomeHub(listener: (s: HomeHubLocalState) => void): () => void;
  /** "Configurar ELISE Home" / "Reintentar". Progress arrives through onHomeHub. */
  setupHome(): Promise<void>;
  /** Turn on what Windows needs (asks for administrator permission at this step). */
  enableHomeRequirements(): Promise<void>;
  /** Only after the person chose "Reiniciar ahora". */
  restartComputer(): Promise<void>;
  /** Removes the local engine and its data (after confirmation). */
  resetHome(): Promise<void>;
  homeDiagnostics(): Promise<string>;
  listLocalHomeDevices(): Promise<LocalHomeDevice[]>;
  executeLocalHome(command: LocalHomeCommand): Promise<LocalHomeResult>;
  /** ADR-090: devices the home engine found on the network, and adding them. */
  listHomeDiscoveries(): Promise<DiscoveredDevice[]>;
  openHomeDiscovery(flowId: string): Promise<DiscoveryStep>;
  answerHomeDiscovery(
    flowId: string,
    answers: Record<string, string | number | boolean>,
  ): Promise<DiscoveryStep>;
  ignoreHomeDiscovery(flowId: string, name: string): Promise<boolean>;
  /**
   * ADR-110: the controller listens for one button of the person's remote and stores it under
   * ELISE's names (up to 30 s). Local only: the engine's token never leaves this computer.
   */
  learnIrCommand(request: IrLearnRequest): Promise<IrLearnResult>;
  /** ADR-110: a Broadlink by its address on the home network, when it wasn't found. */
  addBroadlink(host: string): Promise<DiscoveryStep>;
  cacheGet(key: string): Promise<CachedSnapshot | null>;
  cacheSet(key: string, value: unknown, sourceUpdatedAt?: string | null): Promise<void>;
  onNavigate(listener: (path: string) => void): () => void;
  collectDiagnostics(): Promise<string>;
  /** ADR-095: the wake word's control (setting, pause, lock) and what the listener reports. */
  getWakeControl(): Promise<WakeControl>;
  onWakeControl(listener: (c: WakeControl) => void): () => void;
  /** The corner Orb was tapped: end the background conversation. */
  onVoiceEnd?(listener: () => void): () => void;
  /** ADR-143: the global voice shortcut was pressed. */
  onVoiceShortcut?(listener: () => void): () => void;
  setWakePaused(paused: boolean): Promise<WakeControl>;
  reportWake(status: WakeReport): Promise<void>;
  /** What a background conversation is doing, for the corner Orb (ADR-095). Never words. */
  reportVoiceOrb?(state: VoiceOrbState): Promise<void>;
  /** ADR-137: restart the audio service: a microphone that opens and delivers nothing. */
  resetAudio?(): Promise<void>;
  /** How one "ELISE" ended, for the local log (ADR-140). Kinds and numbers only, never words. */
  reportWakeOutcome?(outcome: WakeOutcome): Promise<void>;
  /** The next alarms this installation rings, kept by the app (ADR-100): server truth, ≤50. */
  alarmSchedule?(items: DesktopAlarmItem[]): Promise<void>;
  /** A kept alarm is due here. */
  onAlarmFire?(listener: (item: DesktopAlarmItem) => void): () => void;
  /** Only when the person asked to see ELISE ("abrí ELISE"): never on a wake word alone. */
  showApp(path?: string): Promise<void>;
  /** "ELISE, subí / bajá el volumen": the computer's own volume, a few points (ADR-106). */
  adjustVolume?(direction: "up" | "down"): Promise<boolean>;
  /** ADR-108: allows the next system-audio capture (the voice output check), for a few seconds. */
  armOutputCapture?(): Promise<void>;
}

export interface DesktopAlarmItem {
  alarmId: string;
  fireAt: string;
  label: string | null;
}

export interface CachedSnapshot<T = unknown> {
  value: T;
  cachedAt: string;
  sourceUpdatedAt: string | null;
  scope: string;
  schemaVersion: number;
}
