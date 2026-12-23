import { expectType } from "./utilities";

const buffer = new ArrayBuffer(1024, {
  maxByteLength: 2048,
});

console.log(buffer.byteLength); // 1024
buffer.resize(2048);
console.log(buffer.byteLength); // 2048
TextDecoder;

const buf = new SharedArrayBuffer(1024);
buf.grow(2048);

expectType(buffer[Symbol.toStringTag]).extends<string>();

const chunks = [new Uint8Array([1, 2]), new Uint8Array([3])];
declare const asUint8Array: boolean;
expectType(Bun.concatArrayBuffers(chunks, 3, asUint8Array)).is<ArrayBuffer | Uint8Array<ArrayBuffer>>();
expectType(Bun.concatArrayBuffers(chunks, 3, true)).is<Uint8Array<ArrayBuffer>>();
expectType(Bun.concatArrayBuffers(chunks, 3, false)).is<ArrayBuffer>();
expectType(Bun.concatArrayBuffers(chunks)).is<ArrayBuffer>();
