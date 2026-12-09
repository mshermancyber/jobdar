/**
 * Raw job posting as returned by a collector, before any processing.
 */
export interface RawJobPosting {
  /** Job title (e.g. "Senior Software Engineer") */
  title: string;
  /** Company name */
  company: string;
  /** Location string (e.g. "New York, NY" or "Remote") */
  location: string;
  /** URL to the full job description */
  description_url: string;
  /** Raw text of the job description / listing */
  raw_text: string;
}

export { isRelevant } from "../config/search.js";

/**
 * Interface that every job collector must implement.
 */
export interface IJobCollector {
  /** Human-readable collector name (e.g. "Workday") */
  readonly name: string;
  /** Source identifier used in the `source` column of the jobs table */
  readonly source: string;

  /**
   * Fetch job postings from the remote source.
   * MUST return an empty array on failure — never throw.
   */
  collect(): Promise<RawJobPosting[]>;
}
