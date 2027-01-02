# ADR-151: Plugin de ELISE con recorrido de bienvenida

**Status:** Accepted (2026-12-29). Extiende ADR-142 (apps conectadas).

## Context

Al conectar el MCP de ELISE a Claude o ChatGPT, la persona no recibe ninguna bienvenida. El servidor
solo manda `instructions`, que lee el modelo. Un servidor MCP no puede abrir un chat ni escribir un
mensaje al conectarse; los plugins de Claude y de ChatGPT sí pueden sumar guías (skills).

## Decision

1. **Un plugin, una carpeta:** `plugins/elise`, con el MCP que ya existe y una sola skill
   (`primeros-pasos`). Cada plataforma tiene su manifiesto; la skill es la misma.
2. **El recorrido** saluda, muestra solo los dominios que la persona autorizó, con un ejemplo de cada
   uno, y pregunta por dónde empezar. Solo llama a `elise_me`: no lee registros ni cambia nada.
3. **ChatGPT** la declara como `onboardingSkill` y suma tres mensajes sugeridos. **Claude** no tiene
   un campo equivalente documentado: la skill se activa por su descripción.
4. **Sin publicar.** No se envía a ningún directorio.

## Consequences

- El servidor MCP, los permisos y las aprobaciones no cambian.
- Quien conecta solo el MCP, sin el plugin, sigue sin bienvenida.
- La URL de producción queda escrita en los manifiestos: si cambia el dominio, hay que actualizarlos.
- Al probar el plugin, Claude precarga un mensaje con el nombre de la skill y una frase (visto el
  2027-01-02). No está documentado de dónde sale la frase; se parecía a un ejemplo en inglés de la
  descripción. Por eso el nombre, la descripción y los ejemplos van en español. Si Claude igual la
  arma en inglés, el plugin no puede cambiarla, pero el recorrido responde en español.
- No se probó en ChatGPT real.
