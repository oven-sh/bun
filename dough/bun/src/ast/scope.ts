"use on demand";
import { type Bytes, NOTHING, isSame } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { ctz32 } from "../../rust/numbers.ts";
import { type Aim, Ptr, aim, oneOf } from "../../rust/pointers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { bitOf, copyOver, int, subarray, u64, wrapU64 } from "dough";
import { type AstRef, LOC_EMPTY, type Loc, REF_NONE, locDefault, refDefault } from "./index.ts";
import { StrictModeKind, storeRefAsPtr } from "./nodes.ts";
import { AstSymbol, Kind as AstSymbolKind } from "./symbol.ts";
import type { TSNamespaceScope } from "./ts.ts";
import { astAllocVec, astBox } from "../bun-alloc/index.ts";
import { vecSliceMut } from "../collections/vec-ext.ts";
import { EntryKind, HashTable, type Iter } from "../model/hashbrown/table.ts";
import { hash } from "../wyhash/index.ts";

class ToMemberOfMemberEntry extends Ptr<Member> {
  constructor(private readonly it: Pinned<MemberEntry>) {
    super();
  }

  get(): Member {
    return this.it.member;
  }

  set(x: Member): void {
    this.it.member = x;
  }
}

function getFirstOfMembersIter(membersIters: MembersIter): Lasting<Bytes[]> {
  switch (membersIters.kind) {
    case MembersIterKind.Inline:
      return membersIters.first;
    default:
      unreachable();
  }
}

function getSecondOfMembersIter(membersIters: MembersIter): Lasting<Member[]> {
  switch (membersIters.kind) {
    case MembersIterKind.Inline:
      return membersIters.second;
    default:
      unreachable();
  }
}

function getThirdOfMembersIter(membersIter: MembersIter): usize {
  switch (membersIter.kind) {
    case MembersIterKind.Inline:
      return membersIter.third;
    default:
      unreachable();
  }
}

function withThirdOfMembersIter(membersIter: MembersIter, value: usize): MembersIter {
  switch (membersIter.kind) {
    case MembersIterKind.Inline:
      return { kind: MembersIterKind.Inline, first: membersIter.first, second: membersIter.second, third: value };
    default:
      unreachable();
  }
}

/**
 * One binding of a scope in a `Members.Table`: its name (a slice of the
 * source text or the lexer's string table, which outlive the arena holding
 * the scope), the name's `Members.hash`, and the symbol.
 */
export class MemberEntry implements Value {
  constructor(
    public name: Bytes,
    readonly hash: u32,
    public member: Member,
  ) {}

  copy(): MemberEntry {
    return new MemberEntry(this.name, this.hash, this.member);
  }
}

/**
 * Up to `N` bindings, hashes first so that a lookup that misses (the common
 * case while resolving an identifier up the scope chain) reads one cache
 * line. Scopes start with `N = 4` (most have no more) and move to `N = 8`
 * before becoming a table.
 */
class InlineMembers<N extends number> implements Value {
  constructor(
    readonly hashes: Inline<Lasting<u32[]>, N>,
    public len: u32,
    readonly members: Inline<Lasting<Member[]>, N>,
    readonly names: Inline<Lasting<Bytes[]>, N>,
  ) {}

  moved(): InlineMembers<N> {
    return new InlineMembers<N>(this.hashes.slice(), this.len, this.members.slice(), this.names.slice());
  }

  static new(): InlineMembers<4> {
    "use inline";
    return new InlineMembers<4>(
      /* hashes */ [0, 0, 0, 0],
      /* len */ 0,
      /* members */ [MEMBER_EMPTY, MEMBER_EMPTY, MEMBER_EMPTY, MEMBER_EMPTY],
      /* names */ [NOTHING, NOTHING, NOTHING, NOTHING],
    );
  }

  static new8(): InlineMembers<8> {
    "use inline";
    return new InlineMembers<8>(
      /* hashes */ new Array<u32>(8).fill(0),
      /* len */ 0,
      new Array<Member>(8).fill(MEMBER_EMPTY),
      /* names */ new Array<Bytes>(8).fill(NOTHING),
    );
  }

  /** Bit `i` set: entry `i` has this hash. */
  matches(this: Pinned<InlineMembers<N>>, hash: u32): u32 {
    "use inline";
    let mask: u32 = 0;
    const all = this.hashes;
    for (let i = 0; i < 4; i++) {
      const h = all[i];
      mask = (mask | (bitOf(h === hash) << i)) >>> 0;
    }
    return (mask & (((1 << this.len) >>> 0) - 1)) >>> 0;
  }

  /** Bit `i` set: entry `i` has this hash. */
  matches8(this: Pinned<InlineMembers<N>>, hash: u32): u32 {
    "use inline";
    let mask: u32 = 0;
    const all = this.hashes;
    for (let i = 0; i < 8; i++) {
      const h = all[i];
      mask = (mask | (bitOf(h === hash) << i)) >>> 0;
    }
    return (mask & (((1 << this.len) >>> 0) - 1)) >>> 0;
  }

  find(this: Pinned<InlineMembers<N>>, hash: u32, name: Bytes): usize | null {
    let mask: u32 = this.matches(hash);
    while (mask !== 0) {
      const i = ctz32(mask);
      if (isSame(this.names[i], name)) return i;
      mask = (mask & (mask - 1)) >>> 0;
    }
    return null;
  }

  find8(this: Pinned<InlineMembers<N>>, hash: u32, name: Bytes): usize | null {
    let mask: u32 = this.matches8(hash);
    while (mask !== 0) {
      const i = ctz32(mask);
      if (isSame(this.names[i], name)) return i;
      mask = (mask & (mask - 1)) >>> 0;
    }
    return null;
  }

  /** Caller checks `len < N`. */
  push(this: Pinned<InlineMembers<N>>, hash: u32, name: Bytes): usize {
    "use inline";
    const i = this.len;
    this.hashes[i] = hash;
    this.names[i] = name;
    this.members[i] = Member.default();
    this.len = (this.len + 1) >>> 0;
    return i;
  }

  grow(this: Pinned<InlineMembers<N>>): InlineMembers<8> {
    const out = pinned(InlineMembers.new8());
    const n = this.len;
    copyOver(out.hashes, 0, subarray(this.hashes, 0, n));
    copyOver(out.members, 0, subarray(this.members, 0, n));
    copyOver(out.names, 0, subarray(this.names, 0, n));
    out.len = this.len;
    return out.moved();
  }
}

export function membersDefault(): Members {
  return { kind: MembersKind.Empty };
}

/**
 * A scope's bindings by name. Most scopes bind a handful of names, so they
 * start as a short inline array and only become a hash table past
 * `INLINE_MAX`. Both live in `AstAlloc` (freed with the arena holding the
 * `Scope`; a `Scope`'s `Drop` never runs).
 */
export const enum MembersKind {
  Empty,
  /** In declaration order. */
  Small,
  Inline,
  Table,
}
export type Members =
  | { readonly kind: MembersKind.Empty }
  | { readonly kind: MembersKind.Small; readonly value: Pinned<InlineMembers<4>> }
  | { readonly kind: MembersKind.Inline; readonly value: Pinned<InlineMembers<8>> }
  | { readonly kind: MembersKind.Table; readonly value: Pinned<HashTable<Pinned<MemberEntry>>> };

class MembersGetOrPut implements Value {
  constructor(
    readonly foundExisting: boolean,
    readonly valuePtr: Aim<Member>,
  ) {}
}

export const enum MembersIterKind {
  Inline,
  Table,
}
export type MembersIter =
  | { readonly kind: MembersIterKind.Inline; readonly first: Lasting<Bytes[]>; readonly second: Lasting<Member[]>; readonly third: usize }
  | { readonly kind: MembersIterKind.Table; readonly value: Pinned<Iter> };

export function membersIterNext(self: Ref<MembersIter>): [Bytes, Member] | null {
  const x = self.value;
  if (x.kind === MembersIterKind.Inline) {
    const all = getFirstOfMembersIter(self.value);
    const at = getThirdOfMembersIter(self.value);
    if (at >= all.length) return null;
    const item = all[at];
    const item2 = getSecondOfMembersIter(self.value)[getThirdOfMembersIter(self.value)];
    self.value = withThirdOfMembersIter(self.value, getThirdOfMembersIter(self.value) + 1);
    return [item, item2];
  }
  const memberEntry = x.value.next();
  return memberEntry !== null ? [memberEntry.name, memberEntry.member] : null;
}

export function MEMBERS_EMPTY(): Members {
  return { kind: MembersKind.Empty };
}

const MEMBERS_INLINE_MAX: usize = 8;

/**
 * The low 32 bits of wyhash. A match is always confirmed by comparing
 * the names. `Table` feeds `hashbrown` the value widened, since it takes
 * its tag from the top bits.
 */
export function membersHash(name: Bytes): u32 {
  return int(hash(name) & 0xffffffffn);
}

function membersTableHash(hash: u32): u64 {
  "use inline";
  return wrapU64(u64(hash) << 32n) | u64(hash);
}

export function membersLen(self: Members): usize {
  "use inline";
  switch (self.kind) {
    case MembersKind.Empty:
      return 0;
    case MembersKind.Small:
      return self.value.len;
    case MembersKind.Inline:
      return self.value.len;
    case MembersKind.Table:
      return self.value.len();
  }
}

export function membersCount(self: Members): usize {
  "use inline";
  return membersLen(self);
}

export function membersIter(self: Members): MembersIter {
  switch (self.kind) {
    case MembersKind.Empty:
      return { kind: MembersIterKind.Inline, first: [], second: [], third: 0 };
    case MembersKind.Small: {
      const m = self.value;
      return { kind: MembersIterKind.Inline, first: subarray(m.names, 0, m.len), second: subarray(m.members, 0, m.len), third: 0 };
    }
    case MembersKind.Inline: {
      const m = self.value;
      return { kind: MembersIterKind.Inline, first: subarray(m.names, 0, m.len), second: subarray(m.members, 0, m.len), third: 0 };
    }
    case MembersKind.Table: {
      const table = self.value;
      return { kind: MembersIterKind.Table, value: pinned(table.iter()) };
    }
  }
}

export function membersGet(self: Members, name: Bytes): Member | null {
  return membersGetHashed(self, membersHash(name), name);
}

export function membersContainsKey(self: Members, name: Bytes): boolean {
  return membersGet(self, name) !== null;
}

function membersGetHashed(self: Members, hash: u32, name: Bytes): Member | null {
  switch (self.kind) {
    case MembersKind.Empty:
      return null;
    case MembersKind.Small: {
      const inline = self.value;
      const x = inline.find(hash, name);
      return x !== null ? inline.members[x] : null;
    }
    case MembersKind.Inline: {
      const inline = self.value;
      const find8 = inline.find8(hash, name);
      return find8 !== null ? inline.members[find8] : null;
    }
    case MembersKind.Table: {
      const table = self.value;
      const memberEntry = table.find(membersTableHash(hash), e => e.hash === hash && isSame(e.name, name));
      return memberEntry !== null ? memberEntry.member : null;
    }
  }
}

/** Room for about `n` members (the module scope, sized from the source). */
export function membersReserve(self: Ref<Members>, n: usize): void {
  "use inline";
  if (n > MEMBERS_INLINE_MAX) membersToTable(self, n);
}

function membersToTable(self: Ref<Members>, capacity: usize): void {
  const old = self.value;
  self.value = membersDefault();
  let table: Pinned<HashTable<Pinned<MemberEntry>>>;
  switch (old.kind) {
    case MembersKind.Table:
      table = old.value;
      break;
    case MembersKind.Empty:
      table = HashTable.withCapacityIn(capacity);
      break;
    case MembersKind.Small: {
      const inline = old.value;
      table = pinned(fill(inline, capacity));
      break;
    }
    case MembersKind.Inline: {
      const inline = old.value;
      table = pinned(fill(inline, capacity));
      break;
    }
  }
  self.value = { kind: MembersKind.Table, value: table } as Members;
}

function fill<N extends number>(inline: Pinned<InlineMembers<N>>, capacity: usize): HashTable<Pinned<MemberEntry>> {
  const table: Gc<Ref<Pinned<HashTable<Pinned<MemberEntry>>>>> = new Ref<Pinned<HashTable<Pinned<MemberEntry>>>>(
    HashTable.withCapacityIn(Math.max(capacity, MEMBERS_INLINE_MAX * 2)),
  );
  const end = inline.len;
  for (let i = 0; i < end; i++) {
    const entry = pinned(new MemberEntry(inline.names[i], inline.hashes[i], inline.members[i]));
    table.value.insertUniqueMemberEntry(membersTableHash(entry.hash), entry, e => membersTableHash(e.hash));
  }
  return table.value.moved();
}

/** The entry for `name`, inserted with `Member.default()` if absent. */
export function membersGetOrPutHashed(self: Ref<Members>, hash: u32, name: Bytes): MembersGetOrPut {
  for (;;) {
    const x = self.value;
    switch (x.kind) {
      case MembersKind.Empty:
        self.value = { kind: MembersKind.Small, value: astBox<Pinned<InlineMembers<4>>>(InlineMembers.new()) } as Members;
        break;
      case MembersKind.Small: {
        const inline = x.value;
        const found = inline.find(hash, name);
        if (found !== null || inline.len < 4) {
          const x = self.value;
          if (x.kind !== MembersKind.Small) unreachable();
          const inline2 = x.value;
          const i = found ?? inline2.push(hash, name);
          return new MembersGetOrPut(found !== null, oneOf(inline2.members, i));
        }
        const grown = pinned(inline.grow());
        self.value = { kind: MembersKind.Inline, value: astBox<Pinned<InlineMembers<8>>>(grown) } as Members;
        break;
      }
      case MembersKind.Inline: {
        const inline = x.value;
        const found = inline.find8(hash, name);
        if (found !== null || inline.len < MEMBERS_INLINE_MAX) {
          const x = self.value;
          if (x.kind !== MembersKind.Inline) unreachable();
          const inline2 = x.value;
          const i = found ?? inline2.push(hash, name);
          return new MembersGetOrPut(found !== null, oneOf(inline2.members, i));
        }
        membersToTable(self, MEMBERS_INLINE_MAX * 2);
        break;
      }
      case MembersKind.Table: {
        const table = x.value;
        const entry = table.entry(
          membersTableHash(hash),
          e => e.hash === hash && isSame(e.name, name),
          e => membersTableHash(e.hash),
        );
        if (entry.kind === EntryKind.Occupied) {
          const memberentry = entry.value.intoMut();
          return new MembersGetOrPut(true, new ToMemberOfMemberEntry(memberentry));
        }
        const memberentry = entry.value.insert_2(new MemberEntry(name, hash, Member.default())).intoMut();
        return new MembersGetOrPut(false, new ToMemberOfMemberEntry(memberentry));
      }
    }
  }
}

/** Insert or overwrite. */
export function membersPut(self: Ref<Members>, name: Bytes, member: Member): void {
  "use inline";
  const membersgetorput = membersGetOrPutHashed(self, membersHash(name), name);
  aim<Member>(membersgetorput.valuePtr, member);
}

export class Scope implements Value {
  constructor(
    public kind: Kind,
    public parent: Pinned<Scope> | null,
    /**
     * `AstVec` for the same reason as `members` above. Elements are `StoreRef`
     * so iteration yields safe `Deref` instead of `unsafe { child.as_ref() }`.
     */
    readonly children: Inline<Pinned<Vec<Pinned<Scope>>>>,
    public members: Members,
    /** `AstVec`: arena-backed. */
    readonly generated: Inline<Pinned<Vec<AstRef>>>,
    /**
     * This scope's index in the visit pass's pre-order walk and the index of
     * the last scope inside it, which `Ast.scopeUses` refers to.
     * `u32::MAX` for a scope the visit pass never entered.
     */
    public visitSpan: [u32, u32],
    public labelRef: AstRef,
    public labelStmtIsLoop: boolean,
    public containsDirectEval: boolean,
    public containsWith: boolean,
    public forbidArguments: boolean,
    public strictMode: StrictModeKind,
    public isAfterConstLocalPrefix: boolean,
    public tsNamespace: Pinned<TSNamespaceScope> | null,
  ) {}

  moved(): Scope {
    return new Scope(
      this.kind,
      this.parent,
      this.children.moved(),
      this.members,
      this.generated.moved(),
      this.visitSpan,
      this.labelRef,
      this.labelStmtIsLoop,
      this.containsDirectEval,
      this.containsWith,
      this.forbidArguments,
      this.strictMode,
      this.isAfterConstLocalPrefix,
      this.tsNamespace,
    );
  }

  become(this: Pinned<Scope>, other: Scope): void {
    this.kind = other.kind;
    this.parent = other.parent;
    this.children.become(other.children);
    this.members = other.members;
    this.generated.become(other.generated);
    this.visitSpan = other.visitSpan;
    this.labelRef = other.labelRef;
    this.labelStmtIsLoop = other.labelStmtIsLoop;
    this.containsDirectEval = other.containsDirectEval;
    this.containsWith = other.containsWith;
    this.forbidArguments = other.forbidArguments;
    this.strictMode = other.strictMode;
    this.isAfterConstLocalPrefix = other.isAfterConstLocalPrefix;
    this.tsNamespace = other.tsNamespace;
  }

  /**
   * All-empty `Scope` as a `const`. Used with struct-update syntax in the
   * parser's per-scope allocation hot path (`pushScopeForParsePass`
   * runs once per `{}` / function / class body) so the unspecified fields
   * are filled by a compile-time bit pattern instead of the runtime
   * `Default.default()` chain — i.e. no temporary `Scope` is constructed
   * and partially dropped, and `members`/`children`/`generated` come from a
   * const-folded zero header rather than three out-of-line `default()`
   * calls. `AstAlloc::vec` and `StringHashMap.newIn` are both `const fn`.
   */
  static EMPTY(): Pinned<Scope> {
    return new Scope(
      Kind.Block,
      /* parent */ null,
      /* children */ astAllocVec<Pinned<Scope>>(),
      MEMBERS_EMPTY(),
      /* generated */ astAllocVec<AstRef>(),
      /* visitSpan */ [0xffffffff, 0xffffffff],
      /* labelRef */ REF_NONE,
      /* labelStmtIsLoop */ false,
      /* containsDirectEval */ false,
      /* containsWith */ false,
      /* forbidArguments */ false,
      StrictModeKind.SloppyMode,
      /* isAfterConstLocalPrefix */ false,
      /* tsNamespace */ null,
    );
  }

  static default(): Scope {
    return Scope.EMPTY().moved();
  }

  /**
   * `(first, last)`: this scope and everything inside it, as visit-pass
   * pre-order indices. `null` if the visit pass did not enter and leave it.
   */
  getVisitSpan(this: Pinned<Scope>): [u32, u32] | null {
    "use inline";
    const [first, last] = this.visitSpan;
    return first !== 0xffffffff && first <= last ? [first, last] : null;
  }

  static getMemberHash(name: Bytes): u32 {
    return membersHash(name);
  }

  getMemberWithHash(this: Pinned<Scope>, name: Bytes, hashValue: u32): Member | null {
    return membersGetHashed(this.members, hashValue, name);
  }

  getOrPutMemberWithHash(this: Pinned<Scope>, name: Bytes, hashValue: u32): MembersGetOrPut {
    "use inline";
    const ref = new Ref<Members>(this.members);
    const result = membersGetOrPutHashed(ref, hashValue, name);
    this.members = ref.value;
    return result;
  }

  /**
   * Associated-fn form of `can_merge_symbols` taking the scope's `Kind`
   * by value instead of `&self`. Lets the parser hold a single-probe
   * `members.entry()` borrow across the merge decision without re-borrowing
   * the whole `Scope` (which would alias the live entry under Stacked
   * Borrows). The method body only ever read `this.kind`.
   */
  static canMergeSymbolKinds<IS_TYPESCRIPT_ENABLED extends Exact<boolean>>(
    scopeKind: Kind,
    existing: AstSymbolKind,
    new_: AstSymbolKind,
    isTypescriptEnabled: IS_TYPESCRIPT_ENABLED,
  ): SymbolMergeResult {
    if (existing === AstSymbolKind.Unbound) return SymbolMergeResult.ReplaceWithNew;
    if (isTypescriptEnabled) {
      // In TypeScript, imports are allowed to silently collide with symbols within
      // the module. Presumably this is because the imports may be type-only:
      //
      //   import {Foo} from 'bar'
      //   class Foo {}
      //
      if ((existing as AstSymbolKind) === AstSymbolKind.Import) return SymbolMergeResult.ReplaceWithNew;
      // "enum Foo {} enum Foo {}"
      // "namespace Foo { ... } enum Foo {}"
      if (
        new_ === AstSymbolKind.TsEnum &&
        ((existing as AstSymbolKind) === AstSymbolKind.TsEnum || (existing as AstSymbolKind) === AstSymbolKind.TsNamespace)
      )
        return SymbolMergeResult.ReplaceWithNew;
      // "namespace Foo { ... } namespace Foo { ... }"
      // "function Foo() {} namespace Foo { ... }"
      // "enum Foo {} namespace Foo { ... }"
      if (new_ === AstSymbolKind.TsNamespace) {
        switch (existing) {
          case AstSymbolKind.TsNamespace:
          case AstSymbolKind.TsEnum:
          case AstSymbolKind.HoistedFunction:
          case AstSymbolKind.GeneratorOrAsyncFunction:
          case AstSymbolKind.Class:
            return SymbolMergeResult.KeepExisting;
        }
      }
    }
    // "var foo; var foo;"
    // "var foo; function foo() {}"
    // "function foo() {} var foo;"
    // "function *foo() {} function *foo() {}" but not "{ function *foo() {} function *foo() {} }"
    if (
      AstSymbol.isKindHoistedOrFunction(new_) &&
      AstSymbol.isKindHoistedOrFunction(existing) &&
      (scopeKind === Kind.Entry ||
        (scopeKind as Kind) === Kind.FunctionBody ||
        (scopeKind as Kind) === Kind.FunctionArgs ||
        (new_ === existing && AstSymbol.isKindHoisted(existing)))
    )
      return SymbolMergeResult.ReplaceWithNew;
    // "get #foo() {} set #foo() {}"
    // "set #foo() {} get #foo() {}"
    if (
      ((existing as AstSymbolKind) === AstSymbolKind.PrivateGet && new_ === AstSymbolKind.PrivateSet) ||
      ((existing as AstSymbolKind) === AstSymbolKind.PrivateSet && new_ === AstSymbolKind.PrivateGet)
    )
      return SymbolMergeResult.BecomePrivateGetSetPair;
    if (
      ((existing as AstSymbolKind) === AstSymbolKind.PrivateStaticGet && new_ === AstSymbolKind.PrivateStaticSet) ||
      ((existing as AstSymbolKind) === AstSymbolKind.PrivateStaticSet && new_ === AstSymbolKind.PrivateStaticGet)
    )
      return SymbolMergeResult.BecomePrivateStaticGetSetPair;
    // "try {} catch (e) { var e }"
    if ((existing as AstSymbolKind) === AstSymbolKind.CatchIdentifier && new_ === AstSymbolKind.Hoisted)
      return SymbolMergeResult.ReplaceWithNew;
    // "function() { var arguments }"
    // "function() { let arguments }"
    if ((existing as AstSymbolKind) === AstSymbolKind.Arguments && new_ === AstSymbolKind.Hoisted) return SymbolMergeResult.KeepExisting;
    if ((existing as AstSymbolKind) === AstSymbolKind.Arguments && new_ !== AstSymbolKind.Hoisted)
      return SymbolMergeResult.OverwriteWithNew;
    return SymbolMergeResult.Forbidden;
  }

  recursiveSetStrictMode(this: Pinned<Scope>, kind: StrictModeKind): void {
    if (this.strictMode === StrictModeKind.SloppyMode) {
      this.strictMode = kind;
      const all = vecSliceMut(this.children);
      for (let i = 0; i < all.length; i++) storeRefAsPtr<Pinned<Scope>>(all[i])!.recursiveSetStrictMode(kind);
    }
  }

  kindStopsHoisting(this: Pinned<Scope>): boolean {
    return this.kind >= 6;
  }
}

export class Member implements Value {
  constructor(
    readonly ref_: AstRef,
    readonly loc: Loc,
  ) {}

  withRef(value: AstRef): Member {
    "use inline";
    return new Member(value, this.loc);
  }

  static default(): Member {
    return new Member(refDefault(), locDefault());
  }
}

const MEMBER_EMPTY: Member = new Member(REF_NONE, LOC_EMPTY);

export const enum SymbolMergeResult {
  Forbidden,
  ReplaceWithNew,
  OverwriteWithNew,
  KeepExisting,
  BecomePrivateGetSetPair,
  BecomePrivateStaticGetSetPair,
}

export function FromFrom(kind: Kind): string {
  switch (kind) {
    case Kind.Block:
      return "block";
    case Kind.With:
      return "with";
    case Kind.Label:
      return "label";
    case Kind.ClassName:
      return "class_name";
    case Kind.ClassBody:
      return "class_body";
    case Kind.CatchBinding:
      return "catch_binding";
    case Kind.Entry:
      return "entry";
    case Kind.FunctionArgs:
      return "function_args";
    case Kind.FunctionBody:
      return "function_body";
    default:
      return "class_static_init";
  }
}

export const enum Kind {
  Block,
  With,
  Label,
  ClassName,
  ClassBody,
  CatchBinding,
  Entry,
  FunctionArgs,
  FunctionBody,
  ClassStaticInit,
}
