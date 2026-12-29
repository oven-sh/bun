import { beforeAll, describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isLinux,
  isWindows,
  libcPathForDlopen,
  MAX_PATH_BYTES,
  normalizeBunSnapshot,
  tempDir,
} from "harness";
import { mkfifo } from "mkfifo";
import { chmodSync, existsSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { open } from "node:fs/promises";
import path from "path";
import { branches, functions, lines, statements, statementsWithExperimentalDecorators } from "./coverage-corpus";

test("coverage crash", () => {
  using dir = tempDir("cov", {
    "demo.test.ts": `class Y {
  #hello
}`,
  });
  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: ["inherit", "inherit", "inherit"],
  });
  expect(result.exitCode).toBe(0);
  expect(result.signalCode).toBeUndefined();
});

test("lcov coverage reporter", () => {
  using dir = tempDir("cov", {
    "demo2.ts": `
import { Y } from "./demo1";

export function covered() {
  // this function IS covered
  return Y;
}

export function uncovered() {
  // this function is not covered
  return 42;
}

covered();
`,
    "demo1.ts": `
export class Y {
#hello;
};
    `,
  });
  const result = Bun.spawnSync([bunExe(), "test", "--coverage", "--coverage-reporter", "lcov", "./demo2.ts"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: ["inherit", "inherit", "inherit"],
  });
  expect(result.exitCode).toBe(0);
  expect(result.signalCode).toBeUndefined();
  expect(normalizeBunSnapshot(readFileSync(path.join(dir, "coverage", "lcov.info"), "utf-8"), dir)).toMatchSnapshot(
    "lcov-coverage-reporter-output",
  );
});

// https://github.com/oven-sh/bun/issues/17501
test.each([
  ["an older one", "an older report"],
  ["an empty directory", {}],
])("the lcov report takes the place of %s", async (_, older) => {
  using dir = tempDir("cov-replace", {
    "demo.ts": `export function demo() {}\n`,
    "demo.test.ts": `import { test } from "bun:test";\nimport { demo } from "./demo";\ntest("demo", demo);\n`,
    "coverage/lcov.info": older,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=lcov"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(readdirSync(path.join(String(dir), "coverage"))).toEqual(["lcov.info"]);
  expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8")).toContain("SF:demo.ts\n");
  expect(exitCode).toBe(0);
});

test("a backslash separates in --coverage-dir", async () => {
  using dir = tempDir("cov-dir-backslash", {
    "lib.ts": `export const one = () => 1;`,
    "a.test.ts": `import { test } from "bun:test"; import { one } from "./lib"; test("t", () => { one(); });`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=lcov", "--coverage-dir=cv\\r", "./a.test.ts"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("1 pass");
  expect(readdirSync(String(dir)).sort()).toEqual(["a.test.ts", "cv", "lib.ts"]);
  expect(readdirSync(path.join(String(dir), "cv", "r"))).toEqual(["lcov.info"]);
  expect(exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/17502
describe("--coverage-reporter without --coverage turns coverage on", () => {
  const files = {
    "math.ts": `export function add(a: number, b: number) {
  return a + b;
}
export function sub(a: number, b: number) {
  return a - b;
}
`,
    "add.test.ts": `import { expect, test } from "bun:test";
import { add } from "./math";
test("add", () => {
  expect(add(1, 2)).toBe(3);
});
`,
    "sub.test.ts": `import { expect, test } from "bun:test";
import { sub } from "./math";
test("sub", () => {
  expect(sub(3, 2)).toBe(1);
});
`,
  };
  const cases = [
    { flags: ["--coverage-reporter=lcov"], lcov: true, table: false },
    { flags: ["--coverage-reporter", "lcov"], lcov: true, table: false },
    { flags: ["--coverage-reporter=text"], lcov: false, table: true },
    { flags: ["--coverage-reporter=text", "--coverage-reporter=lcov"], lcov: true, table: true },
    { flags: ["--coverage-reporter=lcov", "--parallel=2"], lcov: true, table: false },
  ];

  test.concurrent.each(cases.map(c => [c.flags.join(" "), c] as const))(
    "bun test %s",
    async (_, { flags, lcov, table }) => {
      using dir = tempDir("cov-reporter-alone", files);
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", ...flags],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const report = Bun.file(path.join(String(dir), "coverage", "lcov.info"));
      expect({
        lcov: (await report.exists()) && (await report.text()).includes("SF:math.ts"),
        table: / math\.ts +\| +100\.00 +\| +100\.00 +\|/.test(stderr),
        exitCode,
      }).toEqual({ lcov, table, exitCode: 0 });
    },
  );
});

test("coverage excludes node_modules directory", () => {
  using dir = tempDir("cov", {
    "node_modules/pi/index.js": `
    export const pi = 3.14;
    `,
    "demo.test.ts": `
    import { pi } from 'pi';
    console.log(pi);
    `,
  });
  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });
  expect(result.stderr.toString("utf-8")).toContain("demo.test.ts");
  expect(result.stderr.toString("utf-8")).not.toContain("node_modules");
  expect(result.exitCode).toBe(0);
  expect(result.signalCode).toBeUndefined();
});

test("coverage leaves out the modules generated for ?worker, ?init and ?inline, and nothing else that has a query", async () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `[test]\ncoverageSkipTestFiles = true\n`,
    "echo.ts": `postMessage("started");`,
    "empty.wasm": Buffer.from("0061736d01000000", "hex"),
    "lib.ts": `export const used = () => 1;`,
    "preload.ts": `
      Bun.plugin({
        name: "supplies a module",
        setup(build) {
          build.onLoad({ filter: /\\?supplied$/ }, () => ({ contents: "export const supplied = () => 2;", loader: "ts" }));
        },
      });
    `,
    "generated.test.ts": `
      import { expect, test, vi } from "bun:test";
      import EchoWorker from "./echo.ts?worker";
      import EchoSharedWorker from "./echo.ts?sharedworker";
      import init from "./empty.wasm?init";
      import url from "./empty.wasm?inline";
      import { used } from "./lib.ts?again";
      import { supplied } from "./lib.ts?supplied";
      test("uses them", () => {
        vi.stubGlobal("Worker", class {});
        new EchoWorker();
        expect([used(), supplied(), typeof init, typeof EchoSharedWorker, url]).toEqual([1, 2, "function", "function", "data:application/wasm;base64,AGFzbQEAAAA="]);
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--preload", "./preload.ts", "--coverage", "--coverage-reporter=lcov"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toContain("1 pass");
  expect(messagesOf(stderr)).toEqual([]);
  expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8").match(/^SF:.*$/gm)).toEqual([
    "SF:lib.ts",
    "SF:lib.ts?supplied",
  ]);
  expect(exitCode).toBe(0);
});

// Windows doesn't allow `?` in a file name.
test.skipIf(isWindows)("a file with ? in its name is not left out of coverage: it cannot be loaded", async () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `[test]\ncoverageSkipTestFiles = true\n`,
    "named.ts": `export const file = "named.ts";`,
    "named.ts?worker": `export const file = "named.ts?worker";`,
    "only?init.ts": `export const file = "only?init.ts";`,
    "names.test.ts": `
      const results = {};
      for (const specifier of ["./named.ts?x", "./only?init.ts", "./only%3Finit.ts", new URL("./only%3Finit.ts", import.meta.url).href]) {
        results[specifier.replace(/^file:.*\\//, "file:")] = await import(specifier).then(({ file }) => file, error => error.code);
      }
      results.glob = Object.keys(import.meta.glob("./named*"));
      results.worker = typeof (await import("./named.ts?worker")).default;
      console.log("@" + JSON.stringify(results));
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=lcov"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(
    JSON.parse(
      stdout
        .split("\n")
        .find(line => line.startsWith("@"))!
        .slice(1),
    ),
  ).toEqual({
    "./named.ts?x": "named.ts",
    "./only?init.ts": "ERR_MODULE_NOT_FOUND",
    "./only%3Finit.ts": "ERR_MODULE_NOT_FOUND",
    "file:only%3Finit.ts": "ERR_MODULE_NOT_FOUND",
    glob: ["./named.ts"],
    worker: "function",
  });
  expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8").match(/^SF:.*$/gm)).toEqual([
    "SF:named.ts",
  ]);
  expect(exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - single pattern string", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = "ignore-me.ts"
coverageSkipTestFiles = false
`,
    "include-me.ts": `
export function includeMe() {
  return "included";
}
`,
    "ignore-me.ts": `
export function ignoreMe() {
  return "ignored";
}
`,
    "test.test.ts": `
import { test, expect } from "bun:test";
import { includeMe } from "./include-me";
import { ignoreMe } from "./ignore-me";

test("should call both functions", () => {
  expect(includeMe()).toBe("included");
  expect(ignoreMe()).toBe("ignored");
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"test.test.ts:
(pass) should call both functions
---------------|---------|---------|---------|----------|-------------------
File           | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
---------------|---------|---------|---------|----------|-------------------
All files      |  100.00 |  100.00 |  100.00 |   100.00 |
 include-me.ts |  100.00 |  100.00 |  100.00 |   100.00 | 
 test.test.ts  |  100.00 |  100.00 |  100.00 |   100.00 | 
---------------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 2 expect() calls
Ran 1 test across 1 file."
`);
  expect(result.exitCode).toBe(0);
});

test("a directive is no line", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coverageSkipTestFiles = true
`,
    "lib.cjs": `"use strict";
function called() {
  "use strict";
  return 1;
}
function notCalled() {
  "use strict";
  return 2;
}
module.exports = { called, notCalled };
`,
    "lib.test.js": `
import { test, expect } from "bun:test";
const { called } = require("./lib.cjs");
test("calls one function", () => {
  expect(called()).toBe(1);
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"lib.test.js:
(pass) calls one function
-----------|---------|---------|---------|----------|-------------------
File       | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
-----------|---------|---------|---------|----------|-------------------
All files  |   50.00 |   66.66 |   66.66 |   100.00 |
 lib.cjs   |   50.00 |   66.66 |   66.66 |   100.00 | 8
-----------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 1 expect() calls
Ran 1 test across 1 file."
`);
  expect(result.exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - partial coverage without nan", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = "ignore-me.ts"
coverageSkipTestFiles = false
`,
    "include-me.ts": `
export function includeMe() {
  return "included";
}

export function neverCalled() {
  return "never called";
}
`,
    "ignore-me.ts": `
export function ignoreMe() {
  return "ignored";
}
`,
    "test.test.ts": `
import { test, expect } from "bun:test";
import { includeMe } from "./include-me";
import { ignoreMe } from "./ignore-me";

test("should call only some functions", () => {
  expect(includeMe()).toBe("included");
  expect(ignoreMe()).toBe("ignored");
  // Note: neverCalled() is not called, so coverage should be partial
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"test.test.ts:
(pass) should call only some functions
---------------|---------|---------|---------|----------|-------------------
File           | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
---------------|---------|---------|---------|----------|-------------------
All files      |   66.66 |   80.00 |   80.00 |   100.00 |
 include-me.ts |   50.00 |   50.00 |   50.00 |   100.00 | 7
 test.test.ts  |  100.00 |  100.00 |  100.00 |   100.00 | 
---------------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 2 expect() calls
Ran 1 test across 1 file."
`);
  expect(result.exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - array of patterns", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = ["utils/**", "*.config.ts"]
coverageSkipTestFiles = false
`,
    "src/main.ts": `
export function main() {
  return "main";
}
`,
    "utils/helper.ts": `
export function helper() {
  return "helper";
}
`,
    "build.config.ts": `
export const config = { build: true };
`,
    "test.test.ts": `
import { test, expect } from "bun:test";
import { main } from "./src/main";
import { helper } from "./utils/helper";
import { config } from "./build.config";

test("should call all functions", () => {
  expect(main()).toBe("main");
  expect(helper()).toBe("helper");
  expect(config.build).toBe(true);
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"test.test.ts:
(pass) should call all functions
--------------|---------|---------|---------|----------|-------------------
File          | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
--------------|---------|---------|---------|----------|-------------------
All files     |  100.00 |  100.00 |  100.00 |   100.00 |
 src/main.ts  |  100.00 |  100.00 |  100.00 |   100.00 | 
 test.test.ts |  100.00 |  100.00 |  100.00 |   100.00 | 
--------------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 3 expect() calls
Ran 1 test across 1 file."
`);
  expect(result.exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - glob patterns", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = ["**/*.spec.ts", "test-utils/**"]
coverageSkipTestFiles = false
`,
    "src/feature.ts": `
export function feature() {
  return "feature";
}
`,
    "src/feature.spec.ts": `
export function featureSpec() {
  return "spec";
}
`,
    "test-utils/index.ts": `
export function testUtils() {
  return "utils";
}
`,
    "main.test.ts": `
import { test, expect } from "bun:test";
import { feature } from "./src/feature";
import { featureSpec } from "./src/feature.spec";
import { testUtils } from "./test-utils";

test("should call all functions", () => {
  expect(feature()).toBe("feature");
  expect(featureSpec()).toBe("spec");
  expect(testUtils()).toBe("utils");
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"main.test.ts:
(pass) should call all functions

src/feature.spec.ts:
----------------|---------|---------|---------|----------|-------------------
File            | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
----------------|---------|---------|---------|----------|-------------------
All files       |  100.00 |  100.00 |  100.00 |   100.00 |
 main.test.ts   |  100.00 |  100.00 |  100.00 |   100.00 | 
 src/feature.ts |  100.00 |  100.00 |  100.00 |   100.00 | 
----------------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 3 expect() calls
Ran 1 test across 2 files."
`);
  expect(result.exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - lcov reporter", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = "ignore-me.ts"
coverageSkipTestFiles = false
`,
    "include-me.ts": `
export function includeMe() {
  return "included";
}
`,
    "ignore-me.ts": `
export function ignoreMe() {
  return "ignored";
}
`,
    "test.test.ts": `
import { test, expect } from "bun:test";
import { includeMe } from "./include-me";
import { ignoreMe } from "./ignore-me";

test("should call both functions", () => {
  expect(includeMe()).toBe("included");
  expect(ignoreMe()).toBe("ignored");
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage", "--coverage-reporter", "lcov"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let lcovContent = readFileSync(path.join(dir, "coverage", "lcov.info"), "utf-8");
  // Normalize LCOV content for cross-platform consistency
  lcovContent = normalizeBunSnapshot(lcovContent, dir);

  expect(lcovContent).toMatchInlineSnapshot(`
"TN:
SF:include-me.ts
FN:2,includeMe
FNF:1
FNH:1
FNDA:1,includeMe
DA:3,1
LF:1
LH:1
BRF:0
BRH:0
end_of_record
TN:
SF:test.test.ts
FN:6,(anonymous_0)
FNF:1
FNH:1
FNDA:1,(anonymous_0)
DA:6,1
DA:7,1
DA:8,1
LF:3
LH:3
BRF:0
BRH:0
end_of_record"
`);
  expect(result.exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - invalid config type", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = 123
coverageSkipTestFiles = false
`,
    "test.test.ts": `
import { test, expect } from "bun:test";

test("should pass", () => {
  expect(true).toBe(true);
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize error output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"3 | coveragePathIgnorePatterns = 123
                                 ^
error: coveragePathIgnorePatterns must be a string or array of strings
    at <dir>/bunfig.toml:3:30

Invalid Bunfig: failed to load bunfig"
`);
  expect(result.exitCode).toBe(1);
});

test("coveragePathIgnorePatterns - invalid array item", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = ["valid-pattern", 123]
coverageSkipTestFiles = false
`,
    "test.test.ts": `
import { test, expect } from "bun:test";

test("should pass", () => {
  expect(true).toBe(true);
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize error output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"3 | coveragePathIgnorePatterns = ["valid-pattern", 123]
                                                   ^
error: coveragePathIgnorePatterns array must contain only strings
    at <dir>/bunfig.toml:3:48

Invalid Bunfig: failed to load bunfig"
`);
  expect(result.exitCode).toBe(1);
});

test("coveragePathIgnorePatterns - empty array", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = []
coverageSkipTestFiles = false
`,
    "include-me.ts": `
export function includeMe() {
  return "included";
}
`,
    "test.test.ts": `
import { test, expect } from "bun:test";
import { includeMe } from "./include-me";

test("should call function", () => {
  expect(includeMe()).toBe("included");
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"test.test.ts:
(pass) should call function
---------------|---------|---------|---------|----------|-------------------
File           | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
---------------|---------|---------|---------|----------|-------------------
All files      |  100.00 |  100.00 |  100.00 |   100.00 |
 include-me.ts |  100.00 |  100.00 |  100.00 |   100.00 | 
 test.test.ts  |  100.00 |  100.00 |  100.00 |   100.00 | 
---------------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 1 expect() calls
Ran 1 test across 1 file."
`);
  expect(result.exitCode).toBe(0);
});

test("coveragePathIgnorePatterns - ignore all files", () => {
  using dir = tempDir("cov", {
    "bunfig.toml": `
[test]
coveragePathIgnorePatterns = "**"
coverageSkipTestFiles = false
`,
    "include-me.ts": `
export function includeMe() {
  return "included";
}
`,
    "test.test.ts": `
import { test, expect } from "bun:test";
import { includeMe } from "./include-me";

test("should call function", () => {
  expect(includeMe()).toBe("included");
});
`,
  });

  const result = Bun.spawnSync([bunExe(), "test", "--coverage"], {
    cwd: dir,
    env: {
      ...bunEnv,
    },
    stdio: [null, null, "pipe"],
  });

  let stderr = result.stderr.toString("utf-8");
  // Normalize output for cross-platform consistency
  stderr = normalizeBunSnapshot(stderr, dir);

  expect(stderr).toMatchInlineSnapshot(`
"test.test.ts:
(pass) should call function
-----------|---------|---------|---------|----------|-------------------
File       | % Funcs | % Lines | % Stmts | % Branch | Uncovered Line #s
-----------|---------|---------|---------|----------|-------------------
All files  |    0.00 |    0.00 |    0.00 |     0.00 |
-----------|---------|---------|---------|----------|-------------------

 1 pass
 0 fail
 1 expect() calls
Ran 1 test across 1 file."
`);
  expect(result.exitCode).toBe(0);
});

// https://github.com/oven-sh/bun/issues/39930
// One worker executes count(), the other only imports the module.
test("--parallel merges line coverage across workers", async () => {
  using dir = tempDir("cov-parallel-merge", {
    "subject.ts": `await Bun.sleep(100);

export default function count(values: string[]) {
  const count = values.length;

  return count;
}
`,
    "execute.test.ts": `
import { expect, test } from "bun:test";
import count from "./subject.ts";

test("executes the function", () => {
  expect(count(["first", "second"])).toBe(2);
});
`,
    "importOnly.test.ts": `
import { expect, test } from "bun:test";
import count from "./subject.ts";

test("only imports the function", () => {
  expect(typeof count).toBe("function");
});
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=text", "--coverage-reporter=lcov", "--parallel=2"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8");
  const record = lcov.split("end_of_record").find(r => r.includes("SF:subject.ts"));
  expect(record).toBeDefined();
  expect(record).not.toContain("DA:5,");
  expect(record).toMatch(/LF:3\nLH:3\n/);

  expect(stderr).toMatch(/ subject\.ts +\|( +100\.00 \|){4} \n/);
  expect(exitCode).toBe(0);
});

// Each test file waits at import time until the other has started, so the
// two can only make progress in two different workers.
const rendezvous = (me: string, other: string) => `
await Bun.write("${me}.started", "");
for (const deadline = Date.now() + 60_000; !(await Bun.file("${other}.started").exists()); ) {
  if (Date.now() > deadline) throw new Error("${other} never started in another worker");
  await Bun.sleep(5);
}
`;

// https://github.com/oven-sh/bun/issues/40586
// Each worker executes a different function of the same module; the merged
// report must count a function as covered if any worker ran it.
test("--parallel merges function coverage across workers", async () => {
  using dir = tempDir("cov-parallel-fn-merge", {
    "bunfig.toml": `[test]\ncoverageSkipTestFiles = true\ncoverageThreshold = { lines = 1.0, functions = 1.0 }\n`,
    "subject.ts": `export function first() {
  return 1;
}
export function second() {
  return 2;
}
`,
    "first.test.ts": `${rendezvous("first", "second")}
import { expect, test } from "bun:test";
import { first } from "./subject.ts";

test("calls first", () => {
  expect(first()).toBe(1);
});
`,
    "second.test.ts": `${rendezvous("second", "first")}
import { expect, test } from "bun:test";
import { second } from "./subject.ts";

test("calls second", () => {
  expect(second()).toBe(2);
});
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=text", "--coverage-reporter=lcov", "--parallel=2"],
    env: { ...bunEnv, BUN_TEST_PARALLEL_SCALE_MS: "0" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("2 pass");
  expect(stderr).toMatch(/ subject\.ts +\|( +100\.00 \|){4} \n/);
  const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8");
  const record = lcov.split("end_of_record").find(r => r.includes("SF:subject.ts"));
  expect(record).toMatch(/FNF:2\nFNH:2\n/);
  expect(exitCode).toBe(0);
});

test("what is after a rejected await at the top level of a module did not run", async () => {
  using dir = tempDir("cov-top-level-await", {
    "subject.ts": `let ran = 0;
export const first = await 1;
ran++;
try {
  await Promise.reject(new Error());
  ran++;
} catch {
  ran++;
}
export default await ran;
export { ran };
`,
    "subject.test.ts": `
import { expect, test } from "bun:test";
import ran from "./subject.ts";

test("ran", () => {
  expect(ran).toBe(2);
});
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=lcov"],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8");
  const record = lcov.split("end_of_record").find(r => r.includes("SF:subject.ts"));
  expect(record?.match(/^DA:.*$/gm)).toEqual([
    "DA:1,1",
    "DA:2,1",
    "DA:3,1",
    "DA:4,1",
    "DA:5,1",
    "DA:6,0",
    "DA:8,1",
    "DA:10,1",
  ]);
  expect(stderr).toContain(" 1 pass");
  expect(exitCode).toBe(0);
});

// Each case has a subject file of its own. Where a case loads its subject twice,
// one load runs the `if` branch and the other runs the `return` after it.
describe("a file loaded more than once counts every load", () => {
  const esm = `export function covered(n: number): number {
  if (n > 5) {
    return n * 2;
  }
  return n + 1;
}
`;
  const cjs = `exports.covered = function covered(n) {
  if (n > 5) {
    return n * 2;
  }
  return n + 1;
};
`;
  const compiledText =
    Buffer.alloc(12, "\n").toString() +
    "exports.other = function other(n) {\n  if (n > 5) {\n    return 1;\n  }\n  return 2;\n};\nexports.other(1);\n";

  const files = {
    "host-and-graph.ts": esm,
    "two-graphs.ts": esm,
    "cjs-host-and-graph.cjs": cjs,
    "query-strings.ts": esm,
    "overlapping-imports.ts": esm,
    "require-cache.cjs": cjs,
    // https://github.com/oven-sh/bun/issues/35345
    "issue-35345.ts": `export const MODULE_SCOPE = "evaluated";

export function fnA(x: number): number {
  const a = x + 1;
  return a * 2;
}

export function fnB(x: number): number {
  const b = x + 10;
  return b * 3;
}
`,
    "functions.ts": `export function first() {
  return 1;
}
export function second() {
  return 2;
}
export function third() {
  return 3;
}
`,
    "cjs-graph-alone.cjs": cjs,
    "compile-target.cjs": cjs,
    "compile.cjs": `
const Module = require("node:module");
exports.compileAs = (filename, text) => {
  const module = new Module(filename);
  module.filename = filename;
  module._compile(text, filename);
  return module.exports;
};
`,
    // With ONE_LOAD=1 the last three cases leave out the load under test, to compare against.
    "loads.test.ts": `
import { expect, test } from "bun:test";
import { codeCoverageForFile } from "bun:jsc";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { covered as hostAndGraph } from "./host-and-graph.ts";
import { first } from "./functions.ts";
const cjsHostAndGraph = require("./cjs-host-and-graph.cjs");
const compileTarget = require("./compile-target.cjs");

const oneLoad = !!process.env.ONE_LOAD;
// codeCoverageForFile() takes the path as the module loader spells it.
const here = name => join(import.meta.dir, name);

test("host-and-graph.ts", async () => {
  expect(hostAndGraph(1)).toBe(2);
  const hostAlone = codeCoverageForFile(here("host-and-graph.ts"), false);
  using graph = new Bun.ModuleGraph({});
  const subject = await graph.import(here("host-and-graph.ts"));
  expect(graph.run(() => subject.covered(10))).toBe(20);
  console.log(JSON.stringify({ hostAlone, both: codeCoverageForFile(here("host-and-graph.ts"), false) }));
  expect(() => codeCoverageForFile(here("never-loaded.ts"), false)).toThrow("No source for file");
});

test("two-graphs.ts", async () => {
  using a = new Bun.ModuleGraph({});
  using b = new Bun.ModuleGraph({});
  const inA = await a.import(here("two-graphs.ts"));
  const inB = await b.import(here("two-graphs.ts"));
  expect(a.run(() => inA.covered(10))).toBe(20);
  expect(b.run(() => inB.covered(1))).toBe(2);
});

test("cjs-host-and-graph.cjs", async () => {
  expect(cjsHostAndGraph.covered(1)).toBe(2);
  using graph = new Bun.ModuleGraph({});
  const subject = await graph.import(here("cjs-host-and-graph.cjs"));
  expect(graph.run(() => subject.covered(10))).toBe(20);
});

test("query-strings.ts", async () => {
  const a = await import("./query-strings.ts?a");
  const b = await import("./query-strings.ts?b");
  expect(a.covered).not.toBe(b.covered);
  expect(a.covered(10)).toBe(20);
  expect(b.covered(1)).toBe(2);
});

test("overlapping-imports.ts", async () => {
  const [a, b] = await Promise.all([import("./overlapping-imports.ts"), import("./overlapping-imports.ts")]);
  expect(a).toBe(b);
  expect(a.covered(10)).toBe(20);
  expect(b.covered(1)).toBe(2);
});

test("issue-35345.ts", async () => {
  const first = await import("./issue-35345.ts?bun-spec=1");
  expect(first.fnA(1)).toBe(4);
  const second = await import("./issue-35345.ts?bun-spec=2");
  expect(second.fnB(1)).toBe(33);
});

test("require-cache.cjs", () => {
  const a = require("./require-cache.cjs");
  delete require.cache[require.resolve("./require-cache.cjs")];
  const b = require("./require-cache.cjs");
  expect(a.covered).not.toBe(b.covered);
  expect(a.covered(10)).toBe(20);
  expect(b.covered(1)).toBe(2);
});

test("functions.ts", async () => {
  expect(first()).toBe(1);
  using graph = new Bun.ModuleGraph({});
  const subject = await graph.import(here("functions.ts"));
  expect(graph.run(() => subject.second())).toBe(2);
});

test("cjs-graph-alone.cjs", async () => {
  if (oneLoad) {
    expect(require("./cjs-graph-alone.cjs").covered(10)).toBe(20);
    return;
  }
  using graph = new Bun.ModuleGraph({});
  const subject = await graph.import(here("cjs-graph-alone.cjs"));
  expect(graph.run(() => subject.covered(10))).toBe(20);
});

test("compile-target.cjs", async () => {
  expect(compileTarget.covered(1)).toBe(2);
  if (oneLoad) return;
  using graph = new Bun.ModuleGraph({});
  const { compileAs } = await graph.import(here("compile.cjs"));
  const compiled = graph.run(() => compileAs(here("compile-target.cjs"), ${JSON.stringify(compiledText)}));
  expect(compiled.other(10)).toBe(1);
});

test("changed.ts", async () => {
  if (!oneLoad) {
    writeFileSync(here("changed.ts"), ${JSON.stringify(esm)});
    const before = await import("./changed.ts?before");
    expect(before.covered(10)).toBe(20);
  }
  writeFileSync(here("changed.ts"), ${JSON.stringify("export function unused() {\n  return 0;\n}\n" + esm)});
  const after = await import("./changed.ts?after");
  expect(after.covered(1)).toBe(2);
});
`,
  };

  // A plugin's onLoad result gets a new SourceProvider for every load, under --isolate too.
  // https://github.com/oven-sh/bun/issues/40386
  const pluginFiles = {
    "bunfig.toml": `[test]\npreload = ["./plugin.ts"]\n`,
    "plugin.ts": `
import { plugin } from "bun";

plugin({
  name: "passthrough",
  setup(build) {
    build.onLoad({ filter: /plugin-loaded\\.ts$/ }, async ({ path }) => {
      return { contents: await Bun.file(path).text(), loader: "ts" };
    });
  },
});
`,
    "plugin-loaded.ts": esm,
    "a.test.ts": `
import { expect, test } from "bun:test";
import { covered } from "./plugin-loaded.ts";

test("a", () => {
  expect(covered(10)).toBe(20);
});
`,
    "b.test.ts": `
import { expect, test } from "bun:test";
import { covered } from "./plugin-loaded.ts";

test("b", () => {
  expect(covered(1)).toBe(2);
});
`,
  };

  type Row = Record<"functions" | "lines" | "statements" | "branches" | "uncovered", string>;
  async function run(fixture: Record<string, string>, args: string[], env: Record<string, string> = {}) {
    using dir = tempDir("cov-loaded-twice", fixture);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=text", "--coverage-reporter=lcov", ...args],
      env: { ...bunEnv, ...env },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    if (exitCode !== 0) throw new Error(stderr);
    const rows: Record<string, Row> = {};
    for (const line of stderr.split("\n")) {
      const [file, functions, lines, statements, branches, uncovered] = line.split("|").map(column => column.trim());
      if (uncovered !== undefined) rows[file] = { functions, lines, statements, branches, uncovered };
    }
    const lcov: Record<string, string> = {};
    for (const record of readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8").split(
      "end_of_record",
    )) {
      const file = record.match(/^SF:(.+)$/m)?.[1];
      if (file) lcov[file] = record;
    }
    return { rows, lcov, stdout };
  }

  let loaded: Awaited<ReturnType<typeof run>>;
  let oneLoad: Awaited<ReturnType<typeof run>>;
  let pluginUnderIsolate: Awaited<ReturnType<typeof run>>;
  beforeAll(async () => {
    [loaded, oneLoad, pluginUnderIsolate] = await Promise.all([
      run(files, ["./loads.test.ts"]),
      run(files, ["./loads.test.ts"], { ONE_LOAD: "1" }),
      run(pluginFiles, ["--isolate", "./a.test.ts", "./b.test.ts"]),
    ]);
  });

  const fullyCovered: Row = {
    functions: "100.00",
    lines: "100.00",
    statements: "100.00",
    branches: "100.00",
    uncovered: "",
  };

  describe.each([
    ["by the host and by a Bun.ModuleGraph", "host-and-graph.ts"],
    ["by two Bun.ModuleGraphs", "two-graphs.ts"],
    ["CommonJS, by the host and by a Bun.ModuleGraph", "cjs-host-and-graph.cjs"],
    ["under two query strings", "query-strings.ts"],
    ["by two overlapping import()s", "overlapping-imports.ts"],
    ["again after a require.cache delete", "require-cache.cjs"],
  ])("%s", (_, file) => {
    test("is fully covered", () => {
      expect(loaded.rows[file]).toEqual(fullyCovered);
    });
  });

  test("from a plugin's onLoad, by two test files under --isolate", () => {
    expect(pluginUnderIsolate.rows["plugin-loaded.ts"]).toEqual(fullyCovered);
  });

  test("lcov has the functions and the lines of both loads (#35345)", () => {
    expect(loaded.lcov["issue-35345.ts"]).toMatch(/FNF:2\nFNH:2\n/);
    expect(loaded.lcov["issue-35345.ts"]).not.toMatch(/DA:\d+,0\n/);
  });

  test("a function counts if any load ran it, and not if none did", () => {
    // The host runs first(), a graph runs second().
    expect(loaded.rows["functions.ts"]).toEqual({
      functions: "66.66",
      lines: "66.66",
      statements: "66.66",
      branches: "100.00",
      uncovered: "8",
    });
  });

  test("CommonJS, by a Bun.ModuleGraph alone, reports what the host alone reports", () => {
    expect(oneLoad.rows["cjs-graph-alone.cjs"].uncovered).not.toBe("");
    expect(loaded.rows["cjs-graph-alone.cjs"]).toEqual(oneLoad.rows["cjs-graph-alone.cjs"]);
  });

  // It names a file and brings a text of its own. In a graph it runs under a
  // wrapping SourceProvider, like the graph's load of the file itself.
  test("module._compile() in a Bun.ModuleGraph does not count as a load of the file it names", () => {
    expect(oneLoad.rows["compile-target.cjs"].uncovered).not.toBe("");
    expect(loaded.rows["compile-target.cjs"]).toEqual(oneLoad.rows["compile-target.cjs"]);
  });

  test("a file that changed between two loads reports the last text alone", () => {
    expect(oneLoad.rows["changed.ts"].functions).toBe("50.00");
    expect(loaded.rows["changed.ts"]).toEqual(oneLoad.rows["changed.ts"]);
  });

  test("bun:jsc codeCoverageForFile()", () => {
    expect(JSON.parse(loaded.stdout.split("\n").find(line => line.startsWith("{"))!)).toEqual({
      hostAlone: expect.stringMatching(/host-and-graph\.ts \| +100\.00 \| +66\.66 \| +66\.66 \| +50\.00 \| 3$/),
      both: expect.stringMatching(/host-and-graph\.ts \|( +100\.00 \|){4} $/),
    });
  });
});

test("prints the report when a data: URL is longer than the path buffer", async () => {
  using dir = tempDir("cov-long-data", {
    "bunfig.toml": `[test]\ncoverageSkipTestFiles = false\n`,
    "data.test.ts": `
import { test, expect } from "bun:test";

test("imports a data: URL", async () => {
  const url = "data:text/javascript," + encodeURIComponent("export default 1; //") + Buffer.alloc(${MAX_PATH_BYTES}, "x").toString();
  expect((await import(url)).default).toBe(1);
});
`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=text", "--coverage-reporter=lcov"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toContain(" 1 pass");
  expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8")).toContain("SF:data.test.ts\n");
  expect(exitCode).toBe(0);
});

test("decorators on #private members add no functions that a test has to call", async () => {
  using dir = tempDir("cov-private-decorators", {
    "lib.js": `const keep = () => {};
export class Box {
  @keep #field = 1;
  @keep accessor #accessor = 2;
  @keep static #shared = 3;
  @keep #method() {
    return this.#field + this.#accessor;
  }
  @keep get #getter() {
    return Box.#shared;
  }
  @keep set #setter(value) {}
  constructor() {
    this.#setter = this.#method() + this.#getter;
  }
}
`,
    "uncalled.js": `const keep = () => {};
export class Box {
  @keep static #method() {}
}
`,
    "lib.test.js": `import { Box } from "./lib.js"; import "./uncalled.js"; test("box", () => void new Box());`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toMatch(/ lib\.js +\| +100\.00 \| +100\.00 \|/);
  expect(stderr).toMatch(/ uncalled\.js +\| +50\.00 \|/);
  expect(exitCode).toBe(0);
});

test("reports an uncalled function on the last line of a // @bun file without a final newline", async () => {
  using dir = tempDir("cov-no-final-newline", {
    "prebuilt.js": "// @bun\nexport function first() {\n  return 1;\n}\nexport const second = () => 2;",
    "a.test.ts": `
      import { expect, test } from "bun:test";
      import { first } from "./prebuilt.js";
      test("calls first", () => { expect(first()).toBe(1); });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  expect(stderr).toMatch(/prebuilt\.js +\| +50\.00 \|/);
  expect(exitCode).toBe(0);
});

test("objects that are not in the file do not move the lines that are listed", async () => {
  using dir = tempDir("cov-generated-objects", {
    "macro.ts": `export const make = () => ({ a: { b: 1 }, c: [{}] });`,
    "lib.ts": `// 1
// 2
// 3
// 4
import { make } from "./macro.ts" with { type: "macro" };
declare const DEFINED: object;
export const made = make();
export const defined =
  DEFINED;
export const list = [
  {
    one: 1,
  },
];
`,
    "lib.test.ts": `
import { test } from "bun:test";
import * as lib from "./lib.ts";
test("lib", () => { Object(lib); });
`,
  });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "test",
      "--coverage",
      "--coverage-reporter=lcov",
      "--define",
      'DEFINED={"a":1, "b":  { "c": [{  }] }}',
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "ignore",
    stderr: "inherit",
  });
  const exitCode = await proc.exited;
  const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8");
  const record = lcov.split("end_of_record").find(r => r.includes("lib.ts\n"));
  expect(record!.match(/^DA:.*$/gm)).toEqual([7, 9, 10].map(line => `DA:${line},1`));
  expect(exitCode).toBe(0);
});

test("an error has the same position with --coverage", async () => {
  using dir = tempDir("cov-error-position", {
    "lib.ts": `export function disposes() {
  {
    using thrower = { [Symbol.dispose]() { throw new Error("disposed"); } };
    Object(thrower);
  }
}
`,
    "lib.test.ts": `
import { test } from "bun:test";
import { disposes } from "./lib.ts";
test("disposes", () => {
  try {
    disposes();
  } catch (error) {
    console.log(error.stack.split("\\n").find(line => line.includes("at disposes")));
  }
});
`,
  });
  const [plain, covered] = await Promise.all(
    [[], ["--coverage"]].map(async flags => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "test", ...flags],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "ignore",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      return { frame: stdout.split("\n").find(line => line.includes("at disposes")), exitCode };
    }),
  );
  expect(plain.frame).toEndWith("lib.ts:5:3)");
  expect(covered).toEqual(plain);
  expect(plain.exitCode).toBe(0);
});

test("reports an error for a coverage directory longer than the path buffer", async () => {
  // A bunfig value can be longer than the buffer on every platform.
  using dir = tempDir("coverage-dir-too-long", {
    "bunfig.toml": `[test]\ncoverageDir = "${Buffer.alloc(100_000, "c").toString()}"\n`,
    "lib.ts": `export const covered = () => 1;`,
    "covered.test.ts": `
      import { test, expect } from "bun:test";
      import { covered } from "./lib";
      test("covered", () => { expect(covered()).toBe(1); });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=lcov"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  expect(stderr).toContain("(pass) covered");
  expect(stderr).toContain("ENAMETOOLONG: File name too long: Failed to write lcov.info");
  expect(exitCode).toBe(1);
});

// The file has no exports, so an import takes it for an ES module. A .cjs or .cts file has run as CommonJS by then and doesn't run again.
test.concurrent.each([
  ["s.cjs", "in one test", { "a.test.mjs": `require("./s.cjs"); await import("./s.cjs");` }],
  ["s.cjs", "in two test files", { "a.test.mjs": `require("./s.cjs");`, "b.test.mjs": `await import("./s.cjs");` }],
  [
    "s.cjs",
    "by another file",
    { "a.test.mjs": `require("./r.cjs"); await import("./s.cjs");`, "r.cjs": `require("./s.cjs");` },
  ],
  ["s.cts", "in one test", { "a.test.mjs": `require("./s.cts"); await import("./s.cts");` }],
  // require() takes it for an ES module too, so both load the same module.
  ["s.js", "in one test", { "a.test.mjs": `require("./s.js"); await import("./s.js");` }],
])("reports %s, which is required and then imported %s", async (file, _, files) => {
  using dir = tempDir("coverage-require-then-import", {
    "bunfig.toml": `[test]\ncoverageSkipTestFiles = true\ncoverageThreshold = 0.99\n`,
    [file]: `globalThis.f = a => {
  if (a) return 1;
  return 2;
};
f(1);
`,
    ...Object.fromEntries(
      Object.entries(files).map(([name, body]) => [
        name,
        name.includes(".test.") ? `import { test } from "bun:test"; test("loads", async () => { ${body} });` : body,
      ]),
    ),
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--coverage-reporter=text", "--coverage-reporter=lcov"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  const row = (stdout + stderr).split("\n").find(line => line.trim().startsWith(file));
  expect(row?.split("|").map(cell => cell.trim())).toEqual([file, "100.00", "75.00", "80.00", "50.00", "3"]);
  const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf-8");
  expect(lcov.split("end_of_record").find(record => record.includes(`SF:${file}\n`))).toContain(
    "DA:3,0\nDA:5,1\nLF:4\nLH:3",
  );
  // Below the threshold.
  expect(exitCode).toBe(1);
});

// The import() makes a second text of the file, which never runs.
test.concurrent.each([
  [
    "that requires a built-in module",
    `const { join } = require("path");\nexports.a = () => join("a", "b");\nexports.b = () => 2;\n`,
    "",
  ],
  [
    "under another Module.wrapper",
    `exports.a = () => 1;\nexports.b = () => 2;\n`,
    `import Module from "node:module";\nModule.wrapper = [Module.wrapper[0] + " ", Module.wrapper[1]];\n`,
  ],
])("a CommonJS file %s keeps its row if it's required and then imported", async (_, source, setup) => {
  const runs = { "required": "", "required-and-imported": `(await import("./util.js")).a();` };
  const rows: string[][] = [];
  for (const [name, imports] of Object.entries(runs)) {
    using dir = tempDir(`coverage-${name}`, {
      "util.js": source,
      "a.test.mjs": `
        import { test } from "bun:test";
        import { createRequire } from "node:module";
        ${setup}
        test("loads", async () => {
          createRequire(import.meta.url)("./util.js").a();
          ${imports}
        });
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--coverage"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const row = (stdout + stderr).split("\n").find(line => line.trim().startsWith("util.js")) ?? "";
    rows.push(row.split("|").map(cell => cell.trim()));
    expect(exitCode).toBe(0);
  }
  expect(rows[0][0]).toBe("util.js");
  expect(rows[1]).toEqual(rows[0]);
});

async function bun(cwd: string, args: string[], env: NodeJS.Dict<string> = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...args],
    env: { ...bunEnv, ...env },
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

/** The rows of the table but for the first, without white space. */
const rowsOf = (stderr: string) =>
  stderr
    .split("\n")
    .filter(line => / (\d+\.\d\d|-) \|/.test(line))
    .map(line => line.replaceAll(" ", "").replaceAll("\\", "/"));
/** But for those of the type checker and about `Bun.plugin`, which come where this file is run with `--aot`. */
const messagesOf = (stderr: string) =>
  stderr.split("\n").filter(line => /^(error|warn|note): (?!TS\d{4}:|TS100079:)/.test(line));

// The check needs threads at the exit, and waits for them.
const withoutLeakCheck = {
  ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "detect_leaks=0"].filter(Boolean).join(":"),
  BUN_DESTRUCT_VM_ON_EXIT: undefined,
};

// A build with assertions reports test files unless it is told not to.
const bunfig = (...lines: string[]) => ["[test]", "coverageSkipTestFiles = true", ...lines, ""].join("\n");

const notMeasured = (name: string) => `${name}|-|-|-|-|notmeasured`;
const reasons = {
  unread: "Failed to read the file. Coverage is not measured for",
  unparsed: "Failed to parse the code. Coverage is not measured for",
  differs: "The code was not the same each time it was loaded. Coverage is of one version of",
  invalidMap:
    "The source map in the output of a plugin is invalid or an index map, which is not supported. Line numbers are those of the output for",
  otherText:
    "The source map in the output of a plugin is not about the text of the file. Line numbers are those of the output for",
};
const warning = (reason: string, names: string) => `warn: ${reason} ${names}`;

type Kind = "branches" | "statements" | "functions" | "lines";
const unmarked = (text: string) => text.replace(/«.*?»/g, "");
const repeated = (text: string, times: number) => text.replace(/(\d+)»/g, (_, count) => `${count * times}»`);

function vlq(value) {
  let [rest, encoded] = [value < 0 ? -value * 2 + 1 : value * 2, ""];
  do encoded += btoa(String.fromCharCode(((rest & 31) | (rest > 31 ? 32 : 0)) << 2))[0];
  while ((rest >>= 5));
  return encoded;
}

/** `«2:4»` maps to a line and a column of the first source, `«2:4:1»` of the second, and `«»` to none. */
function mappingsOf(code: string) {
  let last = [0, 0, 0, 0];
  const segments = (line: string) =>
    line.matchAll(/«(.*?)»/g).map(({ 1: to, index }) => {
      const [row, column, source = 0] = to.split(":").map(Number);
      const now = [unmarked(line.slice(0, index)).length, source, row - 1, column].slice(0, to ? 4 : 1);
      const deltas = now.map((it, field) => vlq(it - last[field]));
      return (last.splice(0, now.length, ...now), deltas.join(""));
    });
  return code
    .split("\n")
    .map(line => ((last[0] = 0), [...segments(line)].join()))
    .join(";");
}

/** `text` with the entries of a member of `coverage-final.json`. */
function mark(kind: Kind, text: string, file: any) {
  const marks: { line: number; column: number; mark: string }[] = [];
  const add = ({ start }: any, mark: string) => marks.unshift({ ...start, mark });
  if (kind === "statements") for (const key in file.s) add(file.statementMap[key], file.s[key]);
  if (kind === "functions")
    for (const key in file.f)
      add(file.fnMap[key].loc, `${file.fnMap[key].name.replace(`(anonymous_${key})`, "?")} ${file.f[key]}`);
  if (kind === "branches")
    for (const key in file.b) {
      const { loc, locations } = file.branchMap[key];
      locations.forEach((arm: any, index: number) => add(arm.start.line ? arm : loc, file.b[key][index]));
    }
  const lines = text.split("\n");
  for (const { line, column, mark } of marks.sort((a, b) => b.column - a.column)) {
    lines[line - 1] = `${lines[line - 1].slice(0, column)}«${mark}»${lines[line - 1].slice(column)}`;
  }
  return lines.join("\n");
}

/** `text` with the lines of a record of `lcov.info`. */
function markLines(text: string, record: string) {
  const counts = new Map(record.matchAll(/^DA:(\d+),(\d+)$/gm).map(([, line, count]) => [Number(line), `«${count}»`]));
  let line = 0;
  return text.replace(/\r?\n/g, end => (counts.get(++line) ?? "") + end);
}

/** What the reports in `dir` say about `programs`, the first folder of which is the kind of their marks. */
function reported(dir: string, programs: Record<string, string>) {
  const read = (name: string) => readFileSync(path.join(dir, "coverage", name), "utf8");
  const json = JSON.parse(read("coverage-final.json"));
  return mapValues(programs, (text, name) => {
    const [file, kind] = [json[path.join(dir, name)], name.split("/")[0] as Kind];
    if (kind !== "lines") return file && mark(kind, unmarked(text), file);
    return markLines(
      unmarked(text),
      read("lcov.info")
        .split(`SF:${path.normalize(name)}\n`)[1]
        .split("LF:")[0],
    );
  });
}

const mapValues = <T>(object: Record<string, string>, map: (value: string, key: string) => T) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, map(value, key)]));

const latin1 = (text: string) => Buffer.from(text, "latin1");

const react = {
  "node_modules/react/package.json": `{ "name": "react", "version": "19.0.0" }`,
  "node_modules/react/index.js": `export const useMemo = null, none = null;`,
  "node_modules/react/jsx-dev-runtime.js": `export const jsxDEV = () => ({});`,
  "node_modules/react/compiler-runtime.js": `
    export function c(size) {
      globalThis.isCompiled = true;
      return globalThis.cache ?? Array(size).fill(Symbol.for("react.memo_cache_sentinel"));
    }`,
};

describe.concurrent("what is counted", () => {
  const corpus = Object.fromEntries(
    Object.entries({ branches, statements, functions, lines }).flatMap(([kind, programs]) =>
      Object.entries(programs).map(([name, text]) => [`${kind}/${name}`, text.slice(1)]),
    ),
  );
  // `--aot` does not compile these, with or without coverage.
  if (process.env.AOT_CHILDREN_STARTED)
    for (const name of ["punned.tsx", "punned.jsx", "anonymous.ts"]) delete corpus[`branches/${name}`];
  const javascript = Object.fromEntries(Object.entries(corpus).filter(([name]) => name.endsWith(".js")));
  const each = (programs: object, load: (specifier: string) => string) =>
    Object.keys(programs)
      .map(name => load(`"./${name}"`))
      .join("\n");
  const imports = (programs: object) => each(programs, it => `import ${it};`);

  async function check(
    programs: Record<string, string>,
    others: Record<string, string | Buffer>,
    { flags = [] as string[], env = {}, times = 1, bom = "" } = {},
  ) {
    using dir = tempDir("cov-corpus", { ...mapValues(programs, text => bom + unmarked(text)), ...others });
    const args = ["test", "--coverage-reporter=json", "--coverage-reporter=lcov", ...flags];
    const { stderr, exitCode } = await bun(String(dir), args, env);
    expect(messagesOf(stderr)).toEqual([]);
    expect(reported(String(dir), programs)).toEqual(mapValues(programs, text => repeated(text, times)));
    expect(exitCode).toBe(0);
  }

  test("imported", () => check(corpus, { "a.test.ts": imports(corpus) }));

  test.each(["", "\uFEFF"])("not loaded, after %j", bom =>
    check(corpus, { "a.test.ts": "" }, { flags: ["--coverage-include=**"], times: 0, bom }),
  );

  test.each(["// @bun\n", "#!/usr/bin/env bun\n// @bun\n"])("%j", pragma => {
    const programs = mapValues(javascript, text => pragma + text);
    return check(programs, { "a.test.ts": imports(programs) });
  });

  test("// @bun @bun-cjs", () => {
    const programs = {
      "statements/a.js": "// @bun @bun-cjs\n//! a\n(function (exports, require, module) { «1»module; })",
    };
    return check(programs, { "a.test.ts": imports(programs), "b.test.ts": "" }, { flags: ["--parallel=2"] });
  });

  test("after directives", () => {
    const programs = {
      "statements/no-wrapper.js": `"use strict";\n«1»(function (exports, require, module) { «0»module; })`,
      "statements/comments.cjs": `//! a\n"a";\n//! b\n"use strict";\n«1»if (function () { «1»return this; }()) «0»throw 0;`,
      "statements/nothing.js": `"a";\n"b";`,
    };
    return check(programs, { "a.test.ts": imports(programs) });
  });

  test("import()", () => check(corpus, { "a.test.ts": each(corpus, it => `await import(${it});`) }));

  // An `import` reads every export.
  const required = mapValues(corpus, text => text.replace("«1»return 3", "«0»return 3"));
  const requires = (programs: object) => each(programs, it => `require(${it});`);

  test("require()", () => check(required, { "a.test.ts": requires(required) }));

  test("--preload", () =>
    check(corpus, { "a.test.ts": "", "preload.ts": imports(corpus) }, { flags: ["--preload=./preload.ts"] }));

  test.each(["--isolate", "--parallel=2"])("%s", flag => {
    const files = { "a.test.ts": imports(corpus), "b.test.ts": imports(corpus) };
    return check(corpus, files, { flags: [flag], env: { BUN_TEST_PARALLEL_SCALE_MS: "0" }, times: 2 });
  });

  test("in workers", () => {
    const files = {
      "worker.ts": `${imports(javascript)}\npostMessage("loaded");`,
      "a.test.ts": `${imports(javascript)}
        const start = event =>
          new Promise((resolve, onerror) =>
            Object.assign(new Worker("./worker.ts"), { onerror }).addEventListener(event, resolve),
          );
        await start("close");
        await Promise.all([start("message"), start("message")]);`,
    };
    return check(javascript, files, { times: 4 });
  });

  test("by threads at the same time", () => {
    const programs = { "statements/spin.js": `export function spin(i) { «200»while (i--) «200000»continue; }` };
    const files = {
      "worker.ts": `
        import { spin } from "./statements/spin.js";
        onmessage = ({ data: arrived }) => {
          for (let round = 1; round <= 100; round++) {
            Atomics.add(arrived, 0, 1);
            while (Atomics.load(arrived, 0) < 2 * round);
            spin(1000);
          }
          postMessage("done");
        };`,
      "a.test.ts": `
        const arrived = new Int32Array(new SharedArrayBuffer(4));
        const start = () =>
          new Promise((onmessage, onerror) =>
            Object.assign(new Worker("./worker.ts"), { onmessage, onerror }).postMessage(arrived),
          );
        await Promise.all([start(), start()]);`,
    };
    return check(programs, files);
  });

  test.each([
    ["mjs", "", ["--inspect=127.0.0.1:0"]],
    ["cjs", `require("module").wrapper = ["(function (exports) {", "\\n\\n});"];`, []],
  ])("up to the end of a file, if text is added to what is printed: %s", (extension, before, flags) => {
    const programs = { [`statements/end.${extension}`]: "«1»Object(); «1»debugger; «1»debugger;" };
    return check(programs, { "a.test.ts": before + requires(programs) }, { flags: ["--drop=debugger", ...flags] });
  });

  test("a file that is also loaded while it has another text", () => {
    const loads = [
      ["statements/later.cjs", "«1»Object();", "Array();", "Object();"],
      // The transpiler prints them alike.
      ["statements/alike.ts", "export const a = «2»1;", "export const a: 1 = 1;", "export const a = 1;"],
      // With the counters in other places.
      [
        "functions/unlike.ts",
        "namespace A { Set; } Object(() => «? 0»{}); var B; (B => «? 1»{ Set; })(B ||= {});",
        "var A; (A => { Set; })(A ||= {}); Object(() => {}); namespace B { Set; }",
        "namespace A { Set; } Object(() => {}); var B; (B => { Set; })(B ||= {});",
      ],
    ];
    return check(Object.fromEntries(loads), {
      "a.test.ts": `
        for (const [name, now, ...texts] of ${unmarked(JSON.stringify(loads))}) {
          const file = require.resolve("./" + name);
          for (const text of texts) await Bun.write(file, text), delete require.cache[file], require(file);
          await Bun.write(file, now);
        }`,
    });
  });

  test("a file that a plugin returns as it is, and that is loaded without it", () => {
    const test = `
      const file = require.resolve("./statements/same.js");
      require(file), delete require.cache[file];
      Bun.plugin({ setup: build => void build.onLoad({ filter: /same/ }, () => ({ contents: "Object();", loader: "js" })) });
      require(file);`;
    return check({ "statements/same.js": "«2»Object();" }, { "a.test.ts": test });
  });

  test.each<[string, string, string[]]>([
    ["", "\n", []],
    ["", "\r\n", ["--parallel=2"]],
    ["// @bun\n", "\n", []],
  ])("by the source map of a plugin that adds code after %j, with %j and %j", (pragma, newline, flags) => {
    const programs = mapValues(pragma ? javascript : corpus, text =>
      text
        .replace(/^"use strict";.*/, "")
        .replace(/^(?=.)/gm, "/*é汉🎉*/ ")
        .replaceAll("\n", newline),
    );
    const test = `
      ${vlq}
      function load({ path }) {
        let column = 0;
        const back = line => vlq(-column, (column = line.length));
        const [text, loader] = [require("node:fs").readFileSync(path, "utf8"), path.match(/[jt]sx?$/)[0]];
        const added = ${JSON.stringify(pragma)} + "function added(a) { return a ? () => 1 : 2; }\\n";
        const mappings = added.replace(/.*\\n/g, ";") + text.replace(/(.*)\\r?\\n/g, (_, line, at) => (at ? "AAC" : "AAA") + back(line) + ",CAAC".repeat(line.length) + ";");
        const map = JSON.stringify({ version: 3, sources: [""], mappings });
        return { contents: added + text + "\\n//# sourceMappingURL=data:application/json;charset=utf-8;base64," + btoa(map), loader };
      }
      Bun.plugin({ setup: build => void build.onLoad({ filter: /(branches|statements|functions|lines).[^/\\\\]+$/ }, load) });
      ${each(programs, it => `await import(process.cwd() + ${it}.slice(1));`)}`;
    return check(programs, { "a.test.ts": test, "b.test.ts": "" }, { flags });
  });

  test("a file that is too large for one message of --parallel", () => {
    const programs = { "branches/large.js": `//${Buffer.alloc(3 << 20, "-")}\nObject ? «1»1 : «0»2;` };
    return check(programs, { "a.test.ts": imports(programs), "b.test.ts": "" }, { flags: ["--parallel=2"] });
  });

  test("CRLF", () => {
    const programs = mapValues(corpus, text => text.replaceAll("\n", "\r\n"));
    return check(programs, { "a.test.ts": imports(programs) });
  });

  test.each(["", "// @bun\n"])("columns are in UTF-16 code units after %j", pragma => {
    const programs = mapValues(pragma ? javascript : corpus, text => pragma + text.replace(/^(?=.)/gm, "/*é汉🎉*/ "));
    return check(programs, { "a.test.ts": imports(programs) }, { bom: pragma ? "" : "\uFEFF" });
  });

  test.each([
    ["", 1],
    ["", 0],
    ["// @bun\n", 1],
  ])("columns are those of the decoded text if it is not UTF-8, after %j, loaded %d times", (pragma, times) => {
    const comments = ["\xfc", "\xa9", "\xe4\xb8", "\xf0\x9f\x8e", "\xed\xa0\x80", "\xc0\x80", "\xc3\xa9\xfc\xc3\xa9"];
    const program = (decode: (it: string) => string) =>
      pragma + comments.map(it => `/*${decode(it)}*/ Object ? «1»1 : «0»2; //${decode(it)}`).join("\n");
    const programs = { "branches/a.js": program(it => latin1(it).toString()) };
    const files = { "branches/a.js": latin1(unmarked(program(String))), "a.test.ts": times ? imports(programs) : "" };
    return check(programs, files, { flags: ["--coverage-include=**"], times });
  });

  test("a second byte order mark is a column", () => {
    const programs = { "branches/a.js": "\uFEFFObject ? «1»1 : «0»2;" };
    return check(programs, { "a.test.ts": imports(programs) }, { bom: "\uFEFF" });
  });

  test("after comments that are printed", () => {
    const programs = mapValues(corpus, text => text.replace(/^(?=.)/gm, "/*!*/ ") + "//!");
    return check(programs, { "a.test.ts": imports(programs) });
  });

  test("while node:inspector measures too", () => {
    const test = `
      import inspector from "node:inspector/promises";
      const session = new inspector.Session();
      session.connect();
      await session.post("Profiler.enable");
      await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
      ${each(corpus, it => `await import(${it});`)}`;
    return check(corpus, { "a.test.ts": test });
  });

  test.each([
    ["the interpreter alone", { BUN_JSC_useJIT: "0" }],
    ["no interpreter", { BUN_JSC_useLLInt: "0" }],
    ["no source maps", { BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS: "1" }],
  ])("with %s", (_, env) => check(corpus, { "a.test.ts": imports(corpus) }, { env }));

  test.each([
    `"experimentalDecorators": true`,
    `"experimentalDecorators": true, "emitDecoratorMetadata": true, "useDefineForClassFields": false`,
  ])("%s", options => {
    const programs = { "statements/decorators.ts": statementsWithExperimentalDecorators };
    return check(programs, {
      "a.test.ts": imports(programs),
      "tsconfig.json": `{ "compilerOptions": { ${options} } }`,
    });
  });

  test(`"useDefineForClassFields": false`, () => {
    const programs = {
      "branches/fields.ts": `
        const keep = (value: any, context: any) => {};
        class Fields extends Object {
          assigned = class { @keep method() {} };
          constructor(v: number) { Object(), «2»v && «1»v, super(), «2»v || «1»v; }
        }
        «0»«1»if (new Fields(0).assigned.name + new Fields(1).assigned.name) throw new Error("it has a name");
        «0»«1»if (!String(Fields).includes("Object(), v && v;")) throw new Error(String(Fields));
      `,
    };
    return check(programs, {
      "a.test.ts": imports(programs),
      "tsconfig.json": `{ "compilerOptions": { "useDefineForClassFields": false } }`,
    });
  });

  test.each([
    ["import", corpus, imports],
    ["require()", required, requires],
  ])("from the transpiler cache, by %s", async (_, small, loads) => {
    // It leaves out a file of less than 4 KB.
    const programs = mapValues(small, text => `//${Buffer.alloc(4096, "-")}\n${text}`);
    using cache = tempDir("cov-corpus-cache", {});
    const env = {
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: String(cache),
      BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: "1",
    };
    const written = () =>
      readdirSync(String(cache)).map(name => statSync(path.join(String(cache), name), { bigint: true }).mtimeNs);
    await check(programs, { "a.test.ts": loads(programs) }, { env });
    const entries = written();
    expect(entries).not.toBeEmpty();
    await check(programs, { "a.test.ts": loads(programs) }, { env });
    expect(written()).toEqual(entries);
  });

  test("with the bytecode of a run without coverage in NODE_COMPILE_CACHE", async () => {
    const programs = {
      "branches/lib.mjs": `export const pick = v => (v ? «1»1 : «0»2);`,
      "branches/lib.cjs": `exports.pick = v => (v ? «1»1 : «0»2);`,
    };
    using dir = tempDir("cov-compile-cache", {
      ...mapValues(programs, unmarked),
      "a.test.ts": each(programs, it => `require(${it}).pick(1);`),
    });
    const env = { NODE_COMPILE_CACHE: path.join(String(dir), "cache"), NODE_DEBUG_NATIVE: "COMPILE_CACHE" };
    const without = await bun(String(dir), ["test"], env);
    expect(messagesOf(without.stderr)).toEqual([]);
    expect(without.exitCode).toBe(0);
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-reporter=json"], env);
    expect(stderr.match(/lib\.\w+(?= was accepted)/g)).toEqual(["lib.mjs", "lib.cjs"]);
    expect(reported(String(dir), programs)).toEqual(programs);
    expect(exitCode).toBe(0);
  });

  async function printed(...options: string[]) {
    using dir = tempDir("cov-corpus-places", {
      ...mapValues(corpus, unmarked),
      "bunfig.toml": bunfig(...options),
      "a.test.ts": `
        import { checkCoverageCounters } from "bun:internal-for-testing";
        const all = ${JSON.stringify(Object.keys(corpus))}.map(it => [it, ...checkCoverageCounters(require.resolve("./" + it))]);
        await Bun.write("printed.json", JSON.stringify(all).replaceAll(JSON.stringify(process.cwd()).slice(1, -1), ""));`,
    });
    expect((await bun(String(dir), ["test", "--coverage"])).exitCode).toBe(0);
    const all: [string, string, number, number, ...number[]][] = await Bun.file(`${dir}/printed.json`).json();
    return all;
  }

  test("every counter has a place in what is printed, and JavaScriptCore generates code for it", async () => {
    const lost = (await printed()).filter(([, , counters, placed, ...unused]) => placed !== counters || unused.length);
    // The function in `typeof function () {}`
    expect(lost.map(([name, , counters, placed, ...unused]) => [name, counters - placed, unused])).toEqual([
      ["functions/functions.ts", 1, []],
    ]);
  });

  test("the counters do not change what is printed", async () => {
    // These are found in what is printed.
    const [counted, plain] = await Promise.all([printed(), printed("coverageIgnoreSourcemaps = true")]);
    // But for `a = o.a, b = o.b`, which is printed as a pattern.
    const code = (it: string[]) =>
      it[1].replace(/(?<=, )\["(\w+)"\]: (\1\b)?/g, (_, key, isSame) => (isSame ? key : `${key}: `));
    expect(counted.map(code)).toEqual(plain.map(code));
  });

  test("code that is optimized", () => {
    const programs = {
      "branches/hot.js": `
        const some = [null, { a: null }, { a: { b: 1 } }];
        function inlined(i) {
          return i % 3 ? «2000»1 : «1000»2;
        }
        function hot(i, given = «1500»inlined) {
          «1»«2999»if (i === 2999) some.length.toString();
          try {
            «30»«2970»if (i % 100 === 0) null.throws;
          } «30»catch {}
          switch (i % 3) {
            «1000»case 0:
            «2000»case 1:
          }
          return «3000»some[i % 3]?.a?.b ?? «2000»given;
        }
        for (let i = 0; i < 3000; i++) inlined(i), hot(i, i % 2 ? «1500»inlined : «1500»undefined);
      `,
    };
    const env = { BUN_JSC_jitPolicyScale: "0.0005", BUN_JSC_useConcurrentJIT: "0" };
    return check(programs, { "a.test.ts": imports(programs) }, { env });
  });

  test("code that is thrown away and generated again", () => {
    const programs = { "branches/again.js": `export const pick = v => (v ? «2»1 : «1»2);` };
    return check(programs, {
      "a.test.ts": `
        import inspector from "node:inspector/promises";
        import { pick } from "./branches/again.js";
        pick(1);
        const session = new inspector.Session();
        session.connect();
        await session.post("Profiler.enable");
        await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
        pick(0);
        await session.post("Profiler.stopPreciseCoverage");
        pick(1);`,
    });
  });

  test("a function that is called before its module runs", () => {
    const programs = {
      "branches/cycle.ts": `import "../early.ts";\nexport function hoisted(v: unknown) { return v ? «1»1 : «0»2; }`,
    };
    const early = `import { hoisted } from "./branches/cycle.ts"; hoisted(1);`;
    return check(programs, { "early.ts": early, "a.test.ts": imports(programs) });
  });

  test("a module that throws while it loads", () => {
    const programs = { "statements/throws.ts": `«1»Object(1); «1»null!.a; «0»Object(2);` };
    return check(programs, { "a.test.ts": `await import("./statements/throws.ts").catch(() => {});` });
  });

  test("a class that is moved to the start of a module that throws", () => {
    const programs = { "statements/moved.js": `«1»null.a;\n«1»class A {}\n/** @typedef {A} B */\n«1»class C {}` };
    return check(programs, { "a.test.ts": `await import("./statements/moved.js").catch(() => {});` });
  });

  test("the label of a function that is moved to the start of a module that throws", () => {
    const programs = { "statements/moved.js": `var a, b;\n«1»c: function a() {}\n«1»null.a;\n«0»d: function b() {}` };
    return check(programs, { "a.test.ts": `await import("./statements/moved.js").catch(() => {});` });
  });

  test.each([
    ["mentions.js", `«1»«0»if (typeof module === "object") {}\n1 ? «1»typeof module : «0»0;`],
    ["members.ts", `enum E { A = 1, B = A ? «1»2 : «0»3 }\n«1»if (E.B === 2) {} else «0»module.exports = 1;`],
  ])("code that is left out without coverage, and says what kind of module the file is: %s", (name, text) => {
    const programs = { [`branches/${name}`]: text };
    return check(programs, { "a.test.ts": imports(programs) });
  });

  test("a file that runs though TypeScript reports a syntax error", () => {
    const programs = {
      "statements/1084.ts": `/// <reference />\n«1»Map;`,
      "statements/1381.jsx": `/** @jsxRuntime classic */\n/** @jsx Object */\n«1»<p>}</p>;`,
      "statements/1382.jsx": `/** @jsxRuntime classic */\n/** @jsx Object */\n«1»<p>></p>;`,
      "statements/1385.ts": `let a: 1 | () => 1 = «1»1;`,
      "statements/1386.ts": `let a: 1 | new () => 1 = «1»1;`,
      "statements/1387.ts": `let a: 1 & () => 1 = «1»1;`,
      "statements/1388.ts": `let a: 1 & new () => 1 = «1»1;`,
      "statements/1453.ts": `/// <reference types="a" resolution-mode="esm" />\n«1»Map;`,
      "statements/1477.ts": `«1»Array<1>.of(() => «0»1);`,
      "statements/2880.ts": `let a: import("a", { assert: { "resolution-mode": "import" } }).A = «1»1;`,
      "statements/18030.ts": `«1»class A { static #a = «1»A; static b = «1»A?.#a?.b?.c.#a(() => «0»1); }`,
      "statements/no-type.ts": `«1»Object((a): => { «0»a; });`,
      "statements/spread.js": `var async; «1»() => «0»async(...() => { «0»async; });`,
      "statements/call.js": `var async = «1»Object;\n«1»async ()\n{ «1»async; }`,
      "statements/attribute.jsx": `/** @jsxRuntime classic */\n/** @jsx Object */\n«1»<p extends a="b" />;`,
      "statements/with.ts": `export * as a from "../a.json"\n  with { type: "json" };\n«1»Map;`,
      "statements/let.cts": `var let; «1»if (!module) «0»let\n«1»module`,
    };
    return check(programs, { "a.test.ts": imports(programs), "a.json": "{}" });
  });

  const decorated = { "statements/decorated.ts": `«1»class A { @Object?.is a = «0»1; }` };
  test.each<[string, string[]]>([
    ["experimentalDecorators", []],
    ["experimentalDecorators", ["--parallel=2"]],
    ["emitDecoratorMetadata", ["--parallel=2"]],
  ])("a decorator that takes %j, with %j", (option, flags) => {
    const tsconfig = `{ "compilerOptions": { "${option}": true } }`;
    return check(decorated, { "a.test.ts": imports(decorated), "b.test.ts": "", "tsconfig.json": tsconfig }, { flags });
  });

  test.each([imports, requires])(`a package with the "aot" condition, which has its own options`, loads => {
    const others = {
      "a.test.ts": loads(decorated),
      "statements/package.json": `{ "exports": { "aot": "./a.ts" }, "compilerOptions": { "experimentalDecorators": true } }`,
    };
    return check(decorated, others, { flags: ["--conditions=aot"] });
  });

  test("both kinds of decorators in files that are not loaded", () => {
    const programs = { ...decorated, "statements/standard.ts": `«0»Object(@Object class { accessor a = «0»1; });` };
    return check(programs, { "a.test.ts": "" }, { flags: ["--coverage-include=**"], times: 0 });
  });

  test("the deepest file that require() can load", async () => {
    using dir = tempDir("cov-deep", {
      "bunfig.toml": bunfig(),
      "a.test.js": `
        for (let [low, high] = [1, 1 << 15]; high - low > low / 16; ) {
          const depth = (low + high) >> 1;
          await Bun.write(depth + ".js", Buffer.alloc(depth, "!") + "Object;");
          try { require("./" + depth + ".js"), low = depth; } catch { high = depth; }
        }`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(messagesOf(stderr)).toEqual([]);
    expect(rowsOf(stderr).length).toBeGreaterThan(1);
    expect(exitCode).toBe(0);
  });

  test("the values of macros and of --define", () => {
    const programs = {
      "branches/values.ts": `
        import { object } from "../macro.ts" with { type: "macro" };
        const OBJECT = object();
        const { list: LIST } = object();
        const all = (v?: unknown) => [«2»v ?? «1»OBJECT, «2»v ?? «1»OBJECT.a, «2»v ?? «1»LIST, v ? «1»DEFINED : «1»DEFINED.a];
        all(), «1»all(1) && «1»DOTTED["a"];
      `,
      "branches/defaults.ts": `
        import { echo } from "../macro.ts" with { type: "macro" };
        const { a = «1»1, c: { d = «1»3 } } = echo({ a: undefined, c: { d: undefined } }), [b = «1»2] = echo([undefined]);
        globalThis.a = [«1»a === 1 || «0»0, «1»echo(b) === 2 || «0»0, «1»d === 3 || «0»0];
      `,
      "branches/numbers.ts": `[0, 1].map(v => [v ? «1»OFFSET! ** 2 : «1»0, «2»v && «1»LIMIT!.toFixed(v)]);`,
      "branches/define.ts": `globalThis.a = LONG, v => [«0»v ?? «0»1, «0»v ?? «0»1, «0»v ?? «0»1];`,
      "branches/json.ts": `import { json } from "../macro.ts" with { type: "macro" };\nglobalThis.a = json(), v => [«0»v ?? «0»1, «0»v ?? «0»1, «0»v ?? «0»1];`,
    };
    // An item starts at the offset that one `1` has in its file.
    const long = JSON.stringify({ items: Array(100).fill([]) });
    const macro = `
      export const object = () => ({ a: 1, list: [2, 3] });
      export const echo = value => value;
      export const json = () => Response.json(${long});`;
    const flags = ["--define", `DEFINED={"a":[{}]}`, "--define", `LONG=${long}`, "--define", "DOTTED.a=1"];
    flags.push("--define=OFFSET=-1", "--define=LIMIT=5");
    // A macro that returns a Response leaks.
    return check(programs, { "macro.ts": macro, "a.test.ts": imports(programs) }, { flags, env: withoutLeakCheck });
  });

  test("a test file whose mocks are hoisted", () => {
    const programs = {
      "statements/a.test.ts": `
        import { test, vi } from "vitest";
        import { value } from "../mocked.ts";
        const { made } = «1»vi.hoisted(() => («1»{ made: 1 }));
        «1»test("a", () => { «1»value; «1»value.toString(); });
        «1»vi.mock("../mocked.ts", () => («1»{ value: made }));
      `,
    };
    const others = { "mocked.ts": "export const value = 0;", "bunfig.toml": "[test]\ncoverageSkipTestFiles = false\n" };
    return check(programs, others);
  });

  test("--react-compiler", () => {
    const programs = {
      "branches/component.jsx": `
        function Component({ items, title = «1»"none" }) {
          «1»«1»if (!items) return <p>{title}</p>;
          const shown = items.filter(item => «2»item?.shown ?? «1»false);
          return <ul title={«1»title && «1»title.trim()}>{shown.length ? «1»shown : «0»<li />}</ul>;
        }
        Component({});
        Component({ items: [null, { shown: true }], title: "some" });
        «0»«1»if (!globalThis.isCompiled) throw new Error("It is not compiled");
      `,
      "branches/rewritten.tsx": `
        import * as React from "react";
        function Component({ item }) {
          const members = [«1»item || «0»React.none, «1»item && «1»React["none"], «1»React.none?.a ?? «1»item];
          const title = item ? «1»void 0 : «0»(React).none!;
          let assigned = [(item).a?.b, item?.["a"], «1»item && «1»item["a"]];
          Object(«1»item || («0»assigned = 1), («1»assigned = item) || «0»item, «1»item || «0»React.none());
          Object(<p title={(() => ({ data: true ? «1»1 : /* v8 ignore next */ 2 }))()} />);
          return <p title={title}>{members}{assigned}{«1»React.none ?? «1»item}</p>;
        }
        globalThis.isCompiled = false;
        Component({ item: 1 });
        «0»«1»if (!globalThis.isCompiled) throw new Error("It is not compiled");
      `,
      "branches/folded.jsx": `
        function Component() {
          const no = false, yes = true;
          «0»«1»if (no) return <br />;
          «1»«0»if (yes) Object();
          try { «0»«1»if (no) Object(); Object(); } «0»catch {}
          return <p>{[1].map(() => { «0»«1»if (no) Object(); })}{(() => { «0»«1»if (Object.none) Object(); })()}</p>;
        }
        globalThis.isCompiled = false;
        Component();
        «0»«1»if (!globalThis.isCompiled) throw new Error("It is not compiled");
      `,
      "statements/inlined.jsx": `
        import * as React from "react";
        import { useMemo } from "react";
        function Component({ item }) {
          const first = «1»useMemo(() => «1»[item], [item]);
          const value = «1»useMemo(() => { «1»return [first]; }, [first]);
          const named = «1»useMemo(() => { const list = «1»[value]; «1»list.push(item); «1»return list; }, [value, item]);
          «1»return <p>{named.map(() => { «2»<br />; })}{named.map(() => { «2»<br />; «2»return item; })}</p>;
        }
        «1»Component({});
        function Operands({ item }) {
          const moved = «1»useMemo(() => { const none = «1»React.none; «1»return item ? none.a() : []; }, [item]);
          «1»return <p title={useMemo(() => «1»"b", [])}>{moved}</p>;
        }
        «1»Operands({});
        const useList = «1»item => «1»useMemo(() => «1»[item], [item]);
        «1»useList();
        const Memoized = «1»() => «2»<br />;
        «1»globalThis.cache = [Symbol.for("react.memo_cache_sentinel")];
        «1»Memoized(), Memoized();
      `,
      "statements/removed.jsx": `
        function Breaks({ a }) { «1»switch (a) { case 1: { «1»a.none(); «0»break; } } «0»return <p>{a}</p>; }
        function Unused({ a }) { «1»a.none(); const unused = «0»1; «0»return <p>{a}</p>; }
        function Loops({ a }) { «1»for (let i = «1»0, unused = «1»1; i < a; i++) { «1»continue; } «1»return <p>{a}</p>; }
        export function Pure({ a }) { «1»a ?? 1; «1»a ? 1 : 2; «1»if (!"a") «0»require("none"); «1»return <p>{a}</p>; }
        «1»for (const it of [Breaks, Unused, Loops, Pure]) {
          «4»globalThis.isCompiled = false;
          «4»try { «4»it({ a: 1 }); } catch {}
          «4»if (!globalThis.isCompiled) «0»throw new Error(it.name + " is not compiled");
        }
      `,
      "statements/helpers.jsx": `
        const Slots = «1»() => («1»{ a: <br /> }), Items = «1»() => «1»new Set([<br />]);
        «1»globalThis.isCompiled = false;
        «1»Slots(), Items();
        «1»if (globalThis.isCompiled) «0»throw new Error("It is compiled");
      `,
    };
    const others = { ...react, "a.test.ts": imports(programs) };
    return check(programs, others, { flags: ["--react-compiler"] });
  });
});

test.concurrent("the React Compiler infers the same", async () => {
  using dir = tempDir("cov-same-inference", {
    ...react,
    "lib.jsx": `
      export function Loop({ input }) {
        const list = [];
        while (true) { if (list.push(1)) break; }
        list.push(input.a.b);
        return <p>{list}</p>;
      }
      export function Try({ input }) {
        let text = "";
        try { text += input.a; } catch { text += "none"; }
        return <p>{text}</p>;
      }
      export function Catch({ input }) {
        for (const key of ["none"]) try { Object(input[key].a); } catch { const unused = input.a; continue; }
        return <p />;
      }`,
    "a.test.js": `
      import * as lib from "./lib.jsx";
      for (const it of Object.values(lib)) {
        let reads = 0;
        const render = () => it({ input: { get a() { return reads++, { b: 1 }; } } });
        globalThis.cache = Array(8).fill(Symbol.for("react.memo_cache_sentinel"));
        globalThis.isCompiled = false;
        console.log(it.name, render() === render(), isCompiled, reads);
      }`,
  });
  const run = (...flags: string[]) => bun(String(dir), ["test", "--react-compiler", ...flags]);
  const [plain, covered] = await Promise.all([run(), run("--coverage")]);
  expect(plain.stdout).toEndWith("\nCatch true true 2\nLoop true true 4\nTry false false 2\n");
  expect(covered.stdout).toBe(plain.stdout);
  expect([plain.exitCode, covered.exitCode]).toEqual([0, 0]);
});

test.concurrent("the code that runs does not change", async () => {
  using dir = tempDir("cov-same-code", {
    "lib.js": `
      export const brackets = (() => { const KEY = "b"; return String(a => [a["b"], a[KEY], a["b" + "c"]]); })();
      export const named = [(() => { let a; a ??= () => {}; return a.name; })(), (({ b = class {} }) => b.name)({})];
      export const unnamed = [
        ((a = ({}.x ??= () => {})) => a.name)(),
        (b => ([b = {}.x ??= () => {}] = [], b.name))(),
        new (class { c = {}.x ??= () => {}; })().c.name,
      ];
      export const text = String(function (a = 1) { return a ? a?.b : a && 2; });
      export const countDown = n => (n ? countDown(n - 1) : "no stack overflow");
      export const catchDown = n => { try { if (n) throw n; } catch { return catchDown(n - 1); } };
      export const stacks = [null, { get b() { throw Error(); } }].map(o => {
        try { var first = 1, a = o["a"],\nb = o.b; } catch (error) { return error.stack; }
      });
      export const keys = Reflect.ownKeys(globalThis).length;
      export { default as textInPackage } from "package";`,
    "node_modules/package/index.js": `export default String(function () { if (false) return true; });`,
    "a.test.js": `import * as lib from "./lib.js"; console.log({ ...lib }, lib.countDown(100_000), lib.catchDown(100_000));`,
  });
  const [plain, covered] = await Promise.all([bun(String(dir), ["test"]), bun(String(dir), ["test", "--coverage"])]);
  expect(plain.stdout).toContain("no stack overflow");
  expect(covered.stdout).toBe(plain.stdout);
  expect(covered.exitCode).toBe(0);
});

test.concurrent.each([
  `var module = module || {}`,
  `var module = module ?? {}`,
  `var module = typeof module === "object" ? module : {}`,
  `var a = 1, module = module`,
])("module.require() stays after %j, as without coverage", async declaration => {
  using dir = tempDir("cov-var-module", {
    "lib.cjs": `${declaration}; console.log(String(() => module.require("node:fs")));`,
    "a.test.js": `import "./lib.cjs";`,
  });
  const [plain, covered] = await Promise.all([bun(String(dir), ["test"]), bun(String(dir), ["test", "--coverage"])]);
  expect(plain.stdout).toContain(`() => module.require("node:fs")`);
  expect(covered.stdout).toBe(plain.stdout);
  expect(covered.exitCode).toBe(0);
});

test.concurrent("an error quotes the code as it is written", async () => {
  const calls = [`o[true && "n"]()`, "o.n((0 || -1) ** 2)", "o.n(1 && 0 ? 1 : 2)", "o.n(o.a ?? (o.b || 1))"];
  using dir = tempDir("cov-quoted", {
    "lib.js": `export default [${calls.map(it => `o => ${it}`)}];`,
    "a.test.js": `import all from "./lib.js"; for (const it of all) try { it({}); } catch (e) { console.log(e.message); }`,
  });
  const { stdout, exitCode } = await bun(String(dir), ["test", "--coverage"]);
  expect(stdout.match(/(?<=\(In ').*?(?=',)/g)).toEqual(calls);
  expect(exitCode).toBe(0);
});

test.concurrent.each([
  ["--coverage", "a.b"],
  ["--coverage --inspect=127.0.0.1:0", `a["b"]`],
])("brackets are read as in a file that is not covered: %s", async (flags, text) => {
  const code = `globalThis.config = { name: "written" };\nconsole.log(config["name"], String(a => a["b"]));`;
  using dir = tempDir("cov-define", {
    "bunfig.toml": bunfig(),
    "lib.js": code,
    "a.test.js": `require("./lib.js");\n${code}`,
  });
  const { stdout, exitCode } = await bun(String(dir), ["test", `--define=config.name="defined"`, ...flags.split(" ")]);
  expect(stdout).toEndWith(`\ndefined (a) => ${text}`.repeat(2) + "\n");
  expect(exitCode).toBe(0);
});

test.concurrent("the debugger finds a function by the property that it is assigned to", async () => {
  using dir = tempDir("cov-symbolic-breakpoint", {
    "lib.ts": `namespace N { export const a = 1, found = function () {}; } N.found();`,
    "a.test.js": `import "./lib.ts";`,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "test", "--coverage", "--inspect-wait=127.0.0.1:0"],
    cwd: String(dir),
    env: bunEnv,
    stdio: ["ignore", "ignore", "pipe"],
  });
  const seen: string[] = [];
  let stderr = "";
  let socket: WebSocket | undefined;
  for await (const chunk of proc.stderr.pipeThrough(new TextDecoderStream())) {
    stderr += chunk;
    const url = Bun.stripANSI(stderr).match(/ws:\/\/\S+(?=\s)/)?.[0];
    if (socket || !url) continue;
    let id = 0;
    const send = (method: string, params?: object) => socket!.send(JSON.stringify({ id: ++id, method, params }));
    socket = new WebSocket(url);
    socket.onclose = () => seen.length || proc.kill();
    socket.onopen = () => {
      send("Debugger.enable");
      send("Debugger.setBreakpointsActive", { active: true });
      send("Debugger.addSymbolicBreakpoint", { symbol: "found" });
      send("Inspector.initialized");
    };
    socket.onmessage = ({ data }) => {
      const { method, params, error } = JSON.parse(data);
      if (error) seen.push(error.message);
      if (method !== "Debugger.paused") return;
      send("Debugger.resume");
      seen.push(params.data?.name ?? params.reason);
    };
  }
  socket?.close();
  expect(seen).toEqual(["found"]);
  expect(stderr).toMatch(/lib\.ts +\| +100\.00/);
  expect(await proc.exited).toBe(0);
});

test.concurrent("the last tier of the JIT waits for code that is very hot", async () => {
  using dir = tempDir("cov-last-tier", { "a.test.js": "" });
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"], { BUN_JSC_dumpOptions: "2" });
  expect(stderr).toContain("thresholdForFTLOptimizeAfterWarmUp=1000000");
  expect(exitCode).toBe(0);
});

describe.concurrent("reporters", () => {
  const files = {
    "bunfig.toml": bunfig(),
    "lib.ts": `export function pick(v?: number) {
  if (v) return 1;
  return v ?? 2;
}
export const never = (v: number) => (v ? 1 : 2);
`,
    "empty.ts": "",
    "a.test.ts": `import { pick } from "./lib.ts"; import "./empty.ts"; pick(0), pick(1);`,
  };
  async function report(reporter: string, name: string, ...flags: string[]) {
    using dir = tempDir("cov-reporters", { ...files, coverage: { [name]: "an older report" } });
    const { stderr, exitCode } = await bun(String(dir), ["test", `--coverage-reporter=${reporter}`, ...flags]);
    expect(rowsOf(stderr)).toEqual([]);
    expect(readdirSync(path.join(String(dir), "coverage"))).toEqual([name]);
    expect(exitCode).toBe(0);
    const text = readFileSync(path.join(String(dir), "coverage", name), "utf8");
    return text.replaceAll(JSON.stringify(String(dir) + path.sep).slice(1, -1), "<dir>/");
  }

  test("text has the lines that ran in part where all ran", async () => {
    using dir = tempDir("cov-reporters", files);
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(rowsOf(stderr)).toEqual([
      "Allfiles|50.00|100.00|80.00|50.00|",
      "empty.ts|100.00|100.00|100.00|100.00|",
      "lib.ts|50.00|100.00|80.00|50.00|3,5",
    ]);
    expect(existsSync(path.join(String(dir), "coverage"))).toBe(false);
    expect(exitCode).toBe(0);
  });

  test("text has ranges that go on over lines on which no statement starts", async () => {
    using dir = tempDir("cov-ranges", {
      "bunfig.toml": bunfig(),
      "lib.js": "function a() {\n  a(\n  );\n}\nfunction b() {\n  b();\n}\nif (!a)\n  a();\n",
      "a.test.ts": `import "./lib.js";`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(rowsOf(stderr)[1]).toBe("lib.js|0.00|25.00|25.00|50.00|2-6,9");
    expect(exitCode).toBe(0);
  });

  test("text has colors", async () => {
    using dir = tempDir("cov-colors", { ...files, "never.ts": "f();" });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include=*.ts"], { FORCE_COLOR: "1" });
    const colors = { 31: "<red>", 32: "<green>", 33: "<yellow>" };
    expect(rowsOf(stderr.replace(/\x1b\[(\d+)m/g, (_, code) => colors[code] ?? "")).slice(1)).toEqual([
      "<green>empty.ts|<green>100.00|<green>100.00|<green>100.00|<green>100.00|",
      "<red>lib.ts|<red>50.00|<green>100.00|<red>80.00|<red>50.00|<yellow>3,<yellow>5",
      "<red>never.ts|<green>100.00|<red>0.00|<red>0.00|<green>100.00|<red>1",
    ]);
    expect(exitCode).toBe(0);
  });

  // https://github.com/oven-sh/bun/issues/28620
  test("are empty if there is nothing to cover", async () => {
    using dir = tempDir("cov-nothing", { "bunfig.toml": bunfig(), "a.test.ts": "", "coverage/lcov.info": "older" });
    const flags = ["--coverage-reporter=text", "--coverage-reporter=lcov"];
    const { stderr, exitCode } = await bun(String(dir), ["test", ...flags]);
    expect(rowsOf(stderr)).toEqual(["Allfiles|0.00|0.00|0.00|0.00|"]);
    expect(messagesOf(stderr)).toEqual([]);
    expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8")).toBe("");
    expect(exitCode).toBe(0);
  });

  test("nothing is written or checked if no test file runs", async () => {
    using dir = tempDir("cov-nothing", {
      "bunfig.toml": bunfig(`coverageInclude = "."`, "coverageThreshold = 1"),
      "lib.ts": "export function f() {}",
      "a.test.ts": "",
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov", "--shard=2/2"]);
    expect(messagesOf(stderr)).toEqual([]);
    expect(readdirSync(String(dir))).not.toContain("coverage");
    expect(exitCode).toBe(0);
  });

  test("process.chdir() does not move them", async () => {
    using dir = tempDir("cov-chdir", {
      "bunfig.toml": bunfig(`coveragePathIgnorePatterns = ["src/ignored.ts", "ignored"]`),
      "src/lib.ts": "",
      "src/ignored.ts": "",
      "a.test.ts": `
        process.chdir("src");
        require("./src/lib.ts"), require("./src/ignored.ts");
        for (const name of ["made-up", "ignored"]) {
          Bun.plugin({ setup: build => void build.module(name, () => ({ contents: "Object();", loader: "js" })) });
          require(name);
        }`,
    });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov"]);
    const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8");
    expect(lcov.match(/^SF:.*$/gm)).toEqual([`SF:${path.join("src", "lib.ts")}`, "SF:made-up"]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("do not wait for reads that a test has left behind", async () => {
    using dir = tempDir("cov-blocked", {
      "bunfig.toml": bunfig(),
      "lib.ts": "",
      "a.test.ts": `
        import "./lib.ts";
        import { openSync, readFile } from "node:fs";
        for (const pipe of ["1", "2"]) {
          readFile(pipe, () => {});
          // Returns when a thread has opened the other end.
          openSync(pipe, "w");
        }`,
    });
    for (const pipe of ["1", "2"]) mkfifo(path.join(String(dir), pipe));
    const env = { ...withoutLeakCheck, UV_THREADPOOL_SIZE: "2" };
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"], env);
    expect(rowsOf(stderr)).toContain("lib.ts|100.00|100.00|100.00|100.00|");
    expect(exitCode).toBe(0);
  });

  const limitTo1 = (resource: "RLIMIT_FSIZE" | "RLIMIT_NPROC") => `
    import { dlopen } from "bun:ffi";
    const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, { setrlimit: { args: ["i32", "ptr"], returns: "i32" } });
    const [RLIMIT_FSIZE, RLIMIT_NPROC] = [1, 6];
    console.log(libc.symbols.setrlimit(${resource}, new BigUint64Array([1n, 1n])));`;

  // The limit is not for root.
  test.skipIf(!isLinux || process.getuid?.() === 0)("are written where no thread can be started", async () => {
    using dir = tempDir("cov-no-thread", {
      "bunfig.toml": bunfig(),
      "lib.ts": "",
      "a.test.ts": `
        import "./lib.ts";
        ${limitTo1("RLIMIT_NPROC")}`,
    });
    const env = { ...withoutLeakCheck, BUN_JSC_numberOfGCMarkers: "1", BUN_JSC_useConcurrentJIT: "0" };
    const { stdout, stderr, exitCode } = await bun(String(dir), ["test", "--coverage"], env);
    expect(stdout).toEndWith("\n0\n");
    expect(rowsOf(stderr)).toContain("lib.ts|100.00|100.00|100.00|100.00|");
    expect(exitCode).toBe(0);
  });

  test("text aligns names by the columns that they take", async () => {
    using dir = tempDir("cov-width", {
      "bunfig.toml": bunfig(),
      "汉汉汉汉汉汉.js": "",
      "a.test.js": `
        import "./汉汉汉汉汉汉.js";
        console.log(require("bun:jsc").codeCoverageForFile(require.resolve("./汉汉汉汉汉汉.js")));`,
    });
    const { stdout, stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(stdout).toContain("汉.js |");
    expect(stderr).toContain("\n 汉汉汉汉汉汉.js |");
    expect(new Set(stderr.match(/^[^|\n]*\|/gm)!.map(it => Bun.stringWidth(it))).size).toBe(1);
    expect(exitCode).toBe(0);
  });

  test("text does not round up to 100", async () => {
    using dir = tempDir("cov-rounding", {
      "bunfig.toml": bunfig(),
      "lib.js": `export const f = () => 0;\n${Buffer.alloc(20_001 * 2, "f;")}`,
      "a.test.js": `import "./lib.js";`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(rowsOf(stderr)[1]).toBe("lib.js|0.00|100.00|99.99|100.00|1");
    expect(exitCode).toBe(0);
  });

  test("lcov", async () => {
    expect(await report("lcov", "lcov.info")).toMatchInlineSnapshot(`
      "TN:
      SF:empty.ts
      FNF:0
      FNH:0
      LF:0
      LH:0
      BRF:0
      BRH:0
      end_of_record
      TN:
      SF:lib.ts
      FN:1,pick
      FN:5,never
      FNF:2
      FNH:1
      FNDA:2,pick
      FNDA:0,never
      DA:2,2
      DA:3,1
      DA:5,1
      LF:3
      LH:3
      BRDA:2,0,0,1
      BRDA:2,0,1,1
      BRDA:3,1,0,1
      BRDA:3,1,1,0
      BRDA:5,2,0,0
      BRDA:5,2,1,0
      BRF:6
      BRH:3
      end_of_record
      "
    `);
  });

  test("json", async () => {
    expect(await report("json", "coverage-final.json")).toMatchInlineSnapshot(`
      "{"<dir>/empty.ts": {"path":"<dir>/empty.ts","statementMap":{},"fnMap":{},"branchMap":{},"s":{},"f":{},"b":{}}
      ,"<dir>/lib.ts": {"path":"<dir>/lib.ts","statementMap":{"0":{"start":{"line":2,"column":2},"end":{"line":2,"column":18}},"1":{"start":{"line":2,"column":9},"end":{"line":2,"column":18}},"2":{"start":{"line":3,"column":2},"end":{"line":3,"column":16}},"3":{"start":{"line":5,"column":21},"end":{"line":5,"column":47}},"4":{"start":{"line":5,"column":37},"end":{"line":5,"column":46}}},"fnMap":{"0":{"name":"pick","decl":{"start":{"line":1,"column":16},"end":{"line":1,"column":20}},"loc":{"start":{"line":1,"column":33},"end":{"line":4,"column":1}},"line":1},"1":{"name":"never","decl":{"start":{"line":5,"column":21},"end":{"line":5,"column":22}},"loc":{"start":{"line":5,"column":37},"end":{"line":5,"column":46}},"line":5}},"branchMap":{"0":{"loc":{"start":{"line":2,"column":2},"end":{"line":2,"column":18}},"type":"if","locations":[{"start":{"line":2,"column":2},"end":{"line":2,"column":18}},{"start":{},"end":{}}],"line":2},"1":{"loc":{"start":{"line":3,"column":9},"end":{"line":3,"column":15}},"type":"binary-expr","locations":[{"start":{"line":3,"column":9},"end":{"line":3,"column":10}},{"start":{"line":3,"column":14},"end":{"line":3,"column":15}}],"line":3},"2":{"loc":{"start":{"line":5,"column":37},"end":{"line":5,"column":46}},"type":"cond-expr","locations":[{"start":{"line":5,"column":41},"end":{"line":5,"column":42}},{"start":{"line":5,"column":45},"end":{"line":5,"column":46}}],"line":5}},"s":{"0":2,"1":1,"2":1,"3":1,"4":0},"f":{"0":2,"1":0},"b":{"0":[1,1],"1":[1,0],"2":[0,0]}}
      }
      "
    `);
  });

  test("json-summary", async () => {
    expect(await report("json-summary", "coverage-summary.json")).toMatchInlineSnapshot(`
      "{"total": {"functions":{"total":2,"covered":1,"skipped":0,"pct":50},"lines":{"total":3,"covered":3,"skipped":0,"pct":100},"statements":{"total":5,"covered":4,"skipped":0,"pct":80},"branches":{"total":6,"covered":3,"skipped":0,"pct":50}}
      ,"<dir>/empty.ts": {"functions":{"total":0,"covered":0,"skipped":0,"pct":100},"lines":{"total":0,"covered":0,"skipped":0,"pct":100},"statements":{"total":0,"covered":0,"skipped":0,"pct":100},"branches":{"total":0,"covered":0,"skipped":0,"pct":100}}
      ,"<dir>/lib.ts": {"functions":{"total":2,"covered":1,"skipped":0,"pct":50},"lines":{"total":3,"covered":3,"skipped":0,"pct":100},"statements":{"total":5,"covered":4,"skipped":0,"pct":80},"branches":{"total":6,"covered":3,"skipped":0,"pct":50}}
      }
      "
    `);
  });

  test("json without files", async () => {
    expect(await report("json", "coverage-final.json", "--coverage-include=!*.ts")).toBe("{}\n");
  });

  test("json-summary without files", async () => {
    const none = { total: 0, covered: 0, skipped: 0, pct: "Unknown" };
    expect(JSON.parse(await report("json-summary", "coverage-summary.json", "--coverage-include=!*.ts"))).toEqual({
      total: { functions: none, lines: none, statements: none, branches: none },
    });
  });

  // It is what istanbul-lib-coverage merges by.
  test("json has a range for the first arm of each branch, which that of no other has", async () => {
    using dir = tempDir("cov-json-keys", { ...mapValues(branches, unmarked), "a.test.ts": "" });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=json", "--coverage-include=**"]);
    const json = JSON.parse(readFileSync(path.join(String(dir), "coverage", "coverage-final.json"), "utf8"));
    const keys = Object.values<any>(json).flatMap(file =>
      Object.values<any>(file.branchMap).map(it => path.basename(file.path) + JSON.stringify(it.locations[0])),
    );
    expect(keys.filter((key, index) => key.includes("{}") || keys.indexOf(key) < index)).toEqual([]);
    expect(keys.length).toBeGreaterThan(150);
    expect(exitCode).toBe(0);
  });

  test("json has what Istanbul lacks after what it has", async () => {
    const line = `a ??= b; try {} catch {} class A { #e() {} f() {} accessor g = h; #i = j; } /* istanbul ignore if */ if (a || b);`;
    using dir = tempDir("cov-json-order", { "lib.js": line, "a.test.ts": "" });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=json", "--coverage-include=lib.js"]);
    const [file] = Object.values<any>(await Bun.file(path.join(String(dir), "coverage", "coverage-final.json")).json());
    const text = ({ start, end }: any) => line.slice(start.column, end.column);
    expect({
      branches: Object.values<any>(file.branchMap).map(it => [it.type, text(it.loc), ...it.locations.map(text)]),
      functions: Object.values<any>(file.fnMap).map(it => it.name),
      statements: Object.values(file.statementMap).map(it => text(it).split(" ")[0]),
    }).toEqual({
      branches: [
        ["else", "if (a || b);", "if"],
        ["binary-expr", "a || b", "a", "b"],
        ["logical-assignment", "a ??= b", "b"],
        ["catch", "catch", "catch"],
      ],
      functions: ["A.f", "A.#e"],
      statements: ["a", "try", "j", "if", "class", "h"],
    });
    expect(exitCode).toBe(0);
  });

  test.each(["", " ", "/*)*/", " /**/ /**/\u2003\xa0\ufeff"])(
    "json has the ends of ranges, with %j after tokens",
    async gap => {
      const rows: [code: string, ...ranges: string[]][] = [
        ["a~;~", "a;"],
        ["{~a~}~", "a"],
        ["é~", "é"],
        ["do~ a~;~while~(~b~)~", "do a;while(b)", "a;"],
        ["l~:~m~:~function~ f~(~)~{~}~", "l:m:function f(){}", "m:function f(){}", "f", "{}"],
        ["if~(~a~)~b~;~else~ if~(~c~)~d~", "if(a)b;else if(c)d", "b;", "if(c)d", "d"],
        ["if~(~a~)~abstract~ class~ A~{~}~", "if(a)abstract class A{}", "abstract class A{}"],
        ["switch~(~a~)~{~case~ 1~:~default~:~b~}~", "switch(a){case 1:default:b}", "b", "case 1:", "default:b"],
        ["var~ a~=~(~(~b~)~)~,~c~=~(~d~,~e~)~", "b", "d,e"],
        ["var~ a~=~(~b~)~as~ T~,~c~=~(~d~)~!~,~e~=~(~f~ satisfies~ T~)~", "(b)as T", "(d)!", "f satisfies T"],
        ["var~ a~=~(~b~)~&&~(~c~||~(~d~)~)~", "(b)&&(c||(d))", "b", "c", "d"],
        ["var~ a~=~(~b~||~c~)~!~&&~d~", "(b||c)!&&d", "(b||c)!", "d", "b||c", "b", "c"],
        ["var~ a~=~(~b~)~.~c~??~d~ as~ T~", "(b).c??d as T", "(b).c", "d as T"],
        ["var~ a~=~(~b~)~?~(~c~)~:~(~d~)~", "(b)?(c):(d)", "c", "d"],
        ["var~ a~=~b~?~(~c~)~:~d~=>~e~:~f~", "b?(c):d=>e:f", "e", "(", "(c):d=>e", "f"],
        ["var~ a~=~b~||=~(~c~)~", "b||=(c)", "c"],
        ["var~{~a~=~(~b~)~}~=~c~", "c", "a=(b)", "b"],
        ["var~ a~=~(~b~:~T~=~(~c~)~)~=>~(~d~)~", "(b:T=(c))=>(d)", "d", "(", "b:T=(c)", "c"],
        ["var~ a~=~b~&&~<c~ d~={~e~}~/>~", "b&&<c d={e}/>", "b", "<c d={e}/>"],
        ["var~ b~=~class~{~async~ public~ c~(~)~{~}~}~", "class{async public c(){}}", "a", "{}"],
        ["var~ a~=~{~async~*~[~b~]~(~)~{~}~}~", "{async*[b](){}}", "a", "{}"],
        [
          "var~ a~=~{~*~b~(~)~{~}~,~get~ c~(~)~{~}~,~[~(~d~)~]~(~)~{~}~}~",
          "{*b(){},get c(){},[(d)](){}}",
          "*",
          "{}",
          "g",
          "[",
        ],
        [
          "var~ a~=~class~{~@~b~ public~ static~ set~ c~(~d~)~{~}~e~=~f~}~",
          "class{@b public static set c(d){}e=f}",
          "f",
          "s",
          "{}",
        ],
      ];
      const codes = rows.map(([code]) => code.replaceAll("~", gap));
      using dir = tempDir("cov-json-ends", {
        ...Object.fromEntries(codes.map((it, row) => [`${row}.tsx`, it])),
        "a.test.ts": "",
      });
      const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=json", "--coverage-include=*.tsx"]);
      const json = await Bun.file(path.join(String(dir), "coverage", "coverage-final.json")).text();
      const ranges = Object.values<any>(JSON.parse(json)).map(file => {
        const [found, code] = [new Set<string>(), codes[parseInt(path.basename(file.path))]];
        JSON.stringify(file, (_, it) =>
          it.start?.line ? void found.add(code.slice(it.start.column, it.end.column)) : it,
        );
        return [code, [...found]];
      });
      const withGaps = (code: string, range: string) => {
        const at = code.replaceAll("~", "").lastIndexOf(range);
        return code.match(`^(?:.~?){${at}}((?:.~?){${range.length}}?)`)![1].replace(/~$/, "").replaceAll("~", gap);
      };
      expect(Object.fromEntries(ranges)).toEqual(
        Object.fromEntries(rows.map(([code, ...ranges], row) => [codes[row], ranges.map(it => withGaps(code, it))])),
      );
      expect(exitCode).toBe(0);
    },
  );

  test.each([" <!-- a", "\n--> a", "\u2028", Buffer.alloc(300, " ").toString()])(
    "json has the end of a range before %j",
    async gap => {
      using dir = tempDir("cov-json-end", { "lib.cjs": `if (a) é${gap}\nb`, "a.test.ts": "" });
      const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=json", "--coverage-include=lib.cjs"]);
      const [file] = Object.values<any>(
        await Bun.file(path.join(String(dir), "coverage", "coverage-final.json")).json(),
      );
      expect(Object.values<any>(file.statementMap).map(it => it.end.column)).toEqual([8, 8, 1]);
      expect(exitCode).toBe(0);
    },
  );

  test("a branch that starts on an ignored line has the arms on other lines", async () => {
    using dir = tempDir("cov-ignored-branch", {
      "bunfig.toml": bunfig(`coverageReporter = ["text", "lcov"]`),
      "lib.js": `export const never = (a = 1) =>\n  /* c8 ignore next */\n  a && a ? a : a ||\n  a ? a : a;`,
      "a.test.ts": `import "./lib.js";`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(rowsOf(stderr)[1]).toBe("lib.js|0.00|100.00|100.00|0.00|1,3-4");
    expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8").replaceAll("\n", " ")).toBe(
      "TN: SF:lib.js FN:1,never FNF:1 FNH:0 FNDA:0,never DA:1,1 LF:1 LH:1 " +
        "BRDA:1,0,0,0 BRDA:3,3,0,0 BRDA:3,3,1,0 BRDA:3,4,0,0 BRF:4 BRH:0 end_of_record ",
    );
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("lcov has a path on one line", async () => {
    using dir = tempDir("cov-lcov-path", { "a\nb\rc.ts": "", "a.test.ts": "", "bunfig.toml": bunfig() });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov", "--coverage-include=."]);
    expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8")).toStartWith("TN:\nSF:a?b?c.ts\n");
    expect(exitCode).toBe(0);
  });

  test("bunfig.toml names them", async () => {
    using dir = tempDir("cov-reporters", {
      ...files,
      "bunfig.toml": bunfig("coverage = true", `coverageReporter = ["json", "json-summary", "lcov", "text"]`),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test"]);
    expect(rowsOf(stderr)).toHaveLength(3);
    expect(readdirSync(path.join(String(dir), "coverage")).sort()).toEqual([
      "coverage-final.json",
      "coverage-summary.json",
      "lcov.info",
    ]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("leave the mode of their folder to the umask", async () => {
    using dir = tempDir("cov-reporters", { ...files, "a.test.ts": `${files["a.test.ts"]} process.umask(0o002);` });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov"]);
    expect(statSync(path.join(String(dir), "coverage")).mode & 0o777).toBe(0o775);
    expect(exitCode).toBe(0);
  });

  // Windows doesn't allow `"` in a file name.
  test.skipIf(isWindows)("escape the name of a file", async () => {
    using dir = tempDir("cov-reporters", { 'a"\\b.js': "", "a.test.ts": "" });
    const flags = ["--coverage-reporter=json", "--coverage-reporter=json-summary", "--coverage-include=*.js"];
    const { exitCode } = await bun(String(dir), ["test", ...flags]);
    const read = (name: string) => JSON.parse(readFileSync(path.join(String(dir), "coverage", name), "utf8"));
    const file = path.join(String(dir), 'a"\\b.js');
    expect(read("coverage-final.json")[file].path).toBe(file);
    expect(Object.keys(read("coverage-summary.json"))).toEqual(["total", file]);
    expect(exitCode).toBe(0);
  });

  test("a report that cannot be written fails the run", async () => {
    using dir = tempDir("cov-reporters", { ...files, "coverage": "a file" });
    const flags = ["--coverage-reporter=json", "--coverage-reporter=json-summary", "--coverage-reporter=text"];
    const { stderr, exitCode } = await bun(String(dir), ["test", ...flags]);
    expect(rowsOf(stderr)).toHaveLength(3);
    expect(stderr).toContain("Failed to write coverage-final.json");
    expect(stderr).toContain("Failed to write coverage-summary.json");
    expect(exitCode).toBe(1);
  });

  test.skipIf(!isLinux)("a report that is cut short leaves the older one", async () => {
    using dir = tempDir("cov-reporters", {
      ...files,
      "a.test.ts": `${files["a.test.ts"]} process.on("SIGXFSZ", () => {}); ${limitTo1("RLIMIT_FSIZE")}`,
      "coverage/lcov.info": "an older report",
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov"]);
    expect(stderr).toContain("EFBIG: File too large: Failed to write lcov.info");
    expect(readdirSync(path.join(String(dir), "coverage"))).toEqual(["lcov.info"]);
    expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8")).toBe("an older report");
    expect(exitCode).toBe(1);
  });

  // The child waits for the pipe, which takes less than it prints.
  test.skipIf(isWindows)("a run that is killed while it prints the table leaves no other file", async () => {
    const names = Array.from({ length: 400 }, (_, index) => `${index}.js`.padStart(200, "a"));
    using dir = tempDir("cov-killed", {
      ...Object.fromEntries(names.map(name => [name, ""])),
      "a.test.ts": "",
      "coverage/lcov.info": "an older report",
    });
    mkfifo(path.join(String(dir), "pipe"));
    await using pipe = await open(path.join(String(dir), "pipe"), "r+");
    await using proc = Bun.spawn({
      cmd: [bunExe(), "test", "--coverage-include=*.js", "--coverage-reporter=lcov", "--coverage-reporter=text"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "ignore",
      stderr: pipe.fd,
    });
    for (let stderr = ""; !stderr.includes("All files");) stderr += (await pipe.read(Buffer.alloc(1024))).buffer;
    proc.kill("SIGKILL");
    await proc.exited;
    expect(proc.signalCode).toBe("SIGKILL");
    expect(readdirSync(path.join(String(dir), "coverage"))).toEqual(["lcov.info"]);
    expect(readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8")).toStartWith("TN:");
  });

  test("a report that is written in parts is whole", async () => {
    const name = Buffer.alloc(9 << 20, "a").toString();
    using dir = tempDir("cov-large", { "a.js": `function ${name}() {}`, "b.js": "", "a.test.ts": "" });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov", "--coverage-include=*.js"]);
    const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8");
    expect(lcov.replaceAll(name, "a").match(/^(SF|FN|FNDA):.*$/gm)).toEqual([
      "SF:a.js",
      "FN:1,a",
      "FNDA:0,a",
      "SF:b.js",
    ]);
    expect(exitCode).toBe(0);
  });

  test("the names of functions are UTF-8", async () => {
    using dir = tempDir("cov-names", { "a.js": latin1("function \xb5() {}\nfunction \xba() {}"), "a.test.ts": "" });
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov", "--coverage-include=*.js"]);
    const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"));
    expect(new TextDecoder("utf8", { fatal: true }).decode(lcov).match(/^FN:.*$/gm)).toEqual([
      "FN:1,\uFFFD",
      "FN:2,\uFFFD (2)",
    ]);
    expect(exitCode).toBe(0);
  });

  test("a report does not take the place of a folder with files", async () => {
    using dir = tempDir("cov-reporters", { ...files, "coverage/lcov.info/kept": "" });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov"]);
    expect(stderr).toContain("Failed to write lcov.info");
    expect(readdirSync(path.join(String(dir), "coverage"))).toEqual(["lcov.info"]);
    expect(readdirSync(path.join(String(dir), "coverage", "lcov.info"))).toEqual(["kept"]);
    expect(exitCode).toBe(1);
  });
});

describe.concurrent("coverageThreshold", () => {
  const below = (what: string, is: string, threshold: number) =>
    `error: Coverage of ${what} is ${is}%, which is below the threshold of ${threshold}%`;
  const above = (what: string, is: number, threshold: number) =>
    `error: The number of uncovered ${what} is ${is}, which is above the threshold of ${threshold}`;
  const unchecked = (pattern: string) =>
    `warn: No file in the coverage report matches "${pattern}", so its thresholds are not checked`;
  const totals = { functions: "75.00", lines: "80.00", statements: "88.88", branches: "50.00" };
  const allBelow = (threshold: number) => Object.entries(totals).map(([what, is]) => below(what, is, threshold));

  test.each<[string, string[]]>([
    ["0.5", []],
    ["0.51", [below("branches", "50.00", 51)]],
    ["0.76", [below("functions", "75.00", 76), below("branches", "50.00", 76)]],
    ["0.9", allBelow(90)],
    ["1", allBelow(100)],
    ["-1", []],
    ["-0.5", Object.keys(totals).map(what => above(what, 1, 0.5))],
    ["{ lines = 0.8 }", []],
    ["{ lines = 0.8001 }", [below("lines", "80.00", 80.01)]],
    ["{ functions = 0.75 }", []],
    ["{ statements = 0.88 }", []],
    ["{ statements = 0.89 }", [below("statements", "88.88", 89)]],
    ["{ branches = 0.5 }", []],
    ["{ branches = 0.51 }", [below("branches", "50.00", 51)]],
    ["{ branches = 0.5, perFile = true }", []],
    ["{ functions = 0.75, perFile = false }", []],
    [
      "{ functions = 0.75, branches = 1, perFile = true }",
      [below(`branches in "large.ts"`, "50.00", 100), below(`functions in "small.ts"`, "0.00", 75)],
    ],
    ["{ lines = 0 }", []],
    ["{ lines = -1 }", []],
    ["{ lines = -0.5 }", [above("lines", 1, 0.5)]],
    ["{ branches = -0.5, perFile = true }", [above(`branches in "large.ts"`, 1, 0.5)]],
    // https://github.com/oven-sh/bun/issues/5099
    [`{ "l*" = { lines = 1 } }`, []],
    [`{ "s*" = { branches = 1 } }`, []],
    [`{ "s*" = { lines = 1 } }`, [below(`lines in "s*"`, "0.00", 100)]],
    [`{ "./small.ts" = { lines = -0.5 } }`, [above(`lines in "./small.ts"`, 1, 0.5)]],
    [`{ "." = { lines = 0.8 } }`, []],
    [`{ "." = { lines = 0.8 }, perFile = true }`, []],
    [`{ "." = { lines = 0.8, perFile = true } }`, [below(`lines in "small.ts"`, "0.00", 80)]],
    [`{ "s*" = { lines = 0 }, lines = 0.9 }`, [below("lines", "80.00", 90)]],
    [
      `{ "s*" = { lines = 1 }, "l*" = { branches = 1 } }`,
      [below(`lines in "s*"`, "0.00", 100), below(`branches in "l*"`, "50.00", 100)],
    ],
    [`{ "!small.ts" = { lines = 1 } }`, []],
    [`{ "!**/small.ts" = { lines = 1 } }`, []],
    [`{ "!(small).ts" = { lines = 1 } }`, []],
    [`{ "!l*" = { lines = 1 } }`, [below(`lines in "!l*"`, "0.00", 100)]],
    [`{ "!." = { lines = 1 } }`, [unchecked("!.")]],
    [`{ "unloaded.ts" = { lines = 1 } }`, [unchecked("unloaded.ts")]],
    [`{ "scr/**" = { lines = 1 } }`, [`error: No file matches "scr/**" in "coverageThreshold"`]],
    [`{ functions = { lines = 1 } }`, [unchecked("functions")]],
    [
      `{ functions = { lines = 1 }, global = { functions = 0.76 } }`,
      [below("functions", "75.00", 76), unchecked("functions")],
    ],
    ["{ global = { lines = 0.9 } }", [below("lines", "80.00", 90)]],
    ["{ functions = 0.76, global = { lines = 0.9 } }", [below("functions", "75.00", 76), below("lines", "80.00", 90)]],
  ])("%s", async (threshold, messages) => {
    using dir = tempDir("cov-threshold", {
      "bunfig.toml": bunfig(`coverageThreshold = ${threshold}`),
      "large.ts": `const a = () => 1;\nconst b = () => 2;\nconst c = (v: number) => (v ? a() : 0);\nb(), c(1); b();\n`,
      "small.ts": `export function never() { return 1; }\n`,
      "unloaded.ts": "Object();",
      "functions/unloaded.ts": "Object();",
      "a.test.ts": `import "./large.ts"; import "./small.ts";`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    // Of all that there is to cover, and not the mean of the rows.
    expect(rowsOf(stderr)[0]).toBe("Allfiles|75.00|80.00|88.88|50.00|");
    expect(messagesOf(stderr)).toEqual(messages);
    expect(exitCode).toBe(messages[0]?.startsWith("error") ? 1 : 0);
  });

  test.each([
    ["--coverage", ["", "a.", "(p", "wa", "--", "Fi", "--", "Al", " l", "--", "er", "", " 1"]],
    ["--dots", [".", "wa", "--", "Fi", "--", "Al", " l", "--", "er", "", "1 "]],
  ])("has its messages around the table with %s", async (flag, starts) => {
    using dir = tempDir("cov-threshold", {
      "bunfig.toml": bunfig("coverageThreshold = { lines = 1 }", `coverageInclude = ["lib.ts", "none.ts"]`),
      "lib.ts": `never();`,
      "a.test.ts": `test("a", () => {});`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage", flag]);
    expect(stderr.split("\n", starts.length).map(line => line.slice(0, 2))).toEqual(starts);
    expect(exitCode).toBe(1);
  });

  const range = (is: string) =>
    `error: Invalid coverage threshold ${is}, must be a finite number up to 1, such as 0.9 for 90%`;
  const keys = (is: string) =>
    `error: Invalid coverage threshold key "${is}", must be "lines", "functions", "statements", "branches" or "perFile". A glob pattern takes a table of them.`;
  test.each([
    ["«80", range("80")],
    ["«1.0000001", range("1.0000001")],
    ["«inf", range("inf")],
    ["«-inf", range("-inf")],
    ["«nan", range("NaN")],
    ...Object.keys(totals).map(key => [`{ ${key} = «80 }`, range("80")]),
    [`{ "l*" = { lines = «80 } }`, range("80")],
    ["{ global = { lines = «80 } }", range("80")],
    // https://github.com/oven-sh/bun/issues/7367
    ["{ «line = 0.9, function = 0.9 }", keys("line")],
    ["{ lines = 0.9, «function = 0.9 }", keys("function")],
    [`{ «"l*" = 1 }`, keys("l*")],
    ["{ «global = 1 }", keys("global")],
    [`{ "l*" = { «line = 1 } }`, keys("line")],
    [`{ "l*" = { «"s*" = { lines = 1 } } }`, keys("s*")],
    ["{ global = { lines = 0, «global = { lines = 0.9 } } }", keys("global")],
  ])("of %s is refused before a test runs", async (threshold, message) => {
    const option = `coverageThreshold = ${threshold}`;
    using dir = tempDir("cov-threshold", {
      "bunfig.toml": `[test]\n${option.replace("«", "")}\n`,
      "a.test.ts": `console.log("ran");`,
    });
    const [covered, plain, script] = await Promise.all(
      [["test", "--coverage"], ["test"], ["a.test.ts"]].map(args => bun(String(dir), args)),
    );
    expect(messagesOf(covered.stderr)).toEqual([message]);
    expect(covered.stderr).toContain(`bunfig.toml:2:${option.indexOf("«") + 1}\n`);
    expect(covered).toMatchObject({ stdout: "", exitCode: 1 });
    expect(plain).toEqual(covered);
    expect(script).toEqual({ stdout: "ran\n", stderr: "", exitCode: 0 });
  });

  const noFile = `warn: No file is in the coverage report, so "coverageThreshold" is not checked`;
  test.each<[string, string[]]>([
    ["1", [noFile]],
    ["-1", [noFile]],
    [`{ "lib.ts" = { lines = 1 } }`, [noFile]],
    ["0", []],
  ])("of %s is said not to be checked if no file is reported", async (threshold, messages) => {
    using dir = tempDir("cov-threshold", {
      "bunfig.toml": bunfig(`coverageThreshold = ${threshold}`),
      "lib.ts": `export function never() {}`,
      "a.test.ts": "",
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(messagesOf(stderr)).toEqual(messages);
    expect(exitCode).toBe(0);
  });

  test.each<[string, string, string[]]>([
    ["1", "", []],
    ["{ lines = 1, perFile = true }", "", []],
    [`{ "." = { lines = 1 } }`, "", []],
    [`{ "b*" = { lines = 1 } }`, "", [`error: No file that matches "b*" is measured, so its thresholds are not met`]],
    ["1", "a.js", [`error: No file is in the coverage report, so "coverageThreshold" is not met`]],
    ["0", "a.js", []],
  ])("of %s, with a file that is not measured and without %j", async (threshold, ignored, errors) => {
    using dir = tempDir("cov-threshold", {
      "bunfig.toml": bunfig(`coverageThreshold = ${threshold}`, `coveragePathIgnorePatterns = "${ignored}"`),
      "a.js": "Object();",
      "b.ts": "(",
      "a.test.ts": `import "./a.js";`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include=**"]);
    expect(rowsOf(stderr).at(-1)).toBe(notMeasured("b.ts"));
    expect(messagesOf(stderr)).toEqual([warning(reasons.unparsed, `"b.ts"`), ...errors]);
    expect(exitCode).toBe(errors.length);
  });

  test.each(["functions", "lines", "statements", "branches"])("for a pattern colors its %s", async key => {
    const code = `export function never(v) { return v ? 1 : 2; }`;
    using dir = tempDir("cov-threshold", {
      "bunfig.toml": bunfig(
        `coverageThreshold = { functions = 0, lines = 0, statements = 0, branches = 0, "a.js" = { ${key} = 1 } }`,
      ),
      "a.js": code,
      "b.js": code,
      "a.test.ts": "",
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include=*.js"], { FORCE_COLOR: "1" });
    const cells = ["functions", "lines", "statements", "branches"].map(it => (it === key ? "<red>0.00" : "0.00"));
    expect(rowsOf(stderr.replace(/\x1b\[(\d+)m/g, (_, code) => (code === "31" ? "<red>" : "")))).toEqual([
      "Allfiles|0.00|0.00|0.00|0.00|",
      `<red>a.js|${cells.join("|")}|<red>1`,
      "b.js|0.00|0.00|0.00|0.00|<red>1",
    ]);
    expect(exitCode).toBe(1);
  });
});

// https://github.com/oven-sh/bun/issues/5928
describe.concurrent("coverageInclude", () => {
  const code = `export function f() { return; }\n`;
  const files = {
    "app/src/loaded.ts": code + "f();",
    "app/src/unloaded.ts": code,
    "app/src/.hidden/unloaded.jsx": code,
    "app/src/generated/unloaded.cjs": "exports.a = 1;",
    "app/src/types.d.ts": "export declare function f(): void;",
    "app/src/data.json": "{}",
    "app/src/notes.txt": "",
    "app/src/LICENSE": "",
    "app/src/.git/hooks/pre-commit.js": code,
    "app/src/other.test.ts": code,
    "app/src/ignored.ts": "/* istanbul ignore file */" + code,
    "app/src/node_modules/package/index.js": code,
    "app/tools/loaded.ts": code + "f();",
    "app/coverage/sorter.js": code,
    "shared/loaded.ts": code + "f();",
    "shared/unloaded.ts": code,
    "app/a.test.ts": `import "./src/loaded.ts"; import "./tools/loaded.ts"; import "../shared/loaded.ts";`,
    "app/b.test.ts": "",
  };
  const linesByFile = (stderr: string) =>
    rowsOf(stderr)
      .slice(1)
      .map(row => row.replace(/\|.*?\|(.*?)\|.*/, " $1"));
  const hidden = "src/.hidden/unloaded.jsx 0.00";
  const generated = "src/generated/unloaded.cjs 0.00";
  const shared = "../shared/loaded.ts 100.00";
  const [loaded, unloaded, tool] = ["src/loaded.ts 100.00", "src/unloaded.ts 0.00", "tools/loaded.ts 100.00"];

  test.each<[string, string[], string[]]>([
    ["", [], [loaded, tool]],
    ["coverageInclude = []", [], [loaded, tool]],
    [`coverageInclude = "src/**"`, [], [hidden, generated, loaded, unloaded]],
    [`coverageInclude = "src"`, [], [hidden, generated, loaded, unloaded]],
    [`coverageInclude = "./src/"`, [], [hidden, generated, loaded, unloaded]],
    [`coverageInclude = "."`, [], [hidden, generated, loaded, unloaded, tool]],
    [`coverageInclude = "./src/*.ts"`, [], [loaded, unloaded]],
    [`coverageInclude = "src/loaded.ts"`, [], [loaded]],
    [`coverageInclude = "**/*.{jsx,cjs}"`, [], [hidden, generated]],
    [`coverageInclude = "{src/generated,tools}/**"`, [], [generated, tool]],
    [`coverageInclude = "src/!(generated)/**"`, [], [hidden]],
    [`coverageInclude = "!(src)/**"`, [], [tool]],
    [`coverageInclude = "!!tools/**"`, [], [tool]],
    [`coverageInclude = ["src/*.ts", "src/un*", "tools"]`, [], [loaded, unloaded, tool]],
    [`coverageInclude = ["!src/generated", "src"]`, [], [hidden, loaded, unloaded]],
    [`coverageInclude = ["!src", "src/loaded.ts", "tools"]`, [], [tool]],
    [`coverageInclude = "!src"`, [], [tool]],
    [`coverageInclude = "!src"`, ["--coverage-dir=tools"], ["coverage/sorter.js 0.00", tool]],
    [`coverageInclude = "!src"`, ["--coverage-dir=."], ["coverage/sorter.js 0.00", tool]],
    [`coverageInclude = "coverage"`, [], ["coverage/sorter.js 0.00"]],
    [`coverageInclude = "src//*.ts"`, [], [loaded, unloaded]],
    [`coverageInclude = "src/*"`, [], [loaded, unloaded]],
    [`coverageInclude = "src/*/"`, [], [hidden, generated]],
    [`coverageInclude = "*/generated"`, [], [generated]],
    [`coverageInclude = "*/loaded.ts"`, [], [loaded, tool]],
    [`coverageInclude = "{tools,none}"`, [], [tool]],
    [`coverageInclude = ["src", "!**/generated"]`, [], [hidden, loaded, unloaded]],
    [`coveragePathIgnorePatterns = "tools"`, [], [loaded, tool]],
    [`coverageInclude = "../shared"`, [], [shared, "../shared/unloaded.ts 0.00"]],
    [`coverageInclude = ["../shared", "!**/un*"]`, [], [shared]],
    [`coverageInclude = "src"\ncoveragePathIgnorePatterns = "**/unloaded.*"`, [], [loaded]],
    [`coverageInclude = "src"`, ["--coverage-include=tools", "--coverage-include", "src/u*"], [unloaded, tool]],
    [`coverageInclude = "src/*.ts"`, ["--parallel=2"], [loaded, unloaded]],
    ["", ["--parallel=2", "--coverage-include=src/*.ts"], [loaded, unloaded]],
  ])("%j %j", async (option, flags, expected) => {
    using dir = tempDir("cov-include", { ...files, "app/bunfig.toml": bunfig(option) });
    const args = ["test", "--coverage", ...flags, "./a.test.ts", "./b.test.ts"];
    const { stderr, exitCode } = await bun(path.join(String(dir), "app"), args);
    expect(linesByFile(stderr)).toEqual(expected);
    expect(messagesOf(stderr)).toEqual([]);
    expect(exitCode).toBe(0);
  });

  test("an absolute path", async () => {
    using dir = tempDir("cov-include", files);
    const app = path.join(String(dir), "app");
    const include = `--coverage-include=${path.join(app, "src", "unloaded.ts")}`;
    const { stderr, exitCode } = await bun(app, ["test", include, "./a.test.ts"]);
    expect(rowsOf(stderr).slice(1)).toEqual(["src/unloaded.ts|0.00|0.00|0.00|100.00|1"]);
    expect(exitCode).toBe(0);
  });

  test.each<[string, string[], string[]]>([
    ["**", [], ["real/loaded.ts 100.00", "real/unloaded.ts 0.00"]],
    ["in/link", [], ["real/loaded.ts 100.00", "real/unloaded.ts 0.00"]],
    ["in/link/*.ts", [], ["real/loaded.ts 100.00", "real/unloaded.ts 0.00"]],
    ["in/link/loaded.ts", [], ["real/loaded.ts 100.00"]],
    ["!in/link/loaded.ts", [], ["real/unloaded.ts 0.00"]],
    ["*/link/*.ts", [], []],
    ["**", ["--coverage-dir=in/link"], ["real/loaded.ts 100.00"]],
    ["real", ["--preserve-symlinks"], ["in/link/loaded.ts 100.00", "real/unloaded.ts 0.00"]],
  ])("%s %j, for a file that is loaded through a link", async (entry, flags, expected) => {
    using dir = tempDir("cov-include", {
      "real/loaded.ts": code + "f();",
      "real/unloaded.ts": code,
      "in/a.test.ts": `import "./link/loaded.ts";`,
      "bunfig.toml": bunfig(),
    });
    symlinkSync(path.join(String(dir), "real"), path.join(String(dir), "in", "link"), "junction");
    const { stderr, exitCode } = await bun(String(dir), ["test", `--coverage-include=${entry}`, ...flags]);
    expect(linesByFile(stderr)).toEqual(expected);
    expect(exitCode).toBe(0);
  });

  test.each<[string, string[]]>([
    ["app/[id]", ["app/[id]/[slug].ts 0.00", "app/[id]/page.ts 100.00"]],
    ["app/[id]/p*", ["app/[id]/page.ts 100.00"]],
    ["app/[id]/[slug].ts", ["app/[id]/[slug].ts 0.00"]],
    ["!app/[id]", ["app/i/page.ts 0.00"]],
    ["app/[ij]/*", ["app/i/page.ts 0.00"]],
    ["app/\\[id\\]/p*", ["app/[id]/page.ts 100.00"]],
    ["**/\\[slug\\].ts", ["app/[id]/[slug].ts 0.00"]],
    ["*/i/p\\age.ts", ["app/i/page.ts 0.00"]],
  ])("%s, where names have brackets", async (entry, expected) => {
    using dir = tempDir("cov-include", {
      "app/[id]/page.ts": code + "f();",
      "app/[id]/[slug].ts": code,
      "app/i/page.ts": code,
      "a.test.ts": `import "./app/[id]/page.ts";`,
      "bunfig.toml": bunfig(),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", `--coverage-include=${entry}`]);
    expect(linesByFile(stderr)).toEqual(expected);
    expect(exitCode).toBe(0);
  });

  test.each([
    ["!(group)", "src/!a.ts 0.00"],
    ["src/!*", "src/!a.ts 0.00"],
  ])("%s, where names look like what negates", async (entry, expected) => {
    using dir = tempDir("cov-include", {
      "(group)/a.ts": code,
      "src/!a.ts": code,
      "a.test.ts": "",
      "bunfig.toml": bunfig(),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", `--coverage-include=${entry}`]);
    expect(linesByFile(stderr)).toEqual([expected]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows)("the name of a pipe", async () => {
    using dir = tempDir("cov-include", { "a.test.ts": "" });
    mkfifo(path.join(String(dir), "pipe.js"));
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include=pipe.js"]);
    expect(messagesOf(stderr)).toEqual([`warn: No file matches the coverage include pattern "pipe.js"`]);
    expect(exitCode).toBe(0);
  });

  test("for files that a plugin loads with a query", async () => {
    const names = ["glob.ts", "ignored.ts", "name.ts", "other.ts"];
    using dir = tempDir("cov-include", {
      ...Object.fromEntries(names.map(it => [it, code])),
      "a.test.ts": `
        const contents = ${JSON.stringify(code)};
        Bun.plugin({ setup: build => void build.onLoad({ filter: /query$/ }, () => ({ contents, loader: "ts" })) });
        ${names.map(it => `require("./${it}?query")`)};`,
      "bunfig.toml": bunfig(`coverageInclude = ["[gio]*.ts", "name.ts", "!i*.ts", "!o*query"]`),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(linesByFile(stderr)).toEqual(["glob.ts?query 0.00", "name.ts?query 0.00", "other.ts 0.00"]);
    expect(exitCode).toBe(0);
  });

  test.each<[string, string[]]>([
    ["made", ["made/loaded.ts 0.00", "made/unloaded.ts 0.00"]],
    ["!made", []],
  ])("%s, for a folder that a test makes", async (entry, expected) => {
    using dir = tempDir("cov-include", {
      "a.test.ts": `
        for (const name of ["loaded", "unloaded"]) await Bun.write("made/" + name + ".ts", ${JSON.stringify(code)});
        await import(process.cwd() + "/made/loaded.ts");`,
      "bunfig.toml": bunfig(),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", `--coverage-include=${entry}`]);
    expect(linesByFile(stderr)).toEqual(expected);
    expect(exitCode).toBe(0);
  });

  test("with --parallel, where no worker loads any of the files", async () => {
    using dir = tempDir("cov-include", { "lib.ts": code, "a.test.ts": "", "b.test.ts": "" });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--parallel=2", "--coverage-include=lib.ts"]);
    expect(linesByFile(stderr)).toEqual(["lib.ts 0.00"]);
    expect(exitCode).toBe(0);
  });

  test.skipIf(isWindows || process.getuid?.() === 0)("what cannot be read does not hide the rest", async () => {
    using dir = tempDir("cov-include", {
      "src/a/a.ts": code,
      "src/b/b.ts": code,
      "src/c/c.ts": code,
      "src/d.ts": code,
      "a.test.ts": "",
    });
    const locked = [path.join(String(dir), "src", "b"), path.join(String(dir), "src", "d.ts")];
    for (const it of locked) chmodSync(it, 0);
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include=src", "./a.test.ts"]);
    chmodSync(locked[0], 0o755);
    expect(messagesOf(stderr)).toEqual([
      `warn: Failed to read "${locked[0]}" (EACCES). It is not in the coverage report.`,
      warning(reasons.unread, `"src/d.ts"`),
    ]);
    expect(linesByFile(stderr)).toEqual(["src/a/a.ts 0.00", "src/c/c.ts 0.00", "src/d.ts -"]);
    expect(exitCode).toBe(0);
  });

  test.each([
    ["0.1", 1],
    ["{ branches = 0.1, perFile = true }", 1],
    ["0", 0],
  ])("no file and a threshold of %s", async (value, errors) => {
    using dir = tempDir("cov-include", {
      "a.test.ts": "",
      "bunfig.toml": bunfig(`coverageInclude = "scr"`, `coverageThreshold = ${value}`),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(messagesOf(stderr)).toEqual([
      `warn: No file matches the coverage include pattern "scr"`,
      ...Array(errors).fill(`error: No file is in the coverage report, so "coverageThreshold" is not met`),
    ]);
    expect(exitCode).toBe(errors);
  });

  test("a file that is not loaded does not run, and counts against a threshold", async () => {
    using dir = tempDir("cov-include", {
      "lib.ts": `console.log("ran");`,
      "a.test.ts": "",
      "bunfig.toml": bunfig(`coverageInclude = "*.ts"`, "coverageThreshold = 0.1"),
    });
    const { stdout, stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    expect(stdout).not.toContain("ran");
    expect(messagesOf(stderr)).toEqual(
      ["lines", "statements"].map(it => `error: Coverage of ${it} is 0.00%, which is below the threshold of 10%`),
    );
    expect(exitCode).toBe(1);
  });

  test.each(["", "hot.js", "types.d.ts", "a.svelte"])("an import that does not begin to run: %j", async name => {
    using dir = tempDir("cov-include", {
      "src/hot.js": "import.meta.hot.accept(globalThis.a ?? 1);",
      "src/types.d.ts": "export declare const a: 1;",
      "src/a.svelte": "",
      "throws.js": "throw 1;",
      "both.js": `import "./throws.js";` + (name && `import "./src/${name}";`),
      "a.test.js": `
        const contents = ${JSON.stringify(code)};
        Bun.plugin({ setup: build => void build.onLoad({ filter: /svelte$/ }, () => ({ contents, loader: "js" })) });
        await import("./both.js").catch(() => {});`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include=src"]);
    expect(rowsOf(stderr).slice(1)).toEqual(["src/hot.js|100.00|0.00|0.00|0.00|1"]);
    expect(exitCode).toBe(0);
  });

  test("warns about a pattern that matches nothing and a file that cannot be parsed", async () => {
    using dir = tempDir("cov-include", {
      "broken.ts": "const = ;",
      "broken-deep.ts": Buffer.alloc(200_000, "[").toString(),
      "fine.ts": code,
      "a.test.ts": "",
    });
    const flags = ["--coverage-include=scr/**", "--coverage-include={broken*,fine}.ts"];
    const { stderr, exitCode } = await bun(String(dir), ["test", ...flags]);
    expect(messagesOf(stderr)).toEqual([
      `warn: No file matches the coverage include pattern "scr/**"`,
      warning(reasons.unparsed, `"broken-deep.ts", "broken.ts"`),
    ]);
    expect(linesByFile(stderr)).toEqual(["fine.ts 0.00", "broken-deep.ts -", "broken.ts -"]);
    expect(exitCode).toBe(0);
  });
});

test.concurrent("what is no source file is not listed", async () => {
  using dir = tempDir("cov-no-source-file", {
    "bunfig.toml": bunfig(),
    "as-text.ts": `export const a = 1;`,
    "data.json": `{}`,
    "style.css": ``,
    "lib.ts": `export const a = 1;`,
    "a.test.ts": `
      import text from "./as-text.ts" with { type: "text" };
      import data from "./data.json";
      import "./lib.ts";
      import "data:text/javascript,export default 1";
      await import(URL.createObjectURL(new Blob(["export default 1"], { type: "text/javascript" })));
      const contents = "export default 1";
      Bun.plugin({ setup: build => void build.onLoad({ filter: /css$/ }, () => ({ contents, loader: "js" })) });
      await import("./style.css");
      Object(text, data);`,
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
  expect(rowsOf(stderr).slice(1)).toEqual(["lib.ts|100.00|100.00|100.00|100.00|"]);
  expect(exitCode).toBe(0);
});

describe.concurrent("a file is listed once it begins to run", () => {
  const ran = (name: string) => `${name}|100.00|100.00|100.00|100.00|`;
  const lib = "lib.js|0.00|100.00|100.00|100.00|1";
  const all = [ran("all.js"), ran("empty.mjs"), lib, ran("types.mts")];
  const inWorker = (...args: string[]) =>
    `new Promise(resolve => new (require("worker_threads").Worker)(${args}).on("exit", resolve))`;

  test.each<[string, string, string[]]>([
    [`import("./all.js")`, "--coverage", all],
    [`require("./all.js")`, "--coverage", all],
    [inWorker(`"./all.js"`), "--coverage", all],
    [inWorker(`'import("./all.js")'`, "{ eval: true }"), "--coverage", all],
    [`import("./behind-throw.js")`, "--coverage", [ran("throws.js")]],
    [`import("./behind-throw.js")`, "--coverage --parallel=2", [ran("throws.js")]],
    [`import("./behind-throw.js")`, "--coverage-include=lib.js", [lib]],
    [`import("./not-linked.js")`, "--coverage", []],
    [`import("./defers.js")`, "--coverage", [ran("defers.js")]],
    [`import("./hoists.js")`, "--coverage", [ran("calls.js"), "hoists.js|100.00|0.00|0.00|100.00|3"]],
  ])("%s, %s", async (load, flags, rows) => {
    using dir = tempDir("cov-begins", {
      "bunfig.toml": bunfig(),
      "all.js": `import "./empty.mjs"; import "./lib.js"; import "./types.mts";`,
      "empty.mjs": "",
      "lib.js": "export function f() {}",
      "types.mts": "type T = 1;",
      "throws.js": "throw 1;",
      "behind-throw.js": `import "./throws.js"; import "./all.js";`,
      "not-linked.js": `export { missing } from "./all.js";`,
      "defers.js": `import defer * as all from "./all.js"; export { all };`,
      "hoists.js": `import "./calls.js";\nexport function f() {}\nf();`,
      "calls.js": `import { f } from "./hoists.js"; throw f();`,
      "a.test.js": `try { await ${load}; } catch {}`,
      "b.test.js": "",
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", ...flags.split(" ")]);
    // A build with assertions reports its own modules.
    expect(rowsOf(stderr).filter(it => !/^(Allfiles|node:|internal:)/.test(it))).toEqual(rows);
    expect(exitCode).toBe(0);
  });
});

test.concurrent.each(["istanbul", "c8", "v8"])("%s ignore file", async tool => {
  using dir = tempDir("cov-ignore-file", {
    "bunfig.toml": bunfig(),
    "ignored.ts": `// ${tool} ignore file\nexport function f() {}`,
    "kept.ts": `export const text = "/* ${tool} ignore file */";`,
    "a.test.ts": `import "./ignored.ts"; import "./kept.ts";`,
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
  expect(rowsOf(stderr).slice(1)).toEqual(["kept.ts|100.00|100.00|100.00|100.00|"]);
  expect(exitCode).toBe(0);
});

describe.concurrent("a // @bun file is reported as it is", () => {
  test.each(["linked", "inline", "external"])("with --sourcemap=%s", async kind => {
    using dir = tempDir("cov-bundle", {
      "src/lib.ts": `export const pick = (v: number) => (v ? 1 : 2);`,
      "a.test.ts": `(await import(process.cwd() + "/out/lib.js")).pick(1);`,
    });
    const build = await bun(String(dir), [
      "build",
      "src/lib.ts",
      "--target=bun",
      "--outdir=out",
      "--sourcemap=" + kind,
    ]);
    expect(build.exitCode).toBe(0);
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage-include={out,src}/*"]);
    expect(rowsOf(stderr).slice(1)).toEqual([
      "out/lib.js|100.00|100.00|100.00|50.00|3",
      "src/lib.ts|0.00|0.00|0.00|0.00|1",
    ]);
    expect(exitCode).toBe(0);
  });

  test("without the function around CommonJS, and from its text if it has bytecode", async () => {
    using dir = tempDir("cov-bytecode", {
      "bunfig.toml": bunfig(),
      "lib.cjs": `exports.pick = function (v) { return v ? 1 : 2; };`,
      "a.test.ts": `require("./out/lib.js").pick(1);`,
    });
    const build = await bun(String(dir), ["build", "lib.cjs", "--target=bun", "--bytecode", "--outdir=out"]);
    expect(build.exitCode).toBe(0);
    const { exitCode } = await bun(String(dir), ["test", "--coverage-reporter=lcov"]);
    const lcov = readFileSync(path.join(String(dir), "coverage", "lcov.info"), "utf8");
    expect(lcov).toContain("FNF:1\nFNH:1\nFNDA:1,pick\n");
    expect(lcov).toContain("BRF:2\nBRH:1\n");
    expect(exitCode).toBe(0);
  });
});

describe.concurrent("the code that ran is not the text of the file", () => {
  async function run(files: Record<string, string>, ...flags: string[]) {
    using dir = tempDir("cov-other-text", {
      // A build with assertions reports the modules of Bun.
      "bunfig.toml": bunfig("coverageThreshold = { lines = 1 }", `coveragePathIgnorePatterns = ["*:*", "*:*/**"]`),
      ...files,
    });
    const reporters = ["text", "lcov", "json", "json-summary"].map(it => `--coverage-reporter=${it}`);
    const env = { BUN_TEST_PARALLEL_SCALE_MS: "0" };
    const { stderr, exitCode } = await bun(String(dir), ["test", ...reporters, ...flags], env);
    const reports = readdirSync(`${dir}/coverage`).map(it => readFileSync(`${dir}/coverage/${it}`, "utf8"));
    const written = reports.filter(it => it.includes("lib")).length;
    return { rows: rowsOf(stderr).slice(1), messages: messagesOf(stderr), written, exitCode };
  }
  const half = "\nwhile (!Set)\n  Map;";
  const halfRan = (name: string, ...warnings: string[]) => ({
    rows: [`${name}|100.00|50.00|50.00|100.00|3`],
    messages: [
      ...warnings.map(it => warning(it, `"${name}"`)),
      "error: Coverage of lines is 50.00%, which is below the threshold of 100%",
    ],
    written: 3,
    exitCode: 1,
  });
  const allRan = (name: string, ...warnings: string[]) => ({
    rows: [`${name}|100.00|100.00|100.00|100.00|`],
    messages: warnings.map(it => warning(it, `"${name}"`)),
    written: 3,
    exitCode: 0,
  });
  const load = (contents: string, ...names: string[]) => `
    Bun.plugin({ setup: build => void build.onLoad({ filter: /lib/ }, () => ({ contents: ${JSON.stringify(contents)}, loader: "js" })) });
    for (const name of ${JSON.stringify(names)}) require(process.cwd() + "/" + name);`;
  const arms = "exports.f = v => {\nif (v)\nSet;\nelse\nMap;\n};";
  const call = (v = 0) => `const file = require.resolve("./lib.js"); require(file).f(${v});`;
  const together = (a: string, b: string) => ({
    "a.test.ts": a + rendezvous("a", "b"),
    "b.test.ts": b + rendezvous("b", "a"),
  });
  const worker = `await new Promise((resolve, onerror) =>
    Object.assign(new Worker(process.cwd() + "/lib.js"), { onerror }).addEventListener("close", resolve));`;

  test.each(["lib.js", "lib.js?query", "lib.svelte"])("if a plugin changes %s", async name => {
    const files = { [name.split("?")[0]]: "Map;", "a.test.ts": load(half, name) };
    expect(await run(files)).toEqual(halfRan(name));
  });

  test("if a plugin changes it, in several processes", async () => {
    const files = { "lib.js": "Map;", ...together(load(arms) + call(0), load(arms) + call(1)) };
    expect(await run(files, "--parallel=2")).toEqual(allRan("lib.js"));
  });

  test("if a plugin makes code of what has none", async () => {
    expect(await run({ "lib.ts": "export type A = 1;", "a.test.ts": load(half, "lib.ts") })).toEqual(halfRan("lib.ts"));
    expect(await run({ "lib.svg": "<svg/>", "a.test.ts": load("Set;", "lib.svg") })).toEqual(allRan("lib.svg"));
  });

  test.each([
    ["lib.ts", "export type A = 1;", allRan],
    ["lib.ts", "Map;", halfRan],
    ["lib.svg", "", halfRan],
  ])("and its source map is empty: %s with %j", async (name, text, expected) => {
    const code = half + `\n//# sourceMappingURL=data:application/json,{"sources":[""],"mappings":""}`;
    expect(await run({ [name]: text, "a.test.ts": load(code, name) })).toEqual(expected(name));
  });

  test("and the comments that leave out lines are those of the code", async () => {
    const ignoring = "/* v8 ignore start */" + half;
    expect(await run({ "lib.js": ignoring, "a.test.ts": load(half, "lib.js") })).toEqual(halfRan("lib.js"));
    expect(await run({ "lib.js": half, "a.test.ts": load(ignoring, "lib.js") })).toEqual(allRan("lib.js"));
  });

  test.each([
    ["the file", "lib.js", "/* v8 ignore file */ Map;", half],
    ["a file in another language", "lib.svelte", "<!-- v8 ignore file -->", half],
    ["the code", "lib.js", "Map;", "/* v8 ignore file */" + half],
  ])("and %s says to ignore it", async (_, name, text, contents) => {
    expect(await run({ [name]: text, "a.test.ts": load(contents, name) })).toMatchObject({ rows: [], written: 0 });
  });

  test.each(["--isolate", "--parallel=2"])("if it changes after it is loaded: %s", async flag => {
    const test = `import "./lib.js"; await Bun.write("lib.js", "Set;");`;
    const text = half + "\n//# sourceMappingURL=data:";
    expect(await run({ "lib.js": text, "a.test.ts": test, "b.test.ts": "" }, flag)).toEqual(halfRan("lib.js"));
  });

  test.each<[string, string[]]>([
    [`Bun.write(file, "Date;")`, []],
    ["Bun.file(file).delete()", []],
    [`Bun.write(file, "Map;")`, [reasons.differs]],
  ])("if it changes, and then: %s", async (last, warnings) => {
    const test = `
      const file = require.resolve("./lib.cjs");
      require(file), delete require.cache[file], await Bun.write(file, ${JSON.stringify(half)});
      require(file), await ${last};`;
    expect(await run({ "lib.cjs": "Map;", "a.test.ts": test })).toEqual(halfRan("lib.cjs", ...warnings));
  });

  test.each([
    ["by way of a plugin before", load("Set;", "lib.js"), ""],
    ["by a worker after that", "", worker],
  ])("if it changes, and is also loaded %s", async (_, before, after) => {
    const last = `import "./lib.js"; await Bun.write("lib.js", "Map;");` + after;
    const files = { "lib.js": half, "a.test.ts": before, "b.test.ts": last };
    expect(await run(files, "--isolate", "./a.test.ts", "./b.test.ts")).toEqual(halfRan("lib.js", reasons.differs));
  });

  test.each([
    ["Set;", half, halfRan],
    [half, "Set;", allRan],
  ])("if a plugin makes %j of it and then %j, the last counts", async (first, last, expected) => {
    const files = { "lib.js": "Map;", "a.test.ts": load(first, "lib.js"), "b.test.ts": load(last, "lib.js") };
    expect(await run(files, "--isolate", "./a.test.ts", "./b.test.ts")).toEqual(expected("lib.js", reasons.differs));
  });

  test.each([
    [half, "Set;"],
    ["Set;", half],
  ])("if a plugin makes %j of it in one process and %j in another, it is always the same that counts", async (a, b) => {
    const files = { "lib.js": "Map;", ...together(load(a, "lib.js"), load(b, "lib.js")) };
    expect(await run(files, "--parallel=2")).toEqual(halfRan("lib.js", reasons.differs));
  });

  test("if a plugin makes other code of the same form in each process", async () => {
    const [a, b] = ["!Set", "Set.a ^= 1"].map(it => load(half.replace("!Set", it), "lib.js"));
    expect(await run({ "lib.js": "Map;", ...together(a, b) }, "--parallel=2")).toEqual(
      halfRan("lib.js", reasons.differs),
    );
  });

  test("if a plugin makes other comments each time", async () => {
    const [a, b] = [0, 1].map(v => load(`${arms} // ${v}`) + call(v));
    expect(await run({ "lib.js": "Map;", "a.test.ts": a, "b.test.ts": b }, "--isolate")).toEqual(allRan("lib.js"));
    expect(await run({ "lib.js": "Map;", ...together(a, b) }, "--parallel=2")).toEqual(allRan("lib.js"));
  });

  test.each([
    ["./a.test.ts", "./b.test.ts", allRan],
    ["./b.test.ts", "./a.test.ts", halfRan],
  ])("for some tests only, the last counts: %s %s", async (first, last, expected) => {
    const files = { "lib.js": half, "a.test.ts": `import "./lib.js";`, "b.test.ts": load("Set;", "lib.js") };
    expect(await run(files, "--isolate", first, last)).toEqual(expected("lib.js", reasons.differs));
  });

  test("for some tests only, the last counts with its earlier loads", async () => {
    const files = { "lib.js": arms, "a.test.ts": call(0), "b.test.ts": load(half, "lib.js"), "c.test.ts": call(1) };
    const order = ["./a.test.ts", "./b.test.ts", "./c.test.ts"];
    expect(await run(files, "--isolate", ...order)).toEqual(allRan("lib.js", reasons.differs));
  });

  test("for some tests only, the last counts that has run", async () => {
    const fails = load(`import "./missing.js"; Set;`) + `await import("./lib.js").catch(() => {});`;
    const files = { "lib.js": half, "a.test.ts": `import "./lib.js";`, "b.test.ts": fails };
    expect(await run(files, "--isolate", "./a.test.ts", "./b.test.ts")).toEqual(halfRan("lib.js"));
  });

  test("for some tests only, what has not run makes nothing older", async () => {
    const fails = load(`import "./missing.js";`) + `delete require.cache[file]; try { require(file); } catch {}`;
    const files = { "lib.js": arms, ...together(call(0) + "require(file).f(1);" + fails, load(half, "lib.js")) };
    expect(await run(files, "--parallel=2")).toEqual(allRan("lib.js", reasons.differs));
  });

  test("for some tests only, it is enough to be the last in one process", async () => {
    const both = call(0) + "delete require.cache[file];" + load(half, "lib.js");
    expect(await run({ "lib.js": arms, ...together(both, call(1)) }, "--parallel=2")).toEqual(
      allRan("lib.js", reasons.differs),
    );
    expect(await run({ "lib.js": arms, ...together(call(1), both) }, "--parallel=2")).toEqual(
      allRan("lib.js", reasons.differs),
    );
  });

  test.each(["\tSet;", "Set;"])("in one process only, the text of the file counts and not %j", async code => {
    const files = { "lib.js": half, ...together(`import "./lib.js";`, load(code, "lib.js")) };
    expect(await run(files, "--parallel=2")).toEqual(halfRan("lib.js", reasons.differs));
  });

  test.each<[string, Record<string, string>, string[]]>([
    ["after", { "a.test.ts": load(half, "lib.js") + worker }, []],
    ["before", { "a.test.ts": worker + load(half, "lib.js") }, []],
    ["again", { "a.test.ts": call() + "delete require.cache[file];" + load(half, "lib.js") + worker }, []],
    ["elsewhere", together(load(half, "lib.js"), worker), ["--parallel=2"]],
  ])("but for a worker, which has no plugins and loads it %s", async (_, tests, flags) => {
    expect(await run({ "lib.js": arms, ...tests }, ...flags)).toEqual(halfRan("lib.js", reasons.differs));
  });

  test("for some tests only, and is ignored", async () => {
    const ignored = load("/* v8 ignore file */ Set;", "lib.js");
    const files = { "lib.js": "Map;", "a.test.ts": load(half, "lib.js"), "b.test.ts": ignored };
    expect(await run(files, "--isolate", "./a.test.ts", "./b.test.ts")).toEqual(halfRan("lib.js"));
    expect(await run(files, "--isolate", "./b.test.ts", "./a.test.ts")).toEqual(halfRan("lib.js"));
  });

  const [ts, js] = ["ts", "js"].map(
    it => `await import(process.cwd() + "/lib.ts?${it}", { with: { type: "${it}" } });`,
  );
  test.each<[string, Record<string, string>]>([
    ["--isolate", { "a.test.ts": ts + js }],
    ["--parallel=2", together(ts, js)],
    ["--parallel=2", together(js, ts)],
  ])("or it is, in two languages: %s", async (flag, tests) => {
    expect(await run({ "lib.ts": "Object<((a) => 1)>(2);", ...tests }, flag)).toEqual({
      ...allRan("lib.ts", reasons.differs),
      rows: ["lib.ts|0.00|100.00|50.00|100.00|1"],
    });
  });

  test("or it is, but for the byte order mark", async () => {
    const text = "\uFEFFMap;\n//# sourceMappingURL=data:";
    expect(await run({ "lib.js": text, "a.test.ts": load(text, "lib.js") })).toEqual(allRan("lib.js"));
  });

  test("or it is, and cannot be parsed", async () => {
    // JavaScriptCore accepts it. The transpiler does not, and is left out.
    const unparsed = "// @bun\nclass A { static { var a; function a() {} } }";
    const names = [..."1234567"].map(it => `lib${it}.ts`);
    const test = names.map(it => `import "./${it}";`).join("");
    expect(await run({ ...Object.fromEntries(names.map(it => [it, unparsed])), "a.test.ts": test })).toEqual({
      rows: names.map(notMeasured),
      messages: [
        warning(reasons.unparsed, `"${names.slice(0, 5).join(`", "`)}" and 2 more`),
        `error: No file is in the coverage report, so "coverageThreshold" is not met`,
      ],
      written: 0,
      exitCode: 1,
    });
  });
});

describe.concurrent("the source map at the end of what a plugin returns", () => {
  const comment = "\n//# sourceMappingURL=";
  const url = (sources: (string | null)[], mappings: string, more = {}) =>
    "data:application/json;base64," + Buffer.from(JSON.stringify({ sources, mappings, ...more })).toString("base64");
  const file = "<a>\n  one two\n  three\n</a>\n";
  type Show = (report: any, lines: string) => unknown;
  type Row = { name: string; code: string; expected: string; text?: string | Buffer; show?: Show; load?: string };

  /** Each row has a folder of its name. */
  async function check(rows: Row[], option = "", messages: string[] = []) {
    using dir = tempDir("cov-plugin-map", {
      ...Object.fromEntries(rows.map(({ name, text = file }) => [name, { "a.svelte": text }])),
      "code.json": JSON.stringify(Object.fromEntries(rows.map(it => [it.name, it.code]))),
      "bunfig.toml": bunfig(`coverageReporter = ["json", "lcov"]`, option),
      "a.test.js": `
        function made({ path }) {
          const code = require("./code.json")[path.split(/[\\\\/]/).at(-2)];
          const [name, url] = [path, Bun.pathToFileURL(path)].map(it => encodeURIComponent(JSON.stringify(it)));
          const contents = code.replace("<path>", name).replace("<url>", url);
          return { contents: path.includes("Latin-1") ? Buffer.from(contents, "latin1") : contents, loader: "js" };
        }
        Bun.plugin({ setup: build => void build.onLoad({ filter: /svelte/ }, made) });
        const link = file => require("fs").symlinkSync(require("path").resolve(file, ".."), "link", "junction");
        let file;
        ${rows.map(({ name, load = "require(file)" }) => `file = process.cwd() + "/${name}/a.svelte", ${load}`)};`,
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
    const read = (name: string) => readFileSync(path.join(String(dir), "coverage", name), "utf8");
    const range = ({ start, end }: any) => `${start.line}:${start.column}-${end.line}:${end.column}`;
    const reports = JSON.parse(read("coverage-final.json"), (_, it) => (it.start ? range(it) : it));
    const shown = rows.map(({ name, show = (_, lines) => lines }) => {
      const record = read("lcov.info").split(`SF:${name}${path.sep}`)[1]?.split("LF:")[0];
      const lines = record ? (record.match(/(?<=^DA:).*/gm) ?? []).join(" ") : "not listed";
      return [name, String(show(reports[path.join(String(dir), name, "a.svelte")], lines))];
    });
    expect(shown).toEqual(rows.map(it => [it.name, it.expected]));
    expect(stderr.replace(/ ".*"/g, "").match(/(?<=^warn: )(?!TS100079:).*/gm) ?? []).toEqual(messages);
    expect(exitCode).toBe(0);
  }

  const [toThirdLine, json] = [url(["a.svelte"], ";AAEA"), `{"sources":[""],"mappings":";AAEA"}`];
  const allGive = (expected: string, rows: [name: string, url: string, text?: Row["text"], load?: string][]) =>
    rows.map(([name, url, text, load]) => ({ name, code: "//\nObject();" + comment + url, expected, text, load }));
  const mapped = (rows: [string, string, string, Row["text"]?][], show?: Show, file?: string) =>
    rows.map(([name, code, expected, text = file]) => {
      return { name, code: unmarked(code) + comment + url(["", "b.js"], mappingsOf(code)), expected, text, show };
    });

  test("is used if it is about the file", () =>
    check([
      ...allGive("3,1", [
        ["by its name", toThirdLine],
        ["with the largest number", url([""], ";AAEA+/////D")],
        ["by its decoded text", url([null], ";AAEA", { sourcesContent: ["\uFFFD\n\na"] }), latin1("\xe4\xb8\n\na")],
        ["by its path", "data:application/json," + json.replace(`""`, "<path>")],
        ["by its URL", "data:application/json," + json.replace(`""`, "<url>")],
        ["from a root", url(["a.svelte"], ";AAEA", { sourceRoot: "../from a root/" })],
        ["from a root without a slash", url(["a.svelte"], ";AAEA", { sourceRoot: "../from a root without a slash" })],
        ["by a relative URL", url(["../by%20a%20relative%20URL/a.svelte?a#b"], ";AAEA")],
        ["from a URL", url(["a.svelte"], ";AAEA", { sourceRoot: "../from%20a%20URL" })],
        ["from one with a slash", url(["../%61.svelte"], ";AAEA", { sourceRoot: "b/" })],
        ["by a path that is no URL %41#", url(["../by a path that is no URL %41#/a.svelte"], ";AAEA")],
        ["by way of a link", url(["../link/a.svelte"], ";AAEA"), file, `link(file), require(file)`],
        ["from a root without a name", url([""], ";AAEA", { sourceRoot: "/" })],
        ["by two names", url(["a.svelte", "./a.svelte"], ";ACEA")],
        ["by its text", url(["<stdin>"], ";AAEA", { sourcesContent: [file] })],
        ["without a name", url([null], ";AAEA", { sourcesContent: [file] })],
        ["after a byte order mark", url([""], ";AAEA", { sourcesContent: ["\uFEFF" + file] }), "\uFEFF" + file],
        ["with null for the text", url(["a.svelte"], ";AAEA", { sourcesContent: [null] })],
        ["and others", url(["b.svelte", "a.svelte"], "AAgBA;ACdA")],
        ["with names", url([""], ";AAEAA", { names: ["a"] })],
        ["with escapes", "data:application/json;charset=utf-8," + encodeURIComponent(json)],
        ["before other comments", toThirdLine + "\r\n\n  //# sourceURL=a\n/**/"],
        ["after another one", "data:" + comment + toThirdLine],
        ["for a file with a query", toThirdLine, file, `require(file + "?a")`],
      ]),
      { name: "in a block", code: `//\nObject();\n/*# sourceMappingURL=${toThirdLine} */`, expected: "3,1" },
      { name: "in the old form", code: `//\nObject();\n//@ sourceMappingURL=${toThirdLine}`, expected: "3,1" },
      { name: "for what Bun has printed", code: "// @bun\nObject();" + comment + toThirdLine, expected: "3,1" },
      ...allGive("2,1", [["but not if it is gone", toThirdLine, file, `require(file), await Bun.file(file).delete()`]]),
    ]));

  test.each<[string, string[], [string, string][]]>([
    [
      "there is none",
      [],
      [
        ["it is not inline", "a.svelte.map"],
        ["the last one is not", toThirdLine + comment + "a.svelte.map"],
        ["code follows", toThirdLine + "\n;"],
        ["it is in a template", `\nfunction a(b = \`${comment}${toThirdLine}\`) {}`],
      ],
    ],
    [
      "it is about another text",
      [`${reasons.otherText} and 4 more`],
      [
        ["another name", url(["b.svelte"], ";AAEA")],
        ["from another folder", url(["from another folder/a.svelte"], ";AAEA")],
        ["another scheme", url(["https://a/a.svelte"], ";AAEA")],
        ["another host", "data:application/json," + json.replace(`[""]`, `[<path>],"sourceRoot":"file://a"`)],
        ["no URL", url(["https://["], ";AAEA")],
        ["a folder", url(["."], ";AAEA")],
        ["another root", url(["a.svelte"], ";AAEA", { sourceRoot: ".." })],
        ["another text", url(["a.svelte"], ";AAEA", { sourcesContent: [file + " "] })],
        ["no name", url([null], ";AAEA")],
      ],
    ],
    [
      "it is invalid or an index map",
      [`${reasons.invalidMap} and 14 more`],
      [
        ["the file is too short", url([""], ";AAKA")],
        ["the code is", url([""], ";;;AAAA")],
        ["a line before the first", url([""], ";AADA")],
        ["a source after the last", url([""], ";ACAA")],
        ["two fields", url([""], ";AA")],
        ["six", url([""], ";AAAAAA")],
        ["a number that does not end", url([""], ";AAAg")],
        ["a number that is too large", url([""], ";AAAggggggE")],
        ["what is not ASCII", url([""], ";AAAðA")],
        ["what is no digit", url([""], ";+BAAA,!AAAA")],
        ["no mappings", `data:application/json,{"sources":[""]}`],
        ["sections", `data:application/json,{"sections":[{"offset":{"line":0,"column":0},"map":${json}}]}`],
        ["sections and mappings", url([""], ";AAEA", { sections: [] })],
        ["no mappings of another file", `data:application/json,{"sources":["b.svelte"]}`],
        ["no sources", `data:application/json,{"mappings":";AAEA"}`],
        ["no object", "data:application/json,null"],
        ["no JSON", "data:application/json,{"],
        ["no base64", "data:application/json;base64,{"],
        ["no data", "data:"],
      ],
    ],
    [
      "it has no position in the file",
      [],
      [
        ["no line is mapped", url([""], ";;")],
        ["all is from another file", url(["", "b.js"], ";ACAA")],
        ["no source", url([], "")],
        ["only mappings", `data:application/json,{"mappings":""}`],
      ],
    ],
  ])("is not used if %s", (_, messages, rows) => check(allGive("2,1", rows), "", messages));

  test("is ignored with coverageIgnoreSourcemaps", () =>
    check(allGive("1,1", [["a", toThirdLine]]), "coverageIgnoreSourcemaps = true"));

  test("gives the positions", () => {
    const statements = mapped(
      [
        ["up to the end of the line", "«2:2»Set;", "2:2-2:9 1"],
        ["up to the next one", "«2:2»Set;«2:6»", "2:2-2:6 1"],
        ["before it", "«2:2»/**/ Set;", "2:2-2:9 1"],
        ["on the line before it", "«2:2»/**/\nSet;", ""],
        ["before one to nothing", "«2:2»Set; «»Map;", "2:2-2:9 1"],
        ["before one to another file", "«2:2»Set; «9:9:1»Map;", "2:2-2:9 1"],
        ["the last of two", "«1:0»«2:2»Set;", "2:2-2:9 1"],
        ["in it", "Set; Object(\n«2:2»Set);", "2:2-2:9 1"],
        ["after it", "{ Set; «2:2»}", ""],
        ["in a function in it", "Object(() => «2:2»Set);", "2:2-2:9 0"],
        ["at the space before that", "Object(() => {\n«2:2»  /**/ Set; });", "2:2-2:9 0"],
        ["after that", "Object(() => Set, «2:2»Map);", ""],
        ["in an arm", "Object(Set || «2:2»Map);", ""],
        ["in the first operand", "if («2:2»Set«» || Map);", "2:2-2:9 1"],
        ["for its start and its end", "«2:2»Object(\n«3:2»);", "2:2-3:7 1"],
        ["to an end that comes first", "«2:2»Object(\n«1:0»);", "2:2-2:9 1"],
        ["to the end of a line", "«2:9»Set;", "2:9-2:10 1"],
        ["past it", "«2:99»Set;", "2:9-2:10 1"],
        ["to the end of the file", "«5:0»Set;", "5:0-5:0 1"],
        ["for several", "«2:2»Set; () => Set;", "2:2-2:9 1,2:2-2:9 1,2:2-2:9 0"],
        ["in UTF-16", "'é汉🎉'; «1:4»Set;", "1:4-1:6 1", "é汉🎉🎉"],
        ["in a file that is not UTF-8", "«1:3»Set;", "1:3-1:5 1", latin1("\xa9\xa9\xa9a\xe4\xb8")],
        ["in code that is Latin-1", "/*\xfc\xfc*/Map;«2:2»Set;", "2:2-2:9 1"],
        ["in a surrogate pair", "«1:2»Set;", "1:2-1:4 1", "é🎉a"],
      ],
      ({ s, statementMap }) => Object.keys(s).map(it => `${statementMap[it]} ${s[it]}`),
      file.replaceAll("\n", "\r\n"),
    );
    const unsorted = { name: "unsorted", code: "Set; Map;" + comment + url([""], "KAEA,LADA"), expected: "2,1 3,1" };
    const functions = mapped(
      [
        ["at the name and the body", "function «1:0»a() «2:2»{}", "1:0-1:3 2:2-2:9 0"],
        ["at a parameter", "function a(«2:2»b«») {}", "2:2-2:9 2:2-2:9 0"],
        ["in the body", "function a() { «2:2»Set; }", ""],
      ],
      ({ f, fnMap }) => Object.keys(f).map(it => `${fnMap[it].decl} ${fnMap[it].loc} ${f[it]}`),
    );
    const branches = mapped(
      [
        ["at all parts", "«1:0»Set ? «2:2»1 : «3:2»2;", "1:0-3:7 2:2-2:9,3:2-3:7 1,0"],
        ["at the test", "«2:2»Set«» ? 1 : 2;", "2:2-2:9 2:2-2:9,2:2-2:9 1,0"],
        ["at one arm", "Set ? 1 : «2:2»2;", "2:2-2:9 2:2-2:9,2:2-2:9 1,0"],
        ["no else", "«2:2»if (Set);", "2:2-2:9 2:2-2:9,undefined:undefined-undefined:undefined 1,0"],
        ["in a body", "if (Set) { «2:2»Set;«» } else {}", ""],
      ],
      ({ b, branchMap }) => Object.keys(b).map(it => `${branchMap[it].loc} ${branchMap[it].locations} ${b[it]}`),
    );
    return check([...statements, unsorted, ...functions, ...branches]);
  });

  const [next, three] = ["/* c8 ignore next */", "«2:0»Set;\n«3:0»Map;\n«4:0»Date;"];

  test("gives the lines that the comments in the file leave out", () => {
    const lines = mapped(
      [
        ["the tool drops the comment", three, "3,1 4,1"],
        ["it breaks the line", `${next}\n«2:0»if (!Set)\n«2:1»Map;`, ""],
        ["it adds one", `${next}\n«3:0»Set;`, "3,1"],
        ["but for a node", `/* v8 ignore next */\n«3:0»Set;`, ""],
        ["up to the end of the line", three, "3,1 4,1", "// c8 ignore next\r2\r3\r4 */"],
        ["of two lines", three, "4,1", "/* c8 ignore next\n*/\n3\n4"],
        ["in another comment", three, "4,1", "<!-- /* v8 ignore start */ -->\n2\n# /* v8 ignore stop */\n4"],
        ["of other languages", three, "4,1", "<!-- v8 ignore start -->\n2\n### v8 ignore stop ###\n4"],
        ["without spaces", three, "4,1", "#c8 ignore start\n2\n<!--c8 ignore stop-->\n4"],
        ["with the text on the next line", three, "4,1", "###*\nc8 ignore next ###\n3\n4"],
        ["without an end", three, "3,1 4,1", "### c8 ignore next\n2\n3\n4"],
        ["that only starts like a block", three, "3,1 4,1", "//* c8 ignore next\n2\n3\n4 */"],
        ["like that in CoffeeScript", three, "3,1 4,1", "#### c8 ignore next\n2\n3\n4 ###"],
        ["before code", three, "2,1 4,1", "1\n<!-- node:coverage ignore next --> 2\n3\n4"],
        ["alone", three, "4,1", "1\r\n\t<!-- node:coverage ignore next --> \r\n3\r\n4"],
        ["alone after a hash", three, "4,1", "1\n# node:coverage ignore next\n3\n4"],
        ["of none", three, "2,1 3,1 4,1", "-- c8 ignore start\n* c8 ignore start\n/ c8 ignore start\n4"],
        ["after what looks like one", three, "3,1", `1\n"a//b" ${next}\n"a/*"\n4 ${next}`],
        ["that does not end", three, "2,1 3,1 4,1", "/* c8 ignore next\n2\n3\n4/"],
      ],
      undefined,
      `${next}\none\ntwo\nthree`,
    );
    const others = mapped(
      [
        ["the keyword of a function", "«2:0»function «3:0»a() {}", ""],
        ["its name", "«3:0»function «2:0»a«3:0»() {}", ""],
        ["a parameter that it is listed at", "function a(«2:0»b) {}", ""],
        ["its body", "«3:0»function a() «2:0»{}", "0"],
        ["the first body of an if", "«3:0»if (Set) «2:0»Map; else «3:0»Date;", "3 0"],
        ["the second", "«3:0»if (Set) Map; else «2:0»Date;", "3 1"],
        ["both", "«3:0»if (Set) «2:0»Map; else Date;", ""],
        ["the test of bodies without a mapping", "«2:0»if (Set)\nMap;\nelse\nDate;", ""],
        ["of arms with one", "«2:0»Set ? «3:0»1 : 2;", "2 1,0"],
      ],
      ({ b, branchMap, f }) => [...Object.values(f), ...Object.keys(b).map(it => `${branchMap[it].line} ${b[it]}`)],
      `${next}\none\ntwo\nthree`,
    );
    return check([...lines, ...others]);
  });

  test("goes by the syntax of the file if that is known", () =>
    check(
      [
        ...mapped([
          ["text", three, "2,1 3,1 4,1", `<a>\n${next}\n/* c8 ignore file */\n</a>`],
          ["an error", three, "4,1", `<a>\n${next}\n3\n</b>`],
        ]),
        ...allGive("", [["no code", url([""], ""), "//"]]),
        ...allGive("2,1", [["no code and no source", url([], ""), "//"]]),
      ],
      `[loader]\n".svelte" = "js"`,
    ));
});

test.concurrent.each<[string, string[], number]>([
  [`coverageInclude = "src"`, ["src/a.cjs|0.00|100.00|100.00|100.00|1"], 0],
  [`coveragePathIgnorePatterns = "src/*"`, [], 0],
  [`coverageThreshold = { src = { functions = 1 } }`, ["src/a.cjs|0.00|100.00|100.00|100.00|1"], 1],
])("a file that is loaded by relative names: %s", async (option, rows, expectedExitCode) => {
  using dir = tempDir("cov-relative", {
    "bunfig.toml": bunfig(option),
    "src/a.cjs": "switch (next++) { case 0: break; case 1: break; case 2: break; case 3: Object(() => {}); }",
    "src/folder": {},
    // Windows takes out `link\..` before it looks for the link.
    "a.test.js": `
      import { codeCoverageForFile } from "bun:jsc";
      import Module from "node:module";
      const find = name => ${rows.length} && codeCoverageForFile(name);
      globalThis.next = 0;
      for (const name of ["src//a.cjs", "${isWindows ? "link/../src/a.cjs" : "link/../a.cjs"}"])
        await import(URL.createObjectURL(Bun.file(name))), find(name);
      Module._resolveFilename = () => "./src/a.cjs";
      require("alias"), find("./src/a.cjs");
      process.chdir("src"), Module._extensions[".js"](new Module("a.cjs"), "a.cjs"), find("a.cjs");`,
  });
  symlinkSync(path.join(String(dir), "src", "folder"), path.join(String(dir), "link"), "junction");
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
  expect(rowsOf(stderr).slice(1)).toEqual(rows);
  expect(exitCode).toBe(expectedExitCode);
});

test.concurrent("a link stays in a name that has ..", async () => {
  using dir = tempDir("cov-relative", {
    "shared/a.js": "export const pick = v => (v ? 1 : 2);",
    "app/bunfig.toml": bunfig(),
    "app/folder": {},
    "app/a.test.js": `
      for (const [index, name] of ["link/a.js", "folder/../link/a.js"].entries())
        (await import(URL.createObjectURL(Bun.file(name)))).pick(index);`,
  });
  symlinkSync(path.join(String(dir), "shared"), path.join(String(dir), "app", "link"), "junction");
  const { stderr, exitCode } = await bun(path.join(String(dir), "app"), ["test", "--coverage"]);
  expect(rowsOf(stderr).slice(1)).toEqual(["link/a.js|100.00|100.00|100.00|100.00|"]);
  expect(exitCode).toBe(0);
});

test.concurrent("a name that is made up is listed and ignored in the form of a path", async () => {
  using dir = tempDir("cov-virtual", {
    "bunfig.toml": bunfig(`coveragePathIgnorePatterns = "https:/a/ignored.js"`),
    "a.test.ts": `
      import { codeCoverageForFile } from "bun:jsc";
      for (const name of ["https://a/ignored.js", "https://a/listed.js", "made-up/../a.js"]) {
        Bun.plugin({ setup: build => void build.module(name, () => ({ contents: "Object();", loader: "js" })) });
        require(name);
      }
      codeCoverageForFile("https://a/listed.js");`,
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
  expect(rowsOf(stderr).slice(1)).toEqual([
    "https:/a/listed.js|100.00|100.00|100.00|100.00|",
    "made-up/../a.js|100.00|100.00|100.00|100.00|",
  ]);
  expect(exitCode).toBe(0);
});

// Only on Windows does the working directory keep the link.
test.concurrent.each([
  ["link/app", "../shared"],
  ["link-to-app", isWindows ? "../real/shared" : "../shared"],
])("in the working directory %s", async (cwd, shared) => {
  using dir = tempDir("cov-linked-root", {
    "real/app/bunfig.toml": bunfig(
      `preload = "./setup.js"`,
      `coverageInclude = [".", "${shared}"]`,
      `coveragePathIgnorePatterns = "ignored.js"`,
      `coverageDir = "${shared}/coverage"`,
      `coverageReporter = ["text", "json"]`,
    ),
    "real/app/setup.js": "Object();",
    "real/app/ignored.js": "Object();",
    "real/app/loaded.js": "Object();",
    "real/app/unloaded.js": "Object();",
    "real/app/mapped.js": "Object();",
    "real/shared/loaded.js": "Object();",
    "real/shared/relative.js": "Object();",
    "real/shared/unloaded.js": "Object();",
    "real/app/a.test.js": `
      import { realpathSync } from "node:fs";
      import { resolve } from "node:path";
      const map = JSON.stringify({ sources: [realpathSync("mapped.js")], mappings: "AAAA" });
      const contents = "Set;\\n//# sourceMappingURL=data:application/json," + encodeURIComponent(map);
      Bun.plugin({ setup: build => void build.onLoad({ filter: /mapped/ }, () => ({ contents, loader: "js" })) });
      require(resolve("mapped.js"));
      Bun.plugin({ setup: build => void build.module(resolve("made-up.js"), () => ({ contents: "", loader: "js" })) });
      require(resolve("made-up.js"));
      await import(URL.createObjectURL(Bun.file("../shared/relative.js")));
      for (const name of ["ignored.js", "loaded.js", resolve("${shared}/loaded.js")])
        for (const file of [name, realpathSync(name)]) await import(URL.createObjectURL(Bun.file(file)));`,
  });
  symlinkSync(path.join(String(dir), "real"), path.join(String(dir), "link"), "junction");
  symlinkSync(path.join(String(dir), "real", "app"), path.join(String(dir), "link-to-app"), "junction");
  const { stderr, exitCode } = await bun(path.join(String(dir), cwd), ["test", "--coverage"]);
  expect(rowsOf(stderr).slice(1)).toEqual([
    "loaded.js|100.00|100.00|100.00|100.00|",
    "made-up.js|100.00|100.00|100.00|100.00|",
    "mapped.js|100.00|100.00|100.00|100.00|",
    "unloaded.js|100.00|0.00|0.00|100.00|1",
    `${shared}/loaded.js|100.00|100.00|100.00|100.00|`,
    `${shared}/relative.js|100.00|100.00|100.00|100.00|`,
    `${shared}/unloaded.js|100.00|0.00|0.00|100.00|1`,
  ]);
  const report = readFileSync(path.join(String(dir), "real", "shared", "coverage", "coverage-final.json"), "utf8");
  expect(Object.keys(JSON.parse(report))[0]).toBe(path.join(String(dir), isWindows ? cwd : "real/app", "loaded.js"));
  expect(exitCode).toBe(0);
});

test.concurrent.each<[string, string[], string[]]>([
  [bunfig(`preload = "./setup.ts"`), [], ["helper.ts"]],
  [bunfig(`preload = "./setup"`), ["--parallel=2"], ["helper.ts"]],
  [bunfig(), ["--preload=./setup.ts", "--coverage-include=."], ["helper.ts"]],
  [bunfig(), ["--preload=file://./setup.ts"], ["helper.ts"]],
  ["[test]\ncoverageSkipTestFiles = false", ["-r", "./setup.ts"], ["a.test.ts", "b.test.ts", "helper.ts", "setup.ts"]],
])("a preload is listed if test files are: %j %j", async (config, flags, listed) => {
  using dir = tempDir("cov-preload", {
    "bunfig.toml": config,
    "setup.ts": `import "./helper.ts";`,
    "helper.ts": "",
    "a.test.ts": "",
    "b.test.ts": "",
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage", ...flags]);
  expect(rowsOf(stderr).slice(1)).toEqual(listed.map(it => `${it}|100.00|100.00|100.00|100.00|`));
  expect(exitCode).toBe(0);
});

test.concurrent.each([[], ["--parallel=2"], [".test"], ["./other", "./test"]].map(it => [it]))(
  "the tests beside a preload are found: %j",
  async flags => {
    const files = [
      "other/a.test.ts",
      "test/b.test.ts",
      "test/in/c.test.ts",
      "test/in/in/d.test.ts",
      "test/in/setup.ts",
    ];
    using dir = tempDir("cov-preload-folder", {
      "bunfig.toml": `[test]\ncoverageSkipTestFiles = false\npreload = "./test/in/setup.ts"`,
      ...Object.fromEntries(files.map(it => [it, ""])),
    });
    const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage", ...flags]);
    expect(rowsOf(stderr).slice(1)).toEqual(files.map(it => `${it}|100.00|100.00|100.00|100.00|`));
    expect(exitCode).toBe(0);
  },
);

// https://github.com/oven-sh/bun/issues/15538
test.concurrent.each(["--coverage", "--coverage-include=.", "--coverage-include=.."])(
  "%s in a project that is in node_modules",
  async flag => {
    using dir = tempDir("cov-in-node-modules", {
      "node_modules/app/bunfig.toml": bunfig(),
      "node_modules/app/package.json": `{ "name": "app", "sideEffects": false }`,
      "node_modules/app/lib.js": "export const unused = 1;",
      "node_modules/app/node_modules/nested/index.js": "",
      "node_modules/hoisted/index.js": "",
      "node_modules/app/a.test.js": `import "./lib.js"; import "nested"; import "hoisted";`,
    });
    const { stderr, exitCode } = await bun(path.join(String(dir), "node_modules", "app"), ["test", flag]);
    expect(rowsOf(stderr).slice(1)).toEqual(["lib.js|100.00|100.00|100.00|100.00|"]);
    expect(exitCode).toBe(0);
  },
);

test.concurrent.each([
  ["--coverage", "made-up.js|100.00|100.00|100.00|100.00|"],
  ["--coverage-include=.", "made-up.js|100.00|0.00|0.00|100.00|1"],
])("%s: a module that a plugin makes up is not the file of that name", async (flag, row) => {
  using dir = tempDir("cov-virtual", {
    "bunfig.toml": bunfig(),
    "made-up.js": "Object();",
    "a.test.ts": `
      Bun.plugin({ setup: build => void build.module("made-up.js", () => ({ contents: "Object();", loader: "js" })) });
      require("made-up.js");`,
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", flag]);
  expect(rowsOf(stderr).slice(1)).toEqual([row]);
  expect(exitCode).toBe(0);
});

// Windows doesn't allow `?` and `:` in a file name.
test.concurrent.skipIf(isWindows).each<[string, string[]]>([
  ["--coverage", ["lib.js?\0", "made-up:\0"]],
  ["--coverage-include=*.js", ["lib.js?\0"]],
  ["--coverage-include=lib.js?", []],
])("%s: a name does not end at a null byte", async (flag, listed) => {
  using dir = tempDir("cov-null-byte", {
    "bunfig.toml": bunfig(),
    "lib.js": "Object();",
    "lib.js?": "Array();",
    "made-up:": "Array();",
    "a.test.ts": `
      const load = () => ({ contents: "Object();", loader: "js" });
      for (const namespace of ["file", "made-up"])
        Bun.plugin({ setup: build => void build.onLoad({ filter: /\\0/, namespace }, load) });
      for (const name of ["./lib.js?\\0", "made-up:\\0"]) await import(name);`,
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", flag]);
  expect(rowsOf(stderr).slice(1)).toEqual(listed.map(it => `${it}|100.00|100.00|100.00|100.00|`));
  expect(exitCode).toBe(0);
});

test.concurrent.skipIf(isWindows)("a module with the name of a pipe is loaded again with another text", async () => {
  const test = (...texts: string[]) => `
    for (const [index, contents] of ${JSON.stringify(texts)}.entries()) {
      const name = process.cwd() + "/" + index + ".js";
      Bun.plugin({ setup: build => void build.module(name, () => ({ contents, loader: "js" })) });
      require(name);
    }`;
  using dir = tempDir("cov-pipe", {
    "bunfig.toml": bunfig(),
    "a.test.ts": test("Object();", "Object(() => {});"),
    "b.test.ts": test("Object();", "Object();"),
  });
  for (const name of ["0.js", "1.js"]) mkfifo(path.join(String(dir), name));
  const { stderr, exitCode } = await bun(String(dir), [
    "test",
    "--isolate",
    "--coverage",
    "./a.test.ts",
    "./b.test.ts",
  ]);
  expect(rowsOf(stderr).slice(1)).toEqual(["0.js|100.00|100.00|100.00|100.00|", "1.js|100.00|100.00|100.00|100.00|"]);
  expect(messagesOf(stderr)).toEqual([warning(reasons.differs, `"1.js"`)]);
  expect(exitCode).toBe(0);
});

test.concurrent("an error in the value of a macro has its position", async () => {
  using dir = tempDir("cov-macro", {
    "macro.ts": `export function cyclic() { const a = {}; return (a.a = a); }`,
    "lib.ts": `import { cyclic } from "./macro.ts" with { type: "macro" };\nexport const a = cyclic();`,
    "a.test.ts": `import "./lib.ts";`,
  });
  const { stderr, exitCode } = await bun(String(dir), ["test", "--coverage"]);
  expect(stderr).toMatch(/error: Maximum call stack size exceeded\s+at .*lib\.ts:2:18/);
  expect(exitCode).toBe(1);
});

test.concurrent.each([[[]], [["--parallel=2"]]])("the flags override bunfig.toml: %j", async parallel => {
  using dir = tempDir("cov-flags", {
    "bunfig.toml": bunfig(`coverage = false`, `coverageReporter = "lcov"`, `coverageDir = "from-bunfig"`),
    "lib.ts": "",
    "a.test.ts": `import "./lib.ts";`,
    "b.test.ts": "",
  });
  const fromBunfig = await bun(String(dir), ["test", "--coverage", ...parallel]);
  expect(readFileSync(path.join(String(dir), "from-bunfig", "lcov.info"), "utf8")).toContain("SF:lib.ts\n");
  expect(fromBunfig.exitCode).toBe(0);

  const flags = ["--coverage-reporter=json-summary", "--coverage-dir=from-flag"];
  const fromFlags = await bun(String(dir), ["test", ...flags, ...parallel]);
  expect(readdirSync(path.join(String(dir), "from-flag"))).toEqual(["coverage-summary.json"]);
  expect(fromFlags.exitCode).toBe(0);
});

describe.concurrent.each([[[]], [["--parallel=2"]]])("--no-coverage %j", parallel => {
  test.each<[string, boolean, { BUN_OPTIONS?: string; ".env"?: string }]>([
    ["", true, {}],
    ["--no-coverage", false, {}],
    ["--coverage --no-coverage", false, {}],
    ["--no-coverage --coverage", true, {}],
    ["--no-coverage --coverage --no-coverage", false, {}],
    ["--no-coverage --coverage-reporter=lcov", false, {}],
    ["--no-coverage --coverage-include=.", false, {}],
    ["--no-coverage -t --coverage", false, {}],
    ["-t --no-coverage", true, {}],
    ["", false, { BUN_OPTIONS: "--no-coverage" }],
    ["--coverage", true, { BUN_OPTIONS: "--no-coverage" }],
    ["--no-coverage", false, { BUN_OPTIONS: "--coverage" }],
    // Only the workers get these.
    ["", true, { ".env": "BUN_OPTIONS=--no-coverage" }],
    ["--no-coverage", false, { ".env": "BUN_OPTIONS=--coverage" }],
  ])("%j is covered: %p, with %j", async (flags, isCovered, { ".env": file = "", ...env }) => {
    const testFile = `import { folded } from "./lib.ts"; test("--coverage --no-coverage", () => console.log("" + folded));`;
    using dir = tempDir("cov-off", {
      ".env": file,
      "bunfig.toml": bunfig("coverage = true", `coverageReporter = "lcov"`, "coverageThreshold = { functions = 1 }"),
      "lib.ts": "export const folded = () => 0 || 1;",
      "a.test.ts": testFile,
      "b.test.ts": testFile,
    });
    const args = ["test", ...parallel, ...flags.split(" ").filter(Boolean)];
    const { stdout, stderr, exitCode } = await bun(String(dir), args, env);
    expect((stdout + stderr).match(/^\(\) => .*/gm)).toEqual(Array(2).fill(isCovered ? "() => 0 || 1" : "() => 1"));
    expect(messagesOf(stderr)).toEqual(
      isCovered ? ["error: Coverage of functions is 0.00%, which is below the threshold of 100%"] : [],
    );
    expect(existsSync(path.join(String(dir), "coverage"))).toBe(isCovered);
    expect(exitCode).toBe(isCovered ? 1 : 0);
  });
});

test.concurrent.each<[string, string[], string]>([
  [
    "",
    ["--coverage-reporter=html"],
    `invalid coverage reporter 'html'. Available options: 'text' (console output), 'lcov' (lcov.info), 'json' (coverage-final.json), 'json-summary' (coverage-summary.json)`,
  ],
  [`coverageReporter = ["text", "html"]`, [], `Invalid coverage reporter "html"`],
  [`coverageInclude = 1`, [], `coverageInclude must be a string or array of strings`],
  [`coverageInclude = [1]`, [], `coverageInclude must be a string or array of strings`],
  [`coverageThreshold = { branches = "1" }`, [], `expected number but received string`],
  [`coverageThreshold = { src = { branches = "1" } }`, [], `expected number but received string`],
  [`coverageThreshold = { src = { branches = {} } }`, [], `expected number but received object`],
  [`coverageThreshold = { lines = 1, global = { lines = 0 } }`, [], `This key is also set in "global"`],
  [`coverageThreshold = { global = { perFile = true }, perFile = false }`, [], `This key is also set in "global"`],
  [`coverageThreshold = { perFile = 1 }`, [], `expected boolean but received number`],
  [`coverageDir = "a.test.ts\\u0000"`, ["--coverage-reporter=lcov"], `expected a string without null bytes`],
  [`coverageInclude = "a\\u0000"`, [], `expected a string without null bytes`],
  [`coverageInclude = ["a", "b\\u0000"]`, [], `expected a string without null bytes`],
  [`coverageThreshold = { "a\\u0000" = { lines = 1 } }`, [], `expected a string without null bytes`],
])("%s %j is an error", async (option, flags, message) => {
  using dir = tempDir("cov-invalid", { "bunfig.toml": bunfig(option), "a.test.ts": "" });
  const { stderr, exitCode } = await bun(String(dir), ["test", ...flags]);
  expect(stderr).toContain(`error: ${message}`);
  expect(exitCode).toBe(1);
});

test.concurrent("bun:jsc codeCoverageForFile() throws for what is not counted", async () => {
  using dir = tempDir("cov-for-file", {
    "lib.ts": `export const a = 1;`,
    "a.test.ts": `
      import { codeCoverageForFile } from "bun:jsc";
      import "./lib.ts";
      try {
        console.log(codeCoverageForFile(require.resolve("./lib.ts"), true));
      } catch (error) {
        console.log(error.message);
      }`,
    "ignores.toml": bunfig("coverageIgnoreSourcemaps = true"),
  });
  const [plain, covered, ignored] = await Promise.all(
    [[], ["--coverage"], ["--coverage", "--config=ignores.toml"]].map(flags => bun(String(dir), ["test", ...flags])),
  );
  expect(ignored.stdout).toContain("lib.ts | ");
  expect(plain.stdout).toEndWith("\nNo source for file\n");
  expect(covered.stdout).toEndWith(`\nTo ignore source maps, set "coverageIgnoreSourcemaps" in bunfig.toml\n`);
});
