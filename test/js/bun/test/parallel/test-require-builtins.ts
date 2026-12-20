import { builtinModules } from "node:module";
import { tempDirWithFiles } from "./../../../../harness";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { expect } from "bun:test";

async function requireInNewProcess(builtin: string) {
  const safe = builtin.replaceAll("/", "_").replaceAll(":", "_");
  const base = safe + ".cjs";
  const dir = tempDirWithFiles("", {
    [`${base}`]: `
const builtin = ${JSON.stringify(builtin)};
console.log(builtin);
const now = performance.now();
require(builtin);
const end = performance.now();
console.log(JSON.stringify({ builtin, time: end - now }));
    `,
  });
  const path = join(dir, base);
  const proc = Bun.spawn([process.execPath, path], {
    stdio: ["inherit", "inherit", "inherit"],
    env: {
      ...process.env,
      NODE_NO_WARNINGS: "1",
    },
  });
  const exitCode = await proc.exited;
  expect({ builtin, signal: proc.signalCode, exitCode }).toEqual({ builtin, signal: null, exitCode: 0 });
}

const rest = builtinModules.values();
await Promise.all(
  Array.from({ length: availableParallelism() }, async () => {
    for (const builtin of rest) await requireInNewProcess(builtin);
  }),
);
