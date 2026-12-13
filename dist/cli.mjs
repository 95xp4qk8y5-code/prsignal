#!/usr/bin/env node

// src/cli.ts
import {
  existsSync as existsSync4,
  mkdirSync,
  readdirSync as readdirSync2,
  readFileSync as readFileSync2,
  statSync,
  writeFileSync
} from "node:fs";
import { basename, dirname as dirname2, join as join3, resolve as resolve2 } from "node:path";

// src/analyzer.ts
import { performance } from "node:perf_hooks";

// src/config.ts
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
var DEFAULT_CONFIG = {
  mode: "advisory",
  trustedAuthors: ["dependabot[bot]", "renovate[bot]"],
  ignorePaths: [
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "Cargo.lock",
    "poetry.lock",
    "go.sum",
    "dist/**",
    "build/**",
    "vendor/**",
    "**/*.min.js",
    "**/*.min.css"
  ],
  disabledRules: [],
  thresholds: {
    minLinesForNoiseCheck: 40,
    maxNoiseRatio: 0.65,
    maxTopLevelDirs: 6,
    minFilesForScattershot: 15,
    minCodeLinesForUntested: 120,
    duplicateSimilarityWarn: 0.55,
    duplicateSimilarityHigh: 0.78
  }
};
function globToRegExp(pattern) {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let regex = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 2;
        } else {
          regex += ".*";
          i += 1;
        }
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if ("+.^$|()[]{}\\".includes(ch)) {
      regex += "\\" + ch;
    } else {
      regex += ch;
    }
  }
  regex += "$";
  return new RegExp(regex);
}
function isPathIgnored(filePath, patterns) {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return patterns.some((p) => globToRegExp(p).test(normalized));
}
function stripYamlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inDouble) inSingle = !inSingle;
    else if (c === '"' && !inSingle) inDouble = !inDouble;
    else if (c === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1] ?? "")) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}
function parseScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') || trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}
function parseSimpleYaml(text) {
  const root = {};
  const lines = text.split(/\r?\n/);
  let currentKey = null;
  let currentKind = null;
  for (const rawLine of lines) {
    const cleaned = stripYamlComment(rawLine);
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    const trimmed = cleaned.trim();
    if (indent === 0) {
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const key = trimmed.slice(0, colonIdx).trim();
      const rest = trimmed.slice(colonIdx + 1).trim();
      if (!rest) {
        currentKey = key;
        currentKind = null;
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        const inner = rest.slice(1, -1).trim();
        root[key] = inner ? inner.split(",").map((item) => parseScalar(item)) : [];
        currentKey = null;
        currentKind = null;
      } else {
        root[key] = parseScalar(rest);
        currentKey = null;
        currentKind = null;
      }
      continue;
    }
    if (!currentKey) continue;
    if (trimmed.startsWith("- ")) {
      if (currentKind !== "list") {
        root[currentKey] = [];
        currentKind = "list";
      }
      root[currentKey].push(parseScalar(trimmed.slice(2)));
    } else {
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      if (currentKind !== "map") {
        root[currentKey] = {};
        currentKind = "map";
      }
      const subKey = trimmed.slice(0, colonIdx).trim();
      const subVal = trimmed.slice(colonIdx + 1).trim();
      root[currentKey][subKey] = parseScalar(subVal);
    }
  }
  return root;
}
function normalizeRawConfig(raw) {
  const out = {};
  const modeVal = raw.mode;
  if (modeVal === "advisory" || modeVal === "gate") {
    out.mode = modeVal;
  }
  const trusted = raw.trustedAuthors ?? raw.trusted_authors;
  if (Array.isArray(trusted)) {
    out.trustedAuthors = trusted.map(String);
  }
  const ignore = raw.ignorePaths ?? raw.ignore_paths;
  if (Array.isArray(ignore)) {
    out.ignorePaths = ignore.map(String);
  }
  const disabled = raw.disabledRules ?? raw.disabled_rules;
  if (Array.isArray(disabled)) {
    out.disabledRules = disabled.map(String);
  }
  const rawThresholds = raw.thresholds;
  if (rawThresholds && typeof rawThresholds === "object" && !Array.isArray(rawThresholds)) {
    const t = rawThresholds;
    const merged = { ...DEFAULT_CONFIG.thresholds };
    if (typeof t.minLinesForNoiseCheck === "number") merged.minLinesForNoiseCheck = t.minLinesForNoiseCheck;
    if (typeof t.min_lines_for_noise_check === "number") merged.minLinesForNoiseCheck = t.min_lines_for_noise_check;
    if (typeof t.maxNoiseRatio === "number") merged.maxNoiseRatio = t.maxNoiseRatio;
    if (typeof t.max_noise_ratio === "number") merged.maxNoiseRatio = t.max_noise_ratio;
    if (typeof t.maxTopLevelDirs === "number") merged.maxTopLevelDirs = t.maxTopLevelDirs;
    if (typeof t.max_top_level_dirs === "number") merged.maxTopLevelDirs = t.max_top_level_dirs;
    if (typeof t.minFilesForScattershot === "number") merged.minFilesForScattershot = t.minFilesForScattershot;
    if (typeof t.min_files_for_scattershot === "number") merged.minFilesForScattershot = t.min_files_for_scattershot;
    if (typeof t.minCodeLinesForUntested === "number") merged.minCodeLinesForUntested = t.minCodeLinesForUntested;
    if (typeof t.min_code_lines_for_untested === "number") merged.minCodeLinesForUntested = t.min_code_lines_for_untested;
    if (typeof t.duplicateSimilarityWarn === "number") merged.duplicateSimilarityWarn = t.duplicateSimilarityWarn;
    if (typeof t.duplicate_similarity_warn === "number") merged.duplicateSimilarityWarn = t.duplicate_similarity_warn;
    if (typeof t.duplicateSimilarityHigh === "number") merged.duplicateSimilarityHigh = t.duplicateSimilarityHigh;
    if (typeof t.duplicate_similarity_high === "number") merged.duplicateSimilarityHigh = t.duplicate_similarity_high;
    out.thresholds = merged;
  }
  return out;
}
function mergeConfig(override) {
  return {
    mode: override?.mode ?? DEFAULT_CONFIG.mode,
    trustedAuthors: override?.trustedAuthors ?? [...DEFAULT_CONFIG.trustedAuthors],
    ignorePaths: override?.ignorePaths ?? [...DEFAULT_CONFIG.ignorePaths],
    disabledRules: override?.disabledRules ?? [...DEFAULT_CONFIG.disabledRules],
    thresholds: {
      ...DEFAULT_CONFIG.thresholds,
      ...override?.thresholds ?? {}
    }
  };
}
function loadConfigFile(repoRoot, explicitPath) {
  const candidates = explicitPath ? [explicitPath] : [
    join(repoRoot, ".prsignal.yml"),
    join(repoRoot, ".prsignal.yaml"),
    join(repoRoot, ".prsignal.json")
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const rawText = readFileSync(candidate, "utf8");
    const parsed = candidate.endsWith(".json") ? JSON.parse(rawText) : parseSimpleYaml(rawText);
    return mergeConfig(normalizeRawConfig(parsed));
  }
  return mergeConfig();
}

// src/diff.ts
import { execFileSync } from "node:child_process";
function cleanGitPath(raw) {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  if (s.startsWith("a/") || s.startsWith("b/")) {
    return s.slice(2);
  }
  return s;
}
function parseUnifiedDiff(diffText) {
  const files = [];
  const lines = diffText.split(/\r?\n/);
  let currentFile = null;
  let currentHunk = null;
  let oldLine = 0;
  let newLine = 0;
  const finalizeFile = () => {
    if (!currentFile) return;
    if (!currentFile.path) {
      currentFile.path = currentFile.newPath && currentFile.newPath !== "/dev/null" ? currentFile.newPath : currentFile.oldPath;
    }
    files.push(currentFile);
    currentFile = null;
    currentHunk = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("diff --git ")) {
      finalizeFile();
      const match = /^diff --git (?:"([^"]+)"|(\S+)) (?:"([^"]+)"|(\S+))$/.exec(
        line
      );
      const rawOld = match ? match[1] ?? match[2] ?? "" : "";
      const rawNew = match ? match[3] ?? match[4] ?? "" : "";
      const oldPath = cleanGitPath(rawOld);
      const newPath = cleanGitPath(rawNew);
      currentFile = {
        oldPath,
        newPath,
        path: newPath || oldPath,
        status: "modified",
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: []
      };
      continue;
    }
    if (!currentFile && line.startsWith("--- ")) {
      const oldPath = cleanGitPath(line.slice(4).split("	")[0] ?? "");
      currentFile = {
        oldPath,
        newPath: oldPath,
        path: oldPath,
        status: oldPath === "/dev/null" ? "added" : "modified",
        isBinary: false,
        additions: 0,
        deletions: 0,
        hunks: []
      };
      continue;
    }
    if (!currentFile) continue;
    if (line.startsWith("new file mode ")) {
      currentFile.status = "added";
      continue;
    }
    if (line.startsWith("deleted file mode ")) {
      currentFile.status = "deleted";
      continue;
    }
    if (line.startsWith("rename from ")) {
      currentFile.oldPath = cleanGitPath(line.slice("rename from ".length));
      currentFile.status = "renamed";
      continue;
    }
    if (line.startsWith("rename to ")) {
      currentFile.newPath = cleanGitPath(line.slice("rename to ".length));
      currentFile.path = currentFile.newPath;
      currentFile.status = "renamed";
      continue;
    }
    if (line.startsWith("Binary files ") || line === "GIT binary patch") {
      currentFile.isBinary = true;
      continue;
    }
    if (line.startsWith("--- ")) {
      const p = cleanGitPath(line.slice(4).split("	")[0] ?? "");
      currentFile.oldPath = p;
      if (p === "/dev/null") currentFile.status = "added";
      continue;
    }
    if (line.startsWith("+++ ")) {
      const p = cleanGitPath(line.slice(4).split("	")[0] ?? "");
      currentFile.newPath = p;
      if (p === "/dev/null") {
        currentFile.status = "deleted";
        currentFile.path = currentFile.oldPath;
      } else {
        currentFile.path = p;
      }
      continue;
    }
    const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldCount = hunkMatch[2] !== void 0 ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newCount = hunkMatch[4] !== void 0 ? Number(hunkMatch[4]) : 1;
      currentHunk = {
        oldStart,
        oldCount,
        newStart,
        newCount,
        header: (hunkMatch[5] ?? "").trim(),
        lines: []
      };
      currentFile.hunks.push(currentHunk);
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }
    if (!currentHunk) continue;
    if (line.startsWith("\\ No newline at end of file")) {
      continue;
    }
    if (line.startsWith("+")) {
      currentHunk.lines.push({
        kind: "add",
        content: line.slice(1),
        oldLine: null,
        newLine
      });
      currentFile.additions++;
      newLine++;
    } else if (line.startsWith("-")) {
      currentHunk.lines.push({
        kind: "del",
        content: line.slice(1),
        oldLine,
        newLine: null
      });
      currentFile.deletions++;
      oldLine++;
    } else if (line.startsWith(" ") || line === "") {
      if (line === "" && i === lines.length - 1) continue;
      currentHunk.lines.push({
        kind: "context",
        content: line.startsWith(" ") ? line.slice(1) : "",
        oldLine,
        newLine
      });
      oldLine++;
      newLine++;
    }
  }
  finalizeFile();
  return files;
}
function getGitDiff(options) {
  const args = ["diff", "--no-color", "--unified=3"];
  if (options.staged) {
    args.push("--cached");
  } else if (options.base) {
    args.push(options.head ? `${options.base}...${options.head}` : options.base);
  }
  return execFileSync("git", args, {
    cwd: options.repoRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
}
function getGitAuthor(repoRoot, ref = "HEAD") {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%an", ref], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return out || void 0;
  } catch {
    return void 0;
  }
}

// src/rules/helpers.ts
import { existsSync as existsSync2, readdirSync } from "node:fs";
import { extname, join as join2 } from "node:path";
var TEST_PATH_RE = /(^|\/)(__tests__|tests?|specs?|e2e)(\/|$)|\.(test|spec|e2e)\.[^.]+$|_test\.(go|py|rs|rb)$|^test_[^/]+\.py$/i;
var DOC_EXTS = /* @__PURE__ */ new Set([".md", ".mdx", ".rst", ".txt", ".adoc"]);
var SOURCE_EXTS = /* @__PURE__ */ new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".kt",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".swift",
  ".scala",
  ".zig",
  ".sh",
  ".bash",
  ".zsh"
]);
function isTestFile(filePath) {
  return TEST_PATH_RE.test(filePath.replace(/\\/g, "/"));
}
function isDocFile(filePath) {
  const normalized = filePath.replace(/\\/g, "/");
  const ext = extname(normalized).toLowerCase();
  return DOC_EXTS.has(ext) || /(^|\/)(docs|documentation)\//i.test(normalized);
}
function isSourceFile(filePath) {
  const ext = extname(filePath).toLowerCase();
  return SOURCE_EXTS.has(ext);
}
function isCommentOrBlankLine(line, filePath) {
  const trimmed = line.trim();
  if (!trimmed) return true;
  const ext = extname(filePath).toLowerCase();
  if (ext === ".py" || ext === ".rb" || ext === ".sh" || ext === ".bash" || ext === ".zsh" || ext === ".yml" || ext === ".yaml" || ext === ".toml") {
    return trimmed.startsWith("#");
  }
  if (ext === ".html" || ext === ".xml" || ext === ".svg") {
    return trimmed.startsWith("<!--") || trimmed.endsWith("-->");
  }
  if (ext === ".sql" || ext === ".lua" || ext === ".hs") {
    return trimmed.startsWith("--");
  }
  return trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*") || trimmed.startsWith("*/");
}
function truncateEvidence(line, maxLen = 120) {
  const single = line.replace(/\s+/g, " ").trim();
  return single.length > maxLen ? `${single.slice(0, maxLen - 3)}...` : single;
}
function detectRepoHasTests(repoRoot) {
  if (!existsSync2(repoRoot)) return false;
  const testDirNames = /* @__PURE__ */ new Set(["test", "tests", "__tests__", "spec", "specs", "e2e"]);
  try {
    const entries = readdirSync(repoRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "target") {
        continue;
      }
      if (entry.isDirectory() && testDirNames.has(entry.name.toLowerCase())) {
        return true;
      }
      if (entry.isFile() && isTestFile(entry.name)) {
        return true;
      }
      if (entry.isDirectory() && (entry.name === "src" || entry.name === "packages")) {
        try {
          const subEntries = readdirSync(join2(repoRoot, entry.name), { withFileTypes: true });
          for (const sub of subEntries) {
            if (sub.isDirectory() && testDirNames.has(sub.name.toLowerCase()) || sub.isFile() && isTestFile(sub.name)) {
              return true;
            }
          }
        } catch {
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

// src/rules/duplicatePr.ts
var SHINGLE_SIZE = 3;
var NUM_HASHES = 64;
function fnv1a32(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
function extractDiffShingles(files) {
  const tokens = [];
  for (const file of files) {
    if (file.isBinary) continue;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        if (isCommentOrBlankLine(line.content, file.path)) continue;
        const lineTokens = line.content.toLowerCase().replace(/["'`][^"'`]*["'`]/g, " STR ").match(/[a-z_][a-z0-9_]*|[0-9]+|[{}()[\].,:;+\-*/=<>!&|]+/g);
        if (lineTokens) {
          for (const tok of lineTokens) tokens.push(tok);
        }
      }
    }
  }
  const shingles = /* @__PURE__ */ new Set();
  if (tokens.length < SHINGLE_SIZE) {
    for (const t of tokens) shingles.add(t);
    return shingles;
  }
  for (let i = 0; i <= tokens.length - SHINGLE_SIZE; i++) {
    shingles.add(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
  }
  return shingles;
}
function minHashSignature(shingles) {
  const sig = new Uint32Array(NUM_HASHES);
  sig.fill(4294967295);
  for (const s of shingles) {
    const h1 = fnv1a32(s, 2166136261);
    const h2 = fnv1a32(s, 2654435761) | 1;
    for (let i = 0; i < NUM_HASHES; i++) {
      const hv = h1 + Math.imul(i, h2) >>> 0;
      if (hv < sig[i]) sig[i] = hv;
    }
  }
  return sig;
}
function computeShingleSimilarity(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  if (a.size + b.size <= 4e3) {
    let intersection = 0;
    const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
    for (const s of smaller) {
      if (larger.has(s)) intersection++;
    }
    const union = a.size + b.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }
  const sigA = minHashSignature(a);
  const sigB = minHashSignature(b);
  let matches = 0;
  for (let i = 0; i < NUM_HASHES; i++) {
    if (sigA[i] === sigB[i]) matches++;
  }
  return matches / NUM_HASHES;
}
function runDuplicatePrRules(files, candidates, config) {
  if (!candidates || candidates.length === 0) {
    return { findings: [], duplicates: [] };
  }
  const targetShingles = extractDiffShingles(files);
  if (targetShingles.size < 8) {
    return { findings: [], duplicates: [] };
  }
  const duplicates = [];
  for (const cand of candidates) {
    const candFiles = parseUnifiedDiff(cand.diffText);
    const candShingles = extractDiffShingles(candFiles);
    if (candShingles.size < 8) continue;
    const sim = computeShingleSimilarity(targetShingles, candShingles);
    if (sim >= config.thresholds.duplicateSimilarityWarn) {
      duplicates.push({
        id: cand.id,
        title: cand.title,
        url: cand.url,
        similarity: Number(sim.toFixed(3))
      });
    }
  }
  duplicates.sort((a, b) => b.similarity - a.similarity);
  const findings = [];
  const top = duplicates[0];
  if (top) {
    const pct = Math.round(top.similarity * 100);
    const isHigh = top.similarity >= config.thresholds.duplicateSimilarityHigh;
    const label = top.title ? `${top.id} (${top.title})` : top.id;
    findings.push({
      ruleId: "duplicate-pr",
      category: "duplication",
      severity: isHigh ? "high" : "warn",
      title: "High diff similarity with another PR/patch",
      message: `Normalized code diff is ${pct}% similar to ${label}. Check for duplicate or drive-by submissions.`,
      evidence: top.url ?? top.id,
      penalty: isHigh ? 20 : 10
    });
  }
  return { findings, duplicates };
}

// src/rules/noiseRatio.ts
function computeDiffStats(files) {
  let additions = 0;
  let deletions = 0;
  let codeAdditions = 0;
  let commentOrBlankAdditions = 0;
  let testFilesChanged = 0;
  let sourceFilesChanged = 0;
  let docFilesChanged = 0;
  const topDirs = /* @__PURE__ */ new Set();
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
  const signalDensity = totalNonBinaryAdds === 0 ? 1 : Number((codeAdditions / totalNonBinaryAdds).toFixed(3));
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
    signalDensity
  };
}
function runNoiseRatioRules(files, stats, config, repoHasTests) {
  const findings = [];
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
        penalty: noiseRatio >= 0.8 ? 14 : 8
      });
    }
  }
  if (stats.filesChanged >= config.thresholds.minFilesForScattershot && stats.topLevelDirs.length >= config.thresholds.maxTopLevelDirs) {
    findings.push({
      ruleId: "scattershot-diff",
      category: "signal-density",
      severity: "warn",
      title: "Wide scattershot PR across many top-level directories",
      message: `Diff touches ${stats.filesChanged} files across ${stats.topLevelDirs.length} top-level areas (${stats.topLevelDirs.slice(0, 6).join(", ")}). Consider splitting into focused PRs.`,
      penalty: 10
    });
  }
  if (repoHasTests && nonTestSrcCodeAdds >= config.thresholds.minCodeLinesForUntested && stats.testFilesChanged === 0) {
    findings.push({
      ruleId: "untested-large-addition",
      category: "signal-density",
      severity: nonTestSrcCodeAdds >= config.thresholds.minCodeLinesForUntested * 2 ? "high" : "warn",
      title: "Large production code addition with no test changes",
      message: `Added ${nonTestSrcCodeAdds} executable source line(s) across ${stats.sourceFilesChanged} source file(s) without updating or adding tests.`,
      penalty: nonTestSrcCodeAdds >= config.thresholds.minCodeLinesForUntested * 2 ? 14 : 8
    });
  }
  return findings;
}

// src/rules/phantomPaths.ts
import { existsSync as existsSync3 } from "node:fs";
import { dirname, posix, resolve } from "node:path";
var MD_LINK_RE = /\[[^\]]+\]\((\.\.?\/[^)\s#?]+)(?:[#?][^)]*)?\)/g;
var BACKTICK_PATH_RE = /`((?:src|lib|app|pkg|cmd|internal|packages|scripts|test|tests|docs|\.github)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]{1,8})`/g;
var ES_RELATIVE_IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]|require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;
var PLACEHOLDER_RE = /[<>{}*$]|example|placeholder|your-|path\/to|foo\/bar/i;
function candidateExists(repoRoot, baseDir, relPath, addedPaths, allowExtensionResolution) {
  const cleanRel = relPath.replace(/\\/g, "/");
  const normalizedTarget = posix.normalize(
    cleanRel.startsWith(".") ? posix.join(baseDir, cleanRel) : cleanRel
  );
  const candidates = [normalizedTarget];
  if (allowExtensionResolution) {
    const ext = posix.extname(normalizedTarget);
    if (!ext) {
      candidates.push(
        `${normalizedTarget}.ts`,
        `${normalizedTarget}.tsx`,
        `${normalizedTarget}.js`,
        `${normalizedTarget}.mjs`,
        `${normalizedTarget}.cjs`,
        `${normalizedTarget}.jsx`,
        `${normalizedTarget}.json`,
        `${normalizedTarget}/index.ts`,
        `${normalizedTarget}/index.tsx`,
        `${normalizedTarget}/index.js`,
        `${normalizedTarget}/index.mjs`
      );
    } else if (ext === ".js" || ext === ".mjs") {
      const stem = normalizedTarget.slice(0, -ext.length);
      candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`);
    } else if (ext === ".jsx") {
      const stem = normalizedTarget.slice(0, -ext.length);
      candidates.push(`${stem}.tsx`);
    }
  }
  for (const cand of candidates) {
    const clean = cand.replace(/^\.\//, "");
    if (addedPaths.has(clean)) return true;
    const abs = resolve(repoRoot, clean);
    if (existsSync3(abs)) return true;
  }
  return false;
}
function runPhantomPathRules(files, repoRoot) {
  if (!repoRoot || !existsSync3(repoRoot)) return [];
  const findings = [];
  const addedPaths = /* @__PURE__ */ new Set();
  for (const f of files) {
    if (f.status !== "deleted") {
      addedPaths.add(f.path.replace(/\\/g, "/").replace(/^\.\//, ""));
    }
  }
  const seenPerFile = /* @__PURE__ */ new Set();
  for (const file of files) {
    if (file.isBinary) continue;
    const normalized = file.path.replace(/\\/g, "/");
    const baseDir = dirname(normalized) === "." ? "" : dirname(normalized);
    const doc = isDocFile(normalized);
    const src = isSourceFile(normalized);
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        const text = line.content;
        if (doc) {
          for (const m of text.matchAll(MD_LINK_RE)) {
            const target = m[1];
            if (!target || PLACEHOLDER_RE.test(target)) continue;
            if (!candidateExists(repoRoot, baseDir, target, addedPaths, false)) {
              const key = `${normalized}:${target}`;
              if (seenPerFile.has(key)) continue;
              seenPerFile.add(key);
              findings.push({
                ruleId: "phantom-path",
                category: "reference-integrity",
                severity: "warn",
                title: "Broken relative path in documentation",
                message: `Relative link "${target}" added in ${normalized} does not exist in repository.`,
                file: normalized,
                line: line.newLine ?? void 0,
                evidence: truncateEvidence(text),
                penalty: 6
              });
            }
          }
          for (const m of text.matchAll(BACKTICK_PATH_RE)) {
            const target = m[1];
            if (!target || PLACEHOLDER_RE.test(target)) continue;
            if (!candidateExists(repoRoot, "", target, addedPaths, false)) {
              const key = `${normalized}:${target}`;
              if (seenPerFile.has(key)) continue;
              seenPerFile.add(key);
              findings.push({
                ruleId: "phantom-path",
                category: "reference-integrity",
                severity: "warn",
                title: "Non-existent repo file referenced in docs",
                message: `Referenced path \`${target}\` in ${normalized} does not exist in repository.`,
                file: normalized,
                line: line.newLine ?? void 0,
                evidence: truncateEvidence(text),
                penalty: 6
              });
            }
          }
        }
        if (src && /\.(?:[cm]?[jt]sx?)$/i.test(normalized)) {
          for (const m of text.matchAll(ES_RELATIVE_IMPORT_RE)) {
            const target = m[1] ?? m[2];
            if (!target || PLACEHOLDER_RE.test(target)) continue;
            if (!candidateExists(repoRoot, baseDir, target, addedPaths, true)) {
              const key = `${normalized}:${target}`;
              if (seenPerFile.has(key)) continue;
              seenPerFile.add(key);
              findings.push({
                ruleId: "phantom-path",
                category: "reference-integrity",
                severity: "high",
                title: "Unresolved relative module import",
                message: `Relative import "${target}" added in ${normalized} does not resolve to an existing file.`,
                file: normalized,
                line: line.newLine ?? void 0,
                evidence: truncateEvidence(text),
                penalty: 12
              });
            }
          }
        }
      }
    }
  }
  return findings;
}

// src/rules/riskSurface.ts
var CI_WORKFLOW_RE = /(^|\/)(\.github\/workflows\/[^/]+\.ya?ml|\.github\/actions\/|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|Jenkinsfile|\.husky\/[^/]+)$/i;
var AGENT_CONFIG_RE = /(^|\/)(AGENTS\.md|CLAUDE\.md|SKILL\.md|\.cursorrules|\.cursor\/rules\/|\.windsurfrules|\.mcp\.json|mcp\.json|\.codex\/|\.claude\/settings(?:\.local)?\.json)$/i;
var PKG_HOOK_KEY_RE = /"(?:preinstall|install|postinstall|prepare|prepublish|prepublishOnly|prepack)"\s*:/;
var REMOTE_PIPE_EXEC_RE = /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|python3?|node|pwsh)\b/i;
var BASE64_PIPE_EXEC_RE = /\bbase64\s+(?:-d|--decode)\b[^\n|]{0,120}\|\s*(?:sh|bash|zsh|python3?|node)\b/i;
function findHiddenUnicode(text) {
  const found = /* @__PURE__ */ new Map();
  let idx = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    let name = null;
    if (cp >= 8234 && cp <= 8238 || cp >= 8294 && cp <= 8297 || cp === 8206 || cp === 8207 || cp === 1564) {
      name = "BiDi control (Trojan Source)";
    } else if (cp === 8203 || cp === 8204 || cp === 8205 || cp === 8288 || cp === 65279 && idx > 0) {
      name = "Zero-width invisible char";
    } else if (cp >= 917504 && cp <= 917631) {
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
function runRiskSurfaceRules(files) {
  const findings = [];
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
        penalty: 15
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
        penalty: 14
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
        penalty: 15
      });
    }
    let hiddenUnicodeCount = 0;
    let firstHiddenLine;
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
            line: line.newLine ?? void 0,
            evidence: truncateEvidence(text),
            penalty: 25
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
            line: line.newLine ?? void 0,
            evidence: truncateEvidence(text),
            penalty: 28
          });
        }
        const hidden = findHiddenUnicode(text);
        if (hidden.length > 0) {
          hiddenUnicodeCount++;
          if (firstHiddenLine === void 0) {
            firstHiddenLine = line.newLine ?? void 0;
            firstHiddenDesc = hidden.map((h) => `${h.codeHex} (${h.name})`).join(", ");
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
        penalty: 30
      });
    }
  }
  return findings;
}

// src/rules/stubsAndSecrets.ts
var STUB_PATTERNS = [
  { re: /\b(?:todo|unimplemented)!\s*\(/, label: "Rust todo!()/unimplemented!() macro" },
  { re: /\braise\s+NotImplementedError\b/, label: "Python NotImplementedError stub" },
  { re: /throw\s+new\s+Error\s*\(\s*['"`](?:not\s+implemented|todo)['"`]\s*\)/i, label: "JS/TS 'not implemented' stub" },
  { re: /\bpanic!\s*\(\s*"[^"]*not\s+implemented[^"]*"\s*\)/i, label: "Rust panic!('not implemented') stub" },
  { re: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/, label: "Empty catch block swallowing errors" }
];
var SECRET_PATTERNS = [
  { re: /\b(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/, label: "GitHub Personal Access Token" },
  { re: /\b(sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{24,})\b/, label: "OpenAI / API Secret Key" },
  { re: /\b(sk-ant-[A-Za-z0-9_-]{20,})\b/, label: "Anthropic API Key" },
  { re: /\b(AKIA[0-9A-Z]{16})\b/, label: "AWS Access Key ID" },
  { re: /(-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----)/, label: "Private Key Material" },
  { re: /\b(xox[baprs]-[0-9A-Za-z-]{20,})\b/, label: "Slack Token" }
];
function redactSecret(match) {
  if (match.startsWith("-----BEGIN")) return "[PRIVATE KEY HEADER REDACTED]";
  if (match.length <= 10) return "[REDACTED]";
  return `${match.slice(0, 5)}...${match.slice(-3)} [REDACTED]`;
}
function runStubsAndSecretsRules(files) {
  const findings = [];
  for (const file of files) {
    if (file.isBinary) continue;
    const normalized = file.path.replace(/\\/g, "/");
    const src = isSourceFile(normalized);
    const testFile = isTestFile(normalized);
    let stubCount = 0;
    let firstStubLine;
    let firstStubLabel;
    let firstStubEvidence;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        const text = line.content;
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
              line: line.newLine ?? void 0,
              evidence: redactSecret(m[1]),
              penalty: 35
            });
            break;
          }
        }
        if (src && !testFile && !isCommentOrBlankLine(text, normalized)) {
          for (const pat of STUB_PATTERNS) {
            if (pat.re.test(text)) {
              stubCount++;
              if (firstStubLine === void 0) {
                firstStubLine = line.newLine ?? void 0;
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
        penalty: stubCount >= 3 ? 14 : 6
      });
    }
  }
  return findings;
}

// src/rules/testWeakening.ts
var TEST_SKIP_PATTERNS = [
  { re: /\b(?:it|test|describe|suite)\.(?:skip|only|todo|fixme)\s*\(/, label: "JS/TS skipped or focused test" },
  { re: /\b(?:xit|xdescribe|fit|fdescribe)\s*\(/, label: "JS/TS xit/fit skipped or focused test" },
  { re: /@pytest\.mark\.(?:skip|skipif|xfail)\b/, label: "pytest skip/xfail marker" },
  { re: /@unittest\.skip(?:If|Unless)?\b/, label: "unittest skip decorator" },
  { re: /\bpytest\.skip\s*\(/, label: "pytest.skip() call" },
  { re: /#\[\s*ignore(?:\s*=|\s*\])/, label: "Rust #[ignore] test attribute" },
  { re: /\bt\.Skip(?:f|Now)?\s*\(/, label: "Go t.Skip() call" },
  { re: /@(?:Disabled|Ignore)\b/, label: "JVM @Disabled/@Ignore annotation" }
];
var ASSERTION_RE = /\b(?:assert(?:_eq|_ne|_matches)?!?|assertEqual|assertNotEqual|assertTrue|assertFalse|assertRaises|assertIn|assertIsNone|expect\s*\(|require\.[A-Z]\w*\s*\(|assert\.[A-Z]\w*\s*\(|t\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|should\.)/;
var LINT_SUPPRESSION_PATTERNS = [
  { re: /eslint-disable(?:-next-line|-line)?\b/, label: "eslint-disable" },
  { re: /@ts-nocheck\b/, label: "@ts-nocheck" },
  { re: /@ts-ignore\b/, label: "@ts-ignore" },
  { re: /#\s*type:\s*ignore\b/, label: "Python type: ignore" },
  { re: /#\s*noqa\b/, label: "Python noqa" },
  { re: /\/\/\s*nolint\b/, label: "Go nolint" },
  { re: /#\[allow\((?:warnings|clippy::all|dead_code|unused)\)\]/, label: "Rust broad #[allow(...)]" },
  { re: /pragma:\s*no\s*cover\b|(?:istanbul|c8)\s+ignore\b/, label: "coverage ignore directive" }
];
var CONFIG_FILE_RE = /(^|\/)(tsconfig(?:\.[^/]+)?\.json|\.?eslintrc(?:\.[^/]+)?|eslint\.config\.[^/]+|biome\.json|pyproject\.toml|pytest\.ini|jest\.config\.[^/]+|vitest\.config\.[^/]+|\.golangci\.ya?ml|clippy\.toml)$/i;
var CONFIG_WEAKEN_PATTERNS = [
  { re: /"strict"\s*:\s*false\b/, label: "TypeScript strict mode disabled" },
  { re: /"noImplicitAny"\s*:\s*false\b/, label: "TypeScript noImplicitAny disabled" },
  { re: /"skipLibCheck"\s*:\s*true\b/, label: "TypeScript skipLibCheck enabled" },
  { re: /"enabled"\s*:\s*false\b/, label: "Linter rule/group disabled" },
  { re: /:\s*"off"\s*[,}\n]|:\s*0\s*[,}\n]/, label: "ESLint/linter rule turned off" },
  { re: /\bfail_under\s*=\s*0\b/, label: "Coverage fail_under lowered to 0" }
];
function runTestWeakeningRules(files) {
  const findings = [];
  for (const file of files) {
    if (file.isBinary) continue;
    const testFile = isTestFile(file.path);
    const sourceFile = isSourceFile(file.path);
    const configFile = CONFIG_FILE_RE.test(file.path);
    let addedAssertions = 0;
    let removedAssertions = 0;
    let firstRemovedAssertionLine;
    let firstRemovedAssertionText;
    let lintSuppressionsInFile = 0;
    let firstSuppressionLine;
    let firstSuppressionLabel;
    let firstSuppressionText;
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
                  line: line.newLine ?? void 0,
                  evidence: truncateEvidence(text),
                  penalty: 18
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
                if (firstSuppressionLine === void 0) {
                  firstSuppressionLine = line.newLine ?? void 0;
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
                  line: line.newLine ?? void 0,
                  evidence: truncateEvidence(text),
                  penalty: 15
                });
                break;
              }
            }
          }
        } else if (line.kind === "del" && testFile) {
          if (!isCommentOrBlankLine(line.content, file.path) && ASSERTION_RE.test(line.content)) {
            removedAssertions++;
            if (firstRemovedAssertionLine === void 0) {
              firstRemovedAssertionLine = line.oldLine ?? void 0;
              firstRemovedAssertionText = truncateEvidence(line.content);
            }
          }
        }
      }
    }
    if (testFile && removedAssertions >= 2 && removedAssertions > addedAssertions && removedAssertions - addedAssertions >= 2) {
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
        penalty: net >= 4 || file.status === "deleted" ? 16 : 8
      });
    }
    if (lintSuppressionsInFile >= 2 || lintSuppressionsInFile === 1 && firstSuppressionLabel === "@ts-nocheck") {
      findings.push({
        ruleId: "lint-suppression-added",
        category: "test-integrity",
        severity: firstSuppressionLabel === "@ts-nocheck" ? "high" : "warn",
        title: "Static check suppression added",
        message: `Added ${lintSuppressionsInFile} lint/type/coverage suppression directive(s) in ${file.path} (e.g. ${firstSuppressionLabel}).`,
        file: file.path,
        line: firstSuppressionLine,
        evidence: firstSuppressionText,
        penalty: firstSuppressionLabel === "@ts-nocheck" ? 14 : 6
      });
    }
  }
  return findings;
}

// src/analyzer.ts
var PRSIGNAL_VERSION = "0.1.0";
var SEVERITY_ORDER = {
  critical: 0,
  high: 1,
  warn: 2,
  info: 3
};
function computeVerdict(score, findings) {
  const hasCritical = findings.some((f) => f.severity === "critical");
  const highCount = findings.filter((f) => f.severity === "high").length;
  if (hasCritical || score < 50 || highCount >= 3) return "HIGH_RISK";
  if (score < 75 || highCount >= 1) return "NEEDS_ATTENTION";
  if (score < 92 || findings.length > 0) return "REVIEW_ADVISED";
  return "HIGH_SIGNAL";
}
function shouldFailGate(report) {
  if (report.exempt || report.mode !== "gate") return false;
  return report.findings.some(
    (f) => f.severity === "high" || f.severity === "critical"
  );
}
function analyzeDiff(options) {
  const start = performance.now();
  const config = mergeConfig(options.config);
  const allFiles = parseUnifiedDiff(options.diffText);
  const files = allFiles.filter((f) => !isPathIgnored(f.path, config.ignorePaths));
  const stats = computeDiffStats(files);
  const normalizedAuthor = options.author?.trim().toLowerCase();
  const isTrusted = Boolean(normalizedAuthor) && config.trustedAuthors.some((a) => a.trim().toLowerCase() === normalizedAuthor);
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
      durationMs: Number((performance.now() - start).toFixed(2))
    };
  }
  const repoHasTests = options.repoHasTests ?? (options.repoRoot ? detectRepoHasTests(options.repoRoot) : false);
  const rawFindings = [
    ...runTestWeakeningRules(files),
    ...runRiskSurfaceRules(files),
    ...runNoiseRatioRules(files, stats, config, repoHasTests),
    ...runPhantomPathRules(files, options.repoRoot),
    ...runStubsAndSecretsRules(files)
  ];
  const dupResult = runDuplicatePrRules(files, options.compareCandidates, config);
  rawFindings.push(...dupResult.findings);
  const disabled = new Set(config.disabledRules);
  const findings = rawFindings.filter((f) => !disabled.has(f.ruleId)).sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return (a.file ?? "").localeCompare(b.file ?? "");
  });
  const penaltyByRule = /* @__PURE__ */ new Map();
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
    durationMs: Number((performance.now() - start).toFixed(2))
  };
}

// src/catalog.ts
var RULE_CATALOG = [
  {
    id: "test-skip-added",
    category: "test-integrity",
    defaultSeverity: "high",
    description: "Detects newly added skipped/focused tests (.skip, #[ignore], pytest.mark.skip, t.Skip, etc.)."
  },
  {
    id: "assertion-net-removed",
    category: "test-integrity",
    defaultSeverity: "warn",
    description: "Flags test files that remove significantly more assertions than they add."
  },
  {
    id: "lint-suppression-added",
    category: "test-integrity",
    defaultSeverity: "warn",
    description: "Flags newly added lint, typecheck, or coverage suppression directives."
  },
  {
    id: "config-weakened",
    category: "test-integrity",
    defaultSeverity: "high",
    description: "Detects relaxed compiler/linter/coverage settings in project config files."
  },
  {
    id: "ci-workflow-modified",
    category: "supply-chain",
    defaultSeverity: "high",
    description: "Highlights edits to CI/CD workflows or Git hooks (.github/workflows, .husky, etc.)."
  },
  {
    id: "package-hook-modified",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Flags additions or edits to install/build lifecycle hooks (postinstall, build.rs, setup.py)."
  },
  {
    id: "agent-config-modified",
    category: "supply-chain",
    defaultSeverity: "high",
    description: "Highlights edits to AI agent instruction or MCP config files (AGENTS.md, CLAUDE.md, SKILL.md, mcp.json)."
  },
  {
    id: "remote-pipe-exec",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Detects curl/wget/base64 piped directly into shell or script interpreters."
  },
  {
    id: "hidden-unicode",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Detects Trojan Source BiDi controls, zero-width chars, and Unicode Tag characters (U+E0000..U+E007F)."
  },
  {
    id: "comment-noise-inflation",
    category: "signal-density",
    defaultSeverity: "warn",
    description: "Flags large source diffs dominated by comment/whitespace boilerplate."
  },
  {
    id: "scattershot-diff",
    category: "signal-density",
    defaultSeverity: "warn",
    description: "Flags unfocused PRs touching many unrelated top-level repository directories."
  },
  {
    id: "untested-large-addition",
    category: "signal-density",
    defaultSeverity: "warn",
    description: "Flags large production code additions without test updates in repos that have tests."
  },
  {
    id: "phantom-path",
    category: "reference-integrity",
    defaultSeverity: "warn",
    description: "Detects broken relative imports and non-existent repo file paths in docs/code."
  },
  {
    id: "hollow-stub-added",
    category: "code-completeness",
    defaultSeverity: "warn",
    description: "Detects newly added unimplemented stubs (todo!(), NotImplementedError, empty catch blocks)."
  },
  {
    id: "hardcoded-secret",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Detects accidentally committed tokens/keys (redacted in all outputs)."
  },
  {
    id: "duplicate-pr",
    category: "duplication",
    defaultSeverity: "warn",
    description: "Detects high normalized token similarity against other open PRs or local patches."
  }
];

// src/formatters/markdown.ts
var STICKY_COMMENT_MARKER = "<!-- prsignal:report -->";
function mdVerdict(v) {
  switch (v) {
    case "HIGH_SIGNAL":
      return "\u2705 **HIGH SIGNAL**";
    case "EXEMPT":
      return "\u{1F6E1}\uFE0F **EXEMPT (Trusted Contributor)**";
    case "REVIEW_ADVISED":
      return "\u2139\uFE0F **REVIEW ADVISED**";
    case "NEEDS_ATTENTION":
      return "\u26A0\uFE0F **NEEDS ATTENTION**";
    case "HIGH_RISK":
      return "\u{1F6D1} **HIGH RISK**";
  }
}
function mdSeverity(s) {
  switch (s) {
    case "critical":
      return "\u{1F6D1} `CRIT`";
    case "high":
      return "\u{1F53A} `HIGH`";
    case "warn":
      return "\u26A0\uFE0F `WARN`";
    case "info":
      return "\u2139\uFE0F `INFO`";
  }
}
function escapeCell(text) {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}
function formatMarkdown(report) {
  const lines = [
    STICKY_COMMENT_MARKER,
    `### PR Signal Report \u2014 ${mdVerdict(report.verdict)} (\`${report.score}/100\`)`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Files Changed | \`${report.stats.filesChanged}\` (\`+${report.stats.additions}\` / \`-${report.stats.deletions}\`) |`,
    `| Executable Signal Density | \`${Math.round(report.stats.signalDensity * 100)}%\` (\`${report.stats.codeAdditions}\` code / \`${report.stats.commentOrBlankAdditions}\` comment-or-blank lines) |`,
    `| Test Files Updated | \`${report.stats.testFilesChanged}\` |`,
    `| Policy Mode | \`${report.mode}\` |`,
    `| Deterministic Runtime | \`${report.durationMs}ms\` (zero LLM calls) |`
  ];
  if (report.exempt) {
    lines.push("");
    lines.push(`> \u{1F6E1}\uFE0F **Trusted Contributor Exemption:** ${report.exemptReason ?? "Allowlisted"}`);
    return lines.join("\n");
  }
  if (report.findings.length === 0) {
    lines.push("");
    lines.push("> \u2705 No test-weakening, supply-chain, phantom-path, or duplication signals detected.");
  } else {
    lines.push("");
    lines.push(`#### Findings (${report.findings.length})`);
    lines.push("");
    lines.push("| Severity | Rule | Location | Details |");
    lines.push("| --- | --- | --- | --- |");
    for (const f of report.findings) {
      const loc = f.file ? f.line ? `\`${f.file}:${f.line}\`` : `\`${f.file}\`` : "`(diff)`";
      const detail = f.evidence ? `${escapeCell(f.message)}<br><sub>Evidence: \`${escapeCell(f.evidence)}\`</sub>` : escapeCell(f.message);
      lines.push(`| ${mdSeverity(f.severity)} | \`${f.ruleId}\` | ${loc} | ${detail} |`);
    }
  }
  if (report.duplicates.length > 0) {
    lines.push("");
    lines.push("#### Similar Open PRs / Patches");
    for (const dup of report.duplicates.slice(0, 5)) {
      const pct = Math.round(dup.similarity * 100);
      const label = dup.url ? `[${dup.id}](${dup.url})` : `\`${dup.id}\``;
      lines.push(`- ${label}${dup.title ? ` \u2014 ${dup.title}` : ""}: **${pct}%** normalized token similarity`);
    }
  }
  lines.push("");
  lines.push(
    "<sub>Generated deterministically by [prsignal](https://github.com/95xp4qk8y5-code/prsignal) \u2014 anti-slop, not anti-AI.</sub>"
  );
  return lines.join("\n");
}

// src/formatters/sarif.ts
function toSarifLevel(sev) {
  if (sev === "critical" || sev === "high") return "error";
  if (sev === "warn") return "warning";
  return "note";
}
function formatSarif(report) {
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "prsignal",
            version: report.version,
            informationUri: "https://github.com/95xp4qk8y5-code/prsignal",
            rules: RULE_CATALOG.map((r) => ({
              id: r.id,
              shortDescription: { text: r.description },
              defaultConfiguration: {
                level: toSarifLevel(r.defaultSeverity)
              },
              properties: {
                category: r.category
              }
            }))
          }
        },
        results: report.findings.map((f) => ({
          ruleId: f.ruleId,
          level: toSarifLevel(f.severity),
          message: {
            text: f.evidence ? `${f.message} Evidence: ${f.evidence}` : f.message
          },
          locations: f.file ? [
            {
              physicalLocation: {
                artifactLocation: { uri: f.file },
                ...f.line ? { region: { startLine: Math.max(1, f.line) } } : {}
              }
            }
          ] : []
        }))
      }
    ]
  };
  return JSON.stringify(sarif, null, 2);
}

// src/formatters/terminal.ts
function useAnsi(noColor) {
  if (noColor || process.env.NO_COLOR !== void 0) return false;
  return Boolean(process.stdout.isTTY);
}
function paint(text, code, ansi) {
  return ansi ? `\x1B[${code}m${text}\x1B[0m` : text;
}
function severityBadge(sev, ansi) {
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
function verdictBadge(verdict, ansi) {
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
function formatTerminal(report, opts) {
  const ansi = useAnsi(opts?.noColor);
  const lines = [];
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
    const loc = f.file ? f.line ? `${f.file}:${f.line}` : f.file : "(diff)";
    lines.push(
      `  ${severityBadge(f.severity, ansi)} (${f.ruleId}) ${f.title} \u2014 ${loc}`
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

// src/cli.ts
var HELP_TEXT = `prsignal v${PRSIGNAL_VERSION} \u2014 Zero-LLM deterministic PR signal & anti-slop gate

Usage:
  prsignal check [options]       Analyze a git diff or patch file
  prsignal init [--workflow]     Generate .prsignal.yml (and optional GitHub Action workflow)
  prsignal rules [--json]        List built-in deterministic rules

Check Options:
  --base <ref>                   Compare against git base ref (e.g. main, HEAD~1)
  --head <ref>                   Optional head git ref (default: working tree or HEAD with --base)
  --staged                       Inspect staged git changes (git diff --cached)
  --patch <path|->               Read unified diff from file path or '-' for stdin
  --repo <dir>                   Repository root for path checks & config (default: cwd)
  --config <path>                Explicit path to .prsignal.yml or .prsignal.json
  --mode <advisory|gate>         advisory: always exit 0; gate: exit 1 on high/critical
  --author <name>                Author login to evaluate against trustedAuthors
  --compare <path>               Patch file or directory of .patch/.diff files for duplicate check
  --format <fmt>                 terminal (default) | markdown | json | sarif
  --out <path>                   Write formatted output to file in addition to stdout
  --no-color                     Disable ANSI colors
  -h, --help                     Show help
  -v, --version                  Show version
`;
var SAMPLE_CONFIG_YAML = `# prsignal configuration \u2014 anti-slop, not anti-AI
mode: advisory

trusted_authors:
  - dependabot[bot]
  - renovate[bot]

ignore_paths:
  - package-lock.json
  - pnpm-lock.yaml
  - yarn.lock
  - Cargo.lock
  - dist/**
  - vendor/**

disabled_rules: []

thresholds:
  min_lines_for_noise_check: 40
  max_noise_ratio: 0.65
  max_top_level_dirs: 6
  min_files_for_scattershot: 15
  min_code_lines_for_untested: 120
  duplicate_similarity_warn: 0.55
  duplicate_similarity_high: 0.78
`;
var SAMPLE_WORKFLOW_YAML = `name: PR Signal

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  prsignal:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: 95xp4qk8y5-code/prsignal@v1
        with:
          mode: advisory
          comment: "true"
          check-duplicates: "true"
`;
function loadCompareCandidates(comparePath) {
  const abs = resolve2(comparePath);
  if (!existsSync4(abs)) {
    throw new Error(`Compare path does not exist: ${comparePath}`);
  }
  const st = statSync(abs);
  if (st.isFile()) {
    return [{ id: basename(abs), diffText: readFileSync2(abs, "utf8") }];
  }
  const out = [];
  for (const name of readdirSync2(abs)) {
    if (!/\.(?:patch|diff)$/i.test(name)) continue;
    const full = join3(abs, name);
    if (statSync(full).isFile()) {
      out.push({ id: name, diffText: readFileSync2(full, "utf8") });
    }
  }
  return out;
}
function takeArg(argv, idx, flag) {
  const val = argv[idx + 1];
  if (!val || val.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return val;
}
function runCli(argv) {
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (argv.includes("-v") || argv.includes("--version")) {
    process.stdout.write(`${PRSIGNAL_VERSION}
`);
    return 0;
  }
  const cmd = argv[0];
  const rest = argv.slice(1);
  if (cmd === "rules") {
    const asJson = rest.includes("--json") || rest.includes("json");
    if (asJson) {
      process.stdout.write(`${JSON.stringify(RULE_CATALOG, null, 2)}
`);
    } else {
      for (const r of RULE_CATALOG) {
        process.stdout.write(
          `[${r.defaultSeverity.toUpperCase().padEnd(4)}] ${r.id.padEnd(26)} (${r.category}) \u2014 ${r.description}
`
        );
      }
    }
    return 0;
  }
  if (cmd === "init") {
    const force = rest.includes("--force");
    const withWorkflow = rest.includes("--workflow");
    const cwd = process.cwd();
    const cfgPath = join3(cwd, ".prsignal.yml");
    if (existsSync4(cfgPath) && !force) {
      process.stderr.write(`[WARN] ${cfgPath} already exists (use --force to overwrite).
`);
    } else {
      writeFileSync(cfgPath, SAMPLE_CONFIG_YAML, "utf8");
      process.stdout.write(`[OK] Wrote ${cfgPath}
`);
    }
    if (withWorkflow) {
      const wfPath = join3(cwd, ".github/workflows/prsignal.yml");
      if (existsSync4(wfPath) && !force) {
        process.stderr.write(`[WARN] ${wfPath} already exists (use --force to overwrite).
`);
      } else {
        mkdirSync(dirname2(wfPath), { recursive: true });
        writeFileSync(wfPath, SAMPLE_WORKFLOW_YAML, "utf8");
        process.stdout.write(`[OK] Wrote ${wfPath}
`);
      }
    }
    return 0;
  }
  if (cmd !== "check") {
    process.stderr.write(`[ERROR] Unknown command: ${cmd}
Run 'prsignal --help' for usage.
`);
    return 2;
  }
  let base;
  let head;
  let staged = false;
  let patchPath;
  let repoRoot = process.cwd();
  let configPath;
  let modeOverride;
  let author;
  let comparePath;
  let format = "terminal";
  let outPath;
  let noColor = false;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "--base") {
      base = takeArg(rest, i++, arg);
    } else if (arg === "--head") {
      head = takeArg(rest, i++, arg);
    } else if (arg === "--staged") {
      staged = true;
    } else if (arg === "--patch") {
      patchPath = takeArg(rest, i++, arg);
    } else if (arg === "--repo") {
      repoRoot = resolve2(takeArg(rest, i++, arg));
    } else if (arg === "--config") {
      configPath = resolve2(takeArg(rest, i++, arg));
    } else if (arg === "--mode") {
      const m = takeArg(rest, i++, arg);
      if (m !== "advisory" && m !== "gate") {
        throw new Error(`Invalid --mode "${m}" (expected advisory or gate)`);
      }
      modeOverride = m;
    } else if (arg === "--author") {
      author = takeArg(rest, i++, arg);
    } else if (arg === "--compare") {
      comparePath = takeArg(rest, i++, arg);
    } else if (arg === "--format") {
      const f = takeArg(rest, i++, arg);
      if (f !== "terminal" && f !== "markdown" && f !== "json" && f !== "sarif") {
        throw new Error(`Invalid --format "${f}"`);
      }
      format = f;
    } else if (arg === "--out") {
      outPath = resolve2(takeArg(rest, i++, arg));
    } else if (arg === "--no-color") {
      noColor = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  const config = loadConfigFile(repoRoot, configPath);
  if (modeOverride) config.mode = modeOverride;
  let diffText;
  if (patchPath) {
    diffText = patchPath === "-" ? readFileSync2(0, "utf8") : readFileSync2(resolve2(patchPath), "utf8");
  } else {
    diffText = getGitDiff({ repoRoot, base, head, staged });
    if (!author) {
      author = getGitAuthor(repoRoot, head ?? "HEAD");
    }
  }
  const compareCandidates = comparePath ? loadCompareCandidates(comparePath) : void 0;
  const report = analyzeDiff({
    diffText,
    repoRoot,
    author,
    config,
    compareCandidates
  });
  let rendered;
  switch (format) {
    case "json":
      rendered = JSON.stringify(report, null, 2);
      break;
    case "markdown":
      rendered = formatMarkdown(report);
      break;
    case "sarif":
      rendered = formatSarif(report);
      break;
    case "terminal":
    default:
      rendered = formatTerminal(report, { noColor });
      break;
  }
  if (outPath) {
    mkdirSync(dirname2(outPath), { recursive: true });
    writeFileSync(outPath, `${rendered}
`, "utf8");
  }
  process.stdout.write(`${rendered}
`);
  return shouldFailGate(report) ? 1 : 0;
}
var isDirectRun = process.argv[1] && (process.argv[1].endsWith("cli.mjs") || process.argv[1].endsWith("cli.ts") || process.argv[1].endsWith("prsignal"));
if (isDirectRun) {
  try {
    const code = runCli(process.argv.slice(2));
    process.exitCode = code;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[ERROR] ${msg}
`);
    process.exitCode = 2;
  }
}
export {
  runCli
};
