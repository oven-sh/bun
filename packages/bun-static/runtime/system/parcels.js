// Messages between static threads, as envelope.rs and transfer_list.rs of src/jsc/webcore.
// static_tier/parcels.h writes and reads plain data. If to read a value may run code, or fail, it gets a copy of that.

const types = require("node:util/types");
const { Copier, ERRORS, VIEWS, define, hasMarks, primitiveIn, refusal, read } = require("./cloning");
const { codedTypeError, copyOf } = require("./interfaces");
const { messageEvent } = require("./events");
const { closeHandle, sendDraft, takeNotices } = require("./mailbox");

/** Those before FIRST_LEAF of parcels.h are made before their parts, which may lead back to them. */
// prettier-ignore
const Kind = { RECORD: 0, LIST: 1, MAP: 2, SET: 3, BIGINT: 8, DATE: 9, BUFFER: 10, SHARED: 11, VIEW: 12, PORT: 13, PATTERN: 14, ERROR: 15, BOXED: 16, SERIALIZED: 17, OWN_PORT: 18 };

/** It arrives as a view, which cannot be longer. */
const MAX_BUFFER = 2 ** 31 - 1;

const stateOf = x => require("./threadPorts").stateOf(x);
const isPort = x => !!$hasPortBrand?.(x);

// Transfer lists

const typeError = () => new TypeError("Type error");
const invalidTransferable = () => refusal("Found invalid value in transferList.");
const isIterable = x => $isObject(x) && typeof x[Symbol.iterator] === "function";

function readSequence(given) {
  if (!$isObject(given)) throw codedTypeError("ERR_INVALID_ARG_TYPE", "Value is not a sequence");
  if (!isIterable(given)) throw typeError();
  const list = $itemsForCaller(given, item => !$isObject(item));
  if (list.length && !$isObject(list.at(-1))) throw typeError();
  return list;
}

function memberForCaller(x, key) {
  return $isObject(x) && x[key];
}

function readIterable(given, name, errorForPrimitive) {
  function need(isFine) {
    if (!isFine) throw codedTypeError("ERR_INVALID_ARG_TYPE", `Optional ${name} argument must be an iterable`);
  }
  const method = memberForCaller(given, Symbol.iterator);
  const iterator = typeof method === "function" && method.call(given);
  const next = memberForCaller(iterator, "next");
  need(typeof next === "function");
  for (const list = []; ;) {
    const result = next.call(iterator);
    if ((need($isObject(result)), result.done)) return list;
    const { value } = result;
    if (!$isObject(value)) throw errorForPrimitive();
    list.push(value);
  }
}

const readMember = ({ transfer }, errorForPrimitive) =>
  transfer === undefined ? undefined : readIterable(transfer, "options.transfer", errorForPrimitive);

function listForPort(options, source) {
  if (options == null) return;
  const list =
    !$isObject(options) || isIterable(options)
      ? readIterable(options, "transferList", invalidTransferable)
      : readMember(options, invalidTransferable);
  list?.forEach(item => {
    if (item === source) throw refusal("Transfer list contains source port");
    if (isPort(item)) checkPort(item);
    else if (!types.isAnyArrayBuffer(item)) throw invalidTransferable();
  });
  return list;
}

function listForWorker(options) {
  if (options == null) return;
  if (isIterable(options)) return readSequence(options);
  if (!$isObject(options)) throw typeError();
  if ("transfer" in options) return readSequence(options.transfer);
}

function listForScope(options) {
  if (options == null) return;
  if (isIterable(options)) return readSequence(options);
  if (!$isObject(options)) throw typeError();
  return readMember(options, typeError);
}

let untransferable;

function markAsUntransferable(x) {
  if ($isObject(x)) (untransferable ??= new WeakSet()).add(x);
  // For structuredClone.
  $inEngine("node:worker_threads.markAsUntransferable")(x);
}

const isMarkedAsUntransferable = x => !!untransferable?.has(x);
const isDetached = buffer =>
  $prelude.isHost(buffer) ? read(ArrayBuffer, "detached", buffer) : $prelude.isDetached(buffer);

function checkPort(port) {
  if (stateOf(port).isGone) throw refusal("MessagePort in transfer list is already detached");
}

function checkList(list) {
  const seen = list.length > 1 ? new Set() : undefined;
  for (const item of list) {
    if (isMarkedAsUntransferable(item)) throw refusal("Cannot transfer object marked as untransferable");
    if (isPort(item)) checkPort(item);
    else if (!types.isArrayBuffer(item) || isDetached(item)) throw refusal();
    else if ($prelude.isWasmBuffer(item)) throw new TypeError("Cannot transfer a WebAssembly.Memory");
    if (seen?.has(item))
      throw refusal(`Transfer list contains duplicate ${isPort(item) ? "MessagePort" : "ArrayBuffer"}`);
    seen?.add(item);
  }
}

// Writing

/** What only the engine can take apart. */
class Serialized {
  constructor(x) {
    this.bytes = copyOf($inEngine("bun:jsc.serialize")(x, { binaryType: "nodebuffer" }));
  }

  get [Symbol.toStringTag]() {
    return "Serialized";
  }
}

/** Its class, its buffer, its offset and its length. */
function factsOfView(x) {
  const words = $prelude.wordsOf(x);
  const [C, view] = [types.isDataView(x) ? DataView : Int8Array, words ?? x];
  const hasTag = words && (x instanceof BigInt64Array || x instanceof BigUint64Array);
  const name = hasTag ? x[Symbol.toStringTag] : C === DataView ? "DataView" : read(C, Symbol.toStringTag, x);
  const buffer = read(C, "buffer", view);
  if (types.isArrayBuffer(buffer) && isDetached(buffer)) return [name, buffer];
  const length = read(C, C === DataView ? "byteLength" : "length", view);
  return [name, buffer, read(C, "byteOffset", view), words ? length / 2 : length];
}

const BUILT_IN_TAG = /Iterator|WeakRef|FinalizationRegistry|DisposableStack|Module|\./;
const isOddBuffer = x => types.isArrayBuffer(x) && !(x instanceof ArrayBuffer);

class ThreadCopier extends Copier {
  /** The engine cannot start over. */
  calls = 1;

  special(x) {
    if (types.isSharedArrayBuffer(x)) {
      if ($prelude.placeOfShared(x)) return x;
      throw refusal("A static worker cannot share a buffer that can grow, is of WebAssembly or is larger than 512 MB.");
    }
    if (!$prelude.isHost(x) && !$prelude.wordsOf(x) && !isOddBuffer($prelude.knownBufferOf(x)))
      return $prelude.isNative(x) && !isPort(x) ? new Serialized(x) : undefined;
    if (ArrayBuffer.isView(x)) {
      const [name, buffer, offset, length] = factsOfView(x);
      return buffer.resizable ? new Serialized(x) : new View([name, this.copy(buffer), offset, length]);
    }
    // It may hold what the engine knows nothing of.
    if (types.isMap(x) || types.isSet(x)) return;
    const prototype = !types.isProxy(x) && Object.getPrototypeOf(x);
    if (prototype === Array.prototype && Array.isArray(x)) return;
    const isRecord = prototype === Object.prototype && Object.prototype.toString.call(x) === "[object Object]";
    return isRecord ? this.copyProperties(x, {}) : new Serialized(x);
  }

  unknown(x) {
    if (types.isArrayBuffer(x) && !isDetached(x)) return new Uint8Array(new Uint8Array(x)).buffer;
    const isTagged = Symbol.toStringTag in x && !BUILT_IN_TAG.test(Object.prototype.toString.call(x));
    return isTagged && Object.keys(x).length ? this.copyProperties(x, {}) : new Serialized(x);
  }
}

/** Of the engine's. */
class View {
  constructor(facts) {
    this.facts = facts;
  }

  get [Symbol.toStringTag]() {
    return "View";
  }
}

function withProperties(parts, x) {
  for (const key of Object.keys(x)) parts.push(key, x[key]);
  return parts;
}

function partsOfTable(x, isMap) {
  const parts = [isMap ? Kind.MAP : Kind.SET, 0];
  if (isMap) Map.prototype.forEach.call(x, (value, key) => parts.push(key, value));
  else Set.prototype.forEach.call(x, value => parts.push(value));
  parts[1] = parts.length;
  return withProperties(parts, x);
}

/** What only a copy is sure to be harmless of. */
function partsOfCopy(x) {
  if (x instanceof Serialized) return [Kind.SERIALIZED, x.bytes];
  if (x instanceof View) return [Kind.VIEW, ...x.facts];
  if (Array.isArray(x)) return withProperties([Kind.LIST, x.length], x);
  if (types.isBoxedPrimitive(x)) return [Kind.BOXED, primitiveIn(x)];
  if (!types.isNativeError(x)) return withProperties([Kind.RECORD], x);
  const kind = ERRORS.findIndex(C => C.prototype === Object.getPrototypeOf(x));
  const own = key => (Object.hasOwn(x, key) ? x[key] : undefined);
  return [Kind.ERROR, kind, ...["message", "line", "column", "sourceURL", "stack"].map(own)];
}

/** Of the message that is being written. The handles are those of the ports, and then of the blocks of shared buffers. */
let handles, ports, isCopy;

/** Undefined gives up. */
function partsOf(x) {
  if (typeof x === "bigint") return [Kind.BIGINT, x < 0n, (x < 0n ? -x : x).toString(16)];
  if (typeof x !== "object" || $prelude.partsOfProxy(x)) return;
  if ($prelude.isNative(x)) return ports?.get(x);
  if (types.isDataView(x) && !(x instanceof DataView)) return;
  if (ArrayBuffer.isView(x)) return [Kind.VIEW, ...factsOfView(x)];
  if (types.isArrayBuffer(x)) {
    if ($prelude.sizeOfBuffer(x) > MAX_BUFFER) throw refusal();
    return isDetached(x) ? undefined : [Kind.BUFFER, $prelude.contentsOf(x)];
  }
  if (types.isDate(x)) return [Kind.DATE, Date.prototype.getTime.call(x)];
  if (types.isRegExp(x))
    return isCopy || (Object.getPrototypeOf(x) === RegExp.prototype && Reflect.ownKeys(x).length === 1)
      ? [Kind.PATTERN, x.source, x.flags]
      : undefined;
  const isMap = types.isMap(x);
  if (isMap || types.isSet(x)) return isCopy || !Object.keys(x).length ? partsOfTable(x, isMap) : undefined;
  const place = $prelude.placeOfShared(x);
  if (!place) return isCopy ? partsOfCopy(x) : undefined;
  const { window } = place;
  if (handles[window.attachment] !== window.handle) window.attachment = handles.push(window.handle) - 1;
  return [Kind.SHARED, window.attachment, place.offset, $prelude.sizeOfBuffer(x)];
}

function write(x, listed, isOfCopier, extra, portKind) {
  // A built-in that the program has replaced may post another message meanwhile.
  const [outerHandles, outerPorts, wasCopy] = [handles, ports, isCopy];
  const moved = portKind === Kind.PORT ? listed : undefined;
  const own = extra ? [extra] : (moved?.map(port => stateOf(port).handle) ?? []);
  [handles, ports, isCopy] = [
    own,
    listed?.length ? new Map(listed.map((port, n) => [port, [portKind, n]])) : undefined,
    isOfCopier,
  ];
  try {
    const isWritten = $prelude.writeParcel(x, partsOf, own, isOfCopier);
    if (isWritten === undefined) throw typeError();
    if (!isWritten) return false;
  } finally {
    [handles, ports, isCopy] = [outerHandles, outerPorts, wasCopy];
  }
  moved?.forEach(port => stateOf(port).disentangle(port));
  for (let n = 0; n < own.length; n++) $sys.attachToDraft(n, own[n]);
  // The blocks would go with their buffers.
  return ($sys.keepAlive(x), true);
}

const { transfer } = ArrayBuffer.prototype;

/** Makes the draft that the next "sendDraft" sends. A message without a list can take the bare handle of a port along. */
function pack(x, list, extra, portKind = Kind.PORT) {
  if (list) checkList(list);
  const [listed, buffers] = [list?.filter(isPort), list?.filter(item => !isPort(item))];
  if (hasMarks() || !write(x, listed, false, extra, portKind)) {
    const copier = new ThreadCopier();
    listed?.forEach(port => copier.copies.set(port, port));
    buffers?.forEach(buffer => $prelude.isHost(buffer) || copier.copies.set(buffer, buffer));
    const copy = copier.copy(x);
    listed?.forEach(checkPort);
    if (buffers?.some(isDetached)) throw refusal("ArrayBuffer in transfer list was detached during serialization");
    if (!write(copy, listed, true, extra, portKind)) throw new RangeError("Maximum call stack size exceeded.");
  }
  buffers?.forEach(buffer => transfer.call(buffer, 0));
}

// Reading

/** Of the message that is open, as far as they have been taken: ports, and windows of shared buffers. */
let attachments;
/** Those that structuredClone was told to transfer. As in Bun, each is its own copy. */
let ownPorts;

function attachment(n) {
  if (attachments[n]) return attachments[n];
  const handle = $sys.takeAttachment(n);
  return (attachments[n] = $sys.sizeOfSharedBlock(handle)
    ? require("./sharedBuffers").windowFor(handle)
    : require("./threadPorts").newPort(handle));
}

function fill(o, parts, from) {
  for (let n = from; n < parts.length; n += 2)
    if (parts[n] in o) define(o, parts[n], parts[n + 1], true);
    else o[parts[n]] = parts[n + 1];
  return o;
}

function buildError([kind, message, line, column, file, stack]) {
  const error = new ERRORS[kind](message);
  (define(error, "line", line, false), define(error, "column", column, false));
  if (file !== undefined) define(error, "sourceURL", file, false);
  return define(error, "stack", stack, false);
}

/** For a container, it is first called without parts, and then with them and with its result. */
function build(kind, parts, o) {
  switch (kind) {
    case Kind.RECORD:
      return parts ? fill(o, parts, 0) : {};
    case Kind.LIST:
      return parts ? ((o.length = parts[0]), fill(o, parts, 1)) : [];
    case Kind.MAP:
      if (!parts) return new Map();
      for (let n = 1; n < parts[0] - 1; n += 2) o.set(parts[n], parts[n + 1]);
      return fill(o, parts, parts[0] - 1);
    case Kind.SET:
      if (!parts) return new Set();
      for (let n = 1; n < parts[0] - 1; n++) o.add(parts[n]);
      return fill(o, parts, parts[0] - 1);
    case Kind.BIGINT:
      return parts[0] ? -BigInt(`0x${parts[1]}`) : BigInt(`0x${parts[1]}`);
    case Kind.DATE:
      return new Date(parts[0]);
    case Kind.BUFFER:
      return read(Int8Array, "buffer", parts[0]);
    case Kind.VIEW:
      return new (VIEWS[parts[0]] ?? { DataView, BigInt64Array, BigUint64Array, Float16Array }[parts[0]])(
        parts[1],
        parts[2],
        parts[3],
      );
    case Kind.SHARED:
      return require("./sharedBuffers").bufferIn(attachment(parts[0]), parts[1], parts[2]);
    case Kind.PORT:
      return attachment(parts[0]);
    case Kind.OWN_PORT:
      return ownPorts[parts[0]];
    case Kind.PATTERN:
      return new RegExp(parts[0], parts[1]);
    case Kind.ERROR:
      return buildError(parts);
    case Kind.BOXED:
      return Object(parts[0]);
    case Kind.SERIALIZED:
      return $inEngine("bun:jsc.deserialize")(parts[0]);
  }
}

/** Reads the message that is open, which has so many attachments, and closes it. The array gets all of its ports. */
function unpack(count, allPorts) {
  if (count) attachments = Array(count).fill();
  try {
    const x = $prelude.readParcel(build);
    if (x === build) throw new RangeError("Out of memory");
    for (let n = 0; allPorts && n < count && isPort(attachment(n)); n++) allPorts.push(attachments[n]);
    return x;
  } finally {
    if (count) ((attachments = undefined), $sys.closeMessage(), takeNotices());
  }
}

function unpackEvent(count) {
  const allPorts = count ? [] : undefined;
  try {
    return messageEvent("message", unpack(count, allPorts), "", allPorts && Object.freeze(allPorts));
  } catch {
    return messageEvent("messageerror", null);
  }
}

/** For structuredClone, if it transfers a port. */
function cloneThroughPipe(x, list) {
  const [near, far] = (pack(x, list, undefined, Kind.OWN_PORT), $sys.newPorts());
  const outer = ownPorts;
  try {
    ownPorts = list.filter(isPort);
    return (sendDraft(near), unpack($sys.openMessage(far, false)));
  } finally {
    (closeHandle(near), closeHandle(far), (ownPorts = outer));
  }
}

// prettier-ignore
module.exports = { cloneThroughPipe, readSequence, listForPort, listForWorker, listForScope, markAsUntransferable, isMarkedAsUntransferable, pack, unpack, unpackEvent };
