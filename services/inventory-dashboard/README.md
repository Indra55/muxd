# inventory-dashboard

**Responsibility**: Serves a read-only dashboard UI that fetches inventory data from the external Muxd service (GET /inventory) and displays available quantity per SKU. Includes error handling for Muxd unavailability.

**Port**: 8001

**Communication**: REST (HTTP/JSON)

## Environment Variables
- `PORT` - Server port (default: 8001)
- `MUXD_BASE_URL` - Base URL of Muxd service (default: http://localhost:8000)
- `MUXD_TIMEOUT_MS` - Request timeout for Muxd calls (default: 5000)

## Running Locally
bash
npm install
npm run dev


## Docker
bash
docker build -t inventory-dashboard .
docker run -p 8001:8001 inventory-dashboard

