import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NotificationCenterFeature } from "./NotificationCenterFeature";
import type { NotificationsModel, OnlineSummaryState } from "../model/useNotificationsModel";
import type { TxFormModel } from "@/features/transaction-form";

const state = vi.hoisted(() => ({ loading: false, incomplete: false }));
vi.mock("@/app/providers/AppProvider", () => ({ useApp: () => ({
  txs: [], events: [], cur: "تومان", customCategories: [], bills: [], tasks: [], member: { id: "fixture-member" },
  homeDataStatus: state, refreshData: vi.fn(),
}) }));

function render(summary: OnlineSummaryState) {
  const m: NotificationsModel = {
    list: [], count: 0, canRefresh: true, open: true, setOpen: vi.fn(), busy: null, dismiss: vi.fn(), reload: vi.fn(),
    opened: new Set(), markOpened: vi.fn(), joinRequests: [], documents: [], equipment: [], vehicles: [], goals: [], activities: [],
    onlineSummaryState: summary,
  };
  return renderToStaticMarkup(createElement(NotificationCenterFeature, {
    m, form: {} as TxFormModel, joinRequests: [], onOpenJoinRequests: vi.fn(), onOpenBills: vi.fn(),
    onOpenInventory: vi.fn(), onOpenTasks: vi.fn(), onOpenDocuments: vi.fn(), onOpenEquipment: vi.fn(), onOpenVehicles: vi.fn(),
  }));
}

describe("notification empty/error/loading truthfulness", () => {
  beforeEach(() => { state.loading = false; state.incomplete = false; });
  it("shows empty only after successful summary and base-data reads", () => {
    expect(render({ loading: false, failedSources: [] })).toContain("فعلاً یادآوری‌ای ندارید.");
    state.incomplete = true;
    const markup = render({ loading: false, failedSources: [] });
    expect(markup).not.toContain("فعلاً یادآوری‌ای ندارید.");
    expect(markup).toContain("دریافت اطلاعات پایهٔ خانه کامل نشده است");
  });
  it("shows the failing source and safe reason instead of a false empty result", () => {
    const markup = render({ loading: false, failedSources: ["documents"], failures: [{ source: "documents", reason: "configuration" }] });
    expect(markup).toContain("اسناد خانه");
    expect(markup).toContain("این بخش روی سرور آماده نیست");
    expect(markup).not.toContain("فعلاً یادآوری‌ای ندارید.");
    expect(markup).toContain('role="alert"');
  });
  it("does not claim no reminders while either base or summary is loading", () => {
    expect(render({ loading: true, failedSources: [] })).not.toContain("فعلاً یادآوری‌ای ندارید.");
    state.loading = true;
    expect(render({ loading: false, failedSources: [] })).not.toContain("فعلاً یادآوری‌ای ندارید.");
  });
});
