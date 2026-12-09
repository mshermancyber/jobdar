import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from '../ai/deepseek-client';
import { formatDescriptionHTML, computeSalary3Tier, estimateSalaryAI } from '../ai/enrich.js';

function stripHtml(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  return s.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * If the link is a Workday posting, fetch its CXS detail API — which returns
 * the full job description (including the pay range that the JS-rendered page
 * hides from a plain HTML fetch). Returns the description HTML, or null if the
 * link isn't Workday or the fetch fails.
 *
 * Job URL:  https://{sub}.wdN.myworkdayjobs.com/{site}/job/{jobPath}
 * CXS URL:  https://{host}/wday/cxs/{tenant}/{site}/job/{jobPath}
 * The tenant is the host's leading subdomain (e.g. "fanniemae").
 */
async function fetchWorkdayDescription(link: string): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (!/myworkdayjobs\.com$/i.test(u.host)) return null;

  const parts = u.pathname.split('/').filter(Boolean); // [site, job, <path...>]
  if (parts.length < 3) return null;
  const site = parts[0];
  const jobPath = '/' + parts.slice(1).join('/');
  const subdomain = u.host.split('.')[0];

  // Try tenant = subdomain first (works for most), then tenant = site.
  for (const tenant of [...new Set([subdomain, site])]) {
    try {
      const cxs = `https://${u.host}/wday/cxs/${tenant}/${site}${jobPath}`;
      const r = await fetch(cxs, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) continue;
      const data = (await r.json()) as { jobPostingInfo?: { jobDescription?: string } };
      const html = data?.jobPostingInfo?.jobDescription;
      if (html && html.length > 50) return html;
    } catch {
      /* try next tenant */
    }
  }
  return null;
}

const STATE_NAMES: Record<string, string> = {
  al: "alabama", ak: "alaska", az: "arizona", ar: "arkansas", ca: "california",
  co: "colorado", ct: "connecticut", de: "delaware", fl: "florida", ga: "georgia",
  hi: "hawaii", id: "idaho", il: "illinois", in: "indiana", ia: "iowa",
  ks: "kansas", ky: "kentucky", la: "louisiana", me: "maine", md: "maryland",
  ma: "massachusetts", mi: "michigan", mn: "minnesota", ms: "mississippi", mo: "missouri",
  mt: "montana", ne: "nebraska", nv: "nevada", nh: "new hampshire", nj: "new jersey",
  nm: "new mexico", ny: "new york", nc: "north carolina", nd: "north dakota", oh: "ohio",
  ok: "oklahoma", or: "oregon", pa: "pennsylvania", ri: "rhode island", sc: "south carolina",
  sd: "south dakota", tn: "tennessee", tx: "texas", ut: "utah", vt: "vermont",
  va: "virginia", wa: "washington", wv: "west virginia", wi: "wisconsin", wy: "wyoming",
  dc: "district of columbia",
};

const METRO_REGIONS: Record<string, string[]> = {
  ny: ['new york', 'ny', 'manhattan', 'brooklyn', 'queens', 'bronx', 'staten island', 'long island', 'nassau', 'suffolk', 'white plains', 'westchester', 'yonkers', 'new rochelle'],
  nj: ['new jersey', 'nj', 'newark', 'jersey city', 'hoboken', 'princeton', 'trenton', 'cherry hill', 'edison', 'woodbridge', 'parsippany', 'morristown', 'atlantic city', 'camden', 'paterson'],
  tx: ['texas', 'tx', 'austin', 'dallas', 'fort worth', 'houston', 'plano', 'irving', 'arlington', 'frisco', 'mckinney', 'richardson', 'san antonio', 'round rock', 'cedar park', 'the woodlands', 'sugar land', 'katy'],
  fl: ['florida', 'fl', 'miami', 'tampa', 'orlando', 'fort lauderdale', 'west palm beach', 'boca raton', 'jacksonville', 'st petersburg', 'clearwater', 'kissimmee', 'lake mary', 'coral gables', 'doral'],
};

function extractStatesFromPrefs(locations: string[]): { abbrs: string[]; names: string[] } {
  const abbrs = new Set<string>();
  const names = new Set<string>();
  for (const loc of locations) {
    const lower = loc.trim().toLowerCase();
    if (lower === 'remote') continue;

    if (lower.startsWith('metro:')) {
      const metroKey = lower.slice(6);
      const metroTerms = METRO_REGIONS[metroKey];
      if (metroTerms) {
        for (const term of metroTerms) {
          if (term.length === 2 && STATE_NAMES[term]) {
            abbrs.add(term);
          }
          names.add(term);
        }
      }
      continue;
    }

    // Handle bare state abbreviation (e.g. "NY", "FL")
    const bare = lower.replace(/\./g, "");
    if (bare.length === 2 && STATE_NAMES[bare]) {
      abbrs.add(bare);
      names.add(STATE_NAMES[bare]);
      continue;
    }
    // Handle full state name (e.g. "Florida", "Texas")
    const foundByName = Object.entries(STATE_NAMES).find(([, name]) => name === lower);
    if (foundByName) {
      abbrs.add(foundByName[0]);
      names.add(foundByName[1]);
      continue;
    }
    // Handle "City, STATE" format (e.g. "New York, NY", "Austin, TX")
    const parts = loc.split(",").map(s => s.trim().toLowerCase());
    const stateStr = parts[1] ?? "";
    const abbr = stateStr.replace(/\./g, "").trim();
    if (abbr.length === 2 && STATE_NAMES[abbr]) {
      abbrs.add(abbr);
      names.add(STATE_NAMES[abbr]);
    } else if (stateStr) {
      names.add(stateStr);
      const found = Object.entries(STATE_NAMES).find(([, name]) => name === stateStr);
      if (found) abbrs.add(found[0]);
    }
  }
  return { abbrs: [...abbrs], names: [...names] };
}

function buildLocationRegex(locations: string[]): string | null {
  if (!locations || locations.length === 0) return null;
  const { abbrs, names } = extractStatesFromPrefs(locations);
  if (abbrs.length === 0 && names.length === 0) return null;
  const parts: string[] = ['remote'];
  if (abbrs.length > 0) parts.push(`\\y(${abbrs.join('|')})\\y`);
  for (const name of names) parts.push(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return parts.join('|');
}

const router = Router();

// All routes require authentication
router.use(verifyToken);

/**
 * GET /api/jobs
 * Paginated job listing, sorted by match_score DESC for the authenticated user.
 * Query params: page (default 1), limit (default 20), sector?, location?
 * Filters are applied against the user's own match data.
 */
router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
      const offset = (page - 1) * limit;
      const sector = req.query.sector as string | undefined;
      const location = req.query.location as string | undefined;
      const search = req.query.search as string | undefined;

      // Load user's location preferences for filtering
      const prefResult = await pool.query(
        `SELECT locations_json FROM user_preferences WHERE user_id = $1`,
        [userId]
      );
      const userLocations: string[] | null = prefResult.rows[0]?.locations_json ?? null;
      const locationRegex = userLocations ? buildLocationRegex(userLocations) : null;

      const conditions: string[] = ['j.is_active = true', 'aj.id IS NULL', 'hj.id IS NULL', "j.created_at >= NOW() - INTERVAL '30 days'"];
      const params: (string | number)[] = [userId];
      let paramIdx = 2;

      if (locationRegex) {
        conditions.push(`(j.location ~* $${paramIdx++} OR j.location IS NULL OR j.location = '')`);
        params.push(locationRegex);
      }
      if (sector) {
        conditions.push(`j.sector ILIKE $${paramIdx++}`);
        params.push(`%${sector}%`);
      }
      if (location) {
        conditions.push(`j.location ILIKE $${paramIdx++}`);
        params.push(`%${location}%`);
      }
      if (search) {
        conditions.push(`(j.title ILIKE $${paramIdx} OR j.company ILIKE $${paramIdx} OR j.location ILIKE $${paramIdx})`);
        params.push(`%${search}%`);
        paramIdx++;
      }

      // Fresh-jobs filter: only postings scraped in the last N hours
      const newSinceHours = parseInt(req.query.newSince as string) || 0;
      if (newSinceHours > 0) {
        conditions.push(`j.created_at >= NOW() - ($${paramIdx++} || ' hours')::interval`);
        params.push(String(Math.min(newSinceHours, 24 * 14)));
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await pool.query(
        `SELECT COUNT(*) as total
         FROM jobs j
         LEFT JOIN applied_jobs aj ON aj.job_id = j.id AND aj.user_id = $1
         LEFT JOIN hidden_jobs hj ON hj.job_id = j.id AND hj.user_id = $1
         WHERE ${whereClause}`,
        params
      );
      const total = parseInt(countResult.rows[0].total, 10);

      const jobsResult = await pool.query(
        `SELECT j.id, j.title, j.company, j.location, j.sector,
                COALESCE(j.description, j.raw_text) as description,
                COALESCE(j.url, j.description_url) as url,
                j.source, j.posted_at, j.created_at,
                j.salary_min, j.salary_max, j.salary_source,
                jm.match_score, jm.matched_skills, jm.missing_skills, jm.reasoning,
                jm.required_years, jm.ai_score, jm.ai_reasoning
         FROM jobs j
         LEFT JOIN job_matches jm ON jm.job_id = j.id AND jm.user_id = $1
         LEFT JOIN applied_jobs aj ON aj.job_id = j.id AND aj.user_id = $1
         LEFT JOIN hidden_jobs hj ON hj.job_id = j.id AND hj.user_id = $1
         WHERE ${whereClause}
         ORDER BY ${newSinceHours > 0 ? 'j.created_at DESC, jm.match_score DESC NULLS LAST' : 'jm.match_score DESC NULLS LAST, j.created_at DESC'}
         LIMIT $${paramIdx++} OFFSET $${paramIdx++}`,
        [...params, limit, offset]
      );

      res.json({
        jobs: jobsResult.rows.map((row: Record<string, unknown>) => ({
          id: row.id,
          title: row.title,
          company: row.company,
          location: row.location,
          sector: row.sector,
          description: stripHtml(row.description),
          url: row.url,
          source: row.source,
          postedAt: row.posted_at,
          createdAt: row.created_at,
          salaryMin: row.salary_min ?? null,
          salaryMax: row.salary_max ?? null,
          salarySource: row.salary_source ?? null,
          matchScore: typeof row.match_score === 'number' ? row.match_score : parseInt(String(row.match_score), 10),
          matchedSkills: row.matched_skills,
          missingSkills: row.missing_skills,
          reasoning: row.reasoning,
          requiredYears: row.required_years ? Number(row.required_years) : null,
          aiScore: row.ai_score ? Number(row.ai_score) : null,
          aiReasoning: (row.ai_reasoning as string) || null,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (err) {
      console.error('[GET /api/jobs] Error:', err);
      next(err);
    }
  }
);

/**
 * GET /api/jobs/stats
 * Returns aggregate stats: total jobs, jobs this week, top companies.
 */
router.get(
  '/stats',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      const totalResult = await pool.query(
        `SELECT COUNT(*) as total FROM jobs
         WHERE is_active = true
           AND id NOT IN (SELECT job_id FROM applied_jobs WHERE user_id = $1)
           AND id NOT IN (SELECT job_id FROM hidden_jobs WHERE user_id = $1)`,
        [userId]
      );

      const weekResult = await pool.query(
        `SELECT COUNT(*) as total FROM jobs
         WHERE is_active = true AND created_at >= NOW() - INTERVAL '7 days'
           AND id NOT IN (SELECT job_id FROM applied_jobs WHERE user_id = $1)
           AND id NOT IN (SELECT job_id FROM hidden_jobs WHERE user_id = $1)`,
        [userId]
      );

      const companiesResult = await pool.query(
        `SELECT company, COUNT(*) as job_count FROM jobs
         WHERE is_active = true
           AND id NOT IN (SELECT job_id FROM applied_jobs WHERE user_id = $1)
           AND id NOT IN (SELECT job_id FROM hidden_jobs WHERE user_id = $1)
         GROUP BY company ORDER BY job_count DESC LIMIT 10`,
        [userId]
      );

      const sectorsResult = await pool.query(
        `SELECT sector, COUNT(*) as job_count FROM jobs
         WHERE is_active = true AND sector IS NOT NULL
           AND id NOT IN (SELECT job_id FROM applied_jobs WHERE user_id = $1)
           AND id NOT IN (SELECT job_id FROM hidden_jobs WHERE user_id = $1)
         GROUP BY sector ORDER BY job_count DESC LIMIT 10`,
        [userId]
      );

      const avgScoreResult = await pool.query(
        `SELECT AVG(jm.match_score) as avg_score
         FROM job_matches jm WHERE jm.user_id = $1`,
        [userId]
      );

      res.json({
        totalJobs: parseInt(totalResult.rows[0].total, 10),
        jobsThisWeek: parseInt(weekResult.rows[0].total, 10),
        topCompanies: companiesResult.rows.map((r: Record<string, unknown>) => ({
          company: r.company,
          jobCount: parseInt(String(r.job_count), 10),
        })),
        topSectors: sectorsResult.rows.map((r: Record<string, unknown>) => ({
          sector: r.sector,
          jobCount: parseInt(String(r.job_count), 10),
        })),
        averageMatchScore: avgScoreResult.rows[0].avg_score
          ? Math.round(parseFloat(avgScoreResult.rows[0].avg_score) * 100) / 100
          : 0,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/jobs/:jobId/estimate-salary
 * If the job has no regex-extracted salary, ask DeepSeek for a realistic
 * range based on title/company/location. Stored with salary_source
 * 'ai_estimate' so the UI can label it as an estimate.
 */
router.post(
  '/:jobId/estimate-salary',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const jobId = req.params.jobId;
      const { rows } = await pool.query(
        `SELECT id, title, company, location, salary_min, salary_max, salary_source
         FROM jobs WHERE id = $1`,
        [jobId]
      );
      if (rows.length === 0) throw new AppError('Job not found', 404);
      const job = rows[0];

      // Already have a real (extracted) salary — return it unchanged.
      if (job.salary_min != null && job.salary_source === 'extracted') {
        res.json({ salaryMin: job.salary_min, salaryMax: job.salary_max, source: job.salary_source });
        return;
      }

      const est = await estimateSalaryAI(job.title, job.company, job.location);
      if (!est) throw new AppError('Could not produce a plausible salary estimate', 502);

      await pool.query(
        `UPDATE jobs SET salary_min = $1, salary_max = $2, salary_source = 'ai_estimate' WHERE id = $3`,
        [est.min, est.max, jobId]
      );
      res.json({ salaryMin: est.min, salaryMax: est.max, source: 'ai_estimate' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/jobs/:jobId/refresh-description
 * Re-fetch a job's description from its original posting link and update the
 * SAME row in place (no new entry). Recomputes salary from the fresh text.
 */
router.post(
  '/:jobId/refresh-description',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const jobId = req.params.jobId;
      const { rows } = await pool.query(
        `SELECT id, title, company, COALESCE(url, description_url) AS link
         FROM jobs WHERE id = $1`,
        [jobId]
      );
      if (rows.length === 0) throw new AppError('Job not found', 404);
      const job = rows[0];
      if (!job.link) throw new AppError('This job has no source link to re-fetch from', 400);

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(job.link);
      } catch {
        throw new AppError('Stored job link is not a valid URL', 400);
      }

      let strippedText = '';

      // Workday hides comp behind its JS/API — hit the CXS detail API directly
      // (reusing the same approach as the Workday collector) to get the full
      // description including the pay range.
      const workdayHtml = await fetchWorkdayDescription(job.link);
      if (workdayHtml) {
        strippedText = workdayHtml
          .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
          .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          .replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim()
          .slice(0, 14000);
      }

      // Otherwise fetch the page — plain HTTP first, Playwright for JS-rendered
      if (strippedText.length < 100) {
        try {
          const response = await fetch(parsedUrl.toString(), {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            },
            signal: AbortSignal.timeout(15000),
          });
          if (response.ok) {
            strippedText = (await response.text())
              .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
              .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s{2,}/g, ' ')
              .trim()
              .slice(0, 12000);
          }
        } catch {
          /* fall through to Playwright */
        }
      }

      if (strippedText.length < 100) {
        try {
          const { chromium } = await import('playwright');
          const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
          try {
            const page = await browser.newPage();
            await page.goto(parsedUrl.toString(), { waitUntil: 'networkidle', timeout: 20000 });
            await page.waitForTimeout(2000);
            const bodyText = await page.evaluate(() => document.body.innerText);
            strippedText = (bodyText || '').replace(/\s{2,}/g, ' ').trim().slice(0, 12000);
          } finally {
            await browser.close();
          }
        } catch (pwErr) {
          console.error('[refresh-description] Playwright fetch failed:', pwErr);
        }
      }

      if (strippedText.length < 50) {
        throw new AppError('Could not fetch enough content from the job link. It may be expired or blocked.', 502);
      }

      // Clean the raw page text into a well-structured HTML description
      // (shared with the CSV import path — see ai/enrich.ts).
      const descriptionHtml = await formatDescriptionHTML(job.title, job.company, strippedText);

      // Recompute salary in three tiers (regex → AI-read → AI-estimate).
      const salary = await computeSalary3Tier(strippedText, job.title, job.company, job.location);
      const salaryMin = salary?.min ?? null;
      const salaryMax = salary?.max ?? null;
      const salarySource = salary?.source ?? null;

      // Update the SAME row in place — never create a new entry.
      // Write BOTH description and raw_text: the read path is
      // COALESCE(description, raw_text), and raw_text feeds keyword matching.
      await pool.query(
        `UPDATE jobs
         SET description = $1,
             raw_text = $1,
             salary_min = COALESCE($2, salary_min),
             salary_max = COALESCE($3, salary_max),
             salary_source = COALESCE($4, salary_source)
         WHERE id = $5`,
        [descriptionHtml, salaryMin, salaryMax, salarySource, jobId]
      );

      res.json({
        description: descriptionHtml,
        salaryMin,
        salaryMax,
        salarySource,
        salaryUpdated: salarySource != null,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/jobs/:jobId/hide
 * Hide a job from the dashboard for the authenticated user.
 */
router.post(
  '/:jobId/hide',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;

      await pool.query(
        `INSERT INTO hidden_jobs (user_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [userId, jobId]
      );

      res.json({ hidden: true });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/jobs/:jobId/hide
 * Unhide a previously hidden job for the authenticated user.
 */
router.delete(
  '/:jobId/hide',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;

      await pool.query(
        `DELETE FROM hidden_jobs WHERE user_id = $1 AND job_id = $2`,
        [userId, jobId]
      );

      res.json({ hidden: false });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/jobs/:id
 * Returns a single job's details along with the user's match info.
 */
router.get(
  '/:id',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.id;

      const result = await pool.query(
        `SELECT j.id, j.title, j.company, j.location, j.sector,
                COALESCE(j.description, j.raw_text) as description,
                COALESCE(j.url, j.description_url) as url,
                j.source, j.posted_at, j.created_at,
                j.salary_min, j.salary_max, j.salary_source,
                jm.match_score, jm.matched_skills, jm.missing_skills, jm.reasoning
         FROM jobs j
         LEFT JOIN job_matches jm ON jm.job_id = j.id AND jm.user_id = $1
         WHERE j.id = $2`,
        [userId, jobId]
      );

      if (result.rows.length === 0) {
        res.status(404).json({ error: 'Job not found' });
        return;
      }

      const row = result.rows[0];
      res.json({
        job: {
          id: row.id,
          title: row.title,
          company: row.company,
          location: row.location,
          sector: row.sector,
          // Return the raw description markup — the detail page's
          // formattedDescription() renders HTML and decodes entity-encoded
          // markup itself. Stripping here would flatten the structure.
          description: row.description,
          url: row.url,
          source: row.source,
          postedAt: row.posted_at,
          createdAt: row.created_at,
          salaryMin: row.salary_min ?? null,
          salaryMax: row.salary_max ?? null,
          salarySource: row.salary_source ?? null,
          matchScore: row.match_score ? parseInt(String(row.match_score), 10) : null,
          matchedSkills: row.matched_skills || null,
          missingSkills: row.missing_skills || null,
          reasoning: row.reasoning || null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/jobs/import-url
 * Import a job from an external URL. Fetches the page, uses DeepSeek
 * to extract title/company/location/description, inserts into jobs table,
 * and saves for the user.
 * Body: { url: string }
 */
router.post(
  '/import-url',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const { url } = req.body;

      if (!url || typeof url !== 'string') {
        throw new AppError('url field is required', 400);
      }

      // Validate URL format
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        throw new AppError('Invalid URL format', 400);
      }

      // Fetch page content — try plain HTTP first, fall back to Playwright for JS-rendered pages
      let strippedText = '';
      try {
        const response = await fetch(parsedUrl.toString(), {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          },
          signal: AbortSignal.timeout(15000),
        });
        if (response.ok) {
          const pageContent = await response.text();
          strippedText = pageContent
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s{2,}/g, ' ')
            .trim()
            .slice(0, 12000);
        }
      } catch {
        // Plain fetch failed, will try Playwright below
      }

      // If plain fetch didn't get enough text, use Playwright to render the page
      if (strippedText.length < 100) {
        try {
          const { chromium } = await import('playwright');
          const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
          try {
            const page = await browser.newPage();
            await page.goto(parsedUrl.toString(), { waitUntil: 'networkidle', timeout: 20000 });
            await page.waitForTimeout(2000);
            const bodyText = await page.evaluate(() => document.body.innerText);
            strippedText = (bodyText || '').replace(/\s{2,}/g, ' ').trim().slice(0, 12000);
          } finally {
            await browser.close();
          }
        } catch (playwrightErr) {
          console.error('Playwright fetch failed:', playwrightErr);
        }
      }

      if (strippedText.length < 50) {
        throw new AppError('Could not extract enough text from the page to identify job details.', 400);
      }

      // Use DeepSeek to extract job data
      const systemPrompt = `You are a job data extraction tool. Extract structured job posting information from a web page's text content.
Return ONLY a single valid JSON object, no markdown fences, no explanation.

The JSON must match this schema:
{
  "title": "Job title",
  "company": "Company name",
  "location": "Job location (city/state/remote)",
  "description": "Concise job description (max 500 chars)"
}

If any field cannot be determined, set it to null.`;

      const messages: ChatMessage[] = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `Extract job details from this web page content:\n\n${strippedText}` },
      ];

      let extracted: { title?: string | null; company?: string | null; location?: string | null; description?: string | null };
      try {
        const raw = await deepseekChat(messages, DEEPSEEK_MODEL, 2048);
        let jsonText = raw.trim();
        const fenceMatch = jsonText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (fenceMatch) jsonText = fenceMatch[1].trim();
        extracted = JSON.parse(jsonText);
      } catch (aiErr) {
        console.error('AI extraction failed:', aiErr);
        throw new AppError('Failed to extract job details from the page using AI.', 500);
      }

      if (!extracted.title || !extracted.company) {
        throw new AppError('Could not identify job title and company from the page. The URL may not contain a job posting.', 400);
      }

      // Generate dedup hash matching the collector pattern
      const crypto = await import('crypto');
      const normalizeText = (s: string) =>
        s
          .normalize('NFKD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/\b(Inc|LLC|Corp|Corporation|Ltd|Limited|GmbH|LLP|LP|PLC|S\.?A\.?|S\.?R\.?L\.?|B\.?V\.?|N\.?V\.?|Co\.?|Company)\.?\b/gi, '')
          .replace(/[^a-z0-9\s]/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
      const dedupHash = crypto
        .createHash('sha256')
        .update(`${normalizeText(extracted.title)}|${normalizeText(extracted.company)}`)
        .digest('hex');

      // Insert job (ON CONFLICT DO NOTHING for idempotency)
      const insertResult = await pool.query(
        `INSERT INTO jobs (title, company, location, description, url, source, dedup_hash, is_active)
         VALUES ($1, $2, $3, $4, $5, 'import-url', $6, true)
         ON CONFLICT (dedup_hash) DO UPDATE SET url = COALESCE(jobs.url, $5)
         RETURNING id, title, company, location, description, url`,
        [
          extracted.title,
          extracted.company,
          extracted.location || null,
          extracted.description || null,
          parsedUrl.toString(),
          dedupHash,
        ]
      );

      const jobRow = insertResult.rows[0];

      // Save for the user
      await pool.query(
        `INSERT INTO saved_jobs (user_id, job_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, job_id) DO NOTHING`,
        [userId, jobRow.id]
      );

      res.status(201).json({
        job: {
          id: jobRow.id,
          title: jobRow.title,
          company: jobRow.company,
          location: jobRow.location,
          description: jobRow.description,
          url: jobRow.url,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/jobs/check-closed
 * Probe a job's source URL to check if the listing is still active.
 * Body: { jobId: string }
 * Also supports GET with ?jobId= query param.
 */
router.post(
  '/check-closed',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const jobId = req.body.jobId || req.query.jobId as string;

      if (!jobId) {
        throw new AppError('jobId is required', 400);
      }

      // Get job details
      const jobResult = await pool.query(
        `SELECT id, url, description_url, source, company, title FROM jobs WHERE id = $1`,
        [jobId]
      );

      if (jobResult.rows.length === 0) {
        throw new AppError('Job not found', 404);
      }

      const job = jobResult.rows[0];
      const url = job.url || job.description_url;

      if (!url) {
        res.json({ closed: false, reason: 'No URL to check', suggestion: null });
        return;
      }

      const { checkJobClosed } = await import('../jobs/closed-check.js');
      const result = await checkJobClosed(url, job.source, job.company, job.title);

      if (result.closed) {
        await pool.query(
          `UPDATE jobs SET is_active = false WHERE id = $1`,
          [jobId]
        );
      }

      res.json({
        closed: result.closed,
        reason: result.reason || null,
        statusCode: result.statusCode || null,
        suggestion: result.closed ? 'Listing is no longer active.' : null,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
