import { executeTool, type ToolContext, type ToolResult, type ToolCall } from "../tools/index.js";
import type { LLMClient, PlannerContext } from "./llm.js";

export type ResponseType = "answer" | "empty-result" | "unknown-entity" | "no-spec-available";

export interface AskResponse {
  responseType: ResponseType;
  answer: string;
  assumptions: string[];
  toolCalls: { tool: string; args: Record<string, unknown>; summary: string }[];
  sources: string[];
}

export class Agent {
  private plannerCtx: PlannerContext;

  constructor(private llm: LLMClient, private ctx: ToolContext) {
    this.plannerCtx = {
      apiNames: ctx.catalog.apis.map((a) => a.name),
      domains: [...new Set(ctx.catalog.apis.map((a) => a.domain))],
      tags: [...new Set(ctx.catalog.apis.flatMap((a) => a.tags))],
    };
  }

  async ask(question: string): Promise<AskResponse> {
    const plan = await this.llm.plan(question, this.plannerCtx);
    const results: ToolResult[] = plan.toolCalls.map((c) => executeTool(c, this.ctx));

    // chain: "deprecated + depended on" → dependents of each search hit
    const searchRes = results.find((r) => r.tool === "searchCatalog" && r.ok);
    if (searchRes && /\bdepend/.test(question.toLowerCase()) && plan.intent === "search") {
      for (const api of (searchRes.data as any).results) {
        const call: ToolCall = { tool: "getDependents", args: { name: api.name, mode: "transitive" } };
        results.push(executeTool(call, this.ctx));
      }
    }

    const responseType = classify(results, plan.intent, question);
    const answer = await buildAnswer(this.llm, question, plan, results, responseType, this.ctx);
    return {
      responseType,
      answer,
      assumptions: plan.assumptions,
      toolCalls: results.map((r) => ({ tool: r.tool, args: r.args, summary: r.summary })),
      sources: sourcesOf(results),
    };
  }
}

function classify(results: ToolResult[], intent: string, question: string): ResponseType {
  const failures = results.filter((r) => !r.ok);
  if (failures.some((r) => r.summary.startsWith("no-spec-available"))) return "no-spec-available";
  if (failures.some((r) => r.summary.startsWith("unknown-entity"))
      && !results.some((r) => r.ok && hasRows(r))) return "unknown-entity";

  const searches = results.filter((r) => r.tool === "searchCatalog" && r.ok);
  if (intent === "search" && searches.length && searches.every((r) => !(r.data as any).results.length)) {
    return "empty-result";
  }
  // chained dependents-of-deprecated: search returned rows but no dependents exist
  const deps = results.filter((r) => r.tool === "getDependents" && r.ok);
  if (intent === "search" && deps.length && /\bdepend/.test(question.toLowerCase())
      && deps.every((r) => !(r.data as any).direct.length)) {
    return "empty-result";
  }
  return "answer";
}

function hasRows(r: ToolResult): boolean {
  const d = r.data as any;
  if (r.tool === "searchCatalog") return d.results.length > 0;
  return true;
}

async function buildAnswer(
  llm: LLMClient, question: string, plan: Awaited<ReturnType<LLMClient["plan"]>>,
  results: ToolResult[], type: ResponseType, ctx: ToolContext
): Promise<string> {
  if (type === "empty-result") {
    const preds = results
      .filter((r) => r.tool === "searchCatalog" && r.ok)
      .map((r) => (r.data as any).predicate);
    const chained = results.some((r) => r.tool === "getDependents");
    const extra = chained
      ? " I also checked the dependents of every match — no active API depends on any of them."
      : "";
    return `None. I applied the filter [${preds.join("; ")}] against all ${ctx.catalog.apis.length} catalog entries and got zero matches.${extra} If you expected results, the filter above is exactly what was checked — tell me which part to loosen.`;
  }

  if (type === "unknown-entity") {
    const f = results.find((r) => !r.ok)!;
    const suggestions = ((f.data as any)?.suggestions ?? []) as string[];
    const asked = String(f.args.name ?? "that");
    return `There's no "${asked}" in the catalog. Closest matches by name/tag: ${suggestions.join(", ") || "none"}. Which of these did you mean — or is this an API that hasn't been onboarded yet?`;
  }

  if (type === "no-spec-available") {
    const f = results.find((r) => r.summary.startsWith("no-spec-available"))!;
    const name = String(f.args.name);
    let extra = "";
    // compound correction: another entity in the question that IS real (e.g. checkout)
    const other = results.find((r) => r.ok && r.tool === "getApi" && String(r.args.name) !== name);
    if (other) {
      const o = other.data as any;
      extra = ` Also note: the endpoint you mentioned belongs to **${o.name}** (${o.domain} domain, ${o.status}), not ${name}.`;
    }
    const api = ctx.catalog.get(name);
    const desc = api ? ` ${name} exists in the catalog (${api.domain}, ${api.status}, owner ${api.owner}) but` : ` ${name}`;
    return `I can't hand you that spec —${desc} no OpenAPI spec file is available for it (only ${ctx.specs.size} of the ${ctx.catalog.apis.length} catalog APIs have specs).${extra} Want the catalog metadata for ${name} instead?`;
  }

  const body = await llm.synthesize(question, plan, results);
  const assumptionNote = plan.assumptions.length ? `\n\n_Assumptions: ${plan.assumptions.join(" ")}_` : "";
  return body + assumptionNote;
}

function sourcesOf(results: ToolResult[]): string[] {
  const out = new Set<string>();
  for (const r of results) {
    if (r.tool === "lintSpec") out.add("data/rubric.json"), out.add("data/specs/");
    else out.add("data/catalog.json");
  }
  return [...out];
}
