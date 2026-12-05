/* خطای استاندارد اپ — همه خطاهای لایه‌ها به این شکل تبدیل می‌شوند */

export type AppErrorCode =
  | "NETWORK"
  | "CONFLICT"
  | "SERVER"
  | "SESSION_EXPIRED"
  | "OTP_API_ONLY"
  | "TOO_SOON"
  | "TOO_MANY_ATTEMPTS"
  | "PHONE_EXISTS"
  | "INVALID_OTP"
  | "INVALID_INVITE"
  | "NO_MEMBER"
  | "INVALID_MEMBER"
  | "INVALID_TX"
  | "INVALID_ACCOUNT"
  | "INVALID_HOLDING"
  | "INVALID_SMS"
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "FEATURE_DISABLED"
  | "FEATURE_READ_ONLY"
  | "CATEGORY_IN_USE"
  | "CANNOT_REMOVE_OWNER"
  | "NOT_CONFIGURED"
  | "UNKNOWN";

export class AppError extends Error {
  readonly code: AppErrorCode;
  status?: number;
  serverCode?: string;

  constructor(code: AppErrorCode, message: string) {
    super(message);
    this.name = "AppError";
    this.code = code;
  }
}

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
