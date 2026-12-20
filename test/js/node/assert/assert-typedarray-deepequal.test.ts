import assert from "assert";
import { describe, expect, test } from "bun:test";
import { isASAN, isDebug, runFixtureMaxRSS } from "harness";

function makeBlock(f: Function, ...args: any[]) {
  return function () {
    return f.apply(this, args);
  };
}

describe("TypedArray deepEqual", () => {
  describe("equalArrayPairs", () => {
    const equalArrayPairs = [
      [new Uint8Array(1e5), new Uint8Array(1e5)],
      [new Uint16Array(1e5), new Uint16Array(1e5)],
      [new Uint32Array(1e5), new Uint32Array(1e5)],
      [new Uint8ClampedArray(1e5), new Uint8ClampedArray(1e5)],
      [new Int8Array(1e5), new Int8Array(1e5)],
      [new Int16Array(1e5), new Int16Array(1e5)],
      [new Int32Array(1e5), new Int32Array(1e5)],
      [new Float32Array(1e5), new Float32Array(1e5)],
      [new Float64Array(1e5), new Float64Array(1e5)],
      [new Float32Array([+0.0]), new Float32Array([+0.0])],
      [new Uint8Array([1, 2, 3, 4]).subarray(1), new Uint8Array([2, 3, 4])],
      [new Uint16Array([1, 2, 3, 4]).subarray(1), new Uint16Array([2, 3, 4])],
      [new Uint32Array([1, 2, 3, 4]).subarray(1, 3), new Uint32Array([2, 3])],
      [new ArrayBuffer(3), new ArrayBuffer(3)],
      [new SharedArrayBuffer(3), new SharedArrayBuffer(3)],
    ];

    for (const arrayPair of equalArrayPairs) {
      test(`${arrayPair[0].constructor.name} should equal`, () => {
        assert.deepEqual(arrayPair[0], arrayPair[1]);
        assert.deepStrictEqual(arrayPair[0], arrayPair[1]);
      });
    }
  });

  describe("looseEqualArrayPairs", () => {
    const looseEqualArrayPairs = [
      // @ts-ignore
      [new Float16Array([+0.0]), new Float16Array([-0.0])],
      [new Float32Array([+0.0]), new Float32Array([-0.0])],
      [new Float64Array([+0.0]), new Float64Array([-0.0])],
    ];

    for (const arrayPair of looseEqualArrayPairs) {
      test(`${arrayPair[0].constructor.name} should be loosely equal but not strictly equal`, () => {
        assert.deepEqual(arrayPair[0], arrayPair[1]);
        expect(() => assert.deepStrictEqual(arrayPair[0], arrayPair[1])).toThrow(assert.AssertionError);
      });
    }
  });

  describe("looseNotEqualArrayPairs", () => {
    const looseNotEqualArrayPairs = [
      // @ts-ignore
      [new Float16Array([NaN]), new Float16Array([NaN])],
      [new Float32Array([NaN]), new Float32Array([NaN])],
      [new Float64Array([NaN]), new Float64Array([NaN])],
    ];

    for (const arrayPair of looseNotEqualArrayPairs) {
      test(`${arrayPair[0].constructor.name} should be strictly equal but not loosely equal`, () => {
        expect(() => assert.deepEqual(arrayPair[0], arrayPair[1])).toThrow(assert.AssertionError);
        assert.deepStrictEqual(arrayPair[0], arrayPair[1]);
      });
    }
  });

  describe("notEqualArrayPairs", () => {
    const notEqualArrayPairs = [
      [new ArrayBuffer(3), new SharedArrayBuffer(3)],
      [new Int16Array(256), new Uint16Array(256)],
      [new Int16Array([256]), new Uint16Array([256])],
      [new Float64Array([+0.0]), new Float32Array([-0.0])],
      [new Uint8Array(2), new Uint8Array(3)],
      [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])],
      [new Uint8ClampedArray([300, 2, 3]), new Uint8Array([300, 2, 3])],
      [new Uint16Array([2]), new Uint16Array([3])],
      [new Uint16Array([0]), new Uint16Array([256])],
      [new Int16Array([0]), new Uint16Array([256])],
      [new Int16Array([-256]), new Uint16Array([0xff00])], // same bits
      [new Int32Array([-256]), new Uint32Array([0xffffff00])], // ditto
      [new Float32Array([0.1]), new Float32Array([0.0])],
      [new Float32Array([0.1]), new Float32Array([0.1, 0.2])],
      [new Float64Array([0.1]), new Float64Array([0.0])],
      [new Uint8Array([1, 2, 3]).buffer, new Uint8Array([4, 5, 6]).buffer],
      [
        new Uint8Array(new SharedArrayBuffer(3)).fill(1).buffer,
        new Uint8Array(new SharedArrayBuffer(3)).fill(2).buffer,
      ],
      [new ArrayBuffer(2), new ArrayBuffer(3)],
      [new SharedArrayBuffer(2), new SharedArrayBuffer(3)],
      [new ArrayBuffer(2), new SharedArrayBuffer(3)],
      [new Uint8Array(new ArrayBuffer(3)).fill(1).buffer, new Uint8Array(new SharedArrayBuffer(3)).fill(2).buffer],
      [new ArrayBuffer(3), new SharedArrayBuffer(3)],
      [new SharedArrayBuffer(2), new ArrayBuffer(2)],
    ];

    for (const arrayPair of notEqualArrayPairs) {
      test(`${arrayPair[0].constructor.name} should not equal ${arrayPair[1].constructor.name}`, () => {
        expect(() => assert.deepEqual(arrayPair[0], arrayPair[1])).toThrow(assert.AssertionError);
        expect(() => assert.deepStrictEqual(arrayPair[0], arrayPair[1])).toThrow(assert.AssertionError);
      });
    }
  });
});

test("assert.deepStrictEqual diff message stays bounded for large arrays with many differing elements", () => {
  // Two 20,000-element arrays that differ at every 40th index. Their inspected
  // forms are ~20,002 lines each and the shortest edit script between them is
  // ~1,000 insert/delete operations, which is well past the point where the
  // native myers diff must stop retaining a per-level trace frame (each frame
  // is ~320 KB here). The AssertionError message must stay a small truncated
  // preview instead of growing with the size and difference count of the
  // operands.
  const length = 20_000;
  const actual = Array.from({ length }, (_, i) => i);
  const expected = actual.slice();
  for (let i = 0; i < length; i += 40) {
    expected[i] = -1;
  }

  let error: Error | undefined;
  try {
    assert.deepStrictEqual(actual, expected);
  } catch (e) {
    error = e as Error;
  }

  expect(error).toBeInstanceOf(assert.AssertionError);
  expect(error!.message).toContain("Expected values to be strictly deep-equal");
  // The message is a truncated preview of the first lines of the inspected
  // value, not a line-by-line diff of all 20,000 elements: it stays small and
  // does not include entries from the tail of the arrays.
  expect(error!.message.split("\n").length).toBeLessThan(100);
  expect(error!.message).not.toContain("19960");

  // Identical large arrays still compare equal without throwing.
  expect(() => assert.deepStrictEqual(actual, actual.slice())).not.toThrow();
}, 30_000);

function deepStrictEqualMessage(actual: unknown, expected: unknown): string {
  let error: Error | undefined;
  try {
    assert.deepStrictEqual(actual, expected);
  } catch (e) {
    error = e as Error;
  }
  expect(error).toBeInstanceOf(assert.AssertionError);
  return error!.message;
}

test.concurrent("assert.deepStrictEqual takes little memory to diff a large array against an empty one", async () => {
  // Keeping every diagonal of every level would take 63 MB.
  const fixture = (expected: string) => `
    const actual = Array.from({ length: 2_800 }, (_, i) => i);
    try {
      require("node:assert").deepStrictEqual(actual, ${expected});
    } catch (error) {
      process.stdout.write(JSON.stringify(error.message.split("\\n").length));
    }
  `;
  // The baseline runs the same code, so the difference is the memory of the diff.
  const [maxRSS, baselineMaxRSS] = await Promise.all([
    runFixtureMaxRSS(fixture("[]"), 2_807),
    runFixtureMaxRSS(fixture("actual.with(0, -1)"), 12),
  ]);
  expect((maxRSS - baselineMaxRSS) / 1024 / 1024).toBeLessThan(isASAN || isDebug ? 55 : 35);
});

test("assert.deepStrictEqual prints a diff up to its limit and a preview past it", () => {
  const message = (length: number) =>
    deepStrictEqualMessage(
      Array.from({ length }, (_, i) => i),
      Array.from({ length }, (_, i) => i + 100_000),
    );
  const lines = (length: number, prefix: string, first: number) =>
    Array.from({ length }, (_, i) => prefix + (first + i)).join(",\n");
  const header = "Expected values to be strictly deep-equal:\n";

  expect(message(1_446)).toBe(
    `${header}+ actual - expected\n\n  [\n${lines(1_446, "+   ", 0)}\n${lines(1_446, "-   ", 100_000)}\n  ]\n`,
  );
  expect(message(1_447)).toBe(`${header}\n... Skipped lines\n[\n${lines(49, "  ", 0)},\n...\n`);
});

test.each([
  ["Latin-1", "é"],
  ["UTF-16", "ń"],
])("assert.deepStrictEqual diff breaks ties as Node does (%s)", (_, suffix) => {
  const strings = (digits: string) => Array.from(digits, digit => digit + suffix);
  const message = (lines: string[]) =>
    `Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n${lines.join("\n").replaceAll("é", suffix)}\n  ]\n`;

  expect(deepStrictEqualMessage(strings("1122"), strings("211"))).toBe(
    message(["-   '2é',", "    '1é',", "    '1é',", "+   '2é',", "+   '2é'"]),
  );
  expect(deepStrictEqualMessage(strings("1231221"), strings("321213"))).toBe(
    message([
      "+   '1é',",
      "+   '2é',",
      "    '3é',",
      "-   '2é',",
      "    '1é',",
      "    '2é',",
      "+   '2é',",
      "    '1é',",
      "-   '3é'",
    ]),
  );
});

describe("partialDeepStrictEqual finds the expected elements in order", () => {
  test.each([
    ["Uint8Array", (values: number[]) => Uint8Array.from(values)],
    ["Int32Array", (values: number[]) => Int32Array.from(values)],
    ["Float64Array", (values: number[]) => Float64Array.from(values)],
    ["DataView", (values: number[]) => new DataView(Uint8Array.from(values).buffer)],
  ])("%s", (_, make) => {
    const actual = make([1, 2, 3, 4]);
    for (const expected of [[], [1], [1, 2, 3], [1, 2, 3, 4], [2, 3, 4], [1, 2, 4], [2, 4], [4]]) {
      assert.partialDeepStrictEqual(actual, make(expected));
    }
    for (const expected of [[0], [1, 1], [2, 1], [4, 0], [1, 2, 3, 5], [1, 2, 3, 4, 0]]) {
      assert.throws(() => assert.partialDeepStrictEqual(actual, make(expected)), { code: "ERR_ASSERTION" });
    }
  });
});

describe("partialDeepStrictEqual on the properties of a DataView", () => {
  const view = (properties = {}) => Object.assign(new DataView(new ArrayBuffer(1)), properties);

  test.each(["0", "5", "4294967294"])("ignores the index %s", key => {
    assert.partialDeepStrictEqual(view(), view({ [key]: 1 }));
    assert.partialDeepStrictEqual(view({ [key]: 2 }), view({ [key]: 1 }));
  });

  test.each(["name", "-1", "1.5", "4294967295", Symbol("key")])("compares %p", key => {
    assert.partialDeepStrictEqual(view({ [key]: 1, more: 2 }), view({ [key]: 1 }));
    for (const actual of [view(), view({ [key]: 2 })]) {
      assert.throws(() => assert.partialDeepStrictEqual(actual, view({ [key]: 1 })), { code: "ERR_ASSERTION" });
    }
  });
});
