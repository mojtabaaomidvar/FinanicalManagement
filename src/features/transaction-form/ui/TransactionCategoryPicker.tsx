import { useId, useState } from "react";
import type { Category } from "@/domain/category/category.catalog";
import type { Subcategory } from "@/domain/category/subcategory.types";
import { Icon, Modal } from "@/shared/ui";
import { transactionCategoryGroups, transactionDetailChoices } from "../model/expenseCategoryChoices";
import "./ExpenseCategoryPicker.css";

export function TransactionCategoryPicker({ type, categories, saved, categoryId, detail, disabled, onChange }: {
  type: "expense" | "income";
  categories: Category[]; saved: Subcategory[]; categoryId: string; detail: string; disabled: boolean;
  onChange: (categoryId: string, detail: string) => void;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const groupId = useId();
  const selected = categories.find(category => category.id === categoryId);
  const detailLabel = transactionDetailChoices(type, categoryId, saved).find(option => option.value === detail)?.label ?? detail;
  const groups = transactionCategoryGroups(type, categories, saved, query);
  function choose(id: string, value: string) { onChange(id, value); setOpen(false); }
  return <>
    <button type="button" className="expense-category-trigger" aria-label="دسته‌بندی تراکنش" aria-haspopup="dialog"
      aria-expanded={open} disabled={disabled} onClick={() => { setQuery(""); setExpanded(new Set()); setOpen(true); }}>
      <Icon name={selected?.icon ?? "i-grid4"} size={20} />
      <span>{selected ? <>{selected.name}{detail ? <small>{detailLabel}</small> : null}</> : type === "expense" ? "انتخاب دسته یا جزئیات هزینه…" : "انتخاب دسته یا جزئیات درآمد…"}</span>
      <Icon name="i-arrow-l" size={18} />
    </button>
    <Modal open={open && !disabled} onClose={() => setOpen(false)} title={type === "expense" ? "دسته‌بندی هزینه" : "دسته‌بندی درآمد"} sheetClassName="expense-category-sheet">
      <div className="expense-category-search">
        <input type="search" className="text-input" aria-label={type === "expense" ? "جست‌وجوی دسته و جزئیات هزینه" : "جست‌وجوی دسته و جزئیات درآمد"} value={query}
          placeholder={type === "expense" ? "مثلاً موسیقی، باشگاه، سفر یا قسط" : "مثلاً حقوق، پاداش، پروژه یا اجاره"} onChange={event => setQuery(event.target.value)} />
        <p>برای انتخاب دسته روی نام آن بزنید؛ زیر‌دسته‌ها با فلش باز می‌شوند. برچسب‌های خودتان هم در فهرست هستند.</p>
      </div>
      <div className="expense-category-list">
        {groups.map(({ category, details }, index) => {
          const revealed = Boolean(query.trim()) || expanded.has(category.id);
          const detailsId = `${groupId}-${index}`;
          return <section key={category.id} className="expense-category-group" data-category-id={category.id} data-expense-category={type === "expense" ? category.id : undefined} aria-label={category.name}>
          <div className="expense-category-heading">
          <button type="button" className="expense-category-parent" aria-pressed={categoryId === category.id && !detail}
            onClick={() => choose(category.id, "")}>
            <Icon name={category.icon} size={20} /><b>{category.name}</b>
          </button>
          {details.length ? <button type="button" className="expense-category-toggle" aria-expanded={revealed} aria-controls={detailsId}
            aria-label={/* @copy-text transaction.category_detail_toggle */ `زیر‌دسته‌های ${category.name}`}
            onClick={() => setExpanded(previous => { const next = new Set(previous); if (next.has(category.id)) next.delete(category.id); else next.add(category.id); return next; })}>
            <Icon name="i-arrow-l" size={18} />
          </button> : null}
          </div>
          <div id={detailsId} className="expense-category-details" hidden={!revealed}>{details.map(option => <button type="button" key={option.value}
            aria-pressed={categoryId === category.id && detail === option.value} onClick={() => choose(category.id, option.value)}>{option.label}</button>)}</div>
        </section>; })}
        {!groups.length ? <p className="expense-category-empty" role="status">موردی پیدا نشد. نام دیگری را جست‌وجو کنید؛ برای دستهٔ دلخواه می‌توانید از «دسته جدید» در فرم استفاده کنید.</p> : null}
      </div>
    </Modal>
  </>;
}
