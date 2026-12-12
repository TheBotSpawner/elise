import { describe, expect, it } from "vitest";

import { suggestGoalIcon } from "@/core/goals/analytics";

describe("suggestGoalIcon", () => {
  it.each([
    ["Alcanzar la libertad financiera", "💰"],
    ["Construir mi hogar y consolidar mi independencia", "🏠"],
    ["Desarrollar mis habilidades culinarias", "🍳"],
    ["Implementar un sistema nutricional sostenible", "🥗"],
    ["Explorar el mundo y vivir experiencias memorables", "✈️"],
    ["Convertirme en un comunicador que genere impacto", "🎤"],
    ["Rodearme de personas que me inspiren", "🤝"],
    ["Recibirme de ingeniero en Sistemas", "🎓"],
    ["Tomar 2 litros de agua", "💧"], // falls back to the habits table
  ])("%s → %s", (title, icon) => {
    expect(suggestGoalIcon(title)).toBe(icon);
  });
});
