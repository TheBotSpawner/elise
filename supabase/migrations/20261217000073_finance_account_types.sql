-- ADR-147: two account types. "investment" (a broker such as IOL) and "debt": a person you owe
-- or who owes you. A debt is an account like any other: its opening balance is what was owed
-- (negative = you owe), and paying or collecting is a transfer to or from it (ADR-101 balances).
alter table public.finance_accounts drop constraint finance_accounts_account_type_check;
alter table public.finance_accounts add constraint finance_accounts_account_type_check
  check (account_type in ('cash', 'bank', 'credit_card', 'debit_card', 'digital_wallet', 'business', 'investment', 'debt', 'other'));
