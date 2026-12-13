import { performance } from "node:perf_hooks";
import { isPathIgnored, mergeConfig } from "./config.js";
import { parseUnifiedDiff } from "./diff.js";
import { runDuplicatePrRules } from "./rules/duplicatePr.js";
import { detectRepoHasTests } from "./rules/helpers.js";
import { computeDiffStats, runNoiseRatioRules } from "./rules/noiseRatio.js";
import { runPhantomPathRules } from "./rules/phantomPaths.js";
import { runRiskSurfaceRules } from "./rules/riskSurface.js";
import { runStubsAndSecretsRules } from "./rules/stubsAndSecrets.js";
import { runTestWeakeningRules } from "./rules/testWeakening.js";
import type { AnalyzeOptions, Finding, Severity, SignalReport, Verdict } from "./types.js";

export const PRSIGNAL_VERSION = "0.1.0";

const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 0,
  high: 1,
  warn: 2,
  info: 3,
};

function computeVerdict(score: number, findings: Finding[]): Verdict {
  const hasCritical = findings.some((f) => f.severity === "critical");
  const highCount = findings.filter((f) => f.severity === "high").length;
  if (hasCritical || score < 50 || highCount >= 3) return "HIGH_RISK";
  if (score < 75 || highCount >= 1) return "NEEDS_ATTENTION";
  if (score < 92 || findings.length > 0) return "REVIEW_ADVISED";
  return "HIGH_SIGNAL";
}

export function shouldFailGate(report: SignalReport): boolean {
  if (report.exempt || report.mode !== "gate") return false;
  return report.findings.some(
    (f) => f.severity === "high" || f.severity === "critical"
  );
}

export function analyzeDiff(options: AnalyzeOptions): SignalReport {
  const start = performance.now();
  const config = mergeConfig(options.config);
  const allFiles = parseUnifiedDiff(options.diffText);
  const files = allFiles.filter((f) => !isPathIgnored(f.path, config.ignorePaths));
  const stats = computeDiffStats(files);

  const normalizedAuthor = options.author?.trim().toLowerCase();
  const isTrusted =
    Boolean(normalizedAuthor) &&
    config.trustedAuthors.some((a) => a.trim().toLowerCase() === normalizedAuthor);

  if (isTrusted) {
    return {
      version: PRSIGNAL_VERSION,
      mode: config.mode,
      score: 100,
      verdict: "EXEMPT",
      exempt: true,
      exemptReason: `Author "${options.author}" is in trustedAuthors allowlist.`,
      author: options.author,
      stats,
      findings: [],
      duplicates: [],
      durationMs: Number((performance.now() - start).toFixed(2)),
    };
  }

  const repoHasTests =
    options.repoHasTests ??
    (options.repoRoot ? detectRepoHasTests(options.repoRoot) : false);

  const rawFindings: Finding[] = [
    ...runTestWeakeningRules(files),
    ...runRiskSurfaceRules(files),
    ...runNoiseRatioRules(files, stats, config, repoHasTests),
    ...runPhantomPathRules(files, options.repoRoot),
    ...runStubsAndSecretsRules(files),
  ];

  const dupResult = runDuplicatePrRules(files, options.compareCandidates, config);
  rawFindings.push(...dupResult.findings);

  const disabled = new Set(config.disabledRules);
  const findings = rawFindings
    .filter((f) => !disabled.has(f.ruleId))
    .sort((a, b) => {
      const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
      if (sevDiff !== 0) return sevDiff;
      return (a.file ?? "").localeCompare(b.file ?? "");
    });

  // Cap penalty per ruleId so repeated occurrences don't unfairly zero out everything
  const penaltyByRule = new Map<string, number>();
  for (const f of findings) {
    const prev = penaltyByRule.get(f.ruleId) ?? 0;
    const cap = f.severity === "critical" ? 45 : 28;
    penaltyByRule.set(f.ruleId, Math.min(cap, prev + f.penalty));
  }

  let totalPenalty = 0;
  for (const p of penaltyByRule.values()) totalPenalty += p;
  const score = Math.max(0, Math.min(100, 100 - totalPenalty));
  const verdict = computeVerdict(score, findings);

  return {
    version: PRSIGNAL_VERSION,
    mode: config.mode,
    score,
    verdict,
    exempt: false,
    author: options.author,
    stats,
    findings,
    duplicates: dupResult.duplicates,
    durationMs: Number((performance.now() - start).toFixed(2)),
  };
}
