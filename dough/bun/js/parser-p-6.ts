import { fixedOf } from "dough";
import { Vec8, bytesOf, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref, truncate, unreachable } from "../rust/core.ts";
import { hasStack } from "./base/failure.ts";
import { innerIndex, keyOfRef } from "./base/ref.ts";
import { MsgData } from "./base/log.ts";
import { Member, NameKey } from "./base/members.ts";
import { Sym, SymbolKind } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { PropertyKind } from "./ast-g.ts";
import { Location, LogLevel, PropertyFlag, SourceRange, locI, locToNullable } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EObject } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { exprDataESpread } from "./ast-expr-2.ts";
import { BArray, BIdentifier, BObject, BProperty } from "./ast-b.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { DeferredErrors, ExprBindingTuple, InvalidLoc, InvalidLocTag, ScopeOrder } from "./parser-parser-2.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import { newExprEMissing } from "./parser-p-3.ts";
import { setMustNotBeRenamedThroughLinks } from "./parser-p-4.ts";
import { willUseRenamer } from "./parser-p-5.ts";
import { newSymbol } from "./parser-p-7.ts";
import { panic } from "./parser-p-8.ts";
import { ArrayBinding, StrictModeKind } from "./ast-nodes.ts";
import { Scope, ScopeKind, nameOfScopeKind } from "./ast-scope.ts";

const BYTES_28 = bytesOf("(");
const BYTES_3d = bytesOf("=");

export function hoistSymbols(p: P, scope: Scope): void {
  // This runs before the visit pass, so it walks the scope tree at the full
  // nesting depth the parser allowed; deep trees must error here instead of
  // overflowing the stack.
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, -1);
    return;
  }
  // The directive of a function also makes strict what its parameters hold, such as a function in a decorator.
  if (scope.kind === ScopeKind.FunctionArgs && scope.strictMode === StrictModeKind.ExplicitStrictMode)
    for (let i = 0; i < scope.children.length; i++) scope.children[i].recursiveSetStrictMode(StrictModeKind.ExplicitStrictMode);
  // `StoreRef` is the arena back-pointer with safe `Deref`/`DerefMut` —
  // scope is arena-owned and valid for the parser 'a lifetime; the visit
  // pass is single-threaded so no aliasing `&mut` is outstanding. Read the
  // immutable bits (kind/parent/strict_mode/members snapshot) up front; the
  // only later access is the `scope.generated` push (DerefMut, after the
  // shared borrow is dropped) and the post-loop `children` walk.
  const scopeRef = scope;
  if (!scopeRef.kindStopsHoisting()) {
    // Check for collisions that would prevent to hoisting "var" symbols up to the enclosing function scope
    const scopeParent = scopeRef.parent;
    if (scopeParent !== null) {
      const scopeStrictMode: StrictModeKind = scopeRef.strictMode;
      const scopeIsWith = scopeRef.kind === ScopeKind.With;
      // The loop below never inserts into `scope.members` itself (only ancestors), so
      // snapshotting `(name_ptr, Member)` pairs up front preserves iteration semantics
      // and lets us re-borrow `*scope` mutably inside the body.
      const members = scopeRef.members;
      const memberSnapshot: [Bytes, Member][] = [];
      for (let each = members.first; each !== null; each = each.next) {
        const { name: k, member: m } = each;
        memberSnapshot.push([k, m]);
      }
      // `scope_ref` (shared borrow of the `StoreRef` local) must end
      // before the `DerefMut` write to `scope.generated` inside the
      // loop; NLL drops it at last use (the snapshot block above).
      nextMember: for (const value of memberSnapshot) {
        let value2: Member = value[1];
        let symbolIdx: usize = innerIndex(value2.ref);
        // `Symbol.original_name` is an arena-owned `StoreStr` valid for 'a.
        const name = p.symbols[symbolIdx].originalName;
        let hash: NameKey | null = null;
        if (scopeParent.kind === ScopeKind.CatchBinding && p.symbols[symbolIdx].kind !== SymbolKind.Hoisted) {
          hash = Scope.getMemberHash(name);
          const existingMember = scopeParent.getMemberWithHash(name, hash!);
          if (existingMember !== null) {
            p.log.alreadyDeclared(p.source, name, value2.loc, existingMember.loc);
            continue;
          }
        }
        if (!p.symbols[symbolIdx].isHoisted()) continue;
        let scope2: Scope | null = scopeParent;
        let isSloppyModeBlockLevelFnStmt: boolean = false;
        const originalMemberRef = value2.ref;
        if (p.symbols[symbolIdx].kind === SymbolKind.HoistedFunction) {
          // Block-level function declarations behave like "let" in strict mode
          if (scopeStrictMode !== StrictModeKind.SloppyMode) continue;
          // In sloppy mode, block level functions behave like "let" except with
          // an assignment to "var", sort of. This code:
          //
          //   if (x) {
          //     f();
          //     function f() {}
          //   }
          //   f();
          //
          // behaves like this code:
          //
          //   if (x) {
          //     let f2 = function() {}
          //     var f = f2;
          //     f2();
          //   }
          //   f();
          //
          if (willUseRenamer(p)) {
            // `Symbol.original_name` is an arena-owned `StoreStr` valid for 'a.
            const originalName = p.symbols[symbolIdx].originalName;
            const hoistedRef = newSymbol(p, SymbolKind.Hoisted, originalName);
            // No live `&` borrow of `scope` exists here (the members
            // snapshot was taken by value); `StoreRef` `DerefMut`.
            scope.generated.push(hoistedRef);
            p.hoistedRefForSloppyModeBlockFn.set(keyOfRef(value2.ref), hoistedRef);
            value2 = value2.withRef(hoistedRef);
            symbolIdx = innerIndex(hoistedRef);
            isSloppyModeBlockLevelFnStmt = true;
          }
        }
        // `with (obj) var t = 2` declares `t` in the "with" scope, which the walk below starts above.
        if (scopeIsWith) setMustNotBeRenamedThroughLinks(p, value2.ref);
        if (hash === null) hash = Scope.getMemberHash(name);
        while (scope2 !== null) {
          let scopePtr: Scope = scope2;
          // `_scope_ptr` walks the parent chain so it never aliases `scope`
          // (whose only live borrow is the by-value members snapshot above).
          const scope3 = scopePtr;
          const scopeKind: ScopeKind = scope3.kind;
          // Variable declarations hoisted past a "with" statement may actually end
          // up overwriting a property on the target of the "with" statement instead
          // of initializing the variable. We must not rename them or we risk
          // causing a behavior change.
          //
          //   var obj = { foo: 1 }
          //   with (obj) { var foo = 2 }
          //   assert(foo === undefined)
          //   assert(obj.foo === 2)
          //
          if (scopeKind === ScopeKind.With) setMustNotBeRenamedThroughLinks(p, value2.ref);
          const memberInScope = scope3.getMemberWithHash(name, hash!);
          if (memberInScope !== null) {
            const existingIdx = innerIndex(memberInScope.ref);
            const existingKind: SymbolKind = p.symbols[existingIdx].kind;
            // We can hoist the symbol from the child scope into the symbol in
            // this scope if:
            //
            //   - The symbol is unbound (i.e. a global variable access)
            //   - The symbol is also another hoisted variable
            //   - The symbol is a function of any kind and we're in a function or module scope
            //
            // Is this unbound (i.e. a global access) or also hoisted?
            if (
              existingKind === SymbolKind.Unbound ||
              existingKind === SymbolKind.Hoisted ||
              (Sym.isKindFunction(existingKind) && (scopeKind === ScopeKind.Entry || scopeKind === ScopeKind.FunctionBody))
            ) {
              // Silently merge this symbol into the existing symbol
              p.symbols[symbolIdx].link = memberInScope.ref;
              if (p.symbols[symbolIdx].mustNotBeRenamed()) setMustNotBeRenamedThroughLinks(p, memberInScope.ref);
              scope3.getOrPutMemberWithHash(name, hash!).member = memberInScope;
              // "function foo() {} { var foo; }"
              if (scopePtr === p.moduleScope && p.symbols[symbolIdx].kind === SymbolKind.Hoisted && Sym.isKindFunction(existingKind))
                p.hasTopLevelFunctionMergedWithVar = true;
              continue nextMember;
            }
            // Otherwise if this isn't a catch identifier, it's a collision
            if (existingKind !== SymbolKind.CatchIdentifier && existingKind !== SymbolKind.Arguments) {
              // An identifier binding from a catch statement and a function
              // declaration can both silently shadow another hoisted symbol
              if (p.symbols[symbolIdx].kind !== SymbolKind.CatchIdentifier && p.symbols[symbolIdx].kind !== SymbolKind.HoistedFunction) {
                if (!isSloppyModeBlockLevelFnStmt) {
                  const r = rangeOfIdentifier503(p.source, value2.loc);
                  const msg = new Vec8();
                  msg.addUtf8(`${display(name)} was originally declared here`);
                  const notes = fixedOf<MsgData>([new MsgData(display(msg.view()), Location.initOrNull(p.source, r))]);
                  p.log.errorWithNotes(
                    p.source,
                    rangeOfIdentifier503(p.source, memberInScope.loc),
                    `${display(name)} has already been declared`,
                    notes,
                  );
                } else if (scopePtr === scopeParent) {
                  // Never mind about this, turns out it's not needed after all
                  p.hoistedRefForSloppyModeBlockFn.take(keyOfRef(originalMemberRef));
                }
              }
              continue nextMember;
            }
            // If this is a catch identifier, silently merge the existing symbol
            // into this symbol but continue hoisting past this catch scope
            p.symbols[existingIdx].link = value2.ref;
            scope3.getOrPutMemberWithHash(name, hash!).member = value2;
          }
          if (scope3.kindStopsHoisting()) {
            scope3.getOrPutMemberWithHash(name, hash!).member = value2;
            break;
          }
          scope2 = scope3.parent;
        }
      }
    }
  }
  // `StoreRef` Deref — arena-owned, valid for parser 'a lifetime; the
  // recursive calls only touch descendant scopes.
  const children = scope.children;
  for (const child of children) hoistSymbols(p, child);
}

function nextScopeInOrderForVisitPass(p: P): ScopeOrder {
  "use inline";
  return p.scopeOrderToVisit[p.scopeOrderAt++];
}

export function pushScopeForVisitPass(p: P, kind: ScopeKind, loc: Loc): void {
  if (p.reportedStackOverflow) {
    for (; p.scopeOrderAt < p.scopeOrderToVisit.length; p.scopeOrderAt++) {
      const head = p.scopeOrderToVisit[p.scopeOrderAt];
      if (head.loc === loc && head.scopeRef().kind === kind) break;
    }
  }
  const order = nextScopeInOrderForVisitPass(p);
  // Sanity-check that the scopes generated by the first and second passes match
  // The kind check is unconditional in release builds; only the loc
  // check is debug-only. Preserve that grouping here.
  const orderScope = order.scopeRef();
  if (orderScope.kind !== kind) {
    p.log.level = LogLevel.Verbose;
    p.log.debug(p.source, new SourceRange(loc, 0), `Expected this scope (.${nameOfScopeKind(kind)})`);
    p.log.debug(p.source, new SourceRange(order.loc, 0), `Found this scope (.${nameOfScopeKind(orderScope.kind)})`);
    panic(p, "Scope mismatch while visiting", "");
  }
  let scope: Scope = order.scopeRef();
  scope.visitSpan[0] = p.visitScopeCount;
  p.visitScopeCount++;
  p.currentScope = scope;
  p.scopesForCurrentPart.push(order.scope);
}

export function pushScopeForParsePass(p: P, KIND: ScopeKind, loc: Loc): usize {
  let parent: Scope = p.currentScope;
  // Consume the arena `&mut Scope` directly into a `NonNull` so the
  // SharedRW raw-pointer tag derived inside `NonNull::from` is the one
  // stored in `parent.children` / `current_scope` / `scopes_in_order`.
  // Deriving `scope_nn` from a `&mut` reborrow and then writing through
  // the original `&mut` would pop `scope_nn`'s tag off the borrow stack
  // (Stacked Borrows); going `&mut → NonNull → StoreRef` avoids that —
  // every later deref/store goes through the `StoreRef` wrapping `scope_nn`.
  // `..Scope::EMPTY` (a `const`) instead of `..Default::default()` so the
  // remaining fields are filled from a compile-time value: no temporary
  // `Scope` is built via the `Default` chain and then partially dropped,
  // and the `members`/`children`/`generated` empty headers const-fold.
  // This runs once per pushed scope (every block/fn/class body).
  const scopeNn = Scope.initial();
  scopeNn.kind = KIND;
  scopeNn.parent = parent;
  // `StoreRef` wraps the SharedRW `NonNull` derived above; every later
  // `Deref`/`DerefMut` goes through `scope_nn`, so reborrows do not pop
  // its tag (see comment above).
  let scope: Scope = scopeNn;
  // `parent != scope` (fresh alloc) so the two `&mut` do not alias.
  parent.children.push(scope);
  scope.strictMode = parent.strictMode;
  p.currentScope = scope;
  if (KIND === ScopeKind.With) {
    // "with" statements change the default from ESModule to CommonJS at runtime.
    // "with" statements are not allowed in strict mode.
    if (p.options.features.commonjsAtRuntime) p.hasWithScope = true;
    // Marked up the chain like contains_direct_eval, for compute_reserved_names_for_scope.
    let scopeIter: Scope | null = scope;
    while (scopeIter !== null) {
      let s: Scope = scopeIter;
      if (s.containsWith) break;
      s.containsWith = true;
      scopeIter = s.parent;
    }
  }
  // Copy down function arguments into the function body scope. That way we get
  // errors if a statement in the function body tries to re-declare any of the
  // arguments.
  if (KIND === ScopeKind.FunctionBody) {
    for (let each = parent.members.first; each !== null; each = each.next) {
      const { name: key, member: value } = each;
      // Don't copy down the optional function expression name. Re-declaring
      // the name of a function expression is allowed.
      const value2 = value;
      const adjacentKind: SymbolKind = p.symbols[innerIndex(value2.ref)].kind;
      if (adjacentKind !== SymbolKind.HoistedFunction) scope.members.put(key, value2);
    }
  }
  // Remember the length in case we call popAndDiscardScope() later
  const scopeIndex = p.scopesInOrder.length;
  p.scopesInOrder.push(ScopeOrder.create(loc, scope));
  // Output.print("\nLoc: {d}\n", .{loc.start});
  return scopeIndex;
}

function convertExprToBinding(p: P, expr: Expr, invalidLoc: InvalidLoc[]): Binding | null {
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.EMissing:
      return null;
    case ExprTag.EIdentifier: {
      const ex = data.value;
      return new Binding(expr.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ex) });
    }
    case ExprTag.EArray: {
      const ex = data.value;
      const spread = locToNullable(ex.commaAfterSpread);
      if (spread !== null) invalidLoc.push(new InvalidLoc(spread, InvalidLocTag.Spread));
      if (ex.isParenthesized)
        invalidLoc.push(new InvalidLoc(p.source.rangeOfOperatorBefore(expr.loc, BYTES_28).loc, InvalidLocTag.Parentheses));
      // p.markSyntaxFeature(Destructing)
      const items: ArrayBinding[] = [];
      let isSpread: boolean = false;
      for (let i = 0; i < ex.items.length; i++) {
        const item = new Ref<Expr>(ex.items[i]);
        const data2 = item.value.data;
        if (data2.kind === ExprTag.ESpread) {
          isSpread = true;
          item.value = exprDataESpread(item.value.data)!.value;
        }
        const res = convertExprToBindingAndInitializer(p, item, invalidLoc, isSpread);
        items.push(
          new ArrayBinding(res.binding !== null ? res.binding : new Binding(item.value.loc, { kind: BindingTag.BMissing }), res.expr),
        );
      }
      return new Binding(expr.loc, { kind: BindingTag.BArray, value: new BArray(fixedOf(items), isSpread, ex.isSingleLine) });
    }
    case ExprTag.EObject: {
      let ex: EObject = data.value;
      const sp = locToNullable(ex.commaAfterSpread);
      if (sp !== null) invalidLoc.push(new InvalidLoc(sp, InvalidLocTag.Spread));
      if (ex.isParenthesized)
        invalidLoc.push(new InvalidLoc(p.source.rangeOfOperatorBefore(expr.loc, BYTES_28).loc, InvalidLocTag.Parentheses));
      const properties: BProperty[] = [];
      for (let i = 0; i < ex.properties.length; i++) {
        const item = ex.properties[i];
        if ((item.flags & (1 << PropertyFlag.IsMethod)) !== 0 || item.kind === PropertyKind.Get || item.kind === PropertyKind.Set) {
          invalidLoc.push(
            new InvalidLoc(
              item.key!.loc,
              (item.flags & (1 << PropertyFlag.IsMethod)) !== 0
                ? InvalidLocTag.Method
                : item.kind === PropertyKind.Get
                  ? InvalidLocTag.Getter
                  : InvalidLocTag.Setter,
            ),
          );
          continue;
        }
        let it: Expr | null = item.value;
        if (it === null) unreachable();
        const it2 = new Ref<Expr>(it);
        const tup = convertExprToBindingAndInitializer(p, it2, invalidLoc, false);
        it = it2.value;
        item.value = it;
        const initializer = tup.expr ?? item.initializer;
        const isSpread = item.kind === PropertyKind.Spread || (item.flags & (1 << PropertyFlag.IsSpread)) !== 0;
        let flags: u8 = 0;
        if (isSpread) flags |= 1 << PropertyFlag.IsSpread;
        if ((item.flags & (1 << PropertyFlag.IsComputed)) !== 0) flags |= 1 << PropertyFlag.IsComputed;
        const it3 = item.key;
        properties.push(
          new BProperty(
            flags,
            it3 !== null ? it3 : newExprEMissing(p, expr.loc),
            tup.binding !== null ? tup.binding : new Binding(expr.loc, { kind: BindingTag.BMissing }),
            initializer,
          ),
        );
      }
      return new Binding(expr.loc, {
        kind: BindingTag.BObject,
        value: new BObject(fixedOf(properties), ex.isSingleLine, ex.closeBraceLoc),
      });
    }
    default:
      invalidLoc.push(new InvalidLoc(expr.loc, InvalidLocTag.Unknown));
      return null;
  }
}

export function convertExprToBindingAndInitializer(p: P, expr: Ref<Expr>, invalidLog: InvalidLoc[], isSpread: boolean): ExprBindingTuple {
  let initializer: Expr | null = null;
  // `Expr` is `Copy`; read it by value so the `EBinary` arm can switch
  // `expr` to `bin.left` via `StoreRef::Deref` (safe arena read) instead
  // of forging a `&mut` through `as_ptr()`. The result is only ever read.
  let expr2: Expr = expr.value;
  const data = expr2.data;
  if (data.kind === ExprTag.EBinary) {
    const bin = data.value;
    if (bin.op === OpCode.BinAssign) {
      initializer = bin.right;
      expr2 = bin.left;
    }
  }
  const bind = convertExprToBinding(p, expr2, invalidLog);
  if (initializer !== null) {
    const initial = initializer;
    const equalsRange = p.source.rangeOfOperatorBefore(initial.loc, BYTES_3d);
    if (isSpread) p.log.error(p.source, equalsRange, "A rest argument cannot have a default initializer");
  }
  return new ExprBindingTuple(initializer, bind);
}

export function forbidLexicalDecl(p: P, loc: Loc): void {
  "use cold";
  p.log.errorAt(p.source, loc, "Cannot use a declaration in a single-statement context");
}

/**
 * If we attempt to parse TypeScript syntax outside of a TypeScript file
 * make it a compile error
 */
export function markTypeScriptOnly(p: P): void {
  "use inline";
  if (!p.typescript) {
    // ─── Conditional field types ───
    // Rust const generics cannot select a type, so we
    // store both variants behind an enum and gate access in methods.
    unreachable();
  }
}

export function logExprErrors(p: P, errors: DeferredErrors): void {
  const r = errors.invalidExprDefaultValue;
  if (r !== null) p.log.error(p.source, r, 'Unexpected "="');
  const r2 = errors.invalidExprAfterQuestion;
  if (r2 !== null) {
    p.log.error(p.source, r2, `Unexpected ${display(p.source.contents.subarray(locI(r2.loc), r2.endI()))}`);
    return;
  }
}

export function popAndDiscardScope(p: P, scopeIndex: usize): void {
  // Move up to the parent scope
  const toDiscard = p.currentScope;
  const parent = toDiscard.parent!;
  p.currentScope = parent;
  // Truncate the scope order where we started to pretend we never saw this scope
  truncate(p.scopesInOrder, scopeIndex);
  const children = parent.children;
  // Remove the last child from the parent scope
  const last = children.length - 1;
  if (children[last] !== toDiscard) {
    panic(p, "Internal error", "");
  } else {
    return;
  }
}
