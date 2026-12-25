"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { BarChart3, Download } from "lucide-react";
import {
  REPORT_EXPORT_ROW_LIMIT,
  type AttendanceReport,
  type AttendanceReportQuery,
  type CreateReportExportInput,
  type FeeReport,
  type FeeReportQuery,
  type ReportType,
  type ResultReport,
  type ResultReportQuery,
  type StudentReport,
  type StudentReportQuery,
} from "@sms/contracts/reports";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TextField } from "@/components/ui/text-field";
import {
  useAcademicYears,
  useClasses,
  useSections,
} from "@/features/academics/api";
import { useMe } from "@/features/auth/api";
import { useExams } from "@/features/exams/api";
import { ReportsHistory } from "@/features/reports/history-panel";
import {
  useAttendanceReport,
  useCreateReportExport,
  useFeeReport,
  useResultReport,
  useStudentReport,
} from "@/features/reports/api";
import {
  AttendanceReportTable,
  FeeReportTable,
  ResultReportTable,
  StudentReportTable,
} from "@/features/reports/tables";

const PAGE_SIZE = 25 as const;

const REPORT_CARDS: ReadonlyArray<{
  readonly type: ReportType;
  readonly hintKey: string;
}> = [
  { type: "students", hintKey: "reports.cards.studentsHint" },
  { type: "attendance", hintKey: "reports.cards.attendanceHint" },
  { type: "fees", hintKey: "reports.cards.feesHint" },
  { type: "results", hintKey: "reports.cards.resultsHint" },
];

interface FilterDraft {
  academicYearId: string;
  classId: string;
  sectionId: string;
  from: string;
  to: string;
  examId: string;
  search: string;
  status: string;
}

const EMPTY_DRAFT: FilterDraft = {
  academicYearId: "",
  classId: "",
  sectionId: "",
  from: "",
  to: "",
  examId: "",
  search: "",
  status: "",
};

function commonFilters(applied: FilterDraft): {
  academicYearId?: string;
  classId?: string;
  sectionId?: string;
} {
  return {
    ...(applied.academicYearId === ""
      ? {}
      : { academicYearId: applied.academicYearId }),
    ...(applied.classId === "" ? {} : { classId: applied.classId }),
    ...(applied.sectionId === "" ? {} : { sectionId: applied.sectionId }),
  };
}

function buildExportInput(
  reportType: ReportType,
  applied: FilterDraft,
): CreateReportExportInput {
  const common = commonFilters(applied);
  if (reportType === "students") {
    return {
      reportType: "students",
      filters: {
        ...common,
        ...(applied.status === ""
          ? {}
          : { status: applied.status as StudentReportQuery["status"] }),
        ...(applied.search === "" ? {} : { search: applied.search }),
      },
    };
  }
  if (reportType === "attendance") {
    return {
      reportType: "attendance",
      filters: {
        ...common,
        ...(applied.from === "" ? {} : { from: applied.from }),
        ...(applied.to === "" ? {} : { to: applied.to }),
      },
    };
  }
  if (reportType === "fees") {
    return {
      reportType: "fees",
      filters: {
        ...common,
        ...(applied.from === "" ? {} : { from: applied.from }),
        ...(applied.to === "" ? {} : { to: applied.to }),
      },
    };
  }
  return {
    reportType: "results",
    filters: {
      ...common,
      ...(applied.examId === "" ? {} : { examId: applied.examId }),
    },
  };
}

export default function ReportsPage() {
  const t = useTranslations();
  const { data: me } = useMe();
  const [active, setActive] = React.useState<ReportType | null>(null);
  const [draft, setDraft] = React.useState<FilterDraft>(EMPTY_DRAFT);
  const [applied, setApplied] = React.useState<FilterDraft>(EMPTY_DRAFT);
  const [page, setPage] = React.useState(1);
  const [exportOpen, setExportOpen] = React.useState(false);

  const canExport = me?.permissions.includes("reports.export") === true;
  const activeRole = me?.memberships.find(
    (membership) => membership.schoolId === me.activeSchoolId,
  )?.role;
  const canViewFinance =
    activeRole === "school_admin" || activeRole === "accountant";
  const reportCards = REPORT_CARDS.filter(
    (card) => card.type !== "fees" || canViewFinance,
  );

  const years = useAcademicYears({ pageSize: 100 });
  const classes = useClasses({ pageSize: 100 });
  const sections = useSections({ pageSize: 100 });
  const exams = useExams({ pageSize: 100 });

  const common = React.useMemo(() => commonFilters(applied), [applied]);

  const studentsQuery = useStudentReport(
    {
      page,
      pageSize: PAGE_SIZE,
      ...common,
      ...(applied.search === "" ? {} : { search: applied.search }),
      ...(applied.status === ""
        ? {}
        : { status: applied.status as StudentReportQuery["status"] }),
    },
    active === "students",
  );
  const attendanceQuery = useAttendanceReport(
    {
      page,
      pageSize: PAGE_SIZE,
      ...common,
      ...(applied.from === "" ? {} : { from: applied.from }),
      ...(applied.to === "" ? {} : { to: applied.to }),
    } as Partial<AttendanceReportQuery>,
    active === "attendance",
  );
  const feesQuery = useFeeReport(
    {
      page,
      pageSize: PAGE_SIZE,
      ...common,
      ...(applied.from === "" ? {} : { from: applied.from }),
      ...(applied.to === "" ? {} : { to: applied.to }),
    } as Partial<FeeReportQuery>,
    active === "fees",
  );
  const resultsQuery = useResultReport(
    {
      page,
      pageSize: PAGE_SIZE,
      ...common,
      ...(applied.examId === "" ? {} : { examId: applied.examId }),
    } as Partial<ResultReportQuery>,
    active === "results",
  );

  const exportMutation = useCreateReportExport();

  function update(field: keyof FilterDraft, value: string): void {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  function selectReport(type: ReportType): void {
    setActive(type);
    setPage(1);
  }

  function applyFilters(): void {
    setApplied(draft);
    setPage(1);
  }

  function clearFilters(): void {
    setDraft(EMPTY_DRAFT);
    setApplied(EMPTY_DRAFT);
    setPage(1);
  }

  const activeQuery =
    active === "students"
      ? studentsQuery
      : active === "attendance"
        ? attendanceQuery
        : active === "fees"
          ? feesQuery
          : active === "results"
            ? resultsQuery
            : null;

  const activeData:
    StudentReport | AttendanceReport | FeeReport | ResultReport | undefined =
    activeQuery?.data;

  const totalItems = activeData?.totalItems ?? 0;
  const overLimit = totalItems > REPORT_EXPORT_ROW_LIMIT;

  async function confirmExport(): Promise<void> {
    if (active === null) return;
    try {
      await exportMutation.mutateAsync(buildExportInput(active, applied));
      toast.success(t("reports.export.ready"));
      setExportOpen(false);
    } catch {
      toast.error(t("reports.export.failed"));
    }
  }

  const classOptions = classes.data?.items ?? [];
  const sectionOptions = (sections.data?.items ?? []).filter(
    (section) => applied.classId === "" || section.classId === applied.classId,
  );
  const showDates = active === "attendance" || active === "fees";
  const showSearch = active === "students";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-text">{t("reports.title")}</h1>
        <p className="mt-1 text-text-muted">{t("reports.subtitle")}</p>
      </div>

      <Tabs defaultValue="reports">
        <TabsList>
          <TabsTrigger value="reports">{t("reports.tabs.reports")}</TabsTrigger>
          <TabsTrigger value="history">{t("reports.tabs.history")}</TabsTrigger>
        </TabsList>

        <TabsContent value="reports">
          <div className="flex flex-col gap-6">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {reportCards.map((card) => (
                <button
                  key={card.type}
                  type="button"
                  aria-pressed={active === card.type}
                  onClick={() => selectReport(card.type)}
                  className={
                    active === card.type
                      ? "flex flex-col items-start gap-1 rounded-lg border-2 border-primary bg-surface p-4 text-left"
                      : "flex flex-col items-start gap-1 rounded-lg border border-border bg-surface p-4 text-left hover:border-border-strong"
                  }
                >
                  <span className="text-sm font-semibold text-text">
                    {t(`reports.cards.${card.type}`)}
                  </span>
                  <span className="text-xs text-text-muted">
                    {t(card.hintKey)}
                  </span>
                </button>
              ))}
            </div>

            {active === null ? (
              <EmptyState
                icon={<BarChart3 className="size-8" />}
                title={t("reports.preview.selectReport")}
                description={t("reports.filters.hint")}
              />
            ) : (
              <>
                <form
                  className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    applyFilters();
                  }}
                >
                  <p className="text-sm text-text-muted">
                    {t("reports.filters.hint")}
                  </p>
                  <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                    <Select
                      id="report-year"
                      label={t("reports.filters.academicYear")}
                      value={
                        draft.academicYearId === ""
                          ? "all"
                          : draft.academicYearId
                      }
                      onValueChange={(value) =>
                        update("academicYearId", value === "all" ? "" : value)
                      }
                      options={[
                        { value: "all", label: t("reports.filters.allYears") },
                        ...(years.data?.items ?? []).map((year) => ({
                          value: year.id,
                          label: year.name,
                        })),
                      ]}
                    />
                    <Select
                      id="report-class"
                      label={t("reports.filters.class")}
                      value={draft.classId === "" ? "all" : draft.classId}
                      onValueChange={(value) =>
                        update("classId", value === "all" ? "" : value)
                      }
                      options={[
                        {
                          value: "all",
                          label: t("reports.filters.allClasses"),
                        },
                        ...classOptions.map((klass) => ({
                          value: klass.id,
                          label: klass.name,
                        })),
                      ]}
                    />
                    <Select
                      id="report-section"
                      label={t("reports.filters.section")}
                      value={draft.sectionId === "" ? "all" : draft.sectionId}
                      onValueChange={(value) =>
                        update("sectionId", value === "all" ? "" : value)
                      }
                      options={[
                        {
                          value: "all",
                          label: t("reports.filters.allSections"),
                        },
                        ...sectionOptions.map((section) => ({
                          value: section.id,
                          label: section.name,
                        })),
                      ]}
                    />
                    {active === "results" ? (
                      <Select
                        id="report-exam"
                        label={t("reports.filters.exam")}
                        value={draft.examId === "" ? "all" : draft.examId}
                        onValueChange={(value) =>
                          update("examId", value === "all" ? "" : value)
                        }
                        options={[
                          {
                            value: "all",
                            label: t("reports.filters.allExams"),
                          },
                          ...(exams.data?.items ?? []).map((exam) => ({
                            value: exam.id,
                            label: `${exam.name} · ${exam.className}`,
                          })),
                        ]}
                      />
                    ) : null}
                    {active === "students" ? (
                      <Select
                        id="report-status"
                        label={t("reports.filters.status")}
                        value={draft.status === "" ? "all" : draft.status}
                        onValueChange={(value) =>
                          update("status", value === "all" ? "" : value)
                        }
                        options={[
                          {
                            value: "all",
                            label: t("reports.filters.allStatuses"),
                          },
                          {
                            value: "active",
                            label: t("students.status.active"),
                          },
                          {
                            value: "inactive",
                            label: t("students.status.inactive"),
                          },
                          {
                            value: "graduated",
                            label: t("students.status.graduated"),
                          },
                          {
                            value: "transferred",
                            label: t("students.status.transferred"),
                          },
                        ]}
                      />
                    ) : null}
                    {showDates ? (
                      <>
                        <TextField
                          id="report-from"
                          type="date"
                          label={t("reports.filters.from")}
                          value={draft.from}
                          onChange={(event) =>
                            update("from", event.target.value)
                          }
                        />
                        <TextField
                          id="report-to"
                          type="date"
                          label={t("reports.filters.to")}
                          value={draft.to}
                          onChange={(event) => update("to", event.target.value)}
                        />
                      </>
                    ) : null}
                    {showSearch ? (
                      <TextField
                        id="report-search"
                        label={t("reports.filters.search")}
                        placeholder={t("reports.filters.searchPlaceholder")}
                        value={draft.search}
                        onChange={(event) =>
                          update("search", event.target.value)
                        }
                      />
                    ) : null}
                  </div>
                  <div className="flex flex-wrap justify-end gap-3">
                    <Button variant="secondary" onClick={clearFilters}>
                      {t("reports.filters.clear")}
                    </Button>
                    <Button type="submit">{t("reports.filters.apply")}</Button>
                  </div>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-lg font-semibold text-text">
                    {t(`reports.cards.${active}`)}
                  </h2>
                  {canExport ? (
                    <Button
                      disabled={
                        activeData === undefined ||
                        totalItems === 0 ||
                        overLimit ||
                        exportMutation.isPending
                      }
                      onClick={() => setExportOpen(true)}
                    >
                      <Download aria-hidden="true" className="size-4" />
                      {t("reports.export.button")}
                    </Button>
                  ) : null}
                </div>

                {overLimit ? (
                  <Alert variant="warning">
                    {t("reports.export.tooMany", {
                      count: totalItems,
                      limit: REPORT_EXPORT_ROW_LIMIT,
                    })}
                  </Alert>
                ) : null}

                {activeQuery?.isLoading === true ? (
                  <div className="flex flex-col gap-3">
                    <Skeleton variant="row" />
                    <Skeleton variant="row" />
                    <Skeleton variant="row" />
                  </div>
                ) : activeQuery?.isError === true &&
                  activeData === undefined ? (
                  <ErrorState
                    title={t("reports.preview.errorTitle")}
                    description={t("reports.subtitle")}
                    retryLabel={t("reports.preview.retry")}
                    onRetry={() => void activeQuery.refetch()}
                  />
                ) : activeData === undefined || activeData.totalItems === 0 ? (
                  <EmptyState
                    icon={<BarChart3 className="size-8" />}
                    title={t("reports.preview.emptyTitle")}
                    description={t("reports.preview.emptyDescription")}
                  />
                ) : active === "students" ? (
                  <StudentReportTable
                    data={activeData as StudentReport}
                    page={page}
                    onPage={setPage}
                  />
                ) : active === "attendance" ? (
                  <AttendanceReportTable
                    data={activeData as AttendanceReport}
                    page={page}
                    onPage={setPage}
                  />
                ) : active === "fees" ? (
                  <FeeReportTable
                    data={activeData as FeeReport}
                    page={page}
                    onPage={setPage}
                  />
                ) : (
                  <ResultReportTable
                    data={activeData as ResultReport}
                    page={page}
                    onPage={setPage}
                  />
                )}
              </>
            )}
          </div>
        </TabsContent>

        <TabsContent value="history">
          <ReportsHistory />
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        title={t("reports.export.confirmTitle")}
        description={t("reports.export.confirmDescription", {
          count: totalItems,
        })}
        confirmLabel={t("reports.export.confirm")}
        cancelLabel={t("reports.export.cancel")}
        onConfirm={() => void confirmExport()}
        loading={exportMutation.isPending}
        closeLabel={t("reports.export.cancel")}
      />
    </div>
  );
}
