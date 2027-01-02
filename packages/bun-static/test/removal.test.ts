import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";

const hasTier = Bun.spawnSync([bunExe(), "--static-tier", "--describe"], { env: bunEnv }).stdout.includes("INTERFACE");

async function run(cwd: string, cmd: string[], env = {}) {
  await using proc = Bun.spawn({ cmd, cwd: cwd.toString(), stderr: "pipe", env: { ...bunEnv, ...env } });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
/** The profile has not seen "main" run. */
async function build(source: string, options: string[] = [], env = {}) {
  using cwd = tempDir("bun-static-removal", { "main.mjs": "// @bun\n" + source + "\nif (process.argv[2]) main();" });
  const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--no-bundle", "--sealed"];
  expect(await run(cwd, [...command, "--record", "profile"])).toMatchObject({ exitCode: 0 });
  expect(await run(cwd, ["./main"])).toMatchObject({ exitCode: 0 });
  command.push("--profile", "profile", "--keep", "kept", ...options);
  expect(await run(cwd, command, env)).toMatchObject({ exitCode: 0 });
  return {
    actual: await run(cwd, ["./main", "all"]),
    expected: { ...(await run(cwd, [bunExe(), "main.mjs", "all"])), exitCode: 0 },
    removed: (await Bun.file(cwd + "/kept/removed.txt").text()).match(/^(dead|live)\w*(?=@)/gm)?.sort() ?? [],
    executable: Buffer.from(await Bun.file(cwd + "/main").arrayBuffer()),
  };
}

describe.concurrent.skipIf(!hasTier || isASAN)("code that is never reached", () => {
  const PROGRAM = `
function deadHelper(x) { return /only-in-a-pattern/.test(x) ? "only-in-a-helper" : { onlyInAShape: "in-both" }; }
class Shelf { deadMethod(x) { return deadHelper(x); } async *deadGenerator() { yield await 1; } liveMethod() { return "in-both"; } }
function deadBranch(x, extra) { if (extra) console.log("only-in-a-branch", deadHelper(x)); return x; }
async function deadAwait(extra) { try { if (extra) await console.log("only-in-a-try"); await 0; } finally { console.log("end"); } }
function main() { console.log(new Shelf().liveMethod(), deadBranch(1), typeof new Shelf().deadMethod); deadAwait(); }`;
  const TEXTS = ["only-in-a-pattern", "only-in-a-helper", "onlyInAShape", "only-in-a-branch", "only-in-a-try"];

  test.each(["order", "order,floor", "overlap", "removal"])("is gone with its data, without %s", async without => {
    // The floor has facts for code that has not run, and those fold its branches.
    const names = without === "removal" ? "removal,floor" : without;
    const built = await build(PROGRAM, ["--no-function-source", "--without", names]);
    expect(built.actual).toEqual(built.expected);
    expect([built.removed, TEXTS.filter(text => built.executable.includes(text))]).toEqual(
      without === "removal"
        ? [[], TEXTS]
        : [["deadAwait", "deadBranch", "deadGenerator", "deadHelper", "deadMethod"], []],
    );
  });

  test("ends the process if the proof is wrong", async () => {
    const source = `function liveOne() { return 1; } function main() { try { liveOne(); } finally { console.log("on"); } }`;
    const env = { BUN_STATIC_PLANT_REMOVAL: "liveOne" };
    const { actual: inlined } = await build(source, [], env);
    expect(inlined).toEqual({ stdout: "", stderr: expect.stringMatching(/main[^]*its build removed/), exitCode: 70 });
    const { actual } = await build(source, ["--without", "floor"], env);
    expect(actual).toMatchObject({ stdout: "", stderr: expect.stringMatching(/liveOne[^]*its build removed/) });
    expect(actual.exitCode).toBe(70);
  });

  test("fails the build if the recording has run it", async () => {
    using cwd = tempDir("bun-static-removal", {
      "main.mjs": `// @bun
function liveOne() { console.log("one"); }
function liveBranch(n) { const box = { unseen: null }; box.unseen = [n]; if (box.unseen) console.log("set"); }
liveOne(), liveBranch(process.argv.length);`,
    });
    const command = [bunExe(), join(import.meta.dir, "../cli.ts"), "main.mjs", "-o", "main", "--no-bundle", "--sealed"];
    expect(await run(cwd, [...command, "--record", "profile"])).toMatchObject({ exitCode: 0 });
    expect(await run(cwd, ["./main"])).toMatchObject({ stdout: "one\nset\n", exitCode: 0 });
    command.push("--profile", "profile");
    for (const [line, env] of [
      [2, { BUN_STATIC_PLANT_REMOVAL: "liveOne" }],
      [3, { BUN_STATIC_PLANT_BLINDNESS: "unseen" }],
    ] as const)
      expect(await run(cwd, command, env)).toMatchObject({
        stderr: expect.stringContaining(`main.mjs:${line}:1: the recording has run code`),
        exitCode: 1,
      });
    expect(await run(cwd, command)).toMatchObject({ stderr: "", exitCode: 0 });
  });

  test("is doubted like any other proof", async () => {
    const env = { BUN_STATIC_PLANT_REMOVAL: "liveMethod", BUN_STATIC_DOUBT: "1" };
    expect((await build(PROGRAM, [], env)).actual.stderr).toContain("refuted\treached");
  });

  test("is not what only the runtime or the engine calls", async () => {
    const uses = [
      "JSON.stringify({ a: { toJSON: F } })",
      "JSON.parse('1', F)",
      "JSON.stringify(1, F)",
      "'' + { toString: F }",
      "+{ valueOf: F }",
      "[[{ toString: F }]].join()",
      "[{ toLocaleString: F }].toLocaleString()",
      "[{ toString: F }, 1].sort().length",
      "({})[{ [Symbol.toPrimitive]: F }]",
      "1 instanceof { [Symbol.hasInstance]: F }",
      "'a'.replace({ [Symbol.replace]: F }, '')",
      "'a'.split({ [Symbol.split]: F })",
      "'a'.replace(/a/, F)",
      "{ const r = /a/; r.exec = F; r.test('a') }",
      "{ const r = /a/g; r.lastIndex = { valueOf: F }; r.test('a') }",
      "{ const a = [1]; a.constructor = { [Symbol.species]: F }; a.map(x => x) }",
      "{ const a = []; a.length = { valueOf: F } }",
      "{ new Uint8Array(1)[0] = { valueOf: F } }",
      "{ Promise.resolve({ then: F }) }",
      "{ (async () => ({ then: F }))() }",
      "{ (async function* () { yield { then: F } })().next() }",
      "{ for (const x of { [Symbol.iterator]: () => ({ next: () => ({}), return: F }) }) break }",
      "{ const [x] = { [Symbol.iterator]: () => ({ next: () => ({}), return: F }) } }",
      "{ const g = (function* () { yield* { [Symbol.iterator]: () => ({ next: () => ({}), throw: F }) } })(); g.next(); g.throw(1) }",
      "{ class S extends Set {} S.prototype.add = F; new S([1]) }",
      "new Set([1]).isSubsetOf({ size: 1, has: F, keys() {} })",
      "new Proxy({}, { get: F }).a",
      "({ ...Object.defineProperty({}, 'a', { get: F, enumerable: true }) })",
      "structuredClone(Object.defineProperty({}, 'a', { get: F, enumerable: true }))",
      "Object.prototype.toString.call(Object.defineProperty({}, Symbol.toStringTag, { get: F }))",
      "{ new Error('', Object.defineProperty({}, 'cause', { get: F })) }",
      "{ Object.assign(Object.defineProperty({}, 'a', { set: F }), { a: 1 }) }",
      "Bun.inspect({ [Symbol.for('nodejs.util.inspect.custom')]: F })",
      "({ all: F })[process.argv[2]]()",
      "{ try { throw { a: F } } catch (e) { e.a() } }",
      "new Function('o', 'return o.' + process.argv[2] + '()')({ all: F })",
      "(globalThis.all = F, (0, eval)(process.argv[2] + '()'))",
      "{ const t = new EventTarget(); t.addEventListener('a', { handleEvent: F }); t.dispatchEvent(new Event('a')) }",
      "{ process.on('exit', F) }",
    ].map((use, n) => "() => " + use.replace(/\bF\b/, `function live${n}() { console.log(${n}); return 1; }`));
    const { actual, expected, removed } = await build(`function main() {
  for (const use of [${uses.join(",\n")}]) try { console.log(use()); } catch (error) { console.log(error.name); }
  const f = function shown(a, b) {
    return a + b;
  };
  console.log(f.name, f.length, f.toString().includes("a + b"));
}`);
    expect({ ...actual, removed }).toEqual({ ...expected, removed: [] });
  });
});
