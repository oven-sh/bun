import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::webcore::subtle_crypto" });

const js = { capability: "js", throws: true } as const;

/** In the order in which a key lists them. */
export const KeyUsage = b.enumeration(
  [
    "encrypt",
    "decrypt",
    "sign",
    "verify",
    "deriveKey",
    "deriveBits",
    "wrapKey",
    "unwrapKey",
    "encapsulateKey",
    "encapsulateBits",
    "decapsulateKey",
    "decapsulateBits",
  ],
  { toJS: true, spellings: true },
);

export const KeyTypeName = b.enumeration(["public", "private", "secret"], { toJS: true });

/** Of the dictionaries that are read and made. */
export const CryptoMember = b.enumeration(
  [
    ...["name", "additionalData", "context", "counter", "hash", "info", "iterations", "iv", "label", "length"],
    ...["modulusLength", "namedCurve", "public", "publicExponent", "salt", "saltLength", "tagLength"],
    ...["alg", "crv", "d", "dp", "dq", "e", "ext", "k", "key_ops", "kty", "n", "oth", "p", "priv", "pub", "q", "qi"],
    ...["r", "t", "use", "x", "y"],
    ...["algorithm", "ciphertext", "extractable", "privateKey", "publicKey", "sharedKey", "type", "usages"],
  ],
  { toJS: true, spellings: true },
);

const cached = { cache: true, passThis: true, capability: "heap", throws: true } as const;

export const CryptoKey = b.class({
  rustPath: "crate::webcore::CryptoKey",
  threads: "any",
  ownerMayMove: true,
  webIDL: true,
  outlivesFeature: true,
  estimatedSize: true,
  construct: "illegal",
  proto: {
    type: { getter: KeyTypeName },
    extractable: { getter: b.bool },
    algorithm: { getter: b.object, ...cached },
    usages: { getter: b.jsArray, ...cached },
    "@@inspectCustom": {
      args: { depth: b.any, options: b.any },
      returns: b.any,
      name: "anonymous",
      invalidThis: "accept",
      ...js,
    },
  },
  calledFromCpp: {
    /** A `WebCore::CryptoKeyType`. */
    keyType: { returns: b.u8 },
    isExtractable: { returns: b.bool, rustName: "get_extractable" },
    hasSameAttributesAs: { args: { other: b.any }, returns: b.bool },
    fromKeyObject: {
      static: true,
      args: { keyObject: b.any, algorithm: b.any, extractable: b.any, usages: b.any },
      returns: b.any,
      ...js,
    },
  },
});

/**
 * Which dictionary an algorithm is depends on its name, and on the operation, so the body converts the arguments.
 * It also checks `this` and how many there are: `rejects` would settle a promise of a disposed `Bun.ModuleGraph`.
 */
const operation = (length: number) =>
  ({ args: { operands: b.any.variadic }, length, returns: b.any, invalidThis: "accept", ...js }) as const;

export const supports = b.fn({
  args: { operation: b.any, algorithm: b.any.ifPassed, lengthOrAdditionalAlgorithm: b.any.ifPassed },
  length: 2,
  returns: b.bool,
  passThis: true,
  ...js,
});

export const SubtleCrypto = b.class({
  rustPath: "crate::webcore::SubtleCrypto",
  threads: "any",
  ownerMayMove: true,
  webIDL: true,
  outlivesFeature: true,
  construct: "illegal",
  static: { supports: { function: supports } },
  proto: {
    encrypt: operation(3),
    decrypt: operation(3),
    sign: operation(3),
    verify: operation(4),
    digest: operation(2),
    generateKey: operation(3),
    deriveKey: operation(5),
    deriveBits: operation(2),
    importKey: operation(5),
    exportKey: operation(2),
    wrapKey: operation(4),
    unwrapKey: operation(7),
    getPublicKey: operation(2),
    encapsulateBits: operation(2),
    encapsulateKey: operation(5),
    decapsulateBits: operation(3),
    decapsulateKey: operation(6),
  },
  calledFromCpp: { createForRealm: { static: true, returns: b.any, capability: "heap" } },
});
