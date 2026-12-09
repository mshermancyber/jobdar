import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { newAutomationPage } from '../collectors/builtin/browser-helper';
import { deepseekChat, DEEPSEEK_MODEL, type ChatMessage } from './deepseek-client';
import { isWorkdayUrl, applyToWorkday } from './workday-apply.js';
import pool from '../db/connection';

// ── Types ────────────────────────────────────────────────────────────

export interface UserProfile {
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  nationality?: string;
  summary?: string;
  skills?: string[];
  experience?: {
    title: string;
    company: string;
    startDate: string;
    endDate: string;
    description: string;
  }[];
  education?: {
    degree: string;
    institution: string;
    gpa?: string;
    graduationYear?: string;
  }[];
  languages?: { language: string; proficiency: string }[];
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
}

export interface AgentConfig {
  url: string;
  profile: UserProfile;
  resumeUrl?: string;
  customInstructions?: string;
  maxSteps?: number;
  userId?: string; // required for the Workday handler's per-tenant account store
}

export type AgentStatusCallback = (event: {
  type: 'status' | 'screenshot' | 'result';
  taskId: string;
  message?: string;
  step?: number;
  screenshot?: string;
  result?: AgentResult;
}) => void;

export interface AgentResult {
  status: 'success' | 'partial' | 'failed';
  stepsTaken: number;
  fieldsFilled: string[];
  screenshots: string[];
  errors: string[];
  summary?: string;
}

// ── System Prompt ────────────────────────────────────────────────────

const AGENT_SYSTEM_PROMPT = `You are a job application form-filling assistant. You will be given:
1. A list of form fields detected on a job application page
2. The user's profile information (name, email, phone, skills, experience, education)
3. Any custom instructions from the user

Your job is to decide what value to fill into each field.
Return ONLY a valid JSON array of field-value mappings. No markdown, no explanation.

Format:
[
  { "selector": "css-selector", "value": "text to fill", "action": "fill" },
  ...
]

Available actions:
- "fill": Fill a text input or textarea with the value
- "select": Select an option from a dropdown. Options may be shown as \`value  /* label */\` — return ONLY the value part (before the /* */), never the label or the comment
- "click": Click a button or element (no value needed)
- "upload": Upload a file (value is the file path provided)

Rules:
- Use the user's real profile data whenever possible
- For required fields you can't determine, use reasonable defaults (e.g., "5 years" for experience, "Bachelor's" for education)
- If a field doesn't apply or can't be filled, omit it
- If you see a "Next", "Continue", or "Submit" button, include a "click" action for it
- Be concise and accurate
- For salary fields, skip them (don't fill)
- For "How did you hear about us" fields, use "Company website" or skip
- For diversity/EEO questions, skip them
- For file upload fields, use "upload" action with the provided file path
- For date fields, use YYYY-MM-DD format
- Include a "click" for the submit button only when ALL required fields are filled`;

// ── Summarization Prompt ─────────────────────────────────────────────

const SUMMARIZE_PROMPT = `You are an automation result summarizer. Given the raw steps and errors from an AI-driven job application automation task, produce a concise, user-friendly summary.

Return ONLY a valid JSON object, no markdown fences, no explanation:
{
  "summary": "2-3 sentence summary of what happened",
  "outcome": "success" | "partial" | "failed",
  "issues": ["issue 1", "issue 2"],
  "nextSteps": ["recommendation 1", "recommendation 2"]
}`;

// ── Field Detection (JavaScript string for browser context) ───────────

/**
 * JavaScript code that runs in the browser to detect form fields.
 * This is a string to avoid TypeScript DOM type checking issues.
 */
const DETECT_FIELDS_JS = `
(() => {
  const fields = [];

  function buildSelector(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.getAttribute('id');
    const name = el.getAttribute('name');
    if (id) return '#' + CSS.escape(id);
    if (name) return tag + '[name="' + CSS.escape(name) + '"]';
    // Build a path-based selector
    const parts = [];
    let current = el;
    while (current && current !== document.body) {
      const t = current.tagName.toLowerCase();
      if (current.id) {
        parts.unshift('#' + CSS.escape(current.id));
        break;
      }
      let nth = 1;
      let sibling = current.previousElementSibling;
      while (sibling) {
        if (sibling.tagName === current.tagName) nth++;
        sibling = sibling.previousElementSibling;
      }
      parts.unshift(t + ':nth-of-type(' + nth + ')');
      current = current.parentElement;
    }
    return parts.join(' > ');
  }

  function getLabel(el) {
    const id = el.getAttribute('id');
    if (id) {
      const label = document.querySelector('label[for="' + CSS.escape(id) + '"]');
      if (label) return (label.textContent || '').trim();
    }
    const parentLabel = el.closest('label');
    if (parentLabel) return (parentLabel.textContent || '').replace(/\\s+/g, ' ').trim();
    let prev = el.previousElementSibling;
    while (prev) {
      if (prev.tagName === 'LABEL') return (prev.textContent || '').trim();
      prev = prev.previousElementSibling;
    }
    return '';
  }

  const inputs = document.querySelectorAll('input:not([type="hidden"]), textarea, select, button[type="submit"], button:not([type])');
  for (const el of inputs) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') {
      const text = (el.textContent || '').toLowerCase().trim();
      if (text.includes('submit') || text.includes('apply') || text.includes('next') || text.includes('continue') || text.includes('save')) {
        fields.push({
          tagName: tag,
          type: 'submit',
          name: '',
          id: el.getAttribute('id') || '',
          placeholder: '',
          label: (el.textContent || '').trim(),
          options: [],
          required: false,
          selector: buildSelector(el),
        });
      }
      continue;
    }

    const type = el.type || tag;
    if (['hidden', 'submit', 'button', 'reset', 'image'].indexOf(type) !== -1) continue;

    const options = [];
    if (tag === 'select') {
      for (const opt of (el.options || [])) {
        if (!opt.value) continue;
        const label = (opt.textContent || '').trim();
        // Show the AI both value and label — many ATS selects use opaque
        // values ("12345") with the meaning only in the label ("5+ years").
        options.push(label && label !== opt.value ? opt.value + '  /* ' + label + ' */' : opt.value);
      }
    }

    fields.push({
      tagName: tag,
      type: type,
      name: el.name || '',
      id: el.id || '',
      placeholder: el.placeholder || '',
      label: getLabel(el),
      options,
      required: el.required || el.getAttribute('aria-required') === 'true',
      selector: buildSelector(el),
    });
  }
  return fields;
})()`;

/**
 * JavaScript code to detect success indicators on a page.
 */
const DETECT_SUCCESS_JS = `
(() => {
  const body = document.body.innerText.toLowerCase();
  return body.includes('thank you') ||
    body.includes('application submitted') ||
    body.includes('we received your application') ||
    body.includes('application received');
})()`;

/**
 * JavaScript code to click a Next/Continue button.
 */
const CLICK_NEXT_JS = `
(() => {
  // Buttons first, links only as fallback — and require a whole-word match
  // so footer links like "What's next at Acme" don't get clicked.
  const wordMatch = (s) => /\\b(next|continue)\\b/.test(s) && s.length < 40;
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  for (const sel of ['button, input[type="submit"]', 'a']) {
    for (const btn of document.querySelectorAll(sel)) {
      const text = (btn.textContent || '').toLowerCase().trim();
      const val = (btn.value || '').toLowerCase().trim();
      if ((wordMatch(text) || wordMatch(val)) && isVisible(btn)) {
        btn.click();
        return true;
      }
    }
  }
  return false;
})()`;

// ── Helpers ──────────────────────────────────────────────────────────

async function downloadFile(url: string): Promise<string> {
  // Resume URLs come from our own resumes table (or the localhost fallback in
  // automation.ts) — but guard against fetching arbitrary internal services.
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Refusing to download resume from non-HTTP URL: ${parsed.protocol}`);
  }
  const host = parsed.hostname;
  const isPrivate = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.)/.test(host);
  const isSelf = host === 'localhost' || host === '127.0.0.1';
  if (isPrivate && !isSelf) {
    throw new Error(`Refusing to download resume from private address: ${host}`);
  }

  const tmpDir = os.tmpdir();
  const ext = url.toLowerCase().endsWith('.pdf') ? '.pdf'
    : url.toLowerCase().endsWith('.docx') ? '.docx'
    : url.toLowerCase().endsWith('.doc') ? '.doc'
    : '.pdf';

  const fileId = crypto.randomUUID();
  const localPath = path.join(tmpDir, `resume_${fileId}${ext}`);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download file: HTTP ${response.status}`);
  }

  const arrBuf = await response.arrayBuffer();
  const buffer = Buffer.from(arrBuf as unknown as ArrayBuffer);
  if (buffer.byteLength === 0) {
    throw new Error('Downloaded file is empty');
  }

  fs.writeFileSync(localPath, buffer as unknown as Uint8Array);
  return localPath;
}

interface FieldInfo {
  tagName: string;
  type: string;
  name: string;
  id: string;
  placeholder: string;
  label: string;
  options?: string[];
  required: boolean;
  selector: string;
}

async function detectFormFields(page: any): Promise<FieldInfo[]> {
  const result = await page.evaluate(DETECT_FIELDS_JS);
  return result as FieldInfo[];
}

function extractJson(raw: string): string {
  let cleaned = raw.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  return cleaned;
}

// ── Main Agent Function ──────────────────────────────────────────────

export async function runBrowserAgent(
  taskId: string,
  config: AgentConfig,
  onStatus: AgentStatusCallback
): Promise<AgentResult> {
  const {
    url,
    profile,
    resumeUrl,
    customInstructions,
    maxSteps = 20,
  } = config;

  const screenshots: string[] = [];
  const errors: string[] = [];
  const filledFields: string[] = [];
  let localResumePath: string | null = null;
  let submissionDetected = false;
  let stepsTaken = 0;
  const maxStepsClamped = Math.min(Math.max(maxSteps, 5), 50);

  const emit = (type: 'status' | 'screenshot' | 'result', data: any) => {
    onStatus({ type, taskId, ...data });
  };

  try {
    // Step 1: Download resume if provided
    if (resumeUrl) {
      emit('status', { message: 'Downloading resume...', step: 0 });
      try {
        localResumePath = await downloadFile(resumeUrl);
        emit('status', { message: `Resume downloaded to ${path.basename(localResumePath)}`, step: 0 });
      } catch (err) {
        const msg = `Failed to download resume: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        emit('status', { message: msg, step: 0 });
      }
    }

    // Workday branch: the generic DOM+LLM loop can't get past Workday's
    // Sign-In/Create-Account wall, so route those to the specialized handler
    // (per-tenant account + persisted session + Workday selector map).
    if (isWorkdayUrl(url)) {
      emit('status', { message: 'Workday posting detected — using the Workday handler.', step: 1 });
      const wd = await applyToWorkday({
        taskId,
        url,
        userId: config.userId || '',
        profile: profile as any,
        resumePath: localResumePath,
        emit: (type, data) => {
          if (type === 'screenshot' && typeof data.screenshot === 'string') screenshots.push(data.screenshot);
          emit(type, data);
        },
      });
      const status: AgentResult['status'] =
        wd.status === 'submitted' ? 'success'
        : wd.status === 'failed' ? 'failed'
        : 'partial'; // ready_for_review | pending_verification | disabled
      const result: AgentResult = {
        status,
        stepsTaken: wd.pagesTraversed || 1,
        fieldsFilled: wd.fieldsFilled,
        screenshots,
        errors: wd.errors,
        summary: wd.summary,
      };
      emit('result', { result, message: wd.summary });
      return result;
    }

    // Step 2: Launch browser and navigate
    emit('status', { message: 'Launching browser...', step: 1 });
    stepsTaken = 1;

    const page = await newAutomationPage(taskId);
    try {
      await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
      emit('status', { message: `Navigated to ${url}`, step: 1 });

      // Take initial screenshot
      const initialScreenshot = await page.screenshot({ type: 'png', fullPage: false });
      const initialB64 = initialScreenshot.toString('base64');
      screenshots.push(initialB64);
      emit('screenshot', { screenshot: initialB64, step: 1, message: 'Page loaded' });

      // Step 3: Build the user profile text for the AI
      const profileText = buildProfileText(profile, localResumePath);

      // Step 4: Multi-step form filling loop
      let currentStep = 2;
      const visitedUrls = new Set<string>([page.url()]);
      let consecutiveNoFields = 0;

      while (currentStep <= maxStepsClamped) {
        emit('status', { message: `Step ${currentStep}: Scanning for form fields...`, step: currentStep });

        // Wait a bit for dynamic content
        await page.waitForTimeout(1500);

        // Try to detect fields
        let fields: FieldInfo[] = [];
        try {
          fields = await detectFormFields(page);
        } catch (err) {
          errors.push(`Field detection error: ${err instanceof Error ? err.message : String(err)}`);
        }

        if (fields.length === 0) {
          consecutiveNoFields++;
          emit('status', {
            message: `Step ${currentStep}: No form fields detected on this page.`,
            step: currentStep,
          });

          if (consecutiveNoFields >= 3) {
            emit('status', {
              message: 'No form fields detected after multiple attempts. Ending automation.',
              step: currentStep,
            });
            break;
          }

          // Try clicking common "next" buttons
          try {
            const nextClicked = await page.evaluate(CLICK_NEXT_JS);
            if (nextClicked) {
              emit('status', { message: `Step ${currentStep}: Clicked Next/Continue`, step: currentStep });
              await page.waitForTimeout(2000);
            }
          } catch { /* ignore */ }

          stepsTaken = currentStep;
          currentStep++;
          continue;
        }

        consecutiveNoFields = 0;
        const fieldDescriptions = fields.map((f, i) => {
          const opts = (f.options && f.options.length) ? ` options=${JSON.stringify(f.options)}` : '';
          return `[${i}] <${f.tagName}> type="${f.type}" label="${f.label}" placeholder="${f.placeholder}" name="${f.name}" required=${f.required} selector="${f.selector}"${opts}`;
        }).join('\n');

        emit('status', {
          message: `Step ${currentStep}: Found ${fields.length} fields. Asking AI what to fill...`,
          step: currentStep,
        });

        // Ask DeepSeek what to fill
        const userMessage = `Job application URL: ${page.url()}

User Profile:
${profileText}

Custom Instructions: ${customInstructions || 'None'}

Resume file path (if upload needed): ${localResumePath || 'No resume available'}

Form fields detected:
${fieldDescriptions}

Decide what to fill for each field. Return ONLY a JSON array.`;

        const messages: ChatMessage[] = [
          { role: 'system', content: AGENT_SYSTEM_PROMPT },
          { role: 'user', content: userMessage },
        ];

        let aiResponse: string;
        try {
          aiResponse = await deepseekChat(messages, DEEPSEEK_MODEL, 4096);
        } catch (err) {
          const msg = `AI call failed at step ${currentStep}: ${err instanceof Error ? err.message : String(err)}`;
          errors.push(msg);
          emit('status', { message: msg, step: currentStep });
          break;
        }

        // Parse AI actions
        let actions: Array<{ selector: string; value?: string; action: string }> = [];
        try {
          const jsonText = extractJson(aiResponse);
          const parsed = JSON.parse(jsonText);
          if (Array.isArray(parsed)) {
            actions = parsed;
          } else {
            throw new Error('AI response is not an array');
          }
        } catch (err) {
          errors.push(`Failed to parse AI response at step ${currentStep}: ${err instanceof Error ? err.message : String(err)}`);
          // Try to salvage: look for submit/next buttons
          const submitFields = fields.filter(f => f.type === 'submit');
          if (submitFields.length > 0) {
            actions = submitFields.map(f => ({ selector: f.selector, action: 'click' }));
          }
        }

        // Execute actions
        let actionsExecuted = 0;
        for (const action of actions) {
          if (!action.action || !action.selector) continue;

          try {
            switch (action.action) {
              case 'fill': {
                const value = action.value || '';
                await page.fill(action.selector, value);
                filledFields.push(action.selector);
                actionsExecuted++;
                break;
              }
              case 'select': {
                // Strip the /* label */ annotation if the AI echoed it back
                const value = (action.value || '').replace(/\s*\/\*.*?\*\/\s*$/, '').trim();
                await page.selectOption(action.selector, value);
                filledFields.push(action.selector);
                actionsExecuted++;
                break;
              }
              case 'click': {
                await page.click(action.selector);
                actionsExecuted++;
                await page.waitForTimeout(2000);
                break;
              }
              case 'upload': {
                if (localResumePath) {
                  await page.setInputFiles(action.selector, localResumePath);
                  filledFields.push(action.selector);
                  actionsExecuted++;
                }
                break;
              }
            }
          } catch (err) {
            errors.push(`Action "${action.action}" on "${action.selector}" failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        emit('status', {
          message: `Step ${currentStep}: Executed ${actionsExecuted}/${actions.length} actions. ${filledFields.length} fields filled total.`,
          step: currentStep,
        });

        // Take screenshot after actions
        try {
          const stepScreenshot = await page.screenshot({ type: 'png', fullPage: false });
          const stepB64 = stepScreenshot.toString('base64');
          screenshots.push(stepB64);
          emit('screenshot', { screenshot: stepB64, step: currentStep, message: `After step ${currentStep}` });
        } catch (err) {
          errors.push(`Screenshot failed at step ${currentStep}: ${err instanceof Error ? err.message : String(err)}`);
        }

        stepsTaken = currentStep;

        // Check if URL changed
        const currentUrl = page.url();
        if (currentUrl !== url && !visitedUrls.has(currentUrl)) {
          visitedUrls.add(currentUrl);
          emit('status', { message: `Navigated to new page: ${currentUrl}`, step: currentStep });
        }

        // Check for success indicators
        let successDetected = false;
        try {
          successDetected = await page.evaluate(DETECT_SUCCESS_JS);
        } catch { /* ignore */ }

        if (successDetected) {
          submissionDetected = true;
          emit('status', { message: 'Application submission detected!', step: currentStep });

          const finalScreenshot = await page.screenshot({ type: 'png', fullPage: false });
          const finalB64 = finalScreenshot.toString('base64');
          screenshots.push(finalB64);
          emit('screenshot', { screenshot: finalB64, step: currentStep, message: 'Submission confirmation' });

          break;
        }

        currentStep++;
      }

      await page.close();
    } finally {
      // Don't close browser here — route handler manages lifecycle
    }

    // Step 5: Summarize results
    let summary: string | undefined;
    try {
      emit('status', { message: 'Generating summary...', step: stepsTaken + 1 });
      summary = await generateSummary(filledFields, errors, stepsTaken, url);
    } catch (err) {
      errors.push(`Summary generation failed: ${err instanceof Error ? err.message : String(err)}`);
    }

    // success = confirmed submission; partial = we at least filled something;
    // failed = nothing accomplished. A run with zero fields filled and zero
    // errors is NOT a success — it means we never found a form.
    const resultStatus: AgentResult['status'] = submissionDetected
      ? 'success'
      : filledFields.length > 0
        ? 'partial'
        : 'failed';

    const result: AgentResult = {
      status: resultStatus,
      stepsTaken,
      fieldsFilled: filledFields,
      screenshots,
      errors,
      summary,
    };

    emit('result', { result, message: 'Automation complete' });

    return result;
  } catch (err) {
    const msg = `Agent fatal error: ${err instanceof Error ? err.message : String(err)}`;
    errors.push(msg);

    const result: AgentResult = {
      status: 'failed',
      stepsTaken,
      fieldsFilled: filledFields,
      screenshots,
      errors,
    };

    emit('result', { result, message: 'Automation failed' });

    return result;
  } finally {
    if (localResumePath) {
      try { fs.unlinkSync(localResumePath); } catch { /* best effort */ }
    }
  }
}

// ── Internal Helpers ─────────────────────────────────────────────────

function buildProfileText(profile: UserProfile, resumePath: string | null): string {
  const parts: string[] = [];

  if (profile.name) parts.push(`Name: ${profile.name}`);
  if (profile.email) parts.push(`Email: ${profile.email}`);
  if (profile.phone) parts.push(`Phone: ${profile.phone}`);
  if (profile.location) parts.push(`Location: ${profile.location}`);
  if (profile.nationality) parts.push(`Nationality: ${profile.nationality}`);
  if (profile.summary) parts.push(`Summary: ${profile.summary}`);

  if (profile.skills && profile.skills.length > 0) {
    parts.push(`Skills: ${profile.skills.join(', ')}`);
  }

  if (profile.experience && profile.experience.length > 0) {
    const exp = profile.experience.map(e =>
      `${e.title} at ${e.company} (${e.startDate} - ${e.endDate || 'Present'}): ${e.description || ''}`
    ).join('\n  ');
    parts.push(`Experience:\n  ${exp}`);
  }

  if (profile.education && profile.education.length > 0) {
    const edu = profile.education.map(e =>
      `${e.degree} from ${e.institution}${e.graduationYear ? ` (${e.graduationYear})` : ''}${e.gpa ? ` GPA: ${e.gpa}` : ''}`
    ).join('\n  ');
    parts.push(`Education:\n  ${edu}`);
  }

  if (profile.languages && profile.languages.length > 0) {
    const langs = profile.languages.map(l => `${l.language} (${l.proficiency})`).join(', ');
    parts.push(`Languages: ${langs}`);
  }

  if (profile.linkedinUrl) parts.push(`LinkedIn: ${profile.linkedinUrl}`);
  if (profile.githubUrl) parts.push(`GitHub: ${profile.githubUrl}`);
  if (profile.portfolioUrl) parts.push(`Portfolio: ${profile.portfolioUrl}`);

  if (resumePath) {
    parts.push(`Resume file uploaded at: ${resumePath}`);
  }

  return parts.join('\n');
}

async function generateSummary(
  fieldsFilled: string[],
  errors: string[],
  stepsTaken: number,
  url: string
): Promise<string> {
  const userMessage = `Raw automation results:
- URL: ${url}
- Steps taken: ${stepsTaken}
- Fields filled: ${fieldsFilled.length} (${fieldsFilled.join(', ') || 'none'})
- Errors: ${errors.length > 0 ? errors.join('; ') : 'none'}

Produce a user-friendly summary. Return ONLY a JSON object.`;

  const messages: ChatMessage[] = [
    { role: 'system', content: SUMMARIZE_PROMPT },
    { role: 'user', content: userMessage },
  ];

  const response = await deepseekChat(messages, DEEPSEEK_MODEL, 1024);
  const jsonText = extractJson(response);
  const parsed = JSON.parse(jsonText);

  return parsed.summary || `Automation completed: ${fieldsFilled.length} fields filled in ${stepsTaken} steps.`;
}

// ── Database Persistence ─────────────────────────────────────────────

export async function persistAutomationResult(
  taskId: string,
  userId: string,
  jobId: string | undefined,
  result: AgentResult
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO automation_results (user_id, job_id, task_id, status, steps_taken, fields_filled, screenshots, summary, errors)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        userId,
        jobId || null,
        taskId,
        result.status,
        result.stepsTaken,
        JSON.stringify(result.fieldsFilled),
        JSON.stringify(result.screenshots.slice(0, 20)),
        result.summary || null,
        JSON.stringify(result.errors),
      ]
    );
  } catch (err) {
    console.error(`Failed to persist automation result for task ${taskId}:`, err);
  }
}

export async function getAutomationResult(taskId: string): Promise<AgentResult | null> {
  try {
    const res = await pool.query(
      'SELECT * FROM automation_results WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1',
      [taskId]
    );
    if (res.rows.length === 0) return null;

    const row = res.rows[0];
    return {
      status: row.status as AgentResult['status'],
      stepsTaken: row.steps_taken,
      fieldsFilled: row.fields_filled || [],
      screenshots: row.screenshots || [],
      errors: row.errors || [],
      summary: row.summary || undefined,
    };
  } catch (err) {
    console.error(`Failed to retrieve automation result for task ${taskId}:`, err);
    return null;
  }
}

export async function getAutomationScreenshots(taskId: string): Promise<string[]> {
  try {
    const res = await pool.query(
      'SELECT screenshots FROM automation_results WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1',
      [taskId]
    );
    if (res.rows.length === 0) return [];
    return res.rows[0].screenshots || [];
  } catch (err) {
    console.error(`Failed to retrieve screenshots for task ${taskId}:`, err);
    return [];
  }
}
