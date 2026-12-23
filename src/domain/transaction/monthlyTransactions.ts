import { jalaliToIso, nextMonth } from "@/shared/lib/jalali";
import { addMoney, compareMoney, moneyRatio, subtractMoney } from "@/shared/lib/money";
import type { Transaction } from "./transaction.types";
import { transactionExpenseAmount } from "./transaction.presentation";

export type TransactionMonth = [year: number, month: number];

export function transactionMonthBounds([year, month]: TransactionMonth) {
  return {
    start: jalaliToIso([year, month, 1]),
    end: jalaliToIso([...nextMonth(year, month), 1]),
  };
}

/** Input is the final list of visible cards, with linked transfer fees already collapsed. */
export function transactionSummary(rows: readonly Transaction[], accountId = "") {
  let income = "0", expense = "0";
  for (const row of rows) {
    if (row.type === "income") income = addMoney(income, row.amount);
    expense = addMoney(expense, transactionExpenseAmount(row, accountId));
  }
  const scale = compareMoney(income, expense) > 0 ? income : expense;
  return {
    income, expense, net: subtractMoney(income, expense), count: rows.length,
    incomeRatio: moneyRatio(income, scale), expenseRatio: moneyRatio(expense, scale),
  };
}
