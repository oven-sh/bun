"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { type Aim, ToPlace, aim, aimed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { DEFAULT_TABLE_SIZE } from "./index.ts";
import { name as hpackStaticTableName } from "./static-table.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { Iter } from "../model/alloc/collections/vec-deque/iter.ts";

function getFirstOfName(name: Name): u32 {
  switch (name.kind) {
    case NameKind.Stored:
      return name.first;
    default:
      unreachable();
  }
}

function getSecondOfName(name: Name): u32 {
  switch (name.kind) {
    case NameKind.Stored:
      return name.second;
    default:
      unreachable();
  }
}

function withFirstOfName(name: Name, value: u32): Name {
  switch (name.kind) {
    case NameKind.Stored:
      return { kind: NameKind.Stored, first: value, second: name.second };
    default:
      unreachable();
  }
}

const ENTRY_OVERHEAD: usize = 32;

const MIN_SPARE_LEN: usize = 128;

/** In bytes of memory. */
const NOT_WORTH_FREEING: usize = 0x400;

/** glibc up to 2.39 copies more with `rep movsb`, which Zen 3 and 4 are slow at for some distances (BZ 30994). */
const MAX_COPY_LEN: usize = 0x800;

/** What a field counts for in the size of a table. */
export function entrySize(nameLen: usize, valueLen: usize): usize {
  return nameLen + valueLen + ENTRY_OVERHEAD;
}

/** Where the name and, right after it, the value of an entry are stored. */
export class Place implements Value {
  constructor(
    readonly start: u32,
    /** 0 if the name is not stored, but in the static table. */
    readonly nameLen: u32,
    readonly valueLen: u32,
    /** Of an entry with this name, or 0. */
    readonly staticIndex: u8,
  ) {}

  withStart(value: u32): Place {
    "use inline";
    return new Place(/* start */ value, this.nameLen, this.valueLen, this.staticIndex);
  }

  getName(): Name {
    "use inline";
    if (this.staticIndex === 0) return { kind: NameKind.Stored, first: this.start, second: this.nameLen };
    const index = this.staticIndex;
    return { kind: NameKind.Static, value: index };
  }

  storedLen(): usize {
    return this.nameLen + this.valueLen;
  }

  size(): usize {
    "use inline";
    return entrySize(hpackStaticTableName(this.staticIndex).length, this.storedLen());
  }
}

export const enum NameKind {
  Static,
  /** The start and the length. */
  Stored,
  New,
}
export type Name =
  | { readonly kind: NameKind.Static; readonly value: u8 }
  | { readonly kind: NameKind.Stored; readonly first: u32; readonly second: u32 }
  | { readonly kind: NameKind.New; readonly value: Bytes };

function nameStaticIndex(self: Name): u8 {
  "use inline";
  if (self.kind === NameKind.Static) return self.value;
  return 0;
}

function range(start: u32, len: u32): [usize, usize] {
  return [start, start + len];
}

export class Entry<T> implements Value {
  constructor(
    public place: Place,
    readonly links: T,
  ) {}
}

export class DynamicTable<T> implements Value {
  constructor(
    /** The newest comes first. */
    readonly entries: Inline<Pinned<VecDeque<Pinned<Entry<T>>>>>,
    /** A ring. An entry that does not fit in at the end leaves a gap there. */
    public storage: Bytes,
    /** Where the newest entry ends. */
    public end: usize,
    /** How many entries have entered since `end` was at the start. */
    public inThisLap: usize,
    public size: usize,
    public maxSize: usize,
  ) {}

  moved(): DynamicTable<T> {
    return new DynamicTable<T>(this.entries.moved(), this.storage, this.end, this.inThisLap, this.size, this.maxSize);
  }

  static new<T>(): Pinned<DynamicTable<T>> {
    "use inline";
    return new DynamicTable<T>(
      /* entries */ VecDeque.default(),
      /* storage */ NOTHING,
      /* end */ 0,
      /* inThisLap */ 0,
      /* size */ 0,
      /* maxSize */ DEFAULT_TABLE_SIZE,
    );
  }

  setMaxSize(this: Pinned<DynamicTable<T>>, maxSize: usize): void {
    this.maxSize = maxSize;
    this.evictDownTo(maxSize);
    if (this.holdsTooMuch()) this.relocate(0, { kind: NameKind.New, value: OF_TEXT_TABLE });
  }

  setMaxSize_2(this: Pinned<DynamicTable<T>>, maxSize: usize): void {
    this.maxSize = maxSize;
    this.evictDownTo(maxSize);
    if (this.holdsTooMuch_2()) this.relocate(0, { kind: NameKind.New, value: OF_TEXT_TABLE });
  }

  /** The newest has age 0. */
  get(this: Pinned<DynamicTable<T>>, age: usize): Pinned<Entry<T>> | null {
    "use inline";
    const at = this.entries.head + age;
    return at < this.entries.all.length ? this.entries.all.room[at] : null;
  }

  withName(this: Pinned<DynamicTable<T>>, name: Name): Bytes {
    "use inline";
    switch (name.kind) {
      case NameKind.Static: {
        const index = name.value;
        return hpackStaticTableName(index);
      }
      case NameKind.Stored: {
        const { first: start, second: len } = name;
        const [from, to]: [usize, usize] = range(start, len);
        return from <= to && to <= this.storage.length ? this.storage.subarray(from, to) : NOTHING;
      }
      case NameKind.New:
        return name.value;
    }
  }

  value(this: Pinned<DynamicTable<T>>, place: Place): Bytes {
    "use inline";
    const [from, to] = range((place.start + place.nameLen) >>> 0, place.valueLen);
    return from <= to && to <= this.storage.length ? this.storage.subarray(from, to) : NOTHING;
  }

  /** Returns `null` if the field is too large to enter. What that evicts stays in its place for now. */
  insert(this: Pinned<DynamicTable<T>>, name: Name, value: Bytes, links: T): Place | null {
    "use inline";
    const nameLen = this.withName(name).length;
    const size = entrySize(nameLen, value.length);
    this.evictDownTo(Math.max(this.maxSize - size, 0));
    if (size > this.maxSize) return null;
    this.size += size;
    const index = nameStaticIndex(name);
    const nameLen2 = index === 0 ? nameLen : 0;
    const len = nameLen2 + value.length;
    if (this.holdsTooMuch() || !this.findRoom(len)) name = this.relocate(len, name);
    const start = this.end;
    if (name.kind === NameKind.Stored) {
      const { first: from, second: len } = name;
      const fromRange = range(from, len);
      const [fromRangeFrom, end] = fromRange;
      for (let at = fromRangeFrom; at < end; at += MAX_COPY_LEN) {
        const to = Math.min(fromRange[1], at + MAX_COPY_LEN);
        this.storage.copyWithin(start + at - fromRange[0], at, to);
      }
    }
    const to = start + len;
    const room = start <= to && to <= this.storage.length ? this.storage.subarray(start, to) : NOTHING;
    const forName = room.subarray(0, nameLen2);
    const forValue = room.subarray(nameLen2);
    if (name.kind === NameKind.New) {
      const bytes = name.value;
      forName.set(bytes);
    }
    forValue.set(value);
    const place = new Place(start >>> 0, nameLen2 >>> 0, value.length >>> 0, index);
    this.entries.all.insert(this.entries.head, new Entry<T>(place, links));
    this.end += len;
    this.inThisLap++;
    return place;
  }

  /** Returns `null` if the field is too large to enter. What that evicts stays in its place for now. */
  insert_2(this: Pinned<DynamicTable<true>>, name: Name, value: Bytes, links: true): Place | null {
    "use inline";
    const nameLen = this.withName(name).length;
    const size = entrySize(nameLen, value.length);
    this.evictDownTo(Math.max(this.maxSize - size, 0));
    if (size > this.maxSize) return null;
    this.size += size;
    const index = nameStaticIndex(name);
    const nameLen2 = index === 0 ? nameLen : 0;
    const len = nameLen2 + value.length;
    if (this.holdsTooMuch_2() || !this.findRoom(len)) name = this.relocate(len, name);
    const start = this.end;
    if (name.kind === NameKind.Stored) {
      const { first: from, second: len } = name;
      const fromRange = range(from, len);
      const [fromRangeFrom, end] = fromRange;
      for (let at = fromRangeFrom; at < end; at += MAX_COPY_LEN) {
        const to = Math.min(fromRange[1], at + MAX_COPY_LEN);
        this.storage.copyWithin(start + at - fromRange[0], at, to);
      }
    }
    const to = start + len;
    const room = start <= to && to <= this.storage.length ? this.storage.subarray(start, to) : NOTHING;
    const forName = room.subarray(0, nameLen2);
    const forValue = room.subarray(nameLen2);
    if (name.kind === NameKind.New) {
      const bytes = name.value;
      forName.set(bytes);
    }
    forValue.set(value);
    const place = new Place(start >>> 0, nameLen2 >>> 0, value.length >>> 0, index);
    this.entries.all.insert(this.entries.head, new Entry<true>(place, links));
    this.end += len;
    this.inThisLap++;
    return place;
  }

  evictDownTo(this: Pinned<DynamicTable<T>>, size: usize): void {
    "use inline";
    for (;;) {
      const oldest = this.entries.popBackIf(given => this.size > size);
      if (oldest === null) break;
      this.size -= oldest.place.size();
    }
  }

  /** Returns whether `len` bytes are free at `end`, which may go back to the start for that. */
  findRoom(this: Pinned<DynamicTable<T>>, len: usize): boolean {
    "use inline";
    const from = this.entries.head;
    const oldest = this.entries.all.length - from > 0 ? this.entries.all.room[this.entries.all.length - 1] : null;
    const oldest2 = oldest !== null ? oldest.place.start : this.storage.length;
    if (this.inThisLap < this.entries.all.length - this.entries.head) return oldest2 - this.end >= len;
    if (this.storage.length - this.end >= len) return true;
    this.end = 0;
    this.inThisLap = 0;
    return oldest2 >= len;
  }

  /** Never right after `relocate`. */
  holdsTooMuch(this: Pinned<DynamicTable<T>>): boolean {
    "use inline";
    const held = this.storage.length + (this.entries.all.length - this.entries.head) * 28;
    return held > 2 * this.size + NOT_WORTH_FREEING;
  }

  /** Never right after `relocate`. */
  holdsTooMuch_2(this: Pinned<DynamicTable<T>>): boolean {
    "use inline";
    const held = this.storage.length + (this.entries.all.length - this.entries.head) * 16;
    return held > 2 * this.size + NOT_WORTH_FREEING;
  }

  capacityFor(this: Pinned<DynamicTable<T>>, used: usize, len: usize): usize {
    "use inline";
    const needed = used + len;
    // Moving that much is cheap. Beyond it, what is spare has to be in proportion to what moves.
    const limit = this.maxSize <= 0x1000 ? DEFAULT_TABLE_SIZE : 0xffffffff;
    return Math.min(limit, needed + Math.min(used, Math.trunc(needed / 2)) + MIN_SPARE_LEN);
  }

  /** Moves the entries to new storage that has at least `len` bytes for the next, and its name with them. */
  relocate(this: Pinned<DynamicTable<T>>, len: usize, name: Name): Name {
    "use cold";
    const entries = new Iter<Pinned<Entry<T>>>(this.entries.all.all(), this.entries.head);
    let iterator = entries;
    let end: usize = 0;
    for (;;) {
      iterator = iterator.withAt(iterator.at + 1);
      const at = iterator.at - 1;
      if (at >= iterator.all.length) break;
      end = end + iterator.all[at].place.storedLen();
    }
    const capacity = this.capacityFor(end, len);
    const storage = pinned(new Buf(capacity));
    const keep = (start: Aim<u32>, len: u32): void => {
      const [from, to]: [usize, usize] = range(aimed(start), len);
      const bytes = from <= to && to <= this.storage.length ? this.storage.subarray(from, to) : NOTHING;
      aim<u32>(start, storage.length >>> 0);
      const count = Math.trunc((bytes.length + MAX_COPY_LEN - 1) / MAX_COPY_LEN);
      for (let i = 0; i < count; i++) {
        const piece = bytes.subarray(i * MAX_COPY_LEN, Math.min(i * MAX_COPY_LEN + MAX_COPY_LEN, bytes.length));
        storage.add(piece);
      }
    };
    const from = this.entries.head;
    for (let i = this.entries.all.length - 1; i >= from; i--) {
      const item = this.entries.all.room[i];
      keep(
        new ToPlace<u32>(
          () => item.place.start,
          x => {
            item.place = item.place.withStart(x);
          },
        ),
        (item.place.nameLen + item.place.valueLen) >>> 0,
      );
    }
    if (name.kind === NameKind.Stored) {
      keep(
        new ToPlace<u32>(
          () => getFirstOfName(name),
          x => {
            name = withFirstOfName(name, x);
          },
        ),
        getSecondOfName(name),
      );
    }
    storage.resize(capacity, 0);
    this.end = end;
    this.inThisLap = this.entries.all.length - this.entries.head;
    this.storage = storage.bytes();
    return name;
  }
}
