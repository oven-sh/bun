import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const others = [
  "if (a < b) t += 0.5;",
  "if (a === b) break;",
  "if (a < c) break;",
  "s += half[i & 7];",
  "half[i & 7] = s;",
  "big[i & 7] = 3n;",
  "if (big[i & 7] === 4n) break;",
  "s += floats[i & 7];",
  "doubles[i & 7] = t;",
  "s += bytes[i & 7];",
  "if (z > 2n) t -= 1;",
  "",
];
const pairs = [
  [
    "s = ((((s * u + 1.5) * 0.5 + u) * 1.25 - 0.5) * 0.75 + 2.5) * 0.5;",
    "t = ((((t * u + 2.5) * 0.25 + u) * 1.5 - 0.75) * 0.5 + 3.5) * 0.25;",
  ],
  ["s = (s + u) * 0.5 + 1;", "t = (t + u) * 0.25 + 2;"],
];
const programs: Record<string, string> = {};
for (const other of others) {
  let program = "const read = text => JSON.parse(text);\n",
    index = 0;
  for (const [first, second] of pairs) {
    program += `function f${index}(m, u, a, b, c, z, half, floats, doubles, bytes, big) { let s = 0.5, t = 1.5; for (let i = 0; i < m; i++) { ${first} ${second} ${other} } return [s, t, half[1], doubles[1], big[1]].join(); }\nconsole.log(${index}, f${index}(read("40") & 255, +read("0.5"), "" + read('"x"'), "" + read('"y"'), "" + read('"b"'), BigInt(read("3")), new Float16Array(8), new Float32Array(8).fill(1.5), new Float64Array(8), new Uint8Array(8).fill(3), new BigInt64Array(8)));\n`;
    index++;
  }
  programs[other || "nothing"] = program;
}
const files = Object.entries(programs).map(([name, text]) => [name, "program.js", text]);

test.concurrent.each(files)("two sums in one loop beside other work: %s", async (_, file, program) => {
  using dir = tempDir("aot-pairs-of-sums-beside-other-work", { [file]: program });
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
