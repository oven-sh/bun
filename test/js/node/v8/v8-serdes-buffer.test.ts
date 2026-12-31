import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import v8 from "node:v8";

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

  test.each<[string, (buffer: Buffer) => unknown, (copy: any) => unknown]>([
    ["an array, after numbers", b => [1, 2.5, b], it => it[2]],
    ["a named property of an array of numbers", b => Object.assign([1, 2], { b }), it => it.b],
    ["a sparse array", b => Object.assign([], { [2 ** 31]: b }), it => it[2 ** 31]],
    ["a frozen array", b => Object.freeze([b]), it => it[0]],
    ["a subclass of Array", b => class extends Array {}.of(b), it => it[0]],
    ["an element of an object", b => ({ 0: b }), it => it[0]],
    ["a sparse element of an object", b => ({ [2 ** 31]: b }), it => it[2 ** 31]],
    ["an object without a prototype", b => ({ __proto__: null, b }), it => it.b],
    ["a large object", b => ({ ...Object.fromEntries([...Array(500).keys()].map(i => ["k" + i, i])), b }), it => it.b],
    ["a large Set", b => new Set([...Array(70_000).keys(), b]), it => [...it][70_000]],
    ["a large Map", b => new Map([...Array(500).entries(), [500, b]]), it => it.get(500)],
    // Node leaves these three out.
    ["a hidden element of an array", b => Object.defineProperty([], 0, { value: b }), it => it[0]],
    ["a named property of a Map", b => Object.assign(new Map(), { b }), it => it.b],
    ["a named property of a Set", b => Object.assign(new Set(), { b }), it => it.b],
  ])("a Buffer in %s", (_, wrap, unwrap) => {
    const copy = unwrap(v8.deserialize(v8.serialize(wrap(Buffer.from("hi")))));
    expect([Buffer.isBuffer(copy), String(copy)]).toEqual([true, "hi"]);
  });

  test.each([
    ["an object", {}, "a"],
    ["an element of an object", {}, "0"],
    ["an array", [], "a"],
    ["an element of an array", [], "0"],
  ])("a getter of %s runs once", (_, holder, key) => {
    let calls = 0;
    Object.defineProperty(holder, key, { enumerable: true, get: () => ++calls });
    const copy = v8.deserialize(v8.serialize(Object.assign(holder, { b: Buffer.from("hi") })));
    expect([calls, copy[key], Buffer.isBuffer(copy.b)]).toEqual([1, 1, true]);
  });

  test("a Buffer in a property that is not serialized is not written", () => {
    const b = Buffer.from("left out");
    const bytes = v8.serialize([
      { [Symbol()]: b },
      Object.defineProperty({}, "b", { value: b }),
      Object.create({ b }),
      Object.assign(new Date(0), { b }),
      Object.assign(new Error("x"), { b }),
    ]);
    expect(bytes.includes(b)).toBe(false);
  });

  test("Buffers and Uint8Arrays side by side", () => {
    const copy = v8.deserialize(v8.serialize([new Uint8Array(1), Buffer.alloc(1), new Uint8Array(1)]));
    expect(copy.map(Buffer.isBuffer)).toEqual([false, true, false]);
  });

  test.each([100, 5000])("%d objects that occur twice, in one call after another", count => {
    const items = Array.from({ length: count }, () => ({ b: Buffer.alloc(1) }));
    for (let round = 0; round < 2; round++) {
      const copy = v8.deserialize(v8.serialize([...items, ...items]));
      expect(new Set(copy.map(it => it.b).filter(Buffer.isBuffer)).size).toBe(count);
    }
  });

  test("a Proxy is refused without running its traps", () => {
    let calls = 0;
    const proxy = new Proxy({}, { ownKeys: () => (calls++, []) });
    expect(() => v8.serialize({ proxy })).toThrow(
      expect.objectContaining({ name: "DataCloneError", message: "The object can not be cloned." }),
    );
    expect(calls).toBe(0);
  });

  test("Buffer-free payloads keep the bare format (old readers still work)", () => {
    const jsc = require("bun:jsc");
    const bytes = v8.serialize({ n: 1, s: "x" });
    // Bare JSC bytes deserialize directly — no envelope framing present.
    expect(jsc.deserialize(bytes)).toEqual({ n: 1, s: "x" });
    // And deserialize accepts pre-envelope output produced by jsc.serialize.
    const legacy = jsc.serialize({ buf: new Uint8Array([7]) }, { binaryType: "nodebuffer" });
    expect(v8.deserialize(legacy)).toEqual({ buf: new Uint8Array([7]) });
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
    // Everything the envelope framing touches is captured at module load, so
    // tampering after the module loads must not reach serialize/deserialize.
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
