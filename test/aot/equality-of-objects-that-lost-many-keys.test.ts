import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = [
  [
    "an inherited key",
    "main.mjs",
    `const x = {};
for (let i = 0; i < 70; i++) x["k" + i] = i;
for (let i = 0; i < 70; i++) delete x["k" + i];
x.u = undefined;
const y = Object.create({ a: 1 });
y.u = undefined;
for (const strict of [false, true]) console.log(Bun.deepEquals(x, y, strict), Bun.deepEquals(y, x, strict));
`,
  ],
  [
    "other values",
    "main.mjs",
    `const x = {};
for (let i = 0; i < 70; i++) x["k" + i] = i;
for (let i = 0; i < 70; i++) delete x["k" + i];
x.a = 1;
x.b = { c: 2 };
for (const y of [{ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1 }, { a: 1 }, { a: 1, b: { c: 3 } }, { a: 1, b: { c: 2 }, d: undefined }])
  for (const strict of [false, true]) console.log(Bun.deepEquals(x, y, strict), Bun.deepEquals(y, x, strict));
`,
  ],
  [
    "both lost keys",
    "main.mjs",
    `const make = () => {
const x = {};
for (let i = 0; i < 70; i++) x["k" + i] = i;
for (let i = 0; i < 70; i++) delete x["k" + i];
x.a = 1;
return x;
};
const x = make(), y = make();
console.log(Bun.deepEquals(x, y, true));
x.b = 1;
y.c = 1;
console.log(Bun.deepEquals(x, y));
Object.defineProperty(x, "c", { get: () => 1, enumerable: true });
y.b = 1;
console.log(Bun.deepEquals(x, y), Bun.deepEquals(y, x));
`,
  ],
];

test.concurrent.each(files)("objects that lost many keys: %s", async (_, file, text) => {
  using dir = tempDir("aot-equality-of-objects-that-lost-many-keys", { [file]: text });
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
