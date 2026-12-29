import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const parents = [
  ["Date", "0"],
  ["ArrayBuffer", "8"],
  ["String", "'s'"],
  ["Number", "5"],
  ["Error", "'m'"],
  ["RegExp", "'a'"],
];
const others = [
  ["Map", "[]"],
  ["Set", "[]"],
  ["Uint8Array", "[8]"],
  ["Array", "[]"],
  ["Array", "[1, 2]"],
  ["Date", "[0]"],
];
const programs: Record<string, string> = {};
for (const [parent, argument] of parents) {
  let program = `const kept = [];
for (let i = 0; i < 50; i++) kept.push(new Map(), new Set(), new Uint8Array(8), [i]);
const asks = { M: o => Map.prototype.has.call(o, 1), S: o => Set.prototype.has.call(o, 1), D: o => Date.prototype.getTime.call(o), s: o => String.prototype.valueOf.call(o), n: o => Number.prototype.valueOf.call(o), B: o => ArrayBuffer.prototype.slice.call(o, 0) };
function kind(o) {
  let text = Array.isArray(o) + "," + ArrayBuffer.isView(o);
  for (const name in asks) { try { asks[name](o); text += name; } catch {} }
  return text + typeof o + Object.keys(o).join();
}
`;
  let index = 0;
  for (const [other, list] of others)
    for (const body of ["", "x = 1;"])
      for (const stops of [true, false]) {
        program += `{ class D extends ${parent} { ${body} }
const made = [], seen = [];
const hook = () => { made.push(Reflect.construct(${other}, ${list}, D)); if (${stops}) throw new Error("stop"); return "1"; };
for (let i = 0; i < 4; i++) { try { seen.push(kind(new D({ valueOf: hook, toString: hook }))); } catch (e) { seen.push(e.message); } seen.push(kind(new D(${argument}))); }
console.log(${index}, seen.join(" "), made.map(kind).join(" ")); }
`;
        index++;
      }
  programs[parent] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)(
  "another builtin constructed with the same new.target while the arguments of super() are read: %s",
  async (_, file, program) => {
    using dir = tempDir("aot-subclasses-whose-arguments-construct-other-builtins", { [file]: program });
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
