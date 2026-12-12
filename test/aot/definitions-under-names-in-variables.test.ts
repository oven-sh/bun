import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const names = ['var n = "hN";', 'let n = "hN";', 'var n = "h" + "N";'];
const definitions = ["Object.defineProperty(o, n, DESC)", "Reflect.defineProperty(o, n, DESC)"];
const descriptors = [
  '{ value: "s" + i }',
  '{ value: "s" + i, writable: true, enumerable: true }',
  '{ get() { return "g" + i; } }',
  "{ get() { return this.aN; }, set(v) { keptN = v; } }",
];
const reads = [
  'typeof o[c ? "aN" : "hN"] + String(o[c ? "aN" : "hN"])',
  "o.hN",
  '(o[c ? "aN" : "hN"] = { x: 1 }, keptN ? (keptN.x = 7, JSON.stringify(keptN)) : typeof o.hN)',
];
const programs: Record<string, string> = {};
for (const name of names)
  for (const definition of definitions) {
    let program = "";
    let index = 0;
    for (const descriptor of descriptors)
      for (const read of reads) {
        program += `let keptN;
function makeN(i, c) { const o = { aN: i, bN: 2 }; ${name} console.log(n, n); ${definition.replace("DESC", descriptor)}; return o; }
function readN(o, c) { return ${read}; }
try { console.log(N, readN(makeN(1, process.argv.length > 50), process.argv.length > 50)); } catch (e) { console.log(N, e.name); }
`.replace(/(?<!O)N\b/g, String(index));
        index++;
      }
    programs[name + definition] = program;
  }

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a definition under a name that a variable holds: %s", async (_, file, text) => {
  using dir = tempDir("aot-definitions-under-names-in-variables", { [file]: text });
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
