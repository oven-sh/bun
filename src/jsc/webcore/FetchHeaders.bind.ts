import * as b from "../../codegen/bindgen-lib.ts";
import * as table from "../../codegen/builtins/lib.ts";

export default b.module({ rustPath: "crate::webcore::fetch_headers" });

const names = [
  "Accept",
  "Accept-Charset",
  "Accept-Encoding",
  "Accept-Language",
  "Accept-Ranges",
  "Access-Control-Allow-Credentials",
  "Access-Control-Allow-Headers",
  "Access-Control-Allow-Methods",
  "Access-Control-Allow-Origin",
  "Access-Control-Expose-Headers",
  "Access-Control-Max-Age",
  "Access-Control-Request-Headers",
  "Access-Control-Request-Method",
  "Age",
  "Authorization",
  "Cache-Control",
  "Connection",
  "Content-Disposition",
  "Content-Encoding",
  "Content-Language",
  "Content-Length",
  "Content-Location",
  "Content-Range",
  "Content-Security-Policy",
  "Content-Security-Policy-Report-Only",
  "Content-Type",
  "Cookie",
  "Cookie2",
  "Cross-Origin-Embedder-Policy",
  "Cross-Origin-Embedder-Policy-Report-Only",
  "Cross-Origin-Opener-Policy",
  "Cross-Origin-Opener-Policy-Report-Only",
  "Cross-Origin-Resource-Policy",
  "Date",
  "Default-Style",
  "DNT",
  "ETag",
  "Expect",
  "Expires",
  "Host",
  "Icy-Metadata",
  "Icy-MetaInt",
  "If-Match",
  "If-Modified-Since",
  "If-None-Match",
  "If-Range",
  "If-Unmodified-Since",
  "Keep-Alive",
  "Last-Event-ID",
  "Last-Modified",
  "Link",
  "Location",
  "Origin",
  "Ping-From",
  "Ping-To",
  "Pragma",
  "Proxy-Authorization",
  "Proxy-Connection",
  "Purpose",
  "Range",
  "Referer",
  "Referrer-Policy",
  "Refresh",
  "Report-To",
  "Sec-Fetch-Dest",
  "Sec-Fetch-Mode",
  "Sec-WebSocket-Accept",
  "Sec-WebSocket-Extensions",
  "Sec-WebSocket-Key",
  "Sec-WebSocket-Protocol",
  "Sec-WebSocket-Version",
  "Server-Timing",
  "Service-Worker",
  "Service-Worker-Allowed",
  "Service-Worker-Navigation-Preload",
  "Set-Cookie",
  "Set-Cookie2",
  "SourceMap",
  "Strict-Transport-Security",
  "TE",
  "Timing-Allow-Origin",
  "Trailer",
  "Transfer-Encoding",
  "Upgrade",
  "Upgrade-Insecure-Requests",
  "User-Agent",
  "Vary",
  "Via",
  "X-Content-Type-Options",
  "X-DNS-Prefetch-Control",
  "X-Frame-Options",
  "X-SourceMap",
  "X-Temp-Tablet",
  "X-XSS-Protection",
];

/** In the order in which `Headers` lists them. */
export const HTTPHeaderName = b.enumeration(
  Object.fromEntries(
    names
      .map(name => [name.replaceAll("-", ""), [name.toLowerCase(), name]] as const)
      .sort(([, [first]], [, [second]]) => (first < second ? -1 : 1)),
  ),
  { toJS: true, spellings: true },
);

const heap = { capability: "heap", throws: true } as const;
const js = { capability: "js", throws: true } as const;
const lookUp = { args: { name: b.string.loose.local }, requiredArguments: 1, ...heap } as const;
const store = {
  args: { name: b.string.loose.wtf, value: b.string.loose.wtf },
  requiredArguments: 2,
  passThis: true,
  ...heap,
} as const;
const iterates = { returns: b.instance(() => HeadersIterator), capability: "heap", passThis: true } as const;

export const Headers = b.class({
  rustPath: "crate::webcore::Headers",
  webIDL: true,
  jsType: "WebCore::JSDOMWrapperType",
  outlivesFeature: true,
  memoryCost: true,
  estimatedSize: true,
  construct: { args: { init: b.any }, length: 0, passStructure: "onDemand", ...js },
  proto: {
    append: store,
    delete: lookUp,
    get: { ...lookUp, returns: b.string.local.nullable },
    getAll: { args: { name: b.string.loose.local.ifPassed }, returns: b.jsArray, length: 1, ...heap },
    has: { ...lookUp, returns: b.bool },
    set: store,
    entries: iterates,
    keys: iterates,
    values: iterates,
    forEach: { args: { callback: b.any, thisArg: b.any }, length: 1, passThis: true, ...js },
    toJSON: { returns: b.object, rustName: "to_json", calledFromCpp: true, ...heap },
    count: { getter: b.u32, invalidThis: "undefined", configurable: false },
    getSetCookie: { returns: b.jsArray, ...heap },
    "@@iterator": { sameAs: "entries" },
  },
  calledFromCpp: {
    count: { returns: b.u32, rustName: "get_count" },
    hasSameFieldsAs: { args: { other: b.any }, returns: b.bool },
  },
});

export const HeadersIterator = b.class({
  rustPath: "crate::webcore::HeadersIterator",
  webIDL: true,
  className: "Headers Iterator",
  prototypeBase: "Iterator",
  outlivesFeature: true,
  internalFields: { target: b.instance(() => Headers) },
  proto: { next: { returns: b.object, passThis: true, ...heap } },
});

export const previewHeaders = b.fn({
  args: { value: b.any },
  returns: b.any.returning(table.plainData.fresh.spec, "undefined"),
  uses: { value: [table.readsContents()] },
  ...heap,
});

export const lowercaseHeaderNameSIMD = b.fn({
  args: { name: b.string.loose.wtf },
  returns: b.string.local,
  rustPath: "crate::webcore::fetch_headers::lowercase_header_name",
  ...heap,
});
