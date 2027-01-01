import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { locksEnvironment } from "../../../aot/hardened";

const fixture = join(import.meta.dir, "error-settings-fixture.js");
const dir = tempDir("threads-error-settings", {});
const executable = join(String(dir), isWindows ? "program.exe" : "program");

async function run(cmd: string[], env = {}) {
  // That timer would end the turn of a thread that sleeps.
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, BUN_GC_TIMER_DISABLE: "1", ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

beforeAll(async () => {
  expect(await run([bunExe(), "compile", fixture, "--outfile", executable])).toMatchObject({ exitCode: 0 });
}, 300_000);

afterAll(() => dir[Symbol.dispose]());

const oneCarrier = { BUN_JSC_jsThreadCarriers: "1", BUN_JSC_jsThreadSpareCarriers: "0" };

describe.each([
  ["bun --useJSThreads", [bunExe(), "--useJSThreads", fixture], {}],
  ["bun --useJSThreads, one carrier", [bunExe(), "--useJSThreads", fixture], oneCarrier],
  ["bun compile", [executable], {}],
  ["bun compile, one carrier", [executable], oneCarrier],
  [
    "bun compile, Threads move",
    [executable],
    { BUN_JSC_useJSThreadMigration: "1", BUN_JSC_jsThreadsMoveAtEveryWait: "1" },
  ],
])("Error.stackTraceLimit and Error.prepareStackTrace: %s", (_, cmd, env) => {
  test.concurrent
    .skipIf(locksEnvironment && Object.keys(env).length > 0)
    .each([
      "two Threads swap",
      "the main thread swaps too",
      "other ways to store",
      "nested swaps in a loop, on all threads",
      "what a Thread leaves is everybody's once it has been joined",
      "what is left is everybody's after each turn",
      "a new Thread has what its starter has stored",
      "a restore does not undo what another thread has installed",
      "a descriptor restores the hook",
      "a thread that has only read them freezes the latest settings",
      "a wait passes a restore on",
      "waiting for a Lock does not pass a swap on",
      "a store that is passed on after Error has been frozen has no effect",
      "a change of attributes loses no store",
      "a hook is kept alive",
      "built-in modules do not pass a swap on",
      "a limit that has been deleted or redefined is an ordinary property",
      "another thread freezes Error",
      "a store to another receiver is not a setting",
      "Atomics operations throw",
      "a listener for unhandled rejections has a turn of its own",
      "there are copies for eight realms",
      "each realm has its own limit",
      "many realms in one turn",
      "a turn without microtasks",
      "a Thread that is started during a swap does not keep the value",
      "a swap to the old value after the start of a Thread",
      "the turn that ends last wins",
      "the start of a Thread refreshes the copy",
      "servers on all threads swap for each request",
      "a wait that does not block does not pass a swap on",
      "a restore after join() undoes what the Thread has left",
      "a thread that has swapped sees a later setting after a wait",
      "join() passes on a store that follows a read",
      "a wait that does not block catches up",
      "a thread pins the hook that it has read",
      "a thread freezes what it has stored",
    ])("%s", async name => {
    expect(await run([...cmd, name], env)).toEqual({ stdout: "ok\n", stderr: "", exitCode: 0 });
  });
});

test.concurrent.each([
  "",
  "Error[key] = undefined",
  "Error[key] = -0, show(), Error[key] = NaN, show(), Error[key] = 1.5, show(), Error[key] = '2'",
  "delete Error[key]",
  "TypeError[key] = value, console.log(Object.hasOwn(TypeError, key), RangeError[key])",
  "Reflect.set(Error, key, value, {})",
  "new Proxy(Error, {})[key] = value",
  "Object.defineProperty(Error, key, { get: () => value })",
  "Object.defineProperty(Error, key, { value, writable: false })",
  "Error[key] = value, Object.freeze(Error)",
  // Without threads a hook that is stored after this is never called.
  "if (key === 'stackTraceLimit') Object.seal(Error)",
  "Error[key] = value, Object.seal(Error)",
  "Error[key] = value, Object.seal(Error), console.log([{ configurable: true }, { enumerable: true }, { enumerable: false }, { get() {} }, {}, { writable: false }, { writable: true }].map(it => Reflect.defineProperty(Error, key, it)))",
  "require('bun:test').spyOn(Error, key, 'get').mockRestore()",
  "require('bun:test').spyOn(Error, key, 'set').mockRestore()",
  "const spy = require('bun:test').spyOn(Error, key); console.log(typeof Error[key], spy.mock.calls), spy.mockRestore()",
])("one thread sees the same as without threads: %s", async change => {
  for (const [key, value] of [
    ["stackTraceLimit", "1"],
    ["prepareStackTrace", "() => 'hook'"],
  ]) {
    const source = `
      const key = "${key}", value = ${value};
      function show() {
        console.log(Object.getOwnPropertyDescriptor(Error, key), Reflect.ownKeys(Error), { ...Error }, new Error().stack);
      }
      ${change};
      show(), await new Promise(setImmediate), show(), console.log(Reflect.set(Error, key, value)), show();`;
    const [without, withThreads] = await Promise.all(
      [[], ["--useJSThreads"]].map(flags => run([bunExe(), ...flags, "-e", source])),
    );
    expect(withThreads).toEqual({ stdout: without.stdout, stderr: "", exitCode: 0 });
  }
});

test.concurrent("toThrow() does not pass a swap on", async () => {
  const source = `
    const { expect } = require("bun:test"), state = { step: 0 };
    new Thread(() => (Atomics.wait(state, "step", 0), Atomics.store(state, "step", Error.stackTraceLimit)));
    Error.stackTraceLimit = 3;
    expect(async () => { throw new Error(); }).toThrow();
    Atomics.store(state, "step", 1), Atomics.notify(state, "step");
    for (let i = 0; i < 60_000 && Atomics.load(state, "step") === 1; i++) Bun.sleepSync(1);
    console.log(state.step, Error.stackTraceLimit);`;
  expect(await run([bunExe(), "--useJSThreads", "-e", source])).toEqual({ stdout: "10 3\n", stderr: "", exitCode: 0 });
});
