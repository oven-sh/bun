import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const makers = [
  "map.call(X, x => x + 1)",
  "filter.call(X, x => x > 0)",
  "take.call(X, 2)",
  "drop.call(X, 1)",
  "flatMap.call(X, x => [x, x])",
];
const programs: Record<string, string> = {};
for (const maker of makers) {
  let program = `import vm from "node:vm";
let log = [];
const mk = () => ({ __proto__: Iterator.prototype, i: 0, next() { log.push("n"); return this.i < 2 ? { done: false, value: this.i++ } : { done: true, value: undefined }; }, return() { log.push("r"); return {}; } });
const context = vm.createContext({ mk });
const helper = Object.getPrototypeOf(Iterator.prototype.map.call(mk(), x => x));
`;
  ["ret.call(h)", "(h.next(), ret.call(h))", "(ret.call(h), ret.call(h))", "(ret.call(h), h.next())"].forEach(
    (use, index) => {
      program += `{ log = []; const ret = helper.return; const h = vm.runInContext(${JSON.stringify("Iterator.prototype." + maker.replace("X", "mk()"))}, context); const s = ${use}; console.log(${index}, s.done, s.value, log.join("")); }
`;
    },
  );
  programs[maker] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("an iterator helper of another realm: %s", async (_, file, text) => {
  using dir = tempDir("aot-iterator-helpers-of-another-realm", { [file]: text });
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
