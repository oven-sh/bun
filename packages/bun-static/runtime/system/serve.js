// Bun.serve for a plain handler on the loopback, over node:http. Any other server is the engine's, which is faster too.

const { Response, receivedRequest, stateOfResponse, fileIn } = require("./bodies");
const { nameOf } = require("./headers");
const { tag } = require("./interfaces");

const MAX_BODY = 128 * 2 ** 20;
const METHODS = new Set(require("internal/http").METHODS);
/** Bun looks at its sockets every four seconds. */
const idleTime = seconds => 4000 * Math.ceil(Math.min(seconds, 255) / 4);
const isPlain = options =>
  $isObject(options) &&
  Object.getPrototypeOf(options) === Object.prototype &&
  Reflect.ownKeys(options).every(key => ["hostname", "port", "fetch"].includes(key)) &&
  typeof options.fetch === "function";

async function* chunksOf(incoming, outgoing) {
  let size = 0;
  try {
    for await (const chunk of incoming.iterator({ destroyOnReturn: false })) {
      if ((size += chunk.length) > MAX_BODY) break;
      yield new Uint8Array(chunk);
    }
  } catch {
    throw closedError();
  }
  if (size > MAX_BODY) throw (refuse(outgoing, 413), new Error("Request body exceeded maxRequestBodySize"));
}
const closedError = () => new (require("./signals").DOMException)("The connection was closed.", "AbortError");
const refuse = (outgoing, status) => outgoing.headersSent || outgoing.writeHead(status, { Connection: "close" }).end();
/** Responses behind which an error waits. */
const awaited = new WeakSet();
/** Unlike node:http, Bun first answers the requests before a malformed one, and does not answer one that is cut short. */
function onClientError({ code }, socket) {
  const current = socket._httpMessage;
  if (awaited.has(current)) return;
  if (current?.req.complete && code?.startsWith("HPE_") && code !== "HPE_INVALID_EOF_STATE")
    return (awaited.add(current), current.once("close", () => onClientError({ code }, socket)));
  const status =
    { HPE_HEADER_OVERFLOW: 431, HPE_CHUNK_EXTENSIONS_OVERFLOW: 413, HPE_INVALID_VERSION: 505 }[code] ?? 400;
  if (code !== "HPE_INVALID_EOF_STATE" && socket.writable && !socket._httpMessage?._headerSent)
    socket.write(`HTTP/1.1 ${status} ${require("internal/http").STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}
/** node:http collects them in an ordinary object. */
function headersOf(incoming) {
  if (!$prelude.isPolluted()) return incoming.headers;
  const [headers, raw] = [{ __proto__: null }, incoming.rawHeaders];
  for (let n = 0; n < raw.length; n += 2) headers[raw[n].toLowerCase()] ??= raw[n + 1];
  return headers;
}
const R_OK = 4;
const FILE_STATUSES = { __proto__: null, ENOENT: 404, ENOTDIR: 404, ENAMETOOLONG: 404, EACCES: 403, EPERM: 403 };
/** The status for a file that cannot be read. */
function failureOfFile(path) {
  const { binding } = require("./files");
  try {
    return (binding.accessSync(path, R_OK), binding.statSync(path).isDirectory() ? 404 : undefined);
  } catch ({ code }) {
    return FILE_STATUSES[code];
  }
}
/** Whether the client has the start of this version of the file. */
const isSameVersion = (known, headers) =>
  !known ||
  (/^(W\/)?"/.test(known)
    ? known[0] === '"' && [known, known.slice(1, -1)].includes(headers.get("etag"))
    : known.endsWith("GMT") && Date.parse(known) === Date.parse(headers.get("last-modified")));
/** The status, the fields and the bytes of the answer with a regular file. */
async function partOfFile(response, file, incoming) {
  const [{ method }, headers] = [incoming, headersOf(incoming)];
  const path = require("./bunfile").pathOfWhole(file);
  const [stats, { status }] = [path && !response.bodyUsed && (await file.stat()), response];
  if (!stats || !stats.isFile() || !stats.size) return;
  const { size } = stats;
  const mayBePart =
    status === 200 &&
    method === "GET" &&
    !response.headers.has("content-range") &&
    isSameVersion(headers["if-range"], response.headers);
  const [, first, last] = (mayBePart && /^bytes=(\d*)-(\d*)$/i.exec(headers.range)) || [];
  if ((!first && !last) || (first && last && +last < +first))
    return [status, ["content-length", size], file.slice(0, size)];
  const [from, to] = first ? [+first, last ? Math.min(+last + 1, size) : size] : [Math.max(size - last, 0), size];
  const range = `bytes ${from < to ? `${from}-${to - 1}` : "*"}/${size}`;
  const fields = ["content-length", Math.max(to - from, 0), "content-range", range, "accept-ranges", "bytes"];
  return [from < to ? 206 : 416, fields, file.slice(Math.min(from, to), to)];
}
/** A reader pulls a direct stream again and again. A server does so once, and ends the body with the promise. */
function pulledOnce(stream) {
  const source = require("./readable").directSources.get(stream);
  if (!source) return stream;
  stream.getReader();
  async function pull(controller) {
    const result = source.pull(controller);
    await (result instanceof Promise ? result : new Promise(() => {}));
    try {
      controller.close();
    } catch {
      // The source has closed it.
    }
  }
  return new ($inEngine("ReadableStream"))({ type: "direct", pull, cancel: reason => source.cancel?.(reason) });
}
async function send(response, outgoing) {
  const body = !$prelude.crossed(response) && stateOfResponse(response)?.body;
  const [{ headers }, given] = [response, fileIn(response)];
  // Bun does not open a file that it will not send.
  const file = given && [204, 205, 304].includes(response.status) ? undefined : given;
  const path = file && require("./bunfile").pathOfWhole(file);
  const failure = path && failureOfFile(path);
  if (failure) return send(new Response("", { status: failure }), outgoing);
  const [status, more, part] = (file && (await partOfFile(response, file, outgoing.req))) ?? [response.status, []];
  const pairs = body ? body.describedBy([...headers]) : [...headers];
  const hasContent = body?.content !== undefined;
  const content =
    status === 205 || file !== given
      ? ""
      : body && !body.stream && body.isUsable
        ? body.take()
        : part || response.body
          ? undefined
          : "";
  const known = content ?? body?.content;
  const reader = content === undefined && (part?.stream() ?? pulledOnce(response.body)).getReader();
  // No trailers follow, and node:http refuses to announce them without chunks.
  const fields = pairs.flatMap(([name, value]) =>
    name === "content-length" || name === "transfer-encoding" || name === "trailer"
      ? []
      : [nameOf(name).spelling, value],
  );
  if (known?.length && !headers.has("content-type"))
    fields.push("content-type", typeof known === "string" ? "text/plain;charset=utf-8" : "application/octet-stream");
  const claimed = outgoing.req.method === "HEAD" && pairs.find(([name]) => name === "content-length")?.[1];
  const isUnknown = outgoing.req.method === "HEAD" && !claimed && !hasContent;
  if (!reader && !isUnknown && status !== 204 && status !== 304)
    fields.push("Content-Length", Buffer.byteLength(content) || (/^\d+$/.test(claimed) ? claimed : 0));
  const isLast = !outgoing.shouldKeepAlive;
  if (isUnknown && !isLast && !headers.has("connection")) fields.push("Connection", "keep-alive");
  outgoing.writeHead(status, [...fields, ...more])._last ||= isLast;
  if (!reader) return void outgoing.end(content);
  // The first event of a stream may be long in coming.
  $prelude.soon(() => outgoing._headerSent || outgoing.destroyed || outgoing.flushHeaders());
  let wake;
  const cancel = () => (wake?.(), reader.cancel().catch(() => {}));
  if (outgoing.on("drain", () => wake?.()).once("close", cancel).destroyed || !outgoing._hasBody) cancel();
  for (let step; !(step = await reader.read()).done;)
    // A client that has ended gets the rest only of a body with a known end.
    if (!part && !hasContent && outgoing.socket?.readableEnded) return void outgoing.destroy();
    else if (
      !outgoing.write(step.value instanceof ArrayBuffer ? new Uint8Array(step.value) : step.value) &&
      !outgoing.destroyed
    )
      await new Promise(resolve => (wake = resolve));
  outgoing.end();
}

class Server {
  #options;
  #http;
  #address;
  #sockets = new WeakMap();
  #pending = 0;
  #stopped;
  /** Once a reload has needed it, the engine's server has the port. */
  #real;
  constructor(options, http) {
    [this.#options, this.#http, this.#address] = [{ ...options }, http, http.address()];
    require("./servers").markAsOfBun(http);
    for (const name of ["request", "checkExpectation"])
      http.on(name, (incoming, outgoing) => this.#answer(incoming, outgoing));
  }
  async #answer(incoming, outgoing) {
    const { method, rawHeaders, socket } = incoming;
    const headers = headersOf(incoming);
    // Bun handles one request of a connection at a time. Counting the others as output stops the reading.
    if (socket._httpMessage !== outgoing) {
      outgoing._onPendingData(MAX_BODY);
      await new Promise(resolve => outgoing.once("socket", resolve));
      if ((outgoing._onPendingData(-MAX_BODY), socket.destroyed)) return;
    }
    const path = incoming.url.replace(/^https?:\/\/[^/?]*\/?/i, "/");
    if (!METHODS.has(method)) return void outgoing.writeHead(501, { "Connection": "close", "Content-Length": 0 }).end();
    if (headers["content-length"] > MAX_BODY) return refuse(outgoing, 413);
    const whole = /^[\w.:[\]~%!$&'()*+,;=-]+$/.test(headers.host ?? "") ? `http://${headers.host}${path}` : path;
    const url = URL.parse(whole)?.href ?? whole;
    const hasBody =
      method !== "GET" &&
      method !== "HEAD" &&
      method !== "TRACE" &&
      (headers["content-length"] > 0 || headers["transfer-encoding"]);
    const stream = hasBody ? require("./readable").ReadableStream.from(chunksOf(incoming, outgoing)) : undefined;
    const controller = new AbortController();
    const request = receivedRequest({ url, method, signal: controller.signal }, rawHeaders, stream);
    (this.#sockets.set(request, socket), this.#pending++, $prelude.hold(1));
    if ((outgoing.shouldKeepAlive &&= !outgoing._last)) outgoing.removeHeader("connection");
    outgoing.once("close", () => {
      (this.#pending--, $prelude.hold(-1));
      // The next request is behind what the handler has not read.
      if (stream && !incoming.complete) incoming.removeAllListeners("readable").resume();
      if (!outgoing.writableEnded) controller.abort(closedError());
      this.#stopped ? this.#http.closeIdleConnections() : socket.setTimeout(this.#http.timeout);
    });
    try {
      const response = await this.#options.fetch.call(this, request, this);
      if (outgoing.headersSent) return;
      if (this.#stopped) outgoing.shouldKeepAlive = outgoing._removedConnection = false;
      if (response instanceof Response) return await send(response, outgoing);
      console.error(`error: Expected a Response object, but received '${String(response)}'`);
      outgoing.writeHead(204).end();
    } catch (error) {
      if (outgoing.destroyed || outgoing.writableEnded) return;
      console.error(error);
      if (outgoing.headersSent) outgoing.destroy();
      else
        await send(
          new Response("Something went wrong!", { status: 500, headers: { "content-type": "text/plain" } }),
          outgoing,
        );
    }
  }

  get address() {
    return { ...this.#address };
  }
  get development() {
    return (process.env.NODE_ENV ?? "production") !== "production";
  }
  get hostname() {
    return this.#address.address;
  }
  get id() {
    return "";
  }
  get pendingRequests() {
    return this.#pending + (this.#real?.pendingRequests ?? 0);
  }
  get pendingWebSockets() {
    return this.#real?.pendingWebSockets ?? 0;
  }
  get port() {
    return this.#real?.port ?? (this.#stopped ? this.#options.port : this.#address.port);
  }
  get protocol() {
    return "http";
  }
  get url() {
    return new URL(`http://${this.hostname}:${this.port}`);
  }
  closeIdleConnections() {
    (this.#http.closeIdleConnections(), this.#real?.closeIdleConnections());
  }
  async fetch(input, init) {
    if (this.#real) return this.#real.fetch(input, init);
    return this.#options.fetch.call(
      this,
      new Request(typeof input === "string" ? new URL(input, this.url) : input, init),
      this,
    );
  }
  publish(...args) {
    return this.#real?.publish(...args) ?? 0;
  }
  ref() {
    return (this.#http.ref(), this.#real?.ref(), this);
  }
  reload(options) {
    if (!this.#real && (isPlain(options) || this.#stopped)) return ((this.#options.fetch = options.fetch), this);
    this.#real ??= (this.stop(), $inEngine("Bun.serve")({ ...this.#options, port: this.#address.port }));
    return (this.#real.reload(options), this.#http._unref ? this.unref() : this);
  }
  requestIP(request) {
    const { remoteAddress: address, remoteFamily: family, remotePort: port } = this.#sockets.get(request) ?? {};
    return address ? { address, family, port } : (this.#real?.requestIP(request) ?? null);
  }
  async stop(closesAll) {
    this.#stopped ??= new Promise(resolve => this.#http.close(resolve));
    if (closesAll) this.#http.closeAllConnections();
    await Promise.all([this.#pending && this.#stopped, this.#real?.stop(closesAll)]);
  }
  subscriberCount(topic) {
    return this.#real?.subscriberCount(topic) ?? 0;
  }
  timeout(request, seconds) {
    this.#sockets.get(request)?.setTimeout(idleTime(seconds)) ?? this.#real?.timeout(request, seconds);
  }
  unref() {
    return (this.#http.unref(), this.#real?.unref(), this);
  }
  upgrade(...args) {
    if (this.#real) return this.#real.upgrade(...args);
    throw new TypeError('To enable websocket support, set the "websocket" object in Bun.serve({})');
  }
  [Symbol.dispose]() {
    this.stop(true);
  }
}
tag(Server.prototype, "HTTPServer");

$provide("Bun.serve", function serve(...args) {
  const [options] = args;
  const port = isPlain(options) && options.hostname === "127.0.0.1" && !process.env.NODE_UNIQUE_ID && options.port;
  if (Number.isInteger(port) && port === (port & 65535) && !$prelude.isPolluted()) {
    const http = new (require("node/_http_server").Server)({
      keepAliveTimeout: 0,
      headersTimeout: 0,
      requestTimeout: 0,
    });
    http
      .setTimeout(idleTime(10))
      .on("error", () => {})
      .on("clientError", onClientError);
    if (http.listen(port, "127.0.0.1").listening) return new Server(options, http);
  }
  return $inEngine("Bun.serve")(...args);
});
