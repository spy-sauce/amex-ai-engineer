import type { CheckOutcome, Violation } from "../types.js";
import { operations, schemaProperties } from "../walk.js";

function ratio(pass: number, total: number): number {
  return total === 0 ? 1 : pass / total;
}

export function doc01(spec: any): CheckOutcome {
  const ops = operations(spec);
  if (!ops.length) return { applicable: false, passRatio: 0, violations: [] };
  const violations: Violation[] = [];
  let pass = 0;
  for (const { path, method, op } of ops) {
    const ok = !!op.summary?.trim() && !!op.description?.trim();
    if (ok) pass++;
    else violations.push({
      location: `${method.toUpperCase()} ${path}`,
      message: `Missing ${!op.summary?.trim() ? "summary" : ""}${!op.summary?.trim() && !op.description?.trim() ? " and " : ""}${!op.description?.trim() ? "description" : ""}`,
      fix: `Add a one-line summary and a fuller description to ${method.toUpperCase()} ${path}.`,
    });
  }
  return { applicable: true, passRatio: ratio(pass, ops.length), violations };
}

export function doc02(spec: any): CheckOutcome {
  const violations: Violation[] = [];
  let total = 0, pass = 0;
  for (const { path, method, op } of operations(spec)) {
    for (const p of op.parameters ?? []) {
      total++;
      if (p.description?.trim()) pass++;
      else violations.push({
        location: `${method.toUpperCase()} ${path} param "${p.name}"`,
        message: `Parameter "${p.name}" has no description`,
        fix: `Describe what "${p.name}" does and its accepted values.`,
      });
    }
  }
  for (const [schema, prop, obj] of schemaProperties(spec)) {
    total++;
    if (obj?.description?.trim()) pass++;
    else violations.push({
      location: `components.schemas.${schema}.${prop}`,
      message: `Property "${prop}" has no description`,
      fix: `Add a description to "${prop}" in schema "${schema}".`,
    });
  }
  if (total === 0) return { applicable: false, passRatio: 0, violations: [] };
  return { applicable: true, passRatio: ratio(pass, total), violations };
}

export function doc03(spec: any): CheckOutcome {
  const violations: Violation[] = [];
  let total = 0, pass = 0;
  const hasExample = (media: any) =>
    media?.example !== undefined || media?.examples !== undefined ||
    media?.schema?.example !== undefined;
  for (const { path, method, op } of operations(spec)) {
    if (op.requestBody?.content) {
      total++;
      const ok = Object.values<any>(op.requestBody.content).some(hasExample);
      if (ok) pass++;
      else violations.push({
        location: `${method.toUpperCase()} ${path} requestBody`,
        message: "Request body has no example",
        fix: `Add an example payload to the request body of ${method.toUpperCase()} ${path}.`,
      });
    }
    for (const [code, resp] of Object.entries<any>(op.responses ?? {})) {
      if (!code.startsWith("2") || !resp?.content) continue;
      total++;
      const ok = Object.values<any>(resp.content).some(hasExample);
      if (ok) pass++;
      else violations.push({
        location: `${method.toUpperCase()} ${path} → ${code}`,
        message: `2xx response ${code} has no example`,
        fix: `Add a sample response body to ${code} of ${method.toUpperCase()} ${path}.`,
      });
    }
  }
  if (total === 0) return { applicable: false, passRatio: 0, violations: [] };
  return { applicable: true, passRatio: ratio(pass, total), violations };
}
