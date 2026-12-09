"use dough";
import { StringDecoder as Typed } from "typed:string_decoder";
import { exports as errors } from "./host-errors.ts";

const inside = new WeakMap(), native = (name, length, run) => $$function("Function", name, length, false, run, "", 0, 0);

function of(on, method) {
  if (!inside.has(on)) throw errors.invalidThis(`Can only call StringDecoder.${method} on instances of StringDecoder`);
  return inside.get(on);
}

function bytesOf(it) {
  if (!ArrayBuffer.isView(it)) throw errors.ERR_INVALID_ARG_TYPE("buf", "of type Buffer, TypedArray, or DataView", it);
  return new Uint8Array(it.buffer, it.byteOffset, it.byteLength);
}

export const StringDecoder = $$function("Function", "StringDecoder", 0, true, (on, [encoding], target) => {
  if (encoding != null && !Buffer.isEncoding(encoding)) throw errors.ERR_UNKNOWN_ENCODING(encoding);
  const it = target !== undefined || Object(on) === on ? on : Object.create(prototype);
  inside.set(it, new Typed(encoding ?? "utf8"));
  return it;
}, "", 0, 0);

const { prototype } = StringDecoder;
delete prototype.constructor;
for (const name of ["lastChar", "lastNeed", "lastTotal", "encoding"]) Object.defineProperty(prototype, name, { get: native(name, 0, on => ($$check(name === "encoding" && inside.has(on)), inside.get(on).encoding)), enumerable: true });
Object.assign(prototype, {
  write: native("write", 1, (on, [it]) => of(on, "write").write(typeof it === "string" ? it : bytesOf(it))),
  end: native("end", 1, (on, [it]) => of(on, "end").end(it === undefined || typeof it === "string" ? it : bytesOf(it))),
  text: native("text", 2, () => $$lacking()),
});
Object.defineProperties(prototype, { constructor: { value: StringDecoder, writable: true, configurable: true }, [Symbol.toStringTag]: { value: "StringDecoder", configurable: true } });
Object.defineProperty(StringDecoder, "prototype", { writable: false });
$$shownAsClass(StringDecoder);
