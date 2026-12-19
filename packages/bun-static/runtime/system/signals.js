// DOMException, and what waits for events. AbortSignal itself is in open/signals.js.

const { asInterface, constructInEngine, hide, withOwnProperties } = require("./interfaces");

/** By their codes. */
const NAMES =
  ",IndexSize,,HierarchyRequest,WrongDocument,InvalidCharacter,,NoModificationAllowed,NotFound,NotSupported,InUseAttribute,InvalidState,Syntax,InvalidModification,Namespace,InvalidAccess,,TypeMismatch,Security,Network,Abort,URLMismatch,QuotaExceeded,Timeout,InvalidNodeType,DataClone";
function makeRealException() {
  return withOwnProperties(constructInEngine(DOMException, DOMException, [this.message, this.name]), this);
}
class DOMException {
  #message;
  #name;
  constructor(message = "", options) {
    const { name = "Error" } = $isObject(options) ? options : { name: options };
    [this.#message, this.#name] = [`${message}`, `${name}`];
    if ($isObject(options) && "cause" in options) hide(this, "cause", options.cause);
    $prelude.crossesAs(this, makeRealException);
  }
  get code() {
    return this.#name.endsWith("Error") ? Math.max(NAMES.split(",").indexOf(this.#name.slice(0, -5)), 0) : 0;
  }
  get name() {
    return this.#name;
  }
  get message() {
    return this.#message;
  }
  static {
    Object.setPrototypeOf(asInterface(this, o => $isObject(o) && #name in o).prototype, Error.prototype);
    for (const [n, key] of $data.exceptionConstants.split(" ").entries())
      for (const o of [this, this.prototype]) Object.defineProperty(o, key, { value: n + 1, enumerable: true });
  }
}
$provide("DOMException", DOMException);

$provideLazily("node:events.on", () => require("node/events").on);
$provideLazily("node:events.once", () => require("node/events").once);
$provideLazily("node:events.addAbortListener", () => require("internal/abort_listener").addAbortListener);
$provide("node:events.getEventListeners", function getEventListeners(emitter, type) {
  if (typeof emitter?.listeners === "function") return emitter.listeners(type);
  return $prelude.listenersOf(emitter, type) ?? $prelude.original("node:events.getEventListeners")(emitter, type);
});

module.exports = {
  DOMException,
  timers: { setTimeout, setInterval, setImmediate, clearTimeout, clearInterval, clearImmediate },
};
