import assert from "node:assert";
import { isDeepStrictEqual } from "node:util";
import { checkpoint, log } from "../system/common.js";

class Point {
  x = 1;
}
const symbol = Symbol("s");
function circle(...others) {
  const o = { others };
  return (o.self = o);
}
// prettier-ignore
const values = () => [0, -0, 1, "1", NaN, null, undefined, 1n, "a\nb\nc", "a\nx\nc", "a long text with a small change", "a long text with a small chance",
  {}, { x: 1 }, { x: "1" }, { x: undefined }, { [symbol]: 1 }, new Point(), Object.create(null), [], [1], [, 1], [undefined, 1], Object.assign([1], { x: 1 }),
  new Date(1), new Date(2), /a/, /a/g, new Set([1, {}]), new Set([{}, 1]), new Set([{ x: 1 }, 1]), new Map([[{}, 1]]), new Map([[{}, 2]]), new Map([[1, 1]]),
  new Set([{}, { x: 1 }]), new Set([{}, {}]), new Map([[{}, 1], [[], 2]]), new Map([[{}, 1], [{}, 1]]), new Map([[{}, 1], [{}, 2]]),
  Buffer.from("a"), new Uint8Array([97]), new Float64Array([0]), new Float64Array([-0]), new ArrayBuffer(1), new ArrayBuffer(2), Object(1), Object(true),
  circle(), circle(1), Array.from({ length: 40 }, (_, n) => n), Array.from({ length: 40 }, (_, n) => n % 39)];
const errors = () => [
  new Error("a"),
  new Error("b"),
  new Error(""),
  new Error(),
  Object.defineProperty(new Error(), "message", { get: () => "a" }),
  new TypeError("a"),
  new Error("a", { cause: 1 }),
  new AggregateError([1], "a"),
];

for (const a of [...values(), ...errors()])
  for (const compare of [
    isDeepStrictEqual,
    Bun.deepEquals,
    (a, b) => a?.constructor === b?.constructor && Bun.deepEquals(a, b, true),
  ])
    log([...values(), ...errors()].map(b => +compare(a, b)).join(""));

function attempt(f) {
  try {
    return (f(), "holds");
  } catch (error) {
    const { message, code, operator, generatedMessage } = error;
    return [
      error instanceof assert.AssertionError,
      error.name,
      message,
      code,
      operator,
      generatedMessage,
      Object.keys(error),
    ];
  }
}
const [list, others] = [values(), values()];
for (const name of ["strictEqual", "notStrictEqual", "deepEqual", "deepStrictEqual", "notDeepStrictEqual"]) {
  if (name === "deepEqual") checkpoint();
  for (let n = 1; n < list.length; n++)
    for (const other of others.slice(n - 1, n + 1))
      log(
        name,
        n,
        attempt(() => assert[name](list[n], other)),
      );
}
const fail = () => assert.fail(new RangeError("too far"));
for (const f of [
  () => assert(0),
  () => assert.ok(false, "a message"),
  () => assert.strict(null),
  () => assert.strict.equal(1, "1"),
  () => assert.equal(1, 2),
  () => assert.fail(),
  () => assert.match("a", /b/),
  () => assert.ifError("a"),
  () => assert.throws(() => {}),
  () => assert.throws(fail, TypeError),
  () => assert.throws(fail, /near/),
  () => assert.throws(fail, { name: "RangeError", message: "near" }),
  () => assert.doesNotThrow(fail),
])
  log(attempt(f));
await assert.rejects(async () => {}).catch(error => log(error.message));
