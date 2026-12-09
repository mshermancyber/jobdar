/**
 * Slug Health Monitoring
 *
 * Detects broken collectors proactively by tracking
 * consecutive failures per company/collector pair.
 *
 * After each collector run, log success/failure.
 * Track consecutive failures in slug_health table.
 * Classify: 3+ consecutive = 'broken', 1-2 = 'degraded'.
 */

import pool from '../db/connection';

export type SlugStatus = 'healthy' | 'degraded' | 'broken';

export interface SlugHealthRow {
  id: number;
  company: string;
  collector: string;
  consecutive_failures: number;
  last_success: string | null;
  last_error: string | null;
  status: SlugStatus;
  updated_at: string;
}

/**
 * Classify an HTTP error into a failure type.
 */
export function classifyFailure(errorMessage: string): string {
  const msg = errorMessage.toLowerCase();
  if (msg.includes('404') || msg.includes('not found') || msg.includes('not_found')) {
    return 'broken_slug';
  }
  if (msg.includes('429') || msg.includes('cloudflare') || msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'blocked';
  }
  if (msg.includes('5') && (msg.includes('500') || msg.includes('502') || msg.includes('503') || msg.includes('504'))) {
    return 'transient';
  }
  if (msg.includes('timeout') || msg.includes('econnrefused') || msg.includes('enotfound')) {
    return 'network_error';
  }
  return 'unknown';
}

/**
 * Determine slug status from consecutive failures count.
 */
export function consecutiveFailuresToStatus(failures: number): SlugStatus {
  if (failures >= 3) return 'broken';
  if (failures >= 1) return 'degraded';
  return 'healthy';
}

/**
 * Record a successful collector run for a company.
 * Resets consecutive_failures to 0 and sets status to 'healthy'.
 */
export async function recordSuccess(company: string, collector: string): Promise<void> {
  await pool.query(
    `INSERT INTO slug_health (company, collector, consecutive_failures, last_success, status, updated_at)
     VALUES ($1, $2, 0, NOW(), 'healthy', NOW())
     ON CONFLICT (company, collector)
     DO UPDATE SET
       consecutive_failures = 0,
       last_success = NOW(),
       last_error = NULL,
       status = 'healthy',
       updated_at = NOW()`,
    [company, collector]
  );
}

/**
 * Record a failed collector run for a company.
 * Increments consecutive_failures and updates status based on count.
 */
export async function recordFailure(
  company: string,
  collector: string,
  errorMessage: string,
): Promise<void> {
  const failureType = classifyFailure(errorMessage);

  const fullError = `[${failureType}] ${errorMessage}`;

  await pool.query(
    `INSERT INTO slug_health (company, collector, consecutive_failures, last_error, status, updated_at)
     VALUES ($1, $2, 1, $3, 'degraded', NOW())
     ON CONFLICT (company, collector)
     DO UPDATE SET
       consecutive_failures = slug_health.consecutive_failures + 1,
       last_error = $3,
       status = CASE
         WHEN slug_health.consecutive_failures + 1 >= 3 THEN 'broken'
         WHEN slug_health.consecutive_failures + 1 >= 1 THEN 'degraded'
         ELSE 'healthy'
       END,
       updated_at = NOW()`,
    [company, collector, fullError]
  );
}

/**
 * Get a summary of all slug health statuses.
 */
export async function getSlugHealthSummary(): Promise<{
  healthy: number;
  degraded: number;
  broken: number;
  details: Array<{
    company: string;
    collector: string;
    consecutiveFailures: number;
    lastSuccess: string | null;
    lastError: string | null;
    status: SlugStatus;
  }>;
}> {
  const { rows } = await pool.query(
    `SELECT company, collector, consecutive_failures, last_success, last_error, status, updated_at
     FROM slug_health
     ORDER BY status DESC, consecutive_failures DESC`
  );

  const details = rows.map((r: Record<string, unknown>) => ({
    company: r.company as string,
    collector: r.collector as string,
    consecutiveFailures: r.consecutive_failures as number,
    lastSuccess: r.last_success ? String(r.last_success) : null,
    lastError: (r.last_error as string) || null,
    status: r.status as SlugStatus,
  }));

  const healthy = details.filter((d) => d.status === 'healthy').length;
  const degraded = details.filter((d) => d.status === 'degraded').length;
  const broken = details.filter((d) => d.status === 'broken').length;

  return { healthy, degraded, broken, details };
}

/**
 * Get health details for a specific company.
 */
export async function getCompanyHealth(company: string): Promise<SlugHealthRow | null> {
  const { rows } = await pool.query(
    `SELECT id, company, collector, consecutive_failures, last_success, last_error, status, updated_at
     FROM slug_health
     WHERE company = $1
     ORDER BY consecutive_failures DESC
     LIMIT 1`,
    [company]
  );

  if (rows.length === 0) return null;

  const r = rows[0] as Record<string, unknown>;
  return {
    id: r.id as number,
    company: r.company as string,
    collector: r.collector as string,
    consecutive_failures: r.consecutive_failures as number,
    last_success: r.last_success ? String(r.last_success) : null,
    last_error: (r.last_error as string) || null,
    status: r.status as SlugStatus,
    updated_at: String(r.updated_at),
  };
}
