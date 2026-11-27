# Muxd

A small TypeScript order and inventory API for exercising Archon against a real repository. Its rules are simple enough to verify by reading the source, running tests, or making HTTP requests.

## Run locally

Use Node.js 24 or newer. The server and tests have no package installation step.

```sh
npm test
npm start
```

The server listens on `http://127.0.0.1:4317` by default. Set `PORT` to use another port. Inventory, orders, and receipts reset on restart.

| Request | Result |
| --- | --- |
| `GET /health` | Reports whether the API is up |
| `GET /inventory` | Returns available stock, including stock from expired reservations |
| `POST /orders` | Reserves stock and returns a new order |
| `GET /orders/<id>` | Returns the order and its current status |
| `GET /receipts` | Returns receipts recorded for successful orders |

```sh
curl -sS http://127.0.0.1:4317/orders \
  -H 'Content-Type: application/json' \
  -d '{"sku":"MUG-01","quantity":2}'
```

The initial stock is five mugs and two notebooks. Successful orders return HTTP 201 and expire after **15 minutes**. An order that exceeds available stock returns HTTP 409 without sending a receipt. For a static type check, run `npm ci` followed by `npm run typecheck`.

See [Architecture and Archon checks](docs/architecture.md) for the call chain, expected answers, and suggested changes to test.
