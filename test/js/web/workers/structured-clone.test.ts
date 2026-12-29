import { deserialize, edenGC, heapStats, jscDescribe, jscDescribeArray, serialize } from "bun:jsc";
import { openSync, readFileSync } from "fs";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isWindows, tempDir, tls } from "harness";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  createSecretKey,
  KeyObject,
  X509Certificate,
} from "node:crypto";
import { BlockList } from "node:net";
import type { ReadableStreamDefaultReader } from "node:stream/web";
import { deserialize as v8Deserialize, serialize as v8Serialize } from "node:v8";
import { markAsUncloneable, receiveMessageOnPort } from "node:worker_threads";
import { deflate } from "node:zlib";
import { join } from "path";

// Terminal object types that were never entered into the structured clone object
// reference pool, so duplicated references to them came back as distinct copies.
// `[label, make, expected constructor]`.
const identityCases: [string, () => object, Function][] = [
  ["Date", () => new Date(5), Date],
  ["RegExp", () => /abc/gi, RegExp],
  ["Error", () => new Error("boom"), Error],
  ["EvalError", () => new EvalError("boom"), EvalError],
  ["RangeError", () => new RangeError("boom"), RangeError],
  ["ReferenceError", () => new ReferenceError("boom"), ReferenceError],
  ["SyntaxError", () => new SyntaxError("boom"), SyntaxError],
  ["TypeError", () => new TypeError("boom"), TypeError],
  ["URIError", () => new URIError("boom"), URIError],
  ["DOMException", () => new DOMException("boom", "NotFoundError"), DOMException],
  ["Blob", () => new Blob(["hi"], { type: "text/plain" }), Blob],
  ["File", () => new File(["hi"], "a.txt", { type: "text/plain" }), File],
  ["X509Certificate", () => new X509Certificate(tls.cert), X509Certificate],
  ["secret KeyObject", () => createSecretKey(Buffer.from("0123456789abcdef")), KeyObject],
  ["public KeyObject", () => createPublicKey(tls.key), KeyObject],
  ["private KeyObject", () => createPrivateKey(tls.key), KeyObject],
];

function jscSerializeRoundtrip(value: any) {
  const serialized = serialize(value);
  const cloned = deserialize(serialized);
  return cloned;
}

// Cold variant: a brand-new Bun process per clone, so the deserialize happens in a
// completely fresh JSC VM (empty object pool, first-touch platform-object structures).
function jscSerializeRoundtripCrossProcessCold(original: any) {
  const serialized = serialize(original);

  const result = Bun.spawnSync({
    cmd: [
      bunExe(),
      "-e",
      `
    import {deserialize, serialize} from "bun:jsc";
    const serialized = deserialize(await Bun.stdin.bytes());
    const cloned = serialize(serialized);
    process.stdout.write(cloned);
    `,
    ],
    env: bunEnv,
    stdin: serialized as any,
    stdout: "pipe",
    stderr: "inherit",
  });
  return deserialize(result.stdout);
}

// Warm variant: one long-lived child process shared by every cross-process clone in the
// file, speaking a length-prefixed request/reply framing over stdin/stdout. Each value
// still crosses a real process boundary through bun:jsc serialize/deserialize.
const crossProcessChildScript = `
  import { deserialize, serialize } from "bun:jsc";
  let chunks = [];
  let total = 0;
  for await (const chunk of Bun.stdin.stream()) {
    chunks.push(Buffer.from(chunk));
    total += chunk.byteLength;
    while (total >= 4) {
      const buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const len = buf.readUInt32LE(0);
      if (total < 4 + len) {
        chunks = [buf];
        break;
      }
      const cloned = serialize(deserialize(buf.subarray(4, 4 + len)));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(cloned.byteLength, 0);
      process.stdout.write(header);
      process.stdout.write(cloned);
      chunks = [buf.subarray(4 + len)];
      total -= 4 + len;
    }
  }
`;

type CrossProcessChild = {
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  reader: ReadableStreamDefaultReader<Uint8Array>;
  chunks: Uint8Array[];
  total: number;
  stderr: Promise<string>;
};
let crossProcessChild: CrossProcessChild | null = null;

function spawnCrossProcessChild(): CrossProcessChild {
  const proc = Bun.spawn({
    cmd: [bunExe(), "-e", crossProcessChildScript],
    env: bunEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  return { proc, reader: proc.stdout.getReader(), chunks: [], total: 0, stderr: proc.stderr.text() };
}

afterAll(() => {
  crossProcessChild?.proc.kill();
  crossProcessChild = null;
});

async function jscSerializeRoundtripCrossProcess(original: any) {
  const serialized = serialize(original);
  // Respawned lazily after a crash so one failing test does not cascade into the rest.
  const child = (crossProcessChild ??= spawnCrossProcessChild());

  const header = Buffer.alloc(4);
  header.writeUInt32LE(serialized.byteLength, 0);
  child.proc.stdin.write(header);
  child.proc.stdin.write(serialized);
  child.proc.stdin.flush();

  async function readExactly(n: number): Promise<Buffer> {
    while (child.total < n) {
      const { done, value } = await child.reader.read();
      if (done) {
        crossProcessChild = null;
        const stderr = await child.stderr;
        await child.proc.exited;
        throw new Error(
          `cross-process serialize child exited (code ${child.proc.exitCode}, signal ${child.proc.signalCode})\n${stderr}`,
        );
      }
      // Copy: the stream may reuse its backing buffer across read() calls.
      child.chunks.push(value.slice());
      child.total += value.byteLength;
    }
    const buf =
      child.chunks.length === 1
        ? Buffer.from(child.chunks[0].buffer, child.chunks[0].byteOffset, child.chunks[0].byteLength)
        : Buffer.concat(child.chunks);
    child.chunks = [buf.subarray(n)];
    child.total -= n;
    // Copy so the returned bytes do not alias the shared accumulation buffer.
    return Buffer.from(buf.subarray(0, n));
  }

  const len = (await readExactly(4)).readUInt32LE(0);
  return deserialize(await readExactly(len));
}

for (const structuredCloneFn of [structuredClone, jscSerializeRoundtrip, jscSerializeRoundtripCrossProcess]) {
  describe(structuredCloneFn.name, () => {
    let primitives_tests = [
      { description: "primitive undefined", value: undefined },
      { description: "primitive null", value: null },
      { description: "primitive true", value: true },
      { description: "primitive false", value: false },
      { description: "primitive string, empty string", value: "" },
      { description: "primitive string, lone high surrogate", value: "\uD800" },
      { description: "primitive string, lone low surrogate", value: "\uDC00" },
      { description: "primitive string, NUL", value: "\u0000" },
      { description: "primitive string, astral character", value: "\uDBFF\uDFFD" },
      { description: "primitive number, 0.2", value: 0.2 },
      { description: "primitive number, 0", value: 0 },
      { description: "primitive number, -0", value: -0 },
      { description: "primitive number, NaN", value: NaN },
      { description: "primitive number, Infinity", value: Infinity },
      { description: "primitive number, -Infinity", value: -Infinity },
      { description: "primitive number, 9007199254740992", value: 9007199254740992 },
      { description: "primitive number, -9007199254740992", value: -9007199254740992 },
      { description: "primitive number, 9007199254740994", value: 9007199254740994 },
      { description: "primitive number, -9007199254740994", value: -9007199254740994 },
      { description: "primitive BigInt, 0n", value: 0n },
      { description: "primitive BigInt, -0n", value: -0n },
      { description: "primitive BigInt, -9007199254740994000n", value: -9007199254740994000n },
      {
        description: "primitive BigInt, -9007199254740994000900719925474099400090071992547409940009007199254740994000n",
        value: -9007199254740994000900719925474099400090071992547409940009007199254740994000n,
      },
    ];
    for (let { description, value } of primitives_tests) {
      test(description, async () => {
        const cloned = await structuredCloneFn(value);
        expect(cloned).toBe(value);
      });
    }

    test("Array with primitives", async () => {
      const input = [
        undefined,
        null,
        true,
        false,
        "",
        "\uD800",
        "\uDC00",
        "\u0000",
        "\uDBFF\uDFFD",
        0.2,
        0,
        -0,
        NaN,
        Infinity,
        -Infinity,
        9007199254740992,
        -9007199254740992,
        9007199254740994,
        -9007199254740994,
        -12n,
        -0n,
        0n,
      ];
      const cloned = await structuredCloneFn(input);
      expect(cloned).toBeInstanceOf(Array);
      expect(cloned).not.toBe(input);
      expect(cloned.length).toEqual(input.length);
      for (const x in input) {
        expect(cloned[x]).toBe(input[x]);
      }
    });
    test("Object with primitives", async () => {
      const input: any = {
        undefined: undefined,
        null: null,
        true: true,
        false: false,
        empty: "",
        "high surrogate": "\uD800",
        "low surrogate": "\uDC00",
        nul: "\u0000",
        astral: "\uDBFF\uDFFD",
        "0.2": 0.2,
        "0": 0,
        "-0": -0,
        NaN: NaN,
        Infinity: Infinity,
        "-Infinity": -Infinity,
        "9007199254740992": 9007199254740992,
        "-9007199254740992": -9007199254740992,
        "9007199254740994": 9007199254740994,
        "-9007199254740994": -9007199254740994,
        "-12n": -12n,
        "-0n": -0n,
        "0n": 0n,
      };
      const cloned = await structuredCloneFn(input);
      expect(cloned).toBeInstanceOf(Object);
      expect(cloned).not.toBeInstanceOf(Array);
      expect(cloned).not.toBe(input);
      for (const x in input) {
        expect(cloned[x]).toBe(input[x]);
      }
    });

    test("map", async () => {
      const input = new Map();
      input.set("a", 1);
      input.set("b", 2);
      input.set("c", 3);
      const cloned = await structuredCloneFn(input);
      expect(cloned).toBeInstanceOf(Map);
      expect(cloned).not.toBe(input);
      expect(cloned.size).toEqual(input.size);
      for (const [key, value] of input) {
        expect(cloned.get(key)).toBe(value);
      }
    });

    test("set", async () => {
      const input = new Set();
      input.add("a");
      input.add("b");
      input.add("c");
      const cloned = await structuredCloneFn(input);
      expect(cloned).toBeInstanceOf(Set);
      expect(cloned).not.toBe(input);
      expect(cloned.size).toEqual(input.size);
      for (const value of input) {
        expect(cloned.has(value)).toBe(true);
      }
    });

    // The cross-process transport only adds a process hop over the in-process byte round
    // trip; it is covered once for the whole matrix outside this loop instead of here.
    if (structuredCloneFn !== jscSerializeRoundtripCrossProcess) {
      // Two references to the same object must deserialize to the same object:
      // https://html.spec.whatwg.org/multipage/structured-data.html#structuredserializeinternal
      describe("duplicated references preserve identity", () => {
        test.each(identityCases)("%s", (_label, make, ctor) => {
          const value = make();
          const cloned = structuredCloneFn([value, value]);
          expect(cloned[0]).toBeInstanceOf(ctor);
          expect(cloned[0]).not.toBe(value);
          expect(cloned[0]).toBe(cloned[1]);
        });

        test("CryptoKey", async () => {
          const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
          const cloned = structuredCloneFn([key, key]);
          expect(cloned[0]).toBeInstanceOf(CryptoKey);
          expect(cloned[0]).not.toBe(key);
          expect(cloned[0]).toBe(cloned[1]);
        });

        test("same object reachable through object, array, Map, and Set paths", () => {
          const d = new Date(7);
          const e = new TypeError("boom");
          const cloned = structuredCloneFn({ a: { d, e }, b: [d, e], map: new Map([["d", d]]), set: new Set([e]) });
          expect(cloned.a.d).toBe(cloned.b[0] as Date);
          expect(cloned.a.e).toBe(cloned.b[1] as TypeError);
          expect(cloned.map.get("d")).toBe(cloned.a.d);
          expect(cloned.set.has(cloned.a.e)).toBe(true);
        });

        // Types that already preserved identity must keep doing so.
        test("control: already-pooled types", () => {
          const obj = { x: 1 };
          const arr = [1];
          const map = new Map();
          const set = new Set();
          const buffer = new ArrayBuffer(4);
          const view = new Uint8Array(buffer);
          const num = Object(1);
          const str = Object("s");
          const bool = Object(true);
          const bigint = Object(123n);
          const cloned = structuredCloneFn([
            [obj, obj],
            [arr, arr],
            [map, map],
            [set, set],
            [buffer, buffer],
            [view, view],
            [num, num],
            [str, str],
            [bool, bool],
            [bigint, bigint],
          ]);
          for (const [first, second] of cloned) {
            expect(first).toBe(second);
          }
        });
      });
    }

    describe("bun blobs work", () => {
      test("simple", async () => {
        const blob = new Blob(["hello"], { type: "application/octet-stream" });
        const cloned = await structuredCloneFn(blob);
        await compareBlobs(blob, cloned);
      });
      test("empty", async () => {
        const emptyBlob = new Blob([], { type: "" });
        const clonedEmpty = await structuredCloneFn(emptyBlob);
        await compareBlobs(emptyBlob, clonedEmpty);
      });
      test("empty with type", async () => {
        const emptyBlob = new Blob([], { type: "application/octet-stream" });
        const clonedEmpty = await structuredCloneFn(emptyBlob);
        await compareBlobs(emptyBlob, clonedEmpty);
      });
      test("unknown type", async () => {
        const blob = new Blob(["hello type"], { type: "this is type" });
        const cloned = await structuredCloneFn(blob);
        await compareBlobs(blob, cloned);
      });
      test("file from path", async () => {
        const blob = Bun.file(join(import.meta.dir, "example.txt"));
        const cloned = await structuredCloneFn(blob);
        expect(cloned.lastModified).toBe(blob.lastModified);
        expect(cloned.name).toBe(blob.name);
        expect(cloned.size).toBe(blob.size);
      });
      test("file from fd", async () => {
        const fd = openSync(join(import.meta.dir, "example.txt"), "r");
        const blob = Bun.file(fd);
        const cloned = await structuredCloneFn(blob);
        expect(cloned.lastModified).toBe(blob.lastModified);
        expect(cloned.name).toBe(blob.name);
        expect(cloned.size).toBe(blob.size);
      });
      describe("dom file", async () => {
        test("without lastModified", async () => {
          const file = new File(["hi"], "example.txt", { type: "text/plain" });
          expect(file.lastModified).toBeGreaterThan(0);
          expect(file.name).toBe("example.txt");
          expect(file.size).toBe(2);
          const cloned = await structuredCloneFn(file);
          expect(cloned.lastModified).toBe(file.lastModified);
          expect(cloned.name).toBe(file.name);
          expect(cloned.size).toBe(file.size);
        });
        test("with lastModified", async () => {
          const file = new File(["hi"], "example.txt", { type: "text/plain", lastModified: 123 });
          expect(file.lastModified).toBe(123);
          expect(file.name).toBe("example.txt");
          expect(file.size).toBe(2);
          const cloned = await structuredCloneFn(file);
          expect(cloned.lastModified).toBe(123);
          expect(cloned.name).toBe(file.name);
          expect(cloned.size).toBe(file.size);
        });
      });
      test("unpaired high surrogate (invalid utf-8)", async () => {
        const blob = createBlob(encode_cesu8([0xd800]));
        const cloned = await structuredCloneFn(blob);
        await compareBlobs(blob, cloned);
      });
      test("unpaired low surrogate (invalid utf-8)", async () => {
        const blob = createBlob(encode_cesu8([0xdc00]));
        const cloned = await structuredCloneFn(blob);
        await compareBlobs(blob, cloned);
      });
      test("paired surrogates (invalid utf-8)", async () => {
        const blob = createBlob(encode_cesu8([0xd800, 0xdc00]));
        const cloned = await structuredCloneFn(blob);
        await compareBlobs(blob, cloned);
      });
    });

    if (structuredCloneFn === structuredClone) {
      describe("net.BlockList works", () => {
        test("simple", () => {
          const net = require("node:net");
          const blocklist = new net.BlockList();
          blocklist.addAddress("123.123.123.123");
          const newlist = structuredCloneFn(blocklist);
          expect(newlist.check("123.123.123.123")).toBeTrue();
          expect(!newlist.check("123.123.123.124")).toBeTrue();
          newlist.addAddress("123.123.123.124");
          expect(blocklist.check("123.123.123.124")).toBeTrue();
          expect(newlist.check("123.123.123.124")).toBeTrue();
        });
      });

      describe("transferables", () => {
        test("ArrayBuffer", () => {
          const buffer = Uint8Array.from([1]).buffer;
          const cloned = structuredCloneFn(buffer, { transfer: [buffer] });
          expect(buffer.byteLength).toBe(0);
          expect(cloned.byteLength).toBe(1);
        });
        test("A detached ArrayBuffer cannot be transferred", () => {
          const buffer = new ArrayBuffer(2);
          structuredCloneFn(buffer, { transfer: [buffer] });
          expect(() => {
            structuredCloneFn(buffer, { transfer: [buffer] });
          }).toThrow(DOMException);
        });
        // https://html.spec.whatwg.org/multipage/structured-data.html#structuredserializewithtransfer
        // Serialization can run user code, so the transfer list is checked again after it
        // (step 5): a listed buffer that a getter detached is a DataCloneError. Bun checks the
        // whole list before it detaches anything, so the failed call also leaves `first`
        // intact (previously: TypeError, with `first` already detached). HTML detaches entry
        // by entry, so this is stricter. `second` is kept out of the value so the serializer
        // itself never sees it.
        test("a listed ArrayBuffer detached during serialization fails without detaching the others", () => {
          const first = new ArrayBuffer(8);
          const second = new ArrayBuffer(8);
          const value = {
            first,
            get detachSecond() {
              structuredCloneFn(second, { transfer: [second] });
              return 1;
            },
          };
          let error: unknown;
          try {
            structuredCloneFn(value, { transfer: [first, second] });
          } catch (e) {
            error = e;
          }
          expect(error).toBeInstanceOf(DOMException);
          expect({
            name: (error as DOMException).name,
            first: first.byteLength,
            second: second.byteLength,
          }).toEqual({ name: "DataCloneError", first: 8, second: 0 });
        });
        // Bun's native borrows call ArrayBuffer::pin(), which makes the buffer
        // non-detachable without setting the C-API lock flag. Transferring a
        // pinned buffer must copy via transferTo()'s copyTo() fallback, not
        // throw (see bindings.cpp JSC__JSValue__pinArrayBuffer). WebKit's own
        // structured clone throws.
        test("A Bun-pinned ArrayBuffer copies on transfer instead of detaching", async () => {
          const ab = new ArrayBuffer(64);
          new Uint8Array(ab).fill(42);
          const { promise, resolve, reject } = Promise.withResolvers<void>();
          // Starting the async deflate pins ab for the duration of the call.
          deflate(new Uint8Array(ab), e => (e ? reject(e) : resolve()));
          try {
            const clone = structuredCloneFn(ab, { transfer: [ab] });
            expect({
              cloneLength: clone.byteLength,
              origLength: ab.byteLength,
              sameObject: clone === ab,
              cloneFirst: new Uint8Array(clone)[0],
            }).toEqual({ cloneLength: 64, origLength: 64, sameObject: false, cloneFirst: 42 });
          } finally {
            await promise;
          }
          expect(ab.byteLength).toBe(64);
        });
        // WebAssembly.Memory buffers carry a non-undefined [[ArrayBufferDetachKey]]
        // and must be rejected from a transfer list (per HTML's
        // StructuredSerializeWithTransfer), unlike a Bun-pinned buffer above.
        test("A WebAssembly.Memory buffer is rejected from the transfer list", () => {
          const mem = new WebAssembly.Memory({ initial: 1 });
          const buf = mem.buffer;
          expect(() => structuredCloneFn(buf, { transfer: [buf] })).toThrow(TypeError);
          expect(buf.byteLength).toBe(65536);
        });
        // https://html.spec.whatwg.org/multipage/structured-data.html#structuredserializeinternal
        // Serializing (not transferring) a detached ArrayBuffer must throw a
        // "DataCloneError" DOMException, not a TypeError.
        test("Serializing a detached ArrayBuffer throws DataCloneError", () => {
          const buffer = new ArrayBuffer(8);
          structuredCloneFn(buffer, { transfer: [buffer] }); // detach it
          expect(buffer.byteLength).toBe(0);
          for (const value of [buffer, { buffer }, [buffer], new Map([["k", buffer]])]) {
            let error: unknown;
            try {
              structuredCloneFn(value);
            } catch (e) {
              error = e;
            }
            expect(error).toBeInstanceOf(DOMException);
            expect((error as DOMException).name).toBe("DataCloneError");
            expect((error as DOMException).code).toBe(DOMException.DATA_CLONE_ERR);
          }
        });
        test("Transferring a non-transferable platform object fails", () => {
          const blob = new Blob();
          expect(() => {
            // @ts-expect-error
            structuredCloneFn(blob, { transfer: [blob] });
          }).toThrow(DOMException);
        });
        // https://html.spec.whatwg.org/multipage/structured-data.html#dom-structuredclone
        // `transfer` is a WebIDL sequence<object>: it is converted (and may throw)
        // before anything is serialized, so a rejected call must not detach buffers.
        test("an invalid entry in transfer throws TypeError without detaching other entries", () => {
          const buffer = new ArrayBuffer(8);
          for (const entry of [null, undefined, 42, "x", true, Symbol("s"), 123n]) {
            expect(() => structuredCloneFn({ buffer }, { transfer: [buffer, entry as any] })).toThrow(TypeError);
            expect(buffer.byteLength).toBe(8);
          }
        });
        test("a transfer value that is not a sequence throws TypeError", () => {
          const buffer = new ArrayBuffer(8);
          for (const transfer of [5, "abc", {}, null, true]) {
            expect(() => structuredCloneFn({ buffer }, { transfer: transfer as any })).toThrow(TypeError);
            expect(buffer.byteLength).toBe(8);
          }
        });
        test("options that are not an object throw TypeError", () => {
          for (const options of [42, "x", true, Symbol("s")]) {
            expect(() => structuredCloneFn(1, options as any)).toThrow(TypeError);
          }
        });
        test("transfer accepts any iterable of transferables", () => {
          const buffer = new ArrayBuffer(8);
          const cloned = structuredCloneFn({ buffer }, { transfer: new Set([buffer]) as any });
          expect(cloned.buffer.byteLength).toBe(8);
          expect(buffer.byteLength).toBe(0);
        });
      });
    }
  });
}

async function compareBlobs(original: Blob, cloned: Blob) {
  expect(cloned).toBeInstanceOf(Blob);
  expect(cloned).not.toBe(original);
  expect(cloned.size).toBe(original.size);
  expect(cloned.type).toBe(original.type);
  const ab1 = await new Response(cloned).arrayBuffer();
  const ab2 = await new Response(original).arrayBuffer();
  expect(ab1.byteLength).toBe(ab2.byteLength);
  const ta1 = new Uint8Array(ab1);
  const ta2 = new Uint8Array(ab2);
  for (let i = 0; i < ta1.length; i++) {
    expect(ta1[i]).toBe(ta2[i]);
  }
}

function encode_cesu8(codeunits: number[]): number[] {
  // http://www.unicode.org/reports/tr26/ section 2.2
  // only the 3-byte form is supported
  const rv: number[] = [];
  codeunits.forEach(function (codeunit) {
    rv.push(b("11100000") + ((codeunit & b("1111000000000000")) >> 12));
    rv.push(b("10000000") + ((codeunit & b("0000111111000000")) >> 6));
    rv.push(b("10000000") + (codeunit & b("0000000000111111")));
  });
  return rv;
}

function b(s: string): number {
  return parseInt(s, 2);
}

function createBlob(arr: number[]): Blob {
  const buffer = new ArrayBuffer(arr.length);
  const view = new DataView(buffer);
  for (let i = 0; i < arr.length; i++) {
    view.setUint8(i, arr[i]);
  }

  return new Blob([view]);
}

describe("structuredClone with ArrayBuffer larger than serialization buffer capacity", () => {
  // The serialization buffer is a WTF::Vector<uint8_t> capped at 2GiB. Cloning an
  // ArrayBuffer at or above that size must throw DataCloneError instead of aborting.
  // SharedArrayBuffer shares its backing store (no serialization copy), so it
  // succeeds regardless of size. Run in a subprocess so the ~2GiB allocation
  // does not bloat the test runner.
  for (const [label, expr, expected] of [
    ["ArrayBuffer", "new ArrayBuffer(2 ** 31)", "DataCloneError"],
    ["resizable ArrayBuffer", "new ArrayBuffer(2 ** 31, { maxByteLength: 2 ** 31 + 1 })", "DataCloneError"],
    ["SharedArrayBuffer", "new SharedArrayBuffer(2 ** 31)", "SHARED"],
    ["growable SharedArrayBuffer", "new SharedArrayBuffer(2 ** 31, { maxByteLength: 2 ** 31 + 1 })", "SHARED"],
    ["Uint8Array", "new Uint8Array(2 ** 31)", "DataCloneError"],
  ] as const) {
    test(label, async () => {
      const script = `
        let buf;
        try {
          buf = ${expr};
        } catch {
          console.log("SKIP");
          process.exit(0);
        }
        try {
          const cloned = structuredClone(buf);
          console.log(cloned instanceof SharedArrayBuffer && cloned.byteLength === buf.byteLength ? "SHARED" : "UNEXPECTED_SUCCESS");
        } catch (e) {
          console.log(e.name);
        }
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect([expected, "SKIP"]).toContain(stdout.trim());
      expect(exitCode).toBe(0);
    });
  }

  // A large-but-under-2GiB ArrayBuffer nested inside an object/array fills the serialization
  // buffer to its reserved capacity; the subsequent terminator write then triggers vector
  // growth. The default 1.5x growth exceeds the 2GiB cap and would crash. These cases must
  // succeed and round-trip correctly since the total serialized size still fits under 2GiB.
  for (const [label, expr, check] of [
    ["ArrayBuffer in object", "{ h: new ArrayBuffer(size) }", "r.h.byteLength === size"],
    ["ArrayBuffer in array", "[new ArrayBuffer(size)]", "r[0].byteLength === size"],
    ["Uint8Array in object", "{ h: new Uint8Array(size) }", "r.h.byteLength === size"],
    ["nested ArrayBuffer", "{ a: { b: new ArrayBuffer(size) } }", "r.a.b.byteLength === size"],
    [
      "resizable ArrayBuffer in object",
      "{ h: new ArrayBuffer(size, { maxByteLength: size }) }",
      "r.h.byteLength === size",
    ],
  ] as const) {
    test(`${label} under 2GiB clones without crashing`, async () => {
      // The smallest size (plus margin) whose 1.5x serialization-buffer growth
      // exceeds the 2GiB cap (2**31 / 1.5 = ~1.43e9); peak child memory is ~3x.
      const script = `
        const size = 1_500_000_000;
        let v;
        try {
          v = ${expr};
        } catch {
          console.log("SKIP");
          process.exit(0);
        }
        const r = structuredClone(v);
        console.log((${check}) ? "OK" : "BAD_ROUNDTRIP");
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      // The host's OOM killer reclaiming the child on a small CI runner is not a
      // structuredClone failure; any other signal (SIGSEGV/SIGABRT/...) still is.
      if (proc.signalCode === "SIGKILL" && stdout === "") return;
      expect(["OK", "SKIP"]).toContain(stdout.trim());
      expect(proc.signalCode).toBe(null);
      expect(exitCode).toBe(0);
    });
  }
});

// A repeated object is serialized as an ObjectReferenceTag holding an index into the
// serializer's object pool. The deserializer must rebuild that pool entry-for-entry:
// any value it appends that the serializer did not record (BigInt primitives,
// CryptoKey, X509Certificate) shifts every later back-reference, and the index byte
// width depends on the pool size, so a big enough mismatch desyncs the whole stream.
for (const structuredCloneFn of [structuredClone, jscSerializeRoundtrip, jscSerializeRoundtripCrossProcess]) {
  describe(`${structuredCloneFn.name}: object pool back-references`, () => {
    test.each([
      ["heap BigInt", 1n],
      ["zero BigInt", 0n],
      ["200-bit BigInt", 2n ** 200n],
      ["BigInt object", Object(7n)],
    ])("a duplicated object after a %s keeps its identity", async (_name, bigint) => {
      const o = { x: 1 };
      const c = await structuredCloneFn([bigint, o, o]);
      expect(c[1]).toEqual({ x: 1 });
      expect(c[2]).toBe(c[1]);
    });

    test("a circular reference after a BigInt resolves to itself", async () => {
      const s: any = {};
      s.self = s;
      const d = await structuredCloneFn([1n, s]);
      expect(d[1].self).toBe(d[1]);
    });

    // https://github.com/oven-sh/bun/issues/16547
    test("a TypedArray and DataView sharing an ArrayBuffer, after a BigInt", async () => {
      const bf = new ArrayBuffer(128);
      const typed = new Int32Array(bf);
      typed[0] = 0x1234;
      const dataview = new DataView(bf);
      const c = await structuredCloneFn({ bigint: 123456789n, bf, typed, dataview });
      expect(c.bigint).toBe(123456789n);
      expect(c.typed).toBeInstanceOf(Int32Array);
      expect(c.typed[0]).toBe(0x1234);
      expect(c.typed.length).toBe(32);
      expect(c.typed.buffer).toBe(c.bf);
      expect(c.dataview.buffer).toBe(c.bf);
    });

    test("a duplicated BigInt object keeps its identity", async () => {
      const b = Object(5n);
      const c = await structuredCloneFn([b, b]);
      expect(c[0].valueOf()).toBe(5n);
      expect(c[1]).toBe(c[0]);
    });

    // Serializing a non-storable Bun cloneable (BlockList) for storage writes an
    // empty-object placeholder; the serializer must still record it in its pool.
    test("a duplicated object after a net.BlockList keeps its identity", async () => {
      const o = { x: 1 };
      const c = await structuredCloneFn([new BlockList(), o, o]);
      expect(c[1]).toEqual({ x: 1 });
      expect(c[2]).toBe(c[1]);
    });

    test("a back-reference past 255 interleaved BigInts", async () => {
      const o = { marker: "hello" };
      const input: unknown[] = [o];
      for (let i = 0; i < 300; i++) input.push((1n << 64n) + BigInt(i));
      input.push(o);
      const c = await structuredCloneFn(input);
      expect(c[300]).toBe((1n << 64n) + 299n);
      expect(c[301]).toEqual({ marker: "hello" });
      expect(c[301]).toBe(c[0]);
    });
  });
}

// CryptoKey and X509Certificate are the platform objects the deserializer appends to
// m_gcBuffer for GC protection without the serializer having recorded them. The cold
// cross-process variant is included so their first deserialize in a fresh VM stays covered.
for (const structuredCloneFn of [
  structuredClone,
  jscSerializeRoundtrip,
  jscSerializeRoundtripCrossProcess,
  jscSerializeRoundtripCrossProcessCold,
]) {
  describe(`${structuredCloneFn.name}: object pool back-references after platform objects`, () => {
    test("a duplicated object after a CryptoKey keeps its identity", async () => {
      const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt", "decrypt"]);
      const o = { x: 1 };
      const c = await structuredCloneFn([key, o, o]);
      expect(c[0]).toBeInstanceOf(CryptoKey);
      expect(c[1]).toEqual({ x: 1 });
      expect(c[2]).toBe(c[1]);
    });

    test("a duplicated object after an X509Certificate keeps its identity", async () => {
      const cert = new X509Certificate(tls.cert);
      const o = { x: 1 };
      const c = await structuredCloneFn([cert, o, o]);
      expect(c[0]).toBeInstanceOf(X509Certificate);
      expect((c[0] as X509Certificate).subject).toBe(cert.subject);
      expect(c[1]).toEqual({ x: 1 });
      expect(c[2]).toBe(c[1]);
    });
  });
}

describe("reference pool survives a process boundary", () => {
  // One cold subprocess hop covering the whole identity matrix, so every platform object
  // type (X509Certificate, KeyObjects, Blob, File, ...) is deserialized in a fresh VM.
  test("duplicated references preserve identity for every type", () => {
    const values = identityCases.map(([, make]) => make());
    const cloned = jscSerializeRoundtripCrossProcessCold(values.map(value => [value, value]));
    for (let i = 0; i < identityCases.length; i++) {
      expect(cloned[i][0]).toBeInstanceOf(identityCases[i][2]);
      expect(cloned[i][0]).toBe(cloned[i][1]);
    }
  });
});

// Version 13 payloads were written before Date, RegExp, Error, and the other terminal
// types were entered into the object reference pool. The deserializer must not pool
// them for version < 14 or its indices stop matching what the writer counted.
describe("deserializing a version 13 payload", () => {
  const version13 = (base64: string) => {
    const bytes = Buffer.from(base64, "base64");
    // Sanity: the first four bytes of a payload are its little-endian version.
    expect(bytes.readUint32LE(0)).toBe(13);
    return deserialize(bytes);
  };

  // serialize([new Date(5), { tag: "first" }, { tag: "second" }, <ref first>, <ref second>])
  // written by Bun 1.4.0. Pooling the Date unconditionally would shift the two
  // back-references onto the Date and `first`.
  test("back-references after a Date are not shifted by the version 14 behavior", () => {
    const cloned = version13(
      "DQAAAAEFAAAAAAAAAAsAAAAAAAAUQAEAAAACAwAAgHRhZxAFAACAZmlyc3T/////AgAAAAL+////ABAGAACAc2Vjb25k/////wMAAAATAQQAAAATAv////8=",
    );
    expect(cloned[0]).toBeInstanceOf(Date);
    expect(+cloned[0]).toBe(5);
    expect(cloned[1]).toEqual({ tag: "first" });
    expect(cloned[2]).toEqual({ tag: "second" });
    expect(cloned[3]).toBe(cloned[1]);
    expect(cloned[4]).toBe(cloned[2]);
  });

  // serialize([new Date(5), new Date(5)]) written by Bun 1.4.0. The identity relationship
  // was never in the version 13 payload, so it cannot be recovered.
  test("duplicated Date references in old payloads stay distinct", () => {
    const cloned = version13("DQAAAAECAAAAAAAAAAsAAAAAAAAUQAEAAAALAAAAAAAAFED/////");
    expect(cloned[0]).toBeInstanceOf(Date);
    expect(cloned[1]).toBeInstanceOf(Date);
    expect(+cloned[0]).toBe(5);
    expect(+cloned[1]).toBe(5);
    expect(cloned[0]).not.toBe(cloned[1]);
  });
});

async function describeKey(key: CryptoKey) {
  return {
    type: key.type,
    algorithm: key.algorithm,
    usages: key.usages,
    extractable: key.extractable,
    material: Buffer.from(await crypto.subtle.exportKey(key.type === "public" ? "spki" : "pkcs8", key)).toString("hex"),
  };
}

test("receiveMessageOnPort returns an X25519 CryptoKey", async () => {
  const { privateKey } = (await crypto.subtle.generateKey("X25519", true, ["deriveBits"])) as CryptoKeyPair;
  const { port1, port2 } = new MessageChannel();
  port1.postMessage(privateKey);
  expect(await describeKey(receiveMessageOnPort(port2)!.message)).toEqual(await describeKey(privateKey));
  port1.close();
});

// An OKP CryptoKey record has these fields, in order:
//   format version, CryptoKeyTag, record length, format version, key format, extractable,
//   usage count, usage tags, OKP, algorithm, curve, [key type], key size, key bytes.
// Only an X25519 record has the key type.
describe("X25519 CryptoKey records", () => {
  const compact = (spaced: string) => spaced.replaceAll(" ", "");
  const read = (spaced: string) => deserialize(Buffer.from(compact(spaced), "hex"));
  const written = (key: CryptoKey) => Buffer.from(serialize(key)).toString("hex");

  // The X25519 key pair from Node's test-webcrypto-derivebits-cfrg.js.
  const x25519Private = "c8838e76d057dfb7d8c95a69e138160add6373fd71a4d276bb56e3a81b64ff61";
  const x25519Public = "1cf2b1e6022ec537371ed7f53e54fa1154d83e98eb64ea51fae5b3307cfe9706";
  const importX25519 = () =>
    Promise.all([
      crypto.subtle.importKey(
        "pkcs8",
        Buffer.from(`302e020100300506032b656e04220420${x25519Private}`, "hex"),
        "X25519",
        true,
        ["deriveBits"],
      ),
      crypto.subtle.importKey(
        "spki",
        Buffer.from(`302a300506032b656e032100${x25519Public}`, "hex"),
        "X25519",
        true,
        [],
      ),
    ]);

  test("an X25519 record includes the key type", async () => {
    const [privateKey, publicKey] = await importX25519();
    const privateRecord = `0e000000 21 39000000 0e000000 02000000 01000000 01000000 05 05 17 00 01 20000000 ${x25519Private}`;
    const publicRecord = `0e000000 21 38000000 0e000000 02000000 01000000 00000000 05 17 00 00 20000000 ${x25519Public}`;

    expect(written(privateKey)).toBe(compact(privateRecord));
    expect(written(publicKey)).toBe(compact(publicRecord));
    expect(await describeKey(read(privateRecord))).toEqual(await describeKey(privateKey));
    expect(await describeKey(read(publicRecord))).toEqual(await describeKey(publicKey));
  });

  // No release could ever read these records.
  test("rejects the X25519 records without a key type that Bun 1.4.3 wrote", () => {
    const privateRecord = `0e000000 21 38000000 0e000000 02000000 01000000 01000000 05 05 17 00 20000000 ${x25519Private}`;
    const publicRecord = `0e000000 21 37000000 0e000000 02000000 01000000 00000000 05 17 00 20000000 ${x25519Public}`;

    expect(() => read(privateRecord)).toThrow(new TypeError("Unable to deserialize data."));
    expect(() => read(publicRecord)).toThrow(new TypeError("Unable to deserialize data."));
  });

  test.each([
    [
      "an X25519 key type that isn't public or private",
      `0e000000 21 38000000 0e000000 02000000 01000000 00000000 05 17 00 02 20000000 ${x25519Public}`,
    ],
    [
      "a 31-byte X25519 key",
      `0e000000 21 37000000 0e000000 02000000 01000000 00000000 05 17 00 00 1f000000 ${x25519Public.slice(2)}`,
    ],
    [
      "the X25519 algorithm with the Ed25519 curve",
      `0e000000 21 37000000 0e000000 02000000 01000000 00000000 05 17 01 20000000 ${x25519Public}`,
    ],
    [
      "the Ed25519 algorithm with the X25519 curve",
      `0e000000 21 38000000 0e000000 02000000 01000000 00000000 05 16 00 00 20000000 ${x25519Public}`,
    ],
    [
      "the AES-GCM algorithm in an OKP record",
      `0e000000 21 38000000 0e000000 02000000 01000000 00000000 05 09 00 00 20000000 ${x25519Public}`,
    ],
  ])("%s is rejected", (_what, malformed) => {
    expect(() => read(malformed)).toThrow(new TypeError("Unable to deserialize data."));
  });
});

// https://github.com/oven-sh/bun/issues/32981
// %Object.prototype% is an immutable prototype exotic object that the structured
// serialization spec carves out of the exotic-object rejection, so it clones to
// an empty plain object instead of throwing a DataCloneError.
describe("structuredClone(Object.prototype)", () => {
  test("clones to an empty plain object", () => {
    const cloned = structuredClone(Object.prototype);
    expect(cloned).toEqual({});
    expect(Object.keys(cloned)).toEqual([]);
    expect(cloned).not.toBe(Object.prototype);
    expect(Object.getPrototypeOf(cloned)).toBe(Object.prototype);
  });

  test("clones when nested inside another object", () => {
    const cloned = structuredClone({ a: Object.prototype, b: 1 });
    expect(cloned).toEqual({ a: {}, b: 1 });
    expect(cloned.a).not.toBe(Object.prototype);
  });

  test("bun:jsc serialize/deserialize round-trips it too", () => {
    const cloned = deserialize(serialize(Object.prototype));
    expect(cloned).toEqual({});
  });
});

describe("Error serialization semantics", () => {
  // .message uses OWN data descriptor (HTML spec / Node); .stack uses [[Get]].
  test("new Error() with no message clones without an own .message", () => {
    const cloned = structuredClone(new Error());
    expect(Object.hasOwn(cloned, "message")).toBe(false);
  });

  test("accessor .message is not serialized", () => {
    const e = new Error();
    Object.defineProperty(e, "message", { get: () => "from-getter" });
    const cloned = structuredClone(e);
    expect(Object.hasOwn(cloned, "message")).toBe(false);
  });

  test("inherited .message is not serialized", () => {
    class MyErr extends Error {}
    MyErr.prototype.message = "inherited";
    const cloned = structuredClone(new MyErr());
    expect(Object.hasOwn(cloned, "message")).toBe(false);
  });

  // The own data descriptor is ToString'd, not required to already be a string.
  test.each([
    [42, "42"],
    [null, "null"],
    [undefined, "undefined"],
    [{ toString: () => "obj" }, "obj"],
  ])("own data .message %p is coerced to %p", (value, expected) => {
    const e = new Error("original");
    e.message = value as any;
    expect(structuredClone(e).message).toBe(expected);
  });

  // A throwing coercion propagates the original error rather than dropping the
  // field. A Symbol message must not reach ErrorInstance's .line materialization.
  test("Symbol .message throws TypeError instead of crashing", () => {
    const e = new Error("original");
    e.message = Symbol("s") as any;
    expect(() => structuredClone(e)).toThrow(TypeError);
  });

  test("a throwing .message toString propagates the thrown error", () => {
    class MyDomainError extends Error {}
    const e = new Error("original");
    e.message = {
      toString() {
        throw new MyDomainError("nope");
      },
    } as any;
    expect(() => structuredClone(e)).toThrow(MyDomainError);
  });

  test("a throwing prepareStackTrace propagates the thrown error", () => {
    const original = Error.prepareStackTrace;
    Error.prepareStackTrace = () => {
      throw new Error("boom");
    };
    try {
      const e = new Error("payload");
      expect(() => structuredClone(e)).toThrow("boom");
    } finally {
      Error.prepareStackTrace = original;
    }
  });

  // An own accessor replaces the materialized .stack, so this exercises the
  // [[Get]] on .stack rather than prepareStackTrace. Node propagates it too.
  test("a throwing .stack getter propagates, like node", () => {
    class StackBoom extends Error {}
    const e = new Error("payload");
    Object.defineProperty(e, "stack", {
      get() {
        throw new StackBoom("boom");
      },
      configurable: true,
    });
    expect(() => structuredClone(e)).toThrow(StackBoom);
  });

  test("a custom Error.prepareStackTrace is serialized", () => {
    const original = Error.prepareStackTrace;
    Error.prepareStackTrace = () => "custom";
    try {
      expect(structuredClone(new Error("payload")).stack).toBe("custom");
    } finally {
      Error.prepareStackTrace = original;
    }
  });
});

describe("options.transfer iterator error propagation", () => {
  test("user-thrown error from Symbol.iterator propagates unchanged", () => {
    class MyDomainError extends Error {}
    const transfer = {
      [Symbol.iterator]() {
        throw new MyDomainError("bad state");
      },
    };
    let caught: unknown;
    try {
      structuredClone(1, { transfer } as any);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(MyDomainError);
    expect((caught as any).code).toBeUndefined();
  });

  test("non-object transfer still throws ERR_INVALID_ARG_TYPE", () => {
    expect(() => structuredClone(1, { transfer: 42 } as any)).toThrow(
      expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
    );
  });
});

// The transfer list is read through the iterator protocol. A Set iterator hands back plain
// {value, done} objects; a custom next() can return anything, including accessors, and those
// must still run in IteratorComplete, IteratorValue order.
describe("options.transfer iterator results", () => {
  test("a Set of buffers is transferred", () => {
    const a = new ArrayBuffer(4);
    const b = new ArrayBuffer(8);
    const cloned = structuredClone([a, b], { transfer: new Set([a, b]) } as any);
    expect({
      clonedLengths: cloned.map((x: ArrayBuffer) => x.byteLength),
      originalLengths: [a.byteLength, b.byteLength],
    }).toEqual({ clonedLengths: [4, 8], originalLengths: [0, 0] });
  });

  test("done and value accessors on a custom iterator result are honored", () => {
    const buffers = [new ArrayBuffer(4), new ArrayBuffer(8)];
    const reads: string[] = [];
    let i = 0;
    const transfer = {
      [Symbol.iterator]() {
        return {
          next() {
            const n = i++;
            return {
              get done() {
                reads.push(`done${n}`);
                return n >= buffers.length;
              },
              get value() {
                reads.push(`value${n}`);
                // IteratorStepValue: the value of a done result is never read.
                if (n >= buffers.length) throw new Error("value read on a done result");
                return buffers[n];
              },
            };
          },
        };
      },
    };
    const cloned = structuredClone(buffers, { transfer } as any);
    expect({
      clonedLengths: cloned.map((x: ArrayBuffer) => x.byteLength),
      originalLengths: buffers.map(x => x.byteLength),
      reads,
    }).toEqual({
      clonedLengths: [4, 8],
      originalLengths: [0, 0],
      reads: ["done0", "value0", "done1", "value1", "done2"],
    });
  });

  test("a {value, done} result given a done accessor afterwards uses the accessor", () => {
    const buffer = new ArrayBuffer(4);
    let i = 0;
    const transfer = {
      [Symbol.iterator]() {
        return {
          next() {
            const n = i++;
            const result = { value: buffer, done: false };
            Object.defineProperty(result, "done", { get: () => n >= 1 });
            return result;
          },
        };
      },
    };
    const cloned = structuredClone(buffer, { transfer } as any);
    expect([cloned.byteLength, buffer.byteLength]).toEqual([4, 0]);
  });
});

describe("truncated Set/Map payloads are rejected without hanging", () => {
  // Wire header + tag bytes derived from a real serialize() so a CurrentVersion
  // bump doesn't invalidate the crafted payloads.
  const setBytes = Array.from(new Uint8Array(serialize(new Set([1, 0]))));
  const mapBytes = Array.from(new Uint8Array(serialize(new Map([[1, 1]]))));
  // valid payloads end in NonSetPropertiesTag/NonMapPropertiesTag + 4x 0xFF
  const setBody = setBytes.slice(0, -5);
  const mapBody = mapBytes.slice(0, -5);

  const cases: [string, number[]][] = [
    ["Set truncated after one element", setBody.slice(0, -1)],
    ["Set truncated after two elements", setBody],
    ["Set truncated before any element", setBody.slice(0, -2)],
    ["Map truncated after key/value pair", mapBody],
    ["Map truncated after key only", mapBody.slice(0, -1)],
    ["Map truncated before any entry", mapBody.slice(0, -2)],
  ];

  test.concurrent.each([
    ["bun:jsc", `import {deserialize} from "bun:jsc"`],
    ["node:v8", `import {deserialize} from "node:v8"`],
  ])("%s deserialize rejects every truncation point", async (_api, importLine) => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `${importLine};
         for (const [name, bytes] of ${JSON.stringify(cases)}) {
           try {
             deserialize(new Uint8Array(bytes));
             console.log(name + ": RETURNED");
           } catch (e) {
             console.log(name + ": " + e.message);
           }
         }`,
      ],
      env: bunEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 4_000,
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.trim().split("\n"), stderr, signalCode: proc.signalCode, exitCode }).toEqual({
      stdout: cases.map(([name]) => name + ": Unable to deserialize data."),
      stderr: expect.any(String),
      signalCode: null,
      exitCode: 0,
    });
  });

  test("valid Set and Map payloads still round-trip", () => {
    expect(deserialize(serialize(new Set([1, 0])))).toEqual(new Set([1, 0]));
    expect(deserialize(serialize(new Map([[1, 1]])))).toEqual(new Map([[1, 1]]));
  });
});

// An X509Certificate record is [tag][u32 derLength][DER]. The serializer never writes
// derLength 0, but the reader used to accept it and return an X509Certificate with no
// certificate inside, a state `new X509Certificate()` cannot produce. Its .publicKey
// wrapped a null EVP_PKEY, and key.equals(key) crashed the process.
describe("X509Certificate records whose DER does not decode are rejected", () => {
  const cert = new X509Certificate(tls.cert);
  const der = cert.raw;
  // Wire header + tag bytes derived from a real serialize() so a CurrentVersion
  // bump doesn't invalidate the crafted payloads.
  const real = Buffer.from(serialize(cert));
  const headerAndTag = real.subarray(0, real.length - der.length - 4);
  const record = (derBytes: Uint8Array) => {
    const length = Buffer.alloc(4);
    length.writeUInt32LE(derBytes.length);
    return Buffer.concat([headerAndTag, length, derBytes]);
  };

  // Report only the class of a returned value: inspecting a certificate-less
  // X509Certificate is exactly what must not be possible.
  const outcome = (fn: (bytes: Buffer) => unknown, bytes: Buffer) => {
    try {
      return { returned: Object.prototype.toString.call(fn(bytes)) };
    } catch (e: any) {
      return { threw: `${e.name}: ${e.message}` };
    }
  };

  describe.each([
    ["bun:jsc deserialize", deserialize],
    ["v8.deserialize", v8Deserialize],
  ])("%s", (_api, fn) => {
    test.each([
      ["an empty DER", Buffer.alloc(0)],
      ["a DER that is not a certificate", Buffer.from([0xde, 0xad, 0xbe, 0xef])],
      ["a truncated certificate DER", der.subarray(0, der.length - 1)],
    ])("rejects %s", (_name, derBytes) => {
      expect(outcome(fn, record(derBytes))).toEqual({ threw: "TypeError: Unable to deserialize data." });
    });
  });

  test("the crashing input: no key reaches equals() from an empty-DER record", async () => {
    // A subprocess, because on a build that accepts the record equals() dies with a SEGV.
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import { deserialize } from "bun:jsc";
         import { deserialize as v8Deserialize } from "node:v8";
         for (const [name, fn] of [["bun:jsc", deserialize], ["node:v8", v8Deserialize]]) {
           try {
             const key = fn(new Uint8Array(${JSON.stringify([...record(Buffer.alloc(0))])})).publicKey;
             console.log(name + ": RETURNED " + key.equals(key));
           } catch (e) {
             console.log(name + ": " + e.message);
           }
         }`,
      ],
      env: bunEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect({ stdout: stdout.trim().split("\n"), stderr, signalCode: proc.signalCode, exitCode }).toEqual({
      stdout: ["bun:jsc: Unable to deserialize data.", "node:v8: Unable to deserialize data."],
      stderr: expect.any(String),
      signalCode: null,
      exitCode: 0,
    });
  });

  test("a real certificate rebuilt through record() still round-trips", () => {
    // Guards the record layout the crafted payloads assume.
    expect(record(der)).toEqual<Buffer>(real);
    const cloned = deserialize(record(der));
    expect(cloned).toBeInstanceOf(X509Certificate);
    expect(cloned.fingerprint256).toBe(cert.fingerprint256);
    expect(cloned.publicKey.equals(cert.publicKey)).toBe(true);
  });
});

describe("string constant pool entries survive GC during deserialization", () => {
  // A string that appears twice in one payload is materialized once and referenced by index the
  // second time. If the only object holding the first JSString drops it (here: a Map key that the
  // payload sets twice) and the heap is collected before the back-reference is read, the
  // deserializer must still hand back the original string.
  test("Map value re-set during serialization", () => {
    for (let iteration = 0; iteration < 1; iteration++) {
      const expected = "Expected result " + iteration;
      const map = new Map();
      map.set("free", expected);
      map.set("tmp", {
        get a() {
          map.delete("free");
          map.set("free", 0x1234);
          for (let i = 0; i < 0x10; i++) map.set("gc1_" + i, new ArrayBuffer(1024 * 1024 * 0x10));
          for (let i = 0; i < 0x800; i++) map.set("gc2_" + i, new Date());
          map.set("expected", expected);
          return 1;
        },
      });
      const result = structuredClone(map);
      expect(result.get("expected")).toBe(expected);
      expect(result.get("free")).toBe(0x1234);
      expect(result.get("tmp")).toEqual({ a: 1 });
    }
  });
});

// Files and other versions of Bun have these bytes. They are as Bun 1.4.4 writes and reads them.
describe("the bytes of serialize()", () => {
  const toHex = (value: unknown) => Buffer.from(serialize(value)).toString("hex");
  const fromHex = (hex: string) => deserialize(Buffer.from(hex.replaceAll(" ", ""), "hex"));
  const located = <T extends Error>(error: T) =>
    Object.assign(error, { stack: "s", line: 1, column: 2, sourceURL: "u" });
  const [date, regExp, boxed, view, blob] = [new Date(1), /a/, Object("a"), new Uint8Array(1), new Blob(["a"])];
  const [error, exception] = [located(new Error("m")), new DOMException("m", "AbortError")];
  const [map, set] = [new Map(), new Set()];
  map.set(map, map);
  set.add(set);
  class Point {
    x = 1;
    get y() {
      return 2;
    }
  }
  const shared = { s: 1 };
  const cyc: any = { n: 1 };
  cyc.self = cyc;
  const ab = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer;
  // What follows the version.
  const table: [() => unknown, string][] = [
    [() => undefined, "03"],
    [() => null, "04"],
    [() => true, "09"],
    [() => false, "08"],
    [() => 0, "06"],
    [() => 1, "07"],
    [() => -1, "05ffffffff"],
    [() => 2 ** 31, "0a000000000000e041"],
    [() => -0, "0a0000000000000080"],
    [() => 1.5, "0a000000000000f83f"],
    [() => NaN, "0a000000000000f87f"],
    [() => "", "11"],
    [() => "a", "100100008061"],
    [() => "é", "1001000080e9"],
    [() => "中", "10010000002d4e"],
    [() => 0n, "2f0000000000"],
    [() => -1n, "2f01010000000100000000000000"],
    [() => 2n ** 64n, "2f000200000000000000000000000100000000000000"],
    [() => ({}), "02ffffffff"],
    [() => [], "0100000000ffffffff"],
    [() => ({ a: 1, b: "a" }), "02010000806107010000806210feffffff00ffffffff"],
    [() => ({ 1: "x", 0: "y", z: 0 }), "0201000080301001000080790100008031100100008078010000807a06ffffffff"],
    [() => [1, 2], "01020000000000000007010000000502000000ffffffff"],
    [() => [1.5, , 2.5], "0103000000000000000a000000000000f83f020000000a0000000000000440ffffffff"],
    [() => [, "a", "a"], "0103000000010000001001000080610200000010feffffff00ffffffff"],
    [() => Object.assign([1], { p: 2 }), "01010000000000000007fdffffff01000080700502000000ffffffff"],
    [
      () => [{ a: 1 }, { a: 2 }],
      "01020000000000000002010000806107ffffffff0100000002feffffff000502000000ffffffffffffffff",
    ],
    [
      () =>
        new Map<unknown, unknown>([
          [1, "a"],
          ["a", {}],
        ]),
      "1e0710010000806110feffffff0002ffffffff1fffffffff",
    ],
    [() => new Set([1, "a"]), "1d0710010000806120ffffffff"],
    [() => Object.assign(new Map(), { p: 1 }), "1e1f010000807007ffffffff"],
    [() => new Date(1), "0b000000000000f03f"],
    [() => /a/giu, "12010000806103000080676975"],
    [() => Object(1), "1c000000000000f03f"],
    [() => Object(""), "1b"],
    [() => Object("a"), "1a0100008061"],
    [() => Object(true), "18"],
    [() => Object(false), "19"],
    [() => Object(5n), "3000010000000500000000000000"],
    [() => new Uint8Array([1, 2]).buffer, "1502000000000000000102"],
    [() => new ArrayBuffer(1, { maxByteLength: 2 }), "360100000000000000020000000000000000"],
    [() => new Uint8Array([1, 2]), "1602000000000000000002000000000000001502000000000000000102"],
    [() => new Float64Array([1]), "160900000000000000000800000000000000150800000000000000000000000000f03f"],
    [() => new DataView(new ArrayBuffer(4), 1, 2), "16000100000000000000020000000000000015040000000000000000000000"],
    [
      () => new Uint16Array(new ArrayBuffer(2, { maxByteLength: 4 })),
      "16050000000000000000ffffffffffffffff36020000000000000004000000000000000000",
    ],
    [() => new DOMException("m", "AbortError"), "33010000806d0a00008041626f72744572726f72"],
    [() => [shared, shared], "01020000000000000002010000807307ffffffff010000001301ffffffff"],
    [() => cyc, "02010000806e070400008073656c661300ffffffff"],
    [
      () => [new Uint8Array(ab, 0, 2), new Uint16Array(ab, 2, 1), ab],
      "0103000000000000001602000000000000000002000000000000001508000000000000000102030405060708010000001605020000000000000002000000000000001301020000001301ffffffff",
    ],
    [
      () => Object.assign(new RangeError("m"), { stack: "s", line: 1, column: 2, sourceURL: "u" }),
      "370200000000010000806d0100000002000000000000000100008075000000000100008073",
    ],
    [() => new Int8Array([-1]), "160100000000000000000100000000000000150100000000000000ff"],
    [() => new Uint8ClampedArray([1]), "16030000000000000000010000000000000015010000000000000001"],
    [() => new Int16Array([-2]), "160400000000000000000200000000000000150200000000000000feff"],
    [() => new Int32Array([-2]), "160600000000000000000400000000000000150400000000000000feffffff"],
    [() => new Uint32Array([1]), "16070000000000000000040000000000000015040000000000000001000000"],
    [() => new Float16Array([1]), "160c00000000000000000200000000000000150200000000000000003c"],
    [() => new Float32Array([1]), "1608000000000000000004000000000000001504000000000000000000803f"],
    [() => new BigInt64Array([-2n]), "160a00000000000000000800000000000000150800000000000000feffffffffffffff"],
    [() => new BigUint64Array([1n]), "160b000000000000000008000000000000001508000000000000000100000000000000"],
    [() => Buffer.from([1, 2]), "1602000000000000000002000000000000001502000000000000000102"],
    [() => new Uint8Array(0), "160200000000000000000000000000000000150000000000000000"],
    [() => new ArrayBuffer(0), "150000000000000000"],
    [
      () => new Uint8Array(new ArrayBuffer(4, { maxByteLength: 8 }), 1, 2),
      "160201000000000000000200000000000000360400000000000000080000000000000000000000",
    ],
    [
      () => new Uint8Array(new ArrayBuffer(4, { maxByteLength: 8 }), 1),
      "16020100000000000000ffffffffffffffff360400000000000000080000000000000000000000",
    ],
    [
      () => new DataView(new ArrayBuffer(1, { maxByteLength: 2 })),
      "16000000000000000000ffffffffffffffff360100000000000000020000000000000000",
    ],
    [() => located(new Error("m")), "370000000000010000806d0100000002000000000000000100008075000000000100008073"],
    [() => located(new EvalError("m")), "370100000000010000806d0100000002000000000000000100008075000000000100008073"],
    [
      () => located(new ReferenceError("m")),
      "370300000000010000806d0100000002000000000000000100008075000000000100008073",
    ],
    [() => located(new SyntaxError("m")), "370400000000010000806d0100000002000000000000000100008075000000000100008073"],
    [() => located(new TypeError("m")), "370500000000010000806d0100000002000000000000000100008075000000000100008073"],
    [() => located(new URIError("m")), "370600000000010000806d0100000002000000000000000100008075000000000100008073"],
    [() => located(new Error()), "3700010000000100000002000000000000000100008075000000000100008073"],
    [
      () => located(new Error("m", { cause: 1 })),
      "370000000000010000806d0100000002000000000000000100008075000000000100008073",
    ],
    [
      () => located(new AggregateError([1], "m")),
      "370000000000010000806d0100000002000000000000000100008075000000000100008073",
    ],
    [
      () => Object.assign(located(new Error("m")), { name: "TypeError" }),
      "370500000000010000806d0100000002000000000000000100008075000000000100008073",
    ],
    [
      () => Object.assign(located(new TypeError("m")), { name: "Mine", code: 1 }),
      "370000000000010000806d0100000002000000000000000100008075000000000100008073",
    ],
    [() => /a/dgimsuy, "120100008061070000806467696d737579"],
    [() => /[a]/v, "12030000805b615d0100008076"],
    [() => new RegExp(""), "1200000080feffffff00"],
    [() => new RegExp("中"), "12010000002d4e00000080"],
    [() => new Date(NaN), "0b000000000000f87f"],
    [() => new Date(-1), "0b000000000000f0bf"],
    [() => Infinity, "0a000000000000f07f"],
    [() => 2147483647, "05ffffff7f"],
    [() => -2147483648, "0500000080"],
    [() => Number.MIN_VALUE, "0a0100000000000000"],
    [() => Object(-0), "1c0000000000000080"],
    [() => Object(-(2n ** 64n)), "30010200000000000000000000000100000000000000"],
    [() => Object("中"), "1a010000002d4e"],
    [() => "\ud800", "100100000000d8"],
    [() => "\0", "100100008000"],
    [() => ({ 中: "中" }), "02010000002d4e10feffffff00ffffffff"],
    [() => ({ "": "" }), "020000008011ffffffff"],
    [() => ({ a: undefined, b: null }), "02010000806103010000806204ffffffff"],
    [
      () => ({ 4294967294: 1, 4294967295: 2 }),
      "020a00008034323934393637323934070a000080343239343936373239350502000000ffffffff",
    ],
    [
      () => ({
        get a() {
          return 1;
        },
      }),
      "02010000806107ffffffff",
    ],
    [() => ({ [Symbol.iterator]: 1, a: 2 }), "0201000080610502000000ffffffff"],
    [() => Object.defineProperty({ a: 1 }, "b", { value: 2 }), "02010000806107ffffffff"],
    [() => Object.assign(Object.create(null), { a: 1 }), "02010000806107ffffffff"],
    [() => Object.create({ a: 1 }), "02ffffffff"],
    [() => new Point(), "02010000807807ffffffff"],
    [() => new Array(3), "0103000000ffffffff"],
    [() => [undefined, null, true], "0103000000000000000301000000040200000009ffffffff"],
    [() => [[[]]], "0101000000000000000101000000000000000100000000ffffffffffffffffffffffff"],
    [() => Object.assign([], { 200000: 1 }), "01410d0300400d030007ffffffff"],
    [() => Object.assign([], { length: 200000 }), "01400d0300ffffffff"],
    [
      () => Object.assign([, 1], { a: "a", b: "b" }),
      "01020000000100000007fdffffff010000806110feffffff00010000806210feffffff01ffffffff",
    ],
    [() => Object.assign(new Set([1]), { p: 1 }), "1d0720010000807007ffffffff"],
    [() => new Set([{}, []]), "1d02ffffffff0100000000ffffffff20ffffffff"],
    [() => map, "1e130013001fffffffff"],
    [() => set, "1d130020ffffffff"],
    [() => new Map([[NaN, -0]]), "1e0a000000000000f87f0a00000000000000801fffffffff"],
    [() => [date, date], "0102000000000000000b000000000000f03f010000001301ffffffff"],
    [() => [regExp, regExp], "01020000000000000012010000806100000080010000001301ffffffff"],
    [() => [boxed, boxed], "0102000000000000001a0100008061010000001301ffffffff"],
    [
      () => [error, error],
      "010200000000000000370000000000010000806d0100000002000000000000000100008075000000000100008073010000001301ffffffff",
    ],
    [() => [exception, exception], "01020000000000000033010000806d0a00008041626f72744572726f72010000001301ffffffff"],
    [
      () => [blob, blob],
      "010200000000000000fe040000000000000000000000000001010000006100000000000000000000000000010000001301ffffffff",
    ],
    [
      () => [view, view],
      "01020000000000000016020000000000000000010000000000000015010000000000000000010000001302ffffffff",
    ],
    [
      () => [view, view.buffer],
      "01020000000000000016020000000000000000010000000000000015010000000000000000010000001301ffffffff",
    ],
    [
      () => [view.buffer, view],
      "01020000000000000015010000000000000000010000001602000000000000000001000000000000001301ffffffff",
    ],
    [
      () => [/a/, "a", { a: "a" }],
      "010300000000000000120100008061000000800100000010feffffff000200000002feffffff0010feffffff00ffffffffffffffff",
    ],
    [
      () => [located(new Error("s")), "s", "u"],
      "0103000000000000003700000000000100008073010000000200000000000000010000807500000000feffffff000100000010feffffff000200000010feffffff01ffffffff",
    ],
    [() => [new DOMException("a", "a"), "a"], "010200000000000000330100008061feffffff000100000010feffffff00ffffffff"],
    [() => [Object("a"), "a"], "0102000000000000001a01000080610100000010feffffff00ffffffff"],
    [() => new DOMException(), "3300000080050000804572726f72"],
    [() => new Blob([]), "fe040000000000000000000000000002000000000000000000"],
    [
      () => new Blob(["ab"], { type: "text/x" }),
      "fe04000000000000000006000000746578742f78010102000000616200000000000000000000000000",
    ],
    [() => new Blob(["abcd"]).slice(1, 3), "fe04000000000000000000000000000102000000626300000000000000000000000000"],
    [
      () => new File(["ab"], "n.txt", { lastModified: 5, type: "a/b" }),
      "fe04000000000000000003000000612f62010102000000616200000000010000000000001440050000006e2e747874",
    ],
    [() => new File([], "中", { lastModified: 0 }), "fe04000000000000000000000000000201000000000000000003000000e4b8ad"],
    [() => createSecretKey(Buffer.from([1, 2])), "fc02020000000102"],
    [() => new SharedArrayBuffer(2), "1502000000000000000000"],
    [() => new SharedArrayBuffer(1, { maxByteLength: 2 }), "360100000000000000020000000000000000"],
    [() => new Uint8Array(new SharedArrayBuffer(2)), "1602000000000000000002000000000000001502000000000000000000"],
    [() => new BlockList(), "02ffffffff"],
  ];
  const files: typeof table = [
    [
      () => Bun.file("/a/b.txt"),
      "fe04000000000000000018000000746578742f706c61696e3b636861727365743d7574662d380000ffffffffffff0f0001080000002f612f622e747874000000000000000000",
    ],
    [
      () => Bun.file("/a/b.txt").slice(1, 3),
      "fe04010000000000000018000000746578742f706c61696e3b636861727365743d7574662d380000020000000000000001080000002f612f622e747874000000000000000000",
    ],
    [
      () => Bun.file(1),
      "fe040000000000000000180000006170706c69636174696f6e2f6f637465742d73747265616d0000ffffffffffff0f000001000000000000000000000000",
    ],
  ];

  function expectBytes(value: unknown, hex: string) {
    expect(toHex(value)).toBe("0e000000" + hex);
    expect(toHex(fromHex("0e000000" + hex))).toBe("0e000000" + hex);
  }

  test.each([...table, ...(isWindows ? [] : files)].map(([make, hex]) => [hex, make] as const))("%s", (hex, make) =>
    expectBytes(make(), hex),
  );

  // Bun 1.4.4 reads this, and not what it writes itself.
  test("the index that is also the marker for named properties is a name", () => {
    expectBytes(Object.assign([], { 0xfffffffd: 1 }), "01fefffffffdffffff0a0000803432393439363732393307ffffffff");
  });

  test("an error without a stack", () => {
    expect(toHex(Object.assign(located(new Error("m")), { stack: undefined }))).toBe(
      "0e000000370000000000010000806d010000000200000000000000010000807501000000",
    );
  });

  test.each<[any, number, KeyUsage[], string]>([
    [
      { name: "HMAC", hash: "SHA-1" },
      2,
      ["sign", "verify"],
      "211a0000000e0000000200000001000000020000000203000200000007070e",
    ],
    [
      { name: "HMAC", hash: "SHA-224" },
      2,
      ["sign", "verify"],
      "211a0000000e0000000200000001000000020000000203000200000007070f",
    ],
    [
      { name: "HMAC", hash: "SHA-256" },
      2,
      ["sign", "verify"],
      "211a0000000e00000002000000010000000200000002030002000000070710",
    ],
    [
      { name: "HMAC", hash: "SHA-384" },
      2,
      ["sign", "verify"],
      "211a0000000e00000002000000010000000200000002030002000000070711",
    ],
    [
      { name: "HMAC", hash: "SHA-512" },
      2,
      ["sign", "verify"],
      "211a0000000e00000002000000010000000200000002030002000000070712",
    ],
    [
      { name: "HMAC", hash: "SHA3-256" },
      2,
      ["sign", "verify"],
      "211a0000000e00000002000000010000000200000002030002000000070718",
    ],
    [
      { name: "HMAC", hash: "SHA3-384" },
      2,
      ["sign", "verify"],
      "211a0000000e00000002000000010000000200000002030002000000070719",
    ],
    [
      { name: "HMAC", hash: "SHA3-512" },
      2,
      ["sign", "verify"],
      "211a0000000e0000000200000001000000020000000203000200000007071a",
    ],
    [
      "AES-CTR",
      16,
      ["encrypt"],
      "21270000000e0000000200000001000000010000000001061000000007070707070707070707070707070707",
    ],
    [
      "AES-CBC",
      24,
      ["decrypt"],
      "212f0000000e00000002000000010000000100000001010718000000070707070707070707070707070707070707070707070707",
    ],
    [
      "AES-GCM",
      32,
      ["encrypt", "decrypt", "wrapKey", "unwrapKey"],
      "213a0000000e000000020000000100000004000000000106070109200000000707070707070707070707070707070707070707070707070707070707070707",
    ],
    [
      "AES-CFB-8",
      16,
      ["encrypt"],
      "21270000000e00000002000000010000000100000000010a1000000007070707070707070707070707070707",
    ],
    [
      "AES-KW",
      16,
      ["wrapKey"],
      "21270000000e00000002000000010000000100000006010b1000000007070707070707070707070707070707",
    ],
    [
      "ChaCha20-Poly1305",
      32,
      ["encrypt"],
      "21370000000e00000002000000010000000100000000041b200000000707070707070707070707070707070707070707070707070707070707070707",
    ],
  ])("a secret CryptoKey for %j", async (algorithm, length, usages, hex) => {
    const format: any = algorithm === "ChaCha20-Poly1305" ? "raw-secret" : "raw";
    expectBytes(await crypto.subtle.importKey(format, Buffer.alloc(length, 7), algorithm, true, usages), hex);
  });

  // These are long, so it is their length and the start of their SHA-256.
  function expectDigest(value: unknown, digest: string) {
    const bytes = Buffer.from(serialize(value));
    expect(bytes.length + " " + createHash("sha256").update(bytes).digest("hex").slice(0, 32)).toBe(digest);
    expect(toHex(deserialize(bytes))).toBe(bytes.toString("hex"));
  }
  const pem = (name: string) => readFileSync(join(import.meta.dir, "../../node/test/fixtures/keys", name + ".pem"));
  const keyObject = (name: string) => (name.includes("private") ? createPrivateKey : createPublicKey)(pem(name));

  test.each<[string, any, any[], string]>([
    ["rsa_private", { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, ["sign"], "1225 2e07649167a2c121328215c395e43ca4"],
    ["rsa_public", { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, ["verify"], "301 e823cda43d053cbb2b14a4fe4c042bd9"],
    ["rsa_private", { name: "RSA-PSS", hash: "SHA-384" }, ["sign"], "1225 a24b75bdb0417620d72ec274c02415a8"],
    ["rsa_public", { name: "RSA-PSS", hash: "SHA-384" }, ["verify"], "301 4bf44482b2277b582409d2a3d407c6d1"],
    ["rsa_private", { name: "RSA-OAEP", hash: "SHA-1" }, ["unwrapKey"], "1225 5b2a8388b499906e0858fd22a133af20"],
    ["rsa_public", { name: "RSA-OAEP", hash: "SHA-1" }, ["wrapKey"], "301 d312590127322a848f4127f965e3d3bb"],
    ["ec_p256_private", { name: "ECDSA", namedCurve: "P-256" }, ["sign"], "180 fda7943a59b05b483198f63003bdfb4e"],
    ["ec_p256_public", { name: "ECDSA", namedCurve: "P-256" }, ["verify"], "107 f964d7f9522534249a6f89f6c0b9c61e"],
    [
      "ec_p384_private",
      { name: "ECDH", namedCurve: "P-384" },
      ["deriveKey", "deriveBits"],
      "228 ed75cd4c08106f156d7af32d177824f7",
    ],
    ["ec_p384_public", { name: "ECDH", namedCurve: "P-384" }, [], "138 e21d4a8261fc9205205de00f5503399f"],
    ["ec_p521_private", { name: "ECDSA", namedCurve: "P-521" }, ["sign"], "283 c32947e658ab4a660e67577c1565ae80"],
    ["ec_p521_public", { name: "ECDSA", namedCurve: "P-521" }, ["verify"], "175 9fc88e004ad104098ca2fa9192d93272"],
    ["ed25519_private", { name: "Ed25519" }, ["sign"], "97 38b7920fe360598db11445e309d36c5b"],
    ["ed25519_public", { name: "Ed25519" }, ["verify"], "65 edb4a98e5e265b7b496f7072a3fa93a3"],
    ["x25519_private", { name: "X25519" }, ["deriveBits"], "66 fd08bb058b8b654c5afe3cda186fc25e"],
    ["x25519_public", { name: "X25519" }, [], "65 7c6ceddf7f61315b3e11486923db44cd"],
    ["ml_dsa_44_private_seed_only", { name: "ML-DSA-44" }, ["sign"], "87 41062234401d83e2e65fa5314474f27c"],
    ["ml_dsa_44_public", { name: "ML-DSA-44" }, ["verify"], "1345 72f92a4e242a0b7a796c6cb59181449d"],
    ["ml_dsa_65_private_seed_only", { name: "ML-DSA-65" }, ["sign"], "87 2e29986bb580d9c10def83536abd9975"],
    ["ml_dsa_65_public", { name: "ML-DSA-65" }, ["verify"], "1985 bfa106763b2b0c24b7c86efa3f208e0b"],
    ["ml_dsa_87_private_seed_only", { name: "ML-DSA-87" }, ["sign"], "87 b46d9ce33cd71e792b00cae81604e339"],
    ["ml_dsa_87_public", { name: "ML-DSA-87" }, ["verify"], "2625 0becb9e3b6d2593bd2cd193a0bc4b76c"],
    [
      "ml_kem_768_private_seed_only",
      { name: "ML-KEM-768" },
      ["decapsulateKey"],
      "119 b6fcb4e1ab0313594349c41b76c24bf3",
    ],
    ["ml_kem_768_public", { name: "ML-KEM-768" }, ["encapsulateKey"], "1217 b7657c058f4e70fa7670ff41bb161eb2"],
    [
      "ml_kem_1024_private_seed_only",
      { name: "ML-KEM-1024" },
      ["decapsulateBits"],
      "119 bb71238b15b76bac94f96bb064c0dfa2",
    ],
    ["ml_kem_1024_public", { name: "ML-KEM-1024" }, ["encapsulateBits"], "1601 c35d80497458a1af55b5e8ac7ade07f2"],
  ])("%s as a CryptoKey for %j", async (name, algorithm, usages, digest) => {
    const type: any = name.includes("private") ? "pkcs8" : "spki";
    const der = keyObject(name).export({ format: "der", type });
    expectDigest(await crypto.subtle.importKey(type, der, algorithm, true, usages), digest);
  });

  test.each([
    ["rsa_private", "1722 fe6c60e7c9e7f83fdb5fc4a92b1379c0"],
    ["rsa_public", "465 4ed863a3179819d849dfc60672f1f8f7"],
    ["ec_p256_private", "255 8ede74b14406e8658795033fc2c7db07"],
    ["ec_p256_public", "192 bccf6f4fb3c7153aed0297326e87a139"],
    ["ec_p384_private", "320 5e8c7f1b76723f73d2a186cfea2e58e9"],
    ["ec_p384_public", "229 c29e027115adbf5559d7ea92317ca17b"],
    ["ec_p521_private", "398 b6832eb660dda9c9426e62e5a0b80a8a"],
    ["ec_p521_public", "282 b8a3d8952e2a282a1fdb096f9951bb2d"],
    ["ed25519_private", "133 585559283afee0be82e9b254568d3168"],
    ["ed25519_public", "127 bf1b7873c3c41b273b330bdac6549b6f"],
    ["x25519_private", "133 3421a37b980e094884a374a9782a80a5"],
    ["x25519_public", "127 34bd3a955836b072afa0992718aa98e7"],
    ["ml_dsa_44_private_seed_only", "142 138eccd4207b6e569b09d082d5091271"],
    ["ml_dsa_44_public", "1874 bf18907c746a85b558fb718724544158"],
    ["ml_dsa_65_private_seed_only", "142 bbcd64b5dcd03216830b38064ad76951"],
    ["ml_dsa_65_public", "2740 31dc4ff1690f4fa9b2fb89e43c115e2f"],
    ["ml_dsa_87_private_seed_only", "142 949108c6decd76e87a6271c3a4b0b0d4"],
    ["ml_dsa_87_public", "3609 a15c9dad386cb4f4f9b198ae3e784d17"],
    ["ml_kem_768_private_seed_only", "186 9b5954136193490550b923735c55b579"],
    ["ml_kem_768_public", "1700 0947496cab3063a5c7e10672484febab"],
    ["ml_kem_1024_private_seed_only", "186 2b7a870ba1f35baf6082fb34b4933c37"],
    ["ml_kem_1024_public", "2220 daa812ea45b2337f1ee29b88f0388c58"],
    ["dsa_private", "905 df3f66f219115610e8c37fc555e6d056"],
    ["dsa_public", "1212 ab3d19311dad078e78e4d5e90a6ea55b"],
  ])("%s as a KeyObject", (name, digest) => expectDigest(keyObject(name), digest));

  test("a certificate", () =>
    expectDigest(new X509Certificate(pem("agent1-cert")), "1013 76dab660be02132aa9a68ec7215f663f"));

  test.each<[unknown, string]>([
    [{ a: 1 }, "0e00000002010000806107ffffffff"],
    [
      Buffer.from([1, 2]),
      "ff42554e010e0000000102000000000000001602000000000000000002000000000000001502000000000000000102010000000101000000000000001302ffffffffffffffff",
    ],
    [
      { b: Buffer.from([1]), u: new Uint8Array([2]) },
      "ff42554e010e00000001020000000000000002010000806216020000000000000000010000000000000015010000000000000001010000807516020000000000000000010000000000000015010000000000000002ffffffff010000000101000000000000001303ffffffffffffffff",
    ],
  ])("node:v8 and %j", (value, hex) => {
    expect(v8Serialize(value).toString("hex")).toBe(hex);
    expect(v8Deserialize(Buffer.from(hex, "hex"))).toStrictEqual(value);
  });

  test.each<[string, unknown]>([
    ["0a 000000000000f03f", 1],
    ["05 01000000", 1],
    ["05 00000000", 0],
    ["10 01000000 6100", "a"],
    ["10 00000080", ""],
    ["02 01000000 6100 07 ffffffff", { a: 1 }],
    ["2f 00 01000000 0000000000000000", 0n],
    ["2f 01 00000000", 0n],
  ])("%s is another way to write %p", (hex, value) => {
    expect(fromHex("0e000000" + hex)).toStrictEqual(value);
  });

  test("every version up to 14 is read, with lengths of 32 bits before version 10", () => {
    for (let version = 0; version <= 14; version++) {
      const [head, high] = [version.toString(16).padStart(2, "0") + "000000", version < 10 ? "" : "00000000"];
      const buffer = `15 02000000${high} 0102`;
      expect(fromHex(`${head} 02 0100008061 07 ffffffff`)).toStrictEqual({ a: 1 });
      expect(fromHex(`${head} ${buffer}`)).toStrictEqual(new Uint8Array([1, 2]).buffer);
      expect(fromHex(`${head} 16 02 01000000${high} 01000000${high} ${buffer}`)).toStrictEqual(new Uint8Array([2]));
    }
    expect(() => fromHex("0f000000 06")).toThrow("Unable to deserialize data.");
  });

  test("every version of the record of a CryptoKey up to 2 is read", () => {
    const record = (version: number) =>
      `0e000000 21 1a000000 0e000000 0${version}000000 01000000 02000000 0203 00 02000000 0707 10`;
    for (const version of [0, 1, 2]) expect(toHex(fromHex(record(version)))).toBe(record(2).replaceAll(" ", ""));
    expect(() => fromHex(record(3))).toThrow("Unable to deserialize data.");
  });

  test.each([
    ["HKDF", "deriveKey", "04 04 14"],
    ["PBKDF2", "deriveBits", "05 04 15"],
  ])("a CryptoKey for %s is read", (name, usage, hex) => {
    const key = fromHex(`0e000000 21 19000000 0e000000 02000000 00000000 01000000 ${hex} 02000000 0707`);
    expect([key.algorithm, key.extractable, key.usages]).toEqual([{ name }, false, [usage]]);
  });

  test.each([
    [1, "", false, undefined],
    [2, "00000000 01 0000000000001440", true, undefined],
    [3, "00000000 01 0000000000001440 05000000 6e2e747874", true, "n.txt"],
  ])("version %d of the record of a Blob is read", async (version, end, isFile, name) => {
    const it = fromHex(`0e000000 fe 0${version} 0000000000000000 03000000 612f62 01 01 02000000 6162 ${end}`);
    expect([await it.text(), it.type, it instanceof File, it.name]).toEqual(["ab", "a/b", isFile, name]);
  });

  test("no other tag is read", () => {
    const written = new Set([...table.map(([, hex]) => parseInt(hex.slice(0, 2), 16)), 0x21, 0xfd]);
    expect([...written].sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 21, 22, 24, 25, 26, 27, 28, 29, 30, 33, 47, 48, 51, 54, 55, 252,
      253, 254,
    ]);
    for (let tag = 0; tag < 256; tag++) {
      if (written.has(tag)) continue;
      for (const rest of [0, 1, 255]) {
        const bytes = Buffer.concat([Buffer.from([14, 0, 0, 0, tag]), Buffer.alloc(64, rest)]);
        expect(() => deserialize(bytes)).toThrow("Unable to deserialize data.");
      }
    }
    expect(() => fromHex("0e000000 16 0d 0000000000000000 0000000000000000 15 0000000000000000")).toThrow();
    expect(() => fromHex("0e000000 37 07 01000000 00000000 00000000 01000000 01000000")).toThrow();
  });

  test.each([255, 256, 65536])("references among %d strings and objects", count => {
    const strings = Array.from({ length: count }, (_, i) => "s" + i);
    const objects = Array.from({ length: count - 1 }, () => ({}));
    const width = count <= 255 ? 1 : count <= 65535 ? 2 : 4;
    const last = Buffer.alloc(4);
    last.writeUInt32LE(count - 1);
    const end = last.toString("hex", 0, width) + "ffffffff";

    const withString = serialize([...strings, strings.at(-1)]);
    expect(Buffer.from(withString).toString("hex", withString.byteLength - 9 - width)).toBe("10feffffff" + end);
    expect(deserialize(withString).at(-1)).toBe(strings.at(-1));

    const withObject = serialize([...objects, objects.at(-1)]);
    expect(Buffer.from(withObject).toString("hex", withObject.byteLength - 5 - width)).toBe("13" + end);
    const clone = deserialize(withObject);
    expect(clone.at(-1)).toBe(clone.at(-2));
  });
});

describe("deserialize() of objects that no serializer writes", () => {
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const latin1 = (text: string) => [...u32(0x80000000 + text.length), ...Buffer.from(text, "latin1")];
  const utf16 = (text: string) => [...u32(text.length), ...Buffer.from(text, "utf16le")];
  const int = (n: number) => [5, ...u32(n)];
  const end = u32(0xffffffff);
  const object = (names: string[], encode = latin1) => [
    2,
    ...names.flatMap((it, i) => [...encode(it), ...int(i)]),
    ...end,
  ];
  const array = (items: number[][]) => [
    1,
    ...u32(items.length),
    ...items.flatMap((it, i) => [...u32(i), ...it]),
    ...end,
  ];
  const read = (value: number[]) => deserialize(new Uint8Array([...u32(14), ...value]));
  const expected = (names: string[]) => Object.entries(Object.fromEntries(names.map((it, i) => [it, i])));

  test.each([1, 7, 63, 129, 130])("%d names, with one of them twice or that of an element", count => {
    const names = Array.from({ length: count }, (_, i) => "n" + i);
    const lists = [
      names,
      names,
      names,
      [...names, names[0]],
      [...names.slice(1), names.at(-1)!],
      [...names, "3"],
      names,
    ];
    for (let round = 0; round < 2; round++) {
      for (const encode of [latin1, utf16]) {
        const clone = read(array(lists.map(it => object(it, encode))));
        expect(clone.map(Object.entries)).toEqual(lists.map(expected));
      }
    }
  });

  test("the tags that only a message between threads has", () => {
    for (let tag = 100; tag < 120; tag++) {
      for (const value of [
        [tag],
        [tag, ...u32(0), ...end],
        [tag, ...Array(40).fill(0)],
        [tag, 1, ...Array(40).fill(0)],
      ]) {
        for (const bytes of [
          value,
          array([value]),
          [2, ...latin1("a"), ...value, ...end],
          [29, ...value, 32, ...end],
        ]) {
          expect(() => read(bytes)).toThrow("Unable to deserialize data.");
        }
      }
    }
    expect(() => read([16, ...u32(0xfffffffc), ...u32(0)])).toThrow("Unable to deserialize data.");
  });

  test("more than 40001 arrays inside of each other", () => {
    const open = Buffer.from([1, ...u32(1), ...u32(0)]);
    const nested = (depth: number) =>
      Buffer.concat([
        Buffer.from(u32(14)),
        Buffer.alloc(depth * 9, open),
        Buffer.from([6]),
        Buffer.alloc(depth * 4, 255),
      ]);
    expect(deserialize(nested(40001))).toBeArray();
    expect(() => deserialize(nested(40002))).toThrow(RangeError);
  });

  test("many objects with the same long name of digits", () => {
    const rows = Array.from({ length: 8000 }, (_, i) => [
      2,
      ...u32(0xfffffffe),
      0,
      i > 254 ? [0] : [],
      6,
      latin1("u" + i),
      6,
      end,
    ]);
    const clone = deserialize(
      Buffer.concat([
        Buffer.from([...u32(14), 29, 16, ...u32(0x80000000 + 4_000_000)]),
        Buffer.alloc(4_000_000, "7"),
        Buffer.from([rows, 32, end].flat(3)),
      ]),
    );
    expect(clone.size).toBe(8001);
    expect(Object.keys([...clone][8000]).map(it => it.length)).toEqual([4_000_000, 5]);
  });

  test("a view that does not fit its buffer", () => {
    const u64 = (n: number) => [...u32(n), 0, 0, 0, 0];
    const view = (offset: number, length: number) => [22, 2, ...u64(offset), ...u64(length), 21, ...u64(4), 1, 2, 3, 4];
    expect(read(view(1, 3))).toEqual(new Uint8Array([2, 3, 4]));
    expect([read(view(1, 4)), read(view(5, 0)), read(view(0, 5))]).toEqual([null, null, null]);
  });

  test("every prefix of a value is refused", () => {
    const shared = { s: "text" };
    const value = [shared, { s: "text" }, shared, [1, 2.5], new Map([[shared, new Set(["text"])]]), new Date(1), 5n];
    const bytes = new Uint8Array(serialize(value));
    for (let length = 1; length < bytes.length; length++) {
      expect(() => deserialize(bytes.slice(0, length))).toThrow("Unable to deserialize data.");
    }
    expect(deserialize(bytes)).toEqual(value);
  });

  test.concurrent("the length of an array takes no memory that the bytes have no elements for", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const { deserialize } = require("bun:jsc");
         const end = [255, 255, 255, 255];
         const empty = Array(40).fill([1, 0, 0, 64, 0, ...end]).flat();
         const before = process.memoryUsage.rss();
         const one = deserialize(new Uint8Array([14, 0, 0, 0, 1, 255, 255, 255, 7, ...end]));
         const many = deserialize(new Uint8Array([14, 0, 0, 0, 29, ...empty, 32, ...end]));
         console.log(one.length, many.size, [...many][39].length, process.memoryUsage.rss() - before < ${isASAN || isDebug ? 300 : 100} * 1024 * 1024);`,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toBe("134217727 40 4194304 true\n");
    expect(await proc.exited).toBe(0);
  });
});

{
  const { port1, port2 } = new MessageChannel();
  afterAll(() => port1.close());
  const ways: [string, (value: any) => any][] = [
    ["structuredClone", structuredClone],
    ["serialize", jscSerializeRoundtrip],
    ["postMessage", value => (port1.postMessage(value), receiveMessageOnPort(port2 as any)!.message)],
    ["structuredClone in a getter", value => structuredClone(lazy("a", () => structuredClone(value))).a],
    ["after a getter", value => structuredClone(lazy("a", () => value)).a],
  ];
  function lazy(name: string, get: () => unknown, object = {}): any {
    return Object.defineProperty(object, name, { get, enumerable: true, configurable: true });
  }
  const withNames = (names: string[], first = 0) => Object.fromEntries(names.map((it, i) => [it, first + i]));
  const isPlain = (object: object) =>
    Object.getPrototypeOf(object) === Object.prototype &&
    Object.isExtensible(object) &&
    Object.values(Object.getOwnPropertyDescriptors(object)).every(
      it => it.writable && it.enumerable && it.configurable,
    );

  describe.each(ways)("%s", (way, clone) => {
    test("small values, again and again", () => {
      for (let length = 0; length < 100; length++) {
        const text = Buffer.alloc(length, "t").toString();
        const wide = Buffer.alloc(length & ~1, "中", "utf16le").toString("utf16le");
        const numbers = Array.from({ length: length >> 2 }, (_, i) => i - 3);
        const holes = [...numbers, , 1];
        for (const value of [
          text,
          wide,
          { text },
          { a: 1.5, text, b: null },
          { wide, c: undefined },
          { text: length % 7 ? text : {} },
          numbers,
          numbers.map(it => it + 0.5),
          holes,
          holes.map(it => it! + 0.5),
          Object.assign([...numbers], { text }),
        ]) {
          expect(clone(value)).toStrictEqual(value);
        }
      }
    });

    test("sizes that change from one value to the next", () => {
      for (const length of [240, 256, 4060, 4096, 4097, 300_000, 10, 8192, 70_000, 2047, 2048, 5000, 5000, 5000]) {
        const bytes = new Uint8Array(length).fill(length);
        const text = Buffer.alloc(length, "é", "latin1").toString("latin1");
        const ints = Array.from({ length: Math.min(length, 9000) >> 2 }, (_, i) => i);
        const value = [bytes, text, ints, ints.map(it => it + 0.5), ints.map(it => (it & 1 ? it : null)), bytes.buffer];
        for (const it of value) expect(clone(it)).toStrictEqual(it);
        const all = clone(value);
        expect(all).toStrictEqual(value);
        expect(all[0].buffer).toBe(all[5]);
      }
    });

    test("an object that what is inside of it refers to", () => {
      const make = (depth: number, parent: unknown): any => {
        const node = { before: depth, parent, children: [] as unknown[], map: new Map(), after: "x" };
        node.map.set(node, parent);
        if (depth) node.children.push(make(depth - 1, node), { depth, node });
        return node;
      };
      let node = clone(make(40, null));
      for (let depth = 40, parent = null; depth >= 0; depth--, parent = node, node = node.children[0]) {
        expect(Object.keys(node)).toEqual(["before", "parent", "children", "map", "after"]);
        expect([node.before, node.after, node.parent === parent, node.map.get(node) === parent]).toEqual([
          depth,
          "x",
          true,
          true,
        ]);
        if (depth) expect(node.children[1].node).toBe(node);
      }
    });

    test("a getter that changes what is still to be read", () => {
      const changes: [(it: any) => unknown, object][] = [
        [() => {}, { x: 1, y: 2 }],
        [it => delete it.x, { y: 2 }],
        [it => delete it.y, { x: 1 }],
        [it => (it.z = 3), { x: 1, y: 2 }],
        [it => ((it.x = 5), Bun.gc(true)), { x: 5, y: 2 }],
        [it => (delete it.x, (it.z = 3), (it.x = 6)), { x: 6, y: 2 }],
        [it => Object.defineProperty(it, "y", { get: () => 7 }), { x: 1, y: 7 }],
        [it => Object.defineProperty(it, "y", { enumerable: false }), { x: 1, y: 2 }],
        [it => (delete it.x, Object.setPrototypeOf(it, { x: 8 })), { y: 2 }],
        [it => [...Array(200).keys()].forEach(i => (it["n" + i] = i)), { x: 1, y: 2 }],
      ];
      for (const [change, rest] of [...changes, ...changes]) {
        const outer: any = { inner: null, x: 1, y: 2 };
        outer.inner = lazy("g", () => (change(outer), 0));
        expect(Object.entries(clone([{ inner: 0, x: 0, y: 0 }, outer])[1])).toEqual([
          ["inner", { g: 0 }],
          ...Object.entries(rest),
        ]);
      }
    });

    test("an object that changes from one clone to the next", () => {
      const dictionary: any = withNames(Array.from({ length: 140 }, (_, i) => "d" + i));
      const deleted: any = { a: 1, b: 2, c: 3 };
      delete deleted.b;
      for (const object of [dictionary, deleted, { e: 1 }, {}]) {
        for (let i = 0; i < 6; i++) {
          expect(Object.entries(clone(object))).toEqual(Object.entries(object));
          expect(Object.entries(clone([object])[0])).toEqual(Object.entries(object));
          if (i % 3 == 2) delete object[Object.keys(object)[0]];
          else object[i == 4 ? 0 : "added" + i] = { i };
        }
      }
      const marked = { marked: 1 };
      (clone(marked), clone(marked));
      markAsUncloneable(marked);
      for (let i = 0; i < 2; i++) expect(() => clone(marked)).toThrow("The object can not be cloned.");
    });

    test("objects whose properties are not in the order of their slots", () => {
      const make = (i: number) => {
        const object: any = { a: i, b: i + 1, c: i + 2 };
        delete object.a;
        object.d = { i };
        return object;
      };
      const values = [make(0), make(10), make(20)];
      for (let round = 0; round < 2; round++) {
        expect(clone(values).map(Object.entries)).toEqual(values.map(Object.entries));
        expect(values.map(it => Object.entries(clone(it)))).toEqual(values.map(Object.entries));
      }
    });

    test("small objects of simple values that have more than meets the eye", () => {
      class Private {
        #hidden = 0;
        id = 1;
        kind = "a";
      }
      const reused: any = { a: 1, b: 2, c: 3 };
      delete reused.a;
      reused.d = 4;
      const lacksLast: any = { a: 1, b: 2 };
      delete lacksLast.b;
      const emptied: any = { a: 1 };
      delete emptied.a;
      const cases: [object, unknown[][]][] = [
        [reused, Object.entries({ b: 2, c: 3, d: 4 })],
        [lacksLast, [["a", 1]]],
        [emptied, []],
        [new Private(), Object.entries({ id: 1, kind: "a" })],
        [{ [Symbol("first")]: 0, a: 1, b: "b" }, Object.entries({ a: 1, b: "b" })],
        [{ a: 1, b: "b", [Symbol("last")]: 0 }, Object.entries({ a: 1, b: "b" })],
        [Object.defineProperty({ a: 1, b: 2, c: 3 }, "b", { enumerable: false }), Object.entries({ a: 1, c: 3 })],
        [Object.defineProperty({}, "only", { value: 1 }), []],
        [{ 名前: "あ", "": null, é: -0 }, Object.entries({ 名前: "あ", "": null, é: -0 })],
      ];
      for (let round = 0; round < 3; round++) {
        for (const [object, entries] of cases) {
          const result = clone(object);
          expect(Reflect.ownKeys(result).map(key => [key, result[key]])).toEqual(entries);
        }
      }
      const marked = {};
      markAsUncloneable(marked);
      expect(() => clone(marked)).toThrow("The object can not be cloned.");
    });

    test("small objects of every length, with every kind of value at the end", () => {
      for (const last of [true, false, null, undefined, 0, 1, -7, 1.5, "", "x", "あ"]) {
        for (let length = 0; length < 100; length++) {
          const text = Buffer.alloc(length, "t").toString();
          for (const object of [{ text, last }, { [text]: last }]) {
            expect(Object.entries(clone(object))).toEqual(Object.entries(object));
          }
        }
      }
    });

    test("rows with many names of two kinds, and rows that only look alike", () => {
      const names = (prefix: string, length: number) => Array.from({ length }, (_, i) => prefix + i);
      const nested = Array.from({ length: 5 }, (_, row) =>
        Object.assign(withNames(names("outer", 130), row), { inner: withNames(names("inner", 140), -row) }),
      );
      const alike = Array.from({ length: 5 }, (_, row) => withNames(["id", "own" + row, ...names("n", 140)], row));
      for (const rows of [nested, alike]) {
        const result = clone(rows);
        expect(result.map(Object.keys)).toEqual(rows.map(Object.keys));
        expect(result).toEqual(rows);
        delete result[3][Object.keys(rows[3])[0]];
        result[3].added = true;
        expect(result.toSpliced(3, 1).map(Object.entries)).toEqual(rows.toSpliced(3, 1).map(Object.entries));
      }
    });

    test("what has been added to an earlier clone by the same name", () => {
      const add: ((it: any) => unknown)[] = [
        it => (it[Symbol("next")] = 1),
        it => Object.defineProperty(it, "next", { value: 1 }),
        it => lazy("next", () => 1, it),
      ];
      const earlier = add.map((add, i) => {
        const source = Object.create(null);
        source[way + i] = 1;
        const first = clone(source);
        add(first);
        source.next = 2;
        const result = clone(source);
        expect(Reflect.ownKeys(result)).toEqual([way + i, "next"]);
        expect([result.next, isPlain(result)]).toEqual([2, true]);
        return first;
      });
      expect(earlier).toHaveLength(3);
    });

    test("objects among many properties that were added one by one", () => {
      const object: any = {};
      for (let i = 0; i < 12; i++) object["o" + i] = i < 8 ? i : { i };
      const result = clone(object);
      expect(result).toEqual(object);
      expect(result.o11).not.toBe(object.o11);
    });

    test("rows that start alike", () => {
      const shapes = [
        ["t", "a", "b"],
        ["t", "c", "b"],
        ["t", "a"],
        ["t", "a", "b", "d"],
        ["t", "c", "e"],
        ["t"],
        ["t", "x", "e"],
      ];
      const rows = Array.from({ length: 120 }, (_, i) => withNames(shapes[(i * i + (i >> 3)) % shapes.length], i));
      for (let round = 0; round < 3; round++) expect(clone(rows).map(Object.entries)).toEqual(rows.map(Object.entries));
    });

    test("a row that starts like one, and ends like another", () => {
      const rows = ["tab", "tab", "tab", "tce", "tce", "tce", "tcb"].map(names => withNames([...names]));
      expect(clone(rows).map(Object.entries)).toEqual(rows.map(Object.entries));
    });

    test.each([0, 1, 14, 15, 16, 17, 40])("a row that something %d levels below refers to", depth => {
      const row: any = { id: 3, below: null, last: 7 };
      row.below = row;
      for (let i = 0; i < depth; i++) row.below = [row.below];
      const result = clone([0, 1, 2].map(id => ({ id, below: null, last: 7 })).concat(row))[3];
      let below = result.below;
      for (let i = 0; i < depth; i++) below = below[0];
      expect(below).toBe(result);
      expect(Object.keys(result)).toEqual(["id", "below", "last"]);
    });

    test("a key of a Map with many levels", () => {
      let key: unknown = 1;
      for (let i = 0; i < 40; i++) key = [key];
      const map = new Map<unknown, unknown>([[key, { value: 1 }]]).set(2, key);
      const result = clone(map);
      expect(result).toEqual(map);
      expect(result.get(2)).toBe(result.keys().next().value);
    });

    test("strings in the memory of some that a getter has freed", () => {
      const fresh = (text: string) => Buffer.from(text).toString("latin1");
      const atoms = withNames(Array.from({ length: 20 }, (_, i) => "was an atom " + (10 + i)));
      const before = Object.keys(atoms).map(fresh);
      const after: string[] = [];
      const free = () => {
        before.forEach(it => atoms[it]);
        Bun.gc(true);
        for (let i = 0; i < 200; i++) after.push(fresh("is another " + (100 + i)));
        return 0;
      };
      const whole = fresh(Buffer.alloc(400, "0123456789").toString());
      const long = (i: number) => whole.slice(i, 300 + i);
      const made = [0, 1, 2, 3].map(i => lazy("g", () => (Bun.gc(true), long(i))));
      const result = clone([before, lazy("g", free), after, made]);
      expect(result).toEqual([before, { g: 0 }, after, [0, 1, 2, 3].map(i => ({ g: long(i) }))]);
    });

    test("objects in the memory of some that an earlier getter has made", () => {
      const make = (i: number) => Array.from({ length: 30 }, (_, j) => ({ i, j }));
      const result = clone([0, 1, 2, 3].map(i => lazy("g", () => (Bun.gc(true), make(i)))));
      expect(result).toEqual([0, 1, 2, 3].map(i => ({ g: make(i) })));
    });

    test.each([0, 10, 20])("a getter that asks a typed array for its buffer, after %d objects", count => {
      const view = new Uint8Array([1, 2, 3]);
      const objects = Array.from({ length: 10 }, () => ({}));
      const before = [...objects, ...objects].slice(0, count);
      const result = clone([before, view, lazy("buffer", () => view.buffer), view]);
      expect(result[2].buffer).toBe(result[1].buffer);
      expect(result[3]).toBe(result[1]);
      expect(result[1]).toEqual(view);
    });

    test("a getter deep in a key that deletes its entry", () => {
      const map = new Map<unknown, unknown>();
      let key: unknown = lazy("g", () => {
        map.delete(key);
        Bun.gc(true);
        return Array.from({ length: 200 }, (_, other) => new Map([[0, { other }]]).values().next().value).length;
      });
      for (let i = 0; i < 40; i++) key = [key];
      (() => map.set(key, { value: 1 }).set("next", 2))();
      expect([...clone(map).values()]).toEqual([{ value: 1 }, 2]);
    });

    test("a getter that changes the Map that it is in", () => {
      const map = new Map<unknown, unknown>([[1, 1]]);
      const change = () => {
        map.delete(3);
        for (let i = 10; i < 40; i++) map.set(i, i);
        return 0;
      };
      map.set(2, lazy("g", change)).set(3, 3).set(4, 4);
      expect([...clone(map).keys()]).toEqual([...map.keys()]);
    });

    test("collections with names in one another", () => {
      const kinds = [() => [1], () => new Map([[1, 2]]), () => new Set([1]), () => []];
      let value: any = 0;
      for (let i = 0; i < 60; i++) {
        const unnamed = Object.defineProperty([i], "hidden", { value: 1 });
        value = Object.assign(kinds[i % 4](), { ["a" + i]: i, unnamed, inner: value, same: i, ["z" + (i % 7)]: -i });
      }
      expect(() => clone([value, Object.assign([], { a: Object.assign([], { b: () => {} }) })])).toThrow();
      let result = clone(value);
      for (; value; value = value.inner, result = result.inner) {
        expect(Object.entries({ ...result, inner: 0 })).toEqual(Object.entries({ ...value, inner: 0 }));
      }
      expect(result).toBe(0);
    });

    test("a getter that changes the names of the array that it is in", () => {
      const array: any = [1];
      const change = () => {
        delete array.gone;
        array.changed = Object.assign([2], { x: 3 });
        array.added = 4;
        return Object.assign([5], { y: 6 });
      };
      Object.assign(lazy("g", change, array), { gone: 1, changed: 1, kept: 7 });
      const result = clone({ array, after: 8 });
      expect(Object.keys(result.array)).toEqual(["0", "g", "changed", "kept"]);
      expect([result.array.g.y, result.array.changed.x, result.array.kept, result.after]).toEqual([6, 3, 7, 8]);
    });

    test("names that objects share when they are filled one by one", () => {
      const make = (i: number) => {
        const object: any = { 0: i, 7: "same", same: i, "\u4e2d": i, "": i, "007": i, 4294967295: i };
        return Object.assign(object, { self: object, last: "self" });
      };
      const value = [
        "last",
        "\u4e2d",
        ...Array.from({ length: 300 }, (_, i) => Object.assign(make(i), { ["n" + i]: i })),
      ];
      const result = clone(value);
      expect(result).toEqual(value);
      expect(result.slice(2).map((it: any) => Object.keys(it))).toEqual(value.slice(2).map(it => Object.keys(it)));
      expect(result.slice(2).every((it: any) => it.self === it)).toBe(true);
    });

    test("the last indices of an array", () => {
      const array: unknown[] = [, 2];
      array[0xfffffffc] = "w";
      array[0xfffffffd] = "x";
      array[0xfffffffe] = { y: 1 };
      const result = clone(array);
      expect(result.length).toBe(0xffffffff);
      expect(Object.entries(result)).toEqual(Object.entries(array));
    });

    test("many elements that are far apart", () => {
      const array: unknown[] = [];
      for (let i = 0; i < (isDebug ? 5000 : 30_000); i++) array[i * 100_000] = i % 1000 ? i : { i };
      expect(Object.entries(clone(array))).toEqual(Object.entries(array));
    });

    test("a getter that changes the elements that are far ahead", () => {
      const array: unknown[] = [];
      for (let i = 1; i <= 100; i++) array[i * 1_000_000] = i;
      const inner: unknown[] = [];
      for (let i = 1; i <= 40; i++) inner[i * 500_000] = { 7: i };
      array[30_000_000] = inner;
      array[50_000_000] = lazy("g", () => {
        delete array[60_000_000];
        array[50_000_002] = array[100_000_001] = "added";
        for (let i = 51; i < 100; i++) array[i * 1_000_000 + 7] = "added";
        return 0;
      });
      const result = clone(array);
      expect(result.length).toBe(100_000_001);
      expect(Object.keys(result)).toEqual(Object.keys(array).slice(0, -1));
      expect(Object.entries(result[30_000_000])).toEqual(Object.entries(inner));
    });

    test("holes between elements of which every other one has a getter", () => {
      const array: unknown[] = [];
      for (let i = 0; i < (isDebug ? 5000 : 30_000); i++) array[200_000 + i * 20] = i % 2 ? i : lazy("g", () => i);
      expect(Object.keys(clone(array))).toEqual(Object.keys(array));
    });

    test.each([65_534, 65_535, 65_536, 131_071, 131_072])("arrays of %d elements, written in parts", length => {
      const ints = Array.from({ length }, (_, i) => i);
      const named = Object.assign([...ints], { name: 1 });
      const cells: unknown[] = ints.map(it => (it % 65_535 ? it + 0.5 : "s"));
      for (const it of [ints, named, cells]) expect(Bun.deepEquals(clone(it), it, true)).toBe(true);
      const growing: unknown[] = [lazy("g", () => growing.push(1, 2, 3)), ...ints];
      expect(clone(growing).length).toBe(length + 1);
    });

    test("every NaN arrives as the same", () => {
      const zero = performance.now() * 0;
      const bits = (it: number) => `${it} ${new BigUint64Array(new Float64Array([it]).buffer)[0].toString(16)}`;
      const places: [(nan: number) => unknown, (result: any) => number][] = [
        [nan => nan, it => it],
        [nan => [nan], it => it[0]],
        [nan => [1.5, null, nan], it => it[2]],
        [nan => [, nan], it => it[1]],
        [nan => ["a", nan], it => it[1]],
        [nan => [[nan]], it => it[0][0]],
        [nan => Array(3000).fill(nan), it => it[2999]],
        [nan => ({ nan }), it => it.nan],
        [nan => ({ nan, other: {} }), it => it.nan],
        [nan => [{ nan }, { nan }], it => it[1].nan],
        [nan => ({ 0: nan }), it => it[0]],
        [nan => new Map([[1, nan]]), it => it.get(1)],
        [nan => Object(nan), it => it.valueOf()],
      ];
      for (const nan of [zero / zero, -(zero / zero)]) {
        for (let round = 0; round < 2; round++) {
          expect(places.map(([make, get]) => bits(get(clone(make(nan)))))).toEqual(
            places.map(() => "NaN 7ff8000000000000"),
          );
        }
      }
    });

    test("the position of an error, if it is out of range", () => {
      const positions = [-1, -0.5, 1.9, 2 ** 31, 2 ** 32 - 1, 2 ** 32, 2 ** 32 + 5, 1e300, Infinity, -Infinity, NaN];
      const errors = positions.map(it => Object.assign(new Error(), { line: it, column: it }));
      const max = 2 ** 32 - 1;
      const expected = [0, 0, 1, 2 ** 31, max, max, max, max, max, 0, 0];
      expect(clone(errors).map((it: any) => [it.line, it.column])).toEqual(expected.map(it => [it, it]));
    });
  });

  describe.each(ways.slice(0, 3))("%s", (_, clone) => {
    test.each([1, 7, 63, 130])("objects with the same %d names share nothing", count => {
      const names = Array.from({ length: count }, (_, i) => "p" + i);
      const changes: ((it: any) => unknown)[] = [
        it => (it.added = 1),
        it => delete it[names[0]],
        it => delete it[names.at(-1)!],
        it => Object.freeze(it),
        it => Object.create(it),
        it => Object.setPrototypeOf(it, null),
        it => Object.defineProperty(it, names[0], { get: () => 1 }),
        it => (it[0] = 1),
        it => names.forEach(name => delete it[name]),
        () => Bun.gc(false),
        () => Bun.gc(true),
      ];
      const untouched: [object, object][] = [];
      for (const [i, change] of changes.entries()) {
        const source = [withNames(names, i), withNames(names, i + 1), withNames(names, i + 2)];
        const [a, b, c] = clone(source);
        const d = clone(source[0]);
        change(b);
        change(clone(source[0]));
        untouched.push([a, source[0]], [c, source[2]], [d, source[0]]);
      }
      for (const [actual, source] of untouched) {
        expect(Object.entries(actual)).toEqual(Object.entries(source));
        expect(isPlain(actual)).toBe(true);
      }
    });

    test("names that are alike", () => {
      const long = Buffer.alloc(160, "0123456789abcdef").toString();
      const names = [11, 12, 13, 15, 16, 17, 63, 64, 65, 127, 128, 129, 160].map(
        length => "_" + long.slice(0, length - 1),
      );
      names.push("", "a", "a\0", "\0a", "é", "中", "中\0", "\ud800", "__proto__", "01", "-1", "4294967295");
      const values = names.flatMap(a => names.map(b => withNames([a, b, a + "x", "z"])));
      for (let round = 0; round < 2; round++) {
        expect(clone(values).map(Object.entries)).toEqual(values.map(Object.entries));
        for (const value of values.slice(0, 80)) {
          clone(value);
          expect(Object.entries(clone(value))).toEqual(Object.entries(value));
        }
      }
    });

    test("a name that has been a value", () => {
      for (const length of [1, 2, 11, 12, 13, 16, 17, 128, 129, 255, 256, 300]) {
        for (const text of [Buffer.alloc(length, "n").toString(), "中" + Buffer.alloc(length - 1, "n")]) {
          const value = [lazy("g", () => 0), text, { [text]: text }, { [text]: 1, other: 2 }, { [text]: 3 }];
          expect(clone(value)).toEqual([{ g: 0 }, ...value.slice(1)]);
        }
      }
    });

    test("many arrays with the same long name", () => {
      const name = Buffer.alloc(8_000_000, "n").toString();
      // Assertions read all of the name.
      const length = isDebug ? 100 : 10_000;
      const result = clone(Array.from({ length }, (_, i) => Object.assign([], { [name]: i })));
      expect(result.at(-1)[name]).toBe(length - 1);
    });

    test("many errors with the same long name", () => {
      const name = Buffer.alloc(16_000_000, "中", "utf16le").toString("utf16le");
      const result = clone(Array.from({ length: 2000 }, () => Object.assign(new TypeError(), { stack: "", name })));
      expect(result[1999].name).toBe("Error");
    });

    test("equal parts of a long string arrive as one", () => {
      const whole = Buffer.alloc(300_000, "0123456789").toString();
      const extraMemory = () => (Bun.gc(true), heapStats().extraMemorySize);
      const rows = Array.from({ length: 300 }, (_, i) => ({ text: whole.slice(i * 10, i * 10 + 250_000), other: {} }));
      for (const value of [rows, [lazy("g", () => 0), ...rows]]) {
        const before = extraMemory();
        const result = clone(value);
        expect(extraMemory() - before).toBeLessThan(10_000_000);
        expect(result.at(-1).text).toBe(rows[0].text);
      }
    });

    test("long strings that come again", () => {
      const own = Buffer.alloc(300, "o").toString();
      const atom = Object.keys({ [Buffer.alloc(300, "a").toString()]: 1 })[0];
      const part = (letter: string) => Buffer.alloc(400, letter).toString().slice(1, 301);
      const strings = [own, atom, part("p"), part("q"), part("p"), part("a"), part("o"), "short"];
      const all = () => [strings, strings.map(it => new String(it)), new Map(strings.map((it, i) => [i, it])), strings];
      const value = [all(), lazy("g", () => 0), all()];
      expect(clone(value)).toEqual([all(), { g: 0 }, all()]);
    });

    test("more shapes than can be remembered", () => {
      const rows = Array.from({ length: 500 }, (_, i) => withNames(["k" + (i % 9), "l" + (i % 31), "m" + (i % 5)], i));
      for (let round = 0; round < 2; round++) {
        expect(clone(rows).map(Object.entries)).toEqual(rows.map(Object.entries));
        for (const row of rows.slice(0, 100)) expect(Object.entries(clone(row))).toEqual(Object.entries(row));
      }
    });

    test("the same strings after hundreds of other values", () => {
      const rare = new Map([["rare", new String("string")]]);
      for (const period of [254, 255, 256]) {
        for (let i = 0; i <= period; i++) {
          const value = i % period ? new String("often") : rare;
          expect(clone(value)).toEqual(value);
        }
      }
    });

    test("short strings that differ in a zero at the end", () => {
      const more = new Uint8Array(2040);
      for (let i = 0; i < 512; i++) {
        const text = String.fromCharCode(122, i & 255, 48 + (i >> 8));
        expect(clone(new Set([more, text, text + "\0"])).size).toBe(3);
      }
    });
  });

  describe("a message with an object that has many names", () => {
    const names = (prefix: string, length = 140) => Array.from({ length }, (_, i) => prefix + i);
    const receive = (): any => receiveMessageOnPort(port2 as any)!.message;
    const clone = (value: unknown) => (port1.postMessage(value), receive());
    // Names that are in the source leave an object a structure that it shares.
    const literal = (names: string[]) => new Function(`return { ${names.map((it, i) => `${it}: ${i}`)} }`)();

    describe.each([
      ["a dictionary", withNames],
      ["a literal", literal],
    ])("%s", (_, make: (names: string[]) => any) => {
      test.each([129, 130, 131, 600])("of %d names", count => {
        const rows = [make(names("n", count)), { small: 1 }, make(names("n", count)), { small: 2 }];
        rows.push(make(names("n", count)), make(names("n", count + 1)), make(names("n", count).reverse()));
        rows[0].n100 = rows[2].n101 = rows[4].n102 = rows[0];
        const result = clone(rows);
        expect(result.map(Object.keys)).toEqual(rows.map(Object.keys));
        expect(result).toEqual(rows);
        expect(result.every(isPlain)).toBe(true);
        expect([result[0].n100, result[2].n101, result[4].n102].every(it => it === result[0])).toBe(true);
      });

      test.each<[string, (it: any) => unknown]>([
        ["deletes some", it => (delete it.n1, delete it.n100, delete it.n139)],
        ["deletes all", it => (names("n").forEach((name, i) => i && delete it[name]), Bun.gc(true))],
        ["reuses a slot", it => (delete it.n100, (it.added = 1), (it.n100 = "again"))],
        ["adds a getter", it => lazy("n100", () => "got", it)],
        ["hides one", it => Object.defineProperty(it, "n100", { enumerable: false })],
        ["moves one to the prototype", it => (delete it.n100, Object.setPrototypeOf(it, { n100: 1 }))],
      ])("with a getter that %s", (_, change) => {
        const rows = [true, true, false].map(isChanged => {
          const row = make(names("n"));
          row.n0 = lazy("g", () => (isChanged && change(row), (isChanged = false)));
          return row;
        });
        const result = clone(rows);
        expect(result.map(Object.entries)).toEqual(
          rows.map(row => names("n").flatMap(name => (Object.hasOwn(row, name) ? [[name, row[name]]] : []))),
        );
        expect(result.every(isPlain)).toBe(true);
      });

      test("inside of each other", () => {
        let value: unknown = "end";
        for (let i = 0; i < 40; i++) value = Object.assign(make(names("n", 140 + (i % 2))), { n100: value });
        expect(JSON.stringify(clone(value))).toBe(JSON.stringify(value));
      });

      test("that cannot be cloned", () => {
        const [marked, good] = [make(names("n")), make(names("n"))];
        markAsUncloneable(marked);
        for (const bad of [marked, Object.assign(make(names("n")), { n100: () => {} })]) {
          expect(() => clone([good, bad])).toThrow("The object can not be cloned.");
          expect(clone([good, { ...good }])).toEqual([good, good]);
        }
      });
    });

    test("of every kind", () => {
      const unusual = ["", "é", "中", "\ud800", "__proto__", "01", "4294967295", Buffer.alloc(300, "l").toString()];
      const object = withNames([...names("n"), ...unusual]);
      delete object.n3;
      Object.defineProperty(object, "n4", { enumerable: false });
      Object.assign(object, { [Symbol("n5")]: 1, last: 1 });
      lazy("n6", () => "got", object);
      for (const hasElement of [false, true]) {
        if (hasElement) object[7] = 1;
        const result = clone(object);
        expect(Reflect.ownKeys(result).map(key => [key, result[key]])).toEqual(Object.entries(object));
        expect(isPlain(result)).toBe(true);
      }
      const emptied = withNames([...names("n"), ...unusual]);
      lazy("n0", () => unusual.forEach(name => delete emptied[name]), emptied);
      expect(Reflect.ownKeys(clone(emptied))).toEqual(names("n"));
    });

    test("that earlier messages in the queue have, or nearly", () => {
      const kinds = Array.from({ length: 6 }, (_, i) => withNames([...names("n"), "own" + i], i));
      const expected = Array.from({ length: 8 }, (_, round) => {
        const rows = Array.from({ length: 8 }, (_, i) => ({ ...kinds[(round + i * i + (i >> 2)) % kinds.length] }));
        const message = [...rows, kinds[0]];
        if (round % 2) message.unshift({ small: 1 });
        port1.postMessage(message);
        const text = JSON.stringify(message);
        delete kinds[0]["n" + round];
        kinds[0]["added" + round] = round;
        return text;
      });
      expect(expected.map(() => JSON.stringify(receive()))).toEqual(expected);
    });

    test("for several receivers", async () => {
      const [sender, ...receivers] = [0, 1, 2].map(() => new BroadcastChannel("many names"));
      try {
        const rows = [withNames(names("n")), withNames(names("n"), 1)];
        const received = receivers.map(
          it =>
            new Promise((resolve, reject) => {
              it.onmessage = event => resolve(event.data);
              it.onmessageerror = reject;
            }),
        );
        sender.postMessage(rows);
        expect(await Promise.all(received)).toEqual([rows, rows]);
      } finally {
        for (const channel of [sender, ...receivers]) channel.close();
      }
    });
  });

  describe.each(ways.slice(0, 2))("%s", (_, clone) => {
    test.each<[string, (value: unknown, i: number) => unknown, (outer: any) => unknown]>([
      ["objects", value => ({ value }), it => it.value],
      ["arrays", value => [value], it => it[0]],
      [
        "objects, arrays, Maps and Sets",
        (value, i) =>
          i % 16 == 3 ? new Map([[0, value]]) : i % 16 == 9 ? new Set([value]) : i % 2 ? [value] : { 0: value },
        it => (Object.hasOwn(it, 0) ? it[0] : it.values().next().value),
      ],
    ])("40001 %s inside of each other, and no more", (_, wrap, unwrap) => {
      let value: unknown = "end";
      for (let i = 0; i < 40001; i++) value = wrap(value, i);
      let result = clone(value);
      for (let i = 0; i < 40001; i++) result = unwrap(result);
      expect(result).toBe("end");
      expect(() => clone(wrap(value, 0))).toThrow(RangeError);
      expect(clone({ a: [1] })).toEqual({ a: [1] });
    });
  });
}

test("a getter that clones its own object runs out of stack", () => {
  const object = {
    get a() {
      return structuredClone(object);
    },
  };
  expect(() => structuredClone(object)).toThrow(RangeError);
  Bun.gc(true);
  expect(structuredClone({ a: [1] })).toEqual({ a: [1] });
});

test("collections between two clones whose getters clone something", () => {
  const all = Array.from({ length: 100 }, (_, i) => serialize({ __proto__: null, ["only" + i]: i, ["more" + i]: i }));
  const object = {
    get names() {
      return all.map(it => Object.keys(deserialize(it)));
    },
  };
  for (let round = 0; round < 4; round++) {
    edenGC();
    expect(structuredClone(object).names).toEqual(all.map((_, i) => ["only" + i, "more" + i]));
  }
});

test.concurrent("collections in the middle of a clone", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { serialize, deserialize, edenGC } = require("bun:jsc");
       const asMessage = detail => new PerformanceMark("", { detail }).detail;
       const [short, long] = [40, 300].map(length => Buffer.alloc(length, "x").toString());
       const row = i => ({ big: BigInt(i) << 70n, tags: ["t" + (i % 5), new Date(i)], map: new Map([[{ i }, { v: "v" + i }]]), ["k" + (i % 7)]: i });
       const rows = Array.from({ length: 400 }, (_, i) => row(i));
       const value = { big: 1n << 80n, patterns: [new RegExp(short), new RegExp(long)], rows, short, long };
       const survives = clone => {
         const result = clone(value);
         edenGC();
         return Bun.deepEquals(result, value, true);
       };
       console.log([structuredClone, it => deserialize(serialize(it)), asMessage].map(survives).join());
       let wrong = 0;
       for (let i = 0; i < 1500; i++) wrong += asMessage({ a: "s" + (i % 40), b: "u" + (i % 9) }).a !== "s" + (i % 40);
       console.log(wrong);`,
    ],
    env: {
      ...bunEnv,
      BUN_JSC_slowPathAllocsBetweenGCs: "10",
      BUN_JSC_useEdenCollectionsAtSlowPathAllocs: "1",
      BUN_JSC_useZombieMode: "1",
      BUN_JSC_sweepSynchronously: "1",
    },
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("true,true,true\n0\n");
  expect(await proc.exited).toBe(0);
});

test("the clone belongs to the realm that reads it", () => {
  const value = [
    { a: 1 },
    { a: 2 },
    [1],
    [1.5],
    Object.fromEntries(Array.from({ length: 140 }, (_, i) => ["w" + i, i])),
  ];
  const check = `hex => {
    const { deserialize } = process.getBuiltinModule("bun:jsc");
    const value = deserialize(Uint8Array.fromHex(hex));
    const { port1, port2 } = new MessageChannel();
    const post = it => (port1.postMessage(it), process.getBuiltinModule("worker_threads").receiveMessageOnPort(port2).message);
    const all = [...value, ...structuredClone(value), ...post(value), post(value[0]), post(value[0])];
    port1.close();
    return all.every(it => it instanceof Object);
  }`;
  const hex = Buffer.from(serialize(value)).toString("hex");
  const here = (0, eval)(check);
  const there = new ShadowRealm().evaluate(check);
  expect([here(hex), there(hex), here(hex), here(hex), there(hex), there(hex)]).toEqual(Array(6).fill(true));
});

test.concurrent("arrays of numbers reach a realm whose Array.prototype has an indexed accessor", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { MessageChannel, receiveMessageOnPort } = require("worker_threads");
       const { port1, port2 } = new MessageChannel();
       const values = [[1, 2], [1.5], [1, , 3], [1.5, , 2.5], [null, 1], { a: [1, 2] }];
       values.forEach(it => port1.postMessage(it));
       Object.defineProperty(Array.prototype, 7, { set() {} });
       console.log(values.map(() => Bun.inspect(receiveMessageOnPort(port2).message, { compact: true })).join("\\n"));
       port1.close();`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toMatchInlineSnapshot(`
    "[ 1, 2 ]
    [ 1.5 ]
    [ 1, empty item, 3 ]
    [ 1.5, empty item, 2.5 ]
    [ null, 1 ]
    { a: [ 1, 2 ] }
    "
  `);
  expect(await proc.exited).toBe(0);
});

test.concurrent.each(["SharedArrayBuffer", ...(isWindows ? [] : ["Bun.mmap"])])(
  "deserialize() of a %s that another thread writes to",
  async kind => {
    using dir = tempDir("deserialize-changing-bytes", {
      "index.js": `
        const { serialize, deserialize, edenGC } = require("bun:jsc");
        const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
        const text = (letter, length) => Buffer.alloc(length, letter).toString();
        const make = it => Object.fromEntries([3, 9, 14, 30, 200].map(length => [text(it, length), text(it, 8)]));
        const values = ["a", "b", "c"].map(make);
        const all = values.map(it => new Uint8Array(serialize(it)).slice());
        const open = shared => (shared ? new Uint8Array(shared) : Bun.mmap("bytes"));
        if (isMainThread) {
          require("fs").writeFileSync("bytes", all[0]);
          const shared = process.argv[2] === "Bun.mmap" ? null : serialize(values[0]);
          const bytes = open(shared);
          new Worker(__filename, { workerData: shared }).once("message", () => {
            let wrong = 0;
            for (let i = 0; i < ${isASAN || isDebug ? 300 : 5000}; i++) {
              if (i % 10 == 0) edenGC();
              for (let j = 0; j < 10; j++) deserialize(bytes);
              wrong += all.filter((it, at) => !Bun.deepEquals(deserialize(it), values[at], true)).length;
            }
            console.log(wrong);
            process.exit();
          });
        } else {
          const bytes = open(workerData);
          parentPort.postMessage(0);
          for (;;) for (const it of all) bytes.set(it);
        }`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "index.js", kind],
      env: bunEnv,
      cwd: String(dir),
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toBe("0\n");
    expect(await proc.exited).toBe(0);
  },
);

test.concurrent("deserialize() of an object that another thread empties", async () => {
  using dir = tempDir("deserialize-emptied-object", {
    "index.js": `
      const { serialize, deserialize } = require("bun:jsc");
      const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");
      if (isMainThread) {
        const shared = new SharedArrayBuffer(32);
        const bytes = new Uint8Array(shared, 3);
        bytes.set(new Uint8Array(serialize({ a: 5 })));
        new Worker(__filename, { workerData: shared }).once("message", () => {
          const seen = new Set();
          for (let i = 0; i < ${isASAN || isDebug ? 3000 : 100_000} || seen.size < 2; i++) seen.add(JSON.stringify(deserialize(bytes)));
          console.log([...seen].sort().join(" "));
          process.exit();
        });
      } else {
        const words = new Int32Array(workerData);
        const lengthOfName = words[2];
        parentPort.postMessage(0);
        for (;;) Atomics.store(words, 2, -1), Atomics.store(words, 2, lengthOfName);
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  expect(await proc.stdout.text()).toBe('{"a":5} {}\n');
  expect(await proc.exited).toBe(0);
});

test("a long array arrives with memory for its holes if it had that", () => {
  const { port1, port2 } = new MessageChannel();
  const allocated = [new Array(5_000_000), Object.assign(new Array(5_000_000), { 7: {} })];
  port1.postMessage([Object.assign([], { 9_999_999: 1 }), ...allocated]);
  const [sparse, ...received] = receiveMessageOnPort(port2 as any)!.message;
  port1.close();
  const hasMemory = (it: unknown[]) => +/vector length: (\d+)/.exec(jscDescribeArray(it))![1] >= it.length;
  expect(hasMemory(sparse)).toBe(false);
  expect([...received, deserialize(serialize(new Array(2_000_000)))].map(hasMemory)).toEqual([true, true, true]);
});

test.each([
  ["a number", [7], 1],
  ["numbers from the start", [0, 1, 2], 1.5],
  ["an object", [7], {}],
  ["elements that are far apart", [5, 50_000, 60_000], "a"],
])("a sparse array with %s that is read from bytes gets no memory for its holes", (_, indices, value) => {
  for (const length of [99_000, 2 ** 26, 2 ** 32 - 1]) {
    const sparse: any[] = Object.assign([], Object.fromEntries(indices.map(it => [it, value])), { length, named: 1 });
    sparse[indices[0] + 20] = sparse;
    const [, read] = deserialize(serialize([Object.assign([], { length: 2 ** 22 }), sparse]));
    expect({ length: read.length, keys: Object.keys(read) }).toEqual({ length, keys: Object.keys(sparse) });
    expect(indices.map(it => read[it])).toEqual(indices.map(() => value));
    expect(read[indices[0] + 20]).toBe(read);
    expect(+/vector length: (\d+)/.exec(jscDescribeArray(read))![1]).toBeLessThan(100);
  }
});

test("an array that gets no memory for its holes gets it when it is filled", () => {
  const vectorLength = (array: any[]) => +/vector length: (\d+)/.exec(jscDescribeArray(array))![1];
  const holes = (length: number) => Object.assign([], { length });
  const [, read] = deserialize(serialize([holes(2 ** 22), holes(200_000)]));
  expect(vectorLength(read)).toBeLessThan(100);
  expect(vectorLength(read.fill(0))).toBeGreaterThanOrEqual(200_000);
});

// Only a debug build has the option.
test.concurrent.skipIf(!isDebug)("no memory for the entries of a Set is an error", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { serialize, deserialize } = require("bun:jsc");
       const one = serialize(new Set([2]), { binaryType: "nodebuffer" });
       const [head, entry, tail] = [one.subarray(0, 5), one.subarray(5, 10), one.subarray(10)];
       const entries = Buffer.alloc(150_000 * entry.length, entry);
       for (let i = 0; i < entries.length; i += entry.length) entries.writeInt32LE(i, i + 1);
       try {
         deserialize(Buffer.concat([head, entries, tail]));
       } catch (error) {
         console.log(error.name);
       }`,
    ],
    env: { ...bunEnv, BUN_JSC_maxSingleAllocationSize: "1000000" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "RangeError\n", stderr: "", exitCode: 0 });
});

test("the record of an S3 file is not read", () => {
  const file = Bun.s3.file("k", { accessKeyId: "a", secretAccessKey: "b", bucket: "c" });
  const { port1, port2 } = new MessageChannel();
  for (const value of [file, file, file.slice(1, 3), [file, Buffer.alloc(100, "x").toString()]]) {
    const bytes = serialize(value);
    port1.postMessage(value);
    for (const read of [() => deserialize(bytes), () => receiveMessageOnPort(port2), () => structuredClone(value)]) {
      expect(read).toThrow(new TypeError("Unable to deserialize data."));
    }
  }
  port1.close();
});

// Only a debug build has `$vm`.
test.concurrent.skipIf(!isDebug)("the copy of an object with constant properties can be written to", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `"use strict";
       const make = () => $vm.makePropertiesImmutable({ a: 1, b: 2 }, ["a"]);
       for (const copy of [structuredClone(make()), structuredClone([make()])[0]]) {
         copy.a = 5;
         console.log(JSON.stringify(copy), delete copy.a);
       }`,
    ],
    env: { ...bunEnv, BUN_JSC_useDollarVM: "1" },
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: '{"a":5,"b":2} true\n'.repeat(2),
    stderr: "",
    exitCode: 0,
  });
});

test("the same part of a long string in one message after the other", () => {
  const { port1, port2 } = new MessageChannel();
  const whole = Buffer.alloc(1000, "abc").toString();
  for (const value of [[whole.slice(1), whole.slice(2), whole.slice(3)], [whole.slice(3)]]) {
    port1.postMessage(value);
    expect(receiveMessageOnPort(port2 as any)!.message).toEqual(value);
  }
  port1.close();
});

test.each([
  ["a", 262143, false],
  ["a", 262144, true],
  ["中", 131071, false],
  ["中", 131072, true],
])("a message with an atom of %s, %d long, shares it: %p", (unit, length, isShared) => {
  // A copy is no atom.
  const isAtom = (string: string) => jscDescribe(string).startsWith("String (atomic)");
  const [atom] = Object.keys({ [Array(length).fill(unit).join("")]: 1 });
  expect(isAtom(atom)).toBe(true);
  const { port1, port2 } = new MessageChannel();
  using _ = { [Symbol.dispose]: () => port1.close() };
  const send = (value: unknown) => (port1.postMessage(value), receiveMessageOnPort(port2 as any)!.message);
  const received = [send(atom), send({ atom }).atom, send([atom])[0], send(new Map([[0, atom]])).get(0)];
  expect(received).toEqual([atom, atom, atom, atom]);
  expect(received.map(isAtom)).toEqual([isShared, isShared, isShared, isShared]);
});

test.concurrent("a long atom from a Worker outlives the Worker", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { Worker } = require("worker_threads");
       const { once } = require("events");
       const send = () => require("worker_threads").parentPort.postMessage(Object.keys({ [Buffer.alloc(300000, "ab").toString()]: 1 })[0]);
       const worker = new Worker("(" + send + ")()", { eval: true });
       const [[atom]] = await Promise.all([once(worker, "message"), once(worker, "exit")]);
       Bun.gc(true);
       const isAtom = require("bun:jsc").jscDescribe(atom).startsWith("String (atomic)");
       const text = Buffer.alloc(300000, "ab").toString();
       console.log(isAtom, atom === text, { [text]: 1 }[atom]);`,
    ],
    env: bunEnv,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "true true 1\n", stderr: "", exitCode: 0 });
});

// process.resourceUsage().maxRSS starts at the peak of the parent.
test.concurrent.skipIf(!isLinux)("a timeout stops a clone between two buffers", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { serialize } = require("bun:jsc");
       const vm = require("vm");
       const { port1 } = new MessageChannel();
       const buffers = Array.from({ length: 900 }, () => new ArrayBuffer(1024 * 1024));
       const peak = () => +/VmHWM:\\s+(\\d+) kB/.exec(require("fs").readFileSync("/proc/self/status", "utf8"))[1];
       const before = peak();
       for (const value of [buffers, buffers.map(it => new Uint8Array(it))]) {
         for (const clone of [structuredClone, serialize, it => port1.postMessage(it)]) {
           try {
             vm.runInNewContext("run()", { run: () => clone(value) }, { timeout: 10 });
           } catch (error) {
             console.log(error.code);
           }
           Bun.gc(true);
         }
       }
       console.log(peak() - before < ${isASAN || isDebug ? 700 : 600} * 1024);
       port1.close();`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect((await proc.stdout.text()).split("\n")).toEqual([
    ...Array(6).fill("ERR_SCRIPT_EXECUTION_TIMEOUT"),
    "true",
    "",
  ]);
  expect(await proc.exited).toBe(0);
});

test.concurrent.skipIf(!isLinux)("a timeout stops deserialize() in an array, whatever its indices are", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const { serialize, deserialize } = require("bun:jsc");
       const fs = require("fs");
       const one = Buffer.from(serialize([new Date(0)]));
       const element = one.subarray(9, -4);
       const bytes = Buffer.alloc(one.length + element.length * 10_000_000);
       bytes.fill(element, one.copy(bytes, 0, 0, 9)).fill(0xff, bytes.length - 4);
       const peak = () => +/VmHWM:\\s+(\\d+) kB/.exec(fs.readFileSync("/proc/self/status", "utf8"))[1];
       const before = peak();
       try {
         require("vm").runInNewContext("run()", { run: () => deserialize(bytes) }, { timeout: 5 });
       } catch (error) {
         console.log(error.code);
       }
       // All of it takes 600 MB.
       console.log(peak() - before < 400 * 1024);`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("ERR_SCRIPT_EXECUTION_TIMEOUT\ntrue\n");
  expect(await proc.exited).toBe(0);
});

test.concurrent.each([
  ["long strings", `bytes.toString("latin1")`],
  ["short strings", `Array.from({ length: 4000 }, (_, i) => bytes.latin1Slice(0, 240) + i)`],
  ["keys", `await crypto.subtle.importKey("raw", bytes, "HKDF", false, ["deriveBits"])`],
  ["shared memories", `new WebAssembly.Memory({ initial: 64, maximum: 64, shared: true })`],
])("%s from another thread count towards the next collection", async (_, message) => {
  using dir = tempDir("messages-and-collections", {
    "index.js": `
      const { Worker, MessageChannel, isMainThread, receiveMessageOnPort, workerData } = require("worker_threads");
      if (isMainThread) {
        const { port1, port2 } = new MessageChannel();
        new Worker(__filename, { workerData: port2, transferList: [port2] });
        Bun.gc(true);
        const garbage = Array.from({ length: 100 }, () => new WeakRef({}));
        require("bun:jsc").releaseWeakRefs();
        for (let received = 0; received < 40; ) received += !!receiveMessageOnPort(port1);
        console.log(garbage.some(it => !it.deref()));
        process.exit();
      } else {
        (async () => {
          const bytes = Buffer.alloc(4_000_000, "x");
          for (let i = 0; i < 40; i++) workerData.postMessage(${message});
        })();
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("true\n");
  expect(await proc.exited).toBe(0);
});

test.concurrent("the names of a large object outlive the thread that has sent it", async () => {
  using dir = tempDir("names-outlive-sender", {
    "index.js": `
      const { Worker, MessageChannel, isMainThread, receiveMessageOnPort, workerData } = require("worker_threads");
      const names = () => Array.from({ length: 200 }, (_, i) => "only in the worker " + i);
      if (isMainThread) {
        const { port1, port2 } = new MessageChannel();
        new Worker(__filename, { workerData: port2, transferList: [port2] }).on("exit", () => {
          Bun.gc(true);
          const { message } = receiveMessageOnPort(port1);
          console.log(Object.keys(message).join() === names().join(), names().every((it, i) => message[it] === i));
          port1.close();
        });
      } else {
        workerData.postMessage(Object.fromEntries(names().map((it, i) => [it, i])));
        workerData.postMessage(Object.fromEntries(names().map((it, i) => [it + " is never read", i])));
      }`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "index.js"], env: bunEnv, cwd: String(dir), stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("true true\n");
  expect(await proc.exited).toBe(0);
});

test.concurrent("queued messages do not copy the names of a large object", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const long = Buffer.alloc(40_000, "n").toString();
       const object = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [long + i, i]));
       const { port1, port2 } = new MessageChannel();
       const before = process.memoryUsage.rss();
       for (let i = 0; i < 50; i++) port1.postMessage(object);
       // Copies take 260 MB.
       console.log(process.memoryUsage.rss() - before < ${isASAN || isDebug ? 120_000_000 : 50_000_000});
       port2.close();`,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.stdout.text()).toBe("true\n");
  expect(await proc.exited).toBe(0);
});

// Too slow in a debug build, and ASan keeps what each call has freed.
test.concurrent.skipIf(isDebug || isASAN).each([2000, 5000])(
  "queued messages share a list of %d names",
  async count => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const object = Object.fromEntries(Array.from({ length: ${count} }, (_, i) => ["n" + i, true]));
       const { port1, port2 } = new MessageChannel();
       const before = process.memoryUsage.rss();
       for (let i = 0; i < 10_000_000 / ${count}; i++) port1.postMessage(object);
       // The values take 10 MB. A list for each message adds 80 MB.
       console.log(process.memoryUsage.rss() - before < 60_000_000);
       port2.close();`,
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    expect(await proc.stdout.text()).toBe("true\n");
    expect(await proc.exited).toBe(0);
  },
);
