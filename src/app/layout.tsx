import type { Metadata, Viewport } from "next";
import { Noto_Sans_TC } from "next/font/google";
import "./globals.css";

const font = Noto_Sans_TC({ weight: ["400", "500", "700", "900"], preload: false, display: "swap" });

export const metadata: Metadata = { title: "代購庫存", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body className={font.className}>{children}</body>
    </html>
  );
}
