import express, { Request, Response } from 'express';

const app = express();
const PORT = process.env.PORT || 4317;

app.use(express.json());

// TODO: Implement in-memory inventory store (Map<sku, quantity>)
// TODO: Implement reservation store with TTL (Map<orderId, { sku, qty, expiresAt }>)
// TODO: Implement atomic check-and-decrement for POST /orders
// TODO: Implement deterministic hold release on expiry (setInterval or priority queue)

app.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'order-reservation-service' });
});

// TODO: POST /orders - create 15-minute reservation
//   - Validate SKU exists and has sufficient quantity
//   - Atomically decrement available inventory
//   - Create reservation record with expiresAt = now + 15min
//   - Return { orderId, expiresAt }

// TODO: Background job - scan reservations every minute
//   - For expired reservations, increment inventory back
//   - Remove expired reservation records

app.listen(PORT, () => {
  console.log(`order-reservation-service listening on port ${PORT}`);
});
