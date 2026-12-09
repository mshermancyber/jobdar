import { type IJobCollector, type RawJobPosting, isRelevant } from "../interface.js";

// ── Shared fetch helpers ────────────────────────────────────────────────────

/** Perform a GET request with a 20-second timeout and standard headers. */
async function fetchJSON(url: string): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "JobDar/1.0",
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

// ── Greenhouse board definitions ────────────────────────────────────────────

interface GreenhouseBoard {
  company: string;
  token: string;
}

const BOARDS: GreenhouseBoard[] = [
  { company: "Block", token: "block" },
  { company: "Zscaler", token: "zscaler" },
  { company: "SentinelOne", token: "sentinellabs" },
  { company: "Tenable", token: "tenableinc" },
  { company: "Recorded Future", token: "recordedfuture" },
  { company: "Jane Street", token: "janestreet" },
  { company: "Point72", token: "point72" },
  { company: "AQR Capital", token: "aqr" },
  { company: "Interactive Brokers", token: "ibkr" },
  { company: "Robinhood", token: "robinhood" },
  { company: "Bridgewater", token: "bridgewater89" },
  // { company: "Coinbase", token: "coinbase" },  // Disabled — not interested
];

// ── Greenhouse API response types ───────────────────────────────────────────

interface GreenhouseJob {
  title?: string;
  location?: { name?: string };
  absolute_url?: string;
  content?: string;
}

interface GreenhouseResponse {
  jobs?: GreenhouseJob[];
}

// ── Collector ───────────────────────────────────────────────────────────────

export class GreenhouseCareersCollector implements IJobCollector {
  readonly name = "Greenhouse Careers";
  readonly source = "greenhouse";

  async collect(): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    const fetchers = BOARDS.map((board) => this.fetchBoard(board));

    const settled = await Promise.allSettled(fetchers);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        results.push(...result.value);
      }
    }

    return results;
  }

  private async fetchBoard(board: GreenhouseBoard): Promise<RawJobPosting[]> {
    const results: RawJobPosting[] = [];

    try {
      const url = `https://boards-api.greenhouse.io/v1/boards/${board.token}/jobs?content=true`;
      const response = await fetchJSON(url);

      if (!response.ok) return [];

      const body = (await response.json()) as GreenhouseResponse;
      const jobs = body?.jobs ?? [];

      for (const job of jobs) {
        const title = job.title?.trim() ?? "";
        if (!title || !isRelevant(title)) continue;

        const rawText = (job.content ?? "").replace(/<[^>]+>/g, "");

        results.push({
          title,
          company: board.company,
          location: job.location?.name ?? "Unknown",
          description_url: job.absolute_url ?? "",
          raw_text: rawText,
        });
      }
    } catch {
      // skip board on failure, never throw
    }

    return results;
  }
}
