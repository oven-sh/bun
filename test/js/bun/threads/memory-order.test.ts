import { describe, expect, test } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isHardened } from "../../../aot/hardened";
import { compiled, interpreted, run } from "./schedules";

const ways = ["a field", "a computed name", "read-modify-write", "an element", "a typed array", "a Lock"];

describe.each([
  ["interpreted", interpreted, "1"],
  ["compiled", compiled, "16"],
])("%s", (_, way, repeats) => {
  const command = way("memory-order-fixture.js");
  // One at a time: a processor only reorders what threads do at the same moment.
  for (const name of ["store buffering", "message passing"]) {
    test.each(ways)(
      `${name} through %s`,
      async through => {
        expect(await run([...command(), name, through, repeats])).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
      },
      120_000,
    );
  }

  test("a frozen lastIndex keeps its value", async () => {
    const result = await run([...command(), "a frozen lastIndex", "a field", "4"]);
    expect(result).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  }, 120_000);
});

test("a namespace that another module exports is there for both threads that ask first", async () => {
  const numbers = Array.from({ length: 400 }, (_, i) => i + 1);
  using dir = tempDir("threads-order-of-namespaces", {
    ...Object.fromEntries(numbers.map(i => [`part${i}.mjs`, `export const number = ${i};`])),
    "all.mjs": numbers.map(i => `export * as part${i} from "./part${i}.mjs";`).join("\n"),
    "main.mjs": `
      import * as all from "./all.mjs";
      import { inLockstep } from ${JSON.stringify(join(import.meta.dir, "memory-order-lockstep.js"))};
      const read = i => { if (all["part" + i].number !== i) throw new Error("part" + i); };
      inLockstep(${numbers.length}, read, read);
      console.log("done");`,
  });
  const result = await run([bunExe(), "--useJSThreads", join(String(dir), "main.mjs")]);
  expect(result).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
});

describe("the transpiler keeps reads in order", () => {
  const fixture = join(import.meta.dir, "memory-order-reads-fixture.js");
  const text = readFileSync(fixture, "utf8");
  const files = {
    "imported.mjs": text,
    "required.cjs": text,
    "main.mjs": `
      await import(process.argv[2]);
      new Thread(() => require(process.argv[3])).join();`,
  };

  async function expectOrder(dir: string, ...command: string[]) {
    const result = await run([...command, join(dir, "imported.mjs"), join(dir, "required.cjs")]);
    expect(result).toEqual({ stdout: "true true true\n".repeat(2), stderr: "", exitCode: 0 });
  }

  test("in the entry point", async () => {
    const result = await run([bunExe(), "--useJSThreads", fixture]);
    expect(result).toEqual({ stdout: "true true true\n", stderr: "", exitCode: 0 });
  });

  test("in imported and required files", async () => {
    using dir = tempDir("threads-order-of-reads", files);
    await expectOrder(String(dir), bunExe(), "--useJSThreads", join(String(dir), "main.mjs"));
  });

  // A hardened build loads no code from disk.
  test.skipIf(isHardened)(
    "in code that a compiled program loads from disk",
    async () => {
      using dir = tempDir("threads-order-of-reads", files);
      const program = join(String(dir), isWindows ? "program.exe" : "program");
      const flags = ["--aot-allow-code-from-disk", "--outfile", program];
      expect(await run([bunExe(), "compile", join(String(dir), "main.mjs"), ...flags])).toMatchObject({ exitCode: 0 });
      await expectOrder(String(dir), program);
    },
    120_000,
  );
});

test("threads do not change the output of Bun.Transpiler", async () => {
  const text = `new Bun.Transpiler({ minify: { syntax: true, whitespace: true } })
    .transformSync("function f(x, y) { const first = x; return [y, first]; }")`;
  const result = await run([bunExe(), "--useJSThreads", "-p", text]);
  expect(result).toEqual({ stdout: "function f(x,y){return[y,x]}\n", stderr: "", exitCode: 0 });
});
