# prsignal

[![CI](https://github.com/95xp4qk8y5-code/prsignal/actions/workflows/ci.yml/badge.svg)](https://github.com/95xp4qk8y5-code/prsignal/actions/workflows/ci.yml)
[![Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-prsignal-2ea44f?logo=github)](https://github.com/marketplace/actions/pr-signal-deterministic-pr-quality-anti-slop-gate)
[![Release](https://img.shields.io/github/v/release/95xp4qk8y5-code/prsignal)](https://github.com/95xp4qk8y5-code/prsignal/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**Zero-LLM deterministic PR signal analyzer and anti-slop quality gate for open-source maintainers.**

![prsignal terminal demo](./docs/demo.svg)

`prsignal` inspects pull requests and local Git diffs in milliseconds with **zero runtime dependencies** and **zero LLM API costs**. Instead of guessing whether a human or an AI wrote a PR, it surfaces concrete, verifiable risk and quality signals — **anti-slop, not anti-AI**.

## Why prsignal?

Open-source maintainers are flooded with drive-by, low-signal pull requests. Existing bots either burn LLM API tokens on every spam PR or rely on shallow heuristics like branch names.

`prsignal` focuses exclusively on **deterministic, evidence-backed checks**:

| Category | Rules | What it catches |
| --- | --- | --- |
| **Test Integrity** | `test-skip-added`, `assertion-net-removed`, `lint-suppression-added`, `config-weakened` | Skipped/focused tests (`.skip`, `#[ignore]`, `pytest.mark.skip`, `t.Skip`), net deleted assertions, `@ts-nocheck`/`eslint-disable`, weakened `tsconfig`/linter rules |
| **Supply Chain & Agent Safety** | `ci-workflow-modified`, `package-hook-modified`, `agent-config-modified`, `remote-pipe-exec`, `hidden-unicode`, `hardcoded-secret` | Edits to `.github/workflows`, npm `postinstall`/`build.rs`, `AGENTS.md`/`CLAUDE.md`/`SKILL.md`/`mcp.json`, `curl \| sh`, Trojan Source BiDi & Unicode Tag (`U+E0000..U+E007F`) prompt-injection chars, leaked tokens (always redacted) |
| **Signal Density** | `comment-noise-inflation`, `scattershot-diff`, `untested-large-addition` | Comment/whitespace boilerplate inflation, unfocused diffs spanning too many top-level directories, large production additions with zero test edits |
| **Reference Integrity** | `phantom-path` | Hallucinated relative imports or broken repo file links in docs (ignores newly added files in the same PR and NodeNext `.js` -> `.ts` imports) |
| **Code Completeness** | `hollow-stub-added` | Unfinished `todo!()`, `NotImplementedError`, `throw new Error("not implemented")`, empty `catch {}` blocks |
| **Duplication** | `duplicate-pr` | Normalized 3-gram token Jaccard / MinHash similarity against other open PRs or local patch files |

## Quick Start (GitHub Action)

Drop `.github/workflows/prsignal.yml` into your repository — runs on Node 20 in ~1 second with zero external installs:

```yaml
name: PR Signal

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
          mode: advisory          # 'advisory' (comment only) or 'gate' (fail on high/critical)
          comment: "true"         # posts/updates a single sticky PR comment
          check-duplicates: "true"
          sarif-file: prsignal.sarif
```

## Quick Start (Local CLI)

```bash
# Run directly from GitHub (no install required)
npx github:95xp4qk8y5-code/prsignal check --base main

# Inspect staged changes in gate mode (exits 1 on high/critical findings)
npx github:95xp4qk8y5-code/prsignal check --staged --mode gate

# Output GitHub Markdown, JSON, or SARIF 2.1.0
npx github:95xp4qk8y5-code/prsignal check --base main --format markdown
npx github:95xp4qk8y5-code/prsignal check --base main --format json
npx github:95xp4qk8y5-code/prsignal check --base main --format sarif --out prsignal.sarif

# Compare a PR patch against other local patches for duplication
npx github:95xp4qk8y5-code/prsignal check --patch pr-108.patch --compare ./open-prs/

# Generate .prsignal.yml + GitHub Actions workflow
npx github:95xp4qk8y5-code/prsignal init --workflow

# List all 16 deterministic rules
npx github:95xp4qk8y5-code/prsignal rules
```

## Configuration (`.prsignal.yml`)

```yaml
mode: advisory

trusted_authors:
  - dependabot[bot]
  - renovate[bot]

ignore_paths:
  - package-lock.json
  - pnpm-lock.yaml
  - Cargo.lock
  - dist/**

disabled_rules: []

thresholds:
  min_lines_for_noise_check: 40
  max_noise_ratio: 0.65
  max_top_level_dirs: 6
  min_files_for_scattershot: 15
  min_code_lines_for_untested: 120
  duplicate_similarity_warn: 0.55
  duplicate_similarity_high: 0.78
```

## Accessibility & Design Principles

- **Zero runtime dependencies**: bundled ESM CLI (`dist/cli.mjs`) and GitHub Action (`dist/action.mjs`).
- **Accessible by default**: every terminal and Markdown status uses explicit text badges (`[OK]`, `[INFO]`, `[WARN]`, `[HIGH]`, `[CRIT]`, `[EXEMPT]`) alongside icons — never color alone, and respects `NO_COLOR`.
- **Non-spammy**: updates a single sticky comment (`<!-- prsignal:report -->`) on PR pushes.
- **Anti-slop, not anti-AI**: trusted contributors can be allowlisted, default mode is `advisory`, and every finding links to an exact file, line, and redacted evidence snippet.

## License

MIT — see [LICENSE](./LICENSE).
