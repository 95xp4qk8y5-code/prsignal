import { existsSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import type { DiffFile, Finding } from "../types.js";
import { isDocFile, isSourceFile, truncateEvidence } from "./helpers.js";

const MD_LINK_RE = /\[[^\]]+\]\((\.\.?\/[^)\s#?]+)(?:[#?][^)]*)?\)/g;
const BACKTICK_PATH_RE =
  /`((?:src|lib|app|pkg|cmd|internal|packages|scripts|test|tests|docs|\.github)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]{1,8})`/g;
const ES_RELATIVE_IMPORT_RE =
  /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]|require\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;

const PLACEHOLDER_RE = /[<>{}*$]|example|placeholder|your-|path\/to|foo\/bar/i;

function candidateExists(
  repoRoot: string,
  baseDir: string,
  relPath: string,
  addedPaths: Set<string>,
  allowExtensionResolution: boolean
): boolean {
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
      // TypeScript NodeNext ESM convention imports `.js` for `.ts` sources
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
    if (existsSync(abs)) return true;
  }
  return false;
}

export function runPhantomPathRules(
  files: DiffFile[],
  repoRoot?: string
): Finding[] {
  if (!repoRoot || !existsSync(repoRoot)) return [];

  const findings: Finding[] = [];
  const addedPaths = new Set<string>();
  for (const f of files) {
    if (f.status !== "deleted") {
      addedPaths.add(f.path.replace(/\\/g, "/").replace(/^\.\//, ""));
    }
  }

  const seenPerFile = new Set<string>();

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
                line: line.newLine ?? undefined,
                evidence: truncateEvidence(text),
                penalty: 6,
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
                line: line.newLine ?? undefined,
                evidence: truncateEvidence(text),
                penalty: 6,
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
                line: line.newLine ?? undefined,
                evidence: truncateEvidence(text),
                penalty: 12,
              });
            }
          }
        }
      }
    }
  }

  return findings;
}
