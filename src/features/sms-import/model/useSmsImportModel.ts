/* مدل ورود پیامک — پارس زنده و ثبت دسته‌ای */

import { useEffect, useMemo, useRef, useState } from "react";
import type { UseCases } from "@/application/useCases";
import { parseSms, splitSmsBlocks } from "@/shared/lib/sms-parser";
import { toFa } from "@/shared/lib/digits";
import { smsAmountInToman } from "@/domain/sms/sms.rules";

import { rememberImportDraft, type SmsDraftScope } from "@/features/pending-sms/model/smsDraftStorage";
import { usePageActivity } from "@/shared/lib/pageActivity";
import { useServerConnection } from "@/app/useServerConnection";
import { isAccessDenied } from "@/shared/lib/appError";

export function useSmsImportModel(useCases: UseCases, notify: (m: string) => void, scope: SmsDraftScope, draft: React.MutableRefObject<string>) {
  const active = usePageActivity();
  const { canSend } = useServerConnection();
  const [raw, setRaw] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  useEffect(() => { setRaw(""); setOpen(false); rememberImportDraft(scope, ""); }, [scope.familyId, scope.memberId]);
  useEffect(() => {
    if (!active && open) { draft.current = ""; setRaw(""); setOpen(false); rememberImportDraft(scope, ""); }
  }, [active, open, draft, scope.familyId, scope.memberId]);
  const previews = useMemo(
    () =>
      splitSmsBlocks(raw).map((b) => {
        const p = parseSms(b);
        if (!p?.type || !p.amount || !Number.isFinite(p.amount)) return { ok: false as const };
        return { ok: true as const, p, baseAmount: smsAmountInToman(b, p.amount) };
      }),
    [raw],
  );

  async function save(onDone: (rawText?: string) => void | Promise<void>) {
    if (saving.current || !active || !canSend()) return;
    if (!raw.trim()) return notify("متنی وارد نشده است");
    const items = useCases.parseSmsImport.execute(raw);
    if (!items.length) return notify("پیامک واریز، برداشت یا انتقال با مبلغ معتبر پیدا نشد");
    saving.current = true;
    // An in-flight batch must never become a second import on reconnect.
    draft.current = "";
    setBusy(true);
    try {
      const added = await useCases.addSmsBatch.execute(items);
      setOpen(false);
      setRaw("");
      rememberImportDraft(scope, "");
      notify(/* @copy-text sms.import.added */ `${toFa(added)} پیامک برای بررسی اضافه شد`);
      if (items.length < previews.length) notify("پیامک‌های تشخیص‌داده‌نشده اضافه نشدند");
      if (added > 0) {
        try { await onDone(items.length === 1 ? items[0].rawText : undefined); }
        catch { notify("پیامک‌ها اضافه شدند؛ دریافت فهرست تازه ناموفق بود"); }
      }
    } catch (e) {
      if (isAccessDenied(e)) {
        setRaw(""); setOpen(false);
      }
      notify((e as Error).message || "خطا در ذخیره پیامک‌ها");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return {
    open,
    setOpen: (value: boolean) => {
      if (saving.current) return;
      if (!value) draft.current = "";
      setRaw(draft.current); rememberImportDraft(scope, ""); setOpen(value);
    },
    raw,
    setRaw: (value: string) => {
      if (saving.current) return;
      draft.current = value;
      setRaw(value);
    },
    previews,
    busy,
    save,
  };
}
