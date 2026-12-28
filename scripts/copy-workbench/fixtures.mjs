import { randomUUID } from 'node:crypto';
import { walletEndpointFixture, walletHasCorrections, walletBalanceFixture, walletCents, walletLedger, walletText } from './wallet-fixtures.mjs';
import { savingsEndpointFixture, savingsTransactionFixture } from './savings-fixtures.mjs';
import { parseSms } from './sms-fixture-parser.mjs';
import { resourceFixture } from './resource-fixtures.mjs';

function mealIngredientChecks(data, ingredients) {
  const key = value => String(value).normalize('NFKC').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک')
    .replace(/[آأإٱ]/g, 'ا').replace(/[\p{M}\p{Cf}ـ]/gu, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  const grouped = new Map();
  for (const row of ingredients) if (!grouped.has(row.title.trim())) grouped.set(row.title.trim(), row);
  return [...grouped.values()].map((row, index) => {
    const catalogId = row.catalog_id ?? null;
    const matching = catalogId ? data.inventory.filter(stock => (stock.catalog_id ?? 'preset:' + key(stock.title)) === catalogId) : [];
    const available = row.qty == null ? matching.some(stock => Number(stock.quantity) > 0)
      : matching.filter(stock => (stock.unit ?? null) === (row.unit ?? null)).reduce((sum, stock) => sum + Number(stock.quantity), 0) >= Number(row.qty);
    return { key: 'ingredient:' + index, ingredient: { title: row.title.trim(), catalog_id: catalogId, qty: row.qty ?? null, unit: row.unit ?? null },
      status: catalogId ? available ? 'available' : 'missing' : 'unresolved' };
  });
}

function samplePdfBytes() {
  const stream = '0.95 0.97 0.95 rg 0 0 640 420 re f\n0.12 0.28 0.24 rg\nBT /F1 24 Tf 120 220 Td (Sample household document) Tj ET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 420] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let document = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(document)); document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(document);
  document += 'xref\n0 6\n0000000000 65535 f \n' + offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('');
  document += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(document);
}
const samplePdf = samplePdfBytes();
const samplePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHqkAAAAASUVORK5CYII=', 'base64');

/** Fictional, in-memory API for the copy workbench. No network or database access. */
export const SCENARIOS = [
  { id: 'full-owner', label: 'اطلاعات کامل · مدیر خانواده', role: 'owner', mode: 'full', description: 'همهٔ بخش‌ها با نمونهٔ اطلاعات، موعدها، هشدارها و سابقه‌ها.' },
  { id: 'full-admin', label: 'اطلاعات کامل · مدیر دوم', role: 'admin', mode: 'full', description: 'امکانات و پیام‌های نقش مدیر دوم.' },
  { id: 'full-member', label: 'اطلاعات کامل · عضو', role: 'member', mode: 'full', description: 'اطلاعات شخصی عضو و بخش‌های مشترک، همراه محدودیت‌های مدیریت.' },
  { id: 'first-join-login', label: 'اولین ورود عضو تأییدشده', role: 'member', mode: 'full', route: 'hub', description: 'تور اختیاری بخش‌های خانه پس از تأیید عضویت.' },
  { id: 'first-join-empty', label: 'عضو تازه بدون کار و لیست خرید', role: 'member', mode: 'full', route: 'hub', description: 'کار باز خانواده بدون مسئول و خرید بدون لیست.' },
  { id: 'minor-member', label: 'عضو زیر ۱۸ سال', role: 'member', mode: 'minor', description: 'پیام‌های مربوط به محدودیت سن در خودرو و اسناد.' },
  { id: 'missing-birth', label: 'تاریخ تولد ثبت نشده', role: 'member', mode: 'missing-birth', description: 'راهنماهای تکمیل پروفایل و محدودیت‌های بدون تاریخ تولد.' },
  { id: 'empty-owner', label: 'خانهٔ خالی', role: 'owner', mode: 'empty', description: 'حالت‌های خالی و راهنمای شروع تمام بخش‌ها.' },
  { id: 'loading', label: 'در حال دریافت اطلاعات', role: 'owner', mode: 'loading', description: 'پیش‌نمایش پیام‌ها و نشانگرهای انتظار؛ پاسخ داده‌ها با تأخیر می‌رسد.' },
  { id: 'errors', label: 'خطا در دریافت اطلاعات', role: 'owner', mode: 'errors', description: 'خطاهای دریافت، اطلاعات ناقص و دکمه‌های تلاش دوباره.' },
  { id: 'save-errors', label: 'خطا در ذخیره', role: 'owner', mode: 'save-errors', description: 'اطلاعات نمایش داده می‌شود؛ عملیات ذخیره خطای نمونه برمی‌گرداند.' },
  { id: 'conflict', label: 'تغییر هم‌زمان اطلاعات', role: 'owner', mode: 'conflict', description: 'پیام‌های تعارض نسخه و بررسی اطلاعات جدیدتر.' },
  { id: 'offline', label: 'قطع اینترنت', role: 'owner', mode: 'offline', description: 'پس از ورود نمونه، وضعیت آفلاین و دسترسی محدود نمایش داده می‌شود.' },
  { id: 'reminders-off', label: 'اعلان‌های غیرفعال', role: 'owner', mode: 'reminders-off', description: 'پیام‌های راهنمای فعال‌کردن اعلان‌ها؛ موعدهای خانه همچنان موجودند.' },
  { id: 'sms-pending', label: 'پیامک بانکی در انتظار ثبت', role: 'owner', mode: 'sms-pending', description: 'پیام‌ها و فرم ثبت یا نادیده‌گرفتن پیامک بانکی نمونه.' },
  { id: 'assistant-bread-zero', label: 'دستیار · نان صفر', role: 'owner', mode: 'assistant-bread-zero', description: 'مواد صبحانه و کسری نان از رکوردهای ساختگی محاسبه می‌شوند.' },
  { id: 'assistant-bread-unknown', label: 'دستیار · نان ثبت نشده', role: 'owner', mode: 'assistant-bread-unknown', description: 'نبود ردیف نان، موجودی صفر فرض نمی‌شود.' },
  { id: 'assistant-bread-conflict', label: 'دستیار · اختلاف موجودی', role: 'owner', mode: 'assistant-bread-conflict', description: 'رکورد نان مثبت است، ولی پیام کاربر نبود آن را می‌گوید.' },
  { id: 'assistant-duplicate', label: 'دستیار · نان در خرید موجود', role: 'owner', mode: 'assistant-duplicate', description: 'قلم باز دوباره به همان لیست اضافه نمی‌شود.' },
  { id: 'auth-login', label: 'ورود', role: 'owner', mode: 'auth', route: 'auth', description: 'فرم ورود و بازیابی رمز؛ ورود خودکار انجام نمی‌شود.' },
  { id: 'auth-register', label: 'ثبت‌نام', role: 'owner', mode: 'register', route: 'auth', description: 'فرم ثبت‌نام، ایجاد خانواده و پیوستن با کد.' },
  { id: 'auth-otp', label: 'ورود با کد تأیید', role: 'owner', mode: 'otp', route: 'auth', description: 'کد تأیید نمونهٔ ۱۲۳۴۵۶ و پیام‌های تأیید شماره.' },
  { id: 'auth-invalid', label: 'شماره یا رمز اشتباه', role: 'owner', mode: 'invalid-login', route: 'auth', description: 'ارسال فرم ورود، پیام خطای اطلاعات ورود را نمایش می‌دهد.' },
  { id: 'auth-suspended', label: 'عضویت غیرفعال', role: 'member', mode: 'suspended', route: 'auth', description: 'ارسال فرم ورود، پیام عضویت غیرفعال را نمایش می‌دهد.' },
  { id: 'auth-pre-registered', label: 'عضو معرفی‌شده توسط مدیر', role: 'member', mode: 'pre-registered', route: 'auth', description: 'ثبت‌نام برای فردی که قبلاً توسط مدیر معرفی شده است.' },
  { id: 'invite-valid', label: 'دعوت معتبر', role: 'member', mode: 'invite', route: 'invite', description: 'فرم پذیرش دعوت و درخواست تأیید عضویت.' },
  { id: 'invite-expired', label: 'دعوت منقضی', role: 'member', mode: 'invite-expired', route: 'invite', description: 'پیام دعوت نامعتبر یا منقضی‌شده.' },
  { id: 'invite-pending', label: 'درخواست عضویت ثبت‌شده', role: 'member', mode: 'invite-pending', route: 'invite', description: 'پس از ارسال فرم دعوت، پیام انتظار برای تأیید مدیر.' },
  { id: 'intro', label: 'معرفی آغاز برنامه', role: 'owner', mode: 'intro', description: 'همهٔ مرحله‌های معرفی و پرسش‌های آغازین.' },
  { id: 'install', label: 'راهنمای نصب روی گوشی', role: 'owner', mode: 'install', description: 'راهنمای افزودن برنامه به صفحهٔ اصلی در نمایش موبایل.' },
  { id: 'maintenance', label: 'صفحهٔ تعمیرات', role: 'owner', mode: 'maintenance', route: 'hub', description: 'صفحهٔ تعمیرات پیش از ورود، بدون نمایش فرم ورود.' },
  { id: 'assistant-disabled', label: 'دستیار غیرفعال', role: 'owner', mode: 'assistant-disabled', route: 'hub', description: 'رابط دستیار پنهان است و سایر بخش‌ها فعال می‌مانند.' },
];

const baseRoutes = [
  ['hub', 'خانه'], ['dashboard', 'خرج و درآمد'], ['transactions', 'تراکنش‌ها'], ['reports', 'گزارش‌ها'],
  ['accounts', 'کیف پول'], ['budgets', 'بودجه‌ها'], ['bills', 'قبوض و شارژ'], ['calendar', 'تقویم و مناسبت‌ها'],
  ['shopping', 'لیست خرید'], ['inventory', 'انبار خانه'], ['tasks', 'کارهای خانه'], ['documents', 'اسناد خانه'],
  ['meals', 'برنامهٔ غذایی'], ['equipment', 'وسایل خانه'], ['vehicles', 'خودرو و نگهداری'], ['goals', 'اهداف و آرزوها'],
  ['activities', 'برنامه‌های خانوادگی'], ['children', 'فرزندان'], ['pets', 'حیوانات خانگی'], ['market', 'بازار'],
  ['settings', 'تنظیمات'], ['auth', 'ورود و ثبت‌نام'], ['invite', 'پذیرش دعوت'],
];
const settingsRoutes = [
  ['profile', 'پروفایل'], ['premium', 'نسخه پرمیوم'], ['family', 'اعضای خانواده'], ['joinRequests', 'درخواست‌های عضویت'],
  ['events', 'رویدادهای مهم خانواده'], ['accounts', 'کارت‌ها و حساب‌ها'], ['scheduled', 'تراکنش‌های تکرارشونده'],
  ['categories', 'دسته‌ها'], ['labels', 'برچسب‌ها'], ['export', 'خروجی گرفتن از داده‌ها'],
  ['sms', 'تشخیص تراکنش از پیامک'], ['notifications', 'اعلان‌ها'], ['about', 'درباره'],
];
export const ROUTES = [
  { id: 'support', label: 'پنل پشتیبانی' },
  { id: 'sections', label: 'بخش‌های خانه' },
  { id: 'notifications', label: 'اعلان‌ها' },
  { id: 'sms', label: 'پیامک‌های بانکی' },
  ...baseRoutes.map(([id, label]) => ({ id, label })),
  ...settingsRoutes.map(([section, sectionLabel]) => ({ id: `settings/${section}`, label: `تنظیمات · ${sectionLabel}`, baseRoute: 'settings', section, sectionLabel })),
];

const id = number => `cf000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const clone = value => structuredClone(value);
const dayOffset = (date, offset) => new Date(Date.parse(`${date}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const todayInTehran = now => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(now);
const homePreferences = () => ({
  version: 1, layout: 'grouped', pins: ['chores', 'shopping', 'calendar'], openGroups: [],
  groupOrder: ['money', 'daily', 'belongings', 'family'],
  groupModules: { money: ['finance', 'transactions', 'accounts', 'budgets', 'bills', 'market', 'reports'],
    daily: ['chores', 'shopping', 'inventory', 'meals'], belongings: ['equipment', 'vehicles', 'docs'],
    family: ['calendar', 'activities', 'children', 'pets', 'goals'] },
  flatOrder: ['finance', 'transactions', 'accounts', 'budgets', 'bills', 'market', 'reports', 'chores', 'shopping', 'inventory',
    'meals', 'equipment', 'vehicles', 'docs', 'calendar', 'activities', 'children', 'pets', 'goals'],
});
const familyId = id(100);
const guestModes = new Set(['auth', 'register', 'otp', 'invalid-login', 'suspended', 'pre-registered', 'invite', 'invite-expired', 'invite-pending', 'intro', 'install']);

function makeData(scenario, now) {
  const today = todayInTehran(now), timestamp = now.toISOString(), date = offset => dayOffset(today, offset);
  const isManager = scenario.role !== 'member';
  const actorId = scenario.role === 'owner' ? id(1) : scenario.role === 'admin' ? id(3) : id(2);
  const row = (number, extra = {}) => ({ id: id(number), family_id: familyId, created_at: timestamp, updated_at: timestamp,
    revision: 1, created_by: actorId, can_edit: true, can_delete: true, ...extra });
  const members = [
    { id: id(1), name: 'مدیر خانوادهٔ نمونه', role: 'owner', phone: '09000000001', gender: 'female', birth_date: '1986-04-14', relation: 'خودم' },
    { id: id(2), name: 'عضو خانوادهٔ نمونه', role: 'member', phone: '09000000002', gender: 'male', birth_date: '1987-08-12', relation: 'همسر' },
    { id: id(3), name: 'مدیر دوم نمونه', role: 'admin', phone: '09000000003', gender: 'female', birth_date: '1965-12-01', relation: 'پدر/مادر' },
    { id: id(4), name: 'فرزند نمونه', role: 'member', phone: null, gender: null, birth_date: '2017-06-12', relation: 'فرزند' },
    { id: id(5), name: 'متقاضی عضویت نمونه', role: 'member', phone: '09000000005', gender: null, birth_date: null, relation: 'سایر', membership_state: 'pending' },
  ].map(member => ({ family_id: familyId, avatar_url: null, status: 'active', membership_state: 'active', theme: 'light', currency: 'تومان', created_at: timestamp, ...member }));
  if (scenario.mode === 'minor') members[1].birth_date = '2012-07-10';
  if (scenario.mode === 'missing-birth') { members[1].birth_date = null; members[1].relation = 'فرزند'; }
  const actor = members.find(member => member.id === actorId);
  const family = { id: familyId, name: 'خانهٔ نمونه برای بازبینی متن', code: '700001', budget: 18_000_000, currency: 'تومان', dark: false, created_at: timestamp };
  const accounts = [row(201, { member_id: actorId, title: 'نمونه: حساب روزمره', kind: 'bank', bank: 'melli', card_number: '6037990000000001', initial_balance: 2_000_000, sms_enabled: true }),
    row(202, { member_id: id(1), title: 'نمونه: کیف پول نقدی', kind: 'wallet', bank: null, card_number: null, initial_balance: 500_000, sms_enabled: false })];
  const transactions = [
    row(301, { member_id: actorId, type: 'income', amount: 14_000_000, category: 'salary', date: date(-5), time: '10:30', note: 'نمونه: درآمد ماهانه', account_id: id(201), to_account_id: null, subcategory_id: null, repeat: 'monthly', repeat_end: date(90), handled_occurrences: [], photos: [] }),
    row(302, { member_id: actorId, type: 'expense', amount: 1_250_000, category: 'food', date: today, time: '12:20', note: 'نمونه: خرید مواد غذایی', account_id: id(201), to_account_id: null, subcategory_id: id(210), repeat: 'none', repeat_end: null, handled_occurrences: [], photos: [] }),
    row(303, { member_id: id(1), type: 'expense', amount: 5_000_000, category: 'home', date: date(-1), time: '08:10', note: 'نمونه: اجارهٔ ماهانه', account_id: id(201), to_account_id: null, subcategory_id: null, repeat: 'monthly', repeat_end: date(120), handled_occurrences: [], photos: [] }),
    row(304, { member_id: actorId, type: 'transfer', amount: 300_000, category: 'transfer', date: date(-2), time: '15:00', note: 'نمونه: جابه‌جایی بین حساب‌ها', account_id: id(201), to_account_id: id(202), subcategory_id: null, repeat: 'none', repeat_end: null, handled_occurrences: [], photos: [] }),
    row(305, { member_id: id(1), type: 'expense', amount: 80_000, category: 'bills', date: date(-35), time: '09:10', note: 'نمونه: پرداخت تکرارشونده', account_id: id(201), to_account_id: null, subcategory_id: null, repeat: 'monthly', repeat_end: date(90), handled_occurrences: [], photos: [] }),
  ];
  for (const account of accounts) account.initial_balance = walletText(walletCents(account.initial_balance));
  for (const transaction of transactions) transaction.amount = walletText(walletCents(transaction.amount));
  const inventory = [row(501, { title: 'نمونه: برنج', unit: 'کیلوگرم', quantity: 0.5, category: 'grains', note: 'نمونه: موجودی خانه' }),
    row(502, { title: 'نمونه: روغن', unit: 'بطری', quantity: 3, category: 'oils_sauces', note: null }),
    row(503, { title: 'نمونه: شیر', unit: 'بسته', quantity: 0, category: 'refrigerated', note: null })];
  const lists = [row(510, { title: 'نمونه: خرید این هفته', items: [
    row(511, { list_id: id(510), title: 'نمونه: برنج', qty: 2, unit: 'کیلوگرم', price: '280000', checked: false, bought_at: null, bought_by_member_id: null, transaction_id: null, inventory_item_id: id(501), note: 'نمونه: قلم دارای قیمت' }),
    row(512, { list_id: id(510), title: 'نمونه: شیر', qty: 2, unit: 'بسته', price: null, checked: false, bought_at: null, bought_by_member_id: null, transaction_id: null, inventory_item_id: id(503), note: null }),
    row(513, { list_id: id(510), title: 'نمونه: روغن', qty: 1, unit: 'بطری', price: '120000', checked: true, bought_at: timestamp, bought_by_member_id: actorId, transaction_id: id(302), inventory_item_id: id(502), note: null }),
  ] }), row(514, { title: 'نمونه: فهرست بدون قلم', items: [] })];
  const tasks = [
    row(601, { title: 'نمونه: کار عقب‌افتاده', description: 'نمونه: توضیح کار خانه', assignee_id: actorId, due_date: date(-2), completed: false, completed_at: null, completed_by: null, completion_photo_url: null }),
    row(602, { title: 'نمونه: کار امروز', description: null, assignee_id: id(2), due_date: today, completed: false, completed_at: null, completed_by: null, completion_photo_url: null }),
    row(603, { title: 'نمونه: کار روزهای آینده', description: null, assignee_id: null, due_date: date(3), completed: false, completed_at: null, completed_by: null, completion_photo_url: null }),
    row(604, { title: 'نمونه: کار انجام‌شده', description: null, assignee_id: actorId, due_date: date(-1), completed: true, completed_at: timestamp, completed_by: actorId, completion_photo_url: '/__copy/sample-image.svg' }),
    row(605, { title: 'نمونه: کار بدون موعد', description: null, assignee_id: id(4), due_date: null, completed: false, completed_at: null, completed_by: null, completion_photo_url: null }),
  ];
  const bills = [row(701, { kind: 'electricity', title: 'نمونه: قبض عقب‌افتادهٔ برق', amount: '260000', due_date: date(-2), state: 'unpaid', bill_no: '70000000001', payment_no: '80000000001', paid_at: null, paid_by_member_id: null, transaction_id: null, note: null }),
    row(702, { kind: 'internet', title: 'نمونه: اینترنت خانه', amount: '450000', due_date: date(3), state: 'unpaid', bill_no: null, payment_no: null, paid_at: null, paid_by_member_id: null, transaction_id: null, note: 'نمونه: موعد نزدیک' }),
    row(703, { kind: 'water', title: 'نمونه: قبض پرداخت‌شدهٔ آب', amount: '180000', due_date: date(-10), state: 'paid', bill_no: null, payment_no: null, paid_at: timestamp, paid_by_member_id: actorId, transaction_id: null, note: null }),
    row(704, { kind: 'charge', title: 'نمونه: شارژ لغوشده', amount: '300000', due_date: date(5), state: 'cancelled', bill_no: null, payment_no: null, paid_at: null, paid_by_member_id: null, transaction_id: null, note: null })];
  const documents = [row(801, { title: 'نمونه: سند مشترک با اعتبار نزدیک', category: 'گارانتی', visibility: 'shared', expiry_date: date(4), reminder_enabled: true, owner_id: id(1), mime_type: 'application/pdf', file_name: 'sample-document.pdf', file_size: samplePdf.length, can_change_visibility: actorId === id(1), can_edit: isManager || actorId === id(1), can_delete: isManager || actorId === id(1) }),
    row(802, { title: 'نمونه: سند شخصی من', category: 'بیمه', visibility: 'private', expiry_date: date(-3), reminder_enabled: true, owner_id: actorId, mime_type: 'image/png', file_name: 'sample-document.png', file_size: samplePng.length, can_change_visibility: true })];
  const equipment = [row(901, { title: 'نمونه: ماشین لباس‌شویی', brand: 'برند نمونه', model: 'مدل نمونه', purchase_date: date(-400), warranty_until: date(5), warranty_document_id: id(801), service_task_id: id(603), service_due_date: date(-1), service_reminder_enabled: true }),
    row(902, { title: 'نمونه: وسیله بدون گارانتی', brand: null, model: null, purchase_date: null, warranty_until: null, warranty_document_id: null, service_task_id: null, service_due_date: date(30), service_reminder_enabled: false, created_by: id(1), can_edit: isManager, can_delete: isManager })];
  const vehicles = [row(1001, { title: 'نمونه: خودروی خانواده', brand: 'برند نمونه', model: 'مدل نمونه', plate: '۱۲ ب ۳۴۵ ایران ۶۷', purchase_date: date(-700), odometer: 75_000, insurance_until: date(2), inspection_until: date(-10), document_id: id(801), service_task_id: id(603), service_due_date: date(1), service_due_odometer: 74_000, service_reminder_enabled: true, can_view_history: true }),
    row(1002, { title: 'نمونه: خودرو با سرویس آینده', brand: null, model: null, plate: null, purchase_date: null, odometer: 12_000, insurance_until: date(120), inspection_until: null, document_id: null, service_task_id: null, service_due_date: date(60), service_due_odometer: 18_000, service_reminder_enabled: false, can_view_history: true, created_by: id(1), can_edit: isManager, can_delete: isManager })];
  if (['minor', 'missing-birth'].includes(scenario.mode)) for (const vehicle of vehicles) {
    Object.assign(vehicle, { plate: null, insurance_until: null, inspection_until: null, document_id: null,
      can_edit: false, can_delete: false, can_view_history: false });
  }
  const goals = [row(1101, { owner_id: actorId, kind: 'goal', title: 'نمونه: هدف نزدیک', note: 'نمونه: توضیح هدف', target_date: date(2), status: 'active', reminder_enabled: true }),
    row(1102, { owner_id: actorId, kind: 'wish', title: 'نمونه: آرزوی بدون موعد', note: null, target_date: null, status: 'active', reminder_enabled: false }),
    row(1103, { owner_id: actorId, kind: 'goal', title: 'نمونه: هدف تکمیل‌شده', note: null, target_date: date(-30), status: 'done', reminder_enabled: false })];
  const activities = [row(1201, { title: 'نمونه: برنامهٔ امروز خانواده', note: 'نمونه: توضیح برنامه', date: today, location: 'محل نمونه', status: 'planned', participant_ids: [actorId, id(4)], reminder_enabled: true }),
    row(1202, { title: 'نمونه: برنامهٔ آینده', note: null, date: date(5), location: null, status: 'planned', participant_ids: [id(1), id(2)], reminder_enabled: true, created_by: id(1), can_edit: isManager || actorId === id(1), can_delete: isManager || actorId === id(1) }),
    row(1203, { title: 'نمونه: برنامهٔ انجام‌شده', note: null, date: date(-5), location: null, status: 'done', participant_ids: [actorId], reminder_enabled: false }),
    row(1204, { title: 'نمونه: برنامهٔ لغوشده', note: null, date: date(10), location: null, status: 'cancelled', participant_ids: [], reminder_enabled: false })];
  const events = [row(1301, { member_id: actorId, for_member_id: null, title: 'نمونه: مناسبت نزدیک', date: date(2), note: 'نمونه: یادداشت مناسبت', kind: 'event', reminder_enabled: true }),
    row(1302, { member_id: actorId, for_member_id: id(4), title: 'تولد فرزند نمونه', date: date(4), note: null, kind: 'event', reminder_enabled: true }),
    ...activities.map(item => ({ id: item.id, family_id: familyId, member_id: item.created_by, for_member_id: null, title: item.title, date: item.date, note: item.note, kind: 'activity', activity_status: item.status, reminder_enabled: item.reminder_enabled, revision: item.revision, created_at: timestamp }))];
  const children = [{ id: id(4), name: members[3].name, birth_date: members[3].birth_date, age_years: now.getUTCFullYear() - 2017, status: 'active', revision: 1, can_edit: isManager },
    { id: id(6), name: 'فرزند دوم نمونه', birth_date: null, age_years: null, status: 'pending', revision: 1, can_edit: isManager }];
  const pets = [row(1401, { name: 'نمونه: گربهٔ خانه', species: 'گربه', breed: 'نژاد نمونه', birth_date: '2022-05-18', can_edit: isManager, can_delete: isManager }),
    row(1402, { name: 'نمونه: پرندهٔ خانه', species: 'پرنده', breed: null, birth_date: null, can_edit: isManager, can_delete: isManager })];
  const dishes = [row(1501, { title: 'نمونه: غذای هفته', ingredients: [{ title: 'نمونه: برنج', qty: 2, unit: 'پیمانه' }, { title: 'نمونه: مرغ', qty: 1, unit: 'کیلوگرم' }] }),
    row(1502, { title: 'نمونه: صبحانه', ingredients: [{ title: 'نمونه: نان', qty: 1, unit: 'عدد' }] })];
  const mealEntries = [row(1511, { date: today, meal_type: 'lunch', dish_id: id(1501) }), row(1512, { date: date(1), meal_type: 'breakfast', dish_id: id(1502) })];
  const prefs = { enabled: scenario.mode !== 'reminders-off', domains: {}, lead_days: {}, dismissed: [], opened: [] };
  const data = { today, timestamp, family, members, actor, accounts, transactions, lists, inventory, tasks, bills, documents, equipment,
    vehicles, goals, activities, events, children, pets, dishes, mealEntries, prefs, home: { revision: 0, preferences: homePreferences() },
    categoryBudgets: [row(220, { category: 'food', amount: 1_000_000 }), row(221, { category: 'home', amount: 5_500_000 })],
    subcategories: [{ id: id(210), family_id: familyId, category: 'food', name: 'نمونه: خرید روزمره', created_at: timestamp }],
    customCategories: [{ id: id(211), family_id: familyId, name: 'نمونه: دستهٔ سفارشی', icon: 'i-heart', type: 'expense', created_at: timestamp }],
    joinRequests: [{ id: id(1601), member_id: id(5), member_name: members[4].name, phone: members[4].phone, relation: 'سایر', via: 'link', state: 'pending', requested_at: timestamp }],
    sms: [row(1701, { member_id: actorId, raw_text: 'نمونه: برداشت مبلغ 50,000 ریال؛ موجودی 1,000,000 ریال؛ ' + today + '-14:37:52', bank: null, type: 'expense', amount: 50_000, balance: 1_000_000, date: today, time: '14:37:52', status: 'recorded', sender: '+987000', account_id: id(201) })],
    senders: [{ id: id(1702), account_id: id(201), sender: '+987000' }],
    numbers: [{ id: id(1703), member_id: actorId, phone: actor.phone, label: 'نمونه: شمارهٔ من', verified: true, active: true }],
    holdings: [row(1801, { member_id: actorId, kind: 'currency', symbol: 'USD', name: 'دلار آمریکا', unit: 'تومان', quantity: 100, price: 110_000, value: 11_000_000, priced: true }),
      row(1802, { member_id: actorId, kind: 'gold', symbol: 'IR_GOLD_18K', name: 'نمونه: طلای ۱۸ عیار', unit: 'گرم', quantity: 3, price: 5_000_000, value: 15_000_000, priced: true }),
      row(1803, { member_id: actorId, kind: 'stock', symbol: 'نمونه', name: 'نمونه: دارایی بدون قیمت', unit: 'سهم', quantity: 10, price: 0, value: 0, priced: false })],
    equipmentServices: [row(1901, { equipment_id: id(901), performed_on: date(-90), description: 'نمونه: سرویس انجام‌شده', next_due_date: date(-1) })],
    vehicleServices: [row(1902, { vehicle_id: id(1001), performed_on: date(-60), description: 'نمونه: سرویس با هزینهٔ ثبت‌شده', performed_odometer: 65_000, next_due_date: date(1), next_due_odometer: 74_000, transaction_id: id(302), cost_amount: 750_000, cost_status: 'recorded' }),
      row(1903, { vehicle_id: id(1001), performed_on: date(-120), description: 'نمونه: سابقه بدون هزینه', performed_odometer: 55_000, next_due_date: null, next_due_odometer: null, transaction_id: null, cost_amount: null, cost_status: 'none' }),
      row(1904, { vehicle_id: id(1001), performed_on: date(-150), description: 'نمونه: هزینهٔ در دسترس نیست', performed_odometer: 45_000, next_due_date: null, next_due_odometer: null, transaction_id: null, cost_amount: null, cost_status: 'unavailable' })],
    petCare: new Map([[id(1401), [id(601), id(602)]], [id(1402), []]]), receipts: new Map(), requests: [],
    assistantReports: new Map(), assistantReviews: new Map(), assistantReceipts: new Map() };
  if (scenario.mode.startsWith('assistant-')) {
    data.inventory = [row(550, {title:'پنیر',quantity:100,unit:'گرم'}), row(551,{title:'تخم مرغ',quantity:2,unit:'عدد'})];
    if (scenario.mode !== 'assistant-bread-unknown') data.inventory.push(row(552,{title:'نان',quantity:scenario.mode === 'assistant-bread-conflict' ? 2 : 0,unit:'عدد'}));
    data.dishes = [row(1550,{title:'نان و پنیر',ingredients:[{title:'نان',qty:1,unit:'عدد'},{title:'پنیر',qty:20,unit:'گرم'}]}),
      row(1551,{title:'تخم مرغ آب‌پز',ingredients:[{title:'تخم مرغ',qty:2,unit:'عدد'}]})];
    data.mealEntries = [];
    data.lists = [row(555,{title:'خرید صبحانه',items:scenario.mode === 'assistant-duplicate' ? [row(556,{list_id:id(555),title:'نان',qty:1,unit:'عدد',price:null,checked:false,bought_at:null})] : []})];
  }
  if (scenario.id === 'first-join-empty') {
    data.tasks = data.tasks.filter(task => task.assignee_id === null || task.completed);
    data.lists = [];
  }
  if (scenario.mode === 'empty') {
    for (const key of ['accounts', 'transactions', 'lists', 'inventory', 'tasks', 'bills', 'documents', 'equipment', 'vehicles', 'goals', 'activities', 'events', 'children', 'pets', 'dishes', 'mealEntries', 'categoryBudgets', 'subcategories', 'customCategories', 'joinRequests', 'sms', 'senders', 'numbers', 'holdings', 'equipmentServices', 'vehicleServices']) data[key] = [];
    data.members = [actor]; data.family.budget = 0;
  }
  if (scenario.mode === 'sms-pending') data.sms[0].status = 'pending';
  return data;
}

export function createPreviewSession(scenarioId = 'full-owner', route, options = {}) {
  const scenario = SCENARIOS.find(item => item.id === scenarioId);
  if (!scenario) throw new Error('Unknown copy preview scenario');
  const routeId = route || scenario.route || 'hub';
  const routeInfo = ROUTES.find(item => item.id === routeId);
  if (!routeInfo) throw new Error('Unknown copy preview route');
  const now = options.now ? new Date(options.now) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error('Invalid fixture clock');
  const data = makeData(scenario, now);
  return { id: randomUUID(), scenario: clone(scenario), route: routeId, routeInfo: clone(routeInfo),
    credentials: { phone: data.actor.phone, password: 'Test12345!' }, guest: guestModes.has(scenario.mode) || ['auth', 'invite'].includes(routeId),
    token: `copy-preview-${scenario.id}-${'0'.repeat(64)}`,
    supportAuthenticated: !guestModes.has(scenario.mode), data };
}

function offlineSnapshot(data) {
  return { lists: data.lists.map(list => ({ id: list.id, title: list.title, revision: list.revision, created_at: list.created_at,
    items: list.items.map(item => ({ id: item.id, list_id: item.list_id, title: item.title, qty: item.qty, unit: item.unit,
      checked: item.checked, inventory_item_id: item.inventory_item_id, note: item.note, revision: item.revision, created_at: item.created_at })) })),
    inventory: data.inventory.map(item => ({ id: item.id, title: item.title, unit: item.unit, quantity: item.quantity,
      category: item.category ?? null, note: item.note, revision: item.revision, created_at: item.created_at, updated_at: item.updated_at })),
    tasks: clone(data.tasks), task_notification_prefs: { enabled: data.prefs.enabled, tasks_enabled: data.prefs.domains.tasks !== false, lead_days: data.prefs.lead_days.tasks ?? 0 } };
}
const response = (body, status = 200, extra = {}) => ({ status, body: clone(body), headers: { 'Cache-Control': 'no-store' }, ...extra });
const error = (code, message, status = 400) => response({ error: code, message }, status);
const actorAuth = session => response({ member: session.data.actor, family: session.data.family, session_token: session.token });
const managersOnly = session => session.scenario.role !== 'member';
const collectionKeys = { transactions: 'transactions', accounts: 'accounts', bills: 'bills', events: 'events', inventory: 'inventory', tasks: 'tasks',
  documents: 'documents', equipment: 'equipment', vehicles: 'vehicles', goals: 'goals', activities: 'activities', children: 'children', pets: 'pets',
  holdings: 'holdings', subcategories: 'subcategories', 'custom-categories': 'customCategories', 'category-budgets': 'categoryBudgets' };
const delayedPaths = new Set(['/equipment', '/vehicles', '/goals', '/activities', '/children', '/pets', '/documents', '/meals/dishes', '/meals/plan', '/market/prices', '/holdings']);

function marketPrices(data) {
  const item = (symbol, name, price, unit, change = 1.2) => ({ symbol, name, price, unit, change_value: price * change / 100,
    change_percent: change, date: data.today, time: '۱۲:۰۰' });
  return { updated_at: data.timestamp, stale: false,
    gold: [item('IR_GOLD_18K', 'طلای ۱۸ عیار', 5_000_000, 'تومان'), item('IR_COIN_EMAMI', 'سکهٔ امامی', 52_000_000, 'تومان', -0.6)],
    currency: [item('USD', 'دلار آمریکا', 110_000, 'تومان'), item('EUR', 'یورو', 119_000, 'تومان', -0.3)],
    crypto: [item('BTC', 'بیت‌کوین', 91_000, 'دلار'), item('ETH', 'اتریوم', 3_200, 'دلار', -2)],
    bourse: { date: data.today, time: '۱۲:۰۰', state: 'بسته', index: 2_400_000, index_change: 12_000, index_change_percent: 0.5,
      index_equalweight: 740_000, index_equalweight_change: -800, market_value: 8e12, trades_count: 140_000, trades_volume: 5e9, trades_value: 2e12 } };
}

function collectionResponse(session, key) {
  const data = session.data;
  if (key === 'events') data.events = [
    ...data.events.filter(item => item.kind !== 'activity'),
    ...data.activities.map(item => ({ id: item.id, family_id: familyId, member_id: item.created_by, for_member_id: null, title: item.title,
      date: item.date, note: item.note, kind: 'activity', activity_status: item.status, reminder_enabled: item.reminder_enabled,
      revision: item.revision, created_at: item.created_at })),
  ];
  const rows = ['accounts', 'holdings'].includes(key)
    ? data[key].filter(item => item.family_id === data.actor.family_id
      && (managersOnly(session) || item.member_id === data.actor.id))
    : data[key];
  if (key === 'vehicles') return response({ vehicles: rows, can_create: !['minor', 'missing-birth'].includes(session.scenario.mode) });
  if (key === 'goals') return response({ goals: rows.filter(item => item.owner_id === data.actor.id), can_create: true });
  if (key === 'transactions') {
    const adult = !['minor', 'missing-birth'].includes(session.scenario.mode);
    return response(rows.filter(tx => adult || tx.source_kind !== 'vehicle_service').map(tx => ({
      ...(data.savings ? savingsTransactionFixture(session, tx) : tx),
      allocations: adult ? (tx.allocations ?? []).map(share => ({ ...share,
        asset_exists: (share.asset_kind === 'vehicle' ? data.vehicles : data.equipment).some(asset => asset.id === share.asset_id),
      })) : [],
    })));
  }
  if (key === 'activities') return response({ activities: rows, can_create: true });
  if (key === 'children') return response({ children: rows, can_create: managersOnly(session) });
  if (key === 'pets') return response({ pets: rows, can_create: managersOnly(session) });
  if (key === 'holdings') return response({ items: rows, total: rows.reduce((sum, item) => sum + item.value, 0), unpriced: rows.filter(item => !item.priced).length, stale: false });
  return response(rows);
}

function newRow(session, values) {
  return { id: randomUUID(), family_id: familyId, created_by: session.data.actor.id, created_at: session.data.timestamp,
    updated_at: session.data.timestamp, revision: 1, can_edit: true, can_delete: true, ...values };
}
function normalizeCreate(session, key, body) {
  const data = session.data;
  const defaults = {
    transactions: { member_id: data.actor.id, source_kind: null, type: 'expense', amount: '0', category: 'other', date: data.today, time: null,
      note: null, account_id: null, to_account_id: null, subcategory_id: null, repeat: 'none', repeat_end: null,
      recurring_plan: null, recurring_source_id: null, recurring_due_date: null, handled_occurrences: [], photos: [] },
    accounts: { member_id: data.actor.id, title: 'نمونه: حساب جدید', kind: 'bank', bank: null, card_number: null, initial_balance: '0', sms_enabled: false },
    tasks: { title: 'نمونه: کار جدید', description: null, assignee_id: null, due_date: null, completed: false, completed_at: null, completed_by: null, completion_photo_url: null },
    bills: { kind: 'other', title: 'نمونه: قبض جدید', amount: 0, due_date: data.today, state: 'unpaid', bill_no: null, payment_no: null, note: null, paid_at: null, paid_by_member_id: null, transaction_id: null },
    events: { member_id: data.actor.id, for_member_id: null, title: 'نمونه: مناسبت جدید', date: data.today, note: null, kind: 'event', reminder_enabled: true },
    inventory: { title: 'نمونه: قلم جدید', unit: null, quantity: 0, category: null, note: null },
    documents: { title: 'نمونه: سند جدید', category: null, visibility: 'private', expiry_date: null, reminder_enabled: true, owner_id: data.actor.id,
      mime_type: 'application/pdf', file_name: 'sample-document.pdf', file_size: samplePdf.length, can_change_visibility: true },
    equipment: { title: 'نمونه: وسیلهٔ جدید', brand: null, model: null, purchase_date: null, warranty_until: null, warranty_document_id: null,
      service_task_id: null, service_due_date: null, service_reminder_enabled: false },
    vehicles: { title: 'نمونه: خودروی جدید', brand: null, model: null, plate: null, purchase_date: null, odometer: 0, insurance_until: null,
      inspection_until: null, document_id: null, service_task_id: null, service_due_date: null, service_due_odometer: null, service_reminder_enabled: false, can_view_history: true },
    goals: { owner_id: data.actor.id, kind: 'goal', title: 'نمونه: هدف جدید', note: null, target_date: null, status: 'active', reminder_enabled: true },
    activities: { title: 'نمونه: برنامهٔ جدید', note: null, date: data.today, location: null, status: 'planned', participant_ids: [], reminder_enabled: true },
    children: { name: 'نمونه: فرزند جدید', birth_date: null, age_years: null, status: 'pending', can_edit: managersOnly(session) },
    pets: { name: 'نمونه: حیوان جدید', species: 'گربه', breed: null, birth_date: null, can_edit: managersOnly(session), can_delete: managersOnly(session) },
    holdings: { member_id: data.actor.id, kind: 'currency', symbol: 'USD', name: 'نمونه: دارایی جدید', unit: 'دلار', quantity: 1, price: 0, value: 0, priced: false },
  };
  const values = clone(body || {}); delete values.base_revision; delete values.operation_id;
  if (key === 'transactions' && values.amount != null) values.amount = walletText(walletCents(values.amount));
  if (key === 'accounts' && values.initial_balance != null) values.initial_balance = walletText(walletCents(values.initial_balance));
  return newRow(session, { ...defaults[key], ...values });
}

function offlineMutation(session, operation) {
  const data = session.data, saved = data.receipts.get(operation.operation_id);
  if (saved) return response({ ...saved, replayed: true, snapshot: offlineSnapshot(data) });
  const [entity, action] = String(operation.kind).split('.');
  const payload = operation.payload || {}, entityId = operation.entity_id;
  let list = entity === 'list' ? data.lists : entity === 'item' ? data.lists.flatMap(row => row.items) : entity === 'inventory' ? data.inventory : entity === 'task' ? data.tasks : null;
  if (!list) return error('INVALID_OPERATION', 'عملیات نمونه شناخته نشد.');
  let current = list.find(row => row.id === entityId);
  if (action !== 'create' && !current) return error('NOT_FOUND', 'مورد نمونه یافت نشد.', 404);
  if (current && operation.base_revision !== null && operation.base_revision !== undefined && current.revision !== operation.base_revision) return error('SYNC_CONFLICT', 'این مورد تغییر کرده است؛ نسخهٔ ذخیره‌شده را بررسی کنید.', 409);
  if (action === 'create') {
    const key = entity === 'list' ? 'lists' : entity === 'inventory' ? 'inventory' : 'tasks';
    current = entity === 'item' ? newRow(session, { list_id: payload.list_id, title: payload.title, qty: payload.qty ?? 1,
      unit: payload.unit ?? null, note: payload.note ?? null, checked: false, inventory_item_id: payload.inventory_item_id ?? null,
      price: null, bought_at: null, bought_by_member_id: null, transaction_id: null })
      : entity === 'list' ? newRow(session, { title: payload.title, items: [] }) : normalizeCreate(session, key, payload);
    current.id = entityId;
    if (entity === 'item') {
      const parent = data.lists.find(row => row.id === payload.list_id);
      if (!parent) return error('NOT_FOUND', 'فهرست نمونه یافت نشد.', 404);
      parent.items.push(current);
    } else list.push(current);
  } else if (action === 'delete') {
    if (entity === 'item') for (const parent of data.lists) parent.items = parent.items.filter(row => row.id !== entityId);
    else list.splice(list.indexOf(current), 1);
    current = null;
  } else {
    if (action === 'adjust') current.quantity = Math.max(0, current.quantity + Number(payload.delta || 0));
    else if (action === 'complete') Object.assign(current, { completed: Boolean(payload.completed), completed_at: payload.completed ? data.timestamp : null,
      completed_by: payload.completed ? data.actor.id : null, completion_photo_url: payload.completion_photo ?? null });
    else Object.assign(current, clone(payload));
    current.revision += 1; current.updated_at = data.timestamp;
  }
  const result = { operation_id: operation.operation_id, replayed: false, entity_type: entity, entity_id: entityId,
    revision: current?.revision ?? null, snapshot: offlineSnapshot(data) };
  data.receipts.set(operation.operation_id, clone(result)); return response(result);
}

const fixtureTitle = value => String(value || '').replace(/^نمونه:\s*/, '').replace(/ي/g,'ی').replace(/ك/g,'ک').trim().replace(/^نون$/, 'نان');
function fixtureIngredient(ingredient, inventory) {
  const matches = inventory.filter(row => fixtureTitle(row.title) === fixtureTitle(ingredient.title));
  const result = {...ingredient,status:'unknown',shortage:null,inventory_id:null};
  if (matches.length !== 1) return result;
  const stock = matches[0]; result.inventory_id = stock.id;
  if (ingredient.qty == null) return result;
  let have = Number(stock.quantity);
  const units = {'گرم':['mass',1],'کیلوگرم':['mass',1000],'لیتر':['volume',1000],'میلی لیتر':['volume',1]};
  if (stock.unit !== ingredient.unit) {
    if (!units[stock.unit] || !units[ingredient.unit] || units[stock.unit][0] !== units[ingredient.unit][0]) return result;
    have = have * units[stock.unit][1] / units[ingredient.unit][1];
  } else if (!stock.unit) return result;
  return {...result,status:have >= Number(ingredient.qty) ? 'available' : 'missing',shortage:String(Math.max(0,Number(ingredient.qty)-have))};
}
function fixtureAssistantReport(data, text) {
  const food = /نان|نون|صبح|غذا|شیر/.test(text), task = /نظافت|تمیز|کارها|کار خانه/.test(text);
  const financial = /خرج کردم|پرداخت کردم|دریافت کردم|واریز/.test(text) && /\d|[۰-۹]/.test(text);
  const terms = /نان|نون/.test(text) ? ['نان'] : /شیر/.test(text) ? ['شیر'] : [];
  const declared = /نداریم|تمام شده|تموم شده/.test(text);
  const fields = (row, keys) => Object.fromEntries(keys.split(' ').map(key => [key,row[key] ?? null]));
  const section = (name, rows) => ({section:name,status:rows.length ? 'ok' : 'empty',rows,reference_date:data.today,window_days:31});
  const sections = food ? [section('inventory',data.inventory.map(row => fields(row,'id title quantity unit category revision'))),
    section('meals',data.dishes.map(row => ({...fields(row,'id title ingredients revision'),planned:data.mealEntries.filter(entry => entry.dish_id === row.id).map(entry => fields(entry,'id date meal_type dish_id revision'))}))),
    section('shopping',data.lists.map(row => ({id:row.id,title:row.title,items:row.items.filter(item => !item.bought_at).map(item => fields(item,'id title qty unit checked revision'))})))]
    : task ? [section('tasks',data.tasks.map(row => fields(row,'id title description due_date completed assignee_id revision')))] : [];
  const facts = [], actions = [], questions = [], proposals = [];
  if (food) {
    for (const title of terms) {
      const rows = sections[0].rows.filter(row => fixtureTitle(row.title) === title);
      const status = rows.length !== 1 ? 'unknown' : Number(rows[0].quantity) === 0 ? 'missing' : 'available';
      facts.push({id:`stock-${facts.length}`,kind:'stock',section:'inventory',title,status,rows,conflicts_with_request:declared && status === 'available'});
      if (declared && status === 'available') questions.push('گفتید نان نداریم، اما رکورد مثبت است؛ موجودی واقعی را روشن می‌کنید؟');
      if (status === 'unknown') questions.push('موجودی نان ثبت نشده است؛ چه مقدار در خانه دارید؟');
    }
    for (const dish of sections[1].rows) {
      const ingredients = dish.ingredients.map(ingredient => fixtureIngredient(ingredient,sections[0].rows));
      const status = !ingredients.length || ingredients.some(item => item.status === 'unknown') ? 'unknown' : ingredients.some(item => item.status === 'missing') ? 'missing' : 'available';
      const fact = {id:`dish-${facts.length}`,kind:'dish',section:'meals',title:dish.title,dish_id:dish.id,status,ingredients,planned:dish.planned}; facts.push(fact);
      actions.push({id:randomUUID(),kind:'meal_entry',title:dish.title,dish_id:dish.id,status,source_fact:fact.id});
      for (const ingredient of ingredients.filter(item => item.status === 'missing')) {
        if (!actions.some(action => action.kind === 'shopping_item' && fixtureTitle(action.title) === fixtureTitle(ingredient.title))) actions.push({id:randomUUID(),kind:'shopping_item',title:ingredient.title,qty:ingredient.shortage,unit:ingredient.unit,source_fact:fact.id});
      }
    }
    if (declared) for (const title of terms) if (!actions.some(action => action.kind === 'shopping_item' && fixtureTitle(action.title) === title)) actions.push({id:randomUUID(),kind:'shopping_item',title,qty:null,unit:null});
    for (const action of actions.filter(action => action.kind === 'shopping_item')) action.existing_in = data.lists.filter(list => list.items.some(item => !item.bought_at && fixtureTitle(item.title) === fixtureTitle(action.title))).map(list => list.id);
    if (!data.lists.length && actions.some(action => action.kind === 'shopping_item')) actions.unshift({id:randomUUID(),kind:'shopping_list',title:null});
  }
  for (const source of sections.filter(source => !['inventory','meals'].includes(source.section))) facts.push({id:`section-${facts.length}`,kind:'section',section:source.section,status:source.status,rows:source.rows});
  if (task && /تمیز کنم|تمیز کن|نظافت.*کن/.test(text)) actions.push({id:randomUUID(),kind:'task',title:'نظافت آشپزخانه',description:null,due_date:null});
  if (financial) {
    const digits = text.replace(/[۰-۹]/g, digit => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit));
    const match = digits.match(/(\d+(?:\.\d+)?)\s*(هزار|میلیون)?\s*(تومان|ریال)/);
    if (match) proposals.push({id:randomUUID(),kind:'transaction',type:/دریافت|واریز/.test(text) ? 'income' : 'expense',amount:String(Number(match[1]) * (match[2] === 'هزار' ? 1000 : match[2] === 'میلیون' ? 1000000 : 1)),unit:match[3] === 'ریال' ? 'rial' : 'toman',source_text:text,warnings:['account','date'],account_id:null,date:null,category:null});
  }
  const options = [];
  for (const action of actions.filter(action => action.kind === 'meal_entry')) {
    const fact = facts.find(fact => fact.id === action.source_fact);
    const shoppingIds = actions.filter(item => item.kind === 'shopping_item' && fact.ingredients.some(ingredient => fixtureTitle(ingredient.title) === fixtureTitle(item.title))).map(item => item.id);
    options.push({title:fact.status === 'available' ? `برنامه‌ریزی ${action.title} با مواد ثبت‌شده` : fact.status === 'missing' ? `تهیهٔ مواد و برنامه‌ریزی ${action.title}` : `روشن‌کردن مواد لازمِ ${action.title}`,action_ids:[...shoppingIds,action.id]});
  }
  const shoppingIds = actions.filter(action => action.kind === 'shopping_item').map(action => action.id);
  if (shoppingIds.length) options.push({title:'افزودن نیازها به خرید، بدون ثبت هزینه',action_ids:shoppingIds});
  if (!sections.length && !actions.length && !proposals.length) questions.push('چه بخش یا کاری از خانه را بررسی کنیم؟');
  const reportId = randomUUID(), reportToken = randomUUID();
  const answer = food && sections.length ? ['می‌تونیم از غذاها و مواد ثبت‌شدهٔ خونه شروع کنیم؛ جزئیات مقدارهای معلوم و نامعلوم رو پایین می‌بینی.']
    : actions.length ? ['می‌تونیم این کار رو آماده کنیم؛ قبل از ثبت، جزئیاتش رو با هم بررسی می‌کنیم.'] : [];
  const result = {protocol_version:2,report_id:reportId,report_token:reportToken,reference_date:data.today,sections,facts,actions:actions.slice(0,10),options,questions,proposals,unsupported:[],answer,inferences:sections.length || actions.length || proposals.length ? 2 : 1};
  data.assistantReports.set(reportToken,{actor:data.actor.id,result:clone(result)});
  return result;
}
function fixtureAssistantAction(data, path, body, method) {
  if (path === '/assistant/prepare-action' && method === 'POST') {
    const report = data.assistantReports.get(body.report_token);
    if (!report || report.actor !== data.actor.id) return error('AI_REVIEW_INVALID','پیشنهاد نمونه معتبر نیست.',422);
    const candidate = report.result.actions.find(action => action.id === body.action_id);
    if (!candidate) return error('AI_REVIEW_INVALID','تغییر نمونه معتبر نیست.',422);
    let values = {}, summary = {}, expected = {};
    if (candidate.kind === 'shopping_list') {
      if (!body.title?.trim()) return error('AI_DETAILS_REQUIRED','نام لیست را مشخص کنید.',422);
      values = {title:body.title.trim()}; summary = {...values};
    } else if (candidate.kind === 'shopping_item') {
      const list = data.lists.find(list => list.id === body.list_id);
      if (!list || !(Number(body.qty) > 0)) return error('AI_DETAILS_REQUIRED','لیست مقصد و مقدار لازم است.',422);
      values = {title:candidate.title,list_id:list.id,qty:Number(body.qty),unit:body.unit || null}; summary = {...values,destination_title:list.title}; expected.list_title = list.title;
    } else if (candidate.kind === 'task') {
      if (body.assignee_id && !data.members.some(member => member.id === body.assignee_id && member.membership_state === 'active')) return error('INVALID_MEMBER','مسئول معتبر نیست.',422);
      values = {title:candidate.title,description:candidate.description ?? null,due_date:body.due_date ?? null,assignee_id:body.assignee_id ?? null}; summary = {...values};
    } else {
      const dish = data.dishes.find(dish => dish.id === candidate.dish_id);
      if (!dish || !body.due_date || !['breakfast','lunch','dinner'].includes(body.meal_type)) return error('AI_DETAILS_REQUIRED','روز و وعده را مشخص کنید.',422);
      if (data.mealEntries.some(entry => entry.date === body.due_date && entry.meal_type === body.meal_type)) return error('MEAL_SLOT_OCCUPIED','این وعده قبلاً انتخاب شده است.',409);
      values = {dish_id:dish.id,date:body.due_date,meal_type:body.meal_type}; summary = {...values,title:dish.title}; expected.dish_revision = dish.revision;
    }
    const operation = `${report.result.report_id}/${candidate.id}`;
    const operationId = [...data.assistantReviews.values()].find(review => review.operation === operation)?.operation_id ?? randomUUID();
    const token = randomUUID(), review = {operation_id:operationId,kind:candidate.kind,summary,review_token:token,expires_in:900};
    data.assistantReviews.set(token,{...review,operation,actor:data.actor.id,values,expected,expires:Date.now()+900000});
    return response(review);
  }
  if (path.startsWith('/assistant/receipt/') && method === 'GET') {
    const saved = data.assistantReceipts.get(path.split('/').at(-1));
    return saved && saved.actor === data.actor.id ? response({...saved.result,replayed:true}) : error('NOT_FOUND','نتیجهٔ نمونه ثبت نشده است.',404);
  }
  if (path === '/assistant/execute' && method === 'POST') {
    const review = data.assistantReviews.get(body.review_token);
    if (!review || review.actor !== data.actor.id || body.confirmed !== true) return error('AI_REVIEW_INVALID','تأیید مشخص لازم است.',422);
    const hash = JSON.stringify({kind:review.kind,values:review.values,expected:review.expected});
    const saved = data.assistantReceipts.get(review.operation_id);
    if (saved) return saved.hash === hash ? response({...saved.result,replayed:true}) : error('AI_REPLAY_CONFLICT','این تغییر قبلاً با اطلاعات دیگری ثبت شده است.',409);
    if (review.expires < Date.now()) return error('AI_REVIEW_EXPIRED','زمان تأیید گذشته است؛ دوباره بررسی کنید.',409);
    let row, status = 'saved'; const values = review.values;
    if (review.kind === 'shopping_list') {
      row = data.lists.find(list => list.title === values.title);
      if (row) status = 'existing'; else { row = {id:randomUUID(),title:values.title,items:[],revision:1}; data.lists.push(row); }
    } else if (review.kind === 'shopping_item') {
      const list = data.lists.find(list => list.id === values.list_id);
      if (!list || list.title !== review.expected.list_title) return error('AI_CONTEXT_CHANGED','مقصد تغییر کرده است.',409);
      row = list.items.find(item => !item.bought_at && fixtureTitle(item.title) === fixtureTitle(values.title));
      if (row) status = 'existing'; else { row = {id:randomUUID(),...values,price:null,checked:false,bought_at:null,revision:1}; list.items.push(row); }
    } else if (review.kind === 'task') {
      row = {id:randomUUID(),...values,completed:false,revision:1}; data.tasks.push(row);
    } else {
      const dish = data.dishes.find(dish => dish.id === values.dish_id);
      if (!dish || dish.revision !== review.expected.dish_revision || data.mealEntries.some(entry => entry.date === values.date && entry.meal_type === values.meal_type)) return error('AI_CONTEXT_CHANGED','اطلاعات غذا یا وعده تغییر کرده است.',409);
      row = {id:randomUUID(),...values,revision:1}; data.mealEntries.push(row);
    }
    const result = {operation_id:review.operation_id,kind:review.kind,status,entity_id:row.id,replayed:false};
    data.assistantReceipts.set(review.operation_id,{actor:data.actor.id,hash,result:clone(result)});
    return response(result);
  }
  return error('NOT_FOUND','مسیر نمونه وجود ندارد.',404);
}

/** Every unknown endpoint fails locally. Caller must never fall back to a real API. */
export function handlePreviewRequest(session, request) {
  const url = new URL(request.path || '/', 'http://copy-preview.invalid');
  const path = url.pathname.replace(/^\/api\/v1(?=\/|$)/, '') || '/';
  const query = request.query instanceof URLSearchParams ? request.query : new URLSearchParams(request.query || url.search);
  const method = String(request.method || 'GET').toUpperCase(), body = request.body && typeof request.body === 'object' ? request.body : {};
  const data = session.data, mode = session.scenario.mode;
  if (mode === 'assistant-disabled' && /^\/assistant(?:\/|$)/.test(path))
    return error('ASSISTANT_DISABLED', 'دستیار موقتاً غیرفعال است؛ ثبت دستی در دسترس است.', 503);
  if (path === '/household/mutations' && method === 'POST')
    return resourceFixture(session, body, request => handlePreviewRequest(session, request), response, error);
  const savingsResponse = savingsEndpointFixture(session, path, method, body, query, response, error);
  if (savingsResponse) return savingsResponse;
  data.requests.push({ method, path }); if (data.requests.length > 200) data.requests.shift();
  // Display fixtures, not inference: no provider call, persistence, or source-text mutation.
  if (path === '/assistant/preferences' && method === 'PATCH') {
    if (session.guest) return error('UNAUTHORIZED','نشست نمونه لازم است.',401);
    if (mode === 'save-errors') return error('SAVE_FAILED','بازخورد نمونه ذخیره نشد.',422);
    const prefs = data.assistantPreferences ??= {hidden_topics:[],dismissed:[]};
    if(body.reset) {prefs.hidden_topics=[];prefs.dismissed=[];}
    if(Array.isArray(body.hidden_topics)) prefs.hidden_topics=[...body.hidden_topics];
    return response({hidden_topics:prefs.hidden_topics});
  }
  if (path === '/assistant/suggestions/feedback' && method === 'POST') {
    if (session.guest) return error('UNAUTHORIZED','نشست نمونه لازم است.',401);
    if (mode === 'save-errors') return error('SAVE_FAILED','بازخورد نمونه ذخیره نشد.',422);
    const item = data.assistantSuggestionTokens?.get(body.suggestion_token);
    if(!item || item.actor !== data.actor.id) return error('AI_REVIEW_INVALID','پیشنهاد نمونه معتبر نیست.',422);
    const prefs = data.assistantPreferences ??= {hidden_topics:[],dismissed:[]};
    prefs.dismissed.push(item.id); return response({status:'saved'});
  }
  if (path === '/assistant/suggestions' && method === 'GET') {
    if (session.guest) return error('UNAUTHORIZED','نشست نمونه لازم است.',401);
    if (mode === 'errors') return error('SUGGESTIONS_UNAVAILABLE','پیشنهادها دریافت نشدن؛ دوباره امتحان کن.',503);
    const prefs = data.assistantPreferences ??= {hidden_topics:[],dismissed:[]};
    const topics = [{id:'inventory',label:'انبار خانه'},{id:'meals',label:'غذاهای خانه'},{id:'tasks',label:'کارهای خانه'},{id:'shopping',label:'خرید خانه'}];
    const zero = data.inventory.filter(row=>Number(row.quantity)===0), items=[];
    if(zero.length && !prefs.hidden_topics.includes('inventory') && !prefs.dismissed.includes('zero-stock')) {
      const token=randomUUID(); data.assistantSuggestionTokens ??= new Map();
      data.assistantSuggestionTokens.set(token,{actor:data.actor.id,id:'zero-stock'});
      items.push({id:'zero-stock',kind:'grounded',topic:'inventory',label:`خرید ${zero[0].title} رو بررسی کنیم؟`,
        prompt:'موجودی ثبت‌شدهٔ انبار و خریدهای باز رو بررسی کن؛ هنوز چیزی ثبت نکن.',
        evidence:`موجودی ${zero[0].title} توی انبار صفر ثبت شده.`,suggestion_token:token,reference_date:data.today,expires_in:900});
    }
    const examples=topics.filter(item=>!prefs.hidden_topics.includes(item.id)).slice(0,3)
      .map(item=>({id:'starter-'+item.id,kind:'starter',topic:item.id,label:`مثلاً: ${item.label} رو بررسی کن`,prompt:`می‌خوام ${item.label} رو از اطلاعات مجاز بررسی کنیم.`}));
    return response({catalog_revision:'synthetic-catalog',generated_at:new Date().toISOString(),mode:items.length?'grounded':'starter',
      knowledge:data.inventory.length||data.tasks.length?'recorded':'empty',incomplete:mode==='loading',
      suggestions:items.length?items:examples,preferences:{hidden_topics:prefs.hidden_topics},topics,inferences:0},200,{delayMs:mode==='loading'?20000:0});
  }
  if (path === '/assistant/capabilities' && method === 'GET') {
    if (session.guest) return error('UNAUTHORIZED', 'نشست نمونه لازم است.', 401);
    return response(mode === 'errors' ? { status: 'unavailable', protocol_version: null, kinds: [] }
      : { status: 'ready', protocol_version: 2, contextual:true,max_inferences:2,kinds: ['transaction', 'shopping_item', 'task'] });
  }
  if (path === '/assistant/report' && method === 'POST') {
    if (session.guest) return error('UNAUTHORIZED','نشست نمونه لازم است.',401);
    if (mode === 'errors') return error('AI_CONNECTION_FAILED','بررسی نمونه انجام نشد؛ متن باقی مانده است.',502);
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 8000 || Object.keys(body).some(key => key !== 'text')) return error('INVALID_BODY','متن را بررسی کنید.',422);
    return response(fixtureAssistantReport(data,body.text),200,{delayMs:mode === 'loading' ? 20000 : 0});
  }
  if (['/assistant/prepare-action','/assistant/execute'].includes(path) || path.startsWith('/assistant/receipt/')) {
    if (session.guest) return error('UNAUTHORIZED','نشست نمونه لازم است.',401);
    if (mode === 'save-errors' && path === '/assistant/execute') return error('SAVE_FAILED','ثبت نمونه انجام نشد.',422);
    if (mode === 'conflict' && path === '/assistant/execute') return error('AI_CONTEXT_CHANGED','اطلاعات نمونه تغییر کرده است.',409);
    return fixtureAssistantAction(data,path,body,method);
  }
  if (path === '/assistant/analyze' && method === 'POST') {
    if (session.guest) return error('UNAUTHORIZED', 'نشست نمونه لازم است.', 401);
    if (mode === 'errors' || mode === 'save-errors') return error('AI_CONNECTION_FAILED', 'تحلیل نمونه انجام نشد؛ متن باقی مانده است.', 502);
    if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 8000
      || !['auto','finance','shopping','tasks'].includes(body.scope)) return error('INVALID_BODY', 'متن و محدوده را بررسی کنید.', 422);
    const contextual = fixtureAssistantReport(data,body.text);
    const proposals = mode === 'empty' ? [] : [...contextual.proposals, ...contextual.actions.filter(action => ['shopping_item','task'].includes(action.kind)).map(action => ({...action,source_text:body.text,warnings:[],due_date:action.due_date ?? null}))]
      .filter(item => body.scope === 'auto' || item.kind === ({finance:'transaction',shopping:'shopping_item',tasks:'task'})[body.scope]);
    const unsupported = /[؟?]/.test(body.text) ? [{source_text:body.text, reason:'unsupported_question'}] : [];
    return response({ protocol_version:1, reference_date:data.today, proposals, unsupported }, 200,
      { delayMs:mode === 'loading' ? 20000 : 0 });
  }
  if (path === '/sms/assistant/analyze' && method === 'POST') {
    if (mode === 'errors' || mode === 'save-errors') return error('AI_CONNECTION_FAILED', 'تحلیل نمونه انجام نشد؛ دوباره تلاش کنید.', 502);
    const items = body.items;
    if (!Array.isArray(items) || !items.length || items.length > 8
      || items.some(item => typeof item?.raw_text !== 'string' || !item.raw_text.trim() || item.raw_text.length > 8000)) {
      return error('INVALID_INPUT', 'متن نمونه معتبر نیست.', 422);
    }
    const candidates = mode === 'empty' ? [] : items.map((item, sourceIndex) => ({
      event_id: randomUUID(), source_index: sourceIndex, candidate_index: 0, candidate_total: 1,
      raw_text: item.raw_text, type: 'expense', amount: '250000', amount_unit: 'toman',
      category: 'food', date: null, bank: null, account_id: null, account_title: null,
      account_match: null, confidence: 0.9,
    }));
    return response({ candidates }, 200, { delayMs: mode === 'loading' ? 20_000 : 0 });
  }
  if (method === 'OPTIONS') return response(null, 204);
  if (path === '/referrals' && ['GET', 'POST'].includes(method)) {
    const eligible = !['minor', 'missing-birth'].includes(mode);
    const state = session.referrals ??= { eligible, issued: false, code: null, count: 0, confirmed: false,
      can_confirm: eligible && session.scenario.role === 'owner' };
    if (method === 'POST') {
      if (body.action === 'issue' && eligible) Object.assign(state, { issued: true, code: 'KY-ABCDEF123456' });
      else if (body.action === 'revoke') Object.assign(state, { issued: false, code: null, count: 0 });
      else if (body.action === 'confirm' && state.can_confirm && body.code === 'KY-123456ABCDEF')
        Object.assign(state, { confirmed: true, can_confirm: false });
      else if (body.action === 'withdraw') state.confirmed = false;
      else return error('REFERRAL_UNAVAILABLE', 'کد نمونه قابل ثبت نیست.', 409);
    }
    return response({ ...state });
  }
  if (path === '/usage/weekly-consent' && ['GET', 'PUT'].includes(method)) {
    const eligible = !['minor', 'missing-birth'].includes(mode);
    if (method === 'PUT' && eligible) session.weeklyParticipation = body.enabled === true;
    const enabled = eligible && session.weeklyParticipation === true;
    return response({ eligible, enabled, scheduled: enabled });
  }
  if (!['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'].includes(method)) return error('METHOD_NOT_ALLOWED', 'این عملیات در پیش‌نمایش پشتیبانی نمی‌شود.', 405);
  if (path === '/inventory/catalog' && method === 'GET') {
    if (session.guest) return error('UNAUTHORIZED', 'نشست نمونه لازم است.', 401);
    if (mode === 'errors') return error('SERVER', 'فهرست کالاها دریافت نشد.', 503);
    // The UI retains its packaged baseline; only reviewed additions are needed
    // here. These fictional values live solely in this preview session.
    return response(session.publishedCatalog ?? [], 200, { delayMs:mode === 'loading' ? 20_000 : 0 });
  }
  if (path.startsWith('/support/')) {
    if (path === '/support/session' && method === 'GET') return response({ authenticated: session.supportAuthenticated });
    if (path === '/support/login' && method === 'POST') {
      if (mode === 'invalid-login' || mode === 'save-errors') return error('SUPPORT_LOGIN_FAILED', 'نام کاربری یا رمز پشتیبانی درست نیست.', 401);
      session.supportAuthenticated = true; return response({ authenticated: true });
    }
    if (path === '/support/logout' && method === 'POST') { session.supportAuthenticated = false; return response(null, 204); }
    if (!session.supportAuthenticated) return error('SUPPORT_UNAUTHORIZED', 'برای مشاهدهٔ پنل، وارد حساب پشتیبانی شوید.', 401);
    const proposals = session.catalogProposals ??= mode === 'empty' ? [] : [
      { id: id(9900), title: 'نمونه: شویندهٔ تازه', category: 'cleaning', unit: 'بطری', status: 'pending', submitted_at: data.timestamp, reviewed_at: null, published_at:null },
      { id: id(9901), title: 'نمونه: یدکی خانه', category: 'repairs', unit: 'عدد', status: 'approved', submitted_at: data.timestamp, reviewed_at: data.timestamp, published_at:null },
    ];
    if (path === '/support/catalog/review' && method === 'POST') {
      if (mode === 'save-errors' || mode === 'errors') return error('SERVER', 'بررسی پیشنهاد انجام نشد؛ دوباره تلاش کنید.', 503);
      if (mode === 'conflict') return error('SYNC_CONFLICT', 'این پیشنهاد قبلاً بررسی شده است؛ فهرست را تازه کنید.', 409);
      const proposal = proposals.find(item => item.id === body.id);
      if (!proposal) return error('NOT_FOUND', 'پیشنهاد کالا پیدا نشد؛ فهرست را تازه کنید.', 404);
      if (!['approved', 'rejected'].includes(body.status)) return error('INVALID_INPUT', 'وضعیت بررسی معتبر نیست.', 422);
      if ((proposal.published_at || proposal.status === 'rejected') && (proposal.status !== body.status
        || ['title','category','unit'].some(key => key in body && body[key] !== proposal[key]))) return error('SYNC_CONFLICT', 'این پیشنهاد قبلاً بررسی شده است؛ فهرست را تازه کنید.', 409);
      for (const key of ['title','category','unit']) if (key in body) proposal[key] = body[key];
      proposal.status = body.status; proposal.reviewed_at = data.timestamp;
      if (body.status === 'approved') {
        proposal.published_at = data.timestamp;
        const catalog = session.publishedCatalog ??= [];
        if (!catalog.some(item => item.id === proposal.id)) catalog.push({ id:proposal.id, title:proposal.title, group:proposal.category, unit:proposal.unit ?? '', aliases:[], common:false });
      }
      return response(proposal);
    }
    if (method !== 'GET') return error('METHOD_NOT_ALLOWED', 'این عملیات در پیش‌نمایش پشتیبانی نمی‌شود.', 405);
    if (mode === 'errors') return error('SERVER', 'دریافت اطلاعات پنل انجام نشد.', 503);
    const delayMs = mode === 'loading' ? 20_000 : 0;
    if (path === '/support/catalog') {
      const status = query.get('status') || 'pending';
      const filtered = proposals.filter(item => status === 'all' || status === item.status);
      const offset = Number(query.get('offset') || 0), limit = Number(query.get('limit') || 25);
      return response({ items: filtered.slice(offset, offset + limit), total: filtered.length, offset, limit }, 200, { delayMs });
    }
    // Independent fictional metadata, never a serialized member/family object.
    const users = mode === 'empty' ? [] : Array.from({ length: 31 }, (_, index) => ({
      support_code: id(9600 + index), created_at: data.timestamp,
      registration_state: ['registered', 'introduced', 'managed'][index % 3],
      membership_state: ['active', 'pending', 'rejected', 'expired', 'suspended', 'removed'][index % 6],
    })).map(user => ({ ...user,
      registered_at: user.registration_state === 'registered' ? data.timestamp : null,
      last_login_at: user.registration_state === 'registered' && user.membership_state === 'active' ? data.timestamp : null,
      stage: user.registration_state === 'introduced' ? 'registration_required' : user.registration_state === 'managed' ? 'managed_profile'
        : user.membership_state === 'active' ? 'ready' : user.membership_state === 'pending' ? 'approval_pending' : 'inactive',
      attention_reason: user.registration_state === 'introduced' ? 'registration_incomplete' : user.registration_state === 'managed' ? 'managed_profile'
        : user.membership_state === 'active' ? null : user.membership_state === 'pending' ? 'waiting_approval' : user.membership_state,
    }));
    if (path === '/support/users') {
      const code = query.get('code')?.trim(), membership = query.get('membership') || 'all', registration = query.get('registration') || 'all';
      const filtered = users.filter(user => (!code || user.support_code === code)
        && (membership === 'all' || membership === user.membership_state)
        && (registration === 'all' || registration === user.registration_state));
      const offset = Number(query.get('offset') || 0), limit = Number(query.get('limit') || 25);
      return response({ items: filtered.slice(offset, offset + limit), total: filtered.length, offset, limit }, 200, { delayMs });
    }
    if (path === '/support/overview') {
      const days = Number(query.get('days') || 7), registered = users.filter(user => user.registration_state === 'registered');
      return response({ registered: registered.length, introduced: users.filter(user => user.registration_state === 'introduced').length,
        managed: users.filter(user => user.registration_state === 'managed').length,
        awaiting_approval: registered.filter(user => user.membership_state === 'pending').length,
        active: registered.filter(user => user.membership_state === 'active').length, new_registrations: registered.length,
        daily: Array.from({ length: days }, (_, index) => ({ day: dayOffset(data.today, index - days + 1),
          registrations: index === days - 1 ? registered.length : 0 })), checked_at: data.timestamp }, 200, { delayMs });
    }
    if (path === '/support/technical') return response({ api: 'available', database: 'available', sms: 'disabled',
      login_errors: 0, registration_errors: 0, server_errors: 0, measured_hours: 24, checked_at: data.timestamp }, 200, { delayMs });
    if (path === '/support/usage') {
      const modules = ['dashboard','transactions','accounts','budgets','bills','reports','calendar','shopping','inventory','tasks','documents','meals','equipment','vehicles','goals','activities','children','pets','market','settings','notifications'];
      const counters = session.usageCounters ??= modules.map((module,index) => ({ module,
        opens: mode === 'empty' ? 0 : (index % 4) * 12, creates: mode === 'empty' ? 0 : index % 3,
        updates: mode === 'empty' ? 0 : index % 2, completes: mode === 'empty' ? 0 : index % 4, deletes: 0 }));
      const days = Number(query.get('days') || 7);
      return response({ days, modules: counters,
        daily: Array.from({ length: days },(_,index) => ({ day: dayOffset(data.today,index-days+1),
          opens: index === days-1 ? counters.reduce((sum,row)=>sum+row.opens,0) : 0,
          operations: index === days-1 ? counters.reduce((sum,row)=>sum+row.creates+row.updates+row.completes+row.deletes,0) : 0 })),
        records: { transactions: data.transactions.filter(row=>row.repeat==='none').length,
          scheduled_plans: data.transactions.filter(row=>row.repeat!=='none').length,
          open_tasks: data.tasks.filter(row=>!row.completed).length, completed_tasks: data.tasks.filter(row=>row.completed).length,
          shopping_lists: data.lists.length, documents: data.documents.length },
        measured_since: mode === 'empty' ? null : data.timestamp, checked_at: data.timestamp },200,{delayMs});
    }
    return error('PREVIEW_ENDPOINT_UNKNOWN', 'مسیر پیش‌نمایش موجود نیست.', 404);
  }
  if (path === '/usage/open' && method === 'POST') {
    const modules = ['dashboard','transactions','accounts','budgets','bills','reports','calendar','shopping','inventory','tasks','documents','meals','equipment','vehicles','goals','activities','children','pets','market','settings','notifications'];
    if (!modules.includes(body.module) || Object.keys(body).some(key=>key!=='module')) return error('INVALID_INPUT','اطلاعات ارسالی معتبر نیست؛ ورودی‌ها را بررسی کنید.',422);
    const counters = session.usageCounters ??= modules.map(module=>({module,opens:0,creates:0,updates:0,completes:0,deletes:0}));
    counters.find(row=>row.module===body.module).opens += 1;
    return response(null,204);
  }
  if (['minor', 'missing-birth'].includes(mode)) {
    if (/^\/documents(?:\/|$)/.test(path)) return error('DOCUMENT_FORBIDDEN', 'دسترسی به مدارک برای این حساب مجاز نیست.', 403);
    if (/^\/vehicles(?:\/|$)/.test(path) && (!['GET', 'HEAD'].includes(method) || path.endsWith('/services'))) {
      return error('VEHICLE_FORBIDDEN', 'مدیریت خودرو و سابقهٔ سرویس برای این حساب مجاز نیست.', 403);
    }
  }
  if (path === '/auth/config') return response({ otp_enabled: mode === 'otp', password_reset_enabled: true,
    maintenance: mode === 'maintenance', assistant_enabled: mode !== 'assistant-disabled' });
  if (path === '/transactions/transfer-fee' && method === 'GET') {
    const fee = previewTransferFee(query.get('method'), query.get('amount_rial'), Number(query.get('payment_count') ?? 1));
    return fee == null ? error('INVALID_TRANSFER_FEE', 'نوع انتقال را انتخاب کنید.', 422) : response({ fee_rial: fee });
  }
  if (path === '/auth/pre-registered') return response({ pre_registered: mode === 'pre-registered', family_name: mode === 'pre-registered' ? data.family.name : null });
  if (path === '/auth/check-password') return response({ ok: mode !== 'invalid-login' });
  if (path === '/auth/otp/request') return response({ code: '123456' });
  if (path === '/auth/login' || path === '/auth/register') {
    if (mode === 'invalid-login') return error('INVALID_CREDENTIALS', 'شماره موبایل یا رمز عبور اشتباه است.', 401);
    if (mode === 'suspended') return error('MEMBERSHIP_INACTIVE', 'عضویت شما در خانواده فعال نیست.', 403);
    const submittedOtp = path === '/auth/register' ? body.otp_code : body.code;
    if (mode === 'otp' && submittedOtp !== '123456') return error('INVALID_OTP', 'کد واردشده معتبر نیست.', 400);
    if (path === '/auth/register') {
      if (body.member_name) data.actor.name = String(body.member_name);
      if (body.family_name) data.family.name = String(body.family_name);
    }
    const result = actorAuth(session);
    if (path === '/auth/register' && body.referral_adult_consent && body.referral_code === 'KY-123456ABCDEF' && mode !== 'pre-registered') {
      result.body.referral_recorded = true;
      session.referrals = { eligible: true, issued: false, code: null, count: 0, confirmed: true, can_confirm: false };
    }
    if (path === '/auth/login' && ['first-join-login','first-join-empty'].includes(session.scenario.id)) {
      result.body.first_join_login = !session.hasLoggedIn;
      session.hasLoggedIn = true;
    }
    return result;
  }
  if (path === '/auth/feature-access') return response({ version: 1, as_of: new Date().toISOString(), next_change: null,
    features: ['transactions','accounts','budgets','bills','calendar','shopping','inventory','tasks','documents','meals',
      'equipment','vehicles','goals','activities','children','pets','market','assistant'].map(feature => ({ feature, state: 'enabled', notice: {} })) });
  if (path === '/auth/session') return response({ member: data.actor, family: data.family, members: data.members });
  if (path === '/auth/family') return response(data.family);
  if (path === '/auth/members' && method === 'GET') return response(data.members);
  if (path === '/auth/join-requests' && method === 'GET') return managersOnly(session) ? response(data.joinRequests) : error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
  if (/^\/auth\/join-requests\/[^/]+\/(approve|reject)$/.test(path)) {
    if (!managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
    const requestId = path.split('/')[3], join = data.joinRequests.find(item => item.id === requestId), member = data.members.find(item => item.id === join?.member_id);
    if (!join) return error('NOT_FOUND', 'درخواست نمونه یافت نشد.', 404);
    data.joinRequests = data.joinRequests.filter(item => item.id !== requestId);
    if (member) member.membership_state = path.endsWith('/approve') ? 'active' : 'rejected';
    return path.endsWith('/approve') ? response(member) : response({ ok: true });
  }
  if (/^\/auth\/invite\//.test(path)) return mode === 'invite-expired' ? error('INVALID_INVITE', 'لینک دعوت نامعتبر یا منقضی شده است.', 404) : response({ family_name: data.family.name });
  if (path === '/auth/invite') return response({ token: 'copy-preview-invite' });
  if (path === '/auth/accept-invite' || path === '/auth/join') {
    if (mode === 'invite-expired') return error('INVALID_INVITE', 'لینک دعوت نامعتبر یا منقضی شده است.', 404);
    return response({ family_name: data.family.name, state: 'pending', support_code: id(9699) });
  }
  if (['/auth/logout', '/auth/logout-all', '/auth/change-password', '/auth/password-reset/request', '/auth/password-reset/confirm'].includes(path)) return response({ ok: true });
  if (path === '/members/me/home-preferences') {
    if (method === 'GET') return response(data.home);
    if (method === 'PATCH') {
      if (body.revision !== data.home.revision) return error('SYNC_CONFLICT', 'چیدمان شما تغییر کرده است؛ نسخهٔ ذخیره‌شده را بررسی کنید.', 409);
      data.home = { revision: data.home.revision + 1, preferences: clone(body.preferences) }; return response(data.home);
    }
  }
  if (path === '/members/me/support-code' && method === 'GET') return response({ support_code: id(9698) });
  if (path === '/members/me' && method === 'PATCH') { Object.assign(data.actor, clone(body)); return response(data.actor); }
  if (path === '/members/me/theme') { data.actor.theme = body.theme; return response(null, 204); }
  if (path === '/members/me/currency') { data.actor.currency = body.currency; return response(data.actor); }
  if (path === '/family/settings') {
    if (!managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
    const value = Math.max(0, Number(body.budget || 0));
    const total = data.categoryBudgets.reduce((sum, row) => sum + Number(row.amount), 0);
    if (value !== Number(data.family.budget) && (
      (body.expected_budget != null && Number(body.expected_budget) !== Number(data.family.budget)) ||
      (body.expected_budget_total != null && Number(body.expected_budget_total) !== total))) {
      return error('CONFLICT', 'بودجه تغییر کرده است؛ سقف و مجموع دسته‌ها را دوباره بررسی کنید.', 409);
    }
    data.family.budget = value; return response(null, 204);
  }
  if (/^\/members\/[^/]+\/relation$/.test(path)) {
    const member = data.members.find(item => item.id === path.split('/')[2]);
    if (!member) return error('NOT_FOUND', 'عضو نمونه یافت نشد.', 404);
    member.relation = String(body.relation); return response(member);
  }
  if (path === '/notifications/prefs') {
    if (method === 'PATCH') Object.assign(data.prefs, clone(body));
    return response(data.prefs);
  }
  if (path === '/notifications/dismissals' && method === 'POST') { data.prefs.dismissed.push(body.key); return response(null, 204); }
  if (path === '/notifications/openings' && method === 'POST') {
    if (mode === 'errors') return error('SERVER', 'ثبت بازشدن اعلان ناموفق بود.', 503);
    data.prefs.opened = [...new Set([...(data.prefs.opened || []), body.key])];
    return response(null, 204);
  }
  if (path.startsWith('/notifications/dismissals/') && method === 'DELETE') { data.prefs.dismissed = data.prefs.dismissed.filter(key => key !== decodeURIComponent(path.slice('/notifications/dismissals/'.length))); return response(null, 204); }
  if (path === '/events/sync-birthdays') return response(0);
  if (path === '/meals/ingredients/check' && method === 'POST') {
    if (mode === 'errors') return error('SERVER', 'موجودی انبار دریافت نشد.', 503);
    return response(mealIngredientChecks(data, body.ingredients || []), 200, { delayMs: mode === 'loading' ? 20_000 : 0 });
  }
  if (path === '/shopping/offline') return response(offlineSnapshot(data));
  if (path === '/shopping/offline/mutations') {
    if (mode === 'conflict') return error('SYNC_CONFLICT', 'این مورد تغییر کرده است؛ نسخهٔ ذخیره‌شده را بررسی کنید.', 409);
    if (mode === 'save-errors') return error('SERVER', session.errorMessage || 'ذخیرهٔ اطلاعات انجام نشد؛ دوباره تلاش کنید.', 503);
    return offlineMutation(session, body);
  }
  if (delayedPaths.has(path)) {
    if (mode === 'errors') return error('SERVER', session.errorMessage || 'دریافت اطلاعات ممکن نیست؛ دوباره تلاش کنید.', 503);
  }
  if (method !== 'GET' && method !== 'HEAD' && !path.startsWith('/auth/')) {
    if (mode === 'save-errors') return error('SERVER', session.errorMessage || 'ذخیرهٔ اطلاعات انجام نشد؛ دوباره تلاش کنید.', 503);
    if (mode === 'conflict') return error('SYNC_CONFLICT', session.errorMessage || 'این مورد تغییر کرده است؛ نسخهٔ ذخیره‌شده را بررسی کنید.', 409);
  }
  const delayMs = mode === 'loading' && delayedPaths.has(path) ? 20_000 : 0;
  if (path === '/market/prices') return response(marketPrices(data), 200, { delayMs });
  if (path === '/market/stocks') return response({ query: query.get('q') || '', fetched_at: data.timestamp, stale: false, total: 1, results: [{ symbol: 'نمونه', name: 'نمونه: شرکت بورسی', price: 12_000, change_percent: 1.2, close_price: 11_900, close_change_percent: 0.4, volume: 800_000, value: 9e9, trades_count: 800, low: 11_500, high: 12_100, yesterday: 11_860, event_time: '۱۲:۰۰', market: 'نمونه' }] });
  if (path === '/sms/bridge') return method === 'GET' ? response({ token: 'copy-preview-bridge-key', member_id: data.actor.id }) : response('copy-preview-bridge-key');
  if (path === '/sms/senders' && method === 'GET') return response(data.senders);
  if (path === '/sms/numbers') {
    if (method === 'POST') { const number = { id: randomUUID(), member_id: data.actor.id, phone: body.phone, label: body.label || '', verified: false, active: true }; data.numbers.push(number); return response(number, 201); }
    return response(data.numbers);
  }
  if (/^\/sms\/numbers\/[^/]+$/.test(path)) return mutateRow(session, 'numbers', path.split('/')[3], method, body);
  if (/^\/sms\/senders\/[^/]+$/.test(path)) return mutateRow(session, 'senders', path.split('/')[3], method, body);
  if (/^\/sms\/accounts\/[^/]+\/senders$/.test(path) && method === 'POST') {
    const sender = { id: randomUUID(), account_id: path.split('/')[3], sender: body.sender }; data.senders.push(sender); return response(sender, 201);
  }
  if (/^\/sms\/accounts\/[^/]+$/.test(path) && method === 'DELETE') {
    const accountId = path.split('/')[3]; data.senders = data.senders.filter(item => item.account_id !== accountId);
    const account = data.accounts.find(item => item.id === accountId); if (account) account.sms_enabled = false; return response(null, 204);
  }
  const ownSms = item => item.member_id === data.actor.id || !item.member_id && (
    data.accounts.some(account => account.id === item.account_id && account.member_id === data.actor.id)
    || data.actor.role === 'owner' && !item.account_id);
  if (path === '/sms' && method === 'GET') return response(data.sms.filter(item => ownSms(item) && (!query.get('status') || item.status === query.get('status'))));
  if ((path === '/sms' || path === '/sms/ingest') && method === 'POST') {
    const added = [];
    for (const item of body.items || []) {
      const raw = item.raw_text?.trim(), parsed = raw && parseSms(raw);
      if (!parsed || data.sms.some(sms => ownSms(sms) && sms.raw_text === raw)) continue;
      const day = parsed.date;
      const row = newRow(session, { raw_text: raw, bank: parsed.bank, type: parsed.type === 'transfer' ? null : parsed.type, amount: parsed.amount,
        balance: parsed.balance, date: day ? `${day.gy}-${String(day.gm).padStart(2, '0')}-${String(day.gd).padStart(2, '0')}` : null,
        time: parsed.time, received_at: item.received_at ?? null, parser_version: 'deterministic-v2',
        member_id: data.actor.id, status: 'pending', account_id: null, sender: item.sender ?? null, transaction_id: null });
      data.sms.push(row); added.push(row);
    }
    return response(path === '/sms' ? added.length : added);
  }
  if (/^\/sms\/[^/]+\/record$/.test(path) && method === 'POST') {
    const sms = data.sms.find(row => row.id === path.split('/')[2] && ownSms(row));
    if (!sms) return error('NOT_FOUND', 'پیامک یافت نشد.', 404);
    if (sms.status === 'recorded') {
      const stored = data.transactions.find(tx => tx.id === sms.transaction_id);
      return stored ? response(stored) : error('SMS_HISTORY_REVIEW', 'این پیامک قبلاً ثبت شده است؛ سابقه را بررسی کنید.', 409);
    }
    if (sms.status !== 'pending') return error('SMS_NOT_PENDING', 'این پیامک در انتظار ثبت نیست.', 409);
    let tx;
    if (body.existing_transaction_id) {
      if (sms.parser_version != null) return error('SMS_HISTORY_REVIEW', 'بازیابی رسید فقط برای پیامک‌های قدیمی است؛ سابقه را بررسی کنید.', 409);
      tx = data.transactions.find(row => row.id === body.existing_transaction_id && row.member_id === data.actor.id);
      if (!tx || data.sms.some(row => row.transaction_id === tx.id)) return error('SMS_HISTORY_REVIEW', 'سابقه را بررسی کنید.', 409);
    } else {
      const values = body.transaction;
       if (!values?.date || !values.account_id || !['income', 'expense', 'transfer'].includes(values.type)
         || values.type === 'transfer' && (!values.to_account_id || values.to_account_id === values.account_id)) return error('INVALID_TX', 'اطلاعات تراکنش معتبر نیست.', 422);
      const invalid = checkPreviewPayment(session, { ...values, require_available_balance: true });
      if (invalid) return invalid;
      if (values.allocations?.length) return error('ALLOCATION_EXPENSE_ONLY', 'فقط هزینهٔ دستی مجاز است.', 422);
      tx = normalizeCreate(session, 'transactions', { ...values, allocation_excluded: true });
      data.transactions.push(tx); syncPreviewTransferFee(session, tx);
    }
    sms.transaction_id = tx.id; sms.status = 'recorded';
    return response(tx);
  }
  if (/^\/sms\/[^/]+$/.test(path) && method === 'PATCH') {
    const item = data.sms.find(item => item.id === path.split('/')[2] && ownSms(item));
    if (!item) return error('NOT_FOUND', 'پیامک نمونه یافت نشد.', 404);
    if (item.status === 'recorded' && body.status !== 'recorded' || body.status === 'recorded' && item.status !== 'recorded') return error('SMS_RECORD_REQUIRED', 'ثبت پیامک باید همراه با پیوند تراکنش انجام شود.', 409);
    item.status = body.status; return response(null, 204);
  }
  if (/^\/sms\/accounts\/[^/]+\/enabled$/.test(path)) {
    const account = data.accounts.find(item => item.id === path.split('/')[3]); if (!account) return error('NOT_FOUND', 'حساب نمونه یافت نشد.', 404);
    account.sms_enabled = Boolean(body.enabled); return response(account);
  }
  if (path === '/meals/photos' || path.startsWith('/meals/photos/')) {
    const photos = data.mealPhotos ??= new Map();
    if (path === '/meals/photos') return response(Object.fromEntries([...photos].map(([key,row])=>[key,row.revision])));
    const key = path.split('/')[3];
    if (method === 'POST') photos.set(key,{image:body.image,revision:crypto.randomUUID(),mine:true});
    if (method === 'DELETE') { photos.delete(key); return response(null,204); }
    return response(photos.get(key) ?? null);
  }
  if (path === '/meals/dishes' && method === 'GET') return response(data.dishes, 200, { delayMs });
  if (path === '/meals/plan' && method === 'GET') {
    const weekStart = query.get('week_start') || data.today;
    return response({ week_start: weekStart, entries: data.mealEntries.filter(item => item.date >= weekStart && item.date <= dayOffset(weekStart, 6)) }, 200, { delayMs });
  }
  if (path === '/meals/dishes' && method === 'POST') { const dish = newRow(session, { title: body.title, recipe_id:body.recipe_id, ingredients: clone(body.ingredients || []) }); data.dishes.push(dish); return response(dish, 201); }
  if (/^\/meals\/dishes\/[^/]+$/.test(path)) return mutateRow(session, 'dishes', path.split('/')[3], method, body);
  if (path === '/meals/plan/confirm' && method === 'POST') {
    const receipts = session.mealReceipts ??= new Map(), key = data.actor.id + ':' + body.operation_id;
    const fingerprint = JSON.stringify(body), receipt = receipts.get(key);
    if (receipt) return receipt.fingerprint === fingerprint ? response({ ...clone(receipt.result), replayed: true })
      : error('OPERATION_REUSED', 'شناسهٔ این تغییر قبلاً با اطلاعات دیگری استفاده شده است.', 409);
    let dish = body.dish_id ? data.dishes.find(row => row.id === body.dish_id) : null;
    if (body.dish_id && !dish) return error('NOT_FOUND', 'غذا یافت نشد.', 404);
    if (dish && dish.revision !== body.dish_revision) return error('SYNC_CONFLICT', 'مواد غذا تغییر کرده است.', 409);
    const entry = body.entry_id ? data.mealEntries.find(row => row.id === body.entry_id) : null;
    if (body.entry_id && !entry) return error('NOT_FOUND', 'وعده یافت نشد.', 404);
    if (entry && entry.created_by !== data.actor.id && !managersOnly(session)) return error('FORBIDDEN', 'اجازهٔ تغییر وعده را ندارید.', 403);
    if (entry && entry.revision !== body.base_revision) return error('SYNC_CONFLICT', 'وعده تغییر کرده است.', 409);
    if (data.mealEntries.some(row => row.id !== entry?.id && row.date === body.date && row.meal_type === body.meal_type))
      return error('MEAL_SLOT_OCCUPIED', 'برای این وعده قبلاً غذا انتخاب شده است.', 409);
    const checks = mealIngredientChecks(data, dish?.ingredients ?? body.dish?.ingredients ?? []);
    const decisions = new Map((body.decisions ?? []).map(row => [row.key, row]));
    const purchases = [];
    for (const check of checks.filter(row => row.status !== 'available')) {
      const choice = decisions.get(check.key);
      if (!choice || !['available', 'shopping'].includes(choice.action)) return error('MEAL_REVIEW_REQUIRED', 'همهٔ مواد ناموجود را تعیین تکلیف کنید.', 409);
      if (choice.action === 'shopping') {
        if (!Number.isFinite(Number(choice.qty)) || Number(choice.qty) < .01 || Number(choice.qty) > 99999999)
          return error('INVALID_INPUT', 'مقدار خرید را مشخص کنید.', 422);
        purchases.push({ title: check.ingredient.title, qty: Number(choice.qty), unit: choice.unit ?? null });
      }
    }
    const list = data.lists.find(row => row.id === body.list_id);
    if (purchases.length && !list) return error('NOT_FOUND', 'لیست خرید یافت نشد.', 404);
    let added = 0, skipped = 0;
    for (const item of purchases) {
      if (list.items.some(row => !row.bought_at && row.title === item.title)) { skipped++; continue; }
      list.items.push(newRow(session, { list_id: list.id, ...item, checked: false, price: null, bought_at: null,
        bought_by_member_id: null, transaction_id: null, inventory_item_id: null, note: null })); added++;
    }
    if (!dish) { dish = newRow(session, { title: body.dish.title, recipe_id:body.dish.recipe_id, ingredients: checks.map(row => row.ingredient) }); data.dishes.push(dish); }
    const saved = entry ?? newRow(session, { date: body.date, meal_type: body.meal_type, dish_id: dish.id });
    if (entry) { entry.dish_id = dish.id; entry.revision++; } else data.mealEntries.push(saved);
    const result = { entry: saved, dish, replayed: false, added_count: added, skipped_count: skipped };
    receipts.set(key, { fingerprint, result: clone(result) });
    return response(result);
  }
  if (path === '/meals/plan' && method === 'POST') { const entry = newRow(session, { date: body.date, meal_type: body.meal_type, dish_id: body.dish_id }); data.mealEntries.push(entry); return response(entry, 201); }
  if (/^\/meals\/plan\/[^/]+$/.test(path)) return mutateRow(session, 'mealEntries', path.split('/')[3], method, body);
  if (path === '/shopping/lists' && method === 'GET') return response(data.lists);
  if (path === '/shopping/lists' && method === 'POST') { const list = newRow(session, { title: body.title, items: [] }); data.lists.push(list); return response(list, 201); }
  if (/^\/shopping\/lists\/[^/]+$/.test(path)) return mutateRow(session, 'lists', path.split('/')[3], method, body);
  if (/^\/shopping\/lists\/[^/]+\/items$/.test(path) && method === 'POST') {
    const parent = data.lists.find(item => item.id === path.split('/')[3]); if (!parent) return error('NOT_FOUND', 'فهرست نمونه یافت نشد.', 404);
    const item = newRow(session, { list_id: parent.id, qty: 1, unit: null, checked: false, price: null, bought_at: null, bought_by_member_id: null, transaction_id: null, inventory_item_id: null, note: null, ...clone(body) }); parent.items.push(item); return response(item, 201);
  }
  if (/^\/shopping\/items\/[^/]+(?:\/check)?$/.test(path)) {
    const itemId = path.split('/')[3], parent = data.lists.find(list => list.items.some(item => item.id === itemId)), item = parent?.items.find(row => row.id === itemId);
    if (!item) return error('NOT_FOUND', 'قلم نمونه یافت نشد.', 404);
    if (method === 'DELETE') { parent.items = parent.items.filter(row => row.id !== itemId); return response(null, 204); }
    Object.assign(item, clone(body)); item.revision += 1; return response(item);
  }
  if (/^\/shopping\/lists\/[^/]+\/complete$/.test(path)) {
    const list = data.lists.find(item => item.id === path.split('/')[3]); if (!list) return error('NOT_FOUND', 'فهرست نمونه یافت نشد.', 404);
    const receipts = session.tripReceipts ??= new Map(), key = body.operation_id && data.actor.id + ':' + body.operation_id;
    const fingerprint = JSON.stringify({ path, body }), receipt = key && receipts.get(key);
    if (receipt) return receipt.fingerprint === fingerprint ? response({ ...clone(receipt.result), list })
      : error('OPERATION_REUSED', 'شناسهٔ این تغییر قبلاً با اطلاعات دیگری استفاده شده است.', 409);
    const items = list.items.filter(item => item.checked && !item.bought_at);
    if (!items.length) return error('NOTHING_CHECKED', 'هیچ قلمی تیک نخورده است.', 409);
    if (body.item_ids && (body.item_ids.length !== items.length || items.some(item => !body.item_ids.includes(item.id))))
      return error('SHOPPING_CHANGED', 'اقلام سبد تغییر کرده‌اند؛ لیست را تازه کنید و خرید را دوباره بررسی کنید.', 409);
    const record = body.create_transaction !== false;
    let total;
    try { total = record && body.amount != null ? walletCents(body.amount) : items.reduce((sum, item) => sum + walletCents(item.price ?? '0'), 0n); }
    catch { return error('INVALID_AMOUNT', 'مبلغ فاکتور باید عدد صحیح مثبت به ریال باشد.', 422); }
    if (body.amount != null && (total <= 0n || total % 10n !== 0n))
      return error('INVALID_AMOUNT', 'مبلغ فاکتور باید عدد صحیح مثبت به ریال باشد.', 422);
    if (body.transfer_fee_method != null && (!record || total <= 0)) return error('INVALID_TRANSFER_FEE', 'برای ثبت کارمزد، هزینهٔ خرید باید ثبت شود.', 422);
    const values = { member_id: data.actor.id, type: 'expense', category: 'shopping', amount: walletText(total),
      date: body.date || data.today, account_id: body.account_id ?? null, note: list.title,
      transfer_fee_method: body.transfer_fee_method ?? null, require_available_balance: body.require_available_balance ?? false };
    if (record && total > 0) { const invalid = checkPreviewPayment(session, values); if (invalid) return invalid; }
    let transaction = null;
    if (record && total > 0) {
      transaction = normalizeCreate(session, 'transactions', { ...values, allocation_excluded: true }); data.transactions.push(transaction);
      syncPreviewTransferFee(session, transaction);
    }
    for (const item of items) {
      const stock = data.inventory.find(row => row.id === item.inventory_item_id);
      if (stock) stock.quantity = Number(stock.quantity) + Number(item.qty);
    }
    list.items = list.items.filter(item => !items.includes(item));
    const result = { list, total: walletText(total), item_count: items.length, transaction_id: transaction?.id ?? null };
    if (key) receipts.set(key, { fingerprint, result: clone(result) });
    return response(result);
  }
  if (/^\/shopping\/lists\/[^/]+\/ensure-missing$/.test(path)) {
    const list = data.lists.find(item => item.id === path.split('/')[3]); if (!list) return error('NOT_FOUND', 'فهرست نمونه یافت نشد.', 404);
    const added = [], skipped = [];
    for (const ingredient of body.items || []) {
      const found = list.items.find(item => item.title === ingredient.title);
      if (found) skipped.push({ id: found.id, title: found.title });
      else { const item = newRow(session, { list_id: list.id, qty: 1, unit: null, checked: false, price: null, bought_at: null, bought_by_member_id: null, transaction_id: null, inventory_item_id: null, note: null, ...clone(ingredient) }); list.items.push(item); added.push(item); }
    }
    return response({ operation_id: body.operation_id, list_id: list.id, replayed: false, added, skipped, added_count: added.length, skipped_count: skipped.length });
  }
  if (/^\/equipment\/[^/]+\/services$/.test(path)) {
    const equipmentId = path.split('/')[2], equipment = data.equipment.find(item => item.id === equipmentId);
    if (!equipment) return error('NOT_FOUND', 'وسیلهٔ نمونه یافت نشد.', 404);
    if (method === 'GET') return response(data.equipmentServices.filter(item => item.equipment_id === equipmentId));
    const record = newRow(session, { equipment_id: equipmentId, performed_on: body.performed_on, description: body.description, next_due_date: body.next_due_date ?? null });
    data.equipmentServices.push(record); equipment.service_due_date = record.next_due_date; equipment.revision += 1; return response({ equipment, record, replayed: false });
  }
  if (/^\/vehicles\/[^/]+\/services$/.test(path)) {
    const vehicleId = path.split('/')[2], vehicle = data.vehicles.find(item => item.id === vehicleId);
    if (!vehicle) return error('NOT_FOUND', 'خودروی نمونه یافت نشد.', 404);
    if (method === 'GET') return response(data.vehicleServices.filter(item => item.vehicle_id === vehicleId));
    const record = newRow(session, { vehicle_id: vehicleId, performed_on: body.performed_on, description: body.description, performed_odometer: body.performed_odometer,
      next_due_date: body.next_due_date ?? null, next_due_odometer: body.next_due_odometer ?? null, cost_amount: body.cost_amount ?? null, cost_status: body.cost_amount ? 'recorded' : 'none', transaction_id: null });
    if (body.cost_amount) {
      const amount = walletText(walletCents(body.cost_amount));
      const expense = normalizeCreate(session, 'transactions', { amount, source_kind: 'vehicle_service', category: 'transport',
        account_id: body.account_id ?? null, date: record.performed_on, note: record.description,
        allocations: [{ id: randomUUID(), asset_kind: 'vehicle', asset_id: vehicleId, asset_title: vehicle.title, asset_exists: true, amount }] });
      data.transactions.push(expense); record.transaction_id = expense.id;
    }
    data.vehicleServices.push(record); Object.assign(vehicle, { service_due_date: record.next_due_date, service_due_odometer: record.next_due_odometer, odometer: record.performed_odometer, revision: vehicle.revision + 1 });
    return response({ vehicle, record, replayed: false });
  }
  if (/^\/pets\/[^/]+\/care-tasks$/.test(path) && method === 'POST') {
    if (!managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
    const task = normalizeCreate(session, 'tasks', { title: body.title, assignee_id: body.assignee_id, due_date: body.due_date }); data.tasks.push(task);
    const petId = path.split('/')[2]; data.petCare.set(petId, [...(data.petCare.get(petId) || []), task.id]);
    return response({ id: task.id, title: task.title, assignee_id: task.assignee_id, due_date: task.due_date, completed: false, revision: task.revision, can_complete: true }, 201);
  }
  if (/^\/children\/[^/]+$/.test(path) && method === 'GET') {
    const child = data.children.find(item => item.id === path.split('/')[2]); if (!child) return error('NOT_FOUND', 'فرزند نمونه یافت نشد.', 404);
    return response({ child, tasks: data.tasks.filter(item => item.assignee_id === child.id).map(({ id, title, due_date, completed }) => ({ id, title, due_date, completed })),
      activities: data.activities.filter(item => item.participant_ids.includes(child.id)).map(({ id, title, date, location, status }) => ({ id, title, date, location, status })),
      birthday: data.events.find(item => item.for_member_id === child.id) || null });
  }
  if (/^\/pets\/[^/]+$/.test(path) && method === 'GET') {
    const pet = data.pets.find(item => item.id === path.split('/')[2]); if (!pet) return error('NOT_FOUND', 'حیوان نمونه یافت نشد.', 404);
    return response({ pet, care_tasks: data.tasks.filter(item => (data.petCare.get(pet.id) || []).includes(item.id)).map(item => ({ id: item.id, title: item.title, assignee_id: item.assignee_id, due_date: item.due_date, completed: item.completed,
      revision: item.revision, can_complete: managersOnly(session) || item.assignee_id === data.actor.id })), can_create_care: managersOnly(session) });
  }
  if (/^\/tasks\/[^/]+\/complete$/.test(path)) {
    const task = data.tasks.find(item => item.id === path.split('/')[2]); if (!task) return error('NOT_FOUND', 'کار نمونه یافت نشد.', 404);
    Object.assign(task, { completed: Boolean(body.completed), completed_at: body.completed ? data.timestamp : null, completed_by: body.completed ? data.actor.id : null, revision: task.revision + 1 }); return response(task);
  }
  if (/^\/bills\/[^/]+\/(pay|unpay|cancel)$/.test(path) && method === 'POST') {
    const bill = data.bills.find(item => item.id === path.split('/')[2]); if (!bill) return error('NOT_FOUND', 'قبض نمونه یافت نشد.', 404);
    if (path.endsWith('/unpay')) {
      if (bill.state !== 'paid') return error('BILL_NOT_PAID', 'این قبض پرداخت نشده است.', 409);
      if (!managersOnly(session) && bill.paid_by_member_id !== data.actor.id) return error('FORBIDDEN', 'فقط پرداخت‌کننده یا مدیر خانواده می‌تواند پرداخت را برگرداند.', 403);
      data.transactions = data.transactions.filter(transaction => transaction.id !== bill.transaction_id);
      Object.assign(bill, { state: 'unpaid', paid_at: null, paid_by_member_id: null, transaction_id: null });
      return response(bill);
    }
    if (bill.state === 'paid') return error('BILL_ALREADY_PAID', 'این قبض قبلاً پرداخت شده است.', 409);
    if (path.endsWith('/cancel')) { bill.state = 'cancelled'; return response(bill); }
    if (bill.state === 'cancelled') return error('BILL_CANCELLED', 'قبض لغوشده پرداخت نمی‌شود.', 409);
    if (body.account_id && !data.accounts.some(account => account.id === body.account_id)) return error('NOT_FOUND', 'حساب یافت نشد.', 404);
    const transaction = normalizeCreate(session, 'transactions', { member_id: data.actor.id, type: 'expense', amount: bill.amount, allocation_excluded: true,
      category: 'bills', date: body.date || data.today, account_id: body.account_id || null, note: bill.title });
    data.transactions.push(transaction);
    Object.assign(bill, { state: 'paid', paid_at: data.timestamp, paid_by_member_id: data.actor.id, transaction_id: transaction.id });
    return response(bill);
  }
  if (/^\/inventory\/[^/]+\/adjust$/.test(path)) {
    const item = data.inventory.find(item => item.id === path.split('/')[2]); if (!item) return error('NOT_FOUND', 'قلم نمونه یافت نشد.', 404);
    item.quantity = Math.max(0, item.quantity + Number(body.delta || 0)); item.revision += 1; return response(item);
  }
  if (/^\/transactions\/[^/]+\/occurrences$/.test(path)) {
    if (method !== 'POST') return error('METHOD_NOT_ALLOWED', 'این عملیات پشتیبانی نمی‌شود.', 405);
    const transaction = data.transactions.find(item => item.id === path.split('/')[2]);
    if (!transaction || transaction.repeat === 'none' || (!managersOnly(session) && transaction.member_id !== data.actor.id)) return error('NOT_FOUND', 'تراکنش تکرارشونده یافت نشد.', 404);
    const date = new Date(body.due_date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(body.due_date) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== body.due_date) return error('INVALID_DATE', 'تاریخ سررسید نامعتبر است.', 422);
    if (!transaction.handled_occurrences.includes(body.due_date)) transaction.handled_occurrences.push(body.due_date);
    return response(null, 204);
  }
  if (/^\/transactions\/[^/]+\/(recurring|settle)$/.test(path)) {
    const row = data.transactions.find(item => item.id === path.split('/')[2]);
    if (!row || (!managersOnly(session) && row.member_id !== data.actor.id)) return error('NOT_FOUND', 'تراکنش یافت نشد.', 404);
    const action = path.split('/')[3];
    if (action === 'settle' && method === 'POST') {
      const existing = data.transactions.find(item => item.recurring_source_id === row.id && item.recurring_due_date === body.due_date);
      if (existing) return response(existing);
    }
    if (body.revision !== (row.recurring_plan?.revision ?? 0)) return error('RECURRING_CONFLICT', 'برنامهٔ تکرار تغییر کرده؛ اطلاعات را تازه کنید.', 409);
    if (action === 'recurring' && method === 'PATCH') {
      if (row.repeat === 'none' || row.source_kind) return error('NOT_FOUND', 'تراکنش تکرارشونده یافت نشد.', 404);
      if (!validPreviewAmount(body.amount)) return error('INVALID_AMOUNT', 'مبلغ باید بزرگ‌تر از صفر باشد.', 422);
      if (!['none', 'weekly', 'monthly', 'yearly'].includes(body.repeat)) return error('INVALID_REPEAT', 'دورهٔ تکرار نامعتبر است.', 422);
      if (body.repeat !== 'none' && (!validIso(body.start_date) || body.start_date < data.today)) return error('INVALID_DATE', 'موعد بعدی را از امروز به بعد انتخاب کنید.', 422);
      if (body.repeat !== 'none' && (!validIso(body.repeat_end) || body.repeat_end < body.start_date)) return error('INVALID_REPEAT_END', 'تاریخ پایان تکرار پیش از تاریخ تراکنش است.', 422);
      row.recurring_plan = { amount: walletText(walletCents(body.amount)), category: body.category, note: String(body.note ?? '').trim(), start_date: body.start_date, revision: body.revision + 1 };
      row.repeat = body.repeat; row.repeat_end = body.repeat === 'none' ? null : body.repeat_end;
      return response(row);
    }
    if (action === 'settle' && method === 'POST') {
      const pending = previewSchedule(row).filter(due => !row.handled_occurrences.includes(due));
      if (!pending.includes(body.due_date) || (!body.transaction && pending[0] !== body.due_date)) return error('OCCURRENCE_UNAVAILABLE', 'این نوبت دیگر قابل تسویه نیست؛ برنامه را تازه کنید.', 409);
      const source = body.transaction;
      if (source && (source.type !== row.type || source.repeat !== 'none' || !validIso(source.date) || source.date > data.today)) return error('INVALID_OCCURRENCE', 'نوع نوبت و تاریخ پرداخت را بررسی کنید.', 422);
      const plan = row.recurring_plan;
      const values = { member_id: row.member_id, type: row.type, repeat: 'none',
        amount: source?.amount ?? plan?.amount ?? row.amount, category: source?.category ?? plan?.category ?? row.category,
        note: source ? source.note : plan ? plan.note : row.note, date: source?.date ?? data.today, time: source?.time ?? null,
        account_id: source ? source.account_id : body.account_id, to_account_id: source ? source.to_account_id : body.to_account_id,
        subcategory_id: source ? source.subcategory_id : plan && plan.category !== row.category ? null : row.subcategory_id,
        transfer_fee_method: source ? source.transfer_fee_method : row.transfer_fee_method,
        payment_method: source ? source.payment_method : row.payment_method,
        allocations: source?.allocations,
        require_available_balance: true };
      const invalid = checkPreviewPayment(session, values);
      if (invalid) return invalid;
      const payment = normalizeCreate(session, 'transactions', { ...values, recurring_source_id: row.id, recurring_due_date: body.due_date });
      data.transactions.push(payment); syncPreviewTransferFee(session, payment); row.handled_occurrences.push(body.due_date);
      return response(payment);
    }
    return error('METHOD_NOT_ALLOWED', 'این عملیات پشتیبانی نمی‌شود.', 405);
  }
  if (/^\/transactions\/[^/]+\/photos$/.test(path) && method === 'POST') {
    const transaction = data.transactions.find(item => item.id === path.split('/')[2]);
    if (!transaction) return error('NOT_FOUND', 'تراکنش نمونه یافت نشد.', 404);
    const photo = newRow(session, { transaction_id: transaction.id, member_id: data.actor.id, url: body.url, caption: body.caption ?? null });
    transaction.photos.push({ id: photo.id, url: photo.url, caption: photo.caption });
    return response(photo, 201);
  }
  if (/^\/photos\//.test(path)) {
    const photoId = path.split('/')[2];
    const transaction = data.transactions.find(item => item.photos.some(photo => photo.id === photoId));
    const photo = transaction?.photos.find(item => item.id === photoId);
    if (!photo) return error('NOT_FOUND', 'تصویر نمونه یافت نشد.', 404);
    if (method === 'PATCH') photo.caption = body.caption ?? null;
    if (method === 'DELETE') transaction.photos = transaction.photos.filter(item => item.id !== photoId);
    return response(null, 204);
  }
  if (path === '/uploads/avatar' || path === '/uploads/photo') return response({ ok: true, url: '/__copy/sample-image.svg' });
  if (/^\/documents\/[^/]+\/file$/.test(path)) {
    const document = data.documents.find(item => item.id === path.split('/')[2]);
    if (!document) return error('NOT_FOUND', 'سند نمونه یافت نشد.', 404);
    return { status: 200, body: Buffer.from(document.mime_type === 'image/png' ? samplePng : samplePdf),
      headers: { 'Content-Type': document.mime_type, 'Cache-Control': 'no-store' }, raw: true };
  }
  const segments = path.split('/').filter(Boolean), collection = collectionKeys[segments[0]];
  if (segments[0] === 'accounts' && ['balance', 'corrections'].includes(segments[2])) {
    if (mode === 'errors' && method === 'GET' || mode === 'save-errors' && method === 'POST') return error('SERVER', session.errorMessage || 'دریافت یا ثبت اطلاعات ممکن نشد؛ دوباره تلاش کنید.', 503);
    if (mode === 'conflict' && method === 'POST') return error('WALLET_CONFLICT', 'موجودی تغییر کرده است؛ دوباره بررسی کنید.', 409);
    const walletResponse = walletEndpointFixture(session, segments, method, body, response, error);
    if (walletResponse) return { ...walletResponse, delayMs: mode === 'loading' && method === 'GET' ? 20_000 : 0 };
  }
  if (path === '/category-budgets' && method === 'POST') {
    if (!managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
    const existing = data.categoryBudgets.find(item => item.category === body.category);
    const amount = Number(body.amount), previous = Number(existing?.amount ?? 0), cap = Number(data.family.budget);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 999999999999) return error('INVALID_AMOUNT', 'مبلغ بودجه نامعتبر است.', 422);
    const total = data.categoryBudgets.reduce((sum, item) => sum + Number(item.amount), 0);
    const target = body.monthly_cap == null ? cap : Number(body.monthly_cap);
    const same = amount === previous && (body.monthly_cap == null || target === cap);
    if (!same && ((body.expected_amount != null && Number(body.expected_amount) !== previous) ||
      (body.expected_monthly_cap != null && Number(body.expected_monthly_cap) !== cap) ||
      (body.expected_budget_total != null && Number(body.expected_budget_total) !== total))) {
      return error('CONFLICT', 'بودجه تغییر کرده است؛ مقادیر جدید را بررسی و دوباره ذخیره کنید.', 409);
    }
    const checked = [body.monthly_cap, body.expected_amount, body.expected_monthly_cap, body.expected_budget_total].some(value => value != null);
    const projected = total - previous + amount;
    if (checked && target > 0 && projected > target && (projected > total || body.monthly_cap != null)) {
      return error('BUDGET_CAP_EXCEEDED', 'مجموع بودجهٔ دسته‌ها از سقف ماهانه بیشتر می‌شود.', 409);
    }
    if (body.monthly_cap != null) data.family.budget = target;
    if (existing) { existing.amount = amount; return response(existing); }
    const created = { id: randomUUID(), family_id: data.family.id, category: body.category, amount, created_at: new Date().toISOString() };
    data.categoryBudgets.push(created); return response(created);
  }
  if (segments[0] === 'category-budgets' && segments.length === 2 && method === 'DELETE') {
    if (!managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
    const current = data.categoryBudgets.find(item => item.category === segments[1]);
    const expected = url.searchParams.get('expected_amount');
    if (current && expected !== null && Number(current.amount) !== Number(expected)) return error('CONFLICT', 'بودجه تغییر کرده است؛ پیش از حذف، مقدار جدید را بررسی کنید.', 409);
    data.categoryBudgets = data.categoryBudgets.filter(item => item.category !== segments[1]); return response(null, 204);
  }
  if (collection && segments.length === 1) {
    if (collection === 'accounts' && method === 'GET' && query.get('view') === 'transfer-targets') {
      return { ...response(data.accounts.filter(item => item.family_id === data.actor.family_id)
        .map(({ id, family_id, member_id, kind }) => ({ id, family_id, member_id, kind }))), delayMs };
    }
    if (method === 'GET' || method === 'HEAD') return { ...collectionResponse(session, collection), delayMs };
    if (method === 'POST') {
      let createBody = body;
      if (collection === 'accounts') {
        const target = data.members.find(member => member.id === body.member_id && member.membership_state === 'active');
        if (!target) return error('INVALID_MEMBER', 'عضو نامعتبر است.', 422);
        if (target.id !== data.actor.id && !(managersOnly(session) && target.relation === 'فرزند' && body.kind === 'bank')) return error('FORBIDDEN', 'فقط برای خودتان حساب بسازید؛ مدیر می‌تواند برای فرزند حساب اضافه کند.', 403);
      }
      if (collection === 'transactions') {
        createBody = clone(body);
        const invalid = checkPreviewPayment(session, createBody);
        if (invalid) return invalid;
      }
      if (collection === 'bills') {
        const prepared = prepareBill(body);
        if (prepared.status) return prepared;
        createBody = prepared;
      }
      // These endpoints return the existing row on a repeated name, just like ON CONFLICT.
      if (collection === 'customCategories' || collection === 'subcategories') {
        const name = String(body.name ?? '').trim();
        if (!name || name.length > 30) return error('INVALID_CATEGORY', 'نام دسته باید ۱ تا ۳۰ کاراکتر باشد.', 422);
        if (collection === 'customCategories' && !['expense', 'income'].includes(body.type)) return error('INVALID_TYPE', 'نوع دسته نامعتبر است.', 422);
        const parent = String(body.category ?? '').trim();
        if (collection === 'subcategories' && (!parent || parent.length > 60)) return error('INVALID_CATEGORY', 'دستهٔ والد نامعتبر است.', 422);
        const existing = data[collection].find(item => item.name === name
          && (collection === 'customCategories' ? item.type === body.type : item.category === parent));
        if (existing) return response(existing, 201);
        createBody = { ...body, name, ...(collection === 'subcategories' ? { category: parent } : {}) };
      }
      if (['children', 'pets'].includes(collection) && !managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
      const item = normalizeCreate(session, collection, createBody); data[collection].push(item);
      if (collection === 'transactions') syncPreviewTransferFee(session, item);
      return response(item, 201);
    }
  }
  if (collection && segments.length === 2) return mutateRow(session, collection, segments[1], method, body);
  if (path === '/auth/members' && method === 'POST') {
    const member = { ...clone(data.actor), id: randomUUID(), name: body.name, phone: body.phone, role: 'member', status: 'pending', membership_state: 'active', relation: body.relation ?? 'سایر', gender: null, birth_date: null };
    data.members.push(member); return response(member, 201);
  }
  if (/^\/auth\/members\/[^/]+$/.test(path) && method === 'DELETE') { data.members = data.members.filter(item => item.id !== path.split('/')[3]); return response(null, 204); }
  return error('PREVIEW_ENDPOINT_NOT_FOUND', 'این مسیر نمونه در پیش‌نمایش موجود نیست.', 404);
}

function mutateRow(session, key, itemId, method, body) {
  const list = session.data[key], item = list.find(row => row.id === itemId);
  if (!item) return error('NOT_FOUND', 'مورد نمونه یافت نشد.', 404);
  if (method === 'GET' || method === 'HEAD') return response(item);
  if (key === 'accounts' && item.member_id !== session.data.actor.id) return error('NOT_FOUND', 'حساب یافت نشد.', 404);
  if (key === 'transactions' && item.source_kind === 'transfer_fee' && !['GET', 'HEAD'].includes(method)) return error('SOURCE_IMMUTABLE', 'کارمزد همراه انتقال مدیریت می‌شود؛ انتقال اصلی را ویرایش یا حذف کنید.', 422);
  if (key === 'transactions' && item.source_kind === 'wallet_correction' && !['GET', 'HEAD'].includes(method)) return error('SOURCE_IMMUTABLE', 'تراکنش اصلاح موجودی تغییرناپذیر است؛ اصلاح تازه را از کیف پول ثبت کنید.', 409);
  if (body.base_revision !== undefined && item.revision !== body.base_revision) return error('SYNC_CONFLICT', 'این مورد تغییر کرده است؛ نسخهٔ ذخیره‌شده را بررسی کنید.', 409);
  if (['children', 'pets'].includes(key) && !managersOnly(session)) return error('FORBIDDEN', 'فقط مدیر خانواده مجاز است.', 403);
  if (key === 'bills' && item.state === 'paid' && ['DELETE', 'PATCH'].includes(method)) return error('BILL_ALREADY_PAID', 'قبض پرداخت‌شده قابل تغییر نیست؛ ابتدا پرداخت را برگردانید.', 409);
  if (method === 'DELETE') {
    if (key === 'accounts') {
      if (body.confirmation !== item.title) return error('ACCOUNT_CONFIRMATION_REQUIRED', 'برای تأیید حذف، نام حساب را دقیق وارد کنید.', 422);
      if (walletHasCorrections(session.data, itemId) || session.data.transactions.some(row => row.account_id === itemId || row.to_account_id === itemId)) return error('ACCOUNT_IN_USE', 'این حساب سابقهٔ مالی دارد و حذف نمی‌شود؛ سابقهٔ مالی حفظ می‌شود.', 409);
    }
    if (key === 'transactions' && session.data.transactions.some(row => row.recurring_source_id === itemId)) return error('RECURRING_HISTORY_EXISTS', 'این تراکنش نوبت تسویه‌شده دارد؛ تکرار را متوقف کنید تا سابقه حفظ شود.', 409);
    if (key === 'customCategories' && session.data.transactions.some(transaction => transaction.category === itemId)) {
      return error('CATEGORY_IN_USE', 'این دسته در تراکنش‌ها به‌کار رفته و حذف نمی‌شود.', 409);
    }
    if (key === 'customCategories') {
      const subcategoryIds = new Set(session.data.subcategories.filter(subcategory => subcategory.category === itemId).map(subcategory => subcategory.id));
      session.data.subcategories = session.data.subcategories.filter(subcategory => subcategory.category !== itemId);
      session.data.categoryBudgets = session.data.categoryBudgets.filter(budget => budget.category !== itemId);
      for (const transaction of session.data.transactions) if (subcategoryIds.has(transaction.subcategory_id)) transaction.subcategory_id = null;
    }
    if (key === 'subcategories') for (const transaction of session.data.transactions) {
      if (transaction.subcategory_id === itemId) transaction.subcategory_id = null;
    }
    session.data[key] = list.filter(row => row.id !== itemId);
    if (key === 'transactions') session.data.transactions = session.data.transactions.filter(row => row.transfer_fee_for_id !== itemId);
    if (key === 'transactions') for (const bill of session.data.bills) {
      if (bill.transaction_id === itemId) bill.transaction_id = null;
    }
    return response(null, 204);
  }
  if (method === 'PATCH' || method === 'POST') {
    const values = clone(body); delete values.base_revision; delete values.operation_id;
    if (key === 'accounts') {
      if (values.initial_balance != null && walletCents(values.initial_balance) !== walletCents(item.initial_balance)) return error('BALANCE_CORRECTION_REQUIRED', 'موجودی را از مسیر اصلاح موجودی تغییر دهید.', 409);
      if ((values.card_number ?? null) !== item.card_number && !values.confirm_card_change) return error('ACCOUNT_CONFIRMATION_REQUIRED', 'تغییر شماره کارت را تأیید کنید.', 422);
      delete values.confirm_card_change; delete values.member_id; delete values.kind;
    }
    if (key === 'transactions') {
      if (values.transfer_fee_method === undefined) values.transfer_fee_method = ['expense','transfer'].includes(values.type) ? item.transfer_fee_method : null;
      if (values.payment_method === undefined) values.payment_method = values.type === 'expense' ? item.payment_method : null;
      const invalid = checkPreviewPayment(session, values, item);
      if (invalid) return invalid;
      values.amount = walletText(walletCents(values.amount));
    }
    if (key === 'bills') {
      const prepared = prepareBill(values);
      if (prepared.status) return prepared;
      Object.assign(item, prepared); return response(item);
    }
    // AccountUpdate uses null to preserve the stored opening balance.
    if (key === 'accounts' && values.initial_balance == null) delete values.initial_balance;
    if (key === 'accounts' && values.initial_balance != null) values.initial_balance = walletText(walletCents(values.initial_balance));
    Object.assign(item, values, { revision: (item.revision || 0) + 1 });
    if (key === 'transactions') syncPreviewTransferFee(session, item);
    return response(item);
  }
  return error('METHOD_NOT_ALLOWED', 'این عملیات در پیش‌نمایش پشتیبانی نمی‌شود.', 405);
}

function validIso(value) {
  const date = new Date(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
const persianCalendar = new Intl.DateTimeFormat('en-u-ca-persian', { timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' });
function persianParts(date) {
  const parts = Object.fromEntries(persianCalendar.formatToParts(date).map(part => [part.type, Number(part.value)]));
  return [parts.year, parts.month, parts.day];
}
function persianIso(year, month, day) {
  const target = year * 10000 + month * 100 + day;
  let lo = Math.floor(Date.UTC(year + 621, 0, 1) / 86400000), hi = Math.floor(Date.UTC(year + 622, 11, 31) / 86400000);
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2), [y, m, d] = persianParts(new Date(mid * 86400000));
    if (y * 10000 + m * 100 + d <= target) lo = mid; else hi = mid - 1;
  }
  return new Date(lo * 86400000).toISOString().slice(0, 10);
}
function previewSchedule(row) {
  if (row.repeat === 'none') return [];
  const start = row.recurring_plan?.start_date ?? row.date, [year, month, day] = persianParts(new Date(start));
  const dates = [];
  for (let n = row.recurring_plan?.start_date ? 0 : 1; n <= 1200; n++) {
    const index = year * 12 + month - 1 + n;
    const due = row.repeat === 'weekly' ? new Date(Date.parse(start) + n * 7 * 86400000).toISOString().slice(0, 10)
      : row.repeat === 'monthly' ? persianIso(Math.floor(index / 12), index % 12 + 1, day) : persianIso(year + n, month, day);
    if (row.repeat_end && due > row.repeat_end) break;
    dates.push(due);
  }
  return dates;
}
function validPreviewAmount(value) {
  try { const cents = walletCents(value); return cents > 0n && cents <= 99999999999900n; }
  catch { return false; }
}
function previewRialAmount(value) {
  const cents = walletCents(value);
  return cents % 10n === 0n ? (cents / 10n).toString() : null;
}
function checkPreviewPayment(session, values, replacing) {
  const { data } = session;
  if (!managersOnly(session) && values.member_id !== data.actor.id) return error('FORBIDDEN', 'نمی‌توانید تراکنش را به عضو دیگری نسبت دهید.', 403);
  if (!validPreviewAmount(values.amount)) return error('INVALID_AMOUNT', 'مبلغ باید بزرگ‌تر از صفر باشد.', 422);
  if (replacing?.source_kind === 'vehicle_service') {
    if (values.allocations) return error('SOURCE_IMMUTABLE', 'سهم سرویس قفل است.', 422);
    values.allocations = replacing.allocations.map(share => ({ ...share, amount: values.amount }));
  } else if (values.allocations?.length) {
    if (values.type !== 'expense' || values.allocation_excluded || replacing?.allocation_excluded || (values.repeat ?? 'none') !== 'none')
      return error('ALLOCATION_EXPENSE_ONLY', 'فقط هزینهٔ دستی مجاز است.', 422);
    if (['minor', 'missing-birth'].includes(session.scenario.mode)) return error('ALLOCATION_FORBIDDEN', 'دسترسی ندارید.', 403);
    const shares = new Map();
    let total = 0n;
    for (const { asset_kind, asset_id, amount } of values.allocations) {
      const assets = asset_kind === 'vehicle' ? data.vehicles : asset_kind === 'equipment' ? data.equipment : [];
      const asset = assets.find(row => row.id === asset_id), key = `${asset_kind}:${asset_id}`;
      if (!asset) return error('ALLOCATION_ASSET_NOT_FOUND', 'دارایی یافت نشد.', 422);
      if (shares.has(key) || !validPreviewAmount(amount)) return error('INVALID_ALLOCATION', 'سهم نامعتبر است.', 422);
      total += walletCents(amount);
      shares.set(key, { id: randomUUID(), asset_id, asset_kind, asset_title: asset.title, asset_exists: true, amount: walletText(walletCents(amount)) });
    }
    if (total !== walletCents(values.amount)) return error('INVALID_ALLOCATION', 'جمع سهم‌ها درست نیست.', 422);
    values.allocations = [...shares.values()];
  } else if (!values.allocations && replacing?.allocations?.length && walletCents(values.amount) !== walletCents(replacing.amount)) {
    return error('ALLOCATION_REVIEW_REQUIRED', 'سهم‌ها را بازبینی کنید.', 422);
  }
  const account = data.accounts.find(item => item.id === values.account_id);
  if (!values.account_id && values.require_available_balance && data.accounts.some(item => item.member_id === data.actor.id)) return error('ACCOUNT_REQUIRED', 'حساب پرداخت یا دریافت را انتخاب کنید.', 422);
  if (values.account_id && (!account || account.member_id !== (replacing && managersOnly(session) ? replacing.member_id : data.actor.id))) return error('ACCOUNT_FORBIDDEN', 'فقط حساب‌های خودتان قابل انتخاب‌اند.', 403);
  if (values.type === 'transfer' && (!account || values.to_account_id === account.id || !data.accounts.some(item => item.id === values.to_account_id))) return error('INVALID_TRANSFER', 'انتقال به حساب مبدأ و مقصد متفاوت نیاز دارد.', 422);
  const method = values.transfer_fee_method;
  if (values.payment_method != null && (values.type !== 'expense' || !['card','online','bank_transfer'].includes(values.payment_method))) return error('INVALID_PAYMENT_METHOD', 'روش پرداخت هزینه را انتخاب کنید.', 422);
  if (['card','online'].includes(values.payment_method) && method != null) return error('INVALID_TRANSFER_FEE', 'پرداخت با کارت یا آنلاین کارمزد انتقال ندارد.', 422);
  const rial = previewRialAmount(values.amount);
  const fee = method == null ? 0 : previewTransferFee(method, rial);
  if (method != null && (!['expense','transfer'].includes(values.type) || account?.kind !== 'bank'
    || (values.type === 'transfer' && data.accounts.find(item => item.id === values.to_account_id)?.kind !== 'bank')
    || method === 'paya_group' || fee == null || rial == null)) return error('INVALID_TRANSFER_FEE', 'نوع انتقال را انتخاب کنید.', 422);
  if (account && (values.require_available_balance || method != null) && values.type !== 'income') {
    const authoritative = walletBalanceFixture(data, account);
    const balance = walletLedger(data, account, replacing) + walletCents(authoritative.discrepancy);
    if (balance < walletCents(values.amount) + BigInt(fee) * 10n) return error('INSUFFICIENT_BALANCE', 'موجودی حساب برای این پرداخت کافی نیست.', 409);
  }
  return null;
}

// Fictional, offline preview only; production uses the authoritative Python calculator.
function previewTransferFee(method, rial, count = 1) {
  if (rial == null || !/^\d+$/.test(String(rial)) || typeof rial === 'number' && !Number.isSafeInteger(rial)) return null;
  const amount = BigInt(rial);
  if (amount <= 0n || amount > 9999999999990n) return null;
  const min = (a, b) => a < b ? a : b, max = (a, b) => a > b ? a : b;
  if (method === 'internal') return 0;
  if (method === 'card_to_card') return Number(11000n + 3500n * ((max(0n, amount - 10000000n) + 9999999n) / 10000000n));
  if (method === 'paya') return Number(min(120000n, max(4000n, (amount + 5000n) / 10000n)));
  if (method === 'satna') return Number(min(500000n, (amount + 2500n) / 5000n));
  if (method === 'pol') return Number(max(8000n, (amount + 2500n) / 5000n));
  if (method === 'paya_group' && Number.isSafeInteger(count) && count > 0) return 24000 + 2400 * count;
  return null;
}
function syncPreviewTransferFee(session, parent) {
  const { data } = session;
  parent.transfer_fee_rial = parent.transfer_fee_method == null ? null : previewTransferFee(parent.transfer_fee_method, previewRialAmount(parent.amount));
  const fee = data.transactions.find(row => row.transfer_fee_for_id === parent.id);
  if (!parent.transfer_fee_rial) {
    if (fee) data.transactions = data.transactions.filter(row => row.id !== fee.id);
    return;
  }
  let tag = data.subcategories.find(row => row.category === 'finance' && row.name === 'کارمزد انتقال');
  if (!tag) { tag = newRow(session, { category: 'finance', name: 'کارمزد انتقال' }); data.subcategories.push(tag); }
  const values = { member_id: parent.member_id, account_id: parent.account_id, to_account_id: null, type: 'expense',
    category: 'finance', subcategory_id: tag.id, amount: walletText(BigInt(parent.transfer_fee_rial) * 10n), date: parent.date, time: parent.time,
    note: null, repeat: 'none', source_kind: 'transfer_fee', transfer_fee_for_id: parent.id };
  if (fee) Object.assign(fee, values);
  else data.transactions.push(normalizeCreate(session, 'transactions', values));
}

function prepareBill(body) {
  const title = String(body.title ?? '').trim();
  if (!['electricity', 'water', 'gas', 'internet', 'phone', 'charge', 'other'].includes(body.kind)) return error('INVALID_INPUT', 'نوع قبض نامعتبر است.', 422);
  if (!title || title.length > 120) return error('INVALID_INPUT', 'عنوان قبض باید ۱ تا ۱۲۰ کاراکتر باشد.', 422);
  try { const cents = walletCents(body.amount); if (cents <= 0n || cents > 999999999999999n) throw new Error(); }
  catch { return error('INVALID_AMOUNT', 'مبلغ قبض نامعتبر است.', 422); }
  const date = new Date(body.due_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.due_date) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== body.due_date) return error('INVALID_DATE', 'تاریخ سررسید نامعتبر است.', 422);
  const values = { kind: body.kind, title, amount: walletText(walletCents(body.amount)), due_date: body.due_date, note: String(body.note ?? '').trim() || null };
  for (const key of ['bill_no', 'payment_no']) {
    const value = String(body[key] ?? '').replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776)).replace(/\s/g, '');
    if (value && (!/^\d+$/.test(value) || value.length > 40)) return error('INVALID_INPUT', 'شناسهٔ قبض باید فقط رقم و حداکثر ۴۰ کاراکتر باشد.', 422);
    values[key] = value || null;
  }
  return values;
}
