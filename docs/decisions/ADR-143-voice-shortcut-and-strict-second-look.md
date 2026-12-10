# ADR-143: Atajo de voz por defecto y segunda mirada estricta

**Status:** Accepted (2026-12-10). Pendiente de la próxima beta de Desktop.

## Context

- **Siguen las activaciones falsas** con la beta.63. En el `desktop.log` del dueño, del 20/11 al 10/12, hubo 39 `not_a_call` contra 10 `session`.
  - Más o menos 4 de cada 5 veces que apareció el Orb no lo habían llamado.
  - La segunda mirada (ADR-141) frenó una sola.
- **Pasa en conversaciones comunes.** Son charlas lejos de la computadora, sin palabras parecidas al nombre.
- **La regla de ADR-141 deja pasar por defecto.** Solo rechaza otro nombre o una palabra larga dicha con seguridad. Las palabras cortas o comunes pasan.
- **Esperar la transcripción antes del tono está descartado.** Sumaría unos 2 s, y el dueño no lo acepta.
- **Falta una forma segura de llamarla.** Hoy, en Desktop, la única manera de activarla sin tocar la ventana es la voz.

## Decision

### 1. Atajo global de voz, activado por defecto

- **Combinación por defecto:** `Ctrl+Shift+Espacio`.
- **Ajustes de ELISE Desktop permiten cambiarla o apagarla.** Las opciones son:
  - `Ctrl+Shift+Espacio`;
  - `Ctrl+Alt+Espacio`;
  - `Alt+Espacio`;
  - `F9`;
  - Desactivado.
- **Llega activado también a las instalaciones existentes,** a diferencia de la palabra (ADR-095). El atajo no abre el micrófono hasta que se aprieta.
- **Funciona sin la palabra de activación.** Usa los mismos ajustes de tono y de Orb en la esquina.
- **Al apretarlo, sin conversación abierta:**
  - suena el tono;
  - aparece el Orb;
  - la sesión de voz escucha, igual que con un «ELISE» confirmado.
  - No pasa por la segunda mirada ni por la transcripción: apretar una tecla es una llamada inequívoca.
- **Al apretarlo con una conversación abierta, la termina.**
- **Si otro programa ya tiene la combinación,** Ajustes lo dice y el log registra `desktop_shortcut_taken`.
- **Registro en el log:** `desktop_shortcut_used`, sin nada más.
- **Por qué esta combinación:** `Alt+Espacio` pisa el menú de ventana de Windows. `Ctrl+Alt+…` es AltGr en teclados en español.

### 2. Segunda mirada estricta: la llamada tiene que sonar al nombre

- **La regla se invierte.** Antes se aceptaba todo lo que no fuera otra palabra. Ahora se acepta solo lo que suena al nombre. Está en `judgeLook`, en `src/core/voice/wake-arbiter.ts`.
- **Una candidata se acepta si cumple una de estas condiciones:**
  - la primera palabra es una forma medida del nombre: `elis`, `hélice`, `ellis`, `liz`, `iris`, `hice`, `dice`…;
  - el nombre aparece partido en dos: `el|él|en` seguido de `hice|dice|liz|iris|mis|irse|y`, o solo;
  - no se reconoció ninguna palabra;
  - la primera palabra es dudosa, con confianza menor a 0,6.
- **Se rechaza todo lo demás, también las palabras cortas dichas con seguridad:** «que tenemos», «le dije», «el auto».
- **No suma latencia.** Es la misma decodificación de ADR-141, que ya ocurre antes del Orb.
- **Cada resultado registra por qué pasó la candidata.**
  - Valores de `look`: `name`, `split`, `doubtful`, `silent`, `skipped` (sobre su respuesta, o cuando se agota el tiempo) o `not_name`.
  - Solo se guarda el tipo, nunca las palabras.

## Medición (corpus sintético, `wake-eval`)

| | ADR-141 | ADR-143 |
|---|---|---|
| Detección de llamadas reales | 68,3 % | 66,7 % |
| Candidatas falsas por hora (frases trampa) | 12,8 | 12,8 |

- **El corpus no mide la mejora principal.** Sus negativos son frases trampa que abren con una palabra parecida, no charla común. Con umbral 0,5, las falsas bajaban a 11/h a cambio de 3,6 puntos de detección, y no se eligió.
- **La medición que cuenta es la real.**
  - Tasa de falsas visibles: `not_a_call` / (`session` + `command` + `not_a_call`) en `desktop.log`.
  - Falsas que se siguen colando: el campo `look` de cada `not_a_call` dice por qué camino pasaron.

## Consequences

- **Hay una manera segura de llamarla aunque la palabra falle o esté apagada.**
- **Se pierden unos 1,6 puntos de detección por voz**, sobre todo con música fuerte o charla de fondo. En esos casos se puede usar el atajo.
- **La ventana oculta no se ralentiza mientras el atajo está activo,** para que la conversación arranque al instante. Es el mismo trato que ya tenía con la palabra activada.
- **Próximo paso:** si siguen apareciendo `not_a_call` con `look: "doubtful"` o `"split"`, se ajustan esas listas con datos reales.
