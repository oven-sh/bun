"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiLetter, isText, startsWithText } from "../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, orderOf, unreachable } from "../../rust/core.ts";
import { numberIsSignNegative } from "../../rust/formatting.ts";
import { ThrownUsize, allFrom, anyFrom } from "../../rust/lists.ts";
import { type Aim, ToRef, aim } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { beginOnce, endOnce, makeOnce } from "../../rust/threads.ts";
import { Vec, filled, partitionPoint, pinned, searchBy, vecCopied, vecOf } from "../../rust/vec.ts";
import { addressOfElement, catchUp, ch, copyOver, int, letters, subarray, u64 } from "dough";
import { atomEq, partsHashOne, u32Cmp, u32Hash } from "../common/answers.ts";
import { filled20U32 } from "../common/members.ts";
import { Room20U32 } from "../common/records.ts";
import { KIND_OF_EXPR_TABLE } from "../common/tables.ts";
import { ownToNode } from "../common/traits.ts";
import { type Cow, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { type ControlFlow, ControlFlowKind } from "../model/core/ops/control-flow.ts";
import {
  ATOM_NONE,
  KNOWN_const,
  KNOWN_this,
  type SemaAtom,
  atomIsKeywordIdentifier,
  atomIsNone,
  atomIsSome,
  empty,
  global,
  use_strict,
} from "./atom.ts";
import { type Decl, DeclKind, type Parent, ParentKind, scopeIdFrom } from "./bind/index.ts";
import { jsxIdentifierEnd, skipTrivia, skipTriviaBack, startOfTokenBefore } from "./check/spans.ts";
import {
  type Alias,
  type AliasId,
  BinOp,
  CLASS_ID_NONE,
  type Call,
  type CallId,
  type Case,
  type CaseId,
  type Class,
  type ClassId,
  type Comment,
  type CommentDirective,
  type CopiedFactory,
  type DecoratorOwner,
  type Diagnostic,
  EXPR_ID_NONE,
  type Enum,
  type EnumId,
  type EnumMember,
  type EnumMemberId,
  type Export,
  type ExportSpec,
  type ExportSpecId,
  type Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_COMPUTED_NAME,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_LITERAL_NAME,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  FN_ID_NONE,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type FunctionWrittenByLoader,
  type IdList,
  type Import,
  type ImportEquals,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type ImportId,
  type ImportSpec,
  type ImportSpecId,
  type ImportedConstant,
  type ImportedFileChanger,
  type ImportedName,
  type ImportedRequire,
  type Interface,
  type InterfaceId,
  JSDocTypeKind,
  type JsDocHost,
  type JsDocTypeOwner,
  JsDocTypeOwnerKind,
  type Jsx,
  type JsxId,
  type JsxPragmas,
  Keyword,
  type KnownEvaluation,
  type Lazy,
  type LazyCells,
  type Mapped,
  type Member,
  type MemberId,
  MemberKind,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  type Module,
  type ModuleId,
  ModuleNameKind,
  type Name,
  type NameId,
  NameKind,
  type Param,
  type ParamId,
  type ParenId,
  type Pat,
  type PatElem,
  type PatElemId,
  type PatId,
  PatKindTag,
  type PatProp,
  type PatPropId,
  type Prop,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type ReferenceKind,
  type ReplacedEvaluation,
  type ResolutionMode,
  STMT_ID_NONE,
  type Span,
  type SpecifierUse,
  type Stmt,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TextOfDataFile,
  type TextOfOtherFile,
  TextRange,
  type TextWrittenByLoader,
  type TupleElem,
  type TupleElemId,
  type TypeNode,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParam,
  type TypeParamId,
  type VarDecl,
  type VarDeclId,
  VarKind,
  caseIdIsNone,
  classIdIsSome,
  enumMemberIdIsNone,
  exportSpecIdIsNone,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInAttributesOfImportType,
  fileInBranches,
  fileInIdAt,
  fileInIsInKnownEvaluation,
  fileInJsdocType,
  fileInListAt,
  fileInModifiersToFlags,
  fileInNamePos,
  fileInParamModifiers,
  fileInPropModifiers,
  fileInStmtModifiers,
  fileInTemplateOf,
  fileInTypeArgsOfImportCall,
  fileInWrittenTextEnd,
  fnIdIsNone,
  fnIdIsSome,
  getValueOfPropKey,
  importSpecIdIsNone,
  isNestedNamespace,
  isPrivateNameAt,
  jsxExpressionAround,
  listAtIsEmpty,
  memberIdIsNone,
  modifierIdIsNone,
  modifierKindFlag,
  nameIdIsNone,
  openParenthesis,
  paramIdIsNone,
  parenIdIsNone,
  parenthesesAround,
  patElemIdIsNone,
  patIdIsNone,
  patPropIdIsNone,
  propIdFrom,
  propIdIsNone,
  propKeyName,
  startInsideParentheses,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  tupleElemIdIsNone,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeParamIdIsNone,
  varDeclIdFrom,
  varDeclIdIsNone,
} from "./hir.ts";
import { type TemplatePart, fileInCheckedKind, fileInSkipTypeAssertions } from "./hir/expr-flags.ts";
import { sharedSortByKey, sharedSortUnstable6, sharedSortUnstableByKey, sharedSortUnstable_U32AndSemaNodeNode } from "./util.ts";
import { semaUtilMemoryAtomicZeroedSliceInZeroed149029 } from "./util/memory.ts";
import { shelves } from "../ahead.ts";

const KIND_OF_TYPE_TABLE: Inline<Lasting<Kind[]>, 14> = [132, 159, 146, 115, 157, 202, 154, 150, 135, 163, 155, 151, 198, 141];

function copied20U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room20U32(x.slice())).all;
}

export function equalsNodeData(nodeData: NodeData, nodeData2: NodeData): boolean {
  switch (nodeData.kind) {
    case NodeDataKind.None:
      return nodeData2.kind === NodeDataKind.None;
    case NodeDataKind.File:
      return nodeData2.kind === NodeDataKind.File;
    case NodeDataKind.Expr:
      return nodeData2.kind === NodeDataKind.Expr && nodeData.value === nodeData2.value;
    case NodeDataKind.Stmt:
      return nodeData2.kind === NodeDataKind.Stmt && nodeData.value === nodeData2.value;
    case NodeDataKind.Type:
      return nodeData2.kind === NodeDataKind.Type && nodeData.value === nodeData2.value;
    case NodeDataKind.Pat:
      return nodeData2.kind === NodeDataKind.Pat && nodeData.value === nodeData2.value;
    case NodeDataKind.PatProp:
      return nodeData2.kind === NodeDataKind.PatProp && nodeData.value === nodeData2.value;
    case NodeDataKind.PatElem:
      return nodeData2.kind === NodeDataKind.PatElem && nodeData.value === nodeData2.value;
    case NodeDataKind.Param:
      return nodeData2.kind === NodeDataKind.Param && nodeData.value === nodeData2.value;
    case NodeDataKind.TypeParam:
      return nodeData2.kind === NodeDataKind.TypeParam && nodeData.value === nodeData2.value;
    case NodeDataKind.Member:
      return nodeData2.kind === NodeDataKind.Member && nodeData.value === nodeData2.value;
    case NodeDataKind.Prop:
      return nodeData2.kind === NodeDataKind.Prop && nodeData.value === nodeData2.value;
    case NodeDataKind.VarDecl:
      return nodeData2.kind === NodeDataKind.VarDecl && nodeData.value === nodeData2.value;
    case NodeDataKind.Case:
      return nodeData2.kind === NodeDataKind.Case && nodeData.value === nodeData2.value;
    case NodeDataKind.EnumMember:
      return nodeData2.kind === NodeDataKind.EnumMember && nodeData.value === nodeData2.value;
    case NodeDataKind.ImportSpec:
      return nodeData2.kind === NodeDataKind.ImportSpec && nodeData.value === nodeData2.value;
    case NodeDataKind.ExportSpec:
      return nodeData2.kind === NodeDataKind.ExportSpec && nodeData.value === nodeData2.value;
    case NodeDataKind.TupleElem:
      return nodeData2.kind === NodeDataKind.TupleElem && nodeData.value === nodeData2.value;
    case NodeDataKind.Modifier:
      return nodeData2.kind === NodeDataKind.Modifier && nodeData.value === nodeData2.value;
    case NodeDataKind.Name:
      return nodeData2.kind === NodeDataKind.Name && nodeData.value === nodeData2.value;
    case NodeDataKind.Paren:
      return nodeData2.kind === NodeDataKind.Paren && nodeData.value === nodeData2.value;
    case NodeDataKind.Part:
      return nodeData2.kind === NodeDataKind.Part && nodeData.first === nodeData2.first && nodeData.second === nodeData2.second;
  }
}

/** `ast.Kind` */
export const enum Kind {
  Unknown,
  EndOfFile,
  SingleLineCommentTrivia,
  MultiLineCommentTrivia,
  NewLineTrivia,
  WhitespaceTrivia,
  ConflictMarkerTrivia,
  NonTextFileMarkerTrivia,
  NumericLiteral,
  BigIntLiteral,
  StringLiteral,
  JsxText,
  JsxTextAllWhiteSpaces,
  RegularExpressionLiteral,
  NoSubstitutionTemplateLiteral,
  TemplateHead,
  TemplateMiddle,
  TemplateTail,
  OpenBraceToken,
  CloseBraceToken,
  OpenParenToken,
  CloseParenToken,
  OpenBracketToken,
  CloseBracketToken,
  DotToken,
  DotDotDotToken,
  SemicolonToken,
  CommaToken,
  QuestionDotToken,
  LessThanToken,
  LessThanSlashToken,
  GreaterThanToken,
  LessThanEqualsToken,
  GreaterThanEqualsToken,
  EqualsEqualsToken,
  ExclamationEqualsToken,
  EqualsEqualsEqualsToken,
  ExclamationEqualsEqualsToken,
  EqualsGreaterThanToken,
  PlusToken,
  MinusToken,
  AsteriskToken,
  AsteriskAsteriskToken,
  SlashToken,
  PercentToken,
  PlusPlusToken,
  MinusMinusToken,
  LessThanLessThanToken,
  GreaterThanGreaterThanToken,
  GreaterThanGreaterThanGreaterThanToken,
  AmpersandToken,
  BarToken,
  CaretToken,
  ExclamationToken,
  TildeToken,
  AmpersandAmpersandToken,
  BarBarToken,
  QuestionToken,
  ColonToken,
  AtToken,
  QuestionQuestionToken,
  BacktickToken,
  HashToken,
  EqualsToken,
  PlusEqualsToken,
  MinusEqualsToken,
  AsteriskEqualsToken,
  AsteriskAsteriskEqualsToken,
  SlashEqualsToken,
  PercentEqualsToken,
  LessThanLessThanEqualsToken,
  GreaterThanGreaterThanEqualsToken,
  GreaterThanGreaterThanGreaterThanEqualsToken,
  AmpersandEqualsToken,
  BarEqualsToken,
  BarBarEqualsToken,
  AmpersandAmpersandEqualsToken,
  QuestionQuestionEqualsToken,
  CaretEqualsToken,
  Identifier,
  PrivateIdentifier,
  JSDocCommentTextToken,
  BreakKeyword,
  CaseKeyword,
  CatchKeyword,
  ClassKeyword,
  ConstKeyword,
  ContinueKeyword,
  DebuggerKeyword,
  DefaultKeyword,
  DeleteKeyword,
  DoKeyword,
  ElseKeyword,
  EnumKeyword,
  ExportKeyword,
  ExtendsKeyword,
  FalseKeyword,
  FinallyKeyword,
  ForKeyword,
  FunctionKeyword,
  IfKeyword,
  ImportKeyword,
  InKeyword,
  InstanceOfKeyword,
  NewKeyword,
  NullKeyword,
  ReturnKeyword,
  SuperKeyword,
  SwitchKeyword,
  ThisKeyword,
  ThrowKeyword,
  TrueKeyword,
  TryKeyword,
  TypeOfKeyword,
  VarKeyword,
  VoidKeyword,
  WhileKeyword,
  WithKeyword,
  ImplementsKeyword,
  InterfaceKeyword,
  LetKeyword,
  PackageKeyword,
  PrivateKeyword,
  ProtectedKeyword,
  PublicKeyword,
  StaticKeyword,
  YieldKeyword,
  AbstractKeyword,
  AccessorKeyword,
  AsKeyword,
  AssertsKeyword,
  AssertKeyword,
  AnyKeyword,
  AsyncKeyword,
  AwaitKeyword,
  BooleanKeyword,
  ConstructorKeyword,
  DeclareKeyword,
  GetKeyword,
  ImmediateKeyword,
  InferKeyword,
  IntrinsicKeyword,
  IsKeyword,
  KeyOfKeyword,
  ModuleKeyword,
  NamespaceKeyword,
  NeverKeyword,
  OutKeyword,
  ReadonlyKeyword,
  RequireKeyword,
  NumberKeyword,
  ObjectKeyword,
  SatisfiesKeyword,
  SetKeyword,
  StringKeyword,
  SymbolKeyword,
  TypeKeyword,
  UndefinedKeyword,
  UniqueKeyword,
  UnknownKeyword,
  UsingKeyword,
  FromKeyword,
  GlobalKeyword,
  BigIntKeyword,
  OverrideKeyword,
  OfKeyword,
  DeferKeyword,
  QualifiedName,
  ComputedPropertyName,
  TypeParameter,
  Parameter,
  Decorator,
  PropertySignature,
  PropertyDeclaration,
  MethodSignature,
  MethodDeclaration,
  ClassStaticBlockDeclaration,
  Constructor,
  GetAccessor,
  SetAccessor,
  CallSignature,
  ConstructSignature,
  IndexSignature,
  TypePredicate,
  TypeReference,
  FunctionType,
  ConstructorType,
  TypeQuery,
  TypeLiteral,
  ArrayType,
  TupleType,
  OptionalType,
  RestType,
  UnionType,
  IntersectionType,
  ConditionalType,
  InferType,
  ParenthesizedType,
  ThisType,
  TypeOperator,
  IndexedAccessType,
  MappedType,
  LiteralType,
  NamedTupleMember,
  TemplateLiteralType,
  TemplateLiteralTypeSpan,
  ImportType,
  ObjectBindingPattern,
  ArrayBindingPattern,
  BindingElement,
  ArrayLiteralExpression,
  ObjectLiteralExpression,
  PropertyAccessExpression,
  ElementAccessExpression,
  CallExpression,
  NewExpression,
  TaggedTemplateExpression,
  TypeAssertionExpression,
  ParenthesizedExpression,
  FunctionExpression,
  ArrowFunction,
  DeleteExpression,
  TypeOfExpression,
  VoidExpression,
  AwaitExpression,
  PrefixUnaryExpression,
  PostfixUnaryExpression,
  BinaryExpression,
  ConditionalExpression,
  TemplateExpression,
  YieldExpression,
  SpreadElement,
  ClassExpression,
  OmittedExpression,
  ExpressionWithTypeArguments,
  AsExpression,
  NonNullExpression,
  MetaProperty,
  SyntheticExpression,
  SatisfiesExpression,
  TemplateSpan,
  SemicolonClassElement,
  Block,
  EmptyStatement,
  VariableStatement,
  ExpressionStatement,
  IfStatement,
  DoStatement,
  WhileStatement,
  ForStatement,
  ForInStatement,
  ForOfStatement,
  ContinueStatement,
  BreakStatement,
  ReturnStatement,
  WithStatement,
  SwitchStatement,
  LabeledStatement,
  ThrowStatement,
  TryStatement,
  DebuggerStatement,
  VariableDeclaration,
  VariableDeclarationList,
  FunctionDeclaration,
  ClassDeclaration,
  InterfaceDeclaration,
  TypeAliasDeclaration,
  EnumDeclaration,
  ModuleDeclaration,
  ModuleBlock,
  CaseBlock,
  NamespaceExportDeclaration,
  ImportEqualsDeclaration,
  ImportDeclaration,
  ImportClause,
  NamespaceImport,
  NamedImports,
  ImportSpecifier,
  ExportAssignment,
  ExportDeclaration,
  NamedExports,
  NamespaceExport,
  ExportSpecifier,
  MissingDeclaration,
  ExternalModuleReference,
  JsxElement,
  JsxSelfClosingElement,
  JsxOpeningElement,
  JsxClosingElement,
  JsxFragment,
  JsxOpeningFragment,
  JsxClosingFragment,
  JsxAttribute,
  JsxAttributes,
  JsxSpreadAttribute,
  JsxExpression,
  JsxNamespacedName,
  CaseClause,
  DefaultClause,
  HeritageClause,
  CatchClause,
  ImportAttributes,
  ImportAttribute,
  PropertyAssignment,
  ShorthandPropertyAssignment,
  SpreadAssignment,
  EnumMember,
  SourceFile,
  JSDocTypeExpression,
  JSDocNameReference,
  JSDocAllType,
  JSDocNullableType,
  JSDocNonNullableType,
  JSDocOptionalType,
  JSDocVariadicType,
  JSDoc,
  JSDocText,
  JSDocTypeLiteral,
  JSDocSignature,
  JSDocLink,
  JSDocLinkCode,
  JSDocLinkPlain,
  JSDocUnknownTag,
  JSDocAugmentsTag,
  JSDocImplementsTag,
  JSDocDeprecatedTag,
  JSDocPublicTag,
  JSDocPrivateTag,
  JSDocProtectedTag,
  JSDocReadonlyTag,
  JSDocOverrideTag,
  JSDocCallbackTag,
  JSDocOverloadTag,
  JSDocParameterTag,
  JSDocReturnTag,
  JSDocThisTag,
  JSDocTypeTag,
  JSDocTemplateTag,
  JSDocTypedefTag,
  JSDocSeeTag,
  JSDocPropertyTag,
  JSDocThrowsTag,
  JSDocSatisfiesTag,
  JSDocImportTag,
  SyntaxList,
  JSTypeAliasDeclaration,
  JSImportDeclaration,
  NotEmittedStatement,
  PartiallyEmittedExpression,
  SyntheticReferenceExpression,
  NotEmittedTypeElement,
}

const KIND_ALL: Lasting<Kind[]> = [
  Kind.Unknown,
  Kind.EndOfFile,
  Kind.SingleLineCommentTrivia,
  Kind.MultiLineCommentTrivia,
  Kind.NewLineTrivia,
  Kind.WhitespaceTrivia,
  Kind.ConflictMarkerTrivia,
  Kind.NonTextFileMarkerTrivia,
  Kind.NumericLiteral,
  Kind.BigIntLiteral,
  Kind.StringLiteral,
  Kind.JsxText,
  Kind.JsxTextAllWhiteSpaces,
  Kind.RegularExpressionLiteral,
  Kind.NoSubstitutionTemplateLiteral,
  Kind.TemplateHead,
  Kind.TemplateMiddle,
  Kind.TemplateTail,
  Kind.OpenBraceToken,
  Kind.CloseBraceToken,
  Kind.OpenParenToken,
  Kind.CloseParenToken,
  Kind.OpenBracketToken,
  Kind.CloseBracketToken,
  Kind.DotToken,
  Kind.DotDotDotToken,
  Kind.SemicolonToken,
  Kind.CommaToken,
  Kind.QuestionDotToken,
  Kind.LessThanToken,
  Kind.LessThanSlashToken,
  Kind.GreaterThanToken,
  Kind.LessThanEqualsToken,
  Kind.GreaterThanEqualsToken,
  Kind.EqualsEqualsToken,
  Kind.ExclamationEqualsToken,
  Kind.EqualsEqualsEqualsToken,
  Kind.ExclamationEqualsEqualsToken,
  Kind.EqualsGreaterThanToken,
  Kind.PlusToken,
  Kind.MinusToken,
  Kind.AsteriskToken,
  Kind.AsteriskAsteriskToken,
  Kind.SlashToken,
  Kind.PercentToken,
  Kind.PlusPlusToken,
  Kind.MinusMinusToken,
  Kind.LessThanLessThanToken,
  Kind.GreaterThanGreaterThanToken,
  Kind.GreaterThanGreaterThanGreaterThanToken,
  Kind.AmpersandToken,
  Kind.BarToken,
  Kind.CaretToken,
  Kind.ExclamationToken,
  Kind.TildeToken,
  Kind.AmpersandAmpersandToken,
  Kind.BarBarToken,
  Kind.QuestionToken,
  Kind.ColonToken,
  Kind.AtToken,
  Kind.QuestionQuestionToken,
  Kind.BacktickToken,
  Kind.HashToken,
  Kind.EqualsToken,
  Kind.PlusEqualsToken,
  Kind.MinusEqualsToken,
  Kind.AsteriskEqualsToken,
  Kind.AsteriskAsteriskEqualsToken,
  Kind.SlashEqualsToken,
  Kind.PercentEqualsToken,
  Kind.LessThanLessThanEqualsToken,
  Kind.GreaterThanGreaterThanEqualsToken,
  Kind.GreaterThanGreaterThanGreaterThanEqualsToken,
  Kind.AmpersandEqualsToken,
  Kind.BarEqualsToken,
  Kind.BarBarEqualsToken,
  Kind.AmpersandAmpersandEqualsToken,
  Kind.QuestionQuestionEqualsToken,
  Kind.CaretEqualsToken,
  Kind.Identifier,
  Kind.PrivateIdentifier,
  Kind.JSDocCommentTextToken,
  Kind.BreakKeyword,
  Kind.CaseKeyword,
  Kind.CatchKeyword,
  Kind.ClassKeyword,
  Kind.ConstKeyword,
  Kind.ContinueKeyword,
  Kind.DebuggerKeyword,
  Kind.DefaultKeyword,
  Kind.DeleteKeyword,
  Kind.DoKeyword,
  Kind.ElseKeyword,
  Kind.EnumKeyword,
  Kind.ExportKeyword,
  Kind.ExtendsKeyword,
  Kind.FalseKeyword,
  Kind.FinallyKeyword,
  Kind.ForKeyword,
  Kind.FunctionKeyword,
  Kind.IfKeyword,
  Kind.ImportKeyword,
  Kind.InKeyword,
  Kind.InstanceOfKeyword,
  Kind.NewKeyword,
  Kind.NullKeyword,
  Kind.ReturnKeyword,
  Kind.SuperKeyword,
  Kind.SwitchKeyword,
  Kind.ThisKeyword,
  Kind.ThrowKeyword,
  Kind.TrueKeyword,
  Kind.TryKeyword,
  Kind.TypeOfKeyword,
  Kind.VarKeyword,
  Kind.VoidKeyword,
  Kind.WhileKeyword,
  Kind.WithKeyword,
  Kind.ImplementsKeyword,
  Kind.InterfaceKeyword,
  Kind.LetKeyword,
  Kind.PackageKeyword,
  Kind.PrivateKeyword,
  Kind.ProtectedKeyword,
  Kind.PublicKeyword,
  Kind.StaticKeyword,
  Kind.YieldKeyword,
  Kind.AbstractKeyword,
  Kind.AccessorKeyword,
  Kind.AsKeyword,
  Kind.AssertsKeyword,
  Kind.AssertKeyword,
  Kind.AnyKeyword,
  Kind.AsyncKeyword,
  Kind.AwaitKeyword,
  Kind.BooleanKeyword,
  Kind.ConstructorKeyword,
  Kind.DeclareKeyword,
  Kind.GetKeyword,
  Kind.ImmediateKeyword,
  Kind.InferKeyword,
  Kind.IntrinsicKeyword,
  Kind.IsKeyword,
  Kind.KeyOfKeyword,
  Kind.ModuleKeyword,
  Kind.NamespaceKeyword,
  Kind.NeverKeyword,
  Kind.OutKeyword,
  Kind.ReadonlyKeyword,
  Kind.RequireKeyword,
  Kind.NumberKeyword,
  Kind.ObjectKeyword,
  Kind.SatisfiesKeyword,
  Kind.SetKeyword,
  Kind.StringKeyword,
  Kind.SymbolKeyword,
  Kind.TypeKeyword,
  Kind.UndefinedKeyword,
  Kind.UniqueKeyword,
  Kind.UnknownKeyword,
  Kind.UsingKeyword,
  Kind.FromKeyword,
  Kind.GlobalKeyword,
  Kind.BigIntKeyword,
  Kind.OverrideKeyword,
  Kind.OfKeyword,
  Kind.DeferKeyword,
  Kind.QualifiedName,
  Kind.ComputedPropertyName,
  Kind.TypeParameter,
  Kind.Parameter,
  Kind.Decorator,
  Kind.PropertySignature,
  Kind.PropertyDeclaration,
  Kind.MethodSignature,
  Kind.MethodDeclaration,
  Kind.ClassStaticBlockDeclaration,
  Kind.Constructor,
  Kind.GetAccessor,
  Kind.SetAccessor,
  Kind.CallSignature,
  Kind.ConstructSignature,
  Kind.IndexSignature,
  Kind.TypePredicate,
  Kind.TypeReference,
  Kind.FunctionType,
  Kind.ConstructorType,
  Kind.TypeQuery,
  Kind.TypeLiteral,
  Kind.ArrayType,
  Kind.TupleType,
  Kind.OptionalType,
  Kind.RestType,
  Kind.UnionType,
  Kind.IntersectionType,
  Kind.ConditionalType,
  Kind.InferType,
  Kind.ParenthesizedType,
  Kind.ThisType,
  Kind.TypeOperator,
  Kind.IndexedAccessType,
  Kind.MappedType,
  Kind.LiteralType,
  Kind.NamedTupleMember,
  Kind.TemplateLiteralType,
  Kind.TemplateLiteralTypeSpan,
  Kind.ImportType,
  Kind.ObjectBindingPattern,
  Kind.ArrayBindingPattern,
  Kind.BindingElement,
  Kind.ArrayLiteralExpression,
  Kind.ObjectLiteralExpression,
  Kind.PropertyAccessExpression,
  Kind.ElementAccessExpression,
  Kind.CallExpression,
  Kind.NewExpression,
  Kind.TaggedTemplateExpression,
  Kind.TypeAssertionExpression,
  Kind.ParenthesizedExpression,
  Kind.FunctionExpression,
  Kind.ArrowFunction,
  Kind.DeleteExpression,
  Kind.TypeOfExpression,
  Kind.VoidExpression,
  Kind.AwaitExpression,
  Kind.PrefixUnaryExpression,
  Kind.PostfixUnaryExpression,
  Kind.BinaryExpression,
  Kind.ConditionalExpression,
  Kind.TemplateExpression,
  Kind.YieldExpression,
  Kind.SpreadElement,
  Kind.ClassExpression,
  Kind.OmittedExpression,
  Kind.ExpressionWithTypeArguments,
  Kind.AsExpression,
  Kind.NonNullExpression,
  Kind.MetaProperty,
  Kind.SyntheticExpression,
  Kind.SatisfiesExpression,
  Kind.TemplateSpan,
  Kind.SemicolonClassElement,
  Kind.Block,
  Kind.EmptyStatement,
  Kind.VariableStatement,
  Kind.ExpressionStatement,
  Kind.IfStatement,
  Kind.DoStatement,
  Kind.WhileStatement,
  Kind.ForStatement,
  Kind.ForInStatement,
  Kind.ForOfStatement,
  Kind.ContinueStatement,
  Kind.BreakStatement,
  Kind.ReturnStatement,
  Kind.WithStatement,
  Kind.SwitchStatement,
  Kind.LabeledStatement,
  Kind.ThrowStatement,
  Kind.TryStatement,
  Kind.DebuggerStatement,
  Kind.VariableDeclaration,
  Kind.VariableDeclarationList,
  Kind.FunctionDeclaration,
  Kind.ClassDeclaration,
  Kind.InterfaceDeclaration,
  Kind.TypeAliasDeclaration,
  Kind.EnumDeclaration,
  Kind.ModuleDeclaration,
  Kind.ModuleBlock,
  Kind.CaseBlock,
  Kind.NamespaceExportDeclaration,
  Kind.ImportEqualsDeclaration,
  Kind.ImportDeclaration,
  Kind.ImportClause,
  Kind.NamespaceImport,
  Kind.NamedImports,
  Kind.ImportSpecifier,
  Kind.ExportAssignment,
  Kind.ExportDeclaration,
  Kind.NamedExports,
  Kind.NamespaceExport,
  Kind.ExportSpecifier,
  Kind.MissingDeclaration,
  Kind.ExternalModuleReference,
  Kind.JsxElement,
  Kind.JsxSelfClosingElement,
  Kind.JsxOpeningElement,
  Kind.JsxClosingElement,
  Kind.JsxFragment,
  Kind.JsxOpeningFragment,
  Kind.JsxClosingFragment,
  Kind.JsxAttribute,
  Kind.JsxAttributes,
  Kind.JsxSpreadAttribute,
  Kind.JsxExpression,
  Kind.JsxNamespacedName,
  Kind.CaseClause,
  Kind.DefaultClause,
  Kind.HeritageClause,
  Kind.CatchClause,
  Kind.ImportAttributes,
  Kind.ImportAttribute,
  Kind.PropertyAssignment,
  Kind.ShorthandPropertyAssignment,
  Kind.SpreadAssignment,
  Kind.EnumMember,
  Kind.SourceFile,
  Kind.JSDocTypeExpression,
  Kind.JSDocNameReference,
  Kind.JSDocAllType,
  Kind.JSDocNullableType,
  Kind.JSDocNonNullableType,
  Kind.JSDocOptionalType,
  Kind.JSDocVariadicType,
  Kind.JSDoc,
  Kind.JSDocText,
  Kind.JSDocTypeLiteral,
  Kind.JSDocSignature,
  Kind.JSDocLink,
  Kind.JSDocLinkCode,
  Kind.JSDocLinkPlain,
  Kind.JSDocUnknownTag,
  Kind.JSDocAugmentsTag,
  Kind.JSDocImplementsTag,
  Kind.JSDocDeprecatedTag,
  Kind.JSDocPublicTag,
  Kind.JSDocPrivateTag,
  Kind.JSDocProtectedTag,
  Kind.JSDocReadonlyTag,
  Kind.JSDocOverrideTag,
  Kind.JSDocCallbackTag,
  Kind.JSDocOverloadTag,
  Kind.JSDocParameterTag,
  Kind.JSDocReturnTag,
  Kind.JSDocThisTag,
  Kind.JSDocTypeTag,
  Kind.JSDocTemplateTag,
  Kind.JSDocTypedefTag,
  Kind.JSDocSeeTag,
  Kind.JSDocPropertyTag,
  Kind.JSDocThrowsTag,
  Kind.JSDocSatisfiesTag,
  Kind.JSDocImportTag,
  Kind.SyntaxList,
  Kind.JSTypeAliasDeclaration,
  Kind.JSImportDeclaration,
  Kind.NotEmittedStatement,
  Kind.PartiallyEmittedExpression,
  Kind.SyntheticReferenceExpression,
  Kind.NotEmittedTypeElement,
];

/** `IsFunctionLikeDeclaration` */
export function kindIsFunctionLikeDeclaration(self: Kind): boolean {
  "use inline";
  switch (self) {
    case Kind.FunctionDeclaration:
    case Kind.MethodDeclaration:
    case Kind.Constructor:
    case Kind.GetAccessor:
    case Kind.SetAccessor:
    case Kind.FunctionExpression:
    case Kind.ArrowFunction:
      return true;
    default:
      return false;
  }
}

/** `IsIterationStatement(node, false)` */
export function kindIsIterationStatement(self: Kind): boolean {
  "use inline";
  switch (self) {
    case Kind.ForStatement:
    case Kind.ForInStatement:
    case Kind.ForOfStatement:
    case Kind.DoStatement:
    case Kind.WhileStatement:
      return true;
    default:
      return false;
  }
}

/** `IsFunctionLikeKind` */
export function kindIsFunctionLike(self: Kind): boolean {
  let functionLikeDeclaration = kindIsFunctionLikeDeclaration(self);
  if (!functionLikeDeclaration) {
    switch (self) {
      case Kind.MethodSignature:
      case Kind.CallSignature:
      case Kind.JSDocSignature:
      case Kind.ConstructSignature:
      case Kind.IndexSignature:
      case Kind.FunctionType:
      case Kind.ConstructorType:
        functionLikeDeclaration = true;
        break;
      default:
        functionLikeDeclaration = false;
    }
  }
  return functionLikeDeclaration;
}

/** `IsTypeNodeKind` */
export function kindIsTypeNode(self: Kind): boolean {
  let holds = isInTypeNodeRange(self);
  if (!holds) {
    switch (self) {
      case Kind.AnyKeyword:
      case Kind.UnknownKeyword:
      case Kind.NumberKeyword:
      case Kind.BigIntKeyword:
      case Kind.ObjectKeyword:
      case Kind.BooleanKeyword:
      case Kind.StringKeyword:
      case Kind.SymbolKeyword:
      case Kind.VoidKeyword:
      case Kind.UndefinedKeyword:
      case Kind.NeverKeyword:
      case Kind.IntrinsicKeyword:
      case Kind.ExpressionWithTypeArguments:
      case Kind.JSDocAllType:
      case Kind.JSDocNullableType:
      case Kind.JSDocNonNullableType:
      case Kind.JSDocOptionalType:
      case Kind.JSDocVariadicType:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

/** `IsDeclarationNode`: the kinds whose nodes have a `DeclarationBase`. */
function kindIsDeclaration(self: Kind): boolean {
  let holds: boolean = kindIsFunctionLike(self) || kindIsClassLike(self);
  if (!holds) {
    switch (self) {
      case Kind.VariableDeclaration:
      case Kind.Parameter:
      case Kind.BindingElement:
      case Kind.MissingDeclaration:
      case Kind.InterfaceDeclaration:
      case Kind.TypeAliasDeclaration:
      case Kind.JSTypeAliasDeclaration:
      case Kind.EnumDeclaration:
      case Kind.ImportDeclaration:
      case Kind.JSImportDeclaration:
      case Kind.NamespaceImport:
      case Kind.ExportAssignment:
      case Kind.NamespaceExportDeclaration:
      case Kind.NamespaceExport:
      case Kind.ExportSpecifier:
      case Kind.SemicolonClassElement:
      case Kind.ClassStaticBlockDeclaration:
      case Kind.NoSubstitutionTemplateLiteral:
      case Kind.BinaryExpression:
      case Kind.CallExpression:
      case Kind.ObjectLiteralExpression:
      case Kind.SpreadAssignment:
      case Kind.MappedType:
      case Kind.TypeLiteral:
      case Kind.NamedTupleMember:
      case Kind.JsxAttributes:
      case Kind.JsxAttribute:
      case Kind.ModuleDeclaration:
      case Kind.ImportEqualsDeclaration:
      case Kind.ExportDeclaration:
      case Kind.ImportClause:
      case Kind.ImportSpecifier:
      case Kind.TypeParameter:
      case Kind.JSDocTypeLiteral:
      case Kind.SourceFile:
      case Kind.EnumMember:
      case Kind.PropertySignature:
      case Kind.PropertyDeclaration:
      case Kind.PropertyAssignment:
      case Kind.ShorthandPropertyAssignment:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

/** `IsClassLike` */
export function kindIsClassLike(self: Kind): boolean {
  "use inline";
  if (self === Kind.ClassDeclaration || self === Kind.ClassExpression) return true;
  return false;
}

function nodeCmp(self: Node, other: Node): int {
  return orderOf(self, other);
}

/** `*ast.Node`, within one file. */
export type Node = u32;

/** The number of bits of a handle that select the HIR node. The remaining bits select the part of it. */
const ROW_BITS: u32 = 26;

/** A node that is derived from the HIR node it belongs to. */
export const enum Part {
  /** `node.Name()` for a node whose name isn't a pattern. For an `ImportDeclaration`: the name of its `ImportClause`. */
  Name = 1,
  /** `node.PropertyName()` */
  PropertyName,
  /** `node.Label()` */
  Label,
  /** The `Block` of a function-like, the `ModuleBlock`, the `CaseBlock`. */
  Body,
  CatchClause,
  /** The `HeritageClause` with the `extends` keyword. */
  Extends,
  /** The `HeritageClause` with the `implements` keyword. */
  Implements,
  /** The `ExpressionWithTypeArguments` a class extends: `GetExtendsHeritageClauseElement`. */
  Base,
  /** The `VariableDeclarationList`. In the head of a `for`, the statement it belongs to isn't a tsgo node. */
  DeclarationList,
  ImportClause,
  /** `NamespaceImport`, `NamedImports` */
  NamedBindings,
  /** `NamespaceExport`, `NamedExports` */
  ExportClause,
  /** The name of a `NamespaceImport` or a `NamespaceExport`. */
  BindingsName,
  /** `ExternalModuleReference` */
  ModuleReference,
  /** `JsxOpeningElement`, `JsxOpeningFragment` */
  Opening,
  /** `JsxClosingElement`, `JsxClosingFragment` */
  Closing,
  /** `JsxAttributes` */
  Attributes,
  /** The `TemplateSpan` around a substitution. It belongs to the HIR node of the expression. */
  Span,
  /** The literal in the brackets of `["a"]` and `[0]`. */
  NameLiteral,
  /** `Namespace` of a `JsxNamespacedName`. It belongs to the HIR node of the tag name, or of the attribute. */
  Namespace,
  /**
   * The `QualifiedName` that ends with a name, which is a `PropertyAccessExpression` in a heritage clause. It
   * belongs to the HIR node of that name.
   */
  Qualified,
  /** The literal of a `LiteralType`; the `SymbolKeyword` of `unique symbol`. */
  Literal,
  /** The numeric literal in the `-1` of a `LiteralType`. */
  Operand,
  /** `TemplateHead` */
  Head,
  /** `TemplateMiddle`, `TemplateTail`. It belongs to the HIR node of the preceding substitution. */
  Tail,
  /** The `TypeReference` for `const` in `x as const` and `<const>x`. */
  ConstType,
  /** The `JsxExpression` around an expression. It belongs to the HIR node of the expression. */
  JsxExpression,
  /** `node.ModuleSpecifier()` that is a string. */
  Specifier,
  /**
   * The `ImportKeyword` that's called in `import("m")`, the `AssertsKeyword` of a type predicate, or the
   * `AwaitKeyword` of `for await`.
   */
  Keyword,
  /** `Name()` of a `JsxNamespacedName`. */
  LocalName,
}

/** Returns `null` for a HIR node. */
export function nodePart_205(self: Node): Part | null {
  switch (self >>> ROW_BITS) {
    case 1:
      return Part.Name;
    case 2:
      return Part.PropertyName;
    case 3:
      return Part.Label;
    case 4:
      return Part.Body;
    case 5:
      return Part.CatchClause;
    case 6:
      return Part.Extends;
    case 7:
      return Part.Implements;
    case 8:
      return Part.Base;
    case 9:
      return Part.DeclarationList;
    case 10:
      return Part.ImportClause;
    case 11:
      return Part.NamedBindings;
    case 12:
      return Part.ExportClause;
    case 13:
      return Part.BindingsName;
    case 14:
      return Part.ModuleReference;
    case 15:
      return Part.Opening;
    case 16:
      return Part.Closing;
    case 17:
      return Part.Attributes;
    case 18:
      return Part.Span;
    case 19:
      return Part.NameLiteral;
    case 20:
      return Part.Namespace;
    case 21:
      return Part.Qualified;
    case 22:
      return Part.Literal;
    case 23:
      return Part.Operand;
    case 24:
      return Part.Head;
    case 25:
      return Part.Tail;
    case 26:
      return Part.ConstType;
    case 27:
      return Part.JsxExpression;
    case 28:
      return Part.Specifier;
    case 29:
      return Part.Keyword;
    case 30:
      return Part.LocalName;
    default:
      return null;
  }
}

export const NODE_NONE: Node = 0xffffffff;

/** The `SourceFile`. */
export const NODE_FILE: Node = 0;

export function nodeIsNone(self: Node): boolean {
  return self === 0xffffffff;
}

export function nodeIsSome(self: Node): boolean {
  return self !== 0xffffffff;
}

/** Returns the HIR node that this is, or is a part of. */
export function nodeRow(self: Node): Node {
  "use inline";
  return self & ((1 << ROW_BITS) - 1);
}

/** Returns the given part of this HIR node. */
export function nodeWith(self: Node, part: Part): Node {
  "use inline";
  if (nodeIsNone(self)) return NODE_NONE;
  return (nodeRow(self) | (part << ROW_BITS)) >>> 0;
}

/** What a `Node` refers to. */
export const enum NodeDataKind {
  /** `nil` */
  None,
  File,
  Expr,
  Stmt,
  Type,
  Pat,
  PatProp,
  PatElem,
  Param,
  TypeParam,
  Member,
  Prop,
  VarDecl,
  Case,
  EnumMember,
  ImportSpec,
  ExportSpec,
  TupleElem,
  Modifier,
  Name,
  Paren,
  /** The given part of the given HIR node. */
  Part,
}
export type NodeData =
  | { readonly kind: NodeDataKind.None }
  | { readonly kind: NodeDataKind.File }
  | { readonly kind: NodeDataKind.Expr; readonly value: ExprId }
  | { readonly kind: NodeDataKind.Stmt; readonly value: StmtId }
  | { readonly kind: NodeDataKind.Type; readonly value: TypeNodeId }
  | { readonly kind: NodeDataKind.Pat; readonly value: PatId }
  | { readonly kind: NodeDataKind.PatProp; readonly value: PatPropId }
  | { readonly kind: NodeDataKind.PatElem; readonly value: PatElemId }
  | { readonly kind: NodeDataKind.Param; readonly value: ParamId }
  | { readonly kind: NodeDataKind.TypeParam; readonly value: TypeParamId }
  | { readonly kind: NodeDataKind.Member; readonly value: MemberId }
  | { readonly kind: NodeDataKind.Prop; readonly value: PropId }
  | { readonly kind: NodeDataKind.VarDecl; readonly value: VarDeclId }
  | { readonly kind: NodeDataKind.Case; readonly value: CaseId }
  | { readonly kind: NodeDataKind.EnumMember; readonly value: EnumMemberId }
  | { readonly kind: NodeDataKind.ImportSpec; readonly value: ImportSpecId }
  | { readonly kind: NodeDataKind.ExportSpec; readonly value: ExportSpecId }
  | { readonly kind: NodeDataKind.TupleElem; readonly value: TupleElemId }
  | { readonly kind: NodeDataKind.Modifier; readonly value: ModifierId }
  | { readonly kind: NodeDataKind.Name; readonly value: NameId }
  | { readonly kind: NodeDataKind.Paren; readonly value: ParenId }
  | { readonly kind: NodeDataKind.Part; readonly first: Part; readonly second: Node };

/** The number of vectors that hold nodes. */
const VECTORS: usize = 19;

function caseIdRow(self: CaseId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (caseIdIsNone(self)) return NODE_NONE;
  return (file.bases[11] + self) >>> 0;
}

function enumMemberIdRow(self: EnumMemberId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (enumMemberIdIsNone(self)) return NODE_NONE;
  return (file.bases[12] + self) >>> 0;
}

function exportSpecIdRow(self: ExportSpecId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (exportSpecIdIsNone(self)) return NODE_NONE;
  return (file.bases[14] + self) >>> 0;
}

function exprIdRow(self: ExprId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (exprIdIsNone(self)) return NODE_NONE;
  return (file.bases[0] + self) >>> 0;
}

function importSpecIdRow(self: ImportSpecId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (importSpecIdIsNone(self)) return NODE_NONE;
  return (file.bases[13] + self) >>> 0;
}

function memberIdRow(self: MemberId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (memberIdIsNone(self)) return NODE_NONE;
  return (file.bases[8] + self) >>> 0;
}

function modifierIdRow(self: ModifierId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (modifierIdIsNone(self)) return NODE_NONE;
  return (file.bases[16] + self) >>> 0;
}

export function nameIdRow(self: NameId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (nameIdIsNone(self)) return NODE_NONE;
  return (file.bases[17] + self) >>> 0;
}

function paramIdRow(self: ParamId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (paramIdIsNone(self)) return NODE_NONE;
  return (file.bases[6] + self) >>> 0;
}

function parenIdRow(self: ParenId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (parenIdIsNone(self)) return NODE_NONE;
  return (file.bases[18] + self) >>> 0;
}

function patElemIdRow(self: PatElemId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (patElemIdIsNone(self)) return NODE_NONE;
  return (file.bases[5] + self) >>> 0;
}

function patIdRow(self: PatId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (patIdIsNone(self)) return NODE_NONE;
  return (file.bases[3] + self) >>> 0;
}

function patPropIdRow(self: PatPropId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (patPropIdIsNone(self)) return NODE_NONE;
  return (file.bases[4] + self) >>> 0;
}

function propIdRow(self: PropId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (propIdIsNone(self)) return NODE_NONE;
  return (file.bases[9] + self) >>> 0;
}

function stmtIdRow(self: StmtId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (stmtIdIsNone(self)) return NODE_NONE;
  return (file.bases[1] + self) >>> 0;
}

function tupleElemIdRow(self: TupleElemId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (tupleElemIdIsNone(self)) return NODE_NONE;
  return (file.bases[15] + self) >>> 0;
}

function typeNodeIdRow(self: TypeNodeId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (typeNodeIdIsNone(self)) return NODE_NONE;
  return (file.bases[2] + self) >>> 0;
}

function typeParamIdRow(self: TypeParamId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (typeParamIdIsNone(self)) return NODE_NONE;
  return (file.bases[7] + self) >>> 0;
}

function varDeclIdRow(self: VarDeclId, file: Pinned<FileInInArena>): Node {
  "use inline";
  if (varDeclIdIsNone(self)) return NODE_NONE;
  return (file.bases[10] + self) >>> 0;
}

/** `node.Parent` for every node of a file. */
export class Parents {
  constructor(
    /** Indexed by HIR node, so a lookup is one load. */
    readonly rows: Lasting<Node[]>,
    /**
     * The parents of the `TemplateSpan` and the `JsxExpression` around an expression and of the `QualifiedName` that
     * ends with a name. Those wrappers are themselves the entry in `rows` for that expression or name. Sorted.
     */
    readonly wrapperParents: Lasting<[Node, Node][]>,
  ) {}
}

/** The node of every function and of every class of a file. */
export class Owners implements Value {
  constructor(
    readonly fns: Lasting<Node[]>,
    readonly classes: Lasting<Node[]>,
  ) {}
}

/** Returns the node that represents it in its parent. For an expression, that includes its enclosing parentheses. */
function toChild<Self>(self: Self, file: Pinned<FileInInArena>, toNode: (caseId: Self, file: Pinned<FileInInArena>) => Node): Node {
  return toNode(self, file);
}

function toNodeInline<Self>(self: Self, file: Pinned<FileInInArena>, toNode: (caseId: Self, file: Pinned<FileInInArena>) => Node): Node {
  return toNode(self, file);
}

export function caseIdToNode(self: CaseId, file: Pinned<FileInInArena>): Node {
  return caseIdRow(self, file);
}

export function enumMemberIdToNode(self: EnumMemberId, file: Pinned<FileInInArena>): Node {
  return enumMemberIdRow(self, file);
}

export function exportSpecIdToNode(self: ExportSpecId, file: Pinned<FileInInArena>): Node {
  return exportSpecIdRow(self, file);
}

export function importSpecIdToNode(self: ImportSpecId, file: Pinned<FileInInArena>): Node {
  return importSpecIdRow(self, file);
}

export function memberIdToNode(self: MemberId, file: Pinned<FileInInArena>): Node {
  return memberIdRow(self, file);
}

export function modifierIdToNode(self: ModifierId, file: Pinned<FileInInArena>): Node {
  return modifierIdRow(self, file);
}

export function nameIdToNode(self: NameId, file: Pinned<FileInInArena>): Node {
  return nameIdRow(self, file);
}

export function paramIdToNode(self: ParamId, file: Pinned<FileInInArena>): Node {
  return paramIdRow(self, file);
}

export function patElemIdToNode(self: PatElemId, file: Pinned<FileInInArena>): Node {
  return patElemIdRow(self, file);
}

export function patIdToNode(self: PatId, file: Pinned<FileInInArena>): Node {
  return patIdRow(self, file);
}

export function patPropIdToNode(self: PatPropId, file: Pinned<FileInInArena>): Node {
  return patPropIdRow(self, file);
}

export function propIdToNode(self: PropId, file: Pinned<FileInInArena>): Node {
  return propIdRow(self, file);
}

export function stmtIdToNode(self: StmtId, file: Pinned<FileInInArena>): Node {
  return stmtIdRow(self, file);
}

export function typeNodeIdToNode(self: TypeNodeId, file: Pinned<FileInInArena>): Node {
  return typeNodeIdRow(self, file);
}

export function typeParamIdToNode(self: TypeParamId, file: Pinned<FileInInArena>): Node {
  return typeParamIdRow(self, file);
}

export function varDeclIdToNode(self: VarDeclId, file: Pinned<FileInInArena>): Node {
  return varDeclIdRow(self, file);
}

/** An element without a name, `?` or `...` is represented by its type. */
export function tupleElemIdToNode(self: TupleElemId, file: Pinned<FileInInArena>): Node {
  const list = file.tupleElems;
  const all: Lasting<TupleElem[]> = list !== null ? list.all() : [];
  if (self < all.length) {
    const element = all[self];
    if (atomIsNone(element.name) && !element.optional && !element.rest) return typeNodeIdRow(element.ty, file);
  }
  if (self < all.length) return tupleElemIdRow(self, file);
  return NODE_NONE;
}

export function nodeToNode(self: Node, given: Pinned<FileInInArena>): Node {
  return self;
}

export function exprIdToNode(self: ExprId, file: Pinned<FileInInArena>): Node {
  return exprIdToNodeInline(self, file);
}

function exprIdToNodeInline(self: ExprId, file: Pinned<FileInInArena>): Node {
  "use inline";
  const exprKind = self < file.exprs.length ? file.exprs[self].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Fn) return nodeOfFunction(file, exprKind.value);
  if (exprKind !== null) return exprIdRow(self, file);
  return NODE_NONE;
}

function exprIdToChild(self: ExprId, file: Pinned<FileInInArena>): Node {
  // The outermost parentheses around it come last.
  const after = partitionPoint(file.parens, 0, file.parens.length, p => p[0] <= self);
  if (after >= 1) {
    const last = after - 1;
    if (file.parens[last][0] === self) return parenIdRow(last >>> 0, file);
  }
  return exprIdToNode(self, file);
}

export function fnIdToNode(self: FnId, file: Pinned<FileInInArena>): Node {
  "use inline";
  const all = file.owners().fns;
  const function_ = self < all.length ? all[self] : null;
  return function_ ?? NODE_NONE;
}

function nodeOfFunction(file: Pinned<FileInInArena>, f: FnId): Node {
  "use noinline";
  return fnIdToNode(f, file);
}

export function classIdToNode(self: ClassId, file: Pinned<FileInInArena>): Node {
  "use inline";
  const all = file.owners().classes;
  const class_ = self < all.length ? all[self] : null;
  return class_ ?? NODE_NONE;
}

export function aliasIdToNode(self: AliasId, file: Pinned<FileInInArena>): Node {
  "use inline";
  return self < file.aliases.length ? stmtIdRow(file.aliases[self].stmt, file) : NODE_NONE;
}

export function enumIdToNode(self: EnumId, file: Pinned<FileInInArena>): Node {
  "use inline";
  const list = file.enums;
  const all: Lasting<Enum[]> = list !== null ? list.all() : [];
  return self < all.length ? stmtIdRow(all[self].stmt, file) : NODE_NONE;
}

function importEqualsIdToNode(self: ImportEqualsId, file: Pinned<FileInInArena>): Node {
  "use inline";
  const list = file.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  return self < all.length ? stmtIdRow(all[self].stmt, file) : NODE_NONE;
}

function importIdToNode(self: ImportId, file: Pinned<FileInInArena>): Node {
  "use inline";
  return self < file.imports.length ? stmtIdRow(file.imports[self].stmt, file) : NODE_NONE;
}

export function interfaceIdToNode(self: InterfaceId, file: Pinned<FileInInArena>): Node {
  "use inline";
  return self < file.interfaces.length ? stmtIdRow(file.interfaces[self].stmt, file) : NODE_NONE;
}

export function moduleIdToNode(self: ModuleId, file: Pinned<FileInInArena>): Node {
  "use inline";
  const list = file.modules;
  const all: Lasting<Module[]> = list !== null ? list.all() : [];
  return self < all.length ? stmtIdRow(all[self].stmt, file) : NODE_NONE;
}

/** One of `symbol.Declarations`. */
export function declToNode(self: Decl, file: Pinned<FileInInArena>): Node {
  let name: PatId;
  switch (self.kind) {
    case DeclKind.Var:
      name = self.value;
      break;
    case DeclKind.Param:
      name = self.value;
      break;
    case DeclKind.Require:
      name = self.value;
      break;
    case DeclKind.Fn: {
      const f = self.value;
      return file.node<FnId>(f, fnIdToNode);
    }
    case DeclKind.Class: {
      const c = self.value;
      return file.node<ClassId>(c, classIdToNode);
    }
    case DeclKind.Interface: {
      const i = self.value;
      return file.node<InterfaceId>(i, interfaceIdToNode);
    }
    case DeclKind.Alias: {
      const a = self.value;
      return file.node<AliasId>(a, aliasIdToNode);
    }
    case DeclKind.Enum: {
      const e = self.value;
      return file.node<EnumId>(e, enumIdToNode);
    }
    case DeclKind.EnumMember: {
      const m = self.value;
      return file.node<EnumMemberId>(m, enumMemberIdToNode);
    }
    case DeclKind.Module: {
      const m = self.value;
      return file.node<ModuleId>(m, moduleIdToNode);
    }
    case DeclKind.TypeParam: {
      const p = self.value;
      return file.node<TypeParamId>(p, typeParamIdToNode);
    }
    case DeclKind.ImportDefault: {
      const i = self.value;
      return nodeWith(file.node<ImportId>(i, importIdToNode), Part.ImportClause);
    }
    case DeclKind.ImportNamespace: {
      const i = self.value;
      return nodeWith(file.node<ImportId>(i, importIdToNode), Part.NamedBindings);
    }
    case DeclKind.ImportSpec: {
      const s = self.value;
      return file.node<ImportSpecId>(s, importSpecIdToNode);
    }
    case DeclKind.ImportEquals: {
      const i = self.value;
      return file.node<ImportEqualsId>(i, importEqualsIdToNode);
    }
    case DeclKind.ExportSpec: {
      const s = self.value;
      return file.node<ExportSpecId>(s, exportSpecIdToNode);
    }
    case DeclKind.ExportStarAs: {
      const s = self.value;
      return nodeWith(file.node<StmtId>(s, stmtIdToNode), Part.ExportClause);
    }
    case DeclKind.ExportExpr: {
      const s = self.value;
      return file.node<StmtId>(s, stmtIdToNode);
    }
    case DeclKind.UmdGlobal: {
      const s = self.value;
      return file.node<StmtId>(s, stmtIdToNode);
    }
    case DeclKind.File:
    case DeclKind.CommonJsVariable:
      return NODE_FILE;
    case DeclKind.ModuleExports: {
      const e = self.value;
      return file.node<ExprId>(e, exprIdToNode);
    }
    case DeclKind.ExportsProperty: {
      const e = self.value;
      return file.node<ExprId>(e, exprIdToNode);
    }
    case DeclKind.Expando: {
      const e = self.value;
      return file.node<ExprId>(e, exprIdToNode);
    }
    case DeclKind.ObjectLiteral: {
      const e = self.value;
      return file.node<ExprId>(e, exprIdToNode);
    }
    case DeclKind.ThisProperty: {
      const e = self.value;
      return file.node<ExprId>(e, exprIdToNode);
    }
    case DeclKind.Member: {
      const m = self.value;
      return file.node<MemberId>(m, memberIdToNode);
    }
    case DeclKind.ParameterProperty: {
      const p = self.value;
      return file.node<ParamId>(p, paramIdToNode);
    }
    case DeclKind.Property: {
      const p = self.value;
      return file.node<PropId>(p, propIdToNode);
    }
    case DeclKind.TypeLiteral: {
      const t = self.value;
      return file.node<TypeNodeId>(t, typeNodeIdToNode);
    }
  }
  // The `VariableDeclaration`, `Parameter` or `BindingElement` it is the name of.
  return file.parent(file.node<PatId>(name, patIdToNode));
}

/**
 * Returns the node that directly contains an expression or statement whose `Parent` this is. For callers that
 * still have a `Parent`.
 */
export function parentToNode(self: Parent, file: Pinned<FileInInArena>): Node {
  let p: PropId;
  switch (self.kind) {
    case ParentKind.None:
      return NODE_NONE;
    case ParentKind.Expr: {
      const e = self.value;
      return file.node<ExprId>(e, exprIdToNode);
    }
    case ParentKind.Stmt: {
      const s = self.value;
      return file.node<StmtId>(s, stmtIdToNode);
    }
    case ParentKind.VarInit: {
      const d = self.value;
      return file.node<VarDeclId>(d, varDeclIdToNode);
    }
    case ParentKind.ParamDefault: {
      const p = self.value;
      return file.node<ParamId>(p, paramIdToNode);
    }
    case ParentKind.ParamDecorator: {
      const p = self.value;
      return file.node<ParamId>(p, paramIdToNode);
    }
    case ParentKind.PatPropDefault: {
      const p = self.value;
      return file.node<PatPropId>(p, patPropIdToNode);
    }
    case ParentKind.PatElemDefault: {
      const e = self.value;
      return file.node<PatElemId>(e, patElemIdToNode);
    }
    case ParentKind.Prop: {
      const p = self.value;
      return file.node<PropId>(p, propIdToNode);
    }
    case ParentKind.PropKey:
      p = self.value;
      break;
    case ParentKind.MethodKey:
      p = self.value;
      break;
    case ParentKind.PatKey: {
      const p = self.value;
      return nodeWith(file.node<PatPropId>(p, patPropIdToNode), Part.PropertyName);
    }
    case ParentKind.MemberKey: {
      const m = self.value;
      return nodeWith(file.node<MemberId>(m, memberIdToNode), Part.Name);
    }
    case ParentKind.MemberInit: {
      const m = self.value;
      return file.node<MemberId>(m, memberIdToNode);
    }
    case ParentKind.MemberDecorator: {
      const m = self.value;
      return file.node<MemberId>(m, memberIdToNode);
    }
    case ParentKind.FnBody: {
      const f = self.value;
      return file.node<FnId>(f, fnIdToNode);
    }
    case ParentKind.EnumInit: {
      const m = self.value;
      return file.node<EnumMemberId>(m, enumMemberIdToNode);
    }
    case ParentKind.Case: {
      const c = self.value;
      return file.node<CaseId>(c, caseIdToNode);
    }
    case ParentKind.ClassExtends: {
      const c = self.value;
      return file.node<ClassId>(c, classIdToNode);
    }
    case ParentKind.ClassDecorator: {
      const c = self.value;
      return file.node<ClassId>(c, classIdToNode);
    }
    case ParentKind.Module: {
      const m = self.value;
      return file.node<ModuleId>(m, moduleIdToNode);
    }
    case ParentKind.File:
      return NODE_FILE;
  }
  return nodeWith(file.node<PropId>(p, propIdToNode), Part.Name);
}

/**
 * `Visitor`, and the file that the ids passed to it belong to. `FOR_PARENTS`: false if a parenthesized expression is
 * visited as its `ParenthesizedExpression`, which requires a search, and a name without child rows is visited too.
 */
class Children<FOR_PARENTS extends Exact<boolean>> implements Value {
  constructor(
    public file: Pinned<FileInInArena>,
    readonly visit: (a: Node) => boolean,
    readonly forParents: FOR_PARENTS,
  ) {}

  /**
   * `node.ForEachChild`. `data` is what `node` refers to. A caller that knows it statically gets specialized to that
   * one match arm.
   */
  children(this: Pinned<Children<FOR_PARENTS>>, data: NodeData, node: Node): boolean {
    "use inline";
    const file = this.file;
    switch (data.kind) {
      case NodeDataKind.None:
        return false;
      case NodeDataKind.File:
        return this.list(file.body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2);
      case NodeDataKind.Part: {
        const { first: part, second: row } = data;
        return this.partOf(part, row);
      }
      case NodeDataKind.Expr:
        return this.expr(data.value, node);
      case NodeDataKind.Stmt: {
        const s = data.value;
        return (
          (file.modifiersOfStmts.length !== 0 &&
            this.span(fileInStmtModifiers(file, s), toNodeToNodeInline_ModifierId2, toNodeToChild_ModifierId2)) ||
          this.stmt(s, node)
        );
      }
      case NodeDataKind.Type:
        return this.ty(data.value, node);
      case NodeDataKind.Pat: {
        const p = data.value;
        const kind = file.pats[p].kind;
        switch (kind.kind) {
          case PatKindTag.Missing:
          case PatKindTag.Ident:
            return false;
          case PatKindTag.Object: {
            const properties = kind.value;
            return this.span(properties, toNodeToNodeInline_PatPropId2, toNodeToChild_PatPropId2);
          }
          case PatKindTag.Array: {
            const elements = kind.value;
            return this.span(elements, toNodeToNodeInline_PatElemId2, toNodeToChild_PatElemId2);
          }
        }
        unreachable();
      }
      case NodeDataKind.PatProp: {
        const p = data.value;
        return (
          this.oneNode(file.propertyName(node)) ||
          this.one<PatId>(file.patProps[p].value, toNodeToNodeInline_PatId2, toNodeToChild_PatId2) ||
          this.one<ExprId>(file.patProps[p].default_, exprIdToNodeInline, exprIdToChild)
        );
      }
      case NodeDataKind.PatElem: {
        const e = data.value;
        if (file.pats[file.patElems[e].pat].kind.kind === PatKindTag.Missing) return false;
        const e2 = data.value;
        return (
          this.one<PatId>(file.patElems[e2].pat, toNodeToNodeInline_PatId2, toNodeToChild_PatId2) ||
          this.one<ExprId>(file.patElems[e2].default_, exprIdToNodeInline, exprIdToChild)
        );
      }
      case NodeDataKind.Param: {
        const p = data.value;
        const parameter = file.params[p];
        return (
          this.span(fileInParamModifiers(file, p), toNodeToNodeInline_ModifierId2, toNodeToChild_ModifierId2) ||
          this.one<PatId>(parameter.pat, toNodeToNodeInline_PatId2, toNodeToChild_PatId2) ||
          this.one<TypeNodeId>(parameter.ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
          this.one<ExprId>(parameter.default_, exprIdToNodeInline, exprIdToChild)
        );
      }
      case NodeDataKind.TypeParam: {
        const p = data.value;
        return (
          this.span(file.typeParams[p].modifiers, toNodeToNodeInline_ModifierId2, toNodeToChild_ModifierId2) ||
          this.oneNode(nodeWith(node, Part.Name)) ||
          this.one<TypeNodeId>(file.typeParams[p].constraint, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
          this.one<TypeNodeId>(file.typeParams[p].default_, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
        );
      }
      case NodeDataKind.Member: {
        const m = data.value;
        const member = file.members[m];
        const visitsName = !this.forParents || member.key.kind === PropKeyKind.Computed;
        // For an accessor and an index signature it duplicates the function's return type.
        return (
          this.span(member.modifiers, toNodeToNodeInline_ModifierId2, toNodeToChild_ModifierId2) ||
          (visitsName && this.oneNode(file.nameOfMember(m, node))) ||
          (fnIdIsSome(member.func) && this.function(member.func, node)) ||
          (fnIdIsNone(member.func) && this.one<TypeNodeId>(member.ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)) ||
          this.one<ExprId>(member.init, exprIdToNodeInline, exprIdToChild)
        );
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        const property = file.props[p];
        const method = file.methodOf(p);
        const at = property.value;
        const value = at < file.exprs.length ? file.exprs[at].kind : null;
        const visitsName = !this.forParents || property.kind === PropKind.Shorthand || property.key.kind === PropKeyKind.Computed;
        const list = file.modifiersOfProps;
        if (
          ((list !== null ? list.all() : []).length !== 0 &&
            this.span(fileInPropModifiers(file, p), toNodeToNodeInline_ModifierId2, toNodeToChild_ModifierId2)) ||
          (visitsName && this.oneNode(file.nameOfProp(p, node))) ||
          this.one<TypeNodeId>(
            fileInJsdocType(file, { kind: JsDocTypeOwnerKind.Prop, value: p }),
            toNodeToNodeInline_TypeNodeId2,
            toNodeToChild_TypeNodeId2,
          )
        )
          return true;
        const kind = property.kind;
        if (fnIdIsSome(method)) return this.function(method, node);
        if (kind === PropKind.Shorthand && value !== null && value.kind === ExprKindTag.Assign) {
          const value2 = value.value;
          return this.one<ExprId>(value2, exprIdToNodeInline, exprIdToChild);
        }
        if (kind === PropKind.Shorthand) return false;
        if (kind === PropKind.Init && property.nameKind === NameKind.Jsx) return this.jsxChild(property.value);
        return this.one<ExprId>(property.value, exprIdToNodeInline, exprIdToChild);
      }
      case NodeDataKind.VarDecl: {
        const d = data.value;
        const declaration = file.varDecls[d];
        return (
          this.one<PatId>(declaration.pat, toNodeToNodeInline_PatId2, toNodeToChild_PatId2) ||
          this.one<TypeNodeId>(declaration.ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
          this.one<ExprId>(declaration.init, exprIdToNodeInline, exprIdToChild)
        );
      }
      case NodeDataKind.Case: {
        const c = data.value;
        return (
          this.one<ExprId>(file.cases[c].test, exprIdToNodeInline, exprIdToChild) ||
          this.list(file.cases[c].body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
        );
      }
      case NodeDataKind.EnumMember: {
        const m = data.value;
        return (
          this.oneNode(nodeWith(node, Part.Name)) ||
          this.one<ExprId>((file.enumMembers !== null ? file.enumMembers.all() : [])[m].init, exprIdToNodeInline, exprIdToChild)
        );
      }
      case NodeDataKind.ImportSpec:
      case NodeDataKind.ExportSpec:
        return this.oneNode(file.propertyName(node)) || this.oneNode(nodeWith(node, Part.Name));
      case NodeDataKind.TupleElem: {
        const e = data.value;
        return (
          this.oneNode(file.withName(node)) ||
          this.one<TypeNodeId>(
            (file.tupleElems !== null ? file.tupleElems.all() : [])[e].ty,
            toNodeToNodeInline_TypeNodeId2,
            toNodeToChild_TypeNodeId2,
          )
        );
      }
      case NodeDataKind.Modifier: {
        const m = data.value;
        const kind = file.modifiers[m].kind;
        if (kind.kind === ModifierKindTag.Decorator) {
          const e = kind.value;
          if (this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild)) return true;
        }
        return false;
      }
      case NodeDataKind.Name:
        return false;
      case NodeDataKind.Paren:
        return this.visit(file.expression(node));
    }
  }

  /** `children` for the parts in `open`, and for the parts in those. */
  childrenOfParts(this: Pinned<Children<FOR_PARENTS>>, currentNode: Aim<u32>, open: Pinned<OpenParts>): void {
    "use inline";
    for (let openPart: Node | null = open.pop(); openPart !== null; openPart = open.pop()) {
      aim<u32>(currentNode, openPart);
      const which = nodePart_205(openPart);
      if (which !== null) this.partOf(which, nodeRow(openPart));
    }
  }

  /** `visit` */
  one<U>(
    this: Pinned<Children<FOR_PARENTS>>,
    id: U,
    toNodeInline: (self: U, file: Pinned<FileInInArena>) => Node,
    toChild: (self: U, file: Pinned<FileInInArena>) => Node,
  ): boolean {
    "use inline";
    const node = this.forParents ? toNodeInline(id, this.file) : toChild(id, this.file);
    return nodeIsSome(node) && this.visit(node);
  }

  /** `visit` */
  one_2<U>(this: Pinned<Children<FOR_PARENTS>>, id: U, toNode: (hirSpan: U, file: Pinned<FileInInArena>) => Node): boolean {
    "use inline";
    const node = this.forParents ? toNodeInline<U>(id, this.file, toNode) : toChild<U>(id, this.file, toNode);
    return nodeIsSome(node) && this.visit(node);
  }

  /** `visit` */
  oneNode(this: Pinned<Children<FOR_PARENTS>>, id: Node): boolean {
    "use inline";
    const node = this.forParents ? toNodeInline<Node>(id, this.file, nodeToNode) : toChild<Node>(id, this.file, nodeToNode);
    return nodeIsSome(node) && this.visit(node);
  }

  /** `visit` for a part that only exists if `exists`. */
  part(this: Pinned<Children<FOR_PARENTS>>, of: Node, part: Part, exists: boolean): boolean {
    "use inline";
    return exists && this.visit(nodeWith(of, part));
  }

  /** `visitNodeList` */
  list(
    this: Pinned<Children<FOR_PARENTS>>,
    list: IdList<u32>,
    toNodeInline: (exprId: u32, file: Pinned<FileInInArena>) => Node,
    toChild: (exprId: u32, file: Pinned<FileInInArena>) => Node,
  ): boolean {
    const file2 = this.file;
    const range = list.range();
    const all = file2.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const id = scopeIdFrom(all[i]);
      if (this.one<u32>(id, toNodeInline, toChild)) return true;
    }
    return false;
  }

  /** `visitNodeList` */
  span(
    this: Pinned<Children<FOR_PARENTS>>,
    span: Span<u32>,
    toNodeInline: (self: u32, file: Pinned<FileInInArena>) => Node,
    toChild: (self: u32, file: Pinned<FileInInArena>) => Node,
  ): boolean {
    const from = span.start;
    const end = (span.start + span.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = scopeIdFrom(i);
      if (this.one<u32>(id, toNodeInline, toChild)) return true;
    }
    return false;
  }

  /** `visitNodeList` */
  spanTupleElemId(this: Pinned<Children<FOR_PARENTS>>, span: Span<TupleElemId>): boolean {
    const from = span.start;
    const end = (span.start + span.len) >>> 0;
    for (let i = from; i < end; i++) {
      const id = scopeIdFrom(i);
      if (this.one_2<TupleElemId>(id, tupleElemIdToNode)) return true;
    }
    return false;
  }

  /** `visitNodeList` for expressions or types that are each wrapped in `part`. */
  wrapped(
    this: Pinned<Children<FOR_PARENTS>>,
    list: IdList<u32>,
    part: Part,
    row: (exprId: u32, file: Pinned<FileInInArena>) => Node,
  ): boolean {
    const file2 = this.file;
    const range = list.range();
    const all = file2.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) if (this.oneNode(nodeWith(row(scopeIdFrom(all[i]), file2), part))) return true;
    return false;
  }

  /**
   * Visits a JSX element's child or an attribute's initializer. Text, a string and an element are visited as
   * themselves. Anything else is wrapped in a `JsxExpression`.
   */
  jsxChild(this: Pinned<Children<FOR_PARENTS>>, e: ExprId): boolean {
    const exprKind = e < this.file.exprs.length ? this.file.exprs[e].kind : null;
    if (exprKind === null) return false;
    if (exprKind !== null && (exprKind.kind === ExprKindTag.Jsx || exprKind.kind === ExprKindTag.JsxText))
      return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
    if (exprKind !== null && exprKind.kind === ExprKindTag.String && jsxExpressionAround(this.file, e) === null)
      return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
    return this.oneNode(nodeWith(exprIdRow(e, this.file), Part.JsxExpression));
  }

  /**
   * Visits the expression that the declaration `s` has in place of a string module specifier, and its
   * `ImportAttributes`. Few files have either.
   */
  afterFrom(this: Pinned<Children<FOR_PARENTS>>, s: StmtId): boolean {
    const file = this.file;
    const start = file.stmts[s].start;
    const end = file.stmts[s].loc.end;
    // A missing one is positioned at the next token.
    const list = file.specifierExpressions;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    return (
      all.some(x => {
        const pos = file.exprs[x].pos;
        return pos >= (start + 1) >>> 0 && pos <= file.tokenAfter(end) && this.one<ExprId>(x, exprIdToNodeInline, exprIdToChild);
      }) || this.importAttributes(start, end)
    );
  }

  /** Visits the `ImportAttributes` of the node that spans `start` to `end`: the first ones inside that span. */
  importAttributes(this: Pinned<Children<FOR_PARENTS>>, start: u32, end: u32): boolean {
    const list = this.file.importAttributes;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    const of2: [u32, u32] | null =
      all.find(([x]) => {
        return x >= start && x < end;
      }) ?? null;
    return of2 !== null && this.one<ExprId>(of2[1], exprIdToNodeInline, exprIdToChild);
  }

  /** Visits the contents of a `for` statement's head, which have no enclosing statement node. */
  forInitializer(this: Pinned<Children<FOR_PARENTS>>, init: StmtId): boolean {
    const stmtKind = init < this.file.stmts.length ? this.file.stmts[init].kind : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
      const e = stmtKind.value;
      return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
    }
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var)
      return this.oneNode(nodeWith(stmtIdRow(init, this.file), Part.DeclarationList));
    return this.one<StmtId>(init, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2);
  }

  /** Visits the children of the function-like `node` after its name. */
  function(this: Pinned<Children<FOR_PARENTS>>, f: FnId, node: Node): boolean {
    const func = this.file.fns[f];
    if (
      this.span(func.typeParams, toNodeToNodeInline_TypeParamId2, toNodeToChild_TypeParamId2) ||
      this.one<ParamId>(func.thisParam, toNodeToNodeInline_ParamId2, toNodeToChild_ParamId2) ||
      this.span(func.params, toNodeToNodeInline_ParamId2, toNodeToChild_ParamId2) ||
      this.one<TypeNodeId>(func.ret, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
      this.one<TypeNodeId>(
        fileInJsdocType(this.file, { kind: JsDocTypeOwnerKind.Fn, value: f }),
        toNodeToNodeInline_TypeNodeId2,
        toNodeToChild_TypeNodeId2,
      )
    )
      return true;
    const body = func.body;
    let holds: boolean;
    switch (body.kind) {
      case FnBodyKind.None:
        holds = false;
        break;
      case FnBodyKind.Block:
        holds = this.oneNode(nodeWith(node, Part.Body));
        break;
      case FnBodyKind.Expr: {
        const e = body.value;
        holds = this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
        break;
      }
    }
    return holds;
  }

  /** Visits the children of the class `node` after its modifiers. */
  class(this: Pinned<Children<FOR_PARENTS>>, c: ClassId, node: Node): boolean {
    const class_ = this.file.classes[c];
    const extends_ = exprIdIsSome(class_.extends_) || !class_.otherExtends.isEmpty();
    const implements_ = !class_.implements_.isEmpty() || !class_.otherImplements.isEmpty();
    return (
      (!this.forParents && this.oneNode(this.file.withName(node))) ||
      this.span(class_.typeParams, toNodeToNodeInline_TypeParamId2, toNodeToChild_TypeParamId2) ||
      this.part(node, Part.Extends, extends_) ||
      this.part(node, Part.Implements, implements_) ||
      this.span(class_.members, toNodeToNodeInline_MemberId2, toNodeToChild_MemberId2)
    );
  }

  withCall(this: Pinned<Children<FOR_PARENTS>>, c: CallId): boolean {
    const call = this.file.calls[c];
    return (
      this.one<ExprId>(call.callee, exprIdToNodeInline, exprIdToChild) ||
      (!listAtIsEmpty(call.typeArgs) &&
        this.list(fileInListAt(this.file, call.typeArgs), toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)) ||
      this.list(call.args, exprIdToNodeInline, exprIdToChild)
    );
  }

  expr(this: Pinned<Children<FOR_PARENTS>>, e: ExprId, node: Node): boolean {
    const file = this.file;
    const kind = fileInCheckedKind(file, e);
    {
      let expr: ExprId;
      let ty: TypeNodeId;
      switch (kind.kind) {
        case ExprKindTag.Missing:
        case ExprKindTag.Ident:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.This:
        case ExprKindTag.Super:
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Number:
        case ExprKindTag.BigInt:
        case ExprKindTag.Regex:
        case ExprKindTag.JsxText:
          return false;
        case ExprKindTag.String:
          return (
            file.isNamespacedTagName(e) && (this.oneNode(nodeWith(node, Part.Namespace)) || this.oneNode(nodeWith(node, Part.LocalName)))
          );
        case ExprKindTag.ImportMeta:
        case ExprKindTag.NewTarget:
          return this.oneNode(nodeWith(node, Part.Name));
        case ExprKindTag.Template: {
          if (kind.exprs.isEmpty()) return false;
          const exprs = kind.exprs;
          // `<const>e` has its type first.
          return this.oneNode(nodeWith(node, Part.Head)) || this.wrapped(exprs, Part.Span, exprIdRow);
        }
        case ExprKindTag.TaggedTemplate: {
          const c = kind.value;
          const call = file.calls[c];
          return (
            this.one<ExprId>(call.callee, exprIdToNodeInline, exprIdToChild) ||
            this.list(fileInListAt(file, call.typeArgs), toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.one<ExprId>(fileInTemplateOf(file, c), exprIdToNodeInline, exprIdToChild)
          );
        }
        case ExprKindTag.Array: {
          const elements = kind.value;
          return this.list(elements, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.Object: {
          const properties = kind.value;
          return this.span(properties, toNodeToNodeInline_PropId2, toNodeToChild_PropId2);
        }
        case ExprKindTag.Fn: {
          const f = kind.value;
          return (!this.forParents && this.oneNode(file.withName(node))) || this.function(f, node);
        }
        case ExprKindTag.Class: {
          const c = kind.value;
          return this.span(file.classes[c].modifiers, toNodeToNodeInline_ModifierId2, toNodeToChild_ModifierId2) || this.class(c, node);
        }
        case ExprKindTag.Dot: {
          const obj = kind.obj;
          return (
            (!file.isImportKeyword(obj) && this.one<ExprId>(obj, exprIdToNodeInline, exprIdToChild)) ||
            (!this.forParents && this.oneNode(nodeWith(node, Part.Name)))
          );
        }
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          return this.one<ExprId>(obj, exprIdToNodeInline, exprIdToChild) || this.one<ExprId>(index, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.Call:
          return this.withCall(kind.value);
        case ExprKindTag.New:
          return this.withCall(kind.value);
        case ExprKindTag.Unary: {
          const operand = kind.operand;
          return this.one<ExprId>(operand, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.Binary: {
          const { left, right } = kind;
          return this.one<ExprId>(left, exprIdToNodeInline, exprIdToChild) || this.one<ExprId>(right, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.Assign: {
          const { target, value } = kind;
          return (
            this.one<ExprId>(target, exprIdToNodeInline, exprIdToChild) ||
            this.one<TypeNodeId>(
              fileInJsdocType(file, { kind: JsDocTypeOwnerKind.Assign, value: e }),
              toNodeToNodeInline_TypeNodeId2,
              toNodeToChild_TypeNodeId2,
            ) ||
            this.one<ExprId>(value, exprIdToNodeInline, exprIdToChild)
          );
        }
        case ExprKindTag.Cond: {
          const { test, branches } = kind;
          const branches2 = fileInBranches(this.file, branches);
          const { yes, no } = branches2;
          return (
            this.one<ExprId>(test, exprIdToNodeInline, exprIdToChild) ||
            this.one<ExprId>(yes, exprIdToNodeInline, exprIdToChild) ||
            this.one<ExprId>(no, exprIdToNodeInline, exprIdToChild)
          );
        }
        case ExprKindTag.Spread: {
          const e = kind.value;
          return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.Await: {
          const e = kind.value;
          return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.NonNull: {
          const e = kind.value;
          return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.AsConst: {
          const operand = kind.value;
          if (file.isTypeAssertion(e, operand))
            return this.oneNode(nodeWith(node, Part.ConstType)) || this.one<ExprId>(operand, exprIdToNodeInline, exprIdToChild);
          const operand2 = kind.value;
          const isInSource = file.startOfPart(Part.ConstType, node) !== 0;
          return this.one<ExprId>(operand2, exprIdToNodeInline, exprIdToChild) || this.part(node, Part.ConstType, isInSource);
        }
        case ExprKindTag.Yield: {
          const value = kind.value;
          // `<T>e` has its type first.
          return this.one<ExprId>(value, exprIdToNodeInline, exprIdToChild);
        }
        case ExprKindTag.As: {
          const { expr: expr2, ty: ty2 } = kind;
          if (file.types[ty2].pos < file.exprs[expr2].pos)
            return (
              this.one<TypeNodeId>(ty2, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
              this.one<ExprId>(expr2, exprIdToNodeInline, exprIdToChild)
            );
          const { expr: expr3, ty: ty3 } = kind;
          expr = expr3;
          ty = ty3;
          break;
        }
        case ExprKindTag.Satisfies: {
          const { expr: expr2, ty: ty2 } = kind;
          expr = expr2;
          ty = ty2;
          break;
        }
        case ExprKindTag.Instantiation: {
          const { expr: expr2, typeArgs } = kind;
          return (
            this.one<ExprId>(expr2, exprIdToNodeInline, exprIdToChild) ||
            this.list(fileInListAt(this.file, typeArgs), toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        case ExprKindTag.Jsx: {
          const j = kind.value;
          if (file.isSelfClosing(j)) {
            const list = file.jsx;
            const holds =
              this.one<ExprId>((list !== null ? list.all() : [])[j].tag, exprIdToNodeInline, exprIdToChild) ||
              this.list((file.jsx !== null ? file.jsx.all() : [])[j].typeArgs, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
            return holds || this.oneNode(nodeWith(node, Part.Attributes));
          }
          const j2 = kind.value;
          let oneNode = this.oneNode(nodeWith(node, Part.Opening));
          if (!oneNode) {
            const list = file.jsx;
            const pair = (list !== null ? list.all() : [])[j2].children.range();
            const all = file.ids;
            const [from, to] = pair;
            oneNode = anyFrom(from, to, i => {
              const child = scopeIdFrom(all[i]);
              return this.jsxChild(child);
            });
          }
          return oneNode || this.oneNode(nodeWith(node, Part.Closing));
        }
        case ExprKindTag.ImportCall: {
          const args = kind.args;
          // `import()`: the placeholder for the specifier isn't a node.
          let holds: boolean =
            this.oneNode(nodeWith(node, Part.Keyword)) ||
            this.list(fileInTypeArgsOfImportCall(file, args), toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
          if (!holds) {
            const range = args.range();
            const all = file.ids;
            const [from, to] = range;
            holds = anyFrom(from, to, i => {
              const arg = scopeIdFrom(all[i]);
              return file.exprs[arg].kind.kind !== ExprKindTag.Missing && this.one<ExprId>(arg, exprIdToNodeInline, exprIdToChild);
            });
          }
          return holds;
        }
      }
      return (
        this.one<ExprId>(expr, exprIdToNodeInline, exprIdToChild) ||
        this.one<TypeNodeId>(ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
      );
    }
  }

  stmt(this: Pinned<Children<FOR_PARENTS>>, s: StmtId, node: Node): boolean {
    const file = this.file;
    const kind = file.stmts[s].kind;
    let label: SemaAtom;
    let e: ExprId;
    let left: StmtId;
    let expr: ExprId;
    let body: StmtId;
    arm3: {
      arm2: {
        switch (kind.kind) {
          case StmtKindTag.Empty:
          case StmtKindTag.Debugger:
            return false;
          case StmtKindTag.Break:
            label = kind.value;
            break;
          case StmtKindTag.Continue:
            label = kind.value;
            break;
          case StmtKindTag.Expr: {
            const e = kind.value;
            return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
          }
          case StmtKindTag.Directive: {
            const e = kind.expr;
            return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
          }
          case StmtKindTag.Return: {
            const e = kind.value;
            return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
          }
          case StmtKindTag.Throw: {
            const e = kind.value;
            return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
          }
          case StmtKindTag.ExportDefault:
            e = kind.value;
            break arm2;
          case StmtKindTag.ExportAssign:
            e = kind.value;
            break arm2;
          case StmtKindTag.Var:
            return this.oneNode(nodeWith(node, Part.DeclarationList));
          case StmtKindTag.Fn: {
            const f = kind.value;
            return (!this.forParents && this.oneNode(file.withName(node))) || this.function(f, node);
          }
          case StmtKindTag.Class:
            return this.class(kind.value, node);
          case StmtKindTag.Interface: {
            const i = kind.value;
            const interface_ = file.interfaces[i];
            const extends_ = !interface_.extends_.isEmpty() || !interface_.otherHeritage.isEmpty();
            return (
              (!this.forParents && this.oneNode(nodeWith(node, Part.Name))) ||
              this.span(interface_.typeParams, toNodeToNodeInline_TypeParamId2, toNodeToChild_TypeParamId2) ||
              this.part(node, Part.Extends, extends_) ||
              this.span(interface_.members, toNodeToNodeInline_MemberId2, toNodeToChild_MemberId2)
            );
          }
          case StmtKindTag.TypeAlias: {
            const a = kind.value;
            return (
              (!this.forParents && this.oneNode(nodeWith(node, Part.Name))) ||
              this.span(file.aliases[a].typeParams, toNodeToNodeInline_TypeParamId2, toNodeToChild_TypeParamId2) ||
              this.one<TypeNodeId>(file.aliases[a].ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
            );
          }
          case StmtKindTag.Enum: {
            const e = kind.value;
            const holds =
              this.oneNode(nodeWith(node, Part.Name)) ||
              this.span(
                (file.enums !== null ? file.enums.all() : [])[e].members,
                toNodeToNodeInline_EnumMemberId2,
                toNodeToChild_EnumMemberId2,
              );
            return holds;
          }
          case StmtKindTag.Module: {
            const m = kind.value;
            if (this.oneNode(nodeWith(node, Part.Name))) return true;
            const nested = file.nestedNamespace(m);
            const x =
              nested !== null
                ? this.one<StmtId>(nested, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
                : this.part(node, Part.Body, (file.modules !== null ? file.modules.all() : [])[m].hasBody);
            return x;
          }
          case StmtKindTag.If: {
            const { test, yes, no } = kind;
            return (
              this.one<ExprId>(test, exprIdToNodeInline, exprIdToChild) ||
              this.one<StmtId>(yes, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2) ||
              this.one<StmtId>(no, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
            );
          }
          case StmtKindTag.For: {
            const { init, test, update, body } = kind;
            return (
              this.forInitializer(init) ||
              this.one<ExprId>(test, exprIdToNodeInline, exprIdToChild) ||
              this.one<ExprId>(update, exprIdToNodeInline, exprIdToChild) ||
              this.one<StmtId>(body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
            );
          }
          case StmtKindTag.ForOf: {
            if (kind.isAwait && this.oneNode(nodeWith(node, Part.Keyword))) return true;
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm3;
          }
          case StmtKindTag.ForIn: {
            const { left: left2, expr: expr2, body: body2 } = kind;
            left = left2;
            expr = expr2;
            body = body2;
            break arm3;
          }
          case StmtKindTag.While: {
            const { test, body } = kind;
            return (
              this.one<ExprId>(test, exprIdToNodeInline, exprIdToChild) ||
              this.one<StmtId>(body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
            );
          }
          case StmtKindTag.DoWhile: {
            const { body, test } = kind;
            return (
              this.one<StmtId>(body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2) ||
              this.one<ExprId>(test, exprIdToNodeInline, exprIdToChild)
            );
          }
          case StmtKindTag.With: {
            const { object, body } = kind;
            return (
              this.one<ExprId>(object, exprIdToNodeInline, exprIdToChild) ||
              this.one<StmtId>(body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
            );
          }
          case StmtKindTag.Block: {
            const statements = kind.value;
            return this.list(statements, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2);
          }
          case StmtKindTag.Switch: {
            const expr = kind.expr;
            return this.one<ExprId>(expr, exprIdToNodeInline, exprIdToChild) || this.oneNode(nodeWith(node, Part.Body));
          }
          case StmtKindTag.Try: {
            const { block, handler, finalizer } = kind;
            return (
              this.one<StmtId>(block, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2) ||
              this.part(node, Part.CatchClause, stmtIdIsSome(handler)) ||
              this.one<StmtId>(finalizer, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
            );
          }
          case StmtKindTag.Labeled: {
            const body = kind.body;
            return this.oneNode(nodeWith(node, Part.Label)) || this.one<StmtId>(body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2);
          }
          case StmtKindTag.Import: {
            const i = kind.value;
            const import_ = file.imports[i];
            // `import {} from "m"` has one too.
            const hasClause =
              atomIsSome(import_.default_) ||
              atomIsSome(import_.namespace) ||
              !import_.named.isEmpty() ||
              import_.clauseEnd > import_.clauseStart;
            return (
              this.part(node, Part.ImportClause, hasClause) ||
              this.part(node, Part.Specifier, atomIsSome(import_.spec)) ||
              this.afterFrom(s)
            );
          }
          case StmtKindTag.ImportEquals: {
            const i = kind.value;
            if (this.oneNode(nodeWith(node, Part.Name))) return true;
            const list = file.importEquals;
            const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
            return importEqualsTarget.kind === ImportEqualsTargetKind.Require
              ? this.oneNode(nodeWith(node, Part.ModuleReference))
              : this.one_2(importEqualsTarget.value, ownToNode);
          }
          case StmtKindTag.ExportNamed: {
            const x = kind.value;
            return (
              this.oneNode(nodeWith(node, Part.ExportClause)) ||
              this.part(node, Part.Specifier, atomIsSome(file.exports[x].spec)) ||
              this.afterFrom(s)
            );
          }
          case StmtKindTag.ExportStar: {
            const { alias, spec } = kind;
            return (
              this.part(node, Part.ExportClause, atomIsSome(alias)) ||
              this.part(node, Part.Specifier, atomIsSome(spec)) ||
              this.afterFrom(s)
            );
          }
          case StmtKindTag.ExportAsNamespace:
            return this.oneNode(nodeWith(node, Part.Name));
        }
        return this.part(node, Part.Label, atomIsSome(label));
      }
      return (
        this.one<TypeNodeId>(
          fileInJsdocType(file, { kind: JsDocTypeOwnerKind.Export, value: s }),
          toNodeToNodeInline_TypeNodeId2,
          toNodeToChild_TypeNodeId2,
        ) || this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild)
      );
    }
    return (
      this.forInitializer(left) ||
      this.one<ExprId>(expr, exprIdToNodeInline, exprIdToChild) ||
      this.one<StmtId>(body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
    );
  }

  ty(this: Pinned<Children<FOR_PARENTS>>, t: TypeNodeId, node: Node): boolean {
    const file = this.file;
    const kind = file.types[t].kind;
    arm: {
      switch (kind.kind) {
        case TypeNodeKindTag.Keyword:
          if (kind.value === Keyword.Null) break arm;
          return false;
        case TypeNodeKindTag.StringLit:
        case TypeNodeKindTag.NumberLit:
        case TypeNodeKindTag.BigIntLit:
        case TypeNodeKindTag.BoolLit:
        case TypeNodeKindTag.UniqueSymbol:
          break arm;
        case TypeNodeKindTag.Error:
          return false;
        case TypeNodeKindTag.Template: {
          if (kind.types.isEmpty()) return this.oneNode(nodeWith(node, Part.Literal));
          const types = kind.types;
          return this.oneNode(nodeWith(node, Part.Head)) || this.wrapped(types, Part.Span, typeNodeIdRow);
        }
        case TypeNodeKindTag.Heritage: {
          const { expr, args } = kind;
          return (
            this.one<ExprId>(expr, exprIdToNodeInline, exprIdToChild) ||
            this.list(args, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        case TypeNodeKindTag.Import: {
          const { name, args } = kind;
          return (
            this.one<ExprId>(fileInAttributesOfImportType(file, t) ?? EXPR_ID_NONE, exprIdToNodeInline, exprIdToChild) ||
            this.one_2(name, ownToNode) ||
            this.list(args, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        case TypeNodeKindTag.Ref: {
          const { name, args } = kind;
          return this.one_2(name, ownToNode) || this.list(args, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Union: {
          const types = kind.value;
          return this.list(types, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Intersection: {
          const types = kind.value;
          return this.list(types, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Array: {
          const t = kind.value;
          return this.one<TypeNodeId>(t, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Keyof: {
          const t = kind.value;
          return this.one<TypeNodeId>(t, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Readonly: {
          const t = kind.value;
          return this.one<TypeNodeId>(t, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Unique: {
          const t = kind.value;
          return this.one<TypeNodeId>(t, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.JSDoc: {
          const t = kind.ty;
          return this.one<TypeNodeId>(t, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2);
        }
        case TypeNodeKindTag.Tuple: {
          const elements = kind.value;
          return this.spanTupleElemId(elements);
        }
        case TypeNodeKindTag.Fn:
          return this.function(kind.value, node);
        case TypeNodeKindTag.Object: {
          const members = kind.value;
          return this.span(members, toNodeToNodeInline_MemberId2, toNodeToChild_MemberId2);
        }
        case TypeNodeKindTag.Cond: {
          const { check_, extends_, yes, no } = kind;
          return (
            this.one<TypeNodeId>(check_, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.one<TypeNodeId>(extends_, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.one<TypeNodeId>(yes, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.one<TypeNodeId>(no, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        case TypeNodeKindTag.Infer: {
          const parameter = kind.value;
          return this.one<TypeParamId>(parameter, toNodeToNodeInline_TypeParamId2, toNodeToChild_TypeParamId2);
        }
        case TypeNodeKindTag.Mapped: {
          const m = kind.value;
          const list = file.mapped;
          const mapped = (list !== null ? list.all() : [])[m];
          return (
            this.one<TypeParamId>(mapped.param, toNodeToNodeInline_TypeParamId2, toNodeToChild_TypeParamId2) ||
            this.one<TypeNodeId>(mapped.nameTy, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.one<TypeNodeId>(mapped.ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.span(mapped.members, toNodeToNodeInline_MemberId2, toNodeToChild_MemberId2)
          );
        }
        case TypeNodeKindTag.IndexedAccess: {
          const { obj, index } = kind;
          return (
            this.one<TypeNodeId>(obj, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.one<TypeNodeId>(index, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        case TypeNodeKindTag.Typeof: {
          const { args, expr } = kind;
          return (
            this.one<ExprId>(expr, exprIdToNodeInline, exprIdToChild) ||
            this.list(args, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        case TypeNodeKindTag.Predicate: {
          const { ty, asserts } = kind;
          return (
            this.part(node, Part.Keyword, asserts) ||
            this.oneNode(nodeWith(node, Part.Name)) ||
            this.one<TypeNodeId>(ty, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
      }
      unreachable();
    }
    return this.oneNode(nodeWith(node, Part.Literal));
  }

  partOf(this: Pinned<Children<FOR_PARENTS>>, part: Part, row: Node): boolean {
    const file = this.file;
    const data = file.data(row);
    const statement = data.kind === NodeDataKind.Stmt ? file.stmts[data.value].kind : null;
    switch (part) {
      case Part.Label:
      case Part.BindingsName:
      case Part.NameLiteral:
      case Part.Operand:
      case Part.Head:
      case Part.Tail:
      case Part.Specifier:
      case Part.Namespace:
      case Part.LocalName:
        return false;
      case Part.Keyword:
        return this.part(row, Part.Name, file.isDeferredImportCall(row));
      case Part.Literal:
        return file.kindOfPart(part, row) === Kind.PrefixUnaryExpression && this.oneNode(nodeWith(row, Part.Operand));
      case Part.ConstType:
        return this.oneNode(nodeWith(row, Part.Name));
      case Part.JsxExpression:
        // The placeholder for the empty `{}` is positioned at the brace. The dots of `{...e}` belong to the
        // `JsxExpression`.
        if (data.kind === NodeDataKind.Expr) {
          const e = data.value;
          const kind = file.exprs[e].kind;
          if (kind.kind === ExprKindTag.Missing) {
            const all = cowDeref_U8s(file.text);
            const at = file.exprs[e].pos;
            if (at < all.length && all[at] === ch("{")) return false;
          }
          if (kind.kind === ExprKindTag.Spread) {
            const inner = kind.value;
            return this.one<ExprId>(inner, exprIdToNodeInline, exprIdToChild);
          }
          return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
        }
        return false;
      case Part.Name:
      case Part.PropertyName: {
        // `ComputedPropertyName`
        const keyOf = file.keyOf(row);
        if (keyOf[0].kind === PropKeyKind.Computed) {
          const e = getValueOfPropKey(keyOf[0]);
          return this.one<ExprId>(e, exprIdToNodeInline, exprIdToChild);
        }
        if (keyOf[1] === NameKind.ComputedString || keyOf[1] === NameKind.ComputedNumber)
          return this.oneNode(nodeWith(row, Part.NameLiteral));
        if (keyOf[1] === NameKind.Jsx)
          return (
            file.colonOfJsxName(file.startOfPart(part, row)) !== null &&
            (this.oneNode(nodeWith(row, Part.Namespace)) || this.oneNode(nodeWith(row, Part.LocalName)))
          );
        return false;
      }
      case Part.Body: {
        if (statement !== null && statement.kind === StmtKindTag.Module) {
          const m = statement.value;
          const list = file.modules;
          return this.list((list !== null ? list.all() : [])[m].body, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2);
        }
        if (statement !== null && statement.kind === StmtKindTag.Switch) {
          return this.span(statement.cases, toNodeToNodeInline_CaseId2, toNodeToChild_CaseId2);
        }
        const at = file.functionOf(row);
        const fnBody = at < file.fns.length ? file.fns[at].body : null;
        if (fnBody !== null && fnBody.kind === FnBodyKind.Block) {
          const statements = fnBody.value;
          return this.list(statements, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2);
        }
        return false;
      }
      case Part.CatchClause:
        if (statement !== null && statement.kind === StmtKindTag.Try) {
          const { param, handler } = statement;
          return (
            this.one<VarDeclId>(param, toNodeToNodeInline_VarDeclId2, toNodeToChild_VarDeclId2) ||
            this.one<StmtId>(handler, toNodeToNodeInline_StmtId2, toNodeToChild_StmtId2)
          );
        }
        return false;
      case Part.Extends: {
        const at = file.classOf(row);
        if (statement !== null && statement.kind === StmtKindTag.Interface) {
          const i = statement.value;
          return (
            this.list(file.interfaces[i].extends_, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.list(file.interfaces[i].otherHeritage, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        if (at < file.classes.length) {
          const class_ = file.classes[at];
          return (
            this.part(row, Part.Base, exprIdIsSome(class_.extends_)) || this.list(class_.otherExtends, exprIdToNodeInline, exprIdToChild)
          );
        }
        return false;
      }
      case Part.Implements: {
        const at = file.classOf(row);
        if (at < file.classes.length) {
          const class_ = file.classes[at];
          return (
            this.list(class_.implements_, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.list(class_.otherImplements, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        return false;
      }
      case Part.Base: {
        const at = file.classOf(row);
        if (at < file.classes.length) {
          const class_ = file.classes[at];
          return (
            this.one<ExprId>(class_.extends_, exprIdToNodeInline, exprIdToChild) ||
            this.list(class_.extendsArgs, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2)
          );
        }
        return false;
      }
      case Part.Qualified: {
        // `Left`, `Right`
        const left = (row - 1) >>> 0;
        const data = file.data(left);
        const isQualified = data.kind === NodeDataKind.Name && file.names[data.value].isQualified();
        return this.oneNode(isQualified ? nodeWith(left, Part.Qualified) : left) || this.oneNode(row);
      }
      case Part.Span:
        return (
          (data.kind === NodeDataKind.Expr ? this.one<ExprId>(data.value, exprIdToNodeInline, exprIdToChild) : this.oneNode(row)) ||
          this.oneNode(nodeWith(row, Part.Tail))
        );
      case Part.DeclarationList:
        if (statement !== null && statement.kind === StmtKindTag.Var) {
          const declarations = statement.value;
          return this.span(declarations, toNodeToNodeInline_VarDeclId2, toNodeToChild_VarDeclId2);
        }
        return false;
      case Part.ImportClause:
        if (statement !== null && statement.kind === StmtKindTag.Import) {
          const i = statement.value;
          const hasBindings =
            atomIsSome(file.imports[i].namespace) || file.imports[i].hasNamedImports || atomIsNone(file.imports[i].default_);
          return this.part(row, Part.Name, atomIsSome(file.imports[i].default_)) || this.part(row, Part.NamedBindings, hasBindings);
        }
        return false;
      case Part.NamedBindings:
        if (statement !== null && statement.kind === StmtKindTag.Import) {
          const i = statement.value;
          if (atomIsSome(file.imports[i].namespace)) return this.oneNode(nodeWith(row, Part.BindingsName));
        }
        if (statement !== null && statement.kind === StmtKindTag.Import) {
          const i = statement.value;
          return this.span(file.imports[i].named, toNodeToNodeInline_ImportSpecId2, toNodeToChild_ImportSpecId2);
        }
        return false;
      case Part.ExportClause:
        if (statement !== null && statement.kind === StmtKindTag.ExportNamed) {
          const x = statement.value;
          return this.span(file.exports[x].items, toNodeToNodeInline_ExportSpecId2, toNodeToChild_ExportSpecId2);
        }
        return this.oneNode(nodeWith(row, Part.BindingsName));
      case Part.ModuleReference:
        if (statement !== null && statement.kind === StmtKindTag.ImportEquals) {
          const i = statement.value;
          const list = file.importEquals;
          const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
          const isString = importEqualsTarget.kind === ImportEqualsTargetKind.Require && atomIsSome(importEqualsTarget.value);
          return (
            this.part(row, Part.Specifier, isString) ||
            this.one<ExprId>((file.importEquals !== null ? file.importEquals.all() : [])[i].expression, exprIdToNodeInline, exprIdToChild)
          );
        }
        return false;
      case Part.Opening: {
        const jsx = file.jsxAt(row);
        if (jsx !== null)
          return (
            this.one<ExprId>(jsx.tag, exprIdToNodeInline, exprIdToChild) ||
            this.list(jsx.typeArgs, toNodeToNodeInline_TypeNodeId2, toNodeToChild_TypeNodeId2) ||
            this.part(row, Part.Attributes, exprIdIsSome(jsx.tag))
          );
        return false;
      }
      case Part.Closing: {
        const jsx = file.jsxAt(row);
        return jsx !== null && this.one<ExprId>(jsx.closeTag, exprIdToNodeInline, exprIdToChild);
      }
      default: {
        const jsx = file.jsxAt(row);
        return jsx !== null && this.span(jsx.attrs, toNodeToNodeInline_PropId2, toNodeToChild_PropId2);
      }
    }
  }
}

/** The kind of a member. `isInClass` is called where that decides it. */
export function kindOfMember(kind: MemberKind, isInClass: () => boolean): Kind {
  switch (kind) {
    case MemberKind.Property:
      if (isInClass()) return Kind.PropertyDeclaration;
      return Kind.PropertySignature;
    case MemberKind.Method:
      if (isInClass()) return Kind.MethodDeclaration;
      return Kind.MethodSignature;
    case MemberKind.Getter:
      return Kind.GetAccessor;
    case MemberKind.Setter:
      return Kind.SetAccessor;
    case MemberKind.Constructor:
      return Kind.Constructor;
    case MemberKind.CallSignature:
      return Kind.CallSignature;
    case MemberKind.ConstructSignature:
      return Kind.ConstructSignature;
    case MemberKind.IndexSignature:
      return Kind.IndexSignature;
    default:
      return Kind.ClassStaticBlockDeclaration;
  }
}

class OpenParts implements Value {
  constructor(
    public top: u32,
    readonly below: Inline<Pinned<Vec<Node>>>,
    public countBelow: usize,
  ) {}

  static default(): OpenParts {
    return new OpenParts(NODE_NONE, new Vec<u32>(), 0);
  }

  push(this: Pinned<OpenParts>, part: Node): void {
    "use inline";
    const covered = this.top;
    this.top = part;
    if (nodeIsSome(covered)) this.pushBelow(covered);
  }

  pushBelow(this: Pinned<OpenParts>, part: Node): void {
    "use cold";
    this.below.push(part);
    this.countBelow += 1;
  }

  pop(this: Pinned<OpenParts>): Node | null {
    "use inline";
    const top = this.top;
    if (nodeIsNone(top)) return null;
    this.top = this.countBelow === 0 ? NODE_NONE : this.popBelow();
    return top;
  }

  popBelow(this: Pinned<OpenParts>): Node {
    "use cold";
    this.countBelow -= 1;
    const node = this.below.length > 0 ? this.below.pop() : null;
    return node ?? NODE_NONE;
  }
}

const STEPS_WITHOUT_TABLE: usize = 16;

const COMPUTE_NEAREST_HOLDERS_UNKNOWN: Node = 0xffffffff - 1;

const DEEPEST_NESTING_UNKNOWN: u32 = 0xffffffff;

/** Nested or overlapping ranges are merged. */
export function newRangeSet(): Vec<TextRange> {
  const none = pinned(new Vec<TextRange>());
  const ranges = pinned(vecOf(none.all()));
  sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
  ranges.dedupAt((i, k) => {
    const overlaps = ranges.room[i].pos < ranges.room[k].end;
    ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
    return overlaps;
  });
  return ranges.moved();
}

function rangeSetIntoBoxed(self: Pinned<Vec<TextRange>>): Lasting<TextRange[]> {
  return self.all();
}

export function rangeSetContain_BoxHirTextRanges(self: Lasting<TextRange[]>, pos: u32): boolean {
  "use inline";
  const after = partitionPoint(self, 0, self.length, range => range.pos <= pos);
  return after > 0 && pos < self[after - 1].end;
}

export function rangeSetContain(self: Pinned<Vec<TextRange>>, pos: u32): boolean {
  "use inline";
  const after = partitionPoint(self.room, 0, self.length, range => range.pos <= pos);
  return after > 0 && pos < self.room[after - 1].end;
}

function rangeSetIsEmpty(self: Lasting<TextRange[]>): boolean {
  return self.length === 0;
}

/** `IsClassElement` */
export function kindIsClassElement(self: Kind): boolean {
  "use inline";
  switch (self) {
    case Kind.Constructor:
    case Kind.PropertyDeclaration:
    case Kind.MethodDeclaration:
    case Kind.GetAccessor:
    case Kind.SetAccessor:
    case Kind.IndexSignature:
    case Kind.ClassStaticBlockDeclaration:
    case Kind.SemicolonClassElement:
      return true;
    default:
      return false;
  }
}

/** `IsAccessExpression` */
export function kindIsAccessExpression(self: Kind): boolean {
  "use inline";
  if (self === Kind.PropertyAccessExpression || self === Kind.ElementAccessExpression) return true;
  return false;
}

/** The parser's output for one source file. */
export class FileInGrowable {
  constructor(
    readonly exprs: Inline<Pinned<Vec<Expr>>>,
    readonly stmts: Inline<Pinned<Vec<Stmt>>>,
    readonly types: Inline<Pinned<Vec<TypeNode>>>,
    readonly fns: Inline<Pinned<Vec<Func>>>,
    readonly members: Inline<Pinned<Vec<Member>>>,
    public kind: FileKind,
    /**
     * `.js`, `.jsx`, `.mjs`, `.cjs`. Parsed like `.tsx`: TypeScript-only syntax is accepted and reported as an error
     * afterwards.
     */
    public isJs: boolean,
    /**
     * The file is parsed as Flow (`Dialect.flow`). Flow syntax that TypeScript lacks is represented with TypeScript's
     * nodes. `bun_sema_parser`'s `flow.rs` explains how. Only a formatter gets such a file.
     */
    public isFlow: boolean,
    /** `// @ts-check` (true) or `// @ts-nocheck` among the leading comments. The last one wins. */
    public checkDirective: boolean | null,
    /**
     * A module even without module syntax: by its extension, or because the options force every
     * file to be a module. Such a file can still be a CommonJS module.
     */
    public isForcedModule: boolean,
    /** A script for its project that a build runs as a module. Set by the loader. */
    public isScriptForProject: boolean,
    /** `isScriptForProject`, and what `bun run` drops of it stays global. Set by the loader. */
    public isScriptWithCode: boolean,
    public runsBesideLoader: boolean,
    readonly unknownImportsOfTexts: Inline<Pinned<Vec<ImportedName>>>,
    /** The imports that bind the `require` of another file. Set by the loader. */
    readonly importedRequires: Inline<Pinned<Vec<ImportedRequire>>>,
    readonly placesOfImportedRequires: Inline<Pinned<Vec<u32>>>,
    /** The names of other files that hold a constant, among those that folding the file asked for. Set by the loader. */
    readonly importedConstants: Inline<Pinned<Vec<ImportedConstant>>>,
    readonly textsOfDataFiles: Inline<Pinned<Vec<TextOfDataFile>>>,
    /** Set by the loader. */
    readonly importedFileChangers: Inline<Pinned<Vec<ImportedFileChanger>>>,
    /** Among those that `FileAnalysis.otherFileQueries` names. Set by the loader. */
    readonly textsOfOtherFiles: Inline<Pinned<Vec<TextOfOtherFile>>>,
    readonly exportsThatOthersTouch: Inline<Pinned<Vec<SemaAtom>>>,
    readonly textsWrittenByLoader: Inline<Pinned<Vec<TextWrittenByLoader>>>,
    readonly functionsWrittenByLoader: Inline<Pinned<Vec<FunctionWrittenByLoader>>>,
    readonly replacedEvaluations: Inline<Pinned<Vec<ReplacedEvaluation>>>,
    /** Sorted by call and by start. */
    readonly knownEvaluations: Inline<Pinned<Vec<KnownEvaluation>>>,
    readonly settledEvals: Inline<Pinned<Vec<CallId>>>,
    /** Sorted by sequence and by start. */
    readonly copiedFactories: Inline<Pinned<Vec<CopiedFactory>>>,
    /** Has a top-level `import` or `export`. */
    public hasModuleSyntax: boolean,
    /** The parser rejected the file, so the HIR is partial or empty. Only parse errors are reported for it. */
    public hasErrors: boolean,
    /**
     * The parser or the binder ran out of stack, so the HIR is partial or empty. The file is reported as not fully
     * checked and the exit code is 1.
     */
    public ranOutOfStack: boolean,
    /** `@d`: the decorated node, and the expression. In source order. */
    readonly decorators: Inline<Pinned<Vec<[DecoratorOwner, ExprId]>>>,
    /** `experimentalDecorators` */
    public legacyDecorators: boolean,
    /**
     * Two parameters of a function or a signature may bind the same name. Only `bun_sema_parser` sets this, and it may
     * also set it for syntax that a speculative parse abandoned.
     */
    public mayBindAParameterTwice: boolean,
    /**
     * Bits of [`rare`]: syntax that almost no file has, which the parser notices along the way. Only `bun_sema_parser`
     * sets them, also for syntax that a speculative parse abandoned.
     */
    public rareSyntax: u32,
    /** Diagnostics produced while parsing the file. */
    readonly diagnostics: Inline<Pinned<Records<Diagnostic>>>,
    /**
     * `hasParseDiagnostics`: the parser or the scanner reported an error. `grammarErrorOnNode` and the binder's checks
     * of reserved names then report nothing.
     */
    public hasParseDiagnostics: boolean,
    /** The number of pieces of type syntax the parser failed on. */
    public syntaxErrors: u32,
    /** The position where the first of either was detected. */
    public errorPos: u32,
    public sourceLen: u32,
    /**
     * The source text, byte for byte. Every position in this struct is an offset into it. Used for purely syntactic
     * questions (which modifier, the position of a token), and to display error locations. Empty for the default
     * library. The file's reader retains it or transfers ownership (`Host.read`), so it isn't copied.
     */
    public text: Cow<Bytes, Pinned<Buf>>,
    public body: IdList<StmtId>,
    /**
     * `/// <reference ... />`. The last field is the value of `resolution-mode=`, for a `types`
     * reference only.
     */
    readonly references: Inline<Pinned<Vec<[ReferenceKind, SemaAtom, u32, ResolutionMode]>>>,
    /** `CommentDirectives`, in order. */
    readonly commentDirectives: Inline<Pinned<Vec<CommentDirective>>>,
    /**
     * Each comment that begins with `IGNORE_COMMENT_MARKER`, in order: where the marker starts and where the comment
     * ends. They are kept where `comments` is dropped. The type checker doesn't read them.
     */
    readonly ignoreComments: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * Every `//` and `/* * /` comment, in order. Not a `#!` line. The HTML-like comments of a script (`<!--`, `-->`)
     * are only included if the parser was asked to attach comments.
     */
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    /** See `mayMention`. `MENTIONED_BITS` bits, or empty if the parser doesn't record them. */
    readonly mentioned: Inline<Pinned<Vec<u64>>>,
    /** For each `with (e) statement`, the span of its statement, from right after the `)` to its end. */
    readonly withBodies: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * The `;` terminators that don't directly follow the previous token, as in `a() /* comment * / ;`. Each entry is
     * the offset of the `;` and the end of the previous token. Sorted. Only with `Options.attachComments`.
     */
    readonly detachedSemicolons: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * The position of the `{` of each function whose body is a block, except for a static block,
     * where it is the `anchor`. Sorted.
     */
    readonly bodyStarts: Inline<Pinned<Vec<[FnId, u32]>>>,
    /**
     * The start of each token that follows a token the parser skipped in a list (`abortParsingListOrMoveToNextToken`).
     * Sorted.
     */
    readonly afterSkipped: Inline<Pinned<Vec<u32>>>,
    /**
     * `node.Modifiers()` of a parameter, indexed by `ParamId`. See `paramModifiers`. Only as long as the last
     * parameter with modifiers requires, and empty in most files. It's a separate column instead of a field of `Param`
     * because few parameters have a modifier, and a field would cost every parameter.
     */
    readonly modifiersOfParams: Inline<Pinned<Vec<Span<ModifierId>>>>,
    /**
     * `node.Modifiers()` of the statements that have any, sorted by statement. Read it with `stmtModifiers`. Kept out
     * of `Stmt` because only one statement in forty has a modifier.
     */
    readonly modifiersOfStmts: Inline<Pinned<Vec<[StmtId, Span<ModifierId>]>>>,
    /** `node.Modifiers()` of the members of object literals that have any. See `propModifiers`. Sorted. */
    readonly modifiersOfProps: Inline<Pinned<Vec<[PropId, Span<ModifierId>]>>>,
    /**
     * The array and object literals whose closing bracket is missing: their start, and their end,
     * which is the end of the last token they consumed (`finishNode`). Sorted.
     */
    readonly unclosedLiterals: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * The decorators of missing declarations and of `this` parameters, which `checkDecorators`
     * never visits: the span from the start of the expression to the start of what follows the
     * decorators. The expressions are separate statements.
     */
    readonly strayDecorators: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The occurrences of module specifiers, except those of `import()`, which are expressions. */
    readonly specifierUses: Inline<Pinned<Vec<SpecifierUse>>>,
    /** The specifier of each `import.defer(..)`, and the position of the `)` of the call. */
    readonly deferredImportCalls: Inline<Pinned<Vec<[ExprId, u32]>>>,
    /** The specifier of each `import<T>(..)`, and the type arguments. */
    readonly importCallTypeArgs: Inline<Pinned<Vec<[ExprId, IdList<TypeNodeId>]>>>,
    /**
     * `with { .. }` of imports, exports and import types, in source order: the start of `with` or of the token that
     * replaces it, and the attributes as an `ExprKind.Object`.
     */
    readonly importAttributes: Inline<Pinned<Vec<[u32, ExprId]>>>,
    /**
     * The module specifiers of imports and exports that aren't string literals. They're bound, but nothing in them is
     * checked.
     */
    readonly specifierExpressions: Inline<Pinned<Vec<ExprId>>>,
    /** The ones that belong to `ExportDeclaration`s, each with its statement, whose `spec` is `NONE`. */
    readonly exportsFromExpressions: Inline<Pinned<Vec<[StmtId, ExprId]>>>,
    /**
     * `ParenthesizedExpression`: the inner expression, the start and the end of the parentheses.
     * Ordered by expression, and for nested parentheses around one expression innermost first.
     */
    readonly parens: Inline<Pinned<Vec<[ExprId, u32, u32]>>>,
    /**
     * `x!!!` is one `NonNull`, which ends at the last `!`. The parser reads a run of `!` in a loop, so nothing bounds
     * its length, and `x!!` has the type of `x!`. These are the run's other `NonNullExpression`s: the `NonNull`, and
     * where each ends. Ordered by expression, innermost first.
     */
    readonly nonNullEnds: Inline<Pinned<Vec<[ExprId, u32]>>>,
    /** Name positions of the `Dot`s whose name starts more than 65,534 bytes before their end. Sorted by expression. */
    readonly farNames: Inline<Pinned<Vec<[ExprId, u32]>>>,
    /**
     * `TaggedTemplateExpression.Template` of each tagged template, sorted by call. The call's `args` are its
     * substitutions.
     */
    readonly taggedTemplates: Inline<Pinned<Vec<[CallId, ExprId]>>>,
    /**
     * `JsxExpression`: the inner expression, the start and the end of the braces. Ordered by
     * expression.
     */
    readonly jsxExpressions: Inline<Pinned<Vec<[ExprId, u32, u32]>>>,
    /** The JSX pragmas from the leading comments of this file. */
    readonly jsxPragmas: Inline<Pinned<JsxPragmas>>,
    /**
     * The spans of the JSDoc comments of a JavaScript file. Sorted. A node whose position is
     * inside one is synthesized from a tag.
     */
    readonly jsdocComments: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * `TokenFlagsPrecedingJSDocLeadingAsterisks`: the `*` at the start of a line of a type in a JSDoc comment, which
     * the scanner skipped as trivia of the next token. Sorted.
     */
    readonly jsdocAsterisks: Inline<Pinned<Vec<u32>>>,
    /**
     * The nodes that have JSDoc comments, in a JavaScript file where at least one has a `@satisfies` tag. Sorted by
     * `token`.
     */
    readonly jsdocHosts: Inline<Pinned<Vec<JsDocHost>>>,
    /** The types of `@type` tags on nodes that have no field for a type. Sorted by owner. */
    readonly jsdocTypes: Inline<Pinned<Vec<[JsDocTypeOwner, TypeNodeId]>>>,
    /**
     * `@public`, `@private`, `@protected`, `@readonly` and `@override` on an assignment: the assignment and the
     * modifiers. Sorted.
     */
    readonly jsdocModifiers: Inline<Pinned<Vec<[ExprId, Flags]>>>,
    /**
     * `reparseJSDocComment`: the comment of the `@property` or `@param` tag that a member of a
     * type literal is synthesized from (`GetTextOfJSDocComment`). Sorted.
     */
    readonly jsdocMemberComments: Inline<Pinned<Vec<[MemberId, Bytes]>>>,
    /**
     * `checkUnmatchedJSDocParameters`, the part that only needs syntax: the function and the diagnostic for the name
     * in its `@param` tag. 8024 and 8032 apply unless the function references `arguments`. 8029 applies if it does.
     */
    readonly jsdocParamErrors: Inline<Pinned<Vec<[FnId, Pinned<Diagnostic>]>>>,
    /**
     * The functions whose JSDoc comment has a `@param` tag with a name. `checkUnmatchedJSDocParameters` calls
     * `containsArgumentsReference` for each of them. The functions in `jsdocParamErrors` are among them, in the same
     * order.
     */
    readonly functionsWithParamTags: Inline<Pinned<Vec<FnId>>>,
    /**
     * `checkGrammarClassDeclarationHeritageClauses`: the classes with an `@augments` tag that doesn't name the class
     * in the `extends` clause, and the start of the 8023 in `diagnostics`.
     */
    readonly unmatchedAugmentsTags: Inline<Pinned<Vec<[ClassId, u32]>>>,
    readonly ids: Inline<Pinned<Vec<u32>>>,
    readonly numbers: Inline<Pinned<Vec<number>>>,
    readonly pats: Inline<Pinned<Vec<Pat>>>,
    readonly patProps: Inline<Pinned<Vec<PatProp>>>,
    readonly patElems: Inline<Pinned<Vec<PatElem>>>,
    readonly params: Inline<Pinned<Vec<Param>>>,
    readonly typeParams: Inline<Pinned<Vec<TypeParam>>>,
    readonly classes: Inline<Pinned<Records<Class>>>,
    readonly interfaces: Inline<Pinned<Vec<Interface>>>,
    readonly aliases: Inline<Pinned<Vec<Alias>>>,
    readonly enums: Inline<Pinned<Vec<Enum>>>,
    readonly enumMembers: Inline<Pinned<Vec<EnumMember>>>,
    readonly modules: Inline<Pinned<Vec<Module>>>,
    readonly props: Inline<Pinned<Vec<Prop>>>,
    readonly varDecls: Inline<Pinned<Vec<VarDecl>>>,
    readonly calls: Inline<Pinned<Vec<Call>>>,
    readonly cases: Inline<Pinned<Vec<Case>>>,
    readonly jsx: Inline<Pinned<Vec<Jsx>>>,
    readonly imports: Inline<Pinned<Vec<Import>>>,
    readonly importSpecs: Inline<Pinned<Vec<ImportSpec>>>,
    readonly importEquals: Inline<Pinned<Vec<ImportEquals>>>,
    readonly exports: Inline<Pinned<Vec<Export>>>,
    readonly exportSpecs: Inline<Pinned<Vec<ExportSpec>>>,
    readonly tupleElems: Inline<Pinned<Vec<TupleElem>>>,
    readonly mapped: Inline<Pinned<Vec<Mapped>>>,
    readonly modifiers: Inline<Pinned<Vec<Modifier>>>,
    readonly names: Inline<Pinned<Vec<Name>>>,
    /** See node.rs. Set by `finishNodes`. */
    readonly bases: Inline<Lasting<u32[]>, 20>,
    readonly lazy: Inline<Pinned<LazyCells>>,
    /**
     * The position of each `Identifier` whose text is one of `Atom.is_keyword_identifier`, or the start of its parent
     * node. In the order the parser encountered them, including those in syntax it abandoned.
     */
    readonly keywordIdentifierPositions: Inline<Pinned<Vec<u32>>>,
    /** Parallel to `exprs`. Read it with `exprFlags`. */
    readonly exprFlags: Inline<Pinned<Buf>>,
    /** The parts of one template are contiguous. Read them with `templateParts`. */
    readonly templateParts: Inline<Pinned<Vec<TemplatePart>>>,
    /** Each `Template`, and each `String` that is the template of a tagged template, with the index of its first part. */
    readonly templatePartStarts: Inline<Pinned<Vec<[ExprId, u32]>>>,
    /** A `String` that is the value of a JSX attribute, and its run-time value where that differs from the `String`. */
    readonly jsxAttributeTexts: Inline<Pinned<Vec<[ExprId, SemaAtom]>>>,
    /** An `ExportStar` with `with { .. }`, and the `Object`. Ascending. */
    readonly exportStarAttributes: Inline<Pinned<Vec<[StmtId, ExprId]>>>,
    /** The position of each BigInt literal that is the name of a property, a class member or a binding element, and the name of the property at run time: `1` for `1n`, `16` for `0x10n`. */
    readonly bigintNames: Inline<Pinned<Vec<[u32, SemaAtom]>>>,
    /** The code of the file is strict mode code. `set_strict` and `reset_strict` change it. */
    public isStrict: boolean,
    /** The same as far as the file's own syntax says: a `"use strict"` directive or a module declaration. */
    public isStrictBySyntax: boolean,
  ) {}

  /** True if every node fits in a handle and every id fits in `ROW_BITS` bits. */
  hasRoomForHandles(): boolean {
    const rows =
      1 +
      this.exprs.length +
      this.stmts.length +
      this.types.length +
      this.pats.length +
      this.patProps.length +
      this.patElems.length +
      this.params.length +
      this.typeParams.length +
      this.members.length +
      this.props.length +
      this.varDecls.length +
      this.cases.length +
      this.enumMembers.length +
      this.importSpecs.length +
      this.exportSpecs.length +
      this.tupleElems.length +
      this.modifiers.length +
      this.names.length +
      this.parens.length;
    return rows + this.fns.length + this.classes.length + this.modules.length < 1 << ROW_BITS;
  }
}

/** The parser's output for one source file. */
export class FileInInArena implements Value {
  constructor(
    public exprs: Lasting<Expr[]>,
    public stmts: Lasting<Stmt[]>,
    public types: Lasting<TypeNode[]>,
    public fns: Lasting<Func[]>,
    public members: Lasting<Member[]>,
    public kind: FileKind,
    /**
     * `.js`, `.jsx`, `.mjs`, `.cjs`. Parsed like `.tsx`: TypeScript-only syntax is accepted and reported as an error
     * afterwards.
     */
    public isJs: boolean,
    /**
     * The file is parsed as Flow (`Dialect.flow`). Flow syntax that TypeScript lacks is represented with TypeScript's
     * nodes. `bun_sema_parser`'s `flow.rs` explains how. Only a formatter gets such a file.
     */
    public isFlow: boolean,
    /** `// @ts-check` (true) or `// @ts-nocheck` among the leading comments. The last one wins. */
    public checkDirective: boolean | null,
    /**
     * A module even without module syntax: by its extension, or because the options force every
     * file to be a module. Such a file can still be a CommonJS module.
     */
    public isForcedModule: boolean,
    /** A script for its project that a build runs as a module. Set by the loader. */
    public isScriptForProject: boolean,
    /** `isScriptForProject`, and what `bun run` drops of it stays global. Set by the loader. */
    public isScriptWithCode: boolean,
    public runsBesideLoader: boolean,
    public unknownImportsOfTexts: Pinned<Vec<ImportedName>> | null,
    /** The imports that bind the `require` of another file. Set by the loader. */
    public importedRequires: Pinned<Vec<ImportedRequire>> | null,
    public placesOfImportedRequires: Pinned<Vec<u32>> | null,
    /** The names of other files that hold a constant, among those that folding the file asked for. Set by the loader. */
    public importedConstants: Pinned<Vec<ImportedConstant>> | null,
    public textsOfDataFiles: Pinned<Vec<TextOfDataFile>> | null,
    /** Set by the loader. */
    public importedFileChangers: Pinned<Vec<ImportedFileChanger>> | null,
    /** Among those that `FileAnalysis.otherFileQueries` names. Set by the loader. */
    public textsOfOtherFiles: Pinned<Vec<TextOfOtherFile>> | null,
    public exportsThatOthersTouch: Pinned<Vec<SemaAtom>> | null,
    public textsWrittenByLoader: Pinned<Vec<TextWrittenByLoader>> | null,
    public functionsWrittenByLoader: Pinned<Vec<FunctionWrittenByLoader>> | null,
    public replacedEvaluations: Pinned<Vec<ReplacedEvaluation>> | null,
    /** Sorted by call and by start. */
    public knownEvaluations: Pinned<Vec<KnownEvaluation>> | null,
    public settledEvals: Pinned<Vec<CallId>> | null,
    /** Sorted by sequence and by start. */
    public copiedFactories: Pinned<Vec<CopiedFactory>> | null,
    /** Has a top-level `import` or `export`. */
    public hasModuleSyntax: boolean,
    /** The parser rejected the file, so the HIR is partial or empty. Only parse errors are reported for it. */
    public hasErrors: boolean,
    /**
     * The parser or the binder ran out of stack, so the HIR is partial or empty. The file is reported as not fully
     * checked and the exit code is 1.
     */
    public ranOutOfStack: boolean,
    /** `@d`: the decorated node, and the expression. In source order. */
    public decorators: Pinned<Vec<[DecoratorOwner, ExprId]>> | null,
    /** `experimentalDecorators` */
    public legacyDecorators: boolean,
    /**
     * Two parameters of a function or a signature may bind the same name. Only `bun_sema_parser` sets this, and it may
     * also set it for syntax that a speculative parse abandoned.
     */
    public mayBindAParameterTwice: boolean,
    /**
     * Bits of [`rare`]: syntax that almost no file has, which the parser notices along the way. Only `bun_sema_parser`
     * sets them, also for syntax that a speculative parse abandoned.
     */
    public rareSyntax: u32,
    /** Diagnostics produced while parsing the file. */
    public diagnostics: Cow<Lasting<Diagnostic[]>, Pinned<Records<Diagnostic>>>,
    /**
     * `hasParseDiagnostics`: the parser or the scanner reported an error. `grammarErrorOnNode` and the binder's checks
     * of reserved names then report nothing.
     */
    public hasParseDiagnostics: boolean,
    /** The number of pieces of type syntax the parser failed on. */
    public syntaxErrors: u32,
    /** The position where the first of either was detected. */
    public errorPos: u32,
    public sourceLen: u32,
    /**
     * The source text, byte for byte. Every position in this struct is an offset into it. Used for purely syntactic
     * questions (which modifier, the position of a token), and to display error locations. Empty for the default
     * library. The file's reader retains it or transfers ownership (`Host.read`), so it isn't copied.
     */
    public text: Cow<Bytes, Pinned<Buf>>,
    public body: IdList<StmtId>,
    /**
     * `/// <reference ... />`. The last field is the value of `resolution-mode=`, for a `types`
     * reference only.
     */
    public references: Pinned<Vec<[ReferenceKind, SemaAtom, u32, ResolutionMode]>> | null,
    /** `CommentDirectives`, in order. */
    public commentDirectives: Pinned<Vec<CommentDirective>> | null,
    /**
     * Each comment that begins with `IGNORE_COMMENT_MARKER`, in order: where the marker starts and where the comment
     * ends. They are kept where `comments` is dropped. The type checker doesn't read them.
     */
    public ignoreComments: Pinned<Vec<[u32, u32]>> | null,
    /**
     * Every `//` and `/* * /` comment, in order. Not a `#!` line. The HTML-like comments of a script (`<!--`, `-->`)
     * are only included if the parser was asked to attach comments.
     */
    public comments: Lasting<Comment[]>,
    /** See `mayMention`. `MENTIONED_BITS` bits, or empty if the parser doesn't record them. */
    public mentioned: Lasting<u64[]>,
    /** For each `with (e) statement`, the span of its statement, from right after the `)` to its end. */
    public withBodies: Pinned<Vec<[u32, u32]>> | null,
    /**
     * The `;` terminators that don't directly follow the previous token, as in `a() /* comment * / ;`. Each entry is
     * the offset of the `;` and the end of the previous token. Sorted. Only with `Options.attachComments`.
     */
    public detachedSemicolons: Pinned<Vec<[u32, u32]>> | null,
    /**
     * The position of the `{` of each function whose body is a block, except for a static block,
     * where it is the `anchor`. Sorted.
     */
    public bodyStarts: Lasting<[FnId, u32][]>,
    /**
     * The start of each token that follows a token the parser skipped in a list (`abortParsingListOrMoveToNextToken`).
     * Sorted.
     */
    public afterSkipped: Pinned<Vec<u32>> | null,
    /**
     * `node.Modifiers()` of a parameter, indexed by `ParamId`. See `paramModifiers`. Only as long as the last
     * parameter with modifiers requires, and empty in most files. It's a separate column instead of a field of `Param`
     * because few parameters have a modifier, and a field would cost every parameter.
     */
    public modifiersOfParams: Lasting<Span<ModifierId>[]>,
    /**
     * `node.Modifiers()` of the statements that have any, sorted by statement. Read it with `stmtModifiers`. Kept out
     * of `Stmt` because only one statement in forty has a modifier.
     */
    public modifiersOfStmts: Lasting<[StmtId, Span<ModifierId>][]>,
    /** `node.Modifiers()` of the members of object literals that have any. See `propModifiers`. Sorted. */
    public modifiersOfProps: Pinned<Vec<[PropId, Span<ModifierId>]>> | null,
    /**
     * The array and object literals whose closing bracket is missing: their start, and their end,
     * which is the end of the last token they consumed (`finishNode`). Sorted.
     */
    public unclosedLiterals: Pinned<Vec<[u32, u32]>> | null,
    /**
     * The decorators of missing declarations and of `this` parameters, which `checkDecorators`
     * never visits: the span from the start of the expression to the start of what follows the
     * decorators. The expressions are separate statements.
     */
    public strayDecorators: Pinned<Vec<[u32, u32]>> | null,
    /** The occurrences of module specifiers, except those of `import()`, which are expressions. */
    public specifierUses: Lasting<SpecifierUse[]>,
    /** The specifier of each `import.defer(..)`, and the position of the `)` of the call. */
    public deferredImportCalls: Pinned<Vec<[ExprId, u32]>> | null,
    /** The specifier of each `import<T>(..)`, and the type arguments. */
    public importCallTypeArgs: Pinned<Vec<[ExprId, IdList<TypeNodeId>]>> | null,
    /**
     * `with { .. }` of imports, exports and import types, in source order: the start of `with` or of the token that
     * replaces it, and the attributes as an `ExprKind.Object`.
     */
    public importAttributes: Pinned<Vec<[u32, ExprId]>> | null,
    /**
     * The module specifiers of imports and exports that aren't string literals. They're bound, but nothing in them is
     * checked.
     */
    public specifierExpressions: Pinned<Vec<ExprId>> | null,
    /** The ones that belong to `ExportDeclaration`s, each with its statement, whose `spec` is `NONE`. */
    public exportsFromExpressions: Pinned<Vec<[StmtId, ExprId]>> | null,
    /**
     * `ParenthesizedExpression`: the inner expression, the start and the end of the parentheses.
     * Ordered by expression, and for nested parentheses around one expression innermost first.
     */
    public parens: Lasting<[ExprId, u32, u32][]>,
    /**
     * `x!!!` is one `NonNull`, which ends at the last `!`. The parser reads a run of `!` in a loop, so nothing bounds
     * its length, and `x!!` has the type of `x!`. These are the run's other `NonNullExpression`s: the `NonNull`, and
     * where each ends. Ordered by expression, innermost first.
     */
    public nonNullEnds: Pinned<Vec<[ExprId, u32]>> | null,
    /** Name positions of the `Dot`s whose name starts more than 65,534 bytes before their end. Sorted by expression. */
    public farNames: Pinned<Vec<[ExprId, u32]>> | null,
    /**
     * `TaggedTemplateExpression.Template` of each tagged template, sorted by call. The call's `args` are its
     * substitutions.
     */
    public taggedTemplates: Pinned<Vec<[CallId, ExprId]>> | null,
    /**
     * `JsxExpression`: the inner expression, the start and the end of the braces. Ordered by
     * expression.
     */
    public jsxExpressions: Lasting<[ExprId, u32, u32][]>,
    /** The JSX pragmas from the leading comments of this file. */
    readonly jsxPragmas: Inline<Pinned<JsxPragmas>>,
    /**
     * The spans of the JSDoc comments of a JavaScript file. Sorted. A node whose position is
     * inside one is synthesized from a tag.
     */
    public jsdocComments: Pinned<Vec<[u32, u32]>> | null,
    /**
     * `TokenFlagsPrecedingJSDocLeadingAsterisks`: the `*` at the start of a line of a type in a JSDoc comment, which
     * the scanner skipped as trivia of the next token. Sorted.
     */
    public jsdocAsterisks: Pinned<Vec<u32>> | null,
    /**
     * The nodes that have JSDoc comments, in a JavaScript file where at least one has a `@satisfies` tag. Sorted by
     * `token`.
     */
    public jsdocHosts: Pinned<Vec<JsDocHost>> | null,
    /** The types of `@type` tags on nodes that have no field for a type. Sorted by owner. */
    public jsdocTypes: Pinned<Vec<[JsDocTypeOwner, TypeNodeId]>> | null,
    /**
     * `@public`, `@private`, `@protected`, `@readonly` and `@override` on an assignment: the assignment and the
     * modifiers. Sorted.
     */
    public jsdocModifiers: Pinned<Vec<[ExprId, Flags]>> | null,
    /**
     * `reparseJSDocComment`: the comment of the `@property` or `@param` tag that a member of a
     * type literal is synthesized from (`GetTextOfJSDocComment`). Sorted.
     */
    public jsdocMemberComments: Cow<Lasting<[MemberId, Bytes][]>, Pinned<Vec<[MemberId, Bytes]>>>,
    /**
     * `checkUnmatchedJSDocParameters`, the part that only needs syntax: the function and the diagnostic for the name
     * in its `@param` tag. 8024 and 8032 apply unless the function references `arguments`. 8029 applies if it does.
     */
    public jsdocParamErrors: Cow<Lasting<[FnId, Pinned<Diagnostic>][]>, Pinned<Vec<[FnId, Pinned<Diagnostic>]>>>,
    /**
     * The functions whose JSDoc comment has a `@param` tag with a name. `checkUnmatchedJSDocParameters` calls
     * `containsArgumentsReference` for each of them. The functions in `jsdocParamErrors` are among them, in the same
     * order.
     */
    public functionsWithParamTags: Pinned<Vec<FnId>> | null,
    /**
     * `checkGrammarClassDeclarationHeritageClauses`: the classes with an `@augments` tag that doesn't name the class
     * in the `extends` clause, and the start of the 8023 in `diagnostics`.
     */
    public unmatchedAugmentsTags: Pinned<Vec<[ClassId, u32]>> | null,
    public ids: Lasting<u32[]>,
    public numbers: Lasting<number[]>,
    public pats: Lasting<Pat[]>,
    public patProps: Lasting<PatProp[]>,
    public patElems: Lasting<PatElem[]>,
    public params: Lasting<Param[]>,
    public typeParams: Lasting<TypeParam[]>,
    public classes: Lasting<Class[]>,
    public interfaces: Lasting<Interface[]>,
    public aliases: Lasting<Alias[]>,
    public enums: Pinned<Vec<Enum>> | null,
    public enumMembers: Pinned<Vec<EnumMember>> | null,
    public modules: Pinned<Vec<Module>> | null,
    public props: Lasting<Prop[]>,
    public varDecls: Lasting<VarDecl[]>,
    public calls: Lasting<Call[]>,
    public cases: Lasting<Case[]>,
    public jsx: Pinned<Vec<Jsx>> | null,
    public imports: Lasting<Import[]>,
    public importSpecs: Lasting<ImportSpec[]>,
    public importEquals: Pinned<Vec<ImportEquals>> | null,
    public exports: Lasting<Export[]>,
    public exportSpecs: Lasting<ExportSpec[]>,
    public tupleElems: Pinned<Vec<TupleElem>> | null,
    public mapped: Pinned<Vec<Mapped>> | null,
    public modifiers: Lasting<Modifier[]>,
    public names: Lasting<Name[]>,
    /** See node.rs. Set by `finishNodes`. */
    readonly bases: Inline<Lasting<u32[]>, 20>,
    readonly lazy: Inline<Pinned<Lazy>>,
    /**
     * The position of each `Identifier` whose text is one of `Atom.is_keyword_identifier`, or the start of its parent
     * node. In the order the parser encountered them, including those in syntax it abandoned.
     */
    public keywordIdentifierPositions: Pinned<Vec<u32>> | null,
    /** Parallel to `exprs`. Read it with `exprFlags`. */
    public exprFlags: Bytes,
    /** The parts of one template are contiguous. Read them with `templateParts`. */
    public templateParts: Lasting<TemplatePart[]>,
    /** Each `Template`, and each `String` that is the template of a tagged template, with the index of its first part. */
    public templatePartStarts: Pinned<Vec<[ExprId, u32]>> | null,
    /** A `String` that is the value of a JSX attribute, and its run-time value where that differs from the `String`. */
    public jsxAttributeTexts: Pinned<Vec<[ExprId, SemaAtom]>> | null,
    /** An `ExportStar` with `with { .. }`, and the `Object`. Ascending. */
    public exportStarAttributes: Pinned<Vec<[StmtId, ExprId]>> | null,
    /** The position of each BigInt literal that is the name of a property, a class member or a binding element, and the name of the property at run time: `1` for `1n`, `16` for `0x10n`. */
    public bigintNames: Pinned<Vec<[u32, SemaAtom]>> | null,
    /** The code of the file is strict mode code. `set_strict` and `reset_strict` change it. */
    public isStrict: boolean,
    /** The same as far as the file's own syntax says: a `"use strict"` directive or a module declaration. */
    public isStrictBySyntax: boolean,
  ) {}

  moved(): FileInInArena {
    return new FileInInArena(
      this.exprs,
      this.stmts,
      this.types,
      this.fns,
      this.members,
      this.kind,
      this.isJs,
      this.isFlow,
      this.checkDirective,
      this.isForcedModule,
      this.isScriptForProject,
      this.isScriptWithCode,
      this.runsBesideLoader,
      this.unknownImportsOfTexts,
      this.importedRequires,
      this.placesOfImportedRequires,
      this.importedConstants,
      this.textsOfDataFiles,
      this.importedFileChangers,
      this.textsOfOtherFiles,
      this.exportsThatOthersTouch,
      this.textsWrittenByLoader,
      this.functionsWrittenByLoader,
      this.replacedEvaluations,
      this.knownEvaluations,
      this.settledEvals,
      this.copiedFactories,
      this.hasModuleSyntax,
      this.hasErrors,
      this.ranOutOfStack,
      this.decorators,
      this.legacyDecorators,
      this.mayBindAParameterTwice,
      this.rareSyntax,
      this.diagnostics,
      this.hasParseDiagnostics,
      this.syntaxErrors,
      this.errorPos,
      this.sourceLen,
      this.text,
      this.body,
      this.references,
      this.commentDirectives,
      this.ignoreComments,
      this.comments,
      this.mentioned,
      this.withBodies,
      this.detachedSemicolons,
      this.bodyStarts,
      this.afterSkipped,
      this.modifiersOfParams,
      this.modifiersOfStmts,
      this.modifiersOfProps,
      this.unclosedLiterals,
      this.strayDecorators,
      this.specifierUses,
      this.deferredImportCalls,
      this.importCallTypeArgs,
      this.importAttributes,
      this.specifierExpressions,
      this.exportsFromExpressions,
      this.parens,
      this.nonNullEnds,
      this.farNames,
      this.taggedTemplates,
      this.jsxExpressions,
      this.jsxPragmas.copy(),
      this.jsdocComments,
      this.jsdocAsterisks,
      this.jsdocHosts,
      this.jsdocTypes,
      this.jsdocModifiers,
      this.jsdocMemberComments,
      this.jsdocParamErrors,
      this.functionsWithParamTags,
      this.unmatchedAugmentsTags,
      this.ids,
      this.numbers,
      this.pats,
      this.patProps,
      this.patElems,
      this.params,
      this.typeParams,
      this.classes,
      this.interfaces,
      this.aliases,
      this.enums,
      this.enumMembers,
      this.modules,
      this.props,
      this.varDecls,
      this.calls,
      this.cases,
      this.jsx,
      this.imports,
      this.importSpecs,
      this.importEquals,
      this.exports,
      this.exportSpecs,
      this.tupleElems,
      this.mapped,
      this.modifiers,
      this.names,
      this.bases.slice(),
      this.lazy.moved(),
      this.keywordIdentifierPositions,
      this.exprFlags,
      this.templateParts,
      this.templatePartStarts,
      this.jsxAttributeTexts,
      this.exportStarAttributes,
      this.bigintNames,
      this.isStrict,
      this.isStrictBySyntax,
    );
  }

  become(this: Pinned<FileInInArena>, other: FileInInArena): void {
    this.exprs = other.exprs;
    this.stmts = other.stmts;
    this.types = other.types;
    this.fns = other.fns;
    this.members = other.members;
    this.kind = other.kind;
    this.isJs = other.isJs;
    this.isFlow = other.isFlow;
    this.checkDirective = other.checkDirective;
    this.isForcedModule = other.isForcedModule;
    this.isScriptForProject = other.isScriptForProject;
    this.isScriptWithCode = other.isScriptWithCode;
    this.runsBesideLoader = other.runsBesideLoader;
    this.unknownImportsOfTexts = other.unknownImportsOfTexts;
    this.importedRequires = other.importedRequires;
    this.placesOfImportedRequires = other.placesOfImportedRequires;
    this.importedConstants = other.importedConstants;
    this.textsOfDataFiles = other.textsOfDataFiles;
    this.importedFileChangers = other.importedFileChangers;
    this.textsOfOtherFiles = other.textsOfOtherFiles;
    this.exportsThatOthersTouch = other.exportsThatOthersTouch;
    this.textsWrittenByLoader = other.textsWrittenByLoader;
    this.functionsWrittenByLoader = other.functionsWrittenByLoader;
    this.replacedEvaluations = other.replacedEvaluations;
    this.knownEvaluations = other.knownEvaluations;
    this.settledEvals = other.settledEvals;
    this.copiedFactories = other.copiedFactories;
    this.hasModuleSyntax = other.hasModuleSyntax;
    this.hasErrors = other.hasErrors;
    this.ranOutOfStack = other.ranOutOfStack;
    this.decorators = other.decorators;
    this.legacyDecorators = other.legacyDecorators;
    this.mayBindAParameterTwice = other.mayBindAParameterTwice;
    this.rareSyntax = other.rareSyntax;
    this.diagnostics = other.diagnostics;
    this.hasParseDiagnostics = other.hasParseDiagnostics;
    this.syntaxErrors = other.syntaxErrors;
    this.errorPos = other.errorPos;
    this.sourceLen = other.sourceLen;
    this.text = other.text;
    this.body = other.body;
    this.references = other.references;
    this.commentDirectives = other.commentDirectives;
    this.ignoreComments = other.ignoreComments;
    this.comments = other.comments;
    this.mentioned = other.mentioned;
    this.withBodies = other.withBodies;
    this.detachedSemicolons = other.detachedSemicolons;
    this.bodyStarts = other.bodyStarts;
    this.afterSkipped = other.afterSkipped;
    this.modifiersOfParams = other.modifiersOfParams;
    this.modifiersOfStmts = other.modifiersOfStmts;
    this.modifiersOfProps = other.modifiersOfProps;
    this.unclosedLiterals = other.unclosedLiterals;
    this.strayDecorators = other.strayDecorators;
    this.specifierUses = other.specifierUses;
    this.deferredImportCalls = other.deferredImportCalls;
    this.importCallTypeArgs = other.importCallTypeArgs;
    this.importAttributes = other.importAttributes;
    this.specifierExpressions = other.specifierExpressions;
    this.exportsFromExpressions = other.exportsFromExpressions;
    this.parens = other.parens;
    this.nonNullEnds = other.nonNullEnds;
    this.farNames = other.farNames;
    this.taggedTemplates = other.taggedTemplates;
    this.jsxExpressions = other.jsxExpressions;
    this.jsxPragmas.become(other.jsxPragmas);
    this.jsdocComments = other.jsdocComments;
    this.jsdocAsterisks = other.jsdocAsterisks;
    this.jsdocHosts = other.jsdocHosts;
    this.jsdocTypes = other.jsdocTypes;
    this.jsdocModifiers = other.jsdocModifiers;
    this.jsdocMemberComments = other.jsdocMemberComments;
    this.jsdocParamErrors = other.jsdocParamErrors;
    this.functionsWithParamTags = other.functionsWithParamTags;
    this.unmatchedAugmentsTags = other.unmatchedAugmentsTags;
    this.ids = other.ids;
    this.numbers = other.numbers;
    this.pats = other.pats;
    this.patProps = other.patProps;
    this.patElems = other.patElems;
    this.params = other.params;
    this.typeParams = other.typeParams;
    this.classes = other.classes;
    this.interfaces = other.interfaces;
    this.aliases = other.aliases;
    this.enums = other.enums;
    this.enumMembers = other.enumMembers;
    this.modules = other.modules;
    this.props = other.props;
    this.varDecls = other.varDecls;
    this.calls = other.calls;
    this.cases = other.cases;
    this.jsx = other.jsx;
    this.imports = other.imports;
    this.importSpecs = other.importSpecs;
    this.importEquals = other.importEquals;
    this.exports = other.exports;
    this.exportSpecs = other.exportSpecs;
    this.tupleElems = other.tupleElems;
    this.mapped = other.mapped;
    this.modifiers = other.modifiers;
    this.names = other.names;
    copyOver(this.bases, 0, other.bases);
    this.lazy.become(other.lazy);
    this.keywordIdentifierPositions = other.keywordIdentifierPositions;
    this.exprFlags = other.exprFlags;
    this.templateParts = other.templateParts;
    this.templatePartStarts = other.templatePartStarts;
    this.jsxAttributeTexts = other.jsxAttributeTexts;
    this.exportStarAttributes = other.exportStarAttributes;
    this.bigintNames = other.bigintNames;
    this.isStrict = other.isStrict;
    this.isStrictBySyntax = other.isStrictBySyntax;
  }

  swapWith(this: Pinned<FileInInArena>, other: Pinned<FileInInArena>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  /** True if every node fits in a handle and every id fits in `ROW_BITS` bits. */
  hasRoomForHandles(this: Pinned<FileInInArena>): boolean {
    const list = this.enumMembers;
    const x =
      1 +
      this.exprs.length +
      this.stmts.length +
      this.types.length +
      this.pats.length +
      this.patProps.length +
      this.patElems.length +
      this.params.length +
      this.typeParams.length +
      this.members.length +
      this.props.length +
      this.varDecls.length +
      this.cases.length +
      (list !== null ? list.all() : []).length +
      this.importSpecs.length +
      this.exportSpecs.length;
    const tupleElems = this.tupleElems;
    const rows: usize =
      x + (tupleElems !== null ? tupleElems.all() : []).length + this.modifiers.length + this.names.length + this.parens.length;
    const modules = this.modules;
    return rows + this.fns.length + this.classes.length + (modules !== null ? modules.all() : []).length < 1 << ROW_BITS;
  }

  nodeBases(this: Pinned<FileInInArena>): Lasting<u32[]> {
    if (!this.hasRoomForHandles()) unreachable();
    const bases = filled20U32(1);
    bases[1] = (bases[0] + this.exprs.length) >>> 0;
    bases[2] = (bases[1] + this.stmts.length) >>> 0;
    bases[3] = (bases[2] + this.types.length) >>> 0;
    bases[4] = (bases[3] + this.pats.length) >>> 0;
    bases[5] = (bases[4] + this.patProps.length) >>> 0;
    bases[6] = (bases[5] + this.patElems.length) >>> 0;
    bases[7] = (bases[6] + this.params.length) >>> 0;
    bases[8] = (bases[7] + this.typeParams.length) >>> 0;
    bases[9] = (bases[8] + this.members.length) >>> 0;
    bases[10] = (bases[9] + this.props.length) >>> 0;
    bases[11] = (bases[10] + this.varDecls.length) >>> 0;
    bases[12] = (bases[11] + this.cases.length) >>> 0;
    const list = this.enumMembers;
    const next = (bases[12] + (list !== null ? list.all() : []).length) >>> 0;
    bases[13] = next;
    bases[14] = (bases[13] + this.importSpecs.length) >>> 0;
    bases[15] = (bases[14] + this.exportSpecs.length) >>> 0;
    const tupleElems = this.tupleElems;
    const next2 = (bases[15] + (tupleElems !== null ? tupleElems.all() : []).length) >>> 0;
    bases[16] = next2;
    bases[17] = (bases[16] + this.modifiers.length) >>> 0;
    bases[18] = (bases[17] + this.names.length) >>> 0;
    bases[19] = (bases[18] + this.parens.length) >>> 0;
    return copied20U32(bases);
  }

  data(this: Pinned<FileInInArena>, node: Node): NodeData {
    "use inline";
    const bases = this.bases;
    // Most queried nodes are expressions or statements.
    if ((node - bases[0]) >>> 0 < (bases[1] - bases[0]) >>> 0) return { kind: NodeDataKind.Expr, value: (node - bases[0]) >>> 0 };
    if ((node - bases[1]) >>> 0 < (bases[2] - bases[1]) >>> 0) return { kind: NodeDataKind.Stmt, value: (node - bases[1]) >>> 0 };
    return this.dataSlow(node);
  }

  /**
   * Passes the children of every HIR node to `v`, vector by vector, so that each loop is specialized to the
   * match arm of its own kind. `currentNode` is set to the node whose children are being passed. `open` is
   * where `v` collects the parts that have children.
   */
  childrenOfAllRows(this: Pinned<FileInInArena>, v: Pinned<Children<true>>, currentNode: Aim<u32>, open: Pinned<OpenParts>): void {
    const bases = this.bases;
    const end = this.exprs.length;
    for (let i = 0; i < end; i++) {
      const data: NodeData = { kind: NodeDataKind.Expr, value: i };
      const node = (bases[0] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end2 = this.stmts.length;
    for (let i = 0; i < end2; i++) {
      const data: NodeData = { kind: NodeDataKind.Stmt, value: i };
      const node = (bases[1] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end3 = this.types.length;
    for (let i = 0; i < end3; i++) {
      const data: NodeData = { kind: NodeDataKind.Type, value: i };
      const node = (bases[2] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end4 = this.pats.length;
    for (let i = 0; i < end4; i++) {
      const data: NodeData = { kind: NodeDataKind.Pat, value: i };
      const node = (bases[3] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end5 = this.patProps.length;
    for (let i = 0; i < end5; i++) {
      const data: NodeData = { kind: NodeDataKind.PatProp, value: i };
      const node = (bases[4] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end6 = this.patElems.length;
    for (let i = 0; i < end6; i++) {
      const data: NodeData = { kind: NodeDataKind.PatElem, value: i };
      const node = (bases[5] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end7 = this.params.length;
    for (let i = 0; i < end7; i++) {
      const data: NodeData = { kind: NodeDataKind.Param, value: i };
      const node = (bases[6] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end8 = this.typeParams.length;
    for (let i = 0; i < end8; i++) {
      const data: NodeData = { kind: NodeDataKind.TypeParam, value: i };
      const node = (bases[7] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end9 = this.members.length;
    for (let i = 0; i < end9; i++) {
      const data: NodeData = { kind: NodeDataKind.Member, value: i };
      const node = (bases[8] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end10 = this.props.length;
    for (let i = 0; i < end10; i++) {
      const data: NodeData = { kind: NodeDataKind.Prop, value: i };
      const node = (bases[9] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end11 = this.varDecls.length;
    for (let i = 0; i < end11; i++) {
      const data: NodeData = { kind: NodeDataKind.VarDecl, value: i };
      const node = (bases[10] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end12 = this.cases.length;
    for (let i = 0; i < end12; i++) {
      const data: NodeData = { kind: NodeDataKind.Case, value: i };
      const node = (bases[11] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const list = this.enumMembers;
    const end13 = (list !== null ? list.all() : []).length;
    for (let i = 0; i < end13; i++) {
      const data: NodeData = { kind: NodeDataKind.EnumMember, value: i };
      const node = (bases[12] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end14 = this.importSpecs.length;
    for (let i = 0; i < end14; i++) {
      const data: NodeData = { kind: NodeDataKind.ImportSpec, value: i };
      const node = (bases[13] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end15 = this.exportSpecs.length;
    for (let i = 0; i < end15; i++) {
      const data: NodeData = { kind: NodeDataKind.ExportSpec, value: i };
      const node = (bases[14] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const tupleElems = this.tupleElems;
    const end16 = (tupleElems !== null ? tupleElems.all() : []).length;
    for (let i = 0; i < end16; i++) {
      const data: NodeData = { kind: NodeDataKind.TupleElem, value: i };
      const node = (bases[15] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end17 = this.modifiers.length;
    for (let i = 0; i < end17; i++) {
      const data: NodeData = { kind: NodeDataKind.Modifier, value: i };
      const node = (bases[16] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end18 = this.names.length;
    for (let i = 0; i < end18; i++) {
      const data: NodeData = { kind: NodeDataKind.Name, value: i };
      const node = (bases[17] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    const end19 = this.parens.length;
    for (let i = 0; i < end19; i++) {
      const data: NodeData = { kind: NodeDataKind.Paren, value: i };
      const node = (bases[18] + i) >>> 0;
      if (this.mayHaveChildRows(data, node)) {
        aim<u32>(currentNode, node);
        v.children(data, node);
        v.childrenOfParts(currentNode, open);
      }
    }
    aim<u32>(currentNode, NODE_FILE);
    v.children({ kind: NodeDataKind.File }, NODE_FILE);
    v.childrenOfParts(currentNode, open);
  }

  dataSlow(this: Pinned<FileInInArena>, node: Node): NodeData {
    const bases = this.bases;
    if (node === NODE_FILE) return { kind: NodeDataKind.File };
    const nodePart = nodePart_205(node);
    if (nodePart !== null) return { kind: NodeDataKind.Part, first: nodePart, second: nodeRow(node) };
    const after = searchBy(bases, given => {
      if (given <= node) return -1;
      return 1;
    });
    let e: ThrownUsize;
    let result: usize;
    if (after instanceof ThrownUsize) {
      e = after;
      result = e.error;
    } else {
      result = after;
    }
    const vector = result - 1;
    const index = (node - bases[vector]) >>> 0;
    switch (vector) {
      case 0:
        return { kind: NodeDataKind.Expr, value: index };
      case 1:
        return { kind: NodeDataKind.Stmt, value: index };
      case 2:
        return { kind: NodeDataKind.Type, value: index };
      case 3:
        return { kind: NodeDataKind.Pat, value: index };
      case 4:
        return { kind: NodeDataKind.PatProp, value: index };
      case 5:
        return { kind: NodeDataKind.PatElem, value: index };
      case 6:
        return { kind: NodeDataKind.Param, value: index };
      case 7:
        return { kind: NodeDataKind.TypeParam, value: index };
      case 8:
        return { kind: NodeDataKind.Member, value: index };
      case 9:
        return { kind: NodeDataKind.Prop, value: index };
      case 10:
        return { kind: NodeDataKind.VarDecl, value: index };
      case 11:
        return { kind: NodeDataKind.Case, value: index };
      case 12:
        return { kind: NodeDataKind.EnumMember, value: index };
      case 13:
        return { kind: NodeDataKind.ImportSpec, value: index };
      case 14:
        return { kind: NodeDataKind.ExportSpec, value: index };
      case 15:
        return { kind: NodeDataKind.TupleElem, value: index };
      case 16:
        return { kind: NodeDataKind.Modifier, value: index };
      case 17:
        return { kind: NodeDataKind.Name, value: index };
      case 18:
        return { kind: NodeDataKind.Paren, value: index };
      default:
        return { kind: NodeDataKind.None };
    }
  }

  /** Returns the handle of the node that `id` is, or is the second HIR node of. */
  node<U>(this: Pinned<FileInInArena>, id: U, toNode: (aliasId: U, file: Pinned<FileInInArena>) => Node): Node {
    return toNode(id, this);
  }

  /** Returns the JSX element or fragment at `row`, if it's one. */
  jsxAt(this: Pinned<FileInInArena>, row: Node): Jsx | null {
    "use inline";
    const data = this.data(row);
    if (data.kind === NodeDataKind.Expr) {
      const e = data.value;
      const kind = this.exprs[e].kind;
      if (kind.kind === ExprKindTag.Jsx) {
        const j = kind.value;
        const list = this.jsx;
        return (list !== null ? list.all() : [])[j];
      }
      return null;
    }
    return null;
  }

  parents(this: Pinned<FileInInArena>): Parents {
    "use inline";
    const parents = this.lazy.cells.parentsAt[0];
    catchUp();
    return parents ?? this.initParents();
  }

  initParents(this: Pinned<FileInInArena>): Parents {
    "use cold";
    makeOnce(this.lazy.cells.parentsAt, 0, () => this.computeParents());
    return this.parents();
  }

  /** `node.Parent`. `NONE` for the file, and for a HIR node that's unreachable from the file. */
  parent(this: Pinned<FileInInArena>, node: Node): Node {
    "use inline";
    const all = this.parents().rows;
    if (node < all.length) {
      const parent = all[node];
      return parent;
    }
    return this.parentOfPart(node);
  }

  /**
   * The nearest node above `node` that can hold a declaration. A walk of these skips the operators of a long expression and
   * the tests of a long `else if`.
   */
  nearestHolder(this: Pinned<FileInInArena>, node: Node): Node {
    // Most are found in fewer steps than a table of the file is worth.
    let at: Node = this.parent(node);
    for (let i = 0; i < STEPS_WITHOUT_TABLE; i++) {
      if (!this.holdsNoDeclaration(at)) return at;
      at = this.parent(at);
    }
    if (this.holdsNoDeclaration(at)) return this.nearestHolders()[at];
    return at;
  }

  nearestHolders(this: Pinned<FileInInArena>): Lasting<Node[]> {
    makeOnce(this.lazy.cells.nearestHoldersAt, 0, () => this.computeNearestHolders());
    const holders = this.lazy.cells.nearestHoldersAt[0];
    catchUp();
    return holders ?? this.nearestHolders();
  }

  computeNearestHolders(this: Pinned<FileInInArena>): Lasting<Node[]> {
    const rows = this.parents().rows;
    const holders = pinned(vecOf(filled<u32>(rows.length, COMPUTE_NEAREST_HOLDERS_UNKNOWN)));
    const below = pinned(new Vec<usize>());
    const end = rows.length;
    for (let start = 0; start < end; start++) {
      let at: usize = start;
      let holder: Node;
      for (;;) {
        if (holders.room[at] !== COMPUTE_NEAREST_HOLDERS_UNKNOWN) {
          holder = holders.room[at];
          break;
        }
        below.push(at);
        const parent = rows[at];
        if (!this.holdsNoDeclaration(parent)) {
          holder = parent;
          break;
        }
        at = parent;
      }
      for (const node of below.drainFrom(0)) holders.room[node] = holder;
    }
    return holders.all();
  }

  holdsNoDeclaration(this: Pinned<FileInInArena>, node: Node): boolean {
    const data = this.data(node);
    if (data.kind === NodeDataKind.Expr || data.kind === NodeDataKind.Paren) return true;
    if (data.kind === NodeDataKind.Stmt) {
      const statement = data.value;
      const kind = this.stmts[statement].kind;
      if (kind.kind === StmtKindTag.If) {
        const { yes, no } = kind;
        if (stmtIdIsSome(yes)) {
          const kind = this.stmts[yes].kind;
          if (
            kind.kind === StmtKindTag.Enum ||
            kind.kind === StmtKindTag.Module ||
            kind.kind === StmtKindTag.Fn ||
            kind.kind === StmtKindTag.Class
          )
            return false;
        }
        const holds =
          stmtIdIsSome(no) &&
          holdsFor(
            this.stmts[no].kind,
            kind =>
              kind.kind === StmtKindTag.Enum ||
              kind.kind === StmtKindTag.Module ||
              kind.kind === StmtKindTag.Fn ||
              kind.kind === StmtKindTag.Class,
          );
        return !holds;
      }
      return false;
    }
    return false;
  }

  /** How many HIR nodes the most deeply nested one has above it. */
  deepestNesting(this: Pinned<FileInInArena>): u32 {
    const rows = this.parents().rows;
    const depths = pinned(vecOf<u32>(filled<u32>(rows.length, DEEPEST_NESTING_UNKNOWN)));
    const below = pinned(new Vec<usize>());
    let deepest: u32 = 0;
    const end = rows.length;
    for (let start = 0; start < end; start++) {
      let at: usize = start as usize;
      let x: u32 | null;
      for (;;) {
        if (depths.room[at] !== DEEPEST_NESTING_UNKNOWN) {
          x = depths.room[at];
          break;
        }
        below.push(at);
        let parent: Node = rows[at];
        // A part may be around its own HIR node (`Part.Span`).
        while (nodeIsSome(parent) && nodePart_205(parent) !== null) {
          parent = this.parentOfPart(parent);
        }
        if (parent === NODE_NONE) {
          x = null;
          break;
        }
        const parent2 = parent as u32;
        at = parent2;
      }
      let above: u32 | null = x;
      for (;;) {
        const node: usize | null = below.length > 0 ? below.pop() : null;
        if (node === null) break;
        const x: u32 | null = above;
        const depth = x !== null ? (x + 1) >>> 0 : 0;
        depths.room[node] = depth;
        above = depth;
      }
      deepest = Math.max(deepest, depths.room[start]);
    }
    return deepest;
  }

  parentOfPart(this: Pinned<FileInInArena>, node: Node): Node {
    const row = nodeRow(node);
    const nodePart = nodePart_205(node);
    if (nodePart === null) return NODE_NONE;
    if (nodePart !== null && (nodePart === Part.Span || nodePart === Part.Qualified || nodePart === Part.JsxExpression)) {
      const wrapperParents = this.parents().wrapperParents;
      const at = searchBy(wrapperParents, x => nodeCmp(x[0], node));
      // In the head of a `for`.
      return !(at instanceof ThrownUsize) ? wrapperParents[at][1] : NODE_NONE;
    }
    if (nodePart !== null && nodePart === Part.Base) return nodeWith(row, Part.Extends);
    if (nodePart !== null && nodePart === Part.NameLiteral) {
      if (this.data(row).kind === NodeDataKind.PatProp) return nodeWith(row, Part.PropertyName);
    }
    if (nodePart !== null && nodePart === Part.NameLiteral) return nodeWith(row, Part.Name);
    if (nodePart !== null && nodePart === Part.Operand) return nodeWith(row, Part.Literal);
    if (nodePart !== null && nodePart === Part.Tail) return nodeWith(row, Part.Span);
    if (nodePart !== null && (nodePart === Part.Namespace || nodePart === Part.LocalName)) {
      if (this.data(row).kind === NodeDataKind.Prop) return nodeWith(row, Part.Name);
    }
    if (nodePart !== null && nodePart === Part.Name) {
      const data = this.data(row);
      if (data.kind === NodeDataKind.Expr && this.exprs[data.value].kind.kind === ExprKindTag.AsConst) return nodeWith(row, Part.ConstType);
    }
    if (nodePart !== null && nodePart === Part.Name) {
      const data = this.data(row);
      if (data.kind === NodeDataKind.Expr && this.exprs[data.value].kind.kind === ExprKindTag.ImportCall)
        return nodeWith(row, Part.Keyword);
    }
    if (nodePart !== null && nodePart === Part.Specifier) {
      const data = this.data(row);
      if (data.kind === NodeDataKind.Stmt && this.stmts[data.value].kind.kind === StmtKindTag.ImportEquals)
        return nodeWith(row, Part.ModuleReference);
    }
    if (nodePart !== null && nodePart === Part.DeclarationList && this.isForInitializer(row)) return this.parent(row);
    if (nodePart !== null && nodePart === Part.Name) {
      const data = this.data(row);
      if (data.kind === NodeDataKind.Stmt && this.stmts[data.value].kind.kind === StmtKindTag.Import)
        return nodeWith(row, Part.ImportClause);
    }
    if (nodePart !== null && nodePart === Part.NamedBindings) return nodeWith(row, Part.ImportClause);
    if (nodePart !== null && nodePart === Part.BindingsName) {
      const data = this.data(row);
      if (data.kind === NodeDataKind.Stmt && this.stmts[data.value].kind.kind === StmtKindTag.Import)
        return nodeWith(row, Part.NamedBindings);
    }
    if (nodePart !== null && nodePart === Part.BindingsName) return nodeWith(row, Part.ExportClause);
    if (nodePart !== null && nodePart === Part.Attributes && this.withKind(row) !== Kind.JsxSelfClosingElement)
      return nodeWith(row, Part.Opening);
    return row;
  }

  /** True if the statement `row` is the contents of the head of its parent `for` statement. */
  isForInitializer(this: Pinned<FileInInArena>, row: Node): boolean {
    const data = this.data(row);
    const data2 = this.data(this.parent(row));
    if (data.kind === NodeDataKind.Stmt && data2.kind === NodeDataKind.Stmt) {
      const s = data.value;
      const above = data2.value;
      const kind = this.stmts[above].kind;
      switch (kind.kind) {
        case StmtKindTag.For: {
          const head = kind.init;
          if (head === s) return true;
          break;
        }
        case StmtKindTag.ForIn: {
          const head = kind.left;
          if (head === s) return true;
          break;
        }
        case StmtKindTag.ForOf: {
          const head = kind.left;
          if (head === s) return true;
          break;
        }
      }
      return false;
    }
    return false;
  }

  /** Half of all nodes are leaves, and the traversal doesn't need to revisit those. */
  mayHaveChildRows(this: Pinned<FileInInArena>, data: NodeData, node: Node): boolean {
    "use inline";
    switch (data.kind) {
      case NodeDataKind.Expr: {
        const e = data.value;
        const kind = this.exprs[e].kind;
        let holds: boolean;
        switch (kind.kind) {
          case ExprKindTag.Missing:
          case ExprKindTag.Ident:
          case ExprKindTag.PrivateIdentifier:
          case ExprKindTag.This:
          case ExprKindTag.Super:
          case ExprKindTag.Null:
          case ExprKindTag.True:
          case ExprKindTag.False:
          case ExprKindTag.Number:
          case ExprKindTag.String:
          case ExprKindTag.BigInt:
          case ExprKindTag.Regex:
          case ExprKindTag.JsxText:
          case ExprKindTag.ImportMeta:
          case ExprKindTag.NewTarget:
            holds = true;
            break;
          default:
            holds = false;
        }
        return !holds;
      }
      case NodeDataKind.Pat: {
        const p = data.value;
        const kind = this.pats[p].kind;
        return !(kind.kind === PatKindTag.Missing || kind.kind === PatKindTag.Ident);
      }
      case NodeDataKind.Type: {
        const t = data.value;
        const kind = this.types[t].kind;
        let holds: boolean;
        switch (kind.kind) {
          case TypeNodeKindTag.Keyword:
          case TypeNodeKindTag.StringLit:
          case TypeNodeKindTag.NumberLit:
          case TypeNodeKindTag.BigIntLit:
          case TypeNodeKindTag.BoolLit:
          case TypeNodeKindTag.UniqueSymbol:
            holds = true;
            break;
          default:
            holds = false;
        }
        return !holds;
      }
      case NodeDataKind.Modifier: {
        const m = data.value;
        if (this.modifiers[m].kind.kind === ModifierKindTag.Decorator) return true;
        // They're inserted between child and parent afterwards.
        return false;
      }
      case NodeDataKind.Name:
      case NodeDataKind.ImportSpec:
      case NodeDataKind.ExportSpec:
      case NodeDataKind.Paren:
        return false;
      case NodeDataKind.TupleElem:
        // An element that's only its type isn't a node, and comes after the tuple that contains the type.
        return tupleElemIdToNode(data.value, this) === node;
      case NodeDataKind.Part:
        switch (data.first) {
          case Part.Label:
          case Part.BindingsName:
          case Part.NameLiteral:
          case Part.Literal:
          case Part.Operand:
          case Part.Head:
          case Part.Tail:
          case Part.ConstType:
          case Part.Specifier:
          case Part.Keyword:
          case Part.Namespace:
          case Part.LocalName:
            return false;
          case Part.Name:
          case Part.PropertyName: {
            const row = data.second;
            if (this.keyOf(row)[0].kind === PropKeyKind.Computed) return true;
            return false;
          }
        }
        break;
    }
    return true;
  }

  /**
   * Computed lazily when the first parent is requested, which never happens for most files of a program. Iterates
   * over the HIR nodes in order instead of top-down from the file, which needs no stack and never visits a HIR node
   * twice. A HIR node is created after its children. So when two HIR nodes have the same child (a HIR node that
   * isn't a tsgo node, or that's unreachable, has the children of the node around it), the later one is the tsgo
   * node and overwrites the earlier one.
   */
  computeParents(this: Pinned<FileInInArena>): Parents {
    "use cold";
    const total = this.bases[VECTORS];
    const rows = pinned(vecOf(filled<u32>(total, NODE_NONE)));
    const wrapperParents = pinned(new Vec<[u32, u32]>());
    // The current HIR node or part, and the parts of that HIR node that have children.
    const open = pinned(OpenParts.default());
    const currentNode: Gc<Ref<u32>> = new Ref<u32>(NODE_NONE);
    const visitPart = (child: Node, part: Part, rows: Lasting<Node[]>): void => {
      const node = currentNode.value;
      // Derived from the HIR node.
      switch (part) {
        case Part.Span:
        case Part.Qualified:
        case Part.JsxExpression:
          wrapperParents.push([child, node]);
          break;
        case Part.DeclarationList:
          if (nodeRow(child) !== nodeRow(node)) {
            // In the head of a `for` it represents its HIR node, which isn't a tsgo node.
            rows[nodeRow(child)] = node;
            // The name of an expression or a statement is an identifier.
            return;
          }
          break;
        case Part.Name:
          if (nodeRow(child) < this.bases[2]) return;
          if (!this.mayHaveChildRows({ kind: NodeDataKind.Part, first: part, second: nodeRow(child) }, child)) return;
          break;
        case Part.PropertyName:
          if (!this.mayHaveChildRows({ kind: NodeDataKind.Part, first: part, second: nodeRow(child) }, child)) return;
          break;
        case Part.Label:
        case Part.BindingsName:
        case Part.NameLiteral:
        case Part.Literal:
        case Part.Operand:
        case Part.Head:
        case Part.Tail:
        case Part.ConstType:
        case Part.Specifier:
        case Part.Keyword:
        case Part.Namespace:
        case Part.LocalName:
          return;
      }
      open.push(child);
    };
    // Most children are HIR nodes. The parts are handled behind a `dyn`, so that the rest is small enough to inline.
    const visit = (child: Node): boolean => {
      const childPart = nodePart_205(child);
      if (childPart === null) rows.room[child] = currentNode.value;
      else visitPart(child, childPart, rows.all());
      return false;
    };
    const v = pinned(new Children<true>(this, visit, true));
    this.childrenOfAllRows(v, new ToRef<u32>(currentNode), open);
    // The parentheses are inserted afterwards, because their list is short, whereas a lookup in it for every
    // expression isn't cheap.
    const end = this.parens.length;
    for (let p = 0; p < end; p++) {
      const parentheses = parenIdRow(p, this);
      const inner = nodeRow(this.expression(parentheses));
      rows.room[parentheses] = rows.room[inner];
      if (nodeIsSome(rows.room[inner])) rows.room[inner] = parentheses;
    }
    // The later entry wins here too.
    if (
      !allFrom(1, wrapperParents.length, i => {
        const wrapperParent = wrapperParents.room[i - 1];
        const wrapperParentsWrapperParent = wrapperParents.room[i];
        return nodeCmp(wrapperParent[0], wrapperParentsWrapperParent[0]) <= 0;
      })
    ) {
      sharedSortByKey(
        wrapperParents.all(),
        given => {
          const inner = given[0];
          return inner;
        },
        u32Cmp,
      );
    }
    wrapperParents.dedupAt((i, k) => {
      const isSame = wrapperParents.room[i][0] === wrapperParents.room[k][0];
      if (isSame) wrapperParents.room[k] = wrapperParents.room[i];
      return isSame;
    });
    return new Parents(rows.all(), wrapperParents.all());
  }

  /** `FindAncestor` */
  findAncestor(this: Pinned<FileInInArena>, node: Node, found: (a: Node) => boolean): Node {
    while (nodeIsSome(node) && !found(node)) node = this.parent(node);
    return node;
  }

  /** `FunctionLikeData`: the `Func` of a function-like. */
  functionOf(this: Pinned<FileInInArena>, node: Node): FnId {
    const data = this.data(node);
    switch (data.kind) {
      case NodeDataKind.Expr: {
        const e = data.value;
        const kind = this.exprs[e].kind;
        if (kind.kind === ExprKindTag.Fn) return kind.value;
        return FN_ID_NONE;
      }
      case NodeDataKind.Stmt: {
        const s = data.value;
        const kind = this.stmts[s].kind;
        if (kind.kind === StmtKindTag.Fn) return kind.value;
        return FN_ID_NONE;
      }
      case NodeDataKind.Type: {
        const t = data.value;
        const kind = this.types[t].kind;
        if (kind.kind === TypeNodeKindTag.Fn) return kind.value;
        return FN_ID_NONE;
      }
      case NodeDataKind.Member: {
        const m = data.value;
        return this.members[m].func;
      }
      case NodeDataKind.Prop:
        return this.methodOf(data.value);
      default:
        return FN_ID_NONE;
    }
  }

  /** `ClassLikeData`: the `Class` of a class-like. */
  classOf(this: Pinned<FileInInArena>, node: Node): ClassId {
    const data = this.data(node);
    if (data.kind === NodeDataKind.Expr) {
      const e = data.value;
      const kind = this.exprs[e].kind;
      if (kind.kind === ExprKindTag.Class) return kind.value;
      return CLASS_ID_NONE;
    }
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      const kind = this.stmts[s].kind;
      if (kind.kind === StmtKindTag.Class) return kind.value;
      return CLASS_ID_NONE;
    }
    return CLASS_ID_NONE;
  }

  /** Returns the function of an object literal's method or accessor. */
  methodOf(this: Pinned<FileInInArena>, p: PropId): FnId {
    const at = this.props[p].value;
    const kind = this.props[p].kind;
    const exprKind = at < this.exprs.length ? this.exprs[at].kind : null;
    if (
      (kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) &&
      exprKind !== null &&
      exprKind.kind === ExprKindTag.Fn
    ) {
      return exprKind.value;
    }
    return FN_ID_NONE;
  }

  /** True for `<T>operand`, which starts before its operand (parentheses included), and false for `operand as T`. */
  isTypeAssertion(this: Pinned<FileInInArena>, e: ExprId, operand: ExprId): boolean {
    return this.exprs[e].pos < (openParenthesis(this, operand) ?? this.exprs[operand].pos);
  }

  /**
   * Returns the position of the `:` of the `JsxNamespacedName` that starts at `pos`, or `null` if the name there is
   * a plain identifier.
   */
  colonOfJsxName(this: Pinned<FileInInArena>, pos: u32): u32 | null {
    const colon = skipTrivia(cowDeref_U8s(this.text), jsxIdentifierEnd(cowDeref_U8s(this.text), pos));
    const all = cowDeref_U8s(this.text);
    return colon < all.length && all[colon] === ch(":") ? colon >>> 0 : null;
  }

  /**
   * True if the const assertion `e` was made from a `@type {const}` tag (`makeNewCast`), so nothing of it but its
   * operand is in the source.
   */
  isReparsedConstAssertion(this: Pinned<FileInInArena>, e: ExprId, operand: ExprId): boolean {
    const all = parenthesesAround(this, operand);
    const last = all.length > 0 ? all[all.length - 1] : null;
    const [pos, end]: [u32, u32] = last !== null ? [last[1], last[2]] : [this.exprs[operand].pos, this.exprs[operand].end];
    return this.exprs[e].pos === pos && this.exprs[e].end === end;
  }

  /**
   * True if `e` is a JSX tag name of the form `a:b`. Other strings are ruled out by position. A string literal
   * starts with its quote, and `JsxText` starts after a `>` or a `}`.
   */
  isNamespacedTagName(this: Pinned<FileInInArena>, e: ExprId): boolean {
    const pos = this.exprs[e].pos;
    const all = cowDeref_U8s(this.text);
    let holds = !(pos >= all.length || (pos < all.length && (all[pos] === 34 || all[pos] === 39 || all[pos] === 96 || all[pos] === 35)));
    if (holds) {
      const all = cowDeref_U8s(this.text);
      const to = skipTriviaBack(cowDeref_U8s(this.text), pos);
      holds = to > 0 && (all[to - 1] === 60 || all[to - 1] === 47);
    }
    return holds && this.colonOfJsxName(this.exprs[e].pos) !== null;
  }

  /**
   * True for the `import` of an `import.x` that's neither `import.meta` nor called. The keyword of a `MetaProperty`
   * isn't a node.
   */
  isImportKeyword(this: Pinned<FileInInArena>, e: ExprId): boolean {
    "use inline";
    if (this.exprs[e].kind.kind !== ExprKindTag.Missing) return false;
    const all = cowDeref_U8s(this.text);
    const from = this.exprs[e].pos;
    return from <= all.length && startsWithText(cut(all, from), "import");
  }

  /** `import.defer("m")` */
  isDeferredImportCall(this: Pinned<FileInInArena>, row: Node): boolean {
    const list = this.deferredImportCalls;
    if ((list !== null ? list.all() : []).length === 0) return false;
    const data = this.data(row);
    if (data.kind === NodeDataKind.Expr) {
      const e = data.value;
      const kind = this.exprs[e].kind;
      let holds: boolean = false;
      if (kind.kind === ExprKindTag.ImportCall) {
        const args = kind.args;
        const list = this.deferredImportCalls;
        const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
        if (all.some(x => x[0] === fileInIdAt(this, args, 0))) holds = true;
      }
      if (holds) return true;
    }
    return false;
  }

  isSelfClosing(this: Pinned<FileInInArena>, j: JsxId): boolean {
    const list = this.jsx;
    return exprIdIsSome((list !== null ? list.all() : [])[j].tag) && (this.jsx !== null ? this.jsx.all() : [])[j].closePos === 0xffffffff;
  }

  /** Returns the `B` of `namespace A.B`, which is the body of `A` without a block. */
  nestedNamespace(this: Pinned<FileInInArena>, m: ModuleId): StmtId | null {
    const list = this.modules;
    const pair = (list !== null ? list.all() : [])[m].body.range();
    const all = this.ids;
    const [from, to] = pair;
    let body = subarray(all, from, to);
    const left = body;
    if (left.length > 0) body = subarray(left, 1);
    const only = left.length > 0 ? left[0] : null;
    const left2 = body;
    if (left2.length > 0) body = subarray(left2, 1);
    if (only !== null && left2.length === 0 && isNestedNamespace(this, only)) return only;
    return null;
  }

  /** Returns the key of a member, property, binding element or enum member, and its syntactic form. */
  keyOf(this: Pinned<FileInInArena>, row: Node): [PropKey, NameKind] {
    const data = this.data(row);
    switch (data.kind) {
      case NodeDataKind.Member: {
        const m = data.value;
        const flags = this.members[m].flags;
        const isString = (flags & FLAGS_STRING_NAME) !== 0;
        const x = (flags & FLAGS_COMPUTED_NAME) !== 0;
        const kind =
          x && isString
            ? NameKind.ComputedString
            : x
              ? NameKind.ComputedNumber
              : !x && isString
                ? NameKind.StringLiteral
                : !x && (flags & FLAGS_LITERAL_NAME) !== 0
                  ? NameKind.NumericLiteral
                  : NameKind.Identifier;
        return [this.members[m].key, kind];
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        return [this.props[p].key, this.props[p].nameKind];
      }
      case NodeDataKind.PatProp: {
        const p = data.value;
        return [this.patProps[p].key, this.patProps[p].nameKind];
      }
      case NodeDataKind.EnumMember: {
        const m = data.value;
        const list = this.enumMembers;
        if (exprIdIsSome((list !== null ? list.all() : [])[m].computedName)) {
          const enumMembers = this.enumMembers;
          return [
            { kind: PropKeyKind.Computed, value: (enumMembers !== null ? enumMembers.all() : [])[m].computedName },
            NameKind.Identifier,
          ];
        }
        const m2 = data.value;
        const enumMembers = this.enumMembers;
        const propKey: PropKey = { kind: PropKeyKind.Name, value: (enumMembers !== null ? enumMembers.all() : [])[m2].name };
        const list2 = this.enumMembers;
        return [propKey, (list2 !== null ? list2.all() : [])[m2].nameKind];
      }
      default:
        return [{ kind: PropKeyKind.None }, NameKind.Identifier];
    }
  }

  /**
   * `node.Text()` for a name, an identifier or a string. Returns `NONE` if it has none, or if the HIR doesn't store
   * it.
   */
  withText(this: Pinned<FileInInArena>, node: Node): SemaAtom {
    const data = this.data(node);
    matched: {
      switch (data.kind) {
        case NodeDataKind.Expr: {
          const e = data.value;
          const kind = this.exprs[e].kind;
          switch (kind.kind) {
            case ExprKindTag.Ident:
              return kind.value;
            case ExprKindTag.PrivateIdentifier:
              return kind.value;
            case ExprKindTag.String:
              return kind.value;
            case ExprKindTag.JsxText:
              return kind.value;
            case ExprKindTag.BigInt:
              return kind.value;
            default:
              return ATOM_NONE;
          }
          break matched;
        }
        case NodeDataKind.Pat: {
          const p = data.value;
          const kind = this.pats[p].kind;
          if (kind.kind === PatKindTag.Ident) return kind.value;
          return ATOM_NONE;
        }
        case NodeDataKind.Name: {
          const n = data.value;
          return this.names[n].text;
        }
        case NodeDataKind.Part:
          switch (data.first) {
            case Part.Label: {
              const row = data.second;
              const data2 = this.data(row);
              const stmtKind = data2.kind === NodeDataKind.Stmt ? this.stmts[data2.value].kind : null;
              if (
                stmtKind !== null &&
                (stmtKind.kind === StmtKindTag.Labeled || stmtKind.kind === StmtKindTag.Break || stmtKind.kind === StmtKindTag.Continue)
              ) {
                const label =
                  stmtKind.kind === StmtKindTag.Labeled
                    ? stmtKind.label
                    : stmtKind.kind === StmtKindTag.Break
                      ? stmtKind.value
                      : stmtKind.kind === StmtKindTag.Continue
                        ? stmtKind.value
                        : unreachable();
                return label;
              }
              return ATOM_NONE;
            }
            case Part.Specifier: {
              const row = data.second;
              const data2 = this.data(row);
              const stmtKind = data2.kind === NodeDataKind.Stmt ? this.stmts[data2.value].kind : null;
              if (stmtKind !== null && stmtKind.kind === StmtKindTag.Import) {
                const i = stmtKind.value;
                return this.imports[i].spec;
              }
              if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportNamed) {
                const x = stmtKind.value;
                return this.exports[x].spec;
              }
              if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportStar) return stmtKind.spec;
              return ATOM_NONE;
            }
            case Part.BindingsName: {
              const row = data.second;
              const data2 = this.data(row);
              const stmtKind = data2.kind === NodeDataKind.Stmt ? this.stmts[data2.value].kind : null;
              if (stmtKind !== null && stmtKind.kind === StmtKindTag.Import) {
                const i = stmtKind.value;
                return this.imports[i].namespace;
              }
              if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportStar) return stmtKind.alias;
              return ATOM_NONE;
            }
            case Part.PropertyName: {
              const row = data.second;
              const data2 = this.data(row);
              if (data2.kind === NodeDataKind.ImportSpec) {
                const s = data2.value;
                return this.importSpecs[s].imported;
              }
              if (data2.kind === NodeDataKind.ExportSpec) {
                const s = data2.value;
                return this.exportSpecs[s].local;
              }
              return propKeyName(this.keyOf(row)[0]) ?? ATOM_NONE;
            }
            case Part.NameLiteral: {
              const row = data.second;
              return propKeyName(this.keyOf(row)[0]) ?? ATOM_NONE;
            }
            case Part.Name: {
              const row = data.second;
              const data2 = this.data(row);
              matched2: {
                switch (data2.kind) {
                  case NodeDataKind.Expr: {
                    const kind = fileInCheckedKind(this, data2.value);
                    switch (kind.kind) {
                      case ExprKindTag.Dot:
                        return kind.name;
                      case ExprKindTag.NewTarget:
                        return kind.value;
                      case ExprKindTag.AsConst:
                        return KNOWN_const;
                      case ExprKindTag.Fn: {
                        const f = kind.value;
                        return this.fns[f].name;
                      }
                      case ExprKindTag.Class: {
                        const c = kind.value;
                        return this.classes[c].name;
                      }
                      default:
                        return ATOM_NONE;
                    }
                    break matched2;
                  }
                  case NodeDataKind.Stmt: {
                    const s = data2.value;
                    const kind = this.stmts[s].kind;
                    switch (kind.kind) {
                      case StmtKindTag.Fn: {
                        const f = kind.value;
                        return this.fns[f].name;
                      }
                      case StmtKindTag.Class: {
                        const c = kind.value;
                        return this.classes[c].name;
                      }
                      case StmtKindTag.Interface: {
                        const i = kind.value;
                        return this.interfaces[i].name;
                      }
                      case StmtKindTag.TypeAlias: {
                        const a = kind.value;
                        return this.aliases[a].name;
                      }
                      case StmtKindTag.Enum: {
                        const e = kind.value;
                        const list = this.enums;
                        return (list !== null ? list.all() : [])[e].name;
                      }
                      case StmtKindTag.Module: {
                        const m = kind.value;
                        const list = this.modules;
                        const moduleName = (list !== null ? list.all() : [])[m].name;
                        if (moduleName.kind === ModuleNameKind.Ident || moduleName.kind === ModuleNameKind.String) return moduleName.value;
                        return global;
                      }
                      case StmtKindTag.ImportEquals: {
                        const i = kind.value;
                        const list = this.importEquals;
                        return (list !== null ? list.all() : [])[i].name;
                      }
                      case StmtKindTag.Import: {
                        const i = kind.value;
                        return this.imports[i].default_;
                      }
                      case StmtKindTag.ExportAsNamespace:
                        return kind.value;
                      default:
                        return ATOM_NONE;
                    }
                    break matched2;
                  }
                  case NodeDataKind.TypeParam: {
                    const p = data2.value;
                    return this.typeParams[p].name;
                  }
                  case NodeDataKind.Type: {
                    const t = data2.value;
                    const kind = this.types[t].kind;
                    if (kind.kind === TypeNodeKindTag.Predicate) return kind.param;
                    return ATOM_NONE;
                  }
                  case NodeDataKind.ImportSpec: {
                    const s = data2.value;
                    return this.importSpecs[s].local;
                  }
                  case NodeDataKind.ExportSpec: {
                    const s = data2.value;
                    return this.exportSpecs[s].exported;
                  }
                  case NodeDataKind.TupleElem: {
                    const e = data2.value;
                    const list = this.tupleElems;
                    return (list !== null ? list.all() : [])[e].name;
                  }
                }
                if (this.keyOf(row)[0].kind === PropKeyKind.None && this.withKind(node) === Kind.Identifier) return empty;
                return propKeyName(this.keyOf(row)[0]) ?? ATOM_NONE;
              }
              break matched;
            }
          }
          break;
      }
      return ATOM_NONE;
    }
  }

  /** `node.Name()` */
  withName(this: Pinned<FileInInArena>, node: Node): Node {
    const data = this.data(node);
    matched: {
      switch (data.kind) {
        case NodeDataKind.Expr: {
          const kind = fileInCheckedKind(this, data.value);
          switch (kind.kind) {
            case ExprKindTag.Dot:
            case ExprKindTag.ImportMeta:
            case ExprKindTag.NewTarget:
              return nodeWith(node, Part.Name);
            case ExprKindTag.Fn: {
              const f = kind.value;
              return atomIsSome(this.fns[f].name) ? nodeWith(node, Part.Name) : NODE_NONE;
            }
            case ExprKindTag.Class: {
              const c = kind.value;
              return atomIsSome(this.classes[c].name) ? nodeWith(node, Part.Name) : NODE_NONE;
            }
            default:
              return NODE_NONE;
          }
          break matched;
        }
        case NodeDataKind.Stmt: {
          const s = data.value;
          const kind = this.stmts[s].kind;
          switch (kind.kind) {
            case StmtKindTag.Fn: {
              const f = kind.value;
              return atomIsSome(this.fns[f].name) ? nodeWith(node, Part.Name) : NODE_NONE;
            }
            case StmtKindTag.Class: {
              const c = kind.value;
              return atomIsSome(this.classes[c].name) ? nodeWith(node, Part.Name) : NODE_NONE;
            }
            case StmtKindTag.Interface:
            case StmtKindTag.TypeAlias:
            case StmtKindTag.Enum:
            case StmtKindTag.Module:
            case StmtKindTag.ImportEquals:
            case StmtKindTag.ExportAsNamespace:
              return nodeWith(node, Part.Name);
            default:
              return NODE_NONE;
          }
          break matched;
        }
        case NodeDataKind.Member:
          return this.nameOfMember(data.value, node);
        case NodeDataKind.Prop:
          return this.nameOfProp(data.value, node);
        case NodeDataKind.EnumMember:
        case NodeDataKind.TypeParam:
        case NodeDataKind.ImportSpec:
        case NodeDataKind.ExportSpec:
          return nodeWith(node, Part.Name);
        case NodeDataKind.TupleElem: {
          const e = data.value;
          const list = this.tupleElems;
          const name = (list !== null ? list.all() : [])[e].name;
          return atomIsSome(name) ? nodeWith(node, Part.Name) : NODE_NONE;
        }
        case NodeDataKind.Param: {
          const p = data.value;
          return this.node<PatId>(this.params[p].pat, patIdToNode);
        }
        case NodeDataKind.VarDecl: {
          const d = data.value;
          return this.node<PatId>(this.varDecls[d].pat, patIdToNode);
        }
        case NodeDataKind.PatProp: {
          const p = data.value;
          return this.node<PatId>(this.patProps[p].value, patIdToNode);
        }
        case NodeDataKind.PatElem: {
          const e = data.value;
          return this.node<PatId>(this.patElems[e].pat, patIdToNode);
        }
        case NodeDataKind.Part:
          switch (data.first) {
            case Part.Qualified:
              return data.second;
            case Part.ImportClause: {
              const row = data.second;
              const data2 = this.data(row);
              if (data2.kind === NodeDataKind.Stmt) {
                const s = data2.value;
                const kind = this.stmts[s].kind;
                if (kind.kind === StmtKindTag.Import) {
                  const i = kind.value;
                  if (atomIsSome(this.imports[i].default_)) return nodeWith(row, Part.Name);
                }
                return NODE_NONE;
              }
              return NODE_NONE;
            }
            case Part.NamedBindings:
            case Part.ExportClause: {
              const row = data.second;
              const withKind = this.withKind(node);
              if (withKind === Kind.NamespaceImport || withKind === Kind.NamespaceExport) return nodeWith(row, Part.BindingsName);
              break;
            }
          }
          break;
      }
      return NODE_NONE;
    }
  }

  nameOfMember(this: Pinned<FileInInArena>, m: MemberId, node: Node): Node {
    "use inline";
    const kind = this.members[m].kind;
    if (kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter)
      return nodeWith(node, Part.Name);
    return NODE_NONE;
  }

  nameOfProp(this: Pinned<FileInInArena>, p: PropId, node: Node): Node {
    const kind = this.props[p].kind;
    if (kind === PropKind.Shorthand) {
      // The name of `{ a }` and of `{ a = 1 }` is an expression.
      const at = this.props[p].value;
      const exprKind = at < this.exprs.length ? this.exprs[at].kind : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Assign) {
        const target = exprKind.target;
        return this.node<ExprId>(target, exprIdToNode);
      }
      return this.node<ExprId>(this.props[p].value, exprIdToNode);
    }
    if (kind === PropKind.Spread) return NODE_NONE;
    return nodeWith(node, Part.Name);
  }

  /** `node.PropertyName()` */
  propertyName(this: Pinned<FileInInArena>, node: Node): Node {
    const data = this.data(node);
    let exists: boolean;
    switch (data.kind) {
      case NodeDataKind.ImportSpec: {
        const s = data.value;
        exists = this.importSpecs[s].importedPos !== this.importSpecs[s].pos;
        break;
      }
      case NodeDataKind.ExportSpec: {
        const s = data.value;
        exists = this.exportSpecs[s].localPos !== this.exportSpecs[s].pos;
        break;
      }
      case NodeDataKind.PatProp: {
        const p = data.value;
        // `parseObjectBindingElement`: only an identifier is a name without a property name.
        const name = this.pats[this.patProps[p].value];
        exists =
          this.patProps[p].key.kind !== PropKeyKind.None && (this.patProps[p].keyPos !== name.pos || name.kind.kind !== PatKindTag.Ident);
        break;
      }
      default:
        exists = false;
    }
    if (exists) return nodeWith(node, Part.PropertyName);
    return NODE_NONE;
  }

  /** `node.ForEachChild`: the children in source order, until `visit` returns true. */
  forEachChild(this: Pinned<FileInInArena>, node: Node, visit: (a: Node) => boolean): boolean {
    const v = pinned(new Children<false>(this, visit, false));
    return v.children(this.data(node), node);
  }

  /** Computes the data that `node` and `data` read. No HIR node is added afterwards. */
  finishNodes(this: Pinned<FileInInArena>): void {
    copyOver(this.bases, 0, this.nodeBases());
  }

  owners(this: Pinned<FileInInArena>): Owners {
    "use inline";
    const isSet = this.lazy.cells.ownersAt[0] !== null;
    catchUp();
    if (isSet) {
      const owners = this.lazy.cells.ownersAt[0]!;
      return owners;
    }
    return this.initOwners();
  }

  initOwners(this: Pinned<FileInInArena>): Owners {
    "use cold";
    makeOnce(this.lazy.cells.ownersAt, 0, () => this.computeOwners());
    catchUp();
    return this.lazy.cells.ownersAt[0]!;
  }

  /** Computed lazily when the first owner is requested. A linter without type information never requests one. */
  computeOwners(this: Pinned<FileInInArena>): Owners {
    "use cold";
    const fnNodes = pinned(vecOf(shelves().words.take(this.fns.length).fill(NODE_NONE)));
    const classNodes = pinned(vecOf<u32>(filled<u32>(this.classes.length, NODE_NONE)));
    const all = this.stmts;
    for (let i = 0; i < all.length; i++) {
      const statement = all[i];
      const kind = statement.kind;
      if (kind.kind === StmtKindTag.Fn) {
        const f = kind.value;
        fnNodes.room[f] = stmtIdRow(i >>> 0, this);
      } else if (kind.kind === StmtKindTag.Class) {
        const c = kind.value;
        classNodes.room[c] = stmtIdRow(i >>> 0, this);
      }
    }
    const members = this.members;
    for (let i = 0; i < members.length; i++) {
      const member = members[i];
      if (fnIdIsSome(member.func)) fnNodes.room[member.func] = memberIdRow(i >>> 0, this);
    }
    const types = this.types;
    for (let i = 0; i < types.length; i++) {
      const ty = types[i];
      const kind = ty.kind;
      if (kind.kind === TypeNodeKindTag.Fn) {
        const f = kind.value;
        fnNodes.room[f] = typeNodeIdRow(i >>> 0, this);
      }
    }
    const end = this.props.length;
    for (let i = 0; i < end; i++) {
      const method = this.methodOf(i);
      if (fnIdIsSome(method)) fnNodes.room[method] = propIdRow(i, this);
    }
    const exprs = this.exprs;
    for (let i = 0; i < exprs.length; i++) {
      const kind = exprs[i].kind;
      if (kind.kind === ExprKindTag.Fn && nodeIsNone(fnNodes.room[kind.value])) {
        const f = kind.value;
        fnNodes.room[f] = exprIdRow(i >>> 0, this);
      } else if (kind.kind === ExprKindTag.Class) {
        const c = kind.value;
        classNodes.room[c] = exprIdRow(i >>> 0, this);
      }
    }
    return new Owners(fnNodes.all(), classNodes.all());
  }

  /** `node.Kind` */
  withKind(this: Pinned<FileInInArena>, node: Node): Kind {
    "use inline";
    const all = this.knownKinds();
    const hasKnown = node < all.length;
    if (!hasKnown || (hasKnown && all[node] === 0)) return this.computeKind(node);
    const kind = all[node];
    return kind < KIND_ALL.length ? KIND_ALL[kind] : Kind.Unknown;
  }

  /** Returns the kind of each HIR node that `kind` has computed, and 0, which is `Kind.Unknown`, for the others. */
  knownKinds(this: Pinned<FileInInArena>): Lasting<u16[]> {
    "use inline";
    const kinds = this.lazy.cells.kindsAt[0];
    catchUp();
    return kinds ?? this.initKnownKinds();
  }

  initKnownKinds(this: Pinned<FileInInArena>): Lasting<u16[]> {
    "use cold";
    const total = this.bases[VECTORS];
    makeOnce(this.lazy.cells.kindsAt, 0, () => semaUtilMemoryAtomicZeroedSliceInZeroed149029(total));
    return this.knownKinds();
  }

  computeKind(this: Pinned<FileInInArena>, node: Node): Kind {
    "use cold";
    const nodePart = nodePart_205(node);
    if (nodePart !== null) return this.kindOfPart(nodePart, nodeRow(node));
    const kind = this.kindFromHir(node);
    const all = this.knownKinds();
    if (node < all.length) all[node] = kind;
    return kind;
  }

  kindFromHir(this: Pinned<FileInInArena>, node: Node): Kind {
    const data = this.data(node);
    switch (data.kind) {
      case NodeDataKind.None:
        return Kind.Unknown;
      case NodeDataKind.File:
        return Kind.SourceFile;
      case NodeDataKind.Part: {
        const { first: part, second: row } = data;
        return this.kindOfPart(part, row);
      }
      case NodeDataKind.Expr:
        return this.kindOfExpr(data.value, node);
      case NodeDataKind.Stmt:
        return this.kindOfStmt(data.value);
      case NodeDataKind.Type:
        return this.kindOfType(data.value, node);
      case NodeDataKind.Pat: {
        const p = data.value;
        switch (this.pats[p].kind.kind) {
          case PatKindTag.Missing:
            return Kind.OmittedExpression;
          case PatKindTag.Ident:
            return Kind.Identifier;
          case PatKindTag.Object:
            return Kind.ObjectBindingPattern;
          case PatKindTag.Array:
            return Kind.ArrayBindingPattern;
        }
        unreachable();
      }
      case NodeDataKind.PatElem: {
        const e = data.value;
        if (this.pats[this.patElems[e].pat].kind.kind === PatKindTag.Missing) return Kind.OmittedExpression;
        return Kind.BindingElement;
      }
      case NodeDataKind.PatProp:
        return Kind.BindingElement;
      case NodeDataKind.Param:
        return Kind.Parameter;
      case NodeDataKind.TypeParam:
        return Kind.TypeParameter;
      case NodeDataKind.Member: {
        const m = data.value;
        const isInClass = (): boolean => classIdIsSome(this.classOf(this.parent(node)));
        return kindOfMember(this.members[m].kind, isInClass);
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        const isAttribute = this.props[p].nameKind === NameKind.Jsx;
        const kind = this.props[p].kind;
        switch (kind) {
          case PropKind.Spread:
            if (isAttribute) return Kind.JsxSpreadAttribute;
            break;
        }
        if (isAttribute) return Kind.JsxAttribute;
        switch (kind) {
          case PropKind.Init: {
            const list = this.importAttributes;
            if ((list !== null ? list.all() : []).length !== 0 && this.withKind(this.parent(node)) === Kind.ImportAttributes)
              return Kind.ImportAttribute;
            return Kind.PropertyAssignment;
          }
          case PropKind.Shorthand:
            return Kind.ShorthandPropertyAssignment;
          case PropKind.Spread:
            return Kind.SpreadAssignment;
          case PropKind.Method:
            return Kind.MethodDeclaration;
          case PropKind.Getter:
            return Kind.GetAccessor;
          default:
            return Kind.SetAccessor;
        }
        break;
      }
      case NodeDataKind.VarDecl:
        return Kind.VariableDeclaration;
      case NodeDataKind.Case: {
        const c = data.value;
        if (exprIdIsNone(this.cases[c].test)) return Kind.DefaultClause;
        return Kind.CaseClause;
      }
      case NodeDataKind.EnumMember:
        return Kind.EnumMember;
      case NodeDataKind.ImportSpec:
        return Kind.ImportSpecifier;
      case NodeDataKind.ExportSpec:
        return Kind.ExportSpecifier;
      case NodeDataKind.TupleElem: {
        const e = data.value;
        const list = this.tupleElems;
        if (atomIsSome((list !== null ? list.all() : [])[e].name)) return Kind.NamedTupleMember;
        const e2 = data.value;
        const tupleElems = this.tupleElems;
        if ((tupleElems !== null ? tupleElems.all() : [])[e2].rest) return Kind.RestType;
        return Kind.OptionalType;
      }
      case NodeDataKind.Modifier: {
        const m = data.value;
        const kind = this.modifiers[m].kind;
        if (kind.kind === ModifierKindTag.Decorator) return Kind.Decorator;
        const flag = kind.value;
        return kindOfModifier(flag);
      }
      case NodeDataKind.Name:
        return Kind.Identifier;
      case NodeDataKind.Paren:
        return Kind.ParenthesizedExpression;
    }
    unreachable();
  }

  kindOfPart(this: Pinned<FileInInArena>, part: Part, row: Node): Kind {
    switch (part) {
      case Part.Name:
      case Part.PropertyName:
        return this.kindOfName(part, row);
      case Part.Label:
      case Part.BindingsName:
      case Part.Namespace:
      case Part.LocalName:
        return Kind.Identifier;
      case Part.NameLiteral:
        if (this.keyOf(row)[1] === NameKind.ComputedString) return Kind.StringLiteral;
        return Kind.NumericLiteral;
      case Part.Body: {
        const data = this.data(row);
        const stmtKind = data.kind === NodeDataKind.Stmt ? this.stmts[data.value].kind : null;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.Module) return Kind.ModuleBlock;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.Switch) return Kind.CaseBlock;
        return Kind.Block;
      }
      case Part.CatchClause:
        return Kind.CatchClause;
      case Part.Extends:
      case Part.Implements:
        return Kind.HeritageClause;
      case Part.Base:
        return Kind.ExpressionWithTypeArguments;
      case Part.DeclarationList:
        return Kind.VariableDeclarationList;
      case Part.ImportClause:
        return Kind.ImportClause;
      case Part.NamedBindings: {
        const data = this.data(row);
        const stmtKind = data.kind === NodeDataKind.Stmt ? this.stmts[data.value].kind : null;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.Import) {
          const i = stmtKind.value;
          if (atomIsSome(this.imports[i].namespace)) return Kind.NamespaceImport;
        }
        return Kind.NamedImports;
      }
      case Part.ExportClause: {
        const data = this.data(row);
        const stmtKind = data.kind === NodeDataKind.Stmt ? this.stmts[data.value].kind : null;
        if (stmtKind !== null && stmtKind.kind === StmtKindTag.ExportNamed) return Kind.NamedExports;
        return Kind.NamespaceExport;
      }
      case Part.ModuleReference:
        return Kind.ExternalModuleReference;
      case Part.Opening:
        if (this.withKind(row) === Kind.JsxFragment) return Kind.JsxOpeningFragment;
        return Kind.JsxOpeningElement;
      case Part.Closing:
        if (this.withKind(row) === Kind.JsxFragment) return Kind.JsxClosingFragment;
        return Kind.JsxClosingElement;
      case Part.Attributes:
        return Kind.JsxAttributes;
      case Part.Span:
        if (this.data(row).kind === NodeDataKind.Type) return Kind.TemplateLiteralTypeSpan;
        return Kind.TemplateSpan;
      case Part.Head:
        return Kind.TemplateHead;
      case Part.Tail: {
        const data = this.data(row);
        const data2 = this.data(this.parent(nodeWith(row, Part.Span)));
        if (data.kind === NodeDataKind.Expr && data2.kind === NodeDataKind.Expr) {
          const e = data.value;
          const template = data2.value;
          const kind = this.exprs[template].kind;
          if (kind.kind === ExprKindTag.Template) {
            const range = kind.exprs.range();
            const ids = this.ids;
            const [rangeFrom, to] = range;
            if (rangeFrom < to && exprIdFrom(ids[to - 1 - 0]) === e) return Kind.TemplateTail;
          }
        } else if (data.kind === NodeDataKind.Type && data2.kind === NodeDataKind.Type) {
          const t = data.value;
          const template = data2.value;
          const kind = this.types[template].kind;
          if (kind.kind === TypeNodeKindTag.Template) {
            const range = kind.types.range();
            const ids = this.ids;
            const [rangeFrom, to] = range;
            if (rangeFrom < to && typeNodeIdFrom(ids[to - 1 - 0]) === t) return Kind.TemplateTail;
          }
        } else {
          return Kind.TemplateTail;
        }
        return Kind.TemplateMiddle;
      }
      case Part.ConstType:
        return Kind.TypeReference;
      case Part.JsxExpression:
        return Kind.JsxExpression;
      case Part.Specifier:
        return Kind.StringLiteral;
      case Part.Keyword:
        switch (this.data(row).kind) {
          case NodeDataKind.Expr:
            if (this.isDeferredImportCall(row)) return Kind.MetaProperty;
            return Kind.ImportKeyword;
          case NodeDataKind.Type:
            return Kind.AssertsKeyword;
          default:
            return Kind.AwaitKeyword;
        }
        break;
      case Part.Literal:
      case Part.Operand: {
        const data = this.data(row);
        if (data.kind === NodeDataKind.Type) {
          const t = data.value;
          const kind = this.types[t].kind;
          switch (kind.kind) {
            case TypeNodeKindTag.Keyword:
              return Kind.NullKeyword;
            case TypeNodeKindTag.UniqueSymbol:
              return Kind.SymbolKeyword;
            case TypeNodeKindTag.BoolLit:
              if (kind.value) return Kind.TrueKeyword;
              if (!(kind.value as boolean)) return Kind.FalseKeyword;
              break;
            case TypeNodeKindTag.Template:
              return Kind.NoSubstitutionTemplateLiteral;
            case TypeNodeKindTag.StringLit: {
              const all = cowDeref_U8s(this.text);
              const at = this.types[t].pos;
              if (at < all.length && all[at] === ch("`")) return Kind.NoSubstitutionTemplateLiteral;
              return Kind.StringLiteral;
            }
            case TypeNodeKindTag.NumberLit: {
              const n = kind.value;
              if ((part as Part) === Part.Literal && numberIsSignNegative(+this.numbers[n])) return Kind.PrefixUnaryExpression;
              break;
            }
            case TypeNodeKindTag.BigIntLit:
              if (kind.negative && (part as Part) === Part.Literal) return Kind.PrefixUnaryExpression;
              return Kind.BigIntLiteral;
          }
          return Kind.NumericLiteral;
        }
        return Kind.Unknown;

        break;
      }
      default: {
        // The expression of an `ExpressionWithTypeArguments` is an expression.
        const enclosing = this.findAncestor(nodeWith(row, part), (n: Node): boolean => nodePart_205(n) !== Part.Qualified);
        if (this.withKind(enclosing) === Kind.ExpressionWithTypeArguments) return Kind.PropertyAccessExpression;
        return Kind.QualifiedName;
      }
    }
  }

  kindOfName(this: Pinned<FileInInArena>, part: Part, row: Node): Kind {
    const data = this.data(row);
    switch (data.kind) {
      case NodeDataKind.Expr: {
        const e = data.value;
        if (fileInCheckedKind(this, e).kind === ExprKindTag.Dot && isPrivateNameAt(this, fileInNamePos(this, e)))
          return Kind.PrivateIdentifier;
        return Kind.Identifier;
      }
      case NodeDataKind.Stmt: {
        const s = data.value;
        const kind = this.stmts[s].kind;
        if (kind.kind === StmtKindTag.Module) {
          const m = kind.value;
          const list = this.modules;
          const moduleName = (list !== null ? list.all() : [])[m].name;
          if (moduleName.kind === ModuleNameKind.String) return Kind.StringLiteral;
        }
        return Kind.Identifier;
      }
      case NodeDataKind.PatProp:
        if (part === Part.Name) return Kind.Identifier;
        break;
      case NodeDataKind.Type: {
        const t = data.value;
        const kind = this.types[t].kind;
        if (kind.kind === TypeNodeKindTag.Predicate && kind.param === KNOWN_this) return Kind.ThisType;
        return Kind.Identifier;
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        if (this.props[p].nameKind === NameKind.Jsx && this.colonOfJsxName(this.props[p].pos) !== null) return Kind.JsxNamespacedName;
        break;
      }
      case NodeDataKind.ImportSpec:
      case NodeDataKind.ExportSpec: {
        // `ModuleExportName`
        const all = cowDeref_U8s(this.text);
        const at = this.startOfPart(part, row);
        if (at < all.length && (all[at] === ch('"') || all[at] === ch("'"))) return Kind.StringLiteral;
        return Kind.Identifier;
      }
    }
    // `1n` as the name of a class member.
    const keyOf = this.keyOf(row);
    if (keyOf[0].kind === PropKeyKind.Private) return Kind.PrivateIdentifier;
    if (keyOf[0].kind === PropKeyKind.Computed || keyOf[1] === NameKind.ComputedString || keyOf[1] === NameKind.ComputedNumber)
      return Kind.ComputedPropertyName;
    if (keyOf[1] === NameKind.StringLiteral) return Kind.StringLiteral;
    if (keyOf[0].kind === PropKeyKind.None && keyOf[1] === NameKind.NumericLiteral) return Kind.BigIntLiteral;
    if (keyOf[1] === NameKind.NumericLiteral) return Kind.NumericLiteral;
    // A name that doesn't declare anything (`getDeclarationName`) is stored as no name.
    // The name of an `ImportAttribute`.
    const all = cowDeref_U8s(this.text);
    const at = this.startOfPart(part, row);
    if (at < all.length && all[at] === ch("#")) return Kind.PrivateIdentifier;
    if (at < all.length && all[at] >= ch("0") && all[at] <= ch("9")) return Kind.BigIntLiteral;
    if (at < all.length && (all[at] === ch('"') || all[at] === ch("'"))) return Kind.StringLiteral;
    return Kind.Identifier;
  }

  kindOfExpr(this: Pinned<FileInInArena>, e: ExprId, node: Node): Kind {
    // `parseDecoratedExpression`: decorators before something that isn't a class.
    const kind = fileInCheckedKind(this, e);
    switch (kind.kind) {
      case ExprKindTag.Missing: {
        const kind = (parent: ExprKind): boolean => {
          if (parent.kind === ExprKindTag.Array) return true;
          return false;
        };
        const data = this.data(this.parent(node));
        if (data.kind === NodeDataKind.Expr && kind(this.exprs[data.value].kind)) return Kind.OmittedExpression;
        const all = cowDeref_U8s(this.text);
        const at = this.exprs[e].pos;
        if (at < all.length && all[at] === ch("@")) return Kind.MissingDeclaration;
        // `typeof this.a` is an entity name.
        // The name of a tag.
        return Kind.Identifier;
      }
      case ExprKindTag.Ident:
        return Kind.Identifier;
      case ExprKindTag.This:
        if (this.isInTypeQuery(node)) return Kind.Identifier;
        return Kind.ThisKeyword;
      case ExprKindTag.Super:
        return Kind.SuperKeyword;
      case ExprKindTag.Null:
        return Kind.NullKeyword;
      case ExprKindTag.True:
        return Kind.TrueKeyword;
      case ExprKindTag.False:
        return Kind.FalseKeyword;
      case ExprKindTag.Number:
        return Kind.NumericLiteral;
      case ExprKindTag.PrivateIdentifier:
        return Kind.PrivateIdentifier;
      case ExprKindTag.String: {
        if (this.isNamespacedTagName(e)) return Kind.JsxNamespacedName;
        const list = this.jsx;
        if ((list !== null ? list.all() : []).length === 0) return this.kindOfStringLiteral(e);
        const part2 = nodePart_205(this.parent(node));
        if (part2 !== null && (part2 === Part.Opening || part2 === Part.Closing)) return Kind.Identifier;
        const data = this.data(this.parent(node));
        if (data.kind === NodeDataKind.Expr) {
          const parent = data.value;
          if (this.exprs[parent].kind.kind === ExprKindTag.Jsx) {
            const kind = this.exprs[parent].kind as ExprKind;
            if (kind.kind === ExprKindTag.Jsx) {
              const j = kind.value;
              const list = this.jsx;
              if ((list !== null ? list.all() : [])[j].tag === e) return Kind.Identifier;
            }
            return Kind.JsxText;
          }
        }
        return this.kindOfStringLiteral(e);
      }
      case ExprKindTag.JsxText:
        return Kind.JsxText;
      case ExprKindTag.BigInt:
        return Kind.BigIntLiteral;
      case ExprKindTag.Regex:
        return Kind.RegularExpressionLiteral;
      case ExprKindTag.Template:
        if (kind.exprs.isEmpty()) return Kind.NoSubstitutionTemplateLiteral;
        return Kind.TemplateExpression;
      case ExprKindTag.TaggedTemplate:
        return Kind.TaggedTemplateExpression;
      case ExprKindTag.Array:
        return Kind.ArrayLiteralExpression;
      case ExprKindTag.Object: {
        const list = this.importAttributes;
        const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
        if (all.some(x => x[1] === e)) return Kind.ImportAttributes;
        return Kind.ObjectLiteralExpression;
      }
      case ExprKindTag.Fn: {
        const f = kind.value;
        if (this.fns[f].kind === FnKind.Arrow) return Kind.ArrowFunction;
        return Kind.FunctionExpression;
      }
      case ExprKindTag.Class:
        return Kind.ClassExpression;
      case ExprKindTag.Dot:
        if (this.isImportKeyword(kind.obj)) return Kind.MetaProperty;
        if (!rangeSetIsEmpty(this.typeQueryRanges()) && this.isInTypeQuery(this.parent(node))) return Kind.QualifiedName;
        return Kind.PropertyAccessExpression;
      case ExprKindTag.Index:
        return Kind.ElementAccessExpression;
      case ExprKindTag.Call:
      case ExprKindTag.ImportCall:
        return Kind.CallExpression;
      case ExprKindTag.New:
        return Kind.NewExpression;
      case ExprKindTag.Unary:
        return KIND_OF_EXPR_TABLE[kind.op];
      case ExprKindTag.Binary:
      case ExprKindTag.Assign:
        return Kind.BinaryExpression;
      case ExprKindTag.Cond:
        return Kind.ConditionalExpression;
      case ExprKindTag.Spread:
        return Kind.SpreadElement;
      case ExprKindTag.Await:
        return Kind.AwaitExpression;
      case ExprKindTag.Yield:
        // `<T>e` starts before its operand, parentheses included.
        return Kind.YieldExpression;
      case ExprKindTag.As:
        if (this.isTypeAssertion(e, kind.expr)) return Kind.TypeAssertionExpression;
        return Kind.AsExpression;
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        if (this.isTypeAssertion(e, expr)) return Kind.TypeAssertionExpression;
        return Kind.AsExpression;
      }
      case ExprKindTag.Satisfies:
        return Kind.SatisfiesExpression;
      case ExprKindTag.NonNull:
        return Kind.NonNullExpression;
      case ExprKindTag.Instantiation:
        return Kind.ExpressionWithTypeArguments;
      case ExprKindTag.Jsx: {
        const j = kind.value;
        const list = this.jsx;
        if (exprIdIsNone((list !== null ? list.all() : [])[j].tag)) return Kind.JsxFragment;
        if (this.isSelfClosing(kind.value)) return Kind.JsxSelfClosingElement;
        return Kind.JsxElement;
      }
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget:
        return Kind.MetaProperty;
    }
  }

  kindOfStringLiteral(this: Pinned<FileInInArena>, e: ExprId): Kind {
    const all = cowDeref_U8s(this.text);
    const at = this.exprs[e].pos;
    if (at < all.length && all[at] === ch("`")) return Kind.NoSubstitutionTemplateLiteral;
    return Kind.StringLiteral;
  }

  kindOfStmt(this: Pinned<FileInInArena>, s: StmtId): Kind {
    const kind = this.stmts[s].kind;
    switch (kind.kind) {
      case StmtKindTag.Empty:
        return Kind.EmptyStatement;
      case StmtKindTag.Debugger:
        return Kind.DebuggerStatement;
      case StmtKindTag.Expr:
      case StmtKindTag.Directive:
        // `parseJSONText`
        return Kind.ExpressionStatement;
      case StmtKindTag.Var:
        return Kind.VariableStatement;
      case StmtKindTag.Fn:
        return Kind.FunctionDeclaration;
      case StmtKindTag.Class:
        return Kind.ClassDeclaration;
      case StmtKindTag.Interface:
        return Kind.InterfaceDeclaration;
      case StmtKindTag.TypeAlias: {
        const a = kind.value;
        if ((this.aliases[a].flags & FLAGS_REPARSED) !== 0) return Kind.JSTypeAliasDeclaration;
        return Kind.TypeAliasDeclaration;
      }
      case StmtKindTag.Enum:
        return Kind.EnumDeclaration;
      case StmtKindTag.Module:
        return Kind.ModuleDeclaration;
      case StmtKindTag.Return:
        return Kind.ReturnStatement;
      case StmtKindTag.If:
        return Kind.IfStatement;
      case StmtKindTag.For:
        return Kind.ForStatement;
      case StmtKindTag.ForIn:
        return Kind.ForInStatement;
      case StmtKindTag.ForOf:
        return Kind.ForOfStatement;
      case StmtKindTag.While:
        return Kind.WhileStatement;
      case StmtKindTag.DoWhile:
        return Kind.DoStatement;
      case StmtKindTag.With:
        return Kind.WithStatement;
      case StmtKindTag.Block:
        return Kind.Block;
      case StmtKindTag.Switch:
        return Kind.SwitchStatement;
      case StmtKindTag.Try:
        return Kind.TryStatement;
      case StmtKindTag.Throw:
        return Kind.ThrowStatement;
      case StmtKindTag.Break:
        return Kind.BreakStatement;
      case StmtKindTag.Continue:
        return Kind.ContinueStatement;
      case StmtKindTag.Labeled:
        return Kind.LabeledStatement;
      case StmtKindTag.Import:
        return Kind.ImportDeclaration;
      case StmtKindTag.ImportEquals:
        return Kind.ImportEqualsDeclaration;
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar:
        return Kind.ExportDeclaration;
      case StmtKindTag.ExportAssign:
        if (this.kind === FileKind.Json) return Kind.ExpressionStatement;
        return Kind.ExportAssignment;
      case StmtKindTag.ExportDefault:
        return Kind.ExportAssignment;
      case StmtKindTag.ExportAsNamespace:
        return Kind.NamespaceExportDeclaration;
    }
  }

  kindOfType(this: Pinned<FileInInArena>, t: TypeNodeId, node: Node): Kind {
    const kind = this.types[t].kind;
    switch (kind.kind) {
      case TypeNodeKindTag.Error:
        return Kind.Unknown;
      case TypeNodeKindTag.Heritage:
        // An element of a heritage clause has the same syntax as a type reference.
        return Kind.ExpressionWithTypeArguments;
      case TypeNodeKindTag.Keyword: {
        const keyword = kind.value;
        return KIND_OF_TYPE_TABLE[keyword];
      }
      case TypeNodeKindTag.Ref: {
        const part2 = nodePart_205(this.parent(node));
        if (part2 !== null && (part2 === Part.Extends || part2 === Part.Implements)) return Kind.ExpressionWithTypeArguments;
        return Kind.TypeReference;
      }
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
        return Kind.LiteralType;
      case TypeNodeKindTag.Template:
        if (kind.types.isEmpty()) return Kind.LiteralType;
        return Kind.TemplateLiteralType;
      case TypeNodeKindTag.Array:
        return Kind.ArrayType;
      case TypeNodeKindTag.Tuple:
        return Kind.TupleType;
      case TypeNodeKindTag.Union:
        return Kind.UnionType;
      case TypeNodeKindTag.Intersection:
        return Kind.IntersectionType;
      case TypeNodeKindTag.Fn: {
        const f = kind.value;
        if (this.fns[f].kind === FnKind.ConstructorType) return Kind.ConstructorType;
        return Kind.FunctionType;
      }
      case TypeNodeKindTag.Object:
        return Kind.TypeLiteral;
      case TypeNodeKindTag.Cond:
        return Kind.ConditionalType;
      case TypeNodeKindTag.Infer:
        return Kind.InferType;
      case TypeNodeKindTag.Mapped:
        return Kind.MappedType;
      case TypeNodeKindTag.IndexedAccess:
        return Kind.IndexedAccessType;
      case TypeNodeKindTag.Keyof:
      case TypeNodeKindTag.Readonly:
      case TypeNodeKindTag.UniqueSymbol:
      case TypeNodeKindTag.Unique:
        return Kind.TypeOperator;
      case TypeNodeKindTag.JSDoc: {
        const kind2 = kind.what;
        switch (kind2) {
          case JSDocTypeKind.Nullable:
            return Kind.JSDocNullableType;
          case JSDocTypeKind.NonNullable:
            return Kind.JSDocNonNullableType;
          case JSDocTypeKind.Optional:
            return Kind.JSDocOptionalType;
          default:
            return Kind.JSDocVariadicType;
        }
        break;
      }
      case TypeNodeKindTag.Typeof:
        return Kind.TypeQuery;
      case TypeNodeKindTag.Import:
        return Kind.ImportType;
      case TypeNodeKindTag.Predicate:
        return Kind.TypePredicate;
    }
    unreachable();
  }

  /** `GetTokenPosOfNode`: the position of its first token. */
  start(this: Pinned<FileInInArena>, node: Node): u32 {
    const data = this.data(node);
    switch (data.kind) {
      case NodeDataKind.None:
      case NodeDataKind.File:
        return 0;
      case NodeDataKind.Part: {
        const { first: part, second: row } = data;
        return this.startOfPart(part, row);
      }
      case NodeDataKind.Expr:
        return startInsideParentheses(this, data.value);
      case NodeDataKind.Stmt: {
        const s = data.value;
        return this.stmts[s].start;
      }
      case NodeDataKind.Type: {
        const t = data.value;
        return this.types[t].pos;
      }
      case NodeDataKind.Pat: {
        const p = data.value;
        return this.pats[p].pos;
      }
      case NodeDataKind.PatProp: {
        const p = data.value;
        return this.patProps[p].pos;
      }
      case NodeDataKind.PatElem: {
        const e = data.value;
        return this.patElems[e].start;
      }
      case NodeDataKind.Param: {
        const p = data.value;
        return this.params[p].pos;
      }
      case NodeDataKind.TypeParam: {
        const p = data.value;
        return this.typeParams[p].start;
      }
      case NodeDataKind.Member: {
        const m = data.value;
        return this.members[m].start;
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        return this.props[p].start;
      }
      case NodeDataKind.VarDecl: {
        const d = data.value;
        return this.pats[this.varDecls[d].pat].pos;
      }
      case NodeDataKind.Case: {
        const c = data.value;
        return this.cases[c].pos;
      }
      case NodeDataKind.EnumMember: {
        const m = data.value;
        const list = this.enumMembers;
        return (list !== null ? list.all() : [])[m].pos;
      }
      case NodeDataKind.ImportSpec: {
        const s = data.value;
        return this.importSpecs[s].start;
      }
      case NodeDataKind.ExportSpec: {
        const s = data.value;
        return this.exportSpecs[s].start;
      }
      case NodeDataKind.TupleElem: {
        const e = data.value;
        const list = this.tupleElems;
        return (list !== null ? list.all() : [])[e].start;
      }
      case NodeDataKind.Modifier: {
        const m = data.value;
        return this.modifiers[m].pos;
      }
      case NodeDataKind.Name: {
        const n = data.value;
        return this.names[n].pos();
      }
      case NodeDataKind.Paren: {
        const p = data.value;
        return this.parens[p][1];
      }
    }
  }

  /** `SkipTrivia`. Returns 0 without the source text. */
  tokenAfter(this: Pinned<FileInInArena>, end: u32): u32 {
    if (cowDeref_U8s(this.text).length === 0) return 0;
    return skipTrivia(cowDeref_U8s(this.text), end) >>> 0;
  }

  /**
   * `SkipTrivia(text, node.Pos())` for a node whose first token is at `token`, the way `GetErrorRangeForNode` and
   * `GetTextOfNode` call it: without `InJSDoc`, so it stops at the `*` before the token (`jsdocAsterisks`), which
   * `GetTokenPosOfNode` skips. Don't use it for an identifier, which starts at its token
   * (`createIdentifierWithDiagnostic`).
   */
  skipTriviaOfNodeAt(this: Pinned<FileInInArena>, token: u32): u32 {
    const list = this.jsdocAsterisks;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    const before = partitionPoint(all, 0, all.length, given => given < token);
    const asterisk = before >= 1 ? (this.jsdocAsterisks !== null ? this.jsdocAsterisks.all() : [])[before - 1] : null;
    if (asterisk !== null) {
      if (this.tokenAfter((asterisk + 1) >>> 0) === token) return asterisk;
    }
    return token;
  }

  /** Returns the start of the name of a `MetaProperty` whose keyword ends at `end`, or 0 if there's no dot. */
  tokenAfterDot(this: Pinned<FileInInArena>, end: u32): u32 {
    const dot = this.tokenAfter(end);
    const all = cowDeref_U8s(this.text);
    if (dot < all.length && all[dot] === ch(".")) return this.tokenAfter((dot + 1) >>> 0);
    return 0;
  }

  /**
   * Returns the start of a part that begins with a token the HIR doesn't store, which directly precedes its first
   * child. Returns 0 if it has no child, or if something else precedes it.
   */
  startOfTokenBeforeFirstChild(this: Pinned<FileInInArena>, node: Node, tokenText: Bytes): u32 {
    let first: Node = NODE_NONE;
    this.forEachChild(node, child => {
      first = child;
      return true;
    });
    const start = this.start(first);
    if (start === 0) return 0;
    return startOfTokenBefore(cowDeref_U8s(this.text), start, tokenText) ?? 0;
  }

  /** Returns the start of a part, or 0 if the HIR doesn't record it. */
  startOfPart(this: Pinned<FileInInArena>, part: Part, row: Node): u32 {
    const isPropertyName = part === Part.PropertyName;
    const data = this.data(row);
    matched: {
      let t: TypeNodeId;
      let e: ExprId;
      arm2: {
        arm: {
          switch (part) {
            case Part.Span:
              return this.start(row);
            case Part.Literal:
              if (data.kind === NodeDataKind.Type) {
                const t2 = data.value;
                if (this.types[t2].kind.kind !== TypeNodeKindTag.UniqueSymbol) {
                  t = t2;
                  break arm;
                }
              }
              break;
            case Part.Head:
              if (data.kind === NodeDataKind.Type) {
                const t2 = data.value;
                if (this.types[t2].kind.kind !== TypeNodeKindTag.UniqueSymbol) {
                  t = t2;
                  break arm;
                }
              }
              if (data.kind === NodeDataKind.Expr) {
                const e = data.value;
                return this.exprs[e].pos;
              }
              break;
            case Part.Keyword:
              if (data.kind === NodeDataKind.Expr) {
                const e = data.value;
                return this.exprs[e].pos;
              }
              if (data.kind === NodeDataKind.Type) {
                const t = data.value;
                return this.types[t].pos;
              }
              break;
            case Part.Opening:
              if (data.kind === NodeDataKind.Expr) {
                const e = data.value;
                return this.exprs[e].pos;
              }
              break;
            case Part.Closing: {
              // 0 if there are none.
              const jsx = this.jsxAt(row);
              return jsx !== null ? jsx.closePos : 0;
            }
            case Part.Attributes: {
              const jsx = this.jsxAt(row);
              let first: PropId | null;
              if (jsx !== null) {
                const end = (jsx.attrs.start + jsx.attrs.len) >>> 0;
                const fromStart = jsx.attrs.start;
                const end2 = (jsx.attrs.start + jsx.attrs.len) >>> 0;
                first = fromStart < end2 ? propIdFrom(fromStart) : null;
              } else {
                first = null;
              }
              return first !== null ? this.props[first].start : 0;
            }
            case Part.JsxExpression:
              if (data.kind === NodeDataKind.Expr) {
                const expressionAround = jsxExpressionAround(this, data.value);
                return expressionAround !== null ? expressionAround[0] : 0;
              }
              break;
            case Part.Namespace:
              return this.start(this.parentOfPart(nodeWith(row, part)));
            case Part.LocalName: {
              const colon = this.colonOfJsxName(this.start(nodeWith(row, Part.Namespace)));
              return colon !== null ? this.tokenAfter((colon + 1) >>> 0) : 0;
            }
            case Part.Qualified:
              if (data.kind === NodeDataKind.Name) {
                let first: NameId = data.value;
                while (this.names[first].isQualified()) first = (first - 1) >>> 0;
                return this.names[first].pos();
              }
              break;
            case Part.Base: {
              const id = this.classOf(row);
              return this.start(this.child(this.classes[id].extends_));
            }
            case Part.Body:
              if (fnIdIsSome(this.functionOf(row))) {
                const function_ = this.functionOf(row);
                const bodies = this.bodyStarts;
                const at = searchBy(bodies, x => {
                  return orderOf(x[0], function_);
                });
                if (!(at instanceof ThrownUsize)) return bodies[at][1];
                if (at instanceof ThrownUsize && this.fns[function_].kind === FnKind.StaticBlock) return this.fns[function_].anchor;
                return 0;
              }
              return this.startOfTokenBeforeFirstChild(nodeWith(row, part), letters("{"));
            case Part.Extends:
              return this.startOfTokenBeforeFirstChild(nodeWith(row, part), letters("extends"));
            case Part.Implements:
              return this.startOfTokenBeforeFirstChild(nodeWith(row, part), letters("implements"));
            case Part.NameLiteral:
              if (data.kind === NodeDataKind.PatProp) {
                const p = data.value;
                return this.tokenAfter((this.patProps[p].keyPos + 1) >>> 0);
              }
              return this.tokenAfter((this.start(nodeWith(row, Part.Name)) + 1) >>> 0);
            case Part.Operand:
              if (data.kind === NodeDataKind.Type) {
                const t = data.value;
                return this.tokenAfter((this.types[t].pos + 1) >>> 0);
              }
              break;
            case Part.ConstType:
              if (data.kind === NodeDataKind.Expr) {
                const e2 = data.value;
                if (this.exprs[e2].kind.kind === ExprKindTag.AsConst) {
                  e = e2;
                  break arm2;
                }
              }
              break;
            case Part.Name:
              if (data.kind === NodeDataKind.Expr) {
                const e2 = data.value;
                if (this.exprs[e2].kind.kind === ExprKindTag.AsConst) {
                  e = e2;
                  break arm2;
                }
              }
              if (data.kind === NodeDataKind.Expr) {
                const e = data.value;
                const kind = fileInCheckedKind(this, e);
                switch (kind.kind) {
                  case ExprKindTag.Dot:
                    return fileInNamePos(this, e);
                  case ExprKindTag.ImportMeta:
                  case ExprKindTag.ImportCall:
                    return this.tokenAfterDot((this.exprs[e].pos + 6) >>> 0);
                  case ExprKindTag.NewTarget:
                    return this.tokenAfterDot((this.exprs[e].pos + 3) >>> 0);
                  case ExprKindTag.Fn: {
                    const f = kind.value;
                    return this.fns[f].namePos;
                  }
                  case ExprKindTag.Class: {
                    const c = kind.value;
                    return this.classes[c].namePos;
                  }
                  default:
                    return 0;
                }
                break matched;
              }
              break;
          }
          if (data.kind === NodeDataKind.Stmt) {
            const s = data.value;
            const kind = this.stmts[s].kind;
            arm3: {
              switch (part) {
                case Part.Name:
                  if (kind.kind === StmtKindTag.Fn) {
                    const f = kind.value;
                    return this.fns[f].namePos;
                  }
                  if (kind.kind === StmtKindTag.Class) {
                    const c = kind.value;
                    return this.classes[c].namePos;
                  }
                  if (kind.kind === StmtKindTag.Interface) {
                    const i = kind.value;
                    return this.interfaces[i].namePos;
                  }
                  if (kind.kind === StmtKindTag.TypeAlias) {
                    const a = kind.value;
                    return this.aliases[a].namePos;
                  }
                  if (kind.kind === StmtKindTag.Enum) {
                    const e = kind.value;
                    const list = this.enums;
                    return (list !== null ? list.all() : [])[e].namePos;
                  }
                  if (kind.kind === StmtKindTag.Module) {
                    const m = kind.value;
                    const list = this.modules;
                    return (list !== null ? list.all() : [])[m].namePos;
                  }
                  if (kind.kind === StmtKindTag.ImportEquals) {
                    const i = kind.value;
                    const list = this.importEquals;
                    return (list !== null ? list.all() : [])[i].namePos;
                  }
                  if (kind.kind === StmtKindTag.Import) {
                    const i = kind.value;
                    return this.imports[i].defaultPos;
                  }
                  if (kind.kind === StmtKindTag.ExportAsNamespace) {
                    // `export as namespace N`
                    const end = fileInStmtModifiers(this, s).len + 3;
                    let sum: u32 = this.stmts[s].start;
                    for (let item = 0; item < end; item++) {
                      const all = cowDeref_U8s(this.text);
                      const rest: Bytes = sum <= all.length ? cut(all, sum) : NOTHING;
                      let count = 0;
                      for (const item of rest) {
                        if (!isAsciiLetter(item)) break;
                        count++;
                      }
                      sum = this.tokenAfter((sum + (count >>> 0)) >>> 0);
                    }
                    return sum;
                  }
                  break;
                case Part.ImportClause:
                  if (kind.kind === StmtKindTag.Import) {
                    const i = kind.value;
                    return this.imports[i].clauseStart;
                  }
                  break;
                case Part.NamedBindings:
                  if (kind.kind === StmtKindTag.Import) {
                    const i = kind.value;
                    if (atomIsSome(this.imports[i].namespace)) return this.imports[i].namespaceStart;
                  }
                  break arm3;
                case Part.BindingsName:
                  if (kind.kind === StmtKindTag.Import) {
                    const i = kind.value;
                    return this.imports[i].namespacePos;
                  }
                  if (kind.kind === StmtKindTag.ExportStar) return kind.aliasPos;
                  break;
                case Part.ExportClause:
                  if (kind.kind === StmtKindTag.ExportStar) return kind.starPos;
                  break arm3;
                case Part.DeclarationList:
                  if (kind.kind === StmtKindTag.Var) {
                    const declarations = kind.value;
                    const list = nodeWith(row, part);
                    const end = (declarations.start + declarations.len) >>> 0;
                    const fromStart = declarations.start;
                    const end2 = (declarations.start + declarations.len) >>> 0;
                    let found: u32 | null = null;
                    for (let i = fromStart; i < end2; i++) {
                      found = varDeclIdFrom(i);
                      break;
                    }
                    if (found === null) return 0;
                    if (found !== null && this.varDecls[found].kind === VarKind.Var)
                      return this.startOfTokenBeforeFirstChild(list, letters("var"));
                    if (found !== null && this.varDecls[found].kind === VarKind.Let)
                      return this.startOfTokenBeforeFirstChild(list, letters("let"));
                    if (found !== null && this.varDecls[found].kind === VarKind.Const)
                      return this.startOfTokenBeforeFirstChild(list, letters("const"));
                    if (found !== null && this.varDecls[found].kind === VarKind.Using)
                      return this.startOfTokenBeforeFirstChild(list, letters("using"));
                    const using = this.startOfTokenBeforeFirstChild(list, letters("using"));
                    return startOfTokenBefore(cowDeref_U8s(this.text), using, letters("await")) ?? 0;
                  }
                  break;
                case Part.CatchClause:
                  if (kind.kind === StmtKindTag.Try) {
                    const block = kind.block;
                    return this.tokenAfter(this.stmts[block].loc.end);
                  }
                  break;
                case Part.Label:
                  if (kind.kind === StmtKindTag.Labeled) return this.stmts[s].start;
                  if (kind.kind === StmtKindTag.Break) return this.tokenAfter((this.stmts[s].start + 5) >>> 0);
                  if (kind.kind === StmtKindTag.Continue) return this.tokenAfter((this.stmts[s].start + 8) >>> 0);
                  break;
              }
              return 0;
            }
            return this.startOfTokenBeforeFirstChild(nodeWith(row, part), letters("{"));
          }
          switch (part) {
            case Part.Name:
              if (data.kind === NodeDataKind.Member) {
                const m = data.value;
                return this.members[m].namePos;
              }
              if (data.kind === NodeDataKind.Prop) {
                const p = data.value;
                return this.props[p].pos;
              }
              if (data.kind === NodeDataKind.EnumMember) {
                const m = data.value;
                const list = this.enumMembers;
                return (list !== null ? list.all() : [])[m].pos;
              }
              if (data.kind === NodeDataKind.TypeParam) {
                const p = data.value;
                return this.typeParams[p].pos;
              }
              if (data.kind === NodeDataKind.TupleElem) {
                const e = data.value;
                const list = this.tupleElems;
                if ((list !== null ? list.all() : [])[e].rest) {
                  const tupleElems = this.tupleElems;
                  return this.tokenAfter(((tupleElems !== null ? tupleElems.all() : [])[e].start + 3) >>> 0);
                }
              }
              if (data.kind === NodeDataKind.TupleElem) {
                const e = data.value;
                const list = this.tupleElems;
                return (list !== null ? list.all() : [])[e].start;
              }
              if (data.kind === NodeDataKind.Type) {
                const t = data.value;
                const kind = this.types[t].kind;
                if (kind.kind === TypeNodeKindTag.Predicate && kind.asserts) return this.tokenAfter((this.types[t].pos + 7) >>> 0);
                return this.types[t].pos;
              }
              break;
            case Part.PropertyName:
              if (data.kind === NodeDataKind.PatProp) {
                const p = data.value;
                return this.patProps[p].keyPos;
              }
              break;
          }
          if (data.kind === NodeDataKind.ImportSpec) {
            const s = data.value;
            if (isPropertyName) return this.importSpecs[s].importedPos;
          }
          if (data.kind === NodeDataKind.ImportSpec) {
            const s = data.value;
            return this.importSpecs[s].pos;
          }
          if (data.kind === NodeDataKind.ExportSpec) {
            const s = data.value;
            if (isPropertyName) return this.exportSpecs[s].localPos;
          }
          if (data.kind === NodeDataKind.ExportSpec) {
            const s = data.value;
            return this.exportSpecs[s].pos;
          }
          return 0;
        }
        return this.types[t].pos;
      }
      // `<const>x`, `x as const`. 0 if it was reparsed from `@type {const}`.
      const kind = this.exprs[e].kind;
      const start =
        kind.kind === ExprKindTag.AsConst && this.isTypeAssertion(e, kind.value)
          ? this.tokenAfter((this.exprs[e].pos + 1) >>> 0)
          : Math.max(this.exprs[e].end - 5, 0);
      const all = cowDeref_U8s(this.text);
      const rest = start <= all.length ? cut(all, start) : NOTHING;
      if (startsWithText(rest, "const")) return start;
      return 0;
    }
  }

  /** Returns the node that represents the expression `e` in its parent. */
  child(this: Pinned<FileInInArena>, e: ExprId): Node {
    return exprIdToChild(e, this);
  }

  /** `node.Expression()` */
  expression(this: Pinned<FileInInArena>, node: Node): Node {
    const data = this.data(node);
    matched: {
      switch (data.kind) {
        case NodeDataKind.Expr: {
          const kind = fileInCheckedKind(this, data.value);
          let c: CallId;
          switch (kind.kind) {
            case ExprKindTag.Dot:
              return this.child(kind.obj);
            case ExprKindTag.Index:
              return this.child(kind.obj);
            case ExprKindTag.Call:
              c = kind.value;
              break;
            case ExprKindTag.New:
              c = kind.value;
              break;
            case ExprKindTag.Unary:
              return this.child(kind.operand);
            case ExprKindTag.Spread:
              return this.child(kind.value);
            case ExprKindTag.Await:
              return this.child(kind.value);
            case ExprKindTag.AsConst:
              return this.child(kind.value);
            case ExprKindTag.NonNull:
              return this.child(kind.value);
            case ExprKindTag.Yield:
              return this.child(kind.value);
            case ExprKindTag.As:
              return this.child(kind.expr);
            case ExprKindTag.Satisfies:
              return this.child(kind.expr);
            case ExprKindTag.Instantiation:
              return this.child(kind.expr);
            default:
              return NODE_NONE;
          }
          return this.child(this.calls[c].callee);
          break matched;
        }
        case NodeDataKind.Stmt: {
          const s = data.value;
          const kind = this.stmts[s].kind;
          switch (kind.kind) {
            case StmtKindTag.Expr:
              return this.child(kind.value);
            case StmtKindTag.Directive:
              return this.child(kind.expr);
            case StmtKindTag.Return:
              return this.child(kind.value);
            case StmtKindTag.Throw:
              return this.child(kind.value);
            case StmtKindTag.ExportDefault:
              return this.child(kind.value);
            case StmtKindTag.ExportAssign:
              return this.child(kind.value);
            case StmtKindTag.If:
              return this.child(kind.test);
            case StmtKindTag.While:
              return this.child(kind.test);
            case StmtKindTag.DoWhile:
              return this.child(kind.test);
            case StmtKindTag.ForIn:
              return this.child(kind.expr);
            case StmtKindTag.ForOf:
              return this.child(kind.expr);
            case StmtKindTag.With:
              return this.child(kind.object);
            case StmtKindTag.Switch:
              return this.child(kind.expr);
            default:
              return NODE_NONE;
          }
          break matched;
        }
        case NodeDataKind.Type: {
          const t = data.value;
          const kind = this.types[t].kind;
          if (kind.kind === TypeNodeKindTag.Heritage) return this.child(kind.expr);
          return NODE_NONE;
        }
        case NodeDataKind.Case: {
          const c = data.value;
          return this.child(this.cases[c].test);
        }
        case NodeDataKind.Prop: {
          const p = data.value;
          if (this.props[p].kind === PropKind.Spread) return this.child(this.props[p].value);
          break;
        }
        case NodeDataKind.Modifier: {
          const m = data.value;
          const kind = this.modifiers[m].kind;
          if (kind.kind === ModifierKindTag.Decorator) return this.child(kind.value);
          return NODE_NONE;
        }
        case NodeDataKind.Paren: {
          const p = data.value;
          // Their content: the next level of parentheses, or the expression.
          if (p >= 1) {
            const e = this.parens[p][0];
            const inner = p - 1;
            if (this.parens[inner][0] === e) return parenIdRow(inner, this);
          }
          const e = this.parens[p][0];
          return this.node<ExprId>(e, exprIdToNode);
        }
        case NodeDataKind.Part:
          switch (data.first) {
            case Part.Span: {
              const row = data.second;
              const data2 = this.data(row);
              if (data2.kind === NodeDataKind.Expr) return this.child(data2.value);
              return NODE_NONE;
            }
            case Part.Base: {
              const row = data.second;
              const id = this.classOf(row);
              return this.child(this.classes[id].extends_);
            }
            case Part.Name:
            case Part.PropertyName: {
              const row = data.second;
              const keyOf = this.keyOf(row);
              if (keyOf[0].kind === PropKeyKind.Computed) return this.child(getValueOfPropKey(keyOf[0]));
              if (keyOf[1] === NameKind.ComputedString || keyOf[1] === NameKind.ComputedNumber) return nodeWith(row, Part.NameLiteral);
              return NODE_NONE;
            }
          }
          break;
      }
      return NODE_NONE;
    }
  }

  /** `node.Initializer()` */
  initializer(this: Pinned<FileInInArena>, node: Node): Node {
    const data = this.data(node);
    switch (data.kind) {
      case NodeDataKind.VarDecl: {
        const d = data.value;
        return this.child(this.varDecls[d].init);
      }
      case NodeDataKind.Param: {
        const p = data.value;
        return this.child(this.params[p].default_);
      }
      case NodeDataKind.PatProp: {
        const p = data.value;
        return this.child(this.patProps[p].default_);
      }
      case NodeDataKind.PatElem: {
        const e = data.value;
        return this.child(this.patElems[e].default_);
      }
      case NodeDataKind.Member: {
        const m = data.value;
        return this.child(this.members[m].init);
      }
      case NodeDataKind.EnumMember: {
        const m = data.value;
        const list = this.enumMembers;
        return this.child((list !== null ? list.all() : [])[m].init);
      }
      case NodeDataKind.Prop: {
        const p = data.value;
        if (this.props[p].kind === PropKind.Init) return this.child(this.props[p].value);
        break;
      }
    }
    return NODE_NONE;
  }

  /** `node.Type()` */
  typeNode(this: Pinned<FileInInArena>, node: Node): Node {
    const at = this.functionOf(node);
    if (at < this.fns.length) {
      const function_ = this.fns[at];
      return this.node<TypeNodeId>(function_.ret, typeNodeIdToNode);
    }
    const data = this.data(node);
    let typeNodeId: TypeNodeId;
    switch (data.kind) {
      case NodeDataKind.VarDecl: {
        const d = data.value;
        typeNodeId = this.varDecls[d].ty;
        break;
      }
      case NodeDataKind.Param: {
        const p = data.value;
        typeNodeId = this.params[p].ty;
        break;
      }
      case NodeDataKind.Member: {
        const m = data.value;
        typeNodeId = this.members[m].ty;
        break;
      }
      case NodeDataKind.TupleElem: {
        const e = data.value;
        const list = this.tupleElems;
        typeNodeId = (list !== null ? list.all() : [])[e].ty;
        break;
      }
      case NodeDataKind.Stmt: {
        const s = data.value;
        const kind = this.stmts[s].kind;
        if (kind.kind === StmtKindTag.TypeAlias) {
          const a = kind.value;
          typeNodeId = this.aliases[a].ty;
        } else {
          typeNodeId = TYPE_NODE_ID_NONE;
        }
        break;
      }
      case NodeDataKind.Expr: {
        const e = data.value;
        const kind = this.exprs[e].kind;
        if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) typeNodeId = kind.ty;
        else typeNodeId = TYPE_NODE_ID_NONE;
        break;
      }
      case NodeDataKind.Type: {
        const t = data.value;
        const kind = this.types[t].kind;
        switch (kind.kind) {
          case TypeNodeKindTag.Keyof:
            typeNodeId = kind.value;
            break;
          case TypeNodeKindTag.Readonly:
            typeNodeId = kind.value;
            break;
          case TypeNodeKindTag.Unique:
            typeNodeId = kind.value;
            break;
          case TypeNodeKindTag.JSDoc:
            typeNodeId = kind.ty;
            break;
          case TypeNodeKindTag.Predicate:
            typeNodeId = kind.ty;
            break;
          case TypeNodeKindTag.Mapped: {
            const m = kind.value;
            const list = this.mapped;
            typeNodeId = (list !== null ? list.all() : [])[m].ty;
            break;
          }
          default:
            typeNodeId = TYPE_NODE_ID_NONE;
        }
        break;
      }
      default:
        typeNodeId = TYPE_NODE_ID_NONE;
    }
    return this.node<TypeNodeId>(typeNodeId, typeNodeIdToNode);
  }

  /** `node.Body()` */
  withBody(this: Pinned<FileInInArena>, node: Node): Node {
    const at = this.functionOf(node);
    const fnBody = at < this.fns.length ? this.fns[at].body : null;
    if (fnBody !== null && fnBody.kind === FnBodyKind.Block) return nodeWith(node, Part.Body);
    if (fnBody !== null && fnBody.kind === FnBodyKind.Expr) return this.child(fnBody.value);
    if (fnBody !== null && fnBody.kind === FnBodyKind.None) return NODE_NONE;
    const data = this.data(node);
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      const kind = this.stmts[s].kind;
      if (kind.kind === StmtKindTag.Module) {
        const m = kind.value;
        const nested = this.nestedNamespace(m);
        if (nested !== null) return this.node<StmtId>(nested, stmtIdToNode);
        if (nested === null) {
          const list = this.modules;
          if ((list !== null ? list.all() : [])[m].hasBody) return nodeWith(node, Part.Body);
        }
        return NODE_NONE;
      }
      return NODE_NONE;
    }
    return NODE_NONE;
  }

  /** `node.ModifierFlags()`, plus the other `Flags` of a declaration. */
  flags(this: Pinned<FileInInArena>, node: Node): Flags {
    const data = this.data(node);
    switch (data.kind) {
      case NodeDataKind.Expr: {
        const e = data.value;
        const kind = this.exprs[e].kind;
        if (kind.kind === ExprKindTag.Fn) {
          const f = kind.value;
          return this.fns[f].flags;
        }
        if (kind.kind === ExprKindTag.Class) {
          const c = kind.value;
          return this.classes[c].flags;
        }
        return 0;
      }
      case NodeDataKind.Type:
      case NodeDataKind.Prop: {
        const at = this.functionOf(node);
        const function_ = at < this.fns.length ? this.fns[at] : null;
        return function_ !== null ? function_.flags : 0;
      }
      case NodeDataKind.Stmt:
        return this.flagsOfStatement(data.value);
      case NodeDataKind.VarDecl: {
        const d = data.value;
        return this.varDecls[d].flags;
      }
      case NodeDataKind.Param: {
        const p = data.value;
        return this.params[p].flags;
      }
      case NodeDataKind.TypeParam: {
        const p = data.value;
        return this.typeParams[p].flags;
      }
      case NodeDataKind.Member: {
        const m = data.value;
        return this.members[m].flags;
      }
      default:
        return 0;
    }
  }

  flagsOfStatement(this: Pinned<FileInInArena>, s: StmtId): Flags {
    const kind = this.stmts[s].kind;
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const fromStart = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        return fromStart < end ? this.varDecls[varDeclIdFrom(fromStart)].flags : 0;
      }
      case StmtKindTag.Fn: {
        const f = kind.value;
        return this.fns[f].flags;
      }
      case StmtKindTag.Class: {
        const c = kind.value;
        return this.classes[c].flags;
      }
      case StmtKindTag.Interface: {
        const i = kind.value;
        return this.interfaces[i].flags;
      }
      case StmtKindTag.TypeAlias: {
        const a = kind.value;
        return this.aliases[a].flags;
      }
      case StmtKindTag.Enum: {
        const e = kind.value;
        const list = this.enums;
        return (list !== null ? list.all() : [])[e].flags;
      }
      case StmtKindTag.Module: {
        const m = kind.value;
        const list = this.modules;
        return (list !== null ? list.all() : [])[m].flags;
      }
      case StmtKindTag.ImportEquals: {
        const i = kind.value;
        const list = this.importEquals;
        return (list !== null ? list.all() : [])[i].flags;
      }
      default:
        return fileInModifiersToFlags(this, fileInStmtModifiers(this, s));
    }
  }

  /** `FindAncestorKind` */
  findAncestorKind(this: Pinned<FileInInArena>, node: Node, kind: Kind): Node {
    return this.findAncestor(node, n => this.withKind(n) === kind);
  }

  /** `FindAncestorOrQuit`. `Break(true)` is `FindAncestorTrue` and `Break(false)` is `FindAncestorQuit`. */
  findAncestorOrQuit(this: Pinned<FileInInArena>, node: Node, callback: (a: Node) => ControlFlow<boolean, true>): Node {
    while (nodeIsSome(node)) {
      const controlFlow = callback(node);
      switch (controlFlow.kind) {
        case ControlFlowKind.Break:
          if (controlFlow.value) return node;
          if (!(controlFlow.value as boolean)) return NODE_NONE;
          unreachable();
        case ControlFlowKind.Continue:
          node = this.parent(node);
          break;
      }
    }
    return NODE_NONE;
  }

  /**
   * Every `Identifier` whose text is one of `Atom.is_keyword_identifier`, in source order. Of the ones for which
   * `isIdentifierName` is true, only some are included.
   */
  keywordIdentifiers(this: Pinned<FileInInArena>): Lasting<Node[]> {
    if (this.lazy.cells.keywordIdentifiersAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.lazy.cells.keywordIdentifiersAt, 0));
      try {
        if (this.lazy.cells.keywordIdentifiersAt[0] === null) {
          this.lazy.cells.keywordIdentifiersAt[0] = null;
          const f = (): Lasting<Node[]> => {
            const list = this.keywordIdentifierPositions;
            const positions: Pinned<Vec<u32>> = vecCopied(list !== null ? list.all() : []);
            if (positions.length === 0) return [];
            sharedSortUnstable6<u32>(positions.all());
            positions.dedup((x, y) => x === y);
            const found = pinned(new Vec<[u32, u32]>());
            const children = pinned(new Vec<[u32, u32]>());
            const knownEvaluations = this.knownEvaluations;
            const x = (knownEvaluations !== null ? knownEvaluations.all() : []).length === 0;
            let written: usize;
            if (x) {
              written = positions.length;
            } else {
              const end = fileInWrittenTextEnd(this);
              written = partitionPoint(positions.room, 0, positions.length, given => given < end);
            }
            const entered = pinned(vecOf<[u32, [usize, usize]]>([[NODE_FILE, [0, written]]]));
            // Descend from the file, for each position at each level into the last child that doesn't start after it.
            // The texts follow the file, and their functions the arguments of calls in it.
            const list2 = this.knownEvaluations;
            const all: Lasting<KnownEvaluation[]> = list2 !== null ? list2.all() : [];
            for (const evaluation of all) {
              const { start: end, end: end2 } = evaluation;
              const from = partitionPoint(positions.room, 0, positions.length, given => given < end);
              const to = partitionPoint(positions.room, 0, positions.length, given => given < end2);
              if (from < to) {
                // In TypeScript, a type that is written nowhere is beside the function.
                const function_ = fileInSkipTypeAssertions(this, evaluation.function_);
                entered.push([this.node<ExprId>(function_, exprIdToNode), [from, to]]);
              }
            }
            while (entered.length > 0) {
              const [node, leadingHere] = entered.pop();
              children.length = 0;
              this.forEachChild(node, child => {
                const start = this.start(child);
                if (atomIsKeywordIdentifier(this.withText(child)) && this.withKind(child) === Kind.Identifier) found.push([start, child]);
                children.push([start, child]);
                return false;
              });
              if (
                !allFrom(1, children.length, i => {
                  const item = children.room[i - 1];
                  const childrenItem = children.room[i];
                  return orderOf(item[0], childrenItem[0]) <= 0;
                })
              ) {
                sharedSortByKey(
                  children.all(),
                  given => {
                    const start = given[0];
                    return start;
                  },
                  u32Cmp,
                );
              }
              let x: usize;
              if (children.length > 0) {
                const start = children.room[0][0];
                const [from, to] = leadingHere;
                x = leadingHere[0] + partitionPoint(positions.room, from, to, given => given < start);
              } else {
                x = leadingHere[1];
              }
              let from: usize = x;
              const all = children.all();
              for (let index = 0; index < all.length; index++) {
                const child = all[index][1];
                if (from === leadingHere[1]) break;
                const at = index + 1;
                let end: usize;
                if (at < children.length) {
                  const nextStart = children.room[at][0];
                  const to = leadingHere[1];
                  end = from + partitionPoint(positions.room, from, to, given => given < nextStart);
                } else {
                  end = leadingHere[1];
                }
                if (from < end) entered.push([child, [from, end]]);
                from = end;
              }
            }
            sharedSortUnstable_U32AndSemaNodeNode(found.all());
            found.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
            const foundAll = found.all();
            const vec: Pinned<Vec<Node>> = new Vec<u32>();
            vec.reserve(foundAll.length);
            for (const item of foundAll) vec.push(item[1]);
            return vec.all();
          };
          this.lazy.cells.keywordIdentifiersAt[0] = f();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return this.lazy.cells.keywordIdentifiersAt[0]!;
  }

  /** `IsPrologueDirective` */
  isPrologueDirective(this: Pinned<FileInInArena>, node: Node): boolean {
    return this.withKind(node) === Kind.ExpressionStatement && this.withKind(this.expression(node)) === Kind.StringLiteral;
  }

  /** `FindUseStrictPrologue` */
  findUseStrictPrologue(this: Pinned<FileInInArena>, statements: IdList<StmtId>): StmtId {
    // In a file that is compiled types may follow the string, and stand in front of the statement.
    const range = statements.range();
    const all = this.ids;
    const [from, to] = range;
    let found: [u32, u32] | null = null;
    for (let i = from; i < to; i++) {
      const stmt = stmtIdFrom(all[i]);
      const stmtKind = stmt < this.stmts.length ? this.stmts[stmt].kind : null;
      const stmtId: [StmtId, SemaAtom] | null = stmtKind !== null && stmtKind.kind === StmtKindTag.Directive ? [stmt, stmtKind.raw] : null;
      if (stmtId === null) continue;
      if (stmtId[1] === use_strict) {
        found = stmtId;
        break;
      }
    }
    if (found !== null) {
      const statement = found[0];
      return statement;
    }
    const statementsRange = statements.range();
    const ids = this.ids;
    const [statementsRangeFrom, statementsRangeTo] = statementsRange;
    for (let i = statementsRangeFrom; i < statementsRangeTo; i++) {
      const statement = stmtIdFrom(ids[i]);
      const node = this.node<StmtId>(statement, stmtIdToNode);
      if (!this.isPrologueDirective(node)) break;
      // `isUseStrictPrologueDirective`
      const start = this.start(this.expression(node));
      const all = cowDeref_U8s(this.text);
      const to = start + 12;
      if (start <= to && to <= all.length && (isText(cut(all, start, to), '"use strict"') || isText(cut(all, start, to), "'use strict'")))
        return statement;
    }
    return STMT_ID_NONE;
  }

  /** `NodeIsMissing`: an identifier the parser synthesized where it found none. */
  isMissing(this: Pinned<FileInInArena>, node: Node): boolean {
    if (this.withKind(node) !== Kind.Identifier) return false;
    const data = this.data(node);
    if (data.kind === NodeDataKind.Expr) {
      const e = data.value;
      const kind = this.exprs[e].kind;
      if (kind.kind === ExprKindTag.Missing || (kind.kind === ExprKindTag.Ident && kind.value === empty)) return true;
      return false;
    }
    if (data.kind === NodeDataKind.Part && data.first === Part.LocalName) {
      const start = this.start(node);
      return jsxIdentifierEnd(cowDeref_U8s(this.text), start) === start;
    }
    return this.withText(node) === empty;
  }

  /** `IsExpressionNode` */
  isExpressionNode(this: Pinned<FileInInArena>, node: Node): boolean {
    switch (this.withKind(node)) {
      case Kind.SuperKeyword:
      case Kind.NullKeyword:
      case Kind.TrueKeyword:
      case Kind.FalseKeyword:
      case Kind.RegularExpressionLiteral:
      case Kind.ArrayLiteralExpression:
      case Kind.ObjectLiteralExpression:
      case Kind.PropertyAccessExpression:
      case Kind.ElementAccessExpression:
      case Kind.CallExpression:
      case Kind.NewExpression:
      case Kind.TaggedTemplateExpression:
      case Kind.AsExpression:
      case Kind.TypeAssertionExpression:
      case Kind.SatisfiesExpression:
      case Kind.NonNullExpression:
      case Kind.ParenthesizedExpression:
      case Kind.FunctionExpression:
      case Kind.ClassExpression:
      case Kind.ArrowFunction:
      case Kind.VoidExpression:
      case Kind.DeleteExpression:
      case Kind.TypeOfExpression:
      case Kind.PrefixUnaryExpression:
      case Kind.PostfixUnaryExpression:
      case Kind.BinaryExpression:
      case Kind.ConditionalExpression:
      case Kind.SpreadElement:
      case Kind.TemplateExpression:
      case Kind.OmittedExpression:
      case Kind.JsxElement:
      case Kind.JsxSelfClosingElement:
      case Kind.JsxFragment:
      case Kind.YieldExpression:
      case Kind.AwaitExpression:
        return true;
      case Kind.MetaProperty:
        // "`import.defer` in `import.defer(...)` is not an expression"
        return nodePart_205(node) !== Part.Keyword;
      case Kind.ExpressionWithTypeArguments:
        return this.withKind(this.parent(node)) !== Kind.HeritageClause;
      case Kind.QualifiedName:
        while (this.withKind(this.parent(node)) === Kind.QualifiedName) node = this.parent(node);
        return this.withKind(this.parent(node)) === Kind.TypeQuery || this.isJsxTagName(node);
      case Kind.PrivateIdentifier: {
        const data = this.data(this.parent(node));
        if (data.kind === NodeDataKind.Expr) {
          const parent = data.value;
          const kind = this.exprs[parent].kind;
          if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.In && this.child(kind.left) === node) return true;
        }
        return false;
      }
      case Kind.Identifier:
        if (this.withKind(this.parent(node)) === Kind.TypeQuery || this.isJsxTagName(node)) return true;
        return this.isInExpressionContext(node);
      case Kind.NumericLiteral:
      case Kind.BigIntLiteral:
      case Kind.StringLiteral:
      case Kind.NoSubstitutionTemplateLiteral:
      case Kind.ThisKeyword:
        return this.isInExpressionContext(node);
      default:
        return false;
    }
  }

  /** `IsJsxTagName` */
  isJsxTagName(this: Pinned<FileInInArena>, node: Node): boolean {
    const parent = this.parent(node);
    let first: Node = NODE_NONE;
    const withKind = this.withKind(parent);
    if (!(withKind === Kind.JsxOpeningElement || withKind === Kind.JsxClosingElement || withKind === Kind.JsxSelfClosingElement))
      return false;
    this.forEachChild(parent, child => {
      first = child;
      return true;
    });
    return first === node;
  }

  /** `IsInExpressionContext` */
  isInExpressionContext(this: Pinned<FileInInArena>, node: Node): boolean {
    const parent = this.parent(node);
    switch (this.withKind(parent)) {
      case Kind.VariableDeclaration:
      case Kind.Parameter:
      case Kind.PropertyDeclaration:
      case Kind.PropertySignature:
      case Kind.EnumMember:
      case Kind.PropertyAssignment:
      case Kind.BindingElement:
        return this.initializer(parent) === node;
      case Kind.ExpressionStatement:
      case Kind.IfStatement:
      case Kind.DoStatement:
      case Kind.WhileStatement:
      case Kind.ReturnStatement:
      case Kind.WithStatement:
      case Kind.SwitchStatement:
      case Kind.CaseClause:
      case Kind.DefaultClause:
      case Kind.ThrowStatement:
      case Kind.TypeAssertionExpression:
      case Kind.AsExpression:
      case Kind.TemplateSpan:
      case Kind.ComputedPropertyName:
      case Kind.SatisfiesExpression:
        return this.expression(parent) === node;
      case Kind.ForStatement:
      case Kind.ForInStatement:
      case Kind.ForOfStatement: {
        // Everything in the head except a `VariableDeclarationList`.
        const data = this.data(node);
        if (data.kind === NodeDataKind.Expr || data.kind === NodeDataKind.Paren) return true;
        return false;
      }
      case Kind.Decorator:
      case Kind.JsxExpression:
      case Kind.JsxSpreadAttribute:
      case Kind.SpreadAssignment:
        return true;
      case Kind.ExpressionWithTypeArguments:
        return this.expression(parent) === node && !this.isPartOfTypeExpressionWithTypeArguments(parent);
      case Kind.HeritageClause:
        if (this.data(node).kind === NodeDataKind.Expr) return true;
        return false;
      case Kind.ShorthandPropertyAssignment:
        // `Class.otherExtends`, which have no `ExpressionWithTypeArguments` around them.
        return this.withName(parent) !== node;
      default:
        return this.isExpressionNode(parent);
    }
  }

  /** `isPartOfTypeExpressionWithTypeArguments` */
  isPartOfTypeExpressionWithTypeArguments(this: Pinned<FileInInArena>, node: Node): boolean {
    const parent = this.parent(node);
    return (
      this.withKind(parent) === Kind.HeritageClause &&
      (!kindIsClassLike(this.withKind(this.parent(parent))) || nodePart_205(parent) === Part.Implements)
    );
  }

  /** `IsPartOfTypeNode` */
  isPartOfTypeNode(this: Pinned<FileInInArena>, node: Node): boolean {
    const kind = this.withKind(node);
    if (isInTypeNodeRange(kind)) return true;
    switch (kind) {
      case Kind.AnyKeyword:
      case Kind.UnknownKeyword:
      case Kind.NumberKeyword:
      case Kind.BigIntKeyword:
      case Kind.StringKeyword:
      case Kind.BooleanKeyword:
      case Kind.SymbolKeyword:
      case Kind.ObjectKeyword:
      case Kind.UndefinedKeyword:
      case Kind.NullKeyword:
      case Kind.NeverKeyword:
        return true;
      case Kind.VoidKeyword:
        return this.withKind(this.parent(node)) !== Kind.VoidExpression;
      case Kind.ExpressionWithTypeArguments:
        return this.isPartOfTypeExpressionWithTypeArguments(node);
      case Kind.TypeParameter: {
        const withKind = this.withKind(this.parent(node));
        if (withKind === Kind.MappedType || withKind === Kind.InferType) return true;
        return false;
      }
      case Kind.Identifier: {
        const parent = this.parent(node);
        const withKind = this.withKind(parent);
        const isRightSide =
          (withKind === Kind.QualifiedName || withKind === Kind.PropertyAccessExpression) && this.withName(parent) === node;
        return this.isPartOfTypeNodeInParent(isRightSide ? parent : node);
      }
      case Kind.QualifiedName:
      case Kind.PropertyAccessExpression:
      case Kind.ThisKeyword:
        return this.isPartOfTypeNodeInParent(node);
    }
    return false;
  }

  /** `isPartOfTypeNodeInParent` */
  isPartOfTypeNodeInParent(this: Pinned<FileInInArena>, node: Node): boolean {
    const parent = this.parent(node);
    const kind = this.withKind(parent);
    switch (kind) {
      case Kind.TypeQuery:
        return false;
      case Kind.ImportType: {
        const data = this.data(parent);
        let holds: boolean = false;
        if (data.kind === NodeDataKind.Type) {
          const t = data.value;
          const kind = this.types[t].kind;
          if (kind.kind === TypeNodeKindTag.Import && kind.isTypeof) holds = true;
        }
        return !holds;
      }
    }
    if (isInTypeNodeRange(kind)) return true;
    switch (kind) {
      case Kind.ExpressionWithTypeArguments:
        return this.isPartOfTypeExpressionWithTypeArguments(parent);
      case Kind.TypeParameter: {
        const data = this.data(parent);
        if (data.kind === NodeDataKind.TypeParam) {
          const p = data.value;
          if (this.node<TypeNodeId>(this.typeParams[p].constraint, typeNodeIdToNode) === node) return true;
        }
        return false;
      }
      case Kind.VariableDeclaration:
      case Kind.Parameter:
      case Kind.PropertyDeclaration:
      case Kind.PropertySignature:
      case Kind.FunctionDeclaration:
      case Kind.FunctionExpression:
      case Kind.ArrowFunction:
      case Kind.Constructor:
      case Kind.MethodDeclaration:
      case Kind.MethodSignature:
      case Kind.GetAccessor:
      case Kind.SetAccessor:
      case Kind.CallSignature:
      case Kind.ConstructSignature:
      case Kind.IndexSignature:
      case Kind.TypeAssertionExpression:
        return this.typeNode(parent) === node;
      case Kind.CallExpression:
      case Kind.NewExpression:
      case Kind.TaggedTemplateExpression: {
        const data = this.data(parent);
        if (data.kind === NodeDataKind.Expr) {
          const e = data.value;
          const kind = this.exprs[e].kind;
          if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) {
            const c = kind.value;
            const range = fileInListAt(this, this.calls[c].typeArgs).range();
            const all = this.ids;
            const [from, to] = range;
            return anyFrom(from, to, i => this.node<TypeNodeId>(typeNodeIdFrom(all[i]), typeNodeIdToNode) === node);
          }
          return false;
        }
        return false;
      }
    }
    return false;
  }

  /** `IsDeclarationName` */
  isDeclarationName(this: Pinned<FileInInArena>, name: Node): boolean {
    const parent = this.parent(name);
    const withKind = this.withKind(name);
    return (
      !(withKind === Kind.SourceFile || withKind === Kind.ObjectBindingPattern || withKind === Kind.ArrayBindingPattern) &&
      kindIsDeclaration(this.withKind(parent)) &&
      this.withName(parent) === name
    );
  }

  /** `IsIdentifierName` */
  isIdentifierName(this: Pinned<FileInInArena>, node: Node): boolean {
    const parent = this.parent(node);
    switch (this.withKind(parent)) {
      case Kind.PropertyDeclaration:
      case Kind.PropertySignature:
      case Kind.MethodDeclaration:
      case Kind.MethodSignature:
      case Kind.GetAccessor:
      case Kind.SetAccessor:
      case Kind.EnumMember:
      case Kind.PropertyAssignment:
      case Kind.PropertyAccessExpression:
      case Kind.QualifiedName:
        return this.withName(parent) === node;
      case Kind.BindingElement:
      case Kind.ImportSpecifier:
        return this.propertyName(parent) === node;
      case Kind.ExportSpecifier:
      case Kind.JsxAttribute:
      case Kind.JsxSelfClosingElement:
      case Kind.JsxOpeningElement:
      case Kind.JsxClosingElement:
        return true;
      default:
        return false;
    }
  }

  /**
   * True if `node` is an expression other than a function or a class. Most steps of a walk up to a container are
   * over such a node, and this is cheaper than `kind`.
   */
  isPlainExpression(this: Pinned<FileInInArena>, node: Node): boolean {
    "use inline";
    const bases = this.bases;
    if (!((node - bases[0]) >>> 0 < (bases[1] - bases[0]) >>> 0)) return false;
    const x = this.exprs[(node - bases[0]) >>> 0].kind;
    return !(x.kind === ExprKindTag.Fn || x.kind === ExprKindTag.Class);
  }

  /** `GetContainingClass` */
  getContainingClass(this: Pinned<FileInInArena>, node: Node): Node {
    "use inline";
    return this.findAncestor(this.parent(node), n => !this.isPlainExpression(n) && kindIsClassLike(this.withKind(n)));
  }

  /** `getContainingClassExcludingClassDecorators` */
  getContainingClassExcludingClassDecorators(this: Pinned<FileInInArena>, node: Node): Node {
    const decorator = this.findAncestorOrQuit(this.parent(node), n => {
      const kind = this.withKind(n);
      if (kindIsClassLike(kind)) return { kind: ControlFlowKind.Break, value: false };
      if (kind === Kind.Decorator) return { kind: ControlFlowKind.Break, value: true };
      return { kind: ControlFlowKind.Continue, value: true };
    });
    if (nodeIsNone(decorator)) return this.getContainingClass(node);
    if (kindIsClassLike(this.withKind(this.parent(decorator)))) return this.getContainingClass(this.parent(decorator));
    return this.getContainingClass(decorator);
  }

  /** `GetContainingFunction` */
  getContainingFunction(this: Pinned<FileInInArena>, node: Node): Node {
    return this.findAncestor(this.parent(node), n => kindIsFunctionLike(this.withKind(n)));
  }

  /** `getContainingFunctionOrClassStaticBlock` */
  getContainingFunctionOrClassStaticBlock(this: Pinned<FileInInArena>, node: Node): Node {
    return this.findAncestor(this.parent(node), n => {
      const kind = this.withKind(n);
      return kindIsFunctionLike(kind) || kind === Kind.ClassStaticBlockDeclaration;
    });
  }

  /** `GetEnclosingBlockScopeContainer` */
  getEnclosingBlockScopeContainer(this: Pinned<FileInInArena>, node: Node): Node {
    return this.findAncestor(this.parent(node), current => this.isBlockScope(current));
  }

  /** `IsBlockScope(node, node.Parent)` */
  isBlockScope(this: Pinned<FileInInArena>, node: Node): boolean {
    switch (this.withKind(node)) {
      case Kind.SourceFile:
      case Kind.CaseBlock:
      case Kind.CatchClause:
      case Kind.ModuleDeclaration:
      case Kind.ForStatement:
      case Kind.ForInStatement:
      case Kind.ForOfStatement:
      case Kind.Constructor:
      case Kind.MethodDeclaration:
      case Kind.GetAccessor:
      case Kind.SetAccessor:
      case Kind.FunctionDeclaration:
      case Kind.FunctionExpression:
      case Kind.ArrowFunction:
      case Kind.PropertyDeclaration:
      case Kind.ClassStaticBlockDeclaration:
        return true;
      case Kind.Block: {
        // `IsFunctionLikeOrClassStaticBlockDeclaration`
        const parent = this.withKind(this.parent(node));
        return !kindIsFunctionLike(parent) && parent !== Kind.ClassStaticBlockDeclaration;
      }
      default:
        return false;
    }
  }

  /** `GetThisContainer` */
  getThisContainer(
    this: Pinned<FileInInArena>,
    node: Node,
    includeArrowFunctions: boolean,
    includeClassComputedPropertyName: boolean,
  ): Node {
    return this.thisContainerFrom(this.parent(node), includeArrowFunctions, includeClassComputedPropertyName);
  }

  /** `GetThisContainer` for a direct child of `node`. */
  thisContainerFrom(
    this: Pinned<FileInInArena>,
    node: Node,
    includeArrowFunctions: boolean,
    includeClassComputedPropertyName: boolean,
  ): Node {
    for (;;) {
      const step = this.thisContainerOrNodeAround(node, includeArrowFunctions, includeClassComputedPropertyName);
      if (step.kind === ControlFlowKind.Continue) node = step.value;
      else return step.value;
    }
  }

  /**
   * One step of `thisContainerFrom`: breaks with the container if `node` is it, and else continues with the node to
   * look at next.
   */
  thisContainerOrNodeAround(
    this: Pinned<FileInInArena>,
    node: Node,
    includeArrowFunctions: boolean,
    includeClassComputedPropertyName: boolean,
  ): ControlFlow<Node, Node> {
    if (this.isPlainExpression(node)) return { kind: ControlFlowKind.Continue, value: this.parent(node) };
    const withKind = this.withKind(node);
    switch (withKind) {
      case Kind.Unknown:
        return { kind: ControlFlowKind.Break, value: NODE_NONE };
      case Kind.ComputedPropertyName: {
        const class_ = this.parent(this.parent(node));
        if (includeClassComputedPropertyName && kindIsClassLike(this.withKind(class_))) return { kind: ControlFlowKind.Break, value: node };
        node = class_;
        break;
      }
      case Kind.Decorator: {
        const parent = this.parent(node);
        if (this.withKind(parent) === Kind.Parameter && kindIsClassElement(this.withKind(this.parent(parent)))) node = this.parent(parent);
        else if (kindIsClassElement(this.withKind(parent))) node = parent;
        break;
      }
      case Kind.ArrowFunction:
        if (includeArrowFunctions) return { kind: ControlFlowKind.Break, value: node };
        break;
      case Kind.FunctionDeclaration:
      case Kind.FunctionExpression:
      case Kind.ModuleDeclaration:
      case Kind.ClassStaticBlockDeclaration:
      case Kind.PropertyDeclaration:
      case Kind.PropertySignature:
      case Kind.MethodDeclaration:
      case Kind.MethodSignature:
      case Kind.Constructor:
      case Kind.GetAccessor:
      case Kind.SetAccessor:
      case Kind.CallSignature:
      case Kind.ConstructSignature:
      case Kind.IndexSignature:
      case Kind.EnumDeclaration:
      case Kind.SourceFile:
        return { kind: ControlFlowKind.Break, value: node };
    }
    return { kind: ControlFlowKind.Continue, value: this.parent(node) };
  }

  /** `GetNewTargetContainer` */
  getNewTargetContainer(this: Pinned<FileInInArena>, node: Node): Node {
    const container = this.getThisContainer(node, false, false);
    const withKind = this.withKind(container);
    if (withKind === Kind.Constructor || withKind === Kind.FunctionDeclaration || withKind === Kind.FunctionExpression) return container;
    return NODE_NONE;
  }

  /** `IsInTopLevelContext` */
  isInTopLevelContext(this: Pinned<FileInInArena>, node: Node): boolean {
    const parent = this.parent(node);
    const withKind = this.withKind(parent);
    if ((withKind === Kind.ClassDeclaration || withKind === Kind.FunctionDeclaration) && this.withName(parent) === node) node = parent;
    return this.getThisContainer(node, true, false) === NODE_FILE;
  }

  /** `isInParameterInitializerBeforeContainingFunction` */
  isInParameterInitializerBeforeContainingFunction(this: Pinned<FileInInArena>, node: Node): boolean {
    let inBindingInitializer: boolean = false;
    for (;;) {
      const parent = this.parent(node);
      if (this.isPlainExpression(parent)) {
        node = parent;
        continue;
      }
      const kind = this.withKind(parent);
      if (nodeIsNone(parent) || kindIsFunctionLike(kind)) return false;
      if (kind === Kind.Parameter && (inBindingInitializer || this.initializer(parent) === node)) return true;
      const more = kind === Kind.BindingElement && this.initializer(parent) === node;
      inBindingInitializer ||= more;
      node = parent;
    }
  }

  /** `GetRootDeclaration` */
  getRootDeclaration(this: Pinned<FileInInArena>, node: Node): Node {
    while (this.withKind(node) === Kind.BindingElement) node = this.parent(this.parent(node));
    return node;
  }

  /** `GetImmediatelyInvokedFunctionExpression` */
  getImmediatelyInvokedFunctionExpression(this: Pinned<FileInInArena>, function_: Node): Node {
    const withKind = this.withKind(function_);
    if (!(withKind === Kind.FunctionExpression || withKind === Kind.ArrowFunction)) return NODE_NONE;
    const parent = this.parent(function_);
    let previous: Node = function_;
    let next: Node = parent;
    while (this.withKind(next) === Kind.ParenthesizedExpression) {
      const nextParent = this.parent(next);
      previous = next;
      next = nextParent;
    }
    if (this.withKind(next) === Kind.CallExpression && this.expression(next) === previous) return next;
    return NODE_NONE;
  }

  /** `IsStatic` */
  isStatic(this: Pinned<FileInInArena>, node: Node): boolean {
    const kind = this.withKind(node);
    return (kindIsClassElement(kind) && (this.flags(node) & FLAGS_STATIC) !== 0) || kind === Kind.ClassStaticBlockDeclaration;
  }

  /** `IsParameterPropertyDeclaration(node, node.Parent)` */
  isParameterPropertyDeclaration(this: Pinned<FileInInArena>, node: Node): boolean {
    const data = this.data(node);
    return (
      data.kind === NodeDataKind.Param &&
      (this.params[data.value].flags & FLAGS_PARAMETER_PROPERTY) !== 0 &&
      this.withKind(this.parent(node)) === Kind.Constructor
    );
  }

  /** `IsBlockOrCatchScoped` */
  isBlockOrCatchScoped(this: Pinned<FileInInArena>, declaration: Node): boolean {
    const data = this.data(this.getRootDeclaration(declaration));
    if (data.kind === NodeDataKind.VarDecl) {
      const d = data.value;
      return this.varDecls[d].kind !== VarKind.Var;
    }
    return false;
  }

  /**
   * `node.Flags&NodeFlagsAmbient != 0`. An ambient node makes all its descendants ambient, except its own decorators
   * and modifiers, which the parser has already parsed by the time it knows the node is ambient.
   */
  isAmbient(this: Pinned<FileInInArena>, node: Node): boolean {
    if (this.kind === FileKind.Declaration) return true;
    if (
      !this.hasAmbientNodes() ||
      (this.ambientRangesHoldEveryAmbientNode() && !rangeSetContain_BoxHirTextRanges(this.ambientOrTypeRanges(), this.start(node)))
    )
      return false;
    let isModifier: boolean = false;
    while (nodeIsSome(node)) {
      if (!isModifier && (this.flags(node) & FLAGS_AMBIENT) !== 0) return true;
      isModifier = this.data(node).kind === NodeDataKind.Modifier;
      node = this.parent(node);
    }
    return false;
  }

  /** `isAmbient(node.Parent)`. In most files nothing is ambient, so the parents aren't asked for. */
  isParentAmbient(this: Pinned<FileInInArena>, node: Node): boolean {
    return (this.kind === FileKind.Declaration || this.hasAmbientNodes()) && this.isAmbient(this.parent(node));
  }

  ambientRangesHoldEveryAmbientNode(this: Pinned<FileInInArena>): boolean {
    makeOnce(this.lazy.cells.ambientRangesHoldEveryAmbientNodeAt, 0, () => {
      const ranges = this.ambientOrTypeRanges();
      const all = this.params;
      const holds =
        !all.some(x => (x.flags & FLAGS_AMBIENT) !== 0 && !rangeSetContain_BoxHirTextRanges(ranges, x.pos)) &&
        !this.typeParams.some(x => (x.flags & FLAGS_AMBIENT) !== 0 && !rangeSetContain_BoxHirTextRanges(ranges, x.start));
      const holds2 = holds && !this.fns.some(x => (x.flags & FLAGS_AMBIENT) !== 0 && !rangeSetContain_BoxHirTextRanges(ranges, x.start));
      const holds3 =
        holds2 &&
        !this.classes.some(x => (x.flags & FLAGS_AMBIENT) !== 0 && !rangeSetContain_BoxHirTextRanges(ranges, x.start)) &&
        !this.varDecls.some(x => (x.flags & FLAGS_AMBIENT) !== 0 && !rangeSetContain_BoxHirTextRanges(ranges, x.loc.pos));
      return (
        holds3 &&
        !this.modifiers.some(x => (modifierKindFlag(x.kind) & FLAGS_AMBIENT) !== 0 && !rangeSetContain_BoxHirTextRanges(ranges, x.pos))
      );
    });
    catchUp();
    return this.lazy.cells.ambientRangesHoldEveryAmbientNodeAt[0]!;
  }

  hasAmbientNodes(this: Pinned<FileInInArena>): boolean {
    makeOnce(this.lazy.cells.hasAmbientNodesAt, 0, () => {
      const all = this.fns;
      const holds =
        all.some(x => (x.flags & FLAGS_AMBIENT) !== 0) ||
        this.classes.some(x => (x.flags & FLAGS_AMBIENT) !== 0) ||
        this.varDecls.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
      let holds2: boolean =
        holds || this.interfaces.some(x => (x.flags & FLAGS_AMBIENT) !== 0) || this.aliases.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
      if (!holds2) {
        const list = this.enums;
        const enums: Lasting<Enum[]> = list !== null ? list.all() : [];
        holds2 = enums.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
      }
      let holds3 = holds2;
      if (!holds3) {
        const list = this.modules;
        const modules: Lasting<Module[]> = list !== null ? list.all() : [];
        holds3 = modules.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
      }
      let holds4 = holds3;
      if (!holds4) {
        const list = this.importEquals;
        const importEqualss: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
        holds4 = importEqualss.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
      }
      const holds5 =
        holds4 || this.params.some(x => (x.flags & FLAGS_AMBIENT) !== 0) || this.typeParams.some(x => (x.flags & FLAGS_AMBIENT) !== 0);
      return (
        holds5 ||
        this.members.some(x => (x.flags & FLAGS_AMBIENT) !== 0) ||
        this.modifiers.some(x => (modifierKindFlag(x.kind) & FLAGS_AMBIENT) !== 0)
      );
    });
    catchUp();
    return this.lazy.cells.hasAmbientNodesAt[0]!;
  }

  isEvaluatedText(this: Pinned<FileInInArena>, node: Node): boolean {
    const list = this.knownEvaluations;
    return (
      (list !== null ? list.all() : []).length !== 0 &&
      fileInIsInKnownEvaluation(this, this.start(node)) &&
      !fileInIsInKnownEvaluation(this, this.start(this.parent(node)))
    );
  }

  /**
   * `node.Flags&NodeFlagsAwaitContext != 0`, as set by the parser's first pass. Returns `Err` if it's the context of
   * the returned top-level statement, which `reparseTopLevelAwait` may reparse.
   */
  awaitContext(this: Pinned<FileInInArena>, node: Node): boolean | ThrownSemaNodeNode {
    "use inline";
    const result = this.contextOf(node, FLAGS_ASYNC);
    if (result instanceof ThrownSemaNodeNode) return result;
    return result;
  }

  /**
   * Returns the state of `NodeFlagsAwaitContext` (`ASYNC`) or `NodeFlagsYieldContext` (`GENERATOR`) that
   * `setContextFlags` had set where `node` was parsed.
   */
  contextOf(this: Pinned<FileInInArena>, node: Node, modifier: Flags): boolean | ThrownSemaNodeNode {
    const isAwait = modifier === FLAGS_ASYNC;
    const above = this.parent(node);
    let below: Node = node;
    let next: Node = above;
    for (;;) {
      if (this.isEvaluatedText(below)) return false;
      const kind = this.withKind(next);
      matched: {
        switch (kind) {
          case Kind.SourceFile:
            return new ThrownSemaNodeNode(below);
          case Kind.Unknown:
            // `parseEnumDeclaration` exits both contexts for the members only. `parseModuleBlock` stays in the
            // enclosing contexts.
            // `parseType` exits both contexts. The types a class implements are parsed as expressions.
            // The part of an exported class after its type parameters.
            // `parseFunctionExpression`: its name is parsed in its own context combined with the outer one.
            return false;
          case Kind.EnumDeclaration:
            if (this.withKind(below) === Kind.EnumMember) return false;
            break;
        }
        if (this.data(next).kind === NodeDataKind.Type && (kind as Kind) !== Kind.ExpressionWithTypeArguments) return false;
        switch (kind) {
          case Kind.ExportAssignment:
          case Kind.ExportDeclaration:
            if (isAwait) return true;
            break;
          case Kind.ClassStaticBlockDeclaration:
            if (below === this.withBody(next)) return isAwait;
            break;
          case Kind.PropertyDeclaration:
            if (below === this.initializer(next)) return false;
            break;
          case Kind.Parameter:
            if (isAwait && this.data(below).kind === NodeDataKind.Modifier) {
              // `parseParameterEx`: its decorators are parsed in the context that `parseParametersWorker` found,
              // which `parseType` has exited for a function type.
              next = this.parent(next);
              if (this.data(next).kind === NodeDataKind.Type) return false;
              break matched;
            }
            break;
          case Kind.ClassDeclaration:
          case Kind.ClassExpression: {
            const holds =
              isAwait &&
              (this.flags(next) & FLAGS_EXPORT) !== 0 &&
              (this.data(below).kind === NodeDataKind.Member ||
                isSomeAnd(nodePart_205(below), part2 => part2 === Part.Extends || part2 === Part.Implements));
            if (holds) return true;
            break;
          }
          case Kind.FunctionExpression:
            if (below === this.withName(next) && (this.flags(next) & modifier) >>> 0 === modifier) return true;
            break;
          case Kind.ArrowFunction:
            if (this.isParameterWithoutParentheses(next, below)) break matched;
            break;
        }
        if (kindIsFunctionLike(kind) && (this.data(below).kind === NodeDataKind.Param || below === this.withBody(next))) {
          // `parseSimpleArrowFunctionExpression`: the name had been parsed as an expression.
          // The `*` of a method is a flag of its function only.
          const at = this.functionOf(next);
          const function_ = at < this.fns.length ? this.fns[at] : null;
          return function_ !== null && (function_.flags & modifier) >>> 0 === modifier;
        }
      }
      const nextParent = this.parent(next);
      below = next;
      next = nextParent;
    }
  }

  /** True if `child` is the parameter of the arrow function `x => ..` or `async x => ..`. */
  isParameterWithoutParentheses(this: Pinned<FileInInArena>, arrowFunction: Node, child: Node): boolean {
    const firstToken = this.start(arrowFunction);
    const start = this.start(child);
    return (
      this.data(child).kind === NodeDataKind.Param &&
      (start === firstToken || startOfTokenBefore(cowDeref_U8s(this.text), start, letters("async")) === firstToken)
    );
  }

  /**
   * Returns the ranges in which `isInAmbientOrTypeNode` is true: the interfaces, type aliases and type literals, and
   * the `declare` declarations.
   */
  ambientOrTypeRanges(this: Pinned<FileInInArena>): Lasting<TextRange[]> {
    if (this.lazy.cells.ambientOrTypeRangesAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.lazy.cells.ambientOrTypeRangesAt, 0));
      try {
        if (this.lazy.cells.ambientOrTypeRangesAt[0] === null) {
          this.lazy.cells.ambientOrTypeRangesAt[0] = null;
          const hasAmbientNodes = this.hasAmbientNodes();
          const hasTypeStatements = this.interfaces.length !== 0 || this.aliases.length !== 0;
          const statements: Lasting<Stmt[]> = hasAmbientNodes || hasTypeStatements ? this.stmts : [];
          const members: Lasting<Member[]> = hasAmbientNodes ? this.members : [];
          // A range whose end is unknown extends to the end of the file.
          const all = this.types;
          const ranges = pinned(new Vec<TextRange>());
          for (let item = 0; item < statements.length; item++) {
            const statement = statements[item];
            const kind = statement.kind;
            const holds =
              kind.kind === StmtKindTag.Interface ||
              kind.kind === StmtKindTag.TypeAlias ||
              (hasAmbientNodes && holdsFor(this.flagsOfStatement(item >>> 0), flags => (flags & FLAGS_AMBIENT) !== 0));
            if (!holds) continue;
            ranges.push(statement.loc);
          }
          for (const member of members) {
            if ((member.flags & FLAGS_AMBIENT) === 0) continue;
            ranges.push(member.loc);
          }
          for (const item of all) {
            if (item.kind.kind !== TypeNodeKindTag.Object) continue;
            ranges.push(new TextRange(item.pos, item.end === 0 ? 0xffffffff : item.end));
          }
          sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
          ranges.dedupAt((i, k) => {
            const overlaps = ranges.room[i].pos < ranges.room[k].end;
            ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
            return overlaps;
          });
          this.lazy.cells.ambientOrTypeRangesAt[0] = rangeSetIntoBoxed(ranges);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return this.lazy.cells.ambientOrTypeRangesAt[0]!;
  }

  /** True if `e` starts inside an expression that a class extends. */
  isInClassExtends(this: Pinned<FileInInArena>, e: ExprId): boolean {
    // A range whose end is unknown extends to the end of the file.
    if (this.lazy.cells.classExtendsRangesAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.lazy.cells.classExtendsRangesAt, 0));
      try {
        if (this.lazy.cells.classExtendsRangesAt[0] === null) {
          this.lazy.cells.classExtendsRangesAt[0] = null;
          const ranges = pinned(new Vec<TextRange>());
          for (const classe of this.classes) {
            const all: Lasting<u32[]> = [classe.extends_];
            const range = classe.otherExtends.range();
            const ids = this.ids;
            const [from, to] = range;
            for (const item of all) {
              if (!exprIdIsSome(item)) continue;
              ranges.push(new TextRange(this.exprs[item].pos, this.exprs[item].end === 0 ? 0xffffffff : this.exprs[item].end));
            }
            for (let i = from; i < to; i++) {
              const base = exprIdFrom(ids[i]);
              if (!exprIdIsSome(base)) continue;
              ranges.push(new TextRange(this.exprs[base].pos, this.exprs[base].end === 0 ? 0xffffffff : this.exprs[base].end));
            }
          }
          sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
          ranges.dedupAt((i, k) => {
            const overlaps = ranges.room[i].pos < ranges.room[k].end;
            ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
            return overlaps;
          });
          this.lazy.cells.classExtendsRangesAt[0] = rangeSetIntoBoxed(ranges);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const extendsRanges = this.lazy.cells.classExtendsRangesAt[0]!;
    return rangeSetContain_BoxHirTextRanges(extendsRanges, this.exprs[e].pos);
  }

  /** `isInAmbientOrTypeNode`, in one walk up the parents. A node that starts outside every such range needs no walk. */
  isInAmbientOrTypeNode(this: Pinned<FileInInArena>, node: Node): boolean {
    if (this.kind === FileKind.Declaration) return true;
    const ranges = this.ambientOrTypeRanges();
    if (rangeSetIsEmpty(ranges) || !rangeSetContain_BoxHirTextRanges(ranges, this.start(node))) return false;
    let isModifier: boolean = false;
    while (nodeIsSome(node)) {
      const data = this.data(node);
      let isType: boolean;
      if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        const kind = this.stmts[s].kind;
        if (kind.kind === StmtKindTag.Interface || kind.kind === StmtKindTag.TypeAlias) isType = true;
        else isType = false;
      } else if (data.kind === NodeDataKind.Type) {
        const t = data.value;
        if (this.types[t].kind.kind === TypeNodeKindTag.Object) isType = true;
        else isType = false;
      } else {
        isType = false;
      }
      if (isType || (!isModifier && (this.flags(node) & FLAGS_AMBIENT) !== 0)) return true;
      isModifier = this.data(node).kind === NodeDataKind.Modifier;
      node = this.parent(node);
    }
    return (this.kind as FileKind) === FileKind.Declaration;
  }

  /** `isThisProperty` */
  isThisProperty(this: Pinned<FileInInArena>, node: Node): boolean {
    return kindIsAccessExpression(this.withKind(node)) && this.withKind(this.expression(node)) === Kind.ThisKeyword;
  }

  /** `isInPropertyInitializerOrClassStaticBlock` */
  isInPropertyInitializerOrClassStaticBlock(this: Pinned<FileInInArena>, node: Node, ignoreArrowFunctions: boolean): boolean {
    const semaNodeNode = this.findAncestorOrQuit(node, node2 => {
      switch (this.withKind(node2)) {
        case Kind.PropertyDeclaration:
        case Kind.ClassStaticBlockDeclaration:
          return { kind: ControlFlowKind.Break, value: true };
        case Kind.TypeQuery:
        case Kind.JsxClosingElement:
          return { kind: ControlFlowKind.Break, value: false };
        case Kind.ArrowFunction:
          if (!ignoreArrowFunctions) return { kind: ControlFlowKind.Break, value: false };
          break;
        case Kind.Block: {
          const parent = this.withKind(this.parent(node2));
          if (kindIsFunctionLikeDeclaration(parent) && parent !== Kind.ArrowFunction) return { kind: ControlFlowKind.Break, value: false };
          return { kind: ControlFlowKind.Continue, value: true };
        }
      }
      return { kind: ControlFlowKind.Continue, value: true };
    });
    return nodeIsSome(semaNodeNode);
  }

  typeQueryRanges(this: Pinned<FileInInArena>): Lasting<TextRange[]> {
    if (this.lazy.cells.typeQueryRangesAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.lazy.cells.typeQueryRangesAt, 0));
      try {
        if (this.lazy.cells.typeQueryRangesAt[0] === null) {
          this.lazy.cells.typeQueryRangesAt[0] = null;
          // A range whose end is unknown extends to the end of the file.
          const all = this.types;
          const ranges = pinned(new Vec<TextRange>());
          for (const item of all) {
            if (item.kind.kind !== TypeNodeKindTag.Typeof) continue;
            ranges.push(new TextRange(item.pos, item.end === 0 ? 0xffffffff : item.end));
          }
          sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
          ranges.dedupAt((i, k) => {
            const overlaps = ranges.room[i].pos < ranges.room[k].end;
            ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
            return overlaps;
          });
          this.lazy.cells.typeQueryRangesAt[0] = rangeSetIntoBoxed(ranges);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return this.lazy.cells.typeQueryRangesAt[0]!;
  }

  /** See `Checker.uncheckedJsdocTypes`. */
  uncheckedJsdocTypes(this: Pinned<FileInInArena>): Lasting<TextRange[]> {
    if (this.lazy.cells.uncheckedJsdocRangesAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.lazy.cells.uncheckedJsdocRangesAt, 0));
      try {
        if (this.lazy.cells.uncheckedJsdocRangesAt[0] === null) {
          this.lazy.cells.uncheckedJsdocRangesAt[0] = null as Lasting<TextRange[]> | null;
          const f = (): Lasting<TextRange[]> => {
            if (!this.isJs) return rangeSetIntoBoxed(newRangeSet());
            const list = this.jsdocTypes;
            const all: Lasting<[JsDocTypeOwner, u32][]> = list !== null ? list.all() : [];
            const types = this.types;
            const ranges = pinned(new Vec<TextRange>());
            {
              for (const [, ty] of all) {
                ranges.push(new TextRange(this.types[ty].pos, this.types[ty].end));
              }
              for (const type2 of types) {
                const kind = type2.kind;
                const typeNodeId =
                  kind.kind === TypeNodeKindTag.JSDoc && (kind.what === JSDocTypeKind.Optional || kind.what === JSDocTypeKind.Variadic)
                    ? kind.ty
                    : null;
                if (typeNodeId === null) continue;
                const ty = typeNodeId as u32;
                ranges.push(new TextRange(this.types[ty].pos, this.types[ty].end));
              }
            }
            sharedSortUnstableByKey(ranges.all(), range => range.pos, u32Cmp);
            ranges.dedupAt((i, k) => {
              const overlaps = ranges.room[i].pos < ranges.room[k].end;
              ranges.room[k] = ranges.room[k].withEnd(overlaps ? Math.max(ranges.room[k].end, ranges.room[i].end) : ranges.room[k].end);
              return overlaps;
            });
            return rangeSetIntoBoxed(ranges);
          };
          this.lazy.cells.uncheckedJsdocRangesAt[0] = f();
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return this.lazy.cells.uncheckedJsdocRangesAt[0]!;
  }

  /**
   * `IsInTypeQuery`. The operand of a `typeof` in a type is stored as an expression. A node that starts outside
   * every `typeof` type needs no walk. That matters because the walk from each link of `a.b.b ..` is as long as the
   * rest of the chain.
   */
  isInTypeQuery(this: Pinned<FileInInArena>, node: Node): boolean {
    const queryRanges = this.typeQueryRanges();
    // A name's start isn't known without the text, but it's inside the node it names.
    if (rangeSetIsEmpty(queryRanges) || !rangeSetContain_BoxHirTextRanges(queryRanges, this.start(nodeRow(node)))) return false;
    for (;;) {
      const data = this.data(node);
      switch (data.kind) {
        case NodeDataKind.Expr: {
          const kind = fileInCheckedKind(this, data.value);
          if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.This || kind.kind === ExprKindTag.Dot) break;
          return false;
        }
        case NodeDataKind.Part:
          if (data.first === Part.Name) break;
          return false;
        case NodeDataKind.Type: {
          const t = data.value;
          if (this.types[t].kind.kind === TypeNodeKindTag.Typeof) return true;
          return false;
        }
        default:
          return false;
      }
      node = this.parent(node);
    }
  }

  /** `getSuperContainer` with `stopOnFunctions` */
  getSuperContainer(this: Pinned<FileInInArena>, node: Node): Node {
    for (;;) {
      node = this.parent(node);
      switch (this.withKind(node)) {
        case Kind.Unknown:
          return NODE_NONE;
        case Kind.ComputedPropertyName:
          node = this.parent(node);
          break;
        case Kind.FunctionDeclaration:
        case Kind.FunctionExpression:
        case Kind.ArrowFunction:
        case Kind.PropertyDeclaration:
        case Kind.PropertySignature:
        case Kind.MethodDeclaration:
        case Kind.MethodSignature:
        case Kind.Constructor:
        case Kind.GetAccessor:
        case Kind.SetAccessor:
        case Kind.ClassStaticBlockDeclaration:
          return node;
        case Kind.Decorator: {
          const parent = this.parent(node);
          if (this.withKind(parent) === Kind.Parameter && kindIsClassElement(this.withKind(this.parent(parent)))) {
            node = this.parent(parent);
          } else if (kindIsClassElement(this.withKind(parent))) {
            node = parent;
          }
          break;
        }
      }
    }
  }

  /** `GetDeclarationContainer` */
  getDeclarationContainer(this: Pinned<FileInInArena>, node: Node): Node {
    const declaration = this.findAncestor(this.getRootDeclaration(node), node2 => {
      const withKind = this.withKind(node2);
      let holds: boolean;
      switch (withKind) {
        case Kind.VariableDeclaration:
        case Kind.VariableDeclarationList:
        case Kind.ImportSpecifier:
        case Kind.NamedImports:
        case Kind.NamespaceImport:
        case Kind.ImportClause:
          holds = true;
          break;
        default:
          holds = false;
      }
      return !holds;
    });
    return this.parent(declaration);
  }
}

/** `node.Flags&NodeFlagsYieldContext != 0` */
export function fileInYieldContext(self: Pinned<FileInInArena>, node: Node): boolean {
  const contextOf = self.contextOf(node, FLAGS_GENERATOR);
  const y = true as boolean | ThrownSemaNodeNode;
  return contextOf instanceof ThrownSemaNodeNode
    ? y instanceof ThrownSemaNodeNode && contextOf.error === y.error
    : !(y instanceof ThrownSemaNodeNode) && contextOf === y;
}

/** `KindFirstTypeNode <= kind && kind <= KindLastTypeNode` */
function isInTypeNodeRange(kind: Kind): boolean {
  "use inline";
  return kind >= Kind.TypePredicate && kind <= Kind.ImportType;
}

/** The inverse of `ModifierToFlag`. */
function kindOfModifier(flag: Flags): Kind {
  let found: [u32, Kind] | null = null;
  for (const item of KINDS) {
    const modifier = item[0];
    if (modifier === flag) {
      found = item;
      break;
    }
  }
  return found !== null ? found[1] : Kind.Unknown;
}

const KINDS: Lasting<[Flags, Kind][]> = [
  [FLAGS_EXPORT, Kind.ExportKeyword],
  [FLAGS_DEFAULT, Kind.DefaultKeyword],
  [FLAGS_AMBIENT, Kind.DeclareKeyword],
  [FLAGS_ABSTRACT, Kind.AbstractKeyword],
  [FLAGS_ASYNC, Kind.AsyncKeyword],
  [FLAGS_STATIC, Kind.StaticKeyword],
  [FLAGS_READONLY, Kind.ReadonlyKeyword],
  [FLAGS_PRIVATE, Kind.PrivateKeyword],
  [FLAGS_PROTECTED, Kind.ProtectedKeyword],
  [FLAGS_PUBLIC, Kind.PublicKeyword],
  [FLAGS_OVERRIDE, Kind.OverrideKeyword],
  [FLAGS_ACCESSOR, Kind.AccessorKeyword],
  [FLAGS_CONST, Kind.ConstKeyword],
  [FLAGS_IN, Kind.InKeyword],
  [FLAGS_OUT, Kind.OutKeyword],
];

export class ThrownSemaNodeNode implements Value {
  constructor(readonly error: u32) {}
}

export class OfSemaNodeNode {
  static hashOne(self: Node): u64 {
    "use inline";
    return partsHashOne<u32>(self, u32Hash);
  }

  static eq(self: SemaAtom, other: SemaAtom): boolean {
    "use inline";
    return atomEq(self, other);
  }
}

function toNodeToNodeInline_StmtId2(self: StmtId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<StmtId>(self, file, stmtIdToNode);
}

function toNodeToChild_StmtId2(self: StmtId, file: Pinned<FileInInArena>): Node {
  return toChild<StmtId>(self, file, stmtIdToNode);
}

function toNodeToNodeInline_ModifierId2(self: ModifierId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<ModifierId>(self, file, modifierIdToNode);
}

function toNodeToChild_ModifierId2(self: ModifierId, file: Pinned<FileInInArena>): Node {
  return toChild<ModifierId>(self, file, modifierIdToNode);
}

function toNodeToNodeInline_PatPropId2(self: PatPropId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<PatPropId>(self, file, patPropIdToNode);
}

function toNodeToChild_PatPropId2(self: PatPropId, file: Pinned<FileInInArena>): Node {
  return toChild<PatPropId>(self, file, patPropIdToNode);
}

function toNodeToNodeInline_PatElemId2(self: PatElemId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<PatElemId>(self, file, patElemIdToNode);
}

function toNodeToChild_PatElemId2(self: PatElemId, file: Pinned<FileInInArena>): Node {
  return toChild<PatElemId>(self, file, patElemIdToNode);
}

function toNodeToNodeInline_PatId2(self: PatId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<PatId>(self, file, patIdToNode);
}

function toNodeToChild_PatId2(self: PatId, file: Pinned<FileInInArena>): Node {
  return toChild<PatId>(self, file, patIdToNode);
}

function toNodeToNodeInline_TypeNodeId2(self: TypeNodeId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<TypeNodeId>(self, file, typeNodeIdToNode);
}

function toNodeToChild_TypeNodeId2(self: TypeNodeId, file: Pinned<FileInInArena>): Node {
  return toChild<TypeNodeId>(self, file, typeNodeIdToNode);
}

function toNodeToNodeInline_TypeParamId2(self: TypeParamId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<TypeParamId>(self, file, typeParamIdToNode);
}

function toNodeToChild_TypeParamId2(self: TypeParamId, file: Pinned<FileInInArena>): Node {
  return toChild<TypeParamId>(self, file, typeParamIdToNode);
}

function toNodeToNodeInline_ParamId2(self: ParamId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<ParamId>(self, file, paramIdToNode);
}

function toNodeToChild_ParamId2(self: ParamId, file: Pinned<FileInInArena>): Node {
  return toChild<ParamId>(self, file, paramIdToNode);
}

function toNodeToNodeInline_MemberId2(self: MemberId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<MemberId>(self, file, memberIdToNode);
}

function toNodeToChild_MemberId2(self: MemberId, file: Pinned<FileInInArena>): Node {
  return toChild<MemberId>(self, file, memberIdToNode);
}

function toNodeToNodeInline_PropId2(self: PropId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<PropId>(self, file, propIdToNode);
}

function toNodeToChild_PropId2(self: PropId, file: Pinned<FileInInArena>): Node {
  return toChild<PropId>(self, file, propIdToNode);
}

function toNodeToNodeInline_EnumMemberId2(self: EnumMemberId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<EnumMemberId>(self, file, enumMemberIdToNode);
}

function toNodeToChild_EnumMemberId2(self: EnumMemberId, file: Pinned<FileInInArena>): Node {
  return toChild<EnumMemberId>(self, file, enumMemberIdToNode);
}

function toNodeToNodeInline_CaseId2(self: CaseId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<CaseId>(self, file, caseIdToNode);
}

function toNodeToChild_CaseId2(self: CaseId, file: Pinned<FileInInArena>): Node {
  return toChild<CaseId>(self, file, caseIdToNode);
}

function toNodeToNodeInline_VarDeclId2(self: VarDeclId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<VarDeclId>(self, file, varDeclIdToNode);
}

function toNodeToChild_VarDeclId2(self: VarDeclId, file: Pinned<FileInInArena>): Node {
  return toChild<VarDeclId>(self, file, varDeclIdToNode);
}

function toNodeToNodeInline_ImportSpecId2(self: ImportSpecId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<ImportSpecId>(self, file, importSpecIdToNode);
}

function toNodeToChild_ImportSpecId2(self: ImportSpecId, file: Pinned<FileInInArena>): Node {
  return toChild<ImportSpecId>(self, file, importSpecIdToNode);
}

function toNodeToNodeInline_ExportSpecId2(self: ExportSpecId, file: Pinned<FileInInArena>): Node {
  return toNodeInline<ExportSpecId>(self, file, exportSpecIdToNode);
}

function toNodeToChild_ExportSpecId2(self: ExportSpecId, file: Pinned<FileInInArena>): Node {
  return toChild<ExportSpecId>(self, file, exportSpecIdToNode);
}
