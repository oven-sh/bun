// MessageChannel and BroadcastChannel among static threads, as MessagePort.rs and BroadcastChannel.rs of src/jsc/webcore.
// Unlike those of ports.js and broadcast.js, they never move to the engine.

const { OURS, asInterface, codedTypeError, constructInEngine, constructorFor } = require("./interfaces");
const { inspectsAs, newInEngine, withOwnProperties } = require("./interfaces");
const { defineHandler } = require("./events");
const { postOwn, postNextTurn } = require("./mail");
const { Delivery, Closed, MESSAGES_PER_TURN, takeNotices } = require("./mailbox");
const { setReceiver, closeHandle, sendDraft, fireIn, staysStatic } = require("./mailbox");
const { listForPort, pack, unpack, unpackEvent } = require("./parcels");

const MIN_MESSAGES_BEFORE_CLOSE = 1000;
const SIZE_OF_PORT = 256;

const hasListener = (target, type) => $prelude.listenersOf(target, type).length > 0;

/** It only refers to its port while that may get an event. */
class State {
  context = $sys.context();
  /** 0 once it has been closed or transferred. */
  handle;
  #port;
  #finalizer;
  #isStarted = false;
  #isClosing = false;
  #isDispatching = false;
  #hasListener = false;
  #awaitsClose = false;
  #hasToldOfClose = false;
  /** What was last asked for, if anything. */
  #wantsRef;
  isHeld = false;
  /** Of "parentPort". It only starts once the worker's script has run, and without a listener it leaves messages to the global scope. */
  isHeldBack = false;
  #scope;

  constructor(port, handle) {
    setReceiver((this.handle = handle), this);
    this.#finalizer = require("./finalizers").releaseWith(port, this, SIZE_OF_PORT);
  }

  release() {
    closeHandle(this.#letGo(), Closed.COLLECTED);
  }

  #letGo() {
    const { handle } = this;
    (this.#finalizer.cancel(), setReceiver(handle, undefined));
    return ((this.handle = 0), handle);
  }

  get isGone() {
    return !this.handle || this.#isClosing;
  }

  get isActive() {
    return $sys.howOtherIsClosed(this.handle) === Closed.NO;
  }

  get #isListening() {
    return this.#isStarted && (this.#hasListener || !!this.#scope);
  }

  #keepIfNeeded(port) {
    const awaitsMessage = this.#hasListener && (this.isActive || $sys.countMessages(this.handle) > 0);
    this.#port = this.handle && (awaitsMessage || (this.#awaitsClose && !this.#hasToldOfClose)) ? port : undefined;
  }

  listenersChanged(port) {
    const [hadListener, awaitedClose] = [this.#hasListener, this.#awaitsClose];
    [this.#hasListener, this.#awaitsClose] = [hasListener(port, "message"), hasListener(port, "close")];
    if (this.#awaitsClose && !awaitedClose) this.#listen(Delivery.CLOSE_ONLY);
    if (this.#hasListener && !hadListener) this.#isStarted ? this.#listen(Delivery.IDLE) : this.start();
    (this.#updateHold(), this.#keepIfNeeded(port));
  }

  #listen(delivery) {
    ($sys.listenToPort(this.handle, delivery), takeNotices());
  }

  #updateHold() {
    const isHeld = this.#wantsRef ?? this.#hasListener;
    if (isHeld !== this.isHeld) $prelude.hold((this.isHeld = isHeld) ? 1 : -1);
  }

  ref(isWanted) {
    if (isWanted && $sys.howOtherIsClosed(this.handle) === Closed.BY_REQUEST) return;
    this.#wantsRef = isWanted;
    this.#updateHold();
  }

  start() {
    if (!this.#isStarted && this.handle && !this.isHeldBack) ((this.#isStarted = true), this.#listen(Delivery.IDLE));
  }

  /** Takes its target if that listens to messages. */
  setScope(scope) {
    if ((this.#scope = scope) && this.#isStarted) this.#listen(Delivery.IDLE);
  }

  /** Returns whether there was one. */
  #dispatchNext(endsDrain) {
    const count = $sys.openMessage(this.handle, endsDrain);
    if (count < 0) return false;
    const [event, wasDispatching] = [unpackEvent(count), this.#isDispatching];
    const target = (!this.#hasListener && this.#scope) || this.#port;
    this.#isDispatching = true;
    if (target) fireIn(this.context, target, event);
    this.#isDispatching = wasDispatching;
    return ($prelude.runJobs(), true);
  }

  hearOfMessages() {
    for (let left = MESSAGES_PER_TURN; this.handle; left--) {
      if (!this.#isListening) return $sys.endDrain(this.handle);
      if (!left) return void ($sys.hasMessage(this.handle, true) && postNextTurn(() => this.hearOfMessages()));
      if (!this.#dispatchNext(true)) break;
    }
    if (this.#hasToldOfClose) this.#keepIfNeeded(this.#port);
  }

  #dispatchRest() {
    let left = Math.max($sys.countMessages(this.handle), MIN_MESSAGES_BEFORE_CLOSE);
    while (left-- && (this.#isClosing || this.#isListening) && this.#dispatchNext(false));
  }

  #tellOfClose(port) {
    if (this.#hasToldOfClose) return;
    this.#hasToldOfClose = true;
    if (port && this.#awaitsClose) fireIn(this.context, port, new Event("close"));
  }

  hearOfClose() {
    if (!this.handle || this.isActive) return;
    const port = this.#port;
    (this.#dispatchRest(), this.#tellOfClose(this.#port ?? port), this.ref(false), this.#keepIfNeeded(this.#port));
  }

  post(port, message, options) {
    const list = listForPort(options, port);
    pack(message, list);
    if (!list || !$sys.draftHasPortOf(this.handle)) return sendDraft(this.handle);
    sendDraft(0);
    process.emitWarning("The target port was posted to itself, and the communication channel was lost");
    this.close(port);
  }

  disentangle(port) {
    (this.#letGo(), (this.#isStarted = false), removeListeners(port), this.ref(false));
  }

  close(port) {
    if (this.isGone) return;
    this.#isClosing = true;
    if (this.#isDispatching) this.#dispatchRest();
    (closeHandle(this.#letGo()), this.ref(false));
    postOwn(() => (this.#tellOfClose(port), removeListeners(port)));
  }
}

let stateOf, removeListeners;

function ChannelOfEngine() {
  return newInEngine("MessageChannel");
}

function realPort() {
  const { port1 } = newInEngine("MessageChannel");
  return (port1.close(), port1);
}

class MessagePort extends EventTarget {
  #state;
  #handlers;

  constructor(key = undefined, handle = undefined) {
    if (key !== OURS) return constructInEngine(MessagePort, new.target, []);
    super();
    const state = (this.#state = new State(this, handle));
    staysStatic(this, realPort);
    $prelude.watchListeners(this, { listenersChanged: () => state.listenersChanged(this) });
  }

  postMessage(message, options = undefined) {
    this.#state.post(this, message, options);
  }

  start() {
    this.#state.start();
  }

  close() {
    (this.#state.ref(false), this.#state.close(this));
  }

  ref() {
    this.#state.ref(true);
  }

  unref() {
    this.#state.ref(false);
  }

  hasRef() {
    return this.#state.isHeld;
  }

  static {
    stateOf = o => ($isObject(o) && #state in o ? o.#state : undefined);
    removeListeners = o => ((o.#handlers = undefined), $prelude.removeListeners(o), o.#state.listenersChanged(o));
    const handlersOf = o => stateOf(o) && (o.#handlers ??= new Map());
    defineHandler(this, "message", handlersOf, (o, f) => o.#state.ref(typeof f === "function"));
    defineHandler(this, "messageerror", handlersOf);
    asInterface(constructorFor(this), ($hasPortBrand = o => !!stateOf(o)));
  }
}

const newPort = handle => new MessagePort(OURS, handle);

/** So that the engine refuses to clone it. */
function makeRealChannel() {
  const real = newInEngine("MessageChannel");
  for (const key of ["port1", "port2"])
    Object.defineProperty(real, key, { __proto__: null, value: this[key], configurable: true });
  return withOwnProperties(real, this);
}

class MessageChannel {
  #ports = $sys.newPorts().map(handle => newPort(handle));

  constructor() {
    $prelude.crossesAs(this, makeRealChannel);
  }

  get port1() {
    return this.#ports[0];
  }

  get port2() {
    return this.#ports[1];
  }

  static {
    asInterface(constructorFor(this), o => $isObject(o) && #ports in o);
  }
}

let isChannel;

class BroadcastChannel extends EventTarget {
  #name;
  /** 0 once it has been closed. */
  #handle;
  #context = $sys.context();
  #handlers = new Map();
  #isHeld = false;

  constructor(name) {
    if (!arguments.length) return constructInEngine(BroadcastChannel, new.target, []);
    name = `${name}`;
    super();
    this.#handle = $sys.subscribeToChannel((this.#name = name));
    setReceiver(this.#handle, { hearOfMessages: () => this.#receive(), hearOfClose() {} });
    staysStatic(this, () => {
      const real = newInEngine("BroadcastChannel", name);
      return (real.close(), real);
    });
    this.#hold(true);
  }

  #hold(isHeld) {
    if (isHeld !== this.#isHeld) $prelude.hold((this.#isHeld = isHeld) ? 1 : -1);
    return this;
  }

  #receive() {
    const count = $sys.openMessage(this.#handle, false);
    if (count >= 0) fireIn(this.#context, this, unpackEvent(count));
  }

  get name() {
    return this.#name;
  }

  // These hold the places of the handlers.
  get onmessage() {}
  get onmessageerror() {}

  postMessage(message) {
    if (!this.#handle)
      throw require("./signals").thrownException("This BroadcastChannel is closed", "InvalidStateError");
    (pack(message), $sys.broadcastDraft(this.#handle), takeNotices());
  }

  close() {
    (closeHandle(this.#handle), (this.#handle = 0), this.#hold(false));
  }

  ref() {
    return this.#hold(this.#handle > 0);
  }

  unref() {
    return this.#hold(false);
  }

  static {
    isChannel = o => $isObject(o) && #name in o;
    for (const type of ["message", "messageerror"]) defineHandler(this, type, o => isChannel(o) && o.#handlers);
    asInterface(this, isChannel);
    function dataOf(o) {
      if (isChannel(o)) return { name: o.#name, active: o.#handle > 0 };
      if (!(o instanceof BroadcastChannel)) throw $ERR_INVALID_THIS("BroadcastChannel");
    }
    inspectsAs(this, dataOf, this.name);
  }
}

function receiveMessageOnPort(port) {
  if ($prelude.isHost(port)) return $inEngine("node:worker_threads.receiveMessageOnPort")(port);
  const state = stateOf(port);
  if (!state && !isChannel(port))
    throw codedTypeError("ERR_INVALID_ARG_TYPE", 'The "port" argument must be a MessagePort instance');
  const count = state ? $sys.openMessage(state.handle, false) : -1;
  if (count >= 0) return { message: unpack(count) };
}

module.exports = {
  ChannelOfEngine,
  MessagePort: MessagePort.prototype.constructor,
  MessageChannel: MessageChannel.prototype.constructor,
  ...{ BroadcastChannel, stateOf, newPort, hasListener, receiveMessageOnPort },
};
