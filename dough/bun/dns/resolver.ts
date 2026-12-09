"use dough";
// A stub resolver
import { Address, Family, literalAddress, lookUp, Watched } from "../net/address.ts";
import { Alarm } from "../net/alarm.ts";
import { DatagramSocket, Receiver } from "../net/datagram.ts";
import { lowered } from "../net/ascii.ts";
import { ELSEWHERE, imagination } from "../net/imagined.ts";
import { configuredNow } from "../net/interfaces.ts";
import { currentOwner, KeepAlive, openFor, Possession, Task } from "../net/poller.ts";
import type { Owner } from "../net/poller.ts";
import { Queue } from "../net/queue.ts";
import { Peer, Socket } from "../net/socket.ts";
import { answers, Entry, Failure, isCutShort, isHidden, isHost, isMadeOfUsual, lacksQuestion, queryFor, questionFor, Reading, Type } from "./message.ts";
import { orderOf } from "./order.ts";
import { fillBySystem } from "../sys/entropy.ts";
import { namesInHosts, Settings } from "./settings.ts";

const NOWHERE = new Uint8Array(0);
const SHORTEST_WAIT = 250;
const MOST_KEPT = 1024;

export class Answer {
  constructor(
    readonly failure: Failure,
    readonly entries: Gc<Entry[]>,
  ) {}
}

/** It may be told before the question has returned. */
export abstract class Asker {
  owner: Owner | null = currentOwner();

  abstract answered(answer: Answer): void;
}

class Query extends Possession {
  private readonly keep = new KeepAlive();
  tries = 0;
  isWorthRepeating = true;
  /** When it was first sent to the server, if that is the only time */
  sentAt: number = 0;
  due: number = 0;
  failure = Failure.Timeout;
  server: Server | null = null;
  /** On which the reply has to come */
  line: Line | null = null;
  /** Streams on which it may still come */
  readonly former: Line[] = [];
  /** How many servers have not wanted to say */
  rebuffs = 0;

  constructor(
    public id: u16,
    readonly question: string,
    readonly key: string,
    /** If a server fails or refuses, it goes on with the next. */
    readonly insists: boolean,
    public byStream: boolean,
    readonly asker: Asker,
    private readonly resolver: Resolver,
  ) {
    super();
    this.giveTo(asker.owner);
    this.enlist();
    this.keep.giveTo(asker.owner);
    this.keep.set(true);
  }

  abandon(): void {
    this.resolver.forget(this);
  }

  end(answer: Answer): void {
    this.keep.set(false);
    this.delist();
    this.asker.answered(answer);
  }
}

/** A socket that goes to a server */
class Line {
  datagrams: DatagramSocket | null = null;
  stream: Stream | null = null;

  constructor(readonly server: Server) {}

  /** False if it cannot be reached */
  send(bytes: Uint8Array, byStream: boolean, from: Address | null): boolean {
    const address = this.server.address;
    if (byStream) {
      const socket = this.stream?.socket ?? Socket.connect([address], from);
      if (typeof socket === "number") return false;
      (this.stream ??= new Stream(this, socket)).send(bytes);
      return true;
    }
    if (this.datagrams === null) {
      const made = from === null ? DatagramSocket.unbound(address.family, new Datagrams(this)) : DatagramSocket.bound(from, 0, new Datagrams(this));
      if (typeof made === "number") return false;
      this.datagrams = made;
      if (made.connect([address]) < 0) return false;
    }
    return this.datagrams.send(bytes.subarray(2), NOWHERE) >= 0 && this.datagrams.listen() === 0;
  }

  close(): void {
    const stream = this.stream;
    this.datagrams?.close();
    this.datagrams = this.stream = null;
    stream?.socket.close();
  }
}

class Datagrams extends Receiver {
  constructor(private readonly line: Line) {
    super();
  }

  received(payload: Uint8Array, sender: Uint8Array): void {
    this.line.server.owner.replied(this.line, payload);
  }

  drained(): void {}

  failed(error: int, isAboutWhatWasSent: boolean): void {
    this.line.server.owner.lost(this.line);
  }
}

class Stream extends Peer {
  private readonly early = new Queue();
  private readonly partial = new Queue();

  constructor(
    private readonly line: Line,
    readonly socket: Socket,
  ) {
    super();
    socket.peer = this;
  }

  send(bytes: Uint8Array): void {
    if (this.socket.isConnecting) return this.early.add(bytes);
    using cork = this.socket.cork();
    cork.add(bytes);
  }

  opened(): void {
    this.send(this.early.take());
  }

  received(bytes: Uint8Array): void {
    this.partial.add(bytes);
    while (this.partial.length >= 2 && !this.socket.isClosed) {
      const end = 2 + this.partial.waiting()[0] * 256 + this.partial.waiting()[1];
      if (end > this.partial.length) break;
      const reply = this.partial.waiting().slice(2, end);
      this.partial.drop(end);
      this.line.server.owner.replied(this.line, reply);
    }
  }

  ended(): void {
    this.socket.close();
  }

  closed(error: int): void {
    if (this.line.stream !== this) return;
    this.line.stream = null;
    this.line.server.owner.lost(this.line);
  }
}

class Server {
  failures = 0;
  replies = 0;
  /** How long they have taken, on average */
  delay: number = 0;
  forDatagrams: Line;
  forStream: Line;
  /** Nothing is sent on them any more. */
  retired: Line[] = [];

  constructor(
    readonly owner: Resolver,
    readonly address: Address,
  ) {
    this.forDatagrams = new Line(this);
    this.forStream = new Line(this);
  }

  retire(line: Line): void {
    if (line === this.forDatagrams) this.forDatagrams = new Line(this);
    else if (line === this.forStream) this.forStream = new Line(this);
    else return;
    this.retired.push(line);
  }

  hangUp(): void {
    for (const line of this.retired.splice(0)) line.close();
    this.forDatagrams.close();
    this.forStream.close();
  }
}

class Kept {
  constructor(
    readonly failure: Failure,
    readonly entries: Gc<Entry[]>,
    readonly since: number,
    readonly until: number,
  ) {}
}

export class Resolver extends Task {
  private readonly file = new Watched("/etc/resolv.conf");
  private servers: Server[];
  private readonly pending = new Map<int, Query>();
  private readonly alike = new Map<string, Query[]>();
  private readonly kept = new Map<string, Kept>();
  private readonly alarm: Alarm;
  private ringsBy: number = Infinity;
  private readonly chance = new Uint8Array(64);
  private chanceLeft = 0;
  private from4: Address | null = null;
  private from6: Address | null = null;

  /** 0 for what the system says */
  constructor(
    private readonly timeout: number,
    private readonly tries: int,
    private readonly longestWait: number,
    /** It is Bun's. Otherwise it does what the C library does. */
    readonly isOwn: boolean = true,
    private settings: Settings = new Settings(isOwn),
  ) {
    super();
    this.alarm = new Alarm(this);
    this.servers = this.settings.servers.map(address => new Server(this, address));
    if (!isOwn) this.file.hasChanged();
  }

  get isBusy(): boolean {
    return this.pending.size > 0;
  }

  /** Nobody has said whom to ask. */
  get isGuessing(): boolean {
    return !this.settings.namesServers;
  }

  /** The best first */
  get addresses(): Address[] {
    return this.servers
      .slice()
      .sort((a, b) => a.failures - b.failures)
      .map(server => server.address);
  }

  setServers(all: Address[]): void {
    this.settings.namesServers = true;
    this.hasChance();
    for (const server of this.servers.slice()) server.hangUp();
    this.servers = all
      .filter((a, i) => all.findIndex(b => b.ip === a.ip && b.port === a.port) === i)
      .map(address => new Server(this, address));
    this.kept.clear();
    for (const q of [...this.pending.values()]) this.send(q);
    this.tidyUp();
  }

  setOrigin(four: Address | null, six: Address | null): void {
    this.from4 = four;
    this.from6 = six;
    this.kept.clear();
  }

  cancel(): void {
    const all = [...this.pending.values()];
    this.pending.clear();
    this.alike.clear();
    this.tidyUp();
    for (const q of all) q.end(new Answer(Failure.Cancelled, []));
  }

  forget(q: Query): void {
    this.drop(q);
    this.tidyUp();
  }

  private drop(q: Query): boolean {
    if (this.pending.get(q.id) !== q) return false;
    this.pending.delete(q.id);
    const all = this.alike.get(q.key);
    if (all?.length === 1) this.alike.delete(q.key);
    else all?.splice(all.indexOf(q), 1);
    return true;
  }

  /** It can do with what it has. */
  stopRepeating(asker: Asker): void {
    for (const q of this.pending.values()) if (q.asker === asker) q.isWorthRepeating = false;
  }

  private hasChance(): boolean {
    if (this.chanceLeft === 0 && fillBySystem(this.chance)) this.chanceLeft = 64;
    return this.chanceLeft > 0;
  }

  private newId(): u16 | null {
    while (this.hasChance()) {
      this.chanceLeft -= 2;
      const id = this.chance[this.chanceLeft] * 256 + this.chance[this.chanceLeft + 1];
      if (!this.pending.has(id)) return id;
    }
    return null;
  }

  ask(name: string, type: u16, asker: Asker, insists: boolean = false): void {
    const question = questionFor(name, type);
    if (question === null) return asker.answered(new Answer(Failure.BadName, []));
    if (this.isOwn && isHidden(question)) return asker.answered(new Answer(Failure.NotFound, []));
    const key = insists ? question + "!" : question;
    const known = this.kept.get(key),
      now = known === undefined ? 0 : performance.now();
    if (known !== undefined && known.until > now)
      return asker.answered(new Answer(known.failure, aged(known.entries, (now - known.since) / 1000)));
    if (this.pending.size > 60000) return asker.answered(new Answer(Failure.ServerFailure, []));
    if (asker.owner?.isStopped === true) return;
    const id = this.newId();
    if (id === null) return asker.answered(new Answer(Failure.ConnectionRefused, []));
    const q = new Query(id, question, key, insists, this.settings.prefersStreams, asker, this);
    this.pending.set(q.id, q);
    if (this.alike.get(key)?.push(q) === undefined) this.alike.set(key, [q]);
    this.send(q);
    this.tidyUp();
  }

  private finish(q: Query, failure: Failure, entries: Gc<Entry[]>): void {
    if (this.drop(q)) q.end(new Answer(failure, entries));
  }

  /** The last try gets all the time that was asked for. */
  private waitFor(q: Query, server: Server, most: int): number {
    const whole = this.timeout || this.settings.timeout;
    const usual = server.replies >= 3 && q.tries < most ? Math.min(whole, Math.max(5 * server.delay, SHORTEST_WAIT)) : whole;
    const longer = usual * (this.isOwn ? 1 << Math.min(Math.floor((q.tries - 1) / this.servers.length), 5) : 1);
    return Math.min(longer, this.longestWait || Math.max(whole, 30000));
  }

  /** To the best server but the last one, or `again` to that */
  private send(q: Query, again: boolean = false): void {
    const most = (this.tries || this.settings.tries) * this.servers.length;
    if (most === 0) return this.finish(q, q.tries === 0 ? Failure.NoServer : Failure.Timeout, []);
    for (let same = again; same || (q.tries < most && q.isWorthRepeating); same = false) {
      const server = same ? q.server! : this.bestBut(q.server);
      if (!same) q.tries++;
      const now = performance.now(), wait = this.waitFor(q, server, most);
      q.sentAt = q.server === null ? now : 0;
      q.server = server;
      q.due = now + wait;
      if (q.due < this.ringsBy) this.ringIn(wait, now);
      if (q.line !== null && this.isOwn && !q.former.includes(q.line)) this.rename(q);
      const line = (q.line = q.byStream ? server.forStream : server.forDatagrams), from = server.address.family === Family.V6 ? this.from6 : this.from4;
      if (openFor(null, () => line.send(queryFor(q.id, q.question), q.byStream, from))) return;
      server.failures++;
      q.failure = Failure.ConnectionRefused;
    }
    this.finish(q, q.failure, []);
  }

  private rename(q: Query): void {
    const id = this.newId();
    if (id === null) return;
    this.pending.delete(q.id);
    this.pending.set((q.id = id), q);
  }

  private ringIn(wait: number, now: number): void {
    this.alarm.set(wait);
    this.ringsBy = now + wait;
  }

  private bestBut(last: Server | null): Server {
    let best: Server | null = null;
    for (const each of this.servers) if (each !== last && (best === null || each.failures < best.failures)) best = each;
    return best ?? this.servers[0];
  }

  private tidyUp(): void {
    if (this.isBusy) return this.closeRetired();
    this.alarm.clear();
    this.ringsBy = Infinity;
    for (const server of this.servers.slice()) server.hangUp();
  }

  private closeRetired(): void {
    for (const server of this.servers.filter(each => each.retired.length > 0)) {
      const used = new Set<Line | null>([...this.pending.values()].flatMap<Line | null>(q => [q.line, ...q.former])), all = server.retired.slice();
      server.retired = all.filter(line => used.has(line));
      for (const line of all) if (!used.has(line)) line.close();
    }
  }

  /** The alarm has gone off. What has arrived counts. */
  run(): void {
    this.ringsBy = Infinity;
    for (const server of this.servers.slice()) for (const line of [server.forDatagrams, ...server.retired]) line.datagrams?.ready(1);
    const now = performance.now();
    for (const q of [...this.pending.values()].filter(each => each.due <= now)) {
      if (this.pending.get(q.id) !== q) continue;
      if (this.isOwn) q.server!.retire(q.line!);
      if (this.isOwn && q.byStream) q.former.push(q.line!);
      q.server!.failures++;
      q.failure = Failure.Timeout;
      this.send(q);
    }
    for (const q of this.pending.values()) if (q.due < this.ringsBy) this.ringIn(q.due - now, now);
    this.tidyUp();
  }

  lost(line: Line): void {
    line.server.failures++;
    for (const q of [...this.pending.values()].filter(each => each.line === line)) {
      q.failure = Failure.ConnectionRefused;
      if (this.pending.get(q.id) === q) this.send(q);
    }
    this.tidyUp();
  }

  private isRebuff(code: int): boolean {
    return this.isOwn ? code !== 0 && code !== 3 : code === 2 || code === 4 || code === 5;
  }

  replied(line: Line, reply: Uint8Array): void {
    const server = line.server, byStream = line.stream !== null;
    const q = reply.length < 12 ? undefined : this.pending.get(reply[0] * 256 + reply[1]);
    if (q === undefined || !(answers(reply, q.question) || lacksQuestion(reply)) || (this.isOwn ? q.line !== line && !q.former.includes(line) : q.byStream && !byStream)) return;
    const entries: Gc<Entry[]> = [], reading = new Reading();
    const isCut = !byStream && isCutShort(reply);
    const failure = isCut ? Failure.None : reading.reply(reply, q.question, entries);
    if (isCut) {
      q.byStream = true;
      q.server = server;
      this.send(q, true);
    } else if (reading.isBroken || (q.insists && this.isRebuff(reading.code))) {
      q.failure = failure;
      if (this.isOwn && !reading.isBroken && ++q.rebuffs >= this.servers.length) q.isWorthRepeating = false;
      if (q.server === server) this.send(q);
    } else {
      const outcome = this.isOwn || reading.code < 6 ? failure : Failure.FormatError;
      this.learn(server, q, outcome, entries, Math.min(reading.lasts, 3600));
      for (const other of this.alike.get(q.key)!.slice()) this.finish(other, outcome, entries);
    }
    this.tidyUp();
  }

  private learn(server: Server, q: Query, failure: Failure, entries: Gc<Entry[]>, lasts: number): void {
    const now = performance.now();
    server.failures = 0;
    if (failure === Failure.None && q.sentAt > 0) server.delay += (now - q.sentAt - server.delay) / Math.min(++server.replies, 16);
    if (lasts === 0 || !this.isOwn) return;
    if (this.kept.size >= MOST_KEPT) this.kept.clear();
    this.kept.set(q.key, new Kept(failure, entries, now, now + 1000 * lasts));
  }

  private lookAtSettings(): void {
    if (this.isOwn || this.isBusy || !this.file.hasChanged()) return;
    this.settings = new Settings(false);
    this.servers = this.settings.servers.map(address => new Server(this, address));
  }

  /** `family` is 4, 6 or 0. `hints` are those of `getaddrinfo`. */
  lookUp(name: string, family: int, hints: int, asker: Asker): void {
    const wish = new Wish(family, hints, this.isOwn), isLiteral = literalAddress(name, 0) !== null;
    if (wish.isVain || (this.isOwn && isHidden(questionFor(name, Type.A) ?? ""))) return asker.answered(new Answer(Failure.NotFound, []));
    const known = wish.among(lookUp(name, 0).map(a => entryOf(a.family === Family.V6 ? Type.AAAA : Type.A, a.ip)), isLiteral ? Source.Text : Source.File);
    if (known.length === 0 && name === "localhost") known.push(family === 6 ? entryOf(Type.AAAA, "::1") : entryOf(Type.A, "127.0.0.1"));
    if (known.length === 0 && imagination.isOn && family !== 6) known.push(entryOf(Type.A, ELSEWHERE));
    if (known.length > 0) return asker.answered(new Answer(Failure.None, known));
    if (isLiteral) return asker.answered(new Answer(this.isOwn ? Failure.NotFound : Failure.BadFamily, []));
    if (!isHost(name, false) && !(this.isOwn && isMadeOfUsual(name))) return asker.answered(new Answer(Failure.BadName, []));
    this.lookAtSettings();
    new Search(this, name, this.settings.candidates(name), this.settings.isTriedFirst(name), wish, asker).next();
  }

  /** What the address is called, or else if it has any `otherNames`, those */
  reverse(address: Address, otherNames: boolean, asker: Asker): void {
    const seen = new Set<string>(), isNew = (name: string): boolean => seen.size < seen.add(lowered(name)).size;
    const known = namesInHosts(address).filter(name => !this.isOwn || (isMadeOfUsual(name) && isNew(name)));
    if (known.length > 0)
      return asker.answered(
        new Answer(
          Failure.None,
          (otherNames && known.length > 1 ? known.slice(1, 101) : known).map(name => entryOf(Type.PTR, name)),
        ),
      );
    this.lookAtSettings();
    const parts =
      address.family === Family.V4
        ? address.ip.split(".")
        : [...address.bytes.subarray(8, 24)].flatMap<string>(b => [(b >> 4).toString(16), (b & 15).toString(16)]);
    this.ask(parts.reverse().join(".") + (address.family === Family.V4 ? ".in-addr.arpa" : ".ip6.arpa"), Type.PTR, new OnlyHosts(asker));
  }
}

function entryOf(type: Type, text: string): Entry {
  const e = new Entry(type, 0);
  e.texts.push(text);
  return e;
}

function aged(entries: Entry[], seconds: number): Entry[] {
  return entries.map(e => {
    const older = new Entry(e.type, Math.max(e.ttl - Math.floor(seconds), 0) >>> 0);
    older.numbers.push(...e.numbers);
    older.texts.push(...e.texts);
    return older;
  });
}

class OnlyHosts extends Asker {
  constructor(private readonly asker: Asker) {
    super();
    this.owner = asker.owner;
  }

  answered(answer: Answer): void {
    const hosts = answer.entries.filter(e => e.texts[0] !== "" && isHost(e.texts[0], false));
    this.asker.answered(new Answer(hosts.length === 0 && answer.entries.length > 0 ? Failure.NotFound : answer.failure, hosts));
  }
}

export const enum Hint {
  Mapped = 8,
  All = 16,
  OnlyConfigured = 32,
}

const enum Source {
  Text,
  File,
  Server,
}

const MAPPED = "::ffff:";

/** The only family that this machine has addresses of, or 0 */
export function onlyFamily(): int {
  const { hasFour, hasSix } = configuredNow();
  return hasFour === hasSix ? 0 : hasFour ? 4 : 6;
}

/** Which addresses are wanted */
class Wish {
  readonly isVain: boolean;
  private readonly family: int;
  private readonly maps: boolean;

  constructor(
    family: int,
    private readonly hints: int,
    private readonly isOwn: boolean,
  ) {
    const here = !isOwn && (hints & Hint.OnlyConfigured) !== 0 && !imagination.isOn ? configuredNow() : null;
    this.isVain = here !== null && ((family === 4 && !here.hasFour) || (family === 6 && !here.hasSix));
    this.family = here === null || family !== 0 || here.hasFour === here.hasSix ? family : here.hasFour ? 4 : 6;
    this.maps = !isOwn && this.family === 6 && (hints & Hint.Mapped) !== 0;
  }

  get types(): Type[] {
    return this.family === 0 || this.maps ? [Type.A, Type.AAAA] : [this.family === 4 ? Type.A : Type.AAAA];
  }

  /** The C library makes do with what stands for one. */
  private fourIn(all: Entry[], source: Source): Entry[] {
    const four = all.filter(e => e.type === Type.A);
    for (const ip of this.isOwn || source === Source.Server ? [] : all.map(e => e.texts[0])) {
      if (ip.startsWith(MAPPED) && ip.includes(".")) four.push(entryOf(Type.A, ip.slice(MAPPED.length)));
      if (ip === "::1" && source === Source.File) four.push(entryOf(Type.A, "127.0.0.1"));
    }
    return four;
  }

  private chosen(all: Entry[], source: Source): Entry[] {
    const six = all.filter(e => e.type === Type.AAAA);
    if (this.family === 0 || (this.isOwn && source === Source.Text && six.length === 0)) return all.filter(e => e.type === Type.A).concat(six);
    if (this.family === 4) return this.fourIn(all, source);
    if (!this.maps || (six.length > 0 && (this.hints & Hint.All) === 0)) return six;
    return six.concat(this.fourIn(all, source).map(e => entryOf(Type.AAAA, MAPPED + e.texts[0])));
  }

  /** The best first */
  among(all: Entry[], source: Source): Entry[] {
    const seen = new Set<string>(), isNew = (e: Entry): boolean => seen.size < seen.add(e.texts[0]).size;
    const chosen = this.chosen(all, source).filter(e => !this.isOwn || source === Source.Server || isNew(e));
    if (imagination.isOn) return chosen;
    return orderOf(chosen.map(e => Address.parse(e.texts[0], 0)!), this.isOwn).map(at => chosen[at]);
  }
}

function isPassing(failure: Failure): boolean {
  return ![Failure.NoData, Failure.NotFound, Failure.BadName, Failure.FormatError].includes(failure);
}

/** For the addresses of the first name that has any */
class Search extends Asker {
  private awaited = 0;
  private found: Entry[] = [];
  private current = "";
  /** For the name that is being asked for */
  private failure = Failure.NotFound;
  private first = Failure.None;
  private hasOtherData = false;

  constructor(
    private readonly resolver: Resolver,
    private readonly name: string,
    private names: string[],
    private readonly beginsAsItIs: boolean,
    private readonly wish: Wish,
    private readonly asker: Asker,
  ) {
    super();
    this.owner = asker.owner;
  }

  private get outcome(): Failure {
    if (this.resolver.isOwn) return this.hasOtherData ? Failure.NoData : this.failure;
    return (this.beginsAsItIs ? isPassing(this.first) : !this.hasOtherData) && isPassing(this.failure) ? this.failure : Failure.NotFound;
  }

  next(): void {
    const name = this.names.shift(), types = this.wish.types;
    if (name === undefined) return this.asker.answered(new Answer(this.outcome, []));
    this.current = name;
    this.failure = Failure.NotFound;
    this.awaited = types.length;
    for (const type of types) this.resolver.ask(name, type, this, true);
  }

  /** Whether to go on with the domains */
  private goesOn(): boolean {
    const failure = this.failure;
    if (failure === Failure.NoData || failure === Failure.NotFound || failure === Failure.BadName) return true;
    if (!this.resolver.isOwn) return failure === Failure.ServerFailure || this.current === this.name;
    return !this.current.includes(".") && (failure === Failure.ServerFailure || failure === Failure.Refused);
  }

  answered(answer: Answer): void {
    const failure = answer.failure === Failure.None ? Failure.NoData : answer.failure;
    this.found.push(...answer.entries);
    if (this.failure === Failure.NotFound || (this.failure === Failure.NoData && failure !== Failure.NotFound)) this.failure = failure;
    if (this.found.length > 0) this.resolver.stopRepeating(this);
    if (--this.awaited > 0) return;
    if (this.found.length > 0) return this.asker.answered(new Answer(Failure.None, this.wish.among(this.found, Source.Server)));
    if (this.first === Failure.None) this.first = this.failure;
    this.hasOtherData ||= this.failure === Failure.NoData;
    if (this.failure === Failure.Cancelled || (this.resolver.isOwn && !this.goesOn())) return this.asker.answered(new Answer(this.failure, []));
    if (!this.goesOn()) this.names = this.names.filter(each => each === this.name);
    this.next();
  }
}

let ofSystem: Resolver | null = null;

/** The one that scripts cannot change */
export function systemResolver(): Resolver {
  return (ofSystem ??= new Resolver(0, 0, 0, false));
}
