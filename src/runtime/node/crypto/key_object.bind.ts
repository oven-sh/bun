import * as b from "../../../codegen/bindgen-lib.ts";
import { CryptoKey } from "../../../jsc/webcore/SubtleCrypto.bind.ts";

const js = { capability: "js", throws: true } as const;
const method = { enumerable: false, invalidThis: "throwAsNode", ...js } as const;
/** Rust checks `this`: the error names `KeyObject` for a non-key, and the subclass for the wrong kind. */
const accessor = { invalidThis: "accept", capability: "heap", throws: true } as const;
/** Inherits the `toStringTag` of `KeyObject`: https://github.com/nodejs/node/blob/95b0f9d448832eeb75586c89fab0777a1a4b0610/lib/internal/crypto/keys.js#L146 */
const subclass = { configurable: true, inheritsToStringTag: true } as const;
const construct = { args: { handle: b.any }, rustName: "constructor_with_handle", ...js } as const;
const exportMethod = (rustName: string) =>
  ({ args: { options: b.any }, returns: b.any.returning("string", "object"), rustName, ...method }) as const;

export const KeyObjectType = b.enumeration(["public", "private", "secret"]);
export const AsymmetricKeyTypeName = b.enumeration([
  "rsa",
  "dsa",
  "dh",
  "ec",
  "ed25519",
  "x25519",
  "ml-dsa-44",
  "ml-dsa-65",
  "ml-dsa-87",
  "ml-kem-768",
  "ml-kem-1024",
]);

const toJS = { toJS: true } as const;
export const RsaKeyDetails = b.dictionary({ modulusLength: b.u32, publicExponent: b.any }, toJS);
export const DsaKeyDetails = b.dictionary({ modulusLength: b.u32, divisorLength: b.u32 }, toJS);
export const EcKeyDetails = b.dictionary({ namedCurve: b.string.local }, toJS);

export const JwkKeyType = b.enumeration(["oct", "RSA", "EC", "OKP", "AKP"]);
const [kty, text] = [JwkKeyType, b.string.local];
export const OctJwk = b.dictionary({ kty, k: text }, toJS);
export const RsaPublicJwk = b.dictionary({ kty, n: text, e: text }, toJS);
export const RsaPrivateJwk = b.dictionary(
  { kty, n: text, e: text, d: text, p: text, q: text, dp: text, dq: text, qi: text },
  toJS,
);
export const EcJwk = b.dictionary({ kty, x: text, y: text, crv: text, d: text.optional }, toJS);
export const OkpJwk = b.dictionary({ kty, crv: text, x: text, d: text.optional }, toJS);
export const AkpJwk = b.dictionary({ kty, alg: text, pub: text, priv: text.optional }, toJS);

export const KeyObject = b.class({
  rustPath: "crate::node::crypto::key_object::KeyObject",
  final: false,
  jsType: "JSC::ObjectType",
  configurable: true,
  estimatedSize: true,
  construct: { args: { type: b.any, handle: b.any }, ...js },
  static: {
    from: {
      args: { key: b.instance(() => CryptoKey) },
      expected: { key: ["CryptoKey"] },
      returns: b.self,
      enumerable: false,
      ...js,
    },
  },
  proto: {
    /** The argument is checked first: https://github.com/nodejs/node/blob/4ff6e3fafbbba8684f61be8f51d4a9445f9d321b/lib/internal/crypto/keys.js#L225-L228 */
    equals: {
      rustName: "do_equals",
      args: { otherKeyObject: b.self },
      expected: { otherKeyObject: ["KeyObject"] },
      returns: b.bool,
      ...method,
      capability: "heap",
      invalidThis: "accept",
    },
    type: { getter: KeyObjectType, invalidThis: "throwAsNode" },
    toCryptoKey: {
      args: { algorithm: b.any, extractable: b.any, keyUsages: b.any },
      returns: b.any.returning("object"),
      ...method,
    },
  },
  calledFromCpp: { equals: { args: { other: b.any }, returns: b.bool } },
});

export const SecretKeyObject = b.class({
  extends: KeyObject,
  ...subclass,
  construct,
  proto: {
    export: { ...exportMethod("export_secret"), invalidThis: "accept" },
    symmetricKeySize: { getter: b.u32, ...accessor },
  },
});

export const AsymmetricKeyObject = b.class({
  extends: KeyObject,
  final: false,
  ...subclass,
  construct: { args: { type: b.any, handle: b.any }, length: 0, rustName: "constructor", ...js },
  proto: {
    asymmetricKeyType: { getter: AsymmetricKeyTypeName.optional, ...accessor },
    asymmetricKeyDetails: { getter: b.any, ...accessor },
  },
});

export const PublicKeyObject = b.class({
  extends: AsymmetricKeyObject,
  ...subclass,
  construct,
  proto: { export: exportMethod("export_public") },
});

export const PrivateKeyObject = b.class({
  extends: AsymmetricKeyObject,
  ...subclass,
  construct,
  proto: { export: exportMethod("export_private") },
});
