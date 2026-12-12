import { describe, expect, it } from "vitest";

import { splitHabitIcon, suggestHabitIcon } from "@/core/habits/analytics";

describe("habit icons", () => {
  it("a leading emoji is the icon, not part of the name", () => {
    expect(splitHabitIcon("🧘 Meditar")).toEqual({ icon: "🧘", name: "Meditar" });
    expect(splitHabitIcon("🏋️ Workout")).toEqual({ icon: "🏋️", name: "Workout" });
    expect(splitHabitIcon("Leer 📚")).toEqual({ icon: null, name: "Leer 📚" });
    expect(splitHabitIcon("Leer")).toEqual({ icon: null, name: "Leer" });
  });
  it("a habit without one gets a descriptive icon from its name", () => {
    expect(suggestHabitIcon("Revisar y responder mensajes")).toBe("💬");
    expect(suggestHabitIcon("Implementar una mejora del sistema")).toBe("⚙️");
    expect(suggestHabitIcon("Leer")).toBe("📚");
  });
});
