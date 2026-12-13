# Contributing to prsignal

Thank you for your interest in contributing to `prsignal`!

## Development Setup

```bash
npm ci
npm run typecheck
npm test
```

## Pull Request Guidelines

- Keep runtime dependencies at **zero** (devDependencies only for build/typecheck).
- Every new rule or bug fix must include unit tests in `test/prsignal.test.mjs`, including at least one false-positive guard test.
- Run `npm run build` so `dist/cli.mjs` and `dist/action.mjs` stay in sync with `src/`.
- Follow the project principle: **anti-slop, not anti-AI** — rules must be deterministic, explainable, and evidence-backed.
