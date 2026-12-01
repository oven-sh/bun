import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "fs";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { unsupported } from "../../aot/harness/commands";
import { endChildren, longLimit, spawn } from "../children";

afterAll(endChildren);

const files = {
  "wrong.ts": `function never(): number {\n  return "3000";\n}\nexport const port: number = 3000;\n`,
  "reads-types.ts": `import type { Shape } from "./shape";\nexport const shape: Shape = { side: 1 };\n`,
  "shape.ts": `export type Shape = { side: number };\nexport const side: number = "one";\n`,
  "starts-worker.ts": `const names = ["./job.ts"];\nconsole.log(names);\nif (process.argv[2]) new Worker(process.argv[2]);\n`,
  "job.ts": `import type { Shape } from "./shape";\nconst held: Shape = { side: 1 };\npostMessage(held.side);\n`,
  "build.ts": `const result = await Bun.build({
  entrypoints: [process.argv[2]],
  target: "bun",
  check: process.argv[3] === "check",
  compile: { outfile: "./wrong", aot: true },
  throw: false,
});
for (const log of result.logs) console.error(String(log));
process.exit(result.success ? 0 : 1);
`,
};

async function built(...command: string[]) {
  using dir = tempDir("compile-with-check", files);
  await using proc = spawn({
    timeout: longLimit,
    cmd: [bunExe(), ...command],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return {
    errors: (stdout + stderr).match(/\bTS\d+: .*/g),
    exitCode,
    hasExecutable: existsSync(join(String(dir), isWindows ? "wrong.exe" : "wrong")),
  };
}

const stopped = {
  errors: ["TS2322: Type 'string' is not assignable to type 'number'."],
  exitCode: 1,
  hasExecutable: false,
};

// A compile looks for type errors in what it compiles. Nothing calls never(), so it is left out of the program, and only `--check` looks at it.
// Nothing of shape.ts runs either: reads-types.ts imports a type from it, so the compile does not compile it.
// A compile never hands its files to the bundler, where `--check` is otherwise looked at.
describe.skipIf(!!unsupported)(
  "a compile that is asked to check the types stops at a type error in what it leaves out",
  () => {
    const commands = (entry: string) =>
      [
        ["bun compile", ["compile", entry, "--outfile", "wrong"], "--check"],
        ["bun build --compile --aot", ["build", "--compile", "--aot", entry, "--outfile", "wrong"], "--check"],
        ["Bun.build", ["run", "./build.ts", entry], "check"],
      ] as const;
    test.concurrent.each([
      ...commands("./wrong.ts").map(row => ["a function that nothing calls", ...row] as const),
      ...commands("./reads-types.ts").map(row => ["a file that is read for its types alone", ...row] as const),
    ])(
      "in %s: %s",
      async (_, __, command, flag) => {
        expect(await built(...command, flag)).toEqual(stopped);
        expect(await built(...command)).toEqual({ errors: null, exitCode: 0, hasExecutable: true });
      },
      2 * longLimit,
    );
  },
);

// The compile holds job.ts because a text of the program may name the file of a Worker. What such a file leads to stops no
// build, so the type error in shape.ts, which job.ts reads for its types alone, is a warning.
test.skipIf(!!unsupported)(
  "a compile that is asked to check the types goes on past a type error below the file of a guessed Worker",
  async () => {
    const { errors, ...rest } = await built("compile", "./starts-worker.ts", "--outfile", "wrong", "--check");
    // TS100082 and TS100168 say that the file of the Worker is a guess.
    expect({ codes: errors?.map(error => error.split(":")[0]), ...rest }).toEqual({
      codes: ["TS2322", "TS100082", "TS100168"],
      exitCode: 0,
      hasExecutable: true,
    });
  },
  longLimit,
);
