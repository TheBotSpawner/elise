# ADR-151: El plan del día se sube entero y de una

**Status:** Accepted (2027-01-02). Extiende ADR-098 (plan del día), ADR-149 (lo escrito gana) y ADR-060 (visión). Reemplaza un punto de ADR-098: guardar el plan ya no es un `calendar.createEvent` por bloque.

## Context

Una planificación real, a partir de la foto de una pizarra, mostró estas fallas:

1. «Bien, adelante» y «Subilo» no guardaron el plan. ELISE lo agrandó en pantalla.
2. Al guardarlo, subió una parte y pidió «seguí». Un turno tiene 10 pasos y el modelo usó uno por bloque.
3. «Seguí» terminó con una respuesta vacía.
4. Nombres mal escritos («Watticket», «Kineo») que en la pizarra se leían bien. La foto se mandaba al modelo solo en el turno en que se adjuntó, y sin detalle alto: ni «replanificá» ni `image.jpg` contaban como pedido de lectura. Al corregir el plan, el modelo ya no la veía.
5. No usó los números (orden) ni el círculo punteado (condicional) de la pizarra.

## Decision

1. **`calendar.savePlan` guarda el plan entero en una sola llamada.**
   - Toma los bloques del plan que está en pantalla, con sus horarios exactos. El modelo no los vuelve a dictar.
   - Antes de escribir relee el calendario y saltea lo que ya está. Si no puede leerlo, no guarda nada. Repetirla solo agrega lo que falta.
   - Si falla un bloque, sigue con los demás y la respuesta nombra los que faltan.
   - Es una escritura simple, sin invitados, con la política de `createEvent`. La aceptación del plan es la única confirmación (docs/architecture/15 §67-69).
   - Si sale todo bien, la confirmación la escribe el código, sin otra llamada al modelo.
2. **Subirlo es el paso siguiente del plan.** ELISE cierra la propuesta preguntando si lo sube. El código reconoce el visto bueno cuando hay un plan con bloques sin guardar en pantalla:
   - pedirlo («subilo», «guardalo», «pasalo al calendario») siempre vale;
   - un sí («bien, adelante», «dale», «seguí») vale solo si el turno anterior propuso o guardó el plan;
   - con un «no» o con un cambio en la misma frase, decide el modelo.
3. **La foto acompaña al plan.** Mientras el turno anterior haya propuesto un plan, la última imagen reciente se vuelve a mandar, con detalle alto, para corregirlo contra ella. El visto bueno no la necesita.
4. **Las marcas de la foto cuentan.** Números: orden. Marca distinta o punteada: caso aparte, a menudo condicional. Fechas: entregas, no trabajo de hoy. Lo que diga el usuario manda.
5. **Ningún turno termina en blanco.**
   - Una respuesta vacía se vuelve a pedir una vez; si se repite, es un error visible.
   - A los 40 s el turno deja de usar herramientas y contesta con lo que tiene, porque a los 60 s el servidor lo corta.
   - Si igual se corta, la app muestra un error para reintentar.

## Consequences

- Los puntos 3 y 4 dependen del modelo: falta comprobarlos con el modelo real.
- No se sabe cuál de las dos causas posibles (respuesta vacía del modelo o corte a los 60 s) dejó en blanco aquel «seguí». Quedan cubiertas las dos.
- Corregir un plan hecho desde una foto consume más tokens de entrada.
- Un plan que ya no está en pantalla se vuelve a mostrar antes de guardarlo.
- Después de guardado, un cambio en un bloque es `calendar.updateEvent` sobre ese evento.
