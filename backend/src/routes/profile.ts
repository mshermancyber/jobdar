import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import fs from 'fs';
import pdfParse from 'pdf-parse';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from '../ai/deepseek-client';

const router = Router();

// All routes require authentication
router.use(verifyToken);

// Multer for resume upload in parse-resume endpoint
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new AppError('Only PDF files are allowed', 400) as unknown as Error);
    }
  },
});

// --- AI parsing for profile auto-fill ---

interface ParsedProfileData {
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  nationality?: string;
  summary?: string;
  skills?: string[];
  experience?: { title: string; company: string; startDate: string; endDate: string; description: string }[];
  education?: { degree: string; institution: string; gpa?: string; graduationYear?: string }[];
  languages?: { language: string; proficiency: string }[];
  linkedin_url?: string;
  github_url?: string;
  portfolio_url?: string;
}

const PROFILE_PARSE_PROMPT = `You are a resume parsing assistant. Extract personal information from the resume text for auto-filling a user profile. Return ONLY a single valid JSON object, no markdown fences, no explanation.

The JSON must match this schema:
{
  "name": "Full Name",
  "email": "email@example.com",
  "phone": "phone number if present",
  "location": "City, State/Country",
  "nationality": "nationality if mentioned",
  "summary": "Brief 2-3 sentence professional summary",
  "skills": ["skill1", "skill2", ...],
  "experience": [
    {
      "title": "Job Title",
      "company": "Company Name",
      "startDate": "YYYY-MM",
      "endDate": "YYYY-MM or 'Present'",
      "description": "Brief 1-2 sentence description"
    }
  ],
  "education": [
    {
      "degree": "Degree Name",
      "institution": "School Name",
      "gpa": "GPA if present (string)",
      "graduationYear": "YYYY"
    }
  ],
  "languages": [
    {
      "language": "Language name",
      "proficiency": "native|fluent|advanced|intermediate|basic"
    }
  ],
  "linkedin_url": "url if present",
  "github_url": "url if present",
  "portfolio_url": "url if present"
}

Omit fields if not present in the resume. For dates, use YYYY-MM format.`;

function extractJsonFromResponse(raw: string): string {
  let cleaned = raw.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  return cleaned;
}

async function parseResumeForProfile(resumeText: string): Promise<ParsedProfileData> {
  const messages: ChatMessage[] = [
    { role: 'system', content: PROFILE_PARSE_PROMPT },
    { role: 'user', content: `Parse this resume and extract personal info:\n\n${resumeText.slice(0, 12000)}` },
  ];

  const response = await deepseekChat(messages, DEEPSEEK_MODEL, 4096);
  const jsonText = extractJsonFromResponse(response);
  const parsed = JSON.parse(jsonText);

  return {
    name: parsed.name || undefined,
    email: parsed.email || undefined,
    phone: parsed.phone || undefined,
    location: parsed.location || undefined,
    nationality: parsed.nationality || undefined,
    summary: parsed.summary || undefined,
    skills: Array.isArray(parsed.skills) ? parsed.skills : undefined,
    experience: Array.isArray(parsed.experience) ? parsed.experience : undefined,
    education: Array.isArray(parsed.education) ? parsed.education : undefined,
    languages: Array.isArray(parsed.languages) ? parsed.languages : undefined,
    linkedin_url: parsed.linkedin_url || undefined,
    github_url: parsed.github_url || undefined,
    portfolio_url: parsed.portfolio_url || undefined,
  };
}

// --- Routes ---

/**
 * GET /api/profile
 * Returns the authenticated user's profile.
 */
router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      // Get base user info
      const userResult = await pool.query(
        'SELECT id, email, name FROM users WHERE id = $1',
        [userId]
      );

      if (userResult.rows.length === 0) {
        throw new AppError('User not found', 404);
      }

      const user = userResult.rows[0];

      // Get profile info
      const profileResult = await pool.query(
        `SELECT * FROM user_profiles WHERE user_id = $1`,
        [userId]
      );

      const profile = profileResult.rows[0] || null;

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
        },
        profile: profile ? {
          phone: profile.phone,
          location: profile.location,
          nationality: profile.nationality,
          summary: profile.summary,
          experience_years: profile.experience_years || 0,
          skills: profile.skills || [],
          experience: profile.experience || [],
          education: profile.education || [],
          languages: profile.languages || [],
          linkedinUrl: profile.linkedin_url,
          portfolioUrl: profile.portfolio_url,
          githubUrl: profile.github_url,
          visaSponsorship: profile.visa_sponsorship || false,
          willingToRelocate: profile.willing_to_relocate || false,
          updatedAt: profile.updated_at,
        } : null,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/profile
 * Create or update the authenticated user's profile.
 * Body: partial profile fields
 */
router.put(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const {
        phone,
        location,
        nationality,
        summary,
        skills,
        experience,
        education,
        languages,
        linkedinUrl,
        portfolioUrl,
        githubUrl,
        visaSponsorship,
        willingToRelocate,
        experienceYears,
      } = req.body;

      const result = await pool.query(
        `INSERT INTO user_profiles (
           user_id, phone, location, nationality, summary,
           skills, experience, education, languages,
           linkedin_url, portfolio_url, github_url,
           visa_sponsorship, willing_to_relocate, experience_years, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, NOW())
         ON CONFLICT (user_id)
         DO UPDATE SET
           phone = COALESCE($2, user_profiles.phone),
           location = COALESCE($3, user_profiles.location),
           nationality = COALESCE($4, user_profiles.nationality),
           summary = COALESCE($5, user_profiles.summary),
           skills = COALESCE($6, user_profiles.skills),
           experience = COALESCE($7, user_profiles.experience),
           education = COALESCE($8, user_profiles.education),
           languages = COALESCE($9, user_profiles.languages),
           linkedin_url = COALESCE($10, user_profiles.linkedin_url),
           portfolio_url = COALESCE($11, user_profiles.portfolio_url),
           github_url = COALESCE($12, user_profiles.github_url),
           visa_sponsorship = COALESCE($13, user_profiles.visa_sponsorship),
           willing_to_relocate = COALESCE($14, user_profiles.willing_to_relocate),
           experience_years = COALESCE($15, user_profiles.experience_years),
           updated_at = NOW()
         RETURNING *`,
        [
          userId,
          phone ?? null,
          location ?? null,
          nationality ?? null,
          summary ?? null,
          skills ? JSON.stringify(skills) : null,
          experience ? JSON.stringify(experience) : null,
          education ? JSON.stringify(education) : null,
          languages ? JSON.stringify(languages) : null,
          linkedinUrl ?? null,
          portfolioUrl ?? null,
          githubUrl ?? null,
          visaSponsorship ?? null,
          willingToRelocate ?? null,
          experienceYears ?? null,
        ]
      );

      const profile = result.rows[0];
      res.json({
        profile: {
          phone: profile.phone,
          location: profile.location,
          nationality: profile.nationality,
          summary: profile.summary,
          experience_years: profile.experience_years || 0,
          skills: profile.skills || [],
          experience: profile.experience || [],
          education: profile.education || [],
          languages: profile.languages || [],
          linkedinUrl: profile.linkedin_url,
          portfolioUrl: profile.portfolio_url,
          githubUrl: profile.github_url,
          visaSponsorship: profile.visa_sponsorship || false,
          willingToRelocate: profile.willing_to_relocate || false,
          updatedAt: profile.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/profile/parse-resume
 * Upload a PDF resume and get structured profile data back.
 * Does NOT save anything - just parses and returns data for auto-fill.
 */
router.post(
  '/parse-resume',
  upload.single('resume'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.file) {
        throw new AppError('No resume file uploaded', 400);
      }

      const pdfBuffer = req.file.buffer;
      let parsedText: string;
      try {
        const pdfData = await pdfParse(pdfBuffer);
        parsedText = pdfData.text;
      } catch {
        throw new AppError('Failed to parse PDF file. Ensure it is a valid PDF.', 400);
      }

      let parsed: ParsedProfileData;
      try {
        parsed = await parseResumeForProfile(parsedText);
      } catch (aiErr) {
        console.error('AI profile parse failed:', aiErr);
        throw new AppError('Failed to extract profile data from resume', 500);
      }

      res.json({
        data: {
          name: parsed.name || null,
          email: parsed.email || null,
          phone: parsed.phone || null,
          location: parsed.location || null,
          nationality: parsed.nationality || null,
          summary: parsed.summary || null,
          skills: parsed.skills || [],
          experience: parsed.experience || [],
          education: parsed.education || [],
          languages: parsed.languages || [],
          linkedinUrl: parsed.linkedin_url || null,
          githubUrl: parsed.github_url || null,
          portfolioUrl: parsed.portfolio_url || null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/profile/derive-terms
 * Auto-generate search keywords from the user's profile.
 * Reads profile (skills, experience titles, summary) and derives
 * up to 15 role-like search terms. Stores them in
 * extracted_skill_profiles.keywords.
 */
router.post(
  '/derive-terms',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      // Get user profile
      const profileResult = await pool.query(
        `SELECT summary, skills, experience FROM user_profiles WHERE user_id = $1`,
        [userId]
      );

      if (profileResult.rows.length === 0) {
        throw new AppError('Profile not found. Please fill in your profile first.', 404);
      }

      const profile = profileResult.rows[0];
      const skills: string[] = profile.skills || [];
      const experience: { title: string; company: string; description: string }[] = profile.experience || [];
      const summary: string = profile.summary || '';

      // Extract role-like terms from experience titles using regex patterns
      const rolePatterns = [
        /\b(senior|lead|principal|staff|chief|head of|director of|vp of|manager of)\s+\w[\w\s]+/gi,
        /\b(analyst|engineer|architect|developer|specialist|consultant|administrator|officer|pentester|researcher|scientist)\b/gi,
      ];

      const terms = new Set<string>();

      // Add skill names as search terms
      for (const skill of skills) {
        if (skill && skill.trim().length > 2) {
          terms.add(skill.trim());
        }
      }

      // Extract job titles from experience
      for (const exp of experience) {
        if (exp.title) {
          terms.add(exp.title.trim());
          // Also add individual significant words from title
          const titleWords = exp.title.split(/\s+/).filter(w => w.length > 3);
          for (const w of titleWords) {
            terms.add(w);
          }
        }
      }

      // Extract role-like terms from summary using patterns
      for (const pattern of rolePatterns) {
        const matches = summary.match(pattern);
        if (matches) {
          for (const m of matches) {
            const cleaned = m.trim();
            if (cleaned.length > 2) {
              terms.add(cleaned);
            }
          }
        }
        // Also search in experience titles
        for (const exp of experience) {
          if (exp.title) {
            const titleMatches = exp.title.match(pattern);
            if (titleMatches) {
              for (const m of titleMatches) {
                const cleaned = m.trim();
                if (cleaned.length > 2) {
                  terms.add(cleaned);
                }
              }
            }
          }
        }
      }

      // Limit to 15 terms, prioritize longer ones
      const sortedTerms = [...terms]
        .sort((a, b) => b.length - a.length)
        .slice(0, 15);

      // Store derived terms in extracted_skill_profiles.keywords
      // Find existing profile first, or get latest resume_id
      const existingProfile = await pool.query(
        `SELECT id, resume_id FROM extracted_skill_profiles WHERE user_id = $1 LIMIT 1`,
        [userId]
      );

      if (existingProfile.rows.length > 0) {
        await pool.query(
          `UPDATE extracted_skill_profiles SET keywords = $1 WHERE user_id = $2`,
          [JSON.stringify(sortedTerms), userId]
        );
      } else {
        // Get latest resume for the user to satisfy NOT NULL resume_id
        const resumeResult = await pool.query(
          `SELECT id FROM resumes WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [userId]
        );
        if (resumeResult.rows.length > 0) {
          await pool.query(
            `INSERT INTO extracted_skill_profiles (user_id, resume_id, keywords)
             VALUES ($1, $2, $3)`,
            [userId, resumeResult.rows[0].id, JSON.stringify(sortedTerms)]
          );
        }
      }

      res.json({
        keywords: sortedTerms,
        count: sortedTerms.length,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
