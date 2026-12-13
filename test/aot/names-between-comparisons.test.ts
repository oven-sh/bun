import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const between: Record<string, string> = {
  "an empty method": "log.debug();",
  "a method that counts": "log.add();",
  "two empty methods": "log.debug(); log.debug();",
  "a name that isn't read yet": "const z = late; w(z);",
  "a name that isn't read yet, returned": "const z = late;",
  "nothing": "",
};
const programs: Record<string, string> = {};
for (const [name, text] of Object.entries(between)) {
  let program = `let count = 0;
function w(v) { count += v; }
class Log { debug() {} add() { count++; } }
const functions = JSON.parse("{}");
`;
  let index = 0;
  for (const length of [3, 4, 8])
    for (const at of [1, 2]) {
      let body = "";
      for (let i = 0; i < length; i++)
        body +=
          (i === at ? text : "") +
          `if (k === "${"abcdefgh"[i]}") return ${text.startsWith("const z") && i > at ? "z + " : ""}${i + 1};`;
      const inside = text.includes("late")
        ? `switch (n) { case 0: let late = 5; case 1: ${body} return 99; }`
        : body + " return 99;";
      program += `function f${index}(m, n, log) { const k = m.type; ${inside} }
functions.f${index} = (m, n) => f${index}(m, n, m.log ? new Log() : undefined);
`;
      index++;
    }
  program += `for (const f of Object.values(functions)) for (const type of ["a", "b", "c", "h", "zz"]) for (const log of [1, 0]) for (const n of [0, 1]) {
  let answer;
  try { answer = f(JSON.parse(JSON.stringify({ type, log })), n); } catch (error) { answer = error.name; }
  console.log(type, log, n, answer, count);
}
`;
  programs[name] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("a comparison of a chain with a name between: %s", async (_, file, text) => {
  using dir = tempDir("aot-names-between-comparisons", { [file]: text });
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
