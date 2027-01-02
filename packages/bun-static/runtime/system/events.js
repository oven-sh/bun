// The subclasses of Event with members of their own, and properties such as "onmessage".
// Spelled: \b(Message|Close|Error)Event\b

const { IN_ENGINE, asInterface, constructInEngine, readInEngine, isDictionary } = require("./interfaces");

const usv = (x = "") => `${x}`.toWellFormed();
/** They are read before the other options. */
const flagsFrom = ({ bubbles, cancelable, composed }) => ({ bubbles, cancelable, composed });
/** The function makes the members of an event from its options, or else returns nothing. Returns the class, and its "makeReal". */
function eventClass(name, membersFrom, ...others) {
  function makeReal() {
    return $prelude.realEvent(this, $prelude.original(name), membersOf(this), C.prototype);
  }
  /** Undefined once the engine may have changed them. */
  const membersOf = o => $prelude.membersOfEvent(o, makeReal);
  const forget = o => ($prelude.engine("instanceof", o, Object), $prelude.extendEvent(o, makeReal));
  class C extends Event {
    constructor(type, options = undefined) {
      const isUsual = typeof type === "string" && isDictionary(options);
      const flags = isUsual && options ? flagsFrom(options) : undefined;
      const members = isUsual && membersFrom(options ?? { __proto__: null });
      if (!members) return constructInEngine(C, new.target, [...arguments]);
      super(type, flags);
      $prelude.extendEvent(this, makeReal, members);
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
  return [asInterface(Object.defineProperty(C, "name", { value: name }), membersOf), makeReal];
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
const [MessageEvent, makeRealMessage] = eventClass("MessageEvent", messageFrom, "initMessageEvent");
const MESSAGES = MessageEvent.prototype;
// Nearly every listener reads it, so it does without the usual wrapper.
Object.defineProperty(MESSAGES, "data", {
  __proto__: null,
  get() {
    const members = $prelude.membersOfEvent(this, makeRealMessage);
    return members ? members.data : readInEngine("MessageEvent", "data", this);
  },
});
function messageEvent(type, data, origin = "", ports) {
  const event = $prelude.newEvent(MESSAGES, type);
  $prelude.extendEvent(event, makeRealMessage, { origin, lastEventId: "", source: null, data, ports });
  return event;
}
const [CloseEvent] = eventClass("CloseEvent", ({ code, reason, wasClean }) => ({
  wasClean: !!wasClean,
  code: +code & 65535,
  reason: usv(reason),
}));
const [ErrorEvent] = eventClass("ErrorEvent", ({ colno, error = null, filename, lineno, message = "" }) => ({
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
/** Comes before "asInterface". Takes a function that gives the Map of an object's handlers, if it is the library's. */
function defineHandler(C, type, handlersOf, afterSet) {
  function listener(event) {
    const f = handlersOf(this).get(type);
    const result = typeof f === "function" ? Reflect.apply(f, this, [event]) : undefined;
    return result === false ? event.preventDefault() : result;
  }
  $prelude.noteHandler(listener, C.name, o => handlersOf(o).get(type));
  Object.defineProperty(C.prototype, `on${type}`, {
    __proto__: null,
    get() {
      return $prelude.hasMovedHandlers(this) ? IN_ENGINE : (handlersOf(this).get(type) ?? null);
    },
    set(f) {
      const handlers = handlersOf(this);
      if (!handlers || $prelude.hasMovedHandlers(this)) return setInEngine(C.name, `on${type}`, this, f);
      handlers.set(type, $isObject(f) ? f : null);
      ($isObject(f) ? addEventListener : removeEventListener).call(this, type, listener);
      afterSet?.(this, f);
    },
    configurable: true,
  });
}

module.exports = { CloseEvent, ErrorEvent, MessageEvent, messageEvent, defineHandler, setInEngine };
