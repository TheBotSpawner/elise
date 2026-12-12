# ADR-144: Tipografía HUD (Rajdhani, Inter, Share Tech Mono)

**Status:** Accepted (2026-12-11).

## Context

- El dueño quiere una tipografía más cercana a la estética JARVIS; Geist le resultaba neutra.
- Se compararon cuatro opciones sobre la pantalla de Hábitos: Geist (actual), Rajdhani + Inter + Share Tech Mono, Space Grotesk + Space Mono y Exo 2. Eligió Rajdhani + Inter + Share Tech Mono.

## Decision

- **Títulos** (`h1`, `h2`, `h3`): Rajdhani 500/600/700, vía `--font-display`.
- **Texto**: Inter, vía `--font-sans`. Rajdhani no se usa en párrafos porque se lee peor en tamaños chicos.
- **Etiquetas y cifras** (`font-mono`, `type-label`, `type-status`, `type-eyebrow`): Share Tech Mono, vía `--font-mono`.
- Web: `next/font/google` (sin costo, servido por Next). Desktop (ADR-081, assets locales): paquetes `@fontsource` equivalentes, reemplazando los de Geist.
- Reemplaza la mención a Geist de ADR-021.

## Consequences

- Share Tech Mono tiene un solo peso: `font-medium`/`font-semibold` sobre cifras se sintetiza.
- Rajdhani tiene menor altura de x que Geist: un título del mismo tamaño se ve algo más chico.
