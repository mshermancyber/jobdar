import { Request, Response, NextFunction } from 'express';

/**
 * Custom application error class with HTTP status code.
 */
export class AppError extends Error {
  public statusCode: number;
  public isOperational: boolean;

  constructor(message: string, statusCode: number = 500, isOperational: boolean = true) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, AppError.prototype);
  }
}

/**
 * Global error handler middleware.
 * Catches all errors thrown in route handlers and returns a consistent JSON response.
 */
export function errorHandler(
  err: Error | AppError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  // Log the error in development
  if (process.env.NODE_ENV !== 'production') {
    console.error('Error:', {
      message: err.message,
      stack: err.stack,
      name: err.name,
    });
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      ...(process.env.NODE_ENV !== 'production' && { stack: err.stack }),
    });
    return;
  }

  // Handle multer-specific errors
  if (err.name === 'MulterError') {
    const multerErr = err as { code?: string; field?: string };
    res.status(400).json({
      error: `Upload error: ${err.message}`,
      code: multerErr.code,
      field: multerErr.field,
    });
    return;
  }

  // Handle JSON parse errors
  if (err.name === 'SyntaxError' && 'body' in err) {
    res.status(400).json({ error: 'Invalid JSON in request body' });
    return;
  }

  // Generic server error
  res.status(500).json({
    error: 'Internal server error',
    ...(process.env.NODE_ENV !== 'production' && {
      message: err.message,
      stack: err.stack,
    }),
  });
}
