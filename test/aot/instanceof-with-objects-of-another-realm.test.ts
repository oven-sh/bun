import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const objects = [
  "function make() { class A { constructor() { this.x = 1; } } return new A; } let r; for (let i = 0; i < 3; i++) r = make(); r",
  "new Date(0)",
  "[1]",
  "({ x: 1 })",
  "Object.create(null)",
];
const builtins = ["Date", "Array", "Map", "RegExp", "Set", "Promise", "Uint8Array"];
const loops = [
  "for (const x of l) out.push(x instanceof BUILTIN);",
  "for (let j = 0; j < l.length; j++) { const x = l[j]; out.push(x instanceof BUILTIN ? 1 : 0); }",
];
const programs: Record<string, string> = {};
for (const [index, loop] of loops.entries()) {
  for (const builtin of builtins) {
    let program = 'import vm from "node:vm";\n';
    objects.forEach((text, i) => {
      program += `function f${i}(l) { const out = []; ${loop.replace("BUILTIN", builtin)} return out.join(); }\nconst v${i} = vm.runInContext(${JSON.stringify(text)}, vm.createContext({}));\nconsole.log(${i}, f${i}([v${i}, v${i}]));\n`;
    });
    programs[`${builtin}, loop ${index}`] = program;
  }
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)(
  "instanceof a built-in in a loop with an object of another realm: %s",
  async (_, file, text) => {
    using dir = tempDir("aot-instanceof-with-objects-of-another-realm", { [file]: text });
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
