import Fastify from "fastify";
try { process.loadEnvFile(); } catch { /* no .env — mock LLM unless ANTHROPIC_API_KEY is exported */ }
import { loadCatalog } from "./data/catalog.js";
import { loadSpecs } from "./data/specs.js";
import { lintSpec } from "./linter/lint.js";
import { Agent } from "./agent/agent.js";
import { createLLM } from "./agent/llm.js";

const app = Fastify({ logger: true });

const catalog = loadCatalog();
const specs = loadSpecs();
const agent = new Agent(await createLLM(), { catalog, specs });

app.get("/health", async () => ({ status: "ok", apis: catalog.apis.length, specs: specs.size }));

app.post<{ Body: { question?: string } }>("/ask", async (req, reply) => {
  const question = req.body?.question?.trim();
  if (!question) {
    return reply.code(400).send({ error: "Body must be JSON: { \"question\": \"...\" }" });
  }
  try {
    return await agent.ask(question);
  } catch (err) {
    req.log.error(err);
    return reply.code(500).send({ error: "Agent failed to answer", detail: String(err) });
  }
});

app.get<{ Params: { specName: string } }>("/assess/:specName", async (req, reply) => {
  const name = req.params.specName.toLowerCase().trim();
  const spec = specs.get(name);
  if (!spec) {
    const inCatalog = !!catalog.get(name);
    return reply.code(404).send({
      error: inCatalog
        ? `"${name}" is in the catalog but has no spec file`
        : `No API named "${name}"`,
      suggestions: inCatalog ? [] : catalog.suggest(name),
    });
  }
  return lintSpec(name, spec);
});

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";

app.listen({ port, host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
