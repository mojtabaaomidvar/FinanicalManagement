import type { DishInput, MealDish, MealEntry, MealEntryInput, MealIngredient, MealPlan, MealShoppingResult } from "./meal.types";
import type { MealIngredientCheck, MealSelectionInput, MealSelectionResult } from "./meal.types";

export interface FamilyPhoto { image: string; revision: string; mine: boolean }
export interface MealRepository {
  photos(): Promise<Record<string,string>>;
  photo(key: string): Promise<FamilyPhoto | null>;
  savePhoto(key: string, image: string, revision?: string): Promise<FamilyPhoto>;
  deletePhoto(key: string, revision: string): Promise<void>;
  checkIngredients(ingredients: MealIngredient[]): Promise<MealIngredientCheck[]>;
  confirmSelection(input: MealSelectionInput): Promise<MealSelectionResult>;
  listDishes(): Promise<MealDish[]>;
  addDish(input: DishInput): Promise<MealDish>;
  updateDish(id: string, input: DishInput, expectedRevision: number): Promise<MealDish>;
  deleteDish(id: string, expectedRevision: number): Promise<void>;
  getPlan(weekStart: string): Promise<MealPlan>;
  addEntry(input: MealEntryInput): Promise<MealEntry>;
  updateEntry(id: string, dishId: string, expectedRevision: number): Promise<MealEntry>;
  deleteEntry(id: string, expectedRevision: number): Promise<void>;
  addIngredientsToShopping(listId: string, ingredients: MealIngredient[], operationId: string): Promise<MealShoppingResult>;
}
