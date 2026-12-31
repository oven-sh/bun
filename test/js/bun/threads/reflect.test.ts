import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { compiled, run as runWithSchedule, waysFromSource } from "./schedules";

const fixture = join(import.meta.dir, "reflect-fixture.js");

const names = [
  "copies of an object that changes",
  "copies through a proxy",
  "for-in",
  "an inherited property turns into an accessor and back",
  "JSON.stringify of objects",
  "JSON.stringify of arrays",
  "the keys are a snapshot",
  "the integer keys are a snapshot",
  "Object.assign loses no property",
  "a store through a proxy races a deletion",
  "traps come and go, and proxies are revoked",
];

const done = { stdout: "done\n", stderr: "", exitCode: 0 };

async function run(...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, STEPS: isDebug ? "100" : "1000" }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

describe("bun --useJSThreads", () => {
  test.concurrent.each(names)("%s", async name => {
    expect(await run(bunExe(), "--useJSThreads", fixture, name)).toEqual(done);
  });
});

describe("bun compile", () => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-reflect", {});
    executable = join(String(dir), isWindows ? "reflect.exe" : "reflect");
    expect(await run(bunExe(), "compile", fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  test.concurrent.each(names)("%s", async name => {
    expect(await run(executable, name)).toEqual(done);
  });
});

// On Windows process.env is a Proxy, which Atomics refuse.
test.concurrent.skipIf(isWindows)("one compareExchange() wins where process.env warns of the value", async () => {
  const script = `
    const { env } = process, arrivals = new Int32Array(1);
    env.EXCHANGED = "first";
    function exchange() {
      Atomics.add(arrivals, 0, 1);
      while (Atomics.load(arrivals, 0) < 2);
      return Atomics.compareExchange(env, "EXCHANGED", "first", null);
    }
    const other = new Thread(exchange);
    console.log([exchange(), other.join()].sort().join());`;
  const result = await run(bunExe(), "--useJSThreads", "--pending-deprecation", "--no-warnings", "-e", script);
  expect(result).toEqual({ ...done, stdout: "first,null\n" });
});

test.concurrent.each([
  "var NAME = 1; Object.defineProperty(globalThis, 'NAME', { writable: false })",
  "function NAME() {} Object.defineProperty(globalThis, 'NAME', { value: 1, writable: false })",
  "var a = 1, b = 1; Object.freeze(globalThis)",
])("only the first read-only variable outside a context stops the other threads: %s", async statements => {
  const script = `
    import vm from "node:vm";
    const text = name => "${statements}; NAME = 2; NAME".replaceAll("NAME", name);
    await new Thread(() => {
      console.error("<context %d>", vm.runInNewContext(text("a")));
      console.error("<bare %d>", vm.runInContext(text("a"), vm.createContext(vm.constants.DONT_CONTEXTIFY)));
      console.error("<first %d>", vm.runInThisContext(text("a")));
      console.error("<second %d>", vm.runInThisContext(text("b")));
    }).asyncJoin();`;
  const cmd = [bunExe(), "--useJSThreads", "-e", script];
  const { stderr, exitCode } = await runWithSchedule(cmd, { env: { BUN_JSC_logGC: "1" } });
  expect({ log: stderr.match(/<\w+ \d>|one stopped the others/g), exitCode }, stderr).toEqual({
    log: ["<context 1>", "<bare 1>", "one stopped the others", "<first 1>", "<second 1>"],
    exitCode: 0,
  });
});

// In a program of their own: eval and node:vm change how the rest of a program is compiled.
describe.each([...waysFromSource, compiled].map(way => [way.name, way] as const))(
  "global objects, %s",
  (_, prepare) => {
    const command = prepare("reflect-globals-fixture.cjs");
    const env = { STEPS: isDebug ? "100" : "1000", BUN_JSC_sleepAroundThreadLocks: "16" };

    test.concurrent.each([
      "eval declares a function while a script declares a let",
      "eval declares a function while it is deleted",
      "threads of a context count with Atomics on its globalThis",
      "Atomics on a globalThis and on its contextified object lose no update",
      "Atomics change a var of a context in one step",
      "Atomics ask the handler of a contextified proxy once",
      "the first Atomics write to a var does not undo the next",
      "a globalThis and its contextified object have the same waiters",
      "Atomics on a globalThis get past no trap, accessor or restriction",
      "Atomics call no trap or setter that a contextified object inherits",
      "Atomics look for traps before they read",
      "Atomics convert no object in the middle of an exchange",
      "one compareExchange() of process.env.TZ wins",
      "Atomics leave a context as an assignment does",
      "no prototype cycle goes through a globalThis",
      "a context and its object agree after a deletion",
      "a context and its object agree on its first read-only var",
      "a context does not delete from an object of another thread",
      "dates are in the zone that process.env.TZ ends up with",
      "a definition without a value keeps a variable of a shared environment",
    ])(
      "%s",
      async name => {
        expect(await runWithSchedule([...command(), name], { env })).toEqual(done);
      },
      120_000,
    );
  },
);
