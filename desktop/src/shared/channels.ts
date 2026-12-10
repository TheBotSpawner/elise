/**
 * IPC channel names: known only to the preload and the main process (ADR-081). Renderer code
 * calls typed bridge methods and never sees these.
 */
export const INVOKE = {
  desktopInfo: "elise:desktop-info",
  connectivity: "elise:connectivity",
  openExternal: "elise:open-external",
  session: "elise:session",
  signIn: "elise:sign-in",
  signOut: "elise:sign-out",
  accessToken: "elise:access-token",
  updateState: "elise:update-state",
  checkUpdates: "elise:check-updates",
  installUpdate: "elise:install-update",
  getPreferences: "elise:get-preferences",
  setPreferences: "elise:set-preferences",
  homeState: "elise:home-state",
  homeSetup: "elise:home-setup",
  homeEnable: "elise:home-enable",
  homeReset: "elise:home-reset",
  homeDiagnostics: "elise:home-diagnostics",
  restartComputer: "elise:restart-computer",
  homeDevices: "elise:home-devices",
  homeExecute: "elise:home-execute",
  homeDiscoveries: "elise:home-discoveries",
  homeDiscoveryOpen: "elise:home-discovery-open",
  homeDiscoveryAnswer: "elise:home-discovery-answer",
  homeDiscoveryIgnore: "elise:home-discovery-ignore",
  homeIrLearn: "elise:home-ir-learn",
  homeAddBroadlink: "elise:home-add-broadlink",
  cacheGet: "elise:cache-get",
  cacheSet: "elise:cache-set",
  diagnostics: "elise:diagnostics",
  wakeControl: "elise:wake-control",
  wakePause: "elise:wake-pause",
  wakeReport: "elise:wake-report",
  voiceOrb: "elise:voice-orb",
  resetAudio: "elise:reset-audio",
  wakeOutcome: "elise:wake-outcome",
  showApp: "elise:show-app",
  adjustVolume: "elise:adjust-volume",
  armOutputCapture: "elise:arm-output-capture",
  alarmSchedule: "elise:alarm-schedule",
} as const;

export const EVENTS = {
  connectivity: "elise:on-connectivity",
  session: "elise:on-session",
  navigate: "elise:on-navigate",
  update: "elise:on-update",
  home: "elise:on-home",
  wake: "elise:on-wake",
  /** The person tapped the corner Orb: end the background conversation. */
  voiceEnd: "elise:on-voice-end",
  voiceShortcut: "elise:on-voice-shortcut",
  /** A kept alarm is due: ring it (ADR-100). */
  alarmFire: "elise:on-alarm-fire",
} as const;
