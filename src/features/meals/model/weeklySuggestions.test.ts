import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Member } from '@/domain/family/family.types';
import type { MealEntry } from '@/domain/meal/meal.types';
import type { InventoryItem } from '@/domain/shopping/shopping.types';
import { cleanLibrary, filterLibrary, loadLibraryDetail, type LibraryIndex } from './mealLibrary';
import { foodKey, isRecipe } from './foodNames';
import { fillSuggestions, rankedMeals, remainingSlots, suggestionFoods, suggestionWeek, weeklyRecipient } from './weeklySuggestions';

const file = (name: string) => readFileSync(new URL('../../../../public/meal-library/' + name, import.meta.url), 'utf8');
const raw: LibraryIndex = JSON.parse(file('index.json'));
const library = cleanLibrary(raw);
const saturday = '2026-12-19';
describe('weekly kitchen', () => {
  it('keeps recipe variants and search aliases under one name', async () => {
    expect(new Set(library.foods.map(f => foodKey(f.title))).size).toBe(library.foodCount);
    expect(library.foods.every(f => !/بادنجان|لذیذ|خوشمزه| و$|چگونه/.test(f.title))).toBe(true);
    expect(filterLibrary(library,'سالاد بادنجان').some(f => f.title === 'سالاد بادمجان')).toBe(true);
    const stew = filterLibrary(library,'ابگوشت لذیذ');
    expect(stew.map(f => f.title)).toEqual(['آبگوشت']);
    expect(stew[0].sources?.length).toBeGreaterThanOrEqual(5);
    const recipes = raw.foods.filter(f => isRecipe(f.title));
    expect(library.variantCount).toBe(recipes.reduce((n,f) => n + f.variantCount,0));
    console.log({ visible:library.foodCount, grouped:recipes.length-library.foodCount, excluded:raw.foodCount-recipes.length });
    vi.stubGlobal('fetch',async (url:string) => new Response(file(url.split('/').pop()!)));
    try {
      const all = await Promise.all(library.foods.map(loadLibraryDetail));
      expect(all.reduce((n,f) => n + f.variants.length,0)).toBe(library.variantCount);
      const foods = await suggestionFoods(library.foods);
      const stock = [{catalogId:'preset:بادمجان',quantity:1}] as InventoryItem[];
      const ranked = rankedMeals(foods,[],[],stock,saturday);
      expect(ranked[0].score).toBeGreaterThan(0);
      expect(ranked.find(r => r.title === 'کشک بادمجان')?.score).toBeGreaterThan(0);
      expect(ranked.some(r => r.title === 'آبگوشت کلم قمری')).toBe(false);
      const random = rankedMeals(foods,[],[],[],saturday);
      const slots = remainingSlots(saturday,[],saturday);
      const {result,alternatives} = fillSuggestions(slots,random,{});
      expect(new Set([...result.values()].map(i=>i.key)).size).toBe(14);
      const saved = Object.fromEntries([...result].map(([k,v]) => [k,v.key]));
      saved[slots[0].id] = alternatives[0].key;
      const next = fillSuggestions(slots,random,saved).result;
      expect(next.get(slots[0].id)).toBe(alternatives[0]);
      expect(next.get(slots[1].id)).toBe(result.get(slots[1].id));
    } finally { vi.unstubAllGlobals(); }
  }, 90000);
  it('targets the same Saturday from Thursday through Wednesday and skips completed or past slots', () => {
    for(const day of [17,18,19,20,21,22,23]) expect(suggestionWeek(`2026-12-${day}`)).toBe(saturday);
    expect(suggestionWeek('2026-12-24')).toBe('2026-12-26');
    const slots = remainingSlots(saturday,[],saturday);
    expect(remainingSlots(saturday,slots as unknown as MealEntry[],saturday)).toEqual([]);
    expect(remainingSlots(saturday,[], '2026-12-20')).toHaveLength(12);
  });
  it('includes active managers, spouse and sole member only', () => {
    const owner = {id:'1',familyId:'f',status:'active',membershipState:'active',relation:'خودم'} as Member;
    const spouse = {...owner,id:'2',relation:'همسر'};
    expect(weeklyRecipient(owner,[owner,spouse])).toBe(false);
    for (const role of ['owner','admin'] as const) {
      const manager = {...owner,role};
      expect(weeklyRecipient(manager,[manager,spouse])).toBe(true);
      expect(weeklyRecipient({...manager,membershipState:'pending'},[manager,spouse])).toBe(false);
    }
    expect(weeklyRecipient(spouse,[owner,spouse])).toBe(true);
    expect(weeklyRecipient(owner,[owner,{...spouse,membershipState:'pending'}])).toBe(true);
    expect(weeklyRecipient(owner,[])).toBe(false);
  });
});
