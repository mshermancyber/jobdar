import { Router, Request, Response, NextFunction } from 'express';
import { verifyToken, verifyTokenAllowQuery } from '../middleware/auth';
import { AppError } from '../middleware/error-handler';
import { newAutomationPage, closeTaskBrowser } from '../collectors/builtin/browser-helper';
import { runBrowserAgent, persistAutomationResult, getAutomationResult, getAutomationScreenshots } from '../ai/browser-agent';
import type { AgentResult, AgentStatusCallback } from '../ai/browser-agent';
import { setWorkdayCredentials, getWorkdayCredentialsInfo } from '../ai/workday-apply.js';
import pool from '../db/connection';

const router = Router();

// All routes require authentication. The SSE stream is exempted here because
// the browser EventSource can't send an Authorization header — it authenticates
// via a query-string token on the route itself (verifyTokenAllowQuery below).
router.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path.startsWith('/status/')) return next();
  return verifyToken(req, res, next);
});

// ── Task State ──────────────────────────────────────────────────────

interface TaskState {
  status: 'starting' | 'running' | 'completed' | 'error' | 'stopped';
  startTime: number;
  message: string;
  userId: string;
  url?: string;
  jobId?: string;
  result?: AgentResult;
  screenshots: string[];
}

const activeTasks = new Map<string, TaskState>();

// Finished tasks (and their base64 screenshots) must not accumulate in
// memory forever — results are persisted to automation_results anyway.
const FINISHED_TASK_TTL_MS = 30 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [id, task] of activeTasks) {
    const finished = task.status === 'completed' || task.status === 'error' || task.status === 'stopped';
    if (finished && now - task.startTime > FINISHED_TASK_TTL_MS) {
      activeTasks.delete(id);
    }
  }
}, 5 * 60 * 1000).unref();

/** A task is only visible to the user who started it. */
function taskForUser(taskId: string, userId: string): TaskState | undefined {
  const task = activeTasks.get(taskId);
  if (task && task.userId !== userId) return undefined;
  return task;
}

// SSE clients watching task status
const sseClients = new Map<string, Set<Response>>();

// ── SSE endpoint ────────────────────────────────────────────────────

/**
 * GET /api/automation/status/:taskId
 * SSE endpoint: streams automation task status updates including screenshots.
 */
router.get(
  '/status/:taskId',
  verifyTokenAllowQuery,
  (req: Request, res: Response, _next: NextFunction): void => {
    const taskId = req.params.taskId;

    // Set SSE headers
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    // Send initial status
    const task = taskForUser(taskId, req.user!.userId);
    if (task) {
      res.write(`event: status\ndata: ${JSON.stringify({ taskId, status: task.status, message: task.message, url: task.url })}\n\n`);

      // Send any screenshots already captured
      for (const screenshot of task.screenshots) {
        res.write(`event: screenshot\ndata: ${JSON.stringify({ taskId, screenshot })}\n\n`);
      }

      // If already completed, send result
      if (task.result) {
        res.write(`event: result\ndata: ${JSON.stringify({ taskId, result: task.result })}\n\n`);
      }
    } else {
      res.write(`event: status\ndata: ${JSON.stringify({ taskId, status: 'unknown', message: 'Task not found' })}\n\n`);
    }

    // Register client
    if (!sseClients.has(taskId)) {
      sseClients.set(taskId, new Set());
    }
    sseClients.get(taskId)!.add(res);

    // Heartbeat: a comment line every 20s keeps the connection alive through
    // proxies (nginx proxy_read_timeout) during long Playwright steps and lets
    // us notice a dead client. SSE comments (lines starting ':') are ignored
    // by EventSource.
    const keepAlive = setInterval(() => {
      try { res.write(': ping\n\n'); } catch { /* client gone; close handler cleans up */ }
    }, 20000);

    // Clean up on disconnect
    req.on('close', () => {
      clearInterval(keepAlive);
      const clients = sseClients.get(taskId);
      if (clients) {
        clients.delete(res);
        if (clients.size === 0) sseClients.delete(taskId);
      }
    });
  }
);

// ── Start endpoint ──────────────────────────────────────────────────

/**
 * POST /api/automation/start
 * Start an automation task for applying to a job URL.
 * Body: { url, jobId?, customInstructions?, maxSteps? }
 */
router.post(
  '/start',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { url, jobId, customInstructions, maxSteps } = req.body;
      const userId = req.user!.userId;

      if (!url || typeof url !== 'string') {
        throw new AppError('url field is required', 400);
      }

      // Load user profile from database
      let profile: Record<string, unknown> = {};
      try {
        const userResult = await pool.query('SELECT id, email, name FROM users WHERE id = $1', [userId]);
        const profileResult = await pool.query('SELECT * FROM user_profiles WHERE user_id = $1', [userId]);

        const user = userResult.rows[0];
        const prof = profileResult.rows[0] || {};

        profile = {
          name: user.name || '',
          email: user.email || '',
          phone: prof.phone || '',
          location: prof.location || '',
          nationality: prof.nationality || '',
          summary: prof.summary || '',
          skills: prof.skills || [],
          experience: prof.experience || [],
          education: prof.education || [],
          languages: prof.languages || [],
          linkedinUrl: prof.linkedin_url || '',
          githubUrl: prof.github_url || '',
          portfolioUrl: prof.portfolio_url || '',
        };
      } catch (err) {
        console.warn('Failed to load user profile for automation:', err);
      }

      // Try to get resume URL
      let resumeUrl: string | undefined;
      try {
        const resumeResult = await pool.query(
          'SELECT file_url FROM resumes WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
          [userId]
        );
        if (resumeResult.rows.length > 0 && resumeResult.rows[0].file_url) {
          // Build full URL for the resume
          const raw = resumeResult.rows[0].file_url;
          resumeUrl = raw.startsWith('http') ? raw : `http://localhost:${process.env.PORT || '3000'}${raw}`;
        }
      } catch { /* ignore */ }

      const taskId = `task_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      // Initialize task
      const taskState: TaskState = {
        status: 'starting',
        startTime: Date.now(),
        message: 'Starting browser...',
        userId,
        url,
        jobId,
        screenshots: [],
      };
      activeTasks.set(taskId, taskState);

      // Build the status callback that bridges agent events to SSE
      const onStatus: AgentStatusCallback = (event) => {
        const task = activeTasks.get(taskId);
        if (!task) return;

        if (event.type === 'screenshot' && event.screenshot) {
          task.screenshots.push(event.screenshot);
        }

        // A user-issued stop is final — late agent events must not revive it
        if (task.status === 'stopped') return;

        if (event.type === 'status') {
          task.message = event.message || task.message;
          task.status = 'running';
        }

        if (event.type === 'result') {
          task.result = event.result;
          if (event.result?.status === 'failed') {
            task.status = 'error';
          } else {
            task.status = 'completed';
          }
          task.message = event.message || 'Automation complete';
        }

        broadcastSSE(taskId, event);
      };

      // Respond immediately
      res.status(202).json({ taskId, status: 'starting' });

      // Run agent asynchronously
      runBrowserAgent(
        taskId,
        {
          url,
          profile: profile as any,
          resumeUrl,
          customInstructions: customInstructions || undefined,
          maxSteps: maxSteps ? parseInt(String(maxSteps), 10) : 20,
          userId,
        },
        onStatus
      )
        .then(async (result) => {
          // Persist result
          await persistAutomationResult(taskId, userId, jobId, result).catch(() => {});
        })
        .catch(async (err) => {
          const task = activeTasks.get(taskId);
          if (task) {
            task.status = 'error';
            task.message = err.message || 'Automation failed';
          }
          broadcastSSE(taskId, {
            type: 'status',
            taskId,
            message: `Automation error: ${err.message || 'Unknown error'}`,
          });
        })
        .finally(async () => {
          await closeTaskBrowser(taskId).catch(() => {});
        });
    } catch (err) {
      next(err);
    }
  }
);

// ── Bulk Start endpoint ─────────────────────────────────────────────

/**
 * POST /api/automation/bulk-start
 * Queue multiple jobs for sequential auto-apply.
 * Body: { jobIds: string[] }
 */
router.post(
  '/bulk-start',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { jobIds } = req.body;
      const userId = req.user!.userId;

      if (!Array.isArray(jobIds) || jobIds.length === 0) {
        throw new AppError('jobIds must be a non-empty array', 400);
      }

      // Load job URLs from the database
      const jobResult = await pool.query(
        'SELECT id, COALESCE(url, description_url) as url, title, company FROM jobs WHERE id = ANY($1)',
        [jobIds]
      );

      const jobs = jobResult.rows.filter((j: any) => j.url);
      if (jobs.length === 0) {
        throw new AppError('None of the requested jobs have application URLs', 400);
      }

      const bulkTaskId = `bulk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      // Create a parent task for the bulk operation
      const bulkState: TaskState = {
        status: 'starting',
        startTime: Date.now(),
        message: `Starting bulk apply for ${jobs.length} jobs...`,
        userId,
        screenshots: [],
      };
      activeTasks.set(bulkTaskId, bulkState);

      // Respond immediately
      res.status(202).json({
        bulkTaskId,
        totalJobs: jobs.length,
        status: 'starting',
      });

      // Process jobs sequentially
      processBulkJobs(bulkTaskId, userId, jobs).catch((err) => {
        console.error(`Bulk task ${bulkTaskId} failed:`, err);
        const task = activeTasks.get(bulkTaskId);
        if (task) {
          task.status = 'error';
          task.message = err.message || 'Bulk automation failed';
        }
      });
    } catch (err) {
      next(err);
    }
  }
);

// ── Screenshots endpoint ────────────────────────────────────────────

/**
 * GET /api/automation/screenshots/:taskId
 * Return saved screenshots array for a completed task.
 */
router.get(
  '/screenshots/:taskId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const taskId = req.params.taskId;

      // Check in-memory first
      const task = taskForUser(taskId, req.user!.userId);
      if (task && task.screenshots.length > 0) {
        res.json({ taskId, screenshots: task.screenshots });
        return;
      }

      // Fall back to database
      const screenshots = await getAutomationScreenshots(taskId);
      res.json({ taskId, screenshots });
    } catch (err) {
      next(err);
    }
  }
);

// ── Result endpoint ─────────────────────────────────────────────────

/**
 * GET /api/automation/result/:taskId
 * Return the AI-generated result summary.
 */
router.get(
  '/result/:taskId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const taskId = req.params.taskId;

      // Check in-memory first
      const task = taskForUser(taskId, req.user!.userId);
      if (task && task.result) {
        res.json({ taskId, result: task.result });
        return;
      }

      // Fall back to database
      const result = await getAutomationResult(taskId);
      if (!result) {
        throw new AppError('Result not found for this task', 404);
      }
      res.json({ taskId, result });
    } catch (err) {
      next(err);
    }
  }
);

// ── Stop endpoint ───────────────────────────────────────────────────

/**
 * POST /api/automation/stop/:taskId
 * Stop an active automation task.
 */
router.post(
  '/stop/:taskId',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const taskId = req.params.taskId;
      const task = taskForUser(taskId, req.user!.userId);

      if (!task || task.status === 'completed' || task.status === 'error' || task.status === 'stopped') {
        throw new AppError('Task not found or already finished', 404);
      }

      task.status = 'stopped';
      task.message = 'Stopped by user';
      await closeTaskBrowser(taskId);

      broadcastSSE(taskId, {
        type: 'status',
        taskId,
        message: 'Task stopped by user',
      });

      res.json({ taskId, status: 'stopped' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/automation/task/:taskId (polling fallback)
 * Returns current task status as JSON.
 */
router.get(
  '/task/:taskId',
  (req: Request, res: Response, _next: NextFunction): void => {
    const taskId = req.params.taskId;
    const task = taskForUser(taskId, req.user!.userId);
    if (!task) {
      res.status(404).json({ error: 'Task not found' });
      return;
    }
    res.json({
      taskId,
      status: task.status,
      message: task.message,
      url: task.url,
      screenshots: task.screenshots.slice(-5), // return last 5 screenshots
      result: task.result || null,
    });
  }
);

// ── Internal helpers ────────────────────────────────────────────────

function broadcastSSE(taskId: string, event: {
  type: 'status' | 'screenshot' | 'result';
  taskId: string;
  message?: string;
  step?: number;
  screenshot?: string;
  result?: AgentResult;
}): void {
  const clients = sseClients.get(taskId);
  if (!clients) return;

  let eventName: string;
  let data: Record<string, unknown>;

  switch (event.type) {
    case 'screenshot':
      eventName = 'screenshot';
      data = { taskId: event.taskId, screenshot: event.screenshot };
      break;
    case 'result':
      eventName = 'result';
      data = { taskId: event.taskId, result: event.result };
      break;
    default:
      eventName = 'status';
      data = {
        taskId: event.taskId,
        status: activeTasks.get(taskId)?.status || 'running',
        message: event.message || '',
        step: event.step,
      };
  }

  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    try { client.write(payload); } catch { clients.delete(client); }
  }
}

async function processBulkJobs(
  bulkTaskId: string,
  userId: string,
  jobs: Array<{ id: string; url: string; title: string; company: string }>
): Promise<void> {
  const bulk = activeTasks.get(bulkTaskId);
  if (!bulk) return;

  let completed = 0;
  let failed = 0;

  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    bulk.message = `Bulk apply: ${i + 1}/${jobs.length} — ${job.title} at ${job.company}`;
    broadcastSSE(bulkTaskId, {
      type: 'status',
      taskId: bulkTaskId,
      message: bulk.message,
    });

    const taskId = `bulkitem_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 4)}`;

    try {
      // Load profile for this iteration
      const profileResult = await pool.query('SELECT * FROM user_profiles WHERE user_id = $1', [userId]);
      const userResult = await pool.query('SELECT id, email, name FROM users WHERE id = $1', [userId]);
      const user = userResult.rows[0];
      const prof = profileResult.rows[0] || {};

      const profile = {
        name: user.name || '',
        email: user.email || '',
        phone: prof.phone || '',
        location: prof.location || '',
        nationality: prof.nationality || '',
        summary: prof.summary || '',
        skills: prof.skills || [],
        experience: prof.experience || [],
        education: prof.education || [],
        languages: prof.languages || [],
        linkedinUrl: prof.linkedin_url || '',
        githubUrl: prof.github_url || '',
        portfolioUrl: prof.portfolio_url || '',
      };

      const taskState: TaskState = {
        status: 'running',
        startTime: Date.now(),
        message: `Processing ${job.title}`,
        userId,
        url: job.url,
        jobId: job.id,
        screenshots: [],
      };
      activeTasks.set(taskId, taskState);

      const onStatus: AgentStatusCallback = (event) => {
        if (event.type === 'screenshot' && event.screenshot) {
          taskState.screenshots.push(event.screenshot);
        }
        if (event.type === 'status') {
          taskState.message = event.message || taskState.message;
        }
        if (event.type === 'result') {
          taskState.result = event.result;
          taskState.status = event.result?.status === 'failed' ? 'error' : 'completed';
        }
        broadcastSSE(taskId, event);
      };

      const result = await runBrowserAgent(
        taskId,
        { url: job.url, profile: profile as any, maxSteps: 15, userId },
        onStatus
      );

      await persistAutomationResult(taskId, userId, job.id, result).catch(() => {});
      completed++;
    } catch (err) {
      failed++;
      console.error(`Bulk job ${job.id} failed:`, err);
    } finally {
      await closeTaskBrowser(taskId).catch(() => {});
    }

    // Small delay between jobs
    await new Promise(resolve => setTimeout(resolve, 2000));
  }

  bulk.status = 'completed';
  bulk.message = `Bulk apply complete: ${completed} succeeded, ${failed} failed`;
  bulk.result = {
    status: failed === 0 ? 'success' : 'partial',
    stepsTaken: jobs.length,
    fieldsFilled: [],
    screenshots: [],
    errors: failed > 0 ? [`${failed} jobs failed`] : [],
    summary: `${completed}/${jobs.length} jobs processed successfully.`,
  };
  broadcastSSE(bulkTaskId, { type: 'result', taskId: bulkTaskId, result: bulk.result });
}

// ── Workday credentials (stored encrypted, reused across tenants) ────────────

/**
 * GET /api/automation/workday-credentials
 * Non-secret status for the UI: whether creds are on file + which email.
 */
router.get(
  '/workday-credentials',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      res.json(await getWorkdayCredentialsInfo(req.user!.userId));
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/automation/workday-credentials
 * Body: { email?, password } — save the user's Workday login (email defaults to
 * their account email). The password is AES-256-GCM encrypted at rest; it is
 * never returned by any endpoint.
 */
router.put(
  '/workday-credentials',
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = req.user!.userId;
      const { email, password } = req.body ?? {};
      if (!password || typeof password !== 'string' || password.length < 6) {
        throw new AppError('A Workday password is required (min 6 chars)', 400);
      }
      let addr = typeof email === 'string' && email.includes('@') ? email.trim() : '';
      if (!addr) {
        const { rows } = await pool.query('SELECT email FROM users WHERE id = $1', [userId]);
        addr = rows[0]?.email || '';
      }
      if (!addr) throw new AppError('A Workday email is required', 400);
      await setWorkdayCredentials(userId, addr, password);
      res.json({ saved: true, email: addr });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
