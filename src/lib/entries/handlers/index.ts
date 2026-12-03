import { registerEntryHandler } from "../registry";
import { stockInHandler } from "./stock-in";
import { saleHandler } from "./sale";
import { saleReturnHandler } from "./sale-return";
import { stockAdjustmentHandler } from "./stock-adjustment";
import { expenseHandler, partnerTransactionHandler, paymentHandler } from "./money";

/**
 * Registers every module with the entry engine. Import this module (side effect) in anything that
 * calls the engine or closes a month, so no entry type is ever missing from the registry.
 */
export const ENTRY_HANDLERS = [
  stockInHandler,
  saleHandler,
  saleReturnHandler,
  stockAdjustmentHandler,
  expenseHandler,
  paymentHandler,
  partnerTransactionHandler,
];

for (const handler of ENTRY_HANDLERS) registerEntryHandler(handler);
