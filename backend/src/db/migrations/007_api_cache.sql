-- 007_api_cache.sql
-- Cache external API responses for collector efficiency

CREATE TABLE IF NOT EXISTS api_cache (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  url TEXT UNIQUE NOT NULL,
  response TEXT NOT NULL,
  cached_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_api_cache_url ON api_cache(url);
CREATE INDEX IF NOT EXISTS idx_api_cache_cached_at ON api_cache(cached_at);
