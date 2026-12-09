"use dough";
import * as raw from "node:io/tls";
import { isIP } from "node:net";
import { addAbortSignal } from "node:stream";
import { domainToASCII } from "node:url";
import { connect as dial, kHasNews, normalized, Server as Listener, Socket } from "./net-sockets.ts";

const errors = require("internal/errors"), certificates = require("internal/certificates");
const VERSIONS = ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"], GROUPS = [0x1d, 0x17, 0x18, 0x19, 0x11ec, 0x202], ENDED = 2, FAILED = 3;
const kSettled = Symbol("settled"), kSecure = Symbol("secure"), kTrouble = Symbol("trouble"), kBegin = Symbol("begin"), kJudge = Symbol("judge");

export const CLIENT_RENEG_LIMIT = 3, CLIENT_RENEG_WINDOW = 600, DEFAULT_ECDH_CURVE = "auto", DEFAULT_MIN_VERSION = "TLSv1.2", DEFAULT_MAX_VERSION = "TLSv1.3";
export const DEFAULT_CIPHERS =
  "TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:" +
  "ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-SHA256:ECDHE-RSA-AES256-SHA384:HIGH:!aNULL:!eNULL:!EXPORT:!DES:!RC4:!MD5:!PSK:!SRP:!CAMELLIA";

export function getCiphers() {
  return "aes128-gcm-sha256 aes128-sha aes256-gcm-sha384 aes256-sha des-cbc3-sha ecdhe-ecdsa-aes128-gcm-sha256 ecdhe-ecdsa-aes128-sha ecdhe-ecdsa-aes128-sha256 ecdhe-ecdsa-aes256-gcm-sha384 ecdhe-ecdsa-aes256-sha ecdhe-ecdsa-chacha20-poly1305 ecdhe-psk-aes128-cbc-sha ecdhe-psk-aes256-cbc-sha ecdhe-psk-chacha20-poly1305 ecdhe-rsa-aes128-gcm-sha256 ecdhe-rsa-aes128-sha ecdhe-rsa-aes128-sha256 ecdhe-rsa-aes256-gcm-sha384 ecdhe-rsa-aes256-sha ecdhe-rsa-chacha20-poly1305 psk-aes128-cbc-sha psk-aes256-cbc-sha tls_aes_128_gcm_sha256 tls_aes_256_gcm_sha384 tls_chacha20_poly1305_sha256".split(" ");
}

function ofLibrary(library, reason) {
  const [message, from] = raw.worded(library, reason);
  return Object.assign(new Error(message), { library: from, function: "OPENSSL_internal", reason, code: (library === "SSL" ? "ERR_" : "ERR_OSSL_") + library + (library && "_") + reason });
}

function ofFlaw(code) {
  const [message, isOdd] = raw.flawWorded(code);
  return Object.assign(new Error(message), { code: isOdd ? "UNSPECIFIED" : code });
}

function pemsIn(given, name, open = it => it) {
  const one = it => {
    if (typeof it !== "string" && !ArrayBuffer.isView(it)) $$mustBe(name, "of type string or an instance of Buffer, TypedArray, or DataView", it);
    return open(typeof it === "string" ? it : Buffer.from(it.buffer, it.byteOffset, it.byteLength).toString("latin1"));
  };
  return Array.isArray(given) ? given.map(it => one(it) + "\0").join("") : given ? one(given) : "";
}

function keysIn({ key, passphrase }) {
  const opener = phrase => pem => {
    try {
      return pem.includes("ENCRYPTED") ? certificates.unlocked(pem, phrase) : pem;
    } catch {
      throw ofLibrary("", "BAD_DECRYPT");
    }
  };
  return Array.isArray(key) ? key.map(it => pemsIn([it?.pem ?? it], "options.key", opener(it?.passphrase ?? passphrase))).join("") : pemsIn(key, "options.key", opener(passphrase));
}

function versionOf(name, bound) {
  if (!VERSIONS.includes(name)) throw $$coded("TypeError", "ERR_TLS_INVALID_PROTOCOL_VERSION", `${JSON.stringify(name)} is not a valid ${bound} TLS protocol version`);
  return 0x301 + VERSIONS.indexOf(name);
}

export class SecureContext {
  constructor(options = {}) {
    errors.expectObject(options, "options");
    $$check([options.pfx, options.secureProtocol, options.secureOptions, options.privateKeyEngine, options.clientCertEngine, options.sessionIdContext].every(it => !it));
    const { ca, ciphers, ecdhCurve = "auto", sigalgs = "", sessionTimeout = 0, ticketKeys } = options;
    if (ciphers != null) errors.expectString(ciphers, "options.ciphers");
    const old = ciphers?.split(":").filter(it => !it.startsWith("TLS_")).join(":"), least = versionOf(options.minVersion ?? DEFAULT_MIN_VERSION, "minimum");
    const versions = (ciphers && old === "" ? 0x304 : least) * 65536 + versionOf(options.maxVersion ?? DEFAULT_MAX_VERSION, "maximum");
    const flags = +!!options.allowPartialTrustChain + 2 * +!!options.honorCipherOrder + 4 * +!!options.requestCert;
    const [trusted, cert] = [ca ? pemsIn(ca, "options.ca") : null, pemsIn(options.cert, "options.cert")];
    const made = raw.settle(cert, keysIn(options), trusted, pemsIn(options.crl, "options.crl"), old || null, ecdhCurve, sigalgs, versions, flags, sessionTimeout);
    if (Array.isArray(made)) {
      const [library, reason, message] = made;
      if (message === "" || message === "Invalid ciphers") throw ofLibrary(library, reason);
      throw Object.assign(new Error(message), { code: message.startsWith("Failed to") ? "ERR_CRYPTO_OPERATION_FAILED" : "ERR_BORINGSSL" });
    }
    if (ticketKeys) raw.ticketKeys(made, ticketKeys);
    const addCACert = pem => {
      if (!raw.trustToo(made, `${pem}`)) throw new Error("Invalid CA certificate");
    };
    Object.assign(this, { context: { addCACert }, servername: options.servername });
    Object.defineProperty(this, kSettled, { value: made });
  }
}

export function createSecureContext(options) {
  return new SecureContext(options);
}

function settledOf(given) {
  return (given instanceof SecureContext ? given : new SecureContext(given))[kSettled];
}

function protocolsIn(wire) {
  const all = [];
  for (let at = 0; at < wire.length; at += 1 + wire[at]) all.push(wire.toString("latin1", at + 1, at + 1 + wire[at]));
  return all;
}

export function convertALPNProtocols(protocols, into) {
  if (ArrayBuffer.isView(protocols)) into.ALPNProtocols = Buffer.from(Buffer.from(protocols.buffer, protocols.byteOffset, protocols.byteLength));
  if (!Array.isArray(protocols)) return;
  const parts = protocols.map((it, i) => {
    const bytes = Buffer.from(it);
    if (bytes.length > 255) throw $$coded("RangeError", "ERR_OUT_OF_RANGE", `The byte length of the protocol at index ${i} exceeds the maximum length. It must be <= 255. Received ${bytes.length}`);
    return Buffer.concat([Buffer.of(bytes.length), bytes]);
  });
  into.ALPNProtocols = Buffer.concat(parts);
}

function labelsOf(name) {
  return name.replace(/\.$/, "").replace(/[A-Z]/g, c => c.toLowerCase()).split(".");
}

function fits(host, pattern) {
  const wanted = labelsOf(pattern ?? ""), [first] = wanted, star = first.indexOf("*");
  if (host.length !== wanted.length || wanted.some(it => it === "" || /[^!-\x7f]/.test(it)) || wanted.slice(1).some((it, i) => it !== host[i + 1])) return false;
  if (star < 0 || first.includes("xn--")) return first === host[0];
  const before = first.slice(0, star), after = first.slice(star + 1);
  return !after.includes("*") && wanted.length > 2 && before.length + after.length <= host[0].length && host[0].startsWith(before) && host[0].endsWith(after);
}

function plainly(address) {
  return isIP(address) === 6 ? new URL(`http://[${address.split("%")[0]}]`).hostname : address;
}

export function checkServerIdentity(host, cert) {
  const others = cert.subjectaltname, listed = others ? (others.match(/(?:[^,"]|"(?:[^"\\]|\\.)*")+/g) ?? []).map(it => it.trim().replace(/"(.*)"$/, all => JSON.parse(all))) : [];
  const names = listed.filter(it => it.startsWith("DNS:")).map(it => it.slice(4)), addresses = listed.filter(it => it.startsWith("IP Address:")).map(it => plainly(it.slice(11)));
  const name = `${host}`.replace(/\.$/, ""), common = cert.subject?.CN, labels = labelsOf(domainToASCII(name) || name);
  let reason;
  if (isIP(name)) reason = !addresses.includes(plainly(name)) && `IP: ${name} is not in the cert's list: ${addresses.join(", ")}`;
  else if (names.length > 0) reason = !names.some(it => fits(labels, it)) && `Host: ${name}. is not in the cert's altnames: ${others}`;
  else if (common) reason = ![common].flat().some(it => fits(labels, it)) && `Host: ${name}. is not cert's CN: ${common}`;
  else reason = "Cert does not contain a DNS name";
  if (reason) return Object.assign($$coded("Error", "ERR_TLS_CERT_ALTNAME_INVALID", "Hostname/IP does not match certificate's altnames: " + reason), { reason, host: name, cert });
}

export class TLSSocket extends Socket {
  #below;
  #options;
  #layer;
  #unread = Buffer.alloc(0);
  #sent = 0;
  #isAsking = false;
  #hasFailed = false;
  #protocols;
  encrypted = true;
  authorized = false;
  authorizationError = null;
  alpnProtocol = null;
  servername = null;
  secureConnecting = true;

  constructor(below, options = {}) {
    $$check(below && !options.pskCallback && !options.requestOCSP);
    $$unheeded(options, "minDHSize certFile keyFile caFile");
    super({ allowHalfOpen: options.allowHalfOpen ?? below.allowHalfOpen, highWaterMark: options.highWaterMark });
    const wire = {};
    convertALPNProtocols(options.ALPNProtocols, wire);
    [this.#below, this.#options, this.#protocols] = [below, { ...options, settled: settledOf(options.secureContext ?? options) }, protocolsIn(wire.ALPNProtocols ?? []).join("\0")];
    [this.connecting, this.server, below.allowHalfOpen] = [!!below.connecting, options.server, true];
    below.on("error", e => (e.code === "ECONNRESET" && this.secureConnecting ? this.#left() : this.destroy(e))).on("close", () => (this.writableEnded || this.secureConnecting ? this.#left() : this.destroy()));
    below.on("data", chunk => this.#take(chunk)).on("end", () => this.#left());
    for (const name of ["lookup", "timeout"]) below.on(name, (...args) => this.emit(name, ...args));
    if (below.connecting) below.once("connect", () => ((this.connecting = false), this.emit("connect"), this.emit("ready")));
    if (options.signal) addAbortSignal(options.signal, this);
    if (options.isServer) this[kBegin]();
  }

  [kBegin]() {
    if (this.connecting) return void this.#below.once("connect", () => this[kBegin]());
    if (this.destroyed) return;
    const { isServer, settled, servername, host, session, requestCert, rejectUnauthorized, needsProtocol = true, server } = this.#options;
    const logsKeys = this.listenerCount("keylog") + (server?.listenerCount("keylog") ?? 0) > 0, name = servername ?? (host && !isIP(host) ? host : "");
    this.#layer = isServer ? raw.server(settled, this.#protocols, !!requestCert, !!rejectUnauthorized, needsProtocol, logsKeys) : raw.client(settled, name, this.#protocols, session, logsKeys);
    this.#flush();
    this.#below.resume();
  }

  get _secureEstablished() {
    return !this.secureConnecting;
  }

  [kHasNews]() {
    return this.#below[kHasNews]?.();
  }

  #flush(done) {
    const bytes = raw.outgoing(this.#layer);
    if (bytes.length > 0 && this.#below.writable) this.#below.write(bytes, done);
    else if (done) process.nextTick(done);
  }

  [kTrouble](e) {
    if (this.#hasFailed) return;
    this.#hasFailed = true;
    if (this.secureConnecting && this.server) this.server.emit("tlsClientError", e, this);
    else if (this.secureConnecting) this.destroy(e);
    else this.emit("error", e);
  }

  #left() {
    if (this.destroyed) return;
    if (!this.secureConnecting) return void this.push(null);
    if (this.#layer === undefined && !this.connecting) return void this.destroy();
    const { isServer, path, host, port, localAddress } = this.#options;
    if (isServer) return this[kTrouble](Object.assign(new Error("socket hang up"), { code: "ECONNRESET" })), this.destroy();
    const e = Object.assign(new Error("Client network socket disconnected before secure TLS connection was established"), { code: "ECONNRESET", path, host, port, localAddress });
    this.once("end", () => this[kTrouble](e)).push(null);
    this.read(0);
  }

  #ask(offered) {
    const { SNICallback, ALPNCallback } = this.#options, servername = raw.about(this.#layer)[3], protocols = protocolsIn(offered);
    const chosen = ALPNCallback && protocols.length > 0 ? (ALPNCallback.call(this, { servername: servername || undefined, protocols }) ?? "") : undefined;
    const answer = (e, context) => {
      if (this.destroyed) return;
      if (e) return this[kTrouble](e), this.destroy();
      this.#isAsking = false;
      raw.answer(this.#layer, context ? settledOf(context) : undefined, chosen);
      this.#take(Buffer.alloc(0));
    };
    $$check(!chosen || protocols.includes(chosen));
    this.#isAsking = true;
    if (SNICallback && servername) SNICallback(servername, answer);
    else answer();
  }

  #secure() {
    const [, flaw, protocol, name, isResumed] = raw.about(this.#layer), { isServer, requestCert, rejectUnauthorized, servername, host, checkServerIdentity: judge } = this.#options;
    [this.alpnProtocol, this.servername] = [protocol || false, name || false];
    if (isServer ? requestCert : judge) {
      const wrong = flaw ? ofFlaw(flaw) : isServer || isResumed ? undefined : judge(servername || host || "localhost", this.getPeerCertificate(true));
      [this.authorized, this.authorizationError] = [!wrong, wrong ? wrong.code || wrong.message : null];
      if (wrong && rejectUnauthorized) return this[kTrouble](wrong), this.destroy();
    }
    this.secureConnecting = false;
    this.#flush();
    this.emit("secure");
    if (isServer) this.server?.emit("secureConnection", this);
    else this.emit("secureConnect");
    this.emit(kSecure);
  }

  #take(chunk) {
    this.#unread = this.#unread.length === 0 ? chunk : Buffer.concat([this.#unread, chunk]);
    for (const layer = this.#layer; layer && !this.destroyed && !this.#isAsking; ) {
      const count = raw.give(layer, this.#unread), offered = raw.question(layer), state = raw.stateOf(layer);
      this.#unread = this.#unread.subarray(count);
      if (offered) return this.#ask(offered);
      const news = raw.news(layer), plain = raw.plain(layer);
      for (const line of news) if (typeof line === "string") this.emit("keylog", Buffer.from(line)), this.server?.emit("keylog", Buffer.from(line), this);
      if (this.secureConnecting && state & 1) this.#secure();
      if (this.destroyed) return;
      this.#flush();
      for (const session of news) if (typeof session !== "string") this.emit("session", session);
      this.bytesRead += plain.length;
      if (plain.length > 0 && !this.push(plain)) this.#below.pause();
      if (state >> 1 === FAILED) return this.#fail(raw.about(layer)[0]);
      if (state >> 1 === ENDED) return this.#left();
      if (this.#unread.length === 0) return;
    }
  }

  #fail(code) {
    if (code === "ERR_SSL_SSLV3_ALERT_CLOSE_NOTIFY") return this.#left();
    const wasSecure = !this.secureConnecting;
    this[kTrouble](code.startsWith("ERR_SSL_") ? ofLibrary("SSL", code.slice(8)) : ofFlaw(code));
    if (!wasSecure) this.destroy();
  }

  _read() {
    if (this.#layer) this.#below.resume();
  }

  _write(chunk, encoding, done) {
    if (this.secureConnecting) return void this.once(kSecure, () => this._write(chunk, encoding, done));
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
    this.#sent += bytes.length;
    raw.send(this.#layer, bytes);
    this.#flush(done);
  }

  _final(done) {
    if (this.secureConnecting) return void this.once(kSecure, () => this._final(done));
    raw.end(this.#layer);
    this.#flush();
    this.#below.end(() => done());
  }

  _destroy(e, done) {
    this.connecting = false;
    if (this.#layer) raw.destroy(this.#layer);
    this.#below.destroy();
    done(e);
    process.nextTick(() => this.emit("close", !!e));
  }

  connect() {
    $$lacking();
  }

  setTimeout(ms, done) {
    this.#below.setTimeout(ms);
    this.timeout = ms;
    if (done !== undefined) this[ms === 0 ? "removeListener" : "once"]("timeout", done);
    return this;
  }

  get pending() {
    return !!this.#below.pending;
  }

  get bytesWritten() {
    return this.#sent;
  }

  #about(at) {
    return this.#layer && !this.destroyed ? raw.about(this.#layer)[at] : null;
  }

  getProtocol() {
    return VERSIONS[this.#about(5) - 0x301] ?? null;
  }

  getCipher() {
    const since = this.#about(9);
    return { name: this.#about(7), standardName: this.#about(8), version: !since ? null : since > 0x301 ? VERSIONS[since - 0x301] : this.#about(10) ? "TLSv1.0" : "SSLv3" };
  }

  getEphemeralKeyInfo() {
    const at = GROUPS.indexOf(this.#about(6));
    if (this.#options.isServer || this.destroyed) return null;
    if (at < 0 || (this.#about(4) && this.#about(5) < 0x304)) return {};
    return { type: at < 4 ? "ECDH" : "TLSGroup", name: ["X25519", "prime256v1", "secp384r1", "secp521r1", "X25519MLKEM768", "MLKEM1024"][at], size: [253, 256, 384, 521][at] };
  }

  isSessionReused() {
    return !!this.#about(4);
  }

  getPeerCertificate(isDetailed) {
    if (this.destroyed) return null;
    const all = this.#layer ? raw.peers(this.#layer) : [];
    return all.length === 0 ? {} : isDetailed ? certificates.chainOf(all, subject => raw.trusted(this.#layer, subject)) : certificates.legacyOf(all[0]);
  }

  getPeerX509Certificate() {
    const der = this.#layer && raw.peers(this.#layer)[0];
    return der && certificates.x509Of(der);
  }

  getCertificate() {
    const der = this.#layer && raw.own(this.#layer);
    return this.destroyed ? null : der ? certificates.legacyOf(der) : {};
  }

  getX509Certificate() {
    const der = this.#layer && raw.own(this.#layer);
    return der && certificates.x509Of(der);
  }

  getFinished() {
    return this.#layer && raw.finished(this.#layer)[0];
  }

  getPeerFinished() {
    return this.#layer && raw.finished(this.#layer)[1];
  }

  getSession() {
    return (this.#layer && raw.latest(this.#layer)[0]) ?? this.#options.session;
  }

  getTLSTicket() {
    const ticket = this.#layer && raw.latest(this.#layer)[1];
    return ticket?.length > 0 ? ticket : undefined;
  }

  getSharedSigalgs() {
    return [];
  }

  exportKeyingMaterial(length, label, context) {
    errors.expectInteger(length, "length", 1, 4294967295);
    errors.expectString(label, "label");
    if (this.secureConnecting) throw $$coded("Error", "ERR_TLS_INVALID_STATE", "TLS socket connection must be securely established");
    return raw.exported(this.#layer, length, label, context);
  }

  setMaxSendFragment(size) {
    errors.expectInteger(size, "size", -2147483648, 2147483647);
    if (size < 512 || size > 16384) return false;
    $$check(this.#layer);
    raw.limit(this.#layer, size);
    return true;
  }

  setServername(name) {
    errors.expectString(name, "name");
    if (this.#options.isServer) throw $$coded("Error", "ERR_TLS_SNI_FROM_SERVER", "Cannot issue SNI from a TLS server-side socket");
    $$check(!this.#layer);
    this.#options.servername = name;
  }

  setSession(session) {
    $$check(!this.#layer);
    this.#options.session = typeof session === "string" ? Buffer.from(session, "latin1") : session;
  }

  disableRenegotiation() {
    if (this.#layer) raw.refuseToRenegotiate(this.#layer);
  }

  enableTrace() {}

  static {
    for (const name of ["localAddress", "localFamily", "localPort", "remoteAddress", "remoteFamily", "remotePort"]) {
      Object.defineProperty(this.prototype, name, {
        get() {
          return this.#below[name];
        },
      });
    }
    for (const name of ["ref", "unref", "setNoDelay", "setKeepAlive"]) {
      Object.defineProperty(this.prototype, name, {
        value(...args) {
          this.#below?.[name]?.(...args);
          return this;
        },
      });
    }
  }
}

export function connect(...args) {
  const [given, done] = normalized(args), more = [args[1], args[2]].find(it => typeof it === "object" && it !== null);
  const options = { rejectUnauthorized: process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0", checkServerIdentity, ...given, ...more, isServer: false };
  options.rejectUnauthorized ??= true;
  errors.expectFunction(options.checkServerIdentity, "options.checkServerIdentity");
  options.secureContext ??= new SecureContext(options);
  const made = new TLSSocket(options.socket ?? dial({ ...options, signal: undefined, timeout: undefined }), { allowHalfOpen: options.socket?.allowHalfOpen ?? false, ...options });
  if (done) made.once("secureConnect", done);
  if (options.timeout && !options.socket) made.setTimeout(options.timeout);
  process.nextTick(() => made[kBegin]());
  return made;
}

export class Server extends Listener {
  #shared;
  #named = [];

  constructor(options, listener) {
    if (typeof options === "function") [options, listener] = [{}, options];
    if (options != null) errors.expectObject(options, "options");
    const { handshakeTimeout = 120000, allowHalfOpen = false, requestCert, rejectUnauthorized, pauseOnConnect } = (options ??= {});
    if (options.ALPNProtocols && options.ALPNCallback) throw $$coded("TypeError", "ERR_TLS_ALPN_CALLBACK_WITH_PROTOCOLS", "The ALPNCallback and ALPNProtocols TLS options are mutually exclusive");
    errors.expectNumber(handshakeTimeout, "options.handshakeTimeout");
    super({ ...options, pauseOnConnect: false });
    Object.assign(this, { requestCert: requestCert === true, rejectUnauthorized: rejectUnauthorized !== false });
    this.setSecureContext(options);
    const SNICallback = options.SNICallback ?? ((name, done) => done(null, this.#named.findLast(([pattern]) => pattern.test(name))?.[1]));
    this.on("connection", below => {
      const socket = new TLSSocket(below, { ...options, ...this[kJudge](), allowHalfOpen, SNICallback, secureContext: this.#shared, isServer: true, server: this });
      const isLate = () => socket[kTrouble]($$coded("Error", "ERR_TLS_HANDSHAKE_TIMEOUT", "TLS handshake timeout")), timer = setTimeout(isLate, handshakeTimeout).unref();
      socket.once("secure", () => clearTimeout(timer)).once("close", () => clearTimeout(timer));
      if (pauseOnConnect) socket.pause();
    });
    if (listener) this.on("secureConnection", listener);
  }

  [kJudge]() {
    return { requestCert: this.requestCert, rejectUnauthorized: this.rejectUnauthorized };
  }

  setSecureContext(options) {
    errors.expectObject(options, "options");
    this.#shared = new SecureContext({ honorCipherOrder: true, ...options, requestCert: this.requestCert });
  }

  addContext(name, context) {
    if (!name) throw $$coded("Error", "ERR_TLS_REQUIRED_SERVER_NAME", '"servername" is required parameter for Server.addContext');
    const pattern = name.replace(/[.^$+?\-\\[\]{}]/g, "\\$&").replaceAll("*", "[^.]*");
    this.#named.push([new RegExp(`^${pattern}$`), context instanceof SecureContext ? context : new SecureContext(context)]);
  }

  getTicketKeys() {
    return raw.ticketKeys(this.#shared[kSettled], undefined);
  }

  setTicketKeys(keys) {
    raw.ticketKeys(this.#shared[kSettled], keys);
  }
}

export function createServer(options, listener) {
  return new Server(options, listener);
}

$$old(SecureContext, false);
$$old(TLSSocket, false);
$$old(Server, true);

$$lacks(Server.prototype, "key cert ca crl allowPartialTrustChain sessionIdContext sessionTimeout ticketKeys sigalgs ecdhCurve passphrase secureOptions _requestCert _rejectUnauthorized servername ALPNProtocols _sharedCreds ciphers secureProtocol minVersion maxVersion _handshakeTimeout");
