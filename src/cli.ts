import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { analyzeDiff, PRSIGNAL_VERSION, shouldFailGate } from "./analyzer.js";
import { RULE_CATALOG } from "./catalog.js";
import { loadConfigFile } from "./config.js";
import { getGitAuthor, getGitDiff } from "./diff.js";
import { formatMarkdown } from "./formatters/markdown.js";
import { formatSarif } from "./formatters/sarif.js";
import { formatTerminal } from "./formatters/terminal.js";
import type { DuplicateCandidate, PolicyMode } from "./types.js";

const HELP_TEXT = `prsignal v${PRSIGNAL_VERSION} — Zero-LLM deterministic PR signal & anti-slop gate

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

const SAMPLE_CONFIG_YAML = `# prsignal configuration — anti-slop, not anti-AI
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

const SAMPLE_WORKFLOW_YAML = `name: PR Signal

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

function loadCompareCandidates(comparePath: string): DuplicateCandidate[] {
  const abs = resolve(comparePath);
  if (!existsSync(abs)) {
    throw new Error(`Compare path does not exist: ${comparePath}`);
  }
  const st = statSync(abs);
  if (st.isFile()) {
    return [{ id: basename(abs), diffText: readFileSync(abs, "utf8") }];
  }
  const out: DuplicateCandidate[] = [];
  for (const name of readdirSync(abs)) {
    if (!/\.(?:patch|diff)$/i.test(name)) continue;
    const full = join(abs, name);
    if (statSync(full).isFile()) {
      out.push({ id: name, diffText: readFileSync(full, "utf8") });
    }
  }
  return out;
}

function takeArg(argv: string[], idx: number, flag: string): string {
  const val = argv[idx + 1];
  if (!val || val.startsWith("--")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return val;
}

export function runCli(argv: string[]): number {
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (argv.includes("-v") || argv.includes("--version")) {
    process.stdout.write(`${PRSIGNAL_VERSION}\n`);
    return 0;
  }

  const cmd = argv[0];
  const rest = argv.slice(1);

  if (cmd === "rules") {
    const asJson = rest.includes("--json") || rest.includes("json");
    if (asJson) {
      process.stdout.write(`${JSON.stringify(RULE_CATALOG, null, 2)}\n`);
    } else {
      for (const r of RULE_CATALOG) {
        process.stdout.write(
          `[${r.defaultSeverity.toUpperCase().padEnd(4)}] ${r.id.padEnd(26)} (${r.category}) — ${r.description}\n`
        );
      }
    }
    return 0;
  }

  if (cmd === "init") {
    const force = rest.includes("--force");
    const withWorkflow = rest.includes("--workflow");
    const cwd = process.cwd();
    const cfgPath = join(cwd, ".prsignal.yml");
    if (existsSync(cfgPath) && !force) {
      process.stderr.write(`[WARN] ${cfgPath} already exists (use --force to overwrite).\n`);
    } else {
      writeFileSync(cfgPath, SAMPLE_CONFIG_YAML, "utf8");
      process.stdout.write(`[OK] Wrote ${cfgPath}\n`);
    }
    if (withWorkflow) {
      const wfPath = join(cwd, ".github/workflows/prsignal.yml");
      if (existsSync(wfPath) && !force) {
        process.stderr.write(`[WARN] ${wfPath} already exists (use --force to overwrite).\n`);
      } else {
        mkdirSync(dirname(wfPath), { recursive: true });
        writeFileSync(wfPath, SAMPLE_WORKFLOW_YAML, "utf8");
        process.stdout.write(`[OK] Wrote ${wfPath}\n`);
      }
    }
    return 0;
  }

  if (cmd !== "check") {
    process.stderr.write(`[ERROR] Unknown command: ${cmd}\nRun 'prsignal --help' for usage.\n`);
    return 2;
  }

  let base: string | undefined;
  let head: string | undefined;
  let staged = false;
  let patchPath: string | undefined;
  let repoRoot = process.cwd();
  let configPath: string | undefined;
  let modeOverride: PolicyMode | undefined;
  let author: string | undefined;
  let comparePath: string | undefined;
  let format: "terminal" | "markdown" | "json" | "sarif" = "terminal";
  let outPath: string | undefined;
  let noColor = false;

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--base") {
      base = takeArg(rest, i++, arg);
    } else if (arg === "--head") {
      head = takeArg(rest, i++, arg);
    } else if (arg === "--staged") {
      staged = true;
    } else if (arg === "--patch") {
      patchPath = takeArg(rest, i++, arg);
    } else if (arg === "--repo") {
      repoRoot = resolve(takeArg(rest, i++, arg));
    } else if (arg === "--config") {
      configPath = resolve(takeArg(rest, i++, arg));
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
      outPath = resolve(takeArg(rest, i++, arg));
    } else if (arg === "--no-color") {
      noColor = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  const config = loadConfigFile(repoRoot, configPath);
  if (modeOverride) config.mode = modeOverride;

  let diffText: string;
  if (patchPath) {
    diffText =
      patchPath === "-"
        ? readFileSync(0, "utf8")
        : readFileSync(resolve(patchPath), "utf8");
  } else {
    diffText = getGitDiff({ repoRoot, base, head, staged });
    if (!author) {
      author = getGitAuthor(repoRoot, head ?? "HEAD");
    }
  }

  const compareCandidates = comparePath
    ? loadCompareCandidates(comparePath)
    : undefined;

  const report = analyzeDiff({
    diffText,
    repoRoot,
    author,
    config,
    compareCandidates,
  });

  let rendered: string;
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
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${rendered}\n`, "utf8");
  }
  process.stdout.write(`${rendered}\n`);

  return shouldFailGate(report) ? 1 : 0;
}

// Execute when run directly as CLI
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith("cli.mjs") ||
    process.argv[1].endsWith("cli.ts") ||
    process.argv[1].endsWith("prsignal"));

if (isDirectRun) {
  try {
    const code = runCli(process.argv.slice(2));
    process.exitCode = code;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[ERROR] ${msg}\n`);
    process.exitCode = 2;
  }
}
