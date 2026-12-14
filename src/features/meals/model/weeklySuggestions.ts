import type { Member } from '@/domain/family/family.types';
import type { MealDish, MealEntry } from '@/domain/meal/meal.types';
import type { InventoryItem } from '@/domain/shopping/shopping.types';
import { isoToJalali, weekdayIndex } from '@/shared/lib/jalali';
import { foodKey } from './foodNames';
import { loadLibraryDetail, type LibraryFood } from './mealLibrary';
import { checkMealIngredient } from './mealInventory';
import { mealWeekDays, mealWeekStart, shiftMealWeek } from './mealPresentation';

export function weeklyRecipient(member: Member | null, members: Member[]) {
  if (!member || member.status !== 'active' || member.membershipState !== 'active') return false;
  const active = members.filter(m => m.familyId === member.familyId && m.status === 'active' && m.membershipState === 'active');
  return active.some(m => m.id === member.id && (active.length === 1 || m.relation?.trim() === 'همسر'));
}

export function suggestionWeek(day: string) {
  return shiftMealWeek(mealWeekStart(day), weekdayIndex(isoToJalali(day)) >= 5 ? 1 : 0);
}

export function remainingSlots(week: string, entries: MealEntry[], today: string) {
  return mealWeekDays(week).filter(date => date >= today).flatMap(date =>
    (['lunch', 'dinner'] as const).filter(mealType => !entries.some(e => e.date === date && e.mealType === mealType))
      .map(mealType => ({date, mealType, id: `${date}-${mealType}`})));
}

// Use reviewed main dishes for random picks, never article titles, condiments or desserts.
const staples = new Set(`آبگوشت|قورمه‌سبزی|خورش قیمه|خورش فسنجان|خورش بادمجان|خورش کرفس|خورش بامیه|خورش آلو اسفناج|خورش لوبیا سبز|خورش کدو|خورش هویج|لوبیا پلو|عدس پلو|زرشک پلو با مرغ|کلم پلو|ماش پلو|هویج پلو|استانبولی پلو|سبزی پلو با ماهی|باقلا پلو با گوشت|رشته پلو|ته چین مرغ|دلمه برگ مو|لازانیا|ماکارونی|کوکو سبزی|کوکو سیب زمینی|کوکو بادمجان|کتلت گوشت|کتلت مرغ|کوفته تبریزی|کباب کوبیده|کباب تابه ای|مرغ ترش|مرغ بریان|ماهی شکم پر|میرزاقاسمی|کشک بادمجان|آش رشته|آش دوغ|آش جو|سوپ جو|سوپ مرغ|سوپ قارچ|املت گوجه فرنگی|عدسی|باقلا قاتق|خوراک گوجه و بادمجان و سیب زمینی`.split('|').map(foodKey));

export function weeklyKey(title: string) {
  const key = foodKey(title).replace(/^(چلو)?خورشت?/, '');
  return key.match(/^(عدسپلو|لوبیاپلو|زرشکپلو|تهچین|قورمهسبزی|قیمه|فسنجان|ابگوشت|لازانیا|ماکارونی|کلمپلو|کشکبادمجان|اشرشته|سبزیپلو|باقلاپلو|میرزاقاسمی|استانبولی|سوپجو|مرغترش)/)?.[0] ?? key;
}

export interface Suggestion { key: string; title: string; dish?: MealDish; food?: LibraryFood; score: number }

export async function suggestionFoods(foods: LibraryFood[]) {
  return Promise.all(foods.filter(food => staples.has(foodKey(food.title))).map(async food => {
    const detail = await loadLibraryDetail(food.sources?.[0] ?? food);
    const ingredients = detail.variants[0].items.filter(i => i.kind === 'ingredient' && i.required && i.name)
      .map(i => ({title: i.name!, catalogId:i.catalogId, qty:null, unit:null}));
    return { ...food, ingredients };
  }));
}

export function rankedMeals(foods: Awaited<ReturnType<typeof suggestionFoods>>, dishes: MealDish[], entries: MealEntry[], stock: InventoryItem[], seed: string) {
  const taken = new Set(entries.map(e => weeklyKey(dishes.find(d => d.id === e.dishId)?.title ?? '')));
  const options = new Map<string, Suggestion>();
  function add(item: Suggestion) {
    const previous = options.get(item.key);
    if (!taken.has(item.key) && (!previous || (item.dish && item.score > previous.score))) options.set(item.key, item);
  }
  function matchScore(rows: MealDish['ingredients']) {
    if (!stock.length) return 0;
    const main = rows.filter(i => !/^(نمک|فلفل|فلفل سیاه|زردچوبه|روغن|روغن مایع|آب|ادویه)$/.test(i.title));
    return main.filter(i => checkMealIngredient(i,stock).status === 'available').length / Math.max(1,main.length);
  }
  for (const dish of dishes) {
    if (/^(چای|قهوه|نوشیدنی|شربت|دسر|کیک|شیرینی|مربا|ترشی|بستنی|ژله)( |$)/.test(dish.title)) continue;
    add({ key: weeklyKey(dish.title), title: dish.title, dish, score:matchScore(dish.ingredients) });
  }
  for (const food of foods) {
    add({ key: weeklyKey(food.title), title: food.title, food, score:matchScore(food.ingredients) });
  }
  // Stable shuffle within equal inventory ranks, independent of render order.
  function hash(key: string) {
    let value = 2166136261;
    for (const char of seed + key) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
    return value >>> 0;
  }
  return [...options.values()].sort((a,b) => b.score - a.score || hash(a.key) - hash(b.key));
}

export function fillSuggestions(slots: ReturnType<typeof remainingSlots>, options: Suggestion[], saved: Record<string,string>) {
  const unused = new Map(options.map(item => [item.key,item]));
  const result = new Map<string,Suggestion>();
  for (const slot of slots) {
    const item = unused.get(saved[slot.id]);
    if (item) { result.set(slot.id,item); unused.delete(item.key); }
  }
  for (const slot of slots) {
    if (result.has(slot.id)) continue;
    const item = unused.values().next().value;
    if (item) { result.set(slot.id,item); unused.delete(item.key); }
  }
  return { result, alternatives: [...unused.values()] };
}
