import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { badSchedules, compiled, run as runWithSchedule } from "./schedules";

const fixture = join(import.meta.dir, "compiled-declared-types-fixture.ts");

const run = (...cmd: string[]) => runWith({}, ...cmd);

async function runWith(env: Record<string, string>, ...cmd: string[]) {
  await using proc = Bun.spawn({ cmd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// Validate rejects a test of an object's header that does not also ask whether its fields move without a stop.
const validatedAndShared = ["--aot-check=Validate", "--aot-testing=ShareEverything"];

test("streams and await with typed fields that hold other types", async () => {
  using dir = tempDir("threads-compiled-declared-types-library", {});
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  const source = join(import.meta.dir, "compiled-declared-types-library-fixture.ts");
  expect(await run(bunExe(), "compile", ...validatedAndShared, source, "--outfile", executable)).toMatchObject({
    exitCode: 0,
  });
  expect(await run(executable)).toEqual({ stdout: "7 7,7,8 8,8\n", stderr: "", exitCode: 0 });
}, 120_000);

test("a field that is leaving its slot still hides a setter of its name", async () => {
  using dir = tempDir("threads-compiled-declared-types-setter", {});
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  const source = join(import.meta.dir, "compiled-declared-types-setter-fixture.ts");
  expect(await run(bunExe(), "compile", source, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  expect(await run(executable)).toEqual({ stdout: "0 calls of the setter\n", stderr: "", exitCode: 0 });
}, 120_000);

test.concurrent(
  "a read compiles with proof checks although a layout without instances counts as shared",
  async () => {
    using dir = tempDir("threads-compiled-declared-types-boolean", {});
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const source = join(import.meta.dir, "compiled-declared-types-boolean-fixture.ts");
    expect(await run(bunExe(), "compile", "--aot-harden=proof-checks", source, "--outfile", executable)).toMatchObject({
      exitCode: 0,
    });
    expect(await run(executable)).toEqual({ stdout: "same\n", stderr: "", exitCode: 0 });
  },
  120_000,
);

test.concurrent.each(["constructor", "getter"])(
  "proof checks pass in a %s once the fields of its layout move without a stop",
  async name => {
    using dir = tempDir("threads-compiled-declared-types-" + name, {});
    const executable = join(String(dir), isWindows ? "program.exe" : "program");
    const source = join(import.meta.dir, `compiled-declared-types-${name}-fixture.ts`);
    expect(await run(bunExe(), "compile", "--aot-harden=proof-checks", source, "--outfile", executable)).toMatchObject({
      exitCode: 0,
    });
    const { stdout, stderr, exitCode } = await runWith({ BUN_JSC_logGC: "1" }, executable);
    expect({ stdout, exitCode }).toEqual({ stdout: "text\n", exitCode: 0 });
    expect(stderr.split("one stopped the others").length - 1).toBeWithin(1, 1000);
  },
  120_000,
);

describe("no write is lost while a field leaves its slot", () => {
  const command = compiled("compiled-declared-types-atomics-fixture.ts");

  test.each(["compareExchange", "exchange", "add", "sub"])("by Atomics.%s() on an optional field", async name => {
    const { stdout, stderr, exitCode } = await runWith({ BUN_JSC_logGC: "1" }, ...command(), name);
    expect({ stdout, exitCode }).toEqual({ stdout: "done\n", exitCode: 0 });
    // It stops the other threads, but only at first.
    expect(stderr.split("one stopped the others").length - 1).toBeWithin(1, 400);
  });

  test.concurrent.each(["storesAtomically", "assigns", "defines", "assignsThroughProxy", "assignsThroughContext"])(
    "in the var of a context that %s",
    async name => {
      const result = await runWithSchedule([...command(), name], badSchedules["on one core"]);
      expect(result).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );
});

describe.each([
  ["as analyzed", []],
  ["with everything shared", validatedAndShared],
  ["with proof checks", ["--aot-harden=proof-checks"]],
])("%s", (_, flags) => {
  let dir: ReturnType<typeof tempDir>;
  let executable: string;

  beforeAll(async () => {
    dir = tempDir("threads-compiled-declared-types", {});
    executable = join(String(dir), isWindows ? "program.exe" : "program");
    expect(await run(bunExe(), "compile", ...flags, fixture, "--outfile", executable)).toMatchObject({ exitCode: 0 });
  }, 120_000);

  afterAll(() => dir[Symbol.dispose]());

  async function countStops(name: string) {
    const { stdout, stderr, exitCode } = await runWith({ BUN_JSC_logGC: "1" }, executable, name);
    expect({ stdout, exitCode }).toEqual({ stdout: name + "\n", exitCode: 0 });
    return stderr.split("the other class").at(-1)!.split("one stopped the others").length - 1;
  }

  // Otherwise the races below would pass for want of typed slots.
  test("each field is held to its declared type", async () => {
    expect(await countStops("breaksFewTypes")).toBe(8);
  });

  test("values of other types stop the other threads only at first", async () => {
    const numberOfLayouts = 4;
    expect(await countStops("breaksManyTypes")).toBeLessThan(200 * numberOfLayouts);
  });

  test("also in the layouts that the compiler derives", async () => {
    expect(await countStops("breaksTypesOfFactories")).toBeWithin(64, 400);
  });

  test("that is counted for each class, so the others keep their code", async () => {
    expect(await countStops("breaksOneClassFirst")).toBe(5);
  });

  test.each([
    "readsInteger",
    "readsReference",
    "readsReferenceOrUndefined",
    "readsOptionalField",
    "readsAmongOthers",
    "readsFieldInExtension",
    "comparesStringsFirst",
    "readsInLoop",
    "readsInLoopOverList",
    "readsOffAnything",
    "readsByKey",
    "reflects",
    "asksWithIn",
    "asksByKey",
    "asksForOwn",
    "asksForOwnInLoop",
    "listsValuesInLoop",
    "spreadsInLoop",
    "spreads",
    "assigns",
    "listsValues",
    "enumerates",
    "stringifies",
    "loadsAtomically",
    "stores",
    "storesInHeir",
    "storesInOnlyLayout",
    "storesOptionalField",
    "storesSeveral",
    "storesInLoop",
    "storesInLoopOverList",
    "storesOptionalFieldInLoop",
    "constructsAgain",
    "storesByKey",
    "storesFieldInExtension",
    "swapsInteger",
    "storesAtomically",
  ])("%s", async name => {
    expect(await run(executable, name)).toEqual({ stdout: name + "\n", stderr: "", exitCode: 0 });
  });
});
