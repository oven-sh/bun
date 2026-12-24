// BroadcastChannel, as src/jsc/webcore/BroadcastChannel.rs. Only the engine can start a thread, so it gets them when it takes the lead.
// Spelled: \bBroadcastChannel\b

const { IN_ENGINE, asInterface, callInEngine, constructInEngine, inspectsAs, newInEngine } = require("./interfaces");
const { messageEvent, defineHandler } = require("./events");
const { clone } = require("./cloning");
const { post } = require("./mail");

/** Sets of the open channels, by their name. */
const groups = new Map();

class BroadcastChannel extends EventTarget {
  #name;
  #context = $sys.context();
  #handlers = new Map();
  #isClosed = false;
  #isHeld = false;
  #hasMoved = false;
  /** Functions that give the messages on their way here. */
  #waiting = [];
  /** The event of such a message. */
  #received;
  constructor(name) {
    if (arguments.length) name = `${name}`;
    if (!arguments.length || $prelude.engineLeads())
      return constructInEngine(BroadcastChannel, new.target, arguments.length ? [name] : []);
    super();
    groups.set((this.#name = name), (groups.get(name) ?? new Set()).add(this));
    $prelude.crossesAs(this, this.#move);
    this.#hold(true);
  }
  #hold(isHeld) {
    if (isHeld !== this.#isHeld) $prelude.hold((this.#isHeld = isHeld) ? 1 : -1);
    return this;
  }
  #leave() {
    const group = groups.get(this.#name);
    if (group?.delete(this) && !group.size) groups.delete(this.#name);
    this.#hold(false);
  }
  #move() {
    const wasHeld = this.#isHeld;
    ((this.#hasMoved = true), this.#leave());
    const real = newInEngine("BroadcastChannel", this.#name);
    const catchUp = event => {
      while (event !== this.#received && this.#waiting.length) this.#receive();
      if (!this.#waiting.length) real.removeEventListener("message", catchUp, true);
    };
    // A later message of the engine's must not overtake those. They come by here too.
    if (this.#waiting.length) real.addEventListener("message", catchUp, true);
    $prelude.moveListeners(this, real, BroadcastChannel.prototype, +(this.#waiting.length > 0));
    if (!wasHeld) callInEngine("BroadcastChannel", this.#isClosed ? "close" : "unref", this, []);
  }
  #receive() {
    const take = this.#waiting.shift();
    if (!take || this.#isClosed) return;
    const [outer, event] = [$sys.context(), messageEvent("message", take())];
    $sys.setContext(this.#context);
    $prelude.fire(this, (this.#received = event));
    this.#received = undefined;
    $sys.setContext(outer);
  }
  get name() {
    return this.#name;
  }
  // These hold the places of the handlers.
  get onmessage() {}
  get onmessageerror() {}
  postMessage(message) {
    if (this.#hasMoved || !arguments.length) return IN_ENGINE;
    if (this.#isClosed)
      throw require("./signals").thrownException("This BroadcastChannel is closed", "InvalidStateError");
    const copy = clone(message, []);
    if (!copy) return IN_ENGINE;
    // A getter may have done anything.
    if (this.#hasMoved) return callInEngine("BroadcastChannel", "postMessage", this, copy);
    const others = [...(groups.get(this.#name) ?? [])].filter(other => other !== this);
    let left = others.length;
    const take = () => (--left ? structuredClone(copy[0]) : copy[0]);
    for (const other of others) (other.#waiting.push(take), post(() => other.#receive()));
  }
  close() {
    this.#isClosed = true;
    return this.#hasMoved ? IN_ENGINE : this.#leave();
  }
  ref() {
    return this.#hasMoved ? IN_ENGINE : this.#hold(!this.#isClosed);
  }
  unref() {
    return this.#hasMoved ? IN_ENGINE : this.#hold(false);
  }
  static {
    const isOurs = o => $isObject(o) && #name in o;
    for (const type of ["message", "messageerror"]) defineHandler(this, type, o => isOurs(o) && o.#handlers);
    asInterface(this, isOurs);
    function dataOf(o) {
      if (isOurs(o)) return { name: o.#name, active: !o.#isClosed };
      if (!(o instanceof BroadcastChannel)) throw $ERR_INVALID_THIS("BroadcastChannel");
    }
    inspectsAs(this, dataOf, this.name);
    $prelude.hooks.shareChannels = () => groups.forEach(group => group.forEach(channel => channel.#move()));
  }
}

$provide("BroadcastChannel", BroadcastChannel);
$provide("node:worker_threads.BroadcastChannel", BroadcastChannel);
