// A build without trust survives wrong facts. The solver is made to miss each assignment to "unseen". See also harden/lies.ts.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

const [RIGHT, RULED_OUT] = ["right", "ruled out"];
/** What the solver takes "v" for, what it is in the last round, its use, and how that ends. */
const CASES: Record<string, [string, string, string, string]> = {
  slot: ["{ a: 1, b: 2 }", "{ b: 3 }", "v.b", RIGHT],
  pointer: ["{ a: [1] }", "0.5", "v.a", RIGHT],
  store: ["{ a: 1, b: 2 }", "[7]", "((v.b = n), v)", RIGHT],
  absent: ["{ a: 1 }", "{ b: 3 }", "v.b", RIGHT],
  element: ["[1, 2]", "'st'", "v[1]", RIGHT],
  callee: ["x => x + 1", "x => x + 2", "v(n)", RIGHT],
  builtin: ["new Set([1])", "{ has: x => x }", "v.has(n)", RIGHT],
  branch: ["undefined", "1", "v ? String(n) : 2", "removed"],
  lent: ["x => x.n", "keep", "v({ n })", RULED_OUT],
  receiver: ["[1]", "Object.assign([1], { some: keep })", "v.some(x => x === n)", RULED_OUT],
  key: ["n", "'a'", "({ a: { n } })[v]", RIGHT],
  changed: ["[1]", "", "v.some((change(v), x => x === n))", RULED_OUT],
  species: ["[1]", "", "v.map(x => o, divert(v)).length", RULED_OUT],
  optional: ["[1]", "", "v.map?.((divert(v), x => o)).length", RULED_OUT],
  rare: ["[1]", "", "n === 1 && v.map((divert(v), x => o)).length", RULED_OUT],
};
const SOURCE = `const hide = x => { try { throw x; } catch (hidden) { return hidden; } };
  let late = false;
  const kept = [], keep = hide(x => kept.push(x));
  function change(v) { const box = { unseen: hide({}) }; if (late) (box.unseen = v), (box.unseen.some = keep); }
  const keeper = hide({ [Symbol.species]: function () { return kept; } });
  function divert(v) { const box = { unseen: hide({}) }; if (late) (box.unseen = v), (box.unseen.constructor = keeper); }
  ${Object.entries(CASES)
    .map(
      ([name, [believed, actual, use]]) => `
  function ${name}Value(n) { const box = { unseen: ${believed} }; if (late) ${actual && `box.unseen = hide(${actual})`}; return box.unseen; }
  function ${name}(n) { const v = ${name}Value(+n), o = { n }; return ${use}; }`,
    )
    .join("")}
  for (const f of hide([${Object.keys(CASES)}])) {
    for (let n = 0; n < 2000; n++) f(n);
    if (f.name === process.argv[2]) (late = true), console.log(JSON.stringify(f(1))), (late = false);
  }
  export {};`;

function inDirectory(cwd: string) {
  async function run(...cmd: string[]) {
    if (isASAN) cmd.unshift("setarch", "-R");
    await using proc = Bun.spawn({
      cmd,
      cwd,
      stderr: "pipe",
      env: { ...bunEnv, BUN_STATIC_PLANT_BLINDNESS: "unseen" },
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr: exitCode ? stderr : "", exitCode };
  }
  async function build(flags: string) {
    const args = `main.mjs -o main --sealed ${flags}`.split(" ");
    expect(await run(bunExe(), join(import.meta.dir, "../cli.ts"), ...args)).toMatchObject({ stderr: "", exitCode: 0 });
  }
  return { run, build };
}

describe.concurrent.skipIf(!hasTier)("guards", () => {
  test.each(["--without trust", "--without trust --profile profile"])("%s", async flags => {
    using directory = tempDir("bun-static-guards", { "main.mjs": SOURCE });
    const { run, build } = inDirectory(`${directory}`);
    if (flags.includes("profile")) (await build("--record profile"), await run("./main"));
    await build(flags);
    expect(await run("./main")).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    const [actual, expected] = [{}, {}] as Record<string, unknown>[];
    for (const [name, [, , , end]] of Object.entries(CASES)) {
      const stderr = expect.stringMatching(new RegExp(`^in ${name}\\(\\)\n.*its build ${end}`));
      actual[name] = await run("./main", name);
      expected[name] = end === RIGHT ? await run(bunExe(), "main.mjs", name) : { stdout: "", stderr, exitCode: 70 };
    }
    expect(actual).toEqual(expected);
  });

  test.each(["", " --no-function-source"])("a right fact about a function passes its guard%s", async flag => {
    using directory = tempDir("bun-static-guards", {
      "main.mjs": `const all = [x => x.n + 1, x => x.n * 2];
        function lend(n) { return all[n & 1]({ n }); }
        function pick(n) { return n & 1 ? x => x.n + 1 : x => x.n * 2; }
        function use(n) { const f = pick(n); return f({ n }); }
        let sum = 0;
        for (let n = process.argv.length; n < 2000; n++) sum += lend(n) + use(n);
        console.log(sum);
        export {};`,
    });
    const { run, build } = inDirectory(`${directory}`);
    await build("--without trust" + flag);
    expect(await run("./main")).toEqual(await run(bunExe(), "main.mjs"));
  });

  test("the same facts mislead a build with trust", async () => {
    using directory = tempDir("bun-static-guards", { "main.mjs": SOURCE });
    const { run, build } = inDirectory(`${directory}`);
    (await build("--record profile"), await run("./main"));
    await build("--profile profile");
    expect((await run("./main", "callee")).stdout).toBe("2\n");
  });
});
