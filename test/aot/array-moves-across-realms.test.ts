import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./supported";

const program = `
import { createContext, runInContext } from "node:vm";

const context: any = createContext({});
const other = (text: string): any => runInContext(text, context);

function moves(unshift: any, splice: any): unknown[] {
  const results: unknown[] = [];
  const makers: (() => any)[] = [
    () => [1, 2, 3],
    () => other("[1, 2, 3]"),
    () => [],
    () => ["x", "y"],
    () => [1.5, 2.5],
    () => ({ length: 1, 0: "p" }),
  ];
  for (const make of makers) {
    let list: any = make();
    list.move = unshift;
    results.push(list.move("a", "b", "c", "d", "e"), list.length);
    list = make();
    list.move = unshift;
    results.push(list.move("a", "b", "c", "d", "e", "f", "g", "h"), list.length);
    list = make();
    results.push(unshift.call(list, "a", "b", "c", "d", "e", "f"), list.length);
    list = make();
    results.push(unshift.apply(list, ["a", "b", "c", "d", "e", "f", "g"]), list.length);
    list = make();
    results.push(Reflect.apply(unshift, list, ["a", "b", "c", "d", "e"]), list.length);
    list = make();
    results.push(unshift.bind(list)("a", "b", "c", "d", "e"), list.length);
    list = make();
    list.move = splice;
    results.push(list.move(0, 1, "a", "b", "c", "d").length, list.length);
    list = make();
    list.move = splice;
    results.push(list.move(0, 0, "a", "b", "c", "d", "e", "f").length, list.length);
    list = make();
    results.push(splice.call(list, 1, 1, "a", "b", "c").length, list.length);
    const items: any[] = [0, 1, "a", "b", "c", "d", "e"];
    list = make();
    list.move = splice;
    results.push(list.move(...items).length, list.length);
  }
  return results;
}

const expected = JSON.stringify(moves(Array.prototype.unshift, Array.prototype.splice));
let found = "";
for (let round = 0; round < 40; round++) found = JSON.stringify(moves(other("Array.prototype.unshift"), other("Array.prototype.splice")));
`;

describe.concurrent("unshift and splice of another realm", () => {
  test("in an executable", async () => {
    using dir = tempDir("array-moves-executable", {
      "main.ts": program + "console.log(found === expected, found.length > 100);\n",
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
    expect({ output, error, code }).toEqual({ output: "true true\n", error: "", code: 0 });
  }, 120_000);

  test("in bun test --aot", async () => {
    using dir = tempDir("array-moves-test", {
      "main.test.ts": `import { expect, test } from "bun:test";\n${program}\ntest("moves", () => { expect(found).toBe(expected); });\n`,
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
