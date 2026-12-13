import type { RuleMetadata } from "./types.js";

export const RULE_CATALOG: RuleMetadata[] = [
  {
    id: "test-skip-added",
    category: "test-integrity",
    defaultSeverity: "high",
    description: "Detects newly added skipped/focused tests (.skip, #[ignore], pytest.mark.skip, t.Skip, etc.).",
  },
  {
    id: "assertion-net-removed",
    category: "test-integrity",
    defaultSeverity: "warn",
    description: "Flags test files that remove significantly more assertions than they add.",
  },
  {
    id: "lint-suppression-added",
    category: "test-integrity",
    defaultSeverity: "warn",
    description: "Flags newly added lint, typecheck, or coverage suppression directives.",
  },
  {
    id: "config-weakened",
    category: "test-integrity",
    defaultSeverity: "high",
    description: "Detects relaxed compiler/linter/coverage settings in project config files.",
  },
  {
    id: "ci-workflow-modified",
    category: "supply-chain",
    defaultSeverity: "high",
    description: "Highlights edits to CI/CD workflows or Git hooks (.github/workflows, .husky, etc.).",
  },
  {
    id: "package-hook-modified",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Flags additions or edits to install/build lifecycle hooks (postinstall, build.rs, setup.py).",
  },
  {
    id: "agent-config-modified",
    category: "supply-chain",
    defaultSeverity: "high",
    description: "Highlights edits to AI agent instruction or MCP config files (AGENTS.md, CLAUDE.md, SKILL.md, mcp.json).",
  },
  {
    id: "remote-pipe-exec",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Detects curl/wget/base64 piped directly into shell or script interpreters.",
  },
  {
    id: "hidden-unicode",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Detects Trojan Source BiDi controls, zero-width chars, and Unicode Tag characters (U+E0000..U+E007F).",
  },
  {
    id: "comment-noise-inflation",
    category: "signal-density",
    defaultSeverity: "warn",
    description: "Flags large source diffs dominated by comment/whitespace boilerplate.",
  },
  {
    id: "scattershot-diff",
    category: "signal-density",
    defaultSeverity: "warn",
    description: "Flags unfocused PRs touching many unrelated top-level repository directories.",
  },
  {
    id: "untested-large-addition",
    category: "signal-density",
    defaultSeverity: "warn",
    description: "Flags large production code additions without test updates in repos that have tests.",
  },
  {
    id: "phantom-path",
    category: "reference-integrity",
    defaultSeverity: "warn",
    description: "Detects broken relative imports and non-existent repo file paths in docs/code.",
  },
  {
    id: "hollow-stub-added",
    category: "code-completeness",
    defaultSeverity: "warn",
    description: "Detects newly added unimplemented stubs (todo!(), NotImplementedError, empty catch blocks).",
  },
  {
    id: "hardcoded-secret",
    category: "supply-chain",
    defaultSeverity: "critical",
    description: "Detects accidentally committed tokens/keys (redacted in all outputs).",
  },
  {
    id: "duplicate-pr",
    category: "duplication",
    defaultSeverity: "warn",
    description: "Detects high normalized token similarity against other open PRs or local patches.",
  },
];
