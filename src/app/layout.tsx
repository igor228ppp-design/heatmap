import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "DEADHEAT — Анализ матчей Deadlock",
  description:
    "Тепловые карты, маршруты и сравнение команд по записям Deadlock.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" className="dark">
      <body className="min-h-screen bg-[#07090d] text-zinc-200 antialiased">{children}</body>
    </html>
  );
}
