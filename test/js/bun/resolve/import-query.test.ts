import { beforeEach, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isWindows, normalizeBunSnapshot, tempDir } from "harness";
import { symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
globalThis.importQueryFixtureOrder = [];
const resolvedPath = require.resolve("./import-query-fixture.ts");
const resolvedURL = Bun.pathToFileURL(resolvedPath).href;

beforeEach(() => {
  globalThis.importQueryFixtureOrder = [];
  delete require.cache[resolvedPath];
  delete require.cache[resolvedPath + "?query"];
  delete require.cache[resolvedPath + "?query2"];
});

test("[query, no query]", async () => {
  const second = await import("./import-query-fixture.ts?query" as string);
  const first = await import("./import-query-fixture.ts");
  expect(second.url).toBe(first.url + "?query");
  expect(globalThis.importQueryFixtureOrder).toEqual([resolvedURL + "?query", resolvedURL]);
});

test("[no query, query]", async () => {
  const first = await import("./import-query-fixture.ts");
  const second = await import("./import-query-fixture.ts?query" as string);
  expect(second.url).toBe(first.url + "?query");
  expect(globalThis.importQueryFixtureOrder).toEqual([resolvedURL, resolvedURL + "?query"]);
});

for (let order of [
  [resolvedPath, resolvedPath + "?query", resolvedPath + "?query2"],
  [resolvedPath + "?query", resolvedPath + "?query2", resolvedPath],
  [resolvedPath + "?query", resolvedPath, resolvedPath + "?query2"],
  [resolvedPath, resolvedPath + "?query2", resolvedPath + "?query"],
  [resolvedPath + "?query2", resolvedPath, resolvedPath + "?query"],
  [resolvedPath + "?query2", resolvedPath + "?query", resolvedPath],
]) {
  test(`[${order.map(url => url.replaceAll(import.meta.dir, "")).join(", ")}]`, async () => {
    for (const url of order) {
      await import(url);
    }

    expect(globalThis.importQueryFixtureOrder).toEqual(
      order.map(url => resolvedURL + (url.includes("?") ? "?" + url.split("?")[1] : "")),
    );
  });
}

// When the specifier contains non-ASCII characters (so toUTF8() must allocate a
// fresh buffer on the Zig side), the query string returned to C++ must not point
// into that freed buffer. With ASAN this is a heap-use-after-free; without it the
// resolved key comes back corrupted.
test("query string with non-ASCII specifier (dynamic import)", async () => {
  using dir = tempDir("import-query-nonascii", {
    "target.js": `console.log(JSON.stringify(import.meta.url));`,
    "entry.js": `await import("./target.js?v=caf\u00e9-\u65e5\u672c\u8a9e");`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const url = JSON.parse(stdout.trim());
  expect(decodeURIComponent(url)).toEndWith("target.js?v=caf\u00e9-\u65e5\u672c\u8a9e");
  expect(exitCode).toBe(0);
});

test("query string with non-ASCII specifier (static import)", async () => {
  using dir = tempDir("import-query-nonascii-static", {
    "target.js": `console.log(JSON.stringify(import.meta.url));`,
    "entry.js": `import "./target.js?v=caf\u00e9-\u65e5\u672c\u8a9e";`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const url = JSON.parse(stdout.trim());
  expect(decodeURIComponent(url)).toEndWith("target.js?v=caf\u00e9-\u65e5\u672c\u8a9e");
  expect(exitCode).toBe(0);
});

// A `.node` (Node-API addon) specifier must behave the same with and without a
// `?query` suffix. Query-suffixed spellings used to bypass the `.node` checks
// (which run before the query is stripped) and abort the process with
// `panic: entered unreachable code: napi modules go through provideFetch()`.
const NAPI_IMPORT_ERROR = "To load Node-API modules, use require() or process.dlopen instead of import.";

test("dynamic import of a .node addon ignores a query string suffix", async () => {
  using dir = tempDir("import-query-napi-dynamic", {
    "addon.node": "",
    "entry.mjs": `
      const out = [];
      for (const spec of ["./addon.node", "./addon.node?v=1", "./addon.node?v=2"]) {
        try {
          await import(spec);
          out.push(null);
        } catch (e) {
          out.push(e.constructor.name + ": " + e.message);
        }
      }
      console.log(JSON.stringify(out));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: JSON.stringify([
      `TypeError: ${NAPI_IMPORT_ERROR}`,
      `TypeError: ${NAPI_IMPORT_ERROR}`,
      `TypeError: ${NAPI_IMPORT_ERROR}`,
    ]),
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

test("static import of a .node addon ignores a query string suffix", async () => {
  using dir = tempDir("import-query-napi-static", {
    "addon.node": "",
    "entry.mjs": `import "./addon.node?update=1";`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({
    firstLine: normalizeBunSnapshot(stderr, String(dir)).split("\n")[0],
    stdout,
    exitCode,
    signalCode: proc.signalCode,
  }).toEqual({
    firstLine: `TypeError: ${NAPI_IMPORT_ERROR}`,
    stdout: "",
    exitCode: 1,
    signalCode: null,
  });
});

test("require of a .node addon with a query string reaches process.dlopen", async () => {
  using dir = tempDir("import-query-napi-require", {
    "addon.node": "",
    "entry.cjs": `
      const out = [];
      for (const spec of ["./addon.node", "./addon.node?v=1", "./addon.node?v=2"]) {
        try {
          require(spec);
          out.push(null);
        } catch (e) {
          out.push(e.constructor.name + ": " + e.message);
        }
      }
      console.log(JSON.stringify(out));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.cjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stderr, exitCode, signalCode: proc.signalCode }).toEqual({ stderr: "", exitCode: 0, signalCode: null });
  const [plain, withQuery, withOtherQuery] = JSON.parse(stdout.trim());
  // An empty `.node` file cannot be dlopen'd. The query-suffixed spellings must
  // fail with the identical dlopen error (proving the on-disk path was
  // stripped of the query), not the ESM "use require()" TypeError.
  expect(plain).not.toContain("Node-API");
  expect(withQuery).toBe(plain);
  expect(withOtherQuery).toBe(plain);
});

test("import of an extension mapped to the napi loader throws instead of crashing", async () => {
  using dir = tempDir("import-query-napi-loader-flag", {
    "thing.xyz": "",
    "entry.mjs": `
      try {
        await import("./thing.xyz");
        console.log(JSON.stringify(null));
      } catch (e) {
        console.log(JSON.stringify(e.constructor.name + ": " + e.message));
      }
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--loader=.xyz:napi", "entry.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim(), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: JSON.stringify(`TypeError: ${NAPI_IMPORT_ERROR}`),
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

test("Bun.resolveSync with non-ASCII specifier and query string", async () => {
  using dir = tempDir("resolve-query-nonascii", {
    "target.js": ``,
    "entry.js": `console.log(JSON.stringify(Bun.resolveSync("./target.js?v=caf\u00e9-\u65e5\u672c\u8a9e", import.meta.dir)));`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "entry.js"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const resolved = JSON.parse(stdout.trim());
  expect(resolved).toEndWith("target.js?v=caf\u00e9-\u65e5\u672c\u8a9e");
  expect(exitCode).toBe(0);
});

// A `data:` URL has no file name, so a "." in the module's text isn't the start of an extension.
test.each([
  ["a number", `export const value = 1.5;`, 1.5],
  ["a member access", `import path from "node:path"; export const value = path.sep.length;`, 1],
  ["an import of a file", `import { url } from ${JSON.stringify(resolvedURL)}; export const value = url;`, resolvedURL],
  ["a text that ends in .json", `export const value = 1; // a.json`, 1],
  ["a text that ends in .css", `export const value = 1; // a.css`, 1],
  ["a text that ends in .txt", `export const value = 1; // a.txt`, 1],
  ["another data: URL", `export * from "data:text/javascript,export const value = 2.5;";`, 2.5],
])("a data: module with a dot in %s", async (_, text, value) => {
  for (const url of [`data:text/javascript,${text}`, `data:text/javascript,${encodeURIComponent(text)}`]) {
    expect({ ...(await import(url)) }).toEqual({ value });
  }
});

describe.concurrent("an absolute path from an importer without a directory", () => {
  const dataURL = (text: string) => `data:text/javascript,${encodeURIComponent(text)}`;
  const reexport = (path: string) => `export { default } from ${JSON.stringify(path)};`;

  describe.each([
    ["import in a data: module", (path: string) => import(dataURL(reexport(Bun.pathToFileURL(path).href)))],
    [
      "require() in a data: module",
      (path: string) => import(dataURL(`export default require(${JSON.stringify(path)}).default;`)),
    ],
    [
      "import in a blob: module",
      (path: string) => {
        const url = URL.createObjectURL(new Blob([reexport(path)], { type: "text/javascript" }));
        return import(url).finally(() => URL.revokeObjectURL(url));
      },
    ],
    ["Bun.resolveSync()", async (path: string) => import(Bun.resolveSync(path, "."))],
  ])("%s", (label, load) => {
    test("finds a file written after its directory was read", async () => {
      using dir = tempDir("import-new-file", {});
      for (const name of ["a.mjs", "b.mjs", "lib/c.mjs", "lib/d.mjs"]) {
        await Bun.write(join(String(dir), name), `export default "${name}";`);
        expect((await load(join(String(dir), name))).default).toBe(name);
      }
      const code = await load(join(String(dir), "missing.mjs")).catch(error => error.code);
      expect(code).toBe(label.startsWith("require()") ? "MODULE_NOT_FOUND" : "ERR_MODULE_NOT_FOUND");
    });
  });

  // Creating a symlink needs a privilege on Windows.
  test.skipIf(isWindows)("follows a link in the working directory to its new target", async () => {
    using dir = tempDir("import-new-target", { "a/a.mjs": "", "b/b.mjs": "" });
    symlinkSync("a", join(String(dir), "link"));
    const source = `const fs = require("fs");
      for (const name of ["a", "b"]) {
        fs.rmSync("link", { force: true });
        fs.symlinkSync(name, "link");
        const found = Bun.resolveSync(process.cwd() + "/link/" + name + ".mjs", "data:text/javascript,");
        console.log(require("path").relative(process.cwd(), found));
      }`;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], cwd: String(dir), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "a/a.mjs\nb/b.mjs\n", stderr: "", exitCode: 0 });
  });
});

test("nothing is found in a directory with a NUL in its name", async () => {
  using dir = tempDir("import-nul-directory", {});
  const source = `const { join } = require("path"), nul = join(process.cwd(), "a\\0b");
    for (const args of [[join(nul, "c.js"), "."], [join(nul, "c.js"), process.cwd()], ["missing", nul]])
      try { Bun.resolveSync(...args); } catch (error) { console.log(error.code); }`;
  const cmd = [bunExe(), "--no-install", "-e", source];
  await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "ERR_MODULE_NOT_FOUND\n".repeat(3), stderr: "", exitCode: 0 });
});

test.each(["?from=/a/b", "?from=/../../a", "#/a/b"])("a module imported with %s finds its imports", async suffix => {
  using dir = tempDir("import-query-slash", {
    "lib/a.mjs": `import b from "./b.cjs"; import p from "p"; export default b + p;`,
    "lib/a.cjs": `module.exports = require("./b.cjs") + require("p");`,
    "lib/b.cjs": `module.exports = "b";`,
    "lib/node_modules/p/index.js": `module.exports = "p";`,
    "node_modules/p/index.js": `module.exports = "outer";`,
  });
  for (const file of ["lib/a.mjs", "lib/a.cjs"]) {
    expect((await import(Bun.pathToFileURL(join(String(dir), file)).href + suffix)).default).toBe("bp");
  }
});

// Windows allows no "?" in a name.
test.skipIf(isWindows)("a question mark in the name of the importer's folder starts no query", () => {
  using dir = tempDir("import-query-folder", { "a": "", "c.js": "", "a?b/c.js": "" });
  expect(createRequire(join(String(dir), "a?b/main.js")).resolve("./c.js")).toBe(join(String(dir), "a?b/c.js"));
});

test.skipIf(isWindows)("a question mark in the name of a missing folder starts no query", () => {
  using dir = tempDir("import-query-missing", { "c.js": "", "lib/c.js": "" });
  expect(createRequire(join(String(dir), "lib/a?b/main.js")).resolve("../c.js")).toBe(join(String(dir), "lib/c.js"));
});
