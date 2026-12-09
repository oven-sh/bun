"use dough";
// What Bun has in place of the package: engine/host/js/bun/thirdparty-node-fetch.js
import { PassThrough, Readable, Stream } from "node:stream";
import "./stream-bridges.ts";
import { nativeFetch, WebHeaders, WebRequest, WebResponse } from "./node-fetch-bases.ts";

const OF_TLS = ["ca", "cert", "key", "pfx", "passphrase", "rejectUnauthorized", "servername", "checkServerIdentity", "ciphers"];
const withMembers = (init, more) => (Object.getPrototypeOf(init) === Object.prototype ? { ...init, ...more } : $$lacking());

class Body extends Readable {
  #stream;
  #reader;
  #closed = false;
  constructor(stream) {
    super({});
    this.#stream = stream;
  }
  #end(error) {
    this.#reader.releaseLock();
    this.#closed = true;
    error === undefined ? this.push(null) : this.destroy(error);
  }
  _read() {
    if (this.#closed) return;
    if (this.#reader === undefined && this.#stream.locked) return (this.#closed = true), void this.push(null);
    (this.#reader ??= this.#stream.getReader()).read().then(chunk => void (this.#closed || (chunk.done ? this.#end() : this.push(chunk.value))), error => this.#end(error));
  }
  _destroy(error, callback) {
    const from = this.#closed ? undefined : (this.#reader ?? (this.#stream.locked ? undefined : this.#stream)), done = () => callback(error);
    this.#closed = true;
    from === undefined ? done() : from.cancel(error).then(done, done);
  }
}

const OwnHeaders = class Headers extends WebHeaders {
  raw() {
    let obj = this.toJSON();
    for (let key in obj) {
      let val = obj[key];
      if (!Array.isArray(val))
        obj[key] = [val];
    }
    return obj;
  }
  sort() {
    throw TypeError("Expected this to be instanceof URLSearchParams");
  }
}
var kHeaders = Symbol("kHeaders"), kBody = Symbol("kBody"), kFetched = Symbol("kFetched"), HeadersPrototype = OwnHeaders.prototype;
function closeEmptyBody(controller) {
  controller.close();
}
function readableFromOldStyleStream(source) {
  let passthrough = new PassThrough;
  return source.on("error", (err) => {
    if (!passthrough.writableEnded)
      passthrough.destroy(err);
  }), source.pipe(passthrough), passthrough;
}
function webStreamFromOldStyleStream(source) {
  return Readable.toWeb(readableFromOldStyleStream(source));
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
  return typeof body?.pipe === "function" && !body[Symbol.asyncIterator] && body instanceof Stream ? withMembers(init, { body: toWebStream(body) }) : init;
}

const OwnResponse = class Response extends WebResponse {
  [kBody];
  [kHeaders];
  [kFetched];
  constructor(body, init) {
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
      body = this[kBody] = new Body(web);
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
    return JSON.parse(await super.text());
  }
  async buffer() {
    return Buffer.from(await super.arrayBuffer());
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
var ResponsePrototype = OwnResponse.prototype, kUrl = Symbol("kUrl");
const OwnRequest = class Request extends WebRequest {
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
const ownFetch = async function fetch(url, init) {
  if (init?.agent && init.tls === void 0 && (typeof init.agent === "function" || Object.keys(init.agent.options ?? {}).some(it => OF_TLS.includes(it))))
    $$lacking();
  init = withWebBody(init, webStreamFromOldStyleStream);
  let response;
  try {
    response = await nativeFetch(url, init);
  } catch (error) {
    throw toNodeFetchError(error);
  }
  return Object.setPrototypeOf(response, ResponsePrototype), response[kFetched] = !0, response;
};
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
export default Object.assign(ownFetch, { AbortError, Blob, FetchBaseError, FetchError, File, FormData, Headers: OwnHeaders, Request: OwnRequest, Response: OwnResponse, blobFrom, blobFromSync, fileFrom, fileFromSync, isRedirect, fetch: ownFetch, default: ownFetch });
const OwnBlob = Blob, OwnFile = File, OwnFormData = FormData;
export { AbortError, OwnBlob as Blob, FetchBaseError, FetchError, OwnFile as File, OwnFormData as FormData, OwnHeaders as Headers, OwnRequest as Request, OwnResponse as Response, blobFrom, blobFromSync, fileFrom, fileFromSync, isRedirect, ownFetch as fetch };
