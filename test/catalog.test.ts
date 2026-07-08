import { describe, it, expect } from "vitest";
import { loadCatalog } from "../src/data/catalog.js";

const cat = loadCatalog();

describe("catalog normalization", () => {
  it("loads all 60 APIs", () => {
    expect(cat.apis).toHaveLength(60);
  });
  it("normalizes status casing (sessions-api is 'Production' in raw data)", () => {
    const s = cat.get("sessions-api")!;
    expect(s.status).toBe("production");
    expect(s.rawStatus).toBe("Production");
  });
  it("keeps development distinct from beta", () => {
    expect(cat.get("fleet-api")!.status).toBe("development");
  });
});

describe("dependency graph", () => {
  it("finds direct dependents of ledger-api", () => {
    const d = cat.directDependents("ledger-api");
    expect(d).toContain("payments-api");
    expect(d).toContain("payouts-api");
    expect(d).toContain("refunds-api");
  });
  it("transitive dependents include depth and reach beyond direct", () => {
    const t = cat.transitiveDependents("ledger-api");
    const names = t.map((x) => x.name);
    const direct = cat.directDependents("ledger-api");
    expect(names).toEqual(expect.arrayContaining(direct));
    expect(t.every((x) => x.depth >= 1)).toBe(true);
    // anything depending on payments-api is a transitive dependent of ledger-api
    const payDeps = cat.directDependents("payments-api");
    for (const p of payDeps) expect(names).toContain(p);
  });
});

describe("search", () => {
  it("filters by domain + status", () => {
    const { results } = cat.search({ domain: "payments", status: "production" });
    const names = results.map((r) => r.name);
    expect(names).toContain("payments-api");
    expect(names).not.toContain("refunds-api"); // beta
  });
  it("echoes its predicate", () => {
    const { predicate } = cat.search({ tag: "external", gateway: "none" });
    expect(predicate).toContain("tag=external");
    expect(predicate).toContain("gateway=none");
  });
  it("external + no gateway is genuinely empty (S03 ground truth)", () => {
    const { results } = cat.search({ tag: "external", gateway: "none" });
    expect(results).toHaveLength(0);
  });
  it("gateway=none matches null-gateway APIs", () => {
    const { results } = cat.search({ gateway: "none" });
    expect(results.length).toBeGreaterThan(0);
  });
});

describe("suggest", () => {
  it("suggests near matches for unknown names", () => {
    const s = cat.suggest("billing");
    expect(s.length).toBeGreaterThan(0);
    expect(s.length).toBeLessThanOrEqual(5);
  });
});
