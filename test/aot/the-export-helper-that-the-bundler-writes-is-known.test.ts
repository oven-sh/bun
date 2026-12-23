import { expect } from "bun:test";
import { bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = {
  "lib.js": `export let count = 1; export const add = (a, b) => a + b; export function bump() { count++; }`,
  "entry.js": `
    import * as lib from "./lib.js";
    for (const ns of [lib]) {
      const { set, enumerable, configurable } = Object.getOwnPropertyDescriptor(ns, "count");
      console.log(typeof set, enumerable, configurable);
      try {
        ns.count = 9;
      } catch (error) {
        console.log(error.name);
      }
      ns.bump();
      const attempt = change => {
        try {
          return change();
        } catch (error) {
          return error.name;
        }
      };
      const redefined = attempt(() => Object.defineProperty(ns, "add", { value: (a, b) => a * b }) === ns);
      console.log(redefined, ns.count, ns.add(3, 4), attempt(() => delete ns.count), Object.keys(ns).sort().join());
    }
  `,
};

// When a helper in src/runtime.js changes, its new text goes into src/aot/known_helpers/published.rs.
test.concurrent.each([
  { deprecatedNamespaceObjectSetters: false, minify: false },
  { deprecatedNamespaceObjectSetters: false, minify: true },
  { deprecatedNamespaceObjectSetters: true, minify: false },
  { deprecatedNamespaceObjectSetters: true, minify: true },
])("the export helper of a bundle built with %j is known", async options => {
  using dir = tempDir("aot-export-helper-of-the-bundler", files);
  const cwd = String(dir);
  await Bun.build({ entrypoints: [join(cwd, "entry.js")], outdir: cwd, naming: "bundle.mjs", ...options });
  const built = await run(
    [
      bunExe(),
      "build",
      "--compile",
      "--aot",
      "--format=esm",
      "--explain=statistics",
      "bundle.mjs",
      "--outfile=program",
    ],
    cwd,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  expect((built.stdout + built.stderr).match(/KnownHelperCalls \d+/)?.[0]).toBe("KnownHelperCalls 1");

  // Without its setters, a namespace object of the bundler keeps each export as it is defined.
  const stdout = options.deprecatedNamespaceObjectSetters
    ? "function true true\ntrue 2 12 true add,bump\n"
    : "undefined true false\nTypeError\nTypeError 2 7 TypeError add,bump,count\n";
  const expected = { stdout, stderr: "", exitCode: 0 };
  expect(await run([bunExe(), "bundle.mjs"], cwd)).toEqual(expected);
  expect(await run([join(cwd, isWindows ? "program.exe" : "program")], cwd)).toEqual(expected);
});
