import type { DiffFile, DiffStats, Finding, PrSignalConfig } from "../types.js";
import { isCommentOrBlankLine, isDocFile, isSourceFile, isTestFile } from "./helpers.js";

export function computeDiffStats(files: DiffFile[]): DiffStats {
  let additions = 0;
  let deletions = 0;
  let codeAdditions = 0;
  let commentOrBlankAdditions = 0;
  let testFilesChanged = 0;
  let sourceFilesChanged = 0;
  let docFilesChanged = 0;
  const topDirs = new Set<string>();

  for (const file of files) {
    additions += file.additions;
    deletions += file.deletions;

    const normalized = file.path.replace(/\\/g, "/").replace(/^\.\//, "");
    const slashIdx = normalized.indexOf("/");
    topDirs.add(slashIdx === -1 ? "(root)" : normalized.slice(0, slashIdx));

    const testFile = isTestFile(normalized);
    const docFile = isDocFile(normalized);
    const srcFile = isSourceFile(normalized);

    if (testFile) testFilesChanged++;
    else if (docFile) docFilesChanged++;
    else if (srcFile) sourceFilesChanged++;

    if (file.isBinary) continue;

    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        if (docFile) {
          if (line.content.trim().length > 0) {
            codeAdditions++;
          } else {
            commentOrBlankAdditions++;
          }
        } else if (isCommentOrBlankLine(line.content, normalized)) {
          commentOrBlankAdditions++;
        } else {
          codeAdditions++;
        }
      }
    }
  }

  const totalNonBinaryAdds = codeAdditions + commentOrBlankAdditions;
  const signalDensity =
    totalNonBinaryAdds === 0
      ? 1
      : Number((codeAdditions / totalNonBinaryAdds).toFixed(3));

  return {
    filesChanged: files.length,
    additions,
    deletions,
    codeAdditions,
    commentOrBlankAdditions,
    testFilesChanged,
    sourceFilesChanged,
    docFilesChanged,
    topLevelDirs: [...topDirs].sort(),
    signalDensity,
  };
}

export function runNoiseRatioRules(
  files: DiffFile[],
  stats: DiffStats,
  config: PrSignalConfig,
  repoHasTests: boolean
): Finding[] {
  const findings: Finding[] = [];

  // Calculate comment/blank noise only across non-doc source files
  let srcTotalAdds = 0;
  let srcNoiseAdds = 0;
  let nonTestSrcCodeAdds = 0;

  for (const file of files) {
    if (file.isBinary || isDocFile(file.path) || !isSourceFile(file.path)) continue;
    const testFile = isTestFile(file.path);
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        srcTotalAdds++;
        if (isCommentOrBlankLine(line.content, file.path)) {
          srcNoiseAdds++;
        } else if (!testFile) {
          nonTestSrcCodeAdds++;
        }
      }
    }
  }

  if (srcTotalAdds >= config.thresholds.minLinesForNoiseCheck) {
    const noiseRatio = srcNoiseAdds / srcTotalAdds;
    if (noiseRatio >= config.thresholds.maxNoiseRatio) {
      const pct = Math.round(noiseRatio * 100);
      findings.push({
        ruleId: "comment-noise-inflation",
        category: "signal-density",
        severity: noiseRatio >= 0.8 ? "high" : "warn",
        title: "High comment/whitespace noise ratio in source diff",
        message: `${pct}% of added source lines (${srcNoiseAdds}/${srcTotalAdds}) are comments or blank lines. Check for AI boilerplate inflation.`,
        penalty: noiseRatio >= 0.8 ? 14 : 8,
      });
    }
  }

  if (
    stats.filesChanged >= config.thresholds.minFilesForScattershot &&
    stats.topLevelDirs.length >= config.thresholds.maxTopLevelDirs
  ) {
    findings.push({
      ruleId: "scattershot-diff",
      category: "signal-density",
      severity: "warn",
      title: "Wide scattershot PR across many top-level directories",
      message: `Diff touches ${stats.filesChanged} files across ${stats.topLevelDirs.length} top-level areas (${stats.topLevelDirs.slice(0, 6).join(", ")}). Consider splitting into focused PRs.`,
      penalty: 10,
    });
  }

  if (
    repoHasTests &&
    nonTestSrcCodeAdds >= config.thresholds.minCodeLinesForUntested &&
    stats.testFilesChanged === 0
  ) {
    findings.push({
      ruleId: "untested-large-addition",
      category: "signal-density",
      severity: nonTestSrcCodeAdds >= config.thresholds.minCodeLinesForUntested * 2 ? "high" : "warn",
      title: "Large production code addition with no test changes",
      message: `Added ${nonTestSrcCodeAdds} executable source line(s) across ${stats.sourceFilesChanged} source file(s) without updating or adding tests.`,
      penalty: nonTestSrcCodeAdds >= config.thresholds.minCodeLinesForUntested * 2 ? 14 : 8,
    });
  }

  return findings;
}
