// What node:tls needs of native code.

const { NAMES, VERSIONS, contextFor, defaults, isSame, ownBytes, settingsOf } = require("./contexts");

const authorities = kind => () => Object.freeze($sys.knownAuthorities(kind));
$provide("NodeTLS.cpp:getBundledRootCertificates", authorities("bundled"));
$provide("NodeTLS.cpp:getExtraCACertificates", authorities("extra"));
$provide("NodeTLS.cpp:getSystemCACertificates", authorities("system"));
$provide("NodeTLS.cpp:getOpenSSLDefaultCertificates", authorities("openssl"));
$provide("NodeTLS.cpp:loadExtraCACertificates", authorities(""));
$provide("NodeTLS.cpp:parseCACertificates", given => {
  // A long list mostly has the bundled ones, which need no parsing.
  const known = new Map();
  if (given.length > 16) {
    const listed = require("node:tls").rootCertificates;
    $sys.knownAuthorities("bundled, as parsed").forEach((pem, n) => known.set(pem, pem).set(listed[n], pem));
  }
  const lists = given.map(x => known.get(x) ?? $sys.parseAuthorities(typeof x === "string" ? x : ownBytes(x)));
  return [
    ...(lists.includes(undefined) ? $engineNative("NodeTLS.cpp:parseCACertificates")(given) : new Set(lists.flat())),
  ];
});
const defaultKinds = () => ["bundled", "system", "extra"].filter((_, n) => $sys.authoritySources()[n] ?? true);
$provide("node_tls_binding.bind.ts:getDefaultCACertificateTypes", defaultKinds);
$provide("node_tls_binding.bind.ts:getDefaultCA", () => defaults.ca?.slice());
$provide("node_tls_binding.bind.ts:setDefaultCA", list =>
  $prelude.giveLater("node_tls_binding.bind.ts", "setDefaultCA", (defaults.ca = list)),
);
$provide("rare_data.bind.ts:getTLSDefaultCiphers", () => defaults.ciphers ?? $sys.tlsDefaultCiphers());
$provide("rare_data.bind.ts:setTLSDefaultCiphers", list => {
  $engineNative("rare_data.bind.ts:setTLSDefaultCiphers")(list);
  defaults.ciphers = list;
});
$provide("SSLConfig.bind.ts:protocolVersionCode", name => VERSIONS[name] ?? 0);

const realClass = () => $engineNative("SecureContext.bind.ts:SecureContext");
/** The options as they were when they gave the settings. Their lists and bytes may have changed since, and so may the defaults. */
function asBuilt(options, settings) {
  if (isSame(settingsOf($optionsIn(options), true), settings)) return options;
  const [ca, key, cert, crl, passphrase, ciphers] = settings;
  const minVersion = settings[NAMES.indexOf("minVersion")];
  return { __proto__: options, ca, key, cert, crl, passphrase, ciphers, minVersion };
}
const usesDefaultCA = settings => settings[settings.length - 1];
const CONTENTS = ["ca", "cert", "key"];
const pathsOf = settings => CONTENTS.map(name => settings[NAMES.indexOf(name + "File")]);
/** Many contexts name the same few files, and share their texts. */
const recentFiles = [];
function filesOf({ settings, stamp }) {
  const paths = pathsOf(settings);
  const key = stamp + paths.join("\0");
  const known = recentFiles.find(it => it.key === key);
  if (known?.isSettled) return known.texts;
  const it = known ?? { key, texts: [] };
  if (!known && recentFiles.unshift(it) > 8) recentFiles.pop();
  it.isSettled = true;
  const texts = paths.map(path => textOfFile(path, it));
  return texts.every((text, n) => text === it.texts[n]) ? it.texts : (it.texts = texts);
}
/** Of a large file, only this and its stamp are kept. Its text would put off the collection of contexts. */
const UNREAD = "\0";
function textOfFile(path, entry) {
  // A pipe can only be read once.
  const status = path && $sys.fileCall("stat", path, "", true);
  if (!status || status.pop() || (status[2] & 0o170000) !== 0o100000) return;
  if (status[7] > 16384) return UNREAD + [0, 1, 7, 14, 15].map(n => status[n]);
  const reply = $sys.fileCall("readFile", path, "latin1", 0, 0, 0, 0);
  const text = !reply.pop() && typeof reply[0] === "string" ? reply[0] : undefined;
  // A file may change faster than its time does.
  if (entry && (!text || Date.now() / 1000 - status[14] < 3)) entry.isSettled = false;
  return text;
}
/** A file with one has to be passed as a file. */
const UNUSUAL_BLOCK = /-----BEGIN (?!(CERTIFICATE|[A-Z ]*PRIVATE KEY)-----)/;
/** With the text that each file had, in the place of one that has changed since. */
function withFirstFiles(options, settings, files) {
  const present = pathsOf(settings).map(path => textOfFile(path));
  for (const [n, name] of CONTENTS.entries()) {
    if (!files[n] || files[n] === present[n]) continue;
    if (files[n][0] !== UNREAD && (name === "key" || !UNUSUAL_BLOCK.test(files[n])))
      options = { __proto__: options, [name]: files[n], [name + "File"]: undefined };
    else
      $prelude.printError(
        `warn: the ${name}File of a TLS context has changed, and code that is not statically compiled reads it again\n`,
      );
  }
  return options;
}
/** The engine gets one of its own with the same options and changes. It also words the errors. */
class SecureContext {
  #options;
  #isPrivate;
  #changes = [];
  #built;
  #files;
  #isTelling = false;
  constructor(options, isPrivate) {
    [this.#options, this.#isPrivate, this.#built] = [options, isPrivate, contextFor(options, isPrivate, true)];
    if (this.#built?.stamp) this.#files = filesOf(this.#built);
    $prelude.crossesAs(this, this.#makeReal);
    if (!this.#built) $prelude.engine("list", this);
  }
  #makeReal() {
    let options = this.#built ? asBuilt(this.#options, this.#built.settings) : this.#options;
    const isCurrent = options === this.#options;
    if (this.#files) options = withFirstFiles(options, this.#built.settings, this.#files);
    // Naming the earlier defaults would not do. Named ciphers override those of a server, and named authorities are announced.
    const real = isCurrent
      ? realClass()[this.#isPrivate ? "createPrivate" : "intern"](options)
      : $prelude.engine("copySecureContext", options, this.#isPrivate, usesDefaultCA(this.#built.settings));
    for (const [name, value] of this.#changes) real[name](value);
    if (this.#isPrivate && this.#built) $prelude.engine("followContext", real, SecureContext.#follow);
    return real;
  }
  /** Behind a change to the engine's. */
  static #follow(context, name, value) {
    if ($prelude.isHost(context) || context.#isTelling) return;
    const [{ id }, given] = [context.#built, ArrayBuffer.isView(value) ? ownBytes(value) : value];
    if (name === "addCACert") $sys.tlsAddAuthority(id, ArrayBuffer.isView(given) ? given : `${given}`);
    else if (name === "setTicketKeys") $sys.tlsTicketKeys(id, given);
    else $sys.tlsNameSessions(id, given);
  }
  #tell(name, value) {
    this.#isTelling = true;
    try {
      return realClass().prototype[name].call(this, value);
    } finally {
      this.#isTelling = false;
    }
  }
  #change(name, value, needsEngine) {
    if (needsEngine || $prelude.crossed(this)) return this.#tell(name, value);
    if (name !== "addCACert") this.#changes = this.#changes.filter(other => other[0] !== name);
    this.#changes.push([name, ArrayBuffer.isView(value) ? Buffer.from(ownBytes(value)) : value]);
  }
  static intern(options) {
    const made = new SecureContext(options, false);
    return made.#built ? (made.#built.interned ??= made) : made;
  }
  static createPrivate = options => new SecureContext(options, true);
  static parsePkcs12(pfx, passphrase) {
    const isPlain = ArrayBuffer.isView(pfx) && typeof (passphrase ?? "") === "string";
    const [key, cert, ca] = (isPlain && $sys.tlsParsePkcs12(ownBytes(pfx), passphrase)) || [];
    return key ? { key, cert, ...(ca && { ca }) } : realClass().parsePkcs12(pfx, passphrase);
  }
  static idOf(context) {
    if (context.#built) return context.#built.id;
    throw new TypeError("Statically compiled code does not support these options of TLS");
  }
  static isUsable = context => !!context.#built;
  static requestsCertificate = context => !!$optionOf(context.#options, "requestCert");
  addCACert(pem) {
    if (!this.#isPrivate) return this.#change("addCACert", pem, true);
    this.#change(
      "addCACert",
      pem,
      !$sys.tlsAddAuthority(this.#built?.id, ArrayBuffer.isView(pem) ? ownBytes(pem) : pem),
    );
  }
  setSessionIdContext(text) {
    const isDone = this.#isPrivate && typeof text === "string" && $sys.tlsNameSessions(this.#built?.id, text);
    this.#change("setSessionIdContext", text, !isDone);
  }
  setTicketKeys(keys) {
    const isPlain = this.#isPrivate && ArrayBuffer.isView(keys) && keys.byteLength;
    const copy = isPlain && $sys.tlsTicketKeys(this.#built?.id, ownBytes(keys));
    this.#change("setTicketKeys", copy || keys, !copy);
  }
  getTicketKeys() {
    const keys = $sys.tlsTicketKeys(SecureContext.idOf(this));
    if (this.#isPrivate) this.#change("setTicketKeys", Buffer.from(keys), false);
    return keys;
  }
  get _external() {
    return void this.#built;
  }
}
const { idOf } = SecureContext;
$likeNativeClass(SecureContext);
Object.defineProperty(SecureContext.prototype, "constructor", {
  value: SecureContext,
  writable: true,
  configurable: true,
});
$isSecureContext = o =>
  o instanceof SecureContext || Object.getOwnPropertyDescriptor(o, "context")?.value instanceof SecureContext;
$provide("SecureContext.bind.ts:SecureContext", SecureContext);
/** A program may give the object another context later, in either tier. So its members stay here. */
function makeSecureContext() {
  const { prototype } = $inEngine("node:tls.SecureContext");
  const ask = (name, ...args) => Reflect[name](this, ...args);
  return $prelude.engine("shareSecureContext", prototype, ask, ...Object.entries(this).flat());
}

/** Takes a createSecureContext of the engine's code. The sockets here cannot use what that returns, so it is made again. */
function withOwnContexts(create, { prototype }) {
  function apply(_, self, args) {
    const made = Reflect.apply(create, self, args);
    const [options, ...changes] = ($prelude.isHost(made) && $prelude.engine("contextSteps", made)) || [];
    if (!options) return made;
    const context = SecureContext.createPrivate({ __proto__: null, ...options });
    for (const [name, value] of changes) context[name](value);
    const own = { __proto__: prototype, ...made, context };
    return ($prelude.crossesAs(own, makeSecureContext), own);
  }
  return new Proxy(create, { __proto__: null, apply });
}

const releaser = id => () => $sys.serverNamesFree(id);
/** What addContext() has been given. */
class ServerNames {
  #id = $sys.serverNames();
  #token = $prelude.whenUnused(releaser(this.#id));
  #numbers = new Map();
  #values = [undefined];
  add(pattern, value) {
    const number = this.#numbers.get(pattern) ?? this.#values.length;
    (this.#numbers.set(pattern, number), (this.#values[number] = value));
    $sys.serverNamesAdd(this.#id, pattern, number);
  }
  find(name) {
    return this.#values[$sys.serverNamesFind(this.#id, Buffer.from(name, "latin1"))];
  }
  static select(map, name) {
    if (!(map instanceof Map) || typeof name !== "string") return;
    const names = new ServerNames();
    map.forEach((value, pattern) => names.add(pattern, value));
    const found = names.find(name);
    return (names.#token.release(), (names.#token.release = undefined), found);
  }
}
$provide("NodeTLS.cpp:selectServerName", ServerNames.select);
/** The options of each connection that it accepts. */
function optionsOfListener(given, isOfHttp) {
  const options = $optionsIn(given);
  const secureContext = options.secureContext ?? SecureContext.createPrivate(given);
  if (!isOfHttp && options.requestCert && !SecureContext.requestsCertificate(secureContext)) {
    const message = "TLSOptions.requestCert needs a secureContext that was created with requestCert";
    throw require("./errors").codedError(TypeError, "ERR_INVALID_ARG_VALUE", message);
  }
  const rejectUnauthorized = !!options.requestCert && !!options.rejectUnauthorized;
  const ALPNProtocols = options.ALPNProtocols && Buffer.from(bytesOf(options.ALPNProtocols));
  return (idOf(secureContext), { __proto__: null, secureContext, rejectUnauthorized, ALPNProtocols, names: undefined });
}
function addServerName({ tls }, pattern, context) {
  if (tls) (idOf(context), (tls.names ??= new ServerNames()).add(pattern, context));
}
$provide("Listener.bind.ts:addServerName", addServerName);
$provide("Listener.bind.ts:setSecureContext", ({ tls }, context) => {
  if (tls) (idOf(context), (tls.secureContext = context));
});
$provide("socket_body.bind.ts:usePsk", (handle, hint) =>
  handle instanceof SecureHandle ? (handle.usePresharedKey(hint) ?? true) : true,
);

const { Handle, bytesOf } = require("./handles");
/** The questions of StaticTLSServers.h, and the answers to the first that are not contexts. */
const [SERVER_NAME, PROTOCOL] = [0, 1];
const [DEFAULT_CONTEXT, PENDING, REFUSED] = [0, -1, -2];
const DISCONNECTED = "Client network socket disconnected before secure TLS connection was established";
// prettier-ignore
const GROUPS = { "X25519": ["X25519", 253], "P-256": ["prime256v1", 256], "P-384": ["secp384r1", 384], "P-521": ["secp521r1", 521] };
class SecureHandle extends Handle {
  /** The plain handle whose channel this has taken over. */
  raw = undefined;
  checksName = false;
  #options;
  #name;
  #session;
  /** The channel, even if a connection of node:http stands in between. */
  #tls;
  #isServer = false;
  #rejects = false;
  #usesPresharedKey = false;
  #hasOwnCertificate = false;
  #isDeciding = false;
  #isDecided = false;
  #pausesWhenDecided = false;
  /** Over a stream that it is given, only the session of its options counts. */
  #ignoresSession = false;
  /** How many handshakes are asking the program something. */
  static answers = 0;
  /** What waits while the handshake asks something. */
  #afterAnswer;
  wrap(below, options, pauses) {
    [this.#isDecided, this.#pausesWhenDecided, this.#ignoresSession] = [false, !!pauses, this.isOpen];
    [this.#options, this.#name, this.#rejects] = [options, options.serverName, !!options.rejectUnauthorized];
    this.channel = this.#tls = new (require("./channels").SecureChannel)(below, this);
    this.#tls.isPaced = true;
  }
  /** Makes it the server's side. */
  accept() {
    const { secureContext, ALPNProtocols } = this.#options;
    const { alpnCallback } = $optionsIn(this.handlers);
    const protocols = ALPNProtocols && bytesOf(ALPNProtocols);
    this.#isServer = true;
    this.#tls.adopt($sys.tlsAccept(idOf(secureContext), protocols, !!alpnCallback));
    this.#tls.answer = this.#answer.bind(this);
    this.#tls.acceptor = $optionsIn(this).listener;
    this.#rejects ||= this.#ask("needs certificate");
  }
  #connect() {
    const { secureContext, ALPNProtocols } = this.#options;
    const [name, session] = [this.#name, this.#session];
    const protocols = ALPNProtocols && bytesOf(ALPNProtocols);
    const checked = this.checksName ? name : "";
    this.#session = undefined;
    this.#tls.adopt($sys.tlsOpen(idOf(secureContext), name, protocols, session, this.#rejects, checked, true));
    if (this.#usesPresharedKey) this.usePresharedKey("");
  }
  onOpen() {
    this.#ignoresSession = false;
    try {
      super.onOpen();
      if (this.channel && !this.#isServer) this.#connect();
    } catch (error) {
      return (this.onFailure(error), this.close());
    }
    this.#tls.goOn();
  }
  usePresharedKey(hint) {
    this.#usesPresharedKey = true;
    this.#tls.answer ??= this.#answer.bind(this);
    return $sys.tlsUsePresharedKey(this.#tls.id, hint);
  }
  setVerifyMode(requests, rejects) {
    this.#rejects = rejects && (requests || !this.#isServer);
    $sys.tlsSetVerification(this.#tls?.id, requests, rejects);
  }
  setKeyCert(context) {
    if (!this.channel) return;
    if (!(context instanceof SecureContext)) throw new Error("setKeyCert requires a SecureContext");
    if (!$sys.tlsSetKeyAndCertificate(this.#tls.id, idOf(context))) throw new Error("SetKeyCert");
    this.#hasOwnCertificate = true;
  }
  #answer(question, name, offer) {
    ((this.#afterAnswer = []), SecureHandle.answers++);
    try {
      if (question === SERVER_NAME) return this.#chooseContext(name);
      return question === PROTOCOL ? this.#chooseProtocol(name, offer) : this.#choosePresharedKey(name);
    } finally {
      SecureHandle.answers--;
      const waiting = this.#afterAnswer;
      if ((waiting.length || (question !== SERVER_NAME && this.#tls.isInEvent)) && this.channel?.fd >= 0)
        $prelude.runJobs();
      this.#afterAnswer = undefined;
      for (const f of waiting) f();
    }
  }
  close(_, resets) {
    this.#afterAnswer ? this.#afterAnswer.push(() => this.close(_, resets)) : super.close(_, resets);
  }
  #chooseContext(name) {
    const { serverName } = $optionsIn(this.handlers);
    this.#name = name;
    if (!serverName) return this.#listedContext();
    const chosen = serverName($optionsIn(this).listener?.data ?? this.data, name, this);
    if (chosen === true) return PENDING;
    return chosen == null || chosen instanceof SecureContext ? this.#idOfChoice(chosen) : REFUSED;
  }
  #listedContext() {
    const found = $optionsIn(this.#options).names?.find(this.#name);
    return found ? idOf(found) : DEFAULT_CONTEXT;
  }
  #idOfChoice(context) {
    if (context && !SecureContext.isUsable(context)) return REFUSED;
    return context ? idOf(context) : this.#hasOwnCertificate ? DEFAULT_CONTEXT : this.#listedContext();
  }
  resumeSNI(context, refuses) {
    const id = this.#idOfChoice(context);
    if (!$sys.tlsResolveName(this.#tls.id, Math.max(id, DEFAULT_CONTEXT), !!refuses || id === REFUSED)) return;
    this.#tls.wantsEnd && !this.#tls.waiting ? this.#tls.onClose(0) : this.#tls.goOn();
  }
  #chooseProtocol(name, offer) {
    const chosen = this.handlers.alpnCallback(this, name, offer);
    if (typeof chosen !== "string") return chosen === false;
    const bytes = Buffer.from(`\0${chosen}`);
    bytes[0] = bytes.length - 1;
    return ($sys.tlsSetProtocols(this.#tls.id, bytes), bytes.length > 1 && bytes.length <= 256);
  }
  #choosePresharedKey(peerName) {
    try {
      const { psk, identity } = $optionsIn(this.handlers.pskCallback(this, peerName ?? null) ?? {});
      return psk ? $sys.tlsAnswerPresharedKey(this.#tls.id, ownBytes(psk), identity) : 0;
    } catch (error) {
      this.onFailure(error);
      // node:net closes it in a job, and the peer then gets no alert.
      if (this.channel?.fd >= 0) $prelude.runJobs();
      return 0;
    }
  }
  /** One read may have several events, and each is followed by its jobs. */
  finishEvent() {
    if (this.#tls.isInEvent) $prelude.runJobs();
  }
  onRecords(size) {
    if (this.raw) this.raw.bytesRead += size;
  }
  abandon() {
    const { raw } = this;
    if (this.#afterAnswer || !super.abandon()) return false;
    if (raw) raw.channel = raw.above = this.raw = undefined;
    if (raw) $prelude.soon(() => raw.channel || raw.onClose(0));
    return true;
  }
  onHandshake(isComplete, error) {
    const tls = this.#tls;
    const isRefused = !isComplete || (!!error && this.#rejects);
    [this.#isDeciding, this.#isDecided] = [!isRefused, true];
    if (this.#pausesWhenDecided) this.pause();
    this.handlers.handshake(this, isComplete, error && Object.assign(error, { errno: 0 }));
    if (!this.#isServer || isRefused) this.finishEvent();
    this.#isDeciding = false;
    // node:net has not accepted the server if checkServerIdentity has thrown.
    if (tls === this.#tls && (isRefused || this.data.secureConnecting)) this.close();
  }
  onRenegotiated(error) {
    this.handlers.handshake(this, true, error && Object.assign(error, { errno: 0 }));
    this.finishEvent();
  }
  /** Its socket, or the one below that, is being destroyed. The close may come a turn later. */
  onDestroy() {
    if (this.#isDeciding) this.#tls.dropLastMessage();
    if (this.channel?.fd >= 0) this.#tls.isCut = true;
  }
  onEstablished() {
    // Any other stream is in the middle of an event.
    if (this.#isServer && this.channel?.fd >= 0) $prelude.runJobs();
  }
  onEvent(isSession, x) {
    if (isSession) ((this.#session = x), this.#isServer || this.tell(this.handlers.session, Buffer.from(x)));
    else this.tell(this.handlers.keylog, Buffer.from(`${x}\n`));
    if (isSession && !this.#isServer) this.finishEvent();
  }
  onFailure(error) {
    this.handlers.error(this, error);
  }
  #owesFailure(errno) {
    // The program has ended this socket or the one below, and the peer has only answered that.
    const hasLeft = this.raw && !errno && this.#tls.below.wantsEnd;
    return this.#isServer && !this.#isDecided && !hasLeft;
  }
  #failAsDisconnected() {
    this.#isDecided = true;
    this.handlers.handshake(this, false, require("./channels").codedError("ECONNRESET", DISCONNECTED));
  }
  /** The socket is still open for this, so that a listener finds the address of the peer. */
  onEarlyEnd() {
    if (this.channel?.fd >= 0 && this.#owesFailure(0)) (this.#failAsDisconnected(), $prelude.runJobs());
  }
  onClose(errno) {
    if (this.#owesFailure(errno)) ((this.channel = undefined), this.#failAsDisconnected());
    super.onClose(errno);
    this.raw?.onClose(0);
  }
  /** Once node:net has accepted the peer, output need not wait for the end of that event. */
  #releaseOutput() {
    if (this.#isDeciding && !this.data.secureConnecting && !this.#tls.isClosed) this.#tls.isEstablished = true;
  }
  writeBuffered(chunk, encoding) {
    return (this.#releaseOutput(), super.writeBuffered(chunk, encoding));
  }
  shutdown() {
    (this.#releaseOutput(), super.shutdown());
  }
  pause() {
    if (this.#isDeciding || this.#tls?.isEstablished) super.pause();
  }

  #ask(...question) {
    return $sys.tlsAsk(this.#tls?.id, ...question);
  }
  get alpnProtocol() {
    return this.#ask("protocol") || false;
  }
  getServername() {
    return (this.#isServer && this.#ask("name")) || this.#name || undefined;
  }
  setServername(name) {
    if (name && this.channel?.isEstablished) throw new Error("Already started.");
    this.#name = name;
  }
  getSession() {
    return this.#session ? Buffer.from(this.#session) : this.#ask("session");
  }
  setSession(session) {
    if (!this.channel?.id && !this.#ignoresSession) this.#session = ownBytes(session);
  }
  isSessionReused() {
    return !!this.#ask("reused");
  }
  getTLSTicket() {
    return this.#ask("ticket", 0, "", this.getSession());
  }
  getTLSVersion() {
    return this.#ask("version");
  }
  getCipher() {
    const [name = null, standardName = null, least] = this.#ask("cipher") ?? [];
    const version = name && (least > 0x302 ? `TLSv1.${least - 0x301}` : name.startsWith("ECDHE") ? "TLSv1.0" : "SSLv3");
    return this.channel && { name, standardName, version };
  }
  getEphemeralKeyInfo() {
    if (this.#isServer) return null;
    const name = (!this.isSessionReused() || this.getTLSVersion() === "TLSv1.3") && this.#ask("group");
    if (!name) return this.channel ? {} : null;
    return GROUPS[name] ? { type: "ECDH", name: GROUPS[name][0], size: GROUPS[name][1] } : { type: "TLSGroup", name };
  }
  getSharedSigalgs() {
    return [];
  }
  getTLSFinishedMessage() {
    return this.#ask("finished", 0);
  }
  getTLSPeerFinishedMessage() {
    return this.#ask("finished", 1);
  }
  exportKeyingMaterial(length, label, context) {
    const bytes = this.#ask("material", length, label, context && ownBytes(context));
    if (!bytes && this.channel) throw new Error("Failed to export keying material");
    return bytes;
  }
  setMaxSendFragment(size) {
    return size >= 512 && size <= 16384 && this.#ask("fragment", size);
  }
  disableRenegotiation() {
    this.#ask("no renegotiation");
  }
  getPeerCertificate(isAbbreviated = true) {
    return require("./certificates").peerCertificate(this.#tls?.id, !isAbbreviated);
  }
  getCertificate() {
    const der = this.#ask("certificate");
    return der && require("./certificates").legacyObject(der);
  }
  getX509Certificate() {
    const der = this.#ask("certificate");
    return der && new (require("node:crypto").X509Certificate)(der);
  }
}
$hidesFields(SecureHandle, "TLSSocket");

module.exports = { SecureHandle, addServerName, withOwnContexts, makeSecureContext, optionsOfListener };
