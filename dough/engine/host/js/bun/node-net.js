// From Bun's src/js/node/net by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ADDRESS_FAMILY, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_FD_TYPE, $ERR_INVALID_IP_ADDRESS, $ERR_IP_BLOCKED, $ERR_MISSING_ARGS, $ERR_SERVER_ALREADY_LISTEN, $ERR_SERVER_NOT_RUNNING, $ERR_SOCKET_CLOSED, $ERR_SOCKET_CLOSED_BEFORE_CONNECTION, $ERR_SOCKET_CONNECTION_TIMEOUT, $ERR_TLS_ALPN_CALLBACK_INVALID_RESULT, $ERR_TLS_HANDSHAKE_TIMEOUT, $getByIdDirect, $isArray, $isObject, $makeAbortError, $natives, $putByIdDirectPrivate, $toClass } = require("internal/net-natives");
var Duplex = require("internal/bun/streams/duplex"), { isUint8Array } = require("util/types"), { getDefaultHighWaterMark } = require("internal/bun/streams/state"), EventEmitter = require("events"), setImmediate = $natives.functionSetImmediate, dns, normalizedArgsSymbol = Symbol("normalizedArgs"), {
  ExceptionWithHostPort,
  ConnResetException,
  NodeAggregateError,
  ErrnoException,
  hasObserver,
  startPerf,
  stopPerf,
  isStoppedModuleGraphRunning,
  builtinChannel
} = require("internal/bun/shared"), { kTimeout, getTimerDuration } = require("internal/bun/timers"), { validateFunction, validateNumber, validatePort, validateBoolean, validateInt32, validateString, validateStringWithoutNullBytes } = require("internal/bun/validators"), { isIPv4, isIPv6, isIP } = require("internal/bun/net/isIP"), {
  kAcceptedTLS,
  kArmHandshakeTimeout,
  kDestroyOnRead,
  kSharesWrites,
  kForeignListener,
  kHandleClosed,
  kPreHandshakeWrite,
  kReadStop,
  kSecureConnectDone,
  kSNIError,
  kStandaloneWrap,
  kUpgradeClientTLS,
  readInProgress,
  kVerifyError
} = require("internal/bun/net/symbols"), { addServerAbortSignalOption } = require("internal/bun/net/server_abort_signal"), AsyncContextFrame = require("internal/bun/async_context_frame"), ArrayPrototypeIncludes = Array.prototype.includes, ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypePush = Array.prototype.push, { max: MathMax, min: MathMin } = Math, reportError = globalThis.reportError, uvBinding;
function uv() {
  return uvBinding ??= process.binding("uv");
}
var isWindows = !1, autoSelectFamilyDefault = !0, autoSelectFamilyAttemptTimeoutDefault = 500;
function getDefaultAutoSelectFamily() {
  return autoSelectFamilyDefault;
}
function setDefaultAutoSelectFamily(value) {
  validateBoolean(value, "value"), autoSelectFamilyDefault = value;
}
function getDefaultAutoSelectFamilyAttemptTimeout() {
  return autoSelectFamilyAttemptTimeoutDefault;
}
function setDefaultAutoSelectFamilyAttemptTimeout(value) {
  if (validateInt32(value, "value", 1), value < 10)
    value = 10;
  autoSelectFamilyAttemptTimeoutDefault = value;
}
var tlsKeylogPath, tlsKeylogWarned = !1;
function appendTlsKeylog(path, line) {
  if (!tlsKeylogWarned)
    tlsKeylogWarned = !0, process.emitWarning("Using --tls-keylog makes TLS connections insecure by writing secret key material to file " + path);
  try {
    require("fs").appendFileSync(path, line, { mode: 384 });
  } catch {}
}
{
  let setAttemptTimeoutFromFlag = (flag) => {
    let value = Number.parseInt(flag, 10);
    if (value >= 1 && value <= 2147483647)
      setDefaultAutoSelectFamilyAttemptTimeout(value);
  }, execArgv = process.execArgv;
  for (let i = 0;i < execArgv.length; i++) {
    let arg = execArgv[i];
    if (arg === "--no-network-family-autoselection" || arg === "--no-enable-network-family-autoselection")
      setDefaultAutoSelectFamily(!1);
    else if (arg === "--network-family-autoselection" || arg === "--enable-network-family-autoselection")
      setDefaultAutoSelectFamily(!0);
    else if (arg.startsWith("--network-family-autoselection-attempt-timeout="))
      setAttemptTimeoutFromFlag(arg.slice(arg.indexOf("=") + 1));
    else if (arg === "--network-family-autoselection-attempt-timeout" && i + 1 < execArgv.length)
      setAttemptTimeoutFromFlag(execArgv[i + 1]);
    else if (arg.startsWith("--tls-keylog="))
      tlsKeylogPath = arg.slice(13);
    else if (arg === "--tls-keylog" && i + 1 < execArgv.length)
      tlsKeylogPath = execArgv[i + 1];
  }
}
var BlockList, SocketAddress;
function lazyBlockList() {
  return BlockList ??= $natives.BlockList;
}
var newDetachedSocket = $natives.newDetachedSocket, doConnect = $natives.doConnect, addServerName = $natives.addServerName, upgradeDuplexToTLS = $natives.upgradeDuplexToTLS, upgradeTLSDeferred = $natives.upgradeTLSDeferred, checkServerIdentityInHandshake = $natives.checkServerIdentityInHandshake, releaseHeldFlight = $natives.releaseHeldFlight, isNamedPipeSocket = $natives.isNamedPipeSocket, httpConnectionOf = $natives.httpConnectionOf, getBytesRead = $natives.getBytesRead, bunTlsSymbol = Symbol.for("::buntls::"), bunSocketServerOptions = Symbol.for("::bunnetserveroptions::"), { owner_symbol } = require("internal/bun/async_hooks").symbols, kBytesRead = Symbol("kBytesRead"), kBytesWritten = Symbol("kBytesWritten"), bunTLSConnectOptions = Symbol.for("::buntlsconnectoptions::"), kNativeSecureContextCtor = Symbol.for("::buntlsnativesecurecontextctor::"), kReinitializeHandle = Symbol("kReinitializeHandle"), kRealListen = Symbol("kRealListen"), clientSocketChannel = builtinChannel("net.client.socket"), serverSocketChannel = builtinChannel("net.server.socket"), listenStartChannel = builtinChannel("tracing:net.server.listen:asyncStart"), listenEndChannel = builtinChannel("tracing:net.server.listen:asyncEnd"), listenErrorChannel = builtinChannel("tracing:net.server.listen:error"), kSetNoDelay = Symbol("kSetNoDelay"), kSetTOS = Symbol("kSetTOS"), kSetKeepAlive = Symbol("kSetKeepAlive"), kSetKeepAliveInitialDelay = Symbol("kSetKeepAliveInitialDelay"), kConnectOptions = Symbol("connect-options"), kAttach = Symbol("kAttach"), kCloseRawConnection = Symbol("kCloseRawConnection"), kOnUpgradedClose = Symbol("kOnUpgradedClose"), kupgraded = Symbol("kupgraded"), kAdoptedTLSRaw = Symbol("kAdoptedTLSRaw"), kOwesRawClose = Symbol("kOwesRawClose"), kReadError = Symbol("kReadError"), kSessionAccepted = Symbol("kSessionAccepted"), ksocket = Symbol("ksocket"), khandlers = Symbol("khandlers"), kConnectReq = Symbol("kConnectReq"), kFdIsWriteOnly = Symbol("kFdIsWriteOnly"), kclosed = Symbol("closed"), kended = Symbol("ended"), kHungUp = Symbol("kHungUp"), kpendingSession = Symbol("pendingSession"), kALPNError = Symbol("kALPNError"), kPerfHooksNetConnectContext = Symbol("kPerfHooksNetConnectContext"), khandshakeTimer = Symbol("khandshakeTimer"), kerrorEmitted = Symbol("kerrorEmitted"), kTLSServer = Symbol("kTLSServer"), kUserUnrefed = Symbol("kUserUnrefed"), kPausedUnref = Symbol("kPausedUnref"), kOnreadDeliver = Symbol("kOnreadDeliver");
function noop() {}
function onUpgradeAttachedWrite(chunk, encoding, callback, onClose) {
  this.off("close", onClose), this._write(chunk, encoding, callback);
}
function onUpgradeWriteClose(callback) {
  callback($ERR_SOCKET_CLOSED());
}
var kUpgradeAttached = Symbol("kUpgradeAttached"), kOnreadTail = Symbol("kOnreadTail"), kOnreadDraining = Symbol("kOnreadDraining"), kOnreadBuffer = Symbol("kOnreadBuffer"), kOnreadPendingEnd = Symbol("kOnreadPendingEnd"), kOnreadReadRequested = Symbol("kOnreadReadRequested"), kOnreadEmptyTail = Buffer.alloc(0), kWriteReq = Symbol("kWriteReq"), kLastBytesSent = Symbol("kLastBytesSent"), kSocketClass = Symbol("kSocketClass"), kOnAccepted = Symbol("kOnAccepted"), kOnSecure = Symbol("kOnSecure"), kServerSocket = Symbol("kServerSocket");
function onWriteComplete(self, handle, status) {
  let req = self[kWriteReq];
  if (req?.writeHandle !== handle)
    return;
  self[kWriteReq] = void 0;
  let err = null;
  if (status < 0) {
    let reason = self.encrypted && status === uv().UV_ECANCELED ? "Canceled because of SSL destruction" : void 0;
    err = new ErrnoException(status, "write", reason);
  } else if (!self.destroyed)
    self._unrefTimer(), self[kLastBytesSent] = 0, unrefAfterDrain(self, handle);
  if (err && endsWithoutError(self))
    process.nextTick(AsyncContextFrame.run, req.writeFrame, req.writeCallback, void 0, err);
  else
    AsyncContextFrame.run(req.writeFrame, req.writeCallback, void 0, err);
}
function endNT(self, socket, callback) {
  let current = self._handle, transport = unadoptedTransport(self), holdsData = transport !== void 0 && !(transport instanceof Socket) && transport.writableLength > 0;
  if ((!socket || current?.[kAdoptedTLSRaw] ? current : socket)?.shutdown(), holdsData && transport.writableEnded && !transport.writableFinished)
    transport.once("finish", callback);
  else
    callback();
}
function emitCloseNT(self, hasError) {
  self.emit("close", hasError);
}
function closeAdoptedTLSRawNT(self, handle, isException) {
  setImmediate(closeSocketHandle, self, handle, isException);
}
function handleBytesRead(self, handle) {
  return getBytesRead(handle) - (self[kOnreadTail]?.length ?? 0);
}
function detachSocket(self) {
  let handle = self._handle;
  if (!handle)
    return;
  self[kBytesRead] = handleBytesRead(self, handle), self[kBytesWritten] = handle.bytesWritten, handle.onread = noop, self._handle = null, self._sockname = null;
}
function isOfEarlierConnection(self, handle) {
  let current = self._handle;
  return current !== handle && current != null && handle.onread === noop;
}
function destroyNT(self, err) {
  self.destroy(err);
}
function onUpgradedClose(self, connection) {
  if (self[kupgraded] !== connection)
    return;
  if ((self[kended] || self[kOnreadPendingEnd]) && !self.readableEnded)
    self.once("end", self[kOnUpgradedClose]);
  else
    self.destroy();
}
function destroyWhenUpgradedCloses(self, connection) {
  connection.once("close", self[kOnUpgradedClose] = onUpgradedClose.bind(null, self, connection));
}
function onUpgradedError(self, err) {
  if (self.destroyed || self._hadError)
    return;
  self._hadError = !0, self._emitTLSError(err);
}
function onUpgradedReadError(self, err) {
  self._closeAfterHandlingError = !0, onReadEnd(self, err), self.destroy();
}
function isWrappableStream(stream) {
  return stream instanceof Duplex || require("internal/bun/tls").hasStreamMethods(stream);
}
function isNotConnected(socket) {
  return socket.pending || socket.destroyed;
}
function linkUpgraded(self, connection) {
  let isSocket = connection instanceof Socket;
  self[kupgraded] = connection, self._parent = isSocket ? connection : null, destroyWhenUpgradedCloses(self, connection), connection.on("error", onUpgradedError.bind(null, self)), self.connecting = isSocket && isNotConnected(connection);
}
function onUpgradedConnect(self, connection) {
  if (self.destroyed || !self.connecting || self[kupgraded] !== connection)
    return;
  self.connecting = !1, self.emit("connect");
}
function onUpgradedEnd(connection, eof) {
  if (!connection.destroyed)
    eof();
}
function attachTLSEngine(self, connection, options) {
  let halfOpen = connection instanceof Socket || !self.allowHalfOpen, [handle, events] = upgradeDuplexToTLS(connection, options, halfOpen);
  connection.on("data", events[0]), connection.on("end", onUpgradedEnd.bind(null, connection, events[1])), connection.on("close", events[2]), connection.once(kReadError, onUpgradedReadError.bind(null, self)), connection.resume(), self._handle = handle;
}
function adoptTLSPair(self, connection, pair) {
  if (!pair)
    throw Error("Invalid socket");
  let raw = connection._handle = pair[0];
  raw[kAdoptedTLSRaw] = self, self.once("end", self[kCloseRawConnection]), raw.connecting = !1, self._handle = pair[1];
}
function attachClientTLS(self, connection, tls, upgradeDuplex) {
  let handle = connection._handle;
  if (self.destroyed || !upgradeDuplex && !handle)
    return;
  let options = { data: self, tls, socket: self[khandlers], isServer: !1 };
  try {
    if (upgradeDuplex || isNamedPipeSocket(handle) || hasUnflushedWrites(connection))
      attachTLSEngine(self, connection, options);
    else
      adoptTLSPair(self, connection, upgradeTLSDeferred(handle, options));
  } catch (error) {
    self.destroy(error);
  }
}
function adoptServerTLS(self, connection, options) {
  if (self.destroyed)
    return;
  let handle = connection._handle;
  if (connection.destroyed || connection[kclosed] || !handle) {
    self.destroy();
    return;
  }
  try {
    if (hasUnflushedWrites(connection))
      attachTLSEngine(self, connection, options);
    else
      options.initialData = connection.read(connection.readableLength) || void 0, adoptTLSPair(self, connection, handle.upgradeTLS(options));
  } catch (error) {
    self.destroy(error);
    return;
  }
  self.emit(kUpgradeAttached);
}
function unadoptedTransport(self) {
  let upgraded = self[kupgraded];
  if (upgraded && !upgraded.destroyed && upgraded._handle?.[kAdoptedTLSRaw] !== self)
    return upgraded;
}
function transportToDestroy(self) {
  if (self[kSessionAccepted] !== !0)
    return unadoptedTransport(self);
}
function abortTransport(transport) {
  if (transport instanceof Socket)
    transport[kSessionAccepted] = !1;
  transport.destroy();
}
function releaseTransport(transport) {
  if (!(transport instanceof Socket))
    return void transport.destroy();
  transport.removeAllListeners(kReadError);
}
function closeWithTLSSocket(self, raw) {
  let tlsSocket = raw[kAdoptedTLSRaw];
  if (!tlsSocket || tlsSocket[kupgraded] !== self)
    return !1;
  if (self.destroyed)
    return !0;
  if (tlsSocket[kOwesRawClose] = !0, tlsSocket.destroyed)
    process.nextTick(closeOwedRaw, tlsSocket, self);
  return !0;
}
function closeOwedRaw(self, upgraded) {
  if (!self[kOwesRawClose])
    return;
  if (self[kOwesRawClose] = !1, !upgraded.destroyed)
    self[kCloseRawConnection]();
}
var addAbortListener;
function destroyWhenAborted(err) {
  if (!this.destroyed)
    this.once("error", noop), this.destroy($makeAbortError(void 0, { cause: err?.target?.reason }));
}
function onSocketEnd() {
  if (!this.allowHalfOpen)
    this.write = writeAfterFIN;
}
function writeAfterFIN(chunk, encoding, cb) {
  if (!this.writableEnded)
    return Duplex.prototype.write.call(this, chunk, encoding, cb);
  if (typeof encoding === "function")
    cb = encoding, encoding = null;
  let err = Error("This socket has been ended by the other party");
  if (err.code = "EPIPE", typeof cb === "function")
    process.nextTick(cb, err);
  return this.destroy(err), !1;
}
function startNameCheckInHandshake(self, socket) {
  let options = self[bunTLSConnectOptions];
  if (!options)
    return;
  checkServerIdentityInHandshake(socket, self._rejectUnauthorized === !0 && !self[kStandaloneWrap] && options.checkServerIdentity === options.builtinCheckServerIdentity && !!options.serverName && options.serverName === self.servername);
}
function onClientHandshake(self, socket, success, verifyError) {
  if (!success && verifyError?.code === "ECONNRESET")
    return;
  if (self.destroyed)
    return;
  if (!success) {
    let code = verifyError?.code;
    if (code === "EPROTO" || /^ERR_(SSL|OSSL)_/.test(code)) {
      self._hadError = !0, self._closeAfterHandlingError = !0, self.destroy(require("internal/bun/tls").tlsHandshakeError(verifyError));
      return;
    }
    if (code == null || !self._rejectUnauthorized) {
      if (self.writableFinished)
        self.secureConnecting = !1;
      else
        onConnectEnd.call(self);
      return;
    }
  }
  let refusedName = verifyError?.code === "ERR_TLS_CERT_ALTNAME_INVALID" ? verifyError : void 0;
  if (refusedName)
    verifyError = null;
  self._securePending = !1, self._secureEstablished = !0, self[kVerifyError] = verifyError ?? null, self.servername ||= !1, self.alpnProtocol = socket.alpnProtocol;
  try {
    if (self[kStandaloneWrap]) {
      finishStandaloneWrap(self, verifyError);
      return;
    }
    let { checkServerIdentity, builtinCheckServerIdentity } = self[bunTLSConnectOptions];
    if (!verifyError && typeof checkServerIdentity === "function") {
      let options = self[kConnectOptions], hostname = self.servername || options?.host || options?.socket?._host || self._host || "localhost", leaf = checkServerIdentity === builtinCheckServerIdentity && self.getPeerCertificate(!1), cert = (!leaf || checkServerIdentity(hostname, leaf)) && self.getPeerCertificate(!0);
      if (cert) {
        let receiver = options !== void 0 && $getByIdDirect(options, "checkServerIdentity") === checkServerIdentity ? options : void 0;
        verifyError = checkServerIdentity.call(receiver, hostname, cert);
      }
    }
    verifyError ||= refusedName;
    let rejectUnauthorized;
    if (self._requestCert || (rejectUnauthorized = self._rejectUnauthorized))
      if (verifyError) {
        if (self.authorized = !1, self.authorizationError = verifyError.code || verifyError.message, rejectUnauthorized ?? self._rejectUnauthorized) {
          self.destroy(verifyError), self.emit("secure", self);
          return;
        }
      } else
        self.authorized = !0;
    else
      self.authorized = !0;
    if (self[kSessionAccepted] = !0, self.secureConnecting = !1, self.isPaused())
      self._readableState.reading = !1;
    else
      readStart(self, socket);
    self.emit(kSecureConnectDone), self.emit("secureConnect", verifyError);
    let pendingSession = self[kpendingSession];
    if (pendingSession)
      self[kpendingSession] = null, self.emit("session", pendingSession);
    self.removeListener("end", onConnectEnd), self.emit("secure", self);
  } catch (err) {
    reportError(err);
  }
}
function finishStandaloneWrap(self, verifyError) {
  if (verifyError && self._rejectUnauthorized) {
    self.destroy(verifyError);
    return;
  }
  self[kSessionAccepted] = !0, self.secureConnecting = !1, self.emit(kSecureConnectDone);
  let pendingSession = self[kpendingSession];
  if (pendingSession)
    self[kpendingSession] = null, self.emit("session", pendingSession);
  self.emit("secure", self);
}
function onConnectEnd() {
  if (!this._hadError && this.secureConnecting && this.listenerCount(kReadError) === 0) {
    let options = this[kConnectOptions];
    this._hadError = !0;
    let error = new ConnResetException("Client network socket disconnected before secure TLS connection was established");
    error.path = options.path, error.host = options.host, error.port = options.port, error.localAddress = options.localAddress, this.destroy(error);
  }
}
function establishedTLSError(self, error) {
  if (self._secureEstablished && error?.code === "EPROTO" && error.syscall === void 0)
    return require("internal/bun/tls").tlsHandshakeError(error);
}
function readStop(self, handle) {
  if (handle?.pause?.(), self[kOnreadBuffer] === void 0)
    self._readableState.reading = !1;
  if (self[kupgraded] && !(self[kupgraded] instanceof Socket))
    return;
  if (self[kPausedUnref] = !0, !self[kWriteReq])
    handle?.unref?.();
}
function pauseOnCreate(self, handle) {
  readStop(self, handle), self.readableFlowing = !1;
}
function readStart(self, handle) {
  if (handle?.resume?.(), !self[kPausedUnref])
    return;
  if (self[kPausedUnref] = !1, !self[kUserUnrefed])
    handle?.ref?.();
}
function waitsForKernel(self) {
  return self[kWriteReq] !== void 0 && !self.secureConnecting && unadoptedTransport(self) === void 0;
}
function unrefAfterDrain(self, handle) {
  if ((self[kended] || self[kPausedUnref] || self[kUserUnrefed]) && handle === self._handle)
    handle.unref?.();
}
function finishSocketEnd(self) {
  if (self[kended] || self.destroyed)
    return;
  if (self[kended] = !0, !self.allowHalfOpen)
    self.write = writeAfterFIN;
  self.push(null), Duplex.prototype.read.call(self, 0);
  let socket = self._handle;
  if (socket?.resume?.(), socket && !self[kWriteReq])
    socket.unref?.(), self[kPausedUnref] = !1;
}
function endsWithoutError(self) {
  if (self[kHandleClosed] === void 0)
    return !1;
  return finishSocketEnd(self), self.destroy(), !0;
}
function deferEndForOnreadTail(self) {
  if (self[kOnreadTail] === void 0 || self.destroyed)
    return !1;
  return self[kOnreadPendingEnd] = !0, !0;
}
function onReadEnd(self, err) {
  if (self.destroyed || err && endsWithoutError(self))
    return;
  let teardownNoise = self[kended] && self.writableFinished, hasErrorListener = self.listenerCount("error") > 0, reportsReadError = hasErrorListener || self[kWriteReq] !== void 0 && !self[kended];
  if (err && !teardownNoise && reportsReadError) {
    if (self.emit(kReadError, err))
      return void self.destroy();
    if (hasErrorListener)
      self.once("error", noop);
    return void self.destroy(new ErrnoException(err.errno, err.syscall));
  }
  if (!self[kended]) {
    if (!deferEndForOnreadTail(self))
      finishSocketEnd(self);
  } else if (err && !(teardownNoise && !self.readableEnded))
    self.destroy();
}
function onHandleClose(self, handle, err) {
  if (self[kclosed] || isOfEarlierConnection(self, handle))
    return;
  if (self[kclosed] = !0, self[kHungUp] = self[kended], closeWithTLSSocket(self, handle))
    return;
  if (handle !== self._handle)
    err = void 0;
  if (onReadEnd(self, err), self[kHandleClosed]?.(), !err || !self.allowHalfOpen || self.destroyed)
    return;
  if (self.readableEnded)
    self.end();
  else
    self.once("end", self.end);
}
function toSNIError(err) {
  return err instanceof Error ? err : Object.assign(Error("SNI callback error"), { reason: err });
}
function consumeSNIResult(state, err, context) {
  if (err) {
    state.failed = toSNIError(err);
    return;
  }
  if (!context)
    return;
  let selected = context.context || context, NativeSecureContext = state.server?.[kNativeSecureContextCtor];
  if (NativeSecureContext && selected instanceof NativeSecureContext)
    state.selected = selected;
  else if (typeof selected === "object" || typeof selected === "function")
    state.failed = TypeError("Invalid SNI context");
}
function stashSNIError(state) {
  let target = state.socket ?? state.server;
  if (target)
    target[kSNIError] = state.failed;
}
function onSNIResolution(state, err, context) {
  if (state.settled)
    return;
  if (state.settled = !0, consumeSNIResult(state, err, context), !state.suspended)
    return;
  if (state.failed !== void 0)
    stashSNIError(state), state.socketHandle?.resumeSNI(void 0, !0);
  else
    state.socketHandle?.resumeSNI(state.selected, !1);
}
var SocketHandlers = {
  data(socket, buffer) {
    let self = socket.data;
    if (!self || isOfEarlierConnection(self, socket))
      return;
    if (self._unrefTimer(), socket[kAdoptedTLSRaw])
      return;
    if (self[kDestroyOnRead]) {
      self.destroy();
      return;
    }
    let full = !1;
    readInProgress.socket = self, readInProgress.chunk = buffer;
    try {
      full = self.push(buffer) === !1;
    } catch (e) {
      reportError(e);
    }
    if (readInProgress.socket = readInProgress.chunk = void 0, full)
      readStop(self, socket);
  },
  writeComplete(socket, status) {
    onWriteComplete(socket.data ?? socket[owner_symbol], socket, status);
  },
  end(socket) {
    let self = socket.data;
    if (!self || isOfEarlierConnection(self, socket))
      return;
    if (self[kDestroyOnRead])
      self.destroy();
    else
      onReadEnd(self);
  },
  close(socket, err) {
    let self = socket.data;
    if (self)
      onHandleClose(self, socket, err);
  },
  session(socket, session) {
    let self = socket.data;
    if (isOfEarlierConnection(self, socket))
      return;
    if (self._secureEstablished)
      self.emit("session", session);
    else
      self[kpendingSession] = session;
  },
  keylog(socket, line) {
    let self = socket.data, isHeard = self.emit("keylog", line) !== !1 || tlsKeylogPath !== void 0;
    if (tlsKeylogPath !== void 0)
      appendTlsKeylog(tlsKeylogPath, line);
    let server = self[kTLSServer];
    return server && server.emit("keylog", line, self) !== !1 || isHeard ? void 0 : null;
  },
  alpnCallback(socket, servername, protocolsWire) {
    let self = socket.data, cb = self?._ALPNCallback ?? self?.server?._ALPNCallback;
    if (typeof cb !== "function")
      return !1;
    let wire = Buffer.isBuffer(protocolsWire) ? protocolsWire : Buffer.from(protocolsWire), protocols = [];
    for (let i = 0;i + 1 <= wire.length; ) {
      let n = wire[i];
      protocols.push(wire.toString("latin1", i + 1, i + 1 + n)), i += 1 + n;
    }
    let result;
    try {
      result = cb.call(self, { servername: servername ?? !1, protocols });
    } catch (err) {
      if (self)
        self[kALPNError] = err;
      return;
    }
    if (result !== void 0 && !ArrayPrototypeIncludes.call(protocols, result)) {
      let err = $ERR_TLS_ALPN_CALLBACK_INVALID_RESULT(`ALPN callback returned a value (${result}) that did not match any of the client's offered protocols (${ArrayPrototypeJoin.call(protocols, ", ")})`);
      if (self)
        self[kALPNError] = err;
      return;
    }
    return result;
  },
  serverName(server, servername, socketHandle, socket = socketHandle?.data) {
    let cb = server?._SNICallback;
    if (typeof cb !== "function" || !servername)
      return;
    let state = {
      server,
      socketHandle,
      socket,
      selected: void 0,
      failed: void 0,
      settled: !1,
      suspended: !1
    };
    try {
      cb.call(socket, servername, onSNIResolution.bind(null, state));
    } catch (err) {
      state.settled = !0, state.failed = toSNIError(err);
    }
    if (!state.settled) {
      if (!socketHandle)
        return;
      return state.suspended = !0, !0;
    }
    let failed = state.failed;
    if (failed !== void 0)
      return stashSNIError(state), failed;
    return state.selected;
  },
  open(socket) {
    let self = socket.data, listener = self._handle || socket.listener;
    if (listener && typeof listener.onconnection === "function") {
      listener.onconnection(0, socket);
      return;
    }
    if (isOfEarlierConnection(self, socket))
      return void socket.close();
    socket[owner_symbol] = self;
    let session = self[bunTLSConnectOptions]?.session;
    if (session)
      socket.setSession(typeof session === "string" ? Buffer.from(session, "latin1") : session);
    startNameCheckInHandshake(self, socket);
    let req = socket[kConnectReq];
    socket[kConnectReq] = void 0, req?.oncomplete?.(0, self._handle, req, !0, !0);
  },
  connectError(socket, error) {
    let self = socket.data;
    if (isOfEarlierConnection(self, socket))
      return;
    let req = socket[kConnectReq];
    if (socket[owner_symbol] = self, req?.dispatching) {
      req.errno = error.errno || uv().UV_ECANCELED;
      return;
    }
    if (socket[kConnectReq] = void 0, self[kupgraded]) {
      if (!self.destroyed)
        self.destroy(new ErrnoException(error.errno, "connect"));
      return;
    }
    req?.oncomplete?.(error.errno, self._handle, req, !0, !0);
  },
  handshake(socket, success, verifyError) {
    let self = socket.data;
    if (isOfEarlierConnection(self, socket))
      return;
    if (!self.isServer)
      return onClientHandshake(self, socket, success, verifyError);
    let server = self[kTLSServer];
    if (self[khandshakeTimer])
      clearTimeout(self[khandshakeTimer]), self[khandshakeTimer] = void 0;
    if (!success) {
      let alreadyDestroyed;
      if (self._hadError || self[kerrorEmitted] || (alreadyDestroyed = self.destroyed)) {
        if (!(alreadyDestroyed ?? self.destroyed))
          self.destroy();
        return;
      }
      let err;
      if (self[kSNIError])
        err = self[kSNIError], self[kSNIError] = void 0;
      else if (server?.[kSNIError])
        err = server[kSNIError], server[kSNIError] = void 0;
      else if (self[kALPNError])
        err = self[kALPNError], self[kALPNError] = void 0;
      else
        err = require("internal/bun/tls").tlsHandshakeError(verifyError);
      self.servername = socket.getServername(), self._hadError = !0, self._closeAfterHandlingError = !0, self.destroy(err);
      return;
    }
    if (self._securePending = !1, self.secureConnecting = !1, self._secureEstablished = !!success, self.servername = socket.getServername() ?? !1, self.alpnProtocol = socket.alpnProtocol, self[kVerifyError] = verifyError ?? null, self._requestCert)
      if (verifyError) {
        if (self.authorized = !1, self.authorizationError = verifyError.code || verifyError.message, self._rejectUnauthorized) {
          if (!self[kerrorEmitted])
            self[kerrorEmitted] = !0, server?.emit("tlsClientError", verifyError, self);
          self.destroy(verifyError);
          return;
        }
      } else
        self.authorized = !0;
    if (self[kSessionAccepted] = !0, self.connecting)
      try {
        onUpgradedConnect(self, self[kupgraded]);
      } catch (err) {
        reportError(err);
      }
    let pauseOnConnect = server?.pauseOnConnect;
    if (pauseOnConnect)
      pauseOnCreate(self, socket);
    if (!pauseOnConnect && !self.destroyed)
      self.read(0);
    try {
      if (server) {
        if (!self.destroyed && self._releaseControl())
          server[bunSocketServerOptions]?.[kOnSecure]?.(server, self), server.emit("secureConnection", self);
      }
      if (self.destroyed)
        return;
      if (self.emit(kSecureConnectDone), !server)
        self.emit("secure", self);
    } catch (err) {
      reportError(err);
    }
  },
  error(socket, error) {
    let self = socket.data;
    if (!self || self._hadError || isOfEarlierConnection(self, socket))
      return;
    if (self._hadError = !0, typeof self[bunTlsSymbol] !== "function") {
      if (error?.syscall === "write")
        process.nextTick(destroyNT, self, error);
      else
        self.destroy(error);
      return;
    }
    let tlsError = establishedTLSError(self, error);
    if ((tlsError || error?.syscall !== void 0) && endsWithoutError(self))
      return;
    if (tlsError)
      error = tlsError;
    if (!self._secureEstablished)
      self._closeAfterHandlingError = !0, self.destroy(error);
    else if (self.isServer && self._rejectUnauthorized && /peer did not return a certificate/.test(error?.message))
      self.destroy();
    else if (tlsError && !self[kWriteReq]) {
      if (!self.destroyed)
        self._emitTLSError(error);
    } else if (self.isServer)
      self.emit("_tlsError", error), self.destroy(self.listenerCount("error") > 0 ? error : void 0);
    else
      self.destroy(error);
  },
  binaryType: "buffer"
};
function applyRejectUnauthorized(self, tls, rejectUnauthorized) {
  if (typeof rejectUnauthorized < "u")
    self._rejectUnauthorized = rejectUnauthorized !== !1, tls.rejectUnauthorized = self._rejectUnauthorized;
  else
    self._rejectUnauthorized = tls.rejectUnauthorized;
}
function onSocketTLSError(err) {
  if (!this._controlReleased && !this[kerrorEmitted])
    this[kerrorEmitted] = !0, this[kTLSServer].emit("tlsClientError", err, this);
}
function onSocketTLSClose(hadError) {
  if (this[khandshakeTimer])
    clearTimeout(this[khandshakeTimer]), this[khandshakeTimer] = void 0;
  if (hadError)
    return;
  if (!this._controlReleased && !this[kerrorEmitted])
    this[kerrorEmitted] = !0, this[kTLSServer].emit("tlsClientError", new ConnResetException("socket hang up"), this);
}
function onHandshakeDeadline(socket) {
  if (socket[khandshakeTimer] = void 0, socket.destroyed)
    return;
  socket._emitTLSError($ERR_TLS_HANDSHAKE_TIMEOUT()), socket.emit("timeout");
}
function initAcceptedTLSSocket(server, socket) {
  socket[kTLSServer] = server, socket[kerrorEmitted] = !1, socket.on("_tlsError", onSocketTLSError), socket.on("error", onSocketTLSError), socket.on("close", onSocketTLSClose);
  let handshakeTimeout = server._handshakeTimeout;
  if (!(handshakeTimeout > 0))
    return;
  let timer = setTimeout(onHandshakeDeadline, handshakeTimeout, socket);
  timer.unref?.(), socket[khandshakeTimer] = timer;
}
function onconnection(err, clientHandle) {
  let handle = this, self = handle[owner_symbol];
  if (err) {
    self.emit("error", err);
    return;
  }
  clientHandle[kServerSocket] = handle;
  let options = self[bunSocketServerOptions], { [kSocketClass]: SClass } = options, pauseOnConnect = self.pauseOnConnect, _socket = new SClass({
    allowHalfOpen: self.allowHalfOpen,
    highWaterMark: self.highWaterMark,
    secureContext: SClass === Socket ? void 0 : self._sharedCreds
  });
  if (_socket.isServer = !0, typeof _socket[bunTlsSymbol] === "function")
    _socket._requestCert = self._requestCert, _socket._rejectUnauthorized = self._rejectUnauthorized;
  _socket[kAttach](clientHandle);
  try {
    let blockList = self.blockList;
    if (blockList) {
      let addressType = isIP(clientHandle.remoteAddress);
      if (addressType && blockList.check(clientHandle.remoteAddress, `ipv${addressType}`)) {
        clientHandle.end();
        return;
      }
    }
    if (self.maxConnections != null && self._connections >= self.maxConnections) {
      let data = {
        localAddress: _socket.localAddress,
        localPort: _socket.localPort || clientHandle.localPort,
        localFamily: _socket.localFamily,
        remoteAddress: _socket.remoteAddress,
        remotePort: _socket.remotePort,
        remoteFamily: _socket.remoteFamily || "IPv4"
      };
      clientHandle.end(), self.emit("drop", data);
      return;
    }
  } catch (e) {
    clientHandle.end(), reportError(e);
    return;
  }
  let isTLS = typeof _socket[bunTlsSymbol] === "function";
  if (self.noDelay && clientHandle.setNoDelay)
    _socket[kSetNoDelay] = !0, clientHandle.setNoDelay(!0);
  if (self.keepAlive && clientHandle.setKeepAlive)
    _socket[kSetKeepAlive] = !0, _socket[kSetKeepAliveInitialDelay] = keepAliveDelayOf(self), clientHandle.setKeepAlive(!0, _socket[kSetKeepAliveInitialDelay]);
  if (self._connections++, _socket.server = self, _socket._server = self, isTLS)
    initAcceptedTLSSocket(self, _socket), _socket[kAcceptedTLS] = self;
  else if (pauseOnConnect)
    pauseOnCreate(_socket, clientHandle);
  else
    _socket.read(0);
  try {
    options[kOnAccepted]?.(self, _socket), self.emit("connection", _socket);
  } catch (e) {
    reportError(e);
  }
  if (serverSocketChannel.hasSubscribers)
    serverSocketChannel.publish({ socket: _socket });
}
var {
  session: _session,
  connectError: _connectError,
  serverName,
  alpnCallback,
  ...AcceptedHandlers
} = SocketHandlers, AcceptedHandlersSNI = { ...AcceptedHandlers, serverName }, AcceptedHandlersALPN = { ...AcceptedHandlers, alpnCallback }, AcceptedHandlersSNIAndALPN = { ...AcceptedHandlers, serverName, alpnCallback };
function serverHandlersFor(server) {
  if (server._SNICallback)
    return server._ALPNCallback ? AcceptedHandlersSNIAndALPN : AcceptedHandlersSNI;
  return server._ALPNCallback ? AcceptedHandlersALPN : AcceptedHandlers;
}
var OnreadHandlers = {
  ...SocketHandlers,
  data(socket, buffer) {
    let self = socket.data;
    if (!self || isOfEarlierConnection(self, socket))
      return;
    if (self._unrefTimer(), socket[kAdoptedTLSRaw])
      return;
    let tail = self[kOnreadTail];
    if (tail !== void 0) {
      self[kOnreadTail] = Buffer.concat([tail, buffer]);
      return;
    }
    self[kOnreadDeliver](buffer);
  }
}, kNetTraceCat = "node,node.net,node.net.native", kTraceConnectActive = Symbol("kTraceConnectActive"), traceEvents;
function traceConnectStart(req, pipePath) {
  if (traceEvents ??= require("internal/bun/trace_events"), !traceEvents.isCategoryGroupEnabled(kNetTraceCat))
    return;
  if (pipePath !== void 0) {
    let isAbstract = pipePath.charCodeAt(0) === 0;
    traceEvents.emitEventWithArgs("b", kNetTraceCat, "connect", void 0, {
      path_type: isAbstract ? "abstract socket" : "file",
      pipe_path: isAbstract ? pipePath.slice(1) : pipePath
    });
  } else
    traceEvents.emitEvent("b", kNetTraceCat, "connect");
  req[kTraceConnectActive] = !0;
}
function traceConnectEnd(req) {
  if (req && req[kTraceConnectActive])
    req[kTraceConnectActive] = !1, traceEvents.emitEvent("e", kNetTraceCat, "connect");
}
function kConnectTcp(self, addressType, req, address, port) {
  let handle = self._handle, replaced = addressType === 6 ? handle.connect6 : handle.connect;
  if (typeof replaced === "function")
    return replaced.call(handle, req, address, port);
  return traceConnectStart(req), kConnectDispatch(self, req, {
    hostname: address,
    port,
    localAddress: req.localAddress || void 0,
    localPort: req.localPort || void 0,
    ipv6Only: addressType === 6,
    allowHalfOpen: !0,
    tls: req.tls,
    pauseOnConnect: req.pauseOnConnect
  });
}
function kConnectPipe(self, req, address) {
  let handle = self._handle, replaced = handle.connect;
  if (typeof replaced === "function")
    return replaced.call(handle, req, address);
  traceConnectStart(req, address);
  let errno = kConnectDispatch(self, req, {
    hostname: address,
    unix: address,
    allowHalfOpen: !0,
    tls: req.tls,
    pauseOnConnect: req.pauseOnConnect
  });
  if (errno === 0 || errno === uv().UV_EINVAL || errno === uv().UV_EISCONN)
    return errno;
  return setImmediate(afterPipeConnectFailed, self, handle, req, errno), 0;
}
function afterPipeConnectFailed(self, handle, req, errno) {
  if (self._handle === handle && handle[kConnectReq] === req)
    req.oncomplete(errno, handle, req, !0, !0);
}
function kConnectDispatch(self, req, opts) {
  let handle = self._handle;
  handle[kConnectReq] = req, opts.data = self, opts.socket = self[khandlers], req.dispatching = !0;
  let promise = doConnect(handle, opts);
  if (req.dispatching = !1, promise === void 0)
    return traceConnectEnd(req), uv().UV_EISCONN;
  promise.catch((_reason) => {
    traceConnectEnd(req);
  });
  let errno = req.errno;
  if (errno !== void 0)
    return req.errno = void 0, errno;
  return 0;
}
function Socket(options) {
  if (!(this instanceof Socket))
    return new Socket(options);
  let {
    socket,
    signal,
    allowHalfOpen = !1,
    onread = null,
    noDelay = !1,
    keepAlive = !1,
    keepAliveInitialDelay,
    ...opts
  } = options || {};
  if (options?.objectMode)
    throw $ERR_INVALID_ARG_VALUE("options.objectMode", options.objectMode, "is not supported");
  if (options?.readableObjectMode)
    throw $ERR_INVALID_ARG_VALUE("options.readableObjectMode", options.readableObjectMode, "is not supported");
  if (options?.writableObjectMode)
    throw $ERR_INVALID_ARG_VALUE("options.writableObjectMode", options.writableObjectMode, "is not supported");
  if (keepAliveInitialDelay !== void 0) {
    if (validateNumber(keepAliveInitialDelay, "options.keepAliveInitialDelay"), keepAliveInitialDelay < 0)
      keepAliveInitialDelay = 0;
  }
  let fd = opts.fd;
  if (fd !== void 0)
    validateInt32(fd, "options.fd", 0);
  Duplex.call(this, {
    ...opts,
    allowHalfOpen,
    emitClose: !1,
    autoDestroy: !0,
    decodeStrings: !1
  }), this._parent = null, this._parentWrap = null, this[kupgraded] = null, this[kStandaloneWrap] = !1, this[kOnUpgradedClose] = void 0, this[kOwesRawClose] = !1, this[kSetNoDelay] = Boolean(noDelay), this[kSetKeepAlive] = Boolean(keepAlive), this[kSetKeepAliveInitialDelay] = MathMax(0, ~~keepAliveInitialDelay), this[khandlers] = SocketHandlers, this[kDestroyOnRead] = !1, this[kBytesRead] = 0, this[kBytesWritten] = void 0, this[kLastBytesSent] = 0, this[kclosed] = !1, this[kended] = !1, this[kHungUp] = !1, this.connecting = !1, this._host = void 0, this._port = void 0, this[bunTLSConnectOptions] = null, this.timeout = 0, this[kTimeout] = null, this[kWriteReq] = void 0, this._pendingData = void 0, this._pendingEncoding = void 0, this._hadError = !1, this.isServer = !1, this._handle = options?.handle || null, this[ksocket] = void 0, this.server = void 0, this._server = void 0, this._peername = null, this._sockname = null, this._closeAfterHandlingError = !1, this.on("end", onSocketEnd);
  let stats, fdIsWriteOnly = !1;
  if (fd !== void 0) {
    if (opts.writable === !0) {
      try {
        stats = require("fs").fstatSync(fd);
      } catch {
        throw $ERR_INVALID_FD_TYPE("UNKNOWN");
      }
      if (stats.isFile())
        throw $ERR_INVALID_FD_TYPE("FILE");
    }
  }
  let typeOfService = opts.typeOfService;
  if (typeOfService !== void 0)
    validateInt32(typeOfService, "options.typeOfService", 0, 255), this[kSetTOS] = typeOfService;
  if (stats !== void 0) {
    let optionsReadable = opts.readable;
    if (stats.isFIFO() || stats.isCharacterDevice() || stats.isSocket() && optionsReadable !== !0) {
      if (fdIsWriteOnly = !0, optionsReadable !== !0 && optionsReadable !== !1)
        this.push(null), this.read(0);
    }
  }
  if (socket instanceof Socket)
    this[ksocket] = socket;
  if (onread) {
    if (typeof onread !== "object")
      throw TypeError("onread must be an object");
    if (typeof onread.callback !== "function")
      throw TypeError("onread.callback must be a function");
    if (!isUint8Array(onread.buffer) && typeof onread.buffer !== "function")
      onread = null;
  }
  if (onread) {
    let onreadBuffer = onread.buffer, onreadCallback = onread.callback, onreadBufferIsFn = typeof onreadBuffer === "function", self = this;
    if (this[kOnreadTail] = void 0, this[kOnreadDraining] = !1, onreadBufferIsFn) {
      let first = onreadBuffer();
      this[kOnreadBuffer] = isUint8Array(first) ? first : !0;
    } else
      this[kOnreadBuffer] = onreadBuffer;
    this[kOnreadDeliver] = function deliver(buffer) {
      let offset = 0, total = buffer.length;
      while (offset < total) {
        let dest = self[kOnreadBuffer];
        if (dest === !0) {
          let ret;
          try {
            if (ret = onreadCallback.call(self, total - offset, !0), onreadBufferIsFn) {
              let next = onreadBuffer();
              if (isUint8Array(next))
                self[kOnreadBuffer] = next;
            }
          } catch (e) {
            reportError(e);
          }
          if (self.destroyed)
            return;
          if (ret === !1 || self.isPaused())
            self[kOnreadTail] = kOnreadEmptyTail, readStop(self, self._handle);
          return;
        }
        if (dest.length === 0) {
          let err = Error("read ENOBUFS");
          err.code = "ENOBUFS", err.errno = uv().UV_ENOBUFS, err.syscall = "read", self.destroy(err);
          return;
        }
        let n = MathMin(dest.length, total - offset);
        dest.set(buffer.subarray(offset, offset + n)), offset += n;
        let ret;
        try {
          if (ret = onreadCallback.call(self, n, dest), onreadBufferIsFn) {
            let next = onreadBuffer();
            if (isUint8Array(next))
              self[kOnreadBuffer] = next;
          }
        } catch (e) {
          reportError(e);
        }
        if (self.destroyed)
          return;
        if (ret === !1 || self.isPaused()) {
          let rest = buffer.subarray(offset);
          self[kOnreadTail] = rest.length !== 0 ? rest : kOnreadEmptyTail, readStop(self, self._handle);
          return;
        }
      }
    }, this[khandlers] = OnreadHandlers;
  }
  if (signal)
    if (signal.aborted)
      process.nextTick(destroyNT, this, $makeAbortError(void 0, { cause: signal.reason }));
    else {
      addAbortListener ??= require("internal/bun/abort_listener").addAbortListener;
      let disposable = addAbortListener(signal, destroyWhenAborted.bind(this));
      this.once("close", disposable[Symbol.dispose]);
    }
  let optsBlockList = opts.blockList;
  if (optsBlockList) {
    if (!lazyBlockList().isBlockList(optsBlockList))
      throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", optsBlockList);
    this.blockList = optsBlockList;
  }
  if (fdIsWriteOnly)
    Socket.prototype.connect.call(this, { fd, [kFdIsWriteOnly]: !0 }), this[kended] = !0, this._handle.unref();
  else if (fd > 2 && opts.readable !== !1 && !this[bunTlsSymbol]) {
    try {
      stats ??= require("fs").fstatSync(fd);
    } catch {}
    if (stats?.isSocket())
      Socket.prototype.connect.call(this, { fd });
  }
}
$toClass(Socket, "Socket", Duplex);
Socket.prototype.address = function address() {
  return {
    address: this.localAddress,
    family: this.localFamily,
    port: this.localPort
  };
};
Socket.prototype._onTimeout = function() {
  let handle = this._handle;
  if (handle) {
    let { writeQueueSize } = handle, sent = handle.bytesWritten - writeQueueSize;
    if (writeQueueSize !== 0 && sent > this[kLastBytesSent]) {
      this[kLastBytesSent] = sent, this._unrefTimer();
      return;
    }
  }
  this.emit("timeout");
};
Object.defineProperty(Socket.prototype, "bufferSize", {
  get: function() {
    if (this._handle)
      return this.writableLength;
  }
});
Object.defineProperty(Socket.prototype, "bytesRead", {
  configurable: !1,
  enumerable: !0,
  get: function() {
    let handle = this._handle;
    return handle ? handleBytesRead(this, handle) : this[kBytesRead];
  }
});
Object.defineProperty(Socket.prototype, "_bytesDispatched", {
  get: function() {
    let handle = this._handle;
    return (handle ? handle.bytesWritten : this[kBytesWritten]) || 0;
  }
});
Object.defineProperty(Socket.prototype, "bytesWritten", {
  get: function() {
    let bytes = this._bytesDispatched, data = this._pendingData, writableBuffer = this.writableBuffer;
    if (!writableBuffer)
      return;
    for (let el of writableBuffer)
      bytes += el.chunk instanceof Buffer ? el.chunk.length : Buffer.byteLength(el.chunk, el.encoding);
    if (data)
      if (typeof data !== "string")
        bytes += data.length;
      else
        bytes += Buffer.byteLength(data, this._pendingEncoding || "utf8");
    return bytes;
  }
});
Socket.prototype[kAttach] = function(socket) {
  socket.data = this, socket[owner_symbol] = this;
  let timeout = this.timeout;
  if (timeout)
    this.setTimeout(timeout);
  this._handle = socket, this.connecting = !1;
};
Socket.prototype[kCloseRawConnection] = function() {
  let connection = this[kupgraded];
  if (!connection.destroyed)
    connection.removeListener("close", this[kOnUpgradedClose]);
  connection.connecting = !1, detachSocket(connection), connection.unref(), connection.destroy();
};
function startReadingNT(self) {
  if (!self.connecting && !self.isPaused())
    self.read(0);
}
Socket.prototype.connect = function connect(...args) {
  if (this.destroyed && this[kWriteReq])
    onWriteComplete(this, this[kWriteReq].writeHandle, uv().UV_ECANCELED);
  let [options, cb] = $isArray(args[0]) && args[0][normalizedArgsSymbol] ? args[0] : normalizeArgs(args), isTLS = typeof this[bunTlsSymbol] === "function";
  {
    let connection = this[ksocket], upgradeDuplex = !1, { port, host, path, socket, rejectUnauthorized, checkServerIdentity, session, fd, pauseOnConnect } = options;
    if (clientSocketChannel.hasSubscribers && fd == null && !socket && !connection)
      clientSocketChannel.publish({ socket: this });
    if (!socket && this[kupgraded] && !this.destroyed) {
      let ex = new ExceptionWithHostPort(uv().UV_EISCONN, "connect", path || host || "localhost", port);
      return process.nextTick(destroyNT, this, ex), this;
    }
    if (isTLS)
      this.servername = options.servername;
    if (socket)
      connection = socket;
    if (fd != null) {
      if (this._handle?.fd !== fd) {
        this._handle ??= newDetachedSocket(!1);
        let fdOptions = {
          fd,
          fdIsRawSocket: options.fdIsRawSocket === !0,
          allowHalfOpen: !0,
          pauseOnConnect
        };
        if (options[kFdIsWriteOnly])
          $putByIdDirectPrivate(fdOptions, "fdIsWriteOnly", !0);
        let errno = kConnectDispatch(this, { oncomplete: afterOpenFd }, fdOptions);
        if (errno !== 0)
          throw new ErrnoException(errno, "open");
      }
      if (pauseOnConnect)
        pauseOnCreate(this, this._handle);
      else
        process.nextTick(startReadingNT, this);
      return this;
    }
    if (pauseOnConnect)
      this.readableFlowing = !1;
    else
      this.connecting = !0, process.nextTick(startReadingNT, this);
    if (!(socket && $isObject(socket) && (isTLS ? isWrappableStream(socket) : socket instanceof Duplex)) && port === void 0 && path == null)
      throw $ERR_MISSING_ARGS(["options", "port", "path"]);
    var tls = void 0;
    if (isTLS) {
      if (checkServerIdentity !== void 0)
        validateFunction(checkServerIdentity, "options.checkServerIdentity");
      if (this.isServer = !1, this._requestCert = !0, tls = clientTLSOptions(this, { rejectUnauthorized, checkServerIdentity, session }, host), connection) {
        let connectedWithoutHandle = !connection._handle && !isNotConnected(connection);
        if (!(connection instanceof Socket) || typeof connection[bunTlsSymbol] === "function" || connectedWithoutHandle)
          if (isWrappableStream(connection))
            upgradeDuplex = !0;
          else
            throw TypeError("socket must be an instance of net.Socket or Duplex");
      }
      if (this.authorized = !1, this.secureConnecting = !0, this[kPreHandshakeWrite] = !1, this._secureEstablished = !1, this[kSessionAccepted] = !1, this._securePending = !0, this[kConnectOptions] = options, this.removeListener("end", onConnectEnd), !this[kStandaloneWrap])
        this.prependListener("end", onConnectEnd);
    }
    if (connection) {
      if (cb != null)
        this.once("secureConnect", cb);
      if (this._undestroy(), linkUpgraded(this, connection), upgradeDuplex || !this.connecting)
        attachClientTLS(this, connection, tls, upgradeDuplex);
      else
        connection.once("connect", attachClientTLS.bind(null, this, connection, tls, !1));
      if (this.connecting)
        connection.once("connect", onUpgradedConnect.bind(null, this, connection));
      return this;
    }
  }
  if (cb !== null)
    this.once(isTLS ? "secureConnect" : "connect", cb);
  if (this._parent?.connecting)
    return this;
  let socketWrite = Socket.prototype.write;
  if (this.write !== socketWrite)
    this.write = socketWrite;
  if (this.destroyed)
    detachSocket(this), this._peername = null, this._sockname = null;
  this.connecting = !0;
  let { path } = options, pipe = !!path;
  if (!this._handle)
    this._handle = newDetachedSocket(isTLS), initSocketHandle(this);
  if (!pipe)
    lookupAndConnect(this, options);
  else
    validateString(path, "options.path"), internalConnect(this, options, path);
  return this;
};
Socket.prototype[kReinitializeHandle] = function reinitializeHandle(handle) {
  this._handle?.close(), detachSocket(this), this._handle = handle, this._handle[owner_symbol] = this, initSocketHandle(this);
};
Socket.prototype.end = function end(data, encoding, callback) {
  return Duplex.prototype.end.call(this, data, encoding, callback);
};
Socket.prototype._destroy = function _destroy(err, callback, scheduleClose = setImmediate) {
  this.connecting = !1;
  let upgraded = this[kupgraded];
  clearTimeout(this[kTimeout]);
  let released = unadoptedTransport(this);
  if (released !== void 0 && !this.resetAndClosing && this[kSessionAccepted] === !0)
    releaseTransport(released);
  let currentHandle = this._handle;
  if (currentHandle) {
    let isException = err ? !0 : !1;
    if (typeof this[bunTlsSymbol] === "function" || currentHandle[kAdoptedTLSRaw])
      releaseHeldFlight(currentHandle);
    if (this.resetAndClosing) {
      this.resetAndClosing = !1;
      let transport = unadoptedTransport(this);
      if (transport !== void 0)
        abortTransport(transport);
      let err = this._handle.terminate();
      if (setImmediate(() => {
        this.emit("close", isException);
      }), err)
        this.emit("error", new ErrnoException(err, "reset"));
    } else if (this._closeAfterHandlingError)
      queueMicrotask(() => closeSocketHandle(this, currentHandle, isException, !0));
    else if (currentHandle[kAdoptedTLSRaw])
      currentHandle.pause?.(), setImmediate(closeAdoptedTLSRawNT, this, currentHandle, isException);
    else
      closeSocketHandle(this, currentHandle, isException, !1, scheduleClose);
    if (!this._closeAfterHandlingError)
      detachSocket(this);
    callback(err), closeOwedRaw(this, upgraded);
  } else {
    callback(err), closeOwedRaw(this, upgraded);
    let transport = transportToDestroy(this);
    if (transport !== void 0)
      abortTransport(transport);
    if (transport instanceof Socket)
      transport.once("close", emitCloseNT.bind(null, this, err ? !0 : !1));
    else
      process.nextTick(emitCloseNT, this, err ? !0 : !1);
  }
  let server = this._server;
  if (server) {
    if (server._connections--, server._emitCloseIfDrained)
      server._emitCloseIfDrained();
  }
};
Socket.prototype._final = function _final(callback) {
  if (this.connecting)
    return this.once("connect", this._final.bind(this, callback));
  let socket = this._handle;
  if (!socket && !this[kupgraded])
    return callback();
  process.nextTick(endNT, this, socket, callback);
};
Object.defineProperty(Socket.prototype, "localAddress", {
  get: function() {
    return this._getsockname().address;
  }
});
Object.defineProperty(Socket.prototype, "localFamily", {
  get: function() {
    return this._getsockname().family;
  }
});
Object.defineProperty(Socket.prototype, "localPort", {
  get: function() {
    return this._getsockname().port;
  }
});
Object.defineProperty(Socket.prototype, "_connecting", {
  get: function() {
    return this.connecting;
  }
});
Object.defineProperty(Socket.prototype, "pending", {
  get: function() {
    return !this._handle || this.connecting;
  }
});
function hasUnflushedWrites(connection) {
  return connection.writableLength > 0 || connection[kWriteReq] !== void 0 || httpConnectionOf(connection._handle) !== void 0;
}
function drainOnreadTail(self, fromRead) {
  if (self[kOnreadTail] === void 0)
    return !1;
  if (fromRead)
    self[kOnreadReadRequested] = !0;
  if (!self[kOnreadDraining])
    self[kOnreadDraining] = !0, process.nextTick(drainOnreadTailNT, self);
  return !0;
}
function drainOnreadTailNT(socket) {
  socket[kOnreadDraining] = !1;
  let fromRead = socket[kOnreadReadRequested];
  socket[kOnreadReadRequested] = !1;
  let tail = socket[kOnreadTail];
  if (tail === void 0 || socket.destroyed)
    return;
  if (!fromRead && socket.isPaused())
    return;
  if (socket[kOnreadTail] = void 0, socket[kOnreadDeliver](tail), socket[kOnreadTail] !== void 0 || socket.destroyed)
    return;
  if (socket[kOnreadPendingEnd])
    socket[kOnreadPendingEnd] = !1, finishSocketEnd(socket);
  else if (fromRead || !socket.isPaused())
    readStart(socket, socket._handle);
}
Socket.prototype.resume = function resume() {
  if (this.destroyed)
    return this;
  let ret = Duplex.prototype.resume.call(this);
  if (this[kOnreadBuffer] !== void 0 && !this.connecting && !drainOnreadTail(this))
    readStart(this, this._handle);
  return ret;
};
Socket.prototype.pause = function pause() {
  let handle = this._handle;
  if (handle && this[kOnreadBuffer] !== void 0 && !this.connecting && !this.secureConnecting && !this.destroyed)
    readStop(this, handle);
  return Duplex.prototype.pause.call(this);
};
Socket.prototype[kReadStop] = function() {
  let handle = this._handle;
  if (handle)
    readStop(this, handle);
};
Socket.prototype[Symbol.for("::bunUpgradeServerTLS::")] = function(connection, tls) {
  linkUpgraded(this, connection);
  let options = { data: this, tls, socket: serverHandlersFor(this), isServer: !0 }, socket = connection._handle;
  if (!socket || connection[kclosed] && connection.allowHalfOpen || !(connection instanceof Socket) || connection.encrypted || isNamedPipeSocket(socket) || hasUnflushedWrites(connection))
    attachTLSEngine(this, connection, options);
  else if (connection.connecting)
    connection.once("connect", process.nextTick.bind(null, adoptServerTLS, this, connection, options));
  else
    process.nextTick(adoptServerTLS, this, connection, options);
  if (this.connecting)
    connection.once("connect", onUpgradedConnect.bind(null, this, connection));
};
Socket.prototype[kUpgradeClientTLS] = function(connection, servername) {
  Socket.prototype.connect.call(this, {
    socket: connection,
    servername,
    rejectUnauthorized: this._rejectUnauthorized
  });
};
Socket.prototype.read = function read(size) {
  if (this[kOnreadBuffer] !== void 0 && !this.connecting && !drainOnreadTail(this, !0))
    readStart(this, this._handle);
  return Duplex.prototype.read.call(this, size);
};
Socket.prototype._read = function _read(size) {
  let socket = this._handle;
  if (this.connecting || !socket)
    this.once("connect", () => this._read(size));
  else if (!drainOnreadTail(this, !0))
    readStart(this, socket);
};
Socket.prototype._reset = function _reset() {
  return this.resetAndClosing = !0, this.destroy();
};
Socket.prototype._getpeername = function() {
  if (!this._handle || this.connecting)
    return this._peername || {};
  else if (!this._peername) {
    let family = this._handle.remoteFamily;
    if (!family)
      return {};
    this._peername = {
      family,
      address: this._handle.remoteAddress,
      port: this._handle.remotePort
    };
  }
  return this._peername;
};
Socket.prototype._getsockname = function() {
  if (!this._handle || this.connecting)
    return this._sockname || {};
  else if (!this._sockname) {
    let family = this._handle.localFamily;
    if (!family)
      return {};
    this._sockname = {
      family,
      address: this._handle.localAddress,
      port: this._handle.localPort
    };
  }
  return this._sockname;
};
Object.defineProperty(Socket.prototype, "readyState", {
  get: function() {
    if (this.connecting)
      return "opening";
    if (this.readable && this.writable)
      return "open";
    if (this.readable && !this.writable)
      return "readOnly";
    if (!this.readable && this.writable)
      return "writeOnly";
    return "closed";
  }
});
Socket.prototype.ref = function ref() {
  this[kUserUnrefed] = !1, this[kPausedUnref] = !1;
  let socket = this._handle;
  if (!socket)
    return this.once("connect", this.ref), this;
  let tlsSocket = socket[kAdoptedTLSRaw];
  if (tlsSocket)
    tlsSocket.ref();
  else if (!this[kended] || this[kWriteReq])
    socket.ref();
  return this;
};
Object.defineProperty(Socket.prototype, "remotePort", {
  get: function() {
    return this._getpeername().port;
  }
});
Object.defineProperty(Socket.prototype, "remoteAddress", {
  get: function() {
    return this._getpeername().address;
  }
});
Object.defineProperty(Socket.prototype, "remoteFamily", {
  get: function() {
    return this._getpeername().family;
  }
});
Socket.prototype.resetAndDestroy = function resetAndDestroy() {
  if (this._handle)
    if (this.connecting)
      this.once("connect", () => this._reset());
    else
      this._reset();
  else
    this.destroy($ERR_SOCKET_CLOSED());
  return this;
};
function keepAliveDelayOf(server) {
  let delay = server.keepAliveInitialDelay * 1000;
  return delay > 0 && delay <= 2147483647 ? delay : 0;
}
Socket.prototype.setKeepAlive = function setKeepAlive(enable = !1, initialDelayMsecs = 0) {
  enable = Boolean(enable);
  let initialDelay = MathMax(0, ~~initialDelayMsecs);
  if (!this._handle)
    return this[kSetKeepAlive] = enable, this[kSetKeepAliveInitialDelay] = initialDelay, this;
  if (!this._handle.setKeepAlive)
    return this;
  if (enable !== this[kSetKeepAlive] || enable && this[kSetKeepAliveInitialDelay] !== initialDelay)
    this[kSetKeepAlive] = enable, this[kSetKeepAliveInitialDelay] = initialDelay, this._handle.setKeepAlive(enable, initialDelay);
  return this;
};
Socket.prototype.setNoDelay = function setNoDelay(enable = !0) {
  if (enable = Boolean(enable === void 0 ? !0 : enable), !this._handle)
    return this[kSetNoDelay] = enable, this;
  if (this._handle.setNoDelay && enable !== this[kSetNoDelay])
    this[kSetNoDelay] = enable, this._handle.setNoDelay(enable);
  return this;
};
function handleHasNoTypeOfService(socket, err) {
  return err === uv().UV_EINVAL || err === uv().UV_EBADF && !socket.connecting;
}
Socket.prototype.setTypeOfService = function setTypeOfService(tos) {
  if (Number.isNaN(tos))
    throw $ERR_INVALID_ARG_TYPE("tos", "number", tos);
  if (validateInt32(tos, "tos", 0, 255), !this._handle || !this._handle.setTypeOfService)
    return this[kSetTOS] = tos, this;
  if (tos !== this[kSetTOS]) {
    this[kSetTOS] = tos;
    let err = this._handle.setTypeOfService(tos);
    if (err && !0 && !handleHasNoTypeOfService(this, err))
      throw new ErrnoException(err, "setTypeOfService");
  }
  return this;
};
Socket.prototype.getTypeOfService = function getTypeOfService() {
  if (!this._handle || !this._handle.getTypeOfService)
    return this[kSetTOS] !== void 0 ? this[kSetTOS] : 0;
  let res = this._handle.getTypeOfService();
  if (typeof res === "number" && res < 0) {
    if (handleHasNoTypeOfService(this, res))
      return this[kSetTOS] !== void 0 ? this[kSetTOS] : 0;
    throw new ErrnoException(res, "getTypeOfService");
  }
  return res;
};
function onStreamTimeout(stream) {
  stream._onTimeout();
}
Socket.prototype.setTimeout = {
  setTimeout(msecs, callback) {
    if (this.destroyed)
      return this;
    if (this.timeout = msecs, msecs = getTimerDuration(msecs, "msecs"), clearTimeout(this[kTimeout]), msecs === 0) {
      if (callback !== void 0)
        validateFunction(callback, "callback"), this.removeListener("timeout", callback);
    } else if (this[kTimeout] = setTimeout(onStreamTimeout, msecs, this).unref(), callback !== void 0)
      validateFunction(callback, "callback"), this.once("timeout", callback);
    return this;
  }
}.setTimeout;
Socket.prototype._unrefTimer = function _unrefTimer() {
  for (let s = this;s !== null; s = s._parent)
    if (s[kTimeout])
      s[kTimeout].refresh();
};
Socket.prototype.unref = function unref() {
  this[kUserUnrefed] = !0;
  let socket = this._handle;
  if (!socket)
    return this.once("connect", this.unref), this;
  let tlsSocket = socket[kAdoptedTLSRaw];
  if (tlsSocket)
    tlsSocket.unref();
  else if (!waitsForKernel(this))
    socket.unref();
  return this;
};
Socket.prototype.destroySoon = function destroySoon() {
  if (this.writable)
    this.end();
  if (this.writableFinished)
    this.destroy();
  else
    this.once("finish", this.destroy);
};
Socket.prototype._writev = function _writev(data, callback) {
  let only, count = 0;
  for (let i = 0;i < data.length; i++)
    if (data[i].chunk.length !== 0 && ++count === 1)
      only = data[i];
  if (count === 1) {
    let { chunk, encoding } = only;
    if (typeof chunk === "string")
      return this._write(chunk, encoding, callback);
  }
  for (let i = 0;i < data.length; i++) {
    let { chunk, encoding } = data[i];
    data[i] = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
  }
  return this._write(Buffer.concat(data), "buffer", callback);
};
Socket.prototype._write = function _write(chunk, encoding, callback) {
  if (this.connecting) {
    let onClose = function() {
      callback($ERR_SOCKET_CLOSED_BEFORE_CONNECTION());
    };
    this._pendingData = chunk, this._pendingEncoding = encoding, this.once("connect", function connect() {
      this.off("close", onClose), this._write(chunk, encoding, callback);
    }), this.once("close", onClose);
    return;
  }
  let socket = this._handle;
  if (!socket && this[kupgraded] && !this.destroyed) {
    this._pendingData = chunk, this._pendingEncoding = encoding;
    let onClose = onUpgradeWriteClose.bind(this, callback);
    this.once(kUpgradeAttached, onUpgradeAttachedWrite.bind(this, chunk, encoding, callback, onClose)), this.once("close", onClose);
    return;
  }
  if (this._pendingData = null, this._pendingEncoding = "", !socket)
    return callback($ERR_SOCKET_CLOSED()), !1;
  if (this._unrefTimer(), this.secureConnecting)
    this[kPreHandshakeWrite] = !0;
  let status = $natives.writeAll(socket, chunk, encoding);
  if (status === !1) {
    if (this[kWriteReq] = { writeHandle: socket, writeCallback: callback, writeFrame: AsyncContextFrame.current() }, this.secureConnecting)
      this[kLastBytesSent] = -1;
    if (this[kUserUnrefed] ? waitsForKernel(this) : this[kended] || this[kPausedUnref])
      socket.ref?.();
  } else if (status !== !0) {
    let err = new ErrnoException(this[kHungUp] && status === uv().UV_EBADF ? uv().UV_EPIPE : status, "write");
    if (status !== uv().UV_ENOMEM && endsWithoutError(this))
      process.nextTick(callback, err);
    else
      callback(err);
  } else if (this.encrypted && !this[kSharesWrites])
    process.nextTick(callback);
  else
    callback();
};
function createConnection(...args) {
  let normalized = normalizeArgs(args), options = normalized[0], socket = new Socket(options), optionsTimeout = options.timeout;
  if (optionsTimeout)
    socket.setTimeout(optionsTimeout);
  try {
    return socket.connect(normalized);
  } catch (error) {
    if (!options.handle)
      socket.destroy();
    throw error;
  }
}
function lookupAndConnect(self, options) {
  let { localAddress, localPort } = options, host = options.host || "localhost", { port, autoSelectFamilyAttemptTimeout, autoSelectFamily } = options;
  if (validateStringWithoutNullBytes(host, "options.host"), localAddress && !isIP(localAddress))
    throw $ERR_INVALID_IP_ADDRESS(localAddress);
  if (localPort)
    validateNumber(localPort, "options.localPort");
  if (typeof port < "u") {
    if (typeof port !== "number" && typeof port !== "string")
      throw $ERR_INVALID_ARG_TYPE("options.port", ["number", "string"], port);
    validatePort(port);
  }
  if (port = +(port ?? 0) | 0, autoSelectFamily != null)
    validateBoolean(autoSelectFamily, "options.autoSelectFamily");
  else
    autoSelectFamily = getDefaultAutoSelectFamily();
  if (autoSelectFamilyAttemptTimeout != null) {
    if (validateInt32(autoSelectFamilyAttemptTimeout, "options.autoSelectFamilyAttemptTimeout", 1), autoSelectFamilyAttemptTimeout < 10)
      autoSelectFamilyAttemptTimeout = 10;
  } else
    autoSelectFamilyAttemptTimeout = getDefaultAutoSelectFamilyAttemptTimeout();
  self._host = host, self._port = port;
  let addressType = isIP(host);
  if (addressType) {
    process.nextTick(() => {
      if (self.connecting)
        internalConnect(self, options, host, port, addressType, localAddress, localPort);
    });
    return;
  }
  let optionsLookup = options.lookup;
  if (optionsLookup != null)
    validateFunction(optionsLookup, "options.lookup");
  if (dns === void 0)
    dns = require("dns");
  let dnsopts = {
    family: socketToDnsFamily(options.family),
    hints: options.hints || 0
  };
  if (!isWindows && dnsopts.family !== 4 && dnsopts.family !== 6 && dnsopts.hints === 0)
    dnsopts.hints = dns.ADDRCONFIG;
  let lookup = optionsLookup || dns.lookup;
  if (dnsopts.family !== 4 && dnsopts.family !== 6 && !localAddress && autoSelectFamily) {
    dnsopts.all = !0, lookupAndConnectMultiple(self, lookup, host, options, dnsopts, port, localAddress, localPort, autoSelectFamilyAttemptTimeout);
    return;
  }
  lookup(host, dnsopts, function emitLookup(err, ip, addressType) {
    if (self.emit("lookup", err, ip, addressType, host), !self.connecting)
      return;
    if (err)
      process.nextTick(destroyNT, self, err);
    else if (typeof ip !== "string" || !isIP(ip))
      err = $ERR_INVALID_IP_ADDRESS(ip), process.nextTick(destroyNT, self, err);
    else if (addressType !== 4 && addressType !== 6)
      err = $ERR_INVALID_ADDRESS_FAMILY(addressType, options.host, options.port), process.nextTick(destroyNT, self, err);
    else
      self._unrefTimer(), internalConnect(self, options, ip, port, addressType, localAddress, localPort);
  });
}
function socketToDnsFamily(family) {
  switch (family) {
    case "IPv4":
      return 4;
    case "IPv6":
      return 6;
  }
  return family;
}
function lookupAndConnectMultiple(self, lookup, host, options, dnsopts, port, localAddress, localPort, timeout) {
  lookup(host, dnsopts, function emitLookup(err, addresses) {
    if (!self.connecting)
      return;
    else if (err) {
      self.emit("lookup", err, void 0, void 0, host), process.nextTick(destroyNT, self, err);
      return;
    }
    let validAddresses = [[], []], validIps = [[], []], destinations;
    for (let i = 0, l = addresses.length;i < l; i++) {
      let address = addresses[i], { address: ip, family: addressType } = address;
      if (self.emit("lookup", err, ip, addressType, host), !self.connecting)
        return;
      if (isIP(ip) && (addressType === 4 || addressType === 6)) {
        destinations ||= addressType === 6 ? { 6: 0, 4: 1 } : { 4: 0, 6: 1 };
        let destination = destinations[addressType];
        if (!ArrayPrototypeIncludes.call(validIps[destination], ip))
          ArrayPrototypePush.call(validAddresses[destination], address), ArrayPrototypePush.call(validIps[destination], ip);
      }
    }
    if (!validAddresses[0].length && !validAddresses[1].length) {
      let { address: firstIp, family: firstAddressType } = addresses[0];
      if (!isIP(firstIp))
        err = $ERR_INVALID_IP_ADDRESS(firstIp), process.nextTick(destroyNT, self, err);
      else if (firstAddressType !== 4 && firstAddressType !== 6)
        err = $ERR_INVALID_ADDRESS_FAMILY(firstAddressType, options.host, options.port), process.nextTick(destroyNT, self, err);
      return;
    }
    let toAttempt = [];
    for (let i = 0, l = MathMax(validAddresses[0].length, validAddresses[1].length);i < l; i++) {
      if (i in validAddresses[0])
        ArrayPrototypePush.call(toAttempt, validAddresses[0][i]);
      if (i in validAddresses[1])
        ArrayPrototypePush.call(toAttempt, validAddresses[1][i]);
    }
    if (toAttempt.length === 1) {
      let { address: ip, family: addressType } = toAttempt[0];
      self._unrefTimer(), internalConnect(self, options, ip, port, addressType, localAddress, localPort);
      return;
    }
    self.autoSelectFamilyAttemptedAddresses = [];
    let context = {
      socket: self,
      addresses: toAttempt,
      current: 0,
      port,
      localPort,
      timeout,
      [kTimeout]: null,
      errors: [],
      options
    };
    self._unrefTimer(), internalConnectMultiple(context);
  });
}
function clientTLSOptions(self, options, host) {
  let bunTLS = self[bunTlsSymbol];
  if (typeof bunTLS !== "function")
    return;
  let tls = bunTLS.call(self, host);
  if (tls) {
    let { rejectUnauthorized, session, checkServerIdentity } = options;
    applyRejectUnauthorized(self, tls, rejectUnauthorized), tls.requestCert = !0, tls.session = session || tls.session, self.servername = tls.servername, tls.checkServerIdentity = checkServerIdentity || tls.checkServerIdentity, self[bunTLSConnectOptions] = tls;
  }
  return tls;
}
function internalConnect(self, options, address, port, addressType, localAddress, localPort) {
  let err;
  if (localPort)
    localAddress ||= addressType === 4 ? "0.0.0.0" : "::";
  let tls = clientTLSOptions(self, options, self._host);
  if (self.emit("connectionAttempt", address, port, addressType), self.destroyed)
    return;
  if (addressType === 6 || addressType === 4) {
    if (self.blockList?.check(address, `ipv${addressType}`)) {
      self.destroy($ERR_IP_BLOCKED(address));
      return;
    }
    let req = {};
    if (req.oncomplete = afterConnect, req.address = address, req.port = port, req.localAddress = localAddress, req.localPort = localPort, req.addressType = addressType, req.tls = tls, req.pauseOnConnect = options.pauseOnConnect, err = kConnectTcp(self, addressType, req, address, port), !err && hasObserver("net"))
      startPerf(self, kPerfHooksNetConnectContext, {
        type: "net",
        name: "connect",
        detail: { host: address, port }
      });
  } else {
    let req = {};
    req.address = address, req.oncomplete = afterConnect, req.tls = tls, req.pauseOnConnect = options.pauseOnConnect, err = kConnectPipe(self, req, address);
  }
  if (err) {
    let ex = new ExceptionWithHostPort(err, "connect", address, port);
    self.destroy(ex);
  }
}
function internalConnectMultiple(context, canceled) {
  clearTimeout(context[kTimeout]);
  let self = context.socket;
  if (self._aborted)
    return;
  if (canceled || context.current === context.addresses.length) {
    if (context.errors.length === 0) {
      self.destroy($ERR_SOCKET_CONNECTION_TIMEOUT());
      return;
    }
    self.destroy(new NodeAggregateError(context.errors));
    return;
  }
  let current = context.current++;
  if (current > 0)
    self[kReinitializeHandle](newDetachedSocket(typeof self[bunTlsSymbol] === "function"));
  let { localPort, port } = context, { address, family: addressType } = context.addresses[current], localAddress = localPort ? addressType === 4 ? "0.0.0.0" : "::" : void 0;
  if (self.blockList?.check(address, `ipv${addressType}`)) {
    let ex = $ERR_IP_BLOCKED(address);
    ArrayPrototypePush.call(context.errors, ex), self.emit("connectionAttemptFailed", address, port, addressType, ex), internalConnectMultiple(context);
    return;
  }
  let tls = clientTLSOptions(self, context.options, self._host);
  if (self.emit("connectionAttempt", address, port, addressType), self.destroyed)
    return;
  let req = {};
  req.oncomplete = afterConnectMultiple.bind(void 0, context, current), req.address = address, req.port = port, req.localAddress = localAddress, req.localPort = localPort, req.addressType = addressType, req.tls = tls, req.pauseOnConnect = context.options.pauseOnConnect, ArrayPrototypePush.call(self.autoSelectFamilyAttemptedAddresses, `${address}:${port}`);
  let err = kConnectTcp(self, addressType, req, address, port);
  if (err) {
    let ex = new ExceptionWithHostPort(err, "connect", address, port);
    if (ArrayPrototypePush.call(context.errors, ex), self.emit("connectionAttemptFailed", address, port, addressType, ex), self.connecting)
      internalConnectMultiple(context);
    return;
  }
  if (!self.connecting || context.current !== current + 1)
    return;
  if (hasObserver("net"))
    startPerf(context, kPerfHooksNetConnectContext, {
      type: "net",
      name: "connect",
      detail: { host: address, port }
    });
  if (current < context.addresses.length - 1)
    context[kTimeout] = setTimeout(internalConnectMultipleTimeout, context.timeout, context, req, self._handle).unref();
}
function internalConnectMultipleTimeout(context, req, handle) {
  if (!context.socket.connecting)
    return;
  if (context.socket.emit("connectionAttemptTimeout", req.address, req.port, req.addressType), req.oncomplete = void 0, traceConnectEnd(req), ArrayPrototypePush.call(context.errors, createConnectionError(req, uv().UV_ETIMEDOUT)), handle.close(), context.socket.connecting)
    internalConnectMultiple(context);
}
function applySocketOptions(self, handle) {
  if (self[kSetTOS] !== void 0 && handle.setTypeOfService)
    handle.setTypeOfService(self[kSetTOS]);
  if (self[kSetNoDelay] && handle.setNoDelay)
    handle.setNoDelay(!0);
  if (self[kSetKeepAlive] && handle.setKeepAlive)
    handle.setKeepAlive(!0, self[kSetKeepAliveInitialDelay]);
}
function afterOpenFd(_status, handle) {
  let self = handle[owner_symbol];
  self._unrefTimer(), applySocketOptions(self, handle);
  try {
    self.emit("connect", self), self.emit("ready");
  } catch (e) {
    reportError(e);
  }
}
function afterConnect(status, handle, req, readable, writable) {
  if (traceConnectEnd(req), !handle)
    return;
  let self = handle[owner_symbol];
  if (!self)
    return;
  if (self.destroyed)
    return;
  if (!self.connecting)
    return;
  if (self.connecting = !1, self._sockname = null, status === 0) {
    if (self.readable && !readable)
      self.push(null), self.read();
    if (self.writable && !writable)
      self.end();
    self._unrefTimer(), applySocketOptions(self, self._handle);
    let pausedBeforeConnect = self.isPaused() || self.readableEnded && self[kOnreadBuffer] === void 0;
    if (pausedBeforeConnect && !self.encrypted)
      readStop(self, self._handle);
    try {
      self.emit("connect"), self.emit("ready");
    } catch (e) {
      reportError(e);
    }
    if (self[kPerfHooksNetConnectContext] && hasObserver("net"))
      stopPerf(self, kPerfHooksNetConnectContext);
    if (readable && !self.isPaused())
      self.read(0);
    else if (!pausedBeforeConnect && !self.encrypted && !self._readableState.reading)
      readStop(self, self._handle);
  } else {
    let details, localAddress = req.localAddress, localPort;
    if (localAddress && (localPort = req.localPort))
      details = localAddress + ":" + localPort;
    let ex = new ExceptionWithHostPort(status, "connect", req.address, req.port, details);
    if (details)
      ex.localAddress = req.localAddress, ex.localPort = req.localPort;
    self.emit("connectionAttemptFailed", req.address, req.port, req.addressType, ex), self.destroy(ex);
  }
}
function afterConnectMultiple(context, current, status, handle, req, readable, writable) {
  if (traceConnectEnd(req), clearTimeout(context[kTimeout]), status === 0 && current !== context.current - 1) {
    handle.close();
    return;
  }
  let self = context.socket;
  if (status !== 0) {
    let ex = createConnectionError(req, status);
    if (ArrayPrototypePush.call(context.errors, ex), self.emit("connectionAttemptFailed", req.address, req.port, req.addressType, ex), context.socket.connecting)
      internalConnectMultiple(context, status === uv().UV_ECANCELED);
    return;
  }
  if (hasObserver("net") && context[kPerfHooksNetConnectContext])
    self[kPerfHooksNetConnectContext] = context[kPerfHooksNetConnectContext];
  afterConnect(status, self._handle, req, readable, writable);
}
function createConnectionError(req, status) {
  let details, localAddress = req.localAddress, localPort;
  if (localAddress && (localPort = req.localPort))
    details = localAddress + ":" + localPort;
  let ex = new ExceptionWithHostPort(status, "connect", req.address, req.port, details);
  if (details)
    ex.localAddress = req.localAddress, ex.localPort = req.localPort;
  return ex;
}
function Server(options, connectionListener) {
  if (!(this instanceof Server))
    return new Server(options, connectionListener);
  if (EventEmitter.apply(this, []), typeof options === "function")
    connectionListener = options, options = {};
  else if (options == null || typeof options === "object")
    options = { ...options };
  else
    throw $ERR_INVALID_ARG_TYPE("options", ["Object", "Function"], options);
  let {
    allowHalfOpen = !1,
    keepAlive = !1,
    keepAliveInitialDelay,
    highWaterMark = getDefaultHighWaterMark(),
    pauseOnConnect = !1,
    noDelay = !1
  } = options;
  if (keepAliveInitialDelay !== void 0) {
    if (validateNumber(keepAliveInitialDelay, "options.keepAliveInitialDelay"), keepAliveInitialDelay < 0)
      keepAliveInitialDelay = 0;
  } else
    keepAliveInitialDelay = 0;
  if (this._connections = 0, this._handle = null, this._usingWorkers = !1, this.workers = [], this._unref = !1, this[bunSocketServerOptions] = void 0, this.allowHalfOpen = allowHalfOpen, this.keepAlive = Boolean(keepAlive), this.keepAliveInitialDelay = ~~(keepAliveInitialDelay / 1000), this.highWaterMark = highWaterMark, this.pauseOnConnect = Boolean(pauseOnConnect), this.noDelay = Boolean(noDelay), typeof connectionListener === "function")
    this.on("connection", connectionListener);
  this[bunSocketServerOptions] = options;
  let optionsBlockList = options.blockList;
  if (optionsBlockList) {
    if (!lazyBlockList().isBlockList(optionsBlockList))
      throw $ERR_INVALID_ARG_TYPE("options.blockList", "net.BlockList", optionsBlockList);
    this.blockList = optionsBlockList;
  }
}
$toClass(Server, "Server", EventEmitter);
Object.defineProperty(Server.prototype, "listening", {
  get() {
    return !!this._handle;
  }
});
Server.prototype[kForeignListener] = function(SocketClass, onAccepted, onSecure) {
  return this[bunSocketServerOptions] = { [kSocketClass]: SocketClass, [kOnAccepted]: onAccepted, [kOnSecure]: onSecure }, [serverHandlersFor(this), { _handle: { [owner_symbol]: this, onconnection } }];
};
Server.prototype.ref = function ref() {
  return this._unref = !1, this._handle?.ref(), this;
};
Server.prototype.unref = function unref() {
  return this._unref = !0, this._handle?.unref(), this;
};
Server.prototype.close = function close(callback) {
  if (this[kClusterListeningId] = (this[kClusterListeningId] || 0) + 1, typeof callback === "function")
    if (!this._handle)
      this.once("close", function close() {
        callback($ERR_SERVER_NOT_RUNNING());
      });
    else
      this.once("close", callback);
  if (this._handle) {
    if (typeof this._handle.stop === "function") {
      this._handle.stop(!1), setImmediate(noop);
      let clusterHandle = this[kClusterHandle];
      if (clusterHandle)
        this[kClusterHandle] = null, this[kClusterUnixPath] = void 0, clusterHandle.close();
    } else
      this._handle.close();
    this._handle = null;
  }
  return this._emitCloseIfDrained(), this;
};
Server.prototype[Symbol.asyncDispose] = function() {
  if (!this._handle)
    return Promise.resolve();
  let { resolve, reject, promise } = Promise.withResolvers();
  return this.close(function(err, ...args) {
    if (err)
      reject(err);
    else
      resolve(...args);
  }), promise;
};
Server.prototype._emitCloseIfDrained = function _emitCloseIfDrained() {
  if (this._handle || this._connections > 0)
    return;
  process.nextTick(() => {
    this.emit("close");
  });
};
Server.prototype.address = function address() {
  let server = this._handle;
  if (server) {
    let unix = server.unix || this[kClusterUnixPath];
    if (unix)
      return unix;
    let out = {}, err = this._handle.getsockname(out);
    if (err)
      throw new ErrnoException(err, "address");
    return out;
  }
  return null;
};
Server.prototype.getConnections = function getConnections(callback) {
  if (typeof callback === "function")
    process.nextTick(callback, null, this._connections);
  return this;
};
Server.prototype.listen = function listen(port, hostname, backlogArg) {
  if (this._handle)
    throw $ERR_SERVER_ALREADY_LISTEN();
  let argsLength = arguments.length, lastArg = argsLength > 0 ? arguments[argsLength - 1] : void 0, onListen = typeof lastArg === "function" ? lastArg : void 0, backlog = toNumber(argsLength > 1 && hostname) || toNumber(argsLength > 2 && backlogArg), options, hasNoAddress = argsLength === 0 || typeof port === "function";
  if (hasNoAddress)
    options = {};
  else if (port !== null && typeof port === "object")
    options = port;
  else if (isPipeName(port))
    options = { path: port };
  else
    options = typeof hostname === "string" ? { port, host: hostname } : { port };
  if (listenStartChannel.hasSubscribers)
    listenStartChannel.publish({ server: this, options });
  if (options !== port)
    options = { __proto__: null, ...options };
  if (hasNoAddress)
    options.port ??= 0;
  try {
    listenWithOptions(this, options, backlog, onListen);
  } catch (error) {
    throw publishListenError(this, error), error;
  }
  return this;
};
function listenWithOptions(server, options, backlog, onListen) {
  addServerAbortSignalOption(server, options);
  let { host: hostname, exclusive, path, port, ipv6Only, reusePort } = options;
  backlog = options.backlog || backlog;
  let { readableAll, writableAll } = options, fd, optionsFd = options.fd;
  if (typeof optionsFd === "number" && optionsFd >= 0)
    fd = optionsFd, port = 0;
  let isLinux = !0;
  if (port === void 0 && "port" in options || port === null)
    port = 0;
  if (typeof port === "number" || typeof port === "string")
    validatePort(port, "options.port"), port = +port | 0, path = void 0;
  else if (isPipeName(path)) {
    let isAbstractPath = path.startsWith("\x00");
    if (isLinux && isAbstractPath && (options.writableAll || options.readableAll)) {
      let message = `The argument 'options' can not set readableAll or writableAll to true when path is abstract unix socket. Received ${JSON.stringify(options)}`, error = TypeError(message);
      throw error.code = "ERR_INVALID_ARG_VALUE", error;
    }
    hostname = path, port = void 0;
  } else if (!("port" in options) && !("path" in options)) {
    let message = `The argument 'options' must have the property "port" or "path"`;
    try {
      message = `${message}. Received ${JSON.stringify(options)}`;
    } catch {}
    let error = TypeError(message);
    throw error.code = "ERR_INVALID_ARG_VALUE", error;
  } else {
    let message = "The argument 'options' is invalid";
    try {
      message = `${message}. Received ${JSON.stringify(options)}`;
    } catch {}
    let error = TypeError(message);
    throw error.code = "ERR_INVALID_ARG_VALUE", error;
  }
  let { callback } = options;
  if (typeof callback === "function")
    onListen = callback;
  if (reusePort === !0)
    exclusive = !0;
  let clusterHost = typeof hostname === "string" && hostname.length > 0 ? hostname : null, hostDefaulted = !hostname && fd === void 0;
  if (hostname = hostname || "::", onListen != null)
    server.once("listening", onListen);
  try {
    var tls = void 0, TLSSocketClass = void 0;
    let bunTLS = server[bunTlsSymbol], serverOptions = server[bunSocketServerOptions], contexts = null;
    if (typeof bunTLS === "function")
      [tls, TLSSocketClass] = bunTLS.call(server, hostname), serverOptions.servername = tls.serverName, serverOptions[kSocketClass] = TLSSocketClass, contexts = tls.contexts;
    else
      serverOptions[kSocketClass] = Socket;
    let flags = (ipv6Only === !0 ? 1 : 0) | (reusePort === !0 ? 2 : 0), queryAddress = null, queryPort = port, queryAddressType = 4;
    if (path)
      queryAddress = path, queryPort = -1, queryAddressType = -1;
    else if (fd !== void 0)
      queryPort = null, queryAddressType = null;
    else if (typeof clusterHost === "string")
      queryAddress = clusterHost, queryAddressType = isIP(clusterHost) || 4;
    for (;; )
      try {
        listenInCluster(server, queryAddress, queryPort, queryAddressType, backlog, fd, exclusive, ipv6Only, reusePort, readableAll, writableAll, flags, path, hostname, tls, contexts);
        break;
      } catch (err) {
        if (!hostDefaulted || err?.syscall !== "listen" || err.code === "EADDRINUSE")
          throw err;
        hostDefaulted = !1, hostname = "0.0.0.0";
      }
  } catch (err) {
    let address = path ?? (fd === void 0 ? hostname : null), { listenException } = require("internal/bun/net/errors");
    failToListen(server, listenException(err, address, path != null ? -1 : port));
  }
}
function publishListenError(server, error) {
  if (listenErrorChannel.hasSubscribers)
    listenErrorChannel.publish({ server, error });
}
function failToListen(server, error) {
  publishListenError(server, error), process.nextTick(emitErrorNextTick, server, error);
}
function announceListening(server) {
  if (listenEndChannel.hasSubscribers)
    listenEndChannel.publish({ server });
  process.nextTick(emitListeningNextTick, server);
}
Server.prototype[kRealListen] = function(path, port, hostname, exclusive, ipv6Only, reusePort, readableAll, writableAll, tls, contexts, fd) {
  if (reusePort)
    exclusive = !1;
  let serverOptions = this[bunSocketServerOptions], listenOptions = {
    tls,
    allowHalfOpen: !0,
    reusePort: reusePort || serverOptions?.reusePort || !1,
    ipv6Only: ipv6Only || serverOptions?.ipv6Only || !1,
    exclusive: exclusive || serverOptions?.exclusive || !1,
    socket: serverHandlersFor(this),
    data: this,
    pauseOnConnect: this.pauseOnConnect,
    ...path ? { unix: path } : fd != null ? { fd, hostname } : { port, hostname }
  };
  if ($putByIdDirectPrivate(listenOptions, "defaultTimeout", !1), this._handle = Bun.listen(listenOptions), path) {
    if ((readableAll || writableAll) && !0 && path.charCodeAt(0) !== 0) {
      let desired = 0;
      if (readableAll)
        desired |= 36;
      if (writableAll)
        desired |= 18;
      try {
        let fs = require("fs"), cur = fs.statSync(path).mode;
        if ((cur & desired) !== desired)
          fs.chmodSync(path, cur | desired);
      } catch (e) {
        throw this._handle?.stop?.(!0), this._handle = null, e;
      }
    }
  }
  this._handle[owner_symbol] = this, this._handle.onconnection = onconnection;
  let addr = this.address();
  if (addr && typeof addr === "object") {
    let familyLast = String(addr.family).slice(-1);
    this._connectionKey = `${familyLast}:${addr.address}:${port}`;
  }
  if (contexts)
    for (let [name, context] of contexts)
      addServerName(this._handle, name, context.context ?? context);
  if (this._unref)
    this.unref();
};
Server.prototype[EventEmitter.captureRejectionSymbol] = function(err, event, sock) {
  switch (event) {
    case "connection":
    case "secureConnection":
      sock.destroy(err);
      break;
    default:
      this.emit("error", err);
  }
};
Server.prototype.getsockname = function getsockname(out) {
  return out.port = this.address().port, out;
};
function emitErrorNextTick(self, error) {
  self.emit("error", error);
}
function emitListeningNextTick(self) {
  if (!self._handle || isStoppedModuleGraphRunning())
    return;
  self.emit("listening");
}
var clustering = require("internal/bun/cluster/isPrimary"), isPrimary = !0;
binding.whenAskedFor(() => void ({ isPrimary } = clustering));
var cluster;
function listenInCluster(server, address, port, addressType, backlog, fd, exclusive, ipv6Only, reusePort, readableAll, writableAll, flags, path, hostname, tls, contexts) {
  if (exclusive = !!exclusive, !isPrimary && cluster === void 0)
    cluster = require("cluster");
  if (!isPrimary && !exclusive && typeof address === "string" && address.length > 0 && typeof port === "number" && port >= 0 && isIP(address) === 0) {
    let lookupListeningId = server[kClusterListeningId] = (server[kClusterListeningId] || 0) + 1;
    require("dns").lookup(address, (err, ip, family) => {
      if (lookupListeningId !== server[kClusterListeningId])
        return;
      if (err) {
        publishListenError(server, err), server.emit("error", err);
        return;
      }
      listenInCluster(server, ip, port, family === 6 ? 6 : 4, backlog, fd, exclusive, ipv6Only, reusePort, readableAll, writableAll, flags, path, hostname, tls, contexts);
    });
    return;
  }
  if (isPrimary || exclusive) {
    server[kRealListen](path, port, hostname, exclusive, ipv6Only, reusePort, readableAll, writableAll, tls, contexts, fd), announceListening(server);
    return;
  }
  let serverQuery = {
    address,
    port,
    addressType,
    fd,
    flags,
    backlog,
    readableAll,
    writableAll,
    sharedOnly: tls ? !0 : void 0
  }, listeningId = server[kClusterListeningId] = (server[kClusterListeningId] || 0) + 1;
  cluster._getServer(server, serverQuery, function listenOnPrimaryHandle(err, handle, _reply) {
    if (listeningId !== server[kClusterListeningId]) {
      handle?.close();
      return;
    }
    if (err = checkBindError(err, port, handle), err) {
      let ex = new ExceptionWithHostPort(err, "bind", address, port);
      if (typeof _reply?.bunHint === "string")
        ex.message += `
  note: ${_reply.bunHint}`;
      publishListenError(server, ex), server.emit("error", ex);
      return;
    }
    let sharedFd = handle?.sharedFd;
    if (handle && typeof sharedFd === "number") {
      server[kClusterHandle] = handle, handle[kClusterOwner] = server, server[kClusterUnixPath] = path;
      try {
        if (tls)
          tls = server[bunTlsSymbol](hostname)[0], contexts = tls.contexts;
        server[kRealListen](void 0, port, hostname, exclusive, ipv6Only, reusePort, readableAll, writableAll, tls, contexts, sharedFd), handle.adopted = !0;
      } catch (err) {
        server[kClusterHandle] = null, server[kClusterUnixPath] = void 0, handle[kClusterOwner] = null, handle.close(), failToListen(server, err);
        return;
      }
      announceListening(server);
      return;
    }
    server[kClusterFauxListen](handle, backlog, path);
  });
}
var kClusterListeningId = Symbol("kClusterListeningId"), kClusterHandle = Symbol("kClusterHandle"), kClusterUnixPath = Symbol("kClusterUnixPath"), kClusterFauxListen = Symbol("kClusterFauxListen"), { kClusterOwner } = require("internal/bun/shared");
Server.prototype[kClusterFauxListen] = function(handle, backlog, path) {
  if (this[kClusterHandle] = handle, this._handle = handle, path)
    handle.unix = path;
  if (handle.onconnection = onClusterConnection, handle[kClusterOwner] = this, handle.listen(backlog || 511), this._unref)
    this.unref();
  announceListening(this);
};
function onClusterConnection(err, clientHandle) {
  let self = this[kClusterOwner];
  if (!self || self[kClusterHandle] !== this) {
    clientHandle?.close();
    return;
  }
  if (err) {
    self.emit("error", new ErrnoException(err, "accept"));
    return;
  }
  if (self.maxConnections != null && self._connections >= self.maxConnections) {
    self.emit("drop"), clientHandle.close();
    return;
  }
  let socket = new Socket({
    allowHalfOpen: self.allowHalfOpen,
    highWaterMark: self.highWaterMark
  });
  if (socket.isServer = !0, self.noDelay)
    socket[kSetNoDelay] = !0;
  if (self.keepAlive)
    socket[kSetKeepAlive] = !0, socket[kSetKeepAliveInitialDelay] = keepAliveDelayOf(self);
  try {
    socket.connect({ fd: clientHandle.fd, fdIsRawSocket: !0, pauseOnConnect: self.pauseOnConnect });
  } catch {
    clientHandle.close();
    return;
  }
  let blockList = self.blockList;
  if (blockList) {
    let remote = socket.remoteAddress, t = isIP(remote);
    if (t && blockList.check(remote, `ipv${t}`)) {
      socket.destroy();
      return;
    }
  }
  socket.server = self, socket._server = self, self._connections++;
  try {
    self.emit("connection", socket);
  } finally {
    if (serverSocketChannel.hasSubscribers)
      serverSocketChannel.publish({ socket });
  }
}
function createServer(options, connectionListener) {
  return new Server(options, connectionListener);
}
function normalizeArgs(args) {
  let arr;
  if (args.length === 0)
    return arr = [{}, null], arr[normalizedArgsSymbol] = !0, arr;
  let arg0 = args[0], options = {};
  if (typeof arg0 === "object" && arg0 !== null)
    options = arg0;
  else if (isPipeName(arg0))
    options.path = arg0;
  else if (options.port = arg0, args.length > 1 && typeof args[1] === "string")
    options.host = args[1];
  let cb = args[args.length - 1];
  if (typeof cb !== "function")
    arr = [options, null];
  else
    arr = [options, cb];
  return arr[normalizedArgsSymbol] = !0, arr;
}
function initSocketHandle(self) {
  if (self._undestroy(), self._sockname = null, self[kclosed] = !1, self[kended] = !1, self[kHungUp] = !1, self[kLastBytesSent] = 0, self[kOnreadTail] !== void 0)
    self[kOnreadTail] = void 0, self[kOnreadPendingEnd] = !1;
  let handle = self._handle;
  if (handle) {
    if (handle[owner_symbol] = self, self[kUserUnrefed] || self[kPausedUnref])
      handle.unref?.();
  }
}
function onSocketHandleClosed() {}
function closeSocketHandle(self, handle, isException, isCleanupPending = !1, scheduleClose = setImmediate) {
  let transport = transportToDestroy(self);
  if (transport !== void 0)
    abortTransport(transport);
  if (handle[kAdoptedTLSRaw]?.destroy(), handle.close(onSocketHandleClosed), isCleanupPending)
    setImmediate(emitCloseAndDetachHandle, self, isException, handle);
  else
    scheduleClose(emitClose, self, isException);
}
function emitClose(self, isException) {
  self.emit("close", isException);
}
function emitCloseAndDetachHandle(self, isException, handle) {
  if (emitClose(self, isException), self._handle === handle)
    detachSocket(self);
}
function checkBindError(err, port, handle) {
  if (err === 0 && port > 0 && handle.getsockname) {
    let out = {};
    err = handle.getsockname(out);
    let outPort;
    if (err === 0 && port !== (outPort = out.port))
      err = -4091;
  }
  return err;
}
function isPipeName(s) {
  return typeof s === "string" && toNumber(s) === !1;
}
function toNumber(x) {
  return (x = Number(x)) >= 0 ? x : !1;
}
var warnSimultaneousAccepts = !0;
function _setSimultaneousAccepts() {
  if (warnSimultaneousAccepts)
    process.emitWarning("net._setSimultaneousAccepts() is deprecated and will be removed.", "DeprecationWarning", "DEP0121"), warnSimultaneousAccepts = !1;
}
Server.prototype[kArmHandshakeTimeout] = function(socket) {
  initAcceptedTLSSocket(this, socket);
};
var netExports = {
  createServer,
  Server,
  createConnection,
  connect: createConnection,
  isIP,
  isIPv4,
  isIPv6,
  Socket,
  _normalizeArgs: normalizeArgs,
  _setSimultaneousAccepts,
  getDefaultAutoSelectFamily,
  setDefaultAutoSelectFamily,
  getDefaultAutoSelectFamilyAttemptTimeout,
  setDefaultAutoSelectFamilyAttemptTimeout,
  get BlockList() {
    return lazyBlockList();
  },
  set BlockList(value) {
    Object.defineProperty(netExports, "BlockList", { value, writable: !0, enumerable: !0, configurable: !0 });
  },
  get SocketAddress() {
    return SocketAddress ??= $natives.SocketAddress;
  },
  set SocketAddress(value) {
    Object.defineProperty(netExports, "SocketAddress", { value, writable: !0, enumerable: !0, configurable: !0 });
  },
  Stream: Socket
}, in_default = netExports;
module.exports = in_default;

// From src/js/node/net.ts:
// Hardcoded module "node:net"
// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
