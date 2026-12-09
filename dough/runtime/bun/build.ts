// usage: bun runtime/bun/build.ts [--aot] app.ts out   makes an executable, like `bun build --compile` or `bun compile`
import { rmSync } from "node:fs";
import { basename, resolve } from "node:path";
import { dough } from "./plugin.ts";

const [entry, outfile] = process.argv.slice(2).filter(arg => arg !== "--aot").map(path => resolve(path));
if (!process.argv.includes("--aot")) {
  await Bun.build({ entrypoints: [entry], target: "bun", plugins: [dough([entry], true)], compile: { outfile } });
} else {
  // It checks the types of what it compiles, and the stubs have none.
  const outdir = `${outfile}.${process.pid}`;
  await Bun.build({ entrypoints: [entry], target: "bun", plugins: [dough([entry], true, true)], outdir });
  await Bun.build({ entrypoints: [`${outdir}/${basename(entry).replace(/\.\w+$/, ".js")}`], target: "bun", compile: { outfile, aot: true } });
  rmSync(outdir, { recursive: true });
}
