import { redirect } from "next/navigation";
import { ARCHIVE_HOME } from "./archive-table";

/** Each section keeps its own archive now; old links land on the right one. */
export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { kind } = await searchParams;
  redirect(kind === "StockIn" ? ARCHIVE_HOME.StockIn : kind === "MoneyEntry" ? ARCHIVE_HOME.MoneyEntry : ARCHIVE_HOME.Sale);
}
