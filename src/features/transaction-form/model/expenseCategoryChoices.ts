import type { Category } from "@/domain/category/category.catalog";
import type { Subcategory } from "@/domain/category/subcategory.types";

// Values are persisted as existing subcategory names; labels are editable UI copy.
export const EXPENSE_DETAIL_OPTIONS: Record<string, { value: string; label: string }[]> = {
  food: [
    { value: "خرید سوپرمارکت", label: "خرید سوپرمارکت" },
    { value: "نان", label: "نان" },
    { value: "میوه و سبزی", label: "میوه و سبزی" },
    { value: "گوشت و مرغ و ماهی", label: "گوشت و مرغ و ماهی" },
    { value: "لبنیات و تخم‌مرغ", label: "لبنیات و تخم‌مرغ" },
    { value: "برنج و حبوبات", label: "برنج و حبوبات" },
    { value: "رستوران و غذای آماده", label: "رستوران و غذای آماده" },
    { value: "کافه و نوشیدنی", label: "کافه و نوشیدنی" },
  ],
  home: [
    { value: "اجارهٔ خانه", label: "اجارهٔ خانه" },
    { value: "شارژ ساختمان", label: "شارژ ساختمان" },
    { value: "تعمیر خانه", label: "تعمیر خانه" },
    { value: "لوله‌کشی و برق‌کاری", label: "لوله‌کشی و برق‌کاری" },
    { value: "نظافت خانه", label: "نظافت خانه" },
    { value: "وسایل و مبلمان", label: "وسایل و مبلمان" },
    { value: "تعمیر لوازم خانگی", label: "تعمیر لوازم خانگی" },
    { value: "اسباب‌کشی", label: "اسباب‌کشی" },
  ],
  bills: [
    { value: "برق", label: "برق" }, { value: "آب", label: "آب" },
    { value: "گاز", label: "گاز" }, { value: "تلفن ثابت", label: "تلفن ثابت" },
    { value: "عوارض و خدمات شهری", label: "عوارض و خدمات شهری" },
  ],
  transport: [
    { value: "بنزین و سوخت", label: "بنزین و سوخت" },
    { value: "تاکسی و تاکسی اینترنتی", label: "تاکسی و تاکسی اینترنتی" },
    { value: "اتوبوس و مترو", label: "اتوبوس و مترو" },
    { value: "تعمیر خودرو", label: "تعمیر خودرو" },
    { value: "روغن و سرویس خودرو", label: "روغن و سرویس خودرو" },
    { value: "لاستیک و قطعات", label: "لاستیک و قطعات" },
    { value: "پارکینگ و عوارض جاده", label: "پارکینگ و عوارض جاده" },
    { value: "بلیط قطار و هواپیما", label: "بلیط قطار و هواپیما" },
    { value: "پیک و ارسال مرسوله", label: "پیک و ارسال مرسوله" },
  ],
  health: [
    { value: "ویزیت پزشک", label: "ویزیت پزشک" },
    { value: "دارو", label: "دارو" },
    { value: "دندان‌پزشکی", label: "دندان‌پزشکی" },
    { value: "آزمایش و تصویربرداری", label: "آزمایش و تصویربرداری" },
    { value: "بیمارستان و جراحی", label: "بیمارستان و جراحی" },
    { value: "فیزیوتراپی", label: "فیزیوتراپی" },
    { value: "روان‌شناسی و مشاوره", label: "روان‌شناسی و مشاوره" },
    { value: "عینک و لنز", label: "عینک و لنز" },
    { value: "تجهیزات پزشکی", label: "تجهیزات پزشکی" },
  ],
  clothing: [
    { value: "لباس", label: "لباس" }, { value: "کفش", label: "کفش" },
    { value: "کیف و اکسسوری", label: "کیف و اکسسوری" },
    { value: "خیاطی و تعمیر لباس", label: "خیاطی و تعمیر لباس" },
    { value: "خشک‌شویی", label: "خشک‌شویی" },
  ],
  edu: [
    { value: "شهریهٔ مدرسه", label: "شهریهٔ مدرسه" },
    { value: "شهریهٔ دانشگاه", label: "شهریهٔ دانشگاه" },
    { value: "کلاس و دورهٔ آموزشی", label: "کلاس و دورهٔ آموزشی" },
    { value: "زبان خارجی", label: "زبان خارجی" },
    { value: "کلاس موسیقی", label: "کلاس موسیقی" },
    { value: "کتاب و لوازم‌التحریر", label: "کتاب و لوازم‌التحریر" },
    { value: "آزمون و ثبت‌نام", label: "آزمون و ثبت‌نام" },
  ],
  fun: [
    { value: "سفر و گردش", label: "سفر و گردش" },
    { value: "هتل و اقامت", label: "هتل و اقامت" },
    { value: "سینما و تئاتر", label: "سینما و تئاتر" },
    { value: "کنسرت و رویداد", label: "کنسرت و رویداد" },
    { value: "بازی و سرگرمی", label: "بازی و سرگرمی" },
    { value: "اشتراک فیلم و موسیقی", label: "اشتراک فیلم و موسیقی" },
    { value: "خرید ساز موسیقی", label: "خرید ساز موسیقی" },
    { value: "تعمیر ساز موسیقی", label: "تعمیر ساز موسیقی" },
  ],
  shopping: [
    { value: "موبایل و لوازم جانبی", label: "موبایل و لوازم جانبی" },
    { value: "رایانه و لوازم دیجیتال", label: "رایانه و لوازم دیجیتال" },
    { value: "کالاهای شخصی", label: "کالاهای شخصی" },
    { value: "ابزار و لوازم مصرفی", label: "ابزار و لوازم مصرفی" },
    { value: "وسایل آشپزخانه", label: "وسایل آشپزخانه" },
  ],
  comm: [
    { value: "اینترنت خانه", label: "اینترنت خانه" },
    { value: "بستهٔ اینترنت همراه", label: "بستهٔ اینترنت همراه" },
    { value: "شارژ و قبض موبایل", label: "شارژ و قبض موبایل" },
    { value: "اشتراک نرم‌افزار", label: "اشتراک نرم‌افزار" },
    { value: "خدمات پستی", label: "خدمات پستی" },
  ],
  finance: [
    { value: "قسط وام", label: "قسط وام" },
    { value: "سود و کارمزد وام", label: "سود و کارمزد وام" },
    { value: "کارمزد بانکی", label: "کارمزد بانکی" },
    { value: "مالیات", label: "مالیات" },
    { value: "جریمه", label: "جریمه" },
    { value: "خدمات حقوقی و اداری", label: "خدمات حقوقی و اداری" },
  ],
  insurance: [
    { value: "بیمهٔ شخص ثالث", label: "بیمهٔ شخص ثالث" },
    { value: "بیمهٔ بدنه", label: "بیمهٔ بدنه" },
    { value: "بیمهٔ درمان و تکمیلی", label: "بیمهٔ درمان و تکمیلی" },
    { value: "بیمهٔ عمر", label: "بیمهٔ عمر" },
    { value: "بیمهٔ خانه و آتش‌سوزی", label: "بیمهٔ خانه و آتش‌سوزی" },
    { value: "بیمهٔ تأمین اجتماعی", label: "بیمهٔ تأمین اجتماعی" },
  ],
  gifte: [
    { value: "هدیه", label: "هدیه" }, { value: "تولد و جشن", label: "تولد و جشن" },
    { value: "عروسی و مهمانی", label: "عروسی و مهمانی" },
    { value: "کمک خیریه", label: "کمک خیریه" },
    { value: "نذر و کمک مذهبی", label: "نذر و کمک مذهبی" },
  ],
  family: [
    { value: "مهدکودک و نگهداری کودک", label: "مهدکودک و نگهداری کودک" },
    { value: "پوشک و شیرخشک", label: "پوشک و شیرخشک" },
    { value: "لوازم نوزاد", label: "لوازم نوزاد" },
    { value: "اسباب‌بازی", label: "اسباب‌بازی" },
    { value: "مراقبت از سالمند", label: "مراقبت از سالمند" },
    { value: "کمک به خانواده", label: "کمک به خانواده" },
  ],
  beauty: [
    { value: "آرایشگاه", label: "آرایشگاه" },
    { value: "لوازم بهداشت شخصی", label: "لوازم بهداشت شخصی" },
    { value: "لوازم آرایشی", label: "لوازم آرایشی" },
    { value: "مراقبت پوست و مو", label: "مراقبت پوست و مو" },
    { value: "شوینده و مواد بهداشتی", label: "شوینده و مواد بهداشتی" },
  ],
  sport: [
    { value: "باشگاه و کلاس ورزشی", label: "باشگاه و کلاس ورزشی" },
    { value: "استخر", label: "استخر" },
    { value: "لوازم ورزشی", label: "لوازم ورزشی" },
    { value: "اجارهٔ زمین و سالن", label: "اجارهٔ زمین و سالن" },
  ],
  pet: [
    { value: "غذای حیوان خانگی", label: "غذای حیوان خانگی" },
    { value: "دامپزشکی و واکسن", label: "دامپزشکی و واکسن" },
    { value: "داروی حیوان خانگی", label: "داروی حیوان خانگی" },
    { value: "لوازم و بهداشت حیوان", label: "لوازم و بهداشت حیوان" },
    { value: "نگهداری حیوان خانگی", label: "نگهداری حیوان خانگی" },
  ],
};

// These remain ordinary saved subcategory names, bound to the existing income
// parent IDs. Display wording is editable independently from persisted values.
export const INCOME_DETAIL_OPTIONS: Record<string, { value: string; label: string }[]> = {
  salary: [
    { value: "حقوق پایه", label: "حقوق پایه" },
    { value: "اضافه‌کاری", label: "اضافه‌کاری" },
    { value: "پاداش", label: "پاداش" },
    { value: "عیدی", label: "عیدی" },
    { value: "حق مأموریت", label: "حق مأموریت" },
    { value: "مستمری و بازنشستگی", label: "مستمری و بازنشستگی" },
  ],
  business: [
    { value: "درآمد پروژه", label: "درآمد پروژه" },
    { value: "ارائهٔ خدمات", label: "ارائهٔ خدمات" },
    { value: "فروش محصول", label: "فروش محصول" },
    { value: "پورسانت", label: "پورسانت" },
    { value: "تدریس و آموزش", label: "تدریس و آموزش" },
  ],
  "rent-home": [
    { value: "اجارهٔ ماهانهٔ مسکن", label: "اجارهٔ ماهانهٔ مسکن" },
    { value: "اجارهٔ کوتاه‌مدت مسکن", label: "اجارهٔ کوتاه‌مدت مسکن" },
  ],
  "rent-shop": [
    { value: "اجارهٔ ماهانهٔ مغازه", label: "اجارهٔ ماهانهٔ مغازه" },
    { value: "اجارهٔ دفتر کار", label: "اجارهٔ دفتر کار" },
  ],
  ride: [
    { value: "کرایهٔ سفر", label: "کرایهٔ سفر" },
    { value: "پاداش سفر", label: "پاداش سفر" },
    { value: "انعام", label: "انعام" },
  ],
  invest: [
    { value: "سود سپرده", label: "سود سپرده" },
    { value: "سود سهام", label: "سود سهام" },
    { value: "سود صندوق سرمایه‌گذاری", label: "سود صندوق سرمایه‌گذاری" },
    { value: "سود فروش سرمایه‌گذاری", label: "سود فروش سرمایه‌گذاری" },
  ],
  sale: [
    { value: "فروش ملک", label: "فروش ملک" },
    { value: "فروش خودرو", label: "فروش خودرو" },
    { value: "فروش وسایل شخصی", label: "فروش وسایل شخصی" },
    { value: "فروش طلا و سکه", label: "فروش طلا و سکه" },
  ],
  gift: [
    { value: "هدیهٔ نقدی", label: "هدیهٔ نقدی" },
    { value: "هدیهٔ تولد", label: "هدیهٔ تولد" },
    { value: "هدیهٔ عروسی", label: "هدیهٔ عروسی" },
    { value: "کمک خانواده", label: "کمک خانواده" },
  ],
};

export function categorySearchKey(text: string): string {
  return text.normalize("NFKC").replace(/[يى]/g, "ی").replace(/ك/g, "ک")
    .replace(/[أإآ]/g, "ا").replace(/[\p{M}\p{Cf}ـ\s]/gu, "").toLocaleLowerCase("fa");
}

export function expenseDetailChoices(categoryId: string, saved: Subcategory[]) {
  return transactionDetailChoices("expense", categoryId, saved);
}

export function transactionDetailChoices(type: "expense" | "income", categoryId: string, saved: Subcategory[]) {
  const unique = new Map<string, { value: string; label: string }>();
  const options = type === "expense" ? EXPENSE_DETAIL_OPTIONS : INCOME_DETAIL_OPTIONS;
  for (const option of options[categoryId] ?? []) unique.set(categorySearchKey(option.value), option);
  for (const item of saved.filter(row => row.category === categoryId)) {
    const key = categorySearchKey(item.name), preset = unique.get(key);
    unique.set(key, { value: item.name, label: preset?.label ?? item.name });
  }
  return [...unique.values()];
}

export function expenseCategoryGroups(categories: Category[], saved: Subcategory[], query: string) {
  return transactionCategoryGroups("expense", categories, saved, query);
}

export function transactionCategoryGroups(type: "expense" | "income", categories: Category[], saved: Subcategory[], query: string) {
  const words = query.trim().split(/\s+/).filter(Boolean).map(categorySearchKey);
  const matches = (text: string) => words.every(word => categorySearchKey(text).includes(word));
  return categories.filter(category => category.type === type).flatMap(category => {
    const all = transactionDetailChoices(type, category.id, saved);
    const details = matches(category.name) ? all : all.filter(option => matches(category.name + " " + option.label + " " + option.value));
    return !words.length || matches(category.name) || details.length ? [{ category, details }] : [];
  });
}
