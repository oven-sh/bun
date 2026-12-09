"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../rust/core.ts";
import { only } from "../../rust/vec.ts";
import { Relaxed } from "dough";
import { HTTP_CLIENT_PROXY } from "../bun-core/global.ts";
import { isIpHost } from "../bun-core/ip-address.ts";
import { zBoxAsZstr, zBoxFromBytes, zStrNulTerminate } from "../bun-core/util.ts";
import { ErrorKind, type HttpErrorError, ThrownHttpErrorError } from "./error.ts";
import { HTTPCertError } from "./httpcert-error.ts";
import { PeerVerification, peerVerificationCmp } from "./httpcontext.ts";
import {
  AlpnOffer,
  type HTTPClient,
  type NextStep,
  configureHttpClientWithAlpn,
  getCertErrorFromNo,
  getTlsHostname,
  handshakeFailure,
  httpThread,
  tempHostname,
} from "./index.ts";
import { HTTPStage, TransportEnd } from "./internal-state.ts";
import { ThrownTunnelClosed } from "./records.ts";
import { SSL_get_peer_cert_chain } from "../model/boringssl-sys/boringssl.ts";
import { type ControlFlow, ControlFlowKind } from "../model/core/ops/control-flow.ts";
import {
  deinit,
  flush,
  hasPendingData,
  initWithCtx,
  receiveData,
  refusedCiphertext,
  setInlineReject,
  ssl as sslWrapperSsl,
  writeData,
} from "../model/uws/ssl-wrapper.ts";
import type { UsBunVerifyErrorT } from "../uws-sys/index.ts";
import { type InternalSocket, newSocketHandlerWrite } from "../uws-sys/socket.ts";
import { FLAGS_FATAL_ERROR, FLAGS_RECEIVED_SSL_SHUTDOWN, Handler, type SSLWrapper, ThrownWriteDataError } from "../uws/index.ts";

class ClientHandlerAsHandler_2<U extends boolean> extends Handler {
  constructor(readonly it: Pinned<ClientHandler<U>>) {
    super();
  }

  onOpen(): void {
    this.it.onOpen();
  }

  onHandshake(a: boolean, b: UsBunVerifyErrorT): void {
    this.it.onHandshake(a, b);
  }

  write(a: Bytes): usize {
    return this.it.write(a);
  }

  onData(a: Bytes): void {
    this.it.onData(a);
  }

  onClose(): void {
    this.it.onClose();
  }
}

class EncryptHandlerAsHandler_2 extends Handler {
  constructor(readonly it: Pinned<EncryptHandler>) {
    super();
  }

  onOpen(): void {}

  onHandshake(a: boolean, b: UsBunVerifyErrorT): void {
    this.it.onHandshake(a, b);
  }

  write(a: Bytes): usize {
    return this.it.write(a);
  }

  onData(a: Bytes): void {
    this.it.onData(a);
  }

  onClose(): void {
    this.it.onClose();
  }
}

export class ProxyTunnel implements Value {
  constructor(
    /** `null` while `start` or `receive` runs it. They pass it on as `lentWrapper`. */
    public wrapper: SSLWrapper | null,
    /**
     * Property of the inner TLS session, not the owning client. Captured from
     * the client in record_verification() and restored to the next client in adopt()
     * so the pool's did_have_handshaking_error_while_reject_unauthorized_is_false
     * flag survives across reuse — otherwise a reject_unauthorized=false reuse
     * would re-pool with the flag erased, letting a later reject_unauthorized=true
     * request silently reuse a tunnel whose cert failed validation.
     */
    public didHaveHandshakingError: boolean,
    /**
     * How the inner TLS peer was authenticated. A CA-valid but wrong-hostname
     * cert produces error_no=0 so did_have_handshaking_error stays false;
     * without this, a strict caller could reuse a tunnel where the hostname
     * was never checked natively.
     */
    public verification: PeerVerification,
  ) {}

  static start<IS_SSL extends Exact<boolean>>(
    this_: Pinned<HTTPClient>,
    socket: InternalSocket,
    startPayload: Bytes,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    const result = caught(() => ProxyTunnel.create(this_), ThrownHttpErrorError);
    if (result instanceof ThrownHttpErrorError) {
      const err = result.error;
      return this_.closeAndFail<IS_SSL>(err, socket);
    }
    const wrapper2 = result;
    const wrapper = wrapper2;
    return ProxyTunnel.runWrapper(
      this_,
      socket,
      wrapper,
      (wrapper2, handler) => {
        ProxyTunnel.startWrapper(wrapper2, handler, startPayload);
      },
      isSsl,
    );
  }

  /** Gives `this` a tunnel, and returns its wrapper. */
  static create(this_: Pinned<HTTPClient>): SSLWrapper {
    // The context a direct connection with these options uses.
    const sslCtx = httpThread().sslCtxFor(this_.tlsProps);
    const wrapper = initWithCtx(sslCtx, true);
    // The inner connection's form of the `setInlineReject` call in `HTTPClient.configureTls`.
    if (this_.flags.rejectUnauthorized) setInlineReject(wrapper);
    const old = Relaxed.add(LIVE_TUNNELS, 0, 1);
    this_.proxyTunnel = new ProxyTunnel(null, false, PeerVerification.None);
    return wrapper;
  }

  static startWrapper(wrapper: SSLWrapper, handler: Handler, startPayload: Bytes): void {
    if (startPayload.length !== 0) {
      wrapper.startWithPayload(handler, startPayload);
      return;
    }
    wrapper.start(handler);
  }

  /** Gives `wrapper` back to the tunnel of `client` afterwards, if it still has one. */
  static runWrapper<IS_SSL extends Exact<boolean>>(
    client: Pinned<HTTPClient>,
    socket: InternalSocket,
    wrapper: SSLWrapper,
    call: (a: SSLWrapper, b: Handler) => void,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    const handler: Gc<Ref<Pinned<ClientHandler<IS_SSL>>>> = new Ref<Pinned<ClientHandler<IS_SSL>>>(
      new ClientHandler<IS_SSL>(client, socket, wrapper, /* nextStep */ { kind: ControlFlowKind.Continue, value: true }, isSsl),
    );
    call(wrapper, new ClientHandlerAsHandler_2<IS_SSL>(handler.value));
    const nextStep = handler.value.nextStep;
    const tunnel = client.proxyTunnel;
    if (tunnel !== null) tunnel.wrapper = wrapper;
    return nextStep;
  }

  withWrapper(this: Pinned<ProxyTunnel>, lentWrapper: SSLWrapper | null): SSLWrapper {
    return (lentWrapper ?? this.wrapper)!;
  }

  /** Outer socket became writable. */
  onWritable(this: Pinned<ProxyTunnel>, socket: InternalSocket, lentWrapper: SSLWrapper | null): void {
    const handler: Gc<Ref<Pinned<EncryptHandler>>> = new Ref<Pinned<EncryptHandler>>(new EncryptHandler(socket, true));
    // Sends what the socket refused, then cycles through the SSL state machine.
    flush(this.withWrapper(lentWrapper), new EncryptHandlerAsHandler_2(handler.value));
    const result = handler.value.result;
    if (result instanceof ThrownTunnelClosed) throw result;
  }

  /** Encrypted bytes arrived on the outer socket of `client`, which has a tunnel. */
  static receive<IS_SSL extends Exact<boolean>>(
    client: Pinned<HTTPClient>,
    socket: InternalSocket,
    buf: Bytes,
    isSsl: IS_SSL,
  ): ControlFlow<NextStep, true> {
    const tunnel = client.proxyTunnel;
    let wrapper2: SSLWrapper | null;
    if (tunnel !== null) {
      const old = tunnel.wrapper;
      tunnel.wrapper = null;
      wrapper2 = old;
    } else {
      wrapper2 = null;
    }
    const wrapper = wrapper2!;
    return ProxyTunnel.runWrapper(
      client,
      socket,
      wrapper,
      (wrapper2, handler) => {
        receiveData(wrapper2, handler, buf);
      },
      isSsl,
    );
  }

  /** `write` takes every byte and keeps what the socket refuses, so a body without a bound waits while this is true. */
  holdsRefusedCiphertext(this: Pinned<ProxyTunnel>, lentWrapper: SSLWrapper | null): boolean {
    "use inline";
    return refusedCiphertext(this.withWrapper(lentWrapper)) > 0;
  }

  /** The request counts as sent once the wrapper has taken it. */
  closesOverUnsentRequest(this: Pinned<ProxyTunnel>): boolean {
    "use inline";
    const wrapper = this.wrapper;
    return wrapper !== null && refusedCiphertext(wrapper) > 0;
  }

  /** `null` if TLS takes no data now. */
  write(this: Pinned<ProxyTunnel>, socket: InternalSocket, lentWrapper: SSLWrapper | null, buf: Bytes): usize | null {
    const handler: Gc<Ref<Pinned<EncryptHandler>>> = new Ref<Pinned<EncryptHandler>>(new EncryptHandler(socket, true));
    const written = caught(
      () => writeData(this.withWrapper(lentWrapper), new EncryptHandlerAsHandler_2(handler.value), buf),
      ThrownWriteDataError,
    );
    const result = handler.value.result;
    if (result instanceof ThrownTunnelClosed) throw result;
    try {
      if (written instanceof ThrownWriteDataError) throw written;
      return written;
    } catch (e) {
      if (!(e instanceof ThrownWriteDataError)) throw e;
      return null;
    }
  }

  canPool(this: Pinned<ProxyTunnel>): boolean {
    "use inline";
    const wrapper = this.wrapper;
    return wrapper !== null && isReusable(wrapper);
  }

  /** Call before the tunnel moves from `client` to the keep-alive pool. */
  recordVerification(this: Pinned<ProxyTunnel>, client: Pinned<HTTPClient>): void {
    // Capture the handshaking-error flag from the client — this is a property
    // of the inner TLS session, not the client. adopt() restores it to the
    // next client so re-pooling doesn't erase it.
    this.didHaveHandshakingError = client.flags.didHaveHandshakingError;
    // max semantics — a lax client is allowed to reuse a strict tunnel (the
    // existingSocket guard only blocks the reverse). When that lax client
    // pools it, it must not downgrade a hostname-verified TLS session.
    const other = this.verification;
    const peerVerification = client.targetVerification();
    this.verification = peerVerificationCmp(peerVerification, other) < 0 ? other : peerVerification;
  }

  /**
   * Reattach a pooled tunnel to a new HTTPClient. The TLS session
   * is reused as-is — no CONNECT and no new TLS handshake. The client's
   * request/response stage is set to .proxy_headers so the next onWritable
   * writes the HTTP request directly into the tunnel.
   */
  static adopt(self: Pinned<ProxyTunnel>, client: Pinned<HTTPClient>): void {
    // Restore the cert-error flag captured in record_verification() — no handshake
    // runs here, so the client's own flag would otherwise stay false and
    // re-pooling would erase the record.
    client.flags.didHaveHandshakingError = self.didHaveHandshakingError;
    client.proxyTunnel = self;
    client.flags.proxyTunneling = false;
    client.state.requestStage = HTTPStage.ProxyHeaders;
    client.state.responseStage = HTTPStage.ProxyHeaders;
    client.state.rewindRequestHead();
  }
}

/** For the leak test in proxy-stress-concurrent.test.ts, which reads it from the JS thread. */
const LIVE_TUNNELS: Lasting<u32[]> = only<u32>(0);

function outerSocketWrite(self: InternalSocket, data: Bytes): usize {
  return newSocketHandlerWrite(self, data, false);
}

/** The handler for a call that feeds the wrapper. */
class ClientHandler<IS_SSL extends Exact<boolean>> implements Value {
  constructor(
    public client: Pinned<HTTPClient>,
    readonly socket: InternalSocket,
    readonly wrapper: SSLWrapper,
    public nextStep: ControlFlow<NextStep, true>,
    readonly isSsl: IS_SSL,
  ) {}

  stopOnBreak(this: Pinned<ClientHandler<IS_SSL>>, flow: ControlFlow<NextStep, true>): void {
    "use inline";
    if (flow.kind === ControlFlowKind.Break) {
      this.nextStep = flow as ControlFlow<NextStep, true>;
      if (this.client.proxyTunnel === null || !isReusable(this.wrapper)) deinit(this.wrapper);
    }
  }

  fail(this: Pinned<ClientHandler<IS_SSL>>, err: HttpErrorError): void {
    "use inline";
    deinit(this.wrapper);
    this.nextStep = this.client.closeAndFail<IS_SSL>(err, this.socket);
  }

  onOpen(this: Pinned<ClientHandler<IS_SSL>>): void {
    onTunnelOpen(this.client, this.wrapper);
  }

  onData(this: Pinned<ClientHandler<IS_SSL>>, decodedData: Bytes): void {
    if (this.nextStep.kind === ControlFlowKind.Break) return;
    const client = this.client;
    const decrypted = classifyDecrypted(client, decodedData);
    let reportProgress: boolean | ThrownHttpErrorError;
    switch (decrypted) {
      case Decrypted.Body:
        reportProgress = caught((): boolean => client.handleResponseBody(decodedData, false), ThrownHttpErrorError);
        break;
      case Decrypted.BodyChunk:
        reportProgress = caught((): boolean => client.handleResponseBodyChunkedEncoding(decodedData), ThrownHttpErrorError);
        break;
      case Decrypted.Head: {
        const wrapper: SSLWrapper | null = this.wrapper;
        const flow: ControlFlow<NextStep, true> = client.handleOnDataHeaders(decodedData, this.socket, wrapper, this.isSsl);
        this.stopOnBreak(flow);
        return;
      }
      default:
        this.fail({ kind: ErrorKind.UnexpectedData });
        return;
    }
    let flow: ControlFlow<NextStep, true>;
    if (!(reportProgress instanceof ThrownHttpErrorError) && reportProgress) {
      flow = client.progressUpdate(this.socket);
    } else {
      if (!(reportProgress instanceof ThrownHttpErrorError) && !reportProgress) {
        client.maybePauseReceive(this.socket);
        return;
      }
      if (!(reportProgress instanceof ThrownHttpErrorError)) unreachable();
      const err = reportProgress.error;
      flow = client.closeAndFail<IS_SSL>(err, this.socket);
    }
    this.stopOnBreak(flow);
  }

  onHandshake(this: Pinned<ClientHandler<IS_SSL>>, handshakeSuccess: boolean, sslError: UsBunVerifyErrorT): void {
    if (this.nextStep.kind === ControlFlowKind.Break) return;
    const result = caught(() => onTunnelHandshake(this.client, this.wrapper, handshakeSuccess, sslError), ThrownHttpErrorError);
    if (!(!(result instanceof ThrownHttpErrorError) && result)) {
      if (!(result instanceof ThrownHttpErrorError) && !result) return;
      if (!(result instanceof ThrownHttpErrorError)) unreachable();
      const err = result.error;
      this.fail(err);
      return;
    }
    const client = this.client;
    if (client.wantsServerIdentityCheck()) {
      const sslPtr = sslWrapperSsl(this.wrapper);
      if (sslPtr === null) return;
      const flow = client.checkServerIdentity<IS_SSL>(this.socket, sslPtr, false);
      if (flow.kind === ControlFlowKind.Break) {
        this.stopOnBreak(flow);
        return;
      }
    }
    const flow = client.onWritable(this.socket, this.wrapper, this.isSsl, true);
    this.stopOnBreak(flow);
  }

  write(this: Pinned<ClientHandler<IS_SSL>>, encodedData: Bytes): usize {
    return outerSocketWrite(this.socket, encodedData);
  }

  onClose(this: Pinned<ClientHandler<IS_SSL>>): void {
    if (this.nextStep.kind === ControlFlowKind.Continue) {
      const end =
        (this.wrapper.inner.flags & FLAGS_RECEIVED_SSL_SHUTDOWN) !== 0 && refusedCiphertext(this.wrapper) === 0
          ? TransportEnd.Clean
          : TransportEnd.Failed;
      this.nextStep = this.client.onProxyTunnelClose<IS_SSL>(end, this.socket);
    }
  }
}

function onTunnelOpen(client: Pinned<HTTPClient>, wrapper: SSLWrapper): void {
  let was: usize = HTTP_CLIENT_PROXY[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(HTTP_CLIENT_PROXY, 0, was, was + 1);
    isDone = old === was;
    was = old;
  }
  client.state.responseStage = HTTPStage.ProxyHandshake;
  client.state.requestStage = HTTPStage.ProxyHandshake;
  const sslPtr = sslWrapperSsl(wrapper);
  if (sslPtr !== null) {
    const hostname = getTlsHostname(client, false);
    let owned: Bytes;
    let hostZ: Bytes | null;
    if (isIpHost(hostname)) {
      // IP literal — no SNI.
      hostZ = null;
    } else {
      const tempHostname2 = tempHostname();
      if (hostname.length < 0x2000) {
        tempHostname2.set(hostname);
        hostZ = zStrNulTerminate(tempHostname2, hostname.length);
      } else {
        owned = zBoxFromBytes(hostname);
        hostZ = zBoxAsZstr(owned);
      }
    }
    configureHttpClientWithAlpn(sslPtr, hostZ, AlpnOffer.H1);
  }
}

const enum Decrypted {
  Head,
  Body,
  BodyChunk,
  Unexpected,
}

function classifyDecrypted(client: Pinned<HTTPClient>, decodedData: Bytes): Decrypted {
  // While parked waiting for the JS `checkServerIdentity` verdict no request
  // has been written through the tunnel, so any decrypted application data
  // arriving here is unexpected.
  if (client.state.flags.isWaitingForCertCheck) return Decrypted.Unexpected;
  switch (client.state.responseStage) {
    case HTTPStage.Body:
      return Decrypted.Body;
    case HTTPStage.BodyChunk:
      return Decrypted.BodyChunk;
    case HTTPStage.ProxyHeaders:
      return Decrypted.Head;
    default:
      return Decrypted.Unexpected;
  }
}

/** Whether the request is to be sent now. */
function onTunnelHandshake(
  client: Pinned<HTTPClient>,
  wrapper: SSLWrapper,
  handshakeSuccess: boolean,
  sslError: UsBunVerifyErrorT,
): boolean {
  // Not the first report: a renegotiation, with the request already on its way.
  const firstReport = client.state.requestStage === HTTPStage.ProxyHandshake;
  if (firstReport) {
    client.state.responseStage = HTTPStage.ProxyHeaders;
    client.state.requestStage = HTTPStage.ProxyHeaders;
    client.state.rewindRequestHead();
  }
  const handshakeError = HTTPCertError.fromVerifyError(sslError);
  if (handshakeSuccess) {
    // handshake completed but we may have ssl errors
    client.flags.didHaveHandshakingError = handshakeError.errorNo !== 0;
    // only reject the connection if reject_unauthorized == true
    if (client.flags.rejectUnauthorized && client.flags.didHaveHandshakingError)
      throw new ThrownHttpErrorError(getCertErrorFromNo(handshakeError.errorNo));
    return firstReport;
  }
  // The wrapper reports a failed handshake together with the verify
  // result, which is `UNABLE_TO_GET_ISSUER_CERT` by default when the peer
  // never got as far as sending a certificate. Only a certificate that
  // was received can be what is wrong.
  const wrapperSsl = sslWrapperSsl(wrapper);
  const peerSentCertificate = wrapperSsl !== null && SSL_get_peer_cert_chain(wrapperSsl) !== null;
  throw new ThrownHttpErrorError(
    handshakeError.errorNo <= 0 || (client.flags.rejectUnauthorized && peerSentCertificate)
      ? handshakeFailure(handshakeError.errorNo)
      : { kind: ErrorKind.TLSHandshakeFailed },
  );
}

/** The handler for a call that does not feed the wrapper, which can then only seal records or fail. */
class EncryptHandler implements Value {
  constructor(
    readonly socket: InternalSocket,
    public result: true | ThrownTunnelClosed,
  ) {}

  onData(this: Pinned<EncryptHandler>, given: Bytes): void {
    this.onClose();
  }

  onHandshake(this: Pinned<EncryptHandler>, given: boolean, given2: UsBunVerifyErrorT): void {
    this.onClose();
  }

  write(this: Pinned<EncryptHandler>, encodedData: Bytes): usize {
    return outerSocketWrite(this.socket, encodedData);
  }

  onClose(this: Pinned<EncryptHandler>): void {
    this.result = new ThrownTunnelClosed(true);
  }
}

function isReusable(wrapper: SSLWrapper): boolean {
  return !wrapper.isShutdown() && (wrapper.inner.flags & FLAGS_FATAL_ERROR) === 0 && !hasPendingData(wrapper);
}
