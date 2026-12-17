// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.

// Tests adapted from https://github.com/nodejs/node/blob/main/test/parallel/test-util.js

import assert from "assert";
import { exposedInternals } from "bun:internal-for-testing";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, emptyProcessMaxRSS, isASAN, isDebug, runFixtureMaxRSS } from "harness";
import util from "util";
// const context = require('vm').runInNewContext; // TODO: Use a vm polyfill

const strictEqual = (...args) => {
  expect(args[0]).toStrictEqual(args[1]);
};

const deepStrictEqual = (...args) => {
  expect(args[0]).toEqual(args[1]);
};

// Tests adapted from https://github.com/nodejs/node/blob/main/test/parallel/test-util.js
describe("util", () => {
  it("toUSVString", () => {
    const strings = [
      // Lone high surrogate
      "ab\uD800",
      "ab\uD800c",
      // Lone low surrogate
      "\uDFFFab",
      "c\uDFFFab",
      // Well-formed
      "abc",
      "ab\uD83D\uDE04c",
    ];
    const outputs = ["ab�", "ab�c", "�ab", "c�ab", "abc", "ab😄c"];
    for (let i = 0; i < strings.length; i++) {
      expect(util.toUSVString(strings[i])).toBe(outputs[i]);
    }
  });
  it("inherits", () => {
    function Bar() {}
    Bar.prototype.bar = function () {};

    Wat.prototype.func = function () {
      return 43;
    };

    function Wat() {}

    expect(util.inherits(Wat, Bar)).toBeUndefined();
    expect(Wat.prototype.func).toBeDefined();
  });
  describe("isArray", () => {
    it("all cases", () => {
      strictEqual(util.isArray([]), true);
      strictEqual(util.isArray(Array()), true);
      strictEqual(util.isArray(new Array()), true);
      strictEqual(util.isArray(new Array(5)), true);
      strictEqual(util.isArray(new Array("with", "some", "entries")), true);
      // strictEqual(util.isArray(context('Array')()), true); unable to test due to dependency on context
      strictEqual(util.isArray({}), false);
      strictEqual(util.isArray({ push: function () {} }), false);
      strictEqual(util.isArray(/regexp/), false);
      strictEqual(util.isArray(new Error()), false);
      strictEqual(util.isArray(Object.create(Array.prototype)), false);
    });
  });
  describe("isRegExp", () => {
    it("all cases", () => {
      strictEqual(util.isRegExp(/regexp/), true);
      strictEqual(util.isRegExp(RegExp(), "foo"), true);
      strictEqual(util.isRegExp(new RegExp()), true);
      // strictEqual(util.isRegExp(context("RegExp")()), true); unable to test due to dependency on context
      strictEqual(util.isRegExp({}), false);
      strictEqual(util.isRegExp([]), false);
      strictEqual(util.isRegExp(new Date()), false);
      strictEqual(util.isRegExp(Object.create(RegExp.prototype)), false);
    });
  });
  describe("isDate", () => {
    it("all cases", () => {
      strictEqual(util.isDate(new Date()), true);
      strictEqual(util.isDate(new Date(0), "foo"), true);
      // strictEqual(util.isDate(new (context("Date"))()), true); unable to test due to dependency on context
      strictEqual(util.isDate(Date()), false);
      strictEqual(util.isDate({}), false);
      strictEqual(util.isDate([]), false);
      strictEqual(util.isDate(new Error()), false);
      strictEqual(util.isDate(Object.create(Date.prototype)), false);
    });
  });

  describe("isError", () => {
    it("all cases", () => {
      strictEqual(util.isError(new Error()), true);
      strictEqual(util.isError(new TypeError()), true);
      strictEqual(util.isError(new SyntaxError()), true);
      //   strictEqual(util.isError(new (context("Error"))()), true); unable to test due to dependency on context
      //   strictEqual(util.isError(new (context("TypeError"))()), true); unable to test due to dependency on context
      //   strictEqual(util.isError(new (context("SyntaxError"))()), true); unable to test due to dependency on context
      strictEqual(util.isError({}), false);
      strictEqual(util.isError({ name: "Error", message: "" }), false);
      strictEqual(util.isError([]), false);
      strictEqual(util.isError(Object.create(Error.prototype)), true);

      let err1 = {};
      err1.__proto__ = Error.prototype;
      strictEqual(util.isError(err1), true);

      let err2 = {};
      err2[Symbol.toStringTag] = "Error";
      strictEqual(util.isError(err2), true);

      let err3 = {};
      err3[Symbol.toStringTag] = "[object Error]";
      strictEqual(util.isError(err3), false);

      let err4 = {};
      err4.toString = () => "[object Error]";
      strictEqual(util.isError(err4), false);

      let err5 = {};
      err5.toString = () => "Error";
      strictEqual(util.isError(err5), false);

      class Error2 extends Error {}
      let err6 = new Error2();
      strictEqual(util.isError(err6), true);

      let err7 = {};
      err7.name = "Error";
      strictEqual(util.isError(err7), false);

      class Error3 extends Error2 {}
      let err8 = new Error3();
      strictEqual(util.isError(err8), true);
    });

    // These inputs used to segfault the process, so they run in a child.
    it.concurrent("handles revoked proxies and getPrototypeOf traps", async () => {
      const fixture = /* js */ `
        const { isError } = require("node:util");
        const attempt = fn => {
          try {
            return String(fn());
          } catch (e) {
            return "threw " + (e instanceof Error ? e.constructor.name + ": " + e.message : String(e));
          }
        };
        const { proxy: revoked, revoke } = Proxy.revocable({}, {});
        revoke();
        console.log("revoked:", attempt(() => isError(revoked)));
        console.log("throwing trap:", attempt(() => isError(new Proxy({}, { getPrototypeOf() { throw new Error("from trap"); } }))));
        const thrown = { from: "trap" };
        let caught;
        try {
          isError(new Proxy({}, { getPrototypeOf() { throw thrown; } }));
        } catch (e) {
          caught = e;
        }
        console.log("throwing trap rethrows the same value:", caught === thrown);
        console.log("null trap:", attempt(() => isError(new Proxy({}, { getPrototypeOf: () => null }))));
        console.log("Error.prototype trap:", attempt(() => isError(new Proxy({}, { getPrototypeOf: () => Error.prototype }))));
        console.log("proxy of an Error:", attempt(() => isError(new Proxy(new Error("x"), {}))));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe(
        [
          "revoked: threw TypeError: Proxy has already been revoked. No more operations are allowed to be performed on it",
          "throwing trap: threw Error: from trap",
          "throwing trap rethrows the same value: true",
          "null trap: false",
          "Error.prototype trap: true",
          "proxy of an Error: true",
          "",
        ].join("\n"),
      );
      expect(exitCode).toBe(0);
    });
  });

  describe("isObject", () => {
    it("all cases", () => {
      strictEqual(util.isObject({}), true);
      strictEqual(util.isObject([]), true);
      strictEqual(util.isObject(new Number(3)), true);
      strictEqual(util.isObject(Number(4)), false);
      strictEqual(util.isObject(1), false);
    });
  });

  describe("isPrimitive", () => {
    it("all cases", () => {
      strictEqual(util.isPrimitive({}), false);
      strictEqual(util.isPrimitive(new Error()), false);
      strictEqual(util.isPrimitive(new Date()), false);
      strictEqual(util.isPrimitive([]), false);
      strictEqual(util.isPrimitive(/regexp/), false);
      strictEqual(
        util.isPrimitive(function () {}),
        false,
      );
      strictEqual(util.isPrimitive(new Number(1)), false);
      strictEqual(util.isPrimitive(new String("bla")), false);
      strictEqual(util.isPrimitive(new Boolean(true)), false);
      strictEqual(util.isPrimitive(1), true);
      strictEqual(util.isPrimitive("bla"), true);
      strictEqual(util.isPrimitive(true), true);
      strictEqual(util.isPrimitive(undefined), true);
      strictEqual(util.isPrimitive(null), true);
      strictEqual(util.isPrimitive(Infinity), true);
      strictEqual(util.isPrimitive(NaN), true);
      strictEqual(util.isPrimitive(Symbol("symbol")), true);
    });
  });

  describe("isBuffer", () => {
    it("all cases", () => {
      strictEqual(util.isBuffer("foo"), false);
      strictEqual(util.isBuffer(Buffer.from("foo")), true);
    });
  });

  describe("_extend", () => {
    it("all cases", () => {
      deepStrictEqual(util._extend({ a: 1 }), { a: 1 });
      deepStrictEqual(util._extend({ a: 1 }, []), { a: 1 });
      deepStrictEqual(util._extend({ a: 1 }, null), { a: 1 });
      deepStrictEqual(util._extend({ a: 1 }, true), { a: 1 });
      deepStrictEqual(util._extend({ a: 1 }, false), { a: 1 });
      deepStrictEqual(util._extend({ a: 1 }, { b: 2 }), { a: 1, b: 2 });
      deepStrictEqual(util._extend({ a: 1, b: 2 }, { b: 3 }), { a: 1, b: 3 });
    });
  });

  describe("isBoolean", () => {
    it("all cases", () => {
      strictEqual(util.isBoolean(true), true);
      strictEqual(util.isBoolean(false), true);
      strictEqual(util.isBoolean("string"), false);
    });
  });

  describe("isNull", () => {
    it("all cases", () => {
      strictEqual(util.isNull(null), true);
      strictEqual(util.isNull(undefined), false);
      strictEqual(util.isNull(), false);
      strictEqual(util.isNull("string"), false);
    });
  });

  describe("isUndefined", () => {
    it("all cases", () => {
      strictEqual(util.isUndefined(undefined), true);
      strictEqual(util.isUndefined(), true);
      strictEqual(util.isUndefined(null), false);
      strictEqual(util.isUndefined("string"), false);
    });
  });

  describe("isNullOrUndefined", () => {
    it("all cases", () => {
      strictEqual(util.isNullOrUndefined(null), true);
      strictEqual(util.isNullOrUndefined(undefined), true);
      strictEqual(util.isNullOrUndefined(), true);
      strictEqual(util.isNullOrUndefined("string"), false);
    });
  });

  describe("isNumber", () => {
    it("all cases", () => {
      strictEqual(util.isNumber(42), true);
      strictEqual(util.isNumber(), false);
      strictEqual(util.isNumber("string"), false);
    });
  });

  describe("isString", () => {
    it("all cases", () => {
      strictEqual(util.isString("string"), true);
      strictEqual(util.isString(), false);
      strictEqual(util.isString(42), false);
    });
  });

  describe("isSymbol", () => {
    it("all cases", () => {
      strictEqual(util.isSymbol(Symbol()), true);
      strictEqual(util.isSymbol(), false);
      strictEqual(util.isSymbol("string"), false);
    });
  });

  describe("isFunction", () => {
    it("all cases", () => {
      strictEqual(
        util.isFunction(() => {}),
        true,
      );
      strictEqual(
        util.isFunction(function () {}),
        true,
      );
      strictEqual(util.isFunction(), false);
      strictEqual(util.isFunction("string"), false);
    });
  });

  describe("types.isNativeError", () => {
    it("all cases", () => {
      strictEqual(util.types.isNativeError(new Error()), true);
      strictEqual(util.types.isNativeError(new TypeError()), true);
      strictEqual(util.types.isNativeError(new SyntaxError()), true);
      // TODO: unable to test due to dependency on context
      //   strictEqual(util.types.isNativeError(new (context("Error"))()), true);
      //   strictEqual(util.types.isNativeError(new (context("TypeError"))()), true);
      //   strictEqual(
      //     util.types.isNativeError(new (context("SyntaxError"))()),
      //     true
      //   );
      strictEqual(util.types.isNativeError({}), false);
      strictEqual(util.types.isNativeError({ name: "Error", message: "" }), false);
      strictEqual(util.types.isNativeError([]), false);
      strictEqual(
        // FIXME: failing test
        util.types.isNativeError(Object.create(Error.prototype)),
        false,
      );
      //   strictEqual( // FIXME: failing test
      //     util.types.isNativeError(new errors.codes.ERR(.IPC_CHANNEL_CLOSED, )),
      //     true
      //   );
    });
  });

  //   describe("", () => {
  //     it("all cases", () => {
  //       strictEqual(util.toUSVString("string\ud801"), "string\ufffd"); // TODO: currently unsupported
  //     });
  //   });

  describe("TextEncoder", () => {
    // test/bun.js/text-encoder.test.js covers test cases for TextEncoder
    // here we test only if we use the same via util.TextEncoder
    it("is same as global TextEncoder", () => {
      expect(util.TextEncoder === globalThis.TextEncoder).toBe(true);
    });
  });

  describe("TextDecoder", () => {
    // test/bun.js/text-decoder.test.js covers test cases for TextDecoder
    // here we test only if we use the same via util.TextDecoder
    it("is same as global TextDecoder", () => {
      expect(util.TextDecoder === globalThis.TextDecoder).toBe(true);
    });
  });

  it("format", () => {
    expect(util.format("%s:%s", "foo")).toBe("foo:%s");
  });
  it("the first inspect does not call a replaced Function.prototype.bind", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const util = require("node:util");
         const original = Function.prototype.bind;
         let calls = 0;
         Function.prototype.bind = function (...args) {
           calls++;
           return original.apply(this, args);
         };
         util.inspect({ count: 1, list: [new Map([[1, 2]])], set: new Set([1]), error: new Error("made up") });
         Function.prototype.bind = original;
         console.log(calls);`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0\n", stderr: "", exitCode: 0 });
  });
  // Messages verified against the node v26.3.0 binary.
  const invalidArgType = message =>
    expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE", name: "TypeError", message });
  it("formatWithOptions and inspect.defaultOptions validate their options like Node", () => {
    function opts() {}
    // Arrays are allowed for formatWithOptions (kValidateObjectAllowArray), functions and null are not.
    expect(util.formatWithOptions([], "%s", 1)).toBe("1");
    expect(() => util.formatWithOptions(opts, "x")).toThrow(
      invalidArgType('The "inspectOptions" argument must be of type object. Received function opts'),
    );
    expect(() => util.formatWithOptions(null, "x")).toThrow(
      invalidArgType('The "inspectOptions" argument must be of type object. Received null'),
    );
    const saved = { ...util.inspect.defaultOptions };
    try {
      expect(() => (util.inspect.defaultOptions = opts)).toThrow(
        invalidArgType('The "options" argument must be of type object. Received function opts'),
      );
      expect(() => (util.inspect.defaultOptions = [])).toThrow(
        invalidArgType('The "options" argument must be of type object. Received an instance of Array'),
      );
      expect(() => (util.inspect.defaultOptions = { depth: 3 })).not.toThrow();
    } finally {
      util.inspect.defaultOptions = saved;
    }
    expect(() => util.stripVTControlCharacters(1)).toThrow(
      invalidArgType('The "str" argument must be of type string. Received type number (1)'),
    );
  });
  // Ported from the validateObject block of node's test/parallel/test-validators.js (v26.3.0).
  it("validateObject honors the kValidateObject* flags like Node", () => {
    const { validateObject, kValidateObjectAllowNullable, kValidateObjectAllowArray, kValidateObjectAllowFunction } =
      exposedInternals["internal/validators"];
    const err = expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE", name: "TypeError" });
    function fn() {}
    const allFlags = kValidateObjectAllowNullable | kValidateObjectAllowArray | kValidateObjectAllowFunction;

    validateObject({}, "foo");
    validateObject({ a: 42, b: "foo" }, "foo");
    for (const val of [undefined, null, true, false, 0, 0.0, 42, "", "string", [], fn]) {
      expect(() => validateObject(val, "foo")).toThrow(err);
    }

    validateObject(null, "foo", kValidateObjectAllowNullable);
    validateObject([], "foo", kValidateObjectAllowArray);
    validateObject(fn, "foo", kValidateObjectAllowFunction);
    for (const val of [{}, null, [], fn]) {
      expect(() => validateObject(val, "foo", allFlags)).not.toThrow();
    }

    // Each flag only admits its own kind of value.
    expect(() => validateObject(null, "foo", kValidateObjectAllowArray | kValidateObjectAllowFunction)).toThrow(
      invalidArgType('The "foo" argument must be of type object. Received null'),
    );
    expect(() => validateObject([], "foo", kValidateObjectAllowNullable | kValidateObjectAllowFunction)).toThrow(
      invalidArgType('The "foo" argument must be of type object. Received an instance of Array'),
    );
    expect(() => validateObject(fn, "foo", kValidateObjectAllowNullable | kValidateObjectAllowArray)).toThrow(
      invalidArgType('The "foo" argument must be of type object. Received function fn'),
    );
    expect(() => validateObject(undefined, "foo", allFlags)).toThrow(
      invalidArgType('The "foo" argument must be of type object. Received undefined'),
    );
    expect(() => validateObject("string", "foo", allFlags)).toThrow(
      invalidArgType("The \"foo\" argument must be of type object. Received type string ('string')"),
    );
  });

  it("formatWithOptions", () => {
    expect(util.formatWithOptions({ colors: true }, "%s:%s", "foo")).toBe("foo:%s");
    expect(util.formatWithOptions({ colors: true }, "wow(%o)", { obj: true })).toBe(
      "wow({ obj: \u001B[33mtrue\u001B[39m })",
    );
  });

  // styleText hex support, added in Node v26. Expectations verified against the
  // node v26.3.0 binary.
  describe("styleText hex colors", () => {
    const noValidate = { validateStream: false };

    it("parses 6-digit hex", () => {
      expect(util.styleText("#ffcc00", "test", noValidate)).toBe("\u001b[38;2;255;204;0mtest\u001b[39m");
      expect(util.styleText("#000000", "test", noValidate)).toBe("\u001b[38;2;0;0;0mtest\u001b[39m");
      expect(util.styleText("#ffffff", "test", noValidate)).toBe("\u001b[38;2;255;255;255mtest\u001b[39m");
    });

    it("is case-insensitive", () => {
      expect(util.styleText("#AABBCC", "test", noValidate)).toBe("\u001b[38;2;170;187;204mtest\u001b[39m");
      expect(util.styleText("#aAbBcC", "test", noValidate)).toBe("\u001b[38;2;170;187;204mtest\u001b[39m");
    });

    it("expands 3-digit shorthand", () => {
      expect(util.styleText("#fc0", "test", noValidate)).toBe("\u001b[38;2;255;204;0mtest\u001b[39m");
      expect(util.styleText("#000", "test", noValidate)).toBe("\u001b[38;2;0;0;0mtest\u001b[39m");
      expect(util.styleText("#FFF", "test", noValidate)).toBe("\u001b[38;2;255;255;255mtest\u001b[39m");
      expect(util.styleText("#abc", "test", noValidate)).toBe("\u001b[38;2;170;187;204mtest\u001b[39m");
    });

    it("combines hex with named formats", () => {
      expect(util.styleText(["bold", "#fc0"], "x", noValidate)).toBe(
        "\u001b[1m\u001b[38;2;255;204;0mx\u001b[39m\u001b[22m",
      );
      expect(util.styleText(["#fc0", "underline"], "x", noValidate)).toBe(
        "\u001b[38;2;255;204;0m\u001b[4mx\u001b[24m\u001b[39m",
      );
    });

    it("nests hex colors by reopening the outer color", () => {
      const inner = util.styleText("#0000ff", "inner", noValidate);
      expect(util.styleText("#ff0000", `before${inner}after`, noValidate)).toBe(
        "\u001b[38;2;255;0;0mbefore\u001b[38;2;0;0;255minner\u001b[38;2;255;0;0mafter\u001b[39m",
      );
    });

    it("treats `none` as a passthrough", () => {
      expect(util.styleText("none", "test", noValidate)).toBe("test");
      expect(util.styleText(["none", "#fc0"], "x", noValidate)).toBe("\u001b[38;2;255;204;0mx\u001b[39m");
    });

    for (const invalid of ["#gggggg", "#ff", "#ffff", "#fffff", "#fffffff", "#", "ffcc00"]) {
      it(`rejects ${invalid}`, () => {
        expect(() => util.styleText(invalid, "t", noValidate)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
        expect(() => util.styleText([invalid], "t", noValidate)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
      });
    }
  });

  it("multiplecolors", () => {
    const noValidate = { validateStream: false };
    expect(util.styleText(["bold", "red"], "test", noValidate)).toBe("\u001b[1m\u001b[31mtest\u001b[39m\u001b[22m");
    expect(util.styleText("bold", "test", noValidate)).toBe("\u001b[1mtest\u001b[22m");
    expect(util.styleText("red", "test", noValidate)).toBe("\u001b[31mtest\u001b[39m");
  });

  it("styleText", () => {
    [undefined, null, false, 5n, 5, Symbol(), () => {}, {}].forEach(invalidOption => {
      assert.throws(
        () => {
          util.styleText(invalidOption, "test");
        },
        {
          code: "ERR_INVALID_ARG_VALUE",
        },
      );
      assert.throws(
        () => {
          util.styleText("red", invalidOption);
        },
        {
          code: "ERR_INVALID_ARG_TYPE",
        },
      );
    });

    assert.throws(
      () => {
        util.styleText("invalid", "text");
      },
      {
        code: "ERR_INVALID_ARG_VALUE",
      },
    );

    assert.strictEqual(util.styleText("red", "test", { validateStream: false }), "\u001b[31mtest\u001b[39m");
  });

  // Expected values are from Node 26.
  describe("diff", () => {
    it("compares two strings by code unit", () => {
      expect(util.diff("12345678", "12!!5!7!")).toEqual([
        [0, "1"],
        [0, "2"],
        [1, "3"],
        [1, "4"],
        [-1, "!"],
        [-1, "!"],
        [0, "5"],
        [1, "6"],
        [-1, "!"],
        [0, "7"],
        [1, "8"],
        [-1, "!"],
      ]);
      expect(util.diff("", "a")).toEqual([[-1, "a"]]);
      expect(util.diff("a", "")).toEqual([[1, "a"]]);
      expect(util.diff("😀a", "😀b")).toEqual([
        [0, "\ud83d"],
        [0, "\ude00"],
        [1, "a"],
        [-1, "b"],
      ]);
    });

    it("compares two arrays of strings by item", () => {
      expect(util.diff(["1", "2", "3"], ["1", "3", "4"])).toEqual([
        [0, "1"],
        [1, "2"],
        [0, "3"],
        [-1, "4"],
      ]);
      expect(util.diff(["ab"], "ab")).toEqual([
        [1, "ab"],
        [-1, "a"],
        [-1, "b"],
      ]);
    });

    it("breaks ties as Node does where one side runs out before the other", () => {
      const operations = (actual, expected) => util.diff(actual, expected).map(([kind, value]) => kind + value);
      expect(operations("ab", "bcab")).toEqual(["-1b", "-1c", "0a", "0b"]);
      expect(operations("abcabba", "cbabac")).toEqual(["1a", "1b", "0c", "-1b", "0a", "0b", "1b", "0a", "-1c"]);
      expect(operations("aab", "bbbaaab")).toEqual(["-1b", "-1b", "-1b", "0a", "0a", "-1a", "0b"]);
      expect(operations("bbbaaab", "aab")).toEqual(["1b", "1b", "1b", "0a", "0a", "1a", "0b"]);
      expect(operations("aaaa", "aa")).toEqual(["0a", "0a", "1a", "1a"]);
      expect(util.diff([], ["a", "b"])).toEqual([
        [-1, "a"],
        [-1, "b"],
      ]);
      expect(util.diff(["a", "b"], [])).toEqual([
        [1, "a"],
        [1, "b"],
      ]);
    });

    it.concurrent("takes little memory for large inputs with many differences", async () => {
      // Keeping every diagonal of every level would take 512 MB for each of the last two calls.
      const fixture = `
        import util from "node:util";
        const lines = (length, name) => Array.from({ length }, (_, i) => name + i);
        const large = lines(8_000, "line");
        const edited = large.map((line, i) => (i % 80 ? line : "edited" + i));
        const counts = [
          util.diff(large, edited),
          util.diff(large, []),
          util.diff([], large),
        ].map(result => [1, 0, -1].map(kind => result.filter(entry => entry[0] === kind).length));
        process.stdout.write(JSON.stringify(counts));
      `;
      const [maxRSS, emptyMaxRSS] = await Promise.all([
        runFixtureMaxRSS(fixture, [
          [100, 7_900, 100],
          [8_000, 0, 0],
          [0, 0, 8_000],
        ]),
        emptyProcessMaxRSS(),
      ]);
      const megabytes = (maxRSS - emptyMaxRSS) / 1024 / 1024;
      expect(megabytes).toBeLessThan(isASAN || isDebug ? 200 : 100);
    });

    it.concurrent("takes little memory for inputs that have nothing in common", async () => {
      // The diagonals that a shortest path can use would take 400 MB.
      const fixture = `
        import util from "node:util";
        const lines = name => Array.from({ length: 10_000 }, (_, i) => name + i);
        const result = util.diff(lines("a"), lines("b"));
        process.stdout.write(JSON.stringify([result.length, result[0], result[9_999], result[10_000], result.at(-1)]));
      `;
      const [maxRSS, emptyMaxRSS] = await Promise.all([
        runFixtureMaxRSS(fixture, [20_000, [1, "a0"], [1, "a9999"], [-1, "b0"], [-1, "b9999"]]),
        emptyProcessMaxRSS(),
      ]);
      expect((maxRSS - emptyMaxRSS) / 1024 / 1024).toBeLessThan(isASAN || isDebug ? 200 : 100);
    });

    it("breaks ties in the same way after many differences", () => {
      const fill = (length, text) => Buffer.alloc(length, text).toString();
      const operations = util.diff(fill(200, "x") + "😀aab", fill(200, "y") + "😀bbbaaab").slice(400);
      expect(operations.map(([kind, value]) => kind + value)).toEqual(
        ["0\ud83d", "0\ude00", "-1b", "-1b", "-1b", "0a", "0a", "-1a", "0b"], //
      );
    });

    it("does not use Bun.diff or the global Map", async () => {
      const fixture = `
        Bun.diff.arrays = undefined;
        const { diff } = require("util");
        diff("a", "b");
        globalThis.Map = undefined;
        console.log(diff(Buffer.alloc(300, "a").toString(), Buffer.alloc(300, "b").toString()).length);
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stderr: "inherit" });
      expect(await proc.stdout.text()).toBe("600\n");
      expect(await proc.exited).toBe(0);
    });

    it("returns an empty array for the same value", () => {
      const lines = ["a"];
      expect(util.diff("abc", "abc")).toEqual([]);
      expect(util.diff(lines, lines)).toEqual([]);
      expect(util.diff(1, 1)).toEqual([]);
    });

    it("throws for anything but strings", () => {
      expect(() => util.diff(1, 2)).toThrow(
        expect.objectContaining({
          code: "ERR_INVALID_ARG_TYPE",
          message: 'The "actual" argument must be of type string. Received type number (1)',
        }),
      );
      expect(() => util.diff("a")).toThrow(
        expect.objectContaining({
          code: "ERR_INVALID_ARG_TYPE",
          message: 'The "expected" argument must be of type string. Received undefined',
        }),
      );
      expect(() => util.diff(["a", 1], ["a"])).toThrow(
        expect.objectContaining({
          code: "ERR_INVALID_ARG_TYPE",
          message: 'The "actual[1]" argument must be of type string. Received type number (1)',
        }),
      );
    });
  });

  describe("getCallSites", () => {
    it("restores Error state when stackTraceLimit is non-writable", () => {
      const desc = Object.getOwnPropertyDescriptor(Error, "stackTraceLimit");
      const savedPrepare = Error.prepareStackTrace;
      try {
        Object.defineProperty(Error, "stackTraceLimit", { value: 10, writable: false, configurable: true });
        const sites = util.getCallSites(5);
        expect(Array.isArray(sites)).toBe(true);
        // Critical invariant: a user-installed prepareStackTrace must not be leaked.
        expect(Error.prepareStackTrace).toBe(savedPrepare);
      } finally {
        Object.defineProperty(Error, "stackTraceLimit", desc);
        Error.prepareStackTrace = savedPrepare;
      }
    });

    it.concurrent("keeps honoring frameCount after many calls", async () => {
      // getCallSites assigns Error.stackTraceLimit from one site. Runs in a fresh process so
      // that the JIT state of that site starts cold.
      const fixture = `
        import util from "node:util";
        // try/finally keeps each call out of tail position, so every frame stays on the stack.
        function deep(n, k) { try { return n <= 0 ? util.getCallSites(k).length : deep(n - 1, k); } finally {} }
        const failures = [];
        for (let i = 0; i < 400 && failures.length === 0; i++) {
          const k = 1 + (i % 5);
          const got = deep(8, k);
          if (got !== k) failures.push({ call: i, frameCount: k, callSites: got });
        }
        process.stdout.write(JSON.stringify(failures));
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        // Without compiler threads getCallSites reaches the optimizing JIT at a fixed call.
        env: { ...bunEnv, BUN_JSC_useConcurrentJIT: "0" },
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("[]");
      expect(exitCode).toBe(0);
    });

    it("each frame has the node v26 shape", () => {
      const sites = util.getCallSites(3);
      expect(sites.length).toBeGreaterThan(0);
      expect(sites[0]).toEqual({
        functionName: expect.any(String),
        scriptId: expect.any(String),
        scriptName: expect.stringContaining("util.test.js"),
        lineNumber: expect.any(Number),
        columnNumber: expect.any(Number),
        column: sites[0].columnNumber,
      });
    });
  });

  describe("getSystemErrorName", () => {
    for (const item of ["test", {}, []]) {
      it(`throws when passing: ${item}`, () => {
        expect(() => util.getSystemErrorName(item)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
      });
    }

    for (const item of [0, 1, Infinity, -Infinity, NaN]) {
      it(`throws when passing: ${item}`, () => {
        expect(() => util.getSystemErrorName(item)).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
      });
    }

    it("reports a number that no int32 holds as it is", () => {
      expect(util.getSystemErrorName(-4294967297)).toBe("Unknown system error -4294967297");
      expect(util.getSystemErrorName(-2147483649)).toBe("Unknown system error -2147483649");
      expect(util.getSystemErrorName(Number.MIN_SAFE_INTEGER)).toBe("Unknown system error -9007199254740991");
    });

    it("reports -0 with its sign", () => {
      expect(() => util.getSystemErrorName(-0)).toThrow(
        'The value of "err" is out of range. It must be a negative integer. Received -0',
      );
    });

    // Batch all node lookups into a single subprocess instead of one per code (was 74 spawns).
    const negativeSpaceCodes = [];
    for (let i = -4095; i <= -4023; i++) negativeSpaceCodes.push(i);
    const proc = Bun.spawnSync({
      cmd: [
        "node",
        "-e",
        `const u = require('node:util');
         const map = [...u.getSystemErrorMap().entries()].map((v) => [v[0], v[1][0]]);
         const neg = {};
         for (const i of ${JSON.stringify(negativeSpaceCodes)}) neg[i] = u.getSystemErrorName(i);
         console.log(JSON.stringify({ map, neg }));`,
      ],
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (proc.exitCode !== 0) {
      throw new Error(`node subprocess exited ${proc.exitCode}: ${proc.stderr.toString()}`);
    }
    const nodeResults = JSON.parse(proc.stdout.toString());
    for (const [code, name] of nodeResults.map) {
      it(`getSystemErrorName(${code}) should be ${name}`, () => {
        expect(util.getSystemErrorName(code)).toBe(name);
      });
    }

    it("getSystemErrorName(-4096) should be unknown", () => {
      expect(util.getSystemErrorName(-4096)).toBe("Unknown system error -4096");
    });

    // these are the windows/fallback codes and they should match node in either returning the correct name or 'Unknown system error'.
    // eg on linux getSystemErrorName(-4034) should return unkown and not 'ERANGE' since errno defines it as -34 for that platform.
    for (const i of negativeSpaceCodes) {
      it(`negative space: getSystemErrorName(${i}) is correct`, () => {
        expect(util.getSystemErrorName(i)).toEqual(nodeResults.neg[i]);
      });
    }
  });
});

it("inspect() does not use isMapIterator and isSetIterator of the writable node:util/types", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const types = require("node:util/types");
        const calls = { isMapIterator: 0, isSetIterator: 0 };
        for (const name of Object.keys(calls)) {
          const original = types[name];
          types[name] = value => (calls[name]++, original(value));
        }
        // Loaded after the replacement.
        const { inspect } = require("node:util");
        const map = new Map([["a", 1]]);
        const set = new Set([1]);
        const inspected = [map.keys(), map.entries(), set.values(), set.entries(), { [Symbol.iterator]() {} }].map(v => inspect(v));
        console.log(JSON.stringify({ inspected, calls }));
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ out: JSON.parse(stdout.trim() || "null"), stderr: exitCode === 0 ? "" : stderr, exitCode }).toEqual({
    out: {
      inspected: [
        "[Map Iterator] { 'a' }",
        "[Map Entries] { [ 'a', 1 ] }",
        "[Set Iterator] { 1 }",
        "[Set Entries] { [ 1, 1 ] }",
        "{ Symbol(Symbol.iterator): [Function: [Symbol.iterator]] }",
      ],
      calls: { isMapIterator: 0, isSetIterator: 0 },
    },
    stderr: "",
    exitCode: 0,
  });
});

describe("util.parseEnv", () => {
  it("accepts a String object without crashing", () => {
    expect(util.parseEnv(new String("FOO=bar"))).toEqual({ FOO: "bar" });
  });

  it.each([
    [undefined, "undefined"],
    [null, "null"],
    [1, "type number (1)"],
    [{}, "an instance of Object"],
  ])("says what Node says of %p", (content, received) => {
    expect(() => util.parseEnv(content)).toThrow(
      expect.objectContaining({
        name: "TypeError",
        code: "ERR_INVALID_ARG_TYPE",
        message: `The "content" argument must be of type string. Received ${received}`,
      }),
    );
  });

  it("stores array-index keys as indexed properties", () => {
    // 4294967295 is 2^32 - 1, the first integer that is not an array index.
    const parsed = util.parseEnv("A=1\n0=zero\n2023=y\n4294967295=notidx\n");
    expect(parsed[0]).toBe("zero");
    expect(parsed["0"]).toBe("zero");
    expect(0 in parsed).toBe(true);
    expect(parsed[2023]).toBe("y");
    expect(parsed[4294967295]).toBe("notidx");
    expect(Object.getOwnPropertyDescriptor(parsed, "0")).toEqual({
      value: "zero",
      writable: true,
      enumerable: true,
      configurable: true,
    });
    // Index keys come first, in ascending order. The rest keep file order.
    expect(Object.entries(parsed)).toEqual([
      ["0", "zero"],
      ["2023", "y"],
      ["A", "1"],
      ["4294967295", "notidx"],
    ]);

    parsed[0] = "set";
    expect(parsed[0]).toBe("set");
    expect(JSON.parse(JSON.stringify(parsed))).toEqual({ 0: "set", 2023: "y", A: "1", 4294967295: "notidx" });
  });
});

describe("inspect of an error", () => {
  it("whose message has no string form", () => {
    const error = new Error();
    Object.defineProperty(error, "message", { value: Object.create(null) });
    expect(util.inspect(error)).toBe("[object Error]");
    const assigned = new Error("a");
    assigned.message = Symbol();
    expect(util.inspect(assigned)).toBe("[object Error]");
  });

  it("prints a long stack whose lines repeat without a period", () => {
    const error = new Error("a");
    error.stack = "Error: a\n" + Array.from({ length: 20_000 }, (_, i) => `    at ${i % 2 ? "a" : i}`).join("\n");
    expect(util.inspect(error)).toBe(error.stack);
  });

  it("counts a stack that is an object toward the depth", () => {
    let error = new Error("a");
    for (let i = 0; i < 1000; i++) error = Object.assign(new Error("a"), { stack: error });
    expect(util.inspect(error, { depth: 1 }).match(/Error: a/g)).toHaveLength(3);
  });
});

it("stripVTControlCharacters() removes what the pattern of Node.js matches", () => {
  const ansi =
    /\x1b\][\s\S]*?(?:\x07|\x1b\\|\x9c)|[\x1b\x9b][[\]()#;?]*(?:\d{1,4}(?:[;:]\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]/g;
  const texts = [];
  for (let code = 0; code < 0xa0; code++) {
    const [narrow, wide] = String.fromCharCode(code, code + 0x100);
    texts.push(`\x1b${narrow}1m`, `\x9b1${narrow}2m`, `\x1b]x${narrow}y`, `${wide}m\x1b${wide}m\x1b]x${wide}`);
  }
  for (const start of ["\x1b", "\x9b", "\x1b[?", "\x1b]", "\x9b]", "\ud800\x1b["]) {
    for (const middle of ["", ":", "1234", "12345", "1;;", "1:2;", "1;123456", "\x1b]"]) {
      for (const end of ["", "m!", "!", "\x07!", "\x1b\\!", "\x1b"]) texts.push(start + middle + end);
    }
  }
  expect(texts.filter(text => util.stripVTControlCharacters(text) !== text.replace(ansi, ""))).toEqual([]);
});

it("stripVTControlCharacters() takes linear time", () => {
  const text = Buffer.alloc(160_000, "\x1b]").toString();
  expect(util.stripVTControlCharacters("\x1b]0;title\x07" + text + "\x1b[0m")).toBe(text);
});

describe("inspect() names the class that made an object whose prototype is now null", () => {
  class A {}
  class B {}
  class ReturnsArgument {
    constructor(object) {
      return object;
    }
  }
  class AddsPrivateMethod extends ReturnsArgument {
    #method() {}
  }
  function makeDictionary(object) {
    // More than JSC's Structure::s_maxTransitionLength (128).
    for (let i = 0; i < 200; i++) object["k" + i] = i;
    return object;
  }

  it.each([
    ["many keys", "A", makeDictionary],
    ["many keys and an index", "A", object => (makeDictionary(object)[0] = 1)],
    ["many keys and a private method", "A", object => new AddsPrivateMethod(makeDictionary(object))],
    ["a deleted key", "A", object => (delete makeDictionary(object).k0, (object.z = 1))],
    [
      "a redefined key",
      "A",
      object => (Object.defineProperty(makeDictionary(object), "k0", { enumerable: false }).z = 1),
    ],
    // V8 forgets the class too.
    ["becoming a prototype", "Object", object => (Object.create(object), (object.z = 1))],
  ])("after %s", (_, name, change) => {
    const labels = [() => new A(), () => ({})].flatMap(make =>
      [null, B.prototype].map(between => {
        const object = Object.setPrototypeOf(make(), between);
        change(object);
        return util.inspect(Object.setPrototypeOf(object, null), { depth: -1 });
      }),
    );
    expect(labels).toEqual([name, name, "Object", "Object"].map(label => `[${label}: null prototype]`));
  });
});

describe("util.inspect", () => {
  it("does not line up the entries of a stack that is not a string", () => {
    const error = Object.assign(new Error(), { stack: [1, 2], other: [1, 2] });
    expect(util.inspect(error)).toBe("[Error\n    [\n      1,\n      2\n    ]] {\n  other: [ 1, 2 ]\n}");
  });
});

it.each([
  ["ERR_INVALID_ARG_TYPE", () => util.promisify(1)],
  ["ERR_OUT_OF_RANGE", () => util.getSystemErrorName(1)],
])("for-in over an %s only finds its code", (code, fail) => {
  const found = {};
  try {
    fail();
  } catch (error) {
    for (const key in error) found[key] = error[key];
  }
  expect(found).toEqual({ code });
});

it("inspect shows the start of a long array with holes", () => {
  const array = new Array(1000).fill(1, 1);
  delete array[2];
  expect(util.inspect(array, { maxArrayLength: 4 })).toBe(
    "[ <1 empty item>, 1, <1 empty item>, 1, ... 996 more items ]",
  );
  expect(util.inspect(new Array(1000).fill(1, 500), { maxArrayLength: 2 })).toBe(
    "[ <500 empty items>, 1, ... 499 more items ]",
  );
});
