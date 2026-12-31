import { AppPage } from "@/shared/ui/AppPage";
import { ROUTE_THEMES } from "@/shared/ui/sectionThemes";
/* صفحه حساب‌ها — دارایی کل + نمودار روند + لیست حساب‌ها/کیف‌پول‌ها
   لیست و فرم از features/accounts می‌آید؛ همان کامپوننت در تنظیمات هم
   رندر می‌شود، پس نمایش دو محل هرگز از هم جدا نمی‌افتد. */

import { useMemo, useState } from "react";
import { useApp } from "@/app/providers/AppProvider";
import { useToast } from "@/app/providers/ToastProvider";
import { Field, JalaliDateInput, Modal } from "@/shared/ui";
import { WalletOwnerFilter } from "@/features/accounts/ui/WalletOwnerFilter";
import { WalletAmount } from "@/features/accounts/ui/WalletAmount";
import { smoothChartPath } from "@/shared/lib/smoothChartPath";
import { AccountsFeature, AccountAddButton, useAccountsModel } from "@/features/accounts";
import {
  wealthSeries,
  wealthSeriesBetween,
} from "@/domain/report/report.rules";
import type { WealthRange } from "@/domain/report/report.types";
import {
  addDays,
  cmp,
  formatISO,
  isoToJalali,
  parse,
  today,
} from "@/shared/lib/jalali";
import { addMoney, compareMoney, formatMoney, moneyRatio, subtractMoney } from "@/shared/lib/money";
import { PageActivityContext } from "@/shared/lib/pageActivity";
import { useWalletTransactionNavigation } from "@/features/accounts/model/useWalletTransactionNavigation";
import { WalletTransactionsFeature } from "@/features/accounts/ui/WalletTransactionsFeature";
import type { AccountsModel } from "@/features/accounts/model/useAccountsModel";
import type { Account } from "@/domain/account/account.types";
import { FamilySavingsFeature, type SavingsDraftRef } from "@/features/family-savings/FamilySavingsFeature";

/* بازه‌های آماده نمودار دارایی — کنار دکمه سه‌نقطه (بازه دلخواه) */
const RANGE_OPTIONS: { value: WealthRange; label: string }[] = [
  { value: "7d", label: "۷ روز" },
  { value: "1m", label: "۱ ماه" },
  { value: "1y", label: "۱ سال" },
];

export function AccountsPage({ savingsDraft }: { savingsDraft: SavingsDraftRef }) {
  const m = useAccountsModel();
  const navigation = useWalletTransactionNavigation(m.accounts);
  return <>
    <PageActivityContext.Provider value={navigation.active && navigation.selected === null}>
      <div className="wallet-visit" hidden={navigation.selected !== null}><AccountsOverview key={navigation.identity} m={m} savingsDraft={savingsDraft} onOpenTransactions={navigation.open} /></div>
    </PageActivityContext.Provider>
    {navigation.visited.map(id => <PageActivityContext.Provider key={`${navigation.identity}:${id}`} value={navigation.active && navigation.selected === id}>
      <div className="wallet-visit" hidden={navigation.selected !== id}><WalletTransactionsFeature account={m.accounts.find(account => account.id === id)} balance={m.walletBalances.rows.get(id)}
        onBack={navigation.back} onRefresh={m.walletBalances.refresh} /></div>
    </PageActivityContext.Provider>)}
  </>;
}

function AccountsOverview({ m, savingsDraft, onOpenTransactions }: { m: AccountsModel; savingsDraft: SavingsDraftRef; onOpenTransactions: (account: Account) => void }) {
  const { txs } = useApp();
  const { show } = useToast();
  const accounts = m.accounts;

  const [range, setRange] = useState<WealthRange | "custom">("1m");
  /* بازه دلخواه — رشته‌های جلالی نمایشی */
  const [customFrom, setCustomFrom] = useState(() =>
    formatISO(addDays(today(), -29)),
  );
  const [customTo, setCustomTo] = useState(() => formatISO(today()));
  const [draftFrom, setDraftFrom] = useState(customFrom);
  const [draftTo, setDraftTo] = useState(customTo);
  const [customOpen, setCustomOpen] = useState(false);

  /* نمودار و فهرست حساب‌ها از همان محدودهٔ مجاز بیننده استفاده می‌کنند. */
  const initialTotal = useMemo(
    () => addMoney(...accounts.map(a => a.initialBalance ?? "0")),
    [accounts],
  );

  const wealth = useMemo(() => {
    if (range === "custom") {
      const from = parse(customFrom);
      const to = parse(customTo);
      if (from && to && cmp(from, to) <= 0) {
        return wealthSeriesBetween(txs, from, to, initialTotal, accounts);
      }
      return [];
    }
    return wealthSeries(txs, range, today(), initialTotal, accounts);
  }, [txs, accounts, range, customFrom, customTo, initialTotal]);

  function openCustomRange() {
    setDraftFrom(customFrom);
    setDraftTo(customTo);
    setCustomOpen(true);
  }

  /** اعمال بازه دلخواه از مودال سه‌نقطه */
  function applyCustomRange() {
    const from = parse(draftFrom);
    const to = parse(draftTo);
    if (!from || !to) return show("هر دو تاریخ را انتخاب کنید");
    if (cmp(from, to) > 0)
      return show("تاریخ شروع باید قبل از تاریخ پایان باشد");
    setRange("custom");
    setCustomFrom(draftFrom);
    setCustomTo(draftTo);
    setCustomOpen(false);
  }

  return (
    <AppPage className="page active accounts-page">
      <header className="app-header accounts-page-header">
        <div className="header-title">
          <h1>{ROUTE_THEMES.accounts.title}</h1>
          <p>{m.canViewFamilyWallets ? "حساب‌های بانکی و کیف‌پول‌های خانواده" : "حساب‌های بانکی و کیف‌پول‌های من"}</p>
        </div>
        <AccountAddButton m={m} />
      </header>

      <div className="content">
        <WalletOwnerFilter m={m} />
        {/* کارت دارایی کل — فشرده: مبلغ در همان ردیف عنوان، بازه زیر نمودار */}
        <div className="balance-card wealth-card">
          <div className="wealth-top">
            <p className="balance-label">{!m.canViewFamilyWallets || m.selectedOwnerId === m.member?.id
              ? "دارایی کل من" : m.selectedOwnerId ? "دارایی عضو انتخاب‌شده" : "دارایی حساب‌های شخصی خانواده"}</p>
            {m.totalWealth === null ? <b className="wealth-total">{/* @copy-text accounts.wealth_unavailable */ "—"}</b> :
              <WalletAmount className={`wealth-total${compareMoney(m.totalWealth, "0") < 0 ? " is-negative" : ""}`}
                formattedAmount={formatMoney(m.totalWealth, m.cur)} currency={m.cur} />}
          </div>

          <div className="wealth-chart">
            <svg
              viewBox="0 0 340 100"
              className="wealth-svg"
              role="img"
               aria-label="روند موجودی حاصل از تراکنش‌های حساب‌ها"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="wealth-area" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    style={{ stopColor: "var(--accent)", stopOpacity: 0.2 }}
                  />
                  <stop
                    offset="100%"
                    style={{ stopColor: "var(--accent)", stopOpacity: 0 }}
                  />
                </linearGradient>
              </defs>
              <WealthPath points={wealth.map((p) => p.value)} />
            </svg>
            {wealth.length >= 2 ? (
              <div className="wealth-dates" dir="ltr">
                <span>{formatISO(isoToJalali(wealth[0].date))}</span>
                <span>
                  {formatISO(isoToJalali(wealth[wealth.length - 1].date))}
                </span>
              </div>
            ) : null}
          </div>

          {/* بازه زمانی + سه‌نقطه بازه دلخواه — در یک ردیف زیر نمودار */}
          <div className="range-row">
            <div className="range-chips">
              {RANGE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={`range-chip ${range === o.value ? "active" : ""}`}
                  aria-pressed={range === o.value}
                  onClick={() => setRange(o.value)}
                >
                  {o.label}
                </button>
              ))}
              {range === "custom" ? (
                <button
                  type="button"
                  className="range-chip active"
                  onClick={openCustomRange}
                >
                  دلخواه
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className={`range-more ${range === "custom" ? "active" : ""}`}
              aria-label="انتخاب بازه دلخواه"
              title="انتخاب بازه دلخواه"
              onClick={openCustomRange}
            >
              <svg>
                <use href="#i-more" />
              </svg>
            </button>
          </div>
        </div>

        {/* لیست حساب‌ها و کیف‌پول‌ها + فرم افزودن/ویرایش — کامپوننت مشترک */}
        <AccountsFeature m={m} showAddAction={false} showOwnerFilter={false} onOpenTransactions={onOpenTransactions} />
        <FamilySavingsFeature walletsOnly draft={savingsDraft} />
      </div>

      {/* بازه دلخواه نمودار دارایی — از طریق سه‌نقطه */}
      <Modal
        open={customOpen}
        onClose={() => setCustomOpen(false)}
        title="بازه دلخواه"
      >
        <div className="form-grid" style={{ marginTop: 8 }}>
          <div className="form-row">
            <Field label="از تاریخ">
              <JalaliDateInput
                value={draftFrom}
                onChange={setDraftFrom}
                placeholder="شروع بازه"
                aria-label="تاریخ شروع نمودار"
              />
            </Field>
          </div>
          <div className="form-row">
            <Field label="تا تاریخ">
              <JalaliDateInput
                value={draftTo}
                onChange={setDraftTo}
                placeholder="پایان بازه"
                aria-label="تاریخ پایان نمودار"
              />
            </Field>
          </div>
        </div>
        <div className="modal-actions">
          <button
            className="btn-secondary"
            onClick={() => setCustomOpen(false)}
          >
            انصراف
          </button>
          <button className="btn-primary" onClick={applyCustomRange}>
            اعمال
          </button>
        </div>
      </Modal>
    </AppPage>
  );
}

/* مسیر SVG دارایی — خط + ناحیه گرادیانی + نقطه پایان */
function WealthPath({ points }: { points: string[] }) {
  if (points.length < 2) return null;
  const w = 340;
  const h = 100;
  const pad = 6;
  const min = points.reduce((min, value) => compareMoney(value, min) < 0 ? value : min, "0");
  const max = points.reduce((max, value) => compareMoney(value, max) > 0 ? value : max, "1");
  const span = subtractMoney(max, min);
  const x = (i: number) => (i / (points.length - 1)) * w;
  const y = (v: string) => pad + (1 - moneyRatio(subtractMoney(v, min), span)) * (h - pad * 2);
   const d = smoothChartPath(points.map((v, i) => ({ x: x(i), y: y(v) })));
  const area = `${d} L${w},${h} L0,${h} Z`;
  const last = points[points.length - 1];
  const zeroY = y("0");
  return (
    <>
      <path d={area} fill="url(#wealth-area)" />
      {compareMoney(min, "0") < 0 ? (
        <line
          x1="0"
          y1={zeroY}
          x2={w}
          y2={zeroY}
          stroke="var(--border)"
          strokeDasharray="3 4"
        />
      ) : null}
      <path
        d={d}
        fill="none"
        stroke={compareMoney(last, "0") >= 0 ? "var(--income)" : "var(--expense)"}
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle
        cx={x(points.length - 1)}
        cy={y(last)}
        r="4"
        fill="var(--card)"
        stroke={compareMoney(last, "0") >= 0 ? "var(--income)" : "var(--expense)"}
        strokeWidth="2"
      />
    </>
  );
}
