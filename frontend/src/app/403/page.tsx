import { getTranslations } from "next-intl/server";
import { StatusPage } from "@/components/layout/status-page";

export default async function ForbiddenPage() {
  const t = await getTranslations("pages.forbidden");
  return (
    <StatusPage
      code="403"
      title={t("title")}
      description={t("description")}
      homeHref="/app/dashboard"
      homeLabel={t("home")}
    />
  );
}
