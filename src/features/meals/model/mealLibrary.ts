import type { MealIngredient } from "@/domain/meal/meal.types";
import { foodKey, foodName, isRecipe } from "./foodNames";
import everyday from './everyday.json';

export const everydayIds = Object.keys(everyday);
import { exactInventorySuggestion, inventoryCatalogId } from "@/domain/inventory/inventory.catalog";

export interface LibraryTag { id: string; label: string }
export interface LibraryFood {
  id: string;
  title: string;
  aliases: string[];
  meals: string[];
  categories: string[];
  variantCount: number;
  ingredientPreview: string[];
  detailFile: string;
  sources?: LibraryFood[];
}
export interface LibraryIndex {
  schemaVersion: number;
  sourceHash: string;
  foodCount: number;
  variantCount: number;
  meals: LibraryTag[];
  categories: LibraryTag[];
  foods: LibraryFood[];
}
export interface LibraryItem {
  id: string;
  kind: "ingredient" | "choice" | "open_choice" | "equipment" | "unresolved";
  required: boolean;
  name?: string;
  label?: string;
  options?: string[];
  allowCustom?: boolean;
  catalogId?: string;
}
export interface LibraryVariant { id: string; items: LibraryItem[]; needsReview: boolean }
export interface LibraryDetail { id: string; variants: LibraryVariant[] }
export interface LibrarySelection { included: boolean; name: string }
export type LibrarySelections = Record<string, LibrarySelection>;

export const LIBRARY_PAGE_SIZE = 24;
let indexRequest: Promise<LibraryIndex> | null = null;
const detailRequests = new Map<string, Promise<LibraryDetail[]>>();

export function normalizeFoodSearch(text: string): string {
  return text.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک").replace(/آ/g, "ا").replace(/بادنجان/g, "بادمجان")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[\s\u200c\u200d]+/g, "").toLocaleLowerCase("fa");
}

export function filterLibrary(index: LibraryIndex, query: string, meal = "", category = ""): LibraryFood[] {
  const terms = query.trim().split(/\s+/).map(normalizeFoodSearch).filter(Boolean);
  return index.foods.filter(food => (!meal || food.meals.includes(meal)) && (!category || food.categories.includes(category))
    && terms.every(term => [food.title, ...food.aliases].some(title => normalizeFoodSearch(title).includes(term))));
}

export function cleanLibrary(index: LibraryIndex): LibraryIndex {
  if (!index.foods.length) return index;
  const byName = new Map<string, LibraryFood[]>();
  for (const food of index.foods) {
    if (!isRecipe(food.title)) continue;
    const key = foodKey(food.title);
    const group = byName.get(key) ?? [];
    group.push(food);
    byName.set(key, group);
  }
  const foods = Array.from(byName.values(), sources => {
    sources.sort((a,b) => Number(b.id in everyday) - Number(a.id in everyday) || a.title.length - b.title.length);
    const first = sources[0];
    return { ...first, title: foodName(first.title), sources,
      aliases: [...new Set(sources.flatMap(row => [row.title, ...row.aliases]))],
      meals: [...new Set(sources.flatMap(row => row.meals))],
      categories: [...new Set(sources.flatMap(row => row.categories))],
      ingredientPreview: first.ingredientPreview.map(name => name.replace(/بادنجان/g, "بادمجان")),
      variantCount: sources.reduce((n,row) => n + row.variantCount, 0) };
  });
  return { ...index, foods, foodCount: foods.length, variantCount: foods.reduce((n,row) => n + row.variantCount, 0),
    meals: index.meals.filter(tag => !tag.label.includes("...")),
    categories: index.categories.filter(tag => foods.some(food => food.categories.includes(tag.id))) };
}

export async function loadLibrary(): Promise<LibraryIndex> {
  indexRequest ??= fetch("/meal-library/index.json").then(async response => {
    if (!response.ok) throw new Error("Library unavailable");
    const index: LibraryIndex = await response.json();
    if (index.schemaVersion !== 1 || index.foodCount !== index.foods?.length || !Array.isArray(index.meals) || !Array.isArray(index.categories)) throw new Error("Invalid library index");
    return cleanLibrary(index);
  }).catch(error => { indexRequest = null; throw error; });
  return indexRequest;
}

export async function loadLibraryDetail(food: LibraryFood): Promise<LibraryDetail> {
  if (food.sources) {
    const parts = await Promise.all(food.sources.map(loadLibraryDetail));
    return { id: food.id, variants: parts.flatMap(part => part.variants) };
  }
  if (!/^details-[a-f0-9]{2}\.json$/.test(food.detailFile)) throw new Error("Invalid library shard");
  if (!detailRequests.has(food.detailFile)) detailRequests.set(food.detailFile,
    fetch("/meal-library/" + food.detailFile).then(async response => {
      if (!response.ok) throw new Error("Library details unavailable");
      const details: LibraryDetail[] = await response.json();
      if (!Array.isArray(details)) throw new Error("Invalid library details");
      return details;
    }).catch(error => { detailRequests.delete(food.detailFile); throw error; }));
  const details = await detailRequests.get(food.detailFile)!;
  const detail = details.find(row => row.id === food.id);
  if (!detail?.variants.length || detail.variants.length !== food.variantCount) throw new Error("Food details missing");
  const correct = (name: string) => name.replace(/بادنجان/g, "بادمجان");
  return { ...detail, variants: detail.variants.map(variant => ({ ...variant, items: variant.items.map(item => ({ ...item,
    name: item.name && correct(item.name), label: item.label && correct(item.label), options: item.options?.map(correct) })) })) };
}

export function initialLibrarySelections(variant: LibraryVariant): LibrarySelections {
  return Object.fromEntries(variant.items.filter(item => item.kind !== "equipment")
    .map(item => [item.id, { included: item.required, name: item.kind === "ingredient" ? item.name ?? "" : "" }]));
}

/** Alternatives and unresolved expressions never become an automatic union or shopping item. */
export function selectedLibraryIngredients(variant: LibraryVariant, selections: LibrarySelections): MealIngredient[] | null {
  const result: MealIngredient[] = [];
  for (const item of variant.items) {
    if (item.kind === "equipment" || !selections[item.id]?.included) continue;
    const name = selections[item.id].name.trim();
    if (!name || name.length > 120) return null;
    if (item.kind === "choice" && !item.allowCustom && !item.options?.includes(name)) return null;
    const suggestion = exactInventorySuggestion(name);
    result.push({ title: name, catalogId: name === item.name ? item.catalogId ?? (suggestion ? inventoryCatalogId(suggestion) : null)
      : suggestion ? inventoryCatalogId(suggestion) : null, qty: null, unit: null });
  }
  return result;
}
