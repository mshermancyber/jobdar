import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken, verifyAdmin } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

// All routes require authentication + admin
router.use(verifyToken);
router.use(verifyAdmin);

// Try to import the real scheduler; fall back gracefully
let scheduler: {
  scrapeQueue: { add: (name: string, data: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<{ id?: string }> };
  triageQueue: { add: (name: string, data: Record<string, unknown>, opts?: Record<string, unknown>) => Promise<{ id?: string }> };
} | null = null;

(async () => {
  scheduler = await import('../queue/scheduler.js').catch(() => null);
  if (!scheduler) {
    console.warn('BullMQ scheduler module not available. Queue operations will be simulated.');
  }
})();

/**
 * GET /api/admin/users
 * List all users (admin only).
 */
router.get(
  '/users',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await pool.query(
        `SELECT id, email, name, is_admin, created_at, updated_at
         FROM users
         ORDER BY created_at DESC`
      );

      res.json({
        users: result.rows.map((row: Record<string, unknown>) => ({
          id: row.id,
          email: row.email,
          name: row.name,
          isAdmin: row.is_admin,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
        total: result.rows.length,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/admin/scrape
 * Trigger a manual scraping job via BullMQ.
 */
router.post(
  '/scrape',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { source, url } = req.body;

      const jobData: Record<string, unknown> = {
        triggeredBy: req.user!.email,
        timestamp: new Date().toISOString(),
      };

      if (source) jobData.source = source;
      if (url) jobData.url = url;

      if (scheduler?.scrapeQueue) {
        const job = await scheduler.scrapeQueue.add('manual-scrape', jobData);
        res.json({
          message: 'Scrape job enqueued',
          jobId: job.id,
        });
      } else {
        // Simulated response when BullMQ is not available
        res.json({
          message: 'Scrape job triggered (simulated - BullMQ not available)',
          data: jobData,
        });
      }
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/admin/triage
 * Trigger a manual triage/matching job via BullMQ.
 */
router.post(
  '/triage',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId, jobId } = req.body;

      const jobData: Record<string, unknown> = {
        triggeredBy: req.user!.email,
        timestamp: new Date().toISOString(),
      };

      if (userId) jobData.userId = userId;
      if (jobId) jobData.jobId = jobId;

      if (scheduler?.triageQueue) {
        const job = await scheduler.triageQueue.add('manual-triage', jobData);
        res.json({
          message: 'Triage job enqueued',
          jobId: job.id,
        });
      } else {
        res.json({
          message: 'Triage job triggered (simulated - BullMQ not available)',
          data: jobData,
        });
      }
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/admin/scheduler
 * View scheduler/queue status.
 */
router.get(
  '/scheduler',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      let scrapeStatus = 'unknown';
      let triageStatus = 'unknown';

      if (scheduler?.scrapeQueue) {
        try {
          const counts = await (scheduler.scrapeQueue as unknown as { getJobCounts: () => Promise<unknown> }).getJobCounts();
          scrapeStatus = JSON.stringify(counts);
        } catch {
          scrapeStatus = 'error-fetching';
        }
      } else {
        scrapeStatus = 'not-available';
      }

      if (scheduler?.triageQueue) {
        try {
          const counts = await (scheduler.triageQueue as unknown as { getJobCounts: () => Promise<unknown> }).getJobCounts();
          triageStatus = JSON.stringify(counts);
        } catch {
          triageStatus = 'error-fetching';
        }
      } else {
        triageStatus = 'not-available';
      }

      // Also get counts from DB
      const userCount = await pool.query('SELECT COUNT(*) FROM users');
      const jobCount = await pool.query('SELECT COUNT(*) FROM jobs');
      const matchCount = await pool.query('SELECT COUNT(*) FROM job_matches');
      const appliedCount = await pool.query('SELECT COUNT(*) FROM applied_jobs');

      res.json({
        queues: {
          scrape: scrapeStatus,
          triage: triageStatus,
        },
        database: {
          users: parseInt(userCount.rows[0].count, 10),
          jobs: parseInt(jobCount.rows[0].count, 10),
          matches: parseInt(matchCount.rows[0].count, 10),
          applications: parseInt(appliedCount.rows[0].count, 10),
        },
        redis: {
          host: process.env.REDIS_HOST || 'localhost',
          port: parseInt(process.env.REDIS_PORT || '6379', 10),
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/admin/slug-health
 * Returns slug health monitoring summary for all collectors.
 */
router.get(
  '/slug-health',
  async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { getSlugHealthSummary } = await import('../jobs/slug-health.js');
      const summary = await getSlugHealthSummary();
      res.json(summary);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
