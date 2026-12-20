// The subclasses of Event with members of their own, and properties such as "onmessage".
// Spelled: \b(Message|Close|Error)Event\b

const { IN_ENGINE, asInterface, constructInEngine, isDictionary } = require("./interfaces");

const usv = (x = "") => `${x}`.toWellFormed();
/** They are read before the other options. */
const flagsFrom = ({ bubbles, cancelable, composed }) => ({ bubbles, cancelable, composed });
/** The function makes the members of an event from its options, or else returns nothing. */
function eventClass(name, membersFrom, ...others) {
  function makeReal() {
    return $prelude.realEvent(this, $prelude.original(name), membersOf(this), C.prototype);
  }
  let membersOf, forget;
  class C extends Event {
    /** Undefined once the engine may have changed them. */
    #members;
    constructor(type, options = undefined) {
      const isUsual = typeof type === "string" && isDictionary(options);
      const flags = isUsual && options ? flagsFrom(options) : undefined;
      const members = isUsual && membersFrom(options ?? { __proto__: null });
      if (!members) return constructInEngine(C, new.target, [...arguments]);
      super(type, flags);
      this.#members = members;
      $prelude.crossesAs(this, makeReal);
    }
    static {
      membersOf = o => $isObject(o) && #members in o && o.#members;
      forget = o => ($prelude.engine("instanceof", o, Object), (o.#members = undefined));
    }
  }
  for (const key of Object.keys(membersFrom({ __proto__: null })))
    Object.defineProperty(C.prototype, key, {
      __proto__: null,
      get() {
        const members = membersOf(this);
        return key === "ports" ? (members.ports ??= Object.freeze([])) : members[key];
      },
      configurable: true,
    });
  for (const key of others)
    C.prototype[key] = function (_) {
      return (forget(this), IN_ENGINE);
    };
  return asInterface(Object.defineProperty(C, "name", { value: name }), membersOf);
}
function messageFrom({ data = null, lastEventId = "", origin, ports, source = null }) {
  const isPort = x => $hasPortBrand?.(x);
  if (
    (source !== null && !isPort(source)) ||
    !(ports === undefined || (Array.isArray(ports) && !$prelude.partsOfProxy(ports) && [...ports].every(isPort)))
  )
    return;
  return {
    origin: usv(origin),
    lastEventId: `${lastEventId}`,
    source,
    data,
    ports: ports && Object.freeze([...ports]),
  };
}
/** The members of the event that the library is making. */
let ready;
const MessageEvent = eventClass("MessageEvent", options => ready ?? messageFrom(options), "initMessageEvent");
function messageEvent(type, data, origin = "", ports) {
  ready = { origin, lastEventId: "", source: null, data, ports };
  try {
    return new MessageEvent(type);
  } finally {
    ready = undefined;
  }
}
const CloseEvent = eventClass("CloseEvent", ({ code, reason, wasClean }) => ({
  wasClean: !!wasClean,
  code: +code & 65535,
  reason: usv(reason),
}));
const ErrorEvent = eventClass("ErrorEvent", ({ colno, error = null, filename, lineno, message = "" }) => ({
  message: `${message}`,
  filename: usv(filename),
  lineno: lineno >>> 0,
  colno: colno >>> 0,
  error,
}));
$provide("MessageEvent", MessageEvent);
$provide("CloseEvent", CloseEvent);
$provide("ErrorEvent", ErrorEvent);

const { addEventListener, removeEventListener } = EventTarget.prototype;
const setInEngine = (name, key, o, value) =>
  void $prelude.engine("reflect", "set", $prelude.original(name).prototype, key, value, o);
/** Comes before "asInterface". Takes a function that gives an object's handlers by their types, if it is the library's. */
function defineHandler(C, type, handlersOf, afterSet) {
  function listener(event) {
    const f = handlersOf(this)[type];
    const result = typeof f === "function" ? Reflect.apply(f, this, [event]) : undefined;
    return result === false ? event.preventDefault() : result;
  }
  Object.defineProperty(C.prototype, `on${type}`, {
    __proto__: null,
    get() {
      return handlersOf(this)[type] ?? null;
    },
    set(f) {
      const handlers = handlersOf(this);
      if (!handlers) return setInEngine(C.name, `on${type}`, this, f);
      ((handlers[type] = $isObject(f) ? f : null) ? addEventListener : removeEventListener).call(this, type, listener);
      afterSet?.(this, f);
    },
    configurable: true,
  });
}

module.exports = { CloseEvent, ErrorEvent, messageEvent, defineHandler, setInEngine };
