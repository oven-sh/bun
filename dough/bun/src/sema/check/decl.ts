"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import {
  numberAbs,
  numberCopysign,
  numberFract,
  numberIsFinite,
  numberIsInfinite,
  numberIsSignNegative,
  numberMulAdd,
} from "../../../rust/formatting.ts";
import { i64OfFloat, overflowingAddU64, u64OfFloat, unsignedAbsI64 } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, either, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, exactCopy, isSameList, mappedList, pinned, roomy, searchBy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, bitsOf, ch, clz64, floatOf, i64, int, letters, rawEquals, subarray, u64, wrapI64, wrapU64 } from "dough";
import {
  AliasTargetKind,
  CheckerAsEntityNameLookup,
  GET_INDEX_TYPE_EX_TABLE,
  type Reported,
  aliasTargetSymbol,
  builtinIteratorReturn,
  checkThisExpression,
  checkerUnion,
  getGlobalTypeAliasSymbol,
  getSymbol,
  getSymbolFlags,
  getWidenedType,
  intersection,
  intersectionWithAlias,
  isPatternLiteral,
  noteErrorIn,
  resolveAlias,
  resolveEntityName,
  resolveExternalModuleSymbol,
  resolveIdentifier,
  resolveParameterSymbolOnRequest,
  resolveSymbol,
  returnTypeOfFn,
  returnTypeOfFnUncached,
  scopeIdFrom,
  siblingAccessor,
  typeOfAliasTarget,
  typeOfExpr,
  typeOfParam,
  typeOfSymbol,
  typeOfThisParameter,
  unionReduced,
} from "../../ahead.ts";
import { arenaBoxFrom_134 } from "../../bun-alloc/index.ts";
import { pushWtf8 } from "../../bun-core/string/immutable/wtf8-text.ts";
import { atomEq, boolEq, parts2Eq, u32Cmp } from "../../common/answers.ts";
import { ThrownU32 } from "../../common/records.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  ATOM_NONE,
  Capitalize,
  KNOWN_Array,
  KNOWN_Function,
  KNOWN_Record,
  KNOWN_const,
  KNOWN_this,
  Lowercase,
  NoInfer,
  ReadonlyArray,
  type SemaAtom,
  SymbolConstructor,
  Uncapitalize,
  Uppercase,
  atomIsNone,
  atomIsSome,
  empty as atomEmpty,
} from "../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  type InferPosition,
  InferPositionKind,
  MemberOwnerKind,
  ParentKind,
  PatParentKind,
  SCOPE_ID_NONE,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONST,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  declTypeParamsOfClassOrInterface,
  equalsDecl,
  scopeIdIsNone,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { aliasForTypeNode, instantiateWithAlias, withAlias, withAliasForTypeNode } from "./alias.ts";
import { isCompiledFile, isDeclaredInPlaceOfBunTypes, isInferredFile, moduleOptions } from "./aot/compiled-file.ts";
import { diagnosticSubjectDefault, memberContainer } from "./aot/diagnostic-subject.ts";
import { ALL_RUN_TIME_INPUTS, READS_OTHER_FILE_OR_VARIABLE, isLeftToRunTime, runTimeInputsOfOperator } from "./aot/enum-constants.ts";
import {
  emptyTypeArgumentListOfImportType,
  isContextSensitive,
  isRenamedTypeParam,
  newTypeParamName,
  singleCallSignature,
  withTypeArguments,
} from "./call.ts";
import { assignedContextualSignature, contextualType, takesContext } from "./context.ts";
import { enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import { endOfExtends, noteErrorMetInLaterFile, spanOfExpr, spanOfParenthesizedExpr, startOf } from "./errors.ts";
import { conditionalFlowTypeOfType, typeFromTupleElement, typeNodeParent } from "./errors-assign.ts";
import { reportCircularReturnType } from "./errors-circular.ts";
import {
  type Location,
  LocationKind,
  equalsLocation,
  isAmbientEnum,
  isDeclaredBeforeUse,
  locationFile,
  locationNode,
} from "./errors-enums-names.ts";
import { declarationNameToString, fullyQualifiedNameOf } from "./errors-names-and-exports.ts";
import { arrayElementTypeNode } from "./errors-type-nodes.ts";
import { isThislessType } from "./errors-unused.ts";
import { checkTypeAssignableTo } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  type Marks,
  type Query,
  QueryKind,
  RECENT_SIGS,
  arrayAs,
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  bailedOut,
  beginEarlyParameter,
  beginScope,
  boolLiteral,
  cacheProvisionally,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerTypes,
  clonedTypeParam,
  closeCycle,
  cycleResult,
  data,
  endEarlyParameter,
  endScope,
  endScopeByCounters,
  enter,
  excessivelyDeep,
  globalRef,
  globalTypeOfArity,
  globalTypeSymbol,
  hasAnyFlag,
  hasTypeVariables,
  incompleteFlowResult,
  innermostInFlight,
  intern,
  internKey,
  internKeyAs,
  isAny,
  isErrorType,
  isGuarded,
  isInFlight,
  isInnermostTainted,
  isResolution,
  isResolving,
  isStackLow,
  isUnion,
  leave,
  list,
  marksClearTainted,
  marksSetDropsReported,
  nonCacheableMark,
  numberLiteral,
  optional as check_Optional,
  optionalProperty,
  parts as check_Parts,
  promiseOf,
  provisional as check_Provisional,
  regular,
  retryTooDeepQuery,
  storedInCycle,
  stringLiteral,
  taintFrom,
  treesOfAnyFile,
  typeParam,
  unresolvedNameType,
} from "./index.ts";
import { adoptedTypeParams, couldContainTypeVariables, restTypeAtPosition } from "./infer.ts";
import {
  instantiate,
  instantiateResultOfSig,
  instantiateSig,
  instantiateTypeParameterOnce,
  instantiationIfKnown,
  isDeclaredAmong,
  mapperFrom,
  normalizedTupleAs,
  stepsOfSigMapper,
  typeAliasInstantiation,
} from "./instantiate.ts";
import {
  collectInferParams,
  conditionalType,
  indexedAccess,
  indexedAccessOfTypeNode,
  instantiateMapped,
  keyof,
  stringMapping,
  templateType,
} from "./mapped.ts";
import { symbolToString, typeToStringWithGenericArrays } from "./print.ts";
import { ThrownTaskOpen } from "./records.ts";
import { hasNonCircularBaseConstraint, isIdentical, minArgumentCountFor, withoutTypeArgumentsOfClass } from "./relate.ts";
import {
  baseConstraint,
  checkerHasThisType,
  checkerMembers,
  getMembersOfTypeLiteral,
  getPropertyOfType,
  isNumericName,
  isValidEsSymbolDeclaration,
  isValidIndexKeyType,
  nameOfUniqueSymbol,
  noInfer,
  numberName,
  outerMapperOfSig,
  tupleElementUnion,
  typeArguments,
  typeOfProp,
  typeOfProperty,
  uniqueSymbolDeclaration,
  uniqueSymbolOfVariable,
} from "./shape.ts";
import { cachedReturnType, cachedTypePredicate, deriveAndCacheReturnType, deriveAndCacheTypePredicate } from "./signature-links.ts";
import {
  type Arg,
  ArgKind,
  addDiagnosticOf,
  error,
  errorAt,
  keepUnreachedJsdocUntilChecked,
  logReportedInCycle,
  newDiagnostic,
} from "./sink.ts";
import {
  checkerSpans,
  endOfExpr,
  endOfNameAt,
  endOfTokenAt,
  endOfTypeNode,
  getErrorRangeForNode,
  skipTriviaBack,
  skipTriviaFrom,
} from "./spans.ts";
import { type Stored, newStored, storedHeldBack } from "./task.ts";
import {
  type AliasId,
  BinOp,
  type ClassId,
  EXPR_ID_NONE,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  FLAGS_CONST,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  JSDocTypeKind,
  JsDocTypeOwnerKind,
  Keyword,
  type Mapped,
  MemberKind,
  type NameId,
  type Param,
  type ParamId,
  type PatId,
  type PatKind,
  PatKindTag,
  PropKind,
  Span,
  StmtKindTag,
  TextRange,
  ThrownClassId,
  type TupleElem,
  type TupleElemId,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParam,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  arenaFewMapContains,
  atomFrom,
  classIdIsSome,
  enumMemberIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIdAt,
  fileInIsInJsdoc,
  fileInIsInWith,
  fileInJsdocType,
  fileInParamModifiers,
  fileInTemplateTexts,
  firstIdentifier,
  fnIdIsSome,
  isBigintLiteralAt,
  isEntityNameExpression,
  isParenthesized,
  isPropertyAccessEntityNameExpression,
  memberIdFrom,
  nameIdFrom,
  paramIdFrom,
  paramIdIsSome,
  stmtIdFrom,
  stmtIdIsSome,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeNodeIdSome,
  typeParamIdCmp,
  typeParamIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import "../local.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  declToNode,
  exprIdToNode,
  nameIdToNode,
  nodeIsNone,
  nodeIsSome,
  paramIdToNode,
  typeNodeIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import { type FileId, Sym } from "../program.ts";
import "../table.ts";
import {
  ANY,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  type EnumValue,
  EnumValueKind,
  FIRST_REQUEST_FROM_TYPE_NODE,
  FIRST_REQUEST_NONE,
  type FirstRequest,
  InstantiationClass,
  type InstantiationExpression,
  InstantiationExpressionKind,
  type IsBound,
  LabeledDeclaration,
  MAPPER_ID_IDENTITY,
  type MapperId,
  type NewTypes,
  OBJECT_FLAGS_HAS_UNRESOLVED,
  OfTypesTypeId,
  OriginKind,
  Provenance,
  type SigData,
  SigDataKind,
  type SigId,
  SigParam,
  StringMappingKind,
  TYPE_ID_ANY,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_EMPTY_TYPE_LITERAL,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_FRESH_FALSE,
  TYPE_ID_INTRINSIC_MARKER,
  TYPE_ID_MARKER_SUB,
  TYPE_ID_MARKER_SUB_FOR_CHECK,
  TYPE_ID_MARKER_SUPER,
  TYPE_ID_MARKER_SUPER_FOR_CHECK,
  TYPE_ID_NEVER,
  TYPE_ID_NULL,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  type TypeArguments,
  TypeArgumentsKind,
  TypeDataKind,
  type TypeId,
  type TypeKey,
  TypeKeyKind,
  UNKNOWN,
  type UniqueSymbolDeclaration,
  UniqueSymbolDeclarationKind,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  equalsEnumValue,
  optionVisit2,
  typeArgumentsDeferredIn,
  typeIdIsLocal,
  typeIdVisit,
  unionOriginDefault,
} from "../types.ts";
import { type List, ListKind, listDefault, listDeref, listIntoVec, sharedSortUnstableByKey } from "../util.ts";
import { recordsMade, recordsOver } from "../../../rust/records.ts";
import { type AliasTarget, aliasInCombinedSymbol, isParameterSymbolResolved, symbolOfModuleValue } from "./symbols.ts";
import { keepUntilChecked } from "./commit.ts";

export class Predicate implements Value {
  constructor(
    /**
     * The index of the parameter it's about. `null` means `this`. `NO_PARAMETER` means the name
     * doesn't match any parameter (1225).
     */
    readonly param: usize | null,
    /** `parameterName`. Empty for `this`. */
    readonly name: SemaAtom,
    /** `null` for `asserts x`. */
    readonly ty: TypeId | null,
    readonly asserts: boolean,
  ) {}

  withTy(value: TypeId | null): Predicate {
    "use inline";
    return new Predicate(this.param, this.name, /* ty */ value, this.asserts);
  }

  visit(visitor: Pinned<IsBound>): void {
    optionVisit2<TypeId, Pinned<IsBound>>(this.ty, visitor, typeIdVisit);
  }
}

/** `parameterIndex` -1 */
const PREDICATE_NO_PARAMETER: usize = USIZE_MAX;

/** `signature.thisParameter` in `Checker.resolvedParameterTypes`. */
const THIS_PARAMETER: u32 = 0xffffffff;

/** The parameters whose types `sigParamsOfDeclaration` instantiates, besides a rest parameter. */
const enum ReadKind {
  /** See `sigParamsWithFirst`. */
  First,
  /** Only the parameter at this index, and the result contains no other. */
  Only,
}
type Read = { readonly kind: ReadKind.First; readonly value: usize } | { readonly kind: ReadKind.Only; readonly value: usize };

/**
 * What `sigParamsEarly` passes as the number of parameters. The type of one that has a default or a pattern for a name, and no
 * type annotation, isn't requested.
 */
const TO_COUNT: usize = 0x7ffffffffffe;

/** True if the result has the parameter at `index`. */
function readHas(self: Read, index: usize): boolean {
  "use inline";
  if (self.kind === ReadKind.First) return true;
  const only = self.value;
  return index === only;
}

/** True if the caller reads the type of the parameter at `index`, which isn't a rest parameter. */
function readAsksFor(self: Read, index: usize): boolean {
  "use inline";
  if (self.kind === ReadKind.First) {
    const count = self.value;
    return index < count;
  }
  const only = self.value;
  return index === only;
}

/** The enclosing type parameters that a piece of type syntax may reference. */
class Mentioned implements Value {
  constructor(
    /**
     * The names of the enclosing type parameters. A type reference with any other name isn't
     * resolved.
     */
    readonly candidates: Inline<Pinned<Vec<SemaAtom>>>,
    /**
     * The symbols that the type references with those names resolve to, and the type parameters
     * declared by `infer`.
     */
    readonly typeParams: Inline<Pinned<Vec<Sym>>>,
    public this_: boolean,
    /**
     * The scopes that declare the values queried with `typeof`. Their types can involve the type
     * parameters visible from there.
     */
    readonly valuesIn: Inline<Pinned<Vec<[FileId, ScopeId]>>>,
    /** The references can't be determined. */
    public everything: boolean,
    /**
     * `getOuterTypeParameters`: the `infer` type parameters of the conditional types around the
     * syntax. `isTypeParameterPossiblyReferenced` never reaches their container, an `infer` type.
     */
    readonly enclosingInferParams: Inline<Pinned<Vec<TypeId>>>,
  ) {}
}

/** `toInt32` of jsnum.go */
function toInt32(n: number): i32 {
  "use inline";
  if (!numberIsFinite(+n)) return 0;
  return int(i64OfFloat(Math.trunc(+n) % 4294967296) & 0xffffffffn) | 0;
}

const EXPONENT_MASK: u64 = 0x7ff0000000000000n; // 0x7ffn << 52

/** `normalize` of Go's math/bits.go */
function normalize(x: number): [number, i32] {
  "use inline";
  if (numberAbs(+x) < floatOf(0x10000000000000n)) return [x * Number(0x10000000000000n), -52];
  return [x, 0];
}

/** `math.Frexp` */
function frexp(f: number): [number, i32] {
  if (f === 0 || !numberIsFinite(+f)) return [f, 0];
  const [f2, exponent] = normalize(f);
  const bits = bitsOf(f2);
  return [
    floatOf((bits & wrapU64(~EXPONENT_MASK)) | 0x3fe0000000000000n),
    (((exponent + int((bits & EXPONENT_MASK) >> 52n)) | 0) - 1022) | 0,
  ];
}

/** `math.Ldexp` */
function ldexp(frac: number, exponent: i32): number {
  if (frac === 0 || !numberIsFinite(+frac)) return frac;
  const [fracNormalizeFrac, normalizedExponent] = normalize(frac);
  const bits = bitsOf(fracNormalizeFrac);
  let exponent2: i32 = (((((exponent + normalizedExponent) | 0) + int((bits & EXPONENT_MASK) >> 52n)) | 0) - 0x3ff) | 0;
  if (exponent2 < -1075) return numberCopysign(+0, +fracNormalizeFrac);
  if (exponent2 > 0x3ff) return numberCopysign(+floatOf(0x7ff0000000000000n), +fracNormalizeFrac);
  let m: number = 1;
  if (exponent2 < -1022) {
    exponent2 = (exponent2 + 53) | 0;
    m = 1 / Number(0x20000000000000n);
  }
  return m * floatOf((bits & wrapU64(~EXPONENT_MASK)) | wrapU64(wrapU64(i64((exponent2 + 0x3ff) | 0)) << 52n));
}

const LN2_HI: number = 0.6931471803691238;

const LN2_LO: number = 1.9082149292705877e-10;

/**
 * `math.Log` as Go compiles it for arm64, where `x * y + z` is rounded once. For amd64 Go has
 * other code for it and for `math.Exp`, which rounds differently depending on the processor.
 */
function log(x: number): number {
  if (!rawEquals(x, x) || x === floatOf(0x7ff0000000000000n)) return x;
  if (x < 0) return floatOf(0x7ff8000000000000n);
  if (x === 0) return floatOf(0xfff0000000000000n);
  const frexp2 = frexp(x);
  let f1 = frexp2[0];
  let ki: i32 = frexp2[1];
  if (f1 < floatOf(0x3fe6a09e667f3bcdn)) {
    f1 *= 2;
    ki = (ki - 1) | 0;
  }
  const f: number = f1 - 1;
  const s: number = f / (2 + f);
  const s2: number = s * s;
  const s3: number = s2 * s2;
  const t = numberMulAdd(+s3, +numberMulAdd(+s3, +numberMulAdd(+s3, +L7, +L5), +L3), +L1);
  const t2: number = s3 * numberMulAdd(+s3, +numberMulAdd(+s3, +L6, +L4), +L2);
  const r = numberMulAdd(+s2, +t, +t2);
  const halfF: number = 0.5 * f;
  const inner = numberMulAdd(+s, +numberMulAdd(+halfF, +f, +r), +(ki * LN2_LO));
  return numberMulAdd(+ki, +LN2_HI, +-(numberMulAdd(+halfF, +f, +-inner) - f));
}

const L1: number = 0.6666666666666735;

const L2: number = 0.3999999999940942;

const L3: number = 0.2857142874366239;

const L4: number = 0.22222198432149784;

const L5: number = 0.1818357216161805;

const L6: number = 0.15313837699209373;

const L7: number = 0.14798198605116586;

/** `math.Log2` */
function log2(x: number): number {
  const [frac, exponent] = frexp(x);
  if (frac === 0.5) return (exponent - 1) | 0;
  return numberMulAdd(+log(frac), +floatOf(0x3ff71547652b82fen), +exponent);
}

/** `math.Exp`: Go's math/exp_arm64.s */
function exp(x: number): number {
  if (!rawEquals(x, x)) return x;
  if (x > 709.782712893384) return floatOf(0x7ff0000000000000n);
  if (x < -745.1332191019411) return 0;
  if (numberAbs(+x) < 1 / Number(0x10000000n)) return 1 + x;
  const k = i64OfFloat(numberMulAdd(+floatOf(0x3ff71547652b82fen), +x, +(x < 0 ? -0.5 : 0.5)));
  const hi = numberMulAdd(+-Number(k), +LN2_HI, +x);
  const lo: number = Number(k) * LN2_LO;
  const r: number = hi - lo;
  const t: number = r * r;
  const c = numberMulAdd(+-t, +numberMulAdd(+t, +numberMulAdd(+t, +numberMulAdd(+t, +numberMulAdd(+t, +P5, +P4), +P3), +P2), +P1), +r);
  const bits = bitsOf(1 - (lo - (r * c) / (2 - c) - hi));
  let exponent = wrapI64(wrapI64(bits >> 52n) + k);
  let m: number = 1;
  if (exponent < 1n) {
    exponent = wrapI64(exponent + 52n);
    m = 1 / Number(0x10000000000000n);
  }
  return m * floatOf((bits & wrapU64(~EXPONENT_MASK)) | wrapU64(wrapU64(exponent) << 52n));
}

const P1: number = 0.16666666666666666;

const P2: number = -0.0027777777777015593;

const P3: number = 0.00006613756321437934;

const P4: number = -0.0000016533902205465252;

const P5: number = 4.1381367970572385e-8;

/** `isOddInt` of Go's math/pow.go */
function isOddInt(x: number): boolean {
  "use inline";
  return numberAbs(+x) < Number(0x20000000000000n) && numberFract(+x) === 0 && (i64OfFloat(x) & 1n) === 1n;
}

/** `math.Pow` */
function declPow(x: number, y: number): number {
  if (y === 0 || x === 1) return 1;
  if (y === 1) return x;
  if (!rawEquals(x, x) || !rawEquals(y, y)) return floatOf(0x7ff8000000000000n);
  if (x === 0) {
    const x2 = y < 0;
    const x3 = numberIsSignNegative(+x) && isOddInt(y);
    if (x2 && x3) return floatOf(0xfff0000000000000n);
    if (x2 && !x3) return floatOf(0x7ff0000000000000n);
    if (!x2 && x3) return x;
    // An even integer, or an infinity, that leads to overflow or to underflow.
    return 0;
  }
  if (numberIsInfinite(+y)) return x === -1 ? 1 : numberAbs(+x) < 1 === y > 0 ? 0 : floatOf(0x7ff0000000000000n);
  if (numberIsInfinite(+x)) {
    if (x < 0) return declPow(1 / x, -y);
    if (y < 0) return 0;
    return floatOf(0x7ff0000000000000n);
  }
  if (y === 0.5) return Math.sqrt(+x);
  if (y === -0.5) return 1 / Math.sqrt(+x);
  const yi: number = Math.trunc(+numberAbs(+y));
  const yf = numberFract(+numberAbs(+y));
  let yi2: number = yi;
  let yf2 = yf;
  if (yf2 !== 0 && x < 0) return floatOf(0x7ff8000000000000n);
  if (yi2 >= Number(0x8000000000000000n)) return x === -1 ? 1 : numberAbs(+x) < 1 === y > 0 ? 0 : floatOf(0x7ff0000000000000n);
  // The result is `a1 * 2 ** ae`.
  let a: number = 1;
  let ae: i32 = 0;
  if (yf2 !== 0) {
    if (yf2 > 0.5) {
      yf2 -= 1;
      yi2 += 1;
    }
    a = exp(yf2 * log(x));
  }
  const frexp2 = frexp(x);
  let x2 = frexp2[0];
  let xe: i32 = frexp2[1];
  let i = i64OfFloat(yi2);
  while (i !== 0n) {
    if (xe < -0x1000 || xe > 0x1000) {
      ae = (ae + xe) | 0;
      break;
    }
    if ((i & 1n) === 1n) {
      a *= x2;
      ae = (ae + xe) | 0;
    }
    x2 *= x2;
    xe <<= 1;
    if (x2 < 0.5) {
      x2 += x2;
      xe = (xe - 1) | 0;
    }
    i >>= 1n;
  }
  if (y < 0) {
    a = 1 / a;
    ae = 0 - ae;
  }
  return ldexp(a, ae);
}

/**
 * `big.Float.SetPrec(precision)`: rounds the integer `limbs`, least significant first, to that
 * many significant bits, ties to even.
 */
function roundToNearestEven(limbs: Pinned<Vec<u64>>, precision: usize): void {
  const leadingZeros = limbs.length > 0 ? clz64(limbs.room[limbs.length - 1]) : 0;
  const length = limbs.length * 64 - leadingZeros;
  if (length <= precision) return;
  const dropped = length - precision;
  const i = dropped - 1;
  let isUp: boolean = ((limbs.room[Math.trunc(i / 64)] >> u64(i % 64)) & 1n) === 1n;
  if (isUp) {
    isUp = ((limbs.room[Math.trunc(dropped / 64)] >> u64(dropped % 64)) & 1n) === 1n;
    if (!isUp) {
      const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, dropped - 1]);
      const from = lent.value[0];
      const end = lent.value[1];
      isUp = anyFrom(from, end, i2 => ((limbs.room[Math.trunc(i2 / 64)] >> u64(i2 % 64)) & 1n) === 1n);
    }
  }
  for (let i2 = 0; i2 < dropped; i2++) limbs.room[Math.trunc(i2 / 64)] &= wrapU64(~wrapU64(1n << u64(i2 % 64)));
  const at = Math.trunc(dropped / 64);
  const carry = wrapU64(u64(bitOf(isUp)) << u64(dropped % 64));
  let at2: usize = at;
  let carry2 = carry;
  while (carry2 !== 0n) {
    if (at2 === limbs.length) limbs.push(0n);
    const [sum, hasOverflowed] = overflowingAddU64(limbs.room[at2], carry2);
    limbs.room[at2] = sum;
    carry2 = u64(bitOf(hasOverflowed));
    at2++;
  }
}

/** `big.Int.Exp(base, exponent)`, then `big.Float.SetPrec(256).SetInt(..).Float64()`. */
function exactIntegerPower(base: i64, exponent: u64): number {
  const factor = new Wide(unsignedAbsI64(base), 0n);
  const limbs = pinned(vecOf([1n]));
  for (let i: u64 = 0n; i < exponent; i++) {
    let carry: Wide = new Wide(0n, 0n);
    const all = limbs.all();
    for (let i2 = 0; i2 < all.length; i2++) {
      const product: Wide = new Wide(all[i2], 0n).mul(factor).add(carry);
      all[i2] = product.low;
      carry = product.shr(64);
    }
    if (!carry.isZero()) limbs.push(carry.low);
  }
  roundToNearestEven(limbs, 0x100);
  roundToNearestEven(limbs, 53);
  // This is exact, because only 53 bits are left.
  const all = limbs.all();
  let sum: number = 0;
  for (let i = all.length - 1; i >= 0; i--) sum = sum * 18446744073709552000 + Number(all[i]);
  if (base < 0n && (exponent & 1n) === 1n) return -sum;
  return sum;
}

/** `Number.Exponentiate` of jsnum.go */
function exponentiate(base: number, exponent: number): number {
  if (((base === 1 || base === -1) && numberIsInfinite(+exponent)) || (base === 1 && !rawEquals(exponent, exponent)))
    return floatOf(0x7ff8000000000000n);
  if (
    base >= Number(-0x8000000000000000n) &&
    base <= Number(0x7fffffffffffffffn) &&
    base === Math.trunc(+base) &&
    exponent >= 0 &&
    exponent <= Number(0x7fffffffffffffffn) &&
    exponent === Math.trunc(+exponent)
  ) {
    const magnitude: number = exponent * log2(numberAbs(+base));
    if (magnitude > 53 && magnitude <= log2(floatOf(0x7fefffffffffffffn))) return exactIntegerPower(i64OfFloat(base), u64OfFloat(exponent));
  }
  return declPow(base, exponent);
}

/** The operators `evaluate` supports, applied to numbers. */
function numberOperation(op: BinOp, a: number, b: number): number | null {
  const shift = toInt32(b) & 31;
  switch (op) {
    case BinOp.BitOr:
      return (toInt32(a) | toInt32(b)) as number;
    case BinOp.BitAnd:
      return (toInt32(a) & toInt32(b)) as number;
    case BinOp.BitXor:
      return (toInt32(a) ^ toInt32(b)) as number;
    case BinOp.Shr:
      return (toInt32(a) >> shift) as number;
    case BinOp.UShr:
      return (toInt32(a) >>> shift) as number;
    case BinOp.Shl:
      return (toInt32(a) << shift) as number;
    case BinOp.Mul:
      return a * b;
    case BinOp.Div:
      return a / b;
    case BinOp.Add:
      return a + b;
    case BinOp.Sub:
      return a - b;
    case BinOp.Rem:
      return a % b;
    case BinOp.Pow:
      return exponentiate(a, b);
    default:
      return null;
  }
}

/** `evaluator.Result` */
export class Evaluated implements Value {
  constructor(
    readonly value: EnumValue | null,
    readonly isSyntacticallyString: boolean,
    readonly resolvedOtherFiles: boolean,
    readonly hasExternalReferences: boolean,
    /**
     * What of the value a build leaves to the run time: the bits of `aot::enum_constants`. Found
     * for the members of enums.
     */
    readonly runTimeInputs: u8,
  ) {}

  withResolvedOtherFiles(value: boolean): Evaluated {
    "use inline";
    return new Evaluated(
      this.value,
      this.isSyntacticallyString,
      /* resolvedOtherFiles */ value,
      this.hasExternalReferences,
      this.runTimeInputs,
    );
  }

  withHasExternalReferences(value: boolean): Evaluated {
    "use inline";
    return new Evaluated(
      this.value,
      this.isSyntacticallyString,
      this.resolvedOtherFiles,
      /* hasExternalReferences */ value,
      this.runTimeInputs,
    );
  }

  withRunTimeInputs(value: u8): Evaluated {
    "use inline";
    return new Evaluated(
      this.value,
      this.isSyntacticallyString,
      this.resolvedOtherFiles,
      this.hasExternalReferences,
      /* runTimeInputs */ value,
    );
  }

  withValue(value: EnumValue | null): Evaluated {
    "use inline";
    return new Evaluated(value, this.isSyntacticallyString, this.resolvedOtherFiles, this.hasExternalReferences, this.runTimeInputs);
  }

  clone(): Evaluated {
    return this;
  }

  static default(): Evaluated {
    return new Evaluated(
      /* value */ null,
      /* isSyntacticallyString */ false,
      /* resolvedOtherFiles */ false,
      /* hasExternalReferences */ false,
      /* runTimeInputs */ 0,
    );
  }

  /** Normalizes every `NaN` to one bit pattern. */
  static number(n: number): Evaluated {
    const n2 = !rawEquals(n, n) ? floatOf(0x7ff8000000000000n) : n;
    return new Evaluated(
      { kind: EnumValueKind.Number, value: bitsOf(n2) },
      /* isSyntacticallyString */ false,
      /* resolvedOtherFiles */ false,
      /* hasExternalReferences */ false,
      /* runTimeInputs */ 0,
    );
  }

  /** The result for a `PrefixUnaryExpression`, given its operand's result. */
  prefixUnary(op: UnOp): Evaluated {
    const x = this.value;
    let value: number | null;
    if (op === UnOp.Plus && x !== null && x.kind === EnumValueKind.Number) value = floatOf(x.value);
    else if (op === UnOp.Minus && x !== null && x.kind === EnumValueKind.Number) value = -floatOf(x.value);
    else if (op === UnOp.BitNot && x !== null && x.kind === EnumValueKind.Number) value = ~toInt32(floatOf(x.value)) as number;
    else value = null;
    return new Evaluated(
      value !== null ? Evaluated.number(value).value : null,
      /* isSyntacticallyString */ false,
      this.resolvedOtherFiles,
      this.hasExternalReferences,
      this.runTimeInputs,
    );
  }
}

/**
 * An expression that `evaluate` has started. It says how to continue once the operand being
 * evaluated has a result.
 */
const enum EvaluatingTag {
  PrefixUnary,
  /**
   * The left operand of a `BinaryExpression` is being evaluated, and this right operand is next.
   * `null` is an operator that yields no value.
   */
  Left,
  /** The right operand is being evaluated. This has the left operand's result. */
  Right,
  /**
   * `evaluateTemplateExpression`: the span at `index` of `exprs` is being evaluated. `text` is
   * everything before it.
   */
  TemplateSpan,
  /**
   * A constant's initializer is being evaluated, for a use of the constant at this location. The
   * number is `evaluationsOfTheMoment` from before.
   */
  Initializer,
  /** A build leaves the entity name that is being evaluated to the run time. */
  LeftToRunTime,
}
type Evaluating =
  | { readonly kind: EvaluatingTag.PrefixUnary; readonly value: UnOp }
  | { readonly kind: EvaluatingTag.Left; readonly first: BinOp | null; readonly second: ExprId }
  | { readonly kind: EvaluatingTag.Right; readonly first: BinOp | null; readonly second: Evaluated }
  | {
      readonly kind: EvaluatingTag.TemplateSpan;
      readonly exprs: IdList<ExprId>;
      readonly index: usize;
      readonly text: Pinned<Buf>;
      readonly result: Evaluated;
    }
  | { readonly kind: EvaluatingTag.Initializer; readonly first: Location; readonly second: u32 }
  | { readonly kind: EvaluatingTag.LeftToRunTime };

/** The result of `evaluateEntity`. */
const enum EntityKind {
  Result,
  /** The result of `evaluate(declaration.Initializer(), declaration)` for this constant. */
  Constant,
}
type Entity =
  | { readonly kind: EntityKind.Result; readonly value: Evaluated }
  | { readonly kind: EntityKind.Constant; readonly first: FileId; readonly second: VarDeclId };

/**
 * `evaluate`. `location` is the declaration `e` is evaluated for (the enum member or constant
 * whose initializer it's part of), or else the queried expression. Parentheses aren't in the
 * HIR, and nothing else is skipped. It only recurses to compute another enum's values, because
 * constants can refer to one another thousands of times in a row.
 */
export function evaluate(self: Checker, file: FileId, e: ExprId, location: Location): Evaluated {
  if (isStackLow(self)) {
    bailedOut(self);
    self.evaluationsOfTheMoment = (self.evaluationsOfTheMoment + 1) >>> 0;
    return Evaluated.default();
  }
  const isForBuild = location.kind === LocationKind.Member && isCompiledFile(self, location.first);
  let file2: FileId = file;
  let e2: ExprId = e;
  let location2: Location = location;
  const begun = pinned(new Vec<Evaluating>(192));
  const begunConstants = pinned(new Vec<[u32, u32]>(64));
  outer: for (;;) {
    const hir = checkerHir(self, file2);
    const kind = fileInCheckedKind(hir, e2);
    let evaluated: Evaluated;
    matched: {
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Unary: {
            const op = kind.op;
            switch (op) {
              case UnOp.Plus:
              case UnOp.Minus:
              case UnOp.BitNot:
              case UnOp.Not:
              case UnOp.PreInc:
              case UnOp.PreDec: {
                const operand = kind.operand;
                // A `PrefixUnaryExpression`. `typeof`, `void` and `delete` aren't.
                begun.push({ kind: EvaluatingTag.PrefixUnary, value: op });
                e2 = operand;
                continue;
              }
            }
            break;
          }
          case ExprKindTag.Binary: {
            const { op, left } = kind;
            begun.push({ kind: EvaluatingTag.Left, first: op, second: kind.right });
            e2 = left;
            continue;
          }
          case ExprKindTag.Assign: {
            const target = kind.target;
            // An assignment is a `BinaryExpression` with an operator that yields no value.
            begun.push({ kind: EvaluatingTag.Left, first: null, second: kind.value });
            e2 = target;
            continue;
          }
          case ExprKindTag.String: {
            const text = kind.value;
            evaluated = new Evaluated(
              { kind: EnumValueKind.String, value: text },
              /* isSyntacticallyString */ true,
              /* resolvedOtherFiles */ false,
              /* hasExternalReferences */ false,
              /* runTimeInputs */ 0,
            );
            break matched;
          }
          case ExprKindTag.Template: {
            const exprs = kind.exprs;
            const head = fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0);
            const result: Evaluated = new Evaluated(
              /* value */ null,
              /* isSyntacticallyString */ true,
              /* resolvedOtherFiles */ false,
              /* hasExternalReferences */ false,
              /* runTimeInputs */ 0,
            );
            if (!exprs.isEmpty()) {
              begun.push({
                kind: EvaluatingTag.TemplateSpan,
                exprs,
                index: 0,
                text: pinned(Buf.of(check_Atoms(self).bytes(head))),
                result,
              });
              e2 = fileInIdAt(hir, exprs, 0);
              continue;
            }
            evaluated = new Evaluated(
              { kind: EnumValueKind.String, value: head },
              result.isSyntacticallyString,
              result.resolvedOtherFiles,
              result.hasExternalReferences,
              result.runTimeInputs,
            );
            break matched;
          }
          case ExprKindTag.Number: {
            const n = kind.value;
            evaluated = Evaluated.number(hir.numbers[n]);
            break matched;
          }
          case ExprKindTag.Dot:
            if (!isPropertyAccessEntityNameExpression(hir, e2)) {
              evaluated = Evaluated.default();
              break matched;
            }
            break arm;
          case ExprKindTag.Ident:
          case ExprKindTag.Index:
            break arm;
        }
        evaluated = Evaluated.default();
        break matched;
      }
      if (isForBuild && isLeftToRunTime(self, file2, e2)) begun.push({ kind: EvaluatingTag.LeftToRunTime });
      const entity = evaluateEntity(self, file2, e2, location2);
      if (entity.kind === EntityKind.Result) {
        evaluated = entity.value;
      } else {
        const { first: of, second: d } = entity;
        self.constantsInEvaluation.insert([of, d]);
        const before = self.evaluationsOfTheMoment;
        begun.push({ kind: EvaluatingTag.Initializer, first: location2, second: before });
        begunConstants.push([of, d]);
        file2 = of;
        const known = self.evaluatedInitializers.lookUp([of, d, isForBuild]);
        if (known !== undefined) {
          evaluated = known;
        } else {
          e2 = checkerHir(self, of).varDecls[d].init;
          location2 = { kind: LocationKind.Variable, first: of, second: d } as Location;
          continue;
        }
      }
    }
    let result = evaluated;
    for (;;) {
      if (begun.length === 0) return result;
      const begunOuter = begun.pop();
      switch (begunOuter.kind) {
        case EvaluatingTag.PrefixUnary: {
          const op = begunOuter.value;
          result = result.prefixUnary(op);
          break;
        }
        case EvaluatingTag.Left: {
          const { first: op, second: right } = begunOuter;
          begun.push({ kind: EvaluatingTag.Right, first: op, second: result });
          e2 = right;
          continue outer;
        }
        case EvaluatingTag.Right:
          result = evaluateBinary(self, begunOuter.first, begunOuter.second, result);
          break;
        case EvaluatingTag.TemplateSpan: {
          const { exprs, index, text } = begunOuter;
          let templateResult = begunOuter.result;
          const value = result.value;
          if (value === null) {
            result = new Evaluated(
              /* value */ null,
              /* isSyntacticallyString */ true,
              /* resolvedOtherFiles */ false,
              /* hasExternalReferences */ false,
              /* runTimeInputs */ 0,
            );
            continue;
          }
          const hir2 = checkerHir(self, file2);
          const index2 = index + 1;
          const literal = fileInIdAt(hir2, fileInTemplateTexts(hir2, exprs), index2);
          appendConstantText(self, text, constantText(self, value));
          appendConstantText(self, text, check_Atoms(self).bytes(literal));
          templateResult = templateResult.withResolvedOtherFiles(either(templateResult.resolvedOtherFiles, result.resolvedOtherFiles));
          templateResult = templateResult.withHasExternalReferences(
            either(templateResult.hasExternalReferences, result.hasExternalReferences),
          );
          templateResult = templateResult.withRunTimeInputs(templateResult.runTimeInputs | result.runTimeInputs);
          if (index2 < exprs.len) {
            e2 = fileInIdAt(hir2, exprs, index2);
            begun.push({ kind: EvaluatingTag.TemplateSpan, exprs, index: index2, text, result: templateResult });
            continue outer;
          }
          const next: EnumValue = { kind: EnumValueKind.String, value: check_Atoms(self).intern(text.bytes()) };
          templateResult = templateResult.withValue(next);
          result = templateResult;
          break;
        }
        case EvaluatingTag.Initializer: {
          const { first: usedAt, second: before } = begunOuter;
          const constant = begunConstants.length > 0 ? begunConstants.pop() : null;
          if (constant !== null) {
            const [of, d] = constant;
            self.constantsInEvaluation.remove_2([of, d]);
            // The same at every use, unless it was cut short by what else was in progress.
            if (before === self.evaluationsOfTheMoment) self.evaluatedInitializers.insert([of, d, isForBuild], result);
          }
          if (isForBuild) result = result.withRunTimeInputs(result.runTimeInputs | READS_OTHER_FILE_OR_VARIABLE);
          result =
            locationFile(usedAt) !== file2
              ? new Evaluated(
                  result.value,
                  /* isSyntacticallyString */ false,
                  /* resolvedOtherFiles */ true,
                  /* hasExternalReferences */ true,
                  result.runTimeInputs,
                )
              : new Evaluated(
                  result.value,
                  result.isSyntacticallyString,
                  result.resolvedOtherFiles,
                  /* hasExternalReferences */ true,
                  result.runTimeInputs,
                );
          file2 = locationFile(usedAt);
          location2 = usedAt;
          break;
        }
        case EvaluatingTag.LeftToRunTime:
          result = result.withRunTimeInputs(ALL_RUN_TIME_INPUTS);
          break;
      }
    }
  }
}

/** The result for a `BinaryExpression`, given its operands' results. */
function evaluateBinary(self: Checker, op: BinOp | null, l: Evaluated, r: Evaluated): Evaluated {
  const a = l.value;
  const b = r.value;
  let value: EnumValue | null;
  if (a !== null && a.kind === EnumValueKind.Number && b !== null && b.kind === EnumValueKind.Number && op !== null) {
    const a2 = a.value;
    const b2 = b.value;
    const operation = numberOperation(op, floatOf(a2), floatOf(b2));
    value = operation !== null ? Evaluated.number(operation).value : null;
  } else if (a !== null && b !== null && op !== null && op === BinOp.Add) {
    const text = pinned(Buf.of(constantText(self, a)));
    appendConstantText(self, text, constantText(self, b));
    value = { kind: EnumValueKind.String, value: check_Atoms(self).intern(text.bytes()) };
  } else {
    value = null;
  }
  return new Evaluated(
    value,
    (l.isSyntacticallyString || r.isSyntacticallyString) && op === BinOp.Add,
    l.resolvedOtherFiles || r.resolvedOtherFiles,
    l.hasExternalReferences || r.hasExternalReferences,
    l.runTimeInputs | r.runTimeInputs | runTimeInputsOfOperator(op, l.value, r.value),
  );
}

/** `evaluateEntity`: goes by the symbols the names resolve to, never by the expression's type. */
function evaluateEntity(self: Checker, file: FileId, e: ExprId, location: Location): Entity {
  const hir = checkerHir(self, file);
  const files = self.files;
  const noValue: Entity = { kind: EntityKind.Result, value: Evaluated.default() };
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind === ExprKindTag.Index) {
    const { obj, index } = kind;
    const kind2 = hir.exprs[index].kind;
    let name: SemaAtom;
    if (kind2.kind === ExprKindTag.String) {
      name = kind2.value;
    } else {
      if (kind2.kind === ExprKindTag.Template && kind2.exprs.isEmpty()) name = fileInIdAt(hir, fileInTemplateTexts(hir, kind2.exprs), 0);
      else return noValue;
    }
    // Neither `(a)["b"]` nor `a[("b")]`.
    if (isParenthesized(hir, index) || !isEntityNameExpression(hir, obj)) return noValue;
    const root = resolveEntityNameExpression(self, file, obj, SYM_FLAGS_VALUE);
    if (root !== null && (files.flags(root) & SYM_FLAGS_ENUM) !== 0) {
      const member = files.export(root, name);
      if (member !== null) return { kind: EntityKind.Result, value: evaluateEnumMember(self, file, e, member, location) };
    }
    return noValue;
  }
  const symbol = resolveEntityNameExpression(self, file, e, SYM_FLAGS_VALUE);
  if (symbol === null) return noValue;
  // `Infinity` and `NaN`, unless they are shadowed.
  const kind2 = hir.exprs[e].kind;
  if (kind2.kind === ExprKindTag.Ident) {
    const name = kind2.value;
    const atoms2 = check_Atoms(self).bytes(name);
    const n = isText(atoms2, "Infinity") ? floatOf(0x7ff0000000000000n) : isText(atoms2, "NaN") ? floatOf(0x7ff8000000000000n) : null;
    if (n !== null) {
      if (files.global(name, SYM_FLAGS_VALUE)?.equals(symbol) === true) return { kind: EntityKind.Result, value: Evaluated.number(n) };
    }
  }
  if ((files.flags(symbol) & SYM_FLAGS_ENUM_MEMBER) !== 0) {
    return { kind: EntityKind.Result, value: evaluateEnumMember(self, file, e, symbol, location) };
  }
  // There's no declaration order between files, so constants of two files may be initialized
  // with each other.
  const variableDeclaration = constantVariableDeclaration(self, symbol, location);
  if (variableDeclaration !== null) {
    const [of, d] = variableDeclaration;
    if (!self.constantsInEvaluation.has([of, d])) {
      return { kind: EntityKind.Constant, first: of, second: d };
    }
  }
  if (variableDeclaration !== null) {
    self.evaluationsOfTheMoment = (self.evaluationsOfTheMoment + 1) >>> 0;
    return noValue;
  }
  return noValue;
}

/** `evaluateEnumMember` */
function evaluateEnumMember(self: Checker, file: FileId, e: ExprId, symbol: Sym, location: Location): Evaluated {
  const used = locationFile(location);
  const used2 = locationNode(location, checkerHir(self, locationFile(location)));
  const declaration = self.files.valueDeclaration(symbol);
  const declaration2: [Decl, [FileId, Node]] | null =
    declaration !== null ? [declaration[1], [declaration[0], checkerHir(self, declaration[0]).node(declaration[1], declToNode)]] : null;
  const decl: [Decl, [FileId, Node]] | null =
    declaration2 !== null ? (!(declaration2[1][0] === used && declaration2[1][1] === used2) ? declaration2 : null) : null;
  if (decl === null) {
    errorAt(self, spanOfExpr(self, file, e), 2565, [{ kind: ArgKind.Sym, value: symbol }]);
    self.evaluationsOfTheMoment = (self.evaluationsOfTheMoment + 1) >>> 0;
    return Evaluated.default();
  }
  const declaration3 = decl[0];
  const of = decl[1][0];
  const declared = decl[1];
  if (!isDeclaredBeforeUse(self, declared, location)) {
    errorAt(self, spanOfExpr(self, file, e), 2651, []);
    self.evaluationsOfTheMoment = (self.evaluationsOfTheMoment + 1) >>> 0;
    const base = Evaluated.number(0);
    return new Evaluated(base.value, base.isSyntacticallyString, base.resolvedOtherFiles, base.hasExternalReferences, ALL_RUN_TIME_INPUTS);
  }
  // `E["x"]` is any export of `E`. `getEnumMemberValue` of what a merged namespace exports
  // panics.
  if (declaration3.kind !== DeclKind.EnumMember) return Evaluated.default();
  const member = declaration3.value;
  const value = enumMemberValueAt(self, of, member, location);
  // `location.Parent != declaration.Parent`
  const owner = checkerBound(self, of).enumMemberOwner;
  const isSameEnum =
    location.kind === LocationKind.Member &&
    location.first === of &&
    (owner !== null ? owner.all() : [])[location.second] === (owner !== null ? owner.all() : [])[member];
  const hasNoOwnValue = of !== locationFile(location) || isAmbientEnum(checkerHir(self, of), (owner !== null ? owner.all() : [])[member]);
  return new Evaluated(
    value.value,
    value.isSyntacticallyString,
    value.resolvedOtherFiles,
    value.hasExternalReferences || !isSameEnum,
    value.runTimeInputs | (bitOf(hasNoOwnValue) * READS_OTHER_FILE_OR_VARIABLE),
  );
}

/**
 * `computeEnumMemberValues` processes a declaration in order. In an ambient context, where
 * declaration order isn't enforced, a later member of the declaration in progress has no value
 * yet.
 */
function enumMemberValueAt(self: Checker, file: FileId, member: EnumMemberId, location: Location): Evaluated {
  const owner = checkerBound(self, file).enumMemberOwner;
  if (location.kind === LocationKind.Member) {
    const { first: of, second: using } = location;
    if (of === file && member > using && (owner !== null ? owner.all() : [])[using] === (owner !== null ? owner.all() : [])[member]) {
      self.evaluationsOfTheMoment = (self.evaluationsOfTheMoment + 1) >>> 0;
      return Evaluated.default();
    }
  }
  const known = self.p.enumValues.get(self.task, [file, member]);
  if (known !== null) return known;
  self.evaluationsOfTheMoment = (self.evaluationsOfTheMoment + 1) >>> 0;
  return getEnumMemberValue(self, file, member);
}

/**
 * `EnumLiteralKey`: the key by which two enum member values are compared. `0` and `-0` are equal,
 * and every `NaN` is the same.
 */
function enumValueKey(value: EnumValue): EnumValue {
  if (value.kind === EnumValueKind.Number) {
    const bits = value.value;
    if (floatOf(bits) === 0) return { kind: EnumValueKind.Number, value: bitsOf(0) };
  }
  if (value.kind === EnumValueKind.Number) {
    const bits = value.value;
    const float = floatOf(bits);
    if (!rawEquals(float, float)) return { kind: EnumValueKind.Number, value: bitsOf(floatOf(0x7ff8000000000000n)) };
  }
  return value;
}

/** `isVariadicTupleElement`: `...T` where `T` isn't an array type node. */
export function isVariadicTupleElement(hir: Pinned<FileInInArena>, elem: TupleElem): boolean {
  "use inline";
  return elem.rest && typeNodeIdIsSome(elem.ty) && arrayElementTypeNode(hir, elem.ty) === null;
}

/** `getTupleElementInfo` */
function tupleElementInfo(file: FileId, hir: Pinned<FileInInArena>, elem: TupleElem): Wide {
  const flags =
    elem.rest && arrayElementTypeNode(hir, elem.ty) === null
      ? ELEM_FLAGS_VARIADIC
      : elem.rest
        ? ELEM_FLAGS_REST
        : elem.optional
          ? ELEM_FLAGS_OPTIONAL
          : ELEM_FLAGS_REQUIRED;
  return elemFlagsWithLabel(flags, new LabeledDeclaration(elem.name, file, elem.start));
}

/** The type parameters that can be referenced in `scope`, outermost first. */
export function typeParamsInScope(self: Checker, file: FileId, scope: ScopeId): Lasting<TypeId[]> {
  if (scopeIdIsNone(scope) || declaresNoTypeParams(self, file)) return [];
  return cachedOuterTypeParams(self, file, scope);
}

/**
 * True if no type parameter is visible in any scope of `file`, including the `this` types of
 * classes and interfaces.
 */
function declaresNoTypeParams(self: Checker, file: FileId): boolean {
  "use inline";
  const hir = checkerHir(self, file);
  return hir.typeParams.length === 0 && hir.classes.length === 0 && hir.interfaces.length === 0;
}

function cachedOuterTypeParams(self: Checker, file: FileId, scope: ScopeId): Lasting<TypeId[]> {
  const p = self.p;
  const known = p.outerTypeParams.get(self.task, [file, scope]);
  if (known !== null) return known;
  const bound = checkerBound(self, file);
  const s = bound.scopes[scope];
  const outer = typeParamsInScope(self, file, s.parent);
  const own = pinned(new Vec<[u32, u32]>());
  switch (s.kind.kind) {
    case ScopeKindTag.Fn:
    case ScopeKindTag.Class:
    case ScopeKindTag.Interface:
    case ScopeKindTag.TypeAlias:
    case ScopeKindTag.TypeParams: {
      const all = bound.table(s.locals);
      for (const [, symbol] of all) {
        const boundSymbol = bound.symbol(symbol);
        if ((boundSymbol.flags & SYM_FLAGS_TYPE_PARAMETER) === 0) continue;
        for (const decl of boundSymbol.decls) {
          if (decl.kind === DeclKind.TypeParam) {
            const tp = decl.value;
            own.push([tp, typeParam(self, file, tp)]);
          }
        }
      }
      break;
    }
  }
  sharedSortUnstableByKey<[u32, TypeId], u32>(own.all(), own => own[0], u32Cmp);
  const kind = s.kind;
  const this_ =
    kind.kind === ScopeKindTag.Class
      ? self.files.sym(file, bound.classSymbol[kind.value])
      : kind.kind === ScopeKindTag.Interface
        ? self.files.sym(file, bound.interfaceSymbol[kind.value])
        : null;
  const this2 = this_ !== null ? intern(self, new Held({ kind: TypeDataKind.ThisParam, value: this_ })) : null;
  const all = own.all();
  const all2: Lasting<u32[]> = this2 !== null ? [this2] : [];
  const list = pinned(roomy<u32>(0));
  list.add(outer);
  for (const item of all) list.push(item[1]);
  list.add(all2);
  const result = list.all();
  return p.outerTypeParams.insert(self.task, [file, scope], result, newStored());
}

/** Maps every type parameter in scope to itself. */
export function identityMapper(self: Checker, file: FileId, scope: ScopeId): MapperId {
  if (scopeIdIsNone(scope) || declaresNoTypeParams(self, file)) return MAPPER_ID_IDENTITY;
  const cached = self.p.identityMappers.get(self.task, [file, scope]);
  if (cached !== null) return cached;
  const params = typeParamsInScope(self, file, scope);
  const mapper =
    params.length === 0 ? MAPPER_ID_IDENTITY : checkerTypes(self).mapper(mappedList<TypeId, [u32, u32]>(params, item => [item, item]));
  return self.p.identityMappers.insert(self.task, [file, scope], mapper, newStored());
}

/**
 * `getOuterTypeParameters`: also those that a context sensitive function enclosing `scope` has
 * adopted.
 */
export function identityMapperWithAdopted(self: Checker, file: FileId, scope: ScopeId): MapperId {
  const declared = identityMapper(self, file, scope);
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // FOR SPEED: only a function with a contextual type adopts anything.
  let at: ScopeId = scope;
  for (;;) {
    if (scopeIdIsNone(at)) return declared;
    const s = bound.scopes[at];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const f = kind.value;
      if (hir.fns[f].typeParams.isEmpty() && takesContext(self, file, f) !== null) break;
    }
    at = s.parent;
  }
  const known = self.p.identityMappersWithAdopted.get(self.task, [file, scope]);
  if (known !== null) return known;
  const computation = beginScope(self);
  const mapper = withAdoptedTypeParams(self, declared, file, scope, 0xffffffff);
  const stored = endScopeByCounters(self, computation);
  if (!(stored instanceof ThrownTaskOpen)) {
    const table = self.p.identityMappersWithAdopted;
    return table.insert(self.task, [file, scope], mapper, stored);
  }
  return mapper;
}

/**
 * `isTypeParameterPossiblyReferenced`: an identity mapper for the type parameters in scope
 * that are in `mentioned`, or that count as referenced because of where they're declared. A
 * type inside a generic declaration that doesn't reference its parameters isn't generic. `pos`
 * is its position.
 */
function identityMapperOfMentioned(self: Checker, file: FileId, scope: ScopeId, pos: u32, mentioned: Pinned<Mentioned>): MapperId {
  "use inline";
  const mapper = identityMapperOfMentionedInScope(self, file, scope, pos, mentioned);
  return withInferParams(self, mapper, mentioned.enclosingInferParams.all());
}

/** `mapper`, which also maps each of `inferParams` to itself. */
function withInferParams(self: Checker, mapper: MapperId, inferParams: Lasting<TypeId[]>): MapperId {
  if (inferParams.length === 0) return mapper;
  // They're in scope in the true branch.
  const mapping = checkerTypes(self).mapping(mapper);
  const pairs = pinned(vecCopied<[u32, u32]>(mapping));
  for (const inferParam of inferParams) {
    if (!!mapping.some(x => x[0] === inferParam)) continue;
    pairs.push([inferParam, inferParam]);
  }
  return checkerTypes(self).mapper(pairs);
}

function identityMapperOfMentionedInScope(self: Checker, file: FileId, scope: ScopeId, pos: u32, mentioned: Pinned<Mentioned>): MapperId {
  if (mentioned.everything) return identityMapper(self, file, scope);
  const params = typeParamsInScope(self, file, scope);
  // The outermost come first, so those that count because of where they're declared form a
  // prefix.
  let referencedPrefixLen: usize = paramsBeyondABlock(self, file, scope, pos);
  const all = mentioned.valuesIn.all();
  for (const [of, declaredIn] of all) {
    const seen = typeParamsInScope(self, of, declaredIn).length;
    // A declaration of the method in another file. What's visible from there isn't what's
    // visible from `scope`.
    if (of !== file && seen > 0) return identityMapper(self, file, scope);
    referencedPrefixLen = Math.max(referencedPrefixLen, seen);
  }
  const pairs = pinned(new Vec<[u32, u32]>());
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    let isPossiblyReferenced: boolean = i < referencedPrefixLen;
    if (!isPossiblyReferenced) {
      const data2 = data(self, p);
      if (data2.it.kind === TypeDataKind.TypeParam) {
        const { first: f, second: tp } = data2.it;
        const id = checkerBound(self, f).typeParamSymbol[tp];
        const sym = new Sym(f, id);
        isPossiblyReferenced = mentioned.typeParams.all().some(other => other.equals(sym)) || !typeParamHasOneDeclaration(self, f, tp);
      } else if (data2.it.kind === TypeDataKind.ThisParam) {
        const owner = data2.it.value;
        // `tp.symbol` is the class or interface. `getOuterTypeParameters` lists no
        // `this` type for an interface that has none.
        isPossiblyReferenced =
          mentioned.this_ || (listDeref<[FileId, Decl]>(self.files.declsOf(owner)).length !== 1 && checkerHasThisType(self, owner));
      } else {
        isPossiblyReferenced = true;
      }
    }
    if (isPossiblyReferenced) pairs.push([p, p]);
  }
  if (pairs.length === 0) return MAPPER_ID_IDENTITY;
  return checkerTypes(self).mapper(pairs);
}

/**
 * `len(tp.symbol.Declarations) == 1`. `infer U` occurring twice is one symbol of its scope.
 * The type parameters of a class or an interface are among its members.
 */
function typeParamHasOneDeclaration(self: Checker, file: FileId, tp: TypeParamId): boolean {
  const bound = checkerBound(self, file);
  const symbol = bound.typeParamSymbol[tp];
  const files = self.files;
  return symbolIdIsNone(symbol) || listDeref<[FileId, Decl]>(files.declsOf(files.sym(file, symbol))).length === 1;
}

function typeParamNamesInScope(self: Checker, file: FileId, scope: ScopeId): Vec<SemaAtom> {
  const params = typeParamsInScope(self, file, scope);
  const all = pinned(new Vec<u32>(64));
  for (const param of params) {
    const f = (given: TypeId): SemaAtom | null => {
      const paramDecl = typeParamDecl(self, given);
      if (paramDecl === null) return null;
      return paramDecl[1].name;
    };
    const atom = f(param);
    if (atom === null) continue;
    all.push(atom);
  }
  return all.moved();
}

/**
 * The number of `typeParamsInScope(file, scope)`, outermost first, that have a statement
 * block between their declaration and `pos`. `isTypeParameterPossiblyReferenced` treats those
 * as referenced.
 */
function paramsBeyondABlock(self: Checker, file: FileId, scope: ScopeId, pos: u32): usize {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  while (scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Block) return typeParamsInScope(self, file, scope).length;
    if (kind.kind === ScopeKindTag.Fn) {
      const f = kind.value;
      // A function's body shares its scope with the signature, so the body's start
      // position distinguishes them.
      const body = hir.fns[f].body;
      if (body.kind === FnBodyKind.Block) {
        const stmts = body.value;
        const range = stmts.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        if (rangeFrom < to && pos >= hir.stmts[stmtIdFrom(ids[rangeFrom])].start) return typeParamsInScope(self, file, scope).length;
      }
      // The separate scope for a function expression's name isn't a block.
      if (hir.fns[f].kind === FnKind.Expr && atomIsSome(hir.fns[f].name)) {
        scope = bound.scopes[s.parent].parent;
        continue;
      }
    }
    scope = s.parent;
  }
  return 0;
}

/**
 * The types in the JSDoc comments of `file` that `checkSourceFile` never reaches: those of the
 * `@type` tags for which TypeScript has no annotation (`jsdocTypes`), and the `T` of `T=` and
 * `...T`. `getTypeFromTypeNode` only resolves them as far as something requests, so a pass
 * over all of a file's nodes skips what they contain.
 */
export function uncheckedJsdocTypes(self: Checker, file: FileId): Lasting<TextRange[]> {
  return checkerHir(self, file).uncheckedJsdocTypes();
}

/**
 * `getAliasSymbolForTypeNode`: the type alias declaration whose body is `node`, which is in
 * `scope`. A `readonly` operator around `node` is skipped.
 */
export function aliasWithBody(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): AliasId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!bound.typeByAlias[node]) return null;
  const kind = bound.scopes[scope].kind;
  if (kind.kind !== ScopeKindTag.TypeAlias) return null;
  const alias = kind.value;
  let body: TypeNodeId = hir.aliases[alias].ty;
  while (typeNodeIdIsSome(body)) {
    const kind = hir.types[body].kind;
    if (kind.kind !== TypeNodeKindTag.Readonly) break;
    body = kind.value;
  }
  return body === node ? alias : null;
}

/** True if `node`, in `scope`, is the body of a type alias that has type parameters. */
function isBodyOfGenericAlias(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): boolean {
  const alias = aliasWithBody(self, file, scope, node);
  return alias !== null && !checkerHir(self, file).aliases[alias].typeParams.isEmpty();
}

/**
 * Returns the body of the type alias whose type parameters `scope` declares, if that's an
 * intersection type node and `node` is the first of its members that stores a mapper.
 */
function intersectionAliasBodyPinnedBy(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): TypeNodeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = bound.scopes[scope].kind;
  if (kind.kind !== ScopeKindTag.TypeAlias) return null;
  const alias = kind.value;
  const body = hir.aliases[alias].ty;
  if (typeNodeIdIsNone(body)) return null;
  const kind2 = hir.types[body].kind;
  if (kind2.kind !== TypeNodeKindTag.Intersection) return null;
  const types = kind2.value;
  const range = types.range();
  const all = hir.ids;
  const [from, to] = range;
  let first: u32 | null = null;
  for (let i = from; i < to; i++) {
    const t = typeNodeIdFrom(all[i]);
    const kind = hir.types[t].kind;
    const holds =
      kind.kind === TypeNodeKindTag.Fn || kind.kind === TypeNodeKindTag.Mapped || kind.kind === TypeNodeKindTag.Cond
        ? true
        : kind.kind === TypeNodeKindTag.Object
          ? !kind.value.isEmpty()
          : false;
    if (holds) {
      first = t;
      break;
    }
  }
  if (first === null) return null;
  return first === node ? body : null;
}

export function identityMapperForNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): MapperId {
  const declared = identityMapperOfDeclaredForNode(self, file, scope, node);
  return withAdoptedTypeParams(self, declared, file, scope, checkerHir(self, file).types[node].pos);
}

/** Returns `declared` plus `adoptedTypeParamsInScope`, each mapped to itself. */
function withAdoptedTypeParams(self: Checker, declared: MapperId, file: FileId, scope: ScopeId, pos: u32): MapperId {
  const adopted = pinned(adoptedTypeParamsInScope(self, file, scope, pos));
  if (adopted.length === 0) return declared;
  const pairs = pinned(vecCopied(checkerTypes(self).mapping(declared)));
  for (const item of adopted.all()) pairs.push([item, item]);
  return checkerTypes(self).mapper(pairs);
}

/**
 * `links.outerTypeParameters` of `getObjectTypeInstantiation` for an
 * `InstantiationExpressionType` with that `node`, each mapped to itself.
 */
export function identityMapperForInstantiationExpression(self: Checker, node: InstantiationExpression): MapperId {
  if (node.kind === InstantiationExpressionKind.TypeNode) {
    const { first: file, second: node2 } = node;
    const scope = checkerBound(self, file).typeScope[node2];
    return identityMapperForNode(self, file, scope, node2);
  }
  const { first: file2, second: e2 } = node;
  const hir = checkerHir(self, file2);
  const scope = enclosingScopeOfExpr(self, file2, e2);
  let declared: MapperId = MAPPER_ID_IDENTITY;
  if (typeParamsInScope(self, file2, scope).length !== 0) {
    const candidates = pinned(typeParamNamesInScope(self, file2, scope));
    const mentioned = pinned(
      new Mentioned(
        candidates.moved(),
        /* typeParams */ new Vec<Sym>(64),
        /* this_ */ false,
        /* valuesIn */ new Vec<[u32, u32]>(),
        /* everything */ false,
        /* enclosingInferParams */ new Vec<u32>(64),
      ),
    );
    collectMentionsInNode(self, file2, hir.node<ExprId>(e2, exprIdToNode), mentioned);
    declared = identityMapperOfMentioned(self, file2, scope, hir.exprs[e2].pos, mentioned);
  }
  return withAdoptedTypeParams(self, declared, file2, scope, hir.exprs[e2].pos);
}

/**
 * `getOuterTypeParameters`: a context sensitive function expression, arrow function or object
 * literal method has the type parameters of its contextual signature
 * (`assignContextualParameterTypes`). Returns those of the functions whose bodies contain
 * `pos`, in `scope`. `isTypeParameterPossiblyReferenced` is true for all of them, because
 * walking up from a node never reaches their declaration.
 */
function adoptedTypeParamsInScope(self: Checker, file: FileId, scope: ScopeId, pos: u32): Vec<TypeId> {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const adopted = pinned(new Vec<u32>());
  while (scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const f = kind.value;
      if (hir.fns[f].typeParams.isEmpty() && takesContext(self, file, f) !== null) {
        const body = hir.fns[f].body;
        let holds: boolean;
        switch (body.kind) {
          case FnBodyKind.Block: {
            const stmts = body.value;
            const range = stmts.range();
            const ids = hir.ids;
            const [rangeFrom, to] = range;
            holds = rangeFrom < to && pos >= hir.stmts[stmtIdFrom(ids[rangeFrom])].start;
            break;
          }
          case FnBodyKind.Expr: {
            const body2 = body.value;
            holds = pos >= hir.exprs[body2].pos;
            break;
          }
          case FnBodyKind.None:
            holds = false;
            break;
        }
        if (holds) {
          const sig = sigOfFn(self, file, f);
          adopted.add(adoptedTypeParams(self, sig).all());
        }
      }
    }
    scope = s.parent;
  }
  return adopted.moved();
}

function identityMapperOfDeclaredForNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): MapperId {
  const isInConditionalType = self.files.hasConditionalOrMappedType(file) && isInConditionalTypeWithInfer(self, file, node);
  if (typeParamsInScope(self, file, scope).length === 0 && !isInConditionalType) return MAPPER_ID_IDENTITY;
  // `getObjectTypeInstantiation`, `getTypeFromConditionalTypeNode`: the type a generic alias
  // refers to depends on all of them, referenced or not.
  if (isBodyOfGenericAlias(self, file, scope, node)) return identityMapper(self, file, scope);
  const candidates = pinned(typeParamNamesInScope(self, file, scope));
  const mentioned = pinned(
    new Mentioned(
      candidates.moved(),
      /* typeParams */ new Vec<Sym>(64),
      /* this_ */ false,
      /* valuesIn */ new Vec<[u32, u32]>(),
      /* everything */ false,
      /* enclosingInferParams */ new Vec<u32>(64),
    ),
  );
  collectMentions(self, file, node, mentioned);
  collectMentionsOfEnclosingExtendsTypes(self, file, node, mentioned);
  if (isInConditionalType) mentioned.enclosingInferParams.become(enclosingInferParams(self, file, node));
  const mapper = identityMapperOfMentioned(self, file, scope, checkerHir(self, file).types[node].pos, mentioned);
  // `getIntersectionType`: the alias and all its type arguments are part of the identity of
  // the type (`getAliasKey`). Where the body omits a type parameter, one member carries it
  // instead.
  const body = intersectionAliasBodyPinnedBy(self, file, scope, node);
  if (body !== null) {
    collectMentions(self, file, body, mentioned);
    const all = identityMapper(self, file, scope);
    const pos = checkerHir(self, file).types[body].pos;
    if (identityMapperOfMentioned(self, file, scope, pos, mentioned) !== all) return all;
  }
  return mapper;
}

/**
 * Same for a method's declarations. A body's inferred return type can involve anything in
 * scope.
 */
export function identityMapperForFns(self: Checker, file: FileId, scope: ScopeId, decls: Lasting<[FileId, FnId][]>): MapperId {
  let enclosingInferParams: Pinned<Vec<TypeId>>;
  if (decls.length > 0) {
    const f = decls[0][0];
    const func = decls[0][1];
    enclosingInferParams = inferParamsAroundSignature(self, f, func);
  } else {
    enclosingInferParams = new Vec<u32>(64);
  }
  if (typeParamsInScope(self, file, scope).length === 0 && enclosingInferParams.length === 0) return MAPPER_ID_IDENTITY;
  const candidates = pinned(typeParamNamesInScope(self, file, scope));
  const mentioned = pinned(
    new Mentioned(
      candidates.moved(),
      /* typeParams */ new Vec<Sym>(64),
      /* this_ */ false,
      /* valuesIn */ new Vec<[u32, u32]>(),
      /* everything */ false,
      enclosingInferParams.moved(),
    ),
  );
  for (const [f, func] of decls) {
    collectFnMentions(self, f, func, mentioned);
    const bound = checkerBound(self, f);
    const owner = bound.fns[func].owner;
    if (owner.kind === FnOwnerKind.Member) {
      const member = owner.value;
      const item = bound.memberOwner[member];
      if (item.kind === MemberOwnerKind.TypeLiteral) {
        const literal = item.value;
        collectMentionsOfEnclosingExtendsTypes(self, f, literal, mentioned);
      }
    }
  }
  const result = decls.find(item => item[0] === file) ?? null;
  const pos = result !== null ? checkerHir(self, result[0]).fns[result[1]].start : 0;
  return identityMapperOfMentioned(self, file, scope, pos, mentioned);
}

/** `containsReference` for the declaration `func` and `tp`, one of its own type parameters. */
export function isOwnTypeParameterPossiblyReferenced(self: Checker, file: FileId, func: FnId, tp: TypeParamId): boolean {
  const candidates = pinned(vecOf<u32>([checkerHir(self, file).typeParams[tp].name]));
  const mentioned = pinned(
    new Mentioned(
      candidates.moved(),
      /* typeParams */ new Vec<Sym>(64),
      /* this_ */ false,
      /* valuesIn */ new Vec<[u32, u32]>(),
      /* everything */ false,
      /* enclosingInferParams */ new Vec<u32>(64),
    ),
  );
  collectFnMentions(self, file, func, mentioned);
  const id = checkerBound(self, file).typeParamSymbol[tp];
  if (mentioned.everything || mentioned.valuesIn.length !== 0) return true;
  const sym = new Sym(file, id);
  return mentioned.typeParams.all().some(other => other.equals(sym));
}

/**
 * `isTypeParameterPossiblyReferenced`, `IsConditionalTypeNode(n) &&
 * ForEachChild(n.ExtendsType, containsReference)` walking up from `node`: the `extends` type
 * of a conditional type appears in the substitution types below it.
 */
function collectMentionsOfEnclosingExtendsTypes(self: Checker, file: FileId, node: TypeNodeId, out: Pinned<Mentioned>): void {
  if (!self.files.hasConditionalOrMappedType(file)) return;
  for (;;) {
    const parent = typeNodeIdSome(typeNodeParent(checkerHir(self, file), node));
    if (parent === null) break;
    const kind = checkerHir(self, file).types[parent].kind;
    if (kind.kind === TypeNodeKindTag.Cond) collectMentions(self, file, kind.extends_, out);
    node = parent;
  }
}

/**
 * `getTypeFromConditionalTypeNode` calls `isTypeParameterPossiblyReferenced` for each outer type parameter. That
 * resolves the names in the conditional type until one refers to the parameter, and reports the others. A type
 * node of TypeScript is checked anyway.
 */
function resolveNamesInConditionalType(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): void {
  "use cold";
  const params = typeParamsInScope(self, file, scope);
  if (
    params.length === 0 ||
    checkerBound(self, file).isUncheckedType(node) ||
    isInferredFile(self, file) ||
    isBodyOfGenericAlias(self, file, scope, node)
  )
    return;
  const hir = checkerHir(self, file);
  const resolved = pinned(new Vec<u32>(64));
  for (const param of params) {
    const paramData = data(self, param);
    if (paramData.it.kind !== TypeDataKind.TypeParam) continue;
    const { first: declaredIn, second: tp } = paramData.it;
    if (declaredIn !== file || !typeParamHasOneDeclaration(self, file, tp)) continue;
    const id = checkerBound(self, file).typeParamSymbol[tp];
    const container = hir.parent(hir.node<TypeParamId>(tp, typeParamIdToNode));
    const names = pinned(new Vec<u32>());
    let around: Node = hir.node<TypeNodeId>(node, typeNodeIdToNode);
    while (nodeIsSome(around) && around !== container && hir.withKind(around) !== Kind.Block) {
      const data2 = hir.data(around);
      if (data2.kind === NodeDataKind.Type) {
        const t = data2.value;
        const kind = hir.types[t].kind;
        if (kind.kind === TypeNodeKindTag.Cond) {
          const extends_ = kind.extends_;
          collectNamesOfTypes(hir, hir.node<TypeNodeId>(extends_, typeNodeIdToNode), names);
        }
      }
      around = hir.parent(around);
    }
    if (around === container) collectNamesOfTypes(hir, hir.node<TypeNodeId>(node, typeNodeIdToNode), names);
    for (const name of names.all()) {
      const kind = hir.types[name].kind;
      let isFound: boolean;
      switch (kind.kind) {
        case TypeNodeKindTag.Ref: {
          const text = kind.name;
          if (checkerBound(self, file).isUncheckedType(name)) continue;
          const scope = checkerBound(self, file).typeScope[name];
          const isResolved = resolved.all().includes(name);
          resolved.push(name);
          const typeReferenceName = resolveTypeReferenceName(self, file, scope, text, isResolved);
          isFound = typeReferenceName !== null && typeReferenceName.equals(new Sym(file, id));
          break;
        }
        case TypeNodeKindTag.Typeof: {
          const expr = kind.expr;
          if (exprIdIsSome(expr)) {
            const first = firstIdentifier(hir, expr);
            const bound = checkerBound(self, file);
            const symbol = bound.symbolOfExpr(first);
            if (hir.exprs[first].kind.kind === ExprKindTag.This) {
              isFound = true;
            } else if (symbolIdIsNone(symbol)) {
              // What another file declares isn't inside `container`.
              typeFromNode(self, file, name);
              isFound = false;
            } else {
              // `isNodeDescendantOf`
              isFound = bound
                .symbol(symbol)
                .decls.some(x => nodeIsSome(hir.findAncestor(hir.node<Decl>(x, declToNode), (it: Node): boolean => it === container)));
            }
            break;
          }
          isFound = true;
          break;
        }
        default:
          isFound = false;
      }
      if (isFound) break;
    }
  }
}

/** True if a conditional type around `node` has an `infer` type. */
function isInConditionalTypeWithInfer(self: Checker, file: FileId, node: TypeNodeId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (;;) {
    const parent = typeNodeIdSome(typeNodeParent(hir, node));
    if (parent === null) break;
    const kind = hir.types[parent].kind;
    if (kind.kind === TypeNodeKindTag.Cond) {
      const extends_ = kind.extends_;
      if (scopeIdIsSome(bound.typeScope[extends_])) return true;
    }
    node = parent;
  }
  return false;
}

function collectFnMentions(self: Checker, file: FileId, func: FnId, out: Pinned<Mentioned>): void {
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  if (f.body.kind !== FnBodyKind.None && typeNodeIdIsNone(f.ret)) {
    out.everything = true;
    return;
  }
  const from = f.typeParams.start;
  const end = (f.typeParams.start + f.typeParams.len) >>> 0;
  for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    collectMentions(self, file, hir.typeParams[tp].constraint, out);
    collectMentions(self, file, hir.typeParams[tp].default_, out);
  }
  const fromStart = f.params.start;
  const end2 = (f.params.start + f.params.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = paramIdFrom(i);
    // FOR SPEED: the type is the only child that has children.
    if (
      exprIdIsNone(hir.params[p].default_) &&
      hir.pats[hir.params[p].pat].kind.kind === PatKindTag.Ident &&
      fileInParamModifiers(hir, p).isEmpty()
    ) {
      collectMentions(self, file, hir.params[p].ty, out);
    } else {
      collectMentionsInNode(self, file, hir.node<ParamId>(p, paramIdToNode), out);
    }
  }
  collectMentions(self, file, f.thisTy_2(hir), out);
  collectMentions(self, file, f.ret, out);
}

/** `containsReference` for a node that need not be a type node. */
function collectMentionsInNode(self: Checker, file: FileId, node: Node, out: Pinned<Mentioned>): void {
  const hir = checkerHir(self, file);
  const left = pinned(new Vec<u32>(64));
  left.push(node);
  while (left.length > 0) {
    const node = left.pop();
    if (out.everything) break;
    const data = hir.data(node);
    let isMethod: boolean;
    switch (data.kind) {
      case NodeDataKind.Type:
        collectMentions(self, file, data.value, out);
        continue;
      case NodeDataKind.Member: {
        const m = data.value;
        isMethod = hir.members[m].kind === MemberKind.Method;
        break;
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        isMethod = hir.props[p].kind === PropKind.Method;
        break;
      }
      default:
        isMethod = false;
    }
    if (isMethod && fnIdIsSome(hir.functionOf(node))) {
      collectFnMentions(self, file, hir.functionOf(node), out);
      continue;
    }
    hir.forEachChild(node, child => {
      left.push(child);
      return false;
    });
  }
}

function collectMentions(self: Checker, file: FileId, node: TypeNodeId, out: Pinned<Mentioned>): void {
  if (typeNodeIdIsNone(node) || out.everything) return;
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  let types: IdList<TypeNodeId>;
  let t: TypeNodeId;
  arm2: {
    switch (kind.kind) {
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
      case TypeNodeKindTag.UniqueSymbol:
        return;
      case TypeNodeKindTag.Heritage: {
        const range = kind.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const n = typeNodeIdFrom(all[i]);
          collectMentions(self, file, n, out);
        }
        return;
      }
      case TypeNodeKindTag.Keyword: {
        const keyword = kind.value;
        out.this_ ||= keyword === Keyword.This;
        return;
      }
      case TypeNodeKindTag.Ref: {
        const { name, args } = kind;
        if (name.len === 1 && args.isEmpty()) {
          const [from, to]: [usize, usize] = name.range();
          const range = name.range();
          const names = hir.names;
          const [rangeFrom, rangeTo] = range;
          if (rangeFrom >= rangeTo) unreachable();
          const namesName = names[rangeFrom].text;
          // `getSymbolFromTypeReference`: an inner type parameter can shadow an outer one
          // of the same name.
          if (out.candidates.all().includes(namesName)) {
            const bound = checkerBound(self, file);
            const scope = bound.typeScope[node];
            const found = self.files.resolveName(file, scope, namesName, SYM_FLAGS_TYPE);
            if (found !== null && !out.typeParams.all().some(other => other.equals(found))) out.typeParams.push(found);
          }
        }
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const n = typeNodeIdFrom(all[i]);
          collectMentions(self, file, n, out);
        }
        return;
      }
      case TypeNodeKindTag.Template:
        types = kind.types;
        break;
      case TypeNodeKindTag.Union:
        types = kind.value;
        break;
      case TypeNodeKindTag.Intersection:
        types = kind.value;
        break;
      case TypeNodeKindTag.Array:
        t = kind.value;
        break arm2;
      case TypeNodeKindTag.Keyof:
        t = kind.value;
        break arm2;
      case TypeNodeKindTag.Readonly:
        t = kind.value;
        break arm2;
      case TypeNodeKindTag.Unique:
        t = kind.value;
        break arm2;
      case TypeNodeKindTag.JSDoc:
        t = kind.ty;
        break arm2;
      case TypeNodeKindTag.Tuple: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = from; i < end; i++) {
          const e = tupleElemIdFrom(i);
          const list = hir.tupleElems;
          collectMentions(self, file, (list !== null ? list.all() : [])[e].ty, out);
        }
        return;
      }
      case TypeNodeKindTag.Fn: {
        const func = kind.value;
        collectFnMentions(self, file, func, out);
        return;
      }
      case TypeNodeKindTag.Object: {
        const members = kind.value;
        const from = members.start;
        const end = (members.start + members.len) >>> 0;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          // The type of an index signature is the return type of its function, the same
          // node.
          if (fnIdIsSome(hir.members[m].func)) collectFnMentions(self, file, hir.members[m].func, out);
          else collectMentions(self, file, hir.members[m].ty, out);
        }
        return;
      }
      case TypeNodeKindTag.Cond: {
        const { check_, extends_, yes, no } = kind;
        for (const n of [check_, extends_, yes, no] as const) collectMentions(self, file, n, out);
        return;
      }
      case TypeNodeKindTag.Infer: {
        const tp = kind.value;
        const declared = new Sym(file, checkerBound(self, file).typeParamSymbol[tp]);
        if (!out.typeParams.all().some(other => other.equals(declared))) out.typeParams.push(declared);
        collectMentions(self, file, hir.typeParams[tp].constraint, out);
        return;
      }
      case TypeNodeKindTag.Mapped: {
        const m = kind.value;
        const list = hir.mapped;
        const mapped = (list !== null ? list.all() : [])[m];
        collectMentions(self, file, hir.typeParams[mapped.param].constraint, out);
        collectMentions(self, file, mapped.nameTy, out);
        collectMentions(self, file, mapped.ty, out);
        return;
      }
      case TypeNodeKindTag.IndexedAccess: {
        const { obj, index } = kind;
        collectMentions(self, file, obj, out);
        collectMentions(self, file, index, out);
        return;
      }
      case TypeNodeKindTag.Typeof: {
        const { args, expr } = kind;
        // `isTypeParameterPossiblyReferenced`: the type of a value can involve the type
        // parameters that enclose its declaration.
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const n = typeNodeIdFrom(all[i]);
          collectMentions(self, file, n, out);
        }
        if (exprIdIsNone(expr)) {
          out.everything = true;
          return;
        }
        const root = firstIdentifier(hir, expr);
        // `typeof this.x`
        const kind2 = hir.exprs[root].kind;
        if (kind2.kind !== ExprKindTag.Ident) {
          out.everything = true;
          return;
        }
        const name = kind2.value;
        const bound = checkerBound(self, file);
        const symbol = bound.symbolOfExpr(root);
        // Nothing in the file declares it, so its declaration has no enclosing type
        // parameter.
        if (symbolIdIsNone(symbol)) return;
        const decls = bound.symbol(symbol).decls;
        let scope: ScopeId = bound.typeScope[node];
        while (scopeIdIsSome(scope)) {
          const s = bound.scopes[scope];
          // A function or a class is inside itself (`isNodeDescendantOf`).
          const kind = s.kind;
          let isItsOwn: boolean;
          if (kind.kind === ScopeKindTag.Fn) {
            const decl: Decl = { kind: DeclKind.Fn, value: kind.value };
            isItsOwn = decls.some(other => equalsDecl(other, decl));
          } else if (kind.kind === ScopeKindTag.Class) {
            const decl: Decl = { kind: DeclKind.Class, value: kind.value };
            isItsOwn = decls.some(other => equalsDecl(other, decl));
          } else {
            isItsOwn = false;
          }
          const local = bound.lookup(s.locals, name);
          const local2 = local !== null ? bound.exportSymbolOfValueSymbolIfExported(local) : null;
          if (isItsOwn || local2 === symbol) break;
          scope = s.parent;
        }
        if (scopeIdIsSome(scope)) {
          const x = scope;
          if (!out.valuesIn.all().some(other => other[0] === file && other[1] === x)) {
            out.valuesIn.push([file, scope]);
            return;
          }
        }
        return;
      }
      case TypeNodeKindTag.Import: {
        const range = kind.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const n = typeNodeIdFrom(all[i]);
          collectMentions(self, file, n, out);
        }
        return;
      }
      case TypeNodeKindTag.Predicate: {
        const { param, ty } = kind;
        out.this_ ||= param === KNOWN_this;
        collectMentions(self, file, ty, out);
        return;
      }
    }
    const range = types.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const n = typeNodeIdFrom(all[i]);
      collectMentions(self, file, n, out);
    }
    return;
  }
  collectMentions(self, file, t, out);
}

/**
 * `getOuterTypeParameters` for a function type or a member of a type literal: the `infer` type parameters of the
 * conditional types around it.
 */
function inferParamsAroundSignature(self: Checker, file: FileId, func: FnId): Vec<TypeId> {
  const bound = checkerBound(self, file);
  if (!bound.fns[func].isInConditionalType) return new Vec<u32>(64);
  const owner = bound.fns[func].owner;
  let node: TypeNodeId;
  if (owner.kind === FnOwnerKind.Type) {
    node = owner.value;
  } else if (owner.kind === FnOwnerKind.Member) {
    const member = owner.value;
    const item = bound.memberOwner[member];
    if (item.kind === MemberOwnerKind.TypeLiteral) {
      node = item.value;
    } else {
      return new Vec<u32>(64);
    }
  } else {
    return new Vec<u32>(64);
  }
  return enclosingInferParams(self, file, node);
}

function enclosingInferParams(self: Checker, file: FileId, node: TypeNodeId): Vec<TypeId> {
  const declared = pinned(new Vec<u32>());
  for (;;) {
    const parent = typeNodeIdSome(typeNodeParent(checkerHir(self, file), node));
    if (parent === null) break;
    const kind = checkerHir(self, file).types[parent].kind;
    if (kind.kind === TypeNodeKindTag.Cond) {
      collectInferParams(self, file, kind.extends_, declared);
    }
    node = parent as u32;
  }
  const all = declared.all();
  const vec = pinned(new Vec<u32>(64));
  vec.reserve(all.length);
  for (const item of all) {
    vec.push(typeParam(self, file, item));
  }
  return vec.moved();
}

/**
 * `getDeclaredTypeOfSymbol(getSymbolOfDeclaration(tp))`: the declarations of one symbol
 * declare one type parameter (`infer T` twice in one `extends` type, `<A, A>`).
 */
export function declaredTypeOfTypeParameter(self: Checker, file: FileId, tp: TypeParamId): TypeId {
  const symbol = checkerBound(self, file).typeParamSymbol[tp];
  if (symbolIdIsNone(symbol)) return typeParam(self, file, tp);
  const sym = self.files.sym(file, symbol);
  return declaredType(self, sym);
}

/**
 * `getLocalTypeParametersOfClassOrInterfaceOrTypeAlias`: the type parameters of all the
 * declarations of a class, an interface or an alias, in order of first occurrence. Those with
 * the same name are one type parameter.
 */
export function typeParamsOfSymbol(self: Checker, sym: Sym): List<TypeId> {
  return { kind: ListKind.Own, value: localTypeParamsOfSymbol(self, sym).all() };
}

/** Same, for callers that only read them. */
export function localTypeParamsOfSymbol(self: Checker, sym: Sym): Vec<TypeId> {
  "use inline";
  const onlyTypeParamList = self.files.onlyTypeParamList(sym);
  if (onlyTypeParamList !== null) {
    const [file, params] = onlyTypeParamList;
    return typesOfDistinctTypeParams(self, file, params);
  }
  return localTypeParamsOfSeveralDeclarations(self, sym);
}

function typesOfDistinctTypeParams(self: Checker, file: FileId, params: Span<TypeParamId>): Vec<TypeId> {
  const hir = checkerHir(self, file);
  const types = pinned(new Vec<u32>(64));
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  outer: for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    const name = hir.typeParams[tp].name;
    if (name !== ATOM_NONE && name !== atomEmpty) {
      const fromStart = params.start;
      const end = (params.start + params.len) >>> 0;
      for (let i2 = fromStart; i2 < end; i2++) {
        const earlier = typeParamIdFrom(i2);
        if (earlier === tp) break;
        if (hir.typeParams[earlier].name === name) continue outer;
      }
    }
    types.push(typeParam(self, file, tp));
  }
  return types.moved();
}

function localTypeParamsOfSeveralDeclarations(self: Checker, sym: Sym): Vec<TypeId> {
  "use noinline";
  const lists = pinned(new Vec<[u32, Span<TypeParamId>]>(192));
  self.files.typeParamLists(sym, lists);
  if (self.files.canHaveSeveralTypeParamOwners(sym, lists.all())) return localTypeParamsByOwners(self, sym);
  return localTypeParamsOfLists(self, lists.all());
}

function localTypeParamsOfLists(self: Checker, lists: Lasting<[FileId, Span<TypeParamId>][]>): Vec<TypeId> {
  if (lists.length === 1) {
    const file = lists[0][0];
    const params = lists[0][1];
    return typesOfDistinctTypeParams(self, file, params);
  }
  // Each declaration has its own type parameters here. They're taken from a single
  // declaration as far as it has them, so that whatever a constraint or a default references
  // is among them. That's the declaration with the most type parameters, and among those the
  // first that specifies defaults.
  let best: [FileId, Span<TypeParamId>, boolean] | null = null;
  const all = lists;
  for (const [file, params] of all) {
    const hir = checkerHir(self, file);
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    const hasDefaults = anyFrom(from, end, i => typeNodeIdIsSome(hir.typeParams[typeParamIdFrom(i)].default_));
    if (best === null || params.len > best[1].len || ((params.len as usize) === best[1].len && hasDefaults && !best[2]))
      best = [file, params, hasDefaults];
  }
  if (best === null) return new Vec<u32>(64);
  const [bestFile, spanBest] = best;
  const vec = pinned(new Vec<[u32, u32]>(64));
  const spans = lists;
  for (const [file, params] of spans) {
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    for (let i = from; i < end; i++) {
      const tp = typeParamIdFrom(i);
      const name = checkerHir(self, file).typeParams[tp].name;
      if (vec.all().some(x => x[0] === name)) continue;
      const fromStart = spanBest.start;
      const end2 = (spanBest.start + spanBest.len) >>> 0;
      let b: u32 | null = null;
      for (let i2 = fromStart; i2 < end2; i2++) {
        const item = typeParamIdFrom(i2);
        if (checkerHir(self, bestFile).typeParams[item].name === name) {
          b = item;
          break;
        }
      }
      const param = b !== null ? typeParam(self, bestFile, b) : typeParam(self, file, tp);
      vec.push([name, param]);
    }
  }
  const vecAll = vec.all();
  const vec2 = pinned(new Vec<u32>(64));
  vec2.reserve(vecAll.length);
  for (const item of vecAll) vec2.push(item[1]);
  return vec2.moved();
}

/**
 * `getOuterTypeParametersOfClassOrInterface`: the type parameters of the declarations that
 * enclose `sym`, outermost first, without the `this` types.
 */
export function outerTypeParamsOfSymbol(self: Checker, sym: Sym): List<TypeId> {
  const symbol = self.files.symbol(sym);
  // A merged symbol is declared at the top level of a file or of a namespace in each of its
  // declarations.
  if ((symbol.flags & SYM_FLAGS_MERGED) !== 0) return listDefault<TypeId>();
  const file = sym.file;
  const bound = checkerBound(self, sym.file);
  // The class if it's one, or else the interface's first declaration.
  const all = symbol.decls;
  let found: u32 | null = null;
  for (const item of all) {
    const own = item.kind === DeclKind.Class ? bound.classScope[item.value] : null;
    if (own !== null) {
      found = own;
      break;
    }
  }
  const scopeOfClass = found;
  let own: ScopeId | null;
  if (scopeOfClass !== null) {
    own = scopeOfClass;
  } else {
    const decls = symbol.decls;
    let found: u32 | null = null;
    for (const decl of decls) {
      const scopeId = decl.kind === DeclKind.Interface ? bound.interfaceScope[decl.value] : null;
      if (scopeId !== null) {
        found = scopeId;
        break;
      }
    }
    own = found;
  }
  if (!(own !== null && scopeIdIsSome(own))) return listDefault<TypeId>();
  const typeParams = typeParamsInScope(self, file, bound.scopes[own].parent);
  if (
    !typeParams.some(x => {
      return data(self, x).it.kind === TypeDataKind.ThisParam;
    })
  ) {
    return { kind: ListKind.Permanent, value: typeParams };
  }
  const vec = pinned(new Vec<u32>());
  for (const typeParam of typeParams) {
    if (data(self, typeParam).it.kind === TypeDataKind.ThisParam) continue;
    vec.push(typeParam);
  }
  return { kind: ListKind.Own, value: vec.all() };
}

/**
 * The type parameters that the `args` of a `TypeData.Ref` to `sym` correspond to: the outer
 * ones of the declaration, then its own.
 */
export function allTypeParamsOfSymbol(self: Checker, sym: Sym): List<TypeId> {
  if ((self.files.flags(sym) & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0) {
    // The declared type has them as its type arguments.
    const declared = declaredType(self, sym);
    if (data(self, declared).it.kind === TypeDataKind.Ref) return { kind: ListKind.Permanent, value: typeArguments(self, declared) };
  }
  return { kind: ListKind.Own, value: localTypeParamsOfSymbol(self, sym).all() };
}

export function typeParamDecl(self: Checker, param: TypeId): [FileId, TypeParam] | null {
  const paramData = data(self, param);
  if (paramData.it.kind === TypeDataKind.TypeParam) {
    const { first: file, second: tp } = paramData.it;
    return [file, checkerHir(self, file).typeParams[tp]];
  }
  return null;
}

/** `getConstraintOfTypeParameter`. Returns `null` for a circular constraint. */
export function constraintOfTypeParam(self: Checker, param: TypeId): TypeId | null {
  if (self.unresolvedRenamedParams.all.length !== 0) self.unresolvedRenamedParams.remove(param);
  const cached = self.p.typeParamConstraints.lookUp(self.task, param);
  if (cached !== undefined) return cached;
  // The constraint of a `this` type or a marker type is assigned when the type is
  // created.
  const paramData = data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return constraintFromTypeParam(self, param);
  const { first: file, second: tp, third: enclosingMapper } = paramData.it;
  const before = nonCacheableMark(self);
  const scope = beginScope(self);
  const constraint = resolveConstraintOfTypeParam(self, param, file, tp, enclosingMapper);
  const ended = endScope(self, scope);
  const cacheableMark = nonCacheableMark(self);
  if (cacheableMark[0] === before[0] && cacheableMark[1] === before[1] && !(ended instanceof ThrownTaskOpen)) {
    self.p.typeParamConstraints.insert(self.task, param, constraint, ended);
  }
  return constraint;
}

function localTypeParamsByOwners(self: Checker, sym: Sym): Vec<TypeId> {
  "use noinline";
  return localTypeParamsOfListsWithOwners(self, self.files.typeParamListsAndOwners(sym).all());
}

function localTypeParamsOfListsWithOwners(self: Checker, lists: Lasting<[FileId, Span<TypeParamId>, [boolean, u32]][]>): Vec<TypeId> {
  "use inline";
  if (lists.length === 1) {
    const file = lists[0][0];
    const params = lists[0][1];
    return typesOfDistinctTypeParams(self, file, params);
  }
  // Each declaration has its own type parameters here. They're taken from a single
  // declaration as far as it has them, so that whatever a constraint or a default references
  // is among them. That's the declaration with the most type parameters, and among those the
  // first that specifies defaults.
  let best: [FileId, Span<TypeParamId>, [boolean, u32], boolean] | null = null;
  for (const [file, params, owner] of lists) {
    const hir = checkerHir(self, file);
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    const hasDefaults = anyFrom(from, end, i => typeNodeIdIsSome(hir.typeParams[scopeIdFrom(i)].default_));
    const fileId: [FileId, Span<TypeParamId>, [boolean, u32], boolean] | null = best;
    if (fileId === null || params.len > fileId[1].len || ((params.len as usize) === fileId[1].len && hasDefaults && !fileId[3]))
      best = [file, params, owner, hasDefaults];
  }
  const span: [u32, Span<TypeParamId>, [boolean, u32], boolean] | null = best;
  if (span === null) return new Vec<u32>(64);
  const bestFile = span[0];
  const spanBest = span[1];
  const bestOwner = span[2];
  const all = pinned(new Vec<[u32, [boolean, u32], u32]>(64));
  for (const [file, params, owner] of lists) {
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    for (let i = from; i < end; i++) {
      const tp = scopeIdFrom(i);
      const name = checkerHir(self, file).typeParams[tp].name;
      if (all.all().some(x => x[0] === name && parts2Eq<boolean, u32>(x[1], owner, boolEq, atomEq))) continue;
      const fromStart = spanBest.start;
      const end2 = (spanBest.start + spanBest.len) >>> 0;
      let found: u32 | null = null;
      for (let i2 = fromStart; i2 < end2; i2++) {
        const item = scopeIdFrom(i2);
        if (parts2Eq<boolean, u32>(owner, bestOwner, boolEq, atomEq) && checkerHir(self, bestFile).typeParams[item].name === name) {
          found = item;
          break;
        }
      }
      const b = found;
      const param = b !== null ? typeParam(self, bestFile, b) : typeParam(self, file, tp);
      all.push([name, owner, param]);
    }
  }
  const all2: Lasting<[u32, [boolean, u32], u32][]> = all.all();
  const vec = pinned(new Vec<u32>(64));
  vec.reserve(all2.length);
  for (const item of all2) {
    vec.push(item[2]);
  }
  return vec.moved();
}

function resolveConstraintOfTypeParam(
  self: Checker,
  param: TypeId,
  file: FileId,
  tp: TypeParamId,
  enclosingMapper: MapperId,
): TypeId | null {
  "use noinline";
  // FOR SPEED: where `getConstraintFromTypeParameter` finds nothing, and resolves nothing but
  // the constraint of `tp.target`, there's no base constraint to resolve first.
  if (enclosingMapper !== MAPPER_ID_IDENTITY) {
    const declared = typeParam(self, file, tp);
    if (constraintOfTypeParam(self, declared) === null) return null;
  } else {
    const list = checkerBound(self, file).inferPositions;
    if ((list !== null ? list.all() : []).length === 0) {
      const [of, declaringParam]: [FileId, TypeParamId, [Span<TypeParamId>, Span<TypeParamId>] | null] = typeParamDeclarationWith(
        self,
        file,
        tp,
        p => p.constraint,
      );
      if (typeNodeIdIsNone(checkerHir(self, of).typeParams[declaringParam].constraint)) return null;
    }
  }
  if (!hasNonCircularBaseConstraint(self, param)) return null;
  return constraintFromTypeParam(self, param);
}

/** `getConstraintFromTypeParameter`: same, whether or not it's circular. */
export function constraintFromTypeParam(self: Checker, param: TypeId): TypeId | null {
  if (self.unresolvedRenamedParams.all.length !== 0) self.unresolvedRenamedParams.remove(param);
  const it = data(self, param).it;
  if (it.kind !== TypeDataKind.TypeParam) {
    if (it.kind === TypeDataKind.ThisParam) {
      const sym = it.value;
      return declaredType(self, sym);
    }
    if (param === TYPE_ID_MARKER_SUB) return TYPE_ID_MARKER_SUPER;
    if (param === TYPE_ID_MARKER_SUB_FOR_CHECK) return TYPE_ID_MARKER_SUPER_FOR_CHECK;
    return null;
  }
  const { first: file2, second: tp2, third: enclosingMapper2 } = it;
  // `tp.constraint`, if it's known not to be circular or has been assigned.
  const cached = self.p.typeParamConstraints.lookUp(self.task, param);
  if (cached !== undefined && cached !== null) return cached;
  // A cloned type parameter's constraint is the declared constraint instantiated with the
  // clone's mapper.
  if (enclosingMapper2 !== MAPPER_ID_IDENTITY) {
    const declared = typeParam(self, file2, tp2);
    const constraint = constraintOfTypeParam(self, declared);
    if (constraint === null) return null;
    const mapper = cloneMapper(self, file2, tp2, enclosingMapper2);
    return instantiate(self, constraint, mapper);
  }
  const [of, declaringParam, lists] = typeParamDeclarationWith(self, file2, tp2, p => p.constraint);
  const node = checkerHir(self, of).typeParams[declaringParam].constraint;
  if (typeNodeIdIsNone(node)) {
    const list = checkerBound(self, file2).inferPositions;
    if ((list !== null ? list.all() : []).length === 0) return null;
    return inferredTypeParamConstraint(self, param, file2, tp2, false);
  }
  let constraint: TypeId = typeFromNode(self, of, node);
  // A constraint of `any` isn't a constraint. A mapped type's key type is still constrained
  // to keys.
  if (hasAnyFlag(self, constraint) && !isErrorType(self, constraint)) {
    const list = checkerHir(self, of).mapped;
    const all: Lasting<Mapped[]> = list !== null ? list.all() : [];
    constraint = all.some(x => x.param === declaringParam) ? checkerUnion(self, GET_INDEX_TYPE_EX_TABLE) : TYPE_ID_UNKNOWN;
  }
  const typeId: TypeId = lists !== null ? inTermsOfOwnTypeParams(self, constraint, [of, lists[0]], [file2, lists[1]]) : constraint;
  return typeId;
}

/**
 * `getConstraintDeclaration`, `getResolvedTypeParameterDefault`: returns the first of all the
 * type parameter's declarations that has the requested `part`, or else its own declaration.
 * Type parameters with the same name in the declarations of a class or an interface are one
 * type parameter. A result from another declaration is returned with that declaration's type
 * parameters and this one's.
 */
export function typeParamDeclarationWith(
  self: Checker,
  file: FileId,
  tp: TypeParamId,
  part: (a: TypeParam) => TypeNodeId,
): [FileId, TypeParamId, [Span<TypeParamId>, Span<TypeParamId>] | null] {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `infer U` occurring twice is one type parameter.
  const symbol = bound.typeParamSymbol[tp];
  if (symbolIdIsSome(symbol) && bound.symbol(symbol).decls.length > 1) {
    for (const decl of bound.symbol(symbol).decls) {
      if (decl.kind === DeclKind.TypeParam) {
        const p = decl.value;
        if (typeNodeIdIsSome(part(hir.typeParams[p]))) return [file, p, null];
      }
    }
  }
  const scope = bound.typeParamScope[tp];
  if (scopeIdIsNone(scope)) return [file, tp, null];
  const kind = bound.scopes[scope].kind;
  let owner: u32;
  let own: Span<TypeParamId>;
  if (kind.kind === ScopeKindTag.Interface) {
    const i = kind.value;
    owner = bound.interfaceSymbol[i];
    own = hir.interfaces[i].typeParams;
  } else if (kind.kind === ScopeKindTag.Class) {
    const c = kind.value;
    owner = bound.classSymbol[c];
    own = hir.classes[c].typeParams;
  } else {
    return [file, tp, null];
  }
  if (symbolIdIsNone(owner)) return [file, tp, null];
  const declared = bound.symbol(owner);
  if (declared.decls.length < 2 && (declared.flags & SYM_FLAGS_MERGED) === 0) return [file, tp, null];
  const name = hir.typeParams[tp].name;
  for (const [of, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(self.files.sym(file, owner)))) {
    const other = checkerHir(self, of);
    const theirs = declTypeParamsOfClassOrInterface(decl, other);
    if (theirs === null) continue;
    const from = theirs.start;
    const end = (theirs.start + theirs.len) >>> 0;
    let found: u32 | null = null;
    for (let i = from; i < end; i++) {
      const p = typeParamIdFrom(i);
      if (other.typeParams[p].name === name && typeNodeIdIsSome(part(other.typeParams[p]))) {
        found = p;
        break;
      }
    }
    if (found !== null) {
      if (of === file && found === tp) return [file, tp, null];
      return [of, found, [theirs, own]];
    }
  }
  return [file, tp, null];
}

/**
 * Rewrites a type that one declaration of a class or an interface expresses in `theirs`, its
 * type parameters, in terms of `own`, those of another declaration. They correspond by name.
 */
function inTermsOfOwnTypeParams(
  checker: Checker,
  ty: TypeId,
  theirs: [FileId, Span<TypeParamId>],
  own: [FileId, Span<TypeParamId>],
): TypeId {
  if (!hasTypeVariables(checker, ty)) return ty;
  const pairs = pinned(roomy<[u32, u32]>(theirs[1].len));
  const self = theirs[1];
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = typeParamIdFrom(i);
    const name = checkerHir(checker, theirs[0]).typeParams[p].name;
    const self2 = own[1];
    const fromStart = self2.start;
    const end2 = (self2.start + self2.len) >>> 0;
    let q: u32 | null = null;
    for (let i2 = fromStart; i2 < end2; i2++) {
      const item = typeParamIdFrom(i2);
      if (checkerHir(checker, own[0]).typeParams[item].name === name) {
        q = item;
        break;
      }
    }
    if (q !== null) pairs.push([typeParam(checker, theirs[0], p), typeParam(checker, own[0], q)]);
  }
  const mapper = checkerTypes(checker).mapper(pairs);
  return instantiate(checker, ty, mapper);
}

/**
 * `instantiateSignatureEx`, the mapper assigned to a cloned type parameter: the mappings of
 * `enclosingMapper`, plus the clones for the type parameters declared in the same list as `tp`.
 * `getUniqueTypeParameters`: its mapper only has the renamed type parameters. The others are
 * the clones for `enclosingMapper` without the new names.
 */
function cloneMapper(self: Checker, file: FileId, tp: TypeParamId, enclosingMapper: MapperId): MapperId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const scope = bound.typeParamScope[tp];
  const scopeKind = scopeIdIsSome(scope) ? bound.scopes[scope].kind : null;
  const list: Span<TypeParamId> =
    scopeKind !== null && scopeKind.kind === ScopeKindTag.Fn
      ? hir.fns[scopeKind.value].typeParams
      : scopeKind !== null && scopeKind.kind === ScopeKindTag.Class
        ? hir.classes[scopeKind.value].typeParams
        : scopeKind !== null && scopeKind.kind === ScopeKindTag.Interface
          ? hir.interfaces[scopeKind.value].typeParams
          : Span.new(tp, 1);
  const mapping = checkerTypes(self).mapping(enclosingMapper);
  // The entries of a renamed clone: its new name, and the serial that distinguishes its
  // clones (`renamedTypeParam`, `uniqueTypeParams`).
  let beforeRenaming: MapperId;
  if (
    mapping.some(x => {
      const data2 = data(self, x[0]);
      return data2.it.kind === TypeDataKind.StringLit || data2.it.kind === TypeDataKind.NumberLit;
    })
  ) {
    const withoutNewNames = pinned(new Vec<[u32, u32]>());
    for (const item of mapping) {
      const data2 = data(self, item[0]);
      if (!!(data2.it.kind === TypeDataKind.StringLit || data2.it.kind === TypeDataKind.NumberLit)) continue;
      withoutNewNames.push(item);
    }
    beforeRenaming = checkerTypes(self).mapper(withoutNewNames);
  } else {
    beforeRenaming = enclosingMapper;
  }
  const from = list.start;
  const end = (list.start + list.len) >>> 0;
  const fresh = pinned(new Vec<[u32, u32]>(64));
  fresh.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) {
    const t = typeParamIdFrom(i);
    const declared = typeParam(self, file, t);
    const keepsName = beforeRenaming !== enclosingMapper && newTypeParamName(self, hir.typeParams[t].name, enclosingMapper) === null;
    const enclosingMapper2 = keepsName ? beforeRenaming : enclosingMapper;
    fresh.push([declared, clonedTypeParam(self, file, t, enclosingMapper2)]);
  }
  const pairs = pinned(roomy<[u32, u32]>(mapping.length + fresh.length));
  for (const item of mapping) {
    if (!!fresh.all().some(x => x[0] === item[0])) continue;
    pairs.push(item);
  }
  pairs.add(fresh.all());
  return checkerTypes(self).mapper(pairs);
}

/** `getInferredTypeParameterConstraint`: the constraint implied for `infer T` by its position. */
export function inferredTypeParamConstraint(
  self: Checker,
  param: TypeId,
  file: FileId,
  tp: TypeParamId,
  omitTypeReferences: boolean,
): TypeId | null {
  "use noinline";
  const bound = checkerBound(self, file);
  const symbol = bound.typeParamSymbol[tp];
  if (symbolIdIsNone(symbol)) return null;
  const decls = bound.symbol(symbol).decls;
  let found: boolean = false;
  for (const decl of decls) {
    if (decl.kind === DeclKind.TypeParam) {
      const p = decl.value;
      const list = bound.inferPositions;
      const all: Lasting<[u32, InferPosition][]> = list !== null ? list.all() : [];
      const result = searchBy(all, x => typeParamIdCmp(x[0], p));
      const inferPosition = !(result instanceof ThrownUsize)
        ? (bound.inferPositions !== null ? bound.inferPositions.all() : [])[result][1]
        : null;
      if (inferPosition !== null) {
        found = true;
        break;
      }
    }
  }
  if (!found) return null;
  if (!omitTypeReferences) {
    const known = self.p.inferredConstraints.lookUp(self.task, param);
    if (known !== undefined) return known;
    const raw = check_Provisional(self, { kind: QueryKind.InferredConstraint, value: param });
    if (raw !== null) return raw !== 0n ? (int(raw & 0xffffffffn) - 1) >>> 0 : null;
    if (!enter(self, { kind: QueryKind.InferredConstraint, value: param })) return null;
  }
  const inferences = pinned(new Vec<u32>());
  for (const decl of decls) {
    if (decl.kind !== DeclKind.TypeParam) continue;
    const p = decl.value;
    const list = bound.inferPositions;
    const all: Lasting<[u32, InferPosition][]> = list !== null ? list.all() : [];
    const result = searchBy(all, x => typeParamIdCmp(x[0], p));
    const inferPosition = !(result instanceof ThrownUsize)
      ? (bound.inferPositions !== null ? bound.inferPositions.all() : [])[result][1]
      : null;
    if (inferPosition !== null && inferPosition.kind === InferPositionKind.TypeArgument && !omitTypeReferences) {
      const { first: node, second: index } = inferPosition;
      const hir = checkerHir(self, file);
      const kind = hir.types[node].kind;
      if (kind.kind !== TypeNodeKindTag.Ref) continue;
      const { name, args } = kind;
      const range = name.range();
      const names = hir.names;
      const [from, to] = range;
      const names2 = pinned(new Vec<u32>(64));
      names2.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) names2.push(names[i].text);
      const sym = self.files.resolveEntity(file, bound.typeScope[node], names2.all(), SYM_FLAGS_TYPE);
      if (sym === null) continue;
      const sym2 = self.files.resolveAliasAs(sym, SYM_FLAGS_TYPE);
      if (sym2 === null) continue;
      const sym3 = mergedSymbolOfClassOrInterface(self, sym2);
      // `getTypeParametersForTypeReferenceOrImport`
      const reference = typeFromNode(self, file, node);
      if (isErrorType(self, reference)) continue;
      const params = pinned(localTypeParamsOfSymbol(self, sym3));
      if (index >= params.length) continue;
      const target = params.room[index];
      const declared = constraintOfTypeParam(self, target);
      if (declared === null) continue;
      // `newDeferredTypeMapper`: the type arguments aren't resolved unless the
      // constraint references a type parameter.
      let constraint: TypeId;
      if (hasTypeVariables(self, declared)) {
        const actual = pinned(typesFromNodes(self, file, args));
        const filled = pinned(fillTypeArgs(self, params.all(), actual.all()));
        const mapper = mapperFrom(self, params.all(), filled.all());
        constraint = instantiate(self, declared, mapper);
      } else {
        constraint = declared;
      }
      // `U extends T` in `Foo<infer X, infer X>` says that X extends X.
      if (constraint !== param) inferences.push(constraint);
    } else if (inferPosition !== null && inferPosition.kind === InferPositionKind.Rest) {
      inferences.push(arrayOf(self, TYPE_ID_UNKNOWN));
    } else if (inferPosition !== null && inferPosition.kind === InferPositionKind.Template) {
      inferences.push(TYPE_ID_STRING);
    } else if (inferPosition !== null && inferPosition.kind === InferPositionKind.MappedKey) {
      inferences.push(checkerUnion(self, GET_INDEX_TYPE_EX_TABLE));
    } else if (inferPosition !== null && inferPosition.kind === InferPositionKind.MappedTemplate) {
      const checked = inferPosition.value;
      // `{ [K in X]: E } extends { [_ in Y]: infer T } ? ..`: `E`, with the constraint of
      // `K` substituted for `K`.
      const list = checkerHir(self, file).mapped;
      const mapped = (list !== null ? list.all() : [])[checked];
      const template = typeFromNode(self, file, mapped.ty);
      const key = typeParam(self, file, mapped.param);
      const declaredConstraint = checkerHir(self, file).typeParams[mapped.param].constraint;
      const over = typeNodeIdIsSome(declaredConstraint)
        ? typeFromNode(self, file, declaredConstraint)
        : checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
      const mapper = mapperFrom(self, [key], [over]);
      inferences.push(instantiate(self, template, mapper));
    }
  }
  const constraint = inferences.length === 0 ? null : intersection(self, inferences.all());
  if (!omitTypeReferences) {
    const stored = leave(self, { kind: QueryKind.InferredConstraint, value: param });
    if (!(stored instanceof ThrownTaskOpen)) {
      self.p.inferredConstraints.insert(self.task, param, constraint, stored);
    } else {
      const raw: u64 = constraint !== null ? u64(constraint) + 1n : 0n;
      cacheProvisionally(self, { kind: QueryKind.InferredConstraint, value: param }, raw);
    }
  }
  return constraint;
}

/** `hasTypeParameterDefault`: nothing is resolved, and a circular default counts. */
export function hasTypeParameterDefault(self: Checker, param: TypeId): boolean {
  const paramData = data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return false;
  const { first: file, second: tp } = paramData.it;
  const [of, declaringParam]: [FileId, TypeParamId, [Span<TypeParamId>, Span<TypeParamId>] | null] = typeParamDeclarationWith(
    self,
    file,
    tp,
    p => p.default_,
  );
  return typeNodeIdIsSome(checkerHir(self, of).typeParams[declaringParam].default_) && !isRenamedTypeParam(self, param);
}

/** `getDefaultFromTypeParameter` */
export function defaultOfTypeParam(self: Checker, param: TypeId): TypeId | null {
  const cached: TypeId | null | undefined = self.p.typeParamDefaults.lookUp(self.task, param);
  if (cached !== undefined) return cached;
  const paramData = data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return null;
  const { first: file, second: tp, third: enclosingMapper } = paramData.it;
  const all = self.defaultsInProgress.all();
  let found: One<[u32, usize, boolean]> | null = null;
  for (let i = 0; i < all.length; i++) {
    if (all[i][0] === param) {
      found = oneOf<[u32, usize, boolean]>(all, i);
      break;
    }
  }
  const resolving: One<[u32, usize, boolean]> | null = found;
  if (resolving !== null) {
    resolving[0] = [resolving[0][0], resolving[0][1], true];
    const height = resolving[0][1];
    // The default that's requested twice is the circular one. With another default, a guarded query or a
    // measurement of variances in between, whether it's this one depends on where the cycle was entered.
    const innermost = self.defaultsInProgress.length > 0 ? self.defaultsInProgress.room[self.defaultsInProgress.length - 1] : null;
    const hasOtherDefault = innermost !== null && innermost[0] !== param;
    const isMeasuring = self.unfinishedMeasurements.all().some(x => x.stackHeight >= height);
    self.task.holdBack();
    // The measurement gets its result all the same, and it's one that no other task may take before the commit.
    self.hasUncommittedMeasurementCycle ||= isMeasuring;
    if (hasOtherDefault || isMeasuring || anyFrom(height, self.stack.length, i => isGuarded(self.stack.room[i]))) closeCycle(self, height);
    return null;
  }
  const before = nonCacheableMark(self);
  const scope = beginScope(self);
  const default_ = resolveDefaultOfTypeParam(self, param, file, tp, enclosingMapper);
  const ended = endScope(self, scope);
  const cacheableMark = nonCacheableMark(self);
  if (cacheableMark[0] === before[0] && cacheableMark[1] === before[1] && !(ended instanceof ThrownTaskOpen)) {
    const stored: Stored = ended as u64;
    self.p.typeParamDefaults.insert(self.task, param, default_, stored);
  }
  return default_;
}

/** `getResolvedTypeParameterDefault(t) == circularConstraintType` */
export function hasCircularDefault(self: Checker, param: TypeId): boolean {
  "use inline";
  defaultOfTypeParam(self, param);
  const circular = self.p.circularTypeParamDefaults;
  return circular.get(self.task, param) !== null;
}

/**
 * `getResolvedTypeParameterDefault`. Returns `null` for `noConstraintType` and
 * `circularConstraintType`.
 */
function resolveDefaultOfTypeParam(self: Checker, param: TypeId, file: FileId, tp: TypeParamId, enclosingMapper: MapperId): TypeId | null {
  "use noinline";
  // A cloned type parameter's default is the declared default instantiated with the clone's
  // mapper.
  if (enclosingMapper !== MAPPER_ID_IDENTITY) {
    const declared = typeParam(self, file, tp);
    const default_ = defaultOfTypeParam(self, declared);
    if (default_ === null) return null;
    const mapper = cloneMapper(self, file, tp, enclosingMapper);
    return instantiate(self, default_, mapper);
  }
  const [of, declaringParam, lists] = typeParamDeclarationWith(self, file, tp, p => p.default_);
  const node = checkerHir(self, of).typeParams[declaringParam].default_;
  if (typeNodeIdIsNone(node)) return null;
  self.defaultsInProgress.push([param, self.stack.length, false]);
  const default_ = typeFromNode(self, of, node);
  const resolving = self.defaultsInProgress.length > 0 ? self.defaultsInProgress.pop() : null;
  if (resolving !== null && resolving[2]) {
    // This result is final, whatever else is in progress. Store in this order, so that
    // another task that finds no default also finds the reason.
    self.p.circularTypeParamDefaults.insert(self.task, param, true, newStored());
    self.p.typeParamDefaults.insert(self.task, param, null, newStored());
    return null;
  }
  const typeId = lists !== null ? inTermsOfOwnTypeParams(self, default_, [of, lists[0]], [file, lists[1]]) : default_;
  return typeId;
}

/**
 * `fillTypeArgs` for `sig`'s type parameters, whose defaults may reference those of the type
 * it was found in.
 */
export function fillSigTypeArgs(self: Checker, sig: SigId, params: Lasting<TypeId[]>, args: Lasting<TypeId[]>): Vec<TypeId> {
  return fillSigTypeArgsAs(self, sig, params, args, false);
}

/** For `isJs`, see `fillTypeArgsAs`. */
export function fillSigTypeArgsAs(
  self: Checker,
  sig: SigId,
  params: Lasting<TypeId[]>,
  args: Lasting<TypeId[]>,
  isJs: boolean,
): Vec<TypeId> {
  const filled = pinned(fillTypeArgsAs(self, params, args, isJs));
  const outer = outerMapperOfSig(self, sig);
  const all = filled.all();
  const count = Math.min(all.length, params.length);
  for (let i = args.length; i < count; i++) {
    const param = params[i];
    // A cloned type parameter's default is already instantiated with them.
    const it = data(self, param).it;
    if (it.kind === TypeDataKind.TypeParam && it.third === MAPPER_ID_IDENTITY) {
      const next = instantiate(self, all[i], outer);
      all[i] = next;
    }
  }
  return filled.moved();
}

/**
 * `fillMissingTypeArguments`: returns `args`, with defaults for the parameters that weren't
 * given one.
 */
export function fillTypeArgs(self: Checker, params: Lasting<TypeId[]>, args: Lasting<TypeId[]>): Vec<TypeId> {
  return fillTypeArgsAs(self, params, args, false);
}

/**
 * With `isJs` (`isJavaScriptImplicitAny`), a missing argument is `any` if its parameter has
 * no default, or a default identical to `unknown` or `{}`.
 */
export function fillTypeArgsAs(self: Checker, params: Lasting<TypeId[]>, args: Lasting<TypeId[]>, isJs: boolean): Vec<TypeId> {
  const actual = Math.min(args.length, params.length);
  const filled = pinned(roomy<u32>(params.length));
  filled.add(subarray(args, 0, actual));
  // Invalid forward references in default types are mapped to the error type.
  filled.resize(params.length, TYPE_ID_ERROR);
  // The index of each parameter in `params`. Filled in when a default first needs it.
  const places = pinned(HashMap.default2<TypeId, usize, typeof OfTypesTypeId>(OfTypesTypeId));
  const end = params.length;
  for (let i = actual; i < end; i++) {
    const default_ = defaultOfTypeParam(self, params[i]);
    let typeId: TypeId;
    if (default_ !== null && isJs && (default_ === TYPE_ID_UNKNOWN || isIdentical(self, default_, TYPE_ID_EMPTY_OBJECT))) {
      typeId = TYPE_ID_ANY;
    } else if (default_ !== null) {
      // `filled` changes with every default, so each one would get a new mapper. Most don't need one.
      switch (checkerTypes(self).instantiationClass(default_)) {
        case InstantiationClass.Unchanged:
          typeId = default_;
          break;
        case InstantiationClass.TypeParameter: {
          if (places.rows.keys.length === 0) {
            // Like a mapper, keep the first of two equal parameters.
            for (let at = 0; at < params.length; at++) {
              const param = params[at];
              places.findOrInsert(param, at);
            }
          }
          const finish = places.lookUp(default_);
          const target = finish !== undefined ? filled.room[finish] : null;
          typeId = instantiateTypeParameterOnce(self, default_, target);
          break;
        }
        default: {
          const mapper = mapperFrom(self, params, filled.all());
          typeId = instantiate(self, default_, mapper);
          break;
        }
      }
    } else if (default_ === null && isJs) {
      typeId = TYPE_ID_ANY;
    } else {
      typeId = TYPE_ID_UNKNOWN;
    }
    filled.room[i] = typeId;
  }
  return filled.moved();
}

/** The type that `sym` denotes in a type position. */
export function declaredType(self: Checker, sym: Sym): TypeId {
  "use inline";
  const get2 = self.p.declaredTypes.get(self.task, sym);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  return resolveDeclaredType(self, sym);
}

function resolveDeclaredType(self: Checker, sym: Sym): TypeId {
  "use noinline";
  for (;;) {
    const ty = resolveDeclaredTypeOnce(self, sym);
    if (self.unwindTo !== self.stack.length || !retryTooDeepQuery(self, { kind: QueryKind.Declared, value: sym })) return ty;
    const get2 = self.p.declaredTypes.get(self.task, sym);
    if (get2 !== null) {
      const known = get2[0];
      return known;
    }
  }
}

/** Inlined. See `resolveTypeOfSymbolOnce`. */
function resolveDeclaredTypeOnce(self: Checker, sym: Sym): TypeId {
  "use inline";
  const raw = check_Provisional(self, { kind: QueryKind.Declared, value: sym });
  if (raw !== null) return int(raw & 0xffffffffn);
  if (!enter(self, { kind: QueryKind.Declared, value: sym })) {
    if (self.foundCycle) return TYPE_ID_ERROR;
    return TYPE_ID_BLANK;
  }
  const flags = self.files.flags(sym);
  const isTypeAlias = (flags & SYM_FLAGS_TYPE_ALIAS) !== 0;
  // The case where `declaredTypeUncached` would reach `getDeclaredTypeOfEnum`, which also
  // assigns the members' declared types.
  const isEnum = (flags & SYM_FLAGS_ENUM) !== 0 && (flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE | SYM_FLAGS_TYPE_ALIAS)) === 0;
  let ty: u32;
  let memberTypes: Pinned<Vec<[Sym, u32]>>;
  if (isEnum) {
    const declaredTypeOfEnum = getDeclaredTypeOfEnum(self, sym);
    ty = declaredTypeOfEnum[0];
    memberTypes = declaredTypeOfEnum[1];
  } else {
    ty = declaredTypeUncached(self, sym);
    memberTypes = new Vec<[Sym, u32]>();
  }
  const left = leave(self, { kind: QueryKind.Declared, value: sym });
  // `getDeclaredTypeOfTypeAlias`: `popTypeResolution` fails.
  if (self.leftACycle) {
    const stored = cycleResult(self);
    const declaration = aliasDeclaration(self, sym);
    if (declaration !== null) {
      const [file, alias] = declaration;
      const start = checkerHir(self, file).aliases[alias].namePos;
      const err = pinned(newDiagnostic(self, [file, start, endOfTokenAt(self, file, start)], 2456, [{ kind: ArgKind.Sym, value: sym }]));
      addDiagnosticOf(self, { kind: QueryKind.Declared, value: sym }, err);
    }
    // `if links.declaredType == nil`: the value of an inner evaluation above a `resolutionStart` barrier stays, and
    // `links.typeParameters` stays as that evaluation left it.
    const get2 = self.p.declaredTypes.get(self.task, sym);
    if (get2 !== null) {
      const known = get2[0];
      return known;
    }
    return self.p.declaredTypes.insert(self.task, sym, [TYPE_ID_ERROR, true], stored)[0];
  }
  if (!(left instanceof ThrownTaskOpen) && isEnum) {
    // `getDeclaredTypeOfEnum` assigns `declaredType` of the enum and of each of its members, whatever a nested
    // call has assigned.
    const all = memberTypes.all();
    for (const [member, memberType] of all) {
      self.p.declaredTypes.rewrite(self.task, member, [memberType, false], left);
    }
    self.p.declaredTypes.rewrite(self.task, sym, [ty, false], left);
  } else {
    if (!(left instanceof ThrownTaskOpen) && isTypeAlias) {
      // `getDeclaredTypeOfTypeAlias` assigns `links.typeParameters` after a `popTypeResolution` that succeeds, and
      // keeps the `declaredType` of an inner evaluation above a `resolutionStart` barrier.
      const get2 = self.p.declaredTypes.get(self.task, sym);
      if (get2 !== null) {
        const known = get2[0];
        self.p.declaredTypes.rewrite(self.task, sym, [known, false], left);
        return known;
      }
      self.p.declaredTypes.insert(self.task, sym, [ty, false], left);
    } else {
      if (!(left instanceof ThrownTaskOpen)) {
        self.p.declaredTypes.insert(self.task, sym, [ty, false], left);
      } else {
        if (!(left instanceof ThrownTaskOpen)) unreachable();
        cacheProvisionally(self, { kind: QueryKind.Declared, value: sym }, u64(ty));
      }
    }
  }
  // `getDeclaredTypeOfClassOrInterface` calls `isThislessInterface` once `links.declaredType`
  // is assigned. In a cycle of `extends`, the answers depend on which interface is created
  // first.
  if ((self.files.flags(sym) & SYM_FLAGS_INTERFACE) !== 0) checkerHasThisType(self, sym);
  return ty;
}

/** `tryGetDeclaredTypeOfSymbol` */
function declaredTypeUncached(self: Checker, sym: Sym): TypeId {
  const flags = self.files.flags(sym);
  if ((flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0) {
    // `getDeclaredTypeOfClassOrInterface`: a reference to itself whose type arguments are
    // its outer type parameters and its own.
    const outer = outerTypeParamsOfSymbol(self, sym);
    const local = pinned(localTypeParamsOfSymbol(self, sym));
    const all = listDeref<TypeId>(outer);
    const localAll = local.all();
    const args = pinned(new Vec<u32>(64));
    args.add(all);
    args.add(localAll);
    return internKey(self, { kind: TypeKeyKind.Ref, target: sym, args: args.all() });
  }
  if ((flags & SYM_FLAGS_TYPE_ALIAS) !== 0) {
    const declaration = aliasDeclaration(self, sym);
    if (declaration !== null) {
      const [file, a] = declaration;
      return typeFromNode(self, file, checkerHir(self, file).aliases[a].ty);
    }
  }
  if ((flags & SYM_FLAGS_ENUM) !== 0) return enumType(self, sym);
  if ((flags & SYM_FLAGS_ENUM_MEMBER) !== 0) return enumMemberType(self, sym);
  if ((flags & SYM_FLAGS_TYPE_PARAMETER) !== 0) {
    for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
      if (decl.kind === DeclKind.TypeParam) return typeParam(self, file, decl.value);
    }
  }
  // `getDeclaredTypeOfAlias`
  if ((flags & SYM_FLAGS_ALIAS) !== 0) {
    const target = self.files.resolveAlias(sym);
    if (target !== null && !target.equals(sym)) {
      const target2 = mergedSymbolOfClassOrInterface(self, target);
      return declaredType(self, target2);
    }
  }
  return TYPE_ID_BLANK;
}

/**
 * `getDeclaredTypeOfEnum`: the union of its member types. An enum without members gets a
 * distinct type.
 */
export function enumType(self: Checker, sym: Sym): TypeId {
  return getDeclaredTypeOfEnum(self, sym)[0];
}

/**
 * `getEnumLiteralType`: one type for each value of an enum, named after the member that
 * requests it first.
 */
function getEnumLiteralType(self: Checker, value: EnumValue, enumSymbol: Sym, symbol: Sym): TypeId {
  const key = enumValueKey(value);
  const known = self.enumLiteralTypes.lookUp([enumSymbol, key]);
  if (known !== undefined) {
    return known;
  }
  // The type that another task's run, whose results are published, assigned to the member for
  // this value.
  const get2 = self.p.declaredTypes.get(self.task, symbol);
  let assigned: [TypeId, boolean] | null;
  if (get2 !== null) {
    const assigned2 = get2[0];
    const it = data(self, assigned2).it;
    assigned = it.kind === TypeDataKind.EnumLit && equalsEnumValue(enumValueKey(it.value), key) ? get2 : null;
  } else {
    assigned = null;
  }
  let ty: TypeId;
  if (assigned !== null) {
    const assigned2 = assigned[0];
    ty = assigned2;
  } else {
    ty = intern(self, new Held({ kind: TypeDataKind.EnumLit, member: symbol, value, fresh: false }));
  }
  self.enumLiteralTypes.insert([enumSymbol, key], ty);
  return ty;
}

/** `getDeclaredTypeOfEnum`, with what it assigns to `declaredType` of each member, in its regular form. */
function getDeclaredTypeOfEnum(checker: Checker, sym: Sym): [TypeId, Pinned<Vec<[Sym, TypeId]>>] {
  const memberTypes = pinned(new Vec<[Sym, u32]>());
  for (const [file, decl] of listDeref<[FileId, Decl]>(checker.files.declsOf(sym))) {
    if (decl.kind !== DeclKind.Enum) continue;
    const e = decl.value;
    const list = checkerHir(checker, file).enums;
    const self = (list !== null ? list.all() : [])[e].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const m = enumMemberIdFrom(i);
      // `hasBindableName`
      const list = checkerHir(checker, file).enumMembers;
      if (atomIsNone((list !== null ? list.all() : [])[m].name)) continue;
      const enumMemberSymbol = checkerBound(checker, file).enumMemberSymbol;
      const member = checker.files.sym(file, (enumMemberSymbol !== null ? enumMemberSymbol.all() : [])[m]);
      // `createComputedEnumType`
      const value = enumMemberValue(checker, file, m);
      const memberType =
        value !== null
          ? getEnumLiteralType(checker, value, sym, member)
          : intern(checker, new Held({ kind: TypeDataKind.Enum, symbol: member, fresh: false }));
      memberTypes.push([member, memberType]);
    }
  }
  if (memberTypes.length === 0) {
    const enumType = intern(checker, new Held({ kind: TypeDataKind.Enum, symbol: sym, fresh: false }));
    return [enumType, memberTypes];
  }
  const all = memberTypes.all();
  const members = pinned(new Vec<u32>());
  members.reserve(all.length);
  for (const item of all) members.push(item[1]);
  const union = checkerUnion(checker, members.all());
  const enumType = isUnion(checker, union) ? withAlias(checker, union, sym, []) : union;
  return [enumType, memberTypes];
}

/** `getBaseTypeOfEnumLikeType`: the enum type that `member` belongs to. */
export function enumTypeOfMember(self: Checker, member: Sym): TypeId {
  const parent = self.files.symbol(member).parent;
  if (symbolIdIsNone(parent)) return TYPE_ID_NUMBER;
  const parent2 = self.files.sym(member.file, parent);
  // A class, interface or alias declared under the same name takes precedence in
  // `declaredType`.
  if ((self.files.flags(parent2) & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE | SYM_FLAGS_TYPE_ALIAS)) !== 0) return enumType(self, parent2);
  return declaredType(self, parent2);
}

/** `getDeclaredTypeOfEnumMember`, in its regular form. Only `getDeclaredTypeOfEnum` assigns it. */
export function enumMemberType(self: Checker, member: Sym): TypeId {
  const get2 = self.p.declaredTypes.get(self.task, member);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(member))) {
    if (decl.kind !== DeclKind.EnumMember) continue;
    const m = decl.value;
    const enumType = enumTypeOfMember(self, member);
    const get2 = self.p.declaredTypes.get(self.task, member);
    if (get2 !== null) {
      const known = get2[0];
      return known;
    }
    // `hasBindableName`: `links.declaredType = enumType`
    const list = checkerHir(self, file).enumMembers;
    if (atomIsNone((list !== null ? list.all() : [])[m].name)) return enumType;
    // Nothing the run assigned is stored, because its result is provisional, or because a class, an interface
    // or an alias has the enum's name. What it assigned to the member is among the constituents.
    const parts = check_Parts(self, enumType);
    const computed =
      parts.find(item => {
        const it = data(self, item).it;
        return it.kind === TypeDataKind.Enum && it.symbol.equals(member);
      }) ?? null;
    if (computed !== null) return computed;
    const memberValue = enumMemberValue(self, file, m);
    const value = memberValue !== null ? enumValueKey(memberValue) : null;
    const partsFound =
      parts.find(item => {
        const data2 = data(self, item);
        return data2.it.kind === TypeDataKind.EnumLit && value !== null && equalsEnumValue(value, enumValueKey(data2.it.value));
      }) ?? null;
    return partsFound ?? enumType;
  }
  return TYPE_ID_BLANK;
}

/** `getEnumMemberValue(ast.GetDeclarationOfKind(symbol, ast.KindEnumMember)).Value` */
export function enumMemberValueOfSymbol(self: Checker, member: Sym): EnumValue | null {
  let found: [u32, u32] | null = null;
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(member))) {
    const fileId: [FileId, EnumMemberId] | null = decl.kind === DeclKind.EnumMember ? [file, decl.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  if (found === null) return null;
  const [file, m] = found;
  return enumMemberValue(self, file, m);
}

export function enumMemberValue(self: Checker, file: FileId, member: EnumMemberId): EnumValue | null {
  return getEnumMemberValue(self, file, member).value;
}

/** `getEnumMemberValue` */
export function getEnumMemberValue(self: Checker, file: FileId, member: EnumMemberId): Evaluated {
  const known = self.p.enumValues.get(self.task, [file, member]);
  if (known !== null) return known;
  const list = checkerBound(self, file).enumMemberOwner;
  const en = (list !== null ? list.all() : [])[member];
  const enums = checkerHir(self, file).enums;
  const at: usize = (member - (enums !== null ? enums.all() : [])[en].members.start) >>> 0;
  const all = self.enumValuesInProgress.all();
  let found: [[u32, u32], Pinned<Vec<Evaluated>>] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    const pair = item[0];
    if (pair[0] === file && pair[1] === en) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const soFar = found[1];
    return at < soFar.length ? soFar.room[at] : Evaluated.default();
  }
  const values = pinned(computeEnumMemberValues(self, file, en));
  return at < values.length ? values.room[at] : Evaluated.default();
}

/**
 * `computeEnumMemberValues`, where `NodeCheckFlagsEnumValuesComputed` isn't set. Returns the
 * members' values. One that depends on a query in progress isn't stored, and the next request
 * computes it again.
 */
function computeEnumMemberValues(self: Checker, file: FileId, en: EnumId): Vec<Evaluated> {
  const list = checkerHir(self, file).enums;
  const members = (list !== null ? list.all() : [])[en].members;
  const run = self.enumValuesInProgress.length;
  self.enumValuesInProgress.push([[file, en], roomy<Evaluated>(members.len)]);
  let autoValue: number | null = 0;
  let previous: [EnumMemberId, Evaluated] | null = null;
  const from = members.start;
  const end = (members.start + members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const member = enumMemberIdFrom(i);
    const known = self.p.enumValues.get(self.task, [file, member]);
    let result: Evaluated;
    if (known !== null) {
      result = known;
    } else if (known === null && enter(self, { kind: QueryKind.Enum, first: file, second: member })) {
      const enumMemberValue = computeEnumMemberValue(self, file, member, autoValue, previous);
      const q: Query = { kind: QueryKind.Enum, first: file, second: member };
      // `computeEnumMemberValues` assigns the value no matter what's on
      // `flowLoopStack`, and `NodeCheckFlagsEnumValuesComputed` keeps the initializer
      // from being checked again.
      const leave2 = leave(self, q);
      const stored: Stored | null = !(leave2 instanceof ThrownTaskOpen) ? leave2 : incompleteFlowResult(self, q);
      if (stored !== null) self.p.enumValues.insert(self.task, [file, member], enumMemberValue, stored);
      result = enumMemberValue;
    } else {
      result = Evaluated.default();
    }
    self.enumValuesInProgress.room[run][1].push(result);
    const x = result.value;
    const x2 = x !== null && x.kind === EnumValueKind.Number ? floatOf(x.value) + 1 : null;
    autoValue = x2;
    previous = [member, result];
  }
  const finished = self.enumValuesInProgress.length > 0 ? self.enumValuesInProgress.pop() : null;
  return finished !== null ? finished[1].moved() : new Vec<Evaluated>();
}

/** `computeEnumMemberValue`. `previous` is the previous member with its value. */
function computeEnumMemberValue(
  self: Checker,
  file: FileId,
  member: EnumMemberId,
  autoValue: number | null,
  previous: [EnumMemberId, Evaluated] | null,
): Evaluated {
  const hir = checkerHir(self, file);
  const list = hir.enumMembers;
  const name = (list !== null ? list.all() : [])[member].name;
  const enumMembers = hir.enumMembers;
  const pos = (enumMembers !== null ? enumMembers.all() : [])[member].pos;
  const at = endOfNameAt(self, file, pos);
  // `IsComputedNonLiteralName`
  const list2 = hir.enumMembers;
  if (exprIdIsSome((list2 !== null ? list2.all() : [])[member].computedName)) {
    errorAt(self, [file, pos, at], 1164, []);
  } else {
    let isBigintLiteral = isBigintLiteralAt(hir, pos);
    if (!isBigintLiteral) {
      isBigintLiteral = atomIsSome(name) && isNumericName(self, name);
      if (isBigintLiteral) {
        const atoms2 = check_Atoms(self).bytes(name);
        isBigintLiteral = !(isText(atoms2, "Infinity") || isText(atoms2, "-Infinity") || isText(atoms2, "NaN"));
      }
    }
    if (isBigintLiteral) errorAt(self, [file, pos, at], 2452, []);
  }
  const list3 = hir.enumMembers;
  if (exprIdIsSome((list3 !== null ? list3.all() : [])[member].init)) return computeConstantEnumMemberValue(self, file, member);
  const enumMemberOwner = checkerBound(self, file).enumMemberOwner;
  const en = (enumMemberOwner !== null ? enumMemberOwner.all() : [])[member];
  if (isAmbientEnum(hir, en) && ((hir.enums !== null ? hir.enums.all() : [])[en].flags & FLAGS_CONST) >>> 0 !== FLAGS_CONST)
    return Evaluated.default();
  if (autoValue === null) {
    errorAt(self, [file, pos, at], 1061, []);
    return Evaluated.default();
  }
  if (moduleOptions(self, file).isolatedModules && previous !== null) {
    const [previous2, before] = previous;
    const list = hir.enumMembers;
    if (exprIdIsSome((list !== null ? list.all() : [])[previous2].init)) {
      const x = before.value;
      if (!(x !== null && x.kind === EnumValueKind.Number) || before.resolvedOtherFiles) errorAt(self, [file, pos, at], 18056, []);
    }
  }
  const base = Evaluated.number(autoValue);
  return new Evaluated(
    base.value,
    base.isSyntacticallyString,
    base.resolvedOtherFiles,
    base.hasExternalReferences,
    previous !== null ? previous[1].runTimeInputs : 0,
  );
}

/** `computeConstantEnumMemberValue` */
function computeConstantEnumMemberValue(self: Checker, file: FileId, member: EnumMemberId): Evaluated {
  const hir = checkerHir(self, file);
  const list = checkerBound(self, file).enumMemberOwner;
  const en = (list !== null ? list.all() : [])[member];
  const enums = hir.enums;
  const isConst = ((enums !== null ? enums.all() : [])[en].flags & FLAGS_CONST) >>> 0 === FLAGS_CONST;
  const enumMembers = hir.enumMembers;
  const initializer = (enumMembers !== null ? enumMembers.all() : [])[member].init;
  const result = evaluate(self, file, initializer, { kind: LocationKind.Member, first: file, second: member });
  // The parser has reported it.
  if (hir.exprs[initializer].kind.kind === ExprKindTag.Missing) return result;
  const at = spanOfParenthesizedExpr(self, file, initializer);
  const value = result.value;
  if (value !== null) {
    if (isConst) {
      const enumValue = value;
      if (enumValue.kind === EnumValueKind.Number) {
        const n = enumValue.value;
        if (!numberIsFinite(+floatOf(n))) {
          const float = floatOf(n);
          const isNan = !rawEquals(float, float);
          errorAt(self, at, isNan ? 2478 : 2477, []);
        }
      }
    }
    if (moduleOptions(self, file).isolatedModules && value.kind === EnumValueKind.String && !result.isSyntacticallyString) {
      const atoms = check_Atoms(self);
      const list = hir.enums;
      const all = atoms.bytes((list !== null ? list.all() : [])[en].name);
      const enumMembers = hir.enumMembers;
      const name: Pinned<Buf> = concat(all, letters("."), atoms.bytes((enumMembers !== null ? enumMembers.all() : [])[member].name));
      errorAt(self, at, 18055, [{ kind: ArgKind.Bytes, value: name.bytes() }]);
    }
  } else if (value === null && isConst) {
    errorAt(self, at, 2474, []);
  } else if (value === null && isAmbientEnum(hir, en)) {
    errorAt(self, at, 1066, []);
  } else {
    const ty = typeOfExpr(self, file, initializer);
    checkTypeAssignableTo(self, ty, TYPE_ID_NUMBER, at, 18033);
  }
  return result;
}

/**
 * `evaluate(e, e)`: the value `e` evaluates to, if it consists only of literals, enum members
 * and constants that themselves do.
 */
export function constantValue(self: Checker, file: FileId, e: ExprId): EnumValue | null {
  "use inline";
  return evaluate(self, file, e, { kind: LocationKind.Expr, first: file, second: e }).value;
}

function constantText(self: Checker, value: EnumValue): Bytes {
  const atom = value.kind === EnumValueKind.String ? value.value : numberName(self, floatOf(value.value));
  return check_Atoms(self).bytes(atom);
}

/**
 * `text += more`. Two halves of a surrogate pair that meet are one character in a compiled program.
 * TypeScript's types keep them apart.
 */
function appendConstantText(self: Checker, text: Pinned<Buf>, more: Bytes): void {
  "use inline";
  if (self.files.codeGraph.isCompileBuild) {
    pushWtf8(text, more);
    return;
  }
  text.add(more);
}

/**
 * `isConstantVariable(symbol)` and the conditions `evaluateEntity` checks on its
 * `ValueDeclaration`: a constant declared by an identifier, whose type is inferred from its
 * initializer, declared before `location`.
 */
export function constantVariableDeclaration(self: Checker, symbol: Sym, location: Location): [FileId, VarDeclId] | null {
  const files = self.files;
  const flags = files.flags(symbol);
  if ((flags & SYM_FLAGS_VARIABLE) === 0 || (flags & SYM_FLAGS_CONST) === 0) return null;
  const declarations = files.declsOf(symbol);
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: [u32, u32] | null = null;
  for (const [of, decl] of all) {
    const fileId: [FileId, PatId] | null = decl.kind === DeclKind.Var ? [of, decl.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  if (found === null) return null;
  const [of, pat] = found;
  const x = checkerBound(self, of).patParent[pat];
  if (x.kind !== PatParentKind.Var) return null;
  const d = x.value;
  const declaration = checkerHir(self, of).varDecls[d];
  const declared = checkerHir(self, of).node<VarDeclId>(d, varDeclIdToNode);
  return typeNodeIdIsNone(declaration.ty) &&
    exprIdIsSome(declaration.init) &&
    !equalsLocation({ kind: LocationKind.Variable, first: of, second: d }, location) &&
    isDeclaredBeforeUse(self, [of, declared], location)
    ? [of, d]
    : null;
}

/**
 * `resolveEntityName(e, meaning, ignoreErrors)` for `e` with its enclosing parentheses
 * stripped: every name but the last resolves as a namespace. Also returns `null` if that isn't
 * an `IsEntityNameExpression`, like `(a).b`.
 */
export function resolveEntityNameExpression(self: Checker, file: FileId, e: ExprId, meaning: SymFlags): Sym | null {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  let found: Sym;
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      if (meaning === SYM_FLAGS_VALUE) {
        // `resolveName(e, name, meaning)`. The binder has already resolved the value meaning of
        // an identifier.
        let e2: ThrownU32;
        const identifier = resolveIdentifier(self, file, e, name, false);
        let result: Sym | null | undefined;
        if (identifier instanceof ThrownU32) {
          e2 = identifier;
          result = undefined;
        } else {
          result = identifier;
        }
        if (result === undefined) return null;
        if (result === null) return null;
        found = result;
        break;
      }
      const name2 = kind.value;
      const scope = enclosingScopeOfExpr(self, file, e);
      const name3 = self.files.resolveName(file, scope, name2, meaning);
      if (name3 === null) return null;
      found = name3;
      break;
    }
    case ExprKindTag.Dot: {
      const { obj, name } = kind;
      if (!isParenthesized(hir, obj)) {
        const namespace = resolveEntityNameExpression(self, file, obj, SYM_FLAGS_NAMESPACE);
        if (namespace === null) return null;
        const namespaceMember = self.files.namespaceMember(namespace, name);
        if (namespaceMember === null) return null;
        found = namespaceMember;
        break;
      }
      return null;
    }
    default:
      return null;
  }
  const aliasAs = self.files.resolveAliasAs(found, meaning);
  if (aliasAs === null) return null;
  let sym = aliasAs;
  // See `AliasSymbolLinks.immediateTarget`.
  if (meaning === SYM_FLAGS_VALUE) sym = self.files.canonical(sym);
  return (self.files.flags(sym) & meaning) !== 0 ? sym : null;
}

export function typesFromNodes(self: Checker, file: FileId, nodes: IdList<TypeNodeId>): Vec<TypeId> {
  if (nodes.isEmpty()) return new Vec<u32>();
  const hir = checkerHir(self, file);
  const range = nodes.range();
  const all = hir.ids;
  const [from, to] = range;
  const vec = pinned(new Vec<u32>());
  vec.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) {
    const n = typeNodeIdFrom(all[i]);
    vec.push(typeFromNode(self, file, n));
  }
  return vec.moved();
}

/** The type `node` denotes, with the type parameters in scope left uninstantiated. */
export function typeFromNode(self: Checker, file: FileId, node: TypeNodeId): TypeId {
  "use inline";
  if (typeNodeIdIsNone(node)) return TYPE_ID_BLANK;
  const known = self.p.typeNodeTypes.get(self.task, [file, node]);
  if (known !== null) return known;
  return resolveTypeFromNode(self, file, node);
}

/**
 * `resolutionsBelow` for a type node: the frames down to the nearest one that's neither a
 * type resolution nor a type node, a conditional type or a declaration whose name is a
 * pattern. `getTypeFromTypeNode` and `getConditionalType` don't push anything, and nothing
 * between a resolution and the node calls `checkExpressionCached`.
 */
function resolutionsBelowTypeNode(self: Checker): [usize, usize] {
  const all = self.stack.all();
  const x = lastPositionFrom(0, all.length, i => {
    const q = all[i];
    return !(q.kind === QueryKind.TypeNode || q.kind === QueryKind.Cond || q.kind === QueryKind.Pat || isResolution(self, q));
  });
  const from = x !== null ? x + 1 : 0;
  return [from, self.stack.length];
}

function resolveTypeFromNode(self: Checker, file: FileId, node: TypeNodeId): TypeId {
  "use noinline";
  const hir = checkerHir(self, file);
  // `checkWithStatement` doesn't check the body.
  const list = hir.withBodies;
  if ((list !== null ? list.all() : []).length !== 0 && fileInIsInWith(hir, hir.types[node].pos)) keepUntilChecked(self);
  const q: Query = { kind: QueryKind.TypeNode, first: file, second: node } as Query;
  const isTypeQuery = hir.types[node].kind.kind === TypeNodeKindTag.Typeof;
  // `getTypeFromTypeQueryNode` has no re-entrancy guard, and its operand is checked with
  // `flowLoopStack` as it is. A back edge of a loop that leads to the node again ends at that
  // loop, as in `recheckInFlowLoop`.
  const inFlowLoop = isTypeQuery && self.isFlowLoopOrExhaustiveStateInProgress();
  if (inFlowLoop) {
    const resolutions = resolutionsBelowTypeNode(self);
    self.quickInitializers.push(resolutions);
  }
  const provisional = check_Provisional(self, q);
  let pushedAt: usize | null;
  if (provisional === null && inFlowLoop) {
    const first = innermostInFlight(self, q);
    pushedAt = first !== null ? self.flowLoopPushedSince(first) : null;
  } else {
    pushedAt = null;
  }
  const resolutionStart = self.resolutionStart;
  if (pushedAt !== null) self.resolutionStart = self.stack.length;
  const entered = provisional === null && enter(self, q);
  self.resolutionStart = resolutionStart;
  if (entered && pushedAt !== null) {
    const pushedAt2 = pushedAt as usize;
    taintFrom(self, pushedAt2);
  }
  if (inFlowLoop) self.popQuickInitializer();
  if (provisional !== null) return int(provisional & 0xffffffffn);
  // `getTypeFromTypeNode` doesn't detect re-entry. tsgo recurses until it hits an
  // instantiation limit.
  if (!entered) return excessivelyDeep(self);
  const ty = typeFromNodeUncached(self, file, node);
  const ty2 = conditionalFlowTypeOfType(self, file, ty, node);
  const ty3 = withAliasForTypeNode(self, file, node, ty2);
  if (isInnermostTainted(self)) {
    keepTypeOfAnnotationInCycle(self, ty3);
    if (self.frames.length > 0) {
      const frame = self.frames.room[self.frames.length - 1];
      const from = Math.min(frame.reportedFrom, self.reported.length);
      self.reportedInCycle = [
        frame.serial,
        recordsOver<Reported>(recordsMade<Reported>(self.reported.length - from, i => pinned(self.reported.room[from + i].clone()))),
      ];
    }
  }
  // If the node was in progress several times, the outermost frame stores last.
  const result = leave(self, { kind: QueryKind.TypeNode, first: file, second: node });
  if (!(result instanceof ThrownTaskOpen)) {
    const stored: Stored = result as u64;
    self.p.typeNodeTypes.rewrite(self.task, [file, node], ty3, stored);
  } else {
    // `getTypeFromTypeQueryNode` assigns `links.resolvedType` no matter what's on
    // `flowLoopStack`, and so does the function of every node around it:
    // `(typeof x)["a"]`.
    const leftFrame = self.leftFrame;
    const stored = incompleteFlowResult(self, { kind: QueryKind.TypeNode, first: file, second: node });
    if (stored !== null) {
      self.p.typeNodeTypes.rewrite(self.task, [file, node], ty3, stored);
    } else {
      self.leftFrame = leftFrame;
      const q: Query = { kind: QueryKind.TypeNode, first: file, second: node } as Query;
      // It's assigned in a cycle as well.
      done3: {
        if (ty3 !== TYPE_ID_BLANK) {
          const stored: Stored | null = storedInCycle(self);
          if (stored !== null) {
            logReportedInCycle(self, q);
            self.p.typeNodeTypes.rewrite(self.task, [file, node], ty3, stored);
            break done3;
          }
        }
        cacheProvisionally(self, q, u64(ty3));
      }
    }
  }
  return ty3;
}

/**
 * `getTypeFromTypeNode` assigns `links.resolvedType` no matter what's in progress. Where
 * `popTypeResolution` finds a cycle, `getTypeOfAccessors`, `getWriteTypeOfAccessors` and
 * `getReturnTypeOfSignature` resolve to `anyType`, and their annotation keeps what followed
 * from the `errorType` of the `pushTypeResolution` that failed. If it were computed again, it
 * would follow from `anyType`. So the innermost frame, of a type node that resolves to `ty`,
 * is final if it's directly under such a resolution and depends on nothing but cycles.
 */
function keepTypeOfAnnotationInCycle(self: Checker, ty: TypeId): void {
  "use cold";
  if (self.frames.length < 2) return;
  const resolution = self.frames.room[self.frames.length - 2];
  const annotation = self.frames.room[self.frames.length - 1];
  if (
    !resolution.circular ||
    annotation.incompleteFlow ||
    self.limitAt >= annotation.serial ||
    self.rejectedAt >= annotation.serial ||
    self.anySignatureReadAt >= annotation.serial ||
    self.inferenceContexts.length !== 0 ||
    (checkerTypes(self).objectFlags(ty) & OBJECT_FLAGS_HAS_UNRESOLVED) === OBJECT_FLAGS_HAS_UNRESOLVED
  )
    return;
  const item = self.stack.room[self.stack.length - 2];
  let resolvesToAny: boolean;
  switch (item.kind) {
    case QueryKind.Return:
    case QueryKind.ReturnOfSignature:
    case QueryKind.WriteType:
    case QueryKind.LiteralProp:
      resolvesToAny = true;
      break;
    case QueryKind.Symbol: {
      const symbol = item.value;
      resolvesToAny = (self.files.flags(symbol) & SYM_FLAGS_ACCESSOR) !== 0;
      break;
    }
    default:
      resolvesToAny = false;
  }
  if (resolvesToAny) {
    const last = self.frames.length - 1;
    if (self.frames.length > 0) {
      const ref = new Ref<Marks>(self.frames.room[last].marks);
      marksClearTainted(ref, self.fullyMarked);
      self.frames.room[last] = self.frames.room[last].withMarks(ref.value);
      const ref2 = new Ref<Marks>(self.frames.room[last].marks);
      marksSetDropsReported(ref2, false, self.fullyMarked);
      self.frames.room[last] = self.frames.room[last].withMarks(ref2.value);
    }
  }
}

/**
 * `globalReadonlyArrayType`, which is `globalArrayType` if there's no `ReadonlyArray`, or
 * `globalArrayType`. Returns `null` for `emptyGenericType`.
 */
function globalArrayType(self: Checker, readonly: boolean): Sym | null {
  const name = readonly ? ReadonlyArray : KNOWN_Array;
  return globalTypeOfArity(self, name, 1) ?? globalTypeOfArity(self, KNOWN_Array, 1);
}

/** `getTypeFromArrayOrTupleTypeNode`. `readonly` is `isReadonlyTypeOperator(node.Parent)`. */
function arrayOrTupleTypeFromNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId, readonly: boolean): TypeId {
  const hir = checkerHir(self, file);
  // `getArrayOrTupleTargetType`. `null` means a tuple's target.
  const elementTypeNode = arrayElementTypeNode(hir, node);
  let array: Sym | null;
  if (elementTypeNode !== null) {
    const array2 = globalArrayType(self, readonly);
    if (array2 === null) return TYPE_ID_EMPTY_OBJECT;
    array = array2;
  } else {
    array = null;
  }
  // A tuple type with a variadic element is never deferred, and `[]` is its target.
  const kind = hir.types[node].kind;
  let mayBeDeferred: boolean;
  if (kind.kind === TypeNodeKindTag.Tuple) {
    const elems = kind.value;
    let isEmpty = !elems.isEmpty();
    if (isEmpty) {
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      isEmpty = !anyFrom(from, end, i => {
        const id = tupleElemIdFrom(i);
        const list = hir.tupleElems;
        return isVariadicTupleElement(hir, (list !== null ? list.all() : [])[id]);
      });
    }
    mayBeDeferred = isEmpty;
  } else {
    mayBeDeferred = true;
  }
  if (mayBeDeferred && isDeferredTypeReferenceNode(self, file, scope, node, false)) {
    const arguments_ = deferredTypeArgumentsOfNode(self, file, scope, node);
    const kind = hir.types[node].kind;
    let target: Pinned<Held> | null;
    if (array !== null) {
      target = new Held({ kind: TypeDataKind.Ref, target: array, args: arguments_ });
    } else if (array === null && kind.kind === TypeNodeKindTag.Tuple) {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      const count = 0 + (end - from);
      const list = pinned(roomy<Wide>(count));
      for (let i = from; i < end; i++) {
        const id = tupleElemIdFrom(i);
        const tupleElems = hir.tupleElems;
        list.push(tupleElementInfo(file, hir, (tupleElems !== null ? tupleElems.all() : [])[id]));
      }
      target = new Held({ kind: TypeDataKind.Tuple, elems: arguments_, flags: list.all(), readonly });
    } else {
      target = null;
    }
    if (target !== null) return deferredTypeReferenceOfNode(self, file, scope, node, target);
  }
  // `ObjectFlagsFromTypeNode`
  const firstNewTypeId = checkerTypes(self).firstNewTypeId();
  const kind2 = hir.types[node].kind;
  let ty: TypeId;
  switch (kind2.kind) {
    case TypeNodeKindTag.Array: {
      const element = kind2.value;
      const element2 = typeFromNode(self, file, element);
      ty = arrayAs(self, element2, readonly, FIRST_REQUEST_FROM_TYPE_NODE);
      break;
    }
    case TypeNodeKindTag.Tuple: {
      const elems = kind2.value;
      if (array !== null) {
        // `createTypeReferenceEx(target, elementTypes, ..)`: the target of `[...X[]]`.
        const id = elems.at(0);
        const list = hir.tupleElems;
        const element = typeFromTupleElement(self, file, (list !== null ? list.all() : [])[id]);
        ty = arrayAs(self, element, readonly, FIRST_REQUEST_FROM_TYPE_NODE);
        break;
      }
      const elems2 = kind2.value;
      const types = pinned(tupleElementTypesFromNodes(self, file, elems2));
      const from = elems2.start;
      const end = (elems2.start + elems2.len) >>> 0;
      const flags = pinned(new Vec<Wide>());
      flags.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) {
        const id = tupleElemIdFrom(i);
        const list = hir.tupleElems;
        flags.push(tupleElementInfo(file, hir, (list !== null ? list.all() : [])[id]));
      }
      // `X` in `...X` may resolve to an array type regardless of its syntax.
      const all = types.all();
      const wides = flags.all();
      const count = Math.min(all.length, wides.length);
      for (let i = 0; i < count; i++) {
        if (wides[i].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
          const element = arrayElement(self, all[i]);
          if (element !== null) {
            const label = elemFlagsLabeledDeclaration(wides[i]);
            const next = elemFlagsWithLabel(ELEM_FLAGS_REST, label);
            all[i] = element;
            wides[i] = next;
          }
        }
      }
      ty = normalizedTupleAs(self, types.all(), flags.all(), readonly, FIRST_REQUEST_FROM_TYPE_NODE);
      break;
    }
    default:
      ty = TYPE_ID_ERROR;
  }
  markFromTypeNode(self, ty, firstNewTypeId);
  return ty;
}

/**
 * `Types.markFromTypeNode`, except for the declared type of a class or interface, which `T[]` is in `interface Array<T>`.
 * Outside a build a published type keeps the flags of its first request, as in `createTypeReferenceEx`: how deep a
 * comparison goes before it is deeply nested, and so what is printed below an error, follows from the flag.
 */
function markFromTypeNode(self: Checker, ty: TypeId, firstNewTypeId: NewTypes): void {
  if (checkerTypes(self).isFromTypeNode(ty)) return;
  if (!typeIdIsLocal(ty)) {
    if (!self.files.codeGraph.isCompileBuild) return;
    const tyData = data(self, ty);
    if (tyData.it.kind === TypeDataKind.Ref) {
      const target = tyData.it.target;
      const get2 = self.p.declaredTypes.get(self.task, target);
      if (get2 !== null) {
        const declared = get2[0];
        if (declared === ty) return;
      }
    }
  }
  checkerTypes(self).markFromTypeNode(ty, firstNewTypeId);
}

/** `node` and `mapper` of `createDeferredTypeReference(target, node, nil, nil)` */
function deferredTypeArgumentsOfNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): TypeArguments {
  "use inline";
  const mapper = identityMapperForNode(self, file, scope, node);
  return typeArgumentsDeferredIn(file, node, mapper);
}

/**
 * `createDeferredTypeReference(target, node, nil, nil)`. `reference` is the same reference
 * with the result of `deferredTypeArgumentsOfNode`.
 */
function deferredTypeReferenceOfNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId, reference: Pinned<Held>): TypeId {
  const alias = aliasForTypeNode(self, file, scope, node);
  const syms: [Sym, Lasting<TypeId[]>] | null = alias !== null ? [alias[0], alias[1].all()] : null;
  const firstNewTypeId = checkerTypes(self).firstNewTypeId();
  const ty = checkerTypes(self).asFirstRequest(FIRST_REQUEST_FROM_TYPE_NODE, () => deferredTypeReference(self, reference, syms));
  if (typeIdIsLocal(ty) || self.files.codeGraph.isCompileBuild) checkerTypes(self).markFromTypeNode(ty, firstNewTypeId);
  return ty;
}

/** `core.Map(node.Elements(), c.getTypeFromTypeNode)` for a tuple type node. */
function tupleElementTypesFromNodes(self: Checker, file: FileId, elems: Span<TupleElemId>): Vec<TypeId> {
  const hir = checkerHir(self, file);
  const from = elems.start;
  const end = (elems.start + elems.len) >>> 0;
  const all = pinned(new Vec<u32>());
  all.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) {
    const e = tupleElemIdFrom(i);
    const list = hir.tupleElems;
    all.push(typeFromTupleElement(self, file, (list !== null ? list.all() : [])[e]));
  }
  return all.moved();
}

function typeFromNodeUncached(self: Checker, file: FileId, node: TypeNodeId): TypeId {
  const hir = checkerHir(self, file);
  const scope = checkerBound(self, file).typeScope[node];
  const kind = hir.types[node].kind;
  switch (kind.kind) {
    case TypeNodeKindTag.Error:
    case TypeNodeKindTag.Heritage:
      return TYPE_ID_BLANK;
    case TypeNodeKindTag.Keyword:
      switch (kind.value) {
        case Keyword.Any:
          return TYPE_ID_ANY;
        case Keyword.Unknown:
          return TYPE_ID_UNKNOWN;
        case Keyword.Never:
          return TYPE_ID_NEVER;
        case Keyword.Void:
          return TYPE_ID_VOID;
        case Keyword.Undefined:
          // `undefinedType`, `nullType`: as type nodes they are never widened.
          return TYPE_ID_UNDEFINED;
        case Keyword.Null:
          return TYPE_ID_NULL;
        case Keyword.String:
          return TYPE_ID_STRING;
        case Keyword.Number:
          return TYPE_ID_NUMBER;
        case Keyword.Boolean:
          return TYPE_ID_BOOLEAN;
        case Keyword.BigInt:
          return TYPE_ID_BIGINT;
        case Keyword.Symbol:
          return TYPE_ID_SYMBOL;
        case Keyword.Object:
          return TYPE_ID_OBJECT;
        case Keyword.Intrinsic:
          return TYPE_ID_INTRINSIC_MARKER;
        default:
          return getThisType(self, file, node, scope);
      }
      break;
    case TypeNodeKindTag.StringLit:
      return stringLiteral(self, kind.value, false);
    case TypeNodeKindTag.NumberLit: {
      const n = kind.value;
      return numberLiteral(self, hir.numbers[n], false);
    }
    case TypeNodeKindTag.BigIntLit: {
      const { text, negative } = kind;
      // `NewPseudoBigInt`: zero has no sign.
      const digits = check_Atoms(self).bytes(text);
      const negative2 = negative && !digits.every(x => x === ch("0") || x === ch("n"));
      return intern(self, new Held({ kind: TypeDataKind.BigIntLit, text, negative: negative2, fresh: false }));
    }
    case TypeNodeKindTag.BoolLit:
      return boolLiteral(self, kind.value, false);
    case TypeNodeKindTag.UniqueSymbol:
      // `getTypeFromTypeOperatorNode`
      return esSymbolLikeTypeForDeclaration(self, file, hir.parent(hir.node<TypeNodeId>(node, typeNodeIdToNode)));
    case TypeNodeKindTag.Unique:
      return TYPE_ID_ERROR;
    case TypeNodeKindTag.JSDoc: {
      const { ty, what: kind2 } = kind;
      const of = typeFromNode(self, file, ty);
      switch (kind2) {
        case JSDocTypeKind.Nullable:
          // `getNullableType(t, TypeFlagsNull)`
          return checkerUnion(self, [of, TYPE_ID_NULL]);
        case JSDocTypeKind.NonNullable:
          return of;
        case JSDocTypeKind.Optional:
          // `addOptionality`
          return checkerUnion(self, [of, TYPE_ID_UNDEFINED]);
        default:
          // `createArrayType`
          return arrayOf(self, of);
      }
      break;
    }
    case TypeNodeKindTag.Array:
    case TypeNodeKindTag.Tuple:
      return arrayOrTupleTypeFromNode(self, file, scope, node, false);
    case TypeNodeKindTag.Readonly: {
      const operand = kind.value;
      // `getTypeFromTypeOperatorNode`: `c.getTypeFromTypeNode(node.Type())`, which calls
      // `isReadonlyTypeOperator(node.Parent)`.
      // `readonly` only applies to an array or tuple type that directly follows it. Parentheses have no node, so the
      // position check below rejects `readonly (T[])`.
      const holds =
        typeNodeIdIsNone(operand) ||
        holdsFor(hir.types[operand].kind, kind => !(kind.kind === TypeNodeKindTag.Array || kind.kind === TypeNodeKindTag.Tuple));
      if (
        holds ||
        (cowDeref_U8s(hir.text).length !== 0 && skipTriviaFrom(self, file, (hir.types[node].pos + 8) >>> 0) !== hir.types[operand].pos)
      )
        return typeFromNode(self, file, operand);
      const scope = checkerBound(self, file).typeScope[operand];
      return arrayOrTupleTypeFromNode(self, file, scope, operand, true);
    }
    case TypeNodeKindTag.Union: {
      const members = kind.value;
      const members2 = pinned(typesFromNodes(self, file, members));
      return checkerUnion(self, members2.all());
    }
    case TypeNodeKindTag.Intersection: {
      const nodes = kind.value;
      const members = pinned(typesFromNodes(self, file, nodes));
      // `getTypeFromIntersectionTypeNode`: `string & {}` isn't reduced, so that
      // `"a" | "b" | (string & {})` preserves its literals. The same applies to `number`,
      // `bigint` and a non-generic template literal type.
      // `types.indexOf(emptyTypeLiteralType)` compares by type identity, so
      // `string & NonNullable<unknown>` qualifies and `string & E` with `type E = {}`
      // doesn't.
      if (members.length === 2) {
        const a = members.room[0];
        const b = members.room[1];
        const all = members.all();
        const empty = positionFrom(0, all.length, i => all[i] === TYPE_ID_EMPTY_TYPE_LITERAL);
        if (empty !== null) {
          const other = members.room[1 - empty];
          const holds =
            other === TYPE_ID_STRING ||
            other === TYPE_ID_NUMBER ||
            other === TYPE_ID_BIGINT ||
            (data(self, other).it.kind === TypeDataKind.Template && isPatternLiteral(self, other));
          if (holds) {
            const ty = internKey(self, { kind: TypeKeyKind.Intersection, value: [a, b] });
            const alias = aliasForTypeNode(self, file, scope, node);
            if (alias !== null) {
              const [alias2, typeArguments] = alias;
              return withAlias(self, ty, alias2, typeArguments.all());
            }
            return ty;
          }
        }
      }
      const alias = aliasForTypeNode(self, file, scope, node);
      const alias2: [Sym, Lasting<TypeId[]>] | null = alias !== null ? [alias[0], alias[1].all()] : null;
      return intersectionWithAlias(self, members.all(), alias2);
    }
    case TypeNodeKindTag.Fn: {
      const func = kind.value;
      const mapper = identityMapperForNode(self, file, scope, node);
      return internKey(self, { kind: TypeKeyKind.Fns, decls: [[file, func]], mapper });
    }
    case TypeNodeKindTag.Object: {
      const members = kind.value;
      // `emptyTypeLiteralType`, unless it's the body of an alias. That of a generic alias is instantiated like
      // any other type literal.
      if (members.isEmpty() && !isBodyOfGenericAlias(self, file, scope, node)) {
        const alias = aliasForTypeNode(self, file, scope, node);
        if (alias !== null) {
          const [alias2, typeArguments] = alias;
          return withAlias(self, TYPE_ID_EMPTY_TYPE_LITERAL, alias2, typeArguments.all());
        }
        return TYPE_ID_EMPTY_TYPE_LITERAL;
      }
      getMembersOfTypeLiteral(self, file, members);
      const mapper = identityMapperForNode(self, file, scope, node);
      return intern(
        self,
        new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.TypeLiteral, first: file, second: node }, mapper }),
      );
    }
    case TypeNodeKindTag.Mapped: {
      const m = kind.value;
      // `getTypeFromMappedTypeNode` sets `links.resolvedType` before it resolves the
      // constraint of the key.
      if (
        self.mappedTypeNodesInProgress.all().some(x => {
          const pair = x[1];
          return pair[0] === file && pair[1] === node;
        })
      ) {
        const mapper = identityMapperForNode(self, file, scope, node);
        return intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Mapped, first: file, second: node }, mapper }));
      }
      // The constraint is resolved eagerly, through the key's base constraint
      // (`hasNonCircularBaseConstraint`), which detects a cycle through a type alias.
      const list = hir.mapped;
      const key = typeParam(self, file, (list !== null ? list.all() : [])[m].param);
      const height = self.stack.length;
      self.mappedTypeNodesInProgress.push([height, [file, node]]);
      baseConstraint(self, key);
      self.mappedTypeNodesInProgress.length > 0 ? self.mappedTypeNodesInProgress.pop() : null;
      const mapper = identityMapperForNode(self, file, scope, node);
      return instantiateMapped(self, file, node, mapper);
    }
    case TypeNodeKindTag.Cond: {
      if (hir.isJs) resolveNamesInConditionalType(self, file, scope, node);
      const mapper = identityMapperForNode(self, file, scope, node);
      return conditionalType(self, file, node, mapper);
    }
    case TypeNodeKindTag.Infer: {
      const param = kind.value;
      return declaredTypeOfTypeParameter(self, file, param);
    }
    case TypeNodeKindTag.IndexedAccess: {
      const { obj, index } = kind;
      const obj2 = typeFromNode(self, file, obj);
      const index2 = typeFromNode(self, file, index);
      const alias = aliasForTypeNode(self, file, scope, node);
      const alias2: [Sym, Lasting<TypeId[]>] | null = alias !== null ? [alias[0], alias[1].all()] : null;
      return indexedAccessOfTypeNode(self, obj2, index2, [file, node], alias2) ?? TYPE_ID_ERROR;
    }
    case TypeNodeKindTag.Keyof: {
      const inner = kind.value;
      const inner2 = typeFromNode(self, file, inner);
      return keyof(self, inner2);
    }
    case TypeNodeKindTag.Template: {
      const { types, texts } = kind;
      const types2 = pinned(typesFromNodes(self, file, types));
      const range = texts.range();
      const all = hir.ids;
      const [from, to] = range;
      const texts2 = pinned(new Vec<u32>());
      texts2.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) texts2.push(atomFrom(all[i]));
      return templateType(self, texts2.all(), types2.all());
    }
    case TypeNodeKindTag.Predicate:
      if (kind.asserts) return TYPE_ID_VOID;
      return TYPE_ID_BOOLEAN;
    case TypeNodeKindTag.Typeof: {
      const { name, args, hasTypeArguments, expr } = kind;
      // `getTypeFromTypeQueryNode`: `getRegularTypeOfLiteralType(getWidenedType(t))`
      // `checkExpressionWithTypeArguments` isn't a `checkExpressionCached`, so the
      // resolutions that request the node don't hide any loop from the operand.
      const resolutions = resolutionsBelowTypeNode(self);
      self.quickInitializers.push(resolutions);
      const narrowed = typeOfExpr(self, file, expr);
      self.popQuickInitializer();
      const narrowed2 = getWidenedType(self, narrowed);
      // `checkPropertyAccessExpressionOrQualifiedName`: the missing name of `typeof a.`
      // doesn't resolve to a property, so the result is the error type.
      if (narrowed2 === TYPE_ID_BLANK) {
        const [from, to]: [usize, usize] = name.range();
        const range = name.range();
        const names = hir.names;
        const [rangeFrom, rangeTo] = range;
        if (rangeFrom < rangeTo && names[rangeTo - 1 - 0].text === atomEmpty) return TYPE_ID_ERROR;
      }
      let ty: TypeId;
      if (narrowed2 === TYPE_ID_BLANK) {
        const range = name.range();
        const all = hir.names;
        const [from, to] = range;
        const names = pinned(new Vec<u32>(64));
        names.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) names.push(all[i].text);
        ty = typeOfEntityAt(self, file, scope, names.all(), expr);
      } else {
        ty = regular(self, narrowed2);
      }
      // `getInstantiationExpressionType`: `typeArguments == nil`
      if (!hasTypeArguments) return ty;
      const args2 = pinned(typesFromNodes(self, file, args));
      return withTypeArguments(self, ty, args2.all(), { kind: InstantiationExpressionKind.TypeNode, first: file, second: node });
    }
    case TypeNodeKindTag.Import:
      return getTypeFromImportTypeNode(self, file, scope, node);
    case TypeNodeKindTag.Ref: {
      const { name, args } = kind;
      const intended = getIntendedTypeFromJsdocTypeReference(self, file, node);
      if (intended !== null) return intended;
      // `resolveTypeReferenceName`: `getUnresolvedSymbolForEntityName`
      // `NameResolver.Resolve`: for `const` the walk ends without an error at an `as const`.
      const isConstAssertion = (n: Node): boolean => {
        const data2 = hir.data(n);
        if (data2.kind === NodeDataKind.Expr) {
          const e = data2.value;
          if (hir.exprs[e].kind.kind === ExprKindTag.AsConst) return true;
        }
        return false;
      };
      let ignoreErrors = checkerBound(self, file).isUncheckedType(node);
      if (!ignoreErrors) {
        const [from, to]: [usize, usize] = name.range();
        const range = name.range();
        const names = hir.names;
        const [rangeFrom, rangeTo] = range;
        ignoreErrors =
          rangeFrom < rangeTo &&
          names[rangeFrom].text === KNOWN_const &&
          nodeIsSome(hir.findAncestor(hir.node<TypeNodeId>(node, typeNodeIdToNode), isConstAssertion));
      }
      const sym = resolveTypeReferenceName(self, file, scope, name, ignoreErrors);
      if (sym === null) {
        // A type name in a comment of a package's JavaScript is no error if it does not resolve.
        if (isInferredFile(self, file)) return TYPE_ID_ANY;
        const range = name.range();
        const all = hir.names;
        const [from, to] = range;
        const names = pinned(new Vec<u32>(64));
        names.reserve(Math.max(to - from, 0));
        for (let i = from; i < to; i++) names.push(all[i].text);
        const args2 = pinned(typesFromNodes(self, file, args));
        return unresolvedNameType(self, names.all(), args2.all());
      }
      return typeReferenceTypeOfNode(self, file, scope, node, sym, args);
    }
  }
  unreachable();
}

/** `getTypeFromImportTypeNode` */
function getTypeFromImportTypeNode(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): TypeId {
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Import) return TYPE_ID_ERROR;
  const { args, isTypeof: isTypeof2 } = kind;
  const reportsErrors = !checkerBound(self, file).isUncheckedType(node);
  const symbol = resolveImportType(self, file, node, reportsErrors);
  if (symbol === null) return TYPE_ID_ERROR;
  // `resolveImportSymbolType`
  if (isTypeof2) {
    const ty = typeOfAliasTarget(self, symbol);
    // `getInstantiationExpressionType`: `typeArguments == nil`
    if (args.isEmpty() && emptyTypeArgumentListOfImportType(self, file, node) === null) return ty;
    const args2 = pinned(typesFromNodes(self, file, args));
    const node2: InstantiationExpression = {
      kind: InstantiationExpressionKind.TypeNode,
      first: file,
      second: node,
    };
    return withTypeArguments(self, ty, args2.all(), node2);
  }
  const aliasTarget = resolveSymbol(self, symbol);
  if (aliasTarget.kind !== AliasTargetKind.Symbol) return TYPE_ID_ERROR;
  const sym = aliasTarget.value;
  // `resolveSymbol` only follows a non-local alias. An `export =` symbol that's also a namespace is returned
  // unchanged (`getDeclaredTypeOfAlias`).
  const flags = self.files.flags(sym);
  if ((flags & SYM_FLAGS_ALIAS) !== 0 && (flags & SYM_FLAGS_TYPE) === 0) {
    const target = self.files.resolveAlias(sym);
    if (target === null) return TYPE_ID_ERROR;
    // `checkNoTypeArguments`
    if (!args.isEmpty() || (self.files.flags(target) & SYM_FLAGS_TYPE) === 0) return TYPE_ID_ERROR;
    const target2 = mergedSymbolOfClassOrInterface(self, target);
    const ty = declaredType(self, target2);
    return regular(self, ty);
  }
  // `getTypeReferenceType`
  if ((flags & SYM_FLAGS_TYPE) === 0) return TYPE_ID_ERROR;
  return typeReferenceTypeOfNode(self, file, scope, node, sym, args);
}

/**
 * The qualifier loop of `getTypeFromImportTypeNode`. Returns the final `currentNamespace` (the module symbol if
 * there's no qualifier), or `null` where tsgo returns `errorType`.
 */
export function resolveImportType(self: Checker, file: FileId, node: TypeNodeId, reportsErrors: boolean): AliasTarget | null {
  const hir = checkerHir(self, file);
  const files = self.files;
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Import) return null;
  const { spec, name, isTypeof: isTypeof2, mode } = kind;
  const targetMeaning = isTypeof2 ? SYM_FLAGS_VALUE : SYM_FLAGS_TYPE;
  const filesMode = files.modeOfImport(file, mode);
  const innerModuleSymbol = files.moduleOfSpecifierAs(file, spec, filesMode);
  if (innerModuleSymbol === null) {
    const from = hir.types[node].pos;
    const to = hir.types[node].end;
    const all = hir.specifierUses;
    if (reportsErrors && hir.isJs) {
      const used = all.find(item => item.spec === spec && item.pos >= from && item.pos < to) ?? null;
      if (used !== null) {
        noteErrorIn(self, file);
        if (keepUnreachedJsdocUntilChecked(self, file, used.pos)) noteErrorMetInLaterFile(self, file, used.pos);
      }
    }
    return null;
  }
  const moduleSymbol = resolveExternalModuleSymbol(self, innerModuleSymbol);
  if (name.isEmpty()) {
    const flags = moduleSymbol.kind === AliasTargetKind.Symbol ? getSymbolFlags(self, moduleSymbol.value) : SYM_FLAGS_PROPERTY;
    if ((flags & targetMeaning) === 0) {
      if (reportsErrors) {
        const code = isTypeof2 ? 1339 : 1340;
        error<TypeNodeId>(self, file, node, code, [{ kind: ArgKind.Atom, value: spec }], typeNodeIdToNode);
      }
      return null;
    }
  }
  let currentNamespace = moduleSymbol;
  const from = name.start;
  const end = (name.start + name.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const current = nameIdFrom(from + i);
    const text = hir.names[current].text;
    const meaning = isTypeof2 || i + 1 === name.len ? targetMeaning : SYM_FLAGS_NAMESPACE;
    const mergedResolvedSymbol = resolveSymbol(self, currentNamespace);
    // `includeTypeOnlyMembers`: the object type of a module or namespace omits type-only exports, so look in the export table first.
    const symbol = aliasTargetSymbol(mergedResolvedSymbol);
    const container = symbol !== null && isTypeof2 ? symbolOfModuleValue(self, symbol) : symbol;
    // `getPropertyOfType` resolves the members of the module's type, and with them the aliases that it exports. An alias

    // in a JavaScript file may need types.
    if (isTypeof2 && container !== null && files.module(container.file).facts.isJs) {
      const ty = typeOfAliasTarget(self, mergedResolvedSymbol);
      checkerMembers(self, ty);
    }
    const exported = container !== null ? files.namespaceMember(container, text) : null;
    const sym = getSymbol(self, exported, meaning);
    let next: AliasTarget | null = sym !== null ? { kind: AliasTargetKind.Symbol, value: sym } : null;
    if (next === null && isTypeof2) {
      const ty = typeOfAliasTarget(self, mergedResolvedSymbol);
      const propertyOfType = getPropertyOfType(self, ty, text);
      if (propertyOfType !== null) {
        const [prop, mapper] = propertyOfType;
        next = { kind: AliasTargetKind.Property, first: ty, second: text, third: typeOfProp(self, prop, mapper) } as AliasTarget | null;
      }
    }
    if (next === null) {
      const module = aliasTargetSymbol(mergedResolvedSymbol);
      const saysNothingOfMembers = module !== null && isDeclaredInPlaceOfBunTypes(self, module);
      if (reportsErrors && !saysNothingOfMembers) {
        const namespace = pinned(fullyQualifiedNameOf(self, currentNamespace));
        const right = checkerHir(self, file).node<NameId>(current, nameIdToNode);
        const declarationName = pinned(declarationNameToString(self, file, right));
        const args: Arg = { kind: ArgKind.Bytes, value: namespace.bytes() };
        const args2: Arg = { kind: ArgKind.Bytes, value: declarationName.bytes() };
        const sym = aliasTargetSymbol(mergedResolvedSymbol);
        const diagnosticSubject = sym !== null ? memberContainer(self, sym) : diagnosticSubjectDefault();
        error<NameId>(self, file, current, 2694, [args, args2], nameIdToNode).subject = diagnosticSubject;
      }
      return null;
    }
    currentNamespace = next;
  }
  return currentNamespace;
}

/** `resolveTypeReferenceName` */
export function resolveTypeReferenceName(
  self: Checker,
  file: FileId,
  scope: ScopeId,
  name: Span<NameId>,
  ignoreErrors: boolean,
): Sym | null {
  const found = resolveEntityName(self, file, scope, name, SYM_FLAGS_TYPE, ignoreErrors);
  if (found === null) return null;
  // `resolveEntityName` resolves an alias to the first symbol in the chain that has a type meaning.
  const files = self.files;
  const flags = (files.flags(found) & SYM_FLAGS_ALIAS) !== 0;
  let sym: Sym;
  if (flags) {
    const aliasAsWith = files.resolveAliasAsWith(found, SYM_FLAGS_TYPE, new CheckerAsEntityNameLookup(self));
    if (aliasAsWith === null) return null;
    sym = aliasAsWith;
  } else {
    sym = found;
  }
  let target = sym;
  if ((files.flags(target) & SYM_FLAGS_TYPE) === 0) {
    const alias: Sym | null = aliasInCombinedSymbol(self, target);
    if (alias !== null) {
      const aliasAs = files.resolveAliasAs(alias, SYM_FLAGS_TYPE);
      if (aliasAs === null) return null;
      target = aliasAs;
    }
  }
  // `getSymbol` only returns a symbol that has the requested meaning.
  return (self.files.flags(target) & SYM_FLAGS_TYPE) !== 0 ? mergedSymbolOfClassOrInterface(self, target) : null;
}

/**
 * `getMergedSymbol(symbol)` of `getTypeFromClassOrInterfaceReference`, for a symbol that
 * `resolveEntityName` returns. `resolveAlias` returns it as it is in its module's table
 * (`AliasSymbolLinks.aliasTarget`), and `getTypeReferenceType` takes an enum's declared type
 * from that.
 */
function mergedSymbolOfClassOrInterface(self: Checker, symbol: Sym): Sym {
  const files = self.files;
  const merges = SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE;
  if ((files.flags(symbol) & merges) !== 0) return files.canonical(symbol);
  return symbol;
}

/** `getTypeReferenceType` for the type reference node `node`, which names `sym` and has the type argument nodes `args`. */
function typeReferenceTypeOfNode(
  self: Checker,
  file: FileId,
  scope: ScopeId,
  node: TypeNodeId,
  sym: Sym,
  args: IdList<TypeNodeId>,
): TypeId {
  const hir = checkerHir(self, file);
  const flags = self.files.flags(sym);
  const isClassOrInterface = (flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0;
  // Nothing says how many type arguments a class of the run time takes where Bun's types are not installed.
  if (!args.isEmpty() && self.files.isOfLastResort(sym.file)) return declaredType(self, sym);
  const most = checkTypeArgumentCount(self, sym, args.len, file, node);
  if (most === null) return TYPE_ID_ERROR;
  if (
    isClassOrInterface &&
    most !== 0 &&
    hir.types[node].kind.kind === TypeNodeKindTag.Ref &&
    isDeferredTypeReferenceNode(self, file, scope, node, args.len !== most)
  ) {
    const reference = pinned(new Held({ kind: TypeDataKind.Ref, target: sym, args: deferredTypeArgumentsOfNode(self, file, scope, node) }));
    return deferredTypeReferenceOfNode(self, file, scope, node, reference);
  }
  let args2: Pinned<Vec<TypeId>> = typesFromNodes(self, file, args);
  // In a JavaScript file a generic class or interface accepts any number of type arguments.
  if (hir.isJs && isClassOrInterface && most !== 0) {
    const params = pinned(localTypeParamsOfSymbol(self, sym));
    args2 = fillTypeArgsAs(self, params.all(), args2.all(), true);
  }
  if (most !== 0 && !isClassOrInterface && (flags & SYM_FLAGS_TYPE_ALIAS) !== 0)
    return typeFromTypeAliasReference(self, file, node, sym, args2.all());
  return typeReferenceOfNode(self, sym, args2.all());
}

/**
 * `getDeclaredTypeOfSymbol(sym)` for a type alias, then `typeAliasLinks.Get(sym)`. Returns `declaredType`, and
 * true if `typeParameters` is nil whatever the alias declares. `getDeclaredTypeOfTypeAlias` assigns it after a
 * `popTypeResolution` that succeeds, so not while the alias is being resolved, and not after a cycle.
 */
function typeAliasLinks(self: Checker, sym: Sym): [TypeId, boolean] {
  const known = self.p.declaredTypes.get(self.task, sym);
  if (known !== null) return known;
  const declared = resolveDeclaredType(self, sym);
  const get2 = self.p.declaredTypes.get(self.task, sym);
  let hasNoTypeParameters: boolean;
  if (get2 !== null) {
    const hasNoTypeParameters2 = get2[1];
    hasNoTypeParameters = hasNoTypeParameters2;
  } else {
    // `pushTypeResolution` has just failed.
    hasNoTypeParameters = declared === TYPE_ID_ERROR && self.foundCycle && isResolving(self, { kind: QueryKind.Declared, value: sym });
  }
  return [declared, hasNoTypeParameters];
}

/**
 * The type argument count checks of `getTypeFromClassOrInterfaceReference`,
 * `getTypeFromTypeAliasReference` and `checkNoTypeArguments`. Returns the number of type
 * parameters of `sym`, or `null` if `actual` isn't a valid number of type arguments, in which
 * case the reference is the error type.
 * `node` is the reference, or the class in `file` whose `extends` clause has it.
 */
export function checkTypeArgumentCount(
  self: Checker,
  sym: Sym,
  actual: usize,
  file: FileId,
  node: TypeNodeId | ThrownClassId,
): usize | null {
  const flags = self.files.flags(sym);
  const isClassOrInterface = (flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0;
  // `getTypeFromTypeAliasReference`: without `links.typeParameters` it reaches
  // `checkNoTypeArguments`.
  const hasNoTypeParameters = !isClassOrInterface && (flags & SYM_FLAGS_TYPE_ALIAS) !== 0 && typeAliasLinks(self, sym)[1];
  const declaresNone =
    hasNoTypeParameters || isSomeAnd(self.files.onlyTypeParamList(sym), onlyTypeParamList => onlyTypeParamList[1].isEmpty());
  let least: usize;
  let most: usize;
  if (declaresNone) {
    least = 0;
    most = 0;
  } else {
    const typeArgumentArity = self.files.typeArgumentArity(sym);
    least = typeArgumentArity[0];
    most = typeArgumentArity[1];
  }
  if (actual >= least && actual <= most) return most;
  const hir = checkerHir(self, file);
  const isJs = hir.isJs && isClassOrInterface && most !== 0;
  // `isJsImplicitAny`
  if (isJs && !moduleOptions(self, file).noImplicitAny) return most;
  let at: [FileId, u32, u32];
  if (!(node instanceof ThrownClassId)) {
    const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, hir.node<TypeNodeId>(node, typeNodeIdToNode));
    at = [file, start, end];
  } else {
    const class_ = node.error;
    // Type arguments from an `@extends` tag are located elsewhere in the source.
    const start = startOf(self, file, hir.classes[class_].extends_);
    const end = endOfExtends(self, file, hir.classes[class_]);
    at = [file, start, Math.max(end, endOfExpr(self, file, hir.classes[class_].extends_))];
  }
  if (most === 0) {
    if (hasNoTypeParameters) keepUntilChecked(self);
    errorAt(self, at, 2315, [{ kind: ArgKind.Sym, value: sym }]);
    return null;
  }
  // `missingAugmentsTag`, `IsExpressionWithTypeArguments`
  let isHeritageElement = isJs;
  if (isHeritageElement) {
    if (!(node instanceof ThrownClassId)) {
      let left = hir.classes;
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const range = left2[0].implements_.range();
        const all = hir.ids;
        const [from, to] = range;
        if (anyFrom(from, to, i => typeNodeIdFrom(all[i]) === node)) {
          found = true;
          break;
        }
      }
      let holds = found;
      if (!holds) {
        holds = hir.interfaces.some(x => {
          const range = x.extends_.range();
          const ids = hir.ids;
          const [from, to] = range;
          return anyFrom(from, to, i => typeNodeIdFrom(ids[i]) === node);
        });
      }
      isHeritageElement = holds;
    } else {
      isHeritageElement = true;
    }
  }
  const x = least === most;
  const code = x && !isHeritageElement ? 2314 : !x && !isHeritageElement ? 2707 : x && isHeritageElement ? 8026 : 8027;
  let name: Pinned<Buf>;
  if (isClassOrInterface) {
    const declared = declaredType(self, sym);
    name = typeToStringWithGenericArrays(self, declared);
  } else {
    name = symbolToString(self, sym);
  }
  errorAt(self, at, code, [
    { kind: ArgKind.Bytes, value: name.bytes() },
    { kind: ArgKind.Number, value: least },
    { kind: ArgKind.Number, value: most },
  ]);
  return isJs ? most : null;
}

/** `getIntendedTypeFromJSDocTypeReference` */
export function getIntendedTypeFromJsdocTypeReference(self: Checker, file: FileId, node: TypeNodeId): TypeId | null {
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Ref) return null;
  const { name, args } = kind;
  if (name.len !== 1 || !fileInIsInJsdoc(hir, hir.types[node].pos)) return null;
  const name2 = hir.names[name.at(0)].text;
  const noImplicitAny = moduleOptions(self, file).noImplicitAny;
  const atoms2 = check_Atoms(self).bytes(name2);
  let ty: TypeId;
  if (isText(atoms2, "String")) {
    ty = TYPE_ID_STRING;
  } else if (isText(atoms2, "Number")) {
    ty = TYPE_ID_NUMBER;
  } else if (isText(atoms2, "BigInt")) {
    ty = TYPE_ID_BIGINT;
  } else if (isText(atoms2, "Boolean")) {
    ty = TYPE_ID_BOOLEAN;
  } else if (isText(atoms2, "Void")) {
    ty = TYPE_ID_VOID;
  } else if (isText(atoms2, "Undefined")) {
    ty = TYPE_ID_UNDEFINED;
  } else if (isText(atoms2, "Null")) {
    ty = TYPE_ID_NULL;
  } else if (isText(atoms2, "Function") || isText(atoms2, "function")) {
    ty = globalRef(self, KNOWN_Function, []);
  } else {
    if (isText(atoms2, "array") && args.isEmpty() && !noImplicitAny) return arrayOf(self, TYPE_ID_ANY);
    if (isText(atoms2, "promise") && args.isEmpty() && !noImplicitAny) return promiseOf(self, TYPE_ID_ANY);
    if (isText(atoms2, "Object") && args.len === 2) {
      const record = getGlobalTypeAliasSymbol(self, KNOWN_Record, 2, true);
      if (record !== null) {
        const key = typeFromNode(self, file, fileInIdAt(hir, args, 0));
        if (isValidIndexKeyType(self, key)) {
          return typeReferenceOfNode(self, record, [key, typeFromNode(self, file, fileInIdAt(hir, args, 1))]);
        }
      }
      return TYPE_ID_ANY;
    }
    if (isText(atoms2, "Object") && !noImplicitAny) ty = TYPE_ID_ANY;
    else return null;
  }
  // `checkNoTypeArguments`
  if (!args.isEmpty()) {
    errorAt(self, [file, hir.types[node].pos, endOfTypeNode(self, file, node)], 2315, [{ kind: ArgKind.Atom, value: name2 }]);
  }
  return ty;
}

/** The first type alias declaration of `sym`. */
function aliasDeclaration(self: Checker, sym: Sym): [FileId, AliasId] | null {
  let found: [u32, u32] | null = null;
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  return found;
}

/** `isLocalTypeAlias`: true if the type alias `sym` is declared inside a function. */
function isLocalTypeAlias(self: Checker, sym: Sym): boolean {
  const declaration = aliasDeclaration(self, sym);
  if (declaration === null) return false;
  const [file, alias] = declaration;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let scope: ScopeId = bound.aliasScope[alias];
  while (scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Fn) {
      const f = kind.value;
      if (hir.fns[f].kind !== FnKind.StaticBlock) return true;
    }
    scope = s.parent;
  }
  return false;
}

/** `getESSymbolLikeTypeForNode` */
function esSymbolLikeTypeForDeclaration(self: Checker, file: FileId, node: Node): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `isValidESSymbolDeclaration`
  const data = hir.data(node);
  if (data.kind === NodeDataKind.VarDecl) {
    const d = data.value;
    const decl = hir.varDecls[d];
    const stmt = bound.varStmt[d];
    const kind = hir.pats[decl.pat].kind;
    if (kind.kind === PatKindTag.Ident) {
      const name = kind.value;
      if (decl.kind === VarKind.Const && stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Var) {
        const parentOfStmt = bound.parentOfStmt(stmt);
        done3: {
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const parent = parentOfStmt.value;
            if (stmtIdIsSome(parent)) {
              const kind = hir.stmts[parent].kind;
              if (kind.kind === StmtKindTag.For && kind.init === stmt) break done3;
            }
          }
          return uniqueSymbolOfVariable(self, file, decl.pat, name);
        }
      }
    }
    return TYPE_ID_SYMBOL;
  }
  if (data.kind === NodeDataKind.Member) {
    const m = data.value;
    if (!isValidEsSymbolDeclaration(self, file, m)) return TYPE_ID_SYMBOL;
    const name = nameOfUniqueSymbol(hir.members[m]);
    const item = bound.memberOwner[m];
    let symbol: UniqueSymbolDeclaration;
    if (
      item.kind === MemberOwnerKind.Interface &&
      symbolIdIsSome(bound.interfaceSymbol[item.value]) &&
      globalTypeSymbol(self, SymbolConstructor)?.equals(self.files.sym(file, bound.interfaceSymbol[item.value])) === true
    ) {
      // By symbol: `declare global { interface SymbolConstructor }` counts.
      symbol = { kind: UniqueSymbolDeclarationKind.SymbolConstructor };
    } else {
      symbol = uniqueSymbolDeclaration(self, file, m, name);
    }
    return intern(self, new Held({ kind: TypeDataKind.UniqueSymbol, symbol, name }));
  }
  return TYPE_ID_SYMBOL;
}

/** `getThisType` for the `this` type node `node` in `scope`. */
function getThisType(self: Checker, file: FileId, node: TypeNodeId, scope: ScopeId): TypeId {
  const sym = classOrInterfaceOfThisType(self, file, node, scope);
  if (sym !== null && checkerHasThisType(self, sym)) return intern(self, new Held({ kind: TypeDataKind.ThisParam, value: sym }));
  if (sym !== null) return TYPE_ID_ERROR;
  error<TypeNodeId>(self, file, node, 2526, [], typeNodeIdToNode);
  return TYPE_ID_ERROR;
}

/**
 * The conditions of `getThisType`. Returns the symbol of `container.Parent`, or `null` if no
 * `this` type is available at `node`.
 */
function classOrInterfaceOfThisType(self: Checker, file: FileId, node: TypeNodeId, scope: ScopeId): Sym | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // FOR SPEED: a file's node parents are computed on request, and for most declaration files
  // nothing else requests them. Between a member's signature and a type in one of these
  // scopes there's no decorator, and a computed name only in a type literal.
  const isInSignature = !arenaFewMapContains(bound.thisInTypeLiteral, node) && !fileInIsInJsdoc(hir, hir.types[node].pos);
  outer: while (isInSignature && scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    const kind = s.kind;
    switch (kind.kind) {
      case ScopeKindTag.Fn: {
        const f = kind.value;
        const kind2 = hir.fns[f].kind;
        const owner = bound.fns[f].owner;
        switch (kind2) {
          case FnKind.FunctionType:
          case FnKind.ConstructorType:
            break;
          case FnKind.Method:
          case FnKind.Getter:
          case FnKind.Setter:
          case FnKind.CallSignature:
          case FnKind.ConstructSignature:
            if (owner.kind === FnOwnerKind.Member) {
              const m = owner.value;
              if ((hir.members[m].flags & FLAGS_STATIC) === 0) {
                const item = bound.memberOwner[m];
                let symbol: SymbolId;
                switch (item.kind) {
                  case MemberOwnerKind.Class: {
                    const c = item.value;
                    symbol = bound.classSymbol[c];
                    break;
                  }
                  case MemberOwnerKind.Interface: {
                    const i = item.value;
                    symbol = bound.interfaceSymbol[i];
                    break;
                  }
                  case MemberOwnerKind.TypeLiteral:
                  case MemberOwnerKind.None:
                    break outer;
                }
                return self.files.sym(file, symbol);
              }
            }
            break outer;
          default:
            break outer;
        }
        break;
      }
      case ScopeKindTag.TypeParams:
      case ScopeKindTag.TypeParamList:
      case ScopeKindTag.Param:
      case ScopeKindTag.ReturnType:
      case ScopeKindTag.Extends:
      case ScopeKindTag.InferConstraint:
        break;
      default:
        break outer;
    }
    scope = s.parent;
  }
  const this_ = hir.node<TypeNodeId>(node, typeNodeIdToNode);
  const container = hir.getThisContainer(this_, false, false);
  if (nodeIsNone(container)) return null;
  const parent = hir.parent(container);
  const class_ = hir.classOf(parent);
  let symbol: SymbolId;
  if (classIdIsSome(class_)) {
    symbol = bound.classSymbol[class_];
  } else {
    done2: {
      const data = hir.data(parent);
      if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Interface) {
          const i = kind.value;
          symbol = bound.interfaceSymbol[i];
          break done2;
        }
      }
      return null;
    }
  }
  const body = hir.withBody(container);
  if (hir.isStatic(container) || (hir.withKind(container) === Kind.Constructor && nodeIsNone(hir.findAncestor(this_, n => n === body))))
    return null;
  return self.files.sym(file, symbol);
}

/** The symbol of the class or interface enclosing `scope`. */
function enclosingClassOrInterface(self: Checker, file: FileId, scope: ScopeId): Sym | null {
  const bound = checkerBound(self, file);
  while (scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Class) {
      const c = kind.value;
      return self.files.sym(file, bound.classSymbol[c]);
    }
    if (kind.kind === ScopeKindTag.Interface) {
      const i = kind.value;
      return self.files.sym(file, bound.interfaceSymbol[i]);
    }
    scope = s.parent;
  }
  return null;
}

/** The `this` type of the class or interface enclosing `scope`. */
function thisTypeInScope(self: Checker, file: FileId, scope: ScopeId): TypeId {
  const sym = enclosingClassOrInterface(self, file, scope);
  if (sym !== null) return intern(self, new Held({ kind: TypeDataKind.ThisParam, value: sym }));
  return TYPE_ID_BLANK;
}

/**
 * `getTypeFromTypeAliasReference` for the generic alias `sym`, after the type argument count
 * check. `args` has the type arguments at `node`.
 */
function typeFromTypeAliasReference(self: Checker, file: FileId, node: TypeNodeId, sym: Sym, args: Lasting<TypeId[]>): TypeId {
  const scope = checkerBound(self, file).typeScope[node];
  const alias = aliasForTypeNode(self, file, scope, node);
  let newAlias: [Sym, Pinned<Vec<TypeId>>] | null;
  if (alias !== null && (isLocalTypeAlias(self, sym) || !isLocalTypeAlias(self, alias[0]))) {
    // An alias declared in a function doesn't host a reference to a top-level alias.
    newAlias = alias;
  } else {
    // "refers to an alias import/export/reexport"
    const alias = resolveTypeReferenceNameAsAlias(self, file, scope, node);
    const sym = alias !== null ? aliasTargetSymbol(resolveAlias(self, alias)) : null;
    const sym2 = sym !== null && (self.files.flags(sym) & SYM_FLAGS_TYPE_ALIAS) !== 0 ? sym : null;
    newAlias = sym2 !== null ? [sym2, vecCopied<u32>(args, 64)] : null;
  }
  let newAlias2: [Sym, Lasting<TypeId[]>] | null;
  if (newAlias !== null) {
    const [alias, typeArguments] = newAlias;
    newAlias2 = [alias, typeArguments.all()];
  } else {
    newAlias2 = null;
  }
  return typeReferenceType(self, sym, args, newAlias2);
}

/**
 * `resolveTypeReferenceName(node, SymbolFlagsAlias, ignoreErrors)`, if
 * `IsTypeReferenceType(node)`. It's `Resolve` with `isUse`, so the symbol found is marked as
 * referenced, whatever it aliases.
 */
function resolveTypeReferenceNameAsAlias(self: Checker, file: FileId, scope: ScopeId, node: TypeNodeId): Sym | null {
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Ref) return null;
  const range = kind.name.range();
  const all = hir.names;
  const [from, to] = range;
  const names = pinned(new Vec<u32>(64));
  names.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) names.push(all[i].text);
  const files = self.files;
  const alias = files.resolveEntity(file, scope, names.all(), SYM_FLAGS_ALIAS);
  if (alias === null) return null;
  // In `a.b` the first name is resolved as a namespace, as it was before.
  if (names.length === 1) {
    // Written to the same buffer as `type_node_types[(file, node)]`, so one commit
    // publishes both. A task that hits that entry sees the mark, and a task that misses it
    // reaches this code itself.
    for (const part of listDeref<Sym>(files.parts(alias))) {
      self.p.symbolReferenceLinks.insert(self.task, part, true, newStored());
    }
  }
  return alias;
}

/** `typeReference` for a type reference node, or for the `extends` clause of a class. */
export function typeReferenceOfNode(self: Checker, sym: Sym, args: Lasting<TypeId[]>): TypeId {
  if ((self.files.flags(sym) & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) === 0) return typeReference(self, sym, args);
  // `getTypeFromClassOrInterfaceReference` passes `ObjectFlagsFromTypeNode`. The declared type is resolved first,
  // so it isn't the type created here. The target of an alias reference is created by instantiation and gets no
  // flag.
  declaredType(self, sym);
  const firstNewTypeId = checkerTypes(self).firstNewTypeId();
  const ty = classOrInterfaceReference(self, sym, args, FIRST_REQUEST_FROM_TYPE_NODE);
  markFromTypeNode(self, ty, firstNewTypeId);
  return ty;
}

/**
 * `isDeferredTypeReferenceNode` for `node` in `scope`: an array type, a tuple type or a
 * reference to a generic class or interface.
 */
function isDeferredTypeReferenceNode(
  self: Checker,
  file: FileId,
  scope: ScopeId,
  node: TypeNodeId,
  hasDefaultTypeArguments: boolean,
): boolean {
  // `isResolvedByTypeAlias`, which also holds for the body of an alias.
  if (!checkerBound(self, file).typeByAlias[node]) return false;
  if (aliasWithBody(self, file, scope, node) !== null) return true;
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  switch (kind.kind) {
    case TypeNodeKindTag.Array: {
      const element = kind.value;
      return mayResolveTypeAlias(self, file, element);
    }
    case TypeNodeKindTag.Tuple: {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      let found: boolean = false;
      for (let i = from; i < end; i++) {
        const e = tupleElemIdFrom(i);
        const list = hir.tupleElems;
        const elem = (list !== null ? list.all() : [])[e];
        let holds: boolean;
        // A rest element without a name is a `RestType` node.
        if (elem.rest && atomIsNone(elem.name) && typeNodeIdIsSome(elem.ty)) {
          const kind = hir.types[elem.ty].kind;
          if (kind.kind === TypeNodeKindTag.Array) {
            const element = kind.value;
            holds = mayResolveTypeAlias(self, file, element);
          } else {
            holds = true;
          }
        } else {
          holds = mayResolveTypeAlias(self, file, elem.ty);
        }
        if (holds) {
          found = true;
          break;
        }
      }
      return found;
    }
    case TypeNodeKindTag.Ref: {
      const args = kind.args;
      let holds = hasDefaultTypeArguments;
      if (!holds) {
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        holds = anyFrom(from, to, i => {
          const arg = typeNodeIdFrom(all[i]);
          return mayResolveTypeAlias(self, file, arg);
        });
      }
      return holds;
    }
    default:
      return false;
  }
}

/** `mayResolveTypeAlias`: true if resolving `node` can resolve a type alias. */
function mayResolveTypeAlias(self: Checker, file: FileId, node: TypeNodeId): boolean {
  if (typeNodeIdIsNone(node)) return false;
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  let types: IdList<TypeNodeId>;
  switch (kind.kind) {
    case TypeNodeKindTag.Ref: {
      const name = kind.name;
      const scope = checkerBound(self, file).typeScope[node];
      const sym = resolveTypeReferenceName(self, file, scope, name, true);
      if (sym !== null) return (self.files.flags(sym) & SYM_FLAGS_TYPE_ALIAS) !== 0;
      // `getUnresolvedSymbolForEntityName`: a type alias, unless the name is missing.
      const [from, to]: [usize, usize] = name.range();
      const range = name.range();
      const names = hir.names;
      const [rangeFrom, rangeTo] = range;
      return rangeFrom < rangeTo && names[rangeTo - 1 - 0].text !== atomEmpty;
    }
    case TypeNodeKindTag.Typeof:
      return true;
    case TypeNodeKindTag.Keyof: {
      const operand = kind.value;
      return mayResolveTypeAlias(self, file, operand);
    }
    case TypeNodeKindTag.Readonly: {
      const operand = kind.value;
      return mayResolveTypeAlias(self, file, operand);
    }
    case TypeNodeKindTag.Union:
      types = kind.value;
      break;
    case TypeNodeKindTag.Intersection:
      types = kind.value;
      break;
    case TypeNodeKindTag.IndexedAccess: {
      const { obj, index } = kind;
      return mayResolveTypeAlias(self, file, obj) || mayResolveTypeAlias(self, file, index);
    }
    case TypeNodeKindTag.Cond: {
      const all: Lasting<u32[]> = [kind.check_, kind.extends_, kind.yes, kind.no];
      return all.some(x => mayResolveTypeAlias(self, file, x));
    }
    default:
      return false;
  }
  const range = types.range();
  const all = hir.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => {
    const t = typeNodeIdFrom(all[i]);
    return mayResolveTypeAlias(self, file, t);
  });
}

/** `createDeferredTypeReference`. `reference` is the target with the node and the mapper. */
export function deferredTypeReference(self: Checker, reference: Pinned<Held>, alias: [Sym, Lasting<TypeId[]>] | null): TypeId {
  if (alias !== null) {
    const [alias2, typeArguments] = alias;
    const types2 = checkerTypes(self);
    const alias3 = list<TypeId>(self, typeArguments);
    return types2.internWith(
      reference,
      new Provenance(
        [alias2, alias3],
        unionOriginDefault(),
        /* isEnum */ false,
        /* storedUnder */ null,
        /* isArrayLiteral */ false,
        /* isArrayPattern */ false,
        /* hasOtherInstantiation */ false,
      ),
    );
  }
  return intern(self, reference);
}

/**
 * `typeArguments` in `getTypeArguments`: the type arguments resolved from `node`, the node of
 * the deferred type reference `ty`, before `d.mapper` is applied.
 */
export function typeArgumentsFromNode(self: Checker, ty: TypeId, file: FileId, node: TypeNodeId): Vec<TypeId> {
  const hir = checkerHir(self, file);
  const tyData = data(self, ty);
  const kind = hir.types[node].kind;
  if (tyData.it.kind === TypeDataKind.Ref && kind.kind === TypeNodeKindTag.Ref) {
    const target = tyData.it.target;
    // `append(n.OuterTypeParameters(), c.getEffectiveTypeArguments(node, n.LocalTypeParameters())...)`
    let args: Pinned<Vec<TypeId>> = typesFromNodes(self, file, kind.args);
    if (hir.isJs) {
      const params = pinned(localTypeParamsOfSymbol(self, target));
      args = fillTypeArgsAs(self, params.all(), args.all(), true);
    }
    const reference = typeReference(self, target, args.all());
    return vecCopied<u32>(typeArguments(self, reference));
  }
  if (tyData.it.kind === TypeDataKind.Ref) {
    const element = arrayElementTypeNode(hir, node);
    if (element !== null) return vecOf<u32>([typeFromNode(self, file, element)]);
    return new Vec<u32>();
  }
  if (tyData.it.kind === TypeDataKind.Tuple && kind.kind === TypeNodeKindTag.Tuple) {
    const elems = kind.value;
    return tupleElementTypesFromNodes(self, file, elems);
  }
  return new Vec<u32>();
}

/** `sym<args>`, where `sym` isn't an import alias. */
export function typeReference(self: Checker, sym: Sym, args: Lasting<TypeId[]>): TypeId {
  return typeReferenceType(self, sym, args, null);
}

/** `getTypeFromClassOrInterfaceReference`. See `Types.asFirstRequest` for `firstRequest`. */
function classOrInterfaceReference(self: Checker, sym: Sym, args: Lasting<TypeId[]>, firstRequest: FirstRequest): TypeId {
  const declared = declaredType(self, sym);
  const params = pinned(localTypeParamsOfSymbol(self, sym));
  if (params.length === 0) return declared;
  const filled = pinned(fillTypeArgs(self, params.all(), args));
  // Only its own type parameters get type arguments. The outer type parameters of the
  // declaration are passed through unchanged.
  const all = typeArguments(self, declared);
  const outer = subarray(all, 0, Math.max(all.length - params.length, 0));
  let args2: Pinned<Vec<TypeId>>;
  if (outer.length === 0) {
    args2 = filled;
  } else {
    const all = filled.all();
    const vec = pinned(new Vec<u32>());
    vec.add(outer);
    vec.add(all);
    args2 = vec;
  }
  const key: TypeKey = { kind: TypeKeyKind.Ref, target: sym, args: args2.all() };
  return internKeyAs(self, key, firstRequest);
}

/**
 * `getTypeReferenceType`. `alias` is the alias passed to `getTypeAliasInstantiation`, if `sym`
 * is a generic type alias.
 */
function typeReferenceType(self: Checker, sym: Sym, args: Lasting<TypeId[]>, alias: [Sym, Lasting<TypeId[]>] | null): TypeId {
  const flags = self.files.flags(sym);
  if ((flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) !== 0) return classOrInterfaceReference(self, sym, args, FIRST_REQUEST_NONE);
  if ((flags & SYM_FLAGS_TYPE_ALIAS) !== 0) {
    const [declared, hasNoTypeParameters]: [TypeId, boolean] = typeAliasLinks(self, sym);
    const params = hasNoTypeParameters ? pinned(new Vec<u32>(64)) : pinned(localTypeParamsOfSymbol(self, sym));
    if (params.length === 0) {
      // `getDeclaredTypeOfTypeAlias`: `type BuiltinIteratorReturn = intrinsic`
      if (isDeclaredIntrinsic(self, sym) && isText(check_Atoms(self).bytes(self.files.symbol(sym).name), "BuiltinIteratorReturn"))
        return builtinIteratorReturn(self);
      return declared;
    }
    const args2 = pinned(fillTypeArgs(self, params.all(), args));
    const kind = intrinsicAlias(self, sym);
    if (kind !== undefined) {
      if (kind !== null) return stringMapping(self, kind, args2.room[0]);
      return noInfer(self, args2.room[0]);
    }
    const declared2 = declaredType(self, sym);
    const mapper = mapperFrom(self, params.all(), args2.all());
    if (alias !== null) return instantiateWithAlias(self, declared2, mapper, alias);
    return typeAliasInstantiation(self, declared2, mapper);
  }
  if ((flags & SYM_FLAGS_TYPE) !== 0) return declaredType(self, sym);
  return TYPE_ID_BLANK;
}

/** True if the alias `sym` is declared `= intrinsic`. */
function isDeclaredIntrinsic(self: Checker, sym: Sym): boolean {
  const all = self.files.symbol(sym).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (!(decl !== null && decl.kind === DeclKind.Alias)) return false;
  const a = decl.value;
  const hir = checkerHir(self, sym.file);
  if (!typeNodeIdIsSome(hir.aliases[a].ty)) return false;
  const kind = hir.types[hir.aliases[a].ty].kind;
  return kind.kind === TypeNodeKindTag.Keyword && kind.value === Keyword.Intrinsic;
}

/**
 * `intrinsicTypeKinds`: `type Uppercase<S extends string> = intrinsic` and the like. `Err`
 * means `NoInfer`.
 */
export function intrinsicAlias(self: Checker, sym: Sym): StringMappingKind | null | undefined {
  if (!isDeclaredIntrinsic(self, sym)) return undefined;
  const name = self.files.symbol(sym).name;
  switch (name) {
    case Uppercase:
      return StringMappingKind.Uppercase;
    case Lowercase:
      return StringMappingKind.Lowercase;
    case Capitalize:
      return StringMappingKind.Capitalize;
    case Uncapitalize:
      return StringMappingKind.Uncapitalize;
    case NoInfer:
      return null;
  }
  return undefined;
}

/** The type of the value `a.b.c` names in `scope`: `typeof a.b.c`. */
export function typeOfEntity(self: Checker, file: FileId, scope: ScopeId, names: Lasting<SemaAtom[]>): TypeId {
  return typeOfEntityAt(self, file, scope, names, EXPR_ID_NONE);
}

/**
 * Same, where `e` is `a.b.c` as an expression that's being checked. `checkExpression` has no
 * guard against re-entry. `this` is checked again, so `typeof this` in the annotation of a
 * `this` parameter requests that parameter's type.
 */
function typeOfEntityAt(self: Checker, file: FileId, scope: ScopeId, names: Lasting<SemaAtom[]>, e: ExprId): TypeId {
  if (names.length === 0) return TYPE_ID_BLANK;
  const first = names[0];
  let typeId: TypeId;
  if (first === KNOWN_this && exprIdIsSome(e)) {
    typeId = checkThisExpression(self, file, firstIdentifier(checkerHir(self, file), e));
  } else if (first === KNOWN_this) {
    typeId = thisTypeInScope(self, file, scope);
  } else {
    const sym = self.files.resolveName(file, scope, first, SYM_FLAGS_VALUE);
    if (sym !== null) {
      const ty = typeOfSymbol(self, sym);
      typeId = self.convertAutoToAny(ty);
    } else {
      return TYPE_ID_BLANK;
    }
  }
  let ty: TypeId = typeId;
  for (let i = 1; i < names.length; i++) {
    const name = names[i];
    ty = typeOfProperty(self, ty, name) ?? TYPE_ID_BLANK;
  }
  return ty;
}

/** `getSignatureFromDeclaration` */
export function sigOfFn(self: Checker, file: FileId, func: FnId): SigId {
  const bound = checkerBound(self, file);
  if (checkerHir(self, file).fns[func].kind === FnKind.Constructor) {
    const owner = bound.fns[func].owner;
    if (owner.kind === FnOwnerKind.Member) {
      const member = owner.value;
      const item = bound.memberOwner[member];
      if (item.kind === MemberOwnerKind.Class) {
        const class_ = item.value;
        const sym = self.files.sym(file, bound.classSymbol[class_]);
        return sigOfConstructor(self, sym, file, class_, func);
      }
    }
  }
  const scope = bound.fns[func].scope;
  const parent = scopeIdIsSome(scope) ? bound.scopes[scope].parent : SCOPE_ID_NONE;
  let mapper: MapperId = identityMapperWithAdopted(self, file, parent);
  if (bound.fns[func].isInConditionalType) {
    const inferParams = pinned(inferParamsAroundSignature(self, file, func));
    mapper = withInferParams(self, mapper, inferParams.all());
  }
  return checkerTypes(self).internSig({ kind: SigDataKind.Decl, file, func, mapper });
}

/**
 * `getSignatureFromDeclaration` for the constructor `func` in the declaration `class` of
 * `sym`: its type parameters are those of the class, and its return type is the class type.
 */
export function sigOfConstructor(self: Checker, sym: Sym, file: FileId, class_: ClassId, func: FnId): SigId {
  // `resolveAnonymousTypeMembers` also instantiates the signatures with the mappings of the
  // class's outer type parameters, and `instantiateSig` only instantiates the type
  // parameters that the signature's mapper covers.
  const scope = checkerBound(self, file).classScope[class_];
  let mapper: MapperId;
  if (scopeIdIsSome(scope)) {
    const parent = checkerBound(self, file).scopes[scope].parent;
    mapper = identityMapper(self, file, parent);
  } else {
    mapper = MAPPER_ID_IDENTITY;
  }
  return checkerTypes(self).internSig({ kind: SigDataKind.Construct, class_: sym, file, func, mapper });
}

/**
 * `getSignatureOfFullSignatureType`: the signature that a JSDoc `@type` tag declares for the
 * whole of `func`.
 */
export function fullSignature(self: Checker, file: FileId, func: FnId): SigId | null {
  const hir = checkerHir(self, file);
  const node = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: func });
  if (typeNodeIdIsNone(node)) return null;
  const kind = hir.fns[func].kind;
  if (!(kind === FnKind.Decl || kind === FnKind.Method || kind === FnKind.Expr || kind === FnKind.Arrow)) return null;
  const ty = typeFromNode(self, file, node);
  return singleCallSignature(self, ty);
}

/** `getSignaturesOfSymbol`: the signature the declaration `func` adds to its symbol. */
export function sigOfDeclaration(self: Checker, file: FileId, func: FnId): SigId {
  "use inline";
  const full = fullSignature(self, file, func);
  if (full !== null) return full;
  return sigOfFn(self, file, func);
}

/** `getParameterTypeOfFullSignature` for the parameter of `func` at `index`. */
export function paramTypeOfFullSignature(self: Checker, file: FileId, func: FnId, index: usize): TypeId | null {
  const sig = fullSignature(self, file, func);
  if (sig === null) return null;
  const params = sigParams(self, sig);
  const hir = checkerHir(self, file);
  if ((hir.params[hir.fns[func].params.at(index)].flags & FLAGS_REST) >>> 0 === FLAGS_REST)
    return restTypeAtPosition(self, listDeref(params), index, false);
  return paramTypeAt(self, listDeref(params), index) ?? TYPE_ID_ANY;
}

/** `getReturnTypeOfFullSignature` */
export function returnTypeOfFullSignature(self: Checker, file: FileId, func: FnId): TypeId | null {
  const sig = fullSignature(self, file, func);
  if (sig === null) return null;
  return sigReturn(self, sig);
}

/** The type parameters that haven't been instantiated yet. */
export function sigTypeParams(self: Checker, sig: SigId): List<TypeId> {
  "use inline";
  const recent = self.recentSigTypeParams[sig % RECENT_SIGS];
  if (recent[0] === sig) return { kind: ListKind.Permanent, value: recent[1] };
  const params = lookUpSigTypeParams(self, sig);
  // A list that's stored somewhere is final.
  if (params.kind === ListKind.Permanent) {
    const cached = params.value;
    self.recentSigTypeParams[sig % RECENT_SIGS] = [sig, cached];
  }
  return params;
}

/** `sigTypeParams` for a signature that wasn't queried recently. */
function lookUpSigTypeParams(self: Checker, sig: SigId): List<TypeId> {
  const sig2 = checkerTypes(self).sig(sig);
  switch (sig2.kind) {
    case SigDataKind.Synth: {
      const typeParams = sig2.value.typeParams;
      return { kind: ListKind.Permanent, value: typeParams };
    }
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      return sigTypeParams(self, inner);
    }
    case SigDataKind.Decl: {
      const { file, func } = sig2;
      if (treesOfAnyFile(self, file).hir.fns[func].typeParams.isEmpty()) {
        // Most functions have none.
        // `assignContextualParameterTypes`: `sig.typeParameters = context.typeParameters`
        // It isn't final until the function is checked, so it isn't cached.
        const owner = takesContext(self, file, func);
        if (owner !== null && isContextSensitive(self, file, owner))
          return { kind: ListKind.Own, value: adoptedTypeParams(self, sig).all() };
        return listDefault<TypeId>();
      }
      break;
    }
  }
  const cached = self.p.sigTypeParams.get(self.task, sig);
  if (cached !== null) return { kind: ListKind.Permanent, value: cached };
  const scope = beginScope(self);
  const params = pinned(sigTypeParamsOfDeclaration(self, sig));
  const stored = endScopeByCounters(self, scope);
  if (!(stored instanceof ThrownTaskOpen)) {
    const params2 = list<TypeId>(self, params.all());
    const cached = self.p.sigTypeParams.insertRef(self.task, sig, params2, stored);
    return { kind: ListKind.Permanent, value: cached[1] };
  }
  return { kind: ListKind.Own, value: params.all() };
}

function sigTypeParamsOfDeclaration(self: Checker, sig: SigId): Vec<TypeId> {
  "use noinline";
  const sig2 = checkerTypes(self).sig(sig);
  let class_: Sym;
  let mapper: MapperId;
  switch (sig2.kind) {
    case SigDataKind.Decl: {
      const { file, func, mapper } = sig2;
      const params = checkerHir(self, file).fns[func].typeParams;
      const hir = checkerHir(self, file);
      const from = params.start;
      const end = (params.start + params.len) >>> 0;
      const all = pinned(new Vec<u32>());
      for (let i = from; i < end; i++) {
        const tp = typeParamIdFrom(i);
        const name = hir.typeParams[tp].name;
        const fromStart = params.start;
        const end2 = (params.start + params.len) >>> 0;
        if (!(name === ATOM_NONE || name === atomEmpty)) {
          let found: boolean = true;
          for (let i2 = fromStart; i2 < end2; i2++) {
            const item = typeParamIdFrom(i2);
            if (item === tp) break;
            if (hir.typeParams[item].name === name) {
              found = false;
              break;
            }
          }
          if (!found) continue;
        }
        const declared = typeParam(self, file, tp);
        const actual = checkerTypes(self).map(mapper, declared);
        let typeId: TypeId | null;
        if (actual === null) {
          typeId = declared;
        } else {
          // `instantiateSignatureEx`: its own fresh type parameter. The declared
          // one is an ordinary type argument: `f<T>(x)` inside `f`.
          const it = data(self, actual).it;
          if (it.kind === TypeDataKind.TypeParam && it.first === file && it.second === tp && it.third !== MAPPER_ID_IDENTITY) {
            typeId = actual;
          } else {
            typeId = null;
          }
        }
        if (typeId === null) continue;
        all.push(typeId);
      }
      return all.moved();
    }
    case SigDataKind.Construct: {
      const { class_: class2, mapper: mapper2 } = sig2;
      class_ = class2;
      mapper = mapper2;
      break;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_: class2, mapper: mapper2 } = sig2;
      class_ = class2;
      mapper = mapper2;
      break;
    }
    case SigDataKind.Synth: {
      const typeParams = sig2.value.typeParams;
      return vecCopied<u32>(typeParams);
    }
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      return listIntoVec<TypeId>(sigTypeParams(self, inner));
    }
  }
  const params = pinned(localTypeParamsOfSymbol(self, class_));
  const all = params.all();
  const vec = pinned(new Vec<u32>());
  for (const item of all) {
    if (checkerTypes(self).map(mapper, item) !== null) continue;
    vec.push(item);
  }
  return vec.moved();
}

export function sigDecl(self: Checker, sig: SigId): [FileId, FnId, MapperId] | null {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl || sig2.kind === SigDataKind.Construct) return [sig2.file, sig2.func, sig2.mapper];
  if (sig2.kind === SigDataKind.WithReturn) {
    const inner = sig2.sig;
    return sigDecl(self, inner);
  }
  return null;
}

/**
 * `getDefaultConstructSignatures`: returns the base signature that the default construct
 * signature `sig` clones, instantiated with `sig`'s mapper. Skips base classes that have no
 * constructor either, so the result is never a default construct signature. Only the base
 * constructor type counts, because the base types may be empty (the base signature returns
 * `any`, `object`, a type parameter). Returns `null` if the base constructor type has no such
 * signature.
 */
export function defaultConstructBaseSig(self: Checker, sig: SigId): SigId | null {
  for (;;) {
    const sig2 = checkerTypes(self).sig(sig);
    let sigId: SigId;
    if (sig2.kind === SigDataKind.WithReturn) {
      sigId = sig2.sig;
    } else if (sig2.kind === SigDataKind.DefaultConstruct) {
      const { base, mapper } = sig2;
      if (base === null) return null;
      sigId = instantiateSig(self, base, mapper);
    } else {
      return sig;
    }
    sig = sigId;
  }
}

/**
 * `SignatureFlagsIsUntypedSignatureInJSFile`: a JavaScript function with untyped parameters
 * and no contextual type. `getSignatureFromDeclaration` requests the contextual type once,
 * when the function is first checked, and the flag stays no matter what's in progress.
 */
export function isUntypedSignatureInJsFile(checker: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  let isJs = !hir.isJs;
  if (!isJs) {
    const kind = hir.fns[func].kind;
    let holds: boolean;
    switch (kind) {
      case FnKind.Decl:
      case FnKind.Expr:
      case FnKind.Arrow:
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
      case FnKind.Constructor:
        holds = true;
        break;
      default:
        holds = false;
    }
    isJs = !holds;
  }
  let holds = isJs;
  if (!holds) {
    const self = hir.fns[func].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    holds = !allFrom(from, end, i => typeNodeIdIsNone(hir.params[paramIdFrom(i)].ty));
  }
  if (holds || typeNodeIdIsSome(hir.fns[func].thisTy_2(hir)) || bound.getImmediatelyInvokedFunctionExpression(hir, func) !== null)
    return false;
  // The parent of an object literal's method or accessor is the literal, for which
  // `getContextualType` has no case.
  const owner = bound.fns[func].owner;
  let e: ExprId;
  {
    if (owner.kind !== FnOwnerKind.Expr) return true;
    const ownerE = owner.value;
    const kind = hir.fns[func].kind;
    if (!(kind === FnKind.Expr || kind === FnKind.Arrow)) return true;
    e = ownerE;
  }
  const known = checker.p.untypedSignaturesInJs.get(checker.task, [file, func]);
  if (known !== null) return known;
  const isUntyped = contextualType(checker, file, e, 0) === null;
  const stored = newStored();
  checker.p.untypedSignaturesInJs.insert(checker.task, [file, func], isUntyped, stored);
  return isUntyped;
}

export function sigParams(self: Checker, sig: SigId): List<SigParam> {
  "use inline";
  return sigParamsWithFirst(self, sig, USIZE_MAX);
}

/**
 * `sigParams` for a caller that reads the types of the first `count` parameters and of a rest
 * parameter. tsgo instantiates a parameter's type when it's requested
 * (`getTypeOfInstantiatedSymbol`), so hitting a limit in another parameter's type isn't an
 * error. Such a type is `UNRESOLVED` unless it's known, and a list that has one is in
 * `partialSigParams`.
 */
export function sigParamsWithFirst(self: Checker, sig: SigId, count: usize): List<SigParam> {
  "use inline";
  const recent = self.recentSigParams[sig % RECENT_SIGS];
  if (recent[0] === sig) return { kind: ListKind.Permanent, value: recent[1] };
  return lookUpSigParams(self, sig, count);
}

/**
 * `paramTypeAt`, where `params` is such a list for `sig`. A type that the list lacks is
 * requested.
 */
export function paramTypeAskedAt(self: Checker, sig: SigId, params: Lasting<SigParam[]>, index: usize): TypeId | null {
  if (index < params.length) {
    const param = params[index];
    if (param.ty === TYPE_ID_BLANK && !param.rest) return typeOfOpenParameter(self, sig, param, index);
  }
  return paramTypeAt(self, params, index);
}

function typeOfOpenParameter(self: Checker, sig: SigId, param: SigParam, index: usize): TypeId | null {
  "use noinline";
  if (param.optional || atomIsNone(param.name)) {
    const requested: TypeId | null = requestUndeclaredTypeOfParameter(self, sig, param);
    if (requested !== null) return requested;
  }
  getTypeOfParameter(self, param);
  return typeOfParameterAskedFor(self, sig, index);
}

/**
 * The same for the contextual type of an argument. tsgo checks the arguments of a call that has the wrong number of them
 * when nothing is in progress (`checkNodeDeferred`), so it isn't a request.
 */
export function contextualParamTypeAt(self: Checker, sig: SigId, params: Lasting<SigParam[]>, index: usize): TypeId | null {
  if (index < params.length) {
    const param = params[index];
    if (param.ty === TYPE_ID_BLANK && !param.rest) {
      getTypeOfParameter(self, param);
      return typeOfParameterAskedFor(self, sig, index);
    }
  }
  return paramTypeAt(self, params, index);
}

/** `getTypeOfSymbol(sig.parameters[index])` */
export function typeOfParameterAskedFor(self: Checker, sig: SigId, index: usize): TypeId {
  const declared = defaultConstructBaseSig(self, sig);
  if (declared !== null) {
    const sig = checkerTypes(self).sig(declared);
    if (sig.kind === SigDataKind.Decl || sig.kind === SigDataKind.Construct) {
      const { file, func, mapper } = sig;
      if (index < checkerHir(self, file).fns[func].params.len) {
        const target = instantiatedTarget(self, declared);
        const read: Read = { kind: ReadKind.Only, value: index };
        const hir = checkerHir(self, file);
        const only = pinned(new Vec<SigParam>(64));
        sigParamsOfDeclaration(self, hir, file, func, mapper, target, read, only);
        return only.length > 0 ? only.room[0].ty : TYPE_ID_BLANK;
      }
    }
  }
  return TYPE_ID_BLANK;
}

/**
 * `sigParams` for a caller at a point where tsgo requests the types of the first `count`
 * parameters (`getTypeAtPosition`). A cycle through one of them is a real cycle, and
 * `sigParamsOfDeclaration` would treat it as caused by itself.
 */
export function sigParamsUpTo(self: Checker, sig: SigId, count: usize): List<SigParam> {
  // `getDefaultConstructSignatures` clones the base signature with its parameter symbols.
  if (self.recentSigParams[sig % RECENT_SIGS][0] !== sig) {
    const declared = defaultConstructBaseSig(self, sig);
    if (declared !== null) {
      const sig = checkerTypes(self).sig(declared);
      if (sig.kind === SigDataKind.Decl || sig.kind === SigDataKind.Construct) {
        const { file, func } = sig;
        if (self.p.sigParams.get(self.task, declared) === null) {
          const func2 = checkerHir(self, file).fns[func];
          const from = func2.params.start;
          const end = (func2.params.start + func2.params.len) >>> 0;
          const count2 = Math.min(end - from, count);
          for (let i = 0; i < count2; i++) {
            const p = paramIdFrom(from + i);
            typeOfParam(self, file, p);
          }
        }
      }
    }
  }
  const params = sigParamsWithFirst(self, sig, count);
  noteParameterTypesResolved(self, sig, listDeref<SigParam>(params), count);
  return params;
}

/**
 * The same request for `getParameterCount` and `getEffectiveRestType`, which only resolve the
 * type of a rest parameter.
 */
export function requestTypeOfRestParameter(self: Checker, sig: SigId): void {
  if (self.recentSigParams[sig % RECENT_SIGS][0] !== sig) {
    const declared = defaultConstructBaseSig(self, sig);
    if (declared !== null) {
      const sig = checkerTypes(self).sig(declared);
      if (sig.kind === SigDataKind.Decl || sig.kind === SigDataKind.Construct) {
        const { file, func } = sig;
        const func2 = checkerHir(self, file).fns[func];
        const func3 = checkerHir(self, file).fns[func];
        const fromStart = func3.params.start;
        const end = (func3.params.start + func3.params.len) >>> 0;
        if (fromStart < end) {
          const rest = paramIdFrom(end - 1 - 0);
          if ((checkerHir(self, file).params[rest].flags & FLAGS_REST) !== 0 && self.p.sigParams.get(self.task, declared) === null) {
            typeOfParam(self, file, rest);
          }
        }
      }
    }
  }
}

/**
 * `sigParamsUpTo` for `assignContextualParameterTypes(.., sig)`: tsgo requests the type at
 * the position of every parameter of `func` that has no annotation (`tryGetTypeAtPosition`,
 * `getRestTypeAtPosition`), while `c.currentNode` is `func`.
 */
export function sigParamsAssignedTo(self: Checker, sig: SigId, file: FileId, func: FnId): List<SigParam> {
  if (self.recentSigParams[sig % RECENT_SIGS][0] !== sig) {
    const declared = defaultConstructBaseSig(self, sig);
    if (declared !== null) {
      const sig = checkerTypes(self).sig(declared);
      if (sig.kind === SigDataKind.Decl) {
        const { file: of, func: context } = sig;
        if (self.p.sigParams.get(self.task, declared) === null) {
          const hir = checkerHir(self, file);
          const declaring = checkerHir(self, of);
          const own = hir.fns[func].params;
          const params = declaring.fns[context].params;
          const fromStart = params.start;
          const end = (params.start + params.len) >>> 0;
          const rest = fromStart < end ? paramIdFrom(end - 1 - 0) : null;
          const rest2 = rest !== null && (declaring.params[rest].flags & FLAGS_REST) !== 0 ? rest : null;
          const ownFrom = own.start;
          const end2 = (own.start + own.len) >>> 0;
          const count = end2 - ownFrom;
          for (let i = 0; i < count; i++) {
            const p = paramIdFrom(ownFrom + i);
            if (typeNodeIdIsSome(hir.params[p].ty)) continue;
            const isRest = (hir.params[p].flags & FLAGS_REST) !== 0 && i + 1 === own.len;
            const end = isRest ? params.len : 0;
            const end2 = Math.max(end, i + 1);
            for (let position = i; position < end2; position++) {
              const fromStart = params.start;
              const end = (params.start + params.len) >>> 0;
              const from2 = fromStart + position;
              const parameter = from2 < end ? paramIdFrom(from2) : rest2;
              if (parameter !== null) typeOfParam(self, of, parameter);
            }
          }
        }
      }
    }
  }
  return sigParams(self, sig);
}

/** The same request for one parameter of a list that `sigParams` couldn't store. */
export function requestTypeOfParameter(self: Checker, parameter: SigParam): void {
  "use inline";
  const declaration = parameter.declaration;
  if (declaration !== null) {
    const [file, p] = declaration;
    typeOfParam(self, file, p);
  }
}

/**
 * Records that tsgo has assigned `links.resolvedType` of the first `count` of `params`, the
 * parameters of `sig`. Only recorded for those that `keepClosedTypesOfTarget` looks up:
 * `sig` is an instantiation that has type parameters, and its mapper has left no type variable
 * in a type that's declared with some.
 */
export function noteParameterTypesResolved(self: Checker, sig: SigId, params: Lasting<SigParam[]>, count: usize): void {
  const sig2 = checkerTypes(self).sig(sig);
  let file: u32;
  let func: u32;
  let mapper: u32;
  if (sig2.kind === SigDataKind.Decl && !treesOfAnyFile(self, sig2.file).hir.fns[sig2.func].typeParams.isEmpty()) {
    const { file: file2, func: func2, mapper: mapper2 } = sig2;
    file = file2;
    func = func2;
    mapper = mapper2;
  } else if (sig2.kind === SigDataKind.Construct) {
    const { file: file2, func: func2, mapper: mapper2 } = sig2;
    file = file2;
    func = func2;
    mapper = mapper2;
  } else {
    return;
  }
  if (!isInstantiating(self, mapper) || listDeref<TypeId>(sigTypeParams(self, sig)).length === 0) return;
  const count2 = Math.min(params.length, count);
  for (let i = 0; i < count2; i++) {
    const param = params[i];
    let ty: TypeId;
    if (param.ty === TYPE_ID_BLANK) {
      ty = typeOfParameterAskedFor(self, sig, i);
    } else {
      const known = param.ty;
      ty = known;
    }
    if (!couldContainTypeVariables(self, ty)) {
      const declaration = param.declaration;
      if (declaration !== null) {
        const [of, declaration2] = declaration;
        const declared = typeOfParam(self, of, declaration2);
        if (hasTypeVariables(self, declared)) self.resolvedParameterTypes.insert([sig, i >>> 0]);
      }
    }
  }
  // The callers also request `getThisTypeOfSignature`.
  if (paramIdIsSome(checkerHir(self, file).fns[func].thisParam)) {
    const thisType = sigThisType(self, sig);
    if (thisType !== null && !couldContainTypeVariables(self, thisType)) {
      const declared = typeOfThisParameter(self, file, func);
      if (hasTypeVariables(self, declared)) self.resolvedParameterTypes.insert([sig, THIS_PARAMETER]);
    }
  }
}

/**
 * `signature.target`, if that's an instantiation too. In that case `sig` has the type
 * arguments for a signature whose outer type parameters are instantiated.
 */
function instantiatedTarget(self: Checker, sig: SigId): SigId | null {
  const sig2 = checkerTypes(self).sig(sig);
  let target: SigData;
  if (sig2.kind === SigDataKind.Decl) {
    const { file, func } = sig2;
    const steps = stepsOfSigMapper(self, file, func, sig2.mapper);
    if (steps === null) return null;
    const mapper = steps[0];
    target = { kind: SigDataKind.Decl, file, func, mapper };
  } else {
    if (sig2.kind === SigDataKind.Construct && sig2.mapper !== MAPPER_ID_IDENTITY) {
      const { class_, file, func } = sig2;
      const mapper = withoutTypeArgumentsOfClass(self, class_, sig2.mapper);
      if (mapper === null) return null;
      if (!isInstantiating(self, mapper)) return null;
      target = { kind: SigDataKind.Construct, class_, file, func, mapper };
    } else {
      return null;
    }
  }
  return checkerTypes(self).internSig(target);
}

/**
 * `sigParams` before TypeScript requests the types of the parameters. If the list can't be stored, or one of the
 * parameters has a default or a pattern for a name, and no type annotation, the caller has to request the ones it
 * reads (`requestComparedParameters`).
 */
export function sigParamsEarly(self: Checker, sig: SigId): List<SigParam> {
  const recent = self.recentSigParams[sig % RECENT_SIGS];
  if (recent[0] === sig) {
    return { kind: ListKind.Permanent, value: recent[1] };
  }
  const early: [u64, u64, usize] = beginEarlyParameter(self);
  const params: List<SigParam> = lookUpSigParams(self, sig, TO_COUNT);
  endEarlyParameter(self, early);
  if (self.recentSigParams[sig % RECENT_SIGS][0] === sig) return params;
  // Not a complete one.
  if (params.kind === ListKind.Permanent) {
    const params2: Lasting<SigParam[]> = params.value;
    if (params2.some(x => x.ty === TYPE_ID_BLANK)) {
      return { kind: ListKind.Own, value: exactCopy(params2) };
    }
  }
  return params;
}

/** `storedParams` is the stored result of `sigParams(sig)`. */
function cachedSigParams(self: Checker, sig: SigId, storedParams: Lasting<SigParam[]>): List<SigParam> {
  "use inline";
  self.recentSigParams[sig % RECENT_SIGS] = [sig, storedParams];
  return { kind: ListKind.Permanent, value: storedParams };
}

/** `sigParamsWithFirst` for a signature that wasn't queried recently. */
function lookUpSigParams(self: Checker, sig: SigId, count: usize): List<SigParam> {
  const sig2 = checkerTypes(self).sig(sig);
  let file: u32;
  let func: u32;
  let mapper: u32;
  switch (sig2.kind) {
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      return sigParamsWithFirst(self, inner, count);
    }
    case SigDataKind.Synth: {
      const params = sig2.value.params;
      return cachedSigParams(self, sig, params);
    }
    case SigDataKind.DefaultConstruct: {
      // Nothing is cached for these.
      const base = defaultConstructBaseSig(self, sig);
      if (base !== null) return sigParamsWithFirst(self, base, count);
      return listDefault<SigParam>();
    }
    case SigDataKind.Decl: {
      const { file: file2, func: func2, mapper: mapper2 } = sig2;
      file = file2;
      func = func2;
      mapper = mapper2;
      break;
    }
    case SigDataKind.Construct: {
      const { file: file2, func: func2, mapper: mapper2 } = sig2;
      file = file2;
      func = func2;
      mapper = mapper2;
      break;
    }
  }
  const cached = self.p.sigParams.get(self.task, sig);
  if (cached !== null) return cachedSigParams(self, sig, cached);
  return sigParamsOnCacheMiss(self, sig, count, [file, func, mapper]);
}

/**
 * `getSignatureFromDeclaration`: "Include parameter symbol instead of property symbol in the
 * signature". `param.Symbol()` of a parameter property is the property, so `resolveName` looks
 * its name up from `param`, in the locals of the constructor `func`. That finds the first
 * parameter of that name. Returns the declaration of the symbol in the signature.
 */
function declarationOfParameterSymbol(self: Checker, file: FileId, func: FnId, param: ParamId): ParamId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if ((hir.params[param].flags & FLAGS_PARAMETER_PROPERTY) !== 0 && hir.fns[func].kind === FnKind.Constructor) {
    const kind = hir.pats[hir.params[param].pat].kind;
    if (kind.kind === PatKindTag.Ident) {
      const name = kind.value;
      const locals = bound.scopes[bound.fns[func].scope].locals;
      const resolved = bound.lookup(locals, name);
      if (resolved !== null) {
        const boundResolved = bound.symbol(resolved);
        const at = boundResolved.valueDeclaration;
        const decl = at < boundResolved.decls.length ? boundResolved.decls[at] : null;
        if (decl !== null && decl.kind === DeclKind.Param) {
          const pat = decl.value;
          const item = bound.patParent[pat];
          if (item.kind === PatParentKind.Param) return item.value;
        }
      }
    }
  }
  return param;
}

/** For `target`, see `instantiatedTarget`. */
function sigParamsOfDeclaration(
  self: Checker,
  hir: Pinned<FileInInArena>,
  file: FileId,
  func: FnId,
  mapper: MapperId,
  target: SigId | null,
  read: Read,
  out: Pinned<Vec<SigParam>>,
): void {
  "use noinline";
  const len = hir.fns[func].params.len;
  if (len === 0) return;
  out.reserve(read.kind === ReadKind.First ? len : 1);
  const start = self.declaredParameters.get([file, func]);
  const cached = start !== null ? subarray(self.rowsOfDeclaredParameters.room, start, start + len) : null;
  let actual: usize | null = null;
  let isUntypedInJs: boolean = false;
  if (cached === null) {
    // `getImmediatelyInvokedFunctionExpression`: the argument count of the call of an
    // immediately invoked function expression.
    const call = checkerBound(self, file).getImmediatelyInvokedFunctionExpression(hir, func);
    actual = call !== null ? hir.calls[call].args.len : null;
    // `getMinArgumentCount`: it has no minimum argument count.
    isUntypedInJs = isUntypedSignatureInJsFile(self, file, func);
  }
  const mapsThisOnly = checkerMapsThisOnly(self, mapper);
  // All of them, unless they're cached, or only one is read and there's no target.
  const declared = pinned(new Vec<SigParam>(192));
  let canCache = cached === null;
  for (let i = 0; i < len; i++) {
    if (!readHas(read, i) && target === null) {
      canCache = false;
      continue;
    }
    let parameter: SigParam;
    if (cached !== null) {
      parameter = cached[i];
    } else {
      const it = declaredParameter(self, file, func, i, actual, isUntypedInJs);
      canCache = canCache && isDeclaredParameterSettled(self, it);
      declared.push(it);
      parameter = it;
    }
    if (readHas(read, i)) {
      const isAsked = readAsksFor(read, i);
      const ty = instantiateParameter(self, parameter, mapper, mapsThisOnly, isAsked);
      out.push(new SigParam(parameter.name, ty, parameter.optional, parameter.rest, parameter.isRequiredRest, parameter.declaration));
    }
  }
  if (canCache) {
    self.declaredParameters.insert([file, func], self.rowsOfDeclaredParameters.length);
    self.rowsOfDeclaredParameters.add(declared.all());
  }
  if (target !== null) {
    const declared2 = cached !== null ? cached : declared.all();
    keepClosedTypesOfTarget(self, target, declared2, read, out.all());
  }
}

/**
 * True if `declaredParameter` computes nothing and returns `parameter` for the rest of the task. That requires a
 * name and a type annotation, and that the type is stored and no evaluation in progress will replace it.
 */
function isDeclaredParameterSettled(self: Checker, parameter: SigParam): boolean {
  const parameterDeclaration = parameter.declaration;
  if (parameterDeclaration === null) return false;
  const [file, p] = parameterDeclaration;
  const declaration = checkerHir(self, file).params[p];
  const q: Query = { kind: QueryKind.Pat, first: file, second: declaration.pat };
  return (
    !atomIsNone(parameter.name) &&
    typeNodeIdIsSome(declaration.ty) &&
    self.p.patTypes.get(self.task, [file, declaration.pat]) !== null &&
    !isInFlight(self, q)
  );
}

/** `m.MapsThisOnly()` */
export function checkerMapsThisOnly(self: Checker, mapper: MapperId): boolean {
  const mapping = checkerTypes(self).mapping(mapper);
  if (mapping.length === 1) {
    const source = mapping[0][0];
    if (data(self, source).it.kind === TypeDataKind.ThisParam) return true;
  }
  return false;
}

/** The same request for one that has a default or a pattern for a name, and no type annotation. Returns the answer. */
function requestUndeclaredTypeOfParameter(self: Checker, sig: SigId, parameter: SigParam): TypeId | null {
  "use noinline";
  const parameterDeclaration: [FileId, ParamId] | null = parameter.declaration;
  if (parameterDeclaration === null) return null;
  const file = parameterDeclaration[0];
  const p = parameterDeclaration[1];
  const declaration = checkerHir(self, file).params[p];
  const hasDefault = exprIdIsSome(declaration.default_);
  if (!(hasDefault || atomIsNone(parameter.name)) || typeNodeIdIsSome(declaration.ty)) return null;
  const sig2 = checkerTypes(self).sig(sig);
  if (!(sig2.kind === SigDataKind.Decl || sig2.kind === SigDataKind.Construct)) {
    return null;
  }
  const mapper: MapperId = sig2.mapper;
  const requested = typeOfParam(self, file, p);
  if (requested === TYPE_ID_BLANK) return null;
  const declared = hasDefaultOrQuestionToken(declaration) ? check_Optional(self, requested) : requested;
  return instantiate(self, declared, mapper);
}

/**
 * Returns the parameter of `func` at `i` with its declared type. For `actual` and `isUntypedInJs`, see
 * `sigParamsOfDeclaration`.
 */
function declaredParameter(self: Checker, file: FileId, func: FnId, i: usize, actual: usize | null, isUntypedInJs: boolean): SigParam {
  const hir = checkerHir(self, file);
  const node = hir.fns[func].params.at(i);
  const param = hir.params[node];
  const kind = hir.pats[param.pat].kind;
  const name = kind.kind === PatKindTag.Ident ? kind.value : ATOM_NONE;
  // `paramSymbol.ValueDeclaration`
  const p = declarationOfParameterSymbol(self, file, func, node);
  const valueDeclaration = hir.params[p];
  // TypeScript resolves a parameter's type when there's an argument to check against it. The
  // one caller of an immediately invoked function expression has `actual` arguments.
  const hasArgument = actual !== null && i < actual;
  const early = !hasArgument ? beginEarlyParameter(self) : null;
  const declared = typeOfParam(self, file, p);
  if (early !== null) endEarlyParameter(self, early);
  // `isOptionalParameter`: it has no other caller, so a parameter that gets no argument
  // is optional.
  const isOmitted = actual !== null && i >= actual && typeNodeIdIsNone(param.ty) && (param.flags & FLAGS_REST) === 0;
  const isOptional = hasDefaultOrQuestionToken(param) || isOmitted;
  // `getTypeOfParameter`: for callers, an optional parameter also accepts `undefined`.
  const ty = hasDefaultOrQuestionToken(valueDeclaration) || isOmitted ? check_Optional(self, declared) : declared;
  const rest = (param.flags & FLAGS_REST) !== 0;
  return new SigParam(name, ty, isOptional || (isUntypedInJs && !rest), rest, /* isRequiredRest */ false, /* declaration */ [file, p]);
}

/**
 * `isThislessVariableLikeDeclaration`: if a mapper `mapsThisOnly`, `instantiateSymbol` returns the parameter `p`
 * unchanged, whatever its type is.
 */
export function isThislessParameter(self: Checker, file: FileId, p: ParamId): boolean {
  const hir = checkerHir(self, file);
  if (typeNodeIdIsSome(hir.params[p].ty)) return isThislessType(hir, hir.params[p].ty);
  return exprIdIsNone(hir.params[p].default_);
}

/**
 * Returns the type of `declared`, a result of `declaredParameter`, in a signature that has `mapper`.
 * `UNRESOLVED` if it isn't known and neither `isAsked` nor a rest parameter.
 */
function instantiateParameter(self: Checker, declared: SigParam, mapper: MapperId, mapsThisOnly: boolean, isAsked: boolean): TypeId {
  if (mapsThisOnly) {
    const declaration = declared.declaration;
    if (declaration !== null) {
      const [file, p] = declaration;
      if (isThislessParameter(self, file, p)) return declared.ty;
    }
  }
  if (isAsked || declared.rest) return instantiate(self, declared.ty, mapper);
  return instantiationIfKnown(self, declared.ty, mapper) ?? TYPE_ID_BLANK;
}

/**
 * True if `couldContainTypeVariables(instantiate(ty, mapper))` is known to hold without instantiating. False if
 * it doesn't hold, or if finding out takes the instantiation or more than `levels` levels of `ty`.
 */
function staysOpen(self: Checker, ty: TypeId, mapper: MapperId, levels: u32): boolean {
  const types = checkerTypes(self);
  switch (types.instantiationClass(ty)) {
    case InstantiationClass.Unchanged:
      return false;
    case InstantiationClass.TypeParameter:
      return couldContainTypeVariables(self, types.map(mapper, ty) ?? ty);
    default:
      if (levels === 0) return false;
      break;
  }
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Ref:
      if (tyData.it.args.kind === TypeArgumentsKind.Given) {
        const arguments_ = tyData.it.args.value;
        // The instantiation has the instantiated type arguments.
        return arguments_.some(x => staysOpen(self, x, mapper, (levels - 1) >>> 0));
      }
      break;
    case TypeDataKind.Fns: {
      const own = tyData.it.mapper;
      return types.mapping(own).some(x => staysOpen(self, x[1], mapper, (levels - 1) >>> 0));
    }
    case TypeDataKind.Anon: {
      const { origin, mapper: own } = tyData.it;
      if (origin.kind !== OriginKind.Mapped) return types.mapping(own).some(x => staysOpen(self, x[1], mapper, (levels - 1) >>> 0));
      break;
    }
    case TypeDataKind.Union: {
      const members = tyData.it.value;
      // Only `any` and `unknown` can remove a type variable or an object type from a union.
      const all = members;
      let found: boolean = true;
      for (const item of all) {
        const instantiationClass = types.instantiationClass(item);
        let holds: boolean;
        switch (instantiationClass) {
          case InstantiationClass.Unchanged:
            holds = true;
            break;
          case InstantiationClass.TypeParameter: {
            const actual = types.map(mapper, item) ?? item;
            holds = (checkerFlags(self, actual) & (ANY | UNKNOWN)) === 0;
            break;
          }
          default:
            holds = types.isPlainObject(item);
            break;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      return found && members.some(x => staysOpen(self, x, mapper, (levels - 1) >>> 0));
    }
  }
  return false;
}

/**
 * `instantiateSignatureEx` instantiates the parameters of `signature.target`, and `instantiateSymbol` returns one
 * of them unchanged if its type is resolved (`links.resolvedType != nil`) and can't contain type variables. For
 * any other it goes back to the declared parameter and combines the mappers, which is what `out` has.
 *
 * `hasCorrectArity` comes before `getSignatureInstantiation`, and `getMinArgumentCount` requests the type of a
 * rest parameter and of the required parameters, from the last one down to one that doesn't accept `void`.
 *
 * `declared` has all parameters, from `declaredParameter`. Only the types that decide are instantiated for
 * `target`.
 */
function keepClosedTypesOfTarget(self: Checker, target: SigId, declared: Lasting<SigParam[]>, read: Read, out: Lasting<SigParam[]>): void {
  const sig = checkerTypes(self).sig(target);
  if (!(sig.kind === SigDataKind.Decl || sig.kind === SigDataKind.Construct)) return;
  const mapper = sig.mapper;
  const mapsThisOnly = checkerMapsThisOnly(self, mapper);
  const required = minArgs(declared);
  let minCount: usize | null = null;
  for (let at = 0; at < out.length; at++) {
    const i: usize = read.kind === ReadKind.First ? at : read.value;
    // Every mapper leaves it unchanged, or this one leaves a type variable in it.
    if (
      checkerTypes(self).instantiationClass(declared[i].ty) === InstantiationClass.Unchanged ||
      staysOpen(self, declared[i].ty, mapper, 3)
    )
      continue;
    let rest = declared[i].rest;
    if (!rest) {
      const value = i >>> 0;
      rest = self.resolvedParameterTypes.has([target, value]);
    }
    let isResolved: boolean = rest;
    if (!isResolved && i < required) {
      if (minCount === null) {
        const targetParams = pinned(new Vec<SigParam>(192));
        targetParams.reserve(declared.length);
        for (let i2 = 0; i2 < declared.length; i2++) {
          const parameter = declared[i2];
          const x = parameter.rest || i2 + 1 === required;
          targetParams.push(
            new SigParam(
              parameter.name,
              x ? instantiateParameter(self, parameter, mapper, mapsThisOnly, true) : TYPE_ID_BLANK,
              parameter.optional,
              parameter.rest,
              parameter.isRequiredRest,
              parameter.declaration,
            ),
          );
        }
        minCount = minArgumentCountFor(self, target, targetParams.all());
      }
      isResolved = i + 1 >= minCount;
    }
    if (!isResolved) continue;
    const isAsked = readAsksFor(read, i);
    const open = instantiateParameter(self, declared[i], mapper, mapsThisOnly, isAsked);
    if (open !== out[at].ty && open !== TYPE_ID_BLANK && !couldContainTypeVariables(self, open)) out[at] = out[at].withTy(open);
  }
}

function sigParamsOnCacheMiss(self: Checker, sig: SigId, count: usize, given: [FileId, FnId, MapperId]): List<SigParam> {
  "use noinline";
  const file = given[0];
  const func = given[1];
  const mapper = given[2];
  const trees = treesOfAnyFile(self, file);
  const mayInfer = trees.bound.fns[func].mayInferParameterTypes;
  let count2: usize;
  let isCounted: boolean;
  if (count === TO_COUNT && mayInfer && hasTypeToRequest(self, file, func)) {
    count2 = 0;
    isCounted = true;
  } else if (count === TO_COUNT) {
    count2 = USIZE_MAX;
    isCounted = false;
  } else {
    count2 = count;
    isCounted = false;
  }
  if (count2 !== USIZE_MAX) {
    const finish = self.partialSigParams.find(sig);
    if (finish !== null) {
      const first = self.partialSigParams.rows.values.room[finish][0];
      const partial = self.partialSigParams.rows.values.room[finish][1];
      if (Math.min(count2, partial.length) <= first) {
        return { kind: ListKind.Permanent, value: partial };
      }
    }
  }
  const scope = beginScope(self);
  const target = instantiatedTarget(self, sig);
  const cutAround = self.cutParameters;
  self.cutParameters = 0;
  const isRequested = mayInfer && target === null && count2 !== USIZE_MAX && (isCounted || hasTypeToRequest(self, file, func));
  let params: Pinned<Vec<SigParam>>;
  if (isRequested) {
    params = requestedSigParams(self, file, func, mapper, count2);
  } else {
    const read: Read = { kind: ReadKind.First, value: count2 } as Read;
    params = new Vec<SigParam>();
    sigParamsOfDeclaration(self, trees.hir, file, func, mapper, target, read, params);
  }
  const old = self.cutParameters;
  self.cutParameters = cutAround;
  const isCut = old !== 0;
  const all = params.all();
  const first = positionFrom(0, all.length, i => all[i].ty === TYPE_ID_BLANK);
  const result = endScopeByCounters(self, scope);
  if (!(result instanceof ThrownTaskOpen) && first !== null && count2 !== USIZE_MAX && !isCut) {
    const partial = params.all();
    self.partialSigParams.insert(sig, [first, partial]);
    return { kind: ListKind.Permanent, value: partial };
  }
  if (!(result instanceof ThrownTaskOpen)) {
    const stored: Stored = result as u64;
    if (!isCut) {
      // Where such a type is requested it's requested before the list is, and a task that finds the list doesn't
      // request it. So the list waits for the type.
      const waits = mayInfer && self.task.writesImmediately() && hasUndeclaredType(self, params.all());
      const stored2: Stored = waits ? storedHeldBack(stored) : stored;
      const cached = self.p.sigParams.insertRef(self.task, sig, arenaBoxFrom_134(params), stored2);
      return cachedSigParams(self, sig, cached[1]);
    }
  }
  return { kind: ListKind.Own, value: params.all() };
}

/**
 * True if a parameter of `func` whose type isn't known has a default or a pattern for a name, and no type annotation, so that
 * finding its type may find a cycle. Also true if there's a rest parameter, whose type `getParameterCount` requests. False
 * for an immediately invoked function expression, see `sigParamsOfDeclaration`. Without a body, only a default counts.
 */
function hasTypeToRequest(checker: Checker, file: FileId, func: FnId): boolean {
  "use noinline";
  const hir = checkerHir(checker, file);
  const hasBody = hir.fns[func].body.kind !== FnBodyKind.None;
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    const param = hir.params[p];
    const mayNeedRequest =
      (hasBody && (param.flags & FLAGS_REST) !== 0) ||
      holdsFor(
        typeNodeIdIsNone(param.ty) &&
          (exprIdIsSome(param.default_) ||
            (hasBody &&
              holdsFor(
                hir.pats[param.pat].kind as PatKind,
                kind => !(kind.kind === PatKindTag.Ident || kind.kind === PatKindTag.Missing),
              ))),
        it => it,
      );
    if (mayNeedRequest && checker.p.patTypes.get(checker.task, [file, param.pat]) === null) {
      found = true;
      break;
    }
  }
  return found && checkerBound(checker, file).getImmediatelyInvokedFunctionExpression(hir, func) === null;
}

/** `getReturnTypeOfSignature` */
export function sigReturn(self: Checker, sig: SigId): TypeId {
  "use inline";
  const cached = cachedReturnType(self, sig);
  if (cached !== null) return cached;
  return deriveAndCacheReturnType(self, sig);
}

export function deriveReturnType(self: Checker, sig: SigId): TypeId {
  const sig2 = checkerTypes(self).sig(sig);
  let class_: Sym;
  let mapper: MapperId;
  switch (sig2.kind) {
    case SigDataKind.Synth: {
      if (sig2.value.ret === TYPE_ID_BLANK) {
        const of = sig2.value.of;
        const isUnion = sig2.value.isUnion;
        const typeParams = sig2.value.typeParams;
        if (of.length > 1) {
          // `case sig.composite != nil`
          return resolveReturnType(self, sig, c => {
            const asBefore = returnTypeOfGrownSignature(c, sig);
            if (asBefore !== null) return asBefore;
            const returns = mappedList<SigId, u32>(of, item => sigReturn(c, item));
            const combined = isUnion ? unionReduced(c, returns.all()) : intersection(c, returns.all());
            // `sig.mapper`, the `paramMapper` of `combineUnionOrIntersectionMemberSignatures`:
            // the type parameters of each later signature become those of the first. Applied
            // after the union is reduced, so `Promise<A> | PromiseLike<B>` stays two types.
            const pairs = pinned(new Vec<[u32, u32]>());
            for (const member of of) {
              const own = sigTypeParams(c, member);
              if (
                listDeref<TypeId>(own).length !== 0 &&
                typeParams.length !== 0 &&
                !isSameList<u32>(listDeref<TypeId>(own), typeParams, (x, y) => x === y)
              ) {
                const all = listDeref<TypeId>(own);
                const count = Math.min(all.length, typeParams.length);
                for (let i = 0; i < count; i++) pairs.push([all[i], typeParams[i]]);
              }
            }
            if (pairs.length === 0) return combined;
            const mapper = checkerTypes(c).mapper(pairs);
            return instantiate(c, combined, mapper);
          });
        }
      }
      const ret = sig2.value.ret;
      return ret;
    }
    case SigDataKind.WithReturn: {
      if (sig2.ret === TYPE_ID_BLANK) {
        const of = sig2.sig;
        if (isOptionalCallSignatureOf(self, of)) return resolveReturnType(self, sig, c => returnTypeOfOptionalCallSignature(c, of));
      }
      const ret = sig2.ret;
      return ret;
    }
    case SigDataKind.Decl: {
      const { file, func, mapper } = sig2;
      if (isInstantiating(self, mapper)) {
        // `getOptionalCallSignature`: the clone has no `resolvedReturnType`.
        // `case sig.target != nil`
        return resolveReturnType(self, sig, c => {
          const declared = returnTypeOfFn(c, file, func);
          return instantiateResultOfSig(c, declared, file, func, mapper);
        });
      }
      const { file: file2, func: func2, mapper: mapper2 } = sig2;
      const declared = returnTypeOfFn(self, file2, func2);
      return instantiateResultOfSig(self, declared, file2, func2, mapper2);
    }
    case SigDataKind.Construct: {
      const { class_: class2, mapper: mapper2 } = sig2;
      class_ = class2;
      mapper = mapper2;
      break;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_: class2, mapper: mapper2 } = sig2;
      class_ = class2;
      mapper = mapper2;
      break;
    }
  }
  const declared = declaredType(self, class_);
  return instantiate(self, declared, mapper);
}

/** True if `paramTypeAskedAt` requests the type of one of `params`. */
function hasUndeclaredType(self: Checker, params: Lasting<SigParam[]>): boolean {
  "use inline";
  return params.some(x => (x.optional || atomIsNone(x.name)) && isTypeUndeclared(self, x));
}

/** The same for a caller that has a list of its own. */
export function requestsEachParameter(self: Checker, params: Lasting<SigParam[]>): boolean {
  "use cold";
  return hasUndeclaredType(self, params);
}

function isTypeUndeclared(self: Checker, param: SigParam): boolean {
  "use noinline";
  const paramDeclaration: [FileId, ParamId] | null = param.declaration;
  if (paramDeclaration === null) return false;
  const declaration = checkerHir(self, paramDeclaration[0]).params[paramDeclaration[1]];
  return typeNodeIdIsNone(declaration.ty) && (exprIdIsSome(declaration.default_) || atomIsNone(param.name));
}

/**
 * True if `links.resolvedType` of the parameter at `index` is nil after it has been requested, so that the next request may
 * find another type.
 */
export function isTypeOfParameterUnassigned(self: Checker, params: Lasting<SigParam[]>, index: usize): boolean {
  "use cold";
  const fileId: [FileId, ParamId] | null = index < params.length ? params[index].declaration : null;
  if (fileId === null) return false;
  const file = fileId[0];
  const p = fileId[1];
  const declaration = checkerHir(self, file).params[p];
  if (typeNodeIdIsSome(declaration.ty) || !hasUndeclaredType(self, params)) return false;
  if (atomIsNone(params[index].name)) return !isParameterSymbolResolved(self, file, p);
  return exprIdIsSome(declaration.default_) && self.p.patTypes.get(self.task, [file, declaration.pat]) === null;
}

/**
 * `sigParamsOfDeclaration` for such a function and a caller that requests the types of the first `count` parameters.
 * TypeScript requests the type of a parameter where an argument is checked against it, or where `getMinArgumentCount` needs
 * it. Which cycle is found depends on that.
 */
function requestedSigParams(self: Checker, file: FileId, func: FnId, mapper: MapperId, count: usize): Vec<SigParam> {
  "use cold";
  const hir = checkerHir(self, file);
  const len = hir.fns[func].params.len;
  const out = pinned(roomy<SigParam>(len));
  const isUntypedInJs = isUntypedSignatureInJsFile(self, file, func);
  const mapsThisOnly = checkerMapsThisOnly(self, mapper);
  for (let i = 0; i < len; i++) {
    const parameter: SigParam | null = requestedParameter(self, file, func, i, count, isUntypedInJs);
    let parameter2: SigParam;
    if (parameter !== null) {
      parameter2 = parameter;
    } else {
      const read: Read = { kind: ReadKind.Only, value: i } as Read;
      const mapper = MAPPER_ID_IDENTITY as u32;
      const only = pinned(new Vec<SigParam>(64));
      sigParamsOfDeclaration(self, hir, file, func, mapper, null, read, only);
      parameter2 = only.room[0];
    }
    const ty = instantiateParameter(self, parameter2, mapper, mapsThisOnly, i < count);
    out.push(new SigParam(parameter2.name, ty, parameter2.optional, parameter2.rest, parameter2.isRequiredRest, parameter2.declaration));
  }
  return out.moved();
}

/**
 * The return type of a signature that combines one signature more than another (`grownSignatures`), none with type
 * parameters, if the one more returns what one of the others returns: the same types are united and reduced.
 */
function returnTypeOfGrownSignature(self: Checker, sig: SigId): TypeId | null {
  const finish = self.grownSignatures.lookUp(sig);
  if (finish === undefined) return null;
  const [soFar, added] = finish;
  const soFar2 = self.p.resolvedReturnTypes.get(self.task, soFar);
  if (soFar2 === null) return null;
  const added2 = sigReturn(self, added);
  return check_Parts(self, soFar2).includes(added2) ? soFar2 : null;
}

/**
 * True if `WithReturn { sig: of, ret: UNRESOLVED }` is the clone that
 * `optionalCallSignature` creates, which is always of a call signature. With a construct
 * signature it's a mixin's signature whose return type was rejected, and it stays unresolved.
 */
export function isOptionalCallSignatureOf(self: Checker, of: SigId): boolean {
  const sig = checkerTypes(self).sig(of);
  if (sig.kind === SigDataKind.Decl) {
    const { file, func } = sig;
    const kind = checkerHir(self, file).fns[func].kind;
    if (!(kind === FnKind.Constructor || kind === FnKind.ConstructSignature || kind === FnKind.ConstructorType)) return true;
  }
  return false;
}

/**
 * `getOptionalCallSignature`: `cloneSignature(sig)`, which has `sig`'s declaration and no
 * `resolvedReturnType`, so `sigReturn` resolves it under its own entry. Only for the declared
 * signature or an instantiation of it. The clone of any other signature gets its return type
 * from `sig.target`, as `sig` does.
 */
export function optionalCallSignature(self: Checker, sig: SigId): SigId {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) {
    if (isOfDeclaredSignature(self, sig2.file, sig2.func, sig2.mapper)) {
      return checkerTypes(self).internSig({ kind: SigDataKind.WithReturn, sig, ret: TYPE_ID_BLANK });
    }
  }
  return sig;
}

/**
 * Returns the parameter of `func` at `i`, unless nothing has to be requested for its type, or it's known. The type of one at
 * `count` or later is `UNRESOLVED`, unless it's a rest parameter.
 */
function requestedParameter(self: Checker, file: FileId, func: FnId, i: usize, count: usize, isUntypedInJs: boolean): SigParam | null {
  const hir = checkerHir(self, file);
  const p = declarationOfParameterSymbol(self, file, func, hir.fns[func].params.at(i));
  const param = hir.params[p];
  const rest = (param.flags & FLAGS_REST) !== 0;
  const kind = hir.pats[param.pat].kind;
  const name = kind.kind === PatKindTag.Ident ? kind.value : ATOM_NONE;
  const hasDefault = exprIdIsSome(param.default_);
  const isOptional = hasDefaultOrQuestionToken(param);
  const isKnown = self.p.patTypes.get(self.task, [file, param.pat]) !== null;
  if (isKnown || (!rest && (typeNodeIdIsSome(param.ty) || (!hasDefault && !atomIsNone(name))))) return null;
  const x = rest || i < count;
  let ty: TypeId;
  if (x) {
    const declared = typeOfParam(self, file, p);
    if (isOptional) {
      ty = check_Optional(self, declared);
    } else {
      ty = declared;
    }
  } else {
    if (
      hasDefault &&
      hir.fns[func].body.kind !== FnBodyKind.None &&
      self.task.commits() &&
      !self.task.isTrustedAboutEveryCycle() &&
      !self.task.getWasDiscarded()
    ) {
      // Nothing requests it, but it may lead into a cycle that an earlier file enters. A task that finds it is
      // discarded. Without a body nothing checks the default, so only a request reports its errors.
      const cycles = self.cycles;
      const early: [u64, u64, usize] = beginEarlyParameter(self);
      typeOfParam(self, file, p);
      endEarlyParameter(self, early);
      if (self.cycles !== cycles) self.task.discard();
    }
    ty = TYPE_ID_BLANK;
  }
  return new SigParam(name, ty, isOptional || (isUntypedInJs && !rest), rest, /* isRequiredRest */ false, /* declaration */ [file, p]);
}

/**
 * True if the signature of `func` that has `mapper` is the declared one (`sig.target == nil`)
 * or an instantiation of it, that is, no outer type parameter is mapped to another type.
 */
function isOfDeclaredSignature(self: Checker, file: FileId, func: FnId, mapper: MapperId): boolean {
  const own = checkerHir(self, file).fns[func].typeParams;
  const mapping = checkerTypes(self).mapping(mapper);
  return mapping.every(x => {
    const from = x[0];
    return from === x[1] || isDeclaredAmong(self, from, file, own);
  });
}

/**
 * `getReturnTypeOfSignature` between `pushTypeResolution` and `popTypeResolution`, for the
 * clone of `of` that `getOptionalCallSignature` creates.
 */
function returnTypeOfOptionalCallSignature(self: Checker, of: SigId): TypeId {
  const sig = checkerTypes(self).sig(of);
  if (sig.kind === SigDataKind.Decl) {
    const { file, func, mapper } = sig;
    if (isOfDeclaredSignature(self, file, func, mapper)) {
      let declared: TypeId;
      if (isInstantiating(self, mapper)) {
        // `instantiateSignatureEx` of a candidate: `sig.target` is the clone of the
        // declared signature.
        const target = sigOfFn(self, file, func);
        const target2 = optionalCallSignature(self, target);
        declared = sigReturn(self, target2);
      } else {
        // `getReturnTypeFromAnnotation`, else `getReturnTypeFromBody` once more. The
        // declared signature, which may be in progress further down the stack, isn't
        // entered.
        declared = returnTypeOfFnUncached(self, file, func, 0);
      }
      return instantiateResultOfSig(self, declared, file, func, mapper);
    }
  }
  // The clone has `sig.target` and `sig.composite` of the original.
  return sigReturn(self, of);
}

/**
 * `getReturnTypeOfSignature` for a signature that isn't the declared signature of a
 * declaration: `sig.resolvedReturnType`, or the result of `resolve` between
 * `pushTypeResolution` and `popTypeResolution`.
 */
function resolveReturnType(self: Checker, sig: SigId, resolve: (a: Checker) => TypeId): TypeId {
  const resolved = self.p.resolvedReturnTypes.get(self.task, sig);
  if (resolved !== null) return resolved;
  const raw = check_Provisional(self, { kind: QueryKind.ReturnOfSignature, value: sig });
  if (raw !== null) return int(raw & 0xffffffffn);
  if (!enter(self, { kind: QueryKind.ReturnOfSignature, value: sig })) {
    if (self.foundCycle) return TYPE_ID_ERROR;
    return TYPE_ID_BLANK;
  }
  const ty = resolve(self);
  const left = leave(self, { kind: QueryKind.ReturnOfSignature, value: sig });
  if (self.leftACycle) {
    const stored = cycleResult(self);
    const decl = sigDecl(self, checkerTypes(self).sigOrigin(sig));
    if (decl !== null) {
      const [file, func] = decl;
      reportCircularReturnType(self, { kind: QueryKind.ReturnOfSignature, value: sig }, file, func);
    }
    // `sig.resolvedReturnType` is assigned only if it's nil.
    const i = self.signatureReturnTypesAssignedWithin.find(sig);
    const assigned: TypeId | null = i !== null ? self.signatureReturnTypesAssignedWithin.rows.remove(i) : null;
    const ty = assigned ?? TYPE_ID_ANY;
    return self.p.resolvedReturnTypes.insert(self.task, sig, ty, stored);
  }
  // `if sig.resolvedReturnType == nil`
  const resolved2 = self.p.resolvedReturnTypes.get(self.task, sig);
  if (resolved2 !== null) return resolved2;
  if (!(left instanceof ThrownTaskOpen)) {
    self.p.resolvedReturnTypes.insert(self.task, sig, ty, left);
  } else {
    // As `noteReturnTypeAssignedWithin` does.
    if (ty !== TYPE_ID_BLANK && isInFlight(self, { kind: QueryKind.ReturnOfSignature, value: sig }) && storedInCycle(self) !== null) {
      self.signatureReturnTypesAssignedWithin.findOrInsert(sig, ty);
    }
    cacheProvisionally(self, { kind: QueryKind.ReturnOfSignature, value: sig }, u64(ty));
  }
  return ty;
}

/**
 * True if `mapper` maps any type parameter to another type. A declared type or signature has
 * no mapper in tsgo. Here it has a mapper of identity pairs.
 */
export function isInstantiating(self: Checker, mapper: MapperId): boolean {
  "use inline";
  return checkerTypes(self)
    .mapping(mapper)
    .some(x => x[0] !== x[1]);
}

/** `getThisTypeOfSignature` */
export function sigThisType(self: Checker, sig: SigId): TypeId | null {
  "use inline";
  const thisParameter = sigThisParameter(self, sig);
  if (thisParameter === null) return null;
  return thisParameter[0];
}

/**
 * `signature.thisParameter`: its type and the signature that declares it. A context-sensitive
 * function without a `this` parameter takes its contextual signature's
 * (`assignContextualParameterTypes`: `createSymbolWithType(context.thisParameter, nil)`).
 */
export function sigThisParameter(self: Checker, sig: SigId): [TypeId, SigId] | null {
  const sig2 = checkerTypes(self).sig(sig);
  let file: u32;
  let func: u32;
  let mapper: u32;
  switch (sig2.kind) {
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      return sigThisParameter(self, inner);
    }
    case SigDataKind.Synth: {
      const this_ = sig2.value.this_;
      if (this_ === null) return null;
      return [this_, sig];
    }
    case SigDataKind.Decl: {
      const { file: file2, func: func2, mapper: mapper2 } = sig2;
      file = file2;
      func = func2;
      mapper = mapper2;
      break;
    }
    default:
      return null;
  }
  const declaration = treesOfAnyFile(self, file).hir.fns[func];
  if (paramIdIsSome(declaration.thisParam)) {
    const thisParameter = declaration.thisParam;
    const declared = typeOfThisParameter(self, file, func);
    if (checkerMapsThisOnly(self, mapper) && isThislessParameter(self, file, thisParameter)) return [declared, sig];
    const ty = instantiate(self, declared, mapper);
    // `instantiateSymbol(sig.thisParameter, m)`, as for the parameters.
    const target = instantiatedTarget(self, sig);
    if (target !== null) {
      const open = sigThisType(self, target);
      if (open !== null && open !== ty && !couldContainTypeVariables(self, open)) {
        if (self.resolvedParameterTypes.has([target, THIS_PARAMETER])) {
          return [open, sig];
        }
      }
    }
    return [ty, sig];
  }
  // `getSignatureFromDeclaration`: "If only one accessor includes a this-type annotation, the
  // other behaves as if it had the same type annotation"
  const kind = declaration.kind;
  const otherKind: FnKind | null = kind === FnKind.Getter ? FnKind.Setter : kind === FnKind.Setter ? FnKind.Getter : null;
  if (otherKind !== null) {
    const accessor = siblingAccessor(self, file, func, otherKind);
    if (accessor !== null) {
      const [of, other] = accessor;
      if (paramIdIsSome(checkerHir(self, of).fns[other].accessorThisParameter())) {
        const declared = typeOfThisParameter(self, of, other);
        const declaredBy = sigOfFn(self, of, other);
        return [instantiate(self, declared, mapper), declaredBy];
      }
    }
  }
  const owner = treesOfAnyFile(self, file).bound.fns[func].owner;
  const takesOneFromContext = owner.kind === FnOwnerKind.Expr && isContextSensitive(self, file, owner.value);
  // After type argument inference the contextual signature can be the function's own signature, or combine it
  // with others. `assignContextualParameterTypes` hasn't assigned its `thisParameter` yet.
  if (!takesOneFromContext || self.thisParametersInProgress.all().some(other => other[0] === file && other[1] === func)) return null;
  self.thisParametersInProgress.push([file, func]);
  const contextual = assignedContextualSignature(self, file, func);
  const this_: [TypeId, SigId] | null = contextual !== null ? sigThisParameter(self, contextual) : null;
  self.thisParametersInProgress.length > 0 ? self.thisParametersInProgress.pop() : null;
  if (this_ === null) return null;
  const this2 = this_[0];
  const declaredBy = this_[1];
  return [instantiate(self, this2, mapper), declaredBy];
}

/** `getTypePredicateOfSignature` */
export function sigPredicate(self: Checker, sig: SigId): Predicate | null {
  "use inline";
  const cached = cachedTypePredicate(self, sig);
  if (cached !== undefined) return cached;
  return deriveAndCacheTypePredicate(self, sig);
}

export function deriveTypePredicate(self: Checker, sig: SigId): Predicate | null {
  const sig2 = checkerTypes(self).sig(sig);
  let file: u32;
  let func: u32;
  let mapper: u32;
  switch (sig2.kind) {
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      return sigPredicate(self, inner);
    }
    case SigDataKind.Synth: {
      const of = sig2.value.of;
      const isUnion = sig2.value.isUnion;
      if (of.length === 0) return null;
      if (of.length === 1) {
        const sig = of[0];
        // `cloneSignature`, `instantiateSignatureEx`: the declaration, the target and
        // the mapper are those of the signature it was made from.
        return sigPredicate(self, sig);
      }
      return unionOrIntersectionTypePredicate(self, of, isUnion);
    }
    case SigDataKind.Decl: {
      const { file: file2, func: func2, mapper: mapper2 } = sig2;
      file = file2;
      func = func2;
      mapper = mapper2;
      break;
    }
    default:
      return null;
  }
  const hir = treesOfAnyFile(self, file).hir;
  const f = hir.fns[func];
  if (typeNodeIdIsNone(f.ret)) {
    const inferredPredicate = self.inferredPredicate(file, func);
    if (inferredPredicate !== null) {
      let p = inferredPredicate;
      const t = p.ty;
      const next = t !== null ? instantiateResultOfSig(self, t, file, func, mapper) : null;
      p = p.withTy(next);
      return p;
    }
    return null;
  }
  const kind = hir.types[f.ret].kind;
  if (kind.kind !== TypeNodeKindTag.Predicate) return null;
  const { param, ty, asserts } = kind;
  // `IsTypePredicateNode(typeNode)`: a `ParenthesizedType`, which has no node, isn't one. The
  // type of a `@returns` tag comes before the function.
  const node = f.ret;
  const spans = checkerSpans(self, file);
  const pos = spans.typePos(node);
  let at = pos;
  const next = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(spans.text, at);
      if (end === 0 || end <= 0) return null;
      at = end - 1;
      const c = spans.text[at];
      if (c === ch("(")) return at;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  const node2 = f.ret;
  const fileSpans = checkerSpans(self, file);
  const fileSpansPos = fileSpans.typePos(node2);
  let at2: usize = fileSpansPos;
  const next2 = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(fileSpans.text, at2);
      if (end === 0 || end <= 0) return null;
      at2 = end - 1;
      const c = fileSpans.text[at2];
      if (c === ch("(")) return at2;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  let found: usize | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    found = item;
    break;
  }
  if (found !== null) return null;
  let index: usize | null;
  let name: u32;
  if (param === KNOWN_this) {
    index = null;
    name = atomEmpty;
  } else {
    const from = f.params.start;
    const end = (f.params.start + f.params.len) >>> 0;
    let index2: usize | null = null;
    let count = 0;
    for (let i = from; i < end; i++) {
      const p = paramIdFrom(i);
      const kind = hir.pats[hir.params[p].pat].kind;
      if (kind.kind === PatKindTag.Ident && kind.value === param) {
        index2 = count;
        break;
      }
      count++;
    }
    index = index2 ?? PREDICATE_NO_PARAMETER;
    name = param;
  }
  let ty2: TypeId | null;
  if (typeNodeIdIsSome(ty)) {
    const declared = typeFromNode(self, file, ty);
    ty2 = instantiateResultOfSig(self, declared, file, func, mapper);
  } else {
    ty2 = null;
  }
  return new Predicate(/* param */ index, name, ty2, asserts);
}

function hasDefaultOrQuestionToken(param: Param): boolean {
  "use inline";
  return (param.flags & FLAGS_OPTIONAL) !== 0 || exprIdIsSome(param.default_);
}

/** `getUnionOrIntersectionTypePredicate` */
function unionOrIntersectionTypePredicate(self: Checker, sigs: Lasting<SigId[]>, isUnion: boolean): Predicate | null {
  let last: Predicate | null = null;
  const types = pinned(roomy<u32>(sigs.length));
  for (const sig of sigs) {
    const predicate = sigPredicate(self, sig);
    if (predicate !== null) {
      // All predicates must have the same target, and assertion predicates aren't
      // combined.
      const differs = last !== null && last.param !== predicate.param;
      if (predicate.asserts || differs) return null;
      const ty = predicate.ty;
      if (ty === null) return null;
      types.push(ty);
      last = predicate as Predicate | null;
    } else {
      // In a union, a signature that returns `false` is skipped.
      if (!isUnion) return null;
      const sigReturn2 = sigReturn(self, sig);
      if (!(sigReturn2 === TYPE_ID_FALSE || sigReturn2 === TYPE_ID_FRESH_FALSE)) return null;
    }
  }
  if (last === null) return null;
  const ty = isUnion ? checkerUnion(self, types.all()) : intersection(self, types.all());
  return new Predicate(last.param, last.name, ty, last.asserts);
}

export function minArgs(params: Lasting<SigParam[]>): usize {
  "use inline";
  const x = lastPositionFrom(0, params.length, i => {
    const p = params[i];
    return !p.optional && (!p.rest || p.isRequiredRest);
  });
  return x !== null ? x + 1 : 0;
}

/**
 * `getTypeOfParameter`, and `getTypeOfSymbol` of a rest parameter. `sigParams` has computed
 * the type, but hasn't requested the type of a symbol that `isResolvedOnRequest`.
 */
export function getTypeOfParameter(self: Checker, parameter: SigParam): TypeId {
  "use inline";
  if (atomIsNone(parameter.name)) {
    const declaration = parameter.declaration;
    if (declaration !== null) {
      const [file, p] = declaration;
      resolveParameterSymbolOnRequest(self, file, p);
    }
  }
  return parameter.ty;
}

/**
 * `tryGetTypeAtPosition`: the parameter type for the argument at `index`, indexing into the
 * rest parameter if `index` reaches it.
 */
export function paramTypeAt(self: Checker, params: Lasting<SigParam[]>, index: usize): TypeId | null {
  "use inline";
  if (index < params.length) {
    const param = params[index];
    if (!param.rest && !atomIsNone(param.name)) return param.ty;
  }
  return paramTypeAtSlow(self, params, index);
}

function paramTypeAtSlow(self: Checker, params: Lasting<SigParam[]>, index: usize): TypeId | null {
  if (!(params.length > 0)) return null;
  const last = params[params.length - 1];
  if (index < params.length - bitOf(last.rest)) return getTypeOfParameter(self, params[index]);
  if (!last.rest) return null;
  const rest = getTypeOfParameter(self, last);
  const offset = index - (params.length - 1);
  // There's no parameter past the end of a tuple of fixed length.
  const restData = data(self, rest);
  if (restData.it.kind === TypeDataKind.Tuple) {
    const flags = restData.it.flags;
    if (offset >= flags.length && !flags.some(x => !x.and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n)))) return null;
  }
  return restElementType(self, rest, offset);
}

/** The type references without type arguments and the type queries in `node`, in source order. */
function collectNamesOfTypes(hir: Pinned<FileInInArena>, node: Node, out: Pinned<Vec<TypeNodeId>>): void {
  const data = hir.data(node);
  if (data.kind === NodeDataKind.Type) {
    const t = data.value;
    const kind = hir.types[t].kind;
    if (kind.kind === TypeNodeKindTag.Ref) {
      if (kind.args.isEmpty()) {
        out.push(t);
        return;
      }
    }
    if (kind.kind === TypeNodeKindTag.Typeof) out.push(t);
  }
  hir.forEachChild(node, (child: Node): boolean => {
    collectNamesOfTypes(hir, child, out);
    return false;
  });
}

/**
 * `getIndexedAccessType(rest, getNumberLiteralType(offset))` for the type `rest` of a rest
 * parameter. FOR SPEED: an array or a tuple isn't searched for a property named `offset`,
 * unless an array can have one that isn't an element.
 */
function restElementType(self: Checker, rest: TypeId, offset: usize): TypeId {
  const hasElementsOnly = !self.files.arraysHaveNumericMembers;
  if (hasElementsOnly) {
    const element = arrayElement(self, rest);
    if (element !== null) return element;
  }
  const it = data(self, rest).it;
  if (it.kind === TypeDataKind.Tuple) {
    const flags = it.flags;
    if (hasElementsOnly) {
      const elems = typeArguments(self, rest);
      if (offset < elems.length) {
        const e = elems[offset];
        const to = offset + 1;
        if (!anyFrom(0, to, i => !flags[i].and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n)))) {
          if (flags[offset].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)) return optionalProperty(self, e);
          return e;
        }
      }
      const first = positionFrom(0, flags.length, i => !flags[i].and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n)));
      if (first !== null) {
        // `shouldDeferIndexedAccessType`: in a tuple with a variadic `...T`, only
        // indexes within the fixed elements at either end can be resolved.
        let count = 0;
        for (let i = flags.length - 1; i >= 0; i--) {
          if (!flags[i].and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n))) break;
          count++;
        }
        if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) && offset >= first + count) {
          const index = numberLiteral(self, offset, false);
          return indexedAccess(self, rest, index);
        }
        // `getRestTypeOfTupleType`: from the first variable-length element on, the
        // type is the union of the remaining elements.
        return tupleElementUnion(self, subarray(elems, first), subarray(flags, first));
      }
      return TYPE_ID_BLANK;
    }
  }
  if (isAny(self, rest)) return rest;
  const index = numberLiteral(self, offset, false);
  return indexedAccess(self, rest, index);
}
