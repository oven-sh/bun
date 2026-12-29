import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { rmSync } from "node:fs";
import path from "node:path";

// Coverage for the WebKit 21abe01638 sync. Twenty-five cases pin a difference between the old and the new
// JavaScriptCore: JSON.stringify() of a BigInt object, equals of wasm:js-string for null and a string, a WebAssembly
// module that gets no executable memory for its entry gates, set() of a typed array through two buffer objects of one
// shared memory, eval and arguments as the target of a for-in or for-of in strict code, compiled iterators of a typed
// array that is out of bounds, `this` of an async arrow function behind the await that closes an iterator, a spread
// behind `*` or `async` in an object literal, a break with a label in a class static block, a shorthand name in an
// assignment pattern that a closure reaches, a local whose string concatenation throws, the options of
// WebAssembly.validate(), the TypeError of `#name in value`, Object.hasOwn() in a for-in loop over a string, a folded
// Object.keys() of a value that is no object, a WebAssembly function with deeply nested try blocks, FTL code for the
// properties that a dictionary got later, the stack of the RangeError of a WebAssembly function, join() of an array
// whose storage a toString() replaced, instanceof in code of two realms, the receiver of a built-in that is called by
// the name of a variable, the answer of the function that settles the last element of a promise combinator, what the
// inspector says of a function and of a row of console.table(), and a property name or registered symbol that holds
// no long string that its key was cut out of.
// The last six pin what had to stay the same where the sync meets Bun's fork: the built-ins list their own keys in the
// places they had before, also behind a copy of the built-in, a WebAssembly module is validated when it is compiled, a
// function has one name, one text and one stack frame from the bytecode cache and from the source, threads that share
// the engine's one table of names and one registry of symbols each read back their own, the built-ins that are written
// with private names work in every thread, and the collector takes a registered symbol that nothing holds.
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

// The body is the text of a function, which may return a promise. new Function() hands it to the engine's parser as
// it is.
async function evaluate(body: string, env?: Record<string, string>) {
  const source = `Promise.resolve(new Function("require", ${JSON.stringify(body)})(require)).then(result => console.log(JSON.stringify(result)));`;
  const { stdout, stderr, exitCode } = await run(["-e", source], { env });
  return { result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode };
}

// A debugger client of a Bun that runs `source`. The program says "ready" with console.log() when the session may
// begin, and the session begins when that message has come from the inspector: it is no message of an evaluation.
// `evaluate` answers what the inspector reports for an expression, and the console messages that the evaluation added.
async function inspect(
  source: string,
  session: (evaluate: (expression: string) => Promise<{ value: any; messages: any[] }>) => Promise<void>,
) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), "--inspect-wait=ws://127.0.0.1:0/webkit-upgrade", "-e", source],
    env: bunEnv,
    stdout: "ignore",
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
  // A session that ends early fails, and says what the process printed.
  const { promise: failed, reject: fail } = Promise.withResolvers<never>();
  failed.catch(() => {});
  let finished = false;
  const failWith = (what: string) => {
    if (!finished) fail(new Error(`${what}\n${stderr}`));
  };
  ws.addEventListener("error", () => failWith("WebSocket error"));
  ws.addEventListener("close", () => failWith("WebSocket closed"));
  proc.exited.then(() => failWith("the inspected process ended"));

  const replies = new Map<number, (reply: any) => void>();
  let messages: any[] = [];
  const { promise: ready, resolve: isReady } = Promise.withResolvers<void>();
  let nextId = 1;
  function send(method: string, params: Record<string, unknown> = {}) {
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params }));
    return Promise.race([new Promise<any>(resolve => replies.set(id, resolve)), failed]);
  }
  ws.addEventListener("message", ({ data }) => {
    const message = JSON.parse(String(data));
    if (typeof message.id === "number") replies.get(message.id)?.(message);
    else if (message.method === "Console.messageAdded") {
      messages.push(message.params.message);
      if (message.params.message.text === "ready") isReady();
    }
  });

  try {
    await Promise.race([new Promise(resolve => ws.addEventListener("open", resolve, { once: true })), failed]);
    await send("Inspector.enable");
    await send("Runtime.enable");
    await send("Console.enable");
    // The program starts here.
    send("Inspector.initialized").catch(() => {});
    await Promise.race([ready, failed]);
    await session(async expression => {
      messages = [];
      // A message of the console is sent before the answer of the evaluation that added it.
      const reply = await send("Runtime.evaluate", { expression, generatePreview: true });
      return { value: reply.result.result, messages };
    });
  } finally {
    // The inspector keeps the process alive while its socket is open.
    finished = true;
    ws.close();
  }
  const exitCode = await proc.exited;
  await stderrDone;
  const banner = "--------------------- Bun Inspector ---------------------\n";
  return { stderr: stderr.slice(stderr.lastIndexOf(banner) + banner.length), exit: proc.signalCode ?? exitCode };
}

// Every tier of JavaScript compiles after a few calls, on the thread that asks: the call that reaches a threshold
// runs the new code.
const compilers = {
  BUN_JSC_useConcurrentJIT: "0",
  BUN_JSC_thresholdForJITAfterWarmUp: "10",
  BUN_JSC_thresholdForJITSoon: "10",
  BUN_JSC_thresholdForOptimizeAfterWarmUp: "50",
  BUN_JSC_thresholdForOptimizeSoon: "50",
  BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "300",
  BUN_JSC_thresholdForFTLOptimizeSoon: "300",
};

// For the bodies that write a WebAssembly module byte by byte.
const wasm = `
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
  const vector = items => [...uleb(items.length), ...items.flat()];
  const section = (id, items) => {
    const payload = vector(items);
    return [id, ...uleb(payload.length), ...payload];
  };
  const name = text => [...uleb(text.length), ...Buffer.from(text)];
  const code = (...bytes) => [...uleb(bytes.length + 1), 0x00, ...bytes];
  const moduleOf = (...sections) => new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, ...sections.flat()]);
`;

// For the two cases of modules that do not validate, behind `wasm` in a body. The first function of `invalid` leaves
// nothing on the stack for its result. `mixed` catches exceptions with the legacy `try` in its first function and
// with `try_table` in its second one, and a module may use one of the two.
const modulesThatDoNotValidate = `
  // A module of functions () -> i32, which it exports as f0, f1 and so on.
  const moduleWith = (...bodies) => moduleOf(
    section(1, [[0x60, 0, 1, 0x7f]]),
    section(3, bodies.map(() => [0])),
    section(7, bodies.map((_, index) => [...name("f" + index), 0x00, index])),
    section(10, bodies),
  );
  // i32.const 42
  const fortyTwo = code(0x41, 0x2a, 0x0b);
  // try (result i32) i32.const 1 catch_all i32.const 0 end
  const legacy = code(0x06, 0x7f, 0x41, 0x01, 0x19, 0x41, 0x00, 0x0b, 0x0b);
  // try_table (result i32) i32.const 2 end
  const table = code(0x1f, 0x7f, 0x00, 0x41, 0x02, 0x0b, 0x0b);
  const invalid = moduleWith(code(0x0b), fortyTwo);
  const mixed = moduleWith(legacy, table);
  const said = error => (error.constructor === WebAssembly.CompileError ? "CompileError" : error.name) + ": " + error.message.replace(/ \\(evaluating .*/, "");
`;

// The address for a client of Node's protocol follows the banner.
const nodeInspectorAddress = expect.stringMatching(/^Debugger listening on ws:\S+\nFor help, see: \S+\n$/);

describe.concurrent("WebKit 21abe01638 upgrade", () => {
  // The fast path of JSON.stringify() takes an object whose prototype is Object.prototype for a plain one, and wrote
  // a BigInt object with that prototype as {}. It leaves a BigInt object to the general path now, which throws. A
  // key that is a symbol no longer sends the whole value to the general path (4585d8f854).
  test("JSON.stringify() of a BigInt object throws, whatever its prototype", async () => {
    const body = `
      const stringify = make => {
        try {
          return JSON.stringify(make());
        } catch (error) {
          return error.name + ": " + error.message;
        }
      };
      const plain = () => Object.setPrototypeOf(Object(1n), Object.prototype);
      return {
        alone: stringify(plain),
        inAnObject: stringify(() => ({ a: plain() })),
        inAnArray: stringify(() => [plain()]),
        withToJSON: stringify(() => Object.assign(plain(), { toJSON: () => "big" })),
        besideASymbolKey: stringify(() => ({ a: 1, [Symbol("s")]: 2, b: "x" })),
        besideAPrivateField: stringify(() => new (class { #hidden = 1; shown = 2; })()),
      };
    `;
    const refused = "TypeError: JSON.stringify cannot serialize BigInt.";
    expect(await evaluate(body)).toEqual({
      result: {
        alone: refused,
        inAnObject: refused,
        inAnArray: refused,
        withToJSON: '"big"',
        besideASymbolKey: '{"a":1,"b":"x"}',
        besideAPrivateField: '{"shown":2}',
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // equals of the string built-ins of WebAssembly compares null with a string, and answers 0. The engine trapped
  // unless both arguments were strings or both were null (5cbcb2243c).
  test("equals of wasm:js-string answers 0 for null and a string", async () => {
    const body = `
      ${wasm}
      // (module
      //   (import "wasm:js-string" "equals" (func $equals (param externref externref) (result i32)))
      //   (export "exported" (func $equals))
      //   (func (export "relay") (param externref externref) (result i32) local.get 0 local.get 1 call $equals))
      const bytes = moduleOf(
        section(1, [[0x60, 2, 0x6f, 0x6f, 1, 0x7f]]),
        section(2, [[...name("wasm:js-string"), ...name("equals"), 0x00, 0]]),
        section(3, [[0]]),
        section(7, [[...name("exported"), 0x00, 0], [...name("relay"), 0x00, 1]]),
        section(10, [code(0x20, 0x00, 0x20, 0x01, 0x10, 0x00, 0x0b)]),
      );
      const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes, { builtins: ["js-string"] }), {});
      const results = {};
      for (const [name, equals] of Object.entries(exports)) {
        const answer = (left, right) => {
          try {
            return equals(left, right);
          } catch (error) {
            return error.constructor === WebAssembly.RuntimeError ? "trap" : String(error);
          }
        };
        results[name] = {
          nullAndString: [answer(null, "foo"), answer("foo", null), answer(null, ""), answer("null", null)],
          bothNull: answer(null, null),
          strings: [answer("foo", "foo"), answer("foo", "bar")],
          // Neither a string nor null.
          others: [answer(null, 42), answer(undefined, null), answer("foo", 42)],
        };
      }
      return results;
    `;
    const expected = { nullAndString: [0, 0, 0, 0], bothNull: 1, strings: [1, 0], others: ["trap", "trap", "trap"] };
    expect(await evaluate(body)).toEqual({
      result: { exported: expected, relay: expected },
      stderr: "",
      exitCode: 0,
    });
  });

  // A module needs executable memory for the gates through which its functions are entered. Where there was none,
  // making an instance threw a LinkError. The module now runs in the interpreter, and stays there (124742fbb9). The
  // options make every request for executable memory that may fail do so.
  test("a WebAssembly module whose entry gates cannot be allocated still runs", async () => {
    const body = `
      ${wasm}
      // (module (func (export "add") (param i32 i32) (result i32) local.get 0 local.get 1 i32.add))
      const bytes = moduleOf(
        section(1, [[0x60, 2, 0x7f, 0x7f, 1, 0x7f]]),
        section(3, [[0]]),
        section(7, [[...name("add"), 0x00, 0]]),
        section(10, [code(0x20, 0x00, 0x20, 0x01, 0x6a, 0x0b)]),
      );
      try {
        const { add } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
        let sum = 0;
        for (let i = 0; i < 3000; i++)
          sum += add(i, 1);
        return sum;
      } catch (error) {
        return error.constructor.name + ": " + error.message;
      }
    `;
    const env = {
      BUN_JSC_useExecutableAllocationFuzz: "1",
      BUN_JSC_fireExecutableAllocationFuzzRandomly: "1",
      BUN_JSC_fireExecutableAllocationFuzzRandomlyProbability: "1",
    };
    expect(await evaluate(body, env)).toEqual({ result: (3000 * 3001) / 2, stderr: "", exitCode: 0 });
  });

  // Where the source and the target of set() share their bytes and differ in their element type, set() reads from a
  // copy of the source. It compared the buffer objects to find that out, and a shared WebAssembly.Memory has a new
  // buffer object for the same bytes each time it grows: the copy read elements that it had just written (4d22f1c2bc).
  test("set() of a typed array reads the source before it writes, through two buffer objects of one shared memory", async () => {
    const body = `
      const memory = new WebAssembly.Memory({ initial: 1, maximum: 2, shared: true });
      const before = memory.buffer;
      memory.grow(1);
      const after = memory.buffer;
      const results = { twoBufferObjects: before !== after };
      // The target is a Uint16Array over one buffer object, the source four bytes 1, 2, 3, 4 over the other.
      const copy = (name, sourceAt, targetAt, targetOffset) => {
        const source = new Uint8Array(after, sourceAt, 4);
        source.set([1, 2, 3, 4]);
        const target = new Uint16Array(before, targetAt, 4 + targetOffset);
        target.set(source, targetOffset);
        results[name] = Array.from(target.subarray(targetOffset));
      };
      copy("target behind the source", 0, 0, 1);
      copy("target at the source", 16, 16, 0);
      copy("target in front of the source", 33, 32, 0);
      copy("apart", 48, 64, 0);
      const floats = new Float32Array(after, 96, 4);
      floats.set([1, 2, 3, 4]);
      new Float64Array(before, 96, 4).set(floats);
      results.floats = Array.from(new Float64Array(before, 96, 4));
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        twoBufferObjects: true,
        "target behind the source": [1, 2, 3, 4],
        "target at the source": [1, 2, 3, 4],
        "target in front of the source": [1, 2, 3, 4],
        apart: [1, 2, 3, 4],
        floats: [1, 2, 3, 4],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // Strict code may not assign to eval or arguments. As the target of for-in, for-of and for-await-of the engine
  // took them, and assigned (41c6562d36). Bun's own parser refuses them in the files that it loads.
  test("eval and arguments are no targets of for-in and for-of in strict code", async () => {
    const body = `
      const results = {};
      for (const source of [
        '"use strict"; for (arguments of [1]);',
        '"use strict"; for (eval in {});',
        '"use strict"; for ((arguments) in {});',
        '"use strict"; return async () => { for await (eval of []); };',
        'return class { method() { for (arguments of []); } };',
        // A member of them, and they themselves in another place of the loop, are what they were.
        '"use strict"; for (arguments.x of []);',
        '"use strict"; var x; for (x of [eval]);',
        '"use strict"; for (arguments; false;);',
        // Code that is not strict assigns.
        'for (arguments of [42]); return arguments;',
        'for (eval in { key: 1 }); return eval;',
      ]) {
        try {
          const made = new Function(source);
          results[source] = source.startsWith("for") ? made() : "parsed";
        } catch (error) {
          results[source] = error.name + ": " + error.message;
        }
      }
      return results;
    `;
    const refused = (name: string) => `SyntaxError: Cannot modify '${name}' in strict mode.`;
    expect(await evaluate(body)).toEqual({
      result: {
        '"use strict"; for (arguments of [1]);': refused("arguments"),
        '"use strict"; for (eval in {});': refused("eval"),
        '"use strict"; for ((arguments) in {});': refused("arguments"),
        '"use strict"; return async () => { for await (eval of []); };': refused("eval"),
        "return class { method() { for (arguments of []); } };": refused("arguments"),
        '"use strict"; for (arguments.x of []);': "parsed",
        '"use strict"; var x; for (x of [eval]);': "parsed",
        '"use strict"; for (arguments; false;);': "parsed",
        "for (arguments of [42]); return arguments;": 42,
        "for (eval in { key: 1 }); return eval;": "key",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // values(), keys() and entries() of a typed array throw for an array that is out of bounds. Code that the DFG
  // compiled for arrays of a fixed length gave an iterator for an array whose resizable buffer had shrunk
  // (cf0131937f).
  test("compiled values(), keys() and entries() throw for a typed array that is out of bounds", async () => {
    const body = `
      const { numberOfDFGCompiles, noInline } = require("bun:jsc");
      const outOfBounds = () => {
        const buffer = new ArrayBuffer(16, { maxByteLength: 16 });
        const array = new Uint8Array(buffer, 0, 16);
        buffer.resize(0);
        return array;
      };
      const results = {};
      for (const method of ["values", "keys", "entries"]) {
        const iterate = new Function("array", "return Uint8Array.prototype." + method + ".call(array);");
        noInline(iterate);
        // Calls until the compiled code is in place.
        for (let i = 0; i < 1e7 && !numberOfDFGCompiles(iterate); i++)
          iterate(new Uint8Array(16));
        let said;
        try {
          iterate(outOfBounds());
          said = "an iterator";
        } catch (error) {
          said = error.name;
        }
        results[method] = [numberOfDFGCompiles(iterate), said, typeof iterate(new Uint8Array(4)).next];
      }
      return results;
    `;
    const expected = [1, "TypeError", "function"];
    expect(await evaluate(body)).toEqual({
      result: { values: expected, keys: expected, entries: expected },
      stderr: "",
      exitCode: 0,
    });
  });

  // An async arrow function of a derived constructor loads `this` again behind every await, from the scope of the
  // constructor. Behind the await that closes an iterator or disposes of a resource, on the way out of a block whose
  // variable a closure holds, that block's scope was still the current one, and the load read behind the end of it
  // (6478b4dd97). No expression of the function sees what was read, because each loads `this` again. The collector
  // does: it looks at the values that the function's profile has recorded, and stopped the process at one that was
  // no value, which depends on what lies behind the scope. Since the same commit the engine also checks, when it
  // generates the code of a function, which scope is the current one at each such load, and stops the process where
  // it is another one. JSC::Options::validateBytecode turns that check on in a build without assertions.
  test("an async arrow function of a derived constructor keeps its this behind the await that closes an iterator", async () => {
    const body = `
      class Base {}
      const ways = {
        break: "outer: { for await (const value of iterator) { let held = value; (() => held); break outer; } }",
        return: "for await (const value of iterator) { let held = value; (() => held); return this; }",
        throw: "try { for await (const value of iterator) { let held = value; (() => held); throw new Error('thrown'); } } catch {}",
        "await using": "outer: { await using resource = disposable; { let held = 1; (() => held); break outer; } }",
      };
      const results = {};
      const pending = [];
      for (const [way, statement] of Object.entries(ways)) {
        let closed = 0;
        let disposed = 0;
        // An iterator that never ends.
        const iterator = { [Symbol.asyncIterator]: () => ({ next: () => ({ done: false, value: 1 }), return: () => (closed++, { done: true }) }) };
        const disposable = { [Symbol.asyncDispose]: async () => { disposed++; } };
        // The scope of the constructor has more variables than the scope of the block.
        const Derived = new Function("Base", "iterator", "disposable",
          "return class extends Base { constructor() { var a = 1, b = 2, c = 3, d = 4; let keep = () => [a, b, c, d]; super(); " +
          "this.leave = async () => { " + statement + " return this; }; } };")(Base, iterator, disposable);
        const instance = new Derived();
        pending.push(instance.leave().then(result => {
          results[way] = { sameThis: result === instance, closed, disposed };
        }));
      }
      return Promise.all(pending).then(() => {
        Bun.gc(true);
        return results;
      });
    `;
    const closed = { sameThis: true, closed: 1, disposed: 0 };
    expect(await evaluate(body, { BUN_JSC_validateBytecode: "1" })).toEqual({
      result: {
        break: closed,
        return: closed,
        throw: closed,
        "await using": { sameThis: true, closed: 0, disposed: 1 },
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // `*`, `async` and `async *` in an object literal announce a method. The engine took a spread behind them, and
  // evaluated it as if they were not there (cb80141043). Bun's own parser refuses them in the files that it loads.
  test("a spread behind * or async in an object literal is a SyntaxError", async () => {
    const body = `
      const results = {};
      for (const literal of [
        "{ * ...x }",
        "{ async ...x }",
        "{ async * ...x }",
        "{ a: 1, async ...x }",
        "{ a: { * ...x } }",
        // A spread behind a whole member, and a property that is named async, are what they were.
        "{ ...x }",
        "{ async, ...x }",
        "{ async() {}, ...x }",
        "{ *g() {}, ...x, async a() {}, ...async, async *ag() {} }",
      ]) {
        try {
          results[literal] = JSON.stringify(new Function("x", "async", "return (" + literal + ");")({ p: 1 }, { q: 2 }));
        } catch (error) {
          results[literal] = error.name + ": " + error.message;
        }
      }
      return results;
    `;
    const refused = "SyntaxError: Unexpected token '...'. Expected a property name.";
    expect(await evaluate(body)).toEqual({
      result: {
        "{ * ...x }": refused,
        "{ async ...x }": refused,
        "{ async * ...x }": refused,
        "{ a: 1, async ...x }": refused,
        "{ a: { * ...x } }": refused,
        "{ ...x }": '{"p":1}',
        "{ async, ...x }": '{"async":{"q":2},"p":1}',
        "{ async() {}, ...x }": '{"p":1}',
        "{ *g() {}, ...x, async a() {}, ...async, async *ag() {} }": '{"p":1,"q":2}',
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // A break with a label may leave any statement of the same static block that has the label. The engine asked for
  // a loop or a switch around every break in a static block, and said so with the message of a break that leaves the
  // block (6254bab47e).
  test("a break with a label is allowed in a class static block", async () => {
    const body = `
      const results = {};
      for (const statements of [
        "class C { static { a: { log.push(1); break a; log.push(2); } log.push(3); } }",
        "class C { static { a: break a; log.push(1); } }",
        "class C { static { a: try { break a; } finally { log.push(1); } log.push(2); } }",
        "class C { static { a: { b: { break a; } log.push(1); } log.push(2); } }",
        // A label outside of the static block is none for the block.
        "x: { class C { static { break x; } } }",
        "class C { static { x: { class D { static { break x; } } } } }",
        // A break without a label still needs a loop or a switch in the block.
        "class C { static { x: { break; } } }",
        "class C { static { for (;;) { log.push(1); break; } } }",
      ]) {
        try {
          results[statements] = new Function("const log = []; " + statements + " return log.join();")();
        } catch (error) {
          results[statements] = error.name + ": " + error.message;
        }
      }
      return results;
    `;
    const undeclared = "SyntaxError: Cannot use the undeclared label 'x'.";
    expect(await evaluate(body)).toEqual({
      result: {
        "class C { static { a: { log.push(1); break a; log.push(2); } log.push(3); } }": "1,3",
        "class C { static { a: break a; log.push(1); } }": "1",
        "class C { static { a: try { break a; } finally { log.push(1); } log.push(2); } }": "1,2",
        "class C { static { a: { b: { break a; } log.push(1); } log.push(2); } }": "2",
        "x: { class C { static { break x; } } }": undeclared,
        "class C { static { x: { class D { static { break x; } } } } }": undeclared,
        "class C { static { x: { break; } } }": "SyntaxError: 'break' cannot cross static block boundary.",
        "class C { static { for (;;) { log.push(1); break; } } }": "1",
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // A shorthand name in a pattern that is assigned to uses the variable of that name. The parser did not note the
  // use where it reads the pattern as a pattern at once (the head of for-in and for-of), nor behind a shorthand with
  // a default. An arrow function then did not capture the variable of the function around it, and assigned to a
  // global, or threw a ReferenceError in strict code (ce8f317d9f).
  test("a shorthand name in an assignment pattern assigns the variable that a closure captures", async () => {
    const body = `
      const results = {};
      for (const [name, statements] of [
        ["for-of", "let x = 1; (() => { for ({ x } of [{ x: 2 }]) {} })(); return x;"],
        ["for-of, strict", '"use strict"; let x = 1; (() => { for ({ x } of [{ x: 2 }]) {} })(); return x;'],
        ["for-in", "let x = 1; (() => { for ({ x } in { key: 1 }) {} })(); return String(x);"],
        ["nested in an array", "let x = 1; (() => { for ([{ x }] of [[{ x: 2 }]]) {} })(); return x;"],
        ["behind a default", "let x = 1; (() => { let y; ({ y = 0, x } = { x: 2 }); })(); return x;"],
        ["behind a default, strict", '"use strict"; let x = 1; (() => { let y; ({ y = 0, x } = { x: 2 }); })(); return x;'],
        ["of a const", "const x = 1; try { (() => { for ({ x } of [{ x: 2 }]) {} })(); } catch (error) { return error.name; } return x;"],
        // Read as an object literal first: as it was.
        ["plain", "let x = 1; (() => { ({ x } = { x: 2 }); })(); return x;"],
      ]) {
        let value;
        try {
          value = new Function(statements)();
        } catch (error) {
          value = error.name + ": " + error.message;
        }
        results[name] = [value, "x" in globalThis ? "made a global" : "no global"];
        delete globalThis.x;
      }
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        "for-of": [2, "no global"],
        "for-of, strict": [2, "no global"],
        "for-in": ["undefined", "no global"],
        "nested in an array": [2, "no global"],
        "behind a default": [2, "no global"],
        "behind a default, strict": [2, "no global"],
        "of a const": ["TypeError", "no global"],
        plain: [2, "no global"],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // `x = s + ""` makes a primitive of s, then a string of the primitive. The engine kept the primitive in x in
  // between, so x held it when the second step threw: a Symbol has no string. The same for `"" + s` and
  // `x += ""` (a32e38d35f).
  test("a local keeps its value when the string concatenation that is assigned to it throws", async () => {
    const body = `
      const symbol = Symbol("primitive");
      const object = { [Symbol.toPrimitive]: () => symbol };
      const results = {};
      for (const [statement, start] of [
        ['x = s + "";', "42"],
        ['x = "" + s;', "42"],
        ['x += "";', "s"],
        // These two kept the value of x before as well: they go through the code that changed.
        ['x &&= x + "";', "s"],
        ['x ??= s + "";', "null"],
      ]) {
        const assign = new Function("s", "var x = " + start + "; var threw = 'no error'; try { " + statement + " } catch (error) { threw = error.name; } return [x, threw];");
        const [x, threw] = assign(object);
        results[statement] = [x === symbol ? "the symbol" : x === object ? "the object" : x, threw];
      }
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        'x = s + "";': [42, "TypeError"],
        'x = "" + s;': [42, "TypeError"],
        'x += "";': ["the object", "TypeError"],
        'x &&= x + "";': ["the object", "TypeError"],
        'x ??= s + "";': [null, "TypeError"],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // Upstream checks the body of a WebAssembly function when the function is first called (e780e1d628). Bun has that
  // off, see the case below of a module whose functions do not validate, and JSC::Options::useWasmIPIntLazyParsing
  // turns it on. What reaches every program: WebAssembly.validate() looks at its options before it looks at the bytes.
  test("WebAssembly.validate() reads its options first, and a function body is checked late only where the option says so", async () => {
    const body = `
      ${wasm}
      ${modulesThatDoNotValidate}
      const attempt = run => {
        try {
          return run();
        } catch (error) {
          return said(error);
        }
      };
      // The second function of a module, the first one twice, and the second one again.
      const called = bytes => attempt(() => {
        const { f0, f1 } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
        return [attempt(f1), attempt(f0), attempt(f0), attempt(f1)];
      });
      return {
        validate: [
          attempt(() => WebAssembly.validate(invalid)),
          attempt(() => WebAssembly.validate(invalid, { importedStringConstants: "strings" })),
          attempt(() => WebAssembly.validate(invalid, { importedStringConstants: 123 })),
        ],
        invalid: called(invalid),
        mixed: called(mixed),
      };
    `;
    const validate = [false, false, "TypeError: importedStringConstants option value must be a string"];
    const invalid =
      "CompileError: WebAssembly.Module doesn't validate:  block with type: () -> [I32] returns: 1 but stack has: 0 values, in function at index 0";
    const mixed = "CompileError: Module uses both legacy exceptions and try_table";
    expect(await evaluate(body)).toEqual({ result: { validate, invalid, mixed }, stderr: "", exitCode: 0 });
    // With the option each module is made, and a function that does not validate says so at each call. Of the two
    // ways to catch an exception the module keeps that of the function that is called first, here the second one,
    // and refuses the other function.
    const refused = `${mixed}, in function at index 0`;
    expect(await evaluate(body, { BUN_JSC_useWasmIPIntLazyParsing: "1" })).toEqual({
      result: { validate, invalid: [42, invalid, invalid, 42], mixed: [2, refused, refused, 2] },
      stderr: "",
      exitCode: 0,
    });
  });

  // `#name in value` throws where the value is no object. The error had the text and the place of whatever
  // expression the engine had noted last. It has those of the `in` expression now, as for a name that is not
  // private (eed809e45e). An operand whose text has "in" in it is named by its value.
  test("the TypeError of #name in value names the expression and its place", async () => {
    const body = `
      const results = {};
      for (const expression of ["#field in value", "#method in value", "#field in thing", "#field in holder.value"]) {
        // The expression is line 6 of its source, and starts in column 1.
        const Class = (0, eval)("(class {\\n  #field;\\n  #method() {}\\n  static test(value, thing) {\\n    const holder = { value };\\n" + expression + ";\\n  }\\n})");
        try {
          Class.test(null, null);
          results[expression] = "no error";
        } catch (error) {
          results[expression] = [error.name + ": " + error.message, error.line, error.column];
        }
      }
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        "#field in value": ["TypeError: value is not an Object. (evaluating '#field in value')", 6, 11],
        "#method in value": ["TypeError: value is not an Object. (evaluating '#method in value')", 6, 12],
        "#field in thing": ["TypeError: null is not an Object. (evaluating '#field in thing')", 6, 11],
        "#field in holder.value": [
          "TypeError: holder.value is not an Object. (evaluating '#field in holder.value')",
          6,
          11,
        ],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // Object.hasOwn(object, key) on the key of a for-in over the same object asks the loop's enumerator. The FTL made
  // that out of a node that had checked for an object, and dropped the check after it had relied on it: a string went
  // on as an object, so `typeof` of it was folded to "object", and code behind a check that a string cannot pass was
  // cut off, and stopped the process when a string reached it (555786fe40).
  test("Object.hasOwn() in a for-in loop over a string keeps taking the string for a string in FTL code", async () => {
    const body = `
      const { noInline } = require("bun:jsc");
      // The read of constructor leaves an object of one shape or a string.
      function typesOfOwn(value) {
        let types = value.constructor.name + ":";
        for (const key in value) {
          if (Object.hasOwn(value, key))
            types += " " + typeof value;
        }
        return types;
      }
      noInline(typesOfOwn);
      function count(value) {
        let own = 0;
        for (const key in value)
          own += Object.hasOwn(value, key);
        return own;
      }
      // Compiled with count() in it, for a value that is known to be a string.
      function countOfString() {
        return count("ab");
      }
      noInline(countOfString);
      const answers = {};
      const note = answer => { answers[answer] = (answers[answer] ?? 0) + 1; };
      for (let i = 0; i < 2000; i++)
        note(typesOfOwn(i % 2 ? "ab" : { a: 1, b: 2, c: 3 }));
      for (let i = 0; i < 2000; i++)
        note(countOfString());
      return answers;
    `;
    expect(await evaluate(body, compilers)).toEqual({
      result: { "Object: object object object": 1000, "String: string string": 1000, 2: 2000 },
      stderr: "",
      exitCode: 0,
    });
  });

  // Object.keys(), Object.getOwnPropertyNames(), Object.getOwnPropertySymbols() and Reflect.ownKeys() of an object
  // whose shape the compiler knows are the list that the shape keeps. The DFG put the list in place of the call and
  // of its check for an object, so a value that is no object got the list too (ac1cb94976).
  test("a compiled Object.keys() that is folded to the keys of a known shape still checks for an object", async () => {
    const body = `
      const { numberOfDFGCompiles, noInline } = require("bun:jsc");
      const view = new DataView(new ArrayBuffer(16));
      const results = {};
      for (const keys of ["Object.keys", "Object.getOwnPropertyNames", "Object.getOwnPropertySymbols", "Reflect.ownKeys"]) {
        const known = { marker: 1, [Symbol.for("marker")]: 2 };
        let handed = known;
        // A call that the compiler does not see through.
        const source = new Proxy(function () {}, { apply: () => handed });
        const keysOf = new Function("view", "source", "known", "let kept;" +
          "return function (value, fromSource) {" +
          '  "use strict";' +
          // With an arguments object, a store to a parameter is not checked for the type that the parameter had so far.
          "  kept = arguments;" +
          // The offset of a DataView is an int32 in compiled code: what goes on behind the read is one.
          "  if (fromSource) { value = source(); view.getInt8(value); } else value = known;" +
          "  return " + keys + "(value);" +
          "};")(view, source, known);
        noInline(keysOf);
        // A shape keeps the list once it was asked for a few times.
        for (let i = 0; i < 4; i++)
          new Function("value", "return " + keys + "(value);")(known);
        for (let i = 0; i < 128; i++)
          keysOf(known, true);
        // Calls until the compiled code is in place.
        for (let i = 0; i < 1e7 && !numberOfDFGCompiles(keysOf); i++)
          keysOf(known, false);
        const compiles = numberOfDFGCompiles(keysOf);
        handed = 0;
        let ofZero;
        try {
          ofZero = keysOf(known, true).map(String);
        } catch (error) {
          ofZero = error.name;
        }
        results[keys] = { compiles, ofKnown: keysOf(known, false).map(String), ofZero };
      }
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        "Object.keys": { compiles: 1, ofKnown: ["marker"], ofZero: [] },
        "Object.getOwnPropertyNames": { compiles: 1, ofKnown: ["marker"], ofZero: [] },
        "Object.getOwnPropertySymbols": { compiles: 1, ofKnown: ["Symbol(marker)"], ofZero: [] },
        "Reflect.ownKeys": { compiles: 1, ofKnown: ["marker", "Symbol(marker)"], ofZero: "TypeError" },
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // BBQ, the first compiler of WebAssembly, gives each `catch` around a place a slot of the frame. It took the size
  // of the frame from the interpreter, which has no such slots, so in a function with many nested `try` blocks a value
  // was kept below the frame, where the next call writes (6644b0afb7). A build with assertions stopped at the compile.
  // The options make BBQ compile a function at its first call.
  test("a WebAssembly function with deeply nested try blocks keeps its values in its frame", async () => {
    const body = `
      ${wasm}
      // f: (i32, i64) -> i64 answers its second argument. Where the first one is not 0 it goes through \`depth\` nested
      // blocks of  try (throw $tag) catch_all  and takes a reference to a function in the innermost one, which is
      // a call for the first time, while the i64 is held.
      const moduleWith = depth => {
        const body = [0x20, 0x00, 0x45, 0x04, 0x40, 0x20, 0x01, 0x0f, 0x0b];
        for (let i = 0; i < depth; i++)
          body.push(0x06, 0x40, 0x08, 0x00, 0x19);
        body.push(0x20, 0x01, 0xd2, 0x00, 0x1a, 0x21, 0x01);
        for (let i = 0; i < depth; i++)
          body.push(0x0b);
        body.push(0x20, 0x01, 0x0b);
        return moduleOf(
          section(1, [[0x60, 0, 0], [0x60, 2, 0x7f, 0x7e, 1, 0x7e]]),
          section(3, [[0], [1]]),
          section(13, [[0x00, 0]]),
          section(7, [[...name("f"), 0x00, 1]]),
          section(9, [[0x03, 0x00, 1, 0]]),
          section(10, [code(0x0b), code(...body)]),
        );
      };
      const value = 0x0123456789abcdefn;
      const wrong = [];
      let depths = 0;
      // Where the slot is depends on the depth: one of these puts it where the call writes.
      for (let depth = 32; depth <= 96; depth++, depths++) {
        const { f } = new WebAssembly.Instance(new WebAssembly.Module(moduleWith(depth))).exports;
        const answers = [f(0, value), f(0, value), f(1, value)];
        if (answers.some(answer => answer !== value))
          wrong.push(depth + ": " + answers.map(answer => answer.toString(16)));
      }
      return { depths, wrong };
    `;
    const env = {
      BUN_JSC_useConcurrentJIT: "0",
      BUN_JSC_thresholdForBBQOptimizeAfterWarmUp: "0",
      BUN_JSC_thresholdForBBQOptimizeSoon: "0",
      BUN_JSC_useOMGJIT: "0",
    };
    expect(await evaluate(body, env)).toEqual({ result: { depths: 65, wrong: [] }, stderr: "", exitCode: 0 });
  });

  // A dictionary is an object that changes its properties without changing its shape. FTL code for object[key], with
  // the key of a for-in loop, took every property for one that is stored in the object itself where the shape had no
  // others at the compile. For a dictionary that grew afterwards it read, or wrote, behind the object (e018f67a7d).
  test("FTL code reads the properties that a dictionary got after the compile, by the key of a for-in loop", async () => {
    const body = `
      const { jscDescribe } = require("bun:jsc");
      const kind = object => /(Uncacheable)?Dictionary/.exec(jscDescribe(object))?.[0] ?? "no dictionary";
      // A call of a function that is not strict makes the compiler check the shape of its receiver.
      function self() {
        return this;
      }
      function lastOf(names, object) {
        let last = 0;
        for (const name in names)
          last = self.call(object)[name];
        return last;
      }
      const object = { k: 1 };
      // Many changes of an attribute make the object a dictionary.
      for (let i = 0; i < 200; i++)
        Object.defineProperty(object, "k", { writable: (i & 1) === 0, value: 1 });
      const compiledAs = kind(object);
      // The loop runs once, then the function is compiled without it running again.
      lastOf({ a: 1 }, object);
      for (let i = 0; i < 2000; i++)
        lastOf({}, object);
      // k and p0 are in the object, the others beside it.
      for (let i = 0; i < 100; i++)
        object["p" + i] = 1000 + i;
      // A read of a property of the prototype makes the dictionary a plain shape again, of the same identity. Only
      // for such a shape the loop takes its short way.
      const inherited = object => object.hasOwnProperty;
      for (let i = 0; i < 8; i++)
        inherited(object);
      return { compiledAs, readAs: kind(object), last: [lastOf(object, object), lastOf(object, object)] };
    `;
    expect(await evaluate(body, compilers)).toEqual({
      result: { compiledAs: "UncacheableDictionary", readAs: "no dictionary", last: [1099, 1099] },
      stderr: "",
      exitCode: 0,
    });
  });

  // A WebAssembly function that has no stack left for its frame throws a RangeError before it is entered. The
  // error's stack began with that function all the same. It begins with the caller now, as for a JavaScript function
  // (d588287881). Each function is called at each of the lowest 257 depths of a recursion, and the first frame of
  // each error is noted. A debug build of Bun also shows the stub between JavaScript and WebAssembly as a frame.
  test("the RangeError of a WebAssembly function that has no stack left begins at its caller", async () => {
    const body = `
      ${wasm}
      // (func $sink (param i64 x 1000))
      // (func (export "big") (call $sink (i64.const 0) x 1000))
      // (func (export "wide") (param i32 x 1000))
      // (func (export "trap") unreachable)
      const thousand = type => [...uleb(1000), ...new Array(1000).fill(type)];
      const bytes = moduleOf(
        section(1, [[0x60, ...thousand(0x7e), 0], [0x60, 0, 0], [0x60, ...thousand(0x7f), 0]]),
        section(3, [[0], [1], [2], [1]]),
        section(7, [[...name("big"), 0x00, 1], [...name("wide"), 0x00, 2], [...name("trap"), 0x00, 3]]),
        section(10, [code(0x0b), code(...new Array(1000).fill([0x42, 0x00]).flat(), 0x10, 0x00, 0x0b), code(0x0b), code(0x00, 0x0b)]),
      );
      const { big, wide, trap } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
      // Whatever a first call does happens here, where there is stack for it.
      big();
      wide();
      const sweep = called => {
        // Filled without a call: there is no stack for one.
        const errors = new Array(257).fill(null);
        let height = -1;
        function recurse() {
          try {
            recurse();
          } catch (error) {
            if (!(error instanceof RangeError))
              throw error;
          }
          if (++height > 256)
            return;
          try {
            called();
          } catch (error) {
            errors[height] = error;
          }
        }
        recurse();
        return errors.filter(error => error !== null);
      };
      const ofBig = sweep(big);
      const ofWide = sweep(wide);
      let ofTrap;
      try {
        trap();
      } catch (error) {
        ofTrap = error;
      }
      // The stacks are made here, where there is stack to make them.
      Error.prepareStackTrace = (error, frames) => frames.map(frame => frame.getFunctionName());
      const first = error => error instanceof RangeError ? error.stack[0] : String(error);
      // How a stack names a function of the module, after the one that trapped.
      const named = index => ofTrap.stack[0].replace("3", index);
      const firstIs = (errors, name) => errors.filter(error => first(error) === name).length;
      return {
        ofTrap: ofTrap.stack[0],
        overflows: [ofBig.length > 0, ofWide.length > 0],
        // $sink and wide have no code that throws: they are the first frame only for an error of their entry.
        sinkIsFirst: firstIs(ofBig, named(0)),
        wideIsFirst: firstIs(ofWide, named(2)),
        // For big, the caller of $sink is big.
        callerIsFirst: [ofBig, ofWide].map(errors => errors.every(error => ["recurse", "wasm-stub", named(1)].includes(first(error)))),
      };
    `;
    expect(await evaluate(body)).toEqual({
      result: {
        ofTrap: ".wasm-function[3]",
        overflows: [true, true],
        sinkIsFirst: 0,
        wideIsFirst: 0,
        callerIsFirst: [true, true],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // join() reads the elements of an array straight from its storage, and looks after each toString() whether the
  // array still has that storage and that length. A toString() can free the storage and give the array another kind,
  // of the same length, at the same address: join() went on and read the header of the new storage as elements. It
  // compares the array's shape too now (a49c7a4366).
  test("join() sees that a toString() of an element gave the array storage of another kind at the same address", async () => {
    const body = `
      const half = 65536;
      const length = 131072; // Large enough for the storage to be an allocation of its own.
      const filled = 0x4141; // Enough elements for the array to keep its kind when its length becomes length + 1.
      // These take the free blocks of their sizes, so that the two arrays behind them lie side by side.
      const kept = [];
      for (let i = 0; i < 4; i++)
        kept.push(new ArrayBuffer(2 * 1024 * 1024 + 4096 * i));
      for (let i = 0; i < 8; i++)
        kept.push(new Array(half + 2));
      const spare = new Array(half + 2);
      const array = new Array(length);
      spare[0] = {};
      for (let i = 1; i < half + 2; i++)
        spare[i] = i;
      let ran = false;
      array[0] = {
        toString() {
          array.length = length + 1; // Moves the storage, and frees the block that it had.
          array.length = half; // Shrinks into the hole that \`spare\` left, so that block stays free.
          array.length = 2 ** 31; // Makes the storage of the other kind, in the block that was freed.
          array.length = length; // The length that join() remembers.
          ran = true;
          return "x";
        },
      };
      for (let i = 1; i < filled; i++)
        array[i] = i;
      spare.length = half + 3; // Moves the storage of \`spare\`: a hole of that size in front of the storage of \`array\`.
      const joined = array.join(",");
      const elements = ["x"];
      for (let i = 1; i < filled; i++)
        elements.push(i);
      return {
        ran,
        length: array.length,
        asWritten: joined === elements.join(",") + Buffer.alloc(length - filled, ",").toString(),
        // A toString() that changes the array in a way that join() always saw.
        grown: (() => { const list = [{ toString() { list[1] = "grown"; list.push(7); return "A"; } }, "b"]; return list.join("-"); })(),
      };
    `;
    expect(await evaluate(body)).toEqual({
      result: { ran: true, length: 131072, asWritten: true, grown: "A-grown" },
      stderr: "",
      exitCode: 0,
    });
  });

  // `value instanceof C` first asks whether C has a Symbol.hasInstance other than the default one of the realm that
  // the code belongs to. Where the FTL had inlined code of two realms into one function, it kept one answer for both
  // (a00dca5a8b). Here C is of the realm of node:vm and has the default of this realm: this realm goes its short way,
  // and the other one calls the function, which throws this realm's TypeError for a `prototype` that is no object.
  // With this realm's answer the other one went the short way too, and threw its own TypeError. The options make the
  // compiles happen on the thread that asks, the FTL's after 1000 calls.
  test("instanceof in code of two realms that the FTL compiled into one function asks each realm about Symbol.hasInstance", async () => {
    const body = `
      const other = require("node:vm").runInNewContext("(" + (() => {
        const state = { nested: false, inner: {}, outer: {} };
        // The getter of \`prototype\` of every function of this realm. A call that is not nested asks instanceof of
        // its receiver, which reads \`prototype\` once more.
        function prototypeOf() {
          "use strict";
          if (state.nested)
            return state.inner;
          state.nested = true;
          ({}) instanceof this;
          state.nested = false;
          return state.outer;
        }
        Object.defineProperty(Function.prototype, "prototype", { get: prototypeOf, configurable: true });
        const withHasInstance = hasInstance => Object.defineProperty(() => {}, Symbol.hasInstance, { value: hasInstance });
        return { state, prototypeOf, withHasInstance, TypeError, hasInstance: Function.prototype[Symbol.hasInstance] };
      }) + ")()");
      // A function of the other realm with the default Symbol.hasInstance of this one.
      const Mixed = other.withHasInstance(Function.prototype[Symbol.hasInstance]);
      const Own = other.withHasInstance(other.hasInstance);
      function isInstance(value, constructor) {
        return value instanceof constructor;
      }
      require("bun:jsc").noInline(isInstance);
      // With a \`prototype\` that is no object, instanceof throws.
      const thrown = () => {
        other.state.inner = 1;
        try {
          isInstance({}, Mixed);
          return "no error";
        } catch (error) {
          return (error instanceof TypeError ? "this realm's " : error instanceof other.TypeError ? "the other realm's " : "") + error.name;
        } finally {
          other.state.inner = {};
          other.state.nested = false;
        }
      };
      const interpreted = thrown();
      for (let i = 0; i < 6000; i++)
        other.prototypeOf.call(Own);
      for (let i = 0; i < 6000; i++)
        isInstance({}, Mixed);
      return { interpreted, compiled: thrown() };
    `;
    const env = {
      BUN_JSC_useConcurrentJIT: "0",
      BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "1000",
      BUN_JSC_thresholdForFTLOptimizeSoon: "1000",
    };
    expect(await evaluate(body, env)).toEqual({
      result: { interpreted: "this realm's TypeError", compiled: "this realm's TypeError" },
      stderr: "",
      exitCode: 0,
    });
  });

  // A call of a function by a name has no receiver. Where the name is not a local of the code that calls, the engine
  // passed the scope that holds the name: the global object for a property of it, and else an object of its own that
  // no program may see. A built-in that is written in JavaScript took that for `this`:
  // RegExp.prototype[Symbol.matchAll] read constructor, flags and lastIndex from the names beside its own, and handed
  // the scope to their Symbol.species (07363e6a2d).
  test("a built-in that is called by the name of a variable gets undefined for this, not the scope", async () => {
    // The species function notes what it gets. Nothing reaches it where matchAll() refuses its receiver.
    const statements = (declare: string, around = "") => `
      ${declare} got = "nothing";
      ${declare} constructor = { [Symbol.species]: function (receiver) { got = typeof receiver; return /a/g; } };
      ${declare} flags = "g";
      ${declare} lastIndex = 0;
      ${declare} matchAll = RegExp.prototype[Symbol.matchAll];
      ${declare} said;
      try {
        ${around} said = typeof matchAll("a");
      } catch (error) {
        said = error.name + ": " + error.message;
      }
    `;
    const body = `
      const vm = require("node:vm");
      const results = {};
      // The variables of a function are in a scope object where a closure holds them.
      results.heldByAClosure = new Function(${JSON.stringify(statements("let") + "(() => [constructor, flags, lastIndex, matchAll]); return { said, got };")})();
      // Behind a with statement the name is looked up when the code runs, and found in the scope of the function.
      results.behindWith = new Function(${JSON.stringify(statements("let", "with ({})") + "return { said, got };")})();
      // The names of a program are properties of the global object with var, and in a scope beside it with let. Each
      // program has a realm of its own.
      results.globalProperties = vm.runInNewContext(${JSON.stringify(statements("var") + "({ said, got });")});
      results.ofAProgram = vm.runInNewContext(${JSON.stringify(statements("let") + "({ said, got });")});
      // A variable that no closure holds is in no scope object: as it was.
      results.local = new Function(${JSON.stringify(statements("let") + "return { said, got };")})();
      // Functions of a program get what they got, and a function that a with statement finds gets the object.
      function sloppy() { return this === globalThis; }
      function strict() { "use strict"; return this === undefined; }
      let heldSloppy = sloppy;
      let heldStrict = strict;
      results.receivers = [sloppy(), strict(), ...(() => [heldSloppy(), heldStrict()])()];
      const object = { own() { return this === object; } };
      with (object)
        results.receivers.push(own());
      // The variables that a module exports are in the scope object of the module.
      const module = new vm.SourceTextModule(${JSON.stringify(statements("export let"))});
      return module.link(() => {}).then(() => module.evaluate()).then(() => {
        const { said, got } = module.namespace;
        results.ofAModule = { said, got };
        return results;
      });
    `;
    const refused = {
      said: "TypeError: RegExp.prototype.@@matchAll requires that |this| be an Object",
      got: "nothing",
    };
    expect(await evaluate(body)).toEqual({
      result: {
        heldByAClosure: refused,
        behindWith: refused,
        globalProperties: refused,
        ofAProgram: refused,
        local: refused,
        receivers: [true, true, true, true, true],
        ofAModule: refused,
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // Promise.all(), allSettled(), any(), allKeyed() and allSettledKeyed() hand each element a function. The one that
  // settles the last element calls resolve, or reject for any(), of the promise that the combinator made, and
  // answers what that call answers. It answered undefined (1c2eeaee79). A constructor that is not Promise shows it.
  test("the function that settles the last element of a promise combinator answers what resolve answered", async () => {
    const body = `
      class Answering {
        constructor(executor) {
          executor(() => "resolve answered", () => "reject answered");
        }
        static resolve(value) {
          return value;
        }
      }
      const results = {};
      for (const [combinator, handler] of [
        ["all", "onFulfilled"],
        ["allKeyed", "onFulfilled"],
        ["allSettled", "onFulfilled"],
        ["allSettled", "onRejected"],
        ["allSettledKeyed", "onFulfilled"],
        ["allSettledKeyed", "onRejected"],
        ["any", "onRejected"],
      ]) {
        const answers = Constructor => {
          const functions = [];
          const promise = Promise.resolve();
          promise.then = (onFulfilled, onRejected) => { functions.push({ onFulfilled, onRejected }[handler]); };
          const combined = Promise[combinator].call(Constructor, combinator.endsWith("Keyed") ? { first: promise, second: promise } : [promise, promise]);
          if (combined instanceof Promise)
            combined.catch(() => {});
          const [first, second] = functions;
          // The second element settles first, and twice. Then the first one.
          return [second(1), second(1), first(0), first(0)].map(String);
        };
        results[combinator + " " + handler] = [answers(Answering).join(), answers(Promise).join()];
      }
      return results;
    `;
    // Of the constructor above, and of Promise, whose resolve and reject answer undefined.
    const answers = (answer: string) => [
      `undefined,undefined,${answer},undefined`,
      "undefined,undefined,undefined,undefined",
    ];
    expect(await evaluate(body)).toEqual({
      result: {
        "all onFulfilled": answers("resolve answered"),
        "allKeyed onFulfilled": answers("resolve answered"),
        "allSettled onFulfilled": answers("resolve answered"),
        "allSettled onRejected": answers("resolve answered"),
        "allSettledKeyed onFulfilled": answers("resolve answered"),
        "allSettledKeyed onRejected": answers("resolve answered"),
        "any onRejected": answers("reject answered"),
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // What only a debugger client sees. The inspector described a function with the function's toString(): one without
  // a prototype came out as the text of a TypeError, and one with a toString() of its own had it run (af4cae55b9).
  test("the inspector describes a function by its source, without the function's toString()", async () => {
    const source = `
      globalThis.calls = [];
      // eval() keeps the text of a function as it is written here.
      globalThis.bare = Object.setPrototypeOf((0, eval)("a => a"), null);
      globalThis.disguised = (0, eval)("(function disguised(a) { return a; })");
      disguised.toString = () => { calls.push("toString"); return "function fake() {}"; };
      console.log("ready");
    `;
    const ended = await inspect(source, async evaluate => {
      const described = async (expression: string) => {
        const { value } = await evaluate(expression);
        return [value.type, value.description ?? value.value];
      };
      expect(await described("bare")).toEqual(["function", "a => a"]);
      expect([await described("disguised"), await described("calls.length")]).toEqual([
        ["function", "function disguised(a) { return a; }"],
        ["number", "0"],
      ]);
    });
    expect(ended).toEqual({ stderr: nodeInspectorAddress, exit: 0 });
  });

  // For a debugger client, the inspector previewed every object in a row of console.table() as a row again, to any
  // depth, so a row that leads back to itself went on until the stack was used up. A value in a row has the preview
  // of a value anywhere now, and a row for which the program names no columns ends with the 15th, the last that a
  // table shows (cffbd09c53).
  test("the inspector previews a value in a row of console.table() as it does anywhere", async () => {
    const ended = await inspect(`console.log("ready");`, async evaluate => {
      // Each row as its cells: the name, then the value or the preview of the value.
      const rows = async (expression: string) => {
        const [message] = (await evaluate(expression)).messages;
        return message.parameters[0].preview.properties.map((row: any) =>
          row.valuePreview.properties
            .map((cell: any) => {
              const preview = cell.valuePreview?.properties.map(
                (property: any) => `${property.name}: ${property.value}`,
              );
              return `${cell.name}: ${preview ? `{ ${preview.join(", ")} }` : cell.value}`;
            })
            .join(" | "),
        );
      };
      const twenty = `Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["c" + i, i]))`;
      const cells = (count: number) => Array.from({ length: count }, (_, i) => `c${i}: ${i}`).join(" | ");
      expect(await rows(`console.table([${twenty}])`)).toEqual([cells(15)]);
      // With columns that the program names, the row goes on: a named one may be among the last.
      expect(await rows(`console.table([${twenty}], ["c19"])`)).toEqual([cells(20)]);
      expect(await rows(`console.table([{ point: { x: 1, y: 2 }, large: { a: 1, b: 2, c: 3, d: 4 } }])`)).toEqual([
        "point: { x: 1, y: 2 } | large: Object",
      ]);
      expect(
        await rows(`(() => { const row = { name: "row" }; row.wrapper = { row }; console.table([row]); })()`),
      ).toEqual(["name: row | wrapper: Object"]);
    });
    expect(ended).toEqual({ stderr: nodeInspectorAddress, exit: 0 });
  });

  // The strings that name properties are in one table for all threads now, and the keys of Symbol.for() are in one
  // registry (fe29e6680e, 790787f643). Upstream makes the string of a key the name itself where the text has no name
  // yet. A key that was cut out of a long string shares the characters of that string, so the name kept the long
  // string for as long as any thread used the name. In Bun's fork a name has characters of its own. Two counts say
  // so exactly. For a string the collector counts the characters that the string holds
  // (estimateShallowMemoryUsageOf()): for the name, no more than for a string of its text alone. And where the
  // allocator lists its blocks, which it does not under ASAN, the block of the long string is gone after the next
  // collection.
  test("the name that a key makes holds no long string that the key was cut out of", async () => {
    const body = `
      const { estimateShallowMemoryUsageOf, heapStats, isRope } = require("bun:jsc");
      // A long string is one block of the allocator, of a size that nothing else in the process has. This is how
      // many blocks of that size there are, behind a full collection.
      const length = 5 * 1024 * 1024 + 12345;
      const blocksOfLongStrings = () => {
        Bun.gc(true);
        const pages = (heapStats({ dump: true }).mimallocDump?.heaps ?? []).flatMap(heap => heap.pages ?? []);
        return pages.filter(page => page.block_size >= length && page.block_size < length + 65536).length;
      };
      const ways = {
        "object[key] = value": (object, key) => { object[key] = 1; },
        "object[key]": (object, key) => object[key],
        "key in object": (object, key) => key in object,
        "Object.getOwnPropertyDescriptor(object, key)": (object, key) => Object.getOwnPropertyDescriptor(object, key),
        "delete object[key]": (object, key) => delete object[key],
        "Object.defineProperty(object, key, {})": (object, key) => Object.defineProperty(object, key, { value: 1 }),
        "({ [key]: value })": (object, key) => ({ [key]: 1 }),
        "Symbol.for(key)": (object, key) => { object.symbol = Symbol.for(key); },
      };
      const kept = [];
      // The long string and the key are variables of ask() alone, which has returned when the blocks are counted.
      function ask(way, index) {
        // Letters in an order that no other way has, so nothing has made a name of the text of this key.
        const long = Buffer.alloc(length, String.fromCharCode(97 + index) + "bcdefghijklmnopqrstuvwxyz").toString("latin1");
        const key = long.slice(1000, 1040 + index);
        // A Map asks for the hash of its key. That makes the key a flat string, which shares the characters of the
        // long one: as the collector counts, the key holds a part of them.
        new Map().set(key, 0);
        const report = { keyIsFlat: !isRope(key), keySharesTheLongString: estimateShallowMemoryUsageOf(key) > length / 100 };
        const object = {};
        ways[way](object, key);
        // An object that stays gets a property of the same text, which is made of other characters: the name of
        // that property is the string that the engine has for the text. The symbol is kept by itself, and its
        // description is its string.
        const text = Buffer.from(key).toString("latin1");
        const name = object.symbol ? object.symbol.description : Object.keys(JSON.parse('{"' + text + '":0}'))[0];
        report.nameIsTheText = name === text;
        const bytes = estimateShallowMemoryUsageOf(name);
        report.nameCountsNoMoreThanItsText = bytes <= estimateShallowMemoryUsageOf(text) || bytes;
        kept.push(object, name);
        return report;
      }
      // The engine keeps the last string that it has made the name of a property of, until it is asked for the name
      // of another string: here the string that the key had, with its share of the long one. A built-in function asks
      // for the name of its key however the code that calls it is compiled. A read or a store may not: compiled code
      // finds the name of a string in another way.
      const nameSomethingElse = index =>
        void Object.getOwnPropertyDescriptor({}, Buffer.from("no part of a long string " + index).toString("latin1"));
      const results = {};
      const blocksBefore = blocksOfLongStrings();
      Object.keys(ways).forEach((way, index) => {
        results[way] = ask(way, index);
        nameSomethingElse(index);
        results[way].blocksOfLongStringsLeft = blocksOfLongStrings() - blocksBefore;
      });
      results.kept = kept.length;
      return results;
    `;
    const asked = {
      keyIsFlat: true,
      keySharesTheLongString: true,
      nameIsTheText: true,
      nameCountsNoMoreThanItsText: true,
      blocksOfLongStringsLeft: 0,
    };
    expect(await evaluate(body)).toEqual({
      result: {
        "object[key] = value": asked,
        "object[key]": asked,
        "key in object": asked,
        "Object.getOwnPropertyDescriptor(object, key)": asked,
        "delete object[key]": asked,
        "Object.defineProperty(object, key, {})": asked,
        "({ [key]: value })": asked,
        "Symbol.for(key)": asked,
        kept: 16,
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // The cases from here on pin what had to stay the same.

  // Upstream now has 40 methods of Array, Number, Object, Promise, RegExp and String.prototype as rows of static
  // tables (fe29e6680e). A row is added to its object at the first read. The names of the rows are listed in front of
  // the names that the object was made with. Once a copy of the object has added every row that was left, the rows
  // are listed behind those names: first the ones that were read, in the order of the reads. Bun's fork still makes
  // the 40 with their object: each name is where it was before fe29e6680e, and a read of one of the 40 changes
  // nothing behind a copy either.
  test("the own keys of the built-ins keep their places, whatever a program has read", async () => {
    const list = (names: string) => names.trim().split(/\s+/);
    // The 40, in the order in which their object makes them.
    const methods = {
      Array: list("of isArray fromAsync"),
      Number: list("isInteger"),
      Object: list("hasOwn groupBy"),
      Promise: list("try"),
      RegExp: list("escape"),
      "String.prototype": list(`
        toString valueOf charAt charCodeAt codePointAt concat indexOf lastIndexOf replace replaceAll repeat padStart
        padEnd slice substr at toLowerCase toUpperCase localeCompare toLocaleLowerCase toLocaleUpperCase trim
        startsWith endsWith includes match search matchAll split normalize isWellFormed toWellFormed
      `),
    };
    // What Object.getOwnPropertyNames() lists where nothing was read. The members that were rows before too stand in
    // front, behind at most length and name: from, isFinite, getPrototypeOf, resolve, input, anchor and their
    // neighbours.
    const whenMade: Record<string, string[]> = {
      Array: list("from length name prototype of isArray fromAsync"),
      Number: list(`
        length name isFinite isNaN isSafeInteger prototype EPSILON MAX_VALUE MIN_VALUE MAX_SAFE_INTEGER
        MIN_SAFE_INTEGER NEGATIVE_INFINITY POSITIVE_INFINITY NaN parseInt parseFloat isInteger
      `),
      Object: list(`
        getPrototypeOf setPrototypeOf getOwnPropertyDescriptor getOwnPropertyDescriptors getOwnPropertyNames
        getOwnPropertySymbols keys defineProperty defineProperties create seal freeze preventExtensions isSealed
        isFrozen isExtensible is assign values entries fromEntries length name prototype hasOwn groupBy
      `),
      Promise: list(
        "length name resolve reject race all allSettled any withResolvers prototype try allKeyed allSettledKeyed",
      ),
      RegExp: list(
        "input $_ multiline $* lastMatch $& lastParen $+ leftContext $` rightContext $' " +
          "$1 $2 $3 $4 $5 $6 $7 $8 $9 length name prototype escape",
      ),
      "String.prototype": list(`
        length anchor big bold blink fixed fontcolor fontsize italics link small strike sub sup toString valueOf
        charAt charCodeAt codePointAt concat indexOf lastIndexOf replace replaceAll repeat padStart padEnd slice
        substr at substring toLowerCase toUpperCase localeCompare toLocaleLowerCase toLocaleUpperCase trim startsWith
        endsWith includes match search matchAll split normalize trimStart trimLeft trimEnd trimRight isWellFormed
        toWellFormed constructor
      `),
    };
    // The lists above have each of the 40.
    const found = Object.entries(methods).flatMap(([name, own]) =>
      own.filter(method => whenMade[name].includes(method)),
    );
    expect(found).toHaveLength(40);
    // A program that lists the names of each object, behind what `first` does with the object.
    const body = (first: string) => `
      const holders = { Array, Number, Object, Promise, RegExp, "String.prototype": String.prototype };
      const methods = ${JSON.stringify(methods)};
      const names = {};
      for (const name in holders) {
        const holder = holders[name];
        ${first}
        names[name] = Object.getOwnPropertyNames(holder);
      }
      return names;
    `;
    // The last method first, so that names in the order of the reads are in no order that the objects are made in.
    const read = `
      for (const method of methods[name].toReversed())
        if (typeof holder[method] !== "function") throw new Error(name + "." + method + " is no function");
    `;
    // The engine adds every row of an object before it walks the own properties for a copy: Object.entries() here,
    // Object.assign() and a spread alike.
    const copy = `Object.entries(holder);`;
    const [untouched, copied, readAndCopied] = await Promise.all([
      evaluate(body("")),
      evaluate(body(copy)),
      evaluate(body(read + copy)),
    ]);
    expect(untouched).toEqual({ result: whenMade, stderr: "", exitCode: 0 });
    // A copy adds the rows that the six had before too, behind the other names, in the order in which they were
    // first read. What Bun's own code has read of them by then is not what this pins, so the names behind a copy are
    // not written out: they are compared with those of a program that only copied. The copy must have moved names
    // of every object for that to mean anything: a read alone moves none, with the 40 as rows too.
    expect(copied).toEqual({ result: expect.any(Object), stderr: "", exitCode: 0 });
    const leftAsTheyWere = Object.keys(whenMade).filter(name => copied.result[name].join() === whenMade[name].join());
    expect(leftAsTheyWere).toEqual([]);
    expect(readAndCopied).toEqual(copied);
  });

  // Upstream makes a WebAssembly module without reading the bodies of its functions, and reports what is wrong in a
  // body when that function is first called: a body that does not validate, or the second of the two ways to catch
  // an exception, of which a module may have one (e780e1d628). Bun keeps that off, so neither module ever exists:
  // JSC::Options::useWasmIPIntLazyParsing.
  test("a WebAssembly module whose functions do not validate is a CompileError when it is compiled", async () => {
    const body = `
      ${wasm}
      ${modulesThatDoNotValidate}
      const results = {};
      const pending = [];
      for (const [label, bytes] of Object.entries({ invalid, mixed })) {
        const result = results[label] = { validates: WebAssembly.validate(bytes) };
        try {
          new WebAssembly.Module(bytes);
          result.module = "made";
        } catch (error) {
          result.module = said(error);
        }
        pending.push(Promise.allSettled([WebAssembly.compile(bytes), WebAssembly.instantiate(bytes, {})]).then(([compiled, instantiated]) => {
          result.compile = compiled.status === "rejected" ? said(compiled.reason) : "made";
          result.instantiate = instantiated.status === "rejected" ? said(instantiated.reason) : "made";
        }));
      }
      // What validates runs: the body that answers 42, and each way to catch an exception in a module of its own.
      results.valid = [fortyTwo, legacy, table].map(body => new WebAssembly.Instance(new WebAssembly.Module(moduleWith(body, body))).exports.f1());
      return Promise.all(pending).then(() => results);
    `;
    const refused = (message: string) => ({
      validates: false,
      module: message,
      compile: message,
      instantiate: message,
    });
    expect(await evaluate(body)).toEqual({
      result: {
        invalid: refused(
          "CompileError: WebAssembly.Module doesn't validate:  block with type: () -> [I32] returns: 1 but stack has: 0 values, in function at index 0",
        ),
        mixed: refused("CompileError: Module uses both legacy exceptions and try_table"),
        valid: [42, 1, 2],
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // The engine now keeps a name for a function that has none of its own, taken from the place that the function is
  // assigned to, for the debugger (cbae84d00b). It is in the one field that had the function's own name, with a flag,
  // and Bun's cache of bytecode writes that field in its own way, and reads it when something first asks for the
  // name. The name of a function, its text and its frame in a stack are the same from the cache as from the source,
  // and no assigned name shows in them.
  test("a function has the same name, text and stack frame from the bytecode cache as from the source", async () => {
    const frame = "const frame = here(); return frame;";
    using dir = tempDir("webkit-upgrade-bytecode-names", {
      "entry.js": `
        // The frame of the function that asks.
        const here = () => new Error("here").stack.split("\\n")[2].trim();
        const holder = {};
        function declared() { ${frame} }
        const viaVariable = function () { ${frame} };
        const arrow = () => { ${frame} };
        let later;
        later = function () { ${frame} };
        holder.assigned = function () { ${frame} };
        holder["computed key"] = function () { ${frame} };
        holder.arrow = () => { ${frame} };
        holder.async = async function () { ${frame} };
        holder.generator = function* () { const frame = here(); yield frame; };
        holder.inLiteral = { deep: function () { ${frame} } }.deep;
        holder.klass = class { constructor() { this.frame = here(); } };
        function Legacy() {}
        Legacy.prototype.method = function () { ${frame} };
        Legacy.make = function () { ${frame} };
        (function () { this.onThis = function () { ${frame} }; }).call(holder);
        exports.exported = function () { ${frame} };
        module.exports.other = () => { ${frame} };
        class Named {
          method() { ${frame} }
          static fixed() { ${frame} }
          get accessor() { ${frame} }
          field = function () { ${frame} };
        }
        // Each function, and a call of it.
        const functions = {
          declared: [declared, declared],
          viaVariable: [viaVariable, viaVariable],
          arrow: [arrow, arrow],
          later: [later, later],
          "holder.assigned": [holder.assigned, holder.assigned],
          'holder["computed key"]': [holder["computed key"], holder["computed key"]],
          "holder.arrow": [holder.arrow, holder.arrow],
          "holder.async": [holder.async, holder.async],
          "holder.generator": [holder.generator, () => holder.generator().next().value],
          "holder.inLiteral": [holder.inLiteral, holder.inLiteral],
          "holder.klass": [holder.klass, () => new holder.klass().frame],
          "Legacy.prototype.method": [Legacy.prototype.method, Legacy.prototype.method],
          "Legacy.make": [Legacy.make, Legacy.make],
          "holder.onThis": [holder.onThis, holder.onThis],
          "exports.exported": [exports.exported, exports.exported],
          "module.exports.other": [module.exports.other, module.exports.other],
          "Named.prototype.method": [Named.prototype.method, Named.prototype.method],
          "Named.fixed": [Named.fixed, Named.fixed],
          "accessor of Named": [Object.getOwnPropertyDescriptor(Named.prototype, "accessor").get, () => new Named().accessor],
          "field of Named": [new Named().field, new Named().field],
        };
        // What is asked of a function. The command line has the questions in their order, and each one is asked of
        // every function before the next one.
        const questions = {
          name: ([made]) => made.name,
          text: ([made]) => made.toString(),
          frame: ([, call]) => call(),
        };
        (async () => {
          const report = { name: [], text: [], frame: [] };
          for (const question of process.argv.slice(2)) {
            const answers = {};
            for (const [label, pair] of Object.entries(functions)) answers[label] = await questions[question](pair);
            report[question].push(answers);
          }
          console.log(JSON.stringify(report));
        })();
      `,
    });
    const cwd = String(dir);
    const built = await run(["build", "--bytecode", "--target=bun", "--outdir", "out", "entry.js"], { cwd });
    expect({ stderr: built.stderr, exitCode: built.exitCode }).toEqual({ stderr: "", exitCode: 0 });

    // The cache hands out the name of a function, and the place of its text, when something first asks for them.
    // Each question is the first one once: `name` and toString() of functions that have not run, and a stack.
    const orders = [
      ["name", "text", "frame", "name", "text"],
      ["text", "frame", "name"],
      ["frame", "name", "text"],
    ];
    const output = path.join("out", "entry.js");
    const env = { BUN_JSC_verboseDiskCache: "1" };
    const cached: Awaited<ReturnType<typeof run>>[] = [];
    for (const order of orders) cached.push(await run([output, ...order], { cwd, env }));
    // The same file without its bytecode.
    rmSync(path.join(cwd, output + ".jsc"));
    const parsed: Awaited<ReturnType<typeof run>>[] = [];
    for (const order of orders) parsed.push(await run([output, ...order], { cwd, env }));
    for (const { stderr } of cached) expect(stderr).toStartWith("[Disk Cache] Cache hit for sourceCode");
    for (const { stderr } of parsed) expect(stderr).toStartWith("[Disk Cache] Cache miss for sourceCode");

    // The name of each function, and its name in a stack.
    const named = (name: string, inStack = name) => [name, inStack];
    const unnamed = ["", "<anonymous>"];
    const expected: Record<string, string[]> = {
      declared: named("declared"),
      viaVariable: named("viaVariable"),
      arrow: named("arrow"),
      later: named("later"),
      "holder.assigned": unnamed,
      'holder["computed key"]': unnamed,
      "holder.arrow": unnamed,
      "holder.async": unnamed,
      "holder.generator": unnamed,
      "holder.inLiteral": named("deep"),
      "holder.klass": unnamed,
      "Legacy.prototype.method": unnamed,
      "Legacy.make": unnamed,
      "holder.onThis": unnamed,
      "exports.exported": unnamed,
      "module.exports.other": unnamed,
      "Named.prototype.method": named("method"),
      "Named.fixed": named("fixed"),
      "accessor of Named": named("get accessor", "accessor"),
      "field of Named": named("field"),
    };
    const column = (index: number) =>
      Object.fromEntries(Object.entries(expected).map(([label, pair]) => [label, pair[index]]));
    const [names, inStack] = [column(0), column(1)];
    const namesOf = ({ stdout, stderr }: { stdout: string; stderr: string }) => {
      // A run that printed no report shows what it said instead.
      if (!stdout.trim()) return { stderr };
      const { name, frame } = JSON.parse(stdout) as Record<string, Record<string, string>[]>;
      const stacks = frame.map(frames =>
        Object.fromEntries(
          Object.entries(frames).map(([label, text]) => [label, /^at (.*) \(/.exec(text)?.[1] ?? text]),
        ),
      );
      return { name, inStack: stacks };
    };
    expect(parsed.map(namesOf)).toEqual([
      // Once something has asked for `name`, a stack names a getter the way `name` does, with `get ` before it.
      { name: [names, names], inStack: [{ ...inStack, "accessor of Named": "get accessor" }] },
      { name: [names], inStack: [inStack] },
      { name: [names], inStack: [inStack] },
    ]);
    expect(cached.map(({ stdout, exitCode }) => ({ stdout, exitCode }))).toEqual(
      parsed.map(({ stdout }) => ({ stdout, exitCode: 0 })),
    );
    expect(parsed.map(({ exitCode }) => exitCode)).toEqual([0, 0, 0]);
  });

  // Every thread had a table of its own for the strings that name properties, and a registry of its own for the
  // symbols of Symbol.for(). The process has one of each now (fe29e6680e, 790787f643): a thread finds a name that
  // another one made, and may find it while the other one lets go of it. Three Workers and the main thread make the
  // same names and symbols at the same time, drop them and make them again.
  test("threads that make the same property names and registered symbols at once each read back what they stored", async () => {
    using dir = tempDir("webkit-upgrade-names-across-threads", {
      "main.cjs": `
        const rounds = 3;
        const count = 100;
        function work(tag) {
          let wrong = 0;
          let read = 0;
          for (let round = 0; round < rounds; round++) {
            const object = {};
            const symbols = [];
            for (let i = 0; i < count; i++) {
              object["k" + i] = tag + " " + i;
              // A name that is not Latin-1.
              object["\\u043a" + i] = i;
              const symbol = Symbol.for("s" + i);
              symbols.push(symbol);
              object[symbol] = tag + " " + -i;
            }
            for (let i = 0; i < count; i++) {
              const symbol = Symbol.for("s" + i);
              if (object["k" + i] !== tag + " " + i) wrong++;
              if (object["\\u043a" + i] !== i) wrong++;
              if (symbol !== symbols[i] || Symbol.keyFor(symbol) !== "s" + i || symbol.description !== "s" + i) wrong++;
              if (object[symbol] !== tag + " " + -i) wrong++;
              read += 4;
            }
            const keys = Object.keys(object);
            if (keys.length !== 2 * count || keys[0] !== "k0" || keys.at(-1) !== "\\u043a" + (count - 1)) wrong++;
            if (Object.getOwnPropertySymbols(object).length !== count) wrong++;
            if (JSON.parse(JSON.stringify(object))["k" + (count - 1)] !== tag + " " + (count - 1)) wrong++;
            // The names and the symbols of this round go here, while the other threads make and find the same ones.
            Bun.gc(true);
          }
          return { tag, wrong, read };
        }
        // The Workers are those of the Web API: with node:worker_threads, most of the time of this program would go
        // into loading that module in every thread.
        if (Bun.isMainThread) {
          const held = Array.from({ length: 50 }, (_, i) => Symbol.for("s" + i));
          const workers = [0, 1, 2].map(() => new Worker(__filename));
          const message = worker => new Promise((resolve, reject) => {
            worker.addEventListener("message", event => resolve(event.data), { once: true });
            worker.addEventListener("error", event => reject(new Error(event.message)), { once: true });
          });
          const exits = workers.map(worker => new Promise(resolve => worker.addEventListener("close", event => resolve(event.code), { once: true })));
          Promise.all(workers.map(message)).then(async () => {
            // Every Worker waits for its name, and works while this thread does.
            const results = workers.map(message);
            workers.forEach((worker, index) => worker.postMessage("worker " + index));
            const own = work("main");
            const report = { main: own, workers: await Promise.all(results), exits: await Promise.all(exits) };
            // The Workers and what they registered are gone.
            Bun.gc(true);
            report.heldAfterTheWorkers = held.every((symbol, i) => symbol === Symbol.for("s" + i) && Symbol.keyFor(symbol) === "s" + i);
            console.log(JSON.stringify(report));
          });
        } else {
          addEventListener("message", event => postMessage(work(event.data)), { once: true });
          postMessage("ready");
        }
      `,
    });
    const { stdout, stderr, exitCode } = await run(["main.cjs"], { cwd: String(dir) });
    const read = 3 * 100 * 4;
    expect({ result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode }).toEqual({
      result: {
        main: { tag: "main", wrong: 0, read },
        workers: [0, 1, 2].map(index => ({ tag: `worker ${index}`, wrong: 0, read })),
        exits: [0, 0, 0],
        heldAfterTheWorkers: true,
      },
      stderr: "",
      exitCode: 0,
    });
  });

  // The built-ins that are written in JavaScript keep their state under private names, and reach each other through
  // them. The names of the engine's own are in one table for all threads now, and Bun's are in one set for the
  // process (fe29e6680e). Two Workers and the main thread use such built-ins at the same time, and the symbols that
  // Bun registers by itself, in the registry that is one for the process as well (790787f643).
  test("built-ins that are written with private names give the same in a Worker as on the main thread", async () => {
    using dir = tempDir("webkit-upgrade-builtins-across-threads", {
      "main.cjs": `
        const { Worker, isMainThread, parentPort } = require("node:worker_threads");
        const { EventEmitter, once } = require("node:events");
        const { Readable, Transform, pipeline } = require("node:stream");
        const { inspect } = require("node:util");
        async function work() {
          const results = {};
          {
            const written = [];
            await new ReadableStream({
              start(controller) {
                for (const text of ["a", "b", "c"]) controller.enqueue(text);
                controller.close();
              },
            })
              .pipeThrough(new TransformStream({ transform(chunk, controller) { controller.enqueue(chunk.toUpperCase()); } }))
              .pipeTo(new WritableStream({ write(chunk) { written.push(chunk); } }));
            const [left, right] = new Response("tee").body.tee();
            results.webStreams = [written.join(""), await new Response(left).text(), await new Response(right).text(), await new Blob(["blob"]).stream().text()];
          }
          {
            const emitter = new EventEmitter();
            const seen = [];
            emitter.on("event", value => seen.push("on " + value));
            emitter.once("event", value => seen.push("once " + value));
            emitter.prependListener("event", value => seen.push("first " + value));
            const waited = once(emitter, "event");
            emitter.emit("event", 1);
            emitter.emit("event", 2);
            results.events = [seen.join(), (await waited)[0], emitter.listenerCount("event"), emitter.eventNames().join()];
          }
          {
            const chunks = [];
            const upper = new Transform({ transform(chunk, encoding, callback) { callback(null, String(chunk).toUpperCase()); } });
            upper.on("data", chunk => chunks.push(String(chunk)));
            await new Promise((resolve, reject) => pipeline(Readable.from(["x", "y", "z"]), upper, error => (error ? reject(error) : resolve())));
            const doubled = [];
            for await (const chunk of Readable.from([1, 2, 3]).map(value => value * 2)) doubled.push(chunk);
            results.nodeStreams = [chunks.join(""), doubled.join()];
          }
          {
            const yielded = [];
            for await (const value of (async function* () { yield* [1, 2, 3]; })()) yielded.push(value);
            const [settled] = await Promise.allSettled([Promise.reject(new Error("no"))]);
            results.engine = [yielded.join(), [...new Map([["k", 1]]).entries()].join(), [...new Set([3, 3, 4]).values()].join(), settled.status];
          }
          {
            // A symbol that Bun registers by itself is the one that Symbol.for() answers.
            const custom = Symbol.for("nodejs.util.inspect.custom");
            results.registered = [
              Buffer.prototype[custom] === Buffer.prototype.inspect,
              inspect.custom === custom,
              inspect({ [custom]: () => "custom" }),
              EventEmitter.captureRejectionSymbol === Symbol.for("nodejs.rejection"),
            ];
          }
          return results;
        }
        if (isMainThread) {
          const workers = [0, 1].map(() => new Worker(__filename));
          const message = worker => new Promise((resolve, reject) => { worker.once("message", resolve); worker.once("error", reject); });
          const exits = workers.map(worker => new Promise(resolve => worker.once("exit", resolve)));
          Promise.all(workers.map(message)).then(async () => {
            // Every Worker waits for this, and works while this thread does.
            const answers = workers.map(message);
            for (const worker of workers) worker.postMessage("go");
            const [main, ...others] = await Promise.all([work(), ...answers]);
            console.log(JSON.stringify({ main, workers: others, exits: await Promise.all(exits) }));
          });
        } else {
          parentPort.once("message", () => work().then(results => parentPort.postMessage(results)));
          parentPort.postMessage("ready");
        }
      `,
    });
    const { stdout, stderr, exitCode } = await run(["main.cjs"], { cwd: String(dir) });
    const results = {
      webStreams: ["ABC", "tee", "tee", "blob"],
      events: ["first 1,on 1,once 1,first 2,on 2", 1, 2, "event"],
      nodeStreams: ["XYZ", "2,4,6"],
      engine: ["1,2,3", "k,1", "3,4", "rejected"],
      registered: [true, true, "custom", true],
    };
    expect({ result: stdout.trim() ? JSON.parse(stdout) : undefined, stderr, exitCode }).toEqual({
      result: { main: results, workers: [results, results], exits: [0, 0] },
      stderr: "",
      exitCode: 0,
    });
  });

  // The registry of Symbol.for() holds no symbol alive: one that nothing else holds goes with the next collection,
  // and one that something holds stays the one that Symbol.for() answers. Upstream's registry for the whole process
  // frees the key as well (790787f643), which only the memory of a process shows. heapStats() counts the symbols
  // that are in the heap.
  test("the collector takes a registered symbol that nothing holds, and keeps one that something holds", async () => {
    const body = `
      const { heapStats } = require("bun:jsc");
      // The symbols in the heap, behind a full collection.
      const symbols = () => {
        Bun.gc(true);
        return heapStats().objectTypeCounts.symbol;
      };
      const held = [];
      // Each step is a call of its own: what a call leaves in its frame is no reference when the call is over.
      const hold = () => {
        for (let i = 0; i < 100; i++)
          held.push(Symbol.for("held " + i));
      };
      const drop = () => {
        let same = 0;
        for (let i = 0; i < 5000; i++)
          same += Symbol.for("dropped " + i) === Symbol.for("dropped " + i);
        return same;
      };
      const answered = () => {
        let same = 0;
        for (let i = 0; i < held.length; i++)
          same += held[i] === Symbol.for("held " + i) && Symbol.keyFor(held[i]) === "held " + i;
        return same;
      };
      const results = { before: symbols() };
      hold();
      results.same = drop();
      results.whileHeld = symbols() - results.before;
      results.answered = answered();
      held.length = 0;
      results.afterwards = symbols() - results.before;
      results.registersAgain = Symbol.keyFor(Symbol.for("dropped 0"));
      delete results.before;
      return results;
    `;
    expect(await evaluate(body)).toEqual({
      result: { same: 5000, whileHeld: 100, answered: 100, afterwards: 0, registersAgain: "dropped 0" },
      stderr: "",
      exitCode: 0,
    });
  });
});
