import { isAppError } from "@/shared/lib/appError";

export type OnlineSummarySource = "documents" | "equipment" | "vehicles" | "goals" | "activities" | "notificationState" | "membership";
export interface SummaryFailure {
  source: OnlineSummarySource;
  reason: "network" | "session" | "permission" | "configuration" | "limit" | "unavailable";
}

// Preserve only a known classification. Never retain error messages, response
// bodies, credentials, member IDs or server-provided free text in diagnostics.
export function summaryFailure(source: OnlineSummarySource, error: unknown): SummaryFailure {
  if (!isAppError(error)) return { source, reason: "unavailable" };
  const configured = ["DOCUMENTS_NOT_CONFIGURED", "EQUIPMENT_NOT_CONFIGURED", "VEHICLES_NOT_CONFIGURED",
    "GOALS_NOT_CONFIGURED", "ACTIVITIES_NOT_CONFIGURED"];
  const reason = error.code === "NETWORK" ? "network"
    : error.code === "SESSION_EXPIRED" || error.status === 401 ? "session"
      : error.code === "FORBIDDEN" || error.status === 403 ? "permission"
        : configured.includes(error.serverCode ?? "") ? "configuration"
          : error.code === "TOO_MANY_ATTEMPTS" || error.status === 429 ? "limit" : "unavailable";
  return { source, reason };
}

export const SUMMARY_SOURCE_LABELS: Record<OnlineSummarySource, string> = {
  documents: "اسناد خانه", equipment: "وسایل خانه", vehicles: "خودروها", goals: "اهداف و آرزوها",
  activities: "برنامه‌های خانواده", notificationState: "وضعیت اعلان‌ها", membership: "درخواست‌های عضویت",
};

export const SUMMARY_FAILURE_LABELS: Record<SummaryFailure["reason"], string> = {
  network: "ارتباط برقرار نشد؛ اتصال اینترنت را بررسی کنید.",
  session: "نشست معتبر نیست؛ دوباره وارد شوید.",
  permission: "دسترسی به این بخش برای حساب فعلی مجاز نیست.",
  configuration: "این بخش روی سرور آماده نیست؛ مدیر سامانه باید آن را بررسی کند.",
  limit: "درخواست‌ها زیاد شده‌اند؛ کمی بعد دوباره تلاش کنید.",
  unavailable: "دریافت اطلاعات این بخش انجام نشد؛ دوباره تلاش کنید.",
};
