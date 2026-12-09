// From IO.rs, IOReader.rs and IOWriter.rs
import { Descriptor, drainMicrotasks, sys } from "dough";
import * as calls from "../../sys/calls.ts";
import { leave, roomFor } from "../../sys/rooms.ts";
import { Ready, soon, Task, Watched } from "../../net/poller.ts";
import { needRoomFor, NOTHING, Vec8 } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { E, S, stat } from "./paths.ts";

/** Whoever starts something catches what it throws. */
export function goOn(): void {
  try {
    drainMicrotasks();
  } catch {
    unreachable();
  }
}

/** A type of its own: among all functions of type `() => void` some throw. */
type Waker = (by: Task | Watched) => void;

class Wake extends Task {
  constructor(private readonly wake: Waker) {
    super();
  }

  run(): void {
    this.wake(this);
    goOn();
  }
}

export function nextTurn(): Promise<void> {
  return new Promise<void>(resolve => soon(new Wake(() => resolve()), null));
}

/** An interpreter whose owner has stopped still runs to its end, where it closes them. */
export class Awaited extends Watched {
  private waiting: Waker[] = [];

  constructor(fd: Own<Descriptor>) {
    super(fd);
    this.giveTo(null);
  }

  ready(): void {
    const all = this.waiting;
    this.waiting = [];
    for (const wake of all) wake(this);
    goOn();
  }

  /** The number of the error, or 0 */
  expect(events: Ready): int {
    return 0 - this.want(events | Ready.Once);
  }

  /** The same. The kernel does not watch what never makes anybody wait. */
  protected until(events: Ready): Promise<int> {
    return new Promise<int>(resolve => {
      const errno = this.expect(events);
      if (errno !== 0) resolve(errno === E.PERM ? 0 : errno);
      else this.waiting.push(() => resolve(0));
    });
  }

  get number(): i32 {
    return this.descriptor()?.number ?? -1;
  }

  close(): void {
    this.dispose();
  }
}

export const enum FileKind {
  Plain,
  Pollable,
  Socket,
}

const DO_NOT_WAIT = 0x40;
const PIPE_BUF = 4096;
const chunk = new Uint8Array(262144);

export class Captured {
  bytes = new Vec8();

  take(): Uint8Array {
    const all = this.bytes;
    this.bytes = new Vec8();
    return all.exactly();
  }
}

const ROOM = 1 << 20;

/** What is read without a look at it, and wanted in one piece */
export class Rooms {
  private readonly full: Uint8Array[] = [];
  private last: Uint8Array = new Uint8Array(0);
  private used: usize = 0;
  total: usize = 0;

  fill(fd: Descriptor, isSocket: boolean): int {
    if (this.used === this.last.length) {
      needRoomFor(this.total + ROOM);
      this.turn(roomFor(ROOM));
    }
    const rest = this.last.subarray(this.used), n = isSocket ? sys.receive(fd, rest, DO_NOT_WAIT) : calls.read(fd, rest);
    this.used += Math.max(n, 0);
    this.total += Math.max(n, 0);
    return n;
  }

  private turn(next: Own<Uint8Array>): void {
    const last = this.last;
    this.last = next;
    this.used = 0;
    this.full.push(last);
  }

  moveTo(all: Vec8): void {
    for (const room of this.full) all.add(room);
    all.add(this.last.subarray(0, this.used));
    this.turn(new Uint8Array(0));
    for (let room = this.full.pop(); room !== undefined; room = this.full.pop()) leave(room);
  }
}

/** Programs count on it. */
export function letBlock(number: i32): void {
  const copy = calls.duplicate(number, 1030, 3);
  if (typeof copy === "number") return;
  using fd = copy;
  const flags = sys.getFlags(fd, 3);
  if (flags >= 0 && (flags & 0o4000) !== 0) sys.setFlags(fd, 4, flags & 0o2000);
}

export class File extends Awaited {
  private failure = 0;
  private isWriting = false;
  private readonly queue: (() => void)[] = [];

  constructor(
    fd: Own<Descriptor>,
    private known: FileKind | null,
  ) {
    super(fd);
  }

  static of(fd: Own<Descriptor>): File {
    return new File(fd, null);
  }

  private get kind(): FileKind {
    if (this.known !== null) return this.known;
    const fd = this.descriptor();
    const about = fd === null ? -1 : stat(fd);
    if (typeof about === "number") return (this.known = FileKind.Plain);
    return (this.known = about.is(S.IFSOCK) ? FileKind.Socket : about.is(S.IFREG) ? FileKind.Plain : FileKind.Pollable);
  }

  private writeSome(bytes: Uint8Array): int {
    const fd = this.descriptor();
    if (fd === null) return -9;
    if (this.kind === FileKind.Socket) return sys.send(fd, bytes, DO_NOT_WAIT);
    if (this.kind === FileKind.Plain) return calls.write(fd, bytes);
    const n = calls.writeWithoutWaiting(fd, bytes, -1, 0, 8);
    return n === -E.NOTSUP || n === -E.NOSYS ? calls.write(fd, bytes.subarray(0, PIPE_BUF)) : n;
  }

  /** The number of the error, or 0. What has been written is added to `captured`. */
  async write(bytes: Bytes, captured: Captured | null): Promise<int> {
    if (this.failure !== 0 || bytes.length === 0) return this.failure;
    if (this.isWriting) await new Promise<void>(resolve => void this.queue.push(() => resolve()));
    this.isWriting = true;
    for (let at = 0; at < bytes.length && this.failure === 0;) {
      const errno = this.kind === FileKind.Plain ? 0 : await this.until(Ready.ToWrite);
      const n = errno !== 0 ? 0 - errno : this.writeSome(bytes.subarray(at));
      if (n === -E.AGAIN && this.kind === FileKind.Plain) this.known = FileKind.Pollable;
      if (n === -E.AGAIN) continue;
      if (n < 0) this.failure = 0 - n;
      else {
        captured?.bytes.add(bytes.subarray(at, at + n));
        at += n;
      }
    }
    const next = this.queue.shift();
    this.isWriting = next !== undefined;
    next?.();
    return this.failure;
  }

  /** A socket that is closed sends SIGPIPE only to a writer that is not waiting for room. */
  discardInput(): void {
    for (let i = 0; i < 64 && this.readSome() > 0; i++);
  }

  private readSome(into: Rooms | null = null): int {
    const fd = this.descriptor(), isSocket = this.kind === FileKind.Socket;
    if (fd === null) return -9;
    return into !== null ? into.fill(fd, isSocket) : isSocket ? sys.receive(fd, chunk, DO_NOT_WAIT) : calls.read(fd, chunk);
  }

  /** Nothing at the end, and the number of the error if there is one. With `into` it is all there, up to the end. */
  async read(into: Rooms | null = null): Promise<Bytes | int> {
    for (;;) {
      const before = this.kind === FileKind.Pollable ? await this.until(Ready.ToRead) : 0;
      if (before !== 0) return before;
      const n = this.readSome(into);
      if (n > 0 && into !== null) continue;
      if (n >= 0) return chunk.slice(0, n);
      if (n !== -E.AGAIN) return 0 - n;
      const after = this.kind === FileKind.Pollable ? 0 : await this.until(Ready.ToRead);
      if (after !== 0) return after;
    }
  }
}

export const enum ForeignKind {
  Buffer,
  Blob,
  Response,
}

/** An object of the script that is redirected from or to. */
export abstract class Foreign {
  constructor(
    readonly kind: ForeignKind,
    /** -1 unless it stands for a descriptor */
    readonly fd: i32,
    /** Empty unless it stands for a file that has one */
    readonly path: string,
  ) {}

  abstract contents(): Bytes;
  /** How many of them fit */
  abstract store(at: usize, bytes: Uint8Array): usize;

  /** When the command has ended */
  abstract release(): void;

  get isFile(): boolean {
    return this.fd >= 0 || this.path !== "";
  }
}

export class Out {
  private stored: usize = 0;

  constructor(
    readonly file: File | null,
    readonly captured: Captured | null,
    private readonly buffer: Foreign | null = null,
  ) {}

  writeToMemory(bytes: Uint8Array): int {
    if (this.buffer === null) return (this.captured?.bytes.add(bytes), 0);
    const n = this.buffer.store(this.stored, bytes);
    this.stored += n;
    return n === 0 ? E.NOSPC : 0;
  }

  /** Whether that is all there is to do with it */
  keeps(text: string): boolean {
    if (this.file !== null || this.buffer !== null) return false;
    this.captured?.bytes.addText(text);
    return true;
  }

  /** Only a file can fail. */
  async write(bytes: Bytes): Promise<int> {
    if (this.file !== null) return await this.file.write(bytes, this.captured);
    this.writeToMemory(bytes);
    return 0;
  }
}

export class IO implements Value {
  constructor(
    readonly stdin: File | null,
    readonly stdout: Out,
    readonly stderr: Out,
    /** Where there is no file */
    readonly input: Bytes = NOTHING,
  ) {}
}
