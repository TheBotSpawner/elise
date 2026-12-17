import { describe, expect, it } from "vitest";

import { createAccountInput, updateAccountInput } from "@/core/capabilities/finance";

describe("ADR-147: investment accounts and debts with people", () => {
  it("a debt is an account named after the person; negative = the user owes them", () => {
    const owed = createAccountInput.parse({
      name: "Jero",
      type: "debt",
      currency: "ARS",
      openingBalance: "-100000",
    });
    expect(owed).toMatchObject({ type: "debt", openingBalance: "-100000" });
  });

  it("a broker is an investment account", () => {
    expect(createAccountInput.parse({ name: "IOL", type: "investment" }).type).toBe("investment");
    expect(updateAccountInput.parse({ account: "IOL", type: "investment" }).type).toBe(
      "investment",
    );
  });
});
