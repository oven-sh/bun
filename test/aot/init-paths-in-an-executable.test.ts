import { describe, expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";
import { test } from "./harness/default-timeout";
import { removedAtTheEnd, run } from "./harness/run";

const files = {
  "lib/pkg/index.js": `module.exports = "the package";`,
  "program.cjs": `
    const Module = require("node:module");
    const attempt = () => {
      try {
        return require(process.argv[2]);
      } catch (error) {
        return error.code;
      }
    };
    const before = attempt();
    process.env.NODE_PATH = process.argv[3];
    Module._initPaths();
    const after = attempt();
    console.log(JSON.stringify({ before, after, isListed: Module.globalPaths.includes(process.argv[3]) }));
  `,
};

describe.each([
  { flags: ["--aot-allow-code-from-disk"], findsPackage: true },
  { flags: [], findsPackage: false },
])("Module._initPaths() in an executable built with $flags", ({ flags, findsPackage }) => {
  test(findsPackage ? "gives require() the directories" : "only lists the directories", async () => {
    using directory = tempDir("init-paths-in-an-executable", files);
    const cwd = String(directory);
    const executable = join(cwd, "program");
    await using _ = removedAtTheEnd(executable);
    const build = await run(
      [bunExe(), "build", "--compile", "--aot", ...flags, "./program.cjs", "--outfile", executable],
      cwd,
      bunEnv,
    );
    expect({ errors: build.stderr.match(/^error.*/gm), exitCode: build.exitCode }).toEqual({
      errors: null,
      exitCode: 0,
    });
    const { stdout, exitCode } = await run([executable, "pkg", join(cwd, "lib")], cwd, bunEnv);
    const { before, after, isListed } = JSON.parse(stdout);
    expect(before).not.toBe("the package");
    expect({ after, isListed, exitCode }).toEqual({
      after: findsPackage ? "the package" : before,
      isListed: true,
      exitCode: 0,
    });
  });
});
