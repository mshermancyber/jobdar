import crypto from 'node:crypto';
import type { Page } from 'playwright';
import pool from '../db/connection.js';
import { newAutomationPage, getTaskStorageState } from '../collectors/builtin/browser-helper.js';

/**
 * Workday-specialized auto-apply handler.
 *
 * Workday gates applications behind Sign-In / Create-Account. Rather than
 * fabricate throwaway accounts, this uses the USER'S OWN Workday login: they
 * enter their real email + a password once in the UI, and the handler
 * create-or-signs-in with those creds per tenant, persists the session, and
 * fills the form. The human stays in the loop for the two things that can't be
 * automated: CAPTCHA (solved live in the viewer) and email verification (link
 * lands in the user's real inbox). Final submit is gated by WORKDAY_AUTO_SUBMIT.
 *
 * Enabling is implicit: the handler only attempts auth once the user has saved
 * Workday credentials — that action is the opt-in. With no creds it is
 * detection-only and touches nothing.
 */

const AUTO_SUBMIT = () => process.env.WORKDAY_AUTO_SUBMIT === 'true';

// ── Workday selector map (tenant-stable data-automation-id / data-uxi ids) ───
const WD = {
  cookieAccept:
    "[data-automation-id='legalNoticeAcceptButton'], #onetrust-accept-btn-handler",
  applyButton:
    "a[data-uxi-element-id='Apply_adventureButton'], [data-automation-id='adventureButton']",
  applyManually: "[data-automation-id='applyManually']",
  autofillWithResume: "[data-automation-id='autofillWithResume']",
  alreadyApplied: "[data-automation-id='alreadyApplied']",
  // auth (create-account form is often the default view; sign-in via a toggle)
  signInLink: "[data-automation-id='utilityButtonSignIn'], [data-automation-id='signInLink']",
  createAccountLink: "[data-automation-id='createAccountLink']",
  email: "input[data-automation-id='email']",
  password: "input[data-automation-id='password']",
  verifyPassword: "input[data-automation-id='verifyPassword']",
  createAccountCheckbox: "input[data-automation-id='createAccountCheckbox']",
  createAccountSubmit:
    "button[data-automation-id='createAccountSubmitButton'], div[role='button'][aria-label='Create Account']",
  signInSubmit:
    "button[data-automation-id='signInSubmitButton'], div[role='button'][aria-label='Sign In']",
  errorMessage: "[data-automation-id='errorMessage']",
  // application form
  firstName: "input[data-automation-id='legalNameSection_firstName']",
  lastName: "input[data-automation-id='legalNameSection_lastName']",
  phoneNumber: "input[data-automation-id='phone-number']",
  addressLine1: "input[data-automation-id='addressSection_addressLine1']",
  city: "input[data-automation-id='addressSection_city']",
  postalCode: "input[data-automation-id='addressSection_postalCode']",
  fileUpload: "input[data-automation-id='file-upload-input-ref']",
  formContainer:
    "[data-automation-id='contactInformationPage'], [data-automation-id='myInformationPage'], [data-automation-id='pageHeader']",
  next: "button[data-automation-id='bottom-navigation-next-button']",
  submitButton:
    "button[data-automation-id='bottom-navigation-next-button'][aria-label*='Submit' i]",
} as const;

// ── Types + hooks ────────────────────────────────────────────────────────────
export type WorkdayEmit = (type: 'status' | 'screenshot' | 'result', data: Record<string, unknown>) => void;

export interface WorkdayProfile {
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  [k: string]: unknown;
}

export interface WorkdayApplyResult {
  status: 'submitted' | 'ready_for_review' | 'pending_verification' | 'manual_required' | 'needs_credentials' | 'failed';
  tenant: string;
  fieldsFilled: string[];
  pagesTraversed: number;
  summary: string;
  errors: string[];
}

// ── credential crypto ────────────────────────────────────────────────────────
function credKey(): Uint8Array {
  const secret = process.env.WORKDAY_CRED_KEY || process.env.JWT_SECRET || '';
  return new Uint8Array(crypto.scryptSync(secret, 'workday-cred-salt', 32));
}
function encrypt(plain: string): string {
  const iv = new Uint8Array(crypto.randomBytes(12));
  const cipher = crypto.createCipheriv('aes-256-gcm', credKey(), iv);
  const enc = cipher.update(plain, 'utf8', 'hex') + cipher.final('hex');
  return `${Buffer.from(iv).toString('hex')}:${cipher.getAuthTag().toString('hex')}:${enc}`;
}
function decrypt(blob: string): string {
  const [ivHex, tagHex, dataHex] = blob.split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', credKey(), new Uint8Array(Buffer.from(ivHex, 'hex')));
  decipher.setAuthTag(new Uint8Array(Buffer.from(tagHex, 'hex')));
  return decipher.update(dataHex, 'hex', 'utf8') + decipher.final('utf8');
}

// ── user-supplied Workday credentials (set via the UI) ───────────────────────
export interface WorkdayCredentials { email: string; password: string; }

export async function setWorkdayCredentials(userId: string, email: string, password: string): Promise<void> {
  await pool.query(
    `INSERT INTO workday_credentials (user_id, email, password_enc)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET email = $2, password_enc = $3, updated_at = now()`,
    [userId, email, encrypt(password)],
  );
}

/** Non-secret status for the UI: whether creds are set and the email on file. */
export async function getWorkdayCredentialsInfo(userId: string): Promise<{ hasCredentials: boolean; email: string | null }> {
  const { rows } = await pool.query(`SELECT email FROM workday_credentials WHERE user_id = $1`, [userId]);
  return rows.length ? { hasCredentials: true, email: rows[0].email } : { hasCredentials: false, email: null };
}

async function loadCredentials(userId: string): Promise<WorkdayCredentials | null> {
  const { rows } = await pool.query(`SELECT email, password_enc FROM workday_credentials WHERE user_id = $1`, [userId]);
  if (!rows.length) return null;
  return { email: rows[0].email, password: decrypt(rows[0].password_enc) };
}

// ── URL helpers ──────────────────────────────────────────────────────────────
export function isWorkdayUrl(url: string): boolean {
  try { return /(^|\.)myworkdayjobs\.com$/i.test(new URL(url).host); } catch { return false; }
}
export function workdayTenant(url: string): string {
  try { return new URL(url).host.split('.')[0].toLowerCase(); } catch { return 'unknown'; }
}

// ── per-tenant session/status (workday_accounts) ─────────────────────────────
interface TenantState { storageState: unknown | null; verified: boolean; status: string; known: boolean; }

async function loadTenantState(userId: string, tenant: string, email: string): Promise<TenantState> {
  const { rows } = await pool.query(
    `SELECT storage_state, verified, status FROM workday_accounts WHERE user_id = $1 AND tenant = $2`,
    [userId, tenant],
  );
  if (!rows.length) return { storageState: null, verified: false, status: 'new', known: false };
  return { storageState: rows[0].storage_state ?? null, verified: rows[0].verified, status: rows[0].status, known: true };
}

async function upsertTenant(userId: string, tenant: string, email: string, patch: { status?: string; verified?: boolean; lastError?: string | null; login?: boolean }): Promise<void> {
  await pool.query(
    `INSERT INTO workday_accounts (user_id, tenant, email, password_enc, verified, status, last_error, last_login)
     VALUES ($1,$2,$3,NULL,$4,$5,$6, CASE WHEN $7 THEN now() ELSE NULL END)
     ON CONFLICT (user_id, tenant) DO UPDATE SET
       verified   = COALESCE($4, workday_accounts.verified),
       status     = COALESCE($5, workday_accounts.status),
       last_error = $6,
       last_login = CASE WHEN $7 THEN now() ELSE workday_accounts.last_login END,
       updated_at = now()`,
    [userId, tenant, email, patch.verified ?? null, patch.status ?? null, patch.lastError ?? null, patch.login ?? false],
  );
}

async function saveSession(taskId: string, userId: string, tenant: string): Promise<void> {
  const state = await getTaskStorageState(taskId);
  if (!state) return;
  await pool.query(
    `UPDATE workday_accounts SET storage_state = $1, updated_at = now() WHERE user_id = $2 AND tenant = $3`,
    [JSON.stringify(state), userId, tenant],
  );
}

// ── DOM helpers ──────────────────────────────────────────────────────────────
async function visible(page: Page, selector: string, timeout = 1500): Promise<boolean> {
  try { await page.waitForSelector(selector, { timeout, state: 'visible' }); return true; } catch { return false; }
}
async function clickIf(page: Page, selector: string, timeout = 1500): Promise<boolean> {
  if (await visible(page, selector, timeout)) { try { await page.click(selector, { timeout: 3000 }); return true; } catch { /* */ } }
  return false;
}
async function fillIf(page: Page, selector: string, value: string | undefined): Promise<boolean> {
  if (!value) return false;
  if (await visible(page, selector, 1200)) { try { await page.fill(selector, value); return true; } catch { /* */ } }
  return false;
}

/** reCAPTCHA / hCaptcha / Turnstile present and needing a human? */
async function captchaPresent(page: Page): Promise<boolean> {
  const inFrame = page.frames().some((f: { url: () => string }) => /recaptcha\/api2\/(bframe|anchor)|hcaptcha\.com|challenges\.cloudflare/i.test(f.url()));
  if (inFrame) return true;
  const count = await page.locator("iframe[src*='recaptcha'], .g-recaptcha, iframe[src*='hcaptcha'], iframe[title*='captcha' i]").count().catch(() => 0);
  return count > 0;
}

/**
 * Enter Workday's apply flow. The auth wall only appears after Apply →
 * "Apply Manually" (a slow client-side nav), so drive that then wait for
 * whichever page lands (auth wall / form / create-account link).
 */
async function enterApplyFlow(page: Page): Promise<void> {
  await clickIf(page, WD.applyButton, 4000);
  await page.waitForTimeout(2500);
  await clickIf(page, WD.applyManually, 4000);
  await Promise.race([
    page.waitForSelector(WD.email, { timeout: 9000 }).catch(() => null),
    page.waitForSelector(WD.formContainer, { timeout: 9000 }).catch(() => null),
    page.waitForSelector(WD.createAccountLink, { timeout: 9000 }).catch(() => null),
  ]);
  await page.waitForTimeout(1000);
}

// ── auth: create-or-signin with the user's own creds ─────────────────────────
async function ensureAuthenticated(
  page: Page, userId: string, tenant: string, creds: WorkdayCredentials, state: TenantState, emit: WorkdayEmit,
): Promise<'authenticated' | 'pending_verification' | 'manual_required' | 'failed'> {
  // Past the wall already (reused session / open tenant)?
  const atWall = (await visible(page, WD.email, 3000)) || (await visible(page, WD.createAccountLink, 1500));
  if (!atWall) return 'authenticated';

  if (await captchaPresent(page)) return 'manual_required';

  const verifyVisible = await visible(page, WD.verifyPassword, 1200);
  const looksKnown = state.known && state.status === 'active';

  if (looksKnown && !verifyVisible) {
    // Known tenant, sign-in view → sign in.
    emit('status', { message: `Signing in to ${tenant} Workday as ${creds.email}...` });
    await fillIf(page, WD.email, creds.email);
    await fillIf(page, WD.password, creds.password);
    await clickIf(page, WD.signInSubmit, 3000);
    await page.waitForTimeout(2500);
  } else {
    // New tenant (or create-account view shown) → create the account with the
    // user's own creds. If a sign-in view is showing but we need to create,
    // the createAccountLink toggle (if present) switches to it.
    if (!verifyVisible) await clickIf(page, WD.createAccountLink, 1500);
    emit('status', { message: `Creating a ${tenant} Workday account with your email (${creds.email})...` });
    await fillIf(page, WD.email, creds.email);
    await fillIf(page, WD.password, creds.password);
    await fillIf(page, WD.verifyPassword, creds.password);
    await clickIf(page, WD.createAccountCheckbox, 1000);
    if (await captchaPresent(page)) return 'manual_required';
    await clickIf(page, WD.createAccountSubmit, 3000);
    await page.waitForTimeout(2500);

    const body = (await page.evaluate(() => document.body.innerText || '')).toLowerCase();
    if (/already (in use|exists)|sign in to this account/.test(body)) {
      await fillIf(page, WD.email, creds.email);
      await fillIf(page, WD.password, creds.password);
      await clickIf(page, WD.signInSubmit, 3000);
      await page.waitForTimeout(2500);
    }
  }

  if (await captchaPresent(page)) return 'manual_required';
  if (await visible(page, WD.errorMessage, 1200)) {
    await upsertTenant(userId, tenant, creds.email, { status: 'failed', lastError: 'auth error on Workday' });
    return 'failed';
  }

  // Email verification (link goes to the user's real inbox → they click it).
  const body2 = (await page.evaluate(() => document.body.innerText || '')).toLowerCase();
  if (/verify (your )?email|check your (inbox|email)|confirmation (link|email)/.test(body2)
      && !(await visible(page, WD.formContainer, 1500))) {
    await upsertTenant(userId, tenant, creds.email, { status: 'pending_verification', lastError: 'email verification required' });
    emit('status', { message: `Account ready on ${tenant} but Workday needs email verification. Check ${creds.email}, click the link, then re-run — the saved session will be reused.` });
    return 'pending_verification';
  }

  await upsertTenant(userId, tenant, creds.email, { status: 'active', verified: true, login: true });
  return 'authenticated';
}

// ── fill the multi-step form via the selector map ────────────────────────────
async function fillApplication(
  page: Page, profile: WorkdayProfile, resumePath: string | null, emit: WorkdayEmit, autoSubmit: boolean,
): Promise<{ fieldsFilled: string[]; pagesTraversed: number; submitted: boolean }> {
  const filled: string[] = [];
  let pages = 0;
  let submitted = false;

  await clickIf(page, WD.applyManually, 1500); // safety no-op if already in the form

  if (resumePath && (await visible(page, WD.fileUpload, 2000))) {
    try { await page.setInputFiles(WD.fileUpload, resumePath); filled.push('resume'); } catch { /* */ }
  }

  const [firstName, ...rest] = (profile.name || '').trim().split(/\s+/);
  const lastName = rest.join(' ');

  for (let i = 0; i < 10; i++) {
    pages = i + 1;
    if (await fillIf(page, WD.firstName, firstName)) filled.push('firstName');
    if (await fillIf(page, WD.lastName, lastName)) filled.push('lastName');
    if (await fillIf(page, WD.phoneNumber, profile.phone as string)) filled.push('phone');
    if (await fillIf(page, WD.addressLine1, (profile.location as string) || '')) filled.push('address');

    emit('status', { message: `Workday form page ${pages}: ${filled.length} fields filled`, step: pages });
    try { emit('screenshot', { screenshot: (await page.screenshot({ type: 'png' })).toString('base64'), step: pages }); } catch { /* */ }

    if (await visible(page, WD.submitButton, 1200)) {
      if (autoSubmit) { await clickIf(page, WD.submitButton, 4000); await page.waitForTimeout(2500); submitted = true; }
      break;
    }
    if (!(await clickIf(page, WD.next, 2500))) break;
    await page.waitForTimeout(1800);
  }
  return { fieldsFilled: filled, pagesTraversed: pages, submitted };
}

// ── orchestrator ─────────────────────────────────────────────────────────────
export async function applyToWorkday(opts: {
  taskId: string; url: string; userId: string; profile: WorkdayProfile; resumePath: string | null; emit: WorkdayEmit;
}): Promise<WorkdayApplyResult> {
  const { taskId, url, userId, profile, resumePath, emit } = opts;
  const tenant = workdayTenant(url);
  const errors: string[] = [];
  const base = { tenant, fieldsFilled: [] as string[], pagesTraversed: 0, errors };

  const creds = userId ? await loadCredentials(userId) : null;
  const state = creds ? await loadTenantState(userId, tenant, creds.email) : { storageState: null, verified: false, status: 'new', known: false };

  const page = await newAutomationPage(taskId, { storageState: state.storageState ? (state.storageState as any) : undefined });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  await clickIf(page, WD.cookieAccept, 2500);

  if (await visible(page, WD.alreadyApplied, 1500)) {
    return { ...base, status: 'submitted', summary: `Already applied to this ${tenant} Workday req.` };
  }

  await enterApplyFlow(page);
  const gated = (await visible(page, WD.createAccountLink, 2000)) || (await visible(page, WD.email, 1500));

  // No credentials → detection-only; prompt the user to add their Workday login.
  if (!creds) {
    const summary = gated
      ? `Workday sign-in wall for tenant "${tenant}". Add your Workday email + password in the Workday login settings to let auto-apply sign in and fill the form (you'll solve any CAPTCHA/verification in the live view).`
      : `Reached the Workday application for "${tenant}" (no sign-in wall). Add your Workday login to enable auto-fill.`;
    emit('status', { message: summary });
    return { ...base, status: 'needs_credentials', summary };
  }

  try {
    const auth = await ensureAuthenticated(page, userId, tenant, creds, state, emit);
    await saveSession(taskId, userId, tenant).catch(() => {});

    if (auth === 'manual_required') {
      emit('status', { message: `Workday needs a manual step (CAPTCHA/verification) for "${tenant}". Open the live view, complete it, then resume.` });
      return { ...base, status: 'manual_required', summary: `Manual step required on ${tenant} Workday (CAPTCHA or verification) — solve it in the live view and re-run.` };
    }
    if (auth === 'pending_verification') {
      return { ...base, status: 'pending_verification', summary: `Verify your email for ${tenant}, then re-run — the saved session will be reused.` };
    }
    if (auth === 'failed') {
      return { ...base, status: 'failed', summary: `Could not authenticate to ${tenant} Workday with your saved credentials.` };
    }

    const { fieldsFilled, pagesTraversed, submitted } = await fillApplication(page, profile, resumePath, emit, AUTO_SUBMIT());
    await saveSession(taskId, userId, tenant).catch(() => {});

    if (submitted) {
      return { ...base, fieldsFilled, pagesTraversed, status: 'submitted', summary: `Submitted to ${tenant} Workday (${fieldsFilled.length} fields, ${pagesTraversed} pages).` };
    }
    return {
      ...base, fieldsFilled, pagesTraversed, status: 'ready_for_review',
      summary: `Filled ${fieldsFilled.length} fields across ${pagesTraversed} Workday pages for ${tenant}. Stopped before submit (WORKDAY_AUTO_SUBMIT=false) — review and submit, or enable auto-submit.`,
    };
  } catch (err) {
    errors.push((err as Error).message);
    return { ...base, status: 'failed', summary: `Workday apply failed for ${tenant}: ${(err as Error).message}` };
  }
}
