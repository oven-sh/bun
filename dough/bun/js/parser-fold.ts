import { bytesOf, display, isSame, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { NO_REF, innerIndex, isSameRef, isValidRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { fileUrl } from "./by-hand.ts";
import { popcount32, utf8Of, validIdentifier } from "./base/text.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { findSymbol } from "./scan-symbols.ts";
import { OpCode } from "./ast-op.ts";
import { SExpr } from "./ast-s.ts";
import { Binding } from "./ast-binding.ts";
import { Decl, NamespaceAlias, PropertyKind } from "./ast-g.ts";
import { PropertyFlag, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CommonJSNamedExport, commonJSExportValueDefault } from "./ast-result.ts";
import {
  CallUnwrap,
  CommonJSExportIdentifierBase,
  EBinary,
  EDot,
  EObject,
  ESpecialKind,
  EUnary,
  NoTomlDateTimeKind,
  eCommonJSExportIdentifierCreate,
  eIdentifierInit,
} from "./ast-e.ts";
import { EIf, EString } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag, exprDataEString, exprTagIsPrimitiveLiteral } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataEBinary, exprDataEDot, exprDataEIdentifier, exprDataEObject } from "./ast-expr-2.ts";
import {
  OutputFormat,
  RelocateVars,
  RelocateVarsMode,
  UsedAs,
  usedAsIsAssigned,
  usedAsIsAssignedOrDeleted,
  usedAsIsCallee,
} from "./parser-parser.ts";
import { TSMemberDataKind } from "./ast-ts.ts";
import { P, RecentlyVisitedTSNamespace } from "./parser-p.ts";
import {
  dynamicImportItemRecord,
  newExpr,
  newExprEBinary,
  newExprECommonJSExportIdentifier,
  newExprEDot,
  newExprEIdentifier,
  newExprEIf,
  newExprENumber,
  newExprEString,
  newExprEUnary,
  noteTrackedNamespaceUse,
  requireNamespaceRef,
} from "./parser-p-3.ts";
import { handleIdentifier, recordUsage, shouldUnwrapCommonJsToEsm } from "./parser-p-4.ts";
import { newSymbol } from "./parser-p-7.ts";
import { deoptimizeCommonJsNamedExports, noteCommonjsExportUse } from "./parser-p-8.ts";
import { ignoreUsage, ignoreUsageOfIdentifierInDotChain, valueForImportMetaMain, valueForRequire } from "./parser-p-9.ts";
import { wrapInlinedEnum } from "./parser-p-10.ts";
import { wrapIdentifierHoisting } from "./parser-p-11.ts";
import { ImportItemStatus, LocRef, NoOptionalChain } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import { UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER } from "./tables.ts";

const BYTES_UNDEFINED = bytesOf("undefined");
const BYTES_OBJECT = bytesOf("Object");

function eStringInit(data: Uint8Array): EString {
  "use inline";
  return new EString(kept(data), null, null, 0, false, false, NoTomlDateTimeKind.None);
}

function eStringJavascriptLength(s: EString): u32 | null {
  if (s.ropeLen > 0) {
    // We only support ascii ropes for now
    return s.ropeLen;
  }
  if (!s.isUtf16) {
    if (!s.data.every(bOf => bOf < 128)) return null;
    return s.data.length >>> 0;
  }
  // UTF-16: `data.len()` stores the u16 element count (see EString::init_utf16).
  return s.data.length >>> 0;
}

function eStringEqlBytes(s: EString, other: Uint8Array): boolean {
  if (!s.isUtf16) return isSame(s.data, other);
  const s16 = s.units();
  let holds = false;
  if (s16.length === other.length) {
    let areAll: boolean = true;
    for (let i = 0; i < Math.min(s16.length, other.length); i++) {
      const c = s16[i];
      const b = other[i];
      if (c !== b) {
        areAll = false;
        break;
      }
    }
    if (areAll) holds = true;
  }
  return holds;
}

export function maybeRelocateVarsToTopLevel(p: P, decls: Fixed<Decl>, mode: RelocateVarsMode): RelocateVars {
  const p2 = p;
  // Only do this when the scope is not already top-level and when we're not inside a function.
  if (p2.currentScope === p2.moduleScope) return new RelocateVars(null, false);
  // `StoreRef<Scope>` (Copy + safe `Deref`) lets the parent-chain walk
  // run without raw-pointer `unsafe` and without borrowing `p`.
  let scope: Scope = p2.currentScope;
  while (!scope.kindStopsHoisting()) {
    const parent = scope.parent;
    scope = parent!;
  }
  if (scope !== p2.moduleScope) return new RelocateVars(null, false);
  let value: Expr = EXPR_EMPTY;
  for (const decl of decls) {
    const binding = Binding.toExprP(decl.binding, p2, wrapIdentifierHoisting);
    const declValue = decl.value;
    if (declValue !== null) {
      value = value.joinWithComma(Expr.assign(binding, declValue));
    } else if (mode === RelocateVarsMode.ForInOrForOf) {
      value = value.joinWithComma(binding);
    }
  }
  const data = value.data;
  if (data.kind === ExprTag.EMissing) return new RelocateVars(null, true);
  return new RelocateVars(new Stmt(value.loc, { kind: StmtTag.SExpr, value: new SExpr(value, false) }), true);
}

export function maybeRewritePropertyAccess(p: P, loc: Loc, target: Expr, name: Bytes, nameLoc: Loc, usedAs: UsedAs): Expr | null {
  const p2 = p;
  const nameStatic = name;
  const canTrackDynamicImportMember = !usedAsIsAssignedOrDeleted(usedAs);
  // Loop + match with mutable scrutinee (a restartable switch).
  let swData: ExprData = target.data;
  sw: for (;;) {
    switch (swData.kind) {
      case ExprTag.EAwait: {
        const aw = swData.value;
        const data = aw.value.data;
        if (data.kind === ExprTag.EImport) {
          const im = data.value;
          if (isValidRef(im.namespaceRef) && canTrackDynamicImportMember) {
            const result = p2.importItemsForNamespace.get(keyOfRef(im.namespaceRef))!.set(name, new LocRef(nameLoc, NO_REF));
            noteTrackedNamespaceUse(p2, im.namespaceRef);
          }
        }
        break;
      }
      case ExprTag.ERequireString: {
        const req = swData.value;
        if (canTrackDynamicImportMember) {
          const ns = requireNamespaceRef(p2, req);
          if (ns !== null) {
            const result = p2.importItemsForNamespace.get(keyOfRef(ns))!.set(name, new LocRef(nameLoc, NO_REF));
          }
        }
        break;
      }
      case ExprTag.EIdentifier: {
        const id = swData.value;
        // A local holding one module's namespace (`const ns = await
        // import(…)`) reads its exports as `import * as ns` does:
        // `ns.a` becomes an import item of that record, below.
        let dynamicRecord: u32 | null = null;
        if (p2.dynamicImportNamespaceLocals.has(keyOfRef(id))) {
          if (canTrackDynamicImportMember) dynamicRecord = dynamicImportItemRecord(p2, id, name);
          // Otherwise record the alias so the importee can drop
          // unreferenced exports, and leave the access intact. An
          // assign/delete target leaves the use counted (namespace
          // escapes).
          if (dynamicRecord === null) {
            if (canTrackDynamicImportMember) {
              const map = p2.importItemsForNamespace.get(keyOfRef(id));
              if (map !== null) {
                const result = map.set(name, new LocRef(nameLoc, NO_REF));
                noteTrackedNamespaceUse(p2, id);
              }
            }
            break sw;
          }
        }
        // Rewrite property accesses on explicit namespace imports as an identifier.
        // This lets us replace them easily in the printer to rebind them to
        // something else without paying the cost of a whole-tree traversal during
        // module linking just to rewrite these EDot expressions.
        if (p2.options.bundle) {
          if (p2.importItemsForNamespace.has(keyOfRef(id))) {
            const existing = p2.importItemsForNamespace.get(keyOfRef(id))!.get(name);
            let ref: SymbolRef;
            if (existing !== null) {
              ref = existing.ref;
            } else {
              // Generate a new import item symbol in the module scope
              const newRef = newSymbol(p2, SymbolKind.Import, name);
              const newItem = new LocRef(nameLoc, newRef);
              p2.moduleScope.generated.push(newRef);
              const result = p2.importItemsForNamespace.get(keyOfRef(id))!.set(name, newItem);
              p2.isImportItem.set(keyOfRef(newRef), true);
              const symbol = p2.symbols[innerIndex(newRef)];
              // Mark this as generated in case it's missing. We don't want to
              // generate errors for missing import items that are automatically
              // generated.
              symbol.importItemStatus = ImportItemStatus.Generated;
              // Not bound to an export, it reads `ns.a`.
              if (dynamicRecord !== null) {
                const importRecordIndex: u32 = dynamicRecord;
                symbol.namespaceAlias = new NamespaceAlias(id, name, true, importRecordIndex);
              }
              ref = newRef;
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
            if (dynamicRecord !== null) {
              noteTrackedNamespaceUse(p2, id);
            } else {
              ignoreUsage(p2, id);
            }
            // Track how many times we've referenced this symbol
            recordUsage(p2, ref);
            if (usedAsIsCallee(usedAs)) p2.symbols[innerIndex(ref)].setCalledAsMethod(true);
            return handleIdentifier(p2, nameLoc, ref, name, usedAs, false);
          }
        }
        if (!p2.isControlFlowDead && isSameRef(id, p2.moduleRef)) {
          if (usedAs === UsedAs.CallTarget && isText(name, "require")) {
            ignoreUsage(p2, p2.moduleRef);
            return valueForRequire(p2, nameLoc);
          }
          if (!p2.commonjsNamedExportsDeoptimized && isText(name, "exports")) {
            if (usedAsIsAssigned(usedAs)) p2.commonjsModuleExportsAssignedDeoptimized = true;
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
            if (usedAs === UsedAs.AssignTarget) {
              const stmtExprValue = p2.stmtExprValue;
              if (stmtExprValue.kind === ExprTag.EBinary && exprDataEBinary(p2.stmtExprValue)!.op === OpCode.BinAssign) {
                const stmtBin = exprDataEBinary(p2.stmtExprValue)!;
                let holds2 = p2.moduleScope !== p2.currentScope || p2.commonjsNamedExports.size > 0;
                if (!holds2) {
                  let holds = false;
                  const data = stmtBin.right.data;
                  if (data.kind !== ExprTag.EObject) holds = true;
                  holds2 = holds;
                }
                let holds4 = holds2;
                if (!holds4) {
                  let holds3 = false;
                  const data2 = stmtBin.left.data;
                  if (data2.kind !== ExprTag.EDot) holds3 = true;
                  holds4 = holds3;
                }
                let holds6 = holds4 || !isText(exprDataEDot(stmtBin.left.data)!.name, "exports");
                if (!holds6) {
                  let holds5 = false;
                  const data3 = exprDataEDot(stmtBin.left.data)!.target.data;
                  if (data3.kind !== ExprTag.EIdentifier) holds5 = true;
                  holds6 = holds5;
                }
                const deopt = holds6 || !isSameRef(exprDataEIdentifier(exprDataEDot(stmtBin.left.data)!.target.data)!, p2.moduleRef);
                if (deopt) {
                  deoptimizeCommonJsNamedExports(p2);
                  return null;
                }
                const rightObj = exprDataEObject(stmtBin.right.data)!;
                const props = rightObj.properties;
                for (const prop of props) {
                  let holds8 = prop.kind !== PropertyKind.Normal || prop.key === null;
                  if (!holds8) {
                    let holds7 = false;
                    const data4 = prop.key!.data;
                    if (data4.kind !== ExprTag.EString) holds7 = true;
                    holds8 = holds7;
                  }
                  let holds10 =
                    holds8 ||
                    (prop.flags & (1 << PropertyFlag.IsMethod)) !== 0 ||
                    (prop.flags & (1 << PropertyFlag.IsComputed)) !== 0 ||
                    (prop.flags & (1 << PropertyFlag.IsSpread)) !== 0 ||
                    (prop.flags & (1 << PropertyFlag.IsStatic)) !== 0;
                  if (!holds10) {
                    let holds9 = false;
                    const data5 = prop.value!.data;
                    if (
                      data5.kind !== ExprTag.ECommonjsExportIdentifier &&
                      data5.kind !== ExprTag.EImportIdentifier &&
                      data5.kind !== ExprTag.EIdentifier &&
                      (data5.kind === ExprTag.ECall
                        ? data5.value.target.data.kind !== ExprTag.ECommonjsExportIdentifier &&
                          data5.value.target.data.kind !== ExprTag.EImportIdentifier &&
                          data5.value.target.data.kind !== ExprTag.EIdentifier &&
                          !exprTagIsPrimitiveLiteral(data5.value.target.data.kind)
                        : !prop.value!.isPrimitiveLiteral())
                    )
                      holds9 = true;
                    holds10 = holds9;
                  }
                  if (holds10) {
                    deoptimizeCommonJsNamedExports(p2);
                    return null;
                  }
                }
                // The loop above always runs to completion (no `break`), so
                // this block runs on every normal completion (including empty
                // `props`).
                // empty object de-opts because otherwise the statement becomes
                // <empty space> = {};
                deoptimizeCommonJsNamedExports(p2);
                return null;
              }
            }
            // Deoptimizations:
            //      delete module.exports
            //      module.exports();
            if (usedAs === UsedAs.CallTarget || usedAsIsAssignedOrDeleted(usedAs)) {
              deoptimizeCommonJsNamedExports(p2);
              return null;
            }
            // rewrite `module.exports` to `exports`
            p2.moduleExportsRewriteCount++;
            return new Expr(nameLoc, { kind: ExprTag.ESpecial, value: { kind: ESpecialKind.ModuleExports } });
          }
          if (p2.options.bundle && isText(name, "id") && !usedAsIsAssigned(usedAs)) {
            // inline module.id
            ignoreUsage(p2, p2.moduleRef);
            return newExprEString(p2, eStringInit(p2.source.path.pretty), nameLoc);
          }
          if (p2.options.bundle && isText(name, "filename") && !usedAsIsAssigned(usedAs)) {
            // inline module.filename
            ignoreUsage(p2, p2.moduleRef);
            return newExprEString(p2, eStringInit(p2.source.path.name().filename), nameLoc);
          }
          if (p2.options.bundle && isText(name, "path") && !usedAsIsAssigned(usedAs)) {
            // inline module.path
            ignoreUsage(p2, p2.moduleRef);
            return newExprEString(p2, eStringInit(p2.source.path.pretty), nameLoc);
          }
        }
        if (shouldUnwrapCommonJsToEsm(p2)) {
          if (!p2.isControlFlowDead && isSameRef(id, p2.exportsRef)) {
            if (!p2.commonjsNamedExportsDeoptimized) {
              if (usedAs === UsedAs.DeleteTarget) {
                deoptimizeCommonJsNamedExports(p2);
                return null;
              }
              let ref: SymbolRef;
              const existing = p2.commonjsNamedExports.get(name);
              if (existing !== null) {
                ref = existing.locRef.ref;
              } else {
                const symName = utf8Of(`$${validIdentifier(name)}`);
                const newRef = newSymbol(p2, SymbolKind.Other, symName);
                p2.moduleScope.generated.push(newRef);
                const result = p2.commonjsNamedExports.set(
                  name,
                  new CommonJSNamedExport(new LocRef(nameLoc, newRef), true, 0, commonJSExportValueDefault()),
                );
                if (p2.commonjsNamedExportsNeedsConversion === 0xffffffff)
                  p2.commonjsNamedExportsNeedsConversion = (p2.commonjsNamedExports.size - 1) >>> 0;
                ref = newRef;
              }
              noteCommonjsExportUse(p2, name, ref, usedAs);
              ignoreUsage(p2, id);
              recordUsage(p2, ref);
              return newExprECommonJSExportIdentifier(p2, ref, nameLoc);
            }
            if (p2.options.features.commonjsAtRuntime && usedAsIsAssigned(usedAs)) p2.hasCommonjsExportNames = true;
          }
        }
        // Handle references to namespaces or namespace members
        const expr = p2.tsNamespace.expr;
        if (expr.kind === ExprTag.EIdentifier && isSameRef(id, expr.value) && !usedAsIsAssignedOrDeleted(usedAs))
          return maybeRewritePropertyAccessForNamespace(p2, name, target, loc, nameLoc);
        break;
      }
      case ExprTag.EString: {
        const str = swData.value;
        if (p2.options.features.minifySyntax) {
          if (isText(name, "length")) {
            const len = eStringJavascriptLength(str);
            if (len !== null) return newExprENumber(p2, len, loc);
          }
        }
        break;
      }
      case ExprTag.EInlinedEnum: {
        const ie = swData.value;
        swData = ie.value.data;
        continue;
      }
      case ExprTag.EObject: {
        const obj = swData.value;
        if (p2.options.features.minifySyntax) {
          if (obj.properties.length === 1 && !usedAsIsAssignedOrDeleted(usedAs) && usedAs !== UsedAs.CallTarget) {
            const prop = obj.properties[0];
            const { value, key } = prop;
            if (value !== null && key !== null) {
              if (popcount32(prop.flags) === 0) {
                const data = key.data;
                if (
                  data.kind === ExprTag.EString &&
                  eStringEqlBytes(exprDataEString(key.data)!, name) &&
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
      case ExprTag.EImportMeta:
        if (isText(name, "main")) return valueForImportMetaMain(p2, false, target.loc);
        if (isText(name, "hot")) return new Expr(loc, { kind: ExprTag.ESpecial, value: { kind: ESpecialKind.HotDisabled } });
        // Inline import.meta properties for Bake
        if (p2.options.bundle && p2.options.outputFormat === OutputFormat.Cjs) {
          if (isText(name, "dir") || isText(name, "dirname")) {
            // Inline import.meta.dir
            return newExprEString(p2, eStringInit(p2.source.path.name().dir), nameLoc);
          }
          if (isText(name, "file")) {
            // Inline import.meta.file (filename only)
            return newExprEString(p2, eStringInit(p2.source.path.name().filename), nameLoc);
          }
          if (isText(name, "path")) {
            // Inline import.meta.path (full path)
            return newExprEString(p2, eStringInit(p2.source.path.text), nameLoc);
          }
          if (isText(name, "url")) {
            // Inline import.meta.url as file:// URL
            const bunstr = p2.source.path.text;
            const url = utf8Of(`${fileUrl(bunstr)}`);
            return newExprEString(p2, eStringInit(url), nameLoc);
          }
        }
        // Make all property accesses on `import.meta.url` side effect free.
        return newExprEDot(p2, new EDot(target, nameStatic, nameLoc, NoOptionalChain.None, true, CallUnwrap.Never, false), target.loc);
      case ExprTag.ERequireCallTarget:
        if (isText(name, "main")) return new Expr(loc, { kind: ExprTag.ERequireMain });
        break;
      case ExprTag.EDot: {
        const data = swData.value;
        const expr = p2.tsNamespace.expr;
        if (expr.kind === ExprTag.EDot && data === expr.value && !usedAsIsAssignedOrDeleted(usedAs))
          return maybeRewritePropertyAccessForNamespace(p2, name, target, loc, nameLoc);
        break;
      }
      case ExprTag.EIndex: {
        const data = swData.value;
        const expr = p2.tsNamespace.expr;
        if (expr.kind === ExprTag.EIndex && data === expr.value && !usedAsIsAssignedOrDeleted(usedAs))
          return maybeRewritePropertyAccessForNamespace(p2, name, target, loc, nameLoc);
        break;
      }
      case ExprTag.ESpecial: {
        const special = swData.value;
        if (special.kind === ESpecialKind.ModuleExports) {
          if (shouldUnwrapCommonJsToEsm(p2)) {
            if (!p2.isControlFlowDead) {
              if (!p2.commonjsNamedExportsDeoptimized) {
                if (usedAs === UsedAs.DeleteTarget) {
                  deoptimizeCommonJsNamedExports(p2);
                  return null;
                }
                let ref: SymbolRef;
                const existing = p2.commonjsNamedExports.get(name);
                if (existing !== null) {
                  ref = existing.locRef.ref;
                } else {
                  const symName = utf8Of(`$${validIdentifier(name)}`);
                  const newRef = newSymbol(p2, SymbolKind.Other, symName);
                  p2.moduleScope.generated.push(newRef);
                  const result = p2.commonjsNamedExports.set(
                    name,
                    new CommonJSNamedExport(new LocRef(nameLoc, newRef), true, 0, commonJSExportValueDefault()),
                  );
                  if (p2.commonjsNamedExportsNeedsConversion === 0xffffffff)
                    p2.commonjsNamedExportsNeedsConversion = (p2.commonjsNamedExports.size - 1) >>> 0;
                  ref = newRef;
                }
                noteCommonjsExportUse(p2, name, ref, usedAs);
                recordUsage(p2, ref);
                return newExprECommonJSExportIdentifier(
                  p2,
                  eCommonJSExportIdentifierCreate(ref, CommonJSExportIdentifierBase.ModuleDotExports),
                  nameLoc,
                );
              }
              if (p2.options.features.commonjsAtRuntime && usedAsIsAssigned(usedAs)) p2.hasCommonjsExportNames = true;
            }
          }
        } else if (special.kind === ESpecialKind.HotEnabled || special.kind === ESpecialKind.HotDisabled) {
          if (isText(name, "data")) return new Expr(loc, { kind: ExprTag.EObject, value: EObject.initial() });
          if (isText(name, "accept")) {
            p2.methodCallMustBeReplacedWithUndefined = true;
            return new Expr(loc, { kind: ExprTag.EUndefined });
          }
          const inLookupTable =
            isText(name, "decline") ||
            isText(name, "dispose") ||
            isText(name, "prune") ||
            isText(name, "invalidate") ||
            isText(name, "on") ||
            isText(name, "off") ||
            isText(name, "send");
          if (inLookupTable) {
            p2.methodCallMustBeReplacedWithUndefined = true;
            return new Expr(loc, { kind: ExprTag.EUndefined });
          }
          p2.log.errorAt(p2.source, loc, `import.meta.hot.${display(name)} does not exist`);
          return new Expr(loc, { kind: ExprTag.EUndefined });
        }
        break;
      }
    }
    break;
  }
  return null;
}

function maybeRewritePropertyAccessForNamespace(p: P, name: Bytes, target: Expr, loc: Loc, nameLoc: Loc): Expr | null {
  const p2 = p;
  const map = p2.tsNamespace.map!;
  const value = map.get(name);
  if (value !== null) {
    const data = value.data;
    switch (data.kind) {
      case TSMemberDataKind.EnumNumber: {
        const num = data.value;
        ignoreUsageOfIdentifierInDotChain(p2, target);
        return wrapInlinedEnum(p2, new Expr(loc, { kind: ExprTag.ENumber, value: num }), name);
      }
      case TSMemberDataKind.EnumString: {
        const strPtr = data.value;
        ignoreUsageOfIdentifierInDotChain(p2, target);
        const value2 = newExpr(p2, strPtr, loc);
        return wrapInlinedEnum(p2, value2, name);
      }
      case TSMemberDataKind.Namespace: {
        const namespace = data.value;
        // If this isn't a constant, return a clone of this property access
        // but with the namespace member data associated with it so that
        // more property accesses off of this property access are recognized.
        const nameStatic = name;
        const expr = newExprEDot(p2, new EDot(target, nameStatic, nameLoc, NoOptionalChain.None, false, CallUnwrap.Never, false), loc);
        p2.tsNamespace = new RecentlyVisitedTSNamespace(expr.data, namespace);
        return expr;
      }
    }
  }
  return null;
}

export function checkIfDefinedHelper(p: P, expr: Expr): Expr {
  const p2 = p;
  const data = expr.data;
  const flags = data.kind === ExprTag.EIdentifier ? UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER : 0;
  const left = newExprEUnary(p2, new EUnary(OpCode.UnTypeof, expr, flags), -1);
  const right = newExprEString(p2, EString.fromStatic(BYTES_UNDEFINED), -1);
  return newExprEBinary(p2, new EBinary(left, right, OpCode.BinStrictEq), -1);
}

export function maybeDefinedHelper(p: P, identifierExpr: Expr): Expr {
  const p2 = p;
  const test = checkIfDefinedHelper(p2, identifierExpr);
  const objectRef = findSymbol(p2, -1, BYTES_OBJECT).ref;
  const yes = newExprEIdentifier(p2, eIdentifierInit(objectRef), -1);
  return newExprEIf(p2, new EIf(test, yes, identifierExpr), -1);
}

export function maybeCommaSpreadError(p: P, commaAfterSpread: Loc): void {
  const p2 = p;
  if (commaAfterSpread === -1) return;
  p2.log.error(p2.source, new SourceRange(commaAfterSpread, 1), 'Unexpected "," after rest pattern');
}
