import { randomUUID } from "node:crypto";
import { releaseStock, reserveStock } from "./inventory.ts";
import type { Inventory, ReservationResult } from "./inventory.ts";
import { sendReceipt } from "./notifications.ts";
import type { Receipt } from "./notifications.ts";

const ORDER_EXPIRY_MINUTES = 15;

export interface OrderRequest {
  sku: string;
  quantity: number;
}

export interface Order extends OrderRequest {
  id: string;
  createdAt: number;
  expiresAt: number;
  status: "reserved" | "expired";
}

export interface OrderState {
  inventory: Inventory;
  orders: Map<string, Order>;
  receipts: Receipt[];
}

export type OrderResult =
  | { ok: true; order: Order }
  | Extract<ReservationResult, { ok: false }>;

export function expireOrders(state: OrderState, now = Date.now()): void {
  for (const order of state.orders.values()) {
    if (order.status === "reserved" && now >= order.expiresAt) {
      order.status = "expired";
      releaseStock(state.inventory, order.sku, order.quantity);
    }
  }
}

export function createOrder(
  state: OrderState,
  { sku, quantity }: OrderRequest,
  now = Date.now(),
): OrderResult {
  expireOrders(state, now);

  const reservation = reserveStock(state.inventory, sku, quantity);
  if (!reservation.ok) {
    return reservation;
  }

  const order: Order = {
    id: randomUUID(),
    sku,
    quantity,
    createdAt: now,
    expiresAt: now + ORDER_EXPIRY_MINUTES * 60_000,
    status: "reserved",
  };

  state.orders.set(order.id, order);
  sendReceipt(state.receipts, { orderId: order.id, sku, quantity, sentAt: now });
  return { ok: true, order: { ...order } };
}

export function getOrder(
  state: OrderState,
  id: string,
  now = Date.now(),
): Order | undefined {
  expireOrders(state, now);
  const order = state.orders.get(id);
  return order && { ...order };
}
