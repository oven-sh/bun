"use dough";
import { declassify, latin1 } from "dough";
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { bytesOf } from "../system.ts";
import { certificates, copyOf, newError, newNodeBuffer, utf8 } from "./shared.ts";
import { On } from "./socket-handlers.ts";
import { SecureContext, Security, switchByName } from "./tls-options.ts";
import { isRightPeer, Trouble, WRONG_NAME } from "./tls-trouble.ts";
import { Closing, SocketState } from "./socket-state.ts";

/** The part that a script has in the handshake */
export abstract class Handshaking extends SocketState {
  protected startTls(socket: Socket, early: Uint8Array): void {
    const { security, context } = this.more;
    if (security === null || socket.isClosed || this.socket !== socket) return;
    if (context === null) return socket.close();
    if (socket.sentEnd && this.more.stream === null) return this.shookHands(false, null, null);
    if (this.isTlsServer) return this.secure(socket, Tls.server(context, this.logsKeys, true), early);
    const name = security.serverName || (this.hostname.startsWith("[") ? this.hostname.slice(1, -1) : this.hostname);
    context.options.namesAddress = !this.defersName || security.serverName !== "";
    context.options.ignoresHost = this.defersName || !context.options.rejectUnauthorized;
    this.secure(socket, Tls.client(context, name || (this.defersName ? "" : "localhost"), this.more.offered, this.logsKeys), early);
  }

  protected get named(): Security[] {
    return this.listener?.named.slice() ?? this.http?.named ?? [];
  }

  protected secure(socket: Socket, tls: Tls, early: Uint8Array): void {
    tls.mostPlain = this.more.mostPlain;
    this.more.offered = null;
    socket.secure(tls, early);
  }

  get logsKeys(): boolean {
    return this.handlers?.on(On.Keylog) != null;
  }

  noted(tls: Tls): void {
    const { handlers, socket } = this;
    for (const line of tls.keyLog?.splice(0) ?? []) this.tell(On.Keylog, newNodeBuffer(new TextEncoder().encode(line)), undefined, 2);
    for (const session of tls.newSessions.splice(0)) {
      checkpoint();
      if (this.handlers === handlers && this.socket === socket) this.tell(On.Session, newNodeBuffer(declassify(session.toBytes())), undefined, 2);
    }
    checkpoint();
  }

  /** False if the script wants none of them */
  protected chooseProtocol(tls: Tls): boolean {
    const handlers = this.handlers, handler = handlers?.on(On.Protocols) ?? null, offered = tls.question?.protocols.slice() ?? new Uint8Array(0);
    if (handlers === null || handler === null || offered.length === 0) return true;
    const result = handler.call(this, this, tls.serverName || undefined, newNodeBuffer(offered), 3, thrown => thrown);
    if (result === false) return true;
    if (result instanceof E.ErrorObject) this.report(handlers, result);
    const text = E.attempt<string>(() => latin1(utf8(E.toStr(result))), thrown => (this.report(handlers, thrown), ""));
    const chosen = typeof result === "string" && text.length < 256 ? text : "";
    tls.context.options.alpn = [chosen];
    checkpoint();
    return chosen !== "";
  }

  private keepsKey({ context }: Tls): boolean {
    return context.hasOtherKey && context.shown !== this.more.forProtocol;
  }

  /** Whether the handshake goes on */
  protected identifyAs(tls: Tls, context: JS): boolean {
    if (context instanceof SecureContext) tls.context.switchTo(context.made, true);
    else if (context != null || !(this.keepsKey(tls) || switchByName(tls, this.named))) return this.socket?.closeRudely(), false;
    if (tls.question?.isNew === false) this.chooseProtocol(tls);
    return true;
  }

  asked(tls: Tls): boolean {
    const shown = tls.context.shown;
    let isAnswered = tls.question?.isNew === true && !this.chooseProtocol(tls);
    this.own.forProtocol = tls.context.shown === shown ? null : tls.context.shown;
    if (!isAnswered) {
      const handler = tls.serverName === "" ? null : (this.handlers?.on(On.ServerName) ?? null);
      const owner = this.listener === null || this.more.twin !== null ? this.data : this.listener?.data;
      this.owesName = true;
      const result = handler?.call(owner, owner, tls.serverName, this, 3, thrown => (thrown == null || thrown === true ? false : thrown));
      isAnswered = result !== true && this.owesName;
      if (isAnswered) this.owesName = false;
      isAnswered &&= this.identifyAs(tls, result);
    }
    return isAnswered;
  }

  resumeWith(context: JS, hasFailed: boolean): void {
    const tls = this.tls;
    if (tls === null || !this.owesName) return;
    this.owesName = false;
    if (this.socket?.sentEnd === true) return this.interrupted(this.socket);
    if (this.identifyAs(tls, hasFailed ? false : context instanceof SecureContext ? context : null)) this.socket?.proceed();
    this.more.stream?.goOn();
  }

  setKeyCert(other: JS): void {
    const context = this.more.context;
    if (this.socket === null || !this.isSecure) return;
    if (!(other instanceof SecureContext)) throw newError("setKeyCert requires a SecureContext");
    if (!this.isTlsServer) context?.switchTo(other.made, true);
    else if (context?.useKeyOf(other.made) === false) throw newError("SetKeyCert");
    else if (this.tls !== null) this.tls!.chosen = null;
  }

  setVerifyMode(requests: JS, rejects: JS): void {
    if (this.socket === null || !this.isSecure) return;
    if (typeof requests !== "boolean" || typeof rejects !== "boolean") throw newError("Expected requestCert and rejectUnauthorized arguments to be boolean");
    this.change(({ options }) => {
      options.requestCert = requests;
      options.rejectUnauthorized = rejects;
    });
    this.more.context?.verify(requests && this.isTlsServer, rejects);
  }

  /** Before the handshake */
  change(how: (security: Security) => void): void {
    const security = this.more.security?.copy();
    if (security === undefined) return;
    how(security);
    this.secureWith(security);
  }

  protected pauseOnce(): void {
    if (this.pausesOnConnect) this.pause();
    this.pausesOnConnect = false;
  }

  protected shookHands(isDone: boolean, trouble: Trouble | null, wrongName: Trouble | null): void {
    const handlers = this.handlers;
    if (handlers === null) return;
    const isFirst = !this.hasShakenHands;
    const options = this.more.context?.options;
    const rejects = options?.rejectUnauthorized === true && (!this.isTlsServer || options.requestCert);
    const checksItself = !this.defersName && !this.isTlsServer;
    const isTurnedAway = rejects && (trouble !== null || wrongName !== null || (!isDone && checksItself));
    this.hasShakenHands = true;
    this.own.trouble = trouble ?? wrongName;
    this.isAuthorized = isDone && this.more.trouble === null;
    this.isRejected = isTurnedAway || !isDone;
    const twin = this.more.twin;
    if (!this.isRejected) this.pauseOnce();
    else if (twin !== null) twin.isRejected = true;
    if (!isFirst && !isDone) {
      this.tell(On.Error, trouble?.toError(), undefined, 2);
    } else if (handlers.on(On.Handshake) !== null) {
      this.tell(On.Handshake, isDone && wrongName === null, this.more.trouble?.toError() ?? null, 3);
    } else if (isFirst) {
      this.tell(On.Open, undefined, undefined, 1);
      if (this.listener === null && !this.isHeldByServer) handlers.forget(On.Open);
    }
    checkpoint();
    if (isTurnedAway && this.socket?.isClosed === false) this.closeAndLetGo(Closing.Curtly);
  }

  protected judge(tls: Tls, isDone: boolean): void {
    const trouble = isDone ? Trouble.withPeerOf(tls) : Trouble.of(tls);
    if (this.defersName || this.isTlsServer) return this.shookHands(isDone, trouble, null);
    if (trouble?.code === WRONG_NAME) return this.shookHands(isDone, null, trouble);
    this.shookHands(isDone, trouble, isDone && !isRightPeer(tls) && tls.peerCertificates.length > 0 ? Trouble.called(WRONG_NAME, tls) : null);
  }

  secured(tls: Tls): void {
    if (!this.hasShakenHands) this.judge(tls, tls.wasOpen);
  }

  renegotiated(tls: Tls): void {
    if (tls.state !== TlsState.Failed) this.judge(tls, true);
  }

  broken(tls: Tls): void {
    if (!tls.saidGoodbye || tls.error?.code !== "ERR_SSL_NO_RENEGOTIATION") this.judge(tls, false);
  }

  /** It ends before the handshake does. Without a socket there is nothing to be said about it. */
  interrupted(socket: Socket | null): void {
    if (this.more.context === null || this.hasShakenHands || !this.isOpen || socket?.isAsking === true) return;
    const tls = socket?.tls ?? null, hasLeft = socket !== null && (!socket.sentEnd || socket.refusal !== 0);
    this.shookHands(false, hasLeft ? Trouble.ofLeaving() : tls !== null && tls.peerCertificates.length > 0 ? Trouble.withPeerOf(tls) : null, null);
  }

  get authorizationError(): JS {
    const tls = this.socket?.tls;
    return (tls != null && !this.hasShakenHands ? Trouble.withPeerOf(tls) : this.more.trouble)?.toError() ?? null;
  }

  peerCertificate(isBrief: JS): JS {
    const tls = this.tls;
    if (!this.isSecure || this.socket === null) return null;
    if (isBrief !== undefined && typeof isBrief !== "boolean") throw newError("Expected abbreviated to be a boolean");
    if (tls === null) return undefined;
    if (tls.peerCertificates.length === 0) return undefined;
    const all = tls.peerCertificates.slice().map<JS>(der => newNodeBuffer(der.slice()));
    if (isBrief !== false) return certificates.call("legacyOf", all[0]);
    const trusted = tls.context.judge.trusted();
    const named = E.newNative("", 1, (self, args) => E.arrayOf(trusted.named(copyOf(bytesOf(args.at(0), "name"))).map<JS>(c => newNodeBuffer(c.der.slice()))));
    return certificates.call("chainOf", E.arrayOf(all), named);
  }

  /** What came before it broke is good. */
  protected get hadSession(): boolean {
    return this.more.above !== null || this.more.trouble?.isProtocolError === true;
  }
}
