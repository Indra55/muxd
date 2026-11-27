# Architecture

`src/server.ts` handles HTTP and forwards valid order requests to `createOrder()` in `src/orders.ts`. The order service calls `reserveStock()` in `src/inventory.ts`. It stores an order and calls `sendReceipt()` in `src/notifications.ts` after a successful reservation. The inventory module owns the stock rules so the HTTP handler can stay focused on request parsing and status codes.

Reservations expire 15 minutes after creation. The next order or inventory operation checks deadlines and releases expired stock exactly once. Receipts are recorded in memory and remain visible after expiry. `test/orders.test.ts` uses a fixed clock to check the expiry boundary without waiting.

## Archon checks

| Feature | Action | Expected result |
| --- | --- | --- |
| Knowledge Graph | Index the repo and find `createOrder` | The graph contains the order, inventory, and notification files and their functions. |
| Codebase Intelligence | Ask what happens when stock is too low | The answer points to `reserveStock` and explains that the failed order produces no receipt. |
| Codebase Intelligence | Ask where refunds are handled | The answer acknowledges that it cannot find a refund implementation. |
| What-If Analyzer | Ask what changes if `reserveStock` becomes asynchronous | The answer identifies `createOrder` and its tests and explains why the receipt must wait for a successful reservation. |
| Onboarding Paths | Generate a backend engineer path | At least one module or starter task references the actual source files or endpoint behavior. |
| Push ingestion | Change the expiry value in `src/orders.ts` and update the expiry test, then push | After the webhook indexes the new commit, ask the expiry question again and check the new value against the cited source. |
| PR review | Open a branch that moves stock checks into the HTTP handler and leaves this document and the README stale | The review has a concrete change to discuss. Check the review comment and any README update on the PR branch. |
