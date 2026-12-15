import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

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
  const names = "held,held,Model,Model,run,handler,Outer,Instance {}\n";
  const run = async (...args: string[]) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };
  const expected = { stdout: names, stderr: "", exitCode: 0 };
  expect(await run("main.mjs")).toEqual(expected);
  for (const flags of [[], ["--keep-names", "--minify-syntax"]]) {
    const built = await run("build", "--target=bun", ...flags, "main.mjs", "--outfile=out.mjs");
    expect(built.exitCode, built.stderr).toBe(0);
    expect(await run("out.mjs")).toEqual(expected);
  }
});

test("a function in a block keeps its name with --keep-names", async () => {
  using dir = tempDir("names-of-functions-in-blocks", {
    "main.js": `
if (1) { function f() {} }
function inFunction() { if (1) { function g() {} } return g.name; }
function inSwitch() { switch (1) { case 1: function h() {} } return h.name; }
console.log(f.name, inFunction(), inSwitch());
`,
  });
  const run = async (...args: string[]) => {
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  };
  const built = await run("build", "--target=bun", "--keep-names", "--minify-syntax", "main.js", "--outfile=out.js");
  expect(built.exitCode, built.stderr).toBe(0);
  expect(await run("out.js")).toEqual({ stdout: "f g h\n", stderr: "", exitCode: 0 });
});
