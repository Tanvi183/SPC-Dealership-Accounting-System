import { PartyDetailPage } from "@/components/parties/party-pages";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return <PartyDetailPage kind="supplier" params={params} />;
}
