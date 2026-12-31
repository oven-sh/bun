import * as b from "../../../codegen/bindgen-lib.ts";
import { KeyObject } from "./key_object.bind.ts";

const brandCheck = { invalidThis: "throwAsNode" } as const;
const js = { capability: "js", throws: true } as const;
const heapMethod = { capability: "heap", throws: true, ...brandCheck } as const;
const cached = { cache: true, ...heapMethod } as const;
const text = b.string.local;
const checkMatchMethod = (name: string) =>
  ({
    args: { [name]: text, options: b.any },
    expected: { [name]: ["string"] },
    returns: text.optional,
    ...js,
    ...brandCheck,
  }) as const;
const keyPredicate = {
  args: { pkey: b.instance(() => KeyObject) },
  expected: { pkey: ["KeyObject"] },
  returns: b.bool,
  ...js,
  ...brandCheck,
} as const;
const fingerprint = { getter: text, ...cached } as const;
const toPem = { returns: text, rustName: "to_pem", ...heapMethod } as const;

export const X509Certificate = b.class({
  rustPath: "crate::node::crypto::x509_certificate::X509Certificate",
  jsType: "JSC::ObjectType",
  configurable: true,
  estimatedSize: true,
  construct: { args: { buffer: b.any }, ...js },
  proto: {
    ca: { getter: b.bool, ...brandCheck },
    checkEmail: checkMatchMethod("email"),
    checkHost: checkMatchMethod("name"),
    checkIP: { ...checkMatchMethod("ip"), rustName: "check_ip" },
    checkIssued: {
      args: { otherCert: b.self },
      expected: { otherCert: ["X509Certificate"] },
      returns: b.bool,
      ...brandCheck,
    },
    checkPrivateKey: keyPredicate,
    fingerprint,
    fingerprint256: fingerprint,
    fingerprint512: fingerprint,
    infoAccess: { getter: text.optional, ...heapMethod },
    issuer: { getter: text.optional, ...cached },
    issuerCertificate: { getter: b.any, ...heapMethod, throws: false },
    keyUsage: { getter: b.any, ...heapMethod },
    /** `b.any`: typed getters are assumed to run no JavaScript, but building the error of this one can run a setter. */
    publicKey: { getter: b.any, cache: true, ...js, ...brandCheck },
    raw: { getter: b.bufferSource, ...cached },
    serialNumber: { getter: text, ...cached },
    signatureAlgorithm: { getter: text.optional, ...heapMethod, throws: false },
    signatureAlgorithmOid: { getter: text.optional, ...heapMethod },
    subject: { getter: text.optional, ...cached },
    subjectAltName: { getter: text.optional, ...cached },
    toJSON: toPem,
    toLegacyObject: { returns: b.any.returning("object"), passThis: true, ...heapMethod },
    toString: toPem,
    validFrom: { getter: text, ...cached },
    validFromDate: { getter: b.f64.asDate, ...brandCheck },
    validTo: { getter: text, ...cached },
    validToDate: { getter: b.f64.asDate, ...brandCheck },
    verify: keyPredicate,
  },
});
