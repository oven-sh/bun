import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const others = {
  "nothing": "",
  "forEach": "es.forEach(p => { p[0] = Z; });",
  "map": "es.map(p => { p[0] = Z; return 1; });",
  "a loop": "for (const p of es) p[0] = Z;",
  "an element": "es[0][0] = Z;",
  "reverse": "es.reverse();",
  "push": "es.push([Z, 'w']);",
  "reads": "count += es.length;",
  "a function": "each(es, p => { p[0] = Z; });",
};
const stores = [
  "es.forEach(([k, v]) => { t[k] = v; });",
  "es.map(([k, v]) => { t[k] = v; return k; });",
  "es.forEach(([k, v]) => { t[k] = v; }); es.forEach(([k, v]) => { t[k] = v + '!'; });",
  "es.filter(([k, v]) => { t[k] = v; return true; });",
  "for (let i = 0; i < 2; i++) es.forEach(([k, v]) => { t[k] = v + i; });",
  "for (const [k, v] of es) t[k] = v;",
];
const programs: Record<string, string> = {};
for (const [name, other] of Object.entries(others)) {
  let program = "let count = 0;\nfunction each(list, f) { for (const x of list) f(x); }\n";
  stores.forEach((store, index) => {
    const [a, b, c, q] = ["a", "b", "c", "q"].map(key => key + index);
    program += `const z${index} = process.argv.length > 5 ? "${a}" : JSON.parse('"${c}"');\n`;
    program += `function f${index}() { const source = { ${a}: "x", ${b}: "y" }, t = { ${a}: "", ${b}: "", ${c}: 1 }; const es = Object.entries(source); ${other.replaceAll("Z", `z${index}`)} ${store} return t; }\n`;
    program += `function u${index}(o) { return [o.${a} + 1, o.${c} + 1, typeof o.${c}, o.${q}, Object.keys(o).join("-")]; }\nconsole.log(${index}, JSON.stringify(u${index}(f${index}())), count);\n`;
  });
  programs[name] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("pairs of Object.entries that callbacks take: %s", async (_, file, text) => {
  using dir = tempDir("aot-pairs-of-entries-and-callbacks", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run([bunExe(), "build", "--compile", "--aot", file, "--outfile", "program"], directory, env);
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
