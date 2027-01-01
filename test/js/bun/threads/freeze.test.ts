// Object.freeze() and Object.seal() of what only Bun has. WebKit's JSTests/threads/freeze-*.js have the rest.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { endOfCompiledTestRun } from "./compiled-test-run";
import { compiled, interpreted, run } from "./schedules";

const fixture = join(import.meta.dir, "freeze-fixture.cjs");
const done = { stdout: "done\n", stderr: "", exitCode: 0 };

async function runCase(...args: string[]) {
  expect(await run([bunExe(), "--useJSThreads", fixture, ...args])).toEqual(done);
}

// Only the races are concurrent. They spin, and would starve the other tests of a core.
describe("as without threads", () => {
  test.each([
    "the steps that a contextified Proxy sees",
    "a contextified Proxy with an ownKeys trap",
    "a contextified Proxy that refuses a definition",
    "a contextified Proxy that waits for a deletion",
    "an export of a mocked module that waits for a reader",
    "a trap that waits for the first read of a native value",
    "the lookups of a trap in a store that waits for a redefinition",
    "the getter of a native value that changes its object",
    "what Error.prepareStackTrace sees",
  ])("%s", async name => {
    const [without, withThreads] = await Promise.all([
      run([bunExe(), fixture, name]),
      run([bunExe(), "--useJSThreads", fixture, name]),
    ]);
    expect(without).toEqual({ ...done, stdout: expect.stringMatching(/.\ndone\n$/) });
    expect(withThreads).toEqual(without);
  });
});

describe("another thread acts at a given step", () => {
  test.each([
    ["a native value changes while its getter runs", "freeze", "delete"],
    ["a native value changes while its getter runs", "freeze", "accessor"],
    ["a native value changes while its getter runs", "seal", "delete"],
    ["a native value changes while its getter runs", "seal", "accessor"],
    ["a native value changes while its getter runs", "seal", "readOnly"],
    ["a native value changes while its getter runs", "define", "accessor"],
    ["a native value changes while its getter runs", "define", "readOnly"],
    ["a native value changes while its getter runs", "store", "delete"],
    ["a native value changes while its getter runs", "store", "accessor"],
    ["a native value changes while its getter runs", "store", "readOnly"],
    ["a native value changes while its getter runs", "receiver", "delete"],
    ["a native value changes while its getter runs", "receiver", "accessor"],
    ["a native value changes while its getter runs", "super", "delete"],
    ["a native value changes while a store reads it", "direct", "delete"],
    ["a native value changes while a store reads it", "direct", "accessor"],
    ["a native value changes while a store reads it", "direct", "readOnly"],
    ["a native value changes while a store reads it", "proxy", "delete"],
    ["a setter appears while a store through a Proxy reads a native value", "store", "define"],
    ["a setter appears while a store through a Proxy reads a native value", "store", "delete"],
    ["a setter appears while a store through a Proxy reads a native value", "assign", "define"],
    ["a setter appears while a store through a Proxy reads a native value", "assign", "delete"],
    ["a later property changes while the getter of a native value runs", "seal", "delete"],
    ["a context leaves out no key of an overlay", "freeze", "delete"],
    ["a context leaves out no key of an overlay", "seal", "delete"],
    ["a mocked module leaves out no key of an overlay", "freeze", "delete"],
    ["a mocked module leaves out no key of an overlay", "seal", "delete"],
    ["a context leaves out no key whose deletion is being refused", "freeze", "delete"],
  ])("%s: %s, %s", runCase);
});

describe("a compiled object changes in a trap", () => {
  const command = compiled("freeze-compiled-changes-fixture.js");

  test("every way to delete or redefine a property is noticed, and no read", async () => {
    expect(await run(command())).toEqual(done);
  });
});

describe.concurrent("another thread's change stays in a race", () => {
  test.each([
    ["a property of a contextified object changes", "freeze", "accessor"],
    ["an export of a mocked module changes", "freeze", "accessor"],
  ])("%s: %s, %s", runCase, 120_000);

  test("an export of a mocked module becomes an accessor under bun test --aot", async () => {
    using dir = tempDir("threads-freeze", {
      "dependency.js": `export const a = 1;`,
      "freeze.test.js": `
        import { expect, test, vi } from "bun:test";
        import * as namespace from "./dependency.js";
        vi.mock("./dependency.js", () => new Proxy(globalThis.mocked = { a: 1 }, { get defineProperty() { globalThis.meanwhile?.(); } }));
        test("it stays", () => {
          globalThis.meanwhile = () => new Thread(() => Reflect.defineProperty(globalThis.mocked, "a", { get: () => "new" })).join();
          Object.freeze(namespace);
          expect(globalThis.mocked.a).toBe("new");
        });`,
    });
    const cmd = [bunExe(), "test", "--useJSThreads", "--aot", "--isolate", "./freeze.test.js"];
    await using proc = Bun.spawn({ cmd, cwd: String(dir), env: bunEnv, stdout: "ignore", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
    expect({ stderr, exitCode }).toEqual(endOfCompiledTestRun(1));
  }, 120_000);

  // Only `bun -e` has these globals. The getter of each loads a module.
  test.each(["freeze", "seal"])(
    "a lazy global is assigned while its getter runs: %s",
    async action => {
      const script = `
      const keys = Reflect.ownKeys(globalThis), state = { hasStarted: false };
      const lazy = keys.filter(key => ["child_process", "dgram", "http", "readline", "zlib"].includes(key));
      const before = key => Object.getOwnPropertyDescriptor(globalThis, keys[keys.indexOf(key) - 1]);
      for (const key of lazy) globalThis[keys[keys.indexOf(key) - 1]] = "loads nothing";
      const thread = new Thread(() => {
        Atomics.store(state, "hasStarted", true);
        return lazy.filter(key => {
          while (before(key).configurable);
          return Reflect.set(globalThis, key, "new");
        });
      });
      while (!Atomics.load(state, "hasStarted"));
      Object.${action}(globalThis);
      const accepted = thread.join();
      console.log(accepted.length ? accepted.filter(key => globalThis[key] !== "new") : "the threads never met");`;
      let result,
        runs = 0;
      do result = await run([bunExe(), "--useJSThreads", "-e", script]);
      while (result.stdout.includes("never met") && ++runs < 10);
      expect(result).toEqual({ ...done, stdout: "[]\n" });
    },
    120_000,
  );
});

test.each(["a property is defined while its native setter is reached through a Proxy"])("%s", runCase);

describe("a compiled object behind a Proxy", () => {
  const command = compiled("freeze-compiled-fixture.js");

  for (const kind of ["a field of an instance", "a field of a literal", "an element of a prototype"]) {
    for (const handler of ["an object", "a Proxy", "a Proxy with a trap"]) {
      test.concurrent.each(["accessor", "delete"])(
        `${kind}, ${handler} as the handler: %s`,
        async change => {
          expect(await run([...command(), kind, handler, "freeze", change])).toEqual(done);
          // seal() leaves an accessor alone, and does not stop the other threads for an element.
          if (change === "delete" && (kind.includes("field") || handler.includes("trap")))
            expect(await run([...command(), kind, handler, "seal", change])).toEqual(done);
        },
        120_000,
      );
    }
  }
});

describe("a store to a field of a compiled object", () => {
  const command = compiled("store-compiled-fixture.ts");

  for (const [way, changes] of Object.entries({
    "a Proxy": ["delete", "readOnly", "accessor", "setter", "uncover", "trap"],
    "a Proxy of a closed object": ["setter"],
    "a receiver": ["delete", "readOnly", "accessor"],
    "a Proxy of a prototype": ["delete", "readOnly", "accessor", "setter", "uncover"],
    "a receiver that is a prototype": ["delete", "readOnly", "accessor"],
    "a receiver that is a typed array": ["readOnly", "accessor"],
    "two Proxies": ["setter"],
    "the target": ["readOnly"],
    "the target of a Proxy": ["readOnly", "setter"],
  })) {
    test.concurrent.each(changes)(
      `through ${way}: %s`,
      async change => {
        expect(await run([...command(), way, change])).toEqual(done);
      },
      120_000,
    );
  }
});

describe("a store to a compiled class as the receiver", () => {
  const names = Array.from({ length: 200 }, (_, i) => "C" + i);
  const command = compiled({
    source: [
      ...names.map(name => `class ${name} { static flag = false; static isOn() { return ${name}.flag; } }`),
      `const classes = [${names}];`,
      readFileSync(join(import.meta.dir, "store-static-fixture.js"), "utf8"),
    ].join("\n"),
  });

  test.concurrent.each([
    ["flag", "delete"],
    ["flag", "readOnly"],
    ["flag", "accessor"],
    ["isOn", "delete"],
    ["added", "accessor"],
    ["0", "readOnly"],
  ])(
    "%s: %s",
    async (key, change) => {
      expect(await run([...command(), key, change])).toEqual(done);
    },
    120_000,
  );
});

describe("a store that passes a compiled prototype while another thread assigns through super", () => {
  const command = compiled("store-super-fixture.js");

  for (const kind of ["an object", "a function"]) {
    test.each([
      ["a Proxy", "setter"],
      ["the target", "mtime"],
    ])(
      `${kind}, through %s: %s`,
      async (way, key) => {
        expect(await run([...command(), kind, way, key])).toEqual(done);
      },
      120_000,
    );
  }
});

describe("a trap that lies to a store has the same effect compiled", () => {
  const commands = [interpreted("store-lying-trap-fixture.ts"), compiled("store-lying-trap-fixture.ts")];

  test.each(["a read-only field", "an accessor", "a static accessor", "a missing static", "a hidden static"])(
    "%s",
    async kind => {
      const [expected, actual] = await Promise.all(commands.map(command => run([...command(), kind])));
      expect(expected).toEqual({ ...done, stdout: expect.stringMatching(/^true {"value":1.5,/) });
      expect(actual).toEqual(expected);
    },
  );
});
