/** One request to a language model. The system prompt holds OUR instructions; `user` holds the task and any untrusted text, fenced. */
export interface AICompletionRequest {
  system: string;
  user: string;
  maxTokens: number;
}

/** The only seam to a model vendor. Adapters throw AIProviderError, whose message is safe to log and never contains a response body or a key. */
export interface AIProvider {
  complete(request: AICompletionRequest): Promise<string>;
}

export class AIProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AIProviderError";
  }
}

/** Deterministic stand-in for tests and local development. Records every request so tests can inspect exactly what a real model would have seen. */
export class MockProvider implements AIProvider {
  readonly calls: AICompletionRequest[] = [];
  private failure: Error | null = null;

  /** Make the NEXT call throw this error. */
  failNext(error: Error): void {
    this.failure = error;
  }

  async complete(request: AICompletionRequest): Promise<string> {
    this.calls.push({ ...request });
    if (this.failure) {
      const error = this.failure;
      this.failure = null;
      throw error;
    }
    return `[mock draft] Based on ${request.user.length} characters of context.`;
  }
}

type FetchLike = typeof fetch;
const DEFAULT_TIMEOUT_MS = 30_000;

async function post(doFetch: FetchLike, vendor: string, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number): Promise<unknown> {
  let response: Response;
  try {
    response = await doFetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new AIProviderError(`${vendor} request failed (network or timeout)`);
  }
  if (!response.ok) {
    void response.body?.cancel(); // an error body can echo request content or account details: never read or stored
    throw new AIProviderError(`${vendor} responded ${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new AIProviderError(`${vendor} sent an unreadable answer`);
  }
}

export interface AnthropicOptions {
  apiKey: string;
  model: string;
  /** The API's dated version header. The default is the long-documented one; raise it deliberately, not by accident. */
  version?: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

/** Anthropic Messages API over plain fetch (no SDK dependency). */
export class AnthropicProvider implements AIProvider {
  constructor(private readonly options: AnthropicOptions) {}

  async complete(request: AICompletionRequest): Promise<string> {
    const json = (await post(
      this.options.fetch ?? fetch,
      "anthropic",
      "https://api.anthropic.com/v1/messages",
      { "x-api-key": this.options.apiKey, "anthropic-version": this.options.version ?? "2023-06-01" },
      { model: this.options.model, max_tokens: request.maxTokens, system: request.system, messages: [{ role: "user", content: request.user }] },
      this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    )) as { content?: unknown };
    const blocks = Array.isArray(json.content) ? (json.content as Array<{ type?: unknown; text?: unknown }>) : [];
    const text = blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text as string).join("");
    if (!text) throw new AIProviderError("anthropic answer had no text");
    return text;
  }
}

export interface BedrockOptions {
  /** A Bedrock API key (sent as a bearer token). */
  bearerToken: string;
  region: string;
  /** A model or inference-profile id, for example us.anthropic.claude-...:0 */
  modelId: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;

/** Amazon Bedrock Converse API with a Bedrock API key. The region is validated so the key can only be sent to an AWS host. */
export class BedrockProvider implements AIProvider {
  constructor(private readonly options: BedrockOptions) {
    if (!REGION.test(options.region)) throw new Error(`Bedrock region "${options.region}" is not a plain AWS region name (for example us-east-1)`);
  }

  async complete(request: AICompletionRequest): Promise<string> {
    const { region, modelId } = this.options;
    const json = (await post(
      this.options.fetch ?? fetch,
      "bedrock",
      `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(modelId)}/converse`,
      { authorization: `Bearer ${this.options.bearerToken}` },
      { system: [{ text: request.system }], messages: [{ role: "user", content: [{ text: request.user }] }], inferenceConfig: { maxTokens: request.maxTokens } },
      this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    )) as { output?: { message?: { content?: unknown } } };
    const content = json.output?.message?.content;
    const blocks = Array.isArray(content) ? (content as Array<{ text?: unknown }>) : [];
    const text = blocks.filter((b) => typeof b.text === "string").map((b) => b.text as string).join("");
    if (!text) throw new AIProviderError("bedrock answer had no text");
    return text;
  }
}
