import { getTranslations } from "next-intl/server";

export default async function HomePage() {
  const t = await getTranslations("common");
  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold text-text">{t("appName")}</h1>
    </main>
  );
}
