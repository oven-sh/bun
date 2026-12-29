// Connections by name, for fetch.
//
// connect({ host, port } or { path }, and "tls"; handlers) returns a Connection. It calls no handler before it has returned:
// - open() once it is connected and the server is verified, and again after startTLS.
// - data(bytes), and drain() after a write that returned false.
// - close(error) unless the caller has closed it. There is no error at the end of the input. One has a "code", and a "stage": lookup, connect, tls or transfer.
// - delaysEnd(size), if it has that, before the end of the input. See channels.js.
//
// "tls" has Bun's options, or for most of them a "context" from contextFor. Only "rejectUnauthorized: false" turns verification off.
// Verified connections with the same context and "sessionKey" resume each other's sessions, as in session_cache.rs.

const { has, Channel, SecureChannel, codedError } = require("./channels");
const { READABLE, WRITABLE, inThread, peekAtLatestJob } = require("./loop");

const [AI_ADDRCONFIG, EAI_AGAIN, EPIPE, ECONNRESET, POLLRDHUP] = [32, -3, -32, -104, 0x2000];
/** Any server waits so long for a request. */
const PATIENCE = 500;
const [MAX_NAMES, ATTEMPT_DELAY] = [256, 250];
const contextFor = (options, inUse) => require("./contexts").contextFor(options, false, false, inUse);
const failure = (errno, syscall) => require("./errors").systemError(errno, syscall);
const lookupError = (host, errno) =>
  Object.assign(codedError(errno === EAI_AGAIN ? "EAI_AGAIN" : "ENOTFOUND", `cannot resolve ${host}`), { errno });
const MAX_SESSIONS = 32;
const addressIn = name => $sys.addressBytes(name.replace(/(?<=:.*)%[\da-z.:-]+$/i, ""));
function withoutBrackets(host) {
  const inner = host[0] === "[" && host.endsWith("]") && host.slice(1, -1);
  return inner && addressIn(inner.split("%")[0])?.length === 16 ? inner : host;
}

function isDisabled(feature) {
  const value = $sys.startupVariable("BUN_FEATURE_FLAG_DISABLE_" + feature);
  return !!value && !/^(0|false|no|off)$/i.test(value);
}
let onlyFamily;
function nameLifetime() {
  if (isDisabled("DNS_CACHE")) return 0;
  const seconds = $sys.startupVariable("BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS");
  return 1e3 * (/^\d+$/.test(seconds) ? seconds : 30);
}
const names = new Map();
/** Calls back with a list of addresses that alternates between the families, or an error of getaddrinfo. That may be at any time. */
function lookUp(host, callback) {
  if ($sys.addressBytes(host)) return callback([host]);
  const family = (onlyFamily ??= isDisabled("IPV6") ? 4 : isDisabled("IPV4") ? 6 : 0);
  if (/(^|\.)localhost\.?$/i.test(host))
    return callback(!family ? ["::1", "127.0.0.1"] : [family === 4 ? "127.0.0.1" : "::1"]);
  const known = names.get(host);
  if (known?.waiting) return void known.waiting.push(callback);
  if (known?.until > $prelude.clock(1)) return callback(known.found);
  const entry = { waiting: [callback], until: 0, found: undefined };
  if (names.size >= MAX_NAMES) names.clear();
  names.set(host, entry);
  function finish(found) {
    if (!entry.waiting) return;
    if (typeof found !== "number") {
      const [same, others] = [true, false].map(x =>
        found.filter(a => (a.includes(":") === found[0].includes(":")) === x),
      );
      entry.found = found = [...new Set([...same.flatMap((a, n) => [a, others[n] ?? a]), ...others])];
      entry.until = $prelude.clock(1) + nameLifetime();
    }
    for (const f of entry.waiting) f(found);
    entry.waiting = undefined;
  }
  // The flag hides a name of the loopback on a machine that has no other address of that family.
  const again = found =>
    typeof found !== "number" || found === EAI_AGAIN
      ? finish(found)
      : inThread(finish, $sys.lookUpHost, host, family, 0);
  $prelude.hooks.makeRoomFor?.("lookUp");
  inThread(again, $sys.lookUpHost, host, family, isDisabled("ADDRCONFIG") ? 0 : AI_ADDRCONFIG);
  peekAtLatestJob(found => typeof found === "number" || finish(found));
}

function inOrder(addresses) {
  const order = addresses.length > 1 ? require("./addresses").order() : "verbatim";
  const rank = address => order !== "verbatim" && address.includes(":") === (order === "ipv4first");
  return addresses.toSorted((a, b) => rank(a) - rank(b));
}

class Connection {
  /** How much will never be sent. */
  #lost = 0;
  channel = undefined;
  #attempts = new Set();
  #timer;
  #isHeld = true;
  #isClosed = false;
  #stage = "lookup";
  #tls;
  #name;
  #isOfFetch;
  #isExpected = true;
  /** Below all layers of TLS. */
  #watch;
  #sendsProbes;
  #namesRefusals;
  #sessionKey;
  /** Those of the context, if this one may join them. */
  #sessions;
  /** One that has come before the server is verified. */
  #earlySession;
  /** When it last got any further. */
  since = $prelude.clock(1);
  /** When output that had to wait has last got further. The caller may set it for other output. */
  sentAt = 0;
  /** Tries the next address, which a task or the timer would also do. */
  #next;
  /** Starts again. That is only done once, and before "open". */
  #redial;
  constructor(
    { host = "localhost", port, path, tls, sendsProbes = true, namesRefusals = true, sessionKey },
    handlers,
    isOfFetch,
  ) {
    this.#isOfFetch = isOfFetch;
    [this.#sendsProbes, this.#namesRefusals, this.#sessionKey] = [sendsProbes, namesRefusals, sessionKey];
    this.handlers = handlers;
    this.host = withoutBrackets(host);
    const take = found => {
      if (typeof found === "number") return $prelude.soon(() => this.onFailure(lookupError(host, found)));
      const dial = () => this.#attempt(inOrder(found), path === undefined ? +port : -1, tls);
      this.#next = this.#redial = dial;
      $prelude.soon(() => this.#stage === "lookup" && dial());
    };
    path === undefined ? lookUp(this.host, take) : take([path]);
  }
  get isClosed() {
    return this.#isClosed;
  }
  get isOpen() {
    return this.#stage === "transfer";
  }
  /** Does what the event loop would, but only reads if it has to. Returns whether it has done anything, or undefined if it is closed. */
  advance(reads) {
    if (this.#isClosed) return;
    if (this.#stage === "lookup" && !this.#next) $prelude.hooks.takeJobs();
    const isDue = !this.#attempts.size || $prelude.clock(1) > this.since + ATTEMPT_DELAY;
    for (let channel of this.channel ? [this.channel] : this.#attempts) {
      while (channel.below) channel = channel.below;
      const output = channel.isConnecting || channel.unsent ? WRITABLE : 0;
      const events = $sys.socketEvents(channel.fd, output | (reads || this.#stage === "tls" ? READABLE : 0));
      if (events) return (channel.watch.callback(events), true);
    }
    return isDue && !!this.#next && (this.#next(), true);
  }
  /** The program may have been busy for so long that the server has given up. Returns whether it has started again. */
  #redialIfLate(channel) {
    const [redial, { since }] = [this.#redial, this];
    this.since = $prelude.clock(1);
    if (!redial || this.since < since + PATIENCE) return false;
    if (channel.fd >= 0 && !$sys.socketEvents(channel.fd, POLLRDHUP)) return false;
    this.channel = this.#redial = undefined;
    return (channel.close(), this.#giveUp(), redial(), true);
  }
  #attempt(addresses, port, tls) {
    if (this.#isClosed) return;
    [this.#stage, this.since, this.#next] = ["connect", $prelude.clock(1)];
    clearTimeout(this.#timer);
    const next = () => this.#attempt(addresses, port, tls);
    const onClose = errno => {
      this.#attempts.delete(channel);
      if ((errno === ECONNRESET || errno === EPIPE) && this.#redialIfLate(channel)) return;
      if (addresses.length) next();
      else if (!this.#attempts.size) (names.delete(this.host), this.onFailure(failure(errno, "connect")));
    };
    const onOpen = () => {
      if (this.#redialIfLate(channel)) return;
      (this.#attempts.delete(channel), this.#giveUp());
      (this.channel = channel).owner = this;
      this.fd = fd;
      // A connection may outlive the request that made it.
      (this.#watch = channel.watch).context = undefined;
      if (port >= 0 && this.#sendsProbes) $sys.socketKeepAlive(fd, true, 60);
      tls ? this.startTLS(tls, !!this.#sessionKey) : this.onOpen();
    };
    const fd = $sys.socketConnect(addresses[0], port);
    if ($prelude.mayOpenAgain(fd)) return next();
    addresses.shift();
    const channel = fd >= 0 && new Channel(fd, { onOpen, onClose }, true);
    if (!channel) return onClose(fd);
    if (this.#isOfFetch) channel.watch.expect(this.#isExpected).isOfThread = true;
    (this.#attempts.add(channel), channel.hold(this.#isHeld));
    if (addresses.length) this.#timer = setTimeout((this.#next = next), ATTEMPT_DELAY).unref();
  }
  #giveUp() {
    clearTimeout(this.#timer);
    for (const channel of this.#attempts) channel.close();
    this.#attempts.clear();
    this.#timer = this.#next = undefined;
  }
  /** Behind a proxy, "servername" has to name the server. It may be an address. */
  startTLS(given, mayResume = false) {
    const tls = { __proto__: null, ...given };
    const name = withoutBrackets(tls.serverName || tls.servername || this.host);
    const context = !name.includes("\0") && (tls.context ?? contextFor(tls));
    [this.#stage, this.#tls, this.#name] = ["tls", tls, name];
    if (!context) return this.onFailure(codedError("EINVAL", "invalid TLS options"));
    const resumes = mayResume && tls.rejectUnauthorized !== false && !tls.checkServerIdentity;
    this.#sessions = resumes ? (context.sessions ??= $prelude.newPrivateMap()) : undefined;
    const session = this.#sessions?.get(this.#sessionKey);
    // A ticket is for one use.
    if (session) this.#sessions.delete(this.#sessionKey);
    (this.channel = new SecureChannel(this.channel, this)).start(
      context.id,
      addressIn(name) ? "" : name,
      "\bhttp/1.1",
      session,
      tls.rejectUnauthorized !== false,
      tls.checkServerIdentity ? "" : name,
    );
  }
  #refusal() {
    const [{ checkServerIdentity: check }, { id }] = [this.#tls, this.channel];
    if (!check)
      return !$sys.tlsHasName(id, this.#name) && codedError("ERR_TLS_CERT_ALTNAME_INVALID", "the name does not match");
    let cause;
    try {
      if (!(cause = check(this.#name, require("./certificates").peerCertificate(id, false)))) return;
    } catch (error) {
      cause = error;
    }
    return Object.assign(codedError("ERR_TLS_CERT_ALTNAME_INVALID", "checkServerIdentity has refused"), { cause });
  }

  onRecords(size) {
    if (this.#beforeMark >= 0) this.#beforeMark -= size;
    if (this.#stage === "tls") this.#redialIfLate(this.channel);
  }
  onHandshake(isComplete, error) {
    if (error?.code === "UNSPECIFIED" && this.#namesRefusals) error.code = $sys.tlsAsk(this.channel.id, "refusal");
    const refusal = isComplete ? this.#tls.rejectUnauthorized !== false && (error ?? this.#refusal()) : error;
    if (refusal) this.onFailure(refusal);
    else if (isComplete && !this.#isClosed) (this.#keep(this.#earlySession), this.onOpen());
  }
  onEvent(isSession, bytes) {
    if (isSession && this.#sessions) this.#stage === "tls" ? (this.#earlySession = bytes) : this.#keep(bytes);
  }
  #keep(session) {
    if (!session) return;
    const sessions = this.#sessions;
    (sessions.delete(this.#sessionKey), sessions.set(this.#sessionKey, session), (this.#earlySession = undefined));
    sessions.forEach((_, oldest) => sessions.size > MAX_SESSIONS && sessions.delete(oldest));
  }
  onOpen() {
    [this.#stage, this.#redial] = ["transfer"];
    this.handlers.open();
  }
  onData(bytes) {
    if (this.#beforeMark >= 0 && !this.channel?.below) this.#beforeMark -= bytes.length;
    this.handlers.data(bytes);
  }
  onDrain(errno) {
    if (!errno && has(this.handlers, "drain")) this.handlers.drain();
  }
  onLoss(size) {
    this.#lost += size;
  }
  onProgress() {
    this.sentAt = $prelude.clock(1);
  }
  delaysEnd(size) {
    return !!this.handlers.delaysEnd?.(size);
  }
  onEnd() {
    this.onClose(0);
  }
  onClose(errno) {
    this.onFailure(errno || this.#stage === "tls" ? failure(errno || -104, "read") : undefined);
  }
  onFailure(error) {
    if (this.#isClosed) return;
    this.close();
    this.handlers.close(error && Object.assign(error, { stage: this.#stage }));
  }

  /** Takes a static Uint8Array, after open. A failure shows when the input has been read. */
  write(bytes) {
    const lost = this.#lost;
    const status = this.channel.write(bytes);
    if (typeof status === "number" && this.#lost === lost) this.#lost += bytes.length;
    return status === true;
  }
  /** Neither a failure nor the end makes it less. */
  get unsent() {
    return this.#lost + this.channel.unsent;
  }
  /** Whether the peer has yet to acknowledge something. */
  get hasOutput() {
    let { channel } = this;
    while (channel.below) channel = channel.below;
    return this.channel.unsent > 0 || $sys.socketHasOutput(channel.fd ?? -1);
  }
  /** As write, for the whole of a message, which a thread may send. */
  post(bytes) {
    const plain = this.channel.below ?? this.channel;
    plain.posts = true;
    const hasRoom = this.write(bytes);
    return ((plain.posts = false), hasRoom);
  }
  end() {
    this.channel.end();
  }
  /** As a socket of uSockets, it then keeps the process alive and hears of a reset even while it does not read. */
  watchInPause() {
    let { channel } = this;
    while (channel?.below) channel = channel.below;
    if (channel) channel.watchesInPause = channel.drainsOnReset = true;
  }
  pause() {
    this.channel?.pause(true);
  }
  resume() {
    this.channel?.pause(false);
  }
  /** How much has yet to be read of what had arrived at "markInput". */
  #beforeMark = -1;
  markInput() {
    if (this.#isClosed) return;
    if ($sys.socketEvents(this.fd, POLLRDHUP)) this.#beforeMark = Infinity;
    // With two layers of TLS, the size of a read is not known here.
    else this.#beforeMark = this.channel.below?.below ? -1 : $sys.queuedInput(this.fd);
  }
  get hadEndedAtMark() {
    return this.#beforeMark === Infinity;
  }
  get isPastMark() {
    return this.#beforeMark < 0;
  }
  /** Passes on the next event of the input. Returns whether there was one. */
  readNow() {
    let { channel } = this;
    while (channel.below) channel = channel.below;
    const events = !this.#isClosed && $sys.socketEvents(channel.fd, READABLE);
    return !!events && (channel.watch.callback(events), true);
  }
  readAfterReset() {
    return this.channel.readAfterReset();
  }
  hold(isHeld) {
    this.channel?.hold(isHeld);
    if (!this.channel) for (const channel of this.#attempts) channel.hold(isHeld);
    this.#isHeld = isHeld;
  }
  /** As "hold", but also for a top-level await. */
  expect(isExpected) {
    this.#watch?.expect(isExpected);
    if (!this.channel) for (const channel of this.#attempts) channel.watch?.expect(isExpected);
    this.hold((this.#isExpected = isExpected));
  }
  noteBody(left, received) {
    this.#watch?.noteBody(left, received);
  }
  close(resets) {
    this.#isClosed = true;
    (this.#giveUp(), this.channel?.close(resets));
  }
}

module.exports = {
  connect: (options, handlers, isOfFetch) => new Connection(options, handlers, isOfFetch),
  contextFor,
};
