import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const firstQuestions = ["if (x || q) w();", "if (x && q) w();", "const t = x ? 1 : 2; w(t);", "if (!x) w();"];
const equalArms: Record<string, string> = {
  "a ternary": "const y = x ? z : z;",
  "a negated ternary": "const y = !x ? z : z;",
  "two ternaries": "const a = x ? z : z; const y = x ? a : z;",
  "an empty if": "let y = z; if (x) {} else {}",
  "no join": "const y = z;",
};
const lastQuestions = [
  'if (x) return "A" + y; return "B" + y;',
  'if (!x) return "B" + y; return "A" + y;',
  'return (x ? "A" : "B") + y;',
  'const r = x ? "A" : "B"; w(); return r + (x ? 1 : 0) + y;',
];
const programs: Record<string, string> = {};
for (const [name, arms] of Object.entries(equalArms)) {
  let program =
    'let count = 0;\nfunction w(v) { count += v ? 1 : 3; }\nconst pairs = JSON.parse(\'[[0,1],[1,0],[0,0],[1,1],[null,1],["s",0],["",1]]\');\n';
  let index = 0;
  for (const first of firstQuestions)
    for (const last of lastQuestions)
      for (const turns of [0, 3]) {
        const text = first + " " + arms + " " + last;
        program += `function f${index}(x, q, z) { ${turns ? `for (let i = 0; i < ${turns}; i++) { if (i < 1) { w(i); continue; } ${text} }` : text} }\n`;
        program += `console.log(${index}, pairs.map(([a, b]) => f${index}(a, b, "")).join(), count); count = 0;\n`;
        index++;
      }
  programs[name] = program;
}
programs["a loop left by both arms"] = `
let k = 0;
function th() { if (k++ % 2 === 0) throw new Error("e"); }
${["if (x) break; break;", "if (x) { break } else { break }", "if (!x) break; break;"].map((leave, i) => `function g${i}(x) { for (;;) { try { th(); ${leave} } catch {} } if (x) return "A"; return "B"; }`).join("\n")}
for (const g of [g0, g1, g2]) console.log(JSON.parse('[0,1,null,"s"]').map(v => g(v)).join());
`;

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("joins whose two arms bring the same value: %s", async (_, file, text) => {
  using dir = tempDir("aot-joins-with-equal-arms", { [file]: text });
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
