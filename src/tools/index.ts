import type { Catalog } from "../data/catalog.js";
import type { SearchFilters } from "../data/types.js";
import { lintSpec as runLint } from "../linter/lint.js";

export interface ToolCall {
  tool: "searchCatalog" | "getApi" | "getDependents" | "lintSpec";
  args: Record<string, unknown>;
}

export interface ToolResult {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  data: unknown;
  summary: string;
}

export interface ToolContext { catalog: Catalog; specs: Map<string, any> }

export function executeTool(call: ToolCall, ctx: ToolContext): ToolResult {
  const { tool, args } = call;
  const base = { tool, args };
  const name = String(args.name ?? "").toLowerCase().trim();

  if (tool === "searchCatalog") {
    const { predicate, results } = ctx.catalog.search(args as SearchFilters);
    return { ...base, ok: true, data: { predicate, results },
      summary: `${results.length} result(s) for [${predicate}]` };
  }

  if (tool === "getApi") {
    const api = ctx.catalog.get(name);
    if (!api) return { ...base, ok: false,
      data: { suggestions: ctx.catalog.suggest(name) },
      summary: `unknown-entity: no API named "${name}" in the catalog` };
    return { ...base, ok: true, data: api, summary: `found ${api.name}` };
  }

  if (tool === "getDependents") {
    if (!ctx.catalog.get(name)) return { ...base, ok: false,
      data: { suggestions: ctx.catalog.suggest(name) },
      summary: `unknown-entity: no API named "${name}"` };
    const direct = ctx.catalog.directDependents(name);
    const transitive = ctx.catalog.transitiveDependents(name);
    return { ...base, ok: true, data: { direct, transitive },
      summary: `${direct.length} direct, ${transitive.length} total dependents of ${name}` };
  }

  if (tool === "lintSpec") {
    if (name === "all") {
      const reports = [...ctx.specs.entries()]
        .map(([n, s]) => runLint(n, s))
        .sort((a, b) => b.score - a.score);
      return { ...base, ok: true, data: reports, summary: `ranked ${reports.length} specs` };
    }
    const spec = ctx.specs.get(name);
    if (spec) {
      const report = runLint(name, spec);
      return { ...base, ok: true, data: report, summary: `${name} scored ${report.score}/100` };
    }
    if (ctx.catalog.get(name)) return { ...base, ok: false, data: { name },
      summary: `no-spec-available: "${name}" is in the catalog but has no spec file (only ${ctx.specs.size} of ${ctx.catalog.apis.length} APIs do)` };
    return { ...base, ok: false, data: { suggestions: ctx.catalog.suggest(name) },
      summary: `unknown-entity: no API named "${name}"` };
  }

  return { ...base, ok: false, data: null, summary: `unknown tool "${tool}"` };
}
