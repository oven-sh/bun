// rolldown 1.5.1 writes `function __require() { const require = createRequire(import.meta.url); __require = () => require; return require; }` into each chunk that loads through
// require(). The build follows `__require()("name")` to the require of the file: it embeds the file that is named, and says TS100096 only where such a function is handed on.
// `__settled` is the shape of oven-sh/bun#51376, where a banner makes the require.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

test("the build follows a made require that a function answers with, and warns only where the function is handed on", async () => {
  using dir = tempDir("aot-made-require-answered", {
    "project/main.mjs": [
      `import { createRequire as __createRequire } from "node:module";`,
      `function __require() {`,
      `	const require = __createRequire(import.meta.url);`,
      `	__require = () => require;`,
      `	return require;`,
      `}`,
      `var { createHash } = (/* @__PURE__ */ __require())("node:crypto");`,
      `var first = (/* @__PURE__ */ __require())("./first.cjs");`,
      `const settled = __createRequire(import.meta.url);`,
      `var __settled = () => settled;`,
      `var second = (/* @__PURE__ */ __settled())("./second.cjs");`,
      `console.log(first, second, createHash("sha256").update(first + second).digest("hex").slice(0, 8));`,
      `const handedOn = __createRequire(import.meta.url);`,
      `const getHandedOn = () => handedOn;`,
      `globalThis.loader = getHandedOn;`,
      ``,
    ].join("\n"),
    "project/first.cjs": `module.exports = "first";\n`,
    "project/second.cjs": `module.exports = "second";\n`,
    "elsewhere/empty.txt": "",
  });
  const project = join(String(dir), "project");
  const executable = join(String(dir), isWindows ? "program.exe" : "program");
  const plain = await run([bunExe(), "main.mjs"], project, bunEnv);
  const built = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", executable], project);
  const warned = [...built.stderr.matchAll(/TS100096: .*\s+at .*main\.mjs:(\d+):/g)];
  expect({ warned: warned.map(it => it[1]), exitCode: built.exitCode }).toEqual({ warned: ["13"], exitCode: 0 });
  const compiled = await run([executable], join(String(dir), "elsewhere"), bunEnv);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
  expect(plain.stdout).toStartWith("first second ");
});
