"use dough";
// From runtime/webcore/ArrayBufferSink.rs and Sink.rs
import { Vec8 } from "../../bun/rust/bytes.ts";
import { indexOfByte } from "../../bun/simd/scan.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P } from "../index.ts";
import type { JS } from "../index.ts";
import { copyOf, isBinary, Native, newUint8Array, refuse, typeErrorWith } from "./net/shared.ts";
import { bytesOf, expose, newError, optionOf } from "./system.ts";

class ArrayBufferSink extends Loose {
  bytes = new Vec8();
  isDone = false;
  isClosed = false;
  isStreaming = false;
  givesUint8Array = false;

  expectOpen(): void {
    if (!this.isClosed) return;
    const why = 'A "direct" ReadableStream terminates its underlying socket once `async pull()` returns.';
    throw newError("This ArrayBufferSink has already been closed. " + why);
  }

  take(): JSObject {
    const bytes = copyOf(this.bytes.view());
    this.bytes.resize(0, 0);
    return this.givesUint8Array ? newUint8Array(bytes) : E.newBuffer(E.blockOf(bytes));
  }

  write(chunk: JS): int {
    const before = this.bytes.length;
    if (isBinary(chunk)) this.bytes.add(bytesOf(chunk, "chunk"));
    else if (typeof chunk === "string") this.bytes.addUtf8(chunk);
    else {
      const code = chunk == null ? "ERR_STREAM_NULL_VALUES" : "ERR_INVALID_ARG_TYPE";
      throw typeErrorWith(code, "write() expects a string, ArrayBufferView, or ArrayBuffer");
    }
    return this.bytes.length - before;
  }
}

function newClass(): JSObject {
  const c = new Native<ArrayBufferSink>("ArrayBufferSink", v => (v instanceof ArrayBufferSink ? v : null));
  c.method("close", 0, self => {
    self.isClosed = true;
    self.bytes = new Vec8();
    return undefined;
  }, P.Enumerable);
  c.method("flush", 1, self => {
    self.expectOpen();
    return self.isStreaming ? self.take() : 0;
  }, P.Enumerable);
  c.method("end", 0, self => {
    self.expectOpen();
    if (self.isDone) return E.newBuffer(E.blockOf(new Uint8Array(0)));
    self.isDone = true;
    const all = self.take();
    self.bytes = new Vec8();
    return all;
  }, P.Enumerable);
  c.method("start", 1, (self, args) => {
    const options = args.at(0);
    const names: Atom[] = ["asUint8Array", "stream", "highWaterMark"];
    const given = names.map<JS>(name => optionOf(options, name));
    self.expectOpen();
    self.bytes.resize(0, 0);
    self.isDone = false;
    if (typeof given[0] !== "boolean" && typeof given[1] !== "boolean" && typeof given[2] !== "number") return undefined;
    self.givesUint8Array = given[0] === true;
    self.isStreaming = given[1] === true;
    return undefined;
  }, P.Enumerable);
  c.method("write", 1, (self, args) => {
    const chunk = args.at(0);
    const plain = chunk instanceof E.StringObject ? E.toStr(chunk) : chunk;
    self.expectOpen();
    if (args.length === 0) throw typeErrorWith("ERR_MISSING_ARGS", 'The "chunk" argument must be specified');
    return self.write(plain);
  }, P.Enumerable);
  for (const name of ["ref", "unref"]) c.proto.append(E.keyOfString(name), E.newNative(name, 0, () => undefined), P.Enumerable);
  c.method("_getFd", 0, self => (self.isClosed ? undefined : null), P.Enumerable);
  c.proto.append("sinkId", 0, P.Configurable);
  return c.finish(0, (args, shape) => new ArrayBufferSink(shape));
}

export function exposeSinks(binding: JSObject): void {
  expose(binding, "newArrayBufferSinkClass", 0, newClass);
  expose(binding, "indexOfLine", 1, (self, args) => {
    if (!isBinary(args.at(0))) refuse("buffer must be an ArrayBuffer or ArrayBufferView");
    const given = E.toNumeric(args.at(1));
    const offset = Math.max(Math.trunc(E.toNumber(given instanceof E.JSBigInt ? E.toStr(given) : given)) || 0, 0);
    const bytes = bytesOf(args.at(0), "buffer");
    return offset < bytes.length ? indexOfByte(bytes, 10, offset as int) : -1;
  });
}
