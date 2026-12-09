import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import fs from 'fs';

import { errorHandler } from './middleware/error-handler';
import { migrate as runMigrations } from './db/migrate.js';

import authRoutes from './routes/auth';
import usersRoutes from './routes/users';
import resumesRoutes from './routes/resumes';
import preferencesRoutes from './routes/preferences';
import jobsRoutes from './routes/jobs';
import appliedRoutes from './routes/applied';
import savedRoutes from './routes/saved';
import profileRoutes from './routes/profile';
import adminRoutes from './routes/admin';
import automationRoutes from './routes/automation';
import rejectionRoutes from './routes/rejection';
import tailorRoutes from './routes/tailor';

const app = express();

// ── Security & parsing middleware ──────────────────────────────────
app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve uploaded files statically
const uploadsDir = path.resolve(__dirname, '../uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));

// ── Health check ───────────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ── API routes ─────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/resumes', resumesRoutes);
app.use('/api/preferences', preferencesRoutes);
app.use('/api/jobs', jobsRoutes);
app.use('/api/applied', appliedRoutes);
app.use('/api/saved', savedRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/automation', automationRoutes);
app.use('/api/rejection', rejectionRoutes);
app.use('/api/tailor', tailorRoutes);

// ── Error handler (must be last) ───────────────────────────────────
app.use(errorHandler);

// ── Run migrations on startup ──────────────────────────────────────
runMigrations().catch((err) => {
  console.error('Failed to run migrations on startup:', err);
});

export default app;
