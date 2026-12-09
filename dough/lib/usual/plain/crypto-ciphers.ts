"use dough";
import * as typed from "typed:crypto";
import { LazyTransform, extend, kHandle, secretOf } from "./crypto-streams.ts";

const ofCiphers = {
  setAAD(data, options) {
    this[kHandle].setAAD(data, options);
    return this;
  },
  setAutoPadding(isOn) {
    this[kHandle].setAutoPadding(isOn);
    return this;
  },
  _transform(chunk, encoding, done) {
    this.push(this[kHandle].update(chunk, encoding === "buffer" ? undefined : encoding));
    done();
  },
  _flush(done) {
    try {
      this.push(this[kHandle].final());
    } catch (e) {
      return done(e);
    }
    done();
  },
  update(data, inputEncoding, outputEncoding) {
    return this[kHandle].update(data, inputEncoding, outputEncoding);
  },
  final(outputEncoding) {
    return this[kHandle].final(outputEncoding);
  },
};

function Cipheriv2(cipher, key, iv, options) {
  if (!(this instanceof Cipheriv2)) return new Cipheriv2(cipher, key, iv, options);
  LazyTransform.call(this, options);
  this[kHandle] = typed.createCipheriv(cipher, secretOf(key), iv, options);
}
extend(Cipheriv2, LazyTransform, {
  getAuthTag() {
    return this[kHandle].getAuthTag();
  },
  ...ofCiphers,
});

function Decipheriv2(cipher, key, iv, options) {
  if (!(this instanceof Decipheriv2)) return new Decipheriv2(cipher, key, iv, options);
  LazyTransform.call(this, options);
  this[kHandle] = typed.createDecipheriv(cipher, secretOf(key), iv, options);
}
extend(Decipheriv2, LazyTransform, {
  setAuthTag(tag, encoding) {
    this[kHandle].setAuthTag(tag, encoding);
    return this;
  },
  ...ofCiphers,
});
export { Cipheriv2 as Cipheriv, Decipheriv2 as Decipheriv };

export function createCipheriv(cipher, key, iv, options) {
  return new Cipheriv2(cipher, key, iv, options);
}

export function createDecipheriv(cipher, key, iv, options) {
  return new Decipheriv2(cipher, key, iv, options);
}
