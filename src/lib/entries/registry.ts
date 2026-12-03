import type { EntryHandler, EntryType, Tx } from "./types";

const handlers = new Map<EntryType, EntryHandler>();

/** Called once per module (e.g. in src/lib/entries/handlers/sale.ts) to join the engine. */
export function registerEntryHandler(handler: EntryHandler): void {
  const existing = handlers.get(handler.type);
  if (existing && existing !== handler) {
    throw new Error(`An entry handler for ${handler.type} is already registered`);
  }
  handlers.set(handler.type, handler);
}

export function getEntryHandler(type: EntryType): EntryHandler {
  const handler = handlers.get(type);
  if (!handler) {
    throw new Error(`No entry handler registered for ${type}`);
  }
  return handler;
}

export function listEntryHandlers(): EntryHandler[] {
  return [...handlers.values()];
}

/** Pending entries of every type dated in [start, endExclusive). Used before closing a month. */
export async function countPendingEntriesInRange(
  tx: Tx,
  start: Date,
  endExclusive: Date
): Promise<Array<{ type: EntryType; count: number }>> {
  const results: Array<{ type: EntryType; count: number }> = [];
  for (const handler of handlers.values()) {
    const count = await handler.countPendingInRange(tx, start, endExclusive);
    if (count > 0) results.push({ type: handler.type, count });
  }
  return results;
}

/** Test helper only. */
export function resetEntryHandlersForTests(): void {
  handlers.clear();
}
