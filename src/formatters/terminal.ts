import type { Severity, SignalReport, Verdict } from "../types.js";

function useAnsi(noColor?: boolean): boolean {
  if (noColor || process.env.NO_COLOR !== undefined) return false;
  return Boolean(process.stdout.isTTY);
}

function paint(text: string, code: string, ansi: boolean): string {
  return ansi ? `\x1b[${code}m${text}\x1b[0m` : text;
}

function severityBadge(sev: Severity, ansi: boolean): string {
  switch (sev) {
    case "critical":
      return paint("[CRIT]", "1;31", ansi);
    case "high":
      return paint("[HIGH]", "31", ansi);
    case "warn":
      return paint("[WARN]", "33", ansi);
    case "info":
      return paint("[INFO]", "36", ansi);
  }
}

function verdictBadge(verdict: Verdict, ansi: boolean): string {
  switch (verdict) {
    case "HIGH_SIGNAL":
      return paint("[OK] HIGH SIGNAL", "1;32", ansi);
    case "EXEMPT":
      return paint("[EXEMPT] TRUSTED CONTRIBUTOR", "1;36", ansi);
    case "REVIEW_ADVISED":
      return paint("[INFO] REVIEW ADVISED", "1;36", ansi);
    case "NEEDS_ATTENTION":
      return paint("[WARN] NEEDS ATTENTION", "1;33", ansi);
    case "HIGH_RISK":
      return paint("[RISK] HIGH RISK", "1;31", ansi);
  }
}

export function formatTerminal(report: SignalReport, opts?: { noColor?: boolean }): string {
  const ansi = useAnsi(opts?.noColor);
  const lines: string[] = [];

  lines.push(
    `${paint("prsignal", "1", ansi)} v${report.version}  ${verdictBadge(report.verdict, ansi)}  Score: ${paint(`${report.score}/100`, "1", ansi)}  (${report.durationMs}ms)`
  );
  lines.push(
    `Files: ${report.stats.filesChanged}  Lines: +${report.stats.additions} / -${report.stats.deletions}  Code Density: ${Math.round(report.stats.signalDensity * 100)}%  Tests Touched: ${report.stats.testFilesChanged}  Mode: ${report.mode}`
  );

  if (report.exempt) {
    lines.push("");
    lines.push(`[EXEMPT] ${report.exemptReason ?? "Trusted contributor"}`);
    return lines.join("\n");
  }

  if (report.findings.length === 0) {
    lines.push("");
    lines.push("[OK] No deterministic risk or slop signals detected.");
    return lines.join("\n");
  }

  lines.push("");
  lines.push(`Findings (${report.findings.length}):`);
  for (const f of report.findings) {
    const loc = f.file ? (f.line ? `${f.file}:${f.line}` : f.file) : "(diff)";
    lines.push(
      `  ${severityBadge(f.severity, ansi)} (${f.ruleId}) ${f.title} — ${loc}`
    );
    lines.push(`         ${f.message}`);
    if (f.evidence) {
      lines.push(`         Evidence: ${f.evidence}`);
    }
  }

  if (report.duplicates.length > 0) {
    lines.push("");
    lines.push("Similar PRs / Patches:");
    for (const d of report.duplicates.slice(0, 5)) {
      const pct = Math.round(d.similarity * 100);
      lines.push(
        `  - ${d.id}${d.title ? ` (${d.title})` : ""}: ${pct}% normalized token similarity`
      );
    }
  }

  return lines.join("\n");
}
