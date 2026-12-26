import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { casesOf } from "./fuzzers/evaluator/texts";
import { hasTier } from "./tier";

async function run(...cmd: string[]) {
  if (isASAN) cmd.unshift("setarch", "-R");
  await using proc = Bun.spawn({ cmd, stderr: "pipe", env: { ...bunEnv, BUN_STATIC_STATS: "1" } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(exitCode, stderr).toBe(0);
  return { stdout, stderr };
}
const local = (path: string) => join(import.meta.dir, path);
const build = (entry: string, exe: string, ...flags: string[]) =>
  run(bunExe(), local("../cli.ts"), entry, "-o", exe, ...flags);
/** Returns whether the engine has started. */
async function compare(entry: string, exe: string, ...args: string[]) {
  const [actual, expected] = await Promise.all([run(exe, ...args), run(bunExe(), entry, ...args)]);
  expect(actual.stdout.split("\n")).toEqual(expected.stdout.split("\n"));
  return actual.stderr.includes("starting the engine");
}
const casesIn = async (name: string) =>
  (await Bun.file(local(`evaluator/${name}.txt`)).text()).split("\n").map(text => ["call", text]);

test.skipIf(!hasTier).each([
  ["const C = isAsync ? Other : Function;", true],
  ["var Made = context.Function, other;", true],
  ["Reflect.construct(Function, parts);", true],
  ["new globalThis.Function(text);", true],
  ["const C = Object.getPrototypeOf(async function() {}).constructor;", true],
  ["const C = function* () {\n  yield;\n}.constructor;", true],
  ["x instanceof Function;", false],
  ["const props = { done: { type: Function, required: true } };", false],
  ["x.constructor === Function;", false],
  ["const { call } = Function.prototype;", false],
  ["const kind = Kind.Function;", false],
  ['const root = self || Function("return this")();', false],
  ["const name = (async () => {}).constructor.name;", false],
])("a program in parts that spells %j has the evaluator: %p", async (source, expected) => {
  const [{ mayEvaluate }, { ProgramText }] = await Promise.all([import("../src/library"), import("../src/text")]);
  expect(mayEvaluate(new ProgramText(source))).toBe(expected);
});

describe.concurrent.skipIf(!hasTier).each([
  ["open", ["--check", "--without", "closed"]],
  ["parts", ["--check", "--without", "inference"]],
])("%s", (mode, flags) => {
  // An open program leaves some of the modules that these use to the engine.
  const needsEngine = mode === "open";

  test("the language", async () => {
    using directory = tempDir("bun-static-evaluator", {
      valid: JSON.stringify(await casesIn("valid")),
      invalid: JSON.stringify([...(await casesIn("invalid")), ...(await casesIn("valid"))]),
      marked: JSON.stringify([["call", "/* bun:jsc */"]]),
      scripts: JSON.stringify([
        ["indirect", "class A {}; date = new Date(0); pattern = /a/g; read = () => [+date, pattern.lastIndex]; 0"],
        ["indirect", "var other; date.setTime(5); pattern.test('a'); read()"],
        ["call", "class A {}; const { indices } = /(b)/d.exec('abc'); return indices[1]"],
      ]),
      random: JSON.stringify([...casesOf(2, 500), ...casesOf(4, 500)]),
    });
    const [entry, exe] = [local("fuzzers/evaluator/host.js"), `${directory}/main`];
    await build(entry, exe, ...flags);
    expect(await compare(entry, exe, `${directory}/valid`)).toBe(needsEngine);
    expect(await compare(entry, exe, `${directory}/invalid`)).toBe(true);
    // Other tests start the engine like that.
    expect(await compare(entry, exe, `${directory}/marked`)).toBe(true);
    await compare(entry, exe, `${directory}/scripts`);
    await compare(entry, exe, `${directory}/random`);
  });

  test("compiling a text runs no code of the program", async () => {
    using directory = tempDir("bun-static-evaluator", {});
    const [entry, exe] = [local("evaluator/replaced.js"), `${directory}/main`];
    await build(entry, exe, ...flags);
    await compare(entry, exe, local("evaluator/valid.txt"));
  });

  test("the file of a frame", async () => {
    // Its length takes two bytes.
    const name = "d\xe9j\xe0 vu".repeat(10);
    using directory = tempDir("bun-static-evaluator", {
      [name + ".js"]: `const f = Function("return new Error(" + process.argv.length + ")");
        const { stack } = f();
        Error.prepareStackTrace = (_, sites) => sites[0].getFileName();
        console.log(JSON.stringify([process.argv[1], /file:[^:]*/.exec(stack)[0], f().stack]));`,
    });
    const exe = `${directory}/${name}`;
    await build(`${exe}.js`, exe, ...flags.filter(flag => flag !== "--check"));
    const [script, ...files] = JSON.parse((await run(exe)).stdout);
    expect(script).toContain(name);
    expect(files).toEqual(Array(2).fill(`file://${encodeURI(script)}`));
  });

  test("a text does not find the global variables of the compiler", async () => {
    using directory = tempDir("bun-static-evaluator", {
      "main.js": `import { Readable } from "node:stream";
        console.log(typeof Readable);
        for (const name of process.argv.slice(2))
          console.log(name, Function("return typeof " + name)(), eval("typeof " + name), name in globalThis);`,
    });
    const exe = `${directory}/main`;
    await build(`${exe}.js`, exe, ...flags);
    await compare(`${exe}.js`, exe, "__module", "__annotations", "__evalIn", "__later", "__parts");
  });

  test("a text reads what the program does not spell of a match", async () => {
    using directory = tempDir("bun-static-evaluator", {
      "main.js": `for (const text of process.argv.slice(2)) console.log(Function(text)());`,
    });
    const exe = `${directory}/main`;
    await build(`${exe}.js`, exe, ...flags);
    const texts = [
      "const R = RegExp; /(a)/.test('a'); return R.$1",
      "/()(b)/.test('b'); const{$2}=RegExp; return $2",
      "/c/.test('c'); return RegExp?.lastMatch",
      "const { indices } = /(d)/d.exec('cd'); return String(indices)",
      "const { indices } = new RegExp('e', 'd').exec('de'); return String(indices)",
    ];
    expect(await compare(`${exe}.js`, exe, ...texts)).toBe(true);
    expect(await compare(`${exe}.js`, exe, "const { indices } = { indices: { $1: 'a' } }; return indices.$1")).toBe(
      false,
    );
  });

  test("a program can have a global variable named __parts", async () => {
    using directory = tempDir("bun-static-evaluator", {
      "main.js": "globalThis.__parts = [process.argv.length]; console.log(__parts);",
    });
    const exe = `${directory}/main`;
    await build(`${exe}.js`, exe, ...flags);
    await compare(`${exe}.js`, exe);
  });

  test("a stack trace after the strings of its text have been compressed", async () => {
    using directory = tempDir("bun-static-evaluator", {
      "main.js": `const f = Function("//\\n".repeat(1500 * process.argv.length) + "return new Error().stack");
        for (let n = 0; n < 20; n++) {
          console.log(/:(\\d+):/.exec(f())[1]);
          Bun.gc(true);
          await new Promise(resolve => setTimeout(resolve, 1));
        }`,
    });
    const exe = `${directory}/main`;
    await build(`${exe}.js`, exe, ...flags);
    for (const seed of [1, 2, 3, 4])
      expect((await run("env", `BUN_STATIC_STRESS=${seed}`, exe)).stdout).toBe("3003\n".repeat(20));
  });

  test("with compiled code and with the engine", async () => {
    using directory = tempDir("bun-static-evaluator", {});
    const [entry, exe] = [local("evaluator/mixed.js"), `${directory}/main`];
    await build(entry, exe, ...flags);
    expect(await compare(entry, exe)).toBe(needsEngine);
    expect(await compare(entry, exe, "engine")).toBe(true);
  });
});
