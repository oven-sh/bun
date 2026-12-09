"use dough";
"use on demand";
// A server that is being rehearsed gets its clients from here.
import { latin1 } from "dough";
import { TlsContext, TlsOptions } from "../../../bun/crypto/tls.ts";
import { Offer, Place, Pool } from "../../../bun/http/pool.ts";
import { PREFACE } from "../../../bun/http2/outbound.ts";
import { Address, Family } from "../../../bun/net/address.ts";
import { DatagramSocket } from "../../../bun/net/datagram.ts";
import { Listener } from "../../../bun/net/listener.ts";
import { curiosity, pace } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Prompter, skipTime, stage } from "../loop.ts";
import { Asker, bytesOf, Exit, Manner, Opener, Talker } from "./actors.ts";
import { Clues, isPath, Slot } from "./clues.ts";
import { Forger } from "./forger.ts";
import { below, How, Lines, pick, probing, several } from "./lines.ts";
import { mood, readSources } from "./service.ts";

const MOST_TRIED = 400;
const REQUESTS = 3000;
const CONVERSATIONS = 60;
const PROBES = 24;
const MOST_PROBED = 60;
const FORGERIES = 48;
const LAST_ONES = 16;
/** In milliseconds that only seem to pass */
const PATIENCE = 12000;
const LONG_WAIT = 135000;
/** In instructions */
const ENOUGH_FOR_A_PART = 1e7;
const ENOUGH_FOR_ALL = 25e7;
const IN_ORDER = ["post", "get", "put", "patch", "delete", "head", "options"];
const UPGRADE = "Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n";
const SETTINGS = "\0\0\0\x04\0\0\0\0\0";
const nonsense = (): string[] => [
  "GET / HTTP/1.1\r\n\r\n",
  "GET / HTTP/1.0\r\n\r\n",
  "GET / HTTP/9.9\r\nHost: a\r\n\r\n",
  "\x16\x03\x01\x02\0\x01\0",
  "GET /%zz%e0%80 HTTP/1.1\r\nHost: a\r\n\r\n",
  "GET / HTTP/1.1\r\nHost: a\r\nBad Name: x\r\n\r\n",
  "GET / HTTP/1.1\r\nHost: a\r\nX: " + "a".repeat(20000) + "\r\n\r\n",
  "POST / HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n",
  "POST / HTTP/1.1\r\nHost: a\r\nContent-Length: 100\r\n\r\nshort",
  "POST / HTTP/1.1\r\nHost: a\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n",
  "CONNECT a:443 HTTP/1.1\r\nHost: a:443\r\n\r\n",
  "GET / HT",
  "",
];

export const enum Speaks {
  Unknown,
  Http,
  OnlyHttp2,
  ItsOwn,
}

class Endpoint {
  isGood = false;
  readonly body = new Slot();
  readonly query = new Slot();
  readonly fields = new Slot();
  /** Fields without which it has refused */
  more = "";
  isRefused = false;
  wasForged = false;
  takesQuery = true;
  asksMore = false;
  /** Types and bodies that have been taken, in turn */
  readonly taken: string[] = [];

  constructor(
    readonly method: string,
    readonly path: string,
  ) {}

  get hasBody(): boolean {
    return this.method === "POST" || this.method === "PUT" || this.method === "PATCH";
  }
}

function frame(first: u8, text: string): string {
  const payload = text.slice(0, 65535);
  const size = payload.length < 126 ? [128 | payload.length] : [254, payload.length >> 8, payload.length & 255];
  return String.fromCharCode(first, ...size) + "\0\0\0\0" + payload;
}

function someExit(): Exit {
  return [Exit.Ends, Exit.Closes, Exit.Closes, Exit.Resets, Exit.Stays][below(5)];
}

abstract class Visit {
  /** Nothing else is going to happen for `ms`. Whether there is more to come. */
  abstract goOn(ms: number): boolean;
}

/** What is done with a socket for datagrams */
export class Broadcast extends Visit {
  private readonly clues = new Clues();
  private readonly lines: Lines = new Lines(this.clues);
  private left = REQUESTS;

  constructor(private readonly socket: DatagramSocket) {
    super();
  }

  goOn(ms: number): boolean {
    if (this.left === REQUESTS) readSources(this.clues);
    curiosity.isOn = this.left > REQUESTS - PROBES;
    if (!Slot.learn()) probing.turn++;
    const sender = Address.parse(this.socket.local?.family === Family.V6 ? "::1" : "127.0.0.1", 50000 + below(8))!;
    if (below(500) === 0) skipTime(1000);
    for (let i = below(3); i >= 0; i--)
      this.socket.pretendToReceive(bytesOf(this.lines.message(curiosity.isOn ? How.Probing : How.Some)).bytes, sender);
    return --this.left > 0 && !this.socket.isClosed;
  }
}

/** What is done with a listener */
export class Show extends Visit implements Alone {
  readonly clues = new Clues();
  private readonly lines: Lines = new Lines(this.clues);
  private readonly forger: Forger = new Forger(this.lines);
  private readonly pool = new Pool(8, 0);
  private readonly places: Place[] = [];
  private readonly address: Address;
  private readonly host: string;
  private readonly tried = new Set<string>();
  private readonly avoided: Endpoint[] = [];
  private readonly live: Endpoint[] = [];
  private readonly upgrades: string[] = [];
  private actors: (Asker | Talker)[] = [];
  /** Each does a little, and says whether there is more of it. */
  private readonly parts: (() => boolean)[] = [];
  /** These go first. */
  private readonly urgent: (() => void)[] = [];
  private partBegan = 0;
  private waited: number = 0;
  private idled = 0;
  /** The path of Socket.IO */
  private engine = "";

  constructor(
    private readonly listener: Listener,
    private readonly isSecure: boolean,
    private speaks: Speaks,
    private readonly hasHttp2: boolean,
    private readonly roots: JS[],
  ) {
    super();
    this.address = listener.address()!;
    this.host = "localhost:" + this.address.port;
    this.parts.push(() => this.prepare());
  }

  private placeFor(offer: Offer, protocols: string[]): Place {
    const address = this.address,
      isUnix = address.family === Family.Unix;
    const path = isUnix ? latin1(address.bytes.subarray(2, address.bytes[2] === 0 ? address.bytes.length : address.bytes.length - 1)) : "";
    const place = new Place("127.0.0.1", isUnix ? 0 : address.port, path, "localhost", String(offer));
    const options = new TlsOptions();
    options.rejectUnauthorized = false;
    options.alpn = protocols.slice();
    place.tls = this.isSecure ? new TlsContext(options) : null;
    place.offer = offer;
    return place;
  }

  private engage(actor: Asker | Talker): void {
    this.actors.push(actor);
  }

  private talk(pieces: Own<string[]>, exit: Exit, then: Own<(heard: string, protocol: string) => void> = () => {}): void {
    this.engage(new Talker(this.places[0], pieces, exit, then));
  }

  private times(count: int, part: Own<() => void>): void {
    let left = count;
    this.parts.push(() => {
      const before = this.actors.length;
      part();
      return (left -= Math.max(this.actors.length - before, 1)) > 0;
    });
  }

  private prepare(): boolean {
    if (this.listener.isClosed) return false;
    readSources(this.clues);
    this.clues.search(this.roots);
    this.places.push(this.placeFor(Offer.One, this.speaks === Speaks.Http ? ["http/1.1"] : []), this.placeFor(Offer.Two, ["h2"]));
    if (this.speaks === Speaks.Unknown && this.hasHttp2) {
      this.engage(
        new Talker(
          this.places[1],
          [PREFACE + SETTINGS, ""],
          Exit.Closes,
          heard => void (heard.charAt(3) === "\x04" && (this.speaks = Speaks.OnlyHttp2)),
        ),
      );
    }
    this.times(1, () => {
      if (this.speaks !== Speaks.Unknown) return;
      this.speaks = Speaks.ItsOwn;
      this.talk(
        ["GET / HTTP/1.1\r\nHost: a\r\n\r\n", ""],
        Exit.Closes,
        heard => void (heard.startsWith("HTTP/1.") && (this.speaks = Speaks.Http)),
      );
    });
    this.times(1, () => this.plan());
    return false;
  }

  private plan(): void {
    if (this.speaks === Speaks.ItsOwn) {
      this.times(PROBES, () => this.converse(How.Probing));
      this.times(CONVERSATIONS, () => this.converse(How.Some));
      this.times(1, () => void (mood.isBad = true));
      this.times(CONVERSATIONS >> 2, () => this.converse(How.Some));
      this.times(1, () => void (mood.isBad = false));
      return void this.parts.push(() => this.waitLong());
    }
    const { mounts, paths } = this.clues;
    this.clues.addPath("/", "");
    for (const [path, methods] of [...paths].filter(([, known]) => known.length > 0).slice(0, 60)) {
      for (const mount of mounts.slice(0, 8)) for (const method of methods) this.clues.addPath(mount + (path === "/" ? "" : path), method);
    }
    this.times(1, () => this.probePath("", 0));
    this.parts.push(() => this.explore());
    this.times(1, () => this.probeAll());
    if (this.speaks === Speaks.Http) this.times(1, () => this.findUpgrades());
    this.times(PROBES, () => this.chat(How.Probing));
    this.times(REQUESTS >> 1, () => this.visit(true));
    this.parts.push(() => this.explore());
    this.times(1, () => this.probeAll());
    this.times(PROBES, () => this.chat(How.Probing));
    this.times(CONVERSATIONS, () => this.chat(How.Some));
    this.times(REQUESTS >> 2, () => this.visit(false));
    this.times(1, () => void (mood.isBad = true));
    this.times(REQUESTS >> 2, () => this.visit(false));
    this.times(CONVERSATIONS >> 2, () => this.chat(How.Some));
    this.times(1, () => void (mood.isBad = false));
    if (this.speaks === Speaks.Http) this.times(3 * nonsense().length, () => this.talk([pick(nonsense()), ""], someExit()));
    this.parts.push(() => this.waitLong());
    this.times(REQUESTS >> 3, () => this.visit(false));
    this.times(CONVERSATIONS >> 2, () => this.chat(How.Some));
  }

  // ── HTTP ──

  private isAvoided(method: string, path: string): boolean {
    const there = this.avoided.filter(e => e.path === path);
    return there.length > 1 || there.some(e => e.method === method);
  }

  private ask(e: Endpoint, manner: Manner, how: How, more: string, then: Own<(status: int) => void>): void {
    if (this.isAvoided(e.method, e.path)) return;
    const place = this.places[this.speaks === Speaks.OnlyHttp2 || (this.hasHttp2 && this.speaks === Speaks.Http && below(2) === 0) ? 1 : 0];
    const again = how === How.Probing ? e.taken.length : 2 * below(e.taken.length),
      { reached } = curiosity,
      { interruptions } = pace;
    const [type, body] = !e.hasBody
      ? ["", ""]
      : again < e.taken.length
        ? [e.taken[again], e.taken[again + 1]]
        : this.lines.body(e.body, how);
    const head =
      this.lines.head(
        e.method,
        this.lines.target(e.path, e.takesQuery && (how !== How.Probing || e.asksMore) ? e.query : null, how),
        this.host,
        more,
      ) + (e.hasBody ? "Content-Type: " + type + "\r\n" : "");
    const answered = (status: int, fields: string, text: string): void => {
      this.lines.learn(fields, text);
      if (pace.interruptions > interruptions) this.avoided.push(e);
      if (manner === Manner.Plain && status < 400) e.isGood = status >= 200;
      const isFine = status >= 200 && status < 300 && !text.includes('"error');
      const isTaken = how !== How.Probing && (isFine || (status < 400 && curiosity.reached > reached + 20));
      if (isTaken && e.hasBody && e.taken.length < 24 && again >= e.taken.length) e.taken.push(type, body);
      then(status);
    };
    this.engage(new Asker(place, this.pool, head, e.hasBody ? body : null, manner, answered));
  }

  /** Whether it has had to see to that first */
  private openSession(): boolean {
    const place = this.places[1];
    if (!this.hasHttp2 || this.isSecure || this.pool.sessionFor(place.key, true) !== null) return false;
    const socket = place.connect();
    if (typeof socket !== "number") new Opener(socket, place, this.pool);
    return true;
  }

  private untried(): Endpoint | null {
    for (const isKnown of [true, false]) {
      for (const method of IN_ORDER) {
        for (const [path, methods] of this.clues.paths) {
          const fits = isKnown ? methods.includes(method) : methods.length === 0 && method !== "head" && method !== "options";
          if (!fits || this.tried.has(method + path)) continue;
          this.tried.add(method + path);
          return new Endpoint(method.toUpperCase(), path);
        }
      }
    }
    return null;
  }

  private explore(): boolean {
    if (this.openSession()) return true;
    const e = this.tried.size < MOST_TRIED ? this.untried() : null;
    if (e === null) return false;
    const judge = (status: int): void =>
      void (![0, 405, 501].includes(status) && (status !== 404 || e.path.includes(":")) && this.live.push(e));
    e.takesQuery = false;
    this.ask(e, Manner.Plain, How.Full, "", judge);
    e.takesQuery = true;
    return true;
  }

  /** What follows `prefix` */
  private probePath(prefix: string, depth: int): void {
    const slot = new Slot();
    const follow = (status: int): void => {
      Slot.learn();
      for (const path of slot.values.map(text => (text.startsWith("/") ? text : prefix + "/" + text))) {
        if (this.clues.paths.has(path) || !isPath(path)) continue;
        this.clues.addPath(path, "");
        if (depth < 2) this.probePath(path.endsWith("/") ? path.slice(0, -1) : path, depth + 1);
      }
    };
    this.urgent.push(() => {
      curiosity.inPath = slot.number;
      this.ask(new Endpoint("GET", prefix + "/" + slot.mark), Manner.Plain, How.Full, "", follow);
    });
  }

  /** Until it has given nothing away several times in a row */
  private probe(e: Endpoint, left: int, dull: int, turn: int): void {
    probing.turn = turn;
    const wasRefused = e.isRefused,
      wasBlank = e.body.members.size === 0 && e.body.type === "";
    const more = wasRefused ? this.lines.wantedFields(e.fields, How.Full) : e.more;
    if (wasBlank) e.body.type = left % 3 === 1 ? "form" : "";
    e.asksMore = left % 2 === 1;
    curiosity.asked.set("Headers", e.fields.mark).set("URLSearchParams", e.query.mark).set("FormData", e.body.mark);
    const learn = (status: int): void => {
      const isNews = Slot.learn() || (wasRefused && status !== 401 && status !== 403);
      if (e.body.members.size === 0 && e.body.type === "form") e.body.type = "";
      if (e.asksMore && status === 404 && !e.path.includes(":")) e.takesQuery = false;
      e.isRefused = status === 401 || status === 403;
      if (wasRefused && !e.isRefused) e.more = more;
      if (left > 0 && (isNews || dull < 4))
        this.urgent.push(() => this.probe(e, left - 1, isNews ? 0 : dull + 1, isNews ? turn : turn + 1));
      else if (e.isRefused && !e.wasForged)
        this.urgent.push(() => this.forge(e, this.lines.tokens.length > 0 ? FORGERIES >> 1 : FORGERIES));
      else if (!e.isGood)
        for (const slot of [...e.body.members.values(), ...e.query.members.values()].slice(0, 12))
          this.urgent.push(() => this.omit(e, slot));
    };
    this.ask(e, Manner.Plain, How.Probing, more + this.lines.wantedFields(e.fields, How.Probing, more), learn);
  }

  /** What is read may be better left out than made up. */
  private omit(e: Endpoint, slot: Slot): void {
    if (e.isGood) return;
    probing.without = slot;
    this.ask(e, Manner.Plain, How.Full, e.more, () => void (e.isGood && (slot.type = "function")));
    probing.without = null;
  }

  /** The last ones are without markers. */
  private forge(e: Endpoint, left: int): void {
    if (this.forger.isHopeless) return;
    e.wasForged = true;
    probing.turn = left >> 2;
    const how = left > LAST_ONES ? How.Probing : left > LAST_ONES >> 1 ? How.Full : How.Some,
      token = this.forger.next(how),
      isSigned = this.forger.isSigned,
      more =
        "Authorization: Bearer " + token + "\r\n" + [...this.clues.cookies].map(name => "Cookie: " + name + "=" + token + "\r\n").join("");
    this.ask(e, Manner.Plain, How.Probing, more, status => {
      Slot.learn();
      const isLetIn = isSigned && status !== 401 && status !== 403;
      if (isLetIn && left < LAST_ONES) this.lines.tokens.push(token);
      if (left > 0) this.urgent.push(() => this.forge(e, left - 1));
      if (!isLetIn || left >= LAST_ONES || !e.isRefused) return;
      e.isRefused = false;
      e.more = more;
      this.urgent.push(() => this.probe(e, 20, 0, 0));
    });
  }

  private probeAll(): void {
    for (const e of this.live.slice(0, MOST_PROBED)) this.urgent.push(() => this.probe(e, 30, 0, 0));
  }

  private someEndpoint(): Endpoint {
    const odd = below(100);
    if (odd < 2 || this.live.length === 0)
      return new Endpoint(pick(["GET", "GET", "POST"]), pick(["/favicon.ico", "/not/there", "/robots.txt", "/"]));
    let e = this.live[below(this.live.length)];
    for (let i = 0; i < 3 && (!e.isGood || e.method === "DELETE"); i++) e = this.live[below(this.live.length)];
    return odd < 5 ? new Endpoint(odd === 2 ? "OPTIONS" : "HEAD", e.path) : e;
  }

  private visit(isCareful: boolean): void {
    if (this.openSession()) return;
    if ((this.engine !== "" || this.upgrades.length > 0) && !this.live.some(e => e.isGood) && below(3) === 0) return this.chat(How.Some);
    if (below(30) === 0 && this.speaks === Speaks.Http) return this.pipeline();
    if (below(60) === 0) this.pool.closeAll();
    for (let i = [1, 1, 2, 4, 8][below(5)]; i > 0; i--) {
      const e = this.someEndpoint(),
        odd = isCareful ? 5 + below(55) : below(60);
      const manner =
        odd < 5 ? [Manner.Slow, Manner.Broken, Manner.LeavesAtOnce, Manner.LeavesAfterHead, Manner.ReadsLate][odd] : Manner.Plain;
      const preflight = e.method === "OPTIONS" ? "Origin: http://example.com\r\nAccess-Control-Request-Method: POST\r\n" : "";
      const more =
        e.more + this.lines.wantedFields(e.fields, How.Some, e.more) + (odd === 5 || odd === 6 ? "Connection: close\r\n" : preflight);
      this.ask(e, manner, isCareful || below(2) === 0 ? How.Full : How.Some, more, () => {});
    }
  }

  private pipeline(): void {
    const one = (): string => {
      const { path } = this.someEndpoint();
      return this.isAvoided("GET", path) ? "" : this.lines.head("GET", this.lines.target(path, null, How.Some), this.host) + "\r\n";
    };
    const all = several(below(8) + 2, one).join("");
    this.talk(below(2) === 0 ? [all, ""] : [all.slice(0, 40), all.slice(40), ""], someExit());
  }

  // ── messages ──

  private greeting(target: string): string {
    const extras = pick([
      "",
      "",
      "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits\r\n",
      "Origin: http://" + this.host + "\r\n",
    ]);
    return this.lines.head("GET", target, this.host, UPGRADE + extras, true) + "\r\n";
  }

  private tryUpgrade(path: string, query: Slot, left: int): void {
    probing.turn = left;
    const how = left % 3 === 0 ? How.Full : How.Probing,
      target = this.lines.target(path, query, how, true);
    curiosity.asked.set("URLSearchParams", query.mark);
    this.talk([this.greeting(target), "", ""], Exit.Closes, heard => {
      const isNews = Slot.learn(),
        isTaken = heard.startsWith("HTTP/1.1 101");
      if (query.members.has("EIO")) this.engine = path;
      else if (isTaken && how === How.Full) this.upgrades.push(target);
      if (left > 0 && this.engine !== path && (isTaken || isNews || left > 9))
        this.urgent.push(() => this.tryUpgrade(path, query, left - 1));
    });
  }

  private findUpgrades(): void {
    const isLikely = (path: string): boolean =>
      ["ws", "socket", "chat", "live", "stream", "event", "room"].some(word => path.includes(word));
    for (const path of ["/", ...[...this.clues.paths.keys()].filter(isLikely).slice(0, 12)])
      this.urgent.push(() => this.tryUpgrade(path, new Slot(), 15));
  }

  /** Socket.IO begins with plain requests, unless it is told not to. */
  private useEngine(how: How): void {
    const at = (transport: string, id: string): string => this.engine + "?EIO=4&transport=" + transport + (id === "" ? "" : "&sid=" + id);
    const events = (): string[] => several(how === How.Probing ? 2 : below(30), () => this.lines.event(how));
    const goOn = (id: string, first: string[]): void => {
      const texts = [...first, ...events(), pick(["41", "1", "6", "6", "9"])];
      this.talk([this.greeting(at("websocket", id)), ...texts.map(text => frame(0x81, text)), ""], someExit());
    };
    const ask = (id: string, body: string | null, then: Own<(text: string) => void>): void => {
      const head = this.lines.head(
        body === null ? "GET" : "POST",
        at("polling", id),
        this.host,
        body === null ? "" : "Content-Type: text/plain\r\n",
      );
      this.engage(new Asker(this.places[0], this.pool, head, body, Manner.Plain, (status, fields, text) => then(text)));
    };
    if (how === How.Probing || below(2) === 0) return goOn("", ["40"]);
    ask("", null, text => {
      const id = Lines.after(text, '"sid":"', '"');
      ask(id, "40", () => ask(id, null, () => ask(id, [this.lines.event(how), ...events()].join("\x1e"), () => goOn(id, ["2probe", "5"]))));
    });
  }

  private chat(how: How): void {
    curiosity.isOn = how === How.Probing;
    if (!Slot.learn()) probing.turn++;
    for (let i = this.engine === "" ? 0 : below(4) + 1; i > 0; i--) this.useEngine(how);
    for (let i = this.upgrades.length === 0 ? 0 : below(4) + 1; i > 0; i--) {
      const pieces = [this.greeting(pick(this.upgrades))];
      for (let k = how === How.Probing ? 2 : below(40); k > 0; k--) {
        const text = how === How.Probing && k === 1 ? this.lines.commands.mark : this.lines.message(how),
          odd = below(30),
          first = text.startsWith("\x01") ? 2 : 1;
        if (odd === 0) pieces.push(frame(0x89, "hi"));
        else if (odd === 1) pieces.push(frame(first, text.slice(0, 1)), frame(0x80, text.slice(1)));
        else pieces.push(frame(0x80 | first, text).repeat(odd === 2 ? 5 : 1));
      }
      pieces.push(pick([frame(0x88, "\x03\xe8"), frame(0x88, "\x03\xe9bye"), frame(0x88, ""), frame(0x81, "\xff"), "", ""]), "");
      this.talk(pieces, someExit());
    }
  }

  private converse(how: How): void {
    curiosity.isOn = how === How.Probing;
    if (!Slot.learn()) probing.turn++;
    for (let i = below(4) + 1; i > 0; i--) {
      const end = pick(["\n", "\r\n", ""]);
      const one = (): string =>
        below(40) === 0
          ? "x".repeat(300000)
          : (how === How.Probing && below(2) === 0 ? this.lines.commands.mark + " a" : this.lines.message(how)) + end;
      this.talk(several(how === How.Probing ? 2 : below(40), one), someExit());
    }
  }

  private waitLong(): boolean {
    skipTime(1000);
    return (this.idled += 1000) < LONG_WAIT;
  }

  goOn(ms: number): boolean {
    let hasMoved = false;
    for (const actor of this.actors.slice()) if (!actor.isDone) hasMoved = actor.step() || hasMoved;
    this.actors = this.actors.filter(actor => !actor.isDone);
    if (hasMoved) return true;
    if (this.actors.length > 0) {
      const step = Math.max(Math.min(ms, 1000), 20);
      skipTime(step);
      stage.isWaiting = true;
      if ((this.waited += step) > PATIENCE) for (const actor of this.actors.splice(0)) actor.giveUp();
      return true;
    }
    if (this.parts.length === 0 || this.listener.isClosed) return false;
    if (pace.steps - this.partBegan > 2 * ENOUGH_FOR_A_PART) this.urgent.length = 0;
    if (this.urgent.length > 0) {
      curiosity.isOn = true;
      if (!this.openSession()) this.urgent.shift()!();
      this.waited = 0;
      return true;
    }
    const part = this.parts[0];
    curiosity.isOn = false;
    this.waited = 0;
    if (part() && pace.steps - this.partBegan < ENOUGH_FOR_A_PART) return true;
    this.parts.shift();
    this.partBegan = pace.steps;
    return true;
  }
}

class Director extends Prompter {
  readonly shows: Visit[] = [];
  private began = 0;

  prompt(ms: number): boolean {
    while (this.shows.length > 0 && !this.shows[0].goOn(ms)) this.shows.shift();
    return this.shows.length > 0 && pace.steps - (this.began ||= pace.steps) < ENOUGH_FOR_ALL;
  }
}

const director = new Director();

export function rehearse(show: Visit): void {
  if (stage.prompter === null) console.error("The rehearsal has clients");
  director.shows.push(show);
  stage.prompter = director;
}
