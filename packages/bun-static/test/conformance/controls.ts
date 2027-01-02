// Shows that a failure and a start of the engine are seen, and that the stand-ins cause neither.
// usage: bun test/conformance/controls.ts <directory>

import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { Copies, TESTS } from "./prepare";
import { childrenOf, findReference } from "./reference";
import { Executables, Tree, type Details } from "./tree";

const SUITE = `
import { bunEnv, bunExe, gcTick, isLinux, tempDir, tls } from "harness";
test("off", async () => {
  using directory = tempDir("a", { "b/c": "d" });
  await gcTick();
  expect([bunEnv, bunExe(), isLinux, tls, String(directory)]).toHaveLength(5);
  expect({ a: [Buffer.from("a"), new Map([[1, 2]])], b: "c" }).toEqual({ a: [Buffer.from("a"), new Map([[1, 2]])], b: expect.any(String) });
  expect(Buffer.from("a")).toBeBinaryType("buffer");
  expect({ a: 1 }).toMatchInlineSnapshot();
  await expect(Promise.reject(new Error("a"))).rejects.toThrow(/a/);
});
describe("", () => (new Bun.Transpiler(), test("on", () => {})));
describe("", () => test.each([1])("off", (n, done) => void setTimeout(done, n)));
test("on", () => new Bun.Transpiler());
test("fails", () => expect({ a: [1] }).toEqual({ a: [2] }));
test("fails", () => expect({ a: 1, b: 2 }).toEqual({ a: 1 }));
test("fails", () => expect(Buffer.from("a")).toEqual(Buffer.from("b")));
test("fails", () => expect(new Headers({ a: "b" })).toEqual(new Headers()));
test("fails", () => expect({ a: undefined }).toStrictEqual({}));
test("fails", () => expect({ a: { b: 1 } }).toMatchObject({ a: { b: 2 } }));
test("fails", () => void expect(async () => {}).toThrow());
test("fails", () => void expect(Promise.resolve()).rejects.toThrow());
test("fails", () => expect.assertions(1));
test("fails", done => void setTimeout(() => (expect(1).not.toBe(1), done())));
test("fails", () => (Promise.reject(new Error()), Bun.sleep(10)));
test("fails", () => process.exit(0));
test("fails", () => new Promise(() => {}));
test("fails", () => Bun.spawnSync([bunExe(), "-e", "globalThis.kept = Buffer.alloc(3.5e9, 1); await Bun.sleep(1000)"]));
test("fails", () => { for (let n = 0; n < 2000; n++) Bun.spawn(["sleep", "60"], { stdout: "ignore" }); });`;
const PARENT = `
test("has a child that is not compiled", () => {
  const { stdout } = Bun.spawnSync([process.execPath, "-e", "console.log(Bun.isStandaloneExecutable)"]);
  expect(String(stdout).trim()).not.toBe("true");
});`;
const SCRIPTS = [
  ["off", "require('../common/tmpdir').refresh(); require('../common/fixtures').readKey('agent1-key.pem')"],
  ["off", "setTimeout(common.mustCall(), 1); common.mustNotCall(); common.invalidArgTypeHelper(1)"],
  [
    "off",
    "common.hasIPv6; common.isIBMi; common.isASan; common.localhostIPv4; require('../common/crypto').hasOpenSSL3",
  ],
  ["off", "assert.deepStrictEqual({ a: [1] }, { a: [1] }); assert.rejects(Promise.reject(new Error('a')), /a/)"],
  ["off", "assert.throws(() => { throw new TypeError('a') }, { name: 'TypeError', message: /a/ })"],
  ["on", "new Bun.Transpiler()"],
  ["fails", "common.mustCall()"],
  ["fails", "common.skip()"],
  ["fails", "setTimeout(common.mustNotCall(), 1)"],
  ["fails", "setImmediate(() => assert.deepStrictEqual([1], [2]))"],
  ["fails", "assert.rejects(async () => {})"],
  ["fails", "assert.throws(() => { throw new Error('a') }, { message: 'b' })"],
  ["fails", "assert.throws(() => { throw new Error('a') }, TypeError)"],
  ["fails", "process.on('exit', () => assert(false))"],
];

const directory = mkdtempSync(resolve(process.argv[2], "controls-"));
const copies = new Copies(join(directory, "test"));
const tree = new Tree(join(directory, "tree"), process.execPath, join(import.meta.dir, "../.."), [
  "--without=inference",
]);
function check(wanted: string, { error, engine, output }: Details) {
  const seen = error ? "fails" : engine ? "on" : "off";
  console.log(seen, error?.slice(0, 100) ?? "");
  if (seen === wanted) return;
  console.log(`That should have been "${wanted}": ${output}`);
  process.exitCode = 1;
}

const suite = copies.ofText("control.test.ts", join(TESTS, "control.test.ts"), SUITE);
const alone = new Executables(tree, [suite]);
for (const [test, name] of (await alone.run(suite, { limit: 10_000 })).tests!)
  check(name.split(" ").at(-1)!, await alone.run(suite, { test, limit: 10_000 }));

const head = "const common = require('../common'), assert = require('assert');";
const path = join(TESTS, "js/node/test/parallel/control.js");
const scripts = SCRIPTS.map(([, text], n) => copies.ofText(`control-${n}.js`, path, head + text));
const batch = new Executables(tree, scripts);
for (const [n, script] of scripts.entries()) check(SCRIPTS[n][0], await batch.run(script, { limit: 10_000 }));
const module = copies.ofText("control.mjs", path, "import { mustCall } from '../common/index.mjs'; await mustCall()()");
check("off", await new Executables(tree, [module]).run(module, { limit: 10_000 }));

const parent = copies.ofText("parent.test.ts", join(TESTS, "parent.test.ts"), PARENT);
const reference = await findReference(parent, new Tree(join(directory, "plain"), process.execPath), copies);
const both = new Executables(tree, [parent], childrenOf(reference, copies));
check("off", await both.run(parent, { test: "0", limit: 10_000 }));
check("fails", await both.run(parent, { test: "0", limit: 10_000, children: "compiled" }));
if (!process.exitCode) rmSync(directory, { recursive: true });
