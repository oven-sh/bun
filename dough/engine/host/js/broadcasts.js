"use strict";
// BroadcastChannel
const errors = require("internal/errors");
const { EventTarget, handlerProperty, watchListeners } = require("internal/web");
const { describe, dispatch, take } = require("internal/messages");
const NOTHING = Object.freeze([]);
let hubOf;

/** By name: the channels of this thread, and where they hear of the others. */
const hubs = new Map();

class Hub {
  members = new Set();

  constructor(name) {
    this.station = binding.newStation(name);
    binding.listen(this.station, () => this.hear());
  }

  hear() {
    const message = take(this.station);
    if (message === undefined) return false;
    for (const tell = this.teller(message); tell(); ) binding.drainTicksAndJobs();
  }

  /** It tells one channel after the other, and says whether there may be more. */
  teller(message, from = undefined) {
    const all = [];
    let next = 0;
    for (const member of this.members) {
      const to = member.channel.deref();
      if (to === undefined) member.leave();
      else if (to !== from) all.push(to);
    }
    return () => {
      const to = all[next++];
      if (to !== undefined && hubOf(to) === this) dispatch(to, this.members.size > 1 && !Object.hasOwn(message, "error") ? { __proto__: null, data: structuredClone(message.data) } : message);
      return next < all.length;
    };
  }
}

/** A channel can be collected while nobody listens to it. It keeps the process alive all the same. */
class Member {
  listened = null;
  hold = binding.newHold(() => this.close());

  constructor(channel, name) {
    if (!hubs.has(name)) hubs.set(name, binding.asHost(name => new Hub(name), name));
    this.channel = new WeakRef(channel);
    this.name = name;
    this.hub = hubs.get(name);
    this.hub.members.add(this);
  }

  close() {
    binding.letGo(this.hold);
    this.leave();
  }

  leave() {
    const hub = this.hub;
    if (hub === null) return;
    this.hub = null;
    hub.members.delete(this);
    if (hub.members.size > 0) return;
    hubs.delete(this.name);
    binding.closeLine(hub.station);
  }
}

class BroadcastChannel extends EventTarget {
  #member;

  static {
    hubOf = channel => channel.#member.hub;
  }

  constructor(name) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
    super();
    this.#member = new Member(this, `${name}`);
    watchListeners(this, (type, count) => void (type === "message" && (this.#member.listened = count > 0 ? this : null)));
    this.#reference(true);
  }

  #reference(yes) {
    if (this.#member.hub !== null) binding.keepAlive(this.#member.hold, yes);
  }

  get name() {
    return this.#member.name;
  }

  postMessage(message) {
    if (arguments.length === 0) throw errors.ERR_MISSING_ARGS.plain();
    if (binding.isForsaken(this.#member.hold)) return;
    if (this.#member.hub === null) throw new DOMException("This BroadcastChannel is closed", "InvalidStateError");
    const data = structuredClone(message);
    const hub = this.#member.hub;
    if (hub === null) return;
    binding.send(hub.station, 0, data, NOTHING, NOTHING, o => describe(o, NOTHING));
    if (hub.members.size > 1) binding.asHost(binding.post, hub.teller({ data }, this));
  }

  close() {
    this.#member.close();
  }

  ref() {
    this.#reference(true);
  }

  unref() {
    this.#reference(false);
    return this;
  }

  [Symbol.for("nodejs.util.inspect.custom")](depth, options) {
    if (!(#member in Object(this))) throw errors.ERR_INVALID_THIS("BroadcastChannel");
    if (+depth < 0) return "BroadcastChannel";
    const further = { ...options, depth: options.depth == null ? null : options.depth - 1 };
    const shown = { name: this.#member.name, active: this.#member.hub !== null };
    return "BroadcastChannel " + require("internal/bun/util/inspect").inspect(shown, further);
  }
}

errors.webInterface(BroadcastChannel);
for (const type of ["message", "messageerror"]) handlerProperty(BroadcastChannel.prototype, type);
errors.arrange(BroadcastChannel.prototype, ["postMessage", "close", "ref", "unref", Symbol.for("nodejs.util.inspect.custom")]);
Object.defineProperty(BroadcastChannel.prototype[Symbol.for("nodejs.util.inspect.custom")], "name", { __proto__: null, value: "anonymous" });

exports.BroadcastChannel = BroadcastChannel;
