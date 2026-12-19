import * as b from "../../codegen/bindgen-lib.ts";

const legacyCodes = Object.fromEntries(
  [
    "INDEX_SIZE_ERR",
    "DOMSTRING_SIZE_ERR",
    "HIERARCHY_REQUEST_ERR",
    "WRONG_DOCUMENT_ERR",
    "INVALID_CHARACTER_ERR",
    "NO_DATA_ALLOWED_ERR",
    "NO_MODIFICATION_ALLOWED_ERR",
    "NOT_FOUND_ERR",
    "NOT_SUPPORTED_ERR",
    "INUSE_ATTRIBUTE_ERR",
    "INVALID_STATE_ERR",
    "SYNTAX_ERR",
    "INVALID_MODIFICATION_ERR",
    "NAMESPACE_ERR",
    "INVALID_ACCESS_ERR",
    "VALIDATION_ERR",
    "TYPE_MISMATCH_ERR",
    "SECURITY_ERR",
    "NETWORK_ERR",
    "ABORT_ERR",
    "URL_MISMATCH_ERR",
    "QUOTA_EXCEEDED_ERR",
    "TIMEOUT_ERR",
    "INVALID_NODE_TYPE_ERR",
    "DATA_CLONE_ERR",
  ].map((name, index) => [name, { constant: index + 1 }]),
);

const construct = {
  args: { message: b.string.loose.local.optional, options: b.any },
  length: 0,
  capability: "js",
  throws: true,
  passStructure: "onDemand",
} as const;

export const DOMException = b.class({
  rustPath: "crate::webcore::DOMException",
  webIDL: true,
  nodeInvalidThis: true,
  final: false,
  structSize: 8,
  errorData: true,
  prototypeBase: "Error",
  construct,
  internalFields: { name: b.string.local, message: b.string.local },
  proto: {
    code: { getter: b.u16, pure: true },
    name: { internalField: "name" },
    message: { internalField: "message" },
    ...legacyCodes,
  },
  static: legacyCodes,
  calledFromCpp: {
    createWithCode: { static: true, args: { code: b.u8, message: b.string.local }, returns: b.any, capability: "heap" },
  },
  calledFromRust: {
    finish: { args: { isConstructing: b.bool } },
    setStack: { args: { stack: b.any } },
  },
});

export const QuotaExceededError = b.class({
  rustPath: "crate::webcore::QuotaExceededError",
  extends: DOMException,
  webIDL: true,
  nodeInvalidThis: true,
  construct,
  proto: {
    quota: { getter: b.f64.nullable, pure: true },
    requested: { getter: b.f64.nullable, pure: true },
  },
});
