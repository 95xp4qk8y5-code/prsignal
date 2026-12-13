import type { Severity, SignalReport, Verdict } from "../types.js";

export const STICKY_COMMENT_MARKER = "<!-- prsignal:report -->";

function mdVerdict(v: Verdict): string {
  switch (v) {
    case "HIGH_SIGNAL":
      return "✅ **HIGH SIGNAL**";
    case "EXEMPT":
      return "🛡️ **EXEMPT (Trusted Contributor)**";
    case "REVIEW_ADVISED":
      return "ℹ️ **REVIEW ADVISED**";
    case "NEEDS_ATTENTION":
      return "⚠️ **NEEDS ATTENTION**";
    case "HIGH_RISK":
      return "🛑 **HIGH RISK**";
  }
}

function mdSeverity(s: Severity): string {
  switch (s) {
    case "critical":
      return "🛑 `CRIT`";
    case "high":
      return "🔺 `HIGH`";
    case "warn":
      return "⚠️ `WARN`";
    case "info":
      return "ℹ️ `INFO`";
  }
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function formatMarkdown(report: SignalReport): string {
  const lines: string[] = [
    STICKY_COMMENT_MARKER,
    `### PR Signal Report — ${mdVerdict(report.verdict)} (\`${report.score}/100\`)`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Files Changed | \`${report.stats.filesChanged}\` (\`+${report.stats.additions}\` / \`-${report.stats.deletions}\`) |`,
    `| Executable Signal Density | \`${Math.round(report.stats.signalDensity * 100)}%\` (\`${report.stats.codeAdditions}\` code / \`${report.stats.commentOrBlankAdditions}\` comment-or-blank lines) |`,
    `| Test Files Updated | \`${report.stats.testFilesChanged}\` |`,
    `| Policy Mode | \`${report.mode}\` |`,
    `| Deterministic Runtime | \`${report.durationMs}ms\` (zero LLM calls) |`,
  ];

  if (report.exempt) {
    lines.push("");
    lines.push(`> 🛡️ **Trusted Contributor Exemption:** ${report.exemptReason ?? "Allowlisted"}`);
    return lines.join("\n");
  }

  if (report.findings.length === 0) {
    lines.push("");
    lines.push("> ✅ No test-weakening, supply-chain, phantom-path, or duplication signals detected.");
  } else {
    lines.push("");
    lines.push(`#### Findings (${report.findings.length})`);
    lines.push("");
    lines.push("| Severity | Rule | Location | Details |");
    lines.push("| --- | --- | --- | --- |");
    for (const f of report.findings) {
      const loc = f.file
        ? f.line
          ? `\`${f.file}:${f.line}\``
          : `\`${f.file}\``
        : "`(diff)`";
      const detail = f.evidence
        ? `${escapeCell(f.message)}<br><sub>Evidence: \`${escapeCell(f.evidence)}\`</sub>`
        : escapeCell(f.message);
      lines.push(`| ${mdSeverity(f.severity)} | \`${f.ruleId}\` | ${loc} | ${detail} |`);
    }
  }

  if (report.duplicates.length > 0) {
    lines.push("");
    lines.push("#### Similar Open PRs / Patches");
    for (const dup of report.duplicates.slice(0, 5)) {
      const pct = Math.round(dup.similarity * 100);
      const label = dup.url ? `[${dup.id}](${dup.url})` : `\`${dup.id}\``;
      lines.push(`- ${label}${dup.title ? ` — ${dup.title}` : ""}: **${pct}%** normalized token similarity`);
    }
  }

  lines.push("");
  lines.push(
    "<sub>Generated deterministically by [prsignal](https://github.com/95xp4qk8y5-code/prsignal) — anti-slop, not anti-AI.</sub>"
  );
  return lines.join("\n");
}
