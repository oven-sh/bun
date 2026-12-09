"use strict";

/** This file is meant to be runnable in both Jest and Bun.
 *  `bunx jest jest-extended.test.js`
 */

const isBun = typeof Bun !== "undefined";
if (!isBun) {
  const extended = require("jest-extended");
  expect.extend(extended);
  test.todo = test;
}

const inspect = isBun ? Bun.inspect : require("util").inspect;

// https://jest-extended.jestcommunity.dev/docs/matchers/
describe("jest-extended", () => {
  test("pass()", () => {
    expect(expect().pass).toBeTypeOf("function");
    expect(() => expect("ignored value").not.pass()).toThrow("passes by .pass() assertion");
    expect(() => expect().not.pass("message here")).toThrow("message here");
    expect(() => expect().pass(1)).toThrow("Expected message to be a string for 'pass'.");
    expect().pass();
    expect().pass("message ignored");
  });

  test("fail()", () => {
    expect(expect().fail).toBeTypeOf("function");
    expect(() => expect("ignored value").fail("message here")).toThrow("message here");
    expect(() => expect().fail()).toThrow("fails by .fail() assertion");
    expect(() => expect().fail(1)).toThrow("Expected message to be a string for 'fail'.");
    expect().not.fail();
    expect().not.fail("message ignored");
  });

  describe("toBeEmpty()", () => {
    const values = [
      "",
      [],
      {},
      new Set(),
      new Map(),
      new String(),
      new Array(),
      new Uint8Array(),
      new Object(),
      Buffer.from(""),
      new Headers(),
      new URLSearchParams(),
      new FormData(),
      (function* () {})(),
    ];
    if (isBun) {
      const { join } = require("path");
      const { tmpdir } = require("os");
      const { mkdtempSync, writeFileSync } = require("fs");
      const tmpDir = mkdtempSync(join(tmpdir(), "jest-extended-"));
      const tmpFile = join(tmpDir, "empty.txt");
      values.push(Bun.file(tmpFile));
      writeFileSync(tmpFile, "");
    }
    for (const value of values) {
      test(label(value), () => {
        expect(value).toBeEmpty();
      });
    }
  });

  describe("not.toBeEmpty()", () => {
    const values = [
      " ",
      [""],
      [undefined],
      { "": "" },
      new Set([""]),
      new Map([["", ""]]),
      new String(" "),
      new Array(1),
      new Uint8Array(1),
      Buffer.from(" "),
      ...(isBun ? [Bun.file(__filename)] : []),
      new Headers({
        a: "b",
        c: "d",
      }),
      new URL("https://example.com?d=e&f=g").searchParams,
      (() => {
        var a = new FormData();
        a.append("a", "b");
        a.append("c", "d");
        return a;
      })(),
      (function* () {
        yield "123";
      })(),
    ];
    for (const value of values) {
      test(label(value), () => {
        expect(value).not.toBeEmpty();
      });
    }
  });

  // toBeOneOf('toSatisfy()')

  test("toBeOneOf()", () => {
    expect(1).toBeOneOf([1, 2, 3]);
    expect(2).toBeOneOf([1, 2, 3]);
    expect(3).toBeOneOf([1, 2, 3]);
    expect(4).not.toBeOneOf([1, 2, 3]);
    expect("a").toBeOneOf(["a", "b", "c"]);
    expect("b").toBeOneOf(["a", "b", "c"]);
    expect("c").toBeOneOf(["a", "b", "c"]);
    expect("d").not.toBeOneOf(["a", "b", "c"]);
    expect(true).toBeOneOf([true, false]);
    expect(false).toBeOneOf([true, false]);
    expect(null).toBeOneOf([null, undefined]);
    expect(undefined).toBeOneOf([null, undefined]);
    const abc = { c: 1 };
    expect({}).not.toBeOneOf([{ b: 1 }, []]);
    expect(abc).toBeOneOf([abc, {}]);
    expect({}).not.toBeOneOf([abc, { a: 1 }]);
    try {
      expect(0).toBeOneOf([1, 2]);
      expect.unreachable();
    } catch (e) {
      expect(e.message).not.toContain("unreachable");
      if (typeof Bun === "object") expect(Bun.inspect(e)).not.toBeEmpty(); // verify that logging it doesn't cause a crash
    }

    try {
      expect(1).not.toBeOneOf([1, 2]);
      expect.unreachable();
    } catch (e) {
      expect(e.message).not.toContain("unreachable");
      if (typeof Bun === "object") expect(Bun.inspect(e)).not.toBeEmpty(); // verify that logging it doesn't cause a crash
    }
  });

  test("toBeNil()", () => {
    expect(null).toBeNil();
    expect(undefined).toBeNil();
    expect(false).not.toBeNil();
    expect(0).not.toBeNil();
    expect("").not.toBeNil();
    expect([]).not.toBeNil();
    expect(true).not.toBeNil();
    expect({}).not.toBeNil();
  });

  test("toSatisfy()", () => {
    // Arrow functions
    const isOdd = value => value % 2 === 1;
    const hasLetterH = value => value.includes("H");

    expect(1).toSatisfy(isOdd);
    expect("Hello").toSatisfy(hasLetterH);

    // Function expressions
    function hasBunInAnArray(value) {
      return value.includes("bun");
    }

    expect(["bun", "cheese", "patty"]).toSatisfy(hasBunInAnArray);
    expect(["cheese", "patty"]).not.toSatisfy(hasBunInAnArray);

    // Inline functions
    expect([]).toSatisfy(value => value.length === 0);
    expect([]).not.toSatisfy(value => value.length > 0);

    // Some other types
    const fooIsBar = value => value?.foo === "bar";

    expect({ foo: "bar" }).toSatisfy(fooIsBar);
    expect({ foo: "bun" }).not.toSatisfy(fooIsBar);
    expect({ bar: "foo" }).not.toSatisfy(fooIsBar);

    // Test errors
    // @ts-expect-error
    expect(() =>
      expect(1).toSatisfy(() => {
        throw new Error("Bun!");
      }),
    ).toThrow("Bun!");
    // @ts-expect-error
    expect(() =>
      expect(1).not.toSatisfy(() => {
        throw new Error("Bun!");
      }),
    ).toThrow("Bun!");
  });

  test("expect.toSatisfy()", () => {
    const isOdd = value => value % 2 === 1;

    expect(3).toEqual(expect.toSatisfy(isOdd));
    expect(2).not.toEqual(expect.toSatisfy(isOdd));
    expect({ a: 3 }).toEqual({ a: expect.toSatisfy(isOdd) });
    expect({ a: 2 }).not.toEqual({ a: expect.toSatisfy(isOdd) });
    expect({ a: 2 }).toEqual({ a: expect.not.toSatisfy(isOdd) });
    expect({ a: 3 }).not.toEqual({ a: expect.not.toSatisfy(isOdd) });
    expect([1, 2]).toStrictEqual([expect.toSatisfy(isOdd), expect.not.toSatisfy(isOdd)]);
    expect({ a: 3, b: 1 }).toMatchObject({ a: expect.toSatisfy(isOdd) });
    expect([2, 3]).toContainEqual(expect.toSatisfy(isOdd));
    expect([2, 4]).not.toContainEqual(expect.toSatisfy(isOdd));

    const called = jest.fn();
    called(3);
    expect(called).toHaveBeenCalledWith(expect.toSatisfy(isOdd));
    expect(called).not.toHaveBeenCalledWith(expect.not.toSatisfy(isOdd));

    // The predicate gets the received value alone, and any truthy result counts.
    const predicate = jest.fn(() => "truthy");
    expect(7).toEqual(expect.toSatisfy(predicate, "message"));
    expect(predicate.mock.calls).toEqual([[7]]);
    expect(7).not.toEqual(expect.toSatisfy(() => 0));
    expect(7).not.toEqual(expect.toSatisfy(() => undefined));
    expect(7).toEqual(expect.not.toSatisfy(() => undefined));

    expect(() =>
      expect(1).toEqual(
        expect.toSatisfy(() => {
          throw new Error("Bun!");
        }),
      ),
    ).toThrow("Bun!");
  });

  if (isBun) {
    test("expect.toSatisfy() prints its arguments on one line", () => {
      const isOdd = value => value % 2 === 1;
      const messageOf = fn => {
        try {
          fn();
        } catch (e) {
          return Bun.stripANSI(e.message);
        }
      };

      expect(inspect(expect.toSatisfy(isOdd))).toBe("toSatisfy<[Function isOdd]>");
      expect(inspect(expect.toSatisfy(isOdd, "is odd"))).toBe('toSatisfy<[Function isOdd], "is odd">');
      expect(inspect(expect.not.toSatisfy(() => true))).toBe("not.toSatisfy<[Function anonymous]>");
      expect(messageOf(() => expect({ a: 2 }).toEqual({ a: expect.toSatisfy(isOdd, "is odd") }))).toContain(
        '-   "a": toSatisfy<[Function isOdd], "is odd">,\n+   "a": 2,\n',
      );
      expect({ a: expect.toSatisfy(isOdd) }).toMatchInlineSnapshot(`
        {
          "a": toSatisfy<[Function isOdd]>,
        }
      `);
    });

    test("expect.toSatisfy() needs a function", () => {
      for (const make of [() => expect.toSatisfy(), () => expect.toSatisfy(5), () => expect.not.toSatisfy("isOdd")]) {
        expect(make).toThrow("Expected a function");
      }
    });
  }

  // Array

  test("toBeArray()", () => {
    expect([]).toBeArray();
    expect([1, 2, 3, "🫓"]).toBeArray();
    expect(new Array()).toBeArray();
    expect(new Array(1, 2, 3)).toBeArray();
    expect({}).not.toBeArray();
    expect("🫓").not.toBeArray();
    expect(0).not.toBeArray();
    expect(true).not.toBeArray();
    expect(null).not.toBeArray();
  });

  test("toBeArrayOfSize()", () => {
    expect([]).toBeArrayOfSize(0);
    expect(new Array()).toBeArrayOfSize(0);
    expect([1, 2, 3, "🫓"]).toBeArrayOfSize(4);
    expect(new Array(1, 2, 3, "🫓")).toBeArrayOfSize(4);
    expect({}).not.toBeArrayOfSize(1);
    expect("").not.toBeArrayOfSize(1);
    expect(0).not.toBeArrayOfSize(1);
    // Array length can be up to 2^32-1, which exceeds i32 range.
    expect(new Array(3_000_000_000)).toBeArrayOfSize(3_000_000_000);
    expect(new Array(3_000_000_000)).not.toBeArrayOfSize(5);
    expect(new Array(2 ** 32 - 1)).toBeArrayOfSize(2 ** 32 - 1);
  });

  // test('toIncludeAllMembers()')
  // test('toIncludeAllPartialMembers()')
  // test('toIncludeAnyMembers()')
  // test('toIncludeSameMembers()')
  // test('toPartiallyContain()')
  // test('toSatisfyAll()')
  // test('toSatisfyAny()')
  // test('toBeInRange()')

  // Boolean

  test("toBeBoolean()", () => {
    expect(true).toBeBoolean();
    expect(false).toBeBoolean();
    expect(0).not.toBeBoolean();
    expect(1).not.toBeBoolean();
    expect("").not.toBeBoolean();
    expect({}).not.toBeBoolean();
  });

  test("toBeTrue()", () => {
    expect(true).toBeTrue();
    expect(false).not.toBeTrue();
    expect(0).not.toBeTrue();
    expect(1).not.toBeTrue();
    expect("").not.toBeTrue();
    expect({}).not.toBeTrue();
  });

  test("toBeFalse()", () => {
    expect(false).toBeFalse();
    expect(true).not.toBeFalse();
    expect(0).not.toBeFalse();
    expect(1).not.toBeFalse();
    expect("").not.toBeFalse();
    expect({}).not.toBeFalse();
  });

  // Date

  test("toBeDate()", () => {
    expect(new Date()).toBeDate();
    expect(new Date(0)).toBeDate();
    expect(new Date("2021-01-01")).toBeDate();
    expect("2021-01-01").not.toBeDate();
    expect({}).not.toBeDate();
    expect(null).not.toBeDate();
  });

  test("toBeValidDate()", () => {
    expect(new Date()).toBeValidDate();
    expect(new Date(-1)).toBeValidDate();
    expect("2021-01-01").not.toBeValidDate();
    expect({}).not.toBeValidDate();
    expect(null).not.toBeValidDate();
  });

  // expect("toBeAfter()")
  // expect("toBeBefore()")
  // expect("toBeAfterOrEqualTo()")
  // expect("toBeBeforeOrEqualTo()")
  // expect("toBeBetween()")

  // Function

  test("toBeFunction()", () => {
    expect(() => {}).toBeFunction();
    expect(function () {}).toBeFunction();
    expect(async function () {}).toBeFunction();
    expect(async () => {}).toBeFunction();
    expect(function* () {}).toBeFunction();
    expect(async function* () {}).toBeFunction();
    expect("").not.toBeFunction();
    expect({}).not.toBeFunction();
    expect(null).not.toBeFunction();
  });

  // expect('toThrowWithMessage()')

  // Mock

  // Number
  test("toBeNumber()", () => {
    expect(0).toBeNumber();
    expect(1).toBeNumber();
    expect(1.23).toBeNumber();
    expect(Infinity).toBeNumber();
    expect(-Infinity).toBeNumber();
    expect(NaN).toBeNumber();
    expect("").not.toBeNumber();
    expect({}).not.toBeNumber();
  });

  test("toBeFinite()", () => {
    expect(0).toBeFinite();
    expect(1).toBeFinite();
    expect(1.23).toBeFinite();
    expect(Infinity).not.toBeFinite();
    expect(-Infinity).not.toBeFinite();
    expect(NaN).not.toBeFinite();
    expect("").not.toBeFinite();
    expect({}).not.toBeFinite();
  });

  test("toBePositive()", () => {
    expect(1).toBePositive();
    expect(1.23).toBePositive();
    expect(Infinity).not.toBePositive();
    expect(0).not.toBePositive();
    expect(-Infinity).not.toBePositive();
    expect(NaN).not.toBePositive();
    expect("").not.toBePositive();
    expect({}).not.toBePositive();
  });

  test("toBeNegative()", () => {
    expect(-1).toBeNegative();
    expect(-1.23).toBeNegative();
    expect(-Infinity).not.toBeNegative();
    expect(0).not.toBeNegative();
    expect(Infinity).not.toBeNegative();
    expect(NaN).not.toBeNegative();
    expect("").not.toBeNegative();
    expect({}).not.toBeNegative();
  });

  test("toBeWithin()", () => {
    expect(0).toBeWithin(0, 1);
    expect(3.14).toBeWithin(3, 3.141);
    expect(-25).toBeWithin(-100, 0);
    expect(0).not.toBeWithin(1, 2);
    expect(3.14).not.toBeWithin(3.1, 3.14);
    expect(99).not.toBeWithin(99, 99);
    expect(100).not.toBeWithin(99, 100);
    expect(NaN).not.toBeWithin(0, 1);
    // expect("").not.toBeWithin(0, 1);
    expect({}).not.toBeWithin(0, 1);
    expect(Infinity).not.toBeWithin(-Infinity, Infinity);
  });

  test("toBeEven()", () => {
    expect(1).not.toBeEven();
    expect(2).toBeEven();
    expect(3).not.toBeEven();
    expect(3.1).not.toBeEven();
    expect(2.1).not.toBeEven();
    expect(4).toBeEven();
    expect(5).not.toBeEven();
    expect(6).toBeEven();
    expect(0).toBeEven();
    expect(-8).toBeEven();
    expect(-0).toBeEven();
    expect(NaN).not.toBeEven();
    expect([]).not.toBeEven();
    expect([1, 2]).not.toBeEven();
    expect({}).not.toBeEven();
    expect(() => {}).not.toBeEven();
    expect("").not.toBeEven();
    expect("string").not.toBeEven();
    expect(undefined).not.toBeEven();
    expect(Math.floor(Date.now() / 1000) * 2).toBeEven(); // Slight fuzz by using timestamp times 2
    expect(Math.floor(Date.now() / 1000) * 4 - 1).not.toBeEven();
    expect(4.0e1).toBeEven();
    expect(6.2e1).toBeEven();
    expect(6.3e1).not.toBeEven();
    expect(6.33e1).not.toBeEven();
    expect(3.3e-1).not.toBeEven(); //throw
    expect(0.3).not.toBeEven(); //throw
    expect(0.4).not.toBeEven();
    expect(1).not.toBeEven();
    expect(0).toBeEven();
    expect(2.0).toBeEven();
    expect(NaN).not.toBeEven();
    expect(2n).toBeEven(); // BigInt at this time not supported in jest-extended
    expect(3n).not.toBeEven();
    expect(9007199254740990).toBeEven(); // manual typical max safe -1 // not int?
    if (isBun) expect(9007199254740990n).toBeEven(); // manual typical max safe -1 as bigint
    expect(Number.MAX_SAFE_INTEGER - 1).toBeEven(); // not int?
    expect(Number.MAX_SAFE_INTEGER).not.toBeEven();
    if (isBun) {
      expect(BigInt(Number.MAX_SAFE_INTEGER) - 1n).toBeEven();
      expect(BigInt(Number.MIN_SAFE_INTEGER) + 1n).toBeEven();
    }
    expect(BigInt(Number.MAX_SAFE_INTEGER)).not.toBeEven();
    expect(BigInt(Number.MAX_VALUE - 1)).toBeEven();
    expect(Number.MIN_SAFE_INTEGER + 1).toBeEven(); // not int?
    expect(Number.MIN_SAFE_INTEGER).not.toBeEven();
    expect(BigInt(Number.MIN_SAFE_INTEGER)).not.toBeEven();
    expect(4 / Number.NEGATIVE_INFINITY).toBeEven(); // as in IEEE-754: + / -inf => neg zero
    expect(5 / Number.NEGATIVE_INFINITY).toBeEven();
    expect(-7 / Number.NEGATIVE_INFINITY).toBeEven(); // as in IEEE-754: - / -inf => zero
    expect(-8 / Number.NEGATIVE_INFINITY).toBeEven();
    if (typeof WebAssembly !== "undefined") {
      expect(new WebAssembly.Global({ value: "i32", mutable: false }, 4).value).toBeEven();
      expect(new WebAssembly.Global({ value: "i32", mutable: false }, 3).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "i32", mutable: true }, 2).value).toBeEven();
      expect(new WebAssembly.Global({ value: "i32", mutable: true }, 1).value).not.toBeEven();
      if (isBun) {
        expect(new WebAssembly.Global({ value: "i64", mutable: true }, -9223372036854775808n).value).toBeEven();
        expect(new WebAssembly.Global({ value: "i64", mutable: false }, -9223372036854775808n).value).toBeEven();
        expect(new WebAssembly.Global({ value: "i64", mutable: true }, 9223372036854775807n).value).not.toBeEven();
        expect(new WebAssembly.Global({ value: "i64", mutable: false }, 9223372036854775807n).value).not.toBeEven();
      }
      expect(new WebAssembly.Global({ value: "f32", mutable: true }, 42.0).value).toBeEven();
      expect(new WebAssembly.Global({ value: "f32", mutable: false }, 42.0).value).toBeEven();
      expect(new WebAssembly.Global({ value: "f64", mutable: true }, 42.0).value).toBeEven();
      expect(new WebAssembly.Global({ value: "f64", mutable: false }, 42.0).value).toBeEven();
      expect(new WebAssembly.Global({ value: "f32", mutable: true }, 43.0).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f32", mutable: false }, 43.0).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f64", mutable: true }, 43.0).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f64", mutable: false }, 43.0).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f32", mutable: true }, 4.3).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f32", mutable: false }, 4.3).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f64", mutable: true }, 4.3).value).not.toBeEven();
      expect(new WebAssembly.Global({ value: "f64", mutable: false }, 4.3).value).not.toBeEven();
      // did not seem to support SIMD v128 type yet (which is not in W3C specs for JS but is a valid global type)
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:false}, -170141183460469231731687303715884105728n).value).toBeEven();
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:true}, -170141183460469231731687303715884105728n).value).toBeEven();
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:true}, 170141183460469231731687303715884105727n).value).not.toBeEven();
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:false}, 170141183460469231731687303715884105727n).value).not.toBeEven();
      // FUTURE: with uintv128: expect(new WebAssembly.Global({value:'v128', mutable:false}, 340282366920938463463374607431768211456n).value).toThrow();
    }
  });

  test("toBeOdd()", () => {
    expect(1).toBeOdd();
    expect(2).not.toBeOdd();
    expect(3).toBeOdd();
    expect(3.1).not.toBeOdd();
    expect(2.1).not.toBeOdd();
    expect(4).not.toBeOdd();
    expect(5).toBeOdd();
    expect(6).not.toBeOdd();
    expect(0).not.toBeOdd();
    expect(-8).not.toBeOdd();
    expect(-0).not.toBeOdd();
    expect(NaN).not.toBeOdd();
    expect([]).not.toBeOdd();
    // SHOULD FAIL: expect([]).toBeOdd();
    expect([1, 2]).not.toBeOdd();
    expect({}).not.toBeOdd();
    expect(() => {}).not.toBeOdd();
    expect("").not.toBeOdd();
    expect("string").not.toBeOdd();
    expect(undefined).not.toBeOdd();
    expect(Math.floor(Date.now() / 1000) * 2 - 1).toBeOdd(); // Slight fuzz by using timestamp times 2
    expect(Math.floor(Date.now() / 1000) * 4 - 1).toBeOdd();
    expect(4.0e1).not.toBeOdd();
    expect(6.2e1).not.toBeOdd();
    expect(6.3e1).toBeOdd();
    expect(6.33e1).not.toBeOdd();
    expect(3.2e-3).not.toBeOdd();
    expect(0.3).not.toBeOdd();
    expect(0.4).not.toBeOdd();
    expect(1).toBeOdd();
    expect(0).not.toBeOdd();
    expect(2.0).not.toBeOdd();
    expect(NaN).not.toBeOdd();
    if (isBun) expect(2n).not.toBeOdd(); // BigInt at this time not supported in jest-extended
    if (isBun) expect(3n).toBeOdd();
    expect(9007199254740990).not.toBeOdd(); // manual typical max safe -1
    expect(9007199254740991).toBeOdd();
    if (isBun) expect(9007199254740990n).not.toBeOdd(); // manual typical max safe -1 as bigint
    if (isBun) expect(9007199254740991n).toBeOdd();
    expect(Number.MAX_SAFE_INTEGER - 1).not.toBeOdd();
    expect(Number.MAX_SAFE_INTEGER).toBeOdd();
    expect(BigInt(Number.MAX_SAFE_INTEGER) - 1n).not.toBeOdd();
    expect(BigInt(Number.MAX_SAFE_INTEGER)).toBeOdd();
    expect(Number.MIN_SAFE_INTEGER + 1).not.toBeOdd();
    expect(Number.MIN_SAFE_INTEGER).toBeOdd();
    expect(BigInt(Number.MIN_SAFE_INTEGER) + 1n).not.toBeOdd();
    expect(BigInt(Number.MIN_SAFE_INTEGER)).toBeOdd();
    expect(4 / Number.NEGATIVE_INFINITY).not.toBeOdd(); // in IEEE-754: + / -inf => neg zero
    expect(5 / Number.NEGATIVE_INFINITY).not.toBeOdd();
    expect(-7 / Number.NEGATIVE_INFINITY).not.toBeOdd(); // in IEEE-754: - / -inf => zero
    expect(-8 / Number.NEGATIVE_INFINITY).not.toBeOdd();
    if (typeof WebAssembly !== "undefined") {
      expect(new WebAssembly.Global({ value: "i32", mutable: false }, 4).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "i32", mutable: false }, 3).value).toBeOdd();
      expect(new WebAssembly.Global({ value: "i32", mutable: true }, 2).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "i32", mutable: true }, 1).value).toBeOdd();
      if (isBun) {
        expect(new WebAssembly.Global({ value: "i64", mutable: true }, -9223372036854775808n).value).not.toBeOdd();
        expect(new WebAssembly.Global({ value: "i64", mutable: false }, -9223372036854775808n).value).not.toBeOdd();
        expect(new WebAssembly.Global({ value: "i64", mutable: true }, 9223372036854775807n).value).toBeOdd();
        expect(new WebAssembly.Global({ value: "i64", mutable: false }, 9223372036854775807n).value).toBeOdd();
      }
      expect(new WebAssembly.Global({ value: "f32", mutable: true }, 42.0).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f32", mutable: false }, 42.0).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f64", mutable: true }, 42.0).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f64", mutable: false }, 42.0).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f32", mutable: true }, 43.0).value).toBeOdd();
      expect(new WebAssembly.Global({ value: "f32", mutable: false }, 43.0).value).toBeOdd();
      expect(new WebAssembly.Global({ value: "f64", mutable: true }, 43.0).value).toBeOdd();
      expect(new WebAssembly.Global({ value: "f64", mutable: false }, 43.0).value).toBeOdd();
      expect(new WebAssembly.Global({ value: "f32", mutable: true }, 4.3).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f32", mutable: false }, 4.3).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f64", mutable: true }, 4.3).value).not.toBeOdd();
      expect(new WebAssembly.Global({ value: "f64", mutable: false }, 4.3).value).not.toBeOdd();
      // did not seem to support SIMD v128 type yet
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:false}, 42).value).not.toBeOdd();
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:true}, 42).value).not.toBeOdd();
      // FUTURE: expect(new WebAssembly.Global({value:'v128', mutable:true}, 43).value).toBeOdd();
    }
  });

  test("toBeInteger()", () => {
    expect(0).toBeInteger();
    expect(1).toBeInteger();
    expect(1.23).not.toBeInteger();
    expect(Infinity).not.toBeInteger();
    expect(-Infinity).not.toBeInteger();
    expect(NaN).not.toBeInteger();
    expect("").not.toBeInteger();
    expect({}).not.toBeInteger();
  });

  // Object

  // test("toBeObject()")
  // test("toBeEmptyObject()")
  // test("toContainKey()")
  // test("toContainKeys()")
  // test("toContainAllKeys()")
  // test("toContainAnyKeys()")
  // test("toContainValue()")
  // test("toContainValues()")
  // test("toContainAllValues()")
  // test("toContainAnyValues()")
  // test("toContainEntry()")
  // test("toContainEntries()")
  // test("toContainAllEntries()")
  // test("toContainAnyEntries()")
  // test("toBeExtensible()")
  // test("toBeFrozen()")
  // test("toBeSealed()")

  // String

  test("toBeString()", () => {
    expect("").toBeString();
    expect("123").toBeString();
    expect(new String()).toBeString();
    expect(new String("123")).toBeString();
    expect(123).not.toBeString();
    expect({}).not.toBeString();
  });
  // test("toBeHexadecimal()")
  // test("toBeDateString()")
  // test("toEqualCaseInsensitive()")

  test("toStartWith()", () => {
    expect("123").toStartWith("1");
    expect("abc").toStartWith("abc");
    expect(" 123 ").toStartWith(" ");
    expect(" ").toStartWith("");
    expect("").toStartWith("");
    expect("bob").not.toStartWith("alice");
  });

  test("toEndWith()", () => {
    expect("123").toEndWith("3");
    expect("abc").toEndWith("abc");
    expect(" 123 ").toEndWith(" ");
    expect(" ").toEndWith("");
    expect("").toEndWith("");
    expect("bob").not.toEndWith("alice");
  });

  test("toInclude()", () => {
    expect("123").toInclude("1");
    expect("abc").toInclude("abc");
    expect(" 123 ").toInclude(" ");
    expect("").toInclude("");
    expect("bob").not.toInclude("alice");
  });

  test("toIncludeRepeated()", () => {
    // 0
    expect("a").toIncludeRepeated("b", 0);
    expect("b").not.toIncludeRepeated("b", 0);

    // 1
    expect("abc").toIncludeRepeated("a", 1);
    expect("abc").not.toIncludeRepeated("d", 1);

    // Any other number
    expect("abc abc abc").not.toIncludeRepeated("abc", 1);
    expect("abc abc abc").not.toIncludeRepeated("abc", 2);
    expect("abc abc abc").toIncludeRepeated("abc", 3);
    expect("abc abc abc").not.toIncludeRepeated("abc", 4);

    // Emojis/Unicode
    expect("😘🥳😤😘🥳").toIncludeRepeated("😘", 2);
    expect("😘🥳😤😘🥳").toIncludeRepeated("🥳", 2);
    expect("😘🥳😤😘🥳").not.toIncludeRepeated("😘", 3);
    expect("😘🥳😤😘🥳").not.toIncludeRepeated("😶‍🌫️", 1);

    // Empty string
    expect("").not.toIncludeRepeated("a", 1);

    // if toIncludeRepeated() is called with a empty string, it should throw an error or else it segfaults
    expect(() => expect("a").not.toIncludeRepeated("", 1)).toThrow();

    // Just to make sure it doesn't throw an error
    expect("").not.toIncludeRepeated("a", 1);
    expect("").not.toIncludeRepeated("😶‍🌫️", 1);

    // Expect them to throw an error
    const tstErr = y => {
      return expect("").toIncludeRepeated("a", y);
    };

    expect(() => tstErr(1.23)).toThrow();
    expect(() => tstErr(Infinity)).toThrow();
    expect(() => tstErr(NaN)).toThrow();
    expect(() => tstErr(-0)).toThrow(); // -0 and below (-1, -2, ...)
    expect(() => tstErr(null)).toThrow();
    expect(() => tstErr(undefined)).toThrow();
    expect(() => tstErr({})).toThrow();
  });

  // test("toIncludeMultiple()")
  test("toEqualIgnoringWhitespace()", () => {
    expect("hello world").toEqualIgnoringWhitespace("hello world");
    expect(" hello world ").toEqualIgnoringWhitespace("hello world");
    expect(" h e l l o w o r l d ").toEqualIgnoringWhitespace("hello world");
    expect("  hello\nworld  ").toEqualIgnoringWhitespace("hello\nworld");
    expect(`h
    e
    l
    l
    o`).toEqualIgnoringWhitespace("hello");
    expect(`Lorem ipsum dolor sit amet, consectetur adipiscing elit. Donec nec posuere felis. Aliquam tincidunt elit a nunc hendrerit maximus. Morbi semper tristique lectus, eget ullamcorper velit ullamcorper non. Aenean nibh augue, ultrices id ornare quis, eleifend id metus. Aliquam erat volutpat. Proin maximus, ligula at consequat venenatis, sapien odio auctor mi, sit amet placerat augue odio et orci. Vivamus tempus hendrerit tortor, et interdum est semper malesuada. Ut venenatis iaculis felis eget euismod. Suspendisse sed nisi eget massa fringilla rhoncus non quis enim. Mauris feugiat pellentesque justo, at sagittis augue sollicitudin vel. Pellentesque porttitor consequat mi nec varius. Praesent aliquet at justo nec finibus. Donec ut lorem eu ex dignissim pulvinar at sit amet sem. Ut fringilla sit amet dolor vitae convallis. Ut faucibus a purus sit amet fermentum.
    Sed sit amet tortor magna. Pellentesque laoreet lorem at pulvinar efficitur. Nulla dictum nibh ac gravida semper. Duis tempus elit in ipsum feugiat porttitor.`).toEqualIgnoringWhitespace(
      `Lorem ipsum dolor sit amet, consectetur adipiscing elit. Donec nec posuere felis. Aliquam tincidunt elit a nunc hendrerit maximus. Morbi semper tristique lectus, eget ullamcorper velit ullamcorper non. Aenean nibh augue, ultrices id ornare quis, eleifend id metus. Aliquam erat volutpat. Proin maximus, ligula at consequat venenatis, sapien odio auctor mi, sit amet placerat augue odio et orci. Vivamus tempus hendrerit tortor, et interdum est semper malesuada. Ut venenatis iaculis felis eget euismod. Suspendisse sed nisi eget massa fringilla rhoncus non quis enim. Mauris feugiat pellentesque justo, at sagittis augue sollicitudin vel. Pellentesque porttitor consequat mi nec varius. Praesent aliquet at justo nec finibus. Donec ut lorem eu ex dignissim pulvinar at sit amet sem. Ut fringilla sit amet dolor vitae convallis. Ut faucibus a purus sit amet fermentum. Sed sit amet tortor magna. Pellentesque laoreet lorem at pulvinar efficitur. Nulla dictum nibh ac gravida semper. Duis tempus elit in ipsum feugiat porttitor.`,
    );

    expect("hello world").not.toEqualIgnoringWhitespace("hello world!");
    expect(() => {
      expect({}).not.toEqualIgnoringWhitespace({});
    }).toThrow("requires argument to be a string");
  });

  // https://github.com/oven-sh/bun/issues/50312
  describe("string matchers compare UTF-16 code units", () => {
    // JavaScriptCore stores a literal in 8 bits per unit if every unit fits. What a Buffer decodes is in 16,
    // but for a single unit that fits in 8.
    const inEachWidth = text => [text, Buffer.from(text, "utf16le").toString("utf16le")];
    // Lone lead and trail surrogates, a pair, a reversed pair, U+FFFD, Latin-1, and a BMP letter beyond it.
    const texts = [
      ...["a", "ab", "ba", "é", "café", "ж", "aж", "\ufffd", "a\ufffdb", "\ud800", "\ud801", "\udc00"],
      ...["a\ud800b", "a\ud801b", "\ud800\udc00", "\udc00\ud800", "a\ud800\udc00b", "\ud800\ud800\udc00\udc00"],
    ].flatMap(inEachWidth);
    const whitespace = " \t\n\v\f\r";
    /** `expect(received)` if the matcher has to pass, `expect(received).not` if it has to fail. */
    const expectTo = (holds, received) => (holds ? expect(received) : expect(received).not);

    (isBun ? test : test.skip)("the texts are in both widths", () => {
      const { jscDescribe } = require("bun:jsc");
      const is8Bit = text => jscDescribe(text).includes("8Bit:(1)");
      expect(inEachWidth("café").map(is8Bit)).toEqual([true, false]);
      expect(texts.filter(is8Bit)).toEqual(["a", "a", "ab", "ba", "é", "é", "café"]);
    });

    test("a lone surrogate is not U+FFFD", () => {
      expect("a\ufffdb").not.toInclude("\ud800");
      expect("\ufffdb").not.toStartWith("\ud800");
      expect("a\ufffd").not.toEndWith("\ud800");
      expect("a\ufffdb").toIncludeRepeated("\ud800", 0);
      expect("a\ufffdb").not.toEqualIgnoringWhitespace("a\ud800b");
      expect(() => expect("a\ufffdb").toInclude("\ud800")).toThrow("toInclude");
      expect(() => expect("a\ud800b").not.toInclude("\ud800")).toThrow("toInclude");
    });

    test("toInclude(), toStartWith() and toEndWith() agree with String.prototype", () => {
      for (const received of texts) {
        for (const expected of ["", ...texts]) {
          expectTo(received.includes(expected), received).toInclude(expected);
          expectTo(received.startsWith(expected), received).toStartWith(expected);
          expectTo(received.endsWith(expected), received).toEndWith(expected);
        }
      }
    });

    test("toIncludeRepeated() counts like split()", () => {
      for (const text of texts) {
        for (const received of [text, text + text, text + "a" + text]) {
          for (const expected of texts) {
            const times = received.split(expected).length - 1;
            expect(received).toIncludeRepeated(expected, times);
            expect(received).not.toIncludeRepeated(expected, times + 1);
          }
        }
      }
      expect("\ud800\ud800\ud800").toIncludeRepeated("\ud800\ud800", 1);
      expect(() => expect("\ud800").toIncludeRepeated(inEachWidth("")[1], 1)).toThrow("non-empty string");
    });

    test("toEqualIgnoringWhitespace() agrees with ===", () => {
      for (const text of texts) {
        for (const received of inEachWidth(whitespace + text.split("").join(whitespace) + whitespace)) {
          for (const expected of texts) {
            expectTo(text === expected, received).toEqualIgnoringWhitespace(expected);
            expectTo(text === expected, expected).toEqualIgnoringWhitespace(received);
          }
        }
      }
    });
  });

  // Symbol

  test("toBeSymbol()", () => {
    expect(Symbol()).toBeSymbol();
    expect(Symbol("")).toBeSymbol();
    expect(Symbol.iterator).toBeSymbol();
    expect("").not.toBeSymbol();
    expect({}).not.toBeSymbol();
  });
});

/**
 * @param {string} value
 * @returns {string}
 */
function label(value) {
  switch (typeof value) {
    case "object":
      const string = inspect(value).replace(/\n/g, "");
      return string || '""';
    case "undefined":
      return "undefined";
    default:
      return JSON.stringify(value);
  }
}
