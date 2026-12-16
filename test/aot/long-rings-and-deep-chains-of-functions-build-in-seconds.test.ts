// A question about a function is answered by asking the function that it calls, and so on. A ring or a chain of ten thousand functions needs more stack than
// a round of the checker has, so the thread starts over from lower and keeps what it found. Where it didn't, each function cost a whole walk, and such a
// program took minutes to build. It takes about three seconds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { built, spawned } from "./harness/commands";
import { test } from "./supported";

const length = 10_000;
// The limit of each child. A hung build is killed there, and the test fails.
const limit = isDebug || isASAN ? undefined : 20_000;

const list = `let list = null;
for (let index = 0; index < 40; index++) {
  list = { own0: index, own1: index * 2, own2: 0.5, own3: -index, own4: 4, own5: index % 3, own6: 6, own7: 1e9, rest: list };
}
`;
const link = (index: number, next: number) =>
  `function link${index}(value, steps) {\n` +
  `  if (steps === 0 || value.rest === null) return value.own${index % 8};\n` +
  `  return value.own${index % 8} + link${next}(value, steps - 1);\n}\n`;

const programs = {
  "a ring": Array.from({ length }, (_, index) => link(index, (index + 1) % length)).join(""),
  "a chain": Array.from({ length }, (_, index) =>
    index + 1 < length ? link(index, index + 1) : `function link${index}(value, steps) { return value.own0; }\n`,
  ).join(""),
  "a chain whose last function comes first": Array.from({ length }, (_, index) =>
    index === 0 ? "function link0(value, steps) { return value.own0; }\n" : link(index, index - 1),
  ).join(""),
};

for (const [name, functions] of Object.entries(programs)) {
  test(name, async () => {
    const program = `${list}${functions}console.log(link${length - 1}(list, 1500), link7(list, 3), link${length >> 1}(list, 0));\n`;
    using folder = tempDir("aot-deep-functions", { "main.js": program });
    const cwd = String(folder);
    const executable = join(cwd, isWindows ? "main.exe" : "main");
    const build = [bunExe(), "build", "--compile", "--aot", "./main.js", "--outfile", executable];
    built(await spawned(build, cwd, bunEnv, limit));
    const compiled = await spawned([executable], cwd, bunEnv, limit);
    const plain = await spawned([bunExe(), "./main.js"], cwd, bunEnv, limit);
    expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
    expect(plain.stdout.trim().split(" ")).toHaveLength(3);
  });
}
