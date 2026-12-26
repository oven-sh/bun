import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { hasTier } from "./tier";

async function run(cwd: string, cmd: string[], env = {}) {
  if (isASAN) cmd = ["setarch", "-R", ...cmd];
  await using proc = Bun.spawn({ cmd, cwd: `${cwd}`, stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
  return stdout;
}
const build = (cwd: string, flags: string[], env = {}) =>
  run(cwd, [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", ...flags], env);

const SOURCE = `import { Readable } from "node:stream";
import { parse } from ${JSON.stringify(Bun.resolveSync("acorn", import.meta.dir))};
const rotate = (x, n) => (x << n) | (x >>> (32 - n));
async function handle(text) {
  let hash = 0;
  for await (const line of Readable.from(text.split(";")))
    for (const { type } of parse(line, { ecmaVersion: 2022 }).body.filter(node => node.end))
      for (let i = 0; i < type.length; i++) hash = rotate(hash, 5) ^ type.charCodeAt(i);
  return hash;
}
let sum = 0;
for (let n = 0; n < +process.argv[2]; n++) sum += await handle("let a = [1, 'b']; if (a) f(a.c + " + n + ")");
console.log(sum);`;

let logs = 0;
/** The blocks that a build emits with fast paths, and those that it only emits without. */
async function heats(cwd: string, flags: string[]) {
  const log = join(`${cwd}`, `heats${logs++}`);
  // Without "dist", the system library is emitted too.
  await build(cwd, flags, { BUN_STATIC_HEAT_LOG: log, BUN_STATIC_DIST: join(`${cwd}`, "none") });
  expect(await run(cwd, ["./main", "500"])).toBe(await run(cwd, [bunExe(), "main.mjs", "500"]));
  const text = await Bun.file(log).text();
  const [cold, hot] = [/^\S+(?= 0)/gm, /^\S+(?= 1)/gm].map(pattern => new Set(text.match(pattern)));
  return { hot, cold: cold.difference(hot) };
}

describe.concurrent.skipIf(!hasTier)("a profile takes no fast path from a block", () => {
  for (const flags of [["--sealed"], ["--without", "inference"]])
    test.each([0, 1, 300])(`${flags.join(" ")}, %d rounds`, async rounds => {
      using cwd = tempDir("bun-static-floor", { "main.mjs": SOURCE });
      const { hot } = await heats(cwd, flags);
      expect(hot.size).toBeGreaterThan(1000);
      await build(cwd, [...flags, "--record", "profile"]);
      await run(cwd, ["./main", `${rounds}`]);
      const lost = async (...more: string[]) =>
        hot.intersection((await heats(cwd, [...flags, "--profile", "profile", ...more])).cold);
      expect([...(await lost())]).toEqual([]);
      if (!rounds) expect((await lost("--without", "floor")).size).toBeGreaterThan(1000);
    });
});
