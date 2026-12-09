"use on demand";
"use among threads";
import { trimAsciiStart } from "../../../rust/buf.ts";
import { cut } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import {
  IterationUse,
  NonNullErrorKind,
  cachedTypeOfExpr,
  checkerUnion,
  elementOfDestructured,
  getExtractStringType,
  getWidenedType,
  isArrayLike,
  isDefiniteAssignmentTarget,
  iteratedTypeOrElementType,
  literalTypeFromPropertyName,
  restOfObject,
  symbolAtLocationAsBinderSymbol,
  symbolOfType,
  typeOfExpr,
  typeOfPat,
} from "../../ahead.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { KNOWN_Iterable } from "../atom.ts";
import { type Parent, ParentKind, PatParentKind } from "../bind/index.ts";
import { moduleOptions, reportsNullChecks } from "./aot/compiled-file.ts";
import { earlyErrorAt, earlyErrorOnNode, earlyGrammarErrorOnTokenAfter } from "./aot/early-errors/sink.ts";
import { eachEffectiveArg, iifeParamType, resolvedSignature } from "./call.ts";
import { enterSourceElement, isNeverChecked } from "./check-source-file.ts";
import { assignedContextualSignature, contextualParamType, contextualParamTypeIn } from "./context.ts";
import { isInstantiating, paramTypeOfFullSignature, sigParams } from "./decl.ts";
import { checkNonNullType, checkReferenceExpression, exactOptionalHeadMessage, spanOfParenthesizedExpr, startOf } from "./errors.ts";
import { PropertyAccess, checkPropertyAccessibilityAtLocation } from "./errors-access.ts";
import { checkTypeAssignableToAndOptionallyElaborate, isPatternWithoutNames } from "./errors-assign.ts";
import { rootPattern } from "./errors-names-and-exports.ts";
import { invalidReferenceCode, startOfDotsBefore, startOfEqualsBefore } from "./errors-operators.ts";
import type { Checker } from "./flow.ts";
import {
  CurrentNodeKind,
  arrayOf,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerTypes,
  everyType,
  exprsByKind,
  globalTypeOfArity,
  isAny,
  isArrayOrTuple,
  isTuple,
  numberLiteral,
  optional,
} from "./index.ts";
import { AccessNodeKind, indexedAccessOfBindingElement, keyof } from "./mapped.ts";
import { isAssignable, nonArrayRestType, parameterCount } from "./relate.ts";
import { getPropertyOfType, isNumericName, propertyNameOfType } from "./shape.ts";
import { ArgKind, errorAt } from "./sink.ts";
import { endOfExpr, endOfNameAt, endOfProp, endOfPropName, getErrorRangeForNode } from "./spans.ts";
import {
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_OPTIONAL,
  FnBodyKind,
  type FnId,
  type ParamId,
  type PatElemId,
  type PatId,
  PatKindTag,
  type PatPropId,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  type VarDeclId,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  isParenthesized,
  paramIdFrom,
  propIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { Kind, paramIdToNode, patElemIdToNode, patPropIdToNode, propIdToNode, varDeclIdToNode } from "../node.ts";
import type { FileId } from "../program.ts";
import {
  ACCESS_FLAGS_ALLOW_MISSING,
  ACCESS_FLAGS_EXPRESSION_POSITION,
  type AccessFlags,
  INSTANTIABLE_NON_PRIMITIVE,
  NON_PRIMITIVE,
  SigDataKind,
  type SigId,
  TYPE_ID_ANY,
  TYPE_ID_ERROR,
  TYPE_ID_NEVER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_UNDEFINED,
  TYPE_ID_VOID,
  type TypeId,
  typeIdIsNever,
} from "../types.ts";
import { listDeref } from "../util.ts";

/** `checkRightHandSideOfForOf` */
export function checkRightHandSideOfForOf(self: Checker, file: FileId, expr: ExprId, isAwait: boolean): TypeId {
  const usage = isAwait ? IterationUse.ForAwaitOf : IterationUse.ForOf;
  const inputType = typeOfExpr(self, file, expr);
  const inputType2 = checkNonNullType(self, file, expr, inputType);
  // `checkIteratedTypeOrElementType`
  if (isAny(self, inputType2)) return inputType2;
  const errorNode: [FileId, u32, u32] | null = spanOfParenthesizedExpr(self, file, expr);
  return iteratedTypeOrElementType(self, usage, inputType2, TYPE_ID_UNDEFINED, errorNode) ?? TYPE_ID_ANY;
}

/** `checkForOfStatement`, where the expression `varExpr` takes the place of a declaration. */
export function checkForOfInitializer(self: Checker, file: FileId, varExpr: ExprId, expr: ExprId, isAwait: boolean): void {
  const iteratedType = checkRightHandSideOfForOf(self, file, expr, isAwait);
  if (isAssignmentPattern(self, file, varExpr)) {
    checkDestructuringAssignment(self, file, varExpr, iteratedType);
    return;
  }
  const leftType = typeOfExpr(self, file, varExpr);
  checkReferenceExpression(self, file, varExpr, 2487, 2781);
  const errorNode: [FileId, u32, u32] | null = spanOfParenthesizedExpr(self, file, varExpr);
  checkTypeAssignableToAndOptionallyElaborate(self, iteratedType, leftType, errorNode, [file, expr], false, null, null);
}

/** `checkForInStatement`: 2405 2406 2780 2407. `left` is the initializer before `in`. */
export function checkForInStatement(self: Checker, file: FileId, left: StmtId, expr: ExprId): void {
  const rightType = typeOfExpr(self, file, expr);
  const rightType2 = self.nonNullableTypeIfNeeded(rightType);
  // An unparenthesized literal is a pattern, which is a different error: 2491.
  const kind = checkerHir(self, file).stmts[left].kind;
  if (kind.kind === StmtKindTag.Expr) {
    const varExpr = kind.value;
    if (!isAssignmentPattern(self, file, varExpr)) {
      const leftType = typeOfExpr(self, file, varExpr);
      const keys = indexTypeOrString(self, rightType2);
      if (!isAssignable(self, keys, leftType)) {
        errorAt(self, spanOfParenthesizedExpr(self, file, varExpr), 2405, []);
      } else {
        // "run check only former check succeeded to avoid cascading errors"
        checkReferenceExpression(self, file, varExpr, 2406, 2780);
      }
    }
  }
  // `isTypeAssignableToKind(rightType, NonPrimitive | InstantiableNonPrimitive)`. Without strictNullChecks `null`
  // and `undefined` are assignable to `object`.
  const isObject =
    (checkerFlags(self, rightType2) & (NON_PRIMITIVE | INSTANTIABLE_NON_PRIMITIVE)) !== 0 || isAssignable(self, rightType2, TYPE_ID_OBJECT);
  // `implicitNeverType`, the type of an element of `[]`, isn't `neverType`.
  if (rightType2 === TYPE_ID_NEVER || !isObject) {
    errorAt(self, spanOfParenthesizedExpr(self, file, expr), 2407, [{ kind: ArgKind.Type, value: rightType2 }]);
  }
}

export function checkIteration(self: Checker, file: FileId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const index = exprsByKind(self, file);
  // `f(...x)`, `import(...x)`. `checkArrayLiteral` reports for `[...x]`. Where a signature is applied,
  // `checkArgument` or `spreadArgumentType` has already made the request.
  for (const e of index.of(ExprTag.Spread)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Spread) continue;
    const inner = kind.value;
    const parentOfExpr = bound.parentOfExpr(e);
    let holds: boolean = false;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const p = parentOfExpr.value;
      const kind = hir.exprs[p].kind;
      if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.ImportCall) holds = true;
    }
    if (holds && !isDefiniteAssignmentTarget(self, file, e) && !isNeverChecked(self, hir.exprs[e].pos)) {
      const actual = typeOfExpr(self, file, inner);
      if (!isSpreadOfArrayLike(self, file, e, actual)) {
        const errorNode = spanOfParenthesizedExpr(self, file, inner);
        checkIterated(self, IterationUse.Spread, actual, errorNode);
      }
    }
  }
}

/** `getIndexTypeOrString`: the string keys of `ty`, or `string` if it has none. */
function indexTypeOrString(self: Checker, ty: TypeId): TypeId {
  const keys = keyof(self, ty);
  const indexType = getExtractStringType(self, keys);
  if (typeIdIsNever(indexType)) return TYPE_ID_STRING;
  return indexType;
}

/**
 * True if the assignment target `e` is a pattern: an unparenthesized array or object literal. When parenthesized,
 * it's an ordinary expression.
 */
function isAssignmentPattern(self: Checker, file: FileId, e: ExprId): boolean {
  const kind = checkerHir(self, file).exprs[e].kind;
  return (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Object) && !isParenthesized(checkerHir(self, file), e);
}

/**
 * The type computation of `checkSpreadExpression`. `actual` is the spread operand's type. Returns `never` where
 * the type isn't requested, because `checkArrayLiteral` and `getSpreadArgumentType` check the operand instead.
 */
export function typeOfSpreadExpression(self: Checker, file: FileId, spread: ExprId, actual: TypeId): TypeId {
  "use inline";
  if (isSpreadOfArrayLike(self, file, spread, actual)) return TYPE_ID_NEVER;
  return iteratedTypeOrElementType(self, IterationUse.Spread, actual, TYPE_ID_UNDEFINED, null) ?? TYPE_ID_ERROR;
}

/**
 * True if `isArrayLikeType` exempts `spread`, whose operand has type `actual`, from
 * `checkIteratedTypeOrElementType`: an array-like type is used as is. `never` is array-like but isn't iterable.
 */
function isSpreadOfArrayLike(self: Checker, file: FileId, spread: ExprId, actual: TypeId): boolean {
  const parentOfExpr = checkerBound(self, file).parentOfExpr(spread);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  // `checkArrayLiteral`, `getSpreadArgumentType`
  const kind = checkerHir(self, file).exprs[parent].kind;
  const testsArrayLike =
    kind.kind === ExprKindTag.Array || (!isArrayOrTuple(self, actual) && isSpreadCollectedByRestParameter(self, file, parent, spread));
  return testsArrayLike && isArrayLike(self, actual);
}

/**
 * `getSignatureApplicabilityError`, `inferTypeArguments`: true if the argument `spread` of `call` isn't checked
 * individually, because a rest parameter that isn't a plain array collects it.
 */
function isSpreadCollectedByRestParameter(self: Checker, file: FileId, call: ExprId, spread: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const id = kind.value;
  const sig = resolvedSignature(self, file, call).sig;
  if (sig === null) return false;
  const params = sigParams(self, sig);
  if (nonArrayRestType(self, listDeref(params)) === null) return false;
  // `getEffectiveCallArguments`: a spread tuple counts as its elements.
  let before: usize = 0;
  const range = hir.calls[id].args.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const a = exprIdFrom(all[i]);
    if (a === spread) break;
    eachEffectiveArg(self, file, a, given => {
      before++;
    });
  }
  if (before + 1 < parameterCount(self, listDeref(params))) return false;
  // `getCandidateForOverloadFailure`, `resolveUntypedCall`: in a call that fails to resolve, every argument is
  // checked individually after all. The call's errors have already been reported.
  const start = startOf(self, file, call);
  const end = endOfExpr(self, file, call);
  return !self.reported.all().some(x => x.start >= start && x.start < end);
}

/** `checkIteratedTypeOrElementType`. Returns `null` if it isn't iterable, or unknown. */
function checkIterated(self: Checker, usage: IterationUse, actual: TypeId, errorNode: [FileId, u32, u32]): TypeId | null {
  if (isAny(self, actual)) return actual;
  const sent = TYPE_ID_UNDEFINED;
  const iterated = iteratedTypeOrElementType(self, usage, actual, sent, errorNode);
  if (iterated === null) return null;
  // Without `Iterable` the iterated type isn't inspected.
  return globalTypeOfArity(self, KNOWN_Iterable, 3) !== null ? iterated : null;
}

/** `checkDestructuringAssignment` */
export function checkDestructuringAssignment(self: Checker, file: FileId, node: ExprId, sourceType: TypeId): void {
  const hir = checkerHir(self, file);
  let target: ExprId = node;
  // A default, unless it's parenthesized.
  const kind = hir.exprs[node].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const { target: left, value } = kind;
    if (!isParenthesized(hir, node)) {
      // `checkBinaryExpression`. Errors in `left` as a reference are reported with the operators.
      const initializer = typeOfExpr(self, file, value);
      // `{ a = d }` isn't a `BinaryExpression`.
      let holder: u32;
      const parentOfExpr = checkerBound(self, file).parentOfExpr(node);
      let isShorthand: boolean;
      if (parentOfExpr.kind === ParentKind.Expr) {
        holder = parentOfExpr.value;
        isShorthand = false;
      } else if (parentOfExpr.kind === ParentKind.Prop) {
        const p = parentOfExpr.value;
        holder = checkerBound(self, file).propOwner[p];
        isShorthand = hir.props[p].kind === PropKind.Shorthand;
      } else {
        holder = EXPR_ID_NONE;
        isShorthand = false;
      }
      // `checkExpression` of the pattern, for the right side's contextual type, has already reached `node`, with
      // `c.currentNode = node`.
      const saveCurrentNode = self.currentSourceElement;
      if (!isShorthand && exprIdIsSome(holder) && cachedTypeOfExpr(self, file, holder) !== null) {
        enterSourceElement(self, { kind: CurrentNodeKind.Expr, first: file, second: node });
      }
      if (isAssignmentPattern(self, file, left)) {
        checkDestructuringAssignment(self, file, left, initializer);
      } else if (invalidReferenceCode(hir, left, 2364, 2779) === null) {
        const leftType = typeOfExpr(self, file, left);
        const errorNode: [FileId, u32, u32] | null = spanOfParenthesizedExpr(self, file, left);
        const right: [FileId, ExprId] | null = [file, value];
        const headMessage: u32 | null = exactOptionalHeadMessage(self, file, left, initializer);
        checkTypeAssignableToAndOptionallyElaborate(self, initializer, leftType, errorNode, right, false, headMessage, null);
      }
      self.currentSourceElement = saveCurrentNode;
      // The default of `{ a = d }` removes `undefined` from the source type only if it can't be `undefined`
      // itself.
      if (self.p.files.options.strictNullChecks && !(isShorthand && self.isPossiblyUndefined(initializer)))
        sourceType = self.typeWithNeUndefined(sourceType);
      target = left;
    }
  }
  const kind2 = hir.exprs[target].kind;
  if (kind2.kind === ExprKindTag.Object && !isParenthesized(hir, target)) {
    checkObjectLiteralAssignment(self, file, target, sourceType);
    return;
  }
  if (kind2.kind === ExprKindTag.Array && !isParenthesized(hir, target)) {
    checkArrayLiteralAssignment(self, file, target, sourceType);
    return;
  }
  checkReferenceAssignment(self, file, target, sourceType);
}

/** `hasDefaultValue` */
export function checkerHasDefaultValue(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  return kind.kind === ExprKindTag.Assign && kind.op === 255 && !isParenthesized(hir, e);
}

/** `checkObjectLiteralAssignment` */
function checkObjectLiteralAssignment(self: Checker, file: FileId, node: ExprId, sourceType: TypeId): void {
  const kind = checkerHir(self, file).exprs[node].kind;
  if (kind.kind !== ExprKindTag.Object) return;
  const properties = kind.value;
  if (properties.isEmpty()) {
    if (self.p.files.options.strictNullChecks) checkNonNullType(self, file, node, sourceType);
    return;
  }
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  for (let i = from; i < end; i++) {
    const property = propIdFrom(i);
    checkObjectLiteralDestructuringPropertyAssignment(self, file, node, sourceType, property, properties);
  }
}

/** `checkObjectLiteralDestructuringPropertyAssignment` */
function checkObjectLiteralDestructuringPropertyAssignment(
  self: Checker,
  file: FileId,
  node: ExprId,
  objectLiteralType: TypeId,
  p: PropId,
  allProperties: Span<PropId>,
): void {
  const hir = checkerHir(self, file);
  const property = hir.props[p];
  if (exprIdIsNone(property.value)) return;
  if (property.kind === PropKind.Spread) {
    if ((p + 1) >>> 0 < (allProperties.start + (allProperties.len >>> 0)) >>> 0) {
      const start = startOfDotsBefore(self, file, property.value) ?? property.pos;
      earlyErrorAt(self, [file, start, endOfProp(self, file, p)], 2462, []);
      return;
    }
    // A name that isn't numeric omits only the property of that name. Any other name omits by its type.
    const names = pinned(new Vec<u32>());
    const keys = pinned(new Vec<u32>());
    const from = allProperties.start;
    const end = (allProperties.start + allProperties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const other = propIdFrom(i);
      if (hir.props[other].kind === PropKind.Spread) continue;
      const key = hir.props[other].key;
      const nameKind = hir.props[other].nameKind;
      const pos = hir.props[other].pos;
      if (key.kind === PropKeyKind.Name && !isNumericName(self, key.value)) {
        const name = key.value;
        names.push(name);
      } else {
        const literalType = literalTypeFromPropertyName(self, file, key, nameKind, pos);
        if (literalType !== null) keys.push(literalType);
      }
    }
    const keys2 = checkerUnion(self, keys.all());
    // `objectLiteralType.symbol`
    const assignedSymbol = symbolOfType(self, objectLiteralType);
    const assignedSymbol2 = assignedSymbol !== null ? symbolAtLocationAsBinderSymbol(assignedSymbol) : null;
    const rest = restOfObject(self, objectLiteralType, names.all(), keys2, null, assignedSymbol2);
    // `checkGrammarForDisallowedTrailingComma`
    const end2 = endOfProp(self, file, p);
    earlyGrammarErrorOnTokenAfter(self, file, end2, ch(","), 1013);
    checkDestructuringAssignment(self, file, property.value, rest);
    return;
  }
  const kind = property.kind as PropKind;
  if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) {
    earlyErrorOnNode<PropId>(self, file, p, 1136, [], propIdToNode);
    // Nothing in it is checked, unless `checkObjectLiteral` reaches the pattern, for the right side's
    // contextual type. That defers every method and accessor.
    if (self.task.file === file) {
      if (!self.isDeferredNode.has(property.value)) self.unvisitedExprs.push([property.start, property.value]);
    }
    return;
  }
  const exprType = literalTypeFromPropertyName(self, file, property.key, property.nameKind, property.pos);
  if (exprType === null) return;
  const text = propertyNameOfType(self, exprType);
  if (text !== null && getPropertyOfType(self, objectLiteralType, text) !== null) {
    const name = property.pos;
    const fileName = endOfPropName(self, file, p);
    const at: Parent = { kind: ParentKind.Expr, value: node };
    checkPropertyAccessibilityAtLocation(
      self,
      file,
      hir.node<PropId>(p, propIdToNode),
      at,
      new PropertyAccess(false, true),
      objectLiteralType,
      text,
      given => [file, name, fileName],
    );
  }
  // `getIndexNodeForAccessExpression`: for `[k]`, the expression in the brackets. `["a"]` is stored as the name
  // `a`.
  const key = property.key;
  let name: [FileId, u32, u32];
  if (key.kind === PropKeyKind.Computed) {
    name = spanOfParenthesizedExpr(self, file, key.value);
  } else {
    let at: u32 = property.pos;
    const all = cowDeref_U8s(hir.text);
    if (at < all.length && all[at] === ch("[")) {
      const inside = cut(cowDeref_U8s(hir.text), at + 1);
      at = (at + ((1 + ((inside.length - trimAsciiStart(inside).length) >>> 0)) >>> 0)) >>> 0;
    }
    name = [file, at, endOfNameAt(self, file, at)];
  }
  let accessFlags: AccessFlags = ACCESS_FLAGS_EXPRESSION_POSITION;
  if (checkerHasDefaultValue(self, file, property.value)) accessFlags |= ACCESS_FLAGS_ALLOW_MISSING;
  else accessFlags &= ~ACCESS_FLAGS_ALLOW_MISSING & 0xffff;
  const elementType =
    indexedAccessOfBindingElement(self, objectLiteralType, exprType, accessFlags, { kind: AccessNodeKind.Name, value: name }) ??
    TYPE_ID_ERROR;
  const ty = self.narrowDestructuredAssignment(file, property.value, null, elementType);
  checkDestructuringAssignment(self, file, property.value, ty);
}

/** `checkArrayLiteralAssignment` */
function checkArrayLiteralAssignment(self: Checker, file: FileId, node: ExprId, sourceType: TypeId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[node].kind;
  if (kind.kind !== ExprKindTag.Array) return;
  const elements = kind.value;
  const errorNode = hir.exprs[node].pos;
  const errorNode2 = endOfExpr(self, file, node);
  const inBoundsType = isAny(self, sourceType)
    ? sourceType
    : (iteratedTypeOrElementType(self, IterationUse.Destructuring, sourceType, TYPE_ID_UNDEFINED, [file, errorNode, errorNode2]) ??
      TYPE_ID_ERROR);
  // `IterationUsePossiblyOutOfBounds`
  const possiblyOutOfBoundsType = moduleOptions(self, file).noUncheckedIndexedAccess ? optional(self, inBoundsType) : inBoundsType;
  const range = elements.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = to - from;
  for (let index = 0; index < count; index++) {
    const element = exprIdFrom(all[from + index]);
    const isLast = index + 1 === elements.len;
    const elementType = hir.exprs[element].kind.kind === ExprKindTag.Spread ? inBoundsType : possiblyOutOfBoundsType;
    checkArrayLiteralDestructuringElementAssignment(self, file, sourceType, [index, isLast], element, elementType);
  }
}

/** `checkArrayLiteralDestructuringElementAssignment` */
function checkArrayLiteralDestructuringElementAssignment(
  self: Checker,
  file: FileId,
  sourceType: TypeId,
  given: [usize, boolean],
  element: ExprId,
  elementType: TypeId,
): void {
  const [elementIndex, isLast] = given;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[element].kind;
  switch (kind.kind) {
    case ExprKindTag.Missing:
      return;
    case ExprKindTag.Spread: {
      if (!isLast) {
        earlyErrorAt(self, [file, hir.exprs[element].pos, endOfExpr(self, file, element)], 2462, []);
        return;
      }
      const restExpression = kind.value;
      const kind2 = hir.exprs[restExpression].kind;
      if (kind2.kind === ExprKindTag.Assign && kind2.op === 255) {
        const value = kind2.value;
        if (!isParenthesized(hir, restExpression)) {
          const start = startOfEqualsBefore(self, file, value);
          if (start !== null) earlyErrorAt(self, [file, start, (start + 1) >>> 0], 1186, []);
          return;
        }
      }
      // `checkGrammarForDisallowedTrailingComma`
      const end = endOfExpr(self, file, element);
      earlyGrammarErrorOnTokenAfter(self, file, end, ch(","), 1013);
      const ty = everyType(self, sourceType, (c, t) => isTuple(c, t))
        ? elementOfDestructured(self, sourceType, elementIndex, true, null)
        : arrayOf(self, elementType);
      checkDestructuringAssignment(self, file, restExpression, ty);
      return;
    }
  }
  if (isArrayLike(self, sourceType)) {
    const indexType = numberLiteral(self, elementIndex, false);
    const hasDefaultValue = checkerHasDefaultValue(self, file, element);
    let accessFlags: AccessFlags = ACCESS_FLAGS_EXPRESSION_POSITION;
    if (hasDefaultValue) accessFlags |= ACCESS_FLAGS_ALLOW_MISSING;
    else accessFlags &= ~ACCESS_FLAGS_ALLOW_MISSING & 0xffff;
    const at = startOf(self, file, element);
    const at2 = endOfExpr(self, file, element);
    let assignedType: TypeId =
      indexedAccessOfBindingElement(self, sourceType, indexType, accessFlags, { kind: AccessNodeKind.Name, value: [file, at, at2] }) ??
      TYPE_ID_ERROR;
    if (hasDefaultValue) assignedType = self.typeWithNeUndefined(assignedType);
    const index: usize | null = elementIndex;
    const ty = self.narrowDestructuredAssignment(file, element, index, assignedType);
    checkDestructuringAssignment(self, file, element, ty);
    return;
  }
  checkDestructuringAssignment(self, file, element, elementType);
}

/** `checkReferenceAssignment` */
function checkReferenceAssignment(self: Checker, file: FileId, target: ExprId, sourceType: TypeId): void {
  const targetType = typeOfExpr(self, file, target);
  const parentOfExpr = checkerBound(self, file).parentOfExpr(target);
  const isRest = parentOfExpr.kind === ParentKind.Prop && checkerHir(self, file).props[parentOfExpr.value].kind === PropKind.Spread;
  // `IsSpreadAssignment(target.Parent)`
  let message: u32;
  let optionalMessage: u32;
  if (isRest) {
    message = 2701;
    optionalMessage = 2778;
  } else {
    message = 2364;
    optionalMessage = 2779;
  }
  if (checkReferenceExpression(self, file, target, message, optionalMessage)) {
    const errorNode: [FileId, u32, u32] | null = spanOfParenthesizedExpr(self, file, target);
    checkTypeAssignableToAndOptionallyElaborate(self, sourceType, targetType, errorNode, [file, target], false, null, null);
  }
}

/**
 * Called when `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` is about to call
 * `checkSignatureDeclaration` for `func`, and `getContextualSignature` returns `contextual`.
 */
export function noteContextualSignatureAtCheck(checker: Checker, file: FileId, func: FnId, contextual: SigId): void {
  const hir = checkerHir(checker, file);
  // `needCheckInitializer || needCheckWidenedType`
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const isNeeded = anyFrom(from, end, i => {
    const p = paramIdFrom(i);
    const kind = hir.pats[hir.params[p].pat].kind;
    return (
      (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) &&
      (exprIdIsSome(hir.params[p].default_) || isPatternWithoutNames(hir, hir.params[p].pat))
    );
  });
  if (isNeeded) checker.contextualSignaturesAtCheck.push([[file, func], contextual]);
}

/**
 * `getContextuallyTypedParameterType` for parameter `index` of `func`, as requested by
 * `checkVariableLikeDeclaration`. `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` checks the parameters
 * while `getContextualSignature` still returns the signature that the inference context then instantiates. The
 * flag is false if another task checked the function. In that case only the instantiated signature is stored, and
 * the type is read from that one.
 */
export function contextualParamTypeAtCheck(self: Checker, file: FileId, func: FnId, index: usize): [TypeId | null, boolean] {
  const assigned = contextualParamType(self, file, func, index);
  if (assigned === null || iifeParamType(self, file, func, index) !== undefined) return [assigned, true];
  const all = self.contextualSignaturesAtCheck.all();
  let found: [[u32, u32], u32] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    const pair = item[0];
    if (pair[0] === file && pair[1] === func) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const sig = found[1];
    return [contextualParamTypeIn(self, file, func, index, sig), true];
  }
  const sig = assignedContextualSignature(self, file, func);
  const isAsDeclared =
    sig !== null && holdsFor(checkerTypes(self).sig(sig), sig2 => sig2.kind === SigDataKind.Decl && !isInstantiating(self, sig2.mapper));
  return [assigned, isAsDeclared];
}

/**
 * `checkVariableLikeDeclaration`, "For a binding pattern, validate the initializer and exit", where
 * `needCheckWidenedType`: no element of `pat` has a name, so no element requests the destructured type.
 */
export function checkEmptyBindingPattern(self: Checker, file: FileId, pat: PatId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!isPatternWithoutNames(hir, pat)) return;
  const item = bound.patParent[pat];
  let node: u32;
  let initializer: u32;
  switch (item.kind) {
    case PatParentKind.None:
      return;
    case PatParentKind.Var: {
      const d = item.value;
      node = hir.node<VarDeclId>(d, varDeclIdToNode);
      initializer = hir.varDecls[d].init;
      break;
    }
    case PatParentKind.Param: {
      const q = item.value;
      node = hir.node<ParamId>(q, paramIdToNode);
      initializer = hir.params[q].default_;
      break;
    }
    case PatParentKind.Prop: {
      const prop = item.second;
      node = hir.node<PatPropId>(prop, patPropIdToNode);
      initializer = hir.patProps[prop].default_;
      break;
    }
    case PatParentKind.Elem: {
      const elem = item.second;
      node = hir.node<PatElemId>(elem, patElemIdToNode);
      initializer = hir.patElems[elem].default_;
      break;
    }
  }
  let initializer2: ExprId = initializer;
  const root = bound.patParent[rootPattern(bound, pat)];
  // An initializer in a function without a body is 2371, and nothing else is reported.
  if (root.kind === PatParentKind.Param) {
    const q = root.value;
    if (exprIdIsSome(initializer2)) {
      if (hir.fns[bound.paramFn[q]].body.kind === FnBodyKind.None) return;
    }
  }
  if (hir.isInAmbientOrTypeNode(node)) return;
  // "Don't validate for-in initializer as it is already an error"
  if (hir.withKind(hir.parent(hir.parent(node))) === Kind.ForInStatement) initializer2 = EXPR_ID_NONE;
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, node);
  const strict = reportsNullChecks(self, file);
  if (strict && exprIdIsSome(initializer2)) {
    const initializerType = typeOfExpr(self, file, initializer2);
    checkNonNullNonVoidType(self, initializerType, [file, start, end]);
  }
  // `getContextuallyTypedParameterType`
  let contextuallyTyped: TypeId | null = null;
  const x = bound.patParent[pat];
  if (x.kind === PatParentKind.Param) {
    const q = x.value;
    if (typeNodeIdIsNone(hir.params[q].ty)) {
      const func = bound.paramFn[q];
      const index = (q - hir.fns[func].params.start) >>> 0;
      if (paramTypeOfFullSignature(self, file, func, index) === null) {
        const [ty, isKnown] = contextualParamTypeAtCheck(self, file, func, index);
        if (!isKnown) return;
        contextuallyTyped = ty;
      }
      if ((hir.params[q].flags & FLAGS_OPTIONAL) !== 0) {
        contextuallyTyped = contextuallyTyped !== null ? optional(self, contextuallyTyped) : null;
      }
    }
  }
  // `getWidenedTypeForVariableLikeDeclaration`. An annotated type isn't widened.
  let widenedType: TypeId = contextuallyTyped ?? typeOfPat(self, file, pat);
  let isAnnotated: boolean;
  if (root.kind === PatParentKind.Var) {
    const d = root.value;
    isAnnotated = typeNodeIdIsSome(hir.varDecls[d].ty);
  } else if (root.kind === PatParentKind.Param) {
    const q = root.value;
    isAnnotated = typeNodeIdIsSome(hir.params[q].ty);
  } else {
    return;
  }
  if (!isAnnotated) widenedType = getWidenedType(self, widenedType);
  if (hir.pats[pat].kind.kind === PatKindTag.Array) {
    checkIterated(self, IterationUse.Destructuring, widenedType, [file, start, end]);
    return;
  }
  if (strict) checkNonNullNonVoidType(self, widenedType, [file, start, end]);
}

/** `checkNonNullNonVoidType` for a declaration, which isn't an entity name. */
function checkNonNullNonVoidType(self: Checker, ty: TypeId, errorNode: [FileId, u32, u32]): void {
  const nonNullType = self.checkNonNullTypeWithReporter(ty, (c, error) => {
    let code: u32;
    switch (error.kind) {
      case NonNullErrorKind.IsUnknown:
        code = 2571;
        break;
      case NonNullErrorKind.IsPossibly:
        if (error.undefined_ && error.null_) {
          code = 2533;
          break;
        }
        if (error.undefined_) {
          code = 2532;
          break;
        }
        code = 2531;
        break;
    }
    errorAt(c, errorNode, code, []);
  });
  if (nonNullType === TYPE_ID_VOID) errorAt(self, errorNode, 2532, []);
}
