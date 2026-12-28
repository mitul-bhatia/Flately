process.env.DATABASE_URL = 'mongodb://localhost:27017/flately';
process.env.JWT_ACCESS_SECRET = 'dummy_secret_1234567890';
process.env.JWT_REFRESH_SECRET = 'dummy_refresh_secret_0987654321';
// Keep a caller-provided REDIS_URL so the Redis integration tests can run.
process.env.REDIS_URL = process.env.REDIS_URL ?? '';
