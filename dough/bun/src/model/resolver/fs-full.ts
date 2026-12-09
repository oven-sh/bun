"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isAsciiUpper, isSame, lower } from "../../../rust/bytes.ts";
import { caught, failureOf, unfailing } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { copyLowercaseIfNeeded } from "../../bun-core/string/immutable.ts";
import { FD_INVALID, type Fd, FileKind, MAX_PATH_BYTES, fdCwd, kindFromMode } from "../../bun-core/util.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { ThrownI32 } from "../../common/records.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { INTERNED_EMPTY } from "../../ptr/index.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { Entry, EntryCache, EntryKind, EntryLookup, FilenameStoreAppender, dirEntryAddEntryWithStore, joinDirEntry } from "../../resolver/fs.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { type IteratorResult, close, iterateDir, openDirForIteration } from "../../sys/index.ts";
import { Mutex } from "../../threading/mutex.ts";
import { lstat } from "../sys/linux-syscall.ts";

const FILE: u8 = 0;

const DIRECTORY: u8 = 1;

const UNKNOWN: u8 = 2;

const TAKEN: u8 = 3;

const MOST_SEARCHES: u8 = 12;

const READ: u8 = 0;

const UNREAD: u8 = 1;

const READ_LATE: u8 = 2;

const ENOENT: i32 = 2;

function kindOf(kind: FileKind): u8 {
  "use inline";
  switch (kind) {
    case FileKind.File:
      return FILE;
    case FileKind.Directory:
      return DIRECTORY;
    case FileKind.SymLink:
    case FileKind.Unknown:
      return UNKNOWN;
    default:
      return TAKEN;
  }
}

/** Of most directories on the way to a file, only a few names are ever asked for. */
export class DirEntry implements Value {
  constructor(
    public dir: Bytes,
    public fd: Fd,
    public generation: u16,
    readonly data: Inline<Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>>>,
    /** The kind, the length of the name, and the name of what may not be in `data` yet */
    readonly waiting: Inline<Pinned<Buf>>,
    public searches: u8,
    public listing: u8,
  ) {}

  become(this: Pinned<DirEntry>, other: DirEntry): void {
    this.dir = other.dir;
    this.fd = other.fd;
    this.generation = other.generation;
    this.data.become(other.data);
    this.waiting.become(other.waiting);
    this.searches = other.searches;
    this.listing = other.listing;
  }

  moved(): DirEntry {
    return new DirEntry(this.dir, this.fd, this.generation, this.data.moved(), this.waiting.moved(), this.searches, this.listing);
  }

  static init(dir: Bytes, generation: u16): DirEntry {
    "use inline";
    return new DirEntry(
      dir,
      FD_INVALID,
      generation,
      /* data */ StringHashMap.default2(OfBytes3),
      /* waiting */ new Buf(),
      /* searches */ 0,
      READ,
    );
  }

  addEntryWithStoreWhenAsked(
    this: Pinned<DirEntry>,
    before: Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>> | null,
    entry: Pinned<IteratorResult>,
    store: Pinned<FilenameStoreAppender>,
  ): Pinned<Entry> | null {
    const name = entry.name;
    if (before !== null || name.length > 255) return dirEntryAddEntryWithStore(this, before, entry, store);
    const kind = kindOf(entry.kind);
    if (kind === TAKEN) return null;
    this.waiting.push(kind);
    this.waiting.push(name.length & 255);
    this.waiting.add(name);
    return null;
  }

  /** A long one is read when it has to be. */
  leaveUnread(this: Pinned<DirEntry>): void {
    this.waiting.become(new Buf());
    this.listing = UNREAD;
  }

  /** `get` for who passes through. What has not been read is asked for the name as it is written. */
  glance(this: Pinned<DirEntry>, name: Bytes): EntryLookup | null {
    if (this.listing !== UNREAD) return this.get(name);
    if (name.length <= 2 && name.every(x => x === 46)) return null;
    using room = pinned(pathBufferPoolGet());
    const lower = copyLowercaseIfNeeded(name, room.buf);
    if (!this.data.inner.containsKeyBytes(lower)) {
      const path = joinDirEntry(this.dir, name);
      if (path === null) return null;
      const found = lstat(path.asSlice());
      if (found instanceof ThrownI32) return found.error === ENOENT ? null : this.getComptimeQuery(lower);
      const kind = kindOf(kindFromMode(found.stMode));
      if (kind === TAKEN) return null;
      this.add(name, kind);
    }
    return new EntryLookup(this.data.inner.get(lower)!);
  }

  read(this: Pinned<DirEntry>): void {
    "use noinline";
    const dir = caught(() => openDirForIteration(fdCwd(), this.dir), ThrownSysErrorError);
    if (dir instanceof ThrownSysErrorError) return;
    this.listing = READ_LATE;
    const iterator = pinned(iterateDir(dir as i32));
    const store = pinned(FilenameStoreAppender.new());
    for (;;) {
      const entry = caught(() => iterator.next(), ThrownSysErrorError);
      if (entry instanceof ThrownSysErrorError || entry === null) break;
      unfailing(() => this.addEntryWithStoreWhenAsked(null, entry, store), ThrownResolverErrorError);
    }
    failureOf(() => close(dir as i32), ThrownSysErrorError);
  }

  get(this: Pinned<DirEntry>, query: Bytes): EntryLookup | null {
    "use inline";
    if (query.length === 0 || query.length > MAX_PATH_BYTES) return null;
    using room = pinned(pathBufferPoolGet());
    return this.getComptimeQuery(copyLowercaseIfNeeded(query, room.buf));
  }

  getComptimeQuery(this: Pinned<DirEntry>, lower: Bytes): EntryLookup | null {
    const entry = this.with(lower).inner.get(lower);
    if (entry === null) return null;
    return new EntryLookup(entry);
  }

  hasComptimeQuery(this: Pinned<DirEntry>, lower: Bytes): boolean {
    return this.with(lower).inner.containsKeyBytes(lower);
  }

  with(this: Pinned<DirEntry>, lower: Bytes): Pinned<StringHashMap<Pinned<Entry>, Vec<Pinned<Entry>>, typeof OfBytes3>> {
    "use inline";
    if (this.waiting.length !== 0 || this.listing === UNREAD) this.take(lower, lower.length);
    return this.data;
  }

  /** For whoever looks at `data` */
  filled(this: Pinned<DirEntry>): Pinned<DirEntry> {
    "use inline";
    if (this.waiting.length !== 0 || this.listing === UNREAD) this.take(null, 0);
    return this;
  }

  filledForDotenv(this: Pinned<DirEntry>): Pinned<DirEntry> {
    "use inline";
    this.take(letters(".env"), 255);
    return this;
  }

  /** `only`: those that begin so */
  take(this: Pinned<DirEntry>, only: Bytes | null, longest: usize): void {
    "use noinline";
    if (this.listing === UNREAD) this.read();
    this.searches = (this.searches + 1) & 255;
    const only2 = only !== null && this.searches <= MOST_SEARCHES ? only : null;
    const waiting = this.waiting.bytes();
    let at: usize = 0;
    while (at + 2 <= waiting.length) {
      const end = at + 2 + waiting[at + 1];
      const name = waiting.subarray(at + 2, end);
      const fits = (it: Bytes): boolean =>
        name.length >= it.length && name.length <= longest && eqIgnoreAsciiCase(it, name.subarray(0, it.length));
      if ((only2 === null || fits(only2)) && waiting[at] !== TAKEN) {
        const old = waiting[at];
        waiting[at] = TAKEN;
        this.add(name, old);
      }
      at = end;
    }
    if (only2 === null) this.waiting.become(new Buf());
  }

  add(this: Pinned<DirEntry>, name: Bytes, kind: u8): void {
    let lower2: Bytes;
    if (name.some(x => isAsciiUpper(x))) {
      const buffer = pinned(mappedBytes(name, lower));
      lower2 = buffer.bytes();
    } else {
      lower2 = name;
    }
    if (this.listing === READ_LATE) {
      const seen = this.data.inner.get(lower2);
      if (seen !== null && isSame(seen.base(), name)) return;
    }
    const entry = pinned(
      new Entry(
        new EntryCache(INTERNED_EMPTY, FD_INVALID, kind === DIRECTORY ? EntryKind.Dir : EntryKind.File),
        this.dir,
        /* base_ */ name,
        lower2,
        Mutex.new().moved(),
        /* needStat */ kind === UNKNOWN,
        /* absPath */ null,
      ),
    );
    this.data.putStaticKeyHashed(this.data.hashKey(lower2), lower2, entry);
  }
}
