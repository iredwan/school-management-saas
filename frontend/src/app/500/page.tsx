import { getTranslations } from "next-intl/server";
import { StatusPage } from "@/components/layout/status-page";

export default async function ServerErrorPage() {
  const t = await getTranslations("pages.serverError");
  return (
    <StatusPage
      code="500"
      title={t("title")}
      description={t("description")}
      homeHref="/app/dashboard"
      homeLabel={t("home")}
    />
  );
}
