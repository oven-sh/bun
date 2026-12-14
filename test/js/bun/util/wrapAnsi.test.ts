import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

describe("Bun.wrapAnsi", () => {
  describe("basic wrapping", () => {
    test("wraps text at word boundaries", () => {
      expect(Bun.wrapAnsi("hello world", 5)).toBe("hello\nworld");
    });

    test("handles empty string", () => {
      expect(Bun.wrapAnsi("", 10)).toBe("");
    });

    test("no wrapping needed", () => {
      expect(Bun.wrapAnsi("hello", 10)).toBe("hello");
    });

    test("wraps multiple words", () => {
      expect(Bun.wrapAnsi("one two three four", 8)).toBe("one two\nthree\nfour");
    });

    test("handles single long word", () => {
      // Without hard mode, word stays on one line
      expect(Bun.wrapAnsi("abcdefghij", 5)).toBe("abcdefghij");
    });

    test("handles columns = 0", () => {
      // Edge case: should return original string
      expect(Bun.wrapAnsi("hello", 0)).toBe("hello");
    });
  });

  describe("hard wrap option", () => {
    test("breaks long words in middle", () => {
      expect(Bun.wrapAnsi("abcdefgh", 3, { hard: true })).toBe("abc\ndef\ngh");
    });

    test("breaks very long word", () => {
      expect(Bun.wrapAnsi("abcdefghij", 4, { hard: true })).toBe("abcd\nefgh\nij");
    });
  });

  describe("wordWrap option", () => {
    test("wordWrap false disables wrapping", () => {
      // Without wordWrap, only explicit newlines should cause breaks
      const result = Bun.wrapAnsi("hello world", 5, { wordWrap: false });
      // The behavior may vary - just check it doesn't crash
      expect(typeof result).toBe("string");
    });

    // wordWrap defaults on and is `options.wordWrap !== false`: only an
    // explicit `false` turns it off, other falsy values keep the default.
    test.each([undefined, null, 0, ""])("wordWrap: %p keeps word wrapping on", value => {
      expect(Bun.wrapAnsi("hello world", 3, { wordWrap: value as any })).toBe("hello\nworld");
    });

    test("wordWrap: false breaks words character-by-character", () => {
      expect(Bun.wrapAnsi("hello world", 3, { wordWrap: false })).toBe("hel\nlo\nwor\nld");
    });
  });

  describe("trim option", () => {
    test("trims leading whitespace by default", () => {
      expect(Bun.wrapAnsi("  hello", 10)).toBe("hello");
    });

    test("trim false preserves leading whitespace", () => {
      expect(Bun.wrapAnsi("  hello", 10, { trim: false })).toBe("  hello");
    });

    // trim defaults on and is `options.trim !== false`: only an explicit
    // `false` turns it off, other falsy values keep the default.
    test.each([undefined, null, 0, ""])("trim: %p keeps trimming on", value => {
      expect(Bun.wrapAnsi("hello world", 5, { trim: value as any })).toBe("hello\nworld");
    });

    test("trim: false keeps the separator space on its own row", () => {
      expect(Bun.wrapAnsi("hello world", 5, { trim: false })).toBe("hello\n \nworld");
    });

    describe("keeps zero-width non-space characters", () => {
      // Trailing-space trim removes only U+0020 past the last visible word;
      // zero-width content (ZWSP, ZWJ, combining marks, escapes) is kept, as in
      // wrap-ansi's stringVisibleTrimSpacesRight.
      const cases: [label: string, input: string, columns: number, expected: string][] = [
        ["ZWSP word wrapped", "ab \u200B cd", 2, "ab\u200B\ncd"],
        ["ZWSP trailing word fits", "ab \u200B", 5, "ab\u200B"],
        ["ZWSP trailing word wrapped", "ab \u200B", 2, "ab\u200B"],
        ["ZWSP alone", "\u200B", 5, "\u200B"],
        ["ZWSP with surrounding spaces", " \u200B ", 5, "\u200B"],
        ["ZWSP inside SGR", "ab \x1b[31m\u200B\x1b[39m cd", 2, "ab\x1b[31m\u200B\x1b[39m\ncd"],
        ["ZWSP inside SGR alone", "\x1b[31m\u200B\x1b[39m", 5, "\x1b[31m\u200B\x1b[39m"],
        ["ZWJ word", "a \u200D b", 1, "a\u200D\nb"],
        ["combining mark word", "ab \u0301 cd", 2, "ab\u0301\ncd"],
        ["trailing space after zero-width word", "ab \u200B ", 10, "ab\u200B"],
        ["zero-width tail then SGR", "ab \u200B \x1b[31m", 2, "ab\u200B\x1b[31m"],
      ];
      test.each(cases)("%s", (_, input, columns, expected) => {
        expect(Bun.wrapAnsi(input, columns)).toBe(expected);
        expect(Bun.wrapAnsi(input, columns, { hard: true })).toBe(expected);
      });

      test("family emoji hard-wrapped at columns=1 keeps every ZWJ", () => {
        const fam = "\u{1F469}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
        expect(Bun.wrapAnsi(fam, 1, { hard: true })).toBe(fam);
      });
    });

    // Leading-whitespace trim must not depend on which escape sequence precedes
    // it: the CSI scanner ends on any final byte in 0x40-0x7E (ECMA-48 §5.4),
    // not just SGR's 'm'. With the escape stripped the result is identical.
    describe("leading trim after non-SGR escape prefixes", () => {
      const trimCases: [label: string, input: string, columns: number, expected: string][] = [
        ["SGR red", "\x1b[31m\tab cd", 2, "\x1b[31mab\x1b[39m\n\x1b[31mcd"],
        ["clear screen", "\x1b[2J\tab cd", 2, "\x1b[2Jab\ncd"],
        ["erase line", "\x1b[0K\tab cd", 2, "\x1b[0Kab\ncd"],
        ["cursor home", "\x1b[H\tab cd", 2, "\x1b[Hab\ncd"],
        ["cursor up", "\x1b[1A\tab cd", 2, "\x1b[1Aab\ncd"],
        ["cursor position", "\x1b[1;1H\tab cd", 2, "\x1b[1;1Hab\ncd"],
        ["DEC private mode", "\x1b[?25l\tab cd", 2, "\x1b[?25lab\ncd"],
        [
          "OSC 8 hyperlink",
          "\x1b]8;;http://x\x07\tab cd",
          2,
          "\x1b]8;;http://x\x07ab\x1b]8;;\x07\n\x1b]8;;http://x\x07cd",
        ],
        ["CSI then SGR", "\x1b[2J\x1b[31m\tab cd", 2, "\x1b[2J\x1b[31mab\x1b[39m\n\x1b[31mcd"],
      ];

      describe.each(trimCases)("%s", (_, input, columns, expected) => {
        test("trims leading tab", () => {
          expect(Bun.wrapAnsi(input, columns)).toBe(expected);
        });
        test("stripANSI composes with wrapAnsi", () => {
          expect(Bun.stripANSI(Bun.wrapAnsi(input, columns))).toBe(Bun.wrapAnsi(Bun.stripANSI(input), columns));
        });
        test("trim:false preserves leading tab", () => {
          expect(Bun.wrapAnsi(input, columns, { trim: false })).toContain("\t");
        });
      });
    });
  });

  describe("ANSI escape codes", () => {
    test("preserves simple color code", () => {
      const input = "\x1b[31mhello\x1b[0m";
      const result = Bun.wrapAnsi(input, 10);
      expect(result).toContain("\x1b[31m");
      expect(result).toContain("hello");
    });

    test("preserves color across line break", () => {
      const input = "\x1b[31mhello world\x1b[0m";
      const result = Bun.wrapAnsi(input, 5);
      // Should have close code (39) before newline and restore (31) after
      expect(result).toContain("\x1b[39m\n");
      expect(result).toContain("\n\x1b[31m");
    });

    test("handles multiple colors", () => {
      const input = "\x1b[31mred\x1b[0m \x1b[32mgreen\x1b[0m";
      const result = Bun.wrapAnsi(input, 20);
      expect(result).toContain("red");
      expect(result).toContain("green");
    });

    test("handles bold and styles", () => {
      const input = "\x1b[1mbold\x1b[0m";
      const result = Bun.wrapAnsi(input, 10);
      expect(result).toContain("\x1b[1m");
      expect(result).toContain("bold");
    });

    test("ANSI codes don't count toward width", () => {
      const input = "\x1b[31mab\x1b[0m";
      // ANSI codes should not count toward width
      // "ab" is 2 chars, should fit in width 2
      expect(Bun.wrapAnsi(input, 2)).toBe(input);
    });

    // SGR close codes (22-29, 49, 55) and unknown codes have no close mapping
    // in ansi-styles' codes map, so npm wrap-ansi never re-emits them after a
    // line break. Only open codes with a known close code are closed-then-reopened.
    test.each([22, 23, 24, 25, 27, 28, 29, 49, 55, 39, 0, 200])(
      "does not re-open SGR close/unknown code %p after line break",
      code => {
        expect(Bun.wrapAnsi(`\x1b[${code}mabc def`, 3)).toBe(`\x1b[${code}mabc\ndef`);
      },
    );

    test.each([
      [1, 22],
      [4, 24],
      [31, 39],
      [42, 49],
      [53, 55],
      [100, 49],
    ])("re-opens SGR open code %p after line break", (open, close) => {
      expect(Bun.wrapAnsi(`\x1b[${open}mabc def`, 3)).toBe(`\x1b[${open}mabc\x1b[${close}m\n\x1b[${open}mdef`);
    });

    test("close code following an open code is not carried across line break", () => {
      expect(Bun.wrapAnsi("\x1b[42mab\x1b[49mcd ef", 4)).toBe("\x1b[42mab\x1b[49mcd\nef");
    });
  });

  // Every escape form from the ECMA-48 grammar is zero-width and never split:
  // nF (ESC ( 0), Fs (ESC 7), C1 CSI (0x9b) and control strings (DCS ... ST).
  describe("escape grammar", () => {
    const boxes = "x\x1b(0lqqqqqqqqqqk\x1b(B";
    const cases: [
      label: string,
      input: string,
      columns: number,
      options: Bun.WrapAnsiOptions | undefined,
      expected: string,
    ][] = [
      ["DEC line-drawing charset (ESC ( 0) hard", boxes, 6, { hard: true }, "x\x1b(0lqqqq\nqqqqqq\nk\x1b(B"],
      ["DEC line-drawing charset soft", boxes, 6, undefined, boxes],
      ["Fs escape (ESC 7) hard", "aaa \x1b7bbbbbbb cc", 6, { hard: true }, "aaa \x1b7bb\nbbbbb\ncc"],
      [
        "Fs escape (ESC 7) hard trim:false",
        "aaa \x1b7bbbbbbb cc",
        6,
        { hard: true, trim: false },
        "aaa \x1b7bb\nbbbbb \ncc",
      ],
      ["Fs escape (ESC 7) soft", "aaa \x1b7bbbbbbb cc", 6, undefined, "aaa\n\x1b7bbbbbbb\ncc"],
      ["Fs escape (ESC 7) wordWrap:false", "aaa \x1b7bbbbbbb cc", 6, { wordWrap: false }, "aaa \x1b7bb\nbbbbb\ncc"],
      ["C1 CSI (0x9b) hard", "aaaa\x9b31mbb", 3, { hard: true }, "aaa\na\x9b31mbb"],
      ["C1 CSI non-SGR final byte (K)", "\x9b2Kabcdef", 3, { hard: true }, "\x9b2Kabc\ndef"],
      ["C1 CSI SGR carried across a row break", "\x9b31mabc def", 3, undefined, "\x9b31mabc\x1b[39m\n\x1b[31mdef"],
      ["DCS payload with a space", "ab \x1bPfoo bar\x1b\\cd ef", 5, undefined, "ab \x1bPfoo bar\x1b\\cd\nef"],
      ["C1 DCS (0x90) with C1 ST (0x9c)", "ab \x90foo bar\x9ccd ef", 5, undefined, "ab \x90foo bar\x9ccd\nef"],
      // A control-string payload is opaque: C1 CSI / OSC 8 bytes inside it do
      // not open a style or hyperlink that would be carried across rows.
      [
        "C1 CSI bytes inside an SOS payload are not a style",
        "\x1bXnote\x9b31m\x1b\\aaaa bbbb",
        4,
        undefined,
        "\x1bXnote\x9b31m\x1b\\aaaa\nbbbb",
      ],
      [
        "C1 OSC 8 inside an SOS payload is not a hyperlink",
        "\x1bXn\x9d8;;http://evil\x07\x1b\\aaaa bbbb",
        4,
        undefined,
        "\x1bXn\x9d8;;http://evil\x07\x1b\\aaaa\nbbbb",
      ],
      [
        "SGR hard wrap around wide chars (UTF-16 path)",
        "\x1b[31m日本語\x1b[39m",
        4,
        { hard: true },
        "\x1b[31m日本\x1b[39m\n\x1b[31m語\x1b[39m",
      ],
    ];
    test.each(cases)("%s", (_, input, columns, options, expected) => {
      expect(Bun.wrapAnsi(input, columns, options)).toBe(expected);
    });
  });

  describe("OSC 8 hyperlinks", () => {
    const cases: [
      label: string,
      input: string,
      columns: number,
      options: Bun.WrapAnsiOptions | undefined,
      expected: string,
    ][] = [
      // A space inside the URL is OSC payload, not a word boundary; the link is
      // closed at the row end and re-opened on the next row.
      [
        "BEL terminator, space in URL",
        "\x1b]8;;file:///a b.txt\x07link text\x1b]8;;\x07",
        5,
        undefined,
        "\x1b]8;;file:///a b.txt\x07link\x1b]8;;\x07\n\x1b]8;;file:///a b.txt\x07text\x1b]8;;\x07",
      ],
      [
        "ST terminator (ESC backslash)",
        "\x1b]8;;http://example.com\x1b\\text here\x1b]8;;\x1b\\",
        5,
        undefined,
        "\x1b]8;;http://example.com\x1b\\text\x1b]8;;\x07\n\x1b]8;;http://example.com\x07here\x1b]8;;\x1b\\",
      ],
      // The id= params are kept when the link is re-opened on the next row.
      [
        "id= params",
        "\x1b]8;id=foo;http://example.com\x07link text here\x1b]8;;\x07",
        5,
        undefined,
        "\x1b]8;id=foo;http://example.com\x07link\x1b]8;;\x07\n\x1b]8;id=foo;http://example.com\x07text\x1b]8;;\x07\n\x1b]8;id=foo;http://example.com\x07here\x1b]8;;\x07",
      ],
      [
        "hard wrap inside link text",
        "\x1b]8;;http://x\x07abcdef\x1b]8;;\x07",
        3,
        { hard: true },
        "\x1b]8;;http://x\x07abc\x1b]8;;\x07\n\x1b]8;;http://x\x07def\x1b]8;;\x07",
      ],
      [
        "C1 OSC (0x9d) with C1 ST (0x9c)",
        "\x9d8;;http://x\x9cab cd",
        2,
        undefined,
        "\x9d8;;http://x\x9cab\x1b]8;;\x07\n\x1b]8;;http://x\x07cd",
      ],
      // An OSC 8 aborted by CAN/SUB (payload discarded) or by a new escape
      // sequence never opened a link, so nothing is closed/re-opened at rows.
      [
        "OSC 8 aborted by CAN opens no link",
        "\x1b]8;;http://x\x18clickable words here",
        9,
        undefined,
        "\x1b]8;;http://x\x18clickable\nwords\nhere",
      ],
      [
        "OSC 8 aborted by SUB opens no link",
        "\x1b]8;;http://x\x1aclickable words here",
        9,
        undefined,
        "\x1b]8;;http://x\x1aclickable\nwords\nhere",
      ],
      [
        "OSC 8 aborted by a new escape sequence opens no link",
        "\x1b]8;;http://x\x1b7clickable words here",
        9,
        undefined,
        "\x1b]8;;http://x\x1b7clickable\nwords\nhere",
      ],
      [
        "closed link with a spaced URL fits on one row",
        "\x1b]8;;file:///Users/me/My Documents/notes.txt\x07notes\x1b]8;;\x07 open",
        10,
        undefined,
        "\x1b]8;;file:///Users/me/My Documents/notes.txt\x07notes\x1b]8;;\x07 open",
      ],
      [
        "closed link with a spaced URL wraps between words",
        "\x1b]8;;file:///Users/me/My Documents/notes.txt\x07notes\x1b]8;;\x07 open",
        5,
        undefined,
        "\x1b]8;;file:///Users/me/My Documents/notes.txt\x07notes\x1b]8;;\x07\nopen",
      ],
    ];
    test.each(cases)("%s", (_, input, columns, options, expected) => {
      expect(Bun.wrapAnsi(input, columns, options)).toBe(expected);
    });

    // An unterminated OSC swallows the rest of the line as payload (as a
    // terminal does), so it is never split and the output cannot grow beyond
    // the input.
    test.each([false, true])("unterminated OSC 8 is not split (hard: %p)", hard => {
      const input = "\x1b]8;;http://x/" + Buffer.alloc(1000 * 5, " word").toString();
      const output = Bun.wrapAnsi(input, 80, { hard });
      expect({ length: output.length, sameAsInput: output === input }).toEqual({
        length: input.length,
        sameAsInput: true,
      });
      expect(output.length).toBeLessThan(input.length * 2);
    });
  });

  describe("carriage return", () => {
    // A bare \r breaks a line like \n does (each break is emitted as one \n).
    // Claude Code's wrap-text maps wrapped output back onto the original
    // string by relying on every \r becoming a break.
    test.each([undefined, { hard: true }])("bare \\r is a line break (%p)", options => {
      expect(Bun.wrapAnsi("AA\rBB\rCC", 100, options)).toBe("AA\nBB\nCC");
      expect(Bun.wrapAnsi("Downloading  40%\rDownloading 100% done, moving on to next step", 24, options)).toBe(
        "Downloading  40%\nDownloading 100% done,\nmoving on to next step",
      );
    });

    test("trailing bare \\r is a break to an empty final line", () => {
      expect(Bun.wrapAnsi("abc\r", 10)).toBe("abc\n");
    });

    test("\\r\\n normalizes to \\n", () => {
      expect(Bun.wrapAnsi("hello\r\nworld", 10)).toBe("hello\nworld");
      expect(Bun.wrapAnsi("hello\r\nworld", 3, { hard: true })).toBe("hel\nlo\nwor\nld");
    });
  });

  describe("Unicode support", () => {
    test("handles full-width characters", () => {
      // 日本語 characters are 2 columns each
      const input = "日本";
      // "日本" is 4 columns (2 chars * 2 width each)
      const result = Bun.wrapAnsi(input, 4);
      expect(result).toBe("日本");
    });

    test("wraps full-width characters with hard", () => {
      const input = "日本語";
      // Each char is 2 columns, so "日本語" is 6 columns
      // Width 4 means we can fit 2 chars per line (with hard wrap)
      const result = Bun.wrapAnsi(input, 4, { hard: true });
      expect(result).toContain("\n");
      expect(result).toBe("日本\n語");
    });

    test("does not wrap full-width characters without hard", () => {
      const input = "日本語";
      // Without hard, long words are not broken
      const result = Bun.wrapAnsi(input, 4);
      expect(result).toBe("日本語");
    });

    test("handles emoji", () => {
      const input = "hello 👋 world";
      const result = Bun.wrapAnsi(input, 20);
      expect(result).toContain("👋");
    });
  });

  // A hard wrap places whole grapheme clusters, as wrap-ansi 10 does. A cluster is as wide as Bun.stringWidth says.
  describe("hard wrap by grapheme cluster", () => {
    const heart = "\u2764\uFE0F"; // variation selector 16
    const keycap = "1\uFE0F\u20E3";
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}"; // ZWJ sequence
    const flag = "\u{1F1FA}\u{1F1F8}"; // two regional indicators
    const thumb = "\u{1F44D}\u{1F3FD}"; // skin tone modifier
    const accented = "e\u0301"; // combining mark
    const conjunct = "\u0915\u094D\u0937"; // Devanagari consonant, virama, consonant
    const syllable = "\u1100\u1100\u1161"; // Hangul jamo: two leading consonants and a vowel
    const thai = "\u0E01\u0E33"; // consonant and a spacing vowel sign
    const red = (text: string) => `\x1b[31m${text}\x1b[39m`;
    // `count` clusters, `perRow` in each row.
    const rows = (cluster: string, count: number, perRow: number) =>
      Array.from({ length: Math.ceil(count / perRow) }, (_, row) =>
        cluster.repeat(Math.min(perRow, count - row * perRow)),
      ).join("\n");

    const kinds: [kind: string, cluster: string, width: number][] = [
      ["an emoji with a variation selector", heart, 2],
      ["a keycap", keycap, 2],
      ["a ZWJ sequence", family, 2],
      ["a flag", flag, 2],
      ["an emoji with a skin tone", thumb, 2],
      ["a letter with a combining mark", accented, 1],
      ["a Devanagari conjunct", conjunct, 2],
      ["a Hangul syllable of three jamo", syllable, 4],
      ["a Thai consonant with a vowel sign", thai, 2],
    ];

    test.each(kinds)("%s is one cluster", (_, cluster, width) => {
      expect(Bun.stringWidth(cluster)).toBe(width);
      for (const options of [{ hard: true }, { wordWrap: false }, { hard: true, trim: false }]) {
        // A row holds as many whole clusters as fit. One column to spare is not room for a part of a cluster.
        expect(Bun.wrapAnsi(cluster.repeat(7), 2 * width, options)).toBe(rows(cluster, 7, 2));
        expect(Bun.wrapAnsi(cluster.repeat(7), 2 * width + 1, options)).toBe(rows(cluster, 7, width === 1 ? 3 : 2));
        // A cluster that is wider than a row has a row of its own.
        expect(Bun.wrapAnsi(cluster.repeat(3), 1, options)).toBe(rows(cluster, 3, 1));
        // Other text fills the row up to the cluster that does not fit.
        expect(Bun.wrapAnsi(`ab${cluster}cd`, width + 2, options)).toBe(`ab${cluster}\ncd`);
        expect(Bun.wrapAnsi(`abc${cluster}d`, width + 2, options)).toBe(`abc\n${cluster}d`);
      }
    });

    test("no row is wider than columns", () => {
      expect(Bun.wrapAnsi(heart.repeat(50), 20, { hard: true })).toBe(rows(heart, 50, 10));
      expect(Bun.wrapAnsi(keycap.repeat(6), 3, { hard: true })).toBe(rows(keycap, 6, 1));
      expect(Bun.wrapAnsi(family.repeat(4), 3, { hard: true })).toBe(rows(family, 4, 1));
      expect(Bun.wrapAnsi(thumb.repeat(5), 3, { hard: true })).toBe(rows(thumb, 5, 1));
      expect(Bun.wrapAnsi(flag.repeat(5), 3, { hard: true })).toBe(rows(flag, 5, 1));
      expect(Bun.wrapAnsi(heart.repeat(2), 2, { hard: true })).toBe(rows(heart, 2, 1));
      expect(Bun.wrapAnsi(`a${thumb}`, 2, { hard: true })).toBe(`a\n${thumb}`);
      expect(Bun.wrapAnsi(`ab ${heart.repeat(3)}`, 3, { wordWrap: false })).toBe(`ab\n${rows(heart, 3, 1)}`);
      expect(Bun.wrapAnsi(`hello ${heart.repeat(4)} world`, 5, { hard: true })).toBe(
        `hello\n${rows(heart, 4, 2)}\nworld`,
      );
    });

    test("ambiguousIsNarrow: false makes a cluster with an ambiguous letter 2 columns wide", () => {
      const alpha = "\u03B1\u0301";
      expect(Bun.wrapAnsi(alpha.repeat(5), 4, { hard: true })).toBe(rows(alpha, 5, 4));
      expect(Bun.wrapAnsi(alpha.repeat(5), 4, { hard: true, ambiguousIsNarrow: false })).toBe(rows(alpha, 5, 2));
      expect(Bun.wrapAnsi(alpha.repeat(2), 1, { hard: true, ambiguousIsNarrow: false })).toBe(rows(alpha, 2, 1));
      // A letter alone, in a 16-bit string and in a Latin-1 string.
      expect(Bun.wrapAnsi("\u03B1\u03B1\u03B1\u03B1", 2, { hard: true, ambiguousIsNarrow: false })).toBe(
        "\u03B1\n\u03B1\n\u03B1\n\u03B1",
      );
      expect(Bun.wrapAnsi("\xA7\xA7\xA7\xA7", 2, { hard: true, ambiguousIsNarrow: false })).toBe(
        "\xA7\n\xA7\n\xA7\n\xA7",
      );
      expect(Bun.wrapAnsi("\xA7\xA7\xA7\xA7", 2, { hard: true })).toBe("\xA7\xA7\n\xA7\xA7");
    });

    test("a cluster that is wider than columns does not leave an empty row", () => {
      expect(Bun.wrapAnsi("安安", 1, { hard: true })).toBe("安\n安");
      expect(Bun.wrapAnsi("a安b", 1, { hard: true })).toBe("a\n安\nb");
      expect(Bun.wrapAnsi("ab 安安", 1, { hard: true })).toBe("a\nb\n安\n安");
      expect(Bun.wrapAnsi(`x${heart}y${heart}z`, 1, { hard: true })).toBe(`x\n${heart}\ny\n${heart}\nz`);
      expect(Bun.wrapAnsi(`${red(family)}${family}`, 1, { hard: true })).toBe(`${red(family)}\n${family}`);
      // What has no width stays in the row of a cluster that is wider than columns.
      expect(Bun.wrapAnsi("安\u200B安\u200B", 1, { hard: true })).toBe("安\u200B\n安\u200B");
    });

    test("an escape sequence inside a cluster moves with the cluster", () => {
      const bold = "\x1b[1m";
      const heartInParts = `\u2764${bold}\uFE0F`;
      expect(Bun.stringWidth(heartInParts)).toBe(2);
      expect(Bun.wrapAnsi(heartInParts.repeat(3), 2, { hard: true })).toBe(
        [heartInParts, bold + heartInParts, bold + heartInParts].join("\x1b[22m\n"),
      );
      const familyInParts = `\u{1F468}\u200D\x1b]8;;https://bun.com\x07\u{1F469}\x1b]8;;\x07\u200D\u{1F467}`;
      expect(Bun.wrapAnsi(`ab${familyInParts}cd`, 3, { hard: true })).toBe(`ab\n${familyInParts}c\nd`);
    });

    test("an escape sequence between two clusters is not in either of them", () => {
      expect(Bun.wrapAnsi(red(heart.repeat(5)), 4, { hard: true })).toBe(
        [red(heart.repeat(2)), red(heart.repeat(2)), red(heart)].join("\n"),
      );
      // The color is open when the second row ends, so the third row opens it again before it closes it.
      expect(Bun.wrapAnsi(`${flag}\x1b[31m${flag}\x1b[39m${flag}`, 2, { hard: true })).toBe(
        `${flag}\n${red(flag)}\n${red("")}${flag}`,
      );
    });

    test.each([true, false])("a cluster is the same for ambiguousIsNarrow: %p", ambiguousIsNarrow => {
      const options = { hard: true, ambiguousIsNarrow };
      // U+0600 is a Prepend: it leads the cluster of the character after it.
      const prepended = "\u0600\u5B89";
      expect(Bun.stringWidth(prepended, { ambiguousIsNarrow })).toBe(2);
      expect(Bun.wrapAnsi(`ab${prepended}`, 3, options)).toBe(`ab\n${prepended}`);
      expect(Bun.wrapAnsi(prepended.repeat(3), 1, options)).toBe(rows(prepended, 3, 1));
      expect(Bun.wrapAnsi("\u0600\u{1F44D}".repeat(3), 3, options)).toBe(rows("\u0600\u{1F44D}", 3, 1));
      expect(Bun.wrapAnsi("\u0600a\uFE0F".repeat(10), 4, options)).toBe(rows("\u0600a\uFE0F", 10, 4));
      // A Hangul leading consonant and the syllable after it are one cluster, 4 columns wide.
      const syllableAfterConsonant = "\u1100\uAC00";
      expect(Bun.stringWidth(syllableAfterConsonant, { ambiguousIsNarrow })).toBe(4);
      expect(Bun.wrapAnsi(syllableAfterConsonant.repeat(3), 2, options)).toBe(rows(syllableAfterConsonant, 3, 1));
      expect(Bun.wrapAnsi(syllableAfterConsonant.repeat(3), 8, options)).toBe(rows(syllableAfterConsonant, 3, 2));
    });

    test("a lone surrogate has no width and stays in its row", () => {
      const heartAroundSurrogate = "\u2764\uD83D\uFE0F";
      expect(Bun.stringWidth(heartAroundSurrogate)).toBe(2);
      expect(Bun.wrapAnsi(heartAroundSurrogate.repeat(3), 2, { hard: true })).toBe(rows(heartAroundSurrogate, 3, 1));
      expect(Bun.wrapAnsi("安\uDE00安\uDE00", 2, { hard: true })).toBe("安\uDE00\n安\uDE00");
      expect(Bun.wrapAnsi("\uDE00abc", 2, { hard: true })).toBe("\uDE00ab\nc");
      // "ESC (" takes one more code unit, here the first half of the emoji. The row does not end between the halves.
      const afterCharsetEscape = "ab \x1b(\u{1F600}安安a";
      expect(Bun.wrapAnsi(afterCharsetEscape, 4, { wordWrap: false })).toBe("ab\x1b(\u{1F600}\n安安\na");
      expect(Bun.wrapAnsi(afterCharsetEscape, 4, { hard: true })).toBe("ab\x1b(\u{1F600}\n安安\na");
      expect(Bun.wrapAnsi(afterCharsetEscape, 4, { hard: true, trim: false })).toBe("ab \x1b(\u{1F600}\n安安\na");
    });

    test("a cluster of more than 1023 columns has all of its columns", () => {
      // Bun.stringWidth counts at most 1023 columns for one cluster. These 600 consonants are one cluster of 1200.
      const consonants = Buffer.alloc(600 * 3, "\u1100").toString();
      const wrapped = Bun.wrapAnsi(consonants + Buffer.alloc(2000, "a").toString(), 2000, { hard: true });
      expect(wrapped.split("\n").map(row => row.length)).toEqual([600 + 800, 1200]);
    });

    test("a long word after an emoji with a variation selector fills the row to columns", () => {
      // The arrow is 2 columns wide, so 47 letters fit beside it.
      const arrow = "\u27A1\uFE0F";
      expect(Bun.wrapAnsi(arrow + Buffer.alloc(60, "A").toString(), 49, { hard: true, trim: false })).toBe(
        `${arrow}${Buffer.alloc(47, "A").toString()}\n${Buffer.alloc(13, "A").toString()}`,
      );
    });

    // wrapWord measures one-codepoint clusters 64 at a time: the cluster goes through every place in a batch.
    test.each([
      ["a", accented, 1],
      ["a", heart, 1],
      ["\u{1F600}", thumb, 2],
      ["安", "か\u3099", 2],
    ])("after 1 to 130 times %p, the cluster %p is whole", (single, cluster, columns) => {
      const wrong: object[] = [];
      for (const options of [{ hard: true }, { wordWrap: false }]) {
        for (let count = 1; count <= 130; count++) {
          const wrapped = Bun.wrapAnsi(single.repeat(count) + cluster + single, columns, options);
          if (wrapped !== [...Array(count).fill(single), cluster, single].join("\n"))
            wrong.push({ count, options, wrapped });
        }
      }
      expect(wrong).toEqual([]);
    });

    // Words of clusters that are at most 2 columns wide, with colors around and inside clusters.
    test("each row takes the whole clusters that fit, for words of mixed clusters", () => {
      const prepended = "\u0600安";
      const units = [
        "a",
        "b",
        "安",
        "\u{1F600}",
        heart,
        keycap,
        family,
        flag,
        thumb,
        accented,
        conjunct,
        thai,
        prepended,
      ];
      let seed = 0x2764;
      const random = (below: number) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor((seed / 2 ** 32) * below);
      };
      const optionSets = [{ hard: true }, { wordWrap: false }, { hard: true, trim: false }];
      const wrong: object[] = [];
      for (let i = 0; i < 2000; i++) {
        const picked = Array.from({ length: 1 + random(14) }, () => units[random(units.length)]);
        const colored = picked.map(unit => {
          const kind = random(8);
          if (kind === 0) return red(unit);
          // Between the first codepoint of the cluster and the rest of it.
          const first = String.fromCodePoint(unit.codePointAt(0)!);
          if (kind === 1 && unit.length > first.length) return `${first}\x1b[1m${unit.slice(first.length)}`;
          return unit;
        });
        const word = colored.join("");
        const columns = 2 + random(7);
        const options = optionSets[random(optionSets.length)];
        // The text of each row: a cluster that does not fit starts the next row.
        const expected = [""];
        let rowWidth = 0;
        for (const unit of picked) {
          const width = Bun.stringWidth(unit);
          if (rowWidth + width > columns) {
            expected.push("");
            rowWidth = 0;
          }
          expected[expected.length - 1] += unit;
          rowWidth += width;
        }
        const wrapped = Bun.wrapAnsi(word, columns, options).split("\n");
        const text = wrapped.map(row => Bun.stripANSI(row));
        const total = wrapped.reduce((sum, row) => sum + Bun.stringWidth(row), 0);
        const isWellFormed = wrapped.every(row => row.isWellFormed());
        if (!Bun.deepEquals(text, expected) || total !== Bun.stringWidth(word) || !isWellFormed) {
          wrong.push({ word, columns, options, wrapped, expected });
        }
      }
      expect(wrong).toEqual([]);
    });
  });

  describe("word-initial cluster-fusing codepoints", () => {
    // A word-initial codepoint that joins the preceding grapheme cluster (e.g. the
    // combining enclosing keycap U+20E3 fusing with the separator space) makes the
    // row's width less than the sum of its parts, so it must be recomputed.
    const cases: [input: string, columns: number, hard: boolean, wordWrap: boolean, trim: boolean, expected: string][] =
      [
        ["aa \u20E3bb cc", 7, false, false, false, "aa \u20E3bb \ncc"],
        ["aa \u20E3bb cc", 7, false, false, true, "aa \u20E3bb\ncc"],
        ["aa \u20E3bb cc", 7, false, true, false, "aa \u20E3bb \ncc"],
        ["aa \u20E3bb cc", 7, false, true, true, "aa \u20E3bb\ncc"],
        ["aa \u20E3bb cc", 7, true, false, false, "aa \u20E3bb \ncc"],
        ["aa \u20E3bb cc", 7, true, false, true, "aa \u20E3bb\ncc"],
        ["aa \u20E3bb cc", 7, true, true, false, "aa \u20E3bb \ncc"],
        ["aa \u20E3bb cc", 7, true, true, true, "aa \u20E3bb\ncc"],
        ["aa \u20E3bb cc", 8, false, false, false, "aa \u20E3bb c\nc"],
        ["aa \u20E3bb cc", 8, false, false, true, "aa \u20E3bb c\nc"],
        ["aa \u20E3bb cc", 8, false, true, false, "aa \u20E3bb \ncc"],
        ["aa \u20E3bb cc", 8, false, true, true, "aa \u20E3bb\ncc"],
        ["aa \u20E3bb cc", 8, true, false, false, "aa \u20E3bb c\nc"],
        ["aa \u20E3bb cc", 8, true, false, true, "aa \u20E3bb c\nc"],
        ["aa \u20E3bb cc", 8, true, true, false, "aa \u20E3bb \ncc"],
        ["aa \u20E3bb cc", 8, true, true, true, "aa \u20E3bb\ncc"],
        ["aa \u20E3bb cc", 9, false, false, false, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, false, false, true, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, false, true, false, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, false, true, true, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, true, false, false, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, true, false, true, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, true, true, false, "aa \u20E3bb cc"],
        ["aa \u20E3bb cc", 9, true, true, true, "aa \u20E3bb cc"],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          false,
          false,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          false,
          false,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb\n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          false,
          true,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          false,
          true,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb\n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          true,
          false,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          true,
          false,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb\n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          true,
          true,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          7,
          true,
          true,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb\n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          false,
          false,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mc\u001B[39m\n\u001B[31mc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          false,
          false,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mc\u001B[39m\n\u001B[31mc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          false,
          true,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          false,
          true,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb\n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          true,
          false,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mc\u001B[39m\n\u001B[31mc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          true,
          false,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mc\u001B[39m\n\u001B[31mc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          true,
          true,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          8,
          true,
          true,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb\n\u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          false,
          false,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          false,
          false,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          false,
          true,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          false,
          true,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          true,
          false,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          true,
          false,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          true,
          true,
          false,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        [
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
          9,
          true,
          true,
          true,
          "\u001B[31maa\u001B[39m \u20E3bb \u001B[31mcc\u001B[39m",
        ],
        ["aa\tz \uFE0Fbb cc", 8, false, false, false, "aa\tz \uFE0Fbb c\nc"],
        ["aa\tz \uFE0Fbb cc", 8, false, false, true, "aa\tz \uFE0Fbb c\nc"],
        ["aa\tz \uFE0Fbb cc", 8, false, true, false, "aa\tz \uFE0Fbb \ncc"],
        ["aa\tz \uFE0Fbb cc", 8, false, true, true, "aa\tz \uFE0Fbb\ncc"],
        ["aa\tz \uFE0Fbb cc", 8, true, false, false, "aa\tz \uFE0Fbb c\nc"],
        ["aa\tz \uFE0Fbb cc", 8, true, false, true, "aa\tz \uFE0Fbb c\nc"],
        ["aa\tz \uFE0Fbb cc", 8, true, true, false, "aa\tz \uFE0Fbb \ncc"],
        ["aa\tz \uFE0Fbb cc", 8, true, true, true, "aa\tz \uFE0Fbb\ncc"],
        ["aa \u0301bb cc", 8, false, false, false, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, false, false, true, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, false, true, false, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, false, true, true, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, true, false, false, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, true, false, true, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, true, true, false, "aa \u0301bb cc"],
        ["aa \u0301bb cc", 8, true, true, true, "aa \u0301bb cc"],
        // U+0600 (Prepend) is a width-0 first word; with trim the next word is
        // appended with no separator space and fuses with it across the rows.
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, false, false, false, "\u0600 \u{1F44D}\u{1F3FF}ab c\nd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, false, false, true, "\u0600\u{1F44D}\u{1F3FF}ab\ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, false, true, false, "\u0600 \u{1F44D}\u{1F3FF}ab \ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, false, true, true, "\u0600\u{1F44D}\u{1F3FF}ab\ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, true, false, false, "\u0600 \u{1F44D}\u{1F3FF}ab c\nd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, true, false, true, "\u0600\u{1F44D}\u{1F3FF}ab\ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, true, true, false, "\u0600 \u{1F44D}\u{1F3FF}ab \ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 7, true, true, true, "\u0600\u{1F44D}\u{1F3FF}ab\ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, false, false, false, "\u0600 \u{1F44D}\u{1F3FF}ab cd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, false, false, true, "\u0600\u{1F44D}\u{1F3FF}ab c\nd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, false, true, false, "\u0600 \u{1F44D}\u{1F3FF}ab cd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, false, true, true, "\u0600\u{1F44D}\u{1F3FF}ab\ncd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, true, false, false, "\u0600 \u{1F44D}\u{1F3FF}ab cd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, true, false, true, "\u0600\u{1F44D}\u{1F3FF}ab c\nd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, true, true, false, "\u0600 \u{1F44D}\u{1F3FF}ab cd"],
        ["\u0600 \u{1F44D}\u{1F3FF}ab cd", 8, true, true, true, "\u0600\u{1F44D}\u{1F3FF}ab\ncd"],
        // Same no-space seam with the Prepend hidden behind a trailing escape:
        // the cluster still fuses across the escape sequence.
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          false,
          false,
          false,
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab c\nd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          false,
          false,
          true,
          "\u001B[31m\u0600\u001B[39m\u{1F44D}\u{1F3FF}ab\ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          false,
          true,
          false,
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab \ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          false,
          true,
          true,
          "\u001B[31m\u0600\u001B[39m\u{1F44D}\u{1F3FF}ab\ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          true,
          false,
          false,
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab c\nd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          true,
          false,
          true,
          "\u001B[31m\u0600\u001B[39m\u{1F44D}\u{1F3FF}ab\ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          true,
          true,
          false,
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab \ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u{1F44D}\u{1F3FF}ab cd",
          7,
          true,
          true,
          true,
          "\u001B[31m\u0600\u001B[39m\u{1F44D}\u{1F3FF}ab\ncd",
        ],
        // ANSI-prefixed words: an SGR sequence (ESC is ASCII) at the start of a word
        // must not hide the cluster-fusing codepoint that actually lands on the seam.
        // Escape-wrapped emoji+modifier word after an escape-wrapped width-0 Prepend row.
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          false,
          false,
          false,
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab c\nd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          false,
          false,
          true,
          "\u001B[31m\u0600\u001B[39m\u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab\ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          false,
          true,
          false,
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab \ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          false,
          true,
          true,
          "\u001B[31m\u0600\u001B[39m\u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab\ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          true,
          false,
          false,
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab c\nd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          true,
          false,
          true,
          "\u001B[31m\u0600\u001B[39m\u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab\ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          true,
          true,
          false,
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab \ncd",
        ],
        [
          "\u001B[31m\u0600\u001B[39m \u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab cd",
          7,
          true,
          true,
          true,
          "\u001B[31m\u0600\u001B[39m\u001B[31m\u{1F44D}\u{1F3FF}\u001B[39mab\ncd",
        ],
        // Escape-prefixed keycap word: SPACE + U+20E3 still fuses across the escape.
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, false, false, false, "aa \u001B[31m\u20E3bb\u001B[39m \ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, false, false, true, "aa \u001B[31m\u20E3bb\u001B[39m\ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, false, true, false, "aa \u001B[31m\u20E3bb\u001B[39m \ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, false, true, true, "aa \u001B[31m\u20E3bb\u001B[39m\ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, true, false, false, "aa \u001B[31m\u20E3bb\u001B[39m \ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, true, false, true, "aa \u001B[31m\u20E3bb\u001B[39m\ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, true, true, false, "aa \u001B[31m\u20E3bb\u001B[39m \ncc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 7, true, true, true, "aa \u001B[31m\u20E3bb\u001B[39m\ncc"],
        // At 9 columns the fused row fits exactly (real width 9); the stale additive
        // width (10) would wrongly wrap it.
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, false, false, false, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, false, false, true, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, false, true, false, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, false, true, true, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, true, false, false, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, true, false, true, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, true, true, false, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
        ["aa \u001B[31m\u20E3bb\u001B[39m cc", 9, true, true, true, "aa \u001B[31m\u20E3bb\u001B[39m cc"],
      ];

    test.each(cases)(
      "wrapAnsi(%j, %i, { hard: %p, wordWrap: %p, trim: %p })",
      (input, columns, hard, wordWrap, trim, expected) => {
        expect(Bun.wrapAnsi(input, columns, { hard, wordWrap, trim })).toBe(expected);
      },
    );
  });

  describe("existing newlines", () => {
    test("preserves existing newlines", () => {
      const input = "hello\nworld";
      const result = Bun.wrapAnsi(input, 10);
      expect(result).toBe("hello\nworld");
    });

    test("wraps within lines separated by newlines", () => {
      const input = "hello world\nfoo bar";
      const result = Bun.wrapAnsi(input, 5);
      expect(result.split("\n").length).toBeGreaterThan(2);
    });
  });

  describe("edge cases", () => {
    test("handles tabs", () => {
      const input = "a\tb";
      const result = Bun.wrapAnsi(input, 10);
      expect(typeof result).toBe("string");
    });

    test("handles Windows line endings", () => {
      const input = "hello\r\nworld";
      const result = Bun.wrapAnsi(input, 10);
      expect(typeof result).toBe("string");
    });

    test("handles consecutive spaces", () => {
      const input = "hello    world";
      const result = Bun.wrapAnsi(input, 10);
      expect(typeof result).toBe("string");
    });
  });

  describe("ambiguousIsNarrow option", () => {
    test("default treats ambiguous as narrow", () => {
      // By default, ambiguous width chars should be treated as width 1
      const result1 = Bun.wrapAnsi("αβγ", 3);
      // Greek letters are ambiguous width
      expect(typeof result1).toBe("string");
    });

    test("ambiguousIsNarrow false treats as wide", () => {
      const result = Bun.wrapAnsi("αβγ", 3, { ambiguousIsNarrow: false });
      expect(typeof result).toBe("string");
    });
  });

  describe("edge cases for columns", () => {
    test("negative columns returns input unchanged", () => {
      expect(Bun.wrapAnsi("hello world", -5)).toBe("hello world");
      expect(Bun.wrapAnsi("hello world", -Infinity)).toBe("hello world");
    });

    test("Infinity columns returns input unchanged", () => {
      expect(Bun.wrapAnsi("hello world", Infinity)).toBe("hello world");
    });

    test("NaN columns returns input unchanged", () => {
      expect(Bun.wrapAnsi("hello world", NaN)).toBe("hello world");
    });
  });

  describe("width tracking", () => {
    test("width tracking after line wrap with full-width chars", () => {
      // Each full-width character has width 2
      const input = "あいうえお"; // 5 chars, total width 10
      const result = Bun.wrapAnsi(input, 4, { hard: true });
      // Width 4 allows 2 full-width chars per line: "あい"(4), "うえ"(4), "お"(2)
      expect(result).toBe("あい\nうえ\nお");
    });

    test("width tracking with mixed width chars", () => {
      // ASCII(width 1) and full-width(width 2) mixed
      const input = "aあbい"; // widths: 1+2+1+2 = 6
      const result = Bun.wrapAnsi(input, 3, { hard: true });
      // "aあ"(3) on line 1, "bい"(3) on line 2
      expect(result).toBe("aあ\nbい");
    });
  });

  describe("extended SGR codes", () => {
    test("256-color preserved across line wrap", () => {
      const input = "\x1b[38;5;196mRed text here\x1b[0m";
      const result = Bun.wrapAnsi(input, 5);
      // 256-color sequences should not be closed/reopened at line breaks
      expect(result).toBe("\x1b[38;5;196mRed\ntext\nhere\x1b[0m");
    });

    test("TrueColor preserved across line wrap", () => {
      const input = "\x1b[38;2;255;128;0mOrange text\x1b[0m";
      const result = Bun.wrapAnsi(input, 6);
      // TrueColor sequences should not be closed/reopened at line breaks
      expect(result).toBe("\x1b[38;2;255;128;0mOrange\ntext\x1b[0m");
    });

    test("multiple styles (bold + color) preserved", () => {
      const input = "\x1b[1m\x1b[31mBold Red text here\x1b[0m";
      const result = Bun.wrapAnsi(input, 5);
      // Bold stays, color closes with 39 and reopens with 31
      expect(result).toBe(
        "\x1b[1m\x1b[31mBold\x1b[39m\n\x1b[31mRed\x1b[39m\n\x1b[31mtext\x1b[39m\n\x1b[31mhere\x1b[0m",
      );
    });
  });

  // A 64 KiB synthetic allocation limit: 2048 rows in a line, 65,536 Latin-1 or 32,768 UTF-16 characters in a row.
  describe("a row or a row list that cannot grow", () => {
    const outOfMemory = "RangeError: Out of memory";

    // `cases` is the source of { name: [input, columns, options?] }. The child reports each result's length, or the
    // error. It builds the inputs with repeat(), which does not depend on the limit the child runs under.
    async function wrapWithSyntheticLimit(cases: string) {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const cases = ${cases};
          const results = {};
          for (const [name, args] of Object.entries(cases)) {
            try {
              results[name] = Bun.wrapAnsi(...args).length;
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
      return { stdout: JSON.parse(stdout || "null"), stderr, exitCode };
    }

    test.concurrent("throws when the list of rows cannot grow", async () => {
      const result = await wrapWithSyntheticLimit(`{
        rowsAtBound: ["a ".repeat(2048), 1],
        rowsPastBound: ["a ".repeat(2049), 1],
        wideRowsAtBound: ["あ ".repeat(2048), 2],
        wideRowsPastBound: ["あ ".repeat(2049), 2],
        // In each case below a different statement of wrapAnsi.cpp starts the row that does not fit.
        // placeWord(): the row is full and wordWrap is off.
        wordsNoWordWrap: ["a ".repeat(3000), 1, { wordWrap: false }],
        // placeWord(): a hard-wrapped word starts on a row of its own.
        hardWords: ["bb ".repeat(1500), 1, { hard: true }],
        // wrapWord(): the row is full and the word goes on.
        hardWord: ["a".repeat(3000), 1, { hard: true }],
        // wrapWord(): a wide character does not fit in the row.
        wideHardWord: ["あ".repeat(3000), 1, { hard: true }],
        // The other two callers of wrapWord().
        wordNoWordWrap: ["a".repeat(3000), 1, { wordWrap: false }],
        wordNoWordWrapAfterText: ["a " + "b".repeat(7000), 3, { wordWrap: false }],
        // wrapWord(), for a grapheme cluster of two codepoints: it does not fit in the row.
        clusterHardWord: ["\u2764\uFE0F".repeat(3000), 3, { hard: true }],
        // wrapWord(), for the same cluster: the row is full and the word goes on.
        clustersFillRows: ["\u2764\uFE0F".repeat(3000), 2, { hard: true }],
      }`);
      expect(result).toEqual({
        stdout: {
          rowsAtBound: 4095,
          rowsPastBound: outOfMemory,
          wideRowsAtBound: 4095,
          wideRowsPastBound: outOfMemory,
          wordsNoWordWrap: outOfMemory,
          hardWords: outOfMemory,
          hardWord: outOfMemory,
          wideHardWord: outOfMemory,
          wordNoWordWrap: outOfMemory,
          wordNoWordWrapAfterText: outOfMemory,
          clusterHardWord: outOfMemory,
          clustersFillRows: outOfMemory,
        },
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent("throws when one row cannot grow", async () => {
      // No text here is wider than columns before a row passes the bound, so one row takes all of it.
      const result = await wrapWithSyntheticLimit(`{
        wordAtBound: ["a".repeat(65536), 100000],
        wordPastBound: ["a".repeat(65537), 100000],
        wideWordAtBound: ["あ".repeat(32768), 100000],
        wideWordPastBound: ["あ".repeat(32769), 100000],
        // The last space is character 65,536 of its row, then character 65,537.
        spaceAtBound: ["a" + " a".repeat(32767) + " ", 100000],
        spacePastBound: ["aa" + " a".repeat(32767) + " ", 100000],
        // In each case below a different statement of wrapAnsi.cpp adds the text that does not fit.
        // placeWord(): a word after other words.
        words: ["ab ".repeat(30000), 100000],
        // wrapWord(): the text of a row that is full.
        hardWord: ["a".repeat(70000), 69999, { hard: true }],
        escapesInHardWord: ["\\x1b[31m".repeat(14000) + "a".repeat(11), 10, { hard: true }],
        // wrapWord(): the text of a row before a character that does not fit.
        wideCharacterInHardWord: ["\xA7".repeat(70000), 139999, { hard: true, ambiguousIsNarrow: false }],
        // wrapWord(): the text of the last row.
        lastRowOfHardWord: ["aa" + "\\x1b[31m".repeat(14000) + "a", 2, { hard: true }],
        // wrapWord(): a last row of only escape sequences goes back into the row before it.
        trailingEscapeFoldedBack: ["a".repeat(2 * 65534) + "\\x1b[39m", 65534, { hard: true }],
        // The same four statements of wrapWord() for a 16-bit word of grapheme clusters of two codepoints.
        clustersFillRow: ["\u2764\uFE0F".repeat(17000), 33998, { hard: true }],
        escapesInClusterWord: ["\\x1b[31m".repeat(7000) + "\u2764\uFE0F".repeat(6), 10, { hard: true }],
        clusterInHardWord: ["\u2764\uFE0F".repeat(17000), 33999, { hard: true }],
        lastRowOfClusterWord: ["\u2764\uFE0F" + "\\x1b[31m".repeat(7000) + "\u2764\uFE0F", 2, { hard: true }],
        trailingEscapeAfterClusters: ["\u2764\uFE0F".repeat(2 * 16383) + "\\x1b[39m", 32766, { hard: true }],
      }`);
      expect(result).toEqual({
        stdout: {
          wordAtBound: 65536,
          wordPastBound: outOfMemory,
          wideWordAtBound: 32768,
          wideWordPastBound: outOfMemory,
          spaceAtBound: 65535,
          spacePastBound: outOfMemory,
          words: outOfMemory,
          hardWord: outOfMemory,
          escapesInHardWord: outOfMemory,
          wideCharacterInHardWord: outOfMemory,
          lastRowOfHardWord: outOfMemory,
          trailingEscapeFoldedBack: outOfMemory,
          clustersFillRow: outOfMemory,
          escapesInClusterWord: outOfMemory,
          clusterInHardWord: outOfMemory,
          lastRowOfClusterWord: outOfMemory,
          trailingEscapeAfterClusters: outOfMemory,
        },
        stderr: "",
        exitCode: 0,
      });
    });
  });

  describe("long inputs", () => {
    test("wraps a long run of color escape sequences on one line", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          [
            `const count = 100000;`,
            `const input = Buffer.alloc(count * 6, "\\x1b[31m ").toString();`,
            `const expected = Buffer.alloc(count * 5, "\\x1b[31m").toString();`,
            `const result = Bun.wrapAnsi(input, 80);`,
            `console.log(result === expected ? "match" : "mismatch:" + result.length);`,
          ].join("\n"),
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("match\n");
      expect(exitCode).toBe(0);
    });

    // A single word made of many escape sequences (no separator spaces) must
    // stay linear: the word-separator scan advances past each escape once
    // instead of re-searching to the end of the line per escape.
    test("keeps a long space-free run of colored characters on one row", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          [
            `const input = Buffer.alloc(100000 * 6, "\\x1b[31mX").toString();`,
            `const result = Bun.wrapAnsi(input, 80);`,
            `console.log(result === input ? "match" : "mismatch:" + result.length);`,
          ].join("\n"),
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("match\n");
      expect(exitCode).toBe(0);
    });

    // A hard wrap walks each grapheme cluster on its own: the time stays linear in the length of the word.
    test("hard-wraps a long word of emoji between the emoji", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          [
            `const count = 100000;`,
            `const heart = "\\u2764\\uFE0F";`,
            `const input = Buffer.alloc(count * 6, heart).toString();`,
            `const expected = Buffer.alloc(count * 6 + count / 10, heart.repeat(10) + "\\n").toString().slice(0, -1);`,
            `const result = Bun.wrapAnsi(input, 20, { hard: true });`,
            `console.log(result === expected ? "match" : "mismatch:" + result.length);`,
          ].join("\n"),
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("match\n");
      expect(exitCode).toBe(0);
    });

    test("keeps a long line of words on one row when columns is very large", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          [
            `const count = 400000;`,
            `const input = Buffer.alloc(count * 5, "word ").toString();`,
            `const expected = input.slice(0, -1);`,
            `const result = Bun.wrapAnsi(input, 2 ** 30);`,
            `console.log(result === expected ? "match" : "mismatch:" + result.length);`,
          ].join("\n"),
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });

      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stdout).toBe("match\n");
      expect(exitCode).toBe(0);
    });
  });

  test("throws when the output exceeds the string length limit", () => {
    // Each of the 64 rows reopens the hyperlink.
    const input = `\x1b]8;;http://example.com/${Buffer.alloc(100_000, "a")}\x07` + Buffer.alloc(64 * 2, "a ");
    const originalLimit = setSyntheticAllocationLimitForTesting(1024 * 1024);
    try {
      expect(() => Bun.wrapAnsi(input, 1).length).toThrow("Out of memory");
      expect(() => Bun.wrapAnsi(input + "\u2603", 1).length).toThrow("Out of memory");
    } finally {
      setSyntheticAllocationLimitForTesting(originalLimit);
    }
  });
});
