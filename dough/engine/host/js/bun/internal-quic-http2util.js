// From Bun's src/js/internal/quic/http2util by tools/port-node.ts
"use strict";
const { $ERR_HTTP2_HEADER_SINGLE_VALUE, $ERR_HTTP2_INVALID_CONNECTION_HEADERS, $ERR_HTTP2_INVALID_PSEUDOHEADER, $ERR_INVALID_CHAR, $ERR_INVALID_HTTP_TOKEN } = require("internal/node-natives");
var ObjectKeys = Object.keys, ArrayIsArray = Array.isArray, kSensitiveHeaders = Symbol.for("nodejs.http2.sensitiveHeaders"), { checkIsHttpToken } = require("internal/bun/validators"), kValidPseudoHeaders = /* @__PURE__ */ new Set([":status", ":method", ":authority", ":scheme", ":path", ":protocol"]), kSingleValueFields = /* @__PURE__ */ new Set([
  ":status",
  ":method",
  ":authority",
  ":scheme",
  ":path",
  ":protocol",
  "access-control-allow-credentials",
  "access-control-max-age",
  "access-control-request-method",
  "age",
  "authorization",
  "content-encoding",
  "content-language",
  "content-length",
  "content-location",
  "content-md5",
  "content-range",
  "content-type",
  "date",
  "dnt",
  "etag",
  "expires",
  "from",
  "host",
  "if-match",
  "if-modified-since",
  "if-none-match",
  "if-range",
  "if-unmodified-since",
  "last-modified",
  "location",
  "max-forwards",
  "proxy-authorization",
  "range",
  "referer",
  "retry-after",
  "tk",
  "upgrade-insecure-requests",
  "user-agent",
  "x-content-type-options"
]);
function isIllegalConnectionSpecificHeader(name, value) {
  switch (name) {
    case "connection":
    case "upgrade":
    case "http2-settings":
    case "keep-alive":
    case "proxy-connection":
    case "transfer-encoding":
      return !0;
    case "te":
      return value !== "trailers";
    default:
      return !1;
  }
}
function assertValidPseudoHeader(key) {
  if (!kValidPseudoHeaders.has(key))
    throw $ERR_HTTP2_INVALID_PSEUDOHEADER(key);
}
function assertValidPseudoHeaderTrailer(key) {
  throw $ERR_HTTP2_INVALID_PSEUDOHEADER(key);
}
var emptyArray = [], kNeverIndexFlag = String.fromCharCode(1), kNoHeaderFlags = String.fromCharCode(0);
function assertNoNulInValue(key, value) {
  if (value.indexOf("\x00") !== -1)
    throw $ERR_INVALID_CHAR("header content", key);
}
function buildNgHeaderString(arrayOrMap, validatePseudoHeaderValue, strictSingleValueFields) {
  let headers = "", pseudoHeaders = "", count = 0, singles = /* @__PURE__ */ new Set, neverIndex = (arrayOrMap[kSensitiveHeaders] || emptyArray).map((v) => v.toLowerCase());
  function processHeader(key, value) {
    key = key.toLowerCase();
    let isStrictSingleValueField = strictSingleValueFields && kSingleValueFields.has(key), isArray = ArrayIsArray(value);
    if (isArray)
      switch (value.length) {
        case 0:
          return;
        case 1:
          value = String(value[0]), isArray = !1;
          break;
        default:
          if (isStrictSingleValueField)
            throw $ERR_HTTP2_HEADER_SINGLE_VALUE(`Header field "${key}" must only have a single value`);
      }
    else
      value = String(value);
    if (!isArray)
      assertNoNulInValue(key, value);
    if (isStrictSingleValueField) {
      if (singles.has(key))
        throw $ERR_HTTP2_HEADER_SINGLE_VALUE(`Header field "${key}" must only have a single value`);
      singles.add(key);
    }
    let flags = neverIndex.includes(key) ? kNeverIndexFlag : kNoHeaderFlags;
    if (key[0] === ":") {
      let err = validatePseudoHeaderValue(key);
      if (err !== void 0)
        throw err;
      if (isArray)
        assertNoNulInValue(key, `${value}`);
      pseudoHeaders += `${key}\x00${value}\x00${flags}`, count++;
      return;
    }
    if (!checkIsHttpToken(key))
      throw $ERR_INVALID_HTTP_TOKEN("Header name", key);
    if (isIllegalConnectionSpecificHeader(key, value))
      throw $ERR_HTTP2_INVALID_CONNECTION_HEADERS(`HTTP/1 Connection specific headers are forbidden: "${key}"`);
    if (isArray) {
      for (let j = 0;j < value.length; ++j) {
        let val = String(value[j]);
        assertNoNulInValue(key, val), headers += `${key}\x00${val}\x00${flags}`;
      }
      count += value.length;
      return;
    }
    headers += `${key}\x00${value}\x00${flags}`, count++;
  }
  if (ArrayIsArray(arrayOrMap))
    for (let i = 0;i < arrayOrMap.length; i += 2) {
      let key = arrayOrMap[i], value = arrayOrMap[i + 1];
      if (value === void 0 || key === "")
        continue;
      processHeader(key, value);
    }
  else {
    let keys = ObjectKeys(arrayOrMap);
    for (let i = 0;i < keys.length; ++i) {
      let key = keys[i], value = arrayOrMap[key];
      if (value === void 0 || key === "")
        continue;
      processHeader(key, value);
    }
  }
  return [pseudoHeaders + headers, count];
}
var in_default = {
  kValidPseudoHeaders,
  kSingleValueFields,
  assertValidPseudoHeader,
  assertValidPseudoHeaderTrailer,
  buildNgHeaderString
};
module.exports = in_default;

// From src/js/internal/quic/http2util.ts:
// Ported from Node.js lib/internal/http2/util.js (v26.3.0): kValidPseudoHeaders,
// kSingleValueFields, isIllegalConnectionSpecificHeader, assertValidPseudoHeader,
// buildNgHeaderString.
