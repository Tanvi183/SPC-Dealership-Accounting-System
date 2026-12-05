import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/format";
import { Card, Table, td, th } from "@/components/entries/ui";
import { DecideCustomer } from "./decide-customer";

/** Customers added by Managers that are waiting for the Admin. */
export async function PendingCustomers({ isAdmin, userId }: { isAdmin: boolean; userId: string }) {
  const rows = await prisma.customer.findMany({
    where: { approvalStatus: "PENDING", deletedAt: null, ...(isAdmin ? {} : { createdById: userId }) },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, phone: true, createdAt: true, createdBy: { select: { name: true } } },
  });
  if (rows.length === 0) return null;
  return (
    <Card title={`New customers waiting (${rows.length})`}>
      <Table
        head={
          <tr>
            <th className={th}>Customer</th>
            <th className={th}>Phone</th>
            <th className={th}>Added by</th>
            <th className={th}>Date</th>
            {isAdmin && <th className={th}></th>}
          </tr>
        }
      >
        {rows.map((c) => (
          <tr key={c.id}>
            <td className={td}>{c.name}</td>
            <td className={td}>{c.phone ?? "—"}</td>
            <td className={td}>{c.createdBy.name}</td>
            <td className={td}>{formatDate(c.createdAt)}</td>
            {isAdmin && (
              <td className={td}>
                <DecideCustomer id={c.id} name={c.name} />
              </td>
            )}
          </tr>
        ))}
      </Table>
    </Card>
  );
}
