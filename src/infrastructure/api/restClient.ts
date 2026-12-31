/* کلاینت REST — تنها نقطهٔ خروج درخواست به بک‌اند اختصاصی (فاز ۹).
   جایگزین seam rpc() در httpClient.ts می‌شود (که بازنشسته شد).

   ویژگی‌ها:
   - مبدأ واحد از shared/config/apiUrl (بدون مسیر دوگانه/سنجش/پروکسی).
   - هدر Authorization: Bearer به‌صورت خودکار از TokenProvider تزریق می‌شود؛ متدهای
     احراز boot (validateSession/logout/…) می‌توانند توکن را صریح override کنند.
   - HTTPS اجباری (به‌جز localhost و مسیر نسبی هم‌مبدأ).
   - نرمال‌سازی خطا: «کد error» مقدم بر «پیام message» خوانده می‌شود (رفع یافتهٔ فاز ۷)؛
     UNAUTHORIZED/INVALID_TOKEN → SESSION_EXPIRED تا ورود دوباره راه بیفتد.
   هیچ fetch مستقیمی خارج از این فایل مجاز نیست. */

import { API_URL } from "@/shared/config/apiUrl";
import { announceDenial } from "@/shared/lib/featureGate";
import { validAccess } from "@/shared/lib/featurePolicy";
import { isSupportHost } from "@/shared/config/support";
import { AppError, type AppErrorCode } from "@/shared/lib/appError";
import type { TokenProvider } from "@/infrastructure/repositories/sessionRepository";

const RUN_TIMEOUT_MS = 15000;

/* ── نگاشت کد خطای بک‌اند → AppError (کد + پیام فارسی کنترل‌شده) ──
   بک‌اند پاسخ خطا را به شکل {"error": <کد>, "message": <پیام فارسی>} می‌فرستد. اینجا روی
   «کد» تطبیق می‌دهیم (نه پیام). کدهای نگاشت‌نشده به پیام فارسی خود سرور با کد عمومی
   SERVER سقوط می‌کنند؛ پس حتی کد ناشناخته هم پیام درست نشان می‌دهد. UI فعلی فقط روی
   NETWORK/TOO_SOON/INVALID_OTP بر اساس .code شاخه می‌زند؛ بقیه صرفاً .message را نشان می‌دهند. */
const REST_ERROR_MAP: {
  re: RegExp;
  code: AppErrorCode;
  msg: string;
  /* پیامِ سرور را مقدم بدار (msg فقط پشتیبانِ حالتی است که سرور پیام نفرستد).
     برای کدهایی لازم است که یک کد، چند علتِ متفاوت دارد و سرور خودش دقیق‌تر
     می‌داند کدام‌یک رخ داده — نگاشتِ ثابتِ این‌سو ناچار دروغ می‌گفت. */
  keepServerMsg?: true;
}[] = [
  { re: /^ALLOCATION_FORBIDDEN$/, code: "FORBIDDEN", msg: "فقط اعضای بزرگسال و فعال می‌توانند سهم هزینه‌ها را مدیریت کنند." },
  { re: /^ALLOCATION_EXPENSE_ONLY$/, code: "SERVER", msg: "فقط هزینهٔ دستی را می‌توانید بین خودروها و وسایل تقسیم کنید." },
  { re: /^INVALID_ALLOCATION$/, code: "SERVER", msg: "برای هر خودرو یا وسیله یک سهم مثبت وارد کنید. جمع سهم‌ها باید با مبلغ هزینه برابر باشد." },
  { re: /^ALLOCATION_ASSET_NOT_FOUND$/, code: "SERVER", msg: "خودرو یا وسیلهٔ انتخابی دیگر در دسترس نیست. سهم آن را حذف کنید یا به مورد دیگری بدهید." },
  { re: /^ALLOCATION_REVIEW_REQUIRED$/, code: "SERVER", msg: "مبلغ هزینه تغییر کرده است. سهم‌ها را دوباره بررسی کنید." },
  { re: /^FEATURE_DISABLED$/, code: "FEATURE_DISABLED", msg: "این بخش موقتاً توسط مدیر سامانه غیرفعال شده است؛ اطلاعات قبلی حفظ می‌شود." },
  { re: /^FEATURE_READ_ONLY$/, code: "FEATURE_READ_ONLY", msg: "این بخش موقتاً فقط‌خواندنی است؛ تغییر شما هنوز روی سرور اعمال نشده است." },
  { re: /^MAINTENANCE$/, code: "MAINTENANCE", msg: "خانه‌یار در حال نگهداری است؛ کمی بعد دوباره تلاش کنید." },
  { re: /^ASSISTANT_DISABLED$/, code: "ASSISTANT_DISABLED", msg: "دستیار موقتاً غیرفعال است؛ ثبت دستی در دسترس است." },
  { re: /^RUNTIME_UNAVAILABLE$/, code: "RUNTIME_UNAVAILABLE", msg: "وضعیت سرویس موقتاً در دسترس نیست؛ کمی بعد دوباره تلاش کنید." },
  { re: /^(SYNC_CONFLICT|OFFLINE_CONFLICT|OPERATION_REUSED|OPERATION_CONFLICT|WALLET_CONFLICT|MEAL_SLOT_OCCUPIED|MEAL_REVIEW_REQUIRED|DISH_IN_USE)$/, code: "CONFLICT", msg: "این مورد تغییر کرده است؛ نسخهٔ سرور را بررسی کنید.", keepServerMsg: true },
  // نشست: UNAUTHORIZED/INVALID_TOKEN هم به SESSION_EXPIRED نگاشته می‌شوند تا ورود دوباره راه بیفتد
  {
    re: /SESSION_EXPIRED|UNAUTHORIZED|INVALID_TOKEN/,
    code: "SESSION_EXPIRED",
    msg: "نشست منقضی شده — لطفاً دوباره وارد شوید",
  },
  {
    re: /INVALID_CREDENTIALS/,
    code: "SERVER",
    msg: "شماره موبایل یا رمز عبور اشتباه است",
  },
  {
    re: /WEAK_PASSWORD/,
    code: "SERVER",
    msg: "رمز عبور باید حداقل ۸ کاراکتر باشد",
  },
  {
    re: /TOO_SOON/,
    code: "TOO_SOON",
    msg: "کد قبلاً ارسال شده — یک دقیقه صبر کنید",
  },
  {
    /* یک کد، دو علتِ متفاوت: (الف) قفلِ حسابِ ۱۵دقیقه‌ای بر اثرِ رمزِ اشتباه، و
       (ب) سقفِ نرخِ ۶۰ثانیه‌ایِ per-IP روی مسیرهای عمومی. پیامِ ثابتِ قبلی
       («۱۵ دقیقه بعد») برای حالتِ دوم غلط بود — کاربری که هیچ تلاشِ ناموفقی
       نداشته، «تلاش ناموفق زیاد» می‌دید. سرور برای هر دو حالت پیامِ دقیق دارد. */
    re: /TOO_MANY_ATTEMPTS/,
    code: "TOO_MANY_ATTEMPTS",
    msg: "درخواست‌ها زیاد بوده — کمی بعد دوباره تلاش کنید",
    keepServerMsg: true,
  },
  {
    re: /PHONE_EXISTS/,
    code: "PHONE_EXISTS",
    msg: "این شماره قبلاً ثبت‌نام کرده است",
  },
  {
    re: /INVALID_OTP/,
    code: "INVALID_OTP",
    msg: "کد وارد شده صحیح نیست یا منقضی شده",
  },
  {
    re: /INVALID_INVITE/,
    code: "INVALID_INVITE",
    msg: "لینک دعوت نامعتبر یا منقضی شده است",
  },
  { re: /NO_MEMBER/, code: "NO_MEMBER", msg: "کاربری با این شماره یافت نشد" },
  {
    re: /INVALID_MEMBER/,
    code: "INVALID_MEMBER",
    msg: "عضو انتخاب‌شده معتبر نیست",
  },
  {
    re: /CANNOT_REMOVE_OWNER/,
    code: "CANNOT_REMOVE_OWNER",
    msg: "مدیر خانواده قابل حذف نیست",
  },
  {
    re: /OWNER_RELATION_FIXED/,
    code: "FORBIDDEN",
    msg: "نسبت مدیر خانواده تغییر نمی‌کند — نسبت‌ها نسبت به او سنجیده می‌شوند",
  },
  { re: /FORBIDDEN/, code: "FORBIDDEN", msg: "اجازه انجام این کار را ندارید" },
  {
    re: /INVALID_(TYPE|AMOUNT|CATEGORY|DATE)/,
    code: "INVALID_TX",
    msg: "اطلاعات تراکنش معتبر نیست",
  },
  { re: /INVALID_TIME/, code: "INVALID_TX", msg: "ساعت انتخاب‌شده معتبر نیست" },
  {
    re: /REPEAT_END_REQUIRED/,
    code: "INVALID_TX",
    msg: "تراکنش تکرارشونده باید تاریخ پایان داشته باشد",
  },
  {
    re: /INVALID_REPEAT_END/,
    code: "INVALID_TX",
    msg: "تاریخ پایان تکرار باید بعد از تاریخ تراکنش باشد",
  },
  { re: /INVALID_REPEAT/, code: "INVALID_TX", msg: "دوره تکرار معتبر نیست" },
  {
    re: /INVALID_TRANSFER/,
    code: "INVALID_TX",
    msg: "برای انتقال، حساب مبدأ و مقصد (متفاوت) را انتخاب کنید",
  },
  {
    re: /INVALID_SUBCATEGORY/,
    code: "INVALID_TX",
    msg: "زیردسته انتخاب‌شده معتبر نیست",
  },
  { re: /INVALID_STATUS/, code: "INVALID_TX", msg: "وضعیت پیامک معتبر نیست" },
  {
    re: /EVENT_DUPLICATE/,
    code: "INVALID_TX",
    msg: "این رویداد قبلاً ثبت شده است",
  },
  { re: /INVALID_EVENT/, code: "INVALID_TX", msg: "اطلاعات رویداد معتبر نیست" },
  {
    re: /INVALID_RELATION|EMPTY_RELATION/,
    code: "INVALID_TX",
    msg: "نسبت با مدیر خانواده را انتخاب کنید",
  },
  { re: /INVALID_NAME/, code: "INVALID_TX", msg: "نام واردشده معتبر نیست" },
  {
    re: /INVALID_THEME/,
    code: "INVALID_TX",
    msg: "پوستهٔ انتخاب‌شده معتبر نیست",
  },
  {
    re: /INVALID_CURRENCY/,
    code: "INVALID_TX",
    msg: "واحد پول انتخاب‌شده معتبر نیست",
  },
  {
    re: /INVALID_TITLE/,
    code: "INVALID_ACCOUNT",
    msg: "نام کارت/حساب معتبر نیست (حداکثر ۴۰ کاراکتر)",
  },
  {
    re: /INVALID_CARD/,
    code: "INVALID_ACCOUNT",
    msg: "شماره کارت باید ۱۶ رقم باشد",
  },
  {
    re: /EMPTY_ACCOUNT/,
    code: "INVALID_ACCOUNT",
    msg: "برای حساب بانکی، شماره کارت ۱۶ رقمی الزامی است",
  },
  { re: /INVALID_KIND/, code: "INVALID_ACCOUNT", msg: "نوع حساب معتبر نیست" },
  {
    re: /INVALID_INITIAL_BALANCE/,
    code: "INVALID_ACCOUNT",
    msg: "موجودی اولیه معتبر نیست",
  },
  {
    re: /INVALID_ACCOUNT_ID/,
    code: "INVALID_ACCOUNT",
    msg: "حساب انتخاب‌شده معتبر نیست",
  },
  {
    re: /BANK_MISMATCH/,
    code: "INVALID_ACCOUNT",
    msg: "شماره کارت با بانک انتخاب‌شده هم‌خوانی ندارد",
  },
  // دارایی‌های بازاری. نام کد سرور عمداً INVALID_HOLDING_KIND است نه
  // INVALID_KIND، چون کد دومی بالاتر به دامنهٔ «حساب» گرفته شده و mapError
  // روی نخستین تطبیق برمی‌گردد؛ هم‌نامی یعنی پیام «نوع حساب…» برای دارایی.
  {
    re: /INVALID_HOLDING_KIND/,
    code: "INVALID_HOLDING",
    msg: "نوع دارایی معتبر نیست",
  },
  // INVALID_QUANTITY عمداً نگاشته نشده: سرور چهار پیام متفاوت می‌دهد (خالی،
  // نامعتبر، صفر، بیش از حد) و نگاشتن همه به یک جملهٔ عمومی، دقیق‌ترین پیام را
  // از کاربر می‌گیرد. بدون نگاشت، همان متن فارسی سرور با کد SERVER می‌رسد.
  {
    re: /CATEGORY_IN_USE/,
    code: "CATEGORY_IN_USE",
    msg: "این دسته در تراکنش‌های ثبت‌شده به‌کار رفته و حذف نمی‌شود",
  },
  {
    re: /IMAGE_TOO_LARGE/,
    code: "SERVER",
    msg: "حجم تصویر بیش از حد مجاز است",
  },
  { re: /INVALID_IMAGE/, code: "SERVER", msg: "تصویر انتخاب‌شده معتبر نیست" },
  {
    re: /SERVER_NOT_CONFIGURED/,
    code: "SERVER",
    msg: "ذخیره‌سازی فایل روی سرور پیکربندی نشده است",
  },
  { re: /NOT_FOUND/, code: "NOT_FOUND", msg: "مورد یافت نشد" },
  {
    re: /OTP_API_ONLY/,
    code: "OTP_API_ONLY",
    msg: "ارسال پیامک تنظیم نشده است",
  },
];

function isLocalHost(): boolean {
  return (
    typeof location !== "undefined" &&
    /^(localhost|127\.0\.0\.1)/.test(location.hostname)
  );
}

/** HTTPS اجباری؛ استثناها: مسیر نسبی هم‌مبدأ (شمای صفحه را می‌گیرد) و اجرای محلی. */
function assertHttps(url: string): void {
  if (url.startsWith("/")) return; // نسبی: هم‌مبدأ
  if (url.startsWith("https://")) return;
  if (isLocalHost()) return; // توسعهٔ محلی: http مجاز
  throw new AppError("SERVER", "اتصال باید رمزنگاری‌شده (HTTPS) باشد");
}

/** پیام خطای شبکه — در اجرای محلی راهنمایی دقیق‌تر (تنظیم VITE_API_URL). */
function networkFailMessage(): string {
  return isLocalHost()
    ? "اتصال به سرور ممکن نیست — بک‌اند را اجرا کنید یا VITE_API_URL را در ‎.env.local‎ تنظیم کنید"
    : "اتصال به سرور ممکن نیست — اینترنت خود را بررسی کنید";
}

// A quick reconnect during session lookup must not revive an earlier confirmation.
export async function getOnlineToken(provider: TokenProvider) {
  const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline()) throw new AppError("NETWORK", networkFailMessage());
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  if (typeof window !== "undefined") window.addEventListener("offline", interrupt);
  try {
    const token = await provider.getToken();
    if (interrupted || offline()) throw new AppError("NETWORK", networkFailMessage());
    return token;
  } finally {
    if (typeof window !== "undefined") window.removeEventListener("offline", interrupt);
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function mapError(code: string, message: string, status: number): AppError {
  const probe = code || message; // کد را مقدم می‌گیریم؛ اگر کدی نبود، روی پیام هم می‌سنجیم
  for (const m of REST_ERROR_MAP) {
    if (m.re.test(probe)) {
      // keepServerMsg: پیامِ سرور دقیق‌تر است (یک کد، چند علت) → همان را نشان بده
      return new AppError(m.code, m.keepServerMsg && message ? message : m.msg);
    }
  }
  // کد نگاشت‌نشده ولی پیام فارسی سرور موجود → همان پیام با کد عمومی SERVER
  if (message) return new AppError("SERVER", message);
  return new AppError("SERVER", `خطا در ارتباط با سرور (${status})`);
}

function notifyRuntimeError(code: AppErrorCode): void {
  if (typeof window === "undefined") return;
  if (code === "MAINTENANCE" || code === "RUNTIME_UNAVAILABLE") {
    window.dispatchEvent(new Event("khaneyar:maintenance"));
  } else if (code === "ASSISTANT_DISABLED") {
    window.dispatchEvent(new Event("khaneyar:assistant-disabled"));
  }
}

async function parseResponse<T>(res: Response, interactiveWrite = false): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      /* بدنهٔ غیر-JSON (مثلاً صفحهٔ خطای پروکسی) */
    }
  }
  if (!res.ok) {
    const body = data as { error?: string; message?: string; access?: unknown } | null;
    const code = typeof body?.error === "string" ? body.error : "";
    const message = typeof body?.message === "string" ? body.message : "";
    const error = mapError(code, message, res.status);
    error.status = res.status;
    error.serverCode = code;
    if (res.status === 503 && (code === "FEATURE_DISABLED" || code === "FEATURE_READ_ONLY") && validAccess(body?.access) && body.access.state !== "enabled") {
      if (body.access.notice.message) error.message = body.access.notice.message;
      if (interactiveWrite) announceDenial(body.access);
    }
    notifyRuntimeError(error.code);
    throw error;
  }
  // ۲۰۴/بدنهٔ خالی → null (سازگار با مصرف‌کننده‌های void)
  return data as T;
}

export interface ReqOpts {
  /** A multi-step receipt or protected operation must retain direct server confirmation. */
  serverConfirmation?: boolean;
  /** Opaque editable DTO version captured when a form was opened. Never sent as HTTP options. */
  expectedResource?: Record<string, unknown>;
  /** override توکن؛ نبود این کلید = گرفتن خودکار از TokenProvider، مقدار null = بدون هدر Authorization. */
  bearer?: string | null;
  /** مهلت سفارشی (میلی‌ثانیه) — مثلاً برای آپلود تصویر بزرگ‌تر از پیش‌فرض. */
  timeoutMs?: number;
  /** Sensitive resources such as documents must bypass the browser HTTP cache. */
  cache?: RequestCache;
}

/** Independent operator cookie, with no access to the household TokenProvider. */
export async function supportRequest<T>(path: string, body?: unknown): Promise<T> {
  if (!/^\/(session|login|logout|overview|users|technical|usage|catalog)(\?|$)/.test(path)
    && path !== "/catalog/review") {
    throw new AppError("SERVER", "مسیر پشتیبانی معتبر نیست.");
  }
  const url = (isSupportHost() ? "/api/v1" : API_URL) + "/support" + path;
  assertHttps(url);
  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method: body === undefined ? "GET" : "POST",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, RUN_TIMEOUT_MS);
  } catch {
    throw new AppError("NETWORK", "ارتباط با پنل پشتیبانی برقرار نشد. دوباره تلاش کنید.");
  }
  return parseResponse<T>(response);
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** کلاینت REST که همهٔ مخازن از آن استفاده می‌کنند. یک نمونه در container ساخته می‌شود. */
export class RestClient {
  readonly localFirst: boolean = false;
  constructor(private readonly tokenProvider: TokenProvider) {}

  async changes(signal: AbortSignal): Promise<Response> {
    const url = API_URL + "/household/changes";
    assertHttps(url);
    const token = await this.tokenProvider.getToken();
    if (!token || signal.aborted) throw new DOMException("Aborted", "AbortError");
    const response = await fetch(url, { signal, cache: "no-store", credentials: "omit",
      headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}`, "X-Khaneyar-Money-Contract": "decimal-v1" } });
    if (!response.ok) await parseResponse<never>(response);
    return response;
  }

  get<T>(path: string, opts?: ReqOpts): Promise<T> {
    return this.request<T>("GET", path, undefined, opts);
  }

  post<T>(path: string, body?: unknown, opts?: ReqOpts): Promise<T> {
    return this.request<T>("POST", path, body, opts);
  }

  patch<T>(path: string, body?: unknown, opts?: ReqOpts): Promise<T> {
    return this.request<T>("PATCH", path, body, opts);
  }

  put<T>(path: string, body?: unknown, opts?: ReqOpts): Promise<T> {
    return this.request<T>("PUT", path, body, opts);
  }

  del<T>(path: string, opts?: ReqOpts, body?: unknown): Promise<T> {
    return this.request<T>("DELETE", path, body, opts);
  }

  postForm<T>(path: string, body: FormData, opts?: ReqOpts): Promise<T> {
    return this.request<T>("POST", path, body, { ...opts, cache: "no-store" });
  }

  async getBlob(path: string, opts?: ReqOpts): Promise<Blob> {
    const res = await this.send("GET", path, undefined, { ...opts, cache: "no-store" }, "*/*");
    if (!res.ok) await parseResponse<never>(res);
    try {
      return await res.blob();
    } catch {
      throw new AppError("NETWORK", networkFailMessage());
    }
  }

  private async request<T>(
    method: Method,
    path: string,
    body: unknown,
    opts?: ReqOpts,
  ): Promise<T> {
    return parseResponse<T>(await this.send(method, path, body, opts), method !== "GET" && !opts?.bearer);
  }

  private async send(
    method: Method,
    path: string,
    body: unknown,
    opts?: ReqOpts,
    accept = "application/json",
  ): Promise<Response> {
    const url = API_URL + path;
    assertHttps(url);

    const hasBearerOverride = opts !== undefined && "bearer" in opts;
    const token = hasBearerOverride
      ? ((opts as ReqOpts).bearer ?? null)
      : opts?.serverConfirmation ? await getOnlineToken(this.tokenProvider) : await this.tokenProvider.getToken();

    if (opts?.serverConfirmation && typeof navigator !== "undefined" && navigator.onLine === false) {
      throw new AppError("NETWORK", networkFailMessage());
    }

    const multipart = body instanceof FormData;
    const headers: Record<string, string> = {
      Accept: accept,
      "X-Khaneyar-Money-Contract": "decimal-v1",
    };
    if (body !== undefined && !multipart) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = `Bearer ${token}`;

    let res: Response;
    try {
      res = await fetchWithTimeout(
        url,
        {
          method,
          headers,
          body: multipart ? body : body !== undefined ? JSON.stringify(body) : undefined,
          cache: opts?.cache,
        },
        opts?.timeoutMs ?? RUN_TIMEOUT_MS,
      );
    } catch {
      throw new AppError("NETWORK", networkFailMessage());
    }
    return res;
  }
}
