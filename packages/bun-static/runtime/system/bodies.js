// Blob, Request and Response. Whatever has a part of the engine, such as a FormData, is made there.

const {
  IN_ENGINE,
  constructInEngine,
  asInterface,
  codedTypeError,
  isDictionary,
  viewOf,
  withOwnProperties,
  joinBytes,
  joinText,
} = require("./interfaces");
const { Headers, fieldsFrom, fieldsIn, pairsOf } = require("./headers");

const TEXT = "text/plain;charset=utf-8";
function streamOfContent(content) {
  const { Source, streamOf } = require("./readable");
  const source = new Source(undefined, async () => {}, 0);
  if (content.length) source.enqueue(joinBytes([content]));
  if (decodedBlobs) source.decoded = decodedBlobs.get(content.buffer);
  return (source.close(), streamOf(source));
}
/** Unlike a body, it heeds the mark of UTF-16. */
const textOfBlob = bytes =>
  bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xfe
    ? Buffer.from(bytes).toString("utf16le", 2)
    : joinText([bytes]);
function jsonOf(text) {
  if (!text) throw new SyntaxError("Unexpected end of JSON input");
  return JSON.parse(text);
}
const isOfEngine = x => $prelude.isHost(x) || ($isObject(x) && $prelude.canCross(x));

// Blob

/** Undefined unless all parts are in memory. */
function bytesOfParts(parts = []) {
  if (!Array.isArray(parts)) return;
  const chunks = [];
  for (let n = 0; n < parts.length; n++) {
    const x = parts[n];
    if ((chunks[n] = typeof x === "string" ? x : (bytesInBlob(x) ?? viewOf(x))) === undefined) return;
  }
  return joinBytes(chunks);
}
const printable = (given = "") => (/[^ -~]/.test(given) ? "" : given);
const typeOf = given => printable(given).toLowerCase();
function makeRealBlob() {
  const [bytes, type] = [bytesInBlob(this), printable(this.type)];
  if (type === type.toLowerCase()) return constructInEngine(Blob, Blob, [[bytes], { type }]);
  // Only a type from a header keeps its case, as the boundary of a form has to.
  return $inEngine("Bun.peek")(
    constructInEngine(Response, Response, [bytes, { headers: { "content-type": type } }]).blob(),
  );
}
let bytesInBlob, blobOf;
class Blob {
  #bytes;
  #type;
  constructor(parts = undefined, options) {
    const { type = "", endings } = $optionsIn(options ?? {});
    if (
      !isDictionary(options) ||
      typeof type !== "string" ||
      endings !== undefined ||
      !(this.#bytes = bytesOfParts(parts))
    )
      return constructInEngine(Blob, new.target, [parts, options]);
    this.#type = typeOf(type);
    $prelude.crossesAs(this, makeRealBlob);
  }
  async arrayBuffer() {
    return this.#bytes.slice().buffer;
  }
  async bytes() {
    return this.#bytes.slice();
  }
  async json() {
    return jsonOf(textOfBlob(this.#bytes));
  }
  get lastModified() {
    return IN_ENGINE;
  }
  get size() {
    return this.#bytes.length;
  }
  slice(from = 0, to = this.#bytes.length, type) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || (type !== undefined && typeof type !== "string"))
      return IN_ENGINE;
    return blobOf(this.#bytes.subarray(from, to), typeOf(type));
  }
  stream(size = undefined) {
    return size === undefined ? streamOfContent(this.#bytes) : IN_ENGINE;
  }
  async text() {
    return textOfBlob(this.#bytes);
  }
  get type() {
    return this.#type;
  }
  static {
    bytesInBlob = $hasBlobBrand = o => ($isObject(o) && #bytes in o ? o.#bytes : undefined);
    blobOf = (bytes, type, blob = new Blob()) => (([blob.#bytes, blob.#type] = [bytes, type]), blob);
    asInterface(this, bytesInBlob, "delete", "exists", "formData", "image", "stat", "unlink", "write", "writer");
  }
}

// Bodies

let decodedBlobs;
const noteDecoded = (bytes, { source }) => (
  source?.decoded && (decodedBlobs ??= new WeakMap()).set(bytes.buffer, source.decoded),
  bytes
);
const codingIn = value => value.toLowerCase().replace(/\bidentity\b|\bx-|[\s,]/g, "");
const alreadyUsed = message => codedTypeError("ERR_BODY_ALREADY_USED", message);
class Body {
  isTaken = false;
  /** The engine's version of the message has the same stream. */
  isShared = false;
  /** The content is a string or bytes. Once there is a stream, that has it. */
  constructor(content, type, stream) {
    [this.content, this.type, this.stream] = [content, type, stream];
  }
  get source() {
    return this.stream && $readableStateOf(this.stream);
  }
  get isUsed() {
    return this.isTaken || !!this.source?.isDisturbed;
  }
  get isUsable() {
    return !this.isUsed && !this.source?.lock;
  }
  /** Bun does not pass on the encoding of what fetch has decoded. */
  describedBy(pairs) {
    const coding = this.source?.decoded ?? decodedBlobs?.get(this.content?.buffer);
    const isDecoded =
      coding && pairs.some(([name, value]) => /^content-encoding$/i.test(name) && codingIn(value) === coding);
    return isDecoded ? pairs.filter(([name]) => !/^content-(encoding|length)$/i.test(name)) : pairs;
  }
  asStream() {
    if (!this.stream && this.content !== undefined) {
      this.stream = streamOfContent(this.content);
      if (this.isTaken) require("./readable").chunksOf(this.source, true);
    }
    return this.stream ?? null;
  }
  /** Returns the content. */
  take() {
    const { content } = this;
    if (content === undefined) return "";
    [this.content, this.isTaken] = ["", true];
    if (this.stream) require("./readable").chunksOf(this.source, true);
    return content;
  }
  async consume(convert) {
    if (this.isUsed) throw alreadyUsed("Body already used");
    if (this.isShared && this.isUsable) this.isShared = false;
    return convert(this.stream ? await require("./readable").chunksOf(this.source, true) : [this.take()]);
  }
  clone() {
    if (!this.isUsable) throw alreadyUsed("Body is disturbed or locked");
    const copy = new Body(this.content, this.type);
    const file = this.source?.file;
    if (this.stream) [this.stream, copy.stream] = require("./readable").tee(this.source);
    if (file) this.source.file = copy.source.file = file;
    return copy;
  }
}
const headerOfType = type =>
  /^(text\/(plain|html|css|javascript)|application\/(json|javascript))$/.test(type)
    ? type.replace("application/java", "text/java") + ";charset=utf-8"
    : type;
/** Undefined if the engine has to take it. */
function bodyFrom(x) {
  if (x == null) return new Body();
  if (!$isObject(x)) return new Body(`${x}`.toWellFormed());
  if (viewOf(x)) return new Body(joinBytes([x]));
  if (bytesInBlob(x)) return new Body(bytesInBlob(x), headerOfType(printable(x.type)));
  if (x instanceof URLSearchParams) return new Body(`${x}`, "application/x-www-form-urlencoded;charset=UTF-8");
  const isIterable = !isOfEngine(x) && typeof x[Symbol.asyncIterator] === "function" && x._readableState;
  const body = new Body(undefined, undefined, isIterable ? streamOfNodeStream(x) : $readableStateOf?.(x) && x);
  if (!body.isUsable) throw new TypeError("Body object should not be disturbed or locked");
  if (body.stream) return body;
}
const streamOfNodeStream = stream =>
  require("./readable").ReadableStream.from(
    (async function* () {
      for await (const chunk of stream) yield joinBytes([chunk]);
    })(),
  );
function headersFor(fields, { type }) {
  if (type && !fields.map.has("content-type")) fields.add("content-type", type);
  return new Headers(fields);
}
/** The engine gets the headers, and a copy of the content. A stream stays here. */
function makeReal(o, state, make) {
  const { headers, body } = state;
  const fields = fieldsIn(headers);
  // A reader of the engine only locks the stream here once it reads.
  const isUsable = body.isUsable && !body.stream?.locked;
  const pairs = fields && (state.status && isUsable ? body.describedBy(pairsOf(fields)) : pairsOf(fields));
  const real = make(isUsable ? (body.stream ?? body.content) : "", pairs ?? headers);
  if (!isUsable) real.text();
  // Reading the headers of the engine's object is not free of effects, so that waits for their next use.
  if (fields && state.hasLentHeaders)
    ($prelude.crossesAs(headers, () => real.headers), $prelude.engine("list", headers));
  [state.hasMoved, body.isShared] = [!body.stream, isUsable && !!body.stream];
  state.hasMovedHeaders = !state.hasLentHeaders;
  return withOwnProperties(real, o);
}
/** A clone leaves the original with another stream. Only the engine can give its version one. */
const hasMoved = (o, state) =>
  (state.hasMoved ||= state.body.isShared && $prelude.crossed(o).body !== state.body.stream);
function cloneOfShared(o, body) {
  const { sourceOf, streamOf } = require("./readable");
  const source = sourceOf($prelude.crossed(o).clone().body);
  return ((source.decoded = body.source.decoded), new Body(undefined, body.type, streamOf(source)));
}
function withBody(C, stateOf) {
  const using = (o, f) => (hasMoved(o, stateOf(o)) ? IN_ENGINE : f(stateOf(o).body));
  const consume = (o, convert) => using(o, body => body.consume(convert));
  const members = {
    arrayBuffer() {
      return consume(this, chunks => joinBytes(chunks).buffer);
    },
    blob() {
      return consume(this, chunks =>
        blobOf(
          noteDecoded(joinBytes(chunks), stateOf(this).body),
          headerOfType(this.headers.get("content-type")) ??
            (stateOf(this).body.isTaken && chunks[0].length ? TEXT : ""),
        ),
      );
    },
    get body() {
      return using(this, body => body.asStream());
    },
    get bodyUsed() {
      return using(this, body => body.isUsed);
    },
    bytes() {
      return consume(this, joinBytes);
    },
    clone() {
      const state = stateOf(this);
      const fields = !state.hasMoved && !state.hasMovedHeaders ? fieldsIn(state.headers) : undefined;
      const { body } = state;
      if (state.hasMoved && !body.isShared) return IN_ENGINE;
      const copy = new State(
        state,
        body.isShared && (hasMoved(this, state) || body.isUsable) ? cloneOfShared(this, body) : body.clone(),
        new Headers(fields?.copy() ?? [...this.headers].map(pair => [...pair])),
      );
      return new C(copy);
    },
    get headers() {
      const state = stateOf(this);
      return state.hasMovedHeaders ? IN_ENGINE : ((state.hasLentHeaders = true), state.headers);
    },
    json() {
      return consume(this, chunks => jsonOf(joinText(chunks)));
    },
    text() {
      return consume(this, joinText);
    },
  };
  Object.defineProperties(C.prototype, Object.getOwnPropertyDescriptors(members));
  return asInterface(C, stateOf, "formData", "textStream");
}
class State {
  constructor(facts, body, headers) {
    Object.assign(this, facts, { body, headers, hasMoved: false, hasLentHeaders: false, hasMovedHeaders: false });
  }
}

// Response

const isStatus = n => Number.isInteger(n) && (n === 101 || (n >= 200 && n <= 599));
function responseState(body, init) {
  if (!body || !isDictionary(init)) return;
  const { headers, status = 200, statusText = "" } = $optionsIn(init ?? {});
  const fields =
    isStatus(status) && typeof statusText === "string" && !/[^\t -~\x80-\xff]/.test(statusText) && fieldsFrom(headers);
  if (fields) return new State({ status, statusText, url: "", redirected: false }, body, headersFor(fields, body));
}
function makeRealResponse() {
  const { status, statusText } = stateOfResponse(this);
  return makeReal(this, stateOfResponse(this), (body, headers) =>
    constructInEngine(Response, Response, [body, { status: isStatus(status) ? status : 500, statusText, headers }]),
  );
}
/** The file that a response of the engine was made of, for serve.js. */
let files;
function noteFile(response, body) {
  if (body instanceof Blob && !bytesInBlob(body)) (files ??= new WeakMap()).set(response, body);
  return response;
}
const fileIn = response => files?.get(response);
let stateOfResponse;
class Response {
  #state;
  constructor(body = undefined, init) {
    if (!(this.#state = body instanceof State ? body : responseState(bodyFrom(body), init)))
      return noteFile(constructInEngine(Response, new.target, [body, init]), body);
    $prelude.crossesAs(this, makeRealResponse);
  }
  static error() {
    return $inEngine("Response.error")();
  }
  static json(...args) {
    const text = typeof args[0] === "bigint" ? undefined : JSON.stringify(args[0]);
    const state = text && responseState(new Body(text, "application/json;charset=utf-8"), args[1]);
    return state ? new Response(state) : $inEngine("Response.json")(...args);
  }
  static redirect(...args) {
    return $inEngine("Response.redirect")(...args);
  }
  get ok() {
    return this.#state.status >= 200 && this.#state.status < 300;
  }
  get redirected() {
    return this.#state.redirected;
  }
  get status() {
    return this.#state.status;
  }
  get statusText() {
    return this.#state.statusText;
  }
  get type() {
    return this.#state.url ? "basic" : "default";
  }
  get url() {
    return this.#state.url;
  }
  static {
    withBody(this, (stateOfResponse = o => ($isObject(o) && #state in o ? o.#state : undefined)));
  }
}
const responseOf = (facts, fields, stream) =>
  new Response(new State(facts, new Body(undefined, undefined, stream), new Headers(fields)));

// Request

const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS|get|head|post|put|patch|delete|options)$/;
const isOneOf = (x, choices) => typeof x === "string" && choices.split(" ").includes(x);
/** What the constructor and fetch both read. The body may still be that of the input. Undefined if the engine has to do that. */
function requestParts(input, given) {
  const [first, second] = [stateOfRequest?.(input), stateOfRequest?.(given)];
  if (first ? second || $prelude.crossed(input) : typeof input !== "string" && !(input instanceof URL)) return;
  const [base, init] = second && !$prelude.crossed(given) ? [second] : [first, given];
  if (!isDictionary(init) || (isOfEngine(init) && "bodyUsed" in init)) return;
  const url = URL.parse(first?.url ?? `${input}`);
  const {
    method: verb,
    redirect = base?.redirect ?? "follow",
    signal = base?.signal,
    body: content,
    headers = base?.headers,
  } = $optionsIn(init ?? {});
  const method = verb || base?.method || "GET";
  if (!url || typeof method !== "string" || !METHOD.test(method) || !isOneOf(redirect, "follow manual error")) return;
  if (signal != null && !(signal instanceof AbortSignal)) return;
  const body = content === undefined && base ? base.body : bodyFrom(content);
  // An iterator could not be read again.
  const fields = body?.isUsable && typeof headers?.next !== "function" && fieldsFrom(headers);
  if (fields) return { base, url, method: method.toUpperCase(), redirect, signal, body, fields };
}
function makeRealRequest() {
  const { url: given, method, redirect, signal, cache, mode } = stateOfRequest(this);
  // A server may have got no host.
  const url = URL.canParse(given) ? given : "http://localhost/";
  return makeReal(this, stateOfRequest(this), (body, headers) =>
    constructInEngine(requestClass(), requestClass(), [url, { method, redirect, signal, cache, mode, body, headers }]),
  );
}
let stateOfRequest, madeRequestClass;
const requestClass = () =>
  (madeRequestClass ??= class Request {
    #state;
    constructor(input = undefined, init) {
      if (input instanceof State) return ((this.#state = input), $prelude.crossesAs(this, makeRealRequest));
      const { base, url, method, redirect, signal, body, fields } = requestParts(input, init) ?? {};
      const { cache = base?.cache ?? "default", mode = base?.mode ?? "cors" } = $optionsIn(init ?? {});
      const isUsual =
        isOneOf(cache, "default no-store reload no-cache force-cache only-if-cached") &&
        isOneOf(mode, "cors no-cors same-origin navigate");
      if (!url || !isUsual || (body.stream && init?.keepalive))
        return constructInEngine(Request, new.target, [...arguments]);
      const own = body === base?.body ? body.clone() : body;
      this.#state = new State({ url: url.href, method, redirect, signal, cache, mode }, own, headersFor(fields, own));
      $prelude.crossesAs(this, makeRealRequest);
    }
    get signal() {
      return (this.#state.signal ??= new AbortController().signal);
    }
    static {
      for (const key of "cache credentials destination integrity method mode redirect referrer referrerPolicy url".split(
        " ",
      ))
        Object.defineProperty(this.prototype, key, {
          get() {
            if (key === "referrer") return this.headers.get("referrer") ?? "";
            return this.#state[key] ?? (key === "credentials" ? "include" : "");
          },
          configurable: true,
        });
      withBody(this, (stateOfRequest = o => ($isObject(o) && #state in o ? o.#state : undefined)));
    }
  });

$provide("Blob", Blob);
$provide("node:buffer.Blob", Blob);
$provideLazily("Request", requestClass);
$provide("Response", Response);
/** What a server has read. Names and values alternate. */
function receivedRequest(facts, lines, stream) {
  const headers = new Headers();
  for (let n = 0; n < lines.length; n += 2) headers.append(lines[n], lines[n + 1]);
  const usual = { redirect: "follow", cache: "default", mode: "cors" };
  return new (requestClass())(new State({ ...usual, ...facts }, new Body(undefined, undefined, stream), headers));
}
/** Bun copies the file itself if a body is its unread stream. Streaming would empty a file that is written to itself. */
function writeWith(data, write) {
  const body = (stateOfResponse(data) ?? stateOfRequest?.(data))?.body;
  const file = body?.source?.file && body.isUsable && !body.isShared && !body.stream.locked && body.source.file();
  // Invalid arguments throw here, and leave the body unused.
  const result = write(file || data);
  if (file)
    body.stream
      .getReader()
      .cancel()
      .catch(() => {});
  return result;
}
module.exports = {
  writeWith,
  Blob,
  Response,
  textOfBlob,
  bytesInBlob,
  responseOf,
  requestParts,
  receivedRequest,
  stateOfResponse,
  fileIn,
};
