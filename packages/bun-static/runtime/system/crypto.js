// The streams of node:crypto and crypto.hash, from src/js/node/crypto.ts. Other files have the members that are native in Bun.
// Spelled: crypto["'`]|create(Hash|Hmac|Cipheriv|Decipheriv|Sign|Verify)\b

const { engineBinding, usualName } = require("./cryptocommon");
const { Hash, Hmac, oneShotDigest, resume } = require("./digests");

$provide("node_crypto_binding.cpp:createNodeCryptoBinding", {
  Hash,
  Hmac,
  oneShotDigest,
  Cipher: function (isDecipher, name, key, iv, options) {
    return new (require("./ciphers").Cipher)(isDecipher, name, key, iv, options);
  },
  Sign: function () {
    return new ($optional("./signatures") ?? engineBinding()).Sign();
  },
  Verify: function () {
    return new ($optional("./signatures") ?? engineBinding()).Verify();
  },
});

// Few programs use a hash or a cipher as a stream. The classes inherit from these two until something looks further.

function LazyTransform(options) {
  this._options = options;
}
function Writable(options) {
  inheritFromStreams();
  require("node:stream").Writable.call(this, options);
}
const normalizeEncoding = name =>
  name === "utf8" || name === "hex" || name === "base64"
    ? name
    : require("./adapters").normalizeEncoding(usualName(name && `${name}`));
const [classes, methods] = [{ __proto__: null }, { __proto__: null }];
/** Its prototype is from open/hashes.js, and passes on to these methods what it does not do itself. */
function toHashClass(C, name, own) {
  [classes[name], methods[name]] = [C, own];
  C.prototype = $prelude.prototypeOfHashes(name);
  Reflect.defineProperty(C.prototype, "constructor", { value: C, writable: true });
  Reflect.setPrototypeOf(C.prototype, LazyTransform.prototype);
}
module.exports = { LazyTransform, Writable, normalizeEncoding, toHashClass };

const { members, kHandle, transforms, writables } = require("node/crypto");

let inherits = false;
function inheritFromStreams() {
  if (inherits) return;
  function inherit(C, Base) {
    Reflect.setPrototypeOf(C, Base);
    Reflect.setPrototypeOf(C.prototype, Base.prototype);
  }
  for (const C of writables) inherit(C, require("node:stream").Writable);
  for (const C of transforms) inherit(C, require("internal/streams/lazy_transform"));
  inherits = true;
}
function standIn({ prototype }, load) {
  // What the constructors store does not get to the traps.
  for (const key of [kHandle, "_options", "_decoder"]) Object.defineProperty(prototype, key, { writable: true });
  Object.setPrototypeOf(prototype, $prelude.latePrototype(load));
}
const streamPrototype = () => (inheritFromStreams(), require("internal/streams/lazy_transform").prototype);
standIn(LazyTransform, streamPrototype);
standIn(Writable, () => (inheritFromStreams(), require("node:stream").Writable.prototype));
$prelude.hooks.hashes = { classes, handles: { Hash, Hmac }, members, methods, resume, streamPrototype };

const streamClass = name => () => (inheritFromStreams(), $standsFor(members[name], `node:crypto.${name}`));
$provideLazily("node:crypto.Hash", streamClass("Hash"));
$provideLazily("node:crypto.Hmac", streamClass("Hmac"));
$provideLazily("node:crypto.Cipheriv", streamClass("Cipheriv"));
$provideLazily("node:crypto.Decipheriv", streamClass("Decipheriv"));
$provideLazily("node:crypto.Sign", streamClass("Sign"));
$provideLazily("node:crypto.Verify", streamClass("Verify"));
$provide("node:crypto.hash", members.hash);
$provide("node:crypto.createCipheriv", members.createCipheriv);
$provide("node:crypto.createDecipheriv", members.createDecipheriv);
$provide("node:crypto.createSign", members.createSign);
$provide("node:crypto.createVerify", members.createVerify);
