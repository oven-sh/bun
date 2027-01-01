import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const operands = {
  "a product": ["n, c", "let u = c ? 1.5 : undefined; const k = u * 2;", ""],
  "a parameter": ["n, c, w", "const k = w * 2;", ", V[0] > 2 ? 1 : undefined"],
  "an element": ["n, c", "const list = c ? [1.5] : []; const k = list[0] * 2;", ""],
  "a property": ["n, c", "const o = c ? { y: 1.5 } : {}; const k = o.y * 2;", ""],
};
const turns = [
  "a = ((((((a * k + 1.5) * 0.5 + k) * 1.25 - 0.5) * 0.75) + 2.5) * 0.5); b = ((((((b * k + 2.5) * 0.25 + k) * 1.5 - 0.75) * 0.5) + 3.5) * 0.25);",
  "for (let j = 0; j < 3; j++) { a = a * 0.5 + k; b = b * 0.25 + k; }",
  "a = a * 0.5 + k; b = b * 0.25 + k;",
  "a += k * i; b += k;",
  "if (i === 9 && c > 8) break; a = a * 0.5 + k; b = b * 0.25 + k;",
];
const programs: Record<string, string> = {};
for (const [name, [parameters, before, passed]] of Object.entries(operands)) {
  let program = "const V = JSON.parse('[1.5,20,0,7]');\n";
  turns.forEach((turn, index) => {
    program += `function f${index}(${parameters}) { ${before} let a = 0.5, b = 1.5; for (let i = 0; i < n; i++) { ${turn} } const r = c > 5 ? undefined : a, s = c > 6 ? undefined : b; return [r === undefined, s === undefined, r, s].join(); }\n`;
    for (const passedOnes of ["V[1] | 0, V[2] | 0", "V[1] | 0, 1", "V[1] | 0, 7", "V[3] | 0, V[2] | 0", "2, V[2] | 0"])
      program += `console.log(${index}, f${index}(${passedOnes}${passed}));\n`;
  });
  programs[name] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("loops over numbers that may be undefined: %s", async (_, file, text) => {
  using dir = tempDir("aot-numbers-or-undefined-in-loops", { [file]: text });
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
