import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, options: Record<string, unknown> = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-assignments-in-dts", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

function expected(errors: string[]) {
  return { errors: [...errors].sort(), exitCode: errors.length ? 1 : 0 };
}

describe("the target of an assignment in a declaration file", () => {
  test.each([
    [
      "declare namespace E { (number | string) = E; }\n",
      ["t.d.ts:1:23 TS1036", "t.d.ts:1:23 TS2364", "t.d.ts:1:24 TS2693", "t.d.ts:1:33 TS2693"],
    ],
    ["declare module 'pk' { namespace E { 1 = E; } }\n", ["t.d.ts:1:37 TS1036", "t.d.ts:1:37 TS2364"]],
    [
      "declare namespace E { let a: number; f() = 1; a = 2; }\ndeclare function f(): number;\n",
      ["t.d.ts:1:38 TS1036", "t.d.ts:1:38 TS2364"],
    ],
    [
      "declare namespace E { this = 1; }\n",
      ["t.d.ts:1:23 TS1036", "t.d.ts:1:23 TS2331", "t.d.ts:1:23 TS2364", "t.d.ts:1:23 TS2683"],
    ],
    [
      "declare let a: any; declare let b: any; export namespace E { (a || b) = 1; }\n",
      ["t.d.ts:1:62 TS1036", "t.d.ts:1:62 TS2364"],
    ],
    ["declare namespace E { let a: any; a += 1; a.b = 1; [a] = [1]; }\n", ["t.d.ts:1:35 TS1036"]],
  ])("%j", async (text, errors) => {
    expect(await check({ "t.d.ts": text, "a.ts": "export {};\n" })).toEqual(expected(errors));
  });
});
