// What the classes of the web have in common.

/** A member returns this to leave the call to the engine, which then gets the object. */
const IN_ENGINE = Symbol();
const nothing = () => {};

const enginePrototype = name => $prelude.original(name).prototype;
const readInEngine = (name, key, o) => $prelude.engine("reflect", "get", enginePrototype(name), key, o);
const callInEngine = (name, key, o, args) => $prelude.engine("call", readInEngine(name, key, o), o, ...args);
/** For a constructor that does not take its arguments. */
function constructInEngine(C, target, args, name = C.name) {
  const real = $prelude.original(name);
  return $prelude.engine("construct", target === C ? real : target, real, ...args);
}

/** Gives a class the looks of an interface. Its members only run on what passes the test, and the engine has the listed methods. */
function asInterface(C, isOurs, ...others) {
  const { prototype } = C;
  const name = /^(FetchSession|Image|Terminal)$/.test(C.name) ? `Bun.${C.name}` : C.name;
  for (const key of others) prototype[key] = () => IN_ENGINE;
  for (const key of Object.getOwnPropertyNames(prototype)) {
    if (key === "constructor") continue;
    const d = Object.getOwnPropertyDescriptor(prototype, key);
    const { value, get } = d;
    d.enumerable = true;
    if (get)
      d.get = function () {
        const result = isOurs(this) ? get.call(this) : IN_ENGINE;
        return result === IN_ENGINE ? readInEngine(name, key, this) : result;
      };
    else {
      const { length } = value;
      d.value = {
        [key](...args) {
          const result = isOurs(this) && args.length >= length ? value.apply(this, args) : IN_ENGINE;
          return result === IN_ENGINE ? callInEngine(name, key, this, args) : result;
        },
      }[key];
      if (length) Object.defineProperty(d.value, "length", { value: length });
    }
    Object.defineProperty(prototype, key, d);
  }
  tag(prototype, C.name);
  // File has the prototype of Blob.
  if (name !== C.name || name === "Blob") return $standsFor(C, name);
  ($prelude.arrivesAs($prelude.original(name), C), $prelude.arrivesAs(enginePrototype(name), prototype));
  return hide(C, Symbol.hasInstance, function (o) {
    return this === C && $prelude.isHost(o) && $isEngineInstance(o, name) ? true : hasInstance.call(this, o);
  });
}
const hasInstance = Function.prototype[Symbol.hasInstance];
/** Shows the engine what the program has added to an object. A value may lead back to that, so it is only read later. */
function withOwnProperties(real, o) {
  for (const key of Reflect.ownKeys(o)) {
    const { enumerable } = Object.getOwnPropertyDescriptor(o, key);
    Reflect.defineProperty(real, key, { get: () => o[key], set: x => (o[key] = x), enumerable, configurable: true });
  }
  return real;
}
const tag = (o, value) => Object.defineProperty(o, Symbol.toStringTag, { value, configurable: true });
const hide = (o, key, value) => Object.defineProperty(o, key, { value, writable: true, configurable: true });

const prototypes = {};
function codedTypeError(code, message) {
  if (!prototypes[code])
    hide((prototypes[code] = { __proto__: TypeError.prototype, code }), "toString", function toString() {
      return `${this.name} [${this.code}]: ${this.message}`;
    });
  return Object.setPrototypeOf(new TypeError(message), prototypes[code]);
}
const invalidState = what => codedTypeError("ERR_INVALID_STATE", `Invalid state: ${what}`);
const isDictionary = x => x == null || $isObject(x);

/** A view of an ArrayBuffer or of another view. Otherwise undefined. */
function viewOf(x) {
  if (x instanceof Uint8Array) return x;
  if (ArrayBuffer.isView(x)) return new Uint8Array(x.buffer, x.byteOffset, x.byteLength);
  if (x instanceof ArrayBuffer) return new Uint8Array(x.byteLength && x);
}
/** A new static Uint8Array. */
const joinBytes = chunks => $sys.joinBytes(chunks) ?? joinAnything(chunks);
function joinAnything(chunks) {
  const views = chunks.map(x => (typeof x === "string" ? Buffer.from(x) : (viewOf(x) ?? $readableBytes(x))));
  if (views.includes(undefined)) throw new TypeError("Expected an ArrayBuffer, ArrayBufferView, or string chunk");
  const out = new Uint8Array(views.reduce((size, view) => size + view.length, 0));
  views.reduce((at, view) => (out.set(view, at), at + view.length), 0);
  return out;
}
function joinText(chunks) {
  if (chunks.some(x => typeof x !== "string" && !viewOf(x) && !$readableBytes(x)))
    throw new TypeError("Expected text, ArrayBuffer or ArrayBufferView");
  const text = chunks.every(x => typeof x === "string")
    ? chunks.join("")
    : Buffer.from(joinBytes(chunks).buffer).toString();
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// prettier-ignore
module.exports = { IN_ENGINE, nothing, constructInEngine, readInEngine, withOwnProperties, asInterface, tag, hide, codedTypeError, invalidState, isDictionary, viewOf, joinBytes, joinText };
