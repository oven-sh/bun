import { fixedOf } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { hasStack } from "./base/failure.ts";
import { innerIndex, isSameRef, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind, useCountEstimate, useSubtract } from "./ast-symbol.ts";
import { OpCode } from "./ast-op.ts";
import { sideEffectsCanChangeStrictToLoose } from "./scan-side-effects.ts";
import { LocalKind, LocalOrigin, SExportDefault, SLocal, localKindDefault, localKindIsUsing } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Arg, Class, Decl, PropertyKind } from "./ast-g.ts";
import { PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import {
  CallUnwrap,
  eIdentifierCanBeRemovedIfUnused,
  eIdentifierInit,
  eIdentifierMustKeepDueToWithStmt,
  eIdentifierWithCallCanBeUnwrappedIfUnused,
  eIdentifierWithCanBeRemovedIfUnused,
} from "./ast-e.ts";
import { Expr, ExprTag, PrimitiveType } from "./ast-expr.ts";
import type { ExprData } from "./ast-expr.ts";
import { exprDataIsSafeToString, exprDataKnownPrimitive } from "./ast-expr-2.ts";
import {
  ReplaceableExportKind,
  replaceableExportInjectsDefault,
  replaceableExportMapContains,
  replaceableExportMapDefault,
} from "./ast-runtime.ts";
import type { ReplaceableExport } from "./ast-runtime.ts";
import { visitAndAppendStmt } from "./visit-stmt.ts";
import { BIdentifier } from "./ast-b.ts";
import { JSXImport, UsedAs, jSXImportTagName, usedAsIsAssignedOrDeleted, usedAsIsCallee } from "./parser-parser.ts";
import { isEvalOrArguments } from "./parser-parser-2.ts";
import { P, reportStackOverflow } from "./parser-p.ts";
import { loadNameFromRef, newExprEIdentifier } from "./parser-p-3.ts";
import { existingPartUse, forgetPartUse, handleIdentifier, recordUsage } from "./parser-p-4.ts";
import { ensureRequireSymbol } from "./parser-p-5.ts";
import {
  declareGeneratedSymbol,
  declareSymbol,
  deoptimizeCommonJsNamedExports,
  stmtsCanBeRemovedIfUnusedWithoutDceCheck,
} from "./parser-p-8.ts";
import { runtimeIdentifierRef } from "./parser-p-10.ts";
import { nullValueExpr } from "./parser-p-12.ts";
import { LocRef, NoOptionalChain, PropertyUse, StmtOrExprKind } from "./ast-nodes.ts";
import { UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER } from "./tables.ts";

const BYTES___REQUIRE = bytesOf("__require");
const BYTES_UNDEFINED = bytesOf("undefined");
const BYTES_U = bytesOf("u");

export function valueForThis(p: P, loc: Loc): Expr | null {
  if (!p.fnOnlyDataVisit.isThisNested) {
    // In the REPL, top-level `this` must evaluate to the global object
    // (matching Node's `> this` and `deno repl > this`). The REPL wraps
    // user input in an arrow IIFE that has no `exports` binding, so the
    // CommonJS substitution below would emit a reference to an
    // undefined `exports`. Leaving `E::This` in place lets the arrow
    // inherit `this` from the enclosing (global) scope at runtime.
    if (p.options.replMode) return null;
    if (p.hasEsModuleSyntax && p.commonjsNamedExports.size === 0) {
      // In an ES6 module, "this" is supposed to be undefined. Instead of
      // doing this at runtime using "fn.call(undefined)", we do it at
      // compile time using expression substitution here.
      return new Expr(loc, nullValueExpr());
    }
    // In a CommonJS module, "this" is supposed to be the same as "exports".
    // Instead of doing this at runtime using "fn.call(module.exports)", we
    // do it at compile time using expression substitution here.
    const exportsRef = p.exportsRef;
    recordUsage(p, exportsRef);
    deoptimizeCommonJsNamedExports(p);
    return newExprEIdentifier(p, exportsRef, loc);
  }
  return null;
}

export function isValidAssignmentTarget(p: P, expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.EIdentifier: {
      const ident = data.value;
      return !isEvalOrArguments(loadNameFromRef(p, ident));
    }
    case ExprTag.EDot: {
      const e = data.value;
      return e.optionalChain === NoOptionalChain.None;
    }
    case ExprTag.EIndex: {
      const e = data.value;
      return e.optionalChain === NoOptionalChain.None;
    }
    case ExprTag.EArray: {
      const e = data.value;
      return !e.isParenthesized;
    }
    case ExprTag.EObject: {
      const e = data.value;
      return !e.isParenthesized;
    }
    default:
      return false;
  }
}

/**
 * This is only allowed to be called if allow_runtime is true
 * If --target=bun, this does nothing.
 */
export function recordUsageOfRuntimeRequire(p: P): void {
  if (p.options.features.autoPolyfillRequire) {
    // Used for forcing CommonJS
    ensureRequireSymbol(p);
    const r = runtimeIdentifierRef(p, BYTES___REQUIRE);
    recordUsage(p, r);
    return;
  }
}

export function ignoreUsageOfRuntimeRequire(p: P): void {
  if (p.options.features.autoPolyfillRequire) {
    // Used for forcing CommonJS
    const r = runtimeIdentifierRef(p, BYTES___REQUIRE);
    ignoreUsage(p, r);
    p.symbols[innerIndex(p.requireRef)].useCountEstimate = Math.max(p.symbols[innerIndex(p.requireRef)].useCountEstimate - 1, 0);
    return;
  }
}

export function valueForRequire(p: P, loc: Loc): Expr {
  "use inline";
  // Used for forcing CommonJS
  return new Expr(loc, { kind: ExprTag.ERequireCallTarget });
}

export function valueForImportMetaMain(p: P, inverted: boolean, loc: Loc): Expr {
  "use inline";
  const known = p.options.importMetaMainValue;
  if (known !== null) return new Expr(loc, { kind: ExprTag.EBoolean, value: inverted ? !known : known });
  // Node.js does not have import.meta.main, so we end up lowering
  // this to `require.main === module`, but with the ESM format,
  // both `require` and `module` are not present, so the code
  // generation we need is:
  //
  //     import { createRequire } from "node:module";
  //     var __require = createRequire(import.meta.url);
  //     var import_meta_main = __require.main === __require.module;
  //
  // The printer can handle this for us, but we need to reference
  // a handle to the `__require` function.
  if (p.options.lowerImportMetaMainForNodeJs) recordUsageOfRuntimeRequire(p);
  return new Expr(loc, { kind: ExprTag.EImportMetaMain, value: inverted });
}

export function keepExprSymbolName(p: P, value: Expr, name: Uint8Array): Expr {
  return value;
}

export function isSimpleParameterList(args: Fixed<Arg>, hasRestArg: boolean): boolean {
  if (hasRestArg) return false;
  for (const arg of args) {
    const data = arg.binding.data;
    if (data.kind !== BindingTag.BIdentifier || arg.default_ !== null) return false;
  }
  return true;
}

export function classCanBeRemovedIfUnused(p: P, class_: Class): boolean {
  const extends_ = class_.extends_;
  if (extends_ !== null) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, extends_)) return false;
  // arena-owned `StoreSlice<Property>` valid for parser 'a; no aliasing &mut outstanding
  for (const property of class_.properties) {
    if (property.kind === PropertyKind.ClassStaticBlock) {
      const csb = property.classStaticBlockRef()!;
      if (!stmtsCanBeRemovedIfUnusedWithoutDceCheck(p, csb.stmts)) return false;
      continue;
    }
    // ToPropertyKey on a computed key can run user code (a custom
    // "toString"), so a non-primitive literal key keeps the class.
    // A side-effect-free reference (`[TypeId]`, `[Ns.TypeId]`) is
    // accepted anyway: such keys are almost always string or symbol
    // constants, and rejecting them blocks tree-shaking of entire
    // libraries that brand classes with type-id fields (#40114).
    if ((property.flags & (1 << PropertyFlag.IsComputed)) !== 0) {
      const key = property.key;
      if (key === null) return false;
      const key2 = key.unwrapInlined();
      const data = key2.data;
      const isReference =
        data.kind === ExprTag.EIdentifier ||
        data.kind === ExprTag.EImportIdentifier ||
        data.kind === ExprTag.ECommonjsExportIdentifier ||
        data.kind === ExprTag.EDot;
      if (!key2.isPrimitiveLiteral() && (!isReference || !exprCanBeRemovedIfUnusedWithoutDceCheck(p, key2))) return false;
    }
    // Non-static values/initializers only run on construction or access, never for an unused class.
    if ((property.flags & (1 << PropertyFlag.IsStatic)) !== 0) {
      const val = property.value;
      if (val !== null) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, val)) return false;
      const val2 = property.initializer;
      if (val2 !== null) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, val2)) return false;
    }
  }
  return true;
}

export function exprCanBeRemovedIfUnused(p: P, expr: Expr): boolean {
  if (!p.options.features.deadCodeElimination) return false;
  return exprCanBeRemovedIfUnusedWithoutDceCheck(p, expr);
}

export function exprCanBeRemovedIfUnusedWithoutDceCheck(p: P, expr: Expr): boolean {
  if (!hasStack() || p.reportedStackOverflow) {
    reportStackOverflow(p, expr.loc);
    return false;
  }
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.ENull:
    case ExprTag.EUndefined:
    case ExprTag.EMissing:
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
    case ExprTag.ENumber:
    case ExprTag.EBigInt:
    case ExprTag.EString:
    case ExprTag.EThis:
    case ExprTag.ERegExp:
    case ExprTag.EFunction:
    case ExprTag.EArrow:
    case ExprTag.EImportMeta:
      return true;
    case ExprTag.EInlinedEnum: {
      const e = data.value;
      return exprCanBeRemovedIfUnusedWithoutDceCheck(p, e.value);
    }
    case ExprTag.EDot: {
      const ex = data.value;
      return ex.canBeRemovedIfUnused;
    }
    case ExprTag.EClass: {
      const ex = data.value;
      return classCanBeRemovedIfUnused(p, ex);
    }
    case ExprTag.EIdentifier: {
      const ex = data.value;
      if (eIdentifierMustKeepDueToWithStmt(ex)) return false;
      // Unbound identifiers cannot be removed because they can have side effects.
      // One possible side effect is throwing a ReferenceError if they don't exist.
      // Another one is a getter with side effects on the global object:
      //
      //   Object.defineProperty(globalThis, 'x', {
      //     get() {
      //       sideEffect();
      //     },
      //   });
      //
      // Be very careful about this possibility. It's tempting to treat all
      // identifier expressions as not having side effects but that's wrong. We
      // must make sure they have been declared by the code we are currently
      // compiling before we can tell that they have no side effects.
      //
      // Note that we currently ignore ReferenceErrors due to TDZ access. This is
      // incorrect but proper TDZ analysis is very complicated and would have to
      // be very conservative, which would inhibit a lot of optimizations of code
      // inside closures. This may need to be revisited if it proves problematic.
      if (eIdentifierCanBeRemovedIfUnused(ex) || p.symbols[innerIndex(ex)].kind !== SymbolKind.Unbound) return true;
      break;
    }
    case ExprTag.ECommonjsExportIdentifier:
    case ExprTag.EImportIdentifier:
      // References to an ES6 import item are always side-effect free in an
      // ECMAScript environment.
      //
      // They could technically have side effects if the imported module is a
      // CommonJS module and the import item was translated to a property access
      // (which esbuild's bundler does) and the property has a getter with side
      // effects.
      //
      // But this is very unlikely and respecting this edge case would mean
      // disabling tree shaking of all code that references an export from a
      // CommonJS module. It would also likely violate the expectations of some
      // developers because the code *looks* like it should be able to be tree
      // shaken.
      //
      // So we deliberately ignore this edge case and always treat import item
      // references as being side-effect free.
      return true;
    case ExprTag.EIf: {
      const ex = data.value;
      return (
        exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.test) &&
        (isSideEffectFreeUnboundIdentifierRef(p, ex.yes, ex.test, true) || exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.yes)) &&
        (isSideEffectFreeUnboundIdentifierRef(p, ex.no, ex.test, false) || exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.no))
      );
    }
    case ExprTag.EArray: {
      const ex = data.value;
      for (const item of ex.items) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, item)) return false;
      return true;
    }
    case ExprTag.EObject: {
      const ex = data.value;
      for (const property of ex.properties) {
        // The key must still be evaluated if it's computed or a spread.
        // A computed key is side-effect free only if it's a primitive
        // literal; unwrap inlined enum members (e.g. `[A.FOO]`) first so
        // they're treated like the literal they inline to.
        if (
          property.kind === PropertyKind.Spread ||
          ((property.flags & (1 << PropertyFlag.IsComputed)) !== 0 &&
            (property.key === null || !property.key.unwrapInlined().isPrimitiveLiteral())) ||
          (property.flags & (1 << PropertyFlag.IsSpread)) !== 0
        )
          return false;
        const val = property.value;
        if (val !== null) if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, val)) return false;
      }
      return true;
    }
    case ExprTag.ECall: {
      const ex = data.value;
      if (ex.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        for (const arg of ex.args)
          if (
            !exprCanBeRemovedIfUnusedWithoutDceCheck(p, arg) &&
            (ex.canBeUnwrappedIfUnused !== CallUnwrap.IfUnusedAndToStringSafe || !exprDataIsSafeToString(arg.data))
          )
            return false;
        return true;
      }
      break;
    }
    case ExprTag.ENew: {
      const ex = data.value;
      if (ex.canBeUnwrappedIfUnused !== CallUnwrap.Never) {
        for (const arg of ex.args)
          if (
            !exprCanBeRemovedIfUnusedWithoutDceCheck(p, arg) &&
            (ex.canBeUnwrappedIfUnused !== CallUnwrap.IfUnusedAndToStringSafe || !exprDataIsSafeToString(arg.data))
          )
            return false;
        return true;
      }
      break;
    }
    case ExprTag.EUnary: {
      const ex = data.value;
      if (ex.op === OpCode.UnVoid || ex.op === OpCode.UnNot) return exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.value);
      if (ex.op === OpCode.UnTypeof) {
        const data2 = ex.value.data;
        if (data2.kind === ExprTag.EIdentifier && (ex.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !== 0) return true;
        return exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.value);
      }
      break;
    }
    case ExprTag.EBinary: {
      const ex = data.value;
      switch (ex.op) {
        case OpCode.BinStrictEq:
        case OpCode.BinStrictNe:
        case OpCode.BinComma:
        case OpCode.BinNullishCoalescing:
          return exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.left) && exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.right);
        case OpCode.BinLogicalOr:
          return (
            exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.left) &&
            (isSideEffectFreeUnboundIdentifierRef(p, ex.right, ex.left, false) || exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.right))
          );
        case OpCode.BinLogicalAnd:
          return (
            exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.left) &&
            (isSideEffectFreeUnboundIdentifierRef(p, ex.right, ex.left, true) || exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.right))
          );
        case OpCode.BinLooseEq:
        case OpCode.BinLooseNe:
          return (
            sideEffectsCanChangeStrictToLoose(ex.left.data, ex.right.data) &&
            exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.left) &&
            exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.right)
          );
        case OpCode.BinLt:
        case OpCode.BinGt:
        case OpCode.BinLe:
        case OpCode.BinGe: {
          const left: PrimitiveType = exprDataKnownPrimitive(ex.left.data);
          const right: PrimitiveType = exprDataKnownPrimitive(ex.right.data);
          if (left === PrimitiveType.String || left === PrimitiveType.Number || left === PrimitiveType.Bigint)
            return (
              right === left && exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.left) && exprCanBeRemovedIfUnusedWithoutDceCheck(p, ex.right)
            );
          break;
        }
      }
      break;
    }
    case ExprTag.ETemplate: {
      const templ = data.value;
      if (templ.tag === null) {
        const items = templ.getParts();
        for (const part of items)
          if (!exprCanBeRemovedIfUnusedWithoutDceCheck(p, part.value) || exprDataKnownPrimitive(part.value.data) === PrimitiveType.Unknown)
            return false;
        return true;
      }
      break;
    }
  }
  return false;
}

function isSideEffectFreeUnboundIdentifierRef(p: P, value: Expr, guardCondition: Expr, isYesBranch: boolean): boolean {
  const data = value.data;
  if (data.kind !== ExprTag.EIdentifier) return false;
  const id = data.value;
  if (p.symbols[innerIndex(id)].kind !== SymbolKind.Unbound) return false;
  const data2 = guardCondition.data;
  if (data2.kind !== ExprTag.EBinary) return false;
  const binary = data2.value;
  let isYesBranch2: boolean = isYesBranch;
  if (
    binary.op === OpCode.BinStrictEq ||
    binary.op === OpCode.BinStrictNe ||
    binary.op === OpCode.BinLooseEq ||
    binary.op === OpCode.BinLooseNe
  ) {
    // typeof x !== 'undefined'
    let typeof_: ExprData = binary.left.data;
    let compare: ExprData = binary.right.data;
    // typeof 'undefined' !== x
    if (typeof_.kind === ExprTag.EString) {
      typeof_ = binary.right.data;
      compare = binary.left.data;
    }
    // this order because Expr.Data Tag is not a pointer
    // so it should be slightly faster to compare
    if (compare.kind !== ExprTag.EString) return false;
    const compareStr = compare.value;
    if (typeof_.kind !== ExprTag.EUnary) return false;
    const unary = typeof_.value;
    if (unary.op !== OpCode.UnTypeof) return false;
    const data3 = unary.value.data;
    if (data3.kind !== ExprTag.EIdentifier) return false;
    const id2 = data3.value;
    return (
      (compareStr.eqlComptime(BYTES_UNDEFINED) === isYesBranch2) ===
        (binary.op === OpCode.BinStrictNe || binary.op === OpCode.BinLooseNe) && isSameRef(id, id2)
    );
  }
  if (binary.op === OpCode.BinLt || binary.op === OpCode.BinGt || binary.op === OpCode.BinLe || binary.op === OpCode.BinGe) {
    // Pattern match for "typeof x < <string>"
    let typeof_: ExprData = binary.left.data;
    let str: ExprData = binary.right.data;
    // Check if order is flipped: 'u' >= typeof x
    if (typeof_.kind === ExprTag.EString) {
      typeof_ = binary.right.data;
      str = binary.left.data;
      isYesBranch2 = !isYesBranch2;
    }
    if (typeof_.kind === ExprTag.EUnary && str.kind === ExprTag.EString) {
      const unary = typeof_.value;
      const s = str.value;
      if (unary.op === OpCode.UnTypeof && (unary.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) !== 0 && s.eqlComptime(BYTES_U)) {
        const data3 = unary.value.data;
        if (data3.kind === ExprTag.EIdentifier) {
          const id2 = data3.value;
          if (isYesBranch2 === (binary.op === OpCode.BinLt || binary.op === OpCode.BinLe) && isSameRef(id, id2)) return true;
        }
      }
    }
    return false;
  }
  return false;
}

export function jsxImportAutomatic(p: P, loc: Loc, isStatic: boolean): Expr {
  return jsxImport(
    p,
    isStatic && !p.options.jsx.development ? JSXImport.Jsxs : p.options.jsx.development ? JSXImport.JsxDEV : JSXImport.Jsx,
    loc,
  );
}

export function jsxImport(p: P, kind: JSXImport, loc: Loc): Expr {
  let ref: SymbolRef;
  const existing = p.jsxImports.getWithTag(kind);
  if (existing !== null) {
    ref = existing;
  } else {
    const symbolName = jSXImportTagName(kind);
    const newRef = declareGeneratedSymbol(p, SymbolKind.Other, symbolName);
    const locRef = new LocRef(loc, newRef);
    p.isImportItem.set(keyOfRef(newRef), true);
    p.jsxImports.set(kind, locRef);
    ref = newRef;
  }
  recordUsage(p, ref);
  return handleIdentifier(
    p,
    loc,
    eIdentifierWithCallCanBeUnwrappedIfUnused(eIdentifierWithCanBeRemovedIfUnused(eIdentifierInit(ref), true), true),
    null,
    UsedAs.Value,
    true,
  );
}

export function shouldRemoveDeadStatements(p: P): boolean {
  const features = p.options.features;
  return features.minifySyntax || (features.isLibrary && features.deadCodeElimination);
}

export function selectLocalKind(p: P, kind: LocalKind): LocalKind {
  // Use "var" instead of "let" and "const" if the variable declaration may
  // need to be separated from the initializer. This allows us to safely move
  // this declaration into a nested scope.
  if (
    (p.options.bundle || p.willWrapModuleInTryCatchForUsing) &&
    p.currentScope.parent === null &&
    !localKindIsUsing(kind) &&
    (kind !== LocalKind.KConst || !p.options.features.isLibrary || p.willWrapModuleInTryCatchForUsing)
  )
    return LocalKind.KVar;
  // Optimization: use "let" instead of "const" because it's shorter. This is
  // only done when bundling because assigning to "const" is only an error when bundling.
  if (p.options.bundle && kind === LocalKind.KConst && p.options.features.minifySyntax && !p.options.features.isLibrary)
    return LocalKind.KLet;
  return kind;
}

/**
 * `X.name` / `X["name"]` on an import: count it as a use of the property
 * rather than of `X` itself, so that cross-file enum inlining and
 * namespace-member binding in the linker can drop `X` when every use was
 * resolved that way. Returns whether it was recorded; the caller marks the
 * node (`E::Dot::is_import_property_use`) so the printer knows the two agree.
 */
export function recordImportPropertyUse(p: P, target: Expr, name: Bytes, usedAs: UsedAs): boolean {
  let base: SymbolRef;
  const data = target.data;
  if (data.kind === ExprTag.EImportIdentifier) {
    const id = data.value;
    base = id;
  } else if (
    data.kind === ExprTag.EIdentifier &&
    p.dynamicImportDestructuredLocals.size !== 0 &&
    p.dynamicImportDestructuredLocals.has(keyOfRef(data.value))
  ) {
    const id2 = data.value;
    base = id2;
  } else {
    return false;
  }
  if (!p.options.bundle || p.isControlFlowDead || usedAsIsAssignedOrDeleted(usedAs)) return false;
  // Same node visited again (const inlining); already counted.
  if (p.isRevisitForSubstitution) return true;
  const at = existingPartUse(p, base);
  if (at < 0) return false;
  p.partUses[at] = [p.partUses[at][0], useSubtract(p.partUses[at][1], 1)];
  const entry = p.importSymbolPropertyUses.entry(keyOfRef(base), new BytesMap<PropertyUse>());
  const entry2 = p.importSymbolPropertyUses.values[entry.index].entry(name, PropertyUse.initial());
  const result = p.importSymbolPropertyUses.values[entry.index].values[entry2.index];
  p.importSymbolPropertyUses.values[entry.index].values[entry2.index] = result
    .withCountEstimate(result.countEstimate + 1)
    .withIsCallTarget(result.isCallTarget || usedAsIsCallee(usedAs));
  return true;
}

export function ignoreUsage(p: P, ref: SymbolRef): void {
  if (!p.isControlFlowDead && !p.isRevisitForSubstitution) {
    // Used for forcing CommonJS
    p.symbols[innerIndex(ref)].useCountEstimate = Math.max(p.symbols[innerIndex(ref)].useCountEstimate - 1, 0);
    const at = existingPartUse(p, ref);
    if (at >= 0) {
      p.partUses[at] = [p.partUses[at][0], useSubtract(p.partUses[at][1], 1)];
      if (useCountEstimate(p.partUses[at][1]) === 0) {
        forgetPartUse(p, ref);
        return;
      }
      return;
    }
    return;
  }
}

export function ignoreUsageOfIdentifierInDotChain(p: P, expr: Expr): void {
  let current: Expr = expr;
  for (;;) {
    const data = current.data;
    switch (data.kind) {
      case ExprTag.EIdentifier: {
        const id = data.value;
        ignoreUsage(p, id);
        break;
      }
      case ExprTag.EDot: {
        const dot = data.value;
        current = dot.target;
        continue;
      }
      case ExprTag.EIndex: {
        const index = data.value;
        if (index.index.isString()) {
          current = index.target;
          continue;
        }
        break;
      }
      default:
        return;
    }
    return;
  }
}

export function isExportToEliminate(p: P, ref: SymbolRef): boolean {
  const symbolName = loadNameFromRef(p, ref);
  return replaceableExportMapContains(p.options.features.replaceExports, symbolName);
}

export function injectReplacementExport(p: P, stmts: Stmt[], nameRef: SymbolRef, loc: Loc, replacement: ReplaceableExport): boolean {
  if (replacement.kind === ReplaceableExportKind.Delete) return false;
  if (replacement.kind === ReplaceableExportKind.Replace) {
    const value = replacement.value;
    const count = stmts.length;
    const decls = fixedOf<Decl>([new Decl(new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(nameRef) }), value)]);
    let local: Stmt = new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(localKindDefault(), decls, true, LocalOrigin.Normal) });
    local = visitAndAppendStmt(p, stmts, local);
    return count !== stmts.length;
  }
  if (replacement.kind === ReplaceableExportKind.Inject && replaceableExportInjectsDefault(replacement)) {
    const value2 = replacement.value;
    return injectDefaultExport(p, stmts, value2, loc);
  }
  const { name, value: value3 } = replacement;
  const count = stmts.length;
  // `ReplaceableExport::Inject` boxes the name, so copy into the bump
  // arena to satisfy `declare_symbol`'s `&'a [u8]`.
  const name2 = name;
  const injectRef = declareSymbol(p, SymbolKind.Other, loc, name2);
  const decls = fixedOf<Decl>([new Decl(new Binding(loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(injectRef) }), value3)]);
  let local: Stmt = new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(localKindDefault(), decls, true, LocalOrigin.Normal) });
  local = visitAndAppendStmt(p, stmts, local);
  return count !== stmts.length;
}

export function injectDefaultExport(p: P, stmts: Stmt[], value: Expr, loc: Loc): boolean {
  const count = stmts.length;
  let exportDefault: Stmt = new Stmt(loc, {
    kind: StmtTag.SExportDefault,
    value: new SExportDefault(LocRef.initial(), { kind: StmtOrExprKind.Expr, value }),
  });
  // Hide `replace_exports` from the visitor so it doesn't replace the export generated here.
  const replaceExportsFresh = replaceableExportMapDefault();
  const replaceExports = p.options.features.replaceExports;
  p.options.features.replaceExports = replaceExportsFresh;
  // The export that this one replaces is visited as dead code.
  const wasDead = p.isControlFlowDead;
  p.isControlFlowDead = false;
  exportDefault = visitAndAppendStmt(p, stmts, exportDefault);
  p.isControlFlowDead = wasDead;
  p.options.features.replaceExports = replaceExports;
  return count !== stmts.length;
}
