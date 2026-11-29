# System Blueprint: inventory-dashboard

---

## 1. Executive Summary

### Project Overview
**inventory-dashboard** is a read-only, single-service dashboard application built as a **modular monolith** on **Node.js 24 with TypeScript**. It provides a web-based UI to visualize inventory levels by fetching data from an external **Muxd** service via `GET /inventory`.

### Goals
- **Primary**: Display available quantity per SKU in a clean, responsive dashboard.
- **Reliability**: Gracefully handle Muxd unavailability with clear user-facing errors and structured backend observability.
- **Simplicity**: Zero persistent storage, zero authentication complexity, single deployable artifact.
- **Operability**: Health checks, structured logging, and metrics for container orchestration (Kubernetes/ECS).

### Non-Goals
- Data persistence or caching (explicitly prohibited).
- Authentication/Authorization (read-only public dashboard).
- Multi-service decomposition (architectural decision: modular monolith).

---

## 2. Architecture Overview

### High-Level Context Diagram
```mermaid
flowchart LR
    subgraph Client["Client Layer"]
        Browser["🌐 Browser (User)"]
    end

    subgraph Edge["Edge / Gateway"]
        Nginx["🔧 Nginx API Gateway\n:443 (TLS) → :8001"]
    end

    subgraph App["Application Layer"]
        Dashboard["📦 inventory-dashboard\n(Node.js 24 / TypeScript / Express)\nPort: 8001"]
    end

    subgraph External["External Dependencies"]
        Muxd["☁️ Muxd Service\nGET /inventory"]
    end

    Browser -->|HTTPS /, /api/inventory, /health| Nginx
    Nginx -->|HTTP /, /api/inventory, /health| Dashboard
    Dashboard -->|HTTP GET /inventory (timeout, retry, circuit breaker)| Muxd

    style Dashboard fill:#1f77b4,color:#fff
    style Nginx fill:#ff7f0e,color:#fff
    style Muxd fill:#2ca02c,color:#fff
    style Browser fill:#d62728,color:#fff
```

### Internal Module Structure (Modular Monolith)
```mermaid
flowchart TD
    subgraph Service["inventory-dashboard (Single Process)"]
        direction TB
        Entry["src/index.ts\n(Express Bootstrap)"]
        Routes["src/routes/\n- health.ts\n- dashboard.ts\n- api/inventory.ts"]
        Client["src/clients/\n- muxd-client.ts\n  (fetch, timeout, retry, breaker)"]
        Errors["src/errors/\n- AppError.ts\n- MuxdUnavailableError.ts"]
        UI["src/ui/\n- dashboard.html (embedded)\n- render.ts (SSR helpers)"]
        Types["src/types/\n- inventory.ts\n- api.ts"]
        Config["src/config/\n- env.ts (validated)"]
    end

    Entry --> Routes
    Routes --> Client
    Routes --> UI
    Routes --> Errors
    Client --> Types
    Client --> Config
    Errors --> Types
    UI --> Types
    Config --> Types
```

---

## 3. Service Catalog

| Attribute | Detail |
| :--- | :--- |
| **Service Name** | `inventory-dashboard` |
| **Language / Runtime** | TypeScript 5.x / Node.js 24 LTS |
| **Framework** | Express 4.x (minimal, no ORM, no templating engine) |
| **Port** | `8001` (HTTP) |
| **Responsibility** | 1. Serve dashboard HTML/JS/UI assets.<br>2. Proxy `GET /api/inventory` → Muxd `GET /inventory`.<br>3. Implement resilience (timeout, retry, circuit breaker).<br>4. Expose `/health` for liveness/readiness probes. |
| **Communication Style** | Synchronous REST (Outbound to Muxd), Synchronous REST (Inbound from Nginx) |
| **Dependencies** | **None** (No database, no message broker, no internal services) |
| **External Dependencies** | Muxd API (`GET /inventory`) |
| **Deployment Unit** | Single Docker Container (Distroless/Alpine) |

---

## 4. Data Architecture

### 4.1 Database Design
**No databases are used.** This is a hard constraint.
- **State**: Stateless.
- **Persistence**: None.
- **Caching**: None (on-demand fetch only).

### 4.2 Data Flow
```mermaid
sequenceDiagram
    actor User
    participant Nginx
    participant Dashboard as inventory-dashboard
    participant Muxd

    User->>Nginx: GET / (Dashboard UI)
    Nginx->>Dashboard: GET /
    Dashboard-->>Nginx: 200 OK (HTML + Embedded JS)
    Nginx-->>User: HTML Page

    User->>Nginx: GET /api/inventory (AJAX/Fetch)
    Nginx->>Dashboard: GET /api/inventory
    Dashboard->>Muxd: GET /inventory (Timeout: 3s, Retry: 2x)
    alt Muxd Success
        Muxd-->>Dashboard: 200 OK [{sku, qty, ...}]
        Dashboard-->>Nginx: 200 OK {data: [...], meta: {...}}
    else Muxd Failure (Timeout/5xx/Network)
        Dashboard-->>Nginx: 503 Service Unavailable {error: "MUXD_UNAVAILABLE", message: "..."}
    end
    Nginx-->>User: Response
    User->>Browser: Render Table / Show Error Toast
```

### 4.3 Domain Types (TypeScript Contracts)
*Defined in `src/types/inventory.ts`*

```typescript
// Raw response from Muxd (assumed structure)
export interface MuxdInventoryItem {
  sku: string;
  availableQuantity: number;
  // Muxd may return other fields; we ignore unknowns via strict typing
  [key: string]: unknown;
}

// Internal normalized shape
export interface InventoryItem {
  sku: string;
  availableQuantity: number;
}

// API Response Envelope
export interface InventoryApiResponse {
  data: InventoryItem[];
  meta: {
    source: 'muxd';
    fetchedAt: string; // ISO 8601
    itemCount: number;
  };
}

// Error Response Envelope (Standardized)
export interface ApiErrorResponse {
  error: string;       // Machine-readable code (e.g., "MUXD_UNAVAILABLE")
  message: string;     // Human-readable
  statusCode: number;  // HTTP Status
  timestamp: string;   // ISO 8601
  requestId: string;   // Correlation ID
}
```

---

## 5. API Design

Base Path: `/` (served via Nginx at root)
All responses: `Content-Type: application/json` (except `/` which is `text/html`).

### 5.1 Endpoint Definitions

#### `GET /health`
**Health Check** — Used by Kubernetes Liveness/Readiness probes & Nginx upstream checks.
- **Auth**: None
- **Rate Limit**: Exempt (or high limit)

| Scenario | Response |
| :--- | :--- |
| **200 OK** | Service is healthy (process up, event loop not blocked). |
| **503 Service Unavailable** | Critical dependency failure (not applicable here as no deps required for health), or shutdown in progress. |

**Response Body (200):**
```json
{
  "status": "ok",
  "service": "inventory-dashboard",
  "version": "1.0.0", // from package.json
  "timestamp": "2024-01-15T10:30:00.000Z",
  "uptimeSeconds": 3600
}
```

---

#### `GET /`
**Dashboard UI** — Server-Side Rendered (or static) HTML page.
- **Auth**: None
- **Response**: `text/html; charset=utf-8`
- **Behavior**: Returns a single HTML document containing:
  1. Semantic HTML structure (Table skeleton).
  2. Inlined/Linked CSS (minimal, no framework).
  3. Embedded Vanilla TypeScript (compiled to ES2022 JS) module to fetch `/api/inventory` and hydrate the table.
  4. Error boundary UI (hidden by default) for Muxd failures.

---

#### `GET /api/inventory`
**Inventory Data Proxy** — Fetches from Muxd, normalizes, returns envelope.
- **Auth**: None
- **Query Params**: None (Muxd endpoint takes none per spec).
- **Headers**: `X-Request-ID` (generated by Nginx or service) propagated to Muxd.

| Scenario | Status | Response Body |
| :--- | :--- | :--- |
| **Success** | `200 OK` | `InventoryApiResponse` |
| **Muxd Timeout / Network Error** | `503 Service Unavailable` | `ApiErrorResponse` (`error: "MUXD_TIMEOUT"`) |
| **Muxd 5xx / 429** | `503 Service Unavailable` | `ApiErrorResponse` (`error: "MUXD_UNAVAILABLE"`) |
| **Muxd 4xx (Client Error)** | `502 Bad Gateway` | `ApiErrorResponse` (`error: "MUXD_CLIENT_ERROR"`) |
| **Circuit Breaker Open** | `503 Service Unavailable` | `ApiErrorResponse` (`error: "MUXD_CIRCUIT_OPEN"`) |

**Success Response Example:**
```json
{
  "data": [
    { "sku": "SKU-001", "availableQuantity": 150 },
    { "sku": "SKU-002", "availableQuantity": 0 },
    { "sku": "SKU-003", "availableQuantity": 42 }
  ],
  "meta": {
    "source": "muxd",
    "fetchedAt": "2024-01-15T10:30:05.123Z",
    "itemCount": 3
  }
}
```

**Error Response Example (503):**
```json
{
  "error": "MUXD_UNAVAILABLE",
  "message": "Inventory service is temporarily unavailable. Please try again later.",
  "statusCode": 503,
  "timestamp": "2024-01-15T10:30:05.500Z",
  "requestId": "req-abc-123"
}
```

---

## 6. Communication Patterns

| Direction | Protocol | Pattern | Details |
| :--- | :--- | :--- | :--- |
| **Client → Nginx** | HTTPS/1.1 / h2 | Request/Response | TLS Termination at Nginx. |
| **Nginx → Dashboard** | HTTP/1.1 | Request/Response | Internal VPC/Cluster network. Keep-alive enabled. |
| **Dashboard → Muxd** | HTTPS/1.1 | Request/Response (Fan-out: 1) | **Resilience Pattern**: Timeout (3s) → Retry (2x, Exponential Backoff 100ms/200ms) → Circuit Breaker (5 failures → Open 30s). |
| **Dashboard → Stdout** | Structured JSON Logs | Fire-and-Forget | Pino logger. Correlated via `requestId`. |

### Resilience Detail: Muxd Client (`src/clients/muxd-client.ts`)
```mermaid
stateDiagram-v2
    [*] --> Closed: Start
    Closed --> Open: Failure Threshold Reached (5 errors in 10s)
    Open --> HalfOpen: Reset Timeout (30s)
    HalfOpen --> Closed: Test Request Success
    HalfOpen --> Open: Test Request Fails
    
    note right of Closed: Normal Operation\nFetch -> Success/Transient Fail
    note right of Open: Fast Fail\nReturn 503 immediately\nNo network call
    note right of HalfOpen: Probe\nAllow 1 request to test health
```

---

## 7. Infrastructure

### 7.1 Containerization (`Dockerfile`)
```dockerfile
# syntax=docker/dockerfile:1.7
# Build Stage
FROM node:24-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev 2>/dev/null || npm ci # Handle lockfile sync
COPY . .
RUN npm run build # tsc -p tsconfig.json

# Runtime Stage (Distroless for security/size)
FROM gcr.io/distroless/nodejs24-debian12:nonroot
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./
EXPOSE 8001
USER nonroot:nonroot
ENTRYPOINT ["node", "dist/index.js"]
```

### 7.2 Orchestration (Kubernetes Manifest Snippet)
```yaml
# deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: inventory-dashboard
spec:
  replicas: 3 # HA for Single Point of Failure mitigation
  selector:
    matchLabels:
      app: inventory-dashboard
  template:
    metadata:
      labels:
        app: inventory-dashboard
      annotations:
        prometheus.io/scrape: "true"
        prometheus.io/port: "8001"
        prometheus.io/path: "/metrics" # If adding prom-client later
    spec:
      containers:
      - name: app
        image: ghcr.io/your-org/inventory-dashboard:sha-<commit>
        ports:
        - containerPort: 8001
          name: http
        env:
        - name: MUXD_BASE_URL
          valueFrom:
            secretKeyRef:
              name: muxd-credentials
              key: base_url # e.g., https://api.muxd.internal
        - name: MUXD_TIMEOUT_MS
          value: "3000"
        - name: LOG_LEVEL
          value: "info"
        readinessProbe:
          httpGet:
            path: /health
            port: 8001
          initialDelaySeconds: 5
          periodSeconds: 10
        livenessProbe:
          httpGet:
            path: /health
            port: 8001
          initialDelaySeconds: 15
          periodSeconds: 20
        resources:
          requests:
            memory: "64Mi"
            cpu: "50m"
          limits:
            memory: "128Mi"
            cpu: "200m"
---
# service.yaml
apiVersion: v1
kind: Service
metadata:
  name: inventory-dashboard
spec:
  selector:
    app: inventory-dashboard
  ports:
  - port: 80
    targetPort: 8001
    name: http
```

### 7.3 Nginx Configuration (`nginx.conf` snippet)
```nginx
upstream inventory_dashboard {
    least_conn;
    server inventory-dashboard:8001 max_fails=3 fail_timeout=10s;
    keepalive 32;
}

server {
    listen 443 ssl http2;
    server_name dashboard.example.com;

    ssl_certificate /etc/ssl/certs/tls.crt;
    ssl_certificate_key /etc/ssl/private/tls.key;

    # Rate Limiting
    limit_req_zone $binary_remote_addr zone=api_limit:10m rate=100r/s;
    limit_req_zone $binary_remote_addr zone=ui_limit:10m rate=30r/s;

    location /health {
        proxy_pass http://inventory_dashboard;
        proxy_set_header Host $host;
        access_log off; # Reduce noise
    }

    location /api/inventory {
        limit_req zone=api_limit burst=20 nodelay;
        proxy_pass http://inventory_dashboard;
        proxy_set_header Host $host;
        proxy_set_header X-Request-ID $request_id; # Generate correlation ID
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 5s; # > Dashboard timeout (3s) + buffer
    }

    location / {
        limit_req zone=ui_limit burst=50 nodelay;
        proxy_pass http://inventory_dashboard;
        proxy_set_header Host $host;
        proxy_set_header X-Request-ID $request_id;
    }
}
```

---

## 8. Architecture Decision Records (ADRs)

### ADR-001: Single Service Architecture (Modular Monolith)
- **Status**: Accepted
- **Context**: Read-only dashboard, single external dependency (Muxd), no persistence, no auth.
- **Decision**: Single TypeScript/Express service in `services/inventory-dashboard/`. Internal modules for client, routes, errors, UI.
- **Rationale**: Avoids distributed system overhead (latency, discovery, observability complexity) for trivial use case.
- **Consequences**: 
  - (+) Simple CI/CD, zero inter-service latency, trivial debugging.
  - (-) No independent scaling (UI vs Proxy); mitigated by statelessness and horizontal pod autoscaling.

### ADR-002: No Database Integration
- **Status**: Accepted
- **Context**: Explicit constraint: "No database allowed", "Read-only".
- **Decision**: Zero persistence. Fetch on-demand from Muxd.
- **Rationale**: Compliance. Eliminates schema migrations, backups, connection pooling, consistency models.
- **Consequences**: 
  - (+) Zero storage cost, trivial horizontal scaling.
  - (-) Every request hits Muxd. Acceptable for scale; caching (Redis) can be added later as a sidecar if required.

### ADR-003: Error Handling for Muxd Unavailability
- **Status**: Accepted
- **Context**: Requirement: "Clear error message when Muxd unreachable".
- **Decision**: Typed `MuxdClient` with: Native `fetch` + `AbortController` (Timeout), `async-retry` logic (2 retries), `opossum` or custom Circuit Breaker (5 failures/10s → Open 30s). Returns structured `503` + `ApiErrorResponse`. UI shows toast/banner.
- **Rationale**: Prevents cascade failures, provides operator visibility (logs/metrics), actionable UX.
- **Consequences**: 
  - (+) Production-grade resilience, observable failure modes.
  - (-) ~100 lines of boilerplate vs naive `fetch`. Justified by SLA requirements.

### ADR-004: Node.js 24 with Strict TypeScript
- **Status**: Accepted
- **Context**: Constraint: "TypeScript on Node.js 24".
- **Decision**: Target Node 24 LTS. `tsconfig.json`: `strict: true`, `noImplicitAny: true`, `exactOptionalPropertyTypes: true`. Use global `fetch` (Node 18+). No `axios`/`got`.
- **Rationale**: Modern stdlib (fetch, test runner), LTS support, performance. Strict TS catches contract drift. Native fetch reduces supply chain risk (0 deps for HTTP).
- **Consequences**: 
  - (+) Modern runtime, small `node_modules`, type-safe external contracts.
  - (-) CI/CD/Prod must provide Node 24 (standardized).

---

## 9. Security Architecture

### 9.1 Network & Transport
- **TLS Termination**: Nginx (Edge). Internal cluster communication: mTLS (via Service Mesh like Istio/Linkerd) or plain HTTP (Zero Trust VPC).
- **Headers**: Nginx injects `X-Request-ID` (UUIDv4). Dashboard propagates to Muxd. Helps distributed tracing.

### 9.2 Application Security
- **Authentication**: **None**. Public read-only dashboard.
- **Authorization**: **None**.
- **Input Validation**: 
  - Inbound: No query/body params accepted on `/api/inventory`.
  - Outbound: Muxd response validated against `MuxdInventoryItem[]` schema (Zod or `typebox`) before normalization. Prevents prototype pollution / malformed data crashes.
- **Dependency Hardening**: 
  - `npm audit` in CI.
  - `package-lock.json` committed.
  - Minimal dependencies: `express`, `pino`, `zod` (validation), `opossum` (breaker). No frontend framework.

### 9.3 Secrets Management
- **Muxd Base URL / API Keys**: Stored in Kubernetes `Secret` (`muxd-credentials`), mounted as Env Vars.
- **No secrets in code/image**. Dockerfile uses `distroless` non-root user.

### 9.4 Supply Chain
- **SBOM**: Generated via `syft` in CI.
- **Image Signing**: `cosign` keyless signing to GHCR.
- **Base Image**: `node:24-alpine` (build) → `gcr.io/distroless/nodejs24-debian12` (run). Pinned digests in `Dockerfile`.

---

## 10. Observability

### 10.1 Logging (Structured JSON via Pino)
**Output**: Stdout (collected by Fluent Bit / Vector → Loki / Elastic / CloudWatch).
**Fields**: `timestamp`, `level`, `service: "inventory-dashboard"`, `requestId`, `traceId` (if W3C TraceContext propagated), `msg`, `err` (serialized), `durationMs` (for `/api/inventory`).

**Log Levels**:
- `info`: Inbound request (method, path, ip), Outbound Muxd call (url, attempt).
- `warn`: Muxd retry attempt, Circuit Breaker Open.
- `error`: Muxd final failure, Unhandled exception.

### 10.2 Metrics (Prometheus Format `/metrics` — *Future Enhancement*)
*Current Spec doesn't mandate `/metrics`, but standard for Node 24/Express.*
If added (`prom-client`):
- `http_requests_total{service, method, path, code}`
- `http_request_duration_seconds{service, method, path}`
- `muxd_requests_total{outcome="success|timeout|error|circuit_open"}`
- `muxd_request_duration_seconds`
- `circuit_breaker_state{state="closed|open|half_open"}`
- `nodejs_eventloop_lag_seconds`, `process_resident_memory_bytes`

### 10.3 Distributed Tracing (W3C TraceContext)
- **Propagation**: Nginx generates `traceparent` if missing. Dashboard reads `traceparent` header, injects into Muxd outbound call.
- **Exporter**: OTLP (OpenTelemetry Collector Sidecar) → Tempo / Jaeger / Datadog.
- **Spans**: 
  1. `HTTP GET /api/inventory` (Server Span)
  2. `HTTP GET /inventory` (Client Span to Muxd) — includes retry/circuit events as Span Events.

### 10.4 Health & Readiness
- **`/health`**: Liveness (Process alive) + Readiness (Event loop lag < threshold). No dependency checks (Muxd is external, dashboard degrades gracefully via 503).

---

## 11. Getting Started

### Prerequisites
- **Node.js**: v24.x (Use `nvm` / `volta` / `fnm`)
- **Package Manager**: `npm` (v10+) or `pnpm` (v9+)
- **Docker**: v24+ (for container build/test)
- **Muxd Endpoint**: Accessible `MUXD_BASE_URL` (e.g., `https://api.muxd.dev`)

### 1. Clone & Install
```bash
git clone https://github.com/your-org/inventory-dashboard.git
cd inventory-dashboard
npm ci
```

### 2. Configuration (`.env` for local dev)
Create `.env` in root (gitignored):
```dotenv
# Required
MUXD_BASE_URL=https://api.muxd.example.com
MUXD_TIMEOUT_MS=3000

# Optional
PORT=8001
LOG_LEVEL=debug
NODE_ENV=development
```

### 3. Run Locally (Development)
```bash
# Compiles TS + Watch mode (using --watch flag in Node 24 / tsx)
npm run dev 
# Output: 🚀 inventory-dashboard listening on http://localhost:8001
```
*Visit `http://localhost:8001` → Dashboard UI.*
*Visit `http://localhost:8001/api/inventory` → JSON Proxy.*
*Visit `http://localhost:8001/health` → Health Check.*

### 4. Run Tests
```bash
# Unit + Integration (Node 24 native test runner: node --test)
npm test

# Coverage
npm run test:coverage
```

### 5. Build Production Artifact
```bash
npm run build     # tsc -p tsconfig.json -> dist/
npm run start     # node dist/index.js
```

### 6. Docker Build & Run (Local Simulation)
```bash
docker build -t inventory-dashboard:local .
docker run --rm -p 8001:8001 \
  -e MUXD_BASE_URL="https://api.muxd.example.com" \
  -e LOG_LEVEL="info" \
  inventory-dashboard:local
```

### 7. Project Structure (Scaffolded)
```text
inventory-dashboard/
├── .github/workflows/ci.yml      # CI: Lint, Test, Build, Docker, SBOM, Sign
├── .dockerignore
├── Dockerfile
├── package.json
├── tsconfig.json
├── .env.example
├── src/
│   ├── index.ts                  # Bootstrap: Config -> Logger -> Express -> Routes -> Listen
│   ├── config/
│   │   └── env.ts                # Zod validated config schema
│   ├── types/
│   │   ├── inventory.ts          # Domain types (InventoryItem, ApiResponse)
│   │   └── api.ts                # Error types
│   ├── errors/
│   │   ├── AppError.ts           # Base operational error class
│   │   └── MuxdErrors.ts         # MuxdUnavailableError, MuxdTimeoutError, CircuitOpenError
│   ├── clients/
│   │   └── muxd-client.ts        # Resilient fetch wrapper (Timeout, Retry, Breaker)
│   ├── routes/
│   │   ├── health.ts             # GET /health
│   │   ├── dashboard.ts          # GET / (HTML response)
│   │   └── api/
│   │       └── inventory.ts      # GET /api/inventory
│   ├── ui/
│   │   ├── dashboard.html        # Template string or file read at startup
│   │   └── dashboard.ts          # Client-side TS (compiled to public/dashboard.js)
│   └── middleware/
│       ├── requestId.ts          # Attach req.id
│       ├── errorHandler.ts       # Centralized error -> JSON/HTML response
│       └── logging.ts            # Pino http logger
├── test/
│   ├── unit/
│   │   └── muxd-client.test.ts
│   └── integration/
│       └── routes.test.ts
└── dist/                         # Generated (gitignored)
```

---

**Document Version**: 1.0  
**Author**: Technical Architect  
**Last Updated**: 2024-01-15