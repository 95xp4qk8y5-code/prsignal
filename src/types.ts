export type Severity = "info" | "warn" | "high" | "critical";

export type PolicyMode = "advisory" | "gate";

export type Verdict =
  | "HIGH_SIGNAL"
  | "REVIEW_ADVISED"
  | "NEEDS_ATTENTION"
  | "HIGH_RISK"
  | "EXEMPT";

export type RuleId =
  | "test-skip-added"
  | "assertion-net-removed"
  | "lint-suppression-added"
  | "config-weakened"
  | "ci-workflow-modified"
  | "package-hook-modified"
  | "agent-config-modified"
  | "remote-pipe-exec"
  | "hidden-unicode"
  | "comment-noise-inflation"
  | "scattershot-diff"
  | "untested-large-addition"
  | "phantom-path"
  | "hollow-stub-added"
  | "hardcoded-secret"
  | "duplicate-pr";

export interface DiffLine {
  kind: "add" | "del" | "context";
  content: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  lines: DiffLine[];
}

export interface DiffFile {
  oldPath: string;
  newPath: string;
  path: string;
  status: "added" | "deleted" | "modified" | "renamed";
  isBinary: boolean;
  additions: number;
  deletions: number;
  hunks: DiffHunk[];
}

export interface Finding {
  ruleId: RuleId;
  category:
    | "test-integrity"
    | "supply-chain"
    | "signal-density"
    | "reference-integrity"
    | "code-completeness"
    | "duplication";
  severity: Severity;
  title: string;
  message: string;
  file?: string;
  line?: number;
  evidence?: string;
  penalty: number;
}

export interface DiffStats {
  filesChanged: number;
  additions: number;
  deletions: number;
  codeAdditions: number;
  commentOrBlankAdditions: number;
  testFilesChanged: number;
  sourceFilesChanged: number;
  docFilesChanged: number;
  topLevelDirs: string[];
  signalDensity: number;
}

export interface DuplicateCandidate {
  id: string;
  title?: string;
  url?: string;
  diffText: string;
}

export interface DuplicateMatch {
  id: string;
  title?: string;
  url?: string;
  similarity: number;
}

export interface SignalReport {
  version: string;
  mode: PolicyMode;
  score: number;
  verdict: Verdict;
  exempt: boolean;
  exemptReason?: string;
  author?: string;
  stats: DiffStats;
  findings: Finding[];
  duplicates: DuplicateMatch[];
  durationMs: number;
}

export interface PrSignalConfig {
  mode: PolicyMode;
  trustedAuthors: string[];
  ignorePaths: string[];
  disabledRules: RuleId[];
  thresholds: {
    minLinesForNoiseCheck: number;
    maxNoiseRatio: number;
    maxTopLevelDirs: number;
    minFilesForScattershot: number;
    minCodeLinesForUntested: number;
    duplicateSimilarityWarn: number;
    duplicateSimilarityHigh: number;
  };
}

export interface AnalyzeOptions {
  diffText: string;
  repoRoot?: string;
  author?: string;
  config?: Partial<PrSignalConfig>;
  compareCandidates?: DuplicateCandidate[];
  repoHasTests?: boolean;
}

export interface RuleMetadata {
  id: RuleId;
  category: Finding["category"];
  defaultSeverity: Severity;
  description: string;
}
