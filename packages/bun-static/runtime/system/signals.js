// DOMException, and what waits for events. AbortSignal itself is in open/signals.js.

const { asInterface, constructInEngine, hide, withOwnProperties } = require("./interfaces");

/** By their codes. */
const NAMES =
  ",IndexSize,,HierarchyRequest,WrongDocument,InvalidCharacter,,NoModificationAllowed,NotFound,NotSupported,InUseAttribute,InvalidState,Syntax,InvalidModification,Namespace,InvalidAccess,,TypeMismatch,Security,Network,Abort,URLMismatch,QuotaExceeded,Timeout,InvalidNodeType,DataClone";
function makeRealException() {
  return withOwnProperties(constructInEngine(DOMException, DOMException, [this.message, this.name]), this);
}
let cloneOfException;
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
    cloneOfException = o => #name in o && new DOMException(o.#message, o.#name);
    Object.setPrototypeOf(asInterface(this, o => $isObject(o) && #name in o).prototype, Error.prototype);
    for (const [n, key] of $data.exceptionConstants.split(" ").entries())
      for (const o of [this, this.prototype]) Object.defineProperty(o, key, { value: n + 1, enumerable: true });
  }
}
$provide("DOMException", DOMException);
/** Unlike one that a program makes, one that a built-in throws has a stack, in the format of JavaScriptCore. */
function thrownException(message, name) {
  const [error, { stack }] = [new DOMException(message, name), new Error()];
  const frames = typeof stack === "string" ? stack.split("\n    at ").slice(1) : [];
  const converted = frames.map(frame =>
    frame.endsWith(")") ? frame.slice(0, -1).replace(/^(async )?<anonymous> \(| \(/, "@") : `@${frame}`,
  );
  const [, sourceURL, line, column] = /@(.*):(\d+):(\d+)$/m.exec(converted.join("\n")) ?? [];
  if (sourceURL) Object.assign(error, { line: +line, column: +column, sourceURL });
  return (hide(error, "stack", converted.join("\n")), error);
}

$provideLazily("node:events.on", () => require("node/events").on);
$provideLazily("node:events.once", () => require("node/events").once);
$provideLazily("node:events.addAbortListener", () => require("internal/abort_listener").addAbortListener);
$provide("node:events.getEventListeners", function getEventListeners(emitter, type) {
  if (typeof emitter?.listeners === "function") return emitter.listeners(type);
  return $prelude.listenersOf(emitter, type) ?? $prelude.original("node:events.getEventListeners")(emitter, type);
});

module.exports = {
  DOMException,
  cloneOfException,
  thrownException,
  timers: { setTimeout, setInterval, setImmediate, clearTimeout, clearInterval, clearImmediate },
};
