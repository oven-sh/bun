"use dough";
"use on demand";
// RFC 7541
import { latin1 } from "dough";
import { Queue } from "../net/queue.ts";
import { codedLength, decode, encode } from "./huffman.ts";

export const LONGEST_FIELD = 65536;
const UNKNOWN = -1;

/** A unit for each byte */
export class Field {
  /** For whoever looks at it to note what has been found */
  traits: i32 = UNKNOWN;
  role: i32 = UNKNOWN;
  private text = "";

  constructor(
    readonly name: string,
    readonly value: string,
    readonly isSensitive: boolean = false,
  ) {}

  /** As in HTTP/1.1 */
  get line(): string {
    return (this.text ||= this.name + ": " + this.value + "\r\n");
  }

  get size(): int {
    return this.name.length + this.value.length + 32;
  }
}

const FIXED = (
  ":authority|:method GET|:method POST|:path /|:path /index.html|:scheme http|:scheme https|:status 200|:status 204|:status 206|:status 304|" +
  ":status 400|:status 404|:status 500|accept-charset|accept-encoding gzip, deflate|accept-language|accept-ranges|accept|" +
  "access-control-allow-origin|age|allow|authorization|cache-control|content-disposition|content-encoding|content-language|content-length|" +
  "content-location|content-range|content-type|cookie|date|etag|expect|expires|from|host|if-match|if-modified-since|if-none-match|if-range|" +
  "if-unmodified-since|last-modified|link|location|max-forwards|proxy-authenticate|proxy-authorization|range|referer|refresh|retry-after|" +
  "server|set-cookie|strict-transport-security|transfer-encoding|user-agent|vary|via|www-authenticate"
).split("|");
let fixedFields: Field[] = [];

function fixedField(index: int): Field {
  if (fixedFields.length === 0) fixedFields = FIXED.map(text => new Field(text.split(" ")[0], text.slice(text.split(" ")[0].length + 1)));
  return fixedFields[index - 1];
}

/** What both sides remember */
class Table {
  private all: Field[] = [];
  private oldest = 0;
  private size = 0;
  /** How many there have ever been */
  added = 0;
  most = 4096;

  get count(): int {
    return this.all.length - this.oldest;
  }

  /** The newest is 0. */
  at(age: int): Field {
    return this.all[this.all.length - 1 - age];
  }

  /** `forget` gets each that goes, with its number. */
  shrinkTo(size: int, forget: (f: Field, number: int) => void): void {
    while (this.size > size) {
      const f = this.all[this.oldest];
      forget(f, this.added - this.count);
      this.oldest++;
      this.size -= f.size;
    }
    if (this.oldest < 64) return;
    this.all.splice(0, this.oldest);
    this.oldest = 0;
  }

  add(f: Field, forget: (f: Field, number: int) => void): void {
    this.shrinkTo(Math.max(this.most - f.size, 0), forget);
    if (f.size > this.most) return;
    this.all.push(f);
    this.size += f.size;
    this.added++;
  }
}

let scratch: Uint8Array = new Uint8Array(0);

export class Decoder {
  private readonly table = new Table();
  private allowed = 4096;
  private at: int = 0;
  sawTooMuch = false;

  /** The other side may take it up before it says so. */
  allow(size: int): void {
    this.allowed = Math.max(this.allowed, size);
  }

  limitTo(size: int): void {
    this.table.shrinkTo((this.table.most = this.allowed = size), () => {});
  }

  /** -1 if it is wrong */
  private integer(block: Uint8Array, bits: u8): int {
    const most = (1 << bits) - 1;
    let n = block[this.at++] & most;
    if (n < most) return n;
    for (let shift = 0; shift <= 28 && this.at < block.length; shift += 7) {
      const byte = block[this.at++];
      n += (byte & 127) * [1, 128, 16384, 2097152, 268435456][Math.trunc(shift / 7)];
      if (byte < 128) return n <= 0xffffffff ? n : -1;
    }
    return -1;
  }

  private text(block: Uint8Array): string | null {
    if (this.at >= block.length) return null;
    const isCoded = block[this.at] >= 128,
      length = this.integer(block, 7),
      start = this.at;
    if (length < 0 || length > block.length - start || length > 4 * LONGEST_FIELD) return null;
    this.at = start + length;
    if (!isCoded) return latin1(block.subarray(start, start + length));
    if (scratch.length < length * 2) scratch = new Uint8Array(Math.max(length * 2, 1024));
    const written = decode(block.subarray(start, start + length), scratch);
    return written < 0 ? null : latin1(scratch.subarray(0, written));
  }

  private indexed(index: int): Field | null {
    if (index <= FIXED.length) return index < 1 ? null : fixedField(index);
    return index - FIXED.length <= this.table.count ? this.table.at(index - FIXED.length - 1) : null;
  }

  /** False if it is wrong, or `take` wants no more. That must not come back here. */
  read(block: Uint8Array, take: (f: Field) => boolean): boolean {
    for (this.at = 0; this.at < block.length && block[this.at] >> 5 === 1;) {
      const size = this.integer(block, 5);
      if (size < 0 || size > this.allowed) return false;
      this.table.shrinkTo((this.table.most = size), () => {});
    }
    while (this.at < block.length) {
      const first = block[this.at];
      if (first >> 5 === 1) return false;
      const index = this.integer(block, first >= 128 ? 7 : first >= 64 ? 6 : 4);
      let f = index === 0 && first < 128 ? null : this.indexed(index);
      if (f === null && (index !== 0 || first >= 128)) return false;
      if (first < 128) {
        const name = f?.name ?? this.text(block),
          value = name === null ? null : this.text(block);
        if (!name || value === null || (this.sawTooMuch = name.length + value.length > LONGEST_FIELD)) return false;
        f = new Field(name, value, first >> 4 === 1);
        if (first >= 64) this.table.add(f, () => {});
      }
      if (!take(f!)) return false;
    }
    return true;
  }
}

/** A field in the table, and those with the same name before it, which may have gone */
class Kept {
  constructor(
    readonly value: string,
    readonly number: int,
    public older: Kept | null,
  ) {}
}

/** Where the fixed fields with a name are */
class Places {
  count = 0;

  constructor(
    readonly first: int,
    readonly isVolatile: boolean,
  ) {}

  indexOf(value: string): int {
    for (let i = this.first; i < this.first + this.count; i++) if (fixedField(i).value === value) return i;
    return 0;
  }
}

const VOLATILE = ":path :status age content-length etag if-modified-since if-none-match location set-cookie".split(" ");
const NOT_FIXED = new Places(0, false);
const fixedNames = new Map<string, Places>();

function fixedNamed(name: string): Places {
  for (let i = fixedNames.size === 0 ? 1 : FIXED.length + 1; i <= FIXED.length; i++) {
    const it = fixedField(i).name, known = fixedNames.get(it) ?? new Places(i, VOLATILE.includes(it));
    known.count++;
    fixedNames.set(it, known);
  }
  return fixedNames.get(name) ?? NOT_FIXED;
}

/** Fields that may well be sent again */
export class Usual {
  /** For HTTP/3, if it has been asked for */
  packed: Uint8Array = new Uint8Array(0);

  constructor(readonly fields: Field[]) {}
}

export class Encoder {
  private readonly table = new Table();
  /** By name, the newest */
  private readonly kept = new Map<string, Kept>();
  /** What the next block has to begin with: the least size since the last one, or -1 */
  private least = -1;
  /** What has been written last, if that has left the table as it was */
  private last: Usual | null = null;
  private lastBlock: Uint8Array = new Uint8Array(0);

  private forget(f: Field, number: int): void {
    if (this.kept.get(f.name)?.number === number) this.kept.delete(f.name);
  }

  private indexOf(it: Kept): int {
    return FIXED.length + this.table.added - it.number;
  }

  /** Or 0 */
  private find(newest: Kept, value: string): int {
    const oldest = this.table.added - this.table.count;
    for (let it: Kept | null = newest; it !== null; it = it.older) {
      if (it.value === value) return this.indexOf(it);
      if (it.older !== null && it.older.number < oldest) it.older = null;
    }
    return 0;
  }

  limitTo(size: int): void {
    const most = Math.min(size, 4096);
    this.last = null;
    this.least = this.least < 0 ? most : Math.min(this.least, most);
    this.table.shrinkTo((this.table.most = most), (f, number) => this.forget(f, number));
  }

  private integer(out: Queue, first: u8, bits: u8, n: int): void {
    const room = out.room(8),
      most = (1 << bits) - 1;
    let at = 1;
    room[0] = first | Math.min(n, most);
    if (n >= most) {
      let rest = n - most;
      for (; rest > 127; rest >>= 7) room[at++] = rest | 128;
      room[at++] = rest;
    }
    out.wrote(at);
  }

  private text(out: Queue, s: string): void {
    const coded = codedLength(s),
      length = Math.min(coded, s.length);
    this.integer(out, coded === length ? 128 : 0, 7, length);
    if (coded > length) return out.addLatin1(s);
    const room = out.room(length);
    if (room.length >= length) encode(s, room);
    out.wrote(length);
  }

  /** `out` is empty. */
  writeUsual(usual: Usual, out: Queue): void {
    if (usual === this.last) return out.add(this.lastBlock);
    const added = this.least < 0 ? this.table.added : -1;
    this.write(usual.fields, out);
    if (added !== this.table.added || out.length > 256 || out.hasGap) return;
    this.last = usual;
    this.lastBlock = out.waiting().slice();
  }

  write(fields: Field[], out: Queue): void {
    if (this.least >= 0 && this.least < this.table.most) this.integer(out, 32, 5, this.least);
    if (this.least >= 0) this.integer(out, 32, 5, this.table.most);
    this.least = -1;
    for (const f of fields) {
      const fixed = fixedNamed(f.name),
        newest = fixed.isVolatile ? undefined : this.kept.get(f.name);
      const whole = f.isSensitive ? 0 : (newest === undefined ? 0 : this.find(newest, f.value)) || fixed.indexOf(f.value);
      if (whole !== 0) {
        this.integer(out, 128, 7, whole);
        continue;
      }
      const isKept = !f.isSensitive && !fixed.isVolatile && f.size <= this.table.most;
      const index = fixed.first || (newest === undefined ? 0 : this.indexOf(newest));
      this.integer(out, isKept ? 64 : f.isSensitive ? 16 : 0, isKept ? 6 : 4, index);
      if (index === 0) this.text(out, f.name);
      this.text(out, f.value);
      if (!isKept) continue;
      this.last = null;
      this.table.add(f, (old, number) => this.forget(old, number));
      this.kept.set(f.name, new Kept(f.value, this.table.added - 1, this.kept.get(f.name) ?? null));
    }
  }
}
