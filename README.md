# Take-Home: API Catalog Assistant

Build a system that helps developers interact intelligently with an API catalog.

You have a starter Fastify server and a `data/` directory with everything the assistant should reason over. 

## The problem

You are given:

1. **An API catalog** — [`data/catalog.json`](data/catalog.json), 60 synthetic APIs with fields: `name`, `domain`, `status`, `tags`, `endpoints`, `onboardedDate`, `owner`, `dependencies`, `protocol`, `gateway`.
2. **10 OpenAPI specs** — [`data/specs/`](data/specs/), of varying quality. Some are well documented; some are missing descriptions, have inconsistent naming, or lack security schemes. Each file is named after the API it describes (e.g. `payments-api.yaml`), so it cross-references the catalog.
3. **A quality rubric** — [`data/rubric.json`](data/rubric.json), 12 rules across 4 categories, each with a severity weight.
4. **10 user scenarios** — [`data/scenarios.json`](data/scenarios.json), things a developer might ask or want to do with this catalog.


## What the solution should do

1. **Answer natural-language questions** about the catalog — e.g. *"Which payment APIs are production-ready?"*
2. **Assess the quality of a spec** against the rubric and suggest concrete improvements.
3. **Handle ambiguous or underspecified requests** gracefully.


## Deliverables

1. **A working system** — runnable, with instructions.
2. **Results against the 10 scenarios**
3. **A decision log** — what you built, what alternatives you considered, and why you chose this.
4. **A failure analysis** — where your system breaks, why, and what you'd do about it.
5. **A scaling plan** — how do you scale with thousands of APIs and hundreds of specs?


## Submission

- **Time limit:** This take-home must be completed within **1 day** of receipt.
- **How to submit:** Push your solution to a public GitHub repository and share the link.


## Solution

### Architecture

A tool-calling agent over deterministic tools, exposed through one universal NL endpoint (`POST /ask`). The LLM (deterministic mock by default; Claude via `ANTHROPIC_API_KEY`) never computes facts — it classifies intent, extracts entities, selects tools, and synthesizes prose from tool output. All data operations (filtering, graph traversal, spec linting) are deterministic, typed, and independently unit-tested.

```
POST /ask ──► Agent loop ──► LLMClient (Mock default / Anthropic via API key)
                  │
                  ▼
             Toolbox: searchCatalog · getApi · getDependents · lintSpec
                  │
                  ▼
             Data layer: normalized catalog + dep graph + parsed specs
```

- **Data layer** (`src/data/`) — loads `data/catalog.json` at boot, normalizes dirty status casing, builds forward/reverse dependency adjacency maps, and YAML-parses the 10 specs in `data/specs/`, keyed by filename stem.
- **Linter** (`src/linter/`) — 12 checkers, one per rubric rule (`DOC-01..03`, `SEC-01..03`, `DES-01..03`, `CMP-01..03`), each returning applicability, a 0–1 pass ratio, and violations with concrete fixes and locations. Scoring is severity-weighted (`src/linter/lint.ts`): high=3, medium=2, low=1, `score = 100 × Σ(weight × passRatio) / Σ(weight of applicable rules)`, N/A rules excluded from the denominator.
- **Toolbox** (`src/tools/index.ts`) — 4 typed tools: `searchCatalog`, `getApi`, `getDependents`, `lintSpec`. Each returns a typed `ToolResult` with an `ok` flag and a machine-parseable `summary` used for response-type classification (`unknown-entity`, `no-spec-available`, etc.).
- **Agent** (`src/agent/`) — `LLMClient` interface (`plan()` → intent + tool calls; `synthesize()` → prose from tool results), implemented today by `MockLLMClient` (deterministic keyword/entity router, `src/agent/mock.ts`) and switched to `AnthropicClient` (`src/agent/anthropic.ts`) by `createLLM()` when `ANTHROPIC_API_KEY` is set. `Agent.ask()` (`src/agent/agent.ts`) runs the plan, executes tools, classifies the response into one of four types (`answer` / `empty-result` / `unknown-entity` / `no-spec-available`), and builds the final answer.
- **HTTP surface** (`src/server.ts`) — `POST /ask`, `GET /assess/:specName`, `GET /health`.
- **Scenario runner** (`src/scenarios/run.ts`) — runs all 10 scenarios from `data/scenarios.json` through the same agent path as HTTP and writes `results/scenarios.md` with prompt, response, tool trace, and a self-assessment per scenario.

### Quickstart

```bash
npm install
npm run dev          # tsx watch src/server.ts — starts the Fastify server on :3000
npm test              # vitest run — 49 tests, 4 suites
npm run scenarios     # runs all 10 scenarios, writes results/scenarios.md — 10/10 pass
```

Verified this session: `npm test` → `Test Files 4 passed (4)`, `Tests 49 passed (49)`. `npm run scenarios` → `Wrote results/scenarios.md — 10/10 pass`. `npm run typecheck` → clean, no output.

### Endpoints

**`GET /health`**

```bash
curl -s http://localhost:3000/health
```
```json
{"status":"ok","apis":60,"specs":10}
```

**`POST /ask`**

```bash
curl -s -X POST http://localhost:3000/ask \
  -H "Content-Type: application/json" \
  -d '{"question":"Which payment APIs are production-ready?"}'
```
```json
{
  "responseType": "answer",
  "answer": "Matching [domain=payments AND status=production] — 4 API(s):\n- **payments-api** (Payments, production, gateway: kong-prod)\n- **payouts-api** (Payments, production, gateway: kong-prod)\n- **ledger-api** (Payments, production, gateway: internal-mesh)\n- **fx-rates-api** (Payments, production, gateway: apigee-edge)\n\n_Assumptions: Read \"Payments\" as the Payments domain (a same-named tag also exists and pulls in other domains)._",
  "assumptions": ["Read \"Payments\" as the Payments domain (a same-named tag also exists and pulls in other domains)."],
  "toolCalls": [{"tool": "searchCatalog", "args": {"status": "production", "domain": "Payments"}, "summary": "4 result(s) for [domain=payments AND status=production]"}],
  "sources": ["data/catalog.json"]
}
```

**`GET /assess/:specName`**

```bash
curl -s http://localhost:3000/assess/shipping-api
```
```json
{
  "spec": "shipping-api",
  "score": 61,
  "results": [
    {"ruleId": "DOC-01", "title": "Operations are documented", "severity": "medium", "applicable": true, "passRatio": 1, "violations": []},
    {"ruleId": "SEC-01", "title": "Security schemes are defined", "severity": "high", "applicable": true, "passRatio": 0, "violations": [{"location": "components.securitySchemes", "message": "No security schemes defined", "fix": "Declare at least one scheme, e.g. bearerAuth (http/bearer) or oauth2."}]}
  ]
}
```
(truncated — full report includes all 12 rules; see `results/scenarios.md` S07 for the rendered prose version.)

An unknown spec returns 404 with suggestions, observed live:

```bash
curl -s -i http://localhost:3000/assess/nonexistent-api
```
```
HTTP/1.1 404 Not Found
content-type: application/json; charset=utf-8

{"error":"No API named \"nonexistent-api\"","suggestions":["experiments-api","sessions-api","reviews-api","fleet-api","invoicing-api"]}
```

### Plugging in Anthropic

`createLLM()` (`src/agent/llm.ts`) checks `process.env.ANTHROPIC_API_KEY`: if set, it returns the Claude-backed `AnthropicClient`; otherwise the deterministic `MockLLMClient`. Both satisfy the same `LLMClient` contract, so no call sites change.

`AnthropicClient` (`src/agent/anthropic.ts`) is implemented with `@anthropic-ai/sdk` (default model `claude-opus-4-8`, override with `ANTHROPIC_MODEL`): `plan()` makes one tool-use round mapping the 4 toolbox tools (`searchCatalog`, `getApi`, `getDependents`, `lintSpec`) to Anthropic tool definitions with the catalog vocabulary in the system prompt; `synthesize()` makes a second turn that composes prose strictly grounded in the returned `ToolResult[]`. Facts still come only from the deterministic tools — the LLM plans and phrases.

To enable it: `cp .env.example .env`, put your key in `.env` (gitignored — never commit it), and start the server; `src/server.ts` and the scenario runner load `.env` natively via `process.loadEnvFile()`. All 49 tests and the 10/10 scenario run execute on the mock (no key, no network), so CI stays deterministic. Verified live: with no key the mock answers; with a key the Anthropic path is selected and API errors surface as honest 500s with detail rather than crashes.

### Repo layout

```
data/                    catalog.json, rubric.json, scenarios.json, specs/*.yaml
src/data/                catalog + spec loading, normalization, dependency graph
src/linter/              12 rubric checkers + scoring
src/tools/               typed toolbox (searchCatalog, getApi, getDependents, lintSpec)
src/agent/               LLMClient interface, MockLLMClient, AnthropicClient (Claude tool-use), Agent
src/scenarios/           scenario runner (writes results/scenarios.md)
src/server.ts            Fastify HTTP surface
test/                    vitest suites (catalog, linter, tools, agent)
results/scenarios.md     generated scenario output (10/10)
DECISIONS.md             decision log
FAILURE_ANALYSIS.md      known weaknesses and what I'd do about them
SCALING.md               scaling plan for thousands of APIs / hundreds of specs
```
