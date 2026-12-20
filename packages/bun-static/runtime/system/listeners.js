// The EventTarget behind the global functions. Until the engine starts, a static one stands in for it.
// Spelled: \b(addEventListener|dispatchEvent)\b

/** Bun itself may dispatch these. */
const OF_BUN = ["message", "messageerror", "error"];
const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
let standIn;
/** The calls that give the engine the listeners if it starts, by the stand-in's records of those. */
let calls;
/** The target of its events has the global properties, but is not "globalThis". */
const face = new Proxy(globalThis, {
  __proto__: null,
  get: (global, key) => global[key],
  set: (global, key, value) => Reflect.set(global, key, value),
});
const receiver = self => (self === face ? globalThis : self);

const isForStandIn = (self, type) =>
  (self === undefined || receiver(self) === globalThis) &&
  typeof type === "string" &&
  !OF_BUN.includes(type) &&
  !$prelude.engineLeads() &&
  !(standIn && $prelude.crossed(standIn));
const isPlain = (listener, options) =>
  $isObject(listener) && !($isObject(options) && ($prelude.partsOfProxy(options) || "signal" in options));
function target() {
  if (standIn) return standIn;
  [standIn, calls] = [new EventTarget(), new Map()];
  $prelude.showTargetAs(standIn, face);
  $prelude.watchRemovals(standIn, entry => {
    const call = calls.get(entry);
    calls.delete(entry);
    if (!$prelude.withdraw(call)) $prelude.original("removeEventListener")(entry.type, entry.callback, entry.capture);
  });
  return standIn;
}

$provide("addEventListener", function addEventListener(type, listener) {
  const original = $prelude.original("addEventListener");
  if (!isForStandIn(this, type) || !isPlain(listener, arguments[2])) return original.apply(receiver(this), arguments);
  add.call(target(), type, listener, arguments[2]);
  const entry = $prelude.lastListener(standIn);
  const { capture, once, passive } = entry;
  if (!calls.has(entry)) calls.set(entry, $prelude.defer(original, type, listener, { capture, once, passive }));
});
$provide("removeEventListener", function removeEventListener(type, listener) {
  // A dispatch of the stand-in may be under way although the engine has started.
  const isOrdinary = typeof type === "string" && isPlain(listener, arguments[2]);
  if (standIn && isOrdinary) remove.call(standIn, type, listener, arguments[2]);
  if (!isOrdinary || !isForStandIn(this, type))
    $prelude.original("removeEventListener").apply(receiver(this), arguments);
});
$provide("dispatchEvent", function dispatchEvent(event) {
  return isForStandIn(this, $prelude.typeOfIdleEvent(event))
    ? EventTarget.prototype.dispatchEvent.call(target(), event)
    : $prelude.original("dispatchEvent").apply(receiver(this), arguments);
});
