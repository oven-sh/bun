import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { bunExe, tempDir } from "../../../test/harness";
import { buildInParts, expectSameAsBun, hasTier, run } from "./comparing";

describe.concurrent.skipIf(!hasTier)("without the engine", () => {
  test("errors for wrong arguments", () => expectSameAsBun("surroundings/refusals.js"));
  test("comparisons and failed assertions", () => expectSameAsBun("surroundings/assertions.js"));
  test("what packages look at while they load", () => expectSameAsBun("surroundings/probes.js"));
  test("exports that are settings", () =>
    expectSameAsBun("surroundings/exports.js", [{}, { NODE_CLUSTER_SCHED_POLICY: "none" }]));
  test("a program that replaces things", () => expectSameAsBun("surroundings/replacements.js"));
  test("deep equality", () => expectSameAsBun("surroundings/equality.js"));
  test("what is asked again and again", () => expectSameAsBun("surroundings/repeated.js"));
  test("the numbers in a Buffer", () => expectSameAsBun("surroundings/numbers.js"));
  test("the last match", () => expectSameAsBun("surroundings/matches.js", [{ TZ: "Asia/Tokyo" }, { TZ: "" }]));
  test("other digits and weeks", () => expectSameAsBun("surroundings/digits.js"));
  test("bytes in base64 and hex", () => expectSameAsBun("surroundings/bytetext.js"));
  test("Intl takes no elements from Object.prototype", () => expectSameAsBun("surroundings/inherited.js"));
  test("a program that replaces the functions of JSON", () => expectSameAsBun("surroundings/json.js"));
  test("collections and the size of the heap", () => expectSameAsBun("surroundings/collections.js"));
  test("looking into require.cache", () => expectSameAsBun("surroundings/cache.js"));
  test("classes that are native in Bun", () => expectSameAsBun("surroundings/classes.js"));
  test("the fields of timers", () => expectSameAsBun("surroundings/timers.js"));
  test("unusual arguments and receivers", () => expectSameAsBun("surroundings/edges.js"));
});

test.concurrent.skipIf(!hasTier).each(["left.js", "crossing.js"])("what is left to the engine: %s", async name => {
  using directory = tempDir("bun-static-left", {});
  const [source, cwd] = [join(import.meta.dir, "surroundings", name), `${directory}`];
  const expected = await run([bunExe(), "--no-install", source], cwd);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run([await buildInParts(source, cwd, "--check")], cwd)).toEqual(expected);
});

test.concurrent.skipIf(!hasTier)("standard descriptors that the program has closed stay free", async () => {
  using directory = tempDir("bun-static-descriptors", {});
  const cwd = `${directory}`;
  const program = await buildInParts(join(import.meta.dir, "surroundings/descriptors.js"), cwd, "--check");
  const { exitCode } = await run([program, "report"], cwd);
  expect(await Bun.file(join(cwd, "report")).text()).toBe("ENOENT,ENOENT,ENOENT\ninput\nENOENT,ENOENT,ENOENT");
  expect(exitCode).toBe(0);
});

test.concurrent.skipIf(!hasTier)("process.stdin lets go of a read of the console", async () => {
  using directory = tempDir("bun-static-prompt", {
    "main.js": `if (process.argv[2]) {
        for (const step of process.argv[2].split(" "))
          if (step === "read") console[Symbol.asyncIterator]().next();
          else step === "wait" ? await new Promise(setImmediate) : process.stdin[step]();
      } else
        for (const how of ["read wait pause", "read wait destroy", "read wait unref", "read pause", "unref wait read"]) {
          const child = Bun.spawn([process.execPath, how], { stdin: "pipe", timeout: 30000 });
          console.log(await child.exited);
          child.stdin.end();
        }`,
  });
  const cwd = `${directory}`;
  const program = await buildInParts(join(cwd, "main.js"), cwd, "--check");
  expect(await run([program], cwd)).toMatchObject({ stdout: "0\n".repeat(5), exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("process.stdin does not let go of a read that is not its own", async () => {
  using directory = tempDir("bun-static-input", {
    "main.js": `import { Readable } from "node:stream";
      const streams = { claimed: () => Readable.fromWeb(Bun.stdin.stream()), other: () => Bun.file(0).stream() };
      if (process.argv[2]) {
        (async () => {
          for await (const chunk of streams[process.argv[2]]()) console.log(chunk.length);
        })();
        process.stdin.unref();
        setTimeout(() => console.error("waiting"), 20).unref();
      } else
        for (const name in streams) {
          const child = Bun.spawn([process.execPath, name], { stdin: "pipe", stdout: "inherit", stderr: "pipe" });
          await child.stderr.getReader().read();
          (child.stdin.write(name), child.stdin.end());
          await child.exited;
        }`,
  });
  const cwd = `${directory}`;
  const program = await buildInParts(join(cwd, "main.js"), cwd, "--check");
  expect(await run([program], cwd)).toMatchObject({ stdout: "7\n5\n", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)(
  "a read of Bun.stdin.stream() that is not referenced gets the input that is there",
  async () => {
    using directory = tempDir("bun-static-unreferenced", {});
    const cwd = `${directory}`;
    const program = await buildInParts(join(import.meta.dir, "surroundings/unreferenced.js"), cwd, "--check");
    // The program starts once the pipe has its input.
    const script = 'rm -f go; mkfifo go; { printf abc; exec >&-; echo > go; } | { read _ < go; exec "$@"; }';
    for (const [steps, stdout] of [
      ["unref wait read", "3 true\n"],
      ["pause wait read unref", "3 true\n"],
      ["read unref wait", "3 true\n"],
      ["resume pause unref sleep read", "3 true\n"],
      ["lock sleep pause sleep read", "3 true\n"],
      ["read unref", "0 false\n"],
      ["read wait pause", "0 false\n"],
    ]) {
      const result = await run(["sh", "-c", script, "sh", program, ...steps.split(" ")], cwd);
      expect({ steps, ...result }).toMatchObject({ steps, stdout, exitCode: 0 });
    }
    // A writer that never stops does not keep it alive.
    for (const writer of ["yes", "{ seq 3000; while echo y; do sleep 0.02; done; }"])
      for (const steps of ["first unref", "lock unref sleep read"])
        expect(await run(["sh", "-c", `${writer} | "$0" ${steps}`, program], cwd)).toMatchObject({ exitCode: 0 });
  },
);

test.concurrent.skipIf(!hasTier)("warnings follow the options of the process", async () => {
  using directory = tempDir("bun-static-warnings", {
    "main.js": `for (const name of ["Alpha", "Beta"]) process.emitWarning("text", name);`,
  });
  const cwd = `${directory}`;
  const program = await buildInParts(join(cwd, "main.js"), cwd, "--check");
  const shown = async (variables: {}) => (await run([program], cwd, variables)).stderr.match(/Alpha|Beta/g);
  expect(await shown({})).toEqual(["Alpha", "Beta"]);
  expect(await shown({ BUN_OPTIONS: "--no-warnings" })).toBeNull();
  expect(await shown({ BUN_OPTIONS: "--disable-warning=Alpha" })).toEqual(["Beta"]);
  expect(await shown({ NODE_REDIRECT_WARNINGS: "warnings" })).toBeNull();
  expect((await Bun.file(join(cwd, "warnings")).text()).match(/Alpha|Beta/g)).toEqual(["Alpha", "Beta"]);
});

test.concurrent.skipIf(!hasTier)("bun:jsc collects the targets of an open program", async () => {
  using directory = tempDir("bun-static-targets", {});
  const [cli, source] = ["../cli.ts", "surroundings/targets.js"].map(path => join(import.meta.dir, path));
  const cwd = `${directory}`;
  expect(await run([bunExe(), cli, source, "-o", "main", "--without", "closed"], cwd)).toMatchObject({ exitCode: 0 });
  expect(await run([join(cwd, "main")], cwd, { BUN_STATIC_STATS: "requests" })).toEqual({
    stdout: "number true\n".repeat(2),
    stderr: expect.not.stringContaining("starting the engine"),
    exitCode: 0,
  });
});

test.concurrent.skipIf(!hasTier)("spread arguments last until a bound function has taken them", async () => {
  using directory = tempDir("bun-static-spread", {});
  const [cli, source] = ["../cli.ts", "surroundings/spread.js"].map(path => join(import.meta.dir, path));
  const inspected = (...cmd: string[]) => run(cmd, `${directory}`, { BUN_STATIC_INSPECT: "1" });
  expect(await inspected(bunExe(), cli, source, "-o", "main", "--without", "inference")).toMatchObject({ exitCode: 0 });
  expect(await inspected("./main", "30000")).toMatchObject({ stdout: "180000 6\n", exitCode: 0 });
});

test.concurrent.skipIf(!hasTier)("what only resembles a polyfill's test gets the real thing", async () => {
  using directory = tempDir("bun-static-resizable", {});
  const cwd = `${directory}`;
  const program = await buildInParts(join(import.meta.dir, "surroundings/resizable.js"), cwd, "--check");
  const count = +(await run([program], cwd)).stdout;
  const results = await Promise.all(Array.from({ length: count }, (_, n) => run([program, `${n}`], cwd)));
  expect(results.map(({ stdout, stderr }) => stdout + stderr)).toEqual(Array(14).fill("true\n"));
});

test.concurrent.skipIf(!hasTier)("a time limit stops a comparison of plain data", async () => {
  using directory = tempDir("bun-static-stopped", {});
  const [source, cwd] = [join(import.meta.dir, "surroundings/stopped.js"), `${directory}`];
  const expected = await run([bunExe(), source], cwd);
  expect(expected).toMatchObject({ stderr: "", exitCode: 0 });
  expect(await run([await buildInParts(source, cwd, "--check")], cwd)).toEqual(expected);
});

test.concurrent.skipIf(!hasTier)("the texts of a date follow each change of the time zone", async () => {
  using directory = tempDir("bun-static-zones", {});
  const cwd = `${directory}`;
  const program = await buildInParts(join(import.meta.dir, "surroundings/zones.js"), cwd, "--check");
  expect(await run([program], cwd, { TZ: "UTC" })).toEqual({ stdout: "true\n".repeat(5), stderr: "", exitCode: 0 });
});
