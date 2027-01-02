# ADR-150: Un botón + para adjuntar, con cámara en el celular

**Status:** Accepted (2027-01-02). Extiende ADR-031 (adjuntos del chat) y ADR-066 (menús en el celular).

## Context

Para mandar una foto desde el celular había que tocar el clip, pasar por el selector de archivos del
sistema y después elegir qué hacer con el archivo. Leo pidió un botón + con opciones, como en Claude
o ChatGPT. Sumar otro botón a la barra no entraba: en 360 px se salía del borde.

## Decision

1. **El + reemplaza al clip** en la barra, en el mismo lugar. Abre un menú anclado en pantallas
   grandes y una hoja desde abajo en el celular.
2. **Opciones:** «Tomar una foto» (solo en pantallas táctiles), «Elegir fotos» y «Adjuntar un
   archivo».
3. **Las fotos van directo al próximo mensaje,** como una imagen pegada: no se guardan en
   Conocimiento. «Adjuntar un archivo» sigue preguntando si es para el mensaje o para Conocimiento.
4. **La foto la saca la cámara del sistema** (`capture="environment"`). ELISE no pide permiso de
   cámara y `Permissions-Policy: camera=()` no cambia.
5. **Una foto de más de 8 MB, o en un formato que el chat no acepta (HEIC), se convierte a JPEG en el
   dispositivo** (lado mayor de hasta 4096 px). Si el navegador no puede, se avisa como siempre.

## Consequences

- Adjuntar un archivo lleva un toque más que antes.
- La conversión de HEIC depende de que el navegador sepa abrir ese formato.
