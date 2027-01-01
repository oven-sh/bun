// A request of fetch over HTTP/1.1, with its redirects. It follows src/http/lib.rs.

const { joinOwned, joinShort, nothing } = require("./interfaces");
const { Fields, headersOf, nameOf, trimmed } = require("./headers");
const { Source, Deferred, DONE: SETTLED, react } = require("./readable");
const { NATIVE_STREAM, DECODED_FROM } = require("./contents");
const { NO_BODY, Body, classOfOrigin } = require("./body");
const { receivedResponse, knownMethod } = require("./bodies");
const { connect } = require("./sockets");
const {
  credentialsOf,
  linesOf,
  missingLines,
  connectRequest,
  cannotStartHead,
  parseHead,
  isExempt,
  parseURL,
} = require("./heads");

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
const AGENT = `User-Agent: ${$data.userAgent}\r\n`;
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
/** Some servers send it twice. */
const isLastChunk = (bytes, at) => bytes.length - at === 5 && bytes.toString("latin1", at) === "0\r\n\r\n";
const isZlib = encoding => encoding === "gzip" || encoding === "deflate";
const isIdempotent = method => ["GET", "HEAD", "PUT", "DELETE", "OPTIONS", "TRACE", "QUERY"].includes(method);
const expectsBody = method => method !== "GET" && method !== "HEAD" && method !== "TRACE" && !!knownMethod(method);
const portOf = url => +url.port || (url.port ? 0 : url.protocol === "https:" ? 443 : 80);
/** As in Bun, it starts with one slash, even if a base that ends with one was joined to a path. */
function targetOf({ href }) {
  let at = href.indexOf("/", 8);
  while (href[at + 1] === "/") at++;
  return href.slice(at);
}
const NO_TOKENS = [];
/** Only to be read. */
function tokensIn(value) {
  if (!value) return NO_TOKENS;
  return value.includes(",") ? value.toLowerCase().split(",").map(trimmed).filter(Boolean) : [value.toLowerCase()];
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

const LEAST_SHARED = 2 ** 14;
/** By the length of its bytes, a weak set with the last exchange that has encoded a long text. */
const lastOfLength = new Map();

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

const inBackground = (f, time) => $prelude.afterInBackground(f, Math.ceil(time), false);
/** A connection, and the handlers of its events. */
class Link {
  user;
  pool;
  /** What arrives while a body waits for its reader. */
  missed;
  /** The Trace of an exchange that goes on when more arrives. */
  dozer;
  /** How many sweeps there have been since the body was last read. */
  sweeps = 0;
  hasTurn = false;
  /** A WeakRef of the exchange, if Bun might have all of its body. */
  laggard;
  /** When its request or its rest ends, and when the timer looks at that. Most requests leave the timer as it is. */
  #until = Infinity;
  #alarm = Infinity;
  #timer;
  /** The time that it was last allowed. That starts again whenever output leaves. */
  #allowed = 0;
  /** The end of its rest by the wall clock. The other one misses the time in which the machine sleeps. */
  #lastDate = Infinity;
  /** Input and an end that have come during a blocking call, and those that would pass them. */
  #deferred = [];
  constructor(key, context, options) {
    [this.key, this.context, this.isUnix] = [key, context, !!options.path];
    const pass = name => value => {
      const needsTask = name === "close" || (name === "data" && this.user?.stage !== TUNNEL);
      if (!needsTask || !(isBlocked || this.#deferred.length)) return this.#hear(name, value);
      this.#deferred.push([name, value]);
      $prelude.soon(() => this.#hear(...this.#deferred.shift()));
    };
    const delaysEnd = size => !this.#deferred.length && (this.user ?? this.dozer?.exchange)?.delaysEnd?.(size);
    const handlers = { open: pass("open"), data: pass("data"), drain: pass("drain"), close: pass("close"), delaysEnd };
    if (links.size >= CROWD && --untilCount <= 0) countNeglected();
    this.socket = connect(options, handlers, true);
    links.add(this);
  }
  #hear(name, value) {
    if (this.dozer) this.lookAtDozer();
    if (this.user) ($prelude.noteTask(), this.user.hear(name, value));
    else if (this.missed) (this.missed.push([name, value]), this.dozer?.exchange?.wake());
    else if (name !== "data" || !isLastChunk(value, 0)) this.close();
  }
  /** Returns whether its exchange has been collected. It runs no code of the program. */
  lookAtDozer() {
    const { dozer } = this;
    if (!dozer || dozer.exchange) return false;
    this.dozer = undefined;
    const canFinish = dozer.state && !this.socket.isClosed && !this.missed.length && !dozer.isWatched;
    canFinish ? new Remains(dozer).takeLink() : dozer.cut();
    return (hasDropped = true);
  }
  /** From now on. Zero is no limit. */
  allow(time, left = time) {
    this.#allowed = time;
    this.#until = time ? $prelude.clock(1) + left : Infinity;
    if (this.#until >= this.#alarm) return;
    clearTimeout(this.#timer);
    [this.#timer, this.#alarm] = [inBackground(() => this.#checkTime(), left), this.#until];
  }
  #checkTime() {
    const left = Math.max(this.#until, this.socket.sentAt + this.#allowed) - $prelude.clock(1);
    this.#alarm = Infinity;
    if (left > 0) return this.allow(this.#allowed, left);
    this.lookAtDozer() || this.dozer?.exchange?.wake();
    this.user ? this.user.expire() : this.close();
  }
  rest(pool, lifetime) {
    if (this.socket.isClosed || this.#deferred.length || this.dozer) return this.close();
    [this.user, this.pool, this.sweeps, this.laggard] = [undefined, pool, 0, undefined];
    (this.socket.expect(false), offerTurn(this));
    this.allow(lifetime);
    this.#lastDate = $prelude.clock(0) + (lifetime || Infinity);
    if (pool.idle.push(this) <= pool.size) return;
    const alike = pool.idle.filter(link => link.isUnix === this.isUnix);
    if (alike.length > (this.isUnix ? 2 : 1) * pool.size) alike[0].close();
  }
  #leave() {
    this.pool?.idle.splice(this.pool.idle.indexOf(this), 1);
    this.user = this.pool = undefined;
  }
  /** The loop may not have had a turn since the server closed it. */
  revive() {
    const isTooOld = $prelude.clock(1) > this.#until || $prelude.clock(0) > this.#lastDate;
    if (isTooOld || $sys.readSome(this.socket.fd) !== EAGAIN) return void this.close();
    return (this.#leave(), this.socket.expect(true), this);
  }
  close(resets) {
    (this.#leave(), offerTurn(this), clearTimeout(this.#timer), links.delete(this), this.socket.close(resets));
    if (!links.size) (clearTimeout(recount), (sweeper = clearTimeout(sweeper)));
  }
}
const closerOf = link => () => link.close();

/** Connections with the same key can stand in for each other. An array would inherit a "toJSON". */
const keyOf = ({ url, unix }, tls, proxy, proxyLines = "") =>
  !unix && !tls && !proxy
    ? url.origin
    : $prelude.stringify({
        __proto__: null,
        origin: url.origin,
        unix,
        proxy: proxy?.origin,
        proxyLines,
        context: tls?.context.id,
        servername: tls?.servername,
        verifies: tls?.rejectUnauthorized,
        hasOwnCheck: !!tls?.checkServerIdentity,
      });
function proxyFor({ url, unix, proxies }) {
  const named =
    !unix && (proxies.secure || proxies.plain) && (url.protocol === "https:" ? proxies.secure : proxies.plain);
  return named && !isExempt(proxies.exceptions, url, portOf(url)) ? named : undefined;
}
/** Its "checkServerIdentity" returns the error to reject with, if any. */
function withStrictCheck(tls, context) {
  const check = tls.checkServerIdentity;
  function checkServerIdentity(name, certificate) {
    const verdict = ($sys.setContext(context), check(name, certificate));
    return !verdict || ($isObject(verdict) && !(verdict instanceof Promise))
      ? verdict
      : $ERR_INVALID_RETURN_VALUE("undefined or an Error", "tls.checkServerIdentity", verdict);
  }
  return check ? { ...tls, checkServerIdentity } : tls;
}
function preconnect(plan) {
  const { url, pool } = plan;
  const tls = url.protocol === "https:" ? plan.tls() : null;
  if (tls === undefined || proxyFor(plan)) return;
  const key = keyOf(plan, tls);
  const link = new Link(key, tls?.context, { host: url.hostname, port: portOf(url), tls, sessionKey: key });
  const timer = inBackground(closerOf(link), pool.lifetime);
  function hear(event) {
    clearTimeout(timer);
    event === "open" ? link.rest(pool, pool.lifetime) : link.close();
  }
  link.user = { hear: event => event === "drain" || hear(event), doze() {} };
  link.socket.expect(false);
}

/** What a signal and a connection have of an exchange that only its stream keeps. */
class Trace {
  /** For the Remains. */
  state;
  constructor(exchange) {
    const { plan, source, link } = exchange;
    // A WeakRef would keep it for the rest of the turn.
    [this.cell, this.signal, this.link] = [new WeakSet().add(exchange), plan.signal, link];
    /** The program may wait for these without keeping the stream. */
    this.outcomes = [source.ending, source.lock?.closed];
  }
  get exchange() {
    return $prelude.firstKey(this.cell);
  }
  abort = () => {
    const [exchange, { reason }] = [this.exchange, this.signal];
    if (exchange) return exchange.hearAbort();
    (this.outcomes.forEach(outcome => outcome?.settle(() => reason)), this.link.close());
  };
  get isWatched() {
    return this.outcomes.some(outcome => outcome?.isWatched);
  }
  close = () => {
    if (!this.isWatched) this.signal?.removeEventListener("abort", this.abort);
    this.link.close();
  };
  /** As that, but it runs no code of the program. */
  cut() {
    if (this.signal) $prelude.soon(this.close);
    this.link.close();
  }
}
const links = new Set();
// The collection may find that nothing wants a body which is still coming.
$prelude.hooks.loosen = () => links.forEach(link => link.user?.doze());
let hasDropped = false;
/** Returns how many. */
function findDropped() {
  let count = 0;
  return (links.forEach(link => link.lookAtDozer() && count++), count);
}
const hasRemains = link => link.user instanceof Remains;
/** The oldest go first. */
function cutRemains(most, before = Infinity) {
  const all = most > 0 ? [...links].filter(hasRemains).sort((a, b) => a.user.movedAt - b.user.movedAt) : [];
  for (const link of all.slice(0, most)) if (link.user.movedAt < before) link.user.expire();
}
// The connection has to keep an exchange that sends a stream. One whose response has been collected is an orphan, and goes on.
const usersWhere = test => [...links].map(link => link.user).filter(user => user && test(user));
function findWith(collect, senders) {
  const hidden = senders.filter(sender => !sender.isOrphan);
  const cells = hidden.map(sender => sender.hideSource());
  try {
    collect();
  } finally {
    hidden.forEach((sender, n) => sender.restoreSource(cells[n]));
  }
  findDropped();
}
let [hasCutOrphans, searchPaidAt] = [false, 0];
/** The last resort, since Bun may keep their responses through the scope of a closure. Takes a part of them, and returns how many. */
function cutOrphans(part) {
  const [senders, now] = [usersWhere(user => user.mayBeOrphan), $prelude.clock(1)];
  if (senders.length <= CROWD) return 0;
  const orphans = () => senders.filter(sender => sender.isOrphan);
  if (now >= searchPaidAt) {
    const search = collect => 2 * (orphans().length - CROWD) < senders.length && findWith(collect, senders);
    (search(() => $prelude.collectYoung()), search(() => $prelude.releaseUnused(true)));
    if ($prelude.engineLeads()) search(() => ($prelude.engine("collect"), $prelude.releaseUnused(true)));
    if (orphans().length <= CROWD) searchPaidAt = now + 50 * ($prelude.clock(1) - now);
  }
  // Those go first that have stood still, and whose like have piled up.
  const groups = new Map();
  const all = orphans().map(orphan => ({
    orphan,
    group: groups.getOrInsert(orphan.link.key + /^[^\d?]*/.exec(targetOf(orphan.plan.url))[0], { size: 0 }),
    time: now - Math.max(orphan.movedAt, orphan.upload?.wroteAt ?? 0),
  }));
  for (const { group } of all) group.size++;
  const rank = ({ group, time }) => group.size * Math.min(time, FAST_TICK);
  const count = Math.min(Math.max(Math.ceil(part * all.length), CROWD), all.length - CROWD);
  if (count <= 0) return 0;
  for (const { orphan } of all.sort((a, b) => rank(b) - rank(a) || b.time - a.time).slice(0, count)) orphan.cut();
  return ($prelude.hooks.reliefs++, (hasCutOrphans = true), count);
}
/** The first leaves local ports for others. The kernel takes the second for each. */
const [MAX_SENDERS, SIZE_OF_SOCKET] = [2 ** 14, 2 ** 12];
const isShortOfMemory = () => $sys.isShortOfMemory(links.size * SIZE_OF_SOCKET);
let [mostSenders, memoryTimer] = [0];
const [PILE, MEMORY_TICK] = [2 ** 10, 100];
/** So many also make way for whatever else grows. */
function watchMemory() {
  memoryTimer = undefined;
  if (links.size < PILE) return;
  if (isShortOfMemory()) {
    if (usersWhere(user => user.mayBeOrphan).length < PILE) return;
    ($prelude.releaseUnused(true), $sys.releaseMemory());
    if (isShortOfMemory() && !cutOrphans(3 / 4)) return;
  }
  memoryTimer = inBackground(watchMemory, MEMORY_TICK);
}
// Orphans may keep much. Once they have piled up with a good part of the memory, a collection ends each one, as with AOT.
const [LEAST_PILE, ROOM_PER_BYTE] = [3, 8];
/** That lasts until the timer has taken the rest of the pile. */
let [arrivals, sizeBefore, leastGrowth, pileTimer] = [0, Infinity, 0];
/** Before those that were still too few at the latest look. */
let sizeBeforeFew = Infinity;
const collectAll = () => ($prelude.engineLeads() && $prelude.engine("collect"), $prelude.releaseUnused(true));
const isMuch = growth => growth > LEAST_STUCK && $sys.isShortOfMemory(ROOM_PER_BYTE * growth);
const leastOf = (senders, sizeOf) => senders.reduce((least, sender) => Math.min(least, sizeOf(sender)), Infinity);
const [atStart, atHead] = [sender => sender.sizeAtStart, sender => sender.sizeAtHead];
/** An upload goes on behind the head of its response. */
function noteSender(sender) {
  const size = (sender.sizeAtHead = $prelude.heapSize());
  noteBatch(sender);
  const before = Math.min((sizeBefore = Math.min(sizeBefore, size)), sizeBeforeFew);
  const growth = size - before;
  if (++arrivals < LEAST_PILE || growth <= Math.max(leastGrowth, LEAST_STUCK, before / 8)) return;
  leastGrowth = 1.5 * growth;
  if (pileTimer || isMuch(growth)) $prelude.soon(() => endOrphans(!!pileTimer, atHead) && awaitRest());
}
function awaitRest() {
  clearTimeout(pileTimer);
  pileTimer = inBackground(() => ((pileTimer = undefined), endOrphans(true, atHead)), FAST_TICK);
}
/** Returns whether it has ended any. */
function endOrphans(isOfPile, sizeOf) {
  const [senders, least] = [usersWhere(user => user.mayBeOrphan), isOfPile ? 1 : LEAST_PILE];
  if (senders.length < least) {
    // What the pile has kept would hide the growth of the next one.
    if (isOfPile && !pileTimer) $prelude.releaseUnused(true);
    return (([sizeBefore, sizeBeforeFew, leastGrowth] = [Infinity, leastOf(senders, atHead), 0]), false);
  }
  const size = $prelude.heapSize();
  findWith(collectAll, senders);
  const orphans = senders.filter(sender => sender.isOrphan);
  const growth = $prelude.heapSize() - Math.min(sizeBefore, leastOf(orphans, sizeOf));
  if (orphans.length < least || !(isOfPile || isMuch(growth))) {
    // An old one that is wanted must not put off the next look.
    sizeBeforeFew = Math.max(sizeBeforeFew, leastOf(orphans, atHead));
    return ((leastGrowth = Math.min(leastGrowth, 1.5 * (size - Math.min(sizeBefore, sizeBeforeFew)))), false);
  }
  for (const orphan of orphans) orphan.cut();
  return (([sizeBefore, sizeBeforeFew, leastGrowth] = [Infinity, Infinity, 0]), true);
}
// Uploads that begin together are a batch, whose growth comes before the first response. They get a tick to finish, as with AOT.
const [BATCH_TICK, COUNT_TIME] = [10, 100];
let [starts, latestSize, lastOfBatch, batchPaidAt, batch] = [0, 0, 0, 0];
function noteBatch(sender) {
  const { sizeAtStart, sizeAtHead, number } = sender;
  const growth = latestSize - sizeAtStart;
  if (growth > sizeAtStart / 8 && isMuch(growth)) lastOfBatch = starts;
  if (number > lastOfBatch) return void (sender.sizeAtStart = sizeAtHead);
  if (!batch) ((batch = { size: sizeAtHead, growth, countAt: 0, dueAt: 0 }), inBackground(watchBatch, BATCH_TICK));
  // The program may keep the responses until the last has come.
  const now = $prelude.clock(1);
  [batch.growth, batch.countAt, batch.dueAt] = [Math.max(batch.growth, growth), now + COUNT_TIME, now + FAST_TICK];
}
function watchBatch() {
  if (isDoneWithBatch($prelude.clock(1), $prelude.heapSize())) batch = undefined;
  else inBackground(watchBatch, Math.max(BATCH_TICK, batchPaidAt - $prelude.clock(1)));
}
function isDoneWithBatch(now, size) {
  const [isDue, needsRoom] = [now >= batch.dueAt, isMuch((size - batch.size) / 2)];
  if (now < batchPaidAt || !(isDue || needsRoom || now >= batch.countAt)) return false;
  const senders = usersWhere(user => user.mayBeOrphan);
  if (senders.length < LEAST_PILE) return true;
  batch.countAt = now + COUNT_TIME;
  // Sudden growth would come between two ticks. So a large batch waits no longer, if a collection is cheap.
  const isLarge = batch.growth / 4 > size - $prelude.sizeOfBuffers() && isMuch(batch.growth / 4);
  if (!isDue && !needsRoom && !isLarge && !pileTimer) return false;
  if (endOrphans(false, atStart)) return (awaitRest(), true);
  [batch.size, batch.growth, batchPaidAt] = [size, 0, now + 50 * ($prelude.clock(1) - now)];
  return isDue;
}
/** What their streams keep is unknown. So a few are not to blame for a shortage, unless their number still grows. */
function limitSenders(count) {
  if (count >= PILE) memoryTimer ??= inBackground(watchMemory, MEMORY_TICK);
  if (count >= CROWD) untilCount = Math.min(untilCount, CROWD / 4 + (count >> 4) + (links.size - count));
  if (count <= CROWD || (count < MAX_SENDERS && !isShortOfMemory())) mostSenders = count;
  if (count <= mostSenders) return;
  const cut = cutOrphans(1 / 2);
  if (!cut) mostSenders = count + count / 16;
  else if (cut > 2 * CROWD) mostSenders = count - cut / 2;
}
/** Of those that may be orphans, after the latest search. */
let wantedBytes = 0;
/** Frees what has arrived for orphans. */
function lighten(senders) {
  for (const { isOrphan, unread } of senders) if (isOrphan) unread.length = 0;
  const weigh = () => senders.reduce((sum, { isOrphan, unreadSize }) => sum + (isOrphan ? 0 : unreadSize), 0);
  wantedBytes = Math.min(wantedBytes, weigh());
  const least = LEAST_STUCK + ($prelude.heapSize() - $prelude.sizeOfBuffers()) / 4;
  if (weigh() < least + 2 * wantedBytes) return;
  findWith(() => $prelude.collectYoung(), senders);
  if (weigh() > 4 * least - 3 * LEAST_STUCK) findWith(() => $prelude.releaseUnused(true), senders);
  wantedBytes = weigh();
}
const { afterCollection, afterDemandedCollection, closeAbandoned } = $prelude.hooks;
$prelude.hooks.afterCollection = () => (afterCollection?.(), findDropped());
$prelude.hooks.afterDemandedCollection = () => (afterDemandedCollection?.(), findDropped(), cutRemains(Infinity));

// Bun's thread sends requests while the program waits for a child or sleeps. Here such a call has to do that, and a response waits in the kernel.

/** No code of the program may run. */
let isBlocked = false;
const [MIN_LAG, MAX_LAG, MAX_PAUSE] = [10, 1000, 100];
/** Returns the longest time for which one of them could have gone on, and how long the next call can wait. */
function advanceLinks() {
  const context = $sys.context();
  let [lag, pause] = [0, Infinity];
  if (isBlocked) return [lag, pause];
  try {
    isBlocked = true;
    links.forEach(link => {
      if (!link.user?.canSendAlone) return;
      const time = $prelude.clock(1) - link.socket.since;
      const hasAdvanced = link.socket.advance(link.user.stage === TUNNEL);
      if (hasAdvanced === undefined) return;
      if (hasAdvanced || link.user.upload?.sendFile()) [lag, pause] = [Math.max(lag, time), 0];
      else pause = Math.min(pause, Math.ceil(time / 16), MAX_PAUSE);
    });
  } finally {
    ((isBlocked = false), $sys.setContext(context));
  }
  return [lag, pause];
}
/** Sleeps for as much of that time as there is something to send. Returns the rest. */
function sendDuring(time) {
  const end = $prelude.clock(1) + time;
  for (let pause; time > 0 && (pause = advanceLinks()[1]) < Infinity; time = end - $prelude.clock(1))
    if (pause) $sys.sleepFor(Math.min(pause, time));
  return Math.max(time, 0);
}
$prelude.hooks.requests = {
  advance: () => advanceLinks()[1],
  sendDuring,
  /** Before an exit, for those that would have left while the program computed. */
  catchUp() {
    let isLate = false;
    links.forEach(({ socket }) => (isLate ||= !socket.isOpen && $prelude.clock(1) > socket.since + MIN_LAG));
    if (isLate) sendDuring(Math.min(advanceLinks()[0], MAX_LAG));
  },
};

/** An upload behind an unread response keeps the process alive for so long after its latest progress. */
const STALL_TIME = 500;
/** Bun takes about that much longer from an early response to its exit, and its server reads on meanwhile. */
const EXIT_TIME = 2;
/** Behind an untouched one, it does for so many ticks without progress. Bun does not wait at all. */
const MAX_STILL_TICKS = 5;
let stillTimer;
const watchStill = () => (stillTimer ??= inBackground(countStill, FAST_TICK));
function countStill() {
  stillTimer = undefined;
  links.forEach(link => (link.user ?? link.dozer?.exchange)?.countStill?.());
  countLonely();
}
let lonelyTicks = 0;
/** Bun exits when it has nothing to wait for but room for such streams. This does at the fifth tick that finds it so. */
function countLonely() {
  const senders = usersWhere(user => user.isUntouched && user.streams && user.upload && !user.load.isRelayed);
  const waiting = senders.filter(({ upload }) => upload.isFull);
  for (const sender of senders) sender.setLonely(true);
  const isAlone =
    waiting.length > 0 && !$prelude.isHeld() && !($prelude.engineLeads() && $prelude.engine("isLoopAlive"));
  for (const sender of senders) sender.setLonely(false);
  if (isAlone && ++lonelyTicks >= MAX_STILL_TICKS) for (const sender of waiting) sender.setLonely(true);
}
const SWEEP_TIME = 5000;
let sweeper;
/** A busy program may never get to such a collection by itself. The longer a body stays unread, the rarer these are. */
function sweep() {
  const neglected = [...links].filter(link => link.missed || link.user?.isNeglected);
  const start = $prelude.clock(1);
  if (neglected.map(link => ++link.sweeps).some(n => n > 1 && !(n & (n - 1)))) $prelude.collect();
  // Bun may have read those to their ends, or collected their readers.
  for (const link of neglected) if (link.sweeps > 2) offerTurn(link);
  const time = Math.max(SWEEP_TIME, 200 * ($prelude.clock(1) - start));
  sweeper = neglected.length ? inBackground(sweep, time) : undefined;
}

// A program may drop responses faster than that. New connections look for them, first with a young collection.
const [CROWD, LEAST_STUCK, WEIGHT_OF_LINK, SMALL_HEAP, MAX_REMAINS] = [16, 2 ** 22, 2 ** 14, 2 ** 24, 2 ** 13];
/** Bun cuts a dropped response when it collects. Its timer starts with the first period, and may change to the second after that long. */
const [FAST_TICK, SLOW_TICK] = [1000, 30000];
/** How long one may go on that is dropped at that time. */
const graceAt = time => (time + 2 * FAST_TICK < SLOW_TICK ? FAST_TICK : SLOW_TICK);
/** But only so many of them for longer than that, and for so many more reads. */
const [MAX_OLD_REMAINS, SHORT_GRACE, LATE_READS] = [2 ** 10, 2 * SWEEP_TIME, 4];
let [untilCount, lastCount, crowdedSince, survivors] = [0, 0, 0, 0];
/** So many unread bytes do not wait for a tick. It grows while none of them were dropped. */
let mostStuck = LEAST_STUCK;
const mayBeDropped = link => link.dozer || link.user?.isIdle?.(STALL_TIME);
/** An upload has no Remains, so it must have stood still for that time. */
const loosen = time => links.forEach(link => link.user?.isIdle?.(time) && link.user.doze(true));
let recount;
function countNeglected(isRecount) {
  let [count, stuck, ofUploads, remains, senders] = [0, 0, 0, 0, 0];
  links.forEach(link => {
    link.lookAtDozer();
    const { user } = link;
    if (hasRemains(link)) return void remains++;
    if (user?.mayBeOrphan) return void senders++;
    if (!mayBeDropped(link) && !user?.isNeglected) return;
    count++;
    if (user) user.isSent ? (stuck += user.unreadSize) : (ofUploads += user.unreadSize + user.unsent / 16);
  });
  const now = $prelude.clock(1);
  // It may be another crowd.
  if (count + remains < CROWD || 2 * count < lastCount || !crowdedSince) crowdedSince = now;
  [untilCount, lastCount, survivors] = [CROWD + (links.size >> 4), count, Math.min(survivors, count)];
  cutRemains(remains - MAX_OLD_REMAINS, now - SHORT_GRACE);
  cutRemains(remains > MAX_REMAINS ? [...links].filter(hasRemains).length - MAX_REMAINS : 0);
  if (senders) (lighten(usersWhere(user => user.mayBeOrphan)), limitSenders(senders));
  if (2 * (count + remains + senders) < CROWD || keepReserve(senders) || !count) return;
  // No more connections may follow.
  if (!isRecount && count >= CROWD)
    (clearTimeout(recount), (recount = inBackground(() => countNeglected(true), 1.1 * FAST_TICK)));
  const size = $prelude.heapSize() - $prelude.sizeOfBuffers();
  // Bun would have collected by now.
  if (ofUploads > Math.max(2 * mostStuck, size / 6)) ($prelude.hooks.loosen(), loosen(STALL_TIME));
  else if (now > crowdedSince + FAST_TICK) (loosen(Math.min(graceAt(now), SHORT_GRACE)), (crowdedSince = now));
  else if (stuck > mostStuck)
    links.forEach(({ user }) => user?.isSent && user.unreadSize > WEIGHT_OF_LINK && user.doze());
  else return;
  count -= ($prelude.collectYoung(), findDropped());
  // The larger the heap, the more of them have to pay for a full collection.
  if ((count - 2 * survivors) * WEIGHT_OF_LINK > $prelude.heapSize() - $prelude.sizeOfBuffers())
    survivors = count -= ($prelude.releaseUnused(true), findDropped());
  if (count < lastCount) mostStuck = LEAST_STUCK;
  else if (stuck + ofUploads > mostStuck) mostStuck = Math.min(2 * mostStuck, 8 * LEAST_STUCK);
  lastCount = Math.max(count, 0);
}
const LEAST_RESERVE = 4;
/** Not all that opens a descriptor can try again. Returns whether it has closed any. */
function keepReserve(senders) {
  const reserve = CROWD + (links.size >> 6);
  const free = $sys.countFreeDescriptors(reserve + 3 * untilCount, 1024 + 4 * links.size);
  // An upload takes two, and so does a server that passes a request on.
  untilCount = Math.max(Math.ceil((free - reserve) / 3), reserve >> 2);
  if (free >= reserve) return false;
  // A large program that keeps them all pays for no full collection.
  if (nearLimit(CROWD + (links.size >> 1), hasDropped || $prelude.heapSize() < SMALL_HEAP)) return true;
  if (senders <= CROWD) return false;
  // They may all fit, but the lookup of a name needs a few.
  if (hasCutOrphans || free <= LEAST_RESERVE) return cutOrphans(1 / 4) > 0;
  return ((untilCount = Math.min(untilCount, free - LEAST_RESERVE)), false);
}
/** Its result closes about so many links, and returns whether there was any. A program may keep them all, so time has to pay for a search in vain. */
function newSearch() {
  let paidAt = 0;
  function search(isThorough) {
    const start = $prelude.clock(1);
    if (start < paidAt) return;
    ($prelude.hooks.loosen(), loosen(STALL_TIME));
    if (isThorough) links.forEach(link => link.user?.dozeIfUnread?.());
    const enough = Math.min([...links].filter(link => link.dozer).length / 2, CROWD);
    if (!enough) return;
    let found = ($prelude.collectYoung(), findDropped());
    if (found < enough && isThorough) found += ($prelude.releaseUnused(true), findDropped());
    if (found < enough && isThorough && $prelude.engineLeads())
      found += ($prelude.engine("collect"), $prelude.releaseUnused(true), findDropped());
    if (found < enough && (isThorough || !found)) paidAt = start + 50 * ($prelude.clock(1) - start);
  }
  return (count, isThorough) => {
    const before = links.size;
    const cut = () => (cutRemains(count - before + links.size), links.size < before);
    return (findDropped(), cut() || (search(isThorough), cut())) && !!++$prelude.hooks.reliefs;
  };
}
const [nearLimit, atLimit] = [newSearch(), newSearch()];
const relieve = () => atLimit(Infinity, true) || cutOrphans(1 / 4) > 0;
$prelude.hooks.reliefs = 0;
$prelude.hooks.closeAbandoned = isRareCall => closeAbandoned?.(isRareCall) || relieve();

/** As in Bun, a request has a turn until its response, and then its link has one from a read of the body until the reader lets go. */
let waiting = 0;
const queued = [];
function startQueued() {
  while (queued.length && waiting < MAX_WAITING) queued.shift().hear("start");
}
function takeTurn(holder) {
  if (holder && !holder.hasTurn) (waiting++, (holder.hasTurn = true));
}
/** If the program reads at once, no other starts. */
function offerTurn(holder) {
  if (!holder?.hasTurn) return;
  (waiting--, (holder.hasTurn = false));
  if (queued.length) $prelude.soon(startQueued);
}
const [LEAST_STALL, MAX_AHEAD, MAX_READS_AHEAD] = [100, 2 ** 20, 64];
/** With more than that to go, Bun mostly pauses before the end. */
const MAX_REST = MAX_UNREAD + 2 ** 16;
/**
 * By chance, Bun gets some bodies of up to that size whole. So many more paused ones take no more memory than it does.
 * Without a length it is fewer, since the others may be read ahead in vain.
 */
const [MAX_LAGGING, MAX_EXCUSED] = [2 ** 21, MAX_WAITING / 2];
let [leastStall, queueTimer] = [LEAST_STALL];
/** If the queue stands still, the readers that have the turns may be garbage. Or Bun, which pauses later, has all of their bodies. */
function watchQueue(time = leastStall) {
  if (queueTimer || !queued.length) return;
  const first = queued[0];
  queueTimer = inBackground(() => {
    queueTimer = undefined;
    if (![...links].some(link => link.hasTurn && link.missed)) return;
    if (queued[0] !== first) return watchQueue();
    const start = $prelude.clock(1);
    $prelude.collect();
    leastStall = Math.max(LEAST_STALL, 20 * ($prelude.clock(1) - start));
    if (time < SWEEP_TIME) watchQueue(2 * Math.max(time, leastStall));
    const laggards = [...links].filter(link => link.laggard && link.missed);
    let excused = laggards.filter(link => !link.hasTurn).length;
    // Bun would be done with their connections, and the program may open a file for each new one.
    const most = $sys.hasFreeDescriptors(2 * MAX_EXCUSED) ? MAX_EXCUSED : 0;
    for (const link of laggards) {
      const exchange = link.hasTurn && link.laggard.deref();
      if (!exchange) continue;
      if (excused < (exchange.hasLength ? most : most / 4)) (excused++, offerTurn(link));
      else exchange.readAhead();
    }
  }, time);
}

const [TUNNEL, HEAD, DATA, SIZE_LINE, END_OF_CHUNK, TRAILER, DONE] = [0, 1, 2, 3, 4, 5, 6];
let watchesBodies = false;
/** The feed of the stream of a response. */
class Download {
  /** Only the reader gets them. */
  ownsChunks = true;
  /** So that what has only the feed keeps it while it is hidden. */
  source;
  #exchange;
  constructor(exchange) {
    this.#exchange = exchange;
  }
  open(source) {
    (this.noteUse(), source.start());
  }
  cancel(reason) {
    this.#exchange.fail(reason, true);
  }
  noteUse() {
    const exchange = this.#exchange;
    if (!exchange.isUntouched) return;
    exchange.isUntouched = false;
    if (exchange.isLonely) exchange.setLonely(false);
    if (exchange.upload || exchange.stillTicks) exchange.hold(true);
  }
  get isUntouched() {
    return this.#exchange.isUntouched && !!this.#exchange.link;
  }
  /** The move of its response has made a stream, which the program has not asked for. */
  awaitUseInEngine() {
    const exchange = this.#exchange;
    ((exchange.isUntouched = true), exchange.upload ? exchange.hold(false) : watchStill());
    if (!watchesBodies) ((watchesBodies = true), $prelude.engine("watchBodies"));
  }
  /** A reader would first get what has arrived. */
  showFailure() {
    this.#exchange.lookAhead();
    const { failure, plan } = this.#exchange;
    if (failure || plan.signal?.aborted) this.cancel(failure ? failure.error : plan.signal.reason);
  }
  /** Bun moves what it has decoded to the stream, and reads on. */
  noteStream() {
    const exchange = this.#exchange;
    exchange.receivedBeforeStream = exchange.received;
    if (exchange.hasDelayedEnd && (exchange.lookAhead(), exchange.link?.missed)) exchange.wake();
  }
  /** After a clone, or a reader that has left without a read, Bun may read on. */
  stopDelayingEnd() {
    const [exchange, context] = [this.#exchange, $sys.context()];
    exchange.mayDelayEnd = false;
    if (!exchange.hasDelayedEnd || !exchange.link) return;
    if (exchange.link.missed) exchange.wake();
    (exchange.link?.socket.onEnd(), $sys.setContext(context));
  }
  /** In Bun, the signal can then only stop the connection. */
  noteWrite() {
    const exchange = this.#exchange;
    exchange.isWritten = true;
    if (!exchange.hasLength && exchange.plan.signal?.aborted === false) exchange.link?.socket.markInput();
  }
  get sizeHint() {
    const { received, left, isChunked } = this.#exchange;
    return received + (isChunked || left === Infinity ? 0 : left);
  }
  lift() {
    const { stage, failure, coding, plan, unread } = this.#exchange;
    if (stage !== DONE || failure || plan.signal?.aborted || (coding && !this.#exchange.decodeAhead())) return;
    this.#exchange.unreadSize = 0;
    return unread.length === 1 ? unread.pop() : joinOwned(unread.splice(0));
  }
}
class Exchange {
  result = new Deferred();
  context = $sys.context();
  link;
  stage = HEAD;
  /** An incomplete head or line. */
  text = "";
  /** Of the body, as it was sent. */
  unread = [];
  unreadSize = 0;
  maxUnread = MAX_UNREAD;
  received = 0;
  receivedBeforeStream = -1;
  mayDelayEnd = true;
  source;
  decoder;
  /** Whether its latest piece came of the same input as the one before. */
  hadMore;
  /** What was decoded before a reader asked for it. */
  firstPiece;
  failure;
  /** What has the content, if that is for "leaveRoom". */
  room;
  /** The body of the request, if it is a stream or a large file, and the Sink that is sending it. */
  load;
  upload;
  stallTimer;
  lingerTimer;
  /** When the response has begun, or the upload behind it has last made progress, and what the socket had of that. */
  movedAt;
  unsent = 0;
  /** After a redirect. */
  firstURL;
  // All have the same shape, however far they have got.
  added;
  coding;
  isChunked;
  left;
  lifetime;
  trace;
  isSent;
  isReused;
  isPaused;
  isCutShort;
  isOrphan;
  /** Among those that send a stream. The sizes are of the heap. */
  number;
  sizeAtStart;
  sizeAtHead;
  /** Whether it sends a stream or a file, and nothing has asked for the body of its response. */
  isUntouched;
  hasDelayedEnd;
  /** See "countLonely". */
  isLonely = false;
  /** For how long the socket has had that many bytes to send. */
  stillTicks = 0;
  stillSize = 0;
  hasBody;
  hasTurn;
  isQueued;
  /** Whether the handshake calls a function of the program. */
  callsCheck;
  proxy;
  proxyLines;
  /** See "noteWrite" and "takeRest". */
  isWritten;
  isTakingRest;
  abort = () => this.hearAbort();

  /** Remains have no plan. */
  constructor(plan) {
    if (!plan) return;
    const { url, fields, load, signal, compression } = (this.plan = plan);
    this.streams = !!load?.source;
    if (this.streams) [this.number, this.sizeAtStart] = [++starts, (latestSize = $prelude.heapSize())];
    if (load?.source || load?.file) this.load = load;
    if (this.streams) load.isRelayed ||= classOfOrigin(load.source) === Download;
    [this.content, plan.load] = [load?.content];
    if (signal?.aborted) return void this.abort();
    try {
      if (this.streams) load.frameBy(fields, plan.upgrades);
    } catch (error) {
      return void this.fail(error);
    }
    signal?.addEventListener("abort", this.abort, { $kFollows: true });
    const compresses = compression.encoding && this.content?.length && !fields.has("content-encoding");
    const staysText =
      compresses && isZlib(compression.encoding) && compression.level && this.content.length > MAX_INLINE_COMPRESSION;
    if (typeof this.content === "string" && !staysText)
      this.content = compresses ? Buffer.from(this.content) : this.share(this.encode(this.content));
    const [type, Authorization] = [load?.type, credentialsOf(url)];
    if (type || Authorization || compresses)
      this.added = { "Content-Type": type, Authorization, "Content-Encoding": compresses && compression.encoding };
    const length = fields.get("content-length");
    this.claimsEmpty = length !== undefined && (fields.remove("content-length"), /^0+$/.test(length));
    fields.remove("transfer-encoding");
    compresses ? this.compress(compression) : this.hear("turn");
  }
  encode(text) {
    if (text.length <= MAX_CHUNK || text.length > MAX_ENCODED || !text.isWellFormed?.()) return Buffer.from(text);
    // It stops a few bytes before the end.
    const size = Buffer.byteLength(text) + 8;
    const [read, written] = $sys.encodePiece(text, 0, (this.room = takeRoom(size, 3 * size)));
    return read === text.length ? this.room.subarray(0, written) : Buffer.from(text);
  }
  /** Bun does not copy a text, so any number of requests can have the same one. */
  share(bytes) {
    if (bytes.length < LEAST_SHARED) return bytes;
    const known = lastOfLength.get(bytes.length);
    const other = known && $prelude.firstKey(known);
    if (lastOfLength.size > 63) lastOfLength.clear();
    lastOfLength.set(bytes.length, new WeakSet().add(this));
    if (other?.content?.length !== bytes.length || !$prelude.hasBytesAt(bytes, 0, other.content)) return bytes;
    if (this.room) leaveRoom(this.room);
    this.room = other.room = undefined;
    return other.content;
  }
  compress({ encoding, level }) {
    const { content } = this;
    const id =
      encoding === "zstd"
        ? $sys.codecOpen(10, new Int32Array(101).fill(-1).fill(level, 100), content.length)
        : encoding === "br"
          ? $sys.codecOpen(9, new Int32Array([-1, level]), -1)
          : $sys.codecOpen(encoding === "gzip" ? 3 : 1, new Int32Array([15, level, 8, 0]));
    const finish = result => {
      $sys.codecClose(id);
      (this.content = result?.[0]) ? this.hear("turn") : this.fail(this.error("CompressionFailed"));
    };
    // Level 0 is only done in steps, and its output depends on the room for it.
    const room = Math.min(1.01 * content.length + 64, 2 ** 27);
    const inSteps = () => finish([$sys.codecDrain(id, content, isZlib(encoding) ? FINISH : 2, room, 2 ** 29)]);
    // A number says that there is no thread, or that the result has found no room.
    const takeWhole = made => (Array.isArray(made) ? finish(made) : made === -12 ? finish() : inSteps());
    if (typeof content === "string") this.deflate(new Deflation(id, content), finish);
    else if (!level) inSteps();
    else if (content.length <= MAX_INLINE_COMPRESSION) takeWhole($sys.codecWhole(id, content, 2 ** 29));
    else require("./loop").inThread(takeWhole, $sys.codecWhole, id, content, 2 ** 29, true);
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
      this.failInTurn(error, event === "data" && this.coding);
    }
  }
  failInTurn(error, isUrgent) {
    if (!isBlocked) return this.fail(error, isUrgent);
    this.link?.socket.close();
    $prelude.soon(() => this.stage === DONE || this.fail(error));
  }
  error(code, message = MESSAGES[code] && `${code}: ${MESSAGES[code]}`, facts, Class = TypeError) {
    const { origin, href } = (!this.source && this.firstURL) || this.plan.url;
    const path = origin + href.slice(href.indexOf("/", 8));
    return Object.assign(new Class(message ?? `${code} fetching "${path}". ${HINT}`), { code, path }, facts, {
      errno: facts?.errno ?? 0,
    });
  }

  // Sending

  /** Whether there is more to send, and that needs no code of the program. */
  get canSendAlone() {
    return !this.isSent && !this.streams && !this.source && !this.callsCheck;
  }
  turn() {
    if (waiting < MAX_WAITING && !queued.length) return this.start();
    // Those that have the turns may not keep the process alive.
    (queued.push(this), (this.isQueued = true), $prelude.hold(1), watchQueue());
  }
  leaveQueue() {
    if (this.isQueued) ((this.isQueued = false), $prelude.hold(-1));
  }
  start() {
    (this.leaveQueue(), takeTurn(this), this.connect(true));
  }
  endTurn() {
    if (this.hasTurn) (waiting--, (this.hasTurn = false));
    (this.leaveQueue(), startQueued());
  }
  connect(mayReuse) {
    const [{ url, unix, proxies, pool }, { keepsAlive }] = [this.plan, this];
    const isSecure = url.protocol === "https:";
    const proxy = (this.proxy = proxyFor(this.plan));
    const peer = proxy ?? url;
    const hasSecurePeer = proxy ? proxy.protocol === "https:" : isSecure;
    const tls = isSecure || hasSecurePeer ? this.plan.tls() : null;
    if (tls === undefined) throw this.error("FailedToOpenSocket");
    this.callsCheck = !!tls?.checkServerIdentity;
    this.proxyLines = proxy
      ? missingLines(proxies.fields, { "Proxy-Authorization": credentialsOf(proxy) }) + linesOf(proxies.fields)
      : "";
    const key = keyOf(this.plan, tls, proxy, this.proxyLines);
    let link;
    for (let old; mayReuse && keepsAlive && !link && (old = pool.idle.findLast(other => other.key === key));)
      link = old.revive();
    [this.stage, this.text, this.isReused, this.isSent] = [
      proxy && isSecure && !link ? TUNNEL : HEAD,
      "",
      !!link,
      false,
    ];
    const outer = !hasSecurePeer
      ? undefined
      : proxy
        ? { ...tls, servername: "", checkServerIdentity: undefined }
        : withStrictCheck(tls, this.context);
    (this.link =
      link ??
      new Link(key, tls?.context, {
        host: peer.hostname,
        port: portOf(peer),
        path: unix,
        tls: outer,
        sendsProbes: keepsAlive,
        sessionKey: key,
      })).user = this;
    link ? this.open() : this.watchTime();
  }
  open() {
    const [{ url, method, fields, decompresses, proxies }, { keepsAlive }] = [this.plan, this];
    const { content, load, link } = this;
    this.watchTime();
    if (this.stage === TUNNEL)
      return link.socket.write(connectRequest(`${url.hostname}:${portOf(url)}`, proxies.fields, this.proxyLines));
    const first =
      this.proxy && url.protocol === "http:"
        ? `${url.origin}${targetOf(url)} HTTP/1.1\r\nProxy-Connection: Keep-Alive\r\n${this.proxyLines}`
        : `${targetOf(url)} HTTP/1.1\r\n`;
    const length = load
      ? load.size?.toFixed()
      : (this.claimsEmpty || content?.length || expectsBody(method)) && `${content?.length ?? 0}`;
    const usual = (key, line) => (line && !fields.has(key) ? line : "");
    const connection = usual("connection", keepsAlive && "Connection: keep-alive\r\n");
    const [agent, types] = [usual("user-agent", AGENT), usual("accept", "Accept: */*\r\n")];
    const host = usual("host", `Host: ${url.host}\r\n`);
    const codings = usual("accept-encoding", decompresses && "Accept-Encoding: gzip, deflate, br, zstd\r\n");
    const framing = length
      ? `Content-Length: ${length}\r\n`
      : load?.framing
        ? `Transfer-Encoding: ${load.framing}\r\n`
        : "";
    const own = linesOf(fields, this.added);
    const head = Buffer.from(
      `${method} ${first}${own}${connection}${agent}${types}${host}${codings}${framing}\r\n`,
      "latin1",
    );
    [this.isSent, this.hasBody] = [false, !!load || content?.length > 0];
    const isLarge = !!content && content.length >= 16384;
    if (isLarge || load) link.socket.since = $prelude.clock(1);
    const last = !content?.length
      ? head
      : isLarge
        ? (link.socket.write(head), content)
        : Buffer.concat([head, content]);
    const hasRoom = isLarge || load ? link.socket.write(last) : link.socket.post(last);
    if (!load) return hasRoom && this.drain();
    if (!this.plan.upgrades || !this.streams) this.startUpload();
  }
  startUpload() {
    const { load, link } = this;
    const end = hasRoom => {
      this.upload = undefined;
      if (this.isUntouched) this.hold(true);
      if (this.source) load.close();
      if (hasRoom) this.drain();
      if (this.link && this.isPaused) this.pause();
    };
    this.upload = load.sinkTo(link.socket, end, error => this.failInTurn(error));
    this.upload.onFull = () => this.isUntouched && this.hold(true);
    this.upload.beforeEnd = size => this.source && !this.source.lock && this.linger(size);
    this.upload.begin(isBlocked);
  }
  /** Once the process has ended, the kernel answers more of the response with a reset, and the server loses what it has not read. */
  linger(size) {
    if (!(size > 2 ** 16) || !this.link) return;
    // Bun passes a download on in larger chunks, so its server may be far ahead. The end of the response ends the wait.
    const isRelayed = this.load?.isRelayed;
    if (isRelayed || this.link.socket.hasOutput)
      this.lingerTimer = inBackground(nothing, isRelayed ? STALL_TIME : EXIT_TIME).ref();
  }
  drain() {
    (this.watchTime(), this.stallTimer?.refresh());
    if (this.source) this.movedAt = $prelude.clock(1);
    this.stillTicks = 0;
    if (this.upload) (this.upload.resume(), this.isUntouched && this.upload && this.hold(false));
    else if (this.stage !== TUNNEL) this.isSent = true;
    if (this.isSent && this.isUntouched && this.source.mirror) watchStill();
  }

  // Receiving

  data(bytes) {
    if (this.stage > HEAD) this.watchTime();
    const { link, unreadSize } = this;
    let at = 0;
    while (at < bytes.length && this.stage !== DONE && this.link === link)
      at = this.stage <= HEAD ? this.readHead(bytes, at) : this.readBody(bytes, at);
    this.received += this.unreadSize - unreadSize;
    // Nothing tells how large an encoded body is.
    if (this.stage > HEAD && $prelude.engineLeads())
      this.link?.socket.noteBody(this.coding ? Infinity : this.hasLength ? this.left : undefined, this.received);
    if (this.stage === DONE) this.finish(at === bytes.length || isLastChunk(bytes, at));
    else if (this.source) this.movedAt ??= $prelude.clock(1);
    if (this.source) this.deliver();
    // The body could not be decoded.
    if (this.failure && link.pool) link.close();
    if (this.upload && this.coding && this.unreadSize && !this.decoder) this.decodeFirstPiece();
    if (this.link?.user && (this.unreadSize > this.maxUnread || (this.upload && this.decoder?.hasMore))) this.pause();
  }
  /** Until the reader has caught up. The upload goes on meanwhile, since the program may finish that first. */
  pause() {
    const { link } = this;
    if (link.dozer) this.wake();
    ((this.isPaused = true), link.socket.pause(), link.allow(0), link.socket.hold(false));
    // The server may not read on until its response has been read.
    if (this.upload) this.stallTimer ??= inBackground(nothing, STALL_TIME).ref();
    else (this.stopStallTimer(), this.letGo());
  }
  stopStallTimer() {
    this.stallTimer &&= clearTimeout(this.stallTimer);
  }
  /** Keeps the process alive if that is wanted, or there is an upload. Behind an untouched response, a stream that has nothing to send has to see to that itself. */
  hold(isWanted) {
    const { upload, isUntouched } = this;
    const sends = !!upload && (!isUntouched || ((upload.isFull || !this.streams) && this.stillTicks < MAX_STILL_TICKS));
    this.link?.socket.hold(!this.isPaused && (isWanted || sends) && !(this.isLonely && isUntouched && upload));
    if (isUntouched && (isWanted || sends)) watchStill();
  }
  setLonely(isLonely) {
    ((this.isLonely = isLonely), this.hold(false));
    isLonely ? this.stallTimer?.unref() : this.stallTimer?.ref();
  }
  countStill() {
    if (!this.isUntouched || !this.link) return;
    // One with a mirror never dozes, which is when the others let go.
    if (this.isSent)
      return this.source.mirror && (++this.stillTicks < 2 * MAX_STILL_TICKS ? watchStill() : this.hold(false));
    if (this.load.isRelayed) return;
    const { unsent } = this.link.socket;
    if (!unsent || unsent !== this.stillSize) [this.stillSize, this.stillTicks] = [unsent, 0];
    if (!unsent && this.streams) return;
    ++this.stillTicks < MAX_STILL_TICKS ? watchStill() : this.hold(false);
  }
  resume() {
    const { socket } = this.link;
    ((this.isPaused = false), this.stopStallTimer(), socket.hold(true), socket.resume(), this.watchTime());
  }
  /** Only the stream has this now, and the connection is closed if that goes. */
  letGo(dozes) {
    const { link, source } = this;
    if ((dozes || this.plan.signal) && !this.trace) {
      const { signal, abort, outcomes } = (this.trace = new Trace(this));
      signal?.removeEventListener("abort", this.abort);
      signal?.addEventListener("abort", (this.abort = abort), { $kFollows: true });
      source.onLock = () => ((outcomes[1] = source.lock.closed), link.dozer && this.link && this.wake());
    }
    // Many tokens bring on full collections.
    if (dozes) (link.dozer = this.trace).state = this.isSent && !this.isPaused && Remains.stateOf(this);
    else ((this.token = $prelude.whenUnused(this.trace?.close ?? closerOf(link))), link.allow(0));
    [link.user, link.missed] = [undefined, []];
    if (link.hasTurn) this.noteReader();
  }
  noteReader() {
    const { link, left } = this;
    takeTurn(link);
    if (!link?.missed || 2 * waiting < MAX_WAITING) return;
    if (left === Infinity || this.unreadSize + left <= MAX_LAGGING) link.laggard ??= new WeakRef(this);
    watchQueue();
  }
  get hasLength() {
    return !this.isChunked && this.left < Infinity;
  }
  readAhead() {
    const least = this.unreadSize + (this.left < Infinity ? this.left : 0);
    if (this.isPaused && this.link?.missed && least <= MAX_AHEAD) ((this.maxUnread = MAX_AHEAD), this.wake());
  }
  /** Whether nothing waits for the body. */
  get isNeglected() {
    // Only the connection may have the code that waits to write more of a stream.
    return (this.isSent || (this.isPaused && !this.streams)) && this.isUnwanted;
  }
  /** As that, but if the server has answered early, it has read no more of the request for that time. */
  isIdle(time) {
    if (this.isSent) return this.isUnwanted;
    if (this.streams || !this.isUnwanted) return false;
    const [{ unsent }, now] = [this.link.socket, $prelude.clock(1)];
    if (unsent !== this.unsent) [this.unsent, this.movedAt] = [unsent, now];
    return now > this.movedAt + time;
  }
  get isUnwanted() {
    const { source } = this;
    if (!source || source.ending.isWatched) return false;
    return !source.lock || (!source.lock.requests.length && !source.lock.closed.isWatched);
  }
  /** Lets go until more arrives, or something waits for that. */
  doze(isIdle) {
    const { link, source } = this;
    if (!isIdle && !this.isNeglected) return;
    this.letGo(true);
    if (!source.lock && !this.upload) link.socket.hold(false);
  }
  /** In Bun, what only waits for the end of a stream does not keep it before its first read. */
  dozeIfUnread() {
    const { source } = this;
    if (!this.isSent || !source || source.isDisturbed || source.lock?.requests.length) return;
    this.letGo(true);
    // That waits for the end, and has the stream.
    if (source.mirror) this.trace.outcomes[0] = undefined;
  }
  /** Or is one. A mirror always waits for the end. */
  get mayBeOrphan() {
    const { source } = this;
    if (!this.streams || this.isSent || !source) return false;
    return this.isUnwanted || (!!source.mirror && !source.isDisturbed && !source.isLocked);
  }
  /** For one collection, during which no code of the program runs. */
  hideSource() {
    const cell = new WeakSet().add(this.source);
    return ((this.source = undefined), cell);
  }
  restoreSource(cell) {
    if ((this.source = $prelude.firstKey(cell))) return;
    this.source = new Source(nothing, nothing, 0);
    this.coding = this.firstPiece = this.decoder = this.decoder?.close();
    this.isOrphan = hasDropped = true;
    ((this.unread = []), offerTurn(this.link));
  }
  /** The stream of its request is cancelled in a later task. */
  cut() {
    this.link.close(true);
    $prelude.soon(() => ($sys.setContext(this.context), this.stage === DONE || this.finish(false)));
  }
  wake() {
    const { link } = this;
    const { missed, dozer } = link;
    [link.user, link.missed] = [this];
    dozer ? (link.dozer = undefined) : ((this.token.release = undefined), this.resume());
    for (const event of missed) link.missed ? link.missed.push(event) : this.hear(...event);
  }
  readHead(bytes, at) {
    const plain = !at && !this.text && $sys.plainHead(bytes);
    if (plain)
      return this.takeHead({ isOld: false, status: plain[1], statusText: plain[2], lines: plain[3] }, bytes, plain[0]);
    while (this.isReused && !this.text && [10, 13, 48].includes(bytes[at])) at++;
    const [before, to] = [this.text.length, Math.min(at + 4096, bytes.length)];
    const text = (this.text += bytes.toString("latin1", at, to));
    const from = Math.max(before - 2, 0);
    const end = /\n\r?\n/.exec(text.slice(from));
    // If the connection ends after so little, the request is sent again.
    if (this.isReused && isIdempotent(this.plan.method) && !end && text.length < 16) return to;
    if (!"HTTP/1.".startsWith(text.slice(0, 7))) throw this.error("Malformed_HTTP_Response");
    if (text.length > MAX_HEAD) throw this.error("ResponseHeadersTooLarge");
    if (!end && cannotStartHead(text)) throw this.error("Malformed_HTTP_Response");
    if (!end) return to;
    const parsed = parseHead(text.slice(0, from + end.index + 1));
    if (!parsed) throw this.error("Malformed_HTTP_Response");
    parsed.statusText = Buffer.from(parsed.statusText, "latin1").toString();
    return this.takeHead(parsed, bytes, at + from + end.index + end[0].length - before);
  }
  /** It ends at "next". Returns where to go on. */
  takeHead({ isOld, status, statusText, lines }, bytes, next) {
    if (lines.length > 2 * MAX_FIELDS) throw this.error("ResponseHeadersTooLarge");
    const fields = new Fields();
    let location;
    for (let n = 0; n < lines.length; n += 2) {
      const [name, value] = [nameOf(lines[n]), lines[n + 1]];
      if (name.key === "content-length" && status >= (this.stage === TUNNEL ? 300 : 200) && !/^0*\d{1,19}$/.test(value))
        throw this.error("InvalidContentLength");
      if (name.key === "location") location = value;
      fields.put(name, value, true);
    }
    this.text = "";
    if (status === 101 && this.stage === HEAD && !this.plan.upgrades) throw this.error("UnrequestedUpgrade");
    if (status < 200 && status !== 101) return next;
    this.watchTime();
    const head = { isOld, status, statusText, fields, location, isAlone: next === bytes.length };
    if (this.stage !== TUNNEL) return (this.respond(head), next);
    // Nothing that the proxy sends in the clear may be taken for the response.
    return (this.enterTunnel(head, bytes.subarray(next)), bytes.length);
  }
  enterTunnel({ status, statusText, fields }, rest) {
    if (status < 200 || status > 299) {
      const error = require("./errors").codedError(
        Error,
        "ERR_PROXY_TUNNEL",
        `Proxy refused to open a tunnel: ${status} ${statusText}`,
      );
      throw Object.assign(error, { status, statusText, headers: headersOf(fields) });
    }
    const [tls, { socket }] = [this.plan.tls(), this.link];
    this.stage = HEAD;
    socket.startTLS({ ...withStrictCheck(tls, this.context), servername: tls.servername || this.plan.url.hostname });
    if (rest.length && this.stage === HEAD) socket.channel.onData(rest);
  }
  respond({ isOld, status, statusText, fields, location, isAlone }) {
    const { plan } = this;
    const lengths = tokensIn(fields.get("content-length"));
    const framing = tokensIn(fields.get("transfer-encoding"));
    const connection = tokensIn(fields.get("connection"));
    if (lengths.length > 1 && plan.method !== "HEAD" && new Set(lengths.map(text => text.replace(/^0+/, ""))).size > 1)
      throw this.error("InvalidContentLength");
    const isChunked = (this.isChunked = framing.length > 0 && framing.at(-1) === "chunked");
    const others = framing.length - (isChunked ? 1 : 0);
    if (others && framing.slice(0, others).some(name => !CODINGS[name] && name !== "identity"))
      throw this.error("UnsupportedTransferEncoding");
    const [isEmpty, isHead] = [status === 204 || status === 304, plan.method === "HEAD"];
    this.left = isEmpty || isHead ? 0 : isChunked || !lengths.length || status === 101 ? Infinity : +lengths[0];
    const isDoubtful =
      (status === 204 && lengths[0] > 0) ||
      (fields.has("transfer-encoding") && !isHead && (isEmpty || lengths.length || isOld));
    const needsWord = isOld || (!isEmpty && !isChunked && !lengths.length);
    const closes =
      isDoubtful ||
      status === 407 ||
      status === 101 ||
      plan.method === "CONNECT" ||
      plan.method === "TRACE" ||
      connection.includes("close") ||
      (needsWord && !connection.includes("keep-alive"));
    const timeouts = fields.get("keep-alive")?.match(/\btimeout *= *\d+/gi);
    const offered = timeouts?.reduce((least, text) => Math.min(least, 1e3 * text.split("=")[1]), Infinity) ?? Infinity;
    const isLast = tokensIn(plan.fields.get("connection")).includes("close");
    this.lifetime =
      closes || isLast || !this.keepsAlive ? 0 : Math.min(Math.max(offered - 2e3, offered / 2), plan.pool.lifetime);

    if (status > 300 && [301, 302, 303, 307, 308].includes(status)) {
      if (plan.redirect === "error") throw this.error("UnexpectedRedirect");
      if (plan.redirect === "follow" && location) return this.follow(status, location, !this.left && isAlone);
    }
    this.stage = !this.left ? DONE : isChunked ? SIZE_LINE : DATA;
    const encoding = plan.decompresses && fields.get("content-encoding");
    const codings = encoding ? tokensIn(encoding).filter(name => name !== "identity") : NO_TOKENS;
    this.coding = codings.length === 1 && CODINGS[codings[0]];
    if (this.room && this.isSent) leaveRoom(this.room);
    if (this.stage !== DONE && !this.upload && !this.streams) this.linger(this.content?.length ?? this.load?.size);
    this.content = this.room = undefined;
    if (!this.upload) this.load?.close();
    if (!this.isSent) this.unsent = this.link.socket.unsent;
    const feed = new Download(this);
    this.source = new Source(
      () => (this.deliver(true), SETTLED),
      reason => feed.cancel(reason),
      0,
    );
    this.source.feed = this.source.origin = feed;
    if (this.streams) [feed.source, this.isUntouched] = [this.source, status !== 101];
    else if (this.upload) this.isUntouched = status !== 101;
    if (this.streams && !this.isSent) noteSender(this);
    this.source.facts = NATIVE_STREAM | (fields.facts = DECODED_FROM[this.coding] ?? 0);
    this.source.onRelease = () => {
      if (!this.source.isDisturbed) feed.stopDelayingEnd();
      (this.hold(false), offerTurn(this.link));
    };
    this.source.onWaitForEnd = () => {
      if (this.failure) this.endSoon();
      if (this.link?.dozer) this.wake();
      if (this.link?.user === this) this.hold(true);
    };
    const hasBody = !isEmpty && !isHead && status !== 205;
    this.result = this.result.resolve(
      receivedResponse(
        status,
        statusText,
        fields,
        hasBody ? Body.ofDownload(this.source) : NO_BODY,
        plan.url.href,
        !!this.firstURL,
      ),
    );
    if (this.stage !== DONE) offerTurn(this);
    if (status === 101 && this.streams) this.startUpload();
  }
  follow(status, location, isClean) {
    const { plan } = this;
    if (this.streams && status !== 303)
      throw new TypeError("Request body is a ReadableStream and cannot be replayed for this redirect");
    const url = parseURL(Buffer.from(location, "latin1").toString(), plan.url.href);
    if (!url || !/^https?:$/.test(url.protocol))
      throw this.error(url ? "UnsupportedRedirectProtocol" : "RedirectURLInvalid");
    const drop = (...names) =>
      names.forEach(name => (plan.fields.remove(name.toLowerCase()), delete this.added?.[name]));
    if (status === 303 ? plan.method !== "GET" && plan.method !== "HEAD" : status < 303 && plan.method === "POST") {
      this.load?.close();
      [plan.method, this.streams, this.content, this.load] = ["GET", false];
      drop("Content-Encoding", "Content-Language", "Content-Location", "Content-Type");
    }
    if (url.origin !== plan.url.origin)
      (drop("Authorization", "Proxy-Authorization", "Cookie", "Host"), (plan.unix = undefined));
    if (!plan.redirectsLeft--) throw this.error("TooManyRedirects");
    url.dropHash();
    [plan.url, this.firstURL] = [url, this.firstURL ?? plan.url];
    // The server may be about to close it, and not every request can be sent twice.
    this.release(isClean && isIdempotent(plan.method));
    this.connect(true);
  }
  /** The chunks of one read are moved together, over the lines between them, and become one piece. */
  readBody(bytes, start) {
    const length = bytes.length | 0;
    let at = start | 0,
      from = 0,
      end = 0;
    try {
      while (at < length && this.stage !== DONE) {
        if (this.stage !== DATA) {
          at = (this.readUsualLine(bytes, at) || this.readLine(bytes, at)) | 0;
          continue;
        }
        const count = Math.min(this.left, length - at) | 0;
        if (end) $sys.putRange(bytes, end, bytes, at, at + count);
        else from = end = at;
        ((at = (at + count) | 0), (end = (end + count) | 0));
        if (!(this.left -= count)) this.stage = this.isChunked ? END_OF_CHUNK : DONE;
        if (this.stage !== END_OF_CHUNK) break;
        // Those behind it that are whole and have a size of one or two digits.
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
      }
      return at;
    } finally {
      // A reader also gets what has come before an invalid line.
      if (end && !this.failure)
        this.keep(end - from === length ? bytes : $sys.copyOfBytes(bytes, from, end), end - from);
    }
  }
  keep(piece, size) {
    this.unread.push(piece);
    this.unreadSize += size;
    joinShort(this.unread);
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
  decode(bytes) {
    const limit = this.isTakingRest && this.firstPiece ? MAX_REST - MAX_CHUNK : MAX_CHUNK;
    return (this.decoder ??= new (require("./compression").Decompressor)(this.coding)).push(bytes, limit);
  }
  decodeFirstPiece() {
    const bytes = joinOwned(this.unread.splice(0));
    this.unreadSize = 0;
    try {
      this.firstPiece = this.decode(bytes);
      if (this.stage === DONE) this.decoder.checkRest();
    } catch {
      this.firstPiece = undefined;
      this.fail(this.decodingError());
    }
  }
  /** Decodes the first piece of a whole body that has had no reader. Returns whether that is all, which is then in "unread". */
  decodeAhead() {
    if (this.decoder || this.isCutShort) return false;
    this.decodeFirstPiece();
    if (this.failure || this.decoder.hasMore) return false;
    if (this.firstPiece.length) this.unread.push(this.firstPiece);
    [this.unreadSize, this.firstPiece] = [this.firstPiece.length];
    this.coding = this.decoder = this.decoder.close();
    return true;
  }
  /** Finds the failures that Bun has seen by now, since it decodes what arrives and watches a connection that it has paused. */
  lookAhead() {
    const [{ link }, context] = [this, $sys.context()];
    if (this.isPaused)
      while (this.link && (link.missed?.length || link.socket.readAfterReset())) if (link.missed) this.wake();
    $sys.setContext(context);
    if (!this.coding || this.failure || (this.stage === DONE && this.source.feed && this.decodeAhead())) return;
    this.decodeUpTo(MAX_CHUNK);
  }
  /** Returns whether there is that much to read. */
  decodeUpTo(size) {
    if (!this.coding) return this.unreadSize >= size;
    try {
      while (!(this.firstPiece?.length >= size)) {
        if (!this.unreadSize && !this.decoder?.hasMore) return false;
        const piece = this.takePiece();
        if (piece.length) this.firstPiece = this.firstPiece ? joinOwned([this.firstPiece, piece]) : piece;
      }
      return true;
    } catch {
      this.fail(this.decodingError());
    }
  }
  /** As that, without so many of the last bytes. If it can, it keeps nothing of the result. */
  wouldDecodeTo(size, without) {
    const count = this.unreadSize - without;
    if (!this.coding) return count >= size;
    if (this.decoder) return without ? this.firstPiece?.length >= size : this.decodeUpTo(size);
    const decoder = new (require("./compression").Decompressor)(this.coding);
    try {
      return count > 0 && decoder.push(Buffer.concat(this.unread, count), size).length >= size;
    } catch {
      return false;
    } finally {
      decoder.close();
    }
  }
  takePiece() {
    let bytes;
    this.hadMore = this.decoder?.hasMore;
    if (!this.hadMore) ((bytes = joinOwned(this.unread)), (this.unread = []), (this.unreadSize = 0));
    return this.coding ? this.decode(bytes) : bytes;
  }
  get hasDecoded() {
    return !!(this.firstPiece || this.decoder?.hasMore);
  }
  /** Gives a waiting reader all that has arrived. */
  deliver(isAsked) {
    const { source, link } = this;
    if (this.isTakingRest) return;
    if (link?.dozer) this.wake();
    // For one job, the signal can still fail the next read.
    const endsLater = isAsked && this.unreadSize > 0 && this.plan.signal;
    if (this.stage === DONE && source.accepts() && this.plan.signal?.aborted) return this.abort();
    try {
      while (source.lock?.requests.length && (this.unreadSize || this.hasDecoded)) {
        const bytes = this.firstPiece ?? this.takePiece();
        this.firstPiece = undefined;
        if (bytes.length) source.enqueue(bytes);
      }
      if (this.stage === DONE && !this.unreadSize && !this.failure) this.decoder?.checkRest();
    } catch {
      return this.fail(this.decodingError(), true);
    }
    if (link) sweeper ??= inBackground(sweep, SWEEP_TIME);
    if (link && isAsked) ((link.sweeps = 0), (this.maxUnread = MAX_UNREAD), source.lock && this.noteReader());
    if (link?.user === this) this.hold(!!source.lock);
    if (this.unreadSize || this.hasDecoded || !source.accepts()) return;
    if (this.stage === DONE) {
      if (this.failure) return this.fail(this.failure.error, true);
      if (this.isCutShort && this.decoder?.isFinished === false) return this.fail(this.error("ECONNRESET"), true);
      if (endsLater && !source.lock?.requests.length) return this.endSoon();
      return (this.decoder?.close(), source.close());
    }
    if (link?.missed) this.wake();
    else if (this.link && this.isPaused) this.resume();
  }
  endSoon() {
    react(SETTLED, () => this.deliver());
  }
  /** What one request's callback has approved is not for others. */
  get keepsAlive() {
    return this.plan.keepsAlive && !(this.plan.hasOwnCheck && this.plan.url.protocol === "https:");
  }
  watchTime() {
    if (this.link?.user === this && !this.isPaused) this.link.allow(this.plan.timeout);
  }
  expire() {
    $sys.setContext(this.context);
    this.fail(new (require("./signals").DOMException)("The operation timed out.", "TimeoutError"));
  }
  decodingError() {
    return this.error({ br: "BrotliDecompressionError", zstd: "ZstdDecompressionError" }[this.coding] ?? "ZlibError");
  }

  // Ending

  hearAbort() {
    if (!this.isWritten || !this.takeRest()) return this.fail(this.plan.signal.reason, true);
    this.plan.signal = undefined;
    this.deliver();
  }
  /** Reads what Bun's thread would have read by now. Returns whether that completes the body. */
  takeRest() {
    const [context, socket] = [$sys.context(), this.link?.socket];
    // The signal may have stopped the server as well. Then only a length tells that the body is whole, or an end from before.
    const endsByClose = socket && !this.hasLength && !this.isChunked;
    if (endsByClose && !socket.hadEndedAtMark) return false;
    // Bun has paused within an input that makes more than two pieces.
    if (this.hadMore && this.decoder?.hasMore) return false;
    [this.isTakingRest, this.maxUnread] = [true, MAX_REST];
    try {
      for (let n = 0; this.link; n++) {
        if (n > MAX_READS_AHEAD || this.unreadSize + (this.left < Infinity ? this.left : 0) > MAX_REST) return false;
        if (this.link.missed) this.wake();
        else if (this.isPaused) this.resume();
        else if (!socket.readNow() || (this.isChunked && socket.isPastMark)) return false;
      }
      if (endsByClose && socket.channel.hasReadGoodbye === false) return false;
      if (this.failure || this.decodeUpTo(MAX_REST)) return false;
      // An end that is only tolerated does not count.
      return !this.failure && (this.decoder?.isFinished ?? (this.isChunked || !this.isCutShort));
    } finally {
      ((this.isTakingRest = false), $sys.setContext(context));
    }
  }
  /** Bun pauses by the decoded size, so a reader gets that much before it hears of a cut. */
  delaysEnd(sizeWithEnd) {
    const { source, stage } = this;
    if (!source || source.lock || !this.isSent || this.isPaused || !this.mayDelayEnd) return false;
    if (stage === TRAILER || (stage === DATA && this.left === Infinity)) return false;
    // See "noteStream". With its larger reads, Bun may have had all of a plain body by then.
    const isInStream = this.receivedBeforeStream >= (this.coding ? 1 : 0);
    const size = (isInStream ? 2 : 1) * MAX_UNREAD;
    // A pause for what has come with the end would be too late.
    if (!this.wouldDecodeTo(size, sizeWithEnd)) return !!this.failure;
    return (this.pause(), (this.hasDelayedEnd = true));
  }
  close(cause) {
    const { stage, plan } = this;
    if (stage === HEAD && this.isReused && !this.streams && isIdempotent(plan.method))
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
    if (code === "ERR_TLS_CERT_ALTNAME_INVALID") throw Object.hasOwn(cause, "cause") ? cause.cause : this.error(code);
    if (!code || /^(ERR_|E[A-Z]+$)/.test(code)) throw this.error("EPROTO");
    throw Object.assign(this.error(code, message), { cause: this.error(code, message, undefined, Error) });
  }
  release(isClean, reason) {
    const { link, upload } = this;
    this.link = this.upload = undefined;
    this.stopStallTimer();
    this.lingerTimer &&= clearTimeout(this.lingerTimer);
    // A proxy that has stopped reading notices the end at once, but a reset only when it writes.
    const isTunnel = this.proxy && this.plan.url.protocol === "https:";
    if (this.failure && this.plan.signal?.aborted && this.hasBody && this.isSent && !isTunnel) link?.socket.end();
    isClean && this.isSent && this.lifetime ? link?.rest(this.plan.pool, this.lifetime) : link?.close(!!this.failure);
    upload ? upload.abort(reason) : this.load?.cancel(reason);
  }
  finish(isClean, reason) {
    this.stage = DONE;
    if (this.isTakingRest) reason = this.plan.signal.reason;
    this.plan.signal?.removeEventListener("abort", this.abort);
    (this.release(isClean, reason), this.load?.close(), this.endTurn());
  }
  /** Unless it is urgent, the stream stays open until it is read. One that has had a reader first gives what has arrived. */
  fail(error, isUrgent) {
    this.failure = { error };
    // In Bun, the thread that has the connection answers an abort with a task.
    if (this.link && this.plan.signal?.aborted) $prelude.soon(() => {});
    this.finish(false, error);
    if (!this.source) return this.result.reject(error);
    if (!isUrgent && (!this.source.feed || this.source.hasMoved)) return this.deliver();
    this.unreadSize = this.unread.length = 0;
    // "takeRest" has added to it, and one abort may end many downloads before the next collection.
    if (this.firstPiece?.length >= MAX_REST) $sys.freeBytes(this.firstPiece);
    this.decoder = this.firstPiece = this.decoder?.close();
    if (!this.source.accepts()) return;
    this.source.isBroken = !this.plan.signal?.aborted;
    isUrgent ? this.source.fail(error) : (this.source.error = error);
  }
}
/** Skips the rest of a response that has been collected. Bun may not have found it yet, and its server may still be at work. */
class Remains extends Exchange {
  lateReads = 0;
  static stateOf({ stage, left, text, isChunked, lifetime, unreadSize, movedAt, plan }) {
    return [stage, left, text, isChunked, lifetime, unreadSize, movedAt, plan.pool];
  }
  constructor(trace) {
    super();
    [this.stage, this.left, this.text, this.isChunked, this.lifetime, this.received, this.movedAt, this.pool] =
      trace.state;
    // With a failure, nothing of the body is kept.
    [this.trace, this.link, this.isSent, this.failure, this.context] = [trace, trace.link, true, {}];
  }
  takeLink() {
    const { link, movedAt } = this;
    // Many end in one turn.
    const time = 50 * Math.ceil((movedAt + graceAt(movedAt)) / 50) - $prelude.clock(1);
    if (!(time > 0)) return this.expire();
    [link.user, link.missed] = [this];
    (link.allow(time), link.socket.hold(false), offerTurn(link));
  }
  hear(event, bytes) {
    if (event === "drain") return;
    if (event !== "data" || (this.received += bytes.length) > 2 * MAX_UNREAD) return this.expire();
    let at = 0;
    try {
      while (at < bytes.length && this.stage !== DONE) at = this.readBody(bytes, at);
    } catch {
      return this.expire();
    }
    if (this.stage !== DONE)
      return $prelude.clock(1) > this.movedAt + SHORT_GRACE && ++this.lateReads >= LATE_READS && this.expire();
    if (at < bytes.length || !this.lifetime) return this.expire();
    this.trace.signal?.removeEventListener("abort", this.trace.abort);
    this.link.rest(this.pool, this.lifetime);
  }
  error() {}
  expire() {
    this.trace.cut();
  }
}

module.exports = { exchange: plan => new Exchange(plan).result.promise, preconnect };
