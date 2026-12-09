import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

// All routes require authentication
router.use(verifyToken);

/**
 * GET /api/preferences
 * Returns the user's saved preferences.
 */
router.get(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;

      const result = await pool.query(
        `SELECT id, user_id, locations_json, sectors_json, created_at, updated_at
         FROM user_preferences
         WHERE user_id = $1`,
        [userId]
      );

      if (result.rows.length === 0) {
        res.json({
          preferences: {
            locations: [],
            sectors: [],
          },
        });
        return;
      }

      const prefs = result.rows[0];
      res.json({
        preferences: {
          id: prefs.id,
          locations: prefs.locations_json,
          sectors: prefs.sectors_json,
          createdAt: prefs.created_at,
          updatedAt: prefs.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/preferences
 * Body: { locations_json?, sectors_json? }
 * Upserts the user's preferences.
 */
router.put(
  '/',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const { locations_json, sectors_json } = req.body;

      if (locations_json === undefined && sectors_json === undefined) {
        throw new AppError(
          'At least one of locations_json or sectors_json must be provided',
          400
        );
      }

      // Validate that provided values are arrays if given
      if (locations_json !== undefined && !Array.isArray(locations_json)) {
        throw new AppError('locations_json must be an array', 400);
      }
      if (sectors_json !== undefined && !Array.isArray(sectors_json)) {
        throw new AppError('sectors_json must be an array', 400);
      }

      const result = await pool.query(
        `INSERT INTO user_preferences (user_id, locations_json, sectors_json)
         VALUES ($1, $2::jsonb, $3::jsonb)
         ON CONFLICT (user_id)
         DO UPDATE SET
           locations_json = COALESCE($2::jsonb, user_preferences.locations_json),
           sectors_json = COALESCE($3::jsonb, user_preferences.sectors_json),
           updated_at = NOW()
         RETURNING id, user_id, locations_json, sectors_json, created_at, updated_at`,
        [
          userId,
          locations_json ? JSON.stringify(locations_json) : null,
          sectors_json ? JSON.stringify(sectors_json) : null,
        ]
      );

      const prefs = result.rows[0];
      res.json({
        preferences: {
          id: prefs.id,
          locations: prefs.locations_json,
          sectors: prefs.sectors_json,
          createdAt: prefs.created_at,
          updatedAt: prefs.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
