import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { CheckOutcome } from "../types.js";
import { doc01, doc02, doc03 } from "./doc.js";
import { sec01, sec02, sec03 } from "./sec.js";
import { des01, des02, des03 } from "./des.js";
import { cmp01, cmp02, cmp03 } from "./cmp.js";

const RUBRIC_PATH = join(
  dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "data", "rubric.json"
);

export const CHECKERS: Record<string, (spec: any) => CheckOutcome> = {
  "DOC-01": doc01, "DOC-02": doc02, "DOC-03": doc03,
  "SEC-01": sec01, "SEC-02": sec02, "SEC-03": sec03,
  "DES-01": des01, "DES-02": des02, "DES-03": des03,
  "CMP-01": cmp01, "CMP-02": cmp02, "CMP-03": cmp03,
};

export interface RubricRule { id: string; title: string; severity: "high" | "medium" | "low"; description: string }

export function loadRubric(): RubricRule[] {
  const rubric = JSON.parse(readFileSync(RUBRIC_PATH, "utf8"));
  return rubric.categories.flatMap((c: any) => c.rules);
}
