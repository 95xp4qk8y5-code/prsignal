import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { analyzeDiff, shouldFailGate } from "./analyzer.js";
import { loadConfigFile } from "./config.js";
import { formatMarkdown, STICKY_COMMENT_MARKER } from "./formatters/markdown.js";
import { formatSarif } from "./formatters/sarif.js";
import { formatTerminal } from "./formatters/terminal.js";
import type { DuplicateCandidate, PolicyMode } from "./types.js";

function getInput(name: string, fallback = ""): string {
  const key = `INPUT_${name.replace(/ /g, "_").toUpperCase()}`;
  const dashKey = `INPUT_${name.replace(/-/g, "_").toUpperCase()}`;
  return (process.env[key] ?? process.env[dashKey] ?? fallback).trim();
}

function setOutput(name: string, value: string): void {
  const outFile = process.env.GITHUB_OUTPUT;
  if (!outFile) return;
  const delim = `ghadelim_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  appendFileSync(outFile, `${name}<<${delim}\n${value}\n${delim}\n`, "utf8");
}

async function ghFetch(
  url: string,
  token: string,
  init?: RequestInit & { accept?: string }
): Promise<Response> {
  const headers: Record<string, string> = {
    Accept: init?.accept ?? "application/vnd.github+json",
    "User-Agent": "prsignal-action/0.1.0",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (init?.body) {
    headers["Content-Type"] = "application/json";
  }
  return fetch(url, { ...init, headers });
}

interface PullRequestEvent {
  pull_request?: {
    number: number;
    title?: string;
    user?: { login?: string };
    diff_url?: string;
  };
  repository?: {
    full_name?: string;
  };
}

async function fetchOpenPrCandidates(
  apiBase: string,
  repoFullName: string,
  currentPrNumber: number,
  token: string
): Promise<DuplicateCandidate[]> {
  const listRes = await ghFetch(
    `${apiBase}/repos/${repoFullName}/pulls?state=open&per_page=12&sort=updated&direction=desc`,
    token
  );
  if (!listRes.ok) return [];
  const prs = (await listRes.json()) as Array<{
    number: number;
    title?: string;
    html_url?: string;
  }>;

  const candidates: DuplicateCandidate[] = [];
  for (const pr of prs) {
    if (pr.number === currentPrNumber) continue;
    const diffRes = await ghFetch(
      `${apiBase}/repos/${repoFullName}/pulls/${pr.number}`,
      token,
      { accept: "application/vnd.github.v3.diff" }
    );
    if (!diffRes.ok) continue;
    const diffText = await diffRes.text();
    candidates.push({
      id: `#${pr.number}`,
      title: pr.title,
      url: pr.html_url,
      diffText,
    });
  }
  return candidates;
}

async function upsertStickyComment(
  apiBase: string,
  repoFullName: string,
  prNumber: number,
  token: string,
  body: string
): Promise<void> {
  const commentsUrl = `${apiBase}/repos/${repoFullName}/issues/${prNumber}/comments?per_page=100`;
  const listRes = await ghFetch(commentsUrl, token);
  if (!listRes.ok) {
    process.stderr.write(`[WARN] Could not list PR comments: HTTP ${listRes.status}\n`);
    return;
  }
  const comments = (await listRes.json()) as Array<{ id: number; body?: string }>;
  const existing = comments.find((c) => c.body?.includes(STICKY_COMMENT_MARKER));

  if (existing) {
    const patchRes = await ghFetch(
      `${apiBase}/repos/${repoFullName}/issues/comments/${existing.id}`,
      token,
      { method: "PATCH", body: JSON.stringify({ body }) }
    );
    if (!patchRes.ok) {
      process.stderr.write(`[WARN] Failed updating sticky PR comment: HTTP ${patchRes.status}\n`);
    }
  } else {
    const postRes = await ghFetch(
      `${apiBase}/repos/${repoFullName}/issues/${prNumber}/comments`,
      token,
      { method: "POST", body: JSON.stringify({ body }) }
    );
    if (!postRes.ok) {
      process.stderr.write(`[WARN] Failed posting PR comment: HTTP ${postRes.status}\n`);
    }
  }
}

export async function runAction(): Promise<number> {
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const apiBase = (process.env.GITHUB_API_URL ?? "https://api.github.com").replace(/\/$/, "");
  const token = getInput("github-token", process.env.GITHUB_TOKEN ?? "");
  const modeInput = getInput("mode", "");
  const configPath = getInput("config", "");
  const shouldComment = getInput("comment", "true").toLowerCase() !== "false";
  const shouldCheckDupes = getInput("check-duplicates", "true").toLowerCase() !== "false";
  const sarifFile = getInput("sarif-file", "");
  const trustedInput = getInput("trusted-authors", "");

  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath || !existsSync(eventPath)) {
    process.stderr.write("[ERROR] GITHUB_EVENT_PATH is not set or does not exist.\n");
    return 2;
  }

  const event = JSON.parse(readFileSync(eventPath, "utf8")) as PullRequestEvent;
  const pr = event.pull_request;
  const repoFullName = event.repository?.full_name ?? process.env.GITHUB_REPOSITORY;

  if (!pr || !repoFullName) {
    process.stdout.write("[INFO] Not a pull_request event; skipping prsignal.\n");
    return 0;
  }

  const config = loadConfigFile(workspace, configPath ? resolve(workspace, configPath) : undefined);
  if (modeInput === "advisory" || modeInput === "gate") {
    config.mode = modeInput as PolicyMode;
  }
  if (trustedInput) {
    const extras = trustedInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    config.trustedAuthors = [...new Set([...config.trustedAuthors, ...extras])];
  }

  const diffRes = await ghFetch(
    `${apiBase}/repos/${repoFullName}/pulls/${pr.number}`,
    token,
    { accept: "application/vnd.github.v3.diff" }
  );
  if (!diffRes.ok) {
    process.stderr.write(`[ERROR] Failed to fetch PR #${pr.number} diff: HTTP ${diffRes.status}\n`);
    return 2;
  }
  const diffText = await diffRes.text();

  const compareCandidates = shouldCheckDupes
    ? await fetchOpenPrCandidates(apiBase, repoFullName, pr.number, token)
    : undefined;

  const report = analyzeDiff({
    diffText,
    repoRoot: workspace,
    author: pr.user?.login,
    config,
    compareCandidates,
  });

  process.stdout.write(`${formatTerminal(report, { noColor: true })}\n`);

  const markdown = formatMarkdown(report);
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    appendFileSync(summaryFile, `${markdown}\n`, "utf8");
  }

  if (shouldComment && token) {
    await upsertStickyComment(apiBase, repoFullName, pr.number, token, markdown);
  }

  let resolvedSarif = "";
  if (sarifFile) {
    resolvedSarif = resolve(workspace, sarifFile);
    mkdirSync(dirname(resolvedSarif), { recursive: true });
    writeFileSync(resolvedSarif, `${formatSarif(report)}\n`, "utf8");
  }

  const highRiskCount = report.findings.filter(
    (f) => f.severity === "high" || f.severity === "critical"
  ).length;

  setOutput("score", String(report.score));
  setOutput("verdict", report.verdict);
  setOutput("findings-count", String(report.findings.length));
  setOutput("high-risk-count", String(highRiskCount));
  setOutput("sarif-path", resolvedSarif);

  return shouldFailGate(report) ? 1 : 0;
}

const isDirectAction =
  process.argv[1] &&
  (process.argv[1].endsWith("action.mjs") || process.argv[1].endsWith("action.ts"));

if (isDirectAction) {
  runAction()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[ERROR] ${msg}\n`);
      process.exitCode = 2;
    });
}
