import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "Airparcel • File transfer",
  description:
    "Send files both ways between Mac, Windows, Android and iPhone in your browser.",
  icons: { icon: "/favicon.svg" },
  referrer: "no-referrer",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
