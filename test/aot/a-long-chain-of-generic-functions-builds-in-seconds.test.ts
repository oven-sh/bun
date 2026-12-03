import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const length = 20_000;
const limit = isDebug || isASAN ? undefined : 20_000;

const links = Array.from({ length }, (_, index) =>
  index + 1 < length
    ? `function link${index}<Value>(value: Value, steps: number) { return steps > 0 ? link${index + 1}(value, steps - 1) : value; }\n`
    : `function link${index}<Value>(value: Value, steps: number): Value { return value; }\n`,
);

test("a chain of generic functions", async () => {
  const program = `${links.join("")}console.log(link0(3, 5), link1("text", 2));\n`;
  using folder = tempDir("aot-generic-chain", { "main.ts": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "main.exe" : "main");
  const build = [bunExe(), "build", "--compile", "--aot", "./main.ts", "--outfile", executable];
  built(await spawned(build, cwd, bunEnv, limit));
  const compiled = await spawned([executable], cwd, bunEnv, limit);
  const plain = await spawned([bunExe(), "./main.ts"], cwd, bunEnv, limit);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  expect(plain.stdout.trim()).toBe("3 text");
});
