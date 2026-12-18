// What node:tls needs of native code, for clients.

const { VERSIONS, contextFor, defaults, ownBytes } = require("./contexts");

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
$provide("node_tls_binding.bind.ts:getDefaultCACertificateTypes", () =>
  ["bundled", "system", "extra"].filter((_, n) => $sys.authoritySources()[n] ?? true),
);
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
/** A server gets one of the engine with the same options and changes. */
class SecureContext {
  #options;
  #isPrivate;
  #changes = [];
  #built;
  constructor(options, isPrivate) {
    [this.#options, this.#isPrivate, this.#built] = [options, isPrivate, contextFor(options, isPrivate)];
    $prelude.crossesAs(this, this.#makeReal);
    if (!this.#built) $prelude.engine("list", this);
  }
  #makeReal() {
    const real = realClass().createPrivate(this.#options);
    for (const [name, value] of this.#changes) real[name](value);
    return real;
  }
  #change(name, value, needsEngine) {
    if (needsEngine || $prelude.crossed(this)) return realClass().prototype[name].call(this, value);
    this.#changes.push([name, value]);
  }
  static intern = options => new SecureContext(options, false);
  static createPrivate = options => new SecureContext(options, true);
  static parsePkcs12 = (...args) => realClass().parsePkcs12(...args);
  static builtOf = context => context.#built;
  addCACert(pem) {
    if (!this.#isPrivate) [this.#isPrivate, this.#built] = [true, contextFor(this.#options, true)];
    this.#change(
      "addCACert",
      pem,
      !$sys.tlsAddAuthority(this.#built?.id, ArrayBuffer.isView(pem) ? ownBytes(pem) : pem),
    );
  }
  setSessionIdContext(text) {
    this.#change("setSessionIdContext", text, true);
  }
  setTicketKeys(keys) {
    this.#change("setTicketKeys", keys, true);
  }
  getTicketKeys() {
    return this.#change("getTicketKeys", undefined, true);
  }
}
$provide("SecureContext.bind.ts:SecureContext", SecureContext);
function makeSecureContext() {
  return Object.assign($inEngine("node:tls.createSecureContext")(), this);
}

// prettier-ignore
const GROUPS = { "X25519": ["X25519", 253], "P-256": ["prime256v1", 256], "P-384": ["secp384r1", 384], "P-521": ["secp521r1", 521] };
class SecureHandle extends require("./handles").Handle {
  /** The plain handle whose channel this has taken over. */
  raw = undefined;
  checksName = false;
  #options;
  #name;
  #session;
  #isDeciding = false;
  wrap(below, options) {
    [this.#options, this.#name] = [options, options.serverName];
    this.channel = new (require("./channels").SecureChannel)(below, this);
  }
  onOpen() {
    super.onOpen();
    const { secureContext, ALPNProtocols, rejectUnauthorized } = this.#options;
    const [built, session] = [SecureContext.builtOf(secureContext), this.#session];
    if (!built)
      return this.onFailure(new TypeError("Statically compiled code does not support these options of a TLS client"));
    this.#session = undefined;
    this.channel?.start(
      built.id,
      this.#name,
      ALPNProtocols && ownBytes(ALPNProtocols),
      session,
      !!rejectUnauthorized,
      this.checksName ? this.#name : "",
      true,
    );
  }
  onHandshake(isComplete, error) {
    const isRefused = !isComplete || (!!error && this.#options.rejectUnauthorized);
    this.#isDeciding = !isRefused;
    this.handlers.handshake(this, isComplete, error);
    this.#isDeciding = false;
    // node:net has not accepted the server if checkServerIdentity has thrown.
    if (isRefused || this.data.secureConnecting) this.close();
  }
  onEvent(isSession, x) {
    if (isSession) this.handlers.session(this, Buffer.from((this.#session = x)));
    else this.handlers.keylog(this, Buffer.from(`${x}\n`));
  }
  onFailure(error) {
    this.handlers.error(this, error);
  }
  onClose(errno) {
    super.onClose(errno);
    this.raw?.onClose(0);
  }
  writeBuffered(chunk, encoding) {
    if (this.#isDeciding && !this.data.secureConnecting && this.channel) this.channel.isEstablished = true;
    return super.writeBuffered(chunk, encoding);
  }
  pause() {
    if (this.#isDeciding || this.channel?.isEstablished) super.pause();
  }

  #ask(...question) {
    return $sys.tlsAsk(this.channel?.id, ...question);
  }
  get alpnProtocol() {
    return this.#ask("protocol") || false;
  }
  getServername() {
    return this.#name || undefined;
  }
  setServername(name) {
    if (name && this.channel?.isEstablished) throw new Error("Already started.");
    this.#name = name;
  }
  getSession() {
    return this.#session ? Buffer.from(this.#session) : this.#ask("session");
  }
  setSession(session) {
    if (!this.channel?.id) this.#session = ownBytes(session);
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
    return require("./certificates").peerCertificate(this.channel?.id, !isAbbreviated);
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

module.exports = { SecureHandle, makeSecureContext };
