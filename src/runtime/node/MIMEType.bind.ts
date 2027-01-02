import * as b from "../../codegen/bindgen-lib.ts";

const heap = { capability: "heap", throws: true } as const;
const js = { capability: "js", throws: true } as const;
const name = b.string.loose.local;
// An iterator leads to the map, so nothing is promised of what it holds or of who reads it.
const usesMap = { passThis: true, ...js } as const;
const iterates = { returns: b.object, ...usesMap, throws: false } as const;
const shape = { jsType: "JSC::ObjectType", configurable: true, call: heap } as const;

export const MIMEParams = b.class({
  rustPath: "crate::node::mime_type::MIMEParams",
  ...shape,
  construct: { capability: "heap", passStructure: true, fresh: true },
  internalFields: {
    map: b.cell("JSC::JSMap", "JavaScriptCore/JSMap.h", "bindgen::JsLocal<'a, bun_jsc::JSMap>"),
  },
  proto: {
    get: { args: { name }, returns: b.any, ...usesMap },
    has: { args: { name }, returns: b.bool, ...usesMap },
    set: { args: { name, value: name }, ...usesMap },
    delete: { args: { name }, ...usesMap },
    toString: { returns: b.string.local, rustName: "to_js_string", ...usesMap },
    entries: iterates,
    keys: iterates,
    values: iterates,
    "@@iterator": { sameAs: "entries" },
    toJSON: { sameAs: "toString" },
  },
});

const accessor = { invalidThis: "throwAsFunction", ...heap } as const;
const part = { getter: name, setter: true, ...accessor } as const;

export const MIMEType = b.class({
  rustPath: "crate::node::mime_type::MIMEType",
  ...shape,
  construct: { args: { input: b.any, parsed: b.any }, length: 1, passStructure: true, fresh: true, ...js },
  // `params` is parsed from `input` when it is first read.
  internalFields: { input: b.string.local, params: b.instance(() => MIMEParams) },
  staticAfterPrototype: true,
  static: { parse: { args: { input: name }, returns: b.self.nullable, enumerable: false, ...heap } },
  proto: {
    type: part,
    subtype: part,
    essence: { getter: b.string.local, ignoresAssignment: true, ...accessor },
    params: { getter: b.instance(() => MIMEParams), ignoresAssignment: true, passThis: true, ...accessor },
    toString: { returns: b.string.local, rustName: "to_js_string", passThis: true, ...js },
    toJSON: { sameAs: "toString" },
  },
});
