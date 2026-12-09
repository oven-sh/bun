"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { Ptr } from "../../../../rust/pointers.ts";
import { blankAround } from "../../../../rust/records.ts";
import { Vec, filled, pinned } from "../../../../rust/vec.ts";
import { Ordered, copyOver, fixed } from "dough";
import { atomicU32Default } from "../../../common/answers.ts";
import type { Session } from "../../../sema/session.ts";
import type { IndexComponent, MapperRecord, SigData, TypeRecord } from "../../../sema/types.ts";
import {
  OWN,
  type Placeholder,
  Placeholders,
  atomicU32Add,
  atomicU32Get,
  atomicU32ISCHECKED,
  cellU32Add,
  cellU32Get,
  cellU32ISCHECKED,
} from "../../../sema/util/memory.ts";
import { Mutex, mutexGuardDrop } from "../../../threading/mutex.ts";
import { divCeil } from "../../../../rust/integers.ts";

class ToLenOfSegmented2<U, V> extends Ptr<u32> {
  constructor(private readonly it: Pinned<Segmented2<U, V>>) {
    super();
  }

  get(): u32 {
    return this.it.len;
  }

  set(x: u32): void {
    this.it.len = x;
  }
}

class Run<C> implements Value {
  constructor(readonly cells: Inline<Lasting<C[]>, 64>) {}
}

/** Cells that are 0 until they're written, in runs of 64 that are made on demand and never move. */
export class Cells<C> implements Value {
  private constructor(
    private runs: Lasting<(Pinned<Run<C>> | null)[]>,
    /** How many runs there can be, if that's known. */
    private known: u32,
    private readonly lock: Inline<Pinned<Mutex>>,
  ) {}

  static new<C>(count: usize = 0): Cells<C> {
    return new Cells<C>([], divCeil(count, 64) >>> 0, Mutex.new().moved());
  }

  moved(): Cells<C> {
    return new Cells<C>(this.runs, this.known, this.lock.moved());
  }

  become(this: Pinned<Cells<C>>, other: Cells<C>): void {
    this.runs = other.runs;
    this.known = other.known;
  }

  /** Returns the run of cell `index`, in which it's at `index & 63`. */
  run(this: Pinned<Cells<C>>, index: u32): Pinned<Run<C>> | null {
    "use inline";
    const at = index >>> 6;
    if (at >= this.runs.length) return null;
    return this.runs[at];
  }

  /** `run` for writing. */
  runOrNew(this: Pinned<Cells<C>>, index: u32, zero: C): Pinned<Run<C>> {
    "use inline";
    return this.run(index) ?? this.install(index >>> 6, zero);
  }

  /** Returns what the cell holds afterwards. */
  putIfEmpty(this: Pinned<Cells<u32>>, index: u32, raw: u32): u32 {
    const first = Ordered.compareExchange(this.runOrNew(index, 0).cells, index & 63, 0, raw);
    return first === 0 ? raw : first;
  }

  private install(this: Pinned<Cells<C>>, at: u32, zero: C): Pinned<Run<C>> {
    "use cold";
    const alone = this.lock.lockGuard();
    try {
      if (at >= this.runs.length) {
        const runs = filled<Pinned<Run<C>> | null>(at < this.known ? this.known : 2 * at + 4, null);
        copyOver(runs, 0, this.runs);
        this.runs = runs;
      }
      if (this.runs[at] === null) this.runs[at] = new Run<C>(new Array<C>(64).fill(zero));
      return this.runs[at]!;
    } finally {
      mutexGuardDrop(alone);
    }
  }
}

const BITS: u32 = 10;

class Segment<U> implements Value {
  constructor(readonly items: Inline<Lasting<U[]>, 1024>) {}
}

type Directory<U> = Fixed<Pinned<Segment<U>> | null>;

function blankSegment<U>(hasRecords: boolean): Pinned<Segment<U>> {
  return blankAround<Segment<U>>(1 << BITS, hasRecords);
}

function noSegments<U>(): Directory<U> {
  return fixed<Pinned<Segment<U>> | null>(0, null);
}

/** Those that are layered over it have a directory that it has had. All of these are kept up. */
class Layer<T, U> implements Value {
  constructor(
    public directory: Directory<U>,
    readonly former: Inline<Pinned<Vec<Directory<U>>>>,
    readonly lock: Inline<Pinned<Mutex>>,
  ) {}

  has(this: Pinned<Layer<T, U>>, index: u32): boolean {
    "use inline";
    const at = index >>> BITS,
      all = this.directory;
    return at < all.length && all[at] !== null;
  }

  private grow(this: Pinned<Layer<T, U>>, at: usize): void {
    const old = this.directory;
    if (at < old.length) return;
    const all = fixed<Pinned<Segment<U>> | null>(2 * at + 4, null);
    for (let i = 0; i < old.length; i++) all[i] = old[i];
    this.former.push(old);
    this.directory = all;
  }

  private put(this: Pinned<Layer<T, U>>, at: usize, fresh: Pinned<Segment<U>>): void {
    const alone = this.lock.lockGuard();
    try {
      this.grow(at);
      if (this.directory[at] !== null) return;
      for (const item of this.former.all()) if (at < item.length) item[at] = fresh;
      this.directory[at] = fresh;
    } finally {
      mutexGuardDrop(alone);
    }
  }

  installMaybeIndexComponents(this: Pinned<Layer<T, T | null>>, at: usize): void {
    const fresh = blankSegment<T | null>(false);
    fresh.items.fill(null);
    this.put(at, fresh);
  }

  installBytes(this: Pinned<Layer<Bytes, Bytes>>, at: usize): void {
    const fresh = blankSegment<Bytes>(false);
    fresh.items.fill(NOTHING);
    this.put(at, fresh);
  }

  install<T>(this: Pinned<Layer<T, T>>, at: usize): void {
    this.put(at, blankSegment<T>(false));
  }

  install_2(this: Pinned<Layer<T, U>>, at: usize): void {
    this.put(at, blankSegment<U>(true));
  }

  /** With room for what others add while it is in use */
  lasting(this: Pinned<Layer<T, U>>, len: u32): Directory<U> {
    const wanted = 2 * (len >>> BITS) + 0x100;
    if (wanted >= this.directory.length) {
      const alone = this.lock.lockGuard();
      try {
        this.grow(wanted);
      } finally {
        mutexGuardDrop(alone);
      }
    }
    return this.directory;
  }
}

export class Segmented<T, U> implements Value {
  readonly lenAt: Inline<Lasting<u32[]>, 1>;

  get len(): u32 {
    return this.lenAt[0];
  }

  set len(x: u32) {
    this.lenAt[0] = x;
  }

  constructor(
    /** By the top two bits of a number: of what is under it, and its own */
    readonly directories: Inline<Lasting<Directory<U>[]>, 4>,
    public under: Pinned<Layer<T, U>> | null,
    readonly own: Pinned<Layer<T, U>>,
    len: u32,
  ) {
    this.lenAt = [len];
  }

  static newIn<T, U>(given: Pinned<Session>): Segmented<T, U> {
    const own = pinned(new Layer<T, U>(noSegments<U>(), new Vec<Directory<U>>(), Mutex.new().moved()));
    return new Segmented<T, U>(
      /* directories */ new Array<Directory<U>>(4).fill(noSegments<U>()),
      /* under */ null,
      own,
      /* len */ atomicU32Default(),
    );
  }

  getLen(this: Pinned<Segmented<T, U>>): u32 {
    return atomicU32Get(this.lenAt);
  }

  push(this: Pinned<Segmented<T, U>>, value: T, write: (segmented: Pinned<Segmented<T, U>>, index: u32, value: T) => void): u32 {
    "use inline";
    const index2 = atomicU32Add(this.lenAt, 1);
    write(this, index2, value);
    return index2;
  }

  getIndexComponents(
    this: Pinned<Segmented<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    index: u32,
  ): Lasting<IndexComponent[]> {
    "use inline";
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    return this.own.directory[at]!.items[at2]!;
  }

  get<T>(this: Pinned<Segmented<T, T>>, index: u32): T {
    "use inline";
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    return this.own.directory[at]!.items[at2];
  }

  get_2<U>(this: Pinned<Segmented<Pinned<U>, U>>, index: u32): Pinned<U> {
    "use inline";
    return this.own.directory[index >>> BITS]!.items[index & ((1 << BITS) - 1)];
  }

  installMaybeIndexComponents(this: Pinned<Segmented<T, T | null>>, index: u32): void {
    "use cold";
    this.own.installMaybeIndexComponents(index >>> BITS);
    if (atomicU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  install<T>(this: Pinned<Segmented<T, T>>, index: u32): void {
    "use cold";
    this.own.install(index >>> BITS);
    if (atomicU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  install_2(this: Pinned<Segmented<T, U>>, index: u32): void {
    "use cold";
    this.own.install_2(index >>> BITS);
    if (atomicU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  reserve(this: Pinned<Segmented<T, U>>, count: u32): u32 {
    return atomicU32Add(this.lenAt, count);
  }

  write_3(
    this: Pinned<Segmented<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    index: u32,
    value: Lasting<IndexComponent[]>,
  ): void {
    if (!this.own.has(index)) this.installMaybeIndexComponents(index);
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    this.own.directory[at]!.items[at2] = value;
  }

  write<T>(this: Pinned<Segmented<T, T>>, index: u32, value: T): void {
    if (!this.own.has(index)) this.install(index);
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    this.own.directory[at]!.items[at2] = value;
  }

  write_2<T extends { become(other: T): void }>(this: Pinned<Segmented<T, Inline<T>>>, index: u32, value: T): void {
    if (!this.own.has(index)) this.install_2(index);
    this.own.directory[index >>> BITS]!.items[index & ((1 << BITS) - 1)].become(value);
  }

  addPlaceholders(
    this: Pinned<Segmented<T, U>>,
    count: u32,
    whenReserved: () => void,
    new_: () => T,
    write: (segmented: Pinned<Segmented<T, U>>, index: u32, value: T) => void,
  ): Placeholders {
    const next = this.reserve(count);
    whenReserved();
    const end = (next + count) >>> 0;
    const hole = new_();
    for (let item = next; item < end; item++) write(this, item, hole);
    return new Placeholders(next, (next + count) >>> 0);
  }

  replaceIndexComponents(
    this: Pinned<Segmented<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    placeholder: Placeholder,
    value: Lasting<IndexComponent[]>,
  ): Lasting<IndexComponent[]> {
    "use inline";
    this.write_3(placeholder.index, value);
    return this.getIndexComponents(placeholder.index);
  }

  replace<T>(this: Pinned<Segmented<T, T>>, placeholder: Placeholder, value: T): T {
    "use inline";
    this.write(placeholder.index, value);
    return this.get<T>(placeholder.index);
  }

  replaceTypeRecord(
    this: Pinned<Segmented<Pinned<TypeRecord>, TypeRecord>>,
    placeholder: Placeholder,
    value: Pinned<TypeRecord>,
  ): Pinned<TypeRecord> {
    "use inline";
    this.write_2(placeholder.index, value);
    return this.get_2(placeholder.index);
  }

  elements(this: Pinned<Segmented<T, U>>): Elements<T, U> {
    "use inline";
    const old = Ordered.load(this.lenAt, 0);
    return new Elements<T, U>(this.own, old);
  }
}

export class Segmented2<T, U> implements Value {
  constructor(
    /** By the top two bits of a number: of what is under it, and its own */
    readonly directories: Inline<Lasting<Directory<U>[]>, 4>,
    public under: Pinned<Layer<T, U>> | null,
    readonly own: Pinned<Layer<T, U>>,
    public len: u32,
  ) {}

  moved(): Segmented2<T, U> {
    return new Segmented2<T, U>(this.directories.slice(), this.under, this.own, this.len);
  }

  static newIn<T, U>(): Segmented2<T, U> {
    const own = pinned(new Layer<T, U>(noSegments<U>(), new Vec<Directory<U>>(), Mutex.new().moved()));
    return new Segmented2<T, U>(
      /* directories */ new Array<Directory<U>>(4).fill(noSegments<U>()),
      /* under */ null,
      own,
      /* len */ atomicU32Default(),
    );
  }

  getLen(this: Pinned<Segmented2<T, U>>): u32 {
    return cellU32Get(new ToLenOfSegmented2<T, U>(this));
  }

  push(this: Pinned<Segmented2<T, U>>, value: T, write: (segmented: Pinned<Segmented2<T, U>>, index: u32, value: T) => void): u32 {
    "use inline";
    const index2 = cellU32Add(new ToLenOfSegmented2<T, U>(this), 1);
    write(this, index2, value);
    return index2;
  }

  get(this: Pinned<Segmented2<Bytes, Bytes>>, index: u32): Bytes {
    "use inline";
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    return this.own.directory[at]!.items[at2];
  }

  installMaybeIndexComponents(this: Pinned<Segmented2<T, T | null>>, index: u32): void {
    "use cold";
    this.own.installMaybeIndexComponents(index >>> BITS);
    if (cellU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  installBytes(this: Pinned<Segmented2<Bytes, Bytes>>, index: u32): void {
    "use cold";
    this.own.installBytes(index >>> BITS);
    if (cellU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  install<T>(this: Pinned<Segmented2<T, T>>, index: u32): void {
    "use cold";
    this.own.install(index >>> BITS);
    if (cellU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  install_2(this: Pinned<Segmented2<T, U>>, index: u32): void {
    "use cold";
    this.own.install_2(index >>> BITS);
    if (cellU32ISCHECKED()) {
      this.directories[1] = this.own.directory;
      this.own.former.length = 0;
    }
  }

  clear(this: Pinned<Segmented2<T, U>>): void {
    this.len = 0;
    const all = this.own.directory;
    for (let i = 64; i < all.length; i++) all[i] = null;
  }

  write_3(
    this: Pinned<Segmented2<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    index: u32,
    value: Lasting<IndexComponent[]>,
  ): void {
    if (!this.own.has(index)) this.installMaybeIndexComponents(index);
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    this.own.directory[at]!.items[at2] = value;
  }

  write_4(this: Pinned<Segmented2<Bytes, Bytes>>, index: u32, value: Bytes): void {
    if (!this.own.has(index)) this.installBytes(index);
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    this.own.directory[at]!.items[at2] = value;
  }

  write<T>(this: Pinned<Segmented2<T, T>>, index: u32, value: T): void {
    if (!this.own.has(index)) this.install(index);
    const at = index >>> BITS;
    const at2 = index & ((1 << BITS) - 1);
    this.own.directory[at]!.items[at2] = value;
  }

  write_2<T extends { become(other: T): void }>(this: Pinned<Segmented2<T, Inline<T>>>, index: u32, value: T): void {
    if (!this.own.has(index)) this.install_2(index);
    this.own.directory[index >>> BITS]!.items[index & ((1 << BITS) - 1)].become(value);
  }

  layerOver(this: Pinned<Segmented2<T, U>>, shared: Elements<T, U>): void {
    "use inline";
    this.under = shared.first;
    this.directories[0] = shared.first.lasting(shared.second);
  }

  getLayeredIndexComponents(
    this: Pinned<Segmented2<Lasting<IndexComponent[]>, Lasting<IndexComponent[]> | null>>,
    number: u32,
  ): Lasting<IndexComponent[]> {
    "use inline";
    const at = number >>> 30;
    const all = this.directories[at];
    const at2 = (number & (OWN - 1)) >> BITS;
    const segment = at2 < all.length ? all[at2]! : this.addedSince(number);
    return segment.items[number & ((1 << BITS) - 1)]!;
  }

  getLayered<T, U extends T>(this: Pinned<Segmented2<T, U>>, number: u32): T {
    "use inline";
    const at = number >>> 30;
    const all = this.directories[at];
    const at2 = (number & (OWN - 1)) >> BITS;
    const segment = at2 < all.length ? all[at2]! : this.addedSince(number);
    return segment.items[number & ((1 << BITS) - 1)];
  }

  addedSince(this: Pinned<Segmented2<T, U>>, number: u32): Pinned<Segment<U>> {
    "use cold";
    return this.under!.directory[number >>> BITS]!;
  }
}

class Elements<T, U> implements Value {
  constructor(
    readonly first: Pinned<Layer<T, U>>,
    readonly second: u32,
  ) {}
}

export function segmentedWrite_MapperRecordCellU32MimallocArena(
  segmented: Pinned<Segmented2<MapperRecord, MapperRecord>>,
  index: u32,
  value: MapperRecord,
): void {
  return segmented.write(index, value);
}

export function segmentedWrite_SigDataCellU32MimallocArena(
  segmented: Pinned<Segmented2<SigData, SigData>>,
  index: u32,
  value: SigData,
): void {
  return segmented.write(index, value);
}

export function segmentedWrite_MapperRecordAtomicU32Session(
  segmented: Pinned<Segmented<MapperRecord, MapperRecord>>,
  index: u32,
  value: MapperRecord,
): void {
  return segmented.write<MapperRecord>(index, value);
}

export function segmentedWrite_SigDataAtomicU32Session(segmented: Pinned<Segmented<SigData, SigData>>, index: u32, value: SigData): void {
  return segmented.write<SigData>(index, value);
}
