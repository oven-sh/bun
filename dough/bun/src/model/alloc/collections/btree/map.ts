"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { Ref } from "../../../../../rust/core.ts";
import { type Aim, ToRef, oneOf } from "../../../../../rust/pointers.ts";
import { Vec, partitionPoint, pinned, vecOf } from "../../../../../rust/vec.ts";
import { int, subarray, u64 } from "dough";
import { boxU8sCmp, usizeAndUsizeCmpOrd2, usizeCmp, vecU8CmpOrd } from "../../../../common/answers.ts";
import { ThrownUsizeAndUsize } from "../../../../common/records.ts";
import type { Case } from "../../../../format/conformance/prettier.ts";
import type { FileChange } from "../../../../runtime/cli/pm-diff-command.ts";
import type { EitherWidth } from "../../../../text-diff/tokens.ts";

export class BTreeMap<K, V> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<Pinned<Vec<K>>>>>,
    readonly values: Inline<Pinned<Vec<Pinned<Vec<V>>>>>,
    public len: usize,
  ) {}

  moved(): BTreeMap<K, V> {
    return new BTreeMap<K, V>(this.keys.moved(), this.values.moved(), this.len);
  }

  become(this: Pinned<BTreeMap<K, V>>, other: BTreeMap<K, V>): void {
    this.keys.become(other.keys);
    this.values.become(other.values);
    this.len = other.len;
  }

  clone(this: Pinned<BTreeMap<string, string>>): BTreeMap<string, string> {
    return new BTreeMap<string, string>(
      vecOf(this.keys.all().map(x => pinned(x.clone()))),
      vecOf(this.values.all().map(x => pinned(x.clone()))),
      this.len,
    );
  }

  static default<K, V>(): BTreeMap<K, V> {
    "use inline";
    return new BTreeMap<K, V>(new Vec<Pinned<Vec<K>>>(), new Vec<Pinned<Vec<V>>>(), 0);
  }

  iterMut(this: Pinned<BTreeMap<string, string>>): IterMut {
    const all = this.keys.all();
    const all2 = this.values.all();
    const vec = pinned(new Vec<string>());
    for (const part of all) {
      for (const item of part.all()) vec.push(item);
    }
    const vec2 = pinned(new Vec<Aim<string>>());
    for (const part of all2) {
      const all = part.all();
      for (let i = 0; i < all.length; i++) vec2.push(oneOf(all, i));
    }
    return new IterMut(vec.all(), vec2.all());
  }

  iter(this: Pinned<BTreeMap<K, V>>): Iter<K, V> {
    "use inline";
    return new Iter<K, V>(new Range<K, V>(this.keys.all(), this.values.all(), /* from */ [0, 0], /* to */ [this.keys.length, 0]));
  }

  removeEntryBytes(this: Pinned<BTreeMap<Bytes, usize>>, key: Bytes): [Bytes, usize] | null {
    const placeOf2 = placeOf<Bytes>(this.keys.all(), key, boxU8sCmp);
    const place = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    if (place === null) return null;
    this.len--;
    return [taken(this.keys, place), taken(this.values, place)];
  }

  removeEntryUsizeAndUsize(this: Pinned<BTreeMap<[usize, usize], V>>, key: [usize, usize]): [[usize, usize], V] | null {
    const placeOf2 = placeOf<[usize, usize]>(this.keys.all(), key, usizeAndUsizeCmpOrd2);
    const place = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    if (place === null) return null;
    this.len--;
    return [taken(this.keys, place), taken(this.values, place)];
  }

  removeEntry<V extends { moved(): V }>(this: Pinned<BTreeMap<Pinned<Buf>, V>>, key: Pinned<Buf>): [Pinned<Buf>, V] | null {
    const placeOf2 = placeOf<Pinned<Buf>>(this.keys.all(), key, vecU8CmpOrd);
    const place = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    if (place === null) return null;
    this.len--;
    return [pinned(taken2(this.keys, place)), pinned(taken2(this.values, place))];
  }

  removeEntryBuf(this: Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>, key: Bytes): [Pinned<Buf>, Pinned<Buf>] | null {
    const placeOf2 = placeOf_VecU8U8s(this.keys.all(), key);
    const place = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    if (place === null) return null;
    this.len--;
    return [pinned(taken2(this.keys, place)), pinned(taken2(this.values, place))];
  }

  retain(this: Pinned<BTreeMap<K, V>>, f: (a: K, b: V) => boolean): void {
    const keys = pinned(this.keys.taken());
    const values = pinned(this.values.taken());
    const all = keys.all();
    const valuesAll = values.all();
    const vec = pinned(new Vec<K>());
    for (const part of all) {
      for (const item of part.all()) vec.push(item);
    }
    const vecAll = vec.all();
    const vec2 = pinned(new Vec<V>());
    for (const part of valuesAll) {
      for (const item of part.all()) vec2.push(item);
    }
    const all2 = vec2.all();
    const count = Math.min(vecAll.length, all2.length);
    for (let i = 0; i < count; i++) {
      const k = vecAll[i];
      const v: Gc<Ref<V>> = new Ref<V>(all2[i]);
      if (f(k, v.value)) {
        const end = this.keys.length;
        put<K>(this.keys, [end, 0], k);
        const it = v.value;
        const end2 = this.values.length;
        put<V>(this.values, [end2, 0], it);
      } else {
        this.len--;
      }
    }
  }

  retainU32(this: Pinned<BTreeMap<K, u32>>, f: (a: K, b: Aim<u32>) => boolean): void {
    const keys = pinned(this.keys.taken());
    const values = pinned(this.values.taken());
    const all = keys.all();
    const valuesAll = values.all();
    const vec = pinned(new Vec<K>());
    for (const part of all) {
      for (const item of part.all()) vec.push(item);
    }
    const vecAll = vec.all();
    const vec2 = pinned(new Vec<u32>());
    for (const part of valuesAll) {
      for (const item of part.all()) vec2.push(item);
    }
    const all2 = vec2.all();
    const count = Math.min(vecAll.length, all2.length);
    for (let i = 0; i < count; i++) {
      const k = vecAll[i];
      const v: Gc<Ref<u32>> = new Ref<u32>(all2[i]);
      if (f(k, new ToRef<u32>(v))) {
        const end = this.keys.length;
        put<K>(this.keys, [end, 0], k);
        const it = v.value;
        const end2 = this.values.length;
        put<u32>(this.values, [end2, 0], it);
      } else {
        this.len--;
      }
    }
  }

  insertBytes(this: Pinned<BTreeMap<Bytes, usize | null>>, key: Bytes, value: usize | null): usize | null | undefined {
    const result = placeOf<Bytes>(this.keys.all(), key, boxU8sCmp);
    if (!(result instanceof ThrownUsizeAndUsize)) {
      const [part, at] = result;
      const old = this.values.room[part].room[at];
      this.values.room[part].room[at] = value;
      return old;
    }
    const place = result.error;
    this.add(place, key, value);
    return undefined;
  }

  insert_2(this: Pinned<BTreeMap<K, usize>>, key: K, value: usize, cmp: (self: K, other: K) => int): usize | null {
    const result = placeOf<K>(this.keys.all(), key, cmp);
    if (!(result instanceof ThrownUsizeAndUsize)) {
      const [part, at] = result;
      const old = this.values.room[part].room[at];
      this.values.room[part].room[at] = value;
      return old;
    }
    const place = result.error;
    this.add(place, key, value);
    return null;
  }

  insert(this: Pinned<BTreeMap<K, V>>, key: K, value: V, cmp: (self: K, other: K) => int): V | null {
    const result = placeOf<K>(this.keys.all(), key, cmp);
    if (!(result instanceof ThrownUsizeAndUsize)) {
      const [part, at] = result;
      const old = this.values.room[part].room[at];
      this.values.room[part].room[at] = value;
      return old;
    }
    const place = result.error;
    this.add(place, key, value);
    return null;
  }

  insertUsizeAndUsize(
    this: Pinned<BTreeMap<[usize, usize], Lasting<Pinned<FileChange>[]>>>,
    key: [usize, usize],
    value: Lasting<Pinned<FileChange>[]>,
  ): Lasting<Pinned<FileChange>[]> | null {
    const result = placeOf<[usize, usize]>(this.keys.all(), key, usizeAndUsizeCmpOrd2);
    if (!(result instanceof ThrownUsizeAndUsize)) {
      const [part, at] = result;
      const old = this.values.room[part].room[at];
      this.values.room[part].room[at] = value;
      return old;
    }
    const place = result.error;
    this.addUsizeAndUsize(place, key, value);
    return null;
  }

  insertBuf(this: Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>, key: Pinned<Buf>, value: Pinned<Buf>): Pinned<Buf> | null {
    const result = placeOf<Pinned<Buf>>(this.keys.all(), key, vecU8CmpOrd);
    if (!(result instanceof ThrownUsizeAndUsize)) {
      const [part, at] = result;
      const old = pinned(this.values.room[part].room[at].moved());
      this.values.room[part].room[at].become(value);
      return old;
    }
    const place = result.error;
    this.add(place, key, value);
    return null;
  }

  add(this: Pinned<BTreeMap<K, V>>, place: [usize, usize], key: K, value: V): [usize, usize] {
    "use inline";
    this.len++;
    put<K>(this.keys, place, key);
    return put<V>(this.values, place, value);
  }

  addUsizeAndUsize(
    this: Pinned<BTreeMap<[usize, usize], Lasting<Pinned<FileChange>[]>>>,
    place: [usize, usize],
    key: [usize, usize],
    value: Lasting<Pinned<FileChange>[]>,
  ): [usize, usize] {
    "use inline";
    this.len++;
    put<[usize, usize]>(this.keys, place, key);
    return put_MutMutFileChanges(this.values, place, value);
  }
}

const MOST: usize = 128;

export function firstNot<K>(parts: Lasting<Pinned<Vec<K>>[]>, holds: (a: K) => boolean): [usize, usize] {
  const part = partitionPoint(parts, 0, parts.length, it => holds(it.room[it.length - 1]));
  let x: usize;
  if (part < parts.length) {
    const all = parts[part];
    x = partitionPoint(all.room, 0, all.length, it => holds(it));
  } else {
    x = 0;
  }
  return [part, x];
}

function firstNot_UsizeFn(parts: Lasting<Pinned<Vec<usize>>[]>, holds: (a: usize) => boolean): [usize, usize] {
  const part = partitionPoint(parts, 0, parts.length, it => holds(it.room[it.length - 1]));
  let x: usize;
  if (part < parts.length) {
    const all = parts[part];
    x = partitionPoint(all.room, 0, all.length, it => holds(it));
  } else {
    x = 0;
  }
  return [part, x];
}

export function placeOf<K>(
  parts: Lasting<Pinned<Vec<K>>[]>,
  key: K,
  cmp: (self: K, other: K) => int,
): [usize, usize] | ThrownUsizeAndUsize {
  const [part, at]: [usize, usize] = firstNot(parts, k => cmp(k, key) < 0);
  if (part < parts.length && cmp(parts[part].room[at], key) === 0) return [part, at];
  return new ThrownUsizeAndUsize([part, at]);
}

export function placeOf_UsizeUsize(parts: Lasting<Pinned<Vec<usize>>[]>, key: usize): [usize, usize] | ThrownUsizeAndUsize {
  const [part, at] = firstNot_UsizeFn(parts, k => usizeCmp(k, key) < 0);
  if (part < parts.length && usizeCmp(parts[part].room[at], key) === 0) return [part, at];
  return new ThrownUsizeAndUsize([part, at]);
}

export function placeOf_VecU8U8s(parts: Lasting<Pinned<Vec<Pinned<Buf>>>[]>, key: Bytes): [usize, usize] | ThrownUsizeAndUsize {
  const [part, at]: [usize, usize] = firstNot(parts, k => boxU8sCmp(k.bytes(), key) < 0);
  if (part < parts.length && boxU8sCmp(parts[part].room[at].bytes(), key) === 0) return [part, at];
  return new ThrownUsizeAndUsize([part, at]);
}

export function mapAfter<T>(parts: Lasting<Pinned<Vec<T>>[]>, given: [usize, usize]): [usize, usize] {
  "use inline";
  const [part, at] = given;
  if (at + 1 < parts[part].length) return [part, at + 1];
  return [part + 1, 0];
}

export function before<T>(parts: Lasting<Pinned<Vec<T>>[]>, given: [usize, usize]): [usize, usize] {
  "use inline";
  const [part, at] = given;
  if (at > 0) return [part, at - 1];
  return [part - 1, parts[part - 1].length - 1];
}

export function put<T>(parts: Pinned<Vec<Pinned<Vec<T>>>>, given: [usize, usize], it: T): [usize, usize] {
  let part: usize = given[0];
  let at: usize = given[1];
  if (part === parts.length) {
    if (part > 0 && parts.room[part - 1].length < MOST) {
      part--;
      at = parts.room[part].length;
    } else {
      parts.push(new Vec<T>());
    }
  } else if (parts.room[part].length === MOST) {
    const rest = pinned(parts.room[part].splitOff(0 + Math.trunc(MOST / 2)));
    parts.insert(part + 1, rest);
    if (at >= Math.trunc(MOST / 2)) {
      part++;
      at -= Math.trunc(MOST / 2);
    }
  }
  parts.room[part].insert(at, it);
  return [part, at];
}

function put_MutMutFileChanges(
  parts: Pinned<Vec<Pinned<Vec<Lasting<Pinned<FileChange>[]>>>>>,
  given: [usize, usize],
  it: Lasting<Pinned<FileChange>[]>,
): [usize, usize] {
  let part: usize = given[0];
  let at: usize = given[1];
  if (part === parts.length) {
    if (part > 0 && parts.room[part - 1].length < MOST) {
      part--;
      at = parts.room[part].length;
    } else {
      parts.push(new Vec<Lasting<Pinned<FileChange>[]>>());
    }
  } else if (parts.room[part].length === MOST) {
    const rest = pinned(parts.room[part].splitOff(0 + Math.trunc(MOST / 2)));
    parts.insert(part + 1, rest);
    if (at >= Math.trunc(MOST / 2)) {
      part++;
      at -= Math.trunc(MOST / 2);
    }
  }
  parts.room[part].insert(at, it);
  return [part, at];
}

export function taken<T>(parts: Pinned<Vec<Pinned<Vec<T>>>>, given: [usize, usize]): T {
  "use inline";
  const [part, at] = given;
  const it = parts.room[part].remove(at);
  if (parts.room[part].length === 0) parts.remove(part);
  return it;
}

function taken2<T extends { moved(): T }>(parts: Pinned<Vec<Pinned<Vec<T>>>>, given: [usize, usize]): Inline<T> {
  const [part, at] = given;
  const it = parts.room[part].remove(at);
  if (parts.room[part].length === 0) parts.remove(part);
  return it.moved();
}

export class Entry<K, V> implements Value {
  constructor(
    readonly map: Pinned<BTreeMap<K, V>>,
    readonly place: [usize, usize] | ThrownUsizeAndUsize,
    readonly key: K,
  ) {}

  orInsertWith(default_: () => V): V {
    const place = this.place;
    let part: usize;
    let at: usize;
    if (!(place instanceof ThrownUsizeAndUsize)) {
      part = place[0];
      at = place[1];
    } else {
      const place2 = place.error;
      const add = this.map.add(place2, this.key, default_());
      part = add[0];
      at = add[1];
    }
    return this.map.values.room[part].room[at];
  }
}

export class EntryU64AndEitherWidthU32 implements Value {
  constructor(
    public map: Pinned<BTreeMap<[u64, EitherWidth], u32>>,
    readonly place: [usize, usize] | ThrownUsizeAndUsize,
    readonly key: [u64, EitherWidth],
  ) {}
}

export class Range<K, V> implements Value {
  constructor(
    public keys: Lasting<Pinned<Vec<K>>[]>,
    readonly values: Lasting<Pinned<Vec<V>>[]>,
    public from: [usize, usize],
    public to: [usize, usize],
  ) {}
}

export class Iter<K, V> implements Value {
  constructor(readonly range: Inline<Pinned<Range<K, V>>>) {}
}

export class Keys<K, V> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K, V>>>) {}
}

export class IntoValues implements Value {
  constructor(readonly inner: Inline<Pinned<IntoIter<Pinned<Buf>, Pinned<Case>>>>) {}

  next(this: Pinned<IntoValues>): Pinned<Case> | null {
    "use inline";
    const buf = this.inner.next();
    if (buf === null) return null;
    return buf[1];
  }
}

export class Values<K, V> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K, V>>>) {}
}

export class IterMut implements Value {
  constructor(
    public first: Lasting<string[]>,
    public second: Lasting<Aim<string>[]>,
  ) {}

  next(this: Pinned<IterMut>): [string, Aim<string>] | null {
    const left = this.first;
    if (left.length > 0) this.first = subarray(left, 1);
    if (left.length === 0) return null;
    const x = left[0];
    const left2 = this.second;
    if (left2.length > 0) this.second = subarray(left2, 1);
    if (left2.length === 0) return null;
    const to = left2[0];
    return [x, to];
  }
}

export class IntoIter<K, V> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<K>>>,
    readonly values: Inline<Pinned<Vec<V>>>,
  ) {}

  next_2(this: Pinned<IntoIter<usize | null, V>>): [usize | null, V] | null {
    const x = this.keys.length > 0 ? this.keys.pop() : undefined;
    if (x === undefined) return null;
    if (this.values.length === 0) return null;
    const x2 = this.values.pop();
    return [x, x2];
  }

  next(this: Pinned<IntoIter<K, V>>): [K, V] | null {
    if (this.keys.length === 0) return null;
    const x = this.keys.pop();
    if (this.values.length === 0) return null;
    const x2 = this.values.pop();
    return [x, x2];
  }
}
