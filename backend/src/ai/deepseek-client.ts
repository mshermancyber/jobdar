
const DEEPSEEK_BASE_URL = "https://api.deepseek.com";

/**
 * The active DeepSeek model for all AI features (tailoring, salary estimation,
 * job matching, resume parsing, triage, browser automation).
 * `deepseek-chat` was retired by the API; the live models are
 * `deepseek-v4-pro` and `deepseek-v4-flash`. Override with DEEPSEEK_MODEL.
 */
export const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || "deepseek-v4-pro";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface DeepSeekChatRequest {
  model: string;
  messages: ChatMessage[];
  max_tokens?: number;
  temperature?: number;
  stream?: false;
  thinking?: { type: "disabled" };
}

interface DeepSeekChatChoice {
  index: number;
  message: {
    role: string;
    content: string;
  };
  finish_reason: string;
}

interface DeepSeekChatResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: DeepSeekChatChoice[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

interface DeepSeekErrorResponse {
  error?: {
    message: string;
    type: string;
    code?: string;
  };
}

/**
 * Send a chat completion request to the DeepSeek API.
 *
 * @param messages - Array of chat messages (system, user, assistant)
 * @param model - The model name (e.g., "deepseek-v4-pro", "deepseek-chat")
 * @param maxTokens - Optional max tokens for the response
 * @returns The assistant's response text
 * @throws On API errors, network failures, or if no response is returned
 */
export async function deepseekChat(
  messages: ChatMessage[],
  model: string,
  maxTokens?: number,
  disableThinking = false
): Promise<string> {
  try {
    return await deepseekChatOnce(messages, model, maxTokens, disableThinking);
  } catch (err) {
    // V4 Pro is a reasoning model: with reasoning ON it occasionally consumes
    // the whole token budget on internal reasoning and returns empty content.
    // Retry once with a doubled budget before giving up.
    if (err instanceof Error && err.message.includes("empty response content")) {
      const bumped = Math.min((maxTokens && maxTokens > 0 ? maxTokens : 1024) * 2, 8192);
      return await deepseekChatOnce(messages, model, bumped, disableThinking);
    }
    throw err;
  }
}

async function deepseekChatOnce(
  messages: ChatMessage[],
  model: string,
  maxTokens?: number,
  disableThinking = false
): Promise<string> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error("DEEPSEEK_API_KEY is not set. Add it to your .env file.");
  }

  const requestBody: DeepSeekChatRequest = {
    model,
    messages,
    stream: false,
  };

  // Turn off V4 Pro's chain-of-thought for simple/structured tasks (cover
  // letters, salary estimates) — no reasoning tokens burned, faster, and
  // reliable at small max_tokens budgets.
  if (disableThinking) {
    requestBody.thinking = { type: "disabled" };
  }

  if (maxTokens !== undefined && maxTokens > 0) {
    requestBody.max_tokens = maxTokens;
    requestBody.temperature = 0.1; // Low temperature for deterministic structured output
  } else {
    requestBody.temperature = 0.1;
  }

  let response: Response;

  try {
    response = await fetch(`${DEEPSEEK_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
    });
  } catch (err) {
    throw new Error(
      `DeepSeek API request failed: network error - ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // Handle non-OK responses
  if (!response.ok) {
    let errorMessage = `DeepSeek API returned status ${response.status}`;
    try {
      const errorBody = (await response.json()) as DeepSeekErrorResponse;
      if (errorBody.error?.message) {
        errorMessage += `: ${errorBody.error.message}`;
      }
    } catch {
      // If we can't parse the error body, just use the status
      try {
        const text = await response.text();
        if (text) {
          errorMessage += `: ${text.slice(0, 500)}`;
        }
      } catch {
        // Ignore further errors
      }
    }
    throw new Error(errorMessage);
  }

  let data: DeepSeekChatResponse;
  try {
    data = (await response.json()) as DeepSeekChatResponse;
  } catch (err) {
    throw new Error(
      `Failed to parse DeepSeek API response: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // Validate the response structure
  if (!data.choices || data.choices.length === 0) {
    throw new Error("DeepSeek API returned no choices in response");
  }

  const content = data.choices[0]?.message?.content;
  if (!content) {
    throw new Error("DeepSeek API returned empty response content");
  }

  return content;
}
