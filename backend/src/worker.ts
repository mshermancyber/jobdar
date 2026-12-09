import pool from './db/connection';
import { initWorkers } from './queue/index';

async function main(): Promise<void> {
  try {
    const client = await pool.connect();
    console.log('[worker] Database connected.');
    client.release();
  } catch (err) {
    console.error('[worker] Failed to connect to database:', err);
    process.exit(1);
  }

  const redisHost = process.env.REDIS_HOST || 'localhost';
  const redisPort = parseInt(process.env.REDIS_PORT || '6379', 10);
  initWorkers({ host: redisHost, port: redisPort });
}

main().catch((err) => {
  console.error('[worker] Failed to start:', err);
  process.exit(1);
});
