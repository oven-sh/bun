// Maps that keep the order of insertion, and have their keys and values in lists.
import { load32 } from "dough";
import { isSame } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";

export function hashOfBytes(bytes: Uint8Array): u32 {
  const n = bytes.length;
  let h = Math.imul(n, 0x9e3779b1);
  if (n >= 4) {
    for (let i = 0; i + 4 < n; i += 4) {
      h = Math.imul(h ^ load32(bytes, i), 0x85ebca6b);
      h ^= h >>> 15;
    }
    h ^= load32(bytes, n - 4);
  } else if (n > 0) h ^= bytes[0] | (bytes[n >>> 1] << 8) | (bytes[n - 1] << 16);
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 15)) >>> 0;
}

const hashOfInt = (key: int): u32 => Math.imul((key | 0) ^ Math.trunc(key / 0x100000000), 0x9e3779b1) >>> 5;

export class Entry implements Value {
  constructor(
    readonly index: u32,
    readonly found: boolean,
  ) {}
}

const FEW = 8;

abstract class Ordered<K, V> {
  keys: K[] = [];
  values: V[] = [];
  /** One more than the index of a key, if there are more than a few. */
  protected slots: Uint32Array = new Uint32Array(0);

  protected abstract find(key: K): int;
  protected abstract hashAt(index: u32): u32;

  get size(): usize {
    return this.keys.length;
  }

  private enter(index: u32): void {
    const mask = this.slots.length - 1;
    let at = this.hashAt(index) & mask;
    while (this.slots[at] !== 0) at = (at + 1) & mask;
    this.slots[at] = index + 1;
  }

  private rebuild(): void {
    "use noinline";
    let room = 32;
    while (room < this.keys.length * 4) room *= 2;
    this.slots = new Uint32Array(this.keys.length > FEW ? room : 0);
    if (this.keys.length > FEW) for (let i = 0; i < this.keys.length; i++) this.enter(i);
  }

  private slotOf(index: u32): u32 {
    const mask = this.slots.length - 1;
    let at = this.hashAt(index) & mask;
    while (this.slots[at] !== index + 1) at = (at + 1) & mask;
    return at;
  }

  private leave(index: u32): void {
    const mask = this.slots.length - 1;
    let hole = this.slotOf(index);
    for (let at = (hole + 1) & mask; this.slots[at] !== 0; at = (at + 1) & mask) {
      if (((at - this.hashAt(this.slots[at] - 1)) & mask) < ((at - hole) & mask)) continue;
      this.slots[hole] = this.slots[at];
      hole = at;
    }
    this.slots[hole] = 0;
  }

  private add(key: K, value: Own<V>): void {
    this.keys.push(key);
    this.values.push(value);
    if (this.keys.length * 2 > this.slots.length) {
      if (this.keys.length > FEW) this.rebuild();
    } else this.enter(this.keys.length - 1);
  }

  set(key: K, value: Own<V>): void {
    const at = this.find(key);
    if (at >= 0) this.values[at] = value;
    else this.add(key, value);
  }

  entry(key: K, value: Own<V>): Entry {
    const at = this.find(key);
    if (at >= 0) return new Entry(at, true);
    this.add(key, value);
    return new Entry(this.keys.length - 1, false);
  }

  pop(): void {
    if (this.keys.length === 0) return;
    if (this.slots.length > 0) this.leave(this.keys.length - 1);
    this.keys.pop();
    this.values.pop();
  }

  /** The last one takes its place. */
  protected deleteAt(at: int): boolean {
    if (at < 0) return false;
    const last = this.keys.length - 1;
    if (this.slots.length > 0) {
      this.leave(at);
      if (at < last) this.slots[this.slotOf(last)] = at + 1;
    }
    const key = this.keys.pop()!;
    const value = this.values.pop()!;
    if (at < last) {
      this.keys[at] = key;
      this.values[at] = value;
    }
    return true;
  }

  truncate(size: usize): void {
    while (this.keys.length > size) this.pop();
  }

  clear(): void {
    this.keys.length = 0;
    this.values.length = 0;
    this.slots = new Uint32Array(0);
  }
}

export class IntMap<V> extends Ordered<int, V> {
  protected hashAt(index: u32): u32 {
    return hashOfInt(this.keys[index]);
  }

  protected find(key: int): int {
    return this.indexOf(key);
  }

  indexOf(key: int): int {
    if (this.slots.length === 0) return this.keys.indexOf(key);
    const mask = this.slots.length - 1;
    for (let at = hashOfInt(key) & mask; ; at = (at + 1) & mask) {
      const found = this.slots[at] - 1;
      if (found < 0 || this.keys[found] === key) return found;
    }
  }

  has(key: int): boolean {
    return this.indexOf(key) >= 0;
  }

  get(key: int): View<V> | null {
    const at = this.indexOf(key);
    return at < 0 ? null : this.values[at];
  }

  take(key: int): V | null {
    const at = this.indexOf(key);
    if (at < 0) return null;
    const value = this.values[at];
    this.deleteAt(at);
    return value;
  }

  delete(key: int): boolean {
    return this.deleteAt(this.indexOf(key));
  }
}

export class BytesMap<V> extends Ordered<Bytes, V> {
  protected hashAt(index: u32): u32 {
    return hashOfBytes(this.keys[index]);
  }

  protected find(key: Bytes): int {
    return this.indexOf(key);
  }

  indexOf(key: Uint8Array): int {
    if (this.slots.length === 0) return this.keys.findIndex(k => isSame(k, key));
    const mask = this.slots.length - 1;
    for (let at = hashOfBytes(key) & mask; ; at = (at + 1) & mask) {
      const found = this.slots[at] - 1;
      if (found < 0 || isSame(this.keys[found], key)) return found;
    }
  }

  has(key: Uint8Array): boolean {
    return this.indexOf(key) >= 0;
  }

  get(key: Uint8Array): View<V> | null {
    const at = this.indexOf(key);
    return at < 0 ? null : this.values[at];
  }

  delete(key: Uint8Array): boolean {
    return this.deleteAt(this.indexOf(key));
  }
}
