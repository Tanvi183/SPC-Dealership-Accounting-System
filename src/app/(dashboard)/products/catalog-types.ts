import type { CategoryFieldDef } from "@/components/field-definition-builder";

export interface VariantPriceHistoryRow {
  id: string;
  /** null when the viewer may not see cost prices (stripped on the server). */
  purchasePrice: number | null;
  sellingPrice: number;
  priceBasis: PriceBasis;
  effectiveFrom: string;
  changedByName: string;
}

export interface CatalogVariantNode {
  id: string;
  sku: string;
  barcode: string | null;
  imageUrl: string | null;
  baseUnit: "PIECE";
  unitsPerBox: number;
  sqftPerBox: number;
  /** What the prices are per: a piece, or a square foot. */
  priceBasis: PriceBasis;
  /** null when the viewer may not see cost prices (stripped on the server). */
  purchasePrice: number | null;
  sellingPrice: number;
  /** Alert level: in sq ft when the product has coverage (usesSqft), else in pieces. */
  lowStockLevel: number;
  /** Sellable pieces on hand (approved ledger). */
  stock: number;
  attributes: Record<string, string>;
  priceHistory: VariantPriceHistoryRow[];
}

export interface CatalogProductNode {
  id: string;
  categoryId: string;
  code: string;
  name: string;
  image: string | null;
  description: string | null;
  variants: CatalogVariantNode[];
}

export interface CatalogCategoryNode {
  id: string;
  name: string;
  description: string | null;
  fieldDefinitions: CategoryFieldDef[];
  products: CatalogProductNode[];
}

export interface ArchivedCatalogItem {
  entity: "Category" | "Product" | "Variant";
  id: string;
  label: string;
  deletedAt: string | null;
  /** Set when it can never be deleted (used in stock or entries): the reason to show. */
  locked?: string;
}

export type CatalogEntity = ArchivedCatalogItem["entity"];
export type PriceUnit = "BOX" | "PIECE";
export type PriceBasis = "PIECE" | "SQFT";

/** Sq ft one piece covers (0 when not measured: stored 1 per box means "not measured" for multi-piece boxes). */
export function sqftPerPiece(v: { unitsPerBox: number; sqftPerBox: number }): number {
  return v.unitsPerBox > 0 ? v.sqftPerBox / v.unitsPerBox : 0;
}

/**
 * A stored price (per piece, or per sq ft for SQFT products) shown per piece or per box.
 * Display only; the real maths is Decimal on the server.
 */
export function priceIn(unit: PriceUnit, price: number, v: { unitsPerBox: number; sqftPerBox: number; priceBasis: PriceBasis }): number {
  const perPiece = v.priceBasis === "SQFT" ? price * sqftPerPiece(v) : price;
  return unit === "BOX" && v.unitsPerBox > 0 ? perPiece * v.unitsPerBox : perPiece;
}

export function basisLabel(b: PriceBasis): string {
  return b === "SQFT" ? "sq ft" : "piece";
}
