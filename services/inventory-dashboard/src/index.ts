import express from 'express';
import { config } from './config';

const app = express();
app.use(express.json());

// Health check endpoint
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'inventory-dashboard' });
});

// TODO: Implement GET /dashboard - serve read-only dashboard UI
// TODO: Implement GET /api/inventory - fetch inventory from Muxd GET /inventory
// TODO: Add error handling for Muxd unavailability (circuit breaker / fallback)
// TODO: Display available quantity per SKU in dashboard response

app.listen(config.port, () => {
  console.log(`inventory-dashboard listening on port ${config.port}`);
});
