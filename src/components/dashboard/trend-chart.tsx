"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export interface TrendPoint {
  bucket: string;
  sales: number;
  expenses: number;
}

// Categorical slots 1 and 2 of the validated reference palette (blue, orange).
const SALES = "#257de0";
const EXPENSES = "#f47230";

function compact(n: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function TrendChart({ data, currency }: { data: TrendPoint[]; currency: string }) {
  if (data.length === 0) return <p className="py-10 text-center text-sm text-slate-500">No approved sales or expenses in this period.</p>;
  const fmt = (n: number) => `${currency} ${n.toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <div className="h-64 w-full" role="img" aria-label="Sales and expenses over the selected period">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--color-slate-200)" vertical={false} />
          <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: "var(--color-slate-500)" }} tickLine={false} axisLine={{ stroke: "var(--color-slate-300)" }} minTickGap={16} />
          <YAxis tickFormatter={compact} tick={{ fontSize: 11, fill: "var(--color-slate-500)" }} tickLine={false} axisLine={false} width={48} />
          <Tooltip formatter={(v: number) => fmt(v)} contentStyle={{ fontSize: 12, borderRadius: 8, background: "var(--surface)", border: "1px solid var(--color-slate-200)", color: "var(--color-slate-900)" }} labelStyle={{ color: "var(--color-slate-700)" }} cursor={{ stroke: "var(--color-slate-400)" }} />
          <Legend wrapperStyle={{ fontSize: 12, color: "var(--color-slate-700)" }} />
          <Line type="monotone" dataKey="sales" name="Sales" stroke={SALES} strokeWidth={2} dot={data.length < 40 ? { r: 4 } : false} activeDot={{ r: 5 }} />
          <Line type="monotone" dataKey="expenses" name="Expenses" stroke={EXPENSES} strokeWidth={2} dot={data.length < 40 ? { r: 4 } : false} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
