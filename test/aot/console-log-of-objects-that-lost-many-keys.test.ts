import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = [
  [
    "a symbol before a key",
    "main.mjs",
    `const x = {};
x.first = 0;
for (let i = 0; i < 70; i++) x["k" + i] = i;
for (let i = 0; i < 70; i++) delete x["k" + i];
x[Symbol("s")] = 1;
x.after = 2;
console.log(x);
console.log(Reflect.ownKeys(x).map(String).join());
`,
  ],
  [
    "keys in variables",
    "main.mjs",
    `const x = {};
for (let i = 0; i < 70; i++) x["k" + i] = i;
for (let i = 0; i < 70; i++) delete x["k" + i];
const name = "n" + process.argv.length;
x[name] = 1;
x[Symbol("s")] = 1;
x[name + 1] = { x: 1 };
console.log(x, Bun.inspect(x));
`,
  ],
  [
    "a class and a getter",
    "main.mjs",
    `class A {
  constructor() { this.a = 1; }
  method() {}
}
const x = new A();
for (let i = 0; i < 70; i++) x["k" + i] = i;
for (let i = 0; i < 70; i++) delete x["k" + i];
x[Symbol("s")] = 1;
x.after = 2;
console.log(x);
Object.defineProperty(x, "g", { get: () => 1, enumerable: true });
Object.defineProperty(x, "hidden", { value: 1 });
console.log(x);
`,
  ],
];

test.concurrent.each(files)("objects that lost many keys: %s", async (_, file, text) => {
  using dir = tempDir("aot-console-log-of-objects-that-lost-many-keys", { [file]: text });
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
