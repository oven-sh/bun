import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const programs = [
  [
    "catch",
    "async function walk(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, list) { for await (const item of list) { try { n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; item.missing(); } catch { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, [1, 2]));\n",
  ],
  [
    "finally",
    "async function walk(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, list) { for await (const item of list) { try { try { n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; await null; item.missing(); } finally { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } catch {} } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, [1, 2]));\n",
  ],
];

test.concurrent.each(programs)("twelve parameters of an async function stored in a try with %s", async (_, program) => {
  using dir = tempDir("aot-twelve-parameters", { "program.js": program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", "program.js", "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "program.js"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
