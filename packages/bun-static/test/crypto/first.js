// Each of these may be the first thing that needs the library for a hash. Without an argument, this lists them.
import crypto from "node:crypto";
import { attempt, describe } from "./common.js";

const prototypeOf = Object.getPrototypeOf;
const USES = {
  usual: hash => hash.update("61", "hex").update("é", "latin1").update(new Float64Array(1)) === hash,
  copy: hash => hash.copy?.().update("b").digest(),
  view: hash => hash.update(new DataView(new ArrayBuffer(2))) === hash,
  encoding: hash => hash.update("61", "HEX").update("a", "none") === hash,
  odd: hash => hash.update("6", "hex"),
  number: hash => hash.update(1),
  twice: hash => [hash.digest(), hash.digest()],
  converted: hash => hash.digest({ toString: () => (hash.update("b"), "hex") }),
  end: hash => hash.end("b").read(),
  late: hash => (hash.digest().fill(0), hash.end().read()),
  stream: hash => hash instanceof require("node:stream").Transform,
  instance: hash => [hash instanceof crypto.Hash, hash instanceof crypto.Hmac],
  class: hash => [hash.constructor.name, hash.constructor.prototype === prototypeOf(hash)],
  assign: hash => [Object.assign(hash, { constructor: 1, more: 2 }).constructor, Object.keys(hash)],
  keys: hash => [Reflect.ownKeys(hash), Reflect.ownKeys(prototypeOf(hash)), "pipe" in hash],
  names: hash => Object.values(prototypeOf(hash)).map(({ name, length }) => [name, length]),
  handle: hash => hash[Object.getOwnPropertySymbols(hash)[0]].update(1, "b"),
  heir: hash => !!Object.create(hash).update("b"),
  proxy: hash => !!new Proxy(hash, {}).update("b"),
  spread: hash => !!hash.update.call({ ...hash }, "b"),
  frozen: hash => [Object.freeze(hash).update("b") === hash, !!hash.update(new DataView(new ArrayBuffer(1)))],
  frozenClass: hash => [Object.freeze(prototypeOf(hash)).constructor.name, hash.end("b").read()],
  patched(hash) {
    const { _flush } = hash;
    prototypeOf(hash)._flush = function (callback) {
      _flush.call(this.update("c"), callback);
    };
    return hash.end("b").read();
  },
  others: hash =>
    [crypto.createHash("md4"), crypto.createHmac("md4", "")].map(other => prototypeOf(other) === prototypeOf(hash)),
};

const [name, create] = process.argv.slice(2);
if (!name) console.log(Object.keys(USES).join(" "));
else
  for (const digest of ["SHA512", "sha256"]) {
    const hash = crypto[create](digest, create === "createHmac" ? "key" : undefined).update("a");
    await attempt(name, () => USES[name](hash));
    await attempt("then", () => describe(hash.update("").digest()));
  }
