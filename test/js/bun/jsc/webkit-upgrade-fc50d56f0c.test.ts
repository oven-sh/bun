import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import path from "node:path";

// Coverage for the WebKit fc50d56f0c sync. Six cases pin a difference between the old and the new JavaScriptCore: the
// order in which a typed array asks an array-like for its iterator and its length, an escaped `await` as the name of
// an import, a tagged template behind a string at the start of a function, a class whose last field is named `static`
// or `async`, a WebAssembly branch that drops more values than the interpreter can count, and a debugger that pauses
// at a throw which rejects a promise that no handler follows. The last case pins what had to stay the same where the
// sync meets Bun's fork: the engine now keeps the locals of a suspended generator in the generator, and sizes it by a
// body that it generates with the wrapper, which `bun build --bytecode` does with the bytecode optimizer on.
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

  // The Uncaught Exceptions breakpoint took the job of a promise for a catch block, so it never paused at a throw in a
  // then() handler or behind an await. Now the debugger follows the promise that the throw rejects to the reactions
  // behind it, and pauses if one chain of them has no handler for the rejection (c5dee10999). Bun keeps the async
  // context of a reaction where upstream keeps the promise that finally() returns, so each chain is made without and
  // with an AsyncLocalStorage store.
  test("the debugger pauses at a throw that rejects a promise which no handler follows", async () => {
    using dir = tempDir("webkit-upgrade-uncaught-in-promise", {
      "entry.mjs": `
        import { AsyncLocalStorage } from "node:async_hooks";
        // The process goes on behind a rejection that nothing handles.
        process.on("unhandledRejection", () => {});
        const turn = () => new Promise(resolve => setImmediate(resolve));
        async function fails(message) {
          await null;
          throw new Error(message);
        }
        async function chains(where) {
          const thrown = what => Promise.resolve().then(() => { throw new Error(where + ", then: " + what); });
          const failed = what => fails(where + ", async function: " + what);
          for (const make of [thrown, failed]) {
            make("nothing behind it");
            await turn();
            make("a catch behind it").catch(() => {});
            await turn();
            make("finally behind it").finally(() => {});
            await turn();
            make("finally and a catch behind it").finally(() => {}).catch(() => {});
            await turn();
          }
          (async () => { try { await failed("awaited under try"); } catch {} })();
          await turn();
        }
        await chains("no store");
        await new AsyncLocalStorage().run({}, () => chains("a store"));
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

    // The inspector prints the URL of its WebSocket on a line of its own.
    let stderr = "";
    const { promise: url, resolve: foundUrl, reject: noUrl } = Promise.withResolvers<string>();
    (async () => {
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
    const pausedAt: string[] = [];
    const replies = new Map<number, () => void>();
    let nextId = 1;
    function send(method: string, params: Record<string, unknown> = {}) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise<void>(resolve => replies.set(id, resolve));
    }
    ws.addEventListener("message", ({ data }) => {
      const message = JSON.parse(String(data));
      if (typeof message.id === "number") {
        replies.get(message.id)?.();
      } else if (message.method === "Debugger.paused") {
        pausedAt.push(`${message.params.reason}: ${message.params.data?.description}`);
        send("Debugger.resume");
      }
    });
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", () => reject(new Error(`WebSocket error\n${stderr}`)), { once: true });
    });
    await send("Inspector.enable");
    await send("Debugger.enable");
    await send("Debugger.setBreakpointsActive", { active: true });
    await send("Debugger.setPauseOnExceptions", { state: "uncaught" });
    // The program starts here.
    send("Inspector.initialized");

    let stdout = "";
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout) {
      stdout += decoder.decode(chunk, { stream: true });
      if (stdout.includes("done\n")) break;
    }
    // The inspector keeps the process alive while its socket is open.
    ws.close();
    const exitCode = await proc.exited;

    const pauses = (where: string) =>
      ["then", "async function"].flatMap(kind => [
        `exception: Error: ${where}, ${kind}: nothing behind it`,
        `exception: Error: ${where}, ${kind}: finally behind it`,
      ]);
    expect(pausedAt).toEqual([...pauses("no store"), ...pauses("a store")]);
    expect({ stdout, exitCode }).toEqual({ stdout: "done\n", exitCode: 0 });
  });

  // A generator holds the locals of its suspended body in slots behind its fields, and the function that makes the
  // generator says how many: the engine generates the body while it generates that function (404b744c37). For
  // `bun build --bytecode` both are generated with the bytecode optimizer on, and the count is of the optimized body.
  // The cache of bytecode has the body with its wrapper.
  test("bun build --bytecode runs generators and async functions from the cache", async () => {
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

    const built = await run(["build", "--bytecode", "--target=bun", "--outdir", "out", "entry.js"], { cwd });
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(await Bun.file(path.join(cwd, "out", "entry.js.jsc")).exists()).toBe(true);

    const cached = await run([path.join("out", "entry.js")], { cwd, env: { BUN_JSC_verboseDiskCache: "1" } });
    expect(cached.stderr).toStartWith("[Disk Cache] Cache hit for sourceCode");
    expect({ stdout: cached.stdout, exitCode: cached.exitCode }).toEqual({ stdout: expected, exitCode: 0 });
  });
});
