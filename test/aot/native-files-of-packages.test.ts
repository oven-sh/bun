import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { chmodSync, cpSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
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

// For a program that has `fs`: the kilobytes of the process that are in memory. A page of the executable is among them
// once it is read. On Linux only those of the part of the executable that is mapped around the byte at $EMBEDDED_AT of
// its file are counted, because a Bun with assertions reads megabytes of its own code to load an addon. Elsewhere all
// of the process is counted, so a test there embeds a file that is several times as large as what a load may add.
const mapped = `const mapped = () => {
  if (process.platform !== "linux") {
    const all = Number(Bun.spawnSync(["ps", "-o", "rss=", "-p", String(process.pid)]).stdout.toString());
    if (!(all > 0)) throw new Error("ps did not print the size of the process");
    return all;
  }
  let [at, around, kilobytes] = [Number(process.env.EMBEDDED_AT), false, NaN];
  for (const line of fs.readFileSync("/proc/self/smaps", "utf8").split("\\n")) {
    const part = /^([0-9a-f]+)-([0-9a-f]+) \\S+ ([0-9a-f]+) \\S+ \\S+ +(.*)$/.exec(line);
    if (part) {
      const [start, end, offset] = part.slice(1, 4).map(it => parseInt(it, 16));
      around = part[4] === process.execPath && offset <= at && at < offset + end - start;
    } else if (around && line.startsWith("Rss:")) kilobytes = parseInt(line.slice(4));
  }
  if (!(kilobytes >= 0)) throw new Error("no part of the executable is mapped around byte " + at);
  return kilobytes;
};`;

/** What a program printed as JSON, with how it ended. */
const printed = ({ stdout, stderr, exitCode }: { stdout: string; stderr: string; exitCode: number }) => ({
  ...JSON.parse(stdout || "{}"),
  stderr,
  exitCode,
});

/** "little" if the process grew by less than half of `size` bytes, which it reads all of to hash them. Else what it grew by. */
const growth = (kilobytes: unknown, size: number) =>
  typeof kilobytes === "number" && kilobytes < size / 1024 / 2 ? "little" : kilobytes;

/** Where `text` begins in `file`. */
async function offsetsIn(file: string, text: string) {
  const [needle, step, size] = [Buffer.from(text), 64 << 20, statSync(file).size];
  const offsets: number[] = [];
  for (let at = 0; at < size; at += step) {
    const part = Buffer.from(
      await Bun.file(file)
        .slice(at, Math.min(size, at + step + needle.length - 1))
        .arrayBuffer(),
    );
    for (let found = part.indexOf(needle); found !== -1; found = part.indexOf(needle, found + 1))
      offsets.push(at + found);
  }
  return offsets;
}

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

  test.skipIf(!!without("C compiler")).each([
    ["src/main.cjs", []],
    ["src/main.cjs", ["--aot-allow-code-from-disk"]],
    ["src/bin/main.cjs", []],
    ["packages/program/src/main.cjs", []],
  ])(
    "an addon that another package finds lies above the folder of %s %j",
    async (entryPoint, flags) => {
      using dir = tempDir("aot-addon-above-entry-point", {
        ...loaders,
        [`app/${entryPoint}`]: `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `module.exports = require("finds-by-list")("numbers.node", __filename);\n`,
      });
      const folder = join(String(dir), "app/node_modules/numbers/build/Release");
      mkdirSync(folder, { recursive: true });
      await compileC(String(dir), join(folder, "numbers.node"), addonSource);
      const { plain, compiled } = await bothWays(String(dir), `./${entryPoint}`, ...flags);
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
    },
    120_000,
  );

  test.skipIf(!!without("C compiler")).each([
    ["in the folder of the build", "app/program", "app/program"],
    ["in another folder", "outside/program", "outside/program"],
    ["that was moved", "app/program", "moved/program"],
  ])(
    "an addon that is compiled in is loaded from the executable %s",
    async (_, outfile, program) => {
      using dir = tempDir("aot-addon-of-executable", {
        ...loaders,
        "app/main.mjs": `import { createRequire } from "node:module";
import numbers from "numbers";
console.log(numbers.add(40, 2), createRequire(import.meta.url)("./beside.node").add(1, 2));
`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `module.exports = require("finds-by-list")("numbers.node", __filename);\n`,
      });
      const at = (path: string) => join(String(dir), path);
      const addons = ["node_modules/numbers/build/Release/numbers.node", "beside.node"];
      for (const addon of addons) {
        mkdirSync(dirname(at(`app/${addon}`)), { recursive: true });
        await compileC(String(dir), at(`app/${addon}`), addonSource);
      }
      for (const folder of ["outside", "moved", "elsewhere"]) mkdirSync(at(folder));
      const flags = ["--compile", "--aot", "--aot-allow-code-from-disk", "--outfile", at(outfile)];
      const built = await run(at("app"), [bunExe(), "build", "./main.mjs", ...flags]);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      if (outfile !== program) renameSync(at(outfile), at(program));
      for (const folder of ["app", "outside", "moved", "elsewhere"]) {
        for (const addon of addons) {
          mkdirSync(dirname(at(`${folder}/${addon}`)), { recursive: true });
          writeFileSync(at(`${folder}/${addon}`), "not machine code");
        }
      }
      for (const folder of ["app", "elsewhere"]) {
        const ran = await run(at(folder), [at(program)]);
        expect({ folder, ...ran }).toEqual({ folder, stdout: "42 3\n", stderr: "", exitCode: 0 });
      }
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

  test.skipIf(!!without("C compiler") || !(isLinux || isMacOS))(
    "a library beside an addon and a copy of it are stored once, and a later run reads neither",
    async () => {
      // macOS counts all of the process: half of the table leaves 32 MB for what the load of an addon adds by itself.
      const tableSize = (isMacOS ? 64 : 16) << 20;
      const [name, copy] = isMacOS
        ? ["libnumber.1.dylib", "libnumber.1.0.0.dylib"]
        : ["libnumber.so.1", "libnumber.so.1.0.0"];
      using dir = tempDir("aot-library-and-copy", {
        "library.c": `const char table_of_library[${tableSize}] = "the table of libnumber";\nint number_of_library(void) { return 2; }\n`,
        "app/main.cjs": `console.log(JSON.stringify(require("numbers")));\n`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `const fs = require("node:fs"), path = require("node:path");
${mapped}
const before = mapped();
const { add } = require("../build/numbers.node");
const grew = mapped() - before;
const sizes = ${JSON.stringify([name, copy])}.map(name => fs.statSync(path.join(__dirname, "../build", name)).size);
module.exports = { sum: add(40, 2), sizes, grew };
`,
      });
      const [app, outfile, tmp] = ["app", "built.exe", "tmp"].map(name => join(String(dir), name));
      const folder = join(app, "node_modules/numbers/build");
      mkdirSync(folder);
      mkdirSync(tmp);
      const library = join(folder, name);
      const named = isMacOS ? ["-install_name", `@rpath/${name}`] : [`-Wl,-soname,${name}`];
      await compileC(String(dir), library, ...named, "library.c");
      // A package may hold one library under two names, each a file of its own.
      cpSync(library, join(folder, copy));
      const librarySize = statSync(library).size;
      const link = isMacOS
        ? [library, "-Wl,-rpath,@loader_path"]
        : ["-Wl,--no-as-needed", library, "-Wl,-rpath,$ORIGIN"];
      await compileC(String(dir), join(folder, "numbers.node"), addonSource, ...link);
      const built = await run(app, [bunExe(), "build", "--compile", "--aot", "./main.cjs", "--outfile", outfile]);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      renameSync(app, join(String(dir), "moved-away"));

      const stored = await offsetsIn(outfile, "the table of libnumber");
      const env = { ...bunEnv, BUN_TMPDIR: tmp, EMBEDDED_AT: String(stored[0]), BUN_JSC_crashIfInterpreterIsUsed: "1" };
      // The first run writes the addon and the libraries to `tmp`. A later one finds them there.
      const [first, later] = [await run(String(dir), [outfile], env), await run(String(dir), [outfile], env)].map(
        printed,
      );
      const whole = { sum: 42, sizes: [librarySize, librarySize], stderr: "", exitCode: 0 };
      expect({ ...first, grew: 0 }).toEqual({ ...whole, grew: 0 });
      expect({ ...later, grew: growth(later.grew, tableSize), stored: stored.length }).toEqual({
        ...whole,
        grew: "little",
        stored: 1,
      });
      const written = (readdirSync(tmp, { recursive: true }) as string[])
        .filter(name => basename(name).startsWith("libnumber"))
        .map(name => [basename(name), statSync(join(tmp, name)).size]);
      expect(written.sort()).toEqual(
        [
          [name, librarySize],
          [copy, librarySize],
        ].sort(),
      );
    },
    120_000,
  );

  test.skipIf(!!without("C compiler") || !isLinux)(
    "an addon and a library for bun:ffi in an executable that isn't compiled ahead of time are not read by a later run",
    async () => {
      const tableSize = 16 << 20;
      const table = (of: string) => `const char table_of_${of}[${tableSize}] = "the table of the ${of}";\n`;
      using dir = tempDir("addon-and-library-not-read", {
        "table.c": table("addon"),
        "library.c": table("library") + "int number_of_library(void) { return 2; }\n",
        "main.ts": `import fs from "node:fs";
import { dlopen } from "bun:ffi";
import library from "./library.so" with { type: "file" };
${mapped}
const grew = [];
let before = mapped();
const { add } = require("./addon.node");
grew.push(mapped() - before);
before = mapped();
const { symbols } = dlopen(library, { number_of_library: { args: [], returns: "i32" } });
grew.push(mapped() - before);
console.log(JSON.stringify({ sum: add(40, symbols.number_of_library()), grew }));
`,
      });
      const [outfile, tmp] = ["built", "tmp"].map(name => join(String(dir), name));
      mkdirSync(tmp);
      await compileC(String(dir), "addon.node", addonSource, "table.c");
      await compileC(String(dir), "library.so", "library.c");
      const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      // Both are in the one part of the executable that holds what it embeds.
      const stored = await offsetsIn(outfile, "the table of the addon");
      const env = { ...bunEnv, BUN_TMPDIR: tmp, EMBEDDED_AT: String(stored[0]) };
      const [first, later] = [await run(String(dir), [outfile], env), await run(String(dir), [outfile], env)].map(
        printed,
      );
      const whole = { sum: 42, stderr: "", exitCode: 0 };
      expect({ ...first, grew: 0 }).toEqual({ ...whole, grew: 0 });
      const grew = [later.grew?.[0], later.grew?.[1]].map(it => growth(it, tableSize));
      expect({ ...later, grew }).toEqual({ ...whole, grew: ["little", "little"] });
      const sizes = ["addon.node", "library.so"].map(name => statSync(join(String(dir), name)).size);
      expect(
        readdirSync(tmp)
          .map(name => statSync(join(tmp, name)).size)
          .sort(),
      ).toEqual(sizes.sort());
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

  test.skipIf(!isLinux)(
    "a program under two names in an executable that isn't compiled ahead of time is stored once, and a later run does not read it",
    async () => {
      const paddingSize = 16 << 20;
      const tool = "#!/bin/sh\necho tool $1\nexit 0\n# the padding of the tool\n" + Buffer.alloc(paddingSize, "#");
      using dir = tempDir("program-stored-once", {
        "main.ts": `import fs from "node:fs";
import tool from "./tool.sh" with { type: "file" };
import copy from "./copy.sh" with { type: "file" };
${mapped}
const before = mapped();
const said = [tool, copy].map(it => Bun.spawnSync([it, "1"]).stdout.toString().trim());
console.log(JSON.stringify({ said, grew: mapped() - before }));
`,
        "tool.sh": tool,
        "copy.sh": tool,
      });
      const [outfile, tmp] = ["built", "tmp"].map(name => join(String(dir), name));
      mkdirSync(tmp);
      const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      const stored = await offsetsIn(outfile, "# the padding of the tool");
      const env = { ...bunEnv, BUN_TMPDIR: tmp, EMBEDDED_AT: String(stored[0]) };
      const [first, later] = [await run(String(dir), [outfile], env), await run(String(dir), [outfile], env)].map(
        printed,
      );
      const whole = { said: ["tool 1", "tool 1"], stderr: "", exitCode: 0 };
      expect({ ...first, grew: 0 }).toEqual({ ...whole, grew: 0 });
      expect({ ...later, grew: growth(later.grew, paddingSize), stored: stored.length }).toEqual({
        ...whole,
        grew: "little",
        stored: 1,
      });
      // One file for both names, as before: it is named by the hash of what it holds.
      expect(readdirSync(tmp).map(name => statSync(join(tmp, name)).size)).toEqual([tool.length]);
    },
    120_000,
  );

  test.each([["ahead of time", "--aot"], ["as a bundle"]])(
    "the code of an executable that is compiled %s is no program, and a script that it embeds is one",
    async (_, ...flags) => {
      using dir = tempDir("own-code-is-no-program", {
        "main.mjs": `import { spawn } from "node:child_process";
import script from "./script.js" with { type: "file" };
spawn(process.argv[1]).on("error", error => {
  console.log(error.code);
  spawn(script).stdout.on("data", text => console.log(String(text).trim()));
});
`,
        "script.js": "#!/bin/sh\necho script\n",
      });
      const [outfile, folder] = ["built", "tmp"].map(name => join(String(dir), name));
      mkdirSync(folder);
      const build = [bunExe(), "build", "--compile", ...flags, "./main.mjs", "--outfile", outfile];
      const built = await run(String(dir), build);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      const ran = await run(String(dir), [outfile], { ...bunEnv, BUN_TMPDIR: folder });
      expect(ran).toEqual({ stdout: "ENOENT\nscript\n", stderr: "", exitCode: 0 });
      // The script alone was written.
      expect(readdirSync(folder)).toHaveLength(1);
    },
    120_000,
  );

  test("the error of a program that can't be written names the folder for temporary files", async () => {
    using dir = tempDir("program-without-tmp", {
      "main.ts": `import tool from "./tool.sh" with { type: "file" };
try {
  Bun.spawnSync([tool]);
} catch (error) {
  console.log(error.code, error.dest, error.path === tool);
  console.log(error.message.split(". ").at(-1));
}
const { execFile, spawn } = require("node:child_process");
execFile(tool, error => {
  console.log(error.code, error.dest);
  spawn(tool).on("error", error => console.log(error.code, error.dest));
});
`,
      "tool.sh": "#!/bin/sh\n",
    });
    const outfile = join(String(dir), "built");
    const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    for (const [name, code] of [
      ["none", "ENOENT"],
      ["main.ts", "ENOTDIR"],
    ]) {
      const folder = join(String(dir), name);
      const ran = await run(String(dir), [outfile], { ...bunEnv, BUN_TMPDIR: folder });
      const said = `${code} ${folder}`;
      const advice = "Set BUN_TMPDIR or TMPDIR to another folder";
      expect(ran).toEqual({ stdout: `${said} true\n${advice}\n${said}\n${said}\n`, stderr: "", exitCode: 0 });
    }
  }, 120_000);

  test.each([["ahead of time", "--aot"], ["as a bundle"]])(
    "a process writes a program once where its usual name is taken, compiled %s",
    async (_, ...flags) => {
      using dir = tempDir("program-whose-name-is-taken", {
        "main.ts": `import { isMainThread, parentPort, Worker } from "node:worker_threads";
import tool from "./tool.sh" with { type: "file" };
const starts = (count: number) =>
  Array.from({ length: count }, () => Bun.spawnSync([tool]).stdout.toString().trim()).join(" ");
if (isMainThread) {
  console.log(starts(10));
  const workers = Array.from({ length: 2 }, () => new Worker(new URL(import.meta.url)));
  const said = workers.map(worker => new Promise(resolve => worker.once("message", resolve)));
  console.log((await Promise.all(said)).join(" "));
} else {
  parentPort!.postMessage(starts(2));
}
`,
        "tool.sh": "#!/bin/sh\necho tool\n",
      });
      const outfile = join(String(dir), "built");
      const build = [bunExe(), "build", "--compile", ...flags, "./main.ts", "--outfile", outfile];
      const built = await run(String(dir), build);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      const start = (folder: string) => run(String(dir), [outfile], { ...bunEnv, BUN_TMPDIR: folder });
      const said = { stdout: Array(10).fill("tool").join(" ") + "\ntool tool tool tool\n", stderr: "", exitCode: 0 };
      const [free, taken] = ["free", "taken"].map(name => join(String(dir), name));
      mkdirSync(free);
      expect(await start(free)).toEqual(said);
      const names = readdirSync(free);
      expect(names).toHaveLength(1);
      // No file takes the place of a folder.
      mkdirSync(join(taken, names[0]), { recursive: true });
      expect(await start(taken)).toEqual(said);
      expect(readdirSync(taken)).toHaveLength(2);
    },
    120_000,
  );

  // Their clock stands still: names made of the time are the same in all of them.
  test.skipIf(!!without("C compiler") || !isLinux || isASAN)(
    "a program that many processes write at once",
    async () => {
      using dir = tempDir("program-written-at-once", {
        "clock.c": `#include <time.h>
#include <sys/syscall.h>
#include <unistd.h>
int clock_gettime(clockid_t clock, struct timespec *now) {
  if (clock != CLOCK_REALTIME) return syscall(SYS_clock_gettime, clock, now);
  now->tv_sec = 1797000000;
  now->tv_nsec = 0;
  return 0;
}
`,
        "main.ts": `import tool from "./tool.sh" with { type: "file" };
console.log(Bun.spawnSync([tool, "1"]).stdout.toString().trim());
`,
        // So long that the others come while it is being written.
        "tool.sh": "#!/bin/sh\necho tool $1\nexit\n" + Buffer.alloc(8 << 20, "#").toString(),
      });
      const outfile = join(String(dir), "built");
      const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
      expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
        stderr: "",
        exitCode: 0,
      });
      const clock = join(String(dir), "clock.so");
      await compileC(String(dir), clock, "clock.c");
      for (let round = 0; round < 5; round++) {
        const folder = join(String(dir), `tmp-${round}`);
        mkdirSync(folder);
        const env = { ...bunEnv, BUN_TMPDIR: folder, LD_PRELOAD: clock };
        const ran = await Promise.all(Array.from({ length: 8 }, () => run(String(dir), [outfile], env)));
        expect(ran).toEqual(Array(8).fill({ stdout: "tool 1\n", stderr: "", exitCode: 0 }));
        expect(readdirSync(folder)).toHaveLength(1);
      }
    },
    120_000,
  );

  // A child that another thread starts has a copy of the file that is being written until its exec is over.
  test("programs that are written while other Workers start processes", async () => {
    const names = Array.from({ length: 64 }, (_, i) => `tool${i}`);
    using dir = tempDir("programs-beside-workers", {
      ...Object.fromEntries(names.map(name => [`${name}.sh`, `#!/bin/sh\necho ${name}\n`])),
      "main.ts": `import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
${names.map(name => `import ${name} from "./${name}.sh" with { type: "file" };`).join("\n")}
const start = (...cmd: string[]) => Bun.spawnSync(cmd).stdout.toString().trim();
if (isMainThread) {
  const stop = new Int32Array(new SharedArrayBuffer(4));
  const workers = Array.from({ length: 4 }, () => new Worker(new URL(import.meta.url), { workerData: stop }));
  await Promise.all(workers.map(worker => new Promise(resolve => worker.once("message", resolve))));
  const said = [${names.join(", ")}].map(tool => {
    try {
      return start(tool);
    } catch (error) {
      return error.code;
    }
  });
  Atomics.store(stop, 0, 1);
  await Promise.all(workers.map(worker => new Promise(resolve => worker.once("exit", resolve))));
  console.log(said.join(" "));
} else {
  start("true");
  parentPort!.postMessage("ready");
  while (Atomics.load(workerData, 0) === 0) start("true");
}
`,
    });
    const outfile = join(String(dir), "built");
    const built = await run(String(dir), [bunExe(), "build", "--compile", "./main.ts", "--outfile", outfile]);
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    const folder = join(String(dir), "tmp");
    mkdirSync(folder);
    const ran = await run(String(dir), [outfile], { ...bunEnv, BUN_TMPDIR: folder });
    expect(ran).toEqual({ stdout: names.join(" ") + "\n", stderr: "", exitCode: 0 });
  }, 120_000);
});
