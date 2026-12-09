"use dough";
import { inside, ofBytes, shown, tagged } from "./stream-web-core.ts";

const { S, custom, isInvalid, roomIn, takes, enqueue, pullIfNeeded, forget, closeNow, closeReading, failReading, take, acquire, release, cancelReading } = inside;
const KINDS = { Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array, DataView }, VIEW = Symbol("view");
const misfit = (why, view) => $$coded("RangeError", "ERR_INVALID_ARG_VALUE", `The argument 'view' must ${why}. Received ${$$inspected(view)}`);
const illegal = () => $$coded("TypeError", "ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");

function countOf(given) {
  const count = Math.trunc(given);
  if (!(count >= 0 && count <= Number.MAX_SAFE_INTEGER)) throw new TypeError(`Value ${given} is outside the range [0, 9007199254740991]`);
  return count;
}

function mustBeView(name, it) {
  if (!ArrayBuffer.isView(it)) $$mustBe(name, "an instance of Buffer, TypedArray, or DataView", it);
}

function invalidate(s) {
  if (s.request) s.request[S] = s.request[VIEW] = null;
  s.request = null;
}

function queueCopy(s, into, from, length) {
  enqueue(s, new Uint8Array(into.buffer.slice(from, from + length)), length);
}

/** Nobody waits for it any more. */
function putBack(s) {
  const first = s.into.shift();
  if (first.filled > 0) queueCopy(s, first, first.offset, first.filled);
}

/** Whether it has enough now */
function fill(s, into) {
  const most = into.filled + Math.min(s.total, into.length - into.filled), whole = most - (most % into.width), isEnough = whole >= into.least;
  for (let left = (isEnough ? whole : most) - into.filled; left > 0; ) {
    const head = s.queue[0], count = Math.min(left, head.size);
    new Uint8Array(into.buffer, into.offset + into.filled, count).set(head.value.subarray(0, count));
    if (count === head.size) s.queue.shift();
    else (head.value = head.value.subarray(count)), (head.size -= count);
    s.total -= count;
    into.filled += count;
    left -= count;
  }
  return isEnough;
}

function filledFromQueue(s) {
  const all = [];
  while (s.into.length > 0 && s.total > 0) if (fill(s, s.into[0])) all.push(s.into.shift());
  return all;
}

const viewOf = into => new into.kind(into.buffer.transfer(), into.offset, into.filled / into.width);

function commit(s, into) {
  s.reader.asked.shift()[s.state === "closed" ? "close" : "chunk"](viewOf(into));
}

function pullInto(s, view, least, request) {
  const { byteOffset: offset, byteLength: length } = view, kind = KINDS[view[Symbol.toStringTag]], width = view.BYTES_PER_ELEMENT ?? 1;
  const into = { buffer: view.buffer.transfer(), offset, length, filled: 0, least: least * width, width, kind, isAwaited: true };
  if (s.into.length > 0) return s.into.push(into), s.reader.asked.push(request);
  if (s.state === "closed") return request.close(new kind(into.buffer, offset, 0));
  if (s.total > 0 && fill(s, into)) {
    const filled = viewOf(into);
    if (s.isClosing && s.total === 0) forget(s), closeNow(s);
    else pullIfNeeded(s);
    return request.chunk(filled);
  }
  if (s.isClosing) {
    const e = new TypeError("Cannot read into a view after close has been requested on the ReadableByteStreamController");
    return failReading(s, e), request.error(e);
  }
  s.into.push(into);
  s.reader.asked.push(request);
  pullIfNeeded(s);
}

function responded(s, count) {
  const first = s.into[0];
  invalidate(s);
  first.filled += count;
  if (s.state === "closed") {
    if (!first.isAwaited) s.into.shift();
    for (const each of s.reader?.bringsBuffers ? s.into.splice(0, s.reader.asked.length) : []) commit(s, each);
  } else if (!first.isAwaited) {
    putBack(s);
    for (const each of filledFromQueue(s)) commit(s, each);
  } else if (first.filled >= first.least) {
    const rest = first.filled % first.width;
    s.into.shift();
    first.filled -= rest;
    if (rest > 0) queueCopy(s, first, first.offset + first.filled, rest);
    for (const each of [first, ...filledFromQueue(s)]) commit(s, each);
  }
  pullIfNeeded(s);
}

export class ReadableStreamBYOBRequest {
  constructor() {
    throw illegal();
  }

  get view() {
    return this[VIEW];
  }

  respond(written) {
    const s = this[S], count = countOf(written);
    if (!s) throw isInvalid("This BYOB request has been invalidated");
    if (this[VIEW].buffer.detached) throw isInvalid("Cannot respond to a ReadableStreamBYOBRequest whose view has a detached ArrayBuffer");
    const first = s.into[0];
    if (s.state === "closed" && count !== 0) throw new TypeError("A closed byte stream's BYOB request can only be responded to with 0 bytes written");
    if (s.state !== "closed" && count === 0) throw new TypeError("A readable byte stream's BYOB request cannot be responded to with 0 bytes written");
    if (first.filled + count > first.length) throw new RangeError("The number of bytes written exceeds the remaining length of the BYOB request's view");
    first.buffer = first.buffer.transfer();
    responded(s, count);
  }

  respondWithNewView(view) {
    const s = this[S];
    mustBeView("view", view);
    if (!s) throw isInvalid("This BYOB request has been invalidated");
    if (view.buffer.detached) throw isInvalid("Cannot respond with a view whose ArrayBuffer is detached");
    const first = s.into[0], count = view.byteLength;
    if (s.state === "closed" && count !== 0) throw new TypeError("A closed byte stream's BYOB request can only be responded to with a zero-length view");
    if (s.state !== "closed" && count === 0) throw new TypeError("A readable byte stream's BYOB request cannot be responded to with a zero-length view");
    if (first.offset + first.filled !== view.byteOffset) throw misfit("match the BYOB request's current write position", view);
    if (first.buffer.byteLength !== view.buffer.byteLength) throw misfit("have the same buffer length as the BYOB request", view);
    if (first.filled + count > first.length) throw misfit("not exceed the remaining length of the BYOB request", view);
    first.buffer = view.buffer.transfer();
    responded(s, count);
  }

  [custom](depth, options, inspect) {
    return "ReadableStreamBYOBRequest " + inspect({ view: this[VIEW], controller: this[S]?.controller }, options);
  }
}

export class ReadableByteStreamController {
  constructor() {
    throw illegal();
  }

  get byobRequest() {
    const s = this[S], first = s.into[0];
    if (first && !s.request) s.request = Object.assign(Object.create(ReadableStreamBYOBRequest.prototype), { [S]: s, [VIEW]: new Uint8Array(first.buffer, first.offset + first.filled, first.length - first.filled) });
    return s.request;
  }

  get desiredSize() {
    return roomIn(this[S]);
  }

  close() {
    const s = this[S], first = s.into[0];
    if (!takes(s)) throw isInvalid("ReadableStream is already closed");
    if (s.total === 0 && first && first.filled % first.width !== 0) {
      const e = new TypeError("Cannot close a ReadableByteStreamController while a BYOB read request is partially filled");
      failReading(s, e);
      throw e;
    }
    closeReading(s);
  }

  enqueue(chunk) {
    const s = this[S], first = s.into[0];
    mustBeView("buffer", chunk);
    if (!$$isUnshared(chunk.buffer)) throw new TypeError("ReadableByteStreamController.enqueue does not accept a view over a SharedArrayBuffer");
    if (chunk.byteLength === 0) throw isInvalid("chunk ArrayBuffer is zero-length or detached");
    if (!takes(s)) throw isInvalid("ReadableStream is already closed");
    const { byteOffset, byteLength } = chunk, bytes = new Uint8Array(chunk.buffer.transfer(), byteOffset, byteLength);
    if (first) {
      $$check(!first.buffer.detached);
      invalidate(s);
      first.buffer = first.buffer.transfer();
      if (!first.isAwaited) putBack(s);
    }
    const asked = s.reader && !s.reader.bringsBuffers ? s.reader.asked : [];
    while (asked.length > 0 && s.total > 0) asked.shift().chunk(take(s));
    if (asked.length > 0) s.into.shift(), asked.shift().chunk(bytes);
    else enqueue(s, bytes, byteLength);
    for (const each of s.reader?.bringsBuffers ? filledFromQueue(s) : []) commit(s, each);
    pullIfNeeded(s);
  }

  error(e) {
    failReading(this[S], e);
  }

  [custom]() {
    return "ReadableByteStreamController {}";
  }
}

export class ReadableStreamBYOBReader {
  #stream;

  constructor(stream) {
    const s = stream[S];
    $$check(!s.isBranchOfBytes);
    if (s.reader === undefined && !s.into) throw new TypeError("A BYOB reader requires a ReadableStream with an underlying byte source");
    this[S] = Object.assign(acquire(s), { bringsBuffers: true });
    this.#stream = stream;
  }

  get closed() {
    return this[S].closed.promise;
  }

  cancel(reason) {
    return this[S].stream ? cancelReading(this[S].stream, reason) : Promise.reject(isInvalid("The reader is not attached to a stream"));
  }

  read(view, options) {
    const { promise, resolve, reject } = Promise.withResolvers(), s = this[S].stream;
    try {
      if (!ArrayBuffer.isView(view)) throw new TypeError("ReadableStreamBYOBReader.prototype.read requires an ArrayBufferView");
      const least = options?.min === undefined ? 1 : countOf(options.min);
      if (view.byteLength === 0) throw isInvalid("The view passed to read() must have a non-zero byteLength");
      if (least === 0) throw new TypeError("The 'min' option must be greater than 0");
      if (least > (view.length ?? view.byteLength)) throw new RangeError("The 'min' option cannot be larger than the view passed to read()");
      if (!s) throw isInvalid("The reader is not attached to a stream");
      s.isDisturbed = true;
      if (s.state === "errored") throw s.error;
      pullInto(s, view, least, { chunk: value => resolve({ value, done: false }), close: value => resolve({ value, done: true }), error: reject });
    } catch (e) {
      reject(e);
    }
    return promise;
  }

  releaseLock() {
    if (this[S].stream) release(this[S]);
  }

  [custom](depth, options, inspect) {
    return "ReadableStreamBYOBReader " + inspect({ stream: this[S].stream && this.#stream, readIntoRequests: this[S].asked.length, close: this.closed }, options);
  }
}

tagged(ReadableStreamBYOBReader, ReadableStreamBYOBRequest, ReadableByteStreamController);
shown(ReadableStreamBYOBReader, ({ [S]: r }) => ({ stream: r.stream?.face, readIntoRequests: r.asked.length, close: r.closed.promise }));
Object.assign(ofBytes, {
  Controller: ReadableByteStreamController,
  Reader: ReadableStreamBYOBReader,
  begin(source, strategy) {
    const allotted = source.autoAllocateChunkSize === undefined ? undefined : countOf(source.autoAllocateChunkSize);
    if (strategy?.size !== undefined) throw new RangeError("The queuing strategy of a readable byte stream cannot have a size function");
    if (allotted === 0) throw new TypeError("autoAllocateChunkSize must be greater than 0");
    return { into: [], request: null, allotted };
  },
  allot(s) {
    if (s.allotted !== undefined) s.into.push({ buffer: new ArrayBuffer(s.allotted), offset: 0, length: s.allotted, filled: 0, least: 1, width: 1, kind: Uint8Array, isAwaited: true });
  },
  clear(s) {
    invalidate(s);
    s.into = [];
  },
  release(s) {
    s.into.length = Math.min(s.into.length, 1);
    for (const first of s.into) first.isAwaited = false;
  },
});
