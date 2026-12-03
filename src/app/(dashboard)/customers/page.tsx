import { PartyListPage } from "@/components/parties/party-pages";

export default function Page({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  return <PartyListPage kind="customer" searchParams={searchParams} />;
}
