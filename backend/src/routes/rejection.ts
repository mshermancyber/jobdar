import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

// All routes require authentication
router.use(verifyToken);

/**
 * POST /api/rejection/check/:jobId
 * Check if an email subject/body contains rejection patterns.
 * Body: { emailSubject?: string, emailBody?: string }
 * Returns matching patterns and auto-updates application status if matched.
 */
router.post(
  '/check/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;
      const { emailSubject, emailBody } = req.body;

      if (!emailSubject && !emailBody) {
        throw new AppError('emailSubject or emailBody is required', 400);
      }

      // Load all rejection patterns from the database
      const patternsResult = await pool.query(
        `SELECT id, pattern, category FROM rejection_patterns`
      );
      const patterns: { id: number; pattern: string; category: string }[] = patternsResult.rows;

      // Combined text to check
      const combinedText = [
        emailSubject || '',
        emailBody || '',
      ].join(' ').toLowerCase();

      const matchedPatterns: { id: number; pattern: string; category: string }[] = [];

      for (const pat of patterns) {
        if (combinedText.includes(pat.pattern.toLowerCase())) {
          matchedPatterns.push(pat);
        }
      }

      const isRejected = matchedPatterns.length > 0;

      // If patterns matched, auto-update status to 'rejected'
      if (isRejected) {
        const matchedPhrases = matchedPatterns.map((p) => p.pattern);
        const note = `Rejection detected: "${matchedPhrases.join('", "')}"`;

        // Upsert applied_jobs
        const existingResult = await pool.query(
          `SELECT id, notes FROM applied_jobs WHERE user_id = $1 AND job_id = $2`,
          [userId, jobId]
        );

        if (existingResult.rows.length > 0) {
          const existing = existingResult.rows[0];
          const updatedNotes = existing.notes
            ? `${existing.notes}\n${note}`
            : note;

          await pool.query(
            `UPDATE applied_jobs
             SET status = 'rejected', notes = $1, updated_at = NOW()
             WHERE user_id = $2 AND job_id = $3`,
            [updatedNotes, userId, jobId]
          );
        } else {
          // Create new application with rejected status
          await pool.query(
            `INSERT INTO applied_jobs (user_id, job_id, status, notes, interview_count, interview_dates)
             VALUES ($1, $2, 'rejected', $3, 0, '[]')
             ON CONFLICT (user_id, job_id) DO UPDATE
             SET status = 'rejected', notes = $3, updated_at = NOW()`,
            [userId, jobId, note]
          );

          // Remove from hidden/saved if present
          await pool.query('DELETE FROM hidden_jobs WHERE user_id = $1 AND job_id = $2', [userId, jobId]);
          await pool.query('DELETE FROM saved_jobs WHERE user_id = $1 AND job_id = $2', [userId, jobId]);
        }
      }

      res.json({
        rejected: isRejected,
        matchedPatterns: matchedPatterns.map((p) => ({
          id: p.id,
          pattern: p.pattern,
          category: p.category,
        })),
        suggestion: isRejected ? 'rejected' : null,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/rejection/check-closed/:jobId
 * Probe the job's source URL to determine if listing is closed.
 * Uses closed-check module to probe platform-specific endpoints.
 */
router.post(
  '/check-closed/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;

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
        res.json({
          closed: false,
          reason: 'No URL to check',
          suggestion: null,
        });
        return;
      }

      // Import closed-check module lazily to avoid circular deps
      const { checkJobClosed } = await import('../jobs/closed-check.js');
      const result = await checkJobClosed(url, job.source, job.company, job.title);

      if (result.closed) {
        // Mark job as inactive
        await pool.query(
          `UPDATE jobs SET is_active = false WHERE id = $1`,
          [jobId]
        );

        // Update application status suggestion
        const existingApp = await pool.query(
          `SELECT id, notes FROM applied_jobs WHERE user_id = $1 AND job_id = $2`,
          [userId, jobId]
        );

        const note = `Listing marked closed: ${result.reason || 'URL check detected closure'}`;

        if (existingApp.rows.length > 0) {
          const existing = existingApp.rows[0];
          const updatedNotes = existing.notes
            ? `${existing.notes}\n${note}`
            : note;

          await pool.query(
            `UPDATE applied_jobs
             SET notes = $1, updated_at = NOW()
             WHERE user_id = $2 AND job_id = $3`,
            [updatedNotes, userId, jobId]
          );
        }
      }

      res.json({
        closed: result.closed,
        reason: result.reason || null,
        statusCode: result.statusCode || null,
        suggestion: result.closed ? 'Listing is no longer active. Consider updating status.' : null,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
