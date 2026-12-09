import { $lastingAs, $lastingBytes } from "../primitives.ts";

type Bytes = Lasting<Uint8Array>;

export class ArrayBuffer {
  readonly $bytes: Bytes;
  /** What it can grow to */
  private room: Bytes | null = null;
  private isGone = false;
  private followers: (() => void)[] | null = null;

  constructor(from, options?) {
    if ($fits<Bytes>(from)) this.$bytes = from;
    else this.$bytes = new Uint8Array($lengthFor($numberOf(from)));
    if (options != null && "maxByteLength" in options && options.maxByteLength !== undefined) this.$mayGrowTo($lengthFor($numberOf(options.maxByteLength)));
  }

  $mayGrowTo(most: int): void {
    if (!$mentions("detaches()")) return check(false);
    if (this.$bytes.length > most) throw new RangeError("ArrayBuffer length exceeds maxByteLength option");
    const room = lasting<Uint8Array>(new Uint8Array(most));
    room.set(this.$bytes);
    this.room = room;
    this.$bytes = room.subarray(0, this.$bytes.length);
  }

  /** It is called when the bytes are others. */
  $tell(follower: Own<() => void>): void {
    check(!this.isGone);
    (this.followers ??= []).push(follower);
  }

  private become(bytes: Bytes): void {
    if (!$mentions("detaches()")) return check(false);
    this.$bytes = bytes;
    for (const follow of this.followers?.slice() ?? []) follow();
  }

  private moved(length: number | undefined, isFixed: boolean): ArrayBuffer {
    const count = length === undefined ? this.$bytes.length : $lengthFor(length), most = this.maxByteLength;
    if (this.isGone) throw new TypeError("Receiver is detached");
    const made = new ArrayBuffer(count);
    made.$bytes.set(this.$bytes.subarray(0, count));
    if (this.room !== null && !isFixed) made.$mayGrowTo(most);
    this.$detach();
    return made;
  }

  $detach(): void {
    this.isGone = true;
    this.become(new Uint8Array(0));
  }

  transfer(length?: number): ArrayBuffer {
    return this.moved(length, false);
  }

  transferToFixedLength(length?: number): ArrayBuffer {
    return this.moved(length, true);
  }

  static isView<T>(x: T): boolean {
    return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Typed || $classNameOf(it) === "DataView", "Typed DataView", (): boolean => false);
  }

  get byteLength(): int {
    return this.$bytes.length;
  }

  get maxByteLength(): int {
    return this.isGone || this.room === null ? this.$bytes.length : this.room.length;
  }

  get resizable(): boolean {
    return this.room !== null;
  }

  get detached(): boolean {
    return this.isGone;
  }

  resize(length: number): void {
    const room = this.room;
    if (room === null) throw new TypeError("ArrayBuffer is not resizable");
    if (length <= -1) throw new RangeError("newLength cannot be negative");
    const count = $lengthFor(length);
    if (this.isGone) throw new TypeError("Receiver is detached");
    if (count > room.length) throw new RangeError("ArrayBuffer resize failed with new byte length " + count);
    room.fill(0, count, this.$bytes.length);
    this.become(room.subarray(0, count));
  }

  $cloned(): ArrayBuffer {
    check(!this.isGone);
    const made = this.slice();
    if (this.room !== null) made.$mayGrowTo(this.maxByteLength);
    return made;
  }

  $show(p: $Printer): void {
    p.numbers("ArrayBuffer", this.$bytes);
  }

  slice(from: int = 0, to: int = this.$bytes.length): ArrayBuffer {
    if (this.isGone) throw new TypeError("Receiver is detached");
    return new ArrayBuffer(lasting<Uint8Array>(this.$bytes.slice(from, to)));
  }

  $cloned(): ArrayBuffer {
    return this.slice();
  }
}

export type ArrayBufferLike = ArrayBuffer;

function $lengthFor(n: number, size: int = 1): int {
  if (n <= -1) throw new RangeError("length cannot be negative");
  if (n >= 2 ** 53) throw new RangeError("length larger than (2 ** 53) - 1");
  return $itemsThatFit($integerOf(n), size);
}

function lasting<A>(a: Lasting<A>): Lasting<A> {
  return a;
}

function bytesOf<T, A>(a: Lasting<A>): Bytes {
  if ($fits<Bytes>(a)) return a;
  return $lastingBytes<T, A>(a);
}

function indexFor(n: number, name: string): int {
  if (n <= -1) throw new RangeError(name + " cannot be negative");
  if (n >= 2 ** 53) throw new RangeError(name + " larger than (2 ** 53) - 1");
  return $integerOf(n > 2 ** 48 ? 2 ** 48 + (n % 8) : n);
}

function partOf<T, A>(whole: ArrayBuffer, size: int, name: string, offset: number, count: number | undefined): Lasting<A> {
  const all = whole.$bytes.length, at = indexFor(offset, "byteOffset"), length = count === undefined ? undefined : indexFor(count, "length");
  if (whole.detached) throw new TypeError("Buffer is already detached");
  if (at % size !== 0) throw new RangeError("byteOffset modulo TypedArray.BYTES_PER_ELEMENT must be 0");
  if (length === undefined && all % size !== 0 && !whole.resizable) throw new RangeError("ArrayBuffer length minus the byteOffset is not a multiple of the element size");
  if (length !== undefined && length > all) throw new RangeError("Length out of range of buffer");
  const end = length === undefined ? all - (Math.max(all - at, 0) % size) : at + length * size;
  if (at > all || end > all) throw new RangeError("Length out of range of buffer");
  if ($fits<Lasting<A>>(whole.$bytes)) return whole.$bytes.subarray(at, end);
  return $lastingAs<T, A>(whole.$bytes.subarray(at, end));
}

/** A typed array, as an object */
export abstract class $View<T, A> {
  private whole: ArrayBuffer | null = null;
  private start: int = 0;
  private isOutside = false;

  constructor(
    readonly $items: Lasting<A>,
    readonly BYTES_PER_ELEMENT: int,
  ) {}

  abstract $like(items: Lasting<A>, whole: ArrayBuffer | null, at: int): $View<T, A>;

  $lieIn(whole: ArrayBuffer | null, at: int, goesToTheEnd: boolean = false): void {
    this.whole = whole;
    this.start = at;
    if ($mentions("detaches()") && whole !== null) this.follow(whole, at, goesToTheEnd ? undefined : this.$items.length);
  }

  private follow(whole: ArrayBuffer, at: int, length: int | undefined): void {
    whole.$tell(() => {
      this.isOutside = whole.detached || at + (length ?? 0) * this.BYTES_PER_ELEMENT > whole.byteLength;
      this.start = this.isOutside ? 0 : at;
      this.$items = this.isOutside ? this.$items.subarray(0, 0) : partOf<T, A>(whole, this.BYTES_PER_ELEMENT, "", at, length);
    });
  }

  $mustBeThere(): void {
    if (this.isOutside) throw new TypeError("Underlying ArrayBuffer has been detached from the view or out-of-bounds");
  }

  get buffer(): ArrayBuffer {
    const whole = this.whole ?? new ArrayBuffer(bytesOf<T, A>(this.$items));
    if (whole !== this.whole) this.$lieIn(whole, 0);
    return whole;
  }

  $all(): Bytes {
    return bytesOf<T, A>(this.$items);
  }

  /** `copy` is for its buffer. */
  $copiedBy(copy: (whole: unknown) => unknown): unknown {
    const whole = this.whole;
    if (whole === null || !($fits<Bytes>(this.$items) || $mentions("buffer") || $mentions("ArrayBuffer"))) return this.$plainlyLike(this.$items.slice(), null, 0);
    const made = copy(whole) as ArrayBuffer;
    return this.$plainlyLike(partOf<T, A>(made, this.BYTES_PER_ELEMENT, "", this.start, this.$items.length), made, this.start);
  }

  $plainlyLike(items: Lasting<A>, whole: ArrayBuffer | null, at: int): $View<T, A> {
    return this.$like(items, whole, at);
  }

  $laidIn(whole: ArrayBuffer): $View<T, A> {
    return this.$like(partOf<T, A>(whole, this.BYTES_PER_ELEMENT, "", this.start, this.$items.length), whole, this.start);
  }

  get $liesIn(): ArrayBuffer | null {
    return this.whole;
  }

  get byteOffset(): int {
    return this.start;
  }

  get byteLength(): int {
    return this.$items.length * this.BYTES_PER_ELEMENT;
  }

  $subarray(from: int, to: int): $View<T, A> {
    check(this.whole?.resizable !== true && !this.isOutside);
    return this.$like(this.$items.subarray(from, to), $fits<Bytes>(this.$items) || $mentions("buffer") ? this.buffer : this.whole, this.start + $relative(from, this.$items.length) * this.BYTES_PER_ELEMENT);
  }

  $slice(from: int, to: int): $View<T, A> {
    return this.$like(this.$items.slice(from, to), null, 0);
  }
}

function copyTo(to, from, at: int, what: string): void {
  if ($sameType(to, from)) to.set(from, at);
  else if (($classNameOf(to) === "BigInt64Array" || $classNameOf(to) === "BigUint64Array") !== ($classNameOf(from) === "BigInt64Array" || $classNameOf(from) === "BigUint64Array")) throw new TypeError("Content types of source and " + what + " are different");
  else to.set(from, at);
}

function as<S, T>(like: S, made: T): S {
  return made as S;
}

function itemFor(items, v: unknown) {
  const one = items.slice(0, 1);
  $putOrMore(one, 0, v, undefined);
  return one[0];
}

export abstract class $View$more<T, A> {
  $clonedBy(copy) {
    return as(this, this.$laidIn(copy(this.buffer)));
  }

  subarray(from: int = 0, to: int = this.$items.length) {
    return as(this, this.$subarray(from, to));
  }

  slice(from: int = 0, to: int = this.$items.length) {
    return as(this, this.$slice(from, to));
  }

  set(from, at: int = 0): void {
    $asMade(from, it => {
      if (at < 0) throw new RangeError("Offset should not be negative");
      if ($isUntyped() && ($kindOf(it) === $Kind.Primitive || $kindOf(it) === $Kind.Record) && it != null) return this.set($itemsLike($vague(it)), at);
      if (it == null) return $notObject(it === null, "");
      if (($kindOf(it) === $Kind.Primitive || $kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Instance || $kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) && typeof it !== "string" && !$hasMember(it, "length")) return;
      if (at + it.length > this.$items.length) throw new RangeError("Range consisting of offset and length are out of bounds");
      if ("$liesIn" in it && !$sameType(it.$items, this.$items) && (it.$liesIn !== null || this.$liesIn !== null)) copyTo(this.$items, lasting(it.$items.slice()), at, "destination typed arrays");
      else if ("$items" in it) copyTo(this.$items, it.$items, at, "destination typed arrays");
      else if ($kindOf(it) === $Kind.Typed) copyTo(this.$items, it, at, "destination typed arrays");
      else if ($isTuple(it)) this.$items.set([...it], at);
      else this.$items.set(it, at);
    }, "List Typed", () => check(false));
  }

  map(make) {
    const made = lasting<A>(this.$items.slice());
    for (let i = 0; i < made.length; i++) made[i] = make(this.$items[i], i, this);
    return as(this, this.$like(made, null, 0));
  }

  filter(keep: (x: T, i: int) => unknown) {
    const kept = $collect(this.$items).filter((x, i) => keep(x, i)), made = lasting<A>(this.$items.slice(0, kept.length));
    made.set(kept);
    return as(this, this.$like(made, null, 0));
  }

  with(i: int, v) {
    return as(this, this.$plainlyLike(this.$items.with(i, v), null, 0));
  }

  toSorted(order?: (a: T, b: T) => number) {
    return as(this, this.$plainlyLike(this.$items.slice(), null, 0)).sort(order);
  }

  toReversed() {
    return as(this, this.$plainlyLike(this.$items.slice(), null, 0)).reverse();
  }

  fill(v, from: int = 0, to: int = this.$items.length) {
    if (!$isDynamic(v)) this.$items.fill(v, from, to);
    else if (this.$items.length > 0) this.$items.fill(itemFor(this.$items, v), from, to);
    return this;
  }

  copyWithin(to: int, from: int, end: int = this.$items.length) {
    this.$items.copyWithin(to, from, end);
    return this;
  }

  reverse() {
    this.$items.reverse();
    return this;
  }

  sort(order?: (a: T, b: T) => number) {
    this.$items.sort(order);
    return this;
  }

  keys(): $Count {
    return new $Count(this.$items.length);
  }

  values(): Generator<T> {
    return $lastingItems<T, Lasting<A>>(this.$items);
  }

  [Symbol.iterator](): Generator<T> {
    return $lastingItems<T, Lasting<A>>(this.$items);
  }

  *entries(): Generator<[int, T]> {
    for (let i = 0; i < this.$items.length; i++) yield [i, this.$items[i]];
  }
}

export class $Uint8Array extends $View<u8, Uint8Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<u8, Uint8Array>(from, 1, "Uint8Array", at, length, count => new Uint8Array(count)), 1);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Uint8Array>): $Uint8Array {
    return new $Uint8Array(items);
  }

  $like(items: Lasting<Uint8Array>, whole: ArrayBuffer | null, at: int): $View<u8, Uint8Array> {
    const made = new $Uint8Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

function clamped(x: number): u8 {
  if (!(x > 0)) return 0;
  if (x >= 255) return 255;
  // The sum rounds to even.
  return ((x + 2 ** 52 - 2 ** 52) & 255) >>> 0;
}

function clampedItems(from, at: number, length: number | undefined): Bytes {
  if ($fits<Bytes>(from)) return from;
  return $asMade(from, (it): Bytes => {
    if (typeof it === "number" || it instanceof ArrayBuffer) return itemsFor<u8, Uint8Array>(it, 1, "Uint8ClampedArray", at, length, count => new Uint8Array(count));
    const all = itemsFor<f64, Float64Array>(from, 8, "Uint8ClampedArray", 0, undefined, count => new Float64Array(count)), made = lasting<Uint8Array>(new Uint8Array(all.length));
    for (let i = 0; i < all.length; i++) made[i] = clamped(all[i]);
    return made;
  });
}

export class $Uint8ClampedArray extends $View<u8, Uint8Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(clampedItems(from, at, length), 1);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  $like(items: Bytes, whole: ArrayBuffer | null, at: int): $View<u8, Uint8Array> {
    const made = new $Uint8ClampedArray(items);
    made.$lieIn(whole, at);
    return made;
  }

  $put(i: int, x: number): void {
    this.$items[i] = clamped(x);
  }
}

export abstract class $Uint8ClampedArray$more {
  set(from, at: int = 0): void {
    $asMade(from, it => check($kindOf(it) === $Kind.List || $kindOf(it) === $Kind.Typed));
    const all = new $Uint8ClampedArray($collect(from));
    if (at < 0 || at + all.$items.length > this.$items.length) throw new RangeError("Range consisting of offset and length are out of bounds");
    this.$items.set(all.$items, at);
  }

  map(make) {
    const made = this.$slice(0, this.$items.length);
    for (let i = 0; i < made.$items.length; i++) made.$items[i] = clamped(make(this.$items[i], i, this));
    return as(this, made);
  }

  fill(v: number, from: int = 0, to: int = this.$items.length) {
    this.$items.fill(clamped(v), from, to);
    return this;
  }

  with(i: int, v: number) {
    return new $Uint8ClampedArray(lasting<Uint8Array>(this.$items.with(i, clamped(v))));
  }
}

export class $Int8Array extends $View<i8, Int8Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<i8, Int8Array>(from, 1, "Int8Array", at, length, count => new Int8Array(count)), 1);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Int8Array>): $Int8Array {
    return new $Int8Array(items);
  }

  $like(items: Lasting<Int8Array>, whole: ArrayBuffer | null, at: int): $View<i8, Int8Array> {
    const made = new $Int8Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $Uint16Array extends $View<u16, Uint16Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<u16, Uint16Array>(from, 2, "Uint16Array", at, length, count => new Uint16Array(count)), 2);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Uint16Array>): $Uint16Array {
    return new $Uint16Array(items);
  }

  $like(items: Lasting<Uint16Array>, whole: ArrayBuffer | null, at: int): $View<u16, Uint16Array> {
    const made = new $Uint16Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $Int16Array extends $View<i16, Int16Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<i16, Int16Array>(from, 2, "Int16Array", at, length, count => new Int16Array(count)), 2);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Int16Array>): $Int16Array {
    return new $Int16Array(items);
  }

  $like(items: Lasting<Int16Array>, whole: ArrayBuffer | null, at: int): $View<i16, Int16Array> {
    const made = new $Int16Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $Uint32Array extends $View<u32, Uint32Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<u32, Uint32Array>(from, 4, "Uint32Array", at, length, count => new Uint32Array(count)), 4);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Uint32Array>): $Uint32Array {
    return new $Uint32Array(items);
  }

  $like(items: Lasting<Uint32Array>, whole: ArrayBuffer | null, at: int): $View<u32, Uint32Array> {
    const made = new $Uint32Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $Int32Array extends $View<i32, Int32Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<i32, Int32Array>(from, 4, "Int32Array", at, length, count => new Int32Array(count)), 4);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Int32Array>): $Int32Array {
    return new $Int32Array(items);
  }

  $like(items: Lasting<Int32Array>, whole: ArrayBuffer | null, at: int): $View<i32, Int32Array> {
    const made = new $Int32Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $Float32Array extends $View<f32, Float32Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<f32, Float32Array>(from, 4, "Float32Array", at, length, count => new Float32Array(count)), 4);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Float32Array>): $Float32Array {
    return new $Float32Array(items);
  }

  $like(items: Lasting<Float32Array>, whole: ArrayBuffer | null, at: int): $View<f32, Float32Array> {
    const made = new $Float32Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $Float64Array extends $View<number, Float64Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<number, Float64Array>(from, 8, "Float64Array", at, length, count => new Float64Array(count)), 8);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<Float64Array>): $Float64Array {
    return new $Float64Array(items);
  }

  $like(items: Lasting<Float64Array>, whole: ArrayBuffer | null, at: int): $View<number, Float64Array> {
    const made = new $Float64Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $BigInt64Array extends $View<i64, BigInt64Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<i64, BigInt64Array>(from, 8, "BigInt64Array", at, length, count => new BigInt64Array(count)), 8);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<BigInt64Array>): $BigInt64Array {
    return new $BigInt64Array(items);
  }

  $like(items: Lasting<BigInt64Array>, whole: ArrayBuffer | null, at: int): $View<i64, BigInt64Array> {
    const made = new $BigInt64Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

export class $BigUint64Array extends $View<u64, BigUint64Array> {
  constructor(from = 0, at: number = 0, length?: number) {
    super(itemsFor<u64, BigUint64Array>(from, 8, "BigUint64Array", at, length, count => new BigUint64Array(count)), 8);
    if (from instanceof ArrayBuffer) this.$lieIn(from, $integerOf(at), length === undefined);
  }

  static $of(items: Lasting<BigUint64Array>): $BigUint64Array {
    return new $BigUint64Array(items);
  }

  $like(items: Lasting<BigUint64Array>, whole: ArrayBuffer | null, at: int): $View<u64, BigUint64Array> {
    const made = new $BigUint64Array(items);
    made.$lieIn(whole, at);
    return made;
  }
}

function itemsFor<T, A>(from, size: int, name: string, at: number, length: number | undefined, make: (count: int) => Lasting<A>): Lasting<A> {
  if ($fits<Lasting<A>>(from)) return from;
  return $asMade(from, (it): Lasting<A> => {
    if (typeof it === "number") return make($lengthFor(it, size));
    if ($isUntyped() && $kindOf(it) === $Kind.Primitive) return make($lengthFor($numberOf(it), size));
    if (it instanceof ArrayBuffer) return partOf<T, A>(it, size, name, at, length);
    if ($kindOf(it) === $Kind.Record && $isUntyped()) return itemsFor<T, A>(Array.from($$toCollect($vague(it))), size, name, 0, undefined, make);
    if ($isDynamic(from) && !$isIterable(it)) return check(it == null), make(0);
    if ($kindOf(it) !== $Kind.List && $kindOf(it) !== $Kind.Typed) return itemsFor<T, A>($collect(it), size, name, 0, undefined, make);
    const made = make(it.length);
    let i = 0;
    if ("$items" in it) copyTo(made, it.$items, 0, "new typed array");
    else for (const x of it) made[i++] = x;
    return made;
  }, "ArrayBuffer Record Iterable", (): Lasting<A> => (check(false), make(0)));
}

export { $Uint8ClampedArray as Uint8ClampedArray, $Uint8Array as Uint8Array, $Int8Array as Int8Array, $Uint16Array as Uint16Array, $Int16Array as Int16Array };
export { $Uint32Array as Uint32Array, $Int32Array as Int32Array, $Float32Array as Float32Array, $Float64Array as Float64Array, $BigInt64Array as BigInt64Array, $BigUint64Array as BigUint64Array };
