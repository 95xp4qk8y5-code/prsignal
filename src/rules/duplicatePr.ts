import type {
  DiffFile,
  DuplicateCandidate,
  DuplicateMatch,
  Finding,
  PrSignalConfig,
} from "../types.js";
import { parseUnifiedDiff } from "../diff.js";
import { isCommentOrBlankLine } from "./helpers.js";

const SHINGLE_SIZE = 3;
const NUM_HASHES = 64;

function fnv1a32(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Extract normalized semantic tokens from added/removed code lines,
 * stripping formatting and comments so trivial reformatting does not evade detection.
 */
export function extractDiffShingles(files: DiffFile[]): Set<string> {
  const tokens: string[] = [];
  for (const file of files) {
    if (file.isBinary) continue;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line.kind !== "add") continue;
        if (isCommentOrBlankLine(line.content, file.path)) continue;
        const lineTokens = line.content
          .toLowerCase()
          .replace(/["'`][^"'`]*["'`]/g, " STR ")
          .match(/[a-z_][a-z0-9_]*|[0-9]+|[{}()[\].,:;+\-*/=<>!&|]+/g);
        if (lineTokens) {
          for (const tok of lineTokens) tokens.push(tok);
        }
      }
    }
  }

  const shingles = new Set<string>();
  if (tokens.length < SHINGLE_SIZE) {
    for (const t of tokens) shingles.add(t);
    return shingles;
  }
  for (let i = 0; i <= tokens.length - SHINGLE_SIZE; i++) {
    shingles.add(`${tokens[i]} ${tokens[i + 1]} ${tokens[i + 2]}`);
  }
  return shingles;
}

function minHashSignature(shingles: Set<string>): Uint32Array {
  const sig = new Uint32Array(NUM_HASHES);
  sig.fill(0xffffffff);
  for (const s of shingles) {
    const h1 = fnv1a32(s, 0x811c9dc5);
    const h2 = fnv1a32(s, 0x9e3779b1) | 1;
    for (let i = 0; i < NUM_HASHES; i++) {
      const hv = (h1 + Math.imul(i, h2)) >>> 0;
      if (hv < sig[i]!) sig[i] = hv;
    }
  }
  return sig;
}

export function computeShingleSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;

  // Use exact Jaccard for small/medium shingle sets; MinHash for very large diffs
  if (a.size + b.size <= 4000) {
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

export function runDuplicatePrRules(
  files: DiffFile[],
  candidates: DuplicateCandidate[] | undefined,
  config: PrSignalConfig
): { findings: Finding[]; duplicates: DuplicateMatch[] } {
  if (!candidates || candidates.length === 0) {
    return { findings: [], duplicates: [] };
  }

  const targetShingles = extractDiffShingles(files);
  if (targetShingles.size < 8) {
    return { findings: [], duplicates: [] };
  }

  const duplicates: DuplicateMatch[] = [];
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
        similarity: Number(sim.toFixed(3)),
      });
    }
  }

  duplicates.sort((a, b) => b.similarity - a.similarity);
  const findings: Finding[] = [];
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
      penalty: isHigh ? 20 : 10,
    });
  }

  return { findings, duplicates };
}
