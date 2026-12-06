import { useId } from "react";
import type { AssistantSuggestion } from "../model/suggestions";
import "./AssistantSuggestions.css";

export function AssistantSuggestions({ suggestions, onChoose, disabled, home = false, offline = false, incomplete = false }: {
  suggestions: readonly AssistantSuggestion[];
  onChoose: (suggestion: AssistantSuggestion) => void;
  disabled: boolean;
  home?: boolean;
  offline?: boolean;
  incomplete?: boolean;
}) {
  const titleId = useId(), hintId = useId();
  if (!suggestions.length) return null;
  return <section className={`assistant-suggestions${home ? " assistant-suggestions-home" : ""}`} aria-labelledby={titleId}>
    <div className="assistant-suggestions-heading">
      <h2 id={titleId}>{home ? "از دستیار خانه شروع کن" : "پیشنهاد برای شروع"}</h2>
      <p id={hintId}>با انتخاب پیشنهاد، فقط متن آماده می‌شود؛ ارسال با خودت است.</p>
    </div>
    <div className="assistant-suggestions-list">
      {(home ? suggestions.slice(0, 2) : suggestions).map(suggestion => <button type="button" key={suggestion.id}
        className="assistant-suggestion" disabled={disabled} aria-describedby={hintId} onClick={() => onChoose(suggestion)}>
        {suggestion.label}
      </button>)}
    </div>
    {offline ? <p className="assistant-suggestions-note">آفلاین هستی؛ می‌توانی متن را آماده کنی و پس از اتصال، خودت ارسال کنی.</p>
      : incomplete ? <p className="assistant-suggestions-note">اطلاعات خانه هنوز کامل نیست؛ این پیشنهادها نتیجهٔ بررسی اطلاعات نیستند.</p> : null}
  </section>;
}
