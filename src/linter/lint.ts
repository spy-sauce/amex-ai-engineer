import type { LintReport, RuleResult } from "./types.js";
import { CHECKERS, loadRubric } from "./rules/index.js";

const WEIGHTS = { high: 3, medium: 2, low: 1 } as const;

export function computeScore(results: RuleResult[]): number {
  const applicable = results.filter((r) => r.applicable);
  if (!applicable.length) return 100;
  const num = applicable.reduce((s, r) => s + WEIGHTS[r.severity] * r.passRatio, 0);
  const den = applicable.reduce((s, r) => s + WEIGHTS[r.severity], 0);
  return Math.round((num / den) * 100);
}

export function lintSpec(name: string, spec: any): LintReport {
  const results: RuleResult[] = loadRubric().map((rule) => ({
    ruleId: rule.id,
    title: rule.title,
    severity: rule.severity,
    ...CHECKERS[rule.id](spec),
  }));
  return { spec: name, score: computeScore(results), results };
}
