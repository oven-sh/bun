import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const finds = [
  "for (const v of items(a)) if (v > 1) return [v]; return 'none';",
  "for (const v of a) if (v > 1) return [v]; return 'none';",
  "for (const v of items(a)) { try { if (v > 1) return [v]; } finally { log.push('f'); } } return 'none';",
  "for (const v of items(a)) for (const w of items([v, v + 1])) if (w > 2) return [v, w]; return 'none';",
];
const programs: Record<string, string> = {};
for (const prefix of ["", "async "]) {
  let program = `const order = JSON.parse("[0,1,0,2,0]"), log = [];\nfunction* items(t) { for (let i = 0; i < t.length; i++) yield t[i]; }\n${prefix}function* other(a) { yield 0; }\n${prefix}function* none(a) { return "plain"; }\n`;
  finds.forEach((find, index) => {
    program += `${prefix}function* find${index}(a) { ${find} }
${prefix}function* outer${index}(fs, a) { for (const f of fs) { const r = yield* f(a); yield "got " + r; } }
{ const out = []; for await (const v of outer${index}(order.map(i => [find${index}, other, none][i]), [1, 2, 3])) out.push(v); console.log(${index}, out.join(), log.splice(0).join()); }
`;
  });
  programs[prefix + "generators"] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a delegate that returns early: %s", async (_, file, text) => {
  using dir = tempDir("aot-what-a-delegate-returns-before-it-ends", { [file]: text });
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
