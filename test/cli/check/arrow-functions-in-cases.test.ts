import { afterAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { endChildren, spawn } from "../children";

afterAll(endChildren);

async function check(name: string, source: string, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, types: [], allowJs: true, checkJs: true };
  const tsconfig = JSON.stringify({ compilerOptions, include: ["*"] });
  using dir = tempDir("check-arrow-functions-in-cases", { "tsconfig.json": tsconfig, [name]: source });
  await using proc = spawn({
    cmd: [bunExe(), "check", "--no-pretty", `--threads=${threads}`],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { errors: (stdout + stderr).match(/\(\d+,\d+\): error TS\d+/g) ?? [], exitCode };
}

const declared = "declare const v: boolean; declare function f(): void;\n";

describe.each([1, 8])("at %d threads", threads => {
  // TypeScript reads `(v): { ..` as an arrow function with a return type, and the type ends at a `{` it can't take.
  test.concurrent.each([
    [
      "a block in a block",
      "switch (true) { case (v): { { } } }",
      ["(2,29): error TS1131", "(2,33): error TS1005", "(2,35): error TS1128"],
    ],
    [
      "a block behind a call",
      "switch (true) { case (v): { f(); { f(); } } break; default: }",
      [
        "(2,34): error TS1131",
        "(2,43): error TS1005",
        "(2,52): error TS1005",
        "(2,59): error TS1128",
        "(2,61): error TS1128",
      ],
    ],
    [
      "a loop",
      "switch (true) { case (v): { for (;;) { f(); } } default: }",
      [
        "(2,34): error TS1138",
        "(2,35): error TS1138",
        "(2,38): error TS1005",
        "(2,47): error TS1005",
        "(2,49): error TS1005",
        "(2,56): error TS1128",
        "(2,58): error TS1128",
      ],
    ],
    ["try", "switch (true) { case (v): { try { f(); } finally { f(); } } default: }", []],
    ["a call", "switch (true) { case (v): { f(); } }", []],
    ["no parentheses", "switch (true) { case v: { { } } }", []],
    ["a block with a label", "switch (true) { case (v): a: { { } } }", []],
    ["objects with methods", "export const x = v ? (v) : { m() { return 1; }, n: { p() { } } };", []],
  ] as const)("%s", async (_, source, expected) => {
    expect(await check("a.ts", declared + source + "\n", threads)).toEqual({
      errors: [...expected],
      exitCode: expected.length ? 1 : 0,
    });
  });

  test("in JavaScript", async () => {
    expect(await check("a.js", "let v = true;\nswitch (true) { case (v): { { } } }\n", threads)).toEqual({
      errors: ["(2,27): error TS8010", "(2,29): error TS1131", "(2,33): error TS1005", "(2,35): error TS1128"],
      exitCode: 1,
    });
  });
});
