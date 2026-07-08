import { describe, it, expect } from "vitest";
import { loadSpecs } from "../src/data/specs.js";
import { lintSpec, computeScore } from "../src/linter/lint.js";
import type { RuleResult } from "../src/linter/types.js";

const specs = loadSpecs();
const get = (name: string) => lintSpec(name, specs.get(name)!);
const rule = (r: ReturnType<typeof get>, id: string) =>
  r.results.find((x) => x.ruleId === id)!;

describe("spec loading", () => {
  it("loads all 10 specs keyed by stem", () => {
    expect(specs.size).toBe(10);
    expect(specs.has("payments-api")).toBe(true);
  });
});

describe("shipping-api ground truth (S07)", () => {
  const r = get("shipping-api");
  it("fails SEC-01: no securitySchemes", () => {
    expect(rule(r, "SEC-01").passRatio).toBe(0);
  });
  it("fails SEC-02: no security anywhere", () => {
    expect(rule(r, "SEC-02").passRatio).toBe(0);
  });
  it("fails SEC-03: http:// production server, with location", () => {
    const res = rule(r, "SEC-03");
    expect(res.passRatio).toBeLessThan(1);
    expect(res.violations.some((v) => v.message.includes("http://"))).toBe(true);
  });
});

describe("inventory-api ground truth (S06)", () => {
  const r = get("inventory-api");
  it("fails DOC-01: summaries but no operation descriptions", () => {
    expect(rule(r, "DOC-01").passRatio).toBe(0);
  });
  it("fails DOC-02: undescribed params incl. warehouseId", () => {
    const res = rule(r, "DOC-02");
    expect(res.passRatio).toBeLessThan(1);
    expect(res.violations.some((v) => v.location.includes("warehouseId"))).toBe(true);
  });
  it("fails DOC-03: no examples", () => {
    expect(rule(r, "DOC-03").passRatio).toBe(0);
  });
  it("fails CMP-03: no info.contact", () => {
    expect(rule(r, "CMP-03").passRatio).toBeLessThan(1);
  });
  it("PASSES SEC-01 and SEC-02 (negative control: global bearerAuth)", () => {
    expect(rule(r, "SEC-01").passRatio).toBe(1);
    expect(rule(r, "SEC-02").passRatio).toBe(1);
  });
});

describe("notifications-api ground truth (DES-01/02/03)", () => {
  const r = get("notifications-api");
  it("fails DES-01: verb-in-path and underscore segments", () => {
    const res = rule(r, "DES-01");
    expect(res.passRatio).toBeLessThan(1);
    expect(res.violations.some((v) => v.location === "/sendNotification")).toBe(true);
    expect(res.violations.some((v) => v.location === "/notification_templates")).toBe(true);
    expect(res.violations.some((v) => v.location === "/notifications/{id}/delivery_status")).toBe(true);
  });
  it("fails DES-02: snake_case properties break the dominant camelCase convention", () => {
    const res = rule(r, "DES-02");
    expect(res.passRatio).toBeLessThan(1);
    expect(res.violations.some((v) => v.location.endsWith("template_id"))).toBe(true);
    expect(res.violations.some((v) => v.location.endsWith("created_at"))).toBe(true);
  });
  it("fails DES-03: missing operationId and a duplicate operationId", () => {
    const res = rule(r, "DES-03");
    expect(res.passRatio).toBeLessThan(1);
    expect(res.violations.some((v) => v.location === "GET /notifications/{id}"
      && v.message.includes("Missing operationId"))).toBe(true);
    expect(res.violations.some((v) => v.location === "POST /notification_templates"
      && v.message.includes("Duplicate operationId"))).toBe(true);
  });
});

describe("analytics-events-api ground truth (CMP-01/02)", () => {
  const r = get("analytics-events-api");
  it("fails CMP-01: no operation declares any 4xx/5xx response", () => {
    const res = rule(r, "CMP-01");
    expect(res.passRatio).toBe(0);
    expect(res.violations.length).toBe(4);
  });
  it("fails CMP-02: untyped/missing 2xx schemas on 3 of 4 responses", () => {
    const res = rule(r, "CMP-02");
    expect(res.passRatio).toBe(0.25);
    expect(res.violations.some((v) => v.location === "POST /events → 202")).toBe(true);
    expect(res.violations.some((v) => v.location === "POST /events/batch → 200")).toBe(true);
    expect(res.violations.some((v) => v.location === "GET /events/query → 200")).toBe(true);
  });
});

describe("scoring", () => {
  it("weights high=3 med=2 low=1 and excludes N/A from denominator", () => {
    const results: RuleResult[] = [
      { ruleId: "A", title: "", severity: "high", applicable: true, passRatio: 1, violations: [] },
      { ruleId: "B", title: "", severity: "low", applicable: true, passRatio: 0, violations: [] },
      { ruleId: "C", title: "", severity: "medium", applicable: false, passRatio: 0, violations: [] },
    ];
    // (3*1 + 1*0) / (3+1) = 0.75
    expect(computeScore(results)).toBe(75);
  });
  it("scores every spec in [0,100] and shipping < inventory is not assumed — just bounded", () => {
    for (const name of specs.keys()) {
      const s = get(name).score;
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(100);
    }
  });
});
