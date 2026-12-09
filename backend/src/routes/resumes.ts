import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import pdfParse from 'pdf-parse';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { parseResume, toSkillProfile, triageJobMatch } from '../ai/index';
import type { JobPosting } from '../ai/index';

const router = Router();

// All routes require authentication
router.use(verifyToken);

// Ensure uploads directory exists
const uploadsDir = path.resolve(__dirname, '../../../uploads/resumes');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer configuration: PDF only, max 5MB
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const ext = path.extname(file.originalname);
    cb(null, `${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
  },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new AppError('Only PDF files are allowed', 400) as unknown as Error);
    }
  },
});

/**
 * POST /api/resumes/upload
 * Upload a PDF resume. Extracts text, calls AI parsing, stores results.
 * Single active resume per user: deactivates old resumes on new upload.
 */
router.post(
  '/upload',
  upload.single('resume'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.file) {
        throw new AppError('No resume file uploaded', 400);
      }

      const userId = req.user!.userId;
      const filePath = req.file.path;
      const originalName = req.file.originalname;

      // Read and parse the PDF
      const pdfBuffer = fs.readFileSync(filePath);
      let parsedText: string;
      try {
        const pdfData = await pdfParse(pdfBuffer);
        parsedText = pdfData.text;
      } catch (_parseErr) {
        // Clean up the uploaded file on parse failure
        fs.unlinkSync(filePath);
        throw new AppError('Failed to parse PDF file. Ensure it is a valid PDF.', 400);
      }

      // Deactivate all existing active resumes for this user
      await pool.query(
        'UPDATE resumes SET is_active = false WHERE user_id = $1 AND is_active = true',
        [userId]
      );

      // Insert new resume record
      const resumeResult = await pool.query(
        `INSERT INTO resumes (user_id, file_path, original_name, raw_text, is_active)
         VALUES ($1, $2, $3, $4, true)
         RETURNING id, user_id, file_path, original_name, raw_text, is_active, created_at`,
        [userId, filePath, originalName, parsedText]
      );

      const resume = resumeResult.rows[0];

      // Call AI service to parse resume
      let parsed;
      try {
        parsed = await parseResume(parsedText);
      } catch (aiErr) {
        console.error('AI parseResume failed:', aiErr);
        // Store a basic fallback profile
        parsed = {
          skills: [],
          experience: [],
          seniority: 'mid',
          domains: [],
          keywords: [],
        };
      }

      // Store extracted skill profile
      const profileResult = await pool.query(
        `INSERT INTO extracted_skill_profiles (user_id, resume_id, skills_json, experience_json, seniority, domains, keywords)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          userId,
          resume.id,
          JSON.stringify(parsed.skills),
          JSON.stringify(parsed.experience),
          parsed.seniority,
          JSON.stringify(parsed.domains),
          JSON.stringify(parsed.keywords),
        ]
      );

      // Trigger re-matching: find all jobs and score them against this profile
      triggerRematching(userId, parsed).catch((err) => {
        console.error('Background re-matching failed:', err);
      });

      res.status(201).json({
        resume: {
          id: resume.id,
          userId: resume.user_id,
          originalName: resume.original_name,
          isActive: resume.is_active,
          createdAt: resume.created_at,
        },
        profile: {
          id: profileResult.rows[0].id,
          skills: parsed.skills,
          experience: parsed.experience,
          seniority: parsed.seniority,
          domains: parsed.domains,
          keywords: parsed.keywords,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/resumes/me
 * Returns the current active resume and parsed profile for the user.
 */
router.get(
  '/me',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      const resumeResult = await pool.query(
        `SELECT id, user_id, file_path, original_name, raw_text, is_active, created_at, updated_at
         FROM resumes
         WHERE user_id = $1 AND is_active = true
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      );

      if (resumeResult.rows.length === 0) {
        res.json({ resume: null, profile: null });
        return;
      }

      const resume = resumeResult.rows[0];

      const profileResult = await pool.query(
        `SELECT id, skills_json, experience_json, seniority, domains, keywords, created_at
         FROM extracted_skill_profiles
         WHERE user_id = $1 AND resume_id = $2
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId, resume.id]
      );

      const profile = profileResult.rows[0] || null;

      res.json({
        resume: {
          id: resume.id,
          userId: resume.user_id,
          originalName: resume.original_name,
          isActive: resume.is_active,
          createdAt: resume.created_at,
        },
        profile: profile
          ? {
              id: profile.id,
              skills: profile.skills_json,
              experience: profile.experience_json,
              seniority: profile.seniority,
              domains: profile.domains,
              keywords: profile.keywords,
              createdAt: profile.created_at,
            }
          : null,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/resumes/me
 * Deletes the current active resume and associated skill profile.
 */
router.delete(
  '/me',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      // Find active resume to get file path for cleanup
      const resumeResult = await pool.query(
        `SELECT id, file_path FROM resumes
         WHERE user_id = $1 AND is_active = true
         ORDER BY created_at DESC
         LIMIT 1`,
        [userId]
      );

      if (resumeResult.rows.length === 0) {
        throw new AppError('No active resume found', 404);
      }

      const resume = resumeResult.rows[0];

      // Delete from DB (cascades to extracted_skill_profiles)
      await pool.query('DELETE FROM resumes WHERE id = $1', [resume.id]);

      // Clean up file
      try {
        if (fs.existsSync(resume.file_path)) {
          fs.unlinkSync(resume.file_path);
        }
      } catch (fileErr) {
        console.error('Failed to delete resume file:', fileErr);
      }

      res.json({ message: 'Resume deleted successfully' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * Background job: re-score all jobs against the user's new skill profile.
 */
async function triggerRematching(
  userId: string,
  parsedResume: {
    skills: { name: string; level: string }[];
    experience: { area: string; years: number }[];
    seniority: string;
    domains: string[];
    keywords: string[];
  }
): Promise<void> {
  const skillProfile = toSkillProfile(parsedResume as Parameters<typeof toSkillProfile>[0]);

  const jobsResult = await pool.query(
    'SELECT id, title, company, description FROM jobs WHERE is_active = true'
  );

  for (const job of jobsResult.rows) {
    try {
      const jobPosting: JobPosting = {
        title: job.title,
        company: job.company,
        description: job.description || '',
      };

      const match = await triageJobMatch(skillProfile, jobPosting);

      await pool.query(
        `INSERT INTO job_matches (user_id, job_id, match_score, matched_skills, missing_skills, reasoning)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, job_id)
         DO UPDATE SET match_score = $3, matched_skills = $4, missing_skills = $5, reasoning = $6, computed_at = NOW()`,
        [
          userId,
          job.id,
          match.match_score,
          JSON.stringify(match.matched_skills),
          JSON.stringify(match.missing_skills),
          match.reasoning,
        ]
      );
    } catch (matchErr) {
      console.error(`Failed to match job ${job.id} for user ${userId}:`, matchErr);
    }
  }
}

export default router;
