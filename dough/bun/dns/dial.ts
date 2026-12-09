"use dough";
import type { Errno } from "dough";
import { Address, isLocalhost, isWellFormed, literalAddress, lookUp } from "../net/address.ts";
import { currentOwner, openFor, soon, Task } from "../net/poller.ts";
import type { Owner } from "../net/poller.ts";
import { delayOfAttempts } from "../net/race.ts";
import { Guide, Socket } from "../net/socket.ts";
import { Found, inPlaceOf, Preloaded, Seeker } from "../sys/preloaded.ts";
import { isSurelyOn } from "../sys/switches.ts";
import { errorOfLookUp, NOT_FOUND, TRY_AGAIN } from "./at-once.ts";
import { count, Count, Entry, firstFamily, putFirst } from "./board.ts";
import { Answer, Asker, Hint, onlyFamily, systemResolver } from "./resolver.ts";

export { NOT_FOUND };
const MANY = 512;

/** 0: the one that comes first */
export function tryFirst(family: 0 | 4 | 6): void {
  if (firstFamily() === family) return;
  names.clear();
  putFirst(family);
}

function isSix(ip: string): boolean {
  return ip.includes(":");
}

/** So that a family that cannot be reached does not hold up the other */
function byTurns(all: string[], sixFirst: boolean): string[] {
  const first = all.filter(ip => isSix(ip) === sixFirst), other = all.filter(ip => isSix(ip) !== sixFirst), mixed: string[] = [];
  for (let i = 0; i < first.length || i < other.length; i++) {
    if (i < first.length) mixed.push(first[i]);
    if (i < other.length) mixed.push(other[i]);
  }
  return mixed;
}

abstract class Waiting extends Task {
  abstract get owner(): Owner | null;
}

class Asking extends Waiting {
  private readonly asker: Owner | null = currentOwner();

  constructor(
    private readonly find: () => Address[],
    private readonly name: Name | null,
    private readonly then: (found: Address[], error: int) => void,
  ) {
    super();
  }

  get owner(): Owner | null {
    return this.asker;
  }

  run(): void {
    const found = this.find();
    if (found.length === 0) this.name?.wasWrong();
    else this.name?.wasRight();
    this.then(found, this.name?.error ?? NOT_FOUND);
  }
}

class Dialing extends Waiting {
  constructor(
    private readonly socket: Socket,
    private readonly from: Address | null,
    private readonly port: u16,
    private readonly name: Name,
  ) {
    super();
  }

  get owner(): Owner | null {
    return this.socket.ownedBy;
  }

  run(): void {
    this.socket.found(this.name.at(this.port), this.from, this.name.error);
  }
}

class Name extends Guide {
  private addresses: string[] = [];
  /** What has been reached last time */
  private last = "";
  /** Null once it is known */
  waiting: Waiting[] | null = [];
  /** If it has no addresses */
  error: int = NOT_FOUND;

  constructor(
    readonly host: string,
    readonly entry: Entry,
  ) {
    super();
  }

  get holds(): boolean {
    return this.waiting !== null || this.entry.holds;
  }

  at(port: u16): Address[] {
    const { addresses, last } = this;
    const ahead = addresses.includes(last) ? [last, ...addresses.filter(ip => ip !== last)] : addresses.slice();
    return (last === "" ? ahead : byTurns(ahead, isSix(last))).map(ip => Address.parse(ip, port)!);
  }

  reached(address: Address): void {
    const { ip } = address;
    if (delayOfAttempts() > 0 && (firstFamily() === 0 || isSix(ip) === isSix(this.addresses.at(0) ?? ""))) this.last = ip;
  }

  learn(addresses: string[]): void {
    const first = firstFamily();
    this.adopt(byTurns(addresses, first === 0 ? isSix(addresses.at(0) ?? "") : first === 6));
    this.entry.fill(this.addresses, this.error);
  }

  adopt(addresses: string[]): void {
    this.addresses = addresses.slice();
    for (const each of this.waiting?.slice() ?? []) soon(each, each.owner);
    this.waiting = null;
  }

  wasWrong(): void {
    count(Count.Errors);
    this.entry.strike();
    if (names.get(this.host) === this) names.delete(this.host);
  }

  wasRight(): void {
    this.entry.release();
  }
}
/** What this isolate has used */
const names = new Map<string, Name>();
let tooMany = MANY;

class Switches {
  readonly forgets = isSurelyOn("BUN_FEATURE_FLAG_DISABLE_DNS_CACHE");
  readonly hints: i32 = isSurelyOn("BUN_FEATURE_FLAG_DISABLE_ADDRCONFIG") ? 0 : Hint.OnlyConfigured;
  readonly family: 0 | 4 | 6 = isSurelyOn("BUN_FEATURE_FLAG_DISABLE_IPV6") ? 4 : isSurelyOn("BUN_FEATURE_FLAG_DISABLE_IPV4") ? 6 : 0;
}
let switches: Switches | null = null;

function keep(name: Name): void {
  if (names.size >= tooMany) {
    for (const each of [...names.values()]) if (!each.holds) names.delete(each.host);
    tooMany = Math.max(MANY, 2 * names.size);
  }
  names.set(name.host, name);
}

class Learner extends Asker {
  private first: Answer | null = null;

  constructor(
    private readonly name: Name,
    private readonly how: Switches,
  ) {
    super();
  }

  answered(answer: Answer): void {
    const first = this.first, all = answer.entries.map(e => Address.parse(e.texts[0], 0)!);
    const isDoubtful = all.length === 0 ? errorOfLookUp(answer.failure) === NOT_FOUND : areLoopbackOfOneFamily(all);
    this.first = answer;
    const { family, hints } = this.how;
    if (first === null && isDoubtful && hints !== 0 && onlyFamily() !== 0) return systemResolver().lookUp(this.name.host, family, 0, this);
    this.name.error = errorOfLookUp(answer.failure);
    this.name.learn((all.length > 0 || first === null ? answer : first).entries.map(e => e.texts[0]));
  }
}

/** What is left of a name that has both if only families that are configured count */
export function areLoopbackOfOneFamily(all: Address[]): boolean {
  return all.length > 0 && all.every(a => a.isLoopback && a.family === all[0].family);
}

class Pupil extends Seeker {
  private first: Found | null = null;

  constructor(
    private readonly name: Name,
    private readonly teacher: Preloaded,
    private readonly how: Switches,
  ) {
    super();
  }

  ask(flags: i32): void {
    this.teacher.addressesOf(this.name.host, null, [flags, this.how.family === 0 ? 0 : this.how.family === 4 ? 2 : 10, 1], this);
  }

  found(found: Found): void {
    const all = found.parts.map(bytes => new Address(bytes.slice())), first = this.first;
    const isDoubtful = found.status === -2 || areLoopbackOfOneFamily(all);
    this.first = found;
    if (first === null && isDoubtful && this.how.hints !== 0) return this.ask(0);
    this.name.error = found.status === -3 ? TRY_AGAIN : NOT_FOUND;
    this.name.learn((all.length > 0 || first === null ? found : first).parts.map(bytes => new Address(bytes.slice()).ip));
  }
}

function find(name: Name): void {
  const { host } = name, here = lookUp(host, 0), teacher = inPlaceOf("getaddrinfo"), how = (switches ??= new Switches());
  if (here.length === 0 && !isWellFormed(host)) name.learn([]);
  else if (isLocalhost(host)) name.learn(["::1", "127.0.0.1"]);
  else if (teacher !== null) new Pupil(name, teacher, how).ask(how.hints);
  else if (here.length === 1 && how.family === 0) name.learn([here[0].ip]);
  else openFor(null, () => systemResolver().lookUp(host, how.family, how.hints, new Learner(name, how)));
}

/** What another isolate is looking up is looked up here too: it may end before it knows. */
function recall(host: string, isWanted: boolean): Name | null {
  const mine = names.get(host);
  if (mine !== undefined && mine.holds) {
    if (isWanted) count(mine.waiting === null ? Count.Hits : Count.Joined);
    return mine;
  }
  const entry = Entry.find(host);
  if (entry === null) return null;
  const name = new Name(host, entry);
  keep(name);
  if (isWanted) count(entry.addresses === null ? Count.Joined : Count.Hits);
  if (entry.addresses === null) return (find(name), name);
  name.error = entry.error;
  name.adopt(entry.addresses.filter(ip => Address.parse(ip, 0) !== null));
  return name;
}

function nameOf(host: string, isWanted: boolean): Name {
  count(Count.Calls);
  const known = (switches ??= new Switches()).forgets ? null : recall(host, isWanted);
  if (known !== null) return known;
  const name = new Name(host, Entry.enter(host));
  count(Count.Misses);
  keep(name);
  find(name);
  return name;
}

/** For tests. In the order in which they are tried */
export function teach(host: string, addresses: string[]): Address[] {
  const name = new Name(host, Entry.enter(host));
  name.learn(addresses);
  if (names.get(host)?.holds !== true) keep(name);
  return name.at(0);
}

function isLiteral(host: string): boolean {
  return host.startsWith("[") || literalAddress(host, 0) !== null;
}

export function prefetch(host: string): void {
  nameOf(host, false);
}

/** `then` is called after this has returned. */
export function locate(host: string, port: u16, then: (found: Address[], error: int) => void): void {
  const name = isLiteral(host) ? null : nameOf(host, true);
  const asking = new Asking(() => name?.at(port) ?? lookUp(host, port), name, then);
  if (name !== null && name.waiting !== null) name.waiting.push(asking);
  else soon(asking, null);
}

/** As `Socket.connect` */
export function dial(host: string, port: u16, from: Address | null): Socket | Errno {
  const literal = isLiteral(host) ? lookUp(host, port) : [];
  if (literal.length > 0) return Socket.connect(literal, from);
  const name = nameOf(host, true);
  const addresses = name.at(port),
    isKnown = addresses.length > 0;
  if (!isKnown && name.waiting === null && !isWellFormed(host)) return (name.wasWrong(), NOT_FOUND);
  const socket = isKnown ? Socket.connect(addresses, from) : Socket.expecting();
  if (typeof socket === "number") {
    name.wasWrong();
    return socket;
  }
  socket.follow(name);
  if (isKnown) return socket;
  const dialing = new Dialing(socket, from, port, name);
  if (name.waiting === null) soon(dialing);
  else name.waiting.push(dialing);
  return socket;
}
