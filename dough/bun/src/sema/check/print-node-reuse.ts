"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { numberAbs, numberIsSignNegative } from "../../../rust/formatting.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Records, recordsOf, recordsOver, roomyRecords } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import {
  AliasTargetKind,
  Element,
  LIST_FORMAT_MULTI_LINE,
  Writer,
  checkerResolve as resolve,
  commentsText,
  equalsAliasTarget,
  isConstContext,
  isExternalModuleSymbol,
  isSymbolAccessibleAt,
  posBefore,
  requiresWidening as symbolsRequiresWidening,
  resolveAlias,
  shouldStripInternal,
  siblingAccessor,
  specifierForModuleSymbol,
  typeOfExpr,
} from "../../ahead.ts";
import { contains, containsChar, immutableIndexOfChar } from "../../bun-core/string/immutable.ts";
import { ownToNode } from "../../common/traits.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { repeat } from "../../model/alloc/slice.ts";
import "../../model/std/collections/hash/map.ts";
import { KNOWN_this, type SemaAtom, atomIsNone, atomIsSome, empty, numberToString } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  MemberOwnerKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE,
  type ScopeId,
  type SymFlags,
  getValueOfDecl,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import {
  allTypeParamsOfSymbol,
  declaredTypeOfTypeParameter,
  getIntendedTypeFromJsdocTypeReference,
  sigDecl,
  sigOfDeclaration,
  sigOfFn,
  sigPredicate,
  typeFromNode,
} from "./decl.ts";
import {
  ENCLOSING_NONE,
  Enclosing,
  enclosingScopeOfExpr,
  enclosingScopeOfMember,
  enclosingScopeOfPat,
  enclosingScopeOfProperty,
} from "./enclosing-declaration.ts";
import { startOf } from "./errors.ts";
import { minTypeArgumentCount } from "./errors-call.ts";
import {
  Emit,
  EquivalenceOptions,
  type Pseudo,
  type PseudoElement,
  PseudoElementKindTag,
  PseudoKind,
  type PseudoParam,
  isThisParameter,
  isoCouldBeUndefined,
  isoErrorNodesOfInferred,
  isoHasInferredType,
  isoIsDeclaration,
  isoIsEquivalent,
  isoMatchesPredicate,
  isoPseudoOfAccessor,
  isoPseudoOfDeclaration,
  isoPseudoOfReturn,
  isoTypeOfDeclared,
  isoTypeOfPseudo,
  requiresAddingImplicitUndefined,
} from "./errors-isolated-declarations.ts";
import type { Checker } from "./flow.ts";
import { atoms, checkerBound, checkerHir, data, isStackLow, optional, parts, typeParam, widenLiteral } from "./index.ts";
import { instantiate } from "./instantiate.ts";
import { isLateBound } from "./late-bound.ts";
import { collectInferParams } from "./mapped.ts";
import {
  ALLOW_UNIQUE_ES_SYMBOL_TYPE,
  CONDITIONAL,
  FUNCTION,
  INTERSECTION,
  IN_OBJECT_TYPE_LITERAL,
  NON_ARRAY,
  Node as CheckPrintNode,
  type OuterScope,
  POSTFIX,
  type Parameter,
  type Printer,
  ReportKind,
  TYPE_OPERATOR,
  UNION,
  YieldModuleSymbol,
  escapeString,
  firstDeclared,
  joinNodes,
  quoted,
  typeArgumentsText,
  variableDeclarationOfObjectLiteral,
} from "./print.ts";
import { actualTypeVariable, assignmentsOfSymbol, isNumericName } from "./shape.ts";
import {
  checkerSpans,
  endOfExpr,
  endOfNameAt,
  endOfNode,
  endOfTokenAt,
  endOfTypeNode,
  endOfTypeNodeFrom,
  getLeadingCommentRanges,
  skipTriviaBack,
  skipTriviaFrom,
} from "./spans.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_OPTIONAL,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STRING_NAME,
  type FnId,
  FnKind,
  type IdList,
  ImportAttributesToken,
  JSDocTypeKind,
  JsDocTypeOwnerKind,
  type Mapped,
  type MemberId,
  MemberKind,
  ModifierKindTag,
  NameKind,
  type ParamId,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  type TupleElem,
  TupleMemberType,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  type VarDeclId,
  atomFrom,
  exprIdIsSome,
  fileInAttributesOfImportType,
  fileInIdAt,
  fileInJsdocType,
  fileInModifierList,
  fileInTemplateTexts,
  firstIdentifier,
  fnIdIsNone,
  fnIdSome,
  isBigintLiteralAt,
  isDynamicName,
  isEntityNameExpression,
  isPrivateNameAt,
  keywordText,
  memberIdFrom,
  modifierText,
  paramIdFrom,
  paramIdSome,
  propIdFrom,
  propKeyName,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
  varDeclIdIsSome,
} from "../hir.ts";
import { bigintTokenValue } from "../json.ts";
import {
  Kind,
  NODE_NONE,
  type Node as SemaNodeNode,
  NodeDataKind,
  Part,
  declToNode,
  exprIdToNode,
  fnIdToNode,
  memberIdToNode,
  nodeIsSome,
  nodeWith,
  paramIdToNode,
  parentToNode,
  propIdToNode,
  stmtIdToNode,
  typeNodeIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import type { FileId, Sym, SymbolTable } from "../program.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import {
  MAPPER_ID_IDENTITY,
  PROP_FLAGS_OPTIONAL,
  type Prop,
  PropSourceKind,
  type SigId,
  TYPE_ID_MISSING,
  TypeDataKind,
  type TypeId,
  type UniqueSymbolDeclaration,
  UniqueSymbolDeclarationKind,
  equalsUniqueSymbolDeclaration,
  typeIdIsUndefined,
} from "../types.ts";
import { listDeref } from "../util.ts";
import { isIdentifierText } from "../verify.ts";

/** Options for `Printer.serializeTypeForDeclaration`. */
export class SerializeTypeOptions implements Value {
  constructor(
    /** `tryReuse` */
    readonly tryReuse: boolean,
    /** True if the symbol is an optional property of a reverse mapped type. */
    readonly isOptionalReverseMapped: boolean,
  ) {}
}

/** `b.ctx.enclosingDeclaration != nil`. True if a declaration's type is derived from its syntax. */
function printerReusesNodes(self: Pinned<Printer>): boolean {
  return self.enclosingDeclaration !== null;
}

/** `symbolToParameterDeclaration`: the type of `parameter`. */
export function printerSerializeTypeOfParameter(self: Pinned<Printer>, parameter: Parameter): CheckPrintNode {
  const declaration = parameter.declaration;
  if (declaration !== null) {
    const [file, declaration2] = declaration;
    return printerSerializeTypeForDeclaration(
      self,
      file,
      checkerHir(self.c, file).node<ParamId>(declaration2, paramIdToNode),
      parameter.ty,
      new SerializeTypeOptions(true, false),
    );
  }
  return self.typeToNode(parameter.ty);
}

/** `tryGetThisParameterDeclaration`: the type `this` of a `this` parameter that `declaredBy` declares. */
export function printerSerializeTypeOfThisParameter(self: Pinned<Printer>, declaredBy: SigId, this_: TypeId): CheckPrintNode {
  const decl = sigDecl(self.c, declaredBy);
  if (decl !== null) {
    const [file, func] = decl;
    if (printerReusesNodes(self)) {
      const thisTypeNode = checkerHir(self.c, file).fns[func].thisTy_2(checkerHir(self.c, file));
      if (typeNodeIdIsSome(thisTypeNode) && typeFromNode(self.c, file, thisTypeNode) === this_)
        return printerReuseTypeNode(self, file, thisTypeNode);
    }
  }
  return self.typeToNode(this_);
}

/** `addPropertyToElementList`: the type `ty` of the property `prop`. */
export function printerSerializeTypeOfProperty(self: Pinned<Printer>, prop: Pinned<Prop>, ty: TypeId): CheckPrintNode {
  const valueDeclaration = printerValueDeclarationOfProperty(self, prop);
  if (valueDeclaration !== null) {
    const [file, declaration] = valueDeclaration;
    // `t.symbol == symbol`: a symbol derived from the declared one (`getSpreadSymbol`,
    // `createSymbolWithType`) isn't the symbol of its `unique symbol` type.
    if (prop.source.kind !== PropSourceKind.Symbol && data(self.c, ty).it.kind === TypeDataKind.UniqueSymbol)
      return printerSerializeTypeForDeclarationWorker(self, file, declaration, ty, false);
    // `symbol.Flags&SymbolFlagsOptional != 0 && ReverseMappedSymbolLinks.Has(symbol)`
    const isOptionalReverseMapped = (prop.flags & PROP_FLAGS_OPTIONAL) !== 0 && prop.source.kind === PropSourceKind.ReverseMapped;
    return printerSerializeTypeForDeclaration(self, file, declaration, ty, new SerializeTypeOptions(true, isOptionalReverseMapped));
  }
  return self.typeToNode(ty);
}

/**
 * The syntax-based part of `serializeReturnTypeForSignature`. `returned` is `returnType`.
 * Returns `null` if the checker's type has to be used.
 */
export function printerTryReuseReturnTypeOfSignature(
  self: Pinned<Printer>,
  signature: SigId,
  returned: TypeId,
): Pinned<CheckPrintNode> | null {
  const decl = sigDecl(self.c, signature);
  if (decl === null) return null;
  const [file, func] = decl;
  if (!printerReusesNodes(self)) return null;
  const pt = isoPseudoOfReturn(self.c, file, func);
  const reportErrors = !self.suppressReportInferenceFallback;
  if (!printerPseudoTypeEquivalentToType(self, file, pt, returned, false, reportErrors)) return null;
  // The pseudochecker doesn't see an inferred type predicate.
  const predicate = sigPredicate(self.c, signature);
  if (predicate !== null && !isoMatchesPredicate(self.c, file, pt, predicate)) {
    if (!self.suppressReportInferenceFallback) {
      const declaration = checkerHir(self.c, file).node<FnId>(func, fnIdToNode);
      self.reportInferenceFallback(file, declaration);
    }
    return null;
  }
  return printerPseudoTypeToNodeWithCheckerFallback(self, file, pt, returned);
}

/**
 * `addPropertyToElementList`: the `enclosingDeclaration` used to build the name of `prop`,
 * which is `valueDeclarationOfProperty`.
 */
export function printerEnclosingDeclarationOfPropertyName(self: Pinned<Printer>, prop: Pinned<Prop>): Enclosing | null {
  const valueDeclaration = printerValueDeclarationOfProperty(self, prop);
  if (valueDeclaration === null) return null;
  const [file, declaration] = valueDeclaration;
  const data = checkerHir(self.c, file).data(declaration);
  let scope: ScopeId;
  switch (data.kind) {
    case NodeDataKind.Member: {
      const member = data.value;
      scope = enclosingScopeOfMember(self.c, file, member);
      break;
    }
    case NodeDataKind.Prop: {
      const literalProp = data.value;
      scope = enclosingScopeOfProperty(self.c, file, literalProp);
      break;
    }
    case NodeDataKind.Param: {
      const parameter = data.value;
      const pat = checkerHir(self.c, file).params[parameter].pat;
      scope = enclosingScopeOfPat(self.c, file, pat);
      break;
    }
    case NodeDataKind.Expr: {
      const assignment = data.value;
      scope = enclosingScopeOfExpr(self.c, file, assignment);
      break;
    }
    default:
      return null;
  }
  return Enclosing.atScope(file, scope);
}

/** `symbol.ValueDeclaration`, or else the first of `symbol.Declarations`. */
export function printerValueDeclarationOfProperty(self: Pinned<Printer>, prop: Pinned<Prop>): [FileId, SemaNodeNode] | null {
  if (prop.source.kind === PropSourceKind.Intersected) return null;
  const declared = firstDeclared(prop);
  if (declared === null) return null;
  const source = declared.source;
  if (source.kind === PropSourceKind.Symbol) {
    const symbol = source.value;
    const valueDeclaration = self.c.files.valueDeclaration(symbol);
    if (valueDeclaration === null) return null;
    if (valueDeclaration[1].kind === DeclKind.Member) {
      const file = valueDeclaration[0];
      const member = getValueOfDecl(valueDeclaration[1]);
      return [file, checkerHir(self.c, file).node<MemberId>(member, memberIdToNode)];
    }
    if (valueDeclaration[1].kind === DeclKind.ParameterProperty) {
      const file = valueDeclaration[0];
      const parameter = getValueOfDecl(valueDeclaration[1]);
      return [file, checkerHir(self.c, file).node<ParamId>(parameter, paramIdToNode)];
    }
    if (valueDeclaration[1].kind === DeclKind.Var) {
      const file = valueDeclaration[0];
      const variable: Decl = valueDeclaration[1];
      // An export of a module or a namespace.
      return [file, checkerHir(self.c, file).node<Decl>(variable, declToNode)];
    }
    if (valueDeclaration[1].kind === DeclKind.ExportExpr) {
      const file = valueDeclaration[0];
      const export_ = getValueOfDecl(valueDeclaration[1]);
      return [file, checkerHir(self.c, file).node<StmtId>(export_, stmtIdToNode)];
    }
    if (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty) {
      const file = valueDeclaration[0];
      const first = getValueOfDecl(valueDeclaration[1]);
      // Among assignment declarations, the first annotated one determines the type.
      const annotated =
        assignmentsOfSymbol(self.c, symbol)
          .all()
          .find(item => {
            const annotation = fileInJsdocType(checkerHir(self.c, item[0]), { kind: JsDocTypeOwnerKind.Assign, value: item[1] });
            return typeNodeIdIsSome(annotation);
          }) ?? null;
      const [file2, declaration]: [FileId, ExprId] = annotated ?? [file, first];
      return [file2, checkerHir(self.c, file2).node<ExprId>(declaration, exprIdToNode)];
    }
    return null;
  }
  if (source.kind === PropSourceKind.Literal) {
    const { first: file, second: literalProp } = source;
    // A JSX attribute has no inferred type.
    const owner = checkerBound(self.c, file).propOwner[literalProp];
    const isInObjectLiteral = exprIdIsSome(owner) && checkerHir(self.c, file).exprs[owner].kind.kind === ExprKindTag.Object;
    // `prop.ValueDeclaration = member.ValueDeclaration`: the first declaration of the name.
    const declarations = pinned(checkerBound(self.c, file).declarationsOfLiteralMember(literalProp));
    const first = declarations.length > 0 ? declarations.room[0] : literalProp;
    const node = checkerHir(self.c, file).node<PropId>(first, propIdToNode);
    return isInObjectLiteral ? [file, node] : null;
  }
  return null;
}

/** `containsNonMissingUndefinedType` */
function printerContainsNonMissingUndefinedType(self: Pinned<Printer>, ty: TypeId): boolean {
  return parts(self.c, ty).some(x => typeIdIsUndefined(x) && x !== TYPE_ID_MISSING);
}

/** `serializeTypeForDeclaration` for the declaration `node` of `file`, whose type is `ty` here. */
export function printerSerializeTypeForDeclaration(
  self: Pinned<Printer>,
  file: FileId,
  node: SemaNodeNode,
  ty: TypeId,
  options: SerializeTypeOptions,
): CheckPrintNode {
  const { tryReuse, isOptionalReverseMapped } = options;
  const hir = checkerHir(self.c, file);
  // `requiresAddingImplicitUndefined`
  const data = hir.data(node);
  let requiresUndefined: boolean;
  if (data.kind === NodeDataKind.Param) {
    const p = data.value;
    const enclosingDeclaration = self.enclosingDeclaration;
    requiresUndefined = requiresAddingImplicitUndefined(self.c, file, p, enclosingDeclaration);
  } else if (data.kind === NodeDataKind.Member) {
    const m = data.value;
    requiresUndefined =
      isOptionalReverseMapped &&
      hir.members[m].kind === MemberKind.Property &&
      (hir.members[m].flags & FLAGS_OPTIONAL) !== 0 &&
      printerContainsNonMissingUndefinedType(self, ty);
  } else {
    requiresUndefined = false;
  }
  // `addUndefinedForParameter`
  const ty2 = requiresUndefined && hir.withKind(node) === Kind.Parameter ? optional(self.c, ty) : ty;
  const savedFlags = self.flags;
  if (printerIsUniqueSymbolOfDeclaration(self, file, node, ty2)) self.flags = (self.flags | ALLOW_UNIQUE_ES_SYMBOL_TYPE) >>> 0;
  const result = tryReuse
    ? pinned(printerSerializeTypeForDeclarationWorker(self, file, node, ty2, requiresUndefined))
    : pinned(self.typeToNode(ty2));
  self.flags = savedFlags;
  return result.moved();
}

/** `t.flags&TypeFlagsUniqueESSymbol != 0 && t.symbol == symbol`, and the symbol is declared in the enclosing file. */
function printerIsUniqueSymbolOfDeclaration(self: Pinned<Printer>, file: FileId, node: SemaNodeNode, ty: TypeId): boolean {
  const data2 = data(self.c, ty);
  if (data2.it.kind !== TypeDataKind.UniqueSymbol) return false;
  const symbol = data2.it.symbol;
  const data3 = checkerHir(self.c, file).data(node);
  let own: UniqueSymbolDeclaration;
  if (data3.kind === NodeDataKind.VarDecl) {
    const d = data3.value;
    const variable = checkerBound(self.c, file).patSymbol[checkerHir(self.c, file).varDecls[d].pat];
    if (symbolIdIsNone(variable)) return false;
    own = { kind: UniqueSymbolDeclarationKind.Variable, value: self.c.files.sym(file, variable) };
  } else if (data3.kind === NodeDataKind.Member) {
    own = { kind: UniqueSymbolDeclarationKind.Member, first: file, second: data3.value };
  } else {
    return false;
  }
  return equalsUniqueSymbolDeclaration(own, symbol) && (self.enclosingDeclaration === null || self.enclosingDeclaration.file === file);
}

/** The rest of `serializeTypeForDeclaration`, under `tryReuse`. */
function printerSerializeTypeForDeclarationWorker(
  self: Pinned<Printer>,
  file: FileId,
  node: SemaNodeNode,
  ty: TypeId,
  requiresUndefined: boolean,
): CheckPrintNode {
  if (!printerReusesNodes(self)) return self.typeToNode(ty);
  const hir = checkerHir(self.c, file);
  const f = fnIdSome(hir.functionOf(node));
  let accessor: FnId | null;
  if (f !== null) {
    const kind = hir.fns[f].kind;
    accessor = kind === FnKind.Getter || kind === FnKind.Setter ? f : null;
  } else {
    accessor = null;
  }
  const requiresWidening = symbolsRequiresWidening(self.c, ty);
  if (accessor === null && (requiresWidening || !isoHasInferredType(self.c, file, node))) return self.typeToNode(ty);
  const pt: Pseudo = accessor !== null ? isoPseudoOfAccessor(self.c, file, accessor) : isoPseudoOfDeclaration(self.c, file, node);
  // `isOptionalDeclaration`
  const data = hir.data(node);
  const hasQuestion =
    data.kind === NodeDataKind.Param
      ? (hir.params[data.value].flags & FLAGS_OPTIONAL) !== 0
      : data.kind === NodeDataKind.Member
        ? hir.members[data.value].kind === MemberKind.Property && (hir.members[data.value].flags & FLAGS_OPTIONAL) !== 0
        : false;
  const isOptionalAnnotated = !requiresUndefined && hasQuestion;
  const reportErrors = !self.suppressReportInferenceFallback;
  if (printerPseudoTypeEquivalentToType(self, file, pt, ty, isOptionalAnnotated, reportErrors)) {
    const addsUndefined =
      requiresUndefined &&
      printerContainsNonMissingUndefinedType(self, ty) &&
      isSomeAnd(isoTypeOfPseudo(self.c, file, pt), from => !printerContainsNonMissingUndefinedType(self, from));
    const pt2: Pseudo = addsUndefined ? { kind: PseudoKind.Union, value: pinned(vecOf([pt, { kind: PseudoKind.Undefined }])) } : pt;
    return printerPseudoTypeToNodeWithCheckerFallback(self, file, pt2, ty);
  }
  // An error already reported for an inferred type isn't reported again for the types it's composed of.
  const reportedInferenceFallback =
    reportErrors && holdsFor(pt, pseudo => pseudo.kind === PseudoKind.Inferred && pseudo.errors.length !== 0);
  let addsUndefined = requiresUndefined;
  if (addsUndefined) {
    const from = isoTypeOfPseudo(self.c, file, pt);
    addsUndefined = from !== null ? !printerContainsNonMissingUndefinedType(self, from) : !isoCouldBeUndefined(hir, pt);
  }
  if (addsUndefined) {
    const pt2: Pseudo = { kind: PseudoKind.Union, value: pinned(vecOf([pt, { kind: PseudoKind.Undefined }])) };
    if (printerPseudoTypeEquivalentToType(self, file, pt2, ty, false, reportErrors))
      return printerPseudoTypeToNodeWithCheckerFallback(self, file, pt2, ty);
  }
  if (reportedInferenceFallback) return self.typeToNodeWithoutInferenceFallback(ty);
  return self.typeToNode(ty);
}

/** `pseudoTypeEquivalentToType` */
function printerPseudoTypeEquivalentToType(
  self: Pinned<Printer>,
  file: FileId,
  pt: Pseudo,
  ty: TypeId,
  isOptionalAnnotated: boolean,
  reportErrors: boolean,
): boolean {
  const tx = pinned(Emit.new(file));
  const options = new EquivalenceOptions(isOptionalAnnotated, reportErrors);
  const isEquivalent = isoIsEquivalent(self.c, tx, pt, ty, options);
  for (const node of tx.inferenceFallbacks.all()) self.reportInferenceFallback(file, node);
  return isEquivalent;
}

/** `pseudoTypeToNodeWithCheckerFallback` */
function printerPseudoTypeToNodeWithCheckerFallback(self: Pinned<Printer>, file: FileId, pt: Pseudo, ty: TypeId): CheckPrintNode {
  if (pt.kind === PseudoKind.Inferred) {
    const { of, errors } = pt;
    if (!self.suppressReportInferenceFallback) {
      if (errors.length === 0) self.reportInferenceFallback(file, of);
      for (const node of errors.all()) self.reportInferenceFallback(file, node);
    }
    return self.typeToNodeWithoutInferenceFallback(ty);
  }
  if (pt.kind === PseudoKind.Direct) {
    const existing = pt.value;
    if (!canReuseExistingJsTypeNode(self.c, file, existing, ty)) {
      if (!self.suppressReportInferenceFallback)
        self.reportInferenceFallback(file, checkerHir(self.c, file).node<TypeNodeId>(existing, typeNodeIdToNode));
      return self.typeToNodeWithoutInferenceFallback(ty);
    }
  }
  return printerPseudoTypeToNode(self, file, pt);
}

/** `pseudoTypeToNode` */
function printerPseudoTypeToNode(self: Pinned<Printer>, file: FileId, pt: Pseudo): CheckPrintNode {
  const isStrict = self.c.files.options.strictNullChecks;
  if (pt.kind === PseudoKind.Inferred && self.tracker !== null) {
    const { of, errors } = pt;
    for (const node of isoErrorNodesOfInferred(self.c, file, of, errors.all()).all()) self.reportInferenceFallback(file, node);
  } else if (pt.kind === PseudoKind.NoResult) {
    const node = pt.value;
    self.reportInferenceFallback(file, node);
  }
  switch (pt.kind) {
    case PseudoKind.Direct: {
      const node = pt.value;
      return printerReuseTypeNode(self, file, node);
    }
    case PseudoKind.Inferred:
      if (pt.isSignatureReturn) {
        const of = pt.of;
        const func = fnIdSome(checkerHir(self.c, file).functionOf(of));
        if (func !== null) return printerInferredReturnTypeToNode(self, file, func);
        return CheckPrintNode.simple(letters("any"));
      }
      return printerInferredPseudoTypeToNode(self, file, pt.of);
    case PseudoKind.NoResult: {
      const node = pt.value;
      // Only an error type is equivalent to it. The type of the declaration's own symbol is
      // printed.
      const func = fnIdSome(checkerHir(self.c, file).functionOf(node));
      if (func !== null) {
        const kind = checkerHir(self.c, file).fns[func].kind;
        if (!(kind === FnKind.Getter || kind === FnKind.Setter)) return printerInferredReturnTypeToNode(self, file, func);
      }
      return printerTypeOfDeclarationToNode(self, file, node, false);
    }
    case PseudoKind.MaybeConst: {
      const { at, constant, regular } = pt;
      if (isConstContext(self.c, file, at)) return printerPseudoTypeToNode(self, file, constant.value);
      return printerPseudoTypeToNode(self, file, regular.value);
    }
    case PseudoKind.Union: {
      const members = pt.value;
      const parts = pinned(roomyRecords<CheckPrintNode>(members.length));
      let hasElidedType: boolean = false;
      let hasUndefined: boolean = false;
      for (const member of members.all()) {
        if (!isStrict && (member.kind === PseudoKind.Undefined || member.kind === PseudoKind.Null)) {
          hasElidedType = true;
          continue;
        }
        // `appendTypeNode`: a member that is itself a union is flattened into the
        // enclosing union.
        const node = pinned(printerPseudoTypeToNode(self, file, member));
        let nodes: Pinned<Records<CheckPrintNode>>;
        if (node.types.length === 0) {
          nodes = recordsOver(recordsOf([node]));
        } else {
          const bufs = node.types.all();
          const records = pinned(new Records<CheckPrintNode>());
          records.reserve(bufs.length);
          for (const buf of bufs) records.push(CheckPrintNode.newBuf(buf, TYPE_OPERATOR));
          nodes = records;
        }
        for (const node of nodes.all()) {
          if (isText(node.text.bytes(), "undefined")) {
            if (hasUndefined) continue;
            hasUndefined = true;
          }
          parts.push(node);
        }
      }
      if (parts.length === 1) {
        const only: Pinned<CheckPrintNode> | null = parts.length > 0 ? parts.pop() : null;
        if (only !== null) return only.moved();
      }
      if (parts.length === 0) return CheckPrintNode.simple(hasElidedType ? letters("any") : letters("never"));
      return CheckPrintNode.union(parts);
    }
    case PseudoKind.Undefined:
      return CheckPrintNode.simple(isStrict ? letters("undefined") : letters("any"));
    case PseudoKind.Null:
      return CheckPrintNode.simple(isStrict ? letters("null") : letters("any"));
    case PseudoKind.String:
      return CheckPrintNode.simple(letters("string"));
    case PseudoKind.Number:
      return CheckPrintNode.simple(letters("number"));
    case PseudoKind.BigInt:
      return CheckPrintNode.simple(letters("bigint"));
    case PseudoKind.Boolean:
      return CheckPrintNode.simple(letters("boolean"));
    case PseudoKind.False:
      return CheckPrintNode.simple(letters("false"));
    case PseudoKind.True:
      return CheckPrintNode.simple(letters("true"));
    case PseudoKind.Signature: {
      const { func, params, returns } = pt;
      const outerScope = pinned(printerEnterScopeOfFunction(self, file, func));
      const head = pinned(printerPseudoSignatureHead(self, file, func, params.all()));
      const returns2 = pinned(printerPseudoTypeToNode(self, file, returns.value));
      self.leaveScope(outerScope);
      return CheckPrintNode.function(concat(head.bytes(), letters(" => ")).bytes(), returns2);
    }
    case PseudoKind.Tuple: {
      const elements = pt.value;
      const parts = pinned(roomy<Pinned<Buf>>(elements.length));
      for (const element of elements.all()) parts.push(pinned(printerPseudoTypeToNode(self, file, element)).text);
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const part of parts.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(part.bytes());
      }
      return CheckPrintNode.newBuf(concat(letters("readonly ["), buf.bytes(), letters("]")), TYPE_OPERATOR);
    }
    case PseudoKind.Object: {
      const elements = pt.value;
      return printerPseudoObjectLiteralToNode(self, file, elements.all());
    }
    case PseudoKind.Literal: {
      const e = pt.value;
      const hir = checkerHir(self.c, file);
      const existing = printerRangeOfNode(self, file, hir.node<ExprId>(e, exprIdToNode));
      const reused = printerTryReuseExistingNodeHelper(self, file, existing, (printer): Pinned<CheckPrintNode> | null => {
        const kind = hir.exprs[e].kind;
        switch (kind.kind) {
          case ExprKindTag.String: {
            const value = kind.value;
            const all = cowDeref_U8s(hir.text);
            const at = hir.exprs[e].pos;
            const quote = at < all.length && all[at] === ch("'") ? ch("'") : at < all.length && all[at] === ch("`") ? ch("`") : ch('"');
            return CheckPrintNode.simpleBuf(quoted(atoms(printer.c).bytes(value), quote, false));
          }
          case ExprKindTag.Template: {
            const exprs = kind.exprs;
            if (exprs.isEmpty()) {
              const text = fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0);
              return CheckPrintNode.simpleBuf(quoted(printer.text(text).bytes(), ch("`"), false));
            }
            break;
          }
          case ExprKindTag.Unary: {
            const buffer = pinned(printerTextOfNumberLiteral(printer, file, kind.operand));
            return CheckPrintNode.simpleBuf(concat(letters("-"), buffer.bytes()));
          }
        }
        return CheckPrintNode.simpleBuf(printerTextOfNumberLiteral(printer, file, e));
      });
      return reused !== null ? reused.moved() : CheckPrintNode.simple(letters("any"));
    }
  }
  unreachable();
}

/** `serializeReturnTypeForSignature(getSignatureFromDeclaration(func), false)` */
function printerInferredReturnTypeToNode(self: Pinned<Printer>, file: FileId, func: FnId): CheckPrintNode {
  "use inline";
  const signature = sigOfFn(self.c, file, func);
  return self.returnTypeNode(signature, false);
}

/** `serializeTypeForDeclaration(declaration, nil, nil, tryReuse)` */
function printerTypeOfDeclarationToNode(self: Pinned<Printer>, file: FileId, declaration: SemaNodeNode, tryReuse: boolean): CheckPrintNode {
  const ty = isoTypeOfDeclared(self.c, file, declaration);
  if (ty === null) return CheckPrintNode.simple(letters("any"));
  const ty2 = widenLiteral(self.c, ty);
  const ty3 = instantiate(self.c, ty2, self.mapper);
  return printerSerializeTypeForDeclaration(self, file, declaration, ty3, new SerializeTypeOptions(tryReuse, false));
}

/**
 * `pseudoTypeToNode` for a `PseudoTypeInferred` of the expression `of` that isn't a
 * signature's return type. The type is that of the declaration containing the expression,
 * which is widened like that declaration and not like its enclosing context.
 */
function printerInferredPseudoTypeToNode(self: Pinned<Printer>, file: FileId, of: SemaNodeNode): CheckPrintNode {
  const hir = checkerHir(self.c, file);
  const parent = hir.parent(of);
  const withKind = hir.withKind(parent);
  const enclosing =
    withKind === Kind.ReturnStatement
      ? hir.getContainingFunction(of)
      : withKind === Kind.ArrowFunction && hir.withBody(parent) === of
        ? parent
        : NODE_NONE;
  const withKind2 = hir.withKind(enclosing);
  const data = hir.data(of);
  if (withKind2 === Kind.GetAccessor || withKind2 === Kind.SetAccessor) return printerTypeOfDeclarationToNode(self, file, enclosing, false);
  if (nodeIsSome(enclosing)) return printerInferredReturnTypeToNode(self, file, hir.functionOf(enclosing));
  if (isoIsDeclaration(hir, parent)) return printerTypeOfDeclarationToNode(self, file, parent, false);
  if (data.kind === NodeDataKind.Expr) {
    const e = data.value;
    const ty = typeOfExpr(self.c, file, e);
    return self.typeToNode(ty);
  }
  return CheckPrintNode.simple(letters("any"));
}

/** `Text()` of the `NumericLiteral` or `BigIntLiteral` `e`: what the printer emits for a clone. */
export function printerTextOfNumberLiteral(self: Pinned<Printer>, file: FileId, e: ExprId): Buf {
  const hir = checkerHir(self.c, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.BigInt) {
    const digits = kind.value;
    const text = printerTextOfBigIntLiteral(self, file, hir.exprs[e].pos);
    let buf: Pinned<Buf>;
    if (text !== null) {
      buf = text;
    } else {
      const buffer = pinned(self.text(digits));
      buf = concat(buffer.bytes(), letters("n"));
    }
    return buf.moved();
  }
  if (kind.kind === ExprKindTag.Number) {
    const index = kind.value;
    return numberToString(index < hir.numbers.length ? hir.numbers[index] : 0);
  }
  return new Buf();
}

/**
 * `Text()` of the `BigIntLiteral` of `file` whose token starts at `pos`. Hexadecimal digits
 * aren't converted to base 10. Returns `None` if the file's text isn't retained.
 */
function printerTextOfBigIntLiteral(self: Pinned<Printer>, file: FileId, pos: u32): Pinned<Buf> | null {
  const end = endOfTokenAt(self.c, file, pos);
  const all = cowDeref_U8s(checkerHir(self.c, file).text);
  if (!(pos <= end && end <= all.length)) return null;
  const rawText = cut(all, pos, end);
  return rawText.length !== 0 ? bigintTokenValue(rawText) : null;
}

/** The type parameters and `pseudoParametersToNodeList` of the function `func`. */
function printerPseudoSignatureHead(self: Pinned<Printer>, file: FileId, func: FnId, params: Lasting<PseudoParam[]>): Buf {
  const hir = checkerHir(self.c, file);
  const function_ = hir.fns[func];
  const typeParameters = pinned(roomy<Pinned<Buf>>(function_.typeParams.len));
  const from = function_.typeParams.start;
  const end = (function_.typeParams.start + function_.typeParams.len) >>> 0;
  for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    const existing = printerRangeOfNode(self, file, hir.node<TypeParamId>(tp, typeParamIdToNode));
    const reused = printerTryReuseExistingNodeHelper(self, file, existing, printer =>
      printerVisitTypeParameterDeclaration(printer, file, tp),
    );
    let declaration: Pinned<Buf>;
    if (reused !== null) {
      declaration = reused;
    } else {
      const parameter = declaredTypeOfTypeParameter(self.c, file, tp);
      declaration = self.typeParameterToName(parameter);
    }
    typeParameters.push(declaration);
  }
  const parameters = pinned(printerPseudoParametersToText(self, file, params));
  let typeParameters2: Pinned<Buf>;
  if (typeParameters.length === 0) {
    typeParameters2 = new Buf();
  } else {
    const all = pinned(new Buf());
    let isFirst = true;
    for (const typeParameter of typeParameters.all()) {
      if (!isFirst) all.addShort(0x202cn, 2);
      isFirst = false;
      all.add(typeParameter.bytes());
    }
    typeParameters2 = concat(letters("<"), all.bytes(), letters(">"));
  }
  return concat(typeParameters2.bytes(), letters("("), parameters.bytes(), letters(")"));
}

/** `pseudoParametersToNodeList`, as the printer emits it. */
function printerPseudoParametersToText(self: Pinned<Printer>, file: FileId, params: Lasting<PseudoParam[]>): Buf {
  // `setCommentRange`
  const hasCommentRange =
    !self.c.files.options.removeComments && self.enclosingDeclaration !== null && self.enclosingDeclaration.file === file;
  const indent2 = self.indent;
  const indent = indent2 !== null && hasCommentRange ? indent2 : null;
  const parameters = pinned(roomyRecords<Element>(params.length));
  for (const param of params) {
    const loc = checkerHir(self.c, file).params[param.param].loc;
    parameters.push(
      new Element(indent !== null && loc.end !== 0 ? [loc.pos, loc.end] : null, printerPseudoParameterToText(self, file, param)),
    );
  }
  const writer = pinned(Writer.new(cowDeref_U8s(checkerHir(self.c, file).text), indent ?? 0));
  writer.emitSynthesizedParameters(parameters.all());
  return writer.text.moved();
}

/** `pseudoParameterToNode` */
function printerPseudoParameterToText(self: Pinned<Printer>, file: FileId, param: PseudoParam): Buf {
  const declaration = checkerHir(self.c, file).params[param.param];
  self.trackParameterDeclarationName(file, param.param);
  const ty = pinned(printerPseudoTypeToNode(self, file, param.ty));
  // The name that the reparser gives the parameter of a `@this` tag isn't in the source.
  const name = isThisParameter(self.c, file, param.param)
    ? pinned(Buf.ofText("this"))
    : pinned(self.bindingNameText(file, declaration.pat));
  return concat(
    (declaration.flags & FLAGS_REST) !== 0 ? letters("...") : NOTHING,
    name.bytes(),
    param.isOptional ? letters("?") : NOTHING,
    letters(": "),
    ty.text.bytes(),
  );
}

/**
 * `tryReuseExistingNodeHelper` for the name of the property `p` of an object literal. The
 * length counted is `Loc.End() - Loc.Pos()`, which includes the leading trivia.
 */
function printerCountReusedPropertyName(self: Pinned<Printer>, file: FileId, p: PropId): void {
  const hir = checkerHir(self.c, file);
  const prop = hir.props[p];
  let pos: u32 | null;
  if (prop.start === prop.pos) {
    pos = self.posOfDeclaration(file, hir.node<PropId>(p, propIdToNode));
  } else {
    // The end of the modifier, `get`, `set` or `*` before it.
    let token: u32 = prop.start;
    for (;;) {
      const end = endOfTokenAt(self.c, file, token);
      const next = skipTriviaFrom(self.c, file, end);
      if (next >= prop.pos || next <= token) {
        pos = end;
        break;
      }
      token = next;
    }
  }
  const key = prop.key;
  let end: u32;
  if (key.kind === PropKeyKind.Computed) {
    const e = key.value;
    const end2 = endOfExpr(self.c, file, e);
    end = (skipTriviaFrom(self.c, file, end2) + 1) >>> 0;
  } else {
    end = endOfTokenAt(self.c, file, prop.pos);
  }
  if (pos !== null) {
    self.approximateLength += Math.max(end - pos, 0);
  }
}

/** `reuseName` for the name of the property `p` of an object literal. */
function printerPseudoPropertyName(self: Pinned<Printer>, file: FileId, p: PropId, isMethod: boolean): Buf {
  printerCountReusedPropertyName(self, file, p);
  const hir = checkerHir(self.c, file);
  const prop = hir.props[p];
  const key = prop.key;
  if (key.kind !== PropKeyKind.Name) return self.propertyKeyText(file, nodeWith(hir.node<PropId>(p, propIdToNode), Part.Name));
  const name = key.value;
  const all = cowDeref_U8s(hir.text);
  const at = prop.pos;
  const first = at < all.length ? all[at] : null;
  const isNumeric = isNumericName(self.c, name);
  const name2 = pinned(self.text(name));
  // `classifyPropertyName`
  const isNewMethod = isMethod && isText(name2.bytes(), "new");
  if (!isNewMethod && isIdentifierText(name2.bytes())) return name2.moved();
  const isStringLiteral = first !== null && (first === 34 || first === 39);
  // `propertyNameNodeKindNumericLiteral`: the clone of the name is kept.
  if (!isNewMethod && !isStringLiteral && isNumeric && !startsWithText(name2.bytes(), "-")) {
    const nameKind = prop.nameKind;
    if (first !== ch("[")) return name2.moved();
    if (nameKind === NameKind.ComputedString) {
      const literal = hir.start(nodeWith(hir.node<PropId>(p, propIdToNode), Part.NameLiteral));
      const all = cowDeref_U8s(hir.text);
      const quote =
        literal < all.length && all[literal] === ch("'") ? ch("'") : literal < all.length && all[literal] === ch("`") ? ch("`") : ch('"');
      const buffer = pinned(quoted(name2.bytes(), quote, false));
      return concat(letters("["), buffer.bytes(), letters("]"));
    }
    return concat(letters("["), name2.bytes(), letters("]"));
  }
  return quoted(name2.bytes(), first === ch("'") ? ch("'") : ch('"'), false);
}

/** `pseudoTypeToNode`, of `PseudoTypeKindObjectLiteral` */
function printerPseudoObjectLiteralToNode(self: Pinned<Printer>, file: FileId, elements: Lasting<PseudoElement[]>): CheckPrintNode {
  if (elements.length === 0) return CheckPrintNode.simple(letters("{}"));
  const first = elements[0];
  const hir = checkerHir(self.c, file);
  const literal = checkerBound(self.c, file).propOwner[first.prop];
  const isConst = exprIdIsSome(literal) && isConstContext(self.c, file, literal);
  const savedFlags = self.flags;
  self.flags = (self.flags | IN_OBJECT_TYPE_LITERAL) >>> 0;
  const outer = self.indentMembers();
  const members = pinned(roomy<Pinned<Buf>>(elements.length));
  for (const element of elements) {
    const readonly = isConst ? letters("readonly ") : NOTHING;
    // `SetCommentRange(newProp, e.Name.Parent.Loc)`
    const comments = pinned(self.commentsBefore(file, hir.node<PropId>(element.prop, propIdToNode)));
    const kind = element.kind;
    let member: Pinned<Buf>;
    switch (kind.kind) {
      case PseudoElementKindTag.Method: {
        const { func, params, returns } = kind;
        const name = pinned(printerPseudoPropertyName(self, file, element.prop, !isConst));
        const outerScope = pinned(printerEnterScopeOfFunction(self, file, func));
        const head = pinned(printerPseudoSignatureHead(self, file, func, params.all()));
        const returns2 = pinned(printerPseudoTypeToNode(self, file, returns));
        self.leaveScope(outerScope);
        if (isConst) {
          member = concat(
            letters("readonly "),
            name.bytes(),
            letters(": "),
            head.bytes(),
            letters(" => "),
            returns2.text.bytes(),
            letters(";"),
          );
        } else {
          member = concat(name.bytes(), head.bytes(), letters(": "), returns2.text.bytes(), letters(";"));
        }
        break;
      }
      case PseudoElementKindTag.Property: {
        const ty = kind.value;
        // A getter without a setter.
        const kind2 = hir.exprs[hir.props[element.prop].value].kind;
        const isGetterOnly =
          kind2.kind === ExprKindTag.Fn &&
          hir.props[element.prop].kind === PropKind.Getter &&
          siblingAccessor(self.c, file, kind2.value, FnKind.Setter) === null;
        const readonly2 = isGetterOnly ? letters("readonly ") : readonly;
        const name = pinned(printerPseudoPropertyName(self, file, element.prop, false));
        const ty2 = pinned(printerPseudoTypeToNode(self, file, ty));
        member = concat(readonly2, name.bytes(), letters(": "), ty2.text.bytes(), letters(";"));
        break;
      }
      case PseudoElementKindTag.Setter: {
        const param = kind.param;
        const name = pinned(printerPseudoPropertyName(self, file, element.prop, false));
        const parameter = pinned(printerPseudoParametersToText(self, file, [param]));
        member = concat(letters("set "), name.bytes(), letters("("), parameter.bytes(), letters(");"));
        break;
      }
      case PseudoElementKindTag.Getter: {
        const ty = kind.ty;
        const name = pinned(printerPseudoPropertyName(self, file, element.prop, false));
        const ty2 = pinned(printerPseudoTypeToNode(self, file, ty));
        member = concat(letters("get "), name.bytes(), letters("(): "), ty2.text.bytes(), letters(";"));
        break;
      }
    }
    members.push(concat(comments.bytes(), member.bytes()));
  }
  self.flags = savedFlags;
  self.indent = outer;
  return CheckPrintNode.simpleBuf(self.braces(members.all()));
}

/**
 * `emitPostfixTypeOperand` for the operand of a postfix type that's a parse tree node, as a reused
 * node is (`updateNode` preserves the flags). A type query isn't parenthesized.
 */
function emitPostfixTypeOperand(operand: Pinned<CheckPrintNode>): Buf {
  if (operand.precedence === TYPE_OPERATOR && startsWithText(operand.text.bytes(), "typeof ")) return operand.text.moved();
  return operand.emit(POSTFIX);
}

/** Returns the start of the first token of `node` in `file`, and `node.End()`. */
function printerRangeOfNode(self: Pinned<Printer>, file: FileId, node: SemaNodeNode): [u32, u32] {
  return [checkerHir(self.c, file).start(node), endOfNode(self.c, file, node)];
}

/**
 * `tryReuseExistingNodeHelper`. `existing` is `range_of_node` of the node, which is in `file`. `visit` applies
 * the visitor to the node. Nothing is counted where the text isn't retained, that is, in the default library.
 */
function printerTryReuseExistingNodeHelper<T>(
  self: Pinned<Printer>,
  file: FileId,
  existing: [u32, u32],
  visit: (a: Pinned<Printer>) => T | null,
): T | null {
  self.createRecoveryBoundary();
  const transformed = visit(self);
  if (!self.finalizeBoundary(transformed === null)) return null;
  printerCountLengthOfExistingNode(self, file, existing);
  return transformed;
}

/** `b.ctx.approximateLength += existing.End() - existing.Pos()` */
function printerCountLengthOfExistingNode(self: Pinned<Printer>, file: FileId, existing: [u32, u32]): void {
  if (cowDeref_U8s(checkerHir(self.c, file).text).length !== 0) {
    const pos = printerFullStart(self, file, existing[0]);
    self.approximateLength += Math.max(existing[1] - pos, 0);
  }
}

/**
 * `reuseNode` for a type node: the outermost `ParenthesizedType` around `node` that opens at
 * `floor` or later, or `node` itself if there is none. `floor` is 0 for an annotation.
 */
export function printerTryReuseTypeNode(self: Pinned<Printer>, file: FileId, node: TypeNodeId, floor: u32): Pinned<CheckPrintNode> | null {
  const spans = checkerSpans(self.c, file);
  const pos = spans.typePos(node);
  let at: usize = pos;
  const next = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(spans.text, at);
      if (end === 0 || end <= floor) return null;
      at = end - 1;
      const c = spans.text[at];
      if (c === ch("(")) return at;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  let sum: usize | null = null;
  for (let item = next(); item !== null; item = next()) {
    sum = item;
  }
  const start = sum !== null ? sum >>> 0 : checkerHir(self.c, file).types[node].pos;
  const existing = endOfTypeNodeFrom(self.c, file, node, floor);
  const reused = printerTryReuseExistingNodeHelper(self, file, [start, existing], printer =>
    printerVisitExistingTypeNode(printer, file, node, floor),
  );
  if (reused === null) return null;
  if (cowDeref_U8s(checkerHir(self.c, file).text).length === 0) self.approximateLength += reused.text.length + 1;
  return reused;
}

/** `reuseTypeNode` */
export function printerReuseTypeNode(self: Pinned<Printer>, file: FileId, node: TypeNodeId): CheckPrintNode {
  if (typeNodeIdIsNone(node)) return CheckPrintNode.simple(letters("any"));
  const reused = printerTryReuseTypeNode(self, file, node, 0);
  if (reused !== null) return reused.moved();
  self.reportInferenceFallback(file, checkerHir(self.c, file).node<TypeNodeId>(node, typeNodeIdToNode));
  return self.resolvedTypeNodeToNode(file, node);
}

/**
 * The visitor of `getExistingNodeTreeVisitor`, applied to a type node. A node that can't be reused
 * is printed from its type, except a type predicate, which yields `None`. Parentheses that open
 * before `floor` enclose the construct that `node` is the first part of, not `node` itself.
 */
function printerVisitExistingTypeNode(self: Pinned<Printer>, file: FileId, node: TypeNodeId, floor: u32): Pinned<CheckPrintNode> | null {
  // After an error in a sibling, the result is discarded anyway.
  if (self.hadError()) return null;
  if (typeNodeIdIsNone(node)) return CheckPrintNode.simple(letters("any"));
  if (isStackLow(self.c)) return self.elidedInformationPlaceholder();
  const recoveryScope = self.startRecoveryScope();
  const hir = checkerHir(self.c, file);
  const visited = printerEmitWithLeadingComments(self, file, hir.types[node].pos, printer =>
    printerVisitExistingTypeNodeWorker(printer, file, node),
  );
  let node2: Pinned<CheckPrintNode>;
  if (visited !== null && !self.hadError()) {
    node2 = visited;
  } else {
    if (hir.types[node].kind.kind === TypeNodeKindTag.Predicate) {
      self.markError();
      return null;
    }
    self.endRecoveryScope(recoveryScope);
    const serialized = pinned(self.resolvedTypeNodeToNode(file, node));
    // An error reported for the type counts as an error of the enclosing node.
    if (self.hadError()) return null;
    node2 = serialized;
  }
  let visited2 = node2;
  const spans = checkerSpans(self.c, file);
  const pos = spans.typePos(node);
  let at: usize = pos;
  const next = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(spans.text, at);
      if (end === 0 || end <= floor) return null;
      at = end - 1;
      const c = spans.text[at];
      if (c === ch("(")) return at;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  for (let start = next(); start !== null; start = next()) {
    visited2 = CheckPrintNode.simpleBuf(concat(letters("("), visited2.text.bytes(), letters(")")));
    printerEmitLeadingCommentsOfNode(self, file, start, visited2);
  }
  return visited2;
}

/**
 * Runs `emit`, which emits a node of `file` whose first token is at `start`, between
 * `emitLeadingCommentsOfNode` and the part of `emitTrailingCommentsOfNode` that restores `containerPos`.
 */
function printerEmitWithLeadingComments(
  self: Pinned<Printer>,
  file: FileId,
  start: u32,
  emit: (a: Pinned<Printer>) => Pinned<CheckPrintNode> | null,
): Pinned<CheckPrintNode> | null {
  const containerPos = self.containerPos;
  if (self.isTransformer) self.containerPos = printerFullStart(self, file, start);
  const node = emit(self);
  self.containerPos = containerPos;
  if (node === null) return null;
  printerEmitLeadingCommentsOfNode(self, file, start, node);
  return node;
}

/**
 * `emitLeadingComments` for `node`, which is emitted for a node of `file` whose first token is
 * at `start`. It continues a line, and a leading comment follows a line break.
 */
function printerEmitLeadingCommentsOfNode(self: Pinned<Printer>, file: FileId, start: usize, node: Pinned<CheckPrintNode>): void {
  const indent = self.indent;
  if (!(indent !== null && self.shouldEmitComments(file))) return;
  const pos = printerFullStart(self, file, start);
  if (pos === self.containerPos) return;
  const text = cowDeref_U8s(checkerHir(self.c, file).text);
  const comments = pinned(getLeadingCommentRanges(text, pos));
  const comments2 = pinned(commentsText(text, comments, indent));
  if (comments2.length === 0) return;
  const buffer = pinned(repeat(letters("    "), indent));
  const comments3 = pinned(concat(letters("\n"), buffer.bytes(), comments2.bytes()));
  const all: Lasting<Pinned<Buf>[]> = [node.text];
  const inExtends = node.inExtends;
  const bufs: Lasting<Pinned<Buf>[]> = inExtends !== null ? [inExtends] : [];
  for (const emitted of all) {
    emitted.become(concat(comments3.bytes(), emitted.bytes()));
  }
  for (const emitted of bufs) {
    emitted.become(concat(comments3.bytes(), emitted.bytes()));
  }
}

/** `node.Pos()` of the node of `file` whose first token is at `start`. */
function printerFullStart(self: Pinned<Printer>, file: FileId, start: usize): usize {
  return skipTriviaBack(cowDeref_U8s(checkerHir(self.c, file).text), start);
}

/**
 * `getModuleSpecifierOverride` for the import type `node` of `file`. Returns `None` if the
 * literal stays unchanged.
 */
function printerGetModuleSpecifierOverride(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Pinned<Buf> | null {
  const enclosingDeclaration = self.enclosingDeclaration;
  const enclosingFile = enclosingDeclaration !== null ? enclosingDeclaration.file : null;
  if (enclosingFile === file) return null;
  const hir = checkerHir(self.c, file);
  const files = self.c.files;
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Import) return null;
  const { spec, name, isTypeof: isTypeof2, mode } = kind;
  const target = files.moduleOfSpecifierAs(file, spec, files.modeOfImport(file, mode));
  if (target === null) return null;
  // `tryGetResolvedSymbolFromTypeNode`
  let resolved: Sym | null = files.moduleValue(target);
  const range = name.range();
  const all = hir.names;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const part = all[i].text;
    const sym2: Sym | null = resolved !== null ? files.resolveAlias(resolved) : null;
    resolved = sym2 !== null ? files.namespaceMember(files.canonical(sym2), part) : null;
  }
  const resolved2 = resolved !== null ? files.resolveAlias(resolved) : null;
  const resolved3 = resolved2 !== null ? files.canonical(resolved2) : null;
  const meaning = isTypeof2 ? SYM_FLAGS_VALUE : SYM_FLAGS_TYPE;
  const parent =
    resolved3 !== null && self.isSymbolAccessible(resolved3, meaning)
      ? pinned(self.lookupSymbolChain(resolved3, meaning, YieldModuleSymbol.Yes)).room[0]
      : null;
  // Otherwise `getExternalModuleFileFromDeclaration`.
  const sym2 = parent !== null && isExternalModuleSymbol(self.c, parent) ? parent : null;
  const module = sym2 ?? target;
  const at = self.enclosingDeclaration ?? ENCLOSING_NONE;
  const name2 = pinned(specifierForModuleSymbol(self.c, module, at, mode));
  if (contains(name2.bytes(), letters("/node_modules/"))) {
    self.encounteredError = true;
    self.report({ kind: ReportKind.LikelyUnsafeImportRequired, first: pinned(name2.clone()), second: new Buf() });
  }
  return name2.length !== 0 && holdsFor(pinned(self.text(spec)), buffer => !isSame(name2.bytes(), buffer.bytes())) ? name2 : null;
}

/**
 * `emitImportTypeNodeAttributes` for the import type `node` of `file`, after the `, ` that
 * `emitImportTypeNode` writes before it. Returns an empty text if `node.Attributes == nil`.
 */
function printerImportTypeAttributesText(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Buf {
  const hir = checkerHir(self.c, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Import) return new Buf();
  const token = kind.attributes;
  const object = fileInAttributesOfImportType(hir, node);
  if (object === null) return new Buf();
  const kind2 = hir.exprs[object].kind;
  if (kind2.kind !== ExprKindTag.Object) return new Buf();
  const attributes = kind2.value;
  // `LFPreserveLines`, `LFIndented`: for nodes with positions in the file that is emitted.
  const indent = self.indent;
  const level = indent !== null ? (self.enclosingDeclaration !== null && self.enclosingDeclaration.file === file ? indent : null) : null;
  const list = pinned(Buf.ofText("{"));
  let previousEnd: u32 | null = null;
  const from = attributes.start;
  const end = (attributes.start + attributes.len) >>> 0;
  for (let i = from; i < end; i++) {
    const attribute = hir.props[propIdFrom(i)];
    if (previousEnd === null && self.isTransformer) {
      // `getLeadingLineTerminatorCount` compares positions only for a node without a
      // parent.
      list.push(ch(" "));
    } else if (previousEnd === null) {
      const fromPos = hir.exprs[object].pos;
      const to = attribute.pos;
      const indent = 1 as usize;
      const all = cowDeref_U8s(hir.text);
      const between = fromPos <= to && to <= all.length ? cut(all, fromPos, to) : null;
      let buf: Pinned<Buf>;
      if (level !== null && containsChar(between ?? NOTHING, 10)) {
        const buffer = pinned(repeat(letters("    "), level + indent));
        buf = concat(letters("\n"), buffer.bytes());
      } else {
        buf = Buf.ofText(" ");
      }
      list.add(buf.bytes());
    } else {
      if (previousEnd === null) unreachable();
      // `getSeparatingLineTerminatorCount`
      list.push(ch(","));
      const to = attribute.pos;
      const indent = 1 as usize;
      const all = cowDeref_U8s(hir.text);
      const between = previousEnd <= to && to <= all.length ? cut(all, previousEnd, to) : null;
      let buf: Pinned<Buf>;
      if (level !== null && containsChar(between ?? NOTHING, 10)) {
        const buffer = pinned(repeat(letters("    "), level + indent));
        buf = concat(letters("\n"), buffer.bytes());
      } else {
        buf = Buf.ofText(" ");
      }
      list.add(buf.bytes());
    }
    const value = attribute.value;
    const kind = hir.exprs[value].kind;
    const string_ = kind.kind === ExprKindTag.String ? kind.value : null;
    const nameEnd = endOfNameAt(self.c, file, attribute.pos);
    const end3 = endOfExpr(self.c, file, value);
    const start = attribute.pos;
    const value2 = propKeyName(attribute.key);
    const all = cowDeref_U8s(hir.text);
    const rawText = start <= nameEnd && nameEnd <= all.length ? cut(all, start, nameEnd) : null;
    const quote = rawText !== null ? (rawText.length > 0 ? rawText[0] : null) : null;
    const buffer =
      quote !== null && (quote === ch('"') || quote === ch("'")) && value2 !== null && !self.isTransformer
        ? pinned(quoted(atoms(self.c).bytes(value2), quote, false))
        : quote === null && value2 !== null
          ? pinned(quoted(atoms(self.c).bytes(value2), ch('"'), false))
          : pinned(Buf.of(rawText ?? NOTHING));
    list.add(buffer.bytes());
    list.addShort(0x203an, 2);
    const start2 = startOf(self.c, file, value);
    // `getLiteralTextOfNode`: the node builder's clone of a string is printed from its value.
    const all2 = cowDeref_U8s(hir.text);
    const rawText2 = start2 <= end3 && end3 <= all2.length ? cut(all2, start2, end3) : null;
    const quote2 = rawText2 !== null ? (rawText2.length > 0 ? rawText2[0] : null) : null;
    let buf: Pinned<Buf>;
    if (quote2 !== null && (quote2 === ch('"') || quote2 === ch("'")) && string_ !== null && !self.isTransformer) {
      buf = quoted(atoms(self.c).bytes(string_), quote2, false);
    } else {
      if (quote2 === null && string_ !== null) {
        buf = quoted(atoms(self.c).bytes(string_), ch('"'), false);
      } else {
        buf = Buf.of(rawText2 ?? NOTHING);
      }
    }
    list.add(buf.bytes());
    previousEnd = end3;
  }
  // `getClosingLineTerminatorCount`
  if (previousEnd !== null) {
    const to = hir.exprs[object].end;
    const indent = 0 as usize;
    const all = cowDeref_U8s(hir.text);
    const between = previousEnd <= to && to <= all.length ? cut(all, previousEnd, to) : null;
    let buf: Pinned<Buf>;
    if (level !== null && containsChar(between ?? NOTHING, 10)) {
      const buffer = pinned(repeat(letters("    "), level + indent));
      buf = concat(letters("\n"), buffer.bytes());
    } else {
      buf = Buf.ofText(" ");
    }
    list.add(buf.bytes());
  }
  list.push(ch("}"));
  const keyword = token === ImportAttributesToken.Assert ? letters("assert") : letters("with");
  return concat(letters(", { "), keyword, letters(": "), list.bytes(), letters(" }"));
}

/**
 * True if `FindAncestor` from the type node `node` of `file` finds `getEnclosingDeclarationIgnoringFakeScope()`,
 * which the fields of `Enclosing` other than `fake_scope` describe.
 */
function printerIsInEnclosingDeclaration(self: Pinned<Printer>, file: FileId, node: TypeNodeId): boolean {
  const at = self.enclosingDeclaration;
  if (!(at !== null && at.file === file)) return false;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  if (varDeclIdIsSome(at.variable)) {
    const declaration = hir.node<VarDeclId>(at.variable, varDeclIdToNode);
    return nodeIsSome(hir.findAncestor(hir.node<TypeNodeId>(node, typeNodeIdToNode), ancestor => ancestor === declaration));
  }
  let scope: ScopeId = bound.typeScope[node];
  while (scopeIdIsSome(scope) && scope !== at.scope) {
    scope = bound.scopes[scope].parent;
  }
  return scopeIdIsSome(scope);
}

/** `visitExistingNodeTreeSymbolsWorker`, combined with the printer's emit of the result. */
function printerVisitExistingTypeNodeWorker(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Pinned<CheckPrintNode> | null {
  const hir = checkerHir(self.c, file);
  const pos = hir.types[node].pos;
  const kind = hir.types[node].kind;
  arm: {
    switch (kind.kind) {
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.Heritage:
        return null;
      case TypeNodeKindTag.Keyword: {
        const keyword = kind.value;
        return CheckPrintNode.simple(keywordText(keyword));
      }
      case TypeNodeKindTag.Ref:
        return printerTryVisitTypeReference(self, file, node);
      case TypeNodeKindTag.Typeof:
        return printerTryVisitTypeQuery(self, file, node);
      case TypeNodeKindTag.IndexedAccess:
        return printerTryVisitIndexedAccess(self, file, node);
      case TypeNodeKindTag.Keyof:
        return printerTryVisitKeyOf(self, file, node);
      case TypeNodeKindTag.Import: {
        const { spec, name, args, isTypeof: isTypeof2, attributes: token } = kind;
        const query = isTypeof2 ? letters("typeof ") : NOTHING;
        const attributes = pinned(printerImportTypeAttributesText(self, file, node));
        // Not `IsLiteralImportTypeNode`: `VisitEachChild`. The argument is the one type in `args`.
        if (atomIsNone(spec)) {
          const [from, to]: [usize, usize] = args.range();
          const range = args.range();
          const ids = hir.ids;
          const [rangeFrom, rangeTo] = range;
          if (rangeFrom >= rangeTo) return null;
          const argument = typeNodeIdFrom(ids[rangeFrom]);
          const argument2 = printerVisitExistingTypeNode(self, file, argument, hir.types[argument].pos);
          if (argument2 === null) return null;
          const text = pinned(concat(query, letters("import("), argument2.text.bytes(), attributes.bytes(), letters(")")));
          const nameRange = name.range();
          const names = hir.names;
          const [nameRangeFrom, nameRangeTo] = nameRange;
          for (let i = nameRangeFrom; i < nameRangeTo; i++) {
            const part = names[i].text;
            text.push(ch("."));
            text.add(self.text(part).bytes());
          }
          return CheckPrintNode.simpleBuf(text);
        }
        // `assert` is deprecated, and the node builder doesn't reuse a type that contains it.
        if (token === ImportAttributesToken.Assert && !self.isTransformer) return null;
        const declared = typeFromNode(self.c, file, node);
        if (instantiate(self.c, declared, self.mapper) !== declared) return null;
        // `rewriteModuleSpecifier`
        const name2 = printerGetModuleSpecifierOverride(self, file, node);
        let specifier: Pinned<Buf>;
        if (name2 !== null) {
          specifier = self.stringLiteral(name2.bytes(), ch('"'));
        } else {
          const all = cowDeref_U8s(hir.text);
          let quote: u8;
          done2: {
            if (pos <= all.length) {
              const rest = cut(all, pos);
              let found: u8 | null = null;
              for (const item of rest) {
                if (item === ch("'") || item === ch('"')) {
                  found = item;
                  break;
                }
              }
              if (found === ch("'")) {
                // A `NoSubstitutionTemplateLiteral`
                quote = ch("'");
                break done2;
              }
            }
            quote = ch('"');
          }
          specifier = quoted(atoms(self.c).bytes(spec), quote, false);
        }
        const text = pinned(concat(query, letters("import("), specifier.bytes(), attributes.bytes(), letters(")")));
        const range = name.range();
        const all = hir.names;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const part = all[i].text;
          text.push(ch("."));
          text.add(self.text(part).bytes());
        }
        const arguments_ = printerVisitExistingTypeNodes(self, file, args, 0);
        if (arguments_ === null) return null;
        text.add(typeArgumentsText(arguments_).bytes());
        return CheckPrintNode.simpleBuf(text);
      }
      case TypeNodeKindTag.UniqueSymbol:
        if (!self.isTransformer && !printerIsInEnclosingDeclaration(self, file, node)) return null;
        return CheckPrintNode.new(letters("unique symbol"), TYPE_OPERATOR);
      case TypeNodeKindTag.StringLit: {
        if (self.isTransformer && cowDeref_U8s(hir.text).length !== 0) break arm;
        const value = kind.value;
        const all = cowDeref_U8s(hir.text);
        const quote = pos < all.length && all[pos] === ch("'") ? ch("'") : pos < all.length && all[pos] === ch("`") ? ch("`") : ch('"');
        return CheckPrintNode.simpleBuf(quoted(atoms(self.c).bytes(value), quote, false));
      }
      case TypeNodeKindTag.NumberLit: {
        if (self.isTransformer && cowDeref_U8s(hir.text).length !== 0) break arm;
        const index = kind.value;
        // A `PrefixUnaryExpression` and its operand: `-0` keeps its sign.
        const value = index < hir.numbers.length ? hir.numbers[index] : 0;
        const sign = numberIsSignNegative(+value) ? letters("-") : NOTHING;
        const buffer = pinned(numberToString(numberAbs(+value)));
        return CheckPrintNode.simpleBuf(concat(sign, buffer.bytes()));
      }
      case TypeNodeKindTag.BigIntLit: {
        const { text, negative } = kind;
        const sign = negative ? letters("-") : NOTHING;
        const literal = negative ? hir.start(nodeWith(hir.node<TypeNodeId>(node, typeNodeIdToNode), Part.Operand)) : pos;
        const buf = printerTextOfBigIntLiteral(self, file, literal);
        let literal2: Pinned<Buf>;
        if (buf !== null) {
          literal2 = buf;
        } else {
          const buffer = pinned(self.text(text));
          literal2 = concat(buffer.bytes(), letters("n"));
        }
        return CheckPrintNode.simpleBuf(concat(sign, literal2.bytes()));
      }
      case TypeNodeKindTag.BoolLit:
        return CheckPrintNode.simple(kind.value ? letters("true") : letters("false"));
      case TypeNodeKindTag.Template: {
        const { types, texts } = kind;
        const text = pinned(Buf.ofText("`"));
        const range: [usize, usize] = texts.range();
        const all: Lasting<u32[]> = hir.ids;
        const [from, to] = range;
        const count = to - from;
        for (let i = 0; i < count; i++) {
          const piece = atomFrom(all[from + i]);
          escapeString(self.text(piece).bytes(), ch("`"), false, text);
          if (i < types.len) {
            const ty = printerVisitExistingTypeNode(self, file, fileInIdAt(hir, types, i), 0);
            if (ty === null) return null;
            text.addShort(0x7b24n, 2);
            text.add(ty.text.bytes());
            text.push(ch("}"));
          }
        }
        text.push(ch("`"));
        return CheckPrintNode.simpleBuf(text);
      }
      case TypeNodeKindTag.Array: {
        const element = kind.value;
        const element2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, element, pos);
        if (element2 === null) return null;
        const buffer = pinned(emitPostfixTypeOperand(element2));
        return CheckPrintNode.newBuf(concat(buffer.bytes(), letters("[]")), POSTFIX);
      }
      case TypeNodeKindTag.Readonly: {
        const of2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, kind.value, 0);
        if (of2 === null) return null;
        const buffer = pinned(of2.emit(POSTFIX));
        return CheckPrintNode.newBuf(concat(letters("readonly "), buffer.bytes()), TYPE_OPERATOR);
      }
      case TypeNodeKindTag.Unique: {
        const of2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, kind.value, 0);
        if (of2 === null) return null;
        const buffer = pinned(of2.emit(TYPE_OPERATOR));
        return CheckPrintNode.newBuf(concat(letters("unique "), buffer.bytes()), TYPE_OPERATOR);
      }
      case TypeNodeKindTag.JSDoc: {
        const { ty, what: kind2 } = kind;
        // nodecopy.go
        const of2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, ty, pos);
        if (of2 === null) return null;
        switch (kind2) {
          case JSDocTypeKind.Nullable:
            return CheckPrintNode.union(
              recordsOver<CheckPrintNode>(recordsOf<CheckPrintNode>([of2, CheckPrintNode.simple(letters("null"))])),
            );
          case JSDocTypeKind.NonNullable:
            return of2;
          case JSDocTypeKind.Optional:
            return CheckPrintNode.union(
              recordsOver<CheckPrintNode>(recordsOf<CheckPrintNode>([of2, CheckPrintNode.simple(letters("undefined"))])),
            );
          default: {
            const buffer = pinned(emitPostfixTypeOperand(of2));
            return CheckPrintNode.newBuf(concat(buffer.bytes(), letters("[]")), POSTFIX);
          }
        }
      }
      case TypeNodeKindTag.Tuple: {
        const elems = kind.value;
        const parts = pinned(roomy<Pinned<Buf>>(elems.len));
        // `IsOriginalNodeSingleLine`: the transformer sets `EFSingleLine` only in that
        // case, the node builder always.
        const text = cowDeref_U8s(hir.text);
        const from = posBefore(text, pos);
        const to = Math.min(Math.max(endOfTypeNode(self.c, file, node), from), text.length);
        const isOnSeveralLines = self.isTransformer && containsChar(cut(text, from, to), 10);
        const outer: usize | null = isOnSeveralLines ? self.indentMembers() : self.indent;
        const fromStart = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = fromStart; i < end; i++) {
          const e = tupleElemIdFrom(i);
          const list = hir.tupleElems;
          const elem: TupleElem = (list !== null ? list.all() : [])[e];
          const start = elem.start;
          const ty: Pinned<CheckPrintNode> | null = printerVisitListElement(self, file, elem.written, 0, start);
          if (ty === null) {
            self.indent = outer;
            return null;
          }
          const dots: Bytes = elem.hasDots ? letters("...") : NOTHING;
          let buf: Pinned<Buf>;
          if (atomIsSome(elem.name)) {
            const question: Bytes = elem.optional ? letters("?") : NOTHING;
            // `emitRestType`, `emitOptionalType`
            const memberType = elem.memberType;
            let ty2: Pinned<Buf>;
            switch (memberType) {
              case TupleMemberType.Plain:
                ty2 = ty.text.moved();
                break;
              case TupleMemberType.Rest:
                ty2 = concat(letters("..."), ty.text.bytes());
                break;
              default: {
                const buffer = pinned(emitPostfixTypeOperand(ty));
                ty2 = concat(buffer.bytes(), letters("?"));
                break;
              }
            }
            const buffer = pinned(self.text(elem.name));
            buf = concat(dots, buffer.bytes(), question, letters(": "), ty2.bytes());
          } else if (elem.optional) {
            const buffer = pinned(emitPostfixTypeOperand(ty));
            buf = concat(buffer.bytes(), letters("?"));
          } else {
            buf = concat(dots, ty.text.bytes());
          }
          parts.push(buf);
        }
        self.indent = outer;
        if (outer !== null && isOnSeveralLines) {
          // `MultiLineTupleTypeElements`. `emitListRange` writes the line terminator of
          // an empty list too.
          const writesComments = self.shouldEmitComments(file);
          // `Pos()` of an element: the end of the `[`, or of the comma before it.
          let elementPos: u32 | null = writesComments ? (pos + 1) >>> 0 : null;
          const elements = pinned(roomyRecords<Element>(parts.length));
          const all: Lasting<Pinned<Buf>[]> = parts.all();
          const fromStart = elems.start;
          const end = (elems.start + elems.len) >>> 0;
          const count = Math.min(all.length, end - fromStart);
          for (let i = 0; i < count; i++) {
            const e = tupleElemIdFrom(fromStart + i);
            const part = all[i];
            const list = hir.tupleElems;
            const end: u32 = (list !== null ? list.all() : [])[e].end;
            elements.push(new Element(elementPos !== null ? [elementPos, end] : null, part.moved()));
            const comma = skipTriviaFrom(self.c, file, end);
            const hasComma = comma < text.length && text[comma] === ch(",");
            elementPos = writesComments && hasComma ? (comma + 1) >>> 0 : null;
          }
          const writer = pinned(Writer.new(text, outer));
          writer.spaceBetweenSiblings = true;
          writer.emitListItems(elements.all(), letters(","), LIST_FORMAT_MULTI_LINE, USIZE_MAX);
          const buffer = pinned(repeat(letters("    "), outer));
          return CheckPrintNode.simpleBuf(concat(letters("["), writer.text.bytes(), buffer.bytes(), letters("]")));
        }
        const elemsFrom = elems.start;
        const end2 = (elems.start + elems.len) >>> 0;
        const ends = pinned(new Vec<u32>());
        ends.reserve(Math.max(end2 - elemsFrom, 0));
        for (let i = elemsFrom; i < end2; i++) {
          const id = tupleElemIdFrom(i);
          const list = hir.tupleElems;
          ends.push((list !== null ? list.all() : [])[id].end);
        }
        const open: u32 | null = (pos + 1) >>> 0;
        const end3 = USIZE_MAX as usize;
        const list = pinned(self.listText(file, parts, ends.all(), open, letters(","), false, end3));
        return CheckPrintNode.simpleBuf(concat(letters("["), list.bytes(), letters("]")));
      }
      case TypeNodeKindTag.Union: {
        const list = kind.value;
        const nodes: Pinned<Records<CheckPrintNode>> | null = printerVisitExistingTypeNodes(self, file, list, pos);
        if (nodes === null) return null;
        const union = pinned(CheckPrintNode.union(nodes));
        if (self.isTransformer)
          union.text.become(
            printerTypeNodeListText(self, file, node, list, vecOf<Pinned<Buf>>(union.types.all().map(x => pinned(x.clone()))), ch("|")),
          );
        return union;
      }
      case TypeNodeKindTag.Intersection: {
        const list = kind.value;
        const nodes: Pinned<Records<CheckPrintNode>> | null = printerVisitExistingTypeNodes(self, file, list, pos);
        if (nodes === null) return null;
        if (self.isTransformer) {
          const all: Lasting<CheckPrintNode[]> = nodes.all();
          const parts = pinned(new Vec<Pinned<Buf>>());
          parts.reserve(all.length);
          for (const item of all) parts.push(item.emit(TYPE_OPERATOR));
          const text = pinned(printerTypeNodeListText(self, file, node, list, parts, ch("&")));
          return CheckPrintNode.newBuf(text, INTERSECTION);
        }
        return CheckPrintNode.newBuf(joinNodes(nodes, letters(" & "), TYPE_OPERATOR), INTERSECTION);
      }
      case TypeNodeKindTag.Fn: {
        const f = kind.value;
        const outerScope = pinned(printerEnterScopeOfFunction(self, file, f));
        const head: Pinned<Buf> | null = printerVisitSignatureHead(self, file, f);
        const returned: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, hir.fns[f].ret, 0);
        self.leaveScope(outerScope);
        if (head === null) return null;
        if (returned === null) return null;
        const kind2 = hir.fns[f].kind;
        const keywords =
          kind2 === FnKind.ConstructorType && (hir.fns[f].flags & FLAGS_ABSTRACT) !== 0
            ? letters("abstract new ")
            : kind2 === FnKind.ConstructorType
              ? letters("new ")
              : NOTHING;
        return CheckPrintNode.function(concat(keywords, head.bytes(), letters(" => ")).bytes(), returned);
      }
      case TypeNodeKindTag.Object: {
        const members = kind.value;
        const scope = checkerBound(self.c, file).typeScope[node];
        const elements = pinned(roomy<Pinned<Buf>>(members.len));
        const outer: usize | null = self.indentMembers();
        const from = members.start;
        const end = (members.start + members.len) >>> 0;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          // `visitDeclarationSubtree`: `HasDynamicName`, `IsLateBound`
          if (self.isTransformer && shouldStripInternal(self.c, file, hir.members[m].loc.pos)) continue;
          if (self.isTransformer && !self.c.files.options.isolatedDeclarations) {
            const key = hir.members[m].key;
            if (key.kind === PropKeyKind.Computed) {
              const name = key.value;
              if (isDynamicName(hir, name) && !(isLateBound(self.c, file, m) && isEntityNameExpression(hir, name))) continue;
            }
          }
          const f: FnId | null = fnIdSome(hir.members[m].func);
          const outerScope: Pinned<OuterScope> | null = f !== null ? printerEnterScopeOfFunction(self, file, f) : null;
          const element: Pinned<Buf> | null = printerVisitTypeElement(self, file, m, scope);
          if (outerScope !== null) {
            const outerScope2 = pinned(outerScope.copy());
            self.leaveScope(outerScope2);
          }
          if (element === null) {
            self.indent = outer;
            return null;
          }
          const comments = pinned(self.commentsBefore(file, hir.node<MemberId>(m, memberIdToNode)));
          const buffer = pinned(self.partialJsdoc(file, m));
          elements.push(concat(comments.bytes(), buffer.bytes(), element.bytes()));
        }
        self.indent = outer;
        if (elements.length === 0) return CheckPrintNode.simple(letters("{}"));
        return CheckPrintNode.simpleBuf(self.braces(elements.all()));
      }
      case TypeNodeKindTag.Cond: {
        const { check_, extends_, yes, no } = kind;
        const check_2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, check_, pos);
        if (check_2 === null) return null;
        const declared = pinned(new Vec<u32>());
        collectInferParams(self.c, file, extends_, declared);
        const inferTypeParameters = mappedList<u32, u32>(declared.all(), item => typeParam(self.c, file, item));
        const mapper = MAPPER_ID_IDENTITY;
        const outerScope = pinned(self.enterNewScope([], inferTypeParameters.all(), null, mapper));
        const extends2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, extends_, 0);
        const yes2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, yes, 0);
        self.leaveScope(outerScope);
        if (extends2 === null) return null;
        if (yes2 === null) return null;
        const no2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, no, 0);
        if (no2 === null) return null;
        const buffer = pinned(check_2.emit(UNION));
        const buffer2 = pinned(extends2.emitInExtends());
        return CheckPrintNode.newBuf(
          concat(
            buffer.bytes(),
            letters(" extends "),
            buffer2.bytes(),
            letters(" ? "),
            yes2.text.bytes(),
            letters(" : "),
            no2.text.bytes(),
          ),
          CONDITIONAL,
        );
      }
      case TypeNodeKindTag.Infer: {
        const tp = kind.value;
        const name = pinned(printerVisitTypeParameterName(self, file, tp));
        if (typeNodeIdIsNone(hir.typeParams[tp].constraint)) {
          return CheckPrintNode.newBuf(concat(letters("infer "), name.bytes()), TYPE_OPERATOR);
        }
        const constraint: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, hir.typeParams[tp].constraint, 0);
        if (constraint === null) return null;
        const buffer = pinned(constraint.emitInExtends());
        return CheckPrintNode.newBuf(concat(letters("infer "), name.bytes(), letters(" extends "), buffer.bytes()), FUNCTION);
      }
      case TypeNodeKindTag.Mapped: {
        const m = kind.value;
        const list = hir.mapped;
        const mapped: Mapped = (list !== null ? list.all() : [])[m];
        const key = typeParam(self.c, file, mapped.param);
        const outerScope = pinned(self.enterNewScope([], [key], null, MAPPER_ID_IDENTITY));
        const name = pinned(self.typeParameterToName(key));
        // The node builder sets `EFSingleLine` on its copy, not on what is inside. The
        // transformer leaves the node unchanged.
        const outer: usize | null = self.isTransformer ? self.indentMembers() : self.indent;
        const constraint: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(
          self,
          file,
          hir.typeParams[mapped.param].constraint,
          0,
        );
        const nameType: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, mapped.nameTy, 0);
        const template: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, mapped.ty, 0);
        self.indent = outer;
        self.leaveScope(outerScope);
        if (constraint === null) return null;
        if (nameType === null) return null;
        if (template === null) return null;
        const renamed = typeNodeIdIsSome(mapped.nameTy) ? pinned(concat(letters(" as "), nameType.text.bytes())) : pinned(new Buf());
        const readonly: Bytes = mapped.readonlyText();
        const question: Bytes = mapped.questionText();
        const member = pinned(
          concat(
            readonly,
            letters("["),
            name.bytes(),
            letters(" in "),
            constraint.text.bytes(),
            renamed.bytes(),
            letters("]"),
            question,
            letters(": "),
            template.text.bytes(),
            letters(";"),
          ),
        );
        return CheckPrintNode.simpleBuf(self.isTransformer ? self.braces([member]) : concat(letters("{ "), member.bytes(), letters(" }")));
      }
      case TypeNodeKindTag.Predicate: {
        const { param, ty, asserts } = kind;
        // `IsIdentifier(node.ParameterName)`. `visitDeclarationSubtree` leaves it unchanged.
        if (param !== KNOWN_this && !self.isTransformer) {
          const scope = checkerBound(self.c, file).typeScope[node];
          const name = hir.node<TypeNodeId>(node, typeNodeIdToNode);
          if (printerTrackExistingEntityName(self, file, name, scope, param, SYM_FLAGS_VALUE)) self.markError();
        }
        const text = pinned(new Buf());
        if (asserts) text.addShort(0x2073747265737361n, 8);
        text.add(self.text(param).bytes());
        if (typeNodeIdIsSome(ty)) {
          const ty2: Pinned<CheckPrintNode> | null = printerVisitExistingTypeNode(self, file, ty, 0);
          if (ty2 === null) return null;
          text.addShort(0x20736920n, 4);
          text.add(ty2.text.bytes());
        }
        return CheckPrintNode.simpleBuf(text);
      }
    }
    unreachable();
  }
  // `getLiteralTextOfNode`: a literal of the file is printed with its source text.
  const end = endOfTypeNode(self.c, file, node);
  return CheckPrintNode.simple(cut(cowDeref_U8s(hir.text), Math.min(pos, end), end));
}

/**
 * `listText` for the constituents `list` of the union or intersection `node`, or for the type
 * arguments of the reference `node`. `token` is `|`, `&`, or the `<` that precedes the arguments.
 */
function printerTypeNodeListText(
  self: Pinned<Printer>,
  file: FileId,
  node: TypeNodeId,
  list: IdList<TypeNodeId>,
  parts: Pinned<Vec<Pinned<Buf>>>,
  token: u8,
): Buf {
  const hir = checkerHir(self.c, file);
  const range = list.range();
  const all = hir.ids;
  const [from, to] = range;
  const ends = pinned(new Vec<u32>());
  ends.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) ends.push(endOfTypeNode(self.c, file, typeNodeIdFrom(all[i])));
  const start = hir.types[node].pos;
  let firstPos: u32 | null;
  let delimiter: Bytes;
  if (token === ch("<")) {
    const open = immutableIndexOfChar(cut(cowDeref_U8s(hir.text), start), ch("<"));
    firstPos = open !== null ? (((start + open) >>> 0) + 1) >>> 0 : null;
    delimiter = letters(",");
  } else {
    // A leading `|` or `&`.
    const all = cowDeref_U8s(hir.text);
    firstPos = start < all.length && all[start] === token ? (start + 1) >>> 0 : null;
    delimiter = token === ch("|") ? letters(" |") : letters(" &");
  }
  // The last constituent ends at the end of the union or intersection, which emits its
  // trailing comments.
  let parentEnd: usize;
  if ((token === ch("|") || token === ch("&")) && ends.length > 0) {
    const end = ends.room[ends.length - 1];
    parentEnd = end;
  } else {
    parentEnd = USIZE_MAX;
  }
  return self.listText(file, parts, ends.all(), firstPos, delimiter, false, parentEnd);
}

function printerVisitExistingTypeNodes(
  self: Pinned<Printer>,
  file: FileId,
  list: IdList<TypeNodeId>,
  floor: u32,
): Pinned<Records<CheckPrintNode>> | null {
  const hir = checkerHir(self.c, file);
  const nodes = pinned(roomyRecords<CheckPrintNode>(list.len));
  const range = list.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const node = typeNodeIdFrom(all[i]);
    if (!self.isTransformer) {
      const existingTypeNode = printerVisitExistingTypeNode(self, file, node, floor);
      if (existingTypeNode === null) return null;
      nodes.push(existingTypeNode);
      continue;
    }
    const spans = checkerSpans(self.c, file);
    const pos = spans.typePos(node);
    let at: usize = pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(spans.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = spans.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    let sum: usize | null = null;
    for (let item = next(); item !== null; item = next()) sum = item;
    const start = sum ?? hir.types[node].pos;
    const listElement = printerVisitListElement(self, file, node, floor, start);
    if (listElement === null) return null;
    nodes.push(listElement);
  }
  return nodes;
}

/**
 * `visit_existing_type_node` for `node`, which is an element of a list or a part of one. The
 * first token of the element is at `start`. `emitListItems` emits its comments.
 */
function printerVisitListElement(
  self: Pinned<Printer>,
  file: FileId,
  node: TypeNodeId,
  floor: u32,
  start: usize,
): Pinned<CheckPrintNode> | null {
  "use inline";
  const containerPos = self.containerPos;
  if (self.isTransformer) self.containerPos = printerFullStart(self, file, start);
  const visited = printerVisitExistingTypeNode(self, file, node, floor);
  self.containerPos = containerPos;
  return visited;
}

/** `enterNewScope` for the function-like `f`. Pass the result to `leaveScope`. */
function printerEnterScopeOfFunction(self: Pinned<Printer>, file: FileId, f: FnId): OuterScope {
  const function_ = checkerHir(self.c, file).fns[f];
  const from = function_.params.start;
  const end = (function_.params.start + function_.params.len) >>> 0;
  const parameters = pinned(new Vec<[u32, u32] | null>());
  parameters.reserve(Math.max(end - from, 0));
  for (let i = from; i < end; i++) parameters.push([file, paramIdFrom(i)]);
  const fromStart = function_.typeParams.start;
  const end2 = (function_.typeParams.start + function_.typeParams.len) >>> 0;
  const typeParameters = pinned(new Vec<u32>());
  typeParameters.reserve(Math.max(end2 - fromStart, 0));
  for (let i = fromStart; i < end2; i++) {
    const tp = typeParamIdFrom(i);
    typeParameters.push(declaredTypeOfTypeParameter(self.c, file, tp));
  }
  return self.enterNewScope(parameters.all(), typeParameters.all(), null, MAPPER_ID_IDENTITY);
}

/**
 * `trackExistingEntityName(node.Name())` for the `TypeParameterDeclaration` `tp`. A missing
 * name doesn't resolve, so its clone is emitted, which has no text.
 */
function printerVisitTypeParameterName(self: Pinned<Printer>, file: FileId, tp: TypeParamId): Buf {
  if (checkerHir(self.c, file).typeParams[tp].name === empty) return new Buf();
  const parameter = declaredTypeOfTypeParameter(self.c, file, tp);
  return self.typeParameterToName(parameter);
}

/** A `TypeParameterDeclaration` */
export function printerVisitTypeParameterDeclaration(self: Pinned<Printer>, file: FileId, tp: TypeParamId): Pinned<Buf> | null {
  const hir = checkerHir(self.c, file);
  const declaration = hir.typeParams[tp];
  const text = pinned(new Buf());
  // `emitModifierList`: as written, including modifiers that are errors.
  for (const modifier of fileInModifierList(hir, declaration.modifiers)) {
    const kind = modifier.kind;
    if (kind.kind === ModifierKindTag.Keyword) {
      const flag = kind.value;
      text.addText(modifierText(flag));
      text.push(ch(" "));
    }
  }
  text.add(printerVisitTypeParameterName(self, file, tp).bytes());
  if (typeNodeIdIsSome(declaration.constraint)) {
    const constraint = printerVisitExistingTypeNode(self, file, declaration.constraint, 0);
    if (constraint === null) return null;
    text.addText(" extends ");
    text.add(constraint.text.bytes());
  }
  if (typeNodeIdIsSome(declaration.default_)) {
    const default_ = printerVisitExistingTypeNode(self, file, declaration.default_, 0);
    if (default_ === null) return null;
    text.addShort(0x203d20n, 3);
    text.add(default_.text.bytes());
  }
  return text;
}

/**
 * Returns the type of `node`, a declaration inside a type node. `annotation` is `node.Type()`. The node
 * builder's visitor visits the annotation, and prints `any` if there is none. The transformer has
 * `ensureType`, which hands over to the node builder in a JavaScript file and where there's no annotation.
 */
function printerEnsureType(self: Pinned<Printer>, file: FileId, node: SemaNodeNode, annotation: TypeNodeId): Pinned<CheckPrintNode> | null {
  if (!self.isTransformer) return printerVisitExistingTypeNode(self, file, annotation, 0);
  const hir = checkerHir(self.c, file);
  let isAnnotated = typeNodeIdIsSome(annotation);
  if (isAnnotated) {
    const data = hir.data(node);
    isAnnotated = !(
      data.kind === NodeDataKind.Param && requiresAddingImplicitUndefined(self.c, file, data.value, self.enclosingDeclaration)
    );
  }
  if (isAnnotated && !hir.isJs) return printerVisitExistingTypeNode(self, file, annotation, 0);
  self.isTransformer = false;
  // `TryJSTypeNodeToTypeNode`
  const reused = isAnnotated ? printerTryReuseTypeNode(self, file, annotation, 0) : null;
  const f = fnIdSome(hir.functionOf(node));
  let ty: Pinned<CheckPrintNode>;
  if (reused !== null) {
    ty = reused;
  } else if (isoHasInferredType(self.c, file, node)) {
    // `CreateTypeOfDeclaration`
    ty = printerTypeOfDeclarationToNode(self, file, node, true);
  } else if (reused === null && f !== null) {
    // `CreateReturnTypeOfSignatureDeclaration`
    const signature = sigOfDeclaration(self.c, file, f);
    ty = self.serializeReturnTypeForSignature(signature);
  } else {
    ty = CheckPrintNode.simple(letters("any"));
  }
  self.isTransformer = true;
  return ty;
}

/** A `ParameterDeclaration` */
function printerVisitParameterDeclaration(self: Pinned<Printer>, file: FileId, p: ParamId): Pinned<Buf> | null {
  const parameter = checkerHir(self.c, file).params[p];
  const ty = printerEnsureType(self, file, checkerHir(self.c, file).node<ParamId>(p, paramIdToNode), parameter.ty);
  if (ty === null) return null;
  const all = (parameter.flags & FLAGS_REST) !== 0 ? letters("...") : NOTHING;
  const buffer = pinned(self.bindingNameText(file, parameter.pat));
  return concat(all, buffer.bytes(), (parameter.flags & FLAGS_OPTIONAL) !== 0 ? letters("?") : NOTHING, letters(": "), ty.text.bytes());
}

function printerVisitParameterDeclarations(self: Pinned<Printer>, file: FileId, f: FnId): Pinned<Buf> | null {
  const function_ = checkerHir(self.c, file).fns[f];
  const parameters = pinned(roomy<Pinned<Buf>>(function_.params.len + 1));
  const this_ = paramIdSome(function_.thisParam);
  if (this_ !== null) {
    const hir = checkerHir(self.c, file);
    const this_2 = printerEnsureType(self, file, hir.node<ParamId>(this_, paramIdToNode), hir.params[this_].ty);
    if (this_2 === null) return null;
    parameters.push(concat(letters("this: "), this_2.text.bytes()));
  }
  const hasThis = parameters.length !== 0;
  const from = function_.params.start;
  const end = (function_.params.start + function_.params.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    const parameterDeclaration = printerVisitParameterDeclaration(self, file, p);
    if (parameterDeclaration === null) return null;
    parameters.push(parameterDeclaration);
  }
  const hir = checkerHir(self.c, file);
  const fromStart = function_.params.start;
  const end2 = (function_.params.start + function_.params.len) >>> 0;
  const ends = pinned(new Vec<u32>());
  ends.reserve(Math.max(end2 - fromStart, 0));
  for (let i = fromStart; i < end2; i++) ends.push(hir.params[paramIdFrom(i)].loc.end);
  let holds = hasThis;
  if (!holds) {
    const fromStart = function_.params.start;
    const end = (function_.params.start + function_.params.len) >>> 0;
    holds = anyFrom(fromStart, end, i => hir.params[paramIdFrom(i)].loc.end === 0);
  }
  if (holds) {
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const parameter of parameters.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(parameter.bytes());
    }
    return buf;
  }
  const end3 = (function_.params.start + function_.params.len) >>> 0;
  const from2 = function_.params.start;
  const end4 = (function_.params.start + function_.params.len) >>> 0;
  const firstPos = from2 < end4 ? hir.params[paramIdFrom(from2)].loc.pos : null;
  return self.listText(file, parameters, ends.all(), firstPos, letters(","), false, USIZE_MAX);
}

/** The type parameters and the parameters of the function-like `f`. */
function printerVisitSignatureHead(self: Pinned<Printer>, file: FileId, f: FnId): Pinned<Buf> | null {
  const typeParams = checkerHir(self.c, file).fns[f].typeParams;
  const typeParameters = pinned(roomy<Pinned<Buf>>(typeParams.len));
  const from = typeParams.start;
  const end = (typeParams.start + typeParams.len) >>> 0;
  for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    const typeParameterDeclaration = printerVisitTypeParameterDeclaration(self, file, tp);
    if (typeParameterDeclaration === null) return null;
    typeParameters.push(typeParameterDeclaration);
  }
  const parameters = printerVisitParameterDeclarations(self, file, f);
  if (parameters === null) return null;
  if (typeParameters.length === 0) return concat(letters("("), parameters.bytes(), letters(")"));
  const all = pinned(new Buf());
  let isFirst = true;
  for (const typeParameter of typeParameters.all()) {
    if (!isFirst) all.addShort(0x202cn, 2);
    isFirst = false;
    all.add(typeParameter.bytes());
  }
  return concat(letters("<"), all.bytes(), letters(">("), parameters.bytes(), letters(")"));
}

/** A member of a type literal. Returns `null` if the type literal has to be printed from its type. */
function printerVisitTypeElement(self: Pinned<Printer>, file: FileId, m: MemberId, scope: ScopeId): Pinned<Buf> | null {
  const hir = checkerHir(self.c, file);
  const member = hir.members[m];
  const readonly = (member.flags & FLAGS_READONLY) !== 0 ? letters("readonly ") : NOTHING;
  const question = (member.flags & FLAGS_OPTIONAL) !== 0 ? letters("?") : NOTHING;
  const key = member.key;
  let name: Pinned<Buf>;
  switch (key.kind) {
    case PropKeyKind.Name: {
      const keyName = key.value;
      // A string keeps its quotes and is re-escaped. A number is printed in its canonical form.
      const all = cowDeref_U8s(hir.text);
      const at = hir.members[m].namePos;
      if (at < all.length && all[at] === ch("'")) {
        name = quoted(self.text(keyName).bytes(), ch("'"), false);
      } else if (at < all.length && all[at] === ch('"')) {
        name = quoted(self.text(keyName).bytes(), ch('"'), false);
      } else if (at < all.length && all[at] === ch("[")) {
        name = self.propertyKeyText(file, hir.withName(hir.node<MemberId>(m, memberIdToNode)));
      } else if ((member.flags & FLAGS_STRING_NAME) !== 0) {
        name = quoted(self.text(keyName).bytes(), ch('"'), false);
      } else {
        name = self.text(keyName);
      }
      break;
    }
    case PropKeyKind.None:
      if (isPrivateNameAt(hir, hir.members[m].namePos)) {
        // `#x` outside a class and `1n` don't declare anything (`getDeclarationName`). The node
        // has the name anyway.
        name = self.propertyKeyText(file, nodeWith(hir.node<MemberId>(m, memberIdToNode), Part.Name));
        break;
      }
      if (isBigintLiteralAt(hir, member.namePos)) {
        name = printerTextOfBigIntLiteral(self, file, member.namePos) ?? pinned(new Buf());
        break;
      }
      name = new Buf();
      break;
    case PropKeyKind.Computed: {
      const e = key.value;
      const name2 = self.entityNameText(file, e);
      if (name2 === null) return null;
      const first = firstIdentifier(hir, e);
      const kind = hir.exprs[first].kind;
      if (kind.kind !== ExprKindTag.Ident) return null;
      const first2 = kind.value;
      const node = hir.node<ExprId>(e, exprIdToNode);
      if (printerTrackExistingEntityName(self, file, node, scope, first2, SYM_FLAGS_VALUE)) return null;
      name = concat(letters("["), name2.bytes(), letters("]"));
      break;
    }
    case PropKeyKind.Private:
      name = self.propertyKeyText(file, hir.withName(hir.node<MemberId>(m, memberIdToNode)));
      break;
  }
  const isNamed = name.length !== 0;
  if (fnIdIsNone(member.func) && member.kind !== MemberKind.Property) return null;
  switch (member.kind) {
    case MemberKind.Property:
      if (isNamed) {
        const ty = printerEnsureType(self, file, hir.node<MemberId>(m, memberIdToNode), member.ty);
        if (ty === null) return null;
        return concat(readonly, name.bytes(), question, letters(": "), ty.text.bytes(), letters(";"));
      }
      break;
    case MemberKind.Method:
      if (isNamed) {
        const head = printerVisitSignatureHead(self, file, member.func);
        if (head === null) return null;
        const returned = printerEnsureType(self, file, hir.node<MemberId>(m, memberIdToNode), hir.fns[member.func].ret);
        if (returned === null) return null;
        return concat(name.bytes(), question, head.bytes(), letters(": "), returned.text.bytes(), letters(";"));
      }
      break;
    case MemberKind.CallSignature: {
      const head = printerVisitSignatureHead(self, file, member.func);
      if (head === null) return null;
      const returned = printerEnsureType(self, file, hir.node<MemberId>(m, memberIdToNode), hir.fns[member.func].ret);
      if (returned === null) return null;
      return concat(head.bytes(), letters(": "), returned.text.bytes(), letters(";"));
    }
    case MemberKind.ConstructSignature: {
      const head = printerVisitSignatureHead(self, file, member.func);
      if (head === null) return null;
      const returned = printerEnsureType(self, file, hir.node<MemberId>(m, memberIdToNode), hir.fns[member.func].ret);
      if (returned === null) return null;
      return concat(letters("new "), head.bytes(), letters(": "), returned.text.bytes(), letters(";"));
    }
    case MemberKind.IndexSignature: {
      const parameters = printerVisitParameterDeclarations(self, file, member.func);
      if (parameters === null) return null;
      const value = printerVisitExistingTypeNode(self, file, hir.fns[member.func].ret, 0);
      if (value === null) return null;
      return concat(readonly, letters("["), parameters.bytes(), letters("]: "), value.text.bytes(), letters(";"));
    }
    case MemberKind.Getter:
      if (isNamed) {
        // An accessor without a type annotation is printed without one.
        const returned = hir.fns[member.func].ret;
        if (typeNodeIdIsNone(returned)) return concat(letters("get "), name.bytes(), letters("();"));
        const returned2 = printerEnsureType(self, file, hir.node<MemberId>(m, memberIdToNode), returned);
        if (returned2 === null) return null;
        return concat(letters("get "), name.bytes(), letters("(): "), returned2.text.bytes(), letters(";"));
      }
      break;
    case MemberKind.Setter:
      if (isNamed) {
        const parameters = printerVisitParameterDeclarations(self, file, member.func);
        if (parameters === null) return null;
        return concat(letters("set "), name.bytes(), letters("("), parameters.bytes(), letters(");"));
      }
      break;
  }
  return null;
}

/** `tryVisitSimpleTypeNode`. Returns `null` if neither `node` nor the type it's the operand of can be reused. */
function printerTryVisitSimpleTypeNode(self: Pinned<Printer>, file: FileId, node: TypeNodeId, floor: u32): Pinned<CheckPrintNode> | null {
  // `SkipParentheses` doesn't skip a `ParenthesizedType`.
  const spans = checkerSpans(self.c, file);
  const pos = spans.typePos(node);
  let at = pos;
  const next = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(spans.text, at);
      if (end === 0 || end <= floor) return null;
      at = end - 1;
      const c = spans.text[at];
      if (c === ch("(")) return at;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  const spans2 = checkerSpans(self.c, file);
  const pos2 = spans2.typePos(node);
  let at2: usize = pos2;
  const next2 = (): usize | null => {
    for (;;) {
      const end = skipTriviaBack(spans2.text, at2);
      if (end === 0 || end <= floor) return null;
      at2 = end - 1;
      const c = spans2.text[at2];
      if (c === ch("(")) return at2;
      if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
    }
  };
  let found: usize | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    found = item;
    break;
  }
  if (found !== null) return printerVisitExistingTypeNode(self, file, node, floor);
  const hir = checkerHir(self.c, file);
  const kind = hir.types[node].kind;
  let visit: (a: Pinned<Printer>, b: FileId, c: TypeNodeId) => Pinned<CheckPrintNode> | null;
  switch (kind.kind) {
    case TypeNodeKindTag.Ref:
      visit = printerTryVisitTypeReference;
      break;
    case TypeNodeKindTag.Typeof:
      visit = printerTryVisitTypeQuery;
      break;
    case TypeNodeKindTag.IndexedAccess:
      visit = printerTryVisitIndexedAccess;
      break;
    case TypeNodeKindTag.Keyof:
      visit = printerTryVisitKeyOf;
      break;
    default:
      return printerVisitExistingTypeNode(self, file, node, floor);
  }
  const visit2: (a: Pinned<Printer>, b: FileId, c: TypeNodeId) => Pinned<CheckPrintNode> | null = visit;
  return printerEmitWithLeadingComments(self, file, hir.types[node].pos, printer => visit2(printer, file, node));
}

/** `tryVisitIndexedAccess` */
function printerTryVisitIndexedAccess(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Pinned<CheckPrintNode> | null {
  const hir = checkerHir(self.c, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.IndexedAccess) return null;
  const { obj, index } = kind;
  const object2 = printerTryVisitSimpleTypeNode(self, file, obj, hir.types[node].pos);
  if (object2 === null) return null;
  const index2 = printerVisitExistingTypeNode(self, file, index, 0);
  if (index2 === null) return null;
  const buffer = pinned(emitPostfixTypeOperand(object2));
  return CheckPrintNode.newBuf(concat(buffer.bytes(), letters("["), index2.text.bytes(), letters("]")), POSTFIX);
}

/** `tryVisitKeyOf` */
function printerTryVisitKeyOf(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Pinned<CheckPrintNode> | null {
  const kind = checkerHir(self.c, file).types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Keyof) return null;
  const of2 = printerTryVisitSimpleTypeNode(self, file, kind.value, 0);
  if (of2 === null) return null;
  const buffer = pinned(of2.emit(TYPE_OPERATOR));
  return CheckPrintNode.newBuf(concat(letters("keyof "), buffer.bytes()), TYPE_OPERATOR);
}

/** `tryVisitTypeQuery` */
function printerTryVisitTypeQuery(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Pinned<CheckPrintNode> | null {
  const hir = checkerHir(self.c, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Typeof) return null;
  const { name, args, expr } = kind;
  const range = name.range();
  const all = hir.names;
  const [from, to] = range;
  const names = pinned(new Vec<u32>());
  names.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) names.push(all[i].text);
  if (names.length === 0) return null;
  const first = names.room[0];
  const scope = checkerBound(self.c, file).typeScope[node];
  // `visitDeclarationSubtree` leaves the name unchanged.
  let introducesError: boolean;
  if (self.isTransformer) {
    introducesError = false;
  } else if (first === KNOWN_this) {
    // Errors reported for it are discarded when the node is printed from its type.
    if (!printerIsThisContainerAccessible(self, file, node)) return null;
    introducesError = false;
  } else {
    introducesError = printerTrackExistingEntityName(self, file, hir.node<ExprId>(expr, exprIdToNode), scope, first, SYM_FLAGS_VALUE);
  }
  const arguments_ = printerVisitExistingTypeNodes(self, file, args, 0);
  if (arguments_ === null) return null;
  if (introducesError) return printerSerializeTypeName(self, file, scope, names.all(), true, arguments_);
  const path = mappedList<u32, Pinned<Buf>>(names.all(), item => self.text(item));
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of path.all()) {
    if (!isFirst) buf.push(ch("."));
    isFirst = false;
    buf.add(item.bytes());
  }
  const buffer = pinned(typeArgumentsText(arguments_));
  return CheckPrintNode.newBuf(concat(letters("typeof "), buf.bytes(), buffer.bytes()), TYPE_OPERATOR);
}

/**
 * `trackExistingEntityName` for the name after `typeof` in `query`, which starts with `this`.
 * True if the symbol of `getThisContainer` is accessible where the name is printed. A member
 * isn't in any table, so it's as accessible as its container (`getContainersOfSymbol`), which
 * for a literal is the variable of `getVariableDeclarationOfObjectLiteral`.
 */
function printerIsThisContainerAccessible(self: Pinned<Printer>, file: FileId, query: TypeNodeId): boolean {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const files = self.c.files;
  const kind = hir.types[query].kind;
  if (kind.kind !== TypeNodeKindTag.Typeof) return false;
  const expr = kind.expr;
  const scope = bound.typeScope[query];
  const this_ = hir.node<ExprId>(firstIdentifier(hir, expr), exprIdToNode);
  const data = hir.data(hir.getThisContainer(this_, false, false));
  let symbol: Sym | null;
  switch (data.kind) {
    case NodeDataKind.File:
      // A script has no symbol, and a module can be named by an `import` type.
      // A static block has no symbol.
      return true;
    case NodeDataKind.Stmt: {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      switch (kind.kind) {
        case StmtKindTag.Fn: {
          const f = kind.value;
          const boundSymbol = bound.fnSymbol[f];
          symbol = symbolIdIsSome(boundSymbol) ? files.sym(file, boundSymbol) : null;
          break;
        }
        case StmtKindTag.Module: {
          const m = kind.value;
          const list = bound.moduleSymbol;
          const symbol2 = (list !== null ? list.all() : [])[m];
          symbol = symbolIdIsSome(symbol2) ? files.sym(file, symbol2) : null;
          break;
        }
        case StmtKindTag.Enum: {
          const e = kind.value;
          const list = bound.enumSymbol;
          const symbol2 = (list !== null ? list.all() : [])[e];
          symbol = symbolIdIsSome(symbol2) ? files.sym(file, symbol2) : null;
          break;
        }
        default:
          symbol = null;
      }
      break;
    }
    case NodeDataKind.Member: {
      const m = data.value;
      if (hir.members[m].kind === MemberKind.StaticBlock) return true;
      const m2 = data.value;
      const item = bound.memberOwner[m2];
      switch (item.kind) {
        case MemberOwnerKind.Class: {
          const c = item.value;
          const boundSymbol = bound.classSymbol[c];
          symbol = symbolIdIsSome(boundSymbol) ? files.sym(file, boundSymbol) : null;
          break;
        }
        case MemberOwnerKind.Interface: {
          const i = item.value;
          const boundSymbol = bound.interfaceSymbol[i];
          symbol = symbolIdIsSome(boundSymbol) ? files.sym(file, boundSymbol) : null;
          break;
        }
        case MemberOwnerKind.TypeLiteral: {
          const literal = item.value;
          const literal2: Decl = { kind: DeclKind.TypeLiteral, value: literal };
          symbol = variableDeclarationOfObjectLiteral(self.c, file, literal2);
          break;
        }
        case MemberOwnerKind.None:
          symbol = null;
          break;
      }
      break;
    }
    case NodeDataKind.Prop: {
      const p = data.value;
      const literal: Decl = { kind: DeclKind.ObjectLiteral, value: bound.propOwner[p] };
      symbol = variableDeclarationOfObjectLiteral(self.c, file, literal);
      break;
    }
    default:
      // A function expression's symbol isn't in any table and has no parent.
      symbol = null;
  }
  if (!(symbol !== null && scopeIdIsSome(scope))) return false;
  const at = Enclosing.atScope(file, scope);
  return isSymbolAccessibleAt(self.c, symbol, SYM_FLAGS_VALUE, false, at);
}

/** `tryVisitTypeReference` */
function printerTryVisitTypeReference(self: Pinned<Printer>, file: FileId, node: TypeNodeId): Pinned<CheckPrintNode> | null {
  const hir = checkerHir(self.c, file);
  const files = self.c.files;
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Ref) return null;
  const { name, args } = kind;
  const range = name.range();
  const all = hir.names;
  const [from, to] = range;
  const names = pinned(new Vec<u32>());
  names.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) names.push(all[i].text);
  if (names.length === 0) return null;
  const first = names.room[0];
  // The node builder replaces a reference whose name is missing. `transformTypeReference`
  // leaves it unchanged, and it is printed as nothing.
  if (!self.isTransformer && names.all().includes(empty)) return CheckPrintNode.simple(letters("any"));
  const scope = checkerBound(self.c, file).typeScope[node];
  const declared = typeFromNode(self.c, file, node);
  const entity = files.resolveEntity(file, scope, names.all(), SYM_FLAGS_TYPE);
  const isTypeParameter = entity !== null && (files.flags(entity) & SYM_FLAGS_TYPE_PARAMETER) !== 0;
  // A class's type parameter isn't in scope in a static member. It's an unresolved name there.
  const variable = actualTypeVariable(self.c, declared);
  if (isTypeParameter && data(self.c, variable).it.kind === TypeDataKind.TypeParam) {
    // A type parameter that's mapped by the mapper of the signature being printed represents another type.
    if (instantiate(self.c, variable, self.mapper) !== variable) return null;
    const name = pinned(self.typeParameterToName(variable));
    return new CheckPrintNode(
      /* text */ name.clone(),
      /* precedence */ NON_ARRAY,
      /* reference */ name,
      /* types */ new Vec<Pinned<Buf>>(),
      /* inExtends */ null,
    );
  }
  if (!canReuseExistingJsTypeNode(self.c, file, node, declared)) return null;
  const meaning = names.length === 1 ? SYM_FLAGS_TYPE : SYM_FLAGS_NAMESPACE;
  const introducesError = printerTrackExistingEntityName(self, file, hir.node(name, ownToNode), scope, first, meaning);
  const arguments_2 = printerVisitExistingTypeNodes(self, file, args, 0);
  if (arguments_2 === null) return null;
  if (introducesError) return printerSerializeTypeName(self, file, scope, names.all(), false, arguments_2);
  const path = mappedList<u32, Pinned<Buf>>(names.all(), item => self.text(item));
  let arguments_: Pinned<Buf>;
  if (self.isTransformer && arguments_2.length !== 0) {
    const nodes = arguments_2.all();
    const parts = pinned(new Vec<Pinned<Buf>>());
    parts.reserve(nodes.length);
    for (const node of nodes) parts.push(node.emit(CONDITIONAL));
    const buffer = pinned(printerTypeNodeListText(self, file, node, args, parts, ch("<")));
    arguments_ = concat(letters("<"), buffer.bytes(), letters(">"));
  } else {
    arguments_ = typeArgumentsText(arguments_2);
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const item of path.all()) {
    if (!isFirst) buf.push(ch("."));
    isFirst = false;
    buf.add(item.bytes());
  }
  const concat2 = pinned(concat(buf.bytes(), arguments_.bytes()));
  const reference: Pinned<Buf> | null = path.length === 1 ? path.room[0].clone() : null;
  return new CheckPrintNode(
    /* text */ concat2.moved(),
    /* precedence */ NON_ARRAY,
    reference,
    /* types */ new Vec<Pinned<Buf>>(),
    /* inExtends */ null,
  );
}

/**
 * `reuseNode` for the computed property name `[name]` in `file`, where `name` is an entity name
 * expression. Returns `null` if it resolves differently, or is inaccessible, where the type is printed.
 */
export function printerReuseComputedPropertyName(self: Pinned<Printer>, file: FileId, name: ExprId): Pinned<Buf> | null {
  const hir = checkerHir(self.c, file);
  const first = firstIdentifier(hir, name);
  const kind = hir.exprs[first].kind;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const first2 = kind.value;
  const scope = enclosingScopeOfExpr(self.c, file, name);
  const node = hir.node<ExprId>(name, exprIdToNode);
  const computedPropertyName = hir.node(checkerBound(self.c, file).parentOfExpr(name), parentToNode);
  const existing = printerRangeOfNode(self, file, computedPropertyName);
  return printerTryReuseExistingNodeHelper<Pinned<Buf>>(self, file, existing, printer => {
    const introducesError = printerTrackExistingEntityName(printer, file, node, scope, first2, SYM_FLAGS_VALUE);
    if (introducesError) return null;
    const entityNameText = printer.entityNameText(file, name);
    if (entityNameText === null) return null;
    return concat(letters("["), entityNameText.bytes(), letters("]"));
  });
}

/**
 * `trackExistingEntityName` for the name `node` that starts with `first` and occurs in `scope`
 * of `file`. True if it resolves differently, or is inaccessible, where the type is printed.
 */
function printerTrackExistingEntityName(
  self: Pinned<Printer>,
  file: FileId,
  node: SemaNodeNode,
  scope: ScopeId,
  first: SemaAtom,
  meaning: SymFlags,
): boolean {
  const files = self.c.files;
  const resolve2 = resolve(self.c, file, scope, first, meaning, false);
  const here = resolve2 instanceof ThrownU32AndMemberId ? null : resolve2;
  noteUseOfTrackedName(self.c, file, scope, first, meaning);
  // A type parameter isn't resolved again.
  if (here !== null && (files.flags(here) & SYM_FLAGS_TYPE_PARAMETER) !== 0) return false;
  // `IsSymbolAccessible`: without an enclosing declaration every symbol is accessible.
  const at = self.enclosingDeclaration;
  if (at === null) return false;
  const all = self.fakeScopeParameters.all();
  let parameter: [u32, Sym | null, boolean] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item[0] === first && meaning === SYM_FLAGS_VALUE) {
      parameter = item;
      break;
    }
  }
  let there: Sym | null;
  if (parameter !== null && parameter[1] !== null) {
    const parameter2 = parameter[1];
    there = parameter2;
  } else {
    if (parameter !== null && parameter[1] === null) {
      const isExpanded = parameter[2];
      if (here !== null && !isExpanded) printerReportEntityName(self, file, node);
      return here !== null;
    }
    noteUseOfTrackedName(self.c, at.file, at.scope, first, meaning);
    const resolve2 = resolve(self.c, at.file, at.scope, first, meaning, false);
    if (resolve2 instanceof ThrownU32AndMemberId) there = null;
    else there = resolve2;
  }
  if (there === null && here === null) return false;
  let symbol: Sym;
  if (
    there !== null &&
    here !== null &&
    (there.equals(here) ||
      files.exportSymbolOfValueSymbolIfExported(there).equals(files.exportSymbolOfValueSymbolIfExported(here)) ||
      equalsAliasTarget(resolveAlias(self.c, there), resolveAlias(self.c, here)))
  ) {
    // `getSymbolIfSameReference`
    symbol = there;
  } else {
    if (there !== null && here === null) {
      symbol = there;
    } else {
      printerReportEntityName(self, file, node);
      return true;
    }
  }
  // A parameter that resolves is visible.
  if ((files.flags(symbol) & SYM_FLAGS_PARAMETER) !== 0) return false;
  if (!isSymbolAccessibleAt(self.c, symbol, meaning, true, at)) {
    printerReportEntityName(self, file, node);
    return true;
  }
  self.trackSymbol(symbol, meaning);
  return false;
}

/**
 * `ReportInferenceFallback` for the entity name `node`. The parameter name in a type predicate isn't a node here, and
 * then `node` is the predicate.
 */
function printerReportEntityName(self: Pinned<Printer>, file: FileId, node: SemaNodeNode): void {
  const hir = checkerHir(self.c, file);
  const data = hir.data(node);
  if (data.kind === NodeDataKind.Type) {
    const predicate = data.value;
    if (hir.types[predicate].kind.kind === TypeNodeKindTag.Predicate) {
      const tracker = self.tracker;
      if (tracker !== null) {
        tracker.reportPredicateParameter(self.c, file, predicate);
        return;
      }
      return;
    }
  }
  self.reportInferenceFallback(file, node);
}

/**
 * `serializeTypeName` for the entity name `names` in `scope` of `file`. Returns `null` if its
 * symbol can't be named where the type is printed.
 */
function printerSerializeTypeName(
  self: Pinned<Printer>,
  file: FileId,
  scope: ScopeId,
  names: Lasting<SemaAtom[]>,
  isTypeOf: boolean,
  typeArguments: Pinned<Records<CheckPrintNode>>,
): Pinned<CheckPrintNode> | null {
  const files = self.c.files;
  const at = self.enclosingDeclaration;
  if (at === null) return null;
  const meaning = isTypeOf ? SYM_FLAGS_VALUE : SYM_FLAGS_TYPE;
  // `resolveEntityName`: `if namespace == c.unknownSymbol { return namespace }`
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, names.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: boolean = false;
  for (let item = from; item < end; item++) {
    const namespace = SYM_FLAGS_NAMESPACE;
    const qualifier = files.resolveEntity(file, scope, subarray(names, 0, item), namespace);
    if (qualifier !== null && resolveAlias(self.c, qualifier).kind === AliasTargetKind.Unknown) {
      found = true;
      break;
    }
  }
  let symbol: Sym;
  if (found) {
    symbol = files.unknownSymbol;
  } else {
    const found = files.resolveEntity(file, scope, names, meaning);
    if (found === null) return null;
    // An alias that doesn't itself have the meaning is resolved.
    const filesSymbol = files.resolveAliasAs(found, meaning);
    if (filesSymbol !== null) {
      symbol = filesSymbol;
    } else {
      if (filesSymbol === null && resolveAlias(self.c, found).kind === AliasTargetKind.Unknown) symbol = files.unknownSymbol;
      else symbol = found;
    }
  }
  if (!isSymbolAccessibleAt(self.c, symbol, meaning, false, at)) return null;
  const resolved = files.canonical(files.resolveAlias(symbol) ?? symbol);
  return self.symbolToTypeNode(resolved, isTypeOf, typeArguments);
}

/**
 * `isUse` of a `resolveName` of the node builder, which starts in `scope` of `file`. Nothing
 * reads `symbolReferenceLinks` once `checkSourceFile` has returned.
 */
export function noteUseOfTrackedName(self: Checker, file: FileId, scope: ScopeId, name: SemaAtom, meaning: SymFlags): void {
  const options = moduleOptions(self, file);
  if ((options.noUnusedLocals || options.noUnusedParameters) && scopeIdIsSome(scope) && !self.isTypeChecked) {
    const names = self.trackedNames.getOrInsertWith(file, () => new Vec<[u32, u32, u32]>());
    if (!names.all().some(other => other[0] === scope && other[1] === name && other[2] === meaning)) {
      names.push([scope, name, meaning]);
      noteImportOfLaterFile(self, file, scope, name, meaning);
    }
  }
}

/**
 * `canReuseExistingJSTypeNode`: false for a node that represents a different type in a JSDoc
 * comment, and for a reference to the target of `ty` with too few type arguments.
 */
function canReuseExistingJsTypeNode(self: Checker, file: FileId, existing: TypeNodeId, ty: TypeId): boolean {
  const hir = checkerHir(self, file);
  const files = self.files;
  const kind = hir.types[existing].kind;
  if (kind.kind !== TypeNodeKindTag.Ref) return true;
  const { name, args } = kind;
  if (getIntendedTypeFromJsdocTypeReference(self, file, existing) !== null) return false;
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return true;
  const target = tyData.it.target;
  const range = name.range();
  const all = hir.names;
  const [from, to] = range;
  const names = pinned(new Vec<u32>());
  names.reserve(Math.max(to - from, 0));
  for (let i = from; i < to; i++) names.push(all[i].text);
  const scope = checkerBound(self, file).typeScope[existing];
  const found = files.resolveEntity(file, scope, names.all(), SYM_FLAGS_TYPE);
  if (found === null) return true;
  const named = files.resolveAliasAs(found, SYM_FLAGS_TYPE);
  const sym = named !== null ? files.canonical(named) : null;
  if (!(sym !== null && sym.equals(target))) return true;
  const typeParameters = allTypeParamsOfSymbol(self, target);
  return args.len >= minTypeArgumentCount(self, listDeref<TypeId>(typeParameters));
}

/** `trackedNames` is only for this task, and another task may check `file`. */
function noteImportOfLaterFile(self: Checker, file: FileId, scope: ScopeId, name: SemaAtom, meaning: SymFlags): void {
  const files = self.files;
  const file2 = self.task.file;
  if (!(file2 !== null && files.rankOfFile(file2) < files.rankOfFile(file))) return;
  const start = checkerBound(self, file).scopeToResolveFrom(scope, name);
  const lookup = (given: SymbolTable, entry: Sym | null, meaning: SymFlags): Sym | null =>
    entry !== null && files.means(entry, meaning) ? entry : null;
  const result = files.resolveWith(file, start, name, meaning, false, lookup);
  if (!(result instanceof ThrownU32AndMemberId) && result !== null) {
    const part = listDeref<Sym>(files.parts(result as Sym)).find(item => item.file === file) ?? null;
    if (part !== null && (files.flags(part) & SYM_FLAGS_ALIAS) !== 0) {
      self.importsReferencedInLaterFiles.insert(part);
    }
  }
}

// From src/sema/check/print_node_reuse.rs:
// How the node builder serializes a declared type when it has an enclosing declaration. The type
// is derived from the syntax (`pseudochecker`), compared with the checker's type
// (`pseudoTypeEquivalentToType`) and, if the two agree, printed as in the source
// (`pseudotypenodebuilder.go`, `nodecopy.go`). The same pseudochecker is used to check
// `isolatedDeclarations`.
