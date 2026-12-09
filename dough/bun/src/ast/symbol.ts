"use on demand";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { saturatingAddU32 } from "../../rust/integers.ts";
import { Vec, pinned, vecOf } from "../../rust/vec.ts";
import { u64 } from "dough";
import type { NamespaceAlias } from "./g.ts";
import {
  type AstRef,
  REF_NONE,
  refEq,
  refEql,
  refInnerIndex,
  refIsSourceContentsSlice,
  refIsSourceIndexNull,
  refIsValid,
  refSourceIndex,
} from "./index.ts";
import { DeclaredSymbol, type DeclaredSymbolList, ImportItemStatus } from "./nodes.ts";

export class AstSymbol implements Value {
  readonly chunkIndexAt: Inline<Lasting<u32[]>, 1>;

  get chunkIndex(): u32 {
    return this.chunkIndexAt[0];
  }

  set chunkIndex(x: u32) {
    this.chunkIndexAt[0] = x;
  }

  constructor(
    /**
     * This is the name that came from the parser. Printed names may be renamed
     * during minification or to avoid name collisions. Do not use the original
     * name during printing.
     */
    public originalName: Bytes,
    /**
     * This is used for symbols that represent items in the import clause of an
     * ES6 import statement. These should always be referenced by EImportIdentifier
     * instead of an EIdentifier. When this is present, the expression should
     * be printed as a property access off the namespace instead of as a bare
     * identifier.
     *
     * For correctness, this must be stored on the symbol instead of indirectly
     * associated with the Ref for the symbol somehow. In ES6 "flat bundling"
     * mode, re-exported symbols are collapsed using MergeSymbols() and renamed
     * symbols from other files that end up at this symbol must be able to tell
     * if it has a namespace alias.
     *
     * Boxed: this is `null` for the overwhelming majority of symbols, so we
     * pay 8 bytes inline instead of ~32. `AstBox` so the header lives in the
     * same spill heap as the rest of the per-file AST and is reclaimed on
     * reset (`Symbol` is held in `ArenaVec<'a, Symbol>`; `Drop` is not
     * guaranteed to run).
     */
    public namespaceAlias: Gc<Ref<NamespaceAlias>> | null,
    /**
     * Used by the parser for single pass parsing.
     *
     * `Cell` because union-find (`merge`/`follow`) mutates this through
     * `&Symbol` while other shared refs to the same table are live. `Ref` is
     * `Copy`, so `Cell<Ref>` is zero-cost and lets those algorithms run
     * without raw-pointer writes.
     */
    public link: u64,
    /**
     * An estimate of the number of uses of this symbol. This is used to detect
     * whether a symbol is used or not. For example, TypeScript imports that are
     * unused must be removed because they are probably type-only imports. This
     * is an estimate and may not be completely accurate due to oversights in the
     * code. But it should always be non-zero when the symbol is used.
     */
    public useCountEstimate: u32,
    /**
     * This is for generating cross-chunk imports and exports for code splitting.
     *
     * Do not use this directly. Use `chunkIndex()` instead.
     *
     * `AtomicU32` (not plain `u32`) because `Map.assignChunkIndex` is
     * invoked from worker threads in
     * `computeCrossChunkDependencies::walk()` while other threads hold a
     * shared `&LinkerGraph` (and thus `&Symbol`). The linker invariant is
     * that all declarations of a given top-level symbol are placed in a
     * single chunk, so cross-thread writes target disjoint slots — but the
     * invariant is data-dependent, not type-checked, and a plain `u32` write
     * through a slot reachable from `&` is UB regardless. Relaxed ordering
     * is sufficient: the worker-pool join supplies the happens-before edge
     * to the post-pass reader (`computeCrossChunkDependenciesWithChunkMetas`).
     */
    chunkIndex: u32,
    /**
     * This is used for minification. Symbols that are declared in sibling scopes
     * can share a name. A good heuristic (from Google Closure Compiler) is to
     * assign names to symbols from sibling scopes in declaration order. That way
     * local variable names are reused in each global function like this, which
     * improves gzip compression:
     *
     *   function x(a, b) { ... }
     *   function y(a, b, c) { ... }
     *
     * The parser fills this in for symbols inside nested scopes. There are three
     * slot namespaces: regular symbols, label symbols, and private symbols.
     *
     * Do not use this directly. Use `nestedScopeSlot()` instead.
     */
    public nestedScopeSlot: u32,
    /**
     * The kind of symbol. This is used to determine how to print the symbol
     * and how to deal with conflicts, renaming, etc.
     */
    public kind: Kind,
    /**
     * We automatically generate import items for property accesses off of
     * namespace imports. This lets us remove the expensive namespace imports
     * while bundling in many cases, replacing them with a cheap import item
     * instead:
     *
     *   import * as ns from 'path'
     *   ns.foo()
     *
     * That can often be replaced by this, which avoids needing the namespace:
     *
     *   import {foo} from 'path'
     *   foo()
     *
     * However, if the import is actually missing then we don't want to report a
     * compile-time error like we do for real import items. This status lets us
     * avoid this. We also need to be able to replace such import items with
     * undefined, which this status is also used for.
     */
    public importItemStatus: ImportItemStatus,
    /** Packed boolean state — see `SymbolFlags`. */
    public flags: SymbolFlags,
  ) {
    this.chunkIndexAt = [chunkIndex];
  }

  callIgnoresThis(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_CALL_IGNORES_THIS) !== 0;
  }

  calledAsMethod(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_CALLED_AS_METHOD) !== 0;
  }

  hasBeenAssignedTo(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO) !== 0;
  }

  importUsedAsValue(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_IMPORT_USED_AS_VALUE) !== 0;
  }

  isDeferredRequire(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_IS_DEFERRED_REQUIRE) !== 0;
  }

  mustNotBeRenamed(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_MUST_NOT_BE_RENAMED) !== 0;
  }

  mustStartWithCapitalLetterForJsx(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_MUST_START_WITH_CAPITAL_LETTER_FOR_JSX) !== 0;
  }

  removeOverwrittenFunctionDeclaration(this: Pinned<AstSymbol>): boolean {
    return (this.flags & SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION) !== 0;
  }

  setCallIgnoresThis(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_CALL_IGNORES_THIS;
    else this.flags &= ~SYMBOL_FLAGS_CALL_IGNORES_THIS & 255;
  }

  setCalledAsMethod(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_CALLED_AS_METHOD;
    else this.flags &= ~SYMBOL_FLAGS_CALLED_AS_METHOD & 255;
  }

  setHasBeenAssignedTo(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO;
    else this.flags &= ~SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO & 255;
  }

  setImportUsedAsValue(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_IMPORT_USED_AS_VALUE;
    else this.flags &= ~SYMBOL_FLAGS_IMPORT_USED_AS_VALUE & 255;
  }

  setIsDeferredRequire(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_IS_DEFERRED_REQUIRE;
    else this.flags &= ~SYMBOL_FLAGS_IS_DEFERRED_REQUIRE & 255;
  }

  setMustNotBeRenamed(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_MUST_NOT_BE_RENAMED;
    else this.flags &= ~SYMBOL_FLAGS_MUST_NOT_BE_RENAMED & 255;
  }

  setRemoveOverwrittenFunctionDeclaration(this: Pinned<AstSymbol>, v: boolean): void {
    "use inline";
    if (v) this.flags |= SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION;
    else this.flags &= ~SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION & 255;
  }

  static default(): AstSymbol {
    "use inline";
    return new AstSymbol(
      /* originalName */ NOTHING,
      /* namespaceAlias */ null,
      /* link */ REF_NONE,
      /* useCountEstimate */ 0,
      INVALID_CHUNK_INDEX,
      INVALID_NESTED_SCOPE_SLOT,
      Kind.Other,
      ImportItemStatus.None,
      /* flags */ 0,
    );
  }

  /** This is for generating cross-chunk imports and exports for code splitting. */
  getChunkIndex(this: Pinned<AstSymbol>): u32 | null {
    "use inline";
    const i = this.chunkIndexAt[0];
    if (i === INVALID_CHUNK_INDEX) return null;
    return i;
  }

  getNestedScopeSlot(this: Pinned<AstSymbol>): u32 | null {
    "use inline";
    const i = this.nestedScopeSlot;
    if (i === INVALID_NESTED_SCOPE_SLOT) return null;
    return i;
  }

  slotNamespace(this: Pinned<AstSymbol>): SlotNamespace {
    const kind = this.kind;
    if (kind === Kind.Unbound || this.mustNotBeRenamed()) return SlotNamespace.MustNotBeRenamed;
    if (kindIsPrivate(kind)) return SlotNamespace.PrivateName;
    // Kind::MangledProp => SlotNamespace::MangledProp,
    if ((kind as Kind) === Kind.Label) return SlotNamespace.Label;
    return SlotNamespace.Default;
  }

  hasLink(this: Pinned<AstSymbol>): boolean {
    "use inline";
    return refIsValid(this.link);
  }

  /**
   * An import item the linker merged into the export it names. A local
   * that a hoisting merge links has no import item status.
   */
  isBoundImportItem(this: Pinned<AstSymbol>): boolean {
    "use inline";
    return this.importItemStatus !== ImportItemStatus.None && this.hasLink();
  }

  isHoisted(this: Pinned<AstSymbol>): boolean {
    return AstSymbol.isKindHoisted(this.kind);
  }

  static isKindFunction(kind: Kind): boolean {
    return kindIsFunction(kind);
  }

  static isKindHoisted(kind: Kind): boolean {
    return kindIsHoisted(kind);
  }

  static isKindHoistedOrFunction(kind: Kind): boolean {
    return kindIsHoistedOrFunction(kind);
  }

  static isKindPrivate(kind: Kind): boolean {
    return kindIsPrivate(kind);
  }
}

type SymbolFlags = u8;

export const INVALID_CHUNK_INDEX: u32 = 0xffffffff;
export const INVALID_NESTED_SCOPE_SLOT: u32 = 0xffffffff;

export const enum SlotNamespace {
  MustNotBeRenamed,
  Default,
  Label,
  PrivateName,
  MangledProp,
}

export const enum Kind {
  /**
   * An unbound symbol is one that isn't declared in the file it's referenced
   * in. For example, using "window" without declaring it will be unbound.
   */
  Unbound,
  /**
   * This has special merging behavior. You're allowed to re-declare these
   * symbols more than once in the same scope. These symbols are also hoisted
   * out of the scope they are declared in to the closest containing function
   * or module scope. These are the symbols with this kind:
   *
   * - Function arguments
   * - Function statements
   * - Variables declared using "var"
   */
  Hoisted,
  HoistedFunction,
  /**
   * There's a weird special case where catch variables declared using a simple
   * identifier (i.e. not a binding pattern) block hoisted variables instead of
   * becoming an error:
   *
   *   var e = 0;
   *   try { throw 1 } catch (e) {
   *     print(e) // 1
   *     var e = 2
   *     print(e) // 2
   *   }
   *   print(e) // 0 (since the hoisting stops at the catch block boundary)
   *
   * However, other forms are still a syntax error:
   *
   *   try {} catch (e) { let e }
   *   try {} catch ({e}) { var e }
   *
   * This symbol is for handling this weird special case.
   */
  CatchIdentifier,
  /**
   * Generator and async functions are not hoisted, but still have special
   * properties such as being able to overwrite previous functions with the
   * same name
   */
  GeneratorOrAsyncFunction,
  /** This is the special "arguments" variable inside functions */
  Arguments,
  /** Classes can merge with TypeScript namespaces. */
  Class,
  /** A class-private identifier (i.e. "#foo"). */
  PrivateField,
  PrivateMethod,
  PrivateGet,
  PrivateSet,
  PrivateGetSetPair,
  PrivateStaticField,
  PrivateStaticMethod,
  PrivateStaticGet,
  PrivateStaticSet,
  PrivateStaticGetSetPair,
  /** Labels are in their own namespace */
  Label,
  /**
   * TypeScript enums can merge with TypeScript namespaces and other TypeScript
   * enums.
   */
  TsEnum,
  /**
   * TypeScript namespaces can merge with classes, functions, TypeScript enums,
   * and other TypeScript namespaces.
   */
  TsNamespace,
  /**
   * In TypeScript, imports are allowed to silently collide with symbols within
   * the module. Presumably this is because the imports may be type-only.
   * Import statement namespace references should NOT have this set.
   */
  Import,
  /** Assigning to a "const" symbol will throw a TypeError at runtime */
  Constant,
  LocalCss,
  /** This annotates all other symbols that don't have special behavior. */
  Other,
}

function kindIsPrivate(self: Kind): boolean {
  "use inline";
  return self >= 7 && self <= 16;
}

function kindIsHoisted(self: Kind): boolean {
  "use inline";
  if (self === Kind.Hoisted || self === Kind.HoistedFunction) return true;
  return false;
}

function kindIsHoistedOrFunction(self: Kind): boolean {
  "use inline";
  if (self === Kind.Hoisted || self === Kind.HoistedFunction || self === Kind.GeneratorOrAsyncFunction) return true;
  return false;
}

export function kindIsFunction(self: Kind): boolean {
  "use inline";
  if (self === Kind.HoistedFunction || self === Kind.GeneratorOrAsyncFunction) return true;
  return false;
}

/**
 * A part's uses of one symbol: an estimated count, plus whether any of them
 * was added without its scope being recorded in `Ast.scopeUses` (by the
 * linker or a transform), in which case the renamer must assume the symbol
 * may be printed in any scope of the part. Packed into one word because
 * every part holds one per referenced symbol.
 */
export type Use = u32;

const USE_UNSCOPED: u32 = (1 << 31) >>> 0;

/** `count` uses whose scope is not on record. */
export function useUnscoped(count: u32): Use {
  "use inline";
  return count >= USE_UNSCOPED ? 0xffffffff : (count | USE_UNSCOPED) >>> 0;
}

export function useCountEstimate(self: Use): u32 {
  return self & ~USE_UNSCOPED;
}

export function useHasUnscoped(self: Use): boolean {
  return (self & USE_UNSCOPED) !== 0;
}

/** The parser's `recordUsage`: the use's scope is on record. */
export function useAddScoped(self: Ref<Use>, count: u32): void {
  self.value = (self.value + count) >>> 0;
}

export function useSubtract(self: Ref<Use>, count: u32): void {
  "use inline";
  self.value = (Math.max(useCountEstimate(self.value) - count, 0) | (self.value & USE_UNSCOPED)) >>> 0;
}

export function useMerge(self: Ref<Use>, other: Use): void {
  "use inline";
  const count = saturatingAddU32(useCountEstimate(self.value), useCountEstimate(other));
  self.value = (Math.min(count, USE_UNSCOPED - 1) | ((self.value | other) & USE_UNSCOPED)) >>> 0;
}

/** Like `Map.follow`, including path compression, but for the parser's flat per-file symbol table. */
export function followSymbols(symbols: Lasting<Pinned<AstSymbol>[]>, ref_: AstRef): AstRef {
  let root = ref_;
  for (;;) {
    const link = symbols[refInnerIndex(root)].link;
    if (!refIsValid(link)) break;
    root = link;
  }
  let current = ref_;
  while (!refEq(current, root)) {
    const at = refInnerIndex(current);
    const old = symbols[at].link;
    symbols[at].link = root;
    current = old;
  }
  return root;
}

export class AstSymbolMap implements Value {
  constructor(readonly symbolsForSource: Inline<Pinned<Vec<Pinned<Vec<Pinned<AstSymbol>>>>>>) {}

  moved(): AstSymbolMap {
    return new AstSymbolMap(this.symbolsForSource.moved());
  }

  become(this: Pinned<AstSymbolMap>, other: AstSymbolMap): void {
    this.symbolsForSource.become(other.symbolsForSource);
  }

  static default(): AstSymbolMap {
    return new AstSymbolMap(new Vec<Pinned<Vec<Pinned<AstSymbol>>>>());
  }

  assignChunkIndex(this: Pinned<AstSymbolMap>, decls_: Pinned<DeclaredSymbolList>, chunkIndex: u32): void {
    "use inline";
    DeclaredSymbol.forEachTopLevelSymbol(decls_, pinned(new Iterator(this, chunkIndex)), iteratorNext);
  }

  merge(this: Pinned<AstSymbolMap>, old: AstRef, new_: AstRef): AstRef {
    if (refEql(old, new_)) return new_;
    // Union-find with path compression. `link` is `Cell<Ref>`, so all link
    // reads/writes go through safe shared access (`getConst`). Backing
    // storage is never reallocated during merge, so re-looking-up after the
    // recursive call is cheap and the borrow ends before the `&mut self`
    // recursion.
    const symbol = this.getConst(old)!;
    const oldLink = symbol.link;
    if (refIsValid(oldLink)) {
      const merged = this.merge(oldLink, new_);
      const symbol2 = this.getConst(old)!;
      symbol2.link = merged;
      return merged;
    }
    const symbol2 = this.getConst(new_)!;
    const newLink = symbol2.link;
    if (refIsValid(newLink)) {
      const merged = this.merge(old, newLink);
      const symbol2 = this.getConst(new_)!;
      symbol2.link = merged;
      return merged;
    }
    const oldSymbol = this.getConst(old)!;
    oldSymbol.link = new_;
    const useCountEstimate = oldSymbol.useCountEstimate;
    const pinnedName = oldSymbol.mustNotBeRenamed() ? oldSymbol.originalName : null;
    const newSymbol = this.getMut(new_)!;
    newSymbol.useCountEstimate = (newSymbol.useCountEstimate + useCountEstimate) >>> 0;
    if (pinnedName !== null) {
      newSymbol.originalName = pinnedName;
      newSymbol.setMustNotBeRenamed(true);
    }
    // TODO: MustStartWithCapitalLetterForJSX
    return new_;
  }

  getConst(this: Pinned<AstSymbolMap>, ref_: AstRef): Pinned<AstSymbol> | null {
    if (refIsSourceIndexNull(refSourceIndex(ref_)) || refIsSourceContentsSlice(ref_)) return null;
    const src = refSourceIndex(ref_);
    const idx = refInnerIndex(ref_);
    return this.symbolsForSource.room[src].room[idx];
  }

  static initWithOneList(list: Pinned<Vec<Pinned<AstSymbol>>>): AstSymbolMap {
    return AstSymbolMap.initList(vecOf([list]));
  }

  static initList(list: Pinned<Vec<Pinned<Vec<Pinned<AstSymbol>>>>>): AstSymbolMap {
    return new AstSymbolMap(list.moved());
  }

  getMut(this: Pinned<AstSymbolMap>, ref_: AstRef): Pinned<AstSymbol> | null {
    if (refIsSourceIndexNull(refSourceIndex(ref_)) || refIsSourceContentsSlice(ref_)) return null;
    const src = refSourceIndex(ref_);
    const idx = refInnerIndex(ref_);
    if (src >= this.symbolsForSource.length) return null;
    const all = this.symbolsForSource.room[src];
    return idx < all.length ? all.room[idx] : null;
  }

  followAll(this: Pinned<AstSymbolMap>): void {
    // The returned `Ctx` is RAII and ends the span on drop.
    // `link` is `Cell<Ref>`, so we can iterate the table by shared ref and
    // mutate `link` in place; `follow()` only takes `&self` and only touches
    // `link`, so the nested shared borrows coexist.
    for (const symbols of this.symbolsForSource.all()) {
      for (const symbol of symbols.all()) {
        if (!symbol.hasLink()) continue;
        const resolved = this.follow(symbol.link);
        symbol.link = resolved;
      }
    }
  }

  /**
   * The symbol whose name the printer writes for a reference to `ref_`:
   * `follow`, then through `namespaceAlias` (an import that prints as a
   * property of its namespace object prints that object's symbol).
   */
  followPrinted(this: Pinned<AstSymbolMap>, ref_: AstRef): AstRef {
    let ref2 = this.follow(ref_);
    for (;;) {
      const alias = this.getConst(ref2)!.namespaceAlias;
      if (alias === null) break;
      const next = this.follow(alias.value.namespaceRef);
      if (refEq(next, ref2)) break;
      ref2 = next;
    }
    return ref2;
  }

  /**
   * Equivalent to followSymbols in esbuild.
   *
   * An iterative two-phase walk so the per-hop work is just two raw
   * pointer adds and a load — no call frame, no `Option` unwrap, no
   * repeated tag/null guards. Every node on the path from `ref_` to the
   * union-find root has its `link` rewritten to the root (full path
   * compression).
   */
  follow(this: Pinned<AstSymbolMap>, ref_: AstRef): AstRef {
    // Entry guard — `ref_` may be `Ref.None` / a SourceContentsSlice ref
    // (callers pass arbitrary Refs read out of AST nodes). After this,
    // `symbol` is a valid in-bounds slot.
    const symbol = this.getConst(ref_);
    if (symbol === null) return ref_;
    let link = symbol.link;
    // `hasLink()` is `link.isValid()` (tag != RefTag::Invalid). This is
    // the overwhelmingly common exit — most symbols are roots, especially
    // after `followAll` has run once.
    if (!refIsValid(link)) return ref_;
    // Phase 1: find the root. `link.isValid()` holds here. The only
    // writers of `Symbol.link` are (a) the default `Ref.NONE`
    // (tag=Invalid — rejected by `isValid()` above), (b) `merge()`,
    // which stores a Ref that came from `declareSymbol` / `newSymbol` /
    // `LinkerGraph.generateNewSymbol`, and (c) prior `follow()` path
    // compression, which stores a `root` that itself satisfied (b). All
    // such refs satisfy the in-bounds contract (see `getConst`):
    // `(sourceIndex, innerIndex)` with tag ∈ {Symbol, AllocatedName},
    // never `SourceContentsSlice` and never the null source sentinel.
    const outer = this.symbolsForSource.all();
    let root = link;
    for (;;) {
      const next = outer[refSourceIndex(root)].room[refInnerIndex(root)].link;
      if (!refIsValid(next)) break;
      root = next;
    }
    // Phase 2: path compression. Rewrite `link` on the entry node and every
    // intermediate node to point directly at `root`. The `!=` gate avoids
    // a redundant store when the chain was already length-1. `link` is
    // `Cell<Ref>`, so writes go through `&Symbol` safely.
    if (!refEql(link, root)) {
      symbol.link = root;
      for (;;) {
        const p = outer[refSourceIndex(link)].room[refInnerIndex(link)];
        const next = p.link;
        // `next.eql(root)` ⇔ `p.link` already points at root —
        // saves a redundant store on the last intermediate plus the
        // otherwise-wasted lookup of `root` itself.
        if (refEql(next, root) || !refIsValid(next)) break;
        p.link = root;
        link = next;
      }
    }
    return root;
  }
}

class Iterator implements Value {
  constructor(
    public map: Pinned<AstSymbolMap>,
    readonly chunkIndex: u32,
  ) {}
}

function iteratorNext(self: Pinned<Iterator>, ref_: AstRef): void {
  "use inline";
  const symbol = self.map.getConst(ref_)!;
  // Thread-confinement invariant: a top-level symbol's
  // declarations are all assigned to one chunk, so any prior
  // value is either INVALID or this same chunk (overwrite from a
  // sibling `var` decl in the same chunk — see esbuild comment in
  // `walk`). If this fires, two chunks raced on one symbol.
  const given = self.chunkIndex;
  symbol.chunkIndexAt[0] = given;
}

/** An import item (`ns.name`) or a lifted export that a use calls as a method. */
const SYMBOL_FLAGS_CALLED_AS_METHOD: SymbolFlags = 1 << 6;

/** A call of this function declaration or lifted export ignores `this`. */
const SYMBOL_FLAGS_CALL_IGNORES_THIS: SymbolFlags = 1 << 7;

/**
 * The file assigns this variable after its declaration (or a mapped
 * `arguments` object can). Set on the root of the symbol's link
 * chain. Read by HMR live bindings and the printer's same-target fold.
 */
const SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO: SymbolFlags = 1 << 5;

/** An import some use holds as a value or deletes from, not only `X.a`, `X[a]`, `const { a } = X`. */
const SYMBOL_FLAGS_IMPORT_USED_AS_VALUE: SymbolFlags = 1 << 3;

/** Holds a function that returns the value. See `defer_requires.rs` in the parser. */
const SYMBOL_FLAGS_IS_DEFERRED_REQUIRE: SymbolFlags = 1 << 0;

/**
 * Certain symbols must not be renamed or minified. For example, the
 * "arguments" variable is declared by the runtime for every function.
 * Renaming can also break any identifier used inside a "with" statement.
 */
const SYMBOL_FLAGS_MUST_NOT_BE_RENAMED: SymbolFlags = 1 << 2;

const SYMBOL_FLAGS_MUST_START_WITH_CAPITAL_LETTER_FOR_JSX: SymbolFlags = 1 << 1;
const SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION: SymbolFlags = 1 << 4;
