"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripSuffix, twoBytes } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  endsWithText,
  isAsciiBlank,
  isAsciiDigit,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { divCeil } from "../../../rust/integers.ts";
import { anyFrom, at4, positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records, recordsOf, recordsOver, roomyRecords } from "../../../rust/records.ts";
import { Vec, isSameList, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, floatOf, int, latin1, letters, subarray } from "dough";
import {
  Element,
  EndOfChain,
  ExportsOfSymbolKind,
  GET_INDEX_TYPE_EX_TABLE,
  ListFormat,
  Meaning,
  Writer,
  baseTypeVariableOfClass,
  checkerFlagsOf,
  checkerUnion,
  checkerWidened,
  commentsText,
  compareSymbolsOfChain,
  containsUndefined,
  exportOfSymbol,
  exportsOfSymbol,
  filter,
  getGlobalTypeAliasSymbol,
  importTypeSpecifierAndMode,
  isExternalModuleSymbol,
  isSameReference,
  isSymbolAccessibleAt,
  isTriviallySerializableComputedNameAt,
  isTypeSymbolAccessibleAt,
  lookupSymbolChainAt,
  moduleClone,
  posBefore,
  positionInProgramOrder,
  specifierForModuleSymbol,
  symbolChainEx,
  typeOfExpr,
  typeOfParam,
  typeOfPat,
} from "../../ahead.ts";
import { itoa, usizeDigitCount, vecWriterWriteStr } from "../../bun-core/fmt.ts";
import { replaceOwned } from "../../bun-core/index.ts";
import { Cursor, NewCodePointIterator, contains, containsChar, indexOfAny, split } from "../../bun-core/string/immutable.ts";
import { OfEnclosingAndMaybeU32AndU32AndU32 } from "../../common/manuals.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { repeat } from "../../model/alloc/slice.ts";
import { type ControlFlow, ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  ATOM_NONE,
  AsyncIterable,
  AsyncIterableIterator,
  IterableIterator,
  KNOWN_Iterable,
  KNOWN_default,
  NoInfer,
  PRIVATE_NAME_PREFIX,
  ReadonlyArray,
  type SemaAtom,
  SymbolConstructor,
  ThrownAtomAtom,
  anonymous_function,
  assignment_declaration,
  atomIsNone,
  atomIsSome,
  call_signature,
  computed,
  construct_signature,
  constructor_declaration,
  empty,
  export_equals,
  index_signature,
  missing,
  numberToString,
  object_literal,
  type_literal,
} from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  ParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  assignmentDeclarationKind,
  declCmp,
  definePropertyCall,
  getValueOfDecl,
  scopeIdIsNone,
  scopeIdIsSome,
  stringLiteralText,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { ERROR_TYPE_TEXT } from "../standalone/type-writer.ts";
import { aliasOfType, checkerOrigin, storedAlias } from "./alias.ts";
import { cachedResolvedSignature, isContextSensitive, isRenamedTypeParam, renamedTypeParam, typeParamName } from "./call.ts";
import { takesContext } from "./context.ts";
import {
  allTypeParamsOfSymbol,
  checkerMapsThisOnly,
  constraintOfTypeParam,
  declaredTypeOfTypeParameter,
  defaultConstructBaseSig,
  defaultOfTypeParam,
  enumTypeOfMember,
  fullSignature,
  inferredTypeParamConstraint,
  isInstantiating,
  isThislessParameter,
  localTypeParamsOfSymbol,
  outerTypeParamsOfSymbol,
  sigDecl,
  sigOfDeclaration,
  sigOfFn,
  sigPredicate,
  sigReturn,
  sigThisParameter,
  sigTypeParams,
  typeFromNode,
  typeParamDecl,
} from "./decl.ts";
import { ENCLOSING_NONE, Enclosing, enclosingScopeOfDeclaration, enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import { filesStartOfDeclaration, operatorText, startInsideParentheses } from "./errors.ts";
import { firstDeclarationOfLiteralMember, firstDeclarationPosOfLiteralProperty, typeParameterMergedWithMember } from "./errors-access.ts";
import { isOptionalParameter } from "./errors-isolated-declarations.ts";
import { atomText, sourceText } from "./explain.ts";
import { tupleElementLabelFromBindingElement } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  checkerBound,
  checkerHir,
  checkerIsBoolean,
  checkerTypes,
  data,
  globalTypeOfArity,
  globalTypeSymbol,
  indexComponents,
  isAnonymousObjectType,
  isErrorType,
  isObjectType,
  isStackLow,
  isStackLowForPrinting,
  isStringLike,
  isUnion,
  noteElidedForLackOfStack,
  optional as check_Optional,
  parts,
  regular,
  removeMissingType,
  stackInUse,
  typeParam,
  widenLiteral,
} from "./index.ts";
import { adoptedTypeParams, mentions } from "./infer.ts";
import { compose, instantiate, instantiateSig, mapperFrom, stepsOfSigMapper } from "./instantiate.ts";
import { declarationsOfMember } from "./late-bound.ts";
import {
  collectInferParams,
  homomorphicTypeVariable,
  isGeneric,
  keyOfAssignmentDeclaration,
  keyTypeOfName,
  mappedDecl,
  mappedModifiersSource,
  prependTypeMapping,
} from "./mapped.ts";
import {
  SerializeTypeOptions,
  noteUseOfTrackedName,
  printerEnclosingDeclarationOfPropertyName,
  printerReuseComputedPropertyName,
  printerReuseTypeNode,
  printerSerializeTypeForDeclaration,
  printerSerializeTypeOfParameter,
  printerSerializeTypeOfProperty,
  printerSerializeTypeOfThisParameter,
  printerTextOfNumberLiteral,
  printerTryReuseReturnTypeOfSignature,
  printerTryReuseTypeNode,
  printerValueDeclarationOfProperty,
  printerVisitTypeParameterDeclaration,
} from "./print-node-reuse.ts";
import {
  condOrigin,
  condPiece,
  hasNonCircularBaseConstraint,
  isAbstractSignature,
  isAssignable,
  isIdentical,
  isTypeParam,
  mappedKeys,
  mappedNameType,
  mappedOrigin,
  mappedTemplate,
  mappedTypeParam,
} from "./relate.ts";
import { spanOfToken } from "./related.ts";
import {
  checkerMembers,
  declarationsOfProperty,
  isNumericName,
  isPrototypeOfClass,
  isReadonlySymbol,
  memberName,
  membersOfSymbol,
  nameOfIndexComponent,
  propRef,
  reduced,
  signatures as shapeSignatures,
  symbolOfMember,
  typeArguments,
  typeOfIndexComponent,
  typeOfProp,
  typeOfProperty,
  valueDeclarationOfProp,
  writeTypeOfProp,
  writtenName,
} from "./shape.ts";
import { MAX_SERIALIZATION_LEVEL, discardTaskUnlessFirst } from "./sink.ts";
import {
  checkerSpans,
  endInsideParentheses,
  endOfExpr,
  endOfNameAt,
  endOfNode,
  endOfPat,
  endOfPatElem,
  endOfPatProp,
  getLeadingCommentRanges,
  skipTriviaBack,
  skipTriviaFrom,
  startOfErrorRange,
  templateText,
} from "./spans.ts";
import { lengthOfLateBoundName } from "./symbol-ids.ts";
import {
  BinOp,
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_CONST,
  FLAGS_DEFINITE,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  type FnId,
  FnKind,
  type IdList,
  MappedModifier,
  type MemberId,
  MemberKind,
  ModuleNameKind,
  NameKind,
  type ParamId,
  type PatId,
  PatKindTag,
  type PatPropId,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  arenaFewMapGet,
  exprIdFrom,
  exprIdIsSome,
  fileInBranches,
  fileInJsdocCommentOfMember,
  fileInNamePos,
  fileInTemplateOf,
  fileInTypeArgsOfImportCall,
  firstIdentifier,
  fnIdIsSome,
  getValueOfPropKey,
  isEntityNameExpression,
  isParenthesized,
  isPrivateNameAt,
  isPropertyAccessEntityNameExpression,
  isStringOrNumericLiteralLikeInParentheses,
  listAtIsEmpty,
  nonNullEndsIn,
  paramIdFrom,
  paramIdIsSome,
  parenthesesAround,
  patElemIdFrom,
  patIdIsNone,
  patIdIsSome,
  patPropIdFrom,
  stmtIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_NONE,
  type Node as SemaNodeNode,
  NodeDataKind,
  Part,
  declToNode,
  exprIdToNode,
  memberIdToNode,
  nodeIsSome,
  nodeWith,
  paramIdToNode,
  patIdToNode,
  patPropIdToNode,
  propIdToNode,
  typeParamIdToNode,
} from "../node.ts";
import { type FileId, Sym } from "../program.ts";
import { displayedPath, removeFileExtension } from "../resolve.ts";
import {
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  type IndexComponent,
  IndexComponentKind,
  type IndexInfo,
  InstantiationExpressionKind,
  Intrinsic,
  MAPPER_ID_IDENTITY,
  type MapperId,
  type Marker,
  MarkerKind,
  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES,
  OBJECT_FLAGS_HAS_REVERSE_MAPPED,
  type ObjectLiteralCheck,
  ObjectLiteralCheckKind,
  type Origin,
  OriginKind,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_DECLARED_IN_LITERAL,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_REGULAR,
  PROP_FLAGS_WIDEN,
  type Prop,
  PropSourceKind,
  SigDataKind,
  type SigId,
  StringMappingKind,
  TYPE_ID_ANY,
  TYPE_ID_BOOLEAN,
  TYPE_ID_ERROR,
  TYPE_ID_NEVER,
  TYPE_ID_NULL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
  UnionOriginKind,
  type UniqueSymbolDeclaration,
  UniqueSymbolDeclarationKind,
  elemFlagsLabel,
  equalsOrigin,
  typeIdIsNull,
  typeIdIsUndefined,
} from "../types.ts";
import { listDeref, listIntoVec, sharedSortBy } from "../util.ts";
import { isIdentifierText } from "../verify.ts";

export abstract class SymbolTracker {
  abstract trackSymbol(a: Checker, b: Sym, c: Enclosing | null, d: u32): boolean;
  abstract report(a: Checker, b: Report): void;
  abstract reportInferenceFallback(a: Checker, b: u32, c: u32): void;
  abstract reportPredicateParameter(a: Checker, b: u32, c: u32): void;
  abstract reportTruncationError(a: Checker): void;
}

const FOR_BINARY_OPERATOR_TABLE: Inline<Lasting<OperatorPrecedence[]>, 26> = [
  13, 13, 14, 14, 14, 15, 12, 12, 12, 9, 7, 8, 11, 11, 11, 11, 10, 10, 10, 10, 11, 11, 6, 5, 5, 0,
];

function equalsIdentity(identity: Identity, identity2: Identity): boolean {
  switch (identity.kind) {
    case IdentityKind.Origin:
      return identity2.kind === IdentityKind.Origin && equalsOrigin(identity.value, identity2.value);
    case IdentityKind.Instance:
      return identity2.kind === IdentityKind.Instance && identity.value.equals(identity2.value);
    case IdentityKind.Function:
      return identity2.kind === IdentityKind.Function && identity.first === identity2.first && identity.second === identity2.second;
    case IdentityKind.Node:
      return identity2.kind === IdentityKind.Node && identity.first === identity2.first && identity.second === identity2.second;
    case IdentityKind.Declaration:
      return identity2.kind === IdentityKind.Declaration && identity.first === identity2.first && identity.second === identity2.second;
    case IdentityKind.Type:
      return identity2.kind === IdentityKind.Type && identity.value === identity2.value;
  }
}

/** The `nodebuilder.Flags` that change what's printed or reported. */
export const NO_TRUNCATION: u32 = 1 << 0;

export const USE_FULLY_QUALIFIED_TYPE: u32 = 1 << 1;

export const ALLOW_UNIQUE_ES_SYMBOL_TYPE: u32 = 1 << 2;

export const USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE: u32 = 1 << 3;

export const NO_TYPE_REDUCTION: u32 = 1 << 4;

const GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS: u32 = 1 << 5;

export const IN_OBJECT_TYPE_LITERAL: u32 = 1 << 6;

const ALLOW_ANONYMOUS_IDENTIFIER: u32 = 1 << 7;

const ALLOW_NODE_MODULES_RELATIVE_PATHS: u32 = 1 << 8;

const ALLOW_THIS_IN_OBJECT_LITERAL: u32 = 1 << 9;

export const WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL: u32 = 1 << 10;

export const USE_TYPE_OF_FUNCTION: u32 = 1 << 11;

export const USE_STRUCTURAL_FALLBACK: u32 = 1 << 12;

export const MULTILINE_OBJECT_LITERALS: u32 = 1 << 13;

const FORBID_INDEXED_ACCESS_SYMBOL_REFERENCES: u32 = 1 << 14;

export const WRITE_TYPE_PARAMETERS_IN_QUALIFIED_NAME: u32 = 1 << 15;

export const WRITE_ARRAY_AS_GENERIC_TYPE: u32 = 1 << 16;

/** The flags that `typeToString` passes to `typeToStringEx`. */
const TYPE_TO_STRING: u32 = ALLOW_UNIQUE_ES_SYMBOL_TYPE | USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE;

/** `declarationEmitNodeBuilderFlags` */
export const DECLARATION_EMIT_NODE_BUILDER_FLAGS: u32 =
  WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL |
  USE_TYPE_OF_FUNCTION |
  USE_STRUCTURAL_FALLBACK |
  GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS |
  MULTILINE_OBJECT_LITERALS |
  NO_TRUNCATION;

/** `FlagsIgnoreErrors`, which `typeToStringEx`, `symbolToStringEx` and `signatureToStringEx` add. */
export const IGNORE_ERRORS: u32 = ALLOW_ANONYMOUS_IDENTIFIER | ALLOW_NODE_MODULES_RELATIVE_PATHS | ALLOW_THIS_IN_OBJECT_LITERAL;

const DEFAULT_MAXIMUM_TRUNCATION_LENGTH: usize = 160;

const NO_TRUNCATION_MAXIMUM_TRUNCATION_LENGTH: usize = 0xf4240;

/** `any` with the synthetic leading comment of `createElidedInformationPlaceholder`. */
const ELIDED: Bytes = bytesOf("/*elided*/ any");

/** `ast.TypePrecedence` */
export const CONDITIONAL: u8 = 0;

export const FUNCTION: u8 = 2;

export const UNION: u8 = 3;

export const INTERSECTION: u8 = 4;

export const TYPE_OPERATOR: u8 = 5;

export const POSTFIX: u8 = 6;

export const NON_ARRAY: u8 = 7;

/**
 * `DeclarationNameToString(GetNonAssignedNameOfDeclaration(e))` for an assignment or a call
 * that declares a property.
 */
export function nameOfAssignmentDeclaration(self: Checker, file: FileId, e: ExprId): Pinned<Buf> | null {
  "use inline";
  const span = spanOfAssignmentDeclarationName(self, file, e);
  if (span === null) return null;
  const [, start, end] = span;
  return sourceText(self, file, start, end);
}

/** `GetNonAssignedNameOfDeclaration(e)` for an assignment or a call that declares a property. */
export function spanOfAssignmentDeclarationName(self: Checker, file: FileId, e: ExprId): [FileId, u32, u32] | null {
  const hir = checkerHir(self, file);
  // `module.exports = value` has no name.
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Assign && assignmentDeclarationKind(hir, e).kind === JsDeclarationKindTag.ModuleExports) return null;
  let name: ExprId;
  if (kind.kind === ExprKindTag.Assign) {
    const target = kind.target;
    // `GetElementOrPropertyAccessName`, or else the whole left-hand side.
    const exprKind = fileInCheckedKind(hir, target);
    if (exprKind.kind === ExprKindTag.Dot && !isPrivateNameAt(hir, fileInNamePos(hir, target)))
      return spanOfToken(self, file, fileInNamePos(hir, target));
    if (exprKind.kind === ExprKindTag.Index && isStringOrNumericLiteralLikeInParentheses(hir, exprKind.index)) name = exprKind.index;
    else name = target;
  } else {
    const propertyCall = definePropertyCall(hir, e);
    if (propertyCall === null) return null;
    name = propertyCall[1];
  }
  return [file, startInsideParentheses(self, file, name), endInsideParentheses(self, file, name)];
}

/**
 * Runs `typeToStringEx` when and where tsgo prints `ty` for a message, only for its resolution
 * side effects: it counts as a level, and cycles are detected through it.
 */
export function resolveByPrinting(self: Checker, ty: TypeId): void {
  pinned(typeToString(self, ty));
}

/** `typeToString` */
export function typeToString(self: Checker, ty: TypeId): Buf {
  return typeToStringWith(self, ty, null, TYPE_TO_STRING);
}

/** `TypeToTypeNode` with the flags of `typeWriterWalker.writeTypeOrSymbol`. */
export function typeToStringForBaselineWith(self: Checker, ty: TypeId, enclosingDeclaration: Enclosing | null): Buf {
  // `writeTypeOrSymbol` doesn't query the node builder about it in a test without errors.
  if (ty === TYPE_ID_ERROR) return Buf.ofText(ERROR_TYPE_TEXT);
  const flags = NO_TRUNCATION | ALLOW_UNIQUE_ES_SYMBOL_TYPE | GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS | IGNORE_ERRORS;
  return toValidUtf8(typeToTypeNode(self, ty, enclosingDeclaration, flags, null));
}

/** `getTypeNameForErrorDisplay` */
export function typeToStringFullyQualified(self: Checker, ty: TypeId): Buf {
  return typeToStringWith(self, ty, null, USE_FULLY_QUALIFIED_TYPE);
}

/**
 * `typeToStringEx(t, nil, TypeFormatFlagsNoTypeReduction)`: an intersection that reduces to
 * `never` is printed in full, not as `never`.
 */
export function typeToStringWithoutReduction(self: Checker, ty: TypeId): Buf {
  return typeToStringWith(self, ty, null, NO_TYPE_REDUCTION);
}

/** `typeToStringEx(t, nil, TypeFormatFlagsWriteArrayAsGenericType)`: `Array<T>`, not `T[]`. */
export function typeToStringWithGenericArrays(self: Checker, ty: TypeId): Buf {
  return typeToStringWith(self, ty, null, WRITE_ARRAY_AS_GENERIC_TYPE);
}

/**
 * `t.symbol.ValueDeclaration`, if that's an expression (`ast.IsExpression`), and the scope
 * from which names are resolved there.
 */
function valueDeclarationExpressionOfType(self: Checker, ty: TypeId): [FileId, ExprId, ScopeId] | null {
  const tyData = data(self, ty);
  let class_: Sym;
  arm: {
    switch (tyData.it.kind) {
      case TypeDataKind.Fns: {
        const all = tyData.it.decls;
        if (all.length !== 1) return null;
        const file = all[0][0];
        const func = all[0][1];
        const owner = checkerBound(self, file).fns[func].owner;
        if (owner.kind !== FnOwnerKind.Expr) return null;
        const e = owner.value;
        const kind = checkerHir(self, file).fns[func].kind;
        if (!(kind === FnKind.Expr || kind === FnKind.Arrow)) return null;
        const scope = enclosingScopeOfDeclaration(self, file, { kind: DeclKind.Fn, value: func });
        return [file, e, scope];
      }
      case TypeDataKind.Anon:
        if (tyData.it.origin.kind === OriginKind.ObjectLiteral || tyData.it.origin.kind === OriginKind.WidenedLiteral) {
          const { first: file, second: e } = tyData.it.origin;
          return checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Object ? [file, e, enclosingScopeOfExpr(self, file, e)] : null;
        }
        if (tyData.it.origin.kind === OriginKind.ClassStatic) {
          class_ = tyData.it.origin.value;
          break arm;
        }
        break;
      case TypeDataKind.Synth: {
        const shape = tyData.it.value;
        const symbolDeclaredAt = shape.symbolDeclaredAt;
        if (!(symbolDeclaredAt !== null && exprIdIsSome(symbolDeclaredAt[2]))) return null;
        const [file, , e] = symbolDeclaredAt;
        return [file, e, enclosingScopeOfExpr(self, file, e)];
      }
      case TypeDataKind.Ref:
        class_ = tyData.it.target;
        break arm;
    }
    return null;
  }
  const decls = self.files.declsOf(class_);
  const all = listDeref<[FileId, Decl]>(decls);
  if (all.length === 0) return null;
  const x = all[0];
  if (x[1].kind !== DeclKind.Class) return null;
  const file = x[0];
  const c = getValueOfDecl(x[1]);
  const x2 = checkerBound(self, file).classOwner[c];
  if (x2.kind !== ClassOwnerKind.Expr) return null;
  const e = x2.value;
  const scope = enclosingScopeOfDeclaration(self, file, { kind: DeclKind.Class, value: c });
  return [file, e, scope];
}

/**
 * `typeToString(t, t.symbol.ValueDeclaration)` if `symbolValueDeclarationIsContextSensitive`,
 * which returns the opposite of what its name suggests. Otherwise `typeToString(t)`.
 */
function typeToStringAtValueDeclaration(self: Checker, ty: TypeId): Buf {
  const valueDeclarationExpression = valueDeclarationExpressionOfType(self, ty);
  const fileId =
    valueDeclarationExpression !== null && !isContextSensitive(self, valueDeclarationExpression[0], valueDeclarationExpression[1])
      ? valueDeclarationExpression
      : null;
  const enclosingDeclaration: [Enclosing, ExprId] | null = fileId !== null ? [Enclosing.atScope(fileId[0], fileId[2]), fileId[1]] : null;
  return typeToStringWith(self, ty, enclosingDeclaration, TYPE_TO_STRING);
}

/** `getTypeNamesForErrorDisplay`: both names, qualified if they would otherwise be identical. */
export function typeNamesForErrorDisplay(self: Checker, left: TypeId, right: TypeId): [Pinned<Buf>, Pinned<Buf>] {
  const leftText = pinned(typeToStringAtValueDeclaration(self, left));
  const rightText = pinned(typeToStringAtValueDeclaration(self, right));
  if (!isSame(leftText.bytes(), rightText.bytes())) return [leftText, rightText];
  return [typeToStringFullyQualified(self, left), typeToStringFullyQualified(self, right)];
}

/** `symbolToString` */
export function symbolToString(self: Checker, symbol: Sym): Buf {
  return symbolToStringAt(self, symbol, null);
}

/** `getSpecifierForModuleSymbol` without an enclosing file: the name of the symbol without its quotes. */
export function specifierOfModule(self: Checker, symbol: Sym): Buf {
  const files = self.files;
  const decls = files.declsOf(symbol);
  const result = listDeref<[FileId, Decl]>(decls).find(item => item[1].kind === DeclKind.File) ?? null;
  if (result !== null) {
    const file = result[0];
    const fileName = displayedPath(files.module(file).path.pretty);
    return Buf.of(removeFileExtension(cowDeref_U8s(fileName)));
  }
  // `GetSourceFileOfModule(symbol).FileName()`: what `export =` names, with what
  // `declare module "m"` adds to the module (`getCommonJSExportEquals`), has its own name.
  const decl =
    listDeref<[FileId, Decl]>(decls).find(([file, decl2]) => {
      let atom: SemaAtom | null;
      if (decl2.kind === DeclKind.Module) {
        const m = decl2.value;
        const list = checkerHir(self, file).modules;
        const moduleName = (list !== null ? list.all() : [])[m].name;
        if (moduleName.kind === ModuleNameKind.String) atom = moduleName.value;
        else atom = null;
      } else {
        atom = null;
      }
      return atom === null;
    }) ?? null;
  if (decl !== null) {
    const file = decl[0];
    const path = displayedPath(files.module(file).path.pretty);
    const buf: Pinned<Buf> = path.kind === CowKind.Borrowed ? Buf.of(path.value) : path.value;
    return buf.moved();
  }
  const decls2 = listDeref<[FileId, Decl]>(decls);
  let name: u32 | null = null;
  for (const [file, decl] of decls2) {
    let atom: SemaAtom | null;
    if (decl.kind === DeclKind.Module) {
      const m = decl.value;
      const list = checkerHir(self, file).modules;
      const x = (list !== null ? list.all() : [])[m].name;
      if (x.kind === ModuleNameKind.String) atom = x.value;
      else atom = null;
    } else {
      atom = null;
    }
    if (atom !== null) {
      name = atom;
      break;
    }
  }
  if (name !== null) return atomText(self, name);
  return new Buf();
}

/** `symbol.Parent` of the member `m`, if a class or an interface declares it. */
export function symbolOfMemberOwner(self: Checker, file: FileId, m: MemberId): Sym | null {
  const bound = checkerBound(self, file);
  const item = bound.memberOwner[m];
  let container: SymbolId;
  if (item.kind === MemberOwnerKind.Class) {
    const class_ = item.value;
    container = bound.classSymbol[class_];
  } else if (item.kind === MemberOwnerKind.Interface) {
    const interface_ = item.value;
    container = bound.interfaceSymbol[interface_];
  } else {
    return null;
  }
  return symbolIdIsSome(container) ? self.files.sym(file, container) : null;
}

/** `symbolToStringEx` with `SymbolFormatFlagsDoNotIncludeSymbolChain` */
export function symbolToStringAt(self: Checker, symbol: Sym, at: Enclosing | null): Buf {
  "use inline";
  return withPrinter(self, at, null, IGNORE_ERRORS, p => p.symbolToText(symbol));
}

/**
 * `getNameOfSymbolAsWritten` for the symbol of the function expression or arrow function `e`,
 * which has no `Sym`.
 */
export function nameOfFunctionExpression(self: Checker, file: FileId, e: ExprId): Buf {
  return toValidUtf8(
    withPrinter(self, null, null, 0, printer => {
      return printer.nameOfInitializedVariable(file, e) ?? Buf.ofText("(Anonymous function)");
    }),
  );
}

/**
 * `getNameOfSymbolAsWritten` for the `__object` symbol of an object literal: the name of the
 * variable it initializes, else `__object`.
 */
export function nameOfObjectLiteral(self: Checker, file: FileId, e: ExprId): Buf {
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.VarInit) {
    const declaration = parentOfExpr.value;
    if (!isParenthesized(checkerHir(self, file), e))
      return declarationNameOfVariable(self, file, checkerHir(self, file).varDecls[declaration].pat);
  }
  return Buf.ofText("__object");
}

/**
 * `getNameOfSymbolAsWritten` for the `__type` symbol of a type literal: the name of the
 * variable it annotates, else `__type`.
 */
export function nameOfTypeLiteral(self: Checker, file: FileId, node: TypeNodeId): Buf {
  const declaration = checkerHir(self, file).varDecls.find(item => item.ty === node) ?? null;
  if (declaration !== null) return declarationNameOfVariable(self, file, declaration.pat);
  return Buf.ofText("__type");
}

/**
 * `DeclarationNameToString` of a variable's name. An identifier is read from the atom table,
 * because default library files don't retain their text.
 */
function declarationNameOfVariable(self: Checker, file: FileId, pat: PatId): Buf {
  const hir = checkerHir(self, file);
  const kind = hir.pats[pat].kind;
  if (kind.kind === PatKindTag.Ident) {
    const name = kind.value;
    return Buf.of(check_Atoms(self).bytes(name));
  }
  return Buf.of(cut(cowDeref_U8s(hir.text), hir.pats[pat].pos, endOfPat(self, file, pat)));
}

/** `symbolToString` for a property. */
export function propToString(self: Checker, prop: Pinned<Prop>): Buf {
  "use inline";
  return withPrinter(self, null, null, IGNORE_ERRORS, printer => printer.nameOfPropertyAsWritten(prop));
}

/** `signatureToString`. It's truncated regardless of `noErrorTruncation`. */
export function writeSignature(self: Checker, out: Pinned<Buf>, signature: SigId): void {
  const sig = checkerTypes(self).sig(checkerTypes(self).sigOrigin(signature));
  let kind: SignatureKind;
  if (sig.kind === SigDataKind.Construct || sig.kind === SigDataKind.DefaultConstruct) {
    kind = SignatureKind.Construct;
  } else {
    done2: {
      if (sig.kind === SigDataKind.Decl) {
        const { file, func } = sig;
        const kind2 = checkerHir(self, file).fns[func].kind;
        if (kind2 === FnKind.Constructor || kind2 === FnKind.ConstructSignature || kind2 === FnKind.ConstructorType) {
          kind = SignatureKind.Construct;
          break done2;
        }
      }
      kind = SignatureKind.Call;
    }
  }
  const kind2 = kind;
  const flags = IGNORE_ERRORS | WRITE_TYPE_PARAMETERS_IN_QUALIFIED_NAME;
  self.printingClosesCycles = !self.reprinting;
  const text = pinned(
    withPrinter(self, null, null, flags, printer => {
      printer.neverAsciiEscape = true;
      return printer.signatureToText(signature, kind2, NOTHING, false, null);
    }),
  );
  out.add(text.bytes());
  text.length = 0;
}

/**
 * `c.varianceTypeParameter = parameter`: the type parameter that `sub-T` and `super-T` are
 * named after, while the error for a variance annotation is being formatted.
 */
export function setVarianceTypeParameter(self: Checker, parameter: TypeId | null): void {
  "use inline";
  const atom = parameter !== null ? typeParamName(self, parameter) : null;
  const name = atom ?? ATOM_NONE;
  self.varianceTypeParameter = name;
}

/**
 * `GetTextOfNode`. Returns an empty slice if the node is missing, the HIR doesn't record its
 * start, or the file's text isn't retained (the default library).
 */
export function getTextOfNode(self: Checker, file: FileId, node: SemaNodeNode): Bytes {
  const hir = checkerHir(self, file);
  const start = hir.start(node);
  const end = endOfNode(self, file, node);
  const all = cowDeref_U8s(hir.text);
  const text = start <= end && end <= all.length ? cut(all, start, end) : null;
  return text !== null && start !== 0 ? text : NOTHING;
}

/**
 * `NodeBuilder.SerializeTypeForDeclaration` for a declaration of `file`. `ty` is
 * `getTypeOfSymbol(symbol)`. `declaration` is `null` if nothing is reused from its syntax.
 */
export function serializeTypeForDeclaration(
  self: Checker,
  file: FileId,
  declaration: SemaNodeNode | null,
  ty: TypeId,
  enclosingDeclaration: Enclosing,
  flags: u32,
  tracker: SymbolTracker,
): Buf {
  return withPrinter(self, enclosingDeclaration, tracker, flags, printer => {
    const ty2 = widenLiteral(printer.c, ty);
    return (
      declaration !== null
        ? pinned(printerSerializeTypeForDeclaration(printer, file, declaration, ty2, new SerializeTypeOptions(true, false)))
        : pinned(printer.typeToNode(ty2))
    ).text;
  });
}

/** `NodeBuilder.SerializeReturnTypeForSignature` */
export function serializeReturnTypeForSignature(
  self: Checker,
  file: FileId,
  signatureDeclaration: FnId,
  enclosingDeclaration: Enclosing,
  flags: u32,
  tracker: SymbolTracker,
): Buf {
  const signature = sigOfDeclaration(self, file, signatureDeclaration);
  return withPrinter(
    self,
    enclosingDeclaration,
    tracker,
    flags,
    printer => pinned(printer.serializeReturnTypeForSignature(signature)).text,
  );
}

/**
 * `NodeBuilder.SerializeTypeParametersForSignature` for a function with a `FullSignature`:
 * `<A, B>`, or nothing.
 */
export function serializeTypeParametersForSignature(
  self: Checker,
  file: FileId,
  signatureDeclaration: FnId,
  enclosingDeclaration: Enclosing,
  tracker: SymbolTracker,
): Buf {
  // `getTypeParametersFromDeclaration`
  const signature = fullSignature(self, file, signatureDeclaration);
  const typeParameters = signature !== null ? pinned(listIntoVec<TypeId>(sigTypeParams(self, signature))) : pinned(new Vec<u32>());
  if (typeParameters.length === 0) return new Buf();
  return withPrinter(self, enclosingDeclaration, tracker, DECLARATION_EMIT_NODE_BUILDER_FLAGS, printer => {
    const declarations = pinned(roomy<Pinned<Buf>>(typeParameters.length));
    for (const parameter of typeParameters.all()) declarations.push(printer.typeParameterDeclaration(parameter, []));
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const declaration of declarations.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(declaration.bytes());
    }
    return concat(letters("<"), buf.bytes(), letters(">"));
  });
}

/** `NodeBuilder.TypeToTypeNode` */
export function typeToTypeNode(
  self: Checker,
  ty: TypeId,
  enclosingDeclaration: Enclosing | null,
  flags: u32,
  tracker: SymbolTracker | null,
): Buf {
  "use inline";
  return withPrinter(self, enclosingDeclaration, tracker, flags, printer => pinned(printer.typeToNode(ty)).text);
}

/**
 * `NodeBuilder.SymbolToExpression(symbol, SymbolFlagsValue, enclosingDeclaration, FlagsNone)`,
 * for a symbol that is already tracked.
 */
export function symbolToExpression(self: Checker, symbol: Sym, enclosingDeclaration: Enclosing): Buf {
  return withPrinter(self, enclosingDeclaration, null, 0, printer => printer.symbolToExpression(symbol));
}

/**
 * `createExpressionFromSymbolChain(chain, len(chain)-1)`, as `symbolToStringEx` prints it under
 * `SymbolFormatFlagsAllowAnyNodeKind`.
 */
export function createExpressionFromSymbolChain(
  self: Checker,
  chain: Lasting<Sym[]>,
  enclosingDeclaration: Enclosing,
  neverAsciiEscape: boolean,
): Buf {
  const enclosingDeclaration2 = !enclosingDeclaration.isNone() ? enclosingDeclaration : null;
  return withPrinter(self, enclosingDeclaration2, null, IGNORE_ERRORS, printer => {
    printer.neverAsciiEscape = neverAsciiEscape;
    return printer.createExpressionFromSymbolChain(chain, chain.length - 1);
  });
}

/** `NodeBuilder.TryJSTypeNodeToTypeNode` */
export function tryJsTypeNodeToTypeNode(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  enclosingDeclaration: Enclosing,
  flags: u32,
  tracker: SymbolTracker,
): Pinned<Buf> | null {
  "use inline";
  return withPrinter_OptionVecU8Fn(self, enclosingDeclaration, tracker, flags, printer => {
    const reuseTypeNode = printerTryReuseTypeNode(printer, file, node, 0);
    return reuseTypeNode !== null ? reuseTypeNode.text : null;
  });
}

/**
 * Returns the printed text of `what`, a node of `file` that the declaration transformer reuses verbatim.
 * The transformer has already visited it for anything that prevents reuse, so nothing is tracked.
 */
export function textOfReusedNode(self: Checker, file: FileId, what: ReusedNode, enclosingDeclaration: Enclosing): Buf {
  return withPrinter(self, enclosingDeclaration, null, DECLARATION_EMIT_NODE_BUILDER_FLAGS, printer => {
    switch (what.kind) {
      case ReusedNodeKind.Type: {
        const node = what.value;
        printer.isTransformer = true;
        return pinned(printerReuseTypeNode(printer, file, node)).text;
      }
      case ReusedNodeKind.TypeParameter: {
        const tp = what.value;
        printer.isTransformer = true;
        return printerVisitTypeParameterDeclaration(printer, file, tp) ?? pinned(new Buf());
      }
      case ReusedNodeKind.BindingName: {
        const pat = what.value;
        printer.isTransformer = true;
        return printer.bindingNameText(file, pat);
      }
      case ReusedNodeKind.PropertyName: {
        const name = what.value;
        return printer.propertyKeyText(file, name);
      }
      case ReusedNodeKind.EntityName:
        return printer.entityNameText(file, what.value) ?? pinned(new Buf());
    }
    unreachable();
  });
}

/** `NodeBuilder.SerializeTypeForExpression` */
export function serializeTypeForExpression(
  self: Checker,
  file: FileId,
  e: ExprId,
  enclosingDeclaration: Enclosing,
  tracker: SymbolTracker,
): Buf {
  const ty = typeOfExpr(self, file, e);
  const ty2 = regular(self, ty);
  const ty3 = checkerWidened(self, ty2);
  const flags = DECLARATION_EMIT_NODE_BUILDER_FLAGS;
  return typeToTypeNode(self, ty3, enclosingDeclaration, flags, tracker);
}

/** See `Checker.textOfReusedNode`. */
export const enum ReusedNodeKind {
  Type,
  TypeParameter,
  /** `cloneBindingName` */
  BindingName,
  PropertyName,
  /** `a.b.c` */
  EntityName,
}
export type ReusedNode =
  | { readonly kind: ReusedNodeKind.Type; readonly value: TypeNodeId }
  | { readonly kind: ReusedNodeKind.TypeParameter; readonly value: TypeParamId }
  | { readonly kind: ReusedNodeKind.BindingName; readonly value: PatId }
  | { readonly kind: ReusedNodeKind.PropertyName; readonly value: SemaNodeNode }
  | { readonly kind: ReusedNodeKind.EntityName; readonly value: ExprId };

/** `typeToStringEx`. `enclosingDeclaration` comes with the expression that it is. */
export function typeToStringWith(checker: Checker, ty: TypeId, enclosingDeclaration: [Enclosing, ExprId] | null, flags: u32): Buf {
  const counts = !checker.reprinting;
  if (counts && checker.serializationLevel >= MAX_SERIALIZATION_LEVEL) {
    // Printing the type could have closed a cycle.
    discardTaskUnlessFirst(checker);
    return Buf.ofText("?");
  }
  const noTruncation = checker.files.options.noErrorTruncation || (flags & NO_TRUNCATION) !== 0;
  const flags2 = ((noTruncation ? (flags | NO_TRUNCATION) >>> 0 : flags) | IGNORE_ERRORS) >>> 0;
  checker.serializationLevel = (checker.serializationLevel + bitOf(counts)) >>> 0;
  checker.printingClosesCycles = counts;
  checker.printingFloors.push(checker.stack.length);
  const maximum = 2 * (noTruncation ? NO_TRUNCATION_MAXIMUM_TRUNCATION_LENGTH : DEFAULT_MAXIMUM_TRUNCATION_LENGTH);
  const enclosingDeclaration2 = enclosingDeclaration !== null ? enclosingDeclaration[0] : null;
  const enclosingExpression = enclosingDeclaration !== null ? enclosingDeclaration[1] : null;
  const text = pinned(
    withPrinter(checker, enclosingDeclaration2, null, flags2, printer => {
      printer.enclosingExpression = enclosingExpression;
      // `deepClone` makes a text at most this many times as short.
      printer.longestText = maximum * divCeil(ELIDED.length, 3);
      return pinned(printer.typeToNode(ty)).text;
    }),
  );
  if (checker.printingFloors.length > 0) checker.printingFloors.pop();
  checker.serializationLevel = (checker.serializationLevel - bitOf(counts)) >>> 0;
  if (text.length < maximum) return text.moved();
  return concat(cut(text.room, 0, maximum - 3), letters("..."));
}

/** `strings.ToValidUTF8(text, "\uFFFD")` for text that leaves the checker. */
export function toValidUtf8(text: Pinned<Buf>): Buf {
  const bytes = text.bytes();
  if (isUtf8(bytes)) return text.moved();
  const valid = pinned(new Buf(text.length));
  // True if the previous byte was invalid. A run of invalid bytes is replaced once.
  let invalid: boolean = false;
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text.bytes());
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    if (latin1(chunk.valid) !== "") {
      valid.addText(latin1(chunk.valid));
      invalid = false;
    }
    if (chunk.invalid.length !== 0) {
      const old = invalid;
      invalid = true;
      if (!old) valid.addShort(0xbdbfefn, 3);
    }
  }
  return valid.moved();
}

/**
 * Printing resolves the types it encounters. A cycle through here isn't an error, and the state of
 * the check in progress is left unchanged.
 */
function withPrinter_OptionVecU8Fn(
  checker: Checker,
  enclosingDeclaration: Enclosing | null,
  tracker: SymbolTracker | null,
  flags: u32,
  print: (a: Pinned<Printer>) => Pinned<Buf> | null,
): Pinned<Buf> | null {
  const { relationTooComplex: saved, printingClosesCycles: old } = checker;
  checker.printingClosesCycles = false;
  const isBarrier = !old;
  if (isBarrier) checker.eager.push(checker.stack.length);
  const declarationIndent = checker.declarationIndent;
  const indent = declarationIndent !== null && (flags & MULTILINE_OBJECT_LITERALS) !== 0 ? declarationIndent : null;
  const stackInUseBelow = stackInUse(checker);
  const tracker2 = tracker;
  const printer = pinned(
    new Printer(
      checker,
      stackInUseBelow,
      flags,
      /* isTransformer */ false,
      /* neverAsciiEscape */ false,
      indent,
      /* containerPos */ USIZE_MAX,
      /* approximateLength */ 0,
      /* truncating */ false,
      /* longestText */ USIZE_MAX,
      /* visitedTypes */ new Vec<u32>(),
      /* symbolDepth */ new Vec<[Identity, u32]>(),
      /* inferTypeParameters */ new Vec<u32>(),
      /* reverseMappedStack */ new Vec<ReverseMappedProperty>(),
      MAPPER_ID_IDENTITY,
      /* enclosingSymbolTypes */ new Vec<[[u32, u32], u32]>(),
      enclosingDeclaration,
      /* enclosingExpression */ null,
      tracker2,
      /* boundaries */ new Records<RecoveryBoundary>(),
      /* suppressReportInferenceFallback */ false,
      /* reportedDiagnostic */ false,
      /* encounteredError */ false,
      /* trackedSymbols */ new Vec<TrackedSymbolArgs>(),
      /* serializedTypes */ HashMap.default2_2(OfEnclosingAndMaybeU32AndU32AndU32),
      /* hasFakeScope */ [false, false],
      /* fakeScopeCount */ 0,
      /* typeParameterNames */ new Vec<[u32, Pinned<Buf>]>(),
      /* typeParameterNameCounts */ new Vec<[Pinned<Buf>, u32]>(),
      new Vec<Sym>(),
      /* fakeScopeTypeParameters */ new Vec<[Pinned<Buf>, u32 | null]>(),
      /* fakeScopeParameters */ new Vec<[u32, Sym | null, boolean]>(),
    ),
  );
  const result = print(printer);
  printer.exitContextCheck();
  if (isBarrier) checker.eager.length > 0 ? checker.eager.pop() : null;
  checker.relationTooComplex = saved;
  return result;
}

/**
 * Printing resolves the types it encounters. A cycle through here isn't an error, and the state of
 * the check in progress is left unchanged.
 */
function withPrinter(
  checker: Checker,
  enclosingDeclaration: Enclosing | null,
  tracker: SymbolTracker | null,
  flags: u32,
  print: (a: Pinned<Printer>) => Pinned<Buf>,
): Buf {
  const { relationTooComplex: saved, printingClosesCycles: old } = checker;
  checker.printingClosesCycles = false;
  const isBarrier = !old;
  if (isBarrier) checker.eager.push(checker.stack.length);
  const declarationIndent = checker.declarationIndent;
  const indent = declarationIndent !== null && (flags & MULTILINE_OBJECT_LITERALS) !== 0 ? declarationIndent : null;
  const stackInUseBelow = stackInUse(checker);
  const tracker2 = tracker;
  const printer = pinned(
    new Printer(
      checker,
      stackInUseBelow,
      flags,
      /* isTransformer */ false,
      /* neverAsciiEscape */ false,
      indent,
      /* containerPos */ USIZE_MAX,
      /* approximateLength */ 0,
      /* truncating */ false,
      /* longestText */ USIZE_MAX,
      /* visitedTypes */ new Vec<u32>(),
      /* symbolDepth */ new Vec<[Identity, u32]>(),
      /* inferTypeParameters */ new Vec<u32>(),
      /* reverseMappedStack */ new Vec<ReverseMappedProperty>(),
      MAPPER_ID_IDENTITY,
      /* enclosingSymbolTypes */ new Vec<[[u32, u32], u32]>(),
      enclosingDeclaration,
      /* enclosingExpression */ null,
      tracker2,
      /* boundaries */ new Records<RecoveryBoundary>(),
      /* suppressReportInferenceFallback */ false,
      /* reportedDiagnostic */ false,
      /* encounteredError */ false,
      /* trackedSymbols */ new Vec<TrackedSymbolArgs>(),
      /* serializedTypes */ HashMap.default2_2(OfEnclosingAndMaybeU32AndU32AndU32),
      /* hasFakeScope */ [false, false],
      /* fakeScopeCount */ 0,
      /* typeParameterNames */ new Vec<[u32, Pinned<Buf>]>(),
      /* typeParameterNameCounts */ new Vec<[Pinned<Buf>, u32]>(),
      new Vec<Sym>(),
      /* fakeScopeTypeParameters */ new Vec<[Pinned<Buf>, u32 | null]>(),
      /* fakeScopeParameters */ new Vec<[u32, Sym | null, boolean]>(),
    ),
  );
  const result = print(printer);
  printer.exitContextCheck();
  if (isBarrier) checker.eager.length > 0 ? checker.eager.pop() : null;
  checker.relationTooComplex = saved;
  return result.moved();
}

/** A type node as the printer emits it. */
export class Node implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    /** `GetTypeNodePrecedence` */
    public precedence: u8,
    /** `isIdentifierTypeReference`: the name of a type reference whose name is a single identifier. */
    public reference: Pinned<Buf> | null,
    /** `UnionTypeNode.Types`, each as it is emitted. */
    readonly types: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** The text under `inExtends`, if it differs. */
    public inExtends: Pinned<Buf> | null,
  ) {}

  moved(): Node {
    return new Node(this.text.moved(), this.precedence, this.reference, this.types.moved(), this.inExtends);
  }

  become(this: Pinned<Node>, other: Node): void {
    this.text.become(other.text);
    this.precedence = other.precedence;
    this.reference = other.reference;
    this.types.become(other.types);
    this.inExtends = other.inExtends;
  }

  clone(this: Pinned<Node>): Node {
    const reference = this.reference;
    const inExtends = this.inExtends;
    return new Node(
      this.text.clone(),
      this.precedence,
      reference !== null ? reference.clone() : null,
      vecOf(this.types.all().map(x => pinned(x.clone()))),
      inExtends !== null ? inExtends.clone() : null,
    );
  }

  /** Re-indents text whose first line was at indentation level `from` to level `to`. */
  indented(this: Pinned<Node>, from: usize, to: usize): Node {
    const buffer = pinned(repeat(letters("    "), from));
    const buffer2 = pinned(repeat(letters("    "), to));
    const old = pinned(concat(letters("\n"), buffer.bytes()));
    const new_ = pinned(concat(letters("\n"), buffer2.bytes()));
    const all: Lasting<Pinned<Buf>[]> = [this.text];
    const bufs = this.types.all();
    const inExtends = this.inExtends;
    const bufs2: Lasting<Pinned<Buf>[]> = inExtends !== null ? [inExtends] : [];
    for (const text of all) if (containsChar(text.bytes(), 10)) text.become(replaceOwned(text.bytes(), old.bytes(), new_.bytes()));
    for (const text of bufs) if (containsChar(text.bytes(), 10)) text.become(replaceOwned(text.bytes(), old.bytes(), new_.bytes()));
    for (const text of bufs2) if (containsChar(text.bytes(), 10)) text.become(replaceOwned(text.bytes(), old.bytes(), new_.bytes()));
    return this.moved();
  }

  /** `DeepCloneNode`: `emitNode.copyFrom` doesn't copy the synthetic comments. */
  deepClone(this: Pinned<Node>): Node {
    const all: Lasting<Pinned<Buf>[]> = [this.text];
    const bufs = this.types.all();
    const inExtends = this.inExtends;
    const bufs2: Lasting<Pinned<Buf>[]> = inExtends !== null ? [inExtends] : [];
    for (const text of all) if (contains(text.bytes(), ELIDED)) text.become(replaceOwned(text.bytes(), ELIDED, letters("any")));
    for (const text of bufs) if (contains(text.bytes(), ELIDED)) text.become(replaceOwned(text.bytes(), ELIDED, letters("any")));
    for (const text of bufs2) if (contains(text.bytes(), ELIDED)) text.become(replaceOwned(text.bytes(), ELIDED, letters("any")));
    return this.moved();
  }

  static new(text: Bytes, precedence: u8): Node {
    "use inline";
    return new Node(Buf.of(text), precedence, /* reference */ null, /* types */ new Vec<Pinned<Buf>>(), /* inExtends */ null);
  }

  static newBuf(text: Pinned<Buf>, precedence: u8): Node {
    "use inline";
    return new Node(text.moved(), precedence, /* reference */ null, /* types */ new Vec<Pinned<Buf>>(), /* inExtends */ null);
  }

  /** A function type or a constructor type. `head` is everything before its return type. */
  static function(head: Bytes, returned: Pinned<Node>): Node {
    // `emitReturnType`, `emitTypeNode`: in the `extends` clause of a conditional type, a
    // conditional type and an `infer` type with a constraint are parenthesized.
    let inExtends: Pinned<Buf> | null;
    if (returned.precedence === CONDITIONAL || (returned.precedence === FUNCTION && startsWithText(returned.text.bytes(), "infer "))) {
      inExtends = concat(head, letters("("), returned.text.bytes(), letters(")"));
    } else {
      const returnedInExtends = returned.inExtends;
      inExtends = returnedInExtends !== null ? concat(head, returnedInExtends.bytes()) : null;
    }
    const base = pinned(Node.newBuf(concat(head, returned.text.bytes()), FUNCTION));
    return new Node(base.text.moved(), base.precedence, base.reference, base.types.moved(), inExtends);
  }

  /** `NewUnionTypeNode` */
  static union(types: Pinned<Records<Node>>): Node {
    const all = types.all();
    const types2 = pinned(new Vec<Pinned<Buf>>());
    types2.reserve(all.length);
    for (const item of all) types2.push(item.emit(TYPE_OPERATOR));
    const text = pinned(new Buf());
    let isFirst = true;
    for (const item of types2.all()) {
      if (!isFirst) text.addShort(0x207c20n, 3);
      isFirst = false;
      text.add(item.bytes());
    }
    const base = pinned(Node.newBuf(text, UNION));
    return new Node(base.text.moved(), base.precedence, base.reference, types2.moved(), base.inExtends);
  }

  static simple(text: Bytes): Node {
    return Node.new(text, NON_ARRAY);
  }

  static simpleBuf(text: Pinned<Buf>): Node {
    return Node.newBuf(text, NON_ARRAY);
  }

  /** `emitTypeNode(node, precedence)` */
  emit(this: Pinned<Node>, atLeast: u8): Buf {
    "use inline";
    if (this.precedence < atLeast) return concat(letters("("), this.text.bytes(), letters(")"));
    return this.text.moved();
  }

  /** `emitTypeNodeInExtends` */
  emitInExtends(this: Pinned<Node>): Buf {
    const text = this.inExtends;
    this.inExtends = null;
    if (text !== null) this.text.become(text);
    return this.emit(FUNCTION);
  }
}

export function joinNodes(nodes: Pinned<Records<Node>>, separator: Bytes, atLeast: u8): Buf {
  const all = nodes.all();
  const parts = pinned(new Vec<Pinned<Buf>>());
  parts.reserve(all.length);
  for (const item of all) parts.push(item.emit(atLeast));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.add(separator);
    isFirst = false;
    buf.add(part.bytes());
  }
  return buf.moved();
}

/** `emitTypeArguments` */
export function typeArgumentsText(nodes: Pinned<Records<Node>>): Buf {
  "use inline";
  if (nodes.length === 0) return new Buf();
  const buffer = pinned(joinNodes(nodes, letters(", "), CONDITIONAL));
  return concat(letters("<"), buffer.bytes(), letters(">"));
}

function operatorPrecedenceCmp(self: OperatorPrecedence, other: OperatorPrecedence): int {
  return orderOf(self, other);
}

/** `ast.OperatorPrecedence`. `Coalesce` is `LogicalOr`, `DisallowComma` is `Yield`. */
const enum OperatorPrecedence {
  Comma,
  Spread,
  Yield,
  Assignment,
  Conditional,
  LogicalOr,
  LogicalAnd,
  BitwiseOr,
  BitwiseXor,
  BitwiseAnd,
  Equality,
  Relational,
  Shift,
  Additive,
  Multiplicative,
  Exponentiation,
  Unary,
  Update,
  LeftHandSide,
  OptionalChain,
  Member,
  Primary,
  Parentheses,
}

/** `GetBinaryOperatorPrecedence`, and that of the comma. */
function operatorPrecedenceForBinaryOperator(op: BinOp): OperatorPrecedence {
  return FOR_BINARY_OPERATOR_TABLE[op];
}

/** The precedence of an access or a call, which is also the one its expression is emitted with. */
function operatorPrecedenceForChain(chain: Chain): OperatorPrecedence {
  "use inline";
  if (chain === Chain.No) return OperatorPrecedence.Member;
  return OperatorPrecedence.OptionalChain;
}

/** `GetExpressionPrecedence` of `e` without the parentheses around it. */
function operatorPrecedenceForExpression(hir: Pinned<FileInInArena>, e: ExprId): OperatorPrecedence {
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Spread:
      return OperatorPrecedence.Spread;
    case ExprKindTag.Yield:
      return OperatorPrecedence.Yield;
    case ExprKindTag.Assign:
      return OperatorPrecedence.Assignment;
    case ExprKindTag.Cond:
      return OperatorPrecedence.Conditional;
    case ExprKindTag.Binary:
      return operatorPrecedenceForBinaryOperator(kind.op);
    case ExprKindTag.AsConst: {
      const operand = kind.value;
      if (!hir.isTypeAssertion(e, operand)) return OperatorPrecedence.Relational;
      return OperatorPrecedence.Unary;
    }
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return OperatorPrecedence.Update;
      return OperatorPrecedence.Unary;
    case ExprKindTag.Await:
    case ExprKindTag.NonNull:
      return OperatorPrecedence.Unary;
    case ExprKindTag.Dot:
      return operatorPrecedenceForChain(kind.chain);
    case ExprKindTag.Index:
      return operatorPrecedenceForChain(kind.chain);
    case ExprKindTag.Call: {
      const call = kind.value;
      return operatorPrecedenceForChain(hir.calls[call].chain);
    }
    case ExprKindTag.New: {
      const call = kind.value;
      if (hir.calls[call].closePos === 0xffffffff) return OperatorPrecedence.LeftHandSide;
      return OperatorPrecedence.Member;
    }
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.ImportCall:
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return OperatorPrecedence.Member;
    default:
      return OperatorPrecedence.Primary;
  }
}

/**
 * `getBinaryExpressionPrecedence`: the precedences of the operands of `left op right`, plus
 * what `emitBinaryExpression` does for synthesized operands. The right operand of a `+` or `*`
 * that the parser creates is never a `+` or `*`, so the rules for that case are skipped.
 */
function operatorPrecedenceForOperands(
  hir: Pinned<FileInInArena>,
  op: BinOp,
  left: ExprId,
  right: ExprId,
): [OperatorPrecedence, OperatorPrecedence] {
  const precedence = operatorPrecedenceForBinaryOperator(op);
  let rightPrecedence: OperatorPrecedence;
  switch (precedence) {
    case OperatorPrecedence.LogicalOr:
      rightPrecedence = OperatorPrecedence.LogicalAnd;
      break;
    case OperatorPrecedence.LogicalAnd:
      rightPrecedence = OperatorPrecedence.BitwiseOr;
      break;
    case OperatorPrecedence.Equality:
      rightPrecedence = OperatorPrecedence.Relational;
      break;
    case OperatorPrecedence.Relational:
      rightPrecedence = OperatorPrecedence.Shift;
      break;
    case OperatorPrecedence.Shift:
      rightPrecedence = OperatorPrecedence.Additive;
      break;
    case OperatorPrecedence.Additive:
      rightPrecedence = OperatorPrecedence.Multiplicative;
      break;
    case OperatorPrecedence.Multiplicative:
      rightPrecedence = OperatorPrecedence.Exponentiation;
      break;
    default:
      rightPrecedence = precedence;
  }
  const leftPrecedence = precedence === OperatorPrecedence.Exponentiation ? OperatorPrecedence.Update : precedence;
  const kind = hir.exprs[left].kind;
  let holds: boolean;
  if (kind.kind === ExprKindTag.Binary && !isParenthesized(hir, left)) {
    const inner = kind.op;
    if (
      (op === BinOp.Nullish && (inner === BinOp.And || inner === BinOp.Or)) ||
      ((op === BinOp.And || op === BinOp.Or) && inner === BinOp.Nullish)
    ) {
      holds = true;
    } else {
      holds = false;
    }
  } else {
    holds = false;
  }
  const x = holds ? OperatorPrecedence.Parentheses : leftPrecedence;
  const kind2 = hir.exprs[right].kind;
  let holds2: boolean;
  if (kind2.kind === ExprKindTag.Binary && !isParenthesized(hir, right)) {
    const binOp = kind2.op;
    if (
      (op === BinOp.Nullish && (binOp === BinOp.And || binOp === BinOp.Or)) ||
      ((op === BinOp.And || op === BinOp.Or) && binOp === BinOp.Nullish)
    ) {
      holds2 = true;
    } else {
      // `mixingBinaryOperatorsRequiresParentheses`
      holds2 = false;
    }
  } else {
    holds2 = false;
  }
  return [x, holds2 ? OperatorPrecedence.Parentheses : rightPrecedence];
}

/** `TokenToString` of the operator of a unary expression. */
function unaryOperatorText(op: UnOp): Bytes {
  switch (op) {
    case UnOp.Plus:
      return letters("+");
    case UnOp.Minus:
      return letters("-");
    case UnOp.BitNot:
      return letters("~");
    case UnOp.Not:
      return letters("!");
    case UnOp.Typeof:
      return letters("typeof");
    case UnOp.Void:
      return letters("void");
    case UnOp.Delete:
      return letters("delete");
    case UnOp.PreInc:
    case UnOp.PostInc:
      return letters("++");
    default:
      return letters("--");
  }
}

const enum SignatureKind {
  Call,
  Construct,
  Method,
  GetAccessor,
  SetAccessor,
  FunctionType,
  ConstructorType,
}

/** `CompositeSymbolIdentity`: what the instantiations of one anonymous type have in common. */
const enum IdentityKind {
  Origin,
  Instance,
  Function,
  /** A conditional type, or a deferred type reference. */
  Node,
  /** The symbol whose first declaration starts there (`Shape.symbolDeclaredAt`). */
  Declaration,
  Type,
}
type Identity =
  | { readonly kind: IdentityKind.Origin; readonly value: Origin }
  | { readonly kind: IdentityKind.Instance; readonly value: Sym }
  | { readonly kind: IdentityKind.Function; readonly first: FileId; readonly second: FnId }
  | { readonly kind: IdentityKind.Node; readonly first: FileId; readonly second: TypeNodeId }
  | { readonly kind: IdentityKind.Declaration; readonly first: FileId; readonly second: u32 }
  | { readonly kind: IdentityKind.Type; readonly value: TypeId };

/**
 * An object literal is one symbol, no matter which type has it: fresh, regular, widened, or
 * created from one of those.
 */
function identityForObjectLiteral(file: FileId, literal: ExprId): Identity {
  "use inline";
  const createdBy: ObjectLiteralCheck = { kind: ObjectLiteralCheckKind.ForParent };
  return {
    kind: IdentityKind.Origin,
    value: { kind: OriginKind.WidenedLiteral, first: file, second: literal, third: false, part3: false, part4: createdBy, part5: false },
  };
}

/** `yieldModuleSymbol` of `lookupSymbolChain` */
export const enum YieldModuleSymbol {
  No,
  Yes,
}

/** The node that `createAccessFromSymbolChain` creates, as printed. */
class Access implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    /**
     * For an `IndexedAccessTypeNode`: where in `text` the `ObjectType` of
     * `getTopmostIndexedAccessType(node)` ends, and where that node ends. `null` for an entity name.
     */
    readonly topmostIndexedAccess: [usize, usize] | null,
  ) {}
}

/** A parameter symbol of a signature. */
export class Parameter implements Value {
  constructor(
    readonly name: Pinned<Buf>,
    /** `len(symbol.Name)` */
    readonly nameLength: usize,
    readonly ty: TypeId,
    readonly optional: boolean,
    readonly rest: boolean,
    readonly declaration: [FileId, ParamId] | null,
  ) {}

  clone(): Parameter {
    return new Parameter(this.name.clone(), this.nameLength, this.ty, this.optional, this.rest, this.declaration);
  }
}

/** `ReverseMappedSymbolLinks` */
class ReverseMappedProperty implements Value {
  constructor(
    readonly owner: TypeId,
    readonly name: SemaAtom,
    readonly propertyType: TypeId,
    readonly mapped: [FileId, TypeNodeId] | null,
  ) {}
}

/** The syntax of the name in one declaration of a property. */
class PropertyNameSyntax implements Value {
  constructor(
    readonly isString: boolean,
    readonly isSingleQuoted: boolean,
    /** True if the property has a `nameType`. */
    readonly isComputed: boolean,
  ) {}
}

/**
 * A call of `ReportCyclicStructureError`, `ReportInaccessibleThisError`, `ReportInaccessibleUniqueSymbolError`,
 * `ReportLikelyUnsafeImportRequiredError`, `ReportNonSerializableProperty` or
 * `ReportPrivateInBaseOfClassExpression`. These are the reports that a `wrappingTracker` defers (`deferredReports`).
 */
export const enum ReportKind {
  CyclicStructure,
  InaccessibleThis,
  InaccessibleUniqueSymbol,
  /** The specifier, and the name of the symbol. */
  LikelyUnsafeImportRequired,
  NonSerializableProperty,
  PrivateInBaseOfClassExpression,
}
export type Report =
  | { readonly kind: ReportKind.CyclicStructure }
  | { readonly kind: ReportKind.InaccessibleThis }
  | { readonly kind: ReportKind.InaccessibleUniqueSymbol }
  | { readonly kind: ReportKind.LikelyUnsafeImportRequired; readonly first: Pinned<Buf>; readonly second: Pinned<Buf> }
  | { readonly kind: ReportKind.NonSerializableProperty; readonly value: Pinned<Buf> }
  | { readonly kind: ReportKind.PrivateInBaseOfClassExpression; readonly value: Pinned<Buf> };

/** `TrackedSymbolArgs` */
class TrackedSymbolArgs implements Value {
  constructor(
    readonly symbol: Sym,
    readonly enclosingDeclaration: Enclosing | null,
    readonly meaning: SymFlags,
  ) {}
}

/** `recoveryBoundary` */
class RecoveryBoundary implements Value {
  constructor(
    /**
     * Set by a report, and where the visitor permanently fails on a node. Otherwise the visitor
     * returns `null`.
     */
    public hadError: boolean,
    readonly trackedSymbols: Inline<Pinned<Vec<TrackedSymbolArgs>>>,
    readonly deferredReports: Inline<Pinned<Vec<Report>>>,
    readonly oldTrackedSymbols: Inline<Pinned<Vec<TrackedSymbolArgs>>>,
    public oldEncounteredError: boolean,
    public oldApproximateLength: usize,
  ) {}

  moved(): RecoveryBoundary {
    return new RecoveryBoundary(
      this.hadError,
      this.trackedSymbols.moved(),
      this.deferredReports.moved(),
      this.oldTrackedSymbols.moved(),
      this.oldEncounteredError,
      this.oldApproximateLength,
    );
  }

  become(this: Pinned<RecoveryBoundary>, other: RecoveryBoundary): void {
    this.hadError = other.hadError;
    this.trackedSymbols.become(other.trackedSymbols);
    this.deferredReports.become(other.deferredReports);
    this.oldTrackedSymbols.become(other.oldTrackedSymbols);
    this.oldEncounteredError = other.oldEncounteredError;
    this.oldApproximateLength = other.oldApproximateLength;
  }
}

/** `SerializedTypeEntry` */
export class SerializedTypeEntry implements Value {
  constructor(
    readonly node: Inline<Pinned<Node>>,
    /** `Printer.indent` where it was created. */
    public indent: usize | null,
    public truncating: boolean,
    public addedLength: usize,
    readonly trackedSymbols: Inline<Pinned<Vec<TrackedSymbolArgs>>>,
  ) {}

  moved(): SerializedTypeEntry {
    return new SerializedTypeEntry(this.node.moved(), this.indent, this.truncating, this.addedLength, this.trackedSymbols.moved());
  }

  become(this: Pinned<SerializedTypeEntry>, other: SerializedTypeEntry): void {
    this.node.become(other.node);
    this.indent = other.indent;
    this.truncating = other.truncating;
    this.addedLength = other.addedLength;
    this.trackedSymbols.become(other.trackedSymbols);
  }

  swapWith(this: Pinned<SerializedTypeEntry>, other: Pinned<SerializedTypeEntry>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone(this: Pinned<SerializedTypeEntry>): SerializedTypeEntry {
    return new SerializedTypeEntry(this.node.clone(), this.indent, this.truncating, this.addedLength, this.trackedSymbols.clone());
  }
}

/** The locals of `visitAndTransformType` that outlive the `transform` call. */
class TypeVisit implements Value {
  constructor(
    readonly ty: TypeId,
    readonly identity: Identity | null,
    /** The key of the result among the `serializedTypes`. */
    readonly key: [Enclosing, ExprId | null, TypeId, u32] | null,
    /** The previous value of `Printer.symbolDepth` for `identity`. */
    readonly depth: u32,
    readonly previousTrackedSymbols: Inline<Pinned<Vec<TrackedSymbolArgs>>>,
    readonly startLength: usize,
  ) {}
}

/** The value `enterNewScope` returns, used to leave the scope. */
export class OuterScope implements Value {
  constructor(
    public typeParameterNames: usize,
    readonly typeParameterNameCounts: usize,
    readonly typeParameterSymbolList: usize,
    readonly fakeScopeTypeParameters: usize,
    readonly fakeScopeParameters: usize,
    readonly enclosingDeclaration: Enclosing | null,
    readonly hasFakeScope: [boolean, boolean],
    public mapper: MapperId,
  ) {}

  copy(): OuterScope {
    return new OuterScope(
      this.typeParameterNames,
      this.typeParameterNameCounts,
      this.typeParameterSymbolList,
      this.fakeScopeTypeParameters,
      this.fakeScopeParameters,
      this.enclosingDeclaration,
      this.hasFakeScope,
      this.mapper,
    );
  }
}

/** `NodeBuilderImpl` and its `NodeBuilderContext`. */
export class Printer implements Value {
  constructor(
    readonly c: Checker,
    /** `Checker.stackInUse` when it began. */
    readonly stackInUseBelow: int,
    public flags: u32,
    /**
     * True if the output is what the declaration transformer produces for a node of the file
     * (`visitDeclarationSubtree`), not what the node builder produces to print a type
     * (`getExistingNodeTreeVisitor`). The two differ only slightly.
     */
    public isTransformer: boolean,
    /** `PrinterOptions.NeverAsciiEscape` */
    public neverAsciiEscape: boolean,
    /**
     * `writer.GetIndent()` for the current line. `null` if everything is printed on one line
     * (`SingleLineStringWriter`).
     */
    public indent: usize | null,
    /** `containerPos`, among the type nodes the transformer reuses. `usize::MAX` is tsgo's -1. */
    public containerPos: usize,
    public approximateLength: usize,
    public truncating: boolean,
    /**
     * Where the text of each type is cut. A text is written twice into that of `{ a: T, b: T }`, so whole texts could
     * be 2^n bytes long.
     */
    public longestText: usize,
    readonly visitedTypes: Inline<Pinned<Vec<TypeId>>>,
    readonly symbolDepth: Inline<Pinned<Vec<[Identity, u32]>>>,
    readonly inferTypeParameters: Inline<Pinned<Vec<TypeId>>>,
    readonly reverseMappedStack: Inline<Pinned<Vec<ReverseMappedProperty>>>,
    /** The mapper of the innermost instantiated signature being printed. */
    public mapper: MapperId,
    /** `enclosingSymbolTypes` for signature declarations: the return type of each, while it's printed from its syntax. */
    readonly enclosingSymbolTypes: Inline<Pinned<Vec<[[FileId, FnId], TypeId]>>>,
    /** `enclosingDeclaration`: the scope from which names are resolved. `null` in error messages. */
    public enclosingDeclaration: Enclosing | null,
    /** The expression that is the enclosing declaration of `typeToStringEx`. */
    public enclosingExpression: ExprId | null,
    /** `SymbolTrackerImpl.inner`, beneath all the `wrappingTracker`s. */
    public tracker: SymbolTracker | null,
    /** `wrappingTracker.bound` of each of those. */
    readonly boundaries: Inline<Pinned<Records<RecoveryBoundary>>>,
    /** `suppressReportInferenceFallback` */
    public suppressReportInferenceFallback: boolean,
    public reportedDiagnostic: boolean,
    public encounteredError: boolean,
    readonly trackedSymbols: Inline<Pinned<Vec<TrackedSymbolArgs>>>,
    /**
     * `links.serializedTypes` of the nodes, and in the node builders, that last as long as this
     * printer. See `serializedTypesOf`.
     */
    readonly serializedTypes: Inline<
      Pinned<
        HashMap<
          [Enclosing, ExprId | null, TypeId, u32],
          Pinned<SerializedTypeEntry>,
          typeof OfEnclosingAndMaybeU32AndU32AndU32,
          Records<SerializedTypeEntry>
        >
      >
    >,
    /**
     * True if a block for the parameters (first flag) or for the type parameters (second flag) is
     * among the enclosing declarations (`fakeScopeForSignatureDeclaration`).
     */
    readonly hasFakeScope: Inline<Lasting<boolean[]>, 2>,
    /** Number of synthetic blocks created. */
    public fakeScopeCount: u32,
    /**
     * `typeParameterNames` and `typeParameterNamesByText`. A later entry shadows an earlier one,
     * here and in the next two.
     */
    readonly typeParameterNames: Inline<Pinned<Vec<[TypeId, Pinned<Buf>]>>>,
    /** `typeParameterNamesByTextNextNameCount` */
    readonly typeParameterNameCounts: Inline<Pinned<Vec<[Pinned<Buf>, u32]>>>,
    /** `typeParameterSymbolList` */
    readonly typeParameterSymbolList: Inline<Pinned<Vec<Sym>>>,
    /**
     * The locals of the fake scopes that `enterNewScope` puts in front of `enclosingDeclaration`
     * and that a type lookup finds: type parameters, and parameters that share a symbol with a
     * type parameter. `null` for such a parameter after `instantiateSymbol`.
     */
    readonly fakeScopeTypeParameters: Inline<Pinned<Vec<[Pinned<Buf>, TypeId | null]>>>,
    /**
     * The locals of the parameters' fake scope, as a value lookup finds them. `null` for a symbol
     * that `instantiateSymbol` created, and for a rest parameter that's expanded, which has the flag.
     */
    readonly fakeScopeParameters: Inline<Pinned<Vec<[SemaAtom, Sym | null, boolean]>>>,
  ) {}

  text(this: Pinned<Printer>, name: SemaAtom): Buf {
    return Buf.of(check_Atoms(this.c).bytes(name));
  }

  /** `emitLiteral` for a string literal that has no `EFNoAsciiEscaping`. */
  stringLiteral(this: Pinned<Printer>, text: Bytes, quote: u8): Buf {
    "use inline";
    return quoted(text, quote, !this.neverAsciiEscape);
  }

  /** `b.ctx.tracker.TrackSymbol(symbol, b.ctx.enclosingDeclaration, meaning)` */
  trackSymbol(this: Pinned<Printer>, symbol: Sym, meaning: SymFlags): void {
    this.track(new TrackedSymbolArgs(symbol, this.enclosingDeclaration, meaning));
  }

  /** `wrappingTracker.TrackSymbol`, `SymbolTrackerImpl.TrackSymbol` */
  track(this: Pinned<Printer>, tracked: TrackedSymbolArgs): void {
    const tracker = this.tracker;
    if (tracker === null) return;
    const last = this.boundaries.length - 1;
    if (this.boundaries.length > 0) {
      const boundary = this.boundaries.room[last];
      boundary.trackedSymbols.push(tracked);
    } else if (tracker.trackSymbol(this.c, tracked.symbol, tracked.enclosingDeclaration, tracked.meaning)) {
      this.reportedDiagnostic = true;
      return;
    }
    // `trackedSymbols` never contains type parameters.
    if ((checkerFlagsOf(this.c, tracked.symbol) & SYM_FLAGS_TYPE_PARAMETER) === 0) this.trackedSymbols.push(tracked);
  }

  /** Handles the calls that `Report` represents the way `wrappingTracker` and `SymbolTrackerImpl` do. */
  report(this: Pinned<Printer>, report: Report): void {
    // `onDiagnosticReported`
    this.reportedDiagnostic = true;
    // `markError`
    const last = this.boundaries.length - 1;
    if (this.boundaries.length > 0) {
      const boundary = this.boundaries.room[last];
      boundary.hadError = true;
      if (this.tracker !== null) {
        boundary.deferredReports.push(report);
        return;
      }
      return;
    }
    const tracker = this.tracker;
    if (tracker !== null) tracker.report(this.c, report);
  }

  /** `bound.markError(nil)` */
  markError(this: Pinned<Printer>): void {
    "use inline";
    const last = this.boundaries.length - 1;
    if (this.boundaries.length > 0) {
      const boundary = this.boundaries.room[last];
      boundary.hadError = true;
    }
  }

  /** `bound.hadError` */
  hadError(this: Pinned<Printer>): boolean {
    "use inline";
    return this.boundaries.length > 0 && this.boundaries.room[this.boundaries.length - 1].hadError;
  }

  /** `ReportInferenceFallback`, which isn't deferred. */
  reportInferenceFallback(this: Pinned<Printer>, file: FileId, node: SemaNodeNode): void {
    "use inline";
    const tracker = this.tracker;
    if (tracker !== null) tracker.reportInferenceFallback(this.c, file, node);
  }

  /** `exitContextCheck` */
  exitContextCheck(this: Pinned<Printer>): void {
    "use inline";
    if (this.truncating && (this.flags & NO_TRUNCATION) !== 0) {
      const tracker = this.tracker;
      if (tracker !== null) tracker.reportTruncationError(this.c);
    }
  }

  /** `createRecoveryBoundary` */
  createRecoveryBoundary(this: Pinned<Printer>): void {
    "use inline";
    const oldTrackedSymbols = pinned(this.trackedSymbols.taken());
    this.boundaries.push(
      new RecoveryBoundary(
        /* hadError */ false,
        /* trackedSymbols */ new Vec<TrackedSymbolArgs>(),
        /* deferredReports */ new Vec<Report>(),
        oldTrackedSymbols.moved(),
        this.encounteredError,
        this.approximateLength,
      ),
    );
  }

  /** `finalizeBoundary`. `hadError` means the visitor returned `null`. */
  finalizeBoundary(this: Pinned<Printer>, hadError: boolean): boolean {
    if (this.boundaries.length === 0) return !hadError;
    const boundary = this.boundaries.pop();
    this.trackedSymbols.become(boundary.oldTrackedSymbols.moved());
    this.encounteredError = boundary.oldEncounteredError;
    this.approximateLength = boundary.oldApproximateLength;
    for (const report of boundary.deferredReports.all()) this.report(report);
    if (hadError || boundary.hadError) return false;
    for (const tracked of boundary.trackedSymbols.all()) this.track(tracked);
    return true;
  }

  /** `startRecoveryScope`: `trackedSymbolsTop`, `unreportedErrorsTop` */
  startRecoveryScope(this: Pinned<Printer>): [usize, usize] {
    "use inline";
    const unreportedErrorsTop = this.boundaries.length > 0 ? this.boundaries.room[this.boundaries.length - 1].deferredReports.length : 0;
    return [this.trackedSymbols.length, unreportedErrorsTop];
  }

  /** `endRecoveryScope`. It drops the context's symbols, not the boundary's, which stay tracked. */
  endRecoveryScope(this: Pinned<Printer>, state: [usize, usize]): void {
    this.trackedSymbols.truncate(state[0]);
    const last = this.boundaries.length - 1;
    if (this.boundaries.length > 0) {
      const boundary = this.boundaries.room[last];
      boundary.hadError = false;
      boundary.deferredReports.truncate(state[1]);
    }
  }

  /** `typeToTypeNode(t)` under `suppressReportInferenceFallback` */
  typeToNodeWithoutInferenceFallback(this: Pinned<Printer>, ty: TypeId): Node {
    "use inline";
    const suppressed = this.suppressReportInferenceFallback;
    this.suppressReportInferenceFallback = true;
    const node = pinned(this.typeToNode(ty));
    this.suppressReportInferenceFallback = suppressed;
    return node.moved();
  }

  /** `checkTruncationLength` */
  checkTruncationLength(this: Pinned<Printer>): boolean {
    "use inline";
    if (this.truncating) return true;
    const maximum = (this.flags & NO_TRUNCATION) !== 0 ? NO_TRUNCATION_MAXIMUM_TRUNCATION_LENGTH : DEFAULT_MAXIMUM_TRUNCATION_LENGTH;
    this.truncating = this.approximateLength > maximum;
    return this.truncating;
  }

  /** `...`. Without truncation it's `any` with a comment, and comments are only emitted to a declaration file. */
  elision(this: Pinned<Printer>): Node {
    if ((this.flags & NO_TRUNCATION) === 0) {
      const base = pinned(Node.simple(letters("...")));
      return new Node(base.text.moved(), base.precedence, /* reference */ Buf.ofText("..."), base.types.moved(), base.inExtends);
    }
    return Node.simple(this.indent !== null ? ELIDED : letters("any"));
  }

  /** `... n more ...` */
  moreElided(this: Pinned<Printer>, count: usize): Node {
    if ((this.flags & NO_TRUNCATION) !== 0) return Node.simple(letters("any"));
    return Node.simpleBuf(concat(letters("... "), itoa<usize>(count), letters(" more ...")));
  }

  /** `createElidedInformationPlaceholder` */
  elidedInformationPlaceholder(this: Pinned<Printer>): Node {
    "use inline";
    this.approximateLength += 3;
    return this.elision();
  }

  /** `typeToTypeNode` */
  typeToNode(this: Pinned<Printer>, ty: TypeId): Node {
    if (isStackLowForPrinting(this.c)) {
      noteElidedForLackOfStack(this.c, this.stackInUseBelow);
      return this.elidedInformationPlaceholder();
    }
    return this.typeToNodeWorker(ty);
  }

  typeToNodeWorker(this: Pinned<Printer>, ty: TypeId): Node {
    const ty2 = (this.flags & NO_TYPE_REDUCTION) === 0 ? reduced(this.c, ty) : ty;
    const it = data(this.c, ty2).it;
    switch (it.kind) {
      case TypeDataKind.Intrinsic: {
        const intrinsic = it.value;
        let text: Bytes;
        let length: usize;
        switch (intrinsic) {
          case Intrinsic.Unresolved:
          case Intrinsic.Any:
          case Intrinsic.Error:
          case Intrinsic.Auto:
          case Intrinsic.Wildcard:
          case Intrinsic.NonInferrableAny:
            text = letters("any");
            length = 3;
            break;
          case Intrinsic.IntrinsicMarker:
            text = letters("intrinsic");
            length = 3;
            break;
          case Intrinsic.Unknown:
            text = letters("unknown");
            length = 0;
            break;
          case Intrinsic.Never:
          case Intrinsic.SilentNever:
          case Intrinsic.UnreachableNever:
          case Intrinsic.ImplicitNever:
          case Intrinsic.UniqueLiteral:
            text = letters("never");
            length = 5;
            break;
          case Intrinsic.Void:
            text = letters("void");
            length = 4;
            break;
          case Intrinsic.Undefined:
          case Intrinsic.Missing:
          case Intrinsic.UndefinedWidening:
            text = letters("undefined");
            length = 9;
            break;
          case Intrinsic.Null:
          case Intrinsic.NullWidening:
            text = letters("null");
            length = 4;
            break;
          case Intrinsic.String:
            text = letters("string");
            length = 6;
            break;
          case Intrinsic.Number:
            text = letters("number");
            length = 6;
            break;
          case Intrinsic.BigInt:
            text = letters("bigint");
            length = 6;
            break;
          case Intrinsic.Symbol:
            text = letters("symbol");
            length = 6;
            break;
          default:
            text = letters("object");
            length = 6;
            break;
        }
        this.approximateLength += length;
        return Node.simple(text);
      }
      case TypeDataKind.Union: {
        if (checkerIsBoolean(this.c, ty2) && storedAlias(this.c, ty2) === null) {
          this.approximateLength += 7;
          return Node.simple(letters("boolean"));
        }
        const members = it.value;
        const enumeration = this.enumOfMembers(ty2, members);
        if (enumeration !== null) return this.symbolToTypeNode(enumeration, false, new Records<Node>());
        break;
      }
      case TypeDataKind.EnumLit:
        return this.enumMemberToNode(ty2, it.member);
      case TypeDataKind.Enum: {
        const symbol = it.symbol;
        if ((this.c.files.flags(symbol) & SYM_FLAGS_ENUM_MEMBER) !== 0) return this.enumMemberToNode(ty2, symbol);
        return this.symbolToTypeNode(symbol, false, new Records<Node>());
      }
      case TypeDataKind.StringLit: {
        const value = it.value;
        const text = check_Atoms(this.c).bytes(value);
        this.approximateLength += text.length + 2;
        return Node.simpleBuf(quoted(text, ch('"'), false));
      }
      case TypeDataKind.NumberLit: {
        const text = pinned(numberToString(floatOf(it.bits)));
        this.approximateLength += text.length;
        return Node.simpleBuf(text);
      }
      case TypeDataKind.BigIntLit: {
        const { text, negative } = it;
        const digits = pinned(this.text(text));
        const digits2 = stripSuffix(digits.bytes(), "n") ?? digits.bytes();
        const sign = negative ? letters("-") : NOTHING;
        this.approximateLength += sign.length + digits2.length + 1;
        return Node.simpleBuf(concat(sign, digits2, letters("n")));
      }
      case TypeDataKind.BoolLit: {
        const value = it.value;
        this.approximateLength += value ? 4 : 5;
        return Node.simple(value ? letters("true") : letters("false"));
      }
      case TypeDataKind.UniqueSymbol: {
        const { symbol, name } = it;
        if ((this.flags & ALLOW_UNIQUE_ES_SYMBOL_TYPE) === 0) {
          const sym = symbolOfUniqueSymbol(this.c, symbol, name);
          if (sym !== null && this.isValueSymbolAccessible(sym)) {
            this.approximateLength += 6;
            return this.symbolToTypeNode(sym, true, new Records<Node>());
          }
          this.report({ kind: ReportKind.InaccessibleUniqueSymbol });
        }
        this.approximateLength += 13;
        return Node.new(letters("unique symbol"), TYPE_OPERATOR);
      }
      case TypeDataKind.ThisParam:
        if ((this.flags & IN_OBJECT_TYPE_LITERAL) !== 0) {
          if ((this.flags & ALLOW_THIS_IN_OBJECT_LITERAL) === 0) this.encounteredError = true;
          this.report({ kind: ReportKind.InaccessibleThis });
        }
        this.approximateLength += 4;
        return Node.simple(letters("this"));
      case TypeDataKind.UnresolvedName: {
        const name = it.name;
        const args = it.args;
        // `typeToTypeNode`: an `any` with an alias is printed as the alias.
        const name2 = pinned(this.text(name));
        const arguments_ = pinned(this.mapToTypeNodes(args, false));
        const buffer = pinned(typeArgumentsText(arguments_));
        const text = pinned(concat(name2.bytes(), buffer.bytes()));
        // `symbolToEntityNameNode`: a qualified name for a symbol that has a parent.
        const isIdentifier = !containsChar(name2.bytes(), ch("."));
        const base = pinned(Node.simpleBuf(text));
        return new Node(
          base.text.moved(),
          base.precedence,
          /* reference */ isIdentifier ? name2 : null,
          base.types.moved(),
          base.inExtends,
        );
      }
    }
    const alias = aliasOfType(this.c, ty2);
    if (alias !== null) {
      const [alias2, arguments_] = alias;
      if ((this.flags & USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE) !== 0 || this.isTypeSymbolAccessible(alias2)) {
        const arguments2 = pinned(this.mapToTypeNodes(arguments_.all(), false));
        return this.symbolToTypeNode(alias2, false, arguments2);
      }
    }
    // `t.AsTypeReference().node != nil`
    const reference = checkerTypes(this.c).deferred(ty2);
    const nodeOfReference: Identity | null =
      reference !== null ? { kind: IdentityKind.Node, first: reference.file, second: reference.node } : null;
    const it2 = data(this.c, ty2).it;
    switch (it2.kind) {
      case TypeDataKind.Ref: {
        const target = it2.target;
        if (nodeOfReference !== null) {
          return this.visitAndTransformType(ty2, nodeOfReference, (printer, ty) => {
            const args = typeArguments(printer.c, ty);
            return printer.typeReferenceToNode(ty, target, args);
          });
        }
        const target2 = it2.target;
        const args = typeArguments(this.c, ty2);
        return this.typeReferenceToNode(ty2, target2, args);
      }
      case TypeDataKind.Tuple: {
        const flags = it2.flags;
        const readonly = it2.readonly;
        if (nodeOfReference !== null) {
          return this.visitAndTransformType(ty2, nodeOfReference, (printer, ty) => {
            const elems = typeArguments(printer.c, ty);
            return printer.tupleToNode(elems, flags, readonly);
          });
        }
        const flags2 = it2.flags;
        const readonly2 = it2.readonly;
        const elems = typeArguments(this.c, ty2);
        return this.tupleToNode(elems, flags2, readonly2);
      }
      case TypeDataKind.TypeParam:
        return this.typeParameterToNode(ty2);
      case TypeDataKind.Marker: {
        if (it2.value.kind === MarkerKind.Restrictive) return this.typeToNode(it2.value.value);
        const marker = it2.value;
        return Node.simpleBuf(this.nameOfMarker(marker));
      }
      case TypeDataKind.Union:
        return this.unionToNode(ty2);
      case TypeDataKind.Intersection: {
        const members = it2.value;
        return this.intersectionToNode(members);
      }
      case TypeDataKind.Anon:
      case TypeDataKind.Fns:
      case TypeDataKind.Synth:
      case TypeDataKind.ReverseMapped:
        return this.anonymousTypeToNode(ty2);
      case TypeDataKind.EvolvingArray: {
        const element = it2.value;
        // `getFinalArrayType`
        const element2 = element === TYPE_ID_NEVER ? TYPE_ID_ANY : element;
        const array = arrayOf(this.c, element2);
        return this.typeToNode(array);
      }
      case TypeDataKind.Keyof: {
        const of = it2.value;
        this.approximateLength += 6;
        const of2 = pinned(this.typeToNode(of));
        const buffer = pinned(of2.emit(TYPE_OPERATOR));
        return Node.newBuf(concat(letters("keyof "), buffer.bytes()), TYPE_OPERATOR);
      }
      case TypeDataKind.Template: {
        const texts = it2.texts;
        const types = it2.types;
        return this.templateToNode(texts, types);
      }
      case TypeDataKind.StringMapping: {
        const kind = it2.what;
        const of2 = pinned(this.typeToNode(it2.ty));
        return this.intrinsicAliasToNode(stringMappingName(kind), of2);
      }
      case TypeDataKind.Substitution: {
        const { base, constraint } = it2;
        const base2 = pinned(this.typeToNode(base));
        if (constraint !== TYPE_ID_UNKNOWN) return base2.moved();
        const noInfer = getGlobalTypeAliasSymbol(this.c, NoInfer, 1, false);
        if (noInfer !== null) return this.symbolToTypeNode(noInfer, false, recordsOver<Node>(recordsOf<Node>([base2])));
        return base2.moved();
      }
      case TypeDataKind.IndexedAccess: {
        const { obj, index } = it2;
        const object = pinned(this.typeToNode(obj));
        const index2 = pinned(this.typeToNode(index));
        this.approximateLength += 2;
        const buffer = pinned(object.emit(POSTFIX));
        return Node.newBuf(concat(buffer.bytes(), letters("["), index2.text.bytes(), letters("]")), POSTFIX);
      }
      case TypeDataKind.Cond: {
        const { file, node } = it2;
        const identity: Identity | null = { kind: IdentityKind.Node, first: file, second: node };
        return this.visitAndTransformType(ty2, identity, (printer, ty) => printer.conditionalTypeToNode(ty, file, node));
      }
      default:
        // Handled above.
        return Node.simple(letters("any"));
    }
  }

  /** `IsSymbolAccessible(symbol, enclosingDeclaration, meaning, false)` */
  isSymbolAccessible(this: Pinned<Printer>, symbol: Sym, meaning: SymFlags): boolean {
    "use inline";
    const at = this.enclosingDeclaration;
    if (at !== null) return isSymbolAccessibleAt(this.c, symbol, meaning, false, at);
    return true;
  }

  /** `IsValueSymbolAccessible(symbol, enclosingDeclaration)` */
  isValueSymbolAccessible(this: Pinned<Printer>, symbol: Sym): boolean {
    "use inline";
    return this.isSymbolAccessible(symbol, SYM_FLAGS_VALUE);
  }

  /** `IsTypeSymbolAccessible(symbol, enclosingDeclaration)` */
  isTypeSymbolAccessible(this: Pinned<Printer>, symbol: Sym): boolean {
    const at = this.enclosingDeclaration;
    if (at !== null) return isTypeSymbolAccessibleAt(this.c, symbol, at);
    return true;
  }

  /** `getTypeAliasForTypeLiteral` */
  typeAliasForTypeLiteral(this: Pinned<Printer>, ty: TypeId): Sym | null {
    // A function type and a mapped type have the symbol of a type literal too.
    let file: u32;
    const data2 = data(this.c, ty);
    let node: u32;
    if (
      data2.it.kind === TypeDataKind.Anon &&
      (data2.it.origin.kind === OriginKind.TypeLiteral || data2.it.origin.kind === OriginKind.Mapped)
    ) {
      const { first: file2, second: node2 } = data2.it.origin;
      file = file2;
      node = node2;
    } else if (data2.it.kind === TypeDataKind.Fns) {
      const all = data2.it.decls;
      if (all.length === 0) return null;
      const [file2, func] = all[0];
      const owner = checkerBound(this.c, file2).fns[func].owner;
      if (owner.kind === FnOwnerKind.Type) {
        const ownerNode = owner.value;
        file = file2;
        node = ownerNode;
      } else {
        return null;
      }
    } else {
      return null;
    }
    const aliases = checkerHir(this.c, file).aliases;
    const index = positionFrom(0, aliases.length, i => aliases[i].ty === node);
    if (index === null) return null;
    // An `@typedef` is a `KindJSTypeAliasDeclaration`.
    if ((aliases[index].flags & FLAGS_REPARSED) !== 0) return null;
    const symbol = checkerBound(this.c, file).aliasSymbol[index];
    return symbolIdIsSome(symbol) ? this.c.files.sym(file, symbol) : null;
  }

  /** `symbolToTypeNode` of `Uppercase` and the like, with one type argument. */
  intrinsicAliasToNode(this: Pinned<Printer>, name: Bytes, argument: Pinned<Node>): Node {
    this.approximateLength += 2 * (name.length + 1);
    const base = pinned(Node.simpleBuf(concat(name, letters("<"), argument.text.bytes(), letters(">"))));
    return new Node(base.text.moved(), base.precedence, /* reference */ Buf.of(name), base.types.moved(), base.inExtends);
  }

  /** The name of a type parameter that has no symbol. */
  nameOfMarker(this: Pinned<Printer>, marker: Marker): Buf {
    const parameter = this.c.varianceTypeParameter;
    if (marker.kind === MarkerKind.SuperForCheck && atomIsSome(parameter)) {
      const buffer = pinned(this.text(parameter));
      return concat(letters("super-"), buffer.bytes());
    }
    if (marker.kind === MarkerKind.SubForCheck && atomIsSome(parameter)) {
      const buffer = pinned(this.text(parameter));
      return concat(letters("sub-"), buffer.bytes());
    }
    return Buf.ofText("?");
  }

  templateToNode(this: Pinned<Printer>, texts: Lasting<SemaAtom[]>, types: Lasting<TypeId[]>): Node {
    const text = pinned(Buf.ofText("`"));
    for (let i = 0; i < texts.length; i++) {
      const piece = texts[i];
      const piece2 = pinned(this.text(piece));
      escapeString(piece2.bytes(), ch("`"), false, text);
      if (i < types.length) {
        const ty = types[i];
        const node = pinned(this.typeToNode(ty));
        text.addShort(0x7b24n, 2);
        text.add(node.text.bytes());
        text.push(ch("}"));
      }
    }
    text.push(ch("`"));
    this.approximateLength += 2;
    return Node.simpleBuf(text);
  }

  /** `visitAndTransformType` */
  visitAndTransformType(
    this: Pinned<Printer>,
    ty: TypeId,
    identity: Identity | null,
    transform: (a: Pinned<Printer>, b: TypeId) => Pinned<Node>,
  ): Node {
    const beginTypeVisit = this.beginTypeVisit(ty, identity);
    if (beginTypeVisit.kind === ControlFlowKind.Continue) {
      const visit = beginTypeVisit.value;
      const node = transform(this, ty);
      return this.endTypeVisit(visit, node);
    }
    return beginTypeVisit.value.moved();
  }

  /**
   * `b.links.Get(b.ctx.enclosingDeclaration).serializedTypes`. `typeToStringEx` uses one node builder for the life
   * of the checker, every other caller creates a new one, and a synthetic block of `enterNewScope` is a new node.
   */
  serializedTypesOf(
    this: Pinned<Printer>,
    key: [Enclosing, ExprId | null, TypeId, u32],
  ): Pinned<
    HashMap<
      [Enclosing, ExprId | null, TypeId, u32],
      Pinned<SerializedTypeEntry>,
      typeof OfEnclosingAndMaybeU32AndU32AndU32,
      Records<SerializedTypeEntry>
    >
  > {
    "use inline";
    if (key[1] !== null && key[0].fakeScope === 0) return this.c.serializedTypes;
    return this.serializedTypes;
  }

  /** `visitAndTransformType` up to the `transform` call. Returns `Break` with the result if that call isn't needed. */
  beginTypeVisit(this: Pinned<Printer>, ty: TypeId, identity: Identity | null): ControlFlow<Pinned<Node>, Pinned<TypeVisit>> {
    const enclosingDeclaration = this.enclosingDeclaration;
    const key: [Enclosing, ExprId | null, TypeId, u32] | null =
      enclosingDeclaration !== null ? [enclosingDeclaration, this.enclosingExpression, ty, this.flags] : null;
    if (key !== null) {
      const result = this.serializedTypesOf(key);
      const cached = result.lookUp(key);
      if (cached !== undefined) {
        const cached2 = pinned(cached.clone());
        for (const tracked of cached2.trackedSymbols.all()) {
          this.track(tracked);
        }
        this.truncating ||= cached2.truncating;
        this.approximateLength += cached2.addedLength;
        const node = pinned(cached2.node.moved().deepClone());
        const from = cached2.indent;
        const to = this.indent;
        return { kind: ControlFlowKind.Break, value: from !== null && to !== null && from !== to ? pinned(node.indented(from, to)) : node };
      }
    }
    let depth: u32 = 0;
    if (identity !== null) {
      const all = this.symbolDepth.all();
      let entry: One<[Identity, u32]> | null = null;
      for (let i = 0; i < all.length; i++) {
        if (equalsIdentity(all[i][0], identity)) {
          entry = oneOf(all, i);
          break;
        }
      }
      if (entry !== null) {
        depth = entry[0][1];
        if (depth > 10) {
          return { kind: ControlFlowKind.Break, value: this.elidedInformationPlaceholder() };
        }
        entry[0] = [entry[0][0], (depth + 1) >>> 0];
      } else {
        this.symbolDepth.push([identity, 1]);
      }
    }
    this.visitedTypes.push(ty);
    return {
      kind: ControlFlowKind.Continue,
      value: new TypeVisit(ty, identity, key, depth, this.trackedSymbols.taken().moved(), /* startLength */ this.approximateLength),
    };
  }

  /** `visitAndTransformType` from where `transform` has returned `node`. */
  endTypeVisit(this: Pinned<Printer>, visit: Pinned<TypeVisit>, node: Pinned<Node>): Node {
    const { ty, identity, key, depth } = visit;
    const previousTrackedSymbols = pinned(visit.previousTrackedSymbols.moved());
    const startLength = visit.startLength;
    const all: Lasting<Pinned<Buf>[]> = [node.text];
    const bufs = node.types.all();
    const inExtends = node.inExtends;
    const bufs2: Lasting<Pinned<Buf>[]> = inExtends !== null ? [inExtends] : [];
    for (const text of all) {
      text.truncate(this.longestText);
    }
    for (const text of bufs) {
      text.truncate(this.longestText);
    }
    for (const text of bufs2) {
      text.truncate(this.longestText);
    }
    // It's only compared with a maximum, so it needn't grow to 2^n either.
    this.approximateLength = Math.min(this.approximateLength, 2 * NO_TRUNCATION_MAXIMUM_TRUNCATION_LENGTH);
    const addedLength = Math.max(this.approximateLength - startLength, 0);
    const trackedSymbols = pinned(this.trackedSymbols.moved());
    this.trackedSymbols.become(previousTrackedSymbols);
    if (key !== null && !this.reportedDiagnostic && !this.encounteredError) {
      const entry = pinned(new SerializedTypeEntry(node.clone(), this.indent, this.truncating, addedLength, trackedSymbols.moved()));
      this.serializedTypesOf(key).insertSerializedTypeEntry(key, entry);
    }
    this.visitedTypes.retain(given => given !== ty);
    if (identity !== null) {
      const identitys = this.symbolDepth.all();
      let entry: One<[Identity, u32]> | null = null;
      for (let i = 0; i < identitys.length; i++) {
        if (equalsIdentity(identitys[i][0], identity)) {
          entry = oneOf(identitys, i);
          break;
        }
      }
      if (entry !== null) entry[0] = [entry[0][0], depth];
    }
    return node.moved();
  }

  /** Returns the enum whose declared type is the union `ty` of `members`. */
  enumOfMembers(this: Pinned<Printer>, ty: TypeId, members: Lasting<TypeId[]>): Sym | null {
    if (members.length === 0) return null;
    const data2 = data(this.c, members[0]);
    let member: Sym;
    if (data2.it.kind === TypeDataKind.EnumLit) {
      member = data2.it.member;
    } else if (data2.it.kind === TypeDataKind.Enum) {
      member = data2.it.symbol;
    } else {
      return null;
    }
    const parent = this.c.files.parentOfSymbol(member);
    if (parent === null) return null;
    return enumTypeOfMember(this.c, member) === ty ? parent : null;
  }

  /** `E.A`, or `E` if the member is the only member of the enum. */
  enumMemberToNode(this: Pinned<Printer>, ty: TypeId, member: Sym): Node {
    const parent = this.c.files.parentOfSymbol(member);
    if (parent === null) return this.symbolToTypeNode(member, false, new Records<Node>());
    const parentName = pinned(this.symbolToTypeNode(parent, false, new Records<Node>()));
    if (enumTypeOfMember(this.c, member) === ty) return parentName.moved();
    // `InternalSymbolNamePrefix` isn't valid UTF-8.
    const name2 = this.c.files.symbol(member).name;
    const name = name2 === missing ? pinned(Buf.ofText("\xef\xbf\xbdmissing")) : pinned(this.text(name2));
    if (isIdentifierText(name.bytes())) return Node.simpleBuf(concat(parentName.text.bytes(), letters("."), name.bytes()));
    const literal = pinned(this.stringLiteral(name.bytes(), ch('"')));
    if (startsWithText(parentName.text.bytes(), "import("))
      return Node.newBuf(concat(letters("typeof "), parentName.text.bytes(), letters("["), literal.bytes(), letters("]")), POSTFIX);
    return Node.newBuf(concat(letters("(typeof "), parentName.text.bytes(), letters(")["), literal.bytes(), letters("]")), POSTFIX);
  }

  /** `a`, `a.b.c` */
  entityNameText(this: Pinned<Printer>, file: FileId, e: ExprId): Pinned<Buf> | null {
    const kind = fileInCheckedKind(checkerHir(this.c, file), e);
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      return this.text(name);
    }
    if (kind.kind === ExprKindTag.Dot) {
      const { obj, name } = kind;
      const entityNameText2 = this.entityNameText(file, obj);
      if (entityNameText2 === null) return null;
      const buffer = pinned(this.text(name));
      return concat(entityNameText2.bytes(), letters("."), buffer.bytes());
    }
    return null;
  }

  /**
   * `DeclarationNameToString`. The source text is used only for what `node.Text()` lacks, the
   * escapes of an identifier. A name isn't always at `start` (the name of an `@overload` is at
   * the tag), and a missing name still has a token at that position.
   */
  declarationNameToString(this: Pinned<Printer>, file: FileId, name: SemaNodeNode): Buf {
    const rawText = getTextOfNode(this.c, file, name);
    const text = containsChar(rawText, ch("\\")) ? pinned(Buf.of(rawText)) : pinned(this.propertyKeyText(file, name));
    const hir = checkerHir(this.c, file);
    const list = hir.jsdocAsterisks;
    if ((list !== null ? list.all() : []).length === 0) return text.moved();
    // `GetTextOfNode` doesn't skip the `*` before the name.
    const start = hir.start(name);
    const end = endOfNode(this.c, file, name);
    const from = startOfErrorRange(hir, start, end);
    return concat(cut(cowDeref_U8s(hir.text), from, start), text.bytes());
  }

  /**
   * The same for a clone of the name, which the printer emits as its `node.Text()`, so an
   * identifier has its escapes decoded.
   */
  propertyKeyText(this: Pinned<Printer>, file: FileId, name: SemaNodeNode): Buf {
    const hir = checkerHir(this.c, file);
    const text = hir.withText(name);
    const rawText = getTextOfNode(this.c, file, name);
    // `.5`. A name that's missing before a `.` isn't written.
    const withKind = hir.withKind(name);
    const x = rawText.length > 0 ? rawText[0] : null;
    if (x !== null && (x === ch("[") || x === ch('"') || x === ch("'") || (x >= ch("0") && x <= ch("9")))) return Buf.of(rawText);
    if (x !== null && x === ch(".") && 1 < rawText.length && isAsciiDigit(rawText[1])) return Buf.of(rawText);
    if (withKind === Kind.ComputedPropertyName) {
      const data = hir.data(hir.expression(name));
      let buf: Pinned<Buf> | null;
      if (data.kind === NodeDataKind.Expr) {
        buf = this.entityNameText(file, data.value);
      } else {
        // Where there's no text, in the default library, the kind decides. A JSON file has
        // `StringLiteral` for every name, even a bare word.
        // A name that doesn't declare anything (`getDeclarationName`) is printed as in the
        // source: `#x` outside a class.
        buf = null;
      }
      return buf !== null ? concat(letters("["), buf.bytes(), letters("]")) : Buf.ofText("(Missing)");
    }
    if (withKind === Kind.StringLiteral && cowDeref_U8s(hir.text).length === 0) return quoted(this.text(text).bytes(), ch('"'), false);
    if (withKind === Kind.PrivateIdentifier && atomIsSome(text)) return Buf.of(writtenName(this.c, text));
    if (atomIsSome(text) && text !== empty) return this.text(text);
    if (x !== null && x === ch("#")) return Buf.of(rawText);
    return Buf.ofText("(Missing)");
  }

  /** `DeclarationNameToString(GetNameOfDeclaration(decl))` */
  nameOfDeclaration(this: Pinned<Printer>, file: FileId, decl: Decl): Pinned<Buf> | null {
    const hir = checkerHir(this.c, file);
    // `GetNonAssignedNameOfDeclaration`
    let name: SemaNodeNode;
    matched: {
      let e: ExprId;
      switch (decl.kind) {
        case DeclKind.ExportsProperty:
          e = decl.value;
          break;
        case DeclKind.Expando:
          e = decl.value;
          break;
        case DeclKind.Var: {
          const declName = decl.value;
          // This is the name itself. `hir.node(decl)` would go up to the declaration and `name` down again.
          name = hir.node<PatId>(declName, patIdToNode);
          break matched;
        }
        case DeclKind.Param: {
          const declName = decl.value;
          name = hir.node<PatId>(declName, patIdToNode);
          break matched;
        }
        case DeclKind.Require: {
          const declName = decl.value;
          name = hir.node<PatId>(declName, patIdToNode);
          break matched;
        }
        case DeclKind.ExportExpr: {
          const s = decl.value;
          const kind = hir.stmts[s].kind;
          if (kind.kind === StmtKindTag.ExportDefault && hir.exprs[kind.value].kind.kind === ExprKindTag.Ident) {
            const e = kind.value;
            name = hir.node<ExprId>(e, exprIdToNode);
          } else if (kind.kind === StmtKindTag.ExportAssign && hir.exprs[kind.value].kind.kind === ExprKindTag.Ident) {
            const e = kind.value;
            name = hir.node<ExprId>(e, exprIdToNode);
          } else {
            name = NODE_NONE;
          }
          break matched;
        }
        default:
          name = hir.withName(hir.node<Decl>(decl, declToNode));
          break matched;
      }
      return nameOfAssignmentDeclaration(this.c, file, e);
    }
    return nodeIsSome(name) ? this.declarationNameToString(file, name) : null;
  }

  /** `DeclarationNameToString(GetAssignedName(e))`: the name of the declaration that `e` is assigned to. */
  nameOfInitializedVariable(this: Pinned<Printer>, file: FileId, e: ExprId): Pinned<Buf> | null {
    const hir = checkerHir(this.c, file);
    const start = checkerBound(this.c, file).getAssignedName(hir, e);
    if (start === null) return null;
    const end = endOfNameAt(this.c, file, start);
    const all = cowDeref_U8s(hir.text);
    return start <= end && end <= all.length ? Buf.of(cut(all, start, end)) : null;
  }

  /**
   * `ast.FindAncestor(node, isDefaultBindingContext)` for a node in `scope` of `file`: the scope
   * of the ambient module, or that of the file.
   */
  defaultBindingContext(this: Pinned<Printer>, file: FileId, scope: ScopeId): [FileId, ScopeId] {
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    while (scopeIdIsSome(scope)) {
      const enclosing = bound.scopes[scope];
      const kind = enclosing.kind;
      if (kind.kind === ScopeKindTag.Module) {
        const m = kind.value;
        const list = hir.modules;
        const moduleName = (list !== null ? list.all() : [])[m].name;
        if (moduleName.kind !== ModuleNameKind.Ident) return [file, scope];
      }
      scope = enclosing.parent;
    }
    return [file, 0];
  }

  /**
   * `getNameOfSymbolAsWritten` for the class expression, function expression or arrow function `e`, from
   * the point where its declarations turn out to have no name. `anonymous` is the `(Anonymous ..)` text.
   */
  nameOfAnonymousExpression(this: Pinned<Printer>, file: FileId, e: ExprId, anonymous: Bytes): Buf {
    "use inline";
    const name = this.nameOfInitializedVariable(file, e);
    if (name !== null) return name.moved();
    if ((this.flags & ALLOW_ANONYMOUS_IDENTIFIER) === 0) this.encounteredError = true;
    return Buf.of(anonymous);
  }

  /** `getNameOfSymbolAsWritten`. `is_initial` is `FlagsInInitialEntityName`. */
  nameOfSymbolAsWritten(this: Pinned<Printer>, symbol: Sym, isInitial: boolean): Buf {
    const files = this.c.files;
    const decls = files.declsOf(symbol);
    const name = files.symbol(symbol).name;
    if (name === KNOWN_default && (this.flags & USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE) === 0) {
      let holds = !isInitial;
      if (!holds) {
        const all = listDeref<[FileId, Decl]>(decls);
        if (!!(all.length > 0)) {
          const [file, decl] = all[0];
          const at = this.enclosingDeclaration;
          if (at !== null) {
            const scope = checkerBound(this.c, file).scopeOfDeclaration(checkerHir(this.c, file), decl);
            const defaultBindingContext = this.defaultBindingContext(file, scope);
            const defaultBindingContext2 = this.defaultBindingContext(at.file, at.scope);
            holds = !(defaultBindingContext[0] === defaultBindingContext2[0] && defaultBindingContext[1] === defaultBindingContext2[1]);
          } else {
            holds = false;
          }
        } else {
          holds = true;
        }
      }
      if (holds) return Buf.ofText("default");
    }
    const all = listDeref<[FileId, Decl]>(decls);
    let name2: Pinned<Buf> | null = null;
    for (const item of all) {
      const nameOfDeclaration = this.nameOfDeclaration(item[0], item[1]);
      if (nameOfDeclaration !== null) {
        name2 = nameOfDeclaration;
        break;
      }
    }
    if (name2 !== null) return name2.moved();
    const decls2 = listDeref<[FileId, Decl]>(decls);
    const fileId = decls2.length > 0 ? decls2[0] : null;
    if (fileId !== null && fileId[1].kind === DeclKind.Class) {
      const file = fileId[0];
      const class_ = getValueOfDecl(fileId[1]);
      const x = checkerBound(this.c, file).classOwner[class_];
      if (x.kind === ClassOwnerKind.Expr) {
        return this.nameOfAnonymousExpression(file, x.value, letters("(Anonymous class)"));
      }
    } else if (fileId !== null && fileId[1].kind === DeclKind.Fn) {
      const file = fileId[0];
      const function_ = getValueOfDecl(fileId[1]);
      const owner = checkerBound(this.c, file).fns[function_].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        return this.nameOfAnonymousExpression(file, owner.value, letters("(Anonymous function)"));
      }
    } else {
      if (fileId !== null && fileId[1].kind === DeclKind.TypeLiteral) {
        const file = fileId[0];
        const node = getValueOfDecl(fileId[1]);
        return nameOfTypeLiteral(this.c, file, node);
      }
      if (fileId !== null && fileId[1].kind === DeclKind.ObjectLiteral) {
        const file = fileId[0];
        const e = getValueOfDecl(fileId[1]);
        return nameOfObjectLiteral(this.c, file, e);
      }
      if (fileId !== null && fileId[1].kind === DeclKind.File) {
        const file = fileId[0];
        return this.nameOfFileSymbol(file);
      }
    }
    if (atomIsSome(name)) return this.escapeInternalSymbolName(name);
    const decls3 = listDeref<[FileId, Decl]>(decls);
    const fileId2 = decls3.length > 0 ? decls3[0] : null;
    if (fileId2 !== null && fileId2[1].kind === DeclKind.Class) return Buf.ofText("__class");
    if (fileId2 !== null && fileId2[1].kind === DeclKind.Fn) return Buf.ofText("__function");
    return Buf.ofText("__type");
  }

  /**
   * `EscapeInternalSymbolName`. The text of most internal names ends with `=` here, where the
   * original starts with `InternalSymbolNamePrefix`.
   */
  escapeInternalSymbolName(this: Pinned<Printer>, name: SemaAtom): Buf {
    const text = check_Atoms(this.c).bytes(name);
    let rest: Bytes;
    if (
      name === anonymous_function ||
      name === object_literal ||
      name === computed ||
      name === assignment_declaration ||
      name === missing ||
      name === constructor_declaration ||
      name === call_signature ||
      name === construct_signature ||
      name === index_signature ||
      name === type_literal
    ) {
      rest = cut(text, 0, text.length - 1);
    } else {
      const rest2 = stripPrefix(text, "\xfe");
      if (rest2 !== null) {
        rest = rest2;
      } else {
        return Buf.of(text);
      }
    }
    return concat(letters("__"), rest);
  }

  /** `symbol.Name`. Empty for an anonymous symbol. */
  symbolName(this: Pinned<Printer>, symbol: Sym): Buf {
    const files = this.c.files;
    const name = files.symbol(symbol).name;
    const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
    const fileId = all.length > 0 ? all[0] : null;
    if (atomIsSome(name)) return Buf.of(check_Atoms(this.c).bytes(name));
    if (fileId !== null && fileId[1].kind === DeclKind.File) {
      const file = fileId[0];
      return this.nameOfFileSymbol(file);
    }
    return new Buf();
  }

  /** `bindSourceFileAsExternalModule`: a file's symbol is named after its path, in quotes and without the extension. */
  nameOfFileSymbol(this: Pinned<Printer>, file: FileId): Buf {
    const fileName = displayedPath(this.c.files.module(file).path.pretty);
    return concat(letters('"'), removeFileExtension(cowDeref_U8s(fileName)), letters('"'));
  }

  /** `symbolToExpression` of a chain of one, as `symbolToString` has it. */
  symbolToText(this: Pinned<Printer>, symbol: Sym): Buf {
    return this.createExpressionFromSymbolChain([symbol], 0);
  }

  /** `lookupSymbolChain`. `meaning` is `SymFlags::VALUE` or `SymFlags::TYPE`. */
  lookupSymbolChain(this: Pinned<Printer>, symbol: Sym, meaning: SymFlags, yieldModuleSymbol: YieldModuleSymbol): Vec<Sym> {
    this.trackSymbol(symbol, meaning);
    // `lookupSymbolChainWorker`
    const flags = this.c.files.flags(symbol);
    if ((flags & SYM_FLAGS_TYPE_PARAMETER) !== 0 || (this.enclosingDeclaration === null && (this.flags & USE_FULLY_QUALIFIED_TYPE) === 0))
      return vecOf<Sym>([symbol]);
    const chain = this.getSymbolChain(symbol, meaning, yieldModuleSymbol, this.enclosingDeclaration ?? ENCLOSING_NONE);
    return this.withGlobalThis(chain);
  }

  /** Turns the pair that `lookup_symbol_chain_at` returns into a single chain. */
  withGlobalThis(this: Pinned<Printer>, given: [boolean, Pinned<Vec<Sym>>]): Vec<Sym> {
    "use inline";
    const [startsWithGlobalThis, chain] = given;
    if (startsWithGlobalThis) chain.insert(0, this.c.files.globalThisSymbol);
    return chain.moved();
  }

  /**
   * `getSymbolChain` from `at`, which may be a synthetic block created by `enterNewScope`. Its locals
   * only matter if one of them has the name of `symbol`, or of the first symbol of the chain computed
   * without them, because `trySymbolTable` and `needsQualification` don't look up anything else.
   */
  getSymbolChain(
    this: Pinned<Printer>,
    symbol: Sym,
    meaning: SymFlags,
    yieldModuleSymbol: YieldModuleSymbol,
    at: Enclosing,
  ): [boolean, Pinned<Vec<Sym>>] {
    const isValue = meaning === SYM_FLAGS_VALUE;
    const found = lookupSymbolChainAt(this.c, symbol, isValue, yieldModuleSymbol, at, new Vec<[u32, u32, Sym | null]>());
    const first = found[0] ? null : found[1].length > 0 ? found[1].room[0] : null;
    if (at.fakeScope === 0 || (!this.isNameOfFakeLocal(symbol) && !(first !== null && this.isNameOfFakeLocal(first)))) return found;
    const locals = pinned(new Vec<[u32, u32, Sym | null]>());
    // The type parameters' block is nested in the parameters' block. In each, a later entry shadows an earlier one.
    const all = this.fakeScopeTypeParameters.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const [name, parameter] = all[i];
      const name2 = check_Atoms(this.c).lookup(name.bytes());
      if (name2 === null) continue;
      if (locals.all().some(x => x[0] === name2)) continue;
      let symbol2: Sym | null;
      if (parameter !== null) {
        const data2 = data(this.c, parameter);
        if (data2.it.kind === TypeDataKind.TypeParam) {
          const { first: file, second: tp } = data2.it;
          const id = checkerBound(this.c, file).typeParamSymbol[tp];
          symbol2 = symbolIdIsSome(id) ? new Sym(file, id) : null;
        } else {
          symbol2 = null;
        }
      } else {
        symbol2 = null;
      }
      locals.push([name2, SYM_FLAGS_TYPE_PARAMETER, symbol2]);
    }
    const typeParameters = locals.length;
    const syms = this.fakeScopeParameters.all();
    for (let i = syms.length - 1; i >= 0; i--) {
      const [name, parameter] = syms[i];
      if (!anyFrom(typeParameters, locals.length, i2 => locals.room[i2][0] === name))
        locals.push([name, SYM_FLAGS_FUNCTION_SCOPED_VARIABLE, parameter]);
    }
    return lookupSymbolChainAt(this.c, symbol, isValue, yieldModuleSymbol, at, locals);
  }

  isNameOfFakeLocal(this: Pinned<Printer>, symbol: Sym): boolean {
    const name = this.c.files.symbol(symbol).name;
    if (atomIsNone(name)) return false;
    const text = check_Atoms(this.c).bytes(name);
    const all = this.fakeScopeParameters.all();
    const bufs = this.fakeScopeTypeParameters.all();
    return all.some(x => x[0] === name) || bufs.some(x => isSame(x[0].bytes(), text));
  }

  /** `typeParametersToTypeParameterDeclarations`, as printed: `<T, U>`, or nothing. */
  typeParametersToTypeParameterDeclarations(this: Pinned<Printer>, symbol: Sym): Buf {
    const files = this.c.files;
    const flags = files.flags(symbol);
    let params: Pinned<Vec<TypeId>>;
    if ((flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE | SYM_FLAGS_ALIAS)) !== 0) {
      params = localTypeParamsOfSymbol(this.c, symbol);
    } else {
      done2: {
        if ((flags & SYM_FLAGS_FUNCTION) !== 0) {
          const valueDeclaration = files.valueDeclaration(symbol);
          if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Fn) {
            const file = valueDeclaration[0];
            const function_ = getValueOfDecl(valueDeclaration[1]);
            const typeParams = checkerHir(this.c, file).fns[function_].typeParams;
            const from = typeParams.start;
            const end = (typeParams.start + typeParams.len) >>> 0;
            const all = pinned(new Vec<u32>());
            all.reserve(Math.max(end - from, 0));
            for (let i = from; i < end; i++) {
              const tp = typeParamIdFrom(i);
              all.push(declaredTypeOfTypeParameter(this.c, file, tp));
            }
            params = all;
            break done2;
          }
        }
        params = new Vec<u32>();
      }
    }
    if (params.length === 0) return new Buf();
    const declarations = pinned(roomy<Pinned<Buf>>(params.length));
    for (const param of params.all()) {
      declarations.push(this.typeParameterDeclaration(param, []));
    }
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const declaration of declarations.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(declaration.bytes());
    }
    return concat(letters("<"), buf.bytes(), letters(">"));
  }

  /** `shouldWriteTypeParametersInQualifiedName` */
  shouldWriteTypeParametersInQualifiedName(this: Pinned<Printer>, chain: Lasting<Sym[]>, index: usize): boolean {
    "use inline";
    return (this.flags & WRITE_TYPE_PARAMETERS_IN_QUALIFIED_NAME) !== 0 && index < chain.length - 1;
  }

  /**
   * `lookupTypeParameterNodes`, as printed. No symbol of a chain is instantiated
   * (`lookupInstantiatedTypeArgumentNodes`).
   */
  lookupTypeParameterNodes(this: Pinned<Printer>, chain: Lasting<Sym[]>, index: usize): Buf {
    const item = chain[index];
    if (this.typeParameterSymbolList.all().some(other => other.equals(item))) return new Buf();
    this.typeParameterSymbolList.push(chain[index]);
    if (!this.shouldWriteTypeParametersInQualifiedName(chain, index)) return new Buf();
    return this.typeParametersToTypeParameterDeclarations(chain[index]);
  }

  /** `lookupExpressionChainTypeArgumentNodes` */
  lookupExpressionChainTypeArgumentNodes(this: Pinned<Printer>, chain: Lasting<Sym[]>, index: usize): Buf {
    "use inline";
    if (!this.shouldWriteTypeParametersInQualifiedName(chain, index)) return new Buf();
    return this.lookupTypeParameterNodes(chain, index);
  }

  /** `symbolToExpression(symbol, SymbolFlagsValue)` */
  symbolToExpression(this: Pinned<Printer>, symbol: Sym): Buf {
    "use inline";
    const chain = pinned(this.lookupSymbolChain(symbol, SYM_FLAGS_VALUE, YieldModuleSymbol.No));
    return this.createExpressionFromSymbolChain(chain.all(), chain.length - 1);
  }

  /** `createExpressionFromSymbolChain` */
  createExpressionFromSymbolChain(this: Pinned<Printer>, chain: Lasting<Sym[]>, index: usize): Buf {
    const typeParameterNodes = pinned(this.lookupExpressionChainTypeArgumentNodes(chain, index));
    const symbol = chain[index];
    const symbolName = pinned(this.nameOfSymbolAsWritten(symbol, index === 0));
    if (symbolName.length > 0 && (symbolName.room[0] === 34 || symbolName.room[0] === 39) && isExternalModuleSymbol(this.c, symbol)) {
      const at = this.enclosingDeclaration ?? ENCLOSING_NONE;
      const specifier = pinned(specifierForModuleSymbol(this.c, symbol, at, ResolutionMode.None));
      this.approximateLength += 2 + specifier.length;
      return this.stringLiteral(specifier.bytes(), ch('"'));
    }
    if (index === 0) {
      this.approximateLength += 1 + symbolName.length;
      return concat(symbolName.bytes(), typeParameterNodes.bytes());
    }
    const expression = pinned(this.createExpressionFromSymbolChain(chain, index - 1));
    const length = expression.length;
    const isEnumMember = (checkerFlagsOf(this.c, symbol) & SYM_FLAGS_ENUM_MEMBER) !== 0;
    const escapesNonAscii = !this.neverAsciiEscape;
    pushAccess(expression, symbolName.bytes(), isEnumMember, escapesNonAscii);
    this.approximateLength += expression.length - length;
    expression.add(typeParameterNodes.bytes());
    return expression.moved();
  }

  /** `yieldModuleSymbol` as `symbolToTypeNode` passes it. */
  yieldModuleSymbol(this: Pinned<Printer>): YieldModuleSymbol {
    "use inline";
    if ((this.flags & USE_ALIAS_DEFINED_OUTSIDE_CURRENT_SCOPE) === 0) return YieldModuleSymbol.Yes;
    return YieldModuleSymbol.No;
  }

  /** `symbolToTypeNode`. `is_type_of` means the meaning is `SymbolFlagsValue`. */
  symbolToTypeNode(this: Pinned<Printer>, symbol: Sym, isTypeOf: boolean, typeArguments: Pinned<Records<Node>>): Node {
    const meaning = isTypeOf ? SYM_FLAGS_VALUE : SYM_FLAGS_TYPE;
    const yieldModuleSymbol = this.yieldModuleSymbol();
    const chain = pinned(this.lookupSymbolChain(symbol, meaning, yieldModuleSymbol));
    return this.symbolChainToTypeNode(symbol, chain.all(), isTypeOf, typeArguments);
  }

  /**
   * `symbolToTypeNode` with the meaning `SymbolFlagsValue`, for the symbol that
   * `cloneTypeAsModuleType` created from `module` for `originating_import`.
   */
  moduleCloneToTypeNode(this: Pinned<Printer>, module: Sym, originatingImport: Sym): Node {
    const at = this.enclosingDeclaration;
    if (at === null) return this.symbolToTypeNode(module, true, new Records<Node>());
    const clone = moduleClone(this.c, originatingImport);
    this.trackSymbol(clone, SYM_FLAGS_VALUE);
    const yieldModuleSymbol = this.yieldModuleSymbol();
    const chain = lookupSymbolChainAt(this.c, clone, true, yieldModuleSymbol, at, new Vec<[u32, u32, Sym | null]>());
    const chain2 = pinned(this.withGlobalThis(chain));
    return this.symbolChainToTypeNode(module, chain2.all(), true, new Records<Node>());
  }

  /** `symbolToTypeNode`, from the point where it has the chain from `lookupSymbolChain`. */
  symbolChainToTypeNode(
    this: Pinned<Printer>,
    symbol: Sym,
    chain: Lasting<Sym[]>,
    isTypeOf: boolean,
    typeArguments: Pinned<Records<Node>>,
  ): Node {
    const typeArguments2 = pinned(typeArgumentsText(typeArguments));
    const last = chain.length - 1;
    if (isExternalModuleSymbol(this.c, chain[0])) {
      const nonRootParts = last > 0 ? this.createAccessFromSymbolChain(chain, last, 1) : null;
      const [specifier, attributes]: [Pinned<Buf>, Pinned<Buf>] = this.importTypeSpecifier(chain[0]);
      if (
        (this.flags & ALLOW_NODE_MODULES_RELATIVE_PATHS) === 0 &&
        attributes.length === 0 &&
        contains(specifier.bytes(), letters("/node_modules/"))
      ) {
        this.encounteredError = true;
        const name = pinned(this.symbolName(symbol));
        this.report({ kind: ReportKind.LikelyUnsafeImportRequired, first: pinned(specifier.clone()), second: name });
      }
      this.approximateLength += specifier.length + 10;
      const query = isTypeOf ? letters("typeof ") : NOTHING;
      const specifier2 = pinned(this.stringLiteral(specifier.bytes(), ch('"')));
      const import_ = pinned(concat(query, letters("import("), specifier2.bytes(), attributes.bytes(), letters(")")));
      if (nonRootParts === null) return Node.simpleBuf(concat(import_.bytes(), typeArguments2.bytes()));
      if (nonRootParts !== null && nonRootParts.topmostIndexedAccess === null) {
        const qualifier = nonRootParts.text;
        return Node.simpleBuf(concat(import_.bytes(), letters("."), qualifier.bytes(), typeArguments2.bytes()));
      }
      if (!(nonRootParts !== null && nonRootParts.topmostIndexedAccess !== null)) unreachable();
      const text = nonRootParts.text;
      const objectTypeEnd = nonRootParts.topmostIndexedAccess[0];
      const end = nonRootParts.topmostIndexedAccess[1];
      const qualifier = cut(text.room, 0, objectTypeEnd);
      const index = cut(text.room, objectTypeEnd, end);
      return Node.newBuf(concat(import_.bytes(), letters("."), qualifier, typeArguments2.bytes(), index), POSTFIX);
    }
    const entityName = this.createAccessFromSymbolChain(chain, last, 0);
    // "Indexed accesses can never be `typeof`"
    if (entityName.topmostIndexedAccess !== null) return Node.newBuf(entityName.text, POSTFIX);
    if (isTypeOf) return Node.newBuf(concat(letters("typeof "), entityName.text.bytes()), TYPE_OPERATOR);
    const text = pinned(concat(entityName.text.bytes(), typeArguments2.bytes()));
    const base = pinned(Node.simpleBuf(text));
    return new Node(
      base.text.moved(),
      base.precedence,
      /* reference */ last === 0 ? entityName.text : null,
      base.types.moved(),
      base.inExtends,
    );
  }

  /**
   * `GetSymbolNameForPrivateIdentifier(containingClass.Symbol(), description)` for `declaration` of `file`.
   * Nothing requests a symbol id before the binder does, so the classes it requests ids for are numbered from 1 in
   * the order they're bound. In `BindSourceFiles`, a `singleThreadedWorkGroup` runs what was queued last first.
   */
  symbolNameForPrivateIdentifier(this: Pinned<Printer>, file: FileId, declaration: Decl, description: Bytes): Buf {
    const files = this.c.files;
    const hir = checkerHir(this.c, file);
    const class_ = hir.classOf(hir.getContainingClass(hir.node(declaration, declToNode)));
    const all = files.order;
    const from = files.rankOfFile(file) + 1;
    let sum: usize = 0;
    for (let i = from; i < all.length; i++) {
      sum += files.module(all[i]).facts.privateNameClassCount;
    }
    const list = checkerBound(this.c, file).classesOfPrivateNames;
    const all2: Lasting<u32[]> = list !== null ? list.all() : [];
    const id = sum + (positionFrom(0, all2.length, i => all2[i] === class_) ?? 0) + 1;
    return concat(PRIVATE_NAME_PREFIX, itoa<usize>(id), letters("@"), description);
  }

  /**
   * Returns the text of `name`, the key of `symbol` in a symbol table. Here the name of an `#x`
   * lacks the class's id.
   */
  textOfSymbolTableKey(this: Pinned<Printer>, name: SemaAtom, symbol: Sym): Buf {
    const text = check_Atoms(this.c).bytes(name);
    const declarations = this.c.files.declsOf(symbol);
    const all = listDeref<[FileId, Decl]>(declarations);
    if (all.length > 0) {
      const file = all[0][0];
      const declaration = all[0][1];
      if (startsWith(text, PRIVATE_NAME_PREFIX)) return this.symbolNameForPrivateIdentifier(file, declaration, cut(text, 1));
    }
    return Buf.of(text);
  }

  /** Returns the name of `symbol` among `getExportsOfSymbol(parent)`, or an empty name if it isn't there. */
  nameAmongExports(this: Pinned<Printer>, parent: Sym, symbol: Sym): Buf {
    const atoms = check_Atoms(this.c);
    const own = this.c.files.symbol(symbol).name;
    if (own !== export_equals && !atoms.isSymbolName(own)) {
      const exported = exportOfSymbol(this.c, parent, own);
      if (exported !== null && isSameReference(this.c, exported, symbol)) return this.textOfSymbolTableKey(own, symbol);
    }
    const exports = exportsOfSymbol(this.c, parent);
    const results = pinned(new Vec<[Sym, u32]>());
    const exportsAtoms = exports.kind === ExportsOfSymbolKind.OfModule ? exports.value : exports.value.it.value.all();
    for (const [name, exported] of exportsAtoms) {
      if (name !== export_equals && !atoms.isSymbolName(name) && isSameReference(this.c, exported, symbol)) results.push([exported, name]);
    }
    const all = results.all();
    let best: [Sym, u32] | null = null;
    for (const item of all) {
      best = best === null ? item : compareSymbolsOfChain(this.c, best[0], item[0]) > 0 ? item : best;
    }
    return best !== null ? this.textOfSymbolTableKey(best[1], best[0]) : new Buf();
  }

  /** Returns `k` if the name in the first declaration of `symbol` is `[k]`. */
  computedEntityName(this: Pinned<Printer>, symbol: Sym): Pinned<Buf> | null {
    const declarations = this.c.files.declsOf(symbol);
    const all = listDeref<[FileId, Decl]>(declarations);
    if (all.length === 0) return null;
    const [file, first] = all[0];
    const hir = checkerHir(this.c, file);
    let propKey: PropKey;
    if (first.kind === DeclKind.Member) {
      const m = first.value;
      propKey = hir.members[m].key;
    } else if (first.kind === DeclKind.Property) {
      const p = first.value;
      propKey = hir.props[p].key;
    } else {
      return null;
    }
    if (propKey.kind === PropKeyKind.Computed) {
      const e = propKey.value;
      if (!isParenthesized(hir, e)) {
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Ident) {
          const name = kind.value;
          return this.text(name);
        }
        return null;
      }
    }
    return null;
  }

  /**
   * `createAccessFromSymbolChain`. The last symbol of a chain has type arguments only if it's a
   * class, an interface or a type alias, which is never a member, so the caller appends those.
   */
  createAccessFromSymbolChain(this: Pinned<Printer>, chain: Lasting<Sym[]>, index: usize, stopper: usize): Access {
    const typeParameterNodes = index !== chain.length - 1 ? pinned(this.lookupTypeParameterNodes(chain, index)) : pinned(new Buf());
    const symbol = chain[index];
    const parent = index >= 1 ? chain[index - 1] : null;
    let buf: Pinned<Buf>;
    if (parent === null) {
      const name = pinned(this.nameOfSymbolAsWritten(symbol, true));
      this.approximateLength += name.length + 1;
      buf = name;
    } else {
      buf = this.nameAmongExports(parent, symbol);
    }
    let symbolName = buf;
    if (symbolName.length === 0) {
      if (index > 0) {
        const expression = this.computedEntityName(symbol);
        if (expression !== null) {
          const lhs = this.createAccessFromSymbolChain(chain, index - 1, stopper);
          if (lhs.topmostIndexedAccess !== null) return lhs;
          const objectType = pinned(concat(letters("(typeof "), lhs.text.bytes(), letters(")")));
          const text = pinned(concat(objectType.bytes(), letters("[typeof "), expression.bytes(), letters("]")));
          return new Access(text, [objectType.length, text.length]);
        }
      }
      symbolName = this.nameOfSymbolAsWritten(symbol, false);
    }
    this.approximateLength += symbolName.length + 1;
    const files = this.c.files;
    if ((this.flags & FORBID_INDEXED_ACCESS_SYMBOL_REFERENCES) === 0 && parent !== null) {
      const member = files.member(parent, files.symbol(symbol).name);
      if (member !== null && isSameReference(this.c, member, symbol)) {
        const lhs = this.createAccessFromSymbolChain(chain, index - 1, stopper);
        const buffer = pinned(this.stringLiteral(symbolName.bytes(), ch('"')));
        const indexType = pinned(concat(letters("["), buffer.bytes(), letters("]")));
        const objectType = lhs.topmostIndexedAccess !== null ? lhs.text : pinned(concat(lhs.text.bytes(), typeParameterNodes.bytes()));
        const text = pinned(concat(objectType.bytes(), indexType.bytes()));
        return new Access(text, lhs.topmostIndexedAccess ?? [objectType.length, text.length]);
      }
    }
    if (index > stopper) {
      const lhs = this.createAccessFromSymbolChain(chain, index - 1, stopper);
      return new Access(concat(lhs.text.bytes(), letters("."), symbolName.bytes()), lhs.topmostIndexedAccess);
    }
    return new Access(symbolName, null);
  }

  /** `getSpecifierForModuleSymbol`, and the import attributes `symbolToTypeNode` emits after it. */
  importTypeSpecifier(this: Pinned<Printer>, module: Sym): [Pinned<Buf>, Pinned<Buf>] {
    const at = this.enclosingDeclaration;
    if (at !== null) {
      const allowsNodeModulesRelativePaths = (this.flags & ALLOW_NODE_MODULES_RELATIVE_PATHS) !== 0;
      const [specifier, mode] = importTypeSpecifierAndMode(this.c, module, at, allowsNodeModulesRelativePaths);
      // It's empty if `paths` or `rootDirs` may affect it, which isn't computed.
      if (specifier.length !== 0) {
        const attributes =
          mode !== null ? pinned(concat(letters(', { with: { "resolution-mode": "'), mode, letters('" } }'))) : pinned(new Buf());
        return [specifier, attributes];
      }
    }
    return [specifierOfModule(this.c, module), new Buf()];
  }

  /**
   * `mapToTypeNodes` for a list of `length` types, up to where it compares the names. `to_node`
   * is `typeToTypeNode` of the type at an index. Also returns how many nodes, counted from the
   * first, were created before the list was cut.
   */
  mapToNodes(
    this: Pinned<Printer>,
    length: usize,
    isBareList: boolean,
    toNode: (a: Pinned<Printer>, b: usize) => Pinned<Node>,
  ): [Pinned<Records<Node>>, usize] {
    if (length === 0) return [new Records<Node>(), 0];
    if (this.checkTruncationLength()) {
      if (!isBareList) return [recordsOver(recordsOf([this.elision()])), 0];
      if (length > 2) {
        const first = toNode(this, 0);
        const last = toNode(this, length - 1);
        return [recordsOver(recordsOf([first, this.moreElided(length - 2), last])), 0];
      }
    }
    const result = pinned(roomyRecords<Node>(length));
    for (let i = 0; i < length; i++) {
      const displayIndex = i + 1;
      if (this.checkTruncationLength() && displayIndex + 2 < length - 1) {
        result.push(this.moreElided(length - displayIndex));
        result.push(toNode(this, length - 1));
        return [result, i];
      }
      this.approximateLength += 2;
      result.push(toNode(this, i));
    }
    return [result, length];
  }

  /** `mapToTypeNodes`. Returns nothing for an empty list. */
  mapToTypeNodes(this: Pinned<Printer>, list: Lasting<TypeId[]>, isBareList: boolean): Records<Node> {
    const [result, count]: [Pinned<Records<Node>>, usize] = this.mapToNodes(list.length, isBareList, (printer, index) =>
      printer.typeToNode(list[index]),
    );
    // `mayHaveNameCollisions`
    if ((this.flags & USE_FULLY_QUALIFIED_TYPE) !== 0) return result.moved();
    const seenNames = pinned(new Vec<[Bytes, Pinned<Vec<[u32, usize]>>]>());
    for (let i = 0; i < count; i++) {
      const node = result.room[i];
      const name = node.reference;
      if (name !== null) {
        const all = seenNames.all();
        let seen: One<[Bytes, Pinned<Vec<[u32, usize]>>]> | null = null;
        for (let i2 = 0; i2 < all.length; i2++) {
          if (isSame(all[i2][0], name.bytes())) {
            seen = oneOf(all, i2);
            break;
          }
        }
        if (seen !== null) {
          seen[0][1].push([list[i], i]);
        } else {
          seenNames.push([name.bytes(), vecOf([[list[i], i]])]);
        }
      }
    }
    const all = seenNames.all();
    const seenNames2 = pinned(new Vec<Pinned<Vec<[u32, usize]>>>());
    seenNames2.reserve(all.length);
    for (const item of all) {
      seenNames2.push(item[1]);
    }
    // Distinct types with the same name are printed again, with their qualified names.
    const savedFlags = this.flags;
    this.flags = (this.flags | USE_FULLY_QUALIFIED_TYPE) >>> 0;
    for (const types of seenNames2.all()) {
      const first = types.room[0][0];
      let isHomogeneous: boolean = true;
      for (let i = 1; i < types.length; i++) {
        const more = this.areSameReference(first, types.room[i][0]);
        isHomogeneous &&= more;
      }
      if (!isHomogeneous) {
        const all = types.all();
        for (const [ty, at] of all) {
          const next = pinned(this.typeToNode(ty));
          result.room[at].become(next);
        }
      }
    }
    this.flags = savedFlags;
    return result.moved();
  }

  /**
   * `t.symbol` of a type that's printed as a name, in a form that can be compared: a symbol, or
   * the node that declares one.
   */
  symbolOfReference(this: Pinned<Printer>, ty: TypeId): [FileId, u32, u8] | null {
    const data2 = data(this.c, ty);
    switch (data2.it.kind) {
      case TypeDataKind.Ref: {
        const target = data2.it.target;
        return [target.file, target.id, 0];
      }
      case TypeDataKind.Union: {
        const members = data2.it.value;
        const symbol2 = this.enumOfMembers(ty, members);
        return symbol2 !== null ? [symbol2.file, symbol2.id, 0] : null;
      }
      case TypeDataKind.EnumLit: {
        const member = data2.it.member;
        const symbol2 = this.c.files.parentOfSymbol(member);
        return symbol2 !== null ? [symbol2.file, symbol2.id, 0] : null;
      }
      case TypeDataKind.Enum: {
        const symbol = data2.it.symbol;
        return [symbol.file, symbol.id, 0];
      }
      case TypeDataKind.StringMapping: {
        const kind = data2.it.what;
        return [0, kind, 6];
      }
      case TypeDataKind.TypeParam: {
        const { first: file, second: parameter } = data2.it;
        return [file, parameter, 1];
      }
      case TypeDataKind.Fns: {
        const all = data2.it.decls;
        if (all.length > 0) {
          const it = all[0];
          return [it[0], it[1], 2];
        }
        return null;
      }
      case TypeDataKind.Synth: {
        const shape = data2.it.value;
        const it = shape.symbolDeclaredAt;
        return it !== null ? [it[0], it[1], 3] : null;
      }
      case TypeDataKind.Anon: {
        const origin = data2.it.origin;
        switch (origin.kind) {
          case OriginKind.TypeLiteral: {
            const { first: file, second: node } = origin;
            return [file, node, 4];
          }
          case OriginKind.Mapped: {
            const { first: file, second: node } = origin;
            return [file, node, 4];
          }
          case OriginKind.ObjectLiteral: {
            const file = origin.first;
            return [file, origin.second, 5];
          }
          case OriginKind.WidenedLiteral: {
            const file = origin.first;
            return [file, origin.second, 5];
          }
          case OriginKind.ClassStatic: {
            const symbol = origin.value;
            return [symbol.file, symbol.id, 0];
          }
          case OriginKind.Function: {
            const symbol = origin.value;
            return [symbol.file, symbol.id, 0];
          }
          case OriginKind.EnumObject: {
            const symbol = origin.value;
            return [symbol.file, symbol.id, 0];
          }
          case OriginKind.Module: {
            const symbol = origin.value;
            return [symbol.file, symbol.id, 0];
          }
          case OriginKind.Namespace: {
            const originatingImport = origin.originatingImport;
            return [originatingImport.file, originatingImport.id, 0];
          }
          case OriginKind.GlobalThis:
            return null;
        }
        unreachable();
      }
      default:
        return null;
    }
  }

  /**
   * `typesAreSameReference`. `a.alias == b.alias` compares two pointers, and an alias includes
   * its type arguments. So two instantiations of an alias for a union aren't the same reference.
   */
  areSameReference(this: Pinned<Printer>, a: TypeId, b: TypeId): boolean {
    if (a === b) return true;
    const symbol = this.symbolOfReference(a);
    if (symbol !== null) {
      const symbolOfReference = this.symbolOfReference(b);
      if (
        symbol === null || symbolOfReference === null
          ? symbol === null && symbolOfReference === null
          : symbol[0] === symbolOfReference[0] && symbol[1] === symbolOfReference[1] && symbol[2] === symbolOfReference[2]
      )
        return true;
    }
    const alias = aliasOfType(this.c, a);
    if (alias === null) return false;
    const syms = aliasOfType(this.c, b);
    let holds: boolean = false;
    if (alias !== null && syms !== null) {
      const list = alias[1];
      const symsList = syms[1];
      holds = alias[0].equals(syms[0]) && isSameList(list.all(), symsList.all(), (x, y) => x === y);
    }
    return (alias === null && syms === null) || holds;
  }

  /** `getParentSymbolOfTypeParameter`. The scope that declares the type parameter represents the symbol. */
  containerOfTypeParameter(this: Pinned<Printer>, parameter: TypeId): [FileId, ScopeId] | null {
    const data2 = data(this.c, parameter);
    if (data2.it.kind === TypeDataKind.TypeParam) {
      const { first: file, second: tp } = data2.it;
      return [file, checkerBound(this.c, file).typeParamScope[tp]];
    }
    return null;
  }

  /**
   * `symbolToTypeNode(parent, SymbolFlagsType, ..)` for the symbol that `container` represents,
   * without the type arguments, which `appendReferenceToType` drops.
   */
  containerToTypeNode(this: Pinned<Printer>, container: [FileId, ScopeId] | null): Pinned<Node> | null {
    if (!(container !== null && scopeIdIsSome(container[1]))) return null;
    const [file, scope] = container;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const kind = bound.scopes[scope].kind;
    let symbol: SymbolId;
    switch (kind.kind) {
      case ScopeKindTag.Fn: {
        const function_ = kind.value;
        const owner = bound.fns[function_].owner;
        if (owner.kind === FnOwnerKind.Member) {
          const member = owner.value;
          if (symbolIdIsSome(bound.memberSymbol[member])) {
            const method = symbolOfMember(this.c, file, member);
            return this.symbolToTypeNode(method, false, new Records<Node>());
          }
        }
        if (owner.kind === FnOwnerKind.Expr) {
          const e = owner.value;
          const parentOfExpr = bound.parentOfExpr(e);
          if (parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Method) {
            const p = parentOfExpr.value;
            const method = arenaFewMapGet(bound.propertySymbol, { kind: DeclKind.Property, value: p }, declCmp);
            if (method !== null) {
              symbol = method;
            } else {
              return this.literalMemberToTypeNode(file, p);
            }
          } else {
            if (atomIsNone(hir.fns[function_].name)) {
              const name = pinned(this.nameOfAnonymousExpression(file, e, letters("(Anonymous function)")));
              this.approximateLength += 2 * (name.length + 1);
              return Node.simpleBuf(name);
            }
            symbol = bound.fnSymbol[function_];
          }
        } else {
          symbol = bound.fnSymbol[function_];
        }
        break;
      }
      case ScopeKindTag.Class: {
        const class_ = kind.value;
        symbol = bound.classSymbol[class_];
        break;
      }
      case ScopeKindTag.Interface: {
        const interface_ = kind.value;
        symbol = bound.interfaceSymbol[interface_];
        break;
      }
      default:
        symbol = SYMBOL_ID_NONE;
    }
    const symbol2 = symbolIdIsSome(symbol) ? this.c.files.sym(file, symbol) : null;
    if (symbol2 === null) return null;
    return this.symbolToTypeNode(symbol2, false, new Records<Node>());
  }

  /**
   * `symbolToTypeNode(symbol, SymbolFlagsType, nil)` under `ForbidIndexedAccessSymbolReferences` for the member
   * `p` of an object literal for which the binder hasn't created a symbol. It isn't in any table, and
   * `getContainersOfSymbol` finds the literal, which isn't written, and `getVariableDeclarationOfObjectLiteral`.
   */
  literalMemberToTypeNode(this: Pinned<Printer>, file: FileId, p: PropId): Node {
    const name = nodeWith(checkerHir(this.c, file).node<PropId>(p, propIdToNode), Part.Name);
    const name2 = pinned(this.declarationNameToString(file, name));
    const literal: Decl = { kind: DeclKind.ObjectLiteral, value: checkerBound(this.c, file).propOwner[p] };
    let parentChain: Pinned<Vec<Sym>> = new Vec<Sym>();
    if (this.enclosingDeclaration !== null || (this.flags & USE_FULLY_QUALIFIED_TYPE) !== 0) {
      const parent = variableDeclarationOfObjectLiteral(this.c, file, literal);
      if (parent !== null) {
        const at = this.enclosingDeclaration ?? ENCLOSING_NONE;
        const yieldModuleSymbol = this.yieldModuleSymbol();
        parentChain = symbolChainEx(this.c, parent, at, Meaning.Namespace, yieldModuleSymbol, EndOfChain.No);
      }
    }
    if (parentChain.length === 0) {
      this.approximateLength += 2 * (name2.length + 1);
      return Node.simpleBuf(name2);
    }
    const parent = parentChain.room[parentChain.length - 1];
    this.approximateLength += name2.length + 1;
    const parent2 = pinned(this.symbolChainToTypeNode(parent, parentChain.all(), false, new Records<Node>()));
    return Node.simpleBuf(concat(parent2.text.bytes(), letters("."), name2.bytes()));
  }

  /** `typeReferenceToTypeNode` for a reference to a class or an interface. */
  typeReferenceToNode(this: Pinned<Printer>, ty: TypeId, target: Sym, args: Lasting<TypeId[]>): Node {
    const element = arrayElement(this.c, ty);
    if (element !== null) {
      const isReadonly = globalTypeSymbol(this.c, ReadonlyArray)?.equals(target) === true;
      const element2 = pinned(this.typeToNode(element));
      if ((this.flags & WRITE_ARRAY_AS_GENERIC_TYPE) !== 0) {
        const name = isReadonly ? letters("ReadonlyArray") : letters("Array");
        const buffer = pinned(typeArgumentsText(recordsOver<Node>(recordsOf<Node>([element2]))));
        return Node.simpleBuf(concat(name, buffer.bytes()));
      }
      const buffer = pinned(element2.emit(POSTFIX));
      const array = pinned(concat(buffer.bytes(), letters("[]")));
      if (isReadonly) return Node.newBuf(concat(letters("readonly "), array.bytes()), TYPE_OPERATOR);
      return Node.newBuf(array, POSTFIX);
    }
    if (
      (this.flags & WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL) !== 0 &&
      (this.c.files.flags(target) & SYM_FLAGS_CLASS) !== 0 &&
      !this.isValueSymbolAccessible(target)
    )
      return this.anonymousTypeToNode(ty);
    const outer = outerTypeParamsOfSymbol(this.c, target);
    const all = allTypeParamsOfSymbol(this.c, target);
    // The groups of type arguments for the type parameters of the enclosing declarations.
    // `appendReferenceToType` keeps the names and drops the type arguments of all but the last
    // reference.
    const qualifier = pinned(new Buf());
    let i: usize = 0;
    while (i < listDeref<TypeId>(outer).length && i < args.length) {
      const start = i;
      const container = this.containerOfTypeParameter(listDeref<TypeId>(outer)[i]);
      i++;
      while (i < listDeref<TypeId>(outer).length) {
        const containerOfTypeParameter = this.containerOfTypeParameter(listDeref<TypeId>(outer)[i]);
        if (
          !(containerOfTypeParameter === null || container === null
            ? containerOfTypeParameter === null && container === null
            : containerOfTypeParameter[0] === container[0] && containerOfTypeParameter[1] === container[1])
        )
          break;
        i++;
      }
      const end = Math.min(i, args.length);
      if (!isSameList<u32>(subarray(listDeref<TypeId>(outer), start, end), subarray(args, start, end), (x, y) => x === y)) {
        pinned(this.mapToTypeNodes(subarray(args, start, end), false));
        const savedFlags = this.flags;
        this.flags = (this.flags | FORBID_INDEXED_ACCESS_SYMBOL_REFERENCES) >>> 0;
        const reference = this.containerToTypeNode(container);
        this.flags = savedFlags;
        if (reference !== null) {
          qualifier.add(reference.text.bytes());
          qualifier.push(ch("."));
        }
      }
    }
    let arguments_: Pinned<Records<Node>> = new Records<Node>();
    if (args.length !== 0) {
      let count: usize = Math.min(listDeref<TypeId>(all).length, args.length);
      // Type arguments of iterables that equal their defaults are omitted.
      const all2: Lasting<u32[]> = [KNOWN_Iterable, IterableIterator, AsyncIterable, AsyncIterableIterator];
      const isIterable = all2.some(x => {
        return globalTypeOfArity(this.c, x, 3)?.equals(target) === true;
      });
      // `len(t.AsTypeReference().node.TypeArguments())`
      const reference = checkerTypes(this.c).deferred(ty);
      let explicitCount: usize;
      if (reference !== null) {
        const kind = checkerHir(this.c, reference.file).types[reference.node].kind;
        const x = kind.kind === TypeNodeKindTag.Ref ? kind.args.len : 0;
        explicitCount = x;
      } else {
        explicitCount = 0;
      }
      const elides = isIterable && explicitCount < count;
      while (elides && count > 0) {
        const default_ = defaultOfTypeParam(this.c, listDeref<TypeId>(all)[count - 1]);
        if (default_ === null) break;
        if (!isIdentical(this.c, args[count - 1], default_)) break;
        count--;
      }
      if (i < count) arguments_ = this.mapToTypeNodes(subarray(args, i, count), false);
    }
    const savedFlags = this.flags;
    this.flags = (this.flags | FORBID_INDEXED_ACCESS_SYMBOL_REFERENCES) >>> 0;
    const node = pinned(this.symbolToTypeNode(target, false, arguments_));
    this.flags = savedFlags;
    if (qualifier.length !== 0) {
      const buf = pinned(new Buf());
      buf.reserve(qualifier.length);
      for (const item of qualifier.bytes()) {
        buf.push(item);
      }
      node.text.splice(0, 0, buf);
      node.reference = null;
    }
    return node.moved();
  }

  /** `typeReferenceToTypeNode` for a tuple. */
  tupleToNode(this: Pinned<Printer>, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, readonly: boolean): Node {
    const types = pinned(roomy<u32>(elems.length));
    const count = Math.min(elems.length, flags.length);
    for (let i = 0; i < count; i++) {
      const elem = elems[i];
      const flag = flags[i];
      types.push(removeMissingType(this.c, elem, flag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)));
    }
    const nodes = pinned(this.mapToTypeNodes(types.all(), false));
    const parts = pinned(roomy<Pinned<Buf>>(nodes.length));
    const all = nodes.all();
    for (let i = 0; i < all.length; i++) {
      const node = pinned(all[i].moved());
      const flag = i < flags.length ? flags[i] : ELEM_FLAGS_REQUIRED;
      // `NewNamedTupleMember`
      if (atomIsSome(elemFlagsLabel(flag))) {
        const dots = !flag.and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n)) ? letters("...") : NOTHING;
        const question = flag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL) ? letters("?") : NOTHING;
        let ty: Pinned<Buf>;
        if (flag.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
          const buffer = pinned(node.emit(POSTFIX));
          ty = concat(buffer.bytes(), letters("[]"));
        } else {
          ty = node.text.moved();
        }
        const buffer = pinned(this.text(elemFlagsLabel(flag)));
        parts.push(concat(dots, buffer.bytes(), question, letters(": "), ty.bytes()));
        continue;
      }
      let buf: Pinned<Buf>;
      if (flag.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
        const buffer = pinned(node.emit(POSTFIX));
        buf = concat(letters("..."), buffer.bytes(), letters("[]"));
      } else if (flag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
        buf = concat(letters("..."), node.text.bytes());
      } else if (flag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)) {
        const buffer = pinned(node.emit(POSTFIX));
        buf = concat(buffer.bytes(), letters("?"));
      } else {
        buf = node.text.moved();
      }
      parts.push(buf);
    }
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const part of parts.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(part.bytes());
    }
    const tuple = pinned(concat(letters("["), buf.bytes(), letters("]")));
    if (readonly) return Node.newBuf(concat(letters("readonly "), tuple.bytes()), TYPE_OPERATOR);
    return Node.simpleBuf(tuple);
  }

  /** `getNameOfSymbolAsWritten(typeParameter.symbol)` */
  nameOfTypeParameter(this: Pinned<Printer>, parameter: TypeId): Buf {
    const data2 = data(this.c, parameter);
    if (data2.it.kind === TypeDataKind.TypeParam) {
      const { first: file, second: tp } = data2.it;
      if (!isRenamedTypeParam(this.c, parameter)) {
        const hir = checkerHir(this.c, file);
        return this.declarationNameToString(file, hir.withName(hir.node<TypeParamId>(tp, typeParamIdToNode)));
      }
    }
    const name = typeParamName(this.c, parameter);
    if (name !== null && atomIsSome(name)) return this.text(name);
    return Buf.ofText("?");
  }

  /**
   * `typeParameter.symbol`, in a form that can be compared. The type parameters of the declarations of one class
   * or interface share one symbol per name. One that `getUniqueTypeParameters` renamed has its own symbol.
   */
  symbolOfTypeParameter(this: Pinned<Printer>, parameter: TypeId): [Sym, SemaAtom] | null {
    const data2 = data(this.c, parameter);
    if (data2.it.kind !== TypeDataKind.TypeParam) return null;
    const { first: file, second: tp } = data2.it;
    const bound = checkerBound(this.c, file);
    const scope = bound.typeParamScope[tp];
    let owner: SymbolId;
    if (scopeIdIsNone(scope)) {
      owner = SYMBOL_ID_NONE;
    } else {
      const kind = bound.scopes[scope].kind;
      if (kind.kind === ScopeKindTag.Class) {
        const class_ = kind.value;
        owner = bound.classSymbol[class_];
      } else if (kind.kind === ScopeKindTag.Interface) {
        const interface_ = kind.value;
        owner = bound.interfaceSymbol[interface_];
      } else {
        owner = SYMBOL_ID_NONE;
      }
    }
    const symbol = symbolIdIsSome(owner) ? owner : bound.typeParamSymbol[tp];
    if (symbolIdIsNone(symbol)) return null;
    const sym = this.c.files.sym(file, symbol);
    const paramName = typeParamName(this.c, parameter);
    if (paramName === null) return null;
    return [sym, paramName];
  }

  /** `typeParameterShadowsOtherTypeParameterInScope` */
  typeParameterShadowsOtherTypeParameterInScope(this: Pinned<Printer>, name: Bytes, parameter: TypeId): boolean {
    const enclosingDeclaration = this.enclosingDeclaration;
    if (enclosingDeclaration === null) return false;
    const { file, scope } = enclosingDeclaration;
    const all = this.fakeScopeTypeParameters.all();
    let buf: [Pinned<Buf>, u32 | null] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0].bytes(), name)) {
        buf = item;
        break;
      }
    }
    let found: TypeId;
    if (buf !== null && buf[1] !== null) {
      found = buf[1]!;
    } else {
      if (buf !== null && buf[1] === null) return true;
      const files = this.c.files;
      const lookup = files.atoms.lookup(name);
      const found2 = lookup !== null ? files.resolveName(file, scope, lookup, SYM_FLAGS_TYPE) : null;
      if (found2 === null) return false;
      const decls = files.symbol(found2).decls;
      const decl = decls.length > 0 ? decls[0] : null;
      if (!(decl !== null && decl.kind === DeclKind.TypeParam)) return false;
      const tp = decl.value;
      found = typeParam(this.c, found2.file, tp);
    }
    const symbolOfTypeParameter = this.symbolOfTypeParameter(found);
    const symbolOfTypeParameter2 = this.symbolOfTypeParameter(parameter);
    return !(symbolOfTypeParameter === null || symbolOfTypeParameter2 === null
      ? symbolOfTypeParameter === null && symbolOfTypeParameter2 === null
      : symbolOfTypeParameter[0].equals(symbolOfTypeParameter2[0]) && symbolOfTypeParameter[1] === symbolOfTypeParameter2[1]);
  }

  /**
   * `newTypeParameter(newSymbol(SymbolFlagsTypeParameter, "T"))`. Each call returns a new one,
   * as long as each is named before the next is created.
   */
  newTypeParameter(this: Pinned<Printer>, like: TypeId): TypeId | null {
    "use inline";
    const name = check_Atoms(this.c).intern(letters("T"));
    return renamedTypeParam(this.c, like, name, this.typeParameterNames.length);
  }

  /** `typeParameterToName` */
  typeParameterToName(this: Pinned<Printer>, parameter: TypeId): Buf {
    const raw = pinned(this.nameOfTypeParameter(parameter));
    // The declaration transformer copies the nodes that are written.
    if ((this.flags & GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS) === 0 || this.isTransformer) return raw.moved();
    const all = this.typeParameterNames.all();
    let named: [u32, Pinned<Buf>] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (item[0] === parameter) {
        named = item;
        break;
      }
    }
    if (named !== null) return named[1].clone();
    const bufs = this.typeParameterNameCounts.all();
    let buf: [Pinned<Buf>, u32] | null = null;
    for (let i = bufs.length - 1; i >= 0; i--) {
      const bufsBuf = bufs[i];
      if (isSame(bufsBuf[0].bytes(), raw.bytes())) {
        buf = bufsBuf;
        break;
      }
    }
    let count: u32 = buf !== null ? buf[1] : 0;
    let text: Pinned<Buf> = raw.clone();
    while (
      this.typeParameterNames.all().some(x => isSame(x[1].bytes(), text.bytes())) ||
      this.typeParameterShadowsOtherTypeParameterInScope(text.bytes(), parameter)
    ) {
      count = (count + 1) >>> 0;
      text = concat(raw.bytes(), letters("_"), itoa<u32>(count));
    }
    this.typeParameterNameCounts.push([raw, count]);
    this.typeParameterNames.push([parameter, text.clone()]);
    return text.moved();
  }

  /** `enterNewScope`. Pass the result to `leave_scope`. */
  enterNewScope(
    this: Pinned<Printer>,
    expandedParameters: Lasting<([FileId, ParamId] | null)[]>,
    typeParameters: Lasting<TypeId[]>,
    originalParameters: Lasting<([FileId, ParamId] | null)[]> | null,
    mapper: MapperId,
  ): OuterScope {
    const isInstantiated = isInstantiating(this.c, mapper);
    const mapsThisOnly = checkerMapsThisOnly(this.c, mapper);
    const outer = pinned(
      new OuterScope(
        this.typeParameterNames.length,
        this.typeParameterNameCounts.length,
        this.typeParameterSymbolList.length,
        this.fakeScopeTypeParameters.length,
        this.fakeScopeParameters.length,
        this.enclosingDeclaration,
        [this.hasFakeScope[0], this.hasFakeScope[1]],
        this.mapper,
      ),
    );
    // `pushFakeScope("params", ..)`, which encloses the type parameters' scope. A signature
    // without a declaration doesn't get one.
    const declared = originalParameters !== null ? originalParameters : expandedParameters;
    if (expandedParameters.length !== 0 && declared.some(x => x !== null)) this.pushFakeScope(0);
    if (this.enclosingDeclaration !== null) {
      for (let index = 0; index < expandedParameters.length; index++) {
        const parameter = expandedParameters[index];
        let original: [FileId, ParamId] | null;
        if (originalParameters !== null) {
          const f = (list: Lasting<([FileId, ParamId] | null)[]>): [FileId, ParamId] | null => {
            if (index >= list.length) return null;
            return list[index];
          };
          original = f(originalParameters);
        } else {
          original = null;
        }
        const isExpanded =
          originalParameters !== null &&
          !(original === null || parameter === null
            ? original === null && parameter === null
            : original[0] === parameter[0] && original[1] === parameter[1]);
        const fileId = isExpanded ? original : parameter;
        if (fileId === null) continue;
        const [file, declaration] = fileId;
        const hir = checkerHir(this.c, file);
        const bound = checkerBound(this.c, file);
        let pat: PatId = hir.params[declaration].pat;
        // `bindPattern` stops after the first element.
        while (!isExpanded) {
          const kind = hir.pats[pat].kind;
          const patId: PatId | null =
            kind.kind === PatKindTag.Object && !kind.value.isEmpty()
              ? hir.patProps[kind.value.at(0)].value
              : kind.kind === PatKindTag.Array && !kind.value.isEmpty()
                ? hir.patElems[kind.value.at(0)].pat
                : null;
          if (patId === null) break;
          pat = patId;
        }
        const kind = hir.pats[pat].kind;
        if (kind.kind === PatKindTag.Ident) {
          const name = kind.value;
          if (symbolIdIsSome(bound.patSymbol[pat])) {
            const symbol = this.c.files.sym(file, bound.patSymbol[pat]);
            // `instantiateSymbol` returns the symbol itself if its type can't contain type
            // variables. `bindPattern` adds the symbols of the declarations.
            const isDeclaredSymbol =
              !isInstantiated ||
              pat !== hir.params[declaration].pat ||
              (mapsThisOnly && isThislessParameter(this.c, file, declaration)) ||
              holdsFor(
                typeOfPat(this.c, file, pat),
                declared =>
                  (checkerTypes(this.c).objectFlags(declared) &
                    (OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | OBJECT_FLAGS_HAS_REVERSE_MAPPED)) ===
                  0,
              );
            const symbol2 = isDeclaredSymbol ? symbol : null;
            this.fakeScopeParameters.push([name, symbol2, isExpanded]);
          }
        }
      }
      for (const typeParameter of typeParameters) {
        const data2 = data(this.c, typeParameter);
        if (data2.it.kind !== TypeDataKind.TypeParam) continue;
        const { first: file, second: tp } = data2.it;
        const bound = checkerBound(this.c, file);
        const symbol = bound.typeParamSymbol[tp];
        if (symbolIdIsSome(symbol) && (bound.symbol(symbol).flags & SYM_FLAGS_PARAMETER) !== 0) {
          const name = pinned(this.text(checkerHir(this.c, file).typeParams[tp].name));
          this.fakeScopeTypeParameters.push([name, !isInstantiated ? typeParameter : null]);
        }
      }
    }
    if (this.enclosingDeclaration !== null && (this.flags & GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS) !== 0) {
      if (typeParameters.length !== 0) this.pushFakeScope(1);
      for (const parameter of typeParameters) {
        const name = pinned(this.typeParameterToName(parameter));
        this.fakeScopeTypeParameters.push([name, parameter]);
      }
    }
    return outer.copy();
  }

  /**
   * `pushFakeScope`, for the case where it creates a block. Whatever is printed inside an
   * existing block of the same kind reuses that block.
   */
  pushFakeScope(this: Pinned<Printer>, kind: usize): void {
    "use inline";
    if (this.enclosingDeclaration !== null && !this.hasFakeScope[kind]) {
      this.hasFakeScope[kind] = true;
      this.fakeScopeCount = (this.fakeScopeCount + 1) >>> 0;
      this.enclosingDeclaration = this.enclosingDeclaration.withFakeScope(this.fakeScopeCount);
    }
  }

  leaveScope(this: Pinned<Printer>, outer: Pinned<OuterScope>): void {
    this.typeParameterNames.truncate(outer.typeParameterNames);
    this.typeParameterNameCounts.truncate(outer.typeParameterNameCounts);
    this.typeParameterSymbolList.truncate(outer.typeParameterSymbolList);
    this.fakeScopeTypeParameters.truncate(outer.fakeScopeTypeParameters);
    this.fakeScopeParameters.truncate(outer.fakeScopeParameters);
    this.enclosingDeclaration = outer.enclosingDeclaration;
    const group = outer.hasFakeScope;
    this.hasFakeScope[0] = group[0];
    this.hasFakeScope[1] = group[1];
    this.mapper = outer.mapper;
  }

  /** A type parameter at a use site: its name, or `infer T` in the `extends` type that declares it. */
  typeParameterToNode(this: Pinned<Printer>, ty: TypeId): Node {
    const name = pinned(this.typeParameterToName(ty));
    if (!this.inferTypeParameters.all().includes(ty)) {
      // `symbolToTypeNode`
      const x = this.flags & GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS;
      this.approximateLength += x === 0 ? 2 * (name.length + 1) : name.length;
      const base = pinned(Node.simpleBuf(name));
      return new Node(base.text.moved(), base.precedence, /* reference */ name.clone(), base.types.moved(), base.inExtends);
    }
    this.approximateLength += name.length + 6;
    // A constraint implied by the position of `infer T` is omitted.
    const constraint = constraintOfTypeParam(this.c, ty);
    if (constraint !== null) {
      const data2 = data(this.c, ty);
      const inferred =
        data2.it.kind === TypeDataKind.TypeParam ? inferredTypeParamConstraint(this.c, ty, data2.it.first, data2.it.second, true) : null;
      const isImplied = inferred !== null && holdsFor(inferred, inferred2 => isIdentical(this.c, constraint, inferred2));
      if (!isImplied) {
        this.approximateLength += 9;
        const constraint2 = pinned(this.typeToNode(constraint));
        const buffer = pinned(constraint2.emitInExtends());
        return Node.newBuf(concat(letters("infer "), name.bytes(), letters(" extends "), buffer.bytes()), FUNCTION);
      }
    }
    return Node.newBuf(concat(letters("infer "), name.bytes()), TYPE_OPERATOR);
  }

  /**
   * The constraint of `parameter` in its declaration. `typeToTypeNodeHelperWithPossibleReusableTypeNode`
   * reuses the declared syntax if it still resolves to the same type. `clones` are type parameters that
   * map to clones of themselves (`has_inference_context`).
   */
  constraintToNode(this: Pinned<Printer>, parameter: TypeId, constraint: TypeId, clones: Lasting<TypeId[]>): Node {
    const data2 = data(this.c, parameter);
    if (data2.it.kind === TypeDataKind.TypeParam) {
      const { first: file, second: tp } = data2.it;
      const constraintNode = checkerHir(this.c, file).typeParams[tp].constraint;
      if (typeNodeIdIsSome(constraintNode) && !clones.some(x => mentions(this.c, constraint, x))) {
        const declared = typeFromNode(this.c, file, constraintNode);
        if (instantiate(this.c, declared, this.mapper) === constraint) return printerReuseTypeNode(this, file, constraintNode);
      }
    }
    return this.typeToNode(constraint);
  }

  /** `typeParameterToDeclaration` */
  typeParameterDeclaration(this: Pinned<Printer>, parameter: TypeId, clones: Lasting<TypeId[]>): Buf {
    // `getConstraintOfTypeParameter`. Here `computeBaseConstraint` itself calls
    // `constraint_of_type_param`, which detects a cycle only through type parameters, unions
    // and intersections.
    const constraint2 = constraintOfTypeParam(this.c, parameter);
    const constraint =
      constraint2 !== null && hasNonCircularBaseConstraint(this.c, parameter)
        ? pinned(this.constraintToNode(parameter, constraint2, clones)).text
        : null;
    // `typeParameterToDeclarationWithConstraint`
    const savedFlags = this.flags;
    this.flags = (this.flags & ~WRITE_TYPE_PARAMETERS_IN_QUALIFIED_NAME) >>> 0;
    const text = pinned(new Buf());
    // `getTypeParameterModifiers`
    if (!isRenamedTypeParam(this.c, parameter)) {
      const paramDecl = typeParamDecl(this.c, parameter);
      if (paramDecl !== null) {
        const declaration = paramDecl[1];
        const all: Lasting<[u32, Bytes][]> = [
          [FLAGS_CONST, letters("const ")],
          [FLAGS_IN, letters("in ")],
          [FLAGS_OUT, letters("out ")],
        ];
        for (const [flag, modifier] of all) {
          if ((declaration.flags & flag) >>> 0 === flag) text.add(modifier);
        }
      }
    }
    text.add(this.typeParameterToName(parameter).bytes());
    if (constraint !== null) {
      text.addText(" extends ");
      text.add(constraint.bytes());
    }
    const default_ = defaultOfTypeParam(this.c, parameter);
    if (default_ !== null) {
      const default2 = pinned(this.typeToNode(default_));
      text.addShort(0x203d20n, 3);
      text.add(default2.text.bytes());
    }
    this.flags = savedFlags;
    return text.moved();
  }

  unionToNode(this: Pinned<Printer>, ty: TypeId): Node {
    // `UnionType.origin` is printed instead.
    const unionOrigin = checkerOrigin(this.c, ty);
    switch (unionOrigin.kind) {
      case UnionOriginKind.Keyof: {
        const of = unionOrigin.value;
        this.approximateLength += 6;
        const of2 = pinned(this.typeToNode(of));
        const buffer = pinned(of2.emit(TYPE_OPERATOR));
        return Node.newBuf(concat(letters("keyof "), buffer.bytes()), TYPE_OPERATOR);
      }
      case UnionOriginKind.Intersection: {
        const origin = unionOrigin.value;
        return this.intersectionToNode(origin);
      }
      case UnionOriginKind.Union:
      case UnionOriginKind.None:
        break;
    }
    const types = pinned(this.formatUnionTypes(ty));
    if (types.length === 1) {
      const only = types.room[0];
      return this.typeToNode(only);
    }
    const nodes = pinned(this.mapToTypeNodes(types.all(), true));
    return Node.union(nodes);
  }

  intersectionToNode(this: Pinned<Printer>, members: Lasting<TypeId[]>): Node {
    if (members.length === 1) {
      const only = members[0];
      return this.typeToNode(only);
    }
    const nodes = pinned(this.mapToTypeNodes(members, true));
    return Node.newBuf(joinNodes(nodes, letters(" & "), TYPE_OPERATOR), INTERSECTION);
  }

  /** `formatUnionTypes` for the members of `ty` in TypeScript's order. */
  formatUnionTypes(this: Pinned<Printer>, ty: TypeId): Vec<TypeId> {
    const unionOrigin = checkerOrigin(this.c, ty);
    const types = unionOrigin.kind === UnionOriginKind.Union ? unionOrigin.value : parts(this.c, ty);
    const result = pinned(roomy<u32>(types.length));
    let hasNull: boolean = false;
    let hasUndefined: boolean = false;
    let i: usize = 0;
    while (i < types.length) {
      const member = types[i];
      i++;
      if (typeIdIsUndefined(member)) {
        hasUndefined = true;
        continue;
      }
      if (typeIdIsNull(member)) {
        hasNull = true;
        continue;
      }
      const data2 = data(this.c, member);
      let base: TypeId | null;
      if (data2.it.kind === TypeDataKind.BoolLit) {
        base = TYPE_ID_BOOLEAN;
      } else if (data2.it.kind === TypeDataKind.EnumLit || data2.it.kind === TypeDataKind.Enum) {
        const symbol =
          data2.it.kind === TypeDataKind.EnumLit ? data2.it.member : data2.it.kind === TypeDataKind.Enum ? data2.it.symbol : unreachable();
        base = enumTypeOfMember(this.c, symbol);
      } else {
        base = null;
      }
      // All the members of `boolean` or of an enum, which are adjacent, are printed as one.
      if (base !== null && isUnion(this.c, base)) {
        const all = parts(this.c, base);
        const last = i - 1 + all.length - 1;
        if (last < types.length && regular(this.c, types[last]) === regular(this.c, all[all.length - 1])) {
          result.push(base);
          i = last + 1;
          continue;
        }
      }
      result.push(member);
    }
    if (hasNull) result.push(TYPE_ID_NULL);
    if (hasUndefined) result.push(TYPE_ID_UNDEFINED);
    return result.moved();
  }

  /** `isNonLocalFunctionSymbol` for a declared function. */
  isNonLocalFunction(this: Pinned<Printer>, function_: Sym): boolean {
    const files = this.c.files;
    if (symbolIdIsSome(files.symbol(function_).parent)) return true;
    let found: boolean = false;
    for (const [file, decl] of listDeref<[FileId, Decl]>(files.declsOf(function_))) {
      if (decl.kind === DeclKind.Fn) {
        const f = decl.value;
        const bound = checkerBound(this.c, file);
        const owner = bound.fns[f].owner;
        if (owner.kind === FnOwnerKind.Stmt) {
          const statement = owner.value;
          const parentOfStmt = bound.parentOfStmt(statement);
          if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) {
            found = true;
            break;
          }
        }
      }
    }
    return found;
  }

  /** `shouldEmitTypeOfSymbol`. Returns the symbol that `typeof` uses to name the type `ty` of `origin`. */
  symbolToQuery(this: Pinned<Printer>, ty: TypeId, origin: Origin): Sym | null {
    let symbol: Sym;
    switch (origin.kind) {
      case OriginKind.ClassStatic:
        symbol = origin.value;
        break;
      case OriginKind.EnumObject:
        symbol = origin.value;
        break;
      case OriginKind.Module:
        symbol = origin.value;
        break;
      case OriginKind.Function:
        symbol = origin.value;
        break;
      case OriginKind.Namespace:
        symbol = origin.module;
        break;
      default:
        return null;
    }
    if (this.shouldEmitTypeOfSymbol(symbol, SYM_FLAGS_VALUE)) return symbol;
    // `shouldWriteTypeOfFunctionSymbol`
    return (this.c.files.flags(symbol) & SYM_FLAGS_FUNCTION) !== 0 &&
      this.isNonLocalFunction(symbol) &&
      ((this.flags & USE_TYPE_OF_FUNCTION) !== 0 || this.visitedTypes.all().includes(ty)) &&
      ((this.flags & USE_STRUCTURAL_FALLBACK) === 0 || this.isValueSymbolAccessible(symbol))
      ? symbol
      : null;
  }

  /** `shouldEmitTypeOfSymbol` up to its `shouldWriteTypeOfFunctionSymbol` call. `meaning` is `isInstanceType`. */
  shouldEmitTypeOfSymbol(this: Pinned<Printer>, symbol: Sym, meaning: SymFlags): boolean {
    const flags = this.c.files.flags(symbol);
    if ((flags & (SYM_FLAGS_ENUM | SYM_FLAGS_VALUE_MODULE)) !== 0) return true;
    if ((flags & SYM_FLAGS_CLASS) === 0 || baseTypeVariableOfClass(this.c, symbol) !== null) return false;
    if ((this.flags & WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL) === 0) return true;
    // `ast.IsClassDeclaration(symbol.ValueDeclaration)`
    const found = listDeref<[FileId, Decl]>(this.c.files.declsOf(symbol)).some(([file, decl]) => {
      const decl2 = decl;
      return decl2.kind === DeclKind.Class && checkerBound(this.c, file).classOwner[decl2.value].kind === ClassOwnerKind.Stmt;
    });
    return found && this.isSymbolAccessible(symbol, meaning);
  }

  /**
   * The same for a function expression that initializes a variable at the top level of a file or
   * a namespace. Returns the variable, or the function expression itself if the variable is the
   * enclosing declaration. The flag is true if the function expression is unnamed, so nothing
   * can refer to it. The symbol is then the variable's anyway.
   */
  variableOfFunctionExpression(this: Pinned<Printer>, ty: TypeId): [Sym, boolean] | null {
    const data2 = data(this.c, ty);
    if (data2.it.kind !== TypeDataKind.Fns) return null;
    const all = data2.it.decls;
    if (all.length === 0) return null;
    const [file, func] = all[0];
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const owner = bound.fns[func].owner;
    if (owner.kind !== FnOwnerKind.Expr) return null;
    const e = owner.value;
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind !== ParentKind.VarInit) return null;
    const declaration = parentOfExpr.value;
    const statement = bound.varStmt[declaration];
    if (isParenthesized(hir, e) || stmtIdIsNone(statement)) return null;
    const parentOfStmt = bound.parentOfStmt(statement);
    if (!(parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module)) return null;
    // `symbol.ValueDeclaration.Parent != b.ctx.enclosingDeclaration`
    const own = bound.fnSymbol[func];
    const at = this.enclosingDeclaration;
    const isItself = at !== null && at.file === file && at.variable === declaration;
    const symbol = isItself && symbolIdIsSome(own) ? own : bound.patSymbol[hir.varDecls[declaration].pat];
    return symbolIdIsSome(symbol) ? [this.c.files.sym(file, symbol), isItself && symbolIdIsNone(own)] : null;
  }

  /** `isLateBindableIndexSignature` for the name `key` of a member of `file`. */
  isLateBindableIndexSignature(this: Pinned<Printer>, file: FileId, key: PropKey): boolean {
    if (key.kind !== PropKeyKind.Computed) return false;
    const name = key.value;
    // `isLateBindableAST`
    if (!isEntityNameExpression(checkerHir(this.c, file), name)) return false;
    const ty = typeOfExpr(this.c, file, name);
    const stringNumberSymbol = checkerUnion(this.c, GET_INDEX_TYPE_EX_TABLE);
    return isAssignable(this.c, ty, stringNumberSymbol);
  }

  /** `isStaticMethodSymbol`. Returns the symbol of the method that `ty` is the type of, if it's static. */
  staticMethodSymbol(this: Pinned<Printer>, ty: TypeId): Sym | null {
    const data2 = data(this.c, ty);
    if (data2.it.kind !== TypeDataKind.Fns) return null;
    const all = data2.it.decls;
    for (const [file, func] of all) {
      const bound = checkerBound(this.c, file);
      const owner = bound.fns[func].owner;
      if (owner.kind !== FnOwnerKind.Member) return null;
      const m = owner.value;
      const member = checkerHir(this.c, file).members[m];
      if (
        member.kind === MemberKind.Method &&
        (member.flags & FLAGS_STATIC) !== 0 &&
        symbolIdIsSome(bound.memberSymbol[m]) &&
        !this.isLateBindableIndexSignature(file, member.key)
      )
        return symbolOfMember(this.c, file, m);
    }
    return null;
  }

  /**
   * `shouldWriteTypeOfFunctionSymbol` for the symbol of the method or function expression that
   * `ty` is the type of. Returns the symbol to write.
   */
  shouldWriteTypeOfFunctionSymbol(this: Pinned<Printer>, ty: TypeId): Sym | null {
    if ((this.flags & USE_TYPE_OF_FUNCTION) === 0 && !this.visitedTypes.all().includes(ty)) return null;
    const method = this.staticMethodSymbol(ty);
    let symbol: Sym;
    let isAnonymous: boolean;
    if (method !== null) {
      symbol = method;
      isAnonymous = false;
    } else {
      const variableOfFunctionExpression = this.variableOfFunctionExpression(ty);
      if (variableOfFunctionExpression === null) return null;
      symbol = variableOfFunctionExpression[0];
      isAnonymous = variableOfFunctionExpression[1];
    }
    return (this.flags & USE_STRUCTURAL_FALLBACK) === 0 || (!isAnonymous && this.isValueSymbolAccessible(symbol)) ? symbol : null;
  }

  /** `createAnonymousTypeNode` */
  anonymousTypeToNode(this: Pinned<Printer>, ty: TypeId): Node {
    // `createAnonymousTypeNodeEx`: "Anonymous types without a symbol are never circular."
    if (data(this.c, ty).it.kind === TypeDataKind.ReverseMapped) return this.objectTypeToNode(ty);
    // An `InstantiationExpressionType` that's the type of its type query is printed as that query.
    const data2 = data(this.c, ty);
    if (data2.it.kind === TypeDataKind.Synth) {
      const shape = data2.it.value;
      const instantiationExpression = shape.instantiationExpression;
      if (instantiationExpression !== null && instantiationExpression.kind === InstantiationExpressionKind.TypeNode) {
        const { first: file, second: node } = instantiationExpression;
        if (checkerHir(this.c, file).types[node].kind.kind === TypeNodeKindTag.Typeof) {
          const declared = typeFromNode(this.c, file, node);
          if (instantiate(this.c, declared, this.mapper) === ty) {
            // A query whose name can't be used here is printed from its type, which re-enters here.
            if (this.visitedTypes.all().includes(ty)) return this.elidedInformationPlaceholder();
            this.visitedTypes.push(ty);
            // `tryReuseExistingNonParameterTypeNode`: `getTypeFromTypeNode(existing, true)` is
            // nil if the mapper changes the type. `existing` is the query, inside any
            // parentheses.
            const reused = declared === ty ? printerTryReuseTypeNode(this, file, node, checkerHir(this.c, file).types[node].pos) : null;
            this.visitedTypes.retain(given => given !== ty);
            if (reused !== null) return reused.moved();
          }
        }
      }
    }
    const data3 = data(this.c, ty);
    let identity: Identity;
    switch (data3.it.kind) {
      case TypeDataKind.Anon: {
        const origin = data3.it.origin;
        if (origin.kind === OriginKind.GlobalThis) {
          const globalThis = this.c.files.globalThisSymbol;
          return this.symbolToTypeNode(globalThis, true, new Records<Node>());
        }
        const symbol = this.symbolToQuery(ty, origin);
        if (symbol !== null) {
          const origin2 = origin as Origin;
          if (origin2.kind === OriginKind.Namespace) {
            return this.moduleCloneToTypeNode(symbol, origin2.originatingImport);
          }
          return this.symbolToTypeNode(symbol, true, new Records<Node>());
        }
        const origin2 = origin as Origin;
        if (origin2.kind === OriginKind.ObjectLiteral || origin2.kind === OriginKind.WidenedLiteral) {
          const { first: file, second: literal } = origin2;
          identity = identityForObjectLiteral(file, literal);
        } else {
          identity = { kind: IdentityKind.Origin, value: origin };
        }
        break;
      }
      case TypeDataKind.Fns: {
        const all = data3.it.decls;
        if (all.length > 0) {
          const file = all[0][0];
          const func = all[0][1];
          identity = { kind: IdentityKind.Function, first: file, second: func };
        } else {
          identity = { kind: IdentityKind.Type, value: ty };
        }
        break;
      }
      case TypeDataKind.Ref: {
        const target = data3.it.target;
        // The instance side of a class.
        if (this.shouldEmitTypeOfSymbol(target, SYM_FLAGS_TYPE)) return this.symbolToTypeNode(target, false, new Records<Node>());
        identity = { kind: IdentityKind.Instance, value: target };
        break;
      }
      case TypeDataKind.Synth: {
        const shape = data3.it.value;
        const symbol = shape.symbol;
        if (symbol !== null && this.shouldEmitTypeOfSymbol(symbol, SYM_FLAGS_VALUE))
          return this.symbolToTypeNode(symbol, true, new Records<Node>());
        const symbolDeclaredAt = shape.symbolDeclaredAt;
        done: {
          if (symbolDeclaredAt !== null) {
            const [file, , e] = symbolDeclaredAt;
            if (exprIdIsSome(e)) {
              const kind = checkerHir(this.c, file).exprs[e].kind;
              if (kind.kind === ExprKindTag.Class) {
                const class_ = kind.value;
                const symbol2 = checkerBound(this.c, file).classSymbol[class_];
                identity = { kind: IdentityKind.Origin, value: { kind: OriginKind.ClassStatic, value: this.c.files.sym(file, symbol2) } };
              } else {
                identity = identityForObjectLiteral(file, e);
              }
              break done;
            }
          }
          if (symbolDeclaredAt !== null) {
            const [file, pos] = symbolDeclaredAt;
            identity = { kind: IdentityKind.Declaration, first: file, second: pos };
          } else {
            // `getInstantiatedTypePart` creates a symbol.
            identity = { kind: IdentityKind.Type, value: shape.instantiationTarget ?? ty };
          }
        }
        break;
      }
      default:
        identity = { kind: IdentityKind.Type, value: ty };
    }
    const symbol = this.shouldWriteTypeOfFunctionSymbol(ty);
    if (symbol !== null) return this.symbolToTypeNode(symbol, true, new Records<Node>());
    if (this.visitedTypes.all().includes(ty)) {
      if (this.enclosingDeclaration !== null) {
        const alias = this.typeAliasForTypeLiteral(ty);
        if (alias !== null) return this.symbolToTypeNode(alias, false, new Records<Node>());
      }
      return this.elidedInformationPlaceholder();
    }
    return this.visitAndTransformType(ty, identity, (a, b) => {
      return a.objectTypeToNode(b);
    });
  }

  /** `createTypeNodeFromObjectType` */
  objectTypeToNode(this: Pinned<Printer>, ty: TypeId): Node {
    const withErrors = this.c.p.mappedTypesWithErrors;
    if (mappedOrigin(this.c, ty) !== null && (isGeneric(this.c, ty) || withErrors.get(this.c.task, ty) !== null))
      return this.mappedTypeToNode(ty);
    const members = checkerMembers(this.c, ty);
    if (members === null) {
      this.approximateLength += 2;
      return Node.simple(letters("{}"));
    }
    const shape = members.wholeShape();
    const mapper = members.mapper;
    const call = pinned(roomy<u32>(shape.call.length));
    for (const signature of shape.call) {
      call.push(instantiateSig(this.c, signature, mapper));
    }
    const construct = pinned(roomy<u32>(shape.construct.length));
    for (const signature of shape.construct) {
      construct.push(instantiateSig(this.c, signature, mapper));
    }
    if (shape.props.length === 0 && shape.index.length === 0) {
      if (call.length === 0 && construct.length === 0) {
        this.approximateLength += 2;
        return Node.simple(letters("{}"));
      }
      if (call.length === 1 && construct.length === 0) {
        const only = call.room[0];
        return this.signatureToNode(only, SignatureKind.FunctionType, ty);
      }
      if (call.length === 0 && construct.length === 1) {
        const only = construct.room[0];
        return this.signatureToNode(only, SignatureKind.ConstructorType, ty);
      }
    }
    // `getNamedMembers`: what a class declares precedes what it inherits. Its shape already has that order.
    const data2 = data(this.c, ty);
    const properties: Pinned<Vec<Pinned<Prop>>> =
      data2.it.kind === TypeDataKind.Ref || (data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.ClassStatic)
        ? vecOf<Pinned<Prop>>(shape.props.slice())
        : this.orderedProperties(shape.props);
    const all = construct.all();
    const yes = pinned(new Vec<u32>());
    const no = pinned(new Vec<u32>());
    for (const item of all) {
      if (isAbstractSignature(this.c, item)) {
        yes.push(item);
      } else {
        no.push(item);
      }
    }
    let propertyCount: usize;
    if ((this.flags & WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL) !== 0) {
      const props = properties.all();
      let count = 0;
      for (const prop of props) {
        if (this.isPrototypeProperty(ty, prop)) continue;
        count++;
      }
      propertyCount = count;
    } else {
      propertyCount = properties.length;
    }
    const typeElementCount = call.length + no.length + shape.index.length + propertyCount;
    // `typeToTypeNode(getIntersectionType(types))`: `abstract new () => T` can't appear in a
    // type literal. No type is created here for a signature, nor for the rest.
    const toNode = (printer: Pinned<Printer>, index: usize): Pinned<Node> => {
      if (index < yes.length) {
        const signature = yes.room[index];
        return printer.signatureToNode(signature, SignatureKind.ConstructorType, ty);
      }
      return printer.typeLiteralToNode(ty, call.all(), no.all(), shape.index, properties.all(), mapper);
    };
    const count = yes.length + bitOf(typeElementCount !== 0);
    // Without an abstract signature it's the type literal, even an empty one.
    if (count <= 1) return toNode(this, 0).moved();
    const nodes = this.mapToNodes(count, true, toNode)[0];
    return Node.newBuf(joinNodes(nodes, letters(" & "), TYPE_OPERATOR), INTERSECTION);
  }

  /** `propertySymbol.Flags&SymbolFlagsPrototype != 0` for a property of `owner`. */
  isPrototypeProperty(this: Pinned<Printer>, owner: TypeId, property: Pinned<Prop>): boolean {
    if (!isPrototypeOfClass(this.c, property)) return false;
    const data2 = data(this.c, owner);
    const isOfClass = data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.ClassStatic;
    const source = property.source;
    let isSpread: boolean = false;
    if (source.kind === PropSourceKind.Type) {
      const instance = source.value;
      const it = data(this.c, instance).it;
      if (it.kind === TypeDataKind.Ref && (this.c.files.flags(it.target) & SYM_FLAGS_CLASS) !== 0) {
        isSpread = true;
      }
    }
    // `getSpreadSymbol` returns the symbol itself, unless the result is `readonly`.
    const ofCopies = PROP_FLAGS_READONLY | PROP_FLAGS_OPTIONAL;
    return isOfClass || (isSpread && (property.flags & ofCopies) === 0);
  }

  typeLiteralToNode(
    this: Pinned<Printer>,
    ty: TypeId,
    call: Lasting<SigId[]>,
    construct: Lasting<SigId[]>,
    index: Lasting<IndexInfo[]>,
    properties: Lasting<Pinned<Prop>[]>,
    mapper: MapperId,
  ): Node {
    const savedFlags = this.flags;
    this.flags = (this.flags | IN_OBJECT_TYPE_LITERAL) >>> 0;
    const outer = this.indentMembers();
    const elements = pinned(this.typeElements(ty, call, construct, index, properties, mapper));
    this.indent = outer;
    this.flags = savedFlags;
    this.approximateLength += 2;
    if (elements.length === 0) return Node.simple(letters("{}"));
    return Node.simpleBuf(this.braces(elements.all()));
  }

  /**
   * `setCommentRange(node, propertySymbol.ValueDeclaration)`. A property of a mapped type has
   * `Declarations` and no `ValueDeclaration`.
   */
  commentsOfValueDeclaration(this: Pinned<Printer>, prop: Pinned<Prop>): Buf {
    const source = prop.source;
    const hasValueDeclaration =
      source.kind === PropSourceKind.Symbol || source.kind === PropSourceKind.Literal
        ? true
        : source.kind === PropSourceKind.Copy
          ? source.third
          : false;
    const valueDeclaration = printerValueDeclarationOfProperty(this, prop);
    if (valueDeclaration !== null) {
      const [file, declaration] = valueDeclaration;
      if (hasValueDeclaration && this.indent !== null) {
        // Among assignment declarations it's the first, annotated or not.
        const declared = firstDeclared(prop);
        const propSource = declared !== null ? declared.source : null;
        const first =
          propSource !== null && propSource.kind === PropSourceKind.Symbol ? this.c.files.valueDeclaration(propSource.value) : null;
        if (first !== null && (first[1].kind === DeclKind.Expando || first[1].kind === DeclKind.ThisProperty)) {
          const file = first[0];
          const firstValueOfBindDecl = getValueOfDecl(first[1]);
          return this.commentsBefore(file, checkerHir(this.c, file).node<ExprId>(firstValueOfBindDecl, exprIdToNode));
        }
        return this.commentsBefore(file, declaration);
      }
    }
    return new Buf();
  }

  /**
   * `preservePartialJsDoc`, and the printer's output for the synthetic comment: the comment of
   * the tag from which the member `m` of a type literal is synthesized.
   */
  partialJsdoc(this: Pinned<Printer>, file: FileId, m: MemberId): Buf {
    const description = fileInJsdocCommentOfMember(checkerHir(this.c, file), m);
    const indent = this.indent;
    if (!(indent !== null && this.isTransformer && description.length !== 0)) return new Buf();
    if (this.c.files.options.removeComments) return new Buf();
    const margin = pinned(repeat(letters("    "), indent));
    const text = pinned(Buf.ofText("/**\n"));
    const iterator = split(description, letters("\n"));
    for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
      text.add(concat(margin.bytes(), letters(" * "), line, letters("\n")).bytes());
    }
    text.add(concat(margin.bytes(), letters(" */\n"), margin.bytes()).bytes());
    return text.moved();
  }

  /**
   * `setCommentRange`, and the printer's output for it: the comments before the declaration
   * `node` of `file`, if a declaration file is emitted for `file`.
   */
  commentsBefore(this: Pinned<Printer>, file: FileId, node: SemaNodeNode): Buf {
    const indent = this.indent;
    if (indent === null) return new Buf();
    if (this.c.files.options.removeComments || this.enclosingDeclaration === null || this.enclosingDeclaration.file !== file)
      return new Buf();
    const pos = this.posOfDeclaration(file, node);
    if (pos === null) return new Buf();
    const hir = checkerHir(this.c, file);
    const comments = pinned(getLeadingCommentRanges(cowDeref_U8s(hir.text), pos));
    return commentsText(cowDeref_U8s(hir.text), comments, indent);
  }

  /** `shouldEmitComments` for the nodes of `file` that the declaration transformer reuses. */
  shouldEmitComments(this: Pinned<Printer>, file: FileId): boolean {
    "use inline";
    return (
      this.isTransformer &&
      !this.c.files.options.removeComments &&
      this.enclosingDeclaration !== null &&
      this.enclosingDeclaration.file === file
    );
  }

  /**
   * `node.Pos()`, which is before the leading trivia, of a member, a parameter, a property of
   * an object literal or an expression.
   */
  posOfDeclaration(this: Pinned<Printer>, file: FileId, node: SemaNodeNode): u32 | null {
    const hir = checkerHir(this.c, file);
    const data = hir.data(node);
    switch (data.kind) {
      case NodeDataKind.Member: {
        const m = data.value;
        return hir.members[m].loc.pos;
      }
      case NodeDataKind.Param: {
        const p = data.value;
        return hir.params[p].loc.end !== 0 ? hir.params[p].loc.pos : null;
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        // The end of the `{` or the comma before it.
        const id = checkerBound(this.c, file).propOwner[p];
        const expr = hir.exprs[id];
        if (expr.kind.kind === ExprKindTag.Object) {
          const props = expr.kind.value;
          const pos = expr.pos;
          if (props.at(0) === p) return (pos + 1) >>> 0;
        }
        if (expr.kind.kind === ExprKindTag.Object) {
          const comma = skipTriviaFrom(this.c, file, hir.props[(p - 1) >>> 0].end);
          const all = cowDeref_U8s(hir.text);
          return comma < all.length && all[comma] === ch(",") ? (comma + 1) >>> 0 : null;
        }
        return null;
      }
      case NodeDataKind.Expr: {
        // An assignment declaration.
        const start = hir.start(node);
        return posBefore(cowDeref_U8s(hir.text), start) >>> 0;
      }
      default:
        return null;
    }
  }

  /**
   * Indents for the members of a type literal, which is everything printed from now on. Restore
   * `indent` to the result once they're printed.
   */
  indentMembers(this: Pinned<Printer>): usize | null {
    "use inline";
    const outer = this.indent;
    this.indent = outer !== null ? outer + 1 : null;
    return outer;
  }

  /** `emitTypeLiteral`: `SingleLineTypeLiteralMembers`, or `MultiLineTypeLiteralMembers`. */
  braces(this: Pinned<Printer>, members: Lasting<Pinned<Buf>[]>): Buf {
    const level = this.indent;
    if (level === null) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const member of members) {
        if (!isFirst) all.push(ch(" "));
        isFirst = false;
        all.add(member.bytes());
      }
      return concat(letters("{ "), all.bytes(), letters(" }"));
    }
    const text = pinned(Buf.ofText("{\n"));
    for (const member of members) {
      text.add(repeat(letters("    "), level + 1).bytes());
      text.add(member.bytes());
      text.push(10);
    }
    text.add(repeat(letters("    "), level).bytes());
    text.push(ch("}"));
    return text.moved();
  }

  /** `createTypeNodesFromResolvedType` */
  typeElements(
    this: Pinned<Printer>,
    ty: TypeId,
    call: Lasting<SigId[]>,
    construct: Lasting<SigId[]>,
    index: Lasting<IndexInfo[]>,
    properties: Lasting<Pinned<Prop>[]>,
    mapper: MapperId,
  ): Vec<Pinned<Buf>> {
    const noTruncation = (this.flags & NO_TRUNCATION) !== 0;
    if (this.checkTruncationLength()) {
      // `NewNotEmittedTypeElement`: one element, which prints as nothing.
      if (noTruncation) return vecOf<Pinned<Buf>>([new Buf()]);
      return vecOf<Pinned<Buf>>([Buf.ofText("...;")]);
    }
    const elements = pinned(new Vec<Pinned<Buf>>());
    for (const signature of call) {
      const text = pinned(this.signatureToText(signature, SignatureKind.Call, NOTHING, false, ty));
      elements.push(concat(text.bytes(), letters(";")));
    }
    for (const signature of construct) {
      const text = pinned(this.signatureToText(signature, SignatureKind.Construct, NOTHING, false, ty));
      elements.push(concat(text.bytes(), letters(";")));
    }
    const isReverseMapped = data(this.c, ty).it.kind === TypeDataKind.ReverseMapped;
    for (const info of index) {
      // The placeholder is created whether or not it is used.
      const placeholder = pinned(this.elidedInformationPlaceholder());
      const typeNode = isReverseMapped ? placeholder : null;
      const names = this.indexInfoToObjectComputedNames(info, typeNode);
      if (names !== null) {
        elements.add(names.all());
        continue;
      }
      const name = pinned(this.getNameFromIndexInfo(info));
      const key = instantiate(this.c, info.key, mapper);
      const key2 = pinned(this.typeToNode(key));
      const value: Pinned<Node> = isReverseMapped ? placeholder : this.typeToNode(instantiate(this.c, info.value, mapper));
      this.approximateLength += name.length + 4;
      let modifier: Bytes;
      if (info.readonly) {
        this.approximateLength += 9;
        modifier = letters("readonly ");
      } else {
        modifier = NOTHING;
      }
      elements.push(
        concat(modifier, letters("["), name.bytes(), letters(": "), key2.text.bytes(), letters("]: "), value.text.bytes(), letters(";")),
      );
    }
    for (let i = 0; i < properties.length; i++) {
      const property = properties[i];
      if ((this.flags & WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL) !== 0) {
        if (this.isPrototypeProperty(ty, property)) continue;
        if ((property.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0) {
          const name = pinned(this.text(property.name));
          this.report({ kind: ReportKind.PrivateInBaseOfClassExpression, value: name });
        }
        if (check_Atoms(this.c).isPrivateSymbolName(property.name)) {
          const name = writtenName(this.c, property.name);
          this.report({ kind: ReportKind.PrivateInBaseOfClassExpression, value: pinned(Buf.of(name)) });
        }
      }
      if (this.checkTruncationLength() && i + 1 + 2 < properties.length - 1) {
        if (!noTruncation) elements.push(concat(letters("... "), itoa<usize>(properties.length - (i + 1)), letters(" more ...;")));
        const last = properties[properties.length - 1];
        this.addPropertyToElementList(last, mapper, elements);
        break;
      }
      this.addPropertyToElementList(property, mapper, elements);
    }
    return elements.moved();
  }

  /** `getNameFromIndexInfo` */
  getNameFromIndexInfo(this: Pinned<Printer>, info: IndexInfo): Buf {
    const declaration = info.declaration;
    if (declaration === null) return Buf.ofText("x");
    const [file, member] = declaration;
    const hir = checkerHir(this.c, file);
    const parameter = hir.params[hir.fns[hir.members[member].func].params.at(0)];
    const kind = hir.pats[parameter.pat].kind;
    if (kind.kind === PatKindTag.Ident) {
      const name = kind.value;
      return this.text(name);
    }
    return Buf.ofText("(Missing)");
  }

  /**
   * `indexInfoToObjectComputedNamesOrSignatureDeclaration`. Returns the property signatures
   * printed for `info.components`, or `None` if the index signature is printed instead
   * (`indexInfoToIndexSignatureDeclarationHelper`). `type_node` is the node to print for the
   * type of each, if not its own type.
   */
  indexInfoToObjectComputedNames(this: Pinned<Printer>, info: IndexInfo, typeNode: Pinned<Node> | null): Pinned<Vec<Pinned<Buf>>> | null {
    const components = indexComponents(this.c, info.components);
    const at = this.enclosingDeclaration;
    if (at === null) return null;
    if (components.length === 0) return null;
    const names = pinned(roomy<[IndexComponent, u32, u32]>(components.length));
    for (const component of components) {
      const [file, key] = nameOfIndexComponent(this.c, component);
      if (key.kind !== PropKeyKind.Computed) return null;
      const name = key.value;
      if (!isTriviallySerializableComputedNameAt(this.c, file, name, at)) return null;
      names.push([component, file, name]);
    }
    const modifier = info.readonly ? letters("readonly ") : NOTHING;
    const results = pinned(new Vec<Pinned<Buf>>());
    let bailed: boolean = false;
    const all = names.all();
    for (const [component, file, expression] of all) {
      // `hasLateBindableName`
      if (memberName(this.c, file, { kind: PropKeyKind.Computed, value: expression }) !== null) continue;
      const name = printerReuseComputedPropertyName(this, file, expression);
      if (name === null) {
        bailed = true;
        continue;
      }
      this.trackComputedName(file, expression);
      // `e.PostfixToken()`
      let postfixToken: Bytes;
      if (component.kind === IndexComponentKind.Property) {
        const { first: file, second: p } = component;
        const hir = checkerHir(this.c, file);
        const at = hir.props[p].postfixToken;
        if (at === 0) {
          postfixToken = NOTHING;
        } else {
          const all = cowDeref_U8s(hir.text);
          if (at < all.length && all[at] === ch("!")) {
            postfixToken = letters("!");
          } else {
            postfixToken = letters("?");
          }
        }
      } else {
        const { first: file, second: m } = component;
        const flags = checkerHir(this.c, file).members[m].flags;
        if ((flags & FLAGS_OPTIONAL) !== 0) {
          postfixToken = letters("?");
        } else if ((flags & FLAGS_DEFINITE) !== 0) {
          postfixToken = letters("!");
        } else {
          postfixToken = NOTHING;
        }
      }
      let ty: Pinned<Buf>;
      if (typeNode !== null) {
        ty = typeNode.text.clone();
      } else {
        const ty2 = typeOfIndexComponent(this.c, component);
        ty = pinned(this.typeToNode(ty2)).text;
      }
      results.push(concat(modifier, name.bytes(), postfixToken, letters(": "), ty.bytes(), letters(";")));
    }
    return !bailed ? results : null;
  }

  /**
   * Returns the property `name` of `ty`, for its declarations. `resolveReverseMappedTypeMembers` gives
   * a property of a reverse mapped type the declarations of the source property it's inferred from.
   */
  propertyWithDeclarations(this: Pinned<Printer>, ty: TypeId, name: SemaAtom): Pinned<Prop> | null {
    let of: TypeId = ty;
    for (;;) {
      const data2 = data(this.c, of);
      if (data2.it.kind !== TypeDataKind.ReverseMapped) break;
      of = data2.it.source;
    }
    const ref = propRef(this.c, of, name);
    return ref !== null ? ref[0].cloneIn() : null;
  }

  positionOfSymbol(this: Pinned<Printer>, symbol: Sym): [boolean, u32, u32] | null {
    const files = this.c.files;
    const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
    if (all.length === 0) return null;
    const [file, decl] = all[0];
    const pos = filesStartOfDeclaration(files, file, decl);
    return positionInProgramOrder(this.c, file, pos);
  }

  /**
   * Returns the position of the first declaration of `prop`, as `compareSymbols` needs it.
   * `None` if the property has no declaration.
   */
  positionOfProperty(this: Pinned<Printer>, prop: Pinned<Prop>): [boolean, u32, u32] | null {
    const declared = firstDeclared(prop);
    if (declared === null) return null;
    const source = declared.source;
    if (source.kind === PropSourceKind.Literal) {
      const { first: file, second: literalProp } = source;
      const pos = firstDeclarationPosOfLiteralProperty(this.c, file, literalProp);
      return positionInProgramOrder(this.c, file, pos);
    }
    if (source.kind === PropSourceKind.Symbol) {
      const symbol = source.value;
      const valueDeclaration = this.c.files.valueDeclaration(symbol);
      if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
      ) {
        const file = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        const pos = checkerHir(this.c, file).exprs[first].pos;
        return positionInProgramOrder(this.c, file, pos);
      }
      return this.positionOfSymbol(symbol);
    }
    return null;
  }

  /**
   * `getNamedMembers` sorts with `compareSymbols`: by the position of the first declaration,
   * then the ones without a declaration, by name.
   */
  orderedProperties(this: Pinned<Printer>, props: Lasting<Pinned<Prop>[]>): Vec<Pinned<Prop>> {
    const keyed = pinned(roomy<[[u8, [boolean, u32, u32], Bytes], Pinned<Prop>]>(props.length));
    for (const prop of props) {
      const name = check_Atoms(this.c).bytes(prop.name);
      const sortPosition = this.positionOfProperty(prop);
      keyed.push(sortPosition !== null ? [[0, sortPosition, name], prop] : [[1, [false, 0, 0], name], prop]);
    }
    sharedSortBy(keyed.all(), (a, b) => {
      const bytes = a[0];
      const bytes2 = b[0];
      const x = bytes[0];
      const x2 = bytes2[0];
      const pair = bytes[1];
      const pair2 = bytes2[1];
      const pairX = pair[0];
      const x3 = pair2[0];
      const x4 = pair[1];
      const x5 = pair2[1];
      const x6 = pair[2];
      const x7 = pair2[2];
      return orderOf(x, x2) || bitOf(pairX) - bitOf(x3) || orderOf(x4, x5) || orderOf(x6, x7) || orderOfBytes(bytes[2], bytes2[2]);
    });
    const all = keyed.all();
    const vec = pinned(new Vec<Pinned<Prop>>());
    vec.reserve(all.length);
    for (const item of all) {
      vec.push(item[1]);
    }
    return vec.moved();
  }

  /** Returns the syntax of the name in the declaration `literal_prop` of an object literal property. */
  nameSyntaxOfLiteralProperty(this: Pinned<Printer>, file: FileId, literalProp: PropId): PropertyNameSyntax {
    const hir = checkerHir(this.c, file);
    const literalProp2 = hir.props[literalProp];
    const at = literalProp2.pos;
    const all = cowDeref_U8s(hir.text);
    const first = at < all.length ? all[at] : null;
    // In an object literal, every name in brackets gives the property a `nameType`.
    const inBrackets = first === ch("[");
    const key = literalProp2.key;
    let isString: boolean;
    if (key.kind === PropKeyKind.Computed) {
      const e = key.value;
      const key2 = typeOfExpr(this.c, file, e);
      isString = isStringLike(this.c, key2);
    } else if (inBrackets) {
      const all = cowDeref_U8s(hir.text);
      const from = at + 1;
      let found: u8 | null = null;
      for (let i = from; i < all.length; i++) {
        const b = all[i];
        if (!isAsciiBlank(b) && b !== ch("(")) {
          found = b;
          break;
        }
      }
      if (found !== null && (found === 34 || found === 39 || found === 96)) {
        isString = true;
      } else {
        isString = false;
      }
    } else if (first !== null && (first === 34 || first === 39)) {
      isString = true;
    } else {
      isString = false;
    }
    const isSingleQuoted = first === ch("'");
    const isComputed = inBrackets || literalProp2.key.kind === PropKeyKind.Computed;
    return new PropertyNameSyntax(isString, isSingleQuoted, isComputed);
  }

  /**
   * `getSymbolOfDeclaration(memberDecl).Declarations` for the member `literal_prop` of an object
   * literal.
   */
  declarationsOfLiteralMember(this: Pinned<Printer>, file: FileId, literalProp: PropId): Vec<PropId> {
    const declarations = declarationsOfMember(this.c, file, { kind: DeclKind.Property, value: literalProp });
    const all = listDeref<[FileId, Decl]>(declarations);
    const vec = pinned(new Vec<u32>());
    for (const [, x] of all) {
      const propId = x.kind === DeclKind.Property ? x.value : null;
      if (propId === null) continue;
      vec.push(propId);
    }
    return vec.moved();
  }

  /** `isStringNamed` and `isSingleQuotedStringNamed` for a declaration that isn't a member of an object literal. */
  nameSyntaxOfDeclaration(this: Pinned<Printer>, file: FileId, declaration: Decl): PropertyNameSyntax {
    const hir = checkerHir(this.c, file);
    const plain = new PropertyNameSyntax(false, false, false);
    // `name.Expression()` of a `ComputedPropertyName`, or `ArgumentExpression` of an
    // `ElementAccessExpression`.
    let key: ExprId;
    if (declaration.kind === DeclKind.Member) {
      const member = declaration.value;
      const key2 = hir.members[member].key;
      if (key2.kind === PropKeyKind.Computed) {
        key = key2.value;
      } else {
        const start = hir.members[member].namePos;
        // `ast.IsStringLiteral(name)` for a name whose first token is at `start`.
        const all = cowDeref_U8s(hir.text);
        const first = start < all.length ? all[start] : null;
        const base = new PropertyNameSyntax(first !== null && (first === 34 || first === 39), first === ch("'"), false);
        return new PropertyNameSyntax((hir.members[member].flags & FLAGS_STRING_NAME) !== 0, base.isSingleQuoted, base.isComputed);
      }
    } else if (
      declaration.kind === DeclKind.Expando ||
      declaration.kind === DeclKind.ThisProperty ||
      declaration.kind === DeclKind.ExportsProperty
    ) {
      const e = declaration.value;
      const propKey = keyOfAssignmentDeclaration(this.c, file, e);
      if (propKey.kind !== PropKeyKind.Computed) return plain;
      const name = propKey.value;
      // `GetElementOrPropertyAccessName`, which skips parentheses.
      if (atomIsSome(stringLiteralText(hir, name)) || hir.exprs[name].kind.kind === ExprKindTag.Number) {
        const start = hir.exprs[name].pos;
        const all = cowDeref_U8s(hir.text);
        const first = start < all.length ? all[start] : null;
        return new PropertyNameSyntax(first !== null && (first === 34 || first === 39), first === ch("'"), false);
      }
      key = name;
    } else {
      const node = hir.node<Decl>(declaration, declToNode);
      const name = hir.withName(node);
      const keyOf = hir.keyOf(node);
      if (keyOf[0].kind === PropKeyKind.Computed) {
        key = getValueOfPropKey(keyOf[0]);
      } else {
        if (keyOf[1] === NameKind.ComputedString) return new PropertyNameSyntax(true, plain.isSingleQuoted, plain.isComputed);
        if (nodeIsSome(name)) {
          const start = hir.start(name);
          const all = cowDeref_U8s(hir.text);
          const first = start < all.length ? all[start] : null;
          return new PropertyNameSyntax(first !== null && (first === 34 || first === 39), first === ch("'"), false);
        }
        return plain;
      }
    }
    const key2 = typeOfExpr(this.c, file, key);
    return new PropertyNameSyntax(isStringLike(this.c, key2), plain.isSingleQuoted, plain.isComputed);
  }

  /** Returns the syntax of the name in each declaration of `prop`. */
  propertyNameSyntaxes(this: Pinned<Printer>, prop: Pinned<Prop>, out: Pinned<Vec<PropertyNameSyntax>>): void {
    forEachDeclared(prop, prop2 => {
      const source = prop2.source;
      if (source.kind === PropSourceKind.Symbol) {
        const symbol = source.value;
        const declarations = declarationsOfProperty(this.c, symbol);
        const all = listDeref<[FileId, Decl]>(declarations);
        for (const [file, declaration] of all) {
          out.push(this.nameSyntaxOfDeclaration(file, declaration));
        }
      } else if (source.kind === PropSourceKind.Literal) {
        const { first: file, second: literalProp } = source;
        for (const declaration of this.declarationsOfLiteralMember(file, literalProp).all()) {
          const name = this.nameSyntaxOfLiteralProperty(file, declaration);
          out.push(name);
        }
      }
      return false;
    });
  }

  /** `getPropertyNameNodeForSymbol` */
  propertyName(this: Pinned<Printer>, prop: Pinned<Prop>): Buf {
    if (check_Atoms(this.c).isPrivateSymbolName(prop.name)) return Buf.of(writtenName(this.c, prop.name));
    // `getPropertyNameNodeForSymbolFromNameType`: the `nameType` is a `unique symbol`.
    if (check_Atoms(this.c).isSymbolName(prop.name)) {
      const outer = this.enclosingDeclaration;
      const own = printerEnclosingDeclarationOfPropertyName(this, prop);
      if (own !== null) this.enclosingDeclaration = own as Enclosing | null;
      const symbol2 = this.symbolOfNameType(prop.name);
      const expression: Pinned<Buf> = !(symbol2 instanceof ThrownAtomAtom) ? this.symbolToExpression(symbol2) : this.text(symbol2.error);
      this.enclosingDeclaration = outer;
      return concat(letters("["), expression.bytes(), letters("]"));
    }
    const name = pinned(this.text(prop.name));
    const nameSyntaxes = pinned(new Vec<PropertyNameSyntax>());
    this.propertyNameSyntaxes(prop, nameSyntaxes);
    const isStringNamed = nameSyntaxes.length !== 0 && nameSyntaxes.all().every(x => x.isString);
    const quote = nameSyntaxes.length !== 0 && nameSyntaxes.all().every(x => x.isSingleQuoted) ? ch("'") : ch('"');
    const hasNameType = this.hasNameType(prop);
    const isIdentifier = isIdentifierText(name.bytes());
    const isNumeric = isNumericName(this.c, prop.name);
    // `getPropertyNameNodeForSymbolFromNameType`
    if (hasNameType && !isIdentifier && isNumeric && !isStringNamed && startsWithText(name.bytes(), "-"))
      return concat(letters("["), name.bytes(), letters("]"));
    // `classifyPropertyName`
    const isNewMethod = (prop.flags & PROP_FLAGS_METHOD) !== 0 && isText(name.bytes(), "new");
    if (!isNewMethod && (isIdentifier || (!isStringNamed && isNumeric && !startsWithText(name.bytes(), "-")))) return name.moved();
    return this.stringLiteral(name.bytes(), quote);
  }

  /**
   * `nameType.symbol` of a property whose name `name` comes from a `unique symbol`, or else that
   * symbol's description.
   */
  symbolOfNameType(this: Pinned<Printer>, name: SemaAtom): Sym | ThrownAtomAtom {
    const ty = keyTypeOfName(this.c, name);
    const held = ty !== null ? data(this.c, ty) : null;
    if (held !== null && held.it.kind === TypeDataKind.UniqueSymbol) {
      const { symbol, name } = held.it;
      const sym = symbolOfUniqueSymbol(this.c, symbol, name);
      if (sym === null) return new ThrownAtomAtom(name);
      return sym;
    }
    return new ThrownAtomAtom(name);
  }

  /** `getNameOfSymbolFromNameType`, using only the name. */
  nameFromNameType(this: Pinned<Printer>, name: SemaAtom): Buf {
    if (check_Atoms(this.c).isPrivateSymbolName(name)) return Buf.of(writtenName(this.c, name));
    if (check_Atoms(this.c).isSymbolName(name)) {
      const symbol2 = this.symbolOfNameType(name);
      const text: Pinned<Buf> = !(symbol2 instanceof ThrownAtomAtom) ? this.nameOfSymbolAsWritten(symbol2, true) : this.text(symbol2.error);
      return concat(letters("["), text.bytes(), letters("]"));
    }
    const text = pinned(this.text(name));
    const isNumeric = isNumericName(this.c, name);
    if (!isIdentifierText(text.bytes()) && !isNumeric) return quoted(text.bytes(), ch('"'), false);
    if (isNumeric && startsWithText(text.bytes(), "-")) return concat(letters("["), text.bytes(), letters("]"));
    return text.moved();
  }

  /** `links.nameType != nil` */
  hasNameType(this: Pinned<Printer>, prop: Pinned<Prop>): boolean {
    const source = prop.source;
    let parts: Lasting<Pinned<Prop>[]>;
    switch (source.kind) {
      case PropSourceKind.Type:
        return false;
      case PropSourceKind.Literal: {
        const { first: file, second: member } = source;
        // `checkObjectLiteral` takes it from the member the property is created from,
        // regardless of what else declares the name.
        return this.nameSyntaxOfLiteralProperty(file, member).isComputed;
      }
      case PropSourceKind.Symbol: {
        const symbol = source.value;
        // `lateBindMember`
        return this.c.files.symbol(symbol).name === computed;
      }
      case PropSourceKind.Mapped:
        return true;
      case PropSourceKind.Intersected: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.Copy: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
      case PropSourceKind.ReverseMapped: {
        const sourceParts = source.second;
        parts = sourceParts;
        break;
      }
    }
    // The first part decides.
    if (parts.length > 0) {
      const first = parts[0];
      return this.hasNameType(first);
    }
    return false;
  }

  /**
   * True if `getWidenedProperty` or `transformTypeOfMembers` replaces the symbol using
   * `createSymbolWithType`, which they do if its type changes.
   */
  isCreatedWithOtherType(this: Pinned<Printer>, prop: Pinned<Prop>): boolean {
    const readWith = PROP_FLAGS_WIDEN | PROP_FLAGS_REGULAR;
    if ((prop.flags & readWith) === 0) return false;
    const original = pinned(prop.cloneIn());
    original.flags = (original.flags & ~readWith) >>> 0;
    return typeOfProp(this.c, prop, MAPPER_ID_IDENTITY) !== typeOfProp(this.c, original, MAPPER_ID_IDENTITY);
  }

  /**
   * `symbol.CheckFlags&ast.CheckFlagsLate != 0`. `createSymbolWithType`,
   * `createUnionOrIntersectionProperty` and the symbol that `getSpreadType` makes from two symbols drop
   * the flag. `getSpreadSymbol`, `getAnonymousPartialType` and `resolveMappedTypeMembers` copy it.
   */
  isLateBound(this: Pinned<Printer>, prop: Pinned<Prop>): boolean {
    if (this.isCreatedWithOtherType(prop)) return false;
    const source = prop.source;
    switch (source.kind) {
      case PropSourceKind.Type:
      case PropSourceKind.Intersected:
      case PropSourceKind.ReverseMapped:
        return false;
      case PropSourceKind.Literal:
      case PropSourceKind.Symbol:
        return this.hasNameType(prop);
      case PropSourceKind.Mapped: {
        const declaredByModifiersProperty = prop.declaredByModifiersProperty();
        if (declaredByModifiersProperty.length === 1) {
          const modifiersProp = declaredByModifiersProperty[0];
          return this.isLateBound(modifiersProp);
        }
        return false;
      }
      case PropSourceKind.Copy: {
        const ty = source.first;
        const parts = source.second;
        const hasValueDeclaration = source.third;
        if (parts.length === 1) {
          const source = parts[0];
          // With a `ValueDeclaration`, it's the symbol itself if it has the same type as the source.
          return (
            (!hasValueDeclaration ||
              (prop.flags & PROP_FLAGS_DECLARED_IN_LITERAL) !== 0 ||
              typeOfProp(this.c, source, MAPPER_ID_IDENTITY) === ty) &&
            this.isLateBound(source)
          );
        }
        return false;
      }
    }
  }

  /**
   * `getNameOfSymbolAsWritten` from the point where it has found `name` of `file`, the name in
   * the first declaration of `prop` that has one.
   */
  nameOfDeclaredProperty(this: Pinned<Printer>, prop: Pinned<Prop>, file: FileId, name: SemaNodeNode): Buf {
    if (
      checkerHir(this.c, file).withKind(name) === Kind.ComputedPropertyName &&
      !check_Atoms(this.c).isSymbolName(prop.name) &&
      this.hasNameType(prop) &&
      !this.isLateBound(prop)
    )
      return this.nameFromNameType(prop.name);
    return this.declarationNameToString(file, name);
  }

  /** `getNameOfSymbolAsWritten` for a property. */
  nameOfPropertyAsWritten(this: Pinned<Printer>, whole: Pinned<Prop>): Buf {
    const prop = firstDeclared(whole) ?? whole;
    const source = prop.source;
    if (source.kind === PropSourceKind.Literal) {
      const { first: file, second: property } = source;
      // A computed name ends where the parser stopped, even if the `]` is missing, and the name
      // of a JSX attribute is more than one token (`data-\u0061`). `end_of_node` handles both.
      const first = firstDeclarationOfLiteralMember(this.c, file, property);
      const name = nodeWith(checkerHir(this.c, file).node<PropId>(first, propIdToNode), Part.Name);
      return this.nameOfDeclaredProperty(whole, file, name);
    }
    if (source.kind === PropSourceKind.Symbol) {
      const symbol = source.value;
      const valueDeclaration = this.c.files.valueDeclaration(symbol);
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const file = valueDeclaration[0];
        const member = getValueOfDecl(valueDeclaration[1]);
        if (typeParameterMergedWithMember(this.c, file, member, prop.name) !== null) return Buf.of(check_Atoms(this.c).bytes(prop.name));
      }
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const file = valueDeclaration[0];
        const member = getValueOfDecl(valueDeclaration[1]);
        // `2n`, and `#x` outside a class, aren't a `PropKey` but are still printed.
        const name = nodeWith(checkerHir(this.c, file).node<MemberId>(member, memberIdToNode), Part.Name);
        return this.nameOfDeclaredProperty(whole, file, name);
      }
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
        const file = valueDeclaration[0];
        const parameter = getValueOfDecl(valueDeclaration[1]);
        const hir = checkerHir(this.c, file);
        return this.declarationNameToString(file, hir.withName(hir.node<ParamId>(parameter, paramIdToNode)));
      }
      if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
      ) {
        const file = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        const text = nameOfAssignmentDeclaration(this.c, file, first);
        if (text !== null) return text.moved();
        return this.nameFromNameType(prop.name);
      }
      return this.symbolToText(symbol);
    }
    return this.nameFromNameType(prop.name);
  }

  /** Returns the links of the property `name` of the reverse mapped type `owner`. */
  reverseMappedProperty(this: Pinned<Printer>, owner: TypeId, name: SemaAtom): ReverseMappedProperty {
    const data2 = data(this.c, owner);
    let source: u32;
    let mapped: u32;
    if (data2.it.kind === TypeDataKind.ReverseMapped) {
      const { source: source2, mapped: mapped2 } = data2.it;
      source = source2;
      mapped = mapped2;
    } else {
      source = owner;
      mapped = owner;
    }
    const propertyType = typeOfProperty(this.c, source, name) ?? TYPE_ID_ANY;
    const origin = mappedOrigin(this.c, mapped);
    return new ReverseMappedProperty(owner, name, propertyType, /* mapped */ origin !== null ? [origin[0], origin[1]] : null);
  }

  /** `shouldUsePlaceholderForProperty` */
  shouldUsePlaceholderForProperty(this: Pinned<Printer>, property: ReverseMappedProperty): boolean {
    const stack = this.reverseMappedStack;
    if (stack.all().some(x => x.owner === property.owner && x.name === property.name)) return true;
    if (stack.length > 0) {
      const last = stack.room[stack.length - 1];
      if (!isAnonymousObjectType(this.c, last.propertyType)) return true;
    }
    let holds: boolean = stack.length >= 3 && property.mapped !== null;
    if (holds) {
      const reverseMappedPropertys = stack.all();
      const count = Math.min(reverseMappedPropertys.length, 4);
      holds = anyFrom(0, count, i => {
        const fileId = reverseMappedPropertys[reverseMappedPropertys.length - 1 - i].mapped;
        return fileId === null || property.mapped === null
          ? fileId === null && property.mapped === null
          : fileId[0] === property.mapped[0] && fileId[1] === property.mapped[1];
      });
    }
    return holds;
  }

  /** Returns two flags: the accessor `prop` is declared in a class, and it's an `accessor` field. */
  accessorDeclaration(this: Pinned<Printer>, prop: Pinned<Prop>): [boolean, boolean] {
    const valueDeclaration = valueDeclarationOfProp(this.c, prop);
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
      const file = valueDeclaration[0];
      const member = getValueOfDecl(valueDeclaration[1]);
      if (prop.source.kind === PropSourceKind.Symbol) {
        return [
          checkerBound(this.c, file).memberOwner[member].kind === MemberOwnerKind.Class,
          checkerHir(this.c, file).members[member].kind === MemberKind.Property,
        ];
      }
    }
    return [false, false];
  }

  /**
   * `ast.GetDeclarationOfKind(symbol, kind)` for a getter or a setter of `prop`, with its
   * function.
   */
  accessorOfKind(this: Pinned<Printer>, prop: Pinned<Prop>, kind: MemberKind): [FileId, SemaNodeNode, FnId] | null {
    let found: [FileId, SemaNodeNode, FnId] | null = null as [u32, u32, u32] | null;
    forEachDeclared(prop, declared => {
      const source = declared.source;
      let fileId: [FileId, SemaNodeNode, FnId] | null;
      if (source.kind === PropSourceKind.Symbol) {
        const symbol = source.value;
        const result =
          membersOfSymbol(this.c, symbol)
            .all()
            .find(item => checkerHir(this.c, item[0]).members[item[1]].kind === kind) ?? null;
        if (result !== null) {
          const [file, member] = result;
          const hir = checkerHir(this.c, file);
          fileId = [file, hir.node<MemberId>(member, memberIdToNode), hir.members[member].func];
        } else {
          fileId = null;
        }
      } else if (source.kind === PropSourceKind.Literal) {
        const { first: file, second: p } = source;
        const hir = checkerHir(this.c, file);
        const kind2 = kind === MemberKind.Getter ? PropKind.Getter : PropKind.Setter;
        const declarations = pinned(this.declarationsOfLiteralMember(file, p));
        const all = declarations.all();
        let found: [u32, u32, u32] | null = null;
        for (const item of all) {
          if (hir.props[item].kind !== kind2) continue;
          const kind = hir.exprs[hir.props[item].value].kind;
          const fileId: [FileId, SemaNodeNode, FnId] | null =
            kind.kind === ExprKindTag.Fn ? [file, hir.node<PropId>(item, propIdToNode), kind.value] : null;
          if (fileId !== null) {
            found = fileId;
            break;
          }
        }
        fileId = found;
      } else {
        fileId = null;
      }
      found = fileId;
      return found !== null;
    });
    const fileId = found;
    return fileId !== null && fnIdIsSome(fileId[2]) ? fileId : null;
  }

  /** The start of `addPropertyToElementList` for a property named by a `unique symbol`. */
  trackLateBoundName(this: Pinned<Printer>, prop: Pinned<Prop>): void {
    const prop2 = firstDeclared(prop);
    if (prop2 === null) {
      const name = pinned(propToString(this.c, prop));
      this.report({ kind: ReportKind.NonSerializableProperty, value: name });
      return;
    }
    const source = prop2.source;
    let file: u32;
    let key: PropKey;
    if (source.kind === PropSourceKind.Symbol) {
      const symbol = source.value;
      const valueDeclaration = this.c.files.valueDeclaration(symbol);
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const valueDeclarationFile = valueDeclaration[0];
        const m = getValueOfDecl(valueDeclaration[1]);
        file = valueDeclarationFile;
        key = checkerHir(this.c, valueDeclarationFile).members[m].key;
      } else {
        if (
          valueDeclaration !== null &&
          (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
        ) {
          const file = valueDeclaration[0];
          const e = getValueOfDecl(valueDeclaration[1]);
          // `ast.IsBinaryExpression(decl)`
          const hir = checkerHir(this.c, file);
          const kind = hir.exprs[e].kind;
          if (kind.kind === ExprKindTag.Assign) {
            const exprKind = fileInCheckedKind(hir, kind.target);
            if (exprKind.kind === ExprKindTag.Index) {
              const index = exprKind.index;
              if (!isParenthesized(hir, index) && isPropertyAccessEntityNameExpression(hir, index)) this.trackComputedName(file, index);
            }
          }
          return;
        }
        return;
      }
    } else if (source.kind === PropSourceKind.Literal) {
      const { first: file2, second: p } = source;
      file = file2;
      key = checkerHir(this.c, file2).props[p].key;
    } else {
      return;
    }
    // `hasLateBindableName`
    if (key.kind === PropKeyKind.Computed) {
      const e = key.value;
      if (isEntityNameExpression(checkerHir(this.c, file), e)) {
        this.trackComputedName(file, e);
      }
    }
  }

  /** `trackComputedName(accessExpression, b.ctx.enclosingDeclaration)` */
  trackComputedName(this: Pinned<Printer>, file: FileId, accessExpression: ExprId): void {
    const at = this.enclosingDeclaration;
    if (at === null) return;
    const files = this.c.files;
    const hir = checkerHir(this.c, file);
    const identifier = firstIdentifier(hir, accessExpression);
    const kind = hir.exprs[identifier].kind;
    if (kind.kind !== ExprKindTag.Ident) return;
    const name = kind.value;
    const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
    // A name that doesn't resolve where the type is printed is tracked as the symbol it
    // resolves to in its source position, which should be inaccessible.
    let location: [FileId, ScopeId] = [at.file, at.scope];
    let symbol = files.resolveName(location[0], location[1], name, meaning);
    if (symbol === null) {
      location = [file, enclosingScopeOfExpr(this.c, file, identifier)];
      symbol = files.resolveName(location[0], location[1], name, meaning);
    }
    if (symbol !== null) {
      noteUseOfTrackedName(this.c, location[0], location[1], name, meaning);
      this.trackSymbol(symbol, SYM_FLAGS_VALUE);
    }
  }

  /** Only the tracking part of `parameterToParameterDeclarationName`, which tracks nothing for an identifier. */
  trackParameterDeclarationName(this: Pinned<Printer>, file: FileId, parameter: ParamId): void {
    const hir = checkerHir(this.c, file);
    const name = hir.params[parameter].pat;
    if (this.enclosingDeclaration !== null && patIdIsSome(name)) {
      const kind = hir.pats[name].kind;
      if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) {
        this.trackComputedNamesIn(file, hir.node<PatId>(name, patIdToNode));
      }
    }
  }

  /**
   * Only the tracking part of `cloneBindingName`, which tracks the late-bindable names in `node`
   * of `file`. Its visitor also enters the initializers that it then removes.
   */
  trackComputedNamesIn(this: Pinned<Printer>, file: FileId, node: SemaNodeNode): void {
    const hir = checkerHir(this.c, file);
    // `isLateBindableName`
    if (hir.withKind(node) === Kind.ComputedPropertyName) {
      const data = hir.data(hir.expression(node));
      if (data.kind === NodeDataKind.Expr) {
        const name = data.value;
        if (isEntityNameExpression(hir, name) && memberName(this.c, file, { kind: PropKeyKind.Computed, value: name }) !== null)
          this.trackComputedName(file, name);
      }
    }
    const children = pinned(new Vec<u32>());
    hir.forEachChild(node, child => {
      children.push(child);
      return false;
    });
    for (const child of children.all()) {
      this.trackComputedNamesIn(file, child);
    }
  }

  /** `len(ast.SymbolName(propertySymbol))` */
  lengthOfSymbolName(this: Pinned<Printer>, name: SemaAtom): usize {
    return lengthOfLateBoundName(this.c, name) ?? writtenName(this.c, name).length;
  }

  /** `addPropertyToElementList` */
  addPropertyToElementList(this: Pinned<Printer>, prop: Pinned<Prop>, mapper: MapperId, elements: Pinned<Vec<Pinned<Buf>>>): void {
    const source = prop.source;
    const reverseMapped = source.kind === PropSourceKind.ReverseMapped ? this.reverseMappedProperty(source.first, prop.name) : null;
    const usesPlaceholder = reverseMapped !== null && this.shouldUsePlaceholderForProperty(reverseMapped);
    const isOptional = (prop.flags & PROP_FLAGS_OPTIONAL) !== 0;
    const isReadonly = isReadonlySymbol(this.c, prop);
    // `getNonMissingTypeOfSymbol`
    let propertyType: TypeId;
    if (usesPlaceholder) {
      propertyType = TYPE_ID_ANY;
    } else {
      const ty = typeOfProp(this.c, prop, mapper);
      propertyType = removeMissingType(this.c, ty, isOptional);
    }
    // `isLateBoundName`
    if (check_Atoms(this.c).isSymbolName(prop.name)) this.trackLateBoundName(prop);
    const declared = reverseMapped !== null ? this.propertyWithDeclarations(reverseMapped.owner, prop.name) : null;
    let name: Pinned<Buf>;
    if (declared !== null) {
      declared.flags = (declared.flags & ~PROP_FLAGS_METHOD) >>> 0;
      name = this.propertyName(declared);
    } else {
      name = this.propertyName(prop);
    }
    const more = this.lengthOfSymbolName(prop.name) + 1;
    this.approximateLength += more;
    if ((prop.flags & PROP_FLAGS_ACCESSOR) !== 0) {
      const writeType = writeTypeOfProp(this.c, prop, mapper);
      const [inClass, isField]: [boolean, boolean] = this.accessorDeclaration(prop);
      const isError = isErrorType(this.c, propertyType) || isErrorType(this.c, writeType);
      if (!isError && (propertyType !== writeType || (inClass && !isField))) {
        const symbolMapper = compose(this.c, prop.mapper, mapper);
        const all: Lasting<[MemberKind, SignatureKind][]> = [
          [MemberKind.Getter, SignatureKind.GetAccessor],
          [MemberKind.Setter, SignatureKind.SetAccessor],
        ];
        for (const [accessor, kind] of all) {
          const accessorOfKind = this.accessorOfKind(prop, accessor);
          if (accessorOfKind === null) continue;
          const [file, declaration, func] = accessorOfKind;
          const signature = sigOfFn(this.c, file, func);
          const signature2 = instantiateSig(this.c, signature, symbolMapper);
          const text = pinned(this.signatureToText(signature2, kind, name.bytes(), false, null));
          const buffer = pinned(this.commentsBefore(file, declaration));
          elements.push(concat(buffer.bytes(), text.bytes(), letters(";")));
        }
        return;
      }
      // The two signatures that `newSignature` creates for an `accessor` field have no declaration.
      if (!isError && inClass) {
        this.approximateLength += 3;
        const getter = pinned(this.typeToNodeWithoutInferenceFallback(propertyType));
        const comments = pinned(this.commentsOfValueDeclaration(prop));
        elements.push(concat(comments.bytes(), letters("get "), name.bytes(), letters("(): "), getter.text.bytes(), letters(";")));
        this.approximateLength += 3;
        const setter = pinned(this.typeToNode(writeType));
        this.approximateLength += 10;
        elements.push(concat(letters("set "), name.bytes(), letters("(arg: "), setter.text.bytes(), letters(");")));
        return;
      }
    }
    const isFunction =
      (prop.flags & PROP_FLAGS_METHOD) !== 0 ||
      holdsFor(
        prop.source,
        source => source.kind === PropSourceKind.Symbol && (this.c.files.flags(source.value) & SYM_FLAGS_FUNCTION) !== 0,
      );
    if (isFunction && !isReadonly) {
      const hasProperties =
        isObjectType(this.c, propertyType) &&
        isSomeAnd(checkerMembers(this.c, propertyType), members2 => members2.resolved.shape.props.length !== 0);
      if (!hasProperties) {
        const callable = filter(this.c, propertyType, (given, member) => !typeIdIsUndefined(member));
        const signatures = shapeSignatures(this.c, callable, false);
        for (const signature of listDeref<SigId>(signatures)) {
          const text = pinned(this.signatureToText(signature, SignatureKind.Method, name.bytes(), isOptional, null));
          // `core.Coalesce(signature.declaration, propertySymbol.ValueDeclaration)`
          const origin = checkerTypes(this.c).sigOrigin(signature);
          const decl = sigDecl(this.c, origin);
          let comments: Pinned<Buf>;
          if (decl !== null) {
            const [file, func] = decl;
            const owner = checkerBound(this.c, file).fns[func].owner;
            let declaration: SemaNodeNode;
            if (owner.kind === FnOwnerKind.Member) {
              const m = owner.value;
              declaration = checkerHir(this.c, file).node<MemberId>(m, memberIdToNode);
            } else if (owner.kind === FnOwnerKind.Expr) {
              const e = owner.value;
              const parentOfExpr = checkerBound(this.c, file).parentOfExpr(e);
              if (parentOfExpr.kind === ParentKind.Prop) {
                const p = parentOfExpr.value;
                declaration = checkerHir(this.c, file).node<PropId>(p, propIdToNode);
              } else {
                declaration = NODE_NONE;
              }
            } else {
              declaration = NODE_NONE;
            }
            comments = this.commentsBefore(file, declaration);
          } else {
            comments = this.commentsOfValueDeclaration(prop);
          }
          elements.push(concat(comments.bytes(), text.bytes(), letters(";")));
        }
        if (listDeref<SigId>(signatures).length !== 0 || !isOptional) return;
      }
    }
    let node: Pinned<Node>;
    if (usesPlaceholder) {
      node = this.elidedInformationPlaceholder();
    } else {
      if (reverseMapped !== null) {
        this.reverseMappedStack.push(reverseMapped);
      }
      const node2 = pinned(printerSerializeTypeOfProperty(this, prop, propertyType));
      if (reverseMapped !== null) this.reverseMappedStack.length > 0 ? this.reverseMappedStack.pop() : null;
      node = node2;
    }
    let modifier: Bytes;
    if (isReadonly) {
      this.approximateLength += 9;
      modifier = letters("readonly ");
    } else {
      modifier = NOTHING;
    }
    const question = isOptional ? letters("?") : NOTHING;
    const comments = pinned(this.commentsOfValueDeclaration(prop));
    elements.push(concat(comments.bytes(), modifier, name.bytes(), question, letters(": "), node.text.bytes(), letters(";")));
  }

  /**
   * `getLiteralText` for a string literal that has no position: `text`, in the quotes of the
   * literal at `start` of `file`, under `EFNoAsciiEscaping`.
   */
  clonedStringLiteralText(this: Pinned<Printer>, file: FileId, text: SemaAtom, start: u32): Buf {
    const all = cowDeref_U8s(checkerHir(this.c, file).text);
    let quote: u8;
    if (start < all.length && (all[start] === ch("'") || all[start] === ch("`"))) {
      const allQuote = all[start];
      quote = allQuote;
    } else {
      quote = ch('"');
    }
    return quoted(check_Atoms(this.c).bytes(text), quote, false);
  }

  /**
   * `emitTemplateLiteral` for a deep clone of `template` of `file`. `RawText` of each piece is
   * what the source has.
   */
  clonedTemplateText(this: Pinned<Printer>, file: FileId, template: ExprId): Pinned<Buf> | null {
    const hir = checkerHir(this.c, file);
    const kind = hir.exprs[template].kind;
    if (kind.kind !== ExprKindTag.Template) return null;
    const exprs = kind.exprs;
    // The `` ` `` or the `}` that the next piece starts with.
    let at: usize = hir.exprs[template].pos;
    const text = pinned(new Buf());
    const range = exprs.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const substitution = exprIdFrom(all[i]);
      const [end, isSubstitution]: [usize, boolean] = templateText(cowDeref_U8s(hir.text), at + 1);
      if (!isSubstitution) return null;
      const all2 = cowDeref_U8s(hir.text);
      if (!(at <= end && end <= all2.length)) return null;
      text.add(cut(all2, at, end));
      const clonedExpressionText = this.clonedExpressionText(file, substitution, OperatorPrecedence.Comma);
      if (clonedExpressionText === null) return null;
      text.add(clonedExpressionText.bytes());
      const end2 = endOfExpr(this.c, file, substitution);
      at = skipTriviaFrom(this.c, file, end2);
      const all3 = cowDeref_U8s(hir.text);
      if (!(at < all3.length && all3[at] === ch("}"))) return null;
    }
    const [end, isSubstitution]: [usize, boolean] = templateText(cowDeref_U8s(hir.text), at + 1);
    const all2 = cowDeref_U8s(hir.text);
    if (!(at <= end && end <= all2.length)) return null;
    const last = cut(all2, at, end);
    if (isSubstitution || last.length < 2 || !endsWithText(last, "`")) return null;
    text.add(last);
    return text;
  }

  /**
   * `emitExpression(node, precedence)` for a deep clone of the expression `e` of `file`. No node
   * of a clone has a position, so `getTextOfNode` and `getLiteralText` emit `node.Text()` and
   * everything is on one line. Returns `None` if it contains an object or array literal, a
   * function, a class, JSX or a type node, which have their own emitters.
   */
  clonedExpressionText(this: Pinned<Printer>, file: FileId, e: ExprId, precedence: OperatorPrecedence): Pinned<Buf> | null {
    if (isStackLow(this.c)) return null;
    const hir = checkerHir(this.c, file);
    const emitArguments = (list: IdList<ExprId>): Pinned<Buf> | null => {
      // `emitArgument` of each: `LFCallExpressionArguments`
      const range = list.range();
      const all = hir.ids;
      const [from, to] = range;
      const vec = pinned(new Vec<Pinned<Buf>>());
      let found: boolean = true;
      for (let i = from; i < to; i++) {
        const clonedExpressionText2 = this.clonedExpressionText(file, exprIdFrom(all[i]), OperatorPrecedence.Spread);
        if (clonedExpressionText2 !== null) vec.push(clonedExpressionText2);
        if (clonedExpressionText2 === null) {
          found = false;
          break;
        }
      }
      if (!found) return null;
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of vec.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      return concat(letters("("), buf.bytes(), letters(")"));
    };
    const kind = fileInCheckedKind(hir, e);
    let text: Pinned<Buf>;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          text = this.text(name);
          break matched;
        }
        case ExprKindTag.PrivateIdentifier: {
          const name = kind.value;
          text = this.text(name);
          break matched;
        }
        case ExprKindTag.This:
          text = Buf.ofText("this");
          break matched;
        case ExprKindTag.Super:
          text = Buf.ofText("super");
          break matched;
        case ExprKindTag.Null:
          text = Buf.ofText("null");
          break matched;
        case ExprKindTag.True:
          text = Buf.ofText("true");
          break matched;
        case ExprKindTag.False:
          text = Buf.ofText("false");
          break matched;
        case ExprKindTag.Number:
        case ExprKindTag.BigInt:
          text = printerTextOfNumberLiteral(this, file, e);
          break matched;
        case ExprKindTag.String:
          text = this.clonedStringLiteralText(file, kind.value, hir.exprs[e].pos);
          break matched;
        case ExprKindTag.Regex: {
          const all = cowDeref_U8s(hir.text);
          const from = hir.exprs[e].pos;
          const to = hir.exprs[e].end;
          if (!(from <= to && to <= all.length)) return null;
          const rawText = cut(all, from, to);
          text = Buf.of(rawText);
          break matched;
        }
        case ExprKindTag.Template: {
          const clonedTemplateText = this.clonedTemplateText(file, e);
          if (clonedTemplateText === null) return null;
          text = clonedTemplateText;
          break matched;
        }
        case ExprKindTag.TaggedTemplate: {
          const call = kind.value;
          if (listAtIsEmpty(hir.calls[call].typeArgs)) {
            const template = this.clonedTemplateText(file, fileInTemplateOf(hir, call));
            if (template === null) return null;
            const clonedExpressionText2 = this.clonedExpressionText(file, hir.calls[call].callee, OperatorPrecedence.Member);
            if (clonedExpressionText2 === null) return null;
            text = concat(clonedExpressionText2.bytes(), letters(" "), template.bytes());
            break matched;
          }
          break;
        }
        case ExprKindTag.Dot: {
          const { obj, name, chain } = kind;
          const object2 = this.clonedExpressionText(file, obj, operatorPrecedenceForChain(chain));
          if (object2 === null) return null;
          // `mayNeedDotDotForPropertyAccess`. `TokenFlagsWithSpecifier`: `0x`, `0b`, `0o`.
          const all = cowDeref_U8s(hir.text);
          const from = hir.exprs[obj].pos;
          const rawText = from <= all.length ? cut(all, from) : NOTHING;
          const kind2 = hir.exprs[obj].kind;
          const mayNeedDotDot =
            kind2.kind === ExprKindTag.Number &&
            !isParenthesized(hir, obj) &&
            !(
              rawText.length >= 2 &&
              rawText[0] === ch("0") &&
              (rawText[1] === ch("x") ||
                rawText[1] === ch("X") ||
                rawText[1] === ch("b") ||
                rawText[1] === ch("B") ||
                rawText[1] === ch("o") ||
                rawText[1] === ch("O"))
            ) &&
            indexOfAny(object2.bytes(), letters(".eE")) === null;
          const dot = chain === Chain.Start ? letters("?.") : mayNeedDotDot ? letters("..") : letters(".");
          const buffer = pinned(this.text(name));
          text = concat(object2.bytes(), dot, buffer.bytes());
          break matched;
        }
        case ExprKindTag.Index: {
          const { obj, index, chain } = kind;
          const object2 = this.clonedExpressionText(file, obj, operatorPrecedenceForChain(chain));
          if (object2 === null) return null;
          const index2 = this.clonedExpressionText(file, index, OperatorPrecedence.Comma);
          if (index2 === null) return null;
          text = concat(object2.bytes(), chain === Chain.Start ? letters("?.") : NOTHING, letters("["), index2.bytes(), letters("]"));
          break matched;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (listAtIsEmpty(hir.calls[call].typeArgs)) {
            const call2 = hir.calls[call];
            // `emitCallee`: `isNewExpressionWithoutArguments`
            const expression = operatorPrecedenceForExpression(hir, call2.callee);
            let callee: Pinned<Buf>;
            if (expression === OperatorPrecedence.LeftHandSide) {
              const clonedExpressionText2 = this.clonedExpressionText(file, call2.callee, OperatorPrecedence.Parentheses);
              if (clonedExpressionText2 === null) return null;
              callee = clonedExpressionText2;
            } else {
              const clonedExpressionText2 = this.clonedExpressionText(file, call2.callee, operatorPrecedenceForChain(call2.chain));
              if (clonedExpressionText2 === null) return null;
              callee = clonedExpressionText2;
            }
            const all = call2.chain === Chain.Start ? letters("?.") : NOTHING;
            const buf = emitArguments(call2.args);
            if (buf === null) return null;
            text = concat(callee.bytes(), all, buf.bytes());
            break matched;
          }
          break;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (listAtIsEmpty(hir.calls[call].typeArgs)) {
            const call2 = hir.calls[call];
            const kind = hir.exprs[call2.callee].kind;
            const isCall = kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.ImportCall;
            const callee = this.clonedExpressionText(
              file,
              call2.callee,
              isCall ? OperatorPrecedence.Parentheses : OperatorPrecedence.Member,
            );
            if (callee === null) return null;
            // `LFOptionalIfNil`
            if (call2.closePos === 0xffffffff) {
              text = concat(letters("new "), callee.bytes());
            } else {
              const buf = emitArguments(call2.args);
              if (buf === null) return null;
              text = concat(letters("new "), callee.bytes(), buf.bytes());
            }
            break matched;
          }
          break;
        }
        case ExprKindTag.Unary: {
          if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
            const op = kind.op;
            const clonedExpressionText2 = this.clonedExpressionText(file, kind.operand, OperatorPrecedence.LeftHandSide);
            if (clonedExpressionText2 === null) return null;
            text = concat(clonedExpressionText2.bytes(), unaryOperatorText(op));
            break matched;
          }
          const op = kind.op;
          const operand = kind.operand;
          const kind2 = hir.exprs[operand].kind;
          const inner = kind2.kind === ExprKindTag.Unary && !isParenthesized(hir, operand) ? kind2.op : null;
          let space: Bytes;
          matched2: {
            switch (op) {
              case UnOp.Typeof:
              case UnOp.Void:
              case UnOp.Delete:
                space = letters(" ");
                break matched2;
              case UnOp.Plus:
                if (inner !== null && (inner === UnOp.Plus || inner === UnOp.PreInc)) {
                  space = letters(" ");
                  break matched2;
                }
                break;
              case UnOp.Minus:
                if (inner !== null && (inner === UnOp.Minus || inner === UnOp.PreDec)) {
                  space = letters(" ");
                  break matched2;
                }
                break;
            }
            space = NOTHING;
          }
          const all = unaryOperatorText(op);
          const clonedExpressionText2 = this.clonedExpressionText(file, operand, OperatorPrecedence.Unary);
          if (clonedExpressionText2 === null) return null;
          text = concat(all, space, clonedExpressionText2.bytes());
          break matched;
        }
        case ExprKindTag.Binary: {
          const op = kind.op;
          const { left, right } = kind;
          const [leftPrecedence, rightPrecedence]: [OperatorPrecedence, OperatorPrecedence] = operatorPrecedenceForOperands(
            hir,
            op,
            left,
            right,
          );
          const left2 = this.clonedExpressionText(file, left, leftPrecedence);
          if (left2 === null) return null;
          const right2 = this.clonedExpressionText(file, right, rightPrecedence);
          if (right2 === null) return null;
          const space = op === BinOp.Comma ? NOTHING : letters(" ");
          const operator = pinned(operatorText(op, false));
          text = concat(left2.bytes(), space, operator.bytes(), letters(" "), right2.bytes());
          break matched;
        }
        case ExprKindTag.Assign: {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const { target, value } = kind;
          const operator = op !== null ? pinned(operatorText(op, true)) : pinned(Buf.ofText("="));
          const target2 = this.clonedExpressionText(file, target, OperatorPrecedence.Conditional);
          if (target2 === null) return null;
          const value2 = this.clonedExpressionText(file, value, OperatorPrecedence.Yield);
          if (value2 === null) return null;
          text = concat(target2.bytes(), letters(" "), operator.bytes(), letters(" "), value2.bytes());
          break matched;
        }
        case ExprKindTag.Cond: {
          const test = kind.test;
          const branches2 = fileInBranches(hir, kind.branches);
          const { yes, no } = branches2;
          const test2 = this.clonedExpressionText(file, test, OperatorPrecedence.LogicalOr);
          if (test2 === null) return null;
          const yes2 = this.clonedExpressionText(file, yes, OperatorPrecedence.Yield);
          if (yes2 === null) return null;
          const no2 = this.clonedExpressionText(file, no, OperatorPrecedence.Yield);
          if (no2 === null) return null;
          text = concat(test2.bytes(), letters(" ? "), yes2.bytes(), letters(" : "), no2.bytes());
          break matched;
        }
        case ExprKindTag.Spread: {
          const operand = kind.value;
          const clonedExpressionText2 = this.clonedExpressionText(file, operand, OperatorPrecedence.Yield);
          if (clonedExpressionText2 === null) return null;
          text = concat(letters("..."), clonedExpressionText2.bytes());
          break matched;
        }
        case ExprKindTag.Await: {
          const operand = kind.value;
          const clonedExpressionText2 = this.clonedExpressionText(file, operand, OperatorPrecedence.Unary);
          if (clonedExpressionText2 === null) return null;
          text = concat(letters("await "), clonedExpressionText2.bytes());
          break matched;
        }
        case ExprKindTag.Yield: {
          const exprId = kind.value;
          const keyword = kind.star ? letters("yield*") : letters("yield");
          if (exprIdIsSome(exprId)) {
            const clonedExpressionText2 = this.clonedExpressionText(file, exprId, OperatorPrecedence.Yield);
            if (clonedExpressionText2 === null) return null;
            text = concat(keyword, letters(" "), clonedExpressionText2.bytes());
          } else {
            text = Buf.of(keyword);
          }
          break matched;
        }
        case ExprKindTag.NonNull: {
          const operand = kind.value;
          // In a run of `NonNullExpression`s, the operand of each one except the innermost is
          // another one, in parentheses.
          const inside = nonNullEndsIn(hir, e).length;
          const buffer = pinned(repeat(letters("("), inside));
          const clonedExpressionText2 = this.clonedExpressionText(file, operand, OperatorPrecedence.Member);
          if (clonedExpressionText2 === null) return null;
          const buffer2 = pinned(repeat(letters(")!"), inside));
          text = concat(buffer.bytes(), clonedExpressionText2.bytes(), letters("!"), buffer2.bytes());
          break matched;
        }
        case ExprKindTag.AsConst: {
          const operand = kind.value;
          if (hir.isTypeAssertion(e, operand)) {
            const clonedExpressionText2 = this.clonedExpressionText(file, operand, OperatorPrecedence.Update);
            if (clonedExpressionText2 === null) return null;
            text = concat(letters("<const>"), clonedExpressionText2.bytes());
            break matched;
          }
          const operand2 = kind.value;
          const clonedExpressionText2 = this.clonedExpressionText(file, operand2, OperatorPrecedence.Relational);
          if (clonedExpressionText2 === null) return null;
          text = concat(clonedExpressionText2.bytes(), letters(" as const"));
          break matched;
        }
        case ExprKindTag.ImportCall: {
          const args = kind.args;
          if (fileInTypeArgsOfImportCall(hir, args).isEmpty()) {
            const buf = emitArguments(args);
            if (buf === null) return null;
            text = concat(letters("import"), buf.bytes());
            break matched;
          }
          break;
        }
        case ExprKindTag.ImportMeta:
          text = Buf.ofText("import.meta");
          break matched;
        case ExprKindTag.NewTarget: {
          const name = kind.value;
          const buffer = pinned(this.text(name));
          text = concat(letters("new."), buffer.bytes());
          break matched;
        }
      }
      return null;
    }
    const sourceParentheses = parenthesesAround(hir, e).length;
    const parentheses =
      sourceParentheses === 0 ? bitOf(operatorPrecedenceCmp(operatorPrecedenceForExpression(hir, e), precedence) < 0) : sourceParentheses;
    const buffer = pinned(repeat(letters("("), parentheses));
    const buffer2 = pinned(repeat(letters(")"), parentheses));
    return concat(buffer.bytes(), text.bytes(), buffer2.bytes());
  }

  /** The same for the property name of the binding element `p`. Also returns `None` for an identifier. */
  clonedPropertyNameText(this: Pinned<Printer>, file: FileId, p: PatPropId): Pinned<Buf> | null {
    const hir = checkerHir(this.c, file);
    const key = hir.patProps[p].key;
    let name: SemaAtom;
    switch (key.kind) {
      case PropKeyKind.Name:
        name = key.value;
        break;
      case PropKeyKind.Computed: {
        // `emitComputedPropertyName`
        const expression = this.clonedExpressionText(file, key.value, OperatorPrecedence.Yield);
        if (expression === null) return null;
        return concat(letters("["), expression.bytes(), letters("]"));
      }
      case PropKeyKind.Private:
      case PropKeyKind.None:
        return null;
    }
    switch (hir.patProps[p].nameKind) {
      case NameKind.StringLiteral:
        return this.clonedStringLiteralText(file, name, hir.patProps[p].keyPos);
      case NameKind.NumericLiteral:
        return this.text(name);
      case NameKind.ComputedString: {
        const literal = hir.start(nodeWith(hir.node<PatPropId>(p, patPropIdToNode), Part.NameLiteral));
        const literal2 = pinned(this.clonedStringLiteralText(file, name, literal));
        return concat(letters("["), literal2.bytes(), letters("]"));
      }
      case NameKind.ComputedNumber: {
        const buffer = pinned(this.text(name));
        return concat(letters("["), buffer.bytes(), letters("]"));
      }
      default:
        return null;
    }
  }

  /**
   * `cloneBindingName`: a name or a binding pattern, on one line and without initializers. For
   * the declaration transformer, `filterBindingPatternInitializers`, which keeps the nodes.
   */
  bindingNameText(this: Pinned<Printer>, file: FileId, pat: PatId): Buf {
    if (patIdIsNone(pat)) return new Buf();
    const hir = checkerHir(this.c, file);
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return new Buf();
      case PatKindTag.Ident: {
        const name = kind.value;
        return this.text(name);
      }
      case PatKindTag.Object: {
        const props = kind.value;
        const parts = pinned(roomy<Pinned<Buf>>(props.len));
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = patPropIdFrom(i);
          const prop = hir.patProps[p];
          const value = pinned(this.bindingNameText(file, prop.value));
          let buf: Pinned<Buf>;
          if (prop.isRest) {
            buf = concat(letters("..."), value.bytes());
          } else if (patIdIsSome(prop.value) && hir.pats[prop.value].pos === prop.pos) {
            buf = value;
          } else {
            const cloned = this.isTransformer ? null : this.clonedPropertyNameText(file, p);
            const name = cloned ?? pinned(this.propertyKeyText(file, hir.propertyName(hir.node<PatPropId>(p, patPropIdToNode))));
            buf = concat(name.bytes(), letters(": "), value.bytes());
          }
          parts.push(buf);
        }
        const fromStart = props.start;
        const end2 = (props.start + props.len) >>> 0;
        const ends = pinned(new Vec<u32>());
        ends.reserve(Math.max(end2 - fromStart, 0));
        for (let i = fromStart; i < end2; i++) {
          ends.push(endOfPatProp(this.c, file, patPropIdFrom(i)));
        }
        if (parts.length === 0) {
          return Buf.ofText("{}");
        }
        const open = (hir.pats[pat].pos + 1) >>> 0;
        const list = pinned(this.listText(file, parts, ends.all(), open, letters(","), true, USIZE_MAX));
        return concat(letters("{ "), list.bytes(), letters(" }"));
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const parts = pinned(roomy<Pinned<Buf>>(elems.len));
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = from; i < end; i++) {
          const e = patElemIdFrom(i);
          const name = pinned(this.bindingNameText(file, hir.patElems[e].pat));
          parts.push(hir.patElems[e].isRest ? concat(letters("..."), name.bytes()) : name);
        }
        const fromStart = elems.start;
        const end2 = (elems.start + elems.len) >>> 0;
        const ends = pinned(new Vec<u32>());
        ends.reserve(Math.max(end2 - fromStart, 0));
        for (let i = fromStart; i < end2; i++) {
          ends.push(endOfPatElem(this.c, file, patElemIdFrom(i)));
        }
        const open = (hir.pats[pat].pos + 1) >>> 0;
        const list = pinned(this.listText(file, parts, ends.all(), open, letters(","), true, USIZE_MAX));
        return concat(letters("["), list.bytes(), letters("]"));
      }
    }
  }

  /**
   * `emitListItems` for a single-line list whose elements are nodes of `file`. `parts` is the emitted text
   * of each element and `ends` is their `End()`. `first_pos` is `Pos()` of the first element, unless that
   * equals `Pos()` of the list's parent, which emits those comments. Every other element starts at the end
   * of the preceding delimiter. For `delimiter` and `parent_end`, see `Writer::emit_list_items`. The
   * comments between the elements are emitted when a declaration file is emitted for `file`.
   */
  listText(
    this: Pinned<Printer>,
    file: FileId,
    parts: Pinned<Vec<Pinned<Buf>>>,
    ends: Lasting<u32[]>,
    firstPos: u32 | null,
    delimiter: Bytes,
    allowsTrailingComma: boolean,
    parentEnd: usize,
  ): Buf {
    const text = cowDeref_U8s(checkerHir(this.c, file).text);
    const token = delimiter.length > 0 ? delimiter[delimiter.length - 1] : ch(",");
    let hasTrailingComma = allowsTrailingComma;
    if (hasTrailingComma) {
      if (ends.length > 0) {
        // End of the delimiter that follows the element ending at `end`.
        const at = skipTriviaFrom(this.c, file, ends[ends.length - 1]);
        hasTrailingComma = at < text.length && text[at] === token;
      } else {
        hasTrailingComma = false;
      }
    }
    const indent = this.indent;
    if (!(indent !== null && this.shouldEmitComments(file))) {
      const separator = pinned(concat(delimiter, letters(" ")));
      const comma = hasTrailingComma ? letters(",") : NOTHING;
      const all = pinned(new Buf());
      let isFirst = true;
      for (const part of parts.all()) {
        if (!isFirst) all.add(separator.bytes());
        isFirst = false;
        all.add(part.bytes());
      }
      return concat(all.bytes(), comma);
    }
    let pos: u32 | null = firstPos;
    const elements = pinned(roomyRecords<Element>(parts.length));
    const all = parts.all();
    const count = Math.min(all.length, ends.length);
    for (let i = 0; i < count; i++) {
      const part = all[i];
      const end = ends[i];
      elements.push(new Element(pos !== null ? [pos, end] : null, part.moved()));
      const at = skipTriviaFrom(this.c, file, end);
      pos = at < text.length && text[at] === token ? (at + 1) >>> 0 : null;
    }
    const writer = pinned(Writer.new(text, indent));
    const format = new ListFormat(false, hasTrailingComma);
    writer.emitListItems(elements.all(), delimiter, format, parentEnd);
    return writer.text.moved();
  }

  /** `signature.parameters`, each with the information that `symbolToParameterDeclaration` computes for it. */
  signatureParameters(this: Pinned<Printer>, signature: SigId): Vec<Parameter> {
    const sig = checkerTypes(this.c).sig(signature);
    let file: u32;
    let func: u32;
    let mapper: u32;
    switch (sig.kind) {
      case SigDataKind.WithReturn: {
        const inner = sig.sig;
        return this.signatureParameters(inner);
      }
      case SigDataKind.Synth: {
        const params = sig.value.params;
        const list = pinned(roomy<Parameter>(params.length));
        for (let i = 0; i < params.length; i++) {
          const parameter = params[i];
          const name = atomIsSome(parameter.name) ? pinned(this.text(parameter.name)) : pinned(concat(letters("arg"), itoa<usize>(i)));
          list.push(new Parameter(name, name.length, parameter.ty, parameter.optional, parameter.rest, /* declaration */ null));
        }
        return list.moved();
      }
      case SigDataKind.DefaultConstruct: {
        const base = defaultConstructBaseSig(this.c, signature);
        if (base !== null && base !== signature) return this.signatureParameters(base);
        return new Vec<Parameter>();
      }
      case SigDataKind.Decl: {
        const { file: file2, func: func2, mapper: mapper2 } = sig;
        file = file2;
        func = func2;
        mapper = mapper2;
        break;
      }
      case SigDataKind.Construct: {
        const { file: file2, func: func2, mapper: mapper2 } = sig;
        file = file2;
        func = func2;
        mapper = mapper2;
        break;
      }
    }
    const hir = checkerHir(this.c, file);
    const parameters = hir.fns[func].params;
    const strict = this.c.p.files.options.strictNullChecks;
    const mapsThisOnly = checkerMapsThisOnly(this.c, mapper);
    const list = pinned(roomy<Parameter>(parameters.len));
    const from = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    const count = end - from;
    for (let i = 0; i < count; i++) {
      const p = paramIdFrom(from + i);
      const parameter = hir.params[p];
      const declared = typeOfParam(this.c, file, p);
      let ty: TypeId = mapsThisOnly && isThislessParameter(this.c, file, p) ? declared : instantiate(this.c, declared, mapper);
      const optional = isOptionalParameter(this.c, file, p);
      // `requiresAddingImplicitUndefined`: a parameter with an initializer that can't be
      // omitted accepts `undefined`.
      if (strict && !optional && exprIdIsSome(parameter.default_) && (parameter.flags & FLAGS_PARAMETER_PROPERTY) === 0) {
        const annotatedType = typeFromNode(this.c, file, parameter.ty);
        // `declaredParameterTypeContainsUndefined`
        const includesUndefined =
          typeNodeIdIsSome(parameter.ty) && (isErrorType(this.c, annotatedType) || containsUndefined(this.c, annotatedType));
        if (!includesUndefined) ty = check_Optional(this.c, ty);
      }
      const name = pinned(this.bindingNameText(file, parameter.pat));
      // A pattern is bound as `__0`, by its index among `node.Parent.Parameters()`.
      const nameLength =
        hir.pats[parameter.pat].kind.kind === PatKindTag.Ident
          ? name.length
          : 2 + usizeDigitCount(i + bitOf(paramIdIsSome(hir.fns[func].thisParam)));
      list.push(new Parameter(name, nameLength, ty, optional, (parameter.flags & FLAGS_REST) !== 0, /* declaration */ [file, p]));
    }
    return list.moved();
  }

  /** `getTupleElementLabel` for element `index` of the tuple type of the rest parameter `rest`. */
  tupleElementLabel(this: Pinned<Printer>, rest: Parameter, index: usize, flags: Wide): Buf {
    if (atomIsSome(elemFlagsLabel(flags))) return this.text(elemFlagsLabel(flags));
    const declaration = rest.declaration;
    if (declaration === null) return concat(rest.name.bytes(), letters("_"), itoa<usize>(index));
    const [file, parameter] = declaration;
    const name = checkerHir(this.c, file).params[parameter].pat;
    const label = tupleElementLabelFromBindingElement(this.c, file, name, true, index, flags);
    return this.text(label);
  }

  /**
   * `getExpandedParameters`: a rest parameter of tuple type is expanded into one parameter per
   * element.
   */
  expandedParameters(this: Pinned<Printer>, parameters: Lasting<Parameter[]>): Vec<Parameter> {
    let parameters2: [Parameter, Lasting<Parameter[]>] | null;
    if (parameters.length > 0) {
      const split = parameters[parameters.length - 1];
      parameters2 = split.rest ? [parameters[parameters.length - 1], subarray(parameters, 0, parameters.length - 1)] : null;
    } else {
      parameters2 = null;
    }
    if (parameters2 === null) return vecOf<Parameter>(parameters.map(x => x.clone()));
    const [rest, others] = parameters2;
    const data2 = data(this.c, rest.ty);
    if (data2.it.kind !== TypeDataKind.Tuple) return vecOf<Parameter>(parameters.map(x => x.clone()));
    const flags = data2.it.flags;
    const elems = typeArguments(this.c, rest.ty);
    const end = elems.length;
    const names = pinned(new Vec<Pinned<Buf>>());
    names.reserve(end);
    for (let i = 0; i < end; i++) {
      names.push(this.tupleElementLabel(rest, i, flags[i]));
    }
    // `getUniqAssociatedNamesFromTupleType`
    const unique = pinned(roomy<Pinned<Buf>>(names.length));
    const duplicates = pinned(new Vec<usize>());
    const bufs = names.all();
    for (let i = 0; i < bufs.length; i++) {
      const name = bufs[i];
      if (unique.all().some(other => isSame(other.bytes(), name.bytes()))) {
        duplicates.push(i);
      } else {
        unique.push(name.clone());
      }
    }
    for (const duplicate of duplicates.all()) {
      let counter: i32 = 1;
      let name: Pinned<Buf>;
      for (;;) {
        const name2 = pinned(concat(names.room[duplicate].bytes(), letters("_"), itoa<i32>(counter)));
        if (!unique.all().some(other => isSame(other.bytes(), name2.bytes()))) {
          name = name2;
          break;
        }
        counter = (counter + 1) | 0;
      }
      unique.push(name.clone());
      names.room[duplicate].become(name);
    }
    const expanded = pinned(vecOf(others.map(x => x.clone())));
    const namesBufs = names.all();
    for (let i = 0; i < namesBufs.length; i++) {
      const name = namesBufs[i];
      const isVariable = !flags[i].and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n));
      const nameLength = name.length;
      const ty = flags[i].and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST) ? arrayOf(this.c, elems[i]) : elems[i];
      const optional = !isVariable && flags[i].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL);
      expanded.push(new Parameter(name, nameLength, ty, optional, /* rest */ isVariable, /* declaration */ null));
    }
    return expanded.moved();
  }

  /** `symbolToParameterDeclaration` */
  parameterText(this: Pinned<Printer>, parameter: Parameter): Buf {
    const node = pinned(printerSerializeTypeOfParameter(this, parameter));
    const declaration = parameter.declaration;
    if (declaration !== null) {
      const [file, declaration2] = declaration;
      this.trackParameterDeclarationName(file, declaration2);
    }
    this.approximateLength += parameter.nameLength + 3;
    return concat(
      parameter.rest ? letters("...") : NOTHING,
      parameter.name.bytes(),
      parameter.optional ? letters("?") : NOTHING,
      letters(": "),
      node.text.bytes(),
    );
  }

  /** `serializeReturnTypeForSignature` */
  returnTypeNode(this: Pinned<Printer>, signature: SigId, tryReuse: boolean): Node {
    const of2 = sigDecl(this.c, signature);
    const declaration: [FileId, FnId] | null = of2 !== null ? [of2[0], of2[1]] : null;
    const all = this.enclosingSymbolTypes.all();
    let enclosing: [[u32, u32] | null, u32] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const [fileId, item] = all[i];
      if (declaration !== null && declaration[0] === fileId[0] && declaration[1] === fileId[1]) {
        enclosing = [fileId, item];
        break;
      }
    }
    let returned: TypeId;
    if (enclosing !== null) {
      const enclosingReturned = enclosing[1];
      returned = enclosingReturned;
    } else if (enclosing === null && declaration !== null) {
      const returned2 = sigReturn(this.c, signature);
      returned = instantiate(this.c, returned2, this.mapper);
    } else {
      returned = sigReturn(this.c, signature);
    }
    if (tryReuse && declaration !== null) {
      // `addSymbolTypeToContext`
      this.enclosingSymbolTypes.push([declaration, returned]);
      const reused = printerTryReuseReturnTypeOfSignature(this, signature, returned);
      if (this.enclosingSymbolTypes.length > 0) this.enclosingSymbolTypes.pop();
      if (reused !== null) return reused.moved();
    }
    // `serializeInferredReturnTypeForSignature`
    const predicate = sigPredicate(this.c, signature);
    if (predicate === null) return this.typeToNodeWithoutInferenceFallback(returned);
    const text = pinned(new Buf());
    if (predicate.asserts) text.addShort(0x2073747265737361n, 8);
    if (predicate.param !== null) {
      text.add(check_Atoms(this.c).bytes(predicate.name));
    } else {
      text.addShort(0x73696874n, 4);
    }
    const ty = predicate.ty;
    if (ty !== null) {
      const ty2 = instantiate(this.c, ty, this.mapper);
      text.addShort(0x20736920n, 4);
      text.add(pinned(this.typeToNodeWithoutInferenceFallback(ty2)).text.bytes());
    }
    return Node.simpleBuf(text);
  }

  /** `NodeBuilder.SerializeReturnTypeForSignature`, in this context. */
  serializeReturnTypeForSignature(this: Pinned<Printer>, signature: SigId): Node {
    "use inline";
    const outerScope = pinned(this.enterSignatureScope(signature, null)[1].copy());
    const returned = pinned(this.returnTypeNode(signature, true));
    this.leaveScope(outerScope);
    return returned.moved();
  }

  /**
   * `signatureToSignatureDeclarationHelper`, as printed text, without the `;` of a member.
   * `name` and `is_optional` are those of a method. `of` is the type that has `signature`.
   */
  signatureToText(this: Pinned<Printer>, signature: SigId, kind: SignatureKind, name: Bytes, isOptional: boolean, of: TypeId | null): Buf {
    const [head, returned]: [Pinned<Buf>, Pinned<Node>] = this.signatureToParts(signature, kind, name, isOptional, of);
    if (kind === SignatureKind.SetAccessor) return head.moved();
    return concat(head.bytes(), returned.text.bytes());
  }

  /** The same, split into everything before the return type, and the return type. */
  signatureToParts(
    this: Pinned<Printer>,
    signature: SigId,
    kind: SignatureKind,
    name: Bytes,
    isOptional: boolean,
    of: TypeId | null,
  ): [Pinned<Buf>, Pinned<Node>] {
    const enterSignatureScope = this.enterSignatureScope(signature, of);
    const expanded = enterSignatureScope[0];
    const outerScope = pinned(enterSignatureScope[1].copy());
    this.approximateLength += 3;
    const typeParameters = pinned(new Vec<Pinned<Buf>>());
    const ownTypeParameters = pinned(listIntoVec<TypeId>(sigTypeParams(this.c, signature)));
    const clones = pinned(this.typeParametersFromContext(signature));
    if (clones.length !== 0 && !this.hasInferenceContext(signature)) clones.length = 0;
    for (const parameter of ownTypeParameters.all()) {
      typeParameters.push(this.typeParameterDeclaration(parameter, clones.all()));
    }
    // A list with a variadic element that isn't last isn't expanded. Only a symbol that
    // `getExpandedParameters` creates has `CheckFlagsRestParameter`.
    let hasLeadingVariadic: boolean;
    if (expanded.length > 0) {
      const to = expanded.length - 1;
      const before = subarray(expanded.room, 0, to);
      let left = before;
      let found: boolean = false;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const item = left2[0];
        if (item.declaration !== null) continue;
        if (item.rest) {
          found = true;
          break;
        }
      }
      hasLeadingVariadic = found;
    } else {
      hasLeadingVariadic = false;
    }
    const listed = hasLeadingVariadic ? pinned(this.signatureParameters(signature)) : expanded;
    const parameters = pinned(roomy<Pinned<Buf>>(listed.length + 1));
    for (const parameter of listed.all()) {
      parameters.push(this.parameterText(parameter));
    }
    const thisParameter = sigThisParameter(this.c, signature);
    if (thisParameter !== null) {
      const [this_, declaredBy] = thisParameter;
      const node = pinned(printerSerializeTypeOfThisParameter(this, declaredBy, this_));
      this.approximateLength += 7;
      parameters.insert(0, concat(letters("this: "), node.text.bytes()));
    }
    const returned = pinned(this.returnTypeNode(signature, true));
    this.leaveScope(outerScope);
    let typeParameters2: Pinned<Buf>;
    if (typeParameters.length === 0) {
      typeParameters2 = new Buf();
    } else {
      const parameters = pinned(new Buf());
      let isFirst = true;
      for (const typeParameter of typeParameters.all()) {
        if (!isFirst) parameters.addShort(0x202cn, 2);
        isFirst = false;
        parameters.add(typeParameter.bytes());
      }
      typeParameters2 = concat(letters("<"), parameters.bytes(), letters(">"));
    }
    const parameters2 = pinned(new Buf());
    let isFirst = true;
    for (const parameter of parameters.all()) {
      if (!isFirst) parameters2.addShort(0x202cn, 2);
      isFirst = false;
      parameters2.add(parameter.bytes());
    }
    let head: Pinned<Buf>;
    switch (kind) {
      case SignatureKind.Call:
        head = concat(typeParameters2.bytes(), letters("("), parameters2.bytes(), letters("): "));
        break;
      case SignatureKind.Construct:
        head = concat(letters("new "), typeParameters2.bytes(), letters("("), parameters2.bytes(), letters("): "));
        break;
      case SignatureKind.Method: {
        const question = isOptional ? letters("?") : NOTHING;
        head = concat(name, question, typeParameters2.bytes(), letters("("), parameters2.bytes(), letters("): "));
        break;
      }
      case SignatureKind.GetAccessor:
        head = concat(letters("get "), name, letters("("), parameters2.bytes(), letters("): "));
        break;
      case SignatureKind.SetAccessor:
        head = concat(letters("set "), name, letters("("), parameters2.bytes(), letters(")"));
        break;
      case SignatureKind.FunctionType:
        head = concat(typeParameters2.bytes(), letters("("), parameters2.bytes(), letters(") => "));
        break;
      default: {
        const modifier = isAbstractSignature(this.c, signature) ? letters("abstract ") : NOTHING;
        head = concat(modifier, letters("new "), typeParameters2.bytes(), letters("("), parameters2.bytes(), letters(") => "));
        break;
      }
    }
    return [head, returned];
  }

  /**
   * `signature.mapper`: the mapper of the last `instantiateSignature`. `sig_decl` has the
   * composition of all of them. `of` is the type that has `signature`.
   */
  mapperOfSignature(this: Pinned<Printer>, signature: SigId, of: TypeId | null): MapperId | null {
    const decl = sigDecl(this.c, signature);
    if (decl === null) return null;
    const [file, func, composed] = decl;
    const held = of !== null ? data(this.c, of) : null;
    let mapper: MapperId;
    if (held !== null && held.it.kind === TypeDataKind.Synth && held.it.value.instantiationTarget !== null) {
      // `resolveAnonymousTypeMembers`: `instantiateSignatures(.., t.mapper)`
      mapper = held.it.value.mapper;
    } else {
      const steps = stepsOfSigMapper(this.c, file, func, composed);
      if (steps !== null) {
        const last = steps[1];
        mapper = last;
      } else {
        mapper = composed;
      }
    }
    return isInstantiating(this.c, mapper) ? mapper : null;
  }

  /**
   * `enterSignatureScope`. Returns the `getExpandedParameters` of `signature`, and the state
   * needed to leave the scope. `of` is the type that has `signature`.
   */
  enterSignatureScope(this: Pinned<Printer>, signature: SigId, of: TypeId | null): [Pinned<Vec<Parameter>>, Pinned<OuterScope>] {
    const savedMapper = this.mapper;
    const mapper = this.mapperOfSignature(signature, of);
    if (mapper !== null) this.mapper = mapper;
    const declared = pinned(this.signatureParameters(signature));
    const expanded = pinned(this.expandedParameters(declared.all()));
    const ownTypeParameters = pinned(listIntoVec<TypeId>(sigTypeParams(this.c, signature)));
    const decl = sigDecl(this.c, signature);
    const mapper2 = decl !== null ? decl[2] : MAPPER_ID_IDENTITY;
    const parameters = expanded.all();
    const all = mappedList<Parameter, [u32, u32] | null>(parameters, item => item.declaration);
    const declaredParameters = declared.all();
    const list = mappedList<Parameter, [u32, u32] | null>(declaredParameters, item => item.declaration);
    const outerScope = pinned(this.enterNewScope(all.all(), ownTypeParameters.all(), list.all(), mapper2));
    outerScope.mapper = savedMapper;
    return [expanded, outerScope.copy()];
  }

  /** `assignContextualParameterTypes`: `sig.typeParameters = context.typeParameters` */
  typeParametersFromContext(this: Pinned<Printer>, signature: SigId): Vec<TypeId> {
    const sig = checkerTypes(this.c).sig(signature);
    if (sig.kind === SigDataKind.WithReturn) {
      const inner = sig.sig;
      return this.typeParametersFromContext(inner);
    }
    return adoptedTypeParams(this.c, signature);
  }

  /**
   * `getInferenceContext(node) != nil` at the time the parameters of `signature`'s function
   * expression were contextually typed. That means the function is an argument of a call whose
   * type arguments are inferred, or is nested in a literal or a conditional expression that's
   * such an argument. The contextual signature is instantiated in that case, and
   * `instantiateSignature` clones its type parameters. Here the function has the declared ones.
   */
  hasInferenceContext(this: Pinned<Printer>, signature: SigId): boolean {
    const sig = checkerTypes(this.c).sig(signature);
    if (sig.kind === SigDataKind.WithReturn) {
      const inner = sig.sig;
      return this.hasInferenceContext(inner);
    }
    if (sig.kind !== SigDataKind.Decl) {
      return false;
    }
    const { file: file2, func: func2 } = sig;
    const at = takesContext(this.c, file2, func2);
    if (at === null) return false;
    let at2: ExprId = at;
    const hir = checkerHir(this.c, file2);
    const bound = checkerBound(this.c, file2);
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(at2);
      let exprId: ExprId;
      if (parentOfExpr.kind === ParentKind.Prop && exprIdIsSome(bound.propOwner[parentOfExpr.value])) {
        const p = parentOfExpr.value;
        exprId = bound.propOwner[p];
      } else if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind;
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const call = kind.value;
            if (hir.calls[call].callee !== at2) {
              const resolved = cachedResolvedSignature(this.c, file2, parent);
              const sig = resolved !== null ? resolved.sig : null;
              const declared = sig !== null ? sigDecl(this.c, sig) : null;
              return (
                listAtIsEmpty(hir.calls[call].typeArgs) &&
                declared !== null &&
                !checkerHir(this.c, declared[0]).fns[declared[1]].typeParams.isEmpty()
              );
            }
            return false;
          }
          case ExprKindTag.New: {
            const call = kind.value;
            if (hir.calls[call].callee !== at2) {
              const resolved = cachedResolvedSignature(this.c, file2, parent);
              const sig = resolved !== null ? resolved.sig : null;
              const declared = sig !== null ? sigDecl(this.c, sig) : null;
              return (
                listAtIsEmpty(hir.calls[call].typeArgs) &&
                declared !== null &&
                !checkerHir(this.c, declared[0]).fns[declared[1]].typeParams.isEmpty()
              );
            }
            return false;
          }
          case ExprKindTag.Array:
          case ExprKindTag.Cond:
            exprId = parent;
            break;
          default:
            return false;
        }
      } else {
        return false;
      }
      at2 = exprId;
    }
  }

  /** A function type or a constructor type: the only signature of `of`. */
  signatureToNode(this: Pinned<Printer>, signature: SigId, kind: SignatureKind, of: TypeId): Node {
    "use inline";
    const [head, returned]: [Pinned<Buf>, Pinned<Node>] = this.signatureToParts(signature, kind, NOTHING, false, of);
    return Node.function(head.bytes(), returned);
  }

  /** `createMappedTypeNodeFromType` */
  mappedTypeToNode(this: Pinned<Printer>, ty: TypeId): Node {
    const origin = mappedOrigin(this.c, ty);
    if (origin === null) return this.elidedInformationPlaceholder();
    const [file, node, mapper] = origin;
    const mapped = mappedDecl(this.c, file, node);
    const isConstrained = typeNodeIdIsSome(checkerHir(this.c, file).typeParams[mapped.param].constraint);
    const overKeyof = isConstrained ? mappedModifiersSource(this.c, file, node) : null;
    const generatesNames = (this.flags & GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS) !== 0;
    // `getModifiersTypeFromMappedType`
    const modifiers2 = overKeyof !== null ? instantiate(this.c, overKeyof[0], mapper) : null;
    // `isHomomorphicMappedTypeWithNonHomomorphicInstantiation`
    const isHomomorphicWithNonHomomorphicInstantiation =
      generatesNames &&
      overKeyof !== null &&
      overKeyof[1] &&
      homomorphicTypeVariable(this.c, file, node, mapper) === null &&
      homomorphicTypeVariable(this.c, file, node, MAPPER_ID_IDENTITY) !== null;
    let needsModifierPreservingWrapper: boolean = generatesNames && overKeyof !== null && !overKeyof[1];
    if (needsModifierPreservingWrapper) {
      const keys = mappedKeys(this.c, ty);
      let holds = data(this.c, keys).it.kind === TypeDataKind.TypeParam;
      if (holds) {
        const constraint = constraintOfTypeParam(this.c, keys);
        if (constraint !== null) {
          const again = data(this.c, constraint);
          holds = again.it.kind === TypeDataKind.Keyof;
        } else {
          holds = false;
        }
      }
      needsModifierPreservingWrapper = !holds;
    }
    let newTypeVariable: TypeId | null;
    if (isHomomorphicWithNonHomomorphicInstantiation || needsModifierPreservingWrapper) {
      const key = mappedTypeParam(this.c, ty);
      newTypeVariable = this.newTypeParameter(key);
    } else {
      newTypeVariable = null;
    }
    const newName: Pinned<Buf> | null = newTypeVariable !== null ? this.typeParameterToName(newTypeVariable) : null;
    let constraint: Pinned<Buf>;
    if (newName !== null && overKeyof !== null && overKeyof[1]) {
      constraint = concat(letters("keyof "), newName.bytes());
    } else if (newName !== null) {
      constraint = newName.clone();
    } else if (newName === null && overKeyof !== null && overKeyof[1]) {
      const declared = overKeyof[0];
      // `isMappedTypeWithKeyofConstraintDeclaration`: `keyof` is preserved, no matter what it resolves to.
      const of = instantiate(this.c, declared, mapper);
      const of2 = pinned(this.typeToNode(of));
      const buffer = pinned(of2.emit(TYPE_OPERATOR));
      constraint = concat(letters("keyof "), buffer.bytes());
    } else {
      const keys = mappedKeys(this.c, ty);
      constraint = pinned(this.typeToNode(keys)).text;
    }
    const parameter = mappedTypeParam(this.c, ty);
    const outerScope = pinned(this.enterNewScope([], [parameter], null, MAPPER_ID_IDENTITY));
    const name =
      this.enclosingDeclaration !== null ? pinned(this.typeParameterToName(parameter)) : pinned(this.nameOfTypeParameter(parameter));
    const nameType = mappedNameType(this.c, ty);
    const renamed = nameType !== null ? pinned(concat(letters(" as "), pinned(this.typeToNode(nameType)).text.bytes())) : pinned(new Buf());
    let template: TypeId;
    if (newTypeVariable !== null && overKeyof !== null && overKeyof[1]) {
      const declared = overKeyof[0];
      const target = typeFromNode(this.c, file, node);
      const template2 = mappedTemplate(this.c, target);
      const targetParameter = mappedTypeParam(this.c, target);
      const toNewTypeVariable = mapperFrom(this.c, [targetParameter, declared], [parameter, newTypeVariable]);
      template = instantiate(this.c, template2, toNewTypeVariable);
    } else {
      template = mappedTemplate(this.c, ty);
    }
    const template2 = removeMissingType(this.c, template, mapped.optional === MappedModifier.Add);
    const template3 = pinned(this.typeToNode(template2));
    this.leaveScope(outerScope);
    this.approximateLength += 10;
    const readonly = mapped.readonlyText();
    const question = mapped.questionText();
    const result = pinned(
      concat(
        letters("{ "),
        readonly,
        letters("["),
        name.bytes(),
        letters(" in "),
        constraint.bytes(),
        renamed.bytes(),
        letters("]"),
        question,
        letters(": "),
        template3.text.bytes(),
        letters("; }"),
      ),
    );
    if (!(newName !== null && overKeyof !== null && modifiers2 !== null)) return Node.simpleBuf(result);
    const [declared, isDeclaredWithKeyof] = overKeyof;
    const modifiers = modifiers2;
    let check_: Pinned<Node>;
    let inferConstraint: Pinned<Buf>;
    if (isDeclaredWithKeyof) {
      const constraint = constraintOfTypeParam(this.c, declared);
      const originalConstraint = constraint !== null ? instantiate(this.c, constraint, mapper) : TYPE_ID_UNKNOWN;
      let originalConstraint2: Pinned<Buf>;
      if (originalConstraint === TYPE_ID_UNKNOWN) {
        originalConstraint2 = new Buf();
      } else {
        const constraint = pinned(this.typeToNode(originalConstraint));
        const buffer = pinned(constraint.emitInExtends());
        originalConstraint2 = concat(letters(" extends "), buffer.bytes());
      }
      check_ = this.typeToNode(modifiers);
      inferConstraint = originalConstraint2;
    } else {
      const keys = mappedKeys(this.c, ty);
      const check = pinned(this.typeToNode(keys));
      const modifiers2 = pinned(this.typeToNode(modifiers));
      const buffer = pinned(modifiers2.emit(TYPE_OPERATOR));
      check_ = check;
      inferConstraint = concat(letters(" extends keyof "), buffer.bytes());
    }
    const buffer = pinned(check_.emit(UNION));
    return Node.newBuf(
      concat(
        buffer.bytes(),
        letters(" extends infer "),
        newName.bytes(),
        inferConstraint.bytes(),
        letters(" ? "),
        result.bytes(),
        letters(" : never"),
      ),
      CONDITIONAL,
    );
  }

  /** `typeToTypeNodeOrCircularityElision` */
  typeToNodeOrCircularityElision(this: Pinned<Printer>, ty: TypeId): Node {
    if (!isUnion(this.c, ty)) return this.typeToNode(ty);
    if (this.visitedTypes.all().includes(ty)) {
      if ((this.flags & ALLOW_ANONYMOUS_IDENTIFIER) === 0) {
        this.encounteredError = true;
        this.report({ kind: ReportKind.CyclicStructure });
      }
      return this.elidedInformationPlaceholder();
    }
    return this.visitAndTransformType(ty, null, (a, b) => {
      return a.typeToNode(b);
    });
  }

  /** `conditionalTypeToTypeNode` for the conditional type `ty` declared at `node`. */
  conditionalTypeToNode(this: Pinned<Printer>, ty: TypeId, file: FileId, node: TypeNodeId): Node {
    const kind = checkerHir(this.c, file).types[node].kind;
    if (kind.kind !== TypeNodeKindTag.Cond) return this.elidedInformationPlaceholder();
    const extends_ = kind.extends_;
    if (this.checkTruncationLength()) return this.elidedInformationPlaceholder();
    const checkType = condPiece(this.c, ty, 0);
    const check_ = pinned(this.typeToNode(checkType));
    this.approximateLength += 15;
    const origin = condOrigin(this.c, ty);
    let mapper: MapperId = origin[2];
    const nodes = origin[3];
    // The check type was a type parameter and no longer is, so a new type parameter keeps the type distributive.
    const rootCheckType = typeFromNode(this.c, file, nodes[0]);
    const newTypeVariable: TypeId | null =
      (this.flags & GENERATE_NAMES_FOR_SHADOWED_TYPE_PARAMS) !== 0 && !isTypeParam(this.c, checkType)
        ? this.newTypeParameter(rootCheckType)
        : null;
    let newName: Pinned<Buf> | null;
    if (newTypeVariable !== null) {
      this.approximateLength += 37;
      mapper = prependTypeMapping(this.c, rootCheckType, newTypeVariable, mapper);
      newName = this.typeParameterToName(newTypeVariable);
    } else {
      newName = null;
    }
    const declared = pinned(new Vec<u32>());
    collectInferParams(this.c, file, extends_, declared);
    const inferTypeParameters = mappedList<u32, u32>(declared.all(), item => typeParam(this.c, file, item));
    const saved = pinned(this.inferTypeParameters.moved());
    this.inferTypeParameters.become(inferTypeParameters);
    const which = 1 as usize;
    const declared2 = typeFromNode(this.c, file, at4(nodes, which));
    const extends2 = instantiate(this.c, declared2, mapper);
    const extends3 = pinned(this.typeToNode(extends2));
    this.inferTypeParameters.become(saved);
    const which2 = 2 as usize;
    const declared3 = typeFromNode(this.c, file, at4(nodes, which2));
    const whenTrue = instantiate(this.c, declared3, mapper);
    const whenTrue2 = pinned(this.typeToNodeOrCircularityElision(whenTrue));
    const which3 = 3 as usize;
    const declared4 = typeFromNode(this.c, file, at4(nodes, which3));
    const whenFalse = instantiate(this.c, declared4, mapper);
    const whenFalse2 = pinned(this.typeToNodeOrCircularityElision(whenFalse));
    const extends4 = pinned(extends3.emitInExtends());
    const yes = pinned(whenTrue2.text.moved());
    const no = pinned(whenFalse2.text.moved());
    let text: Pinned<Buf>;
    if (newName !== null) {
      // The first introduces `T` as a type parameter, the second constrains it to the check
      // type, and the third is the test.
      const constraint = pinned(check_.clone().emitInExtends());
      const check = pinned(check_.emit(UNION));
      text = concat(
        check.bytes(),
        letters(" extends infer "),
        newName.bytes(),
        letters(" ? "),
        newName.bytes(),
        letters(" extends "),
        constraint.bytes(),
        letters(" ? "),
        newName.bytes(),
        letters(" extends "),
        extends4.bytes(),
        letters(" ? "),
        yes.bytes(),
        letters(" : "),
        no.bytes(),
        letters(" : never : never"),
      );
    } else {
      const buffer = pinned(check_.emit(UNION));
      text = concat(buffer.bytes(), letters(" extends "), extends4.bytes(), letters(" ? "), yes.bytes(), letters(" : "), no.bytes());
    }
    return Node.newBuf(text, CONDITIONAL);
  }

  /** Returns the type of `node` instantiated with the mapper of the signature being printed. */
  resolvedTypeNodeToNode(this: Pinned<Printer>, file: FileId, node: TypeNodeId): Node {
    const declared = typeFromNode(this.c, file, node);
    const ty = instantiate(this.c, declared, this.mapper);
    return this.typeToNode(ty);
  }
}

/** `encodeUtf16EscapeSequence` */
function encodeUtf16EscapeSequence(out: Pinned<Buf>, unit: u32): void {
  const how = Formatter.with(1761607712, 4, null);
  vecWriterWriteStr(out, `\\u${how.number(unit.toString(16).toUpperCase(), "0x")}`);
}

/** `escapeStringWorker`. `escapes_non_ascii` means without `getLiteralTextFlagsNeverAsciiEscape`. */
export function escapeString(text: Bytes, quote: u8, escapesNonAscii: boolean, out: Pinned<Buf>): void {
  const iterator = NewCodePointIterator.init(text);
  const cursor = Cursor.default();
  let cursor2 = cursor;
  for (;;) {
    const ref = new Ref<Cursor>(cursor2);
    const result = iterator.next(ref);
    cursor2 = ref.value;
    if (!result) break;
    const i = cursor2.i;
    const at = i + 1;
    const byte = text[i];
    const next = at < text.length ? text[at] : null;
    // `DecodeJSStringRune`: half a surrogate pair is a code point, and a byte that isn't valid UTF-8 is U+FFFD.
    const ch_ = cursor2.c >>> 0;
    const isMalformed = cursor2.width === 1 && byte >= 128;
    matched: {
      switch (byte) {
        case ch("\\"):
          out.addShort(0x5c5cn, 2);
          break matched;
        case ch("$"):
          if (quote === ch("`") && next === ch("{")) {
            out.addShort(0x245cn, 2);
            break matched;
          }
          break;
        case ch('"'):
        case ch("'"):
        case ch("`"):
          if (byte === quote) {
            out.add(twoBytes(ch("\\"), byte));
            break matched;
          }
          break;
        case 13:
          if (quote === ch("`") && next === 10) {
            // The line feed after it belongs to it, in a template too.
            cursor2 = cursor2.withWidth((cursor2.width + 1) & 255);
            out.addShort(0x6e5c725cn, 4);
            break matched;
          }
          out.addShort(0x725cn, 2);
          break matched;
        case 10:
          if (quote === ch("`")) {
            // A template preserves its line feeds.
            out.push(10);
            break matched;
          }
          out.addShort(0x6e5cn, 2);
          break matched;
        case 9:
          out.addShort(0x745cn, 2);
          break matched;
        case 11:
          out.addShort(0x765cn, 2);
          break matched;
        case 12:
          out.addShort(0x665cn, 2);
          break matched;
        case 8:
          out.addShort(0x625cn, 2);
          break matched;
        case 0:
          if (next !== null && isAsciiDigit(next)) {
            out.addShort(0x3030785cn, 4);
            break matched;
          }
          out.addShort(0x305cn, 2);
          break matched;
      }
      if (isMalformed) {
        encodeUtf16EscapeSequence(out, 65533);
        break matched;
      }
      if (ch_ > 0xffff && escapesNonAscii) {
        encodeUtf16EscapeSequence(out, 55296 + ((ch_ - 0x10000) >>> 10));
        encodeUtf16EscapeSequence(out, 56320 + ((ch_ - 0x10000) & 0x3ff));
        break matched;
      }
      if (ch_ < 32 || ch_ === 133 || ch_ === 8232 || ch_ === 8233 || (ch_ >= 55296 && ch_ <= 57343) || (escapesNonAscii && ch_ > 127)) {
        encodeUtf16EscapeSequence(out, ch_);
        break matched;
      }
      out.add(cut(text, i, i + cursor2.width));
    }
  }
}

/** A string literal. `escapes_non_ascii` means it's printed without `EFNoAsciiEscaping`. */
export function quoted(text: Bytes, quote: u8, escapesNonAscii: boolean): Buf {
  "use inline";
  const out = pinned(new Buf(text.length + 2));
  out.push(quote);
  escapeString(text, quote, escapesNonAscii, out);
  out.push(quote);
  return out.moved();
}

/**
 * `createExpressionFromSymbolChain`, after the first symbol: `.name`, or `[name]` for a name that isn't an identifier.
 * The brackets of a computed name aren't doubled. `escapes_non_ascii` means the printer has no `NeverAsciiEscape`.
 */
export function pushAccess(expression: Pinned<Buf>, name: Bytes, isEnumMember: boolean, escapesNonAscii: boolean): void {
  // `canUsePropertyAccess`
  if (isIdentifierText(stripPrefix(name, "#") ?? name)) {
    expression.push(ch("."));
    expression.add(name);
    return;
  }
  const rest = stripPrefix(name, "[");
  const inner = rest !== null ? cut(rest, 0, Math.max(rest.length - 1, 0)) : name;
  expression.push(ch("["));
  done: {
    if (inner.length > 0 && (inner[0] === ch('"') || inner[0] === ch("'"))) {
      const quote = inner[0];
      if (!isEnumMember) {
        const room = pinned(quoted(unquoteString(inner).bytes(), quote, escapesNonAscii));
        expression.add(room.bytes());
        room.length = 0;
        break done;
      }
    }
    expression.add(inner);
  }
  expression.push(ch("]"));
}

/** `stringutil.UnquoteString` */
function unquoteString(text: Bytes): Buf {
  let inner: Bytes;
  done: {
    if (text.length >= 2) {
      const first = text[0];
      const last = text[text.length - 1];
      const inner2 = cut(text, 1, text.length - 1);
      if (first === last) {
        inner = inner2;
        break done;
      }
    }
    inner = text;
  }
  const unquoted = pinned(new Buf(inner.length));
  let bytes = inner;
  for (;;) {
    const left = bytes;
    if (left.length > 0) bytes = cut(left, 1);
    if (left.length === 0) break;
    const byte = left[0];
    // `\\.` doesn't match a line break.
    const left2 = bytes;
    let x: u8 | null;
    if (left2.length > 0 && byte === ch("\\") && left2[0] !== 10) {
      bytes = cut(left2, 1);
      x = left2[0];
    } else {
      x = null;
    }
    if (x !== null) {
      unquoted.push(x);
    } else {
      unquoted.push(byte);
    }
  }
  return unquoted.moved();
}

/**
 * Visits the properties whose `Declarations` make up those of `prop`, in order, until `visit` returns true.
 * That's `prop` itself if it's declared. Like `Checker::declared_properties`, but without building the list.
 */
function forEachDeclared(prop: Pinned<Prop>, visit: (a: Pinned<Prop>) => boolean): boolean {
  const source = prop.source;
  let parts: Lasting<Pinned<Prop>[]>;
  switch (source.kind) {
    case PropSourceKind.Type:
      return false;
    case PropSourceKind.Intersected: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.Copy: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.ReverseMapped: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.Mapped: {
      const parts = prop.declaredByModifiersProperty();
      return parts.some(x => forEachDeclared(x, visit));
    }
    default:
      return visit(prop);
  }
  return parts.some(x => forEachDeclared(x, visit));
}

/** Returns the property that has `symbol.Declarations[0]`. */
export function firstDeclared(prop: Pinned<Prop>): Pinned<Prop> | null {
  "use inline";
  let first: Pinned<Prop> | null = null as Pinned<Prop> | null;
  forEachDeclared(prop, declared => {
    first = declared;
    return true;
  });
  return first;
}

export function stringMappingName(kind: StringMappingKind): Bytes {
  "use inline";
  switch (kind) {
    case StringMappingKind.Uppercase:
      return letters("Uppercase");
    case StringMappingKind.Lowercase:
      return letters("Lowercase");
    case StringMappingKind.Capitalize:
      return letters("Capitalize");
    default:
      return letters("Uncapitalize");
  }
}

/** `t.symbol` of the `unique symbol` named `name`. */
function symbolOfUniqueSymbol(self: Checker, declaration: UniqueSymbolDeclaration, name: SemaAtom): Sym | null {
  switch (declaration.kind) {
    case UniqueSymbolDeclarationKind.Variable:
      return declaration.value;
    case UniqueSymbolDeclarationKind.Member: {
      const { first: file, second: m } = declaration;
      return symbolIdIsSome(checkerBound(self, file).memberSymbol[m]) ? symbolOfMember(self, file, m) : null;
    }
    case UniqueSymbolDeclarationKind.SymbolConstructor: {
      const container = globalTypeSymbol(self, SymbolConstructor);
      if (container === null) return null;
      return self.files.member(container, name);
    }
  }
}

/** `getVariableDeclarationOfObjectLiteral`. `first_declaration` is `symbol.Declarations[0]`, in `file`. */
export function variableDeclarationOfObjectLiteral(self: Checker, file: FileId, firstDeclaration: Decl): Sym | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let name: PatId;
  if (firstDeclaration.kind === DeclKind.ObjectLiteral) {
    const e = firstDeclaration.value;
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.VarInit && !isParenthesized(hir, e)) {
      const declaration = parentOfExpr.value;
      name = hir.varDecls[declaration].pat;
    } else {
      return null;
    }
  } else if (firstDeclaration.kind === DeclKind.TypeLiteral) {
    const node = firstDeclaration.value;
    const declaration = hir.varDecls.find(item => item.ty === node) ?? null;
    if (declaration === null) return null;
    const spans = checkerSpans(self, file);
    const pos = spans.typePos(node);
    let at: usize = pos;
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
    let found: usize | null = null;
    for (let item = next(); item !== null; item = next()) {
      found = item;
      break;
    }
    if (found !== null) return null;
    name = declaration.pat;
  } else {
    return null;
  }
  const variable = bound.patSymbol[name];
  return symbolIdIsSome(variable) ? self.files.sym(file, variable) : null;
}

// From src/sema/check/print.rs:
// A port of `typeToString`, `symbolToString` and `signatureToString` in `nodebuilderimpl.go`, and of
// the printer. There the node builder creates syntax from a type and the printer emits the syntax.
// Here a [`Node`] is the text of a type node, with the precedence the printer uses to parenthesize it.
