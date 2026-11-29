export const config = {
  port: parseInt(process.env.PORT || '8001', 10),
  muxdBaseUrl: process.env.MUXD_BASE_URL || 'http://localhost:8000',
  muxdTimeoutMs: parseInt(process.env.MUXD_TIMEOUT_MS || '5000', 10),
};
