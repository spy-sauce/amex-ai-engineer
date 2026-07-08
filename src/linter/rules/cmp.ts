import type { CheckOutcome, Violation } from "../types.js";
import { operations, MUTATING } from "../walk.js";

export function cmp01(spec: any): CheckOutcome {
  const ops = operations(spec);
  if (!ops.length) return { applicable: false, passRatio: 0, violations: [] };
  const violations: Violation[] = [];
  let pass = 0;
  for (const { path, method, op } of ops) {
    const codes = Object.keys(op.responses ?? {});
    const has4xx = codes.some((c) => c.startsWith("4"));
    const has5xx = codes.some((c) => c.startsWith("5"));
    // assumption (documented in DECISIONS.md): mutating ops must declare 4xx AND 5xx
    const ok = MUTATING.has(method) ? has4xx && has5xx : has4xx;
    if (ok) pass++;
    else violations.push({
      location: `${method.toUpperCase()} ${path}`,
      message: MUTATING.has(method)
        ? `Mutating operation missing ${!has4xx ? "4xx" : ""}${!has4xx && !has5xx ? " and " : ""}${!has5xx ? "5xx" : ""} responses`
        : "No 4xx error response declared",
      fix: `Declare error responses (e.g. 400/404${MUTATING.has(method) ? " and 500" : ""}) on ${method.toUpperCase()} ${path}.`,
    });
  }
  return { applicable: true, passRatio: pass / ops.length, violations };
}

export function cmp02(spec: any): CheckOutcome {
  const violations: Violation[] = [];
  let total = 0, pass = 0;
  for (const { path, method, op } of operations(spec)) {
    for (const [code, resp] of Object.entries<any>(op.responses ?? {})) {
      if (!code.startsWith("2") || code === "204") continue;
      total++;
      const medias = Object.values<any>(resp?.content ?? {});
      const ok = medias.length > 0 && medias.every((m) => {
        const s = m?.schema;
        return s && (s.$ref || s.type !== undefined || s.properties || s.allOf || s.oneOf || s.anyOf || s.items);
      });
      if (ok) pass++;
      else violations.push({
        location: `${method.toUpperCase()} ${path} → ${code}`,
        message: "2xx response has no content schema (or an untyped placeholder)",
        fix: `Reference a schema ($ref or inline typed object) on ${code} of ${method.toUpperCase()} ${path}.`,
      });
    }
  }
  if (total === 0) return { applicable: false, passRatio: 0, violations: [] };
  return { applicable: true, passRatio: pass / total, violations };
}

export function cmp03(spec: any): CheckOutcome {
  const checks: [string, boolean][] = [
    ["info.title", !!spec?.info?.title],
    ["info.version", !!spec?.info?.version],
    ["info.contact", !!spec?.info?.contact],
    ["servers", Array.isArray(spec?.servers) && spec.servers.length > 0],
  ];
  const violations: Violation[] = checks
    .filter(([, ok]) => !ok)
    .map(([loc]) => ({
      location: loc,
      message: `${loc} is missing`,
      fix: `Add ${loc} to the spec metadata.`,
    }));
  return {
    applicable: true,
    passRatio: checks.filter(([, ok]) => ok).length / checks.length,
    violations,
  };
}
