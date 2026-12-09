import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-circular-arguments", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("only the first request for the members in the type arguments is circular", async () => {
    const files = {
      "a.ts": `export type A = [Partial<A>, { [P in keyof A]: 1 }];
`,
      "b.ts": `export type A = [A[1], { [P in keyof A]: 1 }, { [P in keyof A]: 2 }];
`,
      "c.ts": `export type A = (A[0] | { [P in keyof A]: 1 })[];
`,
      "d.ts": `interface B<X> { x: X }
export type A = B<A["x"] | { [P in keyof A]: 1 }>;
`,
    };
    const errors = ["a.ts:1:17 TS4110", "b.ts:1:17 TS4110", "c.ts:1:17 TS4109", "d.ts:2:17 TS4109"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("the key of a mapped type that makes the first request is circular", async () => {
    const files = {
      "a.ts": `export type A = [keyof A, { [P in keyof A]: 1 }];
`,
      "b.ts": `export type A = (keyof A | { [P in keyof A]: 1 })[];
`,
    };
    const errors = ["a.ts:1:17 TS4110", "a.ts:1:35 TS2313", "b.ts:1:17 TS4109", "b.ts:1:36 TS2313"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
