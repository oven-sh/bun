"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { isCharBoundary } from "../../../../rust/texts.ts";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { builtinKinds, builtinMembers, builtinNames, esFeatureKinds, esFeatureMembers, esFeatureNames } from "../../../ahead.ts";
import { ReferenceKind, Trace, isEsm } from "../../utils/eslint-utils/reference-tracker.ts";

class MemberAsTrace<OfThis extends { kinds(): Lasting<[u16, u16, u16][]>; members(): Lasting<Member[]>; names(): string }> extends Trace {
  constructor(
    readonly it: Gc<Ref<Member>>,
    readonly ofThis: OfThis,
  ) {
    super();
  }

  info(a: ReferenceKind): u16 | null {
    return this.it.value.info(a, this.ofThis.kinds);
  }

  isEsm(): boolean {
    return isEsm<Member>(this.it.value);
  }

  member(a: usize): [string, Trace] | null {
    return this.it.value.member(a, this.ofThis);
  }

  get(a: Bytes): [string, Trace] | null {
    return this.it.value.get<OfThis>(a, this.ofThis);
  }
}

export class TableRootsDataBuiltinAsTrace extends Trace {
  constructor(readonly it: Pinned<Vec<Member>>) {
    super();
  }

  info(a: ReferenceKind): u16 | null {
    return rootsInfo(this.it, a);
  }

  isEsm(): boolean {
    return isEsm<Pinned<Vec<Member>>>(this.it);
  }

  member(a: usize): [string, Trace] | null {
    return rootsMember<typeof OfTableMemberDataBuiltinAsTrace>(this.it, a, OfTableMemberDataBuiltinAsTrace);
  }

  get(a: Bytes): [string, Trace] | null {
    return rootsGet<typeof OfTableMemberDataBuiltinAsTrace>(this.it, a, OfTableMemberDataBuiltinAsTrace);
  }
}

export class TableRootsEsFeatureAsTrace extends Trace {
  constructor(readonly it: Pinned<Vec<Member>>) {
    super();
  }

  info(a: ReferenceKind): u16 | null {
    return rootsInfo(this.it, a);
  }

  isEsm(): boolean {
    return isEsm<Pinned<Vec<Member>>>(this.it);
  }

  member(a: usize): [string, Trace] | null {
    return rootsMember<typeof OfTableMemberEsFeatureAsTrace>(this.it, a, OfTableMemberEsFeatureAsTrace);
  }

  get(a: Bytes): [string, Trace] | null {
    return rootsGet<typeof OfTableMemberEsFeatureAsTrace>(this.it, a, OfTableMemberEsFeatureAsTrace);
  }
}

export const NONE: u16 = 0xffff;

/** A contiguous range in one of a table's arrays: some bytes of the names, or some elements of an array. */
export class Part implements Value {
  constructor(
    readonly first: u16,
    readonly count: u8,
  ) {}

  static new(first: u16, count: u8): Part {
    return new Part(first, count);
  }

  range(): [usize, usize] {
    "use inline";
    const first = this.first;
    return [first, first + this.count];
  }

  /** This range of `Table.names`. */
  text(names: () => string): string {
    const text = names();
    const [from, to]: [usize, usize] = this.range();
    return from <= to && isCharBoundary(text, from) && isCharBoundary(text, to) ? text.slice(from, to) : "";
  }

  /** This range of `Table.members`. */
  members(members: () => Lasting<Member[]>): Lasting<Member[]> {
    const all = members();
    const [from, to]: [usize, usize] = this.range();
    return from <= to && to <= all.length ? subarray(all, from, to) : [];
  }
}

export const PART_EMPTY: Part = Part.new(0, 0);

/** A name in the table `T`, with its values and members. */
export class Member implements Value {
  constructor(
    readonly name: u16,
    readonly first: u16,
    readonly kinds: u16,
    readonly nameLen: u8,
    readonly count: u8,
  ) {}

  static new(name: Part, kinds: u16, members: Part): Member {
    "use inline";
    return new Member(name.first, members.first, kinds, name.count, members.count);
  }

  getName(names: () => string): string {
    return Part.new(this.name, this.nameLen).text(names);
  }

  members(members: () => Lasting<Member[]>): Lasting<Member[]> {
    return Part.new(this.first, this.count).members(members);
  }

  traced<OfThis extends { names(): string; kinds(): Lasting<[u16, u16, u16][]>; members(): Lasting<Member[]> }>(
    ofThis: OfThis,
  ): [string, Trace] {
    "use inline";
    return [this.getName(ofThis.names), new MemberAsTrace<OfThis>(boxed(this), ofThis)];
  }

  isCalled(name: Bytes, names: () => string): boolean {
    "use inline";
    return this.nameLen === name.length && isText(name, this.getName(names));
  }

  info(kind: ReferenceKind, kinds: () => Lasting<[u16, u16, u16][]>): u16 | null {
    const all = kinds();
    const at = this.kinds;
    if (at >= all.length) return null;
    const [read, call, construct] = all[at];
    let info: u16;
    switch (kind) {
      case ReferenceKind.Read:
        info = read;
        break;
      case ReferenceKind.Call:
        info = call;
        break;
      default:
        info = construct;
        break;
    }
    return info !== NONE ? info : null;
  }

  member<OfThis extends { members(): Lasting<Member[]>; names(): string; kinds(): Lasting<[u16, u16, u16][]> }>(
    index: usize,
    ofThis: OfThis,
  ): [string, Trace] | null {
    const all = this.members(ofThis.members);
    return index < all.length ? all[index].traced(ofThis) : null;
  }

  get<OfThis extends { members(): Lasting<Member[]>; names(): string; kinds(): Lasting<[u16, u16, u16][]> }>(
    name: Bytes,
    ofThis: OfThis,
  ): [string, Trace] | null {
    const result = this.members(ofThis.members).find(item => item.isCalled(name, ofThis.names)) ?? null;
    return result !== null ? result.traced(ofThis) : null;
  }
}

function rootsInfo(self: Pinned<Vec<Member>>, given: ReferenceKind): u16 | null {
  return null;
}

function rootsMember<OfThis extends { names(): string; kinds(): Lasting<[u16, u16, u16][]>; members(): Lasting<Member[]> }>(
  self: Pinned<Vec<Member>>,
  index: usize,
  ofThis: OfThis,
): [string, Trace] | null {
  "use inline";
  return index < self.length ? self.room[index].traced(ofThis) : null;
}

function rootsGet<OfThis extends { names(): string; kinds(): Lasting<[u16, u16, u16][]>; members(): Lasting<Member[]> }>(
  self: Pinned<Vec<Member>>,
  name: Bytes,
  ofThis: OfThis,
): [string, Trace] | null {
  const result = self.all().find(item => item.isCalled(name, ofThis.names)) ?? null;
  return result !== null ? result.traced(ofThis) : null;
}

class OfTableMemberDataBuiltinAsTrace {
  static names(): string {
    "use inline";
    return builtinNames();
  }

  static members(): Lasting<Member[]> {
    "use inline";
    return builtinMembers();
  }

  static kinds(): Lasting<[u16, u16, u16][]> {
    "use inline";
    return builtinKinds();
  }
}

class OfTableMemberEsFeatureAsTrace {
  static names(): string {
    "use inline";
    return esFeatureNames();
  }

  static members(): Lasting<Member[]> {
    "use inline";
    return esFeatureMembers();
  }

  static kinds(): Lasting<[u16, u16, u16][]> {
    "use inline";
    return esFeatureKinds();
  }
}
