"use on demand";
"use among threads";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { subarray } from "dough";
import {
  checkGeneratorInstantiationAssignabilityToReturnType,
  maybeTypeOfKind,
  returnTypeOfFn,
  typeOfLiteralProp,
  typeOfSymbol,
} from "../../ahead.ts";
import "../../model/rustc-hash.ts";
import { FnOwnerKind, ParentKind, UNREACHABLE, flowIdIsNone, symbolIdIsSome } from "../bind/index.ts";
import { moduleOptions, reportsNullChecks } from "./aot/compiled-file.ts";
import { isLeftOut } from "./aot/left-out-bodies.ts";
import { contextualCallSignature } from "./context.ts";
import { returnTypeOfFullSignature, typeFromNode } from "./decl.ts";
import { unwrapReturnType } from "./errors-assign.ts";
import { hasExplicitReturn as errorsMiscHasExplicitReturn } from "./errors-misc.ts";
import { startOfType } from "./errors-type-nodes.ts";
import type { Checker } from "./flow.ts";
import { checkerBound, checkerHir, isAny } from "./index.ts";
import { isAssignable } from "./relate.ts";
import { symbolOfMember } from "./shape.ts";
import { addErrorOrSuggestion, errorAt, newDiagnostic } from "./sink.ts";
import { endOfNameAt, endOfStmt, endOfTypeNodeFrom, errorEndInsideParentheses, errorRangeOfFn } from "./spans.ts";
import {
  type CaseId,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_GENERATOR,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  JsDocTypeOwnerKind,
  type StmtId,
  StmtKindTag,
  VarKind,
  caseIdFrom,
  exprIdIsSome,
  fileInJsdocType,
  hasBody,
  stmtIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  varDeclIdFrom,
} from "../hir.ts";
import type { FileId } from "../program.ts";
import { TYPE_ID_NEVER, TYPE_ID_UNDEFINED, TYPE_ID_VOID, type TypeId, VOID, typeIdIsUndefined } from "../types.ts";

/** `IsPotentiallyExecutableNode` */
function isPotentiallyExecutable(self: Checker, file: FileId, s: StmtId): boolean {
  "use inline";
  const hir = checkerHir(self, file);
  const kind = hir.stmts[s].kind;
  switch (kind.kind) {
    case StmtKindTag.Var: {
      const decls = kind.value;
      const from = decls.start;
      const end = (decls.start + decls.len) >>> 0;
      return anyFrom(from, end, i => {
        const d = varDeclIdFrom(i);
        return hir.varDecls[d].kind !== VarKind.Var || exprIdIsSome(hir.varDecls[d].init);
      });
    }
    case StmtKindTag.Block:
    case StmtKindTag.Empty:
    case StmtKindTag.Fn:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Import:
    case StmtKindTag.ImportEquals:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
      // A block and `;` aren't executable.
      return false;
    default:
      return true;
  }
}

/** `isSourceElementUnreachable` for a potentially executable node. */
function isSourceElementUnreachable(self: Checker, file: FileId, s: StmtId): boolean {
  const hir = checkerHir(self, file);
  const flow = checkerBound(self, file).flowOfStmt(s);
  // `ShouldPreserveConstEnums`
  const options = moduleOptions(self, file);
  const preservesConstEnums = options.preserveConstEnums || options.isolatedModules;
  const kind = hir.stmts[s].kind;
  switch (kind.kind) {
    case StmtKindTag.Class:
      // The binder doesn't give a class, an enum or a namespace a flow node, so only the reachability that the
      // binder itself determines applies to them.
      return flow === UNREACHABLE;
    case StmtKindTag.Enum: {
      const e = kind.value;
      return (
        flow === UNREACHABLE &&
        (((hir.enums !== null ? hir.enums.all() : [])[e].flags & FLAGS_CONST) >>> 0 !== FLAGS_CONST || preservesConstEnums)
      );
    }
    case StmtKindTag.Module: {
      const m = kind.value;
      return flow === UNREACHABLE && checkerBound(self, file).isInstantiatedModule(m, preservesConstEnums);
    }
    default:
      return flow === UNREACHABLE || !self.isReachable(file, flow);
  }
}

/** `checkSourceElementUnreachable` */
export function checkSourceElementUnreachable(self: Checker, file: FileId, s: StmtId): boolean {
  if (!isPotentiallyExecutable(self, file, s)) return false;
  if (self.reportedUnreachableNodes.has(s)) return true;
  if (!isSourceElementUnreachable(self, file, s)) return false;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `parent.Statements()`
  const parentOfStmt = bound.parentOfStmt(s);
  let statements: IdList<StmtId> | null;
  switch (parentOfStmt.kind) {
    case ParentKind.File:
      statements = hir.body;
      break;
    case ParentKind.Module: {
      const m = parentOfStmt.value;
      const list = hir.modules;
      statements = (list !== null ? list.all() : [])[m].body;
      break;
    }
    case ParentKind.FnBody: {
      const f = parentOfStmt.value;
      const body = hir.fns[f].body;
      if (body.kind === FnBodyKind.Block) statements = body.value;
      else statements = null;
      break;
    }
    case ParentKind.Stmt: {
      const parent = parentOfStmt.value;
      const kind = hir.stmts[parent].kind;
      if (kind.kind === StmtKindTag.Block) {
        statements = kind.value;
      } else if (kind.kind === StmtKindTag.Switch) {
        const cases = kind.cases;
        const from = cases.start;
        const end = (cases.start + cases.len) >>> 0;
        const all: Pinned<Vec<CaseId>> = new Vec<u32>();
        all.reserve(Math.max(end - from, 0));
        for (let i = from; i < end; i++) all.push(caseIdFrom(i));
        let left = all.all();
        let found: IdList<StmtId> | null = null as IdList<StmtId> | null;
        for (;;) {
          const left2 = left;
          if (left2.length === 0) break;
          left = subarray(left2, 1);
          const item = left2[0];
          const clause = hir.cases[item].body;
          const range = clause.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          if (anyFrom(rangeFrom, to, i => stmtIdFrom(ids[i]) === s)) {
            found = clause;
            break;
          }
        }
        statements = found;
      } else {
        statements = null;
      }
      break;
    }
    default:
      statements = null;
  }
  let last: StmtId = s;
  const all: Lasting<IdList<StmtId>[]> = statements !== null ? [statements] : [];
  let count = 0;
  let skips = true;
  outer: for (const part of all) {
    const range = part.range();
    const ids = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const next = stmtIdFrom(ids[i]);
      if (skips && next !== s) continue;
      skips = false;
      if (!(count++ >= 1)) continue;
      if (!isPotentiallyExecutable(self, file, next) || !isSourceElementUnreachable(self, file, next)) break outer;
      last = next;
      self.reportedUnreachableNodes.insert(next);
    }
  }
  const end = endOfStmt(self, file, last);
  const isError = moduleOptions(self, file).allowUnreachableCode === false;
  const diagnostic = pinned(newDiagnostic(self, [file, hir.stmts[s].start, end], 7027, []));
  addErrorOrSuggestion(self, isError, diagnostic);
  return true;
}

/** `maybeTypeOfKind(t, TypeFlagsVoid)` */
function maybeVoid(self: Checker, t: TypeId): boolean {
  return maybeTypeOfKind(self, t, VOID);
}

/**
 * `checkFunctionOrMethodDeclaration`, `checkFunctionExpressionOrObjectLiteralMethod`: 8030 for a `@type` tag on a
 * function.
 */
export function checkFullSignature(self: Checker, file: FileId, func: FnId): void {
  const hir = checkerHir(self, file);
  const node = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: func });
  if (typeNodeIdIsNone(node) || checkerBound(self, file).isUncheckedType(node)) return;
  const kind = hir.fns[func].kind;
  if (!(kind === FnKind.Decl || kind === FnKind.Method || kind === FnKind.Expr || kind === FnKind.Arrow)) return;
  const ty = typeFromNode(self, file, node);
  if (contextualCallSignature(self, file, func, ty) === null) {
    const start = startOfType(hir, node);
    const end = endOfTypeNodeFrom(self, file, node, start);
    errorAt(self, [file, start, end], 8030, []);
  }
}

/** `isUnwrappedReturnTypeUndefinedVoidOrAny` */
export function isUnwrappedReturnTypeUndefinedVoidOrAny(self: Checker, file: FileId, func: FnId, returned: TypeId): boolean {
  const t = unwrapReturnType(self, file, func, returned);
  return maybeVoid(self, t) || isAny(self, t) || typeIdIsUndefined(t);
}

/** `checkAllCodePathsInNonVoidFunctionReturnOrThrow` */
export function checkAllCodePathsInNonVoidFunctionReturnOrThrow(self: Checker, file: FileId, func: FnId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const f = hir.fns[func];
  if (
    f.body.kind !== FnBodyKind.Block ||
    isLeftOut(self, file, func) ||
    f.kind === FnKind.Constructor ||
    f.kind === FnKind.Setter ||
    f.kind === FnKind.StaticBlock
  )
    return;
  // `errorNode`: the return type, falling back to the type of a `@type` tag on the function.
  const errorNode = typeNodeIdIsSome(f.ret) ? f.ret : fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: func });
  // `checkAccessorDeclaration` passes `getTypeOfAccessors(symbol)`, which is `any` after a circularity.
  const owner = bound.fns[func].owner;
  let typeOfAccessors: TypeId | null;
  if ((f.kind as FnKind) !== FnKind.Getter) {
    typeOfAccessors = null;
  } else {
    if (owner.kind === FnOwnerKind.Member && symbolIdIsSome(bound.memberSymbol[owner.value])) {
      const symbol = symbolOfMember(self, file, owner.value);
      typeOfAccessors = typeOfSymbol(self, symbol);
    } else if (owner.kind === FnOwnerKind.Expr) {
      const parentOfExpr = bound.parentOfExpr(owner.value);
      if (parentOfExpr.kind === ParentKind.Prop) typeOfAccessors = typeOfLiteralProp(self, file, parentOfExpr.value);
      else typeOfAccessors = null;
    } else {
      typeOfAccessors = null;
    }
  }
  // `getReturnTypeFromAnnotation`
  const annotated =
    typeOfAccessors ?? (typeNodeIdIsSome(f.ret) ? typeFromNode(self, file, f.ret) : returnTypeOfFullSignature(self, file, func));
  let declared: TypeId | null;
  if (annotated !== null) {
    declared = unwrapReturnType(self, file, func, annotated);
  } else if ((f.kind as FnKind) === FnKind.Getter) {
    // A getter without a symbol: the setter's parameter annotation, falling back to the type inferred from the
    // body.
    declared = returnTypeOfFn(self, file, func);
  } else if (moduleOptions(self, file).noImplicitReturns) {
    declared = null;
  } else {
    return;
  }
  if (declared !== null) {
    if (maybeVoid(self, declared) || isAny(self, declared) || typeIdIsUndefined(declared)) return;
  }
  const end = bound.fns[func].end;
  if (flowIdIsNone(end) || end === UNREACHABLE || !self.isReachable(file, end)) return;
  const hasExplicitReturn = errorsMiscHasExplicitReturn(self, file, func);
  const start = typeNodeIdIsSome(errorNode) ? startOfType(hir, errorNode) : errorRangeOfFn(self, file, func)[0];
  let code: u32;
  if (declared !== null && declared === TYPE_ID_NEVER) {
    code = 2534;
  } else if (declared !== null && !hasExplicitReturn) {
    code = 2355;
  } else {
    if (declared !== null && reportsNullChecks(self, file) && !isAssignable(self, TYPE_ID_UNDEFINED, declared)) {
      code = 2366;
    } else {
      if (moduleOptions(self, file).noImplicitReturns) {
        if (declared === null) {
          if (!hasExplicitReturn) return;
          const inferred = returnTypeOfFn(self, file, func);
          if (isUnwrappedReturnTypeUndefinedVoidOrAny(self, file, func, inferred)) return;
        }
        code = 7030;
      } else {
        return;
      }
    }
  }
  let end2: u32;
  if (typeNodeIdIsSome(errorNode)) {
    end2 = endOfTypeNodeFrom(self, file, errorNode, start);
  } else {
    const owner = bound.fns[func].owner;
    done2: {
      if (owner.kind === FnOwnerKind.Expr) {
        const e = owner.value;
        const kind = f.kind as FnKind;
        if (kind === FnKind.Arrow || kind === FnKind.Expr) {
          end2 = errorEndInsideParentheses(self, file, e);
          break done2;
        }
      }
      end2 = endOfNameAt(self, file, start);
    }
  }
  errorAt(self, [file, start, end2], code, []);
}

/**
 * `checkSignatureDeclaration`, `checkGeneratorInstantiationAssignabilityToReturnType`: the generator type built
 * from the iteration types of a generator function's return type annotation must be assignable to that annotation.
 */
export function checkGeneratorReturnAnnotation(self: Checker, file: FileId, func: FnId): void {
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  const body = hasBody(f);
  if ((f.flags & FLAGS_GENERATOR) === 0 || typeNodeIdIsNone(f.ret) || !body) return;
  const declared = typeFromNode(self, file, f.ret);
  // A `void` annotation gets 2505 instead.
  if (declared === TYPE_ID_VOID) return;
  const isAsync = (f.flags & FLAGS_ASYNC) !== 0;
  const start = startOfType(hir, f.ret);
  const errorNode = endOfTypeNodeFrom(self, file, f.ret, start);
  checkGeneratorInstantiationAssignabilityToReturnType(self, declared, isAsync, [file, start, errorNode]);
}
