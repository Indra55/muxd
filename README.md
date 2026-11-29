# inventory-dashboard

![Node.js](https://img.shields.io/badge/Node.js-24-green)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)
![Express](https://img.shields.io/badge/Express-4.x-lightgrey)
![License](https://img.shields.io/badge/License-MIT-yellow)

## Overview

**inventory-dashboard** is a read-only dashboard that fetches inventory data from an external Muxd service via `GET /inventory` and displays available quantity per SKU. It provides clear error handling when Muxd is unreachable, ensuring the UI gracefully degrades instead of failing silently. Built as a single TypeScript service on Node.js 24 with no database dependency, it operates as a lightweight read-through proxy with a UI.

## Architecture

This project follows a **modular-monolith** architecture: a single deployable service with clean internal module boundaries for maintainability and testability. The service handles HTTP routing, external API integration, and server-side rendering of the dashboard UI. For the full architecture blueprint, see [BLUEPRINT.md](BLUEPRINT.md).

## Tech Stack

| Layer | Technology |
|-------|------------|
| Runtime | Node.js 24 |
| Language | TypeScript 5.x |
| Web Framework | Express 4.x |
| API Gateway | Nginx (TLS termination, rate limiting, load balancing) |
| Containerization | Docker, Docker Compose |
| Orchestration | Kubernetes |

## Project Structure


inventory-dashboard/
├── src/
│   ├── app.ts                 # Express app setup
│   ├── server.ts              # Entry point
│   ├── routes/
│   │   └── dashboard.ts       # Dashboard route handler
│   ├── services/
│   │   └── muxd-client.ts     # Muxd API client with error handling
│   ├── views/
│   │   └── dashboard.ejs      # Server-rendered dashboard template
│   └── types/
│       └── inventory.ts       # TypeScript interfaces for inventory data
├── public/
│   └── style.css              # Static styles
├── Dockerfile
├── docker-compose.yml
├── package.json
├── tsconfig.json
└── README.md


## Quick Start

bash
# Start the service with Docker Compose
# Service: inventory-dashboard on port 8001
docker compose up --build


Then open http://localhost:8001 in your browser.

## Services

| Service | Responsibility | Port |
|---------|----------------|------|
| inventory-dashboard | Serves read-only dashboard UI, fetches inventory from Muxd GET /inventory, displays available quantity per SKU with error handling for Muxd unavailability | 8001 |

## API Overview

### inventory-dashboard (port 8001)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/` | Renders the inventory dashboard UI |
| GET | `/health` | Health check endpoint |

The service proxies requests to the external Muxd `GET /inventory` endpoint and transforms the response for display.

## Deployment

### Kubernetes

bash
# Apply manifests (deployment, service, ingress)
kubectl apply -f k8s/


- **Deployment**: 2+ replicas for HA, resource limits (CPU: 500m, Memory: 256Mi)
- **Service**: ClusterIP on port 8001
- **Ingress**: Nginx ingress with TLS termination, rate limiting (100 req/s)
- **ConfigMap**: Muxd base URL (`MUXD_BASE_URL`)
- **Readiness/Liveness**: `/health` endpoint

## License

MIT License — see [LICENSE](LICENSE) for details.
