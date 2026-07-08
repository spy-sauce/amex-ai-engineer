import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { CatalogApi, SearchFilters } from "./types.js";

const DEFAULT_PATH = join(
  dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "catalog.json"
);

export class Catalog {
  readonly apis: CatalogApi[];
  private byName = new Map<string, CatalogApi>();
  private reverse = new Map<string, string[]>();

  constructor(apis: CatalogApi[]) {
    this.apis = apis;
    for (const a of apis) this.byName.set(a.name, a);
    for (const a of apis) {
      for (const dep of a.dependencies) {
        if (!this.reverse.has(dep)) this.reverse.set(dep, []);
        this.reverse.get(dep)!.push(a.name);
      }
    }
  }

  get(name: string): CatalogApi | undefined {
    return this.byName.get(name.toLowerCase().trim());
  }

  directDependents(name: string): string[] {
    return this.reverse.get(name) ?? [];
  }

  transitiveDependents(name: string): { name: string; depth: number }[] {
    const seen = new Map<string, number>();
    let frontier = [name];
    let depth = 0;
    while (frontier.length) {
      depth++;
      const next: string[] = [];
      for (const n of frontier) {
        for (const dep of this.directDependents(n)) {
          if (!seen.has(dep)) {
            seen.set(dep, depth);
            next.push(dep);
          }
        }
      }
      frontier = next;
    }
    return [...seen.entries()].map(([n, d]) => ({ name: n, depth: d }));
  }

  search(filters: SearchFilters): { predicate: string; results: CatalogApi[] } {
    const parts: string[] = [];
    let results = this.apis;
    if (filters.domain) {
      const d = filters.domain.toLowerCase();
      parts.push(`domain=${d}`);
      results = results.filter((a) => a.domain.toLowerCase() === d);
    }
    if (filters.status) {
      const s = filters.status.toLowerCase();
      parts.push(`status=${s}`);
      results = results.filter((a) => a.status === s);
    }
    if (filters.tag) {
      const t = filters.tag.toLowerCase();
      parts.push(`tag=${t}`);
      results = results.filter((a) => a.tags.includes(t));
    }
    if (filters.protocol) {
      const p = filters.protocol.toLowerCase();
      parts.push(`protocol=${p}`);
      results = results.filter((a) => a.protocol.toLowerCase() === p);
    }
    if (filters.gateway) {
      const g = filters.gateway.toLowerCase();
      parts.push(`gateway=${g}`);
      results = g === "none"
        ? results.filter((a) => a.gateway == null)
        : results.filter((a) => (a.gateway ?? "").toLowerCase() === g);
    }
    if (filters.text) {
      const t = filters.text.toLowerCase();
      parts.push(`name~"${t}"`);
      results = results.filter((a) => a.name.includes(t));
    }
    return { predicate: parts.join(" AND ") || "ALL", results };
  }

  /** Nearest-name suggestions for an unknown query, by token overlap then edit distance. */
  suggest(query: string, limit = 5): string[] {
    const q = query.toLowerCase().replace(/[-_\s]+/g, " ").trim();
    const qTokens = new Set(q.split(" "));
    const scored = this.apis.map((a) => {
      const nameTokens = a.name.replace(/-/g, " ").split(" ");
      const overlap = nameTokens.filter((t) => qTokens.has(t)).length;
      // also credit tag matches ("billing" tag exists even though billing-api doesn't)
      const tagHit = a.tags.some((t) => qTokens.has(t)) ? 1 : 0;
      const dist = levenshtein(q.replace(/ /g, "-"), a.name);
      return { name: a.name, score: overlap * 10 + tagHit * 5 - dist * 0.1 };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.name);
  }
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
  return dp[a.length][b.length];
}

export function loadCatalog(path: string = DEFAULT_PATH): Catalog {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  const apis: CatalogApi[] = raw.apis.map((a: Record<string, unknown>) => ({
    name: String(a.name).toLowerCase().trim(),
    domain: String(a.domain),
    status: String(a.status).toLowerCase().trim(),
    rawStatus: String(a.status),
    tags: (a.tags as string[]) ?? [],
    endpoints: Number(a.endpoints ?? 0),
    onboardedDate: String(a.onboardedDate ?? ""),
    owner: String(a.owner ?? ""),
    dependencies: (a.dependencies as string[]) ?? [],
    protocol: String(a.protocol ?? ""),
    gateway: a.gateway == null ? null : String(a.gateway),
  }));
  return new Catalog(apis);
}
