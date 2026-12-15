import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { aiRouterDepsFromEnv } from "../src/modules/ai/config.js";
import { AnthropicProvider, BedrockProvider, MockProvider } from "../src/modules/ai/provider.js";

const env = (extra: Partial<Env>) => extra as Env;

describe("aiRouterDepsFromEnv", () => {
  it("adds nothing when AI_PROVIDER is not set, so the routes do not exist", () => {
    expect(aiRouterDepsFromEnv(env({}))).toEqual({});
  });
  it("builds the provider that AI_PROVIDER names", () => {
    expect(aiRouterDepsFromEnv(env({ AI_PROVIDER: "mock" })).ai?.provider).toBeInstanceOf(MockProvider);
    expect(aiRouterDepsFromEnv(env({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-ant-x" })).ai?.provider).toBeInstanceOf(AnthropicProvider);
    expect(
      aiRouterDepsFromEnv(env({ AI_PROVIDER: "bedrock", AWS_BEARER_TOKEN_BEDROCK: "token-1234567", AWS_REGION: "us-east-1", AI_MODEL: "model:0" })).ai?.provider,
    ).toBeInstanceOf(BedrockProvider);
  });
});
