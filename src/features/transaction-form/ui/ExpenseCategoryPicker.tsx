import { useState } from "react";
import type { Category } from "@/domain/category/category.catalog";
import type { Subcategory } from "@/domain/category/subcategory.types";
import { Icon, Modal } from "@/shared/ui";
import { expenseCategoryGroups, expenseDetailChoices } from "../model/expenseCategoryChoices";
import "./ExpenseCategoryPicker.css";

export function ExpenseCategoryPicker({ categories, saved, categoryId, detail, disabled, onChange }: {
  categories: Category[]; saved: Subcategory[]; categoryId: string; detail: string; disabled: boolean;
  onChange: (categoryId: string, detail: string) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const selected = categories.find(category => category.id === categoryId);
  const detailLabel = expenseDetailChoices(categoryId, saved).find(option => option.value === detail)?.label ?? detail;
  const groups = expenseCategoryGroups(categories, saved, query);
  function choose(id: string, value: string) { onChange(id, value); setOpen(false); }
  return <>
    <button type="button" className="expense-category-trigger" aria-label="دسته‌بندی تراکنش" aria-haspopup="dialog"
      aria-expanded={open} disabled={disabled} onClick={() => { setQuery(""); setOpen(true); }}>
      <Icon name={selected?.icon ?? "i-grid4"} size={20} />
      <span>{selected ? <>{selected.name}{detail ? <small>{detailLabel}</small> : null}</> : "انتخاب دسته یا جزئیات هزینه…"}</span>
      <Icon name="i-arrow-l" size={18} />
    </button>
    <Modal open={open && !disabled} onClose={() => setOpen(false)} title="دسته‌بندی هزینه" sheetClassName="expense-category-sheet">
      <div className="expense-category-search">
        <input type="search" className="text-input" aria-label="جست‌وجوی دسته و جزئیات هزینه" autoFocus value={query}
          placeholder="مثلاً دندان، اجاره، سفر یا قسط" onChange={event => setQuery(event.target.value)} />
        <p>دستهٔ کلی یا جزئیات هزینه را انتخاب کنید. برچسب‌های خودتان هم در این فهرست هستند.</p>
      </div>
      <div className="expense-category-list">
        {groups.map(({ category, details }) => <section key={category.id} className="expense-category-group" data-expense-category={category.id} aria-label={category.name}>
          <button type="button" className="expense-category-parent" aria-pressed={categoryId === category.id && !detail}
            onClick={() => choose(category.id, "")}>
            <Icon name={category.icon} size={20} /><b>{category.name}</b><Icon name="i-arrow-l" size={18} />
          </button>
          <div className="expense-category-details">{details.map(option => <button type="button" key={option.value}
            aria-pressed={categoryId === category.id && detail === option.value} onClick={() => choose(category.id, option.value)}>{option.label}</button>)}</div>
        </section>)}
        {!groups.length ? <p className="expense-category-empty" role="status">موردی پیدا نشد. نام دیگری را جست‌وجو کنید؛ برای دستهٔ دلخواه می‌توانید از «دسته جدید» در فرم استفاده کنید.</p> : null}
      </div>
    </Modal>
  </>;
}
