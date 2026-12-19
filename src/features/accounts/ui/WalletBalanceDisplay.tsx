import type { WalletBalanceState } from "../model/useWalletBalances";
import { compareMoney, formatMoney } from "@/shared/lib/money";
import { WalletAmount } from "./WalletAmount";
import { NegativeBalanceNotice } from "./NegativeBalanceNotice";

export function WalletBalanceDisplay({ state, currency, className }: {
  state?: WalletBalanceState; currency: string; className: string;
}) {
  /* Loading and failure keep the same 44px touch/line box as a ready balance,
     so an arriving balance never changes the height of its card. */
  if (!state || state.status === "loading") return <span className={`wallet-amount wallet-balance-status ${className}`} role="status"><span className="wallet-balance-message">در حال دریافت موجودی…</span></span>;
  if (state.status === "error") return <span className={`wallet-amount wallet-balance-status ${className}`} role="status"><span className="field-error wallet-balance-message">موجودی دریافت نشد؛ دوباره دریافت کنید.</span></span>;
  const balance = state.value;
  const negative = compareMoney(balance.currentBalance, "0") < 0;
  return <>
    <WalletAmount className={`${className}${negative ? " is-negative" : ""}`}
      formattedAmount={formatMoney(balance.currentBalance, currency)} currency={currency} />
    {negative ? <NegativeBalanceNotice /> : null}
  </>;
}
