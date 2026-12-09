"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../../../rust/bytes.ts";
import { type ListLike, Vec, pinned, reversePart, vecOf } from "../../../../../rust/vec.ts";
import { bitOf, u64 } from "dough";
import { Places, declHash_126, equalsDecl, equalsFollowedKey, followedKeyHash_709 } from "../../../../ahead.ts";
import type { SplitIterator } from "../../../../bun-core/string/immutable.ts";
import { boxU8sEqPartialEq, partsHashOne, u32Hash, u8Hash, u8s4Hash } from "../../../../common/answers.ts";
import {
  OfBuf,
  type OfBufAndU8,
  type OfBytes2,
  OfBytes4,
  type OfBytesAndBoolean,
  type OfU32AndBindDecl,
} from "../../../../common/manuals.ts";
import { ownNext } from "../../../../common/traits.ts";
import type { OfVariableVariable, Variable } from "../../../../lint/semantic/variable.ts";
import { fxBuildHasherBuildHasher } from "../../../rustc-hash.ts";
import type { SemaAtom } from "../../../../sema/atom.ts";
import type { Decl } from "../../../../sema/bind/index.ts";
import type { Key, OfRelateKey } from "../../../../sema/check/relate.ts";
import type { FollowedKey, OfFollowedKey } from "../../../../sema/import-sites/alternatives.ts";
import type { FileId } from "../../../../sema/program.ts";
import type { HostLoader } from "../../../../sema/program/code-graph.ts";

export class HashSet<T, OfT extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }> implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly all: Inline<Pinned<Vec<T>>>,
    readonly ofT: OfT,
  ) {}

  moved(): HashSet<T, OfT> {
    return new HashSet<T, OfT>(this.places.moved(), this.all.moved(), this.ofT);
  }

  /** Of one that nothing uses any more */
  takeRoomOf(this: Pinned<HashSet<T, OfT>>, other: Pinned<HashSet<T, OfT>>): void {
    this.places.takeRoomOf(other.places);
    this.all.takeRoomOf(other.all);
  }

  /** The index of `value` in `all` */
  find(this: Pinned<HashSet<T, OfT>>, value: T): usize | null {
    return this.places.find(this.ofT.hashOne(value), i => this.ofT.eq(this.all.room[i], value));
  }

  has(this: Pinned<HashSet<T, OfT>>, value: T): boolean {
    "use inline";
    return this.find(value) !== null;
  }

  findBytes(this: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, value: Bytes): usize | null {
    return this.places.find(OfBytes4.hashOne(value), i => isSame(this.all.room[i].bytes(), value));
  }

  hasBytes(this: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, value: Bytes): boolean {
    "use inline";
    return this.findBytes(value) !== null;
  }

  swapWith(this: Pinned<HashSet<T, OfT>>, other: Pinned<HashSet<T, OfT>>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<HashSet<T, OfT>>, other: HashSet<T, OfT>): void {
    this.places.become(other.places);
    this.all.become(other.all);
  }

  clone(this: Pinned<HashSet<T, OfT>>): HashSet<T, OfT> {
    return new HashSet<T, OfT>(this.places.clone(), this.all.clone(), this.ofT);
  }

  clone_2(this: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>): HashSet<Pinned<Buf>, typeof OfBuf> {
    return new HashSet<Pinned<Buf>, typeof OfBuf>(this.places.clone(), vecOf(this.all.all().map(x => pinned(x.clone()))), this.ofT);
  }

  static default<T, OfT extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(ofT: OfT): Pinned<HashSet<T, OfT>> {
    return HashSet.default2(ofT);
  }

  cloneClone(this: Pinned<HashSet<T, OfT>>): Pinned<HashSet<T, OfT>> {
    return this.clone();
  }

  static default2<T, OfT extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(ofT: OfT): HashSet<T, OfT> {
    "use inline";
    return new HashSet<T, OfT>(Places.new(), new Vec<T>(), ofT);
  }

  drain(this: Pinned<HashSet<T, OfT>>): Drain<T> {
    const reversed = pinned(this.all.taken());
    this.places.clear();
    this.all.length = 0;
    reversePart(reversed.room, 0, reversed.length);
    return new Drain<T>(new IntoIter<T>(reversed.moved()));
  }

  retain_2(this: Pinned<HashSet<T, OfT>>, f: (a: T) => boolean): void {
    "use inline";
    const end = this.all.length;
    for (let at = end - 1; at >= 0; at--) {
      if (!f(this.all.room[at])) {
        this.places.remove(at);
        this.all.swapRemove(at);
      }
    }
  }

  retain(this: Pinned<HashSet<T, OfT>>, f: (a: T) => boolean): void {
    "use inline";
    const end = this.all.length;
    for (let at = end - 1; at >= 0; at--) {
      if (!f(this.all.room[at])) {
        this.places.remove(at);
        this.all.swapRemoveNumber(at);
      }
    }
  }

  remove<OfT extends { hashOne(self: u32): u64; eq(self: SemaAtom, other: SemaAtom): boolean }>(
    this: Pinned<HashSet<u32, OfT>>,
    value: u32,
  ): boolean {
    const state = fxBuildHasherBuildHasher();
    u32Hash(value, state);
    const at = this.places.find(state.finish(), i => this.all.room[i] === value);
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemoveNumber(at);
    return true;
  }

  remove_2<OfT extends { hashOne(self: [u32, u32]): u64; eq(self: [u32, u32], other: [u32, u32]): boolean }>(
    this: Pinned<HashSet<[u32, u32], OfT>>,
    value: [u32, u32],
  ): boolean {
    const state = fxBuildHasherBuildHasher();
    u32Hash(value[0], state);
    u32Hash(value[1], state);
    const at = this.places.find(state.finish(), i => {
      const item = this.all.room[i];
      return item[0] === value[0] && item[1] === value[1];
    });
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemoveNumber(at);
    return true;
  }

  removeFileIdAndBindDecl(this: Pinned<HashSet<[FileId, Decl], typeof OfU32AndBindDecl>>, value: [FileId, Decl]): boolean {
    const state = fxBuildHasherBuildHasher();
    u32Hash(value[0], state);
    declHash_126(value[1], state);
    const at = this.places.find(state.finish(), i => {
      const item = this.all.room[i];
      return item[0] === value[0] && equalsDecl(item[1], value[1]);
    });
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemoveNumber(at);
    return true;
  }

  removeFollowedKey(this: Pinned<HashSet<FollowedKey, typeof OfFollowedKey>>, value: FollowedKey): boolean {
    const state = fxBuildHasherBuildHasher();
    followedKeyHash_709(value, state);
    const at = this.places.find(state.finish(), i => equalsFollowedKey(this.all.room[i], value));
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemoveNumber(at);
    return true;
  }

  removeFound(this: Pinned<HashSet<T, OfT>>, value: T): boolean {
    const at = this.find(value);
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemoveNumber(at);
    return true;
  }

  removeKey(this: Pinned<HashSet<Key, typeof OfRelateKey>>, value: Key): boolean {
    const state = fxBuildHasherBuildHasher();
    value.hash2(state);
    const at = this.places.find(state.finish(), i => this.all.room[i].equals(value));
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemoveNumber(at);
    return true;
  }

  removeBytesAndBoolean(this: Pinned<HashSet<[Bytes, boolean], typeof OfBytesAndBoolean>>, value: [Bytes, boolean]): boolean {
    const state = fxBuildHasherBuildHasher();
    const all = value[0];
    state.writeUsize(all.length);
    state.write(all);
    state.writeU8(bitOf(value[1]));
    const at = this.places.find(state.finish(), i => {
      const item = this.all.room[i];
      return isSame(item[0], value[0]) && item[1] === value[1];
    });
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemove(at);
    return true;
  }

  removeVariable(this: Pinned<HashSet<Variable, typeof OfVariableVariable>>, value: Variable): boolean {
    const state = fxBuildHasherBuildHasher();
    value.hash2(state);
    const at = this.places.find(state.finish(), i => this.all.room[i].eq(value));
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemove(at);
    return true;
  }

  removeBufAndHostLoader(this: Pinned<HashSet<[Pinned<Buf>, HostLoader], typeof OfBufAndU8>>, value: [Pinned<Buf>, HostLoader]): boolean {
    const state = fxBuildHasherBuildHasher();
    const buffer = value[0];
    state.writeUsize(buffer.length);
    state.write(buffer.bytes());
    u8Hash(value[1], state);
    const at = this.places.find(state.finish(), i => {
      const item = this.all.room[i];
      const buffer = item[0];
      const buffer2 = value[0];
      return isSame(buffer.bytes(), buffer2.bytes()) && item[1] === value[1];
    });
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemove(at);
    return true;
  }

  removeBuf(this: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, value: Bytes): boolean {
    const state = fxBuildHasherBuildHasher();
    state.writeUsize(value.length);
    state.write(value);
    const at = this.places.find(state.finish(), i => isSame(this.all.room[i].bytes(), value));
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemove(at);
    return true;
  }

  remove_10(this: Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>, value: Pinned<Buf>): boolean {
    const state = fxBuildHasherBuildHasher();
    state.writeUsize(value.length);
    state.write(value.bytes());
    const at = this.places.find(state.finish(), i => isSame(this.all.room[i].bytes(), value.bytes()));
    if (at === null) return false;
    this.places.remove(at);
    this.all.swapRemove(at);
    return true;
  }

  insert(this: Pinned<HashSet<T, OfT>>, value: T): boolean {
    const hash = this.ofT.hashOne(value);
    if (this.places.find(hash, i => this.ofT.eq(this.all.room[i], value)) !== null) return false;
    this.all.push(value);
    this.places.add(hash);
    return true;
  }

  insert_2(this: Pinned<HashSet<Bytes, typeof OfBytes2>>, value: Bytes): boolean {
    const hash = partsHashOne(value, u8s4Hash);
    if (this.places.find(hash, i => boxU8sEqPartialEq(this.all.room[i], value)) !== null) return false;
    this.all.push(kept(value));
    this.places.add(hash);
    return true;
  }

  extend<I extends Lasting<T[]>>(this: Pinned<HashSet<T, OfT>>, all: I): void {
    "use inline";
    for (const it of all) this.insert(it);
  }

  extendVec<I extends ListLike<T>>(this: Pinned<HashSet<T, OfT>>, all: I): void {
    "use inline";
    for (const it of all.all()) this.insert(it);
  }

  extendHashSet(this: Pinned<HashSet<T, OfT>>, all: Pinned<HashSet<T, OfT>>): void {
    const iterator: Pinned<Iter<T>> = new Iter<T>(all.all.all(), 0);
    for (let it = iterator.next(); it !== null; it = iterator.next()) this.insert(it);
  }

  extend2<T, OfT extends { hashOne(self: T): u64; eq(astNodeNode: T, other: T): boolean }>(
    this: Pinned<HashSet<T, OfT>>,
    iter: T | null,
  ): void {
    "use inline";
    const all: Lasting<T[]> = iter !== null ? [iter] : [];
    for (const value of all) this.insert(value);
  }

  extend2IntoKeys<I extends { next(more: unknown): T | null }>(this: Pinned<HashSet<T, OfT>>, iter: I): void {
    for (let value: T | null = iter.next(ownNext); value !== null; value = iter.next(ownNext)) this.insert(value);
  }

  extend2Vec<I extends ListLike<T>>(this: Pinned<HashSet<T, OfT>>, iter: I): void {
    "use inline";
    for (const value of iter.all()) this.insert(value);
  }

  extend2_5<T, OfT extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(this: Pinned<HashSet<T, OfT>>, iter: [T]): void {
    "use inline";
    for (const value of [iter[0]] as const) this.insert(value);
  }

  extend2_7(this: Pinned<HashSet<T, OfT>>, iter: [T, T, T]): void {
    "use inline";
    for (const value of [iter[0], iter[1], iter[2]] as const) this.insert(value);
  }

  extend2HashSet(this: Pinned<HashSet<T, OfT>>, iter: Pinned<HashSet<T, OfT>>): void {
    reversePart(iter.all.room, 0, iter.all.length);
    const iterator: Pinned<IntoIter<T>> = new IntoIter<T>(iter.all.moved());
    while (iterator.reversed.length > 0) {
      const value = iterator.reversed.pop();
      this.insert(value);
    }
  }

  extend2Drain(this: Pinned<HashSet<T, OfT>>, iter: Pinned<Drain<T>>): void {
    "use inline";
    while (iter.inner.reversed.length > 0) {
      const value = iter.inner.reversed.pop();
      this.insert(value);
    }
  }

  extend2Bytes(this: Pinned<HashSet<Bytes, typeof OfBytes4>>, iter: Pinned<SplitIterator>): void {
    "use inline";
    for (let value = iter.next(); value !== null; value = iter.next()) this.insert(value);
  }
}

export class Iter<K> implements Value {
  constructor(
    public all: Lasting<K[]>,
    public at: usize,
  ) {}

  next(this: Pinned<Iter<K>>): K | null {
    "use inline";
    this.at++;
    const at = this.at - 1;
    return at < this.all.length ? this.all[at] : null;
  }
}

export class IntoIter<K> implements Value {
  constructor(readonly reversed: Inline<Pinned<Vec<K>>>) {}
}

export class Drain<K> implements Value {
  constructor(readonly inner: Inline<Pinned<IntoIter<K>>>) {}
}

export class Difference<T, U extends { hashOne(self: T): u64; eq(astNodeNode: T, other: T): boolean }> implements Value {
  constructor(
    readonly iter: Pinned<Iter<T>>,
    readonly other: Pinned<HashSet<T, U>>,
  ) {}
}
