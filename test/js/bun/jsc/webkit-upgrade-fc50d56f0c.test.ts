import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import path from "node:path";

// Coverage for the WebKit fc50d56f0c sync. Seven cases pin a difference between the old and the new JavaScriptCore: the
// order in which a typed array asks an array-like for its iterator and its length, an escaped `await` as the name of
// an import, a tagged template behind a string at the start of a function, a class whose last field is named `static`
// or `async`, a WebAssembly branch that drops more values than the interpreter can count, the compiles that bun:jsc
// no longer counts as retries, and a debugger that pauses at a throw which rejects a promise that no handler follows.
// The last case pins what had to stay the same where the sync meets Bun's fork: the engine now generates the body of
// a generator with the function that makes the generator, and `bun build --bytecode` still optimizes that body.
// Upstream's own tests of what the sync changed in the engine alone are fixtures of test/js/bun/jsc-stress.

async function run(cmd: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...cmd],
    env: { ...bunEnv, ...options.env },
    cwd: options.cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

// The body is the text of a function. new Function() hands it to the engine's parser as it is.
async function evaluate(body: string) {
  const source = `console.log(JSON.stringify(new Function("require", ${JSON.stringify(body)})(require)));`;
  const { stdout, stderr, exitCode } = await run(["-e", source]);
  return { result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode };
}

describe.concurrent("WebKit fc50d56f0c upgrade", () => {
  // TypedArray(object) is GetMethod(object, @@iterator), then LengthOfArrayLike(object). The engine read `length`
  // first, and without running a getter or a trap, so an array-like behind a Proxy gave an empty array (6c163e9385).
  test("a typed array made of an array-like asks for its iterator, then for its length", async () => {
    const body = `
      const asked = [];
      const watched = new Proxy({ 0: 7, 1: 8, 2: 9, length: 3 }, {
        get(target, key, receiver) {
          if (key === Symbol.iterator || key === "length")
            asked.push(String(key));
          return Reflect.get(target, key, receiver);
        },
      });
      const fromWatched = Array.from(new Int16Array(watched));

      // The length that counts is the one that is there after the iterator was asked for.
      const grows = { length: 0 };
      Object.setPrototypeOf(grows, new Proxy({}, {
        get(target, key, receiver) {
          if (key === Symbol.iterator)
            grows.length = 3;
          return Reflect.get(target, key, receiver);
        },
      }));
      return { asked, fromWatched, lengthOfGrown: new Int16Array(grows).length };
    `;
    expect(await evaluate(body)).toEqual({
      result: { asked: ["Symbol(Symbol.iterator)", "length"], fromWatched: [7, 8, 9], lengthOfGrown: 3 },
      stderr: "",
      exitCode: 0,
    });
  });

  // `await` is no name of a binding in a module, however it is written (c448dc7b7e). Bun's own parser reads the
  // modules that Bun loads, so the engine's parser is asked through node:vm.
  test("an escaped await names no import", async () => {
    const body = `
      const vm = require("node:vm");
      const results = {};
      for (const source of [
        'import aw\\\\u0061it from "foo";',
        'import * as \\\\u{61}wait from "foo";',
        'import { x as aw\\\\u0061it } from "foo";',
        'import awaited from "foo";',
      ]) {
        try {
          new vm.SourceTextModule(source);
          results[source] = "parsed";
        } catch (error) {
          results[source] = error.name + ": " + error.message;
        }
      }
      return results;
    `;
    const refused = "SyntaxError: Cannot use 'await' as an imported binding name.";
    expect(await evaluate(body)).toEqual({
      result: {
        'import aw\\u0061it from "foo";': refused,
        'import * as \\u{61}wait from "foo";': refused,
        'import { x as aw\\u0061it } from "foo";': refused,
        'import awaited from "foo";': "parsed",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // A directive is a statement that is a string and nothing else. A string with a template behind it is a call, so it
  // makes no code strict, and no string behind it is a directive (ab822b0b6b).
  test('a tagged template whose tag is "use strict" is no directive', async () => {
    const body = `
      const results = {};
      const parse = (name, ...text) => {
        try {
          new Function(...text);
          results[name] = "parsed";
        } catch (error) {
          results[name] = error.name;
        }
      };
      // Strict code may not have a parameter with a default, nor a with statement.
      parse("template behind a default", "a = 1", '"use strict"\`x\`;');
      parse("template in front of with", '"use strict"\`x\`; with ({}) {}');
      parse("directive behind the template", '"use strict"\`x\`; "use strict"; with ({}) {}');
      parse("directive behind a default", "a = 1", '"use strict"; 1');
      parse("directive in front of with", '"use strict"; with ({}) {}');
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        "template behind a default": "parsed",
        "template in front of with": "parsed",
        "directive behind the template": "parsed",
        "directive behind a default": "SyntaxError",
        "directive in front of with": "SyntaxError",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // `static` and `async` are names of fields where no member follows them. The engine asked for a `;`, a `=` or a
  // `(` behind them, and refused the `}` that ends the class (d60b12ea59).
  test("the last field of a class can be named static or async", async () => {
    const body = `
      const results = {};
      for (const source of [
        "Object.keys(new (class { static }))",
        "Object.keys(new (class { async }))",
        "Object.keys(class { static async })",
        "Object.keys(new (class { static; async }))",
        "Object.keys(new (class { async; static }))",
        "Object.keys(new (class { static = 1; async }))",
      ]) {
        try {
          results[source] = new Function("return " + source)();
        } catch (error) {
          results[source] = error.name;
        }
      }
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        "Object.keys(new (class { static }))": ["static"],
        "Object.keys(new (class { async }))": ["async"],
        "Object.keys(class { static async })": ["async"],
        "Object.keys(new (class { static; async }))": ["static", "async"],
        "Object.keys(new (class { async; static }))": ["async", "static"],
        "Object.keys(new (class { static = 1; async }))": ["static", "async"],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // The WebAssembly interpreter writes down, in 16 bits, how many values a branch takes off the stack. A branch that
  // takes off more stopped the process at an assertion. Now the module does not compile (39d44ee622).
  test("a WebAssembly branch that drops more values than the interpreter can count is a CompileError", async () => {
    const body = `
      const uleb = value => {
        const bytes = [];
        do {
          let byte = value & 0x7f;
          value >>>= 7;
          if (value)
            byte |= 0x80;
          bytes.push(byte);
        } while (value);
        return bytes;
      };
      const section = (id, payload) => [id, ...uleb(payload.length), ...payload];
      // test: () -> i32 is  block (result i32)  (i32.const 0) * dropped  (i32.const 7)  <branch>  unreachable  end
      const moduleWith = (branch, dropped) => {
        const body = [0, 0x02, 0x7f];
        for (let i = 0; i < dropped; ++i)
          body.push(0x41, 0x00);
        body.push(0x41, 0x07, ...branch, 0x00, 0x0b, 0x0b);
        return new Uint8Array([
          0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
          ...section(1, [1, 0x60, 0, 1, 0x7f]),
          ...section(3, [1, 0]),
          ...section(7, [1, 4, 0x74, 0x65, 0x73, 0x74, 0x00, 0]),
          ...section(10, [1, ...uleb(body.length), ...body]),
        ]);
      };
      const results = {};
      const branches = { br: [0x0c, 0x00], br_if: [0x41, 0x01, 0x0d, 0x00], br_table: [0x41, 0x00, 0x0e, 0x01, 0x00, 0x00] };
      for (const [name, branch] of Object.entries(branches)) {
        // 65535 is the most that 16 bits count.
        const counted = new WebAssembly.Instance(new WebAssembly.Module(moduleWith(branch, 65535))).exports.test();
        let tooMany;
        try {
          new WebAssembly.Module(moduleWith(branch, 65536));
          tooMany = "compiled";
        } catch (error) {
          tooMany = error.name + (error.message.includes("65536 max: 65535") ? " that names both counts" : ": " + error.message);
        }
        results[name] = { counted, tooMany };
      }
      return results;
    `;
    const expected = { counted: 7, tooMany: "CompileError that names both counts" };
    expect(await evaluate(body)).toEqual({
      result: { br: expected, br_if: expected, br_table: expected },
      stderr: "",
      exitCode: 0,
    });
  });

  // Each time the engine throws optimized code away, it waits twice as long before it optimizes that function again.
  // It no longer does where the next compile is not expected to fail the same way: something that the code relied on
  // changed, or a large function reached code that had not run before the compile (16e22b7ec4, e37ffd25fa).
  // reoptimizationRetryCount() is the count behind the wait. numberOfDFGCompiles() has every compile, so it can now be
  // more than one above that count.
  test("numberOfDFGCompiles() counts a compile that reoptimizationRetryCount() leaves out", async () => {
    const afterRedefinedGetter = `
      const { numberOfDFGCompiles, reoptimizationRetryCount, noInline } = require("bun:jsc");
      class Base {}
      Object.defineProperty(Base.prototype, "x", { get() { return 1; }, configurable: true });
      class Derived extends Base {}
      const object = new Derived();
      function read(o) { return o.x; }
      noInline(read);
      const counts = () => [numberOfDFGCompiles(read), reoptimizationRetryCount(read)];
      // Calls until one more compile is in place.
      const optimize = compiles => { for (let i = 0; i < 1e8 && numberOfDFGCompiles(read) <= compiles; i++) read(object); };
      optimize(0);
      const optimized = counts();
      Object.defineProperty(Base.prototype, "x", { get() { return 2; }, configurable: true });
      const redefined = counts();
      optimize(redefined[0]);
      const optimizedAgain = counts();
      return { optimized, redefined, optimizedAgain, value: read(object) };
    `;
    const afterNewCodeInLargeFunction = `
      const { numberOfDFGCompiles, reoptimizationRetryCount, noInline } = require("bun:jsc");
      // 240 statements. The second half of them is behind a flag.
      const statements = prefix =>
        Array.from({ length: 120 }, (_, i) => "acc = (acc + o." + prefix + (i % 8) + " * " + (i + 1) + ") % 1000003;").join(" ");
      const large = new Function("o", "useSecondHalf",
        "var acc = 0; " + statements("a") + " if (useSecondHalf) { " + statements("b") + " } return acc;");
      noInline(large);
      const object = {};
      for (let i = 0; i < 8; i++) {
        object["a" + i] = i + 1;
        object["b" + i] = i + 0.5;
      }
      const counts = () => [numberOfDFGCompiles(large), reoptimizationRetryCount(large)];
      const optimize = (compiles, useSecondHalf) => {
        for (let i = 0; i < 1e7 && numberOfDFGCompiles(large) <= compiles; i++) large(object, useSecondHalf);
      };
      optimize(0, false);
      const optimized = counts();
      optimize(optimized[0], true);
      return { optimized, optimizedAgain: counts() };
    `;
    // Each pair is the number of compiles and the number of retries. The engine before counted one retry in each.
    expect(await Promise.all([evaluate(afterRedefinedGetter), evaluate(afterNewCodeInLargeFunction)])).toEqual([
      { result: { optimized: [1, 0], redefined: [1, 0], optimizedAgain: [2, 0], value: 2 }, stderr: "", exitCode: 0 },
      { result: { optimized: [1, 0], optimizedAgain: [2, 0] }, stderr: "", exitCode: 0 },
    ]);
  });

  // The Uncaught Exceptions breakpoint took the job of a promise for a catch block, so it never paused at a throw in a
  // then() handler or behind an await. Now the debugger follows the promise that the throw rejects to the reactions
  // behind it, and pauses if one chain of them has no handler for the rejection (c5dee10999).
  //
  // The rows are upstream's cases by their names, from LayoutTests/inspector/debugger at that commit
  // (break-on-uncaught-exception-throw-in-promise.html and break-on-uncaught-exception-async-await.html), with the
  // functions in which upstream expects a pause. No job of the fork runs those tests. The rows named Bun are not
  // upstream's. Bun keeps the async context of a reaction where upstream keeps the promise that the reaction settles,
  // so every row runs without and with an AsyncLocalStorage store.
  const uncaughtCases: [name: string, start: string, pausesIn: string[]][] = [
    // The Promise constructor catches what its executor throws before that becomes a rejection: no pause. Upstream's
    // test names this as a gap.
    ["Promise.ExceptionInPromiseConstructor", "testThrowingInPromise()", []],
    ["Promise.ExceptionInPromiseThenWithoutCatch", "testThrowingInPromiseThen()", ["doThrow"]],
    ["Promise.ExceptionInPromiseThenWithCatch", "testThrowingInPromiseThenWithCatch()", []],
    [
      "Promise.ExceptionInPromiseThenWithRejectHandler",
      "Promise.resolve().then(doThrow).then(undefined, () => {})",
      [],
    ],
    ["Promise.ExceptionInPromiseThenWithOwnRejectHandler", "Promise.resolve().then(doThrow, () => {})", ["doThrow"]],
    ["Promise.ExceptionInPromiseThenWithTryCatch", "Promise.resolve().then(testCatch)", []],
    ["Promise.ExceptionInPromiseCatch", "testThrowingInPromiseWithCatch()", []],
    ["Promise.ExceptionInPromiseThenAndRethrownInCatch", "testThrowingInPromiseWithRethrowInCatch()", ["promiseCatch"]],
    ["Promise.ChainWithoutCatch", "Promise.resolve().then(doThrow).then(() => {}).then(() => {})", ["doThrow"]],
    ["Promise.ChainWithCatch", "Promise.resolve().then(doThrow).then(() => {}).then(() => {}).catch(() => {})", []],
    ["Promise.EmptyThenWithoutCatch", "Promise.resolve().then(doThrow).then().then()", ["doThrow"]],
    [
      "Promise.BranchesWithUnhandledPath",
      "let promise = Promise.resolve().then(doThrow); promise.catch(() => {}); promise.then(() => {})",
      ["doThrow"],
    ],
    [
      "Promise.BranchesWithCatch",
      "let promise = Promise.resolve().then(doThrow); promise.then(() => {}).catch(() => {}); promise.then(() => {}, () => {})",
      [],
    ],
    ["Promise.FinallyWithoutCatch", "Promise.resolve().then(doThrow).finally(() => {})", ["doThrow"]],
    ["Promise.FinallyWithCatch", "Promise.resolve().then(doThrow).finally(() => {}).catch(() => {})", []],
    ["Promise.FinallyCallbackWithoutCatch", "Promise.resolve().finally(doThrow)", ["doThrow"]],
    ["Promise.FinallyCallbackWithCatch", "Promise.resolve().finally(doThrow).catch(() => {})", []],
    [
      "Promise.FinallyAwaitWithoutCatch",
      "Promise.resolve().finally(() => Promise.resolve().then(doThrow))",
      ["doThrow"],
    ],
    [
      "Promise.FinallyAwaitWithCatch",
      "Promise.resolve().finally(() => Promise.resolve().then(doThrow)).catch(() => {})",
      [],
    ],
    // A pause at a rejection that the program handles: the job that makes the outer promise follow the inner one has
    // not run at the throw. Upstream records it as it is.
    [
      "Promise.PendingThenableJob",
      "Promise.resolve().then(() => Promise.resolve().then(doThrow)).catch(() => {})",
      ["doThrow"],
    ],
    ["Promise.AllWithoutCatch", "Promise.all([Promise.resolve().then(doThrow), Promise.resolve()])", ["doThrow"]],
    ["Promise.AllWithCatch", "Promise.all([Promise.resolve().then(doThrow), Promise.resolve()]).catch(() => {})", []],
    ["Promise.AllSettled", "Promise.allSettled([Promise.resolve().then(doThrow)])", []],
    ["Promise.Any", "Promise.any([Promise.resolve().then(doThrow), Promise.resolve()])", []],
    ["Promise.AsyncAllWithoutCatch", "Promise.all([(async function () { await 0; doThrow(); })()])", ["doThrow"]],
    ["Promise.AsyncAllWithCatch", "Promise.all([(async function () { await 0; doThrow(); })()]).catch(() => {})", []],
    ["Promise.RaceWithoutCatch", "Promise.race([Promise.resolve().then(doThrow), new Promise(() => {})])", ["doThrow"]],
    [
      "Promise.RaceWithCatch",
      "Promise.race([Promise.resolve().then(doThrow), new Promise(() => {})]).catch(() => {})",
      [],
    ],
    [
      "Promise.RaceBranchWithoutCatch",
      "let promise = Promise.resolve().then(doThrow); promise.catch(() => {}); Promise.race([promise, new Promise(() => {})])",
      ["doThrow"],
    ],
    [
      "Promise.RaceBranchWithCatch",
      "let promise = Promise.resolve().then(doThrow); promise.catch(() => {}); Promise.race([promise, new Promise(() => {})]).catch(() => {})",
      [],
    ],
    [
      "Promise.RaceAlreadyFulfilled",
      "Promise.race([Promise.resolve(), Promise.resolve().then(() => {}).then(doThrow)])",
      [],
    ],
    [
      "Promise.RaceAlreadyRejected",
      "Promise.race([Promise.reject('first'), Promise.resolve().then(() => {}).then(doThrow)]).catch(() => {})",
      [],
    ],
    [
      "Promise.AsyncRaceWithoutCatch",
      "Promise.race([(async function () { await 0; doThrow(); })(), new Promise(() => {})])",
      ["doThrow"],
    ],
    [
      "Promise.AsyncRaceWithCatch",
      "Promise.race([(async function () { await 0; doThrow(); })(), new Promise(() => {})]).catch(() => {})",
      [],
    ],
    ["Promise.AnyWithoutCatch", "Promise.any([Promise.resolve().then(doThrow)])", ["doThrow"]],
    [
      "Promise.AnyLastRejectionWithoutCatch",
      "Promise.any([Promise.reject('first'), Promise.resolve().then(() => {}).then(doThrow)])",
      ["doThrow"],
    ],
    [
      "Promise.AnyLastRejectionWithCatch",
      "Promise.any([Promise.reject('first'), Promise.resolve().then(() => {}).then(doThrow)]).catch(() => {})",
      [],
    ],
    ["Async.NoCatch", "testAsyncThrow()", ["doThrow"]],
    ["Async.Catch", "testAsyncThrow().catch(() => {})", []],
    ["Async.ChainWithoutCatch", "testAsyncThrow().then(() => {})", ["doThrow"]],
    ["Async.ChainWithCatch", "testAsyncThrow().then(() => {}).catch(() => {})", []],
    ["Async.LocalCatch", "testAsyncLocalCatch()", []],
    // One rejection, and one pause for each async function that it goes through without a catch.
    ["Await.NoCatch", "testAwaitThrow()", ["doThrow", "testAwaitThrow"]],
    ["Await.Catch", "testAwaitCatch()", []],
    ["Await.PromiseWithoutCatch", "testAwaitPromiseThrow()", ["doThrow", "testAwaitPromiseThrow"]],
    ["Await.PromiseWithCatch", "testAwaitPromiseCatch()", []],
    ["Await.NestedCatch", "testNestedAwaitCatch()", []],
    // An async function that throws before its first await pauses, before a catch can be attached to its promise.
    ["Existing.BeforeAwaitWithCatch", "testBeforeAwaitThrow().catch(() => {})", ["doThrow"]],
    // With a store the reaction of finally() keeps the store where upstream keeps the promise that finally() returns.
    ["Bun.AsyncFinallyWithoutCatch", "testAsyncThrow().finally(() => {})", ["doThrow"]],
    ["Bun.AsyncFinallyWithCatch", "testAsyncThrow().finally(() => {}).catch(() => {})", []],
    // The debugger asks at the throw. A handler that the program attaches in a later task comes too late for it.
    [
      "Bun.CatchInALaterTask",
      "let promise = Promise.resolve().then(doThrow); setImmediate(() => promise.catch(() => {}))",
      ["doThrow"],
    ],
    // Two reactions on one promise, one of them with the store in that place.
    [
      "Bun.BranchesWithCatchAndFinally",
      "let promise = Promise.resolve().then(doThrow); promise.catch(() => {}); promise.finally(() => {})",
      ["doThrow"],
    ],
    [
      "Bun.BranchesWithCatchAndFinallyWithCatch",
      "let promise = Promise.resolve().then(doThrow); promise.catch(() => {}); promise.finally(() => {}).catch(() => {})",
      [],
    ],
  ];

  test.each([
    ["without a store", "run => run()"],
    ["in an AsyncLocalStorage store", "run => new AsyncLocalStorage().run({}, run)"],
  ])("the debugger pauses at a throw that rejects a promise which no handler follows, %s", async (_, inStore) => {
    using dir = tempDir("webkit-upgrade-uncaught-in-promise", {
      "entry.mjs": `
        import { AsyncLocalStorage } from "node:async_hooks";
        // The process goes on behind a rejection that nothing handles.
        process.on("unhandledRejection", () => {});
        const turn = () => new Promise(resolve => setImmediate(resolve));

        // The exception names the row that threw it.
        let row;
        function doThrow() {
          throw new Error(row);
        }
        function testCatch() {
          try {
            doThrow();
          } catch {}
        }
        function testThrowingInPromise() {
          new Promise(function promise(resolve, reject) {
            doThrow();
          });
        }
        function testThrowingInPromiseWithCatch() {
          new Promise(function promise(resolve, reject) {
            doThrow();
          }).catch(function promiseCatch(e) {});
        }
        function testThrowingInPromiseThen() {
          new Promise(function promise(resolve, reject) {
            resolve();
          }).then(function promiseThen(x) {
            doThrow();
          });
        }
        function testThrowingInPromiseThenWithCatch() {
          new Promise(function promise(resolve, reject) {
            resolve();
          })
            .then(function promiseThen(x) {
              doThrow();
            })
            .catch(function promiseCatch(e) {});
        }
        function testThrowingInPromiseWithRethrowInCatch() {
          new Promise(function promise(resolve, reject) {
            doThrow();
          }).catch(function promiseCatch(e) {
            throw e;
          });
        }
        async function testAsyncThrow(shouldThrow = true) {
          await 0;
          if (shouldThrow) doThrow();
        }
        async function testAsyncLocalCatch() {
          await 0;
          try {
            doThrow();
          } catch {}
        }
        async function testAwaitThrow(shouldThrow = true) {
          await testAsyncThrow(shouldThrow);
        }
        async function testAwaitCatch(shouldThrow = true) {
          try {
            await testAsyncThrow(shouldThrow);
          } catch {}
        }
        async function testAwaitPromiseThrow() {
          await Promise.resolve().then(doThrow);
        }
        async function testAwaitPromiseCatch() {
          try {
            await Promise.resolve().then(doThrow);
          } catch {}
        }
        async function testNestedAwaitCatch() {
          try {
            await testAwaitThrow();
          } catch {}
        }
        async function testBeforeAwaitThrow() {
          doThrow();
          await 0;
        }

        const rows = [
          ${uncaughtCases.map(([name, start]) => `[${JSON.stringify(name)}, () => { ${start}; }]`).join(",\n          ")}
        ];
        const inStore = ${inStore};
        await inStore(async () => {
          // Upstream's rows of awaiting functions run behind this: the functions have compiled code by then.
          for (let iteration = 0; iteration < 2000; iteration++) {
            await testAwaitThrow(false);
            await testAwaitCatch(false);
          }
          for (const [name, start] of rows) {
            row = name;
            // No job of a promise is the frame that the row starts in.
            setImmediate(start);
            await turn();
            await turn();
          }
        });
        console.log("done");
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "--inspect-wait=ws://127.0.0.1:0/uncaught-in-promise", "entry.mjs"],
      // A pause of the debugger at a throw leaves the check of an exception scope open (Debugger::pauseIfNeeded(), under
      // VM::throwException()), in the engine before this sync too. The lane that validates those checks would stop the
      // process at its first pause.
      env: { ...bunEnv, BUN_JSC_validateExceptionChecks: undefined },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });

    // The inspector prints the URL of its WebSocket on a line of its own, inside a banner.
    let stderr = "";
    const { promise: url, resolve: foundUrl, reject: noUrl } = Promise.withResolvers<string>();
    const stderrDone = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stderr) {
        stderr += decoder.decode(chunk, { stream: true });
        const line = stderr
          .split("\n")
          .slice(0, -1)
          .find(line => line.trim().startsWith("ws://"));
        if (line) foundUrl(line.trim());
      }
      noUrl(new Error(`no inspector URL in stderr:\n${stderr}`));
    })().catch(noUrl);

    const ws = new WebSocket(await url);
    // A session that ends early says how the process ended and what it printed.
    const { promise: failed, reject: fail } = Promise.withResolvers<never>();
    failed.catch(() => {});
    let finished = false;
    async function failWith(what: string) {
      if (finished) return;
      finished = true;
      // A process that waits for the debugger, or stands at a pause, does not end without it.
      const ended = proc.exitCode !== null || proc.signalCode !== null;
      proc.kill();
      await Promise.allSettled([stderrDone, proc.exited]);
      const how = ended ? (proc.signalCode ?? proc.exitCode) : "it still ran";
      fail(new Error(`${what} (inspected process: ${how})\n${stderr}`));
    }
    ws.addEventListener("error", () => failWith("WebSocket error"));
    ws.addEventListener("close", () => failWith("WebSocket closed"));
    proc.exited.then(() => failWith("the inspected process ended"));

    const pausedIn: Record<string, string[]> = {};
    const replies = new Map<number, () => void>();
    let nextId = 1;
    function send(method: string, params: Record<string, unknown> = {}) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return Promise.race([new Promise<void>(resolve => replies.set(id, resolve)), failed]);
    }
    ws.addEventListener("message", ({ data }) => {
      const message = JSON.parse(String(data));
      if (typeof message.id === "number") {
        replies.get(message.id)?.();
      } else if (message.method === "Debugger.paused") {
        const { reason, data: thrown, callFrames } = message.params;
        const row =
          reason === "exception" ? String(thrown?.description).replace(/^Error: /, "") : `paused for ${reason}`;
        (pausedIn[row] ??= []).push(callFrames[0].functionName);
        send("Debugger.resume").catch(() => {});
      }
    });
    await Promise.race([new Promise(resolve => ws.addEventListener("open", resolve, { once: true })), failed]);
    await send("Inspector.enable");
    await send("Debugger.enable");
    await send("Debugger.setBreakpointsActive", { active: true });
    await send("Debugger.setPauseOnExceptions", { state: "uncaught" });
    // The program starts here.
    send("Inspector.initialized").catch(() => {});

    let stdout = "";
    const ran = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of proc.stdout) {
        stdout += decoder.decode(chunk, { stream: true });
        if (stdout.includes("done\n")) break;
      }
    })();
    await Promise.race([ran, failed]);
    // The inspector keeps the process alive while its socket is open.
    finished = true;
    ws.close();
    const exitCode = await proc.exited;
    await stderrDone;

    const banner = "--------------------- Bun Inspector ---------------------\n";
    expect({
      pausedIn,
      stdout,
      stderr: stderr.slice(stderr.lastIndexOf(banner) + banner.length),
      exit: proc.signalCode ?? exitCode,
    }).toEqual({
      pausedIn: Object.fromEntries(
        uncaughtCases.filter(([, , pausesIn]) => pausesIn.length).map(([name, , pausesIn]) => [name, pausesIn]),
      ),
      stdout: "done\n",
      // The address for a client of Node's protocol follows the banner.
      stderr: expect.stringMatching(/^Debugger listening on ws:\S+\nFor help, see: \S+\n$/),
      exit: 0,
    });
  });

  // A generator holds the locals of its suspended body in slots behind its fields. The function that makes the
  // generator counts the slots, so the engine now generates the body while it generates that function (404b744c37).
  // `bun build --bytecode` generates code with the bytecode optimizer on, and the fork hands that from the function to
  // the body. The optimizer's report has a line for each block of code that it went over, and the bodies are the
  // blocks in which it resolves a scope. The cache of bytecode has the optimized bodies, and the program runs from it.
  test("bun build --bytecode optimizes the bodies of generators and async functions, and runs them from the cache", async () => {
    const wide = Array.from({ length: 40 }, (_, i) => `v${i}`);
    using dir = tempDir("webkit-upgrade-bytecode-generators", {
      "entry.js": `
        function* steps(a, b) {
          let x = a * 2;
          let d = b + 0.5;
          const o = { a, b };
          const first = yield x;
          let sum = x + first;
          const second = yield d + sum;
          return [x, d, o.a + o.b, sum + second];
        }
        // No local lives across its one suspension.
        function* bare() { yield 1; }
        // ${wide.length} locals live across one suspension, and none across the next.
        function* wide(seed) {
          ${wide.map((name, i) => `let ${name} = seed + ${i};`).join(" ")}
          yield ${wide[0]};
          const sum = ${wide.join(" + ")};
          yield sum;
          return "done";
        }
        async function total(list) {
          let sum = 0, half = 0.25;
          for (const item of list) {
            sum += await item;
            half *= 2;
          }
          return [sum, half];
        }
        async function* evens(limit) {
          let made = 0;
          for (let i = 0; i < limit; i++) {
            const value = await Promise.resolve(i * 2);
            made++;
            yield [value, made];
          }
        }
        class Late { async *[Symbol.asyncIterator]() { const held = "late"; yield await held; yield held.length; } }
        (async () => {
          const s = steps(3, 4);
          const w = wide(100);
          const results = {
            steps: [s.next(), s.next(10), s.next(100), s.next()],
            bare: [...bare()],
            wide: [w.next().value, w.next().value, w.next().value],
            // Two calls of one function are suspended at once.
            total: await Promise.all([total([1, Promise.resolve(2), 3]), total([10, 20])]),
            evens: [],
            late: [],
          };
          for await (const pair of evens(3)) results.evens.push(pair);
          for await (const value of new Late()) results.late.push(value);
          console.log(JSON.stringify(results));
        })();
      `,
    });
    const sumOfWide = wide.reduce((sum, _, i) => sum + 100 + i, 0);
    const expected =
      JSON.stringify({
        steps: [
          { value: 6, done: false },
          { value: 20.5, done: false },
          { value: [6, 4.5, 7, 116], done: true },
          { done: true },
        ],
        bare: [1],
        wide: [100, sumOfWide, "done"],
        total: [
          [6, 2],
          [30, 1],
        ],
        evens: [
          [0, 1],
          [2, 2],
          [4, 3],
        ],
        late: ["late", 4],
      }) + "\n";
    const cwd = String(dir);
    expect(await run(["entry.js"], { cwd })).toEqual({ stdout: expected, stderr: "", exitCode: 0 });

    const built = await run(["build", "--bytecode", "--target=bun", "--outdir", "out", "entry.js"], {
      cwd,
      env: { BUN_JSC_reportBytecodeOptimizer: "1" },
    });
    // One line for each block: the program, the function that holds a CommonJS module, the constructor of the class,
    // the seven functions that make a generator, and their seven bodies. A line that is not a report stays as it is.
    const scopesResolved = built.stderr
      .trim()
      .split(/\r?\n/)
      .map(line => /^BytecodeOptimizer: .* static scope resolutions (\d+), static loads \d+$/.exec(line)?.[1] ?? line)
      .sort((a, b) => Number(a) - Number(b));
    expect({ scopesResolved, exitCode: built.exitCode }).toEqual({
      // The bodies of `total`, `evens`, `steps`, the async arrow function and `wide`.
      scopesResolved: [...Array.from({ length: 12 }, () => "0"), "1", "2", "4", "7", "40"],
      exitCode: 0,
    });
    expect(await Bun.file(path.join(cwd, "out", "entry.js.jsc")).exists()).toBe(true);

    const cached = await run([path.join("out", "entry.js")], { cwd, env: { BUN_JSC_verboseDiskCache: "1" } });
    expect(cached.stderr).toStartWith("[Disk Cache] Cache hit for sourceCode");
    expect({ stdout: cached.stdout, exitCode: cached.exitCode }).toEqual({ stdout: expected, exitCode: 0 });
  });
});
