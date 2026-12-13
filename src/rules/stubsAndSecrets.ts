import type { DiffFile, Finding } from "../types.js";
import { isCommentOrBlankLine, isSourceFile, isTestFile, truncateEvidence } from "./helpers.js";

const STUB_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:todo|unimplemented)!\s*\(/, label: "Rust todo!()/unimplemented!() macro" },
  { re: /\braise\s+NotImplementedError\b/, label: "Python NotImplementedError stub" },
  { re: /throw\s+new\s+Error\s*\(\s*['"`](?:not\s+implemented|todo)['"`]\s*\)/i, label: "JS/TS 'not implemented' stub" },
  { re: /\bpanic!\s*\(\s*"[^"]*not\s+implemented[^"]*"\s*\)/i, label: "Rust panic!('not implemented') stub" },
  { re: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/, label: "Empty catch block swallowing errors" },
];

const SECRET_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/, label: "GitHub Personal Access Token" },
  { re: /\b(sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{24,})\b/, label: "OpenAI / API Secret Key" },
  { re: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/, label: "Anthropic API Key" },
  { re: /\b(AKIA[0-9A-Z]{16})\b/, label: "AWS Access Key ID" },
  { re: /(-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----)/, label: "Private Key Material" },
  { re: /\b(xox[baprs]-[0-9A-Za-z-]{20,})\b/, label: "Slack Token" },
];

function redactSecret(match: string): string {
  if (match.startsWith("-----BEGIN")) return "[PRIVATE KEY HEADER REDACTED]";
  if (match.length <= 10) return "[REDACTED]";
  return `${match.slice(0, 5)}...${match.slice(-3)} [REDACTED]`;
}

export function runStubsAndSecretsRules(files: DiffFile[]): Finding[] {
  const findings: Finding[] = [];

  for (const file of files) {
    if (file.isBinary) continue;
    const normalized = file.path.replace(/\\/g, "/");
    const src = isSourceFile(normalized);
    const testFile = isTestFile(normalized);

    let stubCount = 0;
    let firstStubLine: number | undefined;
    let firstStubLabel: string | undefined;
    let firstStubEvidence: string | undefined;

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        const text = line.content;

        // Always scan for accidentally committed credentials
        for (const pat of SECRET_PATTERNS) {
          const m = pat.re.exec(text);
          if (m && m[1]) {
            findings.push({
              ruleId: "hardcoded-secret",
              category: "supply-chain",
              severity: "critical",
              title: "Potential hardcoded secret detected",
              message: `Detected ${pat.label} in ${normalized}. Remove and rotate immediately.`,
              file: normalized,
              line: line.newLine ?? undefined,
              evidence: redactSecret(m[1]),
              penalty: 35,
            });
            break;
          }
        }

        if (src && !testFile && !isCommentOrBlankLine(text, normalized)) {
          for (const pat of STUB_PATTERNS) {
            if (pat.re.test(text)) {
              stubCount++;
              if (firstStubLine === undefined) {
                firstStubLine = line.newLine ?? undefined;
                firstStubLabel = pat.label;
                firstStubEvidence = truncateEvidence(text);
              }
              break;
            }
          }
        }
      }
    }

    if (stubCount > 0) {
      findings.push({
        ruleId: "hollow-stub-added",
        category: "code-completeness",
        severity: stubCount >= 3 ? "high" : "warn",
        title: "Unfinished stub or empty error handler added",
        message: `Added ${stubCount} hollow stub(s) in ${normalized} (e.g. ${firstStubLabel}).`,
        file: normalized,
        line: firstStubLine,
        evidence: firstStubEvidence,
        penalty: stubCount >= 3 ? 14 : 6,
      });
    }
  }

  return findings;
}
