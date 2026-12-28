// A program may use any name that the bundler's helpers or the loader have. Each has to print what it prints in Bun.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bunEnv, bunExe, isASAN, tempDir } from "../../../test/harness";
import { emulateLoader } from "../src/loader";
import { Origins } from "../src/origins";
import { parse } from "../src/parse";
import { boundNames, children, type Node } from "../src/scope";
import { hasTier } from "./tier";

async function spawn(cwd: string, ...cmd: string[]) {
  await using proc = Bun.spawn(cmd, { cwd, env: bunEnv, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
const PACKAGES = {
  "node_modules/script/index.js": `module.exports = { __esModule: true, default: 1, self: (function () { return typeof this; })() };`,
  "node_modules/child/index.js": "module.exports = [typeof module.parent, module.paths.length > 0];",
  "node_modules/imported/index.js": "export let z = [1], a = [2];",
  "node_modules/required/index.js": "export let list = [3];",
  "node_modules/thrower/index.js": `if (!globalThis.$threw) throw (globalThis.$threw = "once"); module.exports = "again";`,
  "node_modules/zone/index.js":
    "try { console.log(typeof $late); } catch ($e) { console.log($e.name); } export const $late = [1];",
};
/** The first file is the entry. */
function agrees(name: string, files: Record<string, string>, ...flags: string[]) {
  test.concurrent(
    [name, ...flags].join(" "),
    async () => {
      using directory = tempDir("static-names", { ...files, ...PACKAGES });
      const [cwd, entry] = [String(directory), Object.keys(files)[0]];
      const built = await spawn(cwd, bunExe(), join(import.meta.dir, "../cli.ts"), entry, "-o", "program", ...flags);
      expect(built).toMatchObject({ stderr: "", exitCode: 0 });
      const expected = await spawn(cwd, bunExe(), entry);
      expect(expected).toMatchObject({ stdout: expect.stringMatching(/./), stderr: "", exitCode: 0 });
      expect(await spawn(cwd, ...(isASAN ? ["setarch", "-R"] : []), "./program")).toEqual(expected);
    },
    600_000,
  );
}

const declaredIn = (n: Node): string[] =>
  [n.id, n.param, ...(n.params ?? [])]
    .flatMap(p => (p ? boundNames(p).map(id => id.name) : []))
    .concat(children(n).flatMap(declaredIn));
const OF_RUNTIME = [
  ...new Set(declaredIn(parse(readFileSync(join(import.meta.dir, "../../../src/runtime.js"), "utf8")))),
];
/** This needs each helper that is replaced or edited. */
const LOADS = `
  console.log(require("script"), require("child"), require("required")[Symbol.toStringTag]);
  console.log(Object.getOwnPropertyDescriptor(require("required"), "list").value);
  for (const $n of [0, 1]) try { console.log(require("thrower")); } catch ($e) { console.log($e); }
  (async () => {
    for (const $all of [await import("script"), await import("imported"), await import("thrower"), await import("zone")])
      console.log(Object.entries($all), $all[Symbol.toStringTag]);
  })();`;
/** The ways to make the bundler give its own variables other names. */
const waysToTake = (names: string[]) =>
  Object.entries({
    "beside an eval": `function $f($text) { var ${names}; return eval($text); } $f(process.argv.length);`,
    "as globals": `console.log(new Set([${names.map(name => `typeof ${name}`)}]));`,
    "in a with": `function $f($o) { var ${names}; with ($o) return [${names}].join(); } console.log($f({ ${names.map((name, n) => `${name}: ${n}`)} }));`,
  });

test.each([
  ["(cb, mod) => () => (mod ||", "(cb, mod) => () => (mod ??"],
  ["get: all[name]", "get: () => all[name]()"],
  ["__defProp({}, ", "__defProp(Object(), "],
  ["__toESMCache_esm", "__otherCache"],
  ["__commonJS", "__otherWrapper"],
])("a bundler that no longer prints %s fails the build", async (old, by) => {
  using directory = tempDir("static-names", {
    "main.mjs": `import a from "script"; console.log(a, require("required"));`,
    ...PACKAGES,
  });
  const entry = join(String(directory), "main.mjs");
  const { outputs, metafile } = await Bun.build({ entrypoints: [entry], target: "bun", metafile: true });
  const printed = await outputs[0].text();
  function load(source: string) {
    const origins = new Origins(source, { sources: [], sourcesContent: [], mappings: "" });
    return emulateLoader({ source, origins, metafile, workers: [], assets: [] }, entry, false);
  }
  expect(load(printed)).toContain("__aboveExports");
  expect(() => load(printed.replaceAll(old, by))).toThrow("unknown helper of the bundler");
});

describe.skipIf(!hasTier)("the names", () => {
  agrees("of the parameter of __commonJS", {
    "main.cjs": `console.log("ran", module.parent); function f(s) { var mod = eval(s); } f("1");`,
  });
  for (const [way, text] of waysToTake(OF_RUNTIME.filter(name => !name.startsWith("__"))))
    agrees(`of the helpers' variables ${way}`, { "main.cjs": text + LOADS }, "--without", "linker");
});
