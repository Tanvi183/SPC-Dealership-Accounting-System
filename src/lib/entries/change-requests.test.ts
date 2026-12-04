import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  $transaction: vi.fn(),
  entryChangeRequest: { findUnique: vi.fn(), updateMany: vi.fn() },
}));
const cancelEntry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/audit", () => ({ writeAuditLog: vi.fn(), getRequestIp: vi.fn() }));
vi.mock("./engine", () => ({ cancelEntry }));
vi.mock("./handlers", () => ({}));
vi.mock("./registry", () => ({
  getEntryHandler: () => ({
    entity: "Sale",
    onCancel: vi.fn(),
    load: vi.fn(),
  }),
}));

import { decideEntryChange, requestEntryChange } from "./change-requests";

const manager = { id: "m1", role: "MANAGER" as const };
const admin = { id: "a1", role: "ADMIN" as const };

describe("entry change requests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Shareholders cannot request changes", async () => {
    await expect(requestEntryChange({ id: "s1", role: "SHAREHOLDER" }, "SALE", "x", { reason: "wrong qty", wantsCorrection: true })).rejects.toThrow(/permission/i);
  });

  it("needs a written explanation", async () => {
    await expect(requestEntryChange(manager, "SALE", "x", { reason: " ", wantsCorrection: false })).rejects.toThrow(/explain/i);
  });

  it("Managers cannot decide requests", async () => {
    await expect(decideEntryChange(manager, "r1", "APPROVE", "")).rejects.toThrow(/permission/i);
  });

  it("rejecting needs a reason and never cancels the entry", async () => {
    await expect(decideEntryChange(admin, "r1", "REJECT", " ")).rejects.toThrow(/reason/i);
    prismaMock.entryChangeRequest.findUnique.mockResolvedValue({ id: "r1", status: "PENDING", entryType: "SALE", entryId: "s1", reason: "typo" });
    prismaMock.entryChangeRequest.updateMany.mockResolvedValue({ count: 1 });
    await decideEntryChange(admin, "r1", "REJECT", "Price is correct");
    expect(cancelEntry).not.toHaveBeenCalled();
  });

  it("approving cancels the entry through the engine", async () => {
    prismaMock.entryChangeRequest.findUnique.mockResolvedValue({ id: "r1", status: "PENDING", entryType: "SALE", entryId: "s1", reason: "wrong customer" });
    prismaMock.entryChangeRequest.updateMany.mockResolvedValue({ count: 1 });
    await decideEntryChange(admin, "r1", "APPROVE", "");
    expect(cancelEntry).toHaveBeenCalledWith(admin, "SALE", "s1", expect.stringContaining("wrong customer"));
  });

  it("an already-decided request is refused", async () => {
    prismaMock.entryChangeRequest.findUnique.mockResolvedValue({ id: "r1", status: "APPROVED", entryType: "SALE", entryId: "s1", reason: "x" });
    await expect(decideEntryChange(admin, "r1", "APPROVE", "")).rejects.toThrow(/already decided/);
    expect(cancelEntry).not.toHaveBeenCalled();
  });
});
