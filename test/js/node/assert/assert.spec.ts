import assert, { AssertionError } from "assert";
import { beforeEach, describe, expect, it } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

describe("assert(expr)", () => {
  // https://github.com/oven-sh/bun/issues/941
  it.each([true, 1, "foo"])(`assert(%p) does not throw`, expr => {
    expect(() => assert(expr)).not.toThrow();
  });

  it.each([false, 0, "", null, undefined])(`assert(%p) throws`, expr => {
    expect(() => assert(expr)).toThrow(AssertionError);
  });

  it("behaves like assert.ok (a distinct function since node 25)", () => {
    // node >= 25 builds the namespace from Assert.prototype, so assert !== assert.ok.
    expect(assert as Function).not.toBe(assert.ok);
    expect(() => assert.ok(1)).not.toThrow();
    expect(() => assert.ok(0)).toThrow(AssertionError);
  });
});

describe("assert.equal(actual, expected)", () => {
  it.each([
    ["foo", "foo"],
    [1, 1],
    [1, true],
    [0, ""],
    [0, false],
    [Symbol.for("foo"), Symbol.for("foo")],
  ])(`%p == %p`, (actual, expected) => {
    expect(() => assert.equal(actual, expected)).not.toThrow();
  });
  it.each([
    //
    ["foo", "bar"],
    [1, 0],
    [true, false],
    [{}, {}],
    [Symbol("foo"), Symbol("foo")],
    [new Error("oops"), new Error("oops")],
  ])("%p != %p", (actual, expected) => {
    expect(() => assert.equal(actual, expected)).toThrow(AssertionError);
  });
});

describe("assert.deepEqual(actual, expected)", () => {
  describe("error instances", () => {
    let e1: Error & Record<string, any>, e2: Error & Record<string, any>;

    beforeEach(() => {
      e1 = new Error("oops");
      e2 = new Error("oops");
    });

    it("errors with the same message and constructor are equal", () => {
      expect(() => assert.deepEqual(e1, e2)).not.toThrow();
    });

    it("errors with different messages are not equal", () => {
      e2.message = "nope";
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
    });

    it("errors with different constructors are not equal", () => {
      e2 = new TypeError("oops");
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
    });

    it("errors with different names are not equal", () => {
      e2.name = "SpecialError";
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
    });

    it("errors with different causes are not equal", () => {
      e1.cause = { property: "value" };
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
      e2.cause = { property: "another value" };
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
    });

    it("errors with the same cause are equal", () => {
      e1.cause = { property: "value" };
      e2.cause = { property: "value" };
      expect(() => assert.deepEqual(e1, e2)).not.toThrow();
    });

    it("adding different arbitrary properties makes errors unequal", () => {
      expect(() => assert.deepEqual(e1, e2)).not.toThrow();
      e1.a = 1;
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
      e2.a = 1;
      expect(() => assert.deepEqual(e1, e2)).not.toThrow();
      e2.a = { foo: "bar" };
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
      e1.a = { foo: "baz" };
      expect(() => assert.deepEqual(e1, e2)).toThrow(AssertionError);
    });
  });
});

it("the message of assert(expr) shows the code that ran", async () => {
  using dir = tempDir("assert-message", {
    "other.js": "other(1);",
    "main.js": `
      const vm = require("vm"), other = require.resolve("./other.js"), x = 0;
      const lib = { ok: (globalThis.assert = require("assert")).ok };
      for (const run of [
        () => vm.runInThisContext("assert(0 > 1)", { filename: other }),
        () => vm.compileFunction("assert(0 > 2)", [], { filename: other })(),
        () => eval("assert(0 > 3)\\n//# sourceURL=" + other),
        () => new (require("module"))("x")._compile("assert(0 > 4)", other),
        () => ((require("fs").readFileSync = () => "other(2);"), assert(0 > 5)),
        () => (0, lib.ok)(x),
        () => require("assert")(x),
        () => (0, assert)(x > 1),
      ]) {
        try {
          run();
        } catch (error) {
          console.log(error.message.split("\\n")[2].trim());
        }
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout.trim().split("\n")).toEqual([
    "assert(0 > 1)",
    "assert(0 > 2)",
    "assert(0 > 3)",
    "assert(0 > 4)",
    "assert(0 > 5)",
    "(x)",
    "(x)",
    "(x > 1)",
  ]);
  expect(exitCode).toBe(0);
});

it("the message of assert(expr) does not show the call of a function that returns what it returns", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `"use strict";
      const messages = new Set();
      function returns(value) { return assert(value > 5); }
      function calls(value) { assert(value > 5); }
      function run(value) {
        try { returns(value); } catch (error) { messages.add(error.message); }
        try { calls(value); } catch (error) { messages.add(error.message); }
      }
      run(1);
      for (let i = 0; i < 20_000; i++) run(6);
      run(1);
      console.log(JSON.stringify([...messages]));`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual([
    "false == true",
    "The expression evaluated to a falsy value:\n\n  assert(value > 5)\n",
  ]);
  expect(exitCode).toBe(0);
});
