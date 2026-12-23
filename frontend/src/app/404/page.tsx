import { getTranslations } from "next-intl/server";
import { StatusPage } from "@/components/layout/status-page";

export default async function NotFoundStandalonePage() {
  const t = await getTranslations("pages.notFound");
  return (
    <StatusPage
      code="404"
      title={t("title")}
      description={t("description")}
      homeHref="/app/dashboard"
      homeLabel={t("home")}
    />
  );
}
