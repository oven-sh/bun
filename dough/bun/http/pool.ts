"use dough";
import type { Errno } from "dough";
import { Tls, TlsContext, TlsState } from "../crypto/tls.ts";
import { dial } from "../dns/dial.ts";
import type { Session } from "../http2/asking.ts";
import type { Trip } from "../http3/asking.ts";
import { currentOwner, now, Ready } from "../net/poller.ts";
import type { Owner } from "../net/poller.ts";
import { Bytes } from "../net/queue.ts";
import { Peer, Socket } from "../net/socket.ts";
import { startsWith } from "./bytes.ts";
import { LAST_CHUNK } from "./chunks.ts";
import type { Call } from "./client.ts";

const NOTHING = new Uint8Array(0);

/** Which versions of HTTP will do */
export const enum Offer {
  One,
  Either,
  Two,
  Three,
}

/** Where a connection leads */
export class Place {
  tls: TlsContext | null = null;
  /** For what comes before the tunnel */
  tlsOfProxy: TlsContext | null = null;
  /** Why they cannot be made, if that is so */
  unusable = "";
  /** If it is not the host */
  nameOfProxy = "";
  /** What makes a proxy open a tunnel */
  tunnel: Bytes | null = null;
  /** `tls` says the same. */
  offer: Offer = Offer.One;
  /** There is another way to the same server. */
  isAlternative = false;
  /** But not through a tunnel */
  resumes = false;
  /** Of its settings for TLS, unless they are the usual ones */
  family = "";

  constructor(
    readonly host: string,
    readonly port: u16,
    /** Of a Unix socket, or empty */
    readonly path: string,
    readonly serverName: string,
    /** The same for connections that can stand in for each other */
    readonly key: string,
  ) {}

  /** Begins what leads to a tunnel, or goes on with it. */
  dig(socket: Socket, tunnel: Bytes): void {
    const context = this.tlsOfProxy;
    const name = this.nameOfProxy || (this.host.startsWith("[") ? this.host.slice(1, -1) : this.host);
    if (context !== null && socket.tls === null) return socket.secure(this.resumes ? Tls.returning(context, name, "proxy " + this.key) : Tls.client(context, name), NOTHING);
    using cork = socket.cork();
    cork.add(tunnel.bytes);
  }

  /** The kernel finds out if the other side is gone. */
  watch(socket: Socket): void {
    if (this.path !== "" || socket.setOption(1, 9, 1) !== 0) return;
    socket.setOption(6, 4, 60);
    socket.setOption(6, 5, 1);
    socket.setOption(6, 6, 10);
  }

  greet(context: TlsContext): Tls {
    return this.resumes && this.tunnel === null ? Tls.returning(context, this.serverName, this.key) : Tls.client(context, this.serverName);
  }

  connect(): Socket | Errno {
    if (this.path !== "") return Socket.connectTo(this.path);
    return dial(this.host, this.port, null);
  }
}

const MOST_FAMILIES = 60;

/** The connections that have the same settings. If there are too many, the one that has not been asked for longest goes when nobody uses it. */
export class Family {
  users = 0;
  isDropped = false;
}

class Idle extends Peer {
  constructor(
    readonly socket: Socket,
    readonly key: string,
    readonly family: Family | null,
    private readonly pool: Pool,
    readonly isLocal: boolean,
    readonly until: number,
  ) {
    super();
  }

  received(bytes: Uint8Array): void {
    if (bytes.length !== LAST_CHUNK.length || !startsWith(bytes, 0, LAST_CHUNK)) this.socket.reset();
  }

  timedOut(): void {
    this.pool.forget(this);
    this.socket.closeAfterSending();
  }

  closed(error: int): void {
    this.pool.forget(this);
  }
}

export class Pool {
  /** The oldest first */
  private readonly idle: Idle[] = [];
  readonly sessions: Session[] = [];
  readonly trips: Trip[] = [];
  /** By key: who is finding out what the server speaks */
  readonly leaders = new Map<string, Call>();
  private readonly families = new Map<string, Family>();

  constructor(
    private readonly most: int,
    readonly timeout: u32,
    readonly owner: Owner | null = currentOwner(),
  ) {}

  join(name: string): Family {
    const family = this.families.get(name) ?? new Family();
    this.families.delete(name);
    this.families.set(name, family);
    family.users++;
    for (const [oldest, it] of this.families.size > MOST_FAMILIES ? [...this.families].slice(0, 1) : []) {
      this.families.delete(oldest);
      it.isDropped = true;
      this.closeIfUnused(it);
    }
    return family;
  }

  part(family: Family): void {
    family.users--;
    this.closeIfUnused(family);
  }

  private closeIfUnused(family: Family): void {
    if (!family.isDropped || family.users > 0) return;
    for (const idle of this.idle.filter(each => each.family === family)) idle.socket.reset();
    for (const session of this.sessions.filter(each => each.family === family)) session.retire();
  }

  forgetSession(session: Session): void {
    const i = this.sessions.indexOf(session);
    if (i >= 0) this.sessions.splice(i, 1);
  }

  sessionFor(key: string, mayBeIdle: boolean): Session | null {
    for (const session of this.sessions.filter(each => each.key === key && (mayBeIdle || !each.isIdle))) {
      if (session.isIdle && session.socket.hasPendingRead()) session.socket.ready(Ready.ToRead);
      if (session.hasHeadroom) return session;
    }
    return null;
  }

  forget(idle: Idle): void {
    const i = this.idle.indexOf(idle);
    if (i >= 0) this.idle.splice(i, 1);
  }

  /** `ms`: for how long the server is going to keep it. Unix sockets are counted apart. */
  put(socket: Socket, place: Place, family: Family | null, ms: number = Infinity): void {
    const isLocal = place.path !== "", good = Math.min(ms, this.timeout * 1000);
    if (this.idle.length >= this.most) this.makeRoom(isLocal);
    const idle = new Idle(socket, place.key, family, this, isLocal, now() + good);
    socket.peer = idle;
    socket.giveTo(this.owner);
    socket.resume();
    socket.setTimeout(Math.ceil(good / 1000) >>> 0);
    this.idle.push(idle);
  }

  private makeRoom(isLocal: boolean): void {
    const alike = this.idle.filter(each => each.isLocal === isLocal);
    if (alike.length >= this.most) alike[0].socket.close();
  }

  drop(socket: Socket | null): void {
    this.idle.find(each => each.socket === socket)?.socket.reset();
  }

  has(key: string): boolean {
    return this.idle.some(each => each.key === key);
  }

  take(key: string): Socket | null {
    for (const idle of this.idle.filter(each => each.key === key).reverse()) {
      if (now() >= idle.until) idle.socket.close();
      else if (idle.socket.hasPendingRead()) idle.socket.ready(Ready.ToRead);
      this.forget(idle);
      if (!idle.socket.isClosed) return idle.socket;
    }
    return null;
  }

  closeAll(): void {
    for (const idle of this.idle.slice()) idle.socket.close();
    for (const session of this.sessions.slice()) if (session.isIdle) session.retire();
    for (const trip of this.trips.slice()) trip.endIfIdle();
  }
}

/** A connection that is made before there is anything to ask */
export class Warming extends Peer implements Alone {
  private constructor(
    private readonly socket: Socket,
    private readonly place: Place,
    private readonly pool: Pool,
  ) {
    super();
  }

  static start(place: Place, pool: Pool): void {
    if (place.unusable !== "" || pool.has(place.key)) return;
    const socket = place.connect();
    if (typeof socket === "number") return;
    socket.peer = new Warming(socket, place, pool);
    socket.setTimeout(300);
  }

  opened(): void {
    const context = this.place.tls;
    this.place.watch(this.socket);
    if (context === null) this.pool.put(this.socket, this.place, null);
    else this.socket.secure(this.place.greet(context), NOTHING);
  }

  secured(tls: Tls): void {
    if (tls.state === TlsState.Open) this.pool.put(this.socket, this.place, null);
  }

  received(bytes: Uint8Array): void {}

  timedOut(): void {
    this.socket.close();
  }

  closed(error: int): void {}
}
