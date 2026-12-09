"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWith, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, floatOf, int, letters, subarray } from "dough";
import { isPatternLiteral, typeOfSymbol } from "../../ahead.ts";
import { itoa } from "../../bun-core/fmt.ts";
import { ThrownU32 } from "../../common/records.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import {
  IntrinsicAttributes,
  IntrinsicClassAttributes,
  KNOWN_Boolean,
  KNOWN_Number,
  KNOWN_Object,
  KNOWN_String,
  KNOWN_Symbol,
  ReadonlyArray,
  type SemaAtom,
  atomIsSome,
  empty,
  numberToString,
} from "../atom.ts";
import {
  type Decl,
  DeclKind,
  type MemberOwner,
  MemberOwnerKind,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_TRANSIENT,
  symbolIdIsSome,
} from "../bind/index.ts";
import { aliasSymbolOfType } from "./alias.ts";
import { type Predicate, allTypeParamsOfSymbol } from "./decl.ts";
import { orderOfProperty } from "./errors-access.ts";
import { hasExactOptionalUnassignableProperties } from "./errors-assign.ts";
import { checkerOriginatingImport } from "./errors-call.ts";
import { Line, NOWHERE } from "./explain.ts";
import type { Checker } from "./flow.ts";
import {
  QueryKind,
  atoms,
  baseOfLiteral,
  beginComparison,
  beginScope,
  checkerBound,
  checkerHir,
  checkerIsBoolean,
  checkerTypes,
  clonedTypeParam,
  closeCycle,
  closeCycleAbove,
  data,
  endComparison,
  endScopeAs,
  exprsByKind,
  isArray,
  isArrayOrTuple,
  isEveryTypeUnit,
  isObjectType,
  isReferenceToGlobal,
  isResolving,
  isTuple,
  isUnion,
  isUnit,
  outermostInFlight,
  parts,
  treesOfAnyFile,
} from "./index.ts";
import { instantiate, mapperFrom } from "./instantiate.ts";
import { jsxOpeningLike, jsxType, stringLiteralValue } from "./jsx.ts";
import {
  IGNORE_ERRORS,
  USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE,
  WRITE_TYPE_PARAMETERS_IN_QUALIFIED_NAME,
  propToString,
  quoted,
  typeNamesForErrorDisplay,
  typeToString,
  typeToStringFullyQualified,
  typeToStringWithoutReduction,
  typeToTypeNode,
} from "./print.ts";
import { ThrownTaskOpen } from "./records.ts";
import { getSpellingSuggestion } from "./regexp-scanner.ts";
import {
  REC_BOTH,
  Relater,
  Relation,
  STATE_NONE,
  TERNARY_FALSE,
  type Ternary,
  baseConstraintOf,
  checkerNormalized,
  constraintOf,
  hasNonCircularBaseConstraint,
  hasPrimitiveFlag,
  initialRelationCount,
  isAssignable,
  isInstantiable,
  isIntersection,
  isMutableArrayOrTuple,
  isRelatedToEx,
  isTypeParam,
  recordOverflow,
  reducedApparentTypeAsObject,
  related,
  ternaryHolds,
} from "./relate.ts";
import { declaredHere, spanOfFirstPropDeclaration } from "./related.ts";
import {
  type Members,
  areBaseTypesResolvedByCheck,
  baseTypes,
  checkerHasThisType,
  checkerMembers,
  isNeverIntersection,
  membersAmong,
  typeArguments,
  typeOfProp,
  typeWithThisArgument,
  valueDeclaration,
  writtenName,
} from "./shape.ts";
import { type Arg, ArgKind, Reported, addDiagnostic, newDiagnostic, sinkHeld, stringifyArgs } from "./sink.ts";
import { endOfTypeParam } from "./spans.ts";
import {
  ExprKindTag,
  ExprTag,
  FLAGS_CONST,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_REST,
  FLAGS_STATIC,
  type Flags,
  type FnId,
  MemberKind,
  type PatId,
  PatKindTag,
  type TypeParamId,
  exprIdIsSome,
  isParenthesized,
  memberIdFrom,
  paramIdIsSome,
  patElemIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { NODE_FILE, type Node } from "../node.ts";
import type { FileId } from "../program.ts";
import {
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  type EnumValue,
  EnumValueKind,
  Literalness,
  MAPPER_ID_IDENTITY,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  type Prop,
  PropSourceKind,
  SigDataKind,
  type SigId,
  type SigParam,
  TYPE_ID_BOOLEAN,
  TYPE_ID_MARKER_SUB_FOR_CHECK,
  TYPE_ID_MARKER_SUPER_FOR_CHECK,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNIQUE_LITERAL,
  TypeDataKind,
  type TypeId,
  elemFlagsLabel,
  typeIdIsNever,
} from "../types.ts";
import { listDefault, listDeref } from "../util.ts";

/** `ErrorChain` */
export class ErrorChain implements Value {
  constructor(
    readonly next: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null,
    readonly code: u32,
    readonly args: Lasting<Bytes[]>,
  ) {}
}

/** `errorState` */
export class ErrorState implements Value {
  constructor(
    readonly chain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null,
    /** The number of `relatedInfo` entries. */
    readonly related: usize,
  ) {}

  static default(): ErrorState {
    return new ErrorState(null, 0);
  }
}

/** `reportError` */
export function reportError(self: Checker, r: Pinned<Relater>, code: u32, args: Lasting<Arg[]>): void {
  let bytess = stringifyArgs(self, args);
  if (code === 2326) {
    const chainMessage = r.getChainMessage(0);
    if (chainMessage !== null && (chainMessage === 2353 || chainMessage === 2561)) return;
    // 'x', some elaboration and a return type marker become "The types returned by 'x()'".
    const name = pinned(propertyNameArg(bytess[0]));
    const chainMessage2 = r.getChainMessage(1);
    const returnedBy: [Bytes, Bytes, Bytes] | null =
      chainMessage2 !== null && chainMessage2 === 2204
        ? [NOTHING, name.bytes(), letters("()")]
        : chainMessage2 !== null && chainMessage2 === 2205
          ? [letters("new "), name.bytes(), letters("()")]
          : chainMessage2 !== null && chainMessage2 === 2202
            ? [NOTHING, name.bytes(), letters("(...)")]
            : chainMessage2 !== null && chainMessage2 === 2203
              ? [letters("new "), name.bytes(), letters("(...)")]
              : null;
    if (returnedBy !== null) {
      code = 2201;
      const all = pinned(new Buf());
      for (const item of [returnedBy[0], returnedBy[1], returnedBy[2]] as const) all.add(item);
      bytess[0] = all.bytes();
      r.errorChain = r.chainAfter(2);
    }
    // 'x', some elaboration and 'y' become 'x.y'.
    const chainMessage3 = r.getChainMessage(1);
    if (chainMessage3 !== null && (chainMessage3 === 2326 || chainMessage3 === 2200 || chainMessage3 === 2201)) {
      const head = pinned(propertyNameArg(bytess[0]));
      const chainAfter = r.chainAfter(1);
      const bytes =
        chainAfter !== null ? (chainAfter.it.value.value.args.length > 0 ? kept(chainAfter.it.value.value.args[0]) : null) : null;
      const tail = bytes ?? NOTHING;
      const tail2 = pinned(propertyNameArg(tail));
      r.errorChain = r.chainAfter(2);
      if (code === 2326) code = 2200;
      bytess = [addToDottedName(head.bytes(), tail2.bytes())];
    }
  }
  const old = r.errorChain;
  r.errorChain = null as Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null;
  r.errorChain = Rc.of<ErrorChain, Gc<Ref<ErrorChain>>>(boxed(new ErrorChain(old, code, bytess)));
}

/** `r.errorChain == saveErrorState.errorChain` */
export function isSameChain(
  a: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null,
  b: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null,
): boolean {
  "use inline";
  if (a === null && b === null) return true;
  if (a !== null && b !== null) return a.it === b.it;
  return false;
}

/** `chainDepth` */
export function chainDepth(chain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null): usize {
  "use inline";
  let depth: usize = 0;
  let at = chain;
  for (;;) {
    if (at === null) break;
    depth++;
    at = at.it.value.value.next;
  }
  return depth;
}

/**
 * `createDiagnosticChainFromErrorChain`. The first line is at `level` and each following line is
 * one level deeper. The return type markers are skipped because they're
 * `ElidedInCompatibilityPyramid`.
 */
function linesOf(chain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null, level: u32): Vec<Line> {
  const lines = pinned(new Vec<Line>());
  let at = chain;
  for (;;) {
    if (at === null) break;
    if (!(at.it.value.value.code >= 2202 && at.it.value.value.code <= 2205))
      lines.push(
        new Line(
          at.it.value.value.code,
          at.it.value.value.args.map(x => kept(x)),
          (level + lines.length) >>> 0,
        ),
      );
    at = at.it.value.value.next;
  }
  return lines.moved();
}

/** `getPropertyNameArg` */
function propertyNameArg(name: Bytes): Buf {
  "use inline";
  if (name.length >= 1 && (name[0] === ch('"') || name[0] === ch("'") || name[0] === ch("`")))
    return concat(letters("["), name, letters("]"));
  return Buf.of(name);
}

/** `addToDottedName` */
function addToDottedName(head: Bytes, tail: Bytes): Bytes {
  let open: Bytes;
  let close: Bytes;
  if (startsWithText(head, "new ")) {
    open = letters("(");
    close = letters(")");
  } else {
    open = NOTHING;
    close = NOTHING;
  }
  let pos: usize = 0;
  for (;;) {
    if (startsWithText(cut(tail, pos), "(")) {
      pos++;
    } else if (startsWithText(cut(tail, pos), "new ")) {
      pos += 4;
    } else {
      break;
    }
  }
  const prefix = cut(tail, 0, pos);
  const suffix = cut(tail, pos);
  const dot = startsWithText(suffix, "[") ? NOTHING : letters(".");
  const buffer = pinned(concat(prefix, open, head, close, dot, suffix));
  return buffer.bytes();
}

/** `isConversionOrInterfaceImplementationMessage` */
function isConversionOrInterfaceImplementationMessage(code: u32): boolean {
  "use inline";
  switch (code) {
    case 2420:
    case 2720:
    case 2352:
    case 2788:
    case 2787:
    case 2789:
      return true;
    default:
      return false;
  }
}

/** `visibilityToString` */
export function visibilityToString(flags: Flags): Bytes {
  "use inline";
  if (flags === FLAGS_PRIVATE) return letters("private");
  if (flags === FLAGS_PROTECTED) return letters("protected");
  return letters("public");
}

/** `createDiagnosticChainFromErrorChain(r.errorChain, r.errorNode, r.relatedInfo)` */
export class RelationDiagnostic implements Value {
  constructor(
    readonly at: [FileId, u32, u32],
    /** The first line, at level 0, is the main message. */
    readonly lines: Pinned<Vec<Line>>,
    readonly related: Pinned<Records<Reported>>,
  ) {}

  intoReported(): Pinned<Reported> | null {
    let diagnostic: Pinned<Reported> | null = null;
    const all = this.lines.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const line = all[i];
      const outer = pinned(Reported.new(this.at, line.code, line.args));
      if (diagnostic !== null) outer.messageChain.push(diagnostic);
      diagnostic = outer;
    }
    if (diagnostic === null) return null;
    const reporteds = this.related.all();
    const records = pinned(new Records<Reported>());
    for (const reported of reporteds) {
      if (reported.file === NOWHERE[0]) continue;
      records.push(reported);
    }
    diagnostic.relatedInformation.become(records);
    return diagnostic;
  }
}

/** `checkTypeAssignableTo` */
export function checkTypeAssignableTo(
  self: Checker,
  source: TypeId,
  target: TypeId,
  errorNode: [FileId, u32, u32] | null,
  headMessage: u32 | null,
): boolean {
  return checkTypeAssignableToEx(self, source, target, errorNode, headMessage, null);
}

/** `checkTypeAssignableToEx` */
export function checkTypeAssignableToEx(
  self: Checker,
  source: TypeId,
  target: TypeId,
  errorNode: [FileId, u32, u32] | null,
  headMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  "use inline";
  return checkTypeRelatedToEx(self, source, target, Relation.Assignable, errorNode, headMessage, diagnosticOutput);
}

/** `checkTypeComparableTo` */
export function checkTypeComparableTo(
  self: Checker,
  source: TypeId,
  target: TypeId,
  errorNode: [FileId, u32, u32] | null,
  headMessage: u32 | null,
): boolean {
  "use inline";
  return checkTypeRelatedToEx(self, source, target, Relation.Comparable, errorNode, headMessage, null);
}

/**
 * `checkTypeRelatedToEx`. Reports at most one diagnostic, to `diagnostic_output` if given,
 * otherwise to the sink. Most pairs are related, so a non-reporting run comes first. tsgo has
 * no such run, so this one caches its failures only if it succeeds. Without an `error_node`
 * it's the only run, as in tsgo. An undetermined result counts as related and reports nothing.
 */
export function checkTypeRelatedToEx(
  self: Checker,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  errorNode: [FileId, u32, u32] | null,
  headMessage: u32 | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): boolean {
  const isOutermost = beginComparison(self, errorNode);
  // `isRelatedToEx` calls `getNormalizedType` before any of the rules `isTypeRelatedTo`
  // starts with, and it resolves property types and base types.
  if (source !== target) normalizeForComparison(self, source, target);
  const isTrial = errorNode !== null;
  const isRelated2 = tryIsTypeRelatedTo(self, source, target, relation, isTrial);
  if ((!(isRelated2 instanceof ThrownU32) && isRelated2) || errorNode === null) {
    endComparison(self, isOutermost);
    const y = true as boolean | ThrownU32;
    return isRelated2 instanceof ThrownU32
      ? y instanceof ThrownU32 && isRelated2.error === y.error
      : !(y instanceof ThrownU32) && isRelated2 === y;
  }
  let isRelated: boolean;
  let diagnostic: Pinned<Reported> | null;
  if (isRelated2 instanceof ThrownU32 && errorNode !== null) {
    const code = isRelated2.error;
    const args: Arg = { kind: ArgKind.Type, value: source };
    const args2: Arg = { kind: ArgKind.Type, value: target };
    isRelated = false;
    diagnostic = newDiagnostic(self, errorNode, code, [args, args2]);
  } else {
    if (!(!(isRelated2 instanceof ThrownU32) && !isRelated2 && errorNode !== null)) unreachable();
    const [isRelated3, diagnostic2] = relationDiagnostic(self, source, target, relation, errorNode, headMessage);
    isRelated = isRelated3;
    diagnostic = diagnostic2 !== null ? diagnostic2.intoReported() : null;
  }
  if (diagnostic !== null) reportDiagnostic(self, diagnostic, diagnosticOutput);
  endComparison(self, isOutermost);
  return isRelated;
}

/** The two calls of `getNormalizedType` in `isRelatedToEx`. */
function normalizeForComparison(self: Checker, source: TypeId, target: TypeId): void {
  if (!isObjectType(self, source) || !hasPrimitiveFlag(self, target)) {
    checkerNormalized(self, source, false);
    checkerNormalized(self, target, true);
  }
}

/**
 * `isTypeRelatedTo`. Returns `Err(2859)` if the comparison overflowed (`r.overflow`).
 * `is_trial` means tsgo doesn't compare at this point, see `Relater::stores_failures_locally`.
 */
export function tryIsTypeRelatedTo(
  self: Checker,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  isTrial: boolean,
): boolean | ThrownU32 {
  const tooComplexBefore = self.relationTooComplex;
  self.relationTooComplex = false;
  self.isTrialComparison = isTrial;
  const isRelated = related(self, source, target, relation);
  self.isTrialComparison = false;
  const isTooComplex = self.relationTooComplex;
  self.relationTooComplex = tooComplexBefore;
  if (isTooComplex) return new ThrownU32(2859);
  return isRelated;
}

/** `reportDiagnostic` */
export function reportDiagnostic(self: Checker, diagnostic: Pinned<Reported>, diagnosticOutput: Pinned<Records<Reported>> | null): void {
  "use inline";
  if (diagnosticOutput !== null) {
    diagnosticOutput.push(diagnostic);
    return;
  }
  addDiagnostic(self, diagnostic);
}

/**
 * The `reportErrors` run of `checkTypeRelatedToEx`. Returns whether the two types are related,
 * and the diagnostic if they aren't. `head` is `headMessage`'s code.
 */
export function relationDiagnostic(
  self: Checker,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  errorNode: [FileId, u32, u32],
  head: u32 | null,
): [boolean, RelationDiagnostic | null] {
  const r = pinned(Relater.new(relation, self.cycles, self.scopesBegun));
  r.errorNode = errorNode;
  r.setRelationCount(initialRelationCount(self, relation));
  const isOutermost = beginComparison(self, errorNode[2] !== 0 ? errorNode : null);
  // These two are never a `headMessage`. They're the defaults `reportRelationError` uses when
  // there isn't one.
  const head2 = head !== null && head !== 2322 && head !== 2678 ? head : null;
  // Nested comparisons leave this state for a query's caller. There's no such caller here, so
  // it's restored below.
  const { relationTooComplex: tooComplex, reliability } = self;
  r.headMessage = head2;
  let ternary: Ternary = isRelatedToEx(self, r, source, target, REC_BOTH, STATE_NONE, true);
  // typescript-go only has this run, so an overflow here is what it reports. The earlier run
  // without `reportErrors` can finish sooner, because `relateVariances` only continues to a
  // structural comparison (for its elaboration) with `reportErrors`.
  let overflow: u32 | null = null;
  if (r.overflow) {
    ternary = TERNARY_FALSE;
    r.errorNode = errorNode;
    r.errorChain = null as Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null;
    r.relatedInfo.length = 0;
    overflow = recordOverflow(self, r, source, target);
    if (overflow === null) reportErrorResultsForPair(self, r, source, target, head2);
  }
  // "Likely an incorrect import."
  if (head2 !== null && overflow === null && r.errorChain !== null && !ternaryHolds(ternary)) {
    const sym = checkerOriginatingImport(self, source);
    if (sym !== null) {
      const [module, import_] = sym;
      const imported = typeOfSymbol(self, module);
      if (checkTypeRelatedToEx(self, imported, target, relation, null, null, null)) r.relatedInfo.push(import_);
    }
  }
  self.relationTooComplex = tooComplex;
  self.reliability = reliability;
  let lines: Pinned<Vec<Line>>;
  if (overflow !== null) {
    const types = pinned(vecOf<Pinned<Buf>>([typeToString(self, source), typeToString(self, target)]));
    const line = new Line(overflow, sinkHeld(types), 0);
    lines = vecOf<Line>([line]);
  } else {
    lines = linesOf(r.errorChain, 0);
  }
  const diagnostic: RelationDiagnostic | null =
    !ternaryHolds(ternary) && lines.length !== 0 ? new RelationDiagnostic(r.errorNode, lines, r.relatedInfo.moved()) : null;
  endComparison(self, isOutermost);
  return [ternaryHolds(ternary), diagnostic];
}

/** Returns the message `reportErrorResults` reports for the pair itself under 2684, without elaboration. */
export function relationErrorWithoutElaboration(
  self: Checker,
  source: TypeId,
  target: TypeId,
  errorNode: [FileId, u32, u32],
): RelationDiagnostic {
  const r = pinned(Relater.new(Relation.Assignable, self.cycles, self.scopesBegun));
  r.errorNode = errorNode;
  reportErrorResultsForPair(self, r, source, target, 2684);
  return new RelationDiagnostic(errorNode, linesOf(r.errorChain, 0), r.relatedInfo.moved());
}

function reportErrorResultsForPair(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId, head: u32 | null): void {
  "use inline";
  const source2 = checkerNormalized(self, source, false);
  const target2 = checkerNormalized(self, target, true);
  reportErrorResults(self, r, source, target, source2, target2, head);
}

/**
 * Returns every line of the error that
 * `checkTypeRelatedToEx(source, target, assignableRelation, node, head)` reports, the first at `level`,
 * plus its `relatedInfo`. `head` is `headMessage`'s code. Returns nothing if the two are
 * related or the comparison overflows.
 */
export function relationLinesWithRelated(
  self: Checker,
  source: TypeId,
  target: TypeId,
  head: u32 | null,
  level: u32,
): [Pinned<Vec<Line>>, Pinned<Records<Reported>>] {
  // There's no node because the caller only wants the lines.
  const nowhere = self.task.file ?? 0;
  const diagnostic = relationDiagnostic(self, source, target, Relation.Assignable, [nowhere, 0, 0], head);
  if (diagnostic[1] !== null) {
    const diagnostic2 = diagnostic[1];
    const all = diagnostic2.lines.all();
    for (let i = 0; i < all.length; i++) {
      all[i] = all[i].withLevel((all[i].level + level) >>> 0);
    }
    return [diagnostic2.lines, diagnostic2.related];
  }
  return [new Vec<Line>(), new Records<Reported>()];
}

/**
 * `getParameterNameAtPosition` for callers that have a signature's parameters but not the
 * signature. A rest parameter's name is used in place of its declaration.
 */
export function parameterNameAtPosition(self: Checker, params: Lasting<SigParam[]>, pos: usize): SemaAtom {
  return parameterNameAt(self, null, params, pos);
}

/** `getParameterNameAtPosition`. `params` are `sig`'s parameters. */
export function labeledParameterNameAtPosition(self: Checker, sig: SigId, params: Lasting<SigParam[]>, pos: usize): SemaAtom {
  // Find the function whose parameters are the parameter symbols' `ValueDeclaration`s.
  let declaration: [FileId, FnId] | null;
  outer: for (;;) {
    const sig2 = checkerTypes(self).sig(sig);
    let sigId: SigId;
    switch (sig2.kind) {
      case SigDataKind.Decl:
        declaration = [sig2.file, sig2.func];
        break outer;
      case SigDataKind.Construct:
        declaration = [sig2.file, sig2.func];
        break outer;
      case SigDataKind.WithReturn:
        sigId = sig2.sig;
        break;
      case SigDataKind.DefaultConstruct:
        if (sig2.base !== null) {
          sigId = sig2.base;
          break;
        }
        if (sig2.base === null) {
          declaration = null;
          break outer;
        }
        unreachable();
      case SigDataKind.Synth:
        declaration = null;
        break outer;
    }
    sig = sigId;
  }
  return parameterNameAt(self, declaration, params, pos);
}

/** `declaration` is the function that declares `params`, if the caller has it. */
function parameterNameAt(self: Checker, declaration: [FileId, FnId] | null, params: Lasting<SigParam[]>, pos: usize): SemaAtom {
  const paramCount = params.length - bitOf(params.length > 0 && params[params.length - 1].rest);
  if (pos < paramCount) {
    const name = params[pos].name;
    if (name === 240) {
      // `bindParameter` names a pattern after its index among the declared parameters, and those
      // include `this`.
      const hasThis = declaration !== null && paramIdIsSome(checkerHir(self, declaration[0]).fns[declaration[1]].thisParam);
      return numberedName(self, letters("_"), pos + bitOf(hasThis));
    }
    return name;
  }
  if (paramCount >= params.length) return empty;
  const restParameter = params[paramCount];
  const data2 = data(self, restParameter.ty);
  if (data2.it.kind !== TypeDataKind.Tuple) {
    const name = params[paramCount].name;
    if (name === 240) {
      const hasThis = declaration !== null && paramIdIsSome(checkerHir(self, declaration[0]).fns[declaration[1]].thisParam);
      return numberedName(self, letters("_"), paramCount + bitOf(hasThis));
    }
    return name;
  }
  const flags = data2.it.flags;
  // `getTupleElementLabel`
  const index = pos - paramCount;
  const elementFlags = index < flags.length ? flags[index] : new Wide(0n, 0n);
  if (atomIsSome(elemFlagsLabel(elementFlags))) return elemFlagsLabel(elementFlags);
  if (declaration !== null) {
    const [file, func] = declaration;
    if (restParameter.declaration !== null) {
      const hir = checkerHir(self, file);
      const node = hir.params[hir.fns[func].params.at(paramCount)];
      const hasDotDotDot = (node.flags & FLAGS_REST) !== 0;
      return tupleElementLabelFromBindingElement(self, file, node.pat, hasDotDotDot, index, elementFlags);
    }
  }
  if (
    declaration === null &&
    restParameter.declaration !== null &&
    !elementFlags.and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n))
  ) {
    const name = params[paramCount].name;
    if (name === 240) {
      const hasThis = declaration !== null && paramIdIsSome(checkerHir(self, declaration[0]).fns[declaration[1]].thisParam);
      return numberedName(self, letters("_"), paramCount + bitOf(hasThis));
    }
    return name;
  }
  const atoms2 = atoms(self);
  const name = params[paramCount].name;
  let atom: SemaAtom;
  if (name === 240) {
    const hasThis = declaration !== null && paramIdIsSome(checkerHir(self, declaration[0]).fns[declaration[1]].thisParam);
    atom = numberedName(self, letters("_"), paramCount + bitOf(hasThis));
  } else {
    atom = name;
  }
  return numberedName(self, atoms2.bytes(atom), index);
}

/** `getTupleElementLabelFromBindingElement`. `pat` is `node.Name()`. */
export function tupleElementLabelFromBindingElement(
  self: Checker,
  file: FileId,
  pat: PatId,
  hasDotDotDot: boolean,
  index: usize,
  elementFlags: Wide,
): SemaAtom {
  const hir = checkerHir(self, file);
  const kind = hir.pats[pat].kind;
  if (kind.kind === PatKindTag.Ident) {
    const name = kind.value;
    const text = atoms(self).bytes(name);
    if (hasDotDotDot) {
      if (!elementFlags.and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n))) return name;
      return numberedName(self, text, index);
    }
    if (!elementFlags.and(ELEM_FLAGS_REQUIRED.or(ELEM_FLAGS_OPTIONAL)).equals(new Wide(0n, 0n))) return name;
    return atoms(self).intern(concat(text, letters("_n")).bytes());
  }
  if (kind.kind === PatKindTag.Array) {
    const elements = kind.value;
    if (hasDotDotDot) {
      const fromStart = elements.start;
      const end = (elements.start + elements.len) >>> 0;
      const last = fromStart < end ? patElemIdFrom(end - 1 - 0) : null;
      const rest = last !== null && hir.patElems[last].isRest ? last : null;
      const elementCount = elements.len - bitOf(rest !== null);
      if (index < elementCount) {
        const element = hir.patElems[elements.at(index)];
        if (hir.pats[element.pat].kind.kind !== PatKindTag.Missing) {
          return tupleElementLabelFromBindingElement(self, file, element.pat, element.isRest, index, elementFlags);
        }
      } else if (rest !== null) {
        return tupleElementLabelFromBindingElement(self, file, hir.patElems[rest].pat, true, index - elementCount, elementFlags);
      }
    }
  }
  return numberedName(self, letters("arg"), index);
}

/** `name + "_" + strconv.Itoa(index)` */
function numberedName(self: Checker, name: Bytes, index: usize): SemaAtom {
  const digits = itoa<usize>(index);
  return atoms(self).intern(concat(name, letters("_"), digits).bytes());
}

/** `typePredicateToString` */
export function typePredicateText(self: Checker, predicate: Predicate): Buf {
  const text = pinned(new Buf());
  if (predicate.asserts) text.addShort(0x2073747265737361n, 8);
  if (predicate.param !== null) {
    text.add(atoms(self).bytes(predicate.name));
  } else {
    text.addShort(0x73696874n, 4);
  }
  const ty = predicate.ty;
  if (ty !== null) {
    const flags = USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE | IGNORE_ERRORS | WRITE_TYPE_PARAMETERS_IN_QUALIFIED_NAME;
    text.addShort(0x20736920n, 4);
    const buffer = pinned(typeToTypeNode(self, ty, null, flags, null));
    text.add(buffer.bytes());
  }
  return text.moved();
}

/** `valueToString` of an enum member's value. */
export function enumValueText(self: Checker, value: EnumValue): Buf {
  if (value.kind === EnumValueKind.String) {
    const text = value.value;
    const text2 = atoms(self).bytes(text);
    return quoted(text2, ch('"'), false);
  }
  const bits = value.value;
  return numberToString(floatOf(bits));
}

/** `getPropertiesOfType`. For a union, returns the properties every member has. */
export function propertiesOfType(self: Checker, ty: TypeId): Lasting<Pinned<Prop>[]> {
  "use inline";
  const ty2 = reducedApparentTypeAsObject(self, ty);
  const members = checkerMembers(self, ty2);
  if (members !== null) return members.resolved.shape.props;
  return [];
}

/** `getSpellingSuggestionForName(name, properties, SymbolFlagsValue)` */
export function suggestedProperty(self: Checker, name: Bytes, properties: Lasting<Pinned<Prop>[]>): usize | null {
  // `compareSymbols` breaks ties between equally close candidates.
  const order = pinned(new Vec<[u8, [boolean, u32, u32]]>());
  order.reserve(properties.length);
  for (const property of properties) {
    order.push(orderOfProperty(self, property));
  }
  // `getCandidateName`
  const getName = (i: usize): Bytes => {
    const name = writtenName(self, properties[i].name);
    if (name.length >= 1 && (name[0] === ch('"') || name[0] === 254)) return OF_TEXT_TABLE;
    return name;
  };
  const compare = (a: usize, b: usize): int => {
    const item = order.room[a];
    const orderItem = order.room[b];
    const x = item[0];
    const orderItemX = orderItem[0];
    const pair = item[1];
    const orderItemPair = orderItem[1];
    const pairX = pair[0];
    const orderItemPairX = orderItemPair[0];
    const x2 = pair[1];
    const x3 = orderItemPair[1];
    const x4 = pair[2];
    const x5 = orderItemPair[2];
    const name = getName(a);
    return (
      orderOf(x, orderItemX) || bitOf(pairX) - bitOf(orderItemPairX) || orderOf(x2, x3) || orderOf(x4, x5) || orderOfBytes(name, getName(b))
    );
  };
  return getSpellingSuggestion(name, [0, properties.length], getName, compare);
}

/** `getSuggestedTypeForNonexistentStringLiteralType` */
function suggestedStringLiteralType(self: Checker, source: TypeId, target: TypeId): TypeId | null {
  const types = parts(self, target);
  const getName = (i: usize): Bytes => {
    const f = (t: TypeId): Bytes | null => {
      const atoms2 = atoms(self);
      const literalValue = stringLiteralValue(self, t);
      if (literalValue === null) return null;
      return atoms2.bytes(literalValue);
    };
    return f(types[i]) ?? NOTHING;
  };
  const f = (t: TypeId): Bytes | null => {
    const atoms2 = atoms(self);
    const literalValue = stringLiteralValue(self, t);
    if (literalValue === null) return null;
    return atoms2.bytes(literalValue);
  };
  const name = f(source);
  if (name === null) return null;
  const spellingSuggestion = getSpellingSuggestion(name, [0, types.length], getName, (a, b) => orderOf(a, b));
  return spellingSuggestion !== null ? types[spellingSuggestion] : null;
}

/** `t.alias != nil` */
export function hasAlias(self: Checker, t: TypeId): boolean {
  return aliasSymbolOfType(self, t) !== null;
}

/** `getSingleBaseForNonAugmentingSubtype` */
export function singleBaseForNonAugmentingSubtype(self: Checker, ty: TypeId): TypeId | null {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return null;
  const target = tyData.it.target;
  // `CachedTypeKindEquivalentBaseType`
  const known = self.p.equivalentBaseTypes.lookUp(self.task, ty);
  if (known !== undefined) return known;
  // `ObjectFlagsIdenticalBaseTypeCalculated` is set before the base types are requested, so a
  // recursive query gets nil.
  const result = self.identicalBaseTypesInProgress.all().find(item => item[0] === ty) ?? null;
  if (result !== null) {
    const height = result[1];
    closeCycleAbove(self, height);
    return null;
  }
  let hasHeritageClause: boolean = false;
  let extendsEntityName: boolean = true;
  let hasMembers: boolean = false;
  const decls = listDeref<[FileId, Decl]>(self.files.declsOf(target));
  for (const [file, decl] of decls) {
    const hir = treesOfAnyFile(self, file).hir;
    if (decl.kind === DeclKind.Class) {
      const c = decl.value;
      const class_ = hir.classes[c];
      // `getMembersOfSymbol`: type parameters, the constructor, and every non-static
      // member.
      let isEmpty = !class_.typeParams.isEmpty();
      if (!isEmpty) {
        const from = class_.members.start;
        const end = (class_.members.start + class_.members.len) >>> 0;
        isEmpty = anyFrom(from, end, i => {
          const m = memberIdFrom(i);
          return (hir.members[m].flags & FLAGS_STATIC) === 0 && hir.members[m].kind !== MemberKind.StaticBlock;
        });
      }
      hasMembers ||= isEmpty;
      if (exprIdIsSome(class_.extends_)) {
        hasHeritageClause = true;
        const kind = fileInCheckedKind(hir, class_.extends_);
        extendsEntityName = (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot) && !isParenthesized(hir, class_.extends_);
      }
    } else if (decl.kind === DeclKind.Interface) {
      const i = decl.value;
      hasMembers ||= !hir.interfaces[i].typeParams.isEmpty() || !hir.interfaces[i].members.isEmpty();
      hasHeritageClause ||= !hir.interfaces[i].extends_.isEmpty();
    }
  }
  const scope = beginScope(self);
  // FOR SPEED: without a heritage clause `getBaseTypes` resolves nothing and finds nothing.
  let base: u32 | null;
  let isFinal: boolean;
  if (!hasHeritageClause || !extendsEntityName || !checkerHasThisType(self, target)) {
    // `ObjectFlagsReference`
    base = null;
    isFinal = true;
  } else {
    self.identicalBaseTypesInProgress.push([ty, self.stack.length]);
    const wasResolving = isResolving(self, { kind: QueryKind.Bases, value: target });
    // A single checker would have resolved the base types already, so this task is
    // repeating that resolution. Only the declaring file's task knows whether the original
    // resolution started here with the flag set, and it reports 2310 if it didn't.
    // `checkClassLikeDeclaration` does start here, because it checks the heritage clause's
    // type arguments first, so treat this as a recursive query.
    const isRepeated = wasResolving && areBaseTypesResolvedByCheck(self, target);
    // That file's task may not have reached this point yet. It would then read what this
    // task stores and never report 2310.
    if (isRepeated) {
      const from = outermostInFlight(self, { kind: QueryKind.Bases, value: target }, 0);
      if (from !== null) closeCycle(self, from);
    }
    const bases = isRepeated ? listDefault<TypeId>() : baseTypes(self, target);
    const foundCycle = wasResolving && !isRepeated && self.foundCycle;
    const all = listDeref<TypeId>(bases);
    let base2: TypeId | null = null;
    if (all.length === 1) {
      let base3: TypeId = all[0];
      if (!hasMembers) {
        const args = typeArguments(self, ty);
        const params = allTypeParamsOfSymbol(self, target);
        if (listDeref<TypeId>(params).length !== 0 && args.length >= listDeref<TypeId>(params).length) {
          const mapper = mapperFrom(self, listDeref<TypeId>(params), subarray(args, 0, listDeref<TypeId>(params).length));
          base3 = instantiate(self, base3, mapper);
        }
        if (args.length > listDeref<TypeId>(params).length && args.length > 0) {
          const thisArgument = args[args.length - 1];
          base3 = typeWithThisArgument(self, base3, thisArgument);
        }
        base2 = base3;
      }
    }
    if (self.identicalBaseTypesInProgress.length > 0) self.identicalBaseTypesInProgress.pop();
    // When `pushTypeResolution` fails, `getBaseTypes` returns `resolvedBaseTypes` as is,
    // and results derived from it are final. Otherwise `base` is final only if it was
    // computed from the cached base types.
    const cached = self.p.baseTypes.get(self.task, target);
    const isFinal2 = hasMembers || foundCycle || (cached !== null && isSameList<u32>(cached, listDeref<TypeId>(bases), (x, y) => x === y));
    base = base2;
    isFinal = isFinal2;
  }
  const endScope = endScopeAs(self, scope, !isFinal);
  if (!(endScope instanceof ThrownTaskOpen)) {
    return self.p.equivalentBaseTypes.insert(self.task, ty, base, endScope);
  }
  return base;
}

/** `reportErrorResults` */
export function reportErrorResults(
  self: Checker,
  r: Pinned<Relater>,
  originalSource: TypeId,
  originalTarget: TypeId,
  source: TypeId,
  target: TypeId,
  head: u32 | null,
): void {
  const sourceBase = singleBaseForNonAugmentingSubtype(self, originalSource);
  const targetBase = singleBaseForNonAugmentingSubtype(self, originalTarget);
  const source2 = hasAlias(self, originalSource) || sourceBase !== null ? originalSource : source;
  const target2 = hasAlias(self, originalTarget) || targetBase !== null ? originalTarget : target;
  if (isObjectType(self, source2) && isObjectType(self, target2)) tryElaborateArrayLikeErrors(self, r, source2, target2, true);
  const it = data(self, source2).it;
  const isJsx = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.JsxAttributes;
  if (isObjectType(self, source2) && hasPrimitiveFlag(self, target2)) {
    tryElaborateErrorsForPrimitivesAndObjects(self, r, source2, target2);
  } else if (isReferenceToGlobal(self, source2, KNOWN_Object, 0)) {
    reportError(self, r, 2696, []);
  } else if (isJsx && isIntersection(self, target2)) {
    const file = r.errorNode[0];
    const location = enclosingJsxElement(self, r.errorNode);
    const data2 = data(self, target2);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const parts = data2.it.value;
      const a = jsxType(self, file, location, IntrinsicAttributes);
      const b = jsxType(self, file, location, IntrinsicClassAttributes);
      if (a !== null && b !== null && (parts.includes(a) || parts.includes(b))) return;
    }
  } else if (isNeverIntersection(self, originalTarget)) {
    const neverIntersection = whyNeverIntersection(self, originalTarget);
    if (neverIntersection !== null) {
      const [code, prop] = neverIntersection;
      const intersection = pinned(typeToStringWithoutReduction(self, originalTarget));
      const args: Arg = { kind: ArgKind.Bytes, value: intersection.bytes() };
      const args2: Arg = { kind: ArgKind.Prop, value: prop };
      reportError(self, r, code, [args, args2]);
    }
  }
  reportRelationError(self, r, head, source2, target2);
  const data2 = data(self, source2);
  if (data2.it.kind === TypeDataKind.TypeParam) {
    const { first: file, second: tp } = data2.it;
    if (constraintOf(self, source2) === null && syntheticParamHasNonCircularConstraint(self, source2, [file, tp], target2)) {
      const constraint = pinned(typeToString(self, target2));
      const at = spanOfTypeParameterDeclaration(self, file, tp);
      r.relatedInfo.push(newDiagnostic(self, at, 2208, [{ kind: ArgKind.Bytes, value: constraint.bytes() }]));
    }
  }
}

/**
 * Returns the location `getJsxNamespaceAt` resolves names from for `error_node`: the opening
 * of the innermost enclosing JSX element, or `Node::FILE` if there is none.
 */
function enclosingJsxElement(self: Checker, errorNode: [FileId, u32, u32]): Node {
  const [file, start, end] = errorNode;
  if (end === 0) return NODE_FILE;
  const hir = checkerHir(self, file);
  const byKind = exprsByKind(self, file);
  const all = byKind.of(ExprTag.Jsx);
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    if (!(hir.exprs[item].pos <= start && start < hir.exprs[item].end)) continue;
    const key = hir.exprs[item].pos;
    if (top === null || orderOf(key, top) >= 0) {
      best = item;
      top = key;
    }
  }
  if (best !== null) return jsxOpeningLike(self, file, best);
  return NODE_FILE;
}

/**
 * `hasNonCircularBaseConstraint` of `reportErrorResults`'s `syntheticParam`. That's a clone of
 * the type parameter `source` (declared at `declared`) whose constraint is `target` with
 * `source` replaced by the clone.
 */
function syntheticParamHasNonCircularConstraint(self: Checker, source: TypeId, declared: [FileId, TypeParamId], target: TypeId): boolean {
  // `cloneTypeParameter`. Results computed for a clone are cached, so each target gets its
  // own clone.
  const targetMapper = mapperFrom(self, [source], [target]);
  const copy_ = clonedTypeParam(self, declared[0], declared[1], targetMapper);
  const toCopy = mapperFrom(self, [source], [copy_]);
  // A cycle through the clone tells us nothing about the enclosing in-progress resolutions.
  const cycles = self.cycles;
  const cycles2 = self.cycleAt;
  // `getIntersectionTypeEx` requests the clone's constraint for `T & {}` before the clone has
  // one. tsgo caches that result, and so do we.
  const scope = beginScope(self);
  const constraint = instantiate(self, target, toCopy);
  const stored = endScopeAs(self, scope, false);
  if (!(stored instanceof ThrownTaskOpen)) {
    const constraint2: TypeId | null = constraint;
    self.p.typeParamConstraints.insert(self.task, copy_, constraint2, stored);
  }
  const mayExtend = hasNonCircularBaseConstraint(self, copy_);
  self.cycles = cycles;
  self.cycleAt = cycles2;
  return mayExtend;
}

/**
 * `getErrorRangeForNode` of `symbol.Declarations[0]` for `file`'s type parameter `tp`. That's
 * the whole declaration, including a leading `const`, `in` or `out`.
 */
export function spanOfTypeParameterDeclaration(self: Checker, file: FileId, tp: TypeParamId): [FileId, u32, u32] {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // Two occurrences of `infer U` declare one type parameter.
  const symbol = bound.typeParamSymbol[tp];
  let first: TypeParamId | null;
  if (symbolIdIsSome(symbol)) {
    const all = bound.symbol(symbol).decls;
    let found: u32 | null = null;
    for (const item of all) {
      const typeParamId = item.kind === DeclKind.TypeParam ? item.value : null;
      if (typeParamId !== null) {
        found = typeParamId;
        break;
      }
    }
    first = found;
  } else {
    first = null;
  }
  const tp2 = first ?? tp;
  let start: usize = hir.typeParams[tp2].pos;
  if ((hir.typeParams[tp2].flags & (FLAGS_CONST | FLAGS_IN | FLAGS_OUT)) !== 0) {
    for (;;) {
      const all = cowDeref_U8s(hir.text);
      if (start > all.length) break;
      const before = trimAsciiEnd(cut(all, 0, start));
      let modifier: Bytes | null = null;
      for (const item of [MODIFIERS[0], MODIFIERS[1], MODIFIERS[2]] as const) {
        if (endsWith(before, item)) {
          modifier = item;
          break;
        }
      }
      if (modifier === null) break;
      start = before.length - modifier.length;
    }
  }
  return [file, start >>> 0, endOfTypeParam(self, file, tp2)];
}

const MODIFIERS: [Bytes, Bytes, Bytes] = [letters("const"), letters("in"), letters("out")];

/**
 * Returns the property that makes the intersection `ty` uninhabited, and the code that reports
 * it (18031 or 18032).
 */
export function whyNeverIntersection(self: Checker, ty: TypeId): [u32, Pinned<Prop>] | null {
  const tyMembers = checkerMembers(self, ty);
  if (tyMembers === null) return null;
  // `isDiscriminantWithNeverType`
  for (const prop of tyMembers.resolved.shape.props) {
    const source = prop.source;
    if (source.kind !== PropSourceKind.Intersected) continue;
    const parts = source.second;
    if ((prop.flags & PROP_FLAGS_OPTIONAL) !== 0) continue;
    // tsc tests for `CheckFlagsNonUniformAndLiteral` without `CheckFlagsHasNeverType`
    // before it calls `getTypeOfSymbol(prop)`. `createUnionOrIntersectionProperty` sets
    // those flags from the constituents' property types. Also FOR SPEED: few properties
    // shared by two members get that far, and each one's type is a new intersection.
    const list = pinned(new Vec<u32>(64));
    for (const part of parts) {
      list.push(typeOfProp(self, part, MAPPER_ID_IDENTITY));
    }
    const holds = !list.all().some(x => typeIdIsNever(x) && x !== TYPE_ID_UNIQUE_LITERAL) && list.all().some(x => x !== list.room[0]);
    const holds2 = holds && list.all().some(x => checkerIsBoolean(self, x) || isPatternLiteral(self, x) || isEveryTypeUnit(self, x));
    if (holds2 && typeIdIsNever(typeOfProp(self, prop, tyMembers.mapper))) return [18031, prop];
  }
  // `isConflictingPrivateProperty`
  const props = tyMembers.resolved.shape.props;
  const found =
    props.find(
      item => item.source.kind === PropSourceKind.Intersected && (item.flags & PROP_FLAGS_PRIVATE) !== 0 && valueDeclaration(item) === null,
    ) ?? null;
  return found !== null ? [18032, found] : null;
}

/** `typeCouldHaveTopLevelSingletonTypes` */
function mayHaveTopLevelSingletonTypes(self: Checker, t: TypeId, depth: u32): boolean {
  if (checkerIsBoolean(self, t)) return false;
  const data2 = data(self, t);
  if (data2.it.kind === TypeDataKind.Union || data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    return parts.some(x => mayHaveTopLevelSingletonTypes(self, x, (depth + 1) >>> 0));
  }
  if (isInstantiable(self, t) && depth < 16) {
    const constraint = constraintOf(self, t);
    if (constraint !== null && constraint !== t) return mayHaveTopLevelSingletonTypes(self, constraint, (depth + 1) >>> 0);
  }
  if (isUnit(self, t)) return true;
  const data3 = data(self, t);
  return data3.it.kind === TypeDataKind.Template || data3.it.kind === TypeDataKind.StringMapping;
}

/** `reportRelationError` */
export function reportRelationError(self: Checker, r: Pinned<Relater>, message: u32 | null, source: TypeId, target: TypeId): void {
  "use cold";
  const [sourceType, targetType]: [Pinned<Buf>, Pinned<Buf>] = typeNamesForErrorDisplay(self, source, target);
  let generalizedSource: TypeId = source;
  let generalizedSourceType: Pinned<Buf> = sourceType.clone();
  // `isLiteralType`
  if (!typeIdIsNever(target) && isEveryTypeUnit(self, source) && !mayHaveTopLevelSingletonTypes(self, target, 0)) {
    generalizedSource = baseOfLiteral(self, source);
    generalizedSourceType = typeToStringFullyQualified(self, generalizedSource);
  }
  const sourceName: Arg = { kind: ArgKind.Bytes, value: sourceType.bytes() };
  const generalizedSourceName: Arg = { kind: ArgKind.Bytes, value: generalizedSourceType.bytes() };
  const targetName: Arg = { kind: ArgKind.Bytes, value: targetType.bytes() };
  // For `T[K]`, test `T` instead, unless the source is an indexed access too.
  const targetData = data(self, target);
  const s = data(self, source);
  const isTypeParameter =
    targetData.it.kind === TypeDataKind.IndexedAccess && s.it.kind !== TypeDataKind.IndexedAccess
      ? isTypeParam(self, targetData.it.obj)
      : isTypeParam(self, target);
  if (isTypeParameter && target !== TYPE_ID_MARKER_SUPER_FOR_CHECK && target !== TYPE_ID_MARKER_SUB_FOR_CHECK) {
    const constraint = baseConstraintOf(self, target);
    if (constraint !== null && isAssignable(self, generalizedSource, constraint)) {
      const args: Arg = { kind: ArgKind.Type, value: constraint };
      reportError(self, r, 5075, [generalizedSourceName, targetName, args]);
    } else if (constraint !== null && isAssignable(self, source, constraint)) {
      const args: Arg = { kind: ArgKind.Type, value: constraint };
      reportError(self, r, 5075, [sourceName, targetName, args]);
    } else {
      // This replaces everything reported so far.
      r.errorChain = null;
      reportError(self, r, 5082, [targetName, generalizedSourceName]);
    }
  }
  let message2: u32;
  if (message === null && r.relation === Relation.Comparable) {
    message2 = 2678;
  } else if (message === null && isSame(sourceType.bytes(), targetType.bytes())) {
    message2 = 2719;
  } else if (message === null && hasExactOptionalUnassignableProperties(self, source, target)) {
    message2 = 2375;
  } else if (message === null) {
    if (isUnion(self, target)) {
      const suggested = suggestedStringLiteralType(self, source, target);
      if (suggested !== null) {
        const args: Arg = { kind: ArgKind.Type, value: suggested };
        reportError(self, r, 2820, [generalizedSourceName, targetName, args]);
        return;
      }
    }
    message2 = 2322;
  } else if (message !== null && message === 2345 && hasExactOptionalUnassignableProperties(self, source, target)) {
    message2 = 2379;
  } else {
    if (message === null) unreachable();
    message2 = message;
  }
  const isReplaceableMessage = !isConversionOrInterfaceImplementationMessage(message2);
  const chainMessage = r.getChainMessage(0);
  const isAlreadyReported =
    (chainMessage !== null && (chainMessage === 2353 || chainMessage === 2561)) ||
    (chainMessage !== null && (chainMessage === 2859 || chainMessage === 0x1008)
      ? r.chainArgsMatch([generalizedSourceType.bytes(), targetType.bytes()])
      : chainMessage !== null && chainMessage === 2741
        ? isReplaceableMessage && r.chainArgsMatch([null, generalizedSourceType.bytes(), targetType.bytes()])
        : chainMessage !== null &&
          (chainMessage === 2740 || chainMessage === 2739) &&
          isReplaceableMessage &&
          r.chainArgsMatch([generalizedSourceType.bytes(), targetType.bytes()]));
  if (!isAlreadyReported) {
    reportError(self, r, message2, [generalizedSourceName, targetName]);
  }
}

/** `tryElaborateArrayLikeErrors` */
function tryElaborateArrayLikeErrors(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId, report: boolean): boolean {
  const sourceData = data(self, source);
  const isReadonly =
    sourceData.it.kind === TypeDataKind.Tuple ? sourceData.it.readonly : isReferenceToGlobal(self, source, ReadonlyArray, 1);
  if (isReadonly && isMutableArrayOrTuple(self, target)) {
    if (report) {
      reportError(self, r, 0x1008, [
        { kind: ArgKind.Type, value: source },
        { kind: ArgKind.Type, value: target },
      ]);
    }
    return false;
  }
  if (isTuple(self, source)) return isArrayOrTuple(self, target);
  if (isTuple(self, target)) return isArray(self, source);
  return true;
}

/** `tryElaborateErrorsForPrimitivesAndObjects` */
function tryElaborateErrorsForPrimitivesAndObjects(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId): void {
  let wrapper: SemaAtom;
  if (target === TYPE_ID_STRING) {
    wrapper = KNOWN_String;
  } else if (target === TYPE_ID_NUMBER) {
    wrapper = KNOWN_Number;
  } else if (target === TYPE_ID_BOOLEAN) {
    wrapper = KNOWN_Boolean;
  } else if (target === TYPE_ID_SYMBOL) {
    wrapper = KNOWN_Symbol;
  } else {
    return;
  }
  if (isReferenceToGlobal(self, source, wrapper, 0)) {
    reportError(self, r, 2692, [
      { kind: ArgKind.Type, value: target },
      { kind: ArgKind.Type, value: source },
    ]);
  }
}

/**
 * The part of `hasExcessProperties` that handles an `errorNode` in a JSX opening element.
 * Reports 2551 or 2339.
 */
export function reportUnknownJsxAttribute(self: Checker, r: Pinned<Relater>, prop: Pinned<Prop>, errorTarget: TypeId): void {
  // `getSuggestedSymbolForNonexistentJSXAttribute`
  const properties = propertiesOfType(self, errorTarget);
  const name = pinned(propToString(self, prop));
  const specific = isText(name.bytes(), "for") ? letters("htmlFor") : isText(name.bytes(), "class") ? letters("className") : null;
  const x =
    specific !== null
      ? positionFrom(0, properties.length, i => {
          return isSame(writtenName(self, properties[i].name), specific);
        })
      : null;
  const suggested = x ?? suggestedProperty(self, name.bytes(), properties);
  const args: Arg = { kind: ArgKind.Bytes, value: name.bytes() };
  const args2: Arg = { kind: ArgKind.Type, value: errorTarget };
  if (suggested !== null) {
    reportError(self, r, 2551, [args, args2, { kind: ArgKind.Prop, value: properties[suggested] }]);
    return;
  }
  reportError(self, r, 2339, [args, args2]);
}

/** `reportUnmatchedProperty`. `unmatched` is the non-empty result of `getUnmatchedProperties`. */
export function reportUnmatchedProperty(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  sm: Members,
  unmatched: Lasting<Pinned<Prop>[]>,
): void {
  const first = unmatched[0];
  // Two `#x` with the same spelling are distinct members. `getSymbolNameForPrivateIdentifier` has the id of the
  // class's symbol, which isn't the binder's if a declaration in another file merges with it.
  if (atoms(self).isPrivateName(first.name)) {
    const sourceData = data(self, source);
    if (sourceData.it.kind === TypeDataKind.Ref) {
      const class_ = sourceData.it.target;
      const classFlags = self.files.flags(class_);
      if ((classFlags & SYM_FLAGS_CLASS) !== 0 && (classFlags & SYM_FLAGS_TRANSIENT) === 0) {
        const privateText = writtenName(self, first.name);
        const all = sm.resolved.shape.props;
        let found: boolean = false;
        for (const item of all) {
          let same = isSame(writtenName(self, item.name), privateText);
          if (same) {
            const source = item.source;
            done2: {
              if (source.kind === PropSourceKind.Symbol) {
                const sym = source.value;
                const found = membersAmong(listDeref(self.files.declsOf(sym)))
                  .all()
                  .some(([file, m]) => {
                    const bound = checkerBound(self, file);
                    const x = bound.memberOwner[m] as MemberOwner;
                    return x.kind === MemberOwnerKind.Class && self.files.sym(file, bound.classSymbol[x.value]).equals(class_);
                  });
                if (found) {
                  same = true;
                  break done2;
                }
              }
              same = false;
            }
          }
          if (same) {
            found = true;
            break;
          }
        }
        if (found) {
          const targetData = data(self, target);
          const targetName: Arg =
            targetData.it.kind === TypeDataKind.Ref
              ? { kind: ArgKind.Sym, value: targetData.it.target }
              : { kind: ArgKind.Type, value: target };
          reportError(self, r, 18015, [{ kind: ArgKind.Bytes, value: privateText }, { kind: ArgKind.Sym, value: class_ }, targetName]);
          return;
        }
      }
    }
  }
  if (unmatched.length === 1) {
    const prop = unmatched[0];
    const [sourceType, targetType]: [Pinned<Buf>, Pinned<Buf>] = typeNamesForErrorDisplay(self, source, target);
    const name = pinned(propToString(self, prop));
    const args: Arg = { kind: ArgKind.Bytes, value: name.bytes() };
    const args2: Arg = { kind: ArgKind.Bytes, value: sourceType.bytes() };
    const args3: Arg = { kind: ArgKind.Bytes, value: targetType.bytes() };
    reportError(self, r, 2741, [args, args2, args3]);
    const declarationSpan = spanOfFirstPropDeclaration(self, prop);
    if (declarationSpan !== null) {
      r.relatedInfo.push(declaredHere(self, declarationSpan, name));
      return;
    }
    return;
  }
  if (tryElaborateArrayLikeErrors(self, r, source, target, false)) {
    const [sourceType, targetType]: [Pinned<Buf>, Pinned<Buf>] = typeNamesForErrorDisplay(self, source, target);
    const listed = unmatched.length > 5 ? 4 : unmatched.length;
    const names = pinned(roomy<Pinned<Buf>>(listed));
    for (let i = 0; i < listed; i++) {
      const prop = unmatched[i];
      names.push(propToString(self, prop));
    }
    const names2 = pinned(new Buf());
    let isFirst = true;
    for (const name of names.all()) {
      if (!isFirst) names2.addShort(0x202cn, 2);
      isFirst = false;
      names2.add(name.bytes());
    }
    const args: Arg = { kind: ArgKind.Bytes, value: sourceType.bytes() };
    const args2: Arg = { kind: ArgKind.Bytes, value: targetType.bytes() };
    const args3: Arg = { kind: ArgKind.Bytes, value: names2.bytes() };
    if (unmatched.length > 5) {
      const more: Arg = { kind: ArgKind.Number, value: unmatched.length - 4 };
      reportError(self, r, 2740, [args, args2, args3, more]);
      return;
    }
    reportError(self, r, 2739, [args, args2, args3]);
  }
}
