// Streams of the type "bytes", by the steps of the standard and of JSReadableByteStreamController.cpp.
// Spelled: ReadableByteStreamController|BYOB

// prettier-ignore
const { OURS, nothing, constructInEngine, asInterface, inspectsAs, invalidState, isDictionary, enforcedSize, anyBytesIn, copyOf, isListFull } = require("./interfaces");
const {
  OPEN,
  CLOSED,
  ERRORED,
  DONE,
  upon,
  Deferred,
  linked,
  detached,
  dataOfLock,
  Source,
  Lock,
} = require("./readable");

const { transferToFixedLength } = ArrayBuffer.prototype;
const notDetachable = () => new TypeError("Cannot transfer an ArrayBuffer that is not detachable");
function detachable(buffer) {
  if ($prelude.isWasmBuffer(buffer)) throw notDetachable();
  return buffer;
}
function moved(buffer) {
  if (!$prelude.isHost(buffer)) return transferToFixedLength.call(detachable(buffer));
  try {
    return buffer.transferToFixedLength();
  } catch (error) {
    throw error instanceof TypeError && !buffer.detached ? notDetachable() : error;
  }
}
function ownChunk({ buffer, byteOffset, byteLength }) {
  if (!$prelude.isHost(buffer)) return new Uint8Array(moved(buffer), byteOffset, byteLength);
  const whole = copyOf(anyBytesIn(moved(buffer)));
  return byteLength === whole.length ? whole : whole.subarray(byteOffset, byteOffset + byteLength);
}
const sizeOf = view => view.buffer.byteLength && view.byteLength;
const nameOfView = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get;
// prettier-ignore
const VIEWS = { __proto__: null, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array };
function classOfView(view) {
  const name = nameOfView.call(view);
  return name ? (VIEWS[name] ?? globalThis[name]) : DataView;
}

/** A pull-into descriptor. */
class Target {
  filled = 0;
  /** Its reader has been released. */
  isOrphan = false;
  constructor(buffer, offset, length, View, count) {
    [this.buffer, this.offset, this.length, this.View] = [buffer, offset, length, View];
    this.bufferSize = buffer.byteLength;
    this.unit = View.BYTES_PER_ELEMENT ?? 1;
    this.minimum = count * this.unit;
  }
  bytes(from, to) {
    return new Uint8Array(this.buffer, this.offset + from, to - from);
  }
  /** Each step that ends a request has moved the buffer already, so the program has no view of it. */
  result() {
    return new this.View(this.buffer, this.offset, this.filled / this.unit);
  }
}
class ByteSource extends Source {
  targets = [];
  #request;
  constructor(pull, cancel, limit, chunkSize) {
    super(pull, cancel, limit);
    this.chunkSize = chunkSize;
  }
  get isOfBytes() {
    return true;
  }
  /** The state of the BYOB request, or undefined. */
  get request() {
    const [first] = this.targets;
    if (first)
      return (this.#request ??= { source: this, view: first.bytes(first.filled, first.length), object: undefined });
  }
  /** Of a reader in the engine, or null. */
  get requestInEngine() {
    // A response must not pass chunks that are still here.
    this.outlet?.pour();
    return this.outlet?.controller.byobRequest ?? null;
  }
  #withdrawRequest() {
    if (this.#request) this.#request.source = this.#request.view = null;
    this.#request = undefined;
  }
  #dropTargets() {
    if (this.state === OPEN) (this.#withdrawRequest(), (this.targets.length = 0));
  }
  fail(error) {
    (this.#dropTargets(), super.fail(error));
  }
  cancel(reason) {
    return (this.#dropTargets(), super.cancel(reason));
  }
  onRelease = () => {
    if (this.targets.length) ((this.targets.length = 1), (this.targets[0].isOrphan = true));
  };
  close() {
    const [first] = this.targets;
    if (this.accepts() && !this.queue.total && first && first.filled % first.unit) {
      const error = new TypeError(
        "Cannot close a ReadableByteStreamController while a BYOB read request is partially filled",
      );
      throw (this.fail(error), error);
    }
    super.close();
  }
  read(request) {
    const size = this.chunkSize;
    if (size && this.state === OPEN && !this.queue.total)
      try {
        this.targets.push(new Target(new ArrayBuffer(size), 0, size, Uint8Array, 1));
      } catch (error) {
        return ((this.isDisturbed = true), request.reject(error));
      }
    super.read(request);
  }
  #add(bytes) {
    if (isListFull((this.queue.items.length >> 1) + 1, 32)) {
      const error = new RangeError("Out of memory");
      throw (this.fail(error), error);
    }
    if (!bytes.length) return;
    const { outlet } = this;
    if (outlet?.hasRoom) return outlet.controller.enqueue(bytes);
    this.queue.add(bytes, bytes.length);
    if (outlet) (outlet.pour(), this.pull());
  }
  #requeueOrphan() {
    const first = this.targets.shift();
    this.#add(copyOf(anyBytesIn(first.bytes(0, first.filled))));
  }
  /** Of a Uint8Array whose buffer nothing else has. */
  enqueue(bytes) {
    if (!this.accepts()) return;
    const [first] = this.targets;
    if (first) {
      if (!first.buffer.byteLength)
        throw new TypeError("Cannot enqueue after the pending BYOB request's buffer has been detached");
      if (this.#request) (this.#withdrawRequest(), (first.buffer = moved(first.buffer)));
      if (first.isOrphan) this.#requeueOrphan();
    }
    const { lock, outlet } = this;
    if (outlet) return this.#add(bytes);
    if (lock?.isBYOB) (this.#add(bytes), this.#commit(this.#fillTargets()));
    else {
      while (lock?.requests.length && this.queue.total) super.read(lock.requests.shift());
      if (lock?.requests.length) (this.targets.shift(), lock.requests.shift().resolve({ value: bytes, done: false }));
      else this.#add(bytes);
    }
    this.pull();
  }
  /** Whether it has enough. */
  #fill(target) {
    const { queue } = this;
    const most = Math.min(target.filled + queue.total, target.length);
    const aligned = most - (most % target.unit);
    for (const end = aligned >= target.minimum ? aligned : most; target.filled < end;) {
      const [head] = queue.items;
      const count = Math.min(end - target.filled, head.length);
      target.bytes(target.filled, (target.filled += count)).set(head.subarray(0, count));
      if (count === head.length) queue.take();
      else ((queue.items[0] = head.subarray(count)), (queue.items[1] -= count), (queue.total -= count));
    }
    return aligned >= target.minimum;
  }
  #fillTargets() {
    const full = [];
    while (this.targets.length && this.queue.total) if (this.#fill(this.targets[0])) full.push(this.targets.shift());
    return full;
  }
  #commit(targets) {
    for (const target of targets)
      this.lock?.requests.shift()?.resolve({ value: target.result(), done: this.state === CLOSED });
  }
  readInto(view, count, request) {
    this.isDisturbed = true;
    if (this.state === ERRORED) return request.reject(this.error);
    if (this.lock.isCrowded()) return request.reject(new RangeError("Out of memory"));
    const { buffer, byteOffset, byteLength } = view;
    let target;
    try {
      target = new Target(moved(buffer), byteOffset, byteLength, classOfView(view), count);
    } catch (error) {
      return request.reject(error);
    }
    const isFirst = !this.targets.length;
    if (isFirst && this.state === CLOSED) return request.resolve({ value: target.result(), done: true });
    if (isFirst && this.queue.total) {
      if (this.#fill(target)) {
        this.isClosing && !this.queue.total ? this.finish() : this.pull();
        return request.resolve({ value: target.result(), done: false });
      }
      if (this.isClosing) {
        const error = new TypeError(
          "Cannot read into a view after close has been requested on the ReadableByteStreamController",
        );
        return (this.fail(error), request.reject(error));
      }
    }
    (this.lock.requests.push(request), this.targets.push(target));
    if (isFirst) this.pull();
  }
  respond(count) {
    const [first] = this.targets;
    if (this.state === CLOSED && count)
      throw new TypeError("A closed byte stream's BYOB request can only be responded to with 0 bytes written");
    if (this.state !== CLOSED && !count)
      throw new TypeError("A readable byte stream's BYOB request cannot be responded to with 0 bytes written");
    if (first.filled + count > first.length)
      throw new RangeError("The number of bytes written exceeds the remaining length of the BYOB request's view");
    this.#respond(first.buffer, count);
  }
  respondWith(view) {
    const [[first], count] = [this.targets, view.byteLength];
    if (this.state === CLOSED && count)
      throw new TypeError("A closed byte stream's BYOB request can only be responded to with a zero-length view");
    if (this.state !== CLOSED && !count)
      throw new TypeError("A readable byte stream's BYOB request cannot be responded to with a zero-length view");
    const fault =
      first.offset + first.filled !== view.byteOffset
        ? "must match the BYOB request's current write position"
        : first.bufferSize !== view.buffer.byteLength
          ? "must have the same buffer length as the BYOB request"
          : first.filled + count > first.length && "must not exceed the remaining length of the BYOB request";
    if (fault) throw $ERR_INVALID_ARG_VALUE_RangeError("view", view, fault);
    this.#respond(view.buffer, count);
  }
  #respond(buffer, count) {
    const { targets, lock } = this;
    const [first] = targets;
    first.buffer = moved(buffer);
    first.filled += count;
    this.#withdrawRequest();
    if (this.state === CLOSED) {
      if (first.isOrphan) (targets.shift(), this.requestInEngine?.respond(0));
      if (lock?.isBYOB) this.#commit(targets.splice(0, lock.requests.length));
    } else if (first.isOrphan) (this.#requeueOrphan(), this.#commit(this.#fillTargets()));
    else if (first.filled >= first.minimum) {
      const end = targets.shift().filled;
      this.#add(copyOf(anyBytesIn(first.bytes((first.filled -= end % first.unit), end))));
      this.#commit([first, ...this.#fillTargets()]);
    }
    this.pull();
  }
  branches(fork) {
    let [isReading, again] = [false, [false, false]];
    /** The bytes go to the request of that branch, if there is one. */
    function share(value, n, isIntoRequest) {
      again = [false, false];
      const [own, other] = isIntoRequest && n ? [branches[1], branches[0]] : branches;
      try {
        const copy = other.state === OPEN && (isIntoRequest || own.state === OPEN ? copyOf(value) : value);
        if (own.state === OPEN) isIntoRequest ? own.respondWith(value) : own.enqueue(value);
        if (copy) other.enqueue(copy);
      } catch (error) {
        return fork.fail(error);
      }
      isReading = false;
      if (again[0] || again[1]) pull(again[0] ? 0 : 1);
    }
    function end(value, n) {
      isReading = false;
      const open = branches.filter(branch => branch.state === OPEN);
      for (const branch of open) branch.close();
      for (const branch of open)
        if (value && branch === branches[n]) branch.respondWith(value);
        else (branch.targets.length ? branch : branch.requestInEngine)?.respond(0);
      fork.settle();
    }
    const read = n => {
      const view = branches[n].request?.view;
      if (fork.lock.isBYOB !== !!view) {
        // A stream that the engine has seen would move there once it is free.
        ((this.isHeld = true), fork.lock.release(), (this.isHeld = false));
        ((fork.lock = new Lock(this, !!view)), fork.passErrorOn());
      }
      const request = {
        resolve: ({ value, done }) => (done ? linked(() => end(value, n)) : upon(DONE, () => share(value, n, !!view))),
        reject: nothing,
      };
      view ? this.readInto(view, 1, request) : this.read(request);
    };
    const pull = n => (isReading ? (again[n] = true) : ((isReading = true), linked(() => read(n))), DONE);
    const branches = [0, 1].map(n =>
      new ByteSource(
        () => pull(n),
        reason => fork.cancel(n, reason),
        0,
      ).start(),
    );
    return branches;
  }
}

const notAView = (name, x) => $ERR_INVALID_ARG_TYPE(name, ["Buffer", "TypedArray", "DataView"], x);
class ReadableByteStreamController {
  #source;
  constructor(key = undefined, source) {
    if (key !== OURS) return constructInEngine(ReadableByteStreamController, new.target, []);
    this.#source = source;
  }
  #open() {
    if (this.#source.accepts()) return this.#source;
    throw invalidState("ReadableStream is already closed");
  }
  get byobRequest() {
    const { request } = this.#source;
    return request
      ? (request.object ??= new ReadableStreamBYOBRequest(OURS, request, this))
      : this.#source.requestInEngine;
  }
  get desiredSize() {
    return this.#source.desiredSize;
  }
  close() {
    this.#open().close();
  }
  enqueue(...args) {
    const [chunk] = args;
    if ($prelude.canMoveBytes(chunk)) return void this.#open().enqueue($prelude.moveBytes(chunk));
    if (!args.length) throw new TypeError("Not enough arguments");
    if (!ArrayBuffer.isView(chunk)) throw notAView("buffer", chunk);
    if (!(chunk.buffer instanceof ArrayBuffer))
      throw new TypeError("ReadableByteStreamController.enqueue does not accept a view over a SharedArrayBuffer");
    if (!sizeOf(chunk)) throw invalidState("chunk ArrayBuffer is zero-length or detached");
    this.#open().enqueue(ownChunk(chunk));
  }
  error(error = undefined) {
    this.#source.fail(error);
  }
  static {
    const isOurs = o => $isObject(o) && #source in o;
    inspectsAs(asInterface(this, isOurs), o => isOurs(o) && {});
    Object.defineProperty(this.prototype.enqueue, "length", { value: 1 });
  }
}
class ReadableStreamBYOBRequest {
  #request;
  #controller;
  constructor(key = undefined, request, controller) {
    if (key !== OURS) return constructInEngine(ReadableStreamBYOBRequest, new.target, []);
    [this.#request, this.#controller] = [request, controller];
  }
  #source() {
    if (this.#request.source) return this.#request.source;
    throw invalidState("This BYOB request has been invalidated");
  }
  get view() {
    return this.#request.view;
  }
  respond(written = undefined) {
    const [count, source] = [enforcedSize(written), this.#source()];
    if (this.#request.view.buffer.detached)
      throw invalidState("Cannot respond to a ReadableStreamBYOBRequest whose view has a detached ArrayBuffer");
    source.respond(count);
  }
  respondWithNewView(view = undefined) {
    if (!ArrayBuffer.isView(view)) throw notAView("view", view);
    const source = this.#source();
    if (view.buffer.detached) throw invalidState("Cannot respond with a view whose ArrayBuffer is detached");
    source.respondWith(view);
  }
  static {
    const isOurs = o => $isObject(o) && #request in o;
    const dataOf = o =>
      isOurs(o) && { view: o.#request.view, controller: o.#request.source ? o.#controller : undefined };
    inspectsAs(asInterface(this, isOurs), dataOf);
    for (const key of ["respond", "respondWithNewView"])
      Object.defineProperty(this.prototype[key], "length", { value: 1 });
  }
}
/** The least count of elements to read. */
function minimumOf(view, options) {
  if (!ArrayBuffer.isView(view))
    throw new TypeError("ReadableStreamBYOBReader.prototype.read requires an ArrayBufferView");
  if (!isDictionary(options)) throw new TypeError("ReadableStreamBYOBReader.prototype.read options must be an object");
  const { min = 1 } = options ?? { min: 1 };
  const count = enforcedSize(min);
  if (!sizeOf(view)) throw invalidState("The view passed to read() must have a non-zero byteLength");
  if (!count) throw new TypeError("The 'min' option must be greater than 0");
  if (count * (classOfView(view).BYTES_PER_ELEMENT ?? 1) <= view.byteLength) return count;
  throw new RangeError("The 'min' option cannot be larger than the view passed to read()");
}
class ReadableStreamBYOBReader {
  #lock;
  #stream;
  constructor(stream) {
    const source = $readableStateOf(stream, true);
    if (!source) return constructInEngine(ReadableStreamBYOBReader, new.target, [stream]);
    if (!source.isOfBytes && !source.isLocked)
      throw new TypeError("A BYOB reader requires a ReadableStream with an underlying byte source");
    [this.#lock, this.#stream] = [new Lock(source, true), stream];
  }
  get closed() {
    return this.#lock.closed.promise;
  }
  cancel(reason = undefined) {
    return this.#lock.source?.cancel(reason) ?? detached();
  }
  read(view = undefined, options) {
    const request = new Deferred();
    try {
      const count = minimumOf(view, options);
      if (!this.#lock.source) return detached();
      this.#lock.source.readInto(view, count, request);
    } catch (error) {
      request.reject(error);
    }
    return request.promise;
  }
  releaseLock() {
    this.#stream = this.#lock.release();
  }
  static {
    const isOurs = o => $isObject(o) && #lock in o;
    inspectsAs(asInterface(this, isOurs), o => isOurs(o) && dataOfLock(o.#lock, o.#stream, "readIntoRequests"));
    Object.defineProperty(this.prototype.read, "length", { value: 1 });
  }
}

$provide("ReadableByteStreamController", ReadableByteStreamController);
$provide("ReadableStreamBYOBReader", ReadableStreamBYOBReader);
$provide("ReadableStreamBYOBRequest", ReadableStreamBYOBRequest);
module.exports = { ownChunk, ByteSource, ReadableByteStreamController, ReadableStreamBYOBReader };
