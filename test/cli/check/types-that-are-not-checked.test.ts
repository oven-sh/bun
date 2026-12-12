// With `noCheck`, only errors in the syntax are reported, as in `tsc`. `bun check` said "No type errors" about files whose
// types it hadn't checked.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const base = {
  strict: true,
  target: "es2022",
  module: "preserve",
  lib: ["es2022"],
  types: [],
  skipLibCheck: true,
};
const wrong = "export const text: string = 1;\n";
const skipped = (files: string) => `Skipped type checking ${files} because noCheck is on. No syntax errors.`;

test.concurrent.each([
  ["noCheck in tsconfig.json", { noCheck: true }, [], [skipped("2 files")], 0],
  ["noCheck, one file", { noCheck: true }, ["a.ts"], [skipped("1 file")], 0],
  ["--noCheck", {}, ["--noCheck"], [skipped("2 files")], 0],
  ["--noCheck false", { noCheck: true }, ["--noCheck", "false"], ["Found 2 errors in 2 files, checked 2 files"], 1],
  ["neither", {}, [], ["Found 2 errors in 2 files, checked 2 files"], 1],
] as [string, object, string[], string[], number][])(
  "says whether types are checked: %s",
  async (_, options, args, summary, code) => {
    using dir = tempDir("check-no-check", {
      "tsconfig.json": JSON.stringify({ compilerOptions: { ...base, ...options }, include: ["*.ts"] }),
      "a.ts": wrong,
      "b.ts": wrong,
    });
    const command = [bunExe(), "check", "--no-pretty", "--all", ...args];
    const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const lines = (stdout + stderr).split("\n").filter(line => /^(note|✓|Found|Skipped)/.test(line));
    expect(lines.map(line => line.replace(/ \[[\d.]+m?s\]$/, ""))).toEqual(summary);
    expect(exitCode).toBe(code);
  },
);
