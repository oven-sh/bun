import { expect, test } from "bun:test";
import { join } from "node:path";
import { bunEnv, bunExe, tempDir } from "../../../test/harness";

test("no-changed-builtins", async () => {
  using directory = tempDir("bun-static-lint", {
    "main.ts": `
      (Array.prototype as any).map = f;
      delete Map.prototype.get;
      Object.defineProperty(Object.prototype, "extra", {});
      globalThis.Set = f;
      Object.assign(JSON, { parse() {} });
      Math[key] = f;
      Array.extra = Error.stackTraceLimit = Object.hasOwn ??= Map => (Map.groupBy = f);`,
    "bunfig.toml": `[lint]
      plugins = [${JSON.stringify(join(import.meta.dir, "../lint/index.js"))}]
      rules = { "static/no-changed-builtins" = "error" }`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "lint", "-f", "unix", "main.ts"],
    cwd: String(directory),
    env: bunEnv,
  });
  expect((await proc.stdout.text()).match(/(?<=cannot change )\S+(?=\.)/g)).toEqual([
    "Array.prototype.map",
    "Map.prototype.get",
    "Object.prototype.extra",
    "Set",
    "JSON.parse",
    "Math.*",
  ]);
  expect(await proc.exited).toBe(1);
});
