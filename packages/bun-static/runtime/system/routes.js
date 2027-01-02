// The "routes" option of Bun.serve, and BunRequest. The router is that of uWebSockets.

const { Request, Response, answerOf, arrivalOf, cloneAs, NULL, EMPTY, TEXT, BYTES, BLOB } = require("./bodies");
const { PLAIN_TYPE, isSendable, line } = require("./answers");
const { asNativeClass } = require("./serving");

const PARAMS = { __proto__: require("./interfaces").hide({ __proto__: null }, Symbol.toStringTag, "RequestParams") };
/** With fewer names, Bun gives the parameters a permanent shape. See ServerRouteList.rs. */
const MAX_INLINE_CAPACITY = 62;
/** Each of the values ends in a slash. */
function paramsOf(names, values) {
  let count = 0;
  for (let n = 0; n < names.length; n++) if (names[n]) count++;
  if (!count) return;
  const params = Object.create(PARAMS);
  const configurable = count >= MAX_INLINE_CAPACITY;
  for (let n = 0, from = 0; n < names.length; n++) {
    const text = values.slice(from, values.indexOf("/", from));
    from += text.length + 1;
    if (!names[n]) continue;
    const value = text.includes("%") ? $sys.decodeComponent(text)[0] : text;
    Object.defineProperty(params, names[n], { __proto__: null, value, writable: true, enumerable: true, configurable });
  }
  return params;
}
let routedRequest;
class BunRequest extends Request {
  #params;
  #cookies;
  static {
    routedRequest = (exchange, hasBody, names, values) => {
      const request = exchange.newRequest(hasBody, BunRequest);
      if (names.length) request.#params = paramsOf(names, values);
      return request;
    };
  }
  get params() {
    if ($isObject(this) && #params in this) return (this.#params ??= Object.create(null));
  }
  get cookies() {
    if (!$isObject(this) || !(#cookies in this)) return;
    if (this.#cookies) return this.#cookies;
    const { headers } = this;
    if (!(headers instanceof require("./headers").Headers)) return;
    this.#cookies = new (require("./cookies").CookieMap)(headers.get("cookie"));
    const exchange = arrivalOf(this);
    return exchange ? (exchange.cookies = this.#cookies) : this.#cookies;
  }
  clone(_) {
    const copy = cloneAs(this, BunRequest);
    const params = Object.assign(Object.create(PARAMS), this.#params);
    const cookies = (this.#cookies || !copy) && require("./cookies").copyOf(this.#cookies ?? this.cookies);
    // The engine has its body.
    if (!copy)
      return Object.defineProperties(super.clone(), {
        params: { __proto__: null, value: params },
        cookies: { __proto__: null, value: cookies },
      });
    [copy.#params, copy.#cookies] = [params, cookies];
    return copy;
  }
}
delete asNativeClass(BunRequest).prototype.constructor;

const METHODS = ["CONNECT", "DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT", "TRACE"];
/** The same text, which then needs no lookup to be a key. */
const asKey = text => Object.keys({ [text]: 0 })[0];
/** The names of the parameters, unless they are invalid. */
function namesIn(path) {
  const names = path.split("/").flatMap(segment => (segment[0] === ":" ? segment.slice(1) : []));
  if (new Set(names).size < names.length || names.some(name => /^\d/.test(name))) return;
  return names.map(name => asKey(name.slice(name.lastIndexOf(":") + 1)));
}
/** The native that adds the route, and its last arguments. */
function contentOf(path, value) {
  if (!$isObject(value)) return;
  const { dir, style, statCache } = $optionsIn(value);
  if (dir != null) {
    const isPlain = typeof dir === "string" && !dir.includes("\0") && style === undefined;
    if (!isPlain || !path.endsWith("/*") || /:|\/\//.test(path)) return;
    return [$sys.serverDirectoryRoute, dir, path.slice(0, -1), statCache === undefined || !!statCache];
  }
  const response = $inheritsBlob(value) ? new Response(value) : value;
  // Looking into a body of the engine may change it.
  const answer = require("./bodies").bodyOf(response)?.isForeign === false && answerOf(response);
  if (!answer || !isSendable(answer) || ![NULL, EMPTY, TEXT, BYTES, BLOB].includes(answer.body.kind)) return;
  const { status, fields, body } = answer;
  if (body.wasText && !fields?.has("content-type"))
    return (value.headers.set("content-type", PLAIN_TYPE), contentOf(path, value));
  const part = body.kind === BLOB ? body.content : undefined;
  if ($prelude.isHost(part ? part.bytes : body.content)) return;
  let lines = (fields?.forRequest() ?? []).map(text => `${text}\n`).join("");
  if (part?.type && (part.typeWasSet || part.file) && !fields?.has("content-type"))
    lines += line("Content-Type", part.type);
  if (!part?.file) return [$sys.serverBytesRoute, status, lines, part?.bytes ?? body.content ?? ""];
  const { target, from, limit, isSlice } = part.file;
  if (typeof target === "string") return [$sys.serverFileRoute, status, lines, target, isSlice, from, limit];
}
/** Sorts the routes by their kinds. Undefined if one of them is only for the engine. */
function readRoutes(routes) {
  const [handled, fixed, excluded] = [[], [], []];
  const context = $sys.context();
  function add(method, path, names, value) {
    if (typeof value === "function") return names && handled.push({ method, path, names, callback: value, context });
    const content = contentOf(path, value);
    return content && fixed.push({ method, path, content });
  }
  if (![null, Object.prototype].includes(Object.getPrototypeOf(routes))) return;
  for (const path of Object.keys(routes)) {
    const value = routes[path];
    if (!path || value === undefined) continue;
    if (!/^\/[\x01-\x7f]*$/.test(path)) return;
    const names = namesIn(path);
    const methods = typeof value === "object" && value ? METHODS.filter(method => Object.hasOwn(value, method)) : [];
    const targets = new Map(methods.map(method => [method, value[method]]).filter(([, target]) => $isObject(target)));
    if (typeof targets.get("GET") === "function" && !targets.has("HEAD")) targets.set("HEAD", targets.get("GET"));
    if (value === false) excluded.push(path);
    else if (methods.length ? !names : !add("", path, names, value)) return;
    for (const [method, target] of targets) if (!add(method, path, names, target)) return;
  }
  return { handled, fixed, excluded };
}

module.exports = { METHODS, contentOf, readRoutes, routedRequest };
