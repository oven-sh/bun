import * as b from "../../codegen/bindgen-lib.ts";
import { BlobOrBuildArtifact } from "./Blob.bind.ts";

export default b.module({ rustPath: "crate::webcore::form_data" });

const from_ = ["string", "buffer"] as const;
const boundary = b.bytes({ from: from_, shared: "copied" }).nullable;
const parse = { returns: b.any, capability: "heap", throws: true } as const;

/** Without a boundary, or with an empty one, the input is URL-encoded. A `Blob` that is a file is empty. */
export const from = b.overloads(
  {
    ...parse,
    args: { input: BlobOrBuildArtifact.withValue, boundary },
    rustPath: "crate::webcore::form_data::from_blob",
  },
  {
    ...parse,
    args: { input: b.bytes({ from: from_, held: "handle" }), boundary },
    rustPath: "crate::webcore::form_data::from_bytes",
  },
);

const heap = { capability: "heap", throws: true } as const;
const js = { capability: "js", throws: true } as const;
const lookUp = { args: { name: b.string.usv.local }, requiredArguments: 1, ...heap } as const;
const store = {
  args: { name: b.string.usv.wtf, value: b.any, filename: b.any.ifPassed },
  requiredArguments: 2,
  length: 2,
  ...js,
} as const;
const iterates = { returns: b.instance(() => FormDataIterator), capability: "heap", passThis: true } as const;
const locked = { configurable: false, writable: false } as const;

export const FormData = b.class({
  rustPath: "crate::webcore::DOMFormData",
  threads: "locked",
  ownerMayMove: true,
  webIDL: true,
  jsType: "WebCore::JSDOMWrapperType",
  outlivesFeature: true,
  memoryCost: true,
  construct: {},
  static: { from: { function: from, ...locked } },
  proto: {
    append: store,
    delete: lookUp,
    get: { ...lookUp, returns: b.any.returning("string", "Blob", "null") },
    getAll: { ...lookUp, returns: b.jsArray },
    has: { ...lookUp, returns: b.bool },
    set: store,
    entries: iterates,
    keys: iterates,
    values: iterates,
    forEach: { args: { callback: b.any, thisArg: b.any }, length: 1, passThis: true, ...js },
    toJSON: { returns: b.object, rustName: "to_json", length: 1, calledFromCpp: true, ...locked, ...heap },
    length: { getter: b.u32, enumerable: false, configurable: false },
    "@@iterator": { sameAs: "entries" },
  },
});

export const FormDataIterator = b.class({
  rustPath: "crate::webcore::FormDataIterator",
  threads: "locked",
  ownerMayMove: true,
  webIDL: true,
  className: "FormData Iterator",
  prototypeBase: "Iterator",
  outlivesFeature: true,
  internalFields: { target: b.instance(() => FormData) },
  proto: { next: { returns: b.object, passThis: true, ...heap } },
});
