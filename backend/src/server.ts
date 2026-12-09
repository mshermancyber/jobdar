import pool from './db/connection';
import app from './app';
import { initQueues } from './queue/index';

const PORT = parseInt(process.env.PORT || '3000', 10);

async function main(): Promise<void> {
  try {
    const client = await pool.connect();
    console.log('Database connected successfully.');
    client.release();
  } catch (err) {
    console.error('Failed to connect to database:', err);
    process.exit(1);
  }

  const redisHost = process.env.REDIS_HOST || 'localhost';
  const redisPort = parseInt(process.env.REDIS_PORT || '6379', 10);
  await initQueues({ host: redisHost, port: redisPort });

  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
  });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
