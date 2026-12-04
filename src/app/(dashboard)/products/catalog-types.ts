import type { CategoryFieldDef } from "@/components/field-definition-builder";

export interface VariantPriceHistoryRow {
  id: string;
  /** null when the viewer may not see cost prices (stripped on the server). */
  purchasePrice: number | null;
  sellingPrice: number;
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
  /** null when the viewer may not see cost prices (stripped on the server). */
  purchasePrice: number | null;
  sellingPrice: number;
  /** Alert level, in boxes. */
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
}

export type CatalogEntity = ArchivedCatalogItem["entity"];
export type PriceUnit = "BOX" | "PIECE";

/** Prices are stored per piece; show them per piece or per box (display only; real maths is Decimal on the server). */
export function priceIn(unit: PriceUnit, unitPrice: number, unitsPerBox: number): number {
  return unit === "BOX" && unitsPerBox > 0 ? unitPrice * unitsPerBox : unitPrice;
}
