import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const defaults = ["(self = 1)", "(() => { throw new TypeError })()", "5", "nothing.z"];
const choices = ["c ? v : 5", "c ? 5 : v", "c ? v : 2.5", "v"];
const programs: Record<string, string> = {};
for (const operator of ["??", "||"]) {
  let program = `const yes = process.argv.length > 0, lists = JSON.parse('[[{"x":1},{"x":2},{"x":null}],[{"x":1},{},{"x":0}],[{"x":4},{"x":6}]]');\n`;
  let index = 0;
  for (const value of defaults)
    for (const choice of choices) {
      program += `const nothing${index} = JSON.parse("null");
const sum${index} = function self(list, c) { "use strict"; let t = 0; for (const o of list) { const v = o.x ${operator} ${value.replace("nothing", "nothing" + index)}; t += ${choice}; } return t; };
console.log(${index}, [yes, !yes].map(c => lists.map(l => { try { return sum${index}(l, c); } catch (e) { return e.name; } }).join()).join(" "));
`;
      index++;
    }
  programs[operator] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a default beside a choice: %s", async (_, file, text) => {
  using dir = tempDir("aot-a-default-and-a-choice-behind-it", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", file, "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
