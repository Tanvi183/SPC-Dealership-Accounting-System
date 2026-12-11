import type { Metadata } from "next";
import Link from "next/link";
import { LayoutDashboard, LogIn } from "lucide-react";
import { auth } from "@/lib/auth";
import { getBusinessName } from "@/lib/settings";
import { PublicStockLookup } from "@/components/stock-lookup/public-lookup-client";
import { listStock } from "@/lib/stock-lookup";
import { toPublicStock } from "@/lib/public-stock";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: `Stock Lookup · ${await getBusinessName()}` };
}

/**
 * The public home page: anyone can check how much of a product is in stock, without signing in.
 * It shows quantities only (no prices); staff sign in from here to reach the dashboard.
 */
export default async function HomePage() {
  // Every product is listed before anyone searches (quantities only: see toPublicStock).
  const [session, business, all] = await Promise.all([auth(), getBusinessName(), listStock()]);
  const signedIn = Boolean(session?.user?.id);

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.jpg" alt="" className="h-10 w-10 rounded-full ring-2 ring-[#b08d3c]/70" />
            <div>
              <p className="text-base font-bold tracking-tight text-slate-900">{business}</p>
              <p className="text-xs text-slate-500">Stock Lookup</p>
            </div>
          </div>
          <Link
            href={signedIn ? "/dashboard" : "/login"}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {signedIn ? <LayoutDashboard className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
            {signedIn ? "Open dashboard" : "Staff login"}
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Check stock</h1>
        <p className="mb-6 mt-1 text-sm text-slate-500">Every product and how much is available right now. Search by code or name to find one quickly.</p>
        <PublicStockLookup initial={toPublicStock(all)} />
      </main>
    </div>
  );
}
