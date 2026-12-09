// From Bun's src/js/thirdparty/node-fetch by tools/port-node.ts
"use strict";
const { $isCallable, $isJSArray, $isObject, $natives } = require("internal/node-natives");
var bindings = $natives.createNodeFetchInternalBinding, WebResponse = bindings[0], WebRequest = bindings[1], Blob = bindings[2], WebHeaders = bindings[3], FormData = bindings[4], File = bindings[5], nativeFetch = Bun.fetch, JSONParse = JSON.parse;

class Headers extends WebHeaders {
  raw() {
    let obj = this.toJSON();
    for (let key in obj) {
      let val = obj[key];
      if (!$isJSArray(val))
        obj[key] = [val];
    }
    return obj;
  }
  sort() {
    throw TypeError("Expected this to be instanceof URLSearchParams");
  }
}
var kHeaders = Symbol("kHeaders"), kBody = Symbol("kBody"), kFetched = Symbol("kFetched"), HeadersPrototype = Headers.prototype;
function closeEmptyBody(controller) {
  controller.close();
}
function readableFromOldStyleStream(source) {
  let { PassThrough } = require("stream"), passthrough = new PassThrough;
  return source.on("error", (err) => {
    if (!passthrough.writableEnded)
      passthrough.destroy(err);
  }), source.pipe(passthrough), passthrough;
}
function webStreamFromOldStyleStream(source) {
  return require("stream").Readable.toWeb(readableFromOldStyleStream(source));
}
function lazyWebStreamFromOldStyleStream(source) {
  let reader;
  return new ReadableStream({
    async pull(controller) {
      reader ??= webStreamFromOldStyleStream(source).getReader();
      let { done, value } = await reader.read();
      if (done)
        controller.close();
      else
        controller.enqueue(value);
    },
    cancel(reason) {
      return reader?.cancel(reason);
    }
  }, { highWaterMark: 0 });
}
function withWebBody(init, toWebStream) {
  let body = init?.body;
  return typeof body?.pipe === "function" && !body[Symbol.asyncIterator] && body instanceof require("stream").Stream ? require("internal/bun/shared").withMembers(init, { body: toWebStream(body) }) : init;
}

class Response extends WebResponse {
  [kBody];
  [kHeaders];
  [kFetched];
  constructor(body, init) {
    let { Readable, Stream } = require("stream");
    if (body && typeof body === "object" && (body instanceof Stream || body instanceof Readable))
      body = Readable.toWeb(body instanceof Readable ? body : readableFromOldStyleStream(body));
    super(body, init);
  }
  get body() {
    let body = this[kBody];
    if (!body) {
      var web = super.body;
      if (!web) {
        if (!this[kFetched])
          return null;
        web = new ReadableStream({ start: closeEmptyBody });
      }
      body = this[kBody] = new (require("internal/bun/webstreams_adapters"))._ReadableFromWeb({ responseBody: !0 }, web);
    }
    return body;
  }
  get headers() {
    return this[kHeaders] ??= Object.setPrototypeOf(super.headers, HeadersPrototype);
  }
  clone() {
    let cloned = Object.setPrototypeOf(super.clone(), ResponsePrototype);
    if (this[kBody] = void 0, this[kFetched])
      cloned[kFetched] = !0;
    return cloned;
  }
  async json() {
    return JSONParse(await super.text());
  }
  async buffer() {
    return new Buffer(await super.arrayBuffer());
  }
  static error() {
    return Object.setPrototypeOf(super.error(), ResponsePrototype);
  }
  static json(data, init) {
    return Object.setPrototypeOf(super.json(data, init), ResponsePrototype);
  }
  static redirect(url, status) {
    return Object.setPrototypeOf(super.redirect(url, status), ResponsePrototype);
  }
  get type() {
    return super.type === "error" ? "error" : "default";
  }
}
var ResponsePrototype = Response.prototype, kUrl = Symbol("kUrl"), ObjectHasOwn = Object.hasOwn;
function tlsFromAgent(agent, url) {
  if ($isCallable(agent)) {
    let href = $isObject(url) ? url.href ?? url.url : url;
    if (typeof href !== "string" || !URL.canParse(href))
      return;
    agent = agent.call(void 0, new URL(href));
  }
  if (!$isObject(agent) || !ObjectHasOwn(agent, "options") || !$isObject(agent.options))
    return;
  return require("internal/bun/tls").nodeClientTlsToNative({ __proto__: null, ...agent.options });
}

class Request extends WebRequest {
  [kUrl];
  constructor(input, init) {
    if (init = withWebBody(init, lazyWebStreamFromOldStyleStream), typeof input === "string" && !URL.canParse(input)) {
      super(new URL(input, "http://localhost/"), init);
      this[kUrl] = input;
    } else
      super(input, init);
  }
  get url() {
    return this[kUrl] ?? super.url;
  }
}
async function fetch(url, init) {
  if (init && ObjectHasOwn(init, "agent") && init.agent && init.tls === void 0) {
    let tls = tlsFromAgent(init.agent, url);
    if (tls !== void 0)
      init = require("internal/bun/shared").withMembers(init, { tls });
  }
  init = withWebBody(init, webStreamFromOldStyleStream);
  let response;
  try {
    response = await nativeFetch.call(void 0, url, init);
  } catch (error) {
    throw toNodeFetchError(error);
  }
  return Object.setPrototypeOf(response, ResponsePrototype), response[kFetched] = !0, response;
}
function toNodeFetchError(error) {
  if (error instanceof DOMException)
    return error.name === "AbortError" ? new AbortError(error.message) : error;
  if (!(error instanceof TypeError) || typeof error.errno !== "number")
    return error;
  let { code, path } = error, message = `request to ${path} failed, reason: ${error.message}`;
  switch (code) {
    case "UnexpectedRedirect":
      return new FetchError(`uri requested responds with a redirect, redirect mode is set to error: ${path}`, "no-redirect");
    case "TooManyRedirects":
      return new FetchError(`maximum redirect reached at: ${path}`, "max-redirect");
    case "RedirectURLInvalid":
      return new FetchError(message, "invalid-redirect");
    case "UnsupportedRedirectProtocol":
      return error;
  }
  return new FetchError(message, "system", error);
}

class AbortError extends DOMException {
  type;
  constructor(message, type = "aborted") {
    super(message, "AbortError");
    this.type = type;
  }
}

class FetchBaseError extends Error {
  type;
  constructor(message, type) {
    super(message);
    this.type = type;
  }
  get name() {
    return this.constructor.name;
  }
  set name(value) {
    Object.defineProperty(this, "name", {
      __proto__: null,
      value,
      writable: !0,
      enumerable: !0,
      configurable: !0
    });
  }
  get [Symbol.toStringTag]() {
    return this.constructor.name;
  }
}

class FetchError extends FetchBaseError {
  constructor(message, type, systemError) {
    super(message, type);
    if (systemError)
      this.code = this.errno = systemError.code, this.erroredSysCall = systemError.syscall;
  }
}
function blobFrom(path, options) {
  return Promise.resolve(Bun.file(path, options));
}
function blobFromSync(path, options) {
  return Bun.file(path, options);
}
var fileFrom = blobFrom, fileFromSync = blobFromSync;
function isRedirect(code) {
  return code === 301 || code === 302 || code === 303 || code === 307 || code === 308;
}
var in_default = Object.assign(fetch, {
  AbortError,
  Blob,
  FetchBaseError,
  FetchError,
  File,
  FormData,
  Headers,
  Request,
  Response,
  blobFrom,
  blobFromSync,
  fileFrom,
  fileFromSync,
  isRedirect,
  fetch,
  default: fetch
});
module.exports = in_default;

// From src/js/thirdparty/node-fetch.ts:
// node-fetch extends from URLSearchParams in their implementation...
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/headers.js#L44
//
// A fetched response has a body stream even when it has no body (204, HEAD):
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/index.js#L253-L286
//
// After "end" the body is complete: https://github.com/node-fetch/node-fetch/blob/65ae25a1da2834b046c218685f2085a06f679492/src/body.js#L259-L268
//
// node-fetch parses the text, so an empty body rejects:
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/body.js#L147-L150
// The inherited json() resolves null for an empty fetched body (#24955).
//
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/response.js#L121-L125
//
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/index.js#L70-L217
//
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/errors/base.js
//
// https://github.com/node-fetch/node-fetch/blob/8b3320d2a7c07bce4afc6b2bf6c3bbddda85b01f/src/errors/fetch-error.js
