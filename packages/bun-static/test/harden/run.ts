// Runs the entry points in this directory one after another, each for that long. The exit codes are those of common.ts.
// bun test/harden/run.ts <seed> <seconds> [name...]

import { readdirSync } from "node:fs";
import { join } from "node:path";

const [seed = "1", seconds = "180", ...chosen] = process.argv.slice(2);
// What an entry point needs is in the folder of its name.
const all = readdirSync(import.meta.dir).flatMap(file => /^(?!common\.|run\.)(\w+)\.ts$/.exec(file)?.[1] ?? []);
const codes = (chosen.length ? chosen : all.sort()).map(name => {
  if (!all.includes(name)) return (console.log("CANNOT CHECK: there is no " + name), 2);
  const cmd = [process.execPath, join(import.meta.dir, name + ".ts"), seed, seconds];
  return Bun.spawnSync({ cmd, stdout: "inherit", stderr: "inherit" }).exitCode;
});
process.exit(codes.includes(1) ? 1 : codes.length && codes.every(code => code === 0) ? 0 : 2);
