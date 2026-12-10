import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const callbacks = [
  ["find", "r => r.id === id"],
  ["findIndex", "r => r.id === id"],
  ["some", "r => id === r.id"],
  ["filter", "r => r.id === id"],
  ["every", "r => r.id !== id"],
];
const programs: Record<string, string> = {};
for (const [keyword, wait] of [
  ["function*", 'yield "w";'],
  ["async function*", 'await 0; yield "w";'],
  ["async function", "await 0;"],
]) {
  let program = `const data = JSON.parse('{"rows":[{"id":"a"},{"id":"b"}],"ids":["a","b","z"]}');\nconst text = v => Array.isArray(v) ? v.map(text).join("/") : v && typeof v === "object" ? v.id : String(v);\n`;
  callbacks.forEach(([method, callback], index) => {
    program += `${keyword} g${index}(all, ids, out) {
  for (const raw of ids) {
    const rows = Object.values(all), id = raw + "";
    const same = ${callback};
    ${wait}
    out.push(text(rows.${method}(same)));
    out.push(text(rows.${method}(same)));
  }
}
{ const out = []; const g = await g${index}(data.rows, data.ids, out); if (g) for await (const v of g) out.push(v); console.log(${index}, out.join()); }
`;
  });
  programs[keyword] = program;
}

const files = Object.entries(programs).map(([name, text]) => [name, "program.mjs", text]);

test.concurrent.each(files)("a callback with captures beside a wait: %s", async (_, file, text) => {
  using dir = tempDir("aot-callbacks-with-captures-beside-waits", { [file]: text });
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
