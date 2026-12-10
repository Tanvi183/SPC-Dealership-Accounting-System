import { redirect } from "next/navigation";

/** Stock Lookup moved to the public home page ("/"); old links and bookmarks land there. */
export default function StockLookupPage() {
  redirect("/");
}
