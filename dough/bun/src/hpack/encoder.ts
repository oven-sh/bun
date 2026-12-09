"use on demand";
import { wyhash } from "../../hash/wyhash.ts";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { either } from "../../rust/lists.ts";
import { copyOver, int, u64 } from "dough";
import { DynamicTable, type Entry, type Name as HpackDynamicTableName, NameKind, entrySize } from "./dynamic-table.ts";
import { SLACK, encode } from "./huffman.ts";
import { DEFAULT_TABLE_SIZE, equal, wrapped } from "./index.ts";
import { write, writtenLen } from "./integer.ts";
import { LEN, find, staticTableValue } from "./static-table.ts";

/** The peer may allow more. */
const MAX_TABLE_SIZE: usize = DEFAULT_TABLE_SIZE;

export const enum Indexing {
  /** As the encoder sees fit. */
  Allowed,
  /** The field stays out of the table of this connection. */
  Without,
  /** The field stays out of the tables of later hops too (RFC 7541 §6.2.3). */
  Never,
}

/** Chains the entries of a bucket, from the newest on. Evicted entries drop out as their numbers no longer lead anywhere. */
class Links implements Value {
  constructor(
    readonly fieldHash: u32,
    readonly nameHash: u32,
    readonly olderByField: u16,
    readonly olderByName: u16,
  ) {}
}

/** The state of one direction of a connection. */
export class Encoder implements Value {
  constructor(
    readonly table: Inline<Pinned<DynamicTable<Links>>>,
    public nextNumber: u16,
    readonly newestByField: Inline<Lasting<u16[]>, 128>,
    /** Without the names of the static table. */
    readonly newestByName: Inline<Lasting<u16[]>, 32>,
    /** Of those that the peer has asked for since the last block. */
    public smallestSize: u32 | null,
    public history: Pinned<History> | null,
  ) {}

  moved(): Encoder {
    return new Encoder(
      this.table.moved(),
      this.nextNumber,
      this.newestByField.slice(),
      this.newestByName.slice(),
      this.smallestSize,
      this.history,
    );
  }

  /** Indexes every field that it may. */
  static new(): Pinned<Encoder> {
    // Far from the zeros below.
    return new Encoder(
      DynamicTable.new<Links>().moved(),
      /* nextNumber */ 0x8000,
      /* newestByField */ new Array<u16>(128).fill(0),
      /* newestByName */ new Array<u16>(32).fill(0),
      /* smallestSize */ null,
      /* history */ null,
    );
  }

  /** For when the peer sends a `SETTINGS_HEADER_TABLE_SIZE`. */
  setMaxTableSize(this: Pinned<Encoder>, maxTableSize: u32): void {
    const smallest = this.smallestSize ?? MAX_TABLE_SIZE;
    this.smallestSize = Math.min(smallest, maxTableSize);
    const size = Math.min(MAX_TABLE_SIZE, maxTableSize);
    const history = this.history;
    if (history !== null && size !== this.table.maxSize) history.become(History.new(size));
    this.table.setMaxSize(size);
  }

  /** Starts a header block, which is appended to `out`. */
  block(this: Pinned<Encoder>, out: Pinned<Buf>): Pinned<Block> {
    const smallest = this.smallestSize;
    this.smallestSize = null;
    if (smallest !== null) {
      write(32, 5, smallest, byte => {
        out.push(byte);
      });
      if (smallest < this.table.maxSize) {
        write(32, 5, this.table.maxSize, byte => {
          out.push(byte);
        });
      }
    }
    return new Block(this, out);
  }

  /** Returns an index. */
  find(this: Pinned<Encoder>, newest: u16, older: (a: Links) => u16, matches: (a: Pinned<Entry<Links>>) => boolean): usize | null {
    "use inline";
    let number: u16 = newest;
    let lastDistance: usize = 0;
    for (;;) {
      const distance = (this.nextNumber - number) & 0xffff;
      if (distance <= lastDistance) return null;
      const entry = this.table.get(distance - 1);
      if (entry === null) return null;
      if (matches(entry)) return LEN + distance;
      number = older(entry.links);
      lastDistance = distance;
    }
  }

  findField(this: Pinned<Encoder>, name: Name, value: Bytes, hash: u32): usize | null {
    "use inline";
    return this.find(
      wrapped<128, Lasting<u16[]>, u16>(this.newestByField, hash, 128),
      links => links.olderByField,
      entry =>
        entry.links.fieldHash === hash &&
        entry.place.staticIndex === name.staticIndex &&
        equal(this.table.value(entry.place), value) &&
        (name.staticIndex !== 0 || equal(this.table.withName(entry.place.getName()), name.bytes)),
    );
  }

  findName(this: Pinned<Encoder>, name: Name): usize | null {
    "use inline";
    if (name.staticIndex !== 0) return name.staticIndex;
    return this.find(
      wrapped<32, Lasting<u16[]>, u16>(this.newestByName, name.hash, 32),
      links => links.olderByName,
      entry => entry.links.nameHash === name.hash && equal(this.table.withName(entry.place.getName()), name.bytes),
    );
  }

  insert(this: Pinned<Encoder>, name: Name, value: Bytes, fieldHash: u32): void {
    "use inline";
    const number = this.nextNumber;
    this.nextNumber = (number + 1) & 0xffff;
    const at = fieldHash % 128;
    const olderByField = this.newestByField[at];
    this.newestByField[at] = number;
    let tableName: HpackDynamicTableName;
    let olderByName: u16;
    if (name.staticIndex === 0) {
      const at = name.hash % 32;
      const older = this.newestByName[at];
      this.newestByName[at] = number;
      tableName = { kind: NameKind.New, value: name.bytes };
      olderByName = older;
    } else {
      const index = name.staticIndex;
      tableName = { kind: NameKind.Static, value: index };
      olderByName = number;
    }
    const links = new Links(fieldHash, name.hash, olderByField, olderByName);
    this.table.insert(tableName, value, links);
  }
}

/** A header block in the making. The peer has to get all of them, in order. */
class Block implements Value {
  constructor(
    public encoder: Pinned<Encoder>,
    public out: Pinned<Buf>,
  ) {}

  field(this: Pinned<Block>, name: Bytes, value2: Bytes, indexing: Indexing): void {
    const { encoder, out } = this;
    const sameName = find(name);
    const index = sameName[0];
    const name2 = new Name(name, sameName[0], index === 0 ? int(wyhash(0n, name) & 0xffffffffn) : index);
    let toInsert: u32 | null = null;
    if (indexing !== Indexing.Never) {
      const [from, end] = sameName;
      let found: u8 | null = null;
      for (let index = from; index < end; index++) {
        if (equal(staticTableValue(index), value2)) {
          found = index;
          break;
        }
      }
      const index = found;
      if (index !== null) {
        const history = encoder.history;
        if (history !== null) history.add(0);
        out.push(128 | index);
        return;
      }
      if (entrySize(name2.bytes.length, value2.length) <= encoder.table.maxSize) {
        const hash = int(wyhash(u64(name2.hash), value2) & 0xffffffffn);
        const index = encoder.findField(name2, value2, hash);
        if (index !== null) {
          const history = encoder.history;
          if (history !== null) history.add(hash);
          write(128, 7, index, byte => {
            out.push(byte);
          });
          return;
        }
        const history = encoder.history;
        const isWorthIt = history === null || history.addAndJudge(hash);
        toInsert = isWorthIt && (indexing as Indexing) === Indexing.Allowed ? hash : null;
      }
    }
    let pattern: u8;
    let prefixBits: u32;
    if (toInsert !== null) {
      pattern = 64;
      prefixBits = 6;
    } else if (toInsert === null && indexing === Indexing.Never) {
      pattern = 16;
      prefixBits = 4;
    } else {
      pattern = 0;
      prefixBits = 4;
    }
    const encoderIndex = encoder.findName(name2);
    if (encoderIndex !== null) {
      write(pattern, prefixBits, encoderIndex, byte => {
        out.push(byte);
      });
    } else {
      out.push(pattern);
      writeLiteral(name2.bytes, out);
    }
    writeLiteral(value2, out);
    if (toInsert !== null) encoder.insert(name2, value2, toInsert);
  }
}

class Name implements Value {
  constructor(
    readonly bytes: Bytes,
    /** Of the first entry with this name, or 0. */
    readonly staticIndex: u8,
    readonly hash: u32,
  ) {}
}

/** A string literal (RFC 7541 §5.2). */
function writeLiteral(text: Bytes, out: Pinned<Buf>): void {
  const start = out.length;
  const textStart = start + writtenLen(7, text.length);
  const end = textStart + text.length + SLACK;
  if (end - start <= 64) out.add(SHORT_ROOM);
  else out.resize(end, 0);
  const room = textStart <= end && end <= out.length ? out.room.subarray(textStart, end) : NOTHING;
  const len = encode(text, room);
  if (len !== null && len >= 1) {
    out.truncate(textStart + len);
    let at: usize = start;
    write(128, 7, len, byte => {
      out.room[at] = byte;
      at++;
    });
    if (at < textStart) {
      out.cut(at, textStart);
      return;
    }
    return;
  }
  out.truncate(start);
  write(0, 7, text.length, byte => {
    out.push(byte);
  });
  out.add(text);
}

const SHORT_ROOM: Bytes = zeros(64);

/** A third of the most entries that a table can have, which is about how many it usually has. */
function historyLen(tableSize: usize): usize {
  "use inline";
  return Math.trunc(Math.trunc(tableSize / 32) / 3);
}

/** The hashes of the latest fields. */
class History implements Value {
  constructor(
    readonly hashes: Inline<Lasting<u32[]>, 42>,
    public len: usize,
    public next: usize,
    public isFull: boolean,
  ) {}

  become(this: Pinned<History>, other: History): void {
    copyOver(this.hashes, 0, other.hashes);
    this.len = other.len;
    this.next = other.next;
    this.isFull = other.isFull;
  }

  static new(tableSize: usize): Pinned<History> {
    "use inline";
    return new History(/* hashes */ new Array<u32>(42).fill(0), historyLen(tableSize), /* next */ 0, /* isFull */ false);
  }

  add(this: Pinned<History>, hash: u32): void {
    "use inline";
    this.hashes[this.next] = hash;
    this.next++;
    if (this.next >= this.len) {
      this.next = 0;
      this.isFull = this.len !== 0;
    }
  }

  /** Returns whether to index the field. */
  addAndJudge(this: Pinned<History>, hash: u32): boolean {
    "use inline";
    const all = this.hashes;
    let sum: boolean = false;
    for (const item of all) sum = either(sum, item === hash);
    this.add(hash);
    return sum || !this.isFull;
  }
}
