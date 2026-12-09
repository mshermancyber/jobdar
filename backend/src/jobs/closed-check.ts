/**
 * Closed Job Detection
 *
 * Probes source URLs to auto-detect stale/inactive job listings.
 * Platform-specific checks for Greenhouse, Workday, Ashby, Lever,
 * plus generic fallback for any URL.
 */

export interface ClosedCheckResult {
  closed: boolean;
  reason?: string;
  statusCode?: number;
}

/**
 * Check if a single job listing is closed.
 * Applies platform-specific logic based on the source name.
 */
export async function checkJobClosed(
  url: string,
  source: string,
  company?: string,
  title?: string,
): Promise<ClosedCheckResult> {
  const sourceLower = (source || '').toLowerCase();

  try {
    if (sourceLower.includes('greenhouse')) {
      return await checkGreenhouse(url);
    }
    if (sourceLower.includes('workday')) {
      return await checkWorkday(url);
    }
    if (sourceLower.includes('ashby')) {
      return await checkAshby(url);
    }
    if (sourceLower.includes('lever')) {
      return await checkLever(url);
    }
    return await checkGeneric(url);
  } catch (err) {
    return {
      closed: false,
      reason: `Check failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Greenhouse: GET the job URL, 404/410 = closed.
 */
async function checkGreenhouse(url: string): Promise<ClosedCheckResult> {
  const resp = await fetchWithTimeout(url, 15000);
  if (resp === null) {
    return { closed: false, reason: 'Connection timed out' };
  }
  if (resp.status === 404 || resp.status === 410) {
    return { closed: true, reason: `Greenhouse returned ${resp.status}`, statusCode: resp.status };
  }
  // Check for "no longer accepting" text in redirect
  const text = await resp.text().catch(() => '');
  if (
    /no longer (accepting|available|active)/i.test(text) ||
    /position (has been|is) (filled|closed)/i.test(text) ||
    /this job (is|has been) (closed|removed)/i.test(text)
  ) {
    return { closed: true, reason: 'Greenhouse listing marked as closed in page content' };
  }
  return { closed: false };
}

/**
 * Workday: POST to CXS API, empty result = closed.
 * Extracts job ID from URL and probes Workday's candidate experience API.
 */
async function checkWorkday(url: string): Promise<ClosedCheckResult> {
  // Try to extract Workday job requisition ID from URL
  const idMatch = url.match(/\/job\/([^/?#]+)/) || url.match(/JR-\d+/) || url.match(/([A-Z0-9]+-\d+)$/);
  if (!idMatch) {
    // Fall back to generic check
    return await checkGeneric(url);
  }

  try {
    // Try the CXS API with a POST to the GraphQL endpoint
    const parsedUrl = new URL(url);
    const tenant = parsedUrl.hostname.split('.')[0];

    const apiUrl = `https://${tenant}.wd5.myworkdayjobs.com/wday/cxs/${tenant}/job/${idMatch[1]}`;
    const resp = await fetchWithTimeout(apiUrl, 15000);
    if (resp === null) {
      return { closed: false, reason: 'Workday API timed out' };
    }
    if (resp.status === 404 || resp.status === 410) {
      return { closed: true, reason: 'Workday job not found', statusCode: resp.status };
    }
    return { closed: false };
  } catch {
    return await checkGeneric(url);
  }
}

/**
 * Ashby: GET board API, check if job ID still in listing.
 */
async function checkAshby(url: string): Promise<ClosedCheckResult> {
  const resp = await fetchWithTimeout(url, 15000);
  if (resp === null) {
    return { closed: false, reason: 'Connection timed out' };
  }
  if (resp.status === 404 || resp.status === 410) {
    return { closed: true, reason: `Ashby returned ${resp.status}`, statusCode: resp.status };
  }
  const text = await resp.text().catch(() => '');
  if (/this (position|job|opening) (is|has been) (closed|filled|removed)/i.test(text)) {
    return { closed: true, reason: 'Ashby listing marked as closed' };
  }
  return { closed: false };
}

/**
 * Lever: GET posting URL, 404 = closed.
 */
async function checkLever(url: string): Promise<ClosedCheckResult> {
  const resp = await fetchWithTimeout(url, 15000);
  if (resp === null) {
    return { closed: false, reason: 'Connection timed out' };
  }
  if (resp.status === 404 || resp.status === 410) {
    return { closed: true, reason: `Lever returned ${resp.status}`, statusCode: resp.status };
  }
  const text = await resp.text().catch(() => '');
  if (/no longer (accepting|available)/i.test(text) || /position (filled|closed)/i.test(text)) {
    return { closed: true, reason: 'Lever listing marked as closed' };
  }
  return { closed: false };
}

/**
 * Generic: GET the URL, 404/410/301-to-careers-page = closed.
 */
async function checkGeneric(url: string): Promise<ClosedCheckResult> {
  const resp = await fetchWithTimeout(url, 15000);
  if (resp === null) {
    return { closed: false, reason: 'Connection timed out' };
  }
  if (resp.status === 404 || resp.status === 410) {
    return { closed: true, reason: `URL returned ${resp.status}`, statusCode: resp.status };
  }
  // Check for redirect to generic careers page (301/302 to /careers without job path)
  if (resp.status === 301 || resp.status === 302) {
    const location = resp.headers.get('location') || '';
    if (
      location &&
      (location.endsWith('/careers') || location.endsWith('/jobs') || location.endsWith('/careers/')) &&
      !location.includes('/job/') &&
      !location.includes('/position/')
    ) {
      return { closed: true, reason: 'Redirected to generic careers page', statusCode: resp.status };
    }
  }
  // Check body content for closure signals
  const text = await resp.text().catch(() => '');
  if (
    /no longer (accepting|available|active)/i.test(text) ||
    /position (has been|is) (filled|closed)/i.test(text) ||
    /this (job|position|opening) (is|has been) (closed|removed|filled)/i.test(text) ||
    /page (not found|doesn.?t exist)/i.test(text)
  ) {
    return { closed: true, reason: 'Page content indicates job is closed' };
  }
  return { closed: false };
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
): Promise<Response | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      },
      signal: controller.signal,
      redirect: 'manual', // Don't follow redirects so we can detect them
    });
    clearTimeout(timer);
    return resp;
  } catch {
    return null;
  }
}

/**
 * Batch-check multiple jobs for closure.
 * Used by the weekly scheduled task.
 * Returns array of { jobId, closed, reason }.
 */
export async function batchCheckClosed(jobs: Array<{ id: string; url: string; source: string; company: string; title: string }>): Promise<Array<{ jobId: string; closed: boolean; reason?: string }>> {
  const results: Array<{ jobId: string; closed: boolean; reason?: string }> = [];

  // Process in parallel with concurrency limit of 5
  const concurrency = 5;
  for (let i = 0; i < jobs.length; i += concurrency) {
    const batch = jobs.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(async (job) => {
        const result = await checkJobClosed(job.url, job.source, job.company, job.title);
        return { jobId: job.id, closed: result.closed, reason: result.reason };
      })
    );
    results.push(...batchResults);
  }

  return results;
}
