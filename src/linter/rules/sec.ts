import type { CheckOutcome, Violation } from "../types.js";
import { operations } from "../walk.js";

export function sec01(spec: any): CheckOutcome {
  const schemes = spec?.components?.securitySchemes ?? {};
  const ok = Object.keys(schemes).length > 0;
  return {
    applicable: true,
    passRatio: ok ? 1 : 0,
    violations: ok ? [] : [{
      location: "components.securitySchemes",
      message: "No security schemes defined",
      fix: "Declare at least one scheme, e.g. bearerAuth (http/bearer) or oauth2.",
    }],
  };
}

export function sec02(spec: any): CheckOutcome {
  const ops = operations(spec);
  if (!ops.length) return { applicable: false, passRatio: 0, violations: [] };
  const globalSec = Array.isArray(spec?.security) && spec.security.length > 0;
  const violations: Violation[] = [];
  let pass = 0;
  for (const { path, method, op } of ops) {
    const opSec = Array.isArray(op.security) && op.security.length > 0;
    const explicitlyPublic = Array.isArray(op.security) && op.security.length === 0;
    if (globalSec || opSec || explicitlyPublic) pass++;
    else violations.push({
      location: `${method.toUpperCase()} ${path}`,
      message: "Operation has no security requirement and no global security exists",
      fix: `Add root-level \`security\` or a per-operation requirement to ${method.toUpperCase()} ${path}; use \`security: []\` only for intentionally public endpoints.`,
    });
  }
  return { applicable: true, passRatio: pass / ops.length, violations };
}

const SECRET_RE = /(sk_(live|test)_[A-Za-z0-9]{8,}|eyJ[A-Za-z0-9_-]{20,}|Bearer\s+[A-Za-z0-9._\-]{16,}|AKIA[0-9A-Z]{16})/;

export function sec03(spec: any): CheckOutcome {
  const violations: Violation[] = [];
  let total = 0, pass = 0;
  for (const [i, s] of (spec?.servers ?? []).entries()) {
    total++;
    if (String(s?.url ?? "").startsWith("https://")) pass++;
    else violations.push({
      location: `servers[${i}]`,
      message: `Server URL is not HTTPS: ${s?.url} (http:// transport)`,
      fix: `Change servers[${i}].url to https://.`,
    });
  }
  // one aggregate check: no secret-looking strings anywhere in the document
  total++;
  const m = JSON.stringify(spec).match(SECRET_RE);
  if (!m) pass++;
  else violations.push({
    location: "examples",
    message: `Example contains a live-looking credential: "${m[0].slice(0, 24)}…"`,
    fix: "Replace with an obviously fake placeholder (e.g. sk_test_xxx / <token>).",
  });
  return { applicable: true, passRatio: pass / total, violations };
}
