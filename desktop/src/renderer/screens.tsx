import { formatDistanceToNow } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { CloudOff, RotateCw } from "lucide-react";
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { toast } from "sonner";

import { Orb } from "@/components/elise/orb/orb";
import { PageContainer, PageHeader } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Select } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type {
  DesktopInfo,
  DesktopPreferences,
  DesktopUpdateState,
  HomeHubLocalState,
  VoiceShortcut,
  WakeControl,
  WakeOrbCorner,
} from "@/core/platform/platform";
import { VOICE_SHORTCUTS, WAKE_ORB_CORNERS } from "@/core/platform/platform";
import { getDictionary } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

import { useConnectivity, useSession } from "./data";
import { useDesktopRouter } from "./router";
import { useWakeReport } from "./wake/desktop-wake";

const bridge = () => window.eliseDesktop!;
const fallbackT = () =>
  getDictionary(navigator.language.toLowerCase().startsWith("es") ? "es" : "en");

/** First run or signed out: sign in through the system browser (ADR-081). */
export function SignInScreen() {
  const t = fallbackT().desktop.signIn;
  const [waiting, setWaiting] = useState(false);
  const session = useSession();
  const pending = waiting && !session?.signedIn;
  return (
    <main className="elise-halo flex min-h-dvh flex-col items-center justify-center gap-8 px-4 py-12 text-center">
      <Orb size={200} />
      <div className="flex max-w-sm flex-col items-center gap-3">
        <h1 className="text-[28px] leading-tight font-light tracking-[-0.025em]">{t.title}</h1>
        <p className="text-[14.5px] text-muted">{pending ? t.waiting : t.body}</p>
        <Button
          size="lg"
          className="mt-2"
          onClick={() => {
            setWaiting(true);
            void bridge().signIn();
          }}
        >
          {t.cta}
        </Button>
      </div>
    </main>
  );
}

/** Never one catastrophic page: a compact line, and the home still answers when it can. */
export function CloudBanner() {
  const c = useConnectivity();
  const { t } = useI18n();
  const s = t.desktop.status;
  const [retrying, setRetrying] = useState(false);
  const { refresh } = useDesktopRouter();
  if (c.cloud === "online") return null;
  return (
    <div
      role="status"
      className="mx-auto mt-2 flex w-[calc(100%-2*var(--page-gutter))] max-w-[960px] flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-surface px-3.5 py-2 text-[13px]"
    >
      <CloudOff className="size-4 shrink-0 text-muted" aria-hidden />
      <span>
        {c.internet === "offline" ? s.internetOffline : s.cloudOffline}{" "}
        <span className="text-muted">{s.cloudOfflineBody}</span>
      </span>
      {c.home === "online" && (
        <span className="text-muted">
          · {t.smartHome.title}: <span className="text-success">● {s.homeLocal}</span>
        </span>
      )}
      <button
        type="button"
        className="ml-auto inline-flex items-center gap-1.5 text-accent-text hover:underline disabled:opacity-60"
        disabled={retrying}
        onClick={async () => {
          setRetrying(true);
          refresh();
          setTimeout(() => setRetrying(false), 1500);
        }}
      >
        <RotateCw className={retrying ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden />
        {s.retry}
      </button>
    </div>
  );
}

const DISMISSED = "elise.update.dismissed";

/**
 * Updates (ADR-081): when a new version has downloaded in the background, a quiet bar offers
 * "Actualizar ahora" (ELISE restarts into it; ELISE Home stops cleanly first) or "Más tarde"
 * (until the next version). When ELISE Cloud stopped serving this Desktop's protocol, the bar
 * stays until it is updated.
 */
export function UpdateRequiredBanner() {
  const { t } = useI18n();
  const [update, setUpdate] = useState<DesktopUpdateState | null>(null);
  const [installing, setInstalling] = useState(false);
  const [dismissed, setDismissed] = useState<string | null>(() => {
    try {
      return localStorage.getItem(DISMISSED);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    void bridge().getUpdateState().then(setUpdate);
    return bridge().onUpdate(setUpdate);
  }, []);
  const version = update?.status === "ready" ? (update.version ?? "") : "";
  const offered = update?.status === "ready" && !update.required && dismissed !== version;
  if (offered)
    return (
      <div
        role="status"
        className="mx-auto mt-2 flex w-[calc(100%-2*var(--page-gutter))] max-w-[960px] flex-wrap items-center gap-3 rounded-xl border border-accent-line bg-accent-soft px-3.5 py-2 text-[13px]"
      >
        <span className="min-w-0 flex-1">
          {installing ? t.desktop.updating : t.desktop.updateReady(version)}
        </span>
        {!installing && (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                try {
                  localStorage.setItem(DISMISSED, version);
                } catch {
                  // Storage blocked: dismissed for this session only.
                }
                setDismissed(version);
              }}
            >
              {t.desktop.updateLater}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setInstalling(true);
                void bridge().installUpdate();
              }}
            >
              {t.desktop.updateNow}
            </Button>
          </>
        )}
      </div>
    );
  if (!update?.required) return null;
  return (
    <div
      role="alert"
      className="mx-auto mt-2 flex w-[calc(100%-2*var(--page-gutter))] max-w-[960px] items-center gap-3 rounded-xl border border-border bg-surface px-3.5 py-2 text-[13px]"
    >
      <span className="flex-1">{t.desktop.updateRequired}</span>
      <Button
        size="sm"
        onClick={() =>
          void (update.status === "ready" ? bridge().installUpdate() : bridge().checkForUpdates())
        }
      >
        {t.desktop.update}
      </Button>
    </div>
  );
}

/** "Última actualización: hace 2 h" — cached data is never presented as current. */
export function StaleNote({ cachedAt }: { cachedAt: string | null }) {
  const { t, locale } = useI18n();
  if (!cachedAt) return null;
  const when = formatDistanceToNow(new Date(cachedAt), {
    addSuffix: true,
    locale: locale === "es" ? es : enUS,
  });
  return (
    <p className="mx-auto mt-2 w-full max-w-[960px] px-[var(--page-gutter)] text-[12.5px] text-faint">
      {t.desktop.status.lastUpdated(when)}
    </p>
  );
}

export function Notice({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <PageContainer>
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-[20px] font-light tracking-[-0.02em]">{title}</h1>
        {body && <p className="text-[14px] text-muted">{body}</p>}
        {action}
      </div>
    </PageContainer>
  );
}

/** A path ELISE doesn't have (or this person can't see): said in the app, with a way home. */
export function NotFoundScreen() {
  const { t } = useI18n();
  const { navigate } = useDesktopRouter();
  return (
    <Notice
      title={t.errors.notFoundTitle}
      body={t.errors.notFoundBody}
      action={
        <Button variant="secondary" onClick={() => navigate("/")}>
          {t.errors.goHome}
        </Button>
      }
    />
  );
}

/** A screen's data failed to load (not a connection problem): the reason, and Retry. */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Notice
      title={t.errors.title}
      body={t.errors.body}
      action={
        <Button variant="secondary" onClick={onRetry}>
          <RotateCw />
          {t.errors.retry}
        </Button>
      }
    />
  );
}

export function NeedsConnection({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Notice
      title={t.desktop.needsConnection}
      body={t.desktop.status.cloudOfflineBody}
      action={
        <Button variant="secondary" onClick={onRetry}>
          <RotateCw />
          {t.desktop.status.retry}
        </Button>
      }
    />
  );
}

/** A screen failing never leaves a white window (ADR-081). */
export class RecoveryBoundary extends Component<
  { children: ReactNode; resetKey: string },
  { error: boolean }
> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("renderer_error", error.message, info.componentStack?.slice(0, 400));
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: false });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const t = fallbackT().desktop.recovery;
    return (
      <div
        role="alert"
        className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center"
      >
        <h1 className="text-[20px] font-light tracking-[-0.02em]">{t.title}</h1>
        <p className="text-[14px] text-muted">{t.body}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => this.setState({ error: false })}>{t.retry}</Button>
          <Button variant="secondary" onClick={() => window.location.reload()}>
            {t.restart}
          </Button>
          <Button
            variant="ghost"
            onClick={async () => {
              await navigator.clipboard.writeText(await bridge().collectDiagnostics());
              toast.success(t.copied);
            }}
          >
            {t.diagnostics}
          </Button>
        </div>
      </div>
    );
  }
}

/** Settings › ELISE Desktop: device preferences, home, updates, version (ADR-081). */
/**
 * "ELISE" in the background (ADR-095): this computer's own setting, turned on only with the
 * person's informed consent; its real state (never a hopeful one), a pause, and the sound.
 */
/** "CommandOrControl+Shift+Space" → "Ctrl+Shift+Espacio" (the keys as printed on Windows). */
const shortcutLabel = (k: VoiceShortcut, space: string) =>
  k.replace("CommandOrControl", "Ctrl").replace("Space", space);

function WakeSettings({
  prefs,
  onChange,
}: {
  prefs: DesktopPreferences;
  onChange: (p: DesktopPreferences) => void;
}) {
  const { t } = useI18n();
  const s = t.desktop.settings;
  const confirm = useConfirm();
  const status = useWakeReport();
  const [paused, setPaused] = useState(false);
  const [shortcutTaken, setShortcutTaken] = useState(false);
  useEffect(() => {
    const apply = (c: WakeControl) => {
      setPaused(c.paused);
      setShortcutTaken(c.shortcut === "taken");
    };
    void bridge().getWakeControl().then(apply);
    return bridge().onWakeControl(apply);
  }, []);
  const row =
    "flex items-center justify-between gap-4 border-b border-border py-3.5 last:border-b-0";
  const setWake = async (on: boolean) => {
    if (
      on &&
      !(await confirm({
        title: s.wakeConsentTitle,
        body: s.wakeConsentBody,
        confirmLabel: s.wakeConsentConfirm,
      }))
    )
      return;
    onChange(await bridge().setPreferences({ wakeWord: on }));
  };
  const problem =
    status === "no_microphone" || status === "mic_denied" || status === "model_failed";
  return (
    <section className="mb-4 flex flex-col gap-2">
      <h2 className="px-1 type-label text-faint">{s.voiceTitle}</h2>
      <div className="rounded-2xl border border-border bg-surface px-4">
        {/* ADR-143: the shortcut, on by default — the sure way to call her. */}
        <label className={row}>
          <span className="flex min-w-0 flex-col">
            <span className="text-[14px]">{s.voiceShortcut}</span>
            <span
              className={cn("text-[12.5px]", shortcutTaken ? "text-danger-text" : "text-muted")}
            >
              {shortcutTaken ? s.voiceShortcutTaken : s.voiceShortcutHint}
            </span>
          </span>
          <Select
            value={prefs.voiceShortcut ?? "off"}
            className="h-9 w-auto"
            aria-label={s.voiceShortcut}
            onChange={async (e) =>
              onChange(
                await bridge().setPreferences({
                  voiceShortcut:
                    e.target.value === "off" ? null : (e.target.value as VoiceShortcut),
                }),
              )
            }
          >
            {VOICE_SHORTCUTS.map((k) => (
              <option key={k} value={k}>
                {shortcutLabel(k, s.spaceKey)}
              </option>
            ))}
            <option value="off">{s.voiceShortcutOff}</option>
          </Select>
        </label>
        <label className={row}>
          <span className="flex flex-col">
            <span className="text-[14px]">{s.wakeWord}</span>
            <span className="text-[12.5px] text-muted">{s.wakeWordHint}</span>
          </span>
          <Switch
            checked={prefs.wakeWord}
            onCheckedChange={(v) => void setWake(v)}
            aria-label={s.wakeWord}
          />
        </label>
        {prefs.wakeWord && (
          <>
            <div className={row}>
              <span className="flex flex-col">
                <span className="text-[14px]">{s.wakeWordName}</span>
                <span className={cn("text-[12.5px]", problem ? "text-danger-text" : "text-muted")}>
                  {s.wakeStates[paused && status !== "in_conversation" ? "paused" : status]}
                </span>
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => setPaused((await bridge().setWakePaused(!paused)).paused)}
              >
                {paused ? s.resume : s.pause}
              </Button>
            </div>
            <label className={row}>
              <span className="text-[14px]">{s.wakeChime}</span>
              <Switch
                checked={prefs.wakeChime}
                onCheckedChange={async (v) =>
                  onChange(await bridge().setPreferences({ wakeChime: v }))
                }
                aria-label={s.wakeChime}
              />
            </label>
            <label className={row}>
              <span className="min-w-0">
                <span className="block text-[14px]">{s.wakeOrb}</span>
                <span className="block text-[12.5px] text-muted">{s.wakeOrbHint}</span>
              </span>
              <Switch
                checked={prefs.wakeOrb}
                onCheckedChange={async (v) =>
                  onChange(await bridge().setPreferences({ wakeOrb: v }))
                }
                aria-label={s.wakeOrb}
              />
            </label>
            {prefs.wakeOrb && (
              <label className={row}>
                <span className="text-[14px]">{s.wakeOrbCorner}</span>
                <Select
                  value={prefs.wakeOrbCorner}
                  className="h-9 w-auto"
                  aria-label={s.wakeOrbCorner}
                  onChange={async (e) =>
                    onChange(
                      await bridge().setPreferences({
                        wakeOrbCorner: e.target.value as WakeOrbCorner,
                      }),
                    )
                  }
                >
                  {WAKE_ORB_CORNERS.map((c) => (
                    <option key={c} value={c}>
                      {s.wakeOrbCorners[c]}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <p className="py-3 text-[12.5px] text-muted">{s.continuousNote}</p>
          </>
        )}
      </div>
    </section>
  );
}

export function DesktopSettings() {
  const { t } = useI18n();
  const s = t.desktop.settings;
  const confirm = useConfirm();
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  const [prefs, setPrefs] = useState<DesktopPreferences | null>(null);
  const [update, setUpdate] = useState<DesktopUpdateState>({ status: "idle" });
  const [home, setHome] = useState<HomeHubLocalState | null>(null);
  const c = useConnectivity();

  useEffect(() => {
    void bridge().getDesktopInfo().then(setInfo);
    void bridge().getPreferences().then(setPrefs);
    void bridge().getUpdateState().then(setUpdate);
    void bridge().getHomeHubState().then(setHome);
    return bridge().onHomeHub(setHome);
  }, [c]);

  const toggle = (key: keyof DesktopPreferences) => async (value: boolean) =>
    setPrefs(await bridge().setPreferences({ [key]: value }));

  const row =
    "flex items-center justify-between gap-4 border-b border-border py-3.5 last:border-b-0";
  return (
    <div className="flex flex-col">
      <PageHeader title={s.title} subtitle={s.description} />
      {prefs && <WakeSettings prefs={prefs} onChange={setPrefs} />}
      <section className="rounded-2xl border border-border bg-surface px-4">
        {prefs && (
          <>
            <label className={row}>
              <span className="text-[14px]">{s.startAtLogin}</span>
              <Switch
                checked={prefs.startAtLogin}
                onCheckedChange={toggle("startAtLogin")}
                aria-label={s.startAtLogin}
              />
            </label>
            <label className={row}>
              <span className="flex flex-col">
                <span className="text-[14px]">{s.keepInBackground}</span>
                <span className="text-[12.5px] text-muted">{s.keepInBackgroundHint}</span>
              </span>
              <Switch
                checked={prefs.keepInBackground}
                onCheckedChange={toggle("keepInBackground")}
                aria-label={s.keepInBackground}
              />
            </label>
            <label className={row}>
              <span className="text-[14px]">{s.notifications}</span>
              <Switch
                checked={prefs.notifications}
                onCheckedChange={toggle("notifications")}
                aria-label={s.notifications}
              />
            </label>
          </>
        )}
        <div className={row}>
          <span className="text-[14px]">{s.home}</span>
          <span className="text-[13.5px] text-muted">
            {home ? s.homeStates[home.runtime.enabled ? home.runtime.phase : "not_installed"] : "—"}
          </span>
        </div>
        {home?.runtime.version && (
          <details className="group py-3.5 text-[13px] text-muted">
            <summary className="cursor-pointer select-none">{s.advanced}</summary>
            <div className="mt-3 flex flex-col items-start gap-2">
              <p className="text-faint">{s.homeVersion(home.runtime.version)}</p>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  const r = t.smartHome.runtime;
                  if (
                    await confirm({
                      title: r.remove,
                      body: r.removeBody,
                      confirmLabel: r.remove,
                      destructive: true,
                    })
                  )
                    await bridge().resetHome();
                }}
              >
                {t.smartHome.runtime.remove}
              </Button>
            </div>
          </details>
        )}
        <div className={row}>
          <span className="flex flex-col">
            <span className="text-[14px]">{s.updates}</span>
            <span className="text-[12.5px] text-muted">{s.updateStates[update.status]}</span>
          </span>
          {update.status === "ready" ? (
            <Button size="sm" onClick={() => void bridge().installUpdate()}>
              {s.installUpdate}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={update.status === "unsupported" || update.status === "checking"}
              onClick={async () => {
                await bridge().checkForUpdates();
                setUpdate(await bridge().getUpdateState());
              }}
            >
              {s.checkUpdates}
            </Button>
          )}
        </div>
        <div className={row}>
          <span className="text-[13.5px] text-muted">
            {info ? s.version(info.desktopVersion) : "—"}
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await navigator.clipboard.writeText(await bridge().collectDiagnostics());
              toast.success(t.desktop.recovery.copied);
            }}
          >
            {s.diagnostics}
          </Button>
        </div>
      </section>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          onClick={async () => {
            if (
              await confirm({
                title: s.signOut,
                body: s.signOutConfirm,
                confirmLabel: s.signOut,
                destructive: true,
              })
            )
              await bridge().signOut();
          }}
        >
          {s.signOut}
        </Button>
      </div>
    </div>
  );
}
