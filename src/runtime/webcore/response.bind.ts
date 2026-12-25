import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

const js = { capability: "js", throws: true } as const;
const getter = { getter: b.any.returning("string"), capability: "js" } as const;
/** Of what does not change. */
const fixed = { ...getter, threads: "any" } as const;
const cached = { ...getter, cache: true, ...js } as const;
const headers = { ...cached, getter: b.any.returning("Headers") } as const;
/** Reads the whole body. */
const read = { returns: b.any.returning("Promise"), ...js, threads: "forwarded" } as const;

/** Members of the trait `BodyMixin`. */
const body = {
  rustTraits: ["crate::webcore::body::BodyMixin"],
  arrayBuffer: read,
  blob: read,
  body: { ...cached, getter: b.any.returning("ReadableStream", "null"), threads: "owner" },
  bodyUsed: { getter: b.bool, capability: "js" },
  bytes: read,
  formData: read,
  json: { ...read, typedResultForm: { form: "ParsedBody", source: "this" } },
  text: read,
  textStream: { returns: b.any.returning("ReadableStream"), ...js, threads: "owner" },
} as const;
const clone = (name: "Request" | "Response") =>
  ({ returns: b.any.returning(name), ...js, passThis: true, rustName: "do_clone", length: 1 }) as const;

export const Request = b.class({
  rustPath: "crate::webcore::Request",
  threads: "claimed",
  ownerTakesTasks: true,
  refCounted: true,
  thisValue: "js_ref",
  final: false,
  overridesToJS: true,
  rustTraits: body.rustTraits,
  memoryCost: true,
  estimatedSize: true,
  types: [table.viewType("Request"), table.exactType("$Bindgen.Request")],
  lockedMembers: ["prototype"],
  construct: { args: { input: b.any, init: b.any }, ...js, passStructure: true, length: 0 },
  internalFields: ["stream"],
  proto: {
    arrayBuffer: body.arrayBuffer,
    blob: body.blob,
    body: body.body,
    bodyUsed: body.bodyUsed,
    bytes: body.bytes,
    cache: fixed,
    clone: clone("Request"),
    credentials: fixed,
    destination: fixed,
    formData: body.formData,
    headers: { ...headers, threads: "any" },
    integrity: fixed,
    json: body.json,
    method: fixed,
    mode: fixed,
    redirect: fixed,
    referrer: { ...getter, passThis: true, threads: "any" },
    referrerPolicy: fixed,
    signal: { getter: b.any.returning("AbortSignal"), capability: "js", cache: true, threads: "any" },
    text: body.text,
    textStream: body.textStream,
    url: { ...cached, threads: "any" },
  },
});

const factory = { args: { args: b.any.variadic }, returns: b.any.returning("Response"), ...js } as const;

export const Response = b.class({
  rustPath: "crate::webcore::Response",
  threads: "claimed",
  ownerTakesTasks: true,
  refCounted: true,
  thisValue: "js_ref",
  overridesToJS: true,
  rustTraits: body.rustTraits,
  estimatedSize: true,
  types: [table.viewType("Response"), table.exactType("$Bindgen.Response")],
  lockedMembers: ["prototype"],
  construct: { args: { body: b.any, init: b.any }, ...js, passStructure: true, length: 0 },
  internalFields: ["stream", "transform"],
  proto: {
    arrayBuffer: body.arrayBuffer,
    blob: body.blob,
    body: body.body,
    bodyUsed: body.bodyUsed,
    bytes: body.bytes,
    clone: clone("Response"),
    formData: body.formData,
    headers,
    json: body.json,
    ok: { getter: b.bool, threads: "any" },
    redirected: { getter: b.bool, threads: "any" },
    status: { getter: b.u16, threads: "any" },
    statusText: cached,
    text: body.text,
    textStream: body.textStream,
    type: fixed,
    url: cached,
  },
  static: {
    error: { returns: b.any.returning("Response"), capability: "js" },
    /** `Response.json()` is an empty body and `Response.json(undefined)` throws. */
    json: { ...factory, rustName: "construct_json" },
    /** `Response.redirect()` is to "" and `Response.redirect(undefined)` to "undefined". */
    redirect: factory,
  },
});
