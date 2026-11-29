# muxd-order-reservation-api

[![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?logo=express&logoColor=white)](https://expressjs.com/)
[![Docker](https://img.shields.io/badge/Docker-multi--stage-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Port](https://img.shields.io/badge/port-4317-blue)]()
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

## Overview

`muxd-order-reservation-api` is a single-service order reservation API modeled on Muxd. It holds inventory in an in-memory `Map` keyed by SKU and issues reservations that expire exactly 15 minutes after creation. `POST /orders` performs an atomic check-and-decrement against the in-memory stock, and `GET /health` provides liveness on port `4317`. The service ships with a `Dockerfile` and a Docker Compose setup and intentionally uses no database.

## Architecture

A **monolith**: one TypeScript/Express process (`order-reservation-service`) owns the entire domain — inventory, reservations, and expiry timers. There is no database, cache, or gateway; state lives in process memory, so a restart resets inventory to its seed values. Reservation expiry is deterministic: each reservation carries a timer (or is swept by a single timer) that releases the hold 15 minutes after creation.

See [BLUEPRINT.md](BLUEPRINT.md) for the full design.

## Tech Stack

| Technology | Version | Purpose |
| --- | --- | --- |
| Node.js | 24 (`node:24` pinned base image) | Runtime; single-threaded event loop makes atomic check-and-decrement lock-free |
| TypeScript | 5.x | Compile-time safety for the reservation/inventory domain model |
| Express | 4.x | Minimal HTTP layer for the two endpoints |
| In-memory `Map` | (stdlib) | Inventory keyed by SKU, reservations keyed by reservation ID |
| Docker / Docker Compose | multi-stage build | Reproducible containerized builds and single-service startup |
| Kubernetes | — | Deployment target (see Deployment) |

No database is used, by design.

## Project Structure


muxd-order-reservation-api/
├── order-reservation-service/
│   ├── src/
│   │   ├── index.ts          # Express bootstrap, port 4317
│   │   ├── inventory.ts      # in-memory Map<SKU, qty> + atomic decrement
│   │   ├── reservations.ts   # reservation Map + 15-minute expiry
│   │   └── routes/
│   │       ├── orders.ts     # POST /orders
│   │       └── health.ts     # GET /health
│   ├── Dockerfile            # multi-stage TypeScript build on node:24
│   ├── package.json
│   └── tsconfig.json
├── docker-compose.yml        # single service, no database container
├── k8s/                      # Deployment + Service manifests
├── BLUEPRINT.md
└── README.md


## Quick Start

bash
# from the repository root
docker compose up --build


This starts the single service `order-reservation-service` on port **4317** (no database container is created).

bash
# liveness
curl http://localhost:4317/health

# create a 15-minute reservation
curl -X POST http://localhost:4317/orders \
  -H 'Content-Type: application/json' \
  -d '{ "sku": "ABC-123", "quantity": 2 }'


## Services

| Service | Responsibility | Port |
| --- | --- | --- |
| `order-reservation-service` | Single HTTP service that owns in-memory inventory, creates 15-minute order reservations via `POST /orders` with atomic check-and-decrement, releases holds deterministically on expiry, and exposes `GET /health` for liveness probes. | 4317 |

Communication: REST. Dependencies: none.

## API Overview

### order-reservation-service (`http://localhost:4317`)

| Method | Path | Description |
| --- | --- | --- |
| `POST` | `/orders` | Create a reservation: atomically checks stock and decrements inventory; returns a reservation ID held for 15 minutes. |
| `GET` | `/health` | Liveness probe; returns `200 OK` when the process is serving. |

## Deployment

Kubernetes manifests live in `k8s/`. There is no database to provision — the service is stateless from the cluster's perspective (inventory is in-memory and resets on restart).

bash
# build and push the image (replace with your registry)
docker build -t <registry>/muxd-order-reservation-api:1.0.0 ./order-reservation-service
docker push <registry>/muxd-order-reservation-api:1.0.0

# apply manifests
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml

# verify
kubectl get pods -l app=order-reservation-service
kubectl port-forward svc/order-reservation-service 4317:4317
curl http://localhost:4317/health


Configure the container liveness probe against `GET /health` on port `4317`. Run a single replica unless you add shared state — in-memory inventory is per-process.

## License

MIT — see [LICENSE](LICENSE).
