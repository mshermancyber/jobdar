/**
 * Salary extraction from job description text.
 *
 * Descriptions arrive as plain text or entity-encoded HTML, so entities
 * (&mdash; &nbsp; &#8211; …) are decoded before matching. Hourly rates are
 * annualized at 2080 hours. Results outside 30k–2M/yr are rejected as
 * parse noise (stock counts, revenue figures, etc.).
 */

const MIN_ANNUAL = 30_000;
const MAX_ANNUAL = 2_000_000;
const HOURS_PER_YEAR = 2080;

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;|&#8212;|&#x2014;/gi, '—')
    .replace(/&ndash;|&#8211;|&#x2013;/gi, '–')
    .replace(/<[^>]+>/g, ' '); // strip any decoded tags so ranges split across markup still match
}

/** Parse "120,000", "120000", "120K", "120.5k" into a number. */
function parseAmount(raw: string): number {
  const cleaned = raw.replace(/[,\s]/g, '');
  if (/k$/i.test(cleaned)) {
    return Math.round(parseFloat(cleaned.slice(0, -1)) * 1000);
  }
  return Math.round(parseFloat(cleaned));
}

const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?[kK]|\d{4,7}(?:\.\d+)?)`;
const DASH = String.raw`(?:\s*(?:-|–|—|to|through)\s*)`;

// A number written with thousands-commas AND explicit .00 cents, e.g.
// "141,000.00". This decimal-cents form in a range is salary-specific — plain
// counts (employees, revenue) almost never carry ",000.00" cents — so it is
// safe to match even without a $ sign or "salary" label. Workday's CXS API
// emits pay ranges in exactly this bare form.
const NUM_CENTS = String.raw`(\d{1,3}(?:,\d{3})+\.\d{2})`;

// Ordered: range patterns first (most specific), then singles.
const RANGE_PATTERNS: RegExp[] = [
  // $120,000 - $150,000 | $120K-$150K | $405,000 — $485,000
  new RegExp(String.raw`\$\s*${NUM}${DASH}\$?\s*${NUM}`, 'g'),
  // 120,000 to 150,000 USD | 120000-150000 USD (currency after the range)
  new RegExp(String.raw`${NUM}${DASH}${NUM}\s*(?:USD|usd|dollars)`, 'g'),
  // 108,000 USD - 148,000 [USD] (currency after the FIRST number — Workday
  // renders ranges this way, e.g. "108,000 USD - 148,000 USD")
  new RegExp(String.raw`${NUM}\s*(?:USD|usd|dollars)${DASH}${NUM}(?:\s*(?:USD|usd|dollars))?`, 'g'),
  // bare 141,000.00 - 184,000.00 (Workday pay range, no currency word)
  new RegExp(String.raw`${NUM_CENTS}${DASH}${NUM_CENTS}`, 'g'),
];

const SINGLE_PATTERNS: RegExp[] = [
  // Annual Salary: $180,000 | Salary: $95K | base salary of $150,000
  new RegExp(String.raw`(?:annual\s+salary|base\s+salary|salary)[^$\d]{0,20}\$\s*${NUM}`, 'gi'),
];

// Hourly-specific: small dollar amounts (2-3 digits) with explicit hourly units
const HOURLY_NUM = String.raw`(\d{2,3}(?:\.\d+)?)`;
const HOURLY_UNIT = String.raw`\s*(?:\/\s*(?:hr|hour)|per\s+hour|hourly|an\s+hour)`;
const HOURLY_RANGE = new RegExp(String.raw`\$\s*${HOURLY_NUM}${DASH}\$?\s*${HOURLY_NUM}${HOURLY_UNIT}`, 'gi');
const HOURLY_SINGLE = new RegExp(String.raw`\$\s*${HOURLY_NUM}${HOURLY_UNIT}`, 'gi');

// Words near a match implying an hourly rate
const HOURLY_HINT = /(?:\/\s*(?:hr|hour)|per\s+hour|hourly|an\s+hour)/i;

export function extractSalary(rawText: string): { min: number; max: number } | null {
  if (!rawText) return null;
  const text = decodeEntities(rawText);

  const candidates: Array<{ min: number; max: number }> = [];

  for (const pat of RANGE_PATTERNS) {
    pat.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = pat.exec(text)) !== null) {
      let lo = parseAmount(m[1]);
      let hi = parseAmount(m[2]);
      if (isNaN(lo) || isNaN(hi)) continue;
      // Hourly context within 40 chars after the match
      const ctx = text.slice(m.index, m.index + m[0].length + 40);
      if (HOURLY_HINT.test(ctx) || (lo < 500 && hi < 500)) {
        lo *= HOURS_PER_YEAR;
        hi *= HOURS_PER_YEAR;
      }
      if (lo > hi) [lo, hi] = [hi, lo];
      if (lo >= MIN_ANNUAL && hi <= MAX_ANNUAL) candidates.push({ min: lo, max: hi });
    }
  }

  if (candidates.length === 0) {
    HOURLY_RANGE.lastIndex = 0;
    let hm: RegExpExecArray | null;
    while ((hm = HOURLY_RANGE.exec(text)) !== null) {
      let lo = parseFloat(hm[1]) * HOURS_PER_YEAR;
      let hi = parseFloat(hm[2]) * HOURS_PER_YEAR;
      if (lo > hi) [lo, hi] = [hi, lo];
      lo = Math.round(lo); hi = Math.round(hi);
      if (lo >= MIN_ANNUAL && hi <= MAX_ANNUAL) candidates.push({ min: lo, max: hi });
    }
    if (candidates.length === 0) {
      HOURLY_SINGLE.lastIndex = 0;
      while ((hm = HOURLY_SINGLE.exec(text)) !== null) {
        const v = Math.round(parseFloat(hm[1]) * HOURS_PER_YEAR);
        if (v >= MIN_ANNUAL && v <= MAX_ANNUAL) candidates.push({ min: v, max: v });
      }
    }
  }

  if (candidates.length === 0) {
    for (const pat of SINGLE_PATTERNS) {
      pat.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = pat.exec(text)) !== null) {
        let v = parseAmount(m[1]);
        if (isNaN(v)) continue;
        const ctx = text.slice(m.index, m.index + m[0].length + 40);
        if (HOURLY_HINT.test(ctx) || v < 500) v *= HOURS_PER_YEAR;
        if (v >= MIN_ANNUAL && v <= MAX_ANNUAL) candidates.push({ min: v, max: v });
      }
    }
  }

  if (candidates.length === 0) return null;
  // Prefer the widest plausible range (comp sections usually dominate
  // stray numbers that survived the sanity bounds).
  candidates.sort((a, b) => (b.max - b.min) - (a.max - a.min));
  return candidates[0];
}
