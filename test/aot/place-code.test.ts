// The code of a compiled program is mapped at a random address. Where something lies at that address already, Linux moves the mapping and WSL1 refuses
// it (ENOMEM): then another address is drawn. ./place-code.c goes in front of libc and answers so.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, tempDir } from "harness";
import { join } from "node:path";
import { cCompiler, without } from "./harness/capabilities";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
  function add(a: number, b: number) { return a + b; }
  console.log(add(Number("2"), 3));
`;

test.skipIf(!isLinux || isASAN || !!without("a C compiler"))(
  "a compiled program starts when the address it picks is in use",
  async () => {
    using dir = tempDir("aot-place-code", { "main.ts": program });
    const folder = String(dir);
    const [executable, library] = [join(folder, "program"), join(folder, "place-code.so")];
    const built = await Promise.all([
      run([bunExe(), "build", "--compile", "--aot", "./main.ts", "--outfile", executable], folder),
      run([cCompiler!, "-O1", "-shared", "-fPIC", "-o", library, join(import.meta.dir, "place-code.c")], folder),
    ]);
    expect(built.map(({ stderr, exitCode }) => ({ stderr: exitCode ? stderr : "", exitCode }))).toEqual([
      { stderr: "", exitCode: 0 },
      { stderr: "", exitCode: 0 },
    ]);
    const start = async (answer: string, calls: number) => {
      const { stdout, stderr, exitCode } = await run([executable], folder, {
        ...bunEnv,
        PLACE_CODE_ANSWER: answer,
        PLACE_CODE_CALLS: String(calls),
        LD_PRELOAD: bunEnv.LD_PRELOAD ? `${library}:${bunEnv.LD_PRELOAD}` : library,
      });
      const lines = stderr.split("\n").filter(line => line.startsWith("placecode: "));
      return {
        isReady: lines[0] === "placecode: ready",
        refused: lines.filter(line => line.startsWith("placecode: refused")).length,
        placed: lines.filter(line => /^placecode: (at|elsewhere) /.test(line)).length,
        stdout,
        exitCode,
      };
    };
    const starts: Promise<unknown>[] = [];
    const expected: unknown[] = [];
    for (const answer of ["ENOMEM", "EEXIST", "MOVED"]) {
      for (const calls of [0, 1, 2, 20, 500]) {
        starts.push(start(answer, calls));
        const draws = answer === "MOVED" ? 1 : 8;
        const placed = calls < draws ? 1 : 0;
        expected.push({ isReady: true, refused: Math.min(calls, draws), placed, stdout: "5\n", exitCode: 0 });
      }
    }
    expect(await Promise.all(starts)).toEqual(expected);
  },
  120_000,
);
