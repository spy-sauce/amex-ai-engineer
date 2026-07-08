export interface Violation { location: string; message: string; fix: string }

export interface CheckOutcome {
  applicable: boolean;
  passRatio: number; // 0..1; fraction of checked units passing
  violations: Violation[];
}

export interface RuleResult extends CheckOutcome {
  ruleId: string;
  title: string;
  severity: "high" | "medium" | "low";
}

export interface LintReport { spec: string; score: number; results: RuleResult[] }
