"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Pulled, Vec, filled, pinned, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, copyOver } from "dough";
import { OfSymAndBoolean, OfU32AndBindDecl } from "../../common/manuals.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { OfU32, type SemaAtom, assignment_declaration, computed } from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  MemberOwnerKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_NAMESPACE_MODULE,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_REPLACEABLE_BY_METHOD,
  SYM_FLAGS_TRANSIENT,
  SYM_FLAGS_VALUE,
  type SymFlags,
  type SymbolId,
  equalsDecl,
  flagsOfMember,
  flagsOfProperty,
  replacesValueDeclaration,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir } from "./index.ts";
import { declaredMemberName } from "./shape.ts";
import { type AliasTarget, AliasTargetKind, resolveSymbol_Sym } from "./symbols.ts";
import {
  type ExprKind,
  ExprKindTag,
  FLAGS_STATIC,
  type MemberId,
  type PropKey,
  PropKeyKind,
  type Span,
  TypeNodeKindTag,
  isDynamicName,
  memberIdFrom,
  propIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type FileId, Sym, getExcludedSymbolFlags } from "../program.ts";
import { type List, type ListIter, ListKind, listDefault, listDeref, listIntoIter, listIntoVec } from "../util.ts";
import { newStored } from "./task.ts";

function cloneLateBoundConflict(lateBoundConflict: LateBoundConflict): LateBoundConflict {
  switch (lateBoundConflict.kind) {
    case LateBoundConflictKind.Duplicate:
      return {
        kind: LateBoundConflictKind.Duplicate,
        first: lateBoundConflict.first,
        second: pinned(lateBoundConflict.second.clone()),
        third: lateBoundConflict.third,
      };
    case LateBoundConflictKind.NotMerged:
      return {
        kind: LateBoundConflictKind.NotMerged,
        first: pinned(lateBoundConflict.first.clone()),
        second: pinned(lateBoundConflict.second.clone()),
        third: lateBoundConflict.third,
      };
    case LateBoundConflictKind.NonModuleEntity:
      return { kind: LateBoundConflictKind.NonModuleEntity, first: lateBoundConflict.first, second: lateBoundConflict.second };
  }
}

/** An error that `lateBindMember` or `combineSymbolTables` reports. */
export const enum LateBoundConflictKind {
  /**
   * From `lateBindMember`. Fields: the name, the declarations of the early- and late-bound
   * symbols with that name, and the declaration that conflicts with them.
   */
  Duplicate,
  /**
   * From `reportMergeSymbolError`. Fields: the early-bound symbol's declarations, the late-bound
   * symbol's declarations, and both symbols' flags.
   */
  NotMerged,
  /**
   * From `mergeSymbol`, error 2649. Fields: the late-bound symbol's first declaration, and the
   * early-bound symbol, which is also a namespace.
   */
  NonModuleEntity,
}
export type LateBoundConflict =
  | {
      readonly kind: LateBoundConflictKind.Duplicate;
      readonly first: SemaAtom;
      readonly second: Pinned<Vec<[FileId, Decl]>>;
      readonly third: [FileId, Decl];
    }
  | {
      readonly kind: LateBoundConflictKind.NotMerged;
      readonly first: Pinned<Vec<[FileId, Decl]>>;
      readonly second: Pinned<Vec<[FileId, Decl]>>;
      readonly third: SymFlags;
    }
  | { readonly kind: LateBoundConflictKind.NonModuleEntity; readonly first: [FileId, Decl]; readonly second: Sym };

/**
 * A symbol with `CheckFlagsLate`. If `combineSymbolTables` merged it with an early-bound symbol,
 * this is the clone of the early-bound symbol instead.
 */
class LateBoundSymbol implements Value {
  constructor(
    /** `symbol.Flags` */
    public flags: SymFlags,
    /** `symbol.Declarations`, the early-bound symbol's first. Skips the declarations of an early-bound alias's target. */
    public declarations: Pinned<Vec<[FileId, Decl]>>,
    /** `symbol.ValueDeclaration` */
    public valueDeclaration: [FileId, Decl] | null,
    /** `getMergedSymbol(symbol).CheckFlags&CheckFlagsLate != 0`. `cloneSymbol` doesn't copy the flag. */
    public isLate: boolean,
    public flagsOfDeclarations: SymFlags | null,
  ) {}

  moved(): LateBoundSymbol {
    return new LateBoundSymbol(this.flags, this.declarations, this.valueDeclaration, this.isLate, this.flagsOfDeclarations);
  }

  become(this: Pinned<LateBoundSymbol>, other: LateBoundSymbol): void {
    this.flags = other.flags;
    this.declarations = other.declarations;
    this.valueDeclaration = other.valueDeclaration;
    this.isLate = other.isLate;
    this.flagsOfDeclarations = other.flagsOfDeclarations;
  }

  clone(this: Pinned<LateBoundSymbol>): LateBoundSymbol {
    return new LateBoundSymbol(this.flags, this.declarations, this.valueDeclaration, this.isLate, this.flagsOfDeclarations);
  }
}

/**
 * The symbols that `getResolvedMembersOrExportsOfSymbol` adds to the binder's table for one side
 * of a container (members or exports).
 */
export class LateBoundSymbols implements Value {
  constructor(
    readonly symbols: Pinned<Records<LateBoundSymbol>>,
    /** Maps a declaration to its symbol's index in `symbols`. */
    readonly symbolOf: Pinned<HashMap<[FileId, Decl], u32, typeof OfU32AndBindDecl>>,
    /**
     * `mergeSymbol`: what replaces an early-bound alias in the table, by name. `Some` is the alias's
     * target, which the late-bound symbol was merged into. `null` is the late-bound symbol itself.
     */
    readonly replacedAliases: Pinned<Vec<[SemaAtom, Sym | null]>>,
    /**
     * Declarations with a late-bindable name whose `links.resolvedSymbol` another call had already
     * set. Their symbols are in that call's table.
     */
    readonly boundByAnotherCall: Pinned<Vec<[FileId, Decl]>>,
    readonly conflicts: Pinned<Vec<LateBoundConflict>>,
  ) {}

  clone(): LateBoundSymbols {
    const self = this;
    return new LateBoundSymbols(
      recordsOver<LateBoundSymbol>(recordsMade<LateBoundSymbol>(self.symbols.length, i => self.symbols.room[i].clone())),
      self.symbolOf.clone(),
      self.replacedAliases.clone(),
      self.boundByAnotherCall.clone(),
      vecOf<LateBoundConflict>(self.conflicts.all().map(x => cloneLateBoundConflict(x))),
    );
  }
}

function listOfDeclarations(declarations: Pinned<Vec<[FileId, Decl]>>): List<[FileId, Decl]> {
  "use inline";
  if (declarations.length === 1) {
    const only = declarations.room[0];
    return { kind: ListKind.One, value: only };
  }
  return { kind: ListKind.Shared, value: declarations.all() };
}

const RECENT_SIDES: usize = 64;

const NO_SIDE: [Sym, boolean] = [new Sym(0xffffffff, SYMBOL_ID_NONE), false];

export class LateBoundSides implements Value {
  constructor(
    readonly known: Inline<
      Pinned<HashMap<[Sym, boolean], Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null, typeof OfSymAndBoolean>>
    >,
    readonly recentWithoutMembers: Inline<Lasting<[Sym, boolean][]>, 64>,
  ) {}

  static default(): LateBoundSides {
    "use inline";
    return new LateBoundSides(HashMap.default2(OfSymAndBoolean), new Array<[Sym, boolean]>(64).fill(NO_SIDE));
  }

  static recentPositionOf(side: [Sym, boolean]): usize {
    "use inline";
    return (side[0].id * 2 + bitOf(side[1])) % RECENT_SIDES;
  }

  find(this: Pinned<LateBoundSides>, side: [Sym, boolean]): Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null | undefined {
    const at = LateBoundSides.recentPositionOf(side);
    const recentWithoutMember = this.recentWithoutMembers[at];
    if (recentWithoutMember[0].equals(side[0]) && recentWithoutMember[1] === side[1]) return null;
    const known = this.known.lookUp(side);
    if (known === undefined) return undefined;
    if (known === null) this.recentWithoutMembers[at] = side;
    return known !== null ? Rc.another(known.it) : null;
  }

  get(this: Pinned<LateBoundSides>, side: [Sym, boolean]): Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null | undefined {
    return this.known.lookUp(side);
  }

  contains(this: Pinned<LateBoundSides>, side: [Sym, boolean]): boolean {
    return this.known.has(side);
  }

  insert(
    this: Pinned<LateBoundSides>,
    side: [Sym, boolean],
    members: Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null,
  ): void {
    const at = LateBoundSides.recentPositionOf(side);
    const recentWithoutMember = this.recentWithoutMembers[at];
    if (recentWithoutMember[0].equals(side[0]) && recentWithoutMember[1] === side[1]) this.recentWithoutMembers[at] = NO_SIDE;
    this.known.insert_2(side, members);
  }

  retain(
    this: Pinned<LateBoundSides>,
    isKept: (a: [Sym, boolean], b: Ref<Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null>) => boolean,
  ): void {
    "use inline";
    copyOver(this.recentWithoutMembers, 0, filled(64, NO_SIDE));
    this.known.retainSymAndBoolean(isKept);
  }

  len(this: Pinned<LateBoundSides>): usize {
    return this.known.rows.keys.length;
  }
}

/** `SetValueDeclaration` */
function setValueDeclaration(valueDeclaration: Ref<[FileId, Decl] | null>, node: [FileId, Decl]): void {
  "use inline";
  const fileId = valueDeclaration.value;
  if (replacesValueDeclaration(fileId !== null ? fileId[1] : null, node[1])) valueDeclaration.value = node;
}

/**
 * `getSymbolOfDeclaration(declaration)` after resolving its parent's members. Returns the parent's
 * `LateBoundSymbols` and the symbol's index in it, or `null` if resolving didn't add the symbol.
 */
function lateBoundSymbol(
  self: Checker,
  file: FileId,
  declaration: Decl,
): [Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>>, usize] | null {
  const bound = checkerBound(self, file);
  const symbol = bound.symbolOfDeclaration(declaration);
  return lateBoundSymbolAmong(self, file, declaration, bound, symbol);
}

function symAmong(self: Checker, file: FileId, bound: Pinned<BoundInInArena>, id: SymbolId): Sym {
  "use inline";
  if ((bound.symbol(id).flags & SYM_FLAGS_MERGED) !== 0) return self.files.sym(file, id);
  return new Sym(file, id);
}

function lateBoundSymbolAmong(
  self: Checker,
  file: FileId,
  declaration: Decl,
  bound: Pinned<BoundInInArena>,
  symbol: SymbolId,
): [Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>>, usize] | null {
  if (symbolIdIsNone(symbol)) return null;
  const hir = checkerHir(self, file);
  const parent = bound.symbol(symbol).parent;
  const name = bound.symbol(symbol).name;
  let isStatic: boolean;
  switch (declaration.kind) {
    case DeclKind.Member: {
      const member = declaration.value;
      isStatic = (hir.members[member].flags & FLAGS_STATIC) !== 0;
      break;
    }
    case DeclKind.Expando:
      isStatic = true;
      break;
    case DeclKind.ThisProperty:
      if (symbolIdIsSome(parent)) {
        isStatic = bound.lookup(bound.symbol(parent).exports, name) === symbol;
        break;
      }
      isStatic = false;
      break;
    default:
      isStatic = false;
  }
  // `getLateBoundSymbol` calls `hasLateBindableName` before it requests the parent's members,
  // while their links are still empty. So a name whose type needs those members is circular
  // here, but not where the members are requested first.
  const key: PropKey =
    declaration.kind === DeclKind.Member
      ? hir.members[declaration.value].key
      : declaration.kind === DeclKind.Property
        ? hir.props[declaration.value].key
        : { kind: PropKeyKind.None };
  if ((name === computed && key.kind === PropKeyKind.Computed && declaredMemberName(self, file, key) === null) || symbolIdIsNone(parent))
    return null;
  const side = symAmong(self, file, bound, parent);
  const requestsMembersItself = name === computed && declaration.kind === DeclKind.Member;
  if (requestsMembersItself) self.lateBindingBySymbol.push([side, isStatic]);
  const late = lateBoundMembers(self, side, isStatic);
  if (requestsMembersItself) self.lateBindingBySymbol.length > 0 ? self.lateBindingBySymbol.pop() : null;
  if (late === null) return null;
  const lateSymbol = late.it.value.value.symbolOf.lookUp([file, declaration]);
  if (lateSymbol === undefined) return null;
  return [late, lateSymbol];
}

/** `declaration.Symbol().Declarations` */
function declarationsOfEarlyBoundSymbol(self: Checker, file: FileId, declaration: Decl, symbol: SymbolId): List<[FileId, Decl]> {
  const files = self.files;
  // "A symbol already exists, so don't add this as a declaration."
  if (symbolIdIsSome(symbol)) return files.declsOf(files.sym(file, symbol));
  if (declaration.kind === DeclKind.ThisProperty) return listDefault<[FileId, Decl]>();
  return { kind: ListKind.One, value: [file, declaration] };
}

export function flagsOfDeclarationsOfMember(self: Checker, file: FileId, declaration: Decl): SymFlags {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const early = bound.symbolOfDeclaration(declaration);
  const boundSymbolAmong = lateBoundSymbolAmong(self, file, declaration, bound, early);
  if (boundSymbolAmong !== null) {
    const [late, symbol] = boundSymbolAmong;
    const lateSymbol = late.it.value.value.symbols.room[symbol];
    const flagsOfDeclarations = lateSymbol.flagsOfDeclarations;
    if (flagsOfDeclarations !== null) return flagsOfDeclarations;
    const all = lateSymbol.declarations.all();
    const declarations: Pulled<[FileId, Decl]> = new Pulled<[u32, Decl]>(all);
    let sum: u32 = 0;
    while (!!declarations.has()) {
      const [, declaration] = declarations.take();
      const boundSymbol = bound.symbolOfDeclaration(declaration);
      let symFlags: SymFlags;
      if (symbolIdIsSome(boundSymbol)) {
        symFlags = bound.symbol(boundSymbol).flags;
      } else {
        done4: {
          if (declaration.kind === DeclKind.Property) {
            const property = declaration.value;
            const flags = flagsOfProperty(hir.props[property].kind);
            if (flags !== null) {
              const includes = flags[0];
              symFlags = includes;
              break done4;
            }
          }
          symFlags = 0;
        }
      }
      sum = (sum | symFlags) >>> 0;
    }
    lateSymbol.flagsOfDeclarations = sum;
    return sum;
  }
  if (boundSymbolAmong === null && symbolIdIsSome(early) && (bound.symbol(early).flags & SYM_FLAGS_MERGED) === 0)
    return bound.symbol(early).flags;
  const declarations = declarationsOfEarlyBoundSymbol(self, file, declaration, early);
  const all = listDeref<[FileId, Decl]>(declarations);
  const declarations2: Pulled<[FileId, Decl]> = new Pulled<[u32, Decl]>(all);
  let sum: u32 = 0;
  while (!!declarations2.has()) {
    const [, declaration] = declarations2.take();
    const symbol = bound.symbolOfDeclaration(declaration);
    let symFlags: SymFlags;
    if (symbolIdIsSome(symbol)) {
      symFlags = bound.symbol(symbol).flags;
    } else {
      done2: {
        if (declaration.kind === DeclKind.Property) {
          const property = declaration.value;
          const flags = flagsOfProperty(hir.props[property].kind);
          if (flags !== null) {
            const includes = flags[0];
            symFlags = includes;
            break done2;
          }
        }
        symFlags = 0;
      }
    }
    sum = (sum | symFlags) >>> 0;
  }
  return sum;
}

export function firstDeclarationOfMember(self: Checker, file: FileId, declaration: Decl): [FileId, Decl] | null {
  const bound = checkerBound(self, file);
  const early = bound.symbolOfDeclaration(declaration);
  const boundSymbolAmong = lateBoundSymbolAmong(self, file, declaration, bound, early);
  if (boundSymbolAmong !== null) {
    const [late, symbol] = boundSymbolAmong;
    const all = late.it.value.value.symbols.room[symbol].declarations;
    return all.length > 0 ? all.room[0] : null;
  }
  const declarations = declarationsOfEarlyBoundSymbol(self, file, declaration, early);
  const all = listDeref<[FileId, Decl]>(declarations);
  return all.length > 0 ? all[0] : null;
}

export function firstLateBoundDeclarationThat(
  self: Checker,
  file: FileId,
  declaration: Decl,
  isWanted: (a: Checker, b: [FileId, Decl]) => boolean,
): [FileId, Decl] | null {
  const bound = checkerBound(self, file);
  const early = bound.symbolOfDeclaration(declaration);
  const boundSymbolAmong = lateBoundSymbolAmong(self, file, declaration, bound, early);
  if (boundSymbolAmong === null) return null;
  const [late, symbol] = boundSymbolAmong;
  return late.it.value.value.symbols.room[symbol].declarations.all().find(item => isWanted(self, item)) ?? null;
}

/** `getSymbolOfDeclaration(declaration).Declarations` after resolving its parent's members. */
export function declarationsOfMember(self: Checker, file: FileId, declaration: Decl): List<[FileId, Decl]> {
  const bound = checkerBound(self, file);
  const early = bound.symbolOfDeclaration(declaration);
  const boundSymbolAmong = lateBoundSymbolAmong(self, file, declaration, bound, early);
  if (boundSymbolAmong !== null) {
    const [late, symbol] = boundSymbolAmong;
    return listOfDeclarations(late.it.value.value.symbols.room[symbol].declarations);
  }
  return declarationsOfEarlyBoundSymbol(self, file, declaration, early);
}

/** `EmitResolver.IsLateBound` */
export function isLateBound(self: Checker, file: FileId, m: MemberId): boolean {
  const boundSymbol = lateBoundSymbol(self, file, {
    kind: DeclKind.Member,
    value: m,
  });
  if (boundSymbol !== null) {
    const [late, symbol] = boundSymbol;
    return late.it.value.value.symbols.room[symbol].isLate;
  }
  return isLateBoundByAnotherCall(self, file, m);
}

/** `symbol.Flags`, `symbol.ValueDeclaration` and `symbol.Declarations` of a property's symbol. */
export function mergedSymbolOfProperty(self: Checker, sym: Sym): [SymFlags, [FileId, Decl] | null, List<[FileId, Decl]>] {
  const files = self.files;
  const boundOfProperty = checkerBound(self, sym.file);
  const property = boundOfProperty.symbol(sym.id);
  const isMerged = (property.flags & SYM_FLAGS_MERGED) !== 0;
  let declarations: List<[FileId, Decl]>;
  done: {
    if (property.decls.length === 1) {
      const only = property.decls[0];
      if (!isMerged) {
        declarations = { kind: ListKind.One, value: [sym.file, only] };
        break done;
      }
    }
    declarations = files.declsOf(sym);
  }
  const all = listDeref<[FileId, Decl]>(declarations);
  if (all.length === 0) return [property.flags, null, listDefault<[FileId, Decl]>()];
  const file = all[0][0];
  const first = all[0][1];
  const bound = file === sym.file ? boundOfProperty : checkerBound(self, file);
  const early = bound.symbolOfDeclaration(first);
  const boundSymbolAmong = lateBoundSymbolAmong(self, file, first, bound, early);
  if (boundSymbolAmong !== null) {
    const [late, symbol] = boundSymbolAmong;
    const lateSymbol = late.it.value.value.symbols.room[symbol];
    const declarations = listOfDeclarations(lateSymbol.declarations);
    return [lateSymbol.flags, lateSymbol.valueDeclaration, declarations];
  }
  const flags = property.flags;
  const fileId: [FileId, Decl] | null = isMerged
    ? files.valueDeclaration(sym)
    : property.valueDeclaration < property.decls.length
      ? [sym.file, property.decls[property.valueDeclaration]]
      : null;
  return [
    flags,
    fileId,
    symbolIdIsSome(early) && symAmong(self, file, bound, early).equals(sym)
      ? declarations
      : declarationsOfEarlyBoundSymbol(self, file, first, early),
  ];
}

/**
 * `getSymbolOfDeclaration(declaration).Declarations` as of now. `getLateBoundSymbol` resolves
 * the parent's members only for a `__computed` symbol. For any other symbol, `getMergedSymbol`
 * returns the binder's symbol until `combineSymbolTables` clones it.
 */
export function declarationsOfSymbolOfDeclaration(self: Checker, file: FileId, declaration: Decl): List<[FileId, Decl]> {
  const bound = checkerBound(self, file);
  const files = self.files;
  const symbol = bound.symbolOfDeclaration(declaration);
  if (symbolIdIsSome(symbol) && bound.symbol(symbol).name !== computed) {
    const parent = bound.symbol(symbol).parent;
    const isStatic = declaration.kind === DeclKind.Member && (checkerHir(self, file).members[declaration.value].flags & FLAGS_STATIC) !== 0;
    if (symbolIdIsSome(parent) && !self.lateBoundMembers.contains([files.sym(file, parent), isStatic]))
      return files.declsOf(files.sym(file, symbol));
  }
  return declarationsOfMember(self, file, declaration);
}

/**
 * Same as `declarationsOfSymbolOfDeclaration`, for use while `declaration` is being checked. By then
 * `checkIndexConstraints` has resolved the members of a class or interface, and `checkObjectLiteral` has
 * requested every member's symbol. `checkTypeLiteral` checks the members first.
 */
export function declarationsOfSymbolOfCheckedDeclaration(self: Checker, file: FileId, declaration: Decl): List<[FileId, Decl]> {
  if (declaration.kind === DeclKind.Member) {
    const m = declaration.value;
    if (checkerBound(self, file).memberOwner[m].kind === MemberOwnerKind.TypeLiteral)
      return declarationsOfSymbolOfDeclaration(self, file, declaration);
  }
  return declarationsOfMember(self, file, declaration);
}

/**
 * `getExportsOfSymbol(container)[name]` when the binder's table has the alias `early` there.
 * `null` means the late-bound symbol with that name.
 */
export function resolvedExportOfAlias(self: Checker, container: Sym, name: SemaAtom, early: Sym): Sym | null {
  const late = lateBoundMembers(self, container, true);
  if (late === null) return early;
  const all = late.it.value.value.replacedAliases.all();
  let found: [u32, Sym | null] | null = null;
  for (const item of all) {
    if (item[0] === name) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const replacedBy = found[1];
    return replacedBy;
  }
  return early;
}

/**
 * True if `m`, which has a late-bindable name, is missing from its container's table because
 * `lateBindMember` binds each declaration only once.
 */
export function isLateBoundByAnotherCall(self: Checker, file: FileId, m: MemberId): boolean {
  const bound = checkerBound(self, file);
  const symbol = bound.symbols.get(bound.memberSymbol[m]);
  if (symbol === null) return false;
  if (symbolIdIsNone(symbol.parent)) return false;
  const container = self.files.sym(file, symbol.parent);
  const isStatic = (checkerHir(self, file).members[m].flags & FLAGS_STATIC) !== 0;
  const late = lateBoundMembers(self, container, isStatic);
  if (late === null) return false;
  const decl: Decl = { kind: DeclKind.Member, value: m };
  return late.it.value.value.boundByAnotherCall.all().some(other => other[0] === file && equalsDecl(other[1], decl));
}

/** `getResolvedMembersOrExportsOfSymbol`, but returns only what it adds to the binder's tables. */
export function lateBoundMembers(
  self: Checker,
  container: Sym,
  isStatic: boolean,
): Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null {
  "use inline";
  const known = self.lateBoundMembers.find([container, isStatic]);
  if (known !== undefined) return known;
  return resolveLateBoundMembers(self, container, isStatic);
}

function resolveLateBoundMembers(
  self: Checker,
  container: Sym,
  isStatic: boolean,
): Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null {
  "use noinline";
  const files = self.files;
  // `links[resolutionKind] = earlySymbols` runs before the late-bound members are added, so a
  // recursive query gets only the early-bound members. If `symbol.Members` is nil, the links
  // stay nil too and a recursive query starts over. `symbol.Exports` is never nil: it has
  // `prototype`, or the symbol that `addLateBoundAssignmentDeclarationToSymbol` adds.
  if (isStatic || files.hasMembersTable(container)) self.lateBoundMembers.insert([container, isStatic], null);
  // `getMembersOfDeclaration`: the members with a dynamic name, each with its `decl.Symbol().Flags`.
  const computed = pinned(new Vec<[u32, Decl, PropKey, u32]>());
  const all = listDeref<[FileId, Decl]>(files.declsOf(container));
  for (const [file, decl] of all) {
    const hir = checkerHir(self, file);
    let members: Span<MemberId>;
    switch (decl.kind) {
      case DeclKind.Class: {
        const it = decl.value;
        members = hir.classes[it].members;
        break;
      }
      case DeclKind.Interface: {
        const it = decl.value;
        members = hir.interfaces[it].members;
        break;
      }
      case DeclKind.TypeLiteral: {
        const node = decl.value;
        const kind = hir.types[node].kind;
        if (kind.kind === TypeNodeKindTag.Object) {
          members = kind.value;
        } else {
          continue;
        }
        break;
      }
      case DeclKind.ObjectLiteral: {
        const e = decl.value;
        const kind = hir.exprs[e].kind;
        if (kind.kind !== ExprKindTag.Object) continue;
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = propIdFrom(i);
          const key = hir.props[p].key;
          if (!(key.kind === PropKeyKind.Computed && isDynamicName(hir, key.value))) continue;
          const flags = flagsOfProperty(hir.props[p].kind);
          if (flags !== null) {
            computed.push([file, { kind: DeclKind.Property, value: p }, hir.props[p].key, flags[0]]);
          }
        }
        continue;
      }
      default:
        continue;
    }
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const m = memberIdFrom(i);
      const key = hir.members[m].key;
      const propKey = key as PropKey;
      if (!(propKey.kind === PropKeyKind.Computed && isDynamicName(hir, propKey.value))) continue;
      const flags = flagsOfMember(hir.members[m]);
      if (flags !== null && ((hir.members[m].flags & FLAGS_STATIC) !== 0) === isStatic) {
        computed.push([file, { kind: DeclKind.Member, value: m }, hir.members[m].key, flags[0]]);
      }
    }
  }
  // `checkObjectLiteral` uses the exports as the binder produced them.
  if (isStatic && (files.flags(container) & SYM_FLAGS_OBJECT_LITERAL) === 0) {
    const assignments = files.export(container, assignment_declaration);
    if (assignments !== null) {
      const decls = listDeref<[FileId, Decl]>(files.declsOf(assignments));
      for (const [file, decl] of decls) {
        const hir = checkerHir(self, file);
        const decl2 = decl as Decl;
        if (decl2.kind === DeclKind.Expando || decl2.kind === DeclKind.ThisProperty) {
          const e = decl2.value;
          const kind = hir.exprs[e].kind as ExprKind;
          if (kind.kind === ExprKindTag.Assign) {
            const exprKind = fileInCheckedKind(hir, kind.target);
            if (exprKind.kind === ExprKindTag.Index) {
              const index = exprKind.index;
              const bound = checkerBound(self, file);
              const flags = bound.symbol(bound.symbolOfDeclaration(decl)).flags;
              computed.push([file, decl, { kind: PropKeyKind.Computed, value: index }, flags]);
            }
          }
        }
      }
    }
  }
  if (computed.length === 0) {
    self.lateBoundMembers.insert([container, isStatic], null);
    return null;
  }
  // `lateBindMember`. `lateSymbols` is its `lateSymbols` table: name to index in `late`.
  const late = pinned(new Records<LateBoundSymbol>());
  const lateSymbols = pinned(new Vec<[u32, usize]>());
  const placesOfLateNames = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  // `links.lateSymbol` of the declarations that aren't in `symbol.Declarations`.
  const unlisted = pinned(new Vec<[[u32, Decl], u32]>());
  const boundByAnotherCall = pinned(new Vec<[u32, Decl]>());
  const conflicts = pinned(new Vec<LateBoundConflict>());
  // A call that started over hasn't stored anything in the links either, so only the outermost call is recorded.
  const isOutermost = !self.lateBinding.all().some(x => x[1].equals(container) && x[2] === isStatic);
  const canStartOver = !isStatic && computed.length !== 0 && !files.hasMembersTable(container);
  if (isOutermost) {
    if (canStartOver) {
      const index: u32 | null = self.p.membersBoundInSeveralCalls.get(self.task, container);
      if (index !== null) {
        const made = self.p.lateBoundTables.lock();
        let known2: LateBoundSymbols;
        try {
          known2 = made.unsynchronizedValue.room[index].clone();
        } finally {
          made.drop();
        }
        const known: Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null = Rc.of<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>(
          boxed<LateBoundSymbols>(known2),
        );
        self.lateBoundMembers.insert([container, isStatic], known !== null ? Rc.another(known.it) : null);
        return known;
      }
    }
    self.lateBinding.push([self.stack.length, container, isStatic]);
  }
  const decls = computed.all();
  for (const [file, declaration, key, flags] of decls) {
    // `hasLateBindableName`
    const name = declaredMemberName(self, file, key);
    if (name === null) continue;
    // `links.resolvedSymbol == nil`
    if (!self.lateBoundDeclarations.insert([file, declaration])) {
      boundByAnotherCall.push([file, declaration]);
      continue;
    }
    let index: usize = placesOfLateNames.getOrInsertWith(name, () => {
      lateSymbols.push([name, late.length]);

      return late.length;
    });
    const at = index;
    if (at < late.length) {
      const there = late.room[at];
      if ((there.flags & getExcludedSymbolFlags(flags)) !== 0) {
        // "If we have an existing early-bound member, combine its declarations so that we
        // can report an error at each declaration."
        const sym = isStatic ? files.export(container, name) : files.member(container, name);
        const declarations = sym !== null ? pinned(listIntoVec<[FileId, Decl]>(files.declsOf(sym))) : pinned(new Vec<[u32, Decl]>());
        declarations.add(there.declarations.all());
        conflicts.push({ kind: LateBoundConflictKind.Duplicate, first: name, second: declarations, third: [file, declaration] });
        const accessor = SYM_FLAGS_ACCESSOR;
        if ((there.flags & accessor) !== 0 && (there.flags & accessor) >>> 0 !== (flags & accessor) >>> 0)
          there.flags = (there.flags | accessor) >>> 0;
        index = late.length;
      }
    }
    if (index === late.length)
      late.push(
        new LateBoundSymbol(
          /* flags */ 0,
          /* declarations */ new Vec<[u32, Decl]>(),
          /* valueDeclaration */ null,
          /* isLate */ true,
          /* flagsOfDeclarations */ null,
        ),
      );
    // `addDeclarationToLateBoundSymbol`
    const at2 = index;
    const symbol = late.room[at2];
    if (symbol.declarations.length === 0 || (flags & SYM_FLAGS_REPLACEABLE_BY_METHOD) === 0) {
      symbol.flags = (symbol.flags | flags) >>> 0;
      symbol.declarations = symbol.declarations.clone();
      symbol.declarations.push([file, declaration]);
    } else {
      unlisted.push([[file, declaration], index >>> 0]);
    }
    if ((flags & SYM_FLAGS_VALUE) !== 0) {
      const ref = new Ref<[u32, Decl] | null>(symbol.valueDeclaration);
      setValueDeclaration(ref, [file, declaration]);
      symbol.valueDeclaration = ref.value;
    }
  }
  if (isOutermost) {
    self.lateBinding.length > 0 ? self.lateBinding.pop() : null;
    for (const it of computed.all()) {
      self.lateBoundDeclarations.removeFileIdAndBindDecl([it[0], it[1]]);
    }
  }
  // `combineSymbolTables`: `mergeSymbol(target, source)` for each name that both tables have.
  const replacedAliases = pinned(new Vec<[u32, Sym | null]>());
  const lateSymbolsAll = lateSymbols.all();
  for (const [name, index] of lateSymbolsAll) {
    const target = isStatic ? files.export(container, name) : files.member(container, name);
    if (target === null) continue;
    const targetFlags = files.flags(target);
    const source = late.room[index];
    const sourceFlags = source.flags;
    if (
      (targetFlags & getExcludedSymbolFlags(sourceFlags)) !== 0 &&
      ((sourceFlags | targetFlags) & SYM_FLAGS_ASSIGNMENT) >>> 0 !== SYM_FLAGS_ASSIGNMENT
    ) {
      const x = (targetFlags & SYM_FLAGS_NAMESPACE_MODULE) !== 0;
      let lateBoundConflict: LateBoundConflict;
      if (x) {
        lateBoundConflict = { kind: LateBoundConflictKind.NonModuleEntity, first: source.declarations.room[0], second: target };
      } else {
        const early = pinned(listIntoVec<[FileId, Decl]>(files.declsOf(target)));
        const late = pinned(vecCopied<[u32, Decl]>(source.declarations.all()));
        lateBoundConflict = { kind: LateBoundConflictKind.NotMerged, first: early, second: late, third: (targetFlags | sourceFlags) >>> 0 };
      }
      conflicts.push(lateBoundConflict);
      continue;
    }
    const resolvedTarget: AliasTarget =
      (targetFlags & SYM_FLAGS_TRANSIENT) !== 0 ? { kind: AliasTargetKind.Symbol, value: target } : resolveSymbol_Sym(self, target);
    if (resolvedTarget.kind === AliasTargetKind.Symbol && resolvedTarget.value.equals(target)) {
      const merged = late.room[index];
      merged.isLate = false;
      merged.flags = (merged.flags | targetFlags) >>> 0;
      merged.declarations = merged.declarations.clone();
      const iterator: Pinned<ListIter<[FileId, Decl]>> = listIntoIter<[FileId, Decl]>(files.declsOf(target));
      const vec = pinned(new Vec<[u32, Decl]>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        vec.push(next);
      }
      merged.declarations.splice(0, 0, vec);
      const targetValueDeclaration = files.valueDeclaration(target);
      const sourceValueDeclaration = merged.valueDeclaration;
      merged.valueDeclaration = targetValueDeclaration;
      if (sourceValueDeclaration !== null) {
        const ref = new Ref<[u32, Decl] | null>(merged.valueDeclaration);
        setValueDeclaration(ref, sourceValueDeclaration);
        merged.valueDeclaration = ref.value;
      }
    } else {
      done2: {
        if (resolvedTarget.kind === AliasTargetKind.Symbol) {
          const resolved = resolvedTarget.value;
          const flags = files.flags(resolved);
          if (!(
            (flags & getExcludedSymbolFlags(sourceFlags)) !== 0 &&
            ((sourceFlags | flags) & SYM_FLAGS_ASSIGNMENT) >>> 0 !== SYM_FLAGS_ASSIGNMENT
          )) {
            late.room[index].isLate = false;
            replacedAliases.push([name, resolved]);
            break done2;
          }
        }
        // "return source"
        if ((resolvedTarget as AliasTarget).kind !== AliasTargetKind.Unknown) {
          const early = pinned(listIntoVec<[FileId, Decl]>(files.declsOf(target)));
          const late = pinned(vecCopied<[u32, Decl]>(source.declarations.all()));
          conflicts.push({ kind: LateBoundConflictKind.NotMerged, first: early, second: late, third: (targetFlags | sourceFlags) >>> 0 });
        }
        replacedAliases.push([name, null]);
      }
    }
  }
  // This table replaces the one from a call that started over, but keeps the conflicts that call reported, and
  // the declarations that call bound keep its symbols.
  const rc = self.lateBoundMembers.get([container, isStatic]);
  const rc2: Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null | undefined =
    rc !== undefined ? (rc !== null ? Rc.another(rc.it) : null) : undefined;
  const replaced: Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null = rc2 !== undefined ? rc2 : null;
  if (replaced !== null) {
    for (const conflict of replaced.it.value.value.conflicts.all()) {
      conflicts.push(cloneLateBoundConflict(conflict));
    }
  }
  const isEmpty = late.length === 0 && boundByAnotherCall.length === 0;
  let late2: Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null;
  if (!isEmpty) {
    const lateBoundSymbols = late.all();
    const count = lateBoundSymbols.length;
    const decls = unlisted.all();
    const map = pinned(HashMap.default2<[FileId, Decl], u32, typeof OfU32AndBindDecl>(OfU32AndBindDecl));
    {
      for (let i = 0; i < count; i++) {
        const symbol = lateBoundSymbols[i];
        for (const declaration of symbol.declarations.all()) {
          map.insert(declaration, i);
        }
      }
      for (const [k, v] of decls) {
        map.insert(k, v);
      }
    }
    if (replaced !== null) {
      const first = late.length;
      for (const symbol2 of replaced.it.value.value.symbols.all()) {
        late.push(symbol2.clone());
      }
      const { keys, values } = replaced.it.value.value.symbolOf.rows;
      for (let i = 0; i < keys.length; i++) map.findOrInsert(keys.room[i], (first + values.room[i]) >>> 0);
    }
    late2 = Rc.of<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>(
      boxed<LateBoundSymbols>(new LateBoundSymbols(/* symbols */ late, /* symbolOf */ map, replacedAliases, boundByAnotherCall, conflicts)),
    );
  } else {
    late2 = null;
  }
  self.lateBoundMembers.insert([container, isStatic], late2 !== null ? Rc.another(late2.it) : null);
  if (isOutermost && canStartOver && late2 !== null) {
    const late = late2 as Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>>;
    if (late.it.value.value.boundByAnotherCall.length !== 0) {
      const tables = self.p.lateBoundTables.lock();
      let index: u32;
      try {
        tables.unsynchronizedValue.push(late.it.value.value.clone());
        index = (tables.unsynchronizedValue.length - 1) >>> 0;
      } finally {
        tables.drop();
      }
      self.p.membersBoundInSeveralCalls.insert(self.task, container, index, newStored());
    }
  }
  return late2;
}
