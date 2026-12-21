// The step of build.ts that makes what parts/precompiled.ts reads.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileFastest } from "./bootstrap";
import { HOME } from "./home";
import { writeCatalog } from "./system";

/** One for each variant of the code: the second may set time limits. The rest of it is there to make no difference. */
const PROGRAMS = ["var plain;", 'var Buffer = ["node:vm", new WeakRef(Bun.deepMatch)];\nDate.now = setTimeout = 0;'];

export async function precompileLibrary(dist: string) {
  const [directory, cwd] = [join(dist, "library"), join(dist, "library/scratch")];
  mkdirSync(cwd, { recursive: true });
  writeCatalog(directory);
  const env = { ...process.env, BUN_STATIC_HOME: JSON.stringify(HOME) };
  const builds = PROGRAMS.map((program, n) => {
    writeFileSync(join(cwd, `${n}.js`), `// @bun\n${program}\n`);
    return Bun.spawn([HOME.bun, import.meta.path, `${n}`], { cwd, env }).exited;
  });
  if ((await Promise.all(builds)).some(Boolean)) throw new Error("the system library does not compile");
  rmSync(cwd, { recursive: true });
}

if (import.meta.main) {
  const outfile = process.argv[2];
  await compileFastest(`${outfile}.js`, { outfile, noBundle: true, precompiles: true });
}
