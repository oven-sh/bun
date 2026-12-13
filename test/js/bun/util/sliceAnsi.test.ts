import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux } from "harness";

// Constants matching the upstream slice-ansi test suite
const ESCAPE = "\u001B";
const ANSI_BELL = "\u0007";
const ANSI_STRING_TERMINATOR = `${ESCAPE}\\`;
const C1_OSC = "\u009D";
const C1_STRING_TERMINATOR = "\u009C";

function createHyperlink(text: string, url: string, terminator = ANSI_BELL, closeTerminator = terminator) {
  return `${ESCAPE}]8;;${url}${terminator}${text}${ESCAPE}]8;;${closeTerminator}`;
}

function stripOscHyperlinks(string: string) {
  const hyperlinkPrefixes = [`${ESCAPE}]8;`, `${C1_OSC}8;`];
  let output = "";
  let index = 0;

  while (index < string.length) {
    const hyperlinkPrefix = hyperlinkPrefixes.find(prefix => string.startsWith(prefix, index));
    if (!hyperlinkPrefix) {
      output += string[index];
      index++;
      continue;
    }

    const uriStart = string.indexOf(";", index + hyperlinkPrefix.length);
    if (uriStart === -1) {
      break;
    }

    let sequenceIndex = uriStart + 1;
    while (sequenceIndex < string.length) {
      if (string[sequenceIndex] === ANSI_BELL) {
        index = sequenceIndex + 1;
        break;
      }

      if (string[sequenceIndex] === ESCAPE && string[sequenceIndex + 1] === "\\") {
        index = sequenceIndex + 2;
        break;
      }

      if (string[sequenceIndex] === C1_STRING_TERMINATOR) {
        index = sequenceIndex + 1;
        break;
      }

      sequenceIndex++;
    }

    if (sequenceIndex >= string.length) {
      break;
    }
  }

  return output;
}

function stripForVisibleComparison(string: string) {
  return Bun.stripANSI(stripOscHyperlinks(string));
}

function assertVisibleSliceMatchesNative(input: string, start: number, end: number) {
  const nativeSlice = stripForVisibleComparison(input).slice(start, end);
  const ansiSlice = stripForVisibleComparison(Bun.sliceAnsi(input, start, end));
  expect(ansiSlice).toBe(nativeSlice);
}

function styleScalarAtIndex(string: string, scalarIndex: number, open: string, close: string) {
  let output = "";
  let index = 0;

  for (const scalar of string) {
    output += index === scalarIndex ? open + scalar + close : scalar;
    index++;
  }

  return output;
}

function hyperlinkScalarAtIndex(string: string, scalarIndex: number, url: string) {
  let output = "";
  let index = 0;

  for (const scalar of string) {
    output += index === scalarIndex ? createHyperlink(scalar, url) : scalar;
    index++;
  }

  return output;
}

function assertSlicesMatchPlainReference(plain: string, styled: string, maximumIndex = 6) {
  for (let start = 0; start <= maximumIndex; start++) {
    for (let end = start; end <= maximumIndex; end++) {
      const expected = stripForVisibleComparison(Bun.sliceAnsi(plain, start, end));
      const actual = stripForVisibleComparison(Bun.sliceAnsi(styled, start, end));
      expect(actual).toBe(expected);
    }
  }
}

// ======================================================================
// Tests ported from https://github.com/chalk/slice-ansi/blob/main/test.js
// ======================================================================

describe("Bun.sliceAnsi", () => {
  // ======================================================================
  // Basic functionality - plain strings (no ANSI)
  // ======================================================================

  describe("plain strings", () => {
    test("slices ASCII string like String.prototype.slice", () => {
      expect(Bun.sliceAnsi("hello world", 0, 5)).toBe("hello");
      expect(Bun.sliceAnsi("hello world", 6, 11)).toBe("world");
      expect(Bun.sliceAnsi("hello world", 0, 11)).toBe("hello world");
    });

    test("returns empty string for empty input", () => {
      expect(Bun.sliceAnsi("", 0, 5)).toBe("");
      expect(Bun.sliceAnsi("")).toBe("");
    });

    test("returns full string with no arguments beyond first", () => {
      expect(Bun.sliceAnsi("hello")).toBe("hello");
      expect(Bun.sliceAnsi("hello", 0)).toBe("hello");
    });

    test("start=0, end=0 returns empty", () => {
      expect(Bun.sliceAnsi("hello", 0, 0)).toBe("");
    });

    test("start > end returns empty", () => {
      expect(Bun.sliceAnsi("hello", 3, 1)).toBe("");
    });

    test("start beyond string length returns empty", () => {
      expect(Bun.sliceAnsi("hello", 100, 200)).toBe("");
    });

    test("end beyond string length returns remainder", () => {
      expect(Bun.sliceAnsi("hello", 3)).toBe("lo");
      expect(Bun.sliceAnsi("hello", 3, 100)).toBe("lo");
    });

    test("negative start", () => {
      expect(Bun.sliceAnsi("hello", -2)).toBe("lo");
      expect(Bun.sliceAnsi("hello", -5)).toBe("hello");
      expect(Bun.sliceAnsi("hello", -100)).toBe("hello");
    });

    test("negative end", () => {
      expect(Bun.sliceAnsi("hello", 0, -1)).toBe("hell");
      expect(Bun.sliceAnsi("hello", 0, -4)).toBe("h");
      expect(Bun.sliceAnsi("hello", 1, -1)).toBe("ell");
    });

    test("both negative", () => {
      expect(Bun.sliceAnsi("hello", -3, -1)).toBe("ll");
    });

    test("negative start keeps trailing zero-width and ANSI content", () => {
      expect(Bun.sliceAnsi("ab\t", -1)).toBe("b\t");
      expect(Bun.sliceAnsi("ab\u200b", -1)).toBe("b\u200b");
      expect(Bun.sliceAnsi("ab\x1b[31m", -1)).toBe("b\x1b[31m\x1b[39m");
      expect(Bun.sliceAnsi("abc\x1b[1m\x1b[31m", -1)).toBe("c\x1b[1m\x1b[31m\x1b[39m\x1b[22m");
      expect(Bun.sliceAnsi("ab\x1b[0m", -1)).toBe("b\x1b[0m");
      expect(Bun.sliceAnsi("ab\t", -1, 1000)).toBe("b\t");

      // sliceAnsi(s, -k) must match sliceAnsi(s, totalW - k) byte-for-byte
      // whenever the positive form goes through the emit walk (start > 0).
      const cases = [
        "ab\t",
        "ab\u200b",
        "ab\u200b\u200b",
        "ab\x1b[31m",
        "abc\x1b[1m\x1b[31m",
        "\x1b[31mab\x1b[39m\t",
        "ab\x1b[0m",
        "ab\t\u200b\x1b[31m",
      ];
      for (const s of cases) {
        const totalW = Bun.stringWidth(s);
        for (let k = 1; k < totalW; k++) {
          const pos = Bun.sliceAnsi(s, totalW - k);
          expect({ s, k, out: Bun.sliceAnsi(s, -k) }).toEqual({ s, k, out: pos });
          expect({ s, k, out: Bun.sliceAnsi(s, -k, 1000) }).toEqual({ s, k, out: pos });
        }
        // -k clamped to 0: visible content must still include the trailing bytes.
        expect(Bun.stripANSI(Bun.sliceAnsi(s, -1000))).toBe(Bun.stripANSI(s));
      }
    });

    test("negative end strictly before total width still cuts", () => {
      expect(Bun.sliceAnsi("ab\t", 0, -1)).toBe("a");
      expect(Bun.sliceAnsi("ab\x1b[31m", 0, -1)).toBe("a");
    });

    test("single character slice", () => {
      expect(Bun.sliceAnsi("hello", 0, 1)).toBe("h");
      expect(Bun.sliceAnsi("hello", 4, 5)).toBe("o");
    });
  });

  // ======================================================================
  // ANSI color codes - basic SGR
  // ======================================================================

  describe("ANSI color codes", () => {
    test("slices colored text, preserving ANSI codes at start", () => {
      const input = "\x1b[31mhello\x1b[39m";
      expect(Bun.sliceAnsi(input, 0, 5)).toBe("\x1b[31mhello\x1b[39m");
      expect(Bun.sliceAnsi(input, 0, 3)).toBe("\x1b[31mhel\x1b[39m");
      expect(Bun.sliceAnsi(input, 2, 5)).toBe("\x1b[31mllo\x1b[39m");
    });

    test("preserves active styles at slice start", () => {
      const input = "\x1b[31mhello world\x1b[39m";
      expect(Bun.sliceAnsi(input, 6, 11)).toBe("\x1b[31mworld\x1b[39m");
    });

    test("multiple style codes", () => {
      const input = "\x1b[1m\x1b[31mbold red\x1b[39m\x1b[22m";
      expect(Bun.sliceAnsi(input, 0, 4)).toBe("\x1b[1m\x1b[31mbold\x1b[39m\x1b[22m");
      expect(Bun.sliceAnsi(input, 5, 8)).toBe("\x1b[1m\x1b[31mred\x1b[39m\x1b[22m");
    });

    test("ANSI codes in the middle of slice are preserved", () => {
      const input = "he\x1b[31mll\x1b[39mo";
      expect(Bun.sliceAnsi(input, 0, 5)).toBe("he\x1b[31mll\x1b[39mo");
      expect(Bun.sliceAnsi(input, 1, 4)).toBe("e\x1b[31mll\x1b[39m");
    });

    test("style reset (code 0) clears active codes", () => {
      const input = "\x1b[31mred\x1b[0mnormal";
      expect(Bun.sliceAnsi(input, 3, 9)).toBe("normal");
      expect(Bun.sliceAnsi(input, 0, 9)).toBe("\x1b[31mred\x1b[0mnormal");
      expect(Bun.sliceAnsi(input, 0, 3)).toBe("\x1b[31mred\x1b[0m");
    });

    test("handles nested styles", () => {
      const input = "\x1b[1mbold \x1b[31mred\x1b[39m text\x1b[22m";
      expect(Bun.sliceAnsi(input, 5, 8)).toBe("\x1b[1m\x1b[31mred\x1b[39m\x1b[22m");
    });
  });

  // ======================================================================
  // Full-width characters (CJK)
  // ======================================================================

  describe("full-width characters", () => {
    test("CJK characters count as width 2", () => {
      const input = "你好世界";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("你");
      expect(Bun.sliceAnsi(input, 0, 4)).toBe("你好");
      expect(Bun.sliceAnsi(input, 2, 6)).toBe("好世");
      expect(Bun.sliceAnsi(input, 0, 8)).toBe("你好世界");
    });

    test("mixed ASCII and CJK", () => {
      const input = "a你b好c";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("a");
      expect(Bun.sliceAnsi(input, 1, 3)).toBe("你");
      expect(Bun.sliceAnsi(input, 3, 4)).toBe("b");
      expect(Bun.sliceAnsi(input, 4, 6)).toBe("好");
      expect(Bun.sliceAnsi(input, 6, 7)).toBe("c");
    });

    test("colored CJK text", () => {
      const input = "\x1b[31m你好\x1b[39m世界";
      expect(Bun.sliceAnsi(input, 0, 4)).toBe("\x1b[31m你好\x1b[39m");
      expect(Bun.sliceAnsi(input, 4, 8)).toBe("世界");
      expect(Bun.sliceAnsi(input, 2, 6)).toBe("\x1b[31m好\x1b[39m世");
    });

    test("Japanese text", () => {
      const input = "日本語テスト";
      expect(Bun.sliceAnsi(input, 0, 4)).toBe("日本");
      expect(Bun.sliceAnsi(input, 4, 8)).toBe("語テ");
    });

    test("Korean text", () => {
      const input = "한국어";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("한");
      expect(Bun.sliceAnsi(input, 2, 4)).toBe("국");
      expect(Bun.sliceAnsi(input, 4, 6)).toBe("어");
    });

    test("supports fullwidth characters (upstream)", () => {
      expect(Bun.sliceAnsi("안녕하세", 0, 4)).toBe("안녕");
    });

    test("does not lose fullwidth characters", () => {
      expect(Bun.sliceAnsi("古古test", 0)).toBe("古古test");
    });

    test("does not exceed endSlice for wide characters", () => {
      const input = "あいう";
      expect(Bun.sliceAnsi(input, 0, 0)).toBe("");
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("");
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("あ");
      expect(Bun.sliceAnsi(input, 0, 3)).toBe("あ");
      expect(Bun.sliceAnsi(input, 0, 4)).toBe("あい");
      expect(Bun.sliceAnsi(input, 0, 5)).toBe("あい");
      expect(Bun.sliceAnsi(input, 0, 6)).toBe("あいう");
    });
  });

  // ======================================================================
  // Emoji
  // ======================================================================

  describe("emoji", () => {
    test("basic emoji (width 2)", () => {
      const input = "👋hello";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("👋");
      expect(Bun.sliceAnsi(input, 2, 7)).toBe("hello");
    });

    test("emoji with skin tone modifier (width 2 as single grapheme)", () => {
      const input = "👋🏽hello";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("👋🏽");
      expect(Bun.sliceAnsi(input, 2, 7)).toBe("hello");
    });

    test("flag emoji (regional indicators, width 2)", () => {
      const input = "🇺🇸hello";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("🇺🇸");
      expect(Bun.sliceAnsi(input, 2, 7)).toBe("hello");
    });

    test("ZWJ sequence emoji (width 2)", () => {
      const input = "👨‍👩‍👧‍👦hello";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("👨‍👩‍👧‍👦");
      expect(Bun.sliceAnsi(input, 2, 7)).toBe("hello");
    });

    test("multiple emoji", () => {
      const input = "👋🎉🚀";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("👋");
      expect(Bun.sliceAnsi(input, 2, 4)).toBe("🎉");
      expect(Bun.sliceAnsi(input, 4, 6)).toBe("🚀");
    });

    test("colored emoji", () => {
      const input = "\x1b[31m👋\x1b[39mhello";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("\x1b[31m👋\x1b[39m");
      expect(Bun.sliceAnsi(input, 2, 7)).toBe("hello");
    });

    test("supports unicode surrogate pairs", () => {
      expect(Bun.sliceAnsi("a\uD83C\uDE00BC", 0, 2)).toBe("a");
      expect(Bun.sliceAnsi("a\uD83C\uDE00BC", 0, 3)).toBe("a\uD83C\uDE00");
    });

    test("does not split regional-indicator flag graphemes", () => {
      const input = "A🇮🇱B";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("");
      expect(Bun.sliceAnsi(input, 1, 3)).toBe("🇮🇱");
      expect(Bun.sliceAnsi(input, 2, 3)).toBe("");
      expect(Bun.sliceAnsi(input, 3, 4)).toBe("B");
    });

    test("does not split styled regional-indicator flag graphemes", () => {
      const input = "\u001B[31m🇮🇱\u001B[39m";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("");
      expect(Bun.sliceAnsi(input, 0, 2)).toBe(input);
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("");
    });

    test("does not exceed endSlice for styled wide characters in the middle of a string", () => {
      const input = "A\u001B[31mあ\u001B[39mB";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("A");
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 1, 2))).toBe("");
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 1, 3))).toBe("あ");
    });

    test("does not include hyperlink escapes when endSlice excludes a wide grapheme", () => {
      const input = createHyperlink("あ", "https://example.com");
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("");
      expect(Bun.sliceAnsi(input, 0, 2)).toBe(input);

      const prefixedInput = `A${input}B`;
      expect(Bun.sliceAnsi(prefixedInput, 0, 2)).toBe("A");
      expect(Bun.sliceAnsi(prefixedInput, 1, 2)).toBe("");
      expect(Bun.sliceAnsi(prefixedInput, 1, 3)).toBe(input);
    });

    test("counts emoji-style graphemes as fullwidth", () => {
      expect(Bun.sliceAnsi("A☺️B", 1, 3)).toBe("☺️");
      expect(Bun.sliceAnsi("A1️⃣B", 1, 3)).toBe("1️⃣");
      // Single (unpaired) regional indicator is width 1 — matches Bun.stringWidth
      expect(Bun.stringWidth("\u{1F1E6}")).toBe(1);
      expect(Bun.sliceAnsi("A\u{1F1E6}B", 1, 2)).toBe("\u{1F1E6}");
    });

    test("does not exceed endSlice for styled emoji-style graphemes", () => {
      const input = "\u001B[31m☺️\u001B[39mB";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("");
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("\u001B[31m☺️\u001B[39m");
    });

    test("does not treat text-presentation pictographs as fullwidth", () => {
      expect(Bun.sliceAnsi("A☺B", 2, 3)).toBe("B");
      expect(Bun.sliceAnsi("A☂B", 2, 3)).toBe("B");
    });

    test("omitted endSlice skips a wide grapheme when startSlice falls inside it", () => {
      expect(Bun.sliceAnsi("AあB", 2)).toBe("B");
      expect(Bun.sliceAnsi("A🇮🇱B", 2)).toBe("B");
    });

    test("weird null issue", () => {
      const s = '\u001B[1mautotune.flipCoin("easy as") ? 🎂 : 🍰 \u001B[33m★\u001B[39m\u001B[22m';
      const result = Bun.sliceAnsi(s, 38);
      expect(result.includes("null")).toBe(false);
    });
  });

  // ======================================================================
  // Grapheme cluster integrity
  // ======================================================================

  describe("grapheme clusters", () => {
    test("does not split grapheme clusters with combining marks", () => {
      const input = "Ae\u0301B";
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("e\u0301");
      expect(Bun.sliceAnsi(input, 2, 3)).toBe("B");
    });

    test("does not split ZWJ emoji grapheme clusters", () => {
      const input = "A👨‍👩‍👧‍👦B";
      expect(Bun.sliceAnsi(input, 1, 3)).toBe("👨‍👩‍👧‍👦");
      expect(Bun.sliceAnsi(input, 3, 4)).toBe("B");
    });

    test("treats CRLF as a single zero-width grapheme cluster", () => {
      // CRLF is one grapheme cluster (GB3), but both CR and LF are control
      // chars with display width 0 — matches Bun.stringWidth.
      const input = "A\r\nB";
      expect(Bun.stringWidth(input)).toBe(2);
      // [0, 1) = "A" only (CRLF is at col 1 with width 0, doesn't advance)
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
      // [1, 2) = CRLF (width 0) + B (width 1) = everything after A
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\r\nB");
      // Full range: whole string
      expect(Bun.sliceAnsi(input, 0, 2)).toBe(input);
    });

    test("does not split styled grapheme clusters with combining marks", () => {
      const input = "\u001B[31me\u0301\u001B[39m";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe(input);
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("");
    });

    test("does not split grapheme clusters when styles appear inside combining sequence", () => {
      const input = "\u001B[31me\u001B[39m\u0301B";
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 0, 1))).toBe("e\u0301");
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 1, 2))).toBe("B");
    });

    test("does not split Hangul Jamo grapheme clusters when styles appear inside sequence", () => {
      const input = "\u001B[31m\u1100\u001B[39m\u1161B";
      // Decomposed L-jamo (U+1100, wide) + V-jamo (U+1161, zero-width) form one
      // grapheme cluster of width 2 — matches Bun.stringWidth.
      expect(Bun.stringWidth("\u1100\u1161")).toBe(2);
      // [0, 2): the full cluster (normalizes to 가)
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 0, 2)).normalize("NFC")).toBe("가");
      // B is at column 2
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 2, 3))).toBe("B");
    });

    test("keeps style opens inside grapheme continuation past end boundary", () => {
      const input = `e\u001B[31m\u0301\u001B[39mB`;
      expect(Bun.sliceAnsi(input, 0, 1)).toBe(`e\u001B[31m\u0301\u001B[39m`);
    });

    test("keeps hyperlink opens inside grapheme continuation past end boundary", () => {
      const open = `${ESCAPE}]8;;https://example.com${ANSI_BELL}`;
      const close = `${ESCAPE}]8;;${ANSI_BELL}`;
      const input = `e${open}\u0301${close}B`;
      expect(Bun.sliceAnsi(input, 0, 1)).toBe(`e${open}\u0301${close}`);
    });

    test("does not split grapheme clusters when styles appear inside ZWJ sequence", () => {
      const input = "\u001B[31m👨\u001B[39m\u200D👩\u200D👧\u200D👦B";
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 0, 2))).toBe("👨\u200D👩\u200D👧\u200D👦");
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 2, 3))).toBe("B");
    });

    test("does not split grapheme clusters when styles appear between ZWJ and following pictograph", () => {
      const input = `👨\u200D\u001B[31m👩\u200D👧\u200D👦\u001B[39mB`;
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 0, 2))).toBe("👨\u200D👩\u200D👧\u200D👦");
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 2, 3))).toBe("B");
    });

    test("keeps grapheme-safe boundaries with SGR inserted at internal scalar boundaries", () => {
      const graphemes = ["e\u0301", "👨\u200D👩\u200D👧\u200D👦", "👍🏽", "1️⃣", "☺️", "🇮🇱", "가", "👨\u200D👩"];

      for (const grapheme of graphemes) {
        const plain = `A${grapheme}B`;
        const scalarCount = [...grapheme].length;

        for (let scalarIndex = 0; scalarIndex < scalarCount; scalarIndex++) {
          const styled = `A${styleScalarAtIndex(grapheme, scalarIndex, "\u001B[31m", "\u001B[39m")}B`;
          assertSlicesMatchPlainReference(plain, styled);
        }
      }
    });

    test("keeps grapheme-safe boundaries with hyperlink tokens inserted at internal scalar boundaries", () => {
      const graphemes = ["e\u0301", "👨\u200D👩\u200D👧\u200D👦", "1️⃣", "🇮🇱", "가"];

      for (const grapheme of graphemes) {
        const plain = `A${grapheme}B`;
        const scalarCount = [...grapheme].length;

        for (let scalarIndex = 0; scalarIndex < scalarCount; scalarIndex++) {
          const styled = `A${hyperlinkScalarAtIndex(grapheme, scalarIndex, "https://example.com")}B`;
          assertSlicesMatchPlainReference(plain, styled);
        }
      }
    });

    test("slices every column range across independently styled graphemes", () => {
      const graphemes = ["A", "e\u0301", "👨\u200D👩", "\u1100\u1161", "🇮🇱", "B"].map(
        value => [value, Bun.stringWidth(value)] as const,
      );
      expect(graphemes.map(([, width]) => width)).toEqual([1, 1, 2, 2, 2, 1]);
      const plain = graphemes.map(([value]) => value).join("");
      const styled = [...plain]
        .map((scalar, index) =>
          index % 2 === 0 ? `\u001B[31m${scalar}\u001B[39m` : createHyperlink(scalar, "https://example.com"),
        )
        .join("");

      for (let start = 0; start <= 10; start++) {
        for (let end = start; end <= 10; end++) {
          let position = 0;
          let expected = "";
          for (const [value, width] of graphemes) {
            if (position >= start && position + width <= end) expected += value;
            position += width;
          }
          expect(stripForVisibleComparison(Bun.sliceAnsi(styled, start, end))).toBe(expected);
          expect(stripForVisibleComparison(Bun.sliceAnsi(plain, start, end))).toBe(expected);
        }
      }
    });
  });

  // ======================================================================
  // SGR style handling
  // ======================================================================

  describe("SGR style handling", () => {
    test("doesn't add unnecessary escape codes", () => {
      expect(Bun.sliceAnsi("\u001B[31municorn\u001B[39m", 0, 3)).toBe("\u001B[31muni\u001B[39m");
    });

    test("can slice a normal character before a colored character", () => {
      expect(Bun.sliceAnsi("a\u001B[31mb\u001B[39m", 0, 1)).toBe("a");
    });

    test("can slice a normal character after a colored character", () => {
      expect(Bun.sliceAnsi("\u001B[31ma\u001B[39mb", 1, 2)).toBe("b");
    });

    test("can slice a string styled with both background and foreground", () => {
      expect(Bun.sliceAnsi("\u001B[42m\u001B[30mtest\u001B[39m\u001B[49m", 0, 1)).toBe(
        "\u001B[42m\u001B[30mt\u001B[39m\u001B[49m",
      );
    });

    test("can slice a string styled with modifier", () => {
      expect(Bun.sliceAnsi("\u001B[4mtest\u001B[24m", 0, 1)).toBe("\u001B[4mt\u001B[24m");
    });

    test("can slice a string with unknown ANSI color", () => {
      expect(Bun.sliceAnsi("\u001B[199mTEST\u001B[49m", 0, 4)).toBe("\u001B[199mTEST\u001B[0m");
      expect(Bun.sliceAnsi("\u001B[1001mTEST\u001B[49m", 0, 3)).toBe("\u001B[1001mTES\u001B[0m");
      expect(Bun.sliceAnsi("\u001B[1001mTEST\u001B[49m", 0, 2)).toBe("\u001B[1001mTE\u001B[0m");
    });

    test("supports true color escape sequences", () => {
      expect(
        Bun.sliceAnsi(
          "\u001B[1m\u001B[48;2;255;255;255m\u001B[38;2;255;0;0municorn\u001B[39m\u001B[49m\u001B[22m",
          0,
          3,
        ),
      ).toBe("\u001B[1m\u001B[48;2;255;255;255m\u001B[38;2;255;0;0muni\u001B[39m\u001B[49m\u001B[22m");
    });

    test("supports colon-delimited truecolor SGR syntax", () => {
      expect(Bun.sliceAnsi("\u001B[38:2:255:0:0mred\u001B[39m", 0, 1)).toBe("\u001B[38:2:255:0:0mr\u001B[39m");
    });

    test("doesn't add extra escapes", () => {
      // chalk.black.bgYellow(' RUNS ') = \x1b[43m\x1b[30m RUNS \x1b[39m\x1b[49m (level 1)
      // chalk.green('test') = \x1b[32mtest\x1b[39m
      const bgYellowBlack = "\u001B[43m\u001B[30m RUNS \u001B[39m\u001B[49m";
      const green = "\u001B[32mtest\u001B[39m";
      const output = `${bgYellowBlack}  ${green}`;
      expect(Bun.sliceAnsi(output, 0, 7)).toBe(`${bgYellowBlack} `);
      expect(Bun.sliceAnsi(output, 0, 8)).toBe(`${bgYellowBlack}  `);
      expect(JSON.stringify(Bun.sliceAnsi("\u001B[31m" + output, 0, 4))).toBe(
        JSON.stringify("\u001B[43m\u001B[30m RUN\u001B[39m\u001B[49m"),
      );
    });

    test("closes all styles from multi-parameter SGR code at slice end", () => {
      const input = "\u001B[1;31mX";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("\u001B[1m\u001B[31mX\u001B[39m\u001B[22m");
    });

    test("preserves multi-parameter close codes after slice boundary", () => {
      const input = "\u001B[31;42mX\u001B[39m\u001B[49m";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("\u001B[31m\u001B[42mX\u001B[39m\u001B[49m");
    });

    test("retains only background style after foreground closes from multi-parameter SGR", () => {
      const input = "\u001B[31;42mX\u001B[39mY\u001B[49m";
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\u001B[42mY\u001B[49m");
    });

    test("overrides previous foreground styles cleanly", () => {
      const input = "\u001B[31mA\u001B[32mB";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("\u001B[31mA\u001B[32mB\u001B[39m");
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\u001B[32mB\u001B[39m");
    });

    test("handles reset mixed with start in one SGR sequence", () => {
      const input = "\u001B[32mA\u001B[0;31mB\u001B[39m";
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\u001B[31mB\u001B[39m");
    });

    test("does not include start codes from mixed SGR sequences after end boundary", () => {
      const input = "\u001B[32mA\u001B[0;31mB\u001B[39m";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("\u001B[32mA\u001B[39m");
    });

    test("does not include styles that start after end", () => {
      const input = `a\u001B[31mb\u001B[39m`;
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("a");
    });

    test("bold and dim are independent attributes that both close with 22", () => {
      // Both intensity flags must survive re-synthesis at the slice start.
      const input = "\x1b[1m\x1b[2mLoading dependencies...\x1b[22m";
      const once = Bun.sliceAnsi(input, 0, 10);
      expect(once).toBe("\x1b[1m\x1b[2mLoading de\x1b[22m");
      expect(Bun.sliceAnsi(once, 0, 5)).toBe("\x1b[1m\x1b[2mLoadi\x1b[22m");
      expect(Bun.sliceAnsi(input, 8, 15)).toBe("\x1b[1m\x1b[2mdepende\x1b[22m");
      expect(Bun.sliceAnsi("\x1b[1;2mLoading dependencies...\x1b[22m", 0, 10)).toBe("\x1b[1m\x1b[2mLoading de\x1b[22m");
      // dim then bold: both kept, in order.
      expect(Bun.sliceAnsi("\x1b[2m\x1b[1mtext\x1b[22m", 1, 3)).toBe("\x1b[2m\x1b[1mex\x1b[22m");
      // A 22 inside the slice clears both flags.
      expect(Bun.sliceAnsi("\x1b[1m\x1b[2mAB\x1b[22mCD", 1, 4)).toBe("\x1b[1m\x1b[2mB\x1b[22mCD");
    });

    test("supports SGR 58 underline color and its reset 59", () => {
      expect(Bun.sliceAnsi("\x1b[4m\x1b[58;5;196mERROR: file not found\x1b[59m\x1b[24m", 7, 21)).toBe(
        "\x1b[4m\x1b[58;5;196mfile not found\x1b[59m\x1b[24m",
      );
      expect(Bun.sliceAnsi("\x1b[4m\x1b[58;2;255;128;0mwarning text here\x1b[59m\x1b[24m", 0, 7)).toBe(
        "\x1b[4m\x1b[58;2;255;128;0mwarning\x1b[59m\x1b[24m",
      );
      // Colon sub-parameter forms are kept opaque and close with 59.
      expect(Bun.sliceAnsi("\x1b[58:5:196mERROR text\x1b[59m", 0, 5)).toBe("\x1b[58:5:196mERROR\x1b[59m");
      expect(Bun.sliceAnsi("\x1b[4m\x1b[58:2::255:128:0mwarning text\x1b[59m\x1b[24m", 0, 7)).toBe(
        "\x1b[4m\x1b[58:2::255:128:0mwarning\x1b[59m\x1b[24m",
      );
      // 59 alone is a close, not an opener.
      expect(Bun.sliceAnsi("\x1b[59mtext", 1, 3)).toBe("ex");
    });

    test("underline color is independent of foreground color and survives re-slicing", () => {
      const input = "\x1b[58;5;196munder\x1b[59mplain";
      expect(Bun.sliceAnsi(input, 5, 10)).toBe("plain");
      const once = Bun.sliceAnsi(input, 0, 5);
      expect(once).toBe("\x1b[58;5;196munder\x1b[59m");
      expect(Bun.sliceAnsi(once, 0, 2)).toBe("\x1b[58;5;196mun\x1b[59m");
      expect(Bun.sliceAnsi("\x1b[31m\x1b[58;2;1;2;3mAB\x1b[59m\x1b[39m", 1, 2)).toBe(
        "\x1b[31m\x1b[58;2;1;2;3mB\x1b[59m\x1b[39m",
      );
    });

    test("closes double underline, fraktur, framed/encircled and super/subscript", () => {
      // 4 single and 21 double underline are independent flags; both close with 24.
      expect(Bun.sliceAnsi("\x1b[21mdouble\x1b[24m normal", 7, 13)).toBe("normal");
      expect(Bun.sliceAnsi("\x1b[21mdouble\x1b[24m normal", 0, 6)).toBe("\x1b[21mdouble\x1b[24m");
      expect(Bun.sliceAnsi("\x1b[4m\x1b[21mtext\x1b[24m", 1, 3)).toBe("\x1b[4m\x1b[21mex\x1b[24m");
      expect(Bun.sliceAnsi("\x1b[21m\x1b[4mtext\x1b[24m", 1, 3)).toBe("\x1b[21m\x1b[4mex\x1b[24m");
      expect(Bun.sliceAnsi("\x1b[4m\x1b[21mAB\x1b[24mCD", 1, 4)).toBe("\x1b[4m\x1b[21mB\x1b[24mCD");
      // 20 fraktur closes with 23, independently of italic.
      expect(Bun.sliceAnsi("\x1b[20mfraktur\x1b[23m text", 8, 12)).toBe("text");
      expect(Bun.sliceAnsi("\x1b[3m\x1b[20mtext\x1b[23m", 0, 2)).toBe("\x1b[3m\x1b[20mte\x1b[23m");
      // 51 framed and 52 encircled are independent flags; both close with 54.
      expect(Bun.sliceAnsi("\x1b[51mframed\x1b[54m rest", 0, 3)).toBe("\x1b[51mfra\x1b[54m");
      expect(Bun.sliceAnsi("\x1b[52mcircled\x1b[54m", 1, 4)).toBe("\x1b[52mirc\x1b[54m");
      expect(Bun.sliceAnsi("\x1b[51m\x1b[52mtext\x1b[54m", 1, 3)).toBe("\x1b[51m\x1b[52mex\x1b[54m");
      // 73 superscript / 74 subscript close with 75.
      expect(Bun.sliceAnsi("x\x1b[73m2\x1b[75m + y", 0, 2)).toBe("x\x1b[73m2\x1b[75m");
      expect(Bun.sliceAnsi("\x1b[74msub\x1b[75m text", 4, 8)).toBe("text");
    });

    test("empty SGR parameters default to 0 (reset)", () => {
      expect(Bun.sliceAnsi("\x1b[31;mabc", 1, 3)).toBe("bc");
      expect(Bun.sliceAnsi("\x1b[31;mabc", 0, 3)).toBe("abc");
      expect(Bun.sliceAnsi("\x9b31;mabc", 1, 3)).toBe("bc");
      expect(Bun.sliceAnsi("\x1b[;31mabc", 1, 3)).toBe("\x1b[31mbc\x1b[39m");
      expect(Bun.sliceAnsi("\x1b[1;;31mabc", 1, 3)).toBe("\x1b[31mbc\x1b[39m");
      expect(Bun.sliceAnsi("\x1b[31mred\x1b[mplain", 3, 8)).toBe("plain");
    });
  });

  // ======================================================================
  // Control sequences (non-SGR)
  // ======================================================================

  describe("control sequences", () => {
    test("treats non-canonical ESC CSI m sequences as non-visible control codes", () => {
      const input = "\u001B[?25mA";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats non-canonical C1 CSI m sequences as non-visible control codes", () => {
      const input = "\u009B?25mA";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats non-SGR CSI control sequences as non-visible control codes", () => {
      const input = "\u001B[2KA";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats truncated CSI tails as non-visible control codes", () => {
      expect(Bun.sliceAnsi("\u001B[31", 0, 1)).toBe("");
      expect(Bun.sliceAnsi("\u009B31", 0, 1)).toBe("");
    });

    test("non-ASCII inside a CSI is payload; 'A' is the final byte (matches stringWidth/stripANSI)", () => {
      // A codepoint outside 0x20-0x7E cannot end a CSI, so the recognizer
      // scans past it to the first final byte — here the "A" (0x41).
      for (const input of ["\u001B[31\u0100A", "\u001B[\u0100A", "\u009B\u0100A"]) {
        expect({ input, slice: Bun.sliceAnsi(input, 0, 5), width: Bun.stringWidth(input) }).toEqual({
          input,
          slice: "",
          width: 0,
        });
        expect(Bun.stripANSI(input)).toBe("");
      }
      // Visible text after the completed CSI stays visible.
      expect(Bun.sliceAnsi("\u001B[\u0100Axy", 0, 5)).toBe("xy");
    });

    test("treats generic OSC control sequences as non-visible control codes", () => {
      const input = "\u001B]0;title\u0007A";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats DCS control strings as non-visible control codes", () => {
      const input = "\u001BP1;2;3+x\u001B\\A";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats C1 DCS control strings as non-visible control codes", () => {
      const input = "\u0090payload\u009CA";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats SOS control strings as non-visible control codes", () => {
      const input = "\u001BXpayload\u001B\\A";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats PM control strings as non-visible control codes", () => {
      const input = "\u001B^payload\u001B\\A";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats C1 APC control strings as non-visible control codes", () => {
      const input = "\u009Fpayload\u009CA";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("A");
    });

    test("treats standalone ST control sequences as non-visible control codes", () => {
      expect(Bun.sliceAnsi("\u001B\\A", 0, 1)).toBe("A");
      expect(Bun.sliceAnsi("\u009CA", 0, 1)).toBe("A");
    });

    test("treats two-byte and nF escape sequences as non-visible control codes", () => {
      expect(Bun.sliceAnsi("\u001B7A", 0, 1)).toBe("A"); // DECSC
      expect(Bun.sliceAnsi("\u001BcA", 0, 1)).toBe("A"); // RIS
      expect(Bun.sliceAnsi("\u001B=A", 0, 1)).toBe("A"); // keypad application mode
      expect(Bun.sliceAnsi("\u001B(BA", 0, 1)).toBe("A"); // charset designation
      expect(Bun.sliceAnsi("\u001B#8A", 0, 1)).toBe("A"); // DECALN
      // ESC restarts the sequence: ESC ESC c is one escape, not a visible 'c'.
      expect(Bun.sliceAnsi("\u001B\u001BcA", 0, 1)).toBe("A");
    });

    test("preserves style state across private CSI m control codes", () => {
      const input = "\u001B[31mA\u001B[?25mB\u001B[39m";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe(input);
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\u001B[31mB\u001B[39m");
    });

    test("preserves visible indexing with control strings before styled text", () => {
      const input = "\u001B]0;title\u0007\u001B[31mAB\u001B[39m";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("\u001B[31mA\u001B[39m");
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\u001B[31mB\u001B[39m");
    });

    test("preserves visible indexing with control strings between characters", () => {
      const input = "A\u001BP1;2;3+x\u001B\\B";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe(input);
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("B");
    });

    test("keeps C1 SGR CSI behavior", () => {
      const input = "\u009B31mred\u009B39m";
      expect(Bun.stripANSI(Bun.sliceAnsi(input, 0, 3))).toBe("red");
      expect(Bun.sliceAnsi(input, 1, 2)).toBe("\u009B31me\u001B[39m");
    });
  });

  // ======================================================================
  // OSC 8 Hyperlinks
  // ======================================================================

  describe("OSC 8 hyperlinks", () => {
    test("slice links", () => {
      const link = createHyperlink("Google", "https://google.com");
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
    });

    test("supports OSC 8 hyperlinks with ST terminator", () => {
      const link = createHyperlink("Google", "https://google.com", ANSI_STRING_TERMINATOR);
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
    });

    test("supports OSC 8 hyperlinks with mixed close terminator", () => {
      const link = createHyperlink("Google", "https://google.com", ANSI_STRING_TERMINATOR, ANSI_BELL);
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
    });

    test("supports OSC 8 hyperlinks with parameters", () => {
      const link = `${ESCAPE}]8;id=abc;https://google.com${ANSI_BELL}Google${ESCAPE}]8;;${ANSI_BELL}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 1, 4)).toBe(
        `${ESCAPE}]8;id=abc;https://google.com${ANSI_BELL}oog${ESCAPE}]8;;${ANSI_BELL}`,
      );
    });

    test("supports OSC 8 hyperlinks with parameters and ST terminator", () => {
      const link = `${ESCAPE}]8;id=abc;https://google.com${ANSI_STRING_TERMINATOR}Google${ESCAPE}]8;;${ANSI_STRING_TERMINATOR}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 2)).toBe(
        `${ESCAPE}]8;id=abc;https://google.com${ANSI_STRING_TERMINATOR}ogle${ESCAPE}]8;;${ANSI_STRING_TERMINATOR}`,
      );
    });

    test("supports ESC OSC 8 hyperlinks with C1 ST terminator", () => {
      const link = `${ESCAPE}]8;;https://google.com${C1_STRING_TERMINATOR}Google${ESCAPE}]8;;${C1_STRING_TERMINATOR}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 1, 4)).toBe(
        `${ESCAPE}]8;;https://google.com${C1_STRING_TERMINATOR}oog${ESCAPE}]8;;${C1_STRING_TERMINATOR}`,
      );
    });

    test("supports C1 OSC 8 hyperlinks with BEL terminator", () => {
      const link = `${C1_OSC}8;;https://google.com${ANSI_BELL}Google${C1_OSC}8;;${ANSI_BELL}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 1, 4)).toBe(`${C1_OSC}8;;https://google.com${ANSI_BELL}oog${C1_OSC}8;;${ANSI_BELL}`);
    });

    test("supports C1 OSC 8 hyperlinks with C1 ST terminator", () => {
      const link = `${C1_OSC}8;;https://google.com${C1_STRING_TERMINATOR}Google${C1_OSC}8;;${C1_STRING_TERMINATOR}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 2)).toBe(
        `${C1_OSC}8;;https://google.com${C1_STRING_TERMINATOR}ogle${C1_OSC}8;;${C1_STRING_TERMINATOR}`,
      );
    });

    test("supports C1 OSC 8 hyperlinks with parameters and ESC ST terminator", () => {
      const link = `${C1_OSC}8;id=abc;https://google.com${ANSI_STRING_TERMINATOR}Google${C1_OSC}8;;${ANSI_STRING_TERMINATOR}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 1, 4)).toBe(
        `${C1_OSC}8;id=abc;https://google.com${ANSI_STRING_TERMINATOR}oog${C1_OSC}8;;${ANSI_STRING_TERMINATOR}`,
      );
    });

    test("can slice each visible character from hyperlink", () => {
      const url = "https://google.com";
      const text = "Google";
      const link = createHyperlink(text, url);

      for (let index = 0; index < text.length; index++) {
        expect(Bun.sliceAnsi(link, index, index + 1)).toBe(createHyperlink(text.slice(index, index + 1), url));
      }
    });

    test("can slice partial hyperlink text", () => {
      const url = "https://google.com";
      const link = createHyperlink("Google", url);
      expect(Bun.sliceAnsi(link, 1, 4)).toBe(createHyperlink("oog", url));
    });

    test("can create an empty slice inside hyperlink text", () => {
      const link = createHyperlink("Google", "https://google.com");
      expect(Bun.sliceAnsi(link, 2, 2)).toBe("");
    });

    test("keeps outer styles when slicing after hyperlink text", () => {
      const input = `\u001B[31m${createHyperlink("AB", "https://example.com")}C\u001B[39m`;
      expect(Bun.sliceAnsi(input, 2, 3)).toBe("\u001B[31mC\u001B[39m");
    });

    test("supports hyperlinks that close with non-empty parameters", () => {
      const link = `${ESCAPE}]8;id=abc;https://google.com${ANSI_BELL}Google${ESCAPE}]8;id=abc;${ANSI_BELL}`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(link);
      expect(Bun.sliceAnsi(link, 0, 4)).toBe(
        `${ESCAPE}]8;id=abc;https://google.com${ANSI_BELL}Goog${ESCAPE}]8;;${ANSI_BELL}`,
      );
    });

    test("supports hyperlink slices with unicode surrogate pairs", () => {
      const url = "https://example.com";
      const link = createHyperlink("a🙂b", url);
      expect(Bun.sliceAnsi(link, 1, 3)).toBe(createHyperlink("🙂", url));
    });

    test("preserves grapheme clusters when slicing hyperlink text", () => {
      const url = "https://example.com";
      const link = createHyperlink("A👨‍👩‍👧‍👦B", url);
      expect(Bun.sliceAnsi(link, 1, 3)).toBe(createHyperlink("👨‍👩‍👧‍👦", url));
      expect(Bun.sliceAnsi(link, 2, 3)).toBe("");
    });

    test("can slice across plain text and hyperlink boundaries", () => {
      const url = "https://google.com";
      const input = `A${createHyperlink("Google", url)}B`;
      expect(Bun.sliceAnsi(input, 0, 2)).toBe(`A${createHyperlink("G", url)}`);
      expect(Bun.sliceAnsi(input, 6, 8)).toBe(`${createHyperlink("e", url)}B`);
    });

    test("can slice a hyperlink that remains open to the end", () => {
      const link = `${ESCAPE}]8;;https://google.com${ANSI_BELL}Google`;
      expect(Bun.sliceAnsi(link, 0, 6)).toBe(createHyperlink("Google", "https://google.com"));
    });

    test("can slice hyperlinks with nested style transitions", () => {
      const url = "https://example.com";
      const input = createHyperlink(`\u001B[31mR\u001B[39m\u001B[32mG\u001B[39m\u001B[34mB\u001B[39m`, url);
      assertVisibleSliceMatchesNative(input, 0, 3);
      assertVisibleSliceMatchesNative(input, 1, 3);
      assertVisibleSliceMatchesNative(input, 1, 2);
    });

    test("can slice styled hyperlink text without dropping styles", () => {
      const url = "https://example.com";
      const input = `\u001B[42m\u001B[30m${createHyperlink("\u001B[31mtest\u001B[39m", url)}\u001B[39m\u001B[49m`;
      assertVisibleSliceMatchesNative(input, 0, 4);
      assertVisibleSliceMatchesNative(input, 1, 3);
    });

    test("can slice multiple hyperlinks in one string", () => {
      const input = `${createHyperlink("one", "https://one.test")}-${createHyperlink("two", "https://two.test")}`;
      assertVisibleSliceMatchesNative(input, 0, 7);
      assertVisibleSliceMatchesNative(input, 1, 6);
      assertVisibleSliceMatchesNative(input, 3, 7);
    });

    test("can slice back-to-back hyperlinks", () => {
      const input = `${createHyperlink("A", "https://a.test")}${createHyperlink("B", "https://b.test")}${createHyperlink("C", "https://c.test")}`;
      assertVisibleSliceMatchesNative(input, 0, 3);
      assertVisibleSliceMatchesNative(input, 1, 3);
      assertVisibleSliceMatchesNative(input, 0, 2);
    });

    test("can slice through link boundaries with mixed terminators", () => {
      const input = `${createHyperlink("first", "https://one.test", ANSI_STRING_TERMINATOR)} ${createHyperlink("second", "https://two.test", ANSI_BELL, ANSI_STRING_TERMINATOR)}`;
      assertVisibleSliceMatchesNative(input, 0, 8);
      assertVisibleSliceMatchesNative(input, 2, 10);
      assertVisibleSliceMatchesNative(input, 5, 11);
    });

    test("supports fullwidth slices inside hyperlinks", () => {
      const link = createHyperlink("古古ab", "https://example.com");
      expect(stripForVisibleComparison(Bun.sliceAnsi(link, 0, 2))).toBe("古");
      expect(stripForVisibleComparison(Bun.sliceAnsi(link, 2, 4))).toBe("古");
      expect(stripForVisibleComparison(Bun.sliceAnsi(link, 4, 6))).toBe("ab");
    });

    test("returns empty for out-of-range start with active hyperlink before it", () => {
      const link = createHyperlink("Google", "https://google.com");
      expect(Bun.sliceAnsi(link, 100)).toBe("");
    });

    test("handles malformed OSC hyperlink input without throwing", () => {
      const malformedOpen = `${ESCAPE}]8;;https://example.comGoogle`;
      const malformedClose = `${ESCAPE}]8;;https://example.com${ANSI_BELL}Google${ESCAPE}]8;;`;

      expect(() => Bun.sliceAnsi(malformedOpen, 0, 3)).not.toThrow();
      expect(() => Bun.sliceAnsi(malformedClose, 0, 6)).not.toThrow();

      expect(Bun.sliceAnsi(malformedOpen, 0, 3).includes("null")).toBe(false);
      expect(Bun.sliceAnsi(malformedOpen, 0, 3).includes("undefined")).toBe(false);
      expect(Bun.sliceAnsi(malformedClose, 0, 6).includes("null")).toBe(false);
      expect(Bun.sliceAnsi(malformedClose, 0, 6).includes("undefined")).toBe(false);
    });

    test("treats malformed OSC tail as non-visible", () => {
      const input = `${ESCAPE}]8;;https://example.com${ANSI_BELL}link${ESCAPE}]8;;broken plain`;
      expect(stripForVisibleComparison(Bun.sliceAnsi(input, 0))).toBe("link");
    });

    test("can slice hyperlink with omitted end", () => {
      const link = createHyperlink("Google", "https://google.com");
      expect(Bun.sliceAnsi(link, 0)).toBe(link);
    });

    test("can slice from the middle of a hyperlink with omitted end", () => {
      const url = "https://google.com";
      const link = createHyperlink("Google", url);
      expect(Bun.sliceAnsi(link, 2)).toBe(createHyperlink("ogle", url));
    });

    test("does not include hyperlink escapes when slicing only outside linked text", () => {
      const input = `prefix ${createHyperlink("Google", "https://google.com")} suffix`;
      expect(Bun.sliceAnsi(input, 0, 3)).toBe("pre");
      expect(Bun.sliceAnsi(input, 14, 19)).toBe("suffi");
    });
  });

  // ======================================================================
  // Edge cases
  // ======================================================================

  describe("edge cases", () => {
    test("string is only ANSI codes", () => {
      const input = "\x1b[31m\x1b[39m";
      expect(Bun.sliceAnsi(input, 0, 0)).toBe("");
      // No visible characters, so nothing to include
      expect(Bun.sliceAnsi(input, 0, 5)).toBe("");
    });

    test("ANSI codes at beginning and end", () => {
      const input = "\x1b[1m\x1b[31mhello\x1b[39m\x1b[22m";
      expect(Bun.sliceAnsi(input, 0, 5)).toBe("\x1b[1m\x1b[31mhello\x1b[39m\x1b[22m");
    });

    test("multiple consecutive ANSI codes", () => {
      const input = "\x1b[1m\x1b[3m\x1b[31mhello\x1b[39m\x1b[23m\x1b[22m";
      expect(Bun.sliceAnsi(input, 0, 5)).toBe("\x1b[1m\x1b[3m\x1b[31mhello\x1b[39m\x1b[23m\x1b[22m");
      expect(Bun.sliceAnsi(input, 2, 5)).toBe("\x1b[1m\x1b[3m\x1b[31mllo\x1b[39m\x1b[23m\x1b[22m");
    });

    test("coerces non-string input to string", () => {
      expect(Bun.sliceAnsi(123 as any, 0, 2)).toBe("12");
      expect(Bun.sliceAnsi(true as any, 0, 2)).toBe("tr");
    });

    test("undefined and null start/end", () => {
      expect(Bun.sliceAnsi("hello", undefined, undefined)).toBe("hello");
      expect(Bun.sliceAnsi("hello", undefined, 3)).toBe("hel");
    });

    test("can create empty slices", () => {
      expect(Bun.sliceAnsi("test", 0, 0)).toBe("");
    });
  });

  // ======================================================================
  // Stress tests
  // ======================================================================

  describe("stress tests", () => {
    test("long string with scattered ANSI codes", () => {
      let input = "";
      for (let i = 0; i < 100; i++) {
        input += `\x1b[${31 + (i % 7)}m` + String.fromCharCode(65 + (i % 26));
      }
      input += "\x1b[0m";
      const result = Bun.sliceAnsi(input, 10, 20);
      const stripped = Bun.stripANSI(result);
      expect(stripped.length).toBe(10);
    });

    test("string with many full-width characters", () => {
      const input = "你".repeat(500);
      const result = Bun.sliceAnsi(input, 100, 200);
      expect(Bun.stringWidth(result)).toBe(100);
      expect(result.length).toBe(50);
    });

    test("mixed content performance", () => {
      const input = "\x1b[31m" + "hello 你好 👋 ".repeat(100) + "\x1b[39m";
      const result = Bun.sliceAnsi(input, 0, 50);
      expect(Bun.stringWidth(result)).toBeLessThanOrEqual(50);
    });

    test("main upstream test - various colored fixture slices", () => {
      // Build fixture: chalk.red('the ') + chalk.green('quick ') + chalk.blue('brown ') + chalk.cyan('fox ') + chalk.yellow('jumped ')
      const fixture =
        "\u001B[31mthe \u001B[39m\u001B[32mquick \u001B[39m\u001B[34mbrown \u001B[39m\u001B[36mfox \u001B[39m\u001B[33mjumped \u001B[39m";
      const stripped = Bun.stripANSI(fixture);

      // The slice should behave exactly as a regular JS slice behaves
      for (let index = 0; index < 20; index++) {
        for (let index2 = 19; index2 > index; index2--) {
          const nativeSlice = stripped.slice(index, index2);
          const ansiSlice = Bun.sliceAnsi(fixture, index, index2);
          expect(Bun.stripANSI(ansiSlice)).toBe(nativeSlice);
        }
      }
    });
  });

  // ======================================================================
  // Compatibility with Bun.stringWidth
  // ======================================================================

  describe("width consistency with Bun.stringWidth", () => {
    test("sliced width matches expected range", () => {
      const testCases = ["hello world", "\x1b[31mhello\x1b[39m world", "a\x1b[31mb\x1b[32mc\x1b[33md\x1b[0me"];

      for (const input of testCases) {
        const totalWidth = Bun.stringWidth(input);
        for (let start = 0; start < totalWidth; start++) {
          for (let end = start; end <= totalWidth; end++) {
            const sliced = Bun.sliceAnsi(input, start, end);
            const slicedWidth = Bun.stringWidth(sliced);
            expect(slicedWidth).toBeLessThanOrEqual(end - start);
          }
        }
      }
    });

    test("sliced width for wide chars does not exceed the range", () => {
      const wideTestCases = ["你好世界", "👋🎉🚀", "a你b好🇮🇱c1\uFE0F\u20E3世"];

      for (const input of wideTestCases) {
        const totalWidth = Bun.stringWidth(input);
        for (let start = 0; start < totalWidth; start++) {
          for (let end = start; end <= totalWidth; end++) {
            const sliced = Bun.sliceAnsi(input, start, end);
            const slicedWidth = Bun.stringWidth(sliced);
            expect(slicedWidth).toBeLessThanOrEqual(end - start);
          }
        }
      }
    });

    test("concatenated slices cover the full string", () => {
      const inputs = ["hello world", "你好世界test", "\x1b[31mhello\x1b[39m \x1b[32mworld\x1b[39m"];

      for (const input of inputs) {
        const totalWidth = Bun.stringWidth(input);
        const mid = Math.floor(totalWidth / 2);
        const left = Bun.sliceAnsi(input, 0, mid);
        const right = Bun.sliceAnsi(input, mid, totalWidth);
        const leftStripped = Bun.stripANSI(left);
        const rightStripped = Bun.stripANSI(right);
        expect(leftStripped + rightStripped).toBe(Bun.stripANSI(input));
      }
    });
  });

  // ======================================================================
  // Surrogate pairs
  // ======================================================================

  describe("surrogate pairs", () => {
    test("emoji that requires surrogate pairs", () => {
      const input = "a😀b";
      expect(Bun.sliceAnsi(input, 0, 1)).toBe("a");
      expect(Bun.sliceAnsi(input, 1, 3)).toBe("😀");
      expect(Bun.sliceAnsi(input, 3, 4)).toBe("b");
    });

    test("multiple surrogate pair characters", () => {
      const input = "😀😁😂";
      expect(Bun.sliceAnsi(input, 0, 2)).toBe("😀");
      expect(Bun.sliceAnsi(input, 2, 4)).toBe("😁");
      expect(Bun.sliceAnsi(input, 4, 6)).toBe("😂");
    });
  });

  // ======================================================================
  // Real-world scenarios
  // ======================================================================

  describe("real-world scenarios", () => {
    test("terminal progress bar", () => {
      const bar = "\x1b[32m████████\x1b[90m░░░░░░░░\x1b[39m 50%";
      const visible = Bun.sliceAnsi(bar, 0, 8);
      expect(Bun.stripANSI(visible)).toBe("████████");
    });

    test("colored log line", () => {
      const line = "\x1b[90m[2024-01-01]\x1b[39m \x1b[31mERROR\x1b[39m: Something broke";
      const ts = Bun.sliceAnsi(line, 0, 12);
      expect(Bun.stripANSI(ts)).toBe("[2024-01-01]");
    });

    test("colored table cell truncation", () => {
      const cell = "\x1b[1m\x1b[36mLong column header\x1b[39m\x1b[22m";
      const truncated = Bun.sliceAnsi(cell, 0, 10);
      expect(Bun.stringWidth(truncated)).toBeLessThanOrEqual(10);
      expect(Bun.stripANSI(truncated)).toBe("Long colum");
    });
  });

  // ======================================================================
  // Ellipsis option (cli-truncate replacement)
  // ======================================================================

  describe("ellipsis option", () => {
    const E = "\u2026"; // …
    const coder = "\u{1F469}\u200D\u{1F4BB}"; // 👩‍💻, one cluster, width 2

    test("end truncation", () => {
      // No cut → no ellipsis
      expect(Bun.sliceAnsi("unicorn", 0, 7, { ellipsis: E })).toBe("unicorn");
      expect(Bun.sliceAnsi("unicorn", 0, 20, { ellipsis: E })).toBe("unicorn");
      // Cut at end → ellipsis inside budget
      expect(Bun.sliceAnsi("unicorn", 0, 4, { ellipsis: E })).toBe("uni" + E);
      expect(Bun.sliceAnsi("unicorn", 0, 6, { ellipsis: E })).toBe("unico" + E);
      // Degenerate: budget == ellipsis width
      expect(Bun.sliceAnsi("unicorn", 0, 1, { ellipsis: E })).toBe(E);
    });

    test("start truncation via negative index", () => {
      // No cut → no ellipsis (whole string fits in -7 cols)
      expect(Bun.sliceAnsi("unicorn", -7, undefined, { ellipsis: E })).toBe("unicorn");
      // Cut at start → prefix ellipsis
      expect(Bun.sliceAnsi("unicorn", -5, undefined, { ellipsis: E })).toBe(E + "corn");
      expect(Bun.sliceAnsi("unicorn", -4, undefined, { ellipsis: E })).toBe(E + "orn");
    });

    test("SGR style inheritance", () => {
      const red = "\u001B[31m";
      const reset = "\u001B[39m";
      const text = `${red}unicorns${reset}`;

      // End ellipsis inherits red
      const endOut = Bun.sliceAnsi(text, 0, 5, { ellipsis: E });
      expect(endOut).toBe(`${red}unic${E}${reset}`);
      expect(Bun.stringWidth(endOut)).toBe(5);

      // Start ellipsis inherits red
      const startOut = Bun.sliceAnsi(text, -5, undefined, { ellipsis: E });
      expect(startOut).toBe(`${red}${E}orns${reset}`);
      expect(Bun.stringWidth(startOut)).toBe(5);
    });

    test("middle slice shows ellipsis at both cut edges", () => {
      // [2, 8) from "0123456789" (width 10) — both edges cut
      const out = Bun.sliceAnsi("0123456789", 2, 8, { ellipsis: E });
      // budget=6, ellipsisWidth=1 each side → 4 chars visible
      expect(out).toBe(`${E}3456${E}`);
      expect(Bun.stringWidth(out)).toBe(6);
    });

    test("ellipsis not hyperlinked but inherits SGR", () => {
      const text = "\u001B[31m\u001B]8;;https://example.com\u0007link text\u001B]8;;\u0007\u001B[39m";
      const out = Bun.sliceAnsi(text, 0, 5, { ellipsis: E });
      // Visible budget 5: 4 cols text + 1 col ellipsis
      expect(Bun.stringWidth(out)).toBe(5);
      expect(Bun.stripANSI(stripOscHyperlinks(out))).toBe("link" + E);
      // Ellipsis should appear AFTER hyperlink close (not linked) but BEFORE SGR close (red)
      expect(out.indexOf(E)).toBeGreaterThan(out.indexOf("\u0007link"));
      expect(out.indexOf(E)).toBeGreaterThan(out.lastIndexOf("\u001B]8;;"));
      expect(out.indexOf(E)).toBeLessThan(out.lastIndexOf("\u001B[39m"));
    });

    test("custom ellipsis string", () => {
      expect(Bun.sliceAnsi("unicorns", 0, 5, { ellipsis: "." })).toBe("unic.");
      expect(Bun.sliceAnsi("unicorns", 0, 5, { ellipsis: "..." })).toBe("un...");
    });

    test("wide characters with ellipsis", () => {
      // 安宁哈世界 = 5 CJK chars, each width 2 = 10 cols
      expect(Bun.sliceAnsi("\u5B89\u5B81\u54C8\u4E16\u754C", 0, 3, { ellipsis: E })).toBe("\u5B89" + E);
      expect(Bun.sliceAnsi("\u5B89\u5B81\u54C8\u4E16\u754C", 0, 5, { ellipsis: E })).toBe("\u5B89\u5B81" + E);
    });

    test("empty ellipsis behaves like plain slice", () => {
      expect(Bun.sliceAnsi("unicorn", 0, 4, { ellipsis: "" })).toBe("unic");
    });

    test("no ellipsis when not cut", () => {
      // short string, large range: no cut, no ellipsis
      expect(Bun.sliceAnsi("hi", 0, 100, { ellipsis: E })).toBe("hi");
      expect(Bun.sliceAnsi("hi", -100, undefined, { ellipsis: E })).toBe("hi");
    });

    test("string shorthand for ellipsis", () => {
      // 4th arg as bare string is equivalent to { ellipsis: string }
      expect(Bun.sliceAnsi("unicorn", 0, 4, E)).toBe("uni" + E);
      expect(Bun.sliceAnsi("unicorn", -4, undefined, E)).toBe(E + "orn");
      expect(Bun.sliceAnsi("unicorn", 0, 4, ".")).toBe("uni.");
    });

    test("trailing zero-width clusters do not trigger the end ellipsis", () => {
      // A zero-width cluster (LF/CR/ZWSP/tab) landing exactly at the end
      // boundary must not count as a cut: nothing visible was discarded.
      // Each non-ASCII case is paired with its ASCII fast-path equivalent
      // (same column shape) which was already correct.
      expect(Bun.sliceAnsi("abcX", 0, 4, { ellipsis: E })).toBe("abcX");
      expect(Bun.sliceAnsi("abcX\n", 0, 4, { ellipsis: E })).toBe("abcX");
      expect(Bun.sliceAnsi("abcX\r\n", 0, 4, { ellipsis: E })).toBe("abcX");
      expect(Bun.sliceAnsi("abcX\u200b", 0, 4, { ellipsis: E })).toBe("abcX");
      expect(Bun.sliceAnsi("abcX\t", 0, 4, { ellipsis: E })).toBe("abcX");
      expect(Bun.sliceAnsi("abcX\n\n\n", 0, 4, { ellipsis: E })).toBe("abcX");
      expect(Bun.sliceAnsi("ЖЗИК\n", 0, 4, { ellipsis: E })).toBe("ЖЗИК");
      expect(Bun.sliceAnsi("ЖЗИ\n", 0, 3, { ellipsis: ">>" })).toBe("ЖЗИ");
      expect(Bun.sliceAnsi("ab漢\n", 0, 4, { ellipsis: E })).toBe("ab漢");
      expect(Bun.sliceAnsi("hi\n", 0, 2, { ellipsis: ">>" })).toBe("hi");
      expect(Bun.sliceAnsi("ЖЗ\n", 0, 2, { ellipsis: ">>" })).toBe("ЖЗ");
      expect(Bun.sliceAnsi("h\n", 0, 1, { ellipsis: E })).toBe("h");
      expect(Bun.sliceAnsi("a\u200b", 0, 1, { ellipsis: ">>" })).toBe("a");
      // Negative start with no end cut is unbounded: trailing zero-width kept.
      expect(Bun.sliceAnsi("a\n", -1, undefined, { ellipsis: ">>" })).toBe("a\n");
      // Leading ANSI forces the streaming walk even for ASCII visible chars.
      expect(Bun.sliceAnsi("\x1b[0mabcX\n", 0, 4, { ellipsis: E })).toBe("abcX");
      // Visible content after the zero-width tail IS a cut.
      expect(Bun.sliceAnsi("abcX\nY", 0, 4, { ellipsis: E })).toBe("abc" + E);
      expect(Bun.sliceAnsi("abcX\n\nY", 0, 4, { ellipsis: E })).toBe("abc" + E);
      expect(Bun.sliceAnsi("ЖЗИК\nЛ", 0, 4, { ellipsis: E })).toBe("ЖЗИ" + E);
      expect(Bun.sliceAnsi("\x1b[0mabcX\nY", 0, 4, { ellipsis: E })).toBe("abc" + E);
      // A zero-width codepoint at end that leads a visible cluster (GB9b
      // Prepend, keycap via Extend, SpacingMark) is a cut once the cluster
      // width resolves at EOF.
      expect(Bun.sliceAnsi("abcX\u0600Y", 0, 4, { ellipsis: E })).toBe("abc" + E);
      expect(Bun.sliceAnsi("abcX\u0600YZ", 0, 4, { ellipsis: E })).toBe("abc" + E);
      expect(Bun.sliceAnsi("ЖЗИК\u0600\u0661", 0, 4, { ellipsis: E })).toBe("ЖЗИ" + E);
      expect(Bun.sliceAnsi("ЖЗИК\u200b\u20E3", 0, 4, { ellipsis: E })).toBe("ЖЗИ" + E);
      expect(Bun.sliceAnsi("ЖЗИК\n\u20E3", 0, 4, { ellipsis: E })).toBe("ЖЗИ" + E);
      expect(Bun.sliceAnsi("ЖЗИК\u200b\u0903", 0, 4, { ellipsis: E })).toBe("ЖЗИ" + E);
      expect(Bun.sliceAnsi("abcX\u0600", 0, 4, { ellipsis: E })).toBe("abcX");
      // start > 0 (start ellipsis budgeted) with a zero-width tail: spec
      // zone kept, no end ellipsis.
      expect(Bun.sliceAnsi("ЖЗИКЛ\n", 1, 5, { ellipsis: E })).toBe(E + "ИКЛ");
      expect(Bun.sliceAnsi("abcde\n", 1, 5, { ellipsis: E })).toBe(E + "cde");
      expect(Bun.sliceAnsi("\x1b[0mabcde\n", 1, 5, { ellipsis: E })).toBe(E + "cde");
      expect(Bun.sliceAnsi("ЖЗИКЛ\nМ", 1, 5, { ellipsis: E })).toBe(E + "ИК" + E);
      // Trailing close SGR after spec-zone content keeps input order when
      // the zone is kept.
      expect(Bun.sliceAnsi("\x1b[31mЖЗИК\x1b[0m", 0, 4, { ellipsis: E })).toBe("\x1b[31mЖЗИК\x1b[0m");
      expect(Bun.sliceAnsi("\x1b[31mЖЗИК\n\x1b[0m", 0, 4, { ellipsis: E })).toBe("\x1b[31mЖЗИК\x1b[0m");
      expect(Bun.sliceAnsi("\x1b[31mЖЗИК\x1b[39m\n", 0, 4, { ellipsis: E })).toBe("\x1b[31mЖЗИК\x1b[39m");
    });

    test("wide char overflowing end at EOF is a cut (lazy path)", () => {
      // U+6F22 is width 2. When it is the last cluster and its width extends
      // past the requested end, the lazy-cutEnd path must emit the ellipsis
      // just like the ASCII fast path and the negative-index path do.
      expect(Bun.sliceAnsi("ab漢", 0, 3, { ellipsis: E })).toBe("ab" + E);
      expect(Bun.sliceAnsi("abc漢", 0, 4, { ellipsis: E })).toBe("abc" + E);
      expect(Bun.sliceAnsi("漢漢", 0, 3, { ellipsis: E })).toBe("漢" + E);
      expect(Bun.sliceAnsi("ab漢漢", 0, 5, { ellipsis: E })).toBe("ab漢" + E);
      // Multi-column ellipsis budget.
      expect(Bun.sliceAnsi("abcd漢", 0, 5, { ellipsis: ">>" })).toBe("abc>>");
      // The ellipsis inherits the active SGR (matches the end=-1 path). A
      // close that follows the cut cluster is dropped and re-synthesized.
      const red = "\x1b[31m",
        reset = "\x1b[39m";
      expect(Bun.sliceAnsi(red + "ab漢", 0, 3, { ellipsis: E })).toBe(red + "ab" + E + reset);
      expect(Bun.sliceAnsi(red + "ab漢" + reset, 0, 3, { ellipsis: E })).toBe(red + "ab" + E + reset);
      expect(Bun.sliceAnsi(red + "ab漢" + reset + "x", 0, 3, { ellipsis: E })).toBe(red + "ab" + E + reset);
      expect(Bun.sliceAnsi(red + "ab漢\x1b[0m", 0, 3, { ellipsis: E })).toBe(red + "ab" + E + reset);
      // A close that lands BEFORE the cut cluster is passed through in
      // order and the ellipsis follows it (matches the known-cutEnd path).
      expect(Bun.sliceAnsi(red + "ab漢" + reset + "xy", 0, 5, { ellipsis: E })).toBe(red + "ab漢" + reset + E);
      expect(Bun.sliceAnsi(red + "ab漢" + reset + "xy", 0, -1, { ellipsis: E })).toBe(red + "ab漢" + reset + E);
      // start > 0: start ellipsis budgeted first, same EOF overflow detection.
      expect(Bun.sliceAnsi("xyab漢", 2, 5, { ellipsis: E })).toBe(E + "b" + E);
      expect(Bun.sliceAnsi("xyab漢", 2, 6, { ellipsis: E })).toBe(E + "b漢");
      // 8-bit (LChar) instantiation: U+00A7 is width 2 under ambiguousIsNarrow:false.
      expect(Bun.sliceAnsi("ab\u00A7", 0, 3, { ellipsis: ".", ambiguousIsNarrow: false })).toBe("ab.");
      expect(Bun.sliceAnsi("ab\u00A7", 0, 4, { ellipsis: ".", ambiguousIsNarrow: false })).toBe("ab\u00A7");
      // Exact fit (total width == end) is not a cut.
      expect(Bun.sliceAnsi("ab漢", 0, 4, { ellipsis: E })).toBe("ab漢");
      expect(Bun.sliceAnsi("a漢", 0, 3, { ellipsis: E })).toBe("a漢");
      expect(Bun.sliceAnsi("a漢b", 0, 4, { ellipsis: E })).toBe("a漢b");
      expect(Bun.sliceAnsi("abcd漢", 0, 6, { ellipsis: ">>" })).toBe("abcd漢");
      // Equivalence with the paths that already got this right.
      expect(Bun.sliceAnsi("ab漢", 0, 3, { ellipsis: E })).toBe(Bun.sliceAnsi("ab漢", 0, -1, { ellipsis: E }));
      expect(Bun.sliceAnsi("ab漢", 0, 3, { ellipsis: E })).toBe(Bun.sliceAnsi("ab漢x", 0, 3, { ellipsis: E }));
      expect(Bun.sliceAnsi("xyab漢", 2, 5, { ellipsis: E })).toBe(Bun.sliceAnsi("xyab漢", 2, -1, { ellipsis: E }));
      expect(Bun.sliceAnsi(red + "ab漢" + reset, 0, 3, { ellipsis: E })).toBe(
        Bun.sliceAnsi(red + "ab漢" + reset, 0, -1, { ellipsis: E }),
      );
      expect(Bun.sliceAnsi(red + "ab漢" + reset + "x", 0, 3, { ellipsis: E })).toBe(
        Bun.sliceAnsi(red + "ab漢" + reset + "x", 0, -2, { ellipsis: E }),
      );
      expect(Bun.stringWidth(Bun.sliceAnsi("ab漢", 0, 3, { ellipsis: E }))).toBe(3);
    });

    test("a cluster that does not fit beside the ellipsis goes with the cut", () => {
      // The ellipsis is counted against the range, so the content has to end
      // by `end - width(ellipsis)`. A wide cluster that starts before that
      // column and extends past it is dropped, as cli-truncate does, so the
      // kept text and the ellipsis fit the range.
      expect(Bun.sliceAnsi("安宁哈", 0, 4, { ellipsis: E })).toBe("安" + E);
      expect(Bun.sliceAnsi("安宁哈", 0, 2, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("a安宁哈", 0, 3, { ellipsis: E })).toBe("a" + E);
      expect(Bun.sliceAnsi("🙂🙂🙂", 0, 4, { ellipsis: E })).toBe("🙂" + E);
      expect(Bun.sliceAnsi("ab漢xy", 0, 4, { ellipsis: E })).toBe("ab" + E);
      expect(Bun.sliceAnsi("abc漢xy", 0, 6, { ellipsis: ">>" })).toBe("abc>>");
      // The dropped cluster is kept when nothing is cut.
      expect(Bun.sliceAnsi("安宁", 0, 4, { ellipsis: E })).toBe("安宁");
      expect(Bun.sliceAnsi("a安宁", 0, 5, { ellipsis: E })).toBe("a安宁");
      expect(Bun.sliceAnsi("a安\n", 0, 3, { ellipsis: E })).toBe("a安");
      // Negative end (the cut is known up front) agrees.
      expect(Bun.sliceAnsi("安宁哈", 0, -2, { ellipsis: E })).toBe("安" + E);
      expect(Bun.sliceAnsi("a漢b", 0, -1, { ellipsis: E })).toBe("a" + E);
      expect(Bun.sliceAnsi("漢x", 0, -1, { ellipsis: E })).toBe(E);
      // The cluster that does not fit comes after a kept cluster of several codepoints.
      expect(Bun.sliceAnsi(coder + "a" + coder + "xyz", 0, 5, { ellipsis: E })).toBe(coder + "a" + E);
      // A conjunct is one cluster that is wider than 2 columns.
      const conjunct = "\u0915\u094D\u0937\u094D\u092E\u094D\u092F"; // क्ष्म्य, width 4
      expect(Bun.stringWidth(conjunct)).toBe(4);
      expect(Bun.sliceAnsi(conjunct + "xyz", 0, 3, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi(conjunct + "xyz", 0, 5, { ellipsis: E })).toBe(conjunct + E);
      expect(Bun.sliceAnsi("a" + conjunct, 0, -1, { ellipsis: E })).toBe("a" + E);
      // Both edges cut.
      expect(Bun.sliceAnsi("xy安宁", 1, 5, { ellipsis: E })).toBe(E + "安" + E);
      expect(Bun.sliceAnsi("xy安宁", 1, 6, { ellipsis: E })).toBe(E + "安宁");
      expect(Bun.sliceAnsi("xy安宁哈", 1, 4, { ellipsis: E })).toBe(E + E);
      expect(Bun.sliceAnsi("xy安宁哈", 1, -4, { ellipsis: E })).toBe(E + E);
      // Start ellipsis only (no room for an end ellipsis): same rule at `end`.
      expect(Bun.sliceAnsi("xy安宁哈", 1, 3, { ellipsis: E })).toBe(E);
      // A wide cluster dropped at `start` leaves a column. A cluster that starts before the content end may run into it.
      expect(Bun.sliceAnsi("abc🙂漢,🙂", 1, 9, { ellipsis: "..." })).toBe("...漢...");
      expect(Bun.sliceAnsi("abc🙂漢,🙂", 1, -1, { ellipsis: "..." })).toBe("...漢...");
      // The same when the first kept cluster starts a run of ASCII (bulk path).
      expect(Bun.sliceAnsi("a🙂\x1b[0mbcd漢xyz", 1, 8, { ellipsis: E })).toBe(E + "bcd漢" + E);
      // Without an end there is no end ellipsis, and nothing is dropped there.
      expect(Bun.sliceAnsi("a🙂bc", 1, undefined, { ellipsis: E })).toBe(E + "bc");
      // Only a cluster that was kept can be dropped. This one starts before
      // `start`, is not kept, and is wide enough to end past the content end.
      const wide7 = ["\u0915", "\u0937", "\u092E", "\u092F", "\u0930", "\u0932", "\u0935"].join("\u094D");
      expect(Bun.stringWidth(wide7)).toBe(7);
      expect(Bun.sliceAnsi(wide7 + "abcdefgh", 1, 9, { ellipsis: "..." })).toBe("......");
      expect(Bun.sliceAnsi(wide7 + "\x1b[0mabcdefgh", 1, 9, { ellipsis: "..." })).toBe("......");
      // As before this change, "a" starts in the columns of the end ellipsis and is not kept, and the
      // negative form of the same range returns one ellipsis.
      expect(Bun.sliceAnsi(wide7 + "abcdefgh", 1, -6, { ellipsis: "..." })).toBe("...");
      // Only a cluster that starts before the content end counts. One that
      // starts AT that column with a zero-width Prepend (U+0600) and turns
      // wide when 漢 joins it is a plain cut, as before.
      expect(Bun.sliceAnsi("ЖЗИ\u0600漢К", 0, -2, { ellipsis: E })).toBe("ЖЗИ" + E);
      expect(Bun.sliceAnsi("ab" + coder + "Ж\u0600漢К", 0, -2, { ellipsis: E })).toBe("ab" + coder + "Ж" + E);
      expect(Bun.sliceAnsi("ab" + coder + "Ж\u0600漢\x1b[0mxyz", 0, -4, { ellipsis: E })).toBe("ab" + coder + "Ж" + E);
      expect(Bun.sliceAnsi("ab" + coder + "Ж\u0600漢", 0, -1, { ellipsis: E })).toBe("ab" + coder + "Ж" + E);
      // 8-bit input: U+00A7 is 2 columns under ambiguousIsNarrow: false.
      expect(Bun.sliceAnsi("a\u00A7\u00A7\u00A7", 0, 3, { ellipsis: ".", ambiguousIsNarrow: false })).toBe("a.");
      // A run of ASCII after the dropped cluster (bulk path).
      expect(Bun.sliceAnsi("\x1b[0ma漢bcdefgh", 0, 3, { ellipsis: E })).toBe("a" + E);
      expect(Bun.sliceAnsi("\x1b[0ma漢bcdefgh", 0, -7, { ellipsis: E })).toBe("a" + E);
      // A cluster of exactly two codepoints (a flag).
      expect(Bun.sliceAnsi("ab\u{1F1FA}\u{1F1F8}xyz", 0, 4, { ellipsis: E })).toBe("ab" + E);
      // A wide cluster that starts with ASCII (a keycap).
      const keycap = "1\uFE0F\u20E3";
      expect(Bun.sliceAnsi("漢ab" + keycap + "xyz", 0, 6, { ellipsis: E })).toBe("漢ab" + E);
      // A cluster dropped at `start` leaves 3 columns, at the per-codepoint and at the bulk ASCII include.
      expect(Bun.sliceAnsi("a" + conjunct + "b" + conjunct + "xyz", 1, 8, { ellipsis: E })).toBe(
        E + "b" + conjunct + E,
      );
      const conjunct3 = "\u0915\u094D\u0937\u094D\u092E";
      expect(Bun.sliceAnsi("a" + conjunct3 + "\x1b[0mbc" + conjunct + "xyz", 1, 9, { ellipsis: E })).toBe(
        E + "bc" + conjunct + E,
      );
      // The last cluster ends exactly at the content end.
      expect(Bun.sliceAnsi("a" + conjunct3 + "b" + conjunct, 1, 8, { ellipsis: E })).toBe(E + "b" + conjunct + E);
      // A zero-width codepoint at the end of the range, then a visible one.
      expect(Bun.sliceAnsi("a安\nb", 0, 3, { ellipsis: E })).toBe("a" + E);
      // A control sequence inside a cluster that is kept stays where it is.
      expect(Bun.sliceAnsi("ab\u{1F469}\x1b[2K\u200D\u{1F4BB}xyz", 0, 5, { ellipsis: E })).toBe(
        "ab\u{1F469}\x1b[2K\u200D\u{1F4BB}" + E,
      );
      // A cut with nothing tentative: a close code after the last kept cluster stays before the ellipsis, an open code is dropped.
      const red = "\x1b[31m",
        green = "\x1b[32m",
        reset = "\x1b[39m";
      const closeAtCut = "a\u{1F642}x" + red + "漢" + reset + "yz";
      const openAtCut = "a\u{1F642}x" + red + "漢" + green + "yz" + reset;
      for (const end of [6, -2]) {
        expect(Bun.sliceAnsi(closeAtCut, 1, end, { ellipsis: E })).toBe(E + "x" + red + "漢" + reset + E);
        expect(Bun.sliceAnsi(openAtCut, 1, end, { ellipsis: E })).toBe(E + "x" + red + "漢" + E + reset);
      }
    });

    test("ANSI inside or after the cluster at the cut", () => {
      // The ellipsis takes the style that was active where the dropped
      // cluster started, and ANSI inside or after that cluster goes with it.
      const red = "\x1b[31m",
        green = "\x1b[32m",
        bold = "\x1b[1m",
        reset = "\x1b[39m";
      const conjunct = "\u0915\u094D\u0937\u094D\u092E\u094D\u092F"; // क्ष्म्य, width 4
      expect(Bun.sliceAnsi(red + "ab漢" + reset + "xy", 0, 4, { ellipsis: E })).toBe(red + "ab" + E + reset);
      expect(Bun.sliceAnsi("ab" + red + "漢xy" + reset, 0, 4, { ellipsis: E })).toBe("ab" + red + E + reset);
      expect(Bun.sliceAnsi("ab\u{1F469}" + red + "\u200D\u{1F4BB}xyz", 0, 4, { ellipsis: E })).toBe("ab" + E);
      expect(Bun.sliceAnsi(red + "ab\u{1F469}" + reset + "\u200D\u{1F4BB}xyz", 0, 4, { ellipsis: E })).toBe(
        red + "ab" + E + reset,
      );
      expect(Bun.sliceAnsi(red + "ab\u{1F469}" + reset + "\u200D\u{1F4BB}xyz", 0, -3, { ellipsis: E })).toBe(
        red + "ab" + E + reset,
      );
      expect(Bun.sliceAnsi("ab\u{1F469}" + red + "\u200D\u{1F4BB}", 0, 4, { ellipsis: E })).toBe(
        "ab\u{1F469}" + red + "\u200D\u{1F4BB}" + reset,
      );
      expect(Bun.sliceAnsi(red + "a" + conjunct + reset, 0, -1, { ellipsis: E })).toBe(red + "a" + E + reset);
      // Same for an OSC 8 hyperlink that opens or closes inside that cluster.
      const linkOpen = "\x1b]8;;http://x\x07",
        linkClose = "\x1b]8;;\x07";
      for (const end of [4, -3]) {
        expect(Bun.sliceAnsi(linkOpen + "ab" + coder + "xyz" + linkClose, 0, end, { ellipsis: E })).toBe(
          linkOpen + "ab" + linkClose + E,
        );
        expect(
          Bun.sliceAnsi("ab\u{1F469}" + linkOpen + "\u200D\u{1F4BB}xyz" + linkClose, 0, end, { ellipsis: E }),
        ).toBe("ab" + E);
        expect(
          Bun.sliceAnsi(linkOpen + "ab\u{1F469}" + linkClose + "\u200D\u{1F4BB}xyz", 0, end, { ellipsis: E }),
        ).toBe(linkOpen + "ab" + linkClose + E);
      }
      // ANSI right after the dropped cluster: 8-bit input, a surrogate pair, a conjunct with ANSI inside it.
      expect(
        Bun.sliceAnsi("a\u00A7" + red + "\u00A7\u00A7" + reset, 0, 3, { ellipsis: ".", ambiguousIsNarrow: false }),
      ).toBe("a.");
      expect(Bun.sliceAnsi("ab🙂" + red + "xy" + reset, 0, 4, { ellipsis: E })).toBe("ab" + E);
      expect(Bun.sliceAnsi("a\u0915" + red + "\u094D\u0937" + reset + "xyz", 0, 3, { ellipsis: E })).toBe("a" + E);
      expect(Bun.sliceAnsi("abcdefgh\u0915\u094D\u0937" + reset + "xyz", 0, 10, { ellipsis: E })).toBe("abcdefgh" + E);
      // The dropped cluster ends inside the columns of a 2-column ellipsis.
      expect(Bun.sliceAnsi("abc漢" + red + "xy" + reset, 0, 6, { ellipsis: ">>" })).toBe("abc>>");
      expect(Bun.sliceAnsi("abc漢" + red + "世界" + reset, 0, 6, { ellipsis: ">>" })).toBe("abc>>");
      expect(Bun.sliceAnsi("abc漢xyzw", 0, 6, { ellipsis: ">>" })).toBe("abc>>");
      expect(Bun.sliceAnsi("abc漢" + red + "x" + reset, 0, 6, { ellipsis: ">>" })).toBe("abc漢" + red + "x" + reset);
      expect(Bun.sliceAnsi(red + "abc\u{1F469}" + reset + "\u200D\u{1F4BB}世界", 0, 6, { ellipsis: ">>" })).toBe(
        red + "abc>>" + reset,
      );
      // A cluster with ANSI inside it that starts in those columns: the styles from where they start still apply.
      expect(Bun.sliceAnsi("abcde\x1b[32m\u{1F469}" + red + "\u200D\u{1F4BB}xyz", 0, 6, { ellipsis: ">>" })).toBe(
        "abcd>>",
      );

      // Two sequences inside the dropped cluster: no style or link is left open, and none is closed twice.
      const twoOpens = "ab\u{1F469}" + red + "\u200D" + bold + "\u{1F4BB}xyz";
      const closeReopen = red + "ab\u{1F469}" + reset + "\u200D" + red + "\u{1F4BB}xyz";
      const linkCloseReopen = linkOpen + "ab\u{1F469}" + linkClose + "\u200D" + linkOpen + "\u{1F4BB}xyz";
      // A cluster that is kept has ANSI inside it, and the next cluster is dropped.
      const kept = "e" + red + "\u0301a";
      for (const end of [4, -3]) {
        expect(Bun.sliceAnsi(twoOpens, 0, end, { ellipsis: E })).toBe("ab" + E);
        expect(Bun.sliceAnsi(closeReopen, 0, end, { ellipsis: E })).toBe(red + "ab" + E + reset);
        expect(Bun.sliceAnsi(linkCloseReopen, 0, end, { ellipsis: E })).toBe(linkOpen + "ab" + linkClose + E);
        expect(Bun.sliceAnsi(kept + "漢xyz", 0, end, { ellipsis: E })).toBe(kept + E + reset);
        expect(Bun.sliceAnsi(kept + coder + "xyz", 0, end, { ellipsis: E })).toBe(kept + E + reset);
        expect(Bun.sliceAnsi(kept + "\u{1F469}" + bold + "\u200D\u{1F4BB}xyz", 0, end, { ellipsis: E })).toBe(
          kept + E + reset,
        );
      }
      // A cluster that is kept holds its sequences in their place, and the close codes count them.
      const linkInside = "ab\u{1F469}" + linkOpen + "\u200D\u{1F4BB}";
      const styleInside = "ab\u{1F469}" + red + "\u200D\u{1F4BB}";
      for (const end of [5, -2]) {
        expect(Bun.sliceAnsi(linkInside + "xyz", 0, end, { ellipsis: E })).toBe(linkInside + linkClose + E);
        expect(Bun.sliceAnsi(styleInside + "xyz", 0, end, { ellipsis: E })).toBe(styleInside + E + reset);
      }
      const twoStyles = "ab\u{1F469}" + red + bold + "\u200D\u{1F4BB}";
      const linkAndStyle = "ab\u{1F469}" + linkOpen + red + "\u200D\u{1F4BB}";
      for (const end of [6, -1]) {
        expect(Bun.sliceAnsi(twoStyles + "xyz", 0, end, { ellipsis: E })).toBe(
          twoStyles + "x" + E + "\x1b[22m" + reset,
        );
        expect(Bun.sliceAnsi(linkAndStyle + "xyz", 0, end, { ellipsis: E })).toBe(
          linkAndStyle + "x" + linkClose + E + reset,
        );
      }
      expect(Bun.sliceAnsi(twoStyles + "xyz", 0, 7, { ellipsis: E })).toBe(twoStyles + "xyz" + "\x1b[22m" + reset);
      // A sequence that is not a 7-bit SGR code or a hyperlink: CSI, OSC 0, C1 SGR, SGR with colons.
      for (const sequence of ["\x1b[2K", "\x1b]0;t\x07", "\x9b32m", "\x1b[38:5:1m"]) {
        const s = "abcdefgh\u{1F469}" + sequence + "\u200D\u{1F4BB}xyz";
        expect(Bun.sliceAnsi(s, 0, 10, { ellipsis: E })).toBe("abcdefgh" + E);
        expect(Bun.sliceAnsi(s, 0, -3, { ellipsis: E })).toBe("abcdefgh" + E);
        // Nothing is cut: the sequence stays where it is.
        expect(Bun.stripANSI(Bun.sliceAnsi(s, 0, 13, { ellipsis: E }))).toBe(Bun.stripANSI(s));
      }
    });

    test("degenerate ranges return the bare ellipsis (matches ASCII fast path)", () => {
      // When a side is cut but the ellipsis leaves no room, the ASCII fast
      // path returns just the ellipsis; the streaming walk must agree.
      const e = { ellipsis: ">>" };
      // Start cut, start budget pushes `start` past all content.
      expect(Bun.sliceAnsi("ЖЗИ", 1, 4)).toBe("ЗИ");
      expect(Bun.sliceAnsi("ЖЗИ", 1, 4, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗИ", 2, 5, e)).toBe(">>");
      expect(Bun.sliceAnsi("abc", 1, 4, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗИ", -2, undefined, e)).toBe(">>");
      // Original range empty (start >= totalW): still empty, no ellipsis.
      expect(Bun.sliceAnsi("ЖЗИ", 3, 6, e)).toBe("");
      expect(Bun.sliceAnsi("Ж", 1, 2, e)).toBe("");
      // End cut only.
      expect(Bun.sliceAnsi("abc", 0, 1, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗИ", 0, 1, e)).toBe(">>");
      expect(Bun.sliceAnsi("abc", 0, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗИ", 0, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("\x1b[0mabc", 0, 1, e)).toBe(">>");
      expect(Bun.sliceAnsi("Ж\u0600Y", 0, 1, e)).toBe(">>");
      // Start cut only (string ends exactly at the range end).
      expect(Bun.sliceAnsi("abc", 1, 3, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗИ", 1, 3, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗ", 1, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("ab", 1, 2, e)).toBe(">>");
      // Both sides cut.
      expect(Bun.sliceAnsi("abc", 1, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("ЖЗИ", 1, 2, e)).toBe(">>");
      // Start-cut with a trailing newline still returns the ellipsis
      // (the start cut is what makes it degenerate, not the end).
      expect(Bun.sliceAnsi("ЖЗ\n", 1, 2, e)).toBe(">>");
      // Start budget consumed the whole range and only zero-width clusters
      // (tab/LF/ZWSP) lie at the original start: still the bare ellipsis,
      // same as the visible-content case above. Plain slice is non-empty.
      expect(Bun.sliceAnsi("a\t", 1, 3)).toBe("\t");
      expect(Bun.sliceAnsi("a\t", 1, 3, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("a\x1b[31m\t", 1, 3, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("Ж\t", 1, 3, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("a\n", 1, 3, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("a\u200b", 1, 3, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("ab\t", 2, 4, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("ЖЗ\t", 2, 4, { ellipsis: E })).toBe(E);
      expect(Bun.sliceAnsi("a\t\t", 1, 3, { ellipsis: E })).toBe(E);
      // Same, but ellipsisWidth >= range so no start budget was applied and
      // `include` flipped true on the zero-width cluster: still the ellipsis.
      expect(Bun.sliceAnsi("Ж\t", 1, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("a\t", 1, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("a\u200b", 1, 2, e)).toBe(">>");
      expect(Bun.sliceAnsi("a\x1b[31m\t", 1, 3, e)).toBe(">>");
      expect(Bun.sliceAnsi("a\t\t", 1, 2, e)).toBe(">>");
      // Same zero-width range but the plain slice is empty (nothing at the
      // original start): stays empty, no ellipsis.
      expect(Bun.sliceAnsi("Ж", 1, 3, { ellipsis: E })).toBe("");
      expect(Bun.sliceAnsi("Ж\x1b[31m", 1, 3, { ellipsis: E })).toBe("");
      expect(Bun.sliceAnsi("Ж\x1b[31m", 1, 2, e)).toBe("");
      // No cut on either side: content returned, no ellipsis.
      expect(Bun.sliceAnsi("Ж", 0, 1, e)).toBe("Ж");
      expect(Bun.sliceAnsi("Ж\n", 0, 1, e)).toBe("Ж");
      expect(Bun.sliceAnsi("Ж\r\n", 0, 1, e)).toBe("Ж");
      expect(Bun.sliceAnsi("a", 0, 1, e)).toBe("a");
      expect(Bun.sliceAnsi("a\n", 0, 1, e)).toBe("a");
      expect(Bun.sliceAnsi("ЖЗ", 0, 2, e)).toBe("ЖЗ");
      expect(Bun.sliceAnsi("ЖЗ\n", 0, 2, e)).toBe("ЖЗ");
    });

    test("trailing ANSI stays after speculative-zone content when string fits exactly", () => {
      const red = "\x1b[31m";
      const green = "\x1b[32m";
      const reset = "\x1b[39m";
      // End budget lands exactly at EOF: speculative zone ("d") is kept. The
      // trailing close code must come AFTER that content, not before it.
      expect(Bun.sliceAnsi(`${red}abcd${reset}`, 0, 4, { ellipsis: E })).toBe(`${red}abcd${reset}`);
      expect(Bun.sliceAnsi(`${red}abcd${reset}`, 0, 4, { ellipsis: "..." })).toBe(`${red}abcd${reset}`);
      // SGR change between speculative-zone chars must stay interleaved.
      expect(Bun.sliceAnsi(`${red}abcde${green}fg${reset}`, 0, 7, { ellipsis: "..." })).toBe(
        `${red}abcde${green}fg${reset}`,
      );
      // Same for OSC 8 hyperlink close.
      const hl = createHyperlink("abcd", "http://x");
      expect(Bun.sliceAnsi(hl, 0, 4, { ellipsis: E })).toBe(hl);
      // UTF-16 input path (force a non-ASCII char before the styled run).
      expect(Bun.sliceAnsi(`安${red}bcd${reset}`, 0, 5, { ellipsis: E })).toBe(`安${red}bcd${reset}`);
    });

    test("SGR between speculative-zone chars is discarded with the zone when cut", () => {
      const red = "\x1b[31m";
      const green = "\x1b[32m";
      const bold = "\x1b[1m";
      const reset = "\x1b[39m";
      const resetAll = "\x1b[0m";
      // 'efg' fall in the speculative zone and are replaced by the ellipsis;
      // the \e[32m between them applies only to discarded chars and must not
      // leak into the output. The negative-index path already behaves this
      // way; the lazy (positive-index) path should match.
      const text = `${red}abcde${green}fghijk${reset}`;
      expect(Bun.stringWidth(text)).toBe(11);
      const viaLazy = Bun.sliceAnsi(text, 0, 7, { ellipsis: "..." });
      const viaKnown = Bun.sliceAnsi(text, -11, -4, { ellipsis: "..." });
      expect(viaLazy).toBe(`${red}abcd...${reset}`);
      expect(viaLazy).toBe(viaKnown);
      // SGR 0 (full reset) between zone chars: the snapshot restore must bring
      // back every active slot so emitCloseCodes closes them individually.
      const multi = `${red}${bold}abcde${resetAll}fghij`;
      expect(Bun.sliceAnsi(multi, 0, 7, { ellipsis: "..." })).toBe(`${red}${bold}abcd...\x1b[22m${reset}`);
      expect(Bun.sliceAnsi(multi, 0, 7, { ellipsis: "..." })).toBe(Bun.sliceAnsi(multi, -10, -3, { ellipsis: "..." }));
    });

    test("hyperlink state is restored when speculative zone is discarded", () => {
      // OSC 8 open lands between two speculative-zone chars and every linked
      // character is discarded: no OSC 8 bytes should appear in the output.
      const inner = "abcde" + createHyperlink("fghij", "http://x");
      expect(Bun.sliceAnsi(inner, 0, 7, { ellipsis: "..." })).toBe("abcd...");
      expect(Bun.sliceAnsi(inner, 0, 7, { ellipsis: "..." })).toBe(Bun.sliceAnsi(inner, -10, -3, { ellipsis: "..." }));
      // Link open before the zone and close between zone chars: restoring the
      // snapshot keeps the link active so a close is still synthesized before
      // the ellipsis.
      const outer = createHyperlink("abcde", "http://x") + "fghij";
      expect(Bun.sliceAnsi(outer, 0, 7, { ellipsis: "..." })).toBe(createHyperlink("abcd", "http://x") + "...");
      expect(Bun.sliceAnsi(outer, 0, 7, { ellipsis: "..." })).toBe(Bun.sliceAnsi(outer, -10, -3, { ellipsis: "..." }));
    });
  });

  // ======================================================================
  // ambiguousIsNarrow option (matches stringWidth / wrapAnsi)
  // ======================================================================

  describe("ambiguousIsNarrow option", () => {
    // Greek alpha (U+03B1) is East Asian Width "Ambiguous": width 1 in
    // Western terminals, width 2 in CJK-encoded terminals.
    test("Greek alpha: narrow (default) treats as width 1", () => {
      const s = "\u03B1\u03B2\u03B3\u03B4\u03B5"; // αβγδε
      // Default: narrow → 5 cols total
      expect(Bun.sliceAnsi(s, 0, 3)).toBe("\u03B1\u03B2\u03B3");
      expect(Bun.sliceAnsi(s, 0, 3, { ambiguousIsNarrow: true })).toBe("\u03B1\u03B2\u03B3");
    });

    test("Greek alpha: wide treats as width 2", () => {
      const s = "\u03B1\u03B2\u03B3\u03B4\u03B5"; // αβγδε
      // Wide → 10 cols total. [0,2) fits exactly 1 char (width 2).
      expect(Bun.sliceAnsi(s, 0, 2, { ambiguousIsNarrow: false })).toBe("\u03B1");
      // [0,4) fits exactly 2 chars (width 2 each)
      expect(Bun.sliceAnsi(s, 0, 4, { ambiguousIsNarrow: false })).toBe("\u03B1\u03B2");
      // [0,3): β starts at col 2 and would end at col 4 → left out (a
      // cluster is in the slice only if it ends at or before `end`).
      expect(Bun.sliceAnsi(s, 0, 3, { ambiguousIsNarrow: false })).toBe("\u03B1");
    });

    test("matches Bun.stringWidth semantics", () => {
      const s = "\u03B1\u03B2\u03B3";
      const narrowW = Bun.stringWidth(s, { ambiguousIsNarrow: true });
      const wideW = Bun.stringWidth(s, { ambiguousIsNarrow: false });
      expect(narrowW).toBe(3);
      expect(wideW).toBe(6);
      // Slicing at full width should return the whole string with either option.
      expect(Bun.sliceAnsi(s, 0, narrowW, { ambiguousIsNarrow: true })).toBe(s);
      expect(Bun.sliceAnsi(s, 0, wideW, { ambiguousIsNarrow: false })).toBe(s);
    });

    test("ambiguousIsNarrow with ANSI codes", () => {
      const s = "\x1b[31m\u03B1\u03B2\u03B3\x1b[39m";
      expect(Bun.stripANSI(Bun.sliceAnsi(s, 0, 2, { ambiguousIsNarrow: true }))).toBe("\u03B1\u03B2");
      expect(Bun.stripANSI(Bun.sliceAnsi(s, 0, 2, { ambiguousIsNarrow: false }))).toBe("\u03B1");
    });

    test("ambiguousIsNarrow as positional boolean (4th arg, no object alloc)", () => {
      const s = "\u03B1\u03B2\u03B3"; // αβγ
      // Boolean 4th arg: no {} allocation needed.
      expect(Bun.sliceAnsi(s, 0, 2, true)).toBe("\u03B1\u03B2"); // narrow (default)
      expect(Bun.sliceAnsi(s, 0, 2, false)).toBe("\u03B1"); // wide
      // Equivalence with object form:
      expect(Bun.sliceAnsi(s, 0, 4, false)).toBe(Bun.sliceAnsi(s, 0, 4, { ambiguousIsNarrow: false }));
    });

    test("ambiguousIsNarrow as 5th arg (with string ellipsis in 4th)", () => {
      const s = "\u03B1\u03B2\u03B3\u03B4\u03B5"; // αβγδε
      // Ellipsis string + ambiguousIsNarrow boolean — no object needed:
      // Wide: 10 cols total. [0,4) = 2 chars = width 4. Cut → 3 cols content + ellipsis.
      // But 1 char is width 2, so "α" + ellipsis = width 3. End up with "α…" (width 3).
      expect(Bun.sliceAnsi(s, 0, 4, "\u2026", false)).toBe("\u03B1\u2026");
      // Narrow: 5 cols. [0,4) = 4 chars. Cut (5>4) → 3 chars + ellipsis.
      expect(Bun.sliceAnsi(s, 0, 4, "\u2026", true)).toBe("\u03B1\u03B2\u03B3\u2026");
      // 5th arg with undefined 4th also works:
      expect(Bun.sliceAnsi(s, 0, 2, undefined, false)).toBe("\u03B1");
      // Equivalence with object form:
      expect(Bun.sliceAnsi(s, 0, 4, "\u2026", false)).toBe(
        Bun.sliceAnsi(s, 0, 4, { ellipsis: "\u2026", ambiguousIsNarrow: false }),
      );
    });
  });

  // ======================================================================
  // Multi-codepoint grapheme cluster edge cases (skin tone, ZWJ, flags)
  // ======================================================================

  describe("multi-codepoint grapheme boundary handling", () => {
    test("skin-tone modifier stays attached to base across slice boundaries", () => {
      // 🤝🏻 = handshake (U+1F91D, w2) + light skin tone (U+1F3FB, joins, w0)
      // Cluster width 2; total string width 4.
      expect(Bun.sliceAnsi("\u{1F91D}\u{1F3FB}aa", 0, 4)).toBe("\u{1F91D}\u{1F3FB}aa");
      expect(Bun.sliceAnsi("\u{1F91D}\u{1F3FB}aa", 0, 2)).toBe("\u{1F91D}\u{1F3FB}");
      expect(Bun.sliceAnsi("\u{1F91D}\u{1F3FB}aa", 0, 3)).toBe("\u{1F91D}\u{1F3FB}a");
      // Slicing mid-cluster (start=2) should drop the whole cluster, not
      // emit an orphaned skin-tone modifier.
      expect(Bun.sliceAnsi("\u{1F91D}\u{1F3FB}aa", 2, 4)).toBe("aa");
    });

    test("ZWJ sequence stays intact across slice boundaries", () => {
      // 👩 + ZWJ + 💻 → woman technologist, cluster width 2
      expect(Bun.sliceAnsi("\u{1F469}\u200D\u{1F4BB}xy", 0, 4)).toBe("\u{1F469}\u200D\u{1F4BB}xy");
      expect(Bun.sliceAnsi("\u{1F469}\u200D\u{1F4BB}xy", 2, 4)).toBe("xy");
    });

    test("regional indicator pair stays intact", () => {
      // 🇺 + 🇸 → US flag, cluster width 2
      expect(Bun.sliceAnsi("\u{1F1FA}\u{1F1F8}xy", 0, 4)).toBe("\u{1F1FA}\u{1F1F8}xy");
    });

    test("a cluster of 256 columns or more is counted at its full width", () => {
      for (const width of [255, 256, 257, 512]) {
        // A consonant, then virama + consonant repeated: one cluster, one column for each consonant.
        const chain = "\u0915" + Buffer.alloc(6 * (width - 1), "\u094D\u0915").toString();
        const s = "ab" + chain + "xyz";
        expect(Bun.stringWidth(chain)).toBe(width);
        // Negative indices count from the same total width as Bun.stringWidth.
        expect(Bun.sliceAnsi(s, -3)).toBe("xyz");
        expect(Bun.sliceAnsi(s, 0, -3)).toBe("ab" + chain);
        expect(Bun.sliceAnsi(s, 2, 2 + width)).toBe(chain);
        expect(Bun.sliceAnsi(s, -4, undefined, { ellipsis: "\u2026" })).toBe("\u2026xyz");
        // The cluster does not fit beside the ellipsis, in either form of the same range.
        expect(Bun.sliceAnsi(s, 0, 100, { ellipsis: "\u2026" })).toBe("ab\u2026");
        expect(Bun.sliceAnsi(s, 0, 100 - (width + 5), { ellipsis: "\u2026" })).toBe("ab\u2026");
      }
    });

    test("trailing joiner at end boundary is included with its base", () => {
      // 👍🏿 at cols 8-10, slice to 10 should include the skin-tone
      // modifier (belongs to the base at col 8).
      expect(Bun.sliceAnsi("aaaaaaaa\u{1F44D}\u{1F3FF}", 0, 10)).toBe("aaaaaaaa\u{1F44D}\u{1F3FF}");
    });
  });

  // ======================================================================
  // The end of a slice without an ellipsis
  // ======================================================================

  // A slice without an ellipsis holds only the clusters that lie inside columns [start, end). The first cluster
  // that starts before `end` and would end after it is the cut. It is left out whole, with the codes inside it.
  // The codes in front of it are filtered as in front of any cut: a close of something active stays, the rest goes.
  describe("the end of a slice without an ellipsis", () => {
    const red = "\x1b[31m";
    const close = "\x1b[39m";
    const linkOpen = "\x1b]8;;https://example.com\x07";
    const linkClose = "\x1b]8;;\x07";
    // These are 2 columns from their first codepoint on: the cut is known when the cluster starts.
    const wideFromTheStart = {
      cjk: "安",
      emoji: "\u{1F642}",
      zwjSequence: "\u{1F469}\u200D\u{1F4BB}",
      skinTone: "\u{1F44D}\u{1F3FF}",
    };
    // These get wider after their first codepoint: the cluster is in the result already when its width is
    // known, and it is taken out again. The first codepoint is 0 columns (Prepend), 1 column, or 2 (the jamo).
    const wideLater = {
      flag: "\u{1F1EE}\u{1F1F1}",
      keycap: "1\uFE0F\u20E3",
      emojiPresentation: "\u263A\uFE0F",
      prependLed: "\u0600漢",
      conjunct: "\u0915\u094D\u0937\u094D\u092E",
      halfwidthVoiced: "\uFF76\uFF9E",
      jamoThenSyllable: "\u1100\uAC00",
    };

    test("a cluster that would end past `end` is left out", () => {
      expect(Bun.sliceAnsi("安宁哈", 0, 3)).toBe("安");
      expect(Bun.sliceAnsi("安宁哈", 0, 1)).toBe("");
      expect(Bun.sliceAnsi("a安宁哈", 0, 2)).toBe("a");
      expect(Bun.sliceAnsi("🙂🙂🙂", 0, 3)).toBe("🙂");
      // A cluster that ends at `end` is kept.
      expect(Bun.sliceAnsi("安宁哈", 0, 4)).toBe("安宁");
      expect(Bun.sliceAnsi("安宁哈", 2, 6)).toBe("宁哈");
      // The columns count, not the width of the result. A wide cluster that straddles `start` is left out
      // too, and the column that it leaves unused does not move `end`.
      expect(Bun.sliceAnsi("安宁哈", 1, 3)).toBe("");
      expect(Bun.sliceAnsi("安宁哈", 1, 4)).toBe("宁");
      expect(Bun.sliceAnsi("安宁哈", 2, 3)).toBe("");
      expect(Bun.sliceAnsi("安宁哈", 3, 5)).toBe("");
      expect(Bun.sliceAnsi("a安宁哈", 2, 4)).toBe("");
      expect(Bun.sliceAnsi("a安宁哈", 2, 5)).toBe("宁");
      // Without an `end` nothing is cut there.
      expect(Bun.sliceAnsi("安宁哈", 1)).toBe("宁哈");
      // A cluster wider than the whole range.
      expect(Bun.sliceAnsi("ab" + wideLater.conjunct + "cd", 2, 4)).toBe("");
      expect(Bun.sliceAnsi("ab" + wideLater.conjunct + "cd", 2, 5)).toBe(wideLater.conjunct);
    });

    describe.each(Object.entries({ ...wideFromTheStart, ...wideLater }))("%s", (_, cluster) => {
      const width = Bun.stringWidth(cluster);

      // The next cluster, a run of ASCII after a code, and the end of the input each end a cluster.
      test.each([
        ["the next cluster", "b"],
        ["a run of ASCII", "\x1b[0mbcdefgh"],
        ["the end of the input", ""],
      ])("ended by %s", (_, after) => {
        expect(width).toBeGreaterThan(1);
        const input = "a" + cluster + after;
        for (let end = 2; end <= width; end++) expect(Bun.sliceAnsi(input, 0, end)).toBe("a");
        expect(Bun.sliceAnsi(input, 0, 1 + width)).toBe("a" + cluster);
        // The cluster is the first one of the range.
        expect(Bun.sliceAnsi(cluster + after, 0, width - 1)).toBe("");
        expect(Bun.sliceAnsi(input, 1, width)).toBe("");
        expect(Bun.sliceAnsi(input, 1, 1 + width)).toBe(cluster);
        // A negative `end` is the same column.
        const total = Bun.stringWidth(input);
        if (total > 2) expect(Bun.sliceAnsi(input, 0, 2 - total)).toBe("a");
      });

      test("codes in front of the cut, inside the cluster and after it", () => {
        // An open code in front of the cluster goes with it.
        expect(Bun.sliceAnsi("a" + red + cluster + close, 0, 2)).toBe("a");
        expect(Bun.sliceAnsi("a" + linkOpen + cluster + linkClose, 0, 2)).toBe("a");
        expect(Bun.sliceAnsi(red + "a\x1b[1m" + cluster, 0, 2)).toBe(red + "a" + close);
        // A close of an active style or link stays where it is.
        expect(Bun.sliceAnsi(red + "a" + close + cluster, 0, 2)).toBe(red + "a" + close);
        expect(Bun.sliceAnsi(linkOpen + "a" + linkClose + cluster, 0, 2)).toBe(linkOpen + "a" + linkClose);
        expect(Bun.sliceAnsi(red + "a\x1b[1m" + close + cluster, 0, 2)).toBe(red + "a" + close);
        // What is still active is closed at the end of the slice.
        expect(Bun.sliceAnsi(red + "a" + cluster + close, 0, 2)).toBe(red + "a" + close);
        expect(Bun.sliceAnsi(linkOpen + "a" + cluster + linkClose, 0, 2)).toBe(linkOpen + "a" + linkClose);
        // A code that is no style and no link, a close of nothing and a link close with no link go.
        expect(Bun.sliceAnsi("a\x1b[2K" + cluster, 0, 2)).toBe("a");
        expect(Bun.sliceAnsi("a" + close + cluster, 0, 2)).toBe("a");
        expect(Bun.sliceAnsi("a" + linkClose + cluster, 0, 2)).toBe("a");
        // A code between two codepoints of the cluster goes with the cluster.
        const codepoints = [...cluster];
        if (codepoints.length > 1) {
          const split = codepoints[0] + red + codepoints.slice(1).join("");
          expect(Bun.stringWidth(split)).toBe(width);
          expect(Bun.sliceAnsi("a" + split + "b" + close, 0, 2)).toBe("a");
          expect(Bun.sliceAnsi(red + "a" + codepoints[0] + close + codepoints.slice(1).join("") + "b", 0, 2)).toBe(
            red + "a" + close,
          );
        }
        // Nothing is in the range: the result is empty and has no codes.
        expect(Bun.sliceAnsi(red + cluster + close, 0, width - 1)).toBe("");
        expect(Bun.sliceAnsi(linkOpen + cluster + linkClose, 0, width - 1)).toBe("");
        expect(Bun.sliceAnsi("a" + red + cluster + close, 1, width)).toBe("");
        // A zero-width cluster that starts before `end` is in the slice.
        expect(Bun.sliceAnsi("a\u200B" + cluster, 0, 2)).toBe("a\u200B");
        expect(Bun.sliceAnsi(red + "\u200B" + cluster + close, 0, 1)).toBe(red + "\u200B" + close);
      });
    });

    test("every form of the call follows the rule", () => {
      const s = "安宁哈";
      // Negative indices resolve against the total width first.
      expect(Bun.sliceAnsi(s, 0, -3)).toBe("安");
      expect(Bun.sliceAnsi(s, -6, -3)).toBe("安");
      expect(Bun.sliceAnsi(s, -5, -1)).toBe("宁");
      expect(Bun.sliceAnsi(s, -5, 5)).toBe("宁");
      expect(Bun.sliceAnsi(s, 1, -1)).toBe("宁");
      expect(Bun.sliceAnsi("a" + wideLater.flag + "b", 0, -2)).toBe("a");
      // An ellipsis of width 0 is ignored.
      for (const ellipsis of ["", "\u200B", "\x1b[31m"]) {
        expect(Bun.sliceAnsi(s, 0, 3, ellipsis)).toBe("安");
        expect(Bun.sliceAnsi(s, 0, 3, { ellipsis })).toBe("安");
        expect(Bun.sliceAnsi("a" + wideLater.keycap, 0, 2, ellipsis)).toBe("a");
      }
      expect(Bun.sliceAnsi(s, 0, 3, {})).toBe("安");
      // @ts-expect-error an ellipsis that is no string is ignored
      expect(Bun.sliceAnsi(s, 0, 3, { ellipsis: 1 })).toBe("安");
      // Indices are coerced like those of String.prototype.slice.
      // @ts-expect-error
      expect(Bun.sliceAnsi(s, "0", "3")).toBe("安");
      expect(Bun.sliceAnsi(s, 0, 3.9)).toBe("安");
      // ambiguousIsNarrow in its three spellings: α and β are 2 columns each.
      const greek = "\u03B1\u03B2\u03B3";
      expect(Bun.sliceAnsi(greek, 0, 3, false)).toBe("\u03B1");
      expect(Bun.sliceAnsi(greek, 0, 3, { ambiguousIsNarrow: false })).toBe("\u03B1");
      expect(Bun.sliceAnsi(greek, 0, 3, undefined, false)).toBe("\u03B1");
      expect(Bun.sliceAnsi(greek, 0, 3, "", false)).toBe("\u03B1");
    });

    test("a cluster that gets wider later, at the end of the printable ASCII prefix", () => {
      // The digit of the keycap is the last character of the ASCII prefix of the input.
      expect(Bun.sliceAnsi("ab" + wideLater.keycap, 0, 3)).toBe("ab");
      expect(Bun.sliceAnsi("ab" + wideLater.keycap, 1, 3)).toBe("b");
      expect(Bun.sliceAnsi("ab" + wideLater.keycap, 2, 3)).toBe("");
      expect(Bun.sliceAnsi("ab" + wideLater.keycap + "cd", 0, 3)).toBe("ab");
      expect(Bun.sliceAnsi(wideLater.keycap, 0, 1)).toBe("");
      expect(Bun.sliceAnsi("ab" + wideLater.keycap, 0, 4)).toBe("ab" + wideLater.keycap);
    });

    test("a cluster that gets wider later is taken out of the result, or the slice is made again", () => {
      const flag = wideLater.flag;
      // No escape sequence at the cluster: it is the end of the result and is taken out.
      expect(Bun.sliceAnsi("ab" + flag + "cd", 0, 3)).toBe("ab");
      expect(Bun.sliceAnsi("\u{1D400}".repeat(3) + flag + "bcdef", 0, 4)).toBe("\u{1D400}".repeat(3));
      expect(Bun.sliceAnsi(red + "ab" + close + "cd" + flag, 0, 5)).toBe(red + "ab" + close + "cd");
      // The cluster is the first one of the range: the result is empty.
      expect(Bun.sliceAnsi(red + flag, 0, 1)).toBe("");
      expect(Bun.sliceAnsi(linkOpen + flag, 0, 1)).toBe("");
      expect(Bun.sliceAnsi(red + "a" + flag + "b", 1, 2)).toBe("");
      // An escape sequence in front of the cluster, inside it or after it: the slice is made again.
      expect(Bun.sliceAnsi("ab" + red + flag + "cd", 0, 3)).toBe("ab");
      expect(Bun.sliceAnsi("abc\x1b\u{1F1EE}" + red + "\u{1F1F1}x", 0, 4)).toBe("abc\x1b");
      expect(Bun.sliceAnsi(red + "ab" + flag + close + "cd", 0, 3)).toBe(red + "ab" + close);
      expect(Bun.sliceAnsi(red + "ab" + flag + close, 0, 3)).toBe(red + "ab" + close);
    });

    // The next four tests are ported from slice-ansi 10.0.1.
    test("rolls back hyperlink state together with output and styles", () => {
      const open = `${ESCAPE}]8;;https://one.test${ANSI_BELL}`;
      const otherOpen = `${ESCAPE}]8;;https://two.test${ANSI_BELL}`;
      for (const transition of [otherOpen, linkClose, `${otherOpen}${linkClose}`]) {
        expect(Bun.sliceAnsi(`${open}A${ESCAPE}[31m${transition}😀`, 0, 2)).toBe(`${open}A${linkClose}`);
      }
    });

    test("discards styles before an excluded wide grapheme after replacing an empty hyperlink", () => {
      const open1 = `${ESCAPE}]8;;https://a-very-long-url-one.test${ANSI_BELL}`;
      const open2 = `${ESCAPE}]8;;https://two.test${ANSI_BELL}`;
      expect(Bun.sliceAnsi(`X${open1}${ESCAPE}[1m${open2}😀${linkClose}`, 0, 2)).toBe("X");
    });

    test("a halfwidth voiced sound mark widens its cluster", () => {
      // U+FF9E is a spacing mark, so ｶﾞ (U+FF76 U+FF9E) occupies two columns.
      expect(Bun.sliceAnsi("\uFF76\uFF9E", 0, 1)).toBe("");
      expect(Bun.sliceAnsi("\uFF76\uFF9E", 0, 2)).toBe("\uFF76\uFF9E");
      expect(Bun.sliceAnsi("a\uFF9E", 0, 1)).toBe("");
      expect(Bun.sliceAnsi("\uFF73\uFF9E\uFF70", 0, 2)).toBe("\uFF73\uFF9E");
      expect(Bun.sliceAnsi("\uFF73\uFF9E\uFF70", 0, 3)).toBe("\uFF73\uFF9E\uFF70");
      // A full slice of the text is unchanged.
      expect(Bun.sliceAnsi("\uFF8A\uFF9E\uFF8A\uFF9E\uFF8A\uFF9E\uFF8A\uFF9E", 0, 8)).toBe(
        "\uFF8A\uFF9E\uFF8A\uFF9E\uFF8A\uFF9E\uFF8A\uFF9E",
      );
      // Plain text is still one column per cluster.
      expect(Bun.sliceAnsi("abc", 0, 1)).toBe("a");
      expect(Bun.sliceAnsi("abc", 0, 3)).toBe("abc");
      expect(Bun.sliceAnsi("\u00E1", 0, 1)).toBe("\u00E1");
      expect(Bun.sliceAnsi("a\u0301", 0, 1)).toBe("a\u0301");
    });

    test("counts columns the same way as Bun.stringWidth", () => {
      // Zero-width characters take no column, so they stay with the text after them.
      expect(Bun.sliceAnsi("a\tb", 0, 1)).toBe("a");
      expect(Bun.sliceAnsi("a\tb", 1, 2)).toBe("\tb");
      expect(Bun.sliceAnsi("a\u200Bb", 0, 2)).toBe("a\u200Bb");
      expect(Bun.sliceAnsi("a\u0001b", 0, 2)).toBe("a\u0001b");
      // A lone regional indicator is one column, and a flag is two.
      expect(Bun.sliceAnsi("A\u{1F1E6}B", 1, 2)).toBe("\u{1F1E6}");
      // A leading Hangul jamo plus a syllable forms one cluster that is four columns wide.
      expect(Bun.sliceAnsi("\u1100\uAC00B", 0, 3)).toBe("");
      expect(Bun.sliceAnsi("\u1100\uAC00B", 0, 4)).toBe("\u1100\uAC00");

      const inputs = [
        "a\tb c",
        "\u1100\uAC00 ab",
        "\uFF76\uFF9E \u{1F1E6} x",
        "e\u0301 \r\n 你好",
        "👨\u200D👩\u200D👧 a\u200Bb",
        `${red}\u1100\uAC00${close} \u001B[32ma\tb${close}`,
      ];
      for (const input of inputs) {
        for (let end = 0; end <= Bun.stringWidth(input) + 1; end++) {
          expect(Bun.stringWidth(Bun.sliceAnsi(input, 0, end))).toBeLessThanOrEqual(end);
        }
        expect(Bun.stringWidth(Bun.sliceAnsi(input, 0))).toBe(Bun.stringWidth(input));
      }
    });

    test("an escape sequence in front of a cluster that gets wider later is read as in the whole input", () => {
      // What follows these bytes decides how they are read: a lone ESC ends the OSC and the DCS in front
      // of it, and is a zero-width character itself. The slice that is made again ends at the cluster.
      const heads = {
        "abc\x1b]0;t\x1b": "abc\x1b]0;t\x1b",
        "abc\x1b": "abc\x1b",
        "abc\x1bP1$r\x1b": "abc\x1bP1$r\x1b",
        "abc\x1b]8;;http://x\x1b": "abc\x1b]8;;http://x\x1b",
        "abc\x1b[31m\x1b": "abc\x1b[31m\x1b" + close,
        "\x1b[31mabc\x1b[1m\x1b]0;t\x1b": "\x1b[31mabc\x1b[1m\x1b]0;t\x1b\x1b[22m" + close,
      };
      for (const [head, expected] of Object.entries(heads)) {
        expect(Bun.sliceAnsi(head + "安x", 0, 4)).toBe(expected);
        for (const cluster of [wideLater.flag, wideLater.emojiPresentation, wideLater.prependLed, wideLater.conjunct]) {
          expect(Bun.sliceAnsi(head + cluster + "x", 0, 4)).toBe(expected);
          expect(Bun.sliceAnsi(head + cluster, 0, 4)).toBe(expected);
          // A code after the cluster or inside it: the slice is made again, and reads `head` again.
          expect(Bun.sliceAnsi(head + cluster + red + "x", 0, 4)).toBe(expected);
          const [first, ...rest] = [...cluster];
          expect(Bun.sliceAnsi(head + first + red + rest.join("") + "x", 0, 4)).toBe(expected);
        }
      }
    });

    // Debug WTF refuses each allocation above BUN_JSC_maxSingleAllocationSize, here the buffer of the result
    // (see "a result buffer that cannot be allocated"). The cluster at the cut is left out of a result that
    // could not be written: before it is written, and by the slice that is made again.
    test.skipIf(!isDebug)("throws a RangeError when the result buffer cannot be allocated", async () => {
      const M = 1.5 * 1024 * 1024;
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const M = ${M};
          const head = "\\x1b[31m" + Buffer.alloc(M, "a").toString();
          const inputs = { wideFromTheStart: head + "安b", wideLater: head + "\\u{1F1EE}\\u{1F1F1}b" };
          const results = {};
          for (const [name, input] of Object.entries(inputs)) {
            Bun.stringWidth(input); // makes the rope one string
            try {
              results[name] = "length " + Bun.sliceAnsi(input, 0, M + 1).length;
            } catch (e) {
              results[name] = e.name + ": " + e.message;
            }
          }
          console.log(JSON.stringify(results));`,
        ],
        env: { ...bunEnv, BUN_JSC_maxSingleAllocationSize: String(4 * 1024 * 1024) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const outOfMemory = "RangeError: Out of memory";
      expect({ stdout: stdout ? JSON.parse(stdout) : stderr, exitCode }).toEqual({
        stdout: { wideFromTheStart: outOfMemory, wideLater: outOfMemory },
        exitCode: 0,
      });
    });

    // The cut at the first codepoint of a cluster relies on one fact: a cluster is never narrower than its
    // first codepoint alone. string-width 9 makes a wide BMP emoji 1 column when U+FE0E follows. Bun keeps 2.
    test("a wide character does not get narrower when a codepoint joins it", () => {
      for (const watch of ["\u231A\uFE0E", "\u{1F600}\uFE0E"]) {
        expect(Bun.stringWidth(watch)).toBe(2);
        expect(Bun.sliceAnsi("a" + watch + "b", 0, 2)).toBe("a");
        expect(Bun.sliceAnsi("a" + watch + "b", 0, 3)).toBe("a" + watch);
      }

      // Every wide codepoint of the blocks with emoji and symbols, and one of each uniform wide range,
      // with each kind of codepoint that can join it.
      const joiners = ["\uFE0E", "\uFE0F", "\u200D", "\u20E3", "\u{1F3FB}", "\u0301", "\uFE0E\u200D"];
      const blocks = [
        [0x2300, 0x2bff],
        [0x3000, 0x303f],
        [0x3200, 0x32ff],
        [0x1f000, 0x1faff],
      ];
      const uniform = [0x1100, 0x3042, 0x4e00, 0xa000, 0xac00, 0xf900, 0xfe30, 0xff21, 0x17000, 0x1b000, 0x20000];
      const ambiguous = [0xa1, 0xa7, 0xb1, 0xe9, 0x3b1, 0x410, 0x2010, 0x2103, 0x2190, 0x2460, 0x2500, 0x25a0, 0x2605];
      const narrower: string[] = [];
      let pairs = 0;
      const check = (codepoint: number, options?: { ambiguousIsNarrow: boolean }) => {
        const first = String.fromCodePoint(codepoint);
        if (Bun.stringWidth(first, options) !== 2) return;
        for (const joiner of joiners) {
          pairs++;
          const width = Bun.stringWidth(first + joiner, options);
          if (
            width < 2 ||
            Bun.sliceAnsi(first + joiner + "b", 0, width, options) !== first + joiner ||
            Bun.sliceAnsi(first + joiner + "b", 0, 1, options) !== ""
          )
            narrower.push(`U+${codepoint.toString(16)} + ${JSON.stringify(joiner)}: ${width}`);
        }
      };
      for (const [from, to] of blocks) for (let codepoint = from; codepoint <= to; codepoint++) check(codepoint);
      for (const codepoint of uniform) check(codepoint);
      for (const codepoint of [...ambiguous, ...uniform]) check(codepoint, { ambiguousIsNarrow: false });
      expect(narrower).toEqual([]);
      expect(pairs).toBeGreaterThan(10000);
    });

    // An 8-bit string has no cluster that gets wider after its first character: only CR LF join, with no
    // width. The walk of an 8-bit string relies on it and does not look for such a cluster.
    test("no pair of 8-bit characters is a cluster wider than its first character", () => {
      const characters = Array.from({ length: 256 }, (_, unit) => String.fromCharCode(unit));
      const joined: string[] = [];
      let wide = 0;
      for (const first of characters) {
        // Every first character that has columns, and again as 2 columns where ambiguousIsNarrow: false makes it so.
        for (const options of [undefined, { ambiguousIsNarrow: false }]) {
          const width = Bun.stringWidth(first, options);
          if (width === 0 || (options && width === 1)) continue;
          if (width === 2) wide++;
          for (const second of characters) {
            if (Bun.sliceAnsi(first + second, 0, width, options) !== first) joined.push(JSON.stringify(first + second));
          }
        }
      }
      expect(joined).toEqual([]);
      expect(wide).toBeGreaterThan(0);
    });
  });

  // ======================================================================
  // Zero-copy fast path verification
  // ======================================================================

  describe("fast paths", () => {
    test("no-op slice returns the same string instance (zero-copy)", () => {
      const s = "hello world with no ansi codes";
      // With start=0 and no end, and no ellipsis, we should get the input back unchanged
      expect(Bun.sliceAnsi(s, 0)).toBe(s);
      expect(Bun.sliceAnsi(s)).toBe(s);
    });

    test("ASCII fast path gives correct slice results", () => {
      const s = "0123456789";
      expect(Bun.sliceAnsi(s, 2, 5)).toBe("234");
      expect(Bun.sliceAnsi(s, -3)).toBe("789");
      expect(Bun.sliceAnsi(s, -3, -1)).toBe("78");
      // With ellipsis
      expect(Bun.sliceAnsi(s, 0, 5, "\u2026")).toBe("0123\u2026");
      expect(Bun.sliceAnsi(s, -5, undefined, "\u2026")).toBe("\u20266789");
    });

    test("ASCII fast path matches slow path for equivalent inputs", () => {
      // Add a harmless ANSI reset to force slow path; visible result should match
      const plain = "abcdefghij";
      const withAnsi = "\u001B[0m" + plain;
      for (let start = 0; start <= 10; start++) {
        for (let end = start; end <= 10; end++) {
          const fast = Bun.sliceAnsi(plain, start, end);
          const slow = Bun.stripANSI(Bun.sliceAnsi(withAnsi, start, end));
          expect(fast).toBe(slow);
        }
      }
    });

    test("UTF-16 ASCII fast path (string forced to 16-bit)", () => {
      // Force a string into UTF-16 representation by including then removing a wide char.
      // JSC doesn't re-compact to Latin-1, so this exercises the uint16_t SIMD lane path.
      const wide = "hello world" + "\u00ff".slice(0, 0); // stays Latin-1 actually
      // Better: concat with a surrogate, then slice it off — result stays UTF-16
      const utf16 = ("hello world" + "\u{1F600}").slice(0, 11);
      expect(Bun.sliceAnsi(utf16, 0, 5)).toBe("hello");
      expect(Bun.sliceAnsi(utf16, 6, 11)).toBe("world");
      expect(Bun.sliceAnsi(utf16)).toBe(utf16);
      expect(Bun.sliceAnsi(utf16, 0, 5, "\u2026")).toBe("hell\u2026");
    });
  });

  // ======================================================================
  // Escape sequences that wait for the next visible character
  // ======================================================================

  // Inside the range, sliceAnsi keeps one 24-byte list entry for each escape sequence until the next visible
  // character arrives, and the input decides how many. A 64 KiB synthetic allocation limit: 2730 entries.
  describe("a list of waiting escape sequences that cannot grow", () => {
    const outOfMemory = "RangeError: Out of memory";

    test("throws a RangeError", async () => {
      // `cases` is { name: [input, start, end] }. The child reports each result's length, or the error. It builds
      // the inputs with repeat(), which does not depend on the limit the child runs under.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const sgr = "\\x1b[m";
          const link = "\\x1b]8;;http://example.com\\x07";
          const cases = {
            sgrAtBound: ["a" + sgr.repeat(2730) + "b", 0, 2],
            sgrPastBound: ["a" + sgr.repeat(2731) + "b", 0, 2],
            wideSgrAtBound: ["あ" + sgr.repeat(2730) + "b", 0, 3],
            wideSgrPastBound: ["あ" + sgr.repeat(2731) + "b", 0, 3],
            // A lone C1 ST is the shortest sequence that waits.
            c1AtBound: ["a" + "\\x9c".repeat(2730) + "b", 0, 2],
            c1PastBound: ["a" + "\\x9c".repeat(2731) + "b", 0, 2],
            // A hyperlink also takes an entry in the list of hyperlink codes.
            linksAtBound: ["a" + link.repeat(2730) + "b", 0, 2],
            linksPastBound: ["a" + link.repeat(2731) + "b", 0, 2],
            // The sequences also wait when the input ends after them.
            trailingPastBound: ["a" + sgr.repeat(2731), 0, 2],
            // A visible character empties the list, so only one run of sequences counts.
            runsUnderBound: [("a" + sgr.repeat(2000)).repeat(3), 0, 4],
            insideClusterRuns: ["e" + (sgr.repeat(911) + "\\u0301").repeat(3) + "b", 0, 2],
            // With an ellipsis and an end, the sequences inside one cluster wait until that cluster ends.
            insideClusterAtBound: ["e" + (sgr.repeat(910) + "\\u0301").repeat(3) + "b", 0, 2, "."],
            insideClusterPastBound: ["e" + (sgr.repeat(911) + "\\u0301").repeat(3) + "b", 0, 2, "."],
            startEllipsisNoEnd: ["xye" + (sgr.repeat(911) + "\\u0301").repeat(3) + "b", 1, undefined, "."],
            // Sequences before the range update the style state and never wait.
            beforeTheRange: ["a" + sgr.repeat(10000) + "bcd", 2, 4],
          };
          const results = {};
          for (const [name, args] of Object.entries(cases)) {
            try {
              results[name] = Bun.sliceAnsi(...args).length;
            } catch (e) {
              results[name] = e.name + ": " + e.message;
            }
          }
          console.log(JSON.stringify(results));`,
        ],
        env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(64 * 1024) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: JSON.parse(stdout || "null"), stderr, exitCode }).toEqual({
        stdout: {
          sgrAtBound: 8192,
          sgrPastBound: outOfMemory,
          wideSgrAtBound: 8192,
          wideSgrPastBound: outOfMemory,
          c1AtBound: 2732,
          c1PastBound: outOfMemory,
          // The open hyperlink is closed at the end of the slice: 6 more characters.
          linksAtBound: 65528,
          linksPastBound: outOfMemory,
          trailingPastBound: outOfMemory,
          runsUnderBound: 18003,
          insideClusterRuns: 8204,
          insideClusterAtBound: 8195,
          insideClusterPastBound: outOfMemory,
          startEllipsisNoEnd: 8205,
          beforeTheRange: 2,
        },
        stderr: "",
        exitCode: 0,
      });
    });
  });

  // The buffer of the result is asked for at the first 16-bit character and the request fails. Each call with an
  // ellipsis then reaches a branch that reads where the result ends, to mark the start of what a cut discards.
  describe("a result buffer that cannot be allocated", () => {
    const MiB = 1024 * 1024;
    const outOfMemory = "RangeError: Out of memory";
    // Columns of `wide`: "a" x M, 安 at M, "bcd" at M + 2, 安 at M + 5, M + 7 and M + 9. The width is M + 11.
    // Columns of `joined`: "a" x M, 安 at M, é (2 codepoints) at M + 2, 👩‍💻 (3 codepoints) at M + 3, "bcd" at M + 5.
    const script = (M: number, beforeTheCalls = "") => `
      const M = ${M};
      const inputs = {
        wide: "\\x1b[31m" + Buffer.alloc(M, "a").toString() + "安\\x1b[39mbcd安安安",
        joined: "\\x1b[31m" + Buffer.alloc(M, "a").toString() + "安\\x1b[39me\\u0301\\u{1F469}\\u200D\\u{1F4BB}bcd",
      };
      for (const input of Object.values(inputs)) Bun.stringWidth(input); // makes each rope one string before anything is refused
      const cases = {
        plain: ["wide", 0, M + 8],
        zoneInAsciiRun: ["wide", 0, M - 5, "."],
        zoneAtCluster: ["wide", 0, M + 8, "."],
        wideBeforeAsciiRun: ["wide", 0, M + 2, "."],
        wideAtCut: ["wide", 0, M + 7, "."],
        wideInEllipsisColumns: ["wide", 0, M + 8, ".."],
        wideAtEnd: ["wide", 0, M + 11, "."],
        joinBeforeCut: ["joined", 0, M + 7, "."],
        joinInEllipsisColumns: ["joined", 0, M + 4, ".."],
        joinedWideAtCut: ["joined", 0, M + 5, "."],
      };
      ${beforeTheCalls}
      const results = {};
      for (const [name, [input, ...args]] of Object.entries(cases)) {
        try {
          results[name] = "length " + Bun.sliceAnsi(inputs[input], ...args).length;
        } catch (e) {
          results[name] = e.name + ": " + e.message;
        }
      }
      console.log(JSON.stringify(results));`;
    const everyCallThrows = {
      plain: outOfMemory,
      zoneInAsciiRun: outOfMemory,
      zoneAtCluster: outOfMemory,
      wideBeforeAsciiRun: outOfMemory,
      wideAtCut: outOfMemory,
      wideInEllipsisColumns: outOfMemory,
      wideAtEnd: outOfMemory,
      joinBeforeCut: outOfMemory,
      joinInEllipsisColumns: outOfMemory,
      joinedWideAtCut: outOfMemory,
    };
    async function run(env: typeof bunEnv, code: string, launcher: string[] = []) {
      await using proc = Bun.spawn({ cmd: [...launcher, bunExe(), "-e", code], env, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: stdout ? JSON.parse(stdout) : stderr, exitCode };
    }

    // Debug WTF refuses each allocation above BUN_JSC_maxSingleAllocationSize. Each input is 3 MiB of 16-bit
    // characters and the result buffer is 6 MiB.
    test.skipIf(!isDebug)("throws a RangeError (debug allocation cap)", async () => {
      const env = { ...bunEnv, BUN_JSC_maxSingleAllocationSize: String(4 * MiB) };
      expect(await run(env, script(1.5 * MiB))).toEqual({ stdout: everyCallThrows, exitCode: 0 });
    });

    // The child fills its address space with pages it never writes, as test/js/node/buffer-oom.test.ts does. The
    // kernel then refuses the result buffer. The shadow memory of ASAN does not fit under the limit.
    test.skipIf(!isLinux || isASAN)("throws a RangeError (ulimit -v)", async () => {
      const SIZE = 16 * MiB;
      const fill = `const held = [];
        try { for (;;) held.push(new ArrayBuffer(${SIZE})); } catch {}
        try { for (let text; (text = new TextDecoder("latin1").decode(new Uint8Array(held[0]))).length === ${SIZE}; ) held.push(text); } catch {}`;
      const launcher = ["sh", "-c", 'ulimit -c 0 && ulimit -v 4194304 && exec "$0" "$@"'];
      expect(await run(bunEnv, script(SIZE, fill), launcher)).toEqual({ stdout: everyCallThrows, exitCode: 0 });
    });
  });

  // The slice reopens the active styles and the hyperlink, closes them at the end and adds the ellipsis,
  // so the result can be longer than the input.
  test("throws a RangeError when the result exceeds the string length limit", async () => {
    const outOfMemory = "RangeError: Out of memory";
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const red = "\\x1b[31m";
        const ellipsis = "\\u2026" + "\\u200b".repeat(10); // width 1, 11 characters
        const cases = {
          sgrAtLimit: [red + Buffer.alloc(65527, "a").toString(), 1],
          sgrPastLimit: [red + Buffer.alloc(65528, "a").toString(), 1],
          wideSgrPastLimit: [red + "\\u3042".repeat(65528), 2],
          ellipsisBothAtLimit: [Buffer.alloc(65518, "a").toString(), 1, 65517, ellipsis],
          ellipsisBothPastLimit: [Buffer.alloc(65519, "a").toString(), 1, 65518, ellipsis],
          linkAtLimit: ["\\x1b]8;;" + Buffer.alloc(65523, "u").toString() + "\\x07ab", 1],
          linkPastLimit: ["\\x1b]8;;" + Buffer.alloc(65524, "u").toString() + "\\x07ab", 1],
          shortSliceOfLongInput: [red + Buffer.alloc(70000, "a").toString(), 0, 4, ellipsis],
        };
        const results = {};
        for (const [name, args] of Object.entries(cases)) {
          try {
            results[name] = Bun.sliceAnsi(...args).length;
          } catch (e) {
            results[name] = e.name + ": " + e.message;
          }
        }
        console.log(JSON.stringify(results));`,
      ],
      env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(64 * 1024) },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: JSON.parse(stdout || "null"), stderr, exitCode }).toEqual({
      stdout: {
        sgrAtLimit: 65536,
        sgrPastLimit: outOfMemory,
        wideSgrPastLimit: outOfMemory,
        ellipsisBothAtLimit: 65536,
        ellipsisBothPastLimit: outOfMemory,
        linkAtLimit: 65536,
        linkPastLimit: outOfMemory,
        shortSliceOfLongInput: 5 + 3 + 11 + 5,
      },
      stderr: "",
      exitCode: 0,
    });
  });
});
