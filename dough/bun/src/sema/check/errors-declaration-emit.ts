"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix, stripPrefixBytes, stripSuffix, trimAscii, twoBytes } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isSame,
  isText,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOf, recordsOver, roomyRecords } from "../../../rust/records.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, sortPart, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, int, letters, subarray, u64 } from "dough";
import { isIdentifier } from "../../bun-core/string/identifier.ts";
import {
  contains,
  containsChar,
  immutableCountChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfCharUsize,
  lastIndexOf,
  split,
  splitAny,
  splitOnce,
} from "../../bun-core/string/immutable.ts";
import { isStrictModeReservedWord } from "../../bun-core/string/index.ts";
import { boolAndU32CmpOrd2, partsHashOne, u32Cmp, u32Hash, vecAtomAtomAndSymDefault, vecSymDefault } from "../../common/answers.ts";
import {
  OfSymAndFileId,
  OfSymAndU32AndResolutionMode,
  OfSymAndU32AndU32,
  OfSymAndU32AndU32AndErrorsDeclarationEmitMeani,
  OfU32AndBindDecl,
} from "../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { repeat } from "../../model/alloc/slice.ts";
import { replacen, trimEndWith } from "../../model/bstr/ext-slice.ts";
import { RSplit, Split } from "../../model/core/slice/iter.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import {
  ATOM_NONE,
  KNOWN_default,
  type SemaAtom,
  atomIsNone,
  atomIsSome,
  constructor,
  export_equals,
  exports,
  numberToString,
  prototype,
} from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  type JsDeclarationKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONST,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_LITERAL,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  assignmentDeclarationKind,
  declHash_126,
  declTypeParamsOfClassOrInterface,
  definePropertyCall,
  equalsDecl,
  equalsMemberOwner,
  getValueOfDecl,
  isModuleExports,
  requireCallArgument,
  requiredSpecifier,
  scopeIdIsNone,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { wasDiscarded } from "./commit.ts";
import { declaredType, enumMemberValue, resolveEntityNameExpression } from "./decl.ts";
import { Enclosing, enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import { errorRangeOfDeclaration, filesLocOfDeclaration, filesStatementOfDeclaration, mergedResolvedSymbol } from "./errors.ts";
import { emitsFirst } from "./errors-aliases.ts";
import { ExportName, keywordsContains } from "./errors-declaration-emit/commonjs.ts";
import { declarationNameStart, isExternalModuleAugmentation } from "./errors-duplicates.ts";
import {
  type Emit,
  finishIsolatedDeclarations,
  isOptionalParameter,
  isThisParameter,
  isoHasInferredType,
  isoIsPrimitiveLiteral,
  isoReport,
  isoReportDynamicName,
  isoReportExpandos,
  isoReportPredicateParameter,
  isoTransformEnum,
  isoTransformImport,
  isoTypeOfDeclared,
  isoTypeOfMember,
  newIsolatedDeclarations,
  requiresAddingImplicitUndefined,
} from "./errors-isolated-declarations.ts";
import { rootPattern } from "./errors-names-and-exports.ts";
import { atomText, sourceText } from "./explain.ts";
import { classSym, symbolOfIdentifier, typeOfExpr } from "./expr.ts";
import type { Checker } from "./flow.ts";
import {
  atoms,
  checkerBound,
  checkerHir,
  data,
  exprsByKind,
  indexComponents,
  isFreshLiteral,
  isObjectType,
  isStackLow,
  widenLiteral,
} from "./index.ts";
import { instantiate } from "./instantiate.ts";
import { declarationsOfMember, isLateBound } from "./late-bound.ts";
import {
  DECLARATION_EMIT_NODE_BUILDER_FLAGS,
  type Report,
  ReportKind,
  type ReusedNode,
  ReusedNodeKind,
  SymbolTracker,
  WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL,
  YieldModuleSymbol,
  createExpressionFromSymbolChain,
  getTextOfNode,
  quoted,
  serializeReturnTypeForSignature,
  serializeTypeForDeclaration,
  serializeTypeForExpression,
  serializeTypeParametersForSignature,
  specifierOfModule,
  symbolToExpression,
  symbolToString,
  textOfReusedNode,
  tryJsTypeNodeToTypeNode,
  typeToTypeNode,
  variableDeclarationOfObjectLiteral,
} from "./print.ts";
import { isIdentical } from "./relate.ts";
import {
  baseTypes,
  checkerMembers,
  getPropertyOfType,
  isImplementationAfter,
  isMemberSymbol,
  isNextStatement,
  memberName,
  membersOfSymbol,
  nameOfIndexComponent,
  structured,
  typeOfIndexComponent,
  typeOfProp,
  typeOfProperty,
} from "./shape.ts";
import { ArgKind, Reported, addDiagnostic, newDiagnostic, numberText, sinkHeld } from "./sink.ts";
import {
  endOfNameAt,
  endOfNode,
  endOfTokenBefore,
  getErrorRangeForNode,
  getLeadingCommentRanges,
  getTrailingCommentRanges,
  lineBreakLen,
  skipTriviaFrom,
} from "./spans.ts";
import {
  AliasTargetKind,
  checkerWidened,
  equalsAliasTarget,
  flagsOfAliasTarget,
  propertyOfAlias,
  resolve,
  resolveAlias,
  typeOfPat,
  typeOfSymbol,
} from "./symbols.ts";
import { positionInProgramOrder } from "./unions.ts";
import { changeExtension, compareStringsCaseInsensitive } from "../config.ts";
import {
  type AliasId,
  BinOp,
  type ClassId,
  EXPR_ID_NONE,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_TYPE_ONLY,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  type ImportId,
  type InterfaceId,
  JsDocTypeOwnerKind,
  type MemberId,
  MemberKind,
  type ModifierId,
  ModifierKindTag,
  type ModuleId,
  ModuleNameKind,
  OfStmtId,
  type ParamId,
  type PatId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  PropKind,
  ReferenceKind,
  ResolutionMode,
  type Span,
  type SpecifierUse,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  arenaFewMapGet,
  enumMemberIdFrom,
  exportSpecIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIsInJsdoc,
  fileInJsdocType,
  fileInParamModifiers,
  fileInStmtModifiers,
  firstIdentifier as hirFirstIdentifier,
  fnIdIsNone,
  fnIdIsSome,
  fnIdSome,
  getValueOfPropKey,
  importSpecIdFrom,
  isEntityNameExpression,
  isParenthesized,
  isStringOrNumericLiteralLike,
  isStringOrNumericLiteralLikeInParentheses,
  memberIdFrom,
  modifierIdFrom,
  nameIdFrom,
  paramIdFrom,
  paramIdSome,
  parenthesesAround,
  patElemIdFrom,
  patPropIdFrom,
  propKeyName,
  specifierKindIsDynamic,
  startInsideParentheses,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  stmtIdSome,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
  varDeclIdFrom,
  varDeclIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../json.ts";
import {
  type FileInInArena,
  Kind,
  NODE_FILE,
  NODE_NONE,
  type Node,
  NodeDataKind,
  Part,
  aliasIdToNode,
  classIdToNode,
  enumMemberIdToNode,
  exprIdToNode,
  fnIdToNode,
  interfaceIdToNode,
  memberIdToNode,
  moduleIdToNode,
  nodeIsNone,
  nodeIsSome,
  nodePart_205,
  nodeWith,
  paramIdToNode,
  patIdToNode,
  patPropIdToNode,
  stmtIdToNode,
  typeNodeIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import {
  type Exports,
  type FileId,
  OfFileId,
  OfSym,
  Sym,
  fileIdHash,
  getOutputExtension,
  modeForUsageLocation,
  sourceFileMayBeEmitted,
  symCmp,
} from "../program.ts";
import { ReadingTask } from "../program/retire.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import {
  JsxEmit,
  ObjectKind,
  ancestors,
  bestPattern,
  containsPath,
  ensurePathIsNonModuleName,
  equateStringCaseInsensitive,
  getBaseFileName,
  getDeclarationFileExtension,
  getRelativePathFromDirectory,
  getRootLength,
  hasTsImplementationExtension,
  inside,
  isApplicableVersionedTypesKey,
  isDeclarationFileName,
  isRelative,
  isRootedDiskPath,
  join,
  knownExtension,
  nodeModulePathParts,
  normalizePath,
  objectKind,
  outputDeclarationFileName,
  parentDirectory,
  pathIsRelative,
  pathsOfTypesVersions,
  removeFileExtension,
} from "../resolve.ts";
import { PROCESS_RESOLUTION_TABLE } from "../tables.ts";
import {
  EnumValueKind,
  type IndexComponent,
  IndexComponentKind,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_READONLY,
  type Prop,
  PropSourceKind,
  TypeDataKind,
  type TypeId,
} from "../types.ts";
import { type List, listDeref, sharedSortBy, sharedSortByKey } from "../util.ts";
import { empty } from "../../ahead.ts";
import { noteAliasLookedUp } from "./errors-modules.ts";

const PROCESS_ENDING_TABLE: Lasting<Bytes[]> = [
  letters(".ts"),
  letters(".tsx"),
  letters(".d.ts"),
  letters(".js"),
  letters(".jsx"),
  letters(".cts"),
  letters(".d.cts"),
  letters(".cjs"),
  letters(".mts"),
  letters(".d.mts"),
  letters(".mjs"),
  letters(".json"),
];

class SymbolTrackerImplAsSymbolTracker extends SymbolTracker {
  constructor(readonly it: Pinned<SymbolTrackerImpl>) {
    super();
  }

  trackSymbol(a: Checker, b: Sym, c: Enclosing | null, d: u32): boolean {
    return this.it.trackSymbol(a, b, c, d);
  }

  report(a: Checker, b: Report): void {
    this.it.report(a, b);
  }

  reportInferenceFallback(a: Checker, b: u32, c: u32): void {
    this.it.reportInferenceFallback(a, b, c);
  }

  reportPredicateParameter(a: Checker, b: u32, c: u32): void {
    this.it.reportPredicateParameter(a, b, c);
  }

  reportTruncationError(a: Checker): void {
    this.it.reportTruncationError(a);
  }
}

function equalsTable(table: Table, table2: Table): boolean {
  switch (table.kind) {
    case TableKind.Locals:
      return table2.kind === TableKind.Locals && table.first === table2.first && table.second === table2.second;
    case TableKind.TypeMembers:
      return table2.kind === TableKind.TypeMembers && table.value.equals(table2.value);
    case TableKind.Exports:
      return table2.kind === TableKind.Exports && table.value.equals(table2.value);
    case TableKind.ResolvedExports:
      return table2.kind === TableKind.ResolvedExports && table.value.equals(table2.value);
    case TableKind.Globals:
      return table2.kind === TableKind.Globals;
  }
}

export function meaningEq(self: Meaning, other: Meaning): boolean {
  return self === other;
}

function tableEq(self: Table, other: Table): boolean {
  return equalsTable(self, other);
}

/** `endOfChain` of `getSymbolChain` */
export const enum EndOfChain {
  No,
  Yes,
}

export function meaningHash_50(self: Meaning, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/** The meaning a name is resolved with. */
export const enum Meaning {
  /** `SymbolFlagsNone` */
  None,
  Value,
  /**
   * `SymbolFlagsValue | SymbolFlagsExportValue`, which `getQualifiedLeftMeaning` doesn't treat as
   * `SymbolFlagsValue`.
   */
  ValueOfName,
  Type,
  Namespace,
}

/**
 * Converts `SymFlags.TYPE`, `NAMESPACE` or `VALUE`. `withExportValue` means `SymbolFlagsValue |
 * SymbolFlagsExportValue`.
 */
function meaningFromFlags(meaning: SymFlags, withExportValue: boolean): Meaning {
  "use inline";
  if (meaning === SYM_FLAGS_TYPE) return Meaning.Type;
  if (meaning === SYM_FLAGS_NAMESPACE) return Meaning.Namespace;
  if (withExportValue) return Meaning.ValueOfName;
  return Meaning.Value;
}

function meaningFlags(self: Meaning): SymFlags {
  "use inline";
  switch (self) {
    case Meaning.None:
      return 0;
    case Meaning.Value:
    case Meaning.ValueOfName:
      return SYM_FLAGS_VALUE;
    case Meaning.Type:
      return SYM_FLAGS_TYPE;
    default:
      return SYM_FLAGS_NAMESPACE;
  }
}

/** `getQualifiedLeftMeaning` */
function meaningLeft(self: Meaning): Meaning {
  "use inline";
  if (self === Meaning.Value) return Meaning.Value;
  return Meaning.Namespace;
}

function tableHash_99(self: Table, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case TableKind.Locals: {
      const { first: self0, second: self1 } = self;
      u32Hash(self0, state);
      u32Hash(self1, state);
      return;
    }
    case TableKind.TypeMembers:
      self.value.hash2(state);
      return;
    case TableKind.Exports:
      self.value.hash2(state);
      return;
    case TableKind.ResolvedExports:
      self.value.hash2(state);
      return;
    default:
      return;
  }
}

/** `symbolTableID` */
const enum TableKind {
  Locals,
  /** The members of a class or an interface that are types: the type parameters of all its declarations. */
  TypeMembers,
  Exports,
  ResolvedExports,
  Globals,
}
type Table =
  | { readonly kind: TableKind.Locals; readonly first: FileId; readonly second: ScopeId }
  | { readonly kind: TableKind.TypeMembers; readonly value: Sym }
  | { readonly kind: TableKind.Exports; readonly value: Sym }
  | { readonly kind: TableKind.ResolvedExports; readonly value: Sym }
  | { readonly kind: TableKind.Globals };

/** `printer.SymbolAccessibility` */
const enum AccessibilityKind {
  /** With `AliasesToMakeVisible`. */
  Accessible,
  NotAccessible,
  CannotBeNamed,
  NotResolved,
}
type Accessibility =
  | { readonly kind: AccessibilityKind.Accessible; readonly value: Pinned<Vec<[FileId, StmtId]>> }
  | { readonly kind: AccessibilityKind.NotAccessible }
  | { readonly kind: AccessibilityKind.CannotBeNamed }
  | { readonly kind: AccessibilityKind.NotResolved };

/** `printer.SymbolAccessibilityResult` */
class Access implements Value {
  constructor(
    public accessibility: Accessibility,
    readonly symbolName: Inline<Pinned<Buf>>,
    readonly moduleName: Inline<Pinned<Buf>>,
    /** The span of `ErrorNode`. */
    public errorNode: [u32, u32] | null,
  ) {}

  moved(): Access {
    return new Access(this.accessibility, this.symbolName.moved(), this.moduleName.moved(), this.errorNode);
  }

  static accessible(aliases: Pinned<Vec<[FileId, StmtId]>>): Access {
    "use inline";
    return new Access(
      { kind: AccessibilityKind.Accessible, value: aliases },
      /* symbolName */ new Buf(),
      /* moduleName */ new Buf(),
      /* errorNode */ null,
    );
  }

  isAccessible(this: Pinned<Access>): boolean {
    "use inline";
    if (this.accessibility.kind === AccessibilityKind.Accessible) return true;
    return false;
  }
}

/** `GetSymbolAccessibilityDiagnostic`, identified by how it's created. */
const enum ContextKind {
  /** `createGetSymbolAccessibilityDiagnosticForNode`. With `NONE`, no diagnostic is reported. */
  ForNode,
  /** `createGetSymbolAccessibilityDiagnosticForNodeName` */
  ForNodeName,
  /** `transformExportAssignment`: 4082 at the statement. */
  DefaultExport,
  /**
   * `transformClassDeclaration` for a class that extends an expression that isn't a name: 4020 at the
   * `ExpressionWithTypeArguments`.
   */
  ExtendsClause,
}
type Context =
  | { readonly kind: ContextKind.ForNode; readonly value: Node }
  | { readonly kind: ContextKind.ForNodeName; readonly value: Node }
  | { readonly kind: ContextKind.DefaultExport; readonly value: Node }
  | { readonly kind: ContextKind.ExtendsClause; readonly value: Node };

/** An error. */
class TrackerDiagnostic implements Value {
  constructor(
    public start: u32,
    public end: u32,
    public code: u32,
    readonly args: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly related: Inline<Pinned<Records<Reported>>>,
  ) {}

  moved(): TrackerDiagnostic {
    return new TrackerDiagnostic(this.start, this.end, this.code, this.args.moved(), this.related.moved());
  }

  become(this: Pinned<TrackerDiagnostic>, other: TrackerDiagnostic): void {
    this.start = other.start;
    this.end = other.end;
    this.code = other.code;
    this.args.become(other.args);
    this.related.become(other.related);
  }
}

/**
 * `SymbolTrackerImpl` with its `SymbolTrackerSharedState` (tracker.go). They're separate there so that the transformer
 * can hold a pointer to the second. The checker is passed to it.
 */
class SymbolTrackerImpl implements Value {
  constructor(
    readonly currentSourceFile: FileId,
    readonly diagnostics: Inline<Pinned<Records<TrackerDiagnostic>>>,
    public getSymbolAccessibilityDiagnostic: Context,
    public errorNameNode: Node,
    readonly fallbackStack: Inline<Pinned<Vec<Node>>>,
    readonly lateMarkedStatements: Inline<Pinned<Vec<StmtId>>>,
    public watchedClassSymbol: Sym | null,
    public classSymbolTracked: boolean,
    /** `state.isolatedDeclarations`, with the inputs and the results of `getIsolatedDeclarationError`. */
    public isolatedDeclarations: Pinned<Emit> | null,
  ) {}

  /** `GetTextOfNode` */
  text(this: Pinned<SymbolTrackerImpl>, c: Checker, node: Node): Buf {
    const file = this.currentSourceFile;
    return sourceText(c, file, checkerHir(c, file).start(node), endOfNode(c, file, node));
  }

  addDiagnostic(this: Pinned<SymbolTrackerImpl>, range: [u32, u32], code: u32, args: Pinned<Vec<Pinned<Buf>>>): void {
    "use inline";
    this.diagnostics.push(
      new TrackerDiagnostic(/* start */ range[0], /* end */ range[1], code, args.moved(), /* related */ new Records<Reported>()),
    );
  }

  /**
   * `getSymbolAccessibilityDiagnostic`: `diagnosticMessage`, `typeName`, `errorNode`. Returns `null` if no
   * diagnostic is reported.
   */
  accessibilityDiagnostic(this: Pinned<SymbolTrackerImpl>, c: Checker, access: Pinned<Access>): [u32, Node, Node] | null {
    const hir = checkerHir(c, this.currentSourceFile);
    // `selectDiagnosticBasedOnModuleName`
    // `selectDiagnosticBasedOnModuleNameNoNameCheck`
    const hasModule = access.moduleName.length !== 0;
    const byMemberKind = (member: Node, staticCodes: [u32, u32, u32], inClass: [u32, u32, u32], other: [u32, u32]): u32 => {
      // The codes for a static member, for any other member of a class declaration, and for the rest.
      if (hir.isStatic(member))
        return !hasModule
          ? staticCodes[2]
          : access.accessibility.kind === AccessibilityKind.CannotBeNamed
            ? staticCodes[0]
            : staticCodes[1];
      if (hir.withKind(hir.parent(member)) === Kind.ClassDeclaration)
        return !hasModule ? inClass[2] : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? inClass[0] : inClass[1];
      const [privateModule, privateName] = other;
      return hasModule ? privateModule : privateName;
    };
    const symbolAccessibilityDiagnostic = this.getSymbolAccessibilityDiagnostic;
    let node: u32;
    let isForName: boolean;
    switch (symbolAccessibilityDiagnostic.kind) {
      case ContextKind.ForNode:
        node = symbolAccessibilityDiagnostic.value;
        isForName = false;
        break;
      case ContextKind.ForNodeName:
        node = symbolAccessibilityDiagnostic.value;
        isForName = true;
        break;
      case ContextKind.DefaultExport: {
        const node = symbolAccessibilityDiagnostic.value;
        return [4082, NODE_NONE, node];
      }
      case ContextKind.ExtendsClause: {
        const node = symbolAccessibilityDiagnostic.value;
        return [4020, hir.withName(hir.parent(hir.parent(node))), node];
      }
    }
    const kind = hir.withKind(node);
    const parent = hir.parent(node);
    const name = getNameOfDeclaration(hir, node);
    switch (kind) {
      case Kind.VariableDeclaration:
      case Kind.BindingElement:
        // `getVariableDeclarationTypeVisibilityDiagnosticMessage`
        return [!hasModule ? 4025 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4023 : 4024, name, node];
      case Kind.PropertyDeclaration:
      case Kind.PropertySignature:
      case Kind.PropertyAccessExpression:
      case Kind.ElementAccessExpression:
      case Kind.BinaryExpression:
        // `getAccessorNameVisibilityDiagnosticMessage`
        return [byMemberKind(node, [4026, 4027, 4028], [4029, 4030, 4031], [4032, 4033]), name, node];
      case Kind.GetAccessor:
        if (isForName) return [byMemberKind(node, [4026, 4027, 4028], [4029, 4030, 4031], [4032, 4033]), name, node];
        if (hir.isStatic(node)) {
          return [!hasModule ? 4040 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4038 : 4039, name, name];
        }
        return [!hasModule ? 4043 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4041 : 4042, name, name];
      case Kind.SetAccessor: {
        if (isForName) return [byMemberKind(node, [4026, 4027, 4028], [4029, 4030, 4031], [4032, 4033]), name, node];
        if (hir.isStatic(node)) {
          // `getAccessorDeclarationTypeVisibilityDiagnosticMessage`
          const privateModule = 4034 as u32;
          const privateName = 4035 as u32;
          return [hasModule ? privateModule : privateName, name, name];
        }
        const privateModule = 4036 as u32;
        const privateName = 4037 as u32;
        return [hasModule ? privateModule : privateName, name, name];
      }
      case Kind.MethodDeclaration:
      case Kind.MethodSignature:
        if (isForName) {
          // `getMethodNameVisibilityDiagnosticMessage`
          const code = byMemberKind(node, [0xfff, 0x1000, 0x1001], [0x1002, 4099, 0x1004], [4101, 4102]);
          return [code, name, node];
        }
        break;
      case Kind.ConstructSignature:
      case Kind.CallSignature:
      case Kind.IndexSignature:
      case Kind.FunctionDeclaration:
        break;
      case Kind.Parameter: {
        if (hir.isParameterPropertyDeclaration(node) && (hir.flags(parent) & FLAGS_PRIVATE) !== 0) {
          // A parameter property of a private constructor.
          return [!hasModule ? 4031 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4029 : 4030, name, node];
        }
        // `getParameterDeclarationTypeVisibilityDiagnosticMessage`
        const withKind = hir.withKind(parent);
        let code: u32;
        switch (withKind) {
          case Kind.Constructor:
            code = !hasModule ? 4063 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4061 : 4062;
            break;
          case Kind.ConstructSignature:
          case Kind.ConstructorType: {
            const privateModule = 4064 as u32;
            const privateName = 4065 as u32;
            code = hasModule ? privateModule : privateName;
            break;
          }
          case Kind.CallSignature: {
            const privateModule = 4066 as u32;
            const privateName = 4067 as u32;
            code = hasModule ? privateModule : privateName;
            break;
          }
          case Kind.IndexSignature: {
            const privateModule = 4091 as u32;
            const privateName = 4092 as u32;
            code = hasModule ? privateModule : privateName;
            break;
          }
          case Kind.MethodDeclaration:
          case Kind.MethodSignature:
            code = byMemberKind(parent, [4068, 4069, 4070], [4071, 4072, 4073], [4074, 4075]);
            break;
          case Kind.FunctionDeclaration:
          case Kind.FunctionType:
            code = !hasModule ? 4078 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4076 : 4077;
            break;
          case Kind.SetAccessor:
          case Kind.GetAccessor:
            code = !hasModule ? 4106 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4108 : 4107;
            break;
          default:
            return null;
        }
        return [code, name, node];
      }
      case Kind.TypeParameter: {
        // `getTypeParameterConstraintVisibilityDiagnosticMessage`
        const withKind = hir.withKind(parent);
        let code: u32;
        switch (withKind) {
          case Kind.ClassDeclaration:
            code = 4002;
            break;
          case Kind.InterfaceDeclaration:
            code = 4004;
            break;
          case Kind.MappedType:
            code = 4103;
            break;
          case Kind.ConstructorType:
          case Kind.ConstructSignature:
            code = 4006;
            break;
          case Kind.CallSignature:
            code = 4008;
            break;
          case Kind.MethodDeclaration:
          case Kind.MethodSignature:
            if (hir.isStatic(parent)) {
              code = 4010;
              break;
            }
            if (hir.withKind(hir.parent(parent)) === Kind.ClassDeclaration) code = 4012;
            else code = 4014;
            break;
          case Kind.FunctionType:
          case Kind.FunctionDeclaration:
            code = 4016;
            break;
          case Kind.InferType:
            code = 4085;
            break;
          case Kind.TypeAliasDeclaration:
            code = 4083;
            break;
          default:
            return null;
        }
        return [code, name, node];
      }
      case Kind.ExpressionWithTypeArguments: {
        const holder = hir.parent(parent);
        const withKind = hir.withKind(holder);
        const parentPart = nodePart_205(parent);
        const code =
          withKind === Kind.ClassDeclaration && parentPart !== null && parentPart === Part.Implements
            ? 4019
            : withKind === Kind.ClassDeclaration && nodeIsSome(hir.withName(holder))
              ? 4020
              : withKind === Kind.ClassDeclaration
                ? 4021
                : 4022;
        return [code, hir.withName(holder), node];
      }
      case Kind.ImportEqualsDeclaration:
        return [4000, name, node];
      case Kind.TypeAliasDeclaration: {
        const privateModule = 4084 as u32;
        const privateName = 4081 as u32;
        return [hasModule ? privateModule : privateName, name, hir.typeNode(node)];
      }
      case Kind.CallExpression: {
        // `Object.defineProperty(exports, "name", descriptor)`
        const data = hir.data(node);
        if (data.kind !== NodeDataKind.Expr) return null;
        const propertyCall = definePropertyCall(hir, data.value);
        if (propertyCall === null) return null;
        const key = hir.child(propertyCall[1]);
        return [!hasModule ? 4025 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4023 : 4024, key, key];
      }
      default:
        return null;
    }
    // `getReturnTypeVisibilityDiagnosticMessage`, at the name if there is one, otherwise at the whole node.
    let code: u32;
    switch (kind) {
      case Kind.ConstructSignature: {
        const privateModule = 4044 as u32;
        const privateName = 4045 as u32;
        code = hasModule ? privateModule : privateName;
        break;
      }
      case Kind.CallSignature: {
        const privateModule = 4046 as u32;
        const privateName = 4047 as u32;
        code = hasModule ? privateModule : privateName;
        break;
      }
      case Kind.IndexSignature: {
        const privateModule = 4048 as u32;
        const privateName = 4049 as u32;
        code = hasModule ? privateModule : privateName;
        break;
      }
      case Kind.FunctionDeclaration:
        code = !hasModule ? 4060 : access.accessibility.kind === AccessibilityKind.CannotBeNamed ? 4058 : 4059;
        break;
      default:
        code = byMemberKind(node, [4050, 4051, 4052], [4053, 4054, 4055], [4056, 4057]);
    }
    return [code, NODE_NONE, nodeIsSome(name) ? name : node];
  }

  /** `handleSymbolAccessibilityError`. Returns true if an error is reported. */
  handleSymbolAccessibilityError(this: Pinned<SymbolTrackerImpl>, c: Checker, access: Pinned<Access>): boolean {
    const accessibility = access.accessibility;
    switch (accessibility.kind) {
      case AccessibilityKind.Accessible: {
        const aliases = accessibility.value;
        const all = aliases.all();
        for (const [file, statement] of all) {
          if (file === this.currentSourceFile && !this.lateMarkedStatements.all().includes(statement))
            this.lateMarkedStatements.push(statement);
        }
        // The checker reports unresolved names itself.
        return false;
      }
      case AccessibilityKind.NotResolved:
        return false;
      case AccessibilityKind.NotAccessible:
      case AccessibilityKind.CannotBeNamed:
        break;
    }
    const accessibilityDiagnostic = this.accessibilityDiagnostic(c, access);
    if (accessibilityDiagnostic === null) return false;
    const [code, typeName, errorNode] = accessibilityDiagnostic;
    const args = pinned(roomy<Pinned<Buf>>(3));
    if (nodeIsSome(typeName)) args.push(this.text(c, typeName));
    args.push(access.symbolName);
    args.push(access.moduleName);
    const errorNode2 = getErrorRangeForNode(c, this.currentSourceFile, errorNode);
    this.addDiagnostic(access.errorNode ?? errorNode2, code, args);
    return true;
  }

  /** `errorLocation` */
  errorLocation(this: Pinned<SymbolTrackerImpl>): Node {
    "use inline";
    if (nodeIsSome(this.errorNameNode)) return this.errorNameNode;
    return this.fallbackStack.length > 0 ? this.fallbackStack.room[this.fallbackStack.length - 1] : NODE_NONE;
  }

  /** `errorDeclarationNameWithFallback` */
  errorDeclarationName(this: Pinned<SymbolTrackerImpl>, c: Checker): Buf {
    const hir = checkerHir(c, this.currentSourceFile);
    const location = this.errorLocation();
    const name = nodeIsSome(this.errorNameNode) ? location : hir.withName(location);
    // `DeclarationNameToString`
    const text = pinned(this.text(c, name));
    const data = hir.data(location);
    if (text.length !== 0) return text.moved();
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      if (nodeIsNone(name)) {
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ExportAssign) return Buf.ofText("export=");
        if (kind.kind === StmtKindTag.ExportDefault) return Buf.ofText("default");
        return Buf.ofText("(Missing)");
      }
    }
    return Buf.ofText("(Missing)");
  }

  /** `TrackSymbol` */
  trackSymbol(
    this: Pinned<SymbolTrackerImpl>,
    c: Checker,
    symbol: Sym,
    enclosingDeclaration: Enclosing | null,
    meaning: SymFlags,
  ): boolean {
    if (enclosingDeclaration === null) return false;
    if ((checkerFlagsOf(c, symbol) & SYM_FLAGS_TYPE_PARAMETER) !== 0) return false;
    if (this.watchedClassSymbol !== null && this.watchedClassSymbol.equals(symbol)) {
      this.classSymbolTracked = true;
      return false;
    }
    const meaning2 = meaningFromFlags(meaning, false);
    const access = pinned(isSymbolAccessible(c, symbol, enclosingDeclaration, meaning2, true));
    return this.handleSymbolAccessibilityError(c, access);
  }

  /** The six reports that `Report` represents. */
  report(this: Pinned<SymbolTrackerImpl>, c: Checker, report: Report): void {
    const hir = checkerHir(c, this.currentSourceFile);
    const location = this.errorLocation();
    if (nodeIsNone(location)) return;
    const name = pinned(this.errorDeclarationName(c));
    const isNameOfVariable = hir.withKind(hir.parent(location)) === Kind.VariableDeclaration;
    const location2 = getErrorRangeForNode(c, this.currentSourceFile, location);
    switch (report.kind) {
      case ReportKind.CyclicStructure:
        this.addDiagnostic(location2, 5088, vecOf([name]));
        return;
      case ReportKind.InaccessibleThis:
        this.addDiagnostic(location2, 2527, vecOf([name, Buf.ofText("this")]));
        return;
      case ReportKind.InaccessibleUniqueSymbol:
        this.addDiagnostic(location2, 2527, vecOf([name, Buf.ofText("unique symbol")]));
        return;
      case ReportKind.LikelyUnsafeImportRequired: {
        const { first: specifier, second: symbol } = report;
        this.addDiagnostic(location2, 2883, vecOf([name, specifier, symbol]));
        return;
      }
      case ReportKind.NonSerializableProperty: {
        const property = report.value;
        this.addDiagnostic(location2, 4118, vecOf([property]));
        return;
      }
      case ReportKind.PrivateInBaseOfClassExpression: {
        const property = report.value;
        this.addDiagnostic(location2, 4094, vecOf([property]));
        if (isNameOfVariable) {
          const last = this.diagnostics.length - 1;
          if (this.diagnostics.length > 0) {
            this.diagnostics.room[last].related.push(
              newDiagnostic(c, [this.currentSourceFile, location2[0], location2[1]], 9027, [{ kind: ArgKind.Bytes, value: name.bytes() }]),
            );
            return;
          }
        }
        return;
      }
    }
  }

  /** `ReportTruncationError`, which isn't deferred. */
  reportTruncationError(this: Pinned<SymbolTrackerImpl>, c: Checker): void {
    if (nodeIsSome(this.errorLocation())) {
      const location = getErrorRangeForNode(c, this.currentSourceFile, this.errorLocation());
      this.addDiagnostic(location, 7056, new Vec<Pinned<Buf>>());
    }
  }

  /** `ReportInferenceFallback`. A node in another file is reported for that file. */
  reportInferenceFallback(this: Pinned<SymbolTrackerImpl>, c: Checker, file: FileId, node: Node): void {
    const isolatedDeclarations = this.isolatedDeclarations;
    if (isolatedDeclarations !== null && file === this.currentSourceFile) isoReport(c, isolatedDeclarations, node);
  }

  reportPredicateParameter(this: Pinned<SymbolTrackerImpl>, c: Checker, file: FileId, node: TypeNodeId): void {
    "use inline";
    const isolatedDeclarations = this.isolatedDeclarations;
    if (isolatedDeclarations !== null && file === this.currentSourceFile) isoReportPredicateParameter(c, isolatedDeclarations, node);
  }
}

/** The text `ensureType` and `ensureNoInitializer` emit after a declaration's name. */
const enum EnsuredKind {
  Nothing,
  Type,
  /** `CreateLiteralConstValue` */
  Initializer,
}
type Ensured =
  | { readonly kind: EnsuredKind.Nothing }
  | { readonly kind: EnsuredKind.Type; readonly value: Pinned<Buf> }
  | { readonly kind: EnsuredKind.Initializer; readonly value: Pinned<Buf> };

function ensuredText(self: Ensured): Buf {
  switch (self.kind) {
    case EnsuredKind.Nothing:
      return new Buf();
    case EnsuredKind.Type: {
      const ty = self.value;
      return concat(letters(": "), ty.bytes());
    }
    case EnsuredKind.Initializer: {
      const value = self.value;
      return concat(letters(" = "), value.bytes());
    }
  }
}

/** The statement kinds the transformer distinguishes after they're created. */
export const enum StatementKind {
  Import,
  ImportEquals,
  ExportDeclaration,
  ExportAssignment,
  /** `IsAmbientModule` */
  AmbientModule,
  /** `KindJSTypeAliasDeclaration`, which isn't `CanHaveModifiers`. */
  JsTypeAlias,
  Other,
}

/**
 * A statement of the declaration file. The transformer edits it after it's created (`stripExportModifiers`), so its
 * modifiers are stored separately.
 */
export class Statement implements Value {
  constructor(
    public kind: StatementKind,
    /** Its leading comments, with the separator that follows them. */
    readonly comments: Inline<Pinned<Buf>>,
    /** In source order. */
    readonly modifiers: Inline<Pinned<Vec<Flags>>>,
    /** The text after the modifiers. */
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  moved(): Statement {
    return new Statement(this.kind, this.comments.moved(), this.modifiers.moved(), this.text.moved());
  }

  become(this: Pinned<Statement>, other: Statement): void {
    this.kind = other.kind;
    this.comments.become(other.comments);
    this.modifiers.become(other.modifiers);
    this.text.become(other.text);
  }

  clone(this: Pinned<Statement>): Statement {
    return new Statement(this.kind, this.comments.clone(), this.modifiers.clone(), this.text.clone());
  }

  static new(kind: StatementKind, text: Pinned<Buf>): Statement {
    "use inline";
    return new Statement(kind, /* comments */ new Buf(), /* modifiers */ new Vec<u32>(), text.moved());
  }

  isExported(this: Pinned<Statement>): boolean {
    return this.modifiers.all().includes(FLAGS_EXPORT);
  }

  /** `IsAnyImportOrReExport` */
  isAnyImportOrReExport(this: Pinned<Statement>): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === StatementKind.Import || kind === StatementKind.ImportEquals || kind === StatementKind.ExportDeclaration) return true;
    return false;
  }

  /** `needsScopeMarker` */
  needsScopeMarker(this: Pinned<Statement>): boolean {
    return (
      !this.isAnyImportOrReExport() &&
      !this.isExported() &&
      !(this.kind === StatementKind.ExportAssignment || this.kind === StatementKind.AmbientModule)
    );
  }

  /** `IsExternalModuleIndicator` */
  isExternalModuleIndicator(this: Pinned<Statement>): boolean {
    return this.isAnyImportOrReExport() || this.isExported() || this.kind === StatementKind.ExportAssignment;
  }

  /** `isScopeMarker` */
  isScopeMarker(this: Pinned<Statement>): boolean {
    "use inline";
    const kind = this.kind;
    if (kind === StatementKind.ExportAssignment || kind === StatementKind.ExportDeclaration) return true;
    return false;
  }

  /** `createEmptyExports` */
  static emptyExports(): Statement {
    return Statement.new(StatementKind.ExportDeclaration, Buf.ofText("export {};"));
  }
}

/** The result of `visit` for a statement. */
const enum VisitedKind {
  Statements,
  /** "Don't actually transform yet; just leave as original node - will be elided/swapped by late pass" */
  Late,
}
type Visited =
  | { readonly kind: VisitedKind.Statements; readonly value: Pinned<Records<Statement>> }
  | { readonly kind: VisitedKind.Late; readonly value: StmtId };

/** `CreateModifiersFromModifierFlags`: the modifiers in the order it creates them. */
const MODIFIERS: Lasting<[Flags, Bytes][]> = [
  [FLAGS_EXPORT, letters("export")],
  [FLAGS_AMBIENT, letters("declare")],
  [FLAGS_DEFAULT, letters("default")],
  [FLAGS_CONST, letters("const")],
  [FLAGS_PUBLIC, letters("public")],
  [FLAGS_PRIVATE, letters("private")],
  [FLAGS_PROTECTED, letters("protected")],
  [FLAGS_ABSTRACT, letters("abstract")],
  [FLAGS_STATIC, letters("static")],
  [FLAGS_OVERRIDE, letters("override")],
  [FLAGS_READONLY, letters("readonly")],
  [FLAGS_ACCESSOR, letters("accessor")],
  [FLAGS_ASYNC, letters("async")],
  [FLAGS_IN, letters("in")],
  [FLAGS_OUT, letters("out")],
];

/** `IsNonContextualKeyword`: the reserved words, including strict mode's. */
function isNonContextualKeyword(word: Bytes): boolean {
  "use inline";
  return isReservedWord(word) || isStrictModeReservedWord(word);
}

/** `isReservedWord` */
export function isReservedWord(word: Bytes): boolean {
  if (
    isText(word, "break") ||
    isText(word, "case") ||
    isText(word, "catch") ||
    isText(word, "class") ||
    isText(word, "const") ||
    isText(word, "continue") ||
    isText(word, "debugger") ||
    isText(word, "default") ||
    isText(word, "delete") ||
    isText(word, "do") ||
    isText(word, "else") ||
    isText(word, "enum") ||
    isText(word, "export") ||
    isText(word, "extends") ||
    isText(word, "false") ||
    isText(word, "finally") ||
    isText(word, "for") ||
    isText(word, "function") ||
    isText(word, "if") ||
    isText(word, "import") ||
    isText(word, "in") ||
    isText(word, "instanceof") ||
    isText(word, "new") ||
    isText(word, "null") ||
    isText(word, "return") ||
    isText(word, "super") ||
    isText(word, "switch") ||
    isText(word, "this") ||
    isText(word, "throw") ||
    isText(word, "true") ||
    isText(word, "try") ||
    isText(word, "typeof") ||
    isText(word, "var") ||
    isText(word, "void") ||
    isText(word, "while") ||
    isText(word, "with")
  )
    return true;
  return false;
}

/**
 * `emitComments`, with `commentSeparatorAfter`, for those of `comments` that pass `shouldWriteComment` under
 * `OnlyPrintJSDocStyle`. They're emitted at the start of a line indented by `indent` levels, and so is the text that
 * follows them.
 */
export function commentsText(text: Bytes, comments: Pinned<Vec<[usize, usize]>>, indent: usize): Buf {
  const buffer = pinned(new Buf());
  const all = comments.all();
  for (const [start, end] of all) {
    if (!shouldWriteComment(cut(text, start, end))) continue;
    writeCommentRange(text, start, end, indent, buffer);
    if (hasTrailingNewLine(text, end)) {
      buffer.push(10);
      buffer.add(repeat(letters("    "), indent).bytes());
    } else {
      buffer.push(ch(" "));
    }
  }
  return buffer.moved();
}

/** `shouldWriteComment`, under `OnlyPrintJSDocStyle`: `isJSDocLikeText`, `IsPinnedComment`. */
function shouldWriteComment(comment: Bytes): boolean {
  "use inline";
  return (
    (startsWithText(comment, "/*") && comment.length >= 5 && comment[2] === ch("*") && comment[3] !== ch("/")) || isPinnedComment(comment)
  );
}

/** `IsPinnedComment` */
function isPinnedComment(comment: Bytes): boolean {
  "use inline";
  return startsWithText(comment, "/*") && comment.length > 5 && comment[2] === ch("!");
}

/** `CommentRange.HasTrailingNewLine` for a comment that ends at `end`. */
function hasTrailingNewLine(text: Bytes, end: usize): boolean {
  let after: u8 | null = null;
  for (let i = end; i < text.length; i++) {
    const b = text[i];
    if (b !== ch(" ") && b !== 9) {
      after = b;
      break;
    }
  }
  if (after !== null && (after === 10 || after === 13)) return true;
  return false;
}

/** `Body` of the namespace `m`, if it's a `ModuleDeclaration`: the `B` of `namespace A.B`. */
function nestedModuleDeclaration(hir: Pinned<FileInInArena>, m: ModuleId): StmtId | null {
  // `global { }` and a namespace of `wrapInJSDocNamespace` start with their names too, but they're in a block.
  const inner = hir.nestedNamespace(m);
  if (inner !== null) {
    const kind = hir.stmts[inner].kind;
    let holds: boolean = false;
    if (kind.kind === StmtKindTag.Module) {
      const it = kind.value;
      const list = hir.modules;
      const holds2 =
        (list !== null ? list.all() : [])[it].name.kind !== ModuleNameKind.Global &&
        ((hir.modules !== null ? hir.modules.all() : [])[it].flags & FLAGS_REPARSED) >>> 0 !== FLAGS_REPARSED;
      if (holds2) holds = true;
    }
    return holds ? inner : null;
  }
  return null;
}

/** `PositionsAreOnSameLine` */
function positionsAreOnSameLine(text: Bytes, pos: usize, pos2: usize): boolean {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([Math.min(pos, pos2), Math.max(pos, pos2)]);
  const from = ref.value[0];
  const end = ref.value[1];
  return allFrom(from, end, i => lineBreakLen(text, i) === 0);
}

/** An element of a list. `range` is `Pos()` and `End()` of the node it's emitted for, which locate its comments. */
export class Element implements Value {
  constructor(
    public range: [usize, usize] | null,
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  moved(): Element {
    return new Element(this.range, this.text.moved());
  }

  become(this: Pinned<Element>, other: Element): void {
    this.range = other.range;
    this.text.become(other.text);
  }
}

/** `ListFormat`, as far as `emitListItems` depends on it. */
export class ListFormat implements Value {
  constructor(
    /** `LFMultiLine | LFIndented` if true, otherwise `LFSingleLine | LFSpaceBetweenSiblings`. */
    readonly isMultiLine: boolean,
    /** `LFAllowTrailingComma`, for a list that has one. */
    readonly hasTrailingComma: boolean,
  ) {}
}

const LIST_FORMAT_SINGLE_LINE: ListFormat = new ListFormat(false, false);

export const LIST_FORMAT_MULTI_LINE: ListFormat = new ListFormat(true, false);

/**
 * The subset of `EmitTextWriter` that a list with comments needs. `source` is the source text of the file that
 * contains the comments.
 */
export class Writer implements Value {
  constructor(
    readonly source: Bytes,
    readonly text: Inline<Pinned<Buf>>,
    public indent: usize,
    public isAtStartOfLine: boolean,
    /** `LFSpaceBetweenSiblings` of a list on several lines. */
    public spaceBetweenSiblings: boolean,
  ) {}

  /** Its output continues a line indented by `indent` levels. */
  static new(source: Bytes, indent: usize): Writer {
    return new Writer(source, /* text */ new Buf(), indent, /* isAtStartOfLine */ false, /* spaceBetweenSiblings */ false);
  }

  write(this: Pinned<Writer>, text: Bytes): void {
    if (text.length === 0) return;
    const old = this.isAtStartOfLine;
    this.isAtStartOfLine = false;
    if (old) this.text.add(repeat(letters("    "), this.indent).bytes());
    this.text.add(text);
  }

  writeLine(this: Pinned<Writer>): void {
    "use inline";
    if (!this.isAtStartOfLine) {
      this.text.push(10);
      this.isAtStartOfLine = true;
    }
  }

  /** `emitComment` */
  emitComment(this: Pinned<Writer>, given: [usize, usize]): void {
    "use inline";
    const [start, end] = given;
    const buffer = pinned(new Buf());
    writeCommentRange(this.source, start, end, this.indent, buffer);
    this.write(buffer.bytes());
  }

  /** `emitLeadingComments` */
  emitLeadingComments(this: Pinned<Writer>, pos: usize): void {
    let hasSourceComment: boolean = false;
    for (const comment of getLeadingCommentRanges(this.source, pos).all()) {
      if (!shouldWriteComment(cut(this.source, comment[0], comment[1]))) continue;
      // `emitNewLineBeforeLeadingCommentOfPosition`
      const old = hasSourceComment;
      hasSourceComment = true;
      if (!old && containsChar(cut(this.source, pos, comment[0]), 10)) this.writeLine();
      this.emitComment(comment);
      if (hasTrailingNewLine(this.source, comment[1])) this.writeLine();
      else this.write(letters(" "));
    }
  }

  /**
   * `emitTrailingComments`, and `emitTrailingCommentsOfPosition` with `prefixSpace`. The scan for trailing comments
   * stops at the line break, so a `/* * /` has no `HasTrailingNewLine`.
   */
  emitTrailingComments(this: Pinned<Writer>, end: usize): void {
    for (const comment of getTrailingCommentRanges(this.source, end).all()) {
      if (!shouldWriteComment(cut(this.source, comment[0], comment[1]))) continue;
      if (!this.isAtStartOfLine) this.write(letters(" "));
      this.emitComment(comment);
    }
  }

  /** `emitTrailingCommentsOfPosition`, without `prefixSpace`: it writes every kind of comment. */
  emitTrailingCommentsOfPosition(this: Pinned<Writer>, pos: usize, forceNoNewline: boolean): void {
    for (const comment of getTrailingCommentRanges(this.source, pos).all()) {
      this.emitComment(comment);
      const isSingleLine = startsWithText(cut(this.source, comment[0]), "//");
      if (forceNoNewline) {
        if (isSingleLine) this.writeLine();
      } else if (isSingleLine && hasTrailingNewLine(this.source, comment[1])) {
        this.writeLine();
      } else {
        this.write(letters(" "));
      }
    }
  }

  /**
   * `emitListItems`, between the list's opening and closing tokens. `delimiter` is `writeDelimiter`: `,` or ` |` or
   * ` &`. `parentEnd` is `End()` of the node that contains the list.
   */
  emitListItems(this: Pinned<Writer>, elements: Lasting<Element[]>, delimiter: Bytes, format: ListFormat, parentEnd: usize): void {
    const { isMultiLine, hasTrailingComma } = format;
    let shouldEmitInterveningComments = !isMultiLine;
    if (isMultiLine) {
      this.writeLine();
      this.indent++;
    }
    let previous: [usize, usize] | null = null;
    for (let i = 0; i < elements.length; i++) {
      const child = elements[i];
      if (i !== 0) {
        if (previous !== null && previous[1] !== parentEnd) {
          const end = previous[1];
          this.emitLeadingComments(end);
        }
        this.write(delimiter);
        if (isMultiLine) {
          if (shouldEmitInterveningComments) {
            const range = child.range;
            if (range !== null) {
              const pos = range[0];
              if (this.spaceBetweenSiblings) this.emitTrailingComments(pos);
              else this.emitTrailingCommentsOfPosition(pos, true);
            }
          }
          this.writeLine();
          shouldEmitInterveningComments = false;
        } else {
          this.write(letters(" "));
        }
      }
      const range = child.range;
      done: {
        if (range !== null) {
          const pos = range[0];
          if (shouldEmitInterveningComments) {
            this.emitTrailingCommentsOfPosition(pos, false);
            break done;
          }
        }
        shouldEmitInterveningComments = true;
      }
      const childRange = child.range;
      if (childRange !== null) {
        const pos = childRange[0];
        this.emitLeadingComments(pos);
      }
      this.write(child.text.bytes());
      const range2 = child.range;
      if (range2 !== null && range2[1] !== parentEnd) {
        const end = range2[1];
        this.emitTrailingComments(end);
      }
      previous = child.range;
    }
    if (hasTrailingComma) {
      this.write(letters(","));
    } else {
      if (previous !== null && previous[1] !== parentEnd) {
        const end = previous[1];
        this.emitLeadingComments(end);
      }
    }
    if (isMultiLine) {
      this.indent--;
      this.writeLine();
    }
  }

  /**
   * `emitListItems` for `LFParameters` that are synthesized, as is their parent. `range` is an element's
   * `CommentRange`. `End()` of each is the parent's, -1.
   */
  emitSynthesizedParameters(this: Pinned<Writer>, elements: Lasting<Element[]>): void {
    for (let i = 0; i < elements.length; i++) {
      const child = elements[i];
      if (i !== 0) this.write(letters(", "));
      const range = child.range;
      if (range !== null) {
        const pos = range[0];
        this.emitTrailingCommentsOfPosition(pos, false);
        this.emitLeadingComments(pos);
      }
      this.write(child.text.bytes());
      const childRange = child.range;
      if (childRange !== null) {
        const end = childRange[1];
        this.emitTrailingComments(end);
      }
    }
  }
}

/** `writeCommentRangeWorker` for a `/* * /`. */
function writeCommentRange(text: Bytes, start: usize, end: usize, indent: usize, buffer: Pinned<Buf>): void {
  const lastIndex = immutableLastIndexOfChar(cut(text, 0, start), 10);
  const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
  const line = cut(text, lineStart, start);
  let indent2: i32 = 0;
  for (const b of line) {
    if (!(b === ch(" ") || b === 9)) break;
    indent2 = (indent2 + (b === 9 ? (4 - (0 + (indent2 % 4))) | 0 : 1)) | 0;
  }
  const firstLineIndent = indent2;
  const iterator = split(cut(text, start, end), letters("\n"));
  let count = 0;
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    const i = count++;
    if (i !== 0) {
      buffer.push(10);
      const x = indent * 4 - firstLineIndent;
      // `calculateIndent`
      let indent2: i32 = 0;
      for (const b of line) {
        if (!(b === ch(" ") || b === 9)) break;
        indent2 = (indent2 + (b === 9 ? (4 - (0 + (indent2 % 4))) | 0 : 1)) | 0;
      }
      const spaces = x + indent2;
      buffer.add(repeat(letters(" "), usizeOfInt(Math.max(spaces, 0))).bytes());
    }
    buffer.add(trimAscii(line));
  }
}

/**
 * `node.Pos()`, computed from the start of the node's first token: the end of the previous token, or of a comment that
 * trails that token.
 */
export function posBefore(text: Bytes, start: usize): usize {
  let at: usize = Math.min(start, text.length);
  for (;;) {
    while (at > 0 && isAsciiBlank(text[at - 1])) at--;
    if (endsWithText(cut(text, 0, at), "*/")) {
      const open = lastIndexOf(cut(text, 0, at - 2), letters("/*"));
      if (open !== null) {
        at = open;
        continue;
      }
    }
    // A line that contains only a comment.
    const lastIndex = immutableLastIndexOfChar(cut(text, 0, at), 10);
    const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
    const line = cut(text, lineStart, at);
    const slashes = indexOf(line, letters("//"));
    if (slashes !== null && trimAscii(cut(line, 0, slashes)).length === 0) at = lineStart + slashes;
    else return at;
  }
}

/** The modifiers' keywords, each followed by a space. */
function modifiersText(modifiers: Lasting<Flags[]>): Buf {
  const text = pinned(new Buf());
  for (const modifier of modifiers) {
    let found: [u32, Bytes] | null = null;
    for (const item of MODIFIERS) {
      if (item[0] === modifier) {
        found = item;
        break;
      }
    }
    if (found !== null) {
      const word = found[1];
      text.add(word);
      text.push(ch(" "));
    }
  }
  return text.moved();
}

/** The properties `ensureModifierFlags` reads from the node whose modifiers it's given. */
const enum ModifiedNodeKind {
  /** `parentIsFile` */
  InFile,
  Nested,
}
type ModifiedNode = { readonly kind: ModifiedNodeKind.InFile; readonly isAlwaysType: boolean } | { readonly kind: ModifiedNodeKind.Nested };

/** A node that isn't an interface. */
function newModifiedNode(parentIsFile: boolean): ModifiedNode {
  "use inline";
  if (parentIsFile) return { kind: ModifiedNodeKind.InFile, isAlwaysType: false };
  return { kind: ModifiedNodeKind.Nested };
}

function writesDefault(): Writes {
  return { kind: WritesKind.No };
}

/** `Yes` if the declaration file's text is requested, not only the diagnostics. */
const enum WritesKind {
  /** All text is empty. */
  No,
  Yes,
}
type Writes = { readonly kind: WritesKind.No } | { readonly kind: WritesKind.Yes; readonly detachedComments: [usize, usize] | null };

/** `DeclarationTransformer` */
class DeclarationEmit implements Value {
  constructor(
    readonly c: Checker,
    readonly tracker: Inline<Pinned<SymbolTrackerImpl>>,
    public enclosing: Enclosing,
    public suppressesNewContexts: boolean,
    public inClassExpression: boolean,
    /** `lateStatementReplacementMap`: the statements that have emitted output, and that output. */
    readonly emittedStatements: Inline<Pinned<HashMap<StmtId, Pinned<Records<Statement>>, typeof OfStmtId>>>,
    public writes: Writes,
    public needsDeclare: boolean,
    public needsScopeFixMarker: boolean,
    public resultHasScopeMarker: boolean,
    public resultHasExternalModuleIndicator: boolean,
    /** Current indentation level of the output. */
    public indent: usize,
    /** `generatedNames` */
    readonly generatedNames: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `tempFlags & tempFlagsCountMask` */
    public tempCount: u32,
    readonly cjsExportAssignment: Inline<Pinned<Records<Statement>>>,
    public cjsExportAssignmentName: Pinned<Buf> | null,
    readonly cjsExportMembers: Inline<Pinned<Records<Statement>>>,
    readonly witnessedCjsExports: Inline<Pinned<Vec<Pinned<Buf>>>>,
    /** `expandoHosts` for the variables that are emitted as functions, keyed by statement. */
    readonly expandoHosts: Inline<Pinned<HashMap<StmtId, Pinned<Records<Statement>>, typeof OfStmtId>>>,
    /** `expandoMembers`, keyed by the host's statement. */
    readonly expandoMembers: Inline<Pinned<HashMap<StmtId, Pinned<Records<Statement>>, typeof OfStmtId>>>,
  ) {}

  /**
   * `cjsExportAssignmentVisitor`, then the CommonJS cases of `expressionVisitor` (`visitNestedExpression`), over the
   * whole file. They run before any statement is visited, so `needsDeclare` is true.
   */
  transformCommonjsExports(this: Pinned<DeclarationEmit>): void {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    if (!hir.isJs || !this.c.files.module(file).facts.hasCommonjsIndicator) return;
    const byKind = exprsByKind(this.c, file);
    const all = byKind.of(ExprTag.Assign);
    const byKindAll = byKind.of(ExprTag.Call);
    const declarations = pinned(new Vec<[u32, JsDeclarationKind]>());
    for (const item of all) {
      const declarationKind = assignmentDeclarationKind(hir, item);
      if (bound.parentOfExpr(item).kind === ParentKind.None) continue;
      declarations.push([item, declarationKind]);
    }
    for (const item of byKindAll) {
      const declarationKind = assignmentDeclarationKind(hir, item);
      if (bound.parentOfExpr(item).kind === ParentKind.None) continue;
      declarations.push([item, declarationKind]);
    }
    // The visitors are pre-order.
    sharedSortByKey(
      declarations.all(),
      given => {
        const e = given[0];
        return hir.exprs[e].pos;
      },
      u32Cmp,
    );
    const saved = this.tracker.getSymbolAccessibilityDiagnostic;
    const jsDeclarationKinds = declarations.all();
    for (const [e, kind] of jsDeclarationKinds) {
      if (kind.kind !== JsDeclarationKindTag.ModuleExports) continue;
      const kind2 = hir.exprs[e].kind;
      if (kind2.kind !== ExprKindTag.Assign) continue;
      const value = kind2.value;
      const parentOfExpr = bound.parentOfExpr(e);
      const input =
        parentOfExpr.kind === ParentKind.Stmt
          ? hir.node<StmtId>(parentOfExpr.value, stmtIdToNode)
          : parentOfExpr.kind === ParentKind.Expr
            ? hir.node<ExprId>(parentOfExpr.value, exprIdToNode)
            : hir.node<ExprId>(e, exprIdToNode);
      this.cjsExportAssignment.become(this.transformExportAssignment(input, hir.node<ExprId>(e, exprIdToNode), value, true));
      this.resultHasExternalModuleIndicator = true;
      this.tracker.getSymbolAccessibilityDiagnostic = saved;
    }
    // `wrapInCJSExportNamespace` puts the members one level deeper.
    const isWrapped = this.cjsExportAssignmentName !== null;
    const jsDeclarationKinds2 = declarations.all();
    for (const [e, kind] of jsDeclarationKinds2) {
      const jsDeclarationKind = kind;
      let name: ExportName;
      if (jsDeclarationKind.kind === JsDeclarationKindTag.ExportsProperty) {
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Assign) {
          const exprKind = fileInCheckedKind(hir, kind.target);
          if (exprKind.kind === ExprKindTag.Dot) name = new ExportName(Buf.of(this.withName(exprKind.name)), true);
          else if (exprKind.kind === ExprKindTag.Index) name = this.nameExpressionPreferringIdentifier(exprKind.index);
          else continue;
        } else {
          continue;
        }
      } else if (jsDeclarationKind.kind === JsDeclarationKindTag.ObjectDefinePropertyExports) {
        const propertyCall = definePropertyCall(hir, e);
        if (propertyCall !== null) {
          const key = propertyCall[1];
          name = this.nameExpressionPreferringIdentifier(key);
        } else {
          continue;
        }
      } else {
        continue;
      }
      if (isWrapped) this.setIndent(this.indent + 1);
      const exportStatements = this.transformCommonjsExportWorker(e, name);
      if (isWrapped) this.setIndent(this.indent - 1);
      this.tracker.getSymbolAccessibilityDiagnostic = saved;
      if (exportStatements !== null) {
        const exportStatements2 = pinned(this.wrapInCjsExportNamespace(exportStatements));
        this.cjsExportMembers.add(exportStatements2.all());
      }
    }
  }

  /** `getNameExpressionPreferringIdentifier` for a string or numeric literal. */
  nameExpressionPreferringIdentifier(this: Pinned<DeclarationEmit>, e: ExprId): ExportName {
    const file = this.tracker.currentSourceFile;
    const key = this.c.literalKey(file, e);
    const text = key !== null ? pinned(Buf.of(this.withName(key))) : pinned(new Buf());
    const isNumeric = checkerHir(this.c, file).exprs[e].kind.kind === ExprKindTag.Number;
    const isIdentifier2 = !isNumeric && isIdentifier(text.bytes()) && (!keywordsContains(text.bytes()) || isText(text.bytes(), "default"));
    return new ExportName(text, isIdentifier2);
  }

  /** `node.Symbol()` of `exports.name = e` or `Object.defineProperty(exports, "name", d)`. */
  symbolOfCommonjsExport(this: Pinned<DeclarationEmit>, name: ExportName): Sym | null {
    const files = this.c.files;
    const exports = pinned(files.exports(files.fileSymbol(this.tracker.currentSourceFile)));
    const result = exports.all().find(item => isSame(this.withName(item[0]), name.text.bytes())) ?? null;
    return result !== null ? result[1] : null;
  }

  /** `transformCommonJSExportWorker` */
  transformCommonjsExportWorker(this: Pinned<DeclarationEmit>, input: ExprId, name: ExportName): Pinned<Records<Statement>> | null {
    if (name.text.length !== 0) {
      const nameText = name.text;
      if (this.witnessedCjsExports.all().some(other => isSame(other.bytes(), nameText.bytes()))) return null;
    }
    this.witnessedCjsExports.push(name.text.clone());
    this.resultHasExternalModuleIndicator = true;
    this.resultHasScopeMarker = true;
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const files = this.c.files;
    const symbol = this.symbolOfCommonjsExport(name);
    const kind = hir.exprs[input].kind;
    const value: ExprId = kind.kind === ExprKindTag.Assign ? kind.value : EXPR_ID_NONE;
    const parentOfExpr = bound.parentOfExpr(input);
    const isTopLevelStatement = parentOfExpr.kind === ParentKind.Stmt && bound.parentOfStmt(parentOfExpr.value).kind === ParentKind.File;
    // `isCommonJSAliasExport`
    if (exprIdIsSome(value)) {
      const kind = hir.exprs[value].kind;
      if (kind.kind === ExprKindTag.Ident) {
        const source = kind.value;
        if (
          !isParenthesized(hir, value) &&
          symbol !== null &&
          listDeref<[FileId, Decl]>(files.declsOf(symbol)).length === 1 &&
          isTopLevelStatement
        ) {
          // `transformBinaryExpressionToExportDeclaration`
          this.checkEntityNameVisibility(source, hir.exprs[value].pos, Meaning.Value);
          const holds = name.isIdentifier && isSame(this.withName(source), name.text.bytes());
          let specifier: Pinned<Buf>;
          if (holds) {
            specifier = name.text.clone();
          } else {
            const withName = this.withName(source);
            const buffer = pinned(name.printedName());
            specifier = concat(withName, letters(" as "), buffer.bytes());
          }
          const text = pinned(concat(letters("export { "), specifier.bytes(), letters(" };")));
          return recordsOver<Statement>(recordsOf([Statement.new(StatementKind.ExportDeclaration, text)]));
        }
      }
    }
    const boundParentOfExpr = bound.parentOfExpr(input);
    const comments: Pinned<Buf> =
      boundParentOfExpr.kind === ParentKind.Stmt ? this.leadingComments(hir.stmts[boundParentOfExpr.value].loc.pos) : new Buf();
    if (exprIdIsSome(value)) {
      const kind = hir.exprs[value].kind;
      if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        return this.transformCommonjsClassExport(class_, name, comments);
      }
    }
    const node = hir.node<ExprId>(input, exprIdToNode);
    if (name.isIdentifier && !isText(name.text.bytes(), "default")) {
      // `GetReferencedValueDeclaration(name)`: the name resolves to this assignment or to nothing.
      const scope = enclosingScopeOfExpr(this.c, file, input);
      const atom = symbol !== null ? files.symbol(symbol).name : null;
      const resolved = atom !== null ? files.resolveName(file, scope, atom, SYM_FLAGS_VALUE) : null;
      if (resolved === null || (symbol !== null && symbol.equals(resolved))) {
        this.tracker.fallbackStack.push(node);
        const ensured = this.ensureType(node, false);
        if (this.tracker.fallbackStack.length > 0) this.tracker.fallbackStack.pop();
        const buffer = pinned(ensuredText(ensured));
        return recordsOver<Statement>(
          recordsOf([
            new Statement(
              StatementKind.Other,
              /* comments */ new Buf(),
              /* modifiers */ vecOf<u32>([FLAGS_EXPORT, FLAGS_AMBIENT]),
              concat(letters("var "), name.text.bytes(), buffer.bytes(), letters(";")),
            ),
          ]),
        );
      }
    }
    // `const _default: Type; export default _default;`, `const _exported: Type; export { _exported as "name" };`
    const isDefault = name.isIdentifier && isText(name.text.bytes(), "default");
    const newId = pinned(this.uniqueName(isDefault ? letters("_default") : letters("_exported")));
    this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.DefaultExport, value: node } as Context;
    this.tracker.fallbackStack.push(node);
    const ensured = this.ensureType(node, false);
    if (this.tracker.fallbackStack.length > 0) this.tracker.fallbackStack.pop();
    const buffer = pinned(ensuredText(ensured));
    const statement = pinned(
      new Statement(
        StatementKind.Other,
        comments.moved(),
        /* modifiers */ vecOf<u32>([FLAGS_AMBIENT]),
        /* text */ concat(letters("const "), newId.bytes(), buffer.bytes(), letters(";")),
      ),
    );
    let export_: Pinned<Statement>;
    if (isDefault) {
      const text = pinned(concat(letters("export default "), newId.bytes(), letters(";")));
      export_ = Statement.new(StatementKind.ExportAssignment, text);
    } else {
      export_ = name.exportOf(newId.bytes());
    }
    return recordsOver<Statement>(recordsOf([statement, export_]));
  }

  /**
   * `transformCommonJSExportWorker`, where the right side is a class expression: emits a class declaration instead
   * of a typed variable.
   */
  transformCommonjsClassExport(this: Pinned<DeclarationEmit>, c: ClassId, name: ExportName, comments: Pinned<Buf>): Records<Statement> {
    const file = this.tracker.currentSourceFile;
    const ownName = checkerHir(this.c, file).classes[c].name;
    const exported = pinned(vecOf<u32>([FLAGS_EXPORT, FLAGS_AMBIENT]));
    if (atomIsNone(ownName)) {
      const className = name.isIdentifier ? pinned(name.text.clone()) : pinned(this.uniqueName(letters("_class")));
      const class_ = pinned(this.transformClassExpression(c, className.bytes(), exported));
      class_.comments.become(comments);
      if (name.isIdentifier) return recordsOver<Statement>(recordsOf([class_]));
      return recordsOver<Statement>(recordsOf([class_, name.exportOf(className.bytes())]));
    }
    const className = pinned(Buf.of(this.withName(ownName)));
    this.tracker.watchedClassSymbol = classSym(this.c, file, c);
    this.tracker.classSymbolTracked = false;
    const namesDiffer = !name.isIdentifier || !isSame(className.bytes(), name.text.bytes());
    // In the namespace the class is one level deeper, and whether it refers to itself is only known once it's
    // emitted.
    let class_: Pinned<Statement> | null = null;
    if (!namesDiffer) class_ = this.transformClassExpression(c, className.bytes(), exported);
    const needsIsolation = namesDiffer || this.tracker.classSymbolTracked;
    if (needsIsolation) {
      this.setIndent(this.indent + 1);
      class_ = this.transformClassExpression(c, className.bytes(), vecOf([FLAGS_EXPORT]));
      this.setIndent(this.indent - 1);
    }
    this.tracker.watchedClassSymbol = null;
    if (class_ === null) return new Records<Statement>();
    class_.comments.become(comments);
    if (!needsIsolation) return recordsOver<Statement>(recordsOf([class_]));
    const namespace = pinned(this.uniqueName(letters("_ns")));
    const namespaceDeclaration = pinned(this.namespaceDeclaration(vecOf([FLAGS_AMBIENT]), namespace.bytes(), recordsOf([class_])));
    const aliasBase = pinned(concat(letters("_"), name.text.bytes()));
    const alias =
      name.isIdentifier && isIdentifier(aliasBase.bytes())
        ? pinned(this.uniqueName(aliasBase.bytes()))
        : pinned(this.uniqueName(letters("_exported")));
    const import_ = pinned(
      concat(letters("import "), alias.bytes(), letters(" = "), namespace.bytes(), letters("."), className.bytes(), letters(";")),
    );
    return recordsOver<Statement>(
      recordsOf([namespaceDeclaration, Statement.new(StatementKind.ImportEquals, import_), name.exportOf(alias.bytes())]),
    );
  }

  /** `wrapInCJSExportNamespace`. The members were emitted one level deeper. */
  wrapInCjsExportNamespace(this: Pinned<DeclarationEmit>, members: Pinned<Records<Statement>>): Records<Statement> {
    const cjsExportAssignmentName = this.cjsExportAssignmentName;
    const name: Pinned<Buf> | null = cjsExportAssignmentName !== null ? cjsExportAssignmentName.clone() : null;
    if (name === null) return members.moved();
    // `declareStrippingVisitor`
    for (const member of members.all()) member.modifiers.retain(given => given !== FLAGS_AMBIENT);
    return recordsOver<Statement>(recordsOf([this.namespaceDeclaration(vecOf([FLAGS_AMBIENT]), name.bytes(), members.all())]));
  }

  /** `transformCjsRequireVariableDeclaration` */
  transformCjsRequireVariableDeclaration(this: Pinned<DeclarationEmit>, d: VarDeclId): Pinned<Statement> | null {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const callArgument = requireCallArgument(hir, hir.varDecls[d].init);
    if (callArgument === null) return null;
    const argument = callArgument[0];
    // `rewriteModuleSpecifier`
    this.resultHasExternalModuleIndicator = true;
    const specifier = getTextOfNode(this.c, this.tracker.currentSourceFile, hir.node<ExprId>(argument, exprIdToNode));
    const kind = hir.pats[hir.varDecls[d].pat].kind;
    if (kind.kind === PatKindTag.Ident) {
      const name = kind.value;
      // `const x = require("something")` -> `import x = require("something")`
      const text = pinned(concat(letters("import "), this.withName(name), letters(" = require("), specifier, letters(");")));
      return Statement.new(StatementKind.ImportEquals, text);
    }
    if (kind.kind === PatKindTag.Object) {
      const props = kind.value;
      // `const {x, y: z} = require("something")` -> `import {x, y as z} from "something"`
      const specifiers = pinned(new Vec<Pinned<Buf>>());
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = patPropIdFrom(i);
        const kind = hir.pats[hir.patProps[p].value].kind;
        if (kind.kind !== PatKindTag.Ident) continue;
        const name = kind.value;
        let buf: Pinned<Buf>;
        if (hir.pats[hir.patProps[p].value].pos === hir.patProps[p].pos) {
          buf = Buf.of(this.withName(name));
        } else {
          const property = pinned(
            this.textOf({ kind: ReusedNodeKind.PropertyName, value: hir.propertyName(hir.node<PatPropId>(p, patPropIdToNode)) }),
          );
          buf = concat(property.bytes(), letters(" as "), this.withName(name));
        }
        specifiers.push(buf);
      }
      const x = specifiers.length === 0;
      let list: Pinned<Buf>;
      if (x) {
        list = Buf.ofText("{}");
      } else {
        const all = pinned(new Buf());
        let isFirst = true;
        for (const specifier of specifiers.all()) {
          if (!isFirst) all.addShort(0x202cn, 2);
          isFirst = false;
          all.add(specifier.bytes());
        }
        list = concat(letters("{ "), all.bytes(), letters(" }"));
      }
      const text = pinned(concat(letters("import "), list.bytes(), letters(" from "), specifier, letters(";")));
      return Statement.new(StatementKind.Import, text);
    }
    return null;
  }

  /**
   * `collectThisPropertyAssignments`, `visitThisPropertyAssignments`: a property declaration for each name that's
   * only assigned to.
   */
  collectThisPropertyAssignments(this: Pinned<DeclarationEmit>, c: ClassId): Vec<Pinned<Buf>> {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const files = this.c.files;
    if (!hir.isJs) return new Vec<Pinned<Buf>>();
    // `thisPropertyAssignmentKey`: the name, `isStatic`. `getThisPropertyAssignmentKey`: a name that's dynamic, or
    // whose text `TryGetTextOfPropertyName` can't get (`[+1]`), gets a unique key, which no assignment matches.
    const seen = pinned(new Vec<[u32, boolean]>());
    const self = hir.classes[c].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const m = memberIdFrom(i);
      const name = propKeyName(hir.members[m].key);
      if (name !== null) seen.push([name, (hir.members[m].flags & FLAGS_STATIC) !== 0]);
    }
    const class_ = hir.node<ClassId>(c, classIdToNode);
    const byKind = exprsByKind(this.c, file);
    const all = byKind.of(ExprTag.Assign);
    const assignments = pinned(new Vec<u32>());
    for (const item of all) {
      if (assignmentDeclarationKind(hir, item).kind !== JsDeclarationKindTag.ThisProperty) continue;
      if (bound.parentOfExpr(item).kind === ParentKind.None) continue;
      assignments.push(item);
    }
    sharedSortByKey(assignments.all(), given => hir.exprs[given].pos, u32Cmp);
    const hasBase = exprIdIsSome(hir.classes[c].extends_) && hir.exprs[hir.classes[c].extends_].kind.kind !== ExprKindTag.Null;
    const collected = pinned(new Vec<Pinned<Buf>>());
    for (const e of assignments.all()) {
      const container = hir.getThisContainer(hir.node<ExprId>(e, exprIdToNode), false, false);
      if (hir.parent(container) !== class_) continue;
      const isStatic = hir.isStatic(container) || hir.withKind(container) === Kind.ClassStaticBlockDeclaration;
      const kind = hir.exprs[e].kind;
      if (kind.kind !== ExprKindTag.Assign) continue;
      const target = kind.target;
      // `GetReferencedMemberValueDeclaration`
      const symbol = bound.symbolOfExpr(e);
      // `HasDynamicName`: an identifier isn't `IsSimpleInlineableExpression`, so `this[name] = e` doesn't declare
      // anything here.
      const exprKind = fileInCheckedKind(hir, target);
      let name: SemaAtom | null;
      if (exprKind.kind === ExprKindTag.Dot) {
        name = exprKind.name;
      } else {
        if (exprKind.kind === ExprKindTag.Index && isStringOrNumericLiteralLike(hir, exprKind.index)) {
          const index = exprKind.index;
          name = this.c.literalKey(file, index);
        } else {
          name = null;
        }
      }
      const some = symbolIdIsSome(symbol);
      if (!(name !== null && some)) continue;
      const name2 = name;
      if (seen.all().some(other => other[0] === name2 && other[1] === isStatic)) continue;
      seen.push([name2, isStatic]);
      const filesSymbol = files.sym(file, symbol);
      if (hasBase) {
        this.tracker.reportInferenceFallback(this.c, file, class_);
        if (this.isThisPropertyAssignmentDeclarationRedundant(filesSymbol, name2)) continue;
      }
      if (name2 === constructor) continue;
      const targetCheckedKind = fileInCheckedKind(hir, target);
      let nameText: Pinned<Buf>;
      if (targetCheckedKind.kind === ExprKindTag.Index) {
        const index = targetCheckedKind.index;
        // `getLiteralTextOfNode`
        nameText = Buf.of(getTextOfNode(this.c, file, hir.node<ExprId>(index, exprIdToNode)));
      } else if (isIdentifier(this.withName(name2))) {
        nameText = Buf.of(this.withName(name2));
      } else {
        nameText = quoted(this.withName(name2), ch('"'), false);
      }
      const saved = this.tracker.getSymbolAccessibilityDiagnostic;
      const ensured = this.ensureType(hir.node<ExprId>(e, exprIdToNode), false);
      this.tracker.getSymbolAccessibilityDiagnostic = saved;
      const parentOfExpr = bound.parentOfExpr(e);
      const comments: Pinned<Buf> =
        parentOfExpr.kind === ParentKind.Stmt ? this.leadingComments(hir.stmts[parentOfExpr.value].loc.pos) : new Buf();
      const modifier: Bytes = isStatic ? letters("static ") : NOTHING;
      const buffer = pinned(ensuredText(ensured));
      collected.push(concat(comments.bytes(), modifier, nameText.bytes(), buffer.bytes(), letters(";")));
    }
    return collected.moved();
  }

  /** `IsThisPropertyAssignmentDeclarationRedundant` */
  isThisPropertyAssignmentDeclarationRedundant(this: Pinned<DeclarationEmit>, symbol: Sym, name: SemaAtom): boolean {
    const parent = this.c.files.parentOfSymbol(symbol);
    if (parent === null) return false;
    const own = declaredType(this.c, parent);
    const propertyOfType = getPropertyOfType(this.c, own, name);
    if (propertyOfType === null) return false;
    const [propertyOfTypeOwn, ownMapper] = propertyOfType;
    const compared = PROP_FLAGS_READONLY | PROP_FLAGS_OPTIONAL;
    for (const base of listDeref<TypeId>(baseTypes(this.c, parent))) {
      const propertyOfType = getPropertyOfType(this.c, base, name);
      if (propertyOfType === null) continue;
      const [inherited, mapper] = propertyOfType;
      if ((inherited.flags & (PROP_FLAGS_ACCESSOR | PROP_FLAGS_METHOD)) !== 0) return true;
      if ((inherited.flags & compared) >>> 0 === (propertyOfTypeOwn.flags & compared) >>> 0) {
        const a = typeOfProp(this.c, propertyOfTypeOwn, ownMapper);
        const b = typeOfProp(this.c, inherited, mapper);
        if (isIdentical(this.c, a, b)) return true;
      }
    }
    return false;
  }

  /** `getTypeOfSymbol(getSymbolOfDeclaration(e))` for an assignment or a call that's a declaration in JavaScript. */
  typeOfCommonjsDeclaration(this: Pinned<DeclarationEmit>, e: ExprId): TypeId | null {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const files = this.c.files;
    const declarationKind = assignmentDeclarationKind(hir, e);
    let name: SemaAtom | null;
    switch (declarationKind.kind) {
      case JsDeclarationKindTag.ThisProperty: {
        const symbol = checkerBound(this.c, file).symbolOfExpr(e);
        return symbolIdIsSome(symbol) ? typeOfSymbol(this.c, files.sym(file, symbol)) : null;
      }
      case JsDeclarationKindTag.ModuleExports: {
        const filesSymbol = files.export(files.fileSymbol(file), export_equals);
        if (filesSymbol === null) return null;
        return typeOfSymbol(this.c, filesSymbol);
      }
      case JsDeclarationKindTag.ExportsProperty: {
        const kind = hir.exprs[e].kind;
        if (kind.kind === ExprKindTag.Assign) {
          const exprKind = fileInCheckedKind(hir, kind.target);
          if (exprKind.kind === ExprKindTag.Dot) {
            name = exprKind.name;
          } else if (exprKind.kind === ExprKindTag.Index) {
            const index = exprKind.index;
            name = this.c.literalKey(file, index);
          } else {
            name = null;
          }
        } else {
          name = null;
        }
        break;
      }
      case JsDeclarationKindTag.ObjectDefinePropertyExports: {
        const propertyCall = definePropertyCall(hir, e);
        const atom = propertyCall !== null ? this.c.literalKey(file, propertyCall[1]) : null;
        name = atom;
        break;
      }
      default:
        name = null;
    }
    if (name === null) return null;
    const filesSymbol = files.export(files.fileSymbol(file), name);
    if (filesSymbol === null) return null;
    return typeOfSymbol(this.c, filesSymbol);
  }

  static new(c: Checker, file: FileId): DeclarationEmit {
    const top = Enclosing.atScope(file, 0);
    const isolatedDeclarations = newIsolatedDeclarations(c, file);
    return new DeclarationEmit(
      c,
      new SymbolTrackerImpl(
        file,
        /* diagnostics */ new Records<TrackerDiagnostic>(),
        /* getSymbolAccessibilityDiagnostic */ { kind: ContextKind.ForNode, value: NODE_NONE },
        /* errorNameNode */ NODE_NONE,
        /* fallbackStack */ new Vec<u32>(),
        /* lateMarkedStatements */ new Vec<u32>(),
        /* watchedClassSymbol */ null,
        /* classSymbolTracked */ false,
        isolatedDeclarations,
      ),
      /* enclosing */ top,
      /* suppressesNewContexts */ false,
      /* inClassExpression */ false,
      /* emittedStatements */ HashMap.default2(OfStmtId),
      { kind: WritesKind.No },
      /* needsDeclare */ true,
      /* needsScopeFixMarker */ false,
      /* resultHasScopeMarker */ false,
      /* resultHasExternalModuleIndicator */ false,
      /* indent */ 0,
      /* generatedNames */ new Vec<Pinned<Buf>>(),
      /* tempCount */ 0,
      /* cjsExportAssignment */ new Records<Statement>(),
      /* cjsExportAssignmentName */ null,
      /* cjsExportMembers */ new Records<Statement>(),
      /* witnessedCjsExports */ new Vec<Pinned<Buf>>(),
      /* expandoHosts */ HashMap.default2(OfStmtId),
      /* expandoMembers */ HashMap.default2(OfStmtId),
    );
  }

  getWrites(this: Pinned<DeclarationEmit>): boolean {
    "use inline";
    if (this.writes.kind === WritesKind.Yes) return true;
    return false;
  }

  /** `visitSourceFile`, `transformSourceFile` */
  transformSourceFile(this: Pinned<DeclarationEmit>): Buf {
    this.setIndent(0);
    const detached = pinned(this.detachedCommentsText());
    this.precalculateVisibility();
    this.transformCommonjsExports();
    this.transformExpandoAssignments();
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const visited = pinned(roomy<Visited>(hir.body.len));
    const range = hir.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const s = stmtIdFrom(all[i]);
      visited.push(this.visitStatement(s));
    }
    const combined = pinned(this.transformLatePaintedStatements(visited, true));
    // `appendCjsExports`
    const statements = pinned(this.cjsExportAssignment.taken());
    statements.add(this.cjsExportMembers.all());
    this.cjsExportMembers.length = 0;
    statements.add(combined.all());
    const file = this.tracker.currentSourceFile;
    const files = this.c.files;
    const module = files.module(file);
    if (hir.isJs && (module.isModule() || module.facts.hasCommonjsIndicator)) {
      const equals = files.export(files.fileSymbol(file), export_equals);
      if (equals !== null && listDeref<[FileId, Decl]>(files.declsOf(equals)).length > 1) {
        for (const [of, declaration] of listDeref<[FileId, Decl]>(files.declsOf(equals))) {
          const range = errorRangeOfDeclaration(this.c, of, declaration);
          if (range !== null) this.tracker.addDiagnostic(range, 6424, new Vec<Pinned<Buf>>());
        }
      }
    }
    if (
      (module.isModule() || module.facts.hasCommonjsIndicator) &&
      (!this.resultHasExternalModuleIndicator || (this.needsScopeFixMarker && !this.resultHasScopeMarker))
    )
      statements.push(Statement.emptyExports());
    // `emitSourceFile`: `emitShebangIfNeeded`, `emitDetachedCommentsBeforeStatementList`,
    // `emitTripleSlashDirectives`.
    let shebang: Pinned<Buf> = new Buf();
    if (startsWithText(cowDeref_U8s(hir.text), "#!")) {
      const end = indexOfCharUsize(cowDeref_U8s(hir.text), 10) ?? cowDeref_U8s(hir.text).length;
      shebang = concat(
        trimEndWith(cut(cowDeref_U8s(hir.text), 0, end), c => c === 13),
        letters("\n"),
      );
    }
    const directives = pinned(this.referenceDirectives());
    // `emitDetachedCommentsAfterStatementList`: `statements.Loc.End()` is the end of the file's last token.
    const range2 = hir.body.range();
    const ids = hir.ids;
    const [from2, to2] = range2;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (let i = from2; i < to2; i++) {
      const item = stmtIdFrom(ids[i]);
      if (fileInIsInJsdoc(hir, hir.stmts[item].start)) continue;
      const end = hir.stmts[item].loc.end;
      if (top === null || orderOf(end, top) >= 0) {
        best = end;
        top = end;
      }
    }
    const end = best ?? 0;
    const after = pinned(this.leadingComments(end));
    if (endsWithText(after.bytes(), " ")) after.push(10);
    const buf = pinned(new Buf());
    const bufs: Lasting<Pinned<Buf>[]> = [shebang, detached, directives, this.statementsText(statements.all()), after];
    for (const buf2 of bufs) buf.add(buf2.bytes());
    return buf.moved();
  }

  /**
   * `getReferencedFiles`, `getTypeReferences`, `getLibReferences`, `emitTripleSlashDirectives`: the directives that
   * have `preserve="true"`.
   */
  referenceDirectives(this: Pinned<DeclarationEmit>): Buf {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const text = pinned(new Buf());
    const all: Lasting<[ReferenceKind, Bytes][]> = [
      [ReferenceKind.Path, letters("path")],
      [ReferenceKind.Types, letters("types")],
      [ReferenceKind.Lib, letters("lib")],
    ];
    for (const [expected, word] of all) {
      const list = hir.references;
      const referenceKinds: Lasting<[ReferenceKind, u32, u32, ResolutionMode][]> = list !== null ? list.all() : [];
      for (const referenceKind of referenceKinds) {
        if (referenceKind[0] !== expected) continue;
        const [, value, pos, mode] = referenceKind;
        const line = cut(cowDeref_U8s(hir.text), Math.min(pos, cowDeref_U8s(hir.text).length));
        const line2 = cut(line, 0, indexOfCharUsize(line, 10) ?? line.length);
        if (!contains(line2, letters('preserve="true"')) && !contains(line2, letters("preserve='true'"))) continue;
        let name: Pinned<Buf> = Buf.of(this.withName(value));
        if (expected === ReferenceKind.Path) {
          const files = this.c.files;
          const file = files.sourceFileFromReference(this.tracker.currentSourceFile, name.bytes());
          if (file === null) continue;
          const declFileName =
            files.module(file).facts.kind === FileKind.Declaration
              ? pinned(Buf.of(files.module(file).path.pretty))
              : pinned(files.declarationFilePath(file));
          const outputFilePath = pinned(files.declarationFilePath(this.tracker.currentSourceFile));
          const outputFilePath2 = parentDirectory(outputFilePath.bytes());
          // `GetRelativePathToDirectoryOrUrl`
          name = getRelativePathFromDirectory(outputFilePath2, declFileName.bytes(), files.isCaseSensitive);
        }
        let mode2: Bytes;
        switch (mode) {
          case ResolutionMode.None:
            mode2 = NOTHING;
            break;
          case ResolutionMode.Import:
            mode2 = letters('resolution-mode="import" ');
            break;
          default:
            mode2 = letters('resolution-mode="require" ');
            break;
        }
        text.add(concat(letters("/// <reference "), word, letters('="'), name.bytes(), letters('" '), mode2).bytes());
        text.addText('preserve="true" />\n');
      }
    }
    return text.moved();
  }

  textOf(this: Pinned<DeclarationEmit>, what: ReusedNode): Buf {
    if (!this.getWrites()) return new Buf();
    const file = this.tracker.currentSourceFile;
    const enclosing = this.enclosing;
    return textOfReusedNode(this.c, file, what, enclosing);
  }

  /** Empty for a declaration without a name: `export default class {}`. */
  withName(this: Pinned<DeclarationEmit>, name: SemaAtom): Bytes {
    return atoms(this.c).bytes(name);
  }

  indentation(this: Pinned<DeclarationEmit>): Buf {
    if (this.getWrites()) return repeat(letters("    "), this.indent);
    return new Buf();
  }

  setIndent(this: Pinned<DeclarationEmit>, indent: usize): void {
    "use inline";
    this.indent = indent;
    this.c.declarationIndent = this.getWrites() ? indent : null;
  }

  /**
   * `emitLeadingComments`, under `OnlyPrintJSDocStyle`, for a node that's emitted at the start of a line. `pos` is
   * `node.Pos()`.
   */
  leadingComments(this: Pinned<DeclarationEmit>, pos: u32): Buf {
    const writes = this.writes;
    if (writes.kind !== WritesKind.Yes) return new Buf();
    const detachedComments = writes.detachedComments;
    if (this.c.files.options.removeComments) return new Buf();
    let pos2: usize = pos;
    // "skip detached comments"
    if (detachedComments !== null && detachedComments[0] === pos2) {
      const end = detachedComments[1];
      pos2 = end;
    }
    const text = cowDeref_U8s(checkerHir(this.c, this.tracker.currentSourceFile).text);
    return commentsText(text, getLeadingCommentRanges(text, pos2), this.indent);
  }

  /**
   * `emitCommentsBeforeNode`, `text`, `emitCommentsAfterNode`, for a node that continues a line. `range` is its
   * `Pos()`, if that differs from `containerPos`, and its `End()`.
   */
  withComments(this: Pinned<DeclarationEmit>, range: [u32 | null, u32], text: Bytes): Buf {
    if (!this.getWrites() || range[1] === 0 || this.c.files.options.removeComments) return Buf.of(text);
    const writer = pinned(Writer.new(cowDeref_U8s(checkerHir(this.c, this.tracker.currentSourceFile).text), this.indent));
    const pos = range[0];
    if (pos !== null) writer.emitLeadingComments(pos);
    writer.write(text);
    writer.emitTrailingComments(range[1]);
    return writer.text.moved();
  }

  /** `emitDetachedComments` for the file: the comments at its start that a blank line separates from what follows. */
  detachedCommentsText(this: Pinned<DeclarationEmit>): Buf {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const text = cowDeref_U8s(hir.text);
    // `statements.Loc.Pos()`
    const pos = 0;
    if (!this.getWrites()) return new Buf();
    const onlyPinned = this.c.files.options.removeComments;
    const detached = pinned(new Vec<[usize, usize]>());
    for (const comment of getLeadingCommentRanges(text, pos).all()) {
      // "removeComments is true, only reserve pinned comment at the top of file"
      if (onlyPinned && !isPinnedComment(cut(text, comment[0], comment[1]))) continue;
      // "There was a blank line between the last comment and this comment."
      if (detached.length > 0 && immutableCountChar(cut(text, detached.room[detached.length - 1][1], comment[0]), 10) >= 2) break;
      detached.push(comment);
    }
    if (detached.length === 0) return new Buf();
    const end = detached.room[detached.length - 1][1];
    const node = skipTriviaFrom(this.c, this.tracker.currentSourceFile, pos);
    if (immutableCountChar(cut(text, end, Math.max(node, end)), 10) < 2) return new Buf();
    this.writes = { kind: WritesKind.Yes, detachedComments: [pos, end] } as Writes;
    return commentsText(text, detached, this.indent);
  }

  /**
   * Puts each statement on its own line. Empty if only the diagnostics are requested: every level of nested namespaces
   * would keep the text of all levels in it.
   */
  statementsText(this: Pinned<DeclarationEmit>, statements: Lasting<Statement[]>): Buf {
    const text = pinned(new Buf());
    if (!this.getWrites()) return text.moved();
    for (const statement of statements) {
      text.add(this.indentation().bytes());
      text.add(statement.comments.bytes());
      text.add(modifiersText(statement.modifiers.all()).bytes());
      text.add(statement.text.bytes());
      text.push(10);
    }
    return text.moved();
  }

  /** `{`, each of `lines` on its own line indented one more level, and `}`. */
  block(this: Pinned<DeclarationEmit>, lines: Lasting<Pinned<Buf>[]>): Buf {
    const text = pinned(Buf.ofText("{\n"));
    for (const line of lines) {
      text.add(this.indentation().bytes());
      text.addShort(0x20202020n, 4);
      text.add(line.bytes());
      text.push(10);
    }
    text.add(this.indentation().bytes());
    text.push(ch("}"));
    return text.moved();
  }

  /** `ensureModifiers`, `ensureModifierFlags`, `maskModifierFlags`. `modifierNodes` is `node.Modifiers()`. */
  ensureModifiers(this: Pinned<DeclarationEmit>, modifierNodes: Span<ModifierId>, node: ModifiedNode): Vec<Flags> {
    return this.ensureModifiersOfStatement(modifierNodes, 0, { kind: ParentKind.None }, node);
  }

  /**
   * Same as `ensureModifiers`, for a statement in `container`. `declared` are its declaration's flags. A statement
   * synthesized by the reparser has clones of its host's modifiers, which aren't HIR nodes.
   */
  ensureModifiersOfStatement(
    this: Pinned<DeclarationEmit>,
    modifierNodes: Span<ModifierId>,
    declared: Flags,
    container: Parent,
    node: ModifiedNode,
  ): Vec<Flags> {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const from = modifierNodes.start;
    const end = (modifierNodes.start + modifierNodes.len) >>> 0;
    const inOrder = pinned(new Vec<u32>());
    for (let i = from; i < end; i++) {
      const m = modifierIdFrom(i);
      const kind = hir.modifiers[m].kind;
      const flags = kind.kind === ModifierKindTag.Keyword ? (kind.value & ~FLAGS_REPARSED) >>> 0 : null;
      if (flags === null) continue;
      inOrder.push(flags);
    }
    if ((declared & FLAGS_REPARSED) !== 0 && inOrder.length === 0) {
      for (const [item] of MODIFIERS) {
        if ((declared & item) >>> 0 !== item) continue;
        inOrder.push(item);
      }
    }
    const all = inOrder.all();
    let sum: u32 = 0;
    for (const item of all) sum = (sum | item) >>> 0;
    // "No async and override modifiers in declaration files"
    let flags: Flags = (sum & ~(FLAGS_PUBLIC | FLAGS_ASYNC | FLAGS_OVERRIDE)) >>> 0;
    if (node.kind === ModifiedNodeKind.Nested) {
      flags = (flags & ~FLAGS_AMBIENT) >>> 0;
    } else {
      const isAlwaysType = node.isAlwaysType;
      if (this.needsDeclare && !isAlwaysType) flags = (flags | FLAGS_AMBIENT) >>> 0;
    }
    if (isImplicitlyExportedJsdocDeclaration(this.c, this.tracker.currentSourceFile, declared, container))
      flags = (flags | FLAGS_EXPORT) >>> 0;
    if ((flags & FLAGS_DEFAULT) !== 0) {
      flags = (flags | FLAGS_EXPORT) >>> 0;
      flags = (flags & ~FLAGS_AMBIENT) >>> 0;
    }
    // `canReuseModifierNodes`
    if (flags === sum) {
      const fromStart = modifierNodes.start;
      const end = (modifierNodes.start + modifierNodes.len) >>> 0;
      let found: boolean = false;
      for (let i = fromStart; i < end; i++) {
        const m = modifierIdFrom(i);
        const kind = hir.modifiers[m].kind;
        if (kind.kind === ModifierKindTag.Keyword && (kind.value & FLAGS_REPARSED) !== 0) {
          found = true;
          break;
        }
      }
      if (!found) return inOrder.moved();
    }
    const vec = pinned(new Vec<u32>());
    for (const item of MODIFIERS) {
      const other = item[0];
      if ((flags & other) >>> 0 !== other) continue;
      vec.push(item[0]);
    }
    return vec.moved();
  }

  /** The source text of the module specifier literal in the statement `s`. */
  moduleSpecifierText(this: Pinned<DeclarationEmit>, s: StmtId, spec: SemaAtom): Buf {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const from = hir.stmts[s].start;
    const to = hir.stmts[s].loc.end;
    const specifierUse = hir.specifierUses.find(item => item.spec === spec && item.pos >= from && item.pos < to) ?? null;
    const text = cowDeref_U8s(hir.text);
    if (specifierUse !== null) {
      const start = specifierUse.pos;
      if (start < text.length) {
        const quote = text[start];
        if (quote === 34 || quote === 39) {
          let end: usize = start + 1;
          while (end < text.length && text[end] !== quote && text[end] !== 10) end += text[end] === ch("\\") ? 2 : 1;
          return Buf.of(cut(text, start, Math.min(end + 1, text.length)));
        }
      }
    }
    return quoted(this.withName(spec), ch('"'), false);
  }

  /**
   * `NewUniqueNameEx(base, GeneratedIdentifierFlagsOptimistic)`, `makeUniqueName`: `base` if nothing in the file has
   * that name.
   */
  uniqueName(this: Pinned<DeclarationEmit>, base: Bytes): Buf {
    let name: Pinned<Buf> = Buf.of(base);
    let number: usize = 0;
    while (!this.isUniqueName(name.bytes())) {
      number++;
      const buffer = pinned(numberText(number));
      name = concat(base, letters("_"), buffer.bytes());
    }
    this.generatedNames.push(name.clone());
    return name.moved();
  }

  /** `makeTempVariableName(tempFlagsAuto)` */
  tempVariableName(this: Pinned<DeclarationEmit>): Buf {
    for (;;) {
      const count = this.tempCount;
      this.tempCount = (this.tempCount + 1) >>> 0;
      // "Skip over 'i' and 'n'"
      if (count === 8 || count === 13) continue;
      let name: Pinned<Buf>;
      switch (count) {
        case 0:
        case 1:
        case 2:
        case 3:
        case 4:
        case 5:
        case 6:
        case 7:
        case 8:
        case 9:
        case 10:
        case 11:
        case 12:
        case 13:
        case 14:
        case 15:
        case 16:
        case 17:
        case 18:
        case 19:
        case 20:
        case 21:
        case 22:
        case 23:
        case 24:
        case 25:
          name = Buf.of(twoBytes(ch("_"), (ch("a") + (count & 255)) & 255));
          break;
        default: {
          const buffer = pinned(numberText(count - 26));
          name = concat(letters("_"), buffer.bytes());
        }
      }
      if (this.isUniqueName(name.bytes())) {
        this.generatedNames.push(name.clone());
        return name.moved();
      }
    }
  }

  /** `isUniqueName` */
  isUniqueName(this: Pinned<DeclarationEmit>, name: Bytes): boolean {
    if (this.generatedNames.all().some(x => isSame(x.bytes(), name))) return false;
    const text = cowDeref_U8s(checkerHir(this.c, this.tracker.currentSourceFile).text);
    let from: usize = 0;
    for (;;) {
      const index = indexOf(cut(text, from), name);
      if (index === null) break;
      const at = from + index;
      let byte: u8 | null;
      if (at >= 1) {
        const at2 = at - 1;
        byte = at2 < text.length ? text[at2] : null;
      } else {
        byte = null;
      }
      if (!(byte !== null && holdsFor(byte, b => isAsciiAlphanumeric(b) || b === ch("_") || b === ch("$") || b >= 128))) {
        const at2 = at + name.length;
        const byte2 = at2 < text.length ? text[at2] : null;
        if (!(byte2 !== null && (isAsciiAlphanumeric(byte2) || byte2 === ch("_") || byte2 === ch("$") || byte2 >= 128))) return false;
      }
      from = at + 1;
    }
    return true;
  }

  /** `<A, B>`, or nothing. */
  visitTypeParameters(this: Pinned<DeclarationEmit>, typeParameters: Span<TypeParamId>): Buf {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const fromStart = typeParameters.start;
    const end = (typeParameters.start + typeParameters.len) >>> 0;
    if (fromStart >= end) return new Buf();
    const first = typeParamIdFrom(fromStart);
    // `Pos()` of the first: the end of the `<`. There's only trivia between the two.
    const start = hir.typeParams[first].start;
    const before =
      this.getWrites() && !fileInIsInJsdoc(hir, start)
        ? cut(cowDeref_U8s(hir.text), 0, Math.min(start, cowDeref_U8s(hir.text).length))
        : OF_TEXT_TABLE;
    // A comment between the two may contain a `<` too.
    let found: usize | null = null;
    let count = 0;
    for (let item = before.length - 1; item >= 0; item--) {
      if (count >= 4) break;
      if (before[item] !== ch("<")) continue;
      count++;
      const item2 = item + 1;
      if (skipTriviaFrom(this.c, file, item2 >>> 0) === start) {
        found = item2;
        break;
      }
    }
    let pos: usize | null = found;
    const elements = pinned(roomyRecords<Element>(typeParameters.len));
    const typeParametersFrom = typeParameters.start;
    const end2 = (typeParameters.start + typeParameters.len) >>> 0;
    for (let i = typeParametersFrom; i < end2; i++) {
      const tp = typeParamIdFrom(i);
      const end = hir.typeParams[tp].end;
      elements.push(new Element(pos !== null ? [pos, end] : null, this.visitTypeParameter(tp)));
      const comma = skipTriviaFrom(this.c, file, end);
      pos = pos !== null && holdsFor(cowDeref_U8s(hir.text), all => comma < all.length && all[comma] === ch(",")) ? comma + 1 : null;
    }
    const list = pinned(this.listText(elements, LIST_FORMAT_SINGLE_LINE));
    return concat(letters("<"), list.bytes(), letters(">"));
  }

  /** Same as `visitTypeParameters`, for type arguments, which have already been visited. */
  typeArgumentsText(this: Pinned<DeclarationEmit>, arguments_: IdList<TypeNodeId>): Buf {
    const texts = pinned(roomy<Pinned<Buf>>(arguments_.len));
    const range = arguments_.range();
    const all = checkerHir(this.c, this.tracker.currentSourceFile).ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = typeNodeIdFrom(all[i]);
      texts.push(this.textOf({ kind: ReusedNodeKind.Type, value: argument }));
    }
    if (texts.length === 0) return new Buf();
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const text of texts.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(text.bytes());
    }
    return concat(letters("<"), buf.bytes(), letters(">"));
  }

  /**
   * `visitNestedExpression`, `transformExpandoAssignment` for each `f.name = value` that declares a property. They
   * come before all statements.
   */
  transformExpandoAssignments(this: Pinned<DeclarationEmit>): void {
    const file = this.tracker.currentSourceFile;
    const files = this.c.files;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    const list = bound.expandoDeclarations;
    const all: Lasting<u32[]> = list !== null ? list.all() : [];
    for (const e of all) {
      const kind = hir.exprs[e].kind;
      if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) continue;
      const { target, value } = kind;
      // `GetLeftmostAccessExpression`
      let root: ExprId = target;
      for (;;) {
        const kind = fileInCheckedKind(hir, root);
        if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) break;
        const obj = kind.obj;
        if (isParenthesized(hir, root)) break;
        root = obj;
      }
      const kind2 = hir.exprs[root].kind;
      if (kind2.kind !== ExprKindTag.Ident) continue;
      const name = kind2.value;
      if (isParenthesized(hir, root)) continue;
      // `GetReferencedValueDeclaration`
      const host = symbolOfIdentifier(this.c, file, root, name);
      if (host === null) continue;
      const filesHost = files.exportSymbolOfValueSymbolIfExported(host);
      const found =
        listDeref<[FileId, Decl]>(files.declsOf(filesHost)).find(([, decl]) => {
          return !(decl.kind === DeclKind.Interface || decl.kind === DeclKind.Alias || decl.kind === DeclKind.TypeParam);
        }) ?? null;
      const declaration2 = found;
      if (declaration2 === null) continue;
      const [of, declaration] = declaration2;
      if (of !== file) continue;
      const loc = filesLocOfDeclaration(files, file, declaration);
      if (loc !== null && shouldStripInternal(this.c, file, loc.pos)) continue;
      // The function that's emitted for a variable.
      let variable: [VarDeclId, FnId] | null = null;
      switch (declaration.kind) {
        case DeclKind.Var: {
          const pat = declaration.value;
          const item = bound.patParent[pat];
          if (item.kind !== PatParentKind.Var) continue;
          const d = item.value;
          const decl = hir.varDecls[d];
          if (typeNodeIdIsSome(decl.ty) || exprIdIsNone(decl.init) || isParenthesized(hir, decl.init)) continue;
          const kind = hir.exprs[decl.init].kind;
          if (kind.kind !== ExprKindTag.Fn) continue;
          variable = [d, kind.value];
          break;
        }
        case DeclKind.Fn:
          if (typeNodeIdIsSome(fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: declaration.value }))) continue;
          break;
        case DeclKind.Class:
        case DeclKind.Enum:
        case DeclKind.Module:
          break;
        default:
          continue;
      }
      // `tryGetPropertyName`
      const exprKind = fileInCheckedKind(hir, target);
      let property: SemaAtom | null;
      if (exprKind.kind === ExprKindTag.Dot) {
        property = exprKind.name;
      } else if (exprKind.kind === ExprKindTag.Index) {
        const index = exprKind.index;
        const kind = hir.exprs[index].kind;
        if (kind.kind === ExprKindTag.String) {
          property = kind.value;
        } else {
          const holds =
            isEntityNameExpression(hir, index) &&
            isSomeAnd(
              resolveEntityNameExpression(this.c, file, index, SYM_FLAGS_VALUE),
              entityNameExpression => (files.flags(entityNameExpression) & (SYM_FLAGS_CONST | SYM_FLAGS_ENUM_MEMBER)) !== 0,
            );
          if (holds) {
            // `tryGetNameFromEntityNameExpression`
            property = memberName(this.c, file, { kind: PropKeyKind.Computed, value: index });
          } else {
            property = null;
          }
        }
      } else {
        property = null;
      }
      if (!(property !== null && isIdentifier(atoms(this.c).bytes(property)))) continue;
      // `isDeclarationAndNotVisible`
      const decl = declaration as Decl;
      const isVisible =
        decl.kind === DeclKind.Var ? this.isBindingNameVisible(decl.value) : isDeclarationVisible(this.c, file, declaration);
      if (!isVisible) continue;
      // `shouldEmitFunctionProperties`
      const decl2 = declaration as Decl;
      if (decl2.kind === DeclKind.Fn) {
        const f = decl2.value;
        if (hir.fns[f].body.kind === FnBodyKind.None) {
          const found = listDeref<[FileId, Decl]>(files.declsOf(filesHost)).some(([file, decl]) => {
            return decl.kind === DeclKind.Fn && checkerHir(this.c, file).fns[decl.value].body.kind !== FnBodyKind.None;
          });
          if (!found) continue;
        }
      }
      // `transformExpandoHost`: it's emitted as a function, replacing the whole statement. A function declaration
      // emits the same when it's visited. `getExpandoHostId`
      const x = variable;
      const root2 = x !== null ? stmtIdSome(bound.varStmt[x[0]]) : filesStatementOfDeclaration(this.c.files, file, declaration);
      if (variable !== null) {
        const [d, function_] = variable;
        const statement = bound.varStmt[d];
        if (stmtIdIsSome(statement)) {
          if (!this.expandoHosts.has(statement)) {
            const saved = this.tracker.getSymbolAccessibilityDiagnostic;
            this.tracker.getSymbolAccessibilityDiagnostic = {
              kind: ContextKind.ForNode,
              value: hir.node<VarDeclId>(d, varDeclIdToNode),
            } as Context;
            const outer = this.indent;
            this.setIndent(this.indentOfStatements(bound.parentOfStmt(statement)));
            const signature = pinned(this.transformSignature(function_));
            this.setIndent(outer);
            this.tracker.getSymbolAccessibilityDiagnostic = saved;
            const host = pinned(this.expandoHost(statement, name, signature.bytes()));
            this.expandoHosts.insert(statement, host);
            const isolatedDeclarations = this.tracker.isolatedDeclarations;
            if (isolatedDeclarations !== null) isoReportExpandos(this.c, isolatedDeclarations, hir.node<VarDeclId>(d, varDeclIdToNode));
          }
        }
      }
      const saved = this.tracker.errorNameNode;
      const saved2 = this.tracker.getSymbolAccessibilityDiagnostic;
      this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: hir.node<ExprId>(e, exprIdToNode) } as Context;
      const exportName = this.withName(property);
      const added = pinned(new Records<Statement>());
      const kind3 = hir.exprs[value].kind;
      if (kind3.kind === ExprKindTag.Ident && !isParenthesized(hir, value)) {
        const right = kind3.value;
        // `transformBinaryExpressionToExportDeclaration`: it's emitted as `export { right as name }`.
        this.checkEntityNameVisibility(right, hir.exprs[value].pos, Meaning.ValueOfName);
        const names = right === property ? pinned(Buf.of(exportName)) : pinned(concat(this.withName(right), letters(" as "), exportName));
        const text = pinned(concat(letters("export { "), names.bytes(), letters(" };")));
        added.push(Statement.new(StatementKind.ExportDeclaration, text));
      } else {
        const holder = typeOfSymbol(this.c, filesHost);
        const ty = typeOfProperty(this.c, holder, property);
        if (ty !== null) {
          this.tracker.errorNameNode = NODE_NONE;
          // It's emitted in its host's namespace.
          const hostParent: Parent = root2 !== null ? bound.parentOfStmt(root2) : { kind: ParentKind.None };
          const outer = this.indent;
          this.setIndent(this.indentOfStatements(hostParent) + 1);
          const ty2 = pinned(this.createTypeOfDeclaration(hir.node<ExprId>(e, exprIdToNode), ty, DECLARATION_EMIT_NODE_BUILDER_FLAGS));
          this.setIndent(outer);
          // "use exportName as localName if there won't be any conflicts or keyword issues"
          const any_ = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
          const scope = this.enclosing.scope;
          // `NewGeneratedNameForNode` for the assignment
          const localName =
            files.resolveName(file, scope, property, any_) !== null || isNonContextualKeyword(exportName)
              ? pinned(this.tempVariableName())
              : pinned(Buf.of(exportName));
          added.push(
            Statement.new(StatementKind.Other, concat(letters("var "), localName.bytes(), letters(": "), ty2.bytes(), letters(";"))),
          );
          if (!isSame(localName.bytes(), exportName)) {
            const buffer = pinned(concat(localName.bytes(), letters(" as "), exportName));
            const text = pinned(concat(letters("export { "), buffer.bytes(), letters(" };")));
            added.push(Statement.new(StatementKind.ExportDeclaration, text));
          }
        }
      }
      if (root2 !== null) {
        const root = root2;
        const members = this.expandoMembers.getOrInsertWith(root, () => new Records<Statement>());
        const hadExport = members.all().some(x => x.kind === StatementKind.ExportDeclaration);
        // "so they remain exported after the `export {}` is added"
        if (added.length > 1 && !hadExport) {
          for (const member of members.all()) {
            if (member.isExported()) continue;
            member.modifiers.insert(0, FLAGS_EXPORT);
          }
        }
        if (hadExport && added.length > 0 && added.room[0].kind !== StatementKind.ExportDeclaration) {
          const first = added.room[0];
          first.modifiers.push(FLAGS_EXPORT);
        }
        members.add(added.all());
        added.length = 0;
      }
      this.tracker.errorNameNode = saved;
      this.tracker.getSymbolAccessibilityDiagnostic = saved2;
    }
  }

  /** `PrecalculateDeclarationEmitVisibility` */
  precalculateVisibility(this: Pinned<DeclarationEmit>): void {
    const files = this.c.files;
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const any_ = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE | SYM_FLAGS_ALIAS;
    const all = hir.stmts;
    for (let i = 0; i < all.length; i++) {
      const statement = all[i];
      if (bound.parentOfStmt(i >>> 0).kind === ParentKind.None) continue;
      const kind = statement.kind;
      matched: {
        let e: ExprId;
        arm: {
          switch (kind.kind) {
            case StmtKindTag.ExportDefault:
              e = kind.value;
              break arm;
            case StmtKindTag.ExportAssign:
              e = kind.value;
              break arm;
            case StmtKindTag.ExportNamed: {
              const export_ = kind.value;
              if (!hir.exports[export_].hasModuleSpecifier) {
                const scope = bound.exportScope[export_];
                const self = hir.exports[export_].items;
                const from = self.start;
                const end = (self.start + self.len) >>> 0;
                for (let i2 = from; i2 < end; i2++) {
                  const spec = exportSpecIdFrom(i2);
                  const target = files.resolveName(this.tracker.currentSourceFile, scope, hir.exportSpecs[spec].local, any_);
                  this.markLinkedAliases(target);
                }
                break matched;
              }
              const export2 = kind.value;
              // `getExternalModuleMember`. Declarations of other files aren't this file's to emit.
              const self = hir.exports[export2].items;
              const from = self.start;
              const end = (self.start + self.len) >>> 0;
              for (let i2 = from; i2 < end; i2++) {
                const spec = exportSpecIdFrom(i2);
                const decl: Decl = { kind: DeclKind.ExportSpec, value: spec } as Decl;
                const externalModuleMemberOf: [SemaAtom, ResolutionMode, SemaAtom] | null = files.externalModuleMemberOf(
                  this.tracker.currentSourceFile,
                  decl,
                );
                let sym: Sym | null;
                if (externalModuleMemberOf !== null) {
                  const f = (given: [SemaAtom, ResolutionMode, SemaAtom]): Sym | null => {
                    const specifier = given[0];
                    const mode = given[1];
                    const name = given[2];
                    const module = files.moduleOfSpecifierAs(this.tracker.currentSourceFile, specifier, mode);
                    if (module === null) return null;
                    const moduleExport = files.moduleExport(module, name);
                    if (moduleExport === null) return null;
                    return files.resolveSymbol(moduleExport);
                  };
                  sym = f(externalModuleMemberOf);
                } else {
                  sym = null;
                }
                const target: Sym | null = sym !== null ? files.canonical(sym) : null;
                let target2: Sym | null;
                if (target !== null) {
                  const declarations = files.declsOf(target);
                  target2 = listDeref<[FileId, Decl]>(declarations).some(x => x[0] === this.tracker.currentSourceFile) ? target : null;
                } else {
                  target2 = null;
                }
                this.markLinkedAliases(target2);
              }
              break matched;
            }
            case StmtKindTag.Expr: {
              const e = kind.value;
              if (bound.commonjsIndicator !== null && bound.parentOfStmt(i >>> 0).kind === ParentKind.File) {
                const declarationKind = assignmentDeclarationKind(hir, e);
                if (
                  declarationKind.kind === JsDeclarationKindTag.ModuleExports ||
                  declarationKind.kind === JsDeclarationKindTag.ExportsProperty
                ) {
                  // `isCommonJSModuleExports`
                  const kind = hir.exprs[e].kind;
                  if (kind.kind === ExprKindTag.Assign) {
                    const value = kind.value;
                    const kind2 = hir.exprs[value].kind;
                    if (kind2.kind === ExprKindTag.Ident) {
                      const name = kind2.value;
                      if (!isParenthesized(checkerHir(this.c, this.tracker.currentSourceFile), value)) {
                        const target = files.resolveName(this.tracker.currentSourceFile, 0, name, any_);
                        this.markLinkedAliases(target);
                      }
                    }
                  }
                  break matched;
                }
              }
              break;
            }
          }
          break matched;
        }
        const kind2 = hir.exprs[e].kind;
        if (kind2.kind === ExprKindTag.Ident) {
          const name = kind2.value;
          if (!isParenthesized(checkerHir(this.c, this.tracker.currentSourceFile), e)) {
            const scope = arenaFewMapGet<ExprId, ScopeId>(bound.exprScope, e, u32Cmp);
            if (scope !== null) this.markLinkedAliases(files.resolveName(this.tracker.currentSourceFile, scope, name, any_));
          }
        }
      }
    }
  }

  /** `markLinkedAliases` */
  markLinkedAliases(this: Pinned<DeclarationEmit>, target: Sym | null): void {
    const files = this.c.files;
    const any_ = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE | SYM_FLAGS_ALIAS;
    const visited = pinned(new Vec<Sym>());
    let at = target;
    for (;;) {
      const symbol = at;
      if (symbol === null) break;
      if (visited.all().some(other => other.equals(symbol))) break;
      visited.push(symbol);
      at = null;
      for (const [file, decl] of listDeref<[FileId, Decl]>(files.declsOf(symbol))) {
        this.c.emitResolverLinks.paintVisible(file, decl);
        // `import a = b.c` makes `b` visible.
        if (decl.kind === DeclKind.ImportEquals) {
          const i = decl.value;
          const list = checkerHir(this.c, file).importEquals;
          const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
          if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) {
            const names = importEqualsTarget.value;
            if (!names.isEmpty()) {
              const list = checkerBound(this.c, file).importEqualsScope;
              const scope = (list !== null ? list.all() : [])[i];
              at = files.resolveName(file, scope, checkerHir(this.c, file).names[names.at(0)].text, any_);
            }
          }
        }
      }
    }
  }

  /** `visit` for a statement. */
  visitStatement(this: Pinned<DeclarationEmit>, s: StmtId): Visited {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const statement = hir.stmts[s];
    // `visitDeclarationStatements`
    if (shouldStripInternal(this.c, this.tracker.currentSourceFile, statement.loc.pos)) {
      return { kind: VisitedKind.Statements, value: new Records<Statement>() };
    }
    const parentIsFile = bound.parentOfStmt(s).kind === ParentKind.File;
    const kind = statement.kind;
    let e: ExprId;
    switch (kind.kind) {
      case StmtKindTag.ExportNamed:
      case StmtKindTag.ExportStar: {
        this.resultHasExternalModuleIndicator ||= parentIsFile;
        this.resultHasScopeMarker = true;
        const emitted = pinned(this.exportDeclaration(s));
        emitted.comments.become(this.leadingComments(statement.loc.pos));
        emitted.text.become(this.withComments([null, statement.loc.end], emitted.text.bytes()));
        return { kind: VisitedKind.Statements, value: pinned(recordsOver(recordsOf([emitted]))) };
      }
      case StmtKindTag.ExportAsNamespace: {
        const name = kind.value;
        // `VisitEachChild`
        const text = pinned(concat(letters("export as namespace "), this.withName(name), letters(";")));
        return {
          kind: VisitedKind.Statements,
          value: pinned(recordsOver(recordsOf([Statement.new(StatementKind.Other, text)]))),
        };
      }
      case StmtKindTag.ExportDefault:
        e = kind.value;
        break;
      case StmtKindTag.ExportAssign:
        e = kind.value;
        break;
      case StmtKindTag.Import:
      case StmtKindTag.Fn:
      case StmtKindTag.Class:
      case StmtKindTag.Interface:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Enum:
      case StmtKindTag.Module:
      case StmtKindTag.Var:
      case StmtKindTag.ImportEquals: {
        if (!this.emittedStatements.has(s)) {
          const emitted = this.transformTopLevelDeclaration(s);
          if (emitted !== null) this.emittedStatements.insert(s, emitted);
        }
        return { kind: VisitedKind.Late, value: s };
      }
      default:
        return { kind: VisitedKind.Statements, value: new Records<Statement>() };
    }
    const isExportEquals = statement.kind.kind === StmtKindTag.ExportAssign;
    const node = hir.node<StmtId>(s, stmtIdToNode);
    return { kind: VisitedKind.Statements, value: this.transformExportAssignment(node, node, e, isExportEquals) };
  }

  /** The indentation level of the statements of `container`. */
  indentOfStatements(this: Pinned<DeclarationEmit>, container: Parent): usize {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    let indent: usize = 0;
    for (;;) {
      if (container.kind !== ParentKind.Module) break;
      const module = container.value;
      const more = bitOf(nestedModuleDeclaration(hir, module) === null);
      indent += more;
      const list = hir.modules;
      const s = stmtIdSome((list !== null ? list.all() : [])[module].stmt);
      container = s !== null ? bound.parentOfStmt(s) : { kind: ParentKind.None };
    }
    return indent;
  }

  /** `transformAndReplaceLatePaintedStatements`. `parentIsFile` is `IsSourceFile(statement.Parent)`. */
  transformLatePaintedStatements(this: Pinned<DeclarationEmit>, visited: Pinned<Vec<Visited>>, parentIsFile: boolean): Records<Statement> {
    while (this.tracker.lateMarkedStatements.length !== 0) {
      const next = this.tracker.lateMarkedStatements.remove(0);
      const parent = checkerBound(this.c, this.tracker.currentSourceFile).parentOfStmt(next);
      const saved = this.needsDeclare;
      this.needsDeclare = parent.kind === ParentKind.File;
      // It's emitted among the statements of its own container.
      const outer = this.indent;
      this.setIndent(this.indentOfStatements(parent));
      const emitted = this.transformTopLevelDeclaration(next);
      this.setIndent(outer);
      this.needsDeclare = saved;
      if (emitted !== null) {
        this.emittedStatements.insert(next, emitted);
      } else {
        const i = this.emittedStatements.find(next);
        if (i !== null) this.emittedStatements.rows.remove_2(i);
      }
    }
    const results = pinned(roomyRecords<Statement>(visited.length));
    for (const visited2 of visited.all()) {
      if (visited2.kind === VisitedKind.Statements) {
        const statements = visited2.value;
        results.add(statements.all());
        statements.length = 0;
      } else {
        const s = visited2.value;
        const finish = this.emittedStatements.lookUp(s);
        const statements: Lasting<Pinned<Records<Statement>>[]> = finish !== undefined ? [finish] : [];
        for (const part of statements) {
          for (const item of part.all()) {
            this.needsScopeFixMarker ||= item.needsScopeMarker();
            this.resultHasExternalModuleIndicator ||= parentIsFile && item.isExternalModuleIndicator();
            results.push(item.clone());
          }
        }
      }
    }
    return results.moved();
  }

  /** An `ExportDeclaration`, which is preserved. */
  exportDeclaration(this: Pinned<DeclarationEmit>, s: StmtId): Statement {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const text = pinned(Buf.ofText("export "));
    const list = hir.exportsFromExpressions;
    const all: Lasting<[u32, u32][]> = list !== null ? list.all() : [];
    const fromExpression: [u32, u32] | null = all.find(item => item[0] === s) ?? null;
    const kind = hir.stmts[s].kind;
    let spec: u32;
    let mode: ResolutionMode;
    if (kind.kind === StmtKindTag.ExportNamed) {
      const export_ = kind.value;
      const export2 = hir.exports[export_];
      if (export2.typeOnly) text.addShort(0x2065707974n, 5);
      const statement = hir.stmts[s].start;
      const index = indexOfCharUsize(cut(cowDeref_U8s(hir.text), statement), ch("{"));
      let pos: usize | null = index !== null ? statement + index + 1 : null;
      const items = pinned(roomyRecords<Element>(export2.items.len));
      const from = export2.items.start;
      const end = (export2.items.start + export2.items.len) >>> 0;
      for (let i = from; i < end; i++) {
        const item = exportSpecIdFrom(i);
        const start = hir.exportSpecs[item].start;
        const end2 = hir.exportSpecs[item].end;
        items.push(new Element(pos !== null ? [pos, end2] : null, Buf.of(cut(cowDeref_U8s(hir.text), start, end2))));
        // `Pos()` of an element: the end of the `{` or the comma before it.
        const comma = skipTriviaFrom(this.c, this.tracker.currentSourceFile, hir.exportSpecs[item].end);
        const all = cowDeref_U8s(hir.text);
        pos = comma < all.length && all[comma] === ch(",") ? comma + 1 : null;
      }
      if (items.length === 0) {
        text.addShort(0x7d7bn, 2);
      } else {
        // `NodeList.HasTrailingComma`
        const format = new ListFormat(false, pos !== null);
        const listText = pinned(this.listText(items, format));
        text.add(concat(letters("{ "), listText.bytes(), letters(" }")).bytes());
      }
      spec = export2.spec;
      mode = export2.mode;
    } else if (kind.kind === StmtKindTag.ExportStar) {
      const { spec: spec2, alias, typeOnly, mode: mode2, aliasPos } = kind;
      if (typeOnly) text.addShort(0x2065707974n, 5);
      text.push(ch("*"));
      if (atomIsSome(alias)) {
        // `export * as "a b"`
        const all = cowDeref_U8s(hir.text);
        let name: Pinned<Buf>;
        if (aliasPos < all.length && (all[aliasPos] === ch('"') || all[aliasPos] === ch("'"))) {
          const quote = all[aliasPos];
          name = quoted(this.withName(alias), quote, false);
        } else {
          name = Buf.of(this.withName(alias));
        }
        text.add(concat(letters(" as "), name.bytes()).bytes());
      }
      spec = spec2;
      mode = mode2;
    } else {
      spec = ATOM_NONE;
      mode = ResolutionMode.None;
    }
    if (atomIsSome(spec) || fromExpression !== null) {
      // `rewriteModuleSpecifier`
      this.resultHasExternalModuleIndicator = true;
      text.addShort(0x206d6f726620n, 6);
      done2: {
        if (fromExpression !== null) {
          const e = fromExpression[1];
          if (exprIdIsSome(e)) {
            // `rewriteModuleSpecifier` doesn't change anything that isn't a string literal.
            // A missing expression starts at the next token and ends before it, so its text is empty.
            const around = parenthesesAround(hir, e);
            let end: u32;
            done3: {
              if (around.length > 0) {
                const innermost = around[0];
                if (innermost[2] > hir.exprs[e].end) {
                  // The parentheses end after the expression, so stop at the innermost `)`.
                  end = (innermost[2] - 1) >>> 0;
                  break done3;
                }
              }
              end = hir.exprs[e].end;
            }
            const start = startInsideParentheses(hir, e);
            const all = cowDeref_U8s(hir.text);
            const inside = start <= end && end <= all.length ? cut(all, start, end) : null;
            text.resize(text.length + around.length, ch("("));
            text.add(inside ?? NOTHING);
            text.resize(text.length + around.length, ch(")"));
            break done2;
          }
        }
        if (fromExpression === null) text.add(this.moduleSpecifierText(s, spec).bytes());
      }
      text.add(this.resolutionModeOverrideText(s, mode).bytes());
    }
    text.push(ch(";"));
    return Statement.new(StatementKind.ExportDeclaration, text);
  }

  /** `tryGetResolutionModeOverride`: the import attributes of the statement `s`, if they specify a resolution mode. */
  resolutionModeOverrideText(this: Pinned<DeclarationEmit>, s: StmtId, mode: ResolutionMode): Buf {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const statement = cut(cowDeref_U8s(hir.text), hir.stmts[s].start, hir.stmts[s].loc.end);
    // `GetResolutionModeOverride`
    const index = indexOf(statement, letters("resolution-mode"));
    const reported = index !== null ? cut(statement, index) : null;
    let word: Bytes;
    switch (mode) {
      case ResolutionMode.Import:
        word = letters("import");
        break;
      case ResolutionMode.Require:
        word = letters("require");
        break;
      default: {
        let bytes: Bytes | null;
        if (reported !== null) {
          const iterator = splitAny(reported, letters("\"'"));
          let found: Bytes | null = null;
          let count = 0;
          for (let next = iterator.next(); next !== null; next = iterator.next()) {
            if (!(count++ >= 2)) continue;
            found = next;
            break;
          }
          bytes = found;
        } else {
          bytes = null;
        }
        if (bytes !== null && isText(bytes, "import")) word = letters("import");
        else if (bytes !== null && isText(bytes, "require")) word = letters("require");
        else return new Buf();
        break;
      }
    }
    return concat(letters(' with { "resolution-mode": "'), word, letters('" }'));
  }

  /**
   * `UpdateImportDeclaration`, `UpdateImportEqualsDeclaration`: `text` after `decl.Modifiers()` of the statement
   * `s`.
   */
  updateImport(this: Pinned<DeclarationEmit>, kind: StatementKind, s: StmtId, text: Pinned<Buf>): Statement {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const self = fileInStmtModifiers(hir, s);
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    const all = pinned(new Vec<u32>());
    for (let i = from; i < end; i++) {
      const m = modifierIdFrom(i);
      const kind = hir.modifiers[m].kind;
      const flags = kind.kind === ModifierKindTag.Keyword ? kind.value : null;
      if (flags === null) continue;
      all.push(flags);
    }
    return new Statement(kind, /* comments */ new Buf(), /* modifiers */ all.moved(), text.moved());
  }

  /** `transformImportDeclaration` */
  transformImportDeclaration(this: Pinned<DeclarationEmit>, i: ImportId, s: StmtId): Pinned<Statement> | null {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const import_ = hir.imports[i];
    // `import "mod"`: "possibly needed for side effects? (global interface patches, module augmentations, etc)"
    if (import_.clauseStart === import_.clauseEnd) {
      // `rewriteModuleSpecifier`
      this.resultHasExternalModuleIndicator = true;
      const specifier = pinned(this.moduleSpecifierText(s, import_.spec));
      const buffer = pinned(this.resolutionModeOverrideText(s, import_.mode));
      const buffer2 = pinned(concat(specifier.bytes(), buffer.bytes(), letters(";")));
      const text = pinned(concat(letters("import "), buffer2.bytes()));
      return this.updateImport(StatementKind.Import, s, text);
    }
    const bindings = pinned(new Vec<Pinned<Buf>>());
    if (atomIsSome(import_.default_) && isDeclarationVisible(this.c, file, { kind: DeclKind.ImportDefault, value: i }))
      bindings.push(Buf.of(this.withName(import_.default_)));
    if (atomIsSome(import_.namespace)) {
      if (isDeclarationVisible(this.c, file, { kind: DeclKind.ImportNamespace, value: i })) {
        bindings.push(concat(letters("* as "), this.withName(import_.namespace)));
      }
    } else {
      const named = pinned(new Vec<Bytes>());
      const from = import_.named.start;
      const end = (import_.named.start + import_.named.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const spec = importSpecIdFrom(i2);
        if (isDeclarationVisible(this.c, file, { kind: DeclKind.ImportSpec, value: spec }))
          named.push(cut(cowDeref_U8s(hir.text), hir.importSpecs[spec].start, hir.importSpecs[spec].end));
      }
      if (named.length !== 0) {
        const bindings2 = pinned(new Buf());
        let isFirst = true;
        for (const item of named.all()) {
          if (!isFirst) bindings2.addShort(0x202cn, 2);
          isFirst = false;
          bindings2.add(item);
        }
        bindings.push(concat(letters("{ "), bindings2.bytes(), letters(" }")));
      }
    }
    if (bindings.length === 0) {
      // "Augmentation of export depends on import", for `NamedImports`.
      if (
        atomIsSome(import_.namespace) ||
        (import_.named.isEmpty() && atomIsSome(import_.default_)) ||
        !isImportRequiredByAugmentation(this.c, file, i)
      )
        return null;
      const isolatedDeclarations = this.tracker.isolatedDeclarations;
      if (isolatedDeclarations !== null) isoTransformImport(this.c, isolatedDeclarations, s);
      this.resultHasExternalModuleIndicator = true;
      const specifier = pinned(this.moduleSpecifierText(s, import_.spec));
      const buffer = pinned(this.resolutionModeOverrideText(s, import_.mode));
      const buffer2 = pinned(concat(specifier.bytes(), buffer.bytes(), letters(";")));
      const text = pinned(concat(letters("import "), buffer2.bytes()));
      return this.updateImport(StatementKind.Import, s, text);
    }
    const typeOnly = import_.typeOnly ? letters("type ") : NOTHING;
    const bindings2 = pinned(new Buf());
    let isFirst = true;
    for (const binding of bindings.all()) {
      if (!isFirst) bindings2.addShort(0x202cn, 2);
      isFirst = false;
      bindings2.add(binding.bytes());
    }
    this.resultHasExternalModuleIndicator = true;
    const specifier = pinned(this.moduleSpecifierText(s, import_.spec));
    const buffer = pinned(this.resolutionModeOverrideText(s, import_.mode));
    const buffer2 = pinned(concat(specifier.bytes(), buffer.bytes(), letters(";")));
    const text = pinned(concat(letters("import "), typeOnly, bindings2.bytes(), letters(" from "), buffer2.bytes()));
    return this.updateImport(StatementKind.Import, s, text);
  }

  /** Makes `scope` the scope that names are resolved from. */
  enter(this: Pinned<DeclarationEmit>, scope: ScopeId): void {
    "use inline";
    if (scopeIdIsSome(scope)) this.enclosing = Enclosing.atScope(this.tracker.currentSourceFile, scope);
  }

  /** `transformTopLevelDeclaration`. Returns `null` if nothing is emitted for the statement. */
  transformTopLevelDeclaration(this: Pinned<DeclarationEmit>, s: StmtId): Pinned<Records<Statement>> | null {
    this.tracker.lateMarkedStatements.retain(given => given !== s);
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    if (shouldStripInternal(this.c, this.tracker.currentSourceFile, hir.stmts[s].loc.pos)) return null;
    const kind = hir.stmts[s].kind;
    let decl: Decl | null;
    switch (kind.kind) {
      case StmtKindTag.ImportEquals:
      case StmtKindTag.Import: {
        const stmtKind = kind as StmtKind;
        let emitted: Pinned<Statement>;
        if (stmtKind.kind === StmtKindTag.ImportEquals) {
          const transformImportEquals = this.transformImportEquals(stmtKind.value, s);
          if (transformImportEquals === null) return null;
          emitted = transformImportEquals;
        } else if (stmtKind.kind === StmtKindTag.Import) {
          const transformImportDeclaration = this.transformImportDeclaration(stmtKind.value, s);
          if (transformImportDeclaration === null) return null;
          emitted = transformImportDeclaration;
        } else {
          return null;
        }
        emitted.comments.become(this.leadingComments(hir.stmts[s].loc.pos));
        emitted.text.become(this.withComments([null, hir.stmts[s].loc.end], emitted.text.bytes()));
        return recordsOver<Statement>(recordsOf([emitted]));
      }
      case StmtKindTag.Fn:
        decl = { kind: DeclKind.Fn, value: kind.value };
        break;
      case StmtKindTag.Class:
        decl = { kind: DeclKind.Class, value: kind.value };
        break;
      case StmtKindTag.Interface:
        decl = { kind: DeclKind.Interface, value: kind.value };
        break;
      case StmtKindTag.TypeAlias:
        decl = { kind: DeclKind.Alias, value: kind.value };
        break;
      case StmtKindTag.Enum:
        decl = { kind: DeclKind.Enum, value: kind.value };
        break;
      case StmtKindTag.Module:
        decl = { kind: DeclKind.Module, value: kind.value };
        break;
      case StmtKindTag.Var:
        decl = null;
        break;
      default:
        return null;
    }
    const file = this.tracker.currentSourceFile;
    if (decl !== null) {
      const decl2 = decl as Decl;
      if (!isDeclarationVisible(this.c, file, decl2)) return null;
    }
    const stmtKind = kind as StmtKind;
    if (stmtKind.kind === StmtKindTag.Fn) {
      if (this.isImplementationOfOverload(stmtKind.value)) return null;
    }
    const host = this.expandoHosts.lookUp(s);
    if (host !== undefined) {
      const host2 = pinned(recordsOver(recordsMade(host.length, i => pinned(host.room[i].clone()))));
      return this.createFullExpandoBlock(s, host2);
    }
    const saved = this.enclosing;
    const saved2 = this.tracker.getSymbolAccessibilityDiagnostic;
    const savedErrorNameNode = this.tracker.errorNameNode;
    const savedNeedsDeclare = this.needsDeclare;
    const modified = newModifiedNode(bound.parentOfStmt(s).kind === ParentKind.File);
    const stmtKind2 = kind as StmtKind;
    let emitted: Pinned<Records<Statement>> | null;
    switch (stmtKind2.kind) {
      case StmtKindTag.TypeAlias: {
        const a = stmtKind2.value;
        this.enter(bound.aliasScope[a]);
        this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: hir.node<StmtId>(s, stmtIdToNode) } as Context;
        this.needsDeclare = false;
        const container = bound.parentOfStmt(s);
        const modifierNodes = fileInStmtModifiers(hir, s);
        const modifiers = pinned(this.ensureModifiersOfStatement(modifierNodes, hir.aliases[a].flags, container, modified));
        const typeParameters = pinned(this.visitTypeParameters(hir.aliases[a].typeParams));
        this.visitType(hir.aliases[a].ty, true);
        const ty = pinned(this.textOf({ kind: ReusedNodeKind.Type, value: hir.aliases[a].ty }));
        const name = this.withName(hir.aliases[a].name);
        const x = (hir.aliases[a].flags & FLAGS_REPARSED) !== 0;
        emitted = recordsOver(
          recordsOf([
            new Statement(
              x ? StatementKind.JsTypeAlias : StatementKind.Other,
              /* comments */ new Buf(),
              modifiers.moved(),
              /* text */ concat(letters("type "), name, typeParameters.bytes(), letters(" = "), ty.bytes(), letters(";")),
            ),
          ]),
        );
        break;
      }
      case StmtKindTag.Interface: {
        const i = stmtKind2.value;
        this.enter(bound.interfaceScope[i]);
        const modified2: ModifiedNode =
          modified.kind === ModifiedNodeKind.InFile
            ? { kind: ModifiedNodeKind.InFile, isAlwaysType: true }
            : { kind: ModifiedNodeKind.Nested };
        const modifiers = pinned(this.ensureModifiers(fileInStmtModifiers(hir, s), modified2));
        const typeParameters = pinned(this.visitTypeParameters(hir.interfaces[i].typeParams));
        const extends_ = pinned(new Vec<Pinned<Buf>>());
        const range = hir.interfaces[i].extends_.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i2 = from; i2 < to; i2++) {
          const node = typeNodeIdFrom(all[i2]);
          this.visitHeritageType(node);
          // `transformHeritageClause`
          if (hir.types[node].kind.kind === TypeNodeKindTag.Ref) extends_.push(this.textOf({ kind: ReusedNodeKind.Type, value: node }));
        }
        this.setIndent(this.indent + 1);
        const members = pinned(roomy<Pinned<Buf>>(hir.interfaces[i].members.len));
        const self = hir.interfaces[i].members;
        const fromStart = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i2 = fromStart; i2 < end; i2++) {
          const m = memberIdFrom(i2);
          const visitMember = this.visitMember(m);
          if (visitMember !== null) members.push(visitMember);
        }
        this.setIndent(this.indent - 1);
        const text = pinned(concat(letters("interface "), this.withName(hir.interfaces[i].name), typeParameters.bytes()));
        if (extends_.length !== 0) {
          text.addText(" extends ");
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const item of extends_.all()) {
            if (!isFirst) buf.addShort(0x202cn, 2);
            isFirst = false;
            buf.add(item.bytes());
          }
          text.add(buf.bytes());
        }
        text.push(ch(" "));
        text.add(this.block(members.all()).bytes());
        emitted = recordsOver(recordsOf([new Statement(StatementKind.Other, /* comments */ new Buf(), modifiers.moved(), text.moved())]));
        break;
      }
      case StmtKindTag.Fn: {
        const f = stmtKind2.value;
        const isolatedDeclarations = this.tracker.isolatedDeclarations;
        if (isolatedDeclarations !== null) isoReportExpandos(this.c, isolatedDeclarations, hir.node<StmtId>(s, stmtIdToNode));
        this.enter(bound.fns[f].scope);
        this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: hir.node<StmtId>(s, stmtIdToNode) } as Context;
        const signature = pinned(this.transformSignature(f));
        if (this.expandoMembers.has(s)) {
          emitted = this.expandoHost(s, hir.fns[f].name, signature.bytes());
        } else {
          // A function isn't `IsImplicitlyExportedJSDocDeclaration`.
          const modifierNodes = fileInStmtModifiers(hir, s);
          const declared = hir.fns[f].flags;
          const modifiers = pinned(this.ensureModifiersOfStatement(modifierNodes, declared, { kind: ParentKind.None }, modified));
          const name = this.withName(hir.fns[f].name);
          emitted = recordsOver(
            recordsOf([
              new Statement(
                StatementKind.Other,
                /* comments */ new Buf(),
                modifiers.moved(),
                /* text */ concat(letters("function "), name, signature.bytes(), letters(";")),
              ),
            ]),
          );
        }
        break;
      }
      case StmtKindTag.Enum: {
        const e = stmtKind2.value;
        const isolatedDeclarations = this.tracker.isolatedDeclarations;
        if (isolatedDeclarations !== null) isoTransformEnum(this.c, isolatedDeclarations, e);
        const modifiers = pinned(this.ensureModifiers(fileInStmtModifiers(hir, s), modified));
        const text = pinned(this.transformEnumDeclaration(e));
        emitted = recordsOver(recordsOf([new Statement(StatementKind.Other, /* comments */ new Buf(), modifiers.moved(), text.moved())]));
        break;
      }
      case StmtKindTag.Module:
        emitted = recordsOver(recordsOf([this.transformModuleDeclaration(stmtKind2.value, s)]));
        break;
      case StmtKindTag.Class:
        emitted = this.transformClassDeclaration(stmtKind2.value, s);
        break;
      case StmtKindTag.Var: {
        const decls = stmtKind2.value;
        emitted = this.transformVariableStatement(decls, s);
        break;
      }
      default:
        emitted = new Records<Statement>();
    }
    this.enclosing = saved;
    this.tracker.getSymbolAccessibilityDiagnostic = saved2;
    this.tracker.errorNameNode = savedErrorNameNode;
    this.needsDeclare = savedNeedsDeclare;
    if (emitted === null) return null;
    const comments = pinned(this.leadingComments(hir.stmts[s].loc.pos));
    const stmtKind3 = kind as StmtKind;
    let preservesComments: Pinned<Statement> | null;
    if (stmtKind3.kind === StmtKindTag.Class) {
      const last = emitted.length - 1;
      preservesComments = emitted.length > 0 ? emitted.room[last] : null;
    } else {
      preservesComments = emitted.length > 0 ? emitted.room[0] : null;
    }
    if (preservesComments !== null) {
      preservesComments.comments.become(comments);
      preservesComments.text.become(this.withComments([null, hir.stmts[s].loc.end], preservesComments.text.bytes()));
    }
    return this.createFullExpandoBlock(s, emitted);
  }

  /** `transformExpandoHost` for a function: the function `name` with `signature`, replacing the statement `s`. */
  expandoHost(this: Pinned<DeclarationEmit>, s: StmtId, name: SemaAtom, signature: Bytes): Records<Statement> {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const parentIsFile = bound.parentOfStmt(s).kind === ParentKind.File;
    const modified = newModifiedNode(parentIsFile);
    const saved = this.needsDeclare;
    this.needsDeclare = true;
    let modifiers: Pinned<Vec<Flags>> = this.ensureModifiers(fileInStmtModifiers(hir, s), modified);
    this.needsDeclare = saved;
    const isDefaultExport = modifiers.all().includes(FLAGS_DEFAULT);
    if (isDefaultExport) modifiers = vecOf([FLAGS_AMBIENT]);
    const name2 = this.withName(name);
    const host = pinned(
      recordsOver(
        recordsOf<Statement>([
          new Statement(
            StatementKind.Other,
            /* comments */ new Buf(),
            modifiers.moved(),
            /* text */ concat(letters("function "), name2, signature, letters(";")),
          ),
        ]),
      ),
    );
    if (isDefaultExport) {
      this.resultHasExternalModuleIndicator ||= parentIsFile;
      this.resultHasScopeMarker = true;
      const text = pinned(concat(letters("export default "), name2, letters(";")));
      host.push(Statement.new(StatementKind.ExportAssignment, text));
    }
    return host.moved();
  }

  /**
   * `createFullExpandoBlock`: `host`, which is emitted for the statement `s`, and a namespace with its assigned
   * properties.
   */
  createFullExpandoBlock(this: Pinned<DeclarationEmit>, s: StmtId, host: Pinned<Records<Statement>>): Records<Statement> {
    const value = this.expandoMembers.lookUp(s);
    const statements: Pinned<Records<Statement>> | null =
      value !== undefined ? recordsOver(recordsMade(value.length, i => pinned(value.room[i].clone()))) : null;
    if (statements === null) return host.moved();
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const kind = hir.stmts[s].kind;
    let name: SemaAtom;
    switch (kind.kind) {
      case StmtKindTag.Fn: {
        const f = kind.value;
        name = hir.fns[f].name;
        break;
      }
      case StmtKindTag.Class: {
        const c = kind.value;
        name = hir.classes[c].name;
        break;
      }
      case StmtKindTag.Enum: {
        const e = kind.value;
        const list = hir.enums;
        name = (list !== null ? list.all() : [])[e].name;
        break;
      }
      case StmtKindTag.Module: {
        const m = kind.value;
        const list = hir.modules;
        const moduleName = (list !== null ? list.all() : [])[m].name;
        if (moduleName.kind === ModuleNameKind.Ident) name = moduleName.value;
        else name = ATOM_NONE;
        break;
      }
      case StmtKindTag.Var: {
        const decls = kind.value;
        const fromStart = decls.start;
        const end = (decls.start + decls.len) >>> 0;
        const patKind = fromStart < end ? hir.pats[hir.varDecls[varDeclIdFrom(fromStart)].pat].kind : null;
        if (patKind !== null && patKind.kind === PatKindTag.Ident) name = patKind.value;
        else name = ATOM_NONE;
        break;
      }
      default:
        name = ATOM_NONE;
    }
    if (!(host.length > 0 && atomIsSome(name))) return host.moved();
    const first = host.room[0];
    const modifiers = pinned(first.modifiers.clone());
    host.push(this.namespaceDeclaration(modifiers, this.withName(name), statements.all()));
    return host.moved();
  }

  /** `namespace name { members }`. The members are emitted one level deeper. */
  namespaceDeclaration(
    this: Pinned<DeclarationEmit>,
    modifiers: Pinned<Vec<Flags>>,
    name: Bytes,
    members: Lasting<Statement[]>,
  ): Statement {
    this.setIndent(this.indent + 1);
    const body = pinned(this.statementsText(members));
    this.setIndent(this.indent - 1);
    const head = pinned(concat(letters("namespace "), name, letters(" {\n")));
    const buffer = pinned(this.indentation());
    return new Statement(
      StatementKind.Other,
      /* comments */ new Buf(),
      modifiers.moved(),
      /* text */ concat(head.bytes(), body.bytes(), buffer.bytes(), letters("}")),
    );
  }

  /** `transformEnumDeclaration`, starting at the keyword. */
  transformEnumDeclaration(this: Pinned<DeclarationEmit>, e: EnumId): Buf {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const list = hir.enums;
    const members: Pinned<Records<Element>> = roomyRecords<Element>((list !== null ? list.all() : [])[e].members.len);
    const enums = hir.enums;
    const self = (enums !== null ? enums.all() : [])[e].members;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const m = enumMemberIdFrom(i);
      if (!this.getWrites() || shouldStripInternal(this.c, file, (hir.enumMembers !== null ? hir.enumMembers.all() : [])[m].loc.pos))
        continue;
      const member = pinned(
        this.textOf({ kind: ReusedNodeKind.PropertyName, value: hir.withName(hir.node<EnumMemberId>(m, enumMemberIdToNode)) }),
      );
      // "Rewrite enum values to their constants, if available"
      const memberValue = enumMemberValue(this.c, file, m);
      if (memberValue !== null && memberValue.kind === EnumValueKind.Number) {
        const bits = memberValue.value;
        const value = floatOf(bits);
        let sign: Bytes;
        let size: number;
        if (value < 0) {
          sign = letters("-");
          size = -value;
        } else {
          sign = NOTHING;
          size = value;
        }
        const size2 = pinned(numberToString(size));
        member.add(concat(letters(" = "), sign, size2.bytes()).bytes());
      } else if (memberValue !== null && memberValue.kind === EnumValueKind.String) {
        const value = memberValue.value;
        member.addShort(0x203d20n, 3);
        member.add(quoted(this.withName(value), ch('"'), true).bytes());
      }
      const list = hir.enumMembers;
      const x = (list !== null ? list.all() : [])[m].loc.pos;
      const enumMembers = hir.enumMembers;
      members.push(new Element([x, (enumMembers !== null ? enumMembers.all() : [])[m].loc.end], member.moved()));
    }
    const list2 = hir.enums;
    const name = this.withName((list2 !== null ? list2.all() : [])[e].name);
    const members2 = pinned(this.listText(members, LIST_FORMAT_MULTI_LINE));
    const buffer = pinned(this.indentation());
    return concat(letters("enum "), name, letters(" {"), members2.bytes(), buffer.bytes(), letters("}"));
  }

  /** `transformModuleDeclaration` */
  transformModuleDeclaration(this: Pinned<DeclarationEmit>, m: ModuleId, s: StmtId): Statement {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const list = hir.modules;
    const module = (list !== null ? list.all() : [])[m];
    const moduleScope = bound.moduleScope;
    this.enter((moduleScope !== null ? moduleScope.all() : [])[m]);
    const container = bound.parentOfStmt(s);
    const modified = newModifiedNode(container.kind === ParentKind.File);
    const modifierNodes = fileInStmtModifiers(hir, s);
    const modifiers = pinned(this.ensureModifiersOfStatement(modifierNodes, module.flags, container, modified));
    this.needsDeclare = false;
    const isNested = container.kind === ParentKind.Module && nestedModuleDeclaration(hir, container.value) === s;
    const name = module.name;
    let kind: StatementKind;
    let head: Pinned<Buf>;
    switch (name.kind) {
      case ModuleNameKind.Global:
        // `IsAmbientModule`, which includes `IsGlobalScopeAugmentation`.
        kind = StatementKind.AmbientModule;
        head = Buf.ofText("global");
        break;
      case ModuleNameKind.String: {
        const name2 = name.value;
        const all = cowDeref_U8s(hir.text);
        const at = module.namePos;
        const sourceQuote = at < all.length ? all[at] : null;
        const quote = sourceQuote !== null && sourceQuote === ch("'") ? sourceQuote : ch('"');
        const name3 = pinned(quoted(this.withName(name2), quote, false));
        kind = StatementKind.AmbientModule;
        head = concat(letters("module "), name3.bytes());
        break;
      }
      case ModuleNameKind.Ident: {
        const name2 = name.value;
        if (isNested) {
          // `emitNestedModuleName`: it follows its parent's name.
          kind = StatementKind.Other;
          head = Buf.of(this.withName(name2));
          break;
        }
        const name3 = name.value;
        kind = StatementKind.Other;
        head = concat(letters("namespace "), this.withName(name3));
        break;
      }
    }
    // "eagerly transform nested namespaces (the nesting doesn't need any elision or painting done)"
    const inner = nestedModuleDeclaration(hir, m);
    if (inner !== null) {
      this.visitStatement(inner);
      const i = this.emittedStatements.find(inner);
      const statements = i !== null ? pinned(this.emittedStatements.rows.remove_2(i)) : null;
      const body = statements ?? pinned(new Records<Statement>());
      let text: Pinned<Buf>;
      if (body.length > 0) {
        const body2 = body.room[0];
        text = concat(head.bytes(), letters("."), body2.text.bytes());
      } else {
        text = concat(head.bytes(), letters(";"));
      }
      return new Statement(kind, /* comments */ new Buf(), modifiers.moved(), text.moved());
    }
    const saved = this.needsScopeFixMarker;
    const savedResultHasScopeMarker = this.resultHasScopeMarker;
    this.needsScopeFixMarker = false;
    this.resultHasScopeMarker = false;
    this.setIndent(this.indent + 1);
    const visited = pinned(roomy<Visited>(module.body.len));
    const range = module.body.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const inner = stmtIdFrom(all[i]);
      visited.push(this.visitStatement(inner));
    }
    const statements = pinned(this.transformLatePaintedStatements(visited, false));
    // "If it was `declare`'d everything is implicitly exported already, ignore late printed "privates""
    if ((module.flags & FLAGS_AMBIENT) !== 0) this.needsScopeFixMarker = false;
    if (module.name.kind !== ModuleNameKind.Global && !this.resultHasScopeMarker && !statements.all().some(x => x.isScopeMarker())) {
      if (this.needsScopeFixMarker) {
        statements.push(Statement.emptyExports());
      } else {
        // `stripExportModifiers`
        for (const statement of statements.all()) {
          const kind = statement.kind;
          if (
            !(kind === StatementKind.ImportEquals || kind === StatementKind.JsTypeAlias) &&
            !statement.modifiers.all().includes(FLAGS_DEFAULT)
          )
            statement.modifiers.retain(given => given !== FLAGS_EXPORT);
        }
      }
    }
    const body = pinned(this.statementsText(statements.all()));
    this.setIndent(this.indent - 1);
    this.needsScopeFixMarker = saved;
    this.resultHasScopeMarker = savedResultHasScopeMarker;
    let text: Pinned<Buf>;
    if (!module.hasBody) {
      text = concat(head.bytes(), letters(";"));
    } else {
      let holds = statements.length === 0;
      if (holds) {
        // `rangeEndIsOnSameLineAsRangeStart` for the block, which starts after the name and ends the declaration.
        const afterName = endOfNameAt(this.c, this.tracker.currentSourceFile, module.namePos);
        const open = skipTriviaFrom(this.c, this.tracker.currentSourceFile, afterName);
        holds = positionsAreOnSameLine(cowDeref_U8s(hir.text), hir.stmts[s].loc.end, open);
      }
      if (holds) {
        // `isEmptyBlock`: `LFSingleLineBlockStatements`
        text = concat(head.bytes(), letters(" { }"));
      } else {
        const buffer = pinned(this.indentation());
        text = concat(head.bytes(), letters(" {\n"), body.bytes(), buffer.bytes(), letters("}"));
      }
    }
    return new Statement(kind, /* comments */ new Buf(), modifiers.moved(), text.moved());
  }

  /** `transformImportEqualsDeclaration` */
  transformImportEquals(this: Pinned<DeclarationEmit>, i: ImportEqualsId, s: StmtId): Pinned<Statement> | null {
    const file = this.tracker.currentSourceFile;
    if (!isDeclarationVisible(this.c, file, { kind: DeclKind.ImportEquals, value: i })) return null;
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const list = hir.importEquals;
    const importEqualsTarget = (list !== null ? list.all() : [])[i].target;
    if (importEqualsTarget.kind === ImportEqualsTargetKind.Entity) {
      const names = importEqualsTarget.value;
      if (!names.isEmpty()) {
        const saved = this.tracker.getSymbolAccessibilityDiagnostic;
        this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: hir.node<StmtId>(s, stmtIdToNode) } as Context;
        // The name comes after the `=`.
        const list = hir.importEquals;
        const afterName = endOfNameAt(this.c, this.tracker.currentSourceFile, (list !== null ? list.all() : [])[i].namePos);
        const equals = skipTriviaFrom(this.c, this.tracker.currentSourceFile, afterName);
        const start = skipTriviaFrom(this.c, this.tracker.currentSourceFile, (equals + 1) >>> 0);
        this.checkEntityNameVisibility(hir.names[names.at(0)].text, start, Meaning.Namespace);
        this.tracker.getSymbolAccessibilityDiagnostic = saved;
      }
    }
    const importEquals = hir.importEquals;
    const importEqualsTarget2 = (importEquals !== null ? importEquals.all() : [])[i].target;
    let target: Pinned<Buf>;
    if (importEqualsTarget2.kind === ImportEqualsTargetKind.Require) {
      const spec = importEqualsTarget2.value;
      // `rewriteModuleSpecifier`
      this.resultHasExternalModuleIndicator = true;
      const buffer = pinned(this.moduleSpecifierText(s, spec));
      target = concat(letters("require("), buffer.bytes(), letters(")"));
    } else {
      const names = importEqualsTarget2.value;
      const from = names.start;
      const end = (names.start + names.len) >>> 0;
      const names2 = pinned(new Vec<Bytes>());
      names2.reserve(Math.max(end - from, 0));
      for (let i2 = from; i2 < end; i2++) names2.push(this.withName(hir.names[nameIdFrom(i2)].text));
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of names2.all()) {
        if (!isFirst) buf.push(ch("."));
        isFirst = false;
        buf.add(item);
      }
      target = buf;
    }
    const list2 = hir.importEquals;
    const typeOnly =
      ((list2 !== null ? list2.all() : [])[i].flags & FLAGS_TYPE_ONLY) >>> 0 === FLAGS_TYPE_ONLY ? letters("type ") : NOTHING;
    const list3 = hir.importEquals;
    const name = this.withName((list3 !== null ? list3.all() : [])[i].name);
    const text = pinned(concat(letters("import "), typeOnly, name, letters(" = "), target.bytes(), letters(";")));
    return this.updateImport(StatementKind.ImportEquals, s, text);
  }

  /** `getBindingNameVisible` */
  isBindingNameVisible(this: Pinned<DeclarationEmit>, pat: PatId): boolean {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return false;
      case PatKindTag.Ident:
        return isDeclarationVisible(this.c, file, { kind: DeclKind.Var, value: pat });
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        return anyFrom(from, end, i => {
          const p = patPropIdFrom(i);
          return this.isBindingNameVisible(hir.patProps[p].value);
        });
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        return anyFrom(from, end, i => {
          const e = patElemIdFrom(i);
          return this.isBindingNameVisible(hir.patElems[e].pat);
        });
      }
    }
  }

  /** `transformVariableStatement` */
  transformVariableStatement(this: Pinned<DeclarationEmit>, decls: Span<VarDeclId>, s: StmtId): Pinned<Records<Statement>> | null {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const from = decls.start;
    const end = (decls.start + decls.len) >>> 0;
    if (
      !anyFrom(from, end, i => {
        const d = varDeclIdFrom(i);
        return this.isBindingNameVisible(hir.varDecls[d].pat);
      })
    ) {
      return null;
    }
    const declarations = pinned(new Records<Element>());
    const extraImports = pinned(new Records<Statement>());
    const parentOfStmt = bound.parentOfStmt(s);
    const scope =
      parentOfStmt.kind === ParentKind.File
        ? 0
        : parentOfStmt.kind === ParentKind.Module
          ? (bound.moduleScope !== null ? bound.moduleScope.all() : [])[parentOfStmt.value]
          : this.enclosing.scope;
    const isCommonjs = bound.commonjsIndicator !== null;
    const fromStart = decls.start;
    const end2 = (decls.start + decls.len) >>> 0;
    for (let i = fromStart; i < end2; i++) {
      const d = varDeclIdFrom(i);
      const pat = hir.varDecls[d].pat;
      if (shouldStripInternal(this.c, this.tracker.currentSourceFile, hir.varDecls[d].loc.pos)) continue;
      // `IsVariableDeclarationInitializedToRequire`
      const isRequire =
        isCommonjs && hir.isJs && exprIdIsSome(hir.varDecls[d].init) && requiredSpecifier(hir, hir.varDecls[d].init) !== null;
      if (isRequire) {
        const transformCjsRequireVariableDeclaration = this.transformCjsRequireVariableDeclaration(d);
        if (transformCjsRequireVariableDeclaration !== null) extraImports.push(transformCjsRequireVariableDeclaration);
        continue;
      }
      if (!this.isBindingNameVisible(pat)) continue;
      const saved = this.enclosing;
      const saved2 = this.tracker.getSymbolAccessibilityDiagnostic;
      const savedErrorNameNode = this.tracker.errorNameNode;
      const savedSuppressesNewContexts = this.suppressesNewContexts;
      const base = Enclosing.atScope(this.tracker.currentSourceFile, scope);
      this.enclosing = new Enclosing(base.file, base.scope, /* variable */ d, base.fakeScope);
      if (!this.suppressesNewContexts) {
        this.tracker.getSymbolAccessibilityDiagnostic = {
          kind: ContextKind.ForNode,
          value: hir.node<VarDeclId>(d, varDeclIdToNode),
        } as Context;
      }
      const kind = hir.pats[pat].kind;
      if (kind.kind === PatKindTag.Ident) {
        const name = kind.value;
        this.suppressesNewContexts = true;
        const ensured = this.ensureType(hir.node<VarDeclId>(d, varDeclIdToNode), false);
        const loc = hir.varDecls[d].loc;
        const range: [usize, usize] | null = loc.end !== 0 ? [loc.pos, loc.end] : null;
        const withName = this.withName(name);
        const buffer = pinned(ensuredText(ensured));
        declarations.push(new Element(range, concat(withName, buffer.bytes())));
      } else {
        const names = pinned(this.recreateBindingPattern(pat, true));
        for (const name of names.all()) declarations.push(new Element(null, name.moved()));
      }
      this.enclosing = saved;
      this.tracker.getSymbolAccessibilityDiagnostic = saved2;
      this.tracker.errorNameNode = savedErrorNameNode;
      this.suppressesNewContexts = savedSuppressesNewContexts;
    }
    if (declarations.length === 0) return extraImports.length !== 0 ? extraImports : null;
    // `End()` of the declaration list, which emits the comments after its last declaration unless the statement
    // ends there too.
    const modified = newModifiedNode(bound.parentOfStmt(s).kind === ParentKind.File);
    const declsFrom = decls.start;
    const end3 = (decls.start + decls.len) >>> 0;
    let found: u32 | null = null;
    for (let i = declsFrom; i < end3; i++) {
      found = varDeclIdFrom(i);
      break;
    }
    const keyword =
      (found !== null && hir.varDecls[found].kind === VarKind.Var) || found === null
        ? letters("var ")
        : found !== null && hir.varDecls[found].kind === VarKind.Let
          ? letters("let ")
          : letters("const ");
    const from2 = decls.start;
    const end4 = (decls.start + decls.len) >>> 0;
    const listEnd = from2 < end4 ? hir.varDecls[varDeclIdFrom(end4 - 1 - 0)].loc.end : 0;
    const declarations2 = pinned(this.listTextIn(declarations, LIST_FORMAT_SINGLE_LINE, listEnd));
    let list: Pinned<Buf> = concat(keyword, declarations2.bytes());
    if (listEnd !== hir.stmts[s].loc.end) list = this.withComments([null, listEnd], list.bytes());
    extraImports.push(
      new Statement(
        StatementKind.Other,
        /* comments */ new Buf(),
        this.ensureModifiers(fileInStmtModifiers(hir, s), modified),
        /* text */ concat(list.bytes(), letters(";")),
      ),
    );
    return extraImports;
  }

  /**
   * `recreateBindingPattern`, and `walkBindingPattern`, which doesn't check visibility. Returns each name with its
   * type.
   */
  recreateBindingPattern(this: Pinned<DeclarationEmit>, pat: PatId, onlyVisible: boolean): Vec<Pinned<Buf>> {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const kind = hir.pats[pat].kind;
    let elements: Pinned<Vec<PatId>>;
    if (kind.kind === PatKindTag.Object) {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      const all = pinned(new Vec<u32>());
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(hir.patProps[patPropIdFrom(i)].value);
      elements = all;
    } else if (kind.kind === PatKindTag.Array) {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      const all = pinned(new Vec<u32>());
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(hir.patElems[patElemIdFrom(i)].pat);
      elements = all;
    } else {
      return new Vec<Pinned<Buf>>();
    }
    const names = pinned(roomy<Pinned<Buf>>(elements.length));
    for (const element of elements.all()) {
      if (onlyVisible && !this.isBindingNameVisible(element)) continue;
      const kind = hir.pats[element].kind;
      if (kind.kind !== PatKindTag.Missing) {
        if (kind.kind === PatKindTag.Ident) {
          const name = kind.value;
          const ensured = this.ensureType(hir.parent(hir.node<PatId>(element, patIdToNode)), false);
          // The declaration is synthesized, but its name is the node from the file.
          const pos = endOfTokenBefore(this.c, this.tracker.currentSourceFile, hir.pats[element].pos);
          const name2 = pinned(this.withComments([pos, hir.pats[element].end], this.withName(name)));
          const buffer = pinned(ensuredText(ensured));
          names.push(concat(name2.bytes(), buffer.bytes()));
        } else {
          const room = pinned(this.recreateBindingPattern(element, onlyVisible));
          names.add(room.all());
          room.length = 0;
        }
      }
    }
    return names.moved();
  }

  /** `transformClassDeclaration` */
  transformClassDeclaration(this: Pinned<DeclarationEmit>, c: ClassId, s: StmtId): Records<Statement> {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const class_ = pinned(hir.classes[c].copy());
    this.enter(bound.classScope[c]);
    this.tracker.errorNameNode = hir.withName(hir.node<StmtId>(s, stmtIdToNode));
    this.tracker.fallbackStack.push(hir.node<StmtId>(s, stmtIdToNode));
    const modified = newModifiedNode(bound.parentOfStmt(s).kind === ParentKind.File);
    const modifiers = pinned(this.ensureModifiers(fileInStmtModifiers(hir, s), modified));
    const typeParameters = pinned(this.visitTypeParameters(class_.typeParams));
    const members = pinned(this.buildClassMembers(c));
    const [base, heritage] = this.visitClassHeritage(c);
    if (this.tracker.fallbackStack.length > 0) this.tracker.fallbackStack.pop();
    const name2 = this.withName(class_.name);
    const name = name2.length === 0 ? pinned(new Buf()) : pinned(concat(letters(" "), name2));
    const head = pinned(concat(letters("class"), name.bytes(), typeParameters.bytes(), heritage.bytes(), letters(" ")));
    const buffer = pinned(this.block(members.all()));
    const class2 = pinned(
      new Statement(StatementKind.Other, /* comments */ new Buf(), modifiers.moved(), /* text */ concat(head.bytes(), buffer.bytes())),
    );
    const all: Lasting<Pinned<Statement>[]> = base !== null ? [base] : [];
    const records = recordsOf([class2]);
    const records2 = pinned(new Records<Statement>());
    for (const item of all) records2.push(item);
    for (const record of records) records2.push(record);
    return records2.moved();
  }

  /** `transformClassExpressionToDeclaration` */
  transformClassExpression(this: Pinned<DeclarationEmit>, c: ClassId, name: Bytes, modifiers: Pinned<Vec<Flags>>): Statement {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const class_ = pinned(hir.classes[c].copy());
    const { enclosing: saved, inClassExpression: saved2 } = this;
    this.enter(bound.classScope[c]);
    this.inClassExpression = true;
    const members = pinned(this.buildClassMembers(c));
    const typeParameters = pinned(this.visitTypeParameters(class_.typeParams));
    const heritage = this.visitClassHeritage(c)[1];
    this.enclosing = saved;
    this.inClassExpression = saved2;
    const head = pinned(concat(letters("class "), name, typeParameters.bytes(), heritage.bytes(), letters(" ")));
    const buffer = pinned(this.block(members.all()));
    return new Statement(StatementKind.Other, /* comments */ new Buf(), modifiers.moved(), /* text */ concat(head.bytes(), buffer.bytes()));
  }

  /** `buildClassMembers`: each member, as emitted one indentation level deeper. */
  buildClassMembers(this: Pinned<DeclarationEmit>, c: ClassId): Vec<Pinned<Buf>> {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const members = hir.classes[c].members;
    this.setIndent(this.indent + 1);
    const parameterProperties = pinned(new Vec<Pinned<Buf>>());
    // `GetFirstConstructorWithBody`
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    let constructor_: u32 | null = null;
    for (let i = from; i < end; i++) {
      const m = memberIdFrom(i);
      if (
        hir.members[m].kind === MemberKind.Constructor &&
        fnIdIsSome(hir.members[m].func) &&
        hir.fns[hir.members[m].func].body.kind !== FnBodyKind.None
      ) {
        constructor_ = m;
        break;
      }
    }
    if (constructor_ !== null) {
      const saved = this.tracker.getSymbolAccessibilityDiagnostic;
      let previousSibling: ParamId | null = null;
      const self = hir.fns[hir.members[constructor_].func].params;
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      for (let i = fromStart; i < end; i++) {
        const p = paramIdFrom(i);
        const previousSibling2 = previousSibling;
        previousSibling = p as u32 | null;
        if (
          (hir.params[p].flags & FLAGS_PARAMETER_PROPERTY) === 0 ||
          shouldStripInternalParameter(this.c, this.tracker.currentSourceFile, p, previousSibling2)
        )
          continue;
        this.tracker.getSymbolAccessibilityDiagnostic = {
          kind: ContextKind.ForNode,
          value: hir.node<ParamId>(p, paramIdToNode),
        } as Context;
        const modifiers = pinned(this.ensureModifiers(fileInParamModifiers(hir, p), { kind: ModifiedNodeKind.Nested }));
        // `preserveJsDoc`
        const comments = pinned(this.leadingComments(hir.params[p].loc.pos));
        const modifiers2 = pinned(new Buf());
        const bufs: Lasting<Pinned<Buf>[]> = [comments, modifiersText(modifiers.all())];
        for (const buf of bufs) modifiers2.add(buf.bytes());
        const kind = hir.pats[hir.params[p].pat].kind;
        if (kind.kind === PatKindTag.Ident) {
          const name = kind.value;
          const ensured = this.ensureType(hir.node<ParamId>(p, paramIdToNode), false);
          const question = (hir.params[p].flags & FLAGS_OPTIONAL) !== 0 ? letters("?") : NOTHING;
          const name2 = this.withName(name);
          const buffer = pinned(ensuredText(ensured));
          const property = pinned(concat(modifiers2.bytes(), name2, question, buffer.bytes(), letters(";")));
          parameterProperties.push(this.withComments([null, hir.params[p].loc.end], property.bytes()));
        } else {
          for (const name of this.recreateBindingPattern(hir.params[p].pat, false).all()) {
            parameterProperties.push(concat(modifiers2.bytes(), name.bytes(), letters(";")));
          }
        }
      }
      this.tracker.getSymbolAccessibilityDiagnostic = saved;
    }
    const memberTexts = pinned(new Vec<Pinned<Buf>>());
    // "When the class has at least one private identifier, create a unique constant identifier to retain the
    // nominal typing behavior"
    const fromStart = members.start;
    const end2 = (members.start + members.len) >>> 0;
    if (
      anyFrom(fromStart, end2, i => {
        const m = memberIdFrom(i);
        return hir.members[m].key.kind === PropKeyKind.Private;
      })
    ) {
      memberTexts.push(Buf.ofText("#private;"));
    }
    const room = pinned(this.createLateBoundIndexSignatures(c));
    memberTexts.add(room.all());
    room.length = 0;
    memberTexts.add(parameterProperties.all());
    parameterProperties.length = 0;
    const room2 = pinned(this.collectThisPropertyAssignments(c));
    memberTexts.add(room2.all());
    room2.length = 0;
    const membersFrom = members.start;
    const end3 = (members.start + members.len) >>> 0;
    for (let i = membersFrom; i < end3; i++) {
      const m = memberIdFrom(i);
      const visitMember = this.visitMember(m);
      if (visitMember !== null) memberTexts.push(visitMember);
    }
    this.setIndent(this.indent - 1);
    return memberTexts.moved();
  }

  /** `CreateLateBoundIndexSignatures` */
  createLateBoundIndexSignatures(this: Pinned<DeclarationEmit>, c: ClassId): Vec<Pinned<Buf>> {
    const file = this.tracker.currentSourceFile;
    const files = this.c.files;
    const class_ = classSym(this.c, file, c);
    const signatureTexts = pinned(new Vec<Pinned<Buf>>());
    const all: Lasting<boolean[]> = [true, false];
    for (const isStatic of all) {
      const holder = isStatic ? typeOfSymbol(this.c, class_) : declaredType(this.c, class_);
      const members = checkerMembers(this.c, holder);
      if (members === null) continue;
      const infos = structured(this.c, members).indexInfos();
      const mapper = members.mapper;
      for (const info of infos) {
        if (info.declaration !== null) continue;
        const components = indexComponents(this.c, info.components);
        // `anyBaseTypeIndexInfo`: "inherited, but looks like a late-bound signature because it has no
        // declarations"
        if (components.length === 0) continue;
        // `getIndexInfosOfIndexSymbol(instanceIndexSymbol, ..)`: only the class's own.
        if (!isStatic) {
          const found = components.every(item => {
            const x =
              item.kind === IndexComponentKind.Member &&
              item.first === file &&
              equalsMemberOwner(checkerBound(this.c, item.first).memberOwner[item.second], { kind: MemberOwnerKind.Class, value: c });
            return x;
          });
          if (!found) continue;
        }
        const modifiers =
          isStatic && info.readonly
            ? letters("static readonly ")
            : isStatic && !info.readonly
              ? letters("static ")
              : !isStatic && info.readonly
                ? letters("readonly ")
                : NOTHING;
        const names = pinned(roomy<[IndexComponent, u32, u32]>(components.length));
        for (const component of components) {
          const name = nameOfIndexComponent(this.c, component);
          if (name[1].kind === PropKeyKind.Computed) {
            const of = name[0];
            const name2 = getValueOfPropKey(name[1]);
            if (isTriviallySerializableComputedNameAt(this.c, of, name2, this.enclosing)) names.push([component, of, name2]);
          }
        }
        if (names.length === components.length) {
          const namesIndexComponents = names.all();
          for (const [component, of, name] of namesIndexComponents) {
            // `hasLateBindableName`: it's preserved as a property.
            if (memberName(this.c, of, { kind: PropKeyKind.Computed, value: name }) !== null) continue;
            const first = hirFirstIdentifier(checkerHir(this.c, of), name);
            const kind = checkerHir(this.c, of).exprs[first].kind;
            if (kind.kind === ExprKindTag.Ident) {
              const text = kind.value;
              const scope = enclosingScopeOfExpr(this.c, of, first);
              const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
              const symbol = files.resolveName(of, scope, text, meaning);
              if (symbol !== null) this.tracker.trackSymbol(this.c, symbol, this.enclosing, SYM_FLAGS_VALUE);
            }
            const ty = typeOfIndexComponent(this.c, component);
            const ty2 = pinned(
              typeToTypeNode(
                this.c,
                ty,
                this.enclosing,
                DECLARATION_EMIT_NODE_BUILDER_FLAGS,
                new SymbolTrackerImplAsSymbolTracker(this.tracker),
              ),
            );
            const name2 = pinned(this.textOf({ kind: ReusedNodeKind.EntityName, value: name }));
            // `c.QuestionToken()`
            const question =
              component.kind === IndexComponentKind.Member &&
              (checkerHir(this.c, component.first).members[component.second].flags & FLAGS_OPTIONAL) !== 0
                ? letters("?")
                : NOTHING;
            const name3 = pinned(concat(modifiers, letters("["), name2.bytes(), letters("]"), question));
            signatureTexts.push(concat(name3.bytes(), letters(": "), ty2.bytes(), letters(";")));
          }
          continue;
        }
        // `IndexInfoToIndexSignatureDeclaration`
        const ty = instantiate(this.c, info.value, mapper);
        const value = pinned(
          typeToTypeNode(
            this.c,
            ty,
            this.enclosing,
            DECLARATION_EMIT_NODE_BUILDER_FLAGS,
            new SymbolTrackerImplAsSymbolTracker(this.tracker),
          ),
        );
        const key = pinned(typeToTypeNode(this.c, info.key, this.enclosing, DECLARATION_EMIT_NODE_BUILDER_FLAGS, null));
        signatureTexts.push(concat(modifiers, letters("[x: "), key.bytes(), letters("]: "), value.bytes(), letters(";")));
      }
    }
    return signatureTexts.moved();
  }

  /**
   * The heritage clauses of a class, each preceded by a space. If a class declaration extends an expression that
   * isn't a name, the expression is emitted as a variable of its type, and the statement that declares the variable
   * is returned too.
   */
  visitClassHeritage(this: Pinned<DeclarationEmit>, c: ClassId): [Pinned<Statement> | null, Pinned<Buf>] {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const class_ = pinned(hir.classes[c].copy());
    const base = nodeWith(hir.node<ClassId>(c, classIdToNode), Part.Base);
    const heritage = pinned(new Buf());
    let variable: Pinned<Statement> | null = null;
    let heritage2 = heritage;
    if (exprIdIsSome(class_.extends_)) {
      if (isEntityNameExpression(hir, class_.extends_)) {
        const saved = this.tracker.getSymbolAccessibilityDiagnostic;
        if (!this.suppressesNewContexts) {
          this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: base } as Context;
        }
        const identifier = firstIdentifier(this.c, this.tracker.currentSourceFile, class_.extends_);
        if (identifier !== null) {
          const [first, start] = identifier;
          this.checkEntityNameVisibility(first, start, Meaning.ValueOfName);
        }
        const range = class_.extendsArgs.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = typeNodeIdFrom(all[i]);
          this.visitType(argument, false);
        }
        this.tracker.getSymbolAccessibilityDiagnostic = saved;
        const name = pinned(this.textOf({ kind: ReusedNodeKind.EntityName, value: class_.extends_ }));
        const arguments_ = pinned(this.typeArgumentsText(class_.extendsArgs));
        heritage2 = concat(letters(" extends "), name.bytes(), arguments_.bytes());
      } else {
        if (hir.exprs[class_.extends_].kind.kind === ExprKindTag.Null) {
          heritage2 = Buf.ofText(" extends null");
        } else if (hir.withKind(hir.node<ClassId>(c, classIdToNode)) === Kind.ClassDeclaration) {
          this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ExtendsClause, value: base } as Context;
          const file = this.tracker.currentSourceFile;
          const expression = hir.child(class_.extends_);
          this.tracker.reportInferenceFallback(this.c, file, expression);
          const oldName = atomIsSome(class_.name) ? this.withName(class_.name) : letters("default");
          const name = pinned(this.uniqueName(concat(oldName, letters("_base")).bytes()));
          const ty = pinned(this.createTypeOfExpression(class_.extends_));
          const range = class_.extendsArgs.range();
          const all = hir.ids;
          const [from, to] = range;
          for (let i = from; i < to; i++) {
            const argument = typeNodeIdFrom(all[i]);
            this.visitType(argument, false);
          }
          variable = new Statement(
            StatementKind.Other,
            /* comments */ new Buf(),
            /* modifiers */ this.needsDeclare ? vecOf<u32>([FLAGS_AMBIENT]) : new Vec<u32>(),
            /* text */ concat(letters("const "), name.bytes(), letters(": "), ty.bytes(), letters(";")),
          );
          const arguments_ = pinned(this.typeArgumentsText(class_.extendsArgs));
          heritage2 = concat(letters(" extends "), name.bytes(), arguments_.bytes());
        }
      }
    }
    const implements_ = pinned(new Vec<Pinned<Buf>>());
    const range = class_.implements_.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const node = typeNodeIdFrom(all[i]);
      this.visitHeritageType(node);
      // `transformHeritageClause`
      if (hir.types[node].kind.kind === TypeNodeKindTag.Ref) implements_.push(this.textOf({ kind: ReusedNodeKind.Type, value: node }));
    }
    if (implements_.length !== 0) {
      heritage2.addText(" implements ");
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of implements_.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(item.bytes());
      }
      heritage2.add(buf.bytes());
    }
    return [variable, heritage2];
  }

  /** `transformExpressionWithTypeArguments` for a type that a class implements or an interface extends. */
  visitHeritageType(this: Pinned<DeclarationEmit>, node: TypeNodeId): void {
    const saved = this.tracker.getSymbolAccessibilityDiagnostic;
    if (!this.suppressesNewContexts) {
      const node2 = checkerHir(this.c, this.tracker.currentSourceFile).node<TypeNodeId>(node, typeNodeIdToNode);
      this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: node2 } as Context;
    }
    this.visitType(node, false);
    this.tracker.getSymbolAccessibilityDiagnostic = saved;
  }

  /** `transformExportAssignment` */
  transformExportAssignment(
    this: Pinned<DeclarationEmit>,
    input: Node,
    assignment: Node,
    e: ExprId,
    isExportEquals: boolean,
  ): Records<Statement> {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    // `input.Parent`, `input.Pos()`
    let parent: Parent;
    const data = hir.data(input);
    let pos: u32 | null;
    if (data.kind === NodeDataKind.Stmt) {
      const s = data.value;
      parent = bound.parentOfStmt(s);
      pos = hir.stmts[s].loc.pos;
    } else {
      parent = { kind: ParentKind.None };
      pos = null;
    }
    this.resultHasExternalModuleIndicator ||= parent.kind === ParentKind.File;
    this.resultHasScopeMarker = true;
    const keyword = isExportEquals ? letters("export = ") : letters("export default ");
    // `IsIdentifier(input.Expression)`: a missing expression is an identifier.
    const kind = hir.exprs[e].kind;
    const name = kind.kind === ExprKindTag.Ident ? kind.value : kind.kind === ExprKindTag.Missing ? empty : null;
    if (name !== null) {
      const name2 = name as u32;
      if (!isParenthesized(checkerHir(this.c, this.tracker.currentSourceFile), e)) {
        if (parent.kind === ParentKind.File || parent.kind === ParentKind.Module) {
          const name = this.withName(name2);
          const emitted = pinned(Statement.new(StatementKind.ExportAssignment, concat(keyword, name, letters(";"))));
          emitted.comments.become(pos !== null ? pinned(this.leadingComments(pos)) : pinned(new Buf()));
          return recordsOver<Statement>(recordsOf([emitted]));
        }
      }
    }
    // `SkipOuterExpressions(expression, OEKExpressionTypePassthrough)`
    let unwrapped: ExprId = e;
    for (;;) {
      const kind = hir.exprs[unwrapped].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) unwrapped = kind.value;
      else if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) unwrapped = kind.right;
      else break;
    }
    // `getNameOfExportedAssignedExpression`, `tryGetNameOfAssignedExpression`
    const kind2 = hir.exprs[unwrapped].kind;
    let ownName: SemaAtom;
    switch (kind2.kind) {
      case ExprKindTag.Class: {
        const c = kind2.value;
        ownName = hir.classes[c].name;
        break;
      }
      case ExprKindTag.Fn: {
        const f = kind2.value;
        ownName = hir.fns[f].name;
        break;
      }
      case ExprKindTag.Ident:
        ownName = kind2.value;
        break;
      default:
        ownName = ATOM_NONE;
    }
    let name2: Pinned<Buf>;
    if (atomIsSome(ownName) && ownName !== KNOWN_default) {
      // `IsNameResolvable`
      const any_ = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
      const at = this.enclosing;
      if (this.c.files.resolveName(at.file, at.scope, ownName, any_) !== null) {
        name2 = this.uniqueName(this.withName(ownName));
      } else {
        name2 = Buf.of(this.withName(ownName));
      }
    } else if (isExportEquals && hir.isJs) {
      name2 = this.uniqueName(letters("_exports"));
    } else {
      name2 = this.uniqueName(letters("_default"));
    }
    this.cjsExportAssignmentName = name2.clone();
    const declare = this.needsDeclare ? pinned(vecOf<u32>([FLAGS_AMBIENT])) : pinned(new Vec<u32>());
    const kind3 = hir.exprs[unwrapped].kind;
    if (kind3.kind === ExprKindTag.Class) {
      const class_ = pinned(this.transformClassExpression(kind3.value, name2.bytes(), declare));
      class_.comments.become(pos !== null ? pinned(this.leadingComments(pos)) : pinned(new Buf()));
      const name = name2.bytes();
      return recordsOver<Statement>(
        recordsOf([Statement.new(StatementKind.ExportAssignment, concat(keyword, name, letters(";"))), class_]),
      );
    }
    if (kind3.kind === ExprKindTag.Fn) {
      const signature = pinned(this.transformSignature(kind3.value));
      const function_ = pinned(
        new Statement(
          StatementKind.Other,
          pos !== null ? this.leadingComments(pos) : new Buf(),
          /* modifiers */ declare.moved(),
          /* text */ concat(letters("function "), name2.bytes(), signature.bytes(), letters(";")),
        ),
      );
      const name = name2.bytes();
      return recordsOver<Statement>(
        recordsOf([Statement.new(StatementKind.ExportAssignment, concat(keyword, name, letters(";"))), function_]),
      );
    }
    this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.DefaultExport, value: input } as Context;
    // `IsPrimitiveLiteralValue`: it's emitted verbatim.
    let ensured: Ensured;
    if (isoIsPrimitiveLiteral(this.c, this.tracker.currentSourceFile, e, true)) {
      const literal = typeOfExpr(this.c, this.tracker.currentSourceFile, e);
      ensured = { kind: EnsuredKind.Initializer, value: this.createLiteralConstValue(literal) };
    } else {
      this.tracker.fallbackStack.push(assignment);
      const ensured2 = this.ensureType(assignment, false);
      if (this.tracker.fallbackStack.length > 0) this.tracker.fallbackStack.pop();
      ensured = ensured2;
    }
    const x = pos !== null ? pinned(this.leadingComments(pos)) : pinned(new Buf());
    const buffer = pinned(ensuredText(ensured));
    const variable = pinned(
      new Statement(
        StatementKind.Other,
        /* comments */ x.moved(),
        /* modifiers */ declare.moved(),
        /* text */ concat(letters("const "), name2.bytes(), buffer.bytes(), letters(";")),
      ),
    );
    const name3 = name2.bytes();
    return recordsOver<Statement>(
      recordsOf([variable, Statement.new(StatementKind.ExportAssignment, concat(keyword, name3, letters(";")))]),
    );
  }

  /**
   * `IsImplementationOfOverload`. `getSignaturesOfSymbol` has one signature for each function declaration, except
   * one with a body that immediately follows another declaration of the function.
   */
  isImplementationOfOverload(this: Pinned<DeclarationEmit>, f: FnId): boolean {
    const file = this.tracker.currentSourceFile;
    const files = this.c.files;
    const hir = checkerHir(this.c, file);
    const bound = checkerBound(this.c, file);
    if (hir.fns[f].body.kind === FnBodyKind.None) return false;
    const owner = bound.fns[f].owner;
    let declarations: List<[FileId, Decl]>;
    if (owner.kind === FnOwnerKind.Stmt && symbolIdIsSome(bound.fnSymbol[f])) {
      declarations = files.declsOf(files.sym(file, bound.fnSymbol[f]));
    } else if (owner.kind === FnOwnerKind.Member) {
      const m = owner.value;
      // `getSymbolOfDeclaration`: a computed name resolves to the late-bound symbol.
      declarations = declarationsOfMember(this.c, file, { kind: DeclKind.Member, value: m });
    } else {
      return false;
    }
    const all = listDeref<[FileId, Decl]>(declarations);
    const functions = pinned(new Vec<[u32, u32]>(64));
    for (const [file, decl] of all) {
      let fileId: [FileId, FnId] | null;
      if (decl.kind === DeclKind.Fn) {
        fileId = [file, decl.value];
      } else if (decl.kind === DeclKind.Member) {
        const m = decl.value;
        const fnId = checkerHir(this.c, file).members[m].func;
        fileId = fnIdIsSome(fnId) ? [file, fnId] : null;
      } else {
        fileId = null;
      }
      if (fileId === null) continue;
      functions.push(fileId);
    }
    const end = functions.length;
    const vec: Pinned<Vec<usize>> = new Vec<usize>();
    for (let item = 0; item < end; item++) {
      if (!(item > 0)) {
      } else {
        const of = functions.room[item - 1][0];
        const previous = functions.room[item - 1][1];
        const [nextOf2, next] = functions.room[item];
        if (of !== nextOf2) {
        } else {
          const owner = checkerBound(this.c, of).fns[previous].owner;
          const owner2 = checkerBound(this.c, of).fns[next].owner;
          const x =
            owner.kind === FnOwnerKind.Member && owner2.kind === FnOwnerKind.Member
              ? isImplementationAfter(this.c, of, owner.value, owner2.value)
              : checkerHir(this.c, of).fns[next].body.kind !== FnBodyKind.None && isNextStatement(this.c, of, previous, next);
          if (x) continue;
        }
      }
      vec.push(item);
    }
    let signatures = vec.all();
    const left: Lasting<usize[]> = signatures;
    if (left.length > 0) signatures = subarray(left, 1);
    const only = left.length > 0 ? left[0] : null;
    const left2: Lasting<usize[]> = signatures;
    if (left2.length > 0) signatures = subarray(left2, 1);
    if (only !== null && !(left2.length > 0)) {
      const functionsFunction: [u32, u32] = functions.room[only];
      return !(functionsFunction[0] === file && functionsFunction[1] === f);
    }
    const second: usize | null = left2.length > 0 ? left2[0] : null;
    return second !== null;
  }

  /** `GetEffectiveDeclarationFlags(node, ModifierFlagsPrivate) != 0` for a function-like node. */
  isPrivateFunction(this: Pinned<DeclarationEmit>, f: FnId): boolean {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    return (hir.flags(hir.node<FnId>(f, fnIdToNode)) & FLAGS_PRIVATE) >>> 0 === FLAGS_PRIVATE;
  }

  /** `ensureTypeParams`, `updateParamList`, `ensureType`: `<T>(a: T): T` */
  transformSignature(this: Pinned<DeclarationEmit>, f: FnId): Buf {
    const typeParameters = pinned(this.ensureTypeParams(f));
    const parameters = pinned(this.updateParamList(f));
    const returned = this.ensureType(checkerHir(this.c, this.tracker.currentSourceFile).node<FnId>(f, fnIdToNode), false);
    const buffer = pinned(ensuredText(returned));
    return concat(typeParameters.bytes(), letters("("), parameters.bytes(), letters(")"), buffer.bytes());
  }

  /** `ensureTypeParams`: `<A, B>`, or nothing. */
  ensureTypeParams(this: Pinned<DeclarationEmit>, f: FnId): Buf {
    if (this.isPrivateFunction(f)) return new Buf();
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    // `typeParametersToTypeParameterDeclarations` only has those of a symbol with `SymbolFlagsFunction`.
    const holds =
      !hir.fns[f].typeParams.isEmpty() ||
      typeNodeIdIsNone(fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: f })) ||
      holdsFor(hir.fns[f].kind, kind => !(kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow));
    if (holds) return this.visitTypeParameters(hir.fns[f].typeParams);
    const node = hir.node<FnId>(f, fnIdToNode);
    const saved = this.tracker.errorNameNode;
    const saved2 = this.tracker.getSymbolAccessibilityDiagnostic;
    this.tracker.errorNameNode = hir.withName(node);
    if (!this.suppressesNewContexts && canProduceDiagnostics(hir.withKind(node))) {
      this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: node } as Context;
    }
    // `CreateTypeParametersOfSignatureDeclaration`
    const typeParameters = pinned(
      serializeTypeParametersForSignature(this.c, file, f, this.enclosing, new SymbolTrackerImplAsSymbolTracker(this.tracker)),
    );
    this.tracker.errorNameNode = saved;
    if (!this.suppressesNewContexts) this.tracker.getSymbolAccessibilityDiagnostic = saved2;
    return typeParameters.moved();
  }

  /** `updateParamList`: the parameters, joined with `, `. */
  updateParamList(this: Pinned<DeclarationEmit>, f: FnId): Buf {
    if (this.isPrivateFunction(f)) return new Buf();
    const function_ = checkerHir(this.c, this.tracker.currentSourceFile).fns[f];
    const parameters = pinned(roomyRecords<Element>(function_.params.len + 1));
    const paramId = paramIdSome(function_.thisParam);
    const all: Lasting<u32[]> = paramId !== null ? [paramId] : [];
    const from = function_.params.start;
    const end = (function_.params.start + function_.params.len) >>> 0;
    for (const p of all) parameters.push(this.ensureParameterInList(p));
    for (let i = from; i < end; i++) {
      const p = paramIdFrom(i);
      parameters.push(this.ensureParameterInList(p));
    }
    return this.listText(parameters, LIST_FORMAT_SINGLE_LINE);
  }

  /** `updateAccessorParamList`: the parameters, joined with `, `. */
  updateAccessorParamList(this: Pinned<DeclarationEmit>, f: FnId, isPrivate: boolean): Buf {
    const function_ = checkerHir(this.c, this.tracker.currentSourceFile).fns[f];
    const newParams = pinned(roomyRecords<Element>(2));
    if (!isPrivate) {
      const thisParam = paramIdSome(function_.thisParam);
      if (thisParam !== null) newParams.push(this.ensureParameterInList(thisParam));
    }
    if (function_.kind === FnKind.Setter) {
      const fromStart = function_.params.start;
      const end = (function_.params.start + function_.params.len) >>> 0;
      const valueParam = fromStart < end && !isPrivate ? paramIdFrom(fromStart) : null;
      newParams.push(
        valueParam !== null
          ? this.ensureParameterInList(valueParam)
          : new Element(null, isPrivate ? Buf.ofText("value") : Buf.ofText("value: any")),
      );
    }
    return this.listText(newParams, LIST_FORMAT_SINGLE_LINE);
  }

  /** `ensureParameter`, as an element of `Parameters`. */
  ensureParameterInList(this: Pinned<DeclarationEmit>, p: ParamId): Element {
    const loc = checkerHir(this.c, this.tracker.currentSourceFile).params[p].loc;
    return new Element(loc.end !== 0 ? [loc.pos, loc.end] : null, this.ensureParameter(p));
  }

  /** `emitListItems`: see `Writer.emitListItems`. */
  listText(this: Pinned<DeclarationEmit>, elements: Pinned<Records<Element>>, format: ListFormat): Buf {
    return this.listTextIn(elements, format, USIZE_MAX);
  }

  /** Same as `listText`, in a parent that may end where its last element ends. */
  listTextIn(this: Pinned<DeclarationEmit>, elements: Pinned<Records<Element>>, format: ListFormat, parentEnd: usize): Buf {
    if (!this.getWrites()) return new Buf();
    if (this.c.files.options.removeComments) {
      for (const element of elements.all()) element.range = null;
    }
    const writer = pinned(Writer.new(cowDeref_U8s(checkerHir(this.c, this.tracker.currentSourceFile).text), this.indent));
    writer.emitListItems(elements.all(), letters(","), format, parentEnd);
    return writer.text.moved();
  }

  /** `ensureParameter` */
  ensureParameter(this: Pinned<DeclarationEmit>, p: ParamId): Buf {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    const saved = this.tracker.getSymbolAccessibilityDiagnostic;
    if (!this.suppressesNewContexts) {
      this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: hir.node<ParamId>(p, paramIdToNode) } as Context;
    }
    this.visitBindingName(hir.params[p].pat);
    const ensured = this.ensureType(hir.node<ParamId>(p, paramIdToNode), true);
    this.tracker.getSymbolAccessibilityDiagnostic = saved;
    const rest = (hir.params[p].flags & FLAGS_REST) !== 0 ? letters("...") : NOTHING;
    const question = this.getWrites() && isOptionalParameter(this.c, file, p) ? letters("?") : NOTHING;
    // The name that the reparser gives the parameter of a `@this` tag isn't in the source.
    const name = isThisParameter(this.c, file, p)
      ? pinned(Buf.ofText("this"))
      : pinned(this.textOf({ kind: ReusedNodeKind.BindingName, value: hir.params[p].pat }));
    const buffer = pinned(ensuredText(ensured));
    return concat(rest, name.bytes(), question, buffer.bytes());
  }

  /** `visitBindingName` */
  visitBindingName(this: Pinned<DeclarationEmit>, pat: PatId): void {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = patPropIdFrom(i);
          const key = hir.patProps[p].key;
          if (key.kind === PropKeyKind.Computed) {
            const key2 = key.value;
            if (isEntityNameExpression(checkerHir(this.c, this.tracker.currentSourceFile), key2)) {
              const identifier = firstIdentifier(this.c, this.tracker.currentSourceFile, key2);
              if (identifier !== null) {
                const [first, start] = identifier;
                this.checkEntityNameVisibility(first, start, Meaning.ValueOfName);
              }
            }
          }
          this.visitBindingName(hir.patProps[p].value);
        }
        return;
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = from; i < end; i++) {
          const e = patElemIdFrom(i);
          this.visitBindingName(hir.patElems[e].pat);
        }
        return;
      }
      case PatKindTag.Ident:
      case PatKindTag.Missing:
        return;
    }
  }

  /** `visitDeclarationSubtree` for a type parameter. */
  visitTypeParameter(this: Pinned<DeclarationEmit>, tp: TypeParamId): Buf {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const saved = this.tracker.getSymbolAccessibilityDiagnostic;
    if (!this.suppressesNewContexts) {
      this.tracker.getSymbolAccessibilityDiagnostic = {
        kind: ContextKind.ForNode,
        value: hir.node<TypeParamId>(tp, typeParamIdToNode),
      } as Context;
    }
    this.visitType(hir.typeParams[tp].constraint, false);
    this.visitType(hir.typeParams[tp].default_, false);
    this.tracker.getSymbolAccessibilityDiagnostic = saved;
    return this.textOf({ kind: ReusedNodeKind.TypeParameter, value: tp });
  }

  /**
   * `visitDeclarationSubtree` for a member of a class, an interface or a type literal. Returns `null` if nothing is
   * emitted for it.
   */
  visitMember(this: Pinned<DeclarationEmit>, m: MemberId): Pinned<Buf> | null {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const member = hir.members[m];
    if (shouldStripInternal(this.c, this.tracker.currentSourceFile, member.loc.pos)) return null;
    const f = member.func;
    if (member.kind === MemberKind.StaticBlock || (fnIdIsNone(f) && (member.kind as MemberKind) !== MemberKind.Property)) return null;
    // `HasDynamicName`: `[-1]` isn't dynamic.
    const key = member.key;
    let dynamicName: ExprId | null;
    done: {
      if (key.kind === PropKeyKind.Computed) {
        const key2 = key.value;
        const kind = hir.exprs[key2].kind;
        if (!(
          kind.kind === ExprKindTag.Unary &&
          (kind.op === UnOp.Minus || kind.op === UnOp.Plus) &&
          hir.exprs[kind.operand].kind.kind === ExprKindTag.Number
        )) {
          dynamicName = key2;
          break done;
        }
      }
      dynamicName = null;
    }
    const isolatedDeclarations = this.tracker.isolatedDeclarations;
    if (isolatedDeclarations !== null) {
      if (isoReportDynamicName(this.c, isolatedDeclarations, m)) return null;
    } else if (dynamicName !== null) {
      if (!(isLateBound(this.c, this.tracker.currentSourceFile, m) && isEntityNameExpression(hir, dynamicName))) return null;
    }
    if (fnIdIsSome(f)) {
      const kind = member.kind as MemberKind;
      if (!(kind === MemberKind.Getter || kind === MemberKind.Setter) && this.isImplementationOfOverload(f)) return null;
    }
    const saved = this.enclosing;
    const saved2 = this.tracker.getSymbolAccessibilityDiagnostic;
    const savedErrorNameNode = this.tracker.errorNameNode;
    if (fnIdIsSome(f)) this.enter(bound.fns[f].scope);
    if (!this.suppressesNewContexts) {
      this.tracker.getSymbolAccessibilityDiagnostic = {
        kind: ContextKind.ForNode,
        value: hir.node<MemberId>(m, memberIdToNode),
      } as Context;
    }
    const isPrivate = (member.flags & FLAGS_PRIVATE) !== 0;
    const isWritten = member.key.kind !== PropKeyKind.Private;
    let memberText: Pinned<Buf> | null = null;
    if (isWritten) {
      const modified: ModifiedNode = { kind: ModifiedNodeKind.Nested };
      const modifiers = pinned(modifiersText(this.ensureModifiers(member.modifiers, modified).all()));
      const name = pinned(this.textOf({ kind: ReusedNodeKind.PropertyName, value: hir.withName(hir.node<MemberId>(m, memberIdToNode)) }));
      const kind = member.kind as MemberKind;
      const head =
        kind === MemberKind.Method && (member.flags & FLAGS_REPARSED) !== 0
          ? pinned(this.headOfReparsedMethod(m, modifiers.bytes(), name.bytes()))
          : pinned(concat(modifiers.bytes(), name.bytes()));
      const question = (member.flags & FLAGS_OPTIONAL) !== 0 ? letters("?") : NOTHING;
      switch (member.kind as MemberKind) {
        case MemberKind.Property: {
          const ensured = this.ensureType(hir.node<MemberId>(m, memberIdToNode), false);
          const buffer = pinned(ensuredText(ensured));
          memberText = concat(head.bytes(), question, buffer.bytes(), letters(";"));
          break;
        }
        case MemberKind.Method: {
          if (isPrivate) {
            // `omitPrivateMethodType`: emitted once, regardless of its overloads.
            const files = this.c.files;
            const symbol = bound.memberSymbol[m];
            let isFirst2 = symbolIdIsNone(symbol);
            if (!isFirst2) {
              const all = listDeref<[FileId, Decl]>(files.declsOf(files.sym(this.tracker.currentSourceFile, symbol)));
              isFirst2 = false;
              if (all.length > 0) {
                const decl = all[0];
                isFirst2 = decl[0] === this.tracker.currentSourceFile && equalsDecl(decl[1], { kind: DeclKind.Member, value: m });
              }
            }
            memberText = isFirst2 ? concat(head.bytes(), letters(";")) : null;
            break;
          }
          const signature = pinned(this.transformSignature(f));
          memberText = concat(head.bytes(), question, signature.bytes(), letters(";"));
          break;
        }
        case MemberKind.CallSignature: {
          const buffer = pinned(this.transformSignature(f));
          memberText = concat(buffer.bytes(), letters(";"));
          break;
        }
        case MemberKind.ConstructSignature: {
          const buffer = pinned(this.transformSignature(f));
          memberText = concat(letters("new "), buffer.bytes(), letters(";"));
          break;
        }
        case MemberKind.Constructor: {
          const parameters = pinned(this.updateParamList(f));
          memberText = concat(modifiers.bytes(), letters("constructor("), parameters.bytes(), letters(");"));
          break;
        }
        case MemberKind.Getter: {
          const parameters = pinned(this.updateAccessorParamList(f, isPrivate));
          const ensured = this.ensureType(hir.node<MemberId>(m, memberIdToNode), false);
          const name2 = pinned(concat(modifiers.bytes(), letters("get "), name.bytes(), letters("(")));
          const buffer = pinned(ensuredText(ensured));
          memberText = concat(name2.bytes(), parameters.bytes(), letters(")"), buffer.bytes(), letters(";"));
          break;
        }
        case MemberKind.Setter: {
          const parameters = pinned(this.updateAccessorParamList(f, isPrivate));
          const name2 = pinned(concat(modifiers.bytes(), letters("set "), name.bytes()));
          memberText = concat(name2.bytes(), letters("("), parameters.bytes(), letters(");"));
          break;
        }
        case MemberKind.IndexSignature: {
          this.visitType(hir.fns[f].ret, false);
          const value = pinned(this.textOf({ kind: ReusedNodeKind.Type, value: hir.fns[f].ret }));
          const parameters = pinned(this.updateParamList(f));
          const key = pinned(concat(modifiers.bytes(), letters("["), parameters.bytes(), letters("]: ")));
          memberText = concat(key.bytes(), value.bytes(), letters(";"));
          break;
        }
        default:
          memberText = null;
          break;
      }
    }
    // `checkName`
    if (isWritten && dynamicName !== null) {
      const identifier = firstIdentifier(this.c, this.tracker.currentSourceFile, dynamicName);
      if (identifier !== null) {
        const [first, start] = identifier;
        if (!this.suppressesNewContexts) {
          this.tracker.getSymbolAccessibilityDiagnostic = {
            kind: ContextKind.ForNodeName,
            value: hir.node<MemberId>(m, memberIdToNode),
          } as Context;
        }
        this.checkEntityNameVisibility(first, start, Meaning.ValueOfName);
      }
    }
    this.enclosing = saved;
    this.tracker.getSymbolAccessibilityDiagnostic = saved2;
    this.tracker.errorNameNode = savedErrorNameNode;
    const buf = memberText;
    if (buf === null) return null;
    const memberText2 = pinned(this.withComments([null, member.loc.end], buf.bytes()));
    const all = pinned(new Buf());
    const bufs: Lasting<Pinned<Buf>[]> = [this.leadingComments(member.loc.pos), memberText2];
    for (const buf of bufs) all.add(buf.bytes());
    return all;
  }

  /**
   * The modifiers and the name of the method `m`, which `reparseJSDocSignature` makes from an `@overload` tag. The
   * name is a clone of the host's name and has its `Pos()`. `Pos()` of `m` is in the tag, so `emitLeadingComments`
   * writes the comments before the name.
   */
  headOfReparsedMethod(this: Pinned<DeclarationEmit>, m: MemberId, modifiers: Bytes, name: Bytes): Buf {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    // The host follows the methods made from its tags.
    let host: MemberId = m;
    while ((hir.members[host].flags & FLAGS_REPARSED) !== 0) host = (host + 1) >>> 0;
    const host2 = hir.members[host];
    const pos = host2.start === host2.namePos ? host2.loc.pos : posBefore(cowDeref_U8s(hir.text), host2.namePos);
    if (modifiers.length === 0) {
      const buffer = pinned(this.leadingComments(pos >>> 0));
      return concat(buffer.bytes(), name);
    }
    const writer = pinned(Writer.new(cowDeref_U8s(hir.text), this.indent));
    writer.write(modifiers);
    if (this.getWrites() && !this.c.files.options.removeComments) writer.emitLeadingComments(pos);
    writer.write(name);
    return writer.text.moved();
  }

  /** `checkEntityNameVisibility` */
  checkEntityNameVisibility(this: Pinned<DeclarationEmit>, first: SemaAtom, start: u32, meaning: Meaning): void {
    "use inline";
    const at = this.enclosing;
    const access = pinned(isEntityNameVisible(this.c, first, start, meaning, at, true));
    this.tracker.handleSymbolAccessibilityError(this.c, access);
  }

  /** `visitDeclarationSubtree` for a type node. `isAliasBody` is true if it's the whole body of a type alias. */
  visitType(this: Pinned<DeclarationEmit>, node: TypeNodeId, isAliasBody: boolean): void {
    if (typeNodeIdIsNone(node) || isStackLow(this.c)) return;
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const kind = hir.types[node].kind;
    let types: IdList<TypeNodeId>;
    switch (kind.kind) {
      case TypeNodeKindTag.Ref: {
        const { name, args } = kind;
        if (!name.isEmpty()) {
          const meaning = name.len === 1 ? Meaning.Type : Meaning.Namespace;
          this.checkEntityNameVisibility(hir.names[name.at(0)].text, hir.types[node].pos, meaning);
        }
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = typeNodeIdFrom(all[i]);
          this.visitType(argument, false);
        }
        return;
      }
      case TypeNodeKindTag.Typeof: {
        const { args, expr } = kind;
        if (exprIdIsSome(expr)) {
          const identifier = firstIdentifier(this.c, this.tracker.currentSourceFile, expr);
          if (identifier !== null) {
            const [first, start] = identifier;
            this.checkEntityNameVisibility(first, start, Meaning.ValueOfName);
          }
        }
        const range = args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = typeNodeIdFrom(all[i]);
          this.visitType(argument, false);
        }
        return;
      }
      case TypeNodeKindTag.Import: {
        const range = kind.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = typeNodeIdFrom(all[i]);
          this.visitType(argument, false);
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
        this.visitType(kind.value, false);
        return;
      case TypeNodeKindTag.Keyof:
        this.visitType(kind.value, false);
        return;
      case TypeNodeKindTag.Readonly:
        this.visitType(kind.value, false);
        return;
      case TypeNodeKindTag.Unique:
        this.visitType(kind.value, false);
        return;
      case TypeNodeKindTag.JSDoc:
        this.visitType(kind.ty, false);
        return;
      case TypeNodeKindTag.Tuple: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        for (let i = from; i < end; i++) {
          const elem = tupleElemIdFrom(i);
          const list = hir.tupleElems;
          this.visitType((list !== null ? list.all() : [])[elem].ty, false);
        }
        return;
      }
      case TypeNodeKindTag.Fn: {
        const f = kind.value;
        const saved = this.enclosing;
        this.enter(bound.fns[f].scope);
        // The text emitted for a type comes from the printer (`textOf`).
        const writes = this.writes;
        this.writes = writesDefault();
        const self = hir.fns[f].typeParams;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const tp = typeParamIdFrom(i);
          pinned(this.visitTypeParameter(tp));
        }
        pinned(this.updateParamList(f));
        this.writes = writes;
        this.visitType(hir.fns[f].ret, false);
        this.enclosing = saved;
        return;
      }
      case TypeNodeKindTag.Object: {
        const members = kind.value;
        const saved = this.suppressesNewContexts;
        this.suppressesNewContexts ||= !isAliasBody;
        const writes = this.writes;
        this.writes = writesDefault();
        const from = members.start;
        const end = (members.start + members.len) >>> 0;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          this.visitMember(m);
        }
        this.writes = writes;
        this.suppressesNewContexts = saved;
        return;
      }
      case TypeNodeKindTag.Cond: {
        const { check_, extends_, yes, no } = kind;
        this.visitType(check_, false);
        this.visitType(extends_, false);
        const saved = this.enclosing;
        this.enter(bound.typeScope[yes]);
        this.visitType(yes, false);
        this.enclosing = saved;
        this.visitType(no, false);
        return;
      }
      case TypeNodeKindTag.Infer: {
        const tp = kind.value;
        const writes = this.writes;
        this.writes = writesDefault();
        pinned(this.visitTypeParameter(tp));
        this.writes = writes;
        return;
      }
      case TypeNodeKindTag.Mapped: {
        const m = kind.value;
        const list = hir.mapped;
        const mapped = (list !== null ? list.all() : [])[m];
        const { enclosing: saved, suppressesNewContexts: saved2 } = this;
        this.enter(bound.typeParamScope[mapped.param]);
        this.suppressesNewContexts ||= !isAliasBody;
        this.visitType(mapped.ty, false);
        const writes = this.writes;
        this.writes = writesDefault();
        pinned(this.visitTypeParameter(mapped.param));
        this.writes = writes;
        this.visitType(mapped.nameTy, false);
        this.enclosing = saved;
        this.suppressesNewContexts = saved2;
        return;
      }
      case TypeNodeKindTag.IndexedAccess: {
        const { obj, index } = kind;
        this.visitType(obj, false);
        this.visitType(index, false);
        return;
      }
      case TypeNodeKindTag.Predicate:
        this.visitType(kind.ty, false);
        return;
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.Heritage:
      case TypeNodeKindTag.Keyword:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
      case TypeNodeKindTag.UniqueSymbol:
        return;
    }
    const range = types.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const ty = typeNodeIdFrom(all[i]);
      this.visitType(ty, false);
    }
  }

  /** `shouldPrintWithInitializer`: the literal type of a constant that's emitted with its value. */
  literalConstType(this: Pinned<DeclarationEmit>, node: Node): TypeId | null {
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const data = hir.data(node);
    let ty: TypeId;
    if (
      data.kind === NodeDataKind.VarDecl &&
      hir.varDecls[data.value].kind === VarKind.Const &&
      exprIdIsSome(hir.varDecls[data.value].init)
    ) {
      const d = data.value;
      ty = typeOfPat(this.c, this.tracker.currentSourceFile, hir.varDecls[d].pat);
    } else if (
      data.kind === NodeDataKind.Member &&
      (hir.members[data.value].flags & FLAGS_READONLY) !== 0 &&
      exprIdIsSome(hir.members[data.value].init)
    ) {
      const m = data.value;
      ty = isoTypeOfMember(this.c, this.tracker.currentSourceFile, m);
    } else {
      return null;
    }
    return isFreshLiteral(this.c, ty) ? ty : null;
  }

  /**
   * `CreateLiteralConstValue` for a type that isn't `TypeFlagsEnumLike`. Its string literal doesn't have
   * `EFNoAsciiEscaping`, unlike the node builder's.
   */
  createLiteralConstValue(this: Pinned<DeclarationEmit>, literal: TypeId): Buf {
    const data2 = data(this.c, literal);
    if (data2.it.kind === TypeDataKind.StringLit) return quoted(this.withName(data2.it.value), ch('"'), true);
    const flags = DECLARATION_EMIT_NODE_BUILDER_FLAGS;
    return typeToTypeNode(this.c, literal, this.enclosing, flags, null);
  }

  /** `ensureType`, `ensureNoInitializer` */
  ensureType(this: Pinned<DeclarationEmit>, node: Node, ignoresPrivate: boolean): Ensured {
    const file = this.tracker.currentSourceFile;
    const hir = checkerHir(this.c, file);
    // A private declaration doesn't get a type, except the parameter of a private parameter property.
    if (!ignoresPrivate && (hir.flags(node) & FLAGS_PRIVATE) !== 0) return { kind: EnsuredKind.Nothing };
    const literal = this.literalConstType(node);
    if (literal !== null) {
      // `unwrapParenthesizedExpression(node.Initializer())`: the stored expression id excludes the parentheses.
      const data2 = hir.data(node);
      const initializer =
        data2.kind === NodeDataKind.VarDecl
          ? hir.varDecls[data2.value].init
          : data2.kind === NodeDataKind.Member
            ? hir.members[data2.value].init
            : EXPR_ID_NONE;
      if (exprIdIsSome(initializer) && !isoIsPrimitiveLiteral(this.c, file, initializer, true))
        this.tracker.reportInferenceFallback(this.c, file, node);
      // `CreateLiteralConstValue`: an enum member is emitted by name.
      const data3 = data(this.c, literal);
      if (data3.it.kind === TypeDataKind.EnumLit || data3.it.kind === TypeDataKind.Enum) {
        const member =
          data3.it.kind === TypeDataKind.EnumLit ? data3.it.member : data3.it.kind === TypeDataKind.Enum ? data3.it.symbol : unreachable();
        this.tracker.trackSymbol(this.c, member, this.enclosing, SYM_FLAGS_VALUE);
        if (this.getWrites()) return { kind: EnsuredKind.Initializer, value: symbolToExpression(this.c, member, this.enclosing) };
      }
      if (!this.getWrites()) return { kind: EnsuredKind.Nothing };
      return { kind: EnsuredKind.Initializer, value: this.createLiteralConstValue(literal) };
    }
    const flags = this.inClassExpression
      ? DECLARATION_EMIT_NODE_BUILDER_FLAGS & ~WRITE_CLASS_EXPRESSION_AS_TYPE_LITERAL
      : DECLARATION_EMIT_NODE_BUILDER_FLAGS;
    // An export assignment and a binding element have no annotation.
    const data2 = hir.data(hir.typeNode(node));
    if (data2.kind === NodeDataKind.Type) {
      const annotation = data2.value;
      const data3 = hir.data(node);
      if (!(data3.kind === NodeDataKind.Param && requiresAddingImplicitUndefined(this.c, file, data3.value, this.enclosing))) {
        if (!hir.isJs) {
          this.visitType(annotation, false);
          return { kind: EnsuredKind.Type, value: this.textOf({ kind: ReusedNodeKind.Type, value: annotation }) };
        }
        const { enclosing: at, tracker } = this;
        const text = tryJsTypeNodeToTypeNode(this.c, file, annotation, at, flags, new SymbolTrackerImplAsSymbolTracker(tracker));
        if (text !== null) return { kind: EnsuredKind.Type, value: text };
      }
    }
    const saved = this.tracker.errorNameNode;
    const saved2 = this.tracker.getSymbolAccessibilityDiagnostic;
    this.tracker.errorNameNode = hir.withName(node);
    if (!this.suppressesNewContexts && canProduceDiagnostics(hir.withKind(node))) {
      this.tracker.getSymbolAccessibilityDiagnostic = { kind: ContextKind.ForNode, value: node } as Context;
    }
    const data3 = hir.data(node);
    let ty: TypeId | null;
    if (data3.kind === NodeDataKind.Stmt) {
      const s = data3.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
        ty = this.typeOfExportAssignment(s, kind.value);
      } else {
        ty = null;
      }
    } else {
      if (data3.kind === NodeDataKind.Expr && hir.isJs && !checkerBound(this.c, file).isExpandoDeclaration(data3.value)) {
        const ty2 = this.typeOfCommonjsDeclaration(data3.value);
        ty = ty2 !== null ? widenLiteral(this.c, ty2) : null;
      } else if (isoHasInferredType(this.c, file, node)) {
        ty = isoTypeOfDeclared(this.c, file, node);
      } else {
        ty = null;
      }
    }
    let text: Pinned<Buf>;
    if (ty !== null) {
      text = this.createTypeOfDeclaration(node, ty, flags);
    } else {
      const f = fnIdSome(hir.functionOf(node));
      if (f !== null) {
        // `CreateReturnTypeOfSignatureDeclaration`
        text = serializeReturnTypeForSignature(this.c, file, f, this.enclosing, flags, new SymbolTrackerImplAsSymbolTracker(this.tracker));
      } else {
        text = Buf.ofText("any");
      }
    }
    this.tracker.errorNameNode = saved;
    if (!this.suppressesNewContexts) this.tracker.getSymbolAccessibilityDiagnostic = saved2;
    return { kind: EnsuredKind.Type, value: text };
  }

  /** `getTypeOfSymbol` for the symbol of `export default e` or `export = e`. */
  typeOfExportAssignment(this: Pinned<DeclarationEmit>, s: StmtId, e: ExprId): TypeId {
    const files = this.c.files;
    const hir = checkerHir(this.c, this.tracker.currentSourceFile);
    const bound = checkerBound(this.c, this.tracker.currentSourceFile);
    const parentOfStmt = bound.parentOfStmt(s);
    const container =
      parentOfStmt.kind === ParentKind.Module
        ? files.sym(this.tracker.currentSourceFile, (bound.moduleSymbol !== null ? bound.moduleSymbol.all() : [])[parentOfStmt.value])
        : files.fileSymbol(this.tracker.currentSourceFile);
    const name = hir.stmts[s].kind.kind === StmtKindTag.ExportDefault ? KNOWN_default : export_equals;
    const symbol = files.export(container, name);
    if (symbol !== null) {
      const all = listDeref<[FileId, Decl]>(files.declsOf(symbol));
      if (
        all.some(x => x[0] === this.tracker.currentSourceFile && equalsDecl(x[1], { kind: DeclKind.ExportExpr, value: s })) &&
        (files.flags(symbol) & SYM_FLAGS_PROPERTY) !== 0
      )
        return typeOfSymbol(this.c, symbol);
    }
    const ty = typeOfExpr(this.c, this.tracker.currentSourceFile, e);
    return checkerWidened(this.c, ty);
  }

  /** `CreateTypeOfDeclaration` for a declaration of this file whose symbol has the type `ty`. */
  createTypeOfDeclaration(this: Pinned<DeclarationEmit>, declaration: Node | null, ty: TypeId, flags: u32): Buf {
    "use inline";
    const file = this.tracker.currentSourceFile;
    return serializeTypeForDeclaration(
      this.c,
      file,
      declaration,
      ty,
      this.enclosing,
      flags,
      new SymbolTrackerImplAsSymbolTracker(this.tracker),
    );
  }

  /** `CreateTypeOfExpression` for the expression the enclosing class extends. */
  createTypeOfExpression(this: Pinned<DeclarationEmit>, e: ExprId): Buf {
    "use inline";
    const file = this.tracker.currentSourceFile;
    return serializeTypeForExpression(this.c, file, e, this.enclosing, new SymbolTrackerImplAsSymbolTracker(this.tracker));
  }
}

/** `shouldStripInternal` for a node of `file` that isn't a parameter. `pos` is `node.Pos()`. */
export function shouldStripInternal(self: Checker, file: FileId, pos: u32): boolean {
  if (!self.files.options.stripsInternalDeclarations) return false;
  // `isInternalDeclaration`, `hasInternalAnnotation`
  const text = cowDeref_U8s(checkerHir(self, file).text);
  return getLeadingCommentRanges(text, pos)
    .all()
    .some(x => contains(cut(text, x[0], x[1]), letters("@internal")));
}

/** `shouldStripInternal` for the parameter `p` of `file`. `previousSibling` is the parameter before it. */
function shouldStripInternalParameter(self: Checker, file: FileId, p: ParamId, previousSibling: ParamId | null): boolean {
  if (!self.files.options.stripsInternalDeclarations) return false;
  const hir = checkerHir(self, file);
  const text = cowDeref_U8s(hir.text);
  const pos = hir.params[p].loc.pos;
  // `SkipTriviaEx`, with `StopAtComments`
  let trailingPos: usize = previousSibling !== null ? hir.params[previousSibling].loc.end + 1 : pos;
  for (;;) {
    let holds: boolean;
    if (trailingPos < text.length) {
      const b = text[trailingPos];
      switch (b) {
        case 32:
        case 9:
        case 10:
        case 13:
        case 11:
        case 12:
          holds = true;
          break;
        default:
          holds = false;
      }
    } else {
      holds = false;
    }
    if (!holds) break;
    trailingPos++;
  }
  const comments = pinned(getTrailingCommentRanges(text, trailingPos));
  // "to handle `... parameters, /** @internal */ public param: string`"
  if (previousSibling !== null) comments.add(getLeadingCommentRanges(text, pos).all());
  if (comments.length === 0) return false;
  const comment = comments.room[comments.length - 1];
  return contains(cut(text, comment[0], comment[1]), letters("@internal"));
}

/** `getDeclarationDiagnosticsForFile` */
export function checkDeclarationEmit(self: Checker, file: FileId): void {
  transformDeclarations(self, file, false);
}

/**
 * `emitDeclarationFile`: the text of `file`'s declaration file. Returns `null` if there isn't one, either because
 * none is emitted for such a file (`sourceFileMayBeEmitted`) or because the transformer found a blocking error
 * (`declBlocked`), which is reported.
 */
export function emitDeclarationFile(self: Checker, file: FileId): Pinned<Buf> | null {
  return transformDeclarations(self, file, true);
}

function transformDeclarations(self: Checker, file: FileId, writes: boolean): Pinned<Buf> | null {
  const files = self.files;
  const module = files.module(file);
  // `getDeclarationDiagnostics`: `getSourceFilesToEmit`, `isSourceFileNotJson`.
  if (module.facts.kind === FileKind.Json || !sourceFileMayBeEmitted(files.options, module, files.isCaseSensitive)) return null;
  // The `declarationLinks` of a new `EmitResolver`: aliases that an earlier run of the transformer made visible
  // (`addVisibleAlias`) aren't visible when this one starts.
  self.emitResolverLinks.visibility.clear();
  // All these queries run after everything is checked, so a cycle through here isn't reported as an error.
  const saved = self.relationTooComplex;
  const reported = self.reported.length;
  self.eager.push(self.stack.length);
  const emit = pinned(DeclarationEmit.new(self, file));
  if (writes) emit.writes = { kind: WritesKind.Yes, detachedComments: null } as Writes;
  const text: Pinned<Buf> | null = emit.transformSourceFile();
  const found = pinned(emit.tracker.diagnostics.moved());
  const isolatedDeclarations = emit.tracker.isolatedDeclarations;
  if (self.eager.length > 0) self.eager.pop();
  self.relationTooComplex = saved;
  // `getDeclarationDiagnostics` returns the transformer's diagnostics. The checker's are read by
  // `checkSourceFile`, which has already run.
  if (!emitsFirst(self)) self.reported.truncate(reported);
  // `emitDeclarationFile`: `emitSkipped`, if the transformer has diagnostics.
  let isSkipped: boolean = found.length !== 0;
  if (isolatedDeclarations !== null) {
    isSkipped ||= isolatedDeclarations.hasDiagnostics();
    finishIsolatedDeclarations(self, isolatedDeclarations);
  }
  self.declarationIndent = null;
  const text2: Pinned<Buf> | null = text !== null && writes && !isSkipped ? text : null;
  // `getSourceMappingURL`, without `mapRoot`. Nothing follows it, not even a line break.
  if (files.options.writesDeclarationMaps) {
    if (text2 !== null) {
      const output = outputDeclarationFileName(module.path.pretty, null);
      if (output !== null) {
        const lastIndex = immutableLastIndexOfChar(output.bytes(), ch("/"));
        const name = cut(output.room, lastIndex !== null ? lastIndex + 1 : 0, output.length);
        text2.add(concat(letters("//# sourceMappingURL="), name, letters(".map")).bytes());
      }
    }
  }
  for (const item of found.all()) {
    const { start, end, code } = item;
    const args = pinned(item.args.moved());
    const related = pinned(item.related.moved());
    addDiagnostic(self, Reported.new([file, start, end], code, sinkHeld(args))).relatedInformation.become(related);
  }
  return text2;
}

/**
 * The memos of `isDeclarationVisible`, `getAccessibleSymbolChain`, `getAlternativeContainingModules`,
 * `getExportsOfSymbol` and `getSpecifierForModuleSymbol`.
 */
export class EmitResolverLinks implements Value {
  constructor(
    /** `declarationLinks.isVisible` */
    readonly visibility: Inline<Pinned<HashMap<[FileId, Decl], boolean, typeof OfU32AndBindDecl>>>,
    readonly chains: Inline<
      Pinned<
        HashMap<
          [Sym, FileId, ScopeId, Meaning],
          Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>>,
          typeof OfSymAndU32AndU32AndErrorsDeclarationEmitMeani
        >
      >
    >,
    readonly containingModules: Inline<
      Pinned<HashMap<[Sym, FileId], Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>>, typeof OfSymAndFileId>>
    >,
    readonly variableMatches: Inline<
      Pinned<HashMap<[Sym, FileId, ScopeId], Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>>, typeof OfSymAndU32AndU32>>
    >,
    /** Of the symbols that aren't modules. */
    readonly exports: Inline<Pinned<HashMap<Sym, Pinned<Rc<Pinned<Vec<[SemaAtom, Sym]>>, Pinned<Vec<[SemaAtom, Sym]>>>>, typeof OfSym>>>,
    /**
     * The locals of the blocks `enterNewScope` has pushed in front of the enclosing declaration, innermost first, for
     * the duration of one symbol chain lookup from there. An entry without a symbol was created by
     * `instantiateSymbol`.
     */
    readonly fakeLocals: Inline<Pinned<Vec<[SemaAtom, SymFlags, Sym | null]>>>,
    /** `specifierCache` */
    readonly specifiers: Inline<Pinned<HashMap<[Sym, FileId, ResolutionMode], Pinned<Buf>, typeof OfSymAndU32AndResolutionMode>>>,
  ) {}

  static default(): EmitResolverLinks {
    "use inline";
    return new EmitResolverLinks(
      /* visibility */ HashMap.default2(OfU32AndBindDecl),
      /* chains */ HashMap.default2(OfSymAndU32AndU32AndErrorsDeclarationEmitMeani),
      /* containingModules */ HashMap.default2(OfSymAndFileId),
      /* variableMatches */ HashMap.default2(OfSymAndU32AndU32),
      /* exports */ HashMap.default2(OfSym),
      /* fakeLocals */ new Vec<[u32, u32, Sym | null]>(),
      /* specifiers */ HashMap.default2(OfSymAndU32AndResolutionMode),
    );
  }

  /** `addVisibleAlias` */
  clear(this: Pinned<EmitResolverLinks>): void {
    this.visibility.clear();
    this.chains.clear();
    this.containingModules.clear();
    this.variableMatches.clear();
    this.exports.clear();
    this.fakeLocals.length = 0;
    this.specifiers.clear();
  }

  paintVisible(this: Pinned<EmitResolverLinks>, file: FileId, decl: Decl): void {
    const decl2: Decl = decl.kind === DeclKind.Param || decl.kind === DeclKind.Require ? { kind: DeclKind.Var, value: decl.value } : decl;
    this.visibility.insert([file, decl2], true);
  }
}

/** `symbolTableAliasCache`. Unlike `EmitResolverLinks`, it's the same for every file. */
export class AliasesInTables implements Value {
  constructor(
    readonly byTable: Inline<
      Pinned<HashMap<Table, Pinned<Rc<Pinned<Vec<[SemaAtom, Sym]>>, Pinned<Vec<[SemaAtom, Sym]>>>>, typeof OfErrorsDeclarationEmitTable>>
    >,
  ) {}

  static default(): AliasesInTables {
    return new AliasesInTables(HashMap.default2(OfErrorsDeclarationEmitTable));
  }
}

/** What `getExportsOfSymbol` returns. A module's table belongs to the program. */
export const enum ExportsOfSymbolKind {
  OfModule,
  Other,
}
export type ExportsOfSymbol =
  | { readonly kind: ExportsOfSymbolKind.OfModule; readonly value: Lasting<[SemaAtom, Sym][]> }
  | { readonly kind: ExportsOfSymbolKind.Other; readonly value: Pinned<Rc<Pinned<Vec<[SemaAtom, Sym]>>, Pinned<Vec<[SemaAtom, Sym]>>>> };

/** The modules that `getAlternativeContainingModules` searches when no import of the file exports the symbol. */
export class ExportingModules implements Value {
  constructor(
    /**
     * Keyed by an export's `mergedResolvedSymbol`: the positions in `Files.order` of the modules with such an
     * export.
     */
    readonly byTarget: Inline<Pinned<HashMap<Sym, Pinned<Vec<u32>>, typeof OfSym>>>,
    /** The position of each module that's searched. */
    readonly positions: Inline<Pinned<HashMap<FileId, u32, typeof OfFileId>>>,
  ) {}

  become(this: Pinned<ExportingModules>, other: ExportingModules): void {
    this.byTarget.become(other.byTarget);
    this.positions.become(other.positions);
  }

  static default(): ExportingModules {
    "use inline";
    return new ExportingModules(HashMap.default2(OfSym), HashMap.default2(OfFileId));
  }
}

/**
 * `lookupSymbolChain` for a symbol that isn't a type parameter. Returns whether the chain starts with
 * `globalThis`, and the rest of it. `fakeLocals` are the locals of the synthetic blocks `enterNewScope` has
 * created around `at`.
 */
export function lookupSymbolChainAt(
  self: Checker,
  symbol: Sym,
  isValue: boolean,
  yieldModuleSymbol: YieldModuleSymbol,
  at: Enclosing,
  fakeLocals: Pinned<Vec<[SemaAtom, SymFlags, Sym | null]>>,
): [boolean, Pinned<Vec<Sym>>] {
  const meaning = isValue ? Meaning.Value : Meaning.Type;
  // A nested query has its own locals.
  const outer = pinned(self.emitResolverLinks.fakeLocals.moved());
  self.emitResolverLinks.fakeLocals.become(fakeLocals);
  const chain = pinned(symbolChainEx(self, symbol, at, meaning, yieldModuleSymbol, EndOfChain.Yes));
  self.emitResolverLinks.fakeLocals.become(outer);
  const startsWithGlobalThis = chain.length > 1 && chain.room[0].equals(self.files.globalThisSymbol);
  if (startsWithGlobalThis) chain.remove(0);
  return [startsWithGlobalThis, chain];
}

/** `IsTypeSymbolAccessible` */
export function isTypeSymbolAccessibleAt(self: Checker, symbol: Sym, at: Enclosing): boolean {
  "use inline";
  return isAnySymbolAccessible(self, [symbol], at, symbol, Meaning.Type, false)?.isAccessible() === true;
}

/**
 * `IsSymbolAccessible(symbol, enclosingDeclaration, meaning, false)`. For `meaning` and `withExportValue`, see
 * `Meaning.fromFlags`.
 */
export function isSymbolAccessibleAt(self: Checker, symbol: Sym, meaning: SymFlags, withExportValue: boolean, at: Enclosing): boolean {
  const meaning2 = meaningFromFlags(meaning, withExportValue);
  return isSymbolAccessible(self, symbol, at, meaning2, false).isAccessible();
}

/** `isTriviallySerializableComputedName` for the computed property name `[name]` in `file`. */
export function isTriviallySerializableComputedNameAt(self: Checker, file: FileId, name: ExprId, at: Enclosing): boolean {
  if (!isEntityNameExpression(checkerHir(self, file), name)) return false;
  const identifier = firstIdentifier(self, file, name);
  if (identifier === null) return false;
  const first = identifier[0];
  return isEntityNameVisible(self, first, null, Meaning.ValueOfName, at, false).isAccessible();
}

/**
 * `exportTypeLinks.Get(symbol).target` of a symbol created by `cloneTypeAsModuleType`, which has its target's
 * flags, name, declarations, parent and exports. Any other symbol is returned unchanged.
 */
function targetOfModuleClone(self: Checker, symbol: Sym): Sym {
  "use inline";
  return self.files.targetOfModuleClone(symbol) ?? symbol;
}

/**
 * The result of `resolveESModuleSymbol` for `originatingImport`, the alias of an `import * as ns` that doesn't
 * resolve to the module symbol itself.
 */
export function moduleClone(self: Checker, originatingImport: Sym): Sym {
  return self.files.moduleClone(originatingImport) ?? originatingImport;
}

export function checkerFlagsOf(self: Checker, symbol: Sym): SymFlags {
  return self.files.flags(targetOfModuleClone(self, symbol));
}

function declsOf(self: Checker, symbol: Sym): List<[FileId, Decl]> {
  return self.files.declsOf(targetOfModuleClone(self, symbol));
}

function checkerNameOf(self: Checker, symbol: Sym): SemaAtom {
  return self.files.symbol(targetOfModuleClone(self, symbol)).name;
}

/** `symbolToString` */
function symbolText(self: Checker, symbol: Sym): Buf {
  if (symbol.equals(self.files.globalThisSymbol)) return Buf.ofText("globalThis");
  const symbol2 = targetOfModuleClone(self, symbol);
  return symbolToString(self, symbol2);
}

/** `symbolToStringEx(symbol, enclosingDeclaration, meaning, SymbolFormatFlagsAllowAnyNodeKind)` */
function symbolToStringEx(self: Checker, symbol: Sym, at: Enclosing, meaning: Meaning): Buf {
  // `lookupSymbolChainWorker`
  const chain =
    (checkerFlagsOf(self, symbol) & SYM_FLAGS_TYPE_PARAMETER) !== 0
      ? pinned(vecOf([symbol]))
      : pinned(symbolChainEx(self, symbol, at, meaning, YieldModuleSymbol.No, EndOfChain.Yes));
  const chain2 = mappedList<Sym, Sym>(chain.all(), item => targetOfModuleClone(self, item));
  // "add neverAsciiEscape for GH#39027"
  const neverAsciiEscape = nodeOfEnclosingDeclaration(self, at) === NODE_FILE;
  return createExpressionFromSymbolChain(self, chain2.all(), at, neverAsciiEscape);
}

/** `enclosingDeclaration`, if it's one of the nodes of `isEnclosingDeclaration` that the source has. */
function nodeOfEnclosingDeclaration(self: Checker, at: Enclosing): Node {
  if (at.fakeScope !== 0 || scopeIdIsNone(at.scope)) return NODE_NONE;
  const hir = checkerHir(self, at.file);
  if (varDeclIdIsSome(at.variable)) return hir.node<VarDeclId>(at.variable, varDeclIdToNode);
  const kind = checkerBound(self, at.file).scopes[at.scope].kind;
  switch (kind.kind) {
    case ScopeKindTag.File:
      return NODE_FILE;
    case ScopeKindTag.Module: {
      const m = kind.value;
      return hir.node<ModuleId>(m, moduleIdToNode);
    }
    case ScopeKindTag.Fn: {
      const f = kind.value;
      return hir.node<FnId>(f, fnIdToNode);
    }
    case ScopeKindTag.Class: {
      const c = kind.value;
      return hir.node<ClassId>(c, classIdToNode);
    }
    case ScopeKindTag.Interface: {
      const i = kind.value;
      return hir.node<InterfaceId>(i, interfaceIdToNode);
    }
    case ScopeKindTag.TypeAlias: {
      const a = kind.value;
      return hir.node<AliasId>(a, aliasIdToNode);
    }
    default:
      return NODE_NONE;
  }
}

/** `getParentOfSymbol` */
function parentOfSymbol(self: Checker, symbol: Sym): Sym | null {
  "use inline";
  return self.files.parentOfSymbol(targetOfModuleClone(self, symbol));
}

/** `core.Some(symbol.Declarations, hasNonGlobalAugmentationExternalModuleSymbol)` */
export function isExternalModuleSymbol(self: Checker, symbol: Sym): boolean {
  return listDeref<Sym>(self.files.parts(targetOfModuleClone(self, symbol))).some(x => isExternalModulePart(self, x));
}

/** `isExternalModuleSymbol` for the symbol bound by a single file. */
function isExternalModulePart(self: Checker, part: Sym): boolean {
  const files = self.files;
  const found = files.symbol(part).decls.some(item => {
    if (item.kind === DeclKind.File) {
      // `IsExternalOrCommonJSModule`, which is false for a JSON file.
      return files.module(part.file).isModule() && checkerHir(self, part.file).kind !== FileKind.Json;
    }
    if (item.kind === DeclKind.Module) {
      const m = item.value;
      const list = checkerHir(self, part.file).modules;
      if ((list !== null ? list.all() : [])[m].name.kind === ModuleNameKind.String) return true;
      return false;
    }
    return false;
  });
  return found;
}

/** `getMergedSymbol(symbol.ExportSymbol)` */
function exportSymbolOf(self: Checker, symbol: Sym): Sym | null {
  const id = self.files.symbol(symbol).exportSymbol;
  return symbolIdIsSome(id) ? self.files.sym(symbol.file, id) : null;
}

/** `GetSourceFileOfModule` */
function sourceFileOfModule(self: Checker, symbol: Sym): FileId | null {
  if (symbol.equals(self.files.globalThisSymbol)) return null;
  const files = self.files;
  const parts = files.parts(targetOfModuleClone(self, symbol));
  // `SetValueDeclaration`: other kinds of value declarations take precedence over modules.
  // `GetNonAugmentationDeclaration`
  const meaning = (SYM_FLAGS_VALUE & ~SYM_FLAGS_VALUE_MODULE) >>> 0;
  const result = listDeref<Sym>(parts).find(item => (files.symbol(item).flags & meaning) !== 0) ?? null;
  let sym: Sym | null;
  if (result !== null) {
    sym = result;
  } else {
    const meaning = SYM_FLAGS_VALUE_MODULE;
    sym = listDeref<Sym>(parts).find(item => (files.symbol(item).flags & meaning) !== 0) ?? null;
  }
  const isExternalModulePart2 = sym ?? listDeref<Sym>(parts).find(item => !isExternalModulePart(self, item)) ?? null;
  return isExternalModulePart2 !== null ? isExternalModulePart2.file : null;
}

/** `core.FirstNonNil(symbol.Declarations, c.getExternalModuleContainer)` */
function externalModuleContainerOfSymbol(self: Checker, symbol: Sym): Sym | null {
  if (symbol.equals(self.files.globalThisSymbol)) return null;
  const declarations = self.files.declsOf(targetOfModuleClone(self, symbol));
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: Sym | null = null;
  for (const item of all) {
    const file = item[0];
    const scope = checkerBound(self, file).scopeOfDeclaration(checkerHir(self, file), item[1]);
    const moduleContainer = externalModuleContainer(self, file, scope);
    if (moduleContainer !== null) {
      found = moduleContainer;
      break;
    }
  }
  return found;
}

/** `getExternalModuleContainer` */
function externalModuleContainer(self: Checker, file: FileId, scope: ScopeId): Sym | null {
  const files = self.files;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  while (scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    const kind = s.kind;
    if (kind.kind === ScopeKindTag.Module) {
      const m = kind.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      if (moduleName.kind !== ModuleNameKind.Ident && symbolIdIsSome(s.symbol)) return files.sym(file, s.symbol);
    }
    scope = s.parent;
  }
  return files.module(file).isModule() ? files.fileSymbol(file) : null;
}

/** `getSymbolIfSameReference(a, b) != nil` */
export function isSameReference(self: Checker, a: Sym, b: Sym): boolean {
  "use inline";
  return equalsAliasTarget(mergedResolvedSymbol(self, a), mergedResolvedSymbol(self, b));
}

/** `compareSymbols`: by the position of their first declaration. */
export function compareSymbolsOfChain(self: Checker, a: Sym, b: Sym): int {
  const all = listDeref<[FileId, Decl]>(declsOf(self, a));
  let x: [i32, [boolean, u32, u32]];
  if (all.length > 0) {
    const file = all[0][0];
    const decl = all[0][1];
    const start = declarationNameStart(self, file, decl) ?? 0;
    x = [0, positionInProgramOrder(self, file, start)];
  } else {
    x = [1, [false, 0, 0]];
  }
  const decls = listDeref<[FileId, Decl]>(declsOf(self, b));
  let x2: [i32, [boolean, u32, u32]];
  if (decls.length > 0) {
    const file = decls[0][0];
    const decl = decls[0][1];
    const start = declarationNameStart(self, file, decl) ?? 0;
    x2 = [0, positionInProgramOrder(self, file, start)];
  } else {
    x2 = [1, [false, 0, 0]];
  }
  const x3 = x[0];
  const x4 = x2[0];
  const pair = x[1];
  const pair2 = x2[1];
  const pairX = pair[0];
  const x5 = pair2[0];
  const x6 = pair[1];
  const x7 = pair2[1];
  const x8 = pair[2];
  const x9 = pair2[2];
  const order = orderOf(x3, x4) || bitOf(pairX) - bitOf(x5) || orderOf(x6, x7) || orderOf(x8, x9);
  return order !== 0 ? order : symCmp(a, b);
}

function compareSymbolChains(self: Checker, a: Lasting<Sym[]>, b: Lasting<Sym[]>): int {
  let order = orderOf(a.length, b.length);
  const count = Math.min(a.length, b.length);
  for (let i = 0; i < count; i++) {
    const item = a[i];
    const item2 = b[i];
    order = order !== 0 ? order : compareSymbolsOfChain(self, item, item2);
  }
  return order;
}

/** `GetFirstIdentifier`: the name and its position. */
function firstIdentifier(self: Checker, file: FileId, e: ExprId): [SemaAtom, u32] | null {
  const hir = checkerHir(self, file);
  const first = hir.exprs[hirFirstIdentifier(hir, e)];
  const kind = first.kind;
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return [name, first.pos];
  }
  return null;
}

/** The statement of the declaration `decl`, or the statement that contains an import or an export specifier. */
function statementOf(self: Checker, file: FileId, decl: Decl): StmtId | null {
  const hir = checkerHir(self, file);
  let i: ImportId;
  switch (decl.kind) {
    case DeclKind.ImportDefault:
      i = decl.value;
      break;
    case DeclKind.ImportNamespace:
      i = decl.value;
      break;
    case DeclKind.ImportSpec: {
      const s = decl.value;
      return stmtIdSome(hir.imports[hir.importSpecs[s].import_].stmt);
    }
    case DeclKind.ExportSpec: {
      const s = decl.value;
      return stmtIdSome(hir.exports[hir.exportSpecs[s].export_].stmt);
    }
    case DeclKind.ExportExpr:
    case DeclKind.UmdGlobal:
      return null;
    default:
      return filesStatementOfDeclaration(self.files, file, decl);
  }
  return stmtIdSome(hir.imports[i].stmt);
}

/** `isDeclarationVisible` for a statement container: a file, a namespace's block, or anything else. */
function isContainerVisible(self: Checker, file: FileId, container: Parent): boolean {
  "use inline";
  if (container.kind === ParentKind.File) return true;
  if (container.kind === ParentKind.Module) return isDeclarationVisible(self, file, { kind: DeclKind.Module, value: container.value });
  return false;
}

/** `IsImplicitlyExportedJSDocDeclaration` for a type alias or a namespace with `flags` in `container`. */
function isImplicitlyExportedJsdocDeclaration(self: Checker, file: FileId, flags: Flags, container: Parent): boolean {
  const module = self.files.module(file);
  return (flags & FLAGS_REPARSED) !== 0 && container.kind === ParentKind.File && (module.isModule() || module.facts.hasCommonjsIndicator);
}

/** `isDeclarationVisible` */
function isDeclarationVisible(self: Checker, file: FileId, decl: Decl): boolean {
  // One cache entry per binding name, whichever kind of declaration it is.
  const decl2: Decl = decl.kind === DeclKind.Param || decl.kind === DeclKind.Require ? { kind: DeclKind.Var, value: decl.value } : decl;
  const decl22: Decl = decl2;
  const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
  fileIdHash(file, state);
  declHash_126(decl22, state);
  const x = self.emitResolverLinks.visibility.rows.places.find(state.finish(), i => {
    const key = self.emitResolverLinks.visibility.rows.keys.room[i];
    return key[0] === file && equalsDecl(key[1], decl22);
  });
  if (x !== null) {
    const known = self.emitResolverLinks.visibility.rows.values.room[x];
    return known;
  }
  const isVisible = determineIfDeclarationIsVisible(self, file, decl22);
  self.emitResolverLinks.visibility.insert([file, decl22], isVisible);
  return isVisible;
}

/** `determineIfDeclarationIsVisible` */
function determineIfDeclarationIsVisible(self: Checker, file: FileId, decl: Decl): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let flags: u32;
  let container: Parent;
  switch (decl.kind) {
    case DeclKind.File:
    case DeclKind.UmdGlobal:
    case DeclKind.TypeParam:
      return true;
    case DeclKind.Var: {
      const pat = decl.value;
      const item = bound.patParent[pat];
      matched2: {
        let outer: PatId;
        switch (item.kind) {
          case PatParentKind.Prop:
            outer = item.first;
            break;
          case PatParentKind.Elem:
            outer = item.first;
            break;
          case PatParentKind.Param: {
            const p = item.value;
            return isFunctionVisible(self, file, bound.paramFn[p]);
          }
          case PatParentKind.None:
            return false;
          case PatParentKind.Var: {
            const d = item.value;
            const kind = hir.pats[pat].kind;
            const isEmpty =
              kind.kind === PatKindTag.Object ? kind.value.isEmpty() : kind.kind === PatKindTag.Array ? kind.value.isEmpty() : false;
            const statement = bound.varStmt[d];
            if (isEmpty || stmtIdIsNone(statement)) return false;
            // `GetDeclarationContainer`: the declarations in a loop header belong to the loop's container.
            const boundContainer = bound.parentOfStmt(statement);
            let container2: Parent;
            done: {
              if (boundContainer.kind === ParentKind.Stmt) {
                const loopStatement = boundContainer.value;
                const kind = hir.stmts[loopStatement].kind;
                if (kind.kind === StmtKindTag.For || kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
                  container2 = bound.parentOfStmt(loopStatement);
                  break done;
                }
              }
              container2 = boundContainer;
            }
            flags = hir.varDecls[d].flags;
            container = container2;
            break matched2;
          }
        }
        return isDeclarationVisible(self, file, { kind: DeclKind.Var, value: outer });
      }
      break;
    }
    case DeclKind.Fn:
    case DeclKind.Class:
    case DeclKind.Interface:
    case DeclKind.Alias:
    case DeclKind.Enum:
    case DeclKind.Module:
    case DeclKind.ImportEquals: {
      const statement = statementOf(self, file, decl);
      if (statement === null) return false;
      flags = bound.modifierFlags(hir, decl);
      container = bound.parentOfStmt(statement);
      break;
    }
    case DeclKind.ExportSpec: {
      const statement = statementOf(self, file, decl);
      if (statement === null) return false;
      const kind = hir.stmts[statement].kind;
      if (kind.kind !== StmtKindTag.ExportNamed) return false;
      const export_ = kind.value;
      return !hir.exports[export_].hasModuleSpecifier && isContainerVisible(self, file, bound.parentOfStmt(statement));
    }
    default:
      return false;
  }
  const isModule = self.files.module(file).isModule();
  if (isImplicitlyExportedJsdocDeclaration(self, file, flags, container)) return true;
  if (decl.kind === DeclKind.Module) {
    if (isExternalModuleAugmentation(self, file, decl.value)) return true;
  }
  let isInAmbientBlock: boolean = false;
  if (container.kind === ParentKind.Module) {
    const enclosingModule = container.value;
    const list = hir.modules;
    if (
      ((list !== null ? list.all() : [])[enclosingModule].flags & FLAGS_AMBIENT) >>> 0 === FLAGS_AMBIENT ||
      hir.kind === FileKind.Declaration
    ) {
      isInAmbientBlock = true;
    }
  }
  // `IsGlobalSourceFile`
  if ((flags & FLAGS_EXPORT) === 0 && !(isInAmbientBlock && decl.kind !== DeclKind.ImportEquals))
    return container.kind === ParentKind.File && !isModule;
  return isContainerVisible(self, file, container);
}

/** `isDeclarationVisible` for a function-like node. A type node is assumed to be in a visible position. */
function isFunctionVisible(self: Checker, file: FileId, f: FnId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[f].owner;
  switch (owner.kind) {
    case FnOwnerKind.Stmt:
      return isDeclarationVisible(self, file, { kind: DeclKind.Fn, value: f });
    case FnOwnerKind.Member: {
      const m = owner.value;
      const kind = hir.members[m].kind;
      const isSignature =
        kind === MemberKind.Constructor ||
        kind === MemberKind.CallSignature ||
        kind === MemberKind.ConstructSignature ||
        kind === MemberKind.IndexSignature;
      if (!isSignature && (hir.members[m].flags & (FLAGS_PRIVATE | FLAGS_PROTECTED)) !== 0) return false;
      const item = bound.memberOwner[m];
      switch (item.kind) {
        case MemberOwnerKind.Class:
          return isDeclarationVisible(self, file, { kind: DeclKind.Class, value: item.value });
        case MemberOwnerKind.Interface:
          return isDeclarationVisible(self, file, { kind: DeclKind.Interface, value: item.value });
        case MemberOwnerKind.TypeLiteral:
          return true;
        case MemberOwnerKind.None:
          return false;
      }
      unreachable();
    }
    case FnOwnerKind.Type:
      return true;
    case FnOwnerKind.Expr:
    case FnOwnerKind.None:
      return false;
  }
}

/**
 * `hasVisibleDeclarations`: returns `null` if some declaration of `symbol` isn't visible and can't be made
 * visible, otherwise the statements that must be emitted to make it visible. `paints` is
 * `shouldComputeAliasToMakeVisible`.
 */
function hasVisibleDeclarations(self: Checker, symbol: Sym, paints: boolean): Pinned<Vec<[FileId, StmtId]>> | null {
  const aliases = pinned(new Vec<[u32, u32]>());
  const flags = checkerFlagsOf(self, symbol);
  for (const [file, decl] of listDeref<[FileId, Decl]>(declsOf(self, symbol))) {
    if (isDeclarationVisible(self, file, decl)) continue;
    const hir = checkerHir(self, file);
    const bound = checkerBound(self, file);
    let statement: StmtId;
    matched: {
      let pat: PatId;
      switch (decl.kind) {
        case DeclKind.ImportDefault:
        case DeclKind.ImportNamespace:
        case DeclKind.ImportSpec:
        case DeclKind.ImportEquals:
        case DeclKind.Fn:
        case DeclKind.Class:
        case DeclKind.Interface:
        case DeclKind.Alias:
        case DeclKind.Enum:
        case DeclKind.Module: {
          // `getAnyImportSyntax`, `IsLateVisibilityPaintedStatement`
          if ((bound.modifierFlags(hir, decl) & FLAGS_EXPORT) !== 0) return null;
          const stmtId = statementOf(self, file, decl);
          if (stmtId === null) return null;
          statement = stmtId;
          break matched;
        }
        case DeclKind.Var:
          pat = decl.value;
          break;
        case DeclKind.Require:
          pat = decl.value;
          break;
        default:
          return null;
      }
      // `WalkUpBindingElementsAndPatterns`
      const root = rootPattern(bound, pat);
      const item = bound.patParent[root];
      if (item.kind !== PatParentKind.Var) return null;
      const d = item.value;
      const isElement = root !== pat;
      // `const { a } = require("m")` in JavaScript
      let holds: boolean = (flags & SYM_FLAGS_ALIAS) !== 0 && hir.isJs;
      if (holds) {
        const item = bound.patParent[pat];
        const holds2 =
          item.kind === PatParentKind.Prop && item.first === root
            ? true
            : item.kind === PatParentKind.Elem && item.first === root
              ? true
              : false;
        holds = holds2;
      }
      const isImportLike = holds && (hir.varDecls[d].flags & FLAGS_EXPORT) === 0;
      if (isElement && !isImportLike && (flags & SYM_FLAGS_BLOCK_SCOPED_VARIABLE) === 0) return null;
      const boundStatement = bound.varStmt[d];
      // `ast.IsVariableStatement`: not a loop header, and not a catch variable.
      let holds2: boolean = stmtIdIsNone(boundStatement) || hir.stmts[boundStatement].kind.kind !== StmtKindTag.Var;
      if (!holds2) {
        const parentOfStmt = bound.parentOfStmt(boundStatement);
        done2: {
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const loopStatement = parentOfStmt.value;
            const kind = hir.stmts[loopStatement].kind;
            if (kind.kind === StmtKindTag.For || kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
              holds2 = true;
              break done2;
            }
          }
          holds2 = false;
        }
      }
      if (holds2) return null;
      if ((hir.varDecls[d].flags & FLAGS_EXPORT) !== 0) {
        if (isElement) continue;
        return null;
      }
      statement = boundStatement;
    }
    if (!isContainerVisible(self, file, bound.parentOfStmt(statement))) return null;
    if (paints) {
      self.emitResolverLinks.paintVisible(file, decl);
      if (!aliases.all().some(other => other[0] === file && other[1] === statement)) aliases.push([file, statement]);
    }
  }
  return aliases;
}

/**
 * `isEntityNameVisible` for a name that starts with the identifier `first`. `start` is its position in the file of
 * `at`, for `ErrorNode`.
 */
function isEntityNameVisible(
  self: Checker,
  first: SemaAtom,
  start: u32 | null,
  meaning: Meaning,
  at: Enclosing,
  shouldComputeAliasToMakeVisible: boolean,
): Access {
  // With `SymbolFlagsExportValue`, an exported declaration is found as its local symbol. That has only the

  // declarations of this file, also if the export merges with an alias.
  const flags = meaning === Meaning.ValueOfName ? SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE : meaningFlags(meaning);
  const resolve2 = resolve(self, at.file, at.scope, first, flags, false);
  const symbol = resolve2 instanceof ThrownU32AndMemberId ? null : resolve2;
  const access: Pinned<Access> = new Access(
    { kind: AccessibilityKind.NotResolved },
    /* symbolName */ atomText(self, first),
    /* moduleName */ new Buf(),
    /* errorNode */ start !== null ? [start, endOfNameAt(self, at.file, start)] : null,
  );
  if (symbol === null) return access.moved();
  if ((meaning as Meaning) === Meaning.Type && (checkerFlagsOf(self, symbol) & SYM_FLAGS_TYPE_PARAMETER) !== 0)
    return Access.accessible(new Vec<[u32, u32]>());
  const aliases = hasVisibleDeclarations(self, symbol, shouldComputeAliasToMakeVisible);
  if (aliases !== null) return Access.accessible(aliases);
  access.accessibility = { kind: AccessibilityKind.NotAccessible } as Accessibility;
  return access.moved();
}

/** `IsImportRequiredByAugmentation` */
function isImportRequiredByAugmentation(self: Checker, file: FileId, i: ImportId): boolean {
  const import_ = checkerHir(self, file).imports[i];
  const files = self.files;
  if (!files.module(file).isModule()) return false;
  const mode = files.modeOfImport(file, import_.mode);
  const module = files.moduleOfSpecifierAs(file, import_.spec, mode);
  if (module === null) return false;
  // `GetExternalModuleFileFromDeclaration`
  const found =
    listDeref<[FileId, Decl]>(files.declsOf(module)).find(([, decl]) => {
      return decl.kind === DeclKind.File;
    }) ?? null;
  const target = found !== null ? found[0] : null;
  if (!(target !== null && target !== file)) return false;
  // `file.Symbol` is the symbol the binder created. The exports that an `export *` adds come from a merged
  // module's table, which contains the merged symbols themselves.
  const bound = checkerBound(self, file);
  const boundFound = bound.table(bound.symbol(bound.fileSymbol).exports).some(([, id]) => {
    const merged = files.sym(file, id);
    return !merged.equals(new Sym(file, id)) && listDeref<[FileId, Decl]>(files.declsOf(merged)).some(x => x[0] === target);
  });
  return boundFound;
}

/** `getExportsOfSymbol` */
export function exportsOfSymbol(self: Checker, symbol: Sym): ExportsOfSymbol {
  const symbol2 = targetOfModuleClone(self, symbol);
  const files = self.files;
  if (symbol2.equals(files.globalThisSymbol)) return { kind: ExportsOfSymbolKind.OfModule, value: [] };
  if ((files.flags(symbol2) & SYM_FLAGS_MODULE) !== 0) {
    // `getExportsOfModuleWorker`
    return { kind: ExportsOfSymbolKind.OfModule, value: files.exportsOfModule(symbol2) };
  }
  const known = self.emitResolverLinks.exports.lookUp(symbol2);
  if (known !== undefined) {
    return { kind: ExportsOfSymbolKind.Other, value: Rc.another(known.it) };
  }
  const exports = Rc.of<Pinned<Vec<[SemaAtom, Sym]>>, Pinned<Vec<[SemaAtom, Sym]>>>(files.exports(symbol2));
  self.emitResolverLinks.exports.insert(symbol2, Rc.another(exports.it));
  return { kind: ExportsOfSymbolKind.Other, value: exports };
}

/** `getExportsOfSymbol(symbol)[name]` */
export function exportOfSymbol(self: Checker, symbol: Sym, name: SemaAtom): Sym | null {
  const symbol2 = targetOfModuleClone(self, symbol);
  const files = self.files;
  if (!symbol2.equals(files.globalThisSymbol) && (files.flags(symbol2) & SYM_FLAGS_MODULE) !== 0) {
    const exports = files.moduleLinks(symbol2).resolvedExports;
    return exports.get(name);
  }
  const exports = exportsOfSymbol(self, symbol2);
  const atoms = exports.kind === ExportsOfSymbolKind.OfModule ? exports.value : exports.value.it.value.all();
  const found = atoms.find(item => item[0] === name) ?? null;
  return found !== null ? found[1] : null;
}

/** `someSymbolTableInScope`: the tables, innermost first. */
function tablesInScope(self: Checker, at: Enclosing): Vec<Table> {
  if (at.isNone()) return vecOf<Table>([{ kind: TableKind.Globals }]);
  const files = self.files;
  const hir = checkerHir(self, at.file);
  const bound = checkerBound(self, at.file);
  const tables = pinned(new Vec<Table>());
  let scope: ScopeId = at.scope;
  while (scopeIdIsSome(scope)) {
    const s = bound.scopes[scope];
    // `bindFunctionExpression`: a function expression's name isn't in any table. Here it's the only local of a
    // scope around the function's.
    const table = bound.table(s.locals);
    let only: Decl | null;
    if (table.length === 1) {
      const tableOnly = table[0][1];
      const all = bound.symbol(tableOnly).decls;
      only = all.length > 0 ? all[0] : null;
    } else {
      only = null;
    }
    let holdsFunctionName: boolean = false;
    if (only !== null && only.kind === DeclKind.Fn) {
      const f = only.value;
      if (hir.fns[f].kind === FnKind.Expr) holdsFunctionName = true;
    }
    const kind = s.kind;
    matched: {
      arm: {
        switch (kind.kind) {
          case ScopeKindTag.File:
            if (symbolIdIsNone(s.symbol)) break matched;
            break arm;
          case ScopeKindTag.Block:
            if (holdsFunctionName) break matched;
            break;
          case ScopeKindTag.Module:
            break arm;
          case ScopeKindTag.Enum:
            break matched;
          case ScopeKindTag.Class: {
            const class_ = kind.value;
            // "Type parameters are bound into `members` lists so they can merge across declarations"
            const symbol = bound.classSymbol[class_];
            // `IsGlobalSourceFile`: a script's declarations are global.
            // `getClassExpressionNameTable`: the locals of the scope around a named class expression's scope,
            // which comes next.
            tables.push({ kind: TableKind.TypeMembers, value: files.sym(at.file, symbol) });
            break matched;
          }
          case ScopeKindTag.Interface: {
            const interface_ = kind.value;
            const symbol = bound.interfaceSymbol[interface_];
            tables.push({ kind: TableKind.TypeMembers, value: files.sym(at.file, symbol) });
            break matched;
          }
        }
        tables.push({ kind: TableKind.Locals, first: at.file, second: scope });
        break matched;
      }
      tables.push({ kind: TableKind.Locals, first: at.file, second: scope });
      if (symbolIdIsSome(s.symbol)) tables.push({ kind: TableKind.Exports, value: files.sym(at.file, s.symbol) });
    }
    scope = s.parent;
  }
  tables.push({ kind: TableKind.Globals });
  return tables.moved();
}

/**
 * `symbols[name]` exactly as stored in the table: `mergeSymbol` merges into a clone, and a table that isn't merged
 * still has the original.
 */
function lookup(self: Checker, table: Table, name: SemaAtom): Sym | null {
  if (atomIsNone(name)) return null;
  const files = self.files;
  switch (table.kind) {
    case TableKind.Locals: {
      const { first: file, second: scope } = table;
      const bound = checkerBound(self, file);
      const id = bound.lookup(bound.scopes[scope].locals, name);
      return id !== null ? new Sym(file, id) : null;
    }
    case TableKind.TypeMembers: {
      const parameters = pinned(symbolsInTable(self, table));
      const found = parameters.all().find(item => item[0] === name) ?? null;
      // `bindClassLikeDeclaration`: `symbol.Exports[prototypeSymbol.Name] = prototypeSymbol`, and `mergeSymbol`
      // doesn't merge a namespace's value with it.
      return found !== null ? found[1] : null;
    }
    case TableKind.Exports: {
      const symbol = table.value;
      if (name === prototype && (files.flags(symbol) & SYM_FLAGS_CLASS) !== 0) return files.prototypeSymbol;
      const tableSymbol = table.value;
      return files.exportInTable(tableSymbol, name);
    }
    case TableKind.ResolvedExports: {
      const symbol = table.value;
      if (!symbol.equals(files.globalThisSymbol)) return exportOfSymbol(self, symbol, name);
      break;
    }
    case TableKind.Globals:
      break;
  }
  return files.globals.get(name);
}

/** `symbols[symbol.Name]` */
function lookupSymbol(self: Checker, table: Table, symbol: Sym): Sym | null {
  return lookup(self, table, checkerNameOf(self, symbol));
}

/** The symbols of `table`, each with its name in the table. */
function symbolsInTable(self: Checker, table: Table): Vec<[SemaAtom, Sym]> {
  const files = self.files;
  switch (table.kind) {
    case TableKind.Locals: {
      const { first: file, second: scope } = table;
      const bound = checkerBound(self, file);
      const all = bound.table(bound.scopes[scope].locals);
      const vec = pinned(new Vec<[u32, Sym]>());
      vec.reserve(all.length);
      for (const item of all) vec.push([item[0], files.sym(file, item[1])]);
      return vec.moved();
    }
    case TableKind.TypeMembers: {
      const symbol = table.value;
      const parameters = pinned(new Vec<[u32, Sym]>());
      for (const [file, decl] of listDeref<[FileId, Decl]>(declsOf(self, symbol))) {
        const hir = checkerHir(self, file);
        const typeParams = declTypeParamsOfClassOrInterface(decl, hir);
        if (typeParams === null) continue;
        const from = typeParams.start;
        const end = (typeParams.start + typeParams.len) >>> 0;
        for (let i = from; i < end; i++) {
          const parameter = typeParamIdFrom(i);
          const id = checkerBound(self, file).typeParamSymbol[parameter];
          if (symbolIdIsSome(id)) parameters.push([hir.typeParams[parameter].name, new Sym(file, id)]);
        }
      }
      return parameters.moved();
    }
    case TableKind.Exports: {
      const symbol = table.value;
      const iterator = pinned(files.eachExport(symbol));
      const all = pinned(new Vec<[u32, Sym]>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
      return all.moved();
    }
    case TableKind.ResolvedExports: {
      const symbol = table.value;
      if (!symbol.equals(files.globalThisSymbol)) {
        const exports = exportsOfSymbol(self, symbol);
        const atoms = exports.kind === ExportsOfSymbolKind.OfModule ? exports.value : exports.value.it.value.all();
        return vecCopied<[u32, Sym]>(atoms);
      }
      break;
    }
    case TableKind.Globals:
      break;
  }
  return vecCopied<[u32, Sym]>(files.globals.entries.all());
}

/** `getSymbolTableAliases`, each with its name in the table. */
function aliasesInTable(self: Checker, table: Table): Pinned<Rc<Pinned<Vec<[SemaAtom, Sym]>>, Pinned<Vec<[SemaAtom, Sym]>>>> {
  const files = self.files;
  // "Members tables never contain alias symbols; skip entirely."
  if (table.kind === TableKind.TypeMembers) return Rc.default(vecAtomAtomAndSymDefault);
  const table2: Table =
    table.kind === TableKind.ResolvedExports && table.value.equals(files.globalThisSymbol) ? { kind: TableKind.Globals } : table;
  const table22: Table = table2;
  // "Locals tables are small and per-scope, so they are filtered but not cached."
  const isCached = table22.kind !== TableKind.Locals;
  if (isCached) {
    const state: Pinned<FxHasher> = fxBuildHasherBuildHasher();
    tableHash_99(table22, state);
    const equalsErrorsDeclarationEmitTable2 = self.aliasesInTables.byTable.rows.places.find(state.finish(), i =>
      equalsTable(self.aliasesInTables.byTable.rows.keys.room[i], table22),
    );
    if (equalsErrorsDeclarationEmitTable2 !== null) {
      const known = self.aliasesInTables.byTable.rows.values.room[equalsErrorsDeclarationEmitTable2];
      return Rc.another(known.it);
    }
  }
  let aliases: Pinned<Vec<[SemaAtom, Sym]>>;
  if (table22.kind === TableKind.ResolvedExports) {
    const symbol = table22.value;
    const exports = exportsOfSymbol(self, symbol);
    const atoms = exports.kind === ExportsOfSymbolKind.OfModule ? exports.value : exports.value.it.value.all();
    const all = pinned(new Vec<[u32, Sym]>());
    for (const atom of atoms) {
      if ((files.flags(atom[1]) & SYM_FLAGS_ALIAS) >>> 0 !== SYM_FLAGS_ALIAS) continue;
      all.push(atom);
    }
    aliases = all;
  } else if (table22.kind === TableKind.Globals) {
    const all = files.globals.entries.all();
    const vec = pinned(new Vec<[u32, Sym]>());
    for (const item of all) {
      if ((files.flags(item[1]) & SYM_FLAGS_ALIAS) >>> 0 !== SYM_FLAGS_ALIAS) continue;
      vec.push(item);
    }
    aliases = vec;
  } else {
    const symbols = pinned(symbolsInTable(self, table22));
    symbols.retain(entry => (files.flags(entry[1]) & SYM_FLAGS_ALIAS) >>> 0 === SYM_FLAGS_ALIAS);
    aliases = symbols;
  }
  const aliases2 = Rc.of<Pinned<Vec<[SemaAtom, Sym]>>, Pinned<Vec<[SemaAtom, Sym]>>>(aliases);
  if (isCached) self.aliasesInTables.byTable.insert(table22, Rc.another(aliases2.it));
  return aliases2;
}

/** `getAccessibleSymbolChain`. Empty if there's none. */
function accessibleSymbolChain(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
): Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>> {
  "use inline";
  const visited = pinned(new Vec<[Sym, Table]>());
  return accessibleSymbolChainEx(self, symbol, at, meaning, visited);
}

/** `getAccessibleSymbolChainEx`. `visited` is `visitedSymbolTablesMap`. */
function accessibleSymbolChainEx(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
  visited: Pinned<Vec<[Sym, Table]>>,
): Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>> {
  // A result found past a synthetic block's locals is valid only for that block.
  const isCached = self.emitResolverLinks.fakeLocals.length === 0;
  const { file: key, scope: key2 } = at;
  if (isCached) {
    const known = self.emitResolverLinks.chains.lookUp([symbol, key, key2, meaning]);
    if (known !== undefined) {
      return Rc.another(known.it);
    }
  }
  let result: Pinned<Vec<Sym>> = new Vec<Sym>();
  for (const table of tablesInScope(self, at).all()) {
    result = chainFromTable(self, symbol, at, meaning, table, false, visited);
    if (result.length !== 0) break;
  }
  const result2 = Rc.of<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>(result);
  if (isCached) self.emitResolverLinks.chains.insert([symbol, key, key2, meaning], Rc.another(result2.it));
  return result2;
}

/** `getAccessibleSymbolChainFromSymbolTable` */
function chainFromTable(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
  table: Table,
  ignoresQualification: boolean,
  visited: Pinned<Vec<[Sym, Table]>>,
): Vec<Sym> {
  if (visited.all().some(other => other[0].equals(symbol) && equalsTable(other[1], table))) return new Vec<Sym>();
  visited.push([symbol, table]);
  const result = pinned(trySymbolTable(self, symbol, at, meaning, table, ignoresQualification, visited));
  visited.retain(given => !(given[0].equals(symbol) && equalsTable(given[1], table)));
  return result.moved();
}

/** `trySymbolTable` */
function trySymbolTable(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
  table: Table,
  ignoresQualification: boolean,
  visited: Pinned<Vec<[Sym, Table]>>,
): Vec<Sym> {
  const res = lookupSymbol(self, table, symbol);
  if (res !== null && isAccessible(self, symbol, at, meaning, res, null, ignoresQualification, visited)) return vecOf<Sym>([symbol]);
  const candidates = pinned(new Vec<Pinned<Vec<Sym>>>());
  const exportSymbol = res !== null ? exportSymbolOf(self, res) : null;
  if (exportSymbol !== null && isAccessible(self, symbol, at, meaning, exportSymbol, null, ignoresQualification, visited))
    candidates.push(vecOf<Sym>([symbol]));
  for (const alias of aliasesToTry(self, table, at, ignoresQualification).all()) {
    // While a message is printed, `resolveAlias` reports the errors of an alias that isn't checked.
    if (self.serializationLevel !== 0) noteAliasLookedUp(self, alias);
    const resolved = resolveAliasOrUnknown(self, alias);
    if (resolved === null) continue;
    const candidate = pinned(candidateListForSymbol(self, symbol, at, meaning, alias, resolved, ignoresQualification, visited));
    if (candidate.length !== 0) candidates.push(candidate);
  }
  if (candidates.length !== 0) {
    // The first of the shortest chains.
    sharedSortBy<Pinned<Vec<Sym>>>(candidates.all(), (a, b) => compareSymbolChains(self, a.all(), b.all()));
    return candidates.swapRemove(0).moved();
  }
  if (table.kind === TableKind.Globals) {
    const globalThis = self.files.globalThisSymbol;
    return candidateListForSymbol(self, symbol, at, meaning, globalThis, globalThis, ignoresQualification, visited);
  }
  return new Vec<Sym>();
}

/** The aliases of `table` that `trySymbolTable` resolves. `isLocalNameLookup` is `!ignoresQualification`. */
function aliasesToTry(self: Checker, table: Table, at: Enclosing, ignoresQualification: boolean): Vec<Sym> {
  const isInModule = !at.isNone() && checkerHir(self, at.file).hasModuleSyntax;
  const aliases = pinned(new Vec<Sym>());
  const rc = aliasesInTable(self, table);
  const all = rc.it.value.all();
  for (const [name, alias] of all) {
    if (name === export_equals || name === KNOWN_default) continue;
    const decls = declsOf(self, alias);
    // `isUMDExportSymbol`
    if (isInModule) {
      const decls2 = listDeref<[FileId, Decl]>(decls);
      const fileId = decls2.length > 0 ? decls2[0] : null;
      if (fileId !== null && fileId[1].kind === DeclKind.UmdGlobal) continue;
    }
    // `isNamespaceReexportDeclaration`, `KindExportSpecifier`
    let holds = !ignoresQualification;
    if (holds) {
      holds = listDeref<[FileId, Decl]>(decls).some(([, x2]) => {
        return x2.kind === DeclKind.ExportStarAs || x2.kind === DeclKind.ExportSpec;
      });
    }
    if (holds) continue;
    aliases.push(alias);
  }
  return aliases.moved();
}

/**
 * `getAccessibleSymbolChain(property, enclosingDeclaration, SymbolFlagsNone, ..)`. A property isn't in any table,
 * so the chain is an alias that resolves to it.
 */
export function accessibleAliasOfProperty(self: Checker, property: Pinned<Prop>, at: Enclosing): Sym | null {
  // `isPropertyOrMethodDeclarationSymbol`
  const source = property.source;
  if (source.kind === PropSourceKind.Symbol) {
    const symbol = source.value;
    const list = pinned(membersOfSymbol(self, symbol));
    let holds = list.length !== 0;
    if (holds) {
      holds = list.all().every(([file, member]) => {
        const isInClass = checkerBound(self, file).memberOwner[member].kind === MemberOwnerKind.Class;
        const kind = checkerHir(self, file).members[member].kind;
        return (
          kind === MemberKind.Getter ||
          kind === MemberKind.Setter ||
          ((kind === MemberKind.Property || kind === MemberKind.Method) && isInClass)
        );
      });
    }
    if (holds) return null;
  } else if (source.kind === PropSourceKind.Literal) {
    const { first: file, second: literalProp } = source;
    const kind = checkerHir(self, file).props[literalProp].kind;
    if (kind === PropKind.Method || kind === PropKind.Getter || kind === PropKind.Setter) return null;
  }
  for (const table of tablesInScope(self, at).all()) {
    const candidates = pinned(new Vec<Sym>());
    for (const alias of aliasesToTry(self, table, at, false).all()) {
      const holds =
        propertyOfAlias(self, alias)?.equals(property) === true &&
        canQualifySymbol(self, at, alias, Meaning.None, pinned(new Vec<[Sym, Table]>()));
      if (holds) candidates.push(alias);
    }
    sharedSortBy(candidates.all(), (given, given2) => compareSymbolsOfChain(self, given, given2));
    if (candidates.length > 0) {
      const first = candidates.room[0];
      return first;
    }
  }
  return null;
}

/** `resolveAlias`. Returns `null` for a property, which has no `Sym`. */
function resolveAliasOrUnknown(self: Checker, alias: Sym): Sym | null {
  const aliasTarget = resolveAlias(self, alias);
  switch (aliasTarget.kind) {
    case AliasTargetKind.Symbol:
      return aliasTarget.value;
    case AliasTargetKind.Property:
      return null;
    case AliasTargetKind.Unknown:
      return self.files.unknownSymbol;
  }
}

/** `getCandidateListForSymbol` */
function candidateListForSymbol(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
  fromTable: Sym,
  resolved: Sym,
  ignoresQualification: boolean,
  visited: Pinned<Vec<[Sym, Table]>>,
): Vec<Sym> {
  if (isAccessible(self, symbol, at, meaning, fromTable, resolved, ignoresQualification, visited)) return vecOf<Sym>([fromTable]);
  const fromExports = pinned(
    chainFromTable(self, symbol, at, meaning, { kind: TableKind.ResolvedExports, value: resolved }, true, visited),
  );
  if (fromExports.length === 0 || !canQualifySymbol(self, at, fromTable, meaningLeft(meaning), visited)) return new Vec<Sym>();
  const chain = pinned(vecOf([fromTable]));
  chain.add(fromExports.all());
  return chain.moved();
}

/** `isAccessible` */
function isAccessible(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
  fromTable: Sym,
  resolved: Sym | null,
  ignoresQualification: boolean,
  visited: Pinned<Vec<[Sym, Table]>>,
): boolean {
  "use inline";
  const merged = self.files.canonical(fromTable);
  if (!symbol.equals(merged) && !(resolved !== null && resolved.equals(symbol))) return false;
  return !isExternalModuleSymbol(self, fromTable) && (ignoresQualification || canQualifySymbol(self, at, merged, meaning, visited));
}

/** `canQualifySymbol` */
function canQualifySymbol(self: Checker, at: Enclosing, fromTable: Sym, meaning: Meaning, visited: Pinned<Vec<[Sym, Table]>>): boolean {
  if (!needsQualification(self, fromTable, at, meaning)) return true;
  const parent = parentOfSymbol(self, fromTable);
  if (parent !== null) {
    const rc = accessibleSymbolChainEx(self, parent, at, meaningLeft(meaning), visited);
    return rc.it.value.length !== 0;
  }
  return false;
}

/** `needsQualification` */
function needsQualification(self: Checker, symbol: Sym, at: Enclosing, meaning: Meaning): boolean {
  const name = checkerNameOf(self, symbol);
  const all = self.emitResolverLinks.fakeLocals.all();
  for (const [local, flags, found] of all) {
    if (local === name && found !== null && found.equals(symbol)) return false;
    if (local === name && (flags & meaningFlags(meaning)) !== 0) return true;
  }
  for (const table of tablesInScope(self, at).all()) {
    const found = lookupSymbol(self, table, symbol);
    if (found === null) continue;
    const canonical = self.files.canonical(found);
    if (canonical.equals(symbol)) return false;
    const flags = checkerFlagsOf(self, canonical);
    let resolvesAlias: boolean = (flags & SYM_FLAGS_ALIAS) !== 0;
    if (resolvesAlias) {
      resolvesAlias = !listDeref<[FileId, Decl]>(declsOf(self, canonical)).some(x => {
        return x[1].kind === DeclKind.ExportSpec;
      });
    }
    // `getSymbolFlags(resolveAlias(symbolFromSymbolTable))`: anything merged with the alias doesn't count.
    // `unknownSymbol` is a property.
    const flags2 = resolvesAlias ? (flagsOfAliasTarget(self, canonical) ?? SYM_FLAGS_PROPERTY) : flags;
    if ((flags2 & meaningFlags(meaning)) !== 0) return true;
  }
  return false;
}

/** `getAliasForSymbolInContainer` */
function aliasForSymbolInContainer(self: Checker, container: Sym, symbol: Sym): Sym | null {
  if (parentOfSymbol(self, symbol)?.equals(container) === true) return symbol;
  if (container.equals(self.files.globalThisSymbol)) return null;
  const equals = self.files.export(container, export_equals);
  if (equals !== null && isSameReference(self, equals, symbol)) return container;
  const name = checkerNameOf(self, symbol);
  const quick = exportOfSymbol(self, container, name);
  if (quick !== null && isSameReference(self, quick, symbol)) return quick;
  const exports = exportsOfSymbol(self, container);
  const same = pinned(new Vec<Sym>());
  const atoms = exports.kind === ExportsOfSymbolKind.OfModule ? exports.value : exports.value.it.value.all();
  for (const [, exported] of atoms) if (isSameReference(self, exported, symbol)) same.push(exported);
  const all = same.all();
  let best: Sym | null = null;
  for (const item of all) {
    const sym: Sym = best === null ? item : compareSymbolsOfChain(self, best, item) > 0 ? item : best;
    best = sym;
  }
  return best;
}

/** `getAlternativeContainingModules` */
function alternativeContainingModules(self: Checker, symbol: Sym, at: Enclosing): Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>> {
  const k = at.file;
  const known = self.emitResolverLinks.containingModules.lookUp([symbol, k]);
  if (known !== undefined) {
    return Rc.another(known.it);
  }
  const files = self.files;
  let results: Pinned<Vec<Sym>> = new Vec<Sym>();
  // `resolveExternalModuleName(enclosingDeclaration, importRef)`: the location isn't a specifier, so the module
  // is resolved in the file's default mode. An import that was resolved in another mode (`module: commonjs` with
  // `bundler`) isn't found.
  const mode = self.files.defaultResolutionModeForFile(at.file);
  for (const specifier of checkerBound(self, at.file).specifiers) {
    const module = files.moduleOfSpecifierAs(at.file, specifier, mode);
    if (module !== null && aliasForSymbolInContainer(self, module, symbol) !== null) results.push(module);
  }
  if (results.length === 0) {
    // In a build the trees of a module go behind the last file that imports it.
    if (files.codeGraph.isCompileBuild) return Rc.default(vecSymDefault);
    results = modulesThatExport(self, symbol);
  }
  const results2 = Rc.of<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>(results);
  self.emitResolverLinks.containingModules.insert([symbol, at.file], Rc.another(results2.it));
  return results2;
}

/**
 * Returns the modules in which `aliasForSymbolInContainer` finds `symbol`, in the order of
 * `c.program.SourceFiles()`. tsgo searches every module's exports for each symbol that no import of the file
 * exports, which is quadratic in a program whose files mention types they don't import. Here the first search
 * builds an index of the exports.
 */
function modulesThatExport(self: Checker, symbol: Sym): Vec<Sym> {
  const files = self.files;
  const index = exportingModules(self);
  const positions = pinned(new Vec<u32>(64));
  const resolvedSymbol = mergedResolvedSymbol(self, symbol);
  if (resolvedSymbol.kind === AliasTargetKind.Symbol) {
    const target = resolvedSymbol.value;
    const equals = index.byTarget.lookUp(target);
    const all: Lasting<Pinned<Vec<u32>>[]> = equals !== undefined ? [equals] : [];
    for (const part of all) {
      for (const item of part.all()) positions.push(item);
    }
  } else {
    // The index only has the exports that resolve to a symbol.
    const iterator = pinned(index.positions.iter<u32, u32>());
    for (let next: [FileId, u32] | null = iterator.next(); next !== null; next = iterator.next()) {
      const [file, position] = next;
      const module = files.fileSymbol(file);
      if (aliasForSymbolInContainer(self, module, symbol) !== null) positions.push(position);
    }
  }
  // The module that declares the symbol counts whether it exports it or not.
  const parent = parentOfSymbol(self, symbol);
  if (parent !== null && parent.equals(files.fileSymbol(parent.file))) {
    const position = index.positions.lookUp(parent.file);
    if (position !== undefined) {
      positions.push(position);
    }
  }
  sortPart(positions.room, 0, positions.length, (x, y) => orderOf(x, y));
  positions.dedup((x, y) => x === y);
  const modules = mappedList<u32, Sym>(positions.all(), item => files.fileSymbol(files.order[item]));
  // The file being checked is searched even if it's a leaf.
  const file = self.task.file;
  if (file !== null && files.module(file).isLeaf && files.module(file).facts.hasModuleSyntax) {
    const module = files.fileSymbol(file);
    if (aliasForSymbolInContainer(self, module, symbol) !== null) {
      const order = files.order;
      const own = positionFrom(0, order.length, i => order[i] === file);
      modules.insert(
        partitionPoint(positions.room, 0, positions.length, given => orderOfOptions(given, own, (x, y) => orderOf(x, y)) < 0),
        module,
      );
    }
  }
  return modules.moved();
}

/** True if `exportingModules` resolves the exports of `file`. */
export function isSearchedForExports(self: Checker, file: FileId): boolean {
  "use inline";
  const module = self.files.module(file);
  // A leaf file doesn't export aliases. The task that checks it frees its HIR (`Files.freeTree`).
  return !module.isLeaf && module.facts.hasModuleSyntax;
}

/**
 * The first call for the program builds the index.
 *
 * Resolving an export can close a cycle, and what the index says of that export depends on where the cycle was
 * entered. So the index of a task that was discarded isn't kept. The recheck builds it again and enters the same
 * cycles, this time from the first file that leads there. What a discarded task prints is dropped, so it gets an
 * empty index.
 */
function exportingModules(self: Checker): Pinned<ExportingModules> {
  const program = self.p;
  const index = program.exportingModulesAt[0];
  if (index !== null) return index;
  if (wasDiscarded(self)) return program.noExportingModules;
  const files = self.files;
  const stoppedAt = program.exportingModulesStoppedAtAt[0];
  if (stoppedAt < files.order.length) {
    const file = files.order[stoppedAt];
    if (!self.task.isTrustedAboutEveryCycle()) {
      addExportsOfModule(self, pinned(ExportingModules.default()), file, stoppedAt);
      if (wasDiscarded(self)) return program.noExportingModules;
    }
  }
  const index2 = pinned(ExportingModules.default());
  let position: u32 = 0;
  const count = Math.trunc((files.order.length + MODULES_READ_IN_A_TASK - 1) / MODULES_READ_IN_A_TASK);
  for (let i = 0; i < count; i++) {
    const from = i * MODULES_READ_IN_A_TASK;
    const to = Math.min(i * MODULES_READ_IN_A_TASK + MODULES_READ_IN_A_TASK, files.order.length);
    const modules = subarray(files.order, from, to);
    using reading = pinned(ReadingTask.begin());
    for (const file of modules) {
      addExportsOfModule(self, index2, file, position);
      if (wasDiscarded(self)) {
        program.exportingModulesStoppedAtAt[0] = position;
        return program.noExportingModules;
      }
      position = (position + 1) >>> 0;
    }
  }
  makeOnce(program.exportingModulesAt, 0, () => index2);
  return program.exportingModulesAt[0]!;
}

const MODULES_READ_IN_A_TASK: usize = 0x400;

function addExportsOfModule(self: Checker, index: Pinned<ExportingModules>, file: FileId, position: u32): void {
  if (wasDiscarded(self) || !isSearchedForExports(self, file)) return;
  const files = self.files;
  index.positions.insert(file, position);
  const module = files.fileSymbol(file);
  const equals = files.export(module, export_equals);
  const exports = exportsOfSymbol(self, module);
  const all: Lasting<Sym[]> = equals !== null ? [equals] : [];
  const atoms: Lasting<[SemaAtom, Sym][]> = exports.kind === ExportsOfSymbolKind.OfModule ? exports.value : exports.value.it.value.all();
  for (const exported of all) {
    const resolvedSymbol = mergedResolvedSymbol(self, exported);
    if (resolvedSymbol.kind === AliasTargetKind.Symbol) {
      const target = resolvedSymbol.value;
      const positions = index.byTarget.getOrInsertWith(target, () => new Vec<u32>(64));
      if (!(positions.length > 0 && positions.room[positions.length - 1] === position)) positions.push(position);
    }
  }
  for (const [, exported] of atoms) {
    const resolvedSymbol = mergedResolvedSymbol(self, exported);
    if (resolvedSymbol.kind === AliasTargetKind.Symbol) {
      const target = resolvedSymbol.value;
      const positions = index.byTarget.getOrInsertWith(target, () => new Vec<u32>(64));
      if (!(positions.length > 0 && positions.room[positions.length - 1] === position)) positions.push(position);
    }
  }
}

/**
 * "look for a variable in scope with the container's type which may be acting like a namespace (eg, `Symbol` acts
 * like a namespace when looking up `Symbol.toStringTag`)"
 */
function variableMatches(self: Checker, container: Sym, at: Enclosing, meaning: Meaning): Pinned<Rc<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>> {
  const flags = checkerFlagsOf(self, container);
  if (meaning !== Meaning.Value || (flags & SYM_FLAGS_VALUE) !== 0 || (flags & SYM_FLAGS_TYPE) === 0) return Rc.default(vecSymDefault);
  const { file: key, scope: key2 } = at;
  const known = self.emitResolverLinks.variableMatches.lookUp([container, key, key2]);
  if (known !== undefined) {
    return Rc.another(known.it);
  }
  const declared = declaredType(self, container);
  const matches = pinned(new Vec<Sym>());
  if (isObjectType(self, declared)) {
    for (const table of tablesInScope(self, at).all()) {
      const symbols = symbolsInTable(self, table).all();
      for (const [, symbol] of symbols) {
        if ((checkerFlagsOf(self, symbol) & SYM_FLAGS_VALUE) !== 0 && typeOfSymbol(self, symbol) === declared) matches.push(symbol);
      }
      if (matches.length !== 0) break;
    }
    sharedSortBy(matches.all(), (given, given2) => compareSymbolsOfChain(self, given, given2));
  }
  const matches2 = Rc.of<Pinned<Vec<Sym>>, Pinned<Vec<Sym>>>(matches);
  self.emitResolverLinks.variableMatches.insert([container, key, key2], Rc.another(matches2.it));
  return matches2;
}

/** `getWithAlternativeContainers` */
function withAlternativeContainers(self: Checker, container: Sym, symbol: Sym, at: Enclosing, meaning: Meaning): Vec<Sym> {
  // `getFileSymbolIfFileSymbolExportEqualsContainer`
  const additional = pinned(new Vec<Sym>());
  const module = externalModuleContainerOfSymbol(self, container);
  if (module !== null) {
    const equals = self.files.export(module, export_equals);
    if (equals !== null && isSameReference(self, equals, container)) additional.push(module);
  }
  // FOR SPEED: modules don't export members.
  const reexports =
    at.isNone() || isMemberSymbol(self, symbol)
      ? Rc.default<Pinned<Vec<Sym>>>(vecSymDefault)
      : alternativeContainingModules(self, symbol, at);
  const isInScope =
    !at.isNone() &&
    (checkerFlagsOf(self, container) & meaningFlags(meaningLeft(meaning))) !== 0 &&
    holdsFor(accessibleSymbolChain(self, container, at, Meaning.Namespace), rc => rc.it.value.length !== 0);
  const all = listDeref<[FileId, Decl]>(declsOf(self, container));
  let objectLiteralContainer: Sym | null = null;
  if (all.length > 0) {
    const file = all[0][0];
    const first = all[0][1];
    if ((meaningFlags(meaning) & SYM_FLAGS_VALUE) !== 0) objectLiteralContainer = variableDeclarationOfObjectLiteral(self, file, first);
  }
  const result = pinned(roomy<Sym>(2 + additional.length + reexports.it.value.length));
  // The real container comes first if it's in scope.
  if (isInScope) {
    result.push(container);
    result.add(additional.all());
    result.add(reexports.it.value.all());
    if (objectLiteralContainer !== null) result.push(objectLiteralContainer);
  } else {
    const rc = variableMatches(self, container, at, meaning);
    for (const item of rc.it.value.all()) result.push(item);
    result.add(additional.all());
    result.push(container);
    if (objectLiteralContainer !== null) result.push(objectLiteralContainer);
    result.add(reexports.it.value.all());
  }
  return result.moved();
}

/**
 * The part of `getContainersOfSymbol` for the class expression `e` on the right of `a.b = class ..`: the module
 * for `module.exports = ..` and `exports.b = ..`, otherwise what `a` resolves to.
 */
function containerOfAssignedClassExpression(self: Checker, file: FileId, e: ExprId): Sym | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const assignment = parentOfExpr.value;
  if (exprIdIsNone(assignment)) return null;
  const kind = hir.exprs[assignment].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
  const target = kind.target;
  if (kind.value !== e || isParenthesized(checkerHir(self, file), e) || isParenthesized(checkerHir(self, file), target)) return null;
  const exprKind = fileInCheckedKind(hir, target);
  if (!(exprKind.kind === ExprKindTag.Dot || exprKind.kind === ExprKindTag.Index)) return null;
  const obj = exprKind.obj;
  if (!isEntityNameExpression(checkerHir(self, file), obj)) return null;
  // `IsModuleExportsAccessExpression(left) || IsExportsIdentifier(left.Expression())`
  const holds =
    isModuleExports(hir, target) || holdsFor(hir.exprs[obj].kind, kind => kind.kind === ExprKindTag.Ident && kind.value === exports);
  if (holds) return files.module(file).isModule() ? files.fileSymbol(file) : null;
  const kind2 = hir.exprs[obj].kind;
  if (kind2.kind === ExprKindTag.Ident) {
    const name = kind2.value;
    return symbolOfIdentifier(self, file, obj, name);
  }
  return null;
}

/** `getContainersOfSymbol` */
function containersOfSymbol(self: Checker, symbol: Sym, at: Enclosing, meaning: Meaning): Vec<Sym> {
  const container = parentOfSymbol(self, symbol);
  if (container !== null && (checkerFlagsOf(self, symbol) & SYM_FLAGS_TYPE_PARAMETER) === 0)
    return withAlternativeContainers(self, container, symbol, at, meaning);
  const files = self.files;
  const candidates = pinned(new Vec<Sym>());
  for (const [file, decl] of listDeref<[FileId, Decl]>(declsOf(self, symbol))) {
    // `IsAmbientModule`
    let holds: boolean = false;
    if (decl.kind === DeclKind.Module) {
      const m = decl.value;
      const list = checkerHir(self, file).modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      if (moduleName.kind !== ModuleNameKind.Ident) holds = true;
    }
    if (
      holds ||
      decl.kind === DeclKind.ImportDefault ||
      decl.kind === DeclKind.ImportNamespace ||
      decl.kind === DeclKind.ImportSpec ||
      decl.kind === DeclKind.ExportSpec
    )
      continue;
    if (decl.kind === DeclKind.Class) {
      const class_ = decl.value;
      const x = checkerBound(self, file).classOwner[class_];
      if (x.kind === ClassOwnerKind.Expr) {
        const candidate = containerOfAssignedClassExpression(self, file, x.value);
        if (candidate !== null && !candidates.all().some(other => other.equals(candidate))) candidates.push(candidate);
        continue;
      }
    }
    const statement = statementOf(self, file, decl);
    if (statement === null) continue;
    const bound = checkerBound(self, file);
    const parentOfStmt = bound.parentOfStmt(statement);
    let candidate: Sym;
    if (parentOfStmt.kind === ParentKind.File && files.module(file).isModule()) {
      // A direct child of a module.
      candidate = files.fileSymbol(file);
    } else if (parentOfStmt.kind === ParentKind.Module) {
      const m = parentOfStmt.value;
      const list = bound.moduleSymbol;
      const module = files.sym(file, (list !== null ? list.all() : [])[m]);
      // The `export =` target of an ambient module.
      if (!files.moduleValue(module).equals(symbol)) continue;
      candidate = module;
    } else {
      continue;
    }
    if (!candidates.all().some(other => other.equals(candidate))) candidates.push(candidate);
  }
  const best = pinned(new Vec<Sym>());
  const alternatives = pinned(new Vec<Sym>());
  for (const container of candidates.all()) {
    if (aliasForSymbolInContainer(self, container, symbol) === null) continue;
    const alternativeContainers = pinned(withAlternativeContainers(self, container, symbol, at, meaning));
    if (alternativeContainers.length > 0) {
      const first = alternativeContainers.room[0];
      const rest = subarray(alternativeContainers.room, 1, alternativeContainers.length);
      best.push(first);
      alternatives.add(rest);
    }
  }
  best.add(alternatives.all());
  return best.moved();
}

/** `IsAnySymbolAccessible`. `paints` is `shouldComputeAliasesToMakeVisible`. */
function isAnySymbolAccessible(
  self: Checker,
  symbols: Lasting<Sym[]>,
  at: Enclosing,
  initial: Sym,
  meaning: Meaning,
  paints: boolean,
): Pinned<Access> | null {
  if (isStackLow(self)) return null;
  let hadAccessibleChain: Sym | null = null;
  let earlyModuleBail: boolean = false;
  for (const symbol of symbols) {
    const chain = accessibleSymbolChain(self, symbol, at, meaning);
    if (chain.it.value.length > 0) {
      const first = chain.it.value.room[0];
      hadAccessibleChain = symbol;
      const aliases = hasVisibleDeclarations(self, first, paints);
      if (aliases !== null) return Access.accessible(aliases);
    }
    // A module symbol, under any meaning, can be emitted as an `import` type.
    if (isExternalModuleSymbol(self, symbol)) {
      if (paints) {
        earlyModuleBail = true;
        continue;
      }
      return Access.accessible(new Vec<[u32, u32]>());
    }
    const containers = pinned(containersOfSymbol(self, symbol, at, meaning));
    const next = initial.equals(symbol) ? meaningLeft(meaning) : meaning;
    const parentAccess = isAnySymbolAccessible(self, containers.all(), at, initial, next, paints);
    if (parentAccess !== null) return parentAccess;
  }
  if (earlyModuleBail) return Access.accessible(new Vec<[u32, u32]>());
  if (hadAccessibleChain === null) return null;
  const moduleName = !hadAccessibleChain.equals(initial)
    ? pinned(symbolToStringEx(self, hadAccessibleChain, at, Meaning.Namespace))
    : pinned(new Buf());
  return new Access(
    { kind: AccessibilityKind.NotAccessible },
    /* symbolName */ symbolToStringEx(self, initial, at, meaning),
    moduleName.moved(),
    /* errorNode */ null,
  );
}

/** `IsSymbolAccessible` */
function isSymbolAccessible(self: Checker, symbol: Sym, at: Enclosing, meaning: Meaning, paints: boolean): Access {
  "use inline";
  const result = isAnySymbolAccessible(self, [symbol], at, symbol, meaning, paints);
  if (result !== null) return result.moved();
  return inaccessible(self, symbol, at, meaning);
}

/**
 * The end of `isSymbolAccessibleWorker`: `symbol` isn't exported from its module, or is in another module and has
 * no alias.
 */
function inaccessible(self: Checker, symbol: Sym, at: Enclosing, meaning: Meaning): Access {
  const result = pinned(
    new Access(
      { kind: AccessibilityKind.NotAccessible },
      symbolToStringEx(self, symbol, at, meaning),
      /* moduleName */ new Buf(),
      /* errorNode */ null,
    ),
  );
  const module = externalModuleContainerOfSymbol(self, symbol);
  if (module !== null) {
    if (externalModuleContainer(self, at.file, at.scope)?.equals(module) !== true) {
      result.accessibility = { kind: AccessibilityKind.CannotBeNamed } as Accessibility;
      result.moduleName.become(symbolText(self, module));
      // `ErrorNode`
      const enclosingDeclaration = nodeOfEnclosingDeclaration(self, at);
      if (nodeIsSome(enclosingDeclaration) && checkerHir(self, at.file).isJs) {
        const range = getErrorRangeForNode(self, at.file, enclosingDeclaration);
        result.errorNode = range;
      }
    }
  }
  return result.moved();
}

/** `ModuleSpecifierEnding` */
const enum Ending {
  Minimal,
  Index,
  Js,
  Ts,
}

/** `MatchingMode` */
const enum Matching {
  Exact,
  Directory,
  Pattern,
}

/** How a key of `exports` or `imports` is matched. */
function matchingFromKey(key: Bytes): Matching {
  if (endsWithText(key, "/")) return Matching.Directory;
  if (containsChar(key, ch("*"))) return Matching.Pattern;
  return Matching.Exact;
}

/** `PathIsBareSpecifier` */
function pathIsBareSpecifier(path: Bytes): boolean {
  "use inline";
  return getRootLength(path) === 0 && !pathIsRelative(path);
}

/** `ComparePaths` for two normalized file names, so neither has a relative path segment. */
function comparePaths(a: Bytes, b: Bytes, isCaseSensitive: boolean): int {
  const at = getRootLength(a);
  const aRoot = cut(a, 0, at);
  const aRest = cut(a, at);
  const at2 = getRootLength(b);
  const bRoot = cut(b, 0, at2);
  const bRest = cut(b, at2);
  const order = compareStringsCaseInsensitive(aRoot, bRoot);
  return order !== 0 ? order : isCaseSensitive ? orderOfBytes(aRest, bRest) : compareStringsCaseInsensitive(aRest, bRest);
}

/** `CountPathComponents` */
function countPathComponents(path: Bytes): usize {
  "use inline";
  return immutableCountChar(stripPrefix(path, "./") ?? path, ch("/"));
}

/** `TryGetRealFileNameForNonJSDeclarationFileName` */
function tryGetRealFileNameForNonJsDeclarationFileName(fileName: Bytes): Pinned<Buf> | null {
  const baseName = pinned(new RSplit(new Split<u8, Bytes>(fileName, given => given === ch("/"), false))).value.nextBack() ?? fileName;
  const noExtension = stripSuffix(fileName, ".ts");
  if (noExtension === null) return null;
  if (!contains(baseName, letters(".d.")) || endsWithText(baseName, ".d.ts")) return null;
  const lastIndex = immutableLastIndexOfChar(noExtension, ch("."));
  if (lastIndex === null) return null;
  const extension = cut(noExtension, lastIndex);
  const parts = splitOnce(noExtension, letters(".d."));
  if (parts === null) return null;
  const before = parts[0];
  return concat(before, extension);
}

/** `TryGetJSExtensionForFile` */
function jsExtensionForFile(path: Bytes, preservesJsx: boolean): Bytes {
  const extension = knownExtension(path);
  if (isText(extension, ".ts") || isText(extension, ".d.ts") || isText(extension, ".js")) return letters(".js");
  if (isText(extension, ".tsx") && preservesJsx) return letters(".jsx");
  if (isText(extension, ".tsx")) return letters(".js");
  if (isText(extension, ".jsx")) return letters(".jsx");
  if (isText(extension, ".json")) return letters(".json");
  if (isText(extension, ".d.mts") || isText(extension, ".mts") || isText(extension, ".mjs")) return letters(".mjs");
  if (isText(extension, ".d.cts") || isText(extension, ".cts") || isText(extension, ".cjs")) return letters(".cjs");
  return NOTHING;
}

/** `GetNormalizedAbsolutePath(path, "")` for a package name followed by a path inside the package. */
function normalizedName(path: Bytes): Buf {
  "use inline";
  const name = pinned(join(letters("/"), path));
  name.remove(0);
  return name.moved();
}

/** `GetPackageNameFromTypesPackageName` */
function packageNameFromTypesPackageName(name: Bytes): Buf {
  const mangled = stripPrefix(name, "@types/");
  if (mangled !== null) {
    const parts = splitOnce(mangled, letters("__"));
    if (parts !== null) {
      const [scope, rest] = parts;
      return concat(letters("@"), scope, letters("/"), rest);
    }
    return Buf.of(mangled);
  }
  return Buf.of(name);
}

/** `GetDeclarationEmitExtensionForPath` */
function getDeclarationEmitExtensionForPath(path: Bytes): Buf {
  const extension = knownExtension(path);
  if (isText(extension, ".mjs") || isText(extension, ".mts") || isText(extension, ".d.mts")) return Buf.ofText(".d.mts");
  if (isText(extension, ".cjs") || isText(extension, ".cts") || isText(extension, ".d.cts")) return Buf.ofText(".d.cts");
  if (
    isText(extension, ".ts") ||
    isText(extension, ".d.ts") ||
    isText(extension, ".tsx") ||
    isText(extension, ".js") ||
    isText(extension, ".jsx")
  )
    return Buf.ofText(".d.ts");
  const base = getBaseFileName(path);
  const at = immutableLastIndexOfChar(base, ch("."));
  if (at !== null) return concat(letters(".d"), cut(base, at), letters(".ts"));
  return Buf.ofText(".d.ts");
}

/** `ChangeFullExtension` */
function changeFullExtension(path: Bytes, extension: Bytes): Buf {
  const declarationExtension = getDeclarationFileExtension(path);
  if (declarationExtension.length === 0) return changeExtension(path, extension);
  return concat(cut(path, 0, path.length - declarationExtension.length), extension);
}

/** `HasPrefixAndSuffixWithoutOverlap` */
function hasPrefixAndSuffixWithoutOverlap(text: Bytes, prefix: Bytes, suffix: Bytes, isCaseSensitive: boolean): boolean {
  if (prefix.length + suffix.length > text.length) return false;
  const start = cut(text, 0, prefix.length);
  const end = cut(text, text.length - suffix.length);
  if (isCaseSensitive) return isSame(start, prefix) && isSame(end, suffix);
  return equateStringCaseInsensitive(start, prefix) && equateStringCaseInsensitive(end, suffix);
}

/** `prefersTsExtension` */
function prefersTsExtension(allowedEndings: Lasting<Ending[]>): boolean {
  const ts = positionFrom(0, allowedEndings.length, i => allowedEndings[i] === Ending.Ts);
  if (ts === null) return false;
  const position = positionFrom(0, allowedEndings.length, i => allowedEndings[i] === Ending.Js);
  return position !== null && ts < position;
}

/** The paths `tryGetModuleNameFromExportsOrImports` compares with the strings in `exports` or `imports`. */
class TargetFile implements Value {
  constructor(
    /** `targetFilePath` */
    readonly path: Bytes,
    /** `extensionSwappedTarget`. Empty if `path` has no TypeScript extension. */
    readonly extensionSwapped: Inline<Pinned<Buf>>,
    /** `outputFile`, `declarationFile`. Empty for `exports`. */
    readonly outputFile: Inline<Pinned<Buf>>,
    readonly declarationFile: Inline<Pinned<Buf>>,
    /** `canTryTsExtension` */
    readonly canTryTsExtension: boolean,
    /** `options.Jsx == JsxEmitPreserve` */
    readonly preservesJsx: boolean,
    /** `UseCaseSensitiveFileNames` */
    readonly isCaseSensitive: boolean,
  ) {}

  moved(): TargetFile {
    return new TargetFile(
      this.path,
      this.extensionSwapped.moved(),
      this.outputFile.moved(),
      this.declarationFile.moved(),
      this.canTryTsExtension,
      this.preservesJsx,
      this.isCaseSensitive,
    );
  }
}

/**
 * `tryGetModuleNameFromExportsOrImports`: the specifier under which an importer reaches `target` through `exports`, a
 * value in the `exports` or `imports` of the `package.json` in `packageDirectory`. Empty if it can't be imported.
 */
function tryGetModuleNameFromExportsOrImports(
  target: Pinned<TargetFile>,
  packageDirectory: Bytes,
  packageName: Bytes,
  exports: Json,
  conditions: Lasting<Bytes[]>,
  matching: Matching,
): Buf {
  switch (exports.kind) {
    case JsonKind.String: {
      const value = exports.value;
      const pathOrPattern = pinned(join(packageDirectory, value.bytes()));
      const isCaseSensitive = target.isCaseSensitive;
      switch (matching) {
        case Matching.Exact: {
          const candidate = target.extensionSwapped.bytes();
          const holds =
            (candidate.length !== 0 && comparePaths(candidate, pathOrPattern.bytes(), isCaseSensitive) === 0) ||
            (target.path.length !== 0 && comparePaths(target.path, pathOrPattern.bytes(), isCaseSensitive) === 0);
          const holds2 =
            holds ||
            holdsFor(
              target.outputFile.bytes(),
              candidate => candidate.length !== 0 && comparePaths(candidate, pathOrPattern.bytes(), isCaseSensitive) === 0,
            );
          const holds3 =
            holds2 ||
            holdsFor(
              target.declarationFile.bytes(),
              candidate => candidate.length !== 0 && comparePaths(candidate, pathOrPattern.bytes(), isCaseSensitive) === 0,
            );
          if (holds3) return Buf.of(packageName);
          break;
        }
        case Matching.Directory: {
          // tsgo passes the arguments in this order.
          if (target.canTryTsExtension && containsPath(target.path, pathOrPattern.bytes(), isCaseSensitive)) {
            const fragment = pinned(getRelativePathFromDirectory(pathOrPattern.bytes(), target.path, isCaseSensitive));
            const value2 = value.bytes();
            const fragment2 = fragment.bytes();
            return normalizedName(concat(packageName, letters("/"), value2, letters("/"), fragment2).bytes());
          }
          const candidate = target.extensionSwapped.bytes();
          if (candidate.length !== 0 && containsPath(pathOrPattern.bytes(), candidate, isCaseSensitive)) {
            const targetCandidate = target.extensionSwapped.bytes();
            const fragment = pinned(getRelativePathFromDirectory(pathOrPattern.bytes(), targetCandidate, isCaseSensitive));
            const value2 = value.bytes();
            const fragment2 = fragment.bytes();
            return normalizedName(concat(packageName, letters("/"), value2, letters("/"), fragment2).bytes());
          }
          if (!target.canTryTsExtension) {
            const candidate = target.path;
            if (candidate.length !== 0 && containsPath(pathOrPattern.bytes(), candidate, isCaseSensitive)) {
              const fragment = pinned(getRelativePathFromDirectory(pathOrPattern.bytes(), target.path, isCaseSensitive));
              const value2 = value.bytes();
              const fragment2 = fragment.bytes();
              return normalizedName(concat(packageName, letters("/"), value2, letters("/"), fragment2).bytes());
            }
          }
          const targetCandidate = target.outputFile.bytes();
          if (targetCandidate.length !== 0 && containsPath(pathOrPattern.bytes(), targetCandidate, isCaseSensitive)) {
            const candidate = target.outputFile.bytes();
            return inside(packageName, getRelativePathFromDirectory(pathOrPattern.bytes(), candidate, isCaseSensitive).bytes());
          }
          const candidate2 = target.declarationFile.bytes();
          if (candidate2.length !== 0 && containsPath(pathOrPattern.bytes(), candidate2, isCaseSensitive)) {
            const jsExtension = jsExtensionForFile(target.declarationFile.bytes(), target.preservesJsx);
            const candidate = target.declarationFile.bytes();
            const fragment = pinned(getRelativePathFromDirectory(pathOrPattern.bytes(), candidate, isCaseSensitive));
            return inside(packageName, changeExtension(fragment.bytes(), jsExtension).bytes());
          }
          break;
        }
        default: {
          const [leading, trailing] = splitOnce(pathOrPattern.bytes(), letters("*")) ?? [pathOrPattern.bytes(), NOTHING];
          const extensionSwapped = target.extensionSwapped.bytes();
          const outputFile = target.outputFile.bytes();
          const sources: [Bytes, Bytes, Bytes] = target.canTryTsExtension
            ? [target.path, extensionSwapped, outputFile]
            : [extensionSwapped, target.path, outputFile];
          const all: Lasting<Bytes[]> = [sources[0], sources[1], sources[2]];
          let found: Pinned<Buf> | null = null;
          for (const item of all) {
            const isMatch = item.length !== 0 && hasPrefixAndSuffixWithoutOverlap(item, leading, trailing, isCaseSensitive);
            if (isMatch) {
              const star = cut(item, leading.length, item.length - trailing.length);
              const buf: Pinned<Buf> | null = replacen(packageName, letters("*"), star, 1);
              if (buf !== null) {
                found = buf;
                break;
              }
            }
          }
          const name: Pinned<Buf> | null = found;
          if (name !== null) return name.moved();
          const jsExtension = jsExtensionForFile(target.declarationFile.bytes(), target.preservesJsx);
          if (jsExtension.length !== 0) {
            const candidate = target.declarationFile.bytes();
            // `replaceFirstStar(packageName, starReplacement)`
            const isMatch = candidate.length !== 0 && hasPrefixAndSuffixWithoutOverlap(candidate, leading, trailing, isCaseSensitive);
            if (isMatch) {
              const star = cut(candidate, leading.length, candidate.length - trailing.length);
              const name: Pinned<Buf> | null = replacen(packageName, letters("*"), star, 1);
              if (name !== null) return changeFullExtension(name.bytes(), jsExtension);
            }
          }
          break;
        }
      }
      break;
    }
    case JsonKind.Array:
      for (const entry of exports.value.all()) {
        const name = pinned(tryGetModuleNameFromExportsOrImports(target, packageDirectory, packageName, entry, conditions, matching));
        if (name.length !== 0) return name.moved();
      }
      break;
    case JsonKind.Object: {
      const entries = exports.value;
      // Each entry is a condition.
      const all = entries.all();
      for (const [key, value] of all) {
        if (
          !isText(key.bytes(), "default") &&
          !conditions.some(other => isSame(other, key.bytes())) &&
          !(conditions.some(other => isText(other, "types")) && isApplicableVersionedTypesKey(key.bytes()))
        )
          continue;
        const name = pinned(tryGetModuleNameFromExportsOrImports(target, packageDirectory, packageName, value, conditions, matching));
        if (name.length !== 0) return name.moved();
      }
      break;
    }
  }
  return new Buf();
}

/** `tryGetModuleNameFromExports` */
function tryGetModuleNameFromExports(
  target: Pinned<TargetFile>,
  packageDirectory: Bytes,
  packageName: Bytes,
  exports: Json,
  conditions: Lasting<Bytes[]>,
): Buf {
  // `IsSubpaths`
  if (exports.kind === JsonKind.Object) {
    const entries = exports.value;
    if (objectKind(entries.all()) === ObjectKind.Subpaths) {
      const all = entries.all();
      for (const [key, value] of all) {
        const name = pinned(
          tryGetModuleNameFromExportsOrImports(
            target,
            packageDirectory,
            normalizedName(concat(packageName, letters("/"), key.bytes()).bytes()).bytes(),
            value,
            conditions,
            matchingFromKey(key.bytes()),
          ),
        );
        if (name.length !== 0) return name.moved();
      }
    }
  }
  return tryGetModuleNameFromExportsOrImports(target, packageDirectory, packageName, exports, conditions, Matching.Exact);
}

/** `isImports` and `preferTsExtension` of `tryGetModuleNameFromExportsOrImports`. */
class TargetFileOptions implements Value {
  constructor(
    readonly isImports: boolean,
    readonly prefersTsExtension: boolean,
  ) {}
}

/** The relative specifiers in `file`, in source order. */
function relativeSpecifiersOf(self: Checker, file: FileId): Vec<Bytes> {
  const all = checkerBound(self, file).specifiers;
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) {
    const path = atoms(self).bytes(item);
    if (!pathIsRelative(path)) continue;
    vec.push(path);
  }
  return vec.moved();
}

/** `resolutionMode` in `getSpecifierForModuleSymbol`. `mode` is `overrideImportMode`. */
function resolutionModeForSpecifier(self: Checker, at: Enclosing, mode: ResolutionMode): ResolutionMode {
  if (mode !== ResolutionMode.None) return mode;
  const mode2 = self.enclosingModuleSpecifierMode;
  if (mode2 !== null) return mode2;
  // `TryGetModuleSpecifierFromDeclaration` for a variable declaration.
  const hir = checkerHir(self, at.file);
  const files = self.files;
  if (at.fakeScope === 0 && varDeclIdIsSome(at.variable)) {
    const initializer = hir.varDecls[at.variable].init;
    if (exprIdIsSome(initializer) && !isParenthesized(hir, initializer)) {
      const callArgument = requireCallArgument(hir, initializer);
      if (callArgument !== null) {
        const argument = callArgument[0];
        if (hir.exprs[argument].kind.kind === ExprKindTag.String) return files.modeOfRequire(at.file);
      }
    }
  }
  return files.defaultResolutionModeForFile(at.file);
}

/** `getPreferredEnding`. `prefersJs` is `ImportModuleSpecifierEndingPreferenceJs`. */
function preferredEnding(self: Checker, importing: FileId, prefersJs: boolean, mode: ResolutionMode): Ending {
  const files = self.files;
  const mode2 = mode === ResolutionMode.None ? self.files.defaultResolutionModeForFile(importing) : mode;
  const isNode = files.options.resolvesLikeNode;
  // `ExtensionsNotSupportingExtensionlessResolution` say nothing about the preferred ending.
  const specifiers = pinned(relativeSpecifiersOf(self, importing));
  const allowsTs = files.options.allowImportingTsExtensions;
  if (prefersJs || (mode2 === ResolutionMode.Import && isNode)) {
    if (allowsTs) {
      let ending: Ending;
      // `inferPreference`
      if (isNode && mode2 === ResolutionMode.Require) {
        ending = Ending.Minimal;
      } else {
        const all = specifiers.all();
        const found = all.some(item => {
          const extension = knownExtension(item);
          if (!!(
            isText(extension, ".mts") ||
            isText(extension, ".d.mts") ||
            isText(extension, ".mjs") ||
            isText(extension, ".cts") ||
            isText(extension, ".d.cts") ||
            isText(extension, ".cjs")
          ))
            return false;
          const knownExtension2 = knownExtension(item);
          return isText(knownExtension2, ".ts") || isText(knownExtension2, ".tsx") || isText(knownExtension2, ".d.ts");
        });
        if (found) {
          ending = Ending.Ts;
        } else {
          const found = all.some(item => {
            const extension = knownExtension(item);
            if (!!(
              isText(extension, ".mts") ||
              isText(extension, ".d.mts") ||
              isText(extension, ".mjs") ||
              isText(extension, ".cts") ||
              isText(extension, ".d.cts") ||
              isText(extension, ".cjs")
            ))
              return false;
            const knownExtension2 = knownExtension(item);
            return isText(knownExtension2, ".js") || isText(knownExtension2, ".jsx");
          });
          if (found) ending = Ending.Js;
          else ending = Ending.Minimal;
        }
      }
      if ((ending as Ending) !== Ending.Js) return Ending.Ts;
    }
    return Ending.Js;
  }
  if (allowsTs) {
    if (isNode && mode2 === ResolutionMode.Require) return Ending.Minimal;
    // `usesExtensionsOnImports`
    const all = specifiers.all();
    const found = all.some(item => {
      const extension = knownExtension(item);
      if (!!(
        isText(extension, ".mts") ||
        isText(extension, ".d.mts") ||
        isText(extension, ".mjs") ||
        isText(extension, ".cts") ||
        isText(extension, ".d.cts") ||
        isText(extension, ".cjs")
      ))
        return false;
      const knownExtension2 = knownExtension(item);
      return isText(knownExtension2, ".ts") || isText(knownExtension2, ".tsx") || isText(knownExtension2, ".d.ts");
    });
    if (found) return Ending.Ts;
    const allFound = all.some(item => {
      const extension = knownExtension(item);
      if (!!(
        isText(extension, ".mts") ||
        isText(extension, ".d.mts") ||
        isText(extension, ".mjs") ||
        isText(extension, ".cts") ||
        isText(extension, ".d.cts") ||
        isText(extension, ".cjs")
      ))
        return false;
      const knownExtension2 = knownExtension(item);
      return isText(knownExtension2, ".js") || isText(knownExtension2, ".jsx");
    });
    if (allFound) return Ending.Js;
    return Ending.Minimal;
  }
  const first =
    specifiers.all().find(item => {
      const extension = knownExtension(item);
      return !(
        isText(extension, ".mts") ||
        isText(extension, ".d.mts") ||
        isText(extension, ".mjs") ||
        isText(extension, ".cts") ||
        isText(extension, ".d.cts") ||
        isText(extension, ".cjs")
      );
    }) ?? null;
  if (first !== null) {
    const extension = knownExtension(first);
    if (isText(extension, ".ts") || isText(extension, ".tsx") || isText(extension, ".d.ts")) return Ending.Js;
    const firstKnownExtension = knownExtension(first);
    if (isText(firstKnownExtension, ".js") || isText(firstKnownExtension, ".jsx")) return Ending.Js;
  }
  return Ending.Minimal;
}

/** `GetAllowedEndingsInPreferredOrder` */
function checkerAllowedEndings(self: Checker, importing: FileId, prefersJs: boolean, mode: ResolutionMode): Vec<Ending> {
  const files = self.files;
  const allowsTs = files.options.allowImportingTsExtensions || isDeclarationFileName(files.module(importing).path.pretty);
  if (mode === ResolutionMode.Import && files.options.resolvesLikeNode) {
    if (allowsTs) return vecOf<Ending>([Ending.Ts, Ending.Js]);
    return vecOf<Ending>([Ending.Js]);
  }
  const ending = preferredEnding(self, importing, prefersJs, mode);
  if (ending === Ending.Js && allowsTs) return vecOf<Ending>([Ending.Js, Ending.Ts, Ending.Minimal, Ending.Index]);
  if (ending === Ending.Js && !allowsTs) return vecOf<Ending>([Ending.Js, Ending.Minimal, Ending.Index]);
  if (ending === Ending.Ts) return vecOf<Ending>([Ending.Ts, Ending.Minimal, Ending.Js, Ending.Index]);
  if (ending === Ending.Index && allowsTs) return vecOf<Ending>([Ending.Index, Ending.Minimal, Ending.Ts, Ending.Js]);
  if (ending === Ending.Index && !allowsTs) return vecOf<Ending>([Ending.Index, Ending.Minimal, Ending.Js]);
  if (ending === Ending.Minimal && allowsTs) return vecOf<Ending>([Ending.Minimal, Ending.Index, Ending.Ts, Ending.Js]);
  return vecOf<Ending>([Ending.Minimal, Ending.Index, Ending.Js]);
}

/** `processEnding` */
function processEnding(self: Checker, fileName: Bytes, allowed: Lasting<Ending[]>): Buf {
  const files = self.files;
  const extension = knownExtension(fileName);
  if (extension.length === 0 || isText(extension, ".json") || isText(extension, ".mjs") || isText(extension, ".cjs"))
    return Buf.of(fileName);
  const noExtension = removeFileExtension(fileName);
  const jsPriority = positionFrom(0, allowed.length, i => allowed[i] === Ending.Js);
  if ((isText(extension, ".mts") || isText(extension, ".cts")) && prefersTsExtension(allowed)) return Buf.of(fileName);
  if (isText(extension, ".d.mts") || isText(extension, ".d.cts") || isText(extension, ".mts") || isText(extension, ".cts")) {
    const preservesJsx = files.options.jsx === JsxEmit.Preserve;
    return concat(noExtension, jsExtensionForFile(fileName, preservesJsx));
  }
  if (isText(extension, ".ts") && contains(fileName, letters(".d."))) {
    const real = tryGetRealFileNameForNonJsDeclarationFileName(fileName);
    if (real !== null) return real.moved();
  }
  if ((allowed.length > 0 && allowed[0] === Ending.Minimal) || allowed.length === 0) {
    // `index` is preserved if a file has the same name as the directory. Only the program's files are
    // known.
    const directory = stripSuffix(noExtension, "/index");
    if (directory !== null && !PROCESS_ENDING_TABLE.some(x => files.byPath.contains(concat(directory, x).bytes())))
      return Buf.of(directory);
    return Buf.of(noExtension);
  }
  if (allowed.length > 0 && allowed[0] === Ending.Index) return Buf.of(noExtension);
  if (allowed.length > 0 && allowed[0] === Ending.Js) {
    const preservesJsx = files.options.jsx === JsxEmit.Preserve;
    return concat(noExtension, jsExtensionForFile(fileName, preservesJsx));
  }
  if (!isDeclarationFileName(fileName)) return Buf.of(fileName);
  const extensionless = positionFrom(0, allowed.length, i => {
    const ending = allowed[i];
    return ending === Ending.Minimal || ending === Ending.Index;
  });
  if (extensionless !== null && jsPriority !== null && extensionless < jsPriority) return Buf.of(noExtension);
  const preservesJsx = files.options.jsx === JsxEmit.Preserve;
  return concat(noExtension, jsExtensionForFile(fileName, preservesJsx));
}

/** `GetConditions` */
function getConditions(self: Checker, mode: ResolutionMode): Vec<Bytes> {
  const options = self.files.options;
  const isImport = mode === ResolutionMode.Import || ((mode as ResolutionMode) === ResolutionMode.None && !options.resolvesLikeNode);
  const conditions = pinned(vecOf<Bytes>([isImport ? letters("import") : letters("require"), letters("types")]));
  if (options.resolvesLikeNode) conditions.push(letters("node"));
  for (const customCondition of options.customConditions.all()) conditions.push(customCondition.bytes());
  return conditions.moved();
}

/** `getOutputPathWithoutChangingExtension` */
function getOutputPathWithoutChangingExtension(self: Checker, inputFileName: Bytes, outputDirectory: Bytes): Buf {
  const files = self.files;
  const common = files.commonSourceDirectory;
  if (common !== null && outputDirectory.length !== 0) {
    const relative = pinned(getRelativePathFromDirectory(common, inputFileName, files.isCaseSensitive));
    return join(outputDirectory, relative.bytes());
  }
  return Buf.of(inputFileName);
}

/** The file at `path`, for `tryGetModuleNameFromExportsOrImports`. */
function targetFile(self: Checker, path: Bytes, options: TargetFileOptions): TargetFile {
  const { isImports, prefersTsExtension } = options;
  const files = self.files;
  const filesOptions = files.options;
  const preservesJsx = filesOptions.jsx === JsxEmit.Preserve;
  // `HasImplementationTSFileExtension`
  const target = pinned(
    new TargetFile(
      path,
      /* extensionSwapped */ new Buf(),
      /* outputFile */ new Buf(),
      /* declarationFile */ new Buf(),
      /* canTryTsExtension */ prefersTsExtension && hasTsImplementationExtension(path) && !isDeclarationFileName(path),
      preservesJsx,
      files.isCaseSensitive,
    ),
  );
  // `HasTSFileExtension`
  const extension = knownExtension(path);
  if (
    isText(extension, ".ts") ||
    isText(extension, ".tsx") ||
    isText(extension, ".d.ts") ||
    isText(extension, ".cts") ||
    isText(extension, ".d.cts") ||
    isText(extension, ".mts") ||
    isText(extension, ".d.mts")
  )
    target.extensionSwapped.become(concat(removeFileExtension(path), jsExtensionForFile(path, preservesJsx)));
  if (isImports) {
    // `GetOutputJSFileNameWorker`
    const moved = pinned(getOutputPathWithoutChangingExtension(self, path, filesOptions.outDir.bytes()));
    target.outputFile.become(changeExtension(moved.bytes(), getOutputExtension(filesOptions, path)));
    // `GetOutputDeclarationFileNameWorker`
    let directory: Bytes;
    if (filesOptions.declarationDir.length === 0) {
      directory = filesOptions.outDir.bytes();
    } else {
      const declarationDir = filesOptions.declarationDir.bytes();
      directory = declarationDir;
    }
    const moved2 = pinned(getOutputPathWithoutChangingExtension(self, path, directory));
    target.declarationFile.become(changeExtension(moved2.bytes(), getDeclarationEmitExtensionForPath(path).bytes()));
  }
  return target.moved();
}

/**
 * `tryGetModuleNameFromPackageJsonImports`: the `#name` under which `importing` reaches the file at
 * `moduleFileName` through its package's `imports`. Empty if there's none.
 */
function tryGetModuleNameFromPackageJsonImports(
  self: Checker,
  moduleFileName: Bytes,
  importing: FileId,
  importMode: ResolutionMode,
  prefersTsExtension: boolean,
): Buf {
  const files = self.files;
  const options = files.options;
  if (!options.resolvePackageJsonImports) return new Buf();
  const packageDirectory = packageJsonDirectory(self, importing);
  const packageJson = files.packageJsons.get_2(packageDirectory);
  const json = packageJson !== null ? jsonGet(packageJson, letters("imports")) : null;
  if (!(json !== null && json.kind === JsonKind.Object)) return new Buf();
  const entries = json.value;
  const conditions = pinned(getConditions(self, importMode));
  const target = pinned(targetFile(self, moduleFileName, new TargetFileOptions(true, prefersTsExtension)));
  const all = entries.all();
  for (const [key, value] of all) {
    if (isText(key.bytes(), "#") || isText(key.bytes(), "#/") || !startsWithText(key.bytes(), "#")) continue;
    // Only `nodenext` and `bundler` resolve such a key.
    if (startsWithText(key.bytes(), "#/") && options.resolvesLikeNode16) continue;
    const name = pinned(
      tryGetModuleNameFromExportsOrImports(target, packageDirectory, key.bytes(), value, conditions.all(), matchingFromKey(key.bytes())),
    );
    if (name.length !== 0) return name.moved();
  }
  return new Buf();
}

/**
 * `tryGetModuleNameAsNodeModule`: the specifier `importing` uses for the file at `path`, which is in
 * `node_modules`. Empty if it has no specifier through `node_modules`.
 */
function tryGetModuleNameAsNodeModule(
  self: Checker,
  given: [Bytes, boolean],
  importing: FileId,
  mode: ResolutionMode,
  prefersJs: boolean,
): Buf {
  const [path, isRedirect] = given;
  const files = self.files;
  const options = files.options;
  const modulePathParts = nodeModulePathParts(path);
  if (modulePathParts === null) return new Buf();
  const [topLevelNodeModules, topLevelPackageName, packageRoot] = modulePathParts;
  const packageDirectory = cut(path, 0, packageRoot);
  let moduleFileToTry: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: path };
  // `tryDirectoryWithPackageJson`
  const json = files.packageJsons.get_2(packageDirectory);
  let isPackageRoot: boolean;
  if (json === null) {
    const from = packageRoot + 1;
    if (
      from <= path.length &&
      (isText(cut(path, from), "index.d.ts") ||
        isText(cut(path, from), "index.js") ||
        isText(cut(path, from), "index.ts") ||
        isText(cut(path, from), "index.tsx"))
    ) {
      isPackageRoot = true;
    } else {
      isPackageRoot = false;
    }
  } else {
    // An `index` file resolves from the package name anyway.
    if (options.resolvePackageJsonExports) {
      const exports = jsonGet(json, letters("exports"));
      if (exports !== null) {
        const extension = knownExtension(path);
        const mode2 =
          isText(extension, ".cjs") || isText(extension, ".cts") || isText(extension, ".d.cts")
            ? ResolutionMode.Require
            : isText(extension, ".mjs") || isText(extension, ".mts") || isText(extension, ".d.mts")
              ? ResolutionMode.Import
              : mode === ResolutionMode.None
                ? self.files.defaultResolutionModeForFile(importing)
                : mode;
        // A file that `exports` doesn't expose has no specifier through `node_modules`.
        return tryGetModuleNameFromExports(
          targetFile(self, path, new TargetFileOptions(false, false)),
          packageDirectory,
          packageNameFromTypesPackageName(cut(packageDirectory, topLevelPackageName + 1)).bytes(),
          exports,
          getConditions(self, mode2).all(),
        );
      }
    }
    // The resolver maps what follows the package name through `typesVersions`, so the specifier has what
    // is mapped to the file.
    const versionPaths = pathsOfTypesVersions(json);
    let maybeBlockedByTypesVersions: boolean = false;
    if (versionPaths !== null) {
      const fromPaths = pinned(
        tryGetModuleNameFromPaths(
          self,
          versionPaths,
          cut(path, packageRoot + 1),
          checkerAllowedEndings(self, importing, prefersJs, ResolutionMode.None).all(),
          packageDirectory,
        ),
      );
      if (fromPaths.length === 0) maybeBlockedByTypesVersions = true;
      else moduleFileToTry = { kind: CowKind.Owned, value: pinned(join(packageDirectory, fromPaths.bytes())) } as Cow<Bytes, Pinned<Buf>>;
    }
    const path2 = cowDeref_U8s(moduleFileToTry);
    // The main file's specifier is the package name.
    let found: Bytes | null = null;
    for (const item of [letters("typings"), letters("types"), letters("main")] as const) {
      const json2 = jsonGet(json, item);
      const bytes = json2 !== null ? jsonAsStr(json2) : null;
      if (bytes !== null) {
        found = bytes;
        break;
      }
    }
    const main = found ?? letters("index.js");
    // "The 'main' file is also subject to mapping through typesVersions, and we couldn't come up with a
    // path explicitly through typesVersions, so if it matches a key in typesVersions now, it's not
    // reachable."
    const isMainMapped = maybeBlockedByTypesVersions && versionPaths !== null && bestPattern(versionPaths.all(), main) !== null;
    const main2 = pinned(join(packageDirectory, main));
    isPackageRoot = !isMainMapped;
    if (isPackageRoot) {
      isPackageRoot = isSame(removeFileExtension(main2.bytes()), removeFileExtension(path2));
      if (!isPackageRoot) {
        const json2 = jsonGet(json, letters("type"));
        const bytes = json2 !== null ? jsonAsStr(json2) : null;
        let holds = !(bytes !== null && isText(bytes, "module"));
        if (holds) {
          const extension = knownExtension(path2);
          holds = !(
            isText(extension, ".mts") ||
            isText(extension, ".d.mts") ||
            isText(extension, ".mjs") ||
            isText(extension, ".cts") ||
            isText(extension, ".d.cts") ||
            isText(extension, ".cjs")
          );
        }
        isPackageRoot =
          holds && isSame(parentDirectory(path2), main2.bytes()) && isText(removeFileExtension(cut(path2, main2.length)), "/index");
      }
    }
  }
  const moduleSpecifier = isPackageRoot
    ? pinned(Buf.of(packageDirectory))
    : pinned(
        processEnding(self, cowDeref_U8s(moduleFileToTry), checkerAllowedEndings(self, importing, prefersJs, ResolutionMode.None).all()),
      );
  // The output of a referenced project is named by its package alone.
  if (isRedirect && !isPackageRoot) return new Buf();
  if (!startsWith(parentDirectory(files.module(importing).path.pretty), cut(path, 0, topLevelNodeModules))) return new Buf();
  return packageNameFromTypesPackageName(cut(moduleSpecifier.room, topLevelPackageName + 1, moduleSpecifier.length));
}

/**
 * `GetEachFileNameOfModule`: the paths that reach one of `targets` through a symlink to a directory that contains
 * the file at `real`. Each path, here and below, is paired with its `IsRedirect` flag.
 */
function pathsThroughLinks(
  self: Checker,
  real: Bytes,
  targets: Lasting<[Pinned<Buf>, boolean][]>,
  importing: Bytes,
): Vec<[Pinned<Buf>, boolean]> {
  const links = self.files.linkedDirectories;
  const paths = pinned(new Vec<[Pinned<Buf>, boolean]>());
  let directory = parentDirectory(real);
  while (links.length !== 0 && directory.length !== 0 && !isText(directory, "/")) {
    const all = pinned(new Vec<[Bytes, Bytes]>());
    for (const link of links) {
      if (!isSame(link[0], directory)) continue;
      all.push(link);
    }
    const toHere = all.all();
    if (toHere.length > 0) {
      // A package doesn't import from itself by name.
      const rest = stripPrefixBytes(importing, directory);
      if (rest !== null && startsWithText(rest, "/")) break;
      const toHere2 = pinned(vecOf(toHere.slice()));
      for (const [target, isRedirect] of targets) {
        const rest = stripPrefixBytes(target.bytes(), directory);
        if (rest === null) continue;
        for (const link of toHere2.all()) {
          if (!startsWithText(rest, "/")) continue;
          paths.push([concat(link[1], rest), isRedirect]);
        }
      }
    }
    directory = parentDirectory(directory);
  }
  return paths.moved();
}

/**
 * `getAllModulePathsWorker`, `computeModuleSpecifiers`, first result only: the specifier `importing` uses for
 * `target`, which all of `paths` resolve to.
 */
function computeModuleSpecifiers(
  self: Checker,
  target: FileId,
  paths: Pinned<Vec<[Pinned<Buf>, boolean]>>,
  importing: FileId,
  mode: ResolutionMode,
  targetMode: ResolutionMode,
  prefersJs: boolean,
): Buf {
  const from = parentDirectory(self.files.module(importing).path.pretty);
  // `comparePathsByRedirect`. In tsgo, names that differ only in case are in no particular order.
  const isCaseSensitive = self.files.isCaseSensitive;
  sharedSortBy<[Pinned<Buf>, boolean]>(paths.all(), (a, b) => {
    const path = a[0].bytes();
    let directory = from;
    let up: i32 = 0;
    while (directory.length !== 0 && !isText(directory, "/")) {
      const rest = stripPrefixBytes(path, directory);
      if (!!(rest !== null && startsWithText(rest, "/"))) break;
      directory = parentDirectory(directory);
      up = (up + 1) | 0;
    }
    const path2 = b[0].bytes();
    // The number of directory levels from the importing file up to the directory that contains `path`.
    let directory2 = from;
    let up2: i32 = 0;
    while (directory2.length !== 0 && !isText(directory2, "/")) {
      const rest = stripPrefixBytes(path2, directory2);
      if (!!(rest !== null && startsWithText(rest, "/"))) break;
      directory2 = parentDirectory(directory2);
      up2 = (up2 + 1) | 0;
    }
    const x2 = b[1];
    const x3 = a[1];
    const order = orderOf(up, up2);
    const x4 = order !== 0 ? order : bitOf(x2) - bitOf(x3);
    const char = immutableCountChar(a[0].bytes(), ch("/"));
    const countChar2 = immutableCountChar(b[0].bytes(), ch("/"));
    const order2 = x4 !== 0 ? x4 : orderOf(char, countChar2);
    const order3 = order2 !== 0 ? order2 : comparePaths(a[0].bytes(), b[0].bytes(), isCaseSensitive);
    return order3 !== 0 ? order3 : orderOfBytes(a[0].bytes(), b[0].bytes());
  });
  paths.dedup((x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    return isSame(buffer.bytes(), buffer2.bytes()) && x[1] === y[1];
  });
  // The specifier of an import that resolves to one of the paths, by its `ResolvedFileName`.
  const importer = self.files.module(importing);
  const existing = pinned(new Vec<[u32, ResolutionMode, Pinned<Buf>]>());
  // `importingSourceFile.Imports()`: only the first import that resolves to a path counts, whichever its mode is.
  const uses = pinned(vecOf(checkerHir(self, importing).specifierUses.slice()));
  sharedSortByKey(uses.all(), (it: SpecifierUse): [boolean, u32] => [specifierKindIsDynamic(it.kind), it.pos], boolAndU32CmpOrd2);
  const options = self.files.options;
  const specifierUses = uses.all();
  const modes = importer.defaultMode;
  const specifiers = checkerBound(self, importing).specifiers;
  for (const specifierUse of specifierUses) {
    const mode = modeForUsageLocation(options, importer.defaultMode, specifierUse);
    const specifier = specifierUse.spec;
    if (importer.imports.get_2([specifier, mode]) === target && !existing.all().some(x => x[0] === specifier && x[1] === mode)) {
      const resolved = pinned(resolvedFileNameOfImport(self, importing, specifier, mode));
      existing.push([specifier, mode, resolved]);
    }
  }
  for (const part of specifiers) {
    const resolutionModes: Lasting<[u32, ResolutionMode][]> = [
      [part, modes],
      [part, ResolutionMode.Import],
      [part, ResolutionMode.Require],
      [part, ResolutionMode.None],
    ];
    for (const [specifier, used] of resolutionModes) {
      if (importer.imports.get_2([specifier, used]) === target && !existing.all().some(x => x[0] === specifier && x[1] === used)) {
        const resolved = pinned(resolvedFileNameOfImport(self, importing, specifier, used));
        existing.push([specifier, used, resolved]);
      }
    }
  }
  const bufs = paths.all();
  for (const [path] of bufs) {
    const result = existing.all().find(item => isSame(item[2].bytes(), path.bytes())) ?? null;
    if (result !== null) {
      const [specifier, used] = result;
      if (used === targetMode || used === ResolutionMode.None || targetMode === ResolutionMode.None)
        return Buf.of(atoms(self).bytes(specifier));
    }
  }
  const allowedEndings = pinned(checkerAllowedEndings(self, importing, prefersJs, targetMode));
  const importedFileIsInNodeModules = paths.all().some(x => contains(x[0].bytes(), letters("/node_modules/")));
  // The first of `pathsSpecifiers`, `redirectPathsSpecifiers`, `nodeModulesSpecifiers`, `relativeSpecifiers`.
  let fromPaths: Pinned<Buf> | null = null;
  let fromRedirectPaths: Pinned<Buf> | null = null;
  let fromNodeModules: Pinned<Buf> | null = null;
  let relative: Pinned<Buf> | null = null;
  const pathsBufs = paths.all();
  for (const [path, isRedirect] of pathsBufs) {
    const isInNodeModules = contains(path.bytes(), letters("/node_modules/"));
    let specifier: Pinned<Buf> = new Buf();
    if (isInNodeModules) specifier = tryGetModuleNameAsNodeModule(self, [path.bytes(), isRedirect], importing, mode, prefersJs);
    const pathsOnly = isRedirect || specifier.length !== 0;
    if (specifier.length !== 0) {
      if (fromNodeModules === null) fromNodeModules = specifier;
      // "it was a bare package specifier .. No other specifier will be this good, so stop looking."
      if (isRedirect) return fromNodeModules.taken().moved();
    }
    const local = pinned(getLocalModuleSpecifier(self, path.bytes(), target, importing, targetMode, allowedEndings.all(), pathsOnly));
    if (local.length === 0) continue;
    if (isRedirect) {
      if (fromRedirectPaths === null) fromRedirectPaths = local;
    } else if (pathIsBareSpecifier(local.bytes())) {
      if (contains(local.bytes(), letters("/node_modules/"))) {
        if (relative === null) relative = local;
      } else if (fromPaths === null) {
        fromPaths = local;
      }
    } else if (!importedFileIsInNodeModules || isInNodeModules) {
      // A relative path to another package isn't portable, so the specifier through `node_modules` is used,
      // which is reported.
      if (relative === null) relative = local;
    }
  }
  return (fromPaths ?? fromRedirectPaths ?? fromNodeModules ?? relative ?? pinned(new Buf())).moved();
}

/**
 * `getLocalModuleSpecifier`, for `RelativePreferenceExternalNonRelative`:
 * `getSpecifierForModuleSymbol` requests `ImportModuleSpecifierPreferenceProjectRelative`.
 * `moduleFileName` resolves to `target`.
 */
function getLocalModuleSpecifier(
  self: Checker,
  moduleFileName: Bytes,
  target: FileId,
  importing: FileId,
  importMode: ResolutionMode,
  allowedEndings: Lasting<Ending[]>,
  pathsOnly: boolean,
): Buf {
  const files = self.files;
  const options = files.options;
  if (pathsOnly && options.paths.length === 0) return new Buf();
  const sourceDirectory = parentDirectory(files.module(importing).path.pretty);
  let relativePath: Pinned<Buf> = tryGetModuleNameFromRootDirs(self, moduleFileName, sourceDirectory, allowedEndings);
  if (relativePath.length === 0) {
    const relative = pinned(getRelativePathFromDirectory(sourceDirectory, moduleFileName, files.isCaseSensitive));
    relativePath = processEnding(self, ensurePathIsNonModuleName(relative).bytes(), allowedEndings);
  }
  if (options.paths.length === 0 && !options.resolvePackageJsonImports) return relativePath.moved();
  // `GetPathsBasePath`
  let baseDirectory: Bytes;
  if (options.pathsBaseDir.length === 0) {
    baseDirectory = options.baseDir.bytes();
  } else {
    const reported = options.pathsBaseDir.bytes();
    baseDirectory = reported;
  }
  // `getRelativePathIfInSameVolume`
  const relativeToBaseUrl = pinned(getRelativePathFromDirectory(baseDirectory, moduleFileName, files.isCaseSensitive));
  if (isRootedDiskPath(relativeToBaseUrl.bytes())) {
    if (pathsOnly) return new Buf();
    return relativePath.moved();
  }
  let maybeNonRelative: Pinned<Buf> = new Buf();
  if (!pathsOnly)
    maybeNonRelative = tryGetModuleNameFromPackageJsonImports(
      self,
      moduleFileName,
      importing,
      importMode,
      prefersTsExtension(allowedEndings),
    );
  if (maybeNonRelative.length === 0)
    maybeNonRelative = tryGetModuleNameFromPaths(self, options.paths, relativeToBaseUrl.bytes(), allowedEndings, baseDirectory);
  if (pathsOnly) return maybeNonRelative.moved();
  if (maybeNonRelative.length === 0) return relativePath.moved();
  if (!pathIsRelative(maybeNonRelative.bytes())) {
    let projectDirectory: Bytes;
    if (options.configPath.length === 0) {
      projectDirectory = options.baseDir.bytes();
    } else {
      const configPath = options.configPath.bytes();
      projectDirectory = parentDirectory(configPath);
    }
    // The import crosses the configuration file's directory, or goes from one package to another.
    const holds =
      containsPath(projectDirectory, sourceDirectory, files.isCaseSensitive) !==
        containsPath(projectDirectory, moduleFileName, files.isCaseSensitive) ||
      !isSame(packageJsonDirectory(self, importing), nearestAncestorDirectoryWithPackageJson(self, moduleFileName, target, importing));
    if (holds) return maybeNonRelative.moved();
    return relativePath.moved();
  }
  // `isPathRelativeToParent`
  if (
    startsWithText(maybeNonRelative.bytes(), "..") ||
    countPathComponents(relativePath.bytes()) < countPathComponents(maybeNonRelative.bytes())
  )
    return relativePath.moved();
  return maybeNonRelative.moved();
}

/** `GetNearestAncestorDirectoryWithPackageJson` of the directory of `file`. Empty if there's none. */
function packageJsonDirectory(self: Checker, file: FileId): Bytes {
  const directory = self.files.module(file).packageJsonDirectory;
  return atoms(self).bytes(directory);
}

/**
 * `GetNearestAncestorDirectoryWithPackageJson(GetDirectoryPath(path))` of a path that leads to `target`, for an
 * import in `importing`. If `path` isn't `target`'s own name (it goes through a link, or belongs to a copy of its
 * package), the file system isn't available. The result is then the nearest directory that's known to have a
 * `package.json`: those of the two files, the keys of `packageJsons`, and the package in `node_modules` that
 * `path` is in. Empty if there's none.
 */
function nearestAncestorDirectoryWithPackageJson(self: Checker, path: Bytes, target: FileId, importing: FileId): Bytes {
  const targetDirectory = packageJsonDirectory(self, target);
  if (isSame(path, self.files.module(target).path.pretty)) return targetDirectory;
  const knownDirectories = packageJsonDirectory(self, importing);
  const modulePathParts = nodeModulePathParts(path);
  const packageRoot = modulePathParts !== null ? modulePathParts[2] : null;
  const iterator = pinned(ancestors(parentDirectory(path)));
  let found: Bytes | null = null;
  for (let directory = iterator.iteratorNext(); directory !== null; directory = iterator.iteratorNext()) {
    if (
      isSame(directory, targetDirectory) ||
      isSame(directory, knownDirectories) ||
      packageRoot === directory.length ||
      self.files.packageJsons.containsKey(directory)
    ) {
      found = directory;
      break;
    }
  }
  return found ?? NOTHING;
}

/** `tryGetModuleNameFromRootDirs` */
function tryGetModuleNameFromRootDirs(
  self: Checker,
  moduleFileName: Bytes,
  sourceDirectory: Bytes,
  allowedEndings: Lasting<Ending[]>,
): Buf {
  const rootDirs = self.files.options.rootDirs;
  // `getPathsRelativeToRootDirs`
  const all = rootDirs.all();
  const targetPaths = pinned(new Vec<Pinned<Buf>>());
  for (const item of all) {
    const from = item.bytes();
    const it = pinned(getRelativePathFromDirectory(from, moduleFileName, true));
    if (!(!startsWithText(it.bytes(), "..") && getRootLength(it.bytes()) === 0)) continue;
    targetPaths.push(it);
  }
  let shortest: Pinned<Buf> | null = null;
  const bufs = rootDirs.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const buf of bufs) {
    const from = buf.bytes();
    const it = pinned(getRelativePathFromDirectory(from, sourceDirectory, true));
    if (!(!startsWithText(it.bytes(), "..") && getRootLength(it.bytes()) === 0)) continue;
    vec.push(it);
  }
  for (const sourcePath of vec.all()) {
    for (const targetPath of targetPaths.all()) {
      const from = sourcePath.bytes();
      const to = targetPath.bytes();
      const candidate = pinned(ensurePathIsNonModuleName(getRelativePathFromDirectory(from, to, true)));
      const separators = immutableCountChar(candidate.bytes(), ch("/"));
      if (shortest === null || separators < immutableCountChar(shortest.bytes(), ch("/"))) shortest = candidate;
    }
  }
  if (shortest !== null) return processEnding(self, shortest.bytes(), allowedEndings);
  return new Buf();
}

/**
 * `tryGetModuleNameFromPaths`. `validateEnding` is true for every candidate, because it runs `processEnding` again
 * with the same host.
 */
function tryGetModuleNameFromPaths(
  self: Checker,
  paths: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>,
  relativeToBaseUrl: Bytes,
  allowedEndings: Lasting<Ending[]>,
  baseDirectory: Bytes,
): Buf {
  const all = paths.all();
  for (const [key, values] of all) {
    for (const patternText of values.all()) {
      const normalized = pinned(join(baseDirectory, patternText.bytes()));
      const pattern = pinned(getRelativePathFromDirectory(baseDirectory, normalized.bytes(), true));
      const candidates = mappedList<Ending, Pinned<Buf>>(allowedEndings, item => processEnding(self, relativeToBaseUrl, [item]));
      // The extension is in the mapping, so the mapping resolves to the file itself.
      if (knownExtension(pattern.bytes()).length !== 0) candidates.push(Buf.of(relativeToBaseUrl));
      const parts = splitOnce(pattern.bytes(), letters("*"));
      if (parts === null) {
        if (candidates.all().some(other => isSame(other.bytes(), pattern.bytes()))) return key.clone();
        continue;
      }
      const [prefix, suffix] = parts;
      for (const value of candidates.all()) {
        if (value.length >= prefix.length + suffix.length && startsWith(value.bytes(), prefix) && endsWith(value.bytes(), suffix)) {
          const matchedStar = cut(value.room, prefix.length, value.length - suffix.length);
          if (!pathIsRelative(matchedStar)) return replacen(key.bytes(), letters("*"), matchedStar, 1);
        }
      }
    }
  }
  return new Buf();
}

/** `referenceRedirect` in `GetEachFileNameOfModule` */
function checkerReferenceRedirect(self: Checker, path: Bytes): Pinned<Buf> | null {
  const outputDts = self.files.options.parseFileRedirect(path);
  if (outputDts === null) return null;
  return Buf.of(outputDts);
}

/** `ResolvedFileName` of an import of `importing`, normalized. */
function resolvedFileNameOfImport(self: Checker, importing: FileId, specifier: SemaAtom, mode: ResolutionMode): Buf {
  const files = self.files;
  const importer = files.module(importing);
  const list = importer.redirectedImports;
  const all: Lasting<[u32, ResolutionMode, u32][]> = list !== null ? list.all() : [];
  const result: [u32, ResolutionMode, u32] | null = all.find(item => item[0] === specifier && item[1] === mode) ?? null;
  if (result !== null) {
    const name = result[2];
    return normalizePath(Buf.of(atoms(self).bytes(name)));
  }
  const path = files.module(importer.imports.get_2([specifier, mode])!).path.pretty;
  const projectReferenceImports = importer.projectReferenceImports;
  const resolutionModes: Lasting<[u32, ResolutionMode][]> = projectReferenceImports !== null ? projectReferenceImports.all() : [];
  if (resolutionModes.some(x => x[0] === specifier && x[1] === mode)) {
    const output = checkerReferenceRedirect(self, path);
    if (output !== null) return output.moved();
  }
  return Buf.of(path);
}

/**
 * `GetModuleSpecifiers`, first result only: the specifier `importing` uses for the file `target`. `prefersJs` is
 * `ImportModuleSpecifierEndingPreferenceJs`.
 */
function getModuleSpecifiers(self: Checker, target: FileId, importing: FileId, mode: ResolutionMode, prefersJs: boolean): Buf {
  const files = self.files;
  const from = files.module(importing);
  const targetMode = mode === ResolutionMode.None ? self.files.defaultResolutionModeForFile(importing) : mode;
  // `GetModuleSpecifiersWithInfo`: "Use original source file name when file is from project reference output".
  const path = files.sourceOfProjectReferenceIfOutputIncluded(target);
  // `GetEachFileNameOfModule`. A referenced project's output for the file comes first, then the source, because
  // its package's `exports` map to one or the other.
  const referenceRedirect = checkerReferenceRedirect(self, path);
  const targets = pinned(roomy<[Pinned<Buf>, boolean]>(2));
  if (referenceRedirect !== null) targets.push([referenceRedirect, true]);
  targets.push([Buf.of(path), false]);
  // `GetRedirectTargets`
  const bytess = files.redirectTargets.get_2(target);
  const redirects: Lasting<Bytes[]> = bytess !== null ? bytess : [];
  for (const redirect of redirects) targets.push([Buf.of(redirect), false]);
  const paths = pinned(pathsThroughLinks(self, path, targets.all(), from.path.pretty));
  // `containsIgnoredPath`, `shouldFilterIgnoredPaths`
  let holds = paths.length !== 0;
  if (!holds) {
    holds = !targets.all().every(x => {
      const path = x[0].bytes();
      return PROCESS_RESOLUTION_TABLE.some(x => contains(path, x));
    });
  }
  const filters = holds;
  targets.retain(it => {
    let holds = filters;
    if (holds) {
      const path = it[0].bytes();
      holds = PROCESS_RESOLUTION_TABLE.some(x => contains(path, x));
    }
    return !holds;
  });
  paths.add(targets.all());
  targets.length = 0;
  return computeModuleSpecifiers(self, target, paths, importing, mode, targetMode, prefersJs);
}

/** `getSpecifierForModuleSymbol` */
export function specifierForModuleSymbol(self: Checker, symbol: Sym, at: Enclosing, mode: ResolutionMode): Buf {
  if (at.isNone()) return specifierOfModule(self, symbol);
  const importing = at.file;
  const resolutionMode = resolutionModeForSpecifier(self, at, mode);
  const x = self.emitResolverLinks.specifiers.find([symbol, importing, resolutionMode]);
  if (x !== null) {
    const known = self.emitResolverLinks.specifiers.rows.values.room[x];
    return known.clone();
  }
  const decls = declsOf(self, symbol);
  // `isAmbientModuleSymbolName(symbol.Name)`
  const all = listDeref<[FileId, Decl]>(decls);
  const fileId = all.length > 0 ? all[0] : null;
  let ambientName: SemaAtom | null;
  if (fileId !== null && fileId[1].kind === DeclKind.Module) {
    const file = fileId[0];
    const m = getValueOfDecl(fileId[1]);
    const list = checkerHir(self, file).modules;
    const moduleName = (list !== null ? list.all() : [])[m].name;
    if (moduleName.kind === ModuleNameKind.String) ambientName = moduleName.value;
    else ambientName = null;
  } else {
    ambientName = null;
  }
  let target: FileId | null = null;
  let specifier: Pinned<Buf> | null = null;
  for (const [file, decl] of listDeref<[FileId, Decl]>(decls)) {
    if (decl.kind === DeclKind.File) {
      target = target ?? file;
    } else if (decl.kind === DeclKind.Module) {
      const m = decl.value;
      // `tryGetModuleNameFromAmbientModule`
      const list = checkerHir(self, file).modules;
      const x = (list !== null ? list.all() : [])[m].name;
      if (x.kind === ModuleNameKind.String) {
        const name = x.value;
        const name2 = pinned(Buf.of(atoms(self).bytes(name)));
        if (!checkerHir(self, file).hasModuleSyntax || !isRelative(name2.bytes())) specifier = specifier ?? name2;
      }
    }
  }
  const target2 = target;
  let specifier2: Pinned<Buf>;
  if (ambientName !== null && target2 === null) {
    // Without a file, `StripQuotes(symbol.Name)`.
    specifier2 = Buf.of(atoms(self).bytes(ambientName));
  } else if (specifier !== null) {
    specifier2 = specifier;
  } else {
    if (specifier !== null) unreachable();
    const target = target2 ?? sourceFileOfModule(self, symbol);
    if (target !== null) {
      const prefersJs = resolutionMode === ResolutionMode.Import;
      specifier2 = getModuleSpecifiers(self, target, importing, mode, prefersJs);
    } else {
      specifier2 = new Buf();
    }
  }
  self.emitResolverLinks.specifiers.insert_4<Pinned<Buf>>([symbol, importing, resolutionMode], specifier2.clone());
  return specifier2.moved();
}

/** `sortByBestName` */
function sortByBestName(self: Checker, a: [Sym, Pinned<Buf>], b: [Sym, Pinned<Buf>]): int {
  if (a[1].length === 0 || b[1].length === 0) return compareSymbolsOfChain(self, a[0], b[0]);
  const pathIsRelative2 = pathIsRelative(a[1].bytes());
  const pathIsRelative3 = pathIsRelative(b[1].bytes());
  if (!pathIsRelative2 && pathIsRelative3) return -1;
  if (pathIsRelative2 && !pathIsRelative3) return 1;
  return orderOf(countPathComponents(a[1].bytes()), countPathComponents(b[1].bytes()));
}

/** `parentSpecifiers`, sorted. */
function sortedByBestName(self: Checker, parents: Pinned<Vec<Sym>>, at: Enclosing): Vec<Sym> {
  const named = pinned(roomy<[Sym, Pinned<Buf>]>(parents.length));
  for (const parent of parents.all()) {
    const name = isExternalModuleSymbol(self, parent)
      ? pinned(specifierForModuleSymbol(self, parent, at, ResolutionMode.None))
      : pinned(new Buf());
    named.push([parent, name]);
  }
  sharedSortBy<[Sym, Pinned<Buf>]>(named.all(), (a, b) => sortByBestName(self, a, b));
  const syms = named.all();
  const vec = pinned(new Vec<Sym>());
  vec.reserve(syms.length);
  for (const sym of syms) vec.push(sym[0]);
  return vec.moved();
}

/** `getSymbolChain` */
export function symbolChainEx(
  self: Checker,
  symbol: Sym,
  at: Enclosing,
  meaning: Meaning,
  yieldModuleSymbol: YieldModuleSymbol,
  endOfChain: EndOfChain,
): Vec<Sym> {
  const rc = accessibleSymbolChain(self, symbol, at, meaning);
  let chain: Pinned<Vec<Sym>> = vecCopied<Sym>(rc.it.value.all());
  const qualifierMeaning = chain.length > 1 ? meaningLeft(meaning) : meaning;
  const root = chain.length > 0 ? chain.room[0] : null;
  if (!isStackLow(self) && (root === null || needsQualification(self, root, at, qualifierMeaning))) {
    // Go up and add the parent.
    const parents = pinned(containersOfSymbol(self, root ?? symbol, at, meaning));
    for (const parent of sortedByBestName(self, parents, at).all()) {
      const parentChain = pinned(symbolChainEx(self, parent, at, meaningLeft(meaning), yieldModuleSymbol, EndOfChain.No));
      if (parentChain.length === 0) continue;
      // The module's `export =` target is the symbol.
      const equals = self.files.export(parent, export_equals);
      const isTheModule = equals !== null && isSameReference(self, equals, symbol);
      if (!isTheModule) {
        if (chain.length === 0) {
          const last = aliasForSymbolInContainer(self, parent, symbol) ?? symbol;
          chain.push(targetOfModuleClone(self, last));
        }
        parentChain.add(chain.all());
        chain.length = 0;
      }
      chain = parentChain;
      break;
    }
  }
  // A parent that's an anonymous type isn't emitted, nor is one that's an external module, unless the chain may
  // start with it.
  const anonymous = SYM_FLAGS_TYPE_LITERAL | SYM_FLAGS_OBJECT_LITERAL;
  // A symbol created by `cloneTypeAsModuleType` is emitted as its target, whose name and declarations it has.
  if (
    chain.length === 0 &&
    (endOfChain === EndOfChain.Yes ||
      ((checkerFlagsOf(self, symbol) & anonymous) === 0 &&
        (yieldModuleSymbol === YieldModuleSymbol.Yes || !isExternalModuleSymbol(self, symbol))))
  )
    chain.push(targetOfModuleClone(self, symbol));
  return chain.moved();
}

/**
 * The part of `symbolToTypeNode` that emits `import("specifier")` for `module`. Returns the specifier and the
 * `resolution-mode` attribute.
 */
export function importTypeSpecifierAndMode(
  self: Checker,
  module: Sym,
  at: Enclosing,
  allowsNodeModulesRelativePaths: boolean,
): [Pinned<Buf>, Bytes | null] {
  const files = self.files;
  const isNode = files.options.resolvesLikeNode;
  // `GetEmitModuleFormatOfFile`
  const contextFormat = files.module(at.file).impliedFormat;
  let found: [u32, Decl] | null = null;
  for (const next of listDeref<[FileId, Decl]>(declsOf(self, module))) {
    if (next[1].kind === DeclKind.File) {
      found = next;
      break;
    }
  }
  const fileId = found !== null ? found[0] : sourceFileOfModule(self, module);
  const targetFormat = fileId !== null ? files.module(fileId).impliedFormat : null;
  let specifier: Pinned<Buf> = new Buf();
  let mode: Bytes | null = null;
  // An `import` type that targets an ECMAScript module only resolves in `import` mode.
  if (isNode && targetFormat === ResolutionMode.Import && contextFormat !== ResolutionMode.Import) {
    specifier = specifierForModuleSymbol(self, module, at, ResolutionMode.Import);
    mode = letters("import");
  }
  if (specifier.length === 0) specifier = specifierForModuleSymbol(self, module, at, ResolutionMode.None);
  if (!allowsNodeModulesRelativePaths && isNode && contains(specifier.bytes(), letters("/node_modules/"))) {
    // It may resolve in the other mode.
    let swapped: ResolutionMode;
    let swappedMode: Bytes;
    if (contextFormat === ResolutionMode.Import) {
      swapped = ResolutionMode.Require;
      swappedMode = letters("require");
    } else {
      swapped = ResolutionMode.Import;
      swappedMode = letters("import");
    }
    const other = pinned(specifierForModuleSymbol(self, module, at, swapped));
    if (!contains(other.bytes(), letters("/node_modules/"))) return [other, swappedMode];
  }
  return [specifier, mode];
}

/** `canProduceDiagnostics` */
function canProduceDiagnostics(kind: Kind): boolean {
  switch (kind) {
    case Kind.VariableDeclaration:
    case Kind.PropertyDeclaration:
    case Kind.PropertySignature:
    case Kind.BindingElement:
    case Kind.SetAccessor:
    case Kind.GetAccessor:
    case Kind.ConstructSignature:
    case Kind.CallSignature:
    case Kind.MethodDeclaration:
    case Kind.MethodSignature:
    case Kind.FunctionDeclaration:
    case Kind.Parameter:
    case Kind.TypeParameter:
    case Kind.ExpressionWithTypeArguments:
    case Kind.ImportEqualsDeclaration:
    case Kind.TypeAliasDeclaration:
    case Kind.Constructor:
    case Kind.IndexSignature:
    case Kind.PropertyAccessExpression:
    case Kind.ElementAccessExpression:
    case Kind.BinaryExpression:
    case Kind.CallExpression:
      return true;
    default:
      return false;
  }
}

/** `GetNameOfDeclaration` */
function getNameOfDeclaration(hir: Pinned<FileInInArena>, node: Node): Node {
  const data = hir.data(node);
  if (data.kind === NodeDataKind.Expr) {
    const e = data.value;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Assign) {
      const target = kind.target;
      // `GetElementOrPropertyAccessName`, falling back to the left operand.
      const exprKind = fileInCheckedKind(hir, target);
      if (exprKind.kind === ExprKindTag.Index) {
        const index = exprKind.index;
        if (isStringOrNumericLiteralLikeInParentheses(hir, index)) return hir.node<ExprId>(index, exprIdToNode);
      }
      if (exprKind.kind === ExprKindTag.Index) return hir.node<ExprId>(target, exprIdToNode);
      return hir.withName(hir.node<ExprId>(target, exprIdToNode));
    }
    return hir.withName(node);
  }
  return hir.withName(node);
}

class OfErrorsDeclarationEmitTable {
  static hashOne(self: Table): u64 {
    "use inline";
    return partsHashOne<Table>(self, tableHash_99);
  }

  static eq(self: Table, other: Table): boolean {
    "use inline";
    return tableEq(self, other);
  }
}
