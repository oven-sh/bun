import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const pads = "cnt=(cnt*3+1)&255;cnt=(cnt*5+1)&255;cnt=(cnt*7+1)&255;cnt=(cnt*3+2)&255;cnt=(cnt*3+5)&255;";
const bodies = [
  "if (typeof a !== 'object') { if (H(a)) return false; return false; } PADS return cnt > 3;",
  "if (typeof a !== 'object') { if (H(a)) return true; return false; } PADS return cnt > 3;",
];
const helpers = [
  "var H = function (x) { return typeof x === 'string'; };",
  "var H = (x) => typeof x === 'string';",
  "let H = (x) => typeof x === 'string';",
  "var H; H = (x) => typeof x === 'string';",
];
const programs: Record<string, string> = {};
for (const [index, body] of bodies.entries())
  for (const helper of helpers) {
    programs[`${helper} body ${index}`] = `let cnt = 0;
function big(a) { ${body.replace("PADS", pads)} }
function run(xs) { let s = 0; for (let i = 0; i < xs.length; i++) if (big(xs[i])) s++; return s; }
function run2(xs) { let s = 0; for (let i = 0; i < xs.length; i++) if (big(xs[i])) s += 2; return s; }
const list = JSON.parse('["a",1]');
const t = () => { try { console.log(run(list), run2(list)); } catch (e) { console.log(e.name); } };
t();
${helper}
t();
`;
  }

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("a predicate in a loop whose helper is not set yet: %s", async (_, file, text) => {
  using dir = tempDir("aot-predicates-called-before-their-helper-is-set", { [file]: text });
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
