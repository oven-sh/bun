// What the engine's printers and comparisons make of static objects.
import assert from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import util from "node:util";
import v8 from "node:v8";

function attempt(f) {
  try {
    return f();
  } catch (e) {
    return [e.name, e.code, e.message].join(" ");
  }
}
console.log("run time");

// Iterators
{
  console.log(new Map([[1, 2]]).entries(), new Set([1]).values(), [1].values());
  console.log(util.inspect([new Map([[1, 2]]).keys(), new Set([1]).values(), [1].values(), (function* () {})()]));
}
// Generators
{
  console.log((function* () {})(), (async function* () {})());
}
// Arguments
{
  (function () {
    console.log(arguments, util.inspect(arguments), util.types.isArgumentsObject(arguments));
  })(1, 2);
}
// Cycles, and a change between two looks
{
  const a = { m: new Map() };
  a.a = a;
  a.m.set(a, a);
  a.l = [a];
  class K {
    constructor() {
      this.k = this;
    }
  }
  console.log(a, new K(), util.inspect(a), util.inspect(new K(), { showHidden: true }));
  const c = v8.deserialize(v8.serialize(a));
  console.log(c.a === c, util.isDeepStrictEqual(a, c));
  a.x = 1;
  delete a.l;
  a.m.clear();
  console.log(a);
}
// Settled promises
{
  console.log(util.inspect(Promise.resolve({ a: 1 })), Promise.resolve(4), Bun.peek(Promise.resolve(5)));
}
// Inside an object of the engine
{
  console.log(
    new CustomEvent("x", { detail: { a: [1, { b: 2 }], f() {} } }).detail,
    util.inspect(new MessageEvent("m", { data: { a: 1 } }).data),
  );
  console.log(new MessageEvent("m", { data: { a: [1, 2], m: new Map([[1, 2]]), f() {} } }));
}
// Assertions
{
  console.log(
    attempt(() => assert.strictEqual({ a: 1 }, { a: 2 })),
    attempt(() => assert.equal([1], [2])),
    attempt(() =>
      assert.throws(
        () => {
          throw new TypeError("x");
        },
        { message: "y" },
      ),
    ),
    attempt(() => assert.ifError({ a: 1 })),
    attempt(() =>
      assert.throws(
        () => {
          throw Object.assign(new TypeError("x"), { m: new Map([[1, 2]]) });
        },
        { m: new Map([[1, 3]]) },
      ),
    ),
  );
}
// What a failed one holds
{
  const a = { a: 1 },
    b = { a: 2 };
  try {
    assert.deepStrictEqual(a, b);
  } catch (e) {
    console.log(e.actual === a, e.expected === b, e instanceof assert.AssertionError, e instanceof Error);
  }
  const m = new RangeError("mine");
  try {
    assert.deepStrictEqual(a, b, m);
  } catch (e) {
    console.log(e === m);
  }
  try {
    assert.ok(false, m);
  } catch (e) {
    console.log(e === m);
  }
}
// Coded errors
{
  try {
    fs.readFileSync("/nope");
  } catch (e) {
    console.log(Object.keys(e), e.constructor === Error, Error.isError(e));
  }
  try {
    new URL("x");
  } catch (e) {
    console.log(e.code, e.input, e.message);
  }
  try {
    atob("*");
  } catch (e) {
    console.log(e.name, e.code, e instanceof DOMException);
  }
  try {
    Buffer.alloc(-1);
  } catch (e) {
    console.log(Object.keys(e), "" + e);
  }
  try {
    crypto.createHash("zz");
  } catch (e) {
    console.log(e.name, e.message);
  }
}
// Versions
{
  console.log(
    Object.keys(process.versions).length,
    typeof process.versions.v8,
    typeof process.versions.modules,
    process.isBun,
    process.release.name,
  );
}
// A closure beside a constructor that takes any receiver
{
  let text = "a";
  const self = {};
  const u = new URL("http://a/");
  Object.defineProperty(self, "a", { get: () => u, enumerable: true });
  new ReadableStream({
    type: "bytes",
    start(c) {
      try {
        c.enqueue(self);
      } catch (e) {
        text = "" + e;
      }
    },
  });
  console.log(text.slice(0, 9));
}
// Native code that asks for a function
{
  const fd = fs.openSync("/dev/null", "w");
  console.log(
    await new Promise(r => fs.write(fd, Buffer.from("abc"), (e, n) => r(n))),
    Bun.YAML.stringify({ a: 1, f() {} }),
  );
}
// A rejection that is handled a job later
{
  await new Response("").text();
  console.log(
    await Promise.resolve()
      .then(() => Promise.reject(1))
      .catch(x => x),
  );
}
// A timer that only the top level waits for
{
  await new Promise(r => setTimeout(r, 5).unref());
  console.log("ok");
}
