import type { Env } from "../../env.js";
import type { AiDeps } from "./ai.routes.js";
import { AnthropicProvider, BedrockProvider, MockProvider } from "./provider.js";

const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";

/** `{ ai }` for createApp when AI_PROVIDER is set (loadEnv has already checked the matching keys exist), otherwise nothing. */
export function aiRouterDepsFromEnv(env: Env): { ai?: AiDeps } {
  switch (env.AI_PROVIDER) {
    case "mock":
      return { ai: { provider: new MockProvider() } };
    case "anthropic":
      return { ai: { provider: new AnthropicProvider({ apiKey: env.ANTHROPIC_API_KEY ?? "", model: env.AI_MODEL ?? DEFAULT_ANTHROPIC_MODEL }) } };
    case "bedrock":
      return { ai: { provider: new BedrockProvider({ bearerToken: env.AWS_BEARER_TOKEN_BEDROCK ?? "", region: env.AWS_REGION ?? "", modelId: env.AI_MODEL ?? "" }) } };
    default:
      return {};
  }
}
