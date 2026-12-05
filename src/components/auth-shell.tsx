import { Building2, CheckCircle2, ShieldCheck, Layers } from "lucide-react";
import { Playfair_Display, Lora } from "next/font/google";
import { cn } from "@/lib/utils";
import { getBusinessName } from "@/lib/settings";

const display = Playfair_Display({ subsets: ["latin"], variable: "--font-display" });
const body = Lora({ subsets: ["latin"], variable: "--font-body" });

const HIGHLIGHTS = [
  {
    icon: CheckCircle2,
    title: "Approval first",
    text: "Nothing a manager enters counts until the admin approves it.",
  },
  {
    icon: Layers,
    title: "Complete history",
    text: "Stock and money are never overwritten, so every figure can be traced.",
  },
  {
    icon: ShieldCheck,
    title: "Role-based access",
    text: "Admins, managers and partners each see only what they should.",
  },
];

function Ornament({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex items-center gap-3", className)}>
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-[#b08d3c]" />
      <span className="h-1.5 w-1.5 rotate-45 bg-[#b08d3c]" />
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-[#b08d3c]" />
    </div>
  );
}

/**
 * Shared layout for the signed-out screens (login, forced password change): a classic navy
 * and gold brand panel on large screens and a framed, paper-like card on every screen size.
 */
export async function AuthShell({
  title,
  subtitle,
  icon,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const business = await getBusinessName();
  return (
    <main
      className={cn(
        "auth-classic grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]",
        display.variable,
        body.variable
      )}
    >
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-[#14213d] text-[#f5efe0] lg:flex lg:flex-col lg:justify-between lg:p-14">
        <Building2
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-16 -right-16 h-96 w-96 text-[#b08d3c]/[0.07]"
          strokeWidth={0.75}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-5 border border-[#b08d3c]/50"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-7 border border-[#b08d3c]/20"
        />

        <div className="relative flex items-center gap-4 px-4 pt-4">
          <div className="flex h-12 w-12 items-center justify-center border border-[#b08d3c] text-[#d9b95b]">
            <Building2 className="h-6 w-6" />
          </div>
          <div>
            <p className="font-display text-xl font-semibold leading-tight tracking-wide">
              {business}
            </p>
            <p className="text-xs uppercase tracking-[0.25em] text-[#d9b95b]">Accounting &amp; Stock</p>
          </div>
        </div>

        <div className="relative max-w-md px-4">
          <h2 className="font-display text-4xl font-medium leading-snug">
            One trusted record of your stock, sales and profit.
          </h2>
          <Ornament className="my-8 max-w-[220px]" />
          <ul className="space-y-6">
            {HIGHLIGHTS.map(({ icon: Icon, title: t, text }) => (
              <li key={t} className="flex gap-4">
                <Icon className="mt-1 h-5 w-5 shrink-0 text-[#d9b95b]" />
                <span>
                  <span className="block font-display text-base font-semibold">{t}</span>
                  <span className="block text-sm leading-relaxed text-[#cfc8b4]">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative px-4 pb-4 text-xs italic text-[#a9a490]">
          Private system. Accounts are created by the Admin only.
        </p>
      </aside>

      {/* Form panel */}
      <section className="auth-paper flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="auth-rise w-full max-w-md">
          <div className="mb-6 flex items-center justify-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center border border-[#b08d3c] bg-[#14213d] text-[#d9b95b]">
              <Building2 className="h-5 w-5" />
            </div>
            <span className="font-display text-lg font-semibold text-[#14213d]">{business}</span>
          </div>

          {/* Double-framed card */}
          <div className="border-2 border-[#14213d] bg-[#fffdf6] p-1.5 shadow-[0_12px_30px_-12px_rgba(20,33,61,0.35)]">
            <div className="border border-[#b08d3c] px-5 py-8 sm:px-10 sm:py-10">
              <div className="mb-7 text-center">
                {icon && (
                  <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center border border-[#b08d3c] text-[#8a6d24]">
                    {icon}
                  </div>
                )}
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#14213d] sm:text-3xl">
                  {title}
                </h1>
                <Ornament className="mx-auto my-4 max-w-[180px]" />
                <p className="text-sm italic leading-relaxed text-[#5b5a52]">{subtitle}</p>
              </div>
              {children}
            </div>
          </div>

          {footer && <div className="mt-6 text-center text-xs italic text-[#6b6a60]">{footer}</div>}
          <p className="mt-8 text-center text-[11px] uppercase tracking-[0.2em] text-[#8a8570]">
            &copy; {new Date().getFullYear()} {business}
          </p>
        </div>
      </section>
    </main>
  );
}
