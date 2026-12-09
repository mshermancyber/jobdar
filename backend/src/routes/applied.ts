import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

// All routes require authentication
router.use(verifyToken);

const VALID_STATUSES = ['applied', 'interviewing', 'offer', 'rejected'] as const;
type ApplicationStatus = (typeof VALID_STATUSES)[number];

/**
 * GET /api/applied/interviews?date=YYYY-MM-DD
 * Return all interviews for the authenticated user on a specific date.
 * Each interview includes startTime and endTime for daily schedule display.
 */
router.get(
  '/interviews',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const date = req.query.date as string | undefined;

      const result = await pool.query(
        `SELECT
           aj.id as application_id,
           aj.interview_dates,
           j.id as job_id,
           j.title,
           j.company
         FROM applied_jobs aj
         INNER JOIN jobs j ON j.id = aj.job_id
         WHERE aj.user_id = $1
           AND aj.interview_dates IS NOT NULL
           AND jsonb_array_length(aj.interview_dates) > 0`,
        [userId]
      );

      const interviews: Array<{
        applicationId: string;
        jobId: string;
        jobTitle: string;
        company: string;
        date: string;
        startTime: string | null;
        endTime: string | null;
        type: string | null;
        notes: string | null;
      }> = [];

      for (const row of result.rows) {
        const dates: Array<Record<string, unknown>> = row.interview_dates || [];
        for (const entry of dates) {
          const entryDate = typeof entry.date === 'string' ? entry.date.split('T')[0] : '';
          if (date && entryDate !== date) continue;

          interviews.push({
            applicationId: row.application_id,
            jobId: row.job_id,
            jobTitle: row.title,
            company: row.company,
            date: entryDate,
            startTime: (entry.startTime as string) || null,
            endTime: (entry.endTime as string) || null,
            type: (entry.type as string) || null,
            notes: (entry.notes as string) || null,
          });
        }
      }

      // Sort by startTime then company
      interviews.sort((a, b) => {
        if (a.startTime && b.startTime) {
          return a.startTime.localeCompare(b.startTime);
        }
        return a.company.localeCompare(b.company);
      });

      res.json({ interviews, date: date || null });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/applied/stats
 * Application funnel metrics: totals, per-week volume, status breakdown,
 * response rate, median days-to-first-response, and per-company /
 * per-source response tables.
 */
router.get(
  '/stats',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      const totalsQ = pool.query(
        `SELECT
           count(*)::int AS total,
           count(*) FILTER (WHERE status <> 'applied')::int AS responded,
           count(*) FILTER (WHERE status IN ('applied','interviewing'))::int AS active_pipeline,
           count(*) FILTER (WHERE status = 'interviewing')::int AS interviewing,
           count(*) FILTER (WHERE status = 'offer')::int AS offers,
           count(*) FILTER (WHERE status = 'rejected')::int AS rejected,
           percentile_cont(0.5) WITHIN GROUP (
             ORDER BY EXTRACT(EPOCH FROM (last_communication_date - applied_at)) / 86400.0
           ) FILTER (WHERE last_communication_date IS NOT NULL AND last_communication_date > applied_at)
             AS median_days_to_response
         FROM applied_jobs WHERE user_id = $1`,
        [userId]
      );

      const weeklyQ = pool.query(
        `SELECT to_char(date_trunc('week', applied_at), 'YYYY-MM-DD') AS week_start,
                count(*)::int AS applications
         FROM applied_jobs
         WHERE user_id = $1 AND applied_at > now() - interval '8 weeks'
         GROUP BY 1 ORDER BY 1`,
        [userId]
      );

      const byCompanyQ = pool.query(
        `SELECT j.company,
                count(*)::int AS applied,
                count(*) FILTER (WHERE aj.status <> 'applied')::int AS responses,
                count(*) FILTER (WHERE aj.status = 'interviewing')::int AS interviews,
                count(*) FILTER (WHERE aj.status = 'offer')::int AS offers
         FROM applied_jobs aj JOIN jobs j ON j.id = aj.job_id
         WHERE aj.user_id = $1
         GROUP BY j.company ORDER BY count(*) DESC LIMIT 15`,
        [userId]
      );

      const bySourceQ = pool.query(
        `SELECT j.source,
                count(*)::int AS applied,
                count(*) FILTER (WHERE aj.status <> 'applied')::int AS responses,
                count(*) FILTER (WHERE aj.status = 'interviewing')::int AS interviews
         FROM applied_jobs aj JOIN jobs j ON j.id = aj.job_id
         WHERE aj.user_id = $1
         GROUP BY j.source ORDER BY count(*) DESC`,
        [userId]
      );

      const [totals, weekly, byCompany, bySource] = await Promise.all([
        totalsQ, weeklyQ, byCompanyQ, bySourceQ,
      ]);

      const t = totals.rows[0];
      res.json({
        total: t.total,
        responded: t.responded,
        responseRate: t.total > 0 ? Math.round((t.responded / t.total) * 100) : 0,
        activePipeline: t.active_pipeline,
        interviewing: t.interviewing,
        offers: t.offers,
        rejected: t.rejected,
        medianDaysToResponse: t.median_days_to_response != null
          ? Math.round(Number(t.median_days_to_response) * 10) / 10 : null,
        weekly: weekly.rows,
        byCompany: byCompany.rows,
        bySource: bySource.rows,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/applied/:jobId
 * Mark a job as applied by the authenticated user.
 * Accepts optional initial CRM fields.
 * Body: { notes?, recruiterName?, hiringManagerName?, interviewCount?, lastCommunicationDate?, interviewDates? }
 */
router.post(
  '/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;
      const {
        notes,
        recruiterName,
        hiringManagerName,
        interviewCount,
        lastCommunicationDate,
        interviewDates,
      } = req.body;

      // Verify job exists
      const jobResult = await pool.query('SELECT id FROM jobs WHERE id = $1', [jobId]);
      if (jobResult.rows.length === 0) {
        throw new AppError('Job not found', 404);
      }

      // Check if already applied
      const existing = await pool.query(
        'SELECT id FROM applied_jobs WHERE user_id = $1 AND job_id = $2',
        [userId, jobId]
      );
      if (existing.rows.length > 0) {
        throw new AppError('Already applied to this job', 409);
      }

      // Remove from hidden if it was hidden
      await pool.query(
        'DELETE FROM hidden_jobs WHERE user_id = $1 AND job_id = $2',
        [userId, jobId]
      );

      // Remove from saved if it was saved (Saved -> Apply flow)
      await pool.query(
        'DELETE FROM saved_jobs WHERE user_id = $1 AND job_id = $2',
        [userId, jobId]
      );

      const result = await pool.query(
        `INSERT INTO applied_jobs (
           user_id, job_id, status, notes,
           recruiter_name, hiring_manager_name,
           interview_count, last_communication_date, interview_dates
         )
         VALUES ($1, $2, 'applied', $3, $4, $5, $6, $7, $8)
         RETURNING id, user_id, job_id, status, notes,
           recruiter_name, hiring_manager_name,
           recruiter_email, recruiter_phone,
           hiring_manager_email, hiring_manager_phone,
           interview_count, last_communication_date, interview_dates,
           applied_at, updated_at`,
        [
          userId,
          jobId,
          notes || null,
          recruiterName || null,
          hiringManagerName || null,
          interviewCount != null ? interviewCount : 0,
          lastCommunicationDate || null,
          interviewDates ? JSON.stringify(interviewDates) : '[]',
        ]
      );

      const row = result.rows[0];
      res.status(201).json({
        application: {
          id: row.id,
          userId: row.user_id,
          jobId: row.job_id,
          status: row.status,
          notes: row.notes,
          recruiterName: row.recruiter_name || null,
          hiringManagerName: row.hiring_manager_name || null,
          recruiterEmail: row.recruiter_email || null,
          recruiterPhone: row.recruiter_phone || null,
          hiringManagerEmail: row.hiring_manager_email || null,
          hiringManagerPhone: row.hiring_manager_phone || null,
          interviewCount: row.interview_count != null ? parseInt(String(row.interview_count), 10) : 0,
          lastCommunicationDate: row.last_communication_date || null,
          interviewDates: row.interview_dates || [],
          appliedAt: row.applied_at,
          updatedAt: row.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/applied
 * List all jobs the authenticated user has applied to,
 * joined with job details and match info.
 * Includes all CRM fields.
 * Ordered by updated_at DESC (most recent activity first).
 */
router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      const result = await pool.query(
        `SELECT
           aj.id as application_id,
           aj.status,
           aj.notes,
           aj.applied_at,
           aj.updated_at,
           aj.recruiter_name,
           aj.hiring_manager_name,
           aj.interview_count,
           aj.last_communication_date,
           aj.interview_dates,
           aj.recruiter_email,
           aj.recruiter_phone,
           aj.hiring_manager_email,
           aj.hiring_manager_phone,
           j.id as job_id,
           j.title,
           j.company,
           j.location,
           j.sector,
           j.description,
           j.url,
           j.source,
           j.posted_at,
           jm.match_score,
           jm.matched_skills,
           jm.missing_skills,
           jm.reasoning
         FROM applied_jobs aj
         INNER JOIN jobs j ON j.id = aj.job_id
         LEFT JOIN job_matches jm ON jm.job_id = j.id AND jm.user_id = aj.user_id
         WHERE aj.user_id = $1
         ORDER BY aj.updated_at DESC`,
        [userId]
      );

      res.json({
        applications: result.rows.map((row: Record<string, unknown>) => ({
          id: row.application_id,
          status: row.status,
          notes: row.notes,
          appliedAt: row.applied_at,
          updatedAt: row.updated_at,
          recruiterName: row.recruiter_name || null,
          hiringManagerName: row.hiring_manager_name || null,
          recruiterEmail: row.recruiter_email || null,
          recruiterPhone: row.recruiter_phone || null,
          hiringManagerEmail: row.hiring_manager_email || null,
          hiringManagerPhone: row.hiring_manager_phone || null,
          interviewCount: row.interview_count != null ? parseInt(String(row.interview_count), 10) : 0,
          lastCommunicationDate: row.last_communication_date || null,
          interviewDates: row.interview_dates || [],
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
 * PUT /api/applied/:jobId
 * Update CRM fields for an application.
 * Body: { status?, notes?, recruiterName?, hiringManagerName?,
 *         interviewCount?, lastCommunicationDate?, interviewDates? }
 * Status must be one of: applied, interviewing, offer, rejected.
 * updated_at is always set to NOW().
 */
router.put(
  '/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;
      const {
        status,
        notes,
        recruiterName,
        hiringManagerName,
        recruiterEmail,
        recruiterPhone,
        hiringManagerEmail,
        hiringManagerPhone,
        interviewCount,
        lastCommunicationDate,
        interviewDates,
      } = req.body;

      const hasAnyField =
        status !== undefined ||
        notes !== undefined ||
        recruiterName !== undefined ||
        hiringManagerName !== undefined ||
        recruiterEmail !== undefined ||
        recruiterPhone !== undefined ||
        hiringManagerEmail !== undefined ||
        hiringManagerPhone !== undefined ||
        interviewCount !== undefined ||
        lastCommunicationDate !== undefined ||
        interviewDates !== undefined;

      if (!hasAnyField) {
        throw new AppError('At least one field must be provided', 400);
      }

      if (status && !VALID_STATUSES.includes(status as ApplicationStatus)) {
        throw new AppError(
          `Status must be one of: ${VALID_STATUSES.join(', ')}`,
          400
        );
      }

      if (interviewDates !== undefined) {
        if (!Array.isArray(interviewDates)) {
          throw new AppError('interviewDates must be an array', 400);
        }
        const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
        for (const entry of interviewDates) {
          if (!entry.date) {
            throw new AppError('Each interview entry must have a date', 400);
          }
          if (entry.startTime && !timeRegex.test(entry.startTime)) {
            throw new AppError('startTime must be in HH:MM format (e.g. 10:00)', 400);
          }
          if (entry.endTime && !timeRegex.test(entry.endTime)) {
            throw new AppError('endTime must be in HH:MM format (e.g. 11:00)', 400);
          }
        }
      }

      const updates: string[] = [];
      const values: (string | number)[] = [];
      let paramIdx = 1;

      if (status !== undefined) {
        updates.push(`status = $${paramIdx++}`);
        values.push(status);
      }
      if (notes !== undefined) {
        updates.push(`notes = $${paramIdx++}`);
        values.push(notes);
      }
      if (recruiterName !== undefined) {
        updates.push(`recruiter_name = $${paramIdx++}`);
        values.push(recruiterName);
      }
      if (hiringManagerName !== undefined) {
        updates.push(`hiring_manager_name = $${paramIdx++}`);
        values.push(hiringManagerName);
      }
      if (recruiterEmail !== undefined) {
        updates.push(`recruiter_email = $${paramIdx++}`);
        values.push(recruiterEmail);
      }
      if (recruiterPhone !== undefined) {
        updates.push(`recruiter_phone = $${paramIdx++}`);
        values.push(recruiterPhone);
      }
      if (hiringManagerEmail !== undefined) {
        updates.push(`hiring_manager_email = $${paramIdx++}`);
        values.push(hiringManagerEmail);
      }
      if (hiringManagerPhone !== undefined) {
        updates.push(`hiring_manager_phone = $${paramIdx++}`);
        values.push(hiringManagerPhone);
      }
      if (interviewCount !== undefined) {
        updates.push(`interview_count = $${paramIdx++}`);
        values.push(interviewCount);
      }
      if (lastCommunicationDate !== undefined) {
        updates.push(`last_communication_date = $${paramIdx++}`);
        values.push(lastCommunicationDate);
      }
      if (interviewDates !== undefined) {
        updates.push(`interview_dates = $${paramIdx++}`);
        values.push(JSON.stringify(interviewDates));
      }

      updates.push(`updated_at = NOW()`);
      values.push(userId);
      values.push(jobId);

      const result = await pool.query(
        `UPDATE applied_jobs
         SET ${updates.join(', ')}
         WHERE user_id = $${paramIdx++} AND job_id = $${paramIdx++}
         RETURNING id, user_id, job_id, status, notes,
           recruiter_name, hiring_manager_name,
           recruiter_email, recruiter_phone,
           hiring_manager_email, hiring_manager_phone,
           interview_count, last_communication_date, interview_dates,
           applied_at, updated_at`,
        values
      );

      if (result.rows.length === 0) {
        throw new AppError('Application not found', 404);
      }

      const appRow = result.rows[0];
      const jobResult = await pool.query(
        `SELECT j.id, j.title, j.company, j.location, j.sector, j.description, j.url, j.source, j.posted_at,
                jm.match_score, jm.matched_skills, jm.missing_skills, jm.reasoning
         FROM jobs j
         LEFT JOIN job_matches jm ON jm.job_id = j.id AND jm.user_id = $1
         WHERE j.id = $2`,
        [userId, appRow.job_id]
      );
      const job = jobResult.rows[0] || {};

      res.json({
        application: {
          id: appRow.id,
          status: appRow.status,
          notes: appRow.notes,
          appliedAt: appRow.applied_at,
          updatedAt: appRow.updated_at,
          recruiterName: appRow.recruiter_name || null,
          hiringManagerName: appRow.hiring_manager_name || null,
          recruiterEmail: appRow.recruiter_email || null,
          recruiterPhone: appRow.recruiter_phone || null,
          hiringManagerEmail: appRow.hiring_manager_email || null,
          hiringManagerPhone: appRow.hiring_manager_phone || null,
          interviewCount: appRow.interview_count != null ? parseInt(String(appRow.interview_count), 10) : 0,
          lastCommunicationDate: appRow.last_communication_date || null,
          interviewDates: appRow.interview_dates || [],
          job: {
            id: job.id || appRow.job_id,
            title: job.title || '',
            company: job.company || '',
            location: job.location || '',
            sector: job.sector || null,
            description: job.description || null,
            url: job.url || null,
            source: job.source || null,
            postedAt: job.posted_at || null,
          },
          matchScore: job.match_score != null ? parseInt(String(job.match_score), 10) : null,
          matchedSkills: job.matched_skills || null,
          missingSkills: job.missing_skills || null,
          reasoning: job.reasoning || null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/applied/:jobId
 * Remove an application record.
 */
router.delete(
  '/:jobId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const jobId = req.params.jobId;

      const result = await pool.query(
        'DELETE FROM applied_jobs WHERE user_id = $1 AND job_id = $2 RETURNING id',
        [userId, jobId]
      );

      if (result.rows.length === 0) {
        throw new AppError('Application not found', 404);
      }

      await pool.query(
        'INSERT INTO hidden_jobs (user_id, job_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [userId, jobId]
      );

      res.json({ message: 'Application removed successfully' });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
