import { expect, test } from "bun:test";
import vm from "node:vm";

// https://github.com/oven-sh/bun/issues/51336
test("Error.captureStackTrace in a node:vm context keeps the line with the name and the message", () => {
  const ctx = vm.createContext({});
  const stack = vm.runInContext('const e = new Error("m"); Error.captureStackTrace(e); e.stack', ctx);
  expect(stack.split("\n")[0]).toBe("Error: m");
});

// Jest's expect makes the error of a failed assertion this way, in the node:vm context of the test file.
test("an error that is captured below a matcher function in a node:vm context keeps its message", () => {
  const stack = vm.runInNewContext(`
    class JestAssertionError extends Error {}
    function throwingMatcher() {
      const error = new JestAssertionError("expect(received).toBe(expected)");
      Error.captureStackTrace(error, throwingMatcher);
      return error;
    }
    function testBody() { return throwingMatcher(); }
    testBody().stack`);
  expect(
    stack
      .split("\n")
      .slice(0, 2)
      .map(line => line.replace(/ \(.*\)$/, "")),
  ).toEqual(["Error: expect(received).toBe(expected)", "    at testBody"]);
});
