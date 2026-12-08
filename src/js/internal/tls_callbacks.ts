// 'resumeSession', 'newSession', 'OCSPRequest', 'OCSPResponse' and `pskCallback`.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/tls/wrap.js
const { isUtf8 } = require("node:buffer");
const { isArrayBufferView } = require("node:util/types");
const { validateBuffer, validateObject, validateString } = require("internal/validators");

const enableTLSCallbacks = $bindgen("socket_body.bind.ts", "enableTLSCallbacks");
const enableTrace = $bindgen("socket_body.bind.ts", "enableTLSTrace");
const answerTLSCallback = $bindgen("socket_body.bind.ts", "answerTLSCallback");

// US_TLS_CALLBACK_* in libusockets.h
const enum Kind {
  ResumeSession,
  NewSession,
  OCSPRequest,
  OCSPResponse,
  Psk,
  PskIdentity,
  TicketEncrypt,
  TicketDecrypt,
  PlaintextWritable,
}

// PSK_MAX_PSK_LEN and PSK_MAX_IDENTITY_LEN
const maxPskLen = 256;
const maxIdentityLen = 128;

const kPskCallback = Symbol("pskcallback");
const kNewSession = Symbol("newSession");

function enable(socket, handle, sessions: boolean, ocsp: boolean, psk) {
  enableTLSCallbacks(handle, sessions, ocsp, !!psk);
  if (!psk) return;
  socket[kPskCallback] = psk.pskCallback;
  const hint = psk.pskIdentityHint;
  if (hint && socket.isServer && !answerTLSCallback(handle, Kind.PskIdentity, Buffer.from(hint))) {
    socket._hadError = true;
    socket._closeAfterHandlingError = true;
    socket.destroy($ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED("Failed to set PSK identity hint"));
  }
}

// The callback that 'resumeSession' and 'OCSPRequest' listeners get.
function answerOnce(socket, handle, kind: Kind) {
  let once = false;
  return function (err?, answer?) {
    if (once) return socket.destroy($ERR_MULTIPLE_CALLBACK());
    once = true;
    if (err) return socket.destroy(err);
    if (socket._handle === null) return socket.destroy($ERR_SOCKET_CLOSED());
    if (kind === Kind.OCSPRequest && answer) validateBuffer(answer, "OCSP response");
    if (isArrayBufferView(answer)) answerTLSCallback(handle, kind, answer);
    handle.resumeSNI(undefined, false);
  };
}

function loadSession(socket, handle, sessionId) {
  if (socket.destroyed) return;
  const onSession = answerOnce(socket, handle, Kind.ResumeSession);
  try {
    if (socket.server.emit("resumeSession", sessionId, onSession)) return;
  } catch (err) {
    return onSession(err);
  }
  handle.resumeSNI(undefined, false);
}

function requestOCSP(socket, handle, certificate, issuer) {
  if (socket.destroyed) return;
  try {
    if (socket.server.emit("OCSPRequest", certificate, issuer, answerOnce(socket, handle, Kind.OCSPRequest))) return;
  } catch (err) {
    return socket.destroy(err);
  }
  handle.resumeSNI(undefined, false);
}

function validatePsk(psk) {
  validateBuffer(psk, "psk");
  if (psk.length > maxPskLen) throw $ERR_INVALID_ARG_VALUE("psk", psk, `Pre-shared key exceeds ${maxPskLen} bytes`);
}

function onPskServerCallback(socket, handle, identity) {
  if (!isUtf8(identity)) return;
  const ret = socket[kPskCallback](socket, identity.toString());
  if (ret == null) return;
  let psk = ret;
  if (!isArrayBufferView(ret)) {
    if (typeof ret !== "object")
      throw $ERR_INVALID_ARG_TYPE("ret", ["Object", "Buffer", "TypedArray", "DataView"], ret);
    psk = ret.psk;
  }
  validatePsk(psk);
  answerTLSCallback(handle, Kind.Psk, psk);
}

function onPskClientCallback(socket, handle, hint) {
  const ret = socket[kPskCallback](hint === undefined ? null : hint.toString());
  if (ret == null) return;
  validateObject(ret, "ret");
  const { psk, identity } = ret;
  validatePsk(psk);
  validateString(identity, "identity");
  if (Buffer.byteLength(identity) > maxIdentityLen) {
    throw $ERR_INVALID_ARG_VALUE("identity", identity, `PSK identity exceeds ${maxIdentityLen} bytes`);
  }
  answerTLSCallback(handle, Kind.Psk, psk);
  answerTLSCallback(handle, Kind.PskIdentity, Buffer.from(identity));
}

function isTicketPart(value) {
  return isArrayBufferView(value) && value.byteLength === 16;
}

// SecureContext::TicketKeyCallback. Without an answer the handshake fails.
function onTicketKeyCallback(socket, handle, kind: Kind, name: Uint8Array, iv: Uint8Array) {
  const encrypts = kind === Kind.TicketEncrypt;
  const ret = socket.server?._sharedCreds?.context.onticketkeycallback?.(name, iv, encrypts);
  if (!$isArray(ret)) return;
  const { 0: result, 1: hmac, 2: aes } = ret;
  if (encrypts) ({ 3: name, 4: iv } = ret);
  if (result !== 0 && result !== 1 && result !== 2) return;
  if (!isArrayBufferView(hmac) || !isTicketPart(aes) || !isTicketPart(name) || !isTicketPart(iv)) return;
  const parts = [aes, name, iv, hmac].map(part => new Uint8Array(part.buffer, part.byteOffset, part.byteLength));
  answerTLSCallback(handle, kind, Buffer.concat([Buffer.from([result]), ...parts]));
}

// Runs inside the handshake. `true` suspends it until resumeSNI().
function dispatch(socket, handle, kind: Kind, a?: Uint8Array, b?: Uint8Array) {
  switch (kind) {
    case Kind.ResumeSession:
      setImmediate(loadSession, socket, handle, a);
      return true;
    case Kind.OCSPRequest:
      setImmediate(requestOCSP, socket, handle, a ?? null, b ?? null);
      return true;
    case Kind.NewSession:
      socket[kNewSession] = [a, b];
      socket._newSessionPending = true;
      break;
    case Kind.OCSPResponse:
      socket.emit("OCSPResponse", a ?? null);
      break;
    case Kind.Psk:
      try {
        (socket.isServer ? onPskServerCallback : onPskClientCallback)(socket, handle, a);
      } catch (err) {
        socket.destroy(err);
      }
      break;
    case Kind.TicketEncrypt:
    case Kind.TicketDecrypt:
      try {
        onTicketKeyCallback(socket, handle, kind, a!, b!);
      } catch (err) {
        socket.destroy(err);
      }
      break;
    case Kind.PlaintextWritable:
      const rawHandle = socket._parent?._handle;
      if (rawHandle) require("internal/net/accepted_transport").TCP.resumeWrite(rawHandle);
      break;
  }
  return false;
}

function emitNewSession(socket) {
  const { 0: sessionId, 1: session } = socket[kNewSession];
  socket[kNewSession] = undefined;
  socket._newSessionPending = false;
  try {
    socket.server.emit("newSession", sessionId, session, () => {});
  } catch (err) {
    socket.server.emit("error", err);
  }
}

export default { enable, enableTrace, dispatch, emitNewSession };
