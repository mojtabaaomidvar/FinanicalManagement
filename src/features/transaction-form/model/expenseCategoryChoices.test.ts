import { describe, expect, it } from "vitest";
import { categoriesFor, isValidCategory } from "@/domain/category/category.catalog";
import type { Subcategory } from "@/domain/category/subcategory.types";
import { EXPENSE_DETAIL_OPTIONS, INCOME_DETAIL_OPTIONS, expenseCategoryGroups, expenseDetailChoices, transactionCategoryGroups, transactionDetailChoices } from "./expenseCategoryChoices";

const saved = (category: string, name: string): Subcategory => ({ id: name, category, name, familyId: "family", createdAt: "2026-11-29" });

describe("expense category choices", () => {
  it("finds music lessons, instruments and the existing gym under their original parents", () => {
    for (const [query, parent] of [["کلاس موسیقی", "edu"], ["خرید ساز", "fun"], ["تعمیر ساز", "fun"], ["باشگاه", "sport"]]) {
      expect(expenseCategoryGroups(categoriesFor("expense"), [], query)[0].category.id).toBe(parent);
    }
    expect(expenseDetailChoices("sport", []).filter(option => option.value.includes("باشگاه"))).toHaveLength(1);
  });
  it("covers every existing income parent with valid details and keeps saved names across copy changes", () => {
    const income = categoriesFor("income");
    expect(transactionCategoryGroups("income", income, [], "").map(group => group.category.id)).toEqual(income.map(row => row.id));
    for (const [id, options] of Object.entries(INCOME_DETAIL_OPTIONS)) {
      expect(isValidCategory(id, "income")).toBe(true);
      for (const option of options) expect(option.value.length).toBeLessThanOrEqual(30);
    }
    expect(transactionCategoryGroups("income", income, [], "اضافه کاری")[0].category.id).toBe("salary");
    const own = { id: "custom-income", name: "درآمد هنری", icon: "i-tag", type: "income" as const };
    const history = Array.from({ length: 14 }, (_, index) => saved(own.id, `سفارش ${index}`));
    expect(transactionCategoryGroups("income", [...income, own], history, own.name)[0].details).toHaveLength(14);
    expect(transactionDetailChoices("income", "salary", [saved("salary", "اضافه كاری")])
      .find(row => row.label === "اضافه‌کاری")?.value).toBe("اضافه كاری");
  });
  it("covers all existing expense categories without inventing parent identifiers or invalid stored labels", () => {
    const categories = categoriesFor("expense");
    expect(expenseCategoryGroups(categories, [], "").map(group => group.category.id)).toEqual(categories.map(category => category.id));
    for (const [category, details] of Object.entries(EXPENSE_DETAIL_OPTIONS)) {
      expect(isValidCategory(category, "expense")).toBe(true);
      expect(new Set(details.map(option => option.value)).size).toBe(details.length);
      for (const detail of details) expect(detail.value.length).toBeLessThanOrEqual(30);
    }
  });
  it("finds details with Arabic letters, half spaces and multiword Persian queries", () => {
    const categories = categoriesFor("expense");
    expect(expenseCategoryGroups(categories, [], "دندان پزشكي")[0].category.id).toBe("health");
    expect(expenseCategoryGroups(categories, [], "خودرو روغن")[0].details.map(option => option.value)).toContain("روغن و سرویس خودرو");
    expect(expenseCategoryGroups(categories, [], "اقامت")[0].category.id).toBe("fun");
    expect(expenseCategoryGroups(categories, [], "بی‌نتیجه")).toEqual([]);
  });
  it("keeps every custom category and saved label, with no eight-item truncation or cross-category leakage", () => {
    const own = { id: "custom-id", name: "خدمات باغ", icon: "i-tag", type: "expense" as const };
    const labels = Array.from({ length: 15 }, (_, index) => saved(own.id, `کار ${index}`));
    const result = expenseCategoryGroups([...categoriesFor("expense"), own], [...labels, saved("health", "جزئیات درمان")], "خدمات باغ");
    expect(result).toHaveLength(1);
    expect(result[0].details).toHaveLength(15);
    expect(result[0].details.some(option => option.value === "جزئیات درمان")).toBe(false);
    expect(expenseCategoryGroups(categoriesFor("income"), [], "")).toEqual([]);
  });
  it("reuses the exact saved label name while deduplicating Persian spelling variants", () => {
    const choices = expenseDetailChoices("health", [saved("health", "دندان پزشكي")]);
    expect(choices.filter(option => option.label === "دندان‌پزشکی")).toEqual([{ value: "دندان پزشكي", label: "دندان‌پزشکی" }]);
  });
  it("English or empty display copy cannot change the persisted value or parent", () => {
    const option = EXPENSE_DETAIL_OPTIONS.health.find(row => row.value === "دندان‌پزشکی")!;
    const original = option.label;
    try {
      for (const label of ["Dental care", ""]) {
        option.label = label;
        const group = expenseCategoryGroups(categoriesFor("expense"), [], "دندان")[0];
        expect(group.category.id).toBe("health");
        expect(group.details.find(row => row.value === "دندان‌پزشکی")?.label).toBe(label);
      }
    } finally { option.label = original; }
  });
});
