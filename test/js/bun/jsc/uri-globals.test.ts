// encodeURI, encodeURIComponent, escape, decodeURI, decodeURIComponent and unescape.
// encodeURI, encodeURIComponent and escape return their argument where they change no code unit, if
// it is an 8-bit string with characters of its own, and make every other result in one allocation.
// The expected values are V8's (node 26).
import { estimateShallowMemoryUsageOf, heapStats, jscDescribe } from "bun:jsc";
import { describe, expect, test } from "bun:test";
import { isASAN } from "harness";

// A string decoded from UTF-16 bytes is held in 16 bits, whatever it holds.
const heldIn16Bits = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");
const is8Bit = (text: string) => jscDescribe(text).includes("8Bit:(1)");

const functions = { encodeURIComponent, encodeURI, escape, decodeURIComponent, decodeURI, unescape };
type Name = keyof typeof functions;

const expectations: Record<Name, [string, string | ErrorConstructor][]> = {
  encodeURIComponent: [
    ["", ""],
    ["photos", "photos"],
    ["my-bucket-2026-10-16-cat.jpg", "my-bucket-2026-10-16-cat.jpg"],
    ["my file (1) \u00e9+copy&x=1.jpg", "my%20file%20(1)%20%C3%A9%2Bcopy%26x%3D1.jpg"],
    ["!'()*-._~", "!'()*-._~"],
    ["!#$&'()*+,-./:;=?@_~", "!%23%24%26'()*%2B%2C-.%2F%3A%3B%3D%3F%40_~"],
    ["%", "%25"],
    ["\u00ff", "%C3%BF"],
    ["\u07ff\u0800", "%DF%BF%E0%A0%80"],
    ["\u20ac", "%E2%82%AC"],
    ["a\u{1F600}b", "a%F0%9F%98%80b"],
    ["\uD800x", URIError],
    ["\uDC00", URIError],
    ["x\uD83D", URIError],
  ],
  encodeURI: [
    ["photos", "photos"],
    ["!#$&'()*+,-./:;=?@_~", "!#$&'()*+,-./:;=?@_~"],
    ["my file (1) \u00e9+copy&x=1.jpg", "my%20file%20(1)%20%C3%A9+copy&x=1.jpg"],
    ["<>", "%3C%3E"],
    ["\u{1F600}", "%F0%9F%98%80"],
    ["\uDC00", URIError],
  ],
  escape: [
    ["", ""],
    ["photos", "photos"],
    ["@*+-./_", "@*+-./_"],
    ["my file (1) \u00e9+copy&x=1.jpg", "my%20file%20%281%29%20%E9+copy%26x%3D1.jpg"],
    ["\u00ff", "%FF"],
    ["\u20ac", "%u20AC"],
    ["\u{1F600}", "%uD83D%uDE00"],
    ["\uD800x", "%uD800x"],
  ],
  decodeURIComponent: [
    ["", ""],
    ["photos", "photos"],
    ["100%", URIError],
    ["%zz", URIError],
    ["%41", "A"],
    ["a%20b", "a b"],
    ["my-bucket%2F2026", "my-bucket/2026"],
    ["%u0041", URIError],
    ["%E2%82%AC", "\u20ac"],
    ["%F0%9F%98%80", "\u{1F600}"],
    ["\u00e9t\u00e9", "\u00e9t\u00e9"],
    ["\u20ac", "\u20ac"],
  ],
  decodeURI: [
    ["photos", "photos"],
    ["%2F%41", "%2FA"],
    ["a%2Fb", "a%2Fb"],
    ["%E2%82%AC", "\u20ac"],
    ["%zz", URIError],
  ],
  unescape: [
    ["", ""],
    ["photos", "photos"],
    ["%", "%"],
    ["100%", "100%"],
    ["%41", "A"],
    ["my-bucket%2F2026", "my-bucket/2026"],
    ["%zz", "%zz"],
    ["%u0041", "A"],
    ["%u00e9", "\u00e9"],
    ["%uD83D%uDE00", "\u{1F600}"],
    ["%E9", "\u00e9"],
    ["\u20ac%41", "\u20acA"],
  ],
};

describe("URI functions", () => {
  for (const name of Object.keys(expectations) as Name[]) {
    const fn = functions[name];
    test(`${name} gives V8's results for 8-bit and 16-bit strings`, () => {
      for (const [input, expected] of expectations[name]) {
        for (const string of [input, heldIn16Bits(input)]) {
          expect(string).toBe(input);
          if (typeof expected !== "string") {
            expect(() => fn(string), `${name}(${JSON.stringify(input)})`).toThrow(expected);
            continue;
          }
          const result = fn(string);
          expect(result).toBe(expected);
          // A result is held in 8 bits when its code units fit.
          if (result.length && [...result].every(c => c.charCodeAt(0) < 0x100)) {
            expect(is8Bit(result), `${name}(${JSON.stringify(input)}) is 8-bit`).toBe(true);
          }
        }
      }
    });
  }

  test("the argument is read as a string once", () => {
    for (const [name, fn] of Object.entries(functions)) {
      let calls = 0;
      const object = {
        toString() {
          calls++;
          return "a b";
        },
      };
      fn(object as any);
      expect(calls, name).toBe(1);
      expect(() => fn(Symbol() as any), name).toThrow(TypeError);
      expect(fn(12345 as any), name).toBe("12345");
    }
    expect(encodeURIComponent(1e21 as any)).toBe("1e%2B21");
    expect(escape(null as any)).toBe("null");
    expect(unescape(undefined as any)).toBe("undefined");
  });

  const encoders = { encodeURIComponent, encodeURI, escape };
  const stringCells = () => {
    Bun.gc(true);
    return heapStats().objectTypeCounts.string ?? 0;
  };

  test("encodeURI, encodeURIComponent and escape return an argument that they do not change", () => {
    const inputs = { encodeURIComponent: "photos", encodeURI: "/a/b?c=d", escape: "photos" };
    const kept: string[] = [];
    const before = stringCells();
    for (const name of Object.keys(inputs) as (keyof typeof inputs)[]) {
      for (let i = 0; i < 5000; i++) kept.push(encoders[name](inputs[name]));
    }
    // A function that builds its result makes one string cell in each call: 15000 here.
    const made = stringCells() - before;
    // The results are in use behind the count, so none of them is collected before it.
    expect(kept).toHaveLength(15000);
    expect(new Set(kept)).toEqual(new Set(["photos", "/a/b?c=d"]));
    expect(made).toBeLessThan(500);
  });

  test("a call that changes something makes a new string", () => {
    const inputs: Record<Name, string> = {
      encodeURIComponent: "a b",
      encodeURI: "a b",
      escape: "a b",
      decodeURIComponent: "a%20b",
      decodeURI: "a%20b",
      unescape: "a%20b",
    };
    const kept: string[] = [];
    const before = stringCells();
    for (const name of Object.keys(inputs) as Name[]) {
      for (let i = 0; i < 1000; i++) kept.push(functions[name](inputs[name]));
    }
    const made = stringCells() - before;
    expect(kept).toHaveLength(6000);
    expect(new Set(kept)).toEqual(new Set(["a%20b", "a b"]));
    expect(made).toBeGreaterThanOrEqual(6000);
  });

  test("the result of a part of a string is a string of its own", () => {
    const plain = "my-bucket-2026-10-16-cat.jpg";
    // A flat 8-bit string that owns its characters.
    const own = Buffer.from(plain).toString("latin1");
    const text = Buffer.alloc(1 << 16, "a").toString("latin1") + "/" + plain + "/photos";
    const at = text.indexOf("/") + 1;
    const isRope = (string: string) => jscDescribe(string).includes("(rope)");
    // A part is a rope that points into the text, or, once something has read it, a flat string that
    // shares the characters of the text. Both keep the text alive, and so would a result that is the part.
    const parts: Record<string, () => string> = {
      "a slice": () => text.slice(at, at + plain.length),
      "a piece of split()": () => text.split("/")[1],
      "a match": () => /my[^/]*/.exec(text)![0],
      "a slice that a search has made flat": () => {
        const part = text.slice(at, at + plain.length);
        expect(/\s/.test(part)).toBe(false);
        return part;
      },
    };
    const seen: Record<string, unknown> = {};
    const expected: Record<string, unknown> = {};
    for (const [how, make] of Object.entries(parts)) {
      const part = make();
      seen[how] = {
        part,
        pointsIntoTheText: isRope(part) || estimateShallowMemoryUsageOf(part) !== estimateShallowMemoryUsageOf(own),
      };
      expected[how] = { part: plain, pointsIntoTheText: true };
      for (const name of Object.keys(functions) as Name[]) {
        const result = functions[name](make());
        seen[`${name} of ${how}`] = {
          result,
          isRope: isRope(result),
          sizeAsOfItsOwn: estimateShallowMemoryUsageOf(result) === estimateShallowMemoryUsageOf(own),
        };
        expected[`${name} of ${how}`] = { result: plain, isRope: false, sizeAsOfItsOwn: true };
      }
    }
    expect(seen).toEqual(expected);
  });

  // ASAN keeps freed memory in quarantine, so the resident size says nothing there.
  test.skipIf(isASAN)("the result of the text of a part of a Blob does not keep the Blob alive", async () => {
    const size = 16 << 20;
    const residentSize = () => {
      Bun.gc(true);
      return process.memoryUsage.rss();
    };
    // The text of a slice is a string that holds the store of the whole Blob.
    const resultOfPart = async (encode: (text: string) => string) => {
      const blob = new Blob([Buffer.alloc(size, "a"), "/my-bucket-2026-10-16-cat.jpg/"]);
      return encode(await blob.slice(size + 1, size + 29).text());
    };
    const before = residentSize();
    const kept: string[] = [];
    for (const encode of Object.values(encoders)) {
      kept.push(await resultOfPart(encode));
      kept.push(await resultOfPart(encode));
    }
    // Results that are the texts themselves keep all six stores. The stores are freed when the
    // collector has finalized the Blobs, which takes it a turn or two.
    const limit = 3 * size;
    let grew = residentSize() - before;
    for (let turn = 0; turn < 50 && grew >= limit; turn++) {
      await new Promise(resolve => setImmediate(resolve));
      grew = residentSize() - before;
    }
    expect(kept).toEqual(Array(6).fill("my-bucket-2026-10-16-cat.jpg"));
    expect(grew).toBeLessThan(limit);
  });

  // mimalloc counts nothing under ASAN, where the system's allocator is used.
  test.skipIf(isASAN)("encodeURI, encodeURIComponent and escape make their result in one allocation", () => {
    const mallocsPerCall = (fn: (text: string) => string, input: string) => {
      const calls = 10000;
      let fewest = Infinity;
      for (let round = 0; round < 5; round++) {
        const before = (heapStats() as any).mimalloc.malloc_count;
        let length = 0;
        for (let i = 0; i < calls; i++) length += fn(input).length;
        const after = (heapStats() as any).mimalloc.malloc_count;
        expect(length).toBeGreaterThan(0);
        fewest = Math.min(fewest, (after - before) / calls);
      }
      return Math.round(fewest);
    };
    const escaped = "my file (1) \u00e9+copy&x=1.jpg";
    const plain = "my-bucket-2026-10-16-cat.jpg";
    // A result that is built in a StringBuilder takes two allocations or more, and a plain one takes one.
    expect({
      "encodeURIComponent, escapes": mallocsPerCall(encodeURIComponent, escaped),
      "encodeURI, escapes": mallocsPerCall(encodeURI, escaped),
      "escape, escapes": mallocsPerCall(escape, escaped),
      "encodeURIComponent, plain": mallocsPerCall(encodeURIComponent, plain),
      "encodeURI, plain": mallocsPerCall(encodeURI, plain),
      "escape, plain": mallocsPerCall(escape, plain),
    }).toEqual({
      "encodeURIComponent, escapes": 1,
      "encodeURI, escapes": 1,
      "escape, escapes": 1,
      "encodeURIComponent, plain": 0,
      "encodeURI, plain": 0,
      "escape, plain": 0,
    });
  });
});
