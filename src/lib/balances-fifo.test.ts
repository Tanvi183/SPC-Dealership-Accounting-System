import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { allocateOldestFirst } from "./balances";

const D = (v: number) => new Prisma.Decimal(v);
const run = (opening: number, unlinked: number, invoices: Array<[string, number]>) => {
  const r = allocateOldestFirst({ opening: D(opening), unlinked: D(unlinked), invoices: invoices.map(([id, own]) => ({ id, own: D(own) })) });
  return { applied: Object.fromEntries([...r.applied].map(([k, v]) => [k, v.toNumber()])), openingDue: r.openingDue.toNumber(), credit: r.credit.toNumber() };
};

describe("allocateOldestFirst", () => {
  it("clears the oldest invoice first", () => {
    // The QA case: 3,150 and 250 due, a 1,000 account payment -> 2,150 + 250 = 2,400 = customer due.
    expect(run(0, 1000, [["old", 3150], ["new", 250]]).applied).toEqual({ old: 1000, new: 0 });
  });

  it("spills over to the next invoice", () => {
    expect(run(0, 3300, [["a", 3150], ["b", 250]]).applied).toEqual({ a: 3150, b: 150 });
  });

  it("settles the opening balance before any invoice", () => {
    const r = run(500, 800, [["a", 1000]]);
    expect(r.openingDue).toBe(0);
    expect(r.applied).toEqual({ a: 300 });
  });

  it("uses an opening credit and over-settled invoices as money to apply", () => {
    // -200 opening credit, invoice a over-settled by 100 (return after full payment) -> 300 to apply.
    expect(run(-200, 0, [["a", -100], ["b", 1000]]).applied).toEqual({ a: 0, b: 300 });
  });

  it("keeps what is left over as credit", () => {
    expect(run(0, 1500, [["a", 1000]]).credit).toBe(500);
  });
});
