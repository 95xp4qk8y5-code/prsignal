import type { DiffFile, Finding } from "../types.js";
import { truncateEvidence } from "./helpers.js";

const CI_WORKFLOW_RE =
  /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|\.github\/actions\/|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|Jenkinsfile|\.husky\/[^/]+)$/i;

const AGENT_CONFIG_RE =
  /(^|\/)(AGENTS\.md|CLAUDE\.md|SKILL\.md|\.cursorrules|\.cursor\/rules\/|\.windsurfrules|\.mcp\.json|mcp\.json|\.codex\/|\.claude\/settings(?:\.local)?\.json)$/i;

const PKG_HOOK_KEY_RE =
  /"(?:preinstall|install|postinstall|prepare|prepublish|prepublishOnly|prepack)"\s*:/;

const REMOTE_PIPE_EXEC_RE =
  /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|python3?|node|pwsh)\b/i;

const BASE64_PIPE_EXEC_RE =
  /\bbase64\s+(?:-d|--decode)\b[^\n|]{0,120}\|\s*(?:sh|bash|zsh|python3?|node)\b/i;

interface HiddenCharMatch {
  codeHex: string;
  name: string;
}

/**
 * Detect Trojan Source BiDi overrides, zero-width steganography, and Unicode Tag block
 * characters (U+E0000..U+E007F) commonly abused for invisible prompt injection.
 */
export function findHiddenUnicode(text: string): HiddenCharMatch[] {
  const found = new Map<string, HiddenCharMatch>();
  let idx = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    let name: string | null = null;
    if (
      (cp >= 0x202a && cp <= 0x202e) ||
      (cp >= 0x2066 && cp <= 0x2069) ||
      cp === 0x200e ||
      cp === 0x200f ||
      cp === 0x061c
    ) {
      name = "BiDi control (Trojan Source)";
    } else if (
      cp === 0x200b ||
      cp === 0x200c ||
      cp === 0x200d ||
      cp === 0x2060 ||
      (cp === 0xfeff && idx > 0)
    ) {
      name = "Zero-width invisible char";
    } else if (cp >= 0xe0000 && cp <= 0xe007f) {
      name = "Unicode Tag (invisible payload)";
    }
    if (name) {
      const codeHex = `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
      if (!found.has(codeHex)) {
        found.set(codeHex, { codeHex, name });
      }
    }
    idx++;
  }
  return [...found.values()];
}

export function runRiskSurfaceRules(files: DiffFile[]): Finding[] {
  const findings: Finding[] = [];

  for (const file of files) {
    const normalized = file.path.replace(/\\/g, "/");

    if (CI_WORKFLOW_RE.test(normalized)) {
      findings.push({
        ruleId: "ci-workflow-modified",
        category: "supply-chain",
        severity: "high",
        title: "CI/CD or Git hook workflow modified",
        message: `${normalized} was ${file.status}. Workflow and hook changes can execute arbitrary code in CI or developer machines.`,
        file: normalized,
        line: file.hunks[0]?.newStart,
        penalty: 15,
      });
    }

    if (AGENT_CONFIG_RE.test(normalized)) {
      findings.push({
        ruleId: "agent-config-modified",
        category: "supply-chain",
        severity: "high",
        title: "AI coding agent instruction or MCP config modified",
        message: `${normalized} was ${file.status}. Verify no indirect prompt injection or unauthorized MCP server was introduced.`,
        file: normalized,
        line: file.hunks[0]?.newStart,
        penalty: 14,
      });
    }

    if (file.isBinary) continue;

    const isPackageJson = /(^|\/)package\.json$/i.test(normalized);
    const isBuildScript = /(^|\/)(build\.rs|setup\.py)$/i.test(normalized);

    if (isBuildScript && file.status === "added") {
      findings.push({
        ruleId: "package-hook-modified",
        category: "supply-chain",
        severity: "high",
        title: "Build-time execution script added",
        message: `New build script ${normalized} executes arbitrary code during package build/install.`,
        file: normalized,
        line: file.hunks[0]?.newStart,
        penalty: 15,
      });
    }

    let hiddenUnicodeCount = 0;
    let firstHiddenLine: number | undefined;
    let firstHiddenDesc = "";

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        const text = line.content;

        if (isPackageJson && PKG_HOOK_KEY_RE.test(text)) {
          findings.push({
            ruleId: "package-hook-modified",
            category: "supply-chain",
            severity: "critical",
            title: "npm install/lifecycle hook modified",
            message: `Lifecycle script added or modified in ${normalized}. Install hooks execute automatically on npm install.`,
            file: normalized,
            line: line.newLine ?? undefined,
            evidence: truncateEvidence(text),
            penalty: 25,
          });
        }

        if (REMOTE_PIPE_EXEC_RE.test(text) || BASE64_PIPE_EXEC_RE.test(text)) {
          findings.push({
            ruleId: "remote-pipe-exec",
            category: "supply-chain",
            severity: "critical",
            title: "Remote or obfuscated pipe-to-shell execution",
            message: `Detected curl/wget/base64 piped directly to a shell or interpreter in ${normalized}.`,
            file: normalized,
            line: line.newLine ?? undefined,
            evidence: truncateEvidence(text),
            penalty: 28,
          });
        }

        const hidden = findHiddenUnicode(text);
        if (hidden.length > 0) {
          hiddenUnicodeCount++;
          if (firstHiddenLine === undefined) {
            firstHiddenLine = line.newLine ?? undefined;
            firstHiddenDesc = hidden
              .map((h) => `${h.codeHex} (${h.name})`)
              .join(", ");
          }
        }
      }
    }

    if (hiddenUnicodeCount > 0) {
      findings.push({
        ruleId: "hidden-unicode",
        category: "supply-chain",
        severity: "critical",
        title: "Invisible or BiDi Unicode characters detected",
        message: `Found hidden Unicode on ${hiddenUnicodeCount} added line(s) in ${normalized}: ${firstHiddenDesc}.`,
        file: normalized,
        line: firstHiddenLine,
        evidence: firstHiddenDesc,
        penalty: 30,
      });
    }
  }

  return findings;
}
