import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "esnext", types: [] };
  using dir = tempDir("check-reference-paths", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const text = (path: string) => `/// <reference path="${path}" />\nexport const x: 1 = g;\n`;

describe.each([1, 8])("at %d threads", threads => {
  test("without an extension", async () => {
    const files = { "a.ts": text("./f/"), "f.ts": "declare const g: 1;\n" };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:22 TS6231", "a.ts:2:21 TS2304"], exitCode: 1 });
  });

  test("with an extension", async () => {
    const files = { "a.ts": text("./f.ts/"), "f.ts": "declare const g: 1;\n" };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:22 TS6054", "a.ts:2:21 TS2304"], exitCode: 1 });
  });

  test("without the slash", async () => {
    const files = { "a.ts": text("./f"), "f.ts": "declare const g: 1;\n" };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });
});
