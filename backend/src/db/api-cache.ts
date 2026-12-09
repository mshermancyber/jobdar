import pool from './connection';

const DEFAULT_TTL_MS = 60 * 60 * 1000; // 1 hour

/**
 * Check the cache for a cached response to `url`.
 * If found and not expired, returns the cached response text.
 * Returns null if not found or expired.
 */
export async function getCachedResponse(url: string, ttlMs = DEFAULT_TTL_MS): Promise<string | null> {
  const result = await pool.query(
    `SELECT response, cached_at FROM api_cache WHERE url = $1`,
    [url]
  );
  if (result.rows.length === 0) return null;

  const { response, cached_at } = result.rows[0];
  const age = Date.now() - new Date(cached_at).getTime();
  if (age > ttlMs) {
    // Expired — clean up
    await pool.query('DELETE FROM api_cache WHERE url = $1', [url]);
    return null;
  }

  return response;
}

/**
 * Store a response in the cache.
 * Uses ON CONFLICT UPSERT to replace existing entries for the same URL.
 */
export async function setCachedResponse(url: string, response: string): Promise<void> {
  await pool.query(
    `INSERT INTO api_cache (url, response, cached_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (url)
     DO UPDATE SET response = $2, cached_at = NOW()`,
    [url, response]
  );
}

/**
 * Fetch a URL with caching. If a fresh cache entry exists, returns it.
 * Otherwise fetches, caches, and returns.
 */
export async function fetchWithCache(
  url: string,
  fetchFn: () => Promise<string>,
  ttlMs = DEFAULT_TTL_MS
): Promise<string> {
  const cached = await getCachedResponse(url, ttlMs);
  if (cached) return cached;

  const fresh = await fetchFn();
  await setCachedResponse(url, fresh);
  return fresh;
}
