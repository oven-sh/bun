// What patches/undici and scripts/update-undici.ts call from undici's code: what undici 5 to 7 had.
const upstream = require("internal/undici/upstream");
const AsyncContextFrame = require("internal/async_context_frame");
const errors = upstream.core_errors();
const { kDispatch, kUrl } = upstream.core_symbols();

const envProxyFor = $bindgen("node_http_binding.bind.ts", "envProxyFor");
const isNoProxy = $bindgen("node_http_binding.bind.ts", "isNoProxy");
const kController = Symbol("controller");
const kInnerAgent = Symbol("inner agent");
/** On the clients of an Agent that a MockAgent has had. */
const kMocked = Symbol("mocked");
const kProxy = Symbol("proxy");

// What decides who sends a request calls nothing that script can replace.

/** What script has put on Object.prototype is no option. */
const own = (options: any) => ({ __proto__: null, ...options });

/** With what `options` inherits from below Object.prototype, of any realm. */
function flatten(options: any) {
  const flat = own(null);
  function take(names: PropertyKey[]) {
    for (let i = 0; i < names.length; i++) {
      if (!(names[i] in flat) && names[i] !== "constructor") flat[names[i]] = options[names[i]];
    }
  }
  for (let from = options; $isObject(from) && from !== $Object.prototype; from = $getPrototypeOf(from)) {
    if ($isCallable(own($Object.$getOwnPropertyDescriptor(from, "__proto__")).get)) break;
    take($Object.$getOwnPropertyNames(from));
    take($Object.$getOwnPropertySymbols(from));
  }
  return flat;
}

/** For node:net and node:tls, which copy their options into ordinary objects. They look for these three on the object itself. */
function shadowInherited(options: any) {
  for (const name in {}) {
    if (name === "checkServerIdentity" || name === "minDHSize" || name === "rejectUnauthorized") continue;
    if (!$Object.$getOwnPropertyDescriptor(options, name)) options[name] = undefined;
  }
  return options;
}

const controllerOf = (handler: any) => (handler[kController] ??= new (upstream.core_request().Controller)(() => {}));
const parseHeaders = (headers: any) =>
  $isArray(headers) ? upstream.core_util().parseHeaders(headers) : (headers ?? {});

const legacy = {
  onConnect(this: any, abort: unknown, context: unknown) {
    return this.onRequestStart?.((this[kController] = new (upstream.core_request().Controller)(abort)), context);
  },
  onUpgrade(this: any, status: number, headers: unknown, socket: unknown) {
    controllerOf(this).rawHeaders = headers;
    return this.onRequestUpgrade?.(this[kController], status, parseHeaders(headers), socket);
  },
  onHeaders(this: any, status: number, headers: unknown, resume: unknown, statusText: string) {
    const controller = controllerOf(this);
    controller.rawHeaders = headers;
    controller[upstream.core_request().kResume] = resume;
    this.onResponseStart?.(controller, status, parseHeaders(headers), statusText);
    return !controller.paused;
  },
  onData(this: any, chunk: unknown) {
    this.onResponseData?.(controllerOf(this), chunk);
    return !this[kController].paused;
  },
  onComplete(this: any, trailers: unknown) {
    controllerOf(this).rawTrailers = trailers;
    return this.onResponseEnd?.(this[kController], parseHeaders(trailers));
  },
  onError(this: any, error: unknown) {
    return this.onResponseError?.(this[kController], error);
  },
};

function addLegacyCallbacks({ prototype }: any) {
  for (const name in legacy) {
    Object.defineProperty(prototype, name, own({ value: legacy[name], writable: true, configurable: true }));
  }
}

/** undici 7 lets a handler leave callbacks out. */
class Forwarder {
  constructor(public handler: any) {}
  onResponseError(controller: unknown, error: unknown) {
    if (!this.handler.onResponseError) throw error;
    return this.handler.onResponseError(controller, error);
  }
  static {
    const response = ["Start", "Started", "Data", "End"].map(name => "onResponse" + name);
    for (const name of ["onRequestStart", "onRequestUpgrade", "onRequestSent", "onBodySent", ...response]) {
      (this.prototype as any)[name] = function (this: Forwarder, ...args: unknown[]) {
        return this.handler[name]?.(...args);
      };
    }
    addLegacyCallbacks(this);
  }
}

/** A handler with the callbacks of all versions. */
function wrapHandler(handler: any) {
  if (handler?.onRequestStart) return handler.onConnect ? handler : new Forwarder(handler);
  if (!$isCallable(handler?.onConnect ?? handler?.onError)) return handler;
  return upstream.dispatcher_dispatcher1_wrapper().wrapHandler(handler);
}

const wrapDispatch = (dispatch: any) => (opts: unknown, handler: unknown) => dispatch(opts, wrapHandler(handler));

function redirect(dispatch: any, maxRedirections: number, opts: any, handler: unknown) {
  const last = (opts: any, handler: unknown) => dispatch({ ...opts, maxRedirections: 0 }, handler);
  const redirectHandler = new (upstream.handler_redirect_handler())(last, maxRedirections, opts, handler);
  redirectHandler.mayComeBack = true;
  return last(redirectHandler.opts, redirectHandler);
}

function decodeLocation(location: unknown) {
  const bytes = Buffer.from(`${location}`, "latin1");
  return bytes.latin1Slice() === location && require("node:buffer").isUtf8(bytes) ? bytes.toString() : location;
}

const levels = ["Agent", "BalancedPool", "Pool", "Client"];

/** For each of undici's dispatchers, which has its options in the argument `at`. */
function adopt(Base: new (...args: any[]) => any, at: number) {
  let level = levels.length - 1;
  while (level >= 0 && levels[level] !== Base.name) level--;

  class Adopted extends Base {
    constructor(...args: any[]) {
      const isProxyUrl = typeof args[at] === "string" || (Base.name === "ProxyAgent" && args[at] instanceof URL);
      const options = (args[at] = flatten(isProxyUrl ? { uri: args[at] } : args[at]));
      const interceptors: any[] = [];
      for (let i = level < 0 ? levels.length : level; i < levels.length; i++) {
        const some = own(options.interceptors)[levels[i]];
        for (let j = 0; $isArray(some) && j < some.length; j++) $arrayPush(interceptors, some[j]);
      }
      if (level >= 0) options.interceptors = undefined;
      if (!at) tidy(options, Base.name);
      options.requestTls &&= own(options.requestTls);
      options.proxyTls &&= own(options.proxyTls);
      super(args[0], args[1]);

      // No private fields: `this` can be a Proxy or an heir of the dispatcher.
      const agent: any = this;
      const frame = AsyncContextFrame.currentGraphFrame();
      let next = (opts: any, handler: unknown) => {
        // As in node:http, a connection belongs to the Bun.ModuleGraph that made its dispatcher.
        if (AsyncContextFrame.graphOf(frame) === AsyncContextFrame.currentGraph())
          return super[kDispatch](opts, handler);
        return AsyncContextFrame.run(frame, super[kDispatch], this, opts, handler);
      };
      for (let i = interceptors.length; i--;) next = interceptors[i](wrapDispatch(next));
      agent[kDispatch] = (opts: any, handler: unknown) => {
        const max = opts.maxRedirections ?? options.maxRedirections;
        return max ? redirect(next, max, { origin: agent[kUrl]?.origin, ...opts }, handler) : next(opts, handler);
      };
    }
  }
  return Object.defineProperties(Adopted, { name: own({ value: Base.name }), length: own({ value: Base.length }) });
}

/** Whether `text` has `://`, behind an `s` if `isSecure`. */
function endsScheme(text: string, isSecure?: boolean) {
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== ":" || text[i + 1] !== "/" || text[i + 2] !== "/") continue;
    if (!isSecure || text[i - 1] === "s" || text[i - 1] === "S") return true;
  }
  return false;
}

/** For the options of Agent, ProxyAgent and EnvHttpProxyAgent. */
function tidy(options: any, name: string) {
  // undici's Client throws on these.
  options.keepAlive = options.socketTimeout = options.requestTimeout = undefined;
  options.idleTimeout = options.maxKeepAliveTimeout = undefined;
  for (const key in options) {
    if (options[key] !== Infinity) continue;
    options[key] = key === "headersTimeout" || key === "bodyTimeout" || key === "connectTimeout" ? 0 : undefined;
  }
  if (!("maxHeaderSize" in options)) options.maxHeaderSize = nativeMaxHeaderSize;
  // As Bun's client reads it: http without a scheme, `DOMAIN\user`.
  const { uri } = options;
  if (typeof uri === "string" && uri) {
    options.uri = endsScheme(uri) ? "" : "http://";
    for (let i = 0; i < uri.length; i++) options.uri += uri[i] === "\\" ? "%5C" : uri[i];
  }
  if (name === "EnvHttpProxyAgent") {
    // The same TLS options for the origin with a proxy and without.
    const { connect, requestTls, tls } = options;
    if (connect || requestTls || tls) options.requestTls = { ...tls, ...requestTls, ...connect };
    if (!$isCallable(connect)) options.connect = options.requestTls;
  }
}

/** `throwOnError` and `maxRedirections` of a request, which the dispatchers of undici 7 and 8 refuse. */
function withLegacyOptions(dispatcher: any, given: any) {
  let max = given?.maxRedirections;
  // Ours follow redirects. What compose() returns can have interceptors.redirect(), with a list of headers to strip.
  if (max && ($isProxyObject(dispatcher) || dispatcher instanceof upstream.dispatcher_dispatcher())) max = 0;
  if (given?.throwOnError == null && !max) return dispatcher;
  const send = (opts: object, handler: unknown) => dispatcher.dispatch({ ...opts, throwOnError: undefined }, handler);
  const follow = max ? (opts: object, handler: unknown) => redirect(send, max, opts, handler) : send;
  if (!given.throwOnError) return { dispatch: follow };
  const intercept = upstream.interceptor_response_error()()(follow);
  function dispatch(opts: unknown, handler: any) {
    const { onResponseError } = handler;
    handler.onResponseError = function (controller: unknown, error: any) {
      if (error instanceof errors.ResponseError) {
        const { statusCode, headers, body } = error;
        const message = `Request failed with status code ${statusCode}`;
        error = new errors.ResponseStatusCodeError(message, statusCode, headers, body);
      }
      return onResponseError.$call(this, controller, error);
    };
    return intercept(opts, handler);
  }
  return { dispatch };
}

/** By hand, because the FormData of undici 5 and 6 holds the Blobs of any library. */
function extractBody(entries: Iterable<[string, any]>) {
  const type = new Response(new FormData()).headers.get("content-type")!;
  const boundary = "--" + type.split("=")[1];
  const lines = (text: string) => text.replace(/\r?\n|\r/g, "\r\n");
  const quote = (text: string) => `"${text.replace(/[\r\n"]/g, encodeURIComponent)}"`;
  const parts: any[] = [];
  for (const [name, value] of entries) {
    let head = `${boundary}\r\nContent-Disposition: form-data; name=${quote(lines(name))}`;
    const isText = typeof value === "string";
    const filename = !isText && value.name;
    if (filename) head += `; filename=${quote(filename)}`;
    if (!isText) head += `\r\nContent-Type: ${value.type || "application/octet-stream"}`;
    parts.push(Buffer.from(head + "\r\n\r\n"), isText ? Buffer.from(lines(value)) : value, Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(boundary + "--\r\n"));
  const length = parts.reduce((sum, part) => sum + (part.size ?? part.length), 0);
  async function* stream() {
    for (const part of parts) yield* part.stream?.() ?? [part];
  }
  return [{ stream: stream(), length: Number.isFinite(length) ? length : null }, type] as const;
}

function basicAuthorization({ username, password }: URL) {
  return "Basic " + require("node:querystring").unescapeBuffer(`${username}:${password}`).toString("base64");
}

const nativeMaxHeaderSize = 1024 * 1024;

export default {
  addLegacyCallbacks,
  adopt,
  basicAuthorization,
  decodeLocation,
  envProxyFor,
  extractBody,
  isNoProxy,
  kInnerAgent,
  kMocked,
  kProxy,
  redirect,
  shadowInherited,
  webidl: { is: { FormData: () => true } },
  withLegacyOptions,
  wrapDispatch,
  wrapHandler,
};
