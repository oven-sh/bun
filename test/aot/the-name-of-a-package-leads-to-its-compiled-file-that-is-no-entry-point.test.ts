// An executable finds a package by its name through what the build wrote down, and the build wrote a name down only as the place of an entry point in its list, only for a package
// that holds an entry point, and only with more than one entry point. So `Bun.resolveSync("pkg", import.meta.dir)` threw "Cannot find package 'pkg'" as soon as a file of the package
// that is not its main file was an entry point too, which is what the error of a computed `require()` advises: the name was written down, and it led nowhere. With one entry point
// nothing was written down and the run guessed `<package>/index`, so a package whose main file has another name was not found either.
// The build writes down the compiled file that each name leads to, entry point or not, in every executable: the name of a package, the names that its "exports" give its compiled
// files, and a folder whose package.json names its main file.
import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { bytesAndStoredStrings } from "./harness/executable-bytes";
import { buildFlags } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

async function build(cwd: string, program: string, entryPoints: string[], flags: string[] = []) {
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", ...flags, ...entryPoints, "--outfile", program],
    cwd,
  );
  expect({ stderr: built.exitCode ? built.stderr : "", exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
}

const executable = (folder: string) => join(folder, isWindows ? "program.exe" : "program");

// Every case builds in folders of its own, so the cases run beside one another.

const reported = {
  "node_modules/pkg/package.json": `{ "name": "pkg", "version": "1.0.0", "type": "module", "exports": { ".": "./index.mjs" } }\n`,
  "node_modules/pkg/index.mjs": `export { default as Route } from "./src/route.mjs";\n`,
  "node_modules/pkg/src/route.mjs": `export default class Route {}\n`,
  "app/main.ts": `import path from "node:path";
import { Route } from "pkg";
const resolved = Bun.resolveSync("pkg", import.meta.dir);
console.log("resolved:", path.relative(import.meta.dir, resolved).replaceAll("\\\\", "/"));
// The path is spelled as the host spells the paths of the executable.
console.log("as joined:", resolved === path.join(import.meta.dir, "..", "node_modules", "pkg", "index.mjs"));
const mod = require(path.join(path.dirname(resolved), "src/route.mjs"));
console.log("loaded, same class:", mod.default === Route);
`,
};

test.concurrent(
  "a file of a package that is passed as another entry point leaves the name of the package found",
  async () => {
    using dir = tempDir("aot-name-of-a-package-reported", reported);
    using elsewhere = tempDir("aot-name-of-a-package-reported-runs", {});
    const program = executable(String(elsewhere));
    await build(String(dir), program, ["app/main.ts", "node_modules/pkg/src/route.mjs"]);
    const found = {
      stdout: "resolved: ../node_modules/pkg/index.mjs\nas joined: true\nloaded, same class: true\n",
      stderr: "",
      exitCode: 0,
    };
    expect(await run([program], String(elsewhere))).toEqual(found);
    // Where the package lies on disk below the working directory, the answer is still the compiled file.
    expect(await run([program], String(dir))).toEqual(found);
  },
);

const packages = {
  "node_modules/mainpkg/package.json": `{ "name": "mainpkg", "type": "module", "main": "./entry.mjs" }\n`,
  "node_modules/mainpkg/entry.mjs": `export const which = "mainpkg";\n`,
  "node_modules/noexp/package.json": `{ "name": "noexp", "main": "./lib/main.cjs" }\n`,
  "node_modules/noexp/lib/main.cjs": `exports.which = "noexp";\nexports.other = require("./other.cjs");\n`,
  "node_modules/noexp/lib/other.cjs": `exports.which = "other";\n`,
  "node_modules/dual/package.json": JSON.stringify({
    name: "dual",
    exports: {
      ".": { import: "./es.mjs", require: "./common.cjs" },
      "./feature": "./lib/feature.js",
      "./parts/*": "./lib/*.cjs",
      "./raw/*": "./lib/*",
    },
  }),
  "node_modules/dual/es.mjs": `import "./lib/feature.js";\nimport "./lib/deep.cjs";\nexport const which = "es";\n`,
  "node_modules/dual/common.cjs": `exports.which = "common";\n`,
  "node_modules/dual/lib/feature.js": `exports.which = "feature";\n`,
  "node_modules/dual/lib/deep.cjs": `exports.which = "deep";\n`,
  // `bun build` reads "development" by itself, and `bun run` does not.
  "node_modules/staged/package.json": `{ "name": "staged", "exports": { ".": { "development": "./dev.cjs", "default": "./prod.cjs" } } }\n`,
  "node_modules/staged/dev.cjs": `exports.which = "dev";\n`,
  "node_modules/staged/prod.cjs": `exports.which = "prod";\n`,
  "packages/linked/package.json": `{ "name": "linked", "main": "./start.cjs" }\n`,
  "packages/linked/start.cjs": `exports.which = "linked";\n`,
};

// Every name comes from the command line, so the build follows none of them.
const asks = `import { createRequire } from "node:module";
import path from "node:path";
import { which as mainpkg } from "mainpkg";
import noexp from "noexp";
import { which as dual } from "dual";
import staged from "staged";
import linked from "linked";
const common = require("dual");
const held = [mainpkg, noexp, dual, staged, linked, common];
const made = createRequire(import.meta.url);
// In an executable require.resolve() answers where the file lay at the build, as __dirname does, and a folder above the root of the executable is spelled \`_.._\`.
const below = (folder: string, found: string) =>
  path.relative(folder, found).replaceAll("\\\\", "/").replaceAll("_.._/", "");
const roads: Record<string, (name: string) => string | Promise<string>> = {
  "Bun.resolveSync": name => below(import.meta.dir, Bun.resolveSync(name, import.meta.dir)),
  "Bun.resolveSync from the own file": name => below(import.meta.dir, Bun.resolveSync(name, import.meta.path)),
  "Bun.resolveSync as require": name => below(import.meta.dir, Bun.resolveSync(name, import.meta.dir, false)),
  "Bun.resolve": async name => below(import.meta.dir, await Bun.resolve(name, import.meta.dir)),
  "import.meta.resolveSync": name => below(import.meta.dir, import.meta.resolveSync(name)),
  "import.meta.resolve": name => below(import.meta.dir, Bun.fileURLToPath(import.meta.resolve(name))),
  "require.resolve": name => below(__dirname, require.resolve(name)),
  "createRequire().resolve": name => below(__dirname, made.resolve(name)),
  "require.resolve with paths": name => below(__dirname, require.resolve(name, { paths: [import.meta.dir] })),
};
const said: Record<string, Record<string, string>> = {};
for (const name of process.argv.slice(2)) {
  said[name] = {};
  for (const [road, find] of Object.entries(roads)) {
    try {
      said[name][road] = await find(name);
    } catch (error) {
      said[name][road] = (error as { code?: string }).code ?? String(error);
    }
  }
}
console.log(JSON.stringify(said));
`;

const roads = [
  "Bun.resolveSync",
  "Bun.resolveSync from the own file",
  "Bun.resolveSync as require",
  "Bun.resolve",
  "import.meta.resolveSync",
  "import.meta.resolve",
  "require.resolve",
  "createRequire().resolve",
  "require.resolve with paths",
];
const requires = roads.filter(road => road.includes("equire"));
const everyRoad = (found: string) => Object.fromEntries(roads.map(road => [road, found]));
const byKind = (imported: string, required: string) =>
  Object.fromEntries(roads.map(road => [road, requires.includes(road) ? required : imported]));
const missed = byKind("ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND");

// What `bun app/main.ts` answers, from any working directory.
const answers: Record<string, Record<string, string>> = {
  // The main file is not called index.
  mainpkg: everyRoad("../node_modules/mainpkg/entry.mjs"),
  noexp: everyRoad("../node_modules/noexp/lib/main.cjs"),
  // A folder whose package.json names its main file.
  "../node_modules/noexp": {
    ...everyRoad("../node_modules/noexp/lib/main.cjs"),
    "Bun.resolveSync from the own file": "ERR_MODULE_NOT_FOUND",
    "import.meta.resolve": "../node_modules/noexp",
  },
  "noexp/lib/other.cjs": everyRoad("../node_modules/noexp/lib/other.cjs"),
  // "exports" answer each kind of load with its own file, and hide what they do not list.
  dual: byKind("../node_modules/dual/es.mjs", "../node_modules/dual/common.cjs"),
  "dual/feature": everyRoad("../node_modules/dual/lib/feature.js"),
  // A name that ends in `.js` is read without that too.
  "dual/feature.js": everyRoad("../node_modules/dual/lib/feature.js"),
  "dual/parts/deep": everyRoad("../node_modules/dual/lib/deep.cjs"),
  // The key with the `*` gives the name with `.js` no file, so that name too is read without it.
  "dual/parts/deep.js": everyRoad("../node_modules/dual/lib/deep.cjs"),
  // A target that names no file gets its extension.
  "dual/raw/feature": everyRoad("../node_modules/dual/lib/feature.js"),
  "dual/parts/absent": missed,
  "dual/lib/deep.cjs": missed,
  "dual/common.cjs": missed,
  staged: everyRoad("../node_modules/staged/prod.cjs"),
  // `node_modules/linked` is a link to a folder outside of `node_modules`.
  linked: everyRoad("../packages/linked/start.cjs"),
  absent: missed,
};

const builds: Record<string, { entryPoints: string[]; flags?: string[]; names: string[] }> = {
  "one entry point": { entryPoints: ["app/main.ts"], names: Object.keys(answers) },
  "a file of each package as another entry point": {
    entryPoints: ["app/main.ts", "node_modules/noexp/lib/other.cjs", "node_modules/dual/lib/deep.cjs"],
    names: Object.keys(answers),
  },
  // Such an executable asks the disk too, and the disk answers a relative name from a file where `bun run` does not.
  "an executable that loads code from disk too": {
    entryPoints: ["app/main.ts", "node_modules/noexp/lib/other.cjs"],
    flags: ["--aot-allow-code-from-disk"],
    names: Object.keys(answers).filter(name => !name.startsWith(".")),
  },
};

for (const [name, { entryPoints, flags, names }] of Object.entries(builds)) {
  test.concurrent(`a name made at run time leads to the compiled file that bun run finds: ${name}`, async () => {
    using dir = tempDir("aot-name-of-a-package", { ...packages, "app/main.ts": asks });
    using elsewhere = tempDir("aot-name-of-a-package-runs", {});
    const cwd = String(dir);
    mkdirSync(join(cwd, "node_modules"), { recursive: true });
    symlinkSync(join(cwd, "packages", "linked"), join(cwd, "node_modules", "linked"), "junction");
    const expected = {
      said: Object.fromEntries(names.map(name => [name, answers[name]])),
      stderr: "",
      exitCode: 0,
    };
    const answered = (ran: Awaited<ReturnType<typeof run>>) => ({ ...ran, said: JSON.parse(ran.stdout || "{}") });
    const { stdout: _, ...plain } = answered(await run([bunExe(), join("app", "main.ts"), ...names], cwd));
    expect(plain).toEqual(expected);
    const program = executable(String(elsewhere));
    await build(cwd, program, entryPoints, flags);
    // The executable answers the same from a folder that holds none of the packages, and from the project, where they lie on disk.
    for (const startedIn of [String(elsewhere), cwd]) {
      const { stdout: _, ...compiled } = answered(await run([program, ...names], startedIn));
      expect(compiled).toEqual(expected);
    }
  });
}

// `Bun.resolveSync()` asks as `import` does unless its third argument is false, and the build warns where that kind of load finds a file that the executable lacks (TS100099).
test.concurrent(
  "the build warns of a name whose kind of load finds a file that is not compiled, and of no other",
  async () => {
    using dir = tempDir("aot-name-of-a-package-kinds", {
      "node_modules/dual/package.json": `{ "name": "dual", "exports": { ".": { "import": "./es.mjs", "require": "./common.cjs" } } }\n`,
      "node_modules/dual/es.mjs": `export const which = "es";\n`,
      "node_modules/dual/common.cjs": packages["node_modules/dual/common.cjs"],
      "main.ts": `import path from "node:path";
const common = require("dual");
const ask = (find: () => string) => {
  try {
    return path.relative(import.meta.dir, find()).replaceAll("\\\\", "/");
  } catch (error) {
    return (error as { code?: string }).code;
  }
};
console.log("SAID", common.which);
console.log("SAID", ask(() => Bun.resolveSync("dual", import.meta.dir, false)));
console.log("SAID", ask(() => Bun.resolveSync("dual", import.meta.dir)));
`,
    });
    using elsewhere = tempDir("aot-name-of-a-package-kinds-runs", {});
    const program = executable(String(elsewhere));
    const built = await run([bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", program], String(dir));
    const warnings = built.stderr.split("\n").filter(line => line.startsWith("warn: ") || line.startsWith("   at "));
    expect({ warnings, exitCode: built.exitCode }).toEqual({
      warnings: [
        expect.stringMatching(
          /^warn: TS100099: This path names node_modules[\\/]dual[\\/]es\.mjs, which isn't in the executable/,
        ),
        expect.stringMatching(/main\.ts:12:\d+$/),
      ],
      exitCode: 0,
    });
    expect(await run([program], String(elsewhere))).toEqual({
      stdout: "SAID common\nSAID node_modules/dual/common.cjs\nSAID ERR_MODULE_NOT_FOUND\n",
      stderr: "",
      exitCode: 0,
    });
  },
);

const asking = `const path = require("node:path");
const ask = find => {
  try {
    return find().split(path.sep).slice(-3).join("/");
  } catch (error) {
    return error.code;
  }
};
`;

// The program starts a Worker by the name of the package, so the build wrote down the file that the Worker starts from under that name too.
test.concurrent(
  "a Worker that is started by the name of a package leaves the name where the package says",
  async () => {
    using dir = tempDir("aot-name-of-a-package-worker", {
      "node_modules/dual/package.json": JSON.stringify({
        name: "dual",
        exports: {
          ".": { import: "./es.mjs", require: "./common.cjs" },
          "./data": "./data.json",
          "./notes/*": "./notes/*",
          // Two keys that differ by the `.js`, each with a file of its own.
          "./twin": "./common.cjs",
          "./twin.js": "./full.cjs",
        },
      }),
      "node_modules/dual/full.cjs": `exports.which = "full";\n`,
      "node_modules/dual/es.mjs": `postMessage("es");\n`,
      "node_modules/dual/common.cjs": `exports.which = "common";\n`,
      "node_modules/dual/data.json": `{}\n`,
      "node_modules/dual/notes/a.txt": `a\n`,
      // These "exports" give every path below the package.
      "node_modules/whole/package.json": `{ "name": "whole", "exports": { ".": "./index.cjs", "./": "./", "./twin": "./index.cjs" } }\n`,
      "node_modules/whole/twin.js": `exports.which = "twin";\n`,
      "node_modules/whole/index.cjs": `exports.which = "whole";\n`,
      "node_modules/whole/other.cjs": `exports.which = "other";\n`,
      // The program requires this package, so its "main" file is compiled, and starts a Worker from its folder, which the build takes the "module" file for.
      "node_modules/both/package.json": `{ "name": "both", "main": "./main.cjs", "module": "./module.mjs" }\n`,
      "node_modules/both/main.cjs": `if (!require("node:worker_threads").isMainThread) postMessage("started");\n`,
      "node_modules/both/module.mjs": `postMessage("started");\n`,
      // The path of a folder is not asked of the "exports", which lead `import` to another file than "main".
      "node_modules/split/package.json": `{ "name": "split", "main": "./main.cjs", "exports": { ".": { "import": "./es.mjs", "require": "./main.cjs" } } }\n`,
      "node_modules/split/main.cjs": `if (!require("node:worker_threads").isMainThread) postMessage("started from main");\n`,
      "node_modules/split/es.mjs": `export const which = "es";\n`,
      "main.cjs": `${asking}const held = [require("dual"), require("both")][0];
const [name, starts] = process.argv.slice(2);
console.log("SAID", held.which, ask(() => require.resolve(name)));
console.log("SAID", ask(() => require.resolve(name + "/twin")), ask(() => require.resolve(name + "/twin.js")));
const whole = name.replace("dual", "whole");
console.log("SAID", require("whole").which, ask(() => require.resolve(whole + "/other.cjs")), ask(() => require.resolve(whole + "/twin")), ask(() => require.resolve(whole + "/twin.js")));
// What the "exports" give a file that is not compiled is left to the disk, and what they give nothing is not found.
console.log("SAID", ask(() => require.resolve(name + "/data")), ask(() => require.resolve(name + "/notes/a.txt")), ask(() => require.resolve(name + "/es.mjs")), ask(() => require.resolve(name + "//*")));
const said = worker =>
  new Promise(done => {
    worker.onmessage = event => done(event.data);
    worker.onerror = event => done(event.message);
  }).then(message => {
    console.log("SAID", message);
    return worker.terminate();
  });
if (starts)
  said(new Worker("dual"))
    .then(() => said(new Worker("./node_modules/both")))
    .then(() => import("split"))
    .then(() => said(new Worker("./node_modules/split")));
`,
    });
    using elsewhere = tempDir("aot-name-of-a-package-worker-runs", {});
    const cwd = String(dir);
    // The file of the key with the `.js` is not compiled, and the executable does not answer the file of the other key for it. It reads no package.json on the disk, so the disk
    // answers for the path of a file and not for a key.
    const beside = (twin: string) => ({
      stdout: [
        "SAID common node_modules/dual/common.cjs",
        `SAID node_modules/dual/common.cjs ${twin}`,
        "SAID whole node_modules/whole/other.cjs node_modules/whole/index.cjs node_modules/whole/twin.js",
        "SAID node_modules/dual/data.json dual/notes/a.txt MODULE_NOT_FOUND MODULE_NOT_FOUND",
        "SAID es",
        "SAID started",
        "SAID started from main\n",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
    expect(await run([bunExe(), "main.cjs", "dual", "starts"], cwd)).toEqual(beside("node_modules/dual/full.cjs"));
    const program = executable(String(elsewhere));
    await build(cwd, program, ["main.cjs"]);
    expect(await run([program, "dual", "starts"], cwd)).toEqual(beside("MODULE_NOT_FOUND"));
    // Where the disk holds none of the packages, every Worker still starts from the executable.
    expect(await run([program, "dual", "starts"], String(elsewhere))).toEqual({
      stdout: [
        "SAID common node_modules/dual/common.cjs",
        "SAID node_modules/dual/common.cjs MODULE_NOT_FOUND",
        "SAID whole MODULE_NOT_FOUND node_modules/whole/index.cjs MODULE_NOT_FOUND",
        "SAID MODULE_NOT_FOUND MODULE_NOT_FOUND MODULE_NOT_FOUND MODULE_NOT_FOUND",
        "SAID es",
        "SAID started",
        "SAID started from main\n",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    });
  },
);

// The entry point lies in a folder of a workspace package, and the `node_modules` of the package holds another copy than the one further up. Between the root of the executable and
// the folder that all its files lie below, a folder holds no compiled file, and the build asks there too.
test.concurrent(
  "a copy of a package in a folder above the root of the executable is found ahead of the one further up",
  async () => {
    const copy = (folder: string, version: number) => ({
      [`${folder}/node_modules/dep/package.json`]: `{ "name": "dep", "main": "./v${version}.cjs" }\n`,
      [`${folder}/node_modules/dep/v${version}.cjs`]: `exports.version = ${version};\n`,
    });
    using dir = tempDir("aot-name-of-a-package-workspace", {
      ...copy(".", 1),
      ...copy("packages/app", 2),
      "node_modules/tool/package.json": `{ "name": "tool", "main": "./tool.cjs" }\n`,
      "node_modules/tool/tool.cjs": `exports.version = require("dep").version;\nexports.find = name => require.resolve(name);\n`,
      "packages/app/src/main.cjs": `${asking}const [dep, tool] = [require("dep"), require("tool")];
const name = process.argv[2];
const from = found => path.relative(path.join(__dirname, "..", "..", ".."), found).replaceAll("\\\\", "/");
console.log("SAID", dep.version, tool.version, from(require.resolve(name)), from(tool.find(name)));
console.log("SAID", ask(() => Bun.resolveSync(name, __dirname)));
`,
    });
    using elsewhere = tempDir("aot-name-of-a-package-workspace-runs", {});
    const cwd = join(String(dir), "packages", "app");
    const said = {
      stdout: "SAID 2 1 packages/app/node_modules/dep/v2.cjs node_modules/dep/v1.cjs\nSAID node_modules/dep/v2.cjs\n",
      stderr: "",
      exitCode: 0,
    };
    expect(await run([bunExe(), join("src", "main.cjs"), "dep"], cwd)).toEqual(said);
    const program = executable(String(elsewhere));
    await build(cwd, program, [join("src", "main.cjs")]);
    expect(await run([program, "dep"], String(elsewhere))).toEqual(said);
  },
);

// The "paths" and the "baseUrl" of a tsconfig.json lead a name to a file of the project for the folders that the tsconfig.json applies to, ahead of a package of that name. A folder with a
// tsconfig.json of its own finds the package.
test.concurrent(
  "a name that a tsconfig.json leads elsewhere leads there, and to the package from a folder with another tsconfig.json",
  async () => {
    using dir = tempDir("aot-name-of-a-package-tsconfig", {
      "tsconfig.json": `{ "compilerOptions": { "baseUrl": "./src", "paths": { "aliased": ["../stub.ts"], "@lib/*": ["./lib-*.ts"] } } }\n`,
      "stub.ts": `export const which = "stub";\n`,
      "src/lib-a.ts": `export const which = "lib";\n`,
      "src/based.ts": `export const which = "of the base";\n`,
      "node_modules/aliased/package.json": `{ "name": "aliased", "type": "module", "main": "./entry.mjs" }\n`,
      "node_modules/aliased/entry.mjs": `export const which = "package";\n`,
      "node_modules/based/package.json": `{ "name": "based", "type": "module", "main": "./entry.mjs" }\n`,
      "node_modules/based/entry.mjs": `export const which = "package";\n`,
      "inner/tsconfig.json": `{}\n`,
      "inner/asks.ts": `import path from "node:path";
import { which as aliased } from "aliased";
import { which as based } from "based";
export const held = [aliased, based].join(" ");
export const find = (name: string, from = import.meta.dir) => {
  try {
    return path.basename(Bun.resolveSync(name, from));
  } catch (error) {
    return (error as { code?: string }).code;
  }
};
`,
      "main.ts": `import { which as aliased } from "aliased";
import { which as lib } from "@lib/a";
import { which as based } from "based";
import { find, held } from "./inner/asks";
console.log("SAID", aliased, "/", lib, "/", based, "/", held);
for (const name of process.argv.slice(2)) console.log("SAID", name, find(name, import.meta.dir), find(name));
`,
    });
    using elsewhere = tempDir("aot-name-of-a-package-tsconfig-runs", {});
    const names = ["aliased", "@lib/a", "based"];
    const said = {
      stdout: [
        "SAID stub / lib / of the base / package package",
        "SAID aliased stub.ts entry.mjs",
        "SAID @lib/a lib-a.ts ERR_MODULE_NOT_FOUND",
        "SAID based based.ts entry.mjs",
        "",
      ].join("\n"),
      stderr: "",
      exitCode: 0,
    };
    expect(await run([bunExe(), "main.ts", ...names], String(dir))).toEqual(said);
    const program = executable(String(elsewhere));
    await build(String(dir), program, ["main.ts"]);
    expect(await run([program, ...names], String(elsewhere))).toEqual(said);
  },
);

// An obfuscated executable holds the path of no module that nobody reads. What the build writes down for a name is such a path, and so is what a tsconfig.json writes for an alias.
// Here nobody makes a name.
test.concurrent("an obfuscated executable holds the path of no package whose name nobody makes", async () => {
  using dir = tempDir("aot-name-of-a-package-obfuscated", {
    "tsconfig.json": `{ "compilerOptions": { "paths": { "quietAlias": ["./node_modules/quietFolder/quietBystander.js"] } } }\n`,
    "main.cjs": `const { quiet } = require("quietFolder");\nconsole.log("SAID", quiet(1));\n`,
    "node_modules/quietFolder/package.json": `{ "name": "quietFolder", "main": "./quietBystander.js" }\n`,
    "node_modules/quietFolder/quietBystander.js": `exports.quiet = n => n + 1;\n`,
  });
  using elsewhere = tempDir("aot-name-of-a-package-obfuscated-runs", {});
  const program = executable(String(elsewhere));
  await build(String(dir), program, ["main.cjs"], [buildFlags.obfuscate]);
  expect(await run([program], String(elsewhere))).toEqual({ stdout: "SAID 2\n", stderr: "", exitCode: 0 });
  const bytes = bytesAndStoredStrings(program);
  expect(["quietFolder", "quietBystander", "quietAlias"].filter(name => bytes.includes(name))).toEqual([]);
});

// The keys of the "exports" of a package are no paths of modules, so an obfuscated executable keeps them where it keeps a name of the package.
test.concurrent(
  "an obfuscated executable leaves to the disk what a key gives a file that is not compiled",
  async () => {
    using dir = tempDir("aot-name-of-a-package-obfuscated-keys", {
      "main.cjs": `${asking}const held = require("open");
const name = process.argv[2];
console.log("SAID", held.which, ask(() => require.resolve(name)), ask(() => require.resolve(name + "/notes/a.txt")), ask(() => require.resolve(name + "/index.cjs")));
`,
      "node_modules/open/package.json": `{ "name": "open", "exports": { ".": "./index.cjs", "./notes/*": "./notes/*" } }\n`,
      "node_modules/open/index.cjs": `exports.which = "open";\n`,
      "node_modules/open/notes/a.txt": `a\n`,
    });
    const cwd = String(dir);
    const said = {
      stdout: "SAID open node_modules/open/index.cjs open/notes/a.txt MODULE_NOT_FOUND\n",
      stderr: "",
      exitCode: 0,
    };
    expect(await run([bunExe(), "main.cjs", "open"], cwd)).toEqual(said);
    const program = executable(join(cwd, "out"));
    await build(cwd, program, ["main.cjs", "node_modules/open/index.cjs"], [buildFlags.obfuscate]);
    expect(await run([program, "open"], cwd)).toEqual(said);
  },
);
