import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { chains } from "./compute/chains";
import wasm from "./compute/wasm";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, BUN_STATIC_STATS: "1" } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const MODES = {
  default: ["--check"],
  unchecked: [],
  closed: ["--strict"],
  unchained: ["--strict", "--without", "chains"],
  inferred: ["--check", "--without", "parts"],
  "inferred, unchecked": ["--without", "parts"],
  open: ["--check", "--without", "closed,layouts"],
  parts: ["--check", "--without", "inference"],
};

/** A program only needs the engine if it is given an argument. */
describe.concurrent.skipIf(!hasTier).each([
  ["evaluator", ["default", "inferred", "parts"]],
  ["scaling", ["unchecked", "open"]],
  ["dynamic", ["open"]],
  ["made", ["default", "open"]],
  ["wasm", ["default", "parts"]],
  ["searches", ["default", "parts"]],
  ["jobs", ["default", "open", "parts"]],
  ["handles", ["inferred", "open", "parts"]],
  ["shortcuts", ["default", "unchecked", "open", "parts"]],
  ["keys", ["default", "unchecked", "open", "parts"]],
  ["forwards", ["unchecked", "inferred", "inferred, unchecked", "open", "parts"]],
  ["lists", ["unchecked", "inferred", "inferred, unchecked", "open", "parts"]],
  ["numbers", ["default", "closed", "open", "parts"]],
  ["rooms", ["default", "closed", "open"]],
  ["members", ["default", "closed", "open"]],
  ["chains", ["default", "closed", "unchained", "open"]],
  ["disturbed", ["parts"]],
  ["names", ["inferred, unchecked"]],
  ["inherited", ["default", "inferred"]],
  ["watches", ["unchecked", "inferred, unchecked"]],
] as const)("%s", (name, modes) => {
  test.each([...modes])("%s", async mode => {
    const generated = name === "wasm" ? wasm : name === "chains" && chains(1);
    const source = generated || (await Bun.file(join(import.meta.dir, "compute", `${name}.js`)).text());
    using directory = tempDir("bun-static-compute", { "main.mjs": source });
    const [entry, exe] = [`${directory}/main.mjs`, `${directory}/main`];
    expect(await run(bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", exe, ...MODES[mode])).toMatchObject({
      exitCode: 0,
    });
    for (const args of [[], ["more"]]) {
      const [actual, expected] = await Promise.all([run(exe, ...args), run(bunExe(), entry, ...args)]);
      expect(actual.stdout).toBe(expected.stdout);
      if (!args.length) expect(actual.stderr).not.toContain("starting the engine");
      expect([actual.exitCode, expected.exitCode]).toEqual([0, 0]);
    }
  });
});

test.concurrent.skipIf(!hasTier || isASAN)("frees what the engine has serialized", async () => {
  using directory = tempDir("bun-static-compute", {
    "main.mjs": `let [first, most] = [0, 0];
      for (let round = 0; round < 500 * process.argv.length; round++) {
        Bun.inspect(Array.from({ length: 500 }, (_, id) => ({ id, name: "name " + id, tags: [round], at: { id } })));
        [first, most] = [first || process.memoryUsage.rss(), Math.max(most, process.memoryUsage.rss())];
      }
      console.log(most - first);`,
  });
  const exe = `${directory}/main`;
  await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, "--without", "parts");
  expect(parseInt((await run(exe)).stdout)).toBeLessThan(50e6);
});

test.concurrent.skipIf(!hasTier || isASAN).each(["parts", "parts,closed"])(
  "frees long lists that the engine has printed, --without %s",
  async without => {
    using directory = tempDir("bun-static-compute", {
      "main.mjs": `const list = length => Array.from({ length }, (_, id) => ({ id, name: "name " + id, tags: [id], at: { id } }));
        // The engine has a wrapper of this one, which has to stay.
        const held = list(200), event = new CustomEvent("a", { detail: held });
        let [first, most] = [0, 0];
        for (let round = 0; round < 50 * process.argv.length; round++) {
          Bun.inspect(list(20000)), Bun.inspect(held);
          [first, most] = [first || process.memoryUsage.rss(), Math.max(most, process.memoryUsage.rss())];
        }
        console.log(event.detail === held ? most - first : "lost");`,
    });
    const exe = `${directory}/main`;
    await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, "--without", without);
    expect(parseInt((await run(exe)).stdout)).toBeLessThan(50e6);
  },
);

// Only a build with assertions validates.
test.concurrent.skipIf(!hasTier)("checks for exceptions while it cuts a list for a printer", async () => {
  using directory = tempDir("bun-static-compute", {
    "main.mjs": `console.log(Bun.inspect(Array.from({ length: 100 * process.argv.length }, (_, id) => ({ id }))));`,
  });
  const exe = `${directory}/main`;
  await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, "--without", "parts");
  expect((await run("env", "BUN_JSC_validateExceptionChecks=1", exe)).stdout).toContain("100 more items");
});

const COLUMNS = JSON.stringify(Array.from({ length: 60 }, (_, n) => `column${n}`));
test.concurrent.skipIf(!hasTier || isASAN).each([
  [
    "lists that stay empty have no room",
    `const nodes = Array.from({ length: 5e5 * process.argv.length }, () => ({ list: null }));
    const before = process.memoryUsage.rss();
    for (const node of nodes) node.list = [];
    nodes[0].list.push(before / 3);
    console.log(process.memoryUsage.rss() - before, nodes.some(node => node.list[0] < 0));`,
    32e6,
  ],
  [
    "reading keys in order makes no index",
    `const first = {};
    for (const key of ${COLUMNS}) first[key] = process.argv.length;
    const rows = Array.from({ length: 5e4 }, () => ({ ...first }));
    let [before, sum] = [process.memoryUsage.rss(), 0];
    for (const row of rows) for (const key in row) sum += row[key];
    console.log(process.memoryUsage.rss() - before, sum, rows.length);`,
    16e6,
  ],
])("%s", async (_, source, most) => {
  using directory = tempDir("bun-static-compute", { "main.mjs": source });
  const exe = `${directory}/main`;
  await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe);
  expect(parseInt((await run(exe)).stdout)).toBeLessThan(most);
});

const DISALLOW = "--disallow-code-generation-from-strings";
test.concurrent.skipIf(!hasTier).each([
  ["in the environment", [], ["env", `BUN_OPTIONS=${DISALLOW}`]],
  ["built in", ["--without", "inference", `--exec-argv=${DISALLOW}`], []],
])("evaluates nothing if that is disallowed %s", async (_, flags, launcher) => {
  using directory = tempDir("bun-static-compute", {
    "main.mjs": `const text = String(process.argv.length);
      for (const f of [() => eval(text), () => (0, eval)(text), () => new Function(text)()])
        try { console.log(f()); } catch (error) { console.log(error.name); }`,
  });
  const exe = `${directory}/main`;
  await run(bunExe(), join(import.meta.dir, "../cli.ts"), `${exe}.mjs`, "-o", exe, ...flags);
  expect(await run(...launcher, exe)).toMatchObject({ stdout: "EvalError\n".repeat(3), exitCode: 0 });
});
