import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

// All routes require authentication
router.use(verifyToken);

/**
 * POST /api/saved/:jobId
 * Save/bookmark a job for the authenticated user.
 */
router.post(
  '/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;

      // Verify job exists
      const jobResult = await pool.query('SELECT id FROM jobs WHERE id = $1', [jobId]);
      if (jobResult.rows.length === 0) {
        throw new AppError('Job not found', 404);
      }

      // Insert saved job (ON CONFLICT DO NOTHING for idempotency)
      const result = await pool.query(
        `INSERT INTO saved_jobs (user_id, job_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, job_id) DO UPDATE SET saved_at = NOW()
         RETURNING id, user_id, job_id, notes, saved_at`,
        [userId, jobId]
      );

      const row = result.rows[0];
      res.status(201).json({
        saved: {
          id: row.id,
          userId: row.user_id,
          jobId: row.job_id,
          notes: row.notes || null,
          savedAt: row.saved_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/saved
 * List all jobs the authenticated user has saved/bookmarked,
 * joined with job details.
 * Ordered by saved_at DESC.
 */
router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      const result = await pool.query(
        `SELECT
           sj.id as saved_id,
           sj.notes,
           sj.saved_at,
           j.id as job_id,
           j.title,
           j.company,
           j.location,
           j.sector,
           COALESCE(j.description, j.raw_text) as description,
           COALESCE(j.url, j.description_url) as url,
           j.source,
           j.posted_at,
           jm.match_score,
           jm.matched_skills,
           jm.missing_skills,
           jm.reasoning
         FROM saved_jobs sj
         INNER JOIN jobs j ON j.id = sj.job_id
         LEFT JOIN job_matches jm ON jm.job_id = j.id AND jm.user_id = sj.user_id
         WHERE sj.user_id = $1
         ORDER BY sj.saved_at DESC`,
        [userId]
      );

      res.json({
        saved: result.rows.map((row: Record<string, unknown>) => ({
          id: row.saved_id,
          notes: row.notes || null,
          savedAt: row.saved_at,
          job: {
            id: row.job_id,
            title: row.title,
            company: row.company,
            location: row.location,
            sector: row.sector,
            description: row.description,
            url: row.url,
            source: row.source,
            postedAt: row.posted_at,
          },
          matchScore: row.match_score != null ? parseInt(String(row.match_score), 10) : null,
          matchedSkills: row.matched_skills || null,
          missingSkills: row.missing_skills || null,
          reasoning: row.reasoning || null,
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PATCH /api/saved/:jobId
 * Update notes on a saved job.
 * Body: { notes }
 */
router.patch(
  '/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;
      const { notes } = req.body;

      if (notes === undefined) {
        throw new AppError('notes field is required', 400);
      }

      const result = await pool.query(
        `UPDATE saved_jobs
         SET notes = $1
         WHERE user_id = $2 AND job_id = $3
         RETURNING id, user_id, job_id, notes, saved_at`,
        [notes, userId, jobId]
      );

      if (result.rows.length === 0) {
        throw new AppError('Saved job not found', 404);
      }

      const row = result.rows[0];
      res.json({
        saved: {
          id: row.id,
          userId: row.user_id,
          jobId: row.job_id,
          notes: row.notes || null,
          savedAt: row.saved_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/saved/:jobId
 * Remove a saved job. Auto-hides it so it doesn't return to dashboard.
 */
router.delete(
  '/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;

      const result = await pool.query(
        'DELETE FROM saved_jobs WHERE user_id = $1 AND job_id = $2 RETURNING id',
        [userId, jobId]
      );

      if (result.rows.length === 0) {
        throw new AppError('Saved job not found', 404);
      }

      // Auto-hide when removing from saved
      await pool.query(
        'INSERT INTO hidden_jobs (user_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [userId, jobId]
      );

      res.json({ message: 'Saved job removed successfully' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
