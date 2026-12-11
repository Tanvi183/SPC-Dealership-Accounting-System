import type { Metadata } from "next";
import "./globals.css";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { getBusinessName } from "@/lib/settings";

const geist = Geist({subsets:['latin'],variable:'--font-sans'});

/** The browser tab carries the business name from Settings (e.g. "Stonex · Accounting & Stock"). */
export async function generateMetadata(): Promise<Metadata> {
  // Pages pre-rendered at build time (only the 404 page) have no database: use a plain name.
  const business = process.env.NEXT_PHASE === "phase-production-build" ? "STONEXT" : await getBusinessName();
  return {
    title: `${business} · Accounting & Stock`,
    description: `Accounting, stock, sales and approvals for ${business}.`,
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: the script below may add the "dark" class before React loads.
    <html lang="en" className={cn("font-sans", geist.variable)} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
