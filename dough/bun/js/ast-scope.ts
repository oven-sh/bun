import type { Bytes } from "../rust/bytes.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Member, MemberEntry, Members, NameKey, keyOfName } from "./base/members.ts";
import { Sym, SymbolKind } from "./ast-symbol.ts";
import { TSNamespaceScope } from "./ast-ts.ts";
import { StrictModeKind } from "./ast-nodes.ts";

export class Scope {
  constructor(
    public kind: ScopeKind,
    public parent: Scope | null,
    /**
     * `AstVec` for the same reason as `members` above. Elements are `StoreRef`
     * so iteration yields safe `Deref` instead of `unsafe { child.as_ref() }`.
     */
    public children: Scope[],
    public members: Members,
    /** `AstVec`: arena-backed. */
    public generated: SymbolRef[],
    /**
     * This scope's index in the visit pass's pre-order walk and the index of
     * the last scope inside it, which `Ast::scope_uses` refers to.
     * `u32::MAX` for a scope the visit pass never entered.
     */
    public visitSpan: Inline<Uint32Array, 2>,
    public labelRef: SymbolRef,
    public labelStmtIsLoop: boolean,
    public containsDirectEval: boolean,
    public containsWith: boolean,
    public forbidArguments: boolean,
    public strictMode: StrictModeKind,
    public isAfterConstLocalPrefix: boolean,
    public tsNamespace: TSNamespaceScope | null,
  ) {}

  static initial(): Scope {
    "use inline";
    return SCOPE_EMPTY();
  }

  /**
   * `(first, last)`: this scope and everything inside it, as visit-pass
   * pre-order indices. `None` if the visit pass did not enter and leave it.
   */
  getVisitSpan(): [u32, u32] | null {
    const visitSpan: Inline<Uint32Array, 2> = this.visitSpan;
    const [first, last] = visitSpan;
    return first !== 0xffffffff && first <= last ? [first, last] : null;
  }

  static getMemberHash(name: Uint8Array): NameKey {
    "use inline";
    return keyOfName(name);
  }

  getMemberWithHash(name: Uint8Array, hashValue: NameKey): Member | null {
    "use inline";
    "use inline";
    return this.members.getHashed(hashValue, name);
  }

  /**
   * # Safety
   * `name` must outlive the scope: see `Members::get_or_put_hashed`. The
   * parser's names are slices of the source or of the lexer's string
   * table, which outlive the AST arena.
   */
  getOrPutMemberWithHash(name: Bytes, hashValue: NameKey): MemberEntry {
    "use inline";
    "use inline";
    return this.members.getOrPut(hashValue, name);
  }

  /**
   * Associated-fn form of [`can_merge_symbols`] taking the scope's [`Kind`]
   * by value instead of `&self`. Lets the parser hold a single-probe
   * `members.entry()` borrow across the merge decision without re-borrowing
   * the whole `Scope` (which would alias the live entry under Stacked
   * Borrows). The method body only ever read `self.kind`.
   */
  static canMergeSymbolKinds(
    isTypescriptEnabled: boolean,
    scopeKind: ScopeKind,
    existing: SymbolKind,
    new_: SymbolKind,
  ): SymbolMergeResult {
    if (existing === SymbolKind.Unbound) return SymbolMergeResult.ReplaceWithNew;
    if (isTypescriptEnabled) {
      // In TypeScript, imports are allowed to silently collide with symbols within
      // the module. Presumably this is because the imports may be type-only:
      //
      //   import {Foo} from 'bar'
      //   class Foo {}
      //
      if (existing === SymbolKind.Import) return SymbolMergeResult.ReplaceWithNew;
      // "enum Foo {} enum Foo {}"
      // "namespace Foo { ... } enum Foo {}"
      if (new_ === SymbolKind.TsEnum && (existing === SymbolKind.TsEnum || existing === SymbolKind.TsNamespace))
        return SymbolMergeResult.ReplaceWithNew;
      // "namespace Foo { ... } namespace Foo { ... }"
      // "function Foo() {} namespace Foo { ... }"
      // "enum Foo {} namespace Foo { ... }"
      if (new_ === SymbolKind.TsNamespace)
        if (
          existing === SymbolKind.TsNamespace ||
          existing === SymbolKind.TsEnum ||
          existing === SymbolKind.HoistedFunction ||
          existing === SymbolKind.GeneratorOrAsyncFunction ||
          existing === SymbolKind.Class
        )
          return SymbolMergeResult.KeepExisting;
    }
    // "var foo; var foo;"
    // "var foo; function foo() {}"
    // "function foo() {} var foo;"
    // "function *foo() {} function *foo() {}" but not "{ function *foo() {} function *foo() {} }"
    if (
      Sym.isKindHoistedOrFunction(new_) &&
      Sym.isKindHoistedOrFunction(existing) &&
      (scopeKind === ScopeKind.Entry ||
        scopeKind === ScopeKind.FunctionBody ||
        scopeKind === ScopeKind.FunctionArgs ||
        (new_ === existing && Sym.isKindHoisted(existing)))
    )
      return SymbolMergeResult.ReplaceWithNew;
    // "get #foo() {} set #foo() {}"
    // "set #foo() {} get #foo() {}"
    if (
      (existing === SymbolKind.PrivateGet && new_ === SymbolKind.PrivateSet) ||
      (existing === SymbolKind.PrivateSet && new_ === SymbolKind.PrivateGet)
    )
      return SymbolMergeResult.BecomePrivateGetSetPair;
    if (
      (existing === SymbolKind.PrivateStaticGet && new_ === SymbolKind.PrivateStaticSet) ||
      (existing === SymbolKind.PrivateStaticSet && new_ === SymbolKind.PrivateStaticGet)
    )
      return SymbolMergeResult.BecomePrivateStaticGetSetPair;
    // "try {} catch (e) { var e }"
    if (existing === SymbolKind.CatchIdentifier && new_ === SymbolKind.Hoisted) return SymbolMergeResult.ReplaceWithNew;
    // "function() { var arguments }"
    if (existing === SymbolKind.Arguments && new_ === SymbolKind.Hoisted) return SymbolMergeResult.KeepExisting;
    // "function() { let arguments }"
    if (existing === SymbolKind.Arguments && new_ !== SymbolKind.Hoisted) return SymbolMergeResult.OverwriteWithNew;
    return SymbolMergeResult.Forbidden;
  }

  recursiveSetStrictMode(kind: StrictModeKind): void {
    if (this.strictMode === StrictModeKind.SloppyMode) {
      this.strictMode = kind;
      for (let i = 0; i < this.children.length; i++) this.children[i].recursiveSetStrictMode(kind);
      return;
    }
  }

  kindStopsHoisting(): boolean {
    "use inline";
    return this.kind >= 6;
  }
}

/**
 * All-empty `Scope` as a `const`. Used with struct-update syntax in the
 * parser's per-scope allocation hot path (`push_scope_for_parse_pass`
 * runs once per `{}` / function / class body) so the unspecified fields
 * are filled by a compile-time bit pattern instead of the runtime
 * `Default::default()` chain — i.e. no temporary `Scope` is constructed
 * and partially dropped, and `members`/`children`/`generated` come from a
 * const-folded zero header rather than three out-of-line `default()`
 * calls. `AstAlloc::vec` and `StringHashMap::new_in` are both `const fn`.
 */
function SCOPE_EMPTY(): Scope {
  return new Scope(
    ScopeKind.Block,
    null,
    [],
    new Members(),
    [],
    new Uint32Array([0xffffffff, 0xffffffff]),
    NO_REF,
    false,
    false,
    false,
    false,
    StrictModeKind.SloppyMode,
    false,
    null,
  );
}

export function nameOfScopeKind(x: ScopeKind): string {
  switch (x) {
    case ScopeKind.Block:
      return "block";
    case ScopeKind.With:
      return "with";
    case ScopeKind.Label:
      return "label";
    case ScopeKind.ClassName:
      return "class_name";
    case ScopeKind.ClassBody:
      return "class_body";
    case ScopeKind.CatchBinding:
      return "catch_binding";
    case ScopeKind.Entry:
      return "entry";
    case ScopeKind.FunctionArgs:
      return "function_args";
    case ScopeKind.FunctionBody:
      return "function_body";
    case ScopeKind.ClassStaticInit:
      return "class_static_init";
  }
}

export const enum SymbolMergeResult {
  Forbidden,
  ReplaceWithNew,
  OverwriteWithNew,
  KeepExisting,
  BecomePrivateGetSetPair,
  BecomePrivateStaticGetSetPair,
}

export const enum ScopeKind {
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
