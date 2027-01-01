import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const suffix = isWindows ? ".exe" : "";

// The loader asks for the modules of a load in jobs. Here code that is not compiled stands on the stack while they run.
test.concurrent.each([
  ["new Function()", `new Function("drain()")();`],
  ["node:vm", `vm.runInThisContext("drain()");`],
])("a load goes on in the jobs that code of %s drains", async (_, drain) => {
  using dir = tempDir("jobs-drained-by-uncompiled-code", {
    "package.json": `{ "type": "module" }`,
    "main.mjs": `import { drainMicrotasks } from "bun:jsc";
import vm from "node:vm";
globalThis.drain = drainMicrotasks;
let jobs = 0;
const next = () => { if (++jobs < 60) Promise.resolve().then(next); };
next();
const loads = [import("./root.mjs"), import("./other.mjs")].map(load => load.then(module => module.value, error => error.message));
${drain}
console.log(JSON.stringify(await Promise.all(loads)));
`,
    "root.mjs": `import file from "./file.cjs";\nimport { beside } from "./beside.mjs";\nexport const value = file.value + beside;\n`,
    "file.cjs": `exports.value = "file";\n`,
    "beside.mjs": `export const beside = " and beside";\n`,
    "other.mjs": `import file from "./other.cjs";\nexport const value = file.value;\n`,
    "other.cjs": `exports.value = "other";\n`,
  });
  const build = await run([bunExe(), "build", "--compile", "--aot", "main.mjs", "--outfile", "main"], String(dir));
  expect({ stderr: build.exitCode ? build.stderr : "", exitCode: build.exitCode }).toEqual({ stderr: "", exitCode: 0 });
  const { stdout, stderr, exitCode } = await run([join(String(dir), "main" + suffix)], String(dir));
  expect({ stdout, stderr: exitCode ? stderr : "", exitCode }).toEqual({
    stdout: '["file and beside","other"]\n',
    stderr: "",
    exitCode: 0,
  });
});
