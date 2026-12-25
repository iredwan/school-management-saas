"use client";

import { useTranslations } from "next-intl";
import type {
  AttendanceReport,
  FeeReport,
  ResultReport,
  StudentReport,
} from "@sms/contracts/reports";
import { Button } from "@/components/ui/button";

function Pagination({
  page,
  pageSize,
  total,
  onPage,
}: {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onPage: (page: number) => void;
}) {
  const t = useTranslations();
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = total === 0 ? 0 : Math.min(total, page * pageSize);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
      <p aria-live="polite">
        {t("reports.preview.showing", { from, to, total })}
      </p>
      {totalPages > 1 ? (
        <div className="flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            {t("reports.preview.previous")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => onPage(page + 1)}
          >
            {t("reports.preview.next")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function TotalsLine({ children }: { readonly children: string }) {
  return (
    <p className="rounded-md bg-surface-2 px-3 py-2 text-sm font-medium text-text">
      {children}
    </p>
  );
}

function TableShell({
  headers,
  children,
}: {
  readonly headers: readonly string[];
  readonly children: React.ReactNode;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-surface-2 text-xs uppercase tracking-wide text-text-muted">
          <tr>
            {headers.map((header) => (
              <th
                key={header}
                scope="col"
                className="whitespace-nowrap px-3 py-2"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

export function StudentReportTable({
  data,
  page,
  onPage,
}: {
  readonly data: StudentReport;
  readonly page: number;
  readonly onPage: (page: number) => void;
}) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-3">
      <TotalsLine>
        {t("reports.totals.students", { count: data.totals.students })}
      </TotalsLine>
      <TableShell
        headers={[
          t("reports.columns.studentCode"),
          t("reports.columns.fullName"),
          t("reports.columns.class"),
          t("reports.columns.section"),
          t("reports.columns.status"),
          t("reports.columns.guardianPhone"),
        ]}
      >
        {data.items.map((row) => (
          <tr key={row.studentId}>
            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
              {row.studentCode}
            </td>
            <td className="px-3 py-2 font-medium text-text">{row.fullName}</td>
            <td className="px-3 py-2">{row.className ?? "—"}</td>
            <td className="px-3 py-2">{row.sectionName ?? "—"}</td>
            <td className="px-3 py-2">{row.status}</td>
            <td className="px-3 py-2">{row.guardianPhone ?? "—"}</td>
          </tr>
        ))}
      </TableShell>
      <Pagination
        page={page}
        pageSize={data.pageSize}
        total={data.totalItems}
        onPage={onPage}
      />
    </div>
  );
}

export function AttendanceReportTable({
  data,
  page,
  onPage,
}: {
  readonly data: AttendanceReport;
  readonly page: number;
  readonly onPage: (page: number) => void;
}) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-3">
      <TotalsLine>
        {t("reports.totals.attendance", {
          sessions: data.totals.sessions,
          present: data.totals.present,
          absent: data.totals.absent,
          late: data.totals.late,
          excused: data.totals.excused,
          percentage: data.totals.percentage,
        })}
      </TotalsLine>
      <TableShell
        headers={[
          t("reports.columns.studentCode"),
          t("reports.columns.fullName"),
          t("reports.columns.class"),
          t("reports.columns.section"),
          t("reports.columns.sessions"),
          t("reports.columns.present"),
          t("reports.columns.absent"),
          t("reports.columns.late"),
          t("reports.columns.excused"),
          t("reports.columns.percentage"),
        ]}
      >
        {data.items.map((row) => (
          <tr key={row.studentId}>
            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
              {row.studentCode}
            </td>
            <td className="px-3 py-2 font-medium text-text">{row.fullName}</td>
            <td className="px-3 py-2">{row.className ?? "—"}</td>
            <td className="px-3 py-2">{row.sectionName ?? "—"}</td>
            <td className="px-3 py-2">{row.sessions}</td>
            <td className="px-3 py-2">{row.present}</td>
            <td className="px-3 py-2">{row.absent}</td>
            <td className="px-3 py-2">{row.late}</td>
            <td className="px-3 py-2">{row.excused}</td>
            <td className="px-3 py-2">{row.percentage}%</td>
          </tr>
        ))}
      </TableShell>
      <Pagination
        page={page}
        pageSize={data.pageSize}
        total={data.totalItems}
        onPage={onPage}
      />
    </div>
  );
}

export function FeeReportTable({
  data,
  page,
  onPage,
}: {
  readonly data: FeeReport;
  readonly page: number;
  readonly onPage: (page: number) => void;
}) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-3">
      <TotalsLine>
        {t("reports.totals.fees", {
          invoiced: data.totals.invoiced,
          paid: data.totals.paid,
          outstanding: data.totals.outstanding,
        })}
      </TotalsLine>
      <TableShell
        headers={[
          t("reports.columns.studentCode"),
          t("reports.columns.fullName"),
          t("reports.columns.class"),
          t("reports.columns.section"),
          t("reports.columns.invoiced"),
          t("reports.columns.paid"),
          t("reports.columns.outstanding"),
        ]}
      >
        {data.items.map((row) => (
          <tr key={row.studentId}>
            <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
              {row.studentCode}
            </td>
            <td className="px-3 py-2 font-medium text-text">{row.fullName}</td>
            <td className="px-3 py-2">{row.className ?? "—"}</td>
            <td className="px-3 py-2">{row.sectionName ?? "—"}</td>
            <td className="px-3 py-2">{row.invoiced}</td>
            <td className="px-3 py-2">{row.paid}</td>
            <td className="px-3 py-2 font-medium">{row.outstanding}</td>
          </tr>
        ))}
      </TableShell>
      <Pagination
        page={page}
        pageSize={data.pageSize}
        total={data.totalItems}
        onPage={onPage}
      />
    </div>
  );
}

export function ResultReportTable({
  data,
  page,
  onPage,
}: {
  readonly data: ResultReport;
  readonly page: number;
  readonly onPage: (page: number) => void;
}) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-3">
      <TotalsLine>
        {t("reports.totals.results", {
          results: data.totals.results,
          passed: data.totals.passed,
          failed: data.totals.failed,
          average: data.totals.averagePercentage,
        })}
      </TotalsLine>
      <TableShell
        headers={[
          t("reports.columns.exam"),
          t("reports.columns.fullName"),
          t("reports.columns.class"),
          t("reports.columns.totalMarks"),
          t("reports.columns.percentage"),
          t("reports.columns.grade"),
          t("reports.columns.rank"),
          t("reports.columns.pass"),
        ]}
      >
        {data.items.map((row) => (
          <tr key={row.resultId}>
            <td className="px-3 py-2">{row.examName}</td>
            <td className="px-3 py-2 font-medium text-text">{row.fullName}</td>
            <td className="px-3 py-2">{row.className ?? "—"}</td>
            <td className="px-3 py-2">{row.totalMarks}</td>
            <td className="px-3 py-2">{row.percentage}%</td>
            <td className="px-3 py-2">{row.gradeLabel}</td>
            <td className="px-3 py-2">{row.rank ?? "—"}</td>
            <td className="px-3 py-2">
              {row.isPass ? t("reports.pass") : t("reports.fail")}
            </td>
          </tr>
        ))}
      </TableShell>
      <Pagination
        page={page}
        pageSize={data.pageSize}
        total={data.totalItems}
        onPage={onPage}
      />
    </div>
  );
}
