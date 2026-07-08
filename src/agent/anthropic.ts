import type { LLMClient, AgentPlan, PlannerContext } from "./llm.js";
import type { ToolResult } from "../tools/index.js";

/**
 * Placeholder for the real Claude-backed client. Wire-up plan:
 * one tool-use round via @anthropic-ai/sdk mapping the 4 toolbox tools to
 * Anthropic tool definitions, then a synthesis turn grounded on ToolResults.
 */
export class AnthropicClient implements LLMClient {
  plan(_q: string, _ctx: PlannerContext): AgentPlan {
    throw new Error(
      "AnthropicClient not implemented yet — unset ANTHROPIC_API_KEY to use the deterministic MockLLMClient."
    );
  }
  synthesize(_q: string, _p: AgentPlan, _r: ToolResult[]): string {
    throw new Error("AnthropicClient not implemented yet.");
  }
}
