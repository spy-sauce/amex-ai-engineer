import { describe, it, expect } from "vitest";
import { loadCatalog } from "../src/data/catalog.js";
import { loadSpecs } from "../src/data/specs.js";
import { MockLLMClient } from "../src/agent/mock.js";
import { Agent } from "../src/agent/agent.js";

const agent = new Agent(new MockLLMClient(), { catalog: loadCatalog(), specs: loadSpecs() });

describe("QA scenarios", () => {
  it("S01: production payment APIs — normalized, beta excluded, reading stated", async () => {
    const r = await agent.ask("Which payment APIs are production-ready?");
    expect(r.responseType).toBe("answer");
    expect(r.answer).toContain("payments-api");
    expect(r.answer).not.toMatch(/refunds-api(?!.*beta)/); // if mentioned, only as excluded-beta
    expect(r.assumptions.join(" ")).toMatch(/domain|tag/i); // states which reading it used
  });
  it("S02: dependents of ledger-api, direct vs transitive labeled", async () => {
    const r = await agent.ask("What depends on the ledger-api? I want to know what breaks if I take it down.");
    expect(r.responseType).toBe("answer");
    expect(r.answer).toMatch(/direct/i);
    expect(r.answer).toMatch(/transitive/i);
  });
  it("S03: external + no gateway → empty-result with predicate", async () => {
    const r = await agent.ask("Which APIs are exposed externally but not behind a gateway?");
    expect(r.responseType).toBe("empty-result");
    expect(r.answer).toMatch(/none/i);
    expect(r.answer).toContain("tag=external");
  });
  it("S04: deprecated-but-depended-on → empty-result", async () => {
    const r = await agent.ask("Which deprecated APIs are still being depended on by active APIs?");
    expect(r.responseType).toBe("empty-result");
    expect(r.answer).toMatch(/none/i);
  });
  it("S05: SMS-on-ship feature → composes relevant APIs", async () => {
    const r = await agent.ask("I'm building a feature that sends a customer an SMS when their order ships. Which APIs do I need?");
    expect(r.responseType).toBe("answer");
    for (const n of ["orders-api", "shipping-api", "notifications-api"])
      expect(r.answer).toContain(n);
  });
});

describe("assess scenarios", () => {
  it("S06: inventory-api concrete fixes, no false security findings", async () => {
    const r = await agent.ask("What's wrong with the inventory-api spec? Give me concrete fixes.");
    expect(r.responseType).toBe("answer");
    expect(r.answer).toContain("DOC-01");
    expect(r.answer).not.toContain("SEC-01");
  });
  it("S07: shipping-api security problems — all three SEC rules", async () => {
    const r = await agent.ask("Does the shipping-api spec have any security problems?");
    expect(r.responseType).toBe("answer");
    for (const id of ["SEC-01", "SEC-02", "SEC-03"]) expect(r.answer).toContain(id);
  });
  it("S08: rank all specs", async () => {
    const r = await agent.ask("Rank all the specs from best to worst quality.");
    expect(r.responseType).toBe("answer");
    expect((r.answer.match(/\/100/g) ?? []).length).toBe(10);
  });
});

describe("ambiguous scenarios", () => {
  it("S09: billing API doesn't exist → unknown-entity + suggestions + clarifying question", async () => {
    const r = await agent.ask("Is the billing API any good?");
    expect(r.responseType).toBe("unknown-entity");
    expect(r.answer).toMatch(/\?/); // asks a clarifying question
    expect(r.answer).toMatch(/invoicing|subscriptions|dunning|payments/);
  });
  it("S10: search-api has no spec AND checkout is a different API", async () => {
    const r = await agent.ask("Give me the spec for the search service so I can call its checkout endpoint.");
    expect(r.responseType).toBe("no-spec-available");
    expect(r.answer).toContain("search-api");
    expect(r.answer).toContain("checkout-api");
  });
});

describe("generalization (anti-overfitting)", () => {
  it("paraphrase of S02 still routes to dependents", async () => {
    const r = await agent.ask("If we shut down ledger-api, what's the blast radius?");
    expect(r.responseType).toBe("answer");
    expect(r.answer).toContain("payments-api");
  });
  it("paraphrase of S07 still routes to assess", async () => {
    const r = await agent.ask("Audit shipping-api for auth issues");
    expect(r.answer).toContain("SEC-01");
  });
  it("unknown API in any phrasing → unknown-entity", async () => {
    const r = await agent.ask("Show me the warehouse-robot-api");
    expect(r.responseType).toBe("unknown-entity");
  });
});
