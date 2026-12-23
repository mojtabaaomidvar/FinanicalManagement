/* مدل لیست تراکنش‌ها — فیلتر، جستجو، گروه‌بندی روزانه */

import { useMemo, useState } from "react";
import type { Transaction } from "@/domain/transaction/transaction.types";
import type { Member } from "@/domain/family/family.types";
import { sortTxDesc } from "@/domain/transaction/transaction.rules";
import { transactionFeeAmount, transactionExpenseAmount } from "@/domain/transaction/transaction.presentation";
import { searchTransactions } from "@/domain/report/report.rules";
import type { CategoryResolver } from "@/domain/category/resolve";
import type { Subcategory } from "@/domain/category/subcategory.types";
import { isoToJalali, formatISO, formatWeekday, type JDate } from "@/shared/lib/jalali";
import { addMoney, convertMoney, type Money } from "@/shared/lib/money";
import { transactionSummary, type TransactionMonth } from "@/domain/transaction/monthlyTransactions";
import { useTehranDay } from "@/shared/lib/useTehranDay";

import { filterTransactions, type TxFilter, type TxRange, type TxAdvFilter } from "./transactionFilters";
export type { TxFilter, TxRange, TxAdvFilter } from "./transactionFilters";

export interface DayGroup {
  key: string;
  weekday: string;
  iso: string;
  income: Money;
  expense: Money;
  items: Transaction[];
}

const RANGES: Record<TxRange, string> = {
  all: "همهٔ ماه‌ها",
  month: "این ماه",
  "3m": "۳ ماه اخیر",
};

export function useTxListModel(
  txs: Transaction[],
  members: Member[],
  resolve: CategoryResolver,
  initialSearch = "",
  currency = "تومان",
  subcategories: Subcategory[] = [],
  fixedAccountId = "",
) {
  const [filter, setFilter] = useState<TxFilter>("all");
  const [search, setSearch] = useState(initialSearch);
  const { todayJ } = useTehranDay();
  // null follows Tehran midnight; an explicit selection stays put on resume.
  const [selection, setSelection] = useState<TransactionMonth | null>(null);
  const [year, month] = selection ?? todayJ;
  const defaultRange: TxRange = fixedAccountId ? "all" : "month";
  const [adv, setAdv] = useState<TxAdvFilter>({ range: defaultRange, accountId: "", categoryId: "" });
  function selectMonth(value: TransactionMonth | null) {
    setSelection(value);
    setAdv(previous => ({ ...previous, range: "month" }));
  }
  const clearAdvanced = () => setAdv({ range: defaultRange, accountId: "", categoryId: "" });
  const years = useMemo(() => {
    const options = new Set(Array.from({ length: 21 }, (_, i) => todayJ[0] + 10 - i));
    options.add(year);
    if (!fixedAccountId) for (const tx of txs) options.add(isoToJalali(tx.date)[0]);
    return [...options].sort((a, b) => b - a);
  }, [txs, todayJ, year, fixedAccountId]);

  const memberNameOf = useMemo(
    () =>
      (id: string): string =>
        members.find((m) => m.id === id)?.name ?? "—",
    [members],
  );
  const subcategoryNameOf = useMemo(() => {
    const names = new Map(subcategories.map(subcategory => [subcategory.id, subcategory.name]));
    return (transaction: Transaction) => transaction.subcategoryId ? names.get(transaction.subcategoryId) ?? "" : "";
  }, [subcategories]);

  const list = useMemo(() => {
    const anchor: JDate = adv.range === "month" ? [year, month, 1] : todayJ;
    const rows = filterTransactions(txs, filter, adv, fixedAccountId, anchor);
    return sortTxDesc(searchTransactions(rows, search, memberNameOf, resolve, t => convertMoney(t.amount, currency), subcategoryNameOf));
  }, [txs, filter, search, adv, fixedAccountId, memberNameOf, resolve, currency, subcategoryNameOf, year, month, todayJ]);

  /* برچسب خلاصه فیلترهای فعال */
  const advLabel = useMemo(() => {
    const parts: string[] = [];
    if (adv.range !== defaultRange) parts.push(RANGES[adv.range]);
    if (adv.memberId) parts.push(memberNameOf(adv.memberId));
    if (adv.accountId) parts.push("حساب مشخص");
    if (adv.categoryId) parts.push("دسته مشخص");
    if (adv.hasTransferFee) parts.push("دارای کارمزد انتقال");
    if (adv.fromDate || adv.toDate) parts.push("بازهٔ تاریخ مشخص");
    return parts.join(" · ");
  }, [adv, defaultRange, memberNameOf]);

  const accountScope = fixedAccountId || adv.accountId;
  const advActive = adv.range !== defaultRange || !!adv.memberId || !!adv.accountId || !!adv.categoryId || !!adv.hasTransferFee || !!adv.fromDate || !!adv.toDate;
  const summary = useMemo(() => transactionSummary(list, accountScope), [list, accountScope]);
  const totalTransferFees = useMemo(() => addMoney(...list.map(tx =>
    !accountScope || tx.accountId === accountScope ? transactionFeeAmount(tx) : "0")), [list, accountScope]);

  /* گروه‌بندی بر اساس تاریخ */
  const groups = useMemo<DayGroup[]>(() => {
    const map = new Map<string, Transaction[]>();
    for (const t of list) {
      if (!map.has(t.date)) map.set(t.date, []);
      map.get(t.date)!.push(t);
    }
    return [...map.entries()].map(([key, items]) => {
      const jd = isoToJalali(key);
      return {
        key,
        iso: formatISO(jd),
        weekday: formatWeekday(jd),
        income: addMoney(...items.filter((t) => t.type === "income").map(t => t.amount)),
        expense: addMoney(...items.map(t => transactionExpenseAmount(t, accountScope))),
        items,
      };
    });
  }, [list, accountScope]);

  return {
    year, month, years, isCurrent: todayJ[0] === year && todayJ[1] === month,
    selectMonth, summary, clearAdvanced, defaultRange,
    filter,
    setFilter,
    search,
    setSearch,
    adv,
    setAdv,
    advLabel,
    advActive,
    list,
    totalTransferFees,
    groups,
    memberNameOf,
  };
}
