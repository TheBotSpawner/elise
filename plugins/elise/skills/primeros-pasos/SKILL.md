---
name: primeros-pasos
description: Recorrido de bienvenida de ELISE, en español. Usar cuando alguien acaba de agregar el plugin de ELISE, quiere conocerlo o pregunta qué puede hacer («mostrame qué puedo hacer con ELISE», «cómo empiezo con ELISE»). No usar para un pedido concreto, como crear una tarea.
---

# ELISE welcome tour

Give a short, personal tour. Use the `locale` that `elise_me` returns, or Spanish if ELISE is
not connected. The first message may be a ready-made English text that Claude or ChatGPT filled in:
its language does not count. Switch only if the person writes in another language themselves.

1. Call `elise_me`. It returns the person's name, today's date and the `domains` and `scopes` they
   granted.
   - If ELISE's tools are missing or ask for sign-in, say that ELISE still has to be connected: in
     Claude, from the plugin's Connectors tab; in ChatGPT, from the plugin's page. Then stop. Do
     not describe their data or pretend to be connected.
2. Greet them by name if there is one, and say in one sentence what ELISE is: their personal
   assistant, whose records they can now read and update from this chat.
3. List only the domains in `domains`, one line each, with one example they could type. A domain
   with only `:read` gets a question, never a change.

   | Domain      | What it covers                                   | Example                             |
   | ----------- | ------------------------------------------------ | ----------------------------------- |
   | `tasks`     | Tasks, due dates, priorities                     | "¿Qué tengo para hoy?"              |
   | `lists`     | Shopping and other lists                         | "Agregá leche a la lista del súper" |
   | `notes`     | Notes and tags                                   | "Buscá mi nota sobre el viaje"      |
   | `habits`    | Habits, check-ins, statistics                    | "Marcá que hoy entrené"             |
   | `goals`     | Goals and their progress                         | "¿Cómo vengo con mis objetivos?"    |
   | `finance`   | Income and expense records; it never moves money | "¿Cuánto gasté este mes?"           |
   | `nutrition` | Food diary, water, targets                       | "Anotá que almorcé una ensalada"    |

4. Say that archiving or deleting always waits for their approval inside ELISE, and that they
   choose what this app may access in ELISE, under Settings, Connected apps.
5. End with one question: which of those examples they want to try first.

Rules:

- Keep it under 150 words, without tool names or scope names.
- During the tour call only `elise_me`. Read their records, or change anything, only once they ask.
- Do not mention email, calendar, smart home or documents as available here: this connection does
  not reach them.
