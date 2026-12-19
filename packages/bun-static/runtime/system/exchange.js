// A request of fetch over HTTP/1.1, with its redirects. It follows src/http/lib.rs.

const { nothing, joinBytes } = require("./interfaces");
const { Headers, Fields, nameOf, trimmed } = require("./headers");
const { Source, Lock, streamOf } = require("./readable");
const { responseOf } = require("./bodies");
const { connect } = require("./sockets");

const [MAX_HEAD, MAX_FIELDS, MAX_UNREAD, MAX_CHUNK, MAX_INLINE_COMPRESSION, MAX_WAITING] = [
  2 ** 20,
  1000,
  2 ** 18,
  2 ** 18,
  2 ** 18,
  256,
];
const [MAX_SLACK, MAX_INPUT, MAX_ENCODED, MAX_ROOM] = [2 ** 20, 2 ** 22, 2 ** 26, 2 ** 29 - 2 ** 16];
const [EAGAIN, FINISH] = [-11, 4];
const HINT = "For more information, pass `verbose: true` in the second argument to fetch()";
const MESSAGES = {
  ECONNRESET: `The socket connection was closed unexpectedly. ${HINT}`,
  TooManyRedirects: `The response redirected too many times. ${HINT}`,
  EPROTO: "The TLS handshake failed. Does the server speak TLS on this port?",
  RedirectURLInvalid: "Redirect URL in Location header is invalid.",
};
const CODINGS = {
  "__proto__": null,
  "gzip": "gzip",
  "x-gzip": "gzip",
  "deflate": "deflate",
  "br": "br",
  "zstd": "zstd",
};

/** Hexadecimal, or -1. */
const digitOf = c => (c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1);
const isIdempotent = method => method !== "POST" && method !== "PATCH";
const portOf = url => +url.port || (url.port ? 0 : url.protocol === "https:" ? 443 : 80);
/** As in Bun, it starts with one slash, even if a base that ends with one was joined to a path. */
function targetOf({ href }) {
  let at = href.indexOf("/", 8);
  while (href[at + 1] === "/") at++;
  return href.slice(at);
}
const tokensIn = (value = "") => value.toLowerCase().split(",").map(trimmed).filter(Boolean);
function credentialsOf({ username, password }) {
  const text = `${username}:${password}`;
  if (text !== ":" && !/%(?![\da-f]{2})/i.test(text))
    return `Basic ${Buffer.from(
      text.replace(/%../g, x => String.fromCharCode(parseInt(x.slice(1), 16))),
      "latin1",
    ).toString("base64")}`;
}
function linesOf(fields, defaults) {
  let text = "";
  for (const { name, value } of fields.sorted()) text += `${name.spelling}: ${value}\r\n`;
  return text + missingLines(fields, defaults);
}
function missingLines(fields, defaults) {
  let text = "";
  for (const name of Object.keys(defaults ?? {}))
    if (defaults[name] && !fields.map.has(nameOf(name).key)) text += `${name}: ${defaults[name]}\r\n`;
  return text;
}

/** A peer that has sent nonsense may never send the rest. This looks at the first line and at the latest input. */
const cannotStartHead = text =>
  /^.{7}(\D|.[^ ]|. +([^ \d]|\d{1,2}\D|\d{3}[^ \r\n]))/s.test(text.slice(0, 32)) ||
  /[\0-\x08\v\f\x0e-\x1f\x7f]|\r[^\n]|\n(?![\w!#$%&'*+.^\x60|~-]+(:|$)|\r?$)/.test(text.slice(-4224));

/** As src/dotenv/no_proxy.rs. */
function isExempt(list, url) {
  const bare = name => name.replace(/^\[(.*)\]$|\.$/, "$1");
  const written = text => $sys.addressBytes(text)?.reduce((bits, byte) => bits + byte.toString(2).padStart(8, "0"), "");
  const bitsOf = text => written(text)?.replace(/^0{80}1{16}/, "");
  const host = bare(url.hostname);
  const address = bitsOf(host);
  return list
    .toLowerCase()
    .split(/[, \t\r\n]/)
    .some(entry => {
      const range = /^([^/]*)\/(\d+)$/.exec(entry);
      if (range) {
        const network = bitsOf(bare(range[1]));
        const count = network && range[2] - written(bare(range[1])).length + network.length;
        return (
          count >= 0 &&
          count <= network.length &&
          network.length === address?.length &&
          address.startsWith(network.slice(0, count))
        );
      }
      const [, given = entry, port] = /^\[(.*?)\](?::(.*))?/.exec(entry) ?? /^([^:]*):([^:]*)$/.exec(entry) ?? [];
      const name = given.replace(/^\*?\.|\.$/g, "");
      if (!name || (port !== undefined && !(/^\d+$/.test(port) && +port === portOf(url)))) return false;
      return entry === "*" || (address ? bitsOf(name) === address : `.${host}`.endsWith(`.${name}`));
    });
}

/** The room of a long body that has been sent. It has often got old by then, so the next one would come long before it is collected. */
let spare;
const spareRoom = () => spare && $prelude.firstKey(spare);
function takeRoom(size, most = Infinity) {
  const room = spareRoom();
  if (room && room.length <= most) {
    spare = undefined;
    if (room.length >= size) return room;
    $sys.discardBytes(room, 0, room.length);
  }
  return Buffer.allocUnsafe(Math.min(size + Math.min(size >> 4, MAX_SLACK), MAX_ROOM));
}
/** Nothing may read or write it any more. */
function leaveRoom(room) {
  if (!(spareRoom()?.length > room.length)) spare = new WeakSet().add(room);
}

/** Bytes of output for each character of the last long text. */
let lastRatio = 1;
/** One small piece in each turn is deflated on this thread, whose cache has it. */
let hasInlineStep = false;
/** A long text is encoded piece by piece, so it never exists as bytes. The output does not depend on where the pieces end. */
class Deflation {
  read = 0;
  /** The bytes in the input, and how many of them are left. */
  filled = 0;
  left = 0;
  constructor(id, text) {
    [this.id, this.text] = [id, text.toWellFormed()];
    /** Of the output, which is behind the input. */
    this.start = this.end = Math.max(MAX_INLINE_COMPRESSION, Math.min(text.length >> 4, MAX_INPUT));
    this.moveTo(takeRoom(this.start + Math.ceil(Math.min(lastRatio, 1) * text.length)));
  }
  /** Only a chunk is in memory twice. */
  moveTo(room) {
    for (let at = 0; this.room && at < this.end; at += MAX_CHUNK)
      (this.room.copy(room, at, at, at + MAX_CHUNK), $sys.discardBytes(this.room, 0, at + MAX_CHUNK));
    [this.room, this.input, this.output] = [room, room.subarray(0, this.start), room.subarray(this.start)];
  }
  /** The arguments of the next step of the codec. */
  next() {
    const { text, start, end } = this;
    if (!this.left) this.left = ([this.read, this.filled] = $sys.encodePiece(text, this.read, this.input))[1];
    const [unread, { filled, left }] = [text.length - this.read, this];
    if (end === MAX_ROOM) throw new RangeError("Out of memory");
    if (end === this.room.length) this.moveTo(takeRoom(end + Math.max(Math.min(unread + left, end), end >> 4)));
    return [
      this.id,
      unread ? 0 : FINISH,
      this.input,
      filled - left,
      left,
      this.output,
      end - start,
      this.room.length - end,
    ];
  }
  /** Takes the result of that step, and after the last one returns the output and its room. */
  advance([unused, left]) {
    const { text, room, output } = this;
    [this.end, this.left] = [room.length - unused, left];
    if (!unused || this.read < text.length) return;
    const size = this.end - this.start;
    lastRatio = size / text.length;
    // A small part does not keep all of the bytes.
    if (3 * size > room.length) return [output.subarray(0, size), room];
    const copy = Buffer.concat([output], size);
    return (leaveRoom(room), [copy]);
  }
}

/** A connection, and the handlers of its events. */
class Link {
  user;
  pool;
  timer;
  /** What arrives while a body waits for its reader. */
  missed;
  constructor(key, options) {
    this.key = key;
    const pass = name => value =>
      this.user
        ? this.user.hear(name, value)
        : this.missed
          ? (this.missed.push([name, value]), this.dozer?.deref()?.wake())
          : this.close();
    this.socket = connect(options, {
      open: pass("open"),
      data: pass("data"),
      drain: pass("drain"),
      close: pass("close"),
    });
    links.add(this);
  }
  rest(pool, lifetime) {
    [this.user, this.pool] = [undefined, pool];
    this.socket.hold(false);
    const context = $sys.context();
    $sys.setContext(undefined);
    this.timer = setTimeout(closerOf(this), lifetime).unref();
    $sys.setContext(context);
    this.until = performance.now() + lifetime;
    if (pool.idle.push(this) > pool.size) pool.idle[0].close();
  }
  #leave() {
    this.pool?.idle.splice(this.pool.idle.indexOf(this), 1);
    this.user = this.pool = this.timer = clearTimeout(this.timer);
  }
  /** The loop may not have had a turn since the server closed it. */
  revive() {
    if (performance.now() > this.until || $sys.readSome(this.socket.fd) !== EAGAIN) return void this.close();
    return (this.#leave(), this.socket.hold(true), this);
  }
  close() {
    (this.#leave(), links.delete(this), this.socket.close());
  }
}
const closerOf = link => () => link.close();

/** What a signal and a connection have of an exchange that only its stream keeps. */
class Trace {
  constructor(exchange) {
    const { plan, source, link } = exchange;
    [this.reference, this.signal, this.link] = [new WeakRef(exchange), plan.signal, link];
    /** The program may wait for these without keeping the stream. */
    this.outcomes = [source.ending, source.lock?.closed];
  }
  abort = () => {
    const [exchange, { reason }] = [this.reference.deref(), this.signal];
    exchange ? exchange.fail(reason, true) : this.outcomes.forEach(outcome => outcome?.settle(() => reason));
  };
  close = () => {
    if (!this.outcomes.some(outcome => outcome?.isWatched)) this.signal?.removeEventListener("abort", this.abort);
    this.link.close();
  };
}
const links = new Set();
// The collection may find that nothing wants a body which is still coming.
$prelude.hooks.loosen = () => links.forEach(link => link.user?.doze());

/** Those that have no response yet, and those that wait for their turn. */
let waiting = 0;
const queued = [];

const [TUNNEL, HEAD, DATA, SIZE_LINE, END_OF_CHUNK, TRAILER, DONE] = [0, 1, 2, 3, 4, 5, 6];
class Exchange {
  result = Promise.withResolvers();
  link;
  stage = HEAD;
  /** An incomplete head or line. */
  text = "";
  /** Of the body, as it was sent. */
  unread = [];
  unreadSize = 0;
  source;
  decoder;
  failure;
  /** What has the content, if that is for "leaveRoom". */
  room;
  /** After a redirect. */
  firstURL;
  abort = () => this.fail(this.plan.signal.reason, true);

  constructor(plan) {
    const { url, fields, body, signal, compression } = (this.plan = plan);
    if (plan.streams) this.upload = new Lock(body.source);
    else this.content = body.take();
    if (signal?.aborted) return void this.abort();
    signal?.addEventListener("abort", this.abort, { $kResistStopPropagation: true });
    if (url.href.includes("#")) url.hash = "";
    const compresses = compression.encoding && this.content?.length && !fields.map.has("content-encoding");
    const staysText =
      compresses &&
      compression.encoding !== "zstd" &&
      compression.level &&
      this.content.length > MAX_INLINE_COMPRESSION;
    if (typeof this.content === "string" && !staysText)
      this.content = compresses ? Buffer.from(this.content) : this.encode(this.content);
    this.added = {
      "Content-Type": body.type,
      "Authorization": credentialsOf(url),
      "Content-Encoding": compresses && compression.encoding,
    };
    this.claimsEmpty = /^0+$/.test(fields.get("content-length"));
    (fields.remove("content-length"), fields.remove("transfer-encoding"));
    compresses ? this.compress(compression) : this.hear("turn");
  }
  encode(text) {
    if (text.length <= MAX_CHUNK || text.length > MAX_ENCODED || !text.isWellFormed?.()) return Buffer.from(text);
    // It stops a few bytes before the end.
    const size = Buffer.byteLength(text) + 8;
    const [read, written] = $sys.encodePiece(text, 0, (this.room = takeRoom(size, 3 * size)));
    return read === text.length ? this.room.subarray(0, written) : Buffer.from(text);
  }
  compress({ encoding, level }) {
    const { content } = this;
    const id =
      encoding === "zstd"
        ? $sys.codecOpen(10, new Int32Array(101).fill(-1).fill(level, 100), content.length)
        : $sys.codecOpen(encoding === "gzip" ? 3 : 1, new Int32Array([15, level, 8, 0]));
    const finish = result => {
      $sys.codecClose(id);
      (this.content = result?.[0]) ? this.hear("turn") : this.fail(this.error("CompressionFailed"));
    };
    // Level 0 is only done in steps, and its output depends on the room for it.
    const room = Math.min(1.01 * content.length + 64, 2 ** 27);
    const inSteps = () => finish([$sys.codecDrain(id, content, encoding === "zstd" ? 2 : FINISH, room, 2 ** 29)]);
    // A number says that there is no thread.
    const takeWhole = made => (Array.isArray(made) ? finish(made) : inSteps());
    if (typeof content === "string") this.deflate(new Deflation(id, content), finish);
    else if (!level) inSteps();
    else if (content.length <= MAX_INLINE_COMPRESSION) takeWhole($sys.codecWhole(id, content, 2 ** 29));
    else require("./loop").inThread(takeWhole, $sys.codecWhole, id, content, 2 ** 29);
  }
  deflate(deflation, finish) {
    const args = deflation.next();
    const take = result => {
      if (typeof result === "number") result = $sys.codecStep(...args);
      if (result?.length !== 2 || this.stage === DONE) return finish();
      try {
        const made = deflation.advance(result);
        made ? ((this.room = made[1]), finish(made)) : this.deflate(deflation, finish);
      } catch {
        finish();
      }
    };
    if (hasInlineStep || deflation.left > MAX_INLINE_COMPRESSION)
      return require("./loop").inThread(take, $sys.codecStep, ...args);
    hasInlineStep = true;
    $prelude.soon(() => ((hasInlineStep = false), take(0)));
  }
  hear(event, value) {
    try {
      if (this.stage !== DONE) this[event](value);
    } catch (error) {
      this.fail(error);
    }
  }
  error(code, message = MESSAGES[code] && `${code}: ${MESSAGES[code]}`, facts, Class = TypeError) {
    const { origin, href } = (!this.source && this.firstURL) || this.plan.url;
    const path = origin + href.slice(href.indexOf("/", 8));
    return Object.assign(new Class(message ?? `${code} fetching "${path}". ${HINT}`), { code, path }, facts, {
      errno: facts?.errno ?? 0,
    });
  }

  // Sending

  turn() {
    if (waiting >= MAX_WAITING) return queued.push(this);
    (waiting++, (this.hasTurn = true));
    this.watchTime();
    this.connect(true);
  }
  endTurn() {
    if (this.hasTurn) (waiting--, (this.hasTurn = false));
    while (queued.length && waiting < MAX_WAITING) queued.shift().hear("turn");
  }
  connect(mayReuse) {
    const { url, unix, proxies, pool, keepsAlive } = this.plan;
    const isSecure = url.protocol === "https:";
    const named = !unix && (isSecure ? proxies.secure : proxies.plain);
    const proxy = (this.proxy = named && !isExempt(proxies.exceptions, url) ? named : undefined);
    const peer = proxy ?? url;
    const tls = isSecure || peer.protocol === "https:" ? this.plan.tls() : null;
    if (tls === undefined) throw this.error("FailedToOpenSocket");
    this.proxyLines = proxy
      ? missingLines(proxies.fields, { "Proxy-Authorization": credentialsOf(proxy) }) + linesOf(proxies.fields)
      : "";
    const key = JSON.stringify([
      url.origin,
      unix,
      proxy?.origin,
      this.proxyLines,
      tls?.context.id,
      tls?.servername,
      tls?.rejectUnauthorized,
    ]);
    let link;
    for (let old; mayReuse && keepsAlive && !link && (old = pool.idle.findLast(other => other.key === key));)
      link = old.revive();
    [this.stage, this.text, this.isReused, this.isSent] = [
      proxy && isSecure && !link ? TUNNEL : HEAD,
      "",
      !!link,
      false,
    ];
    const outer = peer.protocol !== "https:" ? undefined : proxy ? { ...tls, servername: "" } : tls;
    (this.link = link ?? new Link(key, { host: peer.hostname, port: portOf(peer), path: unix, tls: outer })).user =
      this;
    if (link) this.open();
  }
  open() {
    const { url, method, fields, keepsAlive, decompresses, proxies } = this.plan;
    const { content, upload, link } = this;
    this.timer?.refresh();
    if (this.stage === TUNNEL) {
      const Host = `${url.hostname}:${portOf(url)}`;
      const lines = missingLines(proxies.fields, { Host, "Proxy-Connection": "Keep-Alive" }) + this.proxyLines;
      return link.socket.write(Buffer.from(`CONNECT ${Host} HTTP/1.1\r\n${lines}\r\n`, "latin1"));
    }
    const first =
      this.proxy && url.protocol === "http:"
        ? `${url.origin}${targetOf(url)} HTTP/1.1\r\nProxy-Connection: Keep-Alive\r\n${this.proxyLines}`
        : `${targetOf(url)} HTTP/1.1\r\n`;
    const lines = linesOf(fields, {
      ...this.added,
      "Connection": keepsAlive && "keep-alive",
      "User-Agent": $data.userAgent,
      "Accept": "*/*",
      "Host": url.host,
      "Accept-Encoding": decompresses && "gzip, deflate, br, zstd",
      "Transfer-Encoding": upload && "chunked",
      "Content-Length":
        !upload && (this.claimsEmpty || (method !== "GET" && method !== "HEAD")) && `${content?.length ?? 0}`,
    });
    const head = Buffer.from(`${method} ${first}${lines}\r\n`, "latin1");
    const pieces = !content?.length
      ? [head]
      : content.length < 16384
        ? [Buffer.concat([head, content])]
        : [head, content];
    this.isSent = false;
    if (pieces.map(piece => link.socket.write(piece)).pop()) this.drain();
  }
  drain() {
    const { upload, link } = this;
    this.timer?.refresh();
    if (this.stage === TUNNEL || this.isReading) return;
    if (!upload) return void (this.isSent = true);
    this.isReading = true;
    const write = ({ value, done }) => {
      if (((this.isReading = false), this.upload !== upload)) return;
      const bytes = joinBytes(done ? ((this.upload = undefined), []) : [value]);
      const framed = (done || bytes.length) && joinBytes([`${bytes.length.toString(16)}\r\n`, bytes, "\r\n"]);
      if (!framed || link.socket.write(framed)) this.drain();
    };
    upload
      .read()
      .then(write)
      .catch(error => this.upload === upload && this.fail(error));
  }

  // Receiving

  data(bytes) {
    if (this.stage > HEAD) this.timer?.refresh();
    const { link } = this;
    let at = 0;
    while (at < bytes.length && this.stage !== DONE && this.link === link)
      at =
        this.stage <= HEAD
          ? this.readHead(bytes, at)
          : this.stage === DATA
            ? this.readData(bytes, at)
            : this.readUsualLine(bytes, at) || this.readLine(bytes, at);
    if (this.stage === DONE) this.finish(at === bytes.length);
    if (this.source) this.deliver();
    if (this.link?.user && this.unreadSize > MAX_UNREAD) (this.letGo(), link.socket.pause());
  }
  /** Only the stream has this now, and the connection is closed if that goes. */
  letGo(needsTrace = this.plan.signal) {
    const { link, source } = this;
    if (needsTrace && !this.trace) {
      const { signal, abort, outcomes } = (this.trace = new Trace(this));
      signal?.removeEventListener("abort", this.abort);
      signal?.addEventListener("abort", (this.abort = abort), { $kResistStopPropagation: true });
      source.onLock = () => ((outcomes[1] = source.lock.closed), link.dozer && this.link && this.wake());
    }
    [link.user, link.missed, this.token] = [undefined, [], $prelude.whenUnused(this.trace?.close ?? closerOf(link))];
    (link.socket.hold(false), clearTimeout(this.timer));
  }
  /** Lets go until more arrives, or a reader. */
  doze() {
    const { link, source } = this;
    if (source && this.isSent && !source.lock && !source.ending.isWatched)
      (this.letGo(true), (link.dozer = this.trace.reference));
  }
  wake() {
    const { link } = this;
    const { missed, dozer } = link;
    [link.user, link.missed, this.token.release] = [this];
    dozer ? (link.dozer = undefined) : (link.socket.hold(true), link.socket.resume());
    this.watchTime();
    for (const event of missed) link.missed ? link.missed.push(event) : this.hear(...event);
  }
  readHead(bytes, at) {
    while (this.isReused && !this.text && [10, 13, 48].includes(bytes[at])) at++;
    const [before, to] = [this.text.length, Math.min(at + 4096, bytes.length)];
    const text = (this.text += bytes.toString("latin1", at, to));
    const from = Math.max(before - 2, 0);
    const end = /\n\r?\n/.exec(text.slice(from));
    if (!"HTTP/1.".startsWith(text.slice(0, 7))) throw this.error("Malformed_HTTP_Response");
    if (text.length > MAX_HEAD) throw this.error("ResponseHeadersTooLarge");
    if (!end && cannotStartHead(text)) throw this.error("Malformed_HTTP_Response");
    if (!end) return to;
    const [first, ...lines] = text.slice(0, from + end.index + 1).split(/\r?\n/);
    const [, minor, status, statusText = ""] =
      /^HTTP\/1\.(\d) +([1-9]\d\d)(?: +(?! )([^\0-\x08\n-\x1f\x7f]*))?$/.exec(first) ?? [];
    if (!status) throw this.error("Malformed_HTTP_Response");
    if ((lines.pop(), lines.length > MAX_FIELDS)) throw this.error("ResponseHeadersTooLarge");
    const fields = new Fields();
    let location;
    for (const line of lines) {
      const colon = line.indexOf(":");
      const [name, value] = [colon > 0 && nameOf(line.slice(0, colon)), trimmed(line.slice(colon + 1))];
      if (!name || /[\0-\x08\n-\x1f\x7f]/.test(line)) throw this.error("Malformed_HTTP_Response");
      if (name.key === "content-length" && status[0] !== "1" && !/^0*\d{1,19}$/.test(value))
        throw this.error("InvalidContentLength");
      if (name.key === "location") location = value;
      fields.put(name, value, true);
    }
    const next = at + from + end.index + end[0].length - before;
    this.text = "";
    if (status === "101" && this.stage === HEAD) throw this.error("UnrequestedUpgrade");
    if (status[0] === "1" && status !== "101") return next;
    this.timer?.refresh();
    const head = {
      isOld: minor === "0",
      status: +status,
      statusText: /[^\0-\x7f]/.test(statusText) ? Buffer.from(statusText, "latin1").toString() : statusText,
      fields,
      location,
      isAlone: next === bytes.length,
    };
    return (this.stage === TUNNEL ? this.enterTunnel(head) : this.respond(head), next);
  }
  enterTunnel({ status, statusText, fields, isAlone }) {
    if (status < 200 || status > 299) {
      const error = require("./errors").codedError(
        Error,
        "ERR_PROXY_TUNNEL",
        `Proxy refused to open a tunnel: ${status} ${statusText}`,
      );
      throw Object.assign(error, { status, statusText, headers: new Headers(fields) });
    }
    // Nothing that the proxy sends in the clear may be taken for the response.
    if (!isAlone) throw this.error("EPROTO");
    const tls = this.plan.tls();
    this.stage = HEAD;
    this.link.socket.startTLS({ ...tls, servername: tls.servername || this.plan.url.hostname });
  }
  respond({ isOld, status, statusText, fields, location, isAlone }) {
    const { plan } = this;
    const [lengths, framing, connection] = ["content-length", "transfer-encoding", "connection"].map(key =>
      tokensIn(fields.get(key)),
    );
    if (lengths.some(other => +other !== +lengths[0])) throw this.error("InvalidContentLength");
    const isChunked = (this.isChunked = framing.at(-1) === "chunked");
    if (framing.slice(0, framing.length - isChunked).some(name => !CODINGS[name] && name !== "identity"))
      throw this.error("UnsupportedTransferEncoding");
    const [isEmpty, isHead] = [status === 204 || status === 304, plan.method === "HEAD"];
    this.left = isEmpty || isHead ? 0 : isChunked || !lengths.length ? Infinity : +lengths[0];
    const isDoubtful =
      (status === 204 && lengths[0] > 0) ||
      (fields.map.has("transfer-encoding") && !isHead && (isEmpty || lengths.length || isOld));
    const needsWord = isOld || (!isEmpty && !isChunked && !lengths.length);
    const closes =
      isDoubtful || status === 407 || connection.includes("close") || (needsWord && !connection.includes("keep-alive"));
    const offered = 1e3 * (/\btimeout *= *(\d+)/i.exec(fields.get("keep-alive"))?.[1] ?? Infinity);
    const isLast = tokensIn(plan.fields.get("connection")).includes("close");
    this.lifetime =
      closes || isLast || !plan.keepsAlive ? 0 : Math.min(Math.max(offered - 2e3, offered / 2), plan.pool.lifetime);

    if ([301, 302, 303, 307, 308].includes(status)) {
      if (plan.redirect === "error") throw this.error("UnexpectedRedirect");
      if (plan.redirect === "follow" && location) return this.follow(status, location, !this.left && isAlone);
    }
    this.stage = !this.left ? DONE : isChunked ? SIZE_LINE : DATA;
    const codings = plan.decompresses
      ? tokensIn(fields.get("content-encoding")).filter(name => name !== "identity")
      : [];
    this.coding = codings.length === 1 && CODINGS[codings[0]];
    if (this.room && this.isSent) leaveRoom(this.room);
    this.content = this.room = plan.body = undefined;
    this.source = new Source(
      async () => this.deliver(),
      async reason => this.fail(reason, true),
      0,
    ).start();
    if (this.coding) this.source.decoded = codings[0].replace("x-", "");
    this.source.onRelease = () => this.link?.socket.hold(!!this.upload);
    const facts = { status, statusText, url: plan.url.href, redirected: !!this.firstURL };
    const hasBody = !isEmpty && !isHead && status !== 205;
    this.result = this.result.resolve(responseOf(facts, fields, hasBody ? streamOf(this.source) : undefined));
    this.endTurn();
  }
  follow(status, location, isClean) {
    const { plan } = this;
    if (plan.streams && status !== 303)
      throw new TypeError("Request body is a ReadableStream and cannot be replayed for this redirect");
    const url = URL.parse(Buffer.from(location, "latin1").toString(), plan.url.href);
    if (!url || !/^https?:$/.test(url.protocol))
      throw this.error(url ? "UnsupportedRedirectProtocol" : "RedirectURLInvalid");
    const drop = (...names) => names.forEach(name => (plan.fields.remove(name.toLowerCase()), delete this.added[name]));
    if (status === 303 ? plan.method !== "GET" && plan.method !== "HEAD" : status < 303 && plan.method === "POST") {
      [plan.method, plan.streams, this.content] = ["GET", false];
      drop("Content-Encoding", "Content-Language", "Content-Location", "Content-Type");
    }
    if (url.origin !== plan.url.origin)
      (drop("Authorization", "Proxy-Authorization", "Cookie", "Host"), (plan.unix = undefined));
    if (!plan.redirectsLeft--) throw this.error("TooManyRedirects");
    [url.hash, plan.url, this.firstURL] = ["", url, this.firstURL ?? plan.url];
    // The server may be about to close it, and not every request can be sent twice.
    this.release(isClean && isIdempotent(plan.method));
    this.connect(true);
  }
  readData(bytes, at) {
    const count = Math.min(this.left, bytes.length - at);
    if (count < 256 && this.isChunked && at + count + 8 < bytes.length) return this.readShortChunks(bytes, at);
    this.unread.push(count === bytes.length ? bytes : $sys.copyOfBytes(bytes, at, at + count));
    this.unreadSize += count;
    if (!(this.left -= count)) this.stage = this.isChunked ? END_OF_CHUNK : DONE;
    return at + count;
  }
  /** The rest of a chunk, and those behind it that are whole and have a size of one or two digits. They are moved together. */
  readShortChunks(bytes, from) {
    const length = bytes.length | 0;
    let at = (from + this.left) | 0,
      end = at;
    while (at + 6 < length && bytes[at] === 13 && bytes[at + 1] === 10) {
      let size = digitOf(bytes[at + 2] | 0),
        next = (at + 5) | 0;
      if (bytes[at + 3] !== 13) ((size = (size << 4) | digitOf(bytes[at + 3] | 0)), (next = (at + 6) | 0));
      if (size <= 0 || next + size > length || bytes[next - 2] !== 13 || bytes[next - 1] !== 10) break;
      at = (next + size) | 0;
      if (size > 8) bytes.copyWithin(end, next, at);
      else for (let n = 0; n < size; n++) bytes[end + n] = bytes[next + n];
      end = (end + size) | 0;
    }
    this.unread.push($sys.copyOfBytes(bytes, from, end));
    this.unreadSize += end - from;
    return ((this.left = 0), (this.stage = END_OF_CHUNK), at);
  }
  /** The end of a chunk, or a short size that has no extension. Returns 0 for anything else. */
  readUsualLine(bytes, from) {
    if (this.text) return 0;
    let at = from,
      size = 0;
    if (this.stage === SIZE_LINE)
      for (; at < from + 7; at++) {
        const digit = digitOf(bytes[at] | 0);
        if (digit < 0) break;
        size = (size << 4) | digit;
      }
    if (bytes[at] !== 13 || bytes[at + 1] !== 10 || (!size && this.stage !== END_OF_CHUNK)) return 0;
    this.left = size;
    return ((this.stage = size ? DATA : SIZE_LINE), at + 2);
  }
  readLine(bytes, at) {
    const end = bytes.indexOf(10, at) + 1;
    const line = this.text + bytes.toString("latin1", at, end || bytes.length);
    if (line.length > 65536 || (this.stage === END_OF_CHUNK && !"\r\n".startsWith(line)))
      throw this.error("InvalidHTTPResponse");
    if (!end && this.stage === SIZE_LINE && !/^[\da-f]+(;[\t -~\x80-\xff]*)?\r?$/i.test(line.slice(0, 64)))
      throw this.error("InvalidHTTPResponse");
    if ((this.text = end ? "" : line)) return bytes.length;
    if (this.stage === TRAILER) {
      const isField = /^[\w!#$%&'*+.^\x60|~-]+:[\t -~\x80-\xff]*\r\n/.test(line) && (this.left += line.length) <= 65536;
      if (!isField) [this.stage, this.lifetime] = [DONE, line === "\r\n" ? this.lifetime : 0];
    } else if (this.stage === END_OF_CHUNK && line === "\r\n") this.stage = SIZE_LINE;
    else if (
      this.stage === SIZE_LINE &&
      line.length <= 16387 &&
      /^0{0,3}[\da-fA-F]{1,13}(;(?=[\t -~\x80-\xff]*\r\n)[^"]*("([^"\\]|\\.)*"[^"]*)*)?\r\n/.test(line)
    )
      this.stage = (this.left = parseInt(line, 16)) ? DATA : TRAILER;
    else throw this.error("InvalidHTTPResponse");
    return end;
  }
  /** Gives a waiting reader all that has arrived. */
  deliver() {
    const { source, link } = this;
    if (this.stage === DONE && source.accepts() && this.plan.signal?.aborted) return this.abort();
    try {
      while (source.lock?.requests.length && (this.unreadSize || this.decoder?.hasMore)) {
        let bytes;
        if (!this.decoder?.hasMore) ((bytes = joinBytes(this.unread)), (this.unread = []), (this.unreadSize = 0));
        if (this.coding) {
          this.decoder ??= new (require("./compression").Decompressor)(this.coding);
          bytes = this.decoder.push(bytes, MAX_CHUNK);
        }
        if (bytes.length) source.enqueue(bytes);
      }
    } catch {
      return this.fail(this.decodingError(), true);
    }
    if (link?.user === this) link.socket.hold(!!source.lock || !!this.upload);
    if (this.unreadSize || this.decoder?.hasMore || !source.accepts()) return;
    if (this.stage === DONE) {
      if (this.failure) return this.fail(this.failure.error, true);
      if (this.isCutShort && this.decoder?.isFinished === false) return this.fail(this.error("ECONNRESET"), true);
      return (this.decoder?.close(), source.close());
    }
    if (link?.missed) this.wake();
  }
  watchTime() {
    const expire = () => this.fail(new (require("./signals").DOMException)("The operation timed out.", "TimeoutError"));
    if (this.plan.timeout) this.timer = setTimeout(expire, this.plan.timeout).unref();
  }
  decodingError() {
    return this.error({ br: "BrotliDecompressionError", zstd: "ZstdDecompressionError" }[this.coding] ?? "ZlibError");
  }

  // Ending

  close(cause) {
    const { stage, plan } = this;
    if (stage === HEAD && this.isReused && !plan.streams && isIdempotent(plan.method))
      return (this.release(false), this.connect(false));
    if (cause?.code === "EPROTO") throw this.error("EPROTO");
    this.isCutShort = stage === TRAILER || (stage === DATA && (!!cause || !this.isSent));
    if (stage === TRAILER || (stage === DATA && this.left === Infinity)) return (this.finish(false), this.deliver());
    const { code, message } = cause ?? {};
    if (cause?.stage === "lookup") {
      const { hostname } = this.proxy ?? plan.url;
      throw this.error(code, `getaddrinfo ${code} ${hostname}`, {
        syscall: "getaddrinfo",
        hostname,
        errno: code === "EAI_AGAIN" ? -3001 : -3008,
      });
    }
    if (cause?.stage === "connect") {
      const text =
        plan.unix || code === "EACCES"
          ? "Was there a typo in the url or port?"
          : "Unable to connect. Is the computer able to access the url?";
      throw this.error(code, `${code}: ${text}`, { syscall: "connect" });
    }
    if (cause?.stage !== "tls" || cause.syscall || code === "ECONNRESET") throw this.error("ECONNRESET");
    if (code === "ERR_TLS_CERT_ALTNAME_INVALID") throw this.error(code);
    if (!code || /^(ERR_|E[A-Z]+$)/.test(code)) throw this.error("EPROTO");
    throw Object.assign(this.error(code, message), { cause: this.error(code, message, undefined, Error) });
  }
  release(isClean, reason) {
    const { link, upload } = this;
    this.link = this.upload = this.isReading = undefined;
    isClean && this.isSent && this.lifetime ? link?.rest(this.plan.pool, this.lifetime) : link?.close();
    upload?.source.cancel(reason).catch(nothing);
  }
  finish(isClean, reason) {
    this.stage = DONE;
    (clearTimeout(this.timer), this.plan.signal?.removeEventListener("abort", this.abort));
    (this.release(isClean, reason), this.endTurn());
  }
  /** Unless it is urgent, the reader first gets what has arrived. */
  fail(error, isUrgent) {
    this.failure = { error };
    this.finish(false, error);
    if (!this.source) return this.result.reject(error);
    if (!isUrgent) return this.deliver();
    this.unreadSize = this.unread.length = 0;
    this.decoder = this.decoder?.close();
    this.source.fail(error);
  }
}

module.exports = { exchange: plan => new Exchange(plan).result.promise };
