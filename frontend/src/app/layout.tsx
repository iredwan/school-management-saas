import type { Metadata } from "next";
import "../styles/tokens.css";

export const metadata: Metadata = {
  title: "School Management SaaS",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="bn">
      <body>{children}</body>
    </html>
  );
}
