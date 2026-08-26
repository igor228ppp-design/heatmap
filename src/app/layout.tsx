import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "DEADHEAT — Deadlock Demo Movement Heatmap",
  description:
    "Upload a real Deadlock .dem replay: @deademx/engine walks Citadel player pawns and renders a true movement heatmap on the map — with explicit errors, never mock data.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#07090d] text-zinc-200 antialiased">{children}</body>
    </html>
  );
}
