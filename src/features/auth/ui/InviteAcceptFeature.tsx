import { memberRelationLabel } from "@/shared/lib/uiLabels";
import { JoinPending } from "./JoinPending";
/* UI پذیرش دعوت — عضویت در خانواده با لینک/QR */

import { useApp } from "@/app/providers/AppProvider";
import { useToast } from "@/app/providers/ToastProvider";
import { useAuthModel } from "../model/useAuthModel";
import { Field, Select, TextInput } from "@/shared/ui";
import { MEMBER_RELATIONS } from "@/domain/family/family.types";
import { toFa } from "@/shared/lib/digits";

export function InviteAcceptFeature({ token, onLogin }: { token: string; onLogin: () => void }) {
  const { useCases } = useApp();
  const { show } = useToast();
  const m = useAuthModel(useCases!, show, { inviteToken: token });
  if (m.step === "pending") {
    return <JoinPending {...m.joinPending} onLogin={onLogin} />;
  }

  return (
    <section className="page auth-page active">
      <div className="auth-wrap invite-accept">
        <div className="auth-logo">
          <svg aria-hidden="true">
            <use href="#i-users" />
          </svg>
        </div>
        <h1>دعوت به خانواده</h1>
        {m.invite.status === "loading" && (
          <p className="auth-sub" role="status">در حال بررسی لینک دعوت…</p>
        )}
        {m.invite.status === "invalid" && (
          <p className="auth-sub" role="alert">
            لینک دعوت نامعتبر یا منقضی شده است. از مدیر خانواده لینک تازه بگیرید.
          </p>
        )}
        {m.invite.status === "unavailable" && (
          <>
            <p className="auth-sub" role="alert">فعلاً نمی‌توانیم لینک دعوت را بررسی کنیم. کمی بعد دوباره تلاش کنید.</p>
            <button type="button" className="btn-primary btn-block" onClick={m.retryInvite}>
              تلاش دوباره
            </button>
          </>
        )}
        {m.invite.status === "ready" && (
          <p className="auth-sub" role="status">{`شما به خانواده «${m.invite.familyName}» دعوت شده‌اید`}</p>
        )}

        {m.invite.status === "ready" && m.step === "form" && (
        <form
          className="auth-form"
          onSubmit={(e) => {
            e.preventDefault();
            m.submitInvite();
          }}
        >
          <Field label="نام شما">
            <TextInput
              value={m.invName}
              onChange={m.setInvName}
              placeholder="نام"
            />
          </Field>
          {/* نسبت با مدیر خانواده — بدون آن سرور «سایر» ثبت می‌کرد و
              نسبت همه‌ی اعضای دعوت‌شده اشتباه نمایش داده می‌شد */}
          <Field label="نسبت شما با مدیر خانواده">
            <Select
              value={m.invRelation}
              onChange={m.setInvRelation}
              options={[
                { value: "", label: "انتخاب کنید" },
                ...MEMBER_RELATIONS.filter((r) => r !== "خودم").map((r) => ({
                  value: r,
                  label: memberRelationLabel(r),
                })),
              ]}
            />
          </Field>
          <Field label="شماره موبایل">
            <TextInput
              value={m.invPhone}
              onChange={m.setInvPhone}
              placeholder="۰۹۱۲۳۴۵۶۷۸۹"
              dir="ltr"
              inputMode="tel"
              autoComplete="tel"
            />
          </Field>
          <Field label="رمز عبور">
            <TextInput
              type="password"
              value={m.invPassword}
              onChange={m.setInvPassword}
              placeholder="حداقل ۸ کاراکتر"
              dir="ltr"
              autoComplete="new-password"
            />
          </Field>
          <button
            type="submit"
            className="btn-primary btn-block"
            disabled={m.busy}
          >
            ارسال درخواست عضویت
          </button>
          <p className="auth-hint">
            {m.otpEnabled === true
              ? "ابتدا کد تأیید را پیامک می‌کنیم. بعد از وارد کردن کد، درخواست شما برای مدیر خانواده فرستاده می‌شود."
              : "درخواست شما برای مدیر خانواده فرستاده می‌شود و پس از تأیید او می‌توانید وارد شوید."}
          </p>
        </form>
        )}

        {m.invite.status === "ready" && m.step === "otp" && (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              /* §۲.۶ — بدون callback: این مسیر نشست نمی‌سازد و به صفحه انتظار می‌رود */
              m.verifyOtp();
            }}
          >
            <p className="otp-desc">
              کد ۶ رقمی ارسال‌شده به <b>{toFa(m.flow?.phone ?? "")}</b> را وارد
              کنید
            </p>
            <div className="form-row">
              <input
                type="text"
                className="num-input big otp-input"
                inputMode="numeric"
                maxLength={6}
                aria-label="کد تأیید پیامکی"
                placeholder="------"
                autoComplete="one-time-code"
                dir="ltr"
                value={m.otpCode}
                onChange={(e) => m.setOtpCode(e.target.value)}
              />
            </div>
            {m.devCode ? (
              <div className="otp-dev-hint">
                حالت توسعه — کد تأیید: {m.devCode}
              </div>
            ) : null}
            <button type="submit" className="btn-primary btn-block" disabled={m.busy}>
              تأیید و ارسال درخواست عضویت
            </button>
            <button type="button" className="btn-ghost btn-block" disabled={m.busy} onClick={m.resetOtp}>
              ویرایش اطلاعات
            </button>
          </form>
        )}
        <button type="button" className="btn-ghost btn-block" disabled={m.busy} onClick={onLogin}>
          بازگشت به ورود
        </button>
      </div>
    </section>
  );
}
