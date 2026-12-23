// `bun test` runs top-level `vi.mock()`, `jest.mock()` and `vi.hoisted()` in front of the imports of their file. Its
// parser does that (src/js_parser/lower/hoist_test_mocks.rs), and `bun test --aot` does it to its own tree
// (src/aot/load/hoisted_mocks.rs). One specification holds for both: every case of
// test/js/bun/test/mock/mock-hoist.test.ts starts `bun test`, and here each starts it with --aot.
import { expect } from "bun:test";
import { bunEnv, bunExe } from "harness";
import { join } from "node:path";
import { test } from "./supported";

const isolations = [`[]`, `["--isolate"]`, `["--isolate=modules"]`];
const laterConst = "factory can read a later const though an earlier file or a preload loaded the module";

const inAnImportedFile = "a factory in a file that a test imports reads what that file declares below the call";

// A case that comes to agree turns this test red: take it out of its list.
const differs = {
  "a compiled file throws what its factory threw at the mock call, and the factory is not called again": [
    "a CommonJS module is left as it is, and jest.requireActual() returns its exports",
    "a chain of jest.mock()",
    "a factory before jest.requireActual()",
    "a factory below an await of its file",
    "a factory that ends its own mock in the second call leaves the module as it is",
    "a factory that fails in the second call is reported",
    "a factory that rejects over the patch of an earlier mock patches in place, and the end of the mocks restores the module",
    "a factory that vi.fn() made",
    "a file that exports from the module",
    "a file with mocks of two modules, of which the first imports the second",
    "a later const",
    "a module that a preload has mocked: a factory that rejects patches it for the test file",
    "a module that the file imports below the call is loaded with the mock",
    "a module that the test file imports is linked to both: bun:test",
    "a module that the test file imports is linked to both: vitest, which runs its imports one at a time",
    "a test file without a mock call imports the file and the module",
    "a variable of the factory itself",
    "an async factory after vi.importActual()",
    "an async factory before its first await",
    "an async factory before vi.importActual()",
    "an async factory: what the file imports after the rejection is loaded with the mock",
    "an awaited vi.mock() with an async factory after vi.importActual()",
    "an import of the module below the call calls the factory, and the linked importer gets that mock",
    "jest.mock()",
    "the end of the mock restores the module for the importer that was linked to it",
    "the factory is called a second time, and the importer reads the original while it loads: a factory that rejects",
    "the factory is called a second time, and the importer reads the original while it loads: a factory that throws",
    "the global jest",
    "the global vi",
    "top-level code that never ends does not hold the tests of a file that does not wait for it: the event loop has a timer",
    "top-level code that never ends does not hold the tests of a file that does not wait for it: the event loop has nothing to do",
    "top-level code that throws is the only error: a factory that rejects",
    "top-level code that throws is the only error: a factory that rejects, after an await",
    "top-level code that throws is the only error: a factory that throws at the call",
    "top-level code that throws is the only error: a factory that throws at the call, after an await",
    "two files that a module imports, each with a mock of a module that it imports",
    "vi.mock() of bun:test",
    "vi.mock() of vitest",
    "what jest.requireActual() returned in the second call stays the original",
    ...isolations.map(flags => `the files of the issue: ${flags}`),
  ].map(name => `${inAnImportedFile} > ${name}`),
  "a compiled module stays loaded for the next test file": ["jest", "vi"].flatMap(api =>
    isolations.map(flags => `errors > a ${api}.mock() ${laterConst}: ${flags}`),
  ),
  "the transpiler's cache holds no compiled code": isolations.map(
    flags => `modes > a file restored from the transpiler cache: ${flags}`,
  ),
  "the text of a function is what the file says": [
    "imports that stay static > export from, and an import that an export clause names",
  ],
  "an error of the build has its number in front": [
    "errors > an import statement in a CommonJS file is still rejected",
  ],
};

// How many cases of each section of the specification pass.
const sections = {
  "hoisting": 36,
  "imports that stay static": 4,
  "not hoisted": 21,
  "vi.mock(import(path))": 12,
  "modes": 7,
  "a top-level variable in a factory of jest.mock": 18,
  "a top-level variable in a factory of vi.mock": 18,
  [inAnImportedFile]: 4,
  "errors": 3,
  "source locations": 4,
};

test.each(Object.entries(sections))(
  "the specification of plain `bun test` holds compiled: %s",
  async (section, passing) => {
    await using run = Bun.spawn({
      cmd: [
        bunExe(),
        "test",
        "--timeout=120000",
        "-t",
        `^${section.replace(/[.()]/g, "\\$&")} `,
        "--preload",
        join(import.meta.dir, "harness/spawn-bun-test-compiled.ts"),
        join(import.meta.dir, "../js/bun/test/mock/mock-hoist.test.ts"),
      ],
      env: bunEnv,
      cwd: join(import.meta.dir, ".."),
      stdout: "ignore",
      stderr: "pipe",
    });
    const [stderr] = await Promise.all([run.stderr.text(), run.exited]);
    const results = [...stderr.matchAll(/^\((pass|fail)\) (.*?)(?: \[[\d.]+ms\])?$/gm)];
    const named = (result: string) => [...new Set(results.filter(it => it[1] === result).map(it => it[2]))].sort();
    const differing = Object.values(differs)
      .flat()
      .filter(name => name.startsWith(`${section} > `));
    expect(named("fail")).toEqual(differing.sort());
    expect(named("pass")).toHaveLength(passing);
    // A section that is not listed here would run in no case.
    expect(Number(/^ *(\d+) filtered out$/m.exec(stderr)?.[1])).toBe(127 + 53 - passing - differing.length);
  },
);
