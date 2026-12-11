// https://github.com/oven-sh/bun/issues/49777
//
// Since 1.4.4 the `globalThis` of a node:vm context is a proxy cell in front of the global object. In a context made
// with vm.constants.DONT_CONTEXTIFY, Error.captureStackTrace(globalThis) put `stack` on the cell, where no read sees it.
import { expect, test } from "bun:test";
import { compileFunction, constants, createContext, runInContext, runInNewContext, Script } from "node:vm";

const capture = "Error.captureStackTrace(globalThis);";
const observe = `(() => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "stack");
  return { type: typeof globalThis.stack, bare: typeof stack, enumerable: descriptor?.enumerable, configurable: descriptor?.configurable };
})()`;
const newContext = () => createContext(constants.DONT_CONTEXTIFY);

test.each<[string, () => unknown]>([
  ["vm.runInContext()", () => runInContext(capture + observe, newContext())],
  ["vm.runInNewContext()", () => runInNewContext(capture + observe, constants.DONT_CONTEXTIFY)],
  ["vm.Script#runInContext()", () => new Script(capture + observe).runInContext(newContext())],
  ["vm.Script#runInNewContext()", () => new Script(capture + observe).runInNewContext(constants.DONT_CONTEXTIFY)],
  [
    "vm.compileFunction()",
    () => {
      const context = newContext();
      compileFunction(capture, [], { parsingContext: context })();
      return runInContext(observe, context);
    },
  ],
  [
    "a call from outside with the context as the target",
    () => {
      const context = newContext();
      Error.captureStackTrace(context);
      return runInContext(observe, context);
    },
  ],
])("Error.captureStackTrace(globalThis) installs .stack in a DONT_CONTEXTIFY context: %s", (_, run) => {
  expect(run()).toEqual({ type: "string", bare: "string", enumerable: false, configurable: true });
});
