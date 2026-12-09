import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright";

type StorageState = BrowserContextOptions["storageState"];

// Per-task browser tracking: taskId -> { browser, context, pages }
const taskInstances = new Map<string, {
  browser: Browser;
  context: BrowserContext;
  pages: Set<Page>;
}>();

const DEFAULT_TASK_ID = "__default__";

// The default (collector) browser has no owning task to close it, so it
// would live forever after the first fetchRenderedHTML call. Reap it after
// a quiet period instead; the next call just relaunches it.
const DEFAULT_IDLE_MS = 5 * 60 * 1000;
let defaultIdleTimer: NodeJS.Timeout | null = null;

function scheduleDefaultIdleClose(): void {
  if (defaultIdleTimer) clearTimeout(defaultIdleTimer);
  defaultIdleTimer = setTimeout(() => {
    defaultIdleTimer = null;
    const entry = taskInstances.get(DEFAULT_TASK_ID);
    if (entry && entry.pages.size === 0) {
      void closeTaskBrowser(DEFAULT_TASK_ID);
    }
  }, DEFAULT_IDLE_MS);
  defaultIdleTimer.unref?.();
}

/**
 * Get or create a task-scoped browser instance.
 * Each task gets its own isolated BrowserContext (no shared cookies/storage).
 */
async function getTaskBrowser(
  taskId: string,
  opts?: { storageState?: StorageState },
): Promise<{
  browser: Browser;
  context: BrowserContext;
  newPage: () => Promise<Page>;
}> {
  let entry = taskInstances.get(taskId);

  if (!entry) {
    const browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    // storageState (cookies/origins) is applied only when the context is first
    // created — it seeds a persisted, already-logged-in session (e.g. a saved
    // Workday tenant login) so the run skips the sign-in wall.
    const context = await browser.newContext(
      opts?.storageState ? { storageState: opts.storageState } : undefined,
    );
    const pages = new Set<Page>();

    entry = { browser, context, pages };
    taskInstances.set(taskId, entry);
  }

  const newPage = async (): Promise<Page> => {
    const page = await entry!.context.newPage();
    entry!.pages.add(page);
    // Untrack on close (the Set otherwise grows unboundedly) and start the
    // idle countdown once the default browser has no pages left.
    page.once("close", () => {
      entry!.pages.delete(page);
      if (taskId === DEFAULT_TASK_ID && entry!.pages.size === 0) {
        scheduleDefaultIdleClose();
      }
    });
    if (taskId === DEFAULT_TASK_ID && defaultIdleTimer) {
      clearTimeout(defaultIdleTimer);
      defaultIdleTimer = null;
    }
    return page;
  };

  return { browser: entry.browser, context: entry.context, newPage };
}

/**
 * Fetch rendered HTML for a page.
 *
 * Backward-compatible signature: fetchRenderedHTML(url, waitSelector?, timeoutMs?)
 * Task-scoped signature: fetchRenderedHTML(taskId, url, waitSelector?, timeoutMs?)
 *
 * Auto-detects calling convention: if the first argument looks like a URL (contains ://),
 * it's the old 3-arg form and uses a default taskId. Otherwise it's the new 4-arg form.
 */
export async function fetchRenderedHTML(
  urlOrTaskId: string,
  waitSelectorOrUrl?: string,
  timeoutMsOrWaitSelector?: number | string,
  maybeTimeoutMs?: number
): Promise<string> {
  let taskId: string;
  let url: string;
  let waitSelector: string | undefined;
  let timeoutMs: number;

  // Detect calling convention
  if (urlOrTaskId.includes('://')) {
    // Old 3-arg form: fetchRenderedHTML(url, waitSelector?, timeoutMs?)
    taskId = DEFAULT_TASK_ID;
    url = urlOrTaskId;
    waitSelector = typeof waitSelectorOrUrl === 'string' ? waitSelectorOrUrl : undefined;
    timeoutMs = typeof timeoutMsOrWaitSelector === 'number' ? timeoutMsOrWaitSelector : 15000;
  } else {
    // New 4-arg form: fetchRenderedHTML(taskId, url, waitSelector?, timeoutMs?)
    taskId = urlOrTaskId;
    url = waitSelectorOrUrl as string;
    waitSelector = typeof timeoutMsOrWaitSelector === 'string' ? timeoutMsOrWaitSelector : undefined;
    timeoutMs = typeof maybeTimeoutMs === 'number' ? maybeTimeoutMs : 15000;
  }

  const { newPage } = await getTaskBrowser(taskId);
  const page = await newPage();
  try {
    page.setDefaultTimeout(timeoutMs);
    await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    if (waitSelector) {
      await page.waitForSelector(waitSelector, { timeout: timeoutMs }).catch(() => {});
    }
    return await page.content();
  } finally {
    await page.close();
  }
}

/**
 * Get a new page for multi-step automation within a task-scoped browser.
 * The caller is responsible for closing the page when done.
 */
export async function newAutomationPage(
  taskId: string,
  opts?: { storageState?: StorageState },
): Promise<Page> {
  const { newPage } = await getTaskBrowser(taskId, opts);
  return newPage();
}

/**
 * Read the current session (cookies + localStorage) for a task's context so it
 * can be persisted and reused on a later run — e.g. saving a Workday tenant
 * login after authenticating once. Returns null if the task has no browser.
 */
export async function getTaskStorageState(
  taskId: string,
): Promise<Awaited<ReturnType<BrowserContext["storageState"]>> | null> {
  const entry = taskInstances.get(taskId);
  if (!entry) return null;
  return entry.context.storageState();
}

/**
 * Close a single task's browser context and browser.
 */
export async function closeTaskBrowser(taskId: string): Promise<void> {
  const entry = taskInstances.get(taskId);
  if (!entry) return;

  try {
    for (const page of entry.pages) {
      try { await page.close(); } catch { /* ignore */ }
    }
    entry.pages.clear();
    await entry.context.close();
    await entry.browser.close();
  } catch {
    /* best-effort cleanup */
  } finally {
    taskInstances.delete(taskId);
  }
}

/**
 * Close all task browsers — for graceful shutdown.
 */
export async function closeAllBrowsers(): Promise<void> {
  const ids = [...taskInstances.keys()];
  await Promise.all(ids.map((id) => closeTaskBrowser(id)));
}

/**
 * Return the number of active task instances.
 */
export function activeTaskCount(): number {
  return taskInstances.size;
}
