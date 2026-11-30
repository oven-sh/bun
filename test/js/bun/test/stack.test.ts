import { $ } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, normalizeBunSnapshot, tempDir } from "harness";
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";

test("name property is used for function calls in Error.stack", () => {
  function WRONG() {
    return new Error().stack;
  }
  expect(WRONG()).not.toContain("at RIGHT");
  expect(WRONG()).toContain("at WRONG");
  Object.defineProperty(WRONG, "name", { value: "RIGHT" });
  expect(WRONG()).not.toContain("at WRONG");
  expect(WRONG()).toContain("at RIGHT");
});

test("name property is used for function calls in Bun.inspect", () => {
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  function WRONG() {
    try {
      throw new Error();
    } catch (e) {
      return Bun.inspect(e);
    }
  }
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  expect(WRONG()).not.toContain("at RIGHT");
  expect(WRONG()).toContain("at WRONG");
  Object.defineProperty(WRONG, "name", { value: "RIGHT" });
  expect(WRONG()).not.toContain("at WRONG");
  expect(WRONG()).toContain("at RIGHT");
});

test.todo("name property is used for function calls in Bun.inspect with bound object", () => {
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  let WRONG = function WRONG() {
    try {
      throw new Error();
    } catch (e) {
      return Bun.inspect(e);
    }
  };
  WRONG = WRONG.bind({});
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  // ** whitespace **
  expect(WRONG()).not.toContain("at RIGHT");
  expect(WRONG()).toContain("at WRONG");
  Object.defineProperty(WRONG, "name", { value: "RIGHT", writable: true, configurable: true });
  console.log(WRONG());
  expect(WRONG()).not.toContain("at WRONG");
  expect(WRONG()).toContain("at RIGHT");
});

test("err.line and err.column are set", async () => {
  expect(await bunRun(join(import.meta.dir, "err-stack-fixture.js"))).toSpawn(
    JSON.stringify(
      {
        line: 3,
        column: 17,
        originalLine: 1,
        originalColumn: 18,
      },
      null,
      2,
    ),
  );
});

test("throwing inside an error suppresses the error and prints the stack", async () => {
  $.throws(false);
  $.env(bunEnv);
  const result = await $`${bunExe()} run ${join(import.meta.dir, "err-custom-fixture.js")}`;

  const { stderr, exitCode } = result;

  expect(stderr.toString().trim().split("\n").slice(0, -1).join("\n").trim()).toMatchInlineSnapshot(`
"error: My custom error message
{
  message: "My custom error message",
  name: [Getter],
  line: 42,
  sourceURL: "http://example.com/test.js",
}
      at http://example.com/test.js:42"
`);
  expect(exitCode).toBe(1);
});

test("uncaught error thrown from a data: URL module longer than a path buffer is annotated for GitHub Actions", async () => {
  // Longer than a path buffer on every platform (98302 bytes on Windows).
  const padding = 100_000;
  const dataUrlModule = 'export default function fromDataUrl() { throw new Error("boom"); }//';
  const base64 = btoa(dataUrlModule + Buffer.alloc(padding, "x").toString());

  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const source = ${JSON.stringify(dataUrlModule)} + Buffer.alloc(${padding}, "x").toString();
       const m = await import("data:text/javascript;base64," + btoa(source));
       m.default();`,
    ],
    env: { ...bunEnv, GITHUB_ACTIONS: "true" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);

  const annotation = stderr.split("\n").find(line => line.startsWith("::error"));
  expect(annotation).toStartWith(`::error file=data%3Atext/javascript;base64%2C${base64},line=1,col=`);
  expect(annotation).toContain(`%0A      at fromDataUrl (data:text/javascript;base64,${base64}:1:`);
  expect(exitCode).toBe(1);
});

test("throwing inside an error suppresses the error and continues printing properties on the object", async () => {
  $.throws(false);
  $.env(bunEnv);
  const result = await $`${bunExe()} run ${join(import.meta.dir, "err-fd-fixture.js")}`;

  const { stderr, exitCode } = result;

  expect(stderr.toString().trim()).toStartWith(`ENOENT: no such file or directory, open 'this-file-path-is-bad'
    path: "this-file-path-is-bad",
 syscall: "open",
   errno: ${process.binding("uv").UV_ENOENT},
    code: "ENOENT"
`);
  expect(exitCode).toBe(1);
});

test("Async functions frame should be included in stack trace", async () => {
  async function foo() {
    return await bar();
  }
  async function bar() {
    return await baz();
  }
  async function baz() {
    await 1;
    return await qux();
  }
  async function qux() {
    return new Error("error from qux");
  }

  const error = await foo();

  console.log(error.stack);

  expect(normalizeBunSnapshot(error.stack!)).toMatchInlineSnapshot(`
    "Error: error from qux
        at qux (file:NN:NN)
        at baz (file:NN:NN)
        at async bar (file:NN:NN)
        at async foo (file:NN:NN)
        at async <anonymous> (file:NN:NN)"
  `);
});

test("Bun.inspect shows async frames whether or not the stack of the error has been read", async () => {
  async function later(depth: number): Promise<number> {
    await Promise.resolve();
    if (depth === 0) throw new Error("two awaits down");
    return (await later(depth - 1)) + 1;
  }

  const shown: string[] = [];
  for (const reads of [false, true]) {
    try {
      await later(2);
    } catch (error) {
      if (reads) expect((error as Error).stack).toContain("at async later");
      shown.push(Bun.inspect(error));
    }
  }

  expect(shown[0].match(/at async later /g)).toHaveLength(2);
  expect(shown[1]).toBe(shown[0]);
});

test("Bun.inspect shows functions without a name whether or not the stack of the error has been read", () => {
  function throwsInside() {
    (() => {
      throw new Error("no name");
    })();
  }

  for (const colors of [false, true]) {
    const shown: string[] = [];
    for (const reads of [false, true]) {
      try {
        throwsInside();
      } catch (error) {
        if (reads) expect((error as Error).stack).toContain("at <anonymous> (");
        shown.push(Bun.inspect(error, { colors }));
      }
    }

    expect(Bun.stripANSI(shown[0])).toMatch(/at <anonymous> \(.*\n +at throwsInside \(.*\n +at <anonymous> \(/);
    expect(shown[1]).toBe(shown[0]);
  }
});

test.concurrent.each([
  ["error.stack", `error.stack`, /at async suspendedCaller \(.*main\.mjs:6:\d+\)/],
  ["Bun.inspect", `Bun.inspect(error)`, /at async suspendedCaller \(.*main\.mjs:6:\d+\)/],
  [
    "Error.prepareStackTrace",
    `(Error.prepareStackTrace = (_, sites) => sites.map(describeSite).join("\\n"), error.stack)`,
    /^suspendedCaller main\.mjs:6 isNative=false isAsync=true$/m,
  ],
])("async frames keep their file and line after their code is dropped: %s", async (_, read, expected) => {
  using dir = tempDir("async-frame-without-code", {
    "main.mjs": `const { promise, resolve } = Promise.withResolvers();
      async function leaf() {
        await promise;
        throw new Error("boom");
      }
      async function suspendedCaller() {
        await leaf();
      }
      const describeSite = site =>
        \`\${site.getFunctionName()} \${site.getFileName().split(/[\\\\/]/).pop()}:\${site.getLineNumber()} isNative=\${site.isNative()} isAsync=\${site.isAsync()}\`;
      suspendedCaller().catch(error => console.log(${read}));
      Bun.shrink();
      await Bun.sleep(1); // Bun.shrink() runs once no JS is on the stack
      resolve();
    `,
  });
  // Line 6 is where the function starts. With its code still there, the frame is at the await on line 7.
  expect(await bunRun(join(String(dir), "main.mjs"))).toEqual({
    stdout: expect.stringMatching(expected),
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

// `promise.then(resolve, reject)` with the resolve and reject functions of another promise: what awaits that
// other promise is the caller (#49767).
describe("async frames behind a promise that settles through the resolve function of another promise", () => {
  // Where the Error comes from: an async function of script, or native code with no JS on the stack.
  const origins: Record<string, () => Promise<unknown>> = {
    "an async function throws": async () => {
      await null;
      throw new Error("boom");
    },
    "a native rejection": () => Bun.file(join(import.meta.dir, "does-not-exist.txt")).text(),
  };

  // As the Query of postgres: a Promise that starts its work in then().
  class Query extends Promise<unknown> {
    static get [Symbol.species]() {
      return Promise;
    }
    #run;
    constructor(run: () => Promise<unknown>) {
      super(() => {});
      this.#run = run;
    }
    then(onFulfilled: any, onRejected: any): any {
      return this.#run().then(onFulfilled, onRejected);
    }
  }

  type Wrap = (start: () => Promise<unknown>) => PromiseLike<unknown>;

  const followed: Record<string, Wrap> = {
    "new Promise: then(resolve, reject)": start =>
      new Promise((resolve, reject) => {
        start().then(resolve, reject);
      }),
    "new Promise: then(resolve).catch(reject)": start =>
      new Promise((resolve, reject) => {
        start().then(resolve).catch(reject);
      }),
    "Promise.withResolvers": start => {
      const { promise, resolve, reject } = Promise.withResolvers();
      start().then(resolve, reject);
      return promise;
    },
    "a thenable": start => ({
      then(resolve: any, reject: any) {
        start().then(resolve, reject);
      },
    }),
    "a Promise subclass with its own then": start => new Query(start),
    "resolve(thenable)": start =>
      new Promise(resolve => {
        resolve({
          then(resolve: any, reject: any) {
            start().then(resolve, reject);
          },
        });
      }),
    "two promises in a row": start =>
      new Promise((resolve, reject) => {
        new Promise((resolve, reject) => {
          start().then(resolve, reject);
        }).then(resolve, reject);
      }),
  };

  // The walk of an Error that script makes does not follow these, as in Node.
  const notFollowed: Record<string, Wrap> = {
    "then(closure, reject)": start =>
      new Promise((resolve, reject) => {
        start().then(value => resolve(value), reject);
      }),
    "catch(reject)": start =>
      new Promise((resolve, reject) => {
        start().catch(reject);
      }),
    "catch(resolve): the resolve function is not the fulfill handler": start =>
      new Promise(resolve => {
        start().catch(resolve);
      }),
    "a second reaction": start =>
      new Promise((resolve, reject) => {
        const promise = start();
        promise.then(
          () => {},
          () => {},
        );
        promise.then(resolve, reject);
      }),
  };

  const asyncFrames = (error: unknown) =>
    Array.from(String((error as Error).stack).matchAll(/^\s+at async (\S+)/gm), match => match[1]);

  // The async frames of the Error that comes out of `wrap`, as a rejection or as a value.
  async function trace(origin: () => Promise<unknown>, wrap: Wrap) {
    async function getUser() {
      return await wrap(origin);
    }
    async function run() {
      return await getUser();
    }
    const error = await run().catch(error => error);
    expect(error).toBeInstanceOf(Error);
    return asyncFrames(error);
  }

  describe.each(Object.keys(origins))("%s", origin => {
    describe.each([false, true])("in an AsyncLocalStorage: %p", inStorage => {
      const run = <T>(fn: () => T) => (inStorage ? new AsyncLocalStorage().run({}, fn) : fn());

      test.each(Object.keys(followed))("%s", async shape => {
        const frames = await run(() => trace(origins[origin], followed[shape]));
        expect(frames.slice(0, 2)).toEqual(["getUser", "run"]);
      });

      if (origin === "an async function throws") {
        test.each(Object.keys(notFollowed))("not followed: %s", async shape => {
          expect(await run(() => trace(origins[origin], notFollowed[shape]))).toEqual([]);
        });
      }
    });

    test("a cycle ends with Error.stackTraceLimit = Infinity", async () => {
      const limit = Error.stackTraceLimit;
      Error.stackTraceLimit = Infinity;
      try {
        const caught = Promise.withResolvers<unknown>();
        // again() awaits a promise that its own promise settles too.
        async function again() {
          await null;
          try {
            await new Promise((resolve, reject) => {
              origins[origin]().then(resolve, reject);
              promise.then(resolve, reject);
            });
          } catch (error) {
            caught.resolve(error);
          }
        }
        const promise = again();
        expect(asyncFrames(await caught.promise)).toEqual(["again"]);
      } finally {
        Error.stackTraceLimit = limit;
      }
    });
  });

  // A native rejection goes to the promise that then() returned. Its awaiter comes before the awaiter of the
  // promise of a resolve function.
  test.each([
    ["that nothing awaits", () => {}],
    ["that has a handler", (promise: Promise<unknown>) => void promise.then(() => {})],
    [
      "that an async function awaits",
      (promise: Promise<unknown>) =>
        void (async function other() {
          await promise;
        })(),
    ],
  ])(
    "a native rejection keeps the awaiter of then(resolve) with the resolve function of a promise %s",
    async (_, use) => {
      const frames = await trace(origins["a native rejection"], start => {
        const { promise, resolve } = Promise.withResolvers();
        use(promise);
        return start().then(resolve);
      });
      expect(frames.slice(0, 2)).toEqual(["getUser", "run"]);
    },
  );
});
