import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";
import { createObjectURL, revokeObjectURL } from "../../runtime/webcore/ObjectURLRegistry.bind.ts";

export default b.module({ rustPath: "crate::webcore::dom_url" });

const heap = { capability: "heap", throws: true } as const;
const js = { capability: "js", throws: true } as const;
const kept = b.string.usv.wtf;
const read = b.string.usv.local;
const inspectCustom = {
  args: { depth: b.any, options: b.any },
  returns: b.any,
  invalidThis: "accept",
  ...js,
} as const;

const iterates = { returns: b.instance(() => URLSearchParamsIterator), capability: "heap", passThis: true } as const;
const needs = (requiredArguments: number) => ({ requiredArguments, webIDL: false, checksTermination: true });
const changes = { passThis: true, ...heap } as const;
const size = { getter: b.u32, rustName: "size" } as const;

export const URLSearchParams = b.class({
  rustPath: "crate::webcore::URLSearchParams",
  webIDL: true,
  jsType: "WebCore::JSAsJSONType",
  outlivesFeature: true,
  memoryCost: true,
  estimatedSize: true,
  construct: { args: { init: b.any }, length: 0, passStructure: "onDemand", ...js },
  internalFields: { serialized: b.string.local },
  proto: {
    append: { args: { name: kept, value: kept }, ...needs(2), ...changes },
    delete: { args: { name: read, value: read.optional }, ...needs(1), ...changes },
    get: { args: { name: read }, returns: b.string.local.nullable, ...needs(1), ...heap },
    getAll: { args: { name: read }, returns: b.jsArray, ...needs(1), passThis: true, ...heap },
    has: { args: { name: read, value: read.optional }, returns: b.bool, ...needs(1), ...heap },
    set: { args: { name: kept, value: kept }, ...needs(2), ...changes },
    sort: { passThis: true },
    entries: iterates,
    keys: iterates,
    values: iterates,
    forEach: { args: { callback: b.any, thisArg: b.any }, length: 1, passThis: true, ...js },
    toString: { returns: b.string.local, rustName: "to_js_string", passThis: true, ...heap },
    toJSON: { returns: b.object, rustName: "to_json", calledFromCpp: true, ...heap },
    length: { ...size, enumerable: false, configurable: false },
    size,
    "@@iterator": { sameAs: "entries" },
    "@@inspectCustom": inspectCustom,
  },
  calledFromCpp: { hasSamePairsAs: { args: { other: b.any }, returns: b.bool } },
});

export const URLSearchParamsIterator = b.class({
  rustPath: "crate::webcore::URLSearchParamsIterator",
  webIDL: true,
  className: "URLSearchParams Iterator",
  prototypeBase: "Iterator",
  outlivesFeature: true,
  internalFields: { target: b.instance(() => URLSearchParams) },
  proto: { next: { returns: b.object, passThis: true, ...heap } },
});

export const previewURLSearchParamsIterator = b.fn({
  args: { value: b.any },
  returns: b.any.returning(table.plainData.fresh.spec, "undefined"),
  uses: { value: [table.readsContents()] },
  rustPath: "crate::webcore::URLSearchParamsIterator::preview",
  ...heap,
});

export const InvalidURLWord = b.enumeration(["code", "input", "base", "ERR_INVALID_URL"], { toJS: true });

const urlAndBase = { args: { url: read, base: read.optional }, requiredArguments: 1, ...heap } as const;
const text = { passThis: true, ...heap } as const;
const component = { getter: read, setter: true, ...text } as const;

export const URL = b.class({
  rustPath: "crate::webcore::DOMURL",
  webIDL: true,
  jsType: "WebCore::JSDOMWrapperType",
  privateMember: "#context",
  outlivesFeature: true,
  memoryCost: true,
  estimatedSize: true,
  construct: { ...urlAndBase, passStructure: true, fresh: true },
  internalFields: { href: b.string.local, searchParams: b.instance(() => URLSearchParams) },
  static: {
    parse: { ...urlAndBase, returns: b.self.nullable },
    canParse: { ...urlAndBase, returns: b.bool },
    createObjectURL: { function: createObjectURL },
    revokeObjectURL: { function: revokeObjectURL },
  },
  proto: {
    toString: { returns: b.string.local, rustName: "get_href", ...text },
    href: { ...component, privateMember: "method" },
    origin: { getter: b.string.local, ...text },
    protocol: component,
    username: component,
    password: component,
    host: component,
    hostname: component,
    port: component,
    pathname: component,
    search: { ...component, privateMember: "method" },
    searchParams: { getter: b.instance(() => URLSearchParams), privateMember: "#searchParams", ...text },
    hash: component,
    toJSON: { returns: b.string.local, rustName: "get_href", ...text },
    "@@inspectCustom": inspectCustom,
  },
  calledFromCpp: {
    href: { returns: b.any, rustName: "get_href", ...text },
    hasSameHrefAs: { args: { other: b.any }, returns: b.any, ...text },
  },
});

export const pathToFileURL = b.fn({ args: { path: b.string.loose.wtf }, returns: b.instance(() => URL), ...heap });
export const URLOrText = b.union({ url: b.instance(() => URL), text: b.string.local });
export const fileURLToPath = b.fn({
  args: { url: URLOrText },
  expected: { url: ["string"] },
  returns: b.string.local,
  ...heap,
});

/** The constructor and the getters of what `util.inspect(url, { showHidden: true })` shows. */
export const urlContext = b.fn({ export: "Bun__URLContext__call" });
const hasPart = (name: string) =>
  b.fn({ export: `Bun__URLContext__${name}`, returns: b.bool, passThis: true, capability: "heap" });
export const hasPort = hasPart("hasPort");
export const hasSearch = hasPart("hasSearch");
export const hasHash = hasPart("hasHash");
