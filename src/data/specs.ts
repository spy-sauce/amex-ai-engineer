import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, basename } from "node:path";
import { parse } from "yaml";

const DEFAULT_DIR = join(
  dirname(fileURLToPath(import.meta.url)), "..", "..", "data", "specs"
);

export function loadSpecs(dir: string = DEFAULT_DIR): Map<string, any> {
  const out = new Map<string, any>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))) {
    out.set(basename(f).replace(/\.ya?ml$/, ""), parse(readFileSync(join(dir, f), "utf8")));
  }
  return out;
}
