"use dough";
import { apart, brief, Descriptor, getenv, socketPair, sys } from "dough";
import { atPath } from "./address.ts";

/** From 64 on the system needs a larger table, for which a process with threads waits up to 60 ms. */
const OUT_OF_THE_WAY = 56;

/** A connection to another process on this machine, for lines of text. */
export class Lines {
  private text = "";
  private readonly chunk = new Uint8Array(4096);

  constructor(private fd: Descriptor | null) {}

  get isClosed(): boolean {
    return this.fd === null;
  }

  static to(path: string): Lines | null {
    const opened = sys.socket(1, 1);
    if (typeof opened === "number") return null;
    using first = opened;
    const fd = atPath(path, address => sys.connect(first, address.bytes)) < 0 ? -1 : sys.duplicate(first.number, 1030, OUT_OF_THE_WAY);
    return typeof fd === "number" ? null : new Lines(fd);
  }

  /** Both ends of a new one, or none. */
  /** Another number for it */
  static like(number: i32): Lines {
    const fd = sys.duplicate(number, 1030, OUT_OF_THE_WAY);
    return new Lines(typeof fd === "number" ? null : fd);
  }

  static pair(): Lines[] {
    const ends = socketPair(1), both: Lines[] = [];
    if (typeof ends === "number") return both;
    const [one, other] = ends;
    using first = one;
    using second = other;
    both.push(Lines.like(first.number), Lines.like(second.number));
    return both;
  }

  get isInTheMiddle(): boolean {
    return this.text !== "";
  }

  within(ms: i32): string | null {
    const end = performance.now() + ms;
    for (let left = ms; left > 0 && !this.isClosed && !this.text.includes("\n"); left = Math.ceil(end - performance.now()) | 0) {
      if (sys.pollNumbers(new Int32Array([this.number, 1]), left) <= 0) continue;
      const line = this.next(false);
      if (line !== null) return line;
    }
    return this.next(false);
  }

  get number(): i32 {
    return this.fd?.number ?? -1;
  }

  send(line: string): void {
    const bytes = new TextEncoder().encode(line + "\n");
    for (let at = 0, fd = this.fd; at < bytes.length && fd !== null; fd = this.fd) {
      const sent = sys.send(fd, bytes.subarray(at), 0);
      if (sent > 0) at += sent;
      else if (sent !== -4) this.close();
    }
  }

  /** A short one, which is dropped if the other side does not keep up */
  offer(line: string): void {
    const fd = this.fd;
    if (fd !== null) sys.send(fd, new TextEncoder().encode(line + "\n"), 0x40);
  }

  /** Null if there is none. */
  next(waits: boolean): string | null {
    while (!this.text.includes("\n")) {
      const fd = this.fd;
      if (fd === null) return null;
      const count = sys.receive(fd, this.chunk, waits ? 0 : 0x40);
      if (count === -11 && !waits) return null;
      if (count > 0) for (const byte of this.chunk.subarray(0, count)) this.text += String.fromCharCode(byte);
      else if (count !== -4) this.close();
    }
    const line = this.text.slice(0, this.text.indexOf("\n"));
    this.text = this.text.slice(line.length + 1);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(new Uint8Array([...line].map(c => c.charCodeAt(0))));
  }

  close(): void {
    const fd = this.fd;
    this.fd = null;
    fd?.[Symbol.dispose]();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

export function listenAt(path: string): Descriptor | null {
  const opened = sys.socket(1, 0o4001);
  if (typeof opened === "number") return null;
  using first = opened;
  const isBound = atPath(path, address => sys.bind(first, address.bytes)) >= 0 && sys.listen(first, 64) >= 0;
  const fd = isBound ? sys.duplicate(first.number, 1030, 3) : -1;
  return typeof fd === "number" ? null : fd;
}

/** In ms. Those who have left are replaced when there is one. */
const PAUSE = 40;

/** With DOUGH_POLITE, this process and its copies only get what others leave of the processors. */
export function standBack(): void {
  if (getenv("DOUGH_POLITE") === undefined) return;
  sys.setPriority(0, 0, 19);
  sys.schedule(0, 5, new Int32Array(1));
}

/** How copies wait. */
export class Staff {
  constructor(
    readonly count: int = 1,
    /** What each does first */
    readonly prepare: (hasTime: () => boolean) => void = () => {},
    /** Given the processes that are serving: in how many milliseconds it wants to see them again */
    readonly lookAfter: (busy: i32[]) => i32 = () => 2147483647,
    readonly atFirst: int = count,
  ) {}
}

export function serveLines(path: string, lifeline: i32, serve: (to: Lines) => void, patience: i32 = -1): void {
  using fd = listenAt(path);
  if (fd !== null) serveFrom(fd, lifeline, patience, serve);
}

function waitFor(fd: Descriptor, there: Lines, serve: (to: Lines) => void, staff: Staff): void {
  const awaited = new Int32Array([fd.number, 1, there.number, 1]);
  staff.prepare(() => sys.pollNumbers(awaited, 0) === 0);
  while (awaited[3] >> 16 === 0) {
    const accepted = sys.pollNumbers(awaited, -1) <= 0 || awaited[1] >> 16 === 0 ? -1 : sys.accept(fd, new Uint8Array(0), 0);
    if (typeof accepted === "number") continue;
    brief(() => there.send(""));
    return serve(new Lines(accepted));
  }
}

function hasLeft(who: Lines): boolean {
  const has = sys.pollNumbers(new Int32Array([who.number, 0]), 0) > 0;
  if (has) who.close();
  return has;
}

/**
 * Each connection is served by a copy of the process, which has been made ahead of time. The system may give each session the same share of
 * a processor, so they are all of one. It ends when `lifeline` is closed,
 * or when nobody is being served and nobody has come for `patience` milliseconds.
 */
export function serveFrom(fd: Descriptor, lifeline: i32, patience: i32, serve: (to: Lines) => void, staff: Staff = new Staff()): void {
  let waiting: Lines[] = [], busy: Lines[] = [];
  const numbers = new Map<Lines, i32>();
  let wanted = staff.atFirst;
  for (let isWanted = true; isWanted; ) {
    busy = busy.filter(each => !(hasLeft(each) && numbers.delete(each)));
    const soon = busy.length === 0 ? 2147483647 : staff.lookAfter(busy.map<i32>(each => numbers.get(each)!));
    while (sys.waitForNumber(-1, new Int32Array(1), 1, new BigInt64Array(18)) > 0);
    while (isWanted && waiting.length < wanted) {
      const ends = socketPair(1);
      isWanted = typeof ends !== "number";
      if (typeof ends === "number") break;
      const [one, other] = ends;
      using there = new Lines(other);
      waiting.push(new Lines(one));
      const wait = (): void => {
        for (const here of [...waiting, ...busy]) here.close();
        waitFor(fd, there, serve, staff);
      };
      numbers.set(waiting[waiting.length - 1], apart(0, wait));
    }
    const awaited = new Int32Array([lifeline, 1, ...waiting.flatMap(here => [here.number, 1])]);
    let count = -1;
    const isFull = waiting.length >= staff.count;
    while (isWanted && count < 0) count = sys.pollNumbers(awaited, !isFull ? PAUSE : patience < 0 ? patience : Math.min(patience, soon));
    wanted = count === 0 ? staff.count : 1;
    isWanted &&= (count > 0 || !isFull || busy.length > 0) && awaited[1] >> 16 === 0;
    busy.push(...waiting.filter((_, i) => awaited[2 * i + 3] >> 16 !== 0));
    waiting = waiting.filter(here => !busy.includes(here));
  }
  for (const here of [...waiting, ...busy]) here.close();
}
