"use on demand";
"use among threads";
import { holdsFor } from "../../../rust/core.ts";
import { allFrom, anyFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, subarray, u64, wrapU64 } from "dough";
import {
  GET_INDEX_TYPE_EX_TABLE,
  aliasTargetSymbol,
  awaitedArgument,
  awaitedNoAlias,
  checkAwaitedType,
  checkerUnion,
  checkerWidened,
  classSym,
  intersection,
  isArrayLike,
  isConstContext,
  isObjectLiteralType,
  iteratedTypeOfSpread,
  iterationTypes,
  literalTypeFromPropertyName,
  mapType,
  maybeTypeOfKind,
  mergedSymbolOfProperty,
  resolveSymbol,
  returnTypeOfFn,
  siblingAccessor,
  typeOfExpr,
  typeOfPat,
  typeOfSymbol,
  widenLiteralForContext,
  widenedForDeclaration,
} from "../../ahead.ts";
import { elemFlagssEq } from "../../common/answers.ts";
import { ThrownU32 } from "../../common/records.ts";
import "../../model/rustc-hash.ts";
import { ATOM_NONE, KNOWN_then, atomIsNone, empty, next, prototype, sym_async_iterator } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_PROPERTY,
  type SymFlags,
  assignmentDeclarationKind,
  equalsDecl,
  getValueOfDecl,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { aliasSymbolOfType } from "./alias.ts";
import { moduleOptions, reportsNullChecks } from "./aot/compiled-file.ts";
import { checkExpressionWithContextualType, singleCallSignature, withOuterTypeArguments } from "./call.ts";
import { isBindingPatternInAmbientOrTypeNode, isNeverChecked } from "./check-source-file.ts";
import {
  apparentTypeOfContextualType,
  contextImpliedByPattern,
  contextualParamType,
  patternOfType,
  popContextualType,
  pushContextualType,
} from "./context.ts";
import {
  constraintOfTypeParam,
  declaredType,
  fillSigTypeArgsAs,
  fillTypeArgsAs,
  getIntendedTypeFromJsdocTypeReference,
  resolveImportType,
  resolveTypeReferenceName,
  returnTypeOfFullSignature,
  sigReturn,
  sigTypeParams,
  typeFromNode,
  typeParamsOfSymbol,
  typesFromNodes,
} from "./decl.ts";
import { exactOptionalHeadMessage, spanOfExpr, spanOfParenthesizedExpr, startInsideParentheses, startOf } from "./errors.ts";
import { effectiveCheckNode, minTypeArgumentCount } from "./errors-call.ts";
import { isUnwrappedReturnTypeUndefinedVoidOrAny } from "./errors-flow.ts";
import { contextualParamTypeAtCheck } from "./errors-iteration.ts";
import { getBestMatchIndexedAccessTypeOrUndefined, isOrHasGenericConditional } from "./errors-jsx.ts";
import { invalidReferenceCode } from "./errors-operators.ts";
import { restElementTypeNode, startOfType } from "./errors-type-nodes.ts";
import { NOWHERE, addLines, sourceText } from "./explain.ts";
import {
  type RelationDiagnostic,
  checkTypeAssignableTo,
  checkTypeAssignableToEx,
  checkTypeComparableTo,
  propertiesOfType,
  relationDiagnostic,
  relationErrorWithoutElaboration,
  reportDiagnostic,
  tryIsTypeRelatedTo,
} from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_FORCE_TUPLE,
  FlowTypeSkip,
  baseOfLiteral,
  beginComparison,
  checkerBound,
  checkerFlags,
  checkerHir,
  containsMissingType,
  data,
  endComparison,
  exprsByKind,
  isAnonymousObjectType,
  isAny,
  isArrayOrTuple,
  isErrorType,
  isTuple,
  isTypeVariable,
  isUnion,
  isUnit,
  nonCacheableMark,
  numberLiteral,
  optional,
  optionalProperty,
  parts as check_Parts,
  promiseOf,
  regular,
  removeMissingType,
  typeParam,
} from "./index.ts";
import { instantiate, mapperFrom } from "./instantiate.ts";
import { isTupleLike as jsxIsTupleLike } from "./jsx.ts";
import { indexedAccessIfAny, keyof, mappedModifiersSource, templateType } from "./mapped.ts";
import { Relation, findMatchingDiscriminantType, isAssignable, isComparable, propertyInType, related as relateRelated } from "./relate.ts";
import { expectedProperty, firstDeclarationOfTypeSymbol } from "./related-expected.ts";
import {
  actualTypeVariable,
  apparentType,
  baseConstructorTypeOfClass,
  baseTypes,
  checkerHasThisType,
  checkerMembers,
  declaredMemberName,
  getPropertyOfType,
  isSymbolOrSymbolForCall,
  memberName,
  numberName,
  outerMapperOfSig,
  propRef,
  propertyNameOfType,
  regularTypeOfObjectLiteral,
  signatures,
  structured,
  substitutionType,
  symbolOfMember,
  typeOfProperty,
  typeOfPropertyOfType,
  uniqueSymbolOfVariable,
} from "./shape.ts";
import { type Arg, ArgKind, Reported, addDiagnostic, errorAt, newDiagnostic } from "./sink.ts";
import {
  Spans,
  endInsideParentheses,
  endOfExpr,
  endOfMemberName,
  endOfParam,
  endOfPat,
  endOfPropName,
  endOfTypeNodeFrom,
  errorRangeOfFn,
  skipTriviaBack,
} from "./spans.ts";
import {
  BinOp,
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ACCESSOR,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type JsDocTypeOwner,
  JsDocTypeOwnerKind,
  type MappedId,
  type MemberId,
  MemberKind,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TupleElem,
  TupleMemberType,
  type TypeNodeId,
  TypeNodeKindTag,
  type VarDeclId,
  VarKind,
  equalsPropKey,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInIdAt,
  fileInIsInJsdoc,
  fnIdIsNone,
  fnIdIsSome,
  isParenthesized,
  memberIdFrom,
  paramIdFrom,
  parenthesesAround,
  patElemIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type FileInInArena, Kind, type Node, NodeDataKind, exprIdToNode, typeNodeIdToNode } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import {
  INDEX,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NEVER,
  PRIMITIVE,
  PROP_FLAGS_OPTIONAL,
  PropSourceKind,
  type SigId,
  TYPE_ID_ERROR,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_UNDEFINED,
  TypeDataKind,
  type TypeId,
  UNDEFINED,
  typeIdIsNever,
  typeIdIsUndefined,
} from "../types.ts";
import { type List, listDeref } from "../util.ts";

/**
 * `getImpliedConstraint`: reduces `[X] extends [Y]` to `X extends Y`, repeatedly. In tsgo's AST an element with a
 * name, a `?` or a `...` isn't a tuple type node, and neither is a `ParenthesizedType`, so unwrapping stops there. A
 * plain type node is returned as an element without any of those. `conditional` is the node that `check` and `extends`
 * are parts of.
 */
function unwrapUnaryTuples(
  hir: Pinned<FileInInArena>,
  conditional: TypeNodeId,
  check_: TypeNodeId,
  extends_: TypeNodeId,
): [TupleElem, TupleElem] {
  // True if `elem`, a part of `parent`, is just a type node.
  const check = new TupleElem(
    /* ty */ check_,
    /* written */ check_,
    TupleMemberType.Plain,
    /* name */ ATOM_NONE,
    /* optional */ false,
    /* rest */ false,
    /* hasDots */ false,
    /* start */ hir.types[check_].pos,
    hir.types[check_].end,
  );
  const extends2 = new TupleElem(
    /* ty */ extends_,
    /* written */ extends_,
    TupleMemberType.Plain,
    /* name */ ATOM_NONE,
    /* optional */ false,
    /* rest */ false,
    /* hasDots */ false,
    /* start */ hir.types[extends_].pos,
    hir.types[extends_].end,
  );
  let elem = check;
  let extends3 = extends2;
  let parentOfCheck: TypeNodeId = conditional;
  let parentOfExtends: TypeNodeId = conditional;
  for (;;) {
    if (!(typeNodeIdIsSome(elem.ty) && atomIsNone(elem.name) && !elem.optional && !elem.rest)) break;
    const self = Spans.of(hir);
    const floor = hir.types[parentOfCheck].pos;
    let at = hir.types[elem.ty].pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(self.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = self.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    const self22 = Spans.of(hir);
    const floor3 = hir.types[parentOfCheck].pos;
    let at3: usize = hir.types[elem.ty].pos;
    const next3 = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(self22.text, at3);
        if (end === 0 || end <= floor3) return null;
        at3 = end - 1;
        const c = self22.text[at3];
        if (c === ch("(")) return at3;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    let found: usize | null = null;
    for (let item = next3(); item !== null; item = next3()) {
      found = item;
      break;
    }
    if (found !== null) break;
    if (!(typeNodeIdIsSome(extends3.ty) && atomIsNone(extends3.name) && !extends3.optional && !extends3.rest)) break;
    const self2 = Spans.of(hir);
    const floor2 = hir.types[parentOfExtends].pos;
    let at2 = hir.types[extends3.ty].pos;
    const next2 = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(self2.text, at2);
        if (end === 0 || end <= floor2) return null;
        at2 = end - 1;
        const c = self2.text[at2];
        if (c === ch("(")) return at2;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    const self23 = Spans.of(hir);
    const floor4 = hir.types[parentOfExtends].pos;
    let at4: usize = hir.types[extends3.ty].pos;
    const next4 = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(self23.text, at4);
        if (end === 0 || end <= floor4) return null;
        at4 = end - 1;
        const c = self23.text[at4];
        if (c === ch("(")) return at4;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    let found2: usize | null = null;
    for (let item = next4(); item !== null; item = next4()) {
      found2 = item;
      break;
    }
    if (found2 !== null) break;
    const kind = hir.types[elem.ty].kind;
    const kind2 = hir.types[extends3.ty].kind;
    if (!(kind.kind === TypeNodeKindTag.Tuple && kind2.kind === TypeNodeKindTag.Tuple)) break;
    const a = kind.value;
    const b = kind2.value;
    if (a.len !== 1) break;
    if (b.len !== 1) break;
    parentOfCheck = elem.ty;
    parentOfExtends = extends3.ty;
    const id = a.at(0);
    const list = hir.tupleElems;
    elem = (list !== null ? list.all() : [])[id];
    const id2 = b.at(0);
    const tupleElems = hir.tupleElems;
    extends3 = (tupleElems !== null ? tupleElems.all() : [])[id2];
  }
  return [elem, extends3];
}

/**
 * `inReturnStatement` of `checkReturnExpression`: its `node` is a `return` statement, not a function's expression
 * body.
 */
const enum InReturnStatement {
  No,
  Yes,
}

/** `inConditionalExpression` of `checkReturnExpression` */
const enum InConditionalExpression {
  No,
  Yes,
}

export function checkAssignments(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  checkLiteralsAgainstPatterns(self, file);
  // `checkExportAssignment`: the exported expression is checked against the type of its `@type` tag.
  const list = hir.jsdocTypes;
  const all: Lasting<[JsDocTypeOwner, u32][]> = list !== null ? list.all() : [];
  for (const [owner, node] of all) {
    if (owner.kind !== JsDocTypeOwnerKind.Export) continue;
    const s = owner.value;
    const kind = hir.stmts[s].kind;
    if (!(kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign)) continue;
    const e = kind.value;
    if (exprIdIsNone(e) || bound.isUnchecked(e)) continue;
    const target = typeFromNode(self, file, node);
    checkInitializer(self, file, e, target, spanOfParenthesizedExpr(self, file, e));
  }
}

/**
 * The comparison in `checkAssignmentOperator` for `assignment`, which is `target = value`. The reference check is
 * in `checkPlainAssignment`. `rightType` is `checkExpression(right)`, if the caller has it.
 */
export function checkPlainAssignmentOperator(self: Checker, file: FileId, assignment: ExprId, rightType: TypeId | null): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.exprs[assignment].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return;
  const { target, value } = kind;
  if (bound.isUnchecked(assignment)) return;
  // `checkReferenceExpression`: only the invalid target is reported.
  if (invalidReferenceCode(hir, target, 2364, 2779) !== null) return;
  if (isAssignmentElementWithInitializer(self, file, assignment)) return;
  // `{ a = 1 }` that isn't an assignment target (1312): `checkObjectLiteral` checks the initializer but not the
  // name.
  const parent = bound.parentOfExpr(assignment);
  if (parent.kind === ParentKind.Prop && hir.props[parent.value].kind === PropKind.Shorthand) return;
  // `checkExpression(left)`: an invalid assignment target has the error type, and anything is assignable to that.
  const left = typeOfExpr(self, file, target);
  if (isErrorType(self, left)) return;
  const source = rightType ?? typeOfExpr(self, file, value);
  // `undefined` assigned to a CommonJS export with more than one declaration isn't checked. The declarations
  // counted are those of the symbol the left side resolves to.
  if (typeIdIsUndefined(source)) {
    const declarationKind = assignmentDeclarationKind(hir, assignment);
    if (declarationKind.kind === JsDeclarationKindTag.ExportsProperty) {
      const name = declarationKind.value;
      const kind = fileInCheckedKind(hir, target);
      if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
        const object = typeOfExpr(self, file, kind.obj);
        const object2 = apparentType(self, object);
        const ref = propRef(self, object2, name);
        if (ref !== null) {
          const prop = ref[0];
          const source = prop.source;
          if (source.kind === PropSourceKind.Symbol) {
            const sym = source.value;
            if (listDeref<[FileId, Decl]>(self.files.declsOf(sym)).length > 1) return;
          }
        }
      }
    }
  }
  const head = exactOptionalHeadMessage(self, file, target, source);
  checkAssignableWithEnd(self, file, source, left, startOf(self, file, target), endOfExpr(self, file, target), value, head ?? 2322);
}

/**
 * True if `checkDestructuringAssignment` treats the assignment `e` as a target with a default, as in `[a = 1] =
 * x`: `e`, as written, is an element or a property value of an assignment pattern. It's checked with the pattern.
 */
export function isAssignmentElementWithInitializer(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let node: ExprId = e;
  for (;;) {
    // When parenthesized, it's an expression like any other: `checkReferenceAssignment`.
    if (isParenthesized(hir, node)) return false;
    const isPattern = node !== e;
    const parentOfExpr = bound.parentOfExpr(node);
    let exprId: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          const kind = hir.exprs[parent].kind;
          switch (kind.kind) {
            case ExprKindTag.Array:
              exprId = parent;
              break;
            case ExprKindTag.Spread:
              if (isPattern) {
                const parentOfExpr = bound.parentOfExpr(parent);
                if (
                  parentOfExpr.kind === ParentKind.Expr &&
                  exprIdIsSome(parentOfExpr.value) &&
                  hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Array
                ) {
                  exprId = parentOfExpr.value;
                } else {
                  return false;
                }
                break;
              }
              return false;
            case ExprKindTag.Assign:
              if (kind.op === 255) {
                const target = kind.target;
                if (isPattern) return target === node;
              }
              return false;
            default:
              return false;
          }
          break;
        }
        return false;
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        const kind = hir.props[p].kind;
        if (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Spread) {
          const literal = bound.propOwner[p];
          if (exprIdIsNone(literal) || hir.exprs[literal].kind.kind !== ExprKindTag.Object) return false;
          exprId = literal;
          break;
        }
        return false;
      }
      case ParentKind.Stmt: {
        const head = parentOfExpr.value;
        if (isPattern && stmtIdIsSome(head)) {
          // `checkForOfStatement`
          const parentOfStmt = bound.parentOfStmt(head);
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const owner = parentOfStmt.value;
            if (stmtIdIsSome(owner)) {
              const kind = hir.stmts[owner].kind;
              if (kind.kind === StmtKindTag.ForOf && kind.left === head) return true;
            }
          }
          return false;
        }
        return false;
      }
      default:
        return false;
    }
    node = exprId;
  }
}

/** `c.checkTypeAssignableToAndOptionallyElaborate(c.checkExpressionCached(initializer), t, node, initializer, nil, nil)` */
function checkInitializer(self: Checker, file: FileId, initializer: ExprId, t: TypeId, node: [FileId, u32, u32]): void {
  "use inline";
  const source = typeOfExpr(self, file, initializer);
  const expr: [FileId, ExprId] | null = [file, initializer];
  checkTypeAssignableToAndOptionallyElaborate(self, source, t, node, expr, false, null, null);
}

/**
 * `checkVariableLikeDeclaration` for a variable, starting at "validate the initializer". `typeOfName` is what
 * `getTypeOfSymbol` returned. `links.resolvedType` may be another type, if a loop's back edge led here again and assigned
 * it from what the loop had collected until then.
 */
export function checkVariableInitializer(self: Checker, file: FileId, d: VarDeclId, typeOfName: TypeId | null): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const strict = self.p.files.options.strictNullChecks;
  const decl = hir.varDecls[d];
  if (typeNodeIdIsNone(decl.ty) && exprIdIsSome(decl.init) && stmtIdIsSome(bound.varStmt[d])) {
    const kind = hir.pats[decl.pat].kind;
    if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) checkLiteralsExpectedByPattern(self, file, decl.init);
  }
  const stmt = bound.varStmt[d];
  if (exprIdIsNone(decl.init) || stmtIdIsNone(stmt)) return;
  // `checkDeclarationInitializer`: if `getQuickTypeOfExpression` answers for the initializer from a signature,
  // the name's type may differ from the widened type of the cached initializer.
  const kind = hir.pats[decl.pat].kind;
  const isQuickTypeOfSignature =
    kind.kind === PatKindTag.Ident &&
    holdsFor(
      hir.exprs[decl.init].kind,
      kind => kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.Await,
    );
  // FOR SPEED: without an annotation the variable's type is the widened type of the initializer, except in a
  // `for`-`of`, where it's the element type.
  if (typeNodeIdIsNone(decl.ty) && !isQuickTypeOfSignature) {
    const parentOfStmt = bound.parentOfStmt(stmt);
    if (parentOfStmt.kind !== ParentKind.Stmt) return;
    const p = parentOfStmt.value;
    if (!stmtIdIsSome(p)) return;
    const kind = hir.stmts[p].kind;
    if (kind.kind !== StmtKindTag.ForOf || kind.left !== stmt) return;
  }
  // The only requirement on such a pattern's initializer is that it isn't nullish.
  if (strict && isPatternWithoutNames(hir, decl.pat)) return;
  if (isBindingPatternInAmbientOrTypeNode(self, file, decl.pat)) return;
  const target = typeOfName ?? typeOfPat(self, file, decl.pat);
  const target2 = self.convertAutoToAny(target);
  const source = typeOfExpr(self, file, decl.init);
  // `getESSymbolLikeTypeForNode`, `isValidESSymbolDeclaration`: for a `const` with an identifier name, in its own
  // statement.
  const kind2 = hir.pats[decl.pat].kind;
  let source2: TypeId;
  done: {
    if (kind2.kind === PatKindTag.Ident) {
      const name = kind2.value;
      if (decl.kind === VarKind.Const && hir.stmts[stmt].kind.kind === StmtKindTag.Var) {
        const parentOfStmt = bound.parentOfStmt(stmt);
        let holds: boolean = false;
        if (parentOfStmt.kind === ParentKind.Stmt) {
          const p = parentOfStmt.value;
          if (stmtIdIsSome(p)) {
            const kind = hir.stmts[p].kind;
            if (kind.kind === StmtKindTag.For && kind.init === stmt) holds = true;
          }
        }
        if (!holds && isSymbolOrSymbolForCall(self, file, decl.init)) {
          source2 = uniqueSymbolOfVariable(self, file, decl.pat, name);
          break done;
        }
      }
    }
    source2 = source;
  }
  const at = hir.pats[decl.pat].pos;
  const fileAt = endOfPat(self, file, decl.pat);
  checkTypeAssignableToAndOptionallyElaborate(self, source2, target2, [file, at, fileAt], [file, decl.init], false, null, null);
}

/** Same as `checkVariableInitializer`, for a parameter. */
export function checkParameterInitializer(self: Checker, file: FileId, p: ParamId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const strict = self.p.files.options.strictNullChecks;
  const param = hir.params[p];
  if (exprIdIsNone(param.default_) || fnIdIsNone(bound.paramFn[p])) return;
  // `checkVariableLikeDeclaration`: in a function without a body a default is an error, and nothing else is
  // reported for it.
  if (hir.fns[bound.paramFn[p]].body.kind === FnBodyKind.None) return;
  if (typeNodeIdIsNone(param.ty)) {
    const kind = hir.pats[param.pat].kind;
    if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) checkLiteralsExpectedByPattern(self, file, param.default_);
  }
  if ((strict && isPatternWithoutNames(hir, param.pat)) || isBindingPatternInAmbientOrTypeNode(self, file, param.pat)) return;
  const target = paramDefaultTarget(self, file, p);
  const at = Math.min(param.pos, hir.pats[param.pat].pos);
  const at2 = endOfParam(self, file, p);
  checkInitializer(self, file, param.default_, target, [file, at, at2]);
}

/**
 * Same as `checkVariableInitializer`, for a binding element: `pat` with its `default`, which is checked against
 * the element's type in the destructured type.
 */
export function checkBindingElementInitializer(self: Checker, file: FileId, pat: PatId, default_: ExprId, typeOfName: TypeId | null): void {
  if (exprIdIsNone(default_) || isInParameterWithoutBody(self, file, pat)) return;
  const hir = checkerHir(self, file);
  // The default of an element that's itself a pattern.
  const kind = hir.pats[pat].kind;
  if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) {
    const isWholeImplied = isInitializerExpectedByPattern(self, file, pat);
    checkLiteralsExpectedByPattern(self, file, default_);
    // `getTypeFromBindingElement`: for the type implied by the whole pattern, the default is checked with the
    // type implied by its own pattern as its contextual type.
    if (isWholeImplied) {
      const implied = contextImpliedByPattern(self, file, pat);
      if (implied !== null) {
        pushContextualType(self, file, default_, implied, false);
        checkLiteralsExpectedByPattern(self, file, default_);
        popContextualType(self);
      }
    }
  }
  const strict = self.p.files.options.strictNullChecks;
  if (isBindingPatternInAmbientOrTypeNode(self, file, pat)) return;
  if (exprIdIsSome(default_) && hir.pats[pat].kind.kind !== PatKindTag.Missing && !(strict && isPatternWithoutNames(hir, pat))) {
    const target = typeOfName ?? typeOfPat(self, file, pat);
    checkInitializer(self, file, default_, target, [file, hir.pats[pat].pos, endOfPat(self, file, pat)]);
  }
}

/** Same as `checkVariableInitializer`, for a class property. */
export function checkPropertyInitializer(self: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(self, file);
  const strict = self.p.files.options.strictNullChecks;
  const member = hir.members[m];
  if (member.kind !== MemberKind.Property || exprIdIsNone(member.init)) return;
  // `bindClassLikeDeclaration`: a static `prototype` is a declaration of the class's `prototype` symbol, whose
  // type is `getTypeOfPrototypeProperty` whatever the annotation.
  if (
    (member.flags & FLAGS_STATIC) !== 0 &&
    (member.flags & FLAGS_ACCESSOR) === 0 &&
    equalsPropKey(member.key, { kind: PropKeyKind.Name, value: prototype })
  ) {
    const x = checkerBound(self, file).memberOwner[m];
    if (x.kind === MemberOwnerKind.Class) {
      const c = x.value;
      const symbol = symbolOfMember(self, file, m);
      const own: [FileId, Decl] | null = [file, { kind: DeclKind.Member, value: m }];
      const class_ = classSym(self, file, c);
      const constructor_ = typeOfSymbol(self, class_);
      const valueDeclaration = self.files.valueDeclaration(symbol);
      if (
        valueDeclaration === null || own === null
          ? valueDeclaration === null && own === null
          : valueDeclaration[0] === own[0] && equalsDecl(valueDeclaration[1], own[1])
      ) {
        const target = typeOfProperty(self, constructor_, prototype);
        if (target !== null) {
          const at = member.namePos;
          const at2 = endOfMemberName(self, file, m);
          checkInitializer(self, file, member.init, target, [file, at, at2]);
        }
      }
      return;
    }
  }
  // The initializer of `symbol.ValueDeclaration` is compared with `getTypeOfSymbol`, which is
  // `getTypeOfAccessors` for a property that shares its symbol with accessors.
  if (symbolIdIsSome(checkerBound(self, file).memberSymbol[m])) {
    const symbol = symbolOfMember(self, file, m);
    const key = member.key;
    const target: TypeId | null =
      key.kind === PropKeyKind.Computed
        ? typeSharedWithLateAccessors(self, file, m, symbol)
        : isSharedWithAccessors(self, file, m, symbol)
          ? typeOfSymbol(self, symbol)
          : null;
    if (target !== null) {
      const at = member.namePos;
      const at2 = endOfMemberName(self, file, m);
      checkInitializer(self, file, member.init, target, [file, at, at2]);
      return;
    }
  }
  if (typeNodeIdIsNone(member.ty)) return;
  const declared = typeFromNode(self, file, member.ty);
  // `getTypeOfSymbol`: `addOptionalityEx(declaredType, isProperty, isOptional)`, which isn't the annotated type.
  // `getTypeOfAccessors` uses the annotation of an `accessor` field unchanged.
  const isOptional = strict && (member.flags & FLAGS_OPTIONAL) !== 0 && (member.flags & FLAGS_ACCESSOR) === 0;
  const target = isOptional ? optionalProperty(self, declared) : declared;
  const at = member.namePos;
  const at2 = endOfMemberName(self, file, m);
  checkInitializer(self, file, member.init, target, [file, at, at2]);
}

/** True if `pat` is, or is part of, a parameter of a function without a body. */
function isInParameterWithoutBody(self: Checker, file: FileId, pat: PatId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (;;) {
    const item = bound.patParent[pat];
    switch (item.kind) {
      case PatParentKind.Prop:
        pat = item.first;
        break;
      case PatParentKind.Elem:
        pat = item.first;
        break;
      case PatParentKind.Param: {
        const p = item.value;
        const func = bound.paramFn[p];
        return fnIdIsSome(func) && hir.fns[func].body.kind === FnBodyKind.None;
      }
      case PatParentKind.Var:
      case PatParentKind.None:
        return false;
    }
  }
}

/** True if `symbol` is the symbol of accessors too, and `m` is its value declaration. */
function isSharedWithAccessors(self: Checker, file: FileId, m: MemberId, symbol: Sym): boolean {
  const flags = self.files.flags(symbol);
  if (!((flags & SYM_FLAGS_PROPERTY) !== 0 && (flags & SYM_FLAGS_ACCESSOR) !== 0)) return false;
  const valueDeclaration = self.files.valueDeclaration(symbol);
  return valueDeclaration !== null && valueDeclaration[0] === file && equalsDecl(valueDeclaration[1], { kind: DeclKind.Member, value: m });
}

/**
 * `getTypeOfSymbol` of the symbol that `m`, a member of a class, shares with accessors of the same late-bound name.
 * `null` if there are none, or if `m` isn't its value declaration.
 */
function typeSharedWithLateAccessors(self: Checker, file: FileId, m: MemberId, symbol: Sym): TypeId | null {
  "use noinline";
  const x = checkerBound(self, file).memberOwner[m];
  if (x.kind !== MemberOwnerKind.Class) return null;
  const c = x.value;
  if (!mayHaveAccessors(self, file, c)) return null;
  const mergedSymbol: [SymFlags, [FileId, Decl] | null, List<[FileId, Decl]>] = mergedSymbolOfProperty(self, symbol);
  const flags = mergedSymbol[0];
  const valueDeclaration: [FileId, Decl] | null = mergedSymbol[1];
  if (
    (flags & SYM_FLAGS_PROPERTY) === 0 ||
    (flags & SYM_FLAGS_ACCESSOR) === 0 ||
    !(valueDeclaration !== null && valueDeclaration[0] === file && equalsDecl(valueDeclaration[1], { kind: DeclKind.Member, value: m }))
  )
    return null;
  const member = checkerHir(self, file).members[m];
  const name = memberName(self, file, member.key);
  if (name === null) return null;
  const class_ = classSym(self, file, c);
  const holder = (member.flags & FLAGS_STATIC) !== 0 ? typeOfSymbol(self, class_) : declaredType(self, class_);
  return typeOfProperty(self, holder, name);
}

/** False if neither `c` nor another declaration of its symbol has an accessor. */
function mayHaveAccessors(checker: Checker, file: FileId, c: ClassId): boolean {
  const lastClassWithLateProperty: [FileId, ClassId, boolean] | null = checker.lastClassWithLateProperty;
  if (lastClassWithLateProperty !== null) {
    const of = lastClassWithLateProperty[0];
    const class_ = lastClassWithLateProperty[1];
    const known = lastClassWithLateProperty[2];
    if (of === file && class_ === c) return known;
  }
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  const symbol = bound.symbol(bound.classSymbol[c]);
  const self = hir.classes[c].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const all: Pinned<Vec<MemberId>> = new Vec<u32>();
  all.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) {
    all.push(memberIdFrom(i));
  }
  let left = all.all();
  let found: boolean = (symbol.flags & SYM_FLAGS_MERGED) !== 0 || symbol.decls.length > 1;
  if (!found) {
    let found2: boolean = false;
    for (;;) {
      const left2 = left;
      if (!(left2.length > 0)) break;
      left = subarray(left2, 1);
      const item = left2[0];
      const it = hir.members[item];
      const kind = it.kind;
      if (kind === MemberKind.Getter || kind === MemberKind.Setter || (it.flags & FLAGS_ACCESSOR) !== 0) {
        found2 = true;
        break;
      }
    }
    found = found2;
  }
  checker.lastClassWithLateProperty = [file, c, found];
  return found;
}

/** The type `checkVariableLikeDeclaration` compares the default of parameter `p` with. */
function paramDefaultTarget(self: Checker, file: FileId, p: ParamId): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const param = hir.params[p];
  const isOptional = (param.flags & FLAGS_OPTIONAL) !== 0;
  // `bindParameter` declares the property last, so that's the node's symbol.
  if ((param.flags & FLAGS_PARAMETER_PROPERTY) !== 0) {
    const declaration: Decl = { kind: DeclKind.ParameterProperty, value: p } as Decl;
    const property = bound.symbolOfDeclaration(declaration);
    if (symbolIdIsSome(property) && (bound.symbol(property).flags & SYM_FLAGS_ACCESSOR) !== 0) {
      const property2 = self.files.sym(file, property);
      const valueDeclaration = self.files.valueDeclaration(property2);
      if (valueDeclaration !== null && valueDeclaration[0] === file && equalsDecl(valueDeclaration[1], declaration))
        return typeOfSymbol(self, property2);
    }
  }
  if (typeNodeIdIsSome(param.ty)) {
    const declared = typeFromNode(self, file, param.ty);
    // `addOptionalityEx`: a `?` adds `undefined`. A default without a `?` doesn't.
    if (isOptional) return optional(self, declared);
    return declared;
  }
  // Resolving the parameter also resolves the enclosing call, which checks the function.
  const resolved = typeOfPat(self, file, param.pat);
  const func = bound.paramFn[p];
  const kind = hir.pats[param.pat].kind;
  if (!(kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array)) return resolved;
  // A binding pattern is compared with `getWidenedTypeForVariableLikeDeclaration`, not with a symbol's type. The
  // adjustments of `assignContextualParameterTypes` and `assignParameterType` only reach the symbol's type.
  const index = (p - hir.fns[func].params.start) >>> 0;
  const contextualParamType = contextualParamTypeAtCheck(self, file, func, index);
  if (contextualParamType[0] === null) return resolved;
  const ty = contextualParamType[0];
  const ty2 = isOptional ? optional(self, ty) : ty;
  return widenedForDeclaration(self, ty2, null);
}

/** `needCheckWidenedType` of `checkVariableLikeDeclaration`: true for a pattern in which no element has a name. */
export function isPatternWithoutNames(hir: Pinned<FileInInArena>, pat: PatId): boolean {
  const kind = hir.pats[pat].kind;
  if (kind.kind === PatKindTag.Object) return kind.value.isEmpty();
  if (kind.kind === PatKindTag.Array) {
    const elems = kind.value;
    const from = elems.start;
    const end = (elems.start + elems.len) >>> 0;
    return allFrom(from, end, i => {
      const e = patElemIdFrom(i);
      return hir.pats[hir.patElems[e].pat].kind.kind === PatKindTag.Missing;
    });
  }
  return false;
}

/**
 * `getAnnotatedAccessorType` of the setter that shares its symbol with `getter`: the annotated type of its
 * parameter.
 */
export function annotatedSetterType(self: Checker, file: FileId, getter: FnId): TypeId | null {
  const accessor = siblingAccessor(self, file, getter, FnKind.Setter);
  if (accessor === null) return null;
  const [accessorFile, setter] = accessor;
  const hir = checkerHir(self, accessorFile);
  const node = hir.fns[setter].effectiveSetAccessorTypeAnnotationNode(hir);
  return typeNodeIdIsSome(node) ? typeFromNode(self, accessorFile, node) : null;
}

/** `checkAssertionDeferred`: reports 2352 for `x as T` when neither type is comparable to the other. */
export function checkAssertionDeferred(self: Checker, file: FileId, e: ExprId, expr: ExprId, ty: TypeNodeId): void {
  const hir = checkerHir(self, file);
  const actual = typeOfExpr(self, file, expr);
  const asserted = typeFromNode(self, file, ty);
  const actual2 = baseOfLiteral(self, actual);
  const widened2 = checkerWidened(self, actual2);
  if (isComparable(self, asserted, widened2)) return;
  const actual3 = regularTypeOfObjectLiteral(self, actual2);
  if (isComparable(self, actual3, asserted)) return;
  // For a JSDoc type assertion the error node is the type node.
  let at: u32;
  let end: u32;
  if (fileInIsInJsdoc(hir, hir.types[ty].pos)) {
    const start = startOfType(hir, ty);
    at = start;
    end = endOfTypeNodeFrom(self, file, ty, start);
  } else {
    at = startInsideParentheses(self, file, e);
    end = endInsideParentheses(self, file, e);
  }
  checkTypeComparableTo(self, actual3, asserted, [file, at, end], 2352);
}

/**
 * `checkObjectLiteral`, `contextualTypeHasPattern`: reports 2353 for a property of an object literal that the
 * destructuring pattern it's assigned to doesn't bind.
 */
function checkLiteralsAgainstPatterns(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `getContextualTypeForAssignmentExpression`: the right-hand side's contextual type is the type of the
  // destructuring pattern.
  const byKind = exprsByKind(self, file);
  for (const assignment of byKind.of(ExprTag.Assign)) {
    const kind = hir.exprs[assignment].kind;
    if (!(
      kind.kind === ExprKindTag.Assign &&
      (kind.op === 255 ||
        (kind.op !== 255 && ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish)))
    ))
      continue;
    const { target, value } = kind;
    const holds =
      bound.isUnchecked(assignment) ||
      holdsFor(hir.exprs[target].kind, kind => !(kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array));
    if (holds || isNeverChecked(self, hir.exprs[assignment].pos)) continue;
    checkLiteralsExpectedByPattern(self, file, value);
  }
}

/**
 * True if the type implied by the whole pattern that contains `pat` is computed as its initializer's contextual
 * type (`getContextualTypeForInitializerExpression`): there's no other contextual type, and the initializer is a
 * literal, which requests one.
 */
function isInitializerExpectedByPattern(self: Checker, file: FileId, pat: PatId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (;;) {
    const item = bound.patParent[pat];
    switch (item.kind) {
      case PatParentKind.Prop:
        pat = item.first;
        break;
      case PatParentKind.Elem:
        pat = item.first;
        break;
      case PatParentKind.Var: {
        const d = item.value;
        if (!typeNodeIdIsNone(hir.varDecls[d].ty)) return false;
        const e = hir.varDecls[d].init;
        return exprIdIsSome(e) && holdsFor(hir.exprs[e].kind, kind => kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array);
      }
      case PatParentKind.Param: {
        const p = item.value;
        const func = bound.paramFn[p];
        const holds =
          typeNodeIdIsNone(hir.params[p].ty) &&
          holdsFor(
            hir.params[p].default_,
            e =>
              exprIdIsSome(e) && holdsFor(hir.exprs[e].kind, kind => kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array),
          );
        return holds && fnIdIsSome(func) && contextualParamType(self, file, func, (p - hir.fns[func].params.start) >>> 0) === null;
      }
      case PatParentKind.None:
        return false;
    }
  }
}

/**
 * Checks the object literals in `e` that receive the contextual type of `e` unchanged (`getContextualType`):
 * through literals, `?:`, `&&`, `,` and the left operand of `||` and `??`, and into an immediately invoked
 * function. A type that a call infers from its contextual type is widened (`getCovariantInference`) and is no
 * longer a pattern type.
 */
function checkLiteralsExpectedByPattern(self: Checker, file: FileId, e: ExprId): void {
  if (exprIdIsNone(e)) return;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Object: {
      const props = kind.value;
      checkLiteralAgainstPattern(self, file, e, props);
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = propIdFrom(i);
        const kind = hir.props[p].kind;
        if (kind === PropKind.Init || kind === PropKind.Spread) checkLiteralsExpectedByPattern(self, file, hir.props[p].value);
      }
      return;
    }
    case ExprKindTag.Array: {
      const range = kind.value.range();
      const all = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        checkLiteralsExpectedByPattern(self, file, item);
      }
      return;
    }
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      const { yes, no } = branches2;
      checkLiteralsExpectedByPattern(self, file, yes);
      checkLiteralsExpectedByPattern(self, file, no);
      return;
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.And || kind.op === BinOp.Comma) {
        checkLiteralsExpectedByPattern(self, file, kind.right);
        return;
      }
      if (kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
        checkLiteralsExpectedByPattern(self, file, kind.left);
        return;
      }
      break;
    case ExprKindTag.NonNull:
      checkLiteralsExpectedByPattern(self, file, kind.value);
      return;
    case ExprKindTag.AsConst:
      checkLiteralsExpectedByPattern(self, file, kind.value);
      return;
    case ExprKindTag.Call: {
      const c = kind.value;
      // `getContextualReturnType`, `GetImmediatelyInvokedFunctionExpression`
      const kind2 = hir.exprs[hir.calls[c].callee].kind;
      if (kind2.kind !== ExprKindTag.Fn) return;
      const func = kind2.value;
      const body = hir.fns[func].body;
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        checkLiteralsExpectedByPattern(self, file, body2);
        return;
      }
      const range = bound.fns[func].returns.range();
      const all = bound.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(all[i]);
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Return) {
          const returned = kind.value;
          checkLiteralsExpectedByPattern(self, file, returned);
        }
      }
      return;
    }
  }
}

/** Checks the literal `e`, if its contextual type is the type implied by a pattern. */
function checkLiteralAgainstPattern(self: Checker, file: FileId, e: ExprId, props: Span<PropId>): void {
  const hir = checkerHir(self, file);
  const context = apparentTypeOfContextualType(self, file, e, 0);
  if (context === null) return;
  // `Some(false)`: created from a pattern whose names are all known.
  if (patternOfType(self, context) !== false) return;
  const members = checkerMembers(self, context);
  if (members === null) return;
  // A rest element accepts any property.
  if (
    structured(self, members)
      .indexInfos()
      .some(x => x.key === TYPE_ID_STRING)
  )
    return;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    const kind = prop.kind;
    if (!(kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method)) continue;
    if (prop.key.kind === PropKeyKind.None) continue;
    // `getSymbolOfDeclaration`
    const name = declaredMemberName(self, file, prop.key);
    // `getPropertyOfType`: the properties common to all objects are included.
    if (!(name !== null && propertyInType(self, context, members, name) !== null)) {
      const end = endOfPropName(self, file, p);
      errorAt(self, [file, prop.pos, end], 2353, [
        { kind: ArgKind.Bytes, value: sourceText(self, file, prop.pos, end).bytes() },
        { kind: ArgKind.Type, value: context },
      ]);
    }
  }
}

/** `symbol.ValueDeclaration` of the symbol the name `pat` declares. */
export function valueDeclarationOfVariableName(self: Checker, file: FileId, pat: PatId): [FileId, PatId] {
  const id = checkerBound(self, file).patSymbol[pat];
  if (symbolIdIsNone(id)) return [file, pat];
  const valueDeclaration = self.files.valueDeclaration(self.files.sym(file, id));
  if (valueDeclaration !== null && (valueDeclaration[1].kind === DeclKind.Var || valueDeclaration[1].kind === DeclKind.Param)) {
    const of = valueDeclaration[0];
    const name = getValueOfDecl(valueDeclaration[1]);
    return [of, name];
  }
  return [file, pat];
}

/**
 * FOR SPEED: true if `checkTypeReferenceOrImport` has run for `node` since `checkFile` began, reported
 * nothing, and read nothing provisional. A type node in an expression is checked by `precheckTypeNode` and again
 * by the walk.
 */
function isTypeReferenceChecked(self: Checker, file: FileId, node: TypeNodeId): boolean {
  "use inline";
  const [of, bits] = self.checkedTypeReferences;
  if (of !== file) return false;
  const at = Math.trunc(node / 64);
  return at < bits.length && ((bits.room[at] >> u64(node % 64)) & 1n) !== 0n;
}

function noteTypeReferenceChecked(self: Checker, file: FileId, node: TypeNodeId): void {
  if (self.task.file !== file) return;
  const bits = self.checkedTypeReferences[1];
  if (self.checkedTypeReferences[0] !== file) {
    self.checkedTypeReferences = [file, self.checkedTypeReferences[1]];
    bits.length = 0;
  }
  const at = Math.trunc(node / 64);
  if (bits.length <= at) bits.resize(at + 1, 0n);
  bits.room[at] |= wrapU64(1n << u64(node % 64));
}

/** `checkTypeReferenceOrImport` */
export function checkTypeReferenceOrImport(self: Checker, file: FileId, node: TypeNodeId): void {
  if (isTypeReferenceChecked(self, file, node)) return;
  const before = self.reported.length;
  const before2 = self.taints;
  const before3 = nonCacheableMark(self);
  const hir = checkerHir(self, file);
  const referenced = typeFromNode(self, file, node);
  // `getTypeParametersForTypeReferenceOrImport`
  let args: IdList<TypeNodeId>;
  const kind = hir.types[node].kind;
  let sym: Sym | null;
  if (kind.kind === TypeNodeKindTag.Ref && !kind.args.isEmpty()) {
    const { name, args: args2 } = kind;
    if (getIntendedTypeFromJsdocTypeReference(self, file, node) !== null) return;
    // `getResolvedSymbolOrNil`
    const scope = checkerBound(self, file).typeScope[node];
    args = args2;
    sym = resolveTypeReferenceName(self, file, scope, name, true);
  } else if (kind.kind === TypeNodeKindTag.Import && !kind.isTypeof && !kind.args.isEmpty()) {
    const args2 = kind.args;
    const symbol = resolveImportType(self, file, node, false);
    args = args2;
    sym = symbol !== null ? aliasTargetSymbol(resolveSymbol(self, symbol)) : null;
  } else {
    return;
  }
  if (sym !== null && !isErrorType(self, referenced)) {
    const typeParameters = typeParamsOfSymbol(self, sym);
    checkTypeArgumentConstraints(self, file, args, listDeref(typeParameters), null);
  }
  const cacheableMark = nonCacheableMark(self);
  if (
    before === self.reported.length &&
    before2 === self.taints &&
    before3[0] === cacheableMark[0] &&
    before3[1] === cacheableMark[1] &&
    self.serializationLevel === 0
  ) {
    noteTypeReferenceChecked(self, file, node);
  }
}

/**
 * `checkTypeArgumentConstraints`: 2344, or a more specific error. `sig` is the signature that has
 * `typeParameters` (see `outerMapperOfSig`), or `null` for a type's type parameters.
 */
function checkTypeArgumentConstraints(
  self: Checker,
  file: FileId,
  nodes: IdList<TypeNodeId>,
  typeParameters: Lasting<TypeId[]>,
  sig: SigId | null,
): boolean {
  const hir = checkerHir(self, file);
  const outer = sig !== null ? outerMapperOfSig(self, sig) : MAPPER_ID_IDENTITY;
  let effective: [Pinned<Vec<TypeId>>, MapperId] | null = null;
  let result: boolean = true;
  for (let i = 0; i < typeParameters.length; i++) {
    const typeParameter = typeParameters[i];
    const constraint = constraintOfTypeParam(self, typeParameter);
    if (constraint === null) continue;
    if (!result) continue;
    if (effective === null) {
      // `getEffectiveTypeArguments`
      const actual = pinned(typesFromNodes(self, file, nodes));
      const filled =
        sig !== null
          ? pinned(fillSigTypeArgsAs(self, sig, typeParameters, actual.all(), hir.isJs))
          : pinned(fillTypeArgsAs(self, typeParameters, actual.all(), hir.isJs));
      const mapper = mapperFrom(self, typeParameters, filled.all());
      effective = [filled, mapper];
    }
    const typeArguments = effective[0];
    const argument = typeArguments.room[i];
    const mapper = effective[1];
    const constraint2 = withOuterTypeArguments(self, typeParameter, constraint, outer);
    const constraint3 = instantiate(self, constraint2, mapper);
    // A default has no node, and nothing is reported for it.
    let errorNode: [FileId, u32, u32] | null;
    if (i < nodes.len) {
      const node = fileInIdAt(hir, nodes, i);
      const start = startOfType(hir, node);
      errorNode = [file, start, endOfTypeNodeFrom(self, file, node, start)];
    } else {
      errorNode = null;
    }
    result = checkTypeAssignableTo(self, argument, constraint3, errorNode, 2344);
  }
  return result;
}

/**
 * `checkClassLikeDeclaration`: the type arguments of `extends Base<Args>`, checked against each construct
 * signature of `Base` that accepts that many.
 */
export function checkTypeArgumentsOfBase(self: Checker, file: FileId, class_: ClassId, sym: Sym): void {
  const nodes = checkerHir(self, file).classes[class_].extendsArgs;
  if (nodes.isEmpty() || listDeref<TypeId>(baseTypes(self, sym)).length === 0) return;
  const constructor_ = baseConstructorTypeOfClass(self, sym);
  const apparent = apparentType(self, constructor_);
  // `getConstructorsForTypeArguments`
  for (const sig of listDeref<SigId>(signatures(self, apparent, true))) {
    const typeParameters = sigTypeParams(self, sig);
    if (nodes.len < minTypeArgumentCount(self, listDeref<TypeId>(typeParameters)) || nodes.len > listDeref<TypeId>(typeParameters).length)
      continue;
    if (!checkTypeArgumentConstraints(self, file, nodes, listDeref(typeParameters), sig)) return;
  }
}

/** `checkMappedType`: reports 2322 unless the name type, or without one the constraint type, is a key type. */
export function checkMappedTypeKeys(self: Checker, file: FileId, m: MappedId): void {
  const hir = checkerHir(self, file);
  const list = hir.mapped;
  let at: u32;
  let ty: u32;
  if (typeNodeIdIsSome((list !== null ? list.all() : [])[m].nameTy)) {
    // `getConstraintTypeFromMappedType`: the error type if the constraint is circular.
    const mapped = hir.mapped;
    const x = (mapped !== null ? mapped.all() : [])[m].nameTy;
    const list2 = hir.mapped;
    at = x;
    ty = typeFromNode(self, file, (list2 !== null ? list2.all() : [])[m].nameTy);
  } else {
    const list = hir.mapped;
    const param = typeParam(self, file, (list !== null ? list.all() : [])[m].param);
    const constraint = constraintOfTypeParam(self, param);
    if (constraint === null) return;
    const mapped = hir.mapped;
    const id = (mapped !== null ? mapped.all() : [])[m].param;
    at = hir.typeParams[id].constraint;
    ty = constraint;
  }
  const keys = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
  if (typeNodeIdIsSome(at) && !isAssignable(self, ty, keys)) {
    const start = startOfType(hir, at);
    const errorNode = endOfTypeNodeFrom(self, file, at, start);
    checkTypeAssignableTo(self, ty, keys, [file, start, errorNode], null);
  }
}

/**
 * The type node that contains `node`: `node.Parent`, skipping a parameter, a member, a type parameter or a named
 * element. Returns `NONE` if no type node contains it.
 */
export function typeNodeParent(hir: Pinned<FileInInArena>, node: TypeNodeId): TypeNodeId {
  let above: Node = hir.parent(hir.node<TypeNodeId>(node, typeNodeIdToNode));
  for (;;) {
    const data = hir.data(above);
    switch (data.kind) {
      case NodeDataKind.Type:
        return data.value;
      case NodeDataKind.Param:
      case NodeDataKind.Member:
      case NodeDataKind.TypeParam:
      case NodeDataKind.TupleElem:
      case NodeDataKind.Part:
        above = hir.parent(above);
        break;
      default:
        return TYPE_NODE_ID_NONE;
    }
  }
}

/** `getConditionalFlowTypeOfType` */
export function conditionalFlowTypeOfType(self: Checker, file: FileId, ty: TypeId, node: TypeNodeId): TypeId {
  if (!self.files.hasConditionalOrMappedType(file)) return ty;
  const hir = checkerHir(self, file);
  const isVariable = isTypeVariable(self, ty);
  const constraints = pinned(new Vec<u32>());
  const below = hir.node<TypeNodeId>(node, typeNodeIdToNode);
  let below2: Node = below;
  let covariant: boolean = true;
  let steps: u32 = 0;
  for (;;) {
    // Few nodes are nested this deeply. In a chain of `A extends B ? C : ...` every node is, and walking from
    // each of them to the statement takes quadratic time.
    if (steps === CHECKER_MAX_FLOW_TYPE_STEPS) {
      const skip = skipAncestorsWithoutFlowConstraint(self, file, below2, node);
      below2 = skip.below;
      covariant = covariant !== skip.flipsVariance;
      if (typeNodeIdIsSome(skip.node)) node = skip.node;
    } else {
      steps = (steps + 1) >>> 0;
    }
    const above = hir.parent(below2);
    const data = hir.data(above);
    if (data.kind !== NodeDataKind.Type) {
      if (data.kind === NodeDataKind.Stmt || data.kind === NodeDataKind.File || data.kind === NodeDataKind.None) break;
      covariant = covariant !== (data.kind === NodeDataKind.Param);
      below2 = above;
      continue;
    }
    const parent = data.value;
    const kind = hir.types[parent].kind;
    if (kind.kind === TypeNodeKindTag.Cond) {
      const { check_, extends_ } = kind;
      if (kind.yes === node && (isVariable || covariant)) {
        const constraint = impliedConstraint(self, file, ty, parent, check_, extends_);
        if (constraint !== null) constraints.push(constraint);
      }
    }
    if (isVariable) {
      const kind = hir.types[parent].kind;
      if (kind.kind === TypeNodeKindTag.Mapped) {
        const m = kind.value;
        const list = hir.mapped;
        if (ty === typeParam(self, file, (list !== null ? list.all() : [])[m].param)) {
          const keyFlowConstraint = mappedKeyFlowConstraint(self, file, parent, node);
          if (keyFlowConstraint !== null) {
            const constraint = keyFlowConstraint[1];
            constraints.push(constraint);
          }
        }
      }
    }
    node = parent;
    below2 = above;
  }
  if (constraints.length === 0) return ty;
  const constraint = intersection(self, constraints.all());
  return substitutionType(self, ty, constraint);
}

/** How many ancestors `conditionalFlowTypeOfType` visits before it starts to skip. */
const CHECKER_MAX_FLOW_TYPE_STEPS: u32 = 16;

/**
 * Follows the ancestors of `start` for as long as `conditionalFlowTypeOfType` has nothing to do at them but
 * to go on: up to the true branch of a conditional type, a child of a mapped type, or a child of the statement.
 * `node` is the type node that `start` is or that the walk passed last. The result is remembered for every node on
 * the way.
 */
function skipAncestorsWithoutFlowConstraint(self: Checker, file: FileId, start: Node, node: TypeNodeId): FlowTypeSkip {
  const hir = checkerHir(self, file);
  const passed = pinned(new Vec<u32>());
  let below: Node = start;
  let flowTypeSkip: FlowTypeSkip;
  for (;;) {
    const k = below;
    const known = self.flowTypeSkips.lookUp([file, k]);
    if (known !== undefined) {
      flowTypeSkip = known;
      break;
    }
    const above = hir.parent(below);
    const data = hir.data(above);
    let isPassed: boolean;
    if (data.kind === NodeDataKind.Stmt || data.kind === NodeDataKind.File || data.kind === NodeDataKind.None) {
      isPassed = false;
    } else if (data.kind === NodeDataKind.Type) {
      const parent = data.value;
      const child = node;
      node = parent;
      const kind = hir.types[parent].kind;
      if (kind.kind === TypeNodeKindTag.Cond) isPassed = kind.yes !== child;
      else if (kind.kind === TypeNodeKindTag.Mapped) isPassed = false;
      else isPassed = true;
    } else {
      isPassed = true;
    }
    if (!isPassed) {
      flowTypeSkip = new FlowTypeSkip(below, TYPE_NODE_ID_NONE, false);
      break;
    }
    passed.push(below);
    below = above;
  }
  let skip = flowTypeSkip;
  const all = passed.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const below = all[i];
    const data = hir.data(hir.parent(below));
    if (data.kind === NodeDataKind.Type && typeNodeIdIsNone(skip.node)) {
      const parent = data.value;
      skip = skip.withNode(parent);
    } else {
      if (data.kind === NodeDataKind.Param) skip = skip.withFlipsVariance(skip.flipsVariance !== true);
    }
    self.flowTypeSkips.insert([file, below], skip);
  }
  return skip;
}

/**
 * The mapped type arm of `getConditionalFlowTypeOfType`. If `node` is the template `X` of the mapped type
 * `parent`, written `{ [K in keyof T]: X }` without an `as` clause, and the constraint of `T` is arrays and tuples
 * only, returns `K` and the constraint `number | `${number}`` that `K` has inside `X`.
 */
function mappedKeyFlowConstraint(self: Checker, file: FileId, parent: TypeNodeId, node: TypeNodeId): [TypeId, TypeId] | null {
  const hir = checkerHir(self, file);
  const kind = hir.types[parent].kind;
  if (kind.kind !== TypeNodeKindTag.Mapped) return null;
  const m = kind.value;
  const list = hir.mapped;
  if ((list !== null ? list.all() : [])[m].ty !== node || typeNodeIdIsSome((hir.mapped !== null ? hir.mapped.all() : [])[m].nameTy))
    return null;
  const modifiersSource = mappedModifiersSource(self, file, parent);
  if (!(modifiersSource !== null && modifiersSource[1])) return null;
  const source = modifiersSource[0];
  const source2 = actualTypeVariable(self, source);
  const constraint = constraintOfTypeParam(self, source2);
  if (constraint === null) return null;
  // `everyType` applies the predicate to `never` itself, which has no parts.
  if (typeIdIsNever(constraint) || !check_Parts(self, constraint).every(x => isArrayOrTuple(self, x))) return null;
  const numericString = templateType(self, [empty, empty], [TYPE_ID_NUMBER]);
  const index = checkerUnion(self, [TYPE_ID_NUMBER, numericString]);
  const mapped = hir.mapped;
  return [typeParam(self, file, (mapped !== null ? mapped.all() : [])[m].param), index];
}

/** `getImpliedConstraint` for `CheckType` and `ExtendsType` of the node `conditional`. */
function impliedConstraint(
  self: Checker,
  file: FileId,
  ty: TypeId,
  conditional: TypeNodeId,
  check_: TypeNodeId,
  extends_: TypeNodeId,
): TypeId | null {
  const [check, extends2]: [TupleElem, TupleElem] = unwrapUnaryTuples(checkerHir(self, file), conditional, check_, extends_);
  const checked = typeFromTupleElement(self, file, check);
  return actualTypeVariable(self, checked) === actualTypeVariable(self, ty) ? typeFromTupleElement(self, file, extends2) : null;
}

/**
 * `getTypeFromTypeNode` of a tuple element: `getTypeFromOptionalTypeNode`, `getTypeFromRestTypeNode`,
 * `getTypeFromNamedTupleTypeNode`.
 */
export function typeFromTupleElement(self: Checker, file: FileId, elem: TupleElem): TypeId {
  if (elem.hasDots) {
    const element = restElementTypeNode(checkerHir(self, file), elem);
    return typeFromNode(self, file, element ?? elem.ty);
  }
  const ty = typeFromNode(self, file, elem.ty);
  if (elem.optional) return optionalProperty(self, ty);
  return ty;
}

/**
 * `IsJSDocTypeAssertion`: the parenthesized expression that a `@type` tag turns into a type assertion, if `e` is
 * that assertion. `getEffectiveCheckNode` stops at it (`OEKExcludeJSDocTypeAssertion`).
 */
function rangeOfJsdocTypeAssertion(self: Checker, file: FileId, e: ExprId): [u32, u32] | null {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  done: {
    if (kind.kind === ExprKindTag.As) {
      const ty = kind.ty;
      if (fileInIsInJsdoc(hir, hir.types[ty].pos)) break done;
    }
    done2: {
      if (kind.kind === ExprKindTag.AsConst) {
        const operand = kind.value;
        if (hir.isReparsedConstAssertion(e, operand)) break done2;
      }
      return null;
    }
  }
  const all = parenthesesAround(hir, e);
  if (all.length > 0) {
    const p = all[0];
    return [p[1], p[2]];
  }
  return null;
}

/**
 * `GetErrorRangeForNode` for `e`, the result of `getEffectiveCheckNode`. Its enclosing parentheses aren't part of
 * it, except those of a JSDoc type assertion.
 */
export function spanOfEffectiveCheckNode(self: Checker, file: FileId, e: ExprId): [FileId, u32, u32] {
  const range = rangeOfJsdocTypeAssertion(self, file, e);
  if (range !== null) {
    const [open, end] = range;
    return [file, open, end];
  }
  return spanOfExpr(self, file, e);
}

/**
 * `checkReturnStatement` for the `return e` at `s` in `container`: 2408, 2409, or the returned type isn't
 * assignable.
 */
export function checkReturnStatement(self: Checker, file: FileId, s: StmtId, container: FnId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `GetErrorRangeForNode`: the keyword.
  const node = hir.stmts[s].start;
  const node2 = (hir.stmts[s].start + 6) >>> 0;
  const returnType = returnTypeOfFn(self, file, container);
  if (exprIdIsNone(e) && !reportsNullChecks(self, file) && !typeIdIsNever(returnType)) {
    if (
      hir.fns[container].kind !== FnKind.Constructor &&
      moduleOptions(self, file).noImplicitReturns &&
      !isUnwrappedReturnTypeUndefinedVoidOrAny(self, file, container, returnType)
    )
      errorAt(self, [file, node, node2], 7030, []);
    return;
  }
  const kind = hir.fns[container].kind;
  if (kind === FnKind.Setter) {
    if (exprIdIsSome(e)) {
      errorAt(self, [file, node, node2], 2408, []);
      return;
    }
    return;
  }
  if (kind === FnKind.Constructor) {
    // The value a constructor returns replaces the instance.
    if (exprIdIsSome(e)) {
      const owner = bound.fns[container].owner;
      if (owner.kind === FnOwnerKind.Member) {
        const m = owner.value;
        const item = bound.memberOwner[m];
        if (item.kind === MemberOwnerKind.Class) {
          const c = item.value;
          const sym = self.files.sym(file, bound.classSymbol[c]);
          const instance = declaredType(self, sym);
          const ty = typeOfExpr(self, file, e);
          if (!checkTypeAssignableToAndOptionallyElaborate(self, ty, instance, [file, node, node2], [file, e], false, null, null)) {
            errorAt(self, [file, node, node2], 2409, []);
            return;
          }
          return;
        }
      }
    }
    return;
  }
  // `getReturnTypeFromAnnotation` is only the test. The target is the resolved return type, which is
  // `any` after a circular annotation.
  if (returnTypeFromAnnotation(self, file, container) !== null) {
    const expected = unwrapReturnType(self, file, container, returnType);
    checkReturnExpression(self, file, container, expected, [file, node, node2], InReturnStatement.Yes, e, InConditionalExpression.No);
  }
}

/** `checkFunctionExpressionOrObjectLiteralMethodDeferred` for a function whose body is the expression `body`. */
export function checkReturnedBody(self: Checker, file: FileId, container: FnId, body: ExprId): void {
  const declared = returnTypeFromAnnotation(self, file, container);
  if (declared !== null) {
    const expected = unwrapReturnType(self, file, container, declared);
    const node = startOf(self, file, body);
    const node2 = endOfExpr(self, file, body);
    checkReturnExpression(self, file, container, expected, [file, node, node2], InReturnStatement.No, body, InConditionalExpression.No);
  }
}

/**
 * `getReturnTypeFromAnnotation`: a constructor must return an instance of its class. A getter without an
 * annotation uses its setter's parameter type, and any other function uses the signature of its `@type` tag.
 */
export function returnTypeFromAnnotation(self: Checker, file: FileId, f: FnId): TypeId | null {
  const func = checkerHir(self, file).fns[f];
  if (func.kind === FnKind.Constructor) {
    const owner = checkerBound(self, file).fns[f].owner;
    if (owner.kind === FnOwnerKind.Member) {
      const m = owner.value;
      const x = checkerBound(self, file).memberOwner[m];
      if (x.kind === MemberOwnerKind.Class) {
        const class_ = x.value;
        const sym = classSym(self, file, class_);
        return declaredType(self, sym);
      }
    }
  }
  if (typeNodeIdIsSome(func.ret)) return typeFromNode(self, file, func.ret);
  if (func.kind === FnKind.Getter) return annotatedSetterType(self, file, f);
  return returnTypeOfFullSignature(self, file, f);
}

/**
 * `unwrapReturnType` of the declared return type of `f`. If there's nothing to unwrap, the result is the error
 * type, and anything is assignable to that.
 */
export function unwrapReturnType(self: Checker, file: FileId, f: FnId, declared: TypeId): TypeId {
  const flags = checkerHir(self, file).fns[f].flags;
  const isAsync = (flags & FLAGS_ASYNC) !== 0;
  if ((flags & FLAGS_GENERATOR) === 0) {
    if (isAsync) return awaitedNoAlias(self, declared) ?? TYPE_ID_ERROR;
    return declared;
  }
  // `IterationUseAsyncGeneratorReturnType`: `[Symbol.iterator]` isn't consulted for an async generator's return
  // type.
  if (isAsync) {
    const apparent = apparentType(self, declared);
    if (typeOfProperty(self, apparent, sym_async_iterator) === null && typeOfProperty(self, apparent, next) === null) return TYPE_ID_ERROR;
  }
  const t = iterationTypes(self, declared, isAsync);
  if (t !== null && isAsync) {
    // If awaiting it is an error, the declared type is used.
    const returned = mapType(self, t.returned, (c, m) => awaitedArgument(c, m) ?? m);
    return awaitedNoAlias(self, returned) ?? declared;
  }
  if (t !== null) return t.returned;
  return TYPE_ID_ERROR;
}

/**
 * `checkReturnExpression`. `node` is the `return` statement or the expression body. `e` is `NONE` if nothing is
 * returned.
 */
function checkReturnExpression(
  self: Checker,
  file: FileId,
  container: FnId,
  expected: TypeId,
  node: [FileId, u32, u32],
  inReturnStatement: InReturnStatement,
  e: ExprId,
  inConditionalExpression: InConditionalExpression,
): void {
  const hir = checkerHir(self, file);
  if (exprIdIsNone(e)) {
    checkTypeAssignableTo(self, TYPE_ID_UNDEFINED, expected, node, null);
    return;
  }
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Cond) {
    const branches2 = fileInBranches(hir, kind.branches);
    for (const arm of [branches2.yes, branches2.no] as const) {
      checkReturnExpression(self, file, container, expected, node, inReturnStatement, arm, InConditionalExpression.Yes);
    }
    return;
  }
  const ty = typeOfExpr(self, file, e);
  const ty2 = (hir.fns[container].flags & FLAGS_ASYNC) !== 0 ? checkAwaitedType(self, ty, false, node, 1058) : ty;
  const fileE = effectiveCheckNode(self, file, e);
  const errorNode =
    inReturnStatement === InReturnStatement.Yes && inConditionalExpression === InConditionalExpression.No
      ? node
      : spanOfEffectiveCheckNode(self, file, fileE);
  checkTypeAssignableToAndOptionallyElaborate(self, ty2, expected, errorNode, [file, fileE], true, null, null);
}

/** `checkTypeAssignableToAndOptionallyElaborate` for a caller that reads back the reported diagnostics. */
export function checkAssignableWithEnd(
  self: Checker,
  file: FileId,
  source: TypeId,
  target: TypeId,
  at: u32,
  end: u32,
  e: ExprId,
  head: u32,
): boolean {
  const exprId = exprIdSome(e);
  const diags = pinned(new Records<Reported>());
  const expr: [FileId, ExprId] | null = exprId !== null ? [file, exprId] : null;
  const head2: u32 | null = head !== 2322 ? head : null;
  const output: Pinned<Records<Reported>> | null = diags as Pinned<Records<Reported>> | null;
  const isAssignable = checkTypeAssignableToAndOptionallyElaborate(self, source, target, [file, at, end], expr, false, head2, output);
  addDiagnostics(self, diags);
  return isAssignable;
}

/**
 * `checkTypeAssignableToAndOptionallyElaborate`. `isEffective` is true if `expr` is the result of
 * `getEffectiveCheckNode`, so its enclosing parentheses aren't part of it.
 */
export function checkTypeAssignableToAndOptionallyElaborate(
  self: Checker,
  source: TypeId,
  target: TypeId,
  errorNode: [FileId, u32, u32] | null,
  expr: [FileId, ExprId] | null,
  isEffective: boolean,
  headMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  const isOutermost = beginComparison(self, errorNode);
  const isAssignable = checkTypeAssignableToAndOptionallyElaborateWorker(
    self,
    source,
    target,
    errorNode,
    expr,
    isEffective,
    headMessage,
    diagnosticOutput,
  );
  endComparison(self, isOutermost);
  return isAssignable;
}

function checkTypeAssignableToAndOptionallyElaborateWorker(
  self: Checker,
  source: TypeId,
  target: TypeId,
  errorNode: [FileId, u32, u32] | null,
  expr: [FileId, ExprId] | null,
  isEffective: boolean,
  headMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  // An overflow in `isTypeRelatedTo` is a failure like any other. The run that overflows reports it at
  // `c.currentNode`.
  const isTypeRelatedTo = tryIsTypeRelatedTo(self, source, target, Relation.Assignable, false);
  const y = true as boolean | ThrownU32;
  if (
    isTypeRelatedTo instanceof ThrownU32
      ? y instanceof ThrownU32 && isTypeRelatedTo.error === y.error
      : !(y instanceof ThrownU32) && isTypeRelatedTo === y
  )
    return true;
  if (errorNode === null || self.task.getWasDiscarded()) return false;
  if (expr !== null) {
    const file = expr[0];
    if (elaborateError(self, file, expr[1], isEffective, source, target, headMessage, diagnosticOutput)) return false;
  }
  return checkTypeAssignableToEx(self, source, target, errorNode, headMessage, diagnosticOutput);
}

/** Reports the diagnostics collected in a `diagnosticOutput`. */
function addDiagnostics(self: Checker, reported: Pinned<Records<Reported>>): void {
  "use inline";
  for (const item of reported.all()) addDiagnostic(self, item);
}

/**
 * `elaborateError`: moves the error that `e`, of type `source`, isn't assignable to `target` to the offending part
 * of `e`. `isEffective` is true if `e` is the result of `getEffectiveCheckNode`, so its enclosing parentheses
 * aren't part of it.
 */
export function elaborateError(
  self: Checker,
  file: FileId,
  e: ExprId,
  isEffective: boolean,
  source: TypeId,
  target: TypeId,
  headMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  const hir = checkerHir(self, file);
  if (isOrHasGenericConditional(self, target)) return false;
  const node = isEffective ? spanOfEffectiveCheckNode(self, file, e) : spanOfParenthesizedExpr(self, file, e);
  const output = diagnosticOutput;
  if (elaborateDidYouMeanToCallOrConstruct(self, node, source, target, headMessage, output)) return true;
  const kind = hir.exprs[e].kind;
  let next: ExprId;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.AsConst: {
        const inner = kind.value;
        if (hir.withKind(hir.node<ExprId>(e, exprIdToNode)) === Kind.AsExpression) {
          // `x as const` is elaborated through its operand. `<const>x` isn't.
          next = inner;
          break matched;
        }
        break;
      }
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          next = kind.value;
          break matched;
        }
        break;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          next = kind.right;
          break matched;
        }
        break;
      case ExprKindTag.Object: {
        const props = kind.value;
        return elaborateObjectLiteral(self, file, props, source, target, diagnosticOutput);
      }
      case ExprKindTag.Array:
        return elaborateArrayLiteral(self, file, e, kind.value, source, target, diagnosticOutput);
      case ExprKindTag.Fn: {
        const func = kind.value;
        if (hir.fns[func].kind === FnKind.Arrow) return elaborateArrowFunction(self, file, func, source, target, diagnosticOutput);
        break;
      }
    }
    return false;
  }
  return elaborateError(self, file, next, false, source, target, headMessage, diagnosticOutput);
}

/**
 * `elaborateDidYouMeanToCallOrConstruct`, for `SignatureKindConstruct` and then for `SignatureKindCall`: reports
 * if the result of calling `node` would be assignable.
 */
export function elaborateDidYouMeanToCallOrConstruct(
  self: Checker,
  node: [FileId, u32, u32],
  source: TypeId,
  target: TypeId,
  headMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  const all: Lasting<boolean[]> = [true, false];
  for (const construct of all) {
    let wouldDo: boolean = false;
    for (const sig of listDeref<SigId>(signatures(self, source, construct))) {
      const returned = sigReturn(self, sig);
      if (!isAny(self, returned) && !typeIdIsNever(returned) && isAssignable(self, returned, target)) {
        wouldDo = true;
        break;
      }
    }
    if (!wouldDo) continue;
    const diags = pinned(new Records<Reported>());
    const output: Pinned<Records<Reported>> | null = diags;
    if (!checkTypeAssignableToEx(self, source, target, node, headMessage, output)) {
      const diagnostic: Pinned<Reported> | null = diags.length > 0 ? diags.pop() : null;
      if (diagnostic !== null) {
        const code = construct ? 6213 : 6212;
        diagnostic.addRelatedInfo(newDiagnostic(self, node, code, []));
        reportDiagnostic(self, diagnostic, diagnosticOutput);
        return true;
      }
    }
  }
  return false;
}

/** `elaborateObjectLiteral` */
function elaborateObjectLiteral(
  self: Checker,
  file: FileId,
  props: Span<PropId>,
  source: TypeId,
  target: TypeId,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  if ((checkerFlags(self, target) & (PRIMITIVE | NEVER)) !== 0) return false;
  const hir = checkerHir(self, file);
  let reported: boolean = false;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    if (prop.kind === PropKind.Spread) continue;
    // `getLiteralTypeFromProperty(.., TypeFlagsStringOrNumberLiteralOrUnique)`
    const nameType = literalTypeFromPropertyName(self, file, prop.key, prop.nameKind, prop.pos);
    if (!(nameType !== null && propertyNameOfType(self, nameType) !== null)) continue;
    let next: u32;
    let message: u32 | null;
    if ((prop.kind as PropKind) === PropKind.Init) {
      const key = prop.key;
      next = prop.value;
      message = key.kind === PropKeyKind.Computed ? 2418 : null;
    } else {
      next = EXPR_ID_NONE;
      message = null;
    }
    const at = prop.pos;
    const at2 = endOfPropName(self, file, p);
    const more = elaborateElement(self, source, target, [file, at, at2], next, false, nameType, message, diagnosticOutput);
    reported ||= more;
  }
  return reported;
}

/** `elaborateArrayLiteral` */
function elaborateArrayLiteral(
  self: Checker,
  file: FileId,
  node: ExprId,
  items: IdList<ExprId>,
  source: TypeId,
  target: TypeId,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  if ((checkerFlags(self, target) & (PRIMITIVE | NEVER)) !== 0) return false;
  const hir = checkerHir(self, file);
  if (!jsxIsTupleLike(self, source)) {
    // The mode also applies to the arrays nested in it, including those inside nested object literals.
    const mode = CHECK_MODE_FORCE_TUPLE;
    source = checkExpressionWithContextualType(self, file, node, target, null, mode);
    // `[...xs]` is an array type even when checked as a tuple.
    if (!jsxIsTupleLike(self, source)) return false;
  }
  // A tuple-like type doesn't constrain the indexes it has no property for.
  const isTupleLike = jsxIsTupleLike(self, target);
  let reported: boolean = false;
  const range = items.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = to - from;
  for (let i = 0; i < count; i++) {
    const item = exprIdFrom(all[from + i]);
    const name = numberName(self, i);
    const nameType = numberLiteral(self, i, false);
    if (hir.exprs[item].kind.kind === ExprKindTag.Missing || (isTupleLike && getPropertyOfType(self, target, name) === null)) continue;
    const checkNode = effectiveCheckNode(self, file, item);
    const at = spanOfEffectiveCheckNode(self, file, checkNode);
    const more = elaborateElement(self, source, target, at, checkNode, true, nameType, null, diagnosticOutput);
    reported ||= more;
  }
  return reported;
}

/**
 * `elaborateElement`: the property or the element is at `prop`, and `next` is its value, if it has one to
 * elaborate into. `isEffective` is true if `next` is the result of `getEffectiveCheckNode`, so its enclosing
 * parentheses aren't part of it.
 */
export function elaborateElement(
  self: Checker,
  source: TypeId,
  target: TypeId,
  prop: [FileId, u32, u32],
  next: ExprId,
  isEffective: boolean,
  nameType: TypeId,
  errorMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  const file = prop[0];
  // `getPropertyNameFromIndex`: every caller passes a type that's a property name.
  const name = propertyNameOfType(self, nameType);
  if (name === null) return false;
  const targetPropType = getBestMatchIndexedAccessTypeOrUndefined(self, source, target, nameType);
  if (targetPropType === null) return false;
  let targetPropType2: TypeId = targetPropType;
  // "Don't elaborate on indexes on generic variables"
  if (data(self, targetPropType2).it.kind === TypeDataKind.IndexedAccess) return false;
  const sourcePropType = indexedAccessIfAny(self, source, nameType);
  if (sourcePropType === null) return false;
  let sourcePropType2: TypeId = sourcePropType;
  if (isAssignable(self, sourcePropType2, targetPropType2)) return false;
  const output: Pinned<Records<Reported>> | null = diagnosticOutput;
  if (exprIdIsSome(next) && elaborateError(self, file, next, isEffective, sourcePropType2, targetPropType2, null, output)) return true;
  if (self.task.getWasDiscarded()) return false;
  const specificSource = exprIdIsSome(next)
    ? checkExpressionForMutableLocationWithContextualType(self, file, next, sourcePropType2)
    : sourcePropType2;
  const diags = pinned(new Records<Reported>());
  if (isExactOptionalPropertyMismatch(self, specificSource, targetPropType2)) {
    const args: Arg = { kind: ArgKind.Type, value: specificSource };
    const args2: Arg = { kind: ArgKind.Type, value: targetPropType2 };
    diags.push(newDiagnostic(self, prop, 2412, [args, args2]));
  } else {
    const propertyOfType = getPropertyOfType(self, target, name);
    const targetIsOptional = propertyOfType !== null && (propertyOfType[0].flags & PROP_FLAGS_OPTIONAL) !== 0;
    const property = getPropertyOfType(self, source, name);
    const sourceIsOptional = property !== null && (property[0].flags & PROP_FLAGS_OPTIONAL) !== 0;
    targetPropType2 = removeMissingType(self, targetPropType2, targetIsOptional);
    sourcePropType2 = removeMissingType(self, sourcePropType2, targetIsOptional && sourceIsOptional);
    const isRelated = checkTypeAssignableToEx(self, specificSource, targetPropType2, prop, errorMessage, diags);
    if (isRelated && specificSource !== sourcePropType2)
      checkTypeAssignableToEx(self, sourcePropType2, targetPropType2, prop, errorMessage, diags);
  }
  if (diags.length === 0) return false;
  const diagnostic = diags.pop();
  const related = expectedProperty(self, target, name);
  if (related !== null && related.file !== NOWHERE[0]) diagnostic.relatedInformation.push(related);
  reportDiagnostic(self, diagnostic, diagnosticOutput);
  return true;
}

/** `checkExpressionForMutableLocationWithContextualType` */
export function checkExpressionForMutableLocationWithContextualType(
  self: Checker,
  file: FileId,
  next: ExprId,
  sourcePropType: TypeId,
): TypeId {
  const kind = checkerHir(self, file).exprs[next].kind;
  let ty: TypeId;
  if (kind.kind === ExprKindTag.Spread) {
    const inner = kind.value;
    // `checkSpreadExpression`
    const spread = typeOfExpr(self, file, inner);
    ty = iteratedTypeOfSpread(self, spread);
  } else {
    const mode = 0;
    ty = checkExpressionWithContextualType(self, file, next, sourcePropType, null, mode);
  }
  if (isConstContext(self, file, next)) return regular(self, ty);
  if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst) return ty;
  return widenLiteralForContext(self, ty, sourcePropType);
}

/** `isExactOptionalPropertyMismatch`. Only exactOptionalPropertyTypes has a missing type. */
export function isExactOptionalPropertyMismatch(self: Checker, source: TypeId, target: TypeId): boolean {
  return maybeTypeOfKind(self, source, UNDEFINED) && containsMissingType(self, target);
}

/**
 * True if `getExactOptionalUnassignableProperties` returns any. That filters all properties of
 * `target`, and requests the type of each.
 */
export function hasExactOptionalUnassignableProperties(self: Checker, source: TypeId, target: TypeId): boolean {
  if (!self.p.files.options.exactOptionalPropertyTypes || (isTuple(self, source) && isTuple(self, target))) return false;
  let hasAny: boolean = false;
  for (const prop of propertiesOfType(self, target)) {
    const sourcePropertyType = typeOfPropertyOfType(self, source, prop.name);
    const targetPropertyType = typeOfPropertyOfType(self, target, prop.name);
    if (sourcePropertyType !== null && targetPropertyType !== null) {
      const more = isExactOptionalPropertyMismatch(self, sourcePropertyType, targetPropertyType);
      hasAny ||= more;
    }
  }
  return hasAny;
}

/**
 * `getBestMatchingType`: the member of the union `target` that `source` is most likely meant for. `isRelatedTo`
 * is `isRelatedTo`, returning "is not `TernaryFalse`".
 */
export function bestMatchingType(
  self: Checker,
  source: TypeId,
  target: TypeId,
  isRelatedTo: (a: Checker, b: TypeId, c: TypeId) => boolean,
): TypeId | null {
  const found = findMatchingDiscriminantType(self, source, target, isRelatedTo);
  if (found !== null) return found;
  // In `CompareTypes` order, because ties go to whichever comes first, or last.
  const parts = check_Parts(self, target);
  // `findMatchingTypeReferenceOrTypeAliasReference`
  const sourceData = data(self, source);
  if (sourceData.it.kind === TypeDataKind.Ref) {
    const declared = sourceData.it.target;
    const same =
      parts.find(item => {
        const it = data(self, item).it;
        return it.kind === TypeDataKind.Ref && it.target.equals(declared);
      }) ?? null;
    if (same !== null) return same;
  }
  // Tuples with the same shape are references to the same target type.
  const data2 = data(self, source);
  if (data2.it.kind === TypeDataKind.Tuple) {
    const flags = data2.it.flags;
    const readonly = data2.it.readonly;
    const same =
      parts.find(item => {
        const it = data(self, item).it;
        return it.kind === TypeDataKind.Tuple && elemFlagssEq(it.flags, flags) && it.readonly === readonly;
      }) ?? null;
    if (same !== null) return same;
  }
  // Anonymous types that are instantiations of one alias.
  if (isAnonymousObjectType(self, source)) {
    const alias = aliasSymbolOfType(self, source);
    if (alias !== null) {
      const same = parts.find(item => isAnonymousObjectType(self, item) && aliasSymbolOfType(self, item)?.equals(alias) === true) ?? null;
      if (same !== null) return same;
    }
  }
  // `findBestTypeForObjectLiteral`
  if (isObjectLiteralType(self, source) && parts.some(x => isArrayLike(self, x))) {
    const same = parts.find(item => !isArrayLike(self, item)) ?? null;
    if (same !== null) return same;
  }
  // `findBestTypeForInvokable`
  const all: Lasting<boolean[]> = [false, true];
  for (const construct of all) {
    if (listDeref<SigId>(signatures(self, source, construct)).length !== 0) {
      const same = parts.find(item => listDeref<SigId>(signatures(self, item, construct)).length !== 0) ?? null;
      if (same !== null) return same;
    }
  }
  // `findMostOverlappyType`. `TypeFlagsPrimitive` has the rest of `TypeFlagsInstantiablePrimitive`.
  if ((checkerFlags(self, source) & (PRIMITIVE | INDEX)) !== 0) return null;
  // `getIndexType(source)` isn't computed if `target` is a union of primitive types.
  let sourceKeys: TypeId | null = null;
  let best: TypeId | null = null;
  let matching: usize = 0;
  for (const t of parts) {
    if ((checkerFlags(self, t) & (PRIMITIVE | INDEX)) !== 0) continue;
    if (sourceKeys === null) sourceKeys = keyof(self, source);
    const targetKeys = keyof(self, t);
    const overlap = intersection(self, [sourceKeys, targetKeys]);
    // Exactly the same keys.
    const again2 = data(self, overlap);
    if (again2.it.kind === TypeDataKind.Keyof) return t;
    let length: usize;
    if (isUnion(self, overlap)) {
      const overlapParts = check_Parts(self, overlap);
      let count = 0;
      for (const overlapPart of overlapParts) {
        if (!isUnit(self, overlapPart)) continue;
        count++;
      }
      length = count;
    } else if (isUnit(self, overlap)) {
      length = 1;
    } else {
      continue;
    }
    // Among equal matches the last one wins.
    if (length >= matching) {
      best = t;
      matching = length;
    }
  }
  return best;
}

/** `elaborateArrowFunction` */
function elaborateArrowFunction(
  checker: Checker,
  file: FileId,
  func: FnId,
  source: TypeId,
  target: TypeId,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  const hir = checkerHir(checker, file);
  const body2 = hir.fns[func].body;
  if (body2.kind !== FnBodyKind.Expr) return false;
  const body = body2.value;
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  if (anyFrom(from, end, i => typeNodeIdIsSome(hir.params[paramIdFrom(i)].ty))) return false;
  const sig = singleCallSignature(checker, source);
  if (sig === null) return false;
  const expected = signatures(checker, target, false);
  if (listDeref<SigId>(expected).length === 0) return false;
  const actual = sigReturn(checker, sig);
  let all: TypeId = TYPE_ID_NEVER;
  for (const w of listDeref<SigId>(expected)) {
    const returned = sigReturn(checker, w);
    all = checkerUnion(checker, [all, returned]);
  }
  if (isAssignable(checker, actual, all)) return false;
  const output: Pinned<Records<Reported>> | null = diagnosticOutput;
  if (elaborateError(checker, file, body, false, actual, all, null, output)) return true;
  const at = spanOfParenthesizedExpr(checker, file, body);
  const diags = pinned(new Records<Reported>());
  checkTypeAssignableToEx(checker, actual, all, at, null, diags);
  if (diags.length === 0) return false;
  const diagnostic = diags.pop();
  const related = pinned(relatedInfoForExpectedReturnType(checker, file, func, actual, target, all));
  for (const item of related.all()) {
    if (item.file === NOWHERE[0]) continue;
    diagnostic.relatedInformation.push(item);
  }
  reportDiagnostic(checker, diagnostic, diagnosticOutput);
  return true;
}

/**
 * The end of `elaborateArrowFunction`. `actual` is the return type of the arrow function `func`, and `expected` is
 * the return type of `target`'s signatures.
 */
function relatedInfoForExpectedReturnType(
  self: Checker,
  file: FileId,
  func: FnId,
  actual: TypeId,
  target: TypeId,
  expected: TypeId,
): Records<Reported> {
  const related = pinned(new Records<Reported>());
  const signature = firstDeclarationOfTypeSymbol(self, target);
  if (signature !== null) related.push(Reported.bare(signature, 6502));
  if ((checkerHir(self, file).fns[func].flags & FLAGS_ASYNC) === 0 && typeOfProperty(self, actual, KNOWN_then) === null) {
    // The comparisons made here are independent of the comparison being reported.
    const tooComplex = self.relationTooComplex;
    const promise = promiseOf(self, actual);
    const isIntendedToBeAsync = isAssignable(self, promise, expected);
    self.relationTooComplex = tooComplex;
    if (isIntendedToBeAsync) {
      const [start, end]: [u32, u32] = errorRangeOfFn(self, file, func);
      related.push(Reported.bare([file, start, end], 1356));
    }
  }
  return related.moved();
}

/**
 * `checkTypeRelatedToEx(source, target, assignableRelation, errorNode, headMessage)` with 2684 as the head message,
 * for two types that the caller already found to be unrelated. `errorSpan` is the span of `errorNode`.
 */
export function reportThisNotAssignable(self: Checker, source: TypeId, target: TypeId, errorSpan: [FileId, u32, u32]): void {
  const [isRelated, diagnostic] = relationDiagnostic(self, source, target, Relation.Assignable, errorSpan, 2684);
  let diagnostic2: RelationDiagnostic;
  if (diagnostic === null && isRelated && relateRelated(self, source, target, Relation.Assignable)) {
    // The caller used a different relation, so there's no elaboration to give.
    diagnostic2 = relationErrorWithoutElaboration(self, source, target, errorSpan);
  } else if (diagnostic !== null) {
    diagnostic2 = diagnostic;
  } else {
    return;
  }
  const at = diagnostic2.at;
  const lines = diagnostic2.lines;
  const related = diagnostic2.related;
  if (lines.length === 0) return;
  const first = lines.remove(0);
  const diagnostic3 = pinned(Reported.new(at, first.code, first.args));
  addLines(diagnostic3.messageChain, lines);
  diagnostic3.relatedInformation.become(related);
  addDiagnostic(self, diagnostic3);
}

/**
 * True if `getTypeWithThisArgument` changes `ty`: a reference with a `this` type to instantiate, or an
 * intersection with such a member.
 */
export function takesThisArgument(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Ref:
      return checkerHasThisType(self, tyData.it.target);
    case TypeDataKind.Tuple:
      return true;
    case TypeDataKind.Intersection: {
      const parts = tyData.it.value;
      return parts.some(x => takesThisArgument(self, x));
    }
    default:
      return false;
  }
}
