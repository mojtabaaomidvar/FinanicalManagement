import { toEn } from '@/shared/lib/digits';
import type { ShoppingItem } from './shopping.types';

export type ReceiptUnit = 'تومان' | 'ریال';
export interface Scan {
  image_key: string;
  rows: [string, number | null, number | null][];
  unit: ReceiptUnit | null;
  discount: number | null;
  tax?: number | null;
  total: number | null;
  warnings: string[];
  shopping: boolean;
  stock: boolean;
  finance: boolean;
  accounts: boolean;
}
export interface MatchQuery { day: string; unit: ReceiptUnit; total: number }
export interface Match { id: string; day: string; time: string | null; account_id: string | null; linked: boolean }
export interface Pack { size: string; unit: string | null }
export interface ListMatch { id: string; title: string; unit: string | null; qty: number; checked: boolean; bought: string }
export interface Purchase extends MatchQuery {
  list_id: string | null;
  image_key: string;
  mode: 'new' | 'link' | 'stock';
  transaction_id: string | null;
  account_id: string | null;
  category: string;
  seen_matches: string[];
  rows: {title: string; quantity: string; amount: number; inventory_id: string | null; inventory_unit: string | null; create_stock: boolean; pack?: Pack | null; match?: ListMatch}[];
  discount: number;
  tax: number;
  confirmed: true;
}

function words(title: string) {
  return toEn(title).replace(/ي|ى/g,'ی').replace(/ك/g,'ک').replace(/[\u064b-\u065fـ]/g,'')
    .toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean);
}

export function suggestItem(title: string, items: ShoppingItem[]) {
  const tokens = words(title);
  const name = tokens.join('');
  if (!name) return;
  const exact = items.filter(i => words(i.title).join('') === name);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const similar = items.filter(i => {
    const parts = words(i.title);
    return parts.join('').length >= 3 && parts.every(p => tokens.includes(p)) &&
      parts.some(p => !/^\d+$/.test(p) && !['عدد','بسته','گرم','لیتر','کیلو'].includes(p));
  });
  return similar.length === 1 ? similar[0] : undefined;
}
export type ReceiptEntry = 'shopping' | 'transactions';
export interface ReceiptService {
  scan(file: File, entry: ReceiptEntry): Promise<Scan>;
  matches(query: MatchQuery, entry: ReceiptEntry): Promise<Match[]>;
  confirm(input: Purchase, entry: ReceiptEntry): Promise<{replayed: boolean}>;
}

// Keep whole units until the API converts rials to base currency exactly.
export function whole(value: string): number {
  const digits = toEn(value.trim());
  if (!/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)$/.test(digits)) return NaN;
  const amount = Number(digits.replace(/[,٬]/g, ''));
  return amount <= 9_999_999_999_999 ? amount : NaN;
}

export function quantity(value: string) {
  const digits = toEn(value.trim()).replace('٫', '.');
  return /^\d{1,8}(?:\.\d{1,2})?$/.test(digits) && Number(digits) > 0 ? digits : '';
}

export function packUnits(unit: string | null) {
  const key = unit?.toLowerCase().replace(/[\s\u200c]/g, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک');
  switch (key) {
    case 'گرم': case 'g': return { units: ['گرم', 'کیلو'], scale: 1 };
    case 'کیلو': case 'کیلوگرم': case 'kg': return { units: ['گرم', 'کیلو'], scale: 1000 };
    case 'میلیلیتر': case 'سیسی': case 'ml': return { units: ['میلی‌لیتر', 'لیتر'], scale: 1 };
    case 'لیتر': case 'l': return { units: ['میلی‌لیتر', 'لیتر'], scale: 1000 };
    default: return { units: [unit], scale: 1 };
  }
}

// Offer one explicit measurement, never an unlabelled number or an ambiguous multi-pack.
export function packHint(title: string, target: string | null): Pack | undefined {
  const text = toEn(title).replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\u200c/g, ' ');
  const matches = [...text.matchAll(/(?:^|[\s(])([0-9]+(?:[.٫][0-9]+)?)\s*(عددی?|تایی|تا|کیلو\s*گرمی?|کیلویی|کیلو|گرمی?|میلی\s*لیتری?|لیتری?|بطری|پاکت)(?=$|[\s)،,])/g)];
  if (matches.length !== 1 || /[0-9]\s*(?:[×x*\/–-]|یا|تا)\s*[0-9]/i.test(text)) return;
  const [, raw, label] = matches[0];
  const size = quantity(raw);
  const { units } = packUnits(target);
  let unit: string | null;
  if (label.startsWith('کیلو')) unit = 'کیلو';
  else if (label.startsWith('گرم')) unit = 'گرم';
  else if (label.startsWith('میلی')) unit = 'میلی‌لیتر';
  else if (label.startsWith('لیتر')) unit = 'لیتر';
  else if (label === 'بطری' || label === 'پاکت') unit = label;
  else if (target && ['عدد','دانه','تا','بطری','پاکت','قوطی','شیشه','رول'].includes(target)) unit = target;
  else return;
  if (!size || !units.includes(unit) || (units.length === 1 && !Number.isInteger(Number(size)))) return;
  return {size, unit};
}

// Undefined means undecided. Null is an explicit choice to use the printed quantity.
// Work in hundredths, matching the inventory column. Never round away a small package.
export function stockDelta(qty: string, target: string | null, pack?: Pack | null): number | null {
  const count = Number(quantity(qty));
  if (!count || pack === undefined) return null;
  if (pack === null) return count;
  const size = Number(quantity(pack.size));
  const { units, scale } = packUnits(target);
  if (!size || !Number.isInteger(count) || !units.includes(pack.unit) ||
      (units.length === 1 && !Number.isInteger(size))) return null;
  const cents = count * Math.round(size * 100) * packUnits(pack.unit).scale / scale;
  return Number.isSafeInteger(cents) && cents <= 9_999_999_900 ? cents / 100 : null;
}
