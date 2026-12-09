"use dough";
// The same, as it looks from here
import { hasRoomFor, i64, reserveSparsely, soft, weak } from "dough";
import { Coder, Mode } from "../lz/context.ts";
import { errand, Op, takeBytes } from "./errands.ts";
import type { Errand } from "./errands.ts";
import type { Visit } from "./guests.ts";
import { Client, findHost, runAt, waitAt } from "./pool.ts";
import type { Runner } from "./pool.ts";
import { Gathering, leave, Room, roomFor } from "./rooms.ts";

export const MOST_AHEAD = 1 << 17;
const MOST = 256;
const FEW = 16;
const all = weak<Abroad>(MOST);
const hosts: (Runner | null)[] = new Array<Runner | null>(MOST).fill(null);
/** What it has left with its host can lie there until the next one takes its place. */
const isSpent = new Uint8Array(MOST);
/** Of those that have nothing to do */
const unused = soft<Room>(MOST);
let used = 0;
/** By the first answer to the last one */
let areRoomsFilled = false;

const DECODERS = [Mode.Inflate, Mode.Gunzip, Mode.InflateRaw, Mode.Unzip, Mode.BrotliDecode, Mode.ZstdDecompress];
const staying = weak<Coder>(1);

/** Whether another thread may as well start anew, after so much has been read without a flush and so much written */
export function canBeRepeated(isEncoder: boolean, read: int, written: int): boolean {
  return isEncoder ? read <= 2 * MOST_AHEAD && written <= 10 : read <= 65536 && written <= 2 * MOST_AHEAD;
}

/** One at a time does long work on this thread. */
export function mayStay(coder: Coder): boolean {
  return (staying[0] ??= coder) === coder;
}

export function hasFinished(coder: Coder): void {
  if (staying[0] === coder) staying[0] = null;
}

class Parting extends Client {
  done(e: Own<Errand>): void {}
}

function part(guest: int): void {
  const host = hosts[guest];
  if (host === null) return;
  hosts[guest] = all[guest] = null;
  host.guests--;
  if (isSpent[guest] !== 0) return;
  const e = errand(Op.SendOff, "", "");
  e.count = guest;
  runAt(host, e, new Parting());
}

export abstract class Asking extends Client {
  constructor(private readonly by: Abroad) {
    super();
  }

  /** It is ready. */
  abstract heard(): void;

  done(e: Own<Errand>): void {
    this.by.hear(e);
    this.heard();
  }
}

export class Abroad extends Coder {
  private readonly settings: BigInt64Array;
  private readonly change: i32[] = [];
  private answer: Box<Visit> | null = null;
  private ahead: Uint8Array = new Uint8Array(0);
  private served: usize = 0;
  private steps: usize = 0;
  /** Of the input that the host has, as far as whoever writes knows */
  private left: int = 0;
  private flush: int = -1;
  private more: int = 0;
  private roomAside: int = 0;
  private hasJunk = false;
  private wasInFrame = false;
  putsAside = true;
  /** To begin with */
  dictionary: Uint8Array = new Uint8Array(0);
  pledged: int = -1;

  private constructor(
    private readonly guest: int,
    private readonly host: Runner,
    private readonly mode: Mode,
    settings: Int32Array,
    /** What passes for read */
    private readonly aside: Gathering,
    private seen: int,
  ) {
    super();
    const copy = new BigInt64Array(settings.length);
    for (let i = 0; i < settings.length; i++) copy[i] = i64(settings[i]);
    this.settings = copy;
  }

  /** It begins with what has been `read` here, and leaves out so much as has been `written`. Null if there is no room. */
  static of(mode: Mode, settings: Int32Array, read: Gathering, written: int): Abroad | null {
    for (let i = 0; i < used; i++) if (all[i] === null) part(i);
    const guest = hosts.indexOf(null), host = guest < 0 ? null : findHost();
    if (host === null) return null;
    host.guests++;
    hosts[guest] = host;
    used = Math.max(used, guest + 1);
    return (all[guest] = new Abroad(guest, host, mode, settings, read, written));
  }

  private onlyCopies(length: int, flush: int): boolean {
    return this.putsAside && flush === 0 && length > 0 && this.aside.length + length <= this.roomAside;
  }

  /** Whether `work` does not have to wait */
  isReady(length: int, flush: int): boolean {
    return this.answer !== null || this.onlyCopies(length, flush);
  }

  get isInFrame(): boolean {
    return this.wasInFrame || (this.answer !== null && this.mode === Mode.ZstdCompress);
  }

  setParameters(level: i32, strategy: i32): void {
    this.change.splice(0, 2, level, strategy);
  }

  private takeRoom(size: int): void {
    reserveSparsely(used > FEW && !areRoomsFilled);
    const room = size === 0 ? new Uint8Array(0) : roomFor(size);
    reserveSparsely(false);
    const spent = this.ahead;
    this.ahead = room;
    leave(spent);
  }

  private putRoomAside(): void {
    const nothing = new Uint8Array(0), room = this.ahead;
    this.ahead = nothing;
    unused[this.guest] = new Room(room);
  }

  private fetchRoom(): void {
    const room = unused[this.guest] ?? null;
    unused[this.guest] = null;
    if (room !== null) this.ahead = room.take();
  }

  private question(input: Uint8Array, room: int, next: int, flush: int): Errand {
    const e = errand(Op.Visit, "", "", this.mode), aside = this.aside;
    const goesOn = flush === this.flush && input.length === this.left && aside.length === 0;
    if (!hasRoomFor(aside.length + input.length + room)) throw new RangeError("Out of memory");
    const taken = aside.length;
    if (!goesOn) aside.append(input);
    const size = aside.length, given = goesOn ? null : aside.take();
    aside.isRegular = true;
    this.more = next === 0 || next > MOST_AHEAD ? 0 : Math.min(2 * Math.max(this.more, DECODERS.includes(this.mode) ? 4 : 1), Math.trunc(MOST_AHEAD / next));
    this.fetchRoom();
    if (this.ahead.length < room + this.more * next) this.takeRoom(room + (this.flush < 0 ? this.more * next : MOST_AHEAD));
    const nothing = new Uint8Array(0), lent = this.ahead;
    this.ahead = nothing;
    e.bytes = lent;
    if (this.flush < 0) e.facts = this.settings.slice();
    const change = this.change.splice(0), none = new Uint8Array(0), dictionary = this.dictionary;
    this.dictionary = none;
    e.visit = {
      guest: this.guest, begins: this.flush < 0, dictionary, pledged: this.pledged, change, input: given, size, taken, seen: this.seen,
      putsAside: this.putsAside, flush, room, next, more: this.more, ends: [], left: [], isFull: false, leavesJunk: false, isInFrame: false, isSpent: false,
      roomAside: 0, code: "", message: "", errno: 0,
    };
    isSpent[this.guest] = 0;
    this.seen = this.roomAside = 0;
    this.left = input.length;
    this.flush = flush;
    return e;
  }

  /** The next call is expected to have `next` bytes of room, if that is known. */
  ask(input: Uint8Array, room: int, next: int, flush: int, client: Asking): void {
    runAt(this.host, this.question(input, room, next, flush), client);
  }

  private keep(answer: Visit): void {
    const spent = answer.input;
    answer.input = null;
    if (spent !== null) leave(spent);
    if (all[this.guest] === this) isSpent[this.guest] = answer.isSpent ? 1 : 0;
  }

  hear(e: Errand): void {
    const answer = e.visit;
    e.visit = null;
    if (answer !== null) this.keep(answer);
    if (answer !== null && e.result < 0) [answer.code, answer.message, answer.errno] = ["Z_MEM_ERROR", "Out of memory", -4];
    if (answer?.begins === true) areRoomsFilled = 2 * (answer.ends.at(-1) ?? 0) > e.bytes.length;
    this.answer = answer;
    this.ahead = takeBytes(e);
    this.served = this.steps = 0;
  }

  work(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    this.read = this.written = 0;
    if (this.answer === null && this.onlyCopies(input.length, flush)) {
      this.aside.append(input);
      this.read = input.length;
      return true;
    }
    let unseen = this.answer === null ? 0 : Math.max(input.length - this.left, 0), isAsAsked = unseen === 0 && flush === this.flush;
    for (;;) {
      if (this.answer === null) {
        [unseen, isAsAsked] = [0, true];
        const e = waitAt(this.host, this.question(input.subarray(this.read), out.length - this.written, 0, flush));
        if (e === null) return this.lacksMemory();
        this.hear(e);
      }
      const answer = this.answer!, total = answer.ends.at(-1) ?? 0;
      const some = this.ahead.subarray(this.served, Math.min(total, this.served + out.length - this.written));
      out.set(some, this.written);
      this.served += some.length;
      this.written += some.length;
      while (this.steps < answer.ends.length && answer.ends[this.steps] <= this.served) this.left = Math.min(this.left, answer.left[this.steps++]);
      this.read = Math.max(input.length - unseen - this.left, 0);
      if (this.served < total || (answer.code !== "" && some.length > 0 && this.written === out.length)) return true;
      const { code, message, errno, isFull } = answer;
      this.roomAside = answer.roomAside;
      this.hasJunk = answer.leavesJunk;
      this.wasInFrame = answer.isInFrame;
      this.answer = null;
      if (!isFull) this.flush = 255;
      if (!isFull && !DECODERS.includes(this.mode)) this.putRoomAside();
      if (code !== "") return this.fail(message, errno, code);
      if ((!isFull && isAsAsked) || this.written === out.length) return true;
    }
  }

  proceed(input: Uint8Array, out: Uint8Array, flush: int): boolean {
    return this.work(input, out, flush);
  }

  leavesJunk(input: Uint8Array, isLast: boolean): boolean {
    return this.hasJunk;
  }

  free(): void {
    if (all[this.guest] !== this) return;
    part(this.guest);
    this.answer = null;
    this.fetchRoom();
    this.takeRoom(0);
    leave(this.aside.take());
  }
}
