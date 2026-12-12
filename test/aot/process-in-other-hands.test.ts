// A function that is handed `process` and loads through `.mainModule.require` ended the executable: the module loader had been left out, because nobody wrote process.mainModule.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "path";
import { built, spawned, withoutDebugInformation } from "./harness/commands";
import { test } from "./supported";

const ways: Record<string, string> = {
  "an argument": `function load(given) { return given.mainModule.require("./x.cjs"); }
console.log(load(process));`,
  "an argument, in a try": `function load(given) { try { return given.mainModule.require("./x.cjs"); } catch (error) { return "caught"; } }
console.log(load(process));`,
  "a field of an instance": `class Holder { constructor(given) { this.given = given; } load() { return this.given.mainModule.require("./x.cjs"); } }
console.log(new Holder(process).load());`,
  "a pattern": `function load({ mainModule }) { return mainModule.require("./x.cjs"); }
console.log(load(process));`,
  "an element of a list": `console.log([process].map(given => given.mainModule.require("./x.cjs"))[0]);`,
  "the global object": `function load(given) { return given.process.mainModule.require("./x.cjs"); }
console.log(load(globalThis));`,
  "a bound require": `function load(given) { return given.mainModule.require.bind(given.mainModule); }
console.log(load(process)("./x.cjs"));`,
  "require.resolve": `function resolve(given) { return given.mainModule.require.resolve("node:path"); }
console.log(resolve(process) === "node:path" ? "x ran\\n1" : "another path");`,
};

for (const [way, text] of Object.entries(ways))
  test.concurrent(`process goes through ${way}`, async () => {
    using dir = tempDir("aot-process-in-other-hands", {
      "main.cjs": `if (process.argv.length > 99) require("./x.cjs");\n${text}\n`,
      "x.cjs": `console.log("x ran");\nmodule.exports = 1;\n`,
    });
    const folder = String(dir);
    const program = join(folder, process.platform === "win32" ? "program.exe" : "program");
    const right = { stdout: "x ran\n1\n", exitCode: 0, signal: null };
    expect(await spawned([bunExe(), "main.cjs"], folder, bunEnv)).toMatchObject(right);
    const flags = withoutDebugInformation();
    built(
      await spawned(
        [bunExe(), "build", "--compile", ...flags, "--aot", "main.cjs", "--outfile", program],
        folder,
        bunEnv,
      ),
    );
    expect(await spawned([program], folder, bunEnv)).toMatchObject({ ...right, stderr: "" });
  });
