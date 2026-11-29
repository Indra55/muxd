# order-reservation-service

Single HTTP service that owns in-memory inventory and manages 15-minute order reservations.

## Responsibility
- In-memory inventory ownership
- Atomic check-and-decrement for order creation
- Deterministic hold release on 15-minute expiry

## Port
- **4317** (HTTP)

## Communication
- REST (JSON over HTTP)

## Endpoints
- `GET /health` — Liveness probe
- `POST /orders` — Create reservation (TODO)

## Run Locally
bash
npm install
npm run dev


## Docker
bash
docker build -t order-reservation-service .
docker run -p 4317:4317 order-reservation-service

