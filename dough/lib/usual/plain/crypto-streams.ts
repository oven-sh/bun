"use dough";
// What the library has, as streams and with keys that are objects
import { Transform } from "node:stream";
import * as typed from "typed:crypto";

export const kHandle = Symbol("kHandle");
export const secretOf = key => (key?.type === "secret" && typeof key.export === "function" ? key.export() : key);

export function extend(made, base, methods) {
  Object.setPrototypeOf(made, base);
  Object.setPrototypeOf(made.prototype, base.prototype);
  Object.assign(made.prototype, methods);
}

export function LazyTransform(options) {
  this._options = options;
}
extend(LazyTransform, Transform, {});
for (const name of ["_readableState", "_writableState"]) {
  Object.defineProperty(LazyTransform.prototype, name, {
    get() {
      Transform.call(this, this._options);
      this._writableState.decodeStrings = false;
      return this[name];
    },
    set(value) {
      Object.defineProperty(this, name, { value, enumerable: true, configurable: true, writable: true });
    },
    enumerable: true,
    configurable: true,
  });
}

const ofDigests = {
  update(data, encoding) {
    this[kHandle].update(data, encoding);
    return this;
  },
  digest(encoding) {
    return this[kHandle].digest(encoding);
  },
  _transform(chunk, encoding, done) {
    this[kHandle].update(chunk, encoding);
    done();
  },
};

export function Hash(algorithm, options) {
  if (!(this instanceof Hash)) return new Hash(algorithm, options);
  LazyTransform.call(this, options);
  this[kHandle] = algorithm instanceof Hash ? algorithm[kHandle].copy({ outputLength: options?.outputLength }) : typed.createHash(algorithm, options);
}
extend(Hash, LazyTransform, {
  copy(options) {
    return new Hash(this, options);
  },
  _flush(done) {
    this.push(this[kHandle].copy().digest());
    done();
  },
  ...ofDigests,
});

export function Hmac(hmac, key, options) {
  if (!(this instanceof Hmac)) return new Hmac(hmac, key, options);
  LazyTransform.call(this, options);
  this[kHandle] = typed.createHmac(hmac, secretOf(key), options);
}
extend(Hmac, LazyTransform, {
  _flush(done) {
    this.push(this[kHandle].digest());
    done();
  },
  ...ofDigests,
});

export function createHash(algorithm, options) {
  return new Hash(algorithm, options);
}

export function createHmac(hmac, key, options) {
  return new Hmac(hmac, key, options);
}
