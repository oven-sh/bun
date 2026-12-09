import { Mirror } from "./mirror.ts";
import { $addressHash, $bitsOf, $ctz64, $hashOfKey, $holdsAddress, $vecClaim, $vecReserve, $vecSwap } from "./primitives.ts";
import { andNot, as8, choose, crc32c64, eq, equalBits, lane, load, max8, shuffle, simd128, splat8, u32x4 } from "./simd.ts";

declare function $isUsual(): boolean;
declare function $sameWord(a: unknown, b: unknown): boolean;

/** The same for what is the same key. */
function wordOf<K>(k: K, isListed: boolean): u64 {
  "use inline";
  if (typeof k === "string") return u64($hashOfText(k));
  if (typeof k === "number") {
    if (!$sameType(k, 0.5)) return wrapU64(i64(k));
    return Number.isSafeInteger(k) ? wrapU64(i64(k as int)) : k !== k ? 1n : $bitsOf(k);
  }
  if (typeof k === "boolean") return k ? 2n : 3n;
  if (k == null) return 4n;
  if ($isUsual() && $isDynamic(k)) return $wordOfAny(k);
  if ($isUsual() && "$face" in k) return $wordOfAny(k.$face());
  return typeof k === "bigint" ? $wordOfBig(k) : u64(isListed ? $hashOfKey(k) : $addressHash(k));
}

function scatter<K>(k: K, word: u64): u32 {
  "use inline";
  return typeof k === "string" ? int(word & 0x7fffffffn) : crc32c64(0, word);
}

/** Never 0. */
export function $hash<K>(k: K): u32 {
  return (scatter(k, wordOf(k, false)) & 0x7fffffff) | 0x40000000;
}

class Entry<K, V> implements Value {
  constructor(
    readonly key: K,
    public value: V,
    /** Of a string, or else 1. It is 0 once the entry is deleted. */
    public hash: u32,
  ) {}
}

// The table has rows of 16 words: 12 bytes, each a part of a hash or 0, a word that counts what has gone on to a later row, 12 places in the list.
const ROW = 16, PASSED = 3, PLACES = 4, USUAL = 9;
/** A list of so many places needs no table. */
const FEW = 16;

/** Where the last row begins, which is also a mask for where any does. */
type Last = Int<0, 2147483647>;

/** Objects lie at even distances. The upper bits of a product spread these evenly. */
function spread<K>(k: K): u32 {
  "use inline";
  return $isObject<K>() ? Math.imul($isUsual() && "$face" in k ? $hashOfKey(k.$face()) : $hashOfKey(k), 0x9e3779b1) >>> 0 : scatter(k, wordOf(k, true));
}

function rowOf<K>(hash: u32, last: Last): Last {
  "use inline";
  return ($isObject<K>() ? int(wrapU64(u64(hash) * u64(last + ROW)) >> 32n) : hash) & last;
}

function tagOf<K>(hash: u32): u8x16 {
  "use inline";
  return max8(shuffle(as8(u32x4($isObject<K>() ? hash : hash >>> 22, 0, 0, 0)), splat8(simd128(), 0)), splat8(simd128(), 1));
}

function tagged(table: Uint32Array, row: int, tag: u8x16): u64 {
  "use inline";
  return equalBits(as8(load(simd128(), table, row)), tag) & 0xfffn;
}

function only(place: u32): u8x16 {
  "use inline";
  return eq(as8(u32x4(0x03020100, 0x07060504, 0x0b0a0908, 0x0f0e0d0c)), splat8(simd128(), place & 15));
}

function enter<K>(table: Uint32Array, hash: u32, place: u32): void {
  const last: Last = table.length - ROW - PLACES, none = splat8(simd128(), 0);
  let row = rowOf<K>(hash, last), free = tagged(table, row, none);
  for (; free === 0n; free = tagged(table, row, none)) {
    table[row + PASSED]++;
    row = (row + ROW) & last;
  }
  const i = $ctz64(free) & 15;
  table[row + (i >> 2)] |= lane(tagOf<K>(hash), 0) << (i << 3);
  table[row + i + PLACES] = place;
}

function leave<K>(table: Uint32Array, hash: u32, place: u32): void {
  const last: Last = table.length - ROW - PLACES, tag = tagOf<K>(hash);
  for (let row = rowOf<K>(hash, last); ; row = (row + ROW) & last) {
    for (let some = tagged(table, row, tag); some !== 0n; some &= wrapU64(some - 1n)) {
      const i = $ctz64(some) & 15;
      if (table[row + i + PLACES] !== place) continue;
      table[row + (i >> 2)] &= ~(255 << (i << 3));
      table[row + i + PLACES] = 0;
      return;
    }
    table[row + PASSED]--;
  }
}

const DONE = 4294967296;

class Cursor<K, V> implements Value {
  at: int;
  epoch: int;
  constructor(readonly map: View<Map<K, V>>) {
    this.at = map.first - 1;
    this.epoch = map.epoch;
  }

  advance(): boolean {
    "use inline";
    const next = this.at + 1, isAsItWas = this.epoch === this.map.epoch;
    if (isAsItWas && next < this.map.list.length && this.map.list[next].hash !== 0) {
      this.at = next;
      return true;
    }
    this.at = isAsItWas && next >= this.map.list.length ? DONE : this.map.after(this.at, this.epoch);
    this.epoch = this.map.epoch;
    return this.at !== DONE;
  }
}

class Keys<K, V> implements Value {
  constructor(private readonly cursor: Cursor<K, V>) {}

  $next(): boolean {
    return this.cursor.advance();
  }

  $cur(): View<K> {
    return this.cursor.map.list[this.cursor.at].key;
  }
}

class Values<K, V> implements Value {
  constructor(private readonly cursor: Cursor<K, V>) {}

  $next(): boolean {
    return this.cursor.advance();
  }

  $cur(): View<V> {
    return this.cursor.map.list[this.cursor.at].value;
  }
}

class Pairs<K, V> implements Value {
  constructor(private readonly cursor: Cursor<K, V>) {}

  $next(): boolean {
    return this.cursor.advance();
  }

  $cur0(): View<K> {
    return this.cursor.map.list[this.cursor.at].key;
  }

  $cur1(): View<V> {
    return this.cursor.map.list[this.cursor.at].value;
  }

  $cur(): [View<K>, View<V>] {
    return [this.$cur0(), this.$cur1()];
  }
}

export class Map<K, V> implements Value {
  private list: Entry<K, V>[] = [];
  private table = new Uint32Array(0);
  /** While the table is empty: for each place a part of the hash, or 0. */
  private tags: u8x16 = splat8(simd128(), 0);
  private count: u32 = 0;
  /** All before it are deleted. */
  private first: u32 = 0;
  /** The list can get so long as it is. */
  private room: u32 = FEW;
  /** How often the entries have changed places, and of the last time, unless all went, how many have stayed before each place. */
  private epoch: int = 0;
  private kept: Box<Uint32Array> | null = null;
  /** The epoch that began when all went */
  private emptied: int = 0;
  private mirror: Mirror<K, V> = undefined;

  constructor(from?: Each<[K, V]>) {
    if (from == null) return;
    if ($sameType(from, this) && $isCopy<V>()) this.takeAfter(from);
    else for (const [k, v] of from) this.set(k, v);
  }

  private takeAfter(other: Map<K, V>): void {
    $vecReserve(this.list, other.list.length);
    for (const e of other.list) this.list.push(new Entry<K, V>(e.key, e.value, e.hash));
    this.table = other.table.slice();
    this.tags = other.tags;
    this.count = other.count;
    this.first = other.first;
    this.room = other.room;
  }

  get size(): u32 {
    return this.count;
  }

  /** One more than the index of the entry, or 0. */
  private find(key: K): usize {
    if ($sameType(key, "")) return this.findText(key);
    return this.look(spread<K>(key), e => $sameValueZero<K>(e.key, key), () => this.searchFor(key));
  }

  private findText(key: K): usize {
    const hash = $knownHash(key);
    return hash === 0 ? this.searchFor(key) : this.look(hash, e => e.hash === hash && $isTwin(e.key, key), () => this.searchFor(key));
  }

  private searchFor(key: K): usize {
    "use noinline";
    const hash = spread<K>(key);
    return this.search(hash, e => (typeof key !== "string" || e.hash === hash) && $sameValueZero<K>(e.key, key));
  }

  private findPart(key: $Part): usize {
    "use inline";
    return this.findIn(key.base, key.from, key.length);
  }

  private findIn(s: Str8 | Str16, from: u32, count: u32): usize {
    if (!(s instanceof Str8) || count > 16) return this.searchIn(s, from, count);
    const hash = $hashOfBytes(s, from, count);
    return this.look(hash, e => e.hash === hash && $isFewAt(s, from, count, e.key), () => this.searchIn(s, from, count));
  }

  /** At the first entry that it could be. Without a loop and without calls that come back, nothing has to be saved. */
  private look(hash: u32, isIt: (e: Entry<K, V>) => boolean, otherwise: () => usize): usize {
    "use inline";
    const table = this.table, last = table.length - ROW - PLACES, tag = tagOf<K>(hash);
    let place: u32;
    if (last < 0 || last > 2147483647) {
      const some = equalBits(this.tags, tag);
      if (some === 0n) return 0;
      place = $ctz64(some);
    } else {
      const row = rowOf<K>(hash, last), some = tagged(table, row, tag);
      if (some === 0n) return table[row + PASSED] === 0 ? 0 : otherwise();
      place = table[row + ($ctz64(some) & 15) + PLACES];
    }
    return isIt(this.list[place]) ? place + 1 : otherwise();
  }

  private searchIn(s: Str8 | Str16, from: u32, count: u32): usize {
    "use noinline";
    if (!(s instanceof Str8)) return this.find($copyOfPart(s, from, count));
    const hash = $hashOfBytes(s, from, count);
    return this.search(hash, e => e.hash === hash && $isAllAt(s, from, count, e.key));
  }

  private search(hash: u32, isIt: (e: Entry<K, V>) => boolean): usize {
    "use inline";
    const table = this.table, last = table.length - ROW - PLACES, tag = tagOf<K>(hash);
    if (last < 0 || last > 2147483647) {
      for (let some = equalBits(this.tags, tag); some !== 0n; some &= wrapU64(some - 1n)) {
        if (isIt(this.list[$ctz64(some)])) return $ctz64(some) + 1;
      }
      return 0;
    }
    for (let row = rowOf<K>(hash, last); ; row = (row + ROW) & last) {
      for (let some = tagged(table, row, tag); some !== 0n; some &= wrapU64(some - 1n)) {
        const place = table[row + ($ctz64(some) & 15) + PLACES];
        if (isIt(this.list[place])) return place + 1;
      }
      if (table[row + PASSED] === 0) return 0;
    }
  }

  has(key: K): boolean {
    return this.find(key) !== 0;
  }

  get(key: K): View<V> | undefined {
    const at = this.find(key);
    return at === 0 ? undefined : this.list[at - 1].value;
  }

  $has(key: $Part): boolean {
    "use inline";
    return this.findPart(key) !== 0;
  }

  $get(key: $Part): View<V> | undefined {
    "use inline";
    const at = this.findPart(key);
    return at === 0 ? undefined : this.list[at - 1].value;
  }

  $set(key: $Part, value: Own<V>): this {
    "use inline";
    const at = this.findPart(key);
    if (at !== 0) this.list[at - 1].value = value;
    else this.append(key.text(), value);
    if (this.mirror !== undefined) this.tell(at);
    return this;
  }

  /** The next entry for who was at `at` in `epoch`. */
  private after(at: int, epoch: int): int {
    "use noinline";
    if (at === DONE) return DONE;
    check(epoch === this.epoch || epoch + 1 === this.epoch || epoch < this.emptied);
    const kept = this.kept;
    let i = epoch === this.epoch ? at + 1 : kept === null || epoch < this.emptied ? 0 : kept[at + 1];
    while (i < this.list.length && this.list[i].hash === 0) i++;
    return i < this.list.length ? i : DONE;
  }

  private closeUp(): void {
    const kept = new Uint32Array(this.list.length + 1), table = this.table;
    let n = 0;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i], stays = e.hash === 0 ? 0 : 1;
      kept[i] = n;
      if ($isCopy<V>()) this.list[n] = new Entry<K, V>(e.key, e.value, e.hash);
      else $vecSwap(this.list, n, i);
      n += stays;
    }
    kept[this.list.length] = n;
    this.list.length = n;
    for (let row = 0; row + ROW <= table.length; row += ROW) for (let i = PLACES; i < ROW; i++) table[row + i] = kept[table[row + i]];
    this.kept = kept;
    this.first = 0;
    this.epoch++;
  }

  private hashAt(place: u32): u32 {
    "use inline";
    const e = this.list[place];
    return typeof e.key === "string" ? e.hash : spread<K>(e.key);
  }

  private makeRoom(): void {
    "use noinline";
    if (this.list.length >= this.count * 2 + 4) this.closeUp();
    let rows = this.table.length >>> 4;
    if (rows === 0 && this.list.length < FEW) {
      this.tags = splat8(simd128(), 0);
      for (let i = 0; i < this.list.length; i++) this.tags = choose(only(i), tagOf<K>(this.hashAt(i)), this.tags);
      return;
    }
    if (this.count + (this.count >>> 3) >= rows * USUAL) {
      rows = Math.max(rows * 2, 4);
      this.table = new Uint32Array(rows * ROW + PLACES);
      for (let i = 0; i < this.list.length; i++) if (this.list[i].hash !== 0) enter<K>(this.table, this.hashAt(i), i);
    }
    this.room = this.list.length + rows * USUAL - this.count;
  }

  private append(key: K, value: Own<V>): void {
    const hash = spread<K>(key);
    if (this.list.length >= this.room) this.makeRoom();
    if (this.table.length === 0) this.tags = choose(only(this.list.length), tagOf<K>(hash), this.tags);
    else enter<K>(this.table, hash, this.list.length);
    this.list.push(new Entry<K, V>(typeof key === "number" && key === 0 ? 0 : key, value, typeof key === "string" ? hash : 1));
    this.count++;
  }

  set(key: K, value: Own<V>): this {
    "use inline";
    const at = this.find(key);
    if (at !== 0) this.list[at - 1].value = value;
    else this.append(key, value);
    if (this.mirror !== undefined) this.tell(at);
    return this;
  }

  $hasAt(at: int, key: K): boolean {
    "use inline";
    return at < this.list.length && $sameWord(this.list[at].key, key) && this.list[at].hash !== 0;
  }

  $valueAt(at: int): View<V> {
    "use inline";
    return this.list[at].value;
  }

  $putAt(at: int, value: Own<V>): void {
    "use inline";
    this.list[at].value = value;
    if (this.mirror !== undefined) this.tell(at + 1);
  }

  /** What consists of it has been frozen. */
  $stiffens(): void {
    if (this.mirror !== undefined) this.mirror.freeze();
  }

  $mirror(it: Mirror<K, V>): void {
    this.mirror = it;
  }

  /** 0: of the last */
  private tell(at: usize): void {
    "use noinline";
    if (this.mirror === undefined) return;
    const e = this.list[(at === 0 ? this.list.length : at) - 1];
    this.mirror.put(e.key, e.value);
  }

  /** What is past the end is zero. */
  private letGo(place: u32): void {
    const list = this.list, end = list.length;
    $vecReserve(list, 1);
    $vecClaim(list, end + 1);
    list[place].value = list[end].value;
    $vecClaim(list, end);
  }

  private remove(key: K, place: u32): void {
    if (this.table.length === 0) this.tags = andNot(this.tags, only(place));
    else leave<K>(this.table, spread<K>(key), place);
    this.list[place].hash = 0;
    if (--this.count === 0 && $isCopy<V>()) return this.beginAgain();
    if ($isCopy<V>() && $holdsAddress<V>()) this.letGo(place);
    if (place === this.first) while (this.first < this.list.length && this.list[this.first].hash === 0) this.first++;
  }

  delete(key: K): boolean {
    "use inline";
    const at = this.find(key);
    if (at === 0) return false;
    this.remove(key, at - 1);
    if (this.mirror !== undefined) this.mirror.take(key);
    return true;
  }

  /** The table is empty. What has been deleted is let go. */
  private beginAgain(): void {
    this.list.length = 0;
    this.count = this.first = 0;
    this.room = this.table.length === 0 ? FEW : (this.table.length >>> 4) * USUAL;
    this.kept = null;
    this.emptied = ++this.epoch;
  }

  clear(): void {
    if (this.list.length + this.table.length === 0) return;
    if (this.table.length > this.list.length * 16) this.table = new Uint32Array(0);
    this.table.fill(0);
    this.tags = splat8(simd128(), 0);
    this.beginAgain();
    if (this.mirror !== undefined) this.mirror.clear();
  }

  keys(): Keys<K, V> {
    return new Keys<K, V>(new Cursor<K, V>(this));
  }

  values(): Values<K, V> {
    return new Values<K, V>(new Cursor<K, V>(this));
  }

  entries(): Pairs<K, V> {
    return new Pairs<K, V>(new Cursor<K, V>(this));
  }

  $iter(): Pairs<K, V> {
    return this.entries();
  }

  forEach(visit: (value: V, key: K) => void): void {
    for (const [k, v] of this) visit(v, k);
  }
}

export class Set<K> implements Value {
  private map = new Map<K, undefined>();

  constructor(from?: Each<K>) {
    if (from == null) return;
    if ($sameType(from, this)) this.map.takeAfter(from.map);
    else for (const k of from) this.add(k);
  }

  get size(): u32 {
    return this.map.count;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  $has(key: $Part): boolean {
    "use inline";
    return this.map.$has(key);
  }

  $add(key: $Part): this {
    "use inline";
    this.map.$set(key, undefined);
    return this;
  }

  add(key: K): this {
    "use inline";
    this.map.set(key, undefined);
    return this;
  }

  delete(key: K): boolean {
    "use inline";
    return this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }

  $mirror(it: Mirror<K, undefined>): void {
    this.map.$mirror(it);
  }

  keys(): Keys<K, undefined> {
    return this.map.keys();
  }

  values(): Keys<K, undefined> {
    return this.map.keys();
  }

  $iter(): Keys<K, undefined> {
    return this.map.keys();
  }

  forEach(visit: (key: K) => void): void {
    for (const k of this) visit(k);
  }
}
