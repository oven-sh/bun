import { expect } from "bun:test";
import { bunEnv, bunExe, isLinux, isWindows, tempDir } from "harness";
import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { cCompiler, without } from "./harness/capabilities";
import { built } from "./harness/commands";
import { run } from "./harness/run";
import { test } from "./supported";

const nameOfExecutable = isWindows ? "executable.exe" : "executable";

// Next.js's server makes the paths of its pages and manifests out of `__dirname` and require()s them, behind a hook on
// Module._resolveFilename. The pages are further entry points of the build and the manifests are files that --asset gave it.
const server = `
const path = require("path");
process.chdir(__dirname);
const hooks = process.env.HOOKS ?? "";
const mod = require("module");
if (hooks.includes("resolve")) {
  const original = mod._resolveFilename;
  mod._resolveFilename = function (request, parent, isMain, options) { return original.call(mod, request, parent, isMain, options); };
}
if (hooks.includes("require")) {
  const original = mod.prototype.require;
  mod.prototype.require = function (request) { return original.call(this, request); };
}
const folder = process.env.DIST ?? ".next";
const dist = path.join(__dirname, folder);
const at = (...parts) => path.join(dist, "server", ...parts);
const shown = text => String(text).replaceAll(__dirname, "<dir>").replaceAll("\\\\", "/");
const say = async (label, f) => {
  try { console.log(label + ":", shown(await f())); } catch (e) { console.log(label + ":", e.code ?? e.name); }
};
(async () => {
  await say("a JSON file that is an asset", () => require(at("manifest.json")).name);
  await say("a .js file that is a further entry point", () => require(at("pages", "_document.js")).name);
  await say("without its extension", () => require(at("pages", "_document")).name);
  await say("a .cjs file", () => require(at("pages", "common.cjs")).name);
  await say("a .mjs file by import()", async () => (await import(at("pages", "module.mjs"))).name);
  await say("a .mjs file by require()", () => require(at("pages", "module.mjs")).name);
  await say("a .js file by import()", async () => (await import(at("pages", "_document.js"))).default.name);
  await say("a JSON file by import()", async () => (await import(at("manifest.json"))).default.name);
  await say("a folder with index.js", () => require(at("folder")).name);
  await say("a folder with package.json", () => require(at("pkgdir")).name);
  await say("with .. in the path", () => require(dist + "/server/pages/../chunks/1.js").name);
  await say("require.resolve", () => require.resolve(at("pages", "_document.js")));
  await say("require.resolve without the extension", () => require.resolve(at("pages", "_document")));
  await say("require.resolve of the asset", () => require.resolve(at("manifest.json")));
  await say("required twice, the same object", () => require(at("pages", "_document.js")) === require(at("pages", "_document.js")));
  await say("the same as by a relative name", () => require(at("chunks", "1.js")) === require("./" + folder + "/server/chunks/1.js"));
  await say("the asset twice, the same object", () => require(at("manifest.json")) === require(at("manifest.json")));
  await say("a file URL by import()", async () => (await import(require("url").pathToFileURL(at("pages", "module.mjs")).href)).name);
  await say("createRequire(__filename) with such a name", () => mod.createRequire(__filename)(at("chunks", "1.js")).name);
  await say("createRequire(__filename), the asset by a relative name", () => mod.createRequire(__filename)("./" + folder + "/server/manifest.json").name);
  await say("createRequire(__filename), a file by a relative name", () => mod.createRequire(__filename)("./" + folder + "/server/chunks/1.js").name);
  await say("what is not there", () => require(at("pages", "nothing.js")).name);
  await say("an asset that is not there", () => require(at("nothing.json")).name);
  await say("fs reads an asset", () => require("fs").readFileSync(at("notes.txt"), "utf8").trim());
})();
`;

test("names made at run time out of __dirname find the files of the executable", async () => {
  using dir = tempDir("aot-names-out-of-dirname", {
    "site/server.js": server,
    "site/.next/server/manifest.json": `{ "name": "manifest" }`,
    "site/.next/server/notes.txt": "some text\n",
    "site/.next/server/pages/_document.js": `exports.name = "_document";`,
    "site/.next/server/pages/common.cjs": `exports.name = "common";`,
    "site/.next/server/pages/module.mjs": `export const name = "module";`,
    "site/.next/server/folder/index.js": `exports.name = "index of folder";`,
    "site/.next/server/pkgdir/package.json": `{ "name": "pkgdir", "main": "./lib/main.js" }`,
    "site/.next/server/pkgdir/lib/main.js": `exports.name = "main of pkgdir";`,
    "site/.next/server/chunks/1.js": `exports.name = "chunk";`,
  });
  const site = join(String(dir), "site");
  const executable = join(String(dir), nameOfExecutable);
  const run = async (cmd: string[], hooks = "") => {
    await using proc = Bun.spawn({ cmd, cwd: site, env: { ...bunEnv, HOOKS: hooks }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { lines: stdout.trim().split("\n"), stderr, exitCode };
  };

  const allHooks = ["", "resolve", "resolve,require"];
  const expected = await Promise.all(allHooks.map(hooks => run([bunExe(), "server.js"], hooks)));
  expect(expected[0].lines).toContain("a JSON file that is an asset: manifest");
  expect(expected[0].lines).toContain("a .js file that is a further entry point: _document");
  expect(expected[0].lines).toContain("what is not there: MODULE_NOT_FOUND");
  expect(expected[0].lines.length).toBe(24);

  const sources = ["js", "cjs", "mjs"].map(extension => `.next/server/**/*.${extension}`);
  const built = await run([
    bunExe(),
    "build",
    "--compile",
    "--aot",
    "./server.js",
    ...sources,
    "--asset",
    ".next",
    "--outfile",
    executable,
  ]);
  // The build warns of the names that it cannot follow.
  expect({ stderr: built.exitCode === 0 ? "" : built.stderr, exitCode: built.exitCode }).toEqual({
    stderr: "",
    exitCode: 0,
  });

  for (const [index, hooks] of allHooks.entries()) expect(await run([executable], hooks)).toEqual(expected[index]);
  renameSync(site, join(String(dir), "moved-away"));
  // The server calls process.chdir(__dirname).
  mkdirSync(site);
  for (const [index, hooks] of allHooks.entries()) expect(await run([executable], hooks)).toEqual(expected[index]);
}, 600_000);

test.skipIf(isWindows)("a backslash in a name made at run time means what it means to plain Bun", async () => {
  const rows = [
    // name, require(), import()
    ["./a\\b.js", "as written", "converted"],
    ["./c\\d.js", "throws", "converted"],
    ["./lib\\", "throws", "folder"],
    ["./lib", "file", "file"],
    ["open/lib\\x.js", "throws", "open"],
    ["open\\lib\\x.js", "throws", "open"],
    ["closed\\lib\\x.js", "throws", "closed"],
    [".\\lib.js", "throws", "throws"],
  ];
  using dir = tempDir("aot-backslash-in-made-names", {
    "site/main.js": `
      console.log(require("open").name, require("closed").name);
      (async () => {
        for (const name of JSON.parse(process.env.NAMES)) {
          let required = "throws", imported = "throws";
          try { required = require(name).name; } catch {}
          try { imported = (await import(name)).default.name; } catch {}
          console.log(name, required, imported);
        }
      })();`,
    "site/a\\b.js": `exports.name = "as written";`,
    "site/a/b.js": `exports.name = "converted";`,
    "site/c/d.js": `exports.name = "converted";`,
    "site/lib.js": `exports.name = "file";`,
    "site/lib/index.js": `exports.name = "folder";`,
    "site/node_modules/open/package.json": `{ "name": "open", "main": "lib/x.js" }`,
    "site/node_modules/open/lib/x.js": `exports.name = "open";`,
    "site/node_modules/closed/package.json": `{ "name": "closed", "exports": "./lib/x.js" }`,
    "site/node_modules/closed/lib/x.js": `exports.name = "closed";`,
    "away/empty.txt": "",
  });
  const run = async (cmd: string[], cwd: string) => {
    const env = { ...bunEnv, NAMES: JSON.stringify(rows.map(([name]) => name)) };
    await using proc = Bun.spawn({ cmd, cwd: join(String(dir), cwd), env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { lines: stdout.trim().split("\n"), stderr: exitCode === 0 ? "" : stderr, exitCode };
  };
  const expected = { lines: ["open closed", ...rows.map(row => row.join(" "))], stderr: "", exitCode: 0 };
  expect(await run([bunExe(), "--no-install", "main.js"], "site")).toEqual(expected);

  const executable = join(String(dir), nameOfExecutable);
  const sources = ["./main.js", "./a\\b.js", "./a/b.js", "./c/d.js", "./lib.js", "./lib/index.js"];
  sources.push("./node_modules/open/lib/x.js", "./node_modules/closed/lib/x.js");
  const built = await run([bunExe(), "build", "--compile", "--aot", ...sources, "--outfile", executable], "site");
  expect(built).toMatchObject({ stderr: "", exitCode: 0 });
  renameSync(join(String(dir), "site"), join(String(dir), "moved-away"));
  expect(await run([executable], "away")).toEqual(expected);
});

test.skipIf(isWindows)("the working directory does not answer to a\\b for the a/b of the executable", async () => {
  const names = ["./a\\b.js", ".\\a\\b.js", "a\\b.js"];
  using dir = tempDir("aot-backslash-planted", {
    "site/main.js": `
      for (const name of JSON.parse(process.env.NAMES)) {
        try { require(name); } catch {}
        new Worker(name).onerror = () => console.log("refused");
      }`,
    "site/a/b.js": "",
    "away/a\\b.js": `console.log("planted");`,
    "away/.\\a\\b.js": `console.log("planted");`,
  });
  const run = async (cmd: string[], cwd: string) => {
    const env = { ...bunEnv, NAMES: JSON.stringify(names) };
    await using proc = Bun.spawn({ cmd, cwd: join(String(dir), cwd), env, stdout: "pipe", stderr: "inherit" });
    return { stdout: await proc.stdout.text(), exitCode: await proc.exited };
  };
  const executable = join(String(dir), nameOfExecutable);
  const flags = ["--compile", "--aot", "--aot-allow-code-from-disk", "--outfile", executable];
  expect(await run([bunExe(), "build", ...flags, "./main.js", "./a/b.js"], "site")).toMatchObject({ exitCode: 0 });
  expect(await run([executable], "away")).toEqual({ stdout: "refused\nrefused\nrefused\n", exitCode: 0 });
});

async function build(site: string, ...flags: string[]) {
  const executable = join(site, "..", nameOfExecutable);
  built(await run([bunExe(), "build", "--compile", "--aot", "./main.js", ...flags, "--outfile", executable], site));
  return executable;
}

test.concurrent("a path that is required again follows the disk and require.extensions", async () => {
  using dir = tempDir("aot-path-required-again", {
    "site/main.js": `
      const fs = require("fs");
      const at = name => require("path").join(__dirname, name);
      const [asset, removed, late, bare] = JSON.parse(process.env.NAMES).map(at);
      const say = (label, path) => {
        const answers = [0, 1].map(() => {
          try { return require(path).from; } catch (error) { return error.code; }
        });
        console.log(label + ":", ...answers);
      };
      say("an asset that the disk has", asset);
      delete require.cache[asset];
      // What the program itself removes is gone from the executable too.
      Bun.spawnSync([process.env.PLAIN_BUN, "-e", "fs.rmSync(process.argv[1])", asset]);
      fs.rmSync(removed);
      // Until a miss drops it, the resolver's listing of the folder still has both.
      say("a file that is not there", late);
      say("an asset that the disk has lost", asset);
      say("an asset that the program has removed", removed);
      fs.writeFileSync(late, '{ "from": "late" }');
      say("a file that was written since", late);
      say("an unknown extension", bare);
      require.extensions[".other.js"] = require.extensions[".js"];
      say("an extension that was added", bare);`,
    "site/asset.json": `{ "from": "executable" }`,
    "site/removed.json": `{ "from": "executable" }`,
    "site/page.other.js": `exports.from = "other";`,
  });
  const site = join(String(dir), "site");
  const executable = await build(site, "./page.other.js", "--asset", "asset.json", "--asset", "removed.json");
  await Bun.write(join(site, "asset.json"), `{ "from": "disk" }`);
  await Bun.file(join(site, "page.other.js")).delete();
  const NAMES = JSON.stringify(["asset.json", "removed.json", "late.json", "page"]);
  expect(await run([executable], site, { ...bunEnv, NAMES, PLAIN_BUN: bunExe() })).toEqual({
    stdout: `an asset that the disk has: disk disk
a file that is not there: MODULE_NOT_FOUND MODULE_NOT_FOUND
an asset that the disk has lost: executable executable
an asset that the program has removed: MODULE_NOT_FOUND MODULE_NOT_FOUND
a file that was written since: late late
an unknown extension: MODULE_NOT_FOUND MODULE_NOT_FOUND
an extension that was added: other other
`,
    stderr: "",
    exitCode: 0,
  });
});

// https://github.com/oven-sh/bun/issues/51835
test.concurrent.skipIf(!isLinux || !!without("C compiler")).each(["__dirname", 'require.resolve("./main.js")'])(
  "beside %s the disk is not asked whether it wins over a file that the executable does not hold",
  async sourcePath => {
    using dir = tempDir("aot-path-not-held", {
      "site/main.js": `
        if (process.env.NEVER_SET) console.log(${sourcePath});
        for (const path of JSON.parse(process.env.PATHS)) for (let i = 0; i < 3; i++) require(path);`,
      "site/held.json": "{}",
      "site/beside.json": "{}",
      "elsewhere.json": "{}",
      "shim.c": `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <stdio.h>
        int access(const char* path, int mode) {
          dprintf(1, "%s\\n", path);
          return ((int (*)(const char*, int))dlsym(RTLD_NEXT, "access"))(path, mode);
        }`,
    });
    const site = join(String(dir), "site");
    const shim = join(String(dir), "shim.so");
    const [executable, compiled] = await Promise.all([
      build(site, "--asset", "held.json"),
      run([cCompiler!, "-shared", "-fPIC", "-o", shim, "shim.c", "-ldl"], String(dir)),
    ]);
    expect(compiled).toMatchObject({ stderr: "", exitCode: 0 });
    const paths = ["site/held.json", "site/beside.json", "elsewhere.json"].map(path => join(String(dir), path));
    const env = { ...bunEnv, PATHS: JSON.stringify(paths), LD_PRELOAD: shim };
    const { stdout, stderr, exitCode } = await run([executable], site, env);
    const asked = paths.filter(path => stdout.split("\n").includes(path));
    expect({ asked, stderr, exitCode }).toEqual({ asked: [paths[0]], stderr: "", exitCode: 0 });
  },
);
