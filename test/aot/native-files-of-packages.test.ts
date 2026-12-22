import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, isLinux, isMusl, isWindows, tempDir } from "harness";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { cCompiler, without } from "./harness/capabilities";
import { bothWays, run, warnings } from "./harness/embedded-files";
import { describe, test } from "./supported";

const addonSource = join(import.meta.dir, "addons-named-by-the-platform", "addon.c");

/** On Windows an addon has no library to link to: it asks the program for each function that it calls. */
function writeHeaderForWindows(folder: string) {
  const called = new Set(readFileSync(addonSource, "utf8").match(/\bnapi_\w+(?=\()/g));
  const header = join(folder, "functions-of-the-host.h");
  writeFileSync(
    header,
    `#include <node_api.h>
void* GetModuleHandleW(const void*);
void* GetProcAddress(void*, const char*);
#define HOST(function) ((__typeof__(&function))GetProcAddress(GetModuleHandleW(NULL), #function))
` + [...called].map(name => `#define ${name} HOST(${name})\n`).join(""),
  );
  return header;
}

async function compileC(folder: string, output: string, ...args: string[]) {
  const platform = isWindows
    ? ["-include", writeHeaderForWindows(folder)]
    : ["-fPIC", ...(process.platform === "darwin" ? ["-undefined", "dynamic_lookup"] : [])];
  const headers = "-I" + resolve(import.meta.dir, "../../src/runtime/napi");
  const { stderr, exitCode } = await run(folder, [cCompiler!, "-shared", ...platform, headers, ...args, "-o", output]);
  expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
}

/** Compiles `source` to a library that says its name as `@rpath` or as a soname, and returns what an addon is linked with to find it in `searched`. */
async function compileLibrary(folder: string, output: string, searched: string, source: string, ...args: string[]) {
  const isMac = process.platform === "darwin";
  const name = basename(output);
  await compileC(folder, output, isMac ? `-Wl,-install_name,@rpath/${name}` : `-Wl,-soname,${name}`, source, ...args);
  const path = searched.replace("ORIGIN", isMac ? "@loader_path" : "$ORIGIN");
  return [...(isMac ? [] : ["-Wl,--no-as-needed"]), output, `-Wl,-rpath,${path}`];
}

// musl finds a library in an executable only by a path that starts at the addon and has no link on it.
const notFoundByMusl =
  "which musl can't find in an executable, so loading the addon can fail. Ship it beside the executable and set LD_LIBRARY_PATH to its folder";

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

test.skipIf(!!without("C compiler")).each([
  ["in the folder of the build", "app", "app/program.exe", "app/program.exe"],
  ["in another folder", "app", "outside/program.exe", "outside/program.exe"],
  ["far from the folder of the build", "far/from/here/app", "outside/program.exe", "outside/program.exe"],
  ["that was moved", "app", "app/program.exe", "moved/program.exe"],
])(
  "an addon that is compiled in is loaded from the executable %s",
  async (_, project, outfile, program) => {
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
    if (project !== "app") {
      mkdirSync(dirname(at(project)), { recursive: true });
      renameSync(at("app"), at(project));
    }
    const flags = ["--compile", "--aot", "--aot-allow-code-from-disk", "--outfile", at(outfile)];
    const built = await run(at(project), [bunExe(), "build", "./main.mjs", ...flags]);
    expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({
      stderr: "",
      exitCode: 0,
    });
    if (outfile !== program) renameSync(at(outfile), at(program));
    for (const folder of [project, "outside", "moved", "elsewhere"]) {
      for (const addon of addons) {
        mkdirSync(dirname(at(`${folder}/${addon}`)), { recursive: true });
        writeFileSync(at(`${folder}/${addon}`), "not machine code");
      }
    }
    for (const folder of [project, "elsewhere"]) {
      const ran = await run(at(folder), [at(program)]);
      expect({ folder, ...ran }).toEqual({ folder, stdout: "42 3\n", stderr: "", exitCode: 0 });
    }
  },
  120_000,
);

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

  // Compilers for musl name it in two ways.
  test.skipIf(!!without("C compiler") || !isLinux).each(isMusl ? ["libc.so.6"] : ["libc.so", "libc.musl-x86_64.so.1"])(
    "an addon that needs %s, the C library of another system, isn't embedded",
    async nameOfOther => {
      using dir = tempDir("aot-addon-for-other-libc", {
        ...loaders,
        "libc.c": "int number_of_library(void) { return 2; }\n",
        "app/main.cjs": `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `module.exports = require("finds-in-folder")(require("node:path").join(__dirname, ".."));\n`,
      });
      const folder = `node_modules/numbers/prebuilds/${process.platform}-${process.arch}`;
      const [own, other] = ["a-own", "b-other"].map(it => `${folder}/${it}.node`);
      mkdirSync(join(String(dir), "app", folder), { recursive: true });
      const library = join(String(dir), nameOfOther);
      await compileC(String(dir), library, `-Wl,-soname,${nameOfOther}`, "libc.c");
      await compileC(String(dir), join(String(dir), "app", own), addonSource);
      await compileC(String(dir), join(String(dir), "app", other), addonSource, "-Wl,--no-as-needed", library);
      const { plain, compiled } = await bothWays(String(dir), "./main.cjs", "--metafile=../meta.json");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
      const { inputs } = JSON.parse(readFileSync(join(String(dir), "meta.json"), "utf8"));
      expect(Object.keys(inputs).filter(it => it.endsWith(".node"))).toEqual([own]);
    },
    120_000,
  );

  const platform = `${process.platform}-${process.arch}`;
  const suffix = process.platform === "darwin" ? ".1.dylib" : ".so.1";
  // Each package of a platform is an optional dependency of the one that the program imports.
  const packagesOfPlatform = {
    "library.c": "int number_of_library(void) { return 2; }\n",
    "inner.c": "int number_of_inner_library(void) { return 3; }\n",
    "app/node_modules/numbers/package.json": JSON.stringify({
      name: "numbers",
      main: "lib/index.js",
      optionalDependencies: { [`@numbers/addon-${platform}`]: "1.0.0", "@numbers/addon-of-another-machine": "1.0.0" },
    }),
    "app/node_modules/numbers/lib/index.js": `const platform = require("./platform");
for (const name of [\`../build/numbers-\${platform()}.node\`, \`@numbers/addon-\${platform()}/numbers.node\`]) {
  try {
    module.exports = require(name);
    break;
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
  }
}
`,
    "app/node_modules/numbers/lib/platform.js": `module.exports = () => [process.platform, process.arch].join(process.env.SEPARATOR_OF_PLATFORM || "-");\n`,
    [`app/node_modules/@numbers/addon-${platform}/package.json`]: JSON.stringify({
      name: `@numbers/addon-${platform}`,
      exports: { "./numbers.node": "./lib/numbers.node" },
      optionalDependencies: { [`@numbers/library-${platform}`]: "1.0.0" },
    }),
    [`app/node_modules/@numbers/library-${platform}/package.json`]: `{ "name": "@numbers/library-${platform}" }`,
  };

  test.skipIf(!!without("C compiler") || !isLinux)(
    "a package for another C library isn't embedded where the program works out its name",
    async () => {
      const nameOfOther = isMusl ? "libc.so.6" : "libc.musl-x86_64.so.1";
      using dir = tempDir("aot-package-for-other-libc", {
        ...packagesOfPlatform,
        "app/main.cjs": `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/@numbers/addon-for-other-libc/package.json": JSON.stringify({
          name: "@numbers/addon-for-other-libc",
          exports: { "./numbers.node": "./lib/numbers.node" },
        }),
      });
      const [own, other] = [platform, "for-other-libc"].map(it => `node_modules/@numbers/addon-${it}/lib/numbers.node`);
      for (const it of [own, other]) mkdirSync(dirname(join(String(dir), "app", it)), { recursive: true });
      const library = join(String(dir), nameOfOther);
      await compileC(String(dir), library, `-Wl,-soname,${nameOfOther}`, "library.c");
      await compileC(String(dir), join(String(dir), "app", own), addonSource);
      await compileC(String(dir), join(String(dir), "app", other), addonSource, "-Wl,--no-as-needed", library);
      const { plain, compiled } = await bothWays(String(dir), "./main.cjs", "--metafile=../meta.json");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
      const { inputs } = JSON.parse(readFileSync(join(String(dir), "meta.json"), "utf8"));
      expect(Object.keys(inputs).filter(it => it.endsWith(".node"))).toEqual([own]);
    },
    120_000,
  );

  test.skipIf(!!without("C compiler") || !isLinux)(
    "the library of an addon for another C library isn't embedded",
    async () => {
      const nameOfOther = isMusl ? "libc.so.6" : "libc.musl-x86_64.so.1";
      const packages = Object.fromEntries(
        ["own", "other"].flatMap(it => [
          [`app/node_modules/@numbers/${it}/package.json`, `{ "name": "@numbers/${it}", "main": "index.js" }`],
          [
            `app/node_modules/@numbers/${it}/index.js`,
            `try { require.resolve("@numbers/library-${it}/binary"); } catch {}
module.exports = require("./lib/numbers.node");
`,
          ],
          [
            `app/node_modules/@numbers/library-${it}/package.json`,
            `{ "name": "@numbers/library-${it}", "exports": { "./binary": "./lib/libnumber.so.1" } }`,
          ],
        ]),
      );
      using dir = tempDir("aot-library-for-other-libc", {
        ...packages,
        "library.c": "int number_of_library(void) { return 2; }\n",
        "app/main.cjs": `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/numbers/package.json": manifest("numbers"),
        "app/node_modules/numbers/lib/index.js": `switch (process.env.LIBC_OF_NUMBERS) {
  case "other":
    module.exports = require("@numbers/other");
    break;
  default:
    module.exports = require("@numbers/own");
}
`,
      });
      const packageOf = (name: string) => join(String(dir), "app/node_modules/@numbers", name, "lib");
      const libc = join(String(dir), nameOfOther);
      await compileC(String(dir), libc, `-Wl,-soname,${nameOfOther}`, "library.c");
      for (const it of ["own", "other"]) {
        mkdirSync(packageOf(it));
        mkdirSync(packageOf(`library-${it}`));
        const needed = it === "other" ? ["-Wl,--no-as-needed", libc] : [];
        const library = join(packageOf(`library-${it}`), "libnumber.so.1");
        await compileC(String(dir), library, "-Wl,-soname,libnumber.so.1", "library.c", ...needed);
        const link = ["-Wl,--no-as-needed", library, `-Wl,-rpath,$ORIGIN/../../library-${it}/lib`];
        await compileC(String(dir), join(packageOf(it), "numbers.node"), addonSource, ...link, ...needed);
      }
      const { plain, built, compiled } = await bothWays(String(dir), "./main.cjs", "--metafile=../meta.json");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
      expect(warnings(built)).toEqual([]);
      const { inputs } = JSON.parse(readFileSync(join(String(dir), "meta.json"), "utf8"));
      expect(Object.keys(inputs).filter(it => it.endsWith(".so.1"))).toEqual([
        "node_modules/@numbers/library-own/lib/libnumber.so.1",
      ]);
    },
    120_000,
  );

  test.skipIf(!!without("C compiler")).each([
    ["by a name that it works out", `import numbers from "numbers";`],
    [
      "by its name",
      `import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nconst numbers = require("@numbers/addon-${platform}/numbers.node");`,
    ],
  ])(
    "an addon of another package that is loaded %s, with its libraries in a third one",
    async (_, load) => {
      using dir = tempDir("aot-library-in-another-package", {
        ...packagesOfPlatform,
        "app/main.mjs": `${load}\nconsole.log(numbers.add(40, 2));\n`,
      });
      const scope = join(String(dir), "app/node_modules/@numbers");
      const [addon, library, inner] = [
        `addon-${platform}/lib/numbers.node`,
        `library-${platform}/lib/libnumber${suffix}`,
        `library-${platform}/deep/libinner${suffix}`,
      ];
      for (const file of [addon, library, inner]) mkdirSync(dirname(join(scope, file)), { recursive: true });
      const withInner = await compileLibrary(String(dir), join(scope, inner), "ORIGIN/../deep", "inner.c");
      const withLibrary = await compileLibrary(
        String(dir),
        join(scope, library),
        `ORIGIN/../../library-${platform}/lib`,
        "library.c",
        ...withInner,
      );
      const allow = process.platform === "darwin" ? [] : ["-Wl,--allow-shlib-undefined"];
      await compileC(String(dir), join(scope, addon), addonSource, ...allow, ...withLibrary);
      const { plain, built, compiled } = await bothWays(String(dir), "./main.mjs", "--metafile=../meta.json");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      expect(compiled).toEqual(plain);
      expect(built.stderr).not.toContain("TS100170");
      const { inputs } = JSON.parse(readFileSync(join(String(dir), "meta.json"), "utf8"));
      for (const file of [addon, library, inner]) {
        expect(Object.keys(inputs)).toContain(`node_modules/@numbers/${file}`);
      }
    },
    120_000,
  );

  // It can be large, and the program may never load it: Next.js keeps its compiler in such a package.
  test.skipIf(!!without("C compiler"))(
    "an addon in an optional dependency whose name the build can't see needs --asset",
    async () => {
      using dir = tempDir("aot-addon-of-optional-dependency", {
        ...packagesOfPlatform,
        "app/main.mjs": `import numbers from "numbers";\nconsole.log(numbers.add ? numbers.add(40, 2) : "no addon");\n`,
        "app/node_modules/numbers/lib/index.js": `const { optionalDependencies } = require("../package.json");
for (const name of Object.keys(optionalDependencies)) {
  try {
    module.exports = require(name + "/numbers.node");
    break;
  } catch {}
}
`,
      });
      const [app, outfile] = ["app", "built.exe"].map(it => join(String(dir), it));
      const folder = `node_modules/@numbers/addon-${platform}`;
      const addon = `${folder}/lib/numbers.node`;
      mkdirSync(join(app, folder, "lib"));
      await compileC(String(dir), join(app, addon), addonSource);
      expect(await run(app, [bunExe(), "./main.mjs"])).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      const build = async (...flags: string[]) => {
        const command = [bunExe(), "build", "--compile", "--aot", "./main.mjs", "--metafile=../meta.json", ...flags];
        const { stderr, exitCode } = await run(app, [...command, "--outfile", outfile]);
        expect({ stderr: exitCode ? stderr : "", exitCode }).toEqual({ stderr: "", exitCode: 0 });
        return Object.keys(JSON.parse(readFileSync(join(String(dir), "meta.json"), "utf8")).inputs);
      };
      expect(await build()).not.toContain(addon);
      expect(await build("--asset", folder)).toContain(addon);
      renameSync(app, join(String(dir), "moved-away"));
      expect(await run(String(dir), [outfile])).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
    },
    120_000,
  );

  // The executable has the library at the path where the links lead. The addon's search path names the link.
  test.skipIf(!!without("C compiler"))(
    "a library of another package that is reached through links",
    async () => {
      using dir = tempDir("aot-library-behind-links", {
        "library.c": "int number_of_library(void) { return 2; }\n",
        "app/main.cjs": `console.log(require("numbers").add(40, 2));\n`,
        "app/node_modules/.store/numbers/node_modules/numbers/package.json": `{ "name": "numbers", "main": "lib/numbers.node" }`,
        "app/node_modules/.store/library/node_modules/library/package.json": `{ "name": "library" }`,
      });
      const store = join(String(dir), "app/node_modules/.store");
      const addon = join(store, "numbers/node_modules/numbers/lib/numbers.node");
      const library = join(store, `library/node_modules/library/lib/libnumber${suffix}`);
      for (const file of [addon, library]) mkdirSync(dirname(file), { recursive: true });
      const link = await compileLibrary(String(dir), library, "ORIGIN/../../library/lib", "library.c");
      await compileC(String(dir), addon, addonSource, ...link);
      symlinkSync("../../library/node_modules/library", join(store, "numbers/node_modules/library"), "dir");
      symlinkSync(".store/numbers/node_modules/numbers", join(String(dir), "app/node_modules/numbers"), "dir");
      const { plain, built, compiled } = await bothWays(String(dir), "./main.cjs");
      expect(plain).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
      if (isMusl) {
        expect(built.stderr).toContain(notFoundByMusl);
        const shipped = dirname(library.replace(join(String(dir), "app"), join(String(dir), "moved-away")));
        const env = { ...bunEnv, LD_LIBRARY_PATH: shipped };
        expect(await run(String(dir), ["./built.exe"], env)).toEqual(plain);
        return;
      }
      expect(compiled).toEqual(plain);
      expect(built.stderr).not.toContain("TS100170");
    },
    120_000,
  );

  test.skipIf(!!without("C compiler")).each([
    ["outside the project", "outside", "app/node_modules/numbers/lib/numbers.node", `require("numbers")`],
    ["of the project", "app/native", "app/lib/numbers.node", `require("./lib/numbers.node")`],
  ])(
    "a library %s that an addon needs is named, and --asset embeds it",
    async (_, folder, addon, load) => {
      using dir = tempDir("aot-library-of-no-package", {
        "library.c": "int number_of_library(void) { return 2; }\n",
        "app/main.cjs": `console.log(${load}.add(40, 2));\n`,
        "app/node_modules/numbers/package.json": `{ "name": "numbers", "main": "lib/numbers.node" }`,
      });
      const library = join(String(dir), folder, `libnumber${suffix}`);
      for (const file of [library, join(String(dir), addon)]) mkdirSync(dirname(file), { recursive: true });
      const searched = folder === "outside" ? dirname(library) : "ORIGIN/../native";
      const link = await compileLibrary(String(dir), library, searched, "library.c");
      await compileC(String(dir), join(String(dir), addon), addonSource, ...link);
      const [app, outfile] = ["app", "built.exe"].map(it => join(String(dir), it));
      const build = (...flags: string[]) =>
        run(app, [bunExe(), "build", "--compile", "--aot", "./main.cjs", ...flags, "--outfile", outfile]);
      const named = `${folder === "outside" ? "../outside" : "native"}/libnumber${suffix}`;
      const isLost = isMusl && folder === "outside";
      const warning = `TS100170: The addon "${addon.slice("app/".length)}" needs the library "${named}", `;
      const bare = await build();
      expect(bare.stderr).toContain(warning + (isLost ? notFoundByMusl : "which isn't in the executable"));
      expect(bare.exitCode).toBe(0);
      const built = await build("--asset", named);
      expect({ names: built.stderr.includes("TS100170"), exitCode: built.exitCode }).toEqual({
        names: isLost,
        exitCode: 0,
      });
      for (const moved of ["app", "outside"]) {
        if (moved === "app" || folder === moved) renameSync(join(String(dir), moved), join(String(dir), `no-${moved}`));
      }
      const env = isLost ? { ...bunEnv, LD_LIBRARY_PATH: join(String(dir), "no-outside") } : bunEnv;
      expect(await run(String(dir), [outfile], env)).toEqual({ stdout: "42\n", stderr: "", exitCode: 0 });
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
