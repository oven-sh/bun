import * as b from "../../../codegen/bindgen-lib.ts";

const member = { invalidThis: "throwAsNode" } as const;
const js = { capability: "js", throws: true } as const;
const heapMember = { capability: "heap", throws: true, ...member } as const;
const cached = { cache: true, ...heapMember } as const;
const text = b.string.local;
const check = (name: string) =>
  ({ args: { [name]: b.any, options: b.any }, returns: text.optional, ...js, ...member }) as const;
const compare = (name: string) => ({ args: { [name]: b.any }, returns: b.bool, ...js, ...member }) as const;
const fingerprint = { getter: text, ...cached } as const;
const pem = { returns: text, rustName: "to_pem", ...heapMember } as const;

export const X509Certificate = b.class({
  rustPath: "crate::node::crypto::x509_certificate::X509Certificate",
  jsType: "JSC::ObjectType",
  configurable: true,
  estimatedSize: true,
  construct: { args: { buffer: b.any }, ...js },
  proto: {
    ca: { getter: b.bool, ...member },
    checkEmail: check("email"),
    checkHost: check("name"),
    checkIP: { ...check("ip"), rustName: "check_ip" },
    checkIssued: compare("otherCert"),
    checkPrivateKey: compare("pkey"),
    fingerprint,
    fingerprint256: fingerprint,
    fingerprint512: fingerprint,
    infoAccess: { getter: text.optional, ...heapMember },
    issuer: { getter: text.optional, ...cached },
    issuerCertificate: { getter: b.any, ...heapMember, throws: false },
    keyUsage: { getter: b.any, ...heapMember },
    /** The compiler takes a getter with a type to run no JavaScript, and the error of this one can run a setter. */
    publicKey: { getter: b.any, cache: true, ...js, ...member },
    raw: { getter: b.bufferSource, ...cached },
    serialNumber: { getter: text, ...cached },
    signatureAlgorithm: { getter: text.optional, ...heapMember, throws: false },
    signatureAlgorithmOid: { getter: text, ...heapMember },
    subject: { getter: text.optional, ...cached },
    subjectAltName: { getter: text.optional, ...cached },
    toJSON: pem,
    toLegacyObject: { returns: b.any.returning("object"), ...heapMember },
    toString: pem,
    validFrom: { getter: text, ...cached },
    validFromDate: { getter: b.f64.asDate, ...member },
    validTo: { getter: text, ...cached },
    validToDate: { getter: b.f64.asDate, ...member },
    verify: compare("pkey"),
  },
});
