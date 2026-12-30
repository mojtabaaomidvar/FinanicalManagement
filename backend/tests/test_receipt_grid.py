"""Synthetic regression checks for photographed receipts; no customer images."""
from io import BytesIO
import importlib.util
import unittest
from unittest.mock import patch

from PIL import Image, ImageDraw

from app.services import receipt_grid, receipt_ocr


class GridDraftTests(unittest.TestCase):
    def fake_scan(self, *rows):
        # Each cell contains pairs of readings from grayscale and thresholded input.
        with patch.object(receipt_grid, 'bands', return_value=rows), patch.object(receipt_grid, 'text_lines', side_effect=lambda c, **kw: iter(c)), \
             patch.object(receipt_grid, 'numeric_views', side_effect=lambda c, **kw: (c, False)), \
             patch.object(receipt_grid, 'summary_lines', side_effect=iter):
            return receipt_ocr.grid_draft(object(), lambda crops: crops)

    def test_multiline_names_missing_currency_and_disagreement(self):
        result = self.fake_scan(
            ([('۷۰٬۰۰۰', '۹۰٬۰۰۰')], [('۳۵٬۰۰۰', '35,000')], [('۲', '2')],
             [('نان تست', 'نان تست'), ('بسته بزرگ', 'بسته بزرگ'), ('100000000001', '100000000001')], []),
            ([('۱۰۰٬۰۰۰', '۱۰۰٬۰۰۰')], [('۴۰٬۰۰۰', '40,000')], [('1', '2')], [('چای سبز', 'چای سبز')], []),
            ([], [], [], [('جمع کل قبل از تخفیف', 'جمع کل قبل از تخفیف')], [('170,000', '170,000')]),
            ([], [], [], [('هزینه خدمات', 'هزینه خدمات')], [('5,000', '5,000')]),
            ([], [], [], [('مبلغ پرداخت شده', 'مبلغ پرداخت شده')], [('175,000', '175,000')]),
        )
        self.assertEqual(result['rows'], [['نان تست بسته بزرگ', 2, 70000], ['چای سبز', None, 100000]])
        self.assertEqual((result['subtotal'], result['tax'], result['total']), (170000, 5000, 175000))
        self.assertIsNone(result['unit'])
        self.assertTrue(result['warnings'])

    def test_unrelated_grid_and_disputed_summary(self):
        item = ([('20,000', '20,000')], [], [('1', '1')], [('چای سبز', 'چای سبز')], [])
        self.assertIsNone(self.fake_scan(item, item))
        result = self.fake_scan(item, item, ([], [], [], [('مبلغ پرداخت شده', 'مبلغ پرداخت شده')], [('40,000', '90,000')]))
        self.assertIsNone(result['total'])
        self.assertIn('check summary', result['warnings'])

    def test_missing_amounts_require_a_unique_reconciled_reading(self):
        first = ([], [('60,000', '10,000')], [('1', '1')], [('چای سبز', 'چای سبز')], [])
        second = ([], [('20,000', '20,000')], [('2', '2')], [('نان تست', 'نان تست')], [])
        subtotal = ([], [], [], [('جمع خرید', 'جمع خرید')], [('50,000', '50,000')])
        paid = ([], [], [], [('مبلغ پرداخت شده', 'مبلغ پرداخت شده')], [('50,000', '50,000')])
        result = self.fake_scan(first, second, subtotal, paid)
        self.assertEqual([row[2] for row in result['rows']], [10000, 40000])
        self.assertIsNone(result['unit'])
        self.assertTrue(result['warnings'])
        for summary in ((paid,), (subtotal,), (subtotal, paid, paid),
                        (subtotal, (*paid[:4], [('55,000', '55,000')]))):
            result = self.fake_scan(first, second, *summary)
            self.assertEqual([row[1:] for row in result['rows']], [[None, None], [None, None]])

    def test_same_subtotal_with_different_quantities_stays_unresolved(self):
        item = ([], [('10,000', '20,000')], [('2', '1')], [('چای سبز', 'چای سبز')], [])
        result = self.fake_scan(item, item,
            ([], [], [], [('جمع خرید', 'جمع خرید')], [('40,000', '40,000')]),
            ([], [], [], [('قابل پرداخت', 'قابل پرداخت')], [('40,000', '40,000')]))
        self.assertEqual([row[1:] for row in result['rows']], [[None, None], [None, None]])

    def test_subtotal_does_not_override_a_conflicting_printed_price(self):
        item = ([('15,000', '15,000')], [('10,000', '10,000')], [('1', '1')], [('چای سبز', 'چای سبز')], [])
        result = self.fake_scan(item, item,
            ([], [], [], [('جمع خرید', 'جمع خرید')], [('20,000', '20,000')]),
            ([], [], [], [('قابل پرداخت', 'قابل پرداخت')], [('20,000', '20,000')]))
        self.assertEqual([row[1:] for row in result['rows']], [[None, None], [None, None]])

    def test_plain_receipt_keeps_original_reader(self):
        f = BytesIO()
        Image.new('L', (200,300), 255).save(f, format='PNG')
        lines = ['نام کالا', 'تعداد', 'قیمت کل', 'شیر', '1', '500', 'جمع خرید', '500', 'قابل پرداخت', 'ریال', '500']
        with patch.object(receipt_ocr, 'cells', return_value=([[0,1,2],[3,4,5],[6,7],[8,9,10]], [None]*11)), \
             patch.object(receipt_ocr, 'reader', return_value=lambda crops: lines), \
             patch.object(receipt_ocr, 'retry_labels'), \
             patch.object(receipt_ocr, 'grid_draft', side_effect=AssertionError('unexpected fallback')):
            result = receipt_ocr.scan(f.getvalue())
        self.assertEqual(result['rows'], [['شیر', 1, 500]])

    @unittest.skipUnless(importlib.util.find_spec('cv2'), 'receipt image dependencies are optional')
    def test_detects_slanted_ruled_table_in_a_photo(self):
        img = Image.new('L', (900, 1200), 88)
        draw = ImageDraw.Draw(img)
        draw.polygon([(100,150),(750,30),(790,1100),(75,1170)], fill=230)
        for x in (275,360,410):
            draw.line((x+12,390-(x-275)*.12,x,805+(x-275)*-.12), fill=28, width=3)
        for y in range(400, 1010, 65):
            draw.line((120,y,730,y-74), fill=28, width=3)
        bands = receipt_grid.bands(img)
        self.assertGreaterEqual(len(bands), 6)
        self.assertTrue(all(len(band) == 5 for band in bands))
