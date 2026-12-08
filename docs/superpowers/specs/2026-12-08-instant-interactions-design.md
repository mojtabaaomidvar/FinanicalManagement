# KY-037 — معماری اصلاح یکپارچهٔ ثبت و تعامل

مبنا: منبع نصب‌شدهٔ۰٫۲۵٫۱، `d49ef0b`. دستور مالک، تحلیل پیش از کد و سپس اجرای بدون تأیید
تکراری است؛ این سند تصمیم اجرایی داخل همان دامنه است. انتشار/نصب و مرحلهٔ بعدی KY-005 جدا هستند.

## مسئله و گزینه‌ها

فرانت React۱۸/TypeScript، context داده در AppProvider، use case و repository و یک RestClient؛
بک‌اند FastAPI/SQLAlchemy/PostgreSQL با RLS خانواده/عضو. مبلغ string Decimal/BigInt در کلاینت و
Decimal در سرور است؛ پایهٔ ذخیره تومان با حداکثر۲اعشار. تبدیل schema پول ضروری نیست.

گزینهٔ انتخاب‌شده: گسترش موتور encrypted outbox موجود خرید/انبار/کار با قرارداد versioned و
adapter منابع مجاز. صف feature جدا، snapshot مالی بدون مجوز، تغییر source_kind به منشأ SMS و
موفقیت جعلی قبل از persistence رد می‌شوند. جایگزینی کل state یا replication همهٔ DB نیز
بازنویسی غیرضروری و پرریسک است. قواعد خدمت اصلی در سرور و Domain باقی می‌مانند.

## داده، صف و ریسک

- همان SecureStorage/IndexedDB/AES-GCM، actor/family scope، generation و token binding و
  قفل state و delivery مجزا؛ یک outbox و runner صفحه/worker. memory fallback حق پذیرفتن write ندارد.
- قرارداد تازه فقط عملیات عادیِ اجازه‌داده‌شده را به صف می‌برد؛ validate محلی و commit رمز‌شده
  قبل از بستن فرم و notify، projection فوری و pending با دادهٔ اصلی قابل بازیابی.
- Receipt سرور و business write یک commit. request hash و operation ID ثابت؛ mutation
  retry/lost reply همان شناسه را نگه می‌دارد. revision یا fingerprint نسخهٔ دیده‌شده برای update/delete؛
  نتیجهٔ متعارض روی سرور overwrite نمی‌شود. dependent writes و چند تب serialized.
- mutation adapter از همان services/schema/permission اصلی مصرف می‌کند. سرویس‌های دارای commit
  در transactionِ میزبان با Session(join_transaction_mode="rollback_only") اجرا می‌شوند تا commit
  داخلی، receipt را جدا نکند؛ failure هر دو را rollback می‌کند. این رفتار با PostgreSQL واقعی تست می‌شود.
- retry فقط شبکه/۵xx موقت با attempts/nextAttemptAt پایدار و exponential backoff؛ auth تا login،
  policy/۴xx/conflict تا بازبینی متوقف. pending payload هرگز بی‌صدا پاک یا خودکار به کاربر دیگر منتقل نمی‌شود.
- پرداخت/انتقال واقعی بانکی در محصول وجود ندارد؛ ثبت دفتر مالی با pending صریح وارد صف می‌شود.
  اصلاح موجودی، کیف/هدف خانوادگی، حق دسترسی/عضویت، پرداخت وابسته به مانده/کارمزدِ تأییدنشده و
  حذف غیرقابل‌بازگشت، مسیر تأیید/receipt حساس خود را حفظ می‌کنند؛ «ثبت محلی» تأیید سرور نیست.
- حذف عمدی نشست، همان سیاست پاک‌سازی رمز‌شده را حفظ می‌کند؛ صف هنگام انقضای نشست قابل بازیابی
  برای همان actor می‌ماند. در cache صرفاً projection مجاز منابع و فیلدهای لازم، نه tokenهای ثانویه/رمز/role.

## پول و ورود تراکنش

- conversion و parser دقیق از presentation جدا: ورودی و ویرایش و export خام تغییر داده نمی‌دهند.
  نمایش تومان با BigInt به صحیح نزدیک‌تر و نیمه‌ها دور از صفر؛ ریال ×۱۰ دقیق. نمونهٔ۱۰۰۵ریال
  طبق پاسخ مالک۱۰۱تومان است. گردکردن جمع پس از aggregate، نه هر ردیف پیش از جمع.
- یک method selector برای هزینه/درآمد/انتقال، سپس همان TransactionForm. SMS panel ابتدای آن،
  parser قطعی موجود، مقدار/تاریخ/ساعت/حساب فقط پیش‌نویس قابل اصلاح؛ عملیات ذخیره همان transaction use case.
- پیوند SMS و ضدتکرارِ recipient/body موجود بازاستفاده می‌شود؛ جدول تراکنش SMS یا فرم مالی دوم
  ساخته نمی‌شود. inbox خودکار قدیمی باید از همان draft mapping و final write مصرف کند.
- backend source_kind سیستم ثابت؛ metadata منشأ ورودی جدا از آن و سوابق نامعلوم حدسی MANUAL نمی‌شوند.

## Viewport و Modal

- useMobileViewport تنها listener مرکزی، RAF برای تجمیع resize/scroll، CSS variable مستقیم و
  React state فقط برای تغییر وضعیت keyboard؛ zoom از keyboard تشخیص جدا دارد.
- مقدار بلند iOS نصب‌شدهٔ قبلاً اندازه‌گیری‌شده حفظ؛ visible viewport برای sheet و keyboard
  مستقل از بوم نصب‌شده. عدم reset page/state/focus با resize؛ data-dependent key تازه ساخته نمی‌شود.
- Modal مشترک header/footer بیرون از scroller محتوا و min-height:0 در زنجیرهٔ flex؛ انطباق فرم‌های
  legacy در همان component و قرارداد مشترک، بدون per-screen CSS fix. background scroll مقید.
- مرکزی‌ترین reveal فقط scroller نزدیک فیلد را به اندازهٔ لازم جابه‌جا می‌کند؛ listener assistant
  همگرا و scrollIntoView متعارض حذف؛ focus trap/back LIFO و return preventScroll محفوظ.
- فونت input حداقل۱۶ و zoom آزاد، safe area و تم/شیشه/گوشه‌ها/فاصله‌های موجود حفظ.

## نور تب

دو semantic token مخصوص bulb/glow در theme موجود: روشن سفید، تیرهFFD54F؛ تنها رنگ پرتو/چراغ
عوض می‌شود. active text/icon، موقعیت/هندسه/transition و ربات و ساختار nav ثابت.

## ترتیب اجرا و آزمون

۱. پول نمایش/ویرایش با تست منفی، نیمه، بزرگ و round-trip دقیق ورودی.
۲. shared viewport/modal و theme glow با unit و browser ایزوله، portrait/landscape/zoom/focus.
۳. method/draft/SMS و ضدتکرار از خدمت اصلی؛ مرورگر هر۳نوع و payload/hash مستقل.
۴. گسترش queue/backend atomic receipts و یک resource در هر گام؛ سپس سایر عادی‌ها؛ real PostgreSQL
برای commit/lost reply/concurrency/conflict/actor/policy و migration compatibility.
۵. integration app projection و reload/offline/online/backoff/storage failure، modal close بعد از commit.
۶. typecheck/test/build/copy و lint اگر پروژه command داشته باشد؛ گزارش واقعی محیط/باقی‌مانده.
۷. مرحلهٔ۵بانک KY-005 تنها پس از تکمیل همین پروژه؛ بدون استنباط deployment یا اتمام تست سخت‌افزار.

Context7 quota به‌صورت صریح شکست خورد؛ retry نمی‌شود. اسناد رسمی SQLAlchemy۲٫۰ و MDN
VisualViewport دریافت شدند. راهنمای React در کاتالوگ skill برای۱۹بود؛ API۱۹ استفاده نمی‌شود.
گوشی واقعی/iOS/Safari hardware اکنون در دسترس نیست؛ شبیه‌سازی یا binary WebKit جای آن گزارش نمی‌شود.
