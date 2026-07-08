import { describe, it, expect } from "vitest";
import { loadCatalog } from "../src/data/catalog.js";
import { loadSpecs } from "../src/data/specs.js";
import { executeTool, type ToolContext } from "../src/tools/index.js";

const ctx: ToolContext = { catalog: loadCatalog(), specs: loadSpecs() };

describe("searchCatalog", () => {
  it("returns results and predicate", () => {
    const r = executeTool({ tool: "searchCatalog", args: { domain: "payments", status: "production" } }, ctx);
    expect(r.ok).toBe(true);
    expect((r.data as any).predicate).toContain("domain=payments");
    expect((r.data as any).results.length).toBeGreaterThan(0);
  });
  it("empty result keeps ok=true with predicate echoed (S03)", () => {
    const r = executeTool({ tool: "searchCatalog", args: { tag: "external", gateway: "none" } }, ctx);
    expect(r.ok).toBe(true);
    expect((r.data as any).results).toHaveLength(0);
    expect(r.summary).toContain("0 result");
  });
});

describe("getApi", () => {
  it("unknown entity returns suggestions", () => {
    const r = executeTool({ tool: "getApi", args: { name: "billing-api" } }, ctx);
    expect(r.ok).toBe(false);
    expect(r.summary).toMatch(/^unknown-entity/);
    expect(((r.data as any).suggestions as string[]).length).toBeGreaterThan(0);
  });
});

describe("getDependents", () => {
  it("transitive mode returns depth-labeled entries", () => {
    const r = executeTool({ tool: "getDependents", args: { name: "ledger-api", mode: "transitive" } }, ctx);
    expect(r.ok).toBe(true);
    expect((r.data as any).transitive.every((x: any) => x.depth >= 1)).toBe(true);
  });
  it("mixed-case name still resolves real dependents (regression)", () => {
    const lower = executeTool({ tool: "getDependents", args: { name: "ledger-api" } }, ctx);
    const mixed = executeTool({ tool: "getDependents", args: { name: "Ledger-API" } }, ctx);
    expect(mixed.ok).toBe(true);
    expect((mixed.data as any).direct.length).toBeGreaterThan(0);
    expect((mixed.data as any).direct).toEqual((lower.data as any).direct);
  });
});

describe("lintSpec tool", () => {
  it("lints one spec", () => {
    const r = executeTool({ tool: "lintSpec", args: { name: "shipping-api" } }, ctx);
    expect(r.ok).toBe(true);
    expect((r.data as any).score).toBeLessThan(100);
  });
  it("ranks all specs when name=all", () => {
    const r = executeTool({ tool: "lintSpec", args: { name: "all" } }, ctx);
    const reports = r.data as any[];
    expect(reports).toHaveLength(10);
    for (let i = 1; i < reports.length; i++)
      expect(reports[i - 1].score).toBeGreaterThanOrEqual(reports[i].score);
  });
  it("API in catalog but no spec file → no-spec-available (S10 half)", () => {
    const r = executeTool({ tool: "lintSpec", args: { name: "search-api" } }, ctx);
    expect(r.ok).toBe(false);
    expect(r.summary).toMatch(/^no-spec-available/);
  });
  it("API not in catalog at all → unknown-entity", () => {
    const r = executeTool({ tool: "lintSpec", args: { name: "billing-api" } }, ctx);
    expect(r.ok).toBe(false);
    expect(r.summary).toMatch(/^unknown-entity/);
  });
  it("mixed-case name still finds the spec file (regression)", () => {
    const r = executeTool({ tool: "lintSpec", args: { name: "Shipping-API" } }, ctx);
    expect(r.ok).toBe(true);
    expect((r.data as any).score).toBeLessThan(100);
  });
});
