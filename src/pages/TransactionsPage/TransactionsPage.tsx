import { AppPage } from "@/shared/ui/AppPage";
import { ROUTE_THEMES } from "@/shared/ui/sectionThemes";
/* صفحه تراکنش‌ها */

import { useEffect } from "react";
import { TransactionListFeature } from "@/features/transaction-list";
import type { TxFormModel } from "@/features/transaction-form";
import { TransactionExportButton } from "@/features/transaction-list/TransactionExport";

export function TransactionsPage({
  form,
  initialSearch = "",
  onSearchConsumed,
  filterSignal = 0,
}: {
  form: TxFormModel;
  initialSearch?: string;
  onSearchConsumed?: () => void;
  filterSignal?: number;
}) {
  /* متن جستجوی ارسالی از خانه فقط یک‌بار مصرف می‌شود */
  useEffect(() => {
    if (initialSearch) onSearchConsumed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSearch]);

  return (
    <AppPage className="page active">
      <header className="app-header">
        <div className="header-title">
          <h1>{ROUTE_THEMES.transactions.title}</h1>
          <p>مدیریت درآمد، هزینه و انتقال‌ها</p>
        </div>
        <div className="header-actions">
          <button
            className="icon-btn add-btn"
            aria-label="افزودن تراکنش"
            onClick={form.openNew}
          >
            <svg>
              <use href="#i-plus" />
            </svg>
          </button>
          <TransactionExportButton />
        </div>
      </header>

      <TransactionListFeature
        form={form}
        initialSearch={initialSearch}
        filterSignal={filterSignal}
      />
    </AppPage>
  );
}
