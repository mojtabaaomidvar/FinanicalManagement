import { useEffect, useMemo, useState } from 'react';
import { useApp } from '@/app/providers/AppProvider';
import type { MealDish, MealEntry } from '@/domain/meal/meal.types';
import { Card } from '@/shared/ui';
import { useHouseholdRefresh } from '@/shared/lib/useHouseholdRefresh';
import { formatWeekday, isoToJalali } from '@/shared/lib/jalali';
import { toFa } from '@/shared/lib/digits';
import { mealWeekStart } from '../model/mealPresentation';
import { loadLibrary } from '../model/mealLibrary';
import { fillSuggestions, rankedMeals, remainingSlots, suggestionFoods, suggestionWeek, weeklyRecipient, type Suggestion } from '../model/weeklySuggestions';
import { MealPhoto } from './MealPhoto';
import './WeeklySuggestions.css';

type Slot = ReturnType<typeof remainingSlots>[number];
type Props = { today: string } & ({ open: () => void } | {
  week: string; dishes: MealDish[]; entries: MealEntry[]; busy: boolean;
  select: (slot: Slot, item: Suggestion) => void;
});

interface Draft { week: string; hidden?: boolean; choices: Record<string,string> }
function readDraft(key: string, week: string): Draft {
  try {
    const draft = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (draft?.week === week && draft.choices && typeof draft.choices === 'object') return draft;
  } catch { /* Storage can be disabled. */ }
  return { week, choices: {} };
}

export function WeeklySuggestions(props: Props) {
  const { family, member, members, disabledFeatures = [] } = useApp();
  const week = suggestionWeek(props.today);
  if (!family || !member || member.familyId !== family.id || !weeklyRecipient(member,members) || disabledFeatures.includes('meals')
    || ('week' in props && props.week !== week)) return null;
  const storageKey = `khaneyar.weekly:${family.id}:${member.id}`;
  return <WeeklyCard key={`${storageKey}:${week}`} {...props} target={week} storageKey={storageKey} />;
}

function WeeklyCard(props: Props & { target: string; storageKey: string }) {
  const { today, target, storageKey } = props;
  const { useCases, inventory, homeDataStatus } = useApp();
  const [draft,setDraft] = useState(() => readDraft(storageKey,target));
  const [storageError,setStorageError] = useState(false);
  const [plan,setPlan] = useState<MealEntry[] | null>(null);
  const [foods,setFoods] = useState<Awaited<ReturnType<typeof suggestionFoods>> | null>(null);
  const [failed,setFailed] = useState(false);
  const [attempt,retry] = useState(0);
  const [expanded,setExpanded] = useState(true);
  const home = 'open' in props;
  useHouseholdRefresh(() => { if (home) retry(n => n + 1); });
  useEffect(() => {
    const update = () => setDraft(readDraft(storageKey,target));
    window.addEventListener('storage', update);
    return () => window.removeEventListener('storage', update);
  },[storageKey,target]);
  useEffect(() => {
    if (!useCases || draft.hidden) return;
    let active = true;
    setFailed(false);
    const request = home ? useCases.getMealPlan.execute(target).then(data => { if (active) setPlan(data.entries); })
      : loadLibrary().then(data => suggestionFoods(data.foods)).then(data => { if (active) setFoods(data); });
    void request.catch(() => { if (active) { setPlan(null); setFailed(true); } });
    return () => { active = false; };
  },[home,target,useCases,attempt,draft.hidden]);
  const entries = home ? plan : props.entries;
  const dishes = home ? null : props.dishes;
  const options = useMemo(() => foods && dishes && entries ? rankedMeals(foods,dishes,entries,inventory,storageKey + target) : [],
    [foods,dishes,entries,inventory,storageKey,target]);
  const save = (next: Draft) => {
    try { localStorage.setItem(storageKey,JSON.stringify(next)); setStorageError(false); }
    catch { setStorageError(true); if (next.hidden) return; }
    setDraft(next);
  };
  if (!entries || draft.hidden) return null;
  const slots = remainingSlots(target,entries,today);
  if (!slots.length) return null;
  const { result, alternatives } = fillSuggestions(slots, options, draft.choices);
  const replace = (id: string) => {
    const choice = alternatives[Math.floor(Math.random() * alternatives.length)];
    if (!choice) return;
    const choices = Object.fromEntries([...result].map(([slot,item]) => [slot,item.key]));
    save({week:target, choices:{...choices,[id]:choice.key}});
  };
  return <Card><section className="weekly-meals">
    <h2>{target === mealWeekStart(today) ? 'پیشنهاد غذای این هفته' : 'پیشنهاد غذای هفتهٔ بعد'}</h2>
    {home ? <button type="button" className="btn-secondary" onClick={props.open}>دیدن پیشنهادها برای {toFa(slots.length)} وعده</button>
      : failed ? <div role="alert">پیشنهادها دریافت نشدند. <button type="button" className="meal-text-button" onClick={() => retry(n => n+1)}>تلاش دوباره</button></div>
      : !foods || homeDataStatus.loading ? <p role="status">در حال بررسی غذاهای هفته…</p>
      : <>
        <button type="button" className="meal-text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'بستن فهرست' : `دیدن پیشنهادهای ناهار و شام (${toFa(slots.length)} وعده)`}
        </button>
        {expanded && <ul>{slots.map(slot => {
          const item = result.get(slot.id);
          return item && <li key={slot.id}>
            <button type="button" className="weekly-choice" disabled={props.busy} onClick={() => props.select(slot,item)}>
              <MealPhoto food={item.food?.id ?? item.dish?.recipeId ?? item.dish?.id} className="meal-food-mark" title={item.title} />
              <span><small>{formatWeekday(isoToJalali(slot.date))} · {slot.mealType === 'lunch' ? 'ناهار' : 'شام'}</small>
                <b data-meal-content>{item.title}</b></span>
            </button>
            <button type="button" className="meal-text-button" disabled={props.busy || !alternatives.length} aria-label={`تغییر ${item.title}`} onClick={() => replace(slot.id)}>تغییر</button>
          </li>;
        })}</ul>}
      </>}
    <button type="button" className="weekly-hide" onClick={() => save({week:target,choices:{},hidden:true})}>{target === mealWeekStart(today) ? 'برای این هفته دیگر نشان نده' : 'برای هفتهٔ بعد دیگر نشان نده'}</button>
    {storageError && <p role="alert">ذخیرهٔ انتخاب روی این دستگاه ممکن نیست.</p>}
  </section></Card>;
}
