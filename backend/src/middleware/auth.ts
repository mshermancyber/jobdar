import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

function requireSecret(name: string, ...fallbackNames: string[]): string {
  const value = [name, ...fallbackNames].map((n) => process.env[n]).find(Boolean);
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be set in .env (use a long random string).`);
  }
  console.warn(`[auth] ${name} not set — using an insecure development default.`);
  return `insecure-dev-${name.toLowerCase()}`;
}

const JWT_SECRET = requireSecret('JWT_SECRET');

export interface JwtPayload {
  userId: string;
  email: string;
  isAdmin?: boolean;
}

/**
 * Middleware that extracts a Bearer token from the Authorization header,
 * verifies it, and attaches the decoded payload to req.user.
 */
export function verifyToken(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    res.status(401).json({ error: 'Authorization header is required' });
    return;
  }

  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    res.status(401).json({ error: 'Authorization header must be: Bearer <token>' });
    return;
  }

  const token = parts[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
    req.user = {
      userId: decoded.userId,
      email: decoded.email,
      isAdmin: decoded.isAdmin,
    };
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired' });
      return;
    }
    if (err instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }
    res.status(500).json({ error: 'Failed to authenticate token' });
  }
}

/**
 * Auth variant for SSE/EventSource routes. The browser's `EventSource` API
 * cannot set an Authorization header, so this also accepts the JWT from a
 * `?token=` (or `?access_token=`) query param. The header is still preferred.
 * Scope this to streaming routes ONLY — query-string tokens can surface in
 * access logs, so it must not guard the whole API.
 */
export function verifyTokenAllowQuery(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  let token: string | undefined;

  const authHeader = req.headers.authorization;
  if (authHeader) {
    const parts = authHeader.split(' ');
    if (parts.length === 2 && parts[0] === 'Bearer') token = parts[1];
  }
  if (!token) {
    const q = req.query.token ?? req.query.access_token;
    if (typeof q === 'string') token = q;
  }
  if (!token) {
    res.status(401).json({ error: 'Authorization required (Bearer header or ?token=)' });
    return;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
    req.user = {
      userId: decoded.userId,
      email: decoded.email,
      isAdmin: decoded.isAdmin,
    };
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      res.status(401).json({ error: 'Token has expired' });
      return;
    }
    if (err instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }
    res.status(500).json({ error: 'Failed to authenticate token' });
  }
}

/**
 * Middleware that checks if the authenticated user is an admin.
 * Must be used after verifyToken.
 * Checks a hardcoded list of admin emails from ADMIN_EMAILS env var,
 * or falls back to a user is_admin flag if set on req.user.
 */
export function verifyAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const adminEmailsEnv = process.env.ADMIN_EMAILS || '';
  const adminEmails = adminEmailsEnv
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const isAdminByEmail = adminEmails.includes(req.user.email.toLowerCase());
  const isAdminByFlag = req.user.isAdmin === true;

  if (!isAdminByEmail && !isAdminByFlag) {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }

  next();
}

export { JWT_SECRET, requireSecret };
