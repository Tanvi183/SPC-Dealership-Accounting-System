import type { ComponentType } from "react";
import {
  ArrowDownToLine,
  Banknote,
  BarChart3,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Handshake,
  LayoutDashboard,
  Package,
  PackageSearch,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  Users,
  Wallet,
  Warehouse,
} from "lucide-react";

export type IconType = ComponentType<{ className?: string }>;

/** Icon names used by src/lib/permissions.ts nav items -> components. */
export const ICON_MAP: Record<string, IconType> = {
  Banknote,
  Building2,
  CalendarCheck,
  RefreshCw,
  SlidersHorizontal,
  LayoutDashboard,
  Package,
  PackageSearch,
  ArrowDownToLine,
  Receipt,
  Users,
  RotateCcw,
  Warehouse,
  Wallet,
  Truck,
  Handshake,
  CheckCircle2,
  BarChart3,
  ShieldCheck,
  Settings,
};
