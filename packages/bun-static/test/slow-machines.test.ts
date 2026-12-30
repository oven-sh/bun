// The build runs a program's top level once for each plan, with a time limit. The load of the machine must not choose among the plans.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

/** One run seems to take six seconds. */
const PRELOAD = `import vm from "node:vm";
import { HOME } from ${JSON.stringify(join(import.meta.dir, "../src/home.ts"))};
const [{ runInContext }, { CAUSE, SLOW_RUN }] = [vm, process.env];
let [count, user] = [0, 0];
process.threadCpuUsage = () => ({ user, system: 0 });
vm.runInContext = (code, context, options) => {
  if (!options?.timeout || ++count !== +SLOW_RUN || (CAUSE !== "interpreter" && options.timeout > 6000))
    return runInContext(code, context, options);
  if (CAUSE === "processor") user += 1000 * options.timeout;
  if (CAUSE === "interpreter")
    Object.defineProperty(HOME, "compiler", { configurable: true, get: () => delete HOME.compiler });
  throw Object.assign(new Error("timed out"), { code: "ERR_SCRIPT_EXECUTION_TIMEOUT" });
};
process.on("exit", () => require("node:fs").writeFileSync("count", String(count)));`;

const MARK = "bun static tier image:\0\0";
const hashOfImage = (file: Buffer) => Bun.hash(file.subarray(file.readUInt32LE(file.indexOf(MARK) + MARK.length)));
async function build(source: string, flags: string[], CAUSE = "", run = 0) {
  using cwd = tempDir("bun-static-slow-machines", {
    "main.mjs": `const root = Math.sqrt(2);\nconsole.log(root);\nconst n = process.argv.length;\n${source}`,
    "slow.mjs": PRELOAD,
  });
  const command = [bunExe(), "--preload", "./slow.mjs", join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main"];
  await using proc = Bun.spawn([...command, "--without", "bootstrap", ...flags], {
    cwd: String(cwd),
    env: { ...bunEnv, CAUSE, SLOW_RUN: String(run) },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const image = exitCode ? undefined : hashOfImage(readFileSync(`${cwd}/main`));
  return { runs: +readFileSync(`${cwd}/count`, "utf8"), result: { stdout, stderr, exitCode, image } };
}

const FINDS_METHOD = `const data = { list: [n, 1] };
function at(...keys) { let o = data; for (const key of keys) o = o?.[key]; return o; }
const [self, name] = "list.toSorted".slice(n >> 3).split(".");
console.log(JSON.stringify(at(self, name).call(at(self))));`;
const COMPUTES = `Array.prototype.x = n; console.log([].x);
if (n > 9) require("node:child_process").spawn("true");
const f = k => (k < 2 ? k : f(k - 1) + f(k - 2)); console.log(f(9 * n));`;

describe.concurrent.skipIf(!hasTier)("the last plan of a program that", () => {
  for (const [name, source, ...flags] of [
    ["calls a method by a computed key", FINDS_METHOD],
    ["may have preloads", "console.log(n);", "--allow-code-from-disk"],
    ["mostly computes", COMPUTES],
  ]) {
    let usual: ReturnType<typeof build> | undefined;
    async function usualBuild() {
      const built = await (usual ??= build(source, flags));
      expect(built.result).toMatchObject({ stderr: "", exitCode: 0 });
      expect(built.runs).toBeGreaterThan(1);
      return built;
    }
    test(`${name} gets a JIT if it needs one`, async () => {
      const { result } = await build(source, flags, "interpreter", (await usualBuild()).runs);
      expect(result).toMatchObject({ stderr: "error: the program needs a JIT\n", exitCode: 1 });
    });
    // An open plan may run statements that the closed one has not.
    for (const cause of source === COMPUTES ? ["pause"] : ["pause", "processor"])
      test(`${name} stays the same if a ${cause} delays it`, async () => {
        const { runs, result } = await usualBuild();
        expect((await build(source, flags, cause, runs)).result).toEqual(result);
      });
  }
});

test.concurrent.skipIf(!hasTier)("a pause does not cut the first plan short", async () => {
  const [usual, paused] = await Promise.all([build("", []), build("", [], "pause", 1)]);
  expect(paused).toEqual({ runs: usual.runs + 1, result: { ...usual.result, exitCode: 0 } });
});
