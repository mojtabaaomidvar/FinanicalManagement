import type { Task } from "@/domain/task/task.types";
import type { InventoryItem, ShoppingList } from "@/domain/shopping/shopping.types";

export interface AssistantSuggestion {
  id: string;
  label: string;
  prompt: string;
}

interface SuggestionDefinition extends AssistantSuggestion {
  features: readonly string[];
}

export interface SuggestionSnapshot {
  route: string;
  memberId: string;
  familyId: string;
  offline: boolean;
  loading: boolean;
  incomplete: boolean;
  disabledFeatures: readonly string[];
  tasks: readonly Pick<Task, "completed">[];
  shoppingLists: readonly Pick<ShoppingList, "items">[];
  inventory: readonly Pick<InventoryItem, "quantity">[];
}

// Copy-editable request starters. Wording is never used as a key, permission or
// command. No household names, balances or other record content enter the draft.
const SUGGESTIONS = {
  tasks: { id: "tasks", features: ["tasks"], label: "مرور کارهای خانه",
    prompt: /* @copy-text assistant.suggestions.tasks */ "کارهای انجام‌نشدهٔ خانه را از اطلاعات مجاز بررسی کن؛ موعد یا مسئول نامشخص را حدس نزن." },
  taskStart: { id: "task-start", features: ["tasks"], label: "برنامه برای یک کار خانه",
    prompt: /* @copy-text assistant.suggestions.task-start */ "می‌خواهم برای یک کار خانه برنامه بریزم؛ اول عنوان کار و موعد موردنظرم را از من بپرس." },
  shopping: { id: "shopping", features: ["shopping"], label: "مرور خریدهای باقی‌مانده",
    prompt: /* @copy-text assistant.suggestions.shopping */ "لیست‌های خرید باز و اقلام باقی‌مانده را بررسی کن؛ مورد تکراری یا اطلاعات نامعلوم را مشخص کن." },
  shoppingStart: { id: "shopping-start", features: ["shopping"], label: "آماده‌کردن لیست خرید",
    prompt: /* @copy-text assistant.suggestions.shopping-start */ "می‌خواهم لیست خرید آماده کنم؛ اول بپرس چه چیزهایی لازم دارم. هنوز چیزی ثبت نکن." },
  stock: { id: "stock", features: ["inventory"], label: "بررسی موجودی انبار",
    prompt: /* @copy-text assistant.suggestions.stock */ "موجودی ثبت‌شدهٔ انبار را بررسی کن؛ اقلام با موجودی صفر را از موجودی ثبت‌نشده یا نامعلوم جدا کن." },
  meals: { id: "meals", features: ["meals", "inventory"], label: "با مواد خانه چه بپزیم؟",
    prompt: /* @copy-text assistant.suggestions.meals */ "بر اساس غذاها و مواد ثبت‌شدهٔ خانه چه گزینه‌هایی برای غذا داریم؟ کمبود، واحد ناسازگار و اطلاعات نامعلوم را مشخص کن." },
  finance: { id: "finance", features: ["transactions", "accounts"], label: "مرور هزینه‌های ثبت‌شدهٔ من",
    prompt: /* @copy-text assistant.suggestions.finance */ "از اطلاعات مالی مجاز خودم، هزینه‌های ثبت‌شده را گزارش کن؛ بازه و پوشش اطلاعات را بگو و هیچ تراکنشی ثبت یا تغییر نده." },
  bills: { id: "bills", features: ["bills"], label: "بررسی قبض‌های پرداخت‌نشده",
    prompt: /* @copy-text assistant.suggestions.bills */ "قبض‌های پرداخت‌نشدهٔ ثبت‌شده را بررسی کن و موعدهای معلوم و نامعلوم را جدا نشان بده؛ پرداختی انجام نده." },
  calendar: { id: "calendar", features: ["calendar"], label: "مرور برنامه‌های تقویم",
    prompt: /* @copy-text assistant.suggestions.calendar */ "رویدادهای پیش روی تقویم خانه را از اطلاعات مجاز مرور کن؛ بازهٔ بررسی و اطلاعات نامعلوم را بگو." },
  equipment: { id: "equipment", features: ["equipment"], label: "بررسی سرویس وسایل خانه",
    prompt: /* @copy-text assistant.suggestions.equipment */ "وسایل خانه و موعدهای سرویس ثبت‌شده را بررسی کن؛ موعد یا هزینهٔ ثبت‌نشده را حدس نزن." },
  vehicles: { id: "vehicles", features: ["vehicles"], label: "مرور نگهداری خودرو",
    prompt: /* @copy-text assistant.suggestions.vehicles */ "اطلاعات مجاز نگهداری خودرو و موعدهای سرویس ثبت‌شده را مرور کن؛ تاریخ و کارکرد نامعلوم را مشخص کن." },
  goals: { id: "goals", features: ["goals"], label: "مرور هدف‌های شخصی من",
    prompt: /* @copy-text assistant.suggestions.goals */ "هدف‌های شخصی خودم و پیشرفت ثبت‌شدهٔ آن‌ها را مرور کن؛ فقط اطلاعات مجاز من را به کار ببر." },
  activities: { id: "activities", features: ["activities"], label: "مرور برنامه‌های خانوادگی",
    prompt: /* @copy-text assistant.suggestions.activities */ "برنامه‌های خانوادگی پیش رو را از اطلاعات ثبت‌شده مرور کن و وضعیت و موعد نامعلوم را مشخص کن." },
  children: { id: "children", features: ["children"], label: "مرور اطلاعات ثبت‌شدهٔ فرزندان",
    prompt: /* @copy-text assistant.suggestions.children */ "اطلاعات مجاز ثبت‌شدهٔ فرزندان و برنامه‌هایشان را مرور کن؛ اطلاعات ناقص را مشخص کن و توصیهٔ پزشکی نده." },
  pets: { id: "pets", features: ["pets"], label: "مرور مراقبت حیوانات خانگی",
    prompt: /* @copy-text assistant.suggestions.pets */ "اطلاعات و موعدهای مراقبت ثبت‌شدهٔ حیوانات خانگی را مرور کن؛ اطلاعات ناقص را مشخص کن و تشخیص پزشکی نده." },
  documents: { id: "documents", features: ["documents"], label: "مرور موعد اسناد خانه",
    prompt: /* @copy-text assistant.suggestions.documents */ "فقط اطلاعات نمایشی مجاز و موعدهای ثبت‌شدهٔ اسناد خانه را مرور کن؛ محتوای فایل‌ها را بررسی نکن." },
  market: { id: "market", features: ["market"], label: "مرور قیمت‌های ثبت‌شدهٔ بازار",
    prompt: /* @copy-text assistant.suggestions.market */ "قیمت‌های موجود در اطلاعات ثبت‌شدهٔ بازار را مرور کن؛ زمان اطلاعات را بگو و قیمت تازه یا توصیهٔ سرمایه‌گذاری نساز." },
} satisfies Record<string, SuggestionDefinition>;

type SuggestionKey = keyof typeof SUGGESTIONS;
const ROUTE_SUGGESTION: Record<string, SuggestionKey | undefined> = {
  tasks: "tasks", shopping: "shopping", inventory: "stock", meals: "meals",
  dashboard: "finance", transactions: "finance", accounts: "finance", budgets: "finance", reports: "finance", sms: "finance",
  bills: "bills", calendar: "calendar", equipment: "equipment", vehicles: "vehicles", goals: "goals",
  activities: "activities", children: "children", pets: "pets", documents: "documents", market: "market",
};

/** Only ranks starters using the current authorized snapshot. Empty/partial/offline
 * data is never proof that a record, obligation or stock item does not exist. */
export function assistantSuggestions(snapshot: SuggestionSnapshot): AssistantSuggestion[] {
  if (!snapshot.memberId || !snapshot.familyId) return [];
  const reliable = !snapshot.offline && !snapshot.loading && !snapshot.incomplete;
  const tasks: SuggestionKey = reliable && snapshot.tasks.some(task => !task.completed) ? "tasks" : "taskStart";
  const shopping: SuggestionKey = reliable && snapshot.shoppingLists.some(list => list.items.length > 0) ? "shopping" : "shoppingStart";
  const priority = ROUTE_SUGGESTION[snapshot.route];
  const keys: SuggestionKey[] = [];
  if (priority) keys.push(priority === "tasks" ? tasks : priority === "shopping" ? shopping : priority);
  if (reliable && snapshot.inventory.some(item => item.quantity === 0)) keys.push("stock");
  keys.push(tasks, shopping, "meals", "stock");
  return [...new Set(keys)].map(key => SUGGESTIONS[key])
    .filter(item => item.features.every(feature => !snapshot.disabledFeatures.includes(feature)))
    .slice(0, 3).map(({ id, label, prompt }) => ({ id, label, prompt }));
}
