import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

// Coverage for six fixes of upstream JavaScriptCore that Bun's fork picked ahead of the sync that contains them
// (oven-sh/WebKit#1237). Each case names its upstream commit. Without the fix, each gave a wrong answer or stopped
// the process: compiled iterators of a typed array that is out of bounds, Object.hasOwn() in a for-in loop over a
// string, a folded Object.keys() of a value that is no object, FTL code for the properties that a dictionary got
// later, join() of an array whose storage a toString() replaced, and instanceof in code of two realms.

async function run(cmd: string[], options: { env?: Record<string, string> } = {}) {
  await using proc = Bun.spawn({
    cmd: [bunExe(), ...cmd],
    env: { ...bunEnv, ...options.env },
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

describe.concurrent("upstream JavaScriptCore fixes picked ahead of the sync", () => {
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
});
