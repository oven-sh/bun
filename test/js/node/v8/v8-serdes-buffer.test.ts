import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tls } from "harness";
import { createSecretKey, X509Certificate } from "node:crypto";
import v8 from "node:v8";
import { markAsUncloneable } from "node:worker_threads";

// Buffer identity through v8.serialize/deserialize, matching node v26.3.0's
// serializer delegate behavior (DefaultSerializer host objects). Non-Buffer
// payloads keep the bare JSC-serialized format for backward compatibility.
describe("v8 serialize/deserialize Buffer identity", () => {
  test("Buffer round-trips as Buffer", () => {
    const out = v8.deserialize(v8.serialize(Buffer.from("hi")));
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(out.toString()).toBe("hi");
  });

  test("Uint8Array stays Uint8Array (node preserves the distinction)", () => {
    const out = v8.deserialize(v8.serialize(new Uint8Array([1, 2])));
    expect(Buffer.isBuffer(out)).toBe(false);
    expect(out).toBeInstanceOf(Uint8Array);
    expect(Array.from(out)).toEqual([1, 2]);
  });

  test("other typed arrays keep their type", () => {
    const out = v8.deserialize(v8.serialize(new Float64Array([1.5])));
    expect(out).toBeInstanceOf(Float64Array);
    expect(out[0]).toBe(1.5);
  });

  test("nested Buffers, aliasing preserved", () => {
    const b = Buffer.from("hello world").subarray(6, 9);
    const out = v8.deserialize(v8.serialize({ deep: { list: [b, b] } }));
    expect(Buffer.isBuffer(out.deep.list[0])).toBe(true);
    expect(out.deep.list[0]).toBe(out.deep.list[1]);
    expect(out.deep.list[0].toString()).toBe("wor");
    expect(out.deep.list[0].length).toBe(3);
  });

  test("Buffers as Map keys and values", () => {
    const m = new Map([[Buffer.from("k"), { v: Buffer.from("v") }]]);
    const out = v8.deserialize(v8.serialize(m)) as Map<any, any>;
    const [key, value] = [...out][0];
    expect(Buffer.isBuffer(key)).toBe(true);
    expect(Buffer.isBuffer(value.v)).toBe(true);
  });

  test("writes the bytes that Node.js writes", () => {
    expect(v8.serialize({ n: 1, s: "x" }).toString("hex")).toBe("ff0f6f22016e49022201732201787b02");
  });

  test("reads what earlier versions wrote", () => {
    const jsc = require("bun:jsc");
    const legacy = jsc.serialize({ buf: new Uint8Array([7]) }, { binaryType: "nodebuffer" });
    expect(v8.deserialize(legacy)).toEqual({ buf: new Uint8Array([7]) });

    const buf = new Uint8Array([8]);
    const payload = jsc.serialize([{ buf }, [buf]], { binaryType: "nodebuffer" });
    const enveloped = Buffer.concat([Buffer.from([0xff, 0x42, 0x55, 0x4e, 0x01]), payload]);
    expect(Buffer.isBuffer(v8.deserialize(enveloped).buf)).toBe(true);
  });

  test("rejects an envelope whose buffer list holds a non-Uint8Array view", () => {
    // The envelope's buffer list gets Buffer.prototype applied to each entry.
    // A crafted payload can put any typed array there; only Uint8Arrays may
    // become Buffers.
    const jsc = require("bun:jsc");
    const f = new Float64Array([1.5]);
    const payload = jsc.serialize([{ b: f }, [f]], { binaryType: "nodebuffer" });
    const magic = Buffer.from([0xff, 0x42, 0x55, 0x4e, 0x01]);
    expect(() => v8.deserialize(Buffer.concat([magic, payload]))).toThrow("failed to parse serialized buffer envelope");
  });

  test("circular structures with Buffers", () => {
    const obj: any = { buf: Buffer.from("c") };
    obj.self = obj;
    const out = v8.deserialize(v8.serialize(obj));
    expect(out.self).toBe(out);
    expect(Buffer.isBuffer(out.buf)).toBe(true);
  });

  test("round-trip survives tampered globals and prototypes", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const v8 = require("node:v8");
        ArrayBuffer.isView = () => false;
        Buffer.allocUnsafe = () => { throw new Error("tampered allocUnsafe"); };
        Buffer.prototype.copy = () => { throw new Error("tampered copy"); };
        const TAProto = Object.getPrototypeOf(Uint8Array.prototype);
        for (const k of ["buffer", "byteOffset", "byteLength"]) {
          Object.defineProperty(TAProto, k, { get() { throw new Error("tampered " + k); } });
        }
        Uint8Array.prototype.subarray = () => { throw new Error("tampered subarray"); };
        globalThis.Uint8Array = function Poisoned() { throw new Error("tampered ctor"); };
        const out = v8.deserialize(v8.serialize({ b: Buffer.from("hi") }));
        console.log(Buffer.isBuffer(out.b), out.b.toString());`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("true hi\n");
    expect(exitCode).toBe(0);
  });

  test("DataView and ArrayBuffer inputs survive tampered brand checks", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const v8 = require("node:v8");
        const bytes = v8.serialize({ b: Buffer.from("dv") });
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        ArrayBuffer.isView = () => false;
        Object.defineProperty(ArrayBuffer, Symbol.hasInstance, { value: () => false });
        Object.defineProperty(SharedArrayBuffer, Symbol.hasInstance, { value: () => false });
        const a = v8.deserialize(dv);
        const b = v8.deserialize(ab);
        console.log(Buffer.isBuffer(a.b), Buffer.isBuffer(b.b));`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("true true\n");
    expect(exitCode).toBe(0);
  });
});

describe("V8's wire format", () => {
  const circular: any = {};
  circular.foo = circular;
  // The bytes are those of Node.js v26.12.1.
  test.each([
    ["ff0f6f2203666f6f5e007b01", circular],
    ["ff0f61034900490249044904400203", [1, , 2]],
    ["ff0f4e0000000000000080", -0],
    ["ff0f522204615c2f62bf01", /a\/b/dgimsuy],
    ["ff0f5a2100000000000000004000000000000000", -(2n ** 70n)],
    ["ff0f6304ac206100", "€a"],
    ["ff0f3b49022749042c013a02", new Map([[1, new Set([2])]])],
    ["ff0f5c0a020102", Buffer.from([1, 2])],
  ])("%s", (hex, value) => {
    expect(v8.serialize(value).toString("hex")).toBe(hex);
    expect(v8.deserialize(Buffer.from(hex, "hex"))).toStrictEqual(value);
  });

  test("Serializer writes a view behind its ArrayBuffer", () => {
    const serializer = new v8.Serializer();
    serializer.writeHeader();
    serializer.writeValue(new Uint16Array([1, 2]).subarray(1));
    const bytes = serializer.releaseBuffer();
    expect(bytes.toString("hex")).toBe("ff0f4204010002005657020200");
    expect(v8.deserialize(bytes)).toStrictEqual(new Uint16Array([2]));
  });

  test("refuses what cannot be cloned", () => {
    expect(() => new v8.Serializer().writeValue(Promise.resolve())).toThrow("#<Promise> could not be cloned.");
    expect(() => new v8.Serializer().writeValue(Symbol("x"))).toThrow("Symbol(x) could not be cloned.");
  });

  test.each([
    ["URL", () => new URL("http://localhost/")],
    ["Headers", () => new Headers()],
    ["Request", () => new Request("http://localhost/")],
    ["Response", () => new Response()],
    ["AbortController", () => new AbortController()],
    ["EventTarget", () => new EventTarget()],
    ["TextDecoder", () => new TextDecoder()],
  ])("refuses %s", (name, create) => {
    expect(() => v8.serialize({ value: create() })).toThrow(new RegExp(`${name}. could not be cloned`));
  });

  test.each([[{}], [[]], [new Map()], [new Date(0)], [/a/]])("refuses %p marked as uncloneable", value => {
    markAsUncloneable(value);
    expect(() => v8.serialize([value])).toThrow("Cannot clone object of unsupported type.");
  });

  test("process.env is a plain object", () => {
    expect(v8.deserialize(v8.serialize(process.env))).toStrictEqual({ ...process.env });
  });

  test("subclasses write and read host objects", () => {
    const key = createSecretKey(Buffer.from("abcd"));
    class Serializer extends v8.Serializer {
      _writeHostObject(object) {
        const bytes = object.export();
        this.writeUint32(bytes.length);
        this.writeRawBytes(bytes);
        this.writeUint64(1, 2);
        this.writeDouble(-0.25);
        this.writeValue("end");
      }
    }
    class Deserializer extends v8.Deserializer {
      _readHostObject() {
        const bytes = this.readRawBytes(this.readUint32()).toString();
        return { bytes, rest: [this.readUint64(), this.readDouble(), this.readValue()] };
      }
    }
    const serializer = new Serializer();
    serializer.writeHeader();
    serializer.writeValue([key, key]);
    const deserializer = new Deserializer(serializer.releaseBuffer());
    expect(deserializer.readHeader()).toBe(true);
    expect(deserializer.getWireFormatVersion()).toBe(15);
    const [first, second] = deserializer.readValue();
    expect(first).toStrictEqual({ bytes: "abcd", rest: [[1, 2], -0.25, "end"] });
    expect(second).toBe(first);
  });

  test("transferArrayBuffer() and _getDataCloneError()", () => {
    const [sent, received] = [new ArrayBuffer(4), new ArrayBuffer(4)];
    const serializer = new v8.Serializer();
    serializer.transferArrayBuffer(7, sent);
    serializer.writeHeader();
    serializer.writeValue(sent);
    serializer._getDataCloneError = RangeError;
    expect(() => serializer.writeValue(() => {})).toThrow(RangeError);
    const bytes = serializer.releaseBuffer();
    const deserializer = new v8.Deserializer(bytes);
    deserializer.transferArrayBuffer(7, received);
    deserializer.readHeader();
    expect(deserializer.readValue()).toBe(received);
    expect(() => v8.deserialize(bytes)).toThrow("Unable to deserialize cloned data.");
  });

  test.each([
    ["deserialize()", bytes => v8.deserialize(bytes)],
    [
      "DefaultDeserializer",
      bytes => {
        const deserializer = new v8.DefaultDeserializer(bytes);
        deserializer.readHeader();
        return deserializer.readValue();
      },
    ],
  ])("the views from %s own their bytes", (_, deserialize) => {
    const buffer = new ArrayBuffer(16);
    const serialized = v8.serialize([Buffer.from(buffer), new Float64Array(buffer, 8), new DataView(buffer, 3, 2)]);
    const shared = new Uint8Array(new SharedArrayBuffer(serialized.length));
    shared.set(serialized);
    for (const bytes of [serialized, shared]) {
      const views = deserialize(bytes);
      expect(views.map(view => [view.byteOffset, view.byteLength, view.buffer.byteLength])).toEqual([
        [0, 16, 16],
        [0, 8, 8],
        [0, 2, 2],
      ]);
      expect(new Set([bytes.buffer, ...views.map(view => view.buffer)]).size).toBe(4);
      expect(views.every(view => view.buffer instanceof ArrayBuffer)).toBe(true);
    }
  });

  test("a Deserializer reads what the buffer held when it was constructed", () => {
    const bytes = new Uint8Array(v8.serialize("text"));
    const deserializer = new v8.Deserializer(bytes);
    bytes.buffer.transfer();
    deserializer.readHeader();
    expect(deserializer.readValue()).toBe("text");
  });

  test("getters can change what is being written", () => {
    const buffer = new ArrayBuffer(8, { maxByteLength: 8 });
    const value: any = {
      get first() {
        delete value.second;
        value.list.length = 1;
        buffer.resize(2);
        return 1;
      },
      second: 2,
      list: [1, 2, 3],
      view: new Uint8Array(buffer),
    };
    expect(v8.deserialize(v8.serialize(value))).toStrictEqual({ first: 1, list: [1], view: new Uint8Array(2) });
  });

  test("an array whose elements have attributes is sparse", () => {
    const hidden = Object.defineProperty([1, 2, 3], 1, { enumerable: false });
    expect(v8.serialize(hidden).toString("hex")).toBe("ff0f61034900490249044906400203");
    expect(v8.serialize(Object.freeze([1, 2])).toString("hex")).toBe("ff0f61024900490249024904400202");
  });

  test("properties are defined, not assigned", () => {
    const value = v8.deserialize(v8.serialize(JSON.parse('{"__proto__":{"a":1}}')));
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(["__proto__"]);
  });

  test("nesting is limited by the stack", () => {
    let nested: unknown[] = [];
    for (let i = 0; i < 200_000; i++) nested = [nested];
    expect(() => v8.serialize(nested)).toThrow(RangeError);
    expect(() => v8.deserialize(Buffer.from("ff0f" + Buffer.alloc(400_000, "27").toString(), "hex"))).toThrow(
      RangeError,
    );
  });

  test.each([
    "ff0f",
    "ff0fee",
    "ff0f6f",
    "ff0f4102490249",
    "ff0f22ff",
    "ff0f5e00",
    "ff0f41ffffffff0f",
    "ff0f5c0e00",
    "ff0f5c0a05",
    "ff0f5c0303000000",
    "ff0f420200005657010200",
    "ff0f420200005642010200",
    "ff0f42020000560000000000",
    "ff0f7e020100",
    "ff0f7401",
    "ff0f7501",
    "ff0f5a110000",
    "ff0f5a01",
    "ff0f630100",
    "ff0f735e00",
    "ff0f6f5f5f7b01",
    "ff0f6f7b01",
    "ff0f610122066c656e6774684900400101",
    "ff0f726d5f2e",
  ])("refuses %s", hex => {
    expect(() => v8.deserialize(Buffer.from(hex, "hex"))).toThrow("Unable to deserialize cloned data.");
  });
});

test("deserialize() reads a UTF-8 string", () => {
  const read = (bytes: number[]) => v8.deserialize(Buffer.from([0xff, 15, 0x53, bytes.length, ...bytes]));
  expect([[0x61], [0xc3, 0xa9], [0xe6, 0x97, 0xa5], [0x61, 0xff, 0x62]].map(read)).toEqual([
    "a",
    "é",
    "日",
    "a\ufffdb",
  ]);
});

test("an X509Certificate is a host object", () => {
  const certificate = new X509Certificate(tls.cert);
  expect(() => v8.serialize({ certificate })).toThrow("Unserializable host object: X509Certificate");
  expect(() => new v8.Serializer().writeValue(certificate)).toThrow("could not be cloned.");
});
