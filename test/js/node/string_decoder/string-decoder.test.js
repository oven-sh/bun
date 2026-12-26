import { isRope } from "bun:jsc";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isWindows, tempDir, withoutAggressiveGC } from "harness";
import vm from "node:vm";

const RealStringDecoder = require("string_decoder").StringDecoder;

it("require('string_decoder')", async () => {
  expect((await import("string_decoder")).StringDecoder).toBe(RealStringDecoder);
});

it("Bun.inspect(StringDecoder)", async () => {
  expect((await Bun.inspect(RealStringDecoder).length) > 0).toBe(true);
});

function FakeStringDecoderCall() {
  RealStringDecoder.apply(this, arguments);
}
require("util").inherits(FakeStringDecoderCall, RealStringDecoder);

class SubStringDecoder extends RealStringDecoder {}

for (const StringDecoder of [FakeStringDecoderCall, RealStringDecoder, SubStringDecoder]) {
  describe(StringDecoder.name, () => {
    it("StringDecoder-utf8", () => {
      test("utf-8", Buffer.from("$", "utf-8"), "$");
      test("utf-8", Buffer.from("¢", "utf-8"), "¢");
      test("utf-8", Buffer.from("€", "utf-8"), "€");
      test("utf-8", Buffer.from("𤭢", "utf-8"), "𤭢");
      // A mixed ascii and non-ascii string
      // Test stolen from deps/v8/test/cctest/test-strings.cc
      // U+02E4 -> CB A4
      // U+0064 -> 64
      // U+12E4 -> E1 8B A4
      // U+0030 -> 30
      // U+3045 -> E3 81 85
      test(
        "utf-8",
        Buffer.from([0xcb, 0xa4, 0x64, 0xe1, 0x8b, 0xa4, 0x30, 0xe3, 0x81, 0x85]),
        "\u02e4\u0064\u12e4\u0030\u3045",
      );
    });

    it("StringDecoder-ucs-2", () => {
      test("ucs2", Buffer.from("ababc", "ucs2"), "ababc");
    });

    it("StringDecoder-utf16le", () => {
      test("utf16le", Buffer.from("3DD84DDC", "hex"), "\ud83d\udc4d");
    });

    it("StringDecoder-utf8-additional", () => {
      let decoder = new StringDecoder("utf8");
      expect(decoder.write(Buffer.from("E18B", "hex"))).toBe("");
      expect(decoder.end()).toBe("\ufffd");

      decoder = new StringDecoder("utf8");
      expect(decoder.write(Buffer.from("\ufffd"))).toBe("\ufffd");
      expect(decoder.end()).toBe("");

      decoder = new StringDecoder("utf8");
      expect(decoder.write(Buffer.from("\ufffd\ufffd\ufffd"))).toBe("\ufffd\ufffd\ufffd");
      expect(decoder.end()).toBe("");

      decoder = new StringDecoder("utf8");
      expect(decoder.write(Buffer.from("EFBFBDE2", "hex"))).toBe("\ufffd");
      expect(decoder.end()).toBe("\ufffd");

      decoder = new StringDecoder("utf8");
      expect(decoder.write(Buffer.from("F1", "hex"))).toBe("");
      expect(decoder.write(Buffer.from("41F2", "hex"))).toBe("\ufffdA");
      expect(decoder.end()).toBe("\ufffd");

      // Additional utf8Text test
      decoder = new StringDecoder("utf8");
      expect(decoder.text(Buffer.from([0x41]), 2)).toBe("");
    });

    it("StringDecoder-utf16le-additional", () => {
      // Additional UTF-16LE surrogate pair tests
      let decoder = new StringDecoder("utf16le");
      expect(decoder.write(Buffer.from("3DD8", "hex"))).toBe("");
      expect(decoder.write(Buffer.from("4D", "hex"))).toBe("");
      expect(decoder.write(Buffer.from("DC", "hex"))).toBe("\ud83d\udc4d");
      expect(decoder.end()).toBe("");

      decoder = new StringDecoder("utf16le");
      expect(decoder.write(Buffer.from("3DD8", "hex"))).toBe("");
      expect(decoder.end()).toBe("\ud83d");

      decoder = new StringDecoder("utf16le");
      expect(decoder.write(Buffer.from("3DD8", "hex"))).toBe("");
      expect(decoder.write(Buffer.from("4D", "hex"))).toBe("");
      expect(decoder.end()).toBe("\ud83d");

      decoder = new StringDecoder("utf16le");
      expect(decoder.write(Buffer.from("3DD84D", "hex"))).toBe("\ud83d");
      expect(decoder.end()).toBe("");
    });

    // Test verifies that StringDecoder will correctly decode the given input
    // buffer with the given encoding to the expected output. It will attempt all
    // possible ways to write() the input buffer, see writeSequences(). The
    // singleSequence allows for easy debugging of a specific sequence which is
    // useful in case of test failures.
    function test(encoding, input, expected, singleSequence) {
      withoutAggressiveGC(() => {
        let sequences;
        if (!singleSequence) {
          sequences = writeSequences(input.length);
        } else {
          sequences = [singleSequence];
        }
        sequences.forEach(sequence => {
          const decoder = new StringDecoder(encoding);
          let output = "";
          sequence.forEach(write => {
            output += decoder.write(input.slice(write[0], write[1]));
          });
          output += decoder.end();
          expect(output).toBe(expected);
        });
      });
    }

    // writeSequences returns an array of arrays that describes all possible ways a
    // buffer of the given length could be split up and passed to sequential write
    // calls.
    //
    // e.G. writeSequences(3) will return: [
    //   [ [ 0, 3 ] ],
    //   [ [ 0, 2 ], [ 2, 3 ] ],
    //   [ [ 0, 1 ], [ 1, 3 ] ],
    //   [ [ 0, 1 ], [ 1, 2 ], [ 2, 3 ] ]
    // ]
    function writeSequences(length, start, sequence) {
      if (start === undefined) {
        start = 0;
        sequence = [];
      } else if (start === length) {
        return [sequence];
      }
      let sequences = [];
      for (let end = length; end > start; end--) {
        const subSequence = sequence.concat([[start, end]]);
        const subSequences = writeSequences(length, end, subSequence, sequences);
        sequences = sequences.concat(subSequences);
      }
      return sequences;
    }

    describe("StringDecoder.end", () => {
      const encodings = ["base64", "base64url", "hex", "utf8", "utf16le", "ucs2"];

      const bufs = ["☃💩", "asdf"].map(b => Buffer.from(b));

      // Also test just arbitrary bytes from 0-15.
      for (let i = 1; i <= 16; i++) {
        const bytes = "."
          .repeat(i - 1)
          .split(".")
          .map((_, j) => j + 0x78);
        bufs.push(Buffer.from(bytes));
      }

      encodings.forEach(testEncoding);

      testEnd("utf8", Buffer.of(0xe2), Buffer.of(0x61), "\uFFFDa");
      testEnd("utf8", Buffer.of(0xe2), Buffer.of(0x82), "\uFFFD\uFFFD");
      testEnd("utf8", Buffer.of(0xe2), Buffer.of(0xe2), "\uFFFD\uFFFD");
      testEnd("utf8", Buffer.of(0xe2, 0x82), Buffer.of(0x61), "\uFFFDa");
      testEnd("utf8", Buffer.of(0xe2, 0x82), Buffer.of(0xac), "\uFFFD\uFFFD");
      testEnd("utf8", Buffer.of(0xe2, 0x82), Buffer.of(0xe2), "\uFFFD\uFFFD");
      testEnd("utf8", Buffer.of(0xe2, 0x82, 0xac), Buffer.of(0x61), "€a");

      testEnd("utf16le", Buffer.of(0x3d), Buffer.of(0x61, 0x00), "a");
      testEnd("utf16le", Buffer.of(0x3d), Buffer.of(0xd8, 0x4d, 0xdc), "\u4DD8");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8), Buffer.of(), "\uD83D");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8), Buffer.of(0x61, 0x00), "\uD83Da");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8), Buffer.of(0x4d, 0xdc), "\uD83D\uDC4D");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8, 0x4d), Buffer.of(), "\uD83D");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8, 0x4d), Buffer.of(0x61, 0x00), "\uD83Da");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8, 0x4d), Buffer.of(0xdc), "\uD83D");
      testEnd("utf16le", Buffer.of(0x3d, 0xd8, 0x4d, 0xdc), Buffer.of(0x61, 0x00), "👍a");

      testEnd("base64", Buffer.of(0x61), Buffer.of(), "YQ==");
      testEnd("base64", Buffer.of(0x61), Buffer.of(0x61), "YQ==YQ==");
      testEnd("base64", Buffer.of(0x61, 0x61), Buffer.of(), "YWE=");
      testEnd("base64", Buffer.of(0x61, 0x61), Buffer.of(0x61), "YWE=YQ==");
      testEnd("base64", Buffer.of(0x61, 0x61, 0x61), Buffer.of(), "YWFh");
      testEnd("base64", Buffer.of(0x61, 0x61, 0x61), Buffer.of(0x61), "YWFhYQ==");

      testEnd("base64url", Buffer.of(0x61), Buffer.of(), "YQ");
      testEnd("base64url", Buffer.of(0x61), Buffer.of(0x61), "YQYQ");
      testEnd("base64url", Buffer.of(0x61, 0x61), Buffer.of(), "YWE");
      testEnd("base64url", Buffer.of(0x61, 0x61), Buffer.of(0x61), "YWEYQ");
      testEnd("base64url", Buffer.of(0x61, 0x61, 0x61), Buffer.of(), "YWFh");
      testEnd("base64url", Buffer.of(0x61, 0x61, 0x61), Buffer.of(0x61), "YWFhYQ");

      function testEncoding(encoding) {
        it(encoding + " testbuf", () => {
          bufs.forEach(buf => {
            testBuf(encoding, buf);
          });
        });
      }

      function testBuf(encoding, buf) {
        // Write one byte at a time.
        let s = new StringDecoder(encoding);
        let res1 = "";
        for (let i = 0; i < buf.length; i++) {
          res1 += s.write(buf.slice(i, i + 1));
        }
        res1 += s.end();

        // Write the whole buffer at once.
        let res2 = "";
        s = new StringDecoder(encoding);
        res2 += s.write(buf);
        res2 += s.end();

        // .toString() on the buffer
        const res3 = buf.toString(encoding);

        // One byte at a time should match toString
        expect(res1).toEqual(res3);
        // All bytes at once should match toString
        expect(res2).toEqual(res3);
      }

      function testEnd(encoding, incomplete, next, expected) {
        it(`${encoding} partial ${JSON.stringify(expected)}`, () => {
          let res = "";
          const s = new StringDecoder(encoding);
          res += s.write(incomplete);
          res += s.end();
          res += s.write(next);
          res += s.end();

          expect(res).toEqual(expected);
        });
      }
    });
  });
}

// Node's normalizeEncoding() maps every UTF-16LE alias (including the legacy
// ucs2/ucs-2 spellings) to the canonical name "utf16le", and
// StringDecoder#encoding exposes the normalized name.
it("normalizes the encoding name like Node", () => {
  const inputs = ["utf16le", "utf-16le", "ucs2", "ucs-2", "UTF-16LE", "UCS-2", "utf8", "utf-8", "latin1", "binary"];
  const normalized = Object.fromEntries(inputs.map(name => [name, new RealStringDecoder(name).encoding]));
  normalized.default = new RealStringDecoder().encoding;
  expect(normalized).toEqual({
    "utf16le": "utf16le",
    "utf-16le": "utf16le",
    "ucs2": "utf16le",
    "ucs-2": "utf16le",
    "UTF-16LE": "utf16le",
    "UCS-2": "utf16le",
    "utf8": "utf8",
    "utf-8": "utf8",
    "latin1": "latin1",
    "binary": "latin1",
    "default": "utf8",
  });
});

// A call resolved through a binding that a closure captures (or through a module binding) is
// compiled with the scope object itself in the this slot, and native callees see it raw.
// StringDecoder called without new used to mistake that scope object for a body-parser style
// receiver: it wrote the decoder state onto it and returned it instead of a decoder.
describe("StringDecoder called without new", () => {
  it("returns a decoder when the callee is resolved through a captured binding", () => {
    const StringDecoder = RealStringDecoder;
    function keep() {
      return StringDecoder;
    }
    const decoder = StringDecoder("latin1");
    expect(decoder).toBeInstanceOf(RealStringDecoder);
    expect(decoder.encoding).toBe("latin1");
    expect(decoder.write(Buffer.from([0xe9]))).toBe("é");
    expect(keep()).toBe(RealStringDecoder);
  });

  it("still initializes an explicit object receiver (body-parser style)", () => {
    const receiver = {};
    expect(RealStringDecoder.call(receiver, "latin1")).toBe(receiver);
    expect(receiver.encoding).toBe("latin1");
  });

  // The constructor used to call asObject() on the receiver before checking that it is one, which
  // aborts a debug build for any non-object receiver. Run it in a child so the abort shows up as a
  // failed assertion instead of taking the test runner down.
  it("returns a decoder for an undefined or primitive receiver", async () => {
    const src = `
      const { StringDecoder } = require("node:string_decoder");
      const local = StringDecoder;
      const results = [local("utf8"), StringDecoder.call(undefined, "utf8"), StringDecoder.call("x", "utf8")];
      console.log(results.every(d => d instanceof StringDecoder && d.encoding === "utf8"));
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });
});

// A native constructor receives new.target in the this slot. One function served both [[Call]] and
// [[Construct]], so `new Sub()` looked like `StringDecoder.call(Sub)`: it wrote the decoder state
// onto the class and returned the class.
describe("StringDecoder constructed with another new.target", () => {
  it("new Sub() returns an instance of Sub", () => {
    class Sub extends RealStringDecoder {}
    const decoder = new Sub("utf16le");
    expect({
      isTheClass: decoder === Sub,
      type: typeof decoder,
      hasSubPrototype: Object.getPrototypeOf(decoder) === Sub.prototype,
      instanceOfBase: decoder instanceof RealStringDecoder,
      classKeys: Reflect.ownKeys(Sub),
      encoding: decoder.encoding,
      decoded: decoder.write(Buffer.from("hi", "utf16le")),
    }).toEqual({
      isTheClass: false,
      type: "object",
      hasSubPrototype: true,
      instanceOfBase: true,
      classKeys: ["length", "name", "prototype"],
      encoding: "utf16le",
      decoded: "hi",
    });
  });

  it("a subclass can add a constructor, fields and methods", () => {
    class Sub extends RealStringDecoder {
      chunks = 0;
      constructor(encoding, label) {
        super(encoding);
        this.label = label;
      }
      write(buf) {
        this.chunks++;
        return super.write(buf);
      }
    }
    const decoder = new Sub("utf8", "euro");
    expect(decoder.write(Buffer.from([0xe2, 0x82]))).toBe("");
    expect({ lastNeed: decoder.lastNeed, lastTotal: decoder.lastTotal, lastChar: [...decoder.lastChar] }).toEqual({
      lastNeed: 1,
      lastTotal: 3,
      lastChar: [0xe2, 0x82, 0, 0],
    });
    expect(decoder.write(Buffer.from([0xac]))).toBe("€");
    expect(decoder.end()).toBe("");
    expect({ label: decoder.label, chunks: decoder.chunks }).toEqual({ label: "euro", chunks: 2 });
    expect(() => new Sub("bogus")).toThrow(expect.objectContaining({ code: "ERR_UNKNOWN_ENCODING" }));
  });

  // The shape of Babel's _callSuper helper: an ES5 constructor that forwards its own new.target.
  it("Reflect.construct takes the prototype from new.target", () => {
    function Legacy(encoding) {
      return Reflect.construct(RealStringDecoder, [encoding], new.target);
    }
    Object.setPrototypeOf(Legacy.prototype, RealStringDecoder.prototype);
    Object.setPrototypeOf(Legacy, RealStringDecoder);
    const decoder = new Legacy("hex");
    expect(decoder).toBeInstanceOf(Legacy);
    expect(decoder.write(Buffer.from([0xab]))).toBe("ab");
    expect(Object.hasOwn(Legacy, "encoding")).toBe(false);

    function Unrelated() {}
    const other = Reflect.construct(RealStringDecoder, ["latin1"], Unrelated);
    expect(other).not.toBe(Unrelated);
    expect(Object.getPrototypeOf(other)).toBe(Unrelated.prototype);
    expect(Object.hasOwn(Unrelated, "encoding")).toBe(false);
    expect(RealStringDecoder.prototype.write.call(other, Buffer.from([0xe9]))).toBe("é");
  });

  // An unfixed build writes `encoding` onto the global Object here. The delete keeps that out of other tests.
  it("Reflect.construct with Object as new.target does not return or change Object", () => {
    try {
      const decoder = Reflect.construct(RealStringDecoder, ["utf8"], Object);
      expect({
        isObject: decoder === Object,
        hasObjectPrototype: Object.getPrototypeOf(decoder) === Object.prototype,
        objectHasEncoding: Object.hasOwn(Object, "encoding"),
        decoded: RealStringDecoder.prototype.write.call(decoder, Buffer.from("hi")),
      }).toEqual({ isObject: false, hasObjectPrototype: true, objectHasEncoding: false, decoded: "hi" });
    } finally {
      delete Object.encoding;
    }
  });

  it("reads the prototype through a Proxy new.target", () => {
    class Sub extends RealStringDecoder {}
    const decoder = Reflect.construct(RealStringDecoder, ["utf8"], new Proxy(Sub, {}));
    expect(decoder).toBeInstanceOf(Sub);
    expect(decoder.write(Buffer.from("hi"))).toBe("hi");

    const { proxy, revoke } = Proxy.revocable(Sub, {});
    revoke();
    expect(() => Reflect.construct(RealStringDecoder, ["utf8"], proxy)).toThrow(TypeError);
  });

  it("a class from a node:vm context can extend StringDecoder", () => {
    const result = vm.runInNewContext(
      `class Sub extends StringDecoder {}
       const decoder = new Sub("utf8");
       [decoder instanceof Sub, decoder instanceof StringDecoder, decoder.write(bytes)];`,
      { StringDecoder: RealStringDecoder, bytes: Buffer.from("hi") },
    );
    expect([...result]).toEqual([true, true, "hi"]);
  });
});

// Node's lastTotal getter is MissingBytes + BufferedBytes; Node clears BufferedBytes when a buffered
// partial is emitted so lastTotal returns to 0. end() resets lastNeed/lastTotal but leaves lastChar.
// Decoded output was always correct; this is purely about the observable legacy state triple.
describe("lastNeed/lastTotal/lastChar state matches Node after completing a split character", () => {
  const state = d => ({ lastNeed: d.lastNeed, lastTotal: d.lastTotal, lastChar: Array.from(d.lastChar) });

  it.each([
    ["utf8", [[0xf0], [0x9f, 0x98, 0x80]], "😀", [240, 159, 152, 128]],
    ["utf8", [[0xe2, 0x82], [0xac]], "€", [226, 130, 172, 0]],
    ["utf8", [[0xcc], [0xcc, 0x8c]], "\ufffd\u030c", [204, 0, 0, 0]],
    ["utf16le", [[0x41], [0x00, 0x42, 0x00]], "AB", [65, 0, 0, 0]],
    [
      "utf16le",
      [
        [0x3d, 0xd8],
        [0x00, 0xde],
      ],
      "😀",
      [61, 216, 0, 222],
    ],
    ["base64", [[0x41], [0x42, 0x43]], "QUJD", [65, 66, 67, 0]],
    ["base64url", [[0x41], [0x42, 0x43]], "QUJD", [65, 66, 67, 0]],
  ])("%s %j", (encoding, chunks, expected, lastChar) => {
    const d = new RealStringDecoder(encoding);
    let out = "";
    for (const c of chunks) out += d.write(Buffer.from(c));
    expect(out).toBe(expected);
    expect(state(d)).toEqual({ lastNeed: 0, lastTotal: 0, lastChar });
  });

  it("utf8: completing a partial then starting a new one sets fresh state", () => {
    const d = new RealStringDecoder("utf8");
    d.write(Buffer.from([0xf0]));
    expect(d.write(Buffer.from([0x9f, 0x98, 0x80, 0xe2]))).toBe("😀");
    expect(state(d)).toEqual({ lastNeed: 2, lastTotal: 3, lastChar: [226, 159, 152, 128] });
  });

  it("end() resets lastNeed/lastTotal but leaves lastChar bytes intact", () => {
    const d = new RealStringDecoder("utf8");
    d.write(Buffer.from([0xf0]));
    expect(state(d)).toEqual({ lastNeed: 3, lastTotal: 4, lastChar: [240, 0, 0, 0] });
    expect(d.end()).toBe("\ufffd");
    expect(state(d)).toEqual({ lastNeed: 0, lastTotal: 0, lastChar: [240, 0, 0, 0] });
  });
});

it("invalid utf-8 input, pr #3562", () => {
  const decoder = new RealStringDecoder("utf-8");
  let output = "";
  output += decoder.write(Buffer.from("B9", "hex"));
  output += decoder.write(Buffer.from("A9", "hex"));
  output += decoder.end();
  expect(output).toStrictEqual("\uFFFD\uFFFD");
});

it("decoding latin1, issue #3738", () => {
  const decoder = new RealStringDecoder("latin1");
  let output = "";
  output += decoder.write(Buffer.from("DD", "hex"));
  output += decoder.write(Buffer.from("59", "hex"));
  output += decoder.write(Buffer.from("DE", "hex"));
  output += decoder.end();
  expect(output).toStrictEqual("ÝYÞ");
});

it("invalid utf-8 at end of stream can sometimes produce more than one replacement character", () => {
  let decoder = new RealStringDecoder("utf-8");
  expect(decoder.write(Buffer.from("36f59c", "hex"))).toEqual("6");
  expect(decoder.end()).toEqual("\uFFFD\uFFFD");
  decoder = new RealStringDecoder("utf-8");
  expect(decoder.write(Buffer.from("36f5", "hex"))).toEqual("6");
  expect(decoder.end(Buffer.from("9c", "hex"))).toEqual("\uFFFD\uFFFD");
});

// When the input buffer is too large to be represented as a JS string,
// write()/end() should throw ERR_STRING_TOO_LONG instead of segfaulting.
// Previously, Bun__encoding__toString would throw and return an empty JSValue,
// and JSStringDecoder::write would call .toString() on it before checking for
// an exception, dereferencing nullptr->m_type (segfault at address 0x5).
it(
  "write() with a buffer larger than String::MaxLength throws instead of crashing",
  async () => {
    const src = `
    const { StringDecoder } = require("string_decoder");
    // Larger than JSC's String::MaxLength (2^31 - 1). allocUnsafe is lazily
    // committed so this stays cheap until the ASCII scan touches pages.
    const buf = Buffer.allocUnsafe(2 ** 31);
    for (const method of ["write", "end"]) {
      const decoder = new StringDecoder("utf8");
      try {
        decoder[method](buf);
        console.log(method, "no throw");
      } catch (e) {
        console.log(method, e.code);
      }
    }
  `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    // ASAN builds unconditionally print "WARNING: ASAN interferes with JSC
    // signal handlers..." to stderr from WebKit's Options.cpp; filter it out.
    const stderrFiltered = stderr
      .split(/\r?\n/)
      .filter(s => !s.startsWith("WARNING: ASAN interferes"))
      .join("\n");
    expect(stderrFiltered).toBe("");
    expect(stdout).toBe("write ERR_STRING_TOO_LONG\nend ERR_STRING_TOO_LONG\n");
    expect(exitCode).toBe(0);
    // The 2 GiB ASCII scan takes ~15s under debug/ASAN vs ~1s in release.
  },
  isDebug || isASAN ? 60_000 : undefined,
);

// StringDecoder.prototype.text(buf, offset) takes the offset as an int32 and
// previously validated it with `offset > byteLength` where byteLength is
// unsigned. The comparison promoted the signed offset to unsigned, so for
// buffers of 2 GiB or more a negative offset slipped past the check and was
// used directly in pointer arithmetic, decoding memory located before the
// buffer. A negative offset must yield an empty string without touching the
// buffer.
it(
  "text() with a negative offset on a 2 GiB buffer returns an empty string",
  async () => {
    const src = `
      const { StringDecoder } = require("string_decoder");
      // Legitimate case: an in-range positive offset still decodes the tail.
      {
        const decoder = new StringDecoder("utf8");
        console.log(JSON.stringify(decoder.text(Buffer.from("hello world"), 6)));
      }
      // byteLength must be >= 2**31 for INT32_MIN to pass the old unsigned
      // comparison (INT32_MIN reinterpreted as uint32 is 2**31). allocUnsafe
      // is lazily committed, and a rejected offset never reads the buffer, so
      // this stays cheap.
      const buf = Buffer.allocUnsafe(2 ** 31 + 16);
      const decoder = new StringDecoder("utf8");
      const out = decoder.text(buf, -2147483648);
      console.log("length:", out.length);
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", src],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe('"world"\nlength: 0\n');
    expect(exitCode).toBe(0);
  },
  // Allocating a 2 GiB buffer under debug/ASAN is slow even when lazily committed.
  isDebug || isASAN ? 60_000 : undefined,
);

// From here on the tests pin what Bun does. Node differs in places: it takes "" as an encoding and undefined or a string
// for end(), its text() drops the bytes that are held, and its getters work after StringDecoder.call(this).
const allEncodings = ["utf8", "utf16le", "base64", "base64url", "hex", "ascii", "latin1"];
const fromHex = hex => Buffer.from(hex, "hex");
const stateOf = decoder => `${decoder.lastNeed}/${decoder.lastTotal} ${decoder.lastChar.toString("hex")}`;
const typeError = (code, message) => ({ name: "TypeError", code, message });
function thrownBy(fn) {
  try {
    return { returned: fn() };
  } catch ({ name, code, message }) {
    return { name, code, message };
  }
}

describe("the encoding argument", () => {
  it("is utf8 when undefined or null", () => {
    expect([undefined, null].map(value => new RealStringDecoder(value).encoding)).toEqual(["utf8", "utf8"]);
  });

  it.each(allEncodings)("%s is found in any case and any string representation", name => {
    const spellings = [
      name.toUpperCase(),
      [...name].reduce((rope, character) => rope + character),
      Buffer.from(`  ${name}  `).toString().slice(2, -2),
      Buffer.from(name, "utf16le").toString("utf16le"),
    ];
    expect(spellings.map(spelling => new RealStringDecoder(spelling).encoding)).toEqual([name, name, name, name]);
  });

  it("refuses anything else", () => {
    const names = ["", "buffer", "utf16-le", "utf16", " utf8", "utf8\0", "utf\r8", "base64urls", "\u0168ex", "\ud800"];
    for (const value of [...names, 0, false, 1n, {}, ["hex"], new String("hex")]) {
      const expected = typeError("ERR_UNKNOWN_ENCODING", `Unknown encoding: ${value}`);
      expect(thrownBy(() => new RealStringDecoder(value))).toEqual(expected);
      expect(thrownBy(() => RealStringDecoder.call({}, value))).toEqual(expected);
    }
    expect(thrownBy(() => new RealStringDecoder(Symbol()))).toEqual(
      typeError(undefined, "Cannot convert a symbol to a string"),
    );
  });

  it("is converted once, after new.target.prototype is read", () => {
    const log = [];
    const newTarget = new Proxy(class {}, { get: (target, key) => (log.push(key), target[key]) });
    const encoding = { toString: () => (log.push("toString"), "hex") };
    expect(() => Reflect.construct(RealStringDecoder, [encoding], newTarget)).toThrow("Unknown encoding: hex");
    expect(log).toEqual(["prototype", "toString"]);
  });
});

describe("the receiver", () => {
  const { write, end } = RealStringDecoder.prototype;

  it.each(["write", "end", "text"])("is checked before the arguments of %s()", method => {
    const decoder = new RealStringDecoder();
    // Node takes a proxy of a decoder, and an object that inherits from one.
    const proxies = [new Proxy(decoder, {}), new Proxy(new FakeStringDecoderCall(), {})];
    for (const receiver of [undefined, null, 1, "a", {}, Object.create(decoder), ...proxies]) {
      expect(thrownBy(() => decoder[method].call(receiver))).toEqual(
        typeError("ERR_INVALID_THIS", 'Value of "this" must be of type StringDecoder'),
      );
    }
  });

  it("of a call without new only gets a non-enumerable encoding", () => {
    expect(Object.getOwnPropertyDescriptors(RealStringDecoder.call({ encoding: 1 }, "ucs2"))).toEqual({
      encoding: { value: "utf16le", writable: true, enumerable: false, configurable: true },
    });
  });

  it("of a call without new has no lastChar, lastNeed or lastTotal", () => {
    for (const name of ["lastChar", "lastNeed", "lastTotal"]) {
      expect(() => new FakeStringDecoderCall()[name]).toThrow(
        `The StringDecoder.${name} getter can only be used on instances of StringDecoder`,
      );
    }
  });

  it("keeps its decoder alive, and shares it with what inherits from it", () => {
    const parent = Object.freeze(RealStringDecoder.call({}));
    expect(write.call(parent, fromHex("e282"))).toBe("");
    Bun.gc(true);
    expect(write.call(Object.create(parent), fromHex("ac"))).toBe("€");
  });

  it("starts over when it is initialized again, unless it is a real decoder", () => {
    const results = [new FakeStringDecoderCall(), new RealStringDecoder()].map(decoder => {
      decoder.write(fromHex("e282"));
      RealStringDecoder.call(decoder, "hex");
      return `${decoder.encoding} ${decoder.end(fromHex("ac"))}`;
    });
    // In Node a real decoder starts over too.
    expect(results).toEqual(["hex ac", "hex €"]);
  });

  it("gets no decoder if it refuses the encoding", () => {
    const frozen = Object.freeze({});
    expect(() => RealStringDecoder.call(frozen)).toThrow("object that is not extensible");
    expect(thrownBy(() => end.call(frozen)).code).toBe("ERR_INVALID_THIS");
  });

  it("can be globalThis, but not in a call by name", () => {
    const context = vm.createContext({ StringDecoder: RealStringDecoder, write, bytes: fromHex("ab") });
    expect(vm.runInContext(`StringDecoder.call(globalThis, "hex"); globalThis.write(bytes)`, context)).toBe("ab");
    expect(thrownBy(() => vm.runInContext("write(bytes)", context)).code).toBe("ERR_INVALID_THIS");
  });

  it("is left alone if it is the constructor", () => {
    expect(RealStringDecoder.call(RealStringDecoder, "hex")).toBeInstanceOf(RealStringDecoder);
    expect(Reflect.ownKeys(RealStringDecoder)).toEqual(["length", "name", "prototype"]);
  });
});

describe("the buffer argument", () => {
  const notAView = typeError(undefined, "Expected Uint8Array");
  function halfwayThroughEuro() {
    const decoder = new RealStringDecoder();
    decoder.write(fromHex("e2"));
    return decoder;
  }

  it("is required by write() and text()", () => {
    const decoder = new RealStringDecoder();
    for (const call of [() => decoder.write(), () => decoder.text(), () => decoder.text(fromHex("41"))]) {
      expect(thrownBy(call)).toEqual(typeError("ERR_MISSING_ARGS", "Not enough arguments"));
    }
  });

  it("can be a string only for write(), which returns it", () => {
    const decoder = halfwayThroughEuro();
    expect(decoder.write("a\ud800")).toBe("a\ud800");
    expect([thrownBy(() => decoder.end("a")), thrownBy(() => decoder.text("a", 0))]).toEqual([notAView, notAView]);
    expect(stateOf(decoder)).toBe("2/3 e2000000");
  });

  const detached = new Uint8Array(4);
  detached.buffer.transfer();
  it.each([
    ["undefined", undefined],
    ["null", null],
    ["type number (1)", 1],
    ["an instance of String", new String("a")],
    ["an instance of ArrayBuffer", new ArrayBuffer(1)],
    ["an instance of Uint8Array", detached],
  ])("is refused without a change of state: %s", (received, value) => {
    const decoder = halfwayThroughEuro();
    expect(["write", "end", "text"].map(method => thrownBy(() => decoder[method](value, Symbol())))).toEqual([
      typeError(
        "ERR_INVALID_ARG_TYPE",
        `The "buf" argument must be an instance of Buffer, TypedArray, or DataView. Received ${received}`,
      ),
      notAView,
      notAView,
    ]);
    expect(stateOf(decoder)).toBe("2/3 e2000000");
  });

  it.each([ArrayBuffer, SharedArrayBuffer])("can be any view of %p", Backing => {
    const buffer = new Backing(24);
    Buffer.from(buffer).write("--------ab€def--------");
    const decoder = new RealStringDecoder();
    for (const View of [Int8Array, Uint16Array, Float16Array, Int32Array, Float64Array, BigUint64Array, DataView]) {
      const view = new View(buffer, 8, 8 / (View.BYTES_PER_ELEMENT ?? 1));
      expect([decoder.write(view), decoder.text(view, 1), decoder.end(view)]).toEqual(["ab€def", "b€def", "ab€def"]);
    }
  });

  it("is empty when it is out of bounds", () => {
    const buffer = new ArrayBuffer(8, { maxByteLength: 8 });
    const view = new Uint8Array(buffer, 4, 4);
    buffer.resize(6);
    const decoder = halfwayThroughEuro();
    expect([decoder.write(view), decoder.text(view, 0), decoder.end(view)]).toEqual(["", "", "\ufffd"]);
  });

  it("text() converts its offset with ToInt32", () => {
    const offsets = [undefined, NaN, Infinity, -0.5, 1.9, "2", 2 ** 32 + 1, 3, 4, -1, 2 ** 31];
    const results = offsets.map(offset => new RealStringDecoder().text(Buffer.from("abc"), offset));
    expect(results).toEqual(["abc", "abc", "abc", "abc", "bc", "c", "bc", "", "", "", ""]);
    expect(thrownBy(() => new RealStringDecoder().text(Buffer.from("abc"), 1n))).toEqual(
      typeError(undefined, "Conversion from 'BigInt' to 'number' is not allowed."),
    );
  });

  it.each([
    ["does nothing", () => {}, "€A"],
    ["detaches the buffer", buffer => buffer.transfer(), ""],
    ["shrinks the buffer", buffer => buffer.resize(3), "€"],
    ["grows the buffer", buffer => buffer.resize(5), "€A\0"],
    ["ends the decoder", (_, decoder) => decoder.end(), "\ufffd\ufffdA"],
  ])("text() reads the buffer and the state after an offset that %s", (_, effect, expected) => {
    const view = new Uint8Array(new ArrayBuffer(4, { maxByteLength: 8 }));
    view.set(fromHex("0082ac41"));
    const decoder = halfwayThroughEuro();
    expect(decoder.text(view, { valueOf: () => (effect(view.buffer, decoder), 1) })).toBe(expected);
  });
});

it("neither a decoder nor the prototype can be cloned", () => {
  expect(thrownBy(() => structuredClone(new RealStringDecoder())).name).toBe("DataCloneError");
  // Node throws a DataCloneError. A generated prototype is a plain object, so its first getter is read.
  expect(thrownBy(() => structuredClone(RealStringDecoder.prototype))).toEqual(
    typeError(undefined, "The StringDecoder.lastChar getter can only be used on instances of StringDecoder"),
  );
});

it("a revoked Proxy as new.target is refused", () => {
  const { proxy, revoke } = Proxy.revocable(class {}, {});
  revoke();
  expect(() => Reflect.construct(RealStringDecoder, [], proxy)).toThrow("Proxy has already been revoked");
});

it("lastChar is a copy", () => {
  const decoder = new RealStringDecoder();
  decoder.write(fromHex("e282"));
  expect(decoder.lastChar.fill(0).buffer.byteLength).toBe(4);
  expect(decoder.write(fromHex("ac"))).toBe("€");
});

it.each([
  // A lead byte is held back for its bit pattern, even if nothing can make it valid.
  ["utf8", "c0 80", ["", "\ufffd\ufffd"], "0/0 c0800000", ""],
  ["utf8", "f7 80 80", ["", "", ""], "1/4 f7808000", "\ufffd\ufffd\ufffd"],
  ["utf8", "eda0", [""], "1/3 eda00000", "\ufffd\ufffd"],
  ["utf8", "f8", ["\ufffd"], "0/0 00000000", ""],
  ["utf8", "c3a980", ["é\ufffd"], "0/0 00000000", ""],
  ["utf8", "f0 9fe2", ["", "\ufffd"], "2/3 e29f0000", "\ufffd"],
  ["utf8", "efbb bf", ["", "\ufeff"], "0/0 efbbbf00", ""],
  // A lead surrogate is only held back if it is the last two bytes of one chunk.
  ["utf16le", "3d d8", ["", "\ud83d"], "0/0 3dd80000", ""],
  ["utf16le", "3dd8 3dd8", ["", "\ud83d\ud83d"], "0/0 3dd83dd8", ""],
  ["utf16le", "41 003dd8 00", ["", "A", ""], "1/4 3dd80000", "\ud83d"],
  ["utf16le", "00dc", ["\udc00"], "0/0 00000000", ""],
  ["base64", "fb ff fe01", ["", "", "+//+"], "2/3 01fffe00", "AQ=="],
  ["base64url", "fb ff fe01", ["", "", "-__-"], "2/3 01fffe00", "AQ"],
  ["ascii", "c1 41e2", ["A", "Ab"], "0/0 00000000", ""],
])("%s: what each of the chunks %s returns", (encoding, chunks, results, state, flushed) => {
  const decoder = new RealStringDecoder(encoding);
  const written = chunks.split(" ").map(chunk => decoder.write(fromHex(chunk)));
  expect([written, stateOf(decoder), decoder.end()]).toEqual([results, state, flushed]);
});

describe("agrees with a model built on Buffer#toString", () => {
  class Model {
    lastChar = Buffer.alloc(4);
    lastNeed = 0;
    lastTotal = 0;
    constructor(encoding) {
      this.encoding = encoding;
    }
    // [bytes to hold back, bytes that they are the start of]
    incomplete(bytes) {
      const { length } = bytes;
      if (this.encoding.startsWith("base64") && length % 3) return [length % 3, 3];
      if (this.encoding === "utf16le" && length % 2) return [1, 2];
      if (this.encoding === "utf16le" && bytes.at(-1) >> 2 === 0xd8 >> 2) return [2, 4];
      for (let held = 1; this.encoding === "utf8" && held <= Math.min(3, length); held++) {
        const ones = Math.clz32(~(bytes.at(-held) << 24));
        if (ones > held && ones <= 4) return [held, ones];
        if (ones !== 1) break;
      }
      return [0, 0];
    }
    flush() {
      const text = this.lastChar.toString(this.encoding, 0, this.lastTotal - this.lastNeed);
      this.lastNeed = this.lastTotal = 0;
      return text;
    }
    write(bytes) {
      for (; this.lastNeed; bytes = bytes.subarray(1)) {
        if (bytes.length === 0) return "";
        if (this.encoding === "utf8" && bytes[0] >> 6 !== 2) break;
        this.lastChar[this.lastTotal - this.lastNeed--] = bytes[0];
      }
      const head = this.flush();
      const [held, total] = this.incomplete(bytes);
      this.lastChar.set(bytes.subarray(bytes.length - held));
      this.lastNeed = total - held;
      this.lastTotal = total;
      return head + bytes.toString(this.encoding, 0, bytes.length - held);
    }
    end(bytes) {
      return this.write(bytes) + this.flush();
    }
  }

  function expectSame(encoding, calls) {
    const [actual, expected] = [new RealStringDecoder(encoding), new Model(encoding)].map(decoder =>
      calls.map(([method, bytes]) => `${decoder[method](bytes)} ${stateOf(decoder)}`),
    );
    expect(actual).toEqual(expected);
  }

  it.each(allEncodings)("%s: random chunks", encoding => {
    const edges = fromHex("00417f808f909fa0bfc0c1c2c3c4d7d8dbdcdfe0e1edeff0f1f4f5f7f8ff");
    let seed = 1;
    const below = limit => ((seed = Math.imul(seed, 1103515245) + 12345) >>> 8) % limit;
    const pool = Buffer.alloc(2048).map(() => edges[below(edges.length)]);
    const calls = Array.from({ length: isDebug ? 500 : 10_000 }, () => {
      const start = below(pool.length);
      return [below(8) ? "write" : "end", pool.subarray(start, start + below(below(4) ? 5 : 200))];
    });
    expectSame(encoding, calls);
  });

  describe.each(["a", "é", "あ", "😀"])("utf8: a run of %s", fill => {
    it.each([4, 16, 32, 64, 256, 1024, 4096, 16_384, 40_000])("of about %d bytes, with something else in it", size => {
      const calls = [];
      for (const length of [size, size + 1]) {
        for (const other of ["", "c3bf", "c480", "f09f9880", "80", "c3", "eda080"]) {
          for (const at of [0, length >> 1, length - other.length / 2]) {
            const bytes = Buffer.alloc(length, fill);
            bytes.write(other, at, "hex");
            calls.push(["end", bytes], ["write", bytes.subarray(0, 1)], ["write", bytes.subarray(1)]);
          }
        }
      }
      expectSame("utf8", calls);
    });

    // Above 16 KiB the units go into a buffer that can grow.
    it.each([96, 18_000])("of %d bytes, with something ill-formed at its end", size => {
      const text = Buffer.concat([fromHex("a9"), Buffer.from("abĀ"), Buffer.alloc(size, fill)]);
      const calls = ["", "c3", "e381", "f09f98", "f08080", "80", "ff61", "80e381"].flatMap(last => [
        ["write", fromHex("c3")],
        ["end", Buffer.concat([text, fromHex(last)])],
      ]);
      expectSame("utf8", calls);
    });
  });

  it.each([1, 100, 5000])("utf8: only continuation bytes behind %d of ASCII", length => {
    expectSame("utf8", [
      ["write", Buffer.concat([Buffer.alloc(length, "a"), fromHex("80")])],
      ["write", Buffer.alloc(length, 0x80)],
    ]);
  });

  // With room for at most 2048 units the converter takes 2 KiB at a time, so the string is full before the last byte.
  it.each(["é", "Ā", "😀"])("utf8: a continuation byte behind whole pieces of %s", fill => {
    const calls = [2048, 4096].map(size => ["write", Buffer.concat([Buffer.alloc(size, fill), fromHex("80")])]);
    expectSame("utf8", calls);
  });

  it.each([
    ...["utf8", "utf16le", "base64"].map(encoding => [encoding, "write"]),
    ...allEncodings.map(encoding => [encoding, "end"]),
  ])("%s: %s() of a chunk of more than 16 MiB", (encoding, method) => {
    const bytes = Buffer.alloc(2 ** 24 + 3, "a");
    bytes.write("a9", "hex");
    bytes.write("3dd8", bytes.length - 2, "hex");
    const [actual, expected] = [new RealStringDecoder(encoding), new Model(encoding)].map(decoder => {
      decoder.write(fromHex("c3"));
      const text = decoder[method](bytes);
      return { text, summary: [text.length, text.slice(0, 4), text.slice(-4), stateOf(decoder)] };
    });
    expect(actual.summary).toEqual(expected.summary);
    expect(actual.text === expected.text).toBe(true);
  });
});

it("a split character makes a rope only in a chunk of more than 16 MiB", () => {
  const ropes = [8, 1024, 2 ** 24, 2 ** 24 + 1].map(size => {
    const decoder = new RealStringDecoder();
    decoder.write(fromHex("c3"));
    return isRope(decoder.write(Buffer.alloc(size, "a").fill(0xa9, 0, 1)));
  });
  expect(ropes).toEqual([false, false, false, true]);
});

it.each([1, 20, 100, 5000, 10_000])("Latin-1 text stays 8-bit behind a split character: %d more", count => {
  for (const fill of ["aa", "é"]) {
    const rest = Buffer.alloc(2 * count, fill);
    const decoder = new RealStringDecoder();
    decoder.write(fromHex("c3"));
    const text = decoder.write(Buffer.concat([fromHex("a9"), rest]));
    expect(text).toBeLatin1String();
    expect(text).toBe("é" + rest);
  }
});

it("a chunk that is too long for a string is consumed all the same", async () => {
  const src = `
    const { StringDecoder } = require("node:string_decoder");
    const bytes = Buffer.alloc(2 ** 22 + 1, "é");
    for (const encoding of ["utf8", "base64"]) {
      for (const method of ["write", "end"]) {
        const decoder = new StringDecoder(encoding);
        try {
          decoder[method](bytes);
        } catch (e) {
          console.log(encoding, method, e.code, decoder.lastNeed, decoder.lastTotal, decoder.lastChar.toString("hex"));
        }
      }
    }
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", src],
    env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(2 ** 20) },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split("\n"), stderr, exitCode }).toEqual({
    stdout: [
      "utf8 write ERR_STRING_TOO_LONG 1 2 c3000000",
      "utf8 end ERR_STRING_TOO_LONG 0 0 c3000000",
      "base64 write ERR_STRING_TOO_LONG 1 3 a9c30000",
      "base64 end ERR_STRING_TOO_LONG 0 0 a9c30000",
    ],
    stderr: "",
    exitCode: 0,
  });
});

// Windows has no Bun.mmap.
describe.skipIf(isWindows)("a byte of a mapped file can change during write()", () => {
  it.concurrent.each([
    // A byte that changes after the scan for ASCII is copied as it is.
    ["utf8", "the last", 127, /^[a\ufffd]?a{127}[a\ufffd\xe3\xff]?$/],
    ["ascii", "the last", 127, /^a{127}[ac\x7f]$/],
    ["ascii", "the one before a 0xff", 126, /^a{126}[ac\x7f]\x7f$/],
  ])("%s: %s", async (encoding, _, at, expected) => {
    const fixture = `
      import { StringDecoder } from "node:string_decoder";
      const bytes = Bun.mmap("bytes");
      if (!Bun.isMainThread) {
        postMessage("ready");
        for (let i = 0; ; i++) Atomics.store(bytes, ${at}, i & 1 ? 0xe3 : i & 2 ? 0xff : 0x61);
      }
      await new Promise((onmessage, onerror) => Object.assign(new Worker(import.meta.url), { onmessage, onerror }));
      const decoder = new StringDecoder("${encoding}");
      // The threads may seldom run at the same time, hence the deadline.
      const deadline = performance.now() + 1000;
      for (let changes = 0, seen = bytes[${at}]; changes === 0 || (changes < 5000 && performance.now() < deadline); ) {
        const text = decoder.write(bytes);
        if (!${expected}.test(text)) throw new Error("got " + JSON.stringify(text));
        const now = Atomics.load(bytes, ${at});
        if (now !== seen) changes++;
        seen = now;
        if (changes === 0 && performance.now() > deadline + 2000) throw new Error("the byte never changed");
        const { lastNeed, lastTotal } = decoder;
        if (lastNeed > lastTotal || lastTotal > 4) throw new Error("needs " + lastNeed + " of " + lastTotal);
      }
      console.log("done");
      process.exit(0);
    `;
    const bytes = Buffer.alloc(128, "a").fill(0xff, at + 1);
    using dir = tempDir("string-decoder-changing", { "fixture.mjs": fixture, bytes });
    await using proc = Bun.spawn({ cmd: [bunExe(), "fixture.mjs"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "done\n", stderr: "", exitCode: 0 });
  });
});

it.concurrent("short decoded strings count towards the next collection", async () => {
  const fixture = `
    const { StringDecoder } = require("node:string_decoder");
    // The share of the strings' bytes that the heap was told about, to the nearest quarter.
    function share(length, size, decode) {
      const bytes = Buffer.alloc(length, "a");
      const count = Math.ceil((1024 * 1024) / size);
      decode(bytes);
      const before = process.memoryUsage().external;
      for (let i = 0; i < count; i++) globalThis.text = decode(bytes);
      return Math.round((4 * (process.memoryUsage().external - before)) / (count * size)) / 4;
    }
    const decoder = new StringDecoder("base64");
    const textDecoder = new TextDecoder();
    const letters = Buffer.alloc(180, "a").toString();
    console.log(JSON.stringify({
      bySize: [64, 65, 256, 257].map(size => share(size, size, bytes => bytes.toString())),
      latin1: share(250, 250, bytes => bytes.toString("latin1")),
      ascii: share(250, 250, bytes => bytes.toString("ascii")),
      utf16le: share(250, 250, bytes => bytes.toString("utf16le")),
      base64: share(63, 84, bytes => bytes.toString("base64")),
      hex: share(64, 128, bytes => bytes.toString("hex")),
      StringDecoder: share(180, 240, bytes => decoder.write(bytes)),
      TextDecoder: share(250, 250, bytes => textDecoder.decode(bytes)),
      btoa: share(0, 240, () => btoa(letters)),
      atob: share(0, 135, () => atob(letters)),
    }));
  `;
  // A collection resets the count.
  const env = { ...bunEnv, BUN_JSC_useGC: "0" };
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout && JSON.parse(stdout), stderr, exitCode }).toEqual({
    stdout: {
      bySize: [0, 0.25, 0.25, 1],
      latin1: 0.25,
      ascii: 0.25,
      utf16le: 0.25,
      base64: 0.25,
      hex: 0.25,
      StringDecoder: 0.25,
      TextDecoder: 0.25,
      btoa: 0.25,
      atob: 0.25,
    },
    stderr: "",
    exitCode: 0,
  });
});
