import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const patterns = [
  ["[i, v]", "i + ':' + v"],
  ["[i]", "'i' + i"],
  ["[, v]", "'v' + v"],
  ["[i, v = 1]", "i + '=' + v"],
];
const ways = [
  "if (++n > 1) { const P = entry; return E; }",
  "if (++n > 1) { const P = entry; out = E; break; }",
  "if (++n > 1) { const P = entry; throw new Error(E); }",
  "if (++n > 1) { const P = entry; out = E; continue; } out += n;",
  "for (let q = 0; q < 2; q++) if (++n > 1) { const P = entry; return E; }",
];
const programs: Record<string, string> = {};
for (const way of ways) {
  let program = `const lists = [JSON.parse("[10,20,30]"), JSON.parse('["p","q"]'), new Map([[1, 2], [3, 4], [5, 6]]), new Set([7, 8]), [], [5]];\n`;
  patterns.forEach(([pattern, value], index) => {
    program += `function find${index}(list) { let n = 0, out = ""; for (const entry of list.entries()) { ${way.replace("P", pattern).replace(/\bE\b/, value)} } return "none" + out; }
console.log(${index}, lists.map(l => { try { return find${index}(l); } catch (e) { return "E" + e.message; } }).join(" "));
`;
  });
  programs[way] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a pair of an entry on the way out: %s", async (_, file, text) => {
  using dir = tempDir("aot-pairs-of-entries-on-the-way-out-of-a-loo", { [file]: text });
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
