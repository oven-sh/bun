// CryptoKey. static_tier_webcrypto.rs makes what it holds.
// Spelled: CryptoKey

const { asInterface, constructInEngine, hide, readInEngine, withOwnProperties } = require("./interfaces");

/** In the order of their bits. */
// prettier-ignore
const USAGES = [
  "encrypt", "decrypt", "sign", "verify", "deriveKey", "deriveBits", "wrapKey", "unwrapKey",
  "encapsulateKey", "encapsulateBits", "decapsulateKey", "decapsulateBits",
];
const USAGE_BITS = { __proto__: null };
for (let n = 0; n < USAGES.length; n++) USAGE_BITS[USAGES[n]] = 1 << n;
const TYPES = ["public", "private", "secret"];
const OURS = Symbol();
const namesOfUsages = bits => USAGES.filter((_, n) => bits & (1 << n));

let stateOf;
class CryptoKey {
  #state;
  #algorithm;
  #usages;
  static {
    stateOf = x => ($isObject(x) && #state in x ? x.#state : undefined);
  }
  constructor(...args) {
    if (args[0] !== OURS) return constructInEngine(CryptoKey, new.target, args);
    this.#state = args[1];
    $prelude.crossesAs(this, makeReal);
  }
  get type() {
    return this.#state.type;
  }
  get extractable() {
    return this.#state.isExtractable;
  }
  get algorithm() {
    return (this.#algorithm ??= algorithmOf(this.#state));
  }
  get usages() {
    return (this.#usages ??= namesOfUsages(this.#state.usages));
  }
}
function makeReal() {
  return withOwnProperties($prelude.engine("offered", $sys.subtleOffer(stateOf(this).sealed)), this);
}
makeReal.brand = "CryptoKey";
function algorithmOf({ name, sealed }) {
  const members = $sys
    .subtleAlgorithm(sealed)
    .map(([key, x]) => [key, key === "hash" ? { name: x } : key === "publicExponent" ? new Uint8Array(x) : x]);
  return Object.fromEntries([["name", name], ...members]);
}
$provide("CryptoKey", asInterface(CryptoKey, stateOf));

const INSPECT = Symbol.for("nodejs.util.inspect.custom");
const { inspect } = {
  inspect(depth, options, ...rest) {
    return $prelude.engine("call", readInEngine("CryptoKey", INSPECT, this), this, depth, options, ...rest);
  },
};
hide(CryptoKey.prototype, INSPECT, inspect);

/** Takes what "describe" gives in Rust, and the name of the algorithm. */
const newKey = ({ 0: sealed, 1: type, 2: isExtractable, 3: usages }, name) =>
  new CryptoKey(OURS, { sealed, type: TYPES[type], name, isExtractable, usages });

module.exports = { USAGES, USAGE_BITS, namesOfUsages, newKey, stateOf };
