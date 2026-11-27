export type Inventory = Map<string, number>;

export type ReservationResult =
  | { ok: true }
  | { ok: false; reason: "invalid_quantity" | "unknown_sku" | "out_of_stock" };

export function reserveStock(
  inventory: Inventory,
  sku: string,
  quantity: number,
): ReservationResult {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    return { ok: false, reason: "invalid_quantity" };
  }

  const available = inventory.get(sku);
  if (available === undefined) {
    return { ok: false, reason: "unknown_sku" };
  }

  if (available < quantity) {
    return { ok: false, reason: "out_of_stock" };
  }

  inventory.set(sku, available - quantity);
  return { ok: true };
}

export function releaseStock(inventory: Inventory, sku: string, quantity: number): void {
  const available = inventory.get(sku) ?? 0;
  inventory.set(sku, available + quantity);
}
