import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createOrder, expireOrders, getOrder } from "./orders.ts";
import type { OrderRequest, OrderState } from "./orders.ts";

const state: OrderState = {
  inventory: new Map([["MUG-01", 5], ["NOTEBOOK-01", 2]]),
  orders: new Map(),
  receipts: [],
};

const ORDER_ERROR_STATUS = {
  invalid_quantity: 400,
  unknown_sku: 404,
  out_of_stock: 409,
};

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readOrderRequest(request: IncomingMessage): Promise<OrderRequest | undefined> {
  const maxBodyBytes = 8_192;
  const chunks: Buffer[] = [];
  let bytes = 0;

  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes <= maxBodyBytes) {
      chunks.push(chunk);
    }
  }

  if (bytes > maxBodyBytes) {
    return undefined;
  }

  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (
      typeof body === "object" && body !== null &&
      "sku" in body && typeof body.sku === "string" && body.sku.trim() &&
      "quantity" in body && typeof body.quantity === "number"
    ) {
      return { sku: body.sku.trim(), quantity: body.quantity };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
  }

  return undefined;
}

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;

  if (request.method === "GET") {
    if (pathname === "/health") {
      return sendJson(response, 200, { status: "ok" });
    }

    if (pathname === "/inventory") {
      expireOrders(state);
      return sendJson(response, 200, Object.fromEntries(state.inventory));
    }

    if (pathname === "/receipts") {
      return sendJson(response, 200, state.receipts);
    }

    if (pathname.startsWith("/orders/")) {
      const order = getOrder(state, pathname.slice("/orders/".length));
      return order
        ? sendJson(response, 200, order)
        : sendJson(response, 404, { error: "order_not_found" });
    }
  }

  if (request.method === "POST" && pathname === "/orders") {
    const input = await readOrderRequest(request);
    if (!input) {
      return sendJson(response, 400, { error: "invalid_order_request" });
    }

    const result = createOrder(state, input);
    return result.ok
      ? sendJson(response, 201, result.order)
      : sendJson(response, ORDER_ERROR_STATUS[result.reason], { error: result.reason });
  }

  sendJson(response, 404, { error: "not_found" });
}

const server = createServer({ requestTimeout: 30_000 }, (request, response) => {
  handleRequest(request, response).catch((error: unknown) => {
    console.error(error);
    if (!response.destroyed) {
      sendJson(response, 500, { error: "internal_error" });
    }
  });
});

const port = Number(process.env.PORT ?? 4317);
server.listen(port, "127.0.0.1", () => {
  console.log(`Muxd listening on http://127.0.0.1:${port}`);
});
