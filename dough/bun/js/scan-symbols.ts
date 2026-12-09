import { display, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { NO_REF, innerIndex } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Member } from "./base/members.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { NamespaceAlias } from "./ast-g.ts";
import type { Loc } from "./ast.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { FindSymbolResult } from "./parser-parser-2.ts";
import { TSNamespaceScope, tSMemberDataIsEnum } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { recordUsageImpl, setMustNotBeRenamedThroughLinks } from "./parser-p-4.ts";
import { checkForNonBmpCodePoint, newSymbol } from "./parser-p-7.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";

export function findSymbol(p: P, loc: Loc, name: Bytes): FindSymbolResult {
  return findSymbolWithRecordUsage(true, p, loc, name);
}

export function findSymbolWithRecordUsage<RECORD_USAGE extends Exact<boolean>>(
  recordUsage: RECORD_USAGE,
  p: P,
  loc: Loc,
  name: Bytes,
): FindSymbolResult {
  // Every `break 'brk` below assigns `declare_loc` first; the one
  // early-`return` builds its own `FindSymbolResult` without reading it.
  let declareLoc: Loc;
  let isInsideWithScope: boolean = false;
  let scopeUse: boolean = true;
  // This function can show up in profiling.
  // That's part of why we do this.
  // Instead of rehashing `name` for every scope, we do it just once.
  const hash = Scope.getMemberHash(name);
  let ref: SymbolRef;
  brk: {
    // `Scope.parent` is an arena-backref `Option<StoreRef<Scope>>`; walk via the
    // safe `StoreRef` wrapper (Deref) instead of a raw-ptr loop.
    let current: Scope | null = p.currentScope;
    let didForbidArguments: boolean = false;
    while (current !== null) {
      const scope: Scope = current;
      // Track if we're inside a "with" statement body
      if (scope.kind === ScopeKind.With) isInsideWithScope = true;
      // Forbid referencing "arguments" inside class bodies
      if (scope.forbidArguments && !didForbidArguments && isText(name, "arguments")) {
        const r = rangeOfIdentifier503(p.source, loc);
        p.log.error(p.source, r, `Cannot access "${display(name)}" here`);
        didForbidArguments = true;
      }
      // Is the symbol a member of this scope?
      const member = scope.getMemberWithHash(name, hash);
      if (member !== null) {
        declareLoc = member.loc;
        // Unbound globals live in the module scope.
        scopeUse = p.trackScopeUses && (scope.parent !== null || p.symbols[innerIndex(member.ref)].kind !== SymbolKind.Unbound);
        ref = member.ref;
        break brk;
      }
      // Is the symbol a member of this scope's TypeScript namespace?
      // `scope.ts_namespace` is only assigned behind `IS_TYPESCRIPT_ENABLED`
      // guards, so the probe is dead for JS inputs — gate it so the
      // load+branch fold away in the `TYPESCRIPT == false` monomorphization.
      if (p.typescript) {
        const tsNamespace = scope.tsNamespace;
        if (tsNamespace !== null) {
          let tsNamespace2: TSNamespaceScope = tsNamespace;
          const ts = tsNamespace2;
          const exported = ts.exportedMembers;
          const member2 = exported.get(name);
          if (member2 !== null) {
            if (tSMemberDataIsEnum(member2.data) === ts.isEnumScope) {
              declareLoc = member2.loc;
              // If this is an identifier from a sibling TypeScript namespace, then we're
              // going to have to generate a property access instead of a simple reference.
              // Lazily-generate an identifier that represents this property access.
              // Split into get-then-insert so the &mut self borrow
              // (self.new_symbol) does not overlap the map borrow.
              const existing = ts.propertyAccesses.get(name);
              if (existing !== null) {
                ref = existing;
                break brk;
              }
              const argRef = ts.argRef;
              const newRef = newSymbol(p, SymbolKind.Other, name);
              // Re-borrow ts_namespace mutably after &mut self.
              const tsMut = tsNamespace2;
              tsMut.propertyAccesses.set(name, newRef);
              p.symbols[innerIndex(newRef)].namespaceAlias = new NamespaceAlias(argRef, name, false, 0xffffffff);
              ref = newRef;
              break brk;
            }
          }
        }
      }
      current = scope.parent;
    }
    // Allocate an "unbound" symbol
    checkForNonBmpCodePoint(p, loc, name);
    if (!recordUsage) return new FindSymbolResult(NO_REF, loc, isInsideWithScope);
    const gpe = p.moduleScope.getOrPutMemberWithHash(name, hash);
    // I don't think this happens?
    if (gpe.found) {
      const existing = gpe.member;
      declareLoc = existing.loc;
      ref = existing.ref;
      break brk;
    }
    // gpe borrows self.module_scope while self.new_symbol needs &mut self.
    // Drop gpe, allocate, then re-insert.
    const newRef = newSymbol(p, SymbolKind.Unbound, name);
    if (p.options.features.injectJestGlobals) p.jest.didDeclareUnbound(name, newRef);
    p.moduleScope.getOrPutMemberWithHash(name, hash).member = new Member(newRef, loc);
    declareLoc = loc;
    scopeUse = false;
    ref = newRef;
    break brk;
  }
  // If we had to pass through a "with" statement body to get to the symbol
  // declaration, then this reference could potentially also refer to a
  // property on the target object of the "with" statement. We must not rename
  // it or we risk changing the behavior of the code.
  if (isInsideWithScope) setMustNotBeRenamedThroughLinks(p, ref);
  // Track how many times we've referenced this symbol
  if (recordUsage) recordUsageImpl(p, ref, scopeUse);
  return new FindSymbolResult(ref, declareLoc, isInsideWithScope);
}
