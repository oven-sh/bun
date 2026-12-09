"use dough";
"use on demand";
import { atom, latin1 } from "dough";
import { Tls } from "../../../bun/crypto/tls.ts";
import { NodeHead, Says } from "../../../bun/http/node-head.ts";
import { NodeApp, NodeConnection, Pause } from "../../../bun/http/node-server.ts";
import { Method, METHODS } from "../../../bun/http/request-head.ts";
import { asciiLength } from "../../../bun/simd/utf8.ts";
import { loop, post, soon, Task } from "../../../bun/net/poller.ts";
import { Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { afterJobs, checkpoint, drain, drainNow, enter, leave, verdict } from "../loop.ts";
import { expose } from "../system.ts";
import { textOf } from "./blob.ts";
import { defineNodeResponse, Is, NodeResponse, report } from "./node-response.ts";
import { secure, ServerObject } from "./serve.ts";
import { Handler, newNodeBuffer, quietly, refuse, systemError, withBytes } from "./shared.ts";
import { Given, Handlers } from "./socket-handlers.ts";
import { SocketObject } from "./sockets.ts";
import { protocolsIn, Security, switchByName } from "./tls-options.ts";
import { eachGlobal, former } from "../renewal.ts";

const METHOD_NAMES = METHODS.map(name => atom(name));
const UPGRADES = Says.Upgrade | Says.ConnectionUpgrade;
let socketShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(socketShape, (socketShape = it)), () => E.NO_SHAPE);

class Thrown extends Loose {
  constructor(readonly value: JS) {
    super(E.NO_SHAPE);
  }
}

class Awaited extends E.Reaction {
  constructor(private readonly response: NodeResponse) {
    super();
  }

  settled(value: JS, rejected: boolean): void {
    "use no throw if short";
    this.response.concluded(rejected);
    if (rejected) E.host.report(value);
  }
}

class Flush extends Task {
  isDue = false;

  constructor(private readonly link: Link) {
    super();
  }

  run(): void {
    this.isDue = false;
    if (!this.link.isGone) this.link.flushBetween();
  }
}

class Closed extends Task {
  /** To the next turn, which a program that has failed may not have */
  private wasPutOff = false;

  constructor(private readonly to: NodeSocket) {
    super();
  }

  run(): void {
    if (!verdict.hasFailed || this.wasPutOff) return this.to.tellClosed();
    this.wasPutOff = true;
    soon(this);
  }
}

function targetIn(bytes: Uint8Array): string {
  return asciiLength(bytes) === bytes.length ? latin1(bytes) : E.attempt<string>(() => textOf(bytes), () => "");
}

export class Link extends NodeConnection {
  readonly owner: NodeSocket = new NodeSocket(this);
  private reader: NodeResponse | null = null;
  private readonly later: Flush = new Flush(this);

  constructor(
    readonly site: NodeSite,
    socket: Socket,
  ) {
    super(site, socket);
  }

  setReader(response: NodeResponse): void {
    this.reader = response;
    this.wantsBody = true;
  }

  forgetReader(response: NodeResponse): void {
    if (this.reader !== response) return;
    this.reader = null;
    this.wantsBody = false;
  }

  flushSoon(): void {
    if (this.later.isDue) return;
    this.later.isDue = true;
    afterJobs(this.later);
  }

  secured(tls: Tls): void {
    const { requestCert, rejectUnauthorized } = tls.context.options;
    const isTurnedAway = requestCert && rejectUnauthorized && (!tls.wasOpen || !tls.authorized);
    if (!isTurnedAway) this.established();
    this.owner.handle?.secured(tls);
    if (isTurnedAway && !this.isGone) this.socket.close();
  }

  asked(tls: Tls): boolean {
    const handle = this.owner.handle;
    if (handle !== null) return handle.asked(tls);
    if (!switchByName(tls, this.owner.named)) this.socket.close();
    return true;
  }

  renegotiated(tls: Tls): void {
    this.owner.handle?.renegotiated(tls);
  }

  broken(tls: Tls): void {
    this.owner.handle?.broken(tls);
  }

  noted(tls: Tls): void {
    this.owner.handle?.noted(tls);
  }

  refused(): void {
    this.drained();
  }

  ended(): void {
    if (this.socket.tls?.wasOpen !== false) return super.ended();
    this.owner.handle?.interrupted(this.socket);
    this.socket.closeRudely();
  }

  closed(error: int): void {
    if (error === 0) this.owner.handle?.interrupted(this.socket);
    super.closed(error);
  }

  private follow(response: NodeResponse, result: JS): boolean {
    if (result instanceof JSPromise && result.state === E.State.Pending) drain();
    const isRejected = result instanceof JSPromise && result.state === E.State.Rejected;
    if (result instanceof Thrown || isRejected || result instanceof E.ErrorObject) {
      if (result instanceof JSPromise) result.handled = true;
      E.endFlight();
      E.host.report(result instanceof Thrown || result instanceof JSPromise ? result.value : result);
      response.breakOff();
      return false;
    }
    if (!(result instanceof JSPromise) || result.state !== E.State.Pending || (response.is & (Is.Complete | Is.Closed)) !== 0)
      return false;
    quietly(() => result.react(new Awaited(response)));
    return true;
  }

  protected gotRequest(head: NodeHead, bytes: Uint8Array, after: Uint8Array, isQueued: boolean): void {
    const { owner, site } = this;
    const hasBody = head.method !== Method.Connect && (head.contentLength > 0 || head.isEncoded);
    const response = new NodeResponse(
      this,
      bytes.length - head.fieldsStart > 2 ? bytes.slice(head.fieldsStart) : null,
      hasBody,
      !isQueued,
      site.server,
    );
    const target = targetIn(bytes.subarray(head.methodEnd + 1, head.targetEnd));
    const early =
      after.length > 0 && (head.method === Method.Connect || (!hasBody && (head.says & UPGRADES) === UPGRADES))
        ? newNodeBuffer(after.slice())
        : undefined;
    site.server.pending++;
    if (isQueued) owner.queued.push(response);
    else owner.setCurrent(response);
    const values: JS[] = [
      target,
      METHOD_NAMES[head.method],
      head.says,
      response,
      hasBody,
      owner,
      false,
      owner.duplex ?? undefined,
      head.isAncient,
      early,
      isQueued,
    ];
    const before = E.asyncContext.current;
    if (loop.owners === null) E.asyncContext.current = site.server.config.contextOfNodeRequest;
    enter();
    const result = E.attempt<JS>(
      () => E.callWith(site.server.config.onNodeRequest, undefined, values),
      thrown => new Thrown(thrown),
    );
    leave();
    E.asyncContext.current = before;
    response.is &= ~Is.InListener;
    response.dispatched(this.follow(response, result));
    checkpoint();
  }

  protected gotBody(bytes: Uint8Array, isLast: boolean): void {
    const reader = this.reader;
    if (isLast) this.reader = null;
    reader?.received(bytes, isLast);
  }

  protected gotTrailers(section: Uint8Array): void {
    if (this.reader !== null) this.reader.trailers = section.slice();
  }

  protected gotRaw(bytes: Uint8Array): void {
    this.owner.handle?.received(bytes);
  }

  protected gotUnheard(): void {
    const duplex = this.owner.duplex;
    if (duplex === null) return;
    enter();
    E.attempt<JS>(() => E.call0(duplex.getProp("_unrefTimer"), duplex), report);
    leave();
    checkpoint();
  }

  protected gotEnd(): boolean {
    const handle = this.owner.handle;
    handle?.ended();
    return handle !== null;
  }

  protected gotBodyBeforeUpgrade(head: Uint8Array): void {
    this.owner.leaveAfterBody(head);
  }

  protected gotError(bad: int, bytes: Uint8Array): void {
    this.site.onError?.call(undefined, this.owner, bad, newNodeBuffer(bytes.slice()), 3, report);
    checkpoint();
    this.owner.detachIfDue();
  }

  protected hasParsed(): void {
    this.owner.detachIfDue();
    this.owner.current?.parsed();
  }

  protected gotRoom(): void {
    this.owner.current?.drained();
  }

  protected gotRoomForRaw(): void {
    this.owner.handle?.drained();
  }

  protected isOver(error: int, peerEnded: boolean): void {
    this.owner.closed(error, peerEnded);
  }
}

export class NodeSocket extends Loose {
  onClose: Handler | null = null;
  duplex: JSObject | null = null;
  /** What `duplex` has below it */
  handle: SocketObject | null = null;
  current: NodeResponse | null = null;
  readonly queued: NodeResponse[] = [];
  hasEnded = false;
  peerEnded = false;
  error: int = 0;
  private detachesAfterRead = false;

  /** Null once it is closed, or has left */
  constructor(public link: Link | null) {
    super(socketShape);
  }

  setCurrent(response: NodeResponse): void {
    const before = this.current;
    if (before !== null && before !== response) {
      before.loseConnection();
      this.handle?.countWritten(before.written);
    }
    this.current = response;
  }

  startQueued(response: NodeResponse): boolean {
    const link = this.link;
    if (link === null || this.queued.at(0) !== response) return false;
    this.setCurrent(response);
    this.queued.shift();
    link.startQueued();
    return true;
  }

  private updateParked(): void {
    const link = this.link;
    if (link === null) return;
    if (link.backlog > 0) link.park(false);
    this.current?.updateParked();
  }

  // ── what the handle asks for ──

  get named(): Security[] {
    return this.link?.site.server.config.security.filter(each => each.serverName !== "") ?? [];
  }

  get bytesRead(): number {
    return this.link?.bytesRead ?? 0;
  }

  get unsent(): int {
    return this.link?.backlog ?? 0;
  }

  write(bytes: Uint8Array): int {
    if (!this.hasEnded) this.link?.writeRaw(bytes);
    this.updateParked();
    return bytes.length;
  }

  shutDown(): void {
    if (this.link === null || this.hasEnded) return;
    this.hasEnded = true;
    this.detachIfDue();
    this.link?.end();
  }

  closeForHandle(resets: boolean): void {
    if (resets) this.link?.socket.reset();
    else this.link?.closeAfterEnd();
  }

  stopReading(yes: boolean): void {
    if (yes) this.link?.pauseReads(Pause.Socket);
    else this.link?.resumeReads(Pause.Socket);
    this.updateParked();
  }

  // ── when it is not HTTP any more ──

  leaveAfterRequest(): void {
    const link = this.link;
    if (link === null) return;
    link.readsRaw = false;
    link.leavesAfterBody = true;
  }

  detachIfDue(): void {
    if (this.detachesAfterRead) this.link?.detachParser(false);
  }

  detachAfterRead(): void {
    if (!this.hasEnded && this.link?.tellWhenParsed() === true) this.detachesAfterRead = true;
    else this.link?.detachParser(false);
  }

  leave(isRestTaken: boolean): boolean {
    const { link, handle } = this;
    if (link === null || handle === null) return false;
    link.flush();
    if (this.hasEnded || !link.socket.canSend) return false;
    this.current?.loseConnection();
    for (const response of this.queued) response.loseConnection();
    handle.forgetConnection();
    this.link = this.handle = null;
    link.giveUp(isRestTaken);
    handle.leaveHttp(link.socket);
    this.detach();
    return true;
  }

  leaveAfterBody(head: Uint8Array): void {
    const { onClose, duplex } = this;
    if (this.handle === null) return;
    if (!this.leave(false)) {
      if (this.link === null || this.link.socket.isClosed) return;
      this.link.detachParser(true);
    }
    if (duplex !== null) onClose?.call(this, duplex, newNodeBuffer(head.slice()), undefined, 2, report);
    checkpoint();
  }

  // ── the end ──

  private detach(): void {
    this.duplex = this.current = null;
    this.queued.length = 0;
  }

  closed(error: int, peerEnded: boolean): void {
    this.handle?.forgetConnection();
    this.link = null;
    this.error = error;
    this.peerEnded = peerEnded;
    this.current?.markClosed();
    for (const response of this.queued) response.markClosed();
    post(new Closed(this));
  }

  tellClosed(): void {
    const { onClose, handle } = this;
    this.current?.aborted();
    for (let response = this.queued.shift(); response !== undefined; response = this.queued.shift()) response.aborted();
    onClose?.callWith(this, [], report);
    this.handle = null;
    handle?.closedWithServer(this.error, onClose === null);
    this.detach();
  }
}

export class NodeSite extends NodeApp {
  onError: Handler | null = null;
  /** For the handles */
  handlers: Handlers | null = null;
  data: JS = undefined;
  protocols: string[] = [];

  constructor(readonly server: ServerObject) {
    super();
  }

  accepted(socket: Socket): void {
    const link = new Link(this, socket);
    const handlers = this.handlers;
    const security = this.server.config.security.at(0)?.copy() ?? null;
    this.add(link);
    if (security === null) link.established();
    if (handlers === null) return void secure(socket, this.server.config);
    if (security !== null) [security.options.alpn, security.options.needsProtocol] = [this.protocols.slice(), true];
    const handle = (link.owner.handle = new SocketObject(security !== null));
    handle.acceptFor(link.owner, socket, handlers, this.data, security);
    checkpoint();
  }

  left(): void {
    this.server.checkIfClosed();
  }

  unparked(): void {
    this.server.holdIfStopping();
  }
}

function handlerFor(f: JS, before: Handler | null): Handler | null {
  return f == null ? null : E.isCallable(f) ? new Handler(f) : before;
}

function milliseconds(v: JS): number {
  const n = E.toNumber(v);
  return Number.isFinite(n) ? n : 0;
}

function objectOrNull(v: JS): JSObject | null {
  return v instanceof JSObject ? v : null;
}

function copyAccessors(to: JS, from: JS): void {
  if (!(to instanceof JSObject) || !(from instanceof JSObject)) return;
  let count = 0;
  for (const key of from.ownKeys()) {
    const { value, flags } = from.getOwn(key);
    if (!(value instanceof E.Accessor) || value instanceof E.Deferred) continue;
    const isNew = to instanceof E.PlainObject && to.isExtensible() && !to.hasOwn(key);
    if (isNew) to.append(key, value, flags & (E.P.All | E.P.Accessor));
    else to.defineOrThrow(key, new E.Desc(E.Has.Get | E.Has.Set | E.Has.Enumerable | E.Has.Configurable, flags, undefined, value.getter, value.setter));
    if (++count === 3) return;
  }
}

function defineNodeSocket(): void {
  const proto = E.newProto(realm.objectProto);
  E.accessor(
    proto,
    "onclose",
    s => (s instanceof NodeSocket ? s.onClose?.f : undefined),
    (s, args) => void (s instanceof NodeSocket && (s.onClose = handlerFor(args.at(0), s.onClose))),
  );
  E.accessor(
    proto,
    "duplex",
    s => (s instanceof NodeSocket ? s.duplex : undefined),
    (s, args) => void (s instanceof NodeSocket && (s.duplex = objectOrNull(args.at(0)))),
  );
  const getter = (name: Atom, get: Own<(s: NodeSocket) => JS>): void =>
    E.accessor(proto, name, s => (s instanceof NodeSocket ? get(s) : undefined), null);
  const method = (name: Atom, arity: u8, otherwise: JS, body: Own<(s: NodeSocket, args: Args) => JS>): void =>
    void E.method(proto, name, arity, (s, args) => (s instanceof NodeSocket ? body(s, args) : otherwise));
  getter("closed", s => s.link === null);
  getter("response", s => s.current);
  getter("closeError", s => (s.error === 0 ? undefined : systemError(s.error, "read", "")));
  getter("peerEnded", s => s.peerEnded);
  getter("finSent", s => s.hasEnded && s.link?.socket.saidAll === true);
  getter("mayCloseLate", s => s.link?.socket.tls != null && !(s.link?.socket.sentEnd === true && s.unsent === 0));
  method("close", 0, undefined, s => void s.link?.close());
  method("leaveHttp", 1, false, (s, args) => s.leave(args.at(0) === true));
  method("leaveHttpAfterBody", 0, undefined, s => void s.leaveAfterRequest());
  method("setRawReads", 1, undefined, (s, args) => {
    const link = s.link;
    if (link !== null) link.readsRaw = args.at(0) === true;
    return undefined;
  });
  method("isRequestTimedOut", 2, false, (s, args) => {
    const forHead = milliseconds(args.at(0));
    const forRequest = milliseconds(args.at(1));
    return s.link?.isOverdue(forHead, forRequest) === true;
  });
  method("stopParsing", 0, undefined, s => void s.link?.stopParsing());
  method("detachParser", 1, undefined, (s, args) => void s.link?.detachParser(args.at(0) === true));
  method("detachParserAfterRead", 0, undefined, s => void s.detachAfterRead());
  method("finishParsing", 0, false, s => s.link?.finishParsing() === true);
  method("closeIfIdle", 0, false, s => s.link?.closeIfIdle() === true);
  E.method(proto, "copyAccessors", 2, (s, args) => void copyAccessors(args.at(0), args.at(1)));
  E.tag(proto, "NodeHTTPServerSocket");
  socketShape = E.rootShape(proto);
}

/** What `--hot` has kept of `Bun.serve()` goes on as it was, and the settings come to nothing. */
export function siteOf(server: JS): NodeSite {
  if (!(server instanceof ServerObject)) refuse("Expected a server of node:http");
  return server.site instanceof NodeSite ? server.site : new NodeSite(server);
}

function setFlags(site: NodeSite, lenient: JS, allowsHalfOpen: JS): undefined {
  const bits = E.toInt32(lenient);
  site.rules.hasLenientValues = (bits & 1) !== 0;
  site.rules.hasLenientEncoding = (bits & 2) !== 0;
  site.allowsHalfOpen = E.toBoolean(allowsHalfOpen);
}

export function defineNodeServer(into: JSObject): void {
  defineNodeResponse();
  defineNodeSocket();
  expose(into, "setServerCustomOptions", 5, (self, args) => {
    const site = siteOf(args.at(0));
    const most = E.toNumber(args.at(3));
    site.rules.mostBytes = most >= 1 ? Math.min(most, 4294967295) >>> 0 : 0;
    site.onError = handlerFor(args.at(4), null);
    return setFlags(site, args.at(1), args.at(2));
  });
  expose(into, "setServerAppFlags", 3, (self, args) => setFlags(siteOf(args.at(0)), args.at(1), args.at(2)));
  expose(into, "setServerMaxHeadersCount", 2, (self, args) => void (siteOf(args.at(0)).rules.mostFields = E.toInt32(args.at(1)) >>> 0));
  expose(into, "setBunServerSocketHandlers", 4, (self, args) => {
    const site = siteOf(args.at(0));
    site.handlers = new Handlers(new Given(args.at(1)));
    site.protocols = protocolsIn(withBytes(args.at(2), latin1));
    return void (site.data = args.at(3));
  });
  expose(into, "drainMicrotasks", 0, () => void drainNow());
}
