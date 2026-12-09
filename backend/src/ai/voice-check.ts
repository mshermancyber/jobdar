/**
 * Voice/AI Detection Kill-Words
 *
 * Checks user-facing text for telltale AI-generated phrasing.
 * Use this to flag and re-prompt when output sounds artificial.
 */

const KILL_WORDS = new Set([
  'delve', 'tapestry', 'synergy', 'elevate', 'realm',
  'landscape', 'leverage', 'robust', 'seamless', 'foster',
  'multifaceted', 'paradigm', 'holistic', 'innovative',
  'cutting-edge', 'groundbreaking', 'spearheaded',
  'orchestrated', 'revolutionized',
]);

export interface VoiceCheckResult {
  /** True if text passes voice check (no kill-words found, good sentence variety). */
  passed: boolean;
  /** Kill words flagged in the text. */
  flaggedWords: string[];
  /** Score: 0 = clean, up to 100 = heavily flagged. */
  score: number;
  /** Whether sentence length burstiness was detected (likely AI). */
  bursty: boolean;
}

/**
 * Compute standard deviation of sentence lengths.
 * Higher std dev = more human-like variation.
 */
function sentenceStdDev(text: string): number {
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  if (sentences.length < 2) return 0;
  const lengths = sentences.map(s => s.trim().split(/\s+/).length);
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const variance = lengths.reduce((sum, len) => sum + (len - mean) ** 2, 0) / lengths.length;
  return Math.sqrt(variance);
}

/**
 * Check text for AI-voice patterns.
 *
 * @param text - The user-facing text to check.
 * @returns VoiceCheckResult with pass/fail, flagged words, score, and burstiness flag.
 */
export function checkVoice(text: string): VoiceCheckResult {
  const words = text.toLowerCase().split(/\s+/);
  const totalWords = words.length;

  const flaggedWords: string[] = [];
  for (const word of words) {
    const clean = word.replace(/[^a-z-]/g, '');
    if (KILL_WORDS.has(clean)) {
      flaggedWords.push(clean);
    }
  }

  // Score: flagged count / total words * 100, capped at 100
  const score = totalWords > 0
    ? Math.min(100, Math.round((flaggedWords.length / totalWords) * 10000) / 100)
    : 0;

  // Sentence length burstiness: std dev < 4 means very uniform = likely AI
  const stdDev = sentenceStdDev(text);
  const bursty = stdDev < 4;

  // Pass: no flagged words AND not bursty
  const passed = flaggedWords.length === 0 && !bursty;

  return { passed, flaggedWords, score, bursty };
}

/**
 * Build a re-prompt requesting a rewrite without flagged words and with varied sentence length.
 */
export function buildVoiceRewritePrompt(original: string, result: VoiceCheckResult): string {
  let instruction = 'Rewrite the following text to sound more natural and human. ';
  if (result.flaggedWords.length > 0) {
    instruction += `Avoid these AI-flag words: ${[...new Set(result.flaggedWords)].join(', ')}. `;
  }
  if (result.bursty) {
    instruction += 'Vary your sentence length — mix short and long sentences for natural rhythm. ';
  }
  instruction += 'Keep the same facts and professional tone.\n\nOriginal:\n' + original;
  return instruction;
}
