import { existsSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";

const TEST_PATH_RE =
  /(^|\/)(__tests__|tests?|specs?|e2e)(\/|$)|\.(test|spec|e2e)\.[^.]+$|_test\.(go|py|rs|rb)$|^test_[^/]+\.py$/i;

const DOC_EXTS = new Set([".md", ".mdx", ".rst", ".txt", ".adoc"]);

const SOURCE_EXTS = new Set([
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
  ".zsh",
]);

export function isTestFile(filePath: string): boolean {
  return TEST_PATH_RE.test(filePath.replace(/\\/g, "/"));
}

export function isDocFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  const ext = extname(normalized).toLowerCase();
  return DOC_EXTS.has(ext) || /(^|\/)(docs|documentation)\//i.test(normalized);
}

export function isSourceFile(filePath: string): boolean {
  const ext = extname(filePath).toLowerCase();
  return SOURCE_EXTS.has(ext);
}

export function isCommentOrBlankLine(line: string, filePath: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  const ext = extname(filePath).toLowerCase();
  if (
    ext === ".py" ||
    ext === ".rb" ||
    ext === ".sh" ||
    ext === ".bash" ||
    ext === ".zsh" ||
    ext === ".yml" ||
    ext === ".yaml" ||
    ext === ".toml"
  ) {
    return trimmed.startsWith("#");
  }
  if (ext === ".html" || ext === ".xml" || ext === ".svg") {
    return trimmed.startsWith("<!--") || trimmed.endsWith("-->");
  }
  if (ext === ".sql" || ext === ".lua" || ext === ".hs") {
    return trimmed.startsWith("--");
  }
  // C-family / JS / TS / Rust / Go / Java / Swift / Zig
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("*/")
  );
}

export function truncateEvidence(line: string, maxLen = 120): string {
  const single = line.replace(/\s+/g, " ").trim();
  return single.length > maxLen ? `${single.slice(0, maxLen - 3)}...` : single;
}

export function detectRepoHasTests(repoRoot: string): boolean {
  if (!existsSync(repoRoot)) return false;
  const testDirNames = new Set(["test", "tests", "__tests__", "spec", "specs", "e2e"]);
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
          const subEntries = readdirSync(join(repoRoot, entry.name), { withFileTypes: true });
          for (const sub of subEntries) {
            if (
              (sub.isDirectory() && testDirNames.has(sub.name.toLowerCase())) ||
              (sub.isFile() && isTestFile(sub.name))
            ) {
              return true;
            }
          }
        } catch {
          // ignore unreadable subdirs
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}
