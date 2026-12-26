import { sortTxDesc } from "@/domain/transaction/transaction.rules";
import type { Transaction } from "@/domain/transaction/transaction.types";
import { toInputAmount } from "@/shared/lib/currency";
import { currencyDisplayLabel } from "@/shared/lib/uiLabels";
import type { ExcelSheet } from "@/shared/lib/xlsx";

const types = { expense: /* @copy-text export.cost */ "هزینه", income: /* @copy-text export.income */ "درآمد", transfer: /* @copy-text export.transfer */ "انتقال" };
const repeats = { none: /* @copy-text export.none */ "بدون تکرار", weekly: /* @copy-text export.week */ "هفتگی",
  monthly: /* @copy-text export.month */ "ماهانه", yearly: /* @copy-text export.year */ "سالانه" };

// Excel keeps only 15 significant decimal digits in numeric cells.
function amountCell(value: string) {
  return value.replace(/^[-0.]+/, "").replace(".", "").length > 15 ? value : Number(value);
}

export function transactionSheet(txs: Transaction[], members: { id: string; name: string }[],
  categories: { id: string; name: string }[], accounts: { id: string; title: string }[], cur: string): ExcelSheet {
  const people = new Map(members.map(m => [m.id, m.name]));
  const names = new Map(categories.map(c => [c.id, c.name]));
  const banks = new Map(accounts.map(a => [a.id, a.title]));
  return {
    name: /* @copy-text export.sheet */ "تراکنش‌ها",
    columns: [/* @copy-text export.date */ "تاریخ", /* @copy-text export.time */ "ساعت", /* @copy-text export.type */ "نوع",
      /* @copy-text export.category */ "دسته", /* @copy-text export.note */ "شرح", /* @copy-text export.amount */ `مبلغ (${currencyDisplayLabel(cur)})`,
      /* @copy-text export.person */ "عضو", /* @copy-text export.from */ "از حساب", /* @copy-text export.to */ "به حساب", /* @copy-text export.repeat */ "تکرار"],
    rows: sortTxDesc([...txs]).map(t => [t.date, t.time ?? "", types[t.type], names.get(t.category) ?? t.category,
      t.note ?? "", amountCell(toInputAmount(t.amount, cur)), people.get(t.memberId) ?? "—",
      t.accountReferenceState?.source === "restricted" ? "" : banks.get(t.accountId ?? "") ?? "",
      t.type === "transfer" && t.accountReferenceState?.destination !== "restricted" ? banks.get(t.toAccountId ?? "") ?? "" : "", repeats[t.repeat]]),
  };
}
