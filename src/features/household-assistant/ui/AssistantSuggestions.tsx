import { useId } from "react";
import type { AssistantSuggestion } from "@/domain/assistant/contextual.types";
import type { useAssistantSuggestions } from "../model/useAssistantSuggestions";
import { CourtyardLoader } from "@/shared/ui/CourtyardLoader";
import { toFa } from "@/shared/lib/digits";
import "./AssistantSuggestions.css";

export function AssistantSuggestions({ model, onChoose, disabled, offline }: {
  model: ReturnType<typeof useAssistantSuggestions>;
  onChoose: (suggestion: AssistantSuggestion) => void;
  disabled: boolean; offline: boolean;
}) {
  const titleId = useId(), hintId = useId();
  const { feed, loading, saving, expired, error } = model;
  const locked = disabled || saving || loading;
  return <section className="assistant-suggestions" aria-labelledby={titleId} aria-busy={loading || saving}>
    <div className="assistant-suggestions-heading">
      <h2 id={titleId}>{feed?.mode === "grounded" ? "این‌ها رو با هم بررسی کنیم؟" : "مثلاً می‌تونی ازم بخوای…"}</h2>
      <p id={hintId}>با انتخاب پیشنهاد، فقط متن آماده می‌شه؛ ارسال با خودته.</p>
    </div>
    <CourtyardLoader loading={loading} failed={Boolean(error)} />
    {loading ? <p role="status">دارم اطلاعات مجاز خونه رو برای پیشنهادها بررسی می‌کنم…</p> : null}
    {offline ? <p role="status">برای گرفتن پیشنهاد تازه به اینترنت نیاز داریم؛ چیزی خودکار ارسال نمی‌شه.</p> : null}
    {error !== null ? <p role="alert" className="field-error">{error}</p> : null}
    {feed?.mode === "starter" ? <p className="assistant-suggestions-note">
      {feed.knowledge === "empty" ? "هنوز اطلاعاتی ندارم که ازش وضعیت خونه رو بشناسم. این‌ها فقط نمونهٔ درخواستن."
        : "این‌ها نمونهٔ درخواستن؛ دربارهٔ وضعیت خونه ادعایی ندارن."}
    </p> : null}
    {feed?.incomplete ? <p className="assistant-suggestions-note">بخشی از اطلاعات دریافت نشد یا کامل نبود؛ نبود اطلاعات رو خالی‌بودن خونه فرض نمی‌کنم.</p> : null}
    <div className="assistant-suggestions-list">
      {feed?.suggestions.map(suggestion => <article className="assistant-suggestion-card" key={suggestion.id}>
        <button type="button" className="assistant-suggestion" disabled={locked || offline || expired}
          aria-describedby={hintId} onClick={() => onChoose(suggestion)}>{suggestion.label}</button>
        {suggestion.kind === "grounded" ? <>
          <p className="assistant-suggestions-note">{suggestion.evidence}</p>
          <p className="assistant-suggestions-note">بررسی در <time dateTime={suggestion.reference_date}>{toFa(suggestion.reference_date ?? "")}</time></p>
          <div className="assistant-feedback-actions">
            <button type="button" className="btn-ghost" disabled={locked || offline || expired}
              onClick={() => void model.feedback(suggestion, "helpful")}>به دردم خورد</button>
            <button type="button" className="btn-ghost" disabled={locked || offline || expired}
              onClick={() => void model.feedback(suggestion, "dismissed")}>فعلاً نه</button>
          </div>
        </> : null}
      </article>)}
    </div>
    {feed && !feed.suggestions.length ? <p role="status">فعلاً پیشنهاد تازه‌ای ندارم؛ می‌تونی درخواستت رو خودت بنویسی یا پیشنهادها رو دوباره بگیری.</p> : null}
    {expired ? <p role="status">زمان این پیشنهادها گذشته؛ برای استفاده، دوباره بگیرشون.</p> : null}
    {!offline ? <button type="button" className="btn-ghost" disabled={locked} onClick={() => void model.refresh()}>گرفتن دوبارهٔ پیشنهادها</button> : null}
    {feed ? <details className="assistant-preferences">
      <summary>موضوع پیشنهادها و سابقهٔ من</summary>
      <p>ردکردن یک پیشنهاد، علاقهٔ همیشگی تو رو تعیین نمی‌کنه. اینجا خودت موضوع‌ها رو انتخاب می‌کنی.</p>
      <p>فقط تعداد درخواست‌ها و بازخوردهای محدود نگه داشته می‌شه؛ متن گفتگو برای یادگیری ذخیره نمی‌شه.</p>
      <fieldset disabled={locked || offline}><legend>چه موضوع‌هایی رو پیشنهاد بدم؟</legend>
        {feed.topics.map(topic => <label className="assistant-topic" key={topic.id}>
          <input type="checkbox" checked={!feed.preferences.hidden_topics.includes(topic.id)}
            onChange={event => void model.hide(topic.id, !event.target.checked)} />
          <span>{topic.label}</span>
        </label>)}
      </fieldset>
      <button type="button" className="btn-ghost" disabled={locked || offline} onClick={() => {
        if (confirm("سابقهٔ پیشنهادها و انتخاب موضوع‌های من پاک و از نو شروع بشه؟")) void model.reset();
      }}>پاک‌کردن سابقه و بازنشانی موضوع‌ها</button>
    </details> : null}
  </section>;
}
