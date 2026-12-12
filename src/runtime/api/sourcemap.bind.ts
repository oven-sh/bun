import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::api::js_source_map" });

const js = { capability: "js", throws: true, passThis: true } as const;
const find = { ...js, returns: b.any.returning("object") } as const;

export const SourceMap = b.class({
  rustPath: "crate::api::js_source_map::JSSourceMap",
  estimatedSize: true,
  construct: {
    passStructure: true,
    args: { payload: b.any, options: b.any },
    capability: "js",
    throws: true,
    length: 1,
  },
  internalFields: ["ownLineLengths", "ownPayload", "values"],
  proto: {
    findEntry: { ...find, args: { lineOffset: b.any, columnOffset: b.any } },
    findOrigin: { ...find, args: { lineNumber: b.any, columnNumber: b.any } },
    lineLengths: { ...js, getter: b.any },
    payload: { ...js, getter: b.any },
  },
});

export const ownSourceMap = b.fn({
  args: { path: b.string, knownId: b.f64 },
  returns: b.any,
  capability: "js",
  throws: true,
});

export const readSourceMap = b.fn({
  args: { moduleURL: b.string, url: b.string },
  returns: b.any,
  capability: "js",
  throws: true,
});
