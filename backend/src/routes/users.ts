import { Router, Request, Response, NextFunction } from 'express';
import pool from '../db/connection';
import { verifyToken } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

// All routes in this file require authentication
router.use(verifyToken);

/**
 * GET /api/users/me
 * Returns the authenticated user's profile.
 */
router.get(
  '/me',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await pool.query(
        `SELECT id, email, name, is_admin, created_at, updated_at
         FROM users WHERE id = $1`,
        [req.user!.userId]
      );

      if (result.rows.length === 0) {
        throw new AppError('User not found', 404);
      }

      const user = result.rows[0];
      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.is_admin,
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/users/me
 * Body: { name?, email? }
 * Updates the authenticated user's profile.
 */
router.put(
  '/me',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { name, email } = req.body;
      const userId = req.user!.userId;

      if (!name && !email) {
        throw new AppError('At least one of name or email must be provided', 400);
      }

      // If email is being changed, check uniqueness
      if (email) {
        if (typeof email !== 'string' || !email.includes('@')) {
          throw new AppError('Valid email is required', 400);
        }
        const existing = await pool.query(
          'SELECT id FROM users WHERE email = $1 AND id != $2',
          [email.toLowerCase(), userId]
        );
        if (existing.rows.length > 0) {
          throw new AppError('Email is already in use', 409);
        }
      }

      const updates: string[] = [];
      const values: (string | number)[] = [];
      let paramIndex = 1;

      if (name) {
        updates.push(`name = $${paramIndex++}`);
        values.push(name);
      }
      if (email) {
        updates.push(`email = $${paramIndex++}`);
        values.push(email.toLowerCase());
      }

      updates.push(`updated_at = NOW()`);
      values.push(userId);

      const result = await pool.query(
        `UPDATE users SET ${updates.join(', ')} WHERE id = $${paramIndex}
         RETURNING id, email, name, is_admin, created_at, updated_at`,
        values
      );

      const user = result.rows[0];
      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.is_admin,
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
