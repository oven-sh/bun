import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const rowsOf = [
  '[{"w":1,"n":true},{"w":2,"n":false},{"w":null,"n":false}]',
  '[{"w":1,"n":true},{"w":2,"n":false},{"n":false}]',
  '[{"w":null,"n":false},{"w":3,"n":true},{"n":true},{"w":4,"n":false}]',
];
const choices = [
  'const k = o.n ? { v: 1 } : { v: "em" };',
  'const k = o.n ? { v: "em" } : { v: 1 };',
  'const k = o.n ? { v: 1, z: 2 } : { v: "em" };',
  "const k = { v: (o.n ? one : em)() };",
];
const sums = ["o.w + k.v", "k.v + o.w", "(o.w + k.v) + ''", "o.w + k.v + o.w"];
const loops = [
  "for (const o of l) { CHOICE const r = SUM; if (r !== 2) last = r; }",
  "for (let j = 0; j < l.length; j++) { const o = l[j]; CHOICE const r = SUM; if (r !== 2) last = r; }",
];
const programs: Record<string, string> = {};
for (const sum of sums) {
  let program = 'const one = () => 1, em = () => "em";\n';
  let index = 0;
  for (const rows of rowsOf)
    for (const choice of choices)
      for (const loop of loops) {
        program += `const d${index} = JSON.parse('${rows}');\nfunction f${index}(l) { let last; ${loop.replace("CHOICE", choice).replace("SUM", sum)} return last; }\nf${index}(d${index});\nconsole.log(${index}, f${index}(d${index}));\n`;
        index++;
      }
  programs[sum] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)(
  "a sum in a loop whose other side is a number on one way and text on another: %s",
  async (_, file, text) => {
    using dir = tempDir("aot-sums-with-either-side-text", { [file]: text });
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
