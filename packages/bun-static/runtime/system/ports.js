// MessageChannel within one thread, as src/jsc/webcore/MessagePort.rs. When a port crosses, the engine takes over both.
// Spelled: \bMessageChannel\b

const { IN_ENGINE, OURS, asInterface, callInEngine, constructInEngine, withOwnProperties } = require("./interfaces");
const { messageEvent, defineHandler } = require("./events");
const { clone, plainClone, transferList, refusal } = require("./cloning");
const { post, postOwn, postNextTurn } = require("./mail");

const [MESSAGES_PER_TURN, MIN_MESSAGES_BEFORE_CLOSE] = [1024, 1000];
const inEngine = (port, key, ...args) => callInEngine("MessagePort", key, port, args);

/** What the owner of an end is told of. */
const [NOTHING, CLOSE_ONLY, IDLE, DRAIN_SCHEDULED] = [0, 1, 2, 3];
/** One end of a channel, as in src/jsc/webcore/message_pipe.rs. A transfer gives it to another port. */
class End {
  /** Each has "data" and "ports". */
  messages = [];
  other;
  /** A State. */
  owner;
  isClosed = false;
  delivery = NOTHING;
  /** The task is for whoever is the owner by then. */
  #post(tell) {
    const task = () => this.delivery !== NOTHING && !this.owner.hasMoved && tell(this.owner, task);
    post(task);
  }
  drainSoon() {
    if (this.delivery === IDLE) ((this.delivery = DRAIN_SCHEDULED), this.#post(drain));
  }
  endDrain() {
    if (this.delivery === DRAIN_SCHEDULED) this.delivery = IDLE;
  }
  attach() {
    if (this.delivery < IDLE) this.delivery = IDLE;
    if (this.messages.length) this.drainSoon();
    this.tellIfOtherHasClosed();
  }
  watchOther() {
    if (this.delivery === NOTHING) ((this.delivery = CLOSE_ONLY), this.tellIfOtherHasClosed());
  }
  tellIfOtherHasClosed() {
    if (this.other.isClosed && this.delivery !== NOTHING) this.#post(hearOfClose);
  }
  close() {
    [this.isClosed, this.delivery] = [true, NOTHING];
    this.messages.splice(0).forEach(discard);
    this.other.tellIfOtherHasClosed();
  }
}
const drain = (owner, task) => owner.drain(task);
const hearOfClose = owner => owner.hearOfClose();

// A port that has been collected does not keep the process alive. That only matters once all have been, so they need no list:
// each refers to the same token while it holds the loop, and that dies with the last of them.

const tokens = new WeakSet();
/** Spares a look at that set, until the next "lookAtPorts". */
let latestToken;
/** How many ports have a token, or had one when they died. */
let tokenHolds = 0;
const [LEAST_PAUSE, LONGEST_PAUSE] = [10, 30000];
let [pause, willLook] = [LEAST_PAUSE, false];
function findToken() {
  const token = $prelude.firstKey(tokens) ?? {};
  return (tokens.add(token), token);
}
/** The engine's loop does not say when it waits. */
function lookLater() {
  if (!tokenHolds || willLook || !($prelude.engineLeads() || $prelude.isOnlyHeldBy(tokenHolds))) return;
  ($prelude.afterInBackground(lookAtPorts, pause, false), (willLook = true));
}
$prelude.hooks.mindPorts = lookLater;
function lookAtPorts() {
  ((willLook = false), (latestToken = undefined));
  pause = Math.max(pause, Math.min(2 * pause, LONGEST_PAUSE));
  if (tokenHolds && $prelude.isOnlyHeldBy(tokenHolds)) {
    const start = $prelude.clock(1);
    $prelude.collectFully();
    if (!$prelude.firstKey(tokens)) ($prelude.hold(-tokenHolds), (tokenHolds = 0));
    pause = Math.max(Math.min(pause, LONGEST_PAUSE), 1000 * ($prelude.clock(1) - start));
  }
  lookLater();
}

class State {
  context = $sys.context();
  handlers = new Map();
  /** Undefined once it has been transferred. */
  end;
  isStarted = false;
  isClosing = false;
  isDetached = false;
  hasMoved = false;
  #isDispatching = false;
  #messageListeners = 0;
  #hasToldOfClose = false;
  /** Once it has lost its listeners, after a close or a transfer. */
  #isOver = false;
  /** What was last asked for, if anything. */
  #wantsRef;
  isHeld = false;
  /** Null if it may not have one. */
  #token;
  constructor(port) {
    this.port = port;
  }
  adopt(end) {
    (this.end = end).owner = this;
  }
  listenersChanged() {
    if (this.hasMoved) return;
    const before = this.#messageListeners;
    this.#messageListeners = $prelude.listenersOf(this.port, "message").length;
    if (!this.isDetached && this.#messageListeners > before) ((this.isStarted = true), this.end.attach());
    if (!this.isDetached && $prelude.mayHaveListener(this.port, "close")) (this.end.watchOther(), this.#dropToken());
    this.#updateHold();
  }
  #updateHold() {
    const isHeld = !this.hasMoved && (this.#wantsRef ?? this.#messageListeners > 0);
    if (isHeld !== this.isHeld) $prelude.hold((this.isHeld = isHeld) ? 1 : -1);
    if (this.#token !== undefined && !(isHeld && this.#messageListeners)) this.#dropToken();
  }
  #dropToken() {
    if (this.#token) tokenHolds--;
    this.#token = undefined;
  }
  ref(isWanted) {
    if (this.hasMoved) return inEngine(this.port, isWanted ? "ref" : "unref");
    if (isWanted && (this.isDetached || this.end.other.isClosed)) return;
    if ((this.#wantsRef = isWanted)) this.end.watchOther();
    this.#updateHold();
  }
  start() {
    if (!this.isDetached && !this.isStarted) ((this.isStarted = true), this.end.attach());
  }
  get #canTake() {
    return (
      !this.isDetached &&
      this.end.messages.length > 0 &&
      !this.hasMoved &&
      (this.isClosing || (this.isStarted && this.#messageListeners > 0))
    );
  }
  drain(task) {
    this.#dispatch(MESSAGES_PER_TURN);
    if (this.#canTake) postNextTurn(task);
    else if (!this.isDetached) (this.end.endDrain(), this.#token === undefined && this.isHeld && this.#takeToken());
  }
  /** Not before a message, since the port may only be there to keep the process alive. */
  #takeToken() {
    this.#token = null;
    // Bun keeps the hold of a port without a listener, and of two that both listen. One that awaits the close is not collected.
    if (!this.#messageListeners || this.end.other.owner.#messageListeners) return;
    if ($prelude.mayHaveListener(this.port, "close")) return;
    const isFirst = !latestToken;
    ((this.#token = latestToken ??= findToken()), tokenHolds++);
    if (isFirst) lookLater();
  }
  #fire(event) {
    const outer = $sys.context();
    ($sys.setContext(this.context), $prelude.fire(this.port, event), $sys.setContext(outer));
  }
  #dispatch(most) {
    while (most-- && this.#canTake) {
      const [{ data, ports }, wasDispatching] = [this.receive(), this.#isDispatching];
      this.#isDispatching = true;
      ports?.forEach(giveContext);
      this.#fire(messageEvent("message", data, "", ports));
      this.#isDispatching = wasDispatching;
      if (this.hasMoved) this.tellEngine(this.isClosing);
      $prelude.runJobs();
    }
  }
  /** For a port that has moved during a dispatch. A listener that closes it still gets the messages that have arrived. */
  tellEngine(isClosing) {
    $prelude.uninterrupted(() => $prelude.engine("followPort", this.port, this.#isDispatching, isClosing));
  }
  receive() {
    return this.end?.messages.shift();
  }
  /** Of the other port. */
  hearOfClose() {
    this.#dispatchRest();
    if (!this.hasMoved) (this.#tellOfClose(), this.ref(false));
  }
  #dispatchRest() {
    if (this.#canTake) this.#dispatch(Math.max(this.end.messages.length, MIN_MESSAGES_BEFORE_CLOSE));
  }
  #tellOfClose() {
    if (!this.#hasToldOfClose && !this.hasMoved) ((this.#hasToldOfClose = true), this.#fire(new Event("close")));
  }
  #removeListeners() {
    this.#isOver = true;
    if (!this.hasMoved) ((this.handlers = new Map()), $prelude.removeListeners(this.port));
  }
  /** Returns whether that could be done here. */
  post(message, options) {
    const plain = options === undefined && plainClone(message);
    if (plain) return this.#send(plain[0]);
    const isPlain = $isObject(options) && !(Symbol.iterator in options);
    const list = transferList(isPlain ? options.transfer : (options ?? undefined));
    const states = list?.map(stateOf).filter(Boolean);
    if (!states?.every(state => state !== this && !(this.end && state.end?.other === this.end))) return false;
    function check() {
      if (states.some(state => state.isClosing || state.isDetached))
        throw refusal("MessagePort in transfer list is already detached");
    }
    check();
    const ports = states.length ? Object.freeze(states.map(() => new MessagePort(OURS))) : undefined;
    const copy = clone(message, list, ports, check);
    if (!copy) return false;
    // A getter may have done anything.
    if (this.hasMoved || copy.length > 1) return (inEngine(this.port, "postMessage", ...copy), true);
    states.forEach((state, n) => {
      stateOf(ports[n]).adopt(state.end);
      stateOf(ports[n]).context = undefined;
      state.end.delivery = NOTHING;
      [state.isDetached, state.end] = [true];
      (state.ref(false), state.#removeListeners());
    });
    return this.#send(copy[0], ports);
  }
  #send(data, ports) {
    const to = this.end?.other;
    if (this.isDetached || to.isClosed) discard({ ports });
    else (to.messages.push({ data, ports }), to.drainSoon());
    return true;
  }
  close() {
    this.ref(false);
    if (this.isClosing || this.isDetached) return;
    this.isClosing = true;
    if (!this.#isDispatching) return this.endClose();
    const dispatchRest = () => {
      this.#dispatchRest();
      if (this.hasMoved) (this.tellEngine(false), inEngine(this.port, "close"));
    };
    $prelude.despiteTimeout(dispatchRest, () => this.endClose());
  }
  endClose() {
    if (this.hasMoved) return closeDespiteTimeout(this.port);
    this.isDetached = true;
    this.end.close();
    this.ref(false);
    postOwn(() => (this.#tellOfClose(), this.#removeListeners()));
  }
  /** The channel belongs to the Bun.ModuleGraph of the context. One that is made in a graph moves at once, so no other has any. */
  move(context = undefined) {
    const { port1, port2 } = inContext(context, () => constructInEngine(MessageChannel, MessageChannel, []));
    const other = this.end?.other.owner;
    (this.#moveTo(port1), other?.#moveTo(port2));
    for (const [state, sender] of [
      [this, other?.port],
      [other, this.port],
    ])
      for (const { data, ports } of state?.end?.messages.splice(0) ?? []) inEngine(sender, "postMessage", data, ports);
    for (const state of other ? [this, other] : [this]) {
      if (state.context || state.#hasToldOfClose || state.#isOver)
        inContext(state.context, () => $prelude.engine("adoptPort", state.port, state.#hasToldOfClose, state.#isOver));
      if (state.isDetached) inEngine(state.port, "close");
      else if (state.#isDispatching) state.tellEngine(state.isClosing);
    }
  }
  #moveTo(real) {
    this.hasMoved = true;
    this.#updateHold();
    $prelude.moveListenersOfPort(this.port, real, MessagePort.prototype);
    if (this.isStarted) inEngine(this.port, "start");
    if (this.#wantsRef !== undefined) this.ref(this.#wantsRef);
  }
}
function inContext(context, f) {
  const outer = $sys.context();
  try {
    return ($sys.setContext(context), f());
  } finally {
    $sys.setContext(outer);
  }
}
/** The messages that are left are dropped, so no listener runs. */
const closeDespiteTimeout = port =>
  $prelude.uninterrupted(() => ($prelude.engine("followPort", port, false, false), inEngine(port, "close")));
/** Bun makes a port that was transferred when its message is taken. */
const giveContext = port => void (stateOf(port).context = $sys.context());
const discard = ({ ports }) => ports?.forEach(port => stateOf(port).end.close());

/** The constructor that the program sees. Unlike a class, it can leave the error for a call without "new" to the engine. */
function constructorFor(C) {
  function F() {
    if (!new.target) return $prelude.original(C.name)();
    return new.target === F ? new C() : Object.setPrototypeOf(new C(), Object.getPrototypeOf(this));
  }
  Object.defineProperties(F, { name: { value: C.name }, prototype: { value: C.prototype, writable: false } });
  return (C.prototype.constructor = Object.setPrototypeOf(F, Object.getPrototypeOf(C)));
}
let stateOf;
function makeRealPort() {
  stateOf(this).move();
}
class MessagePort extends EventTarget {
  #state = new State(this);
  constructor(key = undefined) {
    if (key !== OURS) return constructInEngine(MessagePort, new.target, []);
    super();
    $prelude.crossesAs(this, makeRealPort);
    $prelude.watchListeners(this, this.#state);
  }
  postMessage(message, options = undefined) {
    if (this.#state.hasMoved || !this.#state.post(message, options)) return IN_ENGINE;
  }
  start() {
    return this.#state.hasMoved ? IN_ENGINE : this.#state.start();
  }
  close(callback = undefined) {
    if (typeof callback === "function") this.once("close", callback);
    return this.#state.hasMoved ? inEngine(this, "close") : this.#state.close();
  }
  ref() {
    this.#state.ref(true);
  }
  unref() {
    this.#state.ref(false);
  }
  hasRef() {
    return this.#state.hasMoved ? IN_ENGINE : this.#state.isHeld;
  }
  [Symbol.for("nodejs.util.inspect.custom")](depth, options) {
    const state = stateOf(this);
    if (!state || state.hasMoved)
      return (
        $inEngine("node:worker_threads.Worker"),
        inEngine(this, Symbol.for("nodejs.util.inspect.custom"), depth, options)
      );
    return `MessagePort [EventTarget] { active: ${!state.isDetached && !state.end.other.isClosed}, refed: ${state.isHeld} }`;
  }
  static {
    stateOf = o => ($isObject(o) && #state in o ? o.#state : undefined);
    const handlersOf = o => stateOf(o)?.handlers;
    defineHandler(this, "message", handlersOf, (o, f) => o.#state.ref(typeof f === "function"));
    defineHandler(this, "messageerror", handlersOf);
    asInterface(constructorFor(this), ($hasPortBrand = o => !!stateOf(o)));
    Object.defineProperty(this.prototype.close, "length", { value: 1 });
    require("node/worker_threads").injectFakeEmitter(this);
  }
}
/** So that the engine refuses to clone it. */
function makeRealChannel() {
  const real = constructInEngine(MessageChannel, MessageChannel, []);
  for (const key of ["port1", "port2"]) {
    const port = this[key];
    $prelude.engine(
      "showProperty",
      real,
      key,
      Object.setPrototypeOf(() => port, null),
      undefined,
      false,
    );
  }
  return withOwnProperties(real, this);
}
class MessageChannel {
  #port1 = new MessagePort(OURS);
  #port2 = new MessagePort(OURS);
  constructor() {
    const [first, second] = [new End(), new End()];
    [first.other, second.other] = [second, first];
    (stateOf(this.#port1).adopt(first), stateOf(this.#port2).adopt(second));
    $prelude.crossesAs(this, makeRealChannel);
    if ($isInModuleGraph()) stateOf(this.#port1).move($sys.context());
  }
  get port1() {
    return this.#port1;
  }
  get port2() {
    return this.#port2;
  }
  static {
    asInterface(constructorFor(this), o => $isObject(o) && #port1 in o);
  }
}

$provide("MessageChannel", MessageChannel.prototype.constructor);
$provide("MessagePort", MessagePort.prototype.constructor);
$provide("node:worker_threads.MessageChannel", MessageChannel.prototype.constructor);
$provide("node:worker_threads.MessagePort", MessagePort.prototype.constructor);
$provide("node:worker_threads.receiveMessageOnPort", function receiveMessageOnPort(port) {
  const state = stateOf(port);
  if (!state || state.hasMoved) return $inEngine("node:worker_threads.receiveMessageOnPort")(port);
  const found = state.receive();
  found?.ports?.forEach(giveContext);
  return found && { message: found.data };
});
