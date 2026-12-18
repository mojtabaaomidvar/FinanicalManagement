import { AppPage } from "@/shared/ui/AppPage";
import { ROUTE_THEMES } from "@/shared/ui/sectionThemes";
/* صفحه گزارش‌ها */

import { MonthlyReportPanelWidget } from "@/widgets/monthly-report-panel";

export function ReportsPage() {
  return (
    <AppPage className="page active">
      <header className="app-header">
        <div className="header-title">
          <h1>{ROUTE_THEMES.reports.title}</h1>
          <p>تحلیل مالی خانواده</p>
        </div>
      </header>
      <div className="content">
        <MonthlyReportPanelWidget />
      </div>
    </AppPage>
  );
}
