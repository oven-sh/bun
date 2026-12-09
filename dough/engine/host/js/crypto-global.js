"use strict";
// The global `crypto`, without what only `subtle` needs
const errors = require("internal/errors");
const typeError = message => binding.coded(new TypeError(message), "ERR_INVALID_ARG_TYPE");
const internal = Symbol();
let basics;

class Crypto {
  constructor(key = undefined) {
    if (key !== internal) throw errors.ERR_ILLEGAL_CONSTRUCTOR();
  }

  get subtle() {
    if (this !== exports.crypto) throw errors.ERR_INVALID_THIS("Crypto");
    return require("internal/webcrypto").subtle;
  }

  set subtle(ignored) {}

  getRandomValues(array) {
    if (this !== exports.crypto) throw errors.ERR_INVALID_THIS("Crypto");
    if (arguments.length === 0) throw errors.withCode("ERR_MISSING_ARGS", 'The "array" argument must be specified');
    if (!ArrayBuffer.isView(array)) throw typeError("Failed to execute 'getRandomValues' on 'Crypto': 1st argument is not an ArrayBufferView.");
    if ("FD".includes(binding.kindOf(array)[0])) throw new DOMException("The data argument must be an integer-type TypedArray", "TypeMismatchError");
    return binding.fillRandomly(array);
  }

  randomUUID() {
    if (this !== exports.crypto) throw errors.ERR_INVALID_THIS("Crypto");
    return binding.uuid(4);
  }

  timingSafeEqual(a, b) {
    return (basics ??= require("internal/crypto-basics")).natives.timingSafeEqual(a, b);
  }
}
errors.webInterface(Crypto);
binding.dress(Crypto.prototype, "getRandomValues randomUUID timingSafeEqual subtle", "c");
errors.withoutNew(Crypto, "@ constructor cannot be invoked without 'new'");

Object.assign(exports, { Crypto, crypto: new Crypto(internal) });
