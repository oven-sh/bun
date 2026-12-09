"use dough";
// RFC 9000, sections 5.2, 6 and 10.3: which connection a datagram is for
import { declassify, latin1, load64 } from "dough";
import { big32 } from "../crypto/bytes.ts";
import { Digest, Hmac } from "../crypto/hash.ts";
import { randomSecret } from "../crypto/random.ts";
import { NOTHING } from "../crypto/reader.ts";
import type { Bytes } from "../crypto/reader.ts";
import { Address } from "../net/address.ts";
import { Connection } from "./connection.ts";
import { VERSIONS } from "./keys.ts";
import type { Version } from "./keys.ts";
import { End, Id, Path, randomBytes, Registry } from "./link.ts";
import type { Link, Outlet } from "./link.ts";
import { ID_SIZE, Out } from "./wire.ts";

/** Of all engines, as a server may send its clients to another one */
const byId = new Map<string, Link>();
const byToken = new Map<string, Link>();
/** Who has had a connection that has said goodbye. What still comes for it is ignored. */
const haunted = new Map<string, Registry>();
let latest: Link | undefined = undefined;
let idOfLatest: u64 = 0n;

function forget(id: string): void {
  byId.delete(id);
  latest = undefined;
}

function linkForShort(datagram: Bytes): Link | undefined {
  const id = load64(datagram, 1);
  if (latest === undefined || id !== idOfLatest) latest = byId.get(latin1(datagram.subarray(1, 1 + ID_SIZE)));
  idOfLatest = id;
  return latest;
}

class Ghost {
  constructor(
    readonly id: string,
    readonly until: number,
  ) {}
}

export abstract class Engine extends Registry {
  connections: Connection[] = [];
  sendsResets = true;
  resetsAtOnce: number = 100;
  resetsPerSecond: number = 100;
  resetsSent: int = 0;
  resetsHeldBack: int = 0;
  private resetsSpent: number = 0;
  private resetAt: number = 0;
  private readonly secret = new Hmac(Digest.Sha256, randomSecret(32));
  private readonly ghosts: Ghost[] = [];

  isProcessing = false;

  protected abstract accept(version: Version, path: Path, first: Bytes): Connection;
  abstract get isServer(): boolean;

  add(id: Uint8Array, link: Link): void {
    latest = undefined;
    byId.set(latin1(id), link);
  }

  remove(id: Uint8Array): void {
    forget(latin1(id));
  }

  expectReset(token: Uint8Array, link: Link | null): void {
    if (link === null) byToken.delete(latin1(token));
    else byToken.set(latin1(token), link);
  }

  tokenFor(id: Uint8Array): Bytes {
    const mac = this.secret.copy();
    mac.update(id);
    return declassify(mac.finish()).slice(0, 16);
  }

  private mayReset(): boolean {
    const now = performance.now();
    this.resetsSpent = Math.max(this.resetsSpent - ((now - this.resetAt) * this.resetsPerSecond) / 1000, 0);
    this.resetAt = now;
    if (this.resetsSpent + 1 > this.resetsAtOnce) return this.resetsHeldBack++, false;
    this.resetsSpent++;
    this.resetsSent++;
    return true;
  }

  /** It is shorter than what it answers, so that two cannot go on for ever. */
  private reset(datagram: Bytes, via: Outlet, sender: Uint8Array): void {
    if (!this.sendsResets || datagram.length <= 21 || !this.mayReset()) return;
    const bytes = randomBytes(Math.min(datagram.length - 1, 43));
    bytes[0] = 0x40 | (bytes[0] & 63);
    bytes.set(this.tokenFor(datagram.subarray(1, 1 + ID_SIZE)), bytes.length - 16);
    via.post(bytes, new Address(sender.slice()));
  }

  private offerVersions(to: Bytes, from: Bytes, via: Outlet, sender: Uint8Array): void {
    const out = new Out(randomBytes(600));
    out.u8(0xc0 | out.bytes[0]);
    out.number(4, 0);
    out.id(from);
    out.id(to);
    for (const version of VERSIONS) out.number(4, version.number);
    via.post(out.written(), new Address(sender.slice()));
  }

  private stranger(datagram: Bytes, via: Outlet, sender: Uint8Array): Link | null {
    if (datagram.length < 1200 || !this.isServer) return null;
    const number = big32(datagram, 1), version = VERSIONS.find(v => v.number === number), middle = 6 + datagram[5];
    const to = datagram.subarray(6, middle), from = datagram.subarray(middle + 1, middle + 1 + datagram[middle]);
    if (version === undefined) return number === 0 ? null : (this.offerVersions(to, from, via, sender), null);
    if ((((datagram[0] >> 4) - version.shift) & 3) !== 0 || to.length < ID_SIZE || to.length > 20 || from.length > 20) return null;
    const made = this.accept(version, new Path(via, new Address(sender.slice()), new Id(0, from.slice(), NOTHING)), to.slice());
    this.connections.push(made);
    return made;
  }

  /** It might have been a reset for another engine. */
  protected showAround(sender: Uint8Array): void {}

  /** The engine that it is for. If that is another one, it is asked with `admits`. */
  receive(datagram: Bytes, via: Outlet, sender: Uint8Array, admits: (other: Registry) => boolean): Registry | null {
    const isShort = datagram[0] < 128;
    if (datagram.length < (isShort ? 21 : 7)) return null;
    const known = isShort ? linkForShort(datagram) : byId.get(latin1(datagram.subarray(6, 6 + datagram[5])));
    const had = known === undefined ? haunted.get(latin1(isShort ? datagram.subarray(1, 1 + ID_SIZE) : datagram.subarray(6, 6 + datagram[5]))) : undefined;
    if (had !== undefined) return had === this || (isShort && admits(had)) ? had : null;
    const isReset = isShort && known === undefined && byToken.size > 0 ? byToken.get(latin1(datagram.subarray(datagram.length - 16))) : undefined;
    if (isReset !== undefined && (isReset.registry === this || admits(isReset.registry))) {
      return isReset.finish(End.Reset, 0n, "received stateless reset", false, false), isReset.registry;
    }
    if (known === undefined && isShort) return isReset === undefined && this.showAround(sender), this.reset(datagram, via, sender), null;
    const link = known ?? this.stranger(datagram, via, sender);
    if (link === null || (link.registry !== this && !(isShort && admits(link.registry)))) return null;
    link.receive(datagram, via, sender);
    return link.registry;
  }

  private bury(c: Connection): void {
    const haunts = c.tellsOfEnd || c.end === End.ByPeer;
    for (const id of c.ownIds.map(each => each.bytes).concat(c.isServer ? [c.originalId] : [])) {
      this.remove(id);
      if (!haunts) continue;
      haunted.set(latin1(id), this);
      this.ghosts.push(new Ghost(latin1(id), performance.now() + 3 * c.longPatience));
    }
  }

  process(): void {
    const now = performance.now();
    this.isProcessing = true;
    while (this.ghosts.length > 0 && this.ghosts[0].until < now) haunted.delete(this.ghosts.shift()!.id);
    for (const c of this.connections.slice()) {
      if (c.dueAt > now || c.tick()) continue;
      this.connections.splice(this.connections.indexOf(c), 1);
      this.bury(c);
    }
    this.isProcessing = false;
  }

  /** There is room to send again. */
  wake(): void {
    for (const c of this.connections) c.isDue = true;
  }

  get dueAt(): number {
    let at = Infinity;
    for (const c of this.connections) at = Math.min(at, c.dueAt);
    return at;
  }

  shutDown(): void {
    for (const c of this.connections.splice(0)) c.vanish(), c.dissolve(), this.bury(c);
    for (const ghost of this.ghosts.splice(0)) haunted.delete(ghost.id);
  }
}
