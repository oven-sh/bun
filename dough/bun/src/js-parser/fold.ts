"use on demand";
import { type Bytes, bytesNear, isText } from "../../rust/bytes.ts";
import { unfailing } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { popcount32 } from "../../rust/integers.ts";
import { allFrom } from "../../rust/lists.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import { CommonJSNamedExport, commonJSExportValueDefault } from "../ast/ast-result.ts";
import { Binding } from "../ast/binding.ts";
import {
  type Await,
  Binary,
  type Call,
  CallUnwrap,
  type CommonJSExportIdentifier,
  CommonJSExportIdentifierBase,
  Dot,
  type ENumber,
  EObject,
  EString,
  If,
  type Import,
  type Index,
  type InlinedEnum,
  SpecialKind,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
  Unary,
  Undefined,
  identifierInit,
  newCommonJSExportIdentifier,
  newNumber,
} from "../ast/e.ts";
import {
  DataKind as AstExprDataKind,
  EXPR_EMPTY,
  Expr,
  commonJSExportIdentifierIntoDataStore,
  dataEBinary,
  dataEDot,
  dataEIdentifier,
  dataEObject,
  dataEString,
  dataTag,
  identifierIntoDataStore,
  intoDataStore,
  numberIntoDataStore,
  tagIsPrimitiveLiteral,
} from "../ast/expr.ts";
import { type Decl, NamespaceAlias, type Property as AstGProperty, PropertyKind } from "../ast/g.ts";
import {
  type AstRef,
  LOC_EMPTY,
  type Loc,
  Property as AstProperty,
  REF_NONE,
  Range,
  type Source,
  locIsEmpty,
  refEql,
  refInnerIndex,
  refIsValid,
} from "../ast/index.ts";
import { ImportItemStatus, LocRef, storeRefAsPtr, storeRefEq, storeStrEq_267 } from "../ast/nodes.ts";
import { Code } from "../ast/op.ts";
import { SExpr } from "../ast/s.ts";
import type { Scope } from "../ast/scope.ts";
import { Kind } from "../ast/symbol.ts";
import { DataKind as AstTsDataKind, type TSNamespaceMember } from "../ast/ts.ts";
import { astBox_NamespaceAlias } from "../bun-alloc/index.ts";
import { INLINE_PROPERTIES_IN_TRANSPILER } from "../bun-core/feature-flags.ts";
import { fmtIdentifier } from "../bun-core/fmt.ts";
import { stringViewFromBytes } from "../bun-core/string/index.ts";
import type { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { vecAppend, vecLenU32, vecSlice } from "../collections/vec-ext.ts";
import { autoHashContextCtxEql_AstRef, autoHashContextCtxHash_AstRef } from "../collections/zig-hash-map.ts";
import { boxU8sEqPartialEq } from "../common/answers.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { ThrownJsParserErrorError } from "./error.ts";
import { findSymbol } from "./index.ts";
import {
  RecentlyVisitedTSNamespace,
  deoptimizeCommonJsNamedExports,
  dynamicImportItemRecord,
  handleIdentifier,
  ignoreUsage,
  ignoreUsageOfIdentifierInDotChain,
  moduleScopeMut,
  newExpr,
  newSymbol,
  noteCommonjsExportUse,
  noteTrackedNamespaceUse,
  pLog,
  pS,
  recordUsage,
  requireNamespaceRef,
  valueForImportMetaMain,
  valueForRequire,
  wrapIdentifierHoisting,
  wrapInlinedEnum,
} from "./p.ts";
import type { P } from "./parse/index.ts";
import { Format, RelocateVars, RelocateVarsMode, UsedAs, usedAsIsAssigned, usedAsIsAssignedOrDeleted, usedAsIsCallee } from "./parser.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { slice16 } from "../model/ast/e.ts";
import { eStringJavascriptLength } from "../model/js-parser/fold.ts";
import { fileUrlFromString } from "../url/index.ts";

function eStringInit(data: Bytes): EString {
  "use inline";
  return new EString(
    data,
    /* next */ null,
    /* end */ null,
    /* ropeLen */ 0,
    /* preferTemplate */ false,
    /* isUtf16 */ false,
    /* tomlDatetime */ null,
  );
}

function eStringEqlBytes(s: Pinned<EString>, other: Bytes): boolean {
  "use inline";
  if (!s.isUtf16) return storeStrEq_267(s.data, other);
  const s16 = slice16(s);
  if (s16.length !== other.length) return false;
  const count = Math.min(s16.length, other.length);
  return allFrom(0, count, i => s16[i] === other[i]);
}

export function maybeRelocateVarsToTopLevel<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  decls: Lasting<Pinned<Decl>[]>,
  mode: RelocateVarsMode,
): RelocateVars {
  // Only do this when the scope is not already top-level and when we're not inside a function.
  if (storeRefEq(self.currentScope, self.moduleScope)) return new RelocateVars(null, false);
  // `StoreRef<Scope>` (Copy + safe `Deref`) lets the parent-chain walk
  // run without raw-pointer `unsafe` and without borrowing `p`.
  let scope = self.currentScope;
  while (!storeRefAsPtr<Pinned<Scope>>(scope)!.kindStopsHoisting()) {
    const parent = storeRefAsPtr<Pinned<Scope>>(scope)!.parent;
    scope = parent!;
  }
  if (!storeRefEq(scope, self.moduleScope)) return new RelocateVars(null, false);
  let value = EXPR_EMPTY;
  for (const decl of decls) {
    const binding = Binding.toExpr(decl.binding, self, wrapIdentifierHoisting);
    const declValue = decl.value;
    if (declValue !== null) value = value.joinWithComma(Expr.assign(binding, declValue));
    else if (mode === RelocateVarsMode.ForInOrForOf) value = value.joinWithComma(binding);
  }
  if (value.data.kind === AstExprDataKind.EMissing) return new RelocateVars(null, true);
  return new RelocateVars(pS(self, pinned(new SExpr(value, false)), value.loc), true);
}

export function maybeRewritePropertyAccess<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  loc: Loc,
  target: Expr,
  name: Bytes,
  nameLoc: Loc,
  usedAs: UsedAs,
): Expr | null {
  const canTrackDynamicImportMember = !usedAsIsAssignedOrDeleted(usedAs);
  // Loop + match with mutable scrutinee (a restartable switch).
  let swData = target.data;
  outer: for (;;) {
    const data = swData;
    switch (data.kind) {
      case AstExprDataKind.EAwait: {
        // `(await import("str")).foo` — record the alias; the
        // expression is left as written.
        const data2 = storeRefAsPtr<Pinned<Await>>(data.value)!.value.data;
        if (data2.kind === AstExprDataKind.EImport) {
          const im = data2.value;
          if (refIsValid(storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef) && canTrackDynamicImportMember) {
            self.importItemsForNamespace.getMut(storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef)!.put(name, new LocRef(nameLoc, REF_NONE));
            noteTrackedNamespaceUse(self, storeRefAsPtr<Pinned<Import>>(im)!.namespaceRef);
          }
        }
        break;
      }
      case AstExprDataKind.ERequireString: {
        const req = data.value;
        // `require("str").foo` — record the alias; the expression is left as-is.
        if (canTrackDynamicImportMember) {
          const ns = requireNamespaceRef(self, req);
          if (ns !== null) self.importItemsForNamespace.getMut(ns)!.put(name, new LocRef(nameLoc, REF_NONE));
        }
        break;
      }
      case AstExprDataKind.EIdentifier: {
        const id = data.value;
        // A local holding one module's namespace (`const ns = await
        // import(…)`) reads its exports as `import * as ns` does:
        // `ns.a` becomes an import item of that record, below.
        let dynamicRecord: u32 | null = null;
        if (self.dynamicImportNamespaceLocals.containsKey(id, autoHashContextCtxHash_AstRef)) {
          if (canTrackDynamicImportMember) dynamicRecord = dynamicImportItemRecord(self, id, name);
          // Otherwise record the alias so the importee can drop
          // unreferenced exports, and leave the access intact. An
          // assign/delete target leaves the use counted (namespace
          // escapes).
          if (dynamicRecord === null) {
            if (canTrackDynamicImportMember) {
              const map = self.importItemsForNamespace.getMut(id);
              if (map !== null) {
                map.put(name, new LocRef(nameLoc, REF_NONE));
                noteTrackedNamespaceUse(self, id);
              }
            }
            break outer;
          }
        }
        // Rewrite property accesses on explicit namespace imports as an identifier.
        // This lets us replace them easily in the printer to rebind them to
        // something else without paying the cost of a whole-tree traversal during
        // module linking just to rewrite these EDot expressions.
        if (self.options.bundle) {
          if (self.importItemsForNamespace.containsKey(id, autoHashContextCtxHash_AstRef)) {
            const existing = self.importItemsForNamespace.get(id, autoHashContextCtxHash_AstRef, autoHashContextCtxEql_AstRef)!.get(name);
            let ref_: AstRef;
            if (existing !== null) {
              ref_ = existing.ref_;
            } else {
              // Generate a new import item symbol in the module scope
              const newRef = newSymbol(self, Kind.Import, name);
              const newItem: LocRef = new LocRef(nameLoc, newRef);
              vecAppend<AstRef>(moduleScopeMut(self).generated, newRef);
              self.importItemsForNamespace.getMut(id)!.put(name, newItem);
              self.isImportItem.insertTrue(newRef, true, autoHashContextCtxEql_AstRef);
              const at = refInnerIndex(newRef);
              const symbol = self.symbols.room[at];
              // Mark this as generated in case it's missing. We don't want to
              // generate errors for missing import items that are automatically
              // generated.
              symbol.importItemStatus = ImportItemStatus.Generated;
              // Not bound to an export, it reads `ns.a`.
              if (dynamicRecord !== null)
                symbol.namespaceAlias = astBox_NamespaceAlias(
                  new NamespaceAlias(/* namespaceRef */ id, /* alias */ name, /* wasOriginallyPropertyAccess */ true, dynamicRecord),
                );
              ref_ = newRef;
            }
            // Undo the usage count for the namespace itself. This is used later
            // to detect whether the namespace symbol has ever been "captured"
            // or whether it has just been used to read properties off of.
            //
            // The benefit of doing this is that if both this module and the
            // imported module end up in the same module group and the namespace
            // symbol has never been captured, then we don't need to generate
            // any code for the namespace at all.
            //
            // A local holding an `import()` / `require()` namespace is a
            // declaration, and an item the linker does not bind prints
            // `ns.a`. Its use stays counted, as an accounted-for read, so
            // single-use substitution never drops the declaration from
            // under it.
            if (dynamicRecord !== null) noteTrackedNamespaceUse(self, id);
            else ignoreUsage(self, id);
            // Track how many times we've referenced this symbol
            recordUsage(self, ref_);
            if (usedAsIsCallee(usedAs)) self.symbols.room[refInnerIndex(ref_)].setCalledAsMethod(true);
            return handleIdentifier(self, nameLoc, ref_, name, usedAs, false);
          }
        }
        if (!self.isControlFlowDead && refEql(id, self.moduleRef)) {
          // Rewrite "module.require()" to "require()" for Webpack compatibility.
          // See https://github.com/webpack/webpack/pull/7750 for more info.
          // This also makes correctness a little easier.
          if (usedAs === UsedAs.CallTarget && isText(name, "require")) {
            ignoreUsage(self, self.moduleRef);
            return valueForRequire(self, nameLoc);
          }
          if (!self.commonjsNamedExportsDeoptimized && isText(name, "exports")) {
            if (usedAsIsAssigned(usedAs)) self.commonjsModuleExportsAssignedDeoptimized = true;
            // Detect if we are doing
            //
            //  module.exports = {
            //    foo: "bar"
            //  }
            //
            //  Note that it cannot be any of these:
            //
            //  module.exports += { };
            //  delete module.exports = {};
            //  module.exports()
            const holds = usedAs === UsedAs.AssignTarget && self.stmtExprValue.kind === AstExprDataKind.EBinary;
            if (holds && storeRefAsPtr<Pinned<Binary>>(dataEBinary(self.stmtExprValue)!)!.op === Code.BinAssign) {
              const stmtBin = dataEBinary(self.stmtExprValue)!;
              // if it's not top-level, don't do this
              // if you do
              //
              // exports.foo = 123;
              // module.exports = {};
              //
              // that's a de-opt.
              // anything which is not module.exports = {} is a de-opt.
              const holds2 =
                !storeRefEq(self.moduleScope, self.currentScope) ||
                self.commonjsNamedExports.inner.count() > 0 ||
                storeRefAsPtr<Pinned<Binary>>(stmtBin)!.right.data.kind !== AstExprDataKind.EObject;
              const holds3 = holds2 || storeRefAsPtr<Pinned<Binary>>(stmtBin)!.left.data.kind !== AstExprDataKind.EDot;
              const holds4 =
                holds3 ||
                !boxU8sEqPartialEq(
                  storeRefAsPtr<Pinned<Dot>>(dataEDot(storeRefAsPtr<Pinned<Binary>>(stmtBin)!.left.data)!)!.name,
                  letters("exports"),
                ) ||
                storeRefAsPtr<Pinned<Dot>>(dataEDot(storeRefAsPtr<Pinned<Binary>>(stmtBin)!.left.data)!)!.target.data.kind !==
                  AstExprDataKind.EIdentifier;
              const deopt =
                holds4 ||
                !refEql(
                  dataEIdentifier(storeRefAsPtr<Pinned<Dot>>(dataEDot(storeRefAsPtr<Pinned<Binary>>(stmtBin)!.left.data)!)!.target.data)!,
                  self.moduleRef,
                );
              if (deopt) {
                deoptimizeCommonJsNamedExports(self);
                return null;
              }
              const rightObj = dataEObject(storeRefAsPtr<Pinned<Binary>>(stmtBin)!.right.data)!;
              const props = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(rightObj)!.properties);
              for (const prop of props) {
                // if it's not a trivial object literal, de-opt
                const holds = prop.kind !== PropertyKind.Normal || prop.key === null || prop.key.data.kind !== AstExprDataKind.EString;
                let holds2: boolean =
                  holds ||
                  (prop.flags & (1 << AstProperty.IsMethod)) !== 0 ||
                  (prop.flags & (1 << AstProperty.IsComputed)) !== 0 ||
                  (prop.flags & (1 << AstProperty.IsSpread)) !== 0 ||
                  (prop.flags & (1 << AstProperty.IsStatic)) !== 0;
                if (!holds2) {
                  const data = prop.value!.data;
                  if (
                    data.kind === AstExprDataKind.ECommonjsExportIdentifier ||
                    data.kind === AstExprDataKind.EImportIdentifier ||
                    data.kind === AstExprDataKind.EIdentifier
                  ) {
                    // If it creates a new scope, we can't do this optimization right now
                    // Our scope order verification stuff will get mad
                    // But we should let you do module.exports = { bar: foo(), baz: 123 }
                    // just not module.exports = { bar: function() {}  }
                    // just not module.exports = { bar() {}  }
                    holds2 = false;
                  } else if (data.kind === AstExprDataKind.ECall) {
                    const call = data.value;
                    const callTarget = storeRefAsPtr<Pinned<Call>>(call)!.target.data;
                    if (
                      callTarget.kind === AstExprDataKind.ECommonjsExportIdentifier ||
                      callTarget.kind === AstExprDataKind.EImportIdentifier ||
                      callTarget.kind === AstExprDataKind.EIdentifier
                    ) {
                      holds2 = false;
                    } else {
                      holds2 = !tagIsPrimitiveLiteral(dataTag(callTarget));
                    }
                  } else {
                    holds2 = !prop.value!.isPrimitiveLiteral();
                  }
                }
                if (holds2) {
                  deoptimizeCommonJsNamedExports(self);
                  return null;
                }
              }
              // The loop above always runs to completion (no `break`), so
              // this block runs on every normal completion (including empty
              // `props`).
              // empty object de-opts because otherwise the statement becomes
              // <empty space> = {};
              deoptimizeCommonJsNamedExports(self);
              return null;
            }
            // Deoptimizations:
            //      delete module.exports
            //      module.exports();
            if (usedAs === UsedAs.CallTarget || usedAsIsAssignedOrDeleted(usedAs)) {
              deoptimizeCommonJsNamedExports(self);
              return null;
            }
            // rewrite `module.exports` to `exports`
            self.moduleExportsRewriteCount = (self.moduleExportsRewriteCount + 1) >>> 0;
            return new Expr(nameLoc, { kind: AstExprDataKind.ESpecial, value: { kind: SpecialKind.ModuleExports } });
          }
          if (self.options.bundle && isText(name, "id") && !usedAsIsAssigned(usedAs)) {
            // inline module.id
            ignoreUsage(self, self.moduleRef);
            return newExpr(self, pinned(eStringInit(self.source.path.pretty)), nameLoc, ownIntoDataStore);
          }
          if (self.options.bundle && isText(name, "filename") && !usedAsIsAssigned(usedAs)) {
            // inline module.filename
            ignoreUsage(self, self.moduleRef);
            return newExpr(self, pinned(eStringInit(self.source.path.getName().filename)), nameLoc, ownIntoDataStore);
          }
          if (self.options.bundle && isText(name, "path") && !usedAsIsAssigned(usedAs)) {
            // inline module.path
            ignoreUsage(self, self.moduleRef);
            return newExpr(self, pinned(eStringInit(self.source.path.pretty)), nameLoc, ownIntoDataStore);
          }
        }
        if (self.options.features.unwrapCommonjsToEsm) {
          if (!self.isControlFlowDead && refEql(id, self.exportsRef)) {
            if (!self.commonjsNamedExportsDeoptimized) {
              if (usedAs === UsedAs.DeleteTarget) {
                deoptimizeCommonJsNamedExports(self);
                return null;
              }
              const existing = self.commonjsNamedExports.get(name);
              let ref_: AstRef;
              if (existing !== null) {
                ref_ = existing.locRef.ref_;
              } else {
                const symName = allocSliceCopy2(bytesNear(`$${displayed(fmtIdentifier(name))}`));
                const newRef = newSymbol(self, Kind.Other, symName);
                vecAppend<AstRef>(moduleScopeMut(self).generated, newRef);
                self.commonjsNamedExports.put(
                  name,
                  new CommonJSNamedExport(
                    new LocRef(nameLoc, newRef),
                    /* needsDecl */ true,
                    /* assignCount */ 0,
                    /* declValue */ commonJSExportValueDefault(),
                  ),
                );
                if (self.commonjsNamedExportsNeedsConversion === 0xffffffff)
                  self.commonjsNamedExportsNeedsConversion = (self.commonjsNamedExports.inner.count() - 1) >>> 0;
                ref_ = newRef;
              }
              noteCommonjsExportUse(self, name, ref_, usedAs);
              ignoreUsage(self, id);
              recordUsage(self, ref_);
              return newExpr<TYPESCRIPT, false, CommonJSExportIdentifier>(self, ref_, nameLoc, commonJSExportIdentifierIntoDataStore);
            }
            if (self.options.features.commonjsAtRuntime && usedAsIsAssigned(usedAs)) self.hasCommonjsExportNames = true;
          }
        }
        // Handle references to namespaces or namespace members
        const expr = self.tsNamespace.expr;
        const x = expr.kind === AstExprDataKind.EIdentifier && refEql(id, expr.value);
        if (x && !usedAsIsAssignedOrDeleted(usedAs)) return maybeRewritePropertyAccessForNamespace(self, name, target, loc, nameLoc);
        break;
      }
      case AstExprDataKind.EString: {
        const str_ = data.value;
        if (self.options.features.minifySyntax) {
          // minify "long-string".length to 11
          if (isText(name, "length")) {
            const len = eStringJavascriptLength(storeRefAsPtr<Pinned<EString>>(str_)!);
            if (len !== null) return newExpr<TYPESCRIPT, false, ENumber>(self, newNumber(len), loc, numberIntoDataStore);
          }
        }
        break;
      }
      case AstExprDataKind.EInlinedEnum:
        swData = storeRefAsPtr<Pinned<InlinedEnum>>(data.value)!.value.data;
        continue;
      case AstExprDataKind.EObject: {
        const obj = data.value;
        if (INLINE_PROPERTIES_IN_TRANSPILER) {
          if (self.options.features.minifySyntax) {
            // Rewrite a property access like this:
            //   { f: () => {} }.f
            // To:
            //   () => {}
            //
            // To avoid thinking too much about edgecases, only do this for:
            //   1) Objects with a single property
            //   2) Not a method, not a computed property
            if (
              vecLenU32(storeRefAsPtr<EObject>(obj)!.properties) === 1 &&
              !usedAsIsAssignedOrDeleted(usedAs) &&
              usedAs !== UsedAs.CallTarget
            ) {
              const prop = vecSlice<Vec<Pinned<AstGProperty>>, Pinned<AstGProperty>>(storeRefAsPtr<EObject>(obj)!.properties)[0];
              const value = prop.value;
              const key = prop.key;
              if (value !== null && key !== null) {
                const holds = popcount32(prop.flags) === 0 && key.data.kind === AstExprDataKind.EString;
                if (
                  holds &&
                  eStringEqlBytes(storeRefAsPtr<Pinned<EString>>(dataEString(key.data)!)!, name) &&
                  !isText(name, "__proto__") &&
                  value.canBeInlinedFromPropertyAccess()
                )
                  return value;
              }
            }
          }
        }
        break;
      }
      case AstExprDataKind.EImportMeta:
        if (isText(name, "main")) return valueForImportMetaMain(self, false, target.loc);
        if (isText(name, "hot")) {
          return new Expr(loc, {
            kind: AstExprDataKind.ESpecial,
            value: self.options.features.hotModuleReloading ? { kind: SpecialKind.HotEnabled } : { kind: SpecialKind.HotDisabled },
          });
        }
        // Inline import.meta properties for Bake
        if (self.options.framework !== null || (self.options.bundle && self.options.outputFormat === Format.Cjs)) {
          if (isText(name, "dir") || isText(name, "dirname"))
            return newExpr(self, pinned(eStringInit(self.source.path.getName().dir)), nameLoc, ownIntoDataStore);
          if (isText(name, "file"))
            return newExpr(self, pinned(eStringInit(self.source.path.getName().filename)), nameLoc, ownIntoDataStore);
          if (isText(name, "path")) return newExpr(self, pinned(eStringInit(self.source.path.text)), nameLoc, ownIntoDataStore);
          if (isText(name, "url")) {
            // Inline import.meta.url as file:// URL
            const bunstr = stringViewFromBytes(self.source.path.text);
            const url = allocSliceCopy2(bytesNear(formatted(f => fileUrlFromString(bunstr).fmt2(f))));
            // Inline import.meta.dir
            // Inline import.meta.file (filename only)
            // Inline import.meta.path (full path)
            return newExpr(self, pinned(eStringInit(url)), nameLoc, ownIntoDataStore);
          }
        }
        // Make all property accesses on `import.meta.url` side effect free.
        return newExpr(
          self,
          pinned(
            new Dot(
              target,
              name,
              nameLoc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ true,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          target.loc,
          ownIntoDataStore,
        );
      case AstExprDataKind.ERequireCallTarget:
        if (isText(name, "main")) return new Expr(loc, { kind: AstExprDataKind.ERequireMain });
        break;
      case AstExprDataKind.EDot: {
        const data2 = data.value;
        // EDot and EIndex are handled with structurally identical arms.
        const expr = self.tsNamespace.expr;
        const x = expr.kind === AstExprDataKind.EDot && storeRefAsPtr<Pinned<Dot>>(data2) === storeRefAsPtr<Pinned<Dot>>(expr.value);
        if (x && !usedAsIsAssignedOrDeleted(usedAs)) return maybeRewritePropertyAccessForNamespace(self, name, target, loc, nameLoc);
        break;
      }
      case AstExprDataKind.EIndex: {
        const data2 = data.value;
        const expr = self.tsNamespace.expr;
        const x = expr.kind === AstExprDataKind.EIndex && storeRefAsPtr<Pinned<Index>>(data2) === storeRefAsPtr<Pinned<Index>>(expr.value);
        if (x && !usedAsIsAssignedOrDeleted(usedAs)) return maybeRewritePropertyAccessForNamespace(self, name, target, loc, nameLoc);
        break;
      }
      case AstExprDataKind.ESpecial: {
        const special = data.value;
        if (special.kind === SpecialKind.ModuleExports) {
          if (self.options.features.unwrapCommonjsToEsm) {
            if (!self.isControlFlowDead) {
              if (!self.commonjsNamedExportsDeoptimized) {
                if (usedAs === UsedAs.DeleteTarget) {
                  deoptimizeCommonJsNamedExports(self);
                  return null;
                }
                const existing = self.commonjsNamedExports.get(name);
                let ref_: AstRef;
                if (existing !== null) {
                  ref_ = existing.locRef.ref_;
                } else {
                  const symName = allocSliceCopy2(bytesNear(`$${displayed(fmtIdentifier(name))}`));
                  const newRef = newSymbol(self, Kind.Other, symName);
                  vecAppend<AstRef>(moduleScopeMut(self).generated, newRef);
                  self.commonjsNamedExports.put(
                    name,
                    new CommonJSNamedExport(
                      new LocRef(nameLoc, newRef),
                      /* needsDecl */ true,
                      /* assignCount */ 0,
                      /* declValue */ commonJSExportValueDefault(),
                    ),
                  );
                  if (self.commonjsNamedExportsNeedsConversion === 0xffffffff)
                    self.commonjsNamedExportsNeedsConversion = (self.commonjsNamedExports.inner.count() - 1) >>> 0;
                  ref_ = newRef;
                }
                noteCommonjsExportUse(self, name, ref_, usedAs);
                recordUsage(self, ref_);
                // Record this as from module.exports
                return newExpr<TYPESCRIPT, false, CommonJSExportIdentifier>(
                  self,
                  newCommonJSExportIdentifier(ref_, CommonJSExportIdentifierBase.ModuleDotExports),
                  nameLoc,
                  commonJSExportIdentifierIntoDataStore,
                );
              }
              if (self.options.features.commonjsAtRuntime && usedAsIsAssigned(usedAs)) self.hasCommonjsExportNames = true;
            }
          }
        } else if (special.kind === SpecialKind.HotEnabled || special.kind === SpecialKind.HotDisabled) {
          const enabled = self.options.features.hotModuleReloading;
          if (isText(name, "data")) {
            return enabled
              ? new Expr(loc, { kind: AstExprDataKind.ESpecial, value: { kind: SpecialKind.HotData } })
              : Expr.init(EObject.default2(), loc, ownIntoDataStore);
          }
          if (isText(name, "accept")) {
            if (!enabled) {
              self.methodCallMustBeReplacedWithUndefined = true;
              return new Expr(loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() });
            }
            return new Expr(loc, { kind: AstExprDataKind.ESpecial, value: { kind: SpecialKind.HotAccept } });
          }
          const inLookupTable =
            isText(name, "decline") ||
            isText(name, "dispose") ||
            isText(name, "prune") ||
            isText(name, "invalidate") ||
            isText(name, "on") ||
            isText(name, "off") ||
            isText(name, "send");
          // Membership check over 7 fixed keys.
          if (inLookupTable) {
            if (enabled)
              return Expr.init(
                pinned(
                  new Dot(
                    Expr.initIdentifier(self.hmrApiRef, target.loc),
                    name,
                    nameLoc,
                    /* optionalChain */ null,
                    /* canBeRemovedIfUnused */ false,
                    /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
                    /* isImportPropertyUse */ false,
                  ),
                ),
                loc,
                ownIntoDataStore,
              );
            self.methodCallMustBeReplacedWithUndefined = true;
            return new Expr(loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() });
          }
          // This error is a bit out of place since the HMR
          // API is validated in the parser instead of at
          // runtime. When the API is not validated in this
          // way, the developer may unintentionally read or
          // write internal fields of HMRModule.
          pLog(self).addErrorFmt<Pinned<Source> | null>(self.source, loc, `import.meta.hot.${asUtf8(name)} does not exist`);
          return new Expr(loc, { kind: AstExprDataKind.EUndefined, value: new Undefined() });
        }
        break;
      }
    }
    break;
  }
  return null;
}

function maybeRewritePropertyAccessForNamespace<TYPESCRIPT extends boolean>(
  self: P<TYPESCRIPT, false>,
  name: Bytes,
  target: Expr,
  loc: Loc,
  nameLoc: Loc,
): Expr | null {
  const map = storeRefAsPtr<Pinned<StringArrayHashMap<Pinned<TSNamespaceMember>>>>(self.tsNamespace.map!)!;
  const value = map.get(name);
  if (value !== null) {
    const data = value.data;
    switch (data.kind) {
      case AstTsDataKind.EnumNumber: {
        const num = data.value;
        ignoreUsageOfIdentifierInDotChain(self, target);
        return wrapInlinedEnum(self, new Expr(loc, { kind: AstExprDataKind.ENumber, value: newNumber(num) }), name);
      }
      case AstTsDataKind.EnumString: {
        const strPtr = data.value;
        ignoreUsageOfIdentifierInDotChain(self, target);
        return wrapInlinedEnum(self, newExpr(self, storeRefAsPtr<Pinned<EString>>(strPtr)!, loc, intoDataStore), name);
      }
      case AstTsDataKind.Namespace: {
        const namespace = data.value;
        // If this isn't a constant, return a clone of this property access
        // but with the namespace member data associated with it so that
        // more property accesses off of this property access are recognized.
        const expr = newExpr(
          self,
          pinned(
            new Dot(
              target,
              name,
              nameLoc,
              /* optionalChain */ null,
              /* canBeRemovedIfUnused */ false,
              /* callCanBeUnwrappedIfUnused */ CallUnwrap.Never,
              /* isImportPropertyUse */ false,
            ),
          ),
          loc,
          ownIntoDataStore,
        );
        self.tsNamespace.become(new RecentlyVisitedTSNamespace(expr.data, namespace));
        return expr;
      }
    }
  }
  return null;
}

export function checkIfDefinedHelper<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, expr: Expr): Expr {
  const flags = expr.data.kind === AstExprDataKind.EIdentifier ? UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER : 0;
  const left = newExpr(self, pinned(new Unary(Code.UnTypeof, expr, flags)), LOC_EMPTY, ownIntoDataStore);
  const right = newExpr(self, pinned(EString.fromStatic(letters("undefined"))), LOC_EMPTY, ownIntoDataStore);
  return newExpr(self, pinned(new Binary(left, right, Code.BinStrictEq)), LOC_EMPTY, ownIntoDataStore);
}

export function maybeDefinedHelper<TYPESCRIPT extends boolean>(self: P<TYPESCRIPT, false>, identifierExpr: Expr): Expr {
  const test = checkIfDefinedHelper(self, identifierExpr);
  const objectRef = unfailing(() => findSymbol(self, LOC_EMPTY, letters("Object")), ThrownJsParserErrorError).ref;
  const yes = newExpr(self, identifierInit(objectRef), LOC_EMPTY, identifierIntoDataStore);
  return newExpr(self, pinned(new If(test, yes, identifierExpr)), LOC_EMPTY, ownIntoDataStore);
}

export function maybeCommaSpreadError<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  commaAfterSpread: Loc,
): void {
  if (locIsEmpty(commaAfterSpread)) return;
  pLog(self).addRangeError(self.source, new Range(commaAfterSpread, 1), letters('Unexpected "," after rest pattern'));
}
