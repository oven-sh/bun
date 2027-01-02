import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";

const ERRORS = [Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError];
// prettier-ignore
const INTERFACES = [AbortController, AbortSignal, CloseEvent, CustomEvent, DOMException, ErrorEvent, Event, EventTarget, MessageEvent,
  MessageChannel, ReadableStream, TextDecoder, TextEncoder, WebSocket];

/** That in which Bun lists the members when it prints an heir. */
function printedOrder(prototype: object) {
  const text = Bun.inspect(Object.create(prototype), { depth: 0 });
  const placeOf = (key: string) => Math.max(text.indexOf(`\n  ${key}:`), text.indexOf(`\n  [${key}]:`));
  return Reflect.ownKeys(prototype)
    .map(String)
    .sort((a, b) => placeOf(a) - placeOf(b));
}

export const data = {
  /** The built-in prototypes whose heirs are printed without the engine. */
  printedPrototypes: Object.fromEntries(
    [...ERRORS, EventEmitter, WeakRef, BigInt]
      .map(C => [C.name, printedOrder(C.prototype)])
      .concat(INTERFACES.map(C => [C.name, Reflect.ownKeys(C.prototype).map(String)])),
  ),
  printedConstructors: Object.fromEntries(
    [...runInNewContext("Object.getOwnPropertyNames(globalThis)"), "Buffer", "URL"]
      .filter(name => /^[A-Z]/.test(name) && typeof (globalThis as any)[name] === "function")
      .map(name => [name, Bun.inspect((globalThis as any)[name])])
      .filter(([, text]) => text.startsWith("[")),
  ),
};
