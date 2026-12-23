// SharedArrayBuffer and Atomics among static threads. A buffer is a range of a window: pages of the heap that show a block of the arena.

const { isTypedArray } = require("node:util/types");
const { takeNotices, setReceiver, closeHandle } = require("./mailbox");

const [BLOCK_UNIT, ALIGNMENT] = [32768, 16];

/** Weak sets of one window each, by the number of its block. */
const windows = new Map();
let limit = 64;

/** Takes the handle. */
function windowFor(handle) {
  const number = $sys.numberOfSharedBlock(handle);
  const known = windows.has(number) && $prelude.firstKey(windows.get(number));
  if (known) return (closeHandle(handle), known);
  const bytes = $prelude.openWindow(handle) ?? ($prelude.collectFully(), $prelude.openWindow(handle));
  if (!bytes) throw (closeHandle(handle), new RangeError("Out of memory"));
  if (windows.size > limit) {
    for (const [key, set] of windows) if (!$prelude.firstKey(set)) windows.delete(key);
    limit = 2 * windows.size + 64;
  }
  // The last is for parcels.js.
  const window = { handle, bytes, attachment: 0 };
  return (windows.set(number, new WeakSet().add(window)), window);
}

function newWindow(size) {
  const handle = $sys.newSharedBlock(size) || ($prelude.collectFully(), $sys.newSharedBlock(size));
  if (!handle) throw new RangeError("Out of memory");
  return windowFor(handle);
}

const bufferIn = (window, offset, length) => $prelude.sharedBufferIn(window.bytes, offset, length, { window, offset });

/** Small buffers are cut from these. One of them keeps all others, so tiny ones only share the first page of a block. */
const commons = [4096, BLOCK_UNIT].map(room => ({ window: undefined, used: 0, room }));

function newSharedBuffer(length) {
  if (length > BLOCK_UNIT / 4) return bufferIn(newWindow(length), 0, length);
  const common = commons[+(length > 64)];
  if (!common.window || common.used + length > common.room) [common.window, common.used] = [newWindow(BLOCK_UNIT), 0];
  const buffer = bufferIn(common.window, common.used, length);
  return ((common.used += Math.ceil(length / ALIGNMENT) * ALIGNMENT), buffer);
}

function slice(buffer, start, end) {
  if (!$prelude.placeOfShared(buffer) || buffer.constructor !== SharedArrayBuffer) return;
  const range = new Uint8Array(buffer).subarray(start, end);
  const copy = newSharedBuffer(range.length);
  return (new Uint8Array(copy).set(range), copy);
}

// Atomics

const OUTCOMES = ["not-equal", "timed-out", "ok"];
const OPERATIONS = ["load", "store", "exchange", "compareExchange", "add", "sub", "and", "or", "xor"];
const MAX_DELAY = 2 ** 31 - 1;

const operands = new DataView(new ArrayBuffer(16));
const [narrow, wide, both] = [4, 8, 16].map(length => new Uint8Array(operands.buffer, 0, length));

class Waiter {
  constructor(handle, resolve, milliseconds) {
    [this.handle, this.resolve, this.timer] = [handle, resolve];
    (setReceiver(handle, this), $prelude.expectEvents(1));
    if (milliseconds < Infinity) this.#endAt(performance.now() + milliseconds);
  }

  #endAt(deadline) {
    const left = deadline - performance.now();
    if (left <= 0 && this.timer) return this.#end();
    this.timer = setTimeout(() => this.#endAt(deadline), Math.min(Math.max(Math.ceil(left), 1), MAX_DELAY)).unref();
  }

  #end() {
    const wasNotified = closeHandle(this.handle);
    ((this.handle = 0), clearTimeout(this.timer), $prelude.expectEvents(-1));
    this.resolve(wasNotified ? "ok" : "timed-out");
  }

  hearOfMessages() {
    if ($sys.wasNotified(this.handle)) this.#end();
  }

  hearOfClose() {}
}

function waitAsync(block, offset, expected, milliseconds) {
  const handle = $sys.listenForNotify(block, offset, expected);
  if (!handle) return { async: false, value: "not-equal" };
  return { async: true, value: new Promise(resolve => new Waiter(handle, resolve, milliseconds)) };
}

const [bufferOf, tagOf, sizeOf, offsetOf] = ["buffer", Symbol.toStringTag, "byteLength", "byteOffset"].map(
  key => Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), key).get,
);
const toBigInt = x => (typeof x === "bigint" ? x : BigInt.asIntN(2 ** 20, x));

/** Undefined leaves a call to the engine, which knows nothing of those that wait here. */
function atomically(name, list, at, x, y) {
  if (!isTypedArray(list)) return;
  const words = $prelude.wordsOf(list);
  const view = words ?? list;
  const place = $prelude.placeOfShared($prelude.isHost(view) ? bufferOf.call(view) : $prelude.knownBufferOf(view));
  if (!place) return $prelude.engineLeads() ? undefined : require("./memory").atomically(name, list, at, x, y);

  const kind = words ? list[Symbol.toStringTag] : tagOf.call(list);
  const isWide = kind[0] === "B";
  const operation = isWide ? OPERATIONS.indexOf(name) : -1;
  const concernsWaiters = name === "wait" || name === "waitAsync" || name === "notify";
  if (concernsWaiters ? kind !== "Int32Array" && kind !== "BigInt64Array" : !isWide || operation < 0) return;
  const index = Math.trunc(at) || 0;
  const start = index * (isWide ? 8 : 4);
  if (start < 0 || start >= sizeOf.call(view)) return $prelude.engine("call", Atomics[name], Atomics, list, index);
  const [block, offset] = [place.window.handle, place.offset + offsetOf.call(view) + start];
  let result;

  if (name === "notify") {
    result = $sys.notifyWaiters(block, offset, x === undefined ? Infinity : Math.trunc(x) || 0);
    takeNotices();
  } else if (concernsWaiters) {
    const value = isWide ? BigInt.asIntN(64, x) : +x | 0;
    const given = +y;
    const [expected, milliseconds] = [isWide ? wide : narrow, given === given ? given : Infinity];
    if (milliseconds <= 0) {
      const outcome = (isWide ? atomically("load", list, index) : list[index]) === value ? "timed-out" : "not-equal";
      return name === "wait" ? outcome : { async: false, value: outcome };
    }
    isWide ? operands.setBigInt64(0, value, true) : operands.setInt32(0, value, true);
    if (name === "wait") result = OUTCOMES[$sys.waitForNotify(block, offset, expected, milliseconds)];
    else result = waitAsync(block, offset, expected, milliseconds);
  } else {
    const [first, second] = [name === "load" ? 0n : toBigInt(x), name === "compareExchange" ? toBigInt(y) : 0n];
    (operands.setBigInt64(0, first, true), operands.setBigInt64(8, second, true));
    $sys.wideAtomically(block, offset, operation, both);
    result =
      name === "store"
        ? first
        : kind === "BigInt64Array"
          ? operands.getBigInt64(0, true)
          : operands.getBigUint64(0, true);
  }
  return ($sys.keepAlive(place), result);
}

module.exports = { windowFor, bufferIn, newSharedBuffer, slice, atomically };
