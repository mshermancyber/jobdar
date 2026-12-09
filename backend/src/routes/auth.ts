import { Router, Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../db/connection';
import { JWT_SECRET, JwtPayload, requireSecret } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';

const router = Router();

const REFRESH_SECRET = requireSecret('JWT_REFRESH_SECRET', 'REFRESH_SECRET');
const ACCESS_TOKEN_EXPIRY = '15m';
const REFRESH_TOKEN_EXPIRY = '7d';
const BCRYPT_ROUNDS = 12;

function generateTokens(payload: JwtPayload): { accessToken: string; refreshToken: string } {
  const accessToken = jwt.sign(payload, JWT_SECRET, { expiresIn: ACCESS_TOKEN_EXPIRY });
  const refreshToken = jwt.sign(payload, REFRESH_SECRET, { expiresIn: REFRESH_TOKEN_EXPIRY });
  return { accessToken, refreshToken };
}

/**
 * POST /api/auth/register
 * Body: { email, password, name }
 * Creates a new user, returns access + refresh tokens.
 */
router.post(
  '/register',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email, password, name } = req.body;

      if (!email || !password || !name) {
        throw new AppError('email, password, and name are required', 400);
      }

      if (typeof email !== 'string' || !email.includes('@')) {
        throw new AppError('Valid email is required', 400);
      }

      if (typeof password !== 'string' || password.length < 6) {
        throw new AppError('Password must be at least 6 characters', 400);
      }

      // Check if user already exists
      const existing = await pool.query('SELECT id FROM users WHERE email = $1', [email.toLowerCase()]);
      if (existing.rows.length > 0) {
        throw new AppError('A user with this email already exists', 409);
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

      const result = await pool.query(
        `INSERT INTO users (email, password_hash, name)
         VALUES ($1, $2, $3)
         RETURNING id, email, name, is_admin, created_at`,
        [email.toLowerCase(), passwordHash, name]
      );

      const user = result.rows[0];
      const tokens = generateTokens({ userId: user.id, email: user.email, isAdmin: user.is_admin });

      res.status(201).json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.is_admin,
          createdAt: user.created_at,
        },
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/auth/login
 * Body: { email, password }
 * Verifies credentials and returns access + refresh tokens.
 */
router.post(
  '/login',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        throw new AppError('email and password are required', 400);
      }

      const result = await pool.query(
        'SELECT id, email, password_hash, name, is_admin FROM users WHERE email = $1',
        [email.toLowerCase()]
      );

      if (result.rows.length === 0) {
        throw new AppError('Invalid email or password', 401);
      }

      const user = result.rows[0];
      const validPassword = await bcrypt.compare(password, user.password_hash);

      if (!validPassword) {
        throw new AppError('Invalid email or password', 401);
      }

      const tokens = generateTokens({ userId: user.id, email: user.email, isAdmin: user.is_admin });

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.is_admin,
        },
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/auth/refresh
 * Body: { refreshToken }
 * Verifies the refresh token and issues a new access token.
 */
router.post(
  '/refresh',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { refreshToken } = req.body;

      if (!refreshToken) {
        throw new AppError('refreshToken is required', 400);
      }

      let decoded: JwtPayload;
      try {
        decoded = jwt.verify(refreshToken, REFRESH_SECRET) as JwtPayload;
      } catch {
        throw new AppError('Invalid or expired refresh token', 401);
      }

      // Verify user still exists
      const result = await pool.query('SELECT id, email FROM users WHERE id = $1', [decoded.userId]);
      if (result.rows.length === 0) {
        throw new AppError('User not found', 401);
      }

      const newAccessToken = jwt.sign(
        { userId: decoded.userId, email: decoded.email },
        JWT_SECRET,
        { expiresIn: ACCESS_TOKEN_EXPIRY }
      );

      res.json({ accessToken: newAccessToken });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
