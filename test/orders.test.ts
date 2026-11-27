import assert from "node:assert/strict";
import { test } from "node:test";
import { createOrder, getOrder } from "../src/orders.ts";
import type { OrderState } from "../src/orders.ts";

const start = Date.UTC(2026, 0, 1);

function createTestState(): OrderState {
  return {
    inventory: new Map([["MUG-01", 5]]),
    orders: new Map(),
    receipts: [],
  };
}

test("a successful order reserves stock and sends one receipt", () => {
  const state = createTestState();
  const result = createOrder(state, { sku: "MUG-01", quantity: 2 }, start);

  assert.equal(result.ok, true);
  assert.equal(result.order.status, "reserved");
  assert.equal(result.order.expiresAt, start + 15 * 60_000);
  assert.equal(state.inventory.get("MUG-01"), 3);
  assert.deepEqual(state.receipts, [
    { orderId: result.order.id, sku: "MUG-01", quantity: 2, sentAt: start },
  ]);
  assert.deepEqual(getOrder(state, result.order.id, start), result.order);
});

test("an out-of-stock order leaves inventory and receipts unchanged", () => {
  const state = createTestState();
  const result = createOrder(state, { sku: "MUG-01", quantity: 6 }, start);

  assert.deepEqual(result, { ok: false, reason: "out_of_stock" });
  assert.equal(state.inventory.get("MUG-01"), 5);
  assert.equal(state.orders.size, 0);
  assert.equal(state.receipts.length, 0);
});

test("unknown SKUs and invalid quantities produce no receipts", () => {
  const state = createTestState();

  assert.deepEqual(createOrder(state, { sku: "MISSING", quantity: 1 }, start), {
    ok: false, reason: "unknown_sku",
  });
  assert.deepEqual(createOrder(state, { sku: "MUG-01", quantity: -1 }, start), {
    ok: false, reason: "invalid_quantity",
  });
  assert.equal(state.receipts.length, 0);
});

test("an order expires at the deadline and restores its reservation once", () => {
  const state = createTestState();
  const result = createOrder(state, { sku: "MUG-01", quantity: 2 }, start);
  assert.equal(result.ok, true);

  const { id, expiresAt } = result.order;
  assert.equal(getOrder(state, id, expiresAt - 1)?.status, "reserved");
  assert.equal(state.inventory.get("MUG-01"), 3);
  assert.equal(getOrder(state, id, expiresAt)?.status, "expired");
  assert.equal(getOrder(state, id, expiresAt + 1)?.status, "expired");
  assert.equal(state.inventory.get("MUG-01"), 5);
  assert.equal(state.receipts.length, 1);
});
