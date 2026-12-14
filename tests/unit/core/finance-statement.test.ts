import { describe, expect, it } from "vitest";

import type { AIProvider } from "@/core/agents/ai-provider";
import { statementTable, toCents } from "@/core/finance/statement";

const PAGE = `Statement Period: 25 September 2026 to 24 October 2026
Date Transaction Withdrawals Deposits Balance
25 Sep Opening Account Balance... $10.26
01 Oct POS W/D AIVEN* WWW.AIVEN.IO $8.80 $1.46
02 Oct Bill Payment ROD SCHUBERT $3,483.85 $3,485.31
02 Oct PAY Aguero Cristian Gabriel $905.14 $2,580.17`;

const fakeAI = (answer: unknown): AIProvider =>
  ({
    async *streamTurn() {
      yield { type: "text_delta", delta: JSON.stringify(answer) };
    },
  }) as unknown as AIProvider;

describe("bank statement PDFs", () => {
  it("reads amounts in any locale", () => {
    expect(toCents("1,520.15")).toBe(152015);
    expect(toCents("1.520,15")).toBe(152015);
    expect(toCents("-8,80")).toBe(-880);
    expect(toCents("abc")).toBeNull();
  });

  it("keeps only what the statement proves, and the balance fixes the direction", async () => {
    const { rows, dropped } = await statementTable(
      fakeAI({
        transactions: [
          { date: "2026-10-01", description: "AIVEN", amount: "-8.80", balance: "1.46" },
          // Wrong sign: the running balance says it came in.
          {
            date: "2026-10-02",
            description: "ROD SCHUBERT",
            amount: "-3483.85",
            balance: "3485.31",
          },
          { date: "2026-10-02", description: "Aguero", amount: "-905.14", balance: "2580.17" },
          // Invented: not in the statement.
          { date: "2026-10-03", description: "Ghost", amount: "-42.00" },
        ],
      }),
      [PAGE],
    );
    expect(dropped).toBe(1);
    expect(rows[0]).toEqual(["Date", "Description", "Amount", "Balance"]);
    expect(rows.slice(1).map((r) => r[2])).toEqual(["-8.80", "3483.85", "-905.14"]);
  });

  it("a scanned PDF (no text) asks for another format instead of guessing", async () => {
    await expect(statementTable(fakeAI({ transactions: [] }), ["  "])).rejects.toThrow(
      /no readable text/,
    );
  });
});
