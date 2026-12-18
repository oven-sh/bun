import { TOML } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { join } from "node:path";

// Hand-written coverage beyond the official conformance suite
// (toml-test-suite.test.ts): the JS-facing API surface, JS value mapping,
// Bun-specific input types, and robustness on adversarial inputs.

function syntaxError(input: string | Uint8Array): SyntaxError {
  let err: unknown;
  try {
    TOML.parse(input);
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(SyntaxError);
  return err as SyntaxError;
}

describe("input types", () => {
  const doc = 'a = 1\n[t]\nb = "x"\n';
  const expected = { a: 1, t: { b: "x" } };

  test("string", () => {
    expect(TOML.parse(doc)).toEqual(expected);
  });

  test("Buffer", () => {
    expect(TOML.parse(Buffer.from(doc))).toEqual(expected);
  });

  test("Uint8Array subarray respects byteOffset and length", () => {
    const padded = Buffer.from("<<<" + doc + ">>>");
    expect(TOML.parse(padded.subarray(3, 3 + doc.length))).toEqual(expected);
  });

  test("DataView", () => {
    const bytes = new TextEncoder().encode(doc);
    expect(TOML.parse(new DataView(bytes.buffer))).toEqual(expected);
  });

  test("ArrayBuffer", () => {
    expect(TOML.parse(new TextEncoder().encode(doc).buffer)).toEqual(expected);
  });

  test("SharedArrayBuffer", () => {
    const bytes = new TextEncoder().encode(doc);
    const sab = new SharedArrayBuffer(bytes.length);
    new Uint8Array(sab).set(bytes);
    expect(TOML.parse(sab)).toEqual(expected);
  });

  test("a Blob whose bytes are not in memory is refused, and does not parse as nothing", () => {
    const s3 = new Bun.S3Client({ accessKeyId: "id", secretAccessKey: "secret", bucket: "bucket" });
    for (const file of [Bun.file(import.meta.path), s3.file("key")]) {
      expect(() => TOML.parse(file)).toThrow("File blob cannot be used here");
    }
  });

  test("Blob parses synchronously", () => {
    expect(TOML.parse(new Blob([doc]))).toEqual(expected);
  });

  test("an asset of Bun.build() parses as its bytes, and one written to outdir is refused", async () => {
    using dir = tempDir("toml-build-output", {
      "entry.js": `import doc from "./doc.toml" with { type: "file" };\nconsole.log(doc);`,
      "doc.toml": doc,
    });
    const entrypoints = [join(String(dir), "entry.js")];
    const assetOf = (build: Bun.BuildOutput) => build.outputs.find(output => output.kind === "asset")!;
    expect(TOML.parse(assetOf(await Bun.build({ entrypoints })))).toEqual(expected);
    const written = assetOf(await Bun.build({ entrypoints, outdir: join(String(dir), "out") }));
    expect(() => TOML.parse(written)).toThrow("File blob cannot be used here");
  });

  test("DataView over a SharedArrayBuffer", () => {
    const bytes = new TextEncoder().encode(doc);
    const sab = new SharedArrayBuffer(bytes.length);
    new Uint8Array(sab).set(bytes);
    expect(TOML.parse(new DataView(sab))).toEqual(expected);
  });

  test("parses a SharedArrayBuffer that another thread is writing", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        /* js */ `
          const { Worker } = require("node:worker_threads");
          const bytes = new Uint8Array(new SharedArrayBuffer(1 << 14)).fill("\\n".charCodeAt(0));
          const writer = new Worker(
            \`const { workerData: bytes, parentPort } = require("node:worker_threads");
             parentPort.postMessage("ready");
             // Each pass over the buffer flips every byte, so that a byte the parser reads twice differs.
             for (let i = 0; ; i++) bytes[i % bytes.length] = (Math.floor(i / bytes.length) % 2 ? "#" : "\\\\n").charCodeAt(0);\`,
            { eval: true, workerData: bytes },
          );
          writer.once("message", () => {
            for (let i = 0; i < 4000; i++) {
              try {
                Bun.TOML.parse(bytes);
              } catch {}
            }
            console.log("done");
            process.exit(0);
          });
        `,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout).toBe("done\n");
    expect(exitCode).toBe(0);
  });

  test("non-string values are coerced via toString", () => {
    expect(TOML.parse({ toString: () => "a = 1" } as any)).toEqual({ a: 1 });
    // A number coerces to a string that is not valid TOML.
    expect(() => TOML.parse(123 as any)).toThrow(SyntaxError);
  });

  test("null and undefined throw", () => {
    expect(() => TOML.parse(null as any)).toThrow();
    expect(() => TOML.parse(undefined as any)).toThrow();
    expect(() => (TOML.parse as any)()).toThrow();
  });

  test("invalid UTF-8 bytes throw SyntaxError", () => {
    expect(syntaxError(new Uint8Array([0x61, 0x20, 0x3d, 0x20, 0xff])).message).toBe(
      "TOML Parse error: Invalid UTF-8 byte sequence",
    );
  });

  test("lone surrogates: replaced in string input (USVString), rejected in byte input", () => {
    // A JS string is converted to UTF-8 before parsing, so unpaired
    // surrogates become U+FFFD (the same semantics as TextEncoder and the
    // YAML/JSON5 siblings). The same content as bytes is ill-formed UTF-8
    // and must be rejected.
    expect(TOML.parse('a = "\uD800"')).toEqual({ a: "�" });
    const encodedSurrogate = new Uint8Array([0x61, 0x20, 0x3d, 0x20, 0x22, 0xed, 0xa0, 0x80, 0x22]);
    expect(syntaxError(encodedSurrogate).message).toBe("TOML Parse error: Invalid UTF-8 byte sequence");
  });

  test("UTF-8 BOM is skipped in both string and byte input", () => {
    expect(TOML.parse("\uFEFFa = 1")).toEqual({ a: 1 });
    expect(TOML.parse(new Uint8Array([0xef, 0xbb, 0xbf, 0x61, 0x20, 0x3d, 0x20, 0x31]))).toEqual({ a: 1 });
  });
});

describe("JS value mapping", () => {
  test("returns a plain object with Object.prototype", () => {
    const o = TOML.parse("a = 1");
    expect(Object.getPrototypeOf(o)).toBe(Object.prototype);
  });

  test("__proto__ key becomes an own property, not the prototype", () => {
    const o = TOML.parse('"__proto__" = 1') as any;
    expect(Object.getOwnPropertyNames(o)).toEqual(["__proto__"]);
    expect(Object.getOwnPropertyDescriptor(o, "__proto__")!.value).toBe(1);
    expect(Object.getPrototypeOf(o)).toBe(Object.prototype);
    // A table under "__proto__" must not pollute Object.prototype.
    const p = TOML.parse('"__proto__" = { polluted = true }') as any;
    expect(Object.getOwnPropertyDescriptor(p, "__proto__")!.value).toEqual({ polluted: true });
    expect(({} as any).polluted).toBeUndefined();
  });

  test("__proto__ table becomes an own property", () => {
    const o = TOML.parse('["__proto__"]\nx = 1') as any;
    expect(Object.getOwnPropertyDescriptor(o, "__proto__")!.value).toEqual({ x: 1 });
    expect(Object.getPrototypeOf(o)).toBe(Object.prototype);
  });

  test("constructor and prototype keys are plain data properties", () => {
    const o = TOML.parse("constructor = 1\nprototype = 2") as any;
    expect(o.constructor).toBe(1);
    expect(o.prototype).toBe(2);
  });

  test("digit-only bare keys are strings regardless of magnitude", () => {
    // Keys are always strings; the integer range rules never apply to them.
    // Tables keyed by snowflake IDs are the realistic shape of this.
    expect(TOML.parse("9007199254740993 = 1")).toEqual({ "9007199254740993": 1 });
    expect(TOML.parse("[175928847299117063]\nk = 1")).toEqual({ "175928847299117063": { k: 1 } });
    expect(TOML.parse("t = { 99999999999999999999 = 1 }")).toEqual({ t: { "99999999999999999999": 1 } });
  });

  test("property order: array-index keys first (JS semantics), then insertion order", () => {
    const o = TOML.parse('b = 1\na = 2\n"2" = 3\n"1" = 4') as any;
    expect(Object.keys(o)).toEqual(["1", "2", "b", "a"]);
  });

  test("unicode keys are preserved without normalization", () => {
    // NFC "é" (U+00E9) and NFD "é" (U+0065 U+0301) are distinct keys.
    const composed = "é";
    const decomposed = "é";
    const o = TOML.parse(`"${composed}" = 1\n"${decomposed}" = 2`) as any;
    expect(o[composed]).toBe(1);
    expect(o[decomposed]).toBe(2);
    expect(Object.keys(o)).toHaveLength(2);
  });

  test("non-ASCII and astral-plane content round-trips", () => {
    const o = TOML.parse('emoji = "🐰🐶"\n"日本語" = "テスト"\nmixed = "aé中🦊"') as any;
    expect(o.emoji).toBe("🐰🐶");
    expect(o["日本語"]).toBe("テスト");
    expect(o.mixed).toBe("aé中🦊");
  });
});

describe("numbers", () => {
  test("safe integer boundaries", () => {
    expect(TOML.parse(`max = 9007199254740991\nmin = -9007199254740991`)).toEqual({
      max: Number.MAX_SAFE_INTEGER,
      min: Number.MIN_SAFE_INTEGER,
    });
    expect(syntaxError("a = 9007199254740992").message).toBe(
      "TOML Parse error: Integer cannot be losslessly represented as a JavaScript number; it must be within +/-(2^53 - 1)",
    );
    expect(() => TOML.parse("a = -9007199254740992")).toThrow(SyntaxError);
    // Out of even the 64-bit range.
    expect(syntaxError("a = 99999999999999999999").message).toBe(
      "TOML Parse error: Integer is outside the 64-bit signed range",
    );
  });

  test("the 64-bit boundary picks the right diagnostic", () => {
    // i64::MIN is inside the 64-bit signed range, so it gets the lossless
    // message; one further is genuinely outside the 64-bit range.
    expect(syntaxError("a = -9223372036854775808").message).toBe(
      "TOML Parse error: Integer cannot be losslessly represented as a JavaScript number; it must be within +/-(2^53 - 1)",
    );
    expect(syntaxError("a = 9223372036854775807").message).toBe(
      "TOML Parse error: Integer cannot be losslessly represented as a JavaScript number; it must be within +/-(2^53 - 1)",
    );
    expect(syntaxError("a = -9223372036854775809").message).toBe(
      "TOML Parse error: Integer is outside the 64-bit signed range",
    );
    expect(syntaxError("a = 9223372036854775808").message).toBe(
      "TOML Parse error: Integer is outside the 64-bit signed range",
    );
  });

  test("radix integers at the safe-range boundary", () => {
    expect(TOML.parse("a = 0x1FFFFFFFFFFFFF")).toEqual({ a: Number.MAX_SAFE_INTEGER });
    expect(() => TOML.parse("a = 0x20000000000000")).toThrow(SyntaxError);
  });

  test("float -0.0 is negative zero; integer -0 is positive zero", () => {
    expect(Object.is((TOML.parse("a = -0.0") as any).a, -0)).toBe(true);
    expect(Object.is((TOML.parse("a = -0") as any).a, 0)).toBe(true);
  });

  test("inf and nan", () => {
    const o = TOML.parse("a = inf\nb = -inf\nc = +inf\nd = nan\ne = -nan\nf = +nan") as any;
    expect(o.a).toBe(Infinity);
    expect(o.b).toBe(-Infinity);
    expect(o.c).toBe(Infinity);
    expect(Number.isNaN(o.d)).toBe(true);
    expect(Number.isNaN(o.e)).toBe(true);
    expect(Number.isNaN(o.f)).toBe(true);
  });

  test("underscores and exponents", () => {
    expect(TOML.parse("a = 1_000_000\nb = 1_2.3_4e1_0\nc = 5e2\nd = 2E-3")).toEqual({
      a: 1000000,
      b: 12.34e10,
      c: 500,
      d: 0.002,
    });
  });

  test("float precision is exact f64", () => {
    const o = TOML.parse("a = 0.1\nb = 3.141592653589793\nc = 5e-324\nd = 1.7976931348623157e308") as any;
    expect(o.a).toBe(0.1);
    expect(o.b).toBe(Math.PI);
    expect(o.c).toBe(Number.MIN_VALUE);
    expect(o.d).toBe(Number.MAX_VALUE);
  });
});

describe("date/times return Temporal objects", () => {
  test("all four kinds map to their Temporal type", () => {
    const o = TOML.parse(
      ["odt = 1979-05-27T07:32:00Z", "ldt = 1979-05-27T07:32:00", "ld = 1979-05-27", "lt = 07:32:00"].join("\n"),
    ) as any;
    expect(o.odt).toBeInstanceOf(Temporal.Instant);
    expect(o.ldt).toBeInstanceOf(Temporal.PlainDateTime);
    expect(o.ld).toBeInstanceOf(Temporal.PlainDate);
    expect(o.lt).toBeInstanceOf(Temporal.PlainTime);
    expect(o.odt.toString()).toBe("1979-05-27T07:32:00Z");
    expect(o.ldt.toString()).toBe("1979-05-27T07:32:00");
    expect(o.ld.toString()).toBe("1979-05-27");
    expect(o.lt.toString()).toBe("07:32:00");
  });

  test("an offset date-time specifies an instant; the written offset normalizes away", () => {
    const o = TOML.parse("a = 1979-05-27T00:32:00-07:00\nb = 1979-05-27T07:32:00Z") as any;
    expect(o.a.epochMilliseconds).toBe(296638320000);
    expect(o.a.toString()).toBe("1979-05-27T07:32:00Z");
    expect(o.a.equals(o.b)).toBe(true);
  });

  test("TOML spellings Temporal does not print survive losslessly", () => {
    const o = TOML.parse(
      [
        "lower = 1979-05-27t07:32:00.500z",
        "space = 1979-05-27 07:32:00+13:00",
        "frac = 07:32:00.999999999",
        "noseconds = 07:32",
        "datenoseconds = 1979-05-27T07:32Z",
        "leap = 1990-12-31T23:59:60Z", // RFC 3339 leap second; Temporal clamps to :59
      ].join("\n"),
    ) as any;
    expect(o.lower.toString()).toBe("1979-05-27T07:32:00.5Z");
    expect(o.space.toString()).toBe("1979-05-26T18:32:00Z");
    expect(o.frac.toString()).toBe("07:32:00.999999999");
    expect(o.noseconds.toString()).toBe("07:32:00");
    expect(o.datenoseconds.toString()).toBe("1979-05-27T07:32:00Z");
    expect(o.leap.toString()).toBe("1990-12-31T23:59:59Z");
  });

  test("fractional seconds past Temporal's 9 digits are truncated, not rounded", () => {
    // TOML: "excess precision should be truncated, not rounded".
    const o = TOML.parse("a = 07:32:00.123456789999\nb = 1979-05-27T07:32:00.999999999999Z") as any;
    expect(o.a.toString()).toBe("07:32:00.123456789");
    expect(o.b.toString()).toBe("1979-05-27T07:32:00.999999999Z");
  });

  test("date/times nest in arrays and inline tables", () => {
    const o = TOML.parse("arr = [ 1979-05-27, 07:32:00 ]\ntbl = { d = 1979-05-27T07:32:00 }") as any;
    expect(o.arr[0]).toBeInstanceOf(Temporal.PlainDate);
    expect(o.arr[1]).toBeInstanceOf(Temporal.PlainTime);
    expect(o.tbl.d).toBeInstanceOf(Temporal.PlainDateTime);
  });

  test("parse throws when Temporal is disabled", async () => {
    // The Temporal mapping cannot exist without Temporal; a date/time value
    // is then an error rather than a silently different type.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `try { Bun.TOML.parse("a = 1979-05-27"); console.log("no error"); } catch (e) { console.log(e.constructor.name + ": " + e.message); }` +
          `console.log(JSON.stringify(Bun.TOML.parse("b = 'still works'")));`,
      ],
      env: { ...bunEnv, BUN_JSC_useTemporal: "0" },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe(
      'TypeError: Date/time values require Temporal, which is disabled in this process\n{"b":"still works"}\n',
    );
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });

  test("deep dotted headers bundle without crashing", async () => {
    // Dotted headers nest objects beyond safe recursion depth (the TOML
    // parser builds them iteratively); the bundler's date/time lowering and
    // the transform path's scan walk the tree iteratively too. A clean
    // bundler error is acceptable; death by stack overflow is not.
    using dir = tempDir("toml-deep-header", {
      "deep.toml": "[" + Buffer.alloc(200_000, "a.").toString() + "a]\nd = 1979-05-27\n",
    });
    const entry = join(String(dir), "deep.toml");
    for (const args of [
      ["build", entry],
      ["build", "--no-bundle", entry],
    ]) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), ...args],
        env: bunEnv,
        cwd: String(dir),
        stdout: "ignore",
        stderr: "pipe",
      });
      // Drain stderr concurrently so the child cannot block on a full pipe.
      // Exit 0 is today's behavior and a clean diagnostic exit would also be
      // fine; death by signal (stack overflow) is neither.
      const [exitCode] = await Promise.all([proc.exited, proc.stderr.text()]);
      expect([0, 1]).toContain(exitCode);
    }
  });

  test("importing a TOML module with date/times throws when Temporal is disabled", async () => {
    // The import path converts the same way; the load must fail with the
    // TypeError, not crash.
    using dir = tempDir("toml-dates-no-temporal", {
      "config.toml": "a = 1979-05-27\n",
      "index.ts": `try { await import("./config.toml"); console.log("no error"); } catch (e) { console.log(e.constructor.name + ": " + e.message); }`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.ts"],
      env: { ...bunEnv, BUN_JSC_useTemporal: "0" },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout).toBe("TypeError: Date/time values require Temporal, which is disabled in this process\n");
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  });
});

describe("strings", () => {
  test("all escapes including TOML 1.1 \\x and \\e", () => {
    expect(TOML.parse('a = "\\b\\t\\n\\f\\r\\"\\\\\\e\\x41\\u00e9\\U0001F600"')).toEqual({
      a: '\b\t\n\f\r"\\\x1b\x41é\u{1F600}',
    });
  });

  test("escaped NUL and control characters decode", () => {
    expect((TOML.parse('a = "\\u0000\\u001F"') as any).a).toBe("\u0000\u001F");
  });

  test("multi-line basic: leading newline trim, CRLF normalization, line-ending backslash", () => {
    expect((TOML.parse('a = """\nline1\r\nline2"""') as any).a).toBe("line1\nline2");
    expect((TOML.parse('a = """\\\n   trimmed"""') as any).a).toBe("trimmed");
    expect((TOML.parse('a = """one \\\n\n\n  two"""') as any).a).toBe("one two");
  });

  test("multi-line literal: verbatim except CRLF normalization", () => {
    expect((TOML.parse("a = '''\nC:\\path\\to\\file'''") as any).a).toBe("C:\\path\\to\\file");
    expect((TOML.parse("a = '''x\r\ny'''") as any).a).toBe("x\ny");
  });

  test("quotes adjacent to multi-line delimiters", () => {
    // Open """, two content quotes, x, two content quotes, an escaped quote
    // (consuming one of the trailing five), then a run of four: close + 1.
    expect((TOML.parse('a = """""x""\\"""""') as any).a).toBe('""x""""');
    expect((TOML.parse("a = '''''x'''''") as any).a).toBe("''x''");
  });

  test("single-line literal strings take backslashes verbatim", () => {
    expect((TOML.parse("a = 'C:\\Users\\nodejs\\templates'") as any).a).toBe("C:\\Users\\nodejs\\templates");
  });

  test("lone surrogate escapes are rejected", () => {
    expect(syntaxError('a = "\\uD800"').message).toBe(
      "TOML Parse error: Escaped code point must be a Unicode scalar value",
    );
    expect(() => TOML.parse('a = "\\UFFFFFFFF"')).toThrow(SyntaxError);
  });

  test("CRLF in a single-line string gets the newline diagnostic, not the bare-CR one", () => {
    expect(syntaxError('a = "x\r\ny"').message).toBe(
      "TOML Parse error: Unterminated string; newlines must be escaped in basic strings",
    );
    expect(syntaxError("a = 'x\r\ny'").message).toBe(
      "TOML Parse error: Unterminated string; literal strings cannot contain newlines",
    );
    // A genuinely bare CR keeps its own message.
    expect(syntaxError('a = "x\ry"').message).toBe(
      "TOML Parse error: Bare carriage return is not allowed; use \\r\\n or \\n",
    );
  });
});

describe("structure", () => {
  test("the toml.io front-page example", () => {
    const o = TOML.parse(`
title = "TOML Example"

[owner]
name = "Tom Preston-Werner"

[database]
enabled = true
ports = [ 8000, 8001, 8002 ]
data = [ ["delta", "phi"], [3.14] ]
temp_targets = { cpu = 79.5, case = 72.0 }

[servers.alpha]
ip = "10.0.0.1"
role = "frontend"

[servers.beta]
ip = "10.0.0.2"
role = "backend"
`);
    expect(o).toEqual({
      title: "TOML Example",
      owner: { name: "Tom Preston-Werner" },
      database: {
        enabled: true,
        ports: [8000, 8001, 8002],
        data: [["delta", "phi"], [3.14]],
        temp_targets: { cpu: 79.5, case: 72.0 },
      },
      servers: {
        alpha: { ip: "10.0.0.1", role: "frontend" },
        beta: { ip: "10.0.0.2", role: "backend" },
      },
    });
  });

  test("TOML 1.1 multi-line inline tables with trailing comma", () => {
    expect(
      TOML.parse(`t = {
  a = 1,
  # comments are allowed here
  b = { c = 2 },
}`),
    ).toEqual({ t: { a: 1, b: { c: 2 } } });
  });

  test("newlines and comments are not allowed between '=' and the value in inline tables", () => {
    // keyval-sep is `ws %x3D ws`: ws-comment-newline is permitted around
    // keyvals and commas, but never between '=' and the value.
    expect(syntaxError("t = { a =\n1 }").message).toBe(
      "TOML Parse error: Missing value after '='; values must be on the same line",
    );
    expect(syntaxError("t = { a = # c\n1 }").message).toBe("TOML Parse error: Expected a value but found '#'");
    // A newline between the key and '=' is rejected for the same reason.
    expect(() => TOML.parse("t = { a\n= 1 }")).toThrow(SyntaxError);
    // The allowed positions (around keyvals and commas) still work.
    expect(TOML.parse("t = {\na = 1\n,\nb = 2\n}")).toEqual({ t: { a: 1, b: 2 } });
  });

  test("array of tables accumulates in order", () => {
    const o = TOML.parse(`
[[fruit]]
name = "apple"
[fruit.physical]
color = "red"
[[fruit.variety]]
name = "red delicious"
[[fruit.variety]]
name = "granny smith"
[[fruit]]
name = "banana"
`) as any;
    expect(o.fruit).toHaveLength(2);
    expect(o.fruit[0].physical.color).toBe("red");
    expect(o.fruit[0].variety.map((v: any) => v.name)).toEqual(["red delicious", "granny smith"]);
    expect(o.fruit[1]).toEqual({ name: "banana" });
  });

  test("empty and comment-only documents parse to an empty table", () => {
    expect(TOML.parse("")).toEqual({});
    expect(TOML.parse("   \n# just a comment\n\n")).toEqual({});
    expect(TOML.parse(new Uint8Array(0))).toEqual({});
  });

  test("whole-document CRLF line endings", () => {
    expect(TOML.parse('a = 1\r\n[t]\r\nb = "x"\r\n')).toEqual({ a: 1, t: { b: "x" } });
  });

  // A header defines only the table it names. The super-tables it creates on
  // the way are not defined yet: a later header, or the dotted keys of one
  // later block, can still define them (toml-lang/toml#771).
  describe("a table that a deeper header created on the way", () => {
    test("is defined by a dotted key under a later header", () => {
      expect(TOML.parse('[tool.ruff.lint]\nselect = ["E"]\n\n[tool]\nruff.line-length = 100\n')).toEqual({
        tool: { ruff: { lint: { select: ["E"] }, "line-length": 100 } },
      });
      // The pyproject.toml shape.
      expect(
        TOML.parse(`
[tool.ruff.lint.per-file-ignores]
"tests/*" = ["S101"]

[tool.ruff]
lint.select = ["E", "F"]
`),
      ).toEqual({
        tool: { ruff: { lint: { "per-file-ignores": { "tests/*": ["S101"] }, select: ["E", "F"] } } },
      });
      // The document of toml-lang/toml#771.
      expect(
        TOML.parse(`
[fruit.apple.texture]
smooth = true

[fruit]
apple.color = "red"
apple.taste.sweet = true
`),
      ).toEqual({ fruit: { apple: { texture: { smooth: true }, color: "red", taste: { sweet: true } } } });
      // The bunfig.toml shape.
      expect(
        TOML.parse(`
[install.scopes."@myorg"]
url = "https://registry.myorg.com/"

[install]
scopes."@other" = "https://registry.other.com/"
`),
      ).toEqual({
        install: {
          scopes: { "@myorg": { url: "https://registry.myorg.com/" }, "@other": "https://registry.other.com/" },
        },
      });
      // More than one level, and more than one dotted key of the same block.
      expect(TOML.parse("[a.b.c.d]\nz = 9\n[a]\nb.c.x = 1\nb.y = 2\nb.c.w.v = 3\n")).toEqual({
        a: { b: { c: { d: { z: 9 }, x: 1, w: { v: 3 } }, y: 2 } },
      });
      // An inline table value between two dotted keys of the same block.
      expect(TOML.parse("[a.b.c]\n[a]\nb.x = { y = 1 }\nb.w = 2\n")).toEqual({
        a: { b: { c: {}, x: { y: 1 }, w: 2 } },
      });
      // Two created tables, defined in the same block.
      expect(TOML.parse("[a.b.c]\n[a.d.e]\n[a]\nb.x = 1\nd.y = 2\n")).toEqual({
        a: { b: { c: {}, x: 1 }, d: { e: {}, y: 2 } },
      });
      // Each block defines the created table one level below its own header.
      expect(TOML.parse("[a.b.c.d.e]\nz = 9\n[a.b.c]\nd.x = 1\n[a]\nb.y = 2\n")).toEqual({
        a: { b: { c: { d: { e: { z: 9 }, x: 1 } }, y: 2 } },
      });
      // Quoted key segments name the same table.
      expect(TOML.parse('["a".\'b\'.c]\nz = 9\n[a]\n"b".x = 1\n')).toEqual({ a: { b: { c: { z: 9 }, x: 1 } } });
      // The deeper header can be an array of tables, and can continue after.
      expect(TOML.parse("[[a.b.c]]\nz = 9\n[a]\nb.x = 1\n[[a.b.c]]\nz = 10\n")).toEqual({
        a: { b: { c: [{ z: 9 }, { z: 10 }], x: 1 } },
      });
      // Each element of an array of tables has created tables of its own.
      expect(TOML.parse("[[p]]\n[p.a.b.c]\nz = 1\n[p.a]\nb.x = 1\n[[p]]\n[p.a.b.c]\nz = 2\n[p.a]\nb.x = 2\n")).toEqual({
        p: [{ a: { b: { c: { z: 1 }, x: 1 } } }, { a: { b: { c: { z: 2 }, x: 2 } } }],
      });
    });

    test("then belongs to that block: sub-table headers are allowed, a header for it is not", () => {
      expect(TOML.parse("[a.b.c]\nz = 9\n[a]\nb.x = 1\n[a.b.d]\ny = 2\n[[a.b.e]]\nw = 3\n")).toEqual({
        a: { b: { c: { z: 9 }, x: 1, d: { y: 2 }, e: [{ w: 3 }] } },
      });
      // A sub-table header still works after an unrelated block.
      expect(TOML.parse("[a.b.c]\nz = 9\n[a]\nb.x = 1\n[other]\nk = 1\n[a.b.e]\nw = 1\n")).toEqual({
        a: { b: { c: { z: 9 }, x: 1, e: { w: 1 } } },
        other: { k: 1 },
      });
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb.x = 1\n[a.b]\ny = 2\n").message).toBe(
        "TOML Parse error: Cannot redefine table 'b'",
      );
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb.x = 1\n[[a.b]]\ny = 1\n").message).toBe(
        "TOML Parse error: Cannot redefine table 'b' as an array of tables",
      );
      // `a.b.c` is still only created when the dotted key defines `a.b`, so
      // `[a.b.c]` can define it. `[a.b]` cannot.
      expect(TOML.parse("[a.b.c.d]\nz = 9\n[a]\nb.x = 1\n[a.b.c]\ny = 2\n")).toEqual({
        a: { b: { c: { d: { z: 9 }, y: 2 }, x: 1 } },
      });
      expect(syntaxError("[a.b.c.d]\nz = 9\n[a]\nb.c.x = 1\n[a.b]\ny = 2\n").message).toBe(
        "TOML Parse error: Cannot redefine table 'b'",
      );
      expect(syntaxError("[a.b.c.d]\nz = 9\n[a]\nb.c.x = 1\n[a.b.c]\ny = 2\n").message).toBe(
        "TOML Parse error: Cannot redefine table 'c'",
      );
      expect(syntaxError("[a.b.c.d]\nz = 9\n[a.b]\nc.x = 1\n[a.b.c]\ny = 1\n").message).toBe(
        "TOML Parse error: Cannot redefine table 'c'",
      );
      // A dotted key inside an inline table starts at a new table, so `a.b`
      // stays only created and `[a.b]` can still define it.
      expect(TOML.parse("[a.b.c]\nz = 9\n[a]\nq = { b.x = 1 }\n[a.b]\ny = 2\n")).toEqual({
        a: { b: { c: { z: 9 }, y: 2 }, q: { b: { x: 1 } } },
      });
    });

    test("does not let a dotted key reach a table that has a header of its own", () => {
      // toml-lang/toml#846: the walk stops at the first table with a header.
      expect(syntaxError('[tool.ruff.lint]\nselect = ["E"]\n\n[tool]\nruff.lint.ignore = ["F"]\n').message).toBe(
        "TOML Parse error: Cannot extend table 'lint' with a dotted key",
      );
      expect(syntaxError("[tool.ruff]\nfix = true\n\n[tool]\nruff.line-length = 100\n").message).toBe(
        "TOML Parse error: Cannot extend table 'ruff' with a dotted key",
      );
      expect(syntaxError("[a.b.c.d]\nz = 9\n[a.b]\nk = 1\n[a]\nb.c.x = 1\n").message).toBe(
        "TOML Parse error: Cannot extend table 'b' with a dotted key",
      );
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb.x = 1\nb.c.y = 2\n").message).toBe(
        "TOML Parse error: Cannot extend table 'c' with a dotted key",
      );
      // A key of the created table cannot replace the table, a sub-table, or another key.
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb = 1\n").message).toBe("TOML Parse error: Cannot redefine key 'b'");
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb = {x = 1}\n").message).toBe(
        "TOML Parse error: Cannot redefine key 'b'",
      );
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb.c = 1\n").message).toBe("TOML Parse error: Cannot redefine key 'c'");
      expect(syntaxError("[[a.b.c]]\nz = 9\n[a]\nb.c.x = 1\n").message).toBe(
        "TOML Parse error: Cannot redefine key 'c'",
      );
      expect(syntaxError("[a.b.c]\nz = 9\n[a]\nb.x = 1\nb.x = 2\n").message).toBe(
        "TOML Parse error: Cannot redefine key 'x'",
      );
    });

    test.concurrent("parses the same way through a .toml import", async () => {
      using dir = tempDir("toml-dotted-key-created-table", {
        "pyproject.toml": '[tool.ruff.lint]\nselect = ["E"]\n\n[tool]\nruff.line-length = 100\n',
        "index.ts": `import config from "./pyproject.toml"; console.log(JSON.stringify(config));`,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "index.ts"],
        env: bunEnv,
        cwd: String(dir),
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toBe('{"tool":{"ruff":{"lint":{"select":["E"]},"line-length":100}}}\n');
      expect(exitCode).toBe(0);
    });
  });

  // Replay a failure with BUN_TOML_FUZZ_SEED=<seed>. Soak with BUN_TOML_FUZZ_ITERS=<n>.
  const fuzzSeed = Number(process.env.BUN_TOML_FUZZ_SEED ?? 0x746f6d6c) >>> 0;
  const fuzzIters = Number(process.env.BUN_TOML_FUZZ_ITERS ?? 100);

  // Only the root table and arrays of tables depend on their position. The
  // same `[table]` blocks in any order parse to the same value, or every
  // order is refused.
  test(`the order of [table] blocks does not change the outcome (seed=${fuzzSeed}, iters=${fuzzIters})`, () => {
    // A count below 1, or one that is not a number, would check no document and still pass.
    // An infinite count would not end.
    expect(fuzzIters).toBeWithin(1, Infinity);
    let state = fuzzSeed;
    const next = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (n: number) => Math.floor(next() * n);
    // Two names, so a header is often a prefix of another and a dotted key often walks into one.
    const name = () => (next() < 0.5 ? "a" : "b");
    const path = (length: number) => Array.from({ length }, name);
    const outcome = (text: string): unknown => {
      try {
        return TOML.parse(text);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        return "refused";
      }
    };

    let parsed = 0;
    for (let i = 0; i < fuzzIters; i++) {
      const blocks: string[] = [];
      for (let n = 2 + int(3), fresh = 0; n > 0; n--) {
        let block = `[${path(1 + int(4)).join(".")}]\n`;
        for (let lines = int(3); lines > 0; lines--) {
          const key = [...path(int(3)), next() < 0.8 ? `k${fresh++}` : name()].join(".");
          const value = next() < 0.08 ? (next() < 0.5 ? `{ ${name()}.${name()} = 1 }` : "[1, { x = 2 }]") : 1 + int(9);
          block += `${key} = ${value}\n`;
        }
        blocks.push(block);
      }
      const first = blocks.join("");
      const expected = outcome(first);
      if (expected !== "refused") parsed++;
      // Heap's algorithm: every order of `blocks`.
      const counters = blocks.map(() => 0);
      for (let k = 1; k < blocks.length;) {
        if (counters[k] < k) {
          const swap = k % 2 === 0 ? 0 : counters[k];
          [blocks[swap], blocks[k]] = [blocks[k], blocks[swap]];
          const text = blocks.join("");
          const got = outcome(text);
          if (!Bun.deepEquals(got, expected)) {
            throw new Error(
              `the same blocks in another order have another outcome. seed=${fuzzSeed} iteration=${i}\n` +
                `${JSON.stringify(first)} => ${JSON.stringify(expected)}\n${JSON.stringify(text)} => ${JSON.stringify(got)}`,
            );
          }
          counters[k]++;
          k = 1;
        } else {
          counters[k++] = 0;
        }
      }
    }
    // The generator must reach both outcomes, or the check says nothing. A short replay can miss one.
    if (fuzzIters >= 100) {
      expect(parsed).toBeGreaterThan(fuzzIters / 4);
      expect(parsed).toBeLessThan(fuzzIters);
    }
  });
});

describe("robustness", () => {
  // Recursion-overflow depths must hold on every build: release frames are
  // much smaller than debug/ASAN frames, so a depth that overflows locally
  // can parse successfully on a release build. 2M frames exceeds any stack
  // even at tiny frame sizes, while the parses-fine depth of 1000 stays well
  // under the limit even with large sanitizer frames.
  const OVERFLOW_DEPTH = 2_000_000;

  test("deeply nested arrays throw instead of crashing", () => {
    const open = Buffer.alloc(OVERFLOW_DEPTH, "[").toString();
    const close = Buffer.alloc(OVERFLOW_DEPTH, "]").toString();
    expect(() => TOML.parse("a = " + open + close)).toThrow(RangeError);
  });

  test("deeply nested inline tables throw instead of crashing", () => {
    const open = Buffer.alloc(OVERFLOW_DEPTH * 6, "{ b = ").toString();
    const close = Buffer.alloc(OVERFLOW_DEPTH * 2, " }").toString();
    expect(() => TOML.parse("a = " + open + "1" + close)).toThrow(RangeError);
  });

  test("deep dotted keys parse beyond the old 512-segment cap", () => {
    const depth = 1000;
    const o = TOML.parse(Array(depth).fill("a").join(".") + " = 1");
    let cur: any = o;
    for (let i = 0; i < depth - 1; i++) cur = cur.a;
    expect(cur).toEqual({ a: 1 });
  });

  test("extremely deep dotted keys and headers throw instead of crashing", () => {
    // Parsing these is iterative (every segment is processed before the limit
    // can trip), so unlike OVERFLOW_DEPTH this depth is paid in full: it must
    // stay small enough to be fast in debug builds while still overflowing
    // the JS-conversion recursion at release frame sizes. The two parses
    // take ~7s under debug+ASAN on slow machines, past the 5s default.
    const depth = 250_000;
    const path = Buffer.alloc(depth * 2 - 1, "a.").toString();
    expect(() => TOML.parse(path + " = 1")).toThrow(RangeError);
    expect(() => TOML.parse(`[${path}]`)).toThrow(RangeError);
  }, 60_000);

  test("a very long string value round-trips", () => {
    const long = Buffer.alloc(1 << 20, "x").toString();
    expect((TOML.parse(`a = "${long}"`) as any).a).toBe(long);
  });

  test("a table with many keys preserves every entry", () => {
    const n = 1000;
    let doc = "";
    for (let i = 0; i < n; i++) doc += `key_${i} = ${i}\n`;
    const o = TOML.parse(doc) as any;
    expect(Object.keys(o)).toHaveLength(n);
    expect(o.key_0).toBe(0);
    expect(o[`key_${n - 1}`]).toBe(n - 1);
  });

  // A table's keys are found by a scan while the table is small, and through
  // a hash index once it has grown. These tests do not know where the parser
  // switches: they run table sizes up to 130 keys.
  describe("a table of any size", () => {
    const maxSize = 130;
    // The first `size` of `maxSize` lines. All are slices of one string: a
    // debug build is slow to build a document for each size.
    const prefixes = (line: (i: number) => string) => {
      const ends = [0];
      let all = "";
      for (let i = 0; i < maxSize; i++) ends.push((all += line(i)).length);
      return (size: number) => all.slice(0, ends[size]);
    };
    // `n` lines, each `before`, the line's number, `after`. Joined natively,
    // for the same reason.
    const numbered = (n: number, before: string, after: string) =>
      before + [...Array(n).keys()].join(after + before) + after;

    test("rejects a second definition of its first and of its last key", () => {
      // [as first written, as the error message names it, written with an escape]
      const spellings: ((i: number) => string)[][] = [
        [i => `f${i}`, i => `f${i}`, i => `"\\u0066${i}"`],
        // A key that is not ASCII is stored as UTF-16. These are 2, 3 and 4 bytes of UTF-8.
        [i => `"é中𠮷${i}"`, i => `é中𠮷${i}`, i => `"\\u00E9\\u4E2D\\U00020BB7${i}"`],
      ];
      for (const [written, name, escaped] of spellings) {
        const keys = prefixes(i => `${written(i)} = ${i}\n`);
        for (let size = 1; size <= maxSize; size++) {
          const last = size - 1;
          expect(syntaxError(`${keys(size)}${escaped(0)} = 0`).message).toBe(
            `TOML Parse error: Cannot redefine key '${name(0)}'`,
          );
          expect(syntaxError(`${keys(size)}${written(last)} = 0`).message).toBe(
            `TOML Parse error: Cannot redefine key '${name(last)}'`,
          );
        }
      }
    });

    test("does not take a key of another table for one of its own", () => {
      const keys = prefixes(i => `f${i} = ${i}\n`);
      for (let size = 1; size <= maxSize; size++) {
        // `b` holds the same key texts as `a`. That is not an error. The last line is.
        expect(syntaxError(`[a]\n${keys(size)}[b]\n${keys(size)}[b.f${size - 1}]`).message).toBe(
          `TOML Parse error: Cannot redefine key 'f${size - 1}' as a table`,
        );
      }
    });

    test("is searched by the table headers and dotted keys that go through it", () => {
      const keys = prefixes(i => `f${i} = ${i}\n`);
      const names = Array.from({ length: maxSize }, (_, i) => `f${i}`);
      const values = Array.from({ length: maxSize }, (_, i) => i);
      for (let size = 0; size <= maxSize; size++) {
        // `early` and `dotted` are in `a` before it grows, `late` and `list` are added after.
        const { a } = TOML.parse(
          `[a.early]\nkept = 1\n[a]\ndotted.x = 1\n${keys(size)}dotted.y = 2\n"__proto__" = "own"\n` +
            `[a.late]\n[[a.list]]\n[[a.list]]\n[a.early.deep]\nv = 1\n[a.late.deep]\n`,
        ) as any;
        expect(Object.keys(a)).toEqual(["early", "dotted", ...names.slice(0, size), "__proto__", "late", "list"]);
        expect(Object.values(a).slice(2, 2 + size)).toEqual(values.slice(0, size));
        expect([a.early, a.dotted, Object.getOwnPropertyDescriptor(a, "__proto__")!.value, a.late, a.list]).toEqual([
          { kept: 1, deep: { v: 1 } },
          { x: 1, y: 2 },
          "own",
          { deep: {} },
          [{}, {}],
        ]);
      }
    });

    // The second half of each document goes through every key of the table
    // again. A key that is not found again is added a second time, and then
    // the result has lost what the first one held.
    test("finds each of its keys again", () => {
      // [a key's text before its number as written, and as the result names it]
      const kinds = [
        ["k", "k"],
        ['"é中𠮷', "é中𠮷"],
      ];
      for (let size = 10; size <= maxSize; size += 10) {
        for (const [written, name] of kinds) {
          const quote = written === name ? "" : '"';
          const dotted = numbered(size, written, `${quote}.x = 1\n`) + numbered(size, written, `${quote}.y = 2\n`);
          expect(JSON.stringify(TOML.parse(dotted))).toBe(
            `{${numbered(size, `"${name}`, '":{"x":1,"y":2},').slice(0, -1)}}`,
          );
          const headers =
            numbered(size, `[${written}`, `${quote}]\nx = 1\n`) + numbered(size, `[${written}`, `${quote}.y]\n`);
          expect(JSON.stringify(TOML.parse(headers))).toBe(
            `{${numbered(size, `"${name}`, '":{"x":1,"y":{}},').slice(0, -1)}}`,
          );
        }
      }
    });

    // Each table has its own index. `early` is in a table before the table
    // grows, `late` is added after, and every table holds the same key texts.
    test("is told apart from a thousand others with the same keys", () => {
      const tables = isDebug ? 60 : 1000;
      const keys = numbered(maxSize, "f", " = 0\n");
      const doc =
        numbered(tables, "[t", `]\nearly.x = 1\n${keys}late.x = 2\n`) +
        numbered(tables, "[t", ".early.z]\n") +
        numbered(tables, "[t", ".late.z]\n");
      const table = `{"early":{"x":1,"z":{}},${numbered(maxSize, '"f', '":0,')}"late":{"x":2,"z":{}}}`;
      expect(JSON.stringify(TOML.parse(doc))).toBe(`{${numbered(tables, '"t', `":${table},`).slice(0, -1)}}`);
    });

    // Each key of a table used to be compared with every key before it, so these documents took minutes. A child parses
    // them and is killed if it does not finish.
    test("is parsed in time linear in the number of its keys", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const numbers = [...Array(${isDebug || isASAN ? 10_000 : 60_000}).keys()];
           const keys = numbers.join(" = 1\\nk");
           const documents = [
             "k" + keys + " = 1\\nk0 = 1",
             "k" + numbers.join(".x = 1\\nk") + ".x = 1\\nk0.x = 1",
             "[t" + numbers.join("]\\n[t") + "]\\n[t0]",
             "a = {k" + numbers.join(" = 1, k") + " = 1, k0 = 1}",
             "k" + keys + " = 1\\n" + Buffer.alloc(6 * numbers.length, "[[z]]\\n") + "[k0]",
           ];
           for (const document of documents) {
             try {
               Bun.TOML.parse(document);
               console.log("parsed");
             } catch (error) {
               console.log(error.message);
             }
           }`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
        timeout: 30_000,
        killSignal: "SIGKILL",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect({ stdout, exitCode, signalCode: proc.signalCode }).toEqual({
        stdout: [
          "Cannot redefine key 'k0'",
          "Cannot redefine key 'x'",
          "Cannot redefine table 't0'",
          "Cannot redefine key 'k0'",
          "Cannot redefine key 'k0' as a table",
        ]
          .map(message => `TOML Parse error: ${message}\n`)
          .join(""),
        exitCode: 0,
        signalCode: null,
      });
    });
  });

  test("values survive garbage collection", () => {
    const doc = 'a = "héllo wörld 🌍"\nb = [1, 2.5, true, "x"]\n[t]\nc = 1979-05-27\n';
    const results: any[] = [];
    for (let i = 0; i < 100; i++) {
      results.push(TOML.parse(doc));
    }
    Bun.gc(true);
    for (const o of results) {
      expect(o).toEqual({ a: "héllo wörld 🌍", b: [1, 2.5, true, "x"], t: { c: expect.anything() } });
      expect(o.t.c).toBeInstanceOf(Temporal.PlainDate);
      expect(o.t.c.toString()).toBe("1979-05-27");
    }
  });
});

describe("error contract", () => {
  test("errors are SyntaxError instances with the TOML Parse error prefix", () => {
    const err = syntaxError("a = = =");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("SyntaxError");
    expect(err.message).toStartWith("TOML Parse error: ");
  });

  test("end-of-file errors name the end of file", () => {
    expect(syntaxError("a").message).toBe("TOML Parse error: Expected '=' after a key but found end of file");
    expect(syntaxError("[a").message).toBe(
      "TOML Parse error: Expected ']' to close a table header but found end of file",
    );
  });

  test("array-of-tables errors name the right header kind", () => {
    expect(syntaxError("[[a").message).toBe(
      "TOML Parse error: Expected ']]' to close an array-of-tables header but found end of file",
    );
    expect(syntaxError("a = 1\n[[a]]").message).toBe("TOML Parse error: Cannot redefine key 'a' as an array of tables");
    // For a non-last segment the table wording is the correct one.
    expect(syntaxError("a = 1\n[[a.b]]").message).toBe("TOML Parse error: Cannot redefine key 'a' as a table");
    expect(syntaxError("a = 1\n[a]").message).toBe("TOML Parse error: Cannot redefine key 'a' as a table");
  });

  test("unquoted string values name the fix", () => {
    // The old parser silently accepted bare words as strings; this is the
    // most common spec violation in real-world bunfig.toml files.
    expect(syntaxError("linker = isolated").message).toBe('TOML Parse error: Strings must be quoted: "isolated"');
    expect(syntaxError("a = tru").message).toBe('TOML Parse error: Strings must be quoted: "tru"');
    expect(syntaxError("a = nope").message).toBe('TOML Parse error: Strings must be quoted: "nope"');
    // Bare words that merely start with inf/nan are unquoted strings too.
    expect(syntaxError("timeout = infinity").message).toBe('TOML Parse error: Strings must be quoted: "infinity"');
    expect(syntaxError("unit = nanoseconds").message).toBe('TOML Parse error: Strings must be quoted: "nanoseconds"');
  });

  test("common mistakes produce specific messages", () => {
    expect(syntaxError("a = 1\na = 2").message).toBe("TOML Parse error: Cannot redefine key 'a'");
    expect(syntaxError("[a]\n[a]").message).toBe("TOML Parse error: Cannot redefine table 'a'");
    expect(syntaxError("a = 01").message).toBe("TOML Parse error: Leading zeros are not allowed in numbers");
    expect(syntaxError("a = 1_").message).toBe("TOML Parse error: Underscores in numbers must be surrounded by digits");
    expect(syntaxError('a = "x" y = 2').message).toBe(
      "TOML Parse error: Expected a newline or end of file after a key/value pair",
    );
  });
});

describe("TOML.stringify", () => {
  function stringifyError(value: unknown): Error {
    let err: unknown;
    try {
      TOML.stringify(value);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    return err as Error;
  }

  test("layout: keyvals first, then tables, then arrays of tables", () => {
    expect(
      TOML.stringify({
        server: { host: "localhost", port: 8080 },
        name: "app",
        points: [{ x: 1 }, { x: 2 }],
        debug: true,
      }),
    ).toBe(
      'name = "app"\ndebug = true\n\n[server]\nhost = "localhost"\nport = 8080\n\n[[points]]\nx = 1\n\n[[points]]\nx = 2\n',
    );
  });

  test("nested tables emit dotted headers", () => {
    expect(TOML.stringify({ a: { x: 1, b: { c: 2 } } })).toBe("[a]\nx = 1\n\n[a.b]\nc = 2\n");
  });

  test("super-tables with no keyvals of their own are implied, not written", () => {
    // toml-rs, tomli_w, tomlkit, smol-toml and @iarna/toml all omit the
    // pass-through headers; `[a.b]` alone implies `[a]`.
    expect(TOML.stringify({ a: { b: { c: 1 } } })).toBe("[a.b]\nc = 1\n");
    expect(TOML.stringify({ t: { arr: [{ q: 1 }] } })).toBe("[[t.arr]]\nq = 1\n");
    expect(TOML.stringify({ x: 1, a: { b: { c: 1 } } })).toBe("x = 1\n\n[a.b]\nc = 1\n");
    // Skipped (undefined/function/symbol) properties are not keyvals.
    expect(TOML.stringify({ a: { u: undefined, b: { c: 1 } } })).toBe("[a.b]\nc = 1\n");
    // A nested empty table still needs the one header that materializes it.
    expect(TOML.stringify({ a: { b: {} } })).toBe("[a.b]\n");
    expect(TOML.stringify({ a: { b: {}, c: {} } })).toBe("[a.b]\n\n[a.c]\n");
    // An array-of-tables element header always appears (each one creates the
    // element), even when the element body itself starts with a sub-table.
    expect(TOML.stringify({ arr: [{ sub: { x: 1 } }] })).toBe("[[arr]]\n\n[arr.sub]\nx = 1\n");
  });

  test("pyproject/Cargo-shaped documents round-trip without gaining headers", () => {
    const doc =
      '[tool.poetry]\nname = "pkg"\n\n[tool.ruff.lint]\nselect = ["E"]\n\n[profile.release.package.foo]\nopt-level = 3\n';
    expect(TOML.stringify(TOML.parse(doc))).toBe(doc);
  });

  test("round-trips through TOML.parse", () => {
    const value = {
      title: "example",
      count: 42,
      pi: 3.14,
      on: true,
      off: false,
      list: [1, "two", [3.5], { four: 4 }],
      empty: [],
      nested: { deep: { key: "value" } },
      multi: 'line one\nline two\t"quoted"',
    };
    expect(TOML.parse(TOML.stringify(value))).toEqual(value);
  });

  test("keys: bare when possible, quoted otherwise", () => {
    expect(TOML.stringify({ bare_key: 1, "key with space": 2, ключ: 3, "": 4, "a.b": 5 })).toBe(
      'bare_key = 1\n"key with space" = 2\n"ключ" = 3\n"" = 4\n"a.b" = 5\n',
    );
    expect(TOML.stringify({ t: { "dotted.seg": 1 } })).toBe('[t]\n"dotted.seg" = 1\n');
    expect(TOML.stringify({ "dotted.tbl": { a: 1 } })).toBe('["dotted.tbl"]\na = 1\n');
  });

  test("string escaping is exact and round-trips", () => {
    expect(TOML.stringify({ s: 'a"b\\c\nd\te\u0000f' })).toBe('s = "a\\"b\\\\c\\nd\\te\\u0000f"\n');
    const original = { s: '\b\t\n\f\r"\\中🦊' };
    expect(TOML.parse(TOML.stringify(original))).toEqual(original);
  });

  test("lone surrogates are replaced with U+FFFD like the parse boundary", () => {
    expect(TOML.stringify({ s: "a\uD800b" })).toBe('s = "a�b"\n');
    // A well-formed pair passes through.
    expect(TOML.stringify({ s: "🦊" })).toBe('s = "🦊"\n');
  });

  test("numbers: integers, floats, special values", () => {
    expect(TOML.stringify({ i: 5, f: 0.5, nz: -0.0, n: NaN, p: Infinity, m: -Infinity })).toBe(
      "i = 5\nf = 0.5\nnz = -0.0\nn = nan\np = inf\nm = -inf\n",
    );
    expect(TOML.stringify({ max: Number.MAX_SAFE_INTEGER })).toBe("max = 9007199254740991\n");
    // A double-encoded +0 (not an int32-tagged value) must not gain a sign.
    expect(TOML.stringify({ z: new Float64Array(1)[0] })).toBe("z = 0\n");
    expect(Object.is((TOML.parse(TOML.stringify({ z: new Float64Array(1)[0] })!) as { z: number }).z, 0)).toBe(true);
  });

  test("integral doubles beyond the safe range are emitted as floats", () => {
    // Bare digits would round-trip as an out-of-range TOML integer.
    expect(TOML.stringify({ big: 1e20 })).toBe("big = 100000000000000000000.0\n");
    expect(TOML.parse(TOML.stringify({ big: 1e20 }))).toEqual({ big: 1e20 });
    expect(TOML.parse(TOML.stringify({ big: 1e21 }))).toEqual({ big: 1e21 });
  });

  test("Date becomes a TOML offset date-time", () => {
    const d = new Date(Date.UTC(1979, 4, 27, 7, 32, 0, 999));
    expect(TOML.stringify({ d })).toBe("d = 1979-05-27T07:32:00.999Z\n");
    // It reads back as the Temporal.Instant of the same moment.
    expect((TOML.parse(TOML.stringify({ d })!) as { d: Temporal.Instant }).d.epochMilliseconds).toBe(d.getTime());
    // Fraction uses auto precision (trailing zeros trimmed), so a Date and a
    // Temporal.Instant spell the same instant identically.
    expect(TOML.stringify({ d: new Date(0) })).toBe("d = 1970-01-01T00:00:00Z\n");
    expect(TOML.stringify({ d: new Date(500) })).toBe("d = 1970-01-01T00:00:00.5Z\n");
    expect(TOML.stringify({ a: new Date(0), b: Temporal.Instant.fromEpochMilliseconds(0) })).toBe(
      "a = 1970-01-01T00:00:00Z\nb = 1970-01-01T00:00:00Z\n",
    );
    // The 4-digit-year bounds (`Date.UTC(0, ...)` remaps year 0 to 1900, so raw ms).
    expect(TOML.stringify({ d: new Date(-62167219200000) })).toBe("d = 0000-01-01T00:00:00Z\n");
    expect(TOML.stringify({ d: new Date(Date.UTC(9999, 11, 31, 23, 59, 59, 999)) })).toBe(
      "d = 9999-12-31T23:59:59.999Z\n",
    );
  });

  test("invalid and unrepresentable Dates throw", () => {
    expect(stringifyError({ d: new Date(NaN) }).message).toBe("TOML.stringify cannot serialize an invalid Date");
    // One millisecond before year 0000, and the first instant of year 10000.
    expect(stringifyError({ d: new Date(-62167219200001) }).message).toBe(
      "TOML.stringify cannot serialize a Date outside years 0000-9999",
    );
    expect(stringifyError({ d: new Date(Date.UTC(10000, 0, 1)) }).message).toBe(
      "TOML.stringify cannot serialize a Date outside years 0000-9999",
    );
  });

  test("the four Temporal date/time types become unquoted TOML literals", () => {
    expect(
      TOML.stringify({
        odt: Temporal.Instant.from("1979-05-27T00:32:00-07:00"),
        ldt: Temporal.PlainDateTime.from("1979-05-27T07:32:00"),
        ld: Temporal.PlainDate.from("1979-05-27"),
        lt: Temporal.PlainTime.from("07:32:00"),
      }),
    ).toBe(
      [
        "odt = 1979-05-27T07:32:00Z", // an Instant prints in UTC
        "ldt = 1979-05-27T07:32:00",
        "ld = 1979-05-27",
        "lt = 07:32:00",
      ].join("\n") + "\n",
    );
  });

  test("Temporal values keep sub-second precision with trailing zeros trimmed", () => {
    expect(
      TOML.stringify({
        half: Temporal.Instant.from("1979-05-27T07:32:00.500Z"),
        nanos: Temporal.PlainTime.from("07:32:00.123456789"),
      }),
    ).toBe("half = 1979-05-27T07:32:00.5Z\nnanos = 07:32:00.123456789\n");
  });

  test("ZonedDateTime emits its offset and drops the time-zone annotation", () => {
    const zdt = Temporal.ZonedDateTime.from("2024-06-15T12:34:56+02:00[Europe/Berlin]");
    expect(TOML.stringify({ zdt })).toBe("zdt = 2024-06-15T12:34:56+02:00\n");
    // The same instant comes back, as an Instant.
    expect((TOML.parse(TOML.stringify({ zdt })!) as { zdt: Temporal.Instant }).zdt.equals(zdt.toInstant())).toBe(true);
  });

  test("a ZonedDateTime with a sub-minute offset falls back to the UTC instant form", () => {
    // Pre-standard-time zones use LMT: Europe/Berlin in 1800 is +00:53:28,
    // which TOML's HH:MM offset grammar cannot carry.
    const zdt = Temporal.ZonedDateTime.from("1800-01-01T00:00[Europe/Berlin]");
    expect(zdt.offsetNanoseconds % 60_000_000_000).not.toBe(0);
    expect(TOML.stringify({ zdt })).toBe(`zdt = ${zdt.toInstant().toString()}\n`);
    expect((TOML.parse(TOML.stringify({ zdt })!) as { zdt: Temporal.Instant }).zdt.equals(zdt.toInstant())).toBe(true);
  });

  test("a non-ISO calendar date emits its ISO fields without the calendar annotation", () => {
    const hebrew = Temporal.PlainDate.from("2024-01-01[u-ca=hebrew]");
    expect(hebrew.toString()).toBe("2024-01-01[u-ca=hebrew]"); // what TOML cannot carry
    expect(TOML.stringify({ d: hebrew })).toBe("d = 2024-01-01\n");
  });

  test("Temporal values in arrays stay inline instead of becoming [[table]] sections", () => {
    expect(TOML.stringify({ a: [Temporal.PlainDate.from("1979-05-27"), Temporal.PlainTime.from("07:32:00")] })).toBe(
      "a = [1979-05-27, 07:32:00]\n",
    );
  });

  test("Temporal types with no TOML representation throw", () => {
    expect(stringifyError({ x: Temporal.PlainYearMonth.from("2024-01") }).message).toBe(
      "TOML.stringify cannot serialize Temporal.PlainYearMonth (it has no TOML representation)",
    );
    expect(stringifyError({ x: Temporal.PlainMonthDay.from("01-01") }).message).toBe(
      "TOML.stringify cannot serialize Temporal.PlainMonthDay (it has no TOML representation)",
    );
    expect(stringifyError({ x: Temporal.Duration.from("PT1H") }).message).toBe(
      "TOML.stringify cannot serialize Temporal.Duration (it has no TOML representation)",
    );
  });

  test("Temporal values outside years 0000-9999 throw like Date does", () => {
    expect(stringifyError({ d: Temporal.PlainDate.from({ year: 10000, month: 1, day: 1 }) }).message).toBe(
      "TOML.stringify cannot serialize a Temporal.PlainDate outside years 0000-9999",
    );
    expect(stringifyError({ d: Temporal.PlainDate.from({ year: -1, month: 12, day: 31 }) }).message).toBe(
      "TOML.stringify cannot serialize a Temporal.PlainDate outside years 0000-9999",
    );
    // An instant a day or more outside the range has no `±HH:MM` spelling with a 4-digit year.
    expect(stringifyError({ i: Temporal.Instant.from("+010000-01-02T00:00:00Z") }).message).toBe(
      "TOML.stringify cannot serialize a Temporal.Instant outside years 0000-9999",
    );
    expect(stringifyError({ i: Temporal.Instant.from("-000001-12-31T00:00:00Z") }).message).toBe(
      "TOML.stringify cannot serialize a Temporal.Instant outside years 0000-9999",
    );
    // The boundary years themselves are fine.
    expect(TOML.stringify({ d: Temporal.PlainDate.from("0000-01-01") })).toBe("d = 0000-01-01\n");
    expect(TOML.stringify({ d: Temporal.PlainDate.from("9999-12-31") })).toBe("d = 9999-12-31\n");
  });

  test("an instant whose UTC year is outside 0000-9999 is spelled with an offset that keeps the year in range", () => {
    // These are what `TOML.parse` produces for valid offset date-times at the
    // year edges; the same instant must stringify, and to the same nanosecond.
    const cases: [string, string][] = [
      ["0000-01-01T00:00:00+01:00", "0000-01-01T00:00:00+01:00"],
      ["0000-01-01T00:20:00.5+01:00", "0000-01-01T00:20:00.5+01:00"],
      ["0000-01-01T00:00:00+23:59", "0000-01-01T00:00:00+23:59"],
      ["0000-01-01T00:00:30+23:59", "0000-01-01T00:00:30+23:59"],
      ["9999-12-31T23:30:00-01:00", "9999-12-31T23:30:00-01:00"],
      ["9999-12-31T23:59:59.999999999-23:59", "9999-12-31T23:59:59.999999999-23:59"],
      // In range as UTC: `Z` is preferred over the written offset.
      ["0000-01-01T01:00:00+01:00", "0000-01-01T00:00:00Z"],
      ["9999-12-31T23:59:59.999999999+00:00", "9999-12-31T23:59:59.999999999Z"],
    ];
    for (const [source, printed] of cases) {
      const i = (TOML.parse(`i = ${source}`) as { i: Temporal.Instant }).i;
      expect(TOML.stringify({ i })).toBe(`i = ${printed}\n`);
      expect((TOML.parse(`i = ${printed}`) as { i: Temporal.Instant }).i.epochNanoseconds).toBe(i.epochNanoseconds);
    }
    // A ZonedDateTime keeps its own offset when that spelling fits, else the same rule applies.
    const zdt = Temporal.Instant.from("+010000-01-01T00:00:00Z").toZonedDateTimeISO("+02:00");
    expect(TOML.stringify({ zdt })).toBe("zdt = 9999-12-31T23:00:00-01:00\n");
    expect((TOML.parse(TOML.stringify({ zdt })!) as { zdt: Temporal.Instant }).zdt.epochNanoseconds).toBe(
      zdt.epochNanoseconds,
    );
  });

  test("null values throw with the offending key", () => {
    expect(stringifyError({ a: { broken: null } }).message).toBe(
      "TOML cannot represent null (key 'broken'); remove the key or use a sentinel value",
    );
    expect(stringifyError({ list: [1, null] }).message).toBe("TOML cannot represent null in an array");
    expect(stringifyError({ list: [1, undefined] }).message).toBe("TOML cannot represent undefined in an array");
  });

  test("BigInt throws like the YAML and JSON5 siblings", () => {
    expect(stringifyError({ n: 1n }).message).toBe("TOML.stringify cannot serialize BigInt");
  });

  test("circular structures throw", () => {
    const cycle: any = { a: 1 };
    cycle.self = cycle;
    expect(stringifyError(cycle).message).toBe("Converting circular structure to TOML");
    const arrCycle: any = { list: [] };
    arrCycle.list.push(arrCycle.list);
    expect(stringifyError(arrCycle).message).toBe("Converting circular structure to TOML");
  });

  test("top level must be a plain object", () => {
    const msg = "TOML.stringify expects an object at the top level (a TOML document is a table)";
    expect(stringifyError([1, 2]).message).toBe(msg);
    expect(stringifyError(null).message).toBe(msg);
    expect(stringifyError("str").message).toBe(msg);
    expect(stringifyError(5).message).toBe(msg);
    expect(stringifyError(new Date(0)).message).toBe(msg);
    expect(stringifyError(Temporal.PlainDate.from("1979-05-27")).message).toBe(msg);
    expect(TOML.stringify(undefined)).toBeUndefined();
  });

  test("replacer is rejected; space is accepted and ignored", () => {
    expect(() => TOML.stringify({}, (() => 1) as any)).toThrow("TOML.stringify does not support the replacer argument");
    expect(TOML.stringify({ a: { b: 1 } }, null, 2)).toBe(TOML.stringify({ a: { b: 1 } }));
  });

  test("undefined, function, and symbol properties are skipped", () => {
    expect(TOML.stringify({ a: 1, u: undefined, f: () => 1, s: Symbol("x") })).toBe("a = 1\n");
  });

  test("empty shapes", () => {
    expect(TOML.stringify({})).toBe("");
    expect(TOML.stringify({ t: {} })).toBe("[t]\n");
    expect(TOML.stringify({ a: [] })).toBe("a = []\n");
    expect(TOML.stringify({ a: [{}] })).toBe("[[a]]\n");
  });

  test("mixed arrays use inline tables", () => {
    expect(TOML.stringify({ a: [1, { b: 2 }, {}] })).toBe("a = [1, { b = 2 }, {}]\n");
    expect(TOML.parse(TOML.stringify({ a: [1, { b: 2 }] }))).toEqual({ a: [1, { b: 2 }] });
  });

  test("boxed primitives unwrap", () => {
    expect(TOML.stringify({ n: new Number(5), s: new String("x"), b: new Boolean(true) })).toBe(
      'n = 5\ns = "x"\nb = true\n',
    );
  });

  test("stringify is GC-safe under stress", () => {
    // Unique keys each iteration force fresh WTF strings through the
    // header-path bookkeeping; a refcount imbalance there crashes under GC.
    for (let i = 0; i < 2000; i++) {
      TOML.stringify({ ["table" + i]: { ["inner" + i]: { deep: [{ a: i }, { b: i }] } } });
      if (i % 256 === 0) Bun.gc(true);
    }
    Bun.gc(true);
    expect(TOML.parse(TOML.stringify({ ok: true }))).toEqual({ ok: true });
  });

  test("a long header path stays in root-first order", () => {
    const segments = Array.from({ length: 200 }, (_, i) => "k" + i);
    let table: object = {};
    for (let i = segments.length; i-- > 0;) table = { [segments[i]]: table };
    expect(TOML.stringify(table)).toBe(`[${segments.join(".")}]\n`);
  });

  test("a table nested to the recursion limit reports the limit instead of crashing", async () => {
    // The deepest table writes one header that holds its whole path. The walk
    // over that path recursed once per segment, on top of the one frame per
    // level the stack check had already accounted for, so it ran off the stack
    // and the process died with SIGSEGV. That happens at a depth just under
    // the limit the stack check allows, and the limit follows the frame sizes
    // of the build (a debug+ASAN frame is several times a release frame), so
    // the child searches for it: every probe near the limit probes the crash.
    const fixture = `
      const stringifies = depth => {
        let table = {};
        for (let i = 0; i < depth; i++) table = { a: table };
        try {
          Bun.TOML.stringify(table);
          return true;
        } catch (e) {
          if (!(e instanceof RangeError)) throw e;
          return false;
        }
      };
      // The ceiling bounds the run on a host with a very large stack, where
      // the limit is past any depth worth probing.
      let accepted = 0;
      let rejected = 1024;
      while (rejected < 1 << 18 && stringifies(rejected)) {
        accepted = rejected;
        rejected *= 2;
      }
      while (rejected - accepted > 1) {
        const probe = (accepted + rejected) >> 1;
        if (stringifies(probe)) accepted = probe;
        else rejected = probe;
      }
      console.log("limit " + accepted);
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout: stdout.replace(/\d+/, "N"), stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "limit N\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
    // The search costs ~20 stringify calls near the limit. That is ~0.2s on a
    // release build and ~4s under debug+ASAN, so it needs more than the 5s
    // default on a slow machine.
  }, 60_000);
});

// The TOML.stringify suite above covers parse(stringify(jsValue)). These cover
// the other direction, stringify of a value produced by parse (read, modify,
// write back).
describe("stringify(parse) round-trips", () => {
  test("all four date/time types come back out as the same TOML type", () => {
    // parse maps a date/time literal to its Temporal type, and stringify maps
    // each Temporal type back to the literal it came from: the TOML type
    // survives the lap (the spelling normalizes to canonical ISO form).
    const cases: [string, string][] = [
      ["d = 1979-05-27T07:32:00Z", "d = 1979-05-27T07:32:00Z\n"],
      ["d = 1979-05-27T00:32:00-07:00", "d = 1979-05-27T07:32:00Z\n"], // instant; offset normalizes
      ["d = 1979-05-27T07:32:00", "d = 1979-05-27T07:32:00\n"],
      ["d = 1979-05-27", "d = 1979-05-27\n"],
      ["d = 07:32:00", "d = 07:32:00\n"],
      ["d = 07:32", "d = 07:32:00\n"], // TOML 1.1 omitted seconds
    ];
    for (const [doc, out] of cases) {
      const once = TOML.parse(doc) as any;
      expect(TOML.stringify(once)).toBe(out);
      expect((TOML.parse(TOML.stringify(once)!) as any).d.toString()).toBe(once.d.toString());
    }
  });

  test("a date literal and a string of the same text stay distinct", () => {
    expect((TOML.parse("a = 1979-05-27") as any).a).toBeInstanceOf(Temporal.PlainDate);
    expect((TOML.parse('a = "1979-05-27"') as any).a).toBe("1979-05-27");
    expect(TOML.stringify(TOML.parse("a = 1979-05-27"))).toBe("a = 1979-05-27\n");
    expect(TOML.stringify(TOML.parse('a = "1979-05-27"'))).toBe('a = "1979-05-27"\n');
  });

  test("nan, inf, -inf, and signed zero round-trip as values, not just as text", () => {
    // toEqual treats NaN as NaN and -0 as 0, so assert with Object.is.
    for (const x of [NaN, Infinity, -Infinity, -0, 0]) {
      expect(Object.is((TOML.parse(TOML.stringify({ x })!) as { x: number }).x, x)).toBe(true);
    }
  });

  test("2 ** 53 is the first integral double emitted in float form", () => {
    // TOML.parse rejects a bare integer one past Number.MAX_SAFE_INTEGER (the
    // "losslessly represented" test above), so stringify's `.0` suffix at this
    // boundary is what keeps its own output reparseable.
    expect(TOML.stringify({ x: Number.MAX_SAFE_INTEGER })).toBe("x = 9007199254740991\n");
    expect(TOML.stringify({ x: 2 ** 53 })).toBe("x = 9007199254740992.0\n");
    expect(TOML.stringify({ x: -Number.MAX_SAFE_INTEGER })).toBe("x = -9007199254740991\n");
    expect(TOML.stringify({ x: -(2 ** 53) })).toBe("x = -9007199254740992.0\n");
    for (const x of [Number.MAX_SAFE_INTEGER, 2 ** 53, -Number.MAX_SAFE_INTEGER, -(2 ** 53)]) {
      expect(TOML.parse(TOML.stringify({ x }))).toEqual({ x });
    }
    // Without the suffix, the same digits are not reparseable at all.
    expect(() => TOML.parse("x = 9007199254740992")).toThrow(SyntaxError);
  });

  test("float extremes round-trip exactly and the exponent form is valid TOML", () => {
    for (const x of [Number.MAX_VALUE, Number.MIN_VALUE, Number.EPSILON, 1e-7, 1e-300, 0.1, 1 / 3]) {
      expect(Object.is((TOML.parse(TOML.stringify({ x })!) as { x: number }).x, x)).toBe(true);
    }
    // JSC's shortest repr picks exponent form here; TOML allows `int-part exp`.
    expect(TOML.stringify({ x: 1e-7 })).toBe("x = 1e-7\n");
    expect(TOML.stringify({ x: Number.MAX_VALUE })).toBe("x = 1.7976931348623157e+308\n");
    expect(TOML.stringify({ x: Number.MIN_VALUE })).toBe("x = 5e-324\n");
  });

  test("stringify(parse(doc)) is a fixed point on a multi-type document", () => {
    const doc = [
      'title = "ex"',
      "n = 5",
      "f = 2.5",
      "b = true",
      "dt = 1979-05-27T07:32:00Z",
      "ld = 1979-05-27",
      "lt = 07:32:00",
      "arr = [1, 2, 3]",
      "mixed = [1, 'two', [3]]",
      "[tbl]",
      "k = 'v'",
      "[[aot]]",
      "x = 1",
      "[[aot]]",
      "x = 2",
    ].join("\n");
    const once = TOML.parse(doc);
    expect(TOML.parse(TOML.stringify(once))).toEqual(once as any);
    // The emitted text is stable after one lap: a second stringify/parse
    // produces the identical document.
    expect(TOML.stringify(TOML.parse(TOML.stringify(once)))).toBe(TOML.stringify(once));
  });
});
