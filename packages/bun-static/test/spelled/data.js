import assert from "node:assert";
import util from "node:util";
import { below, pick, report, text } from "../hosts/random.js";

const isWild = process.argv[3] === "wild";
const word = () =>
  text(
    pick(3, 6, 40),
    "ab",
    "c",
    " ",
    pick("'", "_", "$"),
    pick('"', "\n", "`", "1"),
    pick("\\", "\x01", "\x7f", isWild ? "é" : "e", isWild ? "\ud800" : "%"),
  );
const simple = () =>
  pick(below(9), below(1e5) / 8, -0, null, undefined, true, word(), BigInt(below(99)), NaN, "12.5px");
const some = (most, f) => Array.from({ length: below(most) }, f);
class Point {
  x = 1;
}
function value(depth) {
  const inner = () => value(depth - 1);
  // prettier-ignore
  switch (depth > 0 ? below(isWild ? 14 : 12) : 0) {
    case 2: case 3: return some(pick(3, 9), inner);
    case 4: case 5: return Object.fromEntries(some(5, () => [word(), inner()]));
    case 6: return some(pick(20, 130), below(2) ? () => below(pick(9, 9999)) : () => text(4, "ab"));
    case 7: return new Map(some(3, () => [below(9), inner()]));
    case 8: return new Set(some(9, simple));
    case 9: return pick(new Date(below(1e7)), /a/g, Buffer.alloc(below(60), below(99)));
    case 10: return Object.assign(Object.create(null), { a: inner() });
    case 12: return pick(new Point(), [1, , 2], new Uint8Array(2), new Date(NaN), Object.assign([1], { a: 1 }), Object(1));
    case 13: { const o = { a: inner() }; o.b = [o]; return o; }
  }
  return simple();
}
for (let i = 0; i < 300; i++) {
  const x = value(below(6));
  report("inspect", () => [
    util.inspect(x),
    util.inspect(x, { depth: pick(null, 0, 4, -1), breakLength: pick(Infinity, 30) }),
    util.inspect(x, false, 1),
  ]);
  report("primitives", () =>
    util.format(text(6, "%s", "%d", "%i", "%f", "%o", "%O", "%c", "%%", "%", "a"), ...some(4, simple)),
  );
  report("objects", () => util.format(pick("%s", "%O", "%j", "", 1), isWild || !Buffer.isBuffer(x) ? x : 1, x));
  const small = () =>
    pick(
      [below(2)],
      { a: below(2), b: [1] },
      { b: [1], a: 1 },
      { c: 1, a: 1 },
      {},
      new Set([below(2)]),
      new Map([[below(2), [below(2)]]]),
      new Date(below(2)),
      Buffer.of(below(2)),
      isWild ? value(1) : -0,
      0,
    );
  for (let k = 0; k < 9; k++) {
    const [a, b] = [small(), small()];
    report(`equal ${util.inspect([a, b])}`, () =>
      util.isDeepStrictEqual(a, b)
        ? [assert.deepStrictEqual(a, b), Bun.deepEquals(a, b)]
        : assert.notDeepStrictEqual(a, b),
    );
  }
  const thrower = () => JSON.parse(isWild && below(2) ? "1" : "{");
  report("throws", () => assert.throws(thrower, pick(SyntaxError, /JSON/, Error, isWild ? RangeError : Error)));
  report("asserts", () => [
    assert.equal(i, `${i}`),
    assert.notEqual([], null),
    assert.ifError(null),
    assert.match("abc", isWild ? /d/ : /b/),
    assert.strict(1),
    assert.strict.equal(i, i),
    assert.doesNotThrow(word),
  ]);
  report("styles", () => [
    util.stripVTControlCharacters(
      text(6, "\x1b[1;31m", "\x1b[m", "a", isWild ? pick("\x1b[", "\x1b[2J", "\x1b[12345m") : "m"),
    ),
    util.styleText("red", "a"),
    util.styleText(["bold", "blue"], word(), { validateStream: false }),
  ]);
  report("legacy", () => [
    util.isArray(x),
    util._extend({ a: 1 }, { b: i, c: 2 }),
    util.toUSVString(word()),
    util.getSystemErrorName(-1 - below(isWild ? 140 : 2)),
    util.debuglog("none")("a"),
  ]);
  const options = {
    file: { type: "string", short: "f" },
    all: { type: "boolean", short: "a", multiple: true },
    n: { type: "string", default: "1" },
  };
  const args = some(5, () =>
    pick(
      "-a",
      "-aa",
      "-fx",
      "-afx",
      "--file=a=b",
      "--n=",
      "x",
      "-",
      "--",
      "--all",
      i & 1 || isWild ? pick("-f", "-af", "--n", "-z", "--all=1", "--no") : "y",
    ),
  );
  report(`parse ${args}`, () =>
    util.parseArgs({ args, options, strict: !(i & 1), allowPositionals: true, tokens: !below(2) }),
  );
}
const t = util.types;
for (const x of [
  {},
  [],
  async () => {},
  function* () {},
  value,
  new Map().keys(),
  new Set().keys(),
  new Float64Array(1),
  Object(1),
  (function* () {})(),
  1,
  (function () {
    return arguments;
  })(),
])
  report("types", () =>
    [
      t.isProxy(x),
      t.isAsyncFunction(x),
      t.isGeneratorFunction(x),
      t.isGeneratorObject(x),
      t.isMapIterator(x),
      t.isSetIterator(x),
      t.isFloat64Array(x),
      t.isNumberObject(x),
      t.isArgumentsObject(x),
      t.isWeakMap(x),
      t.isKeyObject(x),
    ].map(Number),
  );
