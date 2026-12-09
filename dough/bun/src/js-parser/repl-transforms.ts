"use on demand";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { letters } from "dough";
import { type BArray, BKind, type BObject, Identifier as AstBIdentifier } from "../ast/b.ts";
import { Binding } from "../ast/binding.ts";
import {
  Arrow,
  Await,
  Binary,
  Call,
  CallKind,
  CallUnwrap,
  Dot,
  EArray,
  EObject,
  EString,
  type Identifier as AstEIdentifier,
  Import as AstEImport,
  Missing,
  Null,
  Spread,
  This,
} from "../ast/e.ts";
import { EXPR_EMPTY, type Expr, identifierIntoDataStore } from "../ast/expr.ts";
import { Decl, FnBody, Property as AstGProperty, PropertyKind } from "../ast/g.ts";
import {
  type AstRef,
  LOC_EMPTY,
  type Loc,
  PROPERTY_NONE,
  Property as AstProperty,
  REF_NONE,
  locIsEmpty,
  refInnerIndex,
} from "../ast/index.ts";
import { type ClauseItem, DeclaredSymbolList, type Dependency, Part, PartTag, storeRefAsPtr, storeRefGet } from "../ast/nodes.ts";
import { Code } from "../ast/op.ts";
import { type Class, type Import as AstSImport, Kind, Local, LocalOrigin, Return, SExpr, type SFunction } from "../ast/s.ts";
import { DataKind, type Stmt } from "../ast/stmt.ts";
import type { Use } from "../ast/symbol.ts";
import { MetadataKind } from "../ast/ts.ts";
import { astAllocVec } from "../bun-alloc/index.ts";
import { babyVecIntoBumpSliceMut } from "../bun-alloc/mimalloc-arena.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { vecFromArenaSlice2, vecSlice } from "../collections/vec-ext.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { b, importRecordListItems, newExpr, pS } from "./p.ts";
import type { P } from "./parse/index.ts";
import { allocSliceFillWith } from "../model/alloc/mimalloc-arena.ts";

/**
 * Apply REPL-mode transforms to the AST.
 * This transforms code for interactive evaluation:
 * - Wraps the last expression in { value: expr } for result capture
 * - Wraps code with await in async IIFE with variable hoisting
 *
 * `directives` is the prologue of the line. The transform puts it back in front of the
 * statements. Returns `false` when it left `parts` as they were and did not place it.
 */
export function applyReplTransforms<TS extends boolean>(
  self: P<TS, false>,
  parts: Pinned<Vec<Pinned<Part>>>,
  directives: Lasting<Stmt[]>,
): boolean {
  // Skip transform if there's a top-level return (indicates module pattern)
  if (self.hasTopLevelReturn) return false;
  // Collect all statements
  let totalStmtsCount: usize = directives.length;
  for (const part of parts.all()) totalStmtsCount += part.stmts.length;
  if (totalStmtsCount === 0) return true;
  // Collect all statements into a single array
  const allStmts = pinned(roomy<Stmt>(totalStmtsCount));
  allStmts.add(directives);
  for (const part of parts.all()) {
    for (const stmt of part.stmts) allStmts.push(stmt);
  }
  const allStmts2 = babyVecIntoBumpSliceMut(allStmts);
  // Check if there's top-level await or imports (imports become dynamic awaited imports)
  let hasTopLevelAwait: boolean = self.topLevelAwaitKeyword.len > 0;
  if (!hasTopLevelAwait) {
    for (const stmt of allStmts2) {
      if (stmt.data.kind === DataKind.SImport) {
        hasTopLevelAwait = true;
        break;
      }
    }
  }
  // Apply transform with is_async based on presence of top-level await
  replTransformWithHoisting(self, parts, allStmts2, hasTopLevelAwait);
  return true;
}

/**
 * Transform code with hoisting and IIFE wrapper
 * `isAsync`: true for async IIFE (when top-level await present), false for sync IIFE
 */
function replTransformWithHoisting<TS extends boolean>(
  self: P<TS, false>,
  parts: Pinned<Vec<Pinned<Part>>>,
  allStmts: Lasting<Stmt[]>,
  isAsync: boolean,
): void {
  if (allStmts.length === 0) return;
  // Lists for hoisted declarations and inner statements
  const hoistedStmts = pinned(roomy<Stmt>(allStmts.length));
  const innerStmts = pinned(roomy<Stmt>(allStmts.length));
  // Process each statement - hoist all declarations for REPL persistence
  for (const stmt of allStmts) {
    const data = stmt.data;
    switch (data.kind) {
      case DataKind.SLocal: {
        const local = data.value;
        // Hoist all declarations as var so they become context properties
        // In sloppy mode, var at top level becomes a property of the global/context object
        // This is essential for REPL variable persistence across vm.runInContext calls
        // Extract individual identifiers from binding patterns for hoisting
        const hoistedDeclList = pinned(new Vec<Pinned<Decl>>());
        for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
          replExtractIdentifiersFromBinding(self, decl.binding, hoistedDeclList);
        }
        if (hoistedDeclList.length !== 0)
          hoistedStmts.push(
            pS(self, pinned(new Local(Kind.KVar, /* decls */ hoistedDeclList.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc),
          );
        // Create assignment expressions for the inner statements
        for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
          const value = decl.value;
          if (value !== null) {
            // Create assignment expression: binding = value
            const assignExpr = replCreateBindingAssignment(self, decl.binding, value);
            innerStmts.push(pS(self, pinned(new SExpr(assignExpr, false)), stmt.loc));
          }
        }
        break;
      }
      case DataKind.SFunction: {
        const func = data.value;
        // For function declarations:
        // Hoist as: var funcName;
        // Inner: this.funcName = funcName; function funcName() {}
        const nameLoc = storeRefAsPtr<Pinned<SFunction>>(func)!.func.name;
        if (nameLoc !== null) {
          const nameRef = nameLoc.ref_;
          const decls = pinned(replOneDecl(Binding.alloc(pinned(new AstBIdentifier(nameRef)), nameLoc.loc)));
          hoistedStmts.push(pS(self, pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc));
          // Add this.funcName = funcName assignment
          const thisExpr = newExpr(self, new This(), stmt.loc, ownIntoDataStore);
          // `originalName` is an arena-owned `StoreStr` valid for 'a; `.slice()`
          // detaches the borrow from `this.symbols` so the &mut self calls below
          // don't conflict.
          const nameStr = self.symbols.room[refInnerIndex(nameRef)].originalName;
          const thisDot = newExpr(
            self,
            pinned(
              new Dot(
                /* target */ thisExpr,
                nameStr,
                nameLoc.loc,
                /* optionalChain */ null,
                /* canBeRemovedIfUnused */ false,
                /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                /* isImportPropertyUse */ false,
              ),
            ),
            stmt.loc,
            ownIntoDataStore,
          );
          const funcId = newExpr(self, nameRef, nameLoc.loc, identifierIntoDataStore);
          const assign = newExpr(self, pinned(new Binary(thisDot, funcId, Code.BinAssign)), stmt.loc, ownIntoDataStore);
          innerStmts.push(pS(self, pinned(new SExpr(assign, false)), stmt.loc));
        }
        // Add the function declaration itself
        innerStmts.push(stmt);
        break;
      }
      case DataKind.SClass: {
        const class_ = data.value;
        // For class declarations:
        // Hoist as: var ClassName; (use var so it persists to vm context)
        // Inner: ClassName = class ClassName {}
        const nameLoc = storeRefAsPtr<Pinned<Class>>(class_)!.class_.className;
        if (nameLoc !== null) {
          const nameRef = nameLoc.ref_;
          const decls = pinned(replOneDecl(Binding.alloc(pinned(new AstBIdentifier(nameRef)), nameLoc.loc)));
          hoistedStmts.push(pS(self, pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc));
          // Convert class declaration to assignment: ClassName = class ClassName {}
          const classExpr = newExpr(self, pinned(storeRefAsPtr<Pinned<Class>>(class_)!.class_.copy()), stmt.loc, ownIntoDataStore);
          const classId = newExpr(self, nameRef, nameLoc.loc, identifierIntoDataStore);
          const assign = newExpr(self, pinned(new Binary(classId, classExpr, Code.BinAssign)), stmt.loc, ownIntoDataStore);
          innerStmts.push(pS(self, pinned(new SExpr(assign, false)), stmt.loc));
        } else {
          innerStmts.push(stmt);
        }
        break;
      }
      case DataKind.SImport: {
        const importData = data.value;
        // Convert static imports to dynamic imports for REPL evaluation:
        //   import X from 'mod'      -> var X = (await import('mod')).default
        //   import { a, b } from 'mod' -> var {a, b} = await import('mod')
        //   import * as X from 'mod'   -> var X = await import('mod')
        //   import 'mod'              -> await import('mod')
        const pathStr = importRecordListItems(self.importRecords)[storeRefAsPtr<Pinned<AstSImport>>(importData)!.importRecordIndex].path
          .text;
        const strExpr = newExpr(
          self,
          pinned(
            new EString(
              /* data */ pathStr,
              /* next */ null,
              /* end */ null,
              /* ropeLen */ 0,
              /* preferTemplate */ false,
              /* isUtf16 */ false,
              /* tomlDatetime */ null,
            ),
          ),
          stmt.loc,
          ownIntoDataStore,
        );
        const importExpr = newExpr(
          self,
          pinned(new AstEImport(strExpr, /* options */ EXPR_EMPTY, /* importRecordIndex */ 0xffffffff, /* namespaceRef */ REF_NONE)),
          stmt.loc,
          ownIntoDataStore,
        );
        const awaitExpr = newExpr(self, pinned(new Await(importExpr)), stmt.loc, ownIntoDataStore);
        // `items` is an arena-owned `StoreSlice<ClauseItem>` valid for 'a.
        const importItems = storeRefAsPtr<Pinned<AstSImport>>(importData)!.items;
        if (!locIsEmpty(storeRefAsPtr<Pinned<AstSImport>>(importData)!.starNameLoc)) {
          // import * as X from 'mod' -> var X = await import('mod')
          const decls = pinned(
            replOneDecl(Binding.alloc(pinned(new AstBIdentifier(storeRefAsPtr<Pinned<AstSImport>>(importData)!.namespaceRef)), stmt.loc)),
          );
          hoistedStmts.push(pS(self, pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc));
          const left = newExpr(self, storeRefAsPtr<Pinned<AstSImport>>(importData)!.namespaceRef, stmt.loc, identifierIntoDataStore);
          const assign = newExpr(self, pinned(new Binary(left, awaitExpr, Code.BinAssign)), stmt.loc, ownIntoDataStore);
          innerStmts.push(pS(self, pinned(new SExpr(assign, false)), stmt.loc));
        } else {
          const defaultName = storeRefAsPtr<Pinned<AstSImport>>(importData)!.defaultName;
          if (defaultName !== null) {
            // import X from 'mod' -> var X = (await import('mod')).default
            // import X, { a } from 'mod' -> var __ns = await import('mod'); var X = __ns.default; var a = __ns.a;
            const defaultRef = defaultName.ref_;
            const decls = pinned(replOneDecl(Binding.alloc(pinned(new AstBIdentifier(defaultRef)), defaultName.loc)));
            hoistedStmts.push(pS(self, pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), stmt.loc));
            if (importItems.length !== 0) {
              // Share a single await import() between default and named imports.
              // namespace_ref is synthesized by processImportStatement for all non-star imports.
              replConvertNamedImports(
                self,
                storeRefAsPtr<Pinned<AstSImport>>(importData)!,
                importItems,
                awaitExpr,
                hoistedStmts,
                innerStmts,
                stmt.loc,
              );
              const nsRefExpr = newExpr(
                self,
                storeRefAsPtr<Pinned<AstSImport>>(importData)!.namespaceRef,
                stmt.loc,
                identifierIntoDataStore,
              );
              const dotDefault = newExpr(
                self,
                pinned(
                  new Dot(
                    /* target */ nsRefExpr,
                    /* name */ letters("default"),
                    stmt.loc,
                    /* optionalChain */ null,
                    /* canBeRemovedIfUnused */ false,
                    /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                    /* isImportPropertyUse */ false,
                  ),
                ),
                stmt.loc,
                ownIntoDataStore,
              );
              const left = newExpr(self, defaultRef, defaultName.loc, identifierIntoDataStore);
              const assign = newExpr(self, pinned(new Binary(left, dotDefault, Code.BinAssign)), stmt.loc, ownIntoDataStore);
              innerStmts.push(pS(self, pinned(new SExpr(assign, false)), stmt.loc));
            } else {
              const dotDefault = newExpr(
                self,
                pinned(
                  new Dot(
                    /* target */ awaitExpr,
                    /* name */ letters("default"),
                    stmt.loc,
                    /* optionalChain */ null,
                    /* canBeRemovedIfUnused */ false,
                    /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                    /* isImportPropertyUse */ false,
                  ),
                ),
                stmt.loc,
                ownIntoDataStore,
              );
              const left = newExpr(self, defaultRef, defaultName.loc, identifierIntoDataStore);
              const assign = newExpr(self, pinned(new Binary(left, dotDefault, Code.BinAssign)), stmt.loc, ownIntoDataStore);
              innerStmts.push(pS(self, pinned(new SExpr(assign, false)), stmt.loc));
            }
          } else if (importItems.length !== 0) {
            // import { a, b } from 'mod' -> destructure from await import('mod')
            replConvertNamedImports(
              self,
              storeRefAsPtr<Pinned<AstSImport>>(importData)!,
              importItems,
              awaitExpr,
              hoistedStmts,
              innerStmts,
              stmt.loc,
            );
          } else {
            // import 'mod' (side-effect only) -> await import('mod')
            innerStmts.push(pS(self, pinned(new SExpr(awaitExpr, false)), stmt.loc));
          }
        }
        break;
      }
      default:
        innerStmts.push(stmt);
    }
  }
  // Wrap the last expression in return { value: expr }
  replWrapLastExpressionWithReturn(self, innerStmts);
  // Create the IIFE: (() => { ...inner_stmts... })() or (async () => { ... })()
  const innerSlice = babyVecIntoBumpSliceMut(innerStmts);
  const arrow = newExpr(
    self,
    pinned(
      new Arrow(
        /* args */ [],
        new FnBody(LOC_EMPTY, innerSlice),
        isAsync,
        /* hasRestArg */ false,
        /* preferExpr */ false,
        /* hasReactHooksSuppression */ false,
      ),
    ),
    LOC_EMPTY,
    ownIntoDataStore,
  );
  const iife = newExpr(
    self,
    pinned(
      new Call(
        /* target */ arrow,
        /* args */ astAllocVec<Expr>(),
        /* optionalChain */ null,
        CallKind.AsPrinted,
        /* closeParenLoc */ LOC_EMPTY,
        /* canBeUnwrappedIfUnused */ CallUnwrap.Never,
        /* wasJsxElement */ false,
      ),
    ),
    LOC_EMPTY,
    ownIntoDataStore,
  );
  // Final output: hoisted declarations + IIFE call
  const finalStmtsCount = hoistedStmts.length + 1;
  const finalStmts = pinned(roomy<Stmt>(finalStmtsCount));
  for (const stmt of hoistedStmts.all()) finalStmts.push(stmt);
  finalStmts.push(pS(self, pinned(new SExpr(iife, false)), LOC_EMPTY));
  const finalSlice = babyVecIntoBumpSliceMut(finalStmts);
  // Update parts. A line that is only a directive prologue arrives with
  // no parts at all, because `_parse` took the prologue off its
  // statements. Create one so that the IIFE is kept.
  if (parts.length === 0) {
    parts.push(
      new Part(
        /* stmts */ finalSlice,
        /* scopes */ [],
        /* importRecordIndices */ new Vec<u32>(),
        /* declaredSymbols */ DeclaredSymbolList.default(),
        ArrayHashMap.default2<AstRef, Use, AutoContext, typeof AutoContext>(AutoContext),
        /* importSymbolPropertyUses */ null,
        /* dependencies */ new Vec<Dependency>(),
        /* canBeRemovedIfUnused */ false,
        /* forceTreeShaking */ false,
        PartTag.None,
      ),
    );
  } else {
    parts.room[0].stmts = finalSlice;
    parts.truncate(1);
  }
}

/**
 * Convert named imports to individual var assignments from the dynamic import
 * import { a, b as c } from 'mod' ->
 *   var a; var c;  (hoisted)
 *   var __mod = await import('mod'); a = __mod.a; c = __mod.b;  (inner)
 */
function replConvertNamedImports<TS extends boolean>(
  self: P<TS, false>,
  importData: Pinned<AstSImport>,
  importItems: Lasting<Pinned<ClauseItem>[]>,
  awaitExpr: Expr,
  hoistedStmts: Pinned<Vec<Stmt>>,
  innerStmts: Pinned<Vec<Stmt>>,
  loc: Loc,
): void {
  // Store the module in the namespace ref: var __ns = await import('mod')
  const decls = pinned(replOneDecl(Binding.alloc(pinned(new AstBIdentifier(importData.namespaceRef)), loc)));
  hoistedStmts.push(pS(self, pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
  const left = newExpr(self, importData.namespaceRef, loc, identifierIntoDataStore);
  const nsAssign = newExpr(self, pinned(new Binary(left, awaitExpr, Code.BinAssign)), loc, ownIntoDataStore);
  innerStmts.push(pS(self, pinned(new SExpr(nsAssign, false)), loc));
  // For each named import: var name; name = __ns.originalName;
  for (const importItem of importItems) {
    const itemRef = importItem.name.ref_;
    const decls = pinned(replOneDecl(Binding.alloc(pinned(new AstBIdentifier(itemRef)), importItem.name.loc)));
    hoistedStmts.push(pS(self, pinned(new Local(Kind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), loc));
    const nsRefExpr = newExpr(self, importData.namespaceRef, loc, identifierIntoDataStore);
    // `alias` is an arena-owned `StoreStr` valid for 'a.
    const aliasStr = importItem.alias;
    const propAccess = newExpr(
      self,
      pinned(
        new Dot(
          /* target */ nsRefExpr,
          /* name */ aliasStr,
          importItem.name.loc,
          /* optionalChain */ null,
          /* canBeRemovedIfUnused */ false,
          /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
          /* isImportPropertyUse */ false,
        ),
      ),
      loc,
      ownIntoDataStore,
    );
    const left = newExpr(self, itemRef, importItem.name.loc, identifierIntoDataStore);
    const itemAssign = newExpr(self, pinned(new Binary(left, propAccess, Code.BinAssign)), loc, ownIntoDataStore);
    innerStmts.push(pS(self, pinned(new SExpr(itemAssign, false)), loc));
  }
}

/** Wrap the last expression in return { value: expr } */
function replWrapLastExpressionWithReturn<TS extends boolean>(self: P<TS, false>, innerStmts: Pinned<Vec<Stmt>>): void {
  if (innerStmts.length !== 0) {
    let lastIdx: usize = innerStmts.length;
    outer: while (lastIdx > 0) {
      lastIdx--;
      const lastStmt = innerStmts.room[lastIdx];
      const data = lastStmt.data;
      switch (data.kind) {
        case DataKind.SEmpty:
        case DataKind.SComment:
          continue;
        case DataKind.SExpr: {
          const exprData = data.value;
          // Wrap in return { value: expr }
          const wrapped = replWrapExprInValueObject(self, storeRefAsPtr<Pinned<SExpr>>(exprData)!.value);
          const next = pS(self, pinned(new Return(wrapped)), lastStmt.loc);
          innerStmts.room[lastIdx] = next;
          break outer;
        }
        case DataKind.SDirective: {
          const directive = data.value;
          // A directive is a string expression, and node's repl prints its value.
          const valueStr = directive.value.value;
          const strExpr = newExpr(
            self,
            pinned(
              new EString(
                /* data */ valueStr,
                /* next */ null,
                /* end */ null,
                /* ropeLen */ 0,
                /* preferTemplate */ false,
                /* isUtf16 */ false,
                /* tomlDatetime */ null,
              ),
            ),
            lastStmt.loc,
            ownIntoDataStore,
          );
          const wrapped = replWrapExprInValueObject(self, strExpr);
          const next = pS(self, pinned(new Return(wrapped)), lastStmt.loc);
          innerStmts.room[lastIdx] = next;
          break outer;
        }
        default:
          break outer;
      }
    }
  }
}

/** Extract individual identifiers from a binding pattern for hoisting */
function replExtractIdentifiersFromBinding<TS extends boolean>(
  self: P<TS, false>,
  binding: Binding,
  decls: Pinned<Vec<Pinned<Decl>>>,
): void {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BIdentifier: {
      const ident = data.value;
      decls.push(new Decl(b(self, pinned(new AstBIdentifier(storeRefAsPtr<Pinned<AstBIdentifier>>(ident)!.ref)), binding.loc), null));
      break;
    }
    case BKind.BArray: {
      const arr = data.value;
      for (const item of storeRefAsPtr<Pinned<BArray>>(arr)!.getItems()) replExtractIdentifiersFromBinding(self, item.binding, decls);
      break;
    }
    case BKind.BObject: {
      const obj = data.value;
      for (const prop of storeRefAsPtr<Pinned<BObject>>(obj)!.getProperties()) replExtractIdentifiersFromBinding(self, prop.value, decls);
      break;
    }
    case BKind.BMissing:
      break;
  }
}

/**
 * Create { __proto__: null, value: expr } wrapper object
 * Uses null prototype to create a clean data object
 */
function replWrapExprInValueObject<TS extends boolean>(self: P<TS, false>, expr: Expr): Expr {
  const properties = pinned(roomy<Pinned<AstGProperty>>(2));
  // __proto__: null - creates null-prototype object
  const key = newExpr(
    self,
    pinned(
      new EString(
        /* data */ letters("__proto__"),
        /* next */ null,
        /* end */ null,
        /* ropeLen */ 0,
        /* preferTemplate */ false,
        /* isUtf16 */ false,
        /* tomlDatetime */ null,
      ),
    ),
    expr.loc,
    ownIntoDataStore,
  );
  const value = newExpr(self, new Null(), expr.loc, ownIntoDataStore);
  properties.push(
    new AstGProperty(
      /* initializer */ null,
      PropertyKind.Normal,
      /* flags */ PROPERTY_NONE,
      /* classStaticBlock */ null,
      /* tsDecorators */ [],
      key,
      value,
      { kind: MetadataKind.MNone },
    ),
  );
  // value: expr - the actual result value
  const key2 = newExpr(
    self,
    pinned(
      new EString(
        /* data */ letters("value"),
        /* next */ null,
        /* end */ null,
        /* ropeLen */ 0,
        /* preferTemplate */ false,
        /* isUtf16 */ false,
        /* tomlDatetime */ null,
      ),
    ),
    expr.loc,
    ownIntoDataStore,
  );
  properties.push(
    new AstGProperty(
      /* initializer */ null,
      PropertyKind.Normal,
      /* flags */ PROPERTY_NONE,
      /* classStaticBlock */ null,
      /* tsDecorators */ [],
      key2,
      /* value */ expr,
      { kind: MetadataKind.MNone },
    ),
  );
  return newExpr(
    self,
    new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    ),
    expr.loc,
    ownIntoDataStore,
  );
}

/** Create assignment expression from binding pattern */
function replCreateBindingAssignment<TS extends boolean>(self: P<TS, false>, binding: Binding, value: Expr): Expr {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BIdentifier: {
      const ident = data.value;
      const left = newExpr(self, storeRefAsPtr<Pinned<AstBIdentifier>>(ident)!.ref, binding.loc, identifierIntoDataStore);
      return newExpr(self, pinned(new Binary(left, value, Code.BinAssign)), binding.loc, ownIntoDataStore);
    }
    case BKind.BArray:
      // For array destructuring, create: [a, b] = value
      return newExpr(
        self,
        pinned(new Binary(replConvertBindingToExpr(self, binding), value, Code.BinAssign)),
        binding.loc,
        ownIntoDataStore,
      );
    case BKind.BObject:
      // For object destructuring, create: {a, b} = value
      return newExpr(
        self,
        pinned(new Binary(replConvertBindingToExpr(self, binding), value, Code.BinAssign)),
        binding.loc,
        ownIntoDataStore,
      );
    case BKind.BMissing:
      // Return Missing expression to match convertBindingToExpr
      return newExpr(self, new Missing(), binding.loc, ownIntoDataStore);
  }
}

/**
 * Convert a binding pattern to an expression (for assignment targets)
 * Handles spread/rest patterns in arrays and objects to match Binding.toExpr behavior
 */
function replConvertBindingToExpr<TS extends boolean>(self: P<TS, false>, binding: Binding): Expr {
  const data = binding.data;
  switch (data.kind) {
    case BKind.BIdentifier: {
      const ident = data.value;
      return newExpr<TS, false, AstEIdentifier>(
        self,
        storeRefAsPtr<Pinned<AstBIdentifier>>(ident)!.ref,
        binding.loc,
        identifierIntoDataStore,
      );
    }
    case BKind.BArray: {
      const arr = data.value;
      const arr2 = storeRefGet(arr);
      const arrItems = arr2.getItems();
      const items = pinned(roomy<Expr>(arrItems.length));
      for (let i = 0; i < arrItems.length; i++) {
        const arrItem = arrItems[i];
        const expr = replConvertBindingToExpr(self, arrItem.binding);
        // Check for spread pattern: if has_spread and this is the last element
        if (arr2.hasSpread && i === arrItems.length - 1) {
          items.push(newExpr(self, pinned(new Spread(expr)), expr.loc, ownIntoDataStore));
        } else {
          const defaultVal = arrItem.defaultValue;
          if (defaultVal !== null) {
            items.push(newExpr(self, pinned(new Binary(expr, defaultVal, Code.BinAssign)), arrItem.binding.loc, ownIntoDataStore));
          } else {
            items.push(expr);
          }
        }
      }
      return newExpr(
        self,
        new EArray(
          items.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          arr2.isSingleLine,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBracketLoc */ LOC_EMPTY,
        ),
        binding.loc,
        ownIntoDataStore,
      );
    }
    case BKind.BObject: {
      const obj = data.value;
      const obj2 = storeRefGet(obj);
      const objProps = obj2.getProperties();
      const properties = pinned(roomy<Pinned<AstGProperty>>(objProps.length));
      for (const prop of objProps) {
        // Set kind to .spread if the property has spread flag
        const { flags, key } = prop;
        const kind = (prop.flags & (1 << AstProperty.IsSpread)) !== 0 ? PropertyKind.Spread : PropertyKind.Normal;
        const value = replConvertBindingToExpr(self, prop.value);
        const initializer = prop.defaultValue;
        properties.push(
          new AstGProperty(initializer, kind, flags, /* classStaticBlock */ null, /* tsDecorators */ [], key, value, {
            kind: MetadataKind.MNone,
          }),
        );
      }
      return newExpr(
        self,
        new EObject(
          properties.moved(),
          /* commaAfterSpread */ LOC_EMPTY,
          obj2.isSingleLine,
          /* isParenthesized */ false,
          /* wasOriginallyMacro */ false,
          /* closeBraceLoc */ LOC_EMPTY,
        ),
        binding.loc,
        ownIntoDataStore,
      );
    }
    case BKind.BMissing:
      return newExpr(self, new Missing(), binding.loc, ownIntoDataStore);
  }
}

/** Bump-allocate a single-element `G.DeclList`. */
function replOneDecl(binding: Binding): Vec<Pinned<Decl>> {
  const slice = allocSliceFillWith(1, (given): Pinned<Decl> => new Decl(binding, null));
  return vecFromArenaSlice2(slice);
}
