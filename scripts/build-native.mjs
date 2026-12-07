// Builds the static web bundle for the Capacitor Android app into dist/.
// The project is copied to .native-build so that server-only API routes, which cannot be exported,
// are left out without touching the real source tree.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, sep } from "node:path";

const root = process.cwd();
const { loadEnvConfig } = createRequire(join(root, "package.json"))("@next/env");
loadEnvConfig(root);
const stage = join(root, ".native-build");
const skipped = [join("src", "app", "api"), join("public", "ai-runtime")].map((path) => join(root, path));

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage);
for (const entry of ["src", "public", "package.json", "tsconfig.json", "next.config.ts", "next-env.d.ts", "eslint.config.mjs", "postcss.config.mjs"]) {
  if (!existsSync(join(root, entry))) continue;
  cpSync(join(root, entry), join(stage, entry), {
    recursive: true,
    filter: (source) => !skipped.some((path) => source === path || source.startsWith(path + sep)),
  });
}

const next = createRequire(join(root, "package.json")).resolve("next/dist/bin/next");
const result = spawnSync(process.execPath, [next, "build", "--webpack"], {
  cwd: stage,
  stdio: "inherit",
  env: { ...process.env, CLIPNEST_NATIVE: "1", NODE_OPTIONS: process.env.NODE_OPTIONS ?? "--max-old-space-size=2048" },
});
if (result.status !== 0 || !existsSync(join(stage, "dist", "index.html"))) {
  rmSync(stage, { recursive: true, force: true });
  console.error("Native web build failed.");
  process.exit(result.status || 1);
}

rmSync(join(root, "dist"), { recursive: true, force: true });
cpSync(join(stage, "dist"), join(root, "dist"), { recursive: true });
rmSync(stage, { recursive: true, force: true });
console.log("Native web bundle written to dist/.");
