import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const between = [
  "n++;",
  "q.k = (q.k || 0) + 1;",
  "n += identity(n) + 1;",
  "seen.push('between');",
  "n = 7;",
  "const second = f(n); n++;",
  "",
];
const generators = [
  ["function* ends(z) { seen.push(n + ':' + q.k); }", "function* yields(z) { yield 0; }"],
  ["function* ends(z) { seen.push(n); return n; }", "const yields = { *m(z) { yield z; } }.m;"],
  ["function* ends(z) { if (n === 2) throw new Error('x'); seen.push(n); }", "function* yields(z) { yield* [n]; }"],
];
const loops = [
  "for (const f of list) { const g = f(n); BETWEEN yield* g; }",
  "for (let i = 0; i < list.length; i++) { const f = list[i]; const g = f(n); BETWEEN const r = yield* g; seen.push('r' + r); }",
  "for (const f of list) { try { const g = f(n); BETWEEN yield* g; } catch (e) { seen.push('e' + e.message); } finally { seen.push('f'); } }",
  "for (const f of list) yield* f(n++);",
];
const programs: Record<string, string> = {};
for (const work of between) {
  let program = "const identity = z => z;\n";
  let index = 0;
  for (const [ends, yields] of generators)
    for (const loop of loops) {
      program += `{ let n = 0; const seen = [], q = {}; ${ends} ${yields} const list = JSON.parse("[0,0,0,1,0]").map(i => (i ? yields : ends)); function* all(list) { ${loop.replace("BETWEEN", work)} } try { for (const x of all(list)) seen.push(x); } catch (e) { seen.push(e.message); } console.log(${index}, seen.join(), n); }\n`;
      index++;
    }
  programs[work || "nothing"] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)(
  "work that stands between a call of a generator function and the delegation to its generator: %s",
  async (_, file, program) => {
    using dir = tempDir("aot-work-between-a-generator-call-and-its-delegation", { [file]: program });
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
  },
);
