import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

async function run(dir: string, ...args: string[]) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    cwd: dir,
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// The transpiler moves what a variable holds to the one place where the variable is used.
test("a function or a class keeps the name of a variable that is used once", async () => {
  using dir = tempDir("names-from-variables", {
    "main.mjs": `
function arrow() { const held = () => {}; return held; }
function expression() { let held = function () {}; return held; }
function made() { const Model = class {}; return Model; }
function readsItsName() { const Model = class { static shown = this.name; }; return Model.shown; }
function inAnObject() { const run = () => {}; return { go: run }.go; }
function passed(take) { const handler = function () {}; return take(handler); }
function constructed() { const Outer = function () { this.by = new.target.name; }; return new Outer().by; }
const names = [arrow().name, expression().name, made().name, readsItsName(), inAnObject().name, passed(it => it.name), constructed()];
{ const Instance = class {}; names.push(Bun.inspect(new Instance())); }
console.log(names.join());
`,
  });
  const expected = { stdout: "held,held,Model,Model,run,handler,Outer,Instance {}\n", stderr: "", exitCode: 0 };
  expect(await run(String(dir), "main.mjs")).toEqual(expected);
  for (const flags of [[], ["--keep-names", "--minify-syntax"]]) {
    const built = await run(String(dir), "build", "--target=bun", ...flags, "main.mjs", "--outfile=out.mjs");
    expect(built.exitCode, built.stderr).toBe(0);
    expect(await run(String(dir), "out.mjs")).toEqual(expected);
  }
});

test.each([["--keep-names"], ["--keep-names", "--minify-syntax"]])(
  "a function in a block keeps its name with %s %s",
  async (...flags) => {
    using dir = tempDir("names-of-functions-in-blocks", {
      "main.js": `
if (1) { function f() {} }
if (1) { function twice() { return 1; } function twice() { return 2; } }
if (1) { function called() { return 3; } globalThis.answer = called(); }
function inFunction() { if (1) { function g() {} } return g.name; }
if (1) { function own() { return own; } }
if (1) { function replaced() { return 4; } replaced = () => 5; globalThis.inner = replaced(); }
const perTurn = [];
for (const turn of [0, 1]) { function made() { return turn; } perTurn.push(() => made()); }
console.log(f.name, twice.name, twice(), globalThis.answer, inFunction());
console.log(called.name, own.name, own() === own, replaced.name, replaced(), globalThis.inner);
console.log(made.name, perTurn.map(it => it()).join());
`,
    });
    const built = await run(String(dir), "build", "--target=bun", ...flags, "main.js", "--outfile=out.js");
    expect(built.exitCode, built.stderr).toBe(0);
    expect(await run(String(dir), "out.js")).toEqual({
      stdout: "f twice 2 3 g\ncalled own true replaced 4 5\nmade 0,1\n",
      stderr: "",
      exitCode: 0,
    });
  },
);
