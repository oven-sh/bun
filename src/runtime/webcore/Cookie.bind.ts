import * as b from "../../codegen/bindgen-lib.ts";

export default b.module({ rustPath: "crate::webcore::cookie" });

export const CookieSameSite = b.enumeration(["strict", "lax", "none"], { toJS: true });
export const CookieOption = b.enumeration(
  ["name", "value", "domain", "path", "expires", "maxAge", "secure", "httpOnly", "partitioned", "sameSite"],
  { toJS: true },
);
export const CookieJSON = b.dictionary(
  {
    name: b.string.local,
    value: b.string.local,
    domain: b.string.local.optional,
    path: b.string.local,
    expires: b.f64.asDate.optional,
    maxAge: b.f64.optional,
    secure: b.bool,
    sameSite: CookieSameSite,
    httpOnly: b.bool,
    partitioned: b.bool,
  },
  { nullPrototype: true },
);

const heap = { capability: "heap", throws: true } as const;
const js = { capability: "js", throws: true } as const;
const accessor = { invalidThis: "throwAsFunction", setter: true } as const;
const text = { getter: b.string.usv.local, ...accessor, ...heap } as const;
const flag = { getter: b.bool.loose, ...accessor } as const;
const convertsItself = { ...accessor, ...heap, setter: { capability: "js" } } as const;
const serialize = { returns: b.string.local, rustName: "to_js_string", ...heap } as const;
const toJSON = { returns: b.object, rustName: "to_json", calledFromCpp: true, ...heap } as const;
const creates = { returns: b.self, configurable: false } as const;

export const Cookie = b.class({
  rustPath: "crate::webcore::Cookie",
  threads: "locked",
  ownLock: true,
  ownerMayMove: true,
  webIDL: true,
  jsType: "WebCore::JSAsJSONType",
  outlivesFeature: true,
  memoryCost: true,
  construct: {
    args: { first: b.any, value: b.any.ifPassed, options: b.any },
    length: 2,
    passStructure: true,
    fresh: true,
    ...js,
  },
  internalFields: { expires: b.any },
  static: {
    parse: { args: { cookieString: b.string.usv.local }, requiredArguments: 1, ...creates, ...heap },
    from: {
      args: { name: b.string.usv.wtf, value: b.any, options: b.any },
      requiredArguments: 2,
      length: 3,
      ...creates,
      ...js,
    },
  },
  proto: {
    name: { getter: b.string.local, capability: "heap", invalidThis: "throwAsFunction", ignoresAssignment: true },
    value: text,
    domain: { getter: b.any.returning("string", "null"), ...convertsItself },
    path: text,
    expires: { getter: b.any.returning("Date", "undefined"), passThis: true, ...convertsItself },
    maxAge: { getter: b.any.returning("number", "undefined"), ...convertsItself },
    secure: flag,
    httpOnly: flag,
    sameSite: text,
    partitioned: flag,
    isExpired: { returns: b.bool },
    toString: serialize,
    toJSON: { ...toJSON, returns: CookieJSON },
    serialize,
  },
});

const lookUp = { args: { name: b.string.usv.local.ifPassed }, length: 1, ...heap } as const;
const iterates = { returns: b.instance(() => CookieMapIterator), capability: "heap", passThis: true } as const;

export const CookieMap = b.class({
  rustPath: "crate::webcore::CookieMap",
  threads: "locked",
  ownLock: true,
  ownerMayMove: true,
  webIDL: true,
  jsType: "WebCore::JSAsJSONType",
  outlivesFeature: true,
  memoryCost: true,
  construct: { args: { init: b.any }, length: 1, passStructure: "onDemand", ...js },
  proto: {
    get: { ...lookUp, returns: b.string.local.nullable },
    toSetCookieHeaders: { returns: b.jsArray, ...heap },
    has: { ...lookUp, returns: b.bool },
    set: { args: { first: b.any.ifPassed, value: b.any.ifPassed, options: b.any }, length: 2, ...js },
    delete: { args: { first: b.any.ifPassed, options: b.any.ifPassed }, length: 1, ...js },
    entries: iterates,
    keys: iterates,
    values: iterates,
    forEach: { args: { callback: b.any, thisArg: b.any }, length: 1, passThis: true, ...js },
    toJSON,
    size: { getter: b.u32, configurable: false },
    "@@iterator": { sameAs: "entries" },
  },
});

export const CookieMapIterator = b.class({
  rustPath: "crate::webcore::CookieMapIterator",
  threads: "locked",
  ownerMayMove: true,
  webIDL: true,
  className: "CookieMap Iterator",
  prototypeBase: "Iterator",
  outlivesFeature: true,
  internalFields: { target: b.instance(() => CookieMap) },
  proto: { next: { returns: b.object, passThis: true, ...heap } },
});

export const decodeURIComponentSIMD = b.fn({
  args: { input: b.bytes({ from: ["string", "buffer"], string: "asIs", held: "handle" }) },
  returns: b.string.local,
  rustPath: "crate::webcore::cookie::decode_uri_component",
  ...heap,
});
