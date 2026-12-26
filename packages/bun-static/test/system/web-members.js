// The classes of the web have the members that they have in the engine.

import { MessagePort } from "node:worker_threads";
import { checkpoint, log } from "./common.js";

// prettier-ignore
const classes = [Headers, Request, Response, Blob, File, FormData, ReadableStream, ReadableStreamDefaultReader, ReadableStreamDefaultController,
  ReadableStreamBYOBReader, ReadableStreamBYOBRequest, ReadableByteStreamController, WritableStream, WritableStreamDefaultWriter,
  WritableStreamDefaultController, TransformStream, TransformStreamDefaultController, CountQueuingStrategy, ByteLengthQueuingStrategy,
  TextEncoderStream, TextDecoderStream, CompressionStream, DecompressionStream, Bun.ArrayBufferSink, Bun.FetchSession, MessageEvent, CloseEvent,
  ErrorEvent, BroadcastChannel, MessageChannel, MessagePort, WebSocket];
function membersOf(o, skipped) {
  const keys = Reflect.ownKeys(o).filter(key => !skipped.includes(key));
  const describe = key => {
    const { value, get, set, enumerable } = Object.getOwnPropertyDescriptor(o, key);
    const kind = typeof value === "function" ? `(${value.length})` : get ? (set ? " get set" : " get") : ` ${value}`;
    return `${String(key)}${kind}${enumerable ? "" : " hidden"}`;
  };
  return keys.map(describe).sort();
}
for (const C of classes) {
  log(C.name, C.length);
  for (const line of membersOf(C.prototype, ["constructor"])) log(C.name, line);
  for (const line of membersOf(C, ["prototype", "name", "length", Symbol.hasInstance])) log(C.name, "static", line);
}
const [reader, direct] = [new ReadableStream().values(), Promise.withResolvers()];
new ReadableStream({ type: "direct", pull: c => direct.resolve(c) }).getReader().read();
for (const o of [reader, new Headers().keys(), new FormData().keys(), await direct.promise])
  log(
    Object.prototype.toString.call(o),
    o instanceof Object,
    membersOf(o, []),
    membersOf(Object.getPrototypeOf(o) ?? {}, ["constructor"]),
  );
checkpoint();
