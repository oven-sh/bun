"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor } from "../../../rust/core.ts";
import { lastPositionFrom } from "../../../rust/lists.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import {
  awaitedOrNone,
  chainReceiver,
  classSym,
  flagsOfLiteralMember,
  symbolOfIdentifier,
  thenableValue,
  typeOfExpr,
  typeOfSymbol,
} from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { KNOWN_Function, KNOWN_Promise } from "../atom.ts";
import {
  DeclKind,
  FnOwnerKind,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_GET_ACCESSOR,
  SYM_FLAGS_VALUE,
  getValueOfDecl,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { typeConstructedByFunction } from "./aot/constructor-functions.ts";
import {
  ArgKind as CheckCallArgKind,
  type CallLike,
  CallLikeKind,
  type CallState,
  addImplementationSuccessElaboration,
  argIsSpread,
  argNode as checkCallArgNode,
  cachedArgTypeForParam,
  checkArgument,
  checkerThisArgumentType,
  declaredSig,
  hasAbstractConstructSignature,
  resolvedSignature,
  spreadArgumentType,
  withOuterTypeArguments,
} from "./call.ts";
import { isNeverChecked } from "./check-source-file.ts";
import {
  constraintOfTypeParam,
  declaredType,
  fillSigTypeArgs,
  fillSigTypeArgsAs,
  hasTypeParameterDefault,
  isTypeOfParameterUnassigned,
  noteParameterTypesResolved,
  paramTypeAskedAt,
  requestsEachParameter,
  sigDecl,
  sigParamsUpTo,
  sigParamsWithFirst,
  sigPredicate,
  sigReturn,
  sigThisType,
  sigTypeParams,
  typesFromNodes,
} from "./decl.ts";
import { decoratorPosition } from "./decorators.ts";
import {
  checkNonNullType,
  externalModuleRequireArgument,
  spanOfExpr,
  spanOfParenthesizedExpr,
  startInsideParentheses,
  startOf,
} from "./errors.ts";
import { enclosingClasses, reducedApparentType } from "./errors-access.ts";
import {
  checkAssignableWithEnd,
  checkTypeAssignableToAndOptionallyElaborate,
  elaborateDidYouMeanToCallOrConstruct,
  reportThisNotAssignable,
  spanOfEffectiveCheckNode,
} from "./errors-assign.ts";
import { checkApplicableSignatureForJsxCallLikeElement, isOrHasGenericConditional } from "./errors-jsx.ts";
import { errorStartOf } from "./errors-misc.ts";
import { startOfType } from "./errors-type-nodes.ts";
import { Line, NOWHERE, addLines, atomText } from "./explain.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_SKIP_CONTEXT_SENSITIVE,
  type CheckMode,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerTypes,
  data,
  globalRef,
  isAny,
  isErrorType,
  isUnion,
  parts,
} from "./index.ts";
import { instantiate, instantiateSig, mapperFrom } from "./instantiate.ts";
import { typeToString } from "./print.ts";
import {
  Relation,
  apparentTypeOfIntersection,
  hasEffectiveRestParameter,
  isAssignable,
  minArgumentCountFor,
  nonArrayRestType,
  parameterCount,
  related,
} from "./relate.ts";
import {
  apparentType,
  baseTypes,
  flagsOfProperty,
  getPropertyOfType,
  outerMapperOfSig,
  propertyNameOfType,
  reduced as shapeReduced,
  regularTypeOfObjectLiteral,
  signatures,
  typeWithThisArgument,
} from "./shape.ts";
import {
  ArgKind as CheckSinkArgKind,
  Reported,
  addDiagnostic,
  errorAt,
  newDiagnosticChain,
  numberText,
  sinkHeld,
  takeReportedFrom,
} from "./sink.ts";
import {
  endInsideParentheses,
  endOfExpr,
  endOfNameAt,
  endOfParam,
  endOfStmt,
  endOfTypeArgs,
  endOfTypeNodeFrom,
  errorEndOf,
  errorRangeOfFn,
  skipTriviaEx,
  skipTriviaFrom,
} from "./spans.ts";
import {
  type CallId,
  Chain,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_REST,
  type Flags,
  type FnId,
  type IdList,
  type ParamId,
  PatKindTag,
  StmtKindTag,
  type TypeNodeId,
  classIdSome,
  exprIdIsNone,
  exprIdIsSome,
  fileInIdAt,
  fileInListAt,
  fileInNamePos,
  isDottedName,
  isParenthesized,
  listAtIsEmpty,
  paramIdFrom,
  stmtIdIsSome,
  stmtIdSome,
  typeNodeIdFrom,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { Kind, exprIdToNode } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import {
  OriginKind,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_WRITE_ONLY,
  type Prop,
  PropSourceKind,
  SigDataKind,
  type SigId,
  type SigParam,
  TYPE_ID_ANY,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_VOID,
  TypeArgumentsKind,
  TypeDataKind,
  type TypeId,
  VOID,
  typeIdIsNever,
} from "../types.ts";
import { ListKind, listDefault, listDeref } from "../util.ts";

/** The argument counts that a call's candidates accept. */
class ArgumentCounts implements Value {
  constructor(
    /** `minCount` */
    public least: usize,
    /** `maxCount` */
    public most: usize,
    /** `maxBelow`: the largest minimum argument count that's below the number of arguments. */
    public mostBelow: usize,
    /** `minAbove`: the smallest parameter count that's above the number of arguments. */
    public leastAbove: usize,
    public hasRest: boolean,
  ) {}

  moved(): ArgumentCounts {
    return new ArgumentCounts(this.least, this.most, this.mostBelow, this.leastAbove, this.hasRest);
  }

  /** `parameterRange` */
  expected(this: Pinned<ArgumentCounts>): Buf {
    if (!this.hasRest && this.least < this.most) {
      const buffer = pinned(numberText(this.least));
      const buffer2 = pinned(numberText(this.most));
      return concat(buffer.bytes(), letters("-"), buffer2.bytes());
    }
    return numberText(this.least);
  }
}

export function checkCalls(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const all = hir.exprs;
  for (let i = 0; i < all.length; i++) {
    const kind = all[i].kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)
      checkCallLike(self, file, i >>> 0);
  }
}

/** `checkCallExpression`, `checkNewExpression` or `checkTaggedTemplateExpression`, if `e` is one of them. */
export function checkCallLike(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.exprs[e].kind;
  if (
    !(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) ||
    bound.isUnchecked(e) ||
    (self.task.file === file && isNeverChecked(self, hir.exprs[e].pos))
  )
    return;
  // `checkVariableLikeDeclaration` returns after `checkAliasSymbol` for `const x = require("m")`, so it never
  // checks the call.
  const parentOfExpr = bound.parentOfExpr(e >>> 0);
  if (parentOfExpr.kind === ParentKind.VarInit) {
    const d = parentOfExpr.value;
    if (hir.pats[hir.varDecls[d].pat].kind.kind === PatKindTag.Ident && externalModuleRequireArgument(self, file, d) !== null) return;
  }
  const kind2 = hir.exprs[e].kind;
  switch (kind2.kind) {
    case ExprKindTag.Call:
      checkCall(self, file, e, kind2.value, false);
      // The ranges only cover the task's file.
      return;
    case ExprKindTag.New:
      checkCall(self, file, e, kind2.value, true);
      return;
    case ExprKindTag.TaggedTemplate:
      checkTaggedTemplate(self, file, e, kind2.value);
      return;
    default:
      return;
  }
}

/**
 * `checkNonNullTypeWithReporter` with `reportCannotInvokePossiblyNullOrUndefinedError`, and
 * `checkNonNullExpression` for `new`.
 */
export function checkNonNullCallee(self: Checker, file: FileId, callee: ExprId, called: TypeId, isNew: boolean): TypeId {
  const from = self.reported.length;
  const called2 = checkNonNullType(self, file, callee, called);
  const end = self.reported.length;
  for (let i = from; i < end; i++) {
    const other = self.reported.room[i].code;
    let code: u32;
    matched: {
      if (isNew) {
        code = other;
        break matched;
      }
      switch (other) {
        case 18047:
        case 2531:
          code = 2721;
          break matched;
        case 18048:
        case 2532:
          code = 2722;
          break matched;
        case 18049:
        case 2533:
          code = 2723;
          break matched;
        case 18050:
          if (checkerHir(self, file).exprs[callee].kind.kind === ExprKindTag.Null) {
            code = 2721;
            break matched;
          }
          code = 2722;
          break matched;
      }
      code = other;
    }
    if (code !== self.reported.room[i].code) {
      const end = errorEndOf(self, file, callee);
      const d = self.reported.room[i];
      d.code = code;
      d.end = end;
      d.args = [];
    }
  }
  return called2;
}

function checkCall(self: Checker, file: FileId, e: ExprId, c: CallId, isNew: boolean): void {
  const hir = checkerHir(self, file);
  const data = hir.calls[c];
  // The `super` of `new super()` is the same as in `super.x`: an instance of the base.
  if (!isNew && hir.exprs[data.callee].kind.kind === ExprKindTag.Super) {
    checkSuperCall(self, file, e, c);
    return;
  }
  // The call is fully resolved before candidates are retried.
  const resolved = resolvedSignature(self, file, e);
  const reported = self.p.diagnosticsOfReResolvedCalls.get(self.task, [file, e]);
  if (reported !== null) {
    for (const item of reported.all()) self.reported.push(item.clone());
  }
  const wasAny = resolved.sig === null && self.p.accessesOfAnyInCycles.get(self.task, [file, data.callee]) !== null;
  const called = wasAny ? TYPE_ID_ANY : isNew ? typeOfExpr(self, file, data.callee) : chainReceiver(self, file, data.callee, data.chain)[0];
  const called2 = checkNonNullCallee(self, file, data.callee, called, isNew);
  // `silentNeverSignature`
  if (called2 === TYPE_ID_SILENT_NEVER) return;
  const apparent = apparentType(self, called2);
  // `resolveErrorCall`
  if (isErrorType(self, apparent)) return;
  const hasTypeArgs = !listAtIsEmpty(data.typeArgs);
  // `getSignaturesOfType` uses `getReducedApparentType`: an intersection that reduces to never has no signatures.
  // tsgo reports what the call found when it was resolved.
  const reduced = shapeReduced(self, apparent);
  const foundNone = self.p.callsBeforeSignatures.get(self.task, [file, e]) !== null;
  // That resolution may have been nested in another resolution of the same call, which then continued with the
  // signatures. The errors of that one are reported too.
  if (foundNone) reportCallResolution(self, file, e);
  const callSigs = foundNone ? listDefault<SigId>() : signatures(self, reduced, false);
  // These are ignored if the callee can be called.
  const constructSigs =
    !foundNone && (isNew || listDeref<SigId>(callSigs).length === 0) ? signatures(self, reduced, true) : listDefault<SigId>();
  if (!isNew) {
    if (isUntypedFunctionCall(self, called2, apparent, listDeref<SigId>(callSigs).length, listDeref<SigId>(constructSigs).length)) {
      // It may have been resolved in a cycle, where the callee had another type.
      reportCallResolution(self, file, e);
      if (hasTypeArgs && !isErrorType(self, called2)) {
        const nodeStart = startInsideParentheses(self, file, e);
        errorAt(self, [file, nodeStart, endInsideParentheses(self, file, e)], 2347, []);
      }
      return;
    }
    if (listDeref<SigId>(callSigs).length === 0) {
      if (listDeref<SigId>(constructSigs).length !== 0) {
        const nodeStart = startInsideParentheses(self, file, e);
        const end = endInsideParentheses(self, file, e);
        errorAt(self, [file, nodeStart, end], 2348, [{ kind: CheckSinkArgKind.Type, value: called2 }]);
        return;
      }
      // `invocationErrorDetails`: a parenthesized access doesn't count as a called access.
      const isBare = !isParenthesized(hir, data.callee);
      const start =
        fileInCheckedKind(hir, data.callee).kind === ExprKindTag.Dot && isBare
          ? fileInNamePos(hir, data.callee)
          : startOf(self, file, data.callee);
      const code = data.args.isEmpty() && isBare && isGetAccessorAccess(self, file, data.callee) ? 6234 : 2349;
      const kind = fileInCheckedKind(hir, data.callee);
      const end =
        kind.kind === ExprKindTag.Dot && isBare
          ? endOfNameAt(self, file, fileInNamePos(hir, data.callee))
          : errorEndOf(self, file, data.callee);
      const how = data.args.len === 1;
      invocationError(self, [file, start, end], code, data.callee, apparent, [false, how], null);
      return;
    }
    reportCallResolution(self, file, e);
    checkAssertionTarget(self, file, e, c, resolved.sig);
    return;
  }
  if (isAny(self, apparent)) {
    reportCallResolution(self, file, e);
    if (hasTypeArgs) {
      const nodeStart = startInsideParentheses(self, file, e);
      errorAt(self, [file, nodeStart, endInsideParentheses(self, file, e)], 2347, []);
    }
    return;
  }
  if (listDeref<SigId>(constructSigs).length !== 0) {
    const constructor = inaccessibleConstructor(self, file, e, listDeref<SigId>(constructSigs)[0]);
    if (constructor !== null) {
      const [modifiers, class_] = constructor;
      const nodeStart = startInsideParentheses(self, file, e);
      const end = endInsideParentheses(self, file, e);
      const declaring = declaredType(self, class_);
      const all: Lasting<[u32, u32][]> = [
        [FLAGS_PRIVATE, 2673],
        [FLAGS_PROTECTED, 2674],
      ];
      for (const [modifier, code] of all) {
        if ((modifiers & modifier) >>> 0 === modifier) {
          errorAt(self, [file, nodeStart, end], code, [{ kind: CheckSinkArgKind.Type, value: declaring }]);
        }
      }
      return;
    }
    if (hasAbstractConstructSignature(self, reduced)) {
      const nodeStart = startInsideParentheses(self, file, e);
      errorAt(self, [file, nodeStart, endInsideParentheses(self, file, e)], 2511, []);
      return;
    }
    reportCallResolution(self, file, e);
    return;
  }
  if (listDeref<SigId>(callSigs).length !== 0) {
    reportCallResolution(self, file, e);
    const nodeStart = startInsideParentheses(self, file, e);
    const all = listDeref<SigId>(callSigs);
    let only: SigId | null;
    if (all.length === 1) {
      const allOnly = all[0];
      only = allOnly;
    } else {
      only = null;
    }
    // `resolveCall` returns a signature whether or not one is applicable to the arguments.
    const sig = resolved.sig ?? only;
    // `signature.declaration != nil`
    const hasDeclaration = sig !== null ? sigDecl(self, checkerTypes(self).sigOrigin(sig)) !== null : null;
    if (moduleOptions(self, file).noImplicitAny) {
      // `checkCallExpression`
      if (hasDeclaration !== false && typeConstructedByFunction(self, file, data.callee, sig) === null) {
        errorAt(self, [file, nodeStart, endInsideParentheses(self, file, e)], 7009, []);
      }
    } else if (sig !== null) {
      const returned = sigReturn(self, sig);
      if (returned !== TYPE_ID_VOID && hasDeclaration === true)
        errorAt(self, [file, nodeStart, endInsideParentheses(self, file, e)], 2350, []);
      if (sigThisType(self, sig) === TYPE_ID_VOID) errorAt(self, [file, nodeStart, endInsideParentheses(self, file, e)], 2679, []);
    }
    return;
  }
  invocationError(self, spanOfParenthesizedExpr(self, file, data.callee), 2351, data.callee, apparent, [true, false], null);
}

/**
 * `getResolvedSignature(node) == silentNeverSignature`, for the call or the `new` expression `e`:
 * `resolveCallExpression` and `resolveNewExpression` returned before checking any argument.
 */
export function isSilentNeverSignature(self: Checker, file: FileId, e: ExprId): boolean {
  "use inline";
  const resolved = resolvedSignature(self, file, e);
  return resolved.sig === null && resolved.ret === TYPE_ID_SILENT_NEVER;
}

/**
 * `invocationError`. `head` is the head message that `resolveDecorator` chains on top of `invocationErrorDetails`,
 * before `invocationErrorRecovery`.
 */
export function invocationError(
  self: Checker,
  at: [FileId, u32, u32],
  code: u32,
  target: ExprId,
  apparent: TypeId,
  given: [boolean, boolean],
  head: u32 | null,
): void {
  const [construct, hasOneArgument] = given;
  let diagnostic: Pinned<Reported> = Reported.bare(at, code);
  const lines = pinned(invocationErrorLines(self, apparent, construct));
  addLines(diagnostic.messageChain, lines);
  diagnostic.relatedInformation.become(relatedToInvocationError(self, at[0], target, apparent, construct, hasOneArgument));
  if (head !== null) diagnostic = newDiagnosticChain(self, diagnostic, at, head, []);
  addDiagnostic(self, diagnostic);
}

/**
 * `getResolvedSignature(node) == unknownSignature`, if `e` is a call of `super`: no constructor of the base class
 * accepts as many type arguments as the `extends` clause has, and `resolveCall` returned before checking any argument.
 */
export function isSuperCallWithoutCandidates(self: Checker, file: FileId, e: ExprId, callee: ExprId): boolean {
  const hir = checkerHir(self, file);
  const holds = exprIdIsSome(callee) && hir.exprs[callee].kind.kind === ExprKindTag.Super;
  if (!(holds && hir.exprs[e].kind.kind === ExprKindTag.Call && resolvedSignature(self, file, e).sig === null)) return false;
  const called = typeOfExpr(self, file, callee);
  return !isAny(self, called);
}

/**
 * The related information `invocationError` adds to 2349, 6234 or 2351, reported for `target`, whose apparent type
 * is `apparent`. `hasOneArgument` is true for a call with one argument, not for a `new` expression or a tagged
 * template.
 */
function relatedToInvocationError(
  self: Checker,
  file: FileId,
  target: ExprId,
  apparent: TypeId,
  construct: boolean,
  hasOneArgument: boolean,
): Records<Reported> {
  const hir = checkerHir(self, file);
  const at = spanOfParenthesizedExpr(self, file, target);
  const related = pinned(new Records<Reported>());
  // `invocationErrorDetails`
  const awaited = awaitedOrNone(self, apparent);
  if (awaited !== null) {
    const awaited2 = reducedApparentType(self, awaited);
    // `apparent` had none when the call was resolved.
    if (awaited2 !== apparent && listDeref<SigId>(signatures(self, awaited2, construct)).length !== 0)
      related.push(Reported.bare(at, 2773));
  }
  // `resolveCallExpression`
  if (hasOneArgument && lineBreaksAfter(cowDeref_U8s(hir.text), endOfExpr(self, file, target))) related.push(Reported.bare(at, 2734));
  // `invocationErrorRecovery`
  const sym = checkerOriginatingImport(self, apparent);
  if (sym !== null) {
    const [module, import_] = sym;
    const imported = typeOfSymbol(self, module);
    if (listDeref<SigId>(signatures(self, imported, construct)).length !== 0) related.push(import_);
  }
  return related.moved();
}

/**
 * `exportTypeLinks.Get(t.symbol)` for a type created by `import * as ns`: its `target`, which is the imported
 * symbol, and 7038 at its `originatingImport`.
 */
export function checkerOriginatingImport(self: Checker, ty: TypeId): [Sym, Pinned<Reported>] | null {
  const tyData = data(self, ty);
  if (!(tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Namespace)) return null;
  const { module, originatingImport } = tyData.it.origin;
  const file = originatingImport.file;
  const hir = checkerHir(self, file);
  const all = self.files.symbol(originatingImport).decls;
  let import_2: u32 | null = null;
  for (const item of all) {
    const importId = item.kind === DeclKind.ImportNamespace ? item.value : null;
    if (importId !== null) {
      import_2 = importId;
      break;
    }
  }
  if (import_2 === null) return null;
  const statement = stmtIdSome(hir.imports[import_2].stmt);
  if (statement === null) return null;
  const import_ = pinned(Reported.bare([file, hir.stmts[statement].start, endOfStmt(self, file, statement)], 7038));
  return [module, import_];
}

/**
 * `invocationErrorDetails`: the messages chained under 2349, 6234 or 2351, for a callee whose apparent type is
 * `apparent`.
 */
function invocationErrorLines(self: Checker, apparent: TypeId, construct: boolean): Vec<Line> {
  let noneOfType: u32;
  let notAll: u32;
  let noConstituent: u32;
  let incompatible: u32;
  if (construct) {
    noneOfType = 2761;
    notAll = 2760;
    noConstituent = 2759;
    incompatible = 2762;
  } else {
    noneOfType = 2757;
    notAll = 2756;
    noConstituent = 2755;
    incompatible = 2758;
  }
  // `apparentType` returns some intersections unchanged.
  const printed = apparentTypeOfIntersection(self, apparent);
  const whole = pinned(typeToString(self, printed));
  if (!isUnion(self, apparent)) return vecOf<Line>([new Line(noneOfType, sinkHeld(vecOf([whole])), 1)]);
  let hasSignatures: boolean = false;
  // The first constituent without signatures.
  let without: TypeId | null = null;
  for (const part of parts(self, apparent)) {
    const reduced = reducedApparentType(self, part);
    if (listDeref<SigId>(signatures(self, reduced, construct)).length !== 0) {
      hasSignatures = true;
      if (without !== null) break;
    } else {
      without = without ?? part;
      if (hasSignatures) break;
    }
  }
  if (!hasSignatures) return vecOf<Line>([new Line(noConstituent, sinkHeld(vecOf([whole])), 1)]);
  if (without !== null) {
    const part2 = pinned(typeToString(self, without));
    return vecOf<Line>([new Line(notAll, sinkHeld(vecOf([whole])), 1), new Line(noneOfType, sinkHeld(vecOf([part2])), 2)]);
  }
  return vecOf<Line>([new Line(incompatible, sinkHeld(vecOf([whole])), 1)]);
}

/**
 * `checkCallExpression`: 2776 and 2775 for a call that's an expression statement and whose signature is an
 * assertion.
 */
function checkAssertionTarget(self: Checker, file: FileId, e: ExprId, c: CallId, sig: SigId | null): void {
  const hir = checkerHir(self, file);
  const data = hir.calls[c];
  if (sig === null) return;
  let holds = data.chain === Chain.Start;
  if (!holds) {
    const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
    holds = !(
      parentOfExpr.kind === ParentKind.Stmt &&
      stmtIdIsSome(parentOfExpr.value) &&
      hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Expr
    );
  }
  if (holds || isParenthesized(hir, e)) return;
  // `getOptionalCallSignature`: `void | undefined` after a `?.` that may short-circuit.
  const returnType = typeOfExpr(self, file, e);
  if (
    (checkerFlags(self, returnType) & VOID) === 0 ||
    sigPredicate(self, sig) === null ||
    hir.withKind(hir.parent(hir.node<ExprId>(e, exprIdToNode))) !== Kind.ExpressionStatement
  )
    return;
  const start = startOf(self, file, data.callee);
  const at = endOfExpr(self, file, data.callee);
  if (!isDottedName(hir, data.callee)) {
    errorAt(self, [file, start, at], 2776, []);
    // The initializer of a `for` and the object of a `with` are stored as statements too.
    return;
  }
  if (self.effectsSignature(file, e) === null) {
    const diagnostic = pinned(Reported.bare([file, start, at], 2775));
    self.explicitType(file, data.callee, diagnostic);
    addDiagnostic(self, diagnostic);
  }
}

/** `resolveCallExpression`, where the callee is `super`. */
function checkSuperCall(self: Checker, file: FileId, e: ExprId, c: CallId): void {
  const hir = checkerHir(self, file);
  // `checkSuperExpression`: anywhere but directly in a constructor, with no function or arrow function in
  // between, `super` is an error, and nothing else is reported.
  const container = hir.getSuperContainer(hir.node<ExprId>(e, exprIdToNode));
  const class_ = classIdSome(hir.classOf(hir.parent(container)));
  if (class_ === null) return;
  if (hir.withKind(container) !== Kind.Constructor || exprIdIsNone(hir.classes[class_].extends_)) return;
  resolvedSignature(self, file, e);
  // In a class without a base type `super` is an error too, and its type is `any`.
  const callee = hir.calls[c].callee;
  const called = typeOfExpr(self, file, callee);
  if (isAny(self, called)) return;
  // `getInstantiatedConstructorsForTypeArguments`: the base constructors that accept the number of type arguments
  // in the `extends` clause, instantiated with them.
  const actual = pinned(typesFromNodes(self, file, hir.classes[class_].extendsArgs));
  const sigs = pinned(new Vec<u32>());
  for (const sig of listDeref<SigId>(signatures(self, called, true))) {
    const typeParams = sigTypeParams(self, sig);
    if (actual.length < minTypeArgumentCount(self, listDeref<TypeId>(typeParams)) || actual.length > listDeref<TypeId>(typeParams).length)
      continue;
    if (listDeref<TypeId>(typeParams).length === 0) {
      sigs.push(sig);
      continue;
    }
    const filled = pinned(fillSigTypeArgs(self, sig, listDeref<TypeId>(typeParams), actual.all()));
    const mapper = mapperFrom(self, listDeref<TypeId>(typeParams), filled.all());
    sigs.push(instantiateSig(self, sig, mapper));
  }
  if (sigs.length !== 0) reportCallResolution(self, file, e);
}

/** `resolveTaggedTemplateExpression` */
function checkTaggedTemplate(self: Checker, file: FileId, e: ExprId, c: CallId): void {
  const hir = checkerHir(self, file);
  const data = hir.calls[c];
  resolvedSignature(self, file, e);
  const tag = typeOfExpr(self, file, data.callee);
  const apparent = apparentType(self, tag);
  // `resolveErrorCall`
  if (isErrorType(self, apparent)) return;
  const reduced = shapeReduced(self, apparent);
  const callSigs = signatures(self, reduced, false);
  const constructs = listDeref<SigId>(signatures(self, reduced, true)).length;
  if (isUntypedFunctionCall(self, tag, apparent, listDeref<SigId>(callSigs).length, constructs)) return;
  if (listDeref<SigId>(callSigs).length === 0) {
    // If it's parenthesized, the parenthesized expression is the array element.
    let isElement = !isParenthesized(hir, e);
    if (isElement) {
      const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
      isElement = parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Array;
    }
    const at = spanOfParenthesizedExpr(self, file, data.callee);
    if (isElement) errorAt(self, at, 2796, []);
    else invocationError(self, at, 2349, data.callee, apparent, [false, false], null);
    return;
  }
  reportCallResolution(self, file, e);
}

/** `isUntypedFunctionCall` */
export function isUntypedFunctionCall(self: Checker, called: TypeId, apparent: TypeId, calls: usize, constructs: usize): boolean {
  const holds =
    isAny(self, called) ||
    (isAny(self, apparent) &&
      holdsFor(data(self, called), data2 => data2.it.kind === TypeDataKind.TypeParam || data2.it.kind === TypeDataKind.ThisParam));
  if (holds) return true;
  const holds2 =
    calls === 0 &&
    constructs === 0 &&
    !isUnion(self, apparent) &&
    !typeIdIsNever(shapeReduced(self, apparent)) &&
    holdsFor(globalRef(self, KNOWN_Function, []), function_ => isAssignable(self, called, function_));
  return holds2;
}

/**
 * `invocationErrorDetails`: true if `e` is `a.b` or `a["b"]` where `b` has `SymbolFlagsGetAccessor`, i.e. it's
 * declared with `get` or with `accessor`.
 */
function isGetAccessorAccess(self: Checker, file: FileId, e: ExprId): boolean {
  const kind = fileInCheckedKind(checkerHir(self, file), e);
  let obj: u32;
  let name: u32;
  if (kind.kind === ExprKindTag.Dot) {
    const { obj: obj2, name: name2 } = kind;
    obj = obj2;
    name = name2;
  } else if (kind.kind === ExprKindTag.Index) {
    const obj2 = kind.obj;
    // `getPropertyTypeForIndexType` records the property as the element access's symbol
    // (`AccessFlagsCacheSymbol`).
    const key = typeOfExpr(self, file, kind.index);
    const name2 = propertyNameOfType(self, key);
    if (name2 === null) return false;
    obj = obj2;
    name = name2;
  } else {
    return false;
  }
  const receiver = typeOfExpr(self, file, obj);
  const receiver2 = self.nonNullType(receiver);
  const propertyOfType = getPropertyOfType(self, receiver2, name);
  return propertyOfType !== null && hasGetAccessor(self, propertyOfType[0]);
}

/** `prop.Flags&SymbolFlagsGetAccessor != 0` */
function hasGetAccessor(self: Checker, prop: Pinned<Prop>): boolean {
  const source = prop.source;
  switch (source.kind) {
    case PropSourceKind.Symbol: {
      const sym = source.value;
      return (flagsOfProperty(self, sym) & SYM_FLAGS_GET_ACCESSOR) !== 0;
    }
    case PropSourceKind.Literal:
      // `SymbolFlagsProperty|member.Flags`
      return (flagsOfLiteralMember(self, source.first, source.second) & SYM_FLAGS_GET_ACCESSOR) !== 0;
    case PropSourceKind.Intersected:
      // `propFlags` of `createUnionOrIntersectionProperty`
      return (prop.flags & (PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY)) >>> 0 === PROP_FLAGS_ACCESSOR;
    case PropSourceKind.Copy:
      if (source.third) {
        const copied = source.second;
        // It has the first one's flags.
        if (copied.length === 0) return false;
        const first = copied[0];
        return hasGetAccessor(self, first);
      }
      break;
  }
  return false;
}

/**
 * `isConstructorAccessible`. Returns `null` if it is, otherwise the constructor's accessibility modifiers, each of
 * which is an error, and the class that declares it.
 */
export function inaccessibleConstructor(self: Checker, file: FileId, e: ExprId, sig: SigId): [Flags, Sym] | null {
  // A cloned signature has its original's declaration.
  let sig2: SigId = sig;
  let steps: i32 = 0;
  let declaring: Sym;
  let of: u32;
  let func: u32;
  for (;;) {
    const sig = checkerTypes(self).sig(checkerTypes(self).sigOrigin(sig2));
    if (sig.kind === SigDataKind.Construct) {
      const { class_, file, func: func2 } = sig;
      declaring = class_;
      of = file;
      func = func2;
      break;
    }
    if (sig.kind === SigDataKind.DefaultConstruct) {
      const base = sig.base;
      // `getDefaultConstructSignatures` clones the signatures of the base constructor type. The base types
      // aren't requested, so that `new a()` in the base expression of `a` doesn't get 2310.
      steps = (steps + 1) | 0;
      if (steps > 64) return null;
      if (base === null) return null;
      sig2 = base;
    } else {
      return null;
    }
  }
  const modifiers = (checkerHir(self, of).fns[func].flags & (FLAGS_PRIVATE | FLAGS_PROTECTED)) >>> 0;
  if (modifiers === 0) return null;
  const enclosing = mappedList<u32, Sym>(enclosingClasses(self, file, e).all(), item => classSym(self, file, item));
  if (enclosing.all().some(other => other.equals(declaring))) return null;
  if ((modifiers & FLAGS_PROTECTED) !== 0 && enclosing.length > 0) {
    const containing = enclosing.room[0];
    if (hasProtectedAccessibleBase(self, declaring, containing, 0)) return null;
  }
  return [modifiers, declaring];
}

/**
 * `typeHasProtectedAccessibleBase`: true if `class` derives from `target` through first base types. (Members that
 * `findMixins` would drop from an intersection are kept: it looks for constructor types, and these are instance
 * types.)
 */
function hasProtectedAccessibleBase(self: Checker, target: Sym, class_: Sym, depth: u32): boolean {
  const all = listDeref<TypeId>(baseTypes(self, class_));
  if (all.length === 0) return false;
  const first = all[0];
  if (depth > 64) return false;
  const firstData = data(self, first);
  if (firstData.it.kind === TypeDataKind.Intersection) {
    const parts = firstData.it.value;
    // For an intersection, its member classes and interfaces that aren't instantiations of generic ones.
    const all = parts;
    let found: boolean = false;
    for (const item of all) {
      const it = data(self, item).it;
      if (it.kind === TypeDataKind.Ref && it.args.kind === TypeArgumentsKind.Given) {
        const base = it.target;
        const args = it.args.value;
        if (args.length === 0) {
          if (base.equals(target) || hasProtectedAccessibleBase(self, target, base, (depth + 1) >>> 0)) {
            found = true;
            break;
          }
        }
      }
    }
    return found;
  }
  if (firstData.it.kind === TypeDataKind.Ref) {
    const base = firstData.it.target;
    return base.equals(target) || hasProtectedAccessibleBase(self, target, base, (depth + 1) >>> 0);
  }
  return false;
}

/** `hasCorrectTypeArgumentArity` */
export function hasCorrectTypeArgumentArity(self: Checker, typeParams: Lasting<TypeId[]>, actual: usize): boolean {
  "use inline";
  return actual === 0 || (actual >= minTypeArgumentCount(self, typeParams) && actual <= typeParams.length);
}

/** `getMinTypeArgumentCount` */
export function minTypeArgumentCount(self: Checker, typeParams: Lasting<TypeId[]>): usize {
  "use inline";
  const lastPosition = lastPositionFrom(0, typeParams.length, i => !hasTypeParameterDefault(self, typeParams[i]));
  return lastPosition !== null ? lastPosition + 1 : 0;
}

/** `getThisArgumentOfCall` */
export function thisArgumentOfCall(self: Checker, file: FileId, e: ExprId, node: CallLike): ExprId | null {
  const hir = checkerHir(self, file);
  let exprId: ExprId;
  switch (node.kind) {
    case CallLikeKind.InstanceOf:
      return node.right;
    case CallLikeKind.Call: {
      if (hir.exprs[e].kind.kind === ExprKindTag.New) return null;
      const c = node.value;
      exprId = hir.calls[c].callee;
      break;
    }
    case CallLikeKind.Decorator:
      if (hir.legacyDecorators) return null;
      exprId = e;
      break;
    case CallLikeKind.Jsx:
      return null;
  }
  let callee: ExprId = exprId;
  // `SkipOuterExpressions(expression, OEKAll)`
  for (;;) {
    const kind = fileInCheckedKind(hir, callee);
    switch (kind.kind) {
      case ExprKindTag.As:
        callee = kind.expr;
        break;
      case ExprKindTag.Satisfies:
        callee = kind.expr;
        break;
      case ExprKindTag.Instantiation:
        callee = kind.expr;
        break;
      case ExprKindTag.AsConst:
        callee = kind.value;
        break;
      case ExprKindTag.NonNull:
        callee = kind.value;
        break;
      case ExprKindTag.Dot:
        return kind.obj;
      case ExprKindTag.Index:
        return kind.obj;
      default:
        return null;
    }
  }
}

/**
 * `isSignatureApplicable`: true if the call's receiver is checked against the signature's `this` type. It isn't
 * for `new`, nor for a call of `super.m` in exactly that form.
 */
function checksThisArgument(self: Checker, file: FileId, e: ExprId, node: CallLike): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (node.kind === CallLikeKind.Call && kind.kind === ExprKindTag.New) return false;
  if (node.kind === CallLikeKind.Call && kind.kind === ExprKindTag.Call) {
    const c = node.value;
    const callee = hir.calls[c].callee;
    if (isParenthesized(hir, callee)) return true;
    const exprKind = fileInCheckedKind(hir, callee);
    const holds =
      exprKind.kind === ExprKindTag.Dot && hir.exprs[exprKind.obj].kind.kind === ExprKindTag.Super
        ? true
        : exprKind.kind === ExprKindTag.Index && hir.exprs[exprKind.obj].kind.kind === ExprKindTag.Super
          ? true
          : false;
    return !holds;
  }
  return true;
}

/** The errors `resolveCall` reported for the call `e` in its final resolution. */
export function reportCallResolution(self: Checker, file: FileId, e: ExprId): void {
  const reported = self.p.callDiagnostics.get(self.task, [file, e]);
  if (reported !== null) {
    for (const item of reported.all()) self.reported.push(item.clone());
  }
}

/** `reportCallResolutionErrors` */
export function reportCallResolutionErrors(self: Checker, s: Pinned<CallState>, sigs: Lasting<SigId[]>, head: u32 | null): void {
  const { file, node } = s;
  const typeArgs = s.typeArgs;
  const hir = checkerHir(self, file);
  let typeArgumentList: IdList<TypeNodeId> | null;
  if (node.kind === CallLikeKind.Call) {
    const c = node.value;
    typeArgumentList = fileInListAt(hir, hir.calls[c].typeArgs);
  } else {
    done2: {
      if (node.kind === CallLikeKind.Jsx) {
        const j = node.value;
        const list = hir.jsx;
        if (exprIdIsSome((list !== null ? list.all() : [])[j].tag)) {
          const jsx = hir.jsx;
          typeArgumentList = (jsx !== null ? jsx.all() : [])[j].typeArgs;
          break done2;
        }
      }
      typeArgumentList = null;
    }
  }
  if (s.candidatesForArgumentError.length > 0) {
    const last = s.candidatesForArgumentError.room[s.candidatesForArgumentError.length - 1];
    const from = new Ref<usize>(USIZE_MAX);
    isSignatureApplicable(self, s, last, Relation.Assignable, 0, from);
    // `addDiagnostic` already has the errors in the arguments.
    const reported = pinned(takeReportedFrom(self, Math.min(from.value, self.reported.length)));
    const isOverloaded = s.candidatesForArgumentError.length > 1;
    const related = reported.length === 0 ? pinned(new Records<Reported>()) : pinned(relatedToFailedCandidate(self, s, last, isOverloaded));
    const overloaded: Lasting<u32[]> = isOverloaded ? [2770, 2769] : [];
    for (const item of reported.all()) {
      let diagnostic: Pinned<Reported> = item;
      const all: Lasting<u32[]> = head !== null ? [head] : [];
      for (const onTop of overloaded) diagnostic = newDiagnosticChain(self, diagnostic, NOWHERE, onTop, []);
      for (const onTop of all) diagnostic = newDiagnosticChain(self, diagnostic, NOWHERE, onTop, []);
      const relatedInformation = diagnostic.relatedInformation;
      for (const item of related.all()) relatedInformation.push(item.clone());
      addDiagnostic(self, diagnostic);
    }
    return;
  }
  const sig = s.candidateForArgumentArityError;
  if (sig !== null) {
    reportArgumentArity(self, s, [sig], head);
    return;
  }
  const candidate = s.candidateForTypeArgumentError;
  if (candidate !== null && typeArgumentList !== null) {
    const typeParams = sigTypeParams(self, candidate);
    checkTypeArguments(self, candidate, listDeref(typeParams), typeArgs, [file, typeArgumentList]);
    return;
  }
  const fitting = pinned(new Vec<u32>());
  for (const sig of sigs) {
    const typeParams = sigTypeParams(self, sig);
    if (hasCorrectTypeArgumentArity(self, listDeref(typeParams), typeArgs.length)) fitting.push(sig);
  }
  if (fitting.length !== 0) {
    reportArgumentArity(self, s, fitting.all(), head);
    return;
  }
  if (typeArgumentList !== null) reportTypeArgumentArity(self, file, typeArgumentList, sigs);
}

/** `GetErrorRangeForNode` for the declaration `func` of a signature. */
export function spanOfSignatureDeclaration(self: Checker, file: FileId, func: FnId): [FileId, u32, u32] {
  const hir = checkerHir(self, file);
  // The default library's source text isn't stored.
  if (cowDeref_U8s(hir.text).length === 0) return [file, hir.fns[func].start, hir.fns[func].start];
  const [start, end]: [u32, u32] = errorRangeOfFn(self, file, func);
  return [file, start, end];
}

/** `The last overload is declared here.` for the candidate `last`. Empty if it has no declaration. */
function lastOverloadDeclaredHere(self: Checker, last: SigId): Records<Reported> {
  "use alone";
  "use among threads";
  const declared = declaredSig(self, last);
  const decl = sigDecl(self, declared);
  if (decl !== null) {
    const [file, func] = decl;
    return recordsOver<Reported>(recordsOf([Reported.bare(spanOfSignatureDeclaration(self, file, func), 2771)]));
  }
  return new Records<Reported>();
}

/**
 * The related information `reportCallResolutionErrors` adds to each diagnostic for `last`, the last of
 * `candidatesForArgumentError`. `isOverloaded` is true if there's more than one candidate.
 */
function relatedToFailedCandidate(self: Checker, s: Pinned<CallState>, last: SigId, isOverloaded: boolean): Records<Reported> {
  const implementation = addImplementationSuccessElaboration(self, s, last);
  const related = isOverloaded ? pinned(lastOverloadDeclaredHere(self, last)) : pinned(new Records<Reported>());
  if (implementation !== null) {
    const decl = sigDecl(self, implementation);
    if (decl !== null) {
      const [of, func] = decl;
      related.push(Reported.bare(spanOfSignatureDeclaration(self, of, func), 2793));
    }
  }
  return related.moved();
}

/**
 * `checkTypeArguments`: returns `typeArgumentTypes`, or `null` if one of `typeArgs` doesn't satisfy its
 * constraint. `errorNodes` is `typeArgumentNodes`, with `reportErrors`. A call that has a `headMessage` has no
 * type arguments.
 */
export function checkTypeArguments(
  self: Checker,
  sig: SigId,
  typeParams: Lasting<TypeId[]>,
  typeArgs: Lasting<TypeId[]>,
  errorNodes: [FileId, IdList<TypeNodeId>] | null,
): Pinned<Vec<TypeId>> | null {
  const decl = sigDecl(self, sig);
  const isJs = decl !== null && checkerHir(self, decl[0]).isJs;
  const filled = pinned(fillSigTypeArgsAs(self, sig, typeParams, typeArgs, isJs));
  const mapper = mapperFrom(self, typeParams, filled.all());
  const outer = outerMapperOfSig(self, sig);
  const end = Math.min(typeArgs.length, typeParams.length);
  for (let i = 0; i < end; i++) {
    const constraint = constraintOfTypeParam(self, typeParams[i]);
    if (constraint === null) continue;
    const constraint2 = withOuterTypeArguments(self, typeParams[i], constraint, outer);
    const constraint3 = instantiate(self, constraint2, mapper);
    const constraint4 = typeWithThisArgument(self, constraint3, filled.room[i]);
    let errorNode: [FileId, u32, u32] | null;
    if (errorNodes !== null) {
      const file = errorNodes[0];
      const hir = checkerHir(self, file);
      const node = fileInIdAt(hir, errorNodes[1], i);
      const start = startOfType(hir, node);
      errorNode = [file, start, endOfTypeNodeFrom(self, file, node, start)];
    } else {
      errorNode = null;
    }
    if (!checkTypeAssignableTo(self, filled.room[i], constraint4, errorNode, 2344)) return null;
  }
  return filled;
}

/**
 * `isSignatureApplicable`. If something couldn't be determined the result is true, except in the subtype pass.
 * `report` is `diagnosticOutput`: it's set to the index in `self.reported` of the first error about `sig`, which
 * follows the errors in the arguments.
 */
export function isSignatureApplicable(
  self: Checker,
  s: Pinned<CallState>,
  sig: SigId,
  relation: Relation,
  checkMode: CheckMode,
  report: Ref<usize> | null,
): boolean {
  if (s.node.kind === CallLikeKind.Jsx)
    return checkApplicableSignatureForJsxCallLikeElement(self, s.file, s.call, sig, relation, checkMode, s.checksArgumentsOnce, report);
  const { file, call: e } = s;
  const node = s.node as CallLike;
  const args = s.args;
  const thisArg = s.thisArg;
  const hir = checkerHir(self, file);
  // A decorator's arguments are synthetic (`createSyntheticExpression`), so an error about one is reported at the
  // decorator expression.
  const decorator = node.kind === CallLikeKind.Decorator && report !== null ? decoratorPosition(self, file, e) : null;
  const expected = sigThisType(self, sig);
  if (expected !== null && expected !== TYPE_ID_VOID && checksThisArgument(self, file, e, node)) {
    const actual = checkerThisArgumentType(self, file, thisArg);
    if (!related(self, actual, expected, relation)) {
      if (report !== null) {
        report.value = self.reported.length;
        const at: [FileId, u32, u32] =
          thisArg !== null
            ? spanOfParenthesizedExpr(self, file, thisArg)
            : decorator !== null
              ? [file, decorator.atSign, decorator.end]
              : spanOfExpr(self, file, e);
        // 2684, or a more specific error.
        reportThisNotAssignable(self, actual, expected, at);
      }
      return false;
    }
  }
  let params = sigParamsWithFirst(self, sig, Math.min(args.length, 1));
  const isOpen = params.kind === ListKind.Own;
  const rest = nonArrayRestType(self, listDeref(params));
  const index = rest !== null ? Math.min(parameterCount(self, listDeref(params)) - 1, args.length) : args.length;
  const count = Math.min(args.length, index);
  for (let i = 0; i < count; i++) {
    const arg = args[i];
    const argNode = checkCallArgNode(arg);
    if (hir.exprs[argNode].kind.kind === ExprKindTag.Missing) continue;
    // `getTypeAtPosition(signature, i)`: a cycle through a parameter's type is found here, but not for a
    // parameter after the first argument that fails.
    if (isOpen && !requestsEachParameter(self, listDeref<SigParam>(params))) params = sigParamsUpTo(self, sig, i + 1);
    const expected = paramTypeAskedAt(self, sig, listDeref(params), i);
    if (expected === null) continue;
    let actual: TypeId;
    if (
      arg.kind === CheckCallArgKind.Expr &&
      s.checksArgumentsOnce &&
      !(isOpen && isTypeOfParameterUnassigned(self, listDeref<SigParam>(params), i))
    ) {
      actual = cachedArgTypeForParam(self, file, arg.value, expected);
    } else {
      actual = checkArgument(self, file, arg, expected, null, checkMode);
    }
    // `getRegularTypeOfObjectLiteral`: excess properties aren't checked until all arguments are checked.
    const actual2 =
      (checkMode & CHECK_MODE_SKIP_CONTEXT_SENSITIVE) === CHECK_MODE_SKIP_CONTEXT_SENSITIVE
        ? regularTypeOfObjectLiteral(self, actual)
        : actual;
    if (related(self, actual2, expected, relation)) continue;
    noteParameterTypesResolved(self, sig, listDeref(params), i + 1);
    if (report !== null) {
      const checkNode = effectiveCheckNode(self, file, argNode);
      const errorNode: [FileId, u32, u32] =
        decorator !== null ? [file, decorator.start, decorator.end] : spanOfEffectiveCheckNode(self, file, checkNode);
      const expr: [FileId, ExprId] | null = arg.kind === CheckCallArgKind.Expr ? [file, checkNode] : null;
      const reported = self.reported.length;
      const diagnostics = pinned(new Records<Reported>());
      // `elaborateError` has no case for a `SyntheticExpression` or a `SpreadElement`.
      const isElaborated =
        expr === null &&
        !isOrHasGenericConditional(self, expected) &&
        elaborateDidYouMeanToCallOrConstruct(self, errorNode, actual2, expected, 2345, diagnostics);
      if (!isElaborated) checkTypeAssignableToAndOptionallyElaborate(self, actual2, expected, errorNode, expr, true, 2345, diagnostics);
      report.value = self.reported.length;
      self.reported.add(diagnostics.all());
      const errorSpan = spanOfParenthesizedExpr(self, file, argNode);
      maybeAddMissingAwaitInfo(self, errorSpan, actual2, expected, reported);
    }
    return false;
  }
  noteParameterTypesResolved(self, sig, listDeref(params), args.length);
  if (rest !== null) {
    const actual = spreadArgumentType(self, file, args, index, rest, null, checkMode);
    if (!related(self, actual, rest, relation)) {
      if (report !== null) {
        let at: u32;
        let end: u32;
        if (decorator !== null && index === args.length) {
          at = decorator.atSign;
          end = decorator.end;
        } else if (decorator !== null) {
          at = decorator.start;
          end = decorator.end;
        } else if (args.length - index === 0) {
          at = startInsideParentheses(self, file, e);
          end = endInsideParentheses(self, file, e);
        } else if (args.length - index === 1) {
          const callArg = args[index];
          const checkNode = effectiveCheckNode(self, file, checkCallArgNode(callArg));
          const errorSpan = spanOfEffectiveCheckNode(self, file, checkNode);
          at = errorSpan[1];
          end = errorSpan[2];
        } else {
          const first = args[index];
          const last = args[args.length - 1];
          at = startOf(self, file, checkCallArgNode(first));
          end = endOfExpr(self, file, checkCallArgNode(last));
        }
        const reported = self.reported.length;
        report.value = reported;
        checkAssignableWithEnd(self, file, actual, rest, at, end, EXPR_ID_NONE, 2345);
        maybeAddMissingAwaitInfo(self, [file, at, end], actual, rest, reported);
      }
      return false;
    }
  }
  return true;
}

/**
 * `maybeAddMissingAwaitInfo`. `argumentSpan` is the argument's span. `reported` is the index in `this.reported`
 * of the first diagnostic for it.
 */
function maybeAddMissingAwaitInfo(self: Checker, argumentSpan: [FileId, u32, u32], source: TypeId, target: TypeId, reported: usize): void {
  if (reported === self.reported.length) return;
  const f = (c: Checker, ty: TypeId): TypeId | null => {
    // `getAwaitedTypeOfPromise`
    const promised = thenableValue(c, ty);
    if (promised === null) return null;
    return awaitedOrNone(c, promised);
  };
  if (f(self, target) !== null) return;
  const f2 = (c: Checker, ty: TypeId): TypeId | null => {
    const promised = thenableValue(c, ty);
    if (promised === null) return null;
    return awaitedOrNone(c, promised);
  };
  const awaited = f2(self, source);
  if (awaited === null) return;
  if (isAssignable(self, awaited, target)) self.reported.room[reported].addRelatedInfo(Reported.bare(argumentSpan, 2773));
}

/** `getEffectiveCheckNode`: `e` with enclosing `satisfies` stripped. (Parentheses aren't stored.) */
export function effectiveCheckNode(self: Checker, file: FileId, e: ExprId): ExprId {
  for (;;) {
    const kind = checkerHir(self, file).exprs[e].kind;
    if (kind.kind !== ExprKindTag.Satisfies) break;
    e = kind.expr;
  }
  return e;
}

/** The span of `getErrorNodeForCallNode`. */
function errorRangeOfCallNode(self: Checker, file: FileId, e: ExprId, node: CallLike): [u32, u32] {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (node.kind === CallLikeKind.Decorator) {
    const decoratorSpan = decoratorPosition(self, file, e);
    return [decoratorSpan.atSign, decoratorSpan.end];
  }
  if (node.kind === CallLikeKind.Call && kind.kind === ExprKindTag.Call) {
    const c = node.value;
    const callee = hir.calls[c].callee;
    const exprKind = fileInCheckedKind(hir, callee);
    if (exprKind.kind === ExprKindTag.Dot && !isParenthesized(hir, callee))
      return [fileInNamePos(hir, callee), endOfNameAt(self, file, fileInNamePos(hir, callee))];
    return [errorStartOf(self, file, callee), errorEndOf(self, file, callee)];
  }
  return [startInsideParentheses(self, file, e), endInsideParentheses(self, file, e)];
}

/** The counts `getArgumentArityError` computes over `sigs`, for a call with `actual` arguments. */
function argumentCounts(self: Checker, sigs: Lasting<SigId[]>, actual: usize): ArgumentCounts {
  const counts = pinned(
    new ArgumentCounts(/* least */ USIZE_MAX, /* most */ 0, /* mostBelow */ 0, /* leastAbove */ USIZE_MAX, /* hasRest */ false),
  );
  for (const sig of sigs) {
    const params = sigParamsWithFirst(self, sig, 0);
    const from = minArgumentCountFor(self, sig, listDeref(params));
    const to = parameterCount(self, listDeref(params));
    counts.least = Math.min(counts.least, from);
    counts.most = Math.max(counts.most, to);
    if (from < actual) counts.mostBelow = Math.max(counts.mostBelow, from);
    if (actual < to) counts.leastAbove = Math.min(counts.leastAbove, to);
    const more = hasEffectiveRestParameter(self, listDeref(params));
    counts.hasRest ||= more;
  }
  return counts.moved();
}

/**
 * `getArgumentArityError`: the parameter of `closestSignature` that corresponds to the first omitted argument.
 * `actual` is the number of arguments.
 */
function parameterWithoutArgument(checker: Checker, sigs: Lasting<SigId[]>, actual: usize): Records<Reported> {
  let closest: [usize, SigId] | null = null;
  for (const sig of sigs) {
    const params = sigParamsWithFirst(checker, sig, 0);
    const least = minArgumentCountFor(checker, sig, listDeref(params));
    if (closest === null || least < closest[0]) closest = [least, sig];
  }
  if (closest === null) return new Records<Reported>();
  const sig = closest[1];
  const declared = declaredSig(checker, sig);
  const decl = sigDecl(checker, declared);
  if (decl === null) return new Records<Reported>();
  const [file, func] = decl;
  const hir = checkerHir(checker, file);
  // `params` doesn't include a `this` parameter. A signature synthesized for a union may have one even if its
  // declaration doesn't.
  const declaresThis = typeNodeIdIsSome(hir.fns[func].thisTy_2(hir));
  const sig2 = checkerTypes(checker).sig(sig);
  const hasThis = sig2.kind === SigDataKind.Synth ? sig2.value.this_ !== null : declaresThis;
  const x2 = actual + bitOf(hasThis);
  const y = bitOf(declaresThis);
  let paramId: ParamId | null;
  if (x2 >= y) {
    const index = x2 - y;
    const self = hir.fns[func].params;
    const end = (self.start + self.len) >>> 0;
    const self2 = hir.fns[func].params;
    const fromStart = self2.start;
    const end2 = (self2.start + self2.len) >>> 0;
    const from2 = fromStart + index;
    paramId = from2 < end2 ? paramIdFrom(from2) : null;
  } else {
    paramId = null;
  }
  if (paramId === null) return new Records<Reported>();
  const kind = hir.pats[hir.params[paramId].pat].kind;
  let code: u32;
  let args: Pinned<Vec<Pinned<Buf>>>;
  switch (kind.kind) {
    case PatKindTag.Object:
    case PatKindTag.Array:
      code = 6211;
      args = new Vec<Pinned<Buf>>();
      break;
    case PatKindTag.Ident: {
      const name = kind.value;
      if ((hir.params[paramId].flags & FLAGS_REST) !== 0) {
        code = 6236;
        args = vecOf([atomText(checker, name)]);
        break;
      }
      const name2 = kind.value;
      code = 6210;
      args = vecOf([atomText(checker, name2)]);
      break;
    }
    case PatKindTag.Missing:
      code = 6210;
      args = vecOf([new Buf()]);
      break;
  }
  const start = hir.params[paramId].pos;
  // The default library's source text isn't stored.
  const end = cowDeref_U8s(hir.text).length === 0 ? start : endOfParam(checker, file, paramId);
  return recordsOver<Reported>(recordsOf([Reported.new([file, start, end], code, sinkHeld(args))]));
}

/** `getArgumentArityError`: 2554 2555 2556 2575 2794 2810, and 1278 1279 for a decorator. `head` is `headMessage`. */
function reportArgumentArity(self: Checker, s: Pinned<CallState>, sigs: Lasting<SigId[]>, head: u32 | null): void {
  const { file, call: e, node } = s;
  const args = s.args;
  const spread = args.find(item => argIsSpread(item)) ?? null;
  if (spread !== null) {
    const start = startOf(self, file, checkCallArgNode(spread));
    errorAt(self, [file, start, endOfExpr(self, file, checkCallArgNode(spread))], 2556, []);
    return;
  }
  const counts = pinned(argumentCounts(self, sigs, args.length));
  const expected = pinned(counts.expected());
  const { least, most, mostBelow, leastAbove, hasRest } = counts;
  const decorator = node.kind === CallLikeKind.Decorator ? decoratorPosition(self, file, e) : null;
  let code: u32;
  if (decorator !== null) {
    if (hasRest) code = 1279;
    else code = 1278;
  } else if (hasRest) {
    code = 2555;
  } else {
    const holds =
      least === 1 &&
      most === 1 &&
      args.length === 0 &&
      holdsFor(node, callLike => callLike.kind === CallLikeKind.Call && isPromiseResolveArityError(self, file, e, callLike.value));
    if (holds) {
      // In JavaScript there's no type argument to put `void` in.
      if (checkerHir(self, file).isJs) code = 2810;
      else code = 2794;
    } else {
      code = 2554;
    }
  }
  const actual = pinned(numberText(args.length));
  const errorRange = errorRangeOfCallNode(self, file, e, node);
  let bufs: [[u32, u32], u32, Pinned<Vec<Pinned<Buf>>>];
  if (least < args.length && args.length < most) {
    const either = pinned(vecOf<Pinned<Buf>>([actual, numberText(mostBelow), numberText(leastAbove)]));
    bufs = [errorRange, 2575, either];
  } else if (args.length < least || most >= args.length) {
    bufs = [errorRange, code, vecOf<Pinned<Buf>>([expected, actual])];
  } else if (decorator !== null) {
    bufs = [[decorator.start, decorator.end], code, vecOf<Pinned<Buf>>([expected, actual])];
  } else {
    const start = startOf(self, file, checkCallArgNode(args[most]));
    const end = endOfExpr(self, file, checkCallArgNode(args[args.length - 1]));
    bufs = [[start, end], code, vecOf<Pinned<Buf>>([expected, actual])];
  }
  const start = bufs[0][0];
  const end = bufs[0][1];
  const [, bufsCode, counted] = bufs;
  let diagnostic: Pinned<Reported> = Reported.new([file, start, end], bufsCode, sinkHeld(counted));
  if (head !== null) diagnostic = newDiagnosticChain(self, diagnostic, NOWHERE, head, []);
  if (args.length < least && bufsCode !== 2810) diagnostic.relatedInformation.become(parameterWithoutArgument(self, sigs, args.length));
  addDiagnostic(self, diagnostic);
}

/**
 * `isPromiseResolveArityError`: the callee is the `resolve` of `new Promise((resolve) => ...)`. Not if `resolve`,
 * the function or `Promise` is parenthesized, because parentheses are nodes.
 */
function isPromiseResolveArityError(self: Checker, file: FileId, e: ExprId, c: CallId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const callee = hir.calls[c].callee;
  const kind = hir.exprs[callee].kind;
  if (kind.kind !== ExprKindTag.Ident) return false;
  const name = kind.value;
  if (hir.exprs[e].kind.kind !== ExprKindTag.Call || isParenthesized(hir, callee)) return false;
  const symbol = symbolOfIdentifier(self, file, callee, name);
  if (symbol === null) return false;
  const valueDeclaration = files.valueDeclaration(symbol);
  if (!(valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Param)) return false;
  const pat = getValueOfDecl(valueDeclaration[1]);
  const item = bound.patParent[pat];
  if (item.kind !== PatParentKind.Param) return false;
  const p = item.value;
  const owner = bound.fns[bound.paramFn[p]].owner;
  if (owner.kind !== FnOwnerKind.Expr) return false;
  const function_ = owner.value;
  const parentOfExpr = bound.parentOfExpr(function_);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const kind2 = hir.exprs[parent].kind;
  if (kind2.kind !== ExprKindTag.New) return false;
  const outer = kind2.value;
  const constructor_ = hir.calls[outer].callee;
  const kind3 = hir.exprs[constructor_].kind;
  if (kind3.kind !== ExprKindTag.Ident) return false;
  const constructorName = kind3.value;
  if (isParenthesized(hir, function_) || isParenthesized(hir, constructor_)) return false;
  // `getGlobalPromiseConstructorSymbolOrNil`
  const globalPromiseSymbol = files.global(KNOWN_Promise, SYM_FLAGS_VALUE);
  if (globalPromiseSymbol === null) return false;
  const sym = symbolOfIdentifier(self, file, constructor_, constructorName);
  return sym === null || globalPromiseSymbol === null ? sym === null && globalPromiseSymbol === null : sym.equals(globalPromiseSymbol);
}

/** `typeArgumentList.Loc.End()`: a trailing comma is part of the list. */
export function endOfTypeArgumentList(self: Checker, file: FileId, typeArgs: IdList<TypeNodeId>): u32 {
  const end = endOfTypeArgs(self, file, typeArgs);
  const next = skipTriviaFrom(self, file, end);
  const all = cowDeref_U8s(checkerHir(self, file).text);
  if (next < all.length && all[next] === ch(",")) return (next + 1) >>> 0;
  return end;
}

/** `getTypeArgumentArityError`: 2558 2743 */
function reportTypeArgumentArity(self: Checker, file: FileId, typeArgs: IdList<TypeNodeId>, sigs: Lasting<SigId[]>): void {
  const hir = checkerHir(self, file);
  const range = typeArgs.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return;
  const first = typeNodeIdFrom(ids[rangeFrom]);
  const actual = typeArgs.len;
  let code: u32 = 2558;
  const counts = pinned(new Vec<Pinned<Buf>>());
  if (sigs.length > 1) {
    let below: boolean = false;
    let above: boolean = false;
    // `belowArgCount`, `aboveArgCount`
    let mostBelow: usize = 0;
    let leastAbove: usize = USIZE_MAX;
    for (const sig of sigs) {
      const typeParams = sigTypeParams(self, sig);
      const least = minTypeArgumentCount(self, listDeref<TypeId>(typeParams));
      if (least > actual) {
        above = true;
        leastAbove = Math.min(leastAbove, least);
      } else if (listDeref<TypeId>(typeParams).length < actual) {
        below = true;
        mostBelow = Math.max(mostBelow, listDeref<TypeId>(typeParams).length);
      }
    }
    if (below && above) {
      code = 2743;
      counts.push(numberText(actual));
      counts.push(numberText(mostBelow));
      counts.push(numberText(leastAbove));
    } else {
      const expected = below ? mostBelow : leastAbove;
      counts.push(numberText(expected));
      counts.push(numberText(actual));
    }
  } else if (sigs.length === 1) {
    const sig = sigs[0];
    const typeParams = sigTypeParams(self, sig);
    const least = minTypeArgumentCount(self, listDeref<TypeId>(typeParams));
    const most = listDeref<TypeId>(typeParams).length;
    let buf: Pinned<Buf>;
    if (least < most) {
      const buffer = pinned(numberText(least));
      const buffer2 = pinned(numberText(most));
      buf = concat(buffer.bytes(), letters("-"), buffer2.bytes());
    } else {
      buf = numberText(least);
    }
    counts.push(buf);
    counts.push(numberText(actual));
  }
  const end = endOfTypeArgumentList(self, file, typeArgs);
  addDiagnostic(self, Reported.new([file, startOfType(hir, first), end], code, sinkHeld(counts)));
}

/**
 * `IsLineBreak(rune(text[SkipTriviaEx(text, at, StopAfterLineBreak) - 1]))`: it looks at one byte, so U+2028 and
 * U+2029, which are skipped as white space, don't count.
 */
function lineBreaksAfter(text: Bytes, at: usize): boolean {
  "use inline";
  const end = skipTriviaEx(text, at, true);
  if (end > 0 && (text[end - 1] === 10 || text[end - 1] === 13)) return true;
  return false;
}
