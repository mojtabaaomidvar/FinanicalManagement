import { expect, test } from 'vitest';
import { whole, quantity } from './receipt';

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
