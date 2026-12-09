"use strict";
// What sends clones as messages.
const errors = require("internal/errors");
const { EventTarget, Event, handlerProperty, trusted, watchListeners } = require("internal/web");
const { dispatchAt, newMessage, shut } = binding.events();
const { isAnyArrayBuffer } = require("internal/types");
const permit = Symbol();
const NOTHING = Object.freeze([]);
let lineOf, lineToSend, isPort, isGone, detach, insist;

const badType = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
const refuse = message => new DOMException(message, "DataCloneError");
const notListed = () => refuse("Object that needs transfer was found in message but not listed in transferList");
const detached = () => refuse("MessagePort in transfer list is already detached");

const CARRIED = ["addresses", "certificates", "crypto-keys", "webcrypto"];

function describe(o, ports) {
  if (ports.includes(o)) return ["port", ports.indexOf(o)];
  binding.expectCloneable(o);
  if (binding.privateName("carryAs") in o) return o[binding.privateName("carryAs")]();
  if (isPort(o)) throw notListed();
  if (binding.isHistogram(o)) return ["histogram", ...require("internal/node-natives").ofHistograms().share(o)];
  const record = require("internal/records").encode(o, false);
  return record && ["record", new Uint8Array(record)];
}

function revive([kind, ...parts], ports) {
  if (CARRIED.includes(kind)) return require("internal/" + kind).revive(...parts);
  if (kind === "histogram") return require("internal/node-natives").ofHistograms().over(...parts);
  return kind === "port" ? ports[parts[0]] : require("internal/records").decode(parts[0], 0)[0];
}

function encode(o, isStored) {
  if (isPort(o)) return describe(o, NOTHING);
  return require("internal/addresses").BlockList.isBlockList(o) ? null : require("internal/records").encode(o, isStored);
}

/** Another process gets no blobs. */
const encodeForProcess = (o, isStored = false) => (binding.net().isBlob(o) ? null : encode(o, isStored));

exports.encodeForProcess = encodeForProcess;
exports.serialize = (value, isStored = true, isForProcess = false, isShared = false) =>
  binding.serialize(value, o => (isForProcess ? encodeForProcess : encode)(o, isStored), isShared);
exports.deserialize = bytes => binding.deserialize(bytes, (all, at) => require("internal/records").decode(all, at));

function sequenceOf(list) {
  if (Object(list) !== list) throw badType("Value is not a sequence");
  const method = list[Symbol.iterator], iterator = typeof method === "function" ? method.call(list) : undefined, all = [];
  if (Object(iterator) !== iterator || typeof iterator.next !== "function") throw new TypeError("Type error");
  for (const each of { [Symbol.iterator]: () => iterator }) {
    if (Object(each) !== each) throw new TypeError("Type error");
    all.push(each);
  }
  return all;
}

/** The second argument of a `postMessage`. `ofList` reads it if it is the list, `ofOptions` if it may have one. */
function transferIn(options, ofList, ofOptions) {
  if (options == null) return NOTHING;
  if (Object(options) !== options) throw ofList === sequenceOf ? new TypeError("Type error") : badType("Optional transferList argument must be an iterable");
  const method = options[Symbol.iterator];
  if (method == null) return ofOptions(options);
  if (typeof method !== "function") throw new TypeError("Symbol.iterator property should be callable");
  return ofList(options);
}

const amongOptions = isForPort => ({ transfer }) => (transfer === undefined ? NOTHING : binding.objectsIn(transfer, "options.transfer", isForPort));
const [amongOptionsForPort, amongOptionsForParent] = [amongOptions(true), amongOptions(false)];
const listForPort = list => binding.objectsIn(list, "transferList", true);
const amongOptionsForWorker = options => ("transfer" in options ? sequenceOf(options.transfer) : NOTHING);

const describeAlone = o => describe(o, NOTHING);
const reviveAlone = o => revive(o, NOTHING);

function send(line, kind, value, transfer = NOTHING) {
  if (transfer === NOTHING && typeof value === "string") return binding.sendText(line, kind, value);
  if (transfer === NOTHING) return binding.send(line, kind, value, NOTHING, NOTHING, describeAlone);
  const ports = transfer.filter(isPort);
  if (ports.length > 0) binding.expectAllTransferable(transfer);
  const others = ports.length === 0 ? transfer : transfer.filter(t => !ports.includes(t));
  const lines = ports.map(lineToSend), isLost = lines.some(each => binding.areEnds(line, each));
  const isSent = binding.send(line, kind, value, others, lines, o => describe(o, ports));
  for (const port of ports) detach(port), shut(port, false);
  if (isLost) binding.warn("The target port was posted to itself, and the communication channel was lost");
  return isSent;
}

/** What has arrived. If it cannot be read, it has an `error` in the place of the `data`. */
function take(from, waits = false) {
  const found = binding.take(from, waits, reviveAlone, NOTHING);
  if (!Array.isArray(found)) return found;
  const ports = Object.freeze(found[1].map(line => new MessagePort(permit, line)));
  try {
    return { kind: found[0], ports, data: found[2](o => revive(o, ports)) };
  } catch (error) {
    return { kind: found[0], ports, error };
  }
}

function dispatch(to, message) {
  const { ports } = message;
  const event = Object.hasOwn(message, "error") ? newMessage("messageerror", message.error) : newMessage("message", message.data, ports === NOTHING ? ports : Object.freeze(ports));
  dispatchAt(to, event);
}

function leftLine(port) {
  const [line, other] = binding.newLines();
  binding.closeLine(other);
  binding.closeWith(line, port);
  return line;
}

/** They are referenced, and hear nothing. */
const deaf = new Set();

class MessagePort extends EventTarget {
  #line;
  #isStarted = false;
  #hasListeners = false;
  #isReferenced = false;
  /** What a script has last said, if anything. Else it goes by the listeners. */
  #isWanted;
  #hasToldOfEnd = false;
  #waitsForEnd = false;
  #hear = () => this.#deliver();
  #isTelling = false;
  #isClosing = false;
  /** It has given up its line because the other end is closed. A script can still close or transfer it. */
  #isLeft = false;

  static {
    lineOf = port => port.#line;
    isPort = o => #line in o;
    isGone = port => (port.#line === null && !port.#isLeft) || port.#isClosing;
    lineToSend = port => (port.#line ??= leftLine(port));
    insist = (port, yes) => port.#insist(yes);
    detach = (port, isLeft = false) => ((port.#line = null), (port.#isReferenced = false), (port.#isLeft = isLeft), deaf.delete(port));
  }

  constructor(key = undefined, line = undefined) {
    if (key !== permit) MessagePort();
    super();
    this.#line = line;
    binding.closeWith(line, this);
    watchListeners(this, (type, count, isAdded) => {
      if (type === "close") this.#waitsForEnd = count > 0;
      else if (type === "message") this.#hasListeners = count > 0;
      else return;
      if (isAdded) this.start();
      if (type === "message" && count === +isAdded && this.#isWanted === undefined) this.#reference(isAdded && !this.#hasToldOfEnd);
      if (count === 0) this.#listen();
    });
  }

  #listen() {
    if (this.#line !== null && this.#isStarted && !exports.held.has(this)) binding.listen(this.#line, this.#hear, this.#waitsForEnd, !this.#hasListeners && !this.#isReferenced);
  }

  #deliver() {
    const message = this.#hasListeners ? take(this.#line) : undefined;
    if (message === undefined) {
      if (binding.isOver(this.#line)) this.#followOtherEnd();
      else if (binding.isLeft(this.#line)) this.#tellOfEnd(true);
      return false;
    }
    this.#isTelling = true;
    dispatch(this, message);
    this.#isTelling = false;
  }

  /** A listener closes it. What has arrived is told first, and what arrives meanwhile up to a limit. */
  #tellRest() {
    this.#isClosing = true;
    this.#reference(false);
    const rest = [];
    for (let message; (message = take(this.#line)) !== undefined; ) rest.push(message);
    for (let i = 0, message; (message = rest.at(i) ?? (i < 1000 ? take(this.#line) : undefined)) !== undefined; i++) {
      dispatch(this, message);
      binding.drainTicksAndJobs();
    }
  }

  #reference(yes) {
    if (this.#line === null) return;
    this.#isReferenced = yes;
    binding.referenceLine(this.#line, yes);
  }

  #insist(yes) {
    if (yes && (this.#line === null || binding.isClosedOverThere(this.#line))) return;
    const was = this.#isReferenced;
    this.#isWanted = yes;
    this.#reference(yes);
    if (!this.#isStarted) deaf[yes ? "add" : "delete"](this);
    else if (was !== yes && !this.#hasListeners) this.#listen();
  }

  #close() {
    if (this.#line === null && this.#isLeft) detach(this), shut(this, true);
    if (this.#line === null || this.#isClosing) return;
    if (this.#isTelling) this.#tellRest();
    binding.closeLine(this.#line);
    detach(this);
    shut(this, true);
    this.#tellOfEnd();
  }

  /** It counts as referenced until that has been told. */
  #followOtherEnd() {
    if (this.#isClosing) return;
    const was = this.#isReferenced && !this.#hasToldOfEnd;
    binding.closeLine(this.#line);
    detach(this, true);
    this.#isReferenced = was;
    this.#tellOfEnd(true);
  }

  #tellOfEnd(isTime = false) {
    if (this.#hasToldOfEnd) return;
    this.#hasToldOfEnd = true;
    const tell = () => {
      dispatchAt(this, trusted(new Event("close")));
      this.#reference(false);
      this.#isReferenced = false;
    };
    if (isTime) tell();
    else binding.soon(tell);
  }

  postMessage(message, options = undefined) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
    send(this.#line, 0, message, options == null ? NOTHING : this.#transferIn(options));
  }

  #transferIn(options) {
    const transfer = transferIn(options, listForPort, amongOptionsForPort);
    for (const each of transfer) {
      if (!isPort(each) && !isAnyArrayBuffer(each)) throw refuse("Found invalid value in transferList.");
      if (each === this) throw refuse("Transfer list contains source port");
      if (isPort(each) && isGone(each)) throw detached();
    }
    return transfer;
  }

  [binding.cloneAs]() {
    if (isPort(this)) throw notListed();
  }

  [binding.mayGo]() {
    if (isPort(this) && isGone(this)) throw detached();
    return isPort(this);
  }

  start() {
    this.#isStarted = true;
    deaf.delete(this);
    this.#listen();
  }

  close() {
    this.#close();
  }

  ref() {
    this.#insist(true);
  }

  unref() {
    this.#insist(false);
  }

  hasRef() {
    return this.#isReferenced;
  }
}

class MessageChannel {
  #ports = binding.newLines().map(line => new MessagePort(permit, line));

  get port1() {
    return this.#ports[0];
  }

  get port2() {
    return this.#ports[1];
  }
}

Object.defineProperty(MessageChannel.prototype, binding.cloneAs, { __proto__: null, value() {} });

errors.webInterface(MessagePort, MessageChannel);
errors.withoutNew(MessagePort, "Constructor cannot be called", "ERR_CONSTRUCT_CALL_INVALID");
errors.withoutNew(MessageChannel, "Use `new @(...)` instead of `@(...)`", "ERR_CONSTRUCT_CALL_REQUIRED");
for (const type of ["message", "messageerror"]) handlerProperty(MessagePort.prototype, type);
const { set: handleBy } = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
const insisting = {
  set onmessage(handler) {
    handleBy.call(this, handler);
    insist(this, typeof handler === "function");
  },
};
Object.defineProperty(MessagePort.prototype, "onmessage", { __proto__: null, set: Object.getOwnPropertyDescriptor(insisting, "onmessage").set });
errors.arrange(MessagePort.prototype, ["postMessage", "start", "close", "ref", "unref", "hasRef"]);

Object.assign(exports, { MessageChannel, MessagePort, describe, dispatch, send, take });
exports.transferToWorker = options => transferIn(options, sequenceOf, amongOptionsForWorker);
exports.transferToParent = options => transferIn(options, sequenceOf, amongOptionsForParent);
exports.postFirst = (port, value, list) => send(lineOf(port), 0, value, list == null ? NOTHING : sequenceOf(list));
/** The ports that have to wait for the program to be loaded. */
exports.held = new Set();
exports.portOf = line => new MessagePort(permit, line);
exports.isActive = port => lineOf(port) !== null;
exports.isPort = isPort;
exports.receiveMessageOnPort = port => {
  const isOne = Object(port) === port && isPort(port);
  if (!(isOne || port instanceof require("internal/broadcasts").BroadcastChannel))
    throw badType('The "port" argument must be a MessagePort instance');
  const first = !isOne || lineOf(port) === null ? undefined : take(lineOf(port));
  if (first !== undefined && Object.hasOwn(first, "error")) throw first.error;
  return first && { message: first.data };
};
