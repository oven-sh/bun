import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const getters = [
  "if (this.aN & 1) return { p: 1 }; return null;",
  "if (this.aN & 1) return [1]; return null;",
  "if (this.aN & 1) return { p: 1 }; return undefined;",
  "if (this.aN & 1) return true; return false;",
  "if (this.aN & 1) return { p: 1 }; return { q: 2 };",
];
const copies = [
  "Object.values(l[i])",
  "Object.entries(l[i])",
  "(({ aN, ...rest }) => rest)(l[i])",
  "{ ...l[i] }",
  "Object.assign({}, l[i])",
  "l[i].gN",
];
const questions = [
  "if (c == null) s += 1000; else s += c.length;",
  "if (!c) s += 1000; else s += 1;",
  "if (c == null) return -1; s += JSON.stringify(c).length;",
];
const programs: Record<string, string> = {};
for (const copy of copies) {
  let program = "";
  let index = 0;
  for (const getter of getters)
    for (const question of questions) {
      const named = (text: string) => text.replace(/(?<!O)N\b/g, String(index));
      program +=
        named(`function makeN(i) { return Object.defineProperty({ aN: i, bN: 2 }, "gN", { get() { ${getter} }, enumerable: true }); }
function hN(l) { let s = 0; for (let i = 0; i < l.length; i++) { const c = ${copy}; ${question} } return s; }
console.log(N, hN([0, 1, 2, 3].map(makeN)));
`);
      index++;
    }
  programs[copy] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("a copy of an object over a getter with several returns: %s", async (_, file, text) => {
  using dir = tempDir("aot-copies-over-getters-with-two-returns", { [file]: text });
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
