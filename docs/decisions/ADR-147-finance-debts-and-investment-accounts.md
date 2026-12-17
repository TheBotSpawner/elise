# ADR-147: Debts with people, and investment accounts

**Status:** Accepted (2026-12-17). Extends ADR-101 (account balances) and ADR-089 (transfers).

## Context

The owner wants to record "le debo X a tal persona" or "X me debe", and pay it off over time
from real accounts. Finance apps solve this two ways: a separate Debts section whose payments are
movements linked to the debt (Money Lover, Wallet by BudgetBakers), or the debt as an account
(liability) that payments transfer into (Firefly III, YNAB, Actual). ELISE also lacked an account
type for brokers (IOL).

## Decision

1. **Migration 073**: `finance_accounts.account_type` also accepts `investment` and `debt`.
2. **A debt is an account** of type `debt`, named after the person, in one currency. ADR-101
   balances apply unchanged:
   - negative means the user owes them, and positive means they owe the user;
   - what was owed when it was recorded is the opening balance, dated that day;
   - paying is a transfer from the user's account to the debt, and collecting is a transfer from
     the debt back to the user's account;
   - lending is a transfer to the person.

   Partial payments come out naturally, and a debt at 0 is settled. No new movement type or table
   is added: transfers never count as income or expense, so reports stay correct.
3. **Finanzas**:
   - Cuentas leaves out debt accounts.
   - A **Deudas** strip shows each open debt per currency, with "Le debés" or "Te debe".
   - "Registrar pago" (or "Registrar cobro") opens the movement form already filled in as a
     transfer between the default account and the person.
   - Settled debts are only counted.
4. **Voice and chat**: the guidance maps "le debo / me debe / le presté / le pagué / me devolvió"
   to `createAccount` (type debt, opening balance) or to transfers. Names resolve with the
   voice-tolerant matching.

## Consequences

- Until migration 073 is applied, creating a debt or an investment account fails on the
  database constraint. Nothing else changes.
- Out of scope: interest, scheduled installments, and splitting expenses with several people.
  A Splitwise-style split is a later step if needed.
- A debt in two currencies needs two accounts, the same as any account.
