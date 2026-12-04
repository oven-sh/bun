import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./supported";

const program = `
import { createContext, runInContext } from "node:vm";

const context: any = createContext({});
const other = (text: string): any => runInContext(text, context);

const longText = (): string => "ab".repeat(60000).substring(1) + "tail";

function collections(OtherSet: any, OtherMap: any): unknown[] {
  const set: any = new Set();
  OtherSet.prototype.add.call(set, longText());
  const map: any = new Map();
  OtherMap.prototype.set.call(map, longText(), 7);
  const made: any = new OtherSet([longText(), "short", longText()]);
  const madeMap: any = new OtherMap([[longText(), 1], ["short", 2]]);
  return [
    set.size,
    OtherSet.prototype.has.call(set, longText()),
    OtherSet.prototype.delete.call(set, longText()),
    map.size,
    OtherMap.prototype.get.call(map, longText()),
    OtherMap.prototype.has.call(map, longText()),
    OtherMap.prototype.delete.call(map, longText()),
    made.size,
    made.has(longText()),
    made.has("short"),
    madeMap.size,
    madeMap.get(longText()),
  ];
}

const interpreted: any = other("(keyOf) => { const set = new Set([keyOf()]); const map = new Map([[keyOf(), 3]]); return [set.has(keyOf()), map.get(keyOf())]; }");
const expected = JSON.stringify(collections(Set, Map));
const found = JSON.stringify(collections(other("Set"), other("Map")));
const inside = JSON.stringify(interpreted(longText));
`;

describe.concurrent("Map and Set of another realm with a long text as key", () => {
  test("in an executable", async () => {
    using dir = tempDir("collection-keys-executable", {
      "main.ts": program + "console.log(found === expected, inside);\n",
    });
    const executable = join(String(dir), process.platform === "win32" ? "main.exe" : "main");
    await using build = Bun.spawn({
      cmd: [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", executable],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [buildOutput, buildError, buildCode] = await Promise.all([
      build.stdout.text(),
      build.stderr.text(),
      build.exited,
    ]);
    expect(buildCode === 0 ? "built" : buildOutput + buildError).toBe("built");

    await using run = Bun.spawn({ cmd: [executable], cwd: String(dir), env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [output, error, code] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    expect({ output, error, code }).toEqual({ output: "true [true,3]\n", error: "", code: 0 });
  }, 120_000);

  test("in bun test --aot", async () => {
    using dir = tempDir("collection-keys-test", {
      "main.test.ts": `import { expect, test } from "bun:test";\n${program}\ntest("keys", () => { expect(found).toBe(expected); expect(inside).toBe("[true,3]"); });\n`,
    });
    await using run = Bun.spawn({
      cmd: [bunExe(), "test", "--aot", "main.test.ts"],
      cwd: String(dir),
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [output, error, code] = await Promise.all([run.stdout.text(), run.stderr.text(), run.exited]);
    expect(code === 0 ? "passed" : output + error).toBe("passed");
  }, 120_000);
});
