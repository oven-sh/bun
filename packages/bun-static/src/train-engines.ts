// bun src/train-engines.ts: runs the programs of bench/training as open ones, and writes runtime/engines.order.
// AOT skips the functions that it no longer finds, so a stale file only costs resident pages.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, compileWithRuntime } from "./compile";
import { buildEngines, ORDER } from "./engines";
import { HOME, ownFile } from "./home";
import { clearOrders, mergedOrder } from "./parts/orders";

/** What follows these is only run by few programs. */
const LINES = 1000;

const directory = (HOME.dist = mkdtempSync(join(tmpdir(), "bun-static-engines-")));
try {
  await buildEngines(directory, ([, ...args], cwd) => compileWithRuntime(["--aot-record-order", ...args], cwd));
  const [entry, outfile, profile] = ["main.js", "main", "profile"].map(name => join(directory, name));
  clearOrders(profile);
  for (const name of readdirSync(ownFile("../bench/training")).filter(name => /(?<!^common)\.js$/.test(name))) {
    writeFileSync(entry, "import " + JSON.stringify(ownFile("../bench/training", name)));
    const isBuilt = await compile(entry, { outfile, without: ["closed", "parts"], inlinesFiles: true }).catch(
      () => false,
    );
    // Some cannot be open, or need an engine of their own.
    if (!isBuilt || !readFileSync(outfile).includes("bun-static-engine/main.js")) continue;
    const order = join(profile + ".engine", name + ".order");
    const cwd = mkdtempSync(join(directory, "run-"));
    const { success } = Bun.spawnSync([outfile], { cwd, env: { BUN_AOT_ORDER_OUT: order }, timeout: 60_000 });
    console.log(name, !success ? "has failed" : existsSync(order) ? "is recorded" : "needs no engine");
  }
  writeFileSync(ORDER, mergedOrder(profile)!.split(/^/m, LINES).join(""));
} finally {
  rmSync(directory, { recursive: true });
}
process.exit();
