import { expect, test } from 'vitest';
import { whole, quantity, packHint, stockDelta, suggestItem } from './receipt';
import type { ShoppingItem } from './shopping.types';

test('prefers unique normalized names and avoids ambiguous, unrelated and generic matches', () => {
  const find = (name:string, ...titles:string[]) => suggestItem(name, titles.map(title => ({title} as ShoppingItem)))?.title;
  expect(find('تخم‌مرغ ۱۵ عددی', 'تخم مرغ', 'شیر')).toBe('تخم مرغ');
  expect(find('شير كم‌چرب', 'شیر','شیر کم چرب')).toBe('شیر کم چرب');
  expect(find('شیر کم چرب ۱ لیتری', 'شیر','شیر کم چرب')).toBeUndefined();
  expect(find('شیرینی', 'شیر')).toBeUndefined();
  expect(find('بسته خرما', 'بسته')).toBeUndefined();
});

test('keeps monetary values in the printed unit and parses only valid groups', () => {
  expect(whole('۵۶۵٬۰۰۰')).toBe(565000);
  expect(whole('٢,١٨٢,٠٠٠')).toBe(2182000);
  expect(whole('۰')).toBe(0);
  for (const value of ['', '1e4', '1 2', '-52', '2.5', '۱,۲۱', '12345678901234']) {
    expect(whole(value)).toBeNaN();
  }
});

test('quantities allow positive hundredths without rounding', () => {
  expect(quantity('۱٫۲۵')).toBe('1.25');
  expect(quantity('٢')).toBe('2');
  for (const value of ['', '0', '۱.۲۳۴', '-2', '1,2', '2.']) expect(quantity(value)).toBe('');
});

test('suggests only explicit, unambiguous pack sizes matching the destination', () => {
  expect(packHint('تخم‌مرغ ۱۵ عددی', 'عدد')).toEqual({size:'15', unit:'عدد'});
  expect(packHint('تخم مرغ ٩تایی', 'عدد')).toEqual({size:'9', unit:'عدد'});
  expect(packHint('شیر ۱٫۵ لیتری', 'میلی‌لیتر')).toEqual({size:'1.5', unit:'لیتر'});
  expect(packHint('چای 500گرمی', 'کیلوگرم')).toEqual({size:'500', unit:'گرم'});
  expect(packHint('تخم مرغ ۹ عددی', 'شانه')).toBeUndefined();
  for (const title of ['تخم مرغ', 'تخم مرغ ۳۰', 'تخم مرغ ۶ یا ۹ عددی', 'نان ۵۰۰ گرمی', 'مدل ۲×۶ عددی', 'آب ۶ عددی ۱ لیتری']) {
    expect(packHint(title, 'عدد')).toBeUndefined();
  }
});

test('distinguishes undecided, direct and packaged values and converts without rounding', () => {
  expect(stockDelta('1', 'عدد')).toBeNull();
  expect(stockDelta('۱٫۲۵', 'کیلو', null)).toBe(1.25);
  for (const size of ['۶','۹','۱۲','۱۵','۲۰','۳۰','۲۴']) {
    expect(stockDelta('۲', 'عدد', {size, unit:'عدد'})).toBe(2 * Number(quantity(size)));
  }
  expect(stockDelta('3', 'کیلو', {size:'۵۰۰', unit:'گرم'})).toBe(1.5);
  expect(stockDelta('2', 'میلی لیتر', {size:'۱٫۵', unit:'لیتر'})).toBe(3000);
  expect(stockDelta('2', 'لیتر', {size:'۵', unit:'میلی‌لیتر'})).toBe(0.01);
  expect(stockDelta('1', 'لیتر', {size:'۵', unit:'میلی‌لیتر'})).toBeNull();
  expect(stockDelta('2', 'گرم', {size:'۵۰۰', unit:'لیتر'})).toBeNull();
  expect(stockDelta('2.5', 'عدد', {size:'۶', unit:'عدد'})).toBeNull();
  for (const size of ['-1', '', '0', '1.1', '99999999']) expect(stockDelta('2', 'عدد', {size, unit:'عدد'})).toBeNull();
});
