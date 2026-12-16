import { expect } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { chmodSync, cpSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cCompiler, without } from "./harness/capabilities";
import { bothWays, run, warnings } from "./harness/embedded-files";
import { describe, test } from "./supported";

const addonSource = join(import.meta.dir, "addons-named-by-the-platform", "addon.c");

async function compileC(folder: string, output: string, ...args: string[]) {
  const platform = process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : [];
  const headers = "-I" + resolve(import.meta.dir, "../../src/runtime/napi");
  const { stderr, exitCode } = await run(folder, [
    cCompiler!,
    "-shared",
    "-fPIC",
    ...platform,
    headers,
    ...args,
    "-o",
    output,
  ]);
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
}

const manifest = (name: string) => JSON.stringify({ name, main: "lib/index.js" });

// A package leaves it to another one to find its addon when the program runs: by a list of paths, or by what a folder holds.
const loaders = {
  "app/node_modules/finds-by-list/package.json": manifest("finds-by-list"),
  "app/node_modules/finds-by-list/lib/index.js": `const fs = require("node:fs"), path = require("node:path");
module.exports = (name, caller) => {
  let folder = path.dirname(caller);
  while (!fs.existsSync(path.join(folder, "package.json"))) {
    if (folder === path.dirname(folder)) throw new Error("no package.json");
    folder = path.dirname(folder);
  }
  for (const below of ["build", "build/Debug", "build/Release", "out"]) {
    try {
      return require(path.join(folder, below, name));
    } catch {}
  }
  throw new Error("no addon");
};
`,
  "app/node_modules/finds-for-caller/package.json": manifest("finds-for-caller"),
  "app/node_modules/finds-for-caller/lib/index.js": `const path = require("node:path");
module.exports = name => {
  const { prepareStackTrace } = Error;
  Error.prepareStackTrace = (_, sites) => sites.map(it => it.getFileName()).find(it => it !== __filename);
  const caller = new Error().stack;
  Error.prepareStackTrace = prepareStackTrace;
  return require(path.join(path.dirname(caller), "../build/Release", name + ".node"));
};
`,
  "app/node_modules/finds-in-folder/package.json": manifest("finds-in-folder"),
  "app/node_modules/finds-in-folder/lib/index.js": `const fs = require("node:fs"), path = require("node:path");
module.exports = folder => {
  const prebuilds = path.join(folder, "prebuilds", [process.platform, process.arch].join("-"));
  const names = fs.readdirSync(prebuilds).filter(it => it.endsWith(".node"));
  return require(path.join(prebuilds, names.sort()[0]));
};
`,
};

describe.skipIf(isWindows)("native files of packages", () => {
  test.skipIf(!!without("C compiler")).each([
    ["a list of paths", "build/Release/numbers.node", `require("finds-by-list")("numbers.node", __filename)`, ""],
    [
      "what a folder holds",
      `prebuilds/${process.platform}-${process.arch}/numbers.node`,
      `require("finds-in-folder")(require("node:path").join(__dirname, ".."))`,
      "",
    ],
    ["the name that it's given", "build/Release/numbers.node", `require("finds-for-caller")("numbers")`, ""],
    [
      "the longer of two paths",
      `prebuilds/${process.platform}-${process.arch}/numbers.node`,
      `require("finds-in-folder")(require("node:path").join(__dirname, ".."))`,
      "build/numbers.node",
    ],
  ])(
    "an addon that another package finds by %s",
    async (_, addon, load, copy) => {
      using dir = tempDir("aot-addon-of-package", {
        ...loaders,
        "app/main.cjs": `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `module.exports = ${load};\n`,
        "app/node_modules/numbers/build/Release/of-another-machine.node": "not machine code",
      });
      const to = join(String(dir), "app/node_modules/numbers", addon);
      mkdirSync(dirname(to), { recursive: true });
      await compileC(String(dir), to, addonSource);
      if (copy) cpSync(to, join(String(dir), "app/node_modules/numbers", copy));
      const { plain, compiled } = await bothWays(String(dir), "./main.cjs");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  test.skipIf(!!without("C compiler") || !isLinux)(
    "a library beside an addon",
    async () => {
      using dir = tempDir("aot-library-beside-addon", {
        "library.c": "int number_of_library(void) { return 2; }\n",
        "app/main.cjs": `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `module.exports = require("../build/numbers.node");\n`,
      });
      const folder = join(String(dir), "app/node_modules/numbers/build");
      mkdirSync(folder);
      const library = join(folder, "libnumber.so.1");
      await compileC(String(dir), library, "-Wl,-soname,libnumber.so.1", "library.c");
      const link = ["-Wl,--no-as-needed", library, "-Wl,-rpath,$ORIGIN"];
      await compileC(String(dir), join(folder, "numbers.node"), addonSource, ...link);
      const { plain, compiled } = await bothWays(String(dir), "./main.cjs");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  test("a program that a package starts", async () => {
    const program = (says: string) => `#!/bin/sh\necho ${says} $1\n`;
    const files = {
      "app/own.sh": program("own"),
      "app/node_modules/tool/bin/tool.sh": program("beside"),
      "app/node_modules/@tool/cli/bin/cli": program("resolved"),
    };
    using dir = tempDir("aot-program-of-package", {
      ...files,
      "app/main.cjs": `const { spawnSync } = require("node:child_process"), path = require("node:path"), tool = require("tool");
console.log(tool.beside(), tool.resolved(), tool.text().length);
console.log(String(spawnSync(path.join(__dirname, "own.sh"), ["node"]).stdout).trim());
console.log(String(Bun.spawnSync([path.join(__dirname, "own.sh"), "Bun"]).stdout).trim());
`,
      "app/node_modules/tool/package.json": manifest("tool"),
      "app/node_modules/tool/lib/index.js": `const { execFileSync, spawnSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path");
exports.beside = () => String(spawnSync(path.join(__dirname, "../bin/tool.sh"), [1]).stdout).trim();
exports.resolved = () => String(execFileSync(require.resolve("@tool/cli/bin/cli"), [2])).trim();
exports.text = () => fs.readFileSync(require.resolve("@tool/cli/bin/cli"), "utf8");
`,
      "app/node_modules/@tool/cli/package.json": `{ "name": "@tool/cli" }`,
    });
    for (const file in files) chmodSync(join(String(dir), file), 0o755);
    const { plain, built, compiled } = await bothWays(String(dir), "./main.cjs", "--asset", "./own.sh");
    expect(plain).toEqual({ stdout: "beside 1 resolved 2 27\nown node\nown Bun\n", stderr: "", exitCode: 0 });
    expect(warnings(built).filter(it => !it.includes("own.sh"))).toEqual([]);
    expect(compiled).toEqual(plain);
  }, 120_000);

  test("a program in an executable that isn't compiled ahead of time", async () => {
    using dir = tempDir("program-in-executable", {
      "main.ts": `import tool from "./tool.sh" with { type: "file" };
console.log(Bun.spawnSync([tool, "1"]).stdout.toString().trim());
`,
      "tool.sh": "#!/bin/sh\necho tool $1\n",
    });
    const outfile = join(String(dir), "built");
    const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    const ran = await run(String(dir), [outfile], { ...bunEnv, BUN_TMPDIR: String(dir) });
    expect(ran).toEqual({ stdout: "tool 1\n", stderr: "", exitCode: 0 });
  }, 120_000);
});
