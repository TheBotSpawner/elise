# ADR-148: Tappable answers in the transcript, and a quieter trace

**Status:** Accepted (2026-12-23). Extends ADR-013 (Live Workspace), ADR-021 (Canvas) and ADR-135
(widgets adapt to their card).

## Context

ELISE asked "¿Ese día querés que use…?" and the only way to answer was to type it. In the same reply,
the trace opened six steps (four of them "Finanzas") and three identical "Finanzas" shortcuts. The
owner asked for buttons like Claude's, for steps closed by default, and for text in widgets that
isn't cut.

`docs/product/04` §39 already says questions are shown as choices when there are clear options, and
`docs/architecture/15` §30 that an approval can be decided inline in the chat.

## Decision

1. **`ui.ask`** (workspace capability, presentation only) shows two to four answers under ELISE's
   question. ELISE calls it in the same response as the question, so it adds no model call.
2. **A tapped answer is the user's next message**, exactly as if typed. It runs nothing and approves
   nothing: permissions and approvals still apply to whatever comes after.
3. The answers show only while nothing was said after the question. Typing something else always works.
4. **A real approval keeps its Approve / Not now buttons in the transcript too**, not only on the
   Canvas. Deciding in one place updates the other.
5. **The trace is one closed line, also while it runs** (it then says what ELISE is doing). Opened,
   steps that read the same are one row with a count ("Finanzas ×4").
6. **One shortcut per source**, to its latest result on the Canvas.
7. **Calendar:** the period's name never shrinks; the controls wrap instead. Year, month and agenda
   lay out by the card's width. In a card too narrow for words, the month shows dots.
8. **Movements:** category, account and source wrap instead of ending in "…". This is an exception to
   ADR-135 §4 for that row.

## Consequences

- Whether the buttons appear depends on the model calling `ui.ask`. It isn't measured yet.
- With several results of the same source in one reply, the shortcut opens only the latest; the
  others are reached on the Canvas.
