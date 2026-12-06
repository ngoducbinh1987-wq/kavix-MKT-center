import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = { title: "KAVIX AI Marketing Center", description: "Trung tâm Marketing AI của KAVIX", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0a7d3b" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
