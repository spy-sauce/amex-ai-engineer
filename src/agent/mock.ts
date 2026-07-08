import type { LLMClient, AgentPlan, PlannerContext } from "./llm.js";
import type { ToolCall, ToolResult } from "../tools/index.js";

/**
 * Deterministic stand-in for an LLM. General-purpose by construction:
 * intent = keyword-signal scoring, entities = n-gram match against the real
 * catalog vocabulary in PlannerContext. It never branches on full prompts.
 */
export class MockLLMClient implements LLMClient {
  async plan(question: string, ctx: PlannerContext): Promise<AgentPlan> {
    const q = question.toLowerCase();
    const entities = extractEntities(q, ctx);
    const assumptions: string[] = [];

    // ---- intent signals -------------------------------------------------
    const wantsRank = /\brank|best to worst|worst to best|compare all\b/.test(q);
    const wantsAssess =
      /\b(spec|quality|wrong with|problems?|issues?|fixes|assess|audit|any good|security|auth)\b/.test(q);
    const wantsDeps =
      /\bdepend|breaks?|blast radius|take (it|.*) down|shut (down|off)|impact|consumers?\b/.test(q);
    const wantsCompose = /\bbuilding|feature|how do i\b/.test(q);

    if (wantsRank && /\bspec/.test(q)) {
      return { intent: "rank", toolCalls: [{ tool: "lintSpec", args: { name: "all" } }], assumptions };
    }

    if (wantsDeps && entities.apis.length) {
      return {
        intent: "dependents",
        toolCalls: [{ tool: "getDependents", args: { name: entities.apis[0], mode: "transitive" } }],
        assumptions,
      };
    }

    if (wantsAssess && (entities.apis.length || entities.unknownApiPhrase)) {
      const target = entities.apis[0] ?? entities.unknownApiPhrase!;
      const calls: ToolCall[] = [
        { tool: "lintSpec", args: { name: target } },
        { tool: "getApi", args: { name: target } },
      ];
      // "spec for X so I can call its Y endpoint" — check any second entity too
      if (entities.apis[1]) calls.push({ tool: "getApi", args: { name: entities.apis[1] } });
      return { intent: "assess", toolCalls: calls, assumptions };
    }

    if (wantsCompose) {
      // capability search: one searchCatalog per content keyword that maps to catalog vocabulary
      const calls: ToolCall[] = [];
      for (const kw of capabilityKeywords(q, ctx)) {
        calls.push({ tool: "searchCatalog", args: { tag: kw } });
      }
      assumptions.push("Interpreted as a capability search over catalog tags for the feature's nouns/verbs.");
      return { intent: "compose", toolCalls: calls, assumptions };
    }

    if (entities.apis.length && !wantsDeps && !wantsAssess) {
      return { intent: "lookup", toolCalls: [{ tool: "getApi", args: { name: entities.apis[0] } }], assumptions };
    }
    if (entities.unknownApiPhrase) {
      return {
        intent: "lookup",
        toolCalls: [{ tool: "getApi", args: { name: entities.unknownApiPhrase } }],
        assumptions,
      };
    }

    // ---- structured search ----------------------------------------------
    const filters: Record<string, string> = {};
    const domain = ctx.domains.find((d) => wordMatch(q, d.toLowerCase()));
    const tag = ctx.tags.find((t) => wordMatch(q, t));
    if (/\bproduction[- ]ready|production\b/.test(q)) filters.status = "production";
    if (/\bdeprecated\b/.test(q)) filters.status = "deprecated";
    if (/\bbeta\b/.test(q)) filters.status = "beta";
    if (/\bexternal(ly)?\b/.test(q)) filters.tag = "external";
    else if (tag) filters.tag = tag;
    if (domain) {
      filters.domain = domain;
      if (filters.tag === domain.toLowerCase()) delete filters.tag;
      assumptions.push(`Read "${domain}" as the ${domain} domain (a same-named tag also exists and pulls in other domains).`);
    }
    if (/\bnot behind a gateway|no gateway|without a gateway\b/.test(q)) filters.gateway = "none";

    const calls: ToolCall[] = [{ tool: "searchCatalog", args: filters }];
    // "deprecated X still depended on" needs dependents of each deprecated API
    if (filters.status === "deprecated" && wantsDeps) {
      return { intent: "search", toolCalls: calls, assumptions }; // agent chains dependents per result
    }
    return { intent: "search", toolCalls: calls, assumptions };
  }

  async synthesize(question: string, plan: AgentPlan, results: ToolResult[]): Promise<string> {
    // Templates grounded strictly on tool output; the Agent decides responseType.
    const lines: string[] = [];
    for (const r of results) {
      lines.push(renderResult(plan.intent, r));
    }
    return lines.filter(Boolean).join("\n\n");
  }
}

// --- helpers ---------------------------------------------------------------

/** Whole-word match, tolerant of a trailing "s" on either side (payment ~ payments). */
function wordMatch(q: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}s?\\b`).test(q) || new RegExp(`\\b${escaped.replace(/s$/, "")}\\b`).test(q);
}

interface Entities { apis: string[]; unknownApiPhrase: string | null }

/** Match catalog API names in the question, tolerant of "-api" suffix and spaces. */
export function extractEntities(q: string, ctx: PlannerContext): Entities {
  const positions = new Map<string, number>();

  // 1. Direct match: does a real catalog name (or its stem, hyphenated or
  // spaced) appear as a whole word/phrase in the question? Try the longest
  // catalog names first so a multi-word stem ("fraud-detection") wins over a
  // shorter one that happens to be a prefix of it.
  const byLength = [...ctx.apiNames].sort((a, b) => b.length - a.length);
  for (const name of byLength) {
    const stem = name.replace(/-api$/, "");
    const variants = [name, stem, stem.replace(/-/g, " ")];
    let best = -1;
    for (const v of variants) {
      const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = q.match(new RegExp(`\\b${escaped}\\b`));
      if (!match || match.index === undefined) continue;
      // Reject a bare-stem match that is actually part of a longer unknown
      // compound like "warehouse-robot-api" — the stem "warehouse" matches,
      // but it's followed by another hyphen segment before "-api", so this
      // isn't really the catalog's warehouse-api being named.
      const tail = q.slice(match.index + match[0].length);
      if (v !== name && /^-[a-z]+-api\b/.test(tail)) continue;
      const head = q.slice(0, match.index);
      if (v !== name && /-[a-z]+-$/.test(head.slice(-20))) continue;
      if (best === -1 || match.index < best) best = match.index;
    }
    if (best >= 0) positions.set(name, best);
  }

  // 2. Unknown-entity detection: find "<word>[-\s]api|service" phrases whose
  // immediate preceding token(s) did NOT resolve to a real catalog name above.
  // Only the token(s) directly adjacent to "api"/"service" are considered —
  // this avoids grabbing unrelated earlier words in the sentence (e.g. "shut
  // down ledger-api" must not be read as the phrase "shut-down-ledger-api").
  let unknownApiPhrase: string | null = null;
  if (!positions.size) {
    const phraseRe = /\b([a-z]+(?:-[a-z]+)?)[\s-](?:api|service)\b/g;
    let m: RegExpExecArray | null;
    while ((m = phraseRe.exec(q)) !== null) {
      const stem = m[1];
      if (!ctx.apiNames.includes(`${stem}-api`)) {
        unknownApiPhrase = `${stem}-api`;
        break;
      }
    }
  }

  // order by where each entity appears in the question, so the API named
  // first (usually the subject of the sentence) is treated as the primary
  // target; ties broken by longest name.
  const apis = [...positions.entries()]
    .sort((a, b) => a[1] - b[1] || b[0].length - a[0].length)
    .map(([name]) => name);
  return { apis, unknownApiPhrase };
}

/** Map feature-description words onto real catalog tags. */
export function capabilityKeywords(q: string, ctx: PlannerContext): string[] {
  const SYNONYMS: Record<string, string[]> = {
    sms: ["sms", "notifications"],
    text: ["sms", "notifications"],
    notify: ["notifications"],
    notification: ["notifications"],
    email: ["email", "notifications"],
    order: ["orders"],
    orders: ["orders"],
    ship: ["shipping", "logistics"],
    ships: ["shipping", "logistics"],
    shipping: ["shipping", "logistics"],
    shipped: ["shipping", "logistics"],
    customer: ["customer", "customers"],
    payment: ["payments"],
    pay: ["payments"],
  };
  const found = new Set<string>();
  for (const word of q.replace(/[^a-z\s]/g, " ").split(/\s+/)) {
    for (const tag of SYNONYMS[word] ?? []) {
      if (ctx.tags.includes(tag)) found.add(tag);
    }
  }
  return [...found];
}

function renderResult(intent: string, r: ToolResult): string {
  if (!r.ok) return ""; // agent handles error taxonomy before synthesis
  const d = r.data as any;
  switch (r.tool) {
    case "searchCatalog": {
      if (!d.results.length) return `No APIs match [${d.predicate}].`;
      const rows = d.results.map(
        (a: any) => `- **${a.name}** (${a.domain}, ${a.status}, gateway: ${a.gateway ?? "none"})`
      );
      return `Matching [${d.predicate}] — ${d.results.length} API(s):\n${rows.join("\n")}`;
    }
    case "getApi":
      return `**${d.name}** — domain ${d.domain}, status ${d.status}, owner ${d.owner}, protocol ${d.protocol}, gateway ${d.gateway ?? "none"}. Depends on: ${d.dependencies.join(", ") || "nothing"}.`;
    case "getDependents": {
      const direct = d.direct as string[];
      const trans = (d.transitive as { name: string; depth: number }[]).filter((t) => t.depth > 1);
      let out = `Direct dependents (${direct.length}): ${direct.join(", ") || "none"}.`;
      out += trans.length
        ? `\nTransitive dependents (depth ≥ 2): ${trans.map((t) => `${t.name} (depth ${t.depth})`).join(", ")}.`
        : `\nNo further transitive dependents.`;
      return out;
    }
    case "lintSpec": {
      if (Array.isArray(d)) {
        return `Spec ranking (severity-weighted, N/A rules excluded):\n${d
          .map((rep: any, i: number) => `${i + 1}. **${rep.spec}** — ${rep.score}/100`)
          .join("\n")}`;
      }
      const failing = d.results.filter((x: any) => x.applicable && x.passRatio < 1);
      if (!failing.length) return `**${d.spec}** scores ${d.score}/100 with no failing rules.`;
      const details = failing.map((f: any) => {
        const fixes = f.violations
          .slice(0, 5)
          .map((v: any) => `    - ${v.location}: ${v.message}. Fix: ${v.fix}`)
          .join("\n");
        const more = f.violations.length > 5 ? `\n    - …and ${f.violations.length - 5} more` : "";
        return `- **${f.ruleId} ${f.title}** (${f.severity}, ${Math.round(f.passRatio * 100)}% passing)\n${fixes}${more}`;
      });
      return `**${d.spec}** scores ${d.score}/100. Failing rules:\n${details.join("\n")}`;
    }
  }
  return r.summary;
}
