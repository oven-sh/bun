import { describe, expect, it } from "bun:test";
import { gc as gcTrace, withoutAggressiveGC } from "harness";
import { isStringOneByteRepresentation } from "node:v8";

const getByteLength = str => {
  // returns the byte length of an utf8 string
  var s = str.length;
  for (var i = str.length - 1; i >= 0; i--) {
    var code = str.charCodeAt(i);
    if (code > 0x7f && code <= 0x7ff) s++;
    else if (code > 0x7ff && code <= 0xffff) s += 2;
    if (code >= 0xdc00 && code <= 0xdfff) i--; //trail surrogate
  }
  return s;
};

it("not enough space for replacement character", () => {
  const encoder = new TextEncoder();
  const bytes = new Uint8Array(2);
  const result = encoder.encodeInto("\udc00", bytes);
  expect(result.read).toBe(0);
  expect(result.written).toBe(0);
  expect(Array.from(bytes)).toEqual([0x00, 0x00]);
});

describe("encodeInto astral characters and buffer sizing", () => {
  // WHATWG Encoding spec: a code point that doesn't fit in the remaining
  // destination space is left unwritten, and that destination space is left
  // untouched. A previous implementation incorrectly wrote U+FFFD when a
  // valid 4-byte astral character met an exactly-3-byte buffer.
  it.each([
    ["\u{1F600}", 3, { read: 0, written: 0 }, [0xaa, 0xaa, 0xaa]],
    ["\u{1F600}", 4, { read: 2, written: 4 }, [0xf0, 0x9f, 0x98, 0x80]],
    ["\u{1F600}", 2, { read: 0, written: 0 }, [0xaa, 0xaa]],
    ["\uD800", 3, { read: 1, written: 3 }, [0xef, 0xbf, 0xbd]],
    ["\uDC00", 3, { read: 1, written: 3 }, [0xef, 0xbf, 0xbd]],
    ["\uD800", 2, { read: 0, written: 0 }, [0xaa, 0xaa]],
    ["a\u{1F600}", 3, { read: 1, written: 1 }, [0x61, 0xaa, 0xaa]],
    ["a\u{1F600}", 4, { read: 1, written: 1 }, [0x61, 0xaa, 0xaa, 0xaa]],
    ["a\u{1F600}", 5, { read: 3, written: 5 }, [0x61, 0xf0, 0x9f, 0x98, 0x80]],
  ])("%j into %i-byte buffer", (input, size, expectedResult, expectedBytes) => {
    const bytes = new Uint8Array(size).fill(0xaa);
    const result = new TextEncoder().encodeInto(input, bytes);
    expect(Array.from(bytes)).toEqual(expectedBytes);
    expect(result).toEqual(expectedResult);
  });
});

describe("TextEncoder", () => {
  it("should handle undefined", () => {
    const encoder = new TextEncoder();
    expect(encoder.encode(undefined).length).toBe(0);
    expect(encoder.encode(null).length).toBe(4);
    expect(encoder.encode("").length).toBe(0);
  });
  it("should encode latin1 text with non-ascii latin1 characters", () => {
    var text = "H©ell©o Wor©ld!";

    gcTrace(true);
    const encoder = new TextEncoder();
    const encoded = encoder.encode(text);
    gcTrace(true);
    const into = new Uint8Array(100);
    const out = encoder.encodeInto(text, into);
    gcTrace(true);
    expect(out.read).toBe(text.length);

    expect(encoded instanceof Uint8Array).toBe(true);
    const result = [72, 194, 169, 101, 108, 108, 194, 169, 111, 32, 87, 111, 114, 194, 169, 108, 100, 33];
    for (let i = 0; i < result.length; i++) {
      expect(encoded[i]).toBe(result[i]);
      expect(into[i]).toBe(result[i]);
    }
    expect(encoded.length).toBe(result.length);
    expect(out.written).toBe(result.length);

    const repeatCOunt = 16;
    text = "H©ell©o Wor©ld!".repeat(repeatCOunt);
    const byteLength = getByteLength(text);
    const encoded2 = encoder.encode(text);
    expect(encoded2.length).toBe(byteLength);
    const into2 = new Uint8Array(byteLength);
    const out2 = encoder.encodeInto(text, into2);
    expect(out2.read).toBe(text.length);
    expect(out2.written).toBe(byteLength);
    expect(into2).toEqual(encoded2);
    const repeatedResult = new Uint8Array(byteLength);
    for (let i = 0; i < repeatCOunt; i++) {
      repeatedResult.set(result, i * result.length);
    }
    expect(into2).toEqual(repeatedResult);
  });

  it("should encode latin1 text", async () => {
    gcTrace(true);
    const text = "Hello World!";
    const encoder = new TextEncoder();
    gcTrace(true);
    const encoded = encoder.encode(text);
    gcTrace(true);
    expect(encoded instanceof Uint8Array).toBe(true);
    expect(encoded.length).toBe(text.length);
    gcTrace(true);
    const result = [72, 101, 108, 108, 111, 32, 87, 111, 114, 108, 100, 33];
    for (let i = 0; i < result.length; i++) {
      expect(encoded[i]).toBe(result[i]);
    }

    let t = [
      {
        str: "\u009c\u0097",
        expected: [194, 156, 194, 151],
      },
      {
        str: "世",
        expected: [228, 184, 150],
      },
      // Less than 0, out of range.
      {
        str: -1,
        expected: [45, 49],
      },
      // Greater than 0x10FFFF, out of range.
      {
        str: 0x110000,
        expected: [49, 49, 49, 52, 49, 49, 50],
      },
      // The Unicode replacement character.
      {
        str: "\uFFFD",
        expected: [239, 191, 189],
      },
    ];
    for (let { str, expected } of t) {
      let utf8 = new TextEncoder().encode(str);
      expect([...utf8]).toEqual(expected);
    }

    expect([...new TextEncoder().encode(String.fromCodePoint(0))]).toEqual([0]);

    const fixture = new Uint8Array(await Bun.file(import.meta.dir + "/utf8-encoding-fixture.bin").arrayBuffer());
    const length = 0x110000;
    let textEncoder = new TextEncoder();
    let textDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
    let encodeOut = new Uint8Array(length * 4);
    let encodeIntoOut = new Uint8Array(length * 4);
    let encodeIntoBuffer = new Uint8Array(4);
    let encodeDecodedOut = new Uint8Array(length * 4);
    for (let i = 0, offset = 0; i < length; i++, offset += 4) {
      const s = String.fromCodePoint(i);
      const u = textEncoder.encode(s);
      encodeOut.set(u, offset);

      textEncoder.encodeInto(s, encodeIntoBuffer);
      encodeIntoOut.set(encodeIntoBuffer, offset);

      const decoded = textDecoder.decode(encodeIntoBuffer);
      const encoded = textEncoder.encode(decoded);
      encodeDecodedOut.set(encoded, offset);
    }

    expect(encodeOut).toEqual(fixture);
    expect(encodeIntoOut).toEqual(fixture);
    expect(encodeOut).toEqual(encodeIntoOut);
    expect(encodeDecodedOut).toEqual(encodeOut);
    expect(encodeDecodedOut).toEqual(encodeIntoOut);
    expect(encodeDecodedOut).toEqual(fixture);

    expect(() => textEncoder.encode(String.fromCodePoint(length + 1))).toThrow();
  });

  it("should encode long latin1 text", async () => {
    const text = "Hello World!".repeat(1000);
    const encoder = new TextEncoder();
    gcTrace(true);
    const encoded = encoder.encode(text);
    gcTrace(true);
    expect(encoded instanceof Uint8Array).toBe(true);
    expect(encoded.length).toBe(text.length);
    gcTrace(true);
    const decoded = new TextDecoder().decode(encoded);
    expect(decoded).toBe(text);
    gcTrace();
    await new Promise(resolve => setTimeout(resolve, 1));
    gcTrace();
    expect(decoded).toBe(text);
  });

  it("should encode latin1 rope text", () => {
    var text = "Hello";
    text += " ";
    text += "World!";

    gcTrace(true);
    const encoder = new TextEncoder();
    const encoded = encoder.encode(text);
    gcTrace(true);
    const into = new Uint8Array(100);
    const out = encoder.encodeInto(text, into);
    gcTrace(true);
    expect(out.read).toBe(text.length);
    expect(out.written).toBe(encoded.length);
    expect(encoded instanceof Uint8Array).toBe(true);
    const result = [72, 101, 108, 108, 111, 32, 87, 111, 114, 108, 100, 33];
    for (let i = 0; i < result.length; i++) {
      expect(encoded[i]).toBe(result[i]);
      expect(encoded[i]).toBe(into[i]);
    }
    expect(encoded.length).toBe(getByteLength(text));
  });

  it("should encode latin1 rope text with non-ascii latin1 characters", () => {
    var text = "H©ell©o";
    text += " ";
    text += "Wor©ld!";

    gcTrace(true);
    const encoder = new TextEncoder();
    const encoded = encoder.encode(text);
    gcTrace(true);
    const into = new Uint8Array(100);
    const out = encoder.encodeInto(text, into);
    gcTrace(true);
    expect(out.read).toBe(text.length);

    expect(encoded instanceof Uint8Array).toBe(true);
    const result = [72, 194, 169, 101, 108, 108, 194, 169, 111, 32, 87, 111, 114, 194, 169, 108, 100, 33];

    for (let i = 0; i < result.length; i++) {
      expect(encoded[i]).toBe(into[i]);
      expect(encoded[i]).toBe(result[i]);
    }
    expect(encoded.length).toBe(result.length);
    expect(out.written).toBe(encoded.length);

    withoutAggressiveGC(() => {
      for (let i = 0; i < 10_000; i++) {
        expect(encoder.encodeInto(text, into)).toEqual(out);
      }
    });
  });

  it("should encode utf-16 text", () => {
    var text = `❤️ Red Heart
              ✨ Sparkles
              🔥 Fire
          `;
    var encoder = new TextEncoder();
    var decoder = new TextDecoder();
    gcTrace(true);
    expect(decoder.decode(encoder.encode(text))).toBe(text);
    gcTrace(true);
  });

  // this test is from a web platform test in WebKit
  describe("should use a unicode replacement character for invalid surrogate pairs", () => {
    var bad = [
      {
        encoding: "utf-16le",
        input: [0x00, 0xd8],
        expected: "\uFFFD",
        name: "lone surrogate lead",
      },
      {
        encoding: "utf-16le",
        input: [0x00, 0xdc],
        expected: "\uFFFD",
        name: "lone surrogate trail",
      },
      {
        encoding: "utf-16le",
        input: [0x00, 0xd8, 0x00, 0x00],
        expected: "\uFFFD\u0000",
        name: "unmatched surrogate lead",
      },
      {
        encoding: "utf-16le",
        input: [0x00, 0xdc, 0x00, 0x00],
        expected: "\uFFFD\u0000",
        name: "unmatched surrogate trail",
      },
      {
        encoding: "utf-16le",
        input: [0x00, 0xdc, 0x00, 0xd8],
        expected: "\uFFFD\uFFFD",
        name: "swapped surrogate pair",
      },
    ];

    bad.forEach(function (t) {
      it(t.encoding + " - " + t.name, () => {
        gcTrace(true);
        expect(new TextDecoder(t.encoding).decode(new Uint8Array(t.input))).toBe(t.expected);
        expect(new TextDecoder(t.encoding).decode(new Uint16Array(new Uint8Array(t.input).buffer))).toBe(t.expected);
        gcTrace(true);
      });
      //   test(function () {
      //     assert_throws_js(TypeError, function () {
      //       new TextDecoder(t.encoding, { fatal: true }).decode(
      //         new Uint8Array(t.input)
      //       );
      //     });
      //   }, t.encoding + " - " + t.name + " (fatal flag set)");
    });
  });

  describe("comprehensive invalid UTF-16 edge cases", () => {
    it("should handle trailing unpaired high surrogates", () => {
      const encoder = new TextEncoder();

      // Single trailing high surrogate
      const test1 = "Hello" + String.fromCharCode(0xd800);
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("Hello\uFFFD");

      // Multiple trailing high surrogates
      const test2 = "Hello" + String.fromCharCode(0xd800, 0xd801, 0xdbff);
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("Hello\uFFFD\uFFFD\uFFFD");
    });

    it("should handle trailing unpaired low surrogates", () => {
      const encoder = new TextEncoder();

      // Single trailing low surrogate
      const test1 = "World" + String.fromCharCode(0xdc00);
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("World\uFFFD");

      // Multiple trailing low surrogates
      const test2 = "World" + String.fromCharCode(0xdc00, 0xdc01, 0xdfff);
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("World\uFFFD\uFFFD\uFFFD");
    });

    it("should handle leading unpaired surrogates", () => {
      const encoder = new TextEncoder();

      // Leading high surrogate
      const test1 = String.fromCharCode(0xd800) + "Hello";
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("\uFFFDHello");

      // Leading low surrogate
      const test2 = String.fromCharCode(0xdc00) + "World";
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("\uFFFDWorld");
    });

    it("should handle mixed valid and invalid surrogates", () => {
      const encoder = new TextEncoder();

      // Valid emoji followed by unpaired high surrogate
      const test1 = "🌍" + String.fromCharCode(0xd800);
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("🌍\uFFFD");

      // Unpaired low surrogate followed by valid emoji
      const test2 = String.fromCharCode(0xdc00) + "🌍";
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("\uFFFD🌍");

      // Alternating valid and invalid
      const test3 = "A" + String.fromCharCode(0xd800) + "B" + String.fromCharCode(0xdc00) + "C";
      const encoded3 = encoder.encode(test3);
      const decoded3 = new TextDecoder().decode(encoded3);
      expect(decoded3).toBe("A\uFFFDB\uFFFDC");
    });

    it("should handle strings with only unpaired surrogates", () => {
      const encoder = new TextEncoder();

      // Only unpaired high surrogates
      const test1 = String.fromCharCode(0xd800, 0xd801, 0xd802);
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("\uFFFD\uFFFD\uFFFD");

      // Only unpaired low surrogates
      const test2 = String.fromCharCode(0xdc00, 0xdc01, 0xdc02);
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("\uFFFD\uFFFD\uFFFD");

      // Mixed unpaired surrogates
      const test3 = String.fromCharCode(0xdc00, 0xd800, 0xdc01, 0xd801);
      const encoded3 = encoder.encode(test3);
      const decoded3 = new TextDecoder().decode(encoded3);
      expect(decoded3).toBe("\uFFFD\uD800\uDC01\uFFFD");
    });

    it("should handle invalid surrogate pairs", () => {
      const encoder = new TextEncoder();

      // High surrogate not followed by low surrogate
      const test1 = String.fromCharCode(0xd800, 0x0041); // High surrogate + 'A'
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("\uFFFDA");

      // Low surrogate not preceded by high surrogate
      const test2 = String.fromCharCode(0x0041, 0xdc00); // 'A' + low surrogate
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("A\uFFFD");

      // Two high surrogates in a row
      const test3 = String.fromCharCode(0xd800, 0xd801);
      const encoded3 = encoder.encode(test3);
      const decoded3 = new TextDecoder().decode(encoded3);
      expect(decoded3).toBe("\uFFFD\uFFFD");

      // Two low surrogates in a row
      const test4 = String.fromCharCode(0xdc00, 0xdc01);
      const encoded4 = encoder.encode(test4);
      const decoded4 = new TextDecoder().decode(encoded4);
      expect(decoded4).toBe("\uFFFD\uFFFD");
    });

    it("should handle edge case buffer boundaries with invalid UTF-16", () => {
      const encoder = new TextEncoder();

      // Large string ending with unpaired surrogate
      const largeStr = "A".repeat(100000) + String.fromCharCode(0xd800);
      const encoded = encoder.encode(largeStr);
      const decoded = new TextDecoder().decode(encoded);
      expect(decoded.length).toBe(100001); // 100000 'A's + 1 replacement char
      expect(decoded.endsWith("\uFFFD")).toBe(true);

      // Large string with unpaired surrogates scattered throughout
      let scatteredStr = "";
      for (let i = 0; i < 1000; i++) {
        scatteredStr += "Hello";
        if (i % 100 === 0) {
          scatteredStr += String.fromCharCode(0xd800);
        }
      }
      const encoded2 = encoder.encode(scatteredStr);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toContain("\uFFFD");
    });

    it("should handle encodeInto with insufficient buffer for replacement characters", () => {
      const encoder = new TextEncoder();

      // Unpaired surrogate needs 3 bytes for U+FFFD, but buffer is too small
      const str = String.fromCharCode(0xd800);
      const buffer1 = new Uint8Array(2); // Too small for U+FFFD
      const result1 = encoder.encodeInto(str, buffer1);
      expect(result1.read).toBe(0); // Should not read the surrogate
      expect(result1.written).toBe(0); // Should not write anything

      // Buffer exactly the right size
      const buffer2 = new Uint8Array(3); // Exact size for U+FFFD
      const result2 = encoder.encodeInto(str, buffer2);
      expect(result2.read).toBe(1); // Should read the surrogate
      expect(result2.written).toBe(3); // Should write U+FFFD
      expect(Array.from(buffer2)).toEqual([0xef, 0xbf, 0xbd]); // U+FFFD in UTF-8

      // Multiple unpaired surrogates with limited buffer
      const str2 = String.fromCharCode(0xd800, 0xd801);
      const buffer3 = new Uint8Array(3); // Only room for one replacement
      const result3 = encoder.encodeInto(str2, buffer3);
      expect(result3.read).toBe(1); // Should only read first surrogate
      expect(result3.written).toBe(3); // Should write one U+FFFD
      expect(Array.from(buffer3)).toEqual([0xef, 0xbf, 0xbd]);
    });

    it("should handle boundary surrogates correctly", () => {
      const encoder = new TextEncoder();

      // Maximum high surrogate
      const test1 = String.fromCharCode(0xdbff);
      const encoded1 = encoder.encode(test1);
      const decoded1 = new TextDecoder().decode(encoded1);
      expect(decoded1).toBe("\uFFFD");

      // Maximum low surrogate
      const test2 = String.fromCharCode(0xdfff);
      const encoded2 = encoder.encode(test2);
      const decoded2 = new TextDecoder().decode(encoded2);
      expect(decoded2).toBe("\uFFFD");

      // Valid surrogate pair at boundaries
      const test3 = String.fromCharCode(0xdbff, 0xdfff); // Maximum valid surrogate pair
      const encoded3 = encoder.encode(test3);
      expect(encoded3.length).toBe(4); // Should encode to 4 bytes
      const decoded3 = new TextDecoder().decode(encoded3);
      expect(decoded3).toBe(String.fromCharCode(0xdbff, 0xdfff)); // Should preserve the valid pair

      // Just outside surrogate range (valid BMP characters)
      const test4 = String.fromCharCode(0xd7ff, 0xe000); // Last char before surrogates, first after
      const encoded4 = encoder.encode(test4);
      const decoded4 = new TextDecoder().decode(encoded4);
      expect(decoded4).toBe(String.fromCharCode(0xd7ff, 0xe000)); // Should preserve both
    });
  });

  it("should encode utf-16 rope text", () => {
    gcTrace(true);
    var textReal = `❤️ Red Heart ✨ Sparkles 🔥 Fire`;

    var a = textReal.split("");
    var text = "";
    for (let j of a) {
      text += j;
    }

    var encoder = new TextEncoder();
    expect(new TextDecoder().decode(encoder.encode(text))).toBe(textReal);
  });

  describe("substring of a string whose storage changes width", () => {
    const narrow = (a, b) => [a, b].join("");
    const wide = (a, b) => `${a}\u0100${b}`.replace(/\u0100/g, "");

    // A property lookup swaps the key's storage for that of the name, which is 8-bit if its text is Latin-1.
    it.each([
      { name: "8-bit stays 8-bit", makeBase: narrow, makeKey: wide, a: "encode-narrow-", b: "to-wide-base" },
      { name: "16-bit to 8-bit", makeBase: wide, makeKey: narrow, a: "encode-wide-", b: "to-narrow-base" },
    ])("$name", ({ makeBase, makeKey, a, b }) => {
      const table = { [makeKey(a, b)]: 1 };
      const base = makeBase(a, b);
      const part = base.slice(3, base.length - 3);
      const expected = Array.from(a + b, c => c.charCodeAt(0)).slice(3, -3);

      const encoder = new TextEncoder();
      expect(Array.from(encoder.encode(part))).toEqual(expected);
      expect(isStringOneByteRepresentation(base)).toBe(makeBase === narrow);
      expect(table[base]).toBe(1);
      expect(isStringOneByteRepresentation(base)).toBe(true);
      expect(Array.from(encoder.encode(part))).toEqual(expected);
    });
  });
});

function utf8Reference(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const next = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = (cp - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000;
        i++;
      } else {
        cp = 0xfffd;
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd;
    }

    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return Uint8Array.from(out);
}

describe("TextEncoder latin1 ASCII fast path boundaries", () => {
  const encoder = new TextEncoder();

  const flatten = s => {
    s.charCodeAt(0);
    return s;
  };

  it("should encode all-ASCII strings of every length around the SIMD/SWAR thresholds", () => {
    for (const len of [0, 1, 2, 3, 7, 8, 9, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 255, 256, 1024, 4096]) {
      const text = flatten("abcdefgh".repeat(Math.ceil(len / 8) + 1).slice(0, len));
      const encoded = encoder.encode(text);
      expect({ len, bytes: Array.from(encoded) }).toEqual({ len, bytes: Array.from(utf8Reference(text)) });
    }
  });

  it("should encode latin1 strings with a non-ASCII byte at every boundary position", () => {
    for (const len of [1, 7, 8, 9, 16, 31, 32, 63, 64, 65, 100, 128, 200]) {
      for (const pos of new Set([0, 1, 6, 7, 8, 9, 15, 16, 31, 32, 62, 63, 64, 65, len - 2, len - 1])) {
        if (pos < 0 || pos >= len) continue;
        const text = flatten("a".repeat(pos) + "©" + "b".repeat(len - pos - 1));
        const encoded = encoder.encode(text);
        const expected = utf8Reference(text);
        expect({ len, pos, bytes: Array.from(encoded) }).toEqual({ len, pos, bytes: Array.from(expected) });

        const dest = new Uint8Array(expected.length);
        const result = encoder.encodeInto(text, dest);
        expect({ len, pos, read: result.read, written: result.written, bytes: Array.from(dest) }).toEqual({
          len,
          pos,
          read: text.length,
          written: expected.length,
          bytes: Array.from(expected),
        });
      }
    }
  });

  it("should encode latin1 strings made entirely of non-ASCII characters", () => {
    for (const len of [1, 8, 16, 64, 100, 1025]) {
      const text = flatten("©ÿé".repeat(Math.ceil(len / 3)).slice(0, len));
      const encoded = encoder.encode(text);
      expect(Array.from(encoded)).toEqual(Array.from(utf8Reference(text)));
      expect(encoded.length).toBe(2 * len);
    }
  });

  it("encodeInto should not write past `written` when the destination is too small", () => {
    const text = flatten("abcdefgh©xyz");
    const dest = new Uint8Array(16).fill(0xaa);
    const result = encoder.encodeInto(text, dest.subarray(0, 9));
    expect(result.read).toBe(8);
    expect(result.written).toBe(8);
    expect(Array.from(dest.subarray(0, 8))).toEqual(Array.from(utf8Reference("abcdefgh")));
    expect(Array.from(dest.subarray(8))).toEqual(new Array(8).fill(0xaa));
  });

  it("encodeInto should fill a destination of any size with whole characters", () => {
    const characters = [..."aé€😀\ud800b€é😀\udc00a"];
    const all = encoder.encode(characters.join(""));
    for (let size = 0; size <= all.length + 4; size++) {
      const fitting = characters.findIndex((_, i) => encoder.encode(characters.slice(0, i + 1).join("")).length > size);
      const read = characters.slice(0, fitting < 0 ? Infinity : fitting).join("");
      const written = encoder.encode(read).length;
      const dest = new Uint8Array(size + 4).fill(0xaa);
      expect(encoder.encodeInto(characters.join(""), dest.subarray(0, size))).toEqual({ read: read.length, written });
      expect([...dest]).toEqual([...all.subarray(0, written), ...Array(size + 4 - written).fill(0xaa)]);
    }
  });

  it("encodeInto should stop cleanly mid-ASCII-run when the destination is smaller than the input", () => {
    const text = flatten("a".repeat(150));
    const dest = new Uint8Array(200).fill(0xaa);
    const result = encoder.encodeInto(text, dest.subarray(0, 70));
    expect(result.read).toBe(70);
    expect(result.written).toBe(70);
    expect(Array.from(dest.subarray(0, 70))).toEqual(new Array(70).fill(0x61));
    expect(Array.from(dest.subarray(70))).toEqual(new Array(130).fill(0xaa));
  });

  // Rust checks for the null destination pointer only in builds with debug assertions (debug, ASAN).
  it.each(["abc", "a😀"])("encodeInto should write nothing into a detached destination (%s)", text => {
    const dest = new Uint8Array(8);
    dest.buffer.transfer();
    expect(encoder.encodeInto(text, dest)).toEqual({ read: 0, written: 0 });
  });
});

describe("TextEncoder rope fast path", () => {
  const encoder = new TextEncoder();

  it("should encode ropes built from large ASCII segments", () => {
    let text = "";
    let expected = "";
    for (let i = 0; i < 16; i++) {
      const segment = String.fromCharCode(0x41 + i).repeat(100 + i);
      text += segment;
      expected += segment;
    }
    const encoded = encoder.encode(text);
    expect(encoded.length).toBe(expected.length);
    expect(new TextDecoder().decode(encoded)).toBe(expected);
  });

  it("should encode ropes whose segments contain non-ASCII latin1 characters", () => {
    for (const where of ["start", "middle", "end"]) {
      let text = "";
      const segments = ["x".repeat(80), "y".repeat(13), "z".repeat(200)];
      if (where === "start") segments[0] = "©" + segments[0];
      if (where === "middle") segments[1] = segments[1] + "é" + segments[1];
      if (where === "end") segments[2] = segments[2] + "ÿ";
      for (const segment of segments) {
        text += segment;
      }
      const encoded = encoder.encode(text);
      const expected = utf8Reference(segments.join(""));
      expect({ where, bytes: Array.from(encoded) }).toEqual({ where, bytes: Array.from(expected) });
    }
  });

  it("should encode a large repeated rope identically to its resolved copy", () => {
    const rope = "Hello World!".repeat(1024);
    const resolved = "Hello World!".repeat(1024);
    resolved.charCodeAt(0);
    const fromRope = encoder.encode(rope);
    const fromResolved = encoder.encode(resolved);
    expect(fromRope.length).toBe(12 * 1024);
    expect(fromRope).toEqual(fromResolved);
    expect(new TextDecoder().decode(fromRope)).toBe(resolved);
  });
});

describe("TextEncoder UTF-16 exact-size path", () => {
  const encoder = new TextEncoder();

  it("should encode long valid UTF-16 strings of varying lengths", () => {
    for (const repeat of [1, 32, 170, 171, 512, 600, 5000]) {
      const text = "n💕ó".repeat(repeat);
      const encoded = encoder.encode(text);
      expect({ repeat, bytes: encoded.length }).toEqual({ repeat, bytes: 7 * repeat });
      expect(new TextDecoder().decode(encoded)).toBe(text);
    }
  });

  it("should encode long UTF-16 strings containing unpaired surrogates", () => {
    for (const repeat of [1, 100, 1000]) {
      for (const lone of ["\ud800", "\udc00"]) {
        const text = ("ab💕" + lone + "cd").repeat(repeat);
        const encoded = encoder.encode(text);
        const expected = utf8Reference(text);
        expect(encoded.length).toBe(expected.length);
        expect(encoded).toEqual(expected);
      }
    }
  });
});

describe("no more of a long string is read than fits", () => {
  const encoder = new TextEncoder();
  const rest = Buffer.alloc(32 * 1024 * 1024, "a").toString();

  it.each([
    ["UTF-16", "\u4e2d", 2, 1_000],
    ["Latin-1", "\xe9", 3, 10_000],
  ])("%s", (_, first, units, calls) => {
    const text = first + rest;
    const buffer = Buffer.alloc(4);
    let [read, written] = [0, 0];
    for (let i = 0; i < calls; i++) {
      read += encoder.encodeInto(text, buffer).read;
      written += buffer.write(text);
    }
    expect({ read, written }).toEqual({ read: calls * units, written: calls * 4 });
  });

  it.each([
    ["abc\u{1f600}\u4e2d", 3, 3],
    ["\u{1f600}\u4e2dabcd", 2, 4],
    ["abcd\ud83d\u4e2d", 4, 4],
    ["a\ud83d\u4e2dabcd", 2, 4],
  ])("%j", (text, read, written) => {
    expect(encoder.encodeInto(text, new Uint8Array(4))).toEqual({ read, written });
    expect(Buffer.alloc(4).write(text)).toBe(written);
  });

  it("fill() cuts a surrogate pair at the end", () => {
    expect([...Buffer.alloc(4).fill("abc\u{1f600}\u4e2d")]).toEqual([0x61, 0x62, 0x63, 0xf0]);
  });
});

describe("encodeInto of Latin-1 text", () => {
  const encoder = new TextEncoder();
  const textWith = (length, places) =>
    Array.from({ length }, (_, i) =>
      places(i) ? String.fromCharCode(0xc0 + (i % 64)) : String.fromCharCode(32 + (i % 90)),
    ).join("");
  const kinds = {
    "ASCII": () => false,
    "an accent at the end": (i, length) => i === length - 1,
    "an accent behind 70 characters": i => i === 70,
    "an accent in ten characters": i => i % 10 === 9,
    "accents only": () => true,
  };

  it.each(Object.entries(kinds))("%s", (_, isAccent) => {
    for (const length of [1, 15, 16, 17, 63, 64, 65, 127, 128, 129, 134, 135, 1024, 5000]) {
      const text = textWith(length, i => isAccent(i, length));
      const expected = Buffer.from(text, "utf8");
      for (const size of [
        0,
        1,
        length - 1,
        length,
        length + 1,
        expected.length - 1,
        expected.length,
        length * 2 - 1,
        length * 2,
        length * 3,
      ]) {
        let written = Math.min(Math.max(size, 0), expected.length);
        while (written < expected.length && (expected[written] & 0xc0) === 0x80) written--;
        const read = expected.subarray(0, written).toString("utf8").length;
        const bytes = new Uint8Array(size + 2).fill(0xff);
        expect(encoder.encodeInto(text, bytes.subarray(1, size + 1))).toEqual({ read, written });
        expect(Buffer.compare(bytes.subarray(1, written + 1), expected.subarray(0, written))).toBe(0);
        expect([bytes[0], bytes[size + 1]]).toEqual([0xff, 0xff]);

        const buffer = Buffer.alloc(size);
        expect(buffer.write(text, "utf8")).toBe(written);
        expect(Buffer.compare(buffer.subarray(0, written), expected.subarray(0, written))).toBe(0);
      }
    }
  });
});

describe("UTF-8 that is encoded in several chunks", () => {
  const hex = text => Buffer.from(unescape(encodeURIComponent(text.toWellFormed())), "latin1").toString("hex");

  it.each([
    ["Latin-1", Buffer.alloc(90, "caf\xe9 \xff\x80", "latin1").toString("latin1")],
    ["surrogate pairs", "a" + "😀".repeat(30)],
    ["unpaired surrogates", "я\ud800😀\udc00中a".repeat(8)],
  ])("fills a buffer of each size with %s and changes nothing past the count", (_, text) => {
    const all = hex(text);
    const rest = [...text];
    let fits = "";
    for (let size = 0; size <= all.length / 2; size++) {
      if (hex(fits + rest[0]).length / 2 === size) fits += rest.shift();
      const written = hex(fits).length / 2;
      const bytes = hex(fits).padEnd((size + 32) * 2, "a");
      const [a, b] = [Buffer.alloc(size + 32, 0xaa), Buffer.alloc(size + 32, 0xaa)];
      expect([
        new TextEncoder().encodeInto(text, a.subarray(0, size)),
        a.toString("hex"),
        b.write(text, 0, size),
        b.toString("hex"),
        Buffer.alloc(size, text).toString("hex"),
      ]).toEqual([{ read: fits.length, written }, bytes, written, bytes, all.slice(0, size * 2)]);
    }
  });

  it.each([1, 2, 3, 4, 5])("keeps the pairs of long text that starts with %d unpaired surrogates", count => {
    const text = "\udc00".repeat(count) + "\ud800😀\udc00a".repeat(120) + "\ud800";
    expect(new TextEncoder().encode(text).toHex()).toBe(hex(text));
    expect(Buffer.from(text).toString("hex")).toBe(hex(text));
  });
});
