// Vectors of which slices can be taken.
export class Vec32 implements Value {
  private room: Uint32Array;
  private used: usize = 0;

  constructor(capacity: usize = 0) {
    this.room = new Uint32Array(capacity);
  }

  get length(): usize {
    return this.used;
  }

  get capacity(): usize {
    return this.room.length;
  }

  truncate(length: usize): void {
    this.used = Math.min(this.used, length);
  }

  /** `fill` is given what is not in use, and says how much of it is now. */
  appendWith(fill: (spare: Uint32Array) => usize): void {
    this.used = Math.min(this.used + fill(this.room.subarray(this.used)), this.room.length);
  }

  push(x: u32): void {
    if (this.used >= this.room.length) {
      const room = new Uint32Array(Math.max(this.used * 2, 4));
      room.set(this.room);
      this.room = room;
    }
    this.room[this.used++] = x;
  }

  view(): View<Uint32Array> {
    return this.room.subarray(0, this.used);
  }
}

export class Vec64 implements Value {
  private room: BigUint64Array;
  private used: usize = 0;

  constructor(capacity: usize = 0) {
    this.room = new BigUint64Array(capacity);
  }

  static of(items: BigUint64Array): Vec64 {
    const v = Vec64.filled(items.length, 0n);
    v.room.set(items);
    return v;
  }

  static filled(length: usize, x: u64): Vec64 {
    const v = new Vec64(length);
    v.room.fill(x);
    v.used = length;
    return v;
  }

  get length(): usize {
    return this.used;
  }

  private reserve(more: usize): void {
    if (this.used + more <= this.room.length) return;
    const room = new BigUint64Array(Math.max(this.used * 2, this.used + more));
    room.set(this.room);
    this.room = room;
  }

  truncate(length: usize): void {
    this.used = Math.min(this.used, length);
  }

  push(x: u64): void {
    this.reserve(1);
    this.room[this.used++] = x;
  }

  add(items: BigUint64Array): void {
    this.reserve(items.length);
    this.room.set(items, this.used);
    this.used += items.length;
  }

  view(): View<BigUint64Array> {
    return this.room.subarray(0, this.used);
  }
}

export function isSame64(a: BigUint64Array, b: BigUint64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class Vec16 implements Value {
  private room: Uint16Array;
  private used: usize = 0;

  constructor(capacity: usize = 0) {
    this.room = new Uint16Array(capacity);
  }

  get length(): usize {
    return this.used;
  }

  reserve(more: usize): void {
    if (this.used + more <= this.room.length) return;
    const room = new Uint16Array(Math.max(this.used + more, this.used * 2, 16));
    room.set(this.view());
    this.room = room;
  }

  truncate(length: usize): void {
    this.used = Math.min(this.used, length);
  }

  push(x: u16): void {
    if (this.used >= this.room.length) this.reserve(1);
    this.room[this.used++] = x;
  }

  add(units: Uint16Array): void {
    this.reserve(units.length);
    this.room.set(units, this.used);
    this.used += units.length;
  }

  addCodePoint(c: u32): void {
    if (c > 0xffff) this.push((0xd7c0 + (c >>> 10)) & 0xffff);
    this.push(c > 0xffff ? 0xdc00 | (c & 0x3ff) : c);
  }

  view(): View<Uint16Array> {
    return this.room.subarray(0, this.used);
  }

  finish(this: Own<Vec16>): Lasting<Uint16Array> {
    const all: Lasting<Uint16Array> = this.room;
    return all.subarray(0, this.used);
  }
}
