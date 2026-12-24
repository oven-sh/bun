import { expect, test } from "bun:test";
import { tempDir } from "harness";
import { join } from "node:path";
import * as CJSArrayLike from "./cjs-defineProperty-arraylike.cjs";
import * as CJS from "./cjs-defineProperty-fixture.cjs";
import * as Self from "./esm-defineProperty.test.ts";
// https://github.com/oven-sh/bun/issues/4432
test("defineProperty", () => {
  expect(CJS.a).toBe(1);
  expect(CJS.b).toBe(2);
  // non-enumerable getter/setter are not copied, matching node.js
  expect(CJS.c as number | undefined).toBe(undefined);

  // non-enumerable properties are not printed, matching node.js
  expect(Bun.inspect(CJS.default)).toBe(`{\n  b: 2,\n}`);
});
export const __esModule = true;
test("shows __esModule if it was exported", () => {
  expect(Bun.inspect(Self)).toBe(`Module {
  __esModule: true,
}`);
  expect(Object.getOwnPropertyNames(Self)).toContain("__esModule");
});

test.each([
  ["a Proxy", `new Proxy(target, {})`],
  ["a Proxy with a get trap", `new Proxy({ ok: 1, throws: 2 }, { get: (_, key) => target[key] })`],
  ["the global object of a node:vm context", `require("node:vm").runInNewContext("this", target)`],
])("an export of %s whose read throws is undefined", async (_, exported) => {
  using dir = tempDir("cjs-export-read-throws", {
    "a.cjs": `
      const target = { ok: 1, get throws() { throw new Error("read"); } };
      module.exports = ${exported};
    `,
  });
  const namespace = await import(join(String(dir), "a.cjs"));
  expect([namespace.ok, "throws" in namespace, namespace.throws]).toEqual([1, true, undefined]);
  expect(namespace.default.ok).toBe(1);
  expect(() => namespace.default.throws).toThrow("read");
});

test("a default export of a node:vm context whose read throws is undefined", async () => {
  using dir = tempDir("cjs-default-read-throws", {
    "a.cjs": `
      const target = { __esModule: true, ok: 1, get default() { throw new Error("read"); } };
      module.exports = require("node:vm").runInNewContext("this", target);
    `,
  });
  const namespace = await import(join(String(dir), "a.cjs"));
  expect([namespace.ok, "default" in namespace, namespace.default]).toEqual([1, true, undefined]);
});

test("arraylike", () => {
  expect(CJSArrayLike[0]).toBe(0);
  expect(CJSArrayLike[1]).toBe(1);
  expect(CJSArrayLike[2]).toBe(3);
  expect(CJSArrayLike[3]).toBe(4);
  expect(CJSArrayLike[4]).toBe(undefined);
  expect(CJSArrayLike).toHaveProperty("4");
  expect(Object.getOwnPropertyNames(CJSArrayLike)).not.toContain("__esModule");
  expect(Object.getOwnPropertyNames(CJSArrayLike.default)).not.toContain("__esModule");
  expect(Bun.inspect(CJSArrayLike)).toBe(`Module {
  "0": 0,
  "1": 1,
  "2": 3,
  "3": 4,
  "4": undefined,
  default: {
    "0": 0,
    "1": 1,
    "2": [Getter],
    "3": 4,
    "4": [Getter],
  },
}`);
});
