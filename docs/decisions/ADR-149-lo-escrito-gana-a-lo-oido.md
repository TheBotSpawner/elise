# ADR-149: Lo escrito le gana a lo que se oyó

**Status:** Accepted (2026-12-23). Extiende ADR-060 (visión), ADR-065 y ADR-139 (nombres dictados).

## Context

Por voz y con una captura del banco adjunta, ELISE anotó los nombres como los había transcripto y no
como figuraban en la captura: «The Flower Store» en lugar de «The Flour Store», y apellidos con otra
letra inicial.

- Ninguna instrucción decía qué hacer cuando la transcripción y la imagen escriben distinto un nombre.
- La regla de ADR-139 («un nombre ya escrito en el mundo del usuario») no nombraba los adjuntos, y
  además daba por bueno un registro que la propia ELISE había anotado desde una transcripción.
- Una imagen pegada se llama `pegada-….png`. Ese nombre no contaba como captura, así que podía
  llegar al modelo sin el detalle alto que hace falta para leer letra chica.

## Decision

1. **Una transcripción solo da el sonido de un nombre.** Si suena parecido a uno escrito en una
   fuente a la vista (imagen, archivo, correo, contacto, evento, movimiento del banco), se escribe
   como en la fuente, sin preguntar.
2. **Orden de confianza:** lo que el usuario deletrea o corrige, después la fuente escrita, después
   lo que se oyó. Un registro que ELISE anotó desde una transcripción no prueba nada.
3. **Con una imagen,** cada cosa dicha se une a su fila por sonido, importe, fecha y orden. El
   usuario sigue decidiendo el resto: categoría, motivo, qué filas.
4. **Si lo guardado quedó mal escrito,** se corrige en la misma actualización.
5. **Las imágenes pegadas se leen con detalle alto.**

## Consequences

- Son instrucciones al modelo, no una validación: el código no tiene el texto de la imagen para
  comparar. Falta comprobarlo con el modelo real.
- Las imágenes pegadas consumen más tokens de entrada.
- Una imagen anterior sigue volviendo solo si el mensaje se refiere a ella (ADR-060).
- Los movimientos ya guardados con el nombre mal no se tocan solos.
