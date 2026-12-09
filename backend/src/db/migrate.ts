import fs from 'node:fs';
import path from 'node:path';
import pool from './connection.js';

const MIGRATIONS_TABLE = 'migrations';

/** Ensure the migrations tracking table exists. */
async function ensureMigrationsTable(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL UNIQUE,
        applied_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
  } finally {
    client.release();
  }
}

/** Return the set of already-applied migration filenames. */
async function getAppliedMigrations(): Promise<Set<string>> {
  const client = await pool.connect();
  try {
    const result = await client.query(
      `SELECT name FROM ${MIGRATIONS_TABLE} ORDER BY id ASC`
    );
    return new Set(result.rows.map((r: { name: string }) => r.name));
  } finally {
    client.release();
  }
}

/** Execute a single .sql file within a transaction and record it. */
async function applyMigration(filePath: string, fileName: string): Promise<void> {
  const sql = fs.readFileSync(filePath, 'utf-8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query(
      `INSERT INTO ${MIGRATIONS_TABLE} (name) VALUES ($1)`,
      [fileName]
    );
    await client.query('COMMIT');
    console.log(`Applied migration: ${fileName}`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(`Failed to apply migration ${fileName}:`, err);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Run all pending .sql migrations from the given directory in sorted order.
 * @param migrationsDir Absolute or relative path to the migrations folder.
 *                      Defaults to src/db/migrations relative to the project root.
 */
async function migrate(migrationsDir?: string): Promise<void> {
  const dir = migrationsDir || path.resolve(process.cwd(), 'src', 'db', 'migrations');

  if (!fs.existsSync(dir)) {
    console.warn(`Migrations directory not found: ${dir}`);
    return;
  }

  await ensureMigrationsTable();

  const applied = await getAppliedMigrations();

  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`Skipping already applied: ${file}`);
      continue;
    }
    await applyMigration(path.join(dir, file), file);
  }

  console.log('All migrations applied successfully.');
}

export { migrate, ensureMigrationsTable, getAppliedMigrations, applyMigration };
export default migrate;
