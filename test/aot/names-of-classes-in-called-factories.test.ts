import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = [
  [
    "classes",
    "main.mjs",
    `function mk() {
  return class A {
    x = 1;
  };
}
const a = new (mk())(),
  b = new (mk())();
console.log(Bun.deepEquals(a, b, true), a.constructor.name === b.constructor.name);
`,
  ],
  [
    "functions",
    "main.mjs",
    `function mk(n) {
  const inner = () => n;
  function named() {
    return n;
  }
  return { inner, named };
}
const a = mk(1),
  b = mk(2);
console.log(a.inner.name === b.inner.name, a.named.name === b.named.name, a.inner() + b.named());
`,
  ],
];

test.concurrent.each(files)("the names of classes that a factory makes: %s", async (_, file, text) => {
  using dir = tempDir("aot-names-of-classes-in-called-factories", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--minify", "--format=esm", file, "--outfile", "program"],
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
