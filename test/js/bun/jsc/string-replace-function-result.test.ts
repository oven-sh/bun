import { jscDescribe } from "bun:jsc";
import { describe, expect, test } from "bun:test";

// String.prototype.replace and replaceAll with a function write what the function returns into the answer once.
// A string that the function returns stays the string it is: a rope is not made flat for the copy. A number gets no
// string object. The loops that call the function are: a global regexp, a bound function or a regexp that is not
// global, a string search, and a text of 4096 characters or more with and without a group in the regexp.

const rope = (a: string, b: string) => a + b;
const isRope = (text: string) => jscDescribe(text).includes("(rope)");
const repeat = (text: string, count: number) => Buffer.alloc(count * text.length, text).toString();
const long = repeat("a-", 3000);
const wideTwin = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");
const untouched = (text: string) => Buffer.from(text, "latin1").toString("latin1");

const loops: [string, (text: string, fn: (...args: any[]) => any) => string][] = [
  ["regexp", (text, fn) => text.replace(/-/g, fn)],
  ["regexp with a group", (text, fn) => text.replace(/(-)/g, (match, group, offset, all) => fn(match, offset, all))],
  ["bound function", (text, fn) => text.replace(/-/g, fn.bind(null))],
  ["string search", (text, fn) => text.replaceAll("-", fn)],
];

// The answer of text.replaceAll("-", fn), by the steps of the specification.
function reference(text: string, fn: (...args: any[]) => any) {
  let answer = "";
  let end = 0;
  for (let at = text.indexOf("-"); at !== -1; at = text.indexOf("-", at + 1)) {
    answer += text.slice(end, at) + String(fn("-", at, text));
    end = at + 1;
  }
  return answer + text.slice(end);
}

describe("what a replacer returns is written into the answer once", () => {
  test("a rope that is made for the match is still a rope after the call", () => {
    const shapes: ((fn: (match: string) => string) => string)[] = [
      fn => "a-b-c".replace(/-/g, fn),
      fn => "a-b-c".replace(/-/, fn),
      fn => "a-b-c".replace(/-/g, fn.bind(null)),
      fn => "a-b-c".replace("-", fn),
      fn => "a-b-c".replaceAll("-", fn),
      fn => long.replace(/-/g, fn),
      fn => long.replace(/(-)/g, fn),
    ];
    for (const shape of shapes) {
      let kept = "";
      shape(match => (kept = rope("<", match + ">")));
      expect(isRope(kept)).toBe(true);
      expect(kept).toBe("<->");
    }
  });

  test("a rope that is returned again, is old, or is deep is made flat", () => {
    for (const [, loop] of loops) {
      // The same rope for two matches in a row, and two ropes in turn.
      const same = rope("<", "same>");
      const first = rope("<", "first>");
      const second = rope("<", "second>");
      expect(loop("a-b-c", () => same)).toBe("a<same>b<same>c");
      expect(isRope(same)).toBe(false);
      let turn = 0;
      expect(loop("a-b-c-d-e", () => (turn++ % 2 ? second : first))).toBe("a<first>b<second>c<first>d<second>e");
      expect(isRope(first)).toBe(false);
      expect(isRope(second)).toBe(false);

      // A rope that a collection has seen was not made for the match.
      const old = rope("<", "old>");
      Bun.gc(true);
      expect(isRope(old)).toBe(true);
      expect(loop("a-b", () => old)).toBe("a<old>b");
      expect(isRope(old)).toBe(false);

      // A rope of many strings, as a replacer makes that adds to its last result.
      let last = "";
      const results: string[] = [];
      expect(loop(repeat("-", 40), match => (results.push((last = last + match + "+")), last))).toBe(
        Array.from({ length: 40 }, (_, i) => repeat("-+", i + 1)).join(""),
      );
      // Each is the one before plus two strings. The ones that were left as ropes were read in few steps.
      expect(results.filter(isRope).length).toBeLessThan(40);
      expect(isRope(results[0])).toBe(true);
    }
  });

  test.each(loops)("every kind of result: %s", (name, loop) => {
    const makers: (() => (match: string, offset: number, all: string) => any)[] = [
      () => () => "",
      () => () => "%",
      () => () => "\u2603",
      () => (match, offset) => rope("<" + offset, match),
      () => match => "<" + match + ">",
      () => (match, offset) => `<a href="${match}">${offset}</a>`,
      () => (match, offset) => rope("\u2603", offset + match),
      () => match => match,
      () => (match, offset, all) => all.slice(0, 3),
      () => (match, offset) => offset,
      () => (match, offset) => -offset - 1,
      () => (match, offset) => offset + 123456789,
      () => (match, offset) => offset + 0.5,
      () => (match, offset) => offset * 4294967296,
      () => (match, offset) => (offset + 1) * 1e21,
      () => (match, offset) => [NaN, Infinity, -Infinity, -0][offset % 4],
      () => (match, offset) => [true, false, null, undefined][offset % 4],
      () => (match, offset) => BigInt(offset) * 12345678901234567890n,
      () => (match, offset) => ({ toString: () => rope("[", offset + "]") }),
      () => (match, offset) => ({ toString: () => offset * 1.5 }),
      () => (match, offset) => [offset, match],
      () => (match, offset) => (offset % 3 ? offset : rope("s", match)),
      () => {
        let last = "";
        return match => (last += match + "+");
      },
      () => {
        // A collection while results are held: two in the first 16 results and one after.
        let calls = 0;
        return (match, offset) => {
          if ([2, 9, 20].includes(++calls)) Bun.gc(true);
          return rope("<" + offset, match + ">");
        };
      },
    ];
    const texts = ["abc", "-", "a-b", "--", "a-b-c-d-e", "\u3042-\u3044-", repeat("-x", 17), repeat("y-", 40)];
    texts.push(repeat("q", 300) + "-" + repeat("r", 300), repeat("ab", 2100) + repeat("ab-", 30));
    for (const make of makers) {
      for (const text of texts) expect(loop(text, make())).toBe(reference(text, make()));
    }
  });

  test("one match", () => {
    const before = repeat("b", 300);
    const after = repeat("a", 300);
    expect("a-b-c".replace(/-/, match => rope("<", match + ">"))).toBe("a<->b-c");
    expect("a-b-c".replace("-", match => rope("<", match + ">"))).toBe("a<->b-c");
    for (const replaceOne of [
      (text: string, fn: (match: string) => any) => text.replace(/-/, fn),
      (text: string, fn: (match: string) => any) => text.replace("-", fn),
      (text: string, fn: (match: string) => any) => text.replace(/-/g, fn),
    ]) {
      expect(replaceOne(before + "-" + after, match => rope("<", match + ">"))).toBe(before + "<->" + after);
      expect(replaceOne(before + "-" + after, () => 12345.5)).toBe(before + "12345.5" + after);
      expect(replaceOne(before + "-" + after, () => "\u2603")).toBe(before + "\u2603" + after);
      expect(replaceOne(before + "-" + after, () => "")).toBe(before + after);
      expect(replaceOne("-" + after, () => 7)).toBe("7" + after);
      expect(replaceOne(before + "-", () => 7)).toBe(before + "7");
    }
  });

  test.each(loops)("a result that changes its width in a later call: %s", (name, loop) => {
    // A string that is used as a key takes the characters of the name that the key already has, and those can have
    // another width. A rope keeps the width it was made with when that happens to one of its parts.
    const shelf: Record<string, number> = Object.create(null);
    let count = 0;
    for (const filler of ["", repeat(".", 8), repeat(".", 2048)]) {
      for (const [nameOf, keyOf] of [
        [wideTwin, untouched],
        [untouched, wideTwin],
      ]) {
        for (const asRope of [false, true]) {
          const name = "plum-tree-number-" + count++;
          shelf[nameOf(name)] = 1;
          const key = keyOf(name);
          const result = asRope ? rope(key, "!") : key;
          let calls = 0;
          const answer = loop("-" + filler + "-" + filler + "-", () => {
            if (++calls === 1) return result;
            shelf[key] = 2;
            return calls;
          });
          expect(answer).toBe(name + (asRope ? "!" : "") + filler + "2" + filler + "3");
        }
      }
    }
  });

  test.each(loops)("a throw from the conversion of a result: %s", (name, loop) => {
    for (const text of ["a-b-c-d-e", repeat("y", 5000) + "-a-b-c-d-e"]) {
      let calls = 0;
      const fn = () => {
        const call = ++calls;
        return {
          toString() {
            if (call === 3) throw new Error("third");
            return rope("ok", String(call));
          },
        };
      };
      expect(() => loop(text, fn)).toThrow("third");
      expect(calls).toBe(3);
      expect(() => loop(text, () => Symbol())).toThrow(TypeError);
    }
    // An answer that is longer than a string can be. Nothing of that length is allocated.
    const large = repeat("x", 1 << 20);
    expect(() => loop(repeat("-", 2100), () => large)).toThrow(RangeError);
  });
});
