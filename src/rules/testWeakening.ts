import type { DiffFile, Finding } from "../types.js";
import { isCommentOrBlankLine, isSourceFile, isTestFile, truncateEvidence } from "./helpers.js";

const TEST_SKIP_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:it|test|describe|suite)\.(?:skip|only|todo|fixme)\s*\(/, label: "JS/TS skipped or focused test" },
  { re: /\b(?:xit|xdescribe|fit|fdescribe)\s*\(/, label: "JS/TS xit/fit skipped or focused test" },
  { re: /@pytest\.mark\.(?:skip|skipif|xfail)\b/, label: "pytest skip/xfail marker" },
  { re: /@unittest\.skip(?:If|Unless)?\b/, label: "unittest skip decorator" },
  { re: /\bpytest\.skip\s*\(/, label: "pytest.skip() call" },
  { re: /#\[\s*ignore(?:\s*=|\s*\])/, label: "Rust #[ignore] test attribute" },
  { re: /\bt\.Skip(?:f|Now)?\s*\(/, label: "Go t.Skip() call" },
  { re: /@(?:Disabled|Ignore)\b/, label: "JVM @Disabled/@Ignore annotation" },
];

const ASSERTION_RE =
  /\b(?:assert(?:_eq|_ne|_matches)?!?|assertEqual|assertNotEqual|assertTrue|assertFalse|assertRaises|assertIn|assertIsNone|expect\s*\(|require\.[A-Z]\w*\s*\(|assert\.[A-Z]\w*\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|should\.)/;

const LINT_SUPPRESSION_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /eslint-disable(?:-next-line|-line)?\b/, label: "eslint-disable" },
  { re: /@ts-nocheck\b/, label: "@ts-nocheck" },
  { re: /@ts-ignore\b/, label: "@ts-ignore" },
  { re: /#\s*type:\s*ignore\b/, label: "Python type: ignore" },
  { re: /#\s*noqa\b/, label: "Python noqa" },
  { re: /\/\/\s*nolint\b/, label: "Go nolint" },
  { re: /#\[allow\((?:warnings|clippy::all|dead_code|unused)\)\]/, label: "Rust broad #[allow(...)]" },
  { re: /pragma:\s*no\s*cover\b|(?:istanbul|c8)\s+ignore\b/, label: "coverage ignore directive" },
];

const CONFIG_FILE_RE =
  /(^|\/)(tsconfig(?:\.[^/]+)?\.json|\.?eslintrc(?:\.[^/]+)?|eslint\.config\.[^/]+|biome\.json|pyproject\.toml|pytest\.ini|jest\.config\.[^/]+|vitest\.config\.[^/]+|\.golangci\.ya?ml|clippy\.toml)$/i;

const CONFIG_WEAKEN_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /"strict"\s*:\s*false\b/, label: "TypeScript strict mode disabled" },
  { re: /"noImplicitAny"\s*:\s*false\b/, label: "TypeScript noImplicitAny disabled" },
  { re: /"skipLibCheck"\s*:\s*true\b/, label: "TypeScript skipLibCheck enabled" },
  { re: /"enabled"\s*:\s*false\b/, label: "Linter rule/group disabled" },
  { re: /:\s*"off"\s*[,}\n]|:\s*0\s*[,}\n]/, label: "ESLint/linter rule turned off" },
  { re: /\bfail_under\s*=\s*0\b/, label: "Coverage fail_under lowered to 0" },
];

export function runTestWeakeningRules(files: DiffFile[]): Finding[] {
  const findings: Finding[] = [];

  for (const file of files) {
    if (file.isBinary) continue;

    const testFile = isTestFile(file.path);
    const sourceFile = isSourceFile(file.path);
    const configFile = CONFIG_FILE_RE.test(file.path);

    let addedAssertions = 0;
    let removedAssertions = 0;
    let firstRemovedAssertionLine: number | undefined;
    let firstRemovedAssertionText: string | undefined;

    let lintSuppressionsInFile = 0;
    let firstSuppressionLine: number | undefined;
    let firstSuppressionLabel: string | undefined;
    let firstSuppressionText: string | undefined;

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind === "add") {
          const text = line.content;
          const isComment = isCommentOrBlankLine(text, file.path);

          if (testFile && !isComment) {
            for (const pat of TEST_SKIP_PATTERNS) {
              if (pat.re.test(text)) {
                findings.push({
                  ruleId: "test-skip-added",
                  category: "test-integrity",
                  severity: "high",
                  title: "Skipped or isolated test introduced",
                  message: `Added ${pat.label} in ${file.path}. Skipping tests can mask regressions.`,
                  file: file.path,
                  line: line.newLine ?? undefined,
                  evidence: truncateEvidence(text),
                  penalty: 18,
                });
                break;
              }
            }
            if (ASSERTION_RE.test(text)) {
              addedAssertions++;
            }
          }

          if (sourceFile || testFile) {
            for (const pat of LINT_SUPPRESSION_PATTERNS) {
              if (pat.re.test(text)) {
                lintSuppressionsInFile++;
                if (firstSuppressionLine === undefined) {
                  firstSuppressionLine = line.newLine ?? undefined;
                  firstSuppressionLabel = pat.label;
                  firstSuppressionText = truncateEvidence(text);
                }
                break;
              }
            }
          }

          if (configFile) {
            for (const pat of CONFIG_WEAKEN_PATTERNS) {
              if (pat.re.test(text)) {
                findings.push({
                  ruleId: "config-weakened",
                  category: "test-integrity",
                  severity: "high",
                  title: "Quality or compiler check weakened",
                  message: `${pat.label} in ${file.path}. Verify this relaxation is intentional.`,
                  file: file.path,
                  line: line.newLine ?? undefined,
                  evidence: truncateEvidence(text),
                  penalty: 15,
                });
                break;
              }
            }
          }
        } else if (line.kind === "del" && testFile) {
          if (!isCommentOrBlankLine(line.content, file.path) && ASSERTION_RE.test(line.content)) {
            removedAssertions++;
            if (firstRemovedAssertionLine === undefined) {
              firstRemovedAssertionLine = line.oldLine ?? undefined;
              firstRemovedAssertionText = truncateEvidence(line.content);
            }
          }
        }
      }
    }

    if (
      testFile &&
      removedAssertions >= 2 &&
      removedAssertions > addedAssertions &&
      removedAssertions - addedAssertions >= 2
    ) {
      const net = removedAssertions - addedAssertions;
      findings.push({
        ruleId: "assertion-net-removed",
        category: "test-integrity",
        severity: net >= 4 || file.status === "deleted" ? "high" : "warn",
        title: "Net test assertions removed",
        message: `${file.path} removed ${removedAssertions} assertion(s) while adding ${addedAssertions} (net -${net}).`,
        file: file.path,
        line: firstRemovedAssertionLine,
        evidence: firstRemovedAssertionText,
        penalty: net >= 4 || file.status === "deleted" ? 16 : 8,
      });
    }

    if (lintSuppressionsInFile >= 2 || (lintSuppressionsInFile === 1 && firstSuppressionLabel === "@ts-nocheck")) {
      findings.push({
        ruleId: "lint-suppression-added",
        category: "test-integrity",
        severity: firstSuppressionLabel === "@ts-nocheck" ? "high" : "warn",
        title: "Static check suppression added",
        message: `Added ${lintSuppressionsInFile} lint/type/coverage suppression directive(s) in ${file.path} (e.g. ${firstSuppressionLabel}).`,
        file: file.path,
        line: firstSuppressionLine,
        evidence: firstSuppressionText,
        penalty: firstSuppressionLabel === "@ts-nocheck" ? 14 : 6,
      });
    }
  }

  return findings;
}
