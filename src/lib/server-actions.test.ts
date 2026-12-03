import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthorizationError } from "./permissions";

const { mockAuth, mockPrisma } = vi.hoisted(() => ({
  mockAuth: vi.fn(),
  mockPrisma: {
    user: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    setting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    category: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    product: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    variant: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    priceHistory: {
      create: vi.fn(),
    },
    stockMovement: {
      groupBy: vi.fn(),
    },
    changeRequest: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

vi.mock("@/lib/auth", () => ({
  auth: () => mockAuth(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockPrisma,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

import { requirePermission } from "./auth-guards";
import {
  createUserAction,
  restoreUserAction,
  softDeleteUserAction,
  toggleUserActiveAction,
  updateSettingsAction,
  updateUserAction,
} from "@/app/(dashboard)/users/actions";
import {
  batchApproveChangeRequestsAction,
  updateProductAction,
  createCategoryAction,
  createVariantAction,
  decideCatalogChangeRequestAction,
  requestCatalogChangeAction,
  restoreCatalogEntityAction,
  resubmitCatalogChangeRequestAction,
  softDeleteCatalogEntityAction,
  updateCategoryAction,
  updateVariantAction,
  updateVariantPricesAction,
} from "@/app/(dashboard)/products/actions";

function setSessionAndDbUser(opts: {
  id?: string;
  jwtRole?: "ADMIN" | "MANAGER" | "SHAREHOLDER";
  dbRole?: "ADMIN" | "MANAGER" | "SHAREHOLDER";
  isActive?: boolean;
  deletedAt?: Date | null;
  mustChangePassword?: boolean;
}) {
  const id = opts.id ?? "user-1";
  const jwtRole = opts.jwtRole ?? "ADMIN";
  const dbRole = opts.dbRole ?? jwtRole;

  mockAuth.mockResolvedValue({
    user: {
      id,
      name: "Test User",
      email: "test@spcdealer.local",
      role: jwtRole,
      mustChangePassword: false,
    },
  });

  mockPrisma.user.findUnique.mockResolvedValue({
    id,
    name: "Test User",
    email: "test@spcdealer.local",
    username: "testuser",
    role: dbRole,
    isActive: opts.isActive ?? true,
    deletedAt: opts.deletedAt ?? null,
    mustChangePassword: opts.mustChangePassword ?? false,
  });
}

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    fd.set(k, v);
  }
  return fd;
}

describe("Server-side auth guards & action permissions (C1, H2, H5, M1, M3, N1-N8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) =>
      cb(mockPrisma)
    );
  });

  it("blocks disabled, soft-deleted, or mustChangePassword users even with an ADMIN JWT (C1)", async () => {
    setSessionAndDbUser({ jwtRole: "ADMIN", isActive: false });
    await expect(requirePermission("users:manage")).rejects.toThrow(AuthorizationError);

    setSessionAndDbUser({ jwtRole: "ADMIN", deletedAt: new Date() });
    await expect(requirePermission("users:manage")).rejects.toThrow(AuthorizationError);

    setSessionAndDbUser({ jwtRole: "ADMIN", mustChangePassword: true });
    await expect(requirePermission("users:manage")).rejects.toThrow(AuthorizationError);
  });

  it("enforces live DB role instead of stale JWT role (C1)", async () => {
    setSessionAndDbUser({ jwtRole: "ADMIN", dbRole: "MANAGER" });
    await expect(requirePermission("users:manage")).rejects.toThrow(AuthorizationError);
  });

  it("returns { ok: false, code: FORBIDDEN } for MANAGER and SHAREHOLDER on all Admin actions (N1, H5)", async () => {
    const emptyForm = makeFormData({ name: "Test" });

    for (const role of ["MANAGER", "SHAREHOLDER"] as const) {
      setSessionAndDbUser({ jwtRole: role, dbRole: role });

      await expect(createUserAction(emptyForm)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(updateUserAction("u-2", emptyForm)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(toggleUserActiveAction("u-2")).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(softDeleteUserAction("u-2")).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(restoreUserAction("u-2")).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(updateSettingsAction(emptyForm)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(createCategoryAction(emptyForm)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(updateCategoryAction("cat-1", emptyForm)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(createVariantAction(emptyForm)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(updateVariantPricesAction("var-1", "100", "200")).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(softDeleteCatalogEntityAction("Variant", "var-1")).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(restoreCatalogEntityAction("Variant", "var-1")).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });
      await expect(decideCatalogChangeRequestAction("cr-1", "APPROVED", "ok")).resolves.toMatchObject({
        ok: false,
        code: "FORBIDDEN",
      });
    }

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("cascades archive and restore from Category to Products and Variants (M1, N7)", async () => {
    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });

    mockPrisma.category.findFirst.mockResolvedValue({ id: "cat-1", name: "SPC Floor", isActive: true, deletedAt: null });
    mockPrisma.product.findMany.mockResolvedValue([{ id: "prod-1" }, { id: "prod-2" }]);
    mockPrisma.product.updateMany.mockResolvedValue({ count: 2 });
    mockPrisma.variant.updateMany.mockResolvedValue({ count: 4 });
    mockPrisma.variant.findMany.mockResolvedValue([{ id: "var-1" }, { id: "var-2" }]);

    // Stock still on hand blocks the archive
    mockPrisma.stockMovement.groupBy.mockResolvedValueOnce([
      { variantId: "var-1", bucket: "SELLABLE", _sum: { quantity: "12" } },
    ]);
    mockPrisma.variant.findMany
      .mockResolvedValueOnce([{ id: "var-1" }, { id: "var-2" }])
      .mockResolvedValueOnce([{ sku: "SPC-001" }]);
    const blocked = await softDeleteCatalogEntityAction("Category", "cat-1");
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/SPC-001 still has stock on hand/);
    expect(mockPrisma.category.update).not.toHaveBeenCalled();

    // Zero net stock archives normally
    mockPrisma.stockMovement.groupBy.mockResolvedValueOnce([
      { variantId: "var-1", bucket: "SELLABLE", _sum: { quantity: "0" } },
    ]);
    const archiveRes = await softDeleteCatalogEntityAction("Category", "cat-1");
    expect(archiveRes).toEqual({ ok: true });
    expect(mockPrisma.product.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ["prod-1", "prod-2"] } } })
    );
    expect(mockPrisma.variant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId: { in: ["prod-1", "prod-2"] }, isActive: true, deletedAt: null },
      })
    );

    vi.clearAllMocks();
    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) =>
      cb(mockPrisma)
    );
    mockPrisma.category.findUnique.mockResolvedValue({ id: "cat-1", name: "SPC Floor", isActive: false });
    mockPrisma.product.findMany.mockResolvedValue([{ id: "prod-1" }]);
    mockPrisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.variant.updateMany.mockResolvedValue({ count: 3 });

    const restoreRes = await restoreCatalogEntityAction("Category", "cat-1");
    expect(restoreRes).toEqual({ ok: true });
    expect(mockPrisma.product.updateMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.variant.updateMany).toHaveBeenCalledTimes(1);
  });

  it("validates structured Manager requests, rejects missing targets, and prevents double-approval races (N3, N4, N8)", async () => {
    // Shareholder blocked gracefully
    setSessionAndDbUser({ jwtRole: "SHAREHOLDER", dbRole: "SHAREHOLDER" });
    const catReq = makeFormData({
      operation: "CREATE_CATEGORY",
      name: "Skirting",
      fieldDefinitionsJson: JSON.stringify([{ key: "length", label: "Length", type: "text", required: true }]),
      reason: "New skirting stock arriving",
    });
    await expect(requestCatalogChangeAction(catReq)).resolves.toMatchObject({ ok: false, code: "FORBIDDEN" });

    // Manager submitting UPDATE_VARIANT for missing/archived variant is rejected (N8)
    setSessionAndDbUser({ id: "mgr-1", jwtRole: "MANAGER", dbRole: "MANAGER" });
    mockPrisma.variant.findFirst.mockResolvedValue(null);
    const missingVariantReq = makeFormData({
      operation: "UPDATE_VARIANT",
      variantId: "non-existent",
      sku: "SPC-1",
      unitsPerBox: "10",
      sqftPerBox: "25",
      purchasePrice: "2000",
      sellingPrice: "2600",
      reason: "Price correction",
    });
    const missingRes = await requestCatalogChangeAction(missingVariantReq);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.error).toContain("does not exist");

    // Manager submitting valid CREATE_CATEGORY saves PENDING request (N4)
    mockPrisma.category.findFirst.mockResolvedValue(null);
    mockPrisma.changeRequest.create.mockResolvedValue({
      id: "cr-cat-1",
      entity: "Category",
      entityId: null,
      reason: "New skirting stock arriving",
    });
    const okReqRes = await requestCatalogChangeAction(catReq);
    expect(okReqRes).toEqual({ ok: true });
    expect(mockPrisma.category.create).not.toHaveBeenCalled();

    // Double-approval race (updateMany returns count: 0) rolls back cleanly (N3)
    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });
    mockPrisma.changeRequest.findUnique.mockResolvedValue({
      id: "cr-var-1",
      entity: "Variant",
      entityId: "var-1",
      status: "PENDING",
      proposedChange: { operation: "UPDATE_VARIANT", variantId: "var-1", sellingPrice: 3600 },
    });
    mockPrisma.changeRequest.updateMany.mockResolvedValue({ count: 0 });
    const raceRes = await decideCatalogChangeRequestAction("cr-var-1", "APPROVED", "ok");
    expect(raceRes.ok).toBe(false);
    expect(raceRes.error).toContain("already been decided");
    expect(mockPrisma.variant.update).not.toHaveBeenCalled();
    expect(mockPrisma.priceHistory.create).not.toHaveBeenCalled();

    // Approving CREATE_CATEGORY creates the Category inside the transaction (N4)
    mockPrisma.changeRequest.findUnique.mockResolvedValue({
      id: "cr-cat-1",
      entity: "Category",
      entityId: null,
      status: "PENDING",
      proposedChange: {
        operation: "CREATE_CATEGORY",
        name: "Skirting",
        description: "",
        fieldDefinitions: [{ key: "length", label: "Length", type: "text", required: true }],
      },
    });
    mockPrisma.changeRequest.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.category.findFirst.mockResolvedValue(null);
    mockPrisma.category.create.mockResolvedValue({ id: "cat-new", name: "Skirting", slug: "skirting" });
    const approveCatRes = await decideCatalogChangeRequestAction("cr-cat-1", "APPROVED", "Looks good");
    expect(approveCatRes).toEqual({ ok: true });
    expect(mockPrisma.category.create).toHaveBeenCalledTimes(1);
  });

  it("rejects duplicate custom field keys and preserves legacy attribute keys on variant update (N5, M3)", async () => {
    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });

    // Duplicate field keys rejected
    const dupCatForm = makeFormData({
      name: "SPC Floor",
      fieldDefinitionsJson: JSON.stringify([
        { key: "thickness", label: "Thickness (mm)", type: "text", required: true },
        { key: "thickness", label: "Thickness", type: "text", required: false },
      ]),
    });
    const dupRes = await createCategoryAction(dupCatForm);
    expect(dupRes.ok).toBe(false);
    expect(dupRes.error).toContain("unique");

    // Numeric field validation (M3)
    mockPrisma.product.findFirst.mockResolvedValue({
      id: "prod-1",
      isActive: true,
      deletedAt: null,
      category: {
        id: "cat-1",
        name: "SPC Floor",
        isActive: true,
        deletedAt: null,
        fieldDefinitions: [
          { key: "thickness_mm", label: "Thickness (mm)", type: "number", required: true },
        ],
      },
    });
    const badNumRes = await createVariantAction(
      makeFormData({
        productId: "prod-1",
        sku: "SPC-101-4MM",
        unitsPerBox: "10",
        sqftPerBox: "23.68",
        purchasePrice: "2800",
        sellingPrice: "3450",
        attr_thickness_mm: "four-mm",
      })
    );
    expect(badNumRes.ok).toBe(false);
    expect(badNumRes.error).toContain("must be a valid number");

    // Legacy attribute key preserved when updating variant (N5)
    mockPrisma.variant.findFirst
      .mockResolvedValueOnce({
        id: "var-1",
        sku: "SPC-101-4MM",
        unitsPerBox: 10,
        sqftPerBox: 23.68,
        lowStockLevel: 15,
        attributes: { thickness_mm: "4", legacy_finish: "Matte Oak" },
        product: {
          isActive: true,
          category: {
            name: "SPC Floor",
            isActive: true,
            fieldDefinitions: [
              { key: "thickness_mm", label: "Thickness", type: "number", required: true },
            ],
          },
        },
      })
      .mockResolvedValueOnce(null); // duplicate SKU check

    mockPrisma.variant.update.mockResolvedValue({ id: "var-1", sku: "SPC-101-4MM" });

    const updateRes = await updateVariantAction(
      "var-1",
      makeFormData({
        sku: "SPC-101-4MM",
        unitsPerBox: "10",
        sqftPerBox: "23.68",
        lowStockLevel: "15",
        attr_thickness_mm: "5",
      })
    );
    expect(updateRes).toEqual({ ok: true });
    expect(mockPrisma.variant.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          attributes: {
            thickness_mm: "5",
            legacy_finish: "Matte Oak",
          },
        }),
      })
    );
  });

  it("supports Manager UPDATE_CATEGORY/UPDATE_PRODUCT requests, edit & resubmit, batch approval, timestamp-matched restore, and blank field preservation (A2-A5)", async () => {
    // 1. Manager submits UPDATE_CATEGORY request
    setSessionAndDbUser({ id: "mgr-1", jwtRole: "MANAGER", dbRole: "MANAGER" });
    mockPrisma.category.findFirst
      .mockResolvedValueOnce({ id: "cat-1", name: "SPC Floor", isActive: true, deletedAt: null })
      .mockResolvedValueOnce(null); // duplicate check
    mockPrisma.changeRequest.create.mockResolvedValue({
      id: "cr-upd-cat",
      entity: "Category",
      entityId: "cat-1",
      reason: "Add wear layer field",
    });

    const updCatReq = await requestCatalogChangeAction(
      makeFormData({
        operation: "UPDATE_CATEGORY",
        categoryId: "cat-1",
        name: "SPC Flooring",
        fieldDefinitionsJson: JSON.stringify([{ key: "wear_layer", label: "Wear Layer", type: "text", required: false }]),
        reason: "Add wear layer field",
      })
    );
    expect(updCatReq).toEqual({ ok: true });

    // 2. Manager submits UPDATE_PRODUCT request
    mockPrisma.product.findFirst
      .mockResolvedValueOnce({ id: "prod-1", categoryId: "cat-1", code: "SPC-101", name: "Oak", isActive: true, deletedAt: null })
      .mockResolvedValueOnce(null); // duplicate code check
    mockPrisma.category.findFirst.mockResolvedValueOnce({ id: "cat-1", isActive: true, deletedAt: null });
    mockPrisma.changeRequest.create.mockResolvedValue({
      id: "cr-upd-prod",
      entity: "Product",
      entityId: "prod-1",
      reason: "Fix display name",
    });

    const updProdReq = await requestCatalogChangeAction(
      makeFormData({
        operation: "UPDATE_PRODUCT",
        productId: "prod-1",
        categoryId: "cat-1",
        code: "SPC-101",
        name: "Oak Grey",
        reason: "Fix display name",
      })
    );
    expect(updProdReq).toEqual({ ok: true });

    // 3. Blank lowStockLevel in UPDATE_VARIANT preserves existing value instead of coercing to 0 (A5)
    mockPrisma.variant.findFirst.mockResolvedValueOnce({
      id: "var-1",
      sku: "SPC-101-4MM",
      unitsPerBox: 10,
      sqftPerBox: 23.68,
      purchasePrice: 2800,
      sellingPrice: 3450,
      lowStockLevel: 20,
      attributes: {},
      product: {
        code: "SPC-101",
        name: "Oak Grey",
        isActive: true,
        category: { name: "SPC Floor", isActive: true, fieldDefinitions: [] },
      },
    });
    mockPrisma.changeRequest.create.mockResolvedValue({
      id: "cr-upd-var",
      entity: "Variant",
      entityId: "var-1",
      reason: "Price update only",
    });

    const blankFieldRes = await requestCatalogChangeAction(
      makeFormData({
        operation: "UPDATE_VARIANT",
        variantId: "var-1",
        sku: "SPC-101-4MM",
        unitsPerBox: "10",
        sqftPerBox: "23.68",
        purchasePrice: "2900",
        sellingPrice: "3550",
        lowStockLevel: "",
        reason: "Price update only",
      })
    );
    expect(blankFieldRes).toEqual({ ok: true });
    expect(mockPrisma.changeRequest.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          proposedChange: expect.objectContaining({
            lowStockLevel: 20,
          }),
        }),
      })
    );

    // 4. Manager cannot resubmit another user's rejected request; can resubmit own REJECTED request (A2)
    mockPrisma.changeRequest.findUnique.mockResolvedValueOnce({
      id: "cr-other",
      requestedById: "mgr-2",
      status: "REJECTED",
      proposedChange: {},
    });
    const otherRes = await resubmitCatalogChangeRequestAction(
      "cr-other",
      makeFormData({ reason: "Trying someone else's" })
    );
    expect(otherRes.ok).toBe(false);

    mockPrisma.changeRequest.findUnique.mockResolvedValueOnce({
      id: "cr-upd-prod",
      entity: "Product",
      entityId: "prod-1",
      requestedById: "mgr-1",
      status: "REJECTED",
      decisionNote: "Use full name",
      proposedChange: {
        operation: "UPDATE_PRODUCT",
        productId: "prod-1",
        categoryId: "cat-1",
        code: "SPC-101",
        name: "Oak Grey",
        description: "",
      },
    });
    mockPrisma.changeRequest.updateMany.mockResolvedValueOnce({ count: 1 });
    const resubmitRes = await resubmitCatalogChangeRequestAction(
      "cr-upd-prod",
      makeFormData({
        code: "SPC-101",
        name: "European Oak Grey",
        reason: "Updated full design name as requested",
      })
    );
    expect(resubmitRes).toEqual({ ok: true });
    expect(mockPrisma.changeRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PENDING",
          decisionNote: null,
          decidedById: null,
        }),
      })
    );

    // 5. Batch approve blocked for Manager, succeeds for Admin (A3)
    await expect(batchApproveChangeRequestsAction(["cr-upd-cat", "cr-upd-prod"], "ok")).resolves.toMatchObject({
      ok: false,
      code: "FORBIDDEN",
    });

    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });
    mockPrisma.changeRequest.findUnique
      .mockResolvedValueOnce({
        id: "cr-upd-cat",
        entity: "Category",
        entityId: "cat-1",
        status: "PENDING",
        proposedChange: {
          operation: "UPDATE_CATEGORY",
          categoryId: "cat-1",
          name: "SPC Flooring",
          description: "",
          fieldDefinitions: [],
        },
      })
      .mockResolvedValueOnce({
        id: "cr-upd-prod",
        entity: "Product",
        entityId: "prod-1",
        status: "PENDING",
        proposedChange: {
          operation: "UPDATE_PRODUCT",
          productId: "prod-1",
          categoryId: "cat-1",
          code: "SPC-101",
          name: "European Oak Grey",
          description: "",
        },
      });
    mockPrisma.changeRequest.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.category.findFirst
      .mockResolvedValueOnce({ id: "cat-1", name: "SPC Floor", description: null, fieldDefinitions: [] })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "cat-1", isActive: true, deletedAt: null });
    mockPrisma.category.update.mockResolvedValue({ id: "cat-1", name: "SPC Flooring", description: null });
    mockPrisma.product.findFirst
      .mockResolvedValueOnce({ id: "prod-1", categoryId: "cat-1", code: "SPC-101", name: "Oak", description: null })
      .mockResolvedValueOnce(null);
    mockPrisma.product.update.mockResolvedValue({ id: "prod-1", categoryId: "cat-1", code: "SPC-101", name: "European Oak Grey", description: null });

    const batchRes = await batchApproveChangeRequestsAction(["cr-upd-cat", "cr-upd-prod"], "Approved batch");
    expect(batchRes).toEqual({ ok: true, approvedCount: 2, failed: [] });

    // 6. Timestamp-matched cascade restore only revives items archived with same deletedAt (A4)
    vi.clearAllMocks();
    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) =>
      cb(mockPrisma)
    );
    const tArchive = new Date("2026-12-01T10:00:00.000Z");
    mockPrisma.category.findUnique.mockResolvedValue({
      id: "cat-1",
      name: "SPC Floor",
      isActive: false,
      deletedAt: tArchive,
    });
    mockPrisma.product.findMany.mockResolvedValue([{ id: "prod-1" }]);
    mockPrisma.product.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.variant.updateMany.mockResolvedValue({ count: 1 });

    await restoreCatalogEntityAction("Category", "cat-1");
    expect(mockPrisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { categoryId: "cat-1", deletedAt: tArchive },
      })
    );
    expect(mockPrisma.variant.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId: { in: ["prod-1"] }, deletedAt: tArchive },
      })
    );
  });

  it("keeps low-stock level on blank admin edit, blocks moving products with variants, and blocks required fields existing variants lack", async () => {
    setSessionAndDbUser({ id: "adm-1", jwtRole: "ADMIN", dbRole: "ADMIN" });

    // 1. Blank lowStockLevel keeps the existing value (was reset to 10)
    mockPrisma.variant.findFirst
      .mockResolvedValueOnce({
        id: "var-1",
        sku: "SPC-101-4MM",
        unitsPerBox: 10,
        sqftPerBox: 23.68,
        lowStockLevel: 25,
        attributes: {},
        product: { isActive: true, category: { name: "SPC Floor", isActive: true, fieldDefinitions: [] } },
      })
      .mockResolvedValueOnce(null);
    mockPrisma.variant.update.mockResolvedValue({ id: "var-1", sku: "SPC-101-4MM" });
    const keepRes = await updateVariantAction(
      "var-1",
      makeFormData({ sku: "SPC-101-4MM", unitsPerBox: "10", sqftPerBox: "23.68", lowStockLevel: "" })
    );
    expect(keepRes).toEqual({ ok: true });
    expect(mockPrisma.variant.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ lowStockLevel: 25 }) })
    );

    // 2. Product with variants cannot change category
    mockPrisma.product.findFirst
      .mockResolvedValueOnce({ id: "prod-1", categoryId: "cat-1", code: "SPC-101", name: "Oak", isActive: true, deletedAt: null })
      .mockResolvedValueOnce(null);
    mockPrisma.category.findFirst.mockResolvedValueOnce({ id: "cat-2", isActive: true, deletedAt: null });
    mockPrisma.variant.count.mockResolvedValueOnce(3);
    const moveRes = await updateProductAction(
      "prod-1",
      makeFormData({ categoryId: "cat-2", code: "SPC-101", name: "Oak" })
    );
    expect(moveRes.ok).toBe(false);
    expect(moveRes.error).toContain("cannot change category");
    expect(mockPrisma.product.update).not.toHaveBeenCalled();

    // 3. Making a field required fails while an existing variant has no value for it
    mockPrisma.category.findFirst
      .mockResolvedValueOnce({ id: "cat-1", name: "SPC Floor", isActive: true, deletedAt: null })
      .mockResolvedValueOnce(null);
    mockPrisma.variant.findMany.mockResolvedValueOnce([
      { sku: "SPC-101-4MM", attributes: { thickness_mm: "4" } },
      { sku: "SPC-102-5MM", attributes: {} },
    ]);
    const reqRes = await updateCategoryAction(
      "cat-1",
      makeFormData({
        name: "SPC Floor",
        fieldDefinitionsJson: JSON.stringify([
          { key: "thickness_mm", label: "Thickness (mm)", type: "number", required: true },
        ]),
      })
    );
    expect(reqRes.ok).toBe(false);
    expect(reqRes.error).toContain("SPC-102-5MM");
    expect(mockPrisma.category.update).not.toHaveBeenCalled();
  });
});
