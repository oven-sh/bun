// https://github.com/oven-sh/bun/issues/50501
//
// A new version of a file that lacks a byte here and there, with the old version as the dictionary or in front of
// it: after each gap the match goes on at a distance that is one less than before. The format has a short code for
// that distance right after a match, and these frames are much larger without it.
import { describe, expect, test } from "bun:test";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";

function random(seed: number) {
  return (below: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16) % below;
}

function text(length: number, alphabet: string, next: (below: number) => number) {
  return Buffer.from(Array.from({ length }, () => alphabet[next(alphabet.length)]).join(""));
}

const prose = "abcdefghijklmnopqrstuvwxyz     eeeettaaooiinn\n";
const withoutEveryFifth = (bytes: Buffer) => Buffer.from(bytes.filter((_, i) => i % 5 !== 4));

/** The size of the frame, which has to decode to the input. */
function compress(input: Buffer, params: Record<number, number>, dictionary?: Buffer) {
  const options = dictionary ? { dictionary } : {};
  const frame = zstdCompressSync(input, { ...options, params });
  expect(zstdDecompressSync(frame, options).equals(input)).toBe(true);
  return frame.length;
}

// At level 19, each of these strategies has a parser of its own that looks for the distance.
const searching = [
  ["btopt", { [constants.ZSTD_c_compressionLevel]: 19, [constants.ZSTD_c_strategy]: constants.ZSTD_btopt }],
  ["btultra", { [constants.ZSTD_c_compressionLevel]: 19, [constants.ZSTD_c_strategy]: constants.ZSTD_btultra }],
  ["btultra2", { [constants.ZSTD_c_compressionLevel]: 19, [constants.ZSTD_c_strategy]: constants.ZSTD_btultra2 }],
  ["level 14", { [constants.ZSTD_c_compressionLevel]: 14 }],
  ["level 22", { [constants.ZSTD_c_compressionLevel]: 22 }],
] as const;

describe("zstd writes the recent distance less one as a repeat", () => {
  // 64 lines of 24 bytes, and the same lines without their first byte. libzstd 1.5.7 writes 42 bytes from level 11 on.
  // Without the code it is 106.
  const next = random(1);
  const lines = Array.from({ length: 64 }, () => text(23, "abcdefghijklmnopqrstuvwxyz", next) + "\n");
  const whole = Buffer.from(lines.join(""));
  const shortened = Buffer.from(lines.map(it => it.slice(1)).join(""));

  test.each([5, 9, 13, 16, 19, 22])("where the search finds it by chance, at level %d", level => {
    expect(compress(shortened, { [constants.ZSTD_c_compressionLevel]: level }, whole)).toBeLessThan(60);
  });

  // Every fifth byte is missing, so each match is 4 bytes long and only pays off with the code. Up to 32768 bytes of
  // input use the tables of the dictionary, and more have them copied. libzstd 1.5.7 writes 2299 to 2731 bytes for the
  // first and 2532 to 2971 for the second. Without the code it is 18216 and 22763.
  const old = text(50000, prose, random(7));
  const dictionaries = [
    ["the tables of the dictionary", old.subarray(0, 40000)],
    ["a copy of the tables", old],
  ] as const;

  describe.each(searching)("where the parser has to look for it, with %s", (_, params) => {
    test.each(dictionaries)("and %s", (_, dictionary) => {
      expect(compress(withoutEveryFifth(dictionary), params, dictionary)).toBeLessThan(3500);
    });

    test("and no dictionary", () => {
      const both = Buffer.concat([old, withoutEveryFifth(old)]);
      expect(compress(both, params) - compress(old, params)).toBeLessThan(6000);
    });
  });
});

// The gaps make matches of 4 bytes and the code cheap, so a run of 9 bytes is cheapest as a byte and two matches of 4 at
// a distance of 1. The second one is not the recent distance less one: 0 is not a distance.
describe.each(searching)("zstd keeps a distance of 1 apart from the recent distance less one, with %s", (_, params) => {
  const old = text(12000, prose, random(3));
  const thinned = withoutEveryFifth(old);
  const parts: Buffer[] = [];
  for (let at = 0; at < thinned.length; at += 150)
    parts.push(thinned.subarray(at, at + 150), Buffer.alloc(9, 65 + ((at / 150) % 26)));
  const input = Buffer.concat(parts);

  // libzstd 1.5.7 writes 1136 to 1140 bytes. Without the code it is 5405.
  test("and a dictionary", () => {
    expect(compress(input, params, old)).toBeLessThan(2000);
  });

  test("and no dictionary", () => {
    expect(compress(Buffer.concat([old, input]), params) - compress(old, params)).toBeLessThan(2500);
  });
});
