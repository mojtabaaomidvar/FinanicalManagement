import { formatCardFa } from "@/domain/account/account.rules";

/** شمارهٔ کامل کارت، در چهار گروه با ترتیب مستقل از متن راست‌به‌چپ. */
export function BankCardNumber({ cardNumber }: { cardNumber: string }) {
  return <span className="account-card-number" dir="ltr">
    {formatCardFa(cardNumber).split(" ").map((group, index) => <span key={index}>{group}</span>)}
  </span>;
}
