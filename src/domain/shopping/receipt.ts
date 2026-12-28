import { toEn } from '@/shared/lib/digits';

export type ReceiptUnit = 'تومان' | 'ریال';
export interface Scan {
  image_key: string;
  rows: [string, number | null, number | null][];
  unit: ReceiptUnit | null;
  discount: number | null;
  total: number | null;
  warnings: string[];
  stock: boolean;
  finance: boolean;
  accounts: boolean;
}
export interface MatchQuery { day: string; unit: ReceiptUnit; total: number }
export interface Match { id: string; day: string; time: string | null; account_id: string | null; linked: boolean }
export interface Purchase extends MatchQuery {
  image_key: string;
  mode: 'new' | 'link' | 'stock';
  transaction_id: string | null;
  account_id: string | null;
  category: string;
  seen_matches: string[];
  rows: {title: string; quantity: string; amount: number; inventory_id: string | null; inventory_unit: string | null; create_stock: boolean}[];
  discount: number;
  tax: number;
  confirmed: true;
}
export interface ReceiptService {
  scan(file: File): Promise<Scan>;
  matches(query: MatchQuery): Promise<Match[]>;
  confirm(input: Purchase): Promise<{replayed: boolean}>;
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
