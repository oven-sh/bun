// A missing file that `files` lists under two spellings doesn't differ from itself in casing.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

test("a missing file that is listed twice", async () => {
  using dir = tempDir("check-files-listed-twice", {
    "tsconfig.json": JSON.stringify({
      files: ["src/a.ts", "./src/a.ts"],
      compilerOptions: { noEmit: true, types: [] },
    }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const codes = [...(stdout + stderr).matchAll(/^error (TS\d+)/gm)].map(([, code]) => code);
  expect(codes).toEqual(["TS6053"]);
  expect(exitCode).toBe(1);
});
