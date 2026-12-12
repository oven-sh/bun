import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-optional-accessors", {
    "a.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/a\.ts\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]} ${m[3]}`,
  );
  return { errors, exitCode };
}

describe("the `?` of an accessor in a class is a syntax error", () => {
  test.each([
    ["export class C { get x?(): number { return 1; } }\n", ["1:23 TS1005", "1:24 TS1068", "1:35 TS1005"]],
    ["export class C { set x?(v: number) { } }\n", ["1:23 TS1005", "1:24 TS1068", "1:36 TS1005"]],
    ["export class C { static get x?(): number { return 1; } }\n", ["1:30 TS1005", "1:31 TS1068", "1:42 TS1005"]],
    ["export class C { get [1]?(): number { return 1; } }\n", ["1:25 TS1005", "1:26 TS1068", "1:37 TS1005"]],
    ["export class C { get #x?(): number { return 1; } }\n", ["1:24 TS1005", "1:25 TS1068", "1:36 TS1005"]],
    ["export const c = class { get x?() { return 1; } };\n", ["1:31 TS1005", "1:32 TS1068", "1:35 TS1005"]],
    ["export class C { get x?", ["1:23 TS1005"]],
  ])("%j", async (text, first) => {
    const { errors, exitCode } = await check(text);
    expect({ first: errors.slice(0, first.length), exitCode }).toEqual({ first, exitCode: 1 });
  });
});

test.each([
  "export class C { get?() { return 1; } set?(v: 1) { } }\n",
  "export class C { get?: number; set?: string; }\n",
  "export class C { x?() { return 1; } }\n",
  "export class C { *x?() { } }\n",
])("a method or a property may be optional: %j", async text => {
  expect(await check(text)).toEqual({ errors: [], exitCode: 0 });
});
