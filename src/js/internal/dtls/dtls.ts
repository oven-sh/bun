// The options, errors and events of Node.js v26.12.1 lib/internal/dtls/dtls.js, over src/runtime/node/dtls.
const {
  validateBoolean,
  validateFunction,
  validateInteger,
  validateObject,
  validateString,
  validateUint32,
} = require("internal/validators");
const { isIP } = require("internal/net/isIP");
const { kEmptyObject } = require("internal/shared");
const { DTLSEndpointStats, DTLSSessionStats } = require("internal/dtls/stats");
const symbols = require("internal/dtls/symbols");

const kBind: typeof symbols.kBind = symbols.kBind;
const kOwnsEndpoint: typeof symbols.kOwnsEndpoint = symbols.kOwnsEndpoint;
const kPrivateConstructor = symbols.kPrivateConstructor;

const { getPrototypeOf, hasOwn, defineProperty, keys: ObjectKeys, prototype: ObjectPrototype } = Object;
const { alloc, byteLength, concat, from: BufferFrom, isBuffer } = Buffer;
const { equals, fill, indexOf, subarray, toString: BufferToString } = Buffer.prototype;
const { isView } = ArrayBuffer;
const { withResolvers } = Promise;
const FunctionPrototypeBind = Function.prototype.bind;
const ArrayPrototypeJoin = Array.prototype.join;

const ContextHandle = $bindgen("dtls.bind.ts", "DTLSContext");
const EndpointHandle = $bindgen("dtls.bind.ts", "DTLSEndpointHandle");

type ContextHandle = $Bindgen.DTLSContext;
type SessionHandle = $Bindgen.DTLSSessionHandle;
type Options = Record<string, any>;
type Callback = ((argument: any) => unknown) | undefined;

/** `Event` in src/runtime/node/dtls/mod.rs */
const enum Event {
  SessionNew,
  EndpointError,
  EndpointLost,
  Handshake,
  Message,
  Keylog,
  Error,
  Thrown,
  Close,
}

const kMaxKeyingMaterialLength = 65536;
const kMaxPSKIdentityLength = 256;
const kMaxPSKLength = 512;
const kRedacted = "(redacted)";
const kSessionPrefix = BufferFrom("\0nodejs:dtls:session:1\0");
const kServerOnlyOptions = ["pskIdentityHint", "requestCert", "sessionIdContext", "sni", "ticketKeys"];
const kContextOptions = [
  "alpn",
  "ca",
  "cert",
  "ciphers",
  "ecdhCurve",
  "key",
  "passphrase",
  "psk",
  "pskIdentityHint",
  "rejectUnauthorized",
  "requestCert",
  "sessionIdContext",
  "sni",
  "srtp",
  "ticketKeys",
];
const kEndpointOptions = [
  "handshakeTimeout",
  "ipv6Only",
  "maxSessions",
  "maxSessionsPerHost",
  "mtu",
  "reusePort",
  "udpReceiveBufferSize",
  "udpSendBufferSize",
  "udpTTL",
];
const kOtherOptions = ["bindHost", "bindPort", "host", "isServer", "port", "secureContext", "servername", "session"];

let onSessionEvent: (event: Event, session: DTLSSession, argument: any) => void;
let onEndpointEvent: (event: Event, endpoint: DTLSEndpoint, argument: any) => void;
let getDTLSSessionState: (session: DTLSSession) => SessionHandle;
let getDTLSEndpointState: (endpoint: DTLSEndpoint) => object;
let getDTLSEndpointSessions: (endpoint: DTLSEndpoint) => Set<DTLSSession>;
let startSession: (session: DTLSSession) => void;
let endSession: (session: DTLSSession, graceful: boolean, error: unknown) => void;
let bindEndpoint: (endpoint: DTLSEndpoint, host: string, port: number) => void;
let endEndpoint: (endpoint: DTLSEndpoint) => void;
let getContextHandle: (value: unknown) => ContextHandle | undefined;
let forgetSession: (endpoint: DTLSEndpoint, session: DTLSSession) => void;
let listenOnEndpoint: (endpoint: DTLSEndpoint, onsession: Callback, context: ContextHandle) => void;
let connectFromEndpoint: (
  endpoint: DTLSEndpoint,
  context: ContextHandle,
  host: string,
  port: number,
  options: Options,
) => DTLSSession;

function dispatch(event: Event, owner: any, argument: any) {
  if (event < Event.Handshake) onEndpointEvent(event, owner, argument);
  else onSessionEvent(event, owner, argument);
}

function read(object: object, name: string) {
  if (!hasOwn(ObjectPrototype, name)) return object[name];
  for (let holder = object; holder !== null && holder !== ObjectPrototype; holder = getPrototypeOf(holder)) {
    if (hasOwn(holder, name)) return object[name];
  }
}

function copyOptions(into: Options, from: object, names: string[]) {
  for (let i = 0; i < names.length; i++) into[names[i]] = read(from, names[i]);
  return into;
}

/** For a value that can hold a key. A type error prints a primitive, but only the class name of an object. */
function blank(value: unknown) {
  switch (typeof value) {
    case "string":
      return "...";
    case "number":
      return 0;
    case "bigint":
      return 0n;
    default:
      return value;
  }
}

function printableOption(options: Options, name: string) {
  switch (name) {
    case "ca": // One PEM file often holds both a certificate and its key.
    case "cert":
    case "key":
    case "passphrase":
    case "psk":
    case "sni":
    case "ticketKeys":
      return kRedacted;
    default:
      return options[name];
  }
}

function readOptions(given: object, name: string) {
  validateObject(blank(given), name);
  const options = copyOptions({ __proto__: null }, given, kContextOptions);
  return copyOptions(copyOptions(options, given, kEndpointOptions), given, kOtherOptions);
}

function handledPromise<T>() {
  const pending = withResolvers.$call(Promise) as PromiseWithResolvers<T>;
  $pokePromiseAsHandled(pending.promise);
  return pending;
}

function bindListener(listener: unknown, name: string, session: DTLSSession): Callback {
  if (listener === undefined || listener === null) return undefined;
  validateFunction(listener, name);
  return FunctionPrototypeBind.$call(listener as Function, session);
}

function validateView(value: unknown, name: string): asserts value is ArrayBufferView {
  if (!isView(value)) throw $ERR_INVALID_ARG_TYPE(name, ["Buffer", "TypedArray", "DataView"], blank(value));
}

/** In two bytes. */
function encodeLength({ length }: Buffer) {
  return BufferFrom([length >> 8, length]);
}

function viewToBuffer(view: ArrayBufferView) {
  return BufferFrom(view.buffer, view.byteOffset, view.byteLength);
}

class DTLSSession {
  #handle: SessionHandle;
  #endpoint: DTLSEndpoint;
  #verifyHost: string | undefined;
  #stats;
  #opened = handledPromise<{ protocol: string }>();
  #closed = handledPromise<void>();
  #finished = false;
  #peerX509Certificate;
  #onmessage: Callback;
  #onerror: Callback;
  #onhandshake: Callback;
  #onkeylog: Callback;

  constructor(privateSymbol: symbol, handle: SessionHandle, endpoint: DTLSEndpoint, verifyHost?: string) {
    if (privateSymbol !== kPrivateConstructor) throw $ERR_ILLEGAL_CONSTRUCTOR();
    this.#handle = handle;
    this.#endpoint = endpoint;
    this.#verifyHost = verifyHost;
    this.#stats = new DTLSSessionStats(kPrivateConstructor, handle);
    handle.owner = this;
  }

  static {
    getDTLSSessionState = session => session.#handle;

    startSession = session => {
      const failure = session.#handle.start();
      if (failure !== undefined) session.#fail($ERR_INVALID_STATE(failure));
    };

    endSession = (session, graceful, error) => {
      if (graceful) session.#handle.close();
      session.#finish(error);
    };

    onSessionEvent = (event, session, argument) => {
      switch (event) {
        case Event.Message:
          session.#onmessage?.(argument);
          break;
        case Event.Handshake:
          session.#opened.resolve({ protocol: argument });
          session.#onhandshake?.(argument);
          break;
        case Event.Keylog:
          try {
            session.#onkeylog?.(argument);
          } catch (error) {
            session.#fail(error);
          }
          break;
        case Event.Error:
          session.#fail($ERR_INVALID_STATE(argument));
          break;
        case Event.Thrown:
          session.#fail(argument);
          break;
        case Event.Close:
          session.#finish();
          break;
      }
    };
  }

  #fail(error: unknown) {
    if (this.#finished) return;
    try {
      this.#onerror?.(error);
    } finally {
      this.#opened.reject(error);
      this.#finish();
    }
  }

  #finish(error?: unknown) {
    if (this.#finished) return;
    this.#finished = true;
    this.#handle.destroy();
    this.#opened.reject(error ?? $ERR_INVALID_STATE("Session was closed before the handshake completed"));
    if (error) this.#closed.reject(error);
    else this.#closed.resolve();
    forgetSession(this.#endpoint, this);
    if (this.#verifyHost !== undefined) endEndpoint(this.#endpoint);
  }

  get [kOwnsEndpoint]() {
    return this.#verifyHost !== undefined;
  }

  get onmessage() {
    return this.#onmessage;
  }
  set onmessage(listener) {
    this.#onmessage = bindListener(listener, "onmessage", this);
    this.#handle.hasMessageListener = this.#onmessage !== undefined;
  }

  get onerror() {
    return this.#onerror;
  }
  set onerror(listener) {
    this.#onerror = bindListener(listener, "onerror", this);
  }

  get onhandshake() {
    return this.#onhandshake;
  }
  set onhandshake(listener) {
    this.#onhandshake = bindListener(listener, "onhandshake", this);
  }

  get onkeylog() {
    return this.#onkeylog;
  }
  set onkeylog(listener) {
    this.#onkeylog = bindListener(listener, "onkeylog", this);
    this.#handle.hasKeylogListener = this.#onkeylog !== undefined;
  }

  send(data: string | ArrayBufferView) {
    if (this.#handle.destroyed) throw $ERR_INVALID_STATE("Session is destroyed");
    if (typeof data === "string") data = BufferFrom(data);
    if (!isView(data)) {
      throw $ERR_INVALID_ARG_TYPE("data", ["string", "Buffer", "TypedArray", "DataView"], data);
    }
    return this.#handle.send(data);
  }

  close() {
    endSession(this, true, undefined);
    return this.#closed.promise;
  }

  destroy(error?: unknown) {
    this.#finish(error);
  }

  exportKeyingMaterial(length: number, label: string, context?: ArrayBufferView) {
    if (this.#handle.destroyed) throw $ERR_INVALID_STATE("Session is destroyed");
    validateUint32(length, "length", true);
    if (length > kMaxKeyingMaterialLength) throw $ERR_OUT_OF_RANGE("length", `<= ${kMaxKeyingMaterialLength}`, length);
    validateString(label, "label");
    if (context !== undefined) validateView(context, "context");
    return this.#handle.exportKeyingMaterial(length, label, context);
  }

  get opened() {
    return this.#opened.promise;
  }
  get closed() {
    return this.#closed.promise;
  }
  get destroyed() {
    return this.#handle.destroyed;
  }
  get endpoint() {
    return this.#endpoint;
  }
  get stats() {
    return this.#stats;
  }
  get remoteAddress() {
    return this.#handle.destroyed ? undefined : this.#handle.remoteAddress;
  }
  get protocol() {
    return this.#handle.protocol;
  }
  get cipher() {
    return this.#handle.cipher;
  }
  get alpnProtocol() {
    return this.#handle.alpnProtocol;
  }
  get srtpProfile() {
    return this.#handle.srtpProfile;
  }
  get servername() {
    return this.#handle.servername;
  }
  get reused() {
    return this.#handle.reused;
  }
  get authorizationError() {
    return this.#handle.verifyError;
  }
  get authorized() {
    return !this.#handle.destroyed && this.#handle.verifyError === undefined;
  }
  get peerCertificate() {
    return this.#handle.peerCertificates()[0]?.toString();
  }

  get peerX509Certificate() {
    if (this.#peerX509Certificate === undefined) {
      const chain = this.#handle.peerCertificates() as object[];
      for (let i = 1; i < chain.length; i++) {
        defineProperty(chain[i - 1], "issuerCertificate", {
          __proto__: null,
          configurable: true,
          value: chain[i],
        });
      }
      this.#peerX509Certificate = chain[0];
    }
    return this.#peerX509Certificate;
  }

  get session() {
    if (this.#verifyHost === undefined) return undefined;
    const session = this.#handle.session as Buffer | undefined;
    if (session === undefined) return undefined;
    const host = BufferFrom(this.#verifyHost);
    return concat([kSessionPrefix, encodeLength(host), host, session]);
  }

  async [Symbol.asyncDispose]() {
    await this.close();
  }
}

class DTLSEndpoint {
  #handle: $Bindgen.DTLSEndpointHandle;
  #stats;
  #sessions = new Set<DTLSSession>();
  #closed = handledPromise<void>();
  #closing = false;
  #onsession: Callback;
  #onerror: Callback;

  constructor(options: Options = kEmptyObject) {
    validateObject(options, "options");
    this.#handle = new EndpointHandle(options, this, dispatch);
    this.#stats = new DTLSEndpointStats(kPrivateConstructor, this.#handle);
  }

  static {
    getDTLSEndpointSessions = endpoint => endpoint.#sessions;

    getDTLSEndpointState = endpoint => ({
      get bound() {
        return endpoint.#handle.bound;
      },
      get listening() {
        return endpoint.#handle.listening;
      },
      get closing() {
        return endpoint.#closing && !endpoint.#handle.destroyed;
      },
      get destroyed() {
        return endpoint.#handle.destroyed;
      },
      get busy() {
        return endpoint.#handle.busy;
      },
      get sessionCount() {
        return endpoint.#handle.sessionCount;
      },
    });

    bindEndpoint = (endpoint, host, port) => endpoint.#handle.bind(host, port);

    endEndpoint = endpoint => endpoint.#finish(true);

    forgetSession = (endpoint, session) => void endpoint.#sessions.$delete(session);

    listenOnEndpoint = (endpoint, onsession, context) => {
      endpoint.#onsession = onsession;
      endpoint.#handle.listen(context);
    };

    connectFromEndpoint = (endpoint, context, host, port, { servername, session: resume }) => {
      if (servername !== undefined) validateString(servername, "options.servername");
      const verifyHost: string = servername || host;
      const sni = servername === "" || isIP(verifyHost) !== 0 ? undefined : verifyHost;
      if (resume !== undefined) resume = unwrapSession(resume, verifyHost);
      const handle = endpoint.#handle.connect(context, host, port, sni, verifyHost, resume) as SessionHandle;
      const session = new DTLSSession(kPrivateConstructor, handle, endpoint, verifyHost);
      endpoint.#sessions.$add(session);
      startSession(session);
      return session;
    };

    onEndpointEvent = (event, endpoint, argument) => {
      switch (event) {
        case Event.SessionNew: {
          const session = new DTLSSession(kPrivateConstructor, argument, endpoint);
          endpoint.#sessions.$add(session);
          endpoint.#onsession!(session);
          break;
        }
        case Event.EndpointError:
          endpoint.#onerror?.($ERR_INVALID_STATE(argument));
          break;
        case Event.EndpointLost: {
          const error = $ERR_INVALID_STATE("The UDP socket failed");
          try {
            endpoint.#onerror?.(error);
          } finally {
            endpoint.#finish(false, error);
          }
          break;
        }
      }
    };
  }

  [kBind](host: string, port: number) {
    this.#handle.bind(host, port);
    return this;
  }

  #finish(graceful: boolean, error?: unknown) {
    if (this.#closing) return;
    this.#closing = true;
    this.#sessions.$forEach(session => endSession(session, graceful, error));
    this.#handle.close();
    if (error) this.#closed.reject(error);
    else this.#closed.resolve();
  }

  close() {
    this.#finish(true);
    return this.#closed.promise;
  }

  destroy(error?: unknown) {
    this.#finish(false, error);
  }

  get closed() {
    return this.#closed.promise;
  }
  get destroyed() {
    return this.#handle.destroyed;
  }
  get address() {
    return this.#handle.address;
  }
  get stats() {
    return this.#stats;
  }

  get busy() {
    return this.#handle.busy;
  }
  set busy(value) {
    this.#handle.busy = !!value;
  }

  get onerror() {
    return this.#onerror;
  }
  set onerror(listener) {
    if (listener !== undefined && listener !== null) validateFunction(listener, "onerror");
    this.#onerror = listener ?? undefined;
  }

  async [Symbol.asyncDispose]() {
    await this.close();
  }
}

class DTLSSecureContext {
  #handle: ContextHandle;

  constructor(privateSymbol: symbol, handle: ContextHandle) {
    if (privateSymbol !== kPrivateConstructor) throw $ERR_ILLEGAL_CONSTRUCTOR();
    this.#handle = handle;
  }

  static {
    getContextHandle = value => ($isObject(value) && #handle in value ? value.#handle : undefined);

    if (require("internal/options").getOptionValue("--expose-internals")) {
      defineProperty(this.prototype, symbols.kHandle, {
        __proto__: null,
        get(this: DTLSSecureContext) {
          return this.#handle;
        },
      });
    }
  }

  get isServer() {
    return this.#handle.isServer;
  }
}

function unwrapSession(session: Buffer, verifyHost: string) {
  if (!isBuffer(session)) throw $ERR_INVALID_ARG_TYPE("options.session", "Buffer", blank(session));
  const hostStart = kSessionPrefix.length + 2;
  if (session.length < hostStart || !equals.$call(kSessionPrefix, subarray.$call(session, 0, hostStart - 2))) {
    throw $ERR_INVALID_ARG_VALUE("options.session", kRedacted, "is not a session produced by session.session");
  }
  const hostEnd = hostStart + ((session[hostStart - 2] << 8) | session[hostStart - 1]);
  if (session.length < hostEnd) throw $ERR_INVALID_ARG_VALUE("options.session", kRedacted, "is truncated");
  const host = BufferToString.$call(session, "utf8", hostStart, hostEnd);
  if (host !== verifyHost) {
    // With a damaged length, `host` runs on into the DER session, which has an INTEGER tag ahead of its secret.
    const named = indexOf.$call(subarray.$call(session, hostStart, hostEnd), 0x02) === -1 ? host : kRedacted;
    throw $ERR_INVALID_ARG_VALUE(
      "options.session",
      kRedacted,
      `was authenticated for '${named}' and cannot be reused for '${verifyHost}'`,
    );
  }
  return subarray.$call(session, hostEnd);
}

function toPEM(value: string | Buffer, name: string) {
  if (isBuffer(value)) value = BufferToString.$call(value);
  validateString(blank(value), name);
  return value as string;
}

function toALPN(alpn: string[] | Buffer) {
  if ($isArray(alpn)) {
    const parts: Buffer[] = [];
    for (let i = 0; i < alpn.length; i++) {
      validateString(alpn[i], `options.alpn[${i}]`);
      const name = BufferFrom(alpn[i]);
      const { length } = name;
      if (length < 1 || length > 255) {
        throw $ERR_OUT_OF_RANGE(`options.alpn[${i}] byte length`, ">= 1 && <= 255", length);
      }
      $arrayPush(parts, BufferFrom([length]));
      $arrayPush(parts, name);
    }
    return concat(parts);
  }
  if (!isBuffer(alpn)) throw $ERR_INVALID_ARG_TYPE("options.alpn", ["string[]", "Buffer"], alpn);
  for (let offset = 0; offset < alpn.length; offset += 1 + alpn[offset]) {
    if (alpn[offset] === 0) {
      throw $ERR_INVALID_ARG_VALUE("options.alpn", alpn, `contains a zero-length protocol name at offset ${offset}`);
    }
    if (offset + 1 + alpn[offset] > alpn.length) {
      throw $ERR_INVALID_ARG_VALUE(
        "options.alpn",
        alpn,
        `protocol name at offset ${offset} runs past the end of the buffer`,
      );
    }
  }
  return alpn;
}

function copyPSK(key: unknown, name: string) {
  validateView(key, name);
  if (key.byteLength === 0) throw $ERR_INVALID_ARG_VALUE(name, kRedacted, "must not be empty");
  return BufferFrom(viewToBuffer(key));
}

function encodeClientPSK(answer: any) {
  if (!$isObject(answer)) throw new TypeError("The psk callback must return an object");
  const identity = read(answer, "identity");
  const key = read(answer, "key");
  if (typeof identity !== "string" || !isView(key)) {
    throw new TypeError(
      "The psk callback must return an object with a string 'identity' and a TypedArray or DataView 'key'",
    );
  }
  const name = BufferFrom(`${identity}\0`);
  if (name.length > kMaxPSKIdentityLength + 1) throw new TypeError("The psk identity is too long for this handshake");
  if (key.byteLength > kMaxPSKLength) throw new TypeError("The psk key is too long for this handshake");
  if (indexOf.$call(name, 0) !== name.length - 1) throw new TypeError("The psk identity must not contain null bytes");
  return concat([name, viewToBuffer(key)]);
}

function applyPSK(context: ContextHandle, psk: any, isServer: boolean, hint: string | undefined) {
  if (hint !== undefined) validateString(hint, "options.pskIdentityHint");
  if (typeof psk === "function") {
    const lookup = isServer
      ? (identity: string) => {
          const key = psk(identity);
          return isView(key) ? key : undefined;
        }
      : (hint?: string) => encodeClientPSK(psk(hint));
    return context.setPSK(lookup, alloc(0), hint);
  }
  validateObject(blank(psk), "options.psk");
  if (!isServer) {
    const identity = read(psk, "identity");
    validateString(identity, "options.psk.identity");
    const fixed = { identity, key: copyPSK(read(psk, "key"), "options.psk.key") };
    return context.setPSK(() => encodeClientPSK(fixed), BufferFrom(identity), undefined);
  }
  const keys = new Map<string, Buffer>();
  const identities = ObjectKeys(psk);
  const parts: Buffer[] = [];
  for (let i = 0; i < identities.length; i++) {
    const key = copyPSK(psk[identities[i]], `options.psk['${identities[i]}']`);
    const name = BufferFrom(identities[i]);
    keys.$set(identities[i], key);
    $arrayPush(parts, concat([encodeLength(name), name, encodeLength(key)]));
    $arrayPush(parts, key);
  }
  if (identities.length === 0) throw $ERR_INVALID_ARG_VALUE("options.psk", kRedacted, "must have at least one entry");
  const entries = concat(parts);
  context.setPSK(identity => keys.$get(identity), entries, hint);
  fill.$call(entries, 0);
}

function toSNIContext(value: unknown, name: string): ContextHandle {
  const handle = getContextHandle(value);
  if (handle === undefined) return createContext(readOptions(value as object, name), true);
  if (!handle.isServer) {
    throw $ERR_INVALID_ARG_VALUE(name, value, "was created for a client; SNI contexts need isServer: true");
  }
  return handle;
}

function applySNI(context: ContextHandle, sni: any) {
  if (typeof sni === "function") {
    return context.setSNIContexts([], (servername?: string) => {
      const value = sni(servername);
      return value === undefined || value === null
        ? undefined
        : toSNIContext(value, "the value returned by options.sni");
    });
  }
  validateObject(blank(sni), "options.sni");
  const entries: unknown[] = [];
  const names = ObjectKeys(sni);
  for (let i = 0; i < names.length; i++) {
    $arrayPush(entries, names[i]);
    $arrayPush(entries, toSNIContext(sni[names[i]], `options.sni['${names[i]}']`));
  }
  if (entries.length === 0) throw $ERR_INVALID_ARG_VALUE("options.sni", kRedacted, "must have at least one entry");
  context.setSNIContexts(entries, undefined);
}

function createContext(options: Options, isServer: boolean): ContextHandle {
  const { alpn, ca, cert, ciphers, key, passphrase, psk, pskIdentityHint, sni, srtp, ticketKeys } = options;
  const { rejectUnauthorized = true, requestCert = false, sessionIdContext } = options;
  if (!isServer) {
    for (let i = 0; i < kServerOnlyOptions.length; i++) {
      const name = kServerOnlyOptions[i];
      if (options[name] !== undefined) {
        throw $ERR_INVALID_ARG_VALUE(
          `options.${name}`,
          printableOption(options, name),
          "is only meaningful for a server context",
        );
      }
    }
  }

  const context = new ContextHandle(isServer);
  if (psk !== undefined) {
    applyPSK(context, psk, isServer, pskIdentityHint);
  } else if (pskIdentityHint !== undefined) {
    throw $ERR_INVALID_ARG_VALUE(
      "options.pskIdentityHint",
      pskIdentityHint,
      "is only meaningful together with options.psk",
    );
  }
  if (ticketKeys !== undefined) {
    validateView(ticketKeys, "options.ticketKeys");
    context.setTicketKeys(ticketKeys);
  }
  if (cert !== undefined) context.setCert(toPEM(cert, "options.cert"));
  if (passphrase !== undefined && passphrase !== null) validateString(blank(passphrase), "options.passphrase");
  if (key !== undefined) context.setKey(toPEM(key, "options.key"), passphrase);
  if (ca === undefined) context.loadDefaultCAs();
  else if (!$isArray(ca)) context.addCACert(toPEM(ca, "options.ca"));
  else for (let i = 0; i < ca.length; i++) context.addCACert(toPEM(ca[i], "options.ca"));
  if (ciphers !== undefined) {
    validateString(ciphers, "options.ciphers");
    context.setCiphers(ciphers);
  } else if (psk !== undefined && !isServer) {
    context.setCiphers("aPSK");
  }
  const ecdhCurve = options.ecdhCurve || "auto";
  validateString(ecdhCurve, "options.ecdhCurve");
  if (ecdhCurve !== "auto") context.setECDHCurve(ecdhCurve);
  if (alpn !== undefined) context.setALPN(toALPN(alpn));
  if (srtp !== undefined) {
    validateString(srtp, "options.srtp");
    context.setSRTP(srtp);
  }
  validateBoolean(rejectUnauthorized, "options.rejectUnauthorized");
  validateBoolean(requestCert, "options.requestCert");
  if (!isServer) {
    context.setVerify(rejectUnauthorized ? "required" : "none");
    return context;
  }

  if (sessionIdContext !== undefined) {
    validateString(sessionIdContext, "options.sessionIdContext");
    const length = byteLength(sessionIdContext);
    if (length > 32) throw $ERR_OUT_OF_RANGE("options.sessionIdContext", "<= 32 bytes", `${length} bytes`);
  }
  context.setSessionIdContext(sessionIdContext ?? ArrayPrototypeJoin.$call(process.argv, " "));
  context.setVerify(!requestCert ? "none" : rejectUnauthorized ? "required" : "optional");
  if (sni !== undefined) applySNI(context, sni);
  return context;
}

function resolveContext(options: Options, isServer: boolean) {
  const { secureContext } = options;
  if (secureContext === undefined) return createContext(options, isServer);
  const handle = getContextHandle(secureContext);
  if (handle === undefined) {
    throw $ERR_INVALID_ARG_TYPE("options.secureContext", "DTLSSecureContext", secureContext);
  }
  if (handle.isServer !== isServer) {
    throw $ERR_INVALID_ARG_VALUE(
      "options.secureContext",
      secureContext,
      isServer
        ? "was created for a client; listen() needs isServer: true"
        : "was created for a server; connect() needs isServer: false",
    );
  }
  for (let i = 0; i < kContextOptions.length; i++) {
    const name = kContextOptions[i];
    if (options[name] !== undefined) {
      throw $ERR_INVALID_ARG_VALUE(
        `options.${name}`,
        printableOption(options, name),
        "cannot be combined with options.secureContext; set it on the context instead",
      );
    }
  }
  return handle;
}

function createSecureContext(options: Options = kEmptyObject) {
  options = readOptions(options, "options");
  const { isServer = false } = options;
  validateBoolean(isServer, "options.isServer");
  return new DTLSSecureContext(kPrivateConstructor, createContext(options, isServer));
}

function listen(onsession: (session: DTLSSession) => void, options: Options = kEmptyObject) {
  validateFunction(onsession, "onsession");
  options = readOptions(options, "options");
  if (options.secureContext === undefined && options.psk === undefined) {
    if (options.cert === undefined) throw $ERR_MISSING_ARGS("options.cert");
    if (options.key === undefined) throw $ERR_MISSING_ARGS("options.key");
  }
  const { port } = options;
  if (port === undefined) throw $ERR_MISSING_ARGS("options.port");
  const host = options.host || "0.0.0.0";
  validateString(host, "options.host");
  validateInteger(port, "options.port", 0, 65535);

  const context = resolveContext(options, true);
  const endpoint = new DTLSEndpoint(options);
  bindEndpoint(endpoint, host, port);
  listenOnEndpoint(endpoint, onsession, context);
  return endpoint;
}

function connect(host: string, port: number, options: Options = kEmptyObject) {
  validateString(host, "host");
  validateInteger(port, "port", 0, 65535);
  options = readOptions(options, "options");
  options.maxSessions = options.maxSessionsPerHost = undefined;
  const { bindHost, bindPort = 0, rejectUnauthorized } = options;
  if (bindHost !== undefined) validateString(bindHost, "options.bindHost");
  validateInteger(bindPort, "options.bindPort", 0, 65535);
  if (rejectUnauthorized !== undefined) validateBoolean(rejectUnauthorized, "options.rejectUnauthorized");

  const context = resolveContext(options, false);
  const endpoint = new DTLSEndpoint(options);
  bindEndpoint(endpoint, bindHost || (isIP(host) === 6 ? "::" : "0.0.0.0"), bindPort);
  try {
    return connectFromEndpoint(endpoint, context, host, port, options);
  } catch (error) {
    endEndpoint(endpoint);
    throw error;
  }
}

export default {
  connect,
  createSecureContext,
  listen,
  DTLSEndpoint,
  DTLSSecureContext,
  DTLSSession,
  getDTLSEndpointSessions,
  getDTLSEndpointState,
  getDTLSSessionState,
};
