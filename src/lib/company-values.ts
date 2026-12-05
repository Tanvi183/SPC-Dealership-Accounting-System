import type { PartyValues } from "@/components/parties/party-editor";

/** Edit-form values for the company (supplier), so saving never wipes the company details. */
export function companyFormValues(s: {
  name: string;
  phone: string | null;
  address: string | null;
  note: string | null;
  openingBalance: { isZero(): boolean; isNegative(): boolean; abs(): { toFixed(dp: number): string } };
  contactPerson: string | null;
  email: string | null;
  dealerCode: string | null;
  creditLimit: { isZero(): boolean; toFixed(dp: number): string };
  paymentTermsDays: number;
}): PartyValues {
  return {
    name: s.name,
    phone: s.phone ?? "",
    address: s.address ?? "",
    note: s.note ?? "",
    openingBalance: s.openingBalance.isZero() ? "" : s.openingBalance.abs().toFixed(2),
    openingAdvance: s.openingBalance.isNegative(),
    contactPerson: s.contactPerson ?? "",
    email: s.email ?? "",
    dealerCode: s.dealerCode ?? "",
    creditLimit: s.creditLimit.isZero() ? "" : s.creditLimit.toFixed(2),
    paymentTermsDays: s.paymentTermsDays ? String(s.paymentTermsDays) : "",
  };
}
