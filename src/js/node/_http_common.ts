// This is a port of Node.js's lib/_http_common.js
// https://github.com/nodejs/node/blob/v26.3.0/lib/_http_common.js
const { checkIsHttpToken } = require("internal/validators");
const FreeList = require("internal/freelist");
const { drainMicrotasks } = require("internal/http");
interface HTTPParserError extends Error {
  bytesParsed: number;
  code: string;
  reason: string;
}

interface HTTPParser {
  _headers: string[];
  _url: string;
  socket: import("node:stream").Duplex | null;
  incoming: import("node:http").IncomingMessage | null;
  outgoing: import("node:http").ClientRequest | null;
  maxHeaderPairs: number;
  _consumed: boolean;
  onIncoming: ((incoming: import("node:http").IncomingMessage, shouldKeepAlive: boolean) => number) | null;
  joinDuplicateHeaders: boolean | null;
  [callback: number]: Function | null;
  close(): void;
  free(): void;
  remove(): void;
  execute(data: ArrayBufferView): number | HTTPParserError | undefined;
  finish(): HTTPParserError | undefined;
  initialize(
    type: number,
    resource: object,
    maxHeaderSize?: number,
    lenientFlags?: number,
    connections?: object | null,
  ): void;
  pause(): void;
  resume(): void;
  consume(handle: object): void;
  unconsume(): void;
  getCurrentBuffer(): Buffer | undefined;
  duration(): number | undefined;
  headersCompleted(): boolean | undefined;
}

interface HTTPParserConstructor {
  new (): HTTPParser;
  readonly prototype: HTTPParser;
  readonly REQUEST: number;
  readonly RESPONSE: number;
  readonly kOnMessageBegin: number;
  readonly kOnHeaders: number;
  readonly kOnHeadersComplete: number;
  readonly kOnBody: number;
  readonly kOnMessageComplete: number;
  readonly kOnExecute: number;
  readonly kOnTimeout: number;
  readonly kLenientNone: number;
  readonly kLenientHeaders: number;
  readonly kLenientChunkedLength: number;
  readonly kLenientKeepAlive: number;
  readonly kLenientTransferEncoding: number;
  readonly kLenientVersion: number;
  readonly kLenientDataAfterClose: number;
  readonly kLenientOptionalLFAfterCR: number;
  readonly kLenientOptionalCRLFAfterChunk: number;
  readonly kLenientOptionalCRBeforeLF: number;
  readonly kLenientSpacesAfterChunkSize: number;
  readonly kLenientHeaderValueRelaxed: number;
  readonly kLenientAll: number;
}

interface HTTPParserBinding {
  methods: readonly string[];
  allMethods: readonly string[];
  HTTPParser: HTTPParserConstructor;
  ConnectionsList: unknown;
}

const { methods, allMethods, HTTPParser } = process.binding("http_parser") as HTTPParserBinding;
const incoming = require("node:_http_incoming");
const { kHeaderSource } = require("internal/http");

const { IncomingMessage, readStart, readStop } = incoming;

const RegExpPrototypeExec = RegExp.prototype.exec;

let strictHeaderCharRegex;
let lenientHeaderCharRegex;

/**
 * True if val contains an invalid header value character.
 * By default uses strict validation per RFC 7230:
 *  field-value    = *( field-content / obs-fold )
 *  field-content  = field-vchar [ 1*( SP / HTAB ) field-vchar ]
 *  field-vchar    = VCHAR / obs-text
 * When lenient=true, uses relaxed validation per the Fetch spec
 * (https://fetch.spec.whatwg.org/#header-value): only NUL, CR, LF and
 * characters above 0xff are rejected.
 */
function checkInvalidHeaderChar(val: string, lenient: boolean = false) {
  if (lenient) {
    // eslint-disable-next-line no-control-regex
    lenientHeaderCharRegex ??= /[\x00\x0a\x0d]|[^\x00-\xff]/;
    return RegExpPrototypeExec.$call(lenientHeaderCharRegex, val) !== null;
  }
  strictHeaderCharRegex ??= /[^\t\x20-\x7e\x80-\xff]/;
  return RegExpPrototypeExec.$call(strictHeaderCharRegex, val) !== null;
}

const validateHeaderName = (name, label?) => {
  if (typeof name !== "string" || !name || !checkIsHttpToken(name)) {
    throw $ERR_INVALID_HTTP_TOKEN(label || "Header name", name);
  }
};

const validateHeaderValue = (name, value) => {
  if (value === undefined) {
    throw $ERR_HTTP_INVALID_HEADER_VALUE(value, name);
  }
  if (checkInvalidHeaderChar(value)) {
    throw $ERR_INVALID_CHAR("header content", name);
  }
};

// Node's `getOptionValue('--insecure-http-parser')`. The flag is fixed during
// CLI parsing, so reading it once here is equivalent.
const insecureHTTPParser = $bindgen("node_http_binding.bind.ts", "insecureHTTPParser");

const kIncomingMessage = Symbol("IncomingMessage");
const kSkipPendingData = Symbol("SkipPendingData");
const kOnMessageBegin = HTTPParser.kOnMessageBegin | 0;
const kOnHeaders = HTTPParser.kOnHeaders | 0;
const kOnHeadersComplete = HTTPParser.kOnHeadersComplete | 0;
const kOnBody = HTTPParser.kOnBody | 0;
const kOnMessageComplete = HTTPParser.kOnMessageComplete | 0;
const kOnExecute = HTTPParser.kOnExecute | 0;
const kOnTimeout = HTTPParser.kOnTimeout | 0;

const MAX_HEADER_PAIRS = 2000;

// Only called in the slow case where slow means
// that the request headers were either fragmented
// across multiple TCP packets or too large to be
// processed in a single run. This method is also
// called to process trailing HTTP headers.
// Node makes kOnHeaders and kOnBody with MakeCallback(), which runs the ticks and microtasks when the read came from the handle. Its other callbacks skip them.
function runTaskQueues(parser) {
  // What the socket held did not come from the handle. A tick could hand the parser the rest of it, or the end, in the middle of this read.
  const socket = parser.socket;
  if (parser._consumed && socket.readableLength === 0 && !socket._readableState.ended) drainMicrotasks();
}

function parserOnHeaders(headers, url) {
  // Once we exceeded headers limit - stop collecting them
  const capacity = this.maxHeaderPairs - this._headers.length;
  if (this.maxHeaderPairs <= 0 || capacity >= headers.length) {
    this._headers.push(...headers);
  } else if (capacity > 0) {
    this._headers.push(...headers.slice(0, capacity));
  }
  this._url += url;
  runTaskQueues(this);
}

// `headers` and `url` are set only if .onHeaders() has not been called for
// this request.
// `url` is not set for response parsers but that's not applicable here since
// all our parsers are request parsers.
function parserOnHeadersComplete(
  versionMajor,
  versionMinor,
  headers,
  method,
  url,
  statusCode,
  statusMessage,
  upgrade,
  shouldKeepAlive,
) {
  const parser = this;
  const { socket } = parser;

  if (headers === undefined) {
    headers = parser._headers;
    parser._headers = [];
  }

  if (url === undefined) {
    url = parser._url;
    parser._url = "";
  }

  // Parser is also used by http client
  const ParserIncomingMessage = socket?.server?.[kIncomingMessage] || IncomingMessage;

  const incoming = (parser.incoming = new ParserIncomingMessage(socket));
  incoming[kHeaderSource] = null;
  incoming.httpVersionMajor = versionMajor;
  incoming.httpVersionMinor = versionMinor;
  incoming.httpVersion = `${versionMajor}.${versionMinor}`;
  incoming.joinDuplicateHeaders = socket?.server?.joinDuplicateHeaders || parser.joinDuplicateHeaders;
  incoming.url = url;
  incoming.upgrade = upgrade;

  let n = headers.length;

  // If parser.maxHeaderPairs <= 0 assume that there's no limit.
  const maxHeaderPairs = parser.maxHeaderPairs;
  if (maxHeaderPairs > 0) n = Math.min(n, maxHeaderPairs);

  incoming._addHeaderLines(headers, n);

  if (typeof method === "number") {
    // server only
    incoming.method = allMethods[method];
  } else {
    // client only
    incoming.statusCode = statusCode;
    incoming.statusMessage = statusMessage;
  }

  return parser.onIncoming(incoming, shouldKeepAlive);
}

function parserOnBody(b) {
  const stream = this.incoming;

  // If the stream has already been removed, then drop it.
  if (stream !== null && !stream[kSkipPendingData] && !stream._dumped && !stream.destroyed) {
    // Pretend this was the result of a stream._read call.
    const ret = stream.push(b);
    if (!ret) readStop(this.socket);
  }
  runTaskQueues(this);
}

function parserOnMessageComplete() {
  const parser = this;
  const stream = parser.incoming;

  // The trailers of this message, if it has any. The next message starts empty.
  const headers = parser._headers;
  const headersLength = headers.length;
  if (headersLength) parser._headers = [];
  parser._url = "";

  if (stream !== null && !stream[kSkipPendingData]) {
    stream.complete = true;
    if (headersLength) stream._addHeaderLines(headers, headersLength);

    // JS feeds this parser, so user frames can be on the stack and no queue has run. A read that the 'request' listener scheduled counts as begun.
    const state = stream._readableState;
    if (!parser._consumed && (state.resumeScheduled || state.readableListening)) stream._consuming = true;

    // For emit end event
    stream.push(null);
  }

  // Force to read the next incoming message
  readStart(parser.socket);
}

const parsers = new FreeList("parsers", 1000, function parsersCb() {
  const parser = new HTTPParser();

  cleanParser(parser);

  parser[kOnHeaders] = parserOnHeaders;
  parser[kOnHeadersComplete] = parserOnHeadersComplete;
  parser[kOnBody] = parserOnBody;
  parser[kOnMessageComplete] = parserOnMessageComplete;

  return parser;
});

function closeParserInstance(parser) {
  parser.close();
}

// Free the parser and also break any links that it
// might have to any other things.
// TODO: All parser data should be attached to a
// single object, so that it can be easily cleaned
// up by doing `parser.data = {}`, which should
// be done in FreeList.free.  `parsers.free(parser)`
// should be all that is needed.
function freeParser(parser, req, socket) {
  if (parser) {
    if (parser._consumed) parser.unconsume();
    parser.remove();
    cleanParser(parser);
    if (parsers.free(parser) === false) {
      // Make sure the parser's stack has unwound before deleting the
      // corresponding C++ object through .close().
      setImmediate(closeParserInstance, parser);
    } else {
      // Since the Parser destructor isn't going to run the destroy() callbacks
      // it needs to be triggered manually.
      parser.free();
    }
  }
  if (req) {
    req.parser = null;
  }
  if (socket) {
    socket.parser = null;
  }
}

function cleanParser(parser) {
  parser._headers = [];
  parser._url = "";
  parser.socket = null;
  parser.incoming = null;
  parser.outgoing = null;
  parser.maxHeaderPairs = MAX_HEADER_PAIRS;
  parser[kOnMessageBegin] = null;
  parser[kOnExecute] = null;
  parser[kOnTimeout] = null;
  parser._consumed = false;
  parser.onIncoming = null;
  parser.joinDuplicateHeaders = null;
}

function prepareError(err, parser, rawPacket) {
  err.rawPacket = rawPacket || parser.getCurrentBuffer();
  const reason = err.reason;
  if (typeof reason === "string") err.message = `Parse Error: ${reason}`;
}

let warnedLenient = false;

function isLenient() {
  if (insecureHTTPParser && !warnedLenient) {
    warnedLenient = true;
    process.emitWarning("Using insecure HTTP parsing");
  }
  return insecureHTTPParser;
}

const kLenientNone = HTTPParser.kLenientNone | 0;
const kLenientAll = HTTPParser.kLenientAll | 0;
const kLenientHeaderValueRelaxed = HTTPParser.kLenientHeaderValueRelaxed | 0;

function calculateLenientFlags(httpValidation, insecureHTTPParserOption) {
  if (httpValidation === "strict") {
    return kLenientNone;
  } else if (httpValidation === "relaxed") {
    return kLenientHeaderValueRelaxed;
  } else if (httpValidation === "insecure") {
    return kLenientAll;
  }
  const lenient = insecureHTTPParserOption === undefined ? isLenient() : insecureHTTPParserOption;
  return lenient ? kLenientAll : kLenientNone;
}

export default {
  validateHeaderName,
  validateHeaderValue,
  _checkIsHttpToken: checkIsHttpToken,
  _checkInvalidHeaderChar: checkInvalidHeaderChar,
  chunkExpression: /(?:^|\W)chunked(?:$|\W)/i,
  continueExpression: /(?:^|\W)100-continue(?:$|\W)/i,
  CRLF: "\r\n",
  freeParser,
  methods,
  parsers,
  kIncomingMessage,
  kSkipPendingData,
  HTTPParser,
  isLenient,
  calculateLenientFlags,
  prepareError,
  MAX_HEADER_PAIRS,
};
