import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = [
  [
    "a counter of the module",
    "main.cjs",
    `let hold;
let n = 0;
class Hand {
  move(jar, count) {
    for (let place = 1; place <= count; place++) {
      jar[place - 1] = jar[place];
      n++;
    }
    return jar;
  }
}
function changed(values) {
  hold = new Hand().move(values, 6, values);
}
changed(JSON.parse("[1,2,3,4,5,6,7,8]"));
console.log(n, hold);
`,
  ],
];

test.concurrent.each(files)("proof checks of a loop that is copied: %s", async (_, file, text) => {
  using dir = tempDir("aot-proof-checks-of-copied-loops", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      "--aot-harden=proof-checks",
      "--format=esm",
      file,
      "--outfile",
      "program",
    ],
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
