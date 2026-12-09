"use dough";
import { Writable } from "node:stream";
import { extend } from "./crypto-streams.ts";

const signatures = require("internal/crypto-signatures").natives, errors = require("internal/errors"), kHandle = Symbol("kHandle");

function update(data, encoding) {
  this[kHandle].update(this, data, encoding);
  return this;
}

function begin(self, kind, algorithm, options) {
  errors.expectString(algorithm, "algorithm");
  const handle = new kind();
  handle.init(algorithm);
  Writable.call(self, options);
  self[kHandle] = handle;
}

function _write(chunk, encoding, done) {
  this.update(chunk, encoding);
  done();
}

export function Sign(algorithm, options) {
  if (!(this instanceof Sign)) return new Sign(algorithm, options);
  begin(this, signatures.Sign, algorithm, options);
}
extend(Sign, Writable, {
  _write,
  update,
  sign(options, encoding) {
    return this[kHandle].sign(options, encoding);
  },
});

export function Verify(algorithm, options) {
  if (!(this instanceof Verify)) return new Verify(algorithm, options);
  begin(this, signatures.Verify, algorithm, options);
}
extend(Verify, Writable, {
  _write,
  update,
  verify(options, signature, encoding) {
    return this[kHandle].verify(options, signature, encoding);
  },
});

export function createSign(algorithm, options) {
  return new Sign(algorithm, options);
}

export function createVerify(algorithm, options) {
  return new Verify(algorithm, options);
}
