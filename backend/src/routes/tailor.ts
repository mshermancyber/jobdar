import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { deepseekChat, type ChatMessage } from '../ai/deepseek-client';

const router = Router();
router.use(verifyToken);

const CACHE_TTL_DAYS = 7;
import { DEEPSEEK_MODEL } from '../ai/deepseek-client';
const TAILOR_MODEL = DEEPSEEK_MODEL;

/** raw_text is stored as entity-encoded HTML — decode entities then strip tags. */
function decodeAndStrip(raw: string | null): string {
  if (!raw) return '';
  let s = raw;
  // Decode entities up to 3 passes (some sources double-encode)
  for (let i = 0; i < 3; i++) {
    const decoded = s
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&mdash;/g, '—')
      .replace(/&ndash;/g, '–')
      .replace(/&rsquo;/g, "'")
      .replace(/&lsquo;/g, "'")
      .replace(/&amp;/g, '&');
    if (decoded === s) break;
    s = decoded;
  }
  return s
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|li|h[1-6]|div|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface TailorContext {
  jobTitle: string;
  company: string;
  jobText: string;
  summary: string;
  skills: string[];
  experience: { title?: string; company?: string; description?: string }[];
  matched: string[];
  missing: string[];
}

async function loadContext(jobId: string, userId: string): Promise<TailorContext> {
  const { rows: jobRows } = await pool.query(
    `SELECT title, company, COALESCE(raw_text, '') AS raw_text FROM jobs WHERE id = $1`,
    [jobId],
  );
  if (jobRows.length === 0) throw new AppError('Job not found', 404);
  const job = jobRows[0];

  const { rows: profileRows } = await pool.query(
    `SELECT COALESCE(summary, '') AS summary,
            COALESCE(skills, '[]'::jsonb) AS skills,
            COALESCE(experience, '[]'::jsonb) AS experience
     FROM user_profiles WHERE user_id = $1`,
    [userId],
  );
  if (profileRows.length === 0) {
    throw new AppError('Complete your profile first — tailoring needs your skills and experience', 400);
  }
  const profile = profileRows[0];

  const { rows: matchRows } = await pool.query(
    `SELECT COALESCE(matched_skills, '[]'::jsonb) AS matched,
            COALESCE(missing_skills, '[]'::jsonb) AS missing
     FROM job_matches WHERE job_id = $1 AND user_id = $2`,
    [jobId, userId],
  );

  const skills = (profile.skills as unknown[]).map(s =>
    typeof s === 'string' ? s : (s as { name?: string }).name ?? '',
  ).filter(Boolean) as string[];

  // Cap job text so long postings don't blow up the prompt
  const jobText = decodeAndStrip(job.raw_text).slice(0, 8000);

  return {
    jobTitle: job.title,
    company: job.company,
    jobText,
    summary: profile.summary,
    skills,
    experience: (profile.experience ?? []) as TailorContext['experience'],
    matched: (matchRows[0]?.matched ?? []) as string[],
    missing: (matchRows[0]?.missing ?? []) as string[],
  };
}

async function getCached(key: string, force: boolean): Promise<string | null> {
  if (force) return null;
  const { rows } = await pool.query(
    `SELECT response FROM api_cache
     WHERE url = $1 AND cached_at > NOW() - ($2 || ' days')::interval
     LIMIT 1`,
    [key, String(CACHE_TTL_DAYS)],
  );
  return rows.length > 0 ? rows[0].response : null;
}

async function putCache(key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO api_cache (url, response, cached_at) VALUES ($1, $2, NOW())
     ON CONFLICT (url) DO UPDATE SET response = EXCLUDED.response, cached_at = NOW()`,
    [key, value],
  );
}

function experienceBlock(experience: TailorContext['experience']): string {
  return experience
    .slice(0, 8)
    .map(e => `- ${e.title ?? ''} at ${e.company ?? ''}: ${(e.description ?? '').slice(0, 400)}`)
    .join('\n');
}

/** POST /api/tailor/cover-letter { jobId, force? } */
router.post(
  '/cover-letter',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const { jobId, force } = req.body as { jobId?: string; force?: boolean };
      if (!jobId || typeof jobId !== 'string') throw new AppError('jobId is required', 400);

      const cacheKey = `tailor:cover:${userId}:${jobId}`;
      const cached = await getCached(cacheKey, !!force);
      if (cached) {
        res.json({ coverLetter: cached, cached: true });
        return;
      }

      const ctx = await loadContext(jobId, userId);

      const messages: ChatMessage[] = [
        {
          role: 'system',
          content:
            'You write concise, specific cover letters for a job seeker. ' +
            'Hard rules: 300 words maximum. No generic fluff ("I am excited to apply", "passionate team player"). ' +
            'Reference 2-3 concrete overlaps between the candidate\'s actual experience and the job\'s stated needs. ' +
            'Never invent experience the candidate does not list. Plain text only, no markdown, no placeholder brackets. ' +
            'Sign off with the candidate\'s name omitted — end after the closing paragraph.',
        },
        {
          role: 'user',
          content:
            `JOB: ${ctx.jobTitle} at ${ctx.company}\n\nJOB DESCRIPTION:\n${ctx.jobText}\n\n` +
            `CANDIDATE SUMMARY:\n${ctx.summary}\n\nCANDIDATE SKILLS: ${ctx.skills.join(', ')}\n\n` +
            `CANDIDATE EXPERIENCE:\n${experienceBlock(ctx.experience)}\n\n` +
            `KEYWORDS ALREADY MATCHING THIS JOB: ${ctx.matched.slice(0, 20).join(', ')}\n\n` +
            'Write the cover letter now.',
        },
      ];

      // Reasoning off — a cover letter needs no chain-of-thought; this is
      // faster (~8s vs ~18s) and reliable at a modest token budget.
      const letter = (await deepseekChat(messages, TAILOR_MODEL, 1500, true)).trim();
      await putCache(cacheKey, letter);
      res.json({ coverLetter: letter, cached: false });
    } catch (err) {
      next(err);
    }
  },
);

interface ResumeAdvice {
  emphasize: string[];
  addIfTrue: string[];
  rewrites: { original?: string; suggested: string }[];
}

function parseAdviceJson(raw: string): ResumeAdvice {
  // Strip markdown fences and any prose around the JSON object
  let s = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('No JSON object in AI response');
  s = s.slice(start, end + 1);
  const parsed = JSON.parse(s) as Partial<ResumeAdvice>;
  return {
    emphasize: Array.isArray(parsed.emphasize) ? parsed.emphasize.map(String) : [],
    addIfTrue: Array.isArray(parsed.addIfTrue) ? parsed.addIfTrue.map(String) : [],
    rewrites: Array.isArray(parsed.rewrites)
      ? parsed.rewrites
          .filter((r): r is { original?: string; suggested: string } =>
            !!r && typeof (r as { suggested?: unknown }).suggested === 'string')
          .map(r => ({ original: r.original ? String(r.original) : undefined, suggested: String(r.suggested) }))
      : [],
  };
}

/** POST /api/tailor/resume-advice { jobId, force? } */
router.post(
  '/resume-advice',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const { jobId, force } = req.body as { jobId?: string; force?: boolean };
      if (!jobId || typeof jobId !== 'string') throw new AppError('jobId is required', 400);

      const cacheKey = `tailor:resume:${userId}:${jobId}`;
      const cached = await getCached(cacheKey, !!force);
      if (cached) {
        res.json({ ...(JSON.parse(cached) as ResumeAdvice), cached: true });
        return;
      }

      const ctx = await loadContext(jobId, userId);

      const messages: ChatMessage[] = [
        {
          role: 'system',
          content:
            'You are a resume-tailoring assistant for a job seeker. ' +
            'Output ONLY a JSON object, no markdown fences, no commentary, with exactly these keys:\n' +
            '{"emphasize": ["existing skill or experience bullet the candidate should foreground for THIS job", ...],\n' +
            ' "addIfTrue": ["job requirement the candidate plausibly has but has not listed — phrase each as \'Add X — only if true\'", ...],\n' +
            ' "rewrites": [{"original": "candidate\'s current bullet (omit if writing fresh)", "suggested": "rewritten bullet using this job\'s language"}, ...]}\n' +
            'Rules: 3-6 emphasize items, 2-5 addIfTrue items, 3-5 rewrites. ' +
            'Never fabricate experience — addIfTrue items are suggestions to include ONLY if the candidate actually has them. ' +
            'Rewrites must stay truthful to the original meaning while mirroring the job posting\'s terminology.',
        },
        {
          role: 'user',
          content:
            `JOB: ${ctx.jobTitle} at ${ctx.company}\n\nJOB DESCRIPTION:\n${ctx.jobText}\n\n` +
            `CANDIDATE SUMMARY:\n${ctx.summary}\n\nCANDIDATE SKILLS: ${ctx.skills.join(', ')}\n\n` +
            `CANDIDATE EXPERIENCE:\n${experienceBlock(ctx.experience)}\n\n` +
            `KEYWORDS MATCHING: ${ctx.matched.slice(0, 20).join(', ')}\n` +
            `JOB KEYWORDS THE CANDIDATE HAS NOT LISTED: ${ctx.missing.slice(0, 20).join(', ')}\n\n` +
            'Produce the JSON now.',
        },
      ];

      // Reasoning off — structured JSON advice is a formatting task, not a
      // reasoning one. Reliable at a smaller budget with no thinking overhead.
      const raw = await deepseekChat(messages, TAILOR_MODEL, 2048, true);
      const advice = parseAdviceJson(raw);
      await putCache(cacheKey, JSON.stringify(advice));
      res.json({ ...advice, cached: false });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
