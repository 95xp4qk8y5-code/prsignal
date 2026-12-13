import { build } from "esbuild";
import { chmodSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

mkdirSync("dist", { recursive: true });

const common = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: false,
  minify: false,
  legalComments: "inline",
  logLevel: "info",
};

await build({
  ...common,
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.mjs",
  banner: {
    js: "#!/usr/bin/env node",
  },
});
chmodSync("dist/cli.mjs", 0o755);

await build({
  ...common,
  entryPoints: ["src/action.ts"],
  outfile: "dist/action.mjs",
});

await build({
  ...common,
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.mjs",
});

execFileSync("npx", ["tsc", "--emitDeclarationOnly"], { stdio: "inherit" });
