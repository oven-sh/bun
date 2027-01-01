import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, options: Record<string, unknown> = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-enum-members", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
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

const augmentation = "import './a';\ndeclare module './a' { enum E { q = 5 } }\n";

describe("a member that another file adds needs the name of its enum with `isolatedModules`", () => {
  test.each([
    ["let q = 1;\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["const q = 2;\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["enum q { a }\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["class q {}\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["function q() { return 1; }\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["export namespace q { export const s = 1; }\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["type q = number;\nexport enum E { z = 3, b = q }\n", ["a.ts:2:28 TS1281"]],
    ["export enum E { z = 3, b = q }\n", ["a.ts:1:28 TS1281"]],
    ["let q = 1;\nexport enum E { z = 3, b = E.q }\nexport const r: number = q;\n", []],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": text, "b.ts": augmentation }, { isolatedModules: true })).toEqual(expected(errors));
  });
});

test("without `isolatedModules`", async () => {
  expect(await check({ "a.ts": "let q = 1;\nexport enum E { z = 3, b = q }\n", "b.ts": augmentation })).toEqual(
    expected([]),
  );
});
