// From Bun's src/js/node/_http_common by tools/port-node.ts
"use strict";
const { $ERR_HTTP_INVALID_HEADER_VALUE, $ERR_INVALID_CHAR, $ERR_INVALID_HTTP_TOKEN, $natives } = require("internal/net-natives");
var { checkIsHttpToken } = require("internal/bun/validators"), FreeList = require("internal/bun/freelist"), { drainMicrotasks } = require("internal/bun/http"), { methods, allMethods, HTTPParser } = process.binding("http_parser"), incoming = require("_http_incoming"), { kHeaderSource } = require("internal/bun/http"), { IncomingMessage, readStart, readStop } = incoming, RegExpPrototypeExec = RegExp.prototype.exec, { isQuotable } = binding, lenientHeaderCharRegex;
function checkInvalidHeaderChar(val, lenient = !1) {
  if (lenient)
    return lenientHeaderCharRegex ??= /[\x00\x0a\x0d]|[^\x00-\xff]/, RegExpPrototypeExec.call(lenientHeaderCharRegex, val) !== null;
  return !isQuotable(val);
}
var validateHeaderName = (name, label) => {
  if (typeof name !== "string" || !name || !checkIsHttpToken(name))
    throw $ERR_INVALID_HTTP_TOKEN(label || "Header name", name);
}, validateHeaderValue = (name, value) => {
  if (value === void 0)
    throw $ERR_HTTP_INVALID_HEADER_VALUE(value, name);
  if (checkInvalidHeaderChar(value))
    throw $ERR_INVALID_CHAR("header content", name);
}, insecureHTTPParser = $natives.insecureHTTPParser, kIncomingMessage = Symbol("IncomingMessage"), kSkipPendingData = Symbol("SkipPendingData"), kOnMessageBegin = HTTPParser.kOnMessageBegin | 0, kOnHeaders = HTTPParser.kOnHeaders | 0, kOnHeadersComplete = HTTPParser.kOnHeadersComplete | 0, kOnBody = HTTPParser.kOnBody | 0, kOnMessageComplete = HTTPParser.kOnMessageComplete | 0, kOnExecute = HTTPParser.kOnExecute | 0, kOnTimeout = HTTPParser.kOnTimeout | 0, MAX_HEADER_PAIRS = 2000;
function runTaskQueues(parser) {
  let socket = parser.socket;
  if (parser._consumed && socket.readableLength === 0 && !socket._readableState.ended)
    drainMicrotasks();
}
function parserOnHeaders(headers, url) {
  let capacity = this.maxHeaderPairs - this._headers.length;
  if (this.maxHeaderPairs <= 0 || capacity >= headers.length)
    this._headers.push(...headers);
  else if (capacity > 0)
    this._headers.push(...headers.slice(0, capacity));
  this._url += url, runTaskQueues(this);
}
function parserOnHeadersComplete(versionMajor, versionMinor, headers, method, url, statusCode, statusMessage, upgrade, shouldKeepAlive) {
  let parser = this, { socket } = parser;
  if (headers === void 0)
    headers = parser._headers, parser._headers = [];
  if (url === void 0)
    url = parser._url, parser._url = "";
  let ParserIncomingMessage = socket?.server?.[kIncomingMessage] || IncomingMessage, incoming = parser.incoming = new ParserIncomingMessage(socket);
  incoming[kHeaderSource] = null, incoming.httpVersionMajor = versionMajor, incoming.httpVersionMinor = versionMinor, incoming.httpVersion = `${versionMajor}.${versionMinor}`, incoming.joinDuplicateHeaders = socket?.server?.joinDuplicateHeaders || parser.joinDuplicateHeaders, incoming.url = url, incoming.upgrade = upgrade;
  let n = headers.length, maxHeaderPairs = parser.maxHeaderPairs;
  if (maxHeaderPairs > 0)
    n = Math.min(n, maxHeaderPairs);
  if (incoming._addHeaderLines(headers, n), typeof method === "number")
    incoming.method = allMethods[method];
  else
    incoming.statusCode = statusCode, incoming.statusMessage = statusMessage;
  return parser.onIncoming(incoming, shouldKeepAlive);
}
function parserOnBody(b) {
  let stream = this.incoming;
  if (stream !== null && !stream[kSkipPendingData] && !stream._dumped && !stream.destroyed) {
    if (!stream.push(b))
      readStop(this.socket);
  }
  runTaskQueues(this);
}
function parserOnMessageComplete() {
  let parser = this, stream = parser.incoming;
  if (stream !== null && !stream[kSkipPendingData]) {
    stream.complete = !0;
    let headers = parser._headers, headersLength = headers.length;
    if (headersLength)
      stream._addHeaderLines(headers, headersLength), parser._headers = [], parser._url = "";
    let state = stream._readableState;
    if (!parser._consumed && (state.resumeScheduled || state.readableListening))
      stream._consuming = !0;
    stream.push(null);
  }
  readStart(parser.socket);
}
var parsers = new FreeList("parsers", 1000, function parsersCb() {
  let parser = new HTTPParser;
  for (let kind = kOnMessageBegin; kind <= kOnTimeout; kind++) parser[kind] = null;
  return cleanParser(parser), parser[kOnHeaders] = parserOnHeaders, parser[kOnHeadersComplete] = parserOnHeadersComplete, parser[kOnBody] = parserOnBody, parser[kOnMessageComplete] = parserOnMessageComplete, parser;
});
function closeParserInstance(parser) {
  parser.close();
}
function freeParser(parser, req, socket) {
  if (parser) {
    if (parser._consumed)
      parser.unconsume();
    if (parser.remove(), cleanParser(parser), parsers.free(parser) === !1)
      setImmediate(closeParserInstance, parser);
    else
      parser.free();
  }
  if (req)
    req.parser = null;
  if (socket)
    socket.parser = null;
}
function cleanParser(parser) {
  parser._headers = [], parser._url = "", parser.socket = null, parser.incoming = null, parser.outgoing = null, parser.maxHeaderPairs = MAX_HEADER_PAIRS, parser[kOnMessageBegin] = null, parser[kOnExecute] = null, parser[kOnTimeout] = null, parser._consumed = !1, parser.onIncoming = null, parser.joinDuplicateHeaders = null;
}
function prepareError(err, parser, rawPacket) {
  err.rawPacket = rawPacket || parser.getCurrentBuffer();
  let reason = err.reason;
  if (typeof reason === "string")
    err.message = `Parse Error: ${reason}`;
}
var warnedLenient = !1;
function isLenient() {
  if (insecureHTTPParser && !warnedLenient)
    warnedLenient = !0, process.emitWarning("Using insecure HTTP parsing");
  return insecureHTTPParser;
}
var kLenientNone = HTTPParser.kLenientNone | 0, kLenientAll = HTTPParser.kLenientAll | 0, kLenientHeaderValueRelaxed = HTTPParser.kLenientHeaderValueRelaxed | 0;
function calculateLenientFlags(httpValidation, insecureHTTPParserOption) {
  if (httpValidation === "strict")
    return kLenientNone;
  else if (httpValidation === "relaxed")
    return kLenientHeaderValueRelaxed;
  else if (httpValidation === "insecure")
    return kLenientAll;
  return (insecureHTTPParserOption === void 0 ? isLenient() : insecureHTTPParserOption) ? kLenientAll : kLenientNone;
}
binding.whenAskedFor(() => void (process.binding("http_parser").HTTPParser === HTTPParser || binding.loadAnew("_http_common")));
var in_default = {
  validateHeaderName,
  validateHeaderValue,
  _checkIsHttpToken: checkIsHttpToken,
  _checkInvalidHeaderChar: checkInvalidHeaderChar,
  chunkExpression: /(?:^|\W)chunked(?:$|\W)/i,
  continueExpression: /(?:^|\W)100-continue(?:$|\W)/i,
  CRLF: `\r
`,
  freeParser,
  methods,
  parsers,
  kIncomingMessage,
  kSkipPendingData,
  HTTPParser,
  isLenient,
  calculateLenientFlags,
  prepareError,
  MAX_HEADER_PAIRS
};
module.exports = in_default;

// From src/js/node/_http_common.ts:
// This is a port of Node.js's lib/_http_common.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_common.js
