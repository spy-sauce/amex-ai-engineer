# Decision Log

## 1. Tool-calling agent over deterministic tools

**Chosen:** an LLM (mock now, Anthropic-shaped later) that plans (selects tools + args) and synthesizes (turns `ToolResult[]` into prose), with all facts computed by typed, tested, deterministic code in `src/data/`, `src/linter/`, `src/tools/`.

**Alternatives considered:**
- **Intent-router-only, no LLM at all.** Rejected: it collapses into the same regex-router work the mock already does, but with no seam to swap in a real model for the parts that genuinely need language understanding — paraphrase tolerance, multi-entity questions, synthesis into prose. The task explicitly asks for a system that "helps developers interact intelligently," which reads as a language interface, not a fixed command set.
- **RAG (embed catalog + specs, retrieve, let the LLM answer from context).** Rejected as the wrong tool for this data shape. The catalog is 60 structured rows with exact fields (`domain`, `status`, `gateway`, `dependencies`) — questions like "which deprecated APIs are still depended on" need an exact graph traversal and an exact count, not a similarity-ranked chunk of nearby text. Embedding structured rows and hoping retrieval surfaces the right subset is strictly worse than filtering/graph-walking with typed code, and it introduces a hallucination surface where none is needed. RAG is the right tool once free-text discovery over descriptions matters at scale — see SCALING.md item 3.

## 2. MockLLM-first with an `LLMClient` interface

**Chosen:** `LLMClient` (`plan()` / `synthesize()`, `src/agent/llm.ts`) implemented today by `MockLLMClient` (`src/agent/mock.ts`), a deterministic keyword/entity router; `AnthropicClient` (`src/agent/anthropic.ts`) is a Claude-backed implementation (tool-use planning + grounded synthesis via `@anthropic-ai/sdk`), switched in by `createLLM()` when `ANTHROPIC_API_KEY` is set (post-review addition; originally shipped as a conforming stub).

**Why:** no Anthropic key was available at build time. Beyond that constraint, determinism is a real testability win: 49 unit/integration tests and all 10 scenarios run with zero network calls, zero nondeterminism, and reproducible CI. The interface is the actual seam — swapping in a real client changes one environment variable and one file (`anthropic.ts`), not any call site in `agent.ts` or `server.ts`.

**Alternatives considered:** shipping a live Anthropic integration and skipping the mock — rejected, since a live LLM in a submission graded elsewhere or without a key would leave the grader unable to run anything. The mock guarantees the deliverable runs standalone (all tests/scenarios pass with no key and no network); the Anthropic client, added after the initial cut behind the same seam, is exercised only when a key is present.

## 3. Scoring formula: severity-weighted, N/A excluded from the denominator

**Chosen** (`src/linter/lint.ts`):
```
weights: high = 3, medium = 2, low = 1
score = 100 × Σ(weight × passRatio) / Σ(weight of applicable rules)
```
N/A rules (e.g. a checker whose precondition doesn't apply to a given spec — no operations, no schema properties) are excluded from both numerator and denominator, not counted as automatic passes or fails.

**Why this is an assumption, not a spec fact:** `data/rubric.json` names three severities (high/medium/low) per rule but assigns no numeric weight or aggregation formula. Someone had to pick numbers. 3/2/1 is the simplest monotonic mapping that preserves severity ordering.

**Alternatives considered:**
- **Binary pass/fail per rule** (rule passes only if every operation/property passes) instead of a continuous pass ratio. Rejected: it produces unstable rankings — a spec missing one description out of 40 params scores identically to one missing all 40, and the fix list can't be prioritized by how broken a rule actually is. The pass-ratio approach (S06, S07 in `results/scenarios.md`) reports "84% passing" style output, which is more actionable and ranks specs more sensibly (S08: 10 specs spread 59–96, not clustered at pass/fail extremes).
- **Counting N/A as a pass** (inflates specs that simply have fewer applicable surfaces) or **as a fail** (penalizes specs for rules that structurally don't apply to them). Both distort rankings for reasons unrelated to quality; excluding N/A from the denominator was the only option that doesn't reward or punish a spec for its shape.

## 4. CMP-01 interpretation: mutating ops require 4xx AND 5xx

**Chosen** (`src/linter/rules/cmp.ts:14`): `MUTATING.has(method) ? has4xx && has5xx : has4xx` — non-mutating operations need only a 4xx; POST/PUT/PATCH/DELETE need both a 4xx and a 5xx declared.

**Why:** the rubric's CMP-01 description says mutating operations must declare "relevant client and server error responses" — plural, both classes named. Read literally, a mutating endpoint is not "relevant client and server error"-complete with only a 400.

**Alternatives considered:** requiring only 4xx for every operation (simpler, matches the read-only-endpoint rule). Rejected: it ignores the rubric's explicit "and server" language for mutating ops, and server-side failure modes (partial writes, downstream timeouts) are exactly the case where documenting a 5xx matters most.

## 5. Domain-vs-tag reading for "payment APIs" (S01)

**Chosen:** "payment APIs" in S01 is read as `domain = Payments`, not `tag = payments`. The catalog has both a `Payments` domain and a `payments` tag that appears on APIs outside that domain, so the two readings return different result sets.

**Why domain:** "payment APIs" most naturally reads as "APIs that belong to the payments area of the system," which is what `domain` encodes; `tag` is a looser, multi-valued label that a payments-adjacent API (e.g. something tagged `payments` for billing-adjacency but living in another domain) could also carry.

**How it's surfaced, not hidden:** this is a genuine ambiguity, so the agent states its reading in the `assumptions` array and inline in the answer (`mock.ts:79`): *"Read 'Payments' as the Payments domain (a same-named tag also exists and pulls in other domains)."* The user can see the exact interpretation and correct it if they meant the tag.

## 6. Response taxonomy: `empty-result` ≠ `unknown-entity` ≠ `no-spec-available`

**Chosen:** four distinct response types (`answer`, `empty-result`, `unknown-entity`, `no-spec-available`), classified in `src/agent/agent.ts:classify()` from tool-result shape, not inferred from prose.

**Why:** these are semantically different failures and conflating them produces either false confidence or false alarm:
- `empty-result` — the query was valid and well-formed, it just matched nothing (S03: no external API lacks a gateway; S04: no deprecated API has active dependents). The honest answer states the exact predicate applied (`searchCatalog` always echoes it) so the user can audit what was actually checked and knows the system isn't guessing.
- `unknown-entity` — the named thing doesn't exist in the catalog at all (S09: no `billing-api`). Response includes nearest-name/tag suggestions (`Catalog.suggest`, edit-distance + token overlap) and a clarifying question, rather than either fabricating an answer or returning a bare 404.
- `no-spec-available` — the entity exists in the catalog but has no OpenAPI spec file (only 10 of 60 do). This is different from "doesn't exist" and different from "exists but has zero findings" — conflating it with `unknown-entity` would tell a user a real, catalogued API doesn't exist, which is worse than useless.

**Alternative considered:** a single generic "no result" response type covering all three. Rejected: an agent that can't tell a user "your filter matched nothing" from "that API doesn't exist" from "that API exists but I have no spec for it" is not meaningfully more trustworthy than one that hallucinates — the failure modes look identical from outside until you inspect the tool trace.

## 7. No vector search / no DB / no separate rank tool

**Chosen:** in-memory arrays and maps (`Catalog` class, plain JS `Map`s for specs), linear scan for search and filter, adjacency-map BFS for dependency traversal, and no standalone "rank" tool — ranking is `lintSpec("all")` sorted by score, reusing the single-spec lint path.

**Why:** at 60 catalog entries and 10 specs, every one of these operations is sub-millisecond in memory; a database, index, or separate ranking code path would add moving parts (schema migrations, connection handling, cache invalidation) with no corresponding benefit at this scale. This is YAGNI, not an oversight — SCALING.md names the exact point (~10⁵ edges, hundreds of specs) where each of these choices stops holding and what replaces it.
