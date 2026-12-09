"use dough";
import { Descriptor, getenv, i64, int, Path, sys } from "dough";
import * as calls from "../sys/calls.ts";
import { Rc } from "./codes.ts";
import type { Pointer, Self } from "./library.ts";
import { isTaken, Lock, lockOfOthers, readAll, setLock, writeAll } from "./locks.ts";
import { SharedIndex } from "./shared-index.ts";

const enum Open {
  ReadOnly = 1,
  ReadWrite = 2,
  Create = 4,
  DeleteOnClose = 8,
  Exclusive = 0x10,
  MainJournal = 0x800,
  SuperJournal = 0x4000,
  Wal = 0x80000,
}

export const enum Level {
  None,
  Shared,
  Reserved,
  Pending,
  Exclusive,
}

const enum Control {
  LockState = 1,
  LastErrno = 4,
  SizeHint = 5,
  ChunkSize = 6,
  PersistWal = 10,
  VfsName = 12,
  PowersafeOverwrite = 13,
  TempFileName = 16,
  MmapSize = 18,
  HasMoved = 20,
  ExternalReader = 40,
}

const PENDING = 0x40000000;
const RESERVED = PENDING + 1;
const SHARED = PENDING + 2;
const SHARED_SIZE = 510;
const HERE = -100;
const status = new BigInt64Array(18);
const encoder = new TextEncoder();

function pathOf(name: string): Path {
  return Path.of(name) ?? Path.of("")!;
}

function kindDescribed(): u32 {
  return int(status[3] & 0o170000n);
}

function temporaryName(): string {
  const candidates = [getenv("SQLITE_TMPDIR"), getenv("TMPDIR"), "/var/tmp", "/usr/tmp", "/tmp"];
  const directory = candidates.find(d => d !== undefined && calls.access(HERE, pathOf(d + "/."), 3) === 0) ?? ".";
  const random = new Uint8Array(8);
  sys.random(random, 1);
  return directory + "/etilqs_" + [...random].map(b => b.toString(16).padStart(2, "0")).join("");
}

function syncDirectoryOf(name: string): void {
  const directory = calls.open(HERE, pathOf(name.slice(0, name.lastIndexOf("/")) || "/"), 0, 0);
  if (!(directory instanceof Descriptor)) return;
  calls.flush(directory);
  directory[Symbol.dispose]();
}

/** A journal is like its database. */
function modeFor(name: string, flags: i32): u32 {
  if ((flags & Open.DeleteOnClose) !== 0) return 0o600;
  if ((flags & (Open.Wal | Open.MainJournal)) === 0) return 0o644;
  return calls.describePath(HERE, pathOf(name.slice(0, name.lastIndexOf("-"))), status, 0) < 0 ? 0o644 : int(status[3] & 0o777n);
}

export class File {
  private level = Level.None;
  private lastError: int = 0;
  private chunk: i32 = 0;
  private keepsWal = false;
  private isPowersafe = true;
  index: SharedIndex | null = null;

  private constructor(
    private fd: Descriptor | null,
    private readonly name: string,
    readonly flags: i32,
    private isNewJournal: boolean,
  ) {}

  /** `given` is empty for a temporary file. */
  static open(given: string, flags: i32): File | Rc {
    const name = given === "" ? temporaryName() : given;
    const path = pathOf(name);
    const creates = (flags & Open.Create) !== 0;
    const isNewJournal = creates && (flags & (Open.MainJournal | Open.SuperJournal | Open.Wal)) !== 0;
    const how = ((flags & Open.ReadWrite) !== 0 ? 2 : 0) | (creates ? 0o100 : 0) | ((flags & Open.Exclusive) !== 0 ? 0o200 : 0) | 0o400000;
    const fd = calls.open(HERE, path, how, modeFor(name, flags));
    if (fd instanceof Descriptor) {
      const file = new File(fd, name, flags, isNewJournal);
      if ((flags & Open.DeleteOnClose) !== 0) calls.unlink(HERE, path, 0);
      return file;
    }
    if (isNewJournal && fd === -13 && calls.access(HERE, path, 0) < 0) return Rc.ReadOnlyDirectory;
    if (fd === -21 || (flags & Open.ReadWrite) === 0) return Rc.CantOpen;
    const reads = calls.open(HERE, path, 0o400000, 0);
    return reads instanceof Descriptor ? new File(reads, name, (flags & ~(Open.ReadWrite | Open.Create)) | Open.ReadOnly, false) : Rc.CantOpen;
  }

  private failed(result: int, rc: Rc): Rc {
    this.lastError = 0 - result;
    return rc;
  }

  close(): void {
    const fd = this.fd;
    this.fd = null;
    fd?.[Symbol.dispose]();
    this.index?.close();
    this.index = null;
  }

  read(into: Uint8Array, at: int): Rc {
    const count = readAll(this.fd!, into, at);
    if (count === into.length) return Rc.Ok;
    if (count < 0) return this.failed(count, Rc.Read);
    into.fill(0, count);
    return Rc.ShortRead;
  }

  write(from: Uint8Array, at: int): Rc {
    const count = writeAll(this.fd!, from, at);
    return count === from.length ? Rc.Ok : count >= 0 || count === -28 ? Rc.Full : this.failed(count, Rc.Write);
  }

  private inChunks(size: int): int {
    return this.chunk > 0 ? 0 + Math.trunc((size + this.chunk - 1) / this.chunk) * this.chunk : size;
  }

  truncate(size: int): Rc {
    const result = calls.resize(this.fd!, this.inChunks(size));
    return result < 0 ? this.failed(result, Rc.Truncate) : Rc.Ok;
  }

  sync(): Rc {
    const result = calls.flush(this.fd!);
    if (result < 0) return this.failed(result, Rc.Sync);
    if (this.isNewJournal) syncDirectoryOf(this.name);
    this.isNewJournal = false;
    return Rc.Ok;
  }

  /** Negative if it is not known. */
  size(): i64 {
    const result = calls.describe(this.fd!, status);
    if (result < 0) this.failed(result, Rc.Stat);
    return result < 0 ? -1n : status[6] === 1n ? 0n : status[6];
  }

  private refused(result: int): Rc {
    return isTaken(result) ? Rc.Busy : this.failed(result, result === -1 ? Rc.Permission : Rc.Lock);
  }

  lock(level: Level): Rc {
    if (this.level >= level) return Rc.Ok;
    const fd = this.fd!;
    if (level === Level.Shared || (level === Level.Exclusive && this.level === Level.Reserved)) {
      const result = setLock(fd, level === Level.Shared ? Lock.Read : Lock.Write, PENDING, 1);
      if (result < 0) return this.refused(result);
      if (level === Level.Exclusive) this.level = Level.Pending;
    }
    const result =
      level === Level.Reserved ? setLock(fd, Lock.Write, RESERVED, 1) : setLock(fd, level === Level.Shared ? Lock.Read : Lock.Write, SHARED, SHARED_SIZE);
    if (level === Level.Shared) setLock(fd, Lock.None, PENDING, 1);
    if (result < 0) return this.refused(result);
    this.level = level;
    return Rc.Ok;
  }

  unlock(level: Level): Rc {
    if (this.level <= level) return Rc.Ok;
    const fd = this.fd!;
    if (level === Level.Shared && setLock(fd, Lock.Read, SHARED, SHARED_SIZE) < 0) return Rc.ReadLock;
    const result = level === Level.Shared ? setLock(fd, Lock.None, PENDING, 2) : setLock(fd, Lock.None, 0, 0);
    if (result < 0) return this.failed(result, Rc.Unlock);
    this.level = level;
    return Rc.Ok;
  }

  isReserved(m: Self, result: Pointer): Rc {
    const others = this.level > Level.Shared ? Lock.Write : lockOfOthers(this.fd!, RESERVED, 1);
    m.set32(result, others === Lock.Read || others === Lock.Write ? 1 : 0);
    return others < 0 ? this.failed(others, Rc.CheckReserved) : Rc.Ok;
  }

  private hasMoved(): boolean {
    if (calls.describe(this.fd!, status) < 0) return true;
    const own = status[1];
    return calls.describePath(HERE, pathOf(this.name), status, 0) < 0 || status[1] !== own;
  }

  /** A negative argument asks for it. */
  private setting(m: Self, argument: Pointer, now: boolean): boolean {
    const wanted = m.get32(argument);
    if (wanted < 0) m.set32(argument, now ? 1 : 0);
    return wanted < 0 ? now : wanted > 0;
  }

  control(m: Self, op: i32, argument: Pointer): Rc {
    if (op === Control.LockState) m.set32(argument, this.level);
    else if (op === Control.LastErrno) m.set32(argument, this.lastError | 0);
    else if (op === Control.ChunkSize) this.chunk = m.get32(argument);
    else if (op === Control.PersistWal) this.keepsWal = this.setting(m, argument, this.keepsWal);
    else if (op === Control.PowersafeOverwrite) this.isPowersafe = this.setting(m, argument, this.isPowersafe);
    else if (op === Control.VfsName) m.set32(argument, m.copyOf("unix"));
    else if (op === Control.TempFileName) m.set32(argument, m.copyOf(temporaryName()));
    else if (op === Control.MmapSize) m.set64(argument, 0n);
    else if (op === Control.HasMoved) m.set32(argument, this.hasMoved() ? 1 : 0);
    else if (op === Control.ExternalReader) m.set32(argument, this.index?.hasReaders() === true ? 1 : 0);
    else if (op === Control.SizeHint) return this.expect(positionOf(m.get64(argument)));
    else return Rc.NotFound;
    return Rc.Ok;
  }

  private expect(size: int): Rc {
    return this.chunk > 0 && i64(this.inChunks(size)) > this.size() ? this.truncate(size) : Rc.Ok;
  }

  traits(): i32 {
    return (this.isPowersafe ? 0x1000 : 0) | 0x8000;
  }

  get isAlone(): boolean {
    return this.level === Level.Exclusive;
  }

  openIndex(): SharedIndex | null {
    if (this.index === null && calls.describe(this.fd!, status) === 0) this.index = SharedIndex.open(pathOf(this.name + "-shm"), int(status[3] & 0o777n));
    return this.index;
  }
}

/** -1, which the system refuses, if it is none. */
export function positionOf(x: u64): int {
  return x < 0x4000000000000n ? int(x) : -1;
}

export function remove(name: string, syncs: boolean): Rc {
  const result = calls.unlink(HERE, pathOf(name), 0);
  if (result < 0) return result === -2 ? Rc.DeleteMissing : Rc.Delete;
  if (syncs) syncDirectoryOf(name);
  return Rc.Ok;
}

export function move(from: string, to: string): int {
  return calls.rename(HERE, pathOf(from), HERE, pathOf(to));
}

export function exists(name: string): boolean {
  return calls.describePath(HERE, pathOf(name), status, 0) === 0 && (kindDescribed() !== 0o100000 || status[6] > 0n);
}

export function isWritable(name: string): boolean {
  return calls.access(HERE, pathOf(name), 6) === 0;
}

/** Without links. What it names does not have to be there. */
export function resolve(name: string, into: Uint8Array): Rc {
  const rest = ((name.startsWith("/") ? "" : process.cwd() + "/") + name).split("/").reverse();
  const target = new Uint8Array(4096);
  let path = "";
  let links = 0;
  for (let part = rest.pop(); part !== undefined; part = rest.pop()) {
    if (part === "" || part === ".") continue;
    const above = path;
    path = part === ".." ? path.slice(0, Math.max(path.lastIndexOf("/"), 0)) : path + "/" + part;
    const length = part === ".." ? -22 : calls.readLink(HERE, pathOf(path), target);
    if (length === -22 || length === -2) continue;
    if (length <= 0 || ++links > 100) return Rc.CantOpen;
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(target.subarray(0, length));
    path = text.startsWith("/") ? "" : above;
    rest.push(...text.split("/").reverse());
  }
  const bytes = encoder.encode(path);
  if (bytes.length < 2 || bytes.length >= into.length) return Rc.CantOpen;
  into.set(bytes);
  into[bytes.length] = 0;
  return links > 0 ? Rc.OkSymlink : Rc.Ok;
}
