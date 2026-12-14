import { describe, expect, it } from "vitest";

import type { FinanceAccount } from "@/core/capabilities/finance";
import { reconciliation } from "@/core/tools/finance";

const account = { id: "a1", name: "Mercado Pago", currency: "ARS" } as FinanceAccount;
const balances = (balance: string) => [
  {
    account,
    rows: [{ accountId: "a1", currency: "ARS", balance }] as never,
    beforeOpening: false,
  },
];

describe("reconcile a balance", () => {
  it("computes the exact adjustment from what the user reports", () => {
    const r = reconciliation(balances("4360766.76"), "$336.818,45", "2026-12-14");
    expect(r).toMatchObject({
      difference: "-4023948.31",
      adjustment: { type: "expense", amount: "4023948.31", currency: "ARS", date: "2026-12-14" },
    });
  });

  it("money in when the real balance is higher; nothing when it already matches", () => {
    expect(reconciliation(balances("100"), "150,50", "2026-12-14")).toMatchObject({
      adjustment: { type: "income", amount: "50.5" },
    });
    expect(reconciliation(balances("100.00"), "100", "2026-12-14")).toMatchObject({
      adjustment: null,
    });
  });
});
