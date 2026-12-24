import type { LucideIcon } from "lucide-react";
import {
  ArrowUpCircle,
  BarChart3,
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  FileText,
  GraduationCap,
  Layers,
  LayoutDashboard,
  Receipt,
  School,
  ScrollText,
  Settings,
  User,
  UserCog,
  Users,
} from "lucide-react";
import type { Permission } from "@sms/contracts/permissions";

export interface NavItem {
  href: string;
  /** Message key under the `nav` namespace. */
  labelKey: string;
  icon: LucideIcon;
  permission?: Permission;
}

/** Route map (AppFlow §3). Items without a permission are visible to any member. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/app/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
  {
    href: "/app/students",
    labelKey: "students",
    icon: GraduationCap,
    permission: "students.read",
  },
  {
    href: "/app/teachers",
    labelKey: "teachers",
    icon: Users,
    permission: "teachers.read",
  },
  {
    href: "/app/admissions",
    labelKey: "admissions",
    icon: ClipboardList,
    permission: "admissions.review",
  },
  {
    href: "/app/promotions",
    labelKey: "promotions",
    icon: ArrowUpCircle,
    permission: "promotions.execute",
  },
  {
    href: "/app/academic-years",
    labelKey: "academicYears",
    icon: CalendarRange,
  },
  { href: "/app/classes", labelKey: "classes", icon: School },
  { href: "/app/sections", labelKey: "sections", icon: Layers },
  { href: "/app/subjects", labelKey: "subjects", icon: BookOpen },
  {
    href: "/app/attendance",
    labelKey: "attendance",
    icon: CalendarCheck,
    permission: "attendance.read",
  },
  {
    href: "/app/fees/invoices",
    labelKey: "fees",
    icon: Receipt,
    permission: "fees.invoices.manage",
  },
  {
    href: "/app/fees/payments",
    labelKey: "feesPayments",
    icon: ClipboardList,
    permission: "fees.payments.record",
  },
  {
    href: "/app/fees/setup",
    labelKey: "feesSetup",
    icon: Settings,
    permission: "fees.invoices.manage",
  },
  {
    href: "/app/exams",
    labelKey: "exams",
    icon: FileText,
    permission: "exams.manage",
  },
  {
    href: "/app/results",
    labelKey: "results",
    icon: ClipboardCheck,
    permission: "exams.manage",
  },
  {
    href: "/app/notices",
    labelKey: "notices",
    icon: Bell,
    permission: "notices.read",
  },
  {
    href: "/app/reports",
    labelKey: "reports",
    icon: BarChart3,
    permission: "reports.view",
  },
  {
    href: "/app/users",
    labelKey: "users",
    icon: UserCog,
    permission: "users.read",
  },
  {
    href: "/app/audit-logs",
    labelKey: "auditLogs",
    icon: ScrollText,
    permission: "audit.read",
  },
  {
    href: "/app/settings",
    labelKey: "settings",
    icon: Settings,
    permission: "users.manage",
  },
  { href: "/app/profile", labelKey: "profile", icon: User },
];

/** Hides items the user may not use (UX only — the API enforces it too). */
export function visibleNavItems(
  permissions: readonly string[],
): readonly NavItem[] {
  return NAV_ITEMS.filter(
    (item) => !item.permission || permissions.includes(item.permission),
  );
}
