import type { CheckOutcome, Violation } from "../types.js";
import { operations, schemaProperties } from "../walk.js";

const VERB_RE = /^(get|create|update|delete|list|fetch|set|do)[A-Z_-]?/;

export function des01(spec: any): CheckOutcome {
  const paths = Object.keys(spec?.paths ?? {});
  if (!paths.length) return { applicable: false, passRatio: 0, violations: [] };
  const violations: Violation[] = [];
  let pass = 0;
  for (const p of paths) {
    const problems: string[] = [];
    if (p.length > 1 && p.endsWith("/")) problems.push("trailing slash");
    for (const seg of p.split("/").filter(Boolean)) {
      if (seg.startsWith("{")) continue; // path param
      if (/[A-Z]/.test(seg)) problems.push(`non-lowercase segment "${seg}"`);
      if (seg.includes("_")) problems.push(`underscore in segment "${seg}"`);
      if (VERB_RE.test(seg)) problems.push(`verb in segment "${seg}"`);
    }
    if (!problems.length) pass++;
    else violations.push({
      location: p,
      message: problems.join("; "),
      fix: `Rename to lowercase, hyphenated, noun-based segments (e.g. /order-items).`,
    });
  }
  return { applicable: true, passRatio: pass / paths.length, violations };
}

const isCamel = (s: string) => /^[a-z][a-zA-Z0-9]*$/.test(s) && !s.includes("_");
const isSnake = (s: string) => /^[a-z][a-z0-9_]*$/.test(s) && s.includes("_");

export function des02(spec: any): CheckOutcome {
  const props = schemaProperties(spec);
  if (!props.length) return { applicable: false, passRatio: 0, violations: [] };
  const camel = props.filter(([, p]) => isCamel(p));
  const snake = props.filter(([, p]) => isSnake(p));
  const majority = camel.length >= snake.length ? "camelCase" : "snake_case";
  const minority = majority === "camelCase" ? snake : camel;
  const violations: Violation[] = minority.map(([schema, prop]) => ({
    location: `components.schemas.${schema}.${prop}`,
    message: `"${prop}" breaks the dominant ${majority} convention`,
    fix: `Rename "${prop}" to ${majority}.`,
  }));
  return { applicable: true, passRatio: (props.length - minority.length) / props.length, violations };
}

export function des03(spec: any): CheckOutcome {
  const ops = operations(spec);
  if (!ops.length) return { applicable: false, passRatio: 0, violations: [] };
  const seen = new Map<string, string>();
  const violations: Violation[] = [];
  let pass = 0;
  for (const { path, method, op } of ops) {
    const loc = `${method.toUpperCase()} ${path}`;
    if (!op.operationId) {
      violations.push({ location: loc, message: "Missing operationId", fix: `Add a unique operationId to ${loc}.` });
    } else if (seen.has(op.operationId)) {
      violations.push({
        location: loc,
        message: `Duplicate operationId "${op.operationId}" (also on ${seen.get(op.operationId)})`,
        fix: `Rename one of the duplicates to be unique.`,
      });
    } else {
      seen.set(op.operationId, loc);
      pass++;
    }
  }
  return { applicable: true, passRatio: pass / ops.length, violations };
}
