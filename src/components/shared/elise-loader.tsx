/**
 * Page loading in ELISE's HUD look: counter-rotating arcs around a pulsing core. Pure SVG + CSS;
 * it fades in after a beat so fast loads never flash it, and stands still for reduced motion.
 */
export function EliseLoader({ label = "Cargando…" }: { label?: string }) {
  const spin = (seconds: number, reverse = false) => ({
    transformOrigin: "60px 60px",
    animation: `elise-spin ${seconds}s linear infinite${reverse ? " reverse" : ""}`,
  });
  return (
    <div
      className="elise-loader flex flex-1 [animation:elise-fade-in_.4s_ease-out_.15s_forwards] flex-col items-center justify-center gap-4 py-24 opacity-0"
      role="status"
      aria-live="polite"
    >
      <svg viewBox="0 0 120 120" className="size-24 text-accent" aria-hidden>
        <circle cx="60" cy="60" r="56" fill="none" stroke="currentColor" strokeOpacity=".12" />
        <circle
          cx="60"
          cy="60"
          r="56"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="60 292"
          style={spin(1.6)}
        />
        <circle
          cx="60"
          cy="60"
          r="44"
          fill="none"
          stroke="currentColor"
          strokeOpacity=".6"
          strokeWidth="1.5"
          strokeDasharray="4 6"
          style={spin(6, true)}
        />
        <circle
          cx="60"
          cy="60"
          r="32"
          fill="none"
          stroke="currentColor"
          strokeOpacity=".8"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="30 70 20 81"
          style={spin(2.4, true)}
        />
        <circle cx="60" cy="60" r="7" fill="currentColor" className="animate-pulse" />
      </svg>
      <span className="type-label tracking-[0.3em] text-faint uppercase">{label}</span>
    </div>
  );
}
