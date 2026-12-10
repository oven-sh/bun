import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const kinds: Record<string, (body: string) => string> = {
  "a function": body =>
    `function f(x, d) ${body.replaceAll("AGAIN", "f(x + 1, d + 1) + f(x + 2, d + 1)")} const start = () => f(process.argv.length, 0);`,
  "a method": body =>
    `class M { f(x, d) ${body.replaceAll("AGAIN", "this.f(x + 1, d + 1) + this.f(x + 2, d + 1)")} } const start = () => new M().f(process.argv.length, 0);`,
  "a closure": body =>
    `function make() { const f = (x, d) => ${body.replaceAll("AGAIN", "f(x + 1, d + 1) + f(x + 2, d + 1)")}; return f; } const start = () => make()(process.argv.length, 0);`,
  "two functions": body =>
    `function f(x, d) ${body.replaceAll("AGAIN", "g(x + 1, d + 1) + g(x + 2, d + 1)")} function g(x, d) { return f(x, d); } const start = () => f(process.argv.length, 0);`,
};
const programs: Record<string, string> = {};
for (const [kind, make] of Object.entries(kinds))
  for (const size of [40, 560, 900]) {
    // 2 ** 40 calls: only the time limit ends them.
    const names = Array.from({ length: size }, (_, i) => `v${i}`);
    const body = `{ ${names.map((name, i) => `let ${name} = x * ${i + 2}.25;`).join(" ")} if (d >= 40) return x; const r = AGAIN; return r + ${names.join(" + ")}; }`;
    programs[`${kind}, ${size} values`] =
      `import vm from "node:vm";\n${make(body)}\nlet told;\ntry { vm.runInContext("run()", vm.createContext({ run() { start(); } }), { timeout: 20 }); } catch (e) { told = e.code; }\nconsole.log(told);\n`;
    programs[`${kind}, ${size} values, too deep`] =
      `${make(body.replace("d >= 40", "d < 0"))}\nlet told;\ntry { start(); } catch (e) { told = e.name; }\nconsole.log(told);\n`;
  }
const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("recursion through frames of many sizes: %s", async (name, file, program) => {
  using dir = tempDir("aot-recursion-through-frames-of-many-sizes", { [file]: program });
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
  const told = name.endsWith("too deep") ? "RangeError" : "ERR_SCRIPT_EXECUTION_TIMEOUT";
  expect(plain).toMatchObject({ stdout: told + "\n", exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
