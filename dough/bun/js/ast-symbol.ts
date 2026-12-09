import { NOTHING } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { saturatingAdd32 } from "../rust/numbers.ts";
import { NO_REF, NO_SOURCE, innerIndex, isSameRef, isSliceRef, isValidRef, sourceIndex } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { NamespaceAlias } from "./ast-g.ts";
import { ImportItemStatus } from "./ast-nodes.ts";
import {
  SYMBOL_FLAGS_CALLED_AS_METHOD,
  SYMBOL_FLAGS_CALL_IGNORES_THIS,
  SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO,
  SYMBOL_FLAGS_IMPORT_USED_AS_VALUE,
  SYMBOL_FLAGS_MUST_NOT_BE_RENAMED,
  SYMBOL_FLAGS_MUST_START_WITH_CAPITAL_LETTER_FOR_JSX,
  SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION,
} from "./tables.ts";

export class Sym {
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
     * Boxed: this is `None` for the overwhelming majority of symbols, so we
     * pay 8 bytes inline instead of ~32. `AstBox` so the header lives in the
     * same spill heap as the rest of the per-file AST and is reclaimed on
     * reset (`Symbol` is held in `ArenaVec<'a, Symbol>`; `Drop` is not
     * guaranteed to run).
     */
    public namespaceAlias: NamespaceAlias | null,
    /**
     * Used by the parser for single pass parsing.
     *
     * `Cell` because union-find (`merge`/`follow`) mutates this through
     * `&Symbol` while other shared refs to the same table are live. `Ref` is
     * `Copy`, so `Cell<Ref>` is zero-cost and lets those algorithms run
     * without raw-pointer writes.
     */
    public link: SymbolRef,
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
     * `AtomicU32` (not plain `u32`) because [`Map::assign_chunk_index`] is
     * invoked from worker threads in
     * `compute_cross_chunk_dependencies::walk()` while other threads hold a
     * shared `&LinkerGraph` (and thus `&Symbol`). The linker invariant is
     * that all declarations of a given top-level symbol are placed in a
     * single chunk, so cross-thread writes target disjoint slots — but the
     * invariant is data-dependent, not type-checked, and a plain `u32` write
     * through a slot reachable from `&` is UB regardless. Relaxed ordering
     * is sufficient: the worker-pool join supplies the happens-before edge
     * to the post-pass reader (`compute_cross_chunk_dependencies_with_chunk_metas`).
     */
    public chunkIndex: u32,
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
    public kind: SymbolKind,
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
    /** Packed boolean state — see [`SymbolFlags`]. */
    public flags: u8,
  ) {}

  static initial(): Sym {
    return new Sym(NOTHING, null, NO_REF, 0, INVALID_CHUNK_INDEX, INVALID_NESTED_SCOPE_SLOT, SymbolKind.Other, ImportItemStatus.None, 0);
  }

  callIgnoresThis(): boolean {
    "use inline";
    return (this.flags & SYMBOL_FLAGS_CALL_IGNORES_THIS) !== 0;
  }

  hasBeenAssignedTo(): boolean {
    "use inline";
    return (this.flags & SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO) !== 0;
  }

  mustNotBeRenamed(): boolean {
    "use inline";
    return (this.flags & SYMBOL_FLAGS_MUST_NOT_BE_RENAMED) !== 0;
  }

  removeOverwrittenFunctionDeclaration(): boolean {
    "use inline";
    return (this.flags & SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION) !== 0;
  }

  calledAsMethod(): boolean {
    "use inline";
    return (this.flags & SYMBOL_FLAGS_CALLED_AS_METHOD) !== 0;
  }

  mustStartWithCapitalLetterForJsx(): boolean {
    "use inline";
    return (this.flags & SYMBOL_FLAGS_MUST_START_WITH_CAPITAL_LETTER_FOR_JSX) !== 0;
  }

  setCallIgnoresThis(v: boolean): void {
    "use inline";
    this.flags = v ? this.flags | SYMBOL_FLAGS_CALL_IGNORES_THIS : this.flags & ~SYMBOL_FLAGS_CALL_IGNORES_THIS;
  }

  setMustNotBeRenamed(v: boolean): void {
    "use inline";
    this.flags = v ? this.flags | SYMBOL_FLAGS_MUST_NOT_BE_RENAMED : this.flags & ~SYMBOL_FLAGS_MUST_NOT_BE_RENAMED;
  }

  setHasBeenAssignedTo(v: boolean): void {
    "use inline";
    this.flags = v ? this.flags | SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO : this.flags & ~SYMBOL_FLAGS_HAS_BEEN_ASSIGNED_TO;
  }

  setRemoveOverwrittenFunctionDeclaration(v: boolean): void {
    "use inline";
    this.flags = v
      ? this.flags | SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION
      : this.flags & ~SYMBOL_FLAGS_REMOVE_OVERWRITTEN_FUNCTION_DECLARATION;
  }

  setImportUsedAsValue(v: boolean): void {
    "use inline";
    this.flags = v ? this.flags | SYMBOL_FLAGS_IMPORT_USED_AS_VALUE : this.flags & ~SYMBOL_FLAGS_IMPORT_USED_AS_VALUE;
  }

  setCalledAsMethod(v: boolean): void {
    "use inline";
    this.flags = v ? this.flags | SYMBOL_FLAGS_CALLED_AS_METHOD : this.flags & ~SYMBOL_FLAGS_CALLED_AS_METHOD;
  }

  getNestedScopeSlot(): u32 | null {
    "use inline";
    const i = this.nestedScopeSlot;
    if (i === INVALID_NESTED_SCOPE_SLOT) return null;
    return i;
  }

  slotNamespace(): SlotNamespace {
    const kind: SymbolKind = this.kind;
    if (kind === SymbolKind.Unbound || this.mustNotBeRenamed()) return SlotNamespace.MustNotBeRenamed;
    if (symbolKindIsPrivate(kind)) return SlotNamespace.PrivateName;
    if (kind === SymbolKind.Label) return SlotNamespace.Label;
    return SlotNamespace.Default;
  }

  hasLink(): boolean {
    "use inline";
    return isValidRef(this.link);
  }

  /**
   * An import item the linker merged into the export it names. A local
   * that a hoisting merge links has no import item status.
   */
  isBoundImportItem(): boolean {
    "use inline";
    return this.importItemStatus !== ImportItemStatus.None && this.hasLink();
  }

  isHoisted(): boolean {
    "use inline";
    return Sym.isKindHoisted(this.kind);
  }

  static isKindFunction(kind: SymbolKind): boolean {
    "use inline";
    return symbolKindIsFunction(kind);
  }

  static isKindHoisted(kind: SymbolKind): boolean {
    "use inline";
    return symbolKindIsHoisted(kind);
  }

  static isKindHoistedOrFunction(kind: SymbolKind): boolean {
    "use inline";
    return symbolKindIsHoistedOrFunction(kind);
  }

  static isKindPrivate(kind: SymbolKind): boolean {
    "use inline";
    return symbolKindIsPrivate(kind);
  }
}

export const INVALID_CHUNK_INDEX = 0xffffffff;

export const INVALID_NESTED_SCOPE_SLOT = 0xffffffff;

export const enum SlotNamespace {
  MustNotBeRenamed,
  Default,
  Label,
  PrivateName,
  MangledProp,
}

export const enum SymbolKind {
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

function symbolKindIsPrivate(symbolKind: SymbolKind): boolean {
  "use inline";
  return symbolKind >= 7 && symbolKind <= 16;
}

function symbolKindIsHoisted(symbolKind: SymbolKind): boolean {
  "use inline";
  if (symbolKind === SymbolKind.Hoisted || symbolKind === SymbolKind.HoistedFunction) return true;
  return false;
}

function symbolKindIsHoistedOrFunction(symbolKind: SymbolKind): boolean {
  "use inline";
  if (symbolKind === SymbolKind.Hoisted || symbolKind === SymbolKind.HoistedFunction || symbolKind === SymbolKind.GeneratorOrAsyncFunction)
    return true;
  return false;
}

export function useDefault(): Use {
  return 0;
}

export function symbolKindIsFunction(symbolKind: SymbolKind): boolean {
  "use inline";
  if (symbolKind === SymbolKind.HoistedFunction || symbolKind === SymbolKind.GeneratorOrAsyncFunction) return true;
  return false;
}

/**
 * A part's uses of one symbol: an estimated count, plus whether any of them
 * was added without its scope being recorded in `Ast::scope_uses` (by the
 * linker or a transform), in which case the renamer must assume the symbol
 * may be printed in any scope of the part. Packed into one word because
 * every part holds one per referenced symbol.
 */
export type Use = u32;

const USE_UNSCOPED = (1 << 31) >>> 0;

/** `count` uses whose scope is not on record. */
export function useUnscoped(count: u32): Use {
  return count >= USE_UNSCOPED ? 0xffffffff : (count | USE_UNSCOPED) >>> 0;
}

export function useCountEstimate(use: Use): u32 {
  "use inline";
  return (use & (~USE_UNSCOPED >>> 0)) >>> 0;
}

/** The parser's `record_usage`: the use's scope is on record. */
export function useAddScoped(use: Use, count: u32): Use {
  "use inline";
  use += count;
  return use;
}

export function useSubtract(use: Use, count: u32): Use {
  "use inline";
  return (Math.max(useCountEstimate(use) - count, 0) | ((use & USE_UNSCOPED) >>> 0)) >>> 0;
}

export function useMerge(use: Use, other: Use): Use {
  const count = saturatingAdd32(useCountEstimate(use), useCountEstimate(other));
  return (Math.min(count, USE_UNSCOPED - 1) | ((((use | other) >>> 0) & USE_UNSCOPED) >>> 0)) >>> 0;
}

/** Like [`Map::follow`], including path compression, but for the parser's flat per-file symbol table. */
export function followSymbols(symbols: Sym[], ref: SymbolRef): SymbolRef {
  let root: SymbolRef = ref;
  for (;;) {
    const link = symbols[innerIndex(root)].link;
    if (!isValidRef(link)) break;
    root = link;
  }
  let current: SymbolRef = ref;
  while (!isSameRef(current, root)) {
    const old = symbols[innerIndex(current)].link;
    symbols[innerIndex(current)].link = root;
    current = old;
  }
  return root;
}

export class SymbolMap {
  constructor(readonly symbolsForSource: Sym[][]) {}

  getConst(ref: SymbolRef): Sym | null {
    if (sourceIndex(ref) === NO_SOURCE || isSliceRef(ref)) return null;
    const src = sourceIndex(ref);
    const idx = innerIndex(ref);
    return this.symbolsForSource[src][idx];
  }

  static initWithOneList(list: Own<Sym[]>): SymbolMap {
    return SymbolMap.initList([list]);
  }

  static initList(list: Own<Sym[][]>): SymbolMap {
    return new SymbolMap(list);
  }

  getMut(ref: SymbolRef): Sym | null {
    if (sourceIndex(ref) === NO_SOURCE || isSliceRef(ref)) return null;
    const src = sourceIndex(ref);
    const idx = innerIndex(ref);
    if (src >= this.symbolsForSource.length) return null;
    return idx < this.symbolsForSource[src].length ? this.symbolsForSource[src][idx] : null;
  }

  /**
   * The symbol whose name the printer writes for a reference to `ref_`:
   * `follow`, then through `namespace_alias` (an import that prints as a
   * property of its namespace object prints that object's symbol).
   */
  followPrinted(ref: SymbolRef): SymbolRef {
    let ref2: SymbolRef = this.follow(ref);
    for (;;) {
      const alias = this.getConst(ref2)!.namespaceAlias;
      if (alias === null) break;
      const next = this.follow(alias.namespaceRef);
      if (isSameRef(next, ref2)) break;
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
  follow(ref: SymbolRef): SymbolRef {
    // Entry guard — `ref_` may be `Ref::None` / a SourceContentsSlice ref
    // (callers pass arbitrary Refs read out of AST nodes). After this,
    // `symbol` is a valid in-bounds slot.
    const symbol = this.getConst(ref);
    if (symbol === null) return ref;
    let link: SymbolRef = symbol.link;
    // `has_link()` is `link.is_valid()` (tag != RefTag::Invalid). This is
    // the overwhelmingly common exit — most symbols are roots, especially
    // after `follow_all` has run once.
    if (!isValidRef(link)) return ref;
    // Phase 1: find the root. `link.is_valid()` holds here. The only
    // writers of `Symbol::link` are (a) the default `Ref::NONE`
    // (tag=Invalid — rejected by `is_valid()` above), (b) `merge()`,
    // which stores a Ref that came from `declare_symbol` / `new_symbol` /
    // `LinkerGraph::generate_new_symbol`, and (c) prior `follow()` path
    // compression, which stores a `root` that itself satisfied (b). All
    // such refs satisfy the in-bounds contract (see `get_const`):
    // `(source_index, inner_index)` with tag ∈ {Symbol, AllocatedName},
    // never `SourceContentsSlice` and never the null source sentinel.
    const outer = this.symbolsForSource;
    const lookup = (r: SymbolRef): Sym => outer[sourceIndex(r)][innerIndex(r)];
    let root: SymbolRef = link;
    for (;;) {
      const next = lookup(root).link;
      if (!isValidRef(next)) break;
      root = next;
    }
    // Phase 2: path compression. Rewrite `link` on the entry node and every
    // intermediate node to point directly at `root`. The `!=` gate avoids
    // a redundant store when the chain was already length-1. `link` is
    // `Cell<Ref>`, so writes go through `&Symbol` safely.
    if (!isSameRef(link, root)) {
      symbol.link = root;
      for (;;) {
        const p = lookup(link);
        const next = p.link;
        // `next.eql(root)` ⇔ `p.link` already points at root —
        // saves a redundant store on the last intermediate plus the
        // otherwise-wasted lookup of `root` itself.
        if (isSameRef(next, root) || !isValidRef(next)) break;
        p.link = root;
        link = next;
      }
    }
    return root;
  }
}
