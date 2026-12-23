import * as b from "../../codegen/bindgen-lib.ts";

const js = { capability: "js", throws: true } as const;
const brandCheck = { invalidThis: "throwAsNode" } as const;
const cached = { cache: true, passThis: true, capability: "heap", throws: true, ...brandCheck } as const;

// For their cached strings.
export const KeyTypeName = b.enumeration(["public", "private", "secret"]);
const toJS = { toJS: true } as const;
export const KeyUsageName = b.enumeration(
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
  toJS,
);
export const JwkMemberName = b.enumeration(
  ["alg", "crv", "d", "dp", "dq", "e", "ext", "k", "key_ops", "kty", "n", "p", "priv", "pub", "q", "qi", "x", "y"],
  toJS,
);
export const JwkKtyOrCrv = b.enumeration(
  ["oct", "RSA", "EC", "OKP", "AKP", "P-256", "P-384", "P-521", "Ed25519", "X25519"],
  { toJS: true, spellings: true },
);

export const CryptoKey = b.class({
  rustPath: "crate::webcore::CryptoKey",
  webIDL: true,
  outlivesFeature: true,
  estimatedSize: true,
  construct: "illegal",
  proto: {
    type: { getter: KeyTypeName, ...brandCheck },
    extractable: { getter: b.bool, ...brandCheck },
    algorithm: { getter: b.any, ...cached },
    usages: { getter: b.jsArray, ...cached },
    "@@inspectCustom": {
      args: { depth: b.any, options: b.any },
      returns: b.any,
      name: "anonymous",
      invalidThis: "accept",
      ...js,
    },
  },
  calledFromCpp: { equals: { args: { other: b.any }, returns: b.bool } },
});

const name = b.string.local;
const key = b.instance(() => CryptoKey);
export const KeyAlgorithm = b.dictionary({ name }, toJS);
export const AesKeyAlgorithm = b.dictionary({ name, length: b.f64 }, toJS);
export const EcKeyAlgorithm = b.dictionary({ name, namedCurve: b.string.local }, toJS);
export const HmacKeyAlgorithm = b.dictionary({ name, hash: b.any, length: b.f64 }, toJS);
export const RsaHashedKeyAlgorithm = b.dictionary(
  { name, modulusLength: b.u32, publicExponent: b.bufferSource, hash: b.any },
  toJS,
);
export const CryptoKeyForInspect = b.dictionary(
  { type: KeyTypeName, extractable: b.bool, algorithm: b.any, usages: b.jsArray },
  toJS,
);
export const CryptoKeyPair = b.dictionary({ privateKey: key, publicKey: key }, toJS);
export const EncapsulatedBits = b.dictionary({ sharedKey: b.bufferSource, ciphertext: b.bufferSource }, toJS);
export const EncapsulatedKey = b.dictionary({ ciphertext: b.bufferSource, sharedKey: key }, toJS);

/** The body converts the arguments, because Node's messages say which one it is. */
const args = { args: b.any.variadic };
const method = (length: number) => ({ args, length, returns: b.any, rejects: true, ...brandCheck, ...js }) as const;

export const SubtleCrypto = b.class({
  rustPath: "crate::webcore::SubtleCrypto",
  webIDL: true,
  outlivesFeature: "accessorsOnly",
  construct: "illegal",
  static: { supports: { args, length: 2, returns: b.bool, ...js } },
  proto: {
    encrypt: method(3),
    decrypt: method(3),
    sign: method(3),
    verify: method(4),
    digest: method(2),
    generateKey: method(3),
    deriveKey: method(5),
    deriveBits: method(2),
    importKey: method(5),
    exportKey: method(2),
    wrapKey: method(4),
    unwrapKey: method(7),
    getPublicKey: method(2),
    encapsulateBits: method(2),
    encapsulateKey: method(5),
    decapsulateBits: method(3),
    decapsulateKey: method(6),
  },
});
