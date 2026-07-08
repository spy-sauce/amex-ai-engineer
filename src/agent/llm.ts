import type { ToolCall, ToolResult } from "../tools/index.js";

export interface PlannerContext {
  apiNames: string[];
  domains: string[];
  tags: string[];
}

export interface AgentPlan {
  intent: "search" | "dependents" | "compose" | "assess" | "rank" | "lookup";
  toolCalls: ToolCall[];
  assumptions: string[];
}

export interface LLMClient {
  plan(question: string, ctx: PlannerContext): Promise<AgentPlan>;
  synthesize(question: string, plan: AgentPlan, results: ToolResult[]): Promise<string>;
}

export async function createLLM(): Promise<LLMClient> {
  if (process.env.ANTHROPIC_API_KEY) {
    const { AnthropicClient } = await import("./anthropic.js");
    return new AnthropicClient();
  }
  const { MockLLMClient } = await import("./mock.js");
  return new MockLLMClient();
}
