// bun pack.ts [directory]: makes a package that needs no checkout, for the Bun that runs this. It publishes nothing.

import { cpSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import manifest from "./package.json";
import { refuseOtherBun, REVISION, ROOT } from "./src/checkout";
import { forEachSource } from "./src/dist";
import { ownFile } from "./src/home";
import { runBun } from "./src/tools";

refuseOtherBun();
using stage = mkdtempDisposableSync(join(tmpdir(), "bun-static-"));
/** Each file is where it is in the repository. */
const staged = (path: string) => join(stage.path, relative(ROOT, path));
const add = (path: string) => cpSync(path, staged(path), { recursive: true });

forEachSource((name, _, path) => /^acorn$|\.md$|\/tsconfig\.json$/.test(name) || add(path));
for (const name of ["index.ts", "lint", "package.json", "README.md", "DESIGN.md", "../../LICENSE.md"])
  add(ownFile("..", name));
writeFileSync(staged(REVISION), Bun.revision);
const outer = {
  ...manifest,
  version: Bun.version,
  bin: { "bun-static": "packages/bun-static/cli.ts" },
  exports: { ".": "./packages/bun-static/index.ts", "./lint": "./packages/bun-static/lint/index.js" },
  scripts: { build: "bun packages/bun-static/build.ts" },
};
writeFileSync(join(stage.path, "package.json"), JSON.stringify(outer, null, 2));
const args = ["pm", "pack", "--quiet", "--destination", resolve(process.argv[2] ?? ".")];
console.log(`${await runBun(args, undefined, stage.path)}`.trim());
