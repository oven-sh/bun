// Request and Response, as src/runtime/webcore/Request.rs and Response.rs. Once the engine has seen one, it has its body and its headers.
// Spelled: \b(Request|Response)\b

// prettier-ignore
const { OURS, bytesIn, newInEngine, amended, constructInEngine, callInEngine, readInEngine, withOwnProperties, asBareInterface, listStatics, codedTypeError } = require("./interfaces");
const {
  Fields,
  nameOf,
  fieldsFrom,
  fieldsIn,
  fieldsOfEngine,
  headersOf,
  moveHeaders,
  refilled,
  initOf,
} = require("./headers");
const { DECODED, DECODED_FROM, NO_TYPE, typeOfHeader, isString } = require("./contents");
const {
  NULL,
  EMPTY,
  TEXT,
  BYTES,
  BLOB,
  STREAM,
  USED,
  FAILED,
  NO_BODY,
  Body,
  bodyFrom,
  isBodyForEngine,
} = require("./body");

const CONTENT_TYPE = { key: "content-type", spelling: "Content-Type", isKnown: true };
function withType(fields, type) {
  if (type && !fields.has("content-type")) fields.put(CONTENT_TYPE, type, false);
  return fields;
}
/** New ones for the option "headers". Undefined if there are none. */
function fieldsOfOption(given) {
  // This throws.
  if (!$isObject(given)) constructInEngine(Response, Response, [null, { headers: given }]);
  const fields = fieldsFrom(given);
  return fields.count ? fields : undefined;
}

/** What both classes have. */
class Message {
  // As fields of two classes, these would take far longer to define.
  constructor(body, fields) {
    this.body = body;
    /** Undefined while there are none, and nothing has asked for them. */
    this.fields = fields;
    this.headers = undefined;
    this.method = "GET";
    /** The engine's object. */
    this.real = undefined;
  }
  get usualType() {
    return this.body.type;
  }
  ensureFields() {
    return (this.fields ??= withType(new Fields(), this.usualType));
  }
  /** Only to be read. */
  currentFields() {
    if (!this.real || this.headers) return this.fields?.current();
    return fieldsOfEngine(readInEngine(this instanceof Reply ? "Response" : "Request", "headers", this.real));
  }
  get contentType() {
    return this.currentFields()?.get("content-type") ?? this.body.type;
  }
  read(how) {
    const { body } = this;
    const refusal = body.refusal();
    if (refusal) return refusal;
    const { type } = body;
    const mayBeNull = how === "json" && body.isDownload;
    body.lift();
    const header = (how === "blob" || how === "formData") && this.contentType;
    if (how === "formData") {
      const form = require("./forms").formOfBody(body, header);
      // A body of another type is left as it is.
      if (type && !body.type) this.fields ??= withType(new Fields(), type);
      return form;
    }
    if (type) this.ensureFields();
    return body.read(how, header ? typeOfHeader(header) : NO_TYPE, mayBeNull);
  }
  /** Makes the engine's object with the function, which takes the body and the headers. */
  move(o, name, make) {
    const { body } = this;
    let real;
    return $prelude.despiteTimeout(
      () => (real = this.moveNow(o, name, make)),
      () => real ?? (this.real && this.finishMoveLater(o, name, body.stream)),
    );
  }
  moveNow(o, name, make) {
    const headersOf = real => readInEngine(name, "headers", real);
    const { body, fields, headers } = this;
    body.showFailure();
    const { kind } = body;
    const file = !fields && body.isUsable && body.movableFile;
    if (file) {
      // A server treats a file differently once there are headers.
      const real = (this.real = make(require("./blobs").realBlobOf(file.part)));
      file.feed.makeReal = () => readInEngine(name, "body", real);
      if (body.stream) $prelude.engine("list", body.stream);
      return withOwnProperties(real, o);
    }
    // No stream of the engine has a type.
    const own = kind === STREAM && body.type ? this.ensureFields() : fields;
    const pairs = own && !own.movedWith ? initOf(own) : undefined;
    const { stream, type, isUntouched } = body;
    const real = (this.real = withBodyInEngine(name, body, content => make(content, pairs)));
    if (name === "Response" && this.url) body.noteMoveOfFetched(isUntouched);
    if (fields && pairs && type && !fields.has("content-type"))
      callInEngine("Headers", "delete", headersOf(real), ["content-type"]);
    // The engine has a copy, and the two objects may be collected much later.
    if (kind === TEXT || kind === BYTES || kind === BLOB)
      this.body = Object.assign(new Body(USED), { mime: body.mime });
    // The engine then keeps showing this stream, even after it has taken its content.
    if (stream) readInEngine(name, "body", real);
    if (fieldsIn(headers))
      ($prelude.crossesAs(headers, () => moveHeaders(headers, headersOf(real))), $prelude.engine("list", headers));
    return withOwnProperties(real, o);
  }
  /** After a throw. The engine's object may have taken the body, so it stays. The headers may change until they next cross. */
  finishMoveLater(o, name, stream) {
    const { real, fields, headers } = this;
    if (fieldsIn(headers))
      $prelude.crossesAs(headers, () => moveHeaders(headers, refilled(readInEngine(name, "headers", real), fields)));
    $prelude.crossesAs(o, () => {
      if (stream) readInEngine(name, "body", real);
      return ($prelude.engine("list", stream, headers), withOwnProperties(real, o));
    });
  }
  /** For the engine's object. If the engine has the headers already, its constructor would only copy them. */
  shareHeaders(real) {
    if (this.fields?.movedWith) amended(this.fields.movedWith, real);
    return real;
  }
}
function withBodyInEngine(name, body, make) {
  const { kind, content, stream } = body;
  // The engine's constructors take no stream that is in use.
  if (!body.isUsable) return stream ? amended(make(null), stream) : usedUp(name, make(""));
  if (kind !== FAILED || body.hasFailedStream) return make(contentForEngine(body));
  return amended(make(null), body.asStream(), true, content);
}
const usedUp = (name, real) => (callInEngine(name, "text", real, []), real);
function contentForEngine(body) {
  const { kind, content } = body;
  if (kind === STREAM || kind === FAILED) return body.asStream();
  return kind === EMPTY ? "" : kind === BLOB ? require("./blobs").realBlobOf(content) : content;
}

function addBodyMembers(C, stateOf) {
  const { name, prototype } = C;
  /** Undefined unless the body is here. */
  function ownState(o) {
    const state = stateOf(o);
    return state?.real ? undefined : state;
  }
  const read = (o, how) => ownState(o)?.read(how) ?? callInEngine(name, how, o, []);
  const members = {
    arrayBuffer() {
      return read(this, "arrayBuffer");
    },
    blob() {
      return read(this, "blob");
    },
    get body() {
      const state = ownState(this);
      return state ? state.body.shownStream() : readInEngine(name, "body", this);
    },
    get bodyUsed() {
      return ownState(this)?.body.isDisturbed ?? readInEngine(name, "bodyUsed", this);
    },
    bytes() {
      return read(this, "bytes");
    },
    clone(_) {
      const state = ownState(this);
      if (!state) return callInEngine(name, "clone", this, []);
      return (state.body.checkUsable(), new C(OURS, state.clone(state.body.clone())));
    },
    formData() {
      return read(this, "formData");
    },
    get headers() {
      const state = stateOf(this);
      if (state?.headers) return state.headers;
      return state && !state.real
        ? (state.headers = headersOf(state.ensureFields()))
        : readInEngine(name, "headers", this);
    },
    json() {
      return read(this, "json");
    },
    text() {
      return read(this, "text");
    },
    textStream() {
      const state = ownState(this);
      if (!state) return callInEngine(name, "textStream", this, []);
      state.body.checkUsable();
      if (state.body.type) state.ensureFields();
      return state.body.textStream();
    },
  };
  const all = { ...Object.getOwnPropertyDescriptors(prototype), ...Object.getOwnPropertyDescriptors(members) };
  for (const key of Object.keys(all).sort())
    if (key !== "constructor") (delete prototype[key], Object.defineProperty(prototype, key, all[key]));
  return asBareInterface(C);
}
/** The state of an object that is neither of a subclass nor changed, which Bun copies without asking it. */
function pristineState(o) {
  const state = stateOfResponse(o) ?? stateOfRequest(o);
  if (!state || state.real) return;
  const C = state instanceof Reply ? Response : state.Class;
  return Object.getPrototypeOf(o) === C.prototype && !Reflect.ownKeys(o).length ? state : undefined;
}

// Response

class Reply extends Message {
  status = 200;
  statusText = "";
  url = "";
  redirected = false;
  constructor(body, fields) {
    super(body, fields);
  }
  /** Only an answer of the engine has one. */
  get head() {
    return undefined;
  }
  withInit(body) {
    const out = new Reply(body, this.currentFields()?.copy());
    [out.status, out.statusText, out.method] = [this.status, this.statusText, this.method];
    return out;
  }
  clone(body) {
    const out = this.withInit(body);
    return (([out.url, out.redirected] = [this.url, this.redirected]), out);
  }
  /** Removes what describes the encoded bytes of a body that "fetch" has decoded. */
  dropEncoding() {
    const { body } = this;
    const decoded = DECODED & (body.kind <= EMPTY || body.kind === USED ? this.fields?.facts : body.facts);
    const header = decoded && this.fields?.get("content-encoding");
    if (!header) return;
    const codings = header
      .toLowerCase()
      .split(/[ \t]*,[ \t]*/)
      .filter(name => name && name !== "identity");
    if (codings.length !== 1 || DECODED_FROM[codings[0]] !== decoded) return;
    const { fields } = this;
    (fields.withdraw("content-encoding"), fields.withdraw("content-length"));
    const range = this.status === 206 && /^bytes 0-(\d+)\/(\d+)$/.exec(fields.get("content-range"));
    if (range && +range[1] === range[2] - 1)
      (fields.withdraw("content-range"), ([this.status, this.statusText] = [200, ""]));
  }
}
const isStatus = n => n === 101 || (n >= 200 && n <= 599);
function validStatus(given) {
  const n = Math.trunc(typeof given === "bigint" ? Number(given) : +given) || 0;
  if (isStatus(n)) return n;
  // The processor's conversion to 64 bits saturates on ARM64 only.
  const shown = process.arch === "x64" && typeof given === "number" && !(given < 2 ** 63) ? -Infinity : n;
  const text = Math.abs(shown) < 2 ** 63 ? shown.toFixed() : shown > 0 ? "9223372036854775807" : "-9223372036854775808";
  throw new RangeError(`The status provided (${text}) must be 101 or in the range of [200, 599]`);
}
/** Without a body, for an object with the options. */
function replyFrom(init, usualStatus) {
  const other = pristineState(init);
  if (other instanceof Reply) return other.withInit(NO_BODY);
  const reply = new Reply(NO_BODY, other?.copyOfFields());
  reply.status = usualStatus;
  if (other) return ((reply.method = knownMethod(other.method) ?? "GET"), reply);
  const given = $optionsIn(init);
  const { headers } = given;
  if (headers !== undefined) reply.fields = fieldsOfOption(headers);
  const { status } = given;
  if (status !== undefined) reply.status = validStatus(status);
  reply.statusText = `${given.statusText ?? ""}`;
  const { method } = given;
  if (method != null) reply.method = knownMethod(`${method}`) ?? "GET";
  return reply;
}
function newReply(content, init) {
  if (init == null) return new Reply(bodyFrom(content));
  const reply = replyFrom(init, 200);
  const body = (reply.body = bodyFrom(content));
  if (reply.fields) return (withType(reply.fields, body.type), reply);
  const mime = (stateOfResponse(init) ?? stateOfRequest(init))?.body.mime;
  if (mime?.header && !body.type)
    body.kind === STREAM ? (body.mime = mime) : (reply.fields = withType(new Fields(), mime.header));
  return reply;
}
const isRedirect = n => n === 301 || n === 302 || n === 303 || n === 307 || n === 308;
function checkRedirect(status) {
  if (isRedirect(status)) return status;
  throw new RangeError("Failed to execute 'redirect' on 'Response': Invalid status code");
}
function makeRealResponse() {
  const state = stateOfResponse(this);
  if (state.real) return state.real;
  const { status, statusText, method, url, redirected } = state;
  const { facts, sizeHint } = state.body;
  return state.move(this, "Response", (body, headers) => {
    const real = $prelude.engine("newResponse", body, statusText, headers, method);
    return amended(state.shareHeaders(real), status, url, redirected, state.fields?.facts, facts, sizeHint);
  });
}
let engineServes = false;
const noteServerOfEngine = () => void (engineServes = true);
/** A copy here would be copied again. */
const isTooLargeToMove = body => $isObject(body) && (bytesIn(body) ?? $hugeBytes(body))?.length >= 2 ** 24;
let stateOfResponse;
class Response {
  #state;
  constructor(body = undefined, init) {
    if (body === OURS) this.#state = init;
    else if (
      (isBodyForEngine(body) && !$hugeBytes(body)) ||
      (engineServes && isTooLargeToMove(body)) ||
      (init != null && !$isObject(init))
    )
      return constructInEngine(Response, new.target, [body, init]);
    else this.#state = newReply(body, init);
    $prelude.crossesAs(this, makeRealResponse);
  }
  static error() {
    const reply = new Reply(NO_BODY);
    return ((reply.status = 0), new Response(OURS, reply));
  }
  static json(value = undefined, init) {
    if (typeof value === "bigint" && typeof value.toJSON !== "function")
      throw new TypeError("Do not know how to serialize a BigInt");
    const text = arguments.length ? $prelude.stringify(value) : "";
    if (text === undefined) throw new TypeError("Value is not JSON serializable");
    const reply = $isObject(init) ? replyFrom(init, 200) : new Reply();
    if (typeof init === "number") reply.status = Math.min(Math.max(Math.trunc(init) || 0, 0), 65535);
    reply.body = bodyFrom(text);
    withType((reply.fields ??= new Fields()), "application/json;charset=utf-8");
    return new Response(OURS, reply);
  }
  static redirect(url = undefined, init) {
    const text = arguments.length ? `${url}` : "";
    const reply = $isObject(init) ? replyFrom(init, 302) : new Reply(NO_BODY);
    if (typeof init === "number") reply.status = checkRedirect(Math.trunc(init));
    else if (!$isObject(init)) reply.status = typeof init === "string" && isRedirect(init | 0) ? init | 0 : 302;
    else if (reply.status !== 200) checkRedirect(reply.status);
    reply.ensureFields().add("Location", hrefOf(text) ?? text, false);
    return new Response(OURS, reply);
  }
  get ok() {
    const state = stateOfResponse(this);
    return state ? state.status >= 200 && state.status < 300 : readInEngine("Response", "ok", this);
  }
  get redirected() {
    return stateOfResponse(this)?.redirected ?? readInEngine("Response", "redirected", this);
  }
  get status() {
    return stateOfResponse(this)?.status ?? readInEngine("Response", "status", this);
  }
  get statusText() {
    return stateOfResponse(this)?.statusText ?? readInEngine("Response", "statusText", this);
  }
  get type() {
    const state = stateOfResponse(this);
    return !state ? readInEngine("Response", "type", this) : !state.status ? "error" : state.url ? "basic" : "default";
  }
  get url() {
    return stateOfResponse(this)?.url ?? readInEngine("Response", "url", this);
  }
  static {
    stateOfResponse = o => ($isObject(o) && #state in o ? o.#state : undefined);
    listStatics(addBodyMembers(this, stateOfResponse), "error", "json", "redirect");
  }
}
/** What a client has read. */
function receivedResponse(status, statusText, fields, body, url, redirected) {
  const reply = new Reply(body, fields);
  [reply.status, reply.statusText, reply.url, reply.redirected] = [status, statusText, url, redirected];
  return new Response(OURS, reply);
}
/** What a server is to send: "status", "statusText", "fields" and "body". Undefined for what is no Response. */
function answerOf(response) {
  const state = stateOfResponse(response);
  if (state ? state.real || state.body.isForeign : $isEngineInstance(response, "Response"))
    return require("./enginebodies").answerOfEngine(response);
  if (!state) return;
  const { body } = state;
  const reply = state.fields?.movedWith ? state.withInit(body) : state;
  (reply.dropEncoding(), body.lift());
  if (body.kind === STREAM && body.type) reply.ensureFields();
  return reply;
}

// Request

const METHODS =
  " ACL BIND CHECKOUT CONNECT COPY DELETE GET HEAD LINK LOCK M-SEARCH MERGE MKACTIVITY MKADDRESSBOOK MKCALENDAR MKCOL MOVE NOTIFY OPTIONS PATCH POST PROPFIND PROPPATCH PURGE PUT QUERY REBIND REPORT SEARCH SOURCE SUBSCRIBE TRACE UNBIND UNLINK UNLOCK UNSUBSCRIBE ";
/** As src/http_types/Method.rs, which takes them in upper or in lower case. */
function knownMethod(text) {
  if (text === "GET" || text === "POST") return text;
  const upper = /^([A-Z-]+|[a-z-]+)$/.test(text) && text.toUpperCase();
  if (upper && METHODS.includes(` ${upper} `)) return upper;
}
function methodFrom(given) {
  const text = `${given}`;
  const known = knownMethod(text);
  if (known || !isString(given)) return known ?? "GET";
  if (/^(connect|trace|track)$/i.test(text)) throw new TypeError(`'${text}' HTTP method is unsupported.`);
  return /^(delete|get|head|options|post|put)$/i.test(text) ? text.toUpperCase() : nameOf(text) ? text : "GET";
}
/** Undefined if it is not valid. */
function hrefOf(text) {
  const href = $prelude.hrefFor(text);
  if (href === "") throw new RangeError("Out of memory");
  return href;
}

class Query extends Message {
  #url;
  #signal;
  redirect = "follow";
  cache = "default";
  mode = "cors";
  /** What a server has read. It has "url()" and "signal()", what Fields needs, and perhaps "afterCrossing(real, request)". */
  arrival;
  Class = Request;
  constructor(body, fields, url, signal) {
    super(body, fields);
    this.#url = url;
    this.#signal = signal;
  }
  get url() {
    return (this.#url ??= this.arrival.url());
  }
  /** Undefined unless it was given one or has been asked for it. */
  get signal() {
    return (this.#signal ??= this.arrival?.signal());
  }
  ensureSignal() {
    return this.signal ?? (this.#signal = new AbortController().signal);
  }
  get usualType() {
    return this.body.type || this.body.typeOfFeed;
  }
  copyOfFields() {
    const fields = this.currentFields();
    return fields?.count ? fields.copy() : undefined;
  }
  clone(body, url = this.url) {
    const out = new Query(body, this.copyOfFields(), url, this.signal);
    [out.method, out.redirect, out.cache, out.mode] = [this.method, this.redirect, this.cache, this.mode];
    return out;
  }
}
const CHOICES = {
  redirect: ["follow", "manual", "error"],
  cache: ["default", "no-store", "reload", "no-cache", "force-cache", "only-if-cached"],
  mode: ["cors", "no-cors", "same-origin", "navigate"],
};
function choiceOf(key, value) {
  if (value == null) return;
  return CHOICES[key].includes(value)
    ? value
    : constructInEngine(Request, Request, ["http://localhost/", { [key]: value }])[key];
}
/** Whether it is a Request or a Response whose body the engine has. */
function isMessageOfEngine(o) {
  if (!$isObject(o)) return false;
  if ($prelude.isHost(o)) return $isEngineInstance(o, "Request") || $isEngineInstance(o, "Response");
  return !!(stateOfRequest(o) ?? stateOfResponse(o))?.real;
}
/** An argument that has options. Each method gives undefined if it does not have that one. */
class Options {
  constructor(object, isInput) {
    this.object = object;
    this.isInput = isInput;
    this.state = pristineState(object);
    this.given = $optionsIn(object);
  }
  /** Null if it is for the engine. */
  body() {
    const own = this.state?.body;
    if (own && own.kind !== NULL && own.kind !== USED) return own.clone();
    const { body } = this.given;
    if (body === undefined) return;
    if ($inheritsReadableStream(body) && this.given.keepalive) throw new TypeError("keepalive");
    return isBodyForEngine(body) ? null : bodyFrom(body);
  }
  url() {
    const { url } = this.given;
    if (url !== undefined) return `${url}`;
    const { toString } = this.isInput && this.object;
    if (this.isInput && typeof toString === "function" && toString !== Object.prototype.toString)
      return `${this.object}`;
  }
  /** False for none. */
  signal() {
    const { signal } = this.given;
    if (signal === undefined || signal instanceof AbortSignal) return signal;
    if (signal === null) return false;
    throw new TypeError("Failed to construct 'Request': signal is not of type AbortSignal.");
  }
  /** False for none. */
  fields() {
    const { state } = this;
    if (state) return (state instanceof Query ? state.copyOfFields() : state.currentFields()?.copy()) ?? false;
    const { headers } = this.given;
    if (headers !== undefined) return fieldsOfOption(headers) ?? false;
  }
  method() {
    const { state } = this;
    if (state) return state instanceof Query || this.isInput ? state.method : undefined;
    const { method } = this.given;
    if (method !== undefined) return methodFrom(method);
  }
  choice(key) {
    return this.state instanceof Query ? this.state[key] : choiceOf(key, this.given[key]);
  }
}
/** Undefined if the engine has to make it. */
function newQuery(input, init) {
  const isAddress = isString(input) || input instanceof URL;
  if (!(isAddress || $isObject(input)) || isMessageOfEngine(input) || isMessageOfEngine(init)) return;
  const address = isAddress ? `${input}` : "";
  const first = $isObject(init) ? new Options(init, false) : undefined;
  const second = isAddress ? undefined : new Options(input, true);
  const only = first && second ? undefined : (first ?? second)?.state;
  if (only instanceof Query) return only.clone(only.body.clone(), address || only.url);
  let body = first?.body();
  if (body === undefined) body = second?.body();
  if (body === null) return;
  const text = address || first?.url() || second?.url();
  const signal = (first?.signal() ?? second?.signal()) || undefined;
  const fields = (first?.fields() ?? second?.fields()) || undefined;
  const url = text && hrefOf(text);
  const query = new Query(body ?? NO_BODY, fields, url, signal);
  query.method = first?.method() ?? second?.method() ?? "GET";
  query.redirect = first?.choice("redirect") ?? second?.choice("redirect") ?? "follow";
  query.cache = first?.choice("cache") ?? second?.choice("cache") ?? "default";
  query.mode = first?.choice("mode") ?? second?.choice("mode") ?? "cors";
  if (!text) throw new TypeError("Failed to construct 'Request': url is required.");
  if (!url) throw codedTypeError("ERR_INVALID_URL", `Failed to construct 'Request': Invalid URL "${text}"`);
  if (fields) withType(fields, query.body.type);
  return query;
}
function makeRealRequest() {
  const state = stateOfRequest(this);
  if (state.real) return state.real;
  const { url, method, redirect, signal, cache, mode, arrival } = state;
  const real = state.move(this, "Request", (body, headers) => {
    const make = (...args) => newInEngine("Request", ...args);
    const options = { __proto__: null, method, redirect, signal, cache, mode, body, headers };
    // A server may have got no host. An address is not checked if all else is from another request.
    return state.shareHeaders(make(url, $prelude.hrefFor(url) === url ? options : make("http://localhost/", options)));
  });
  return (arrival?.afterCrossing?.(real, this), real);
}
const constantOf = (o, key, value) => (stateOfRequest(o) ? value : readInEngine("Request", key, o));
let stateOfRequest;
class Request {
  #state;
  constructor(input = undefined, init) {
    if (!(this.#state = input === OURS ? init : newQuery(input, init)))
      return constructInEngine(Request, new.target, [input, init]);
    $prelude.crossesAs(this, makeRealRequest);
  }
  get cache() {
    return stateOfRequest(this)?.cache ?? readInEngine("Request", "cache", this);
  }
  get credentials() {
    return constantOf(this, "credentials", "include");
  }
  get destination() {
    return constantOf(this, "destination", "");
  }
  get integrity() {
    return constantOf(this, "integrity", "");
  }
  get method() {
    return stateOfRequest(this)?.method ?? readInEngine("Request", "method", this);
  }
  get mode() {
    return stateOfRequest(this)?.mode ?? readInEngine("Request", "mode", this);
  }
  get redirect() {
    return stateOfRequest(this)?.redirect ?? readInEngine("Request", "redirect", this);
  }
  get referrer() {
    return constantOf(this, "referrer", stateOfRequest(this)?.currentFields()?.get("referrer") ?? "");
  }
  get referrerPolicy() {
    return constantOf(this, "referrerPolicy", "");
  }
  get signal() {
    return stateOfRequest(this)?.ensureSignal() ?? readInEngine("Request", "signal", this);
  }
  get url() {
    return stateOfRequest(this)?.url ?? readInEngine("Request", "url", this);
  }
  static {
    stateOfRequest = o => ($isObject(o) && #state in o ? o.#state : undefined);
    addBodyMembers(this, stateOfRequest);
  }
}
/** What a server has read. The content is undefined, an Inflow, or bytes that it gives away. */
function receivedRequest(arrival, method, content, C = Request) {
  const body = !content ? NO_BODY : content instanceof Uint8Array ? new Body(BYTES, content) : Body.ofInflow(content);
  const query = new Query(body, new Fields(arrival));
  query.method = method;
  query.arrival = arrival;
  query.Class = C;
  return new C(OURS, query);
}
/** As "clone", for a subclass of a server. Undefined if the engine has the body. */
function cloneAs(request, C) {
  const state = stateOfRequest(request);
  if (!state || state.real) return;
  state.body.checkUsable();
  const query = state.clone(state.body.clone());
  return ((query.Class = C), new C(OURS, query));
}
/** With an address that is not checked. */
const requestWithAnyURL = (url, init) => new Request(url, new Request("http://localhost/", init));
function setURLOfResponse(response, url) {
  const state = stateOfResponse(response);
  if (state) state.url = url;
  if (state ? !state.real : !$isEngineInstance(response, "Response")) return;
  amended(
    response,
    readInEngine("Response", "status", response),
    url,
    readInEngine("Response", "redirected", response),
  );
}
const arrivalOf = request => stateOfRequest(request)?.arrival;
/** Undefined unless it is a static Request or Response that has its body here. */
function bodyOf(o) {
  const state = stateOfResponse(o) ?? stateOfRequest(o);
  return state?.real ? undefined : state?.body;
}

$provide("Request", Request);
$provide("Response", Response);
// prettier-ignore
module.exports = { NULL, EMPTY, TEXT, BYTES, BLOB, STREAM, USED, FAILED, Request, Response, stateOfRequest, stateOfResponse, pristineState, isMessageOfEngine,
  receivedRequest, receivedResponse, cloneAs, requestWithAnyURL, setURLOfResponse, arrivalOf, answerOf, bodyOf, knownMethod, methodFrom, choiceOf, fieldsOfOption, noteServerOfEngine };
