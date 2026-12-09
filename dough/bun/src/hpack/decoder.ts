"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, wrappingSub } from "../../rust/core.ts";
import { ch } from "dough";
import { DynamicTable, type Name, NameKind, type Place } from "./dynamic-table.ts";
import { HpackErrorError, ThrownHpackErrorError } from "./error.ts";
import { SLACK, decode, maxDecodedLen } from "./huffman.ts";
import { DEFAULT_TABLE_SIZE, MAX_FIELD_LEN } from "./index.ts";
import { read } from "./integer.ts";
import { LEN, name as hpackStaticTableName, staticTableValue } from "./static-table.ts";
import { splitOffFirst, takeFirst, takeFirstMut } from "../model/core/slice.ts";

const MIN_SCRATCH_LEN: usize = 0x100;
const MAX_SCRATCH_LEN: usize = MAX_FIELD_LEN + SLACK;

/** The state of one direction of a connection. After an error it is out of step with the peer. */
export class Decoder implements Value {
  constructor(
    readonly table: Inline<Pinned<DynamicTable<true>>>,
    /** What the peer may raise the size of the table to. */
    readonly sizeLimit: usize,
  ) {}

  moved(): Decoder {
    return new Decoder(this.table.moved(), this.sizeLimit);
  }

  static new(): Pinned<Decoder> {
    "use inline";
    return new Decoder(DynamicTable.new<true>().moved(), DEFAULT_TABLE_SIZE);
  }

  /** `block` is a whole header block. `scratch` is only of use during it, so decoders can share one. */
  decode(this: Pinned<Decoder>, block: Bytes, scratch: Pinned<Buf>): Pinned<Fields> {
    "use inline";
    const rest = block.length > 0 && block[0] >= 32 && block[0] < 64 ? this.readSizeUpdates(block) : block;
    return new Fields(this.table, scratch, block, rest);
  }

  /** Returns what follows them. */
  readSizeUpdates(this: Pinned<Decoder>, rest: Bytes): Bytes {
    "use noinline";
    let smallest: usize = USIZE_MAX;
    let last: usize = this.table.maxSize;
    for (;;) {
      if (!(rest.length >= 1 && rest[0] >= ch(" ") && rest[0] < ch("@"))) break;
      const first = rest[0];
      const after = rest.subarray(1);
      let after2 = after;
      let size: usize | ThrownHpackErrorError;
      try {
        const ref = new Ref<Bytes>(after2);
        try {
          size = read(first, 5, ref);
        } finally {
          after2 = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownHpackErrorError)) throw e;
        size = e;
      }
      if (!(size instanceof ThrownHpackErrorError) && size <= this.sizeLimit) {
        smallest = Math.min(smallest, size);
        last = size;
      } else {
        // For `next` to refuse, like any size update that it comes across.
        break;
      }
      rest = after2;
    }
    this.table.setMaxSize_2(Math.min(smallest, last));
    this.table.setMaxSize_2(last);
    return rest;
  }
}

export class Field implements Value {
  constructor(
    /** Not empty. */
    readonly name: Bytes,
    readonly value: Bytes,
  ) {}
}

/** The fields of a header block, all of which have to be read. */
class Fields implements Value {
  constructor(
    public table: Pinned<DynamicTable<true>>,
    readonly scratch: Pinned<Buf>,
    readonly block: Bytes,
    public rest: Bytes,
  ) {}

  next(this: Pinned<Fields>): Field | null {
    "use inline";
    const ref = new Ref<Bytes>(this.rest);
    const first = splitOffFirst(ref);
    this.rest = ref.value;
    if (first === null) return null;
    if (first < 128) return this.readLiteral(first);
    const ref2 = new Ref<Bytes>(this.rest);
    let name: Bytes;
    let value2: Bytes;
    let staticIndex: u8;
    let given: usize;
    try {
      given = read(first, 7, ref2);
    } finally {
      this.rest = ref2.value;
    }
    if (given >= 1 && given <= 61) {
      const index2 = given & 255;
      name = hpackStaticTableName(index2);
      value2 = staticTableValue(index2);
      staticIndex = index2;
    } else {
      const place = this.entry(given);
      const table = this.table;
      const tableName = table.withName(place.getName());
      name = tableName;
      value2 = table.value(place);
      staticIndex = place.staticIndex;
    }
    return new Field(name, value2);
  }

  entry(this: Pinned<Fields>, index: usize): Place {
    "use inline";
    const entry = this.table.get(wrappingSub(index, LEN + 1));
    if (entry === null) throw new ThrownHpackErrorError(HpackErrorError.Malformed);
    return entry.place;
  }

  readString(this: Pinned<Fields>): Literal {
    "use inline";
    const ref = new Ref<Bytes>(this.rest);
    const first = splitOffFirst(ref);
    this.rest = ref.value;
    if (first === null) throw new ThrownHpackErrorError(HpackErrorError.Malformed);
    const ref2 = new Ref<Bytes>(this.rest);
    let given: usize;
    try {
      given = read(first, 7, ref2);
    } finally {
      this.rest = ref2.value;
    }
    const ref3 = new Ref<Bytes>(this.rest);
    const bytes = takeFirst(ref3, given);
    this.rest = ref3.value;
    if (bytes === null) throw new ThrownHpackErrorError(HpackErrorError.Malformed);
    const at = this.block.length - this.rest.length;
    const context = this.block.subarray(0, at);
    return new Literal(bytes, context, first >= 128);
  }

  readLiteral(this: Pinned<Fields>, first: u8): Field {
    "use noinline";
    let index: usize;
    if (first >= 64) {
      const ref = new Ref<Bytes>(this.rest);
      try {
        index = read(first, 6, ref);
      } finally {
        this.rest = ref.value;
      }
    } else {
      if (first >= 32) throw new ThrownHpackErrorError(HpackErrorError.Malformed);
      const ref = new Ref<Bytes>(this.rest);
      try {
        index = read(first, 4, ref);
      } finally {
        this.rest = ref.value;
      }
    }
    if (index === 0) return this.readNameAndValue(first);
    let staticIndex: u8;
    if (index >= 1 && index <= 61) {
      staticIndex = index & 255;
    } else {
      const name = this.entry(index).getName();
      if (name.kind === NameKind.Static) staticIndex = name.value;
      else return this.readValue(first, name);
    }
    return this.readValue(first, { kind: NameKind.Static, value: staticIndex });
  }

  readNameAndValue(this: Pinned<Fields>, first: u8): Field {
    "use inline";
    const name = this.readString();
    const value = this.readString();
    let room = decoderRoom(this.scratch, name.room() + value.room());
    const ref = new Ref<Bytes>(room);
    let given: Bytes;
    try {
      given = name.decode(ref);
    } finally {
      room = ref.value;
    }
    if (given.length === 0) throw new ThrownHpackErrorError(HpackErrorError.Malformed);
    const name3: Name = { kind: NameKind.New, value: given };
    const ref2 = new Ref<Bytes>(room);
    let given2: Bytes;
    try {
      given2 = value.decode(ref2);
    } finally {
      room = ref2.value;
    }
    return field(this.table, first, name3, given2);
  }

  readValue(this: Pinned<Fields>, first: u8, name: Name): Field {
    "use inline";
    const value = this.readString();
    const decode = value.decode(new Ref<Bytes>(decoderRoom(this.scratch, value.room())));
    return field(this.table, first, name, decode);
  }
}

/** A string literal (RFC 7541 §5.2). */
class Literal implements Value {
  constructor(
    readonly bytes: Bytes,
    /** The block as far as the end of `bytes`. */
    readonly context: Bytes,
    readonly isHuffman: boolean,
  ) {}

  /** The most that `decode` needs. */
  room(): usize {
    "use inline";
    if (this.isHuffman) return maxDecodedLen(this.bytes.length) + SLACK;
    return 0;
  }

  /** Takes what it fills off `room`. */
  decode(room: Ref<Bytes>): Bytes {
    "use inline";
    if (!this.isHuffman) return this.bytes;
    const len = decode(this.bytes, this.context, room.value);
    return takeFirstMut(room, len) ?? NOTHING;
  }
}

function field(table: Pinned<DynamicTable<true>>, first: u8, name: Name, value: Bytes): Field {
  "use inline";
  if (table.withName(name).length + value.length > MAX_FIELD_LEN) throw new ThrownHpackErrorError(HpackErrorError.FieldTooLong);
  if (first >= 64) {
    const place = table.insert_2(name, value, true);
    if (place !== null && name.kind === NameKind.Stored) name = place.getName();
  }
  return new Field(table.withName(name), value);
}

function decoderRoom(scratch: Pinned<Buf>, len: usize): Bytes {
  "use inline";
  if (scratch.length < Math.min(len, MAX_SCRATCH_LEN)) {
    const len2 = Math.max(len, 2 * scratch.length);
    scratch.become(Buf.filled(Math.min(Math.max(len2, MIN_SCRATCH_LEN), MAX_SCRATCH_LEN), 0));
  }
  return scratch.bytes();
}
