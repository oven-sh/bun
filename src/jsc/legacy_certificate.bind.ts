import * as b from "../codegen/bindgen-lib.ts";

const text = b.string.local;

export const LegacyCertificate = b.dictionary(
  {
    subject: b.object,
    issuer: b.object,
    subjectaltname: b.any,
    infoAccess: b.any,
    modulus: text.optional,
    exponent: text.optional,
    bits: b.u32.optional,
    pubkey: b.bufferSource.optional,
    asn1Curve: text.optional,
    nistCurve: text.optional,
    valid_from: text,
    valid_to: text,
    fingerprint: text,
    fingerprint256: text,
    fingerprint512: text,
    ext_key_usage: b.any,
    serialNumber: text,
    raw: b.bufferSource,
    ca: b.bool,
  },
  { toJS: true },
);
