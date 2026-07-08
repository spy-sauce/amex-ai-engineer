import Anthropic from "@anthropic-ai/sdk";
import type { LLMClient, AgentPlan, PlannerContext } from "./llm.js";
import type { ToolCall, ToolResult } from "../tools/index.js";

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-4-8";

const TOOLS: Anthropic.Tool[] = [
  {
    name: "searchCatalog",
    description:
      "Filter the API catalog. All filters are ANDed; omit a filter to not constrain on it. Use gateway 'none' to match APIs with no gateway. Returns matching APIs and echoes the applied predicate. Call this for questions about which APIs match criteria (domain, lifecycle status, tags, protocol, gateway).",
    input_schema: {
      type: "object",
      properties: {
        domain: { type: "string", description: "Business domain, e.g. Payments, Identity" },
        status: { type: "string", enum: ["production", "beta", "deprecated", "development"], description: "Lifecycle status (normalized lowercase)" },
        tag: { type: "string", description: "A single catalog tag, e.g. external, payments, core" },
        protocol: { type: "string", description: "e.g. REST, gRPC" },
        gateway: { type: "string", description: "Gateway name, or 'none' for APIs without a gateway" },
        text: { type: "string", description: "Substring match on API name" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "getApi",
    description:
      "Look up one API's full catalog entry by exact name (e.g. 'payments-api'). Call this when the user names a specific API. If the name doesn't exist, the result carries nearest-match suggestions — use them to ask a clarifying question instead of guessing.",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "API name, e.g. payments-api" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "getDependents",
    description:
      "Reverse dependency lookup: which APIs depend on this one, directly and transitively (with depth). Call this for blast-radius, impact, or 'what breaks if X goes down' questions.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "API name" },
        mode: { type: "string", enum: ["direct", "transitive"], description: "Result always includes both; kept for intent clarity" },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "lintSpec",
    description:
      "Assess an OpenAPI spec against the 12-rule quality rubric (severity-weighted 0-100 score, violations with concrete fixes). Pass name='all' to lint and rank every available spec. Only 10 of the 60 catalog APIs have spec files; a catalog API without one returns a no-spec-available result.",
    input_schema: {
      type: "object",
      properties: { name: { type: "string", description: "API name, or 'all' to rank every spec" } },
      required: ["name"],
      additionalProperties: false,
    },
  },
];

function systemPrompt(ctx: PlannerContext): string {
  return [
    "You are an API catalog assistant for developers. You answer questions about a catalog of internal APIs and the quality of their OpenAPI specs.",
    "Facts come ONLY from tools — never from prior knowledge. Plan the minimal set of tool calls that answers the question.",
    "If the user names an entity that is not in the catalog vocabulary below, still call getApi/lintSpec with your best-guess name — the tool returns suggestions you can relay.",
    "State any interpretation choices you make (e.g. reading 'payment APIs' as the Payments domain vs the payments tag) in plain text alongside your tool calls.",
    `Catalog vocabulary — API names: ${ctx.apiNames.join(", ")}.`,
    `Domains: ${ctx.domains.join(", ")}. Tags: ${ctx.tags.join(", ")}.`,
  ].join("\n\n");
}

/** Claude-backed planner/synthesizer. Selected by createLLM() when ANTHROPIC_API_KEY is set. */
export class AnthropicClient implements LLMClient {
  private client = new Anthropic();

  async plan(question: string, ctx: PlannerContext): Promise<AgentPlan> {
    const response = await this.client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      system: systemPrompt(ctx),
      tools: TOOLS,
      messages: [{ role: "user", content: question }],
    });

    const toolCalls: ToolCall[] = [];
    const assumptions: string[] = [];
    for (const block of response.content) {
      if (block.type === "tool_use") {
        toolCalls.push({ tool: block.name as ToolCall["tool"], args: block.input as Record<string, unknown> });
      } else if (block.type === "text" && block.text.trim()) {
        assumptions.push(block.text.trim());
      }
    }
    // No tool selected — fall back to a broad name search so the agent still grounds its answer.
    if (!toolCalls.length) {
      toolCalls.push({ tool: "searchCatalog", args: {} });
    }
    return { intent: inferIntent(toolCalls), toolCalls, assumptions };
  }

  async synthesize(question: string, plan: AgentPlan, results: ToolResult[]): Promise<string> {
    const response = await this.client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      system:
        "You are an API catalog assistant. Answer the developer's question using ONLY the tool results provided — every claim must trace to them. " +
        "Be direct and concrete: name APIs, scores, rule IDs, and fixes exactly as the tools report them. " +
        "If results are empty, say so honestly and state the predicate that was applied. Do not invent APIs, endpoints, or scores.",
      messages: [
        {
          role: "user",
          content:
            `Question: ${question}\n\n` +
            `Tool results (JSON):\n${JSON.stringify(results, null, 2)}`,
        },
      ],
    });

    return response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
  }
}

function inferIntent(calls: ToolCall[]): AgentPlan["intent"] {
  if (calls.some((c) => c.tool === "lintSpec" && c.args.name === "all")) return "rank";
  if (calls.some((c) => c.tool === "lintSpec")) return "assess";
  if (calls.some((c) => c.tool === "getDependents")) return "dependents";
  if (calls.length > 1 && calls.every((c) => c.tool === "searchCatalog")) return "compose";
  if (calls.some((c) => c.tool === "getApi")) return "lookup";
  return "search";
}
