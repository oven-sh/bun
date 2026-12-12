import * as b from "../../../codegen/bindgen-lib.ts";

const js = { capability: "js", throws: true } as const;
const method = { enumerable: false, invalidThis: "throwAsNode", ...js } as const;
/** The message names the base class for what is no key, and the subclass for a key of another kind. */
const getter = { invalidThis: "accept", capability: "heap", throws: true } as const;
const subclass = { configurable: true, inheritsToStringTag: true } as const;
const construct = { args: { handle: b.any }, rustName: "from_handle", ...js } as const;
const exportAs = (rustName: string) =>
  ({ args: { options: b.any }, returns: b.any.returning("string", "object"), rustName, ...method }) as const;

export const KeyObjectType = b.enumeration(["public", "private", "secret"]);
/** In the order of `bun_crypto::key::Algorithm`. */
export const AsymmetricKeyType = b.enumeration(
  "rsa dsa dh ec ed25519 x25519 ml-dsa-44 ml-dsa-65 ml-dsa-87 ml-kem-768 ml-kem-1024".split(" "),
  { spellings: true },
);

const toJS = { toJS: true } as const;
export const RsaKeyDetails = b.dictionary({ modulusLength: b.u32, publicExponent: b.any }, toJS);
export const DsaKeyDetails = b.dictionary({ modulusLength: b.u32, divisorLength: b.u32 }, toJS);
export const EcKeyDetails = b.dictionary({ namedCurve: b.string.local }, toJS);

export const KeyObject = b.class({
  rustPath: "crate::node::crypto::key_object::KeyObject",
  final: false,
  jsType: "JSC::ObjectType",
  configurable: true,
  estimatedSize: true,
  construct: { args: { type: b.any, handle: b.any }, ...js },
  static: { from: { args: { key: b.any }, returns: b.self, enumerable: false, ...js } },
  proto: {
    equals: { args: { otherKeyObject: b.any }, returns: b.bool, ...method, invalidThis: "accept" },
    type: { getter: KeyObjectType, invalidThis: "throwAsNode" },
    toCryptoKey: { args: { algorithm: b.any, extractable: b.any, keyUsages: b.any }, returns: b.object, ...method },
  },
  calledFromCpp: { isSameKeyAs: { args: { other: b.any }, returns: b.bool } },
});

export const SecretKeyObject = b.class({
  extends: KeyObject,
  ...subclass,
  construct,
  proto: {
    export: { ...exportAs("export_secret"), invalidThis: "accept" },
    symmetricKeySize: { getter: b.u32, ...getter },
  },
});

export const AsymmetricKeyObject = b.class({
  extends: KeyObject,
  final: false,
  ...subclass,
  construct: { args: { type: b.any, handle: b.any }, length: 0, rustName: "constructor", ...js },
  proto: {
    asymmetricKeyType: { getter: AsymmetricKeyType.optional, ...getter },
    asymmetricKeyDetails: { getter: b.any, ...getter },
  },
});

export const PublicKeyObject = b.class({
  extends: AsymmetricKeyObject,
  ...subclass,
  construct,
  proto: { export: exportAs("export_public") },
});

export const PrivateKeyObject = b.class({
  extends: AsymmetricKeyObject,
  ...subclass,
  construct,
  proto: { export: exportAs("export_private") },
});
