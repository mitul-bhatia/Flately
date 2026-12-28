import Redis from 'ioredis';
import env from './env';

let redisClient: Redis | null = null;

export function isRedisConfigured(): boolean {
  return Boolean(env.REDIS_URL);
}

export function getRedisClient(): Redis | null {
  if (!env.REDIS_URL) {
    return null;
  }

  if (!redisClient) {
    redisClient = new Redis(env.REDIS_URL, {
      // Fail fast rather than queue forever: every caller of the cache is
      // written to work without it, so a slow Redis must not hold a request open.
      maxRetriesPerRequest: 2,
      commandTimeout: 2000,
      enableReadyCheck: true,
      connectTimeout: 5000,
      retryStrategy: (attempt) => Math.min(attempt * 200, 2000),
      lazyConnect: false,
    });

    redisClient.on('error', (err: Error) => {
      console.error('[Redis] Connection error:', err.message);
    });

    redisClient.on('connect', () => {
      console.log('[Redis] Connected');
    });

    redisClient.on('reconnecting', () => {
      console.warn('[Redis] Reconnecting');
    });
  }
  return redisClient;
}

export function getRedisSubscriberClient(): Redis | null {
  const client = getRedisClient();
  if (!client) return null;

  const subClient = client.duplicate();
  subClient.on('error', (err: Error) => {
    console.error('[Redis Sub] Connection error:', err.message);
  });
  return subClient;
}

export async function closeRedis(): Promise<void> {
  if (!redisClient) return;
  const client = redisClient;
  redisClient = null;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}
