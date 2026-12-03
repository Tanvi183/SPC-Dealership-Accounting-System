import { cn } from "@/lib/utils";

/** Pulsing grey block shown while a page is loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("animate-pulse rounded-md bg-slate-200/70", className)} />;
}
