import { expect, test } from "bun:test";
import { token } from "./helper.mjs";
import m from "./subject.py";

test("Python starts afresh, in this realm", async () => {
  expect(m.bump()).toBe(1);
  expect(m.helper.token).toBe(token);
  expect(m.js.globalThis).toBe(globalThis);
  const values = m.evaluate("[], (), {}, set(), b'', add, TypeError(), later()");
  const classes = [Array, Array, Object, Set, Uint8Array, Function, TypeError, Promise];
  expect(values.map((value, i) => value instanceof classes[i])).not.toContain(false);
  expect(await values.at(-1)).toBe(3);
});
