# muxd-order-reservation-api — System Blueprint

**Document type:** System Blueprint
**Architecture style:** Monolith (single service)
**Runtime:** Node.js 24 · TypeScript · Express
**Exposure:** HTTP on port `4317`
**Persistence:** None (in-memory inventory + reservations)

---

## 1. Executive Summary

`muxd-order-reservation-api` is a single-service order reservation API modeled on Muxd. It owns an in-memory inventory of SKUs, accepts reservation requests over `POST /orders`, and holds the requested quantity against the SKU for exactly **15 minutes** before automatically releasing it back to stock. It exposes `GET /health` for container orchestration liveness probes.

**Goals**

- Provide a minimal, low-latency reservation surface: `POST /orders` and `GET /health` on port `4317`.
- Guarantee **no oversell** under concurrent requests within a single process via an atomic synchronous check-and-decrement on an in-memory `Map`.
- Release inventory holds **deterministically** 15 minutes after reservation creation.
- Ship as a reproducible, dependency-light container: a multi-stage `Dockerfile` on `node:24` plus a `docker-compose.yml` that starts **only** the service — no database container.

**Explicit non-goals (accepted constraints)**

- No database. Inventory and reservations are process-local and lost on restart.
- No additional microservices. The reservation domain lives in one process.
- No horizontal scaling. Correctness guarantees are scoped to a single instance.

---

## 2. Architecture Overview

The system is a single Express service. There is no API gateway product; the "custom gateway" behavior is limited to single-port routing and container orchestration probes.

```mermaid
flowchart LR
    Client["API Client / Load Tester"]

    subgraph Host["Docker Compose (single container)"]
        subgraph Svc["order-reservation-service :4317"]
            Router["Express Router"]
            Orders["POST /orders handler"]
            Health["GET /health handler"]
            Inventory["Inventory Map (SKU -> stock)"]
            Reservations["Reservations Map (id -> reservation)"]
            Expiry["Expiry Scheduler (setTimeout / sweep)"]
        end
    end

    Client -- "POST /orders (REST/JSON)" --> Router
    Client -- "GET /health (REST/JSON)" --> Router
    Router --> Orders
    Router --> Health
    Orders -- "atomic check-and-decrement" --> Inventory
    Orders -- "record expiresAt" --> Reservations
    Orders -- "schedule release" --> Expiry
    Expiry -- "restore stock at expiry" --> Inventory
    Health -- "read active count" --> Reservations
```

**Key characteristics**

- One process, one port (`4317`), two routes.
- All state is in-process memory; there are no network dependencies.
- Correctness under concurrency relies on the Node.js event loop executing synchronous handler code to completion.

---

## 3. Service Catalog

| Service | Language | Framework | Port | Responsibility | Communication | Dependencies |
|---|---|---|---|---|---|---|
| `order-reservation-service` | TypeScript | Express | `4317` | Owns in-memory inventory; creates 15-minute reservations via `POST /orders` with atomic check-and-decrement; releases holds deterministically on expiry; exposes `GET /health` for liveness probes. | REST | None |

**Internal modules (within the single service)**

| Module | Responsibility |
|---|---|
| `routes/orders.ts` | Validates input, performs atomic check-and-decrement, creates reservation, schedules expiry. |
| `routes/health.ts` | Returns structured liveness payload (status, uptime, timestamp, active reservation count). |
| `domain/inventory.ts` | In-memory `Map<SKU, stock>` and the synchronous reserve/release operations. |
| `domain/reservations.ts` | In-memory `Map<reservationId, Reservation>` with `expiresAt` tracking. |
| `domain/expiry.ts` | Timer/sweep logic that restores stock exactly 15 minutes after creation. |
| `app.ts` / `server.ts` | Express app wiring and listener bound to port `4317`. |

---

## 4. Data Architecture

There is **no database**. All state is held in two in-memory `Map` structures owned by `order-reservation-service`.

### 4.1 In-memory data model

```mermaid
erDiagram
    INVENTORY {
        string sku PK
        int stock
    }
    RESERVATION {
        string reservationId PK
        string sku FK
        int quantity
        string status
        datetime createdAt
        datetime expiresAt
    }
    INVENTORY ||--o{ RESERVATION : "held by"
```

| Store | Key | Value | Notes |
|---|---|---|---|
| `Inventory` | `sku` (string) | `stock` (integer) | Decremented on reservation, restored on expiry. |
| `Reservations` | `reservationId` (string) | `{ sku, quantity, status, createdAt, expiresAt }` | `status` transitions `active → released` (or `expired`). |

### 4.2 Data flow — reservation lifecycle

```mermaid
sequenceDiagram
    participant C as Client
    participant H as POST /orders handler
    participant I as Inventory Map
    participant R as Reservations Map
    participant T as Expiry Scheduler

    C->>H: POST /orders { sku, quantity }
    H->>H: validate input (400 on invalid)
    H->>I: lookup sku (404 if unknown)
    H->>I: atomic check-and-decrement (409 if insufficient)
    H->>R: store reservation with expiresAt = now + 15m
    H->>T: schedule release at expiresAt
    H-->>C: 201 Created { reservationId, expiresAt, ... }
    Note over T: 15 minutes later
    T->>I: restore stock for sku
    T->>R: mark reservation released/expired
```

### 4.3 Data lifecycle & durability

- **Durability:** None. Inventory and reservations are lost on process restart (accepted limitation).
- **Expiry:** Each reservation stores `expiresAt`; a timer (or periodic sweep as a safety net) restores stock at expiry.
- **Observability of state:** `expiresAt` is stored so expiry behavior is testable and inspectable.

---

## 5. API Design

Base URL: `http://localhost:4317`

### 5.1 `POST /orders`

Create a new order reservation against in-memory inventory. Atomically validates the requested SKU and quantity, decrements stock, and returns a reservation with a 15-minute expiry.

**Request**

```http
POST /orders
Content-Type: application/json

{
  "sku": "SKU-123",
  "quantity": 2
}
```

**Success response — `201 Created`**

```json
{
  "reservationId": "res_01HZX...",
  "sku": "SKU-123",
  "quantity": 2,
  "status": "active",
  "createdAt": "2025-01-01T12:00:00.000Z",
  "expiresAt": "2025-01-01T12:15:00.000Z"
}
```

**Error responses**

| Status | Condition | Example body |
|---|---|---|
| `400 Bad Request` | Invalid input (missing/invalid `sku` or `quantity`) | `{ "error": "invalid_input", "message": "quantity must be a positive integer" }` |
| `404 Not Found` | Unknown SKU | `{ "error": "unknown_sku", "message": "SKU-999 not found" }` |
| `409 Conflict` | Insufficient inventory | `{ "error": "insufficient_inventory", "message": "requested 5, available 2" }` |

### 5.2 `GET /health`

Return structured liveness status suitable for container orchestration probes.

**Request**

```http
GET /health
```

**Response — `200 OK`**

```json
{
  "status": "ok",
  "uptime": 1234.56,
  "timestamp": "2025-01-01T12:00:00.000Z",
  "activeReservations": 7
}
```

> The health payload intentionally does **not** expose inventory levels — only liveness signals and an aggregate active reservation count.

---

## 6. Communication Patterns

| Pattern | Used | Detail |
|---|---|---|
| Synchronous REST | Yes | Clients call `POST /orders` and `GET /health` over HTTP/JSON on port `4317`. |
| Asynchronous messaging | No | No queues, brokers, or event buses. |
| Service-to-service calls | No | Single service; no internal network calls. |
| Internal concurrency | Event loop | Atomic check-and-decrement relies on synchronous execution within a single handler (no `await` between check and write). |

**Concurrency model**

```mermaid
flowchart TD
    A["Incoming POST /orders"] --> B["Validate input"]
    B --> C{"SKU exists?"}
    C -- No --> D["404 unknown_sku"]
    C -- Yes --> E{"stock >= quantity?"}
    E -- No --> F["409 insufficient_inventory"]
    E -- Yes --> G["Synchronous: stock -= quantity"]
    G --> H["Create reservation + expiresAt"]
    H --> I["Schedule expiry timer"]
    I --> J["201 Created"]
```

Because the check-and-decrement is a single synchronous block on the Node.js event loop, no lock is required and no oversell can occur within the process.

---

## 7. Infrastructure

### 7.1 Deployment strategy

- **Containerized:** Multi-stage `Dockerfile` based on `node:24`.
  - **Build stage:** install dev dependencies, compile TypeScript to JavaScript.
  - **Runtime stage:** copy built output + production dependencies only; run the compiled server.
- **Orchestration:** `docker-compose.yml` starts a single `order-reservation-service` container mapped to host port `4317`. No database container.
- **Probes:** Container orchestration uses `GET /health` as the liveness probe.

### 7.2 Container topology

```mermaid
flowchart TB
    subgraph Compose["docker-compose"]
        S["order-reservation-service<br/>node:24 (multi-stage build)<br/>:4317"]
    end
    Host["Host :4317"] --> S
    Probe["Orchestration liveness probe"] -- "GET /health" --> S
```

### 7.3 Illustrative `docker-compose.yml`

```yaml
services:
  order-reservation-service:
    build:
      context: .
      dockerfile: Dockerfile
    ports:
      - "4317:4317"
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://localhost:4317/health"]
      interval: 10s
      timeout: 3s
      retries: 3
```

### 7.4 Illustrative multi-stage `Dockerfile`

```dockerfile
FROM node:24 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24 AS runtime
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 4317
CMD ["node", "dist/server.js"]
```

---

## 8. Architecture Decision Records (ADRs)

### ADR-001 — Use a single monolith service rather than microservices

- **Context:** Single-service order reservation API with two endpoints, in-memory inventory, and an explicit constraint of no additional microservices and no database.
- **Decision:** Implement the entire reservation domain as one TypeScript/Express service on port `4317`.
- **Rationale:** Splitting inventory, reservation, and health concerns into separate services would add network hops, deployment complexity, and distributed-state problems for no benefit at this scale. A monolith keeps the atomic check-and-decrement in one process — the simplest way to guarantee no oversell.
- **Consequences:**
  - ✅ Simplest deployment, lowest latency, no cross-service consistency issues.
  - ✅ Docker Compose needs only one container and no database.
  - ⚠️ Inventory is per-instance and lost on restart (explicitly accepted).
  - ⚠️ Horizontal scaling would require sticky routing or external state (out of scope).

### ADR-002 — Enforce atomic check-and-decrement in memory for concurrency safety

- **Context:** Concurrent `POST /orders` requests must not oversell inventory, and there is no database to provide transactional guarantees.
- **Decision:** Perform the stock check and decrement as a single synchronous operation on an in-memory `Map` within the request handler, with no `await` between check and write.
- **Rationale:** Node.js executes synchronous handler code to completion on the event loop, so a synchronous check-then-decrement is effectively atomic without locks. This satisfies correctness-under-concurrency while keeping latency minimal.
- **Consequences:**
  - ✅ No oversell under concurrent requests within a single process.
  - ✅ No lock contention or database round trips, preserving low latency.
  - ⚠️ Correctness guarantee is scoped to a single process instance.

### ADR-003 — Deterministic 15-minute expiry via scheduled release timers

- **Context:** Reservations must hold inventory for exactly 15 minutes and restore stock when the hold expires.
- **Decision:** Record an `expiresAt` timestamp per reservation and schedule release with a timer (`setTimeout` or a periodic sweep) that restores the reserved quantity to the SKU's stock at expiry.
- **Rationale:** Timers give deterministic release timing without polling a database, and storing `expiresAt` makes expiry observable and testable. A periodic sweep serves as a safety net for timer drift.
- **Consequences:**
  - ✅ Holds release exactly 15 minutes after creation and stock is restored automatically.
  - ✅ Expiry logic is testable via the stored `expiresAt` value.
  - ⚠️ Timers are lost on process restart along with in-memory inventory (accepted limitation).

### ADR-004 — Structured health endpoint for orchestration probes

- **Context:** Container orchestration needs a liveness signal, and the requirements call for observable health output.
- **Decision:** Expose `GET /health` returning JSON with `status`, `uptime`, `timestamp`, and active reservation count.
- **Rationale:** A structured JSON body is more useful to probes and operators than a bare `200`, and it avoids leaking internal inventory details while still confirming liveness.
- **Consequences:**
  - ✅ Probes and dashboards can consume a machine-readable health payload.
  - ✅ No sensitive inventory data is exposed.
  - ⚠️ Adds a small amount of response-shaping code to maintain.

### ADR-005 — Pin Node.js 24 and use multi-stage Docker build with Compose and no database

- **Context:** Constraints mandate Node.js 24, TypeScript, a `Dockerfile`, and Docker Compose with no database container.
- **Decision:** Use a multi-stage `Dockerfile` based on `node:24` to compile TypeScript and run the built output, and a `docker-compose.yml` that starts only the service container on port `4317`.
- **Rationale:** Pinning the runtime guarantees reproducible builds, and the multi-stage build keeps the runtime image free of dev dependencies. Compose with a single service directly satisfies the no-database constraint and keeps local startup trivial.
- **Consequences:**
  - ✅ Reproducible, dependency-light containerized builds.
  - ✅ Compose startup requires no database provisioning.
  - ⚠️ Image must be rebuilt to pick up code changes (acceptable for this scaffold).

---

## 9. Security Architecture

This scaffold is intentionally minimal; security is scoped to safe defaults rather than a full auth stack.

| Concern | Approach |
|---|---|
| **Authentication** | None in the scaffold. `POST /orders` and `GET /health` are unauthenticated. If exposed beyond local/dev, front with an authenticating proxy or add an API key middleware. |
| **Authorization** | Not applicable — single-tenant, no per-user resources. |
| **Secrets management** | No secrets required. No database credentials, no external API keys. Configuration (port, reservation TTL) is supplied via environment variables with safe defaults. |
| **Input validation** | `POST /orders` validates `sku` (non-empty string) and `quantity` (positive integer) before touching inventory; invalid input returns `400`. |
| **Information disclosure** | `GET /health` deliberately omits inventory levels; error bodies return stable error codes without stack traces. |
| **Transport** | HTTP on `4317` for local/Compose use. Terminate TLS at an ingress/proxy in any shared environment. |
| **Container hardening** | Multi-stage build excludes dev dependencies from the runtime image; run as a non-root user in production deployments. |

---

## 10. Observability

| Pillar | Strategy |
|---|---|
| **Logging** | Structured JSON logs to stdout (container-native). Log each `POST /orders` outcome (status code, SKU, quantity, reservationId) and each expiry release event. |
| **Metrics** | Expose counters/gauges for: `orders_created_total`, `orders_rejected_total{reason}`, `reservations_active` (gauge), `reservations_expired_total`, and HTTP request latency. Scrape via a `/metrics` endpoint if a Prometheus sidecar is added (out of scope for the base scaffold). |
| **Tracing** | Single-process service with no downstream calls, so distributed tracing is not required. Request-scoped correlation IDs in logs are sufficient. |
| **Health & liveness** | `GET /health` returns `status`, `uptime`, `timestamp`, and `activeReservations` for orchestration probes and dashboards. |
| **Alerting hooks** | Alert on repeated `GET /health` failures and on elevated `orders_rejected_total{reason="insufficient_inventory"}` if inventory starvation is a concern. |

**Health payload contract (recap)**

```json
{
  "status": "ok",
  "uptime": 1234.56,
  "timestamp": "2025-01-01T12:00:00.000Z",
  "activeReservations": 7
}
```

---

## 11. Getting Started

### 11.1 Prerequisites

- Node.js 24 (for local, non-container runs)
- Docker + Docker Compose (for containerized runs)

### 11.2 Run with Docker Compose (recommended)

```bash
# From the repository root
docker compose up --build
```

The service listens on `http://localhost:4317`.

### 11.3 Run locally (without Docker)

```bash
npm ci
npm run build
npm start        # starts the server on port 4317
# or, for development:
npm run dev
```

### 11.4 Smoke test

```bash
# Liveness
curl -s http://localhost:4317/health | jq

# Create a reservation
curl -s -X POST http://localhost:4317/orders \
  -H 'Content-Type: application/json' \
  -d '{"sku":"SKU-123","quantity":2}' | jq

# Insufficient inventory (expect 409)
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:4317/orders \
  -H 'Content-Type: application/json' \
  -d '{"sku":"SKU-123","quantity":9999}'

# Unknown SKU (expect 404)
curl -s -o /dev/null -w "%{http_code}\n" -X POST http://localhost:4317/orders \
  -H 'Content-Type: application/json' \
  -d '{"sku":"NOPE","quantity":1}'
```

### 11.5 Verifying expiry behavior

1. Create a reservation and note `expiresAt`.
2. Confirm stock is decremented (a subsequent large request returns `409`).
3. After 15 minutes, confirm the hold is released (the same large request now succeeds, or `activeReservations` in `/health` drops).

> **Note:** Restarting the process resets all in-memory inventory and reservations — this is expected and accepted per ADR-001 and ADR-003.

---

*End of blueprint — `muxd-order-reservation-api`.*