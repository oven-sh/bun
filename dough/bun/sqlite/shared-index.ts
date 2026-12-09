"use dough";
import { Descriptor, i64, int, load32, Path } from "dough";
import * as sys from "../sys/calls.ts";
import { sameLength } from "../simd/scan.ts";
import { Rc } from "./codes.ts";
import type { Pointer, Self } from "./library.ts";
import { isTaken, Lock, lockOfOthers, readAll, setLock, writeAll } from "./locks.ts";

const IS_INITIALIZED = 12;
const HEADER = 48;
const MARKS = 100;
const SHARED_PART = 136;
const HASHES = 16384;
const REGION = 32768;
const FIRST_READER = 3;
const FIRST_LOCK = 120;
const IN_USE = 128;
const status = new BigInt64Array(18);
const fresh = new Uint8Array(SHARED_PART);

class Region {
  constructor(
    readonly at: Pointer,
    /** What the file had when both were last compared. */
    readonly known: Uint8Array,
  ) {}
}

/**
 * The index of the write-ahead log. Elsewhere all connections map the file into their memory. Here each has a copy, which is brought
 * into line wherever SQLite asks for a lock or a barrier: it may not count on seeing what others write, or being seen, at any other time.
 */
export class SharedIndex {
  private readonly regions: Region[] = [];
  private isAttached = false;
  private writes = false;
  /** A bit for each lock. */
  private held: i32 = 0;
  private wasRefused = false;
  /** The last barrier has changed the header, of which SQLite had read the first copy. */
  private hasMisled = false;

  private constructor(
    private fd: Descriptor | null,
    private readonly path: Path,
    private readonly isReadOnly: boolean,
  ) {}

  static open(path: Own<Path>, mode: u32): SharedIndex | null {
    const both = sys.open(-100, path, 0o400102, mode);
    if (both instanceof Descriptor) return new SharedIndex(both, path, false);
    const reads = sys.open(-100, path, 0o400000, mode);
    return reads instanceof Descriptor ? new SharedIndex(reads, path, true) : null;
  }

  /** The first to come cannot trust what it finds. */
  private attach(fd: Descriptor): Rc {
    const others = lockOfOthers(fd, IN_USE, 1);
    if (others < 0) return Rc.Lock;
    if (others === Lock.Write) return Rc.Busy;
    if (others === Lock.None) {
      if (this.isReadOnly) return Rc.ReadOnlyCantInit;
      if (setLock(fd, Lock.Write, IN_USE, 1) < 0) return Rc.Busy;
      if (sys.resize(fd, 3) < 0) return Rc.IndexOpen;
    }
    this.isAttached = setLock(fd, Lock.Read, IN_USE, 1) === 0;
    return this.isAttached ? Rc.Ok : Rc.Busy;
  }

  map(m: Self, region: i32, size: i32, extends_: boolean, result: Pointer): Rc {
    m.set32(result, 0);
    if (region < 0 || region > 16384 || size !== REGION) return Rc.IndexSize;
    const rc = this.isAttached ? Rc.Ok : this.attach(this.fd!);
    if (rc !== Rc.Ok) return rc;
    while (this.regions.length <= region) {
      const start = this.regions.length * size;
      if (sys.describe(this.fd!, status) < 0) return Rc.IndexSize;
      const missing = i64(start + size) - status[6];
      if (missing > 0n && !extends_) break;
      const zeros = new Uint8Array(missing > 0n ? Math.min(int(missing), size) : 0);
      if (writeAll(this.fd!, zeros, start + size - zeros.length) !== zeros.length) return Rc.IndexSize;
      const at = m.malloc(size);
      if (at === 0) return Rc.NoMemory;
      const known = new Uint8Array(size);
      readAll(this.fd!, known, start);
      m.bytes(at, size).set(known);
      this.regions.push(new Region(at, known));
    }
    if (region < this.regions.length) m.set32(result, this.regions[region].at);
    return this.isReadOnly ? Rc.ReadOnly : Rc.Ok;
  }

  private write(fd: Descriptor, i: int, mine: Uint8Array, from: usize, to: usize): void {
    writeAll(fd, mine.subarray(from, to), i * REGION + from);
    this.regions[i].known.set(mine.subarray(from, to), from);
  }

  /** In one piece, for what nobody else writes meanwhile. */
  private writeChanges(fd: Descriptor, i: int, mine: Uint8Array, from: usize, to: usize): void {
    const known = this.regions[i].known;
    const first = from + sameLength(mine.subarray(from, to), known.subarray(from, to));
    let end = first;
    for (let at = first; at < to; at = end + sameLength(mine.subarray(end, to), known.subarray(end, to))) end = Math.min(at + 64, to);
    if (end > first) this.write(fd, i, mine, first, end);
  }

  /** `isAll`: also what belongs to the one that writes the log. */
  private publish(m: Self, fd: Descriptor, isAll: boolean): void {
    if (this.isReadOnly || this.regions.length === 0) return;
    for (let i = 0; isAll && i < this.regions.length; i++) {
      const mine = m.bytes(this.regions[i].at, REGION);
      this.writeChanges(fd, i, mine, i === 0 ? SHARED_PART : 0, HASHES);
      this.writeChanges(fd, i, mine, HASHES, REGION);
    }
    const mine = m.bytes(this.regions[0].at, REGION);
    if (isAll) this.writeChanges(fd, 0, mine, 0, 2 * HEADER);
    for (let at = 2 * HEADER; at < SHARED_PART; at += 4) if (load32(mine, at) !== load32(this.regions[0].known, at)) this.write(fd, 0, mine, at, at + 4);
  }

  private refresh(m: Self, fd: Descriptor): void {
    if (this.regions.length === 0 || readAll(fd, fresh, 0) < SHARED_PART) return;
    const first = this.regions[0];
    const same = sameLength(fresh, first.known);
    if (same === SHARED_PART) return;
    this.hasMisled = same < HEADER;
    const isAll = same < 2 * HEADER;
    first.known.set(fresh);
    m.bytes(first.at, SHARED_PART).set(fresh);
    for (let i = 0; isAll && i < this.regions.length; i++) {
      const { at, known } = this.regions[i];
      const from: usize = i === 0 ? SHARED_PART : 0;
      readAll(fd, known.subarray(from), i * REGION + from);
      m.bytes(at, REGION).set(known);
    }
  }

  /** `isAlone` if nobody else can have the database open, in which case SQLite writes without a lock. */
  lock(m: Self, first: i32, count: i32, unlocks: boolean, isShared: boolean, isAlone: boolean): Rc {
    const fd = this.fd!;
    const wasMisled = this.hasMisled;
    this.hasMisled = false;
    if (first < 0 || count < 1 || first + count > 8) return Rc.IndexLock;
    if (wasMisled && first === 0 && !unlocks) return Rc.Busy;
    this.publish(m, fd, this.writes || isAlone);
    const result = setLock(fd, unlocks ? Lock.None : isShared ? Lock.Read : Lock.Write, FIRST_LOCK + first, count);
    this.wasRefused ||= result < 0;
    if (result < 0) return isTaken(result) ? Rc.Busy : Rc.IndexLock;
    const isOfMark = first > FIRST_READER && count === 1;
    if (!unlocks && !isShared && isOfMark) this.regions.at(0)?.known.fill(0xfe, MARKS + (first - FIRST_READER) * 4, MARKS + (first - FIRST_READER + 1) * 4);
    else if (!unlocks && !isShared) this.refresh(m, fd);
    if (first === 0 && !isShared) this.writes = !unlocks;
    const bits = ((1 << count) - 1) << first;
    this.held = unlocks ? this.held & ~bits : this.held | bits;
    this.hasMisled = false;
    return Rc.Ok;
  }

  /**
   * What the writer of the log does can wait until it gives up a lock. Who has no lock is about to read, and will look again when it has one:
   * until then the old header does, if it is whole and has not led to a lock that is taken.
   */
  barrier(m: Self, isAlone: boolean): void {
    this.hasMisled = false;
    const known = this.regions.at(0)?.known;
    const isWhole = known !== undefined && known[IS_INITIALIZED] !== 0 && sameLength(known, known.subarray(HEADER)) >= HEADER;
    if (isAlone || this.writes || (this.held === 0 && isWhole && !this.wasRefused && !this.isReadOnly)) return;
    this.wasRefused = false;
    this.publish(m, this.fd!, false);
    this.refresh(m, this.fd!);
  }

  hasReaders(): boolean {
    return lockOfOthers(this.fd!, FIRST_LOCK + FIRST_READER, 5) !== Lock.None;
  }

  unmap(m: Self, deletes: boolean): void {
    if (deletes) sys.unlink(-100, this.path, 0);
    else this.publish(m, this.fd!, true);
    for (let i = 0; i < this.regions.length; i++) m.free(this.regions[i].at);
    this.close();
  }

  close(): void {
    const fd = this.fd;
    this.fd = null;
    fd?.[Symbol.dispose]();
  }
}
