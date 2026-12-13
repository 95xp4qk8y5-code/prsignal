import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyMode, PrSignalConfig, RuleId } from "./types.js";

export const DEFAULT_CONFIG: PrSignalConfig = {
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
    "**/*.min.css",
  ],
  disabledRules: [],
  thresholds: {
    minLinesForNoiseCheck: 40,
    maxNoiseRatio: 0.65,
    maxTopLevelDirs: 6,
    minFilesForScattershot: 15,
    minCodeLinesForUntested: 120,
    duplicateSimilarityWarn: 0.55,
    duplicateSimilarityHigh: 0.78,
  },
};

export function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/").replace(/^\.\//, "");
  let regex = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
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

export function isPathIgnored(filePath: string, patterns: string[]): boolean {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return patterns.some((p) => globToRegExp(p).test(normalized));
}

function stripYamlComment(line: string): string {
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

function parseScalar(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/**
 * Minimal deterministic YAML subset parser for .prsignal.yml (top-level keys,
 * 1-level nested maps like `thresholds:`, and string lists). Zero dependencies.
 */
export function parseSimpleYaml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const lines = text.split(/\r?\n/);
  let currentKey: string | null = null;
  let currentKind: "list" | "map" | null = null;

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
        root[key] = inner
          ? inner.split(",").map((item) => parseScalar(item))
          : [];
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
      (root[currentKey] as unknown[]).push(parseScalar(trimmed.slice(2)));
    } else {
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      if (currentKind !== "map") {
        root[currentKey] = {};
        currentKind = "map";
      }
      const subKey = trimmed.slice(0, colonIdx).trim();
      const subVal = trimmed.slice(colonIdx + 1).trim();
      (root[currentKey] as Record<string, unknown>)[subKey] =
        parseScalar(subVal);
    }
  }
  return root;
}

function normalizeRawConfig(raw: Record<string, unknown>): Partial<PrSignalConfig> {
  const out: Partial<PrSignalConfig> = {};
  const modeVal = raw.mode;
  if (modeVal === "advisory" || modeVal === "gate") {
    out.mode = modeVal as PolicyMode;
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
    out.disabledRules = disabled.map(String) as RuleId[];
  }

  const rawThresholds = raw.thresholds;
  if (rawThresholds && typeof rawThresholds === "object" && !Array.isArray(rawThresholds)) {
    const t = rawThresholds as Record<string, unknown>;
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

export function mergeConfig(
  override?: Partial<PrSignalConfig>
): PrSignalConfig {
  return {
    mode: override?.mode ?? DEFAULT_CONFIG.mode,
    trustedAuthors: override?.trustedAuthors ?? [...DEFAULT_CONFIG.trustedAuthors],
    ignorePaths: override?.ignorePaths ?? [...DEFAULT_CONFIG.ignorePaths],
    disabledRules: override?.disabledRules ?? [...DEFAULT_CONFIG.disabledRules],
    thresholds: {
      ...DEFAULT_CONFIG.thresholds,
      ...(override?.thresholds ?? {}),
    },
  };
}

export function loadConfigFile(
  repoRoot: string,
  explicitPath?: string
): PrSignalConfig {
  const candidates = explicitPath
    ? [explicitPath]
    : [
        join(repoRoot, ".prsignal.yml"),
        join(repoRoot, ".prsignal.yaml"),
        join(repoRoot, ".prsignal.json"),
      ];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    const rawText = readFileSync(candidate, "utf8");
    const parsed: Record<string, unknown> = candidate.endsWith(".json")
      ? (JSON.parse(rawText) as Record<string, unknown>)
      : parseSimpleYaml(rawText);
    return mergeConfig(normalizeRawConfig(parsed));
  }

  return mergeConfig();
}
