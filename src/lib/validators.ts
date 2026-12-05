import { z } from "zod";
import { type Decimal, dec, decimalPlacesOf } from "./money";

/**
 * Numeric catalog fields stay plain numbers (they are stored as Decimal by Prisma), but are limited
 * to the decimal places their column holds, so nothing is silently rounded on save:
 * prices Decimal(14,2) -> 2 dp, conversions / stock levels Decimal(14,4) -> 4 dp.
 */
const maxDp = (dp: number) => (v: number) => decimalPlacesOf(v) <= dp;
const QTY_DP_MSG = "Quantities can have at most 4 decimal places";

/** The one message that fits what was typed: a minus sign, not a number, or too many decimals. */
export function numberInputProblem(v: string, what: "amount" | "quantity", dp: number, maxDigits: number): string | null {
  const [whole = "", frac] = v.split(".");
  if (/^\d+$/.test(whole) && (frac === undefined || /^\d+$/.test(frac))) {
    if (frac !== undefined && frac.length > dp) return `Enter ${what === "amount" ? "an amount" : "a quantity"} with at most ${dp} decimal places`;
    if (whole.length > maxDigits) return `The ${what} is too large`;
    return null;
  }
  if (v.startsWith("-")) return `Enter a positive ${what}, without a minus sign`;
  return `Enter the ${what} as a number`;
}

/**
 * Exact money input for Phase 2+ entries (amounts, payments, discounts). Parses the raw string
 * straight into a Decimal, never through a float. Non-negative, at most 2 dp, below 10^12.
 */
export const moneyAmountSchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .superRefine((v, ctx) => {
    const problem = numberInputProblem(v, "amount", 2, 12);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  })
  .transform((v): Decimal => dec(v));

/** Exact positive stock quantity input (base unit), at most 4 dp. */
export const quantitySchema = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .superRefine((v, ctx) => {
    const problem = numberInputProblem(v, "quantity", 4, 10);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
  })
  .transform((v): Decimal => dec(v))
  .refine((d) => d.gt(0), "Quantity must be greater than zero");

/** Catalog price per piece: exact Decimal, at most 2 dp, below 10^12. */
const priceSchema = (label: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), `${label} must be an amount with at most 2 decimal places`)
    .transform((v): Decimal => dec(v));

export const purchasePriceSchema = priceSchema("Purchase price");
export const sellingPriceSchema = priceSchema("Selling price").refine((d) => d.gt(0), "Selling price must be positive");

/** Pieces in one box: a whole number >= 1 (stock is counted in pieces). */
/**
 * Stock is kept in pieces; sq ft per box is optional. Blank means "not measured" and is stored as 1,
 * which hides every sq ft figure and the Sq ft unit.
 */
export const sqftPerBoxSchema = z.preprocess(
  (v) => (v === null || v === undefined || String(v).trim() === "" ? 1 : v),
  z.coerce.number({ invalid_type_error: "Sq ft per box must be a number" }).positive("Sq ft per box must be positive").refine(maxDp(4), QTY_DP_MSG)
);

export const piecesPerBoxSchema = z.coerce
  .number({ invalid_type_error: "Pieces per box must be a number" })
  .int("Pieces per box must be a whole number")
  .min(1, "Pieces per box must be at least 1")
  .max(100000, "Pieces per box is too large");

export const passwordPolicySchema = z
  .string()
  .min(8, "Password must be at least 8 characters long")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/[0-9]/, "Password must contain at least one number");

const optionalUsernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters")
  .regex(/^[a-zA-Z0-9._-]+$/, "Username may only contain letters, numbers, ., _, -")
  .transform((v) => v.toLowerCase())
  .optional()
  .or(z.literal(""));

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters"),
  email: z.string().trim().email("Enter a valid email address").transform((v) => v.toLowerCase()),
  username: optionalUsernameSchema,
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  role: z.enum(["ADMIN", "MANAGER", "SHAREHOLDER"]),
  temporaryPassword: passwordPolicySchema,
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters"),
  username: optionalUsernameSchema,
  phone: z.string().trim().max(30).optional().or(z.literal("")),
  role: z.enum(["ADMIN", "MANAGER", "SHAREHOLDER"]),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required"),
    newPassword: passwordPolicySchema,
    confirmPassword: z.string().min(1, "Please confirm your new password"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match",
  });

export const updateSettingsSchema = z.object({
  businessName: z.string().trim().min(2, "Business name must be at least 2 characters").max(120),
  address: z.string().trim().max(300).optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  tagline: z.string().trim().max(120).optional().or(z.literal("")),
  website: z.string().trim().max(120).optional().or(z.literal("")),
  bankDetails: z.string().trim().max(400).optional().or(z.literal("")),
  signatoryName: z.string().trim().max(80).optional().or(z.literal("")),
  signatoryTitle: z.string().trim().max(80).optional().or(z.literal("")),
  signatoryPhone: z.string().trim().max(40).optional().or(z.literal("")),
  invoicePrefix: z
    .string()
    .trim()
    .min(1, "Invoice prefix is required")
    .max(12)
    .regex(/^[A-Za-z0-9-]+$/, "Invoice prefix may only contain letters, numbers, and -")
    .transform((v) => v.toUpperCase()),
  currency: z.enum(["BDT", "USD"]).default("BDT"),
  language: z.literal("en").default("en"),
  taxEnabled: z.boolean().default(false),
  taxRate: z.coerce.number().min(0, "Tax rate cannot be negative").max(100, "Tax rate cannot exceed 100%")
    .refine(maxDp(2), "Tax rate can have at most 2 decimal places"),
});

export const categoryFieldSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, "Field key is required")
    .regex(/^[a-z0-9_]+$/, "Field key must contain only lowercase letters, numbers, and underscores"),
  label: z.string().trim().min(1, "Field label is required"),
  type: z.enum(["text", "number"]).default("text"),
  required: z.boolean().default(false),
});

const uniqueFieldDefinitionsSchema = z
  .array(categoryFieldSchema)
  .default([])
  .refine(
    (fields) => new Set(fields.map((f) => f.key)).size === fields.length,
    "Custom field keys must be unique"
  );

export const createCategorySchema = z.object({
  name: z.string().trim().min(2, "Category name is required"),
  description: z.string().trim().max(300).optional().or(z.literal("")),
  fieldDefinitions: uniqueFieldDefinitionsSchema,
});

export const updateCategorySchema = createCategorySchema;

export const createProductSchema = z.object({
  categoryId: z.string().min(1, "Category is required"),
  code: z.string().trim().min(2, "Product code is required").transform((v) => v.toUpperCase()),
  name: z.string().trim().min(2, "Product/design name is required"),
  image: z
    .string()
    .trim()
    .max(500)
    .url("Image must be a full web address")
    .regex(/^https?:\/\//i, "Image URL must start with http:// or https://")
    .optional()
    .or(z.literal("")),
  description: z.string().trim().max(500).optional().or(z.literal("")),
});

export const updateProductSchema = createProductSchema;

/** What a product's prices are per. */
export const priceBasisSchema = z.enum(["PIECE", "SQFT"]).default("PIECE");

export const createVariantSchema = z.object({
  productId: z.string().min(1, "Product is required"),
  sku: z.string().trim().min(2, "SKU is required").transform((v) => v.toUpperCase()),
  baseUnit: z.literal("PIECE").default("PIECE"),
  priceBasis: priceBasisSchema,
  unitsPerBox: piecesPerBoxSchema,
  sqftPerBox: sqftPerBoxSchema,
  purchasePrice: purchasePriceSchema,
  sellingPrice: sellingPriceSchema,
  lowStockLevel: z.coerce.number().nonnegative("Low stock level cannot be negative").refine(maxDp(4), QTY_DP_MSG).default(10),
  attributes: z.record(z.string(), z.string()).default({}),
});

export const updateVariantSchema = z.object({
  sku: z.string().trim().min(2, "SKU is required").transform((v) => v.toUpperCase()),
  baseUnit: z.literal("PIECE").default("PIECE"),
  /** Omitted: keep the current basis. */
  priceBasis: z.enum(["PIECE", "SQFT"]).optional(),
  unitsPerBox: piecesPerBoxSchema,
  sqftPerBox: sqftPerBoxSchema,
  lowStockLevel: z.coerce.number().nonnegative("Low stock level cannot be negative").refine(maxDp(4), QTY_DP_MSG).default(10),
  attributes: z.record(z.string(), z.string()).default({}),
});

export const createCatalogChangeRequestSchema = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("CREATE_CATEGORY"),
    name: z.string().trim().min(2, "Category name is required"),
    description: z.string().trim().max(300).optional().or(z.literal("")),
    fieldDefinitions: uniqueFieldDefinitionsSchema,
    reason: z.string().trim().min(3, "Reason is required"),
  }),
  z.object({
    operation: z.literal("UPDATE_CATEGORY"),
    categoryId: z.string().min(1, "Category is required"),
    name: z.string().trim().min(2, "Category name is required"),
    description: z.string().trim().max(300).optional().or(z.literal("")),
    fieldDefinitions: uniqueFieldDefinitionsSchema,
    reason: z.string().trim().min(3, "Reason is required"),
  }),
  z.object({
    operation: z.literal("CREATE_PRODUCT"),
    categoryId: z.string().min(1, "Category is required"),
    code: z.string().trim().min(2, "Product code is required").transform((v) => v.toUpperCase()),
    name: z.string().trim().min(2, "Product/design name is required"),
    description: z.string().trim().max(500).optional().or(z.literal("")),
    reason: z.string().trim().min(3, "Reason is required"),
  }),
  z.object({
    operation: z.literal("UPDATE_PRODUCT"),
    productId: z.string().min(1, "Product is required"),
    categoryId: z.string().min(1, "Category is required"),
    code: z.string().trim().min(2, "Product code is required").transform((v) => v.toUpperCase()),
    name: z.string().trim().min(2, "Product/design name is required"),
    description: z.string().trim().max(500).optional().or(z.literal("")),
    reason: z.string().trim().min(3, "Reason is required"),
  }),
  z.object({
    operation: z.literal("CREATE_VARIANT"),
    productId: z.string().min(1, "Product is required"),
    sku: z.string().trim().min(2, "SKU is required").transform((v) => v.toUpperCase()),
    unitsPerBox: piecesPerBoxSchema,
    sqftPerBox: sqftPerBoxSchema,
    purchasePrice: purchasePriceSchema,
    sellingPrice: sellingPriceSchema,
    lowStockLevel: z.coerce.number().nonnegative("Low stock level cannot be negative").refine(maxDp(4), QTY_DP_MSG).default(10),
    attributes: z.record(z.string(), z.string()).default({}),
    reason: z.string().trim().min(3, "Reason is required"),
  }),
  z.object({
    operation: z.literal("UPDATE_VARIANT"),
    variantId: z.string().min(1, "Product is required"),
    sku: z.string().trim().min(2, "SKU is required").transform((v) => v.toUpperCase()),
    unitsPerBox: piecesPerBoxSchema,
    sqftPerBox: sqftPerBoxSchema,
    purchasePrice: purchasePriceSchema,
    sellingPrice: sellingPriceSchema,
    lowStockLevel: z.coerce.number().nonnegative("Low stock level cannot be negative").refine(maxDp(4), QTY_DP_MSG).default(10),
    attributes: z.record(z.string(), z.string()).default({}),
    reason: z.string().trim().min(3, "Reason is required"),
  }),
]);
