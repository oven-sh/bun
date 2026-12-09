"use on demand";
"use among threads";
import { orderOfBytes } from "../../../../../rust/buf.ts";
import { type Bytes, cut, isSame } from "../../../../../rust/bytes.ts";
import { orderOf } from "../../../../../rust/core.ts";
import { pinned, sortPart, vecOf } from "../../../../../rust/vec.ts";
import { bitOf, int, load64, u64, wrapU64 } from "dough";
import { OF_TEXT_TABLE } from "../../../../common/tables.ts";
import { FxHasher } from "../../../../model/rustc-hash.ts";
import { type ClassRef, type MemberName, MemberNameKind, type ObjectMemberKind } from "../answers.ts";
import type { Queries } from "../inferred-from-use.ts";
import { atomBytes, files } from "../queries.ts";
import { LANES_START, type SemaLanes } from "./lanes.ts";
import type { FileId, Sym } from "../../../program.ts";
import { listDeref } from "../../../util.ts";

export const enum Tag {
  Anything,
  TypeVariable,
  Never,
  Undefined,
  Null,
  Boolean,
  BooleanLiteral,
  Number,
  NumberLiteral,
  NumericEnumMember,
  BigInt,
  BigIntLiteral,
  String,
  StringLiteral,
  TemplateLiteral,
  Symbol,
  AnyObject,
  Function,
  ClassConstructor,
  Array,
  Tuple,
  Builtin,
  Class,
  Object,
  Union,
  Int32,
  NamedObject,
  TypeLiteral,
  MappedType,
  ObjectLiteral,
  Intersection,
  Untrusted,
  BackReference,
  Cyclic,
  ConstructorFunctionInstance,
}

export function nameKeyCmp(self: NameKey, other: NameKey): int {
  if (self.kind === NameKeyKind.String && other.kind === NameKeyKind.String) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOfBytes(self0, arg10);
  }
  if (self.kind === NameKeyKind.Symbol && other.kind === NameKeyKind.Symbol) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOfBytes(self0, arg10);
  }
  if (self.kind === NameKeyKind.Private && other.kind === NameKeyKind.Private) {
    const self0 = self.value;
    const arg10 = other.value;
    return orderOfBytes(self0, arg10);
  }
  return orderOf(self.kind, other.kind);
}

export const enum NameKeyKind {
  String,
  Symbol,
  Private,
}
export type NameKey =
  | { readonly kind: NameKeyKind.String; readonly value: Bytes }
  | { readonly kind: NameKeyKind.Symbol; readonly value: Bytes }
  | { readonly kind: NameKeyKind.Private; readonly value: Bytes };

export class Description implements Value {
  constructor(readonly lanes: Inline<Pinned<SemaLanes>>) {}

  moved(): Description {
    return new Description(this.lanes.copy());
  }

  static new(tag: Tag): Description {
    const description = pinned(new Description(LANES_START.copy()));
    description.word(u64(tag));
    return description.moved();
  }

  word(this: Pinned<Description>, word: u64): void {
    this.lanes.add(word);
  }

  bytes(this: Pinned<Description>, bytes: Bytes): void {
    this.word(u64(bytes.length));
    const length = bytes.length;
    const count = Math.trunc(length / 8);
    const rest = cut(bytes, length - (length % 8));
    for (let i = 0; i < count; i++) {
      const word = bytes.subarray(i * 8, (i + 1) * 8);
      this.word(load64(word, 0));
    }
    let last: u64 = 0n;
    for (let index = 0; index < rest.length; index++) {
      const byte = rest[index];
      last |= wrapU64(u64(byte) << u64(8 * index));
    }
    this.word(last ^ wrapU64(u64(bytes.length) << 56n));
  }

  key(this: Pinned<Description>, key: [u64, u64]): void {
    this.word(key[0]);
    this.word(key[1]);
  }

  keys(this: Pinned<Description>, keys: Lasting<[u64, u64][]>): void {
    this.word(u64(keys.length));
    for (const key of keys) this.key(key);
  }

  file(this: Pinned<Description>, queries: Pinned<Queries>, file: FileId): void {
    const hasher = pinned(FxHasher.default());
    hasher.write(files(queries).module(file).path.pretty);
    this.word(hasher.finish());
  }

  symbol(this: Pinned<Description>, queries: Pinned<Queries>, symbol: Sym): void {
    const symbol2 = files(queries).canonical(symbol);
    const all = listDeref<Sym>(files(queries).parts(symbol2));
    const allSymbol = all.length > 0 ? all[0] : symbol2;
    this.file(queries, allSymbol.file);
    this.word(u64(allSymbol.id));
  }

  written(this: Pinned<Description>, written: [u64, u64] | null): void {
    if (written === null) {
      this.word(0n);
      return;
    }
    this.word(1n);
    this.key(written);
  }

  withName(this: Pinned<Description>, name: NameKey): void {
    let kind: u64;
    let bytes: Bytes;
    switch (name.kind) {
      case NameKeyKind.String: {
        const nameBytes = name.value;
        kind = 0n;
        bytes = nameBytes;
        break;
      }
      case NameKeyKind.Symbol: {
        const nameBytes = name.value;
        kind = 1n;
        bytes = nameBytes;
        break;
      }
      case NameKeyKind.Private: {
        const nameBytes = name.value;
        kind = 2n;
        bytes = nameBytes;
        break;
      }
    }
    this.word(kind);
    this.bytes(bytes);
  }

  member(this: Pinned<Description>, name: NameKey, kind: ObjectMemberKind, isOptional: boolean, written: [u64, u64] | null): void {
    this.withName(name);
    this.word(u64(kind));
    this.word(u64(bitOf(isOptional)));
    this.written(written);
  }
}

export function leaf(tag: Tag): [u64, u64] {
  return pinned(Description.new(tag)).lanes.value;
}

export function leafWord(tag: Tag, word: u64): [u64, u64] {
  const description = pinned(Description.new(tag));
  description.word(word);
  return description.lanes.value;
}

export function leafBytes(tag: Tag, bytes: Bytes): [u64, u64] {
  "use inline";
  const description = pinned(Description.new(tag));
  description.bytes(bytes);
  return description.lanes.value;
}

export function classDescription(queries: Pinned<Queries>, tag: Tag, class_: ClassRef): Description {
  const description = pinned(Description.new(tag));
  description.file(queries, class_.file);
  description.word(u64(class_.class_));
  return description.moved();
}

export function memberNameKey(queries: Pinned<Queries>, name: MemberName): NameKey {
  switch (name.kind) {
    case MemberNameKind.String: {
      const atom = name.value;
      return { kind: NameKeyKind.String, value: atomBytes(queries, atom) };
    }
    case MemberNameKind.Symbol: {
      const atom = name.value;
      return { kind: NameKeyKind.Symbol, value: atomBytes(queries, atom) };
    }
    case MemberNameKind.Private: {
      const atom = name.value;
      return { kind: NameKeyKind.Private, value: atomBytes(queries, atom) };
    }
  }
}

export function describeUntypedMembers(members: Lasting<[Bytes, ObjectMemberKind][]>): [u64, u64] {
  const count = countIfInOrder(members);
  if (count !== null) {
    const description = pinned(Description.new(Tag.Object));
    description.word(u64(count));
    for (const [name, kind] of members) description.member({ kind: NameKeyKind.String, value: name }, kind, false, null);
    description.word(0n);
    return description.lanes.value;
  }
  const members2 = pinned(vecOf(members.slice()));
  return describeListedUntypedMembers(members2.all());
}

/** The number of members, if each name comes after the one before it. */
function countIfInOrder(members: Lasting<[Bytes, ObjectMemberKind][]>): usize | null {
  let count: usize = 0;
  let before = OF_TEXT_TABLE;
  for (const [name] of members) {
    if (count !== 0 && orderOfBytes(before, name) >= 0) return null;
    before = name;
    count++;
  }
  return count;
}

function describeListedUntypedMembers(sorted: Lasting<[Bytes, ObjectMemberKind][]>): [u64, u64] {
  sortPart(sorted, 0, sorted.length, (x, y) => orderOfBytes(x[0], y[0]));
  let count: usize = 0;
  const end = sorted.length;
  for (let at = 0; at < end; at++) {
    const later = sorted[at];
    if (count > 0 && isSame(sorted[count - 1][0], later[0])) {
      sorted[count - 1] = later;
    } else {
      sorted[count] = later;
      count++;
    }
  }
  const description = pinned(Description.new(Tag.Object));
  description.word(u64(count));
  for (let i = 0; i < count; i++) {
    const [name, kind] = sorted[i];
    description.member({ kind: NameKeyKind.String, value: name }, kind, false, null);
  }
  description.word(0n);
  return description.lanes.value;
}
