"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isAsciiAlphanumeric, isSame } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../rust/core.ts";
import { anyFrom, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { aim, aimed, boxed } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, isSameList, orderOfAll, partitionPoint, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, int, subarray } from "dough";
import {
  OfU32,
  checkExpressionUncached,
  checkerUnion,
  classSym,
  containsChar,
  containsUndefined,
  filter,
  getWidenedType,
  isConstContext,
  nullWidening,
  shouldStripInternal,
  siblingAccessor,
  symbolOfIdentifier,
  typeOfExpr,
  typeOfLiteralProp,
  typeOfParam,
  typeOfPat,
  typeOfSymbol,
  typeOfThisParameter,
  undefinedWidening,
} from "../../ahead.ts";
import { cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { KNOWN_Symbol, KNOWN_this, KNOWN_undefined, type SemaAtom, globalThis } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  MemberOwnerKind,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VARIABLE,
  type SymbolId,
  equalsParent,
  getValueOfDecl,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { eachEffectiveArg, singleCallSignature } from "./call.ts";
import {
  type Predicate,
  declaredType,
  getEnumMemberValue,
  sigDecl,
  sigOfFn,
  sigParams,
  sigPredicate,
  sigReturn,
  sigThisParameter,
  sigTypeParams,
  typeFromNode,
} from "./decl.ts";
import { type Enclosing, isFunctionLikeDeclaration } from "./enclosing-declaration.ts";
import { reportDiscardedErrorsOf } from "./errors-statements.ts";
import { sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_TYPE_ONLY,
  QueryKind,
  atoms,
  checkerBound,
  checkerFlags,
  checkerHir,
  data,
  isErrorType,
  isInFlight,
  isStackLow,
  isUnion,
  parts,
  regular as check_Regular,
  removeMissingType,
  widenLiteral,
} from "./index.ts";
import { isIdentical } from "./relate.ts";
import {
  apparentType,
  checkerMembers,
  declarationsOfProperty,
  declaredMemberName,
  memberName,
  symbolOfMember,
  typeArguments,
  typeOfMemberDeclaration,
  typeOfProp,
  writeTypeOfProp,
} from "./shape.ts";
import { Reported, addDiagnostic, sinkHeld } from "./sink.ts";
import { endOfNode, endOfTokenBefore, errorRangeOfEnumMember, getErrorRangeForNode, skipTrivia, skipTriviaFrom } from "./spans.ts";
import {
  type Diagnostic,
  DiagnosticKind,
  EXPR_ID_NONE,
  type EnumId,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type Func,
  type IdList,
  JsDocTypeOwnerKind,
  Keyword,
  type MemberId,
  MemberKind,
  OfExprId,
  PARAM_ID_NONE,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TypeNodeId,
  TypeNodeKindTag,
  UnOp,
  VarKind,
  enumMemberIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInJsdocType,
  fnIdIsNone,
  fnIdIsSome,
  fnIdSome,
  isDynamicName,
  isEntityNameExpression,
  isParenthesized,
  isPropertyAccessEntityNameExpression,
  paramIdFrom,
  paramIdIsSome,
  paramIdSome,
  propIdFrom,
  stmtIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeNodeIdSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_NONE,
  type Node,
  type NodeData,
  NodeDataKind,
  Part,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLikeDeclaration,
  memberIdToNode,
  nodeIsNone,
  nodeIsSome,
  nodeWith,
  paramIdToNode,
  propIdToNode,
  stmtIdToNode,
  typeNodeIdToNode,
} from "../node.ts";
import { type FileId, type Sym, fileIdCmp } from "../program.ts";
import {
  ELEM_FLAGS_REQUIRED,
  MAPPER_ID_IDENTITY,
  OriginKind,
  PRIMITIVE,
  PROP_FLAGS_OPTIONAL,
  type Prop,
  type PropSource,
  PropSourceKind,
  type SigId,
  type SigParam,
  TYPE_ID_ANY,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_FALSE,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_TRUE,
  TYPE_ID_VOID,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
  typeIdIsUndefined,
} from "../types.ts";
import { listDeref, sharedSortBy2, sharedSortUnstable6 } from "../util.ts";
import { type Entry, EntryKind, HashMap, type VacantEntry, entryOrInsertWith2 } from "../../model/std/collections/hash/map.ts";

/** `PseudoType` */
export const enum PseudoKind {
  Direct,
  Inferred,
  NoResult,
  MaybeConst,
  Union,
  Undefined,
  Null,
  String,
  Number,
  BigInt,
  Boolean,
  False,
  True,
  Signature,
  Tuple,
  Object,
  Literal,
}
export type Pseudo =
  | { readonly kind: PseudoKind.Direct; readonly value: TypeNodeId }
  | { readonly kind: PseudoKind.Inferred; readonly of: Node; readonly errors: Pinned<Vec<Node>>; readonly isSignatureReturn: boolean }
  | { readonly kind: PseudoKind.NoResult; readonly value: Node }
  | { readonly kind: PseudoKind.MaybeConst; readonly at: ExprId; readonly constant: Gc<Ref<Pseudo>>; readonly regular: Gc<Ref<Pseudo>> }
  | { readonly kind: PseudoKind.Union; readonly value: Pinned<Vec<Pseudo>> }
  | { readonly kind: PseudoKind.Undefined }
  | { readonly kind: PseudoKind.Null }
  | { readonly kind: PseudoKind.String }
  | { readonly kind: PseudoKind.Number }
  | { readonly kind: PseudoKind.BigInt }
  | { readonly kind: PseudoKind.Boolean }
  | { readonly kind: PseudoKind.False }
  | { readonly kind: PseudoKind.True }
  | {
      readonly kind: PseudoKind.Signature;
      readonly func: FnId;
      readonly params: Pinned<Vec<PseudoParam>>;
      readonly returns: Gc<Ref<Pseudo>>;
    }
  | { readonly kind: PseudoKind.Tuple; readonly value: Pinned<Vec<Pseudo>> }
  | { readonly kind: PseudoKind.Object; readonly value: Pinned<Vec<PseudoElement>> }
  | { readonly kind: PseudoKind.Literal; readonly value: ExprId };

/** `PseudoParameter` */
export class PseudoParam implements Value {
  constructor(
    readonly param: ParamId,
    readonly isOptional: boolean,
    readonly ty: Pseudo,
  ) {}
}

/** `PseudoObjectElement` */
export class PseudoElement implements Value {
  constructor(
    readonly prop: PropId,
    readonly kind: PseudoElementKind,
  ) {}
}

export const enum PseudoElementKindTag {
  Method,
  Property,
  Setter,
  Getter,
}
export type PseudoElementKind =
  | { readonly kind: PseudoElementKindTag.Method; readonly func: FnId; readonly params: Pinned<Vec<PseudoParam>>; readonly returns: Pseudo }
  | { readonly kind: PseudoElementKindTag.Property; readonly value: Pseudo }
  | { readonly kind: PseudoElementKindTag.Setter; readonly param: PseudoParam }
  | { readonly kind: PseudoElementKindTag.Getter; readonly ty: Pseudo };

/** An error with its related information. */
class IsoDiagnostic implements Value {
  constructor(
    public start: u32,
    public end: u32,
    public code: u32,
    readonly args: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly related: Inline<Pinned<Records<Reported>>>,
    /** True if it was reported more than once. */
    public isMerged: boolean,
  ) {}

  moved(): IsoDiagnostic {
    return new IsoDiagnostic(this.start, this.end, this.code, this.args.moved(), this.related.moved(), this.isMerged);
  }

  become(this: Pinned<IsoDiagnostic>, other: IsoDiagnostic): void {
    this.start = other.start;
    this.end = other.end;
    this.code = other.code;
    this.args.become(other.args);
    this.related.become(other.related);
    this.isMerged = other.isMerged;
  }
}

/** The inputs and the results of the pseudochecker and `createGetIsolatedDeclarationErrors`, for one file. */
export class Emit implements Value {
  constructor(
    readonly file: FileId,
    readonly reported: Inline<Pinned<Records<IsoDiagnostic>>>,
    /**
     * The nodes `pseudoTypeEquivalentToType` collects for `ReportInferenceFallback`, in order. Its caller forwards
     * them.
     */
    readonly inferenceFallbacks: Inline<Pinned<Vec<Node>>>,
  ) {}

  static new(file: FileId): Emit {
    "use inline";
    return new Emit(file, new Records<IsoDiagnostic>(), new Vec<u32>());
  }

  hasDiagnostics(this: Pinned<Emit>): boolean {
    return this.reported.length !== 0;
  }
}

/** `AllAccessorDeclarations` */
class Accessors implements Value {
  constructor(
    readonly getter: FnId | null,
    readonly setter: FnId | null,
  ) {}
}

/** `node.Parameters()[0]`: the `this` parameter, if there is one. `NONE` if there are no parameters. */
function firstParameter(func: Func): ParamId {
  "use inline";
  if (paramIdIsSome(func.thisParam)) return func.thisParam;
  const fromStart = func.params.start;
  const end = (func.params.start + func.params.len) >>> 0;
  return fromStart < end ? paramIdFrom(fromStart) : PARAM_ID_NONE;
}

/** `isOptionalAnnotated` and `reportErrors` of `pseudoTypeEquivalentToType` */
export class EquivalenceOptions implements Value {
  constructor(
    readonly isOptionalAnnotated: boolean,
    readonly reports: boolean,
  ) {}
}

/** `state.isolatedDeclarations`, for the transformer of `file`. */
export function newIsolatedDeclarations(self: Checker, file: FileId): Pinned<Emit> | null {
  const isOn = self.files.options.isolatedDeclarations && !checkerHir(self, file).hasErrors;
  return isOn ? Emit.new(file) : null;
}

/**
 * Reports the diagnostics the transformer collected. `SortAndDeduplicateDiagnostics`,
 * `compactAndMergeRelatedInfos`: a diagnostic reported twice becomes one error, with the related information of
 * both in file order.
 */
export function finishIsolatedDeclarations(self: Checker, tx: Pinned<Emit>): void {
  const { file, reported } = tx;
  sharedSortBy2(reported.all(), (a: Pinned<IsoDiagnostic>, b: Pinned<IsoDiagnostic>): int => {
    const order = orderOf(a.start, b.start) || orderOf(a.end, b.end) || orderOf(a.code, b.code);
    return order !== 0 ? order : orderOfAll<Pinned<Buf>>(a.args.all(), b.args.all(), (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  });
  const all = pinned(new Records<IsoDiagnostic>());
  for (const item of reported.all()) {
    const last = all.length - 1;
    if (all.length > 0) {
      const allLast = all.room[last];
      if (
        allLast.start === item.start &&
        allLast.end === item.end &&
        allLast.code === item.code &&
        isSameList(allLast.args.all(), item.args.all(), (x, y) => isSame(x.bytes(), y.bytes()))
      ) {
        allLast.related.add(item.related.all());
        allLast.isMerged = true;
        continue;
      }
    }
    all.push(item);
  }
  for (const item of all.all()) {
    if (item.isMerged) {
      sharedSortBy2(item.related.all(), (a: Pinned<Reported>, b: Pinned<Reported>): int => {
        const order = fileIdCmp(a.file, b.file) || orderOf(a.start, b.start) || orderOf(a.end, b.end);
        const order2 = order !== 0 ? order : orderOf(a.code, b.code);
        return order2 !== 0 ? order2 : orderOfAll<Bytes>(a.args, b.args, (x, y) => orderOfBytes(x, y));
      });
      item.related.dedup((x, y) => x.equals(y));
    }
    const { start: at, end: at2, related: next } = item;
    addDiagnostic(self, Reported.new([file, at, at2], item.code, sinkHeld(item.args))).relatedInformation.become(next);
  }
}

/** `IsPrimitiveLiteralValue` for `e` itself, ignoring enclosing parentheses. */
export function isoIsPrimitiveLiteral(self: Checker, file: FileId, e: ExprId, withBigint: boolean): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
      return true;
    case ExprKindTag.Template:
      return kind.exprs.isEmpty();
    case ExprKindTag.BigInt:
      return withBigint;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Minus || kind.op === UnOp.Plus) {
        const op = kind.op;
        const operand = kind.operand;
        if (isParenthesized(checkerHir(self, file), operand)) return false;
        const kind2 = hir.exprs[operand].kind;
        return kind2.kind === ExprKindTag.Number || (kind2.kind === ExprKindTag.BigInt && withBigint && op === UnOp.Minus);
      }
      break;
  }
  return false;
}

/** `HasDynamicName`: the expression in the `[..]` of a name that the binder can't bind. */
function isoDynamicName(self: Checker, file: FileId, key: PropKey): ExprId | null {
  if (key.kind === PropKeyKind.Computed) {
    const e = key.value;
    if (isDynamicName(checkerHir(self, file), e)) return e;
  }
  return null;
}

/** `IsDefinitelyReferenceToGlobalSymbolObject` */
function isoIsGlobalSymbolReference(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  if (!isEntityNameExpression(checkerHir(self, file), e)) return false;
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind !== ExprKindTag.Dot) return false;
  const obj = kind.obj;
  const exprKind = fileInCheckedKind(hir, obj);
  if (exprKind.kind === ExprKindTag.Ident && exprKind.value === KNOWN_Symbol) {
    const global = self.files.global(KNOWN_Symbol, SYM_FLAGS_VALUE);
    if (global === null) return false;
    const sym = symbolOfIdentifier(self, file, obj, KNOWN_Symbol);
    return sym === null || global === null ? sym === null && global === null : sym.equals(global);
  }
  if (exprKind.kind === ExprKindTag.Dot && exprKind.name === KNOWN_Symbol) {
    const root = exprKind.obj;
    const kind = hir.exprs[root].kind;
    return (
      kind.kind === ExprKindTag.Ident &&
      kind.value === globalThis &&
      symbolOfIdentifier(self, file, root, globalThis)?.equals(self.files.globalThisSymbol) === true
    );
  }
  return false;
}

/** `IsDeclaration` for the node kinds that can be the direct parent of an expression. */
export function isoIsDeclaration(hir: Pinned<FileInInArena>, node: Node): boolean {
  const data = hir.data(node);
  switch (data.kind) {
    case NodeDataKind.VarDecl:
    case NodeDataKind.Param:
    case NodeDataKind.Member:
    case NodeDataKind.Prop:
    case NodeDataKind.PatProp:
    case NodeDataKind.PatElem:
      return true;
    case NodeDataKind.Stmt: {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) return true;
      return false;
    }
    case NodeDataKind.Expr: {
      const e = data.value;
      switch (hir.exprs[e].kind.kind) {
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
        case ExprKindTag.Binary:
        case ExprKindTag.Assign:
        case ExprKindTag.Call:
          return true;
        default:
          return false;
      }
      break;
    }
    default:
      return false;
  }
}

function isoDiagnostic(self: Checker, file: FileId, node: Node, code: u32): IsoDiagnostic {
  "use inline";
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, node);
  return new IsoDiagnostic(
    start,
    end,
    code,
    /* args */ new Vec<Pinned<Buf>>(),
    /* related */ new Records<Reported>(),
    /* isMerged */ false,
  );
}

function isoRelated(self: Checker, file: FileId, node: Node, code: u32, args: Pinned<Vec<Pinned<Buf>>>): Reported {
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, node);
  return Reported.new([file, start, end], code, sinkHeld(args));
}

/** `GetTextOfNode(node.Name())` */
function isoNameText(self: Checker, file: FileId, node: Node): Buf {
  const hir = checkerHir(self, file);
  const name = hir.withName(node);
  return sourceText(self, file, hir.start(name), endOfNode(self, file, name));
}

/** `getErrorByDeclarationKind`, `getRelatedSuggestionByDeclarationKind`. 0 if there's none. */
function isoCodesOfDeclaration(kind: Kind): [u32, u32] {
  switch (kind) {
    case Kind.FunctionExpression:
    case Kind.ArrowFunction:
      return [9007, 9030];
    case Kind.FunctionDeclaration:
      return [9007, 9031];
    case Kind.MethodDeclaration:
      return [9008, 9034];
    case Kind.ConstructSignature:
      return [9008, 9031];
    case Kind.GetAccessor:
      return [9009, 9032];
    case Kind.SetAccessor:
      return [9009, 9033];
    case Kind.VariableDeclaration:
      return [9010, 9027];
    case Kind.Parameter:
      return [9011, 9028];
    case Kind.PropertyDeclaration:
    case Kind.PropertySignature:
      return [9012, 9029];
    case Kind.SpreadAssignment:
      return [9015, 0];
    case Kind.ShorthandPropertyAssignment:
      return [9016, 0];
    case Kind.ArrayLiteralExpression:
      return [9017, 0];
    case Kind.SpreadElement:
      return [9018, 0];
    case Kind.ExportAssignment:
      return [9037, 9036];
    case Kind.ComputedPropertyName:
      return [9038, 0];
    default:
      return [0, 0];
  }
}

/** The suggestion at `declaration`: `Add a type annotation to the variable {0}.` and the like. */
function isoSuggestion(self: Checker, file: FileId, declaration: Node): Pinned<Reported> | null {
  const code = isoCodesOfDeclaration(checkerHir(self, file).withKind(declaration))[1];
  if (code === 0) return null;
  const args =
    code >= 9027 && code <= 9029 ? pinned(vecOf<Pinned<Buf>>([isoNameText(self, file, declaration)])) : pinned(new Vec<Pinned<Buf>>());
  return isoRelated(self, file, declaration, code, args);
}

/** `findNearestDeclaration` */
function isoNearestDeclaration(self: Checker, file: FileId, node: Node): Node {
  const hir = checkerHir(self, file);
  // `isDeclarationEnoughForErrors`
  const result = hir.findAncestor(node, n => {
    const kind = hir.withKind(n);
    return isStatement(hir, n) || kind === Kind.VariableDeclaration || kind === Kind.PropertyDeclaration || kind === Kind.Parameter;
  });
  const withKind = hir.withKind(result);
  if (withKind === Kind.ExportAssignment) return result;
  if (withKind === Kind.ReturnStatement) {
    // `isFunctionLikeAndNotConstructor`
    return hir.findAncestor(result, n => {
      const kind = hir.withKind(n);
      return kindIsFunctionLikeDeclaration(kind) && kind !== Kind.Constructor;
    });
  }
  if (isStatement(hir, result)) return NODE_NONE;
  return result;
}

/** `addParentDeclarationRelatedInfo` */
function isoAddParentDeclaration(self: Checker, file: FileId, node: Node, reported: Pinned<IsoDiagnostic>): void {
  "use inline";
  const declaration = isoNearestDeclaration(self, file, node);
  const suggestion = isoSuggestion(self, file, declaration);
  if (suggestion !== null) reported.related.push(suggestion);
}

/** `createExpressionErrorEx`. `message` overrides TS9013. */
function isoExpressionError(self: Checker, file: FileId, node: Node, message: u32 | null): IsoDiagnostic {
  const hir = checkerHir(self, file);
  const declaration = isoNearestDeclaration(self, file, node);
  if (nodeIsNone(declaration)) return isoDiagnostic(self, file, node, message ?? 9013);
  // `isParentForIDDIagnostic`
  const parent = hir.findAncestorOrQuit(hir.parent(node), n => {
    const withKind = hir.withKind(n);
    switch (withKind) {
      case Kind.ExportAssignment:
        return { kind: ControlFlowKind.Break, value: true };
    }
    if (isStatement(hir, n)) return { kind: ControlFlowKind.Break, value: false };
    switch (withKind) {
      case Kind.ParenthesizedExpression:
      case Kind.AsExpression:
      case Kind.TypeAssertionExpression:
        return { kind: ControlFlowKind.Continue, value: true };
    }
    return { kind: ControlFlowKind.Break, value: true };
  });
  const isDirect = parent === declaration;
  const code = isDirect ? isoCodesOfDeclaration(hir.withKind(declaration))[0] : 9013;
  const reported = pinned(isoDiagnostic(self, file, node, message ?? code));
  const suggestion = isoSuggestion(self, file, declaration);
  if (suggestion !== null) reported.related.push(suggestion);
  if (!isDirect) reported.related.push(isoRelated(self, file, node, 9035, new Vec<Pinned<Buf>>()));
  return reported.moved();
}

/** `createAccessorTypeError` */
function isoAccessorError(self: Checker, file: FileId, node: Node): IsoDiagnostic {
  const hir = checkerHir(self, file);
  const func = hir.functionOf(node);
  const accessors = isoAccessors(self, file, func);
  const getter = accessors.getter;
  const setter = accessors.setter;
  const param = firstParameter(hir.fns[func]);
  const target = paramIdIsSome(param) && hir.fns[func].kind === FnKind.Setter ? hir.node<ParamId>(param, paramIdToNode) : node;
  const reported = pinned(isoDiagnostic(self, file, target, 9009));
  const all: Lasting<[u32 | null, u32][]> = [
    [setter, 9033],
    [getter, 9032],
  ];
  for (const [accessor, code] of all) {
    const related: Pinned<Reported> | null =
      accessor !== null ? isoRelated(self, file, hir.node<FnId>(accessor, fnIdToNode), code, new Vec<Pinned<Buf>>()) : null;
    if (related !== null) reported.related.push(related);
  }
  return reported.moved();
}

/** `createReturnTypeError` */
function isoReturnTypeError(self: Checker, file: FileId, node: Node): IsoDiagnostic {
  const [code, suggestion]: [u32, u32] = isoCodesOfDeclaration(checkerHir(self, file).withKind(node));
  const reported = pinned(isoDiagnostic(self, file, node, code));
  isoAddParentDeclaration(self, file, node, reported);
  reported.related.push(isoRelated(self, file, node, suggestion, new Vec<Pinned<Buf>>()));
  return reported.moved();
}

/** `createObjectLiteralError`, `createArrayLiteralError` */
function isoLiteralError(self: Checker, file: FileId, node: Node): IsoDiagnostic {
  const code = isoCodesOfDeclaration(checkerHir(self, file).withKind(node))[0];
  const reported = pinned(isoDiagnostic(self, file, node, code));
  isoAddParentDeclaration(self, file, node, reported);
  return reported.moved();
}

/** `createVariableOrPropertyError` */
function isoVariableOrPropertyError(self: Checker, file: FileId, node: Node): IsoDiagnostic {
  const code = isoCodesOfDeclaration(checkerHir(self, file).withKind(node))[0];
  const reported = pinned(isoDiagnostic(self, file, node, code));
  const suggestion = isoSuggestion(self, file, node);
  if (suggestion !== null) reported.related.push(suggestion);
  return reported.moved();
}

/** `createParameterError` */
function isoParameterError(self: Checker, file: FileId, node: Node, p: ParamId): IsoDiagnostic {
  const hir = checkerHir(self, file);
  if (hir.withKind(hir.parent(node)) === Kind.SetAccessor) return isoAccessorError(self, file, hir.parent(node));
  const addsUndefined = requiresAddingImplicitUndefined(self, file, p, null);
  if (!addsUndefined && nodeIsSome(hir.initializer(node))) return isoExpressionError(self, file, hir.initializer(node), null);
  const reported = pinned(isoDiagnostic(self, file, node, addsUndefined ? 9025 : 9011));
  const suggestion = isoSuggestion(self, file, node);
  if (suggestion !== null) reported.related.push(suggestion);
  return reported.moved();
}

/** `createGetIsolatedDeclarationErrors` */
function isoErrorFor(self: Checker, file: FileId, node: Node): IsoDiagnostic {
  const hir = checkerHir(self, file);
  if (nodeIsSome(hir.findAncestorKind(node, Kind.HeritageClause))) return isoDiagnostic(self, file, node, 9021);
  const kind = hir.withKind(node);
  const data = hir.data(node);
  // `IsPartOfTypeNode`, `IsTypeQueryNode`, `IsEntityName`, `IsEntityNameExpression`:
  // `createEntityInTypeNodeError`
  const holds = kind === Kind.Identifier || kind === Kind.QualifiedName || data.kind === NodeDataKind.Type;
  if (holds || (data.kind === NodeDataKind.Expr && isPropertyAccessEntityNameExpression(hir, data.value))) {
    const reported = pinned(isoDiagnostic(self, file, node, 9039));
    reported.args.become(vecOf<Pinned<Buf>>([sourceText(self, file, reported.start, reported.end)]));
    isoAddParentDeclaration(self, file, node, reported);
    return reported.moved();
  }
  switch (kind) {
    case Kind.GetAccessor:
    case Kind.SetAccessor:
      return isoAccessorError(self, file, node);
    case Kind.ComputedPropertyName:
    case Kind.ShorthandPropertyAssignment:
    case Kind.SpreadAssignment:
    case Kind.ArrayLiteralExpression:
    case Kind.SpreadElement:
      return isoLiteralError(self, file, node);
    case Kind.MethodDeclaration:
    case Kind.ConstructSignature:
    case Kind.FunctionExpression:
    case Kind.ArrowFunction:
    case Kind.FunctionDeclaration:
      return isoReturnTypeError(self, file, node);
    case Kind.BindingElement:
      return isoDiagnostic(self, file, node, 9019);
    case Kind.PropertyDeclaration:
    case Kind.VariableDeclaration:
      return isoVariableOrPropertyError(self, file, node);
  }
  if (data.kind === NodeDataKind.Param) return isoParameterError(self, file, node, data.value);
  switch (kind) {
    case Kind.PropertyAssignment:
      if (nodeIsSome(hir.initializer(node))) return isoExpressionError(self, file, hir.initializer(node), null);
      break;
    case Kind.ClassExpression:
      return isoExpressionError(self, file, node, 9022);
  }
  return isoExpressionError(self, file, node, null);
}

/** `getTypeOfSymbol(getSymbolOfDeclaration(node))`, or `null` if `node` doesn't declare anything. */
export function isoTypeOfDeclared(self: Checker, file: FileId, node: Node): TypeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const data = hir.data(node);
  let pat: PatId;
  switch (data.kind) {
    case NodeDataKind.Expr: {
      const e = data.value;
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Fn || kind.kind === ExprKindTag.Class) return typeOfExpr(self, file, e);
      if (kind.kind === ExprKindTag.Assign) {
        const value = kind.value;
        if (bound.isExpandoDeclaration(e)) {
          const ty = typeOfExpr(self, file, value);
          const ty2 = widenLiteral(self, ty);
          return getWidenedType(self, ty2);
        }
      }
      return null;
    }
    case NodeDataKind.Prop: {
      const p = data.value;
      return hir.props[p].kind !== PropKind.Spread ? typeOfLiteralProp(self, file, p) : null;
    }
    case NodeDataKind.Member:
      return isoTypeOfMember(self, file, data.value);
    case NodeDataKind.Stmt: {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      let symbol: SymbolId;
      matched2: {
        let e: ExprId;
        switch (kind.kind) {
          case StmtKindTag.Fn: {
            const f = kind.value;
            symbol = bound.fnSymbol[f];
            break matched2;
          }
          case StmtKindTag.Class: {
            const c = kind.value;
            symbol = bound.classSymbol[c];
            break matched2;
          }
          case StmtKindTag.ExportDefault:
            e = kind.value;
            break;
          case StmtKindTag.ExportAssign:
            e = kind.value;
            break;
          default:
            return null;
        }
        const ty = typeOfExpr(self, file, e);
        return getWidenedType(self, ty);
      }
      if (symbolIdIsNone(symbol)) return null;
      return typeOfSymbol(self, self.files.sym(file, symbol));
    }
    case NodeDataKind.VarDecl: {
      const d = data.value;
      const pat2 = hir.varDecls[d].pat;
      if (hir.pats[pat2].kind.kind !== PatKindTag.Ident) return null;
      pat = pat2;
      break;
    }
    case NodeDataKind.Param: {
      const p = data.value;
      if (isThisParameter(self, file, p)) return typeOfThisParameter(self, file, bound.paramFn[p]);
      return typeOfParam(self, file, data.value);
    }
    case NodeDataKind.PatProp: {
      const p = data.value;
      const pat2 = hir.patProps[p].value;
      if (hir.pats[pat2].kind.kind !== PatKindTag.Ident) return null;
      pat = pat2;
      break;
    }
    case NodeDataKind.PatElem: {
      const p = data.value;
      const pat2 = hir.patElems[p].pat;
      if (hir.pats[pat2].kind.kind !== PatKindTag.Ident) return null;
      pat = pat2;
      break;
    }
    default:
      return null;
  }
  // Every declaration of a `var` has the type of `symbol.ValueDeclaration`.
  const symbol = bound.patSymbol[pat];
  if (symbolIdIsSome(symbol)) {
    const symbol2 = self.files.sym(file, symbol);
    if ((self.files.flags(symbol2) & SYM_FLAGS_VARIABLE) !== 0) return typeOfSymbol(self, symbol2);
  }
  return typeOfPat(self, file, pat);
}

/**
 * `getTypeOfSymbol` for the symbol that the member `m` of a class, an interface or a type literal declares: the
 * symbol itself, uninstantiated. An instantiated generic signature has its own type parameters.
 */
export function isoTypeOfMember(self: Checker, file: FileId, m: MemberId): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const item = bound.memberOwner[m];
  let holder: TypeId;
  switch (item.kind) {
    case MemberOwnerKind.Class: {
      const class_ = classSym(self, file, item.value);
      if ((hir.members[m].flags & FLAGS_STATIC) !== 0) holder = typeOfSymbol(self, class_);
      else holder = declaredType(self, class_);
      break;
    }
    case MemberOwnerKind.Interface: {
      const i = item.value;
      const interface_ = self.files.sym(file, bound.interfaceSymbol[i]);
      holder = declaredType(self, interface_);
      break;
    }
    case MemberOwnerKind.TypeLiteral:
      holder = typeFromNode(self, file, item.value);
      break;
    case MemberOwnerKind.None:
      return TYPE_ID_BLANK;
  }
  const members = checkerMembers(self, holder);
  if (members !== null) {
    const source: PropSource = { kind: PropSourceKind.Symbol, value: symbolOfMember(self, file, m) };
    const key = hir.members[m].key;
    const name = key.kind === PropKeyKind.Computed ? null : declaredMemberName(self, file, key);
    const prop = name !== null ? members.resolved.prop(name) : null;
    const prop2 =
      prop !== null && equalsPropSource(prop.source, source)
        ? prop
        : (members.resolved.shape.props.find(item => equalsPropSource(item.source, source)) ?? null);
    if (prop2 !== null) return typeOfProp(self, prop2, MAPPER_ID_IDENTITY);
  }
  return typeOfMemberDeclaration(self, file, m);
}

/** `reportExpandoFunctionErrors`: 9023 at the first assignment of each property to the function `node` declares. */
export function isoReportExpandos(self: Checker, tx: Pinned<Emit>, node: Node): void {
  const ty = isoTypeOfDeclared(self, tx.file, node);
  if (ty === null) return;
  for (const target of isoExpandoTargets(self, tx.file, ty).all()) {
    const reported = pinned(isoDiagnostic(self, tx.file, checkerHir(self, tx.file).node<ExprId>(target, exprIdToNode), 9023));
    tx.reported.push(reported);
  }
}

/**
 * `GetPropertiesOfContainerFunction`, `IsExpandoPropertyDeclaration`: the left sides of the assignments in `file`
 * that are the `ValueDeclaration` of a property of `ty`.
 */
function isoExpandoTargets(self: Checker, file: FileId, ty: TypeId): Vec<ExprId> {
  const members = checkerMembers(self, ty);
  if (members === null) return new Vec<u32>();
  const targets = pinned(new Vec<u32>());
  for (const prop of members.resolved.shape.props) {
    const source = prop.source;
    if (source.kind === PropSourceKind.Symbol) {
      const sym = source.value;
      const valueDeclaration = self.files.valueDeclaration(sym);
      if (
        valueDeclaration !== null &&
        (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
      ) {
        const of = valueDeclaration[0];
        const first = getValueOfDecl(valueDeclaration[1]);
        if (of === file) {
          const kind = checkerHir(self, file).exprs[first].kind;
          if (kind.kind === ExprKindTag.Assign) targets.push(kind.target);
        }
      }
    }
  }
  return targets.moved();
}

/** `isBoundExpando` */
function isoIsBoundExpando(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  let left: ExprId;
  if (kind.kind === ExprKindTag.Assign) left = kind.target;
  else if (kind.kind === ExprKindTag.Binary) left = kind.left;
  else return false;
  if (fileInCheckedKind(hir, left).kind !== ExprKindTag.Dot || isParenthesized(checkerHir(self, file), left)) return false;
  // `GetLeftmostExpression(left, stopAtCallExpressions)`
  let at: ExprId = left;
  for (;;) {
    const kind = fileInCheckedKind(hir, at);
    let next: ExprId;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Unary:
          if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
            next = kind.operand;
            break matched;
          }
          break;
        case ExprKindTag.Binary:
          next = kind.left;
          break matched;
        case ExprKindTag.Assign:
          next = kind.target;
          break matched;
        case ExprKindTag.Cond:
          next = kind.test;
          break matched;
        case ExprKindTag.TaggedTemplate: {
          const call = kind.value;
          next = hir.calls[call].callee;
          break matched;
        }
        case ExprKindTag.As:
          next = kind.expr;
          break matched;
        case ExprKindTag.Satisfies:
          next = kind.expr;
          break matched;
        case ExprKindTag.AsConst:
          next = kind.value;
          break matched;
        case ExprKindTag.NonNull:
          next = kind.value;
          break matched;
        case ExprKindTag.Dot:
          next = kind.obj;
          break matched;
        case ExprKindTag.Index:
          next = kind.obj;
          break matched;
      }
      break;
    }
    if (isParenthesized(checkerHir(self, file), next)) return false;
    at = next;
  }
  const kind2 = hir.exprs[at].kind;
  if (kind2.kind !== ExprKindTag.Ident) return false;
  const name = kind2.value;
  const sym = symbolOfIdentifier(self, file, at, name);
  if (sym === null) return false;
  const flags = self.files.flags(sym);
  // `getSymbolOfDeclaration(ref)`: `module` and `exports` are declared by the source file, whose symbol is the
  // module.
  let host: Sym;
  if ((flags & SYM_FLAGS_MODULE_EXPORTS) !== 0) host = self.files.fileSymbol(sym.file);
  else if ((flags & SYM_FLAGS_VALUE) !== 0) host = sym;
  else return false;
  const ty = typeOfSymbol(self, host);
  // `IsExpandoPropertyDeclaration(p.ValueDeclaration)`
  const tyMembers = checkerMembers(self, ty);
  if (tyMembers === null) return false;
  const found = tyMembers.resolved.shape.props.some(item => {
    const source = item.source;
    if (source.kind !== PropSourceKind.Symbol) return false;
    const sym = source.value;
    const valueDeclaration = self.files.valueDeclaration(sym);
    if (
      valueDeclaration !== null &&
      (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)
    ) {
      return true;
    }
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ExportsProperty) {
      const file = valueDeclaration[0];
      const e = getValueOfDecl(valueDeclaration[1]);
      if (checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Assign) return true;
      return false;
    }
    return false;
  });
  return found;
}

/** `isChildOfBoundExpando` */
function isoIsChildOfBoundExpando(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  const expando = hir.findAncestorOrQuit(node, n => {
    const withKind = hir.withKind(n);
    const data = hir.data(n);
    if (withKind === Kind.SourceFile || withKind === Kind.Block) return { kind: ControlFlowKind.Break, value: false };
    if (data.kind === NodeDataKind.Expr) {
      if (isoIsBoundExpando(self, file, data.value)) return { kind: ControlFlowKind.Break, value: true };
    }
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return nodeIsSome(expando);
}

/** `SymbolTrackerImpl.ReportInferenceFallback` for a node of the file. */
export function isoReport(self: Checker, tx: Pinned<Emit>, node: Node): void {
  "use inline";
  if (nodeIsNone(node)) return;
  isoReportExpandos(self, tx, node);
  if (!isoIsChildOfBoundExpando(self, tx.file, node)) {
    const reported = pinned(isoErrorFor(self, tx.file, node));
    tx.reported.push(reported);
  }
}

/** `isoReport` for the parameter name in `predicate`, which is its first word or the one after `asserts`. */
export function isoReportPredicateParameter(self: Checker, tx: Pinned<Emit>, predicate: TypeNodeId): void {
  const hir = checkerHir(self, tx.file);
  const kind = hir.types[predicate].kind;
  if (kind.kind !== TypeNodeKindTag.Predicate) return;
  const { param, asserts } = kind;
  const before = tx.reported.length;
  isoReport(self, tx, hir.node<TypeNodeId>(predicate, typeNodeIdToNode));
  // `isoReport` reports nothing for a child of a bound expando.
  if (tx.reported.length > before) {
    const last = tx.reported.length - 1;
    if (tx.reported.length > 0 && tx.reported.room[last].code === 9039) {
      const reported = tx.reported.room[last];
      if (asserts) {
        const after = reported.start + 7;
        reported.start = skipTrivia(cowDeref_U8s(hir.text), after) >>> 0;
      }
      const name = atoms(self).bytes(param);
      reported.end = (reported.start + (name.length >>> 0)) >>> 0;
      reported.args.become(vecOf([Buf.of(name)]));
    }
  }
}

/**
 * `GetAllAccessorDeclarationsForDeclaration`: the getter and the setter that share a symbol with the accessor
 * `func`.
 */
function isoAccessors(self: Checker, file: FileId, func: FnId): Accessors {
  const isGetter = checkerHir(self, file).fns[func].kind === FnKind.Getter;
  const expected = isGetter ? FnKind.Setter : FnKind.Getter;
  // `Accessors` only has functions of `file`.
  const sibling = siblingAccessor(self, file, func, expected);
  const sibling2 = sibling !== null && sibling[0] === file ? sibling[1] : null;
  if (isGetter) return new Accessors(func, sibling2);
  return new Accessors(sibling2, func);
}

/** `isContextuallyTyped` */
function isoIsContextuallyTyped(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  // Matches on the node data, not on `kind`, which looks up a member's parent. This walks up to the file for
  // every declaration without a type.
  const typed = hir.findAncestor(hir.parent(node), n => {
    const data = hir.data(n);
    switch (data.kind) {
      case NodeDataKind.Expr: {
        const e = data.value;
        switch (hir.exprs[e].kind.kind) {
          case ExprKindTag.Call:
          case ExprKindTag.ImportCall:
          case ExprKindTag.Satisfies:
          case ExprKindTag.As:
          case ExprKindTag.Jsx:
            return true;
          default:
            return false;
        }
        break;
      }
      case NodeDataKind.VarDecl: {
        const d = data.value;
        // `as const` is handled separately. An expression in JSX is in a `JsxExpression`, which isn't a node here.
        // `IsVariableParameterOrProperty`
        return typeNodeIdIsSome(hir.varDecls[d].ty);
      }
      case NodeDataKind.Param: {
        const p = data.value;
        return typeNodeIdIsSome(hir.params[p].ty);
      }
      case NodeDataKind.Member: {
        const m = data.value;
        return hir.members[m].kind === MemberKind.Property && typeNodeIdIsSome(hir.members[m].ty);
      }
      default:
        return false;
    }
  });
  return nodeIsSome(typed);
}

/** `pseudochecker.IsInConstContext` */
function isoIsInConstContext(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  // `isConstContextPropagatingKind`
  const assertion = hir.findAncestor(hir.parent(hir.node<ExprId>(e, exprIdToNode)), n => {
    const withKind = hir.withKind(n);
    let holds: boolean;
    switch (withKind) {
      case Kind.ArrayLiteralExpression:
      case Kind.ObjectLiteralExpression:
      case Kind.ParenthesizedExpression:
      case Kind.SpreadElement:
      case Kind.PropertyAssignment:
      case Kind.ShorthandPropertyAssignment:
      case Kind.TemplateSpan:
      case Kind.PrefixUnaryExpression:
        holds = true;
        break;
      default:
        holds = false;
    }
    return !holds;
  });
  const data = hir.data(assertion);
  if (data.kind === NodeDataKind.Expr) {
    const a = data.value;
    if (hir.exprs[a].kind.kind === ExprKindTag.AsConst) return true;
  }
  return false;
}

/** `typeNodeCouldReferToUndefined` */
function isoTypeNodeCouldBeUndefined(hir: Pinned<FileInInArena>, t: TypeNodeId): boolean {
  const kind = hir.types[t].kind;
  let types: IdList<TypeNodeId>;
  switch (kind.kind) {
    case TypeNodeKindTag.Ref:
    case TypeNodeKindTag.IndexedAccess:
    case TypeNodeKindTag.Typeof:
    case TypeNodeKindTag.Import:
    case TypeNodeKindTag.Cond:
    case TypeNodeKindTag.Keyof:
    case TypeNodeKindTag.Readonly:
    case TypeNodeKindTag.UniqueSymbol:
    case TypeNodeKindTag.Unique:
    case TypeNodeKindTag.Predicate:
      return true;
    case TypeNodeKindTag.Keyword:
      if (kind.value === Keyword.Undefined) return true;
      return false;
    case TypeNodeKindTag.Union:
      types = kind.value;
      break;
    case TypeNodeKindTag.Intersection:
      types = kind.value;
      break;
    default:
      return false;
  }
  const range = types.range();
  const all = hir.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => isoTypeNodeCouldBeUndefined(hir, typeNodeIdFrom(all[i])));
}

/** `CouldAlreadyReferToUndefinedType` */
export function isoCouldBeUndefined(hir: Pinned<FileInInArena>, pt: Pseudo): boolean {
  switch (pt.kind) {
    case PseudoKind.NoResult:
    case PseudoKind.Inferred:
    case PseudoKind.Undefined:
      return true;
    case PseudoKind.MaybeConst: {
      const { constant, regular } = pt;
      // `isUndefinedPseudoType`
      let innermost = constant.value;
      for (;;) {
        if (innermost.kind !== PseudoKind.MaybeConst) break;
        innermost = innermost.constant.value;
      }
      return innermost.kind === PseudoKind.Undefined || isoCouldBeUndefined(hir, regular.value);
    }
    case PseudoKind.Direct:
      return isoTypeNodeCouldBeUndefined(hir, pt.value);
    case PseudoKind.Union: {
      const members = pt.value;
      return members.all().some(x => isoCouldBeUndefined(hir, x));
    }
    default:
      return false;
  }
}

/** `addUndefinedIfDefinitelyRequired` */
function isoAddUndefined(hir: Pinned<FileInInArena>, pt: Pseudo): Pseudo {
  "use inline";
  if (isoCouldBeUndefined(hir, pt)) return pt;
  return { kind: PseudoKind.Union, value: pinned(vecOf([pt, { kind: PseudoKind.Undefined }])) };
}

function isoInferred(of: Node): Pseudo {
  "use inline";
  return { kind: PseudoKind.Inferred, of, errors: new Vec<u32>(), isSignatureReturn: false };
}

function isoMaybeConst(at: ExprId, constant: Pseudo, regular: Pseudo): Pseudo {
  "use inline";
  return { kind: PseudoKind.MaybeConst, at, constant: boxed<Pseudo>(constant), regular: boxed<Pseudo>(regular) };
}

/** True if `pt` is `PseudoTypeInferred` without error nodes. */
function isoIsPlainlyInferred(pt: Pseudo): boolean {
  "use inline";
  if (pt.kind === PseudoKind.Inferred) {
    if (pt.errors.length === 0) return true;
  }
  return false;
}

/** `typeFromExpression` */
function isoPseudoOfExpr(self: Checker, file: FileId, e: ExprId): Pseudo {
  const hir = checkerHir(self, file);
  if (isStackLow(self)) return isoInferred(hir.node<ExprId>(e, exprIdToNode));
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Missing: {
      // `OmittedExpression`. The placeholder the parser creates for a missing expression is an identifier with
      // empty text.
      const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        if (hir.exprs[parent].kind.kind === ExprKindTag.Array) return { kind: PseudoKind.Undefined };
      }
      return isoInferred(hir.node<ExprId>(e, exprIdToNode));
    }
    case ExprKindTag.Ident:
      if (kind.value === KNOWN_undefined) return { kind: PseudoKind.Undefined };
      break;
    case ExprKindTag.Null:
      return { kind: PseudoKind.Null };
    case ExprKindTag.Fn: {
      const f = kind.value;
      const kind2 = hir.fns[f].kind;
      if (kind2 === FnKind.Expr || kind2 === FnKind.Arrow) {
        // `typeFromFunctionLikeExpression`
        const full = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: f });
        if (typeNodeIdIsSome(full)) return { kind: PseudoKind.Direct, value: full };
        const returns = isoPseudoOfReturn(self, file, f);
        const params = pinned(isoPseudoParams(self, file, f));
        return { kind: PseudoKind.Signature, func: f, params, returns: boxed<Pseudo>(returns) };
      }
      break;
    }
    case ExprKindTag.As:
      return { kind: PseudoKind.Direct, value: kind.ty };
    case ExprKindTag.AsConst:
      return isoPseudoOfExpr(self, file, kind.value);
    case ExprKindTag.Unary: {
      const { op, operand } = kind;
      if (isoIsPrimitiveLiteral(self, file, e, true)) {
        // `typeFromPrimitiveLiteralPrefix`
        const literal: Pseudo = { kind: PseudoKind.Literal, value: op === UnOp.Plus ? operand : e };
        const regular: Pseudo =
          hir.exprs[operand].kind.kind === ExprKindTag.BigInt ? { kind: PseudoKind.BigInt } : { kind: PseudoKind.Number };
        return isoMaybeConst(e, literal, regular);
      }
      break;
    }
    case ExprKindTag.Array: {
      const items = kind.value;
      // `typeFromArrayLiteral`, `canGetTypeFromArrayLiteral`
      let error: ExprId | null;
      if (!isoIsInConstContext(self, file, e)) {
        error = e;
      } else {
        const range = items.range();
        const all = hir.ids;
        const [from, to] = range;
        let found: u32 | null = null;
        for (let i = from; i < to; i++) {
          const item = exprIdFrom(all[i]);
          if (hir.exprs[item].kind.kind === ExprKindTag.Spread) {
            found = item;
            break;
          }
        }
        error = found;
      }
      if (error !== null) {
        return {
          kind: PseudoKind.Inferred,
          of: hir.node<ExprId>(e, exprIdToNode),
          errors: pinned(vecOf([hir.node<ExprId>(error, exprIdToNode)])),
          isSignatureReturn: false,
        };
      }
      if (isoIsContextuallyTyped(self, file, hir.node<ExprId>(e, exprIdToNode))) return isoInferred(hir.node<ExprId>(e, exprIdToNode));
      const elements = pinned(roomy<Pseudo>(items.len));
      const range = items.range();
      const all = hir.ids;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const item = exprIdFrom(all[i]);
        elements.push(isoPseudoOfExpr(self, file, item));
      }
      return { kind: PseudoKind.Tuple, value: elements };
    }
    case ExprKindTag.Object: {
      const props = kind.value;
      return isoPseudoOfObject(self, file, e, props);
    }
    case ExprKindTag.Class:
      return {
        kind: PseudoKind.Inferred,
        of: hir.node<ExprId>(e, exprIdToNode),
        errors: vecOf<u32>([hir.node<ExprId>(e, exprIdToNode)]),
        isSignatureReturn: false,
      };
    case ExprKindTag.Template:
      if (!kind.exprs.isEmpty()) {
        if (isoIsInConstContext(self, file, e)) return isoInferred(hir.node<ExprId>(e, exprIdToNode));
        return isoMaybeConst(e, isoInferred(hir.node<ExprId>(e, exprIdToNode)), { kind: PseudoKind.String });
      }
      return isoMaybeConst(e, { kind: PseudoKind.Literal, value: e }, { kind: PseudoKind.String });
    case ExprKindTag.Number:
      return isoMaybeConst(e, { kind: PseudoKind.Literal, value: e }, { kind: PseudoKind.Number });
    case ExprKindTag.String:
      return isoMaybeConst(e, { kind: PseudoKind.Literal, value: e }, { kind: PseudoKind.String });
    case ExprKindTag.BigInt:
      return isoMaybeConst(e, { kind: PseudoKind.Literal, value: e }, { kind: PseudoKind.BigInt });
    case ExprKindTag.True:
      return isoMaybeConst(e, { kind: PseudoKind.True }, { kind: PseudoKind.Boolean });
    case ExprKindTag.False:
      return isoMaybeConst(e, { kind: PseudoKind.False }, { kind: PseudoKind.Boolean });
  }
  return isoInferred(hir.node<ExprId>(e, exprIdToNode));
}

/** Where the first syntax error that starts between `from` and `to` starts. */
function isoFirstSyntaxError(self: Checker, file: FileId, from: u32, to: u32): u32 | null {
  const syntaxErrors: [FileId, Pinned<Vec<u32>>] | null = self.syntaxErrors;
  if (syntaxErrors === null || syntaxErrors[0] !== file) {
    const all = cowDeref<Diagnostic, Records<Diagnostic>>(checkerHir(self, file).diagnostics);
    const starts = pinned(new Vec<u32>());
    for (const item of all) {
      if (item.kind !== DiagnosticKind.Parse) continue;
      starts.push(item.start);
    }
    sharedSortUnstable6<u32>(starts.all());
    self.syntaxErrors = [file, starts];
  }
  const syntaxErrors2: [FileId, Pinned<Vec<u32>>] | null = self.syntaxErrors;
  if (syntaxErrors2 === null) return null;
  const starts = syntaxErrors2[1];
  const at = partitionPoint(starts.room, 0, starts.length, (given): boolean => given < from);
  const first = at < starts.length ? starts.room[at] : null;
  return first !== null && first <= to ? first : null;
}

/** `prop.Flags&NodeFlagsThisNodeHasError != 0`: an accessor or a method that ends in its parameter list. */
function isoHasErrorAtEnd(self: Checker, file: FileId, p: PropId): boolean {
  "use cold";
  const hir = checkerHir(self, file);
  const end = hir.props[p].end;
  const kind = hir.props[p].kind;
  if (!(kind === PropKind.Getter || kind === PropKind.Setter || kind === PropKind.Method)) return false;
  const func = fnIdSome(hir.functionOf(hir.node<PropId>(p, propIdToNode)));
  if (func === null) return false;
  if (
    hir.fns[func].body.kind !== FnBodyKind.None ||
    typeNodeIdIsSome(hir.fns[func].ret) ||
    endsWithText(cut(cowDeref_U8s(hir.text), 0, end), ")")
  )
    return false;
  // `canParseSemicolon`. At another token there is a missing body, which is the node that is marked.
  const next = skipTriviaFrom(self, file, end);
  const all = cowDeref_U8s(hir.text);
  const canParseSemicolon =
    !(next < all.length) ||
    (next < all.length && (all[next] === 59 || all[next] === 125)) ||
    containsChar(cut(cowDeref_U8s(hir.text), end, next), 10);
  return canParseSemicolon && isoFirstSyntaxError(self, file, next, next) !== null;
}

/**
 * `prop.Name().Flags&NodeFlagsThisNodeHasError != 0`. The parser marks the node that it finishes next after a syntax
 * error. `previous` is the property in front of `p` in `literal`.
 */
function isoHasErrorInName(self: Checker, file: FileId, literal: ExprId, previous: PropId | null, p: PropId): boolean {
  "use cold";
  const hir = checkerHir(self, file);
  const text = cowDeref_U8s(hir.text);
  const prop = hir.props[p];
  const name = skipTriviaFrom(self, file, prop.pos);
  // The expression in a computed name is a node. The name is marked if the `]` is missing.
  if (name < text.length && text[name] === ch("[")) {
    const at = prop.value;
    const to = at < hir.exprs.length ? hir.exprs[at].pos : prop.end;
    const at2: u32 | null = isoFirstSyntaxError(self, file, (name + 1) >>> 0, to);
    if (at2 === null) return false;
    const before = endOfTokenBefore(self, file, at2);
    const last: u8 | null = before > 0 ? text[before - 1] : null;
    return last !== null && (isAsciiAlphanumeric(last) || last === 39 || last === 34 || last === 96 || last === 46);
  }
  const kind = prop.kind;
  const isAccessor = kind === PropKind.Getter || kind === PropKind.Setter;
  // A modifier and a `*` are nodes.
  if (!isAccessor && prop.start < prop.pos) return false;
  let from: u32;
  if (previous !== null) {
    const delimiter = skipTriviaFrom(self, file, hir.props[previous].end);
    from = (delimiter + bitOf(delimiter < text.length && text[delimiter] === ch(","))) >>> 0;
  } else {
    let fromPos: u32 = hir.exprs[literal].pos;
    for (;;) {
      const before = endOfTokenBefore(self, file, fromPos);
      let x: [usize, u8] | null;
      if (before >= 1) {
        const it = before - 1;
        x = [it, text[it]];
      } else {
        x = null;
      }
      if (x !== null && (x[1] === ch("(") || x[1] === ch("[") || x[1] === ch("{"))) {
        const open = x[0];
        fromPos = open >>> 0;
      } else {
        from = fromPos;
        break;
      }
    }
  }
  return isoFirstSyntaxError(self, file, from, name) !== null;
}

/** `typeFromObjectLiteral`, `canGetTypeFromObjectLiteral` */
function isoPseudoOfObject(self: Checker, file: FileId, e: ExprId, props: Span<PropId>): Pseudo {
  const hir = checkerHir(self, file);
  const errors = pinned(new Vec<u32>());
  let previous: PropId | null = null;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    const before = previous;
    previous = p as u32 | null;
    const { kind: x, key: x2 } = prop;
    if (x === PropKind.Shorthand || x === PropKind.Spread) {
      errors.push(hir.node<PropId>(p, propIdToNode));
    } else if (hir.hasParseDiagnostics && isoHasErrorAtEnd(self, file, p)) {
      errors.push(hir.node<PropId>(p, propIdToNode));
    } else if ((hir.hasParseDiagnostics as boolean) && isoHasErrorInName(self, file, e, before, p)) {
      errors.push(nodeWith(hir.node<PropId>(p, propIdToNode), Part.Name));
    } else if (x2.kind === PropKeyKind.Private) {
      // A private name outside a class doesn't declare anything.
      errors.push(hir.node<PropId>(p, propIdToNode));
    } else {
      done5: {
        if (x2.kind === PropKeyKind.None) {
          const all = cowDeref_U8s(hir.text);
          const at = prop.pos;
          if (at < all.length && all[at] === ch("#")) {
            errors.push(hir.node<PropId>(p, propIdToNode));
            break done5;
          }
        }
        if (x2.kind === PropKeyKind.Computed) {
          const name = x2.value;
          if (isParenthesized(checkerHir(self, file), name) || !isoIsPrimitiveLiteral(self, file, name, false))
            errors.push(nodeWith(hir.node<PropId>(p, propIdToNode), Part.Name));
        }
      }
    }
  }
  if (errors.length !== 0) return { kind: PseudoKind.Inferred, of: hir.node<ExprId>(e, exprIdToNode), errors, isSignatureReturn: false };
  const elements = pinned(roomy<PseudoElement>(props.len));
  const fromStart = props.start;
  const end2 = (props.start + props.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    const func = fnIdSome(hir.functionOf(hir.node<PropId>(p, propIdToNode)));
    const propKind = prop.kind;
    let kind: PseudoElementKind;
    if (propKind === PropKind.Method && func !== null) {
      const full = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Fn, value: func });
      if (typeNodeIdIsSome(full)) {
        kind = { kind: PseudoElementKindTag.Property, value: { kind: PseudoKind.Direct, value: full } };
      } else {
        const params = pinned(isoPseudoParams(self, file, func));
        const returns = isoPseudoOfSignature(self, file, func);
        kind = { kind: PseudoElementKindTag.Method, func, params, returns };
      }
    } else if (propKind === PropKind.Init && exprIdIsSome(prop.value)) {
      kind = { kind: PseudoElementKindTag.Property, value: isoPseudoOfExpr(self, file, prop.value) };
    } else if ((propKind === PropKind.Getter || propKind === PropKind.Setter) && func !== null) {
      const kind2 = isoPseudoAccessorMember(self, file, func);
      if (kind2 !== null) kind = kind2;
      else continue;
    } else {
      continue;
    }
    elements.push(new PseudoElement(p, kind));
  }
  return { kind: PseudoKind.Object, value: elements };
}

/** `getAccessorMember` */
function isoPseudoAccessorMember(self: Checker, file: FileId, func: FnId): PseudoElementKind | null {
  const hir = checkerHir(self, file);
  const accessors = isoAccessors(self, file, func);
  const getter = accessors.getter;
  const setter = accessors.setter;
  const isGetter = hir.fns[func].kind === FnKind.Getter;
  if (getter !== null && setter !== null && typeNodeIdIsSome(hir.fns[getter].ret)) {
    const at = firstParameter(hir.fns[setter]);
    if (at < hir.params.length && typeNodeIdIsSome(hir.params[at].ty)) {
      // Both are annotated, possibly with different types, so both are preserved.
      if (isGetter) {
        const ty = isoPseudoOfAccessor(self, file, func);
        return { kind: PseudoElementKindTag.Getter, ty };
      }
      const all = isoPseudoParams(self, file, func).all();
      const pseudoParams = isoPseudoParams(self, file, func).all();
      if (0 >= pseudoParams.length) return null;
      const param = pseudoParams[0];
      return { kind: PseudoElementKindTag.Setter, param };
    }
  }
  const other = isGetter ? setter : getter;
  // `allAccessors.FirstAccessor`
  if (other !== null && hir.fns[other].start < hir.fns[func].start) return null;
  return { kind: PseudoElementKindTag.Property, value: isoPseudoOfAccessor(self, file, func) };
}

/** `typeFromAccessor` */
export function isoPseudoOfAccessor(self: Checker, file: FileId, func: FnId): Pseudo {
  const hir = checkerHir(self, file);
  const accessors = isoAccessors(self, file, func);
  const getter = accessors.getter;
  const setter = accessors.setter;
  const other = hir.fns[func].kind === FnKind.Getter ? setter : getter;
  const accessor: FnId | null = func;
  let typeNodeId: TypeNodeId;
  if (accessor !== null && hir.fns[accessor].kind === FnKind.Getter) {
    typeNodeId = hir.fns[accessor].ret;
  } else if (accessor !== null) {
    const at = firstParameter(hir.fns[accessor]);
    typeNodeId = at < hir.params.length ? hir.params[at].ty : TYPE_NODE_ID_NONE;
  } else {
    typeNodeId = TYPE_NODE_ID_NONE;
  }
  let annotationNode: TypeNodeId = typeNodeId;
  if (typeNodeIdIsNone(annotationNode)) {
    if (other !== null && hir.fns[other].kind === FnKind.Getter) {
      // `getTypeAnnotationFromAccessor`
      annotationNode = hir.fns[other].ret;
    } else if (other !== null) {
      const at = firstParameter(hir.fns[other]);
      annotationNode = at < hir.params.length ? hir.params[at].ty : TYPE_NODE_ID_NONE;
    } else {
      annotationNode = TYPE_NODE_ID_NONE;
    }
  }
  if (typeNodeIdIsSome(annotationNode) && hir.types[annotationNode].kind.kind !== TypeNodeKindTag.Predicate) {
    return { kind: PseudoKind.Direct, value: annotationNode };
  }
  if (getter === null) return { kind: PseudoKind.NoResult, value: hir.node<FnId>(func, fnIdToNode) };
  const other2 = isoPseudoOfSignature(self, file, getter);
  if (other2.kind === PseudoKind.Inferred) {
    const { of, errors, isSignatureReturn } = other2;
    if (errors.length === 0) {
      const errors2 = pinned(vecOf<u32>([hir.node<FnId>(getter, fnIdToNode)]));
      if (setter !== null) errors2.push(hir.node<FnId>(setter, fnIdToNode));
      return { kind: PseudoKind.Inferred, of, errors: errors2, isSignatureReturn };
    }
  }
  return other2;
}

/** `GetReturnTypeOfSignature` */
export function isoPseudoOfReturn(self: Checker, file: FileId, func: FnId): Pseudo {
  if (checkerHir(self, file).fns[func].kind === FnKind.Getter) return isoPseudoOfAccessor(self, file, func);
  return isoPseudoOfSignature(self, file, func);
}

/** `createReturnFromSignature`, `typeFromSingleReturnExpression` */
function isoPseudoOfSignature(self: Checker, file: FileId, func: FnId): Pseudo {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const f = hir.fns[func];
  if (typeNodeIdIsSome(f.ret)) return { kind: PseudoKind.Direct, value: f.ret };
  const node = hir.node<FnId>(func, fnIdToNode);
  // `isValueSignatureDeclaration`
  const kind = f.kind;
  let isValue: boolean;
  switch (kind) {
    case FnKind.Expr:
    case FnKind.Arrow:
    case FnKind.Decl:
    case FnKind.Constructor:
    case FnKind.Getter:
    case FnKind.Setter:
      isValue = true;
      break;
    case FnKind.Method:
      isValue = hir.withKind(node) === Kind.MethodDeclaration;
      break;
    default:
      isValue = false;
  }
  if (!isValue) return { kind: PseudoKind.NoResult, value: node };
  const inferredReturn: Pseudo = { kind: PseudoKind.Inferred, of: node, errors: new Vec<u32>(), isSignatureReturn: true };
  let candidate: ExprId = EXPR_ID_NONE;
  const body = f.body;
  matched: {
    switch (body.kind) {
      case FnBodyKind.None:
        break matched;
    }
    if ((f.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return inferredReturn;
    switch (body.kind) {
      case FnBodyKind.Expr:
        candidate = body.value;
        break;
      case FnBodyKind.Block: {
        const range = bound.fns[func].returns.range();
        const all = bound.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const s = stmtIdFrom(all[i]);
          const kind = hir.stmts[s].kind;
          if (kind.kind !== StmtKindTag.Return) continue;
          const returned = kind.value;
          if (!equalsParent(bound.parentOfStmt(s), { kind: ParentKind.FnBody, value: func }) || exprIdIsSome(candidate)) {
            candidate = EXPR_ID_NONE;
            break;
          }
          candidate = returned;
        }
        break;
      }
    }
  }
  if (exprIdIsNone(candidate)) return inferredReturn;
  if (!isoIsContextuallyTyped(self, file, hir.node<ExprId>(candidate, exprIdToNode))) return isoPseudoOfExpr(self, file, candidate);
  const kind2 = hir.exprs[candidate].kind;
  if (kind2.kind === ExprKindTag.As) {
    const ty = kind2.ty;
    if (!isParenthesized(checkerHir(self, file), candidate)) return { kind: PseudoKind.Direct, value: ty };
  }
  return inferredReturn;
}

/** `lastRequiredParamIndex` */
function isoLastRequired(hir: Pinned<FileInInArena>, params: Span<ParamId>): usize {
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  const x = lastPositionFrom(from, end, i => {
    const p = paramIdFrom(i);
    return (hir.params[p].flags & (FLAGS_REST | FLAGS_OPTIONAL)) === 0 && exprIdIsNone(hir.params[p].default_);
  });
  return x !== null ? x + 1 : 0;
}

/** `cloneParameters` */
function isoPseudoParams(self: Checker, file: FileId, func: FnId): Vec<PseudoParam> {
  const hir = checkerHir(self, file);
  const params = hir.fns[func].params;
  const lastRequired = isoLastRequired(hir, params);
  const all = pinned(roomy<PseudoParam>(params.len + 1));
  const this_ = paramIdSome(hir.fns[func].thisParam);
  if (this_ !== null) all.push(new PseudoParam(this_, false, isoPseudoOfParam(self, file, this_)));
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const p = paramIdFrom(from + i);
    const isOptional = (hir.params[p].flags & FLAGS_OPTIONAL) !== 0 || (exprIdIsSome(hir.params[p].default_) && i + 1 >= lastRequired);
    const ty = isoPseudoOfParam(self, file, p);
    all.push(new PseudoParam(p, isOptional, ty));
  }
  return all.moved();
}

/** `typeFromParameter`, `typeFromParameterWorker` */
function isoPseudoOfParam(self: Checker, file: FileId, p: ParamId): Pseudo {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const param = hir.params[p];
  const func = bound.paramFn[p];
  if (fnIdIsNone(func)) return { kind: PseudoKind.NoResult, value: hir.node<ParamId>(p, paramIdToNode) };
  if (hir.fns[func].kind === FnKind.Setter) return isoPseudoOfAccessor(self, file, func);
  // "Fast path: no initializer means we never need parameter position info."
  if (exprIdIsNone(param.default_)) {
    const annotated = typeNodeIdSome(param.ty);
    if (annotated !== null) return { kind: PseudoKind.Direct, value: annotated };
    return { kind: PseudoKind.NoResult, value: hir.node<ParamId>(p, paramIdToNode) };
  }
  const isStrict = self.files.options.strictNullChecks;
  const params = hir.fns[func].params;
  const hasRequiredAfter = ((p - params.start) >>> 0) + 1 < isoLastRequired(hir, params);
  if (typeNodeIdIsSome(param.ty)) {
    const annotated: Pseudo = { kind: PseudoKind.Direct, value: param.ty };
    if (isStrict && hasRequiredAfter) return isoAddUndefined(hir, annotated);
    return annotated;
  }
  if (hir.pats[param.pat].kind.kind !== PatKindTag.Ident || isoIsContextuallyTyped(self, file, hir.node<ParamId>(p, paramIdToNode))) {
    return { kind: PseudoKind.NoResult, value: hir.node<ParamId>(p, paramIdToNode) };
  }
  const other = isoPseudoOfExpr(self, file, param.default_);
  let fromDefault: Pseudo;
  if (other.kind === PseudoKind.Inferred && other.errors.length === 0) {
    // The error moves up to the parameter.
    fromDefault = {
      kind: PseudoKind.Inferred,
      of: other.of,
      errors: vecOf<u32>([hir.node<ParamId>(p, paramIdToNode)]),
      isSignatureReturn: false,
    };
  } else {
    fromDefault = other;
  }
  if (isStrict && hasRequiredAfter) return isoAddUndefined(hir, fromDefault);
  return fromDefault;
}

/** `GetTypeOfDeclaration` */
export function isoPseudoOfDeclaration(self: Checker, file: FileId, node: Node): Pseudo {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const data = hir.data(node);
  switch (data.kind) {
    case NodeDataKind.Param:
      return isoPseudoOfParam(self, file, data.value);
    case NodeDataKind.VarDecl: {
      const d = data.value;
      // `typeFromVariable`
      const decl = hir.varDecls[d];
      if (typeNodeIdIsSome(decl.ty)) return { kind: PseudoKind.Direct, value: decl.ty };
      const symbol = bound.patSymbol[decl.pat];
      let isDeclaredOnce = symbolIdIsNone(symbol);
      if (!isDeclaredOnce) {
        const decls = bound.symbol(symbol).decls;
        let holds = decls.length === 1;
        if (!holds) {
          let count = 0;
          for (const decl of decls) {
            if (!(decl.kind === DeclKind.Var && bound.patParent[decl.value].kind === PatParentKind.Var)) continue;
            count++;
          }
          holds = count === 1;
        }
        isDeclaredOnce = holds;
      }
      if (
        exprIdIsNone(decl.init) ||
        !isDeclaredOnce ||
        isoIsContextuallyTyped(self, file, node) ||
        (decl.kind === VarKind.Const && isoIsTemplateExpression(self, file, decl.init))
      ) {
        return { kind: PseudoKind.NoResult, value: node };
      }
      const fromInitializer = isoPseudoOfExpr(self, file, decl.init);
      if (isoIsPlainlyInferred(fromInitializer)) return { kind: PseudoKind.NoResult, value: node };
      return fromInitializer;
    }
    case NodeDataKind.Member: {
      const m = data.value;
      // `typeFromProperty`
      const member = hir.members[m];
      if (typeNodeIdIsSome(member.ty)) return { kind: PseudoKind.Direct, value: member.ty };
      if (
        exprIdIsNone(member.init) ||
        hir.withKind(node) !== Kind.PropertyDeclaration ||
        isoIsContextuallyTyped(self, file, node) ||
        ((member.flags & FLAGS_READONLY) !== 0 && isoIsTemplateExpression(self, file, member.init))
      ) {
        return { kind: PseudoKind.NoResult, value: node };
      }
      const fromInitializer = isoPseudoOfExpr(self, file, member.init);
      if (isoIsPlainlyInferred(fromInitializer)) return { kind: PseudoKind.NoResult, value: node };
      if ((member.flags & FLAGS_OPTIONAL) !== 0 && fromInitializer.kind !== PseudoKind.Direct) return isoAddUndefined(hir, fromInitializer);
      return fromInitializer;
    }
    case NodeDataKind.Stmt: {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) return isoPseudoOfExpr(self, file, kind.value);
      return { kind: PseudoKind.NoResult, value: node };
    }
    case NodeDataKind.Expr: {
      // `typeFromExpandoProperty`
      const jsdocTypeNode = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: data.value });
      if (typeNodeIdIsSome(jsdocTypeNode)) return { kind: PseudoKind.Direct, value: jsdocTypeNode };
      return { kind: PseudoKind.NoResult, value: node };
    }
    case NodeDataKind.Prop: {
      const p = data.value;
      // `typeFromPropertyAssignment`
      const jsdocTypeNode = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Prop, value: p });
      if (typeNodeIdIsSome(jsdocTypeNode)) return { kind: PseudoKind.Direct, value: jsdocTypeNode };
      if (hir.props[p].kind !== PropKind.Init || exprIdIsNone(hir.props[p].value)) return { kind: PseudoKind.NoResult, value: node };
      const fromInitializer = isoPseudoOfExpr(self, file, hir.props[p].value);
      if (isoIsPlainlyInferred(fromInitializer)) return { kind: PseudoKind.NoResult, value: node };
      return fromInitializer;
    }
    default:
      return { kind: PseudoKind.NoResult, value: node };
  }
}

/** `IsTemplateExpression` for `e` in its source form. */
function isoIsTemplateExpression(self: Checker, file: FileId, e: ExprId): boolean {
  const kind = checkerHir(self, file).exprs[e].kind;
  return kind.kind === ExprKindTag.Template && !kind.exprs.isEmpty() && !isParenthesized(checkerHir(self, file), e);
}

/** True if `p` is `GetThisParameter` of its function. */
export function isThisParameter(self: Checker, file: FileId, p: ParamId): boolean {
  const func = checkerBound(self, file).paramFn[p];
  return fnIdIsSome(func) && checkerHir(self, file).fns[func].thisParam === p;
}

/** `isOptionalParameter` */
export function isOptionalParameter(self: Checker, file: FileId, p: ParamId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const param = hir.params[p];
  if ((param.flags & FLAGS_OPTIONAL) !== 0) return true;
  const func = bound.paramFn[p];
  if (fnIdIsNone(func)) return false;
  const params = hir.fns[func].params;
  const this_ = hir.fns[func].thisParam;
  // `slices.Index(node.Parent.Parameters(), node)`, where `this` comes first.
  const index = p === this_ ? 0 : ((p - params.start) >>> 0) + bitOf(paramIdIsSome(this_));
  const iife = bound.getImmediatelyInvokedFunctionExpression(hir, func);
  if (exprIdIsNone(param.default_)) {
    if (iife === null) return false;
    if (typeNodeIdIsSome(param.ty) || (param.flags & FLAGS_REST) !== 0) return false;
    // `len(getEffectiveCallArguments(iife))`
    let effective: usize = 0;
    const range = hir.calls[iife].args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      eachEffectiveArg(self, file, argument, given => {
        effective++;
      });
    }
    return index >= effective;
  }
  // `len(iife.Arguments())`, for `getSignatureFromDeclaration`
  const actual: usize | null = iife !== null ? hir.calls[iife].args.len : null;
  // `getMinArgumentCountEx`, with `StrongArityForUntypedJS` and `VoidIsNonOptional`
  const fromStart = params.start;
  const end = (params.start + params.len) >>> 0;
  if (fromStart < end) {
    const last = paramIdFrom(end - 1 - 0);
    if ((hir.params[last].flags & FLAGS_REST) !== 0) {
      const rest = typeOfParam(self, file, last);
      const restData = data(self, rest);
      if (restData.it.kind === TypeDataKind.Tuple) {
        const flags = restData.it.flags;
        const required = positionFrom(0, flags.length, i => !flags[i].and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)) ?? flags.length;
        if (required > 0) return index >= params.len - 1 + required;
      }
    }
  }
  const paramsFrom = params.start;
  const end2 = (params.start + params.len) >>> 0;
  const count = end2 - paramsFrom;
  let found: [usize, u32] | null = null;
  for (let item = count - 1; item >= 0; item--) {
    const q = paramIdFrom(paramsFrom + item);
    if (
      (hir.params[q].flags & (FLAGS_OPTIONAL | FLAGS_REST)) === 0 &&
      exprIdIsNone(hir.params[q].default_) &&
      !(actual !== null && item >= actual && typeNodeIdIsNone(hir.params[q].ty))
    ) {
      found = [item, q];
      break;
    }
  }
  const minimum = found !== null ? found[0] + 1 : 0;
  return index >= minimum;
}

/** `requiresAddingImplicitUndefined` for a parameter */
export function requiresAddingImplicitUndefined(self: Checker, file: FileId, p: ParamId, enclosingDeclaration: Enclosing | null): boolean {
  if (!self.files.options.strictNullChecks) return false;
  const param = checkerHir(self, file).params[p];
  const isProperty = (param.flags & (FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_READONLY | FLAGS_OVERRIDE)) !== 0;
  const isOptional = isOptionalParameter(self, file, p);
  // `isRequiredInitializedParameter`, `isOptionalUninitializedParameterProperty`
  const requires = isOptional
    ? exprIdIsNone(param.default_) && isProperty
    : exprIdIsSome(param.default_) &&
      (!isProperty || (enclosingDeclaration !== null && isFunctionLikeDeclaration(self, enclosingDeclaration)));
  if (!requires) return false;
  // `declaredParameterTypeContainsUndefined`
  if (typeNodeIdIsNone(param.ty)) return true;
  const declared = typeFromNode(self, file, param.ty);
  return !isErrorType(self, declared) && !containsUndefined(self, declared);
}

/** `pseudoTypeToType`. Returns `null` if it consists of parts that are compared with the type one by one. */
export function isoTypeOfPseudo(self: Checker, file: FileId, pt: Pseudo): TypeId | null {
  let typeId: TypeId;
  switch (pt.kind) {
    case PseudoKind.Direct:
      typeId = typeFromNode(self, file, pt.value);
      break;
    case PseudoKind.Inferred: {
      if (pt.isSignatureReturn) {
        const of = pt.of;
        const func = fnIdSome(checkerHir(self, file).functionOf(of));
        if (func === null) return null;
        const sig = sigOfFn(self, file, func);
        typeId = sigReturn(self, sig);
        break;
      }
      const of = pt.of;
      const data = checkerHir(self, file).data(of);
      if (data.kind !== NodeDataKind.Expr) return null;
      const e = data.value;
      reportDiscardedErrorsOf(self, file, e);
      // A message of the check that's in progress prints this type.
      const ty = isInFlight(self, { kind: QueryKind.Expr, first: file, second: e })
        ? checkExpressionUncached(self, file, e, CHECK_MODE_TYPE_ONLY)
        : typeOfExpr(self, file, e);
      const ty2 = check_Regular(self, ty);
      typeId = getWidenedType(self, ty2);
      break;
    }
    case PseudoKind.MaybeConst: {
      const { at, constant, regular } = pt;
      if (isConstContext(self, file, at)) return isoTypeOfPseudo(self, file, constant.value);
      return isoTypeOfPseudo(self, file, regular.value);
    }
    case PseudoKind.Union: {
      const members = pt.value;
      const isStrict = self.files.options.strictNullChecks;
      const types = pinned(roomy<u32>(members.length));
      let hasElided: boolean = false;
      for (const member of members.all()) {
        if (!isStrict && (member.kind === PseudoKind.Undefined || member.kind === PseudoKind.Null)) {
          hasElided = true;
          continue;
        }
        const isoType = isoTypeOfPseudo(self, file, member);
        if (isoType === null) return null;
        types.push(isoType);
      }
      if (types.length === 0 && hasElided) {
        typeId = TYPE_ID_ANY;
      } else if (types.length === 0) {
        typeId = TYPE_ID_NEVER;
      } else if (types.length === 1) {
        const only = types.room[0];
        typeId = only;
      } else {
        typeId = checkerUnion(self, types.all());
      }
      break;
    }
    case PseudoKind.Undefined:
      typeId = undefinedWidening(self);
      break;
    case PseudoKind.Null:
      typeId = nullWidening(self);
      break;
    case PseudoKind.String:
      typeId = TYPE_ID_STRING;
      break;
    case PseudoKind.Number:
      typeId = TYPE_ID_NUMBER;
      break;
    case PseudoKind.BigInt:
      typeId = TYPE_ID_BIGINT;
      break;
    case PseudoKind.Boolean:
      typeId = TYPE_ID_BOOLEAN;
      break;
    case PseudoKind.False:
      typeId = TYPE_ID_FALSE;
      break;
    case PseudoKind.True:
      typeId = TYPE_ID_TRUE;
      break;
    case PseudoKind.Literal: {
      const ty = typeOfExpr(self, file, pt.value);
      typeId = check_Regular(self, ty);
      break;
    }
    case PseudoKind.NoResult:
    case PseudoKind.Signature:
    case PseudoKind.Tuple:
    case PseudoKind.Object:
      return null;
  }
  return typeId;
}

/** `isStructuralPseudoType` */
function isoIsStructural(pt: Pseudo): boolean {
  if (pt.kind === PseudoKind.Object || pt.kind === PseudoKind.Tuple || pt.kind === PseudoKind.Signature) return true;
  if (pt.kind === PseudoKind.MaybeConst) {
    const { constant, regular } = pt;
    return isoIsStructural(constant.value) || isoIsStructural(regular.value);
  }
  return false;
}

/** `len(prop.Declarations)` */
function isoDeclarationCount(self: Checker, prop: Pinned<Prop>): usize {
  const source = prop.source;
  let of: Lasting<Pinned<Prop>[]>;
  switch (source.kind) {
    case PropSourceKind.Literal: {
      const { first: file, second: p } = source;
      const func = fnIdSome(checkerHir(self, file).functionOf(checkerHir(self, file).node<PropId>(p, propIdToNode)));
      if (func !== null && checkerHir(self, file).props[p].kind !== PropKind.Method) {
        const accessors = isoAccessors(self, file, func);
        const getter = accessors.getter;
        const setter = accessors.setter;
        return bitOf(getter !== null) + bitOf(setter !== null);
      }
      return 1;
    }
    case PropSourceKind.Symbol: {
      const sym = source.value;
      return listDeref<[FileId, Decl]>(declarationsOfProperty(self, sym)).length;
    }
    case PropSourceKind.Copy: {
      const of2 = source.second;
      of = of2;
      break;
    }
    case PropSourceKind.ReverseMapped: {
      const of2 = source.second;
      of = of2;
      break;
    }
    case PropSourceKind.Intersected: {
      const of2 = source.second;
      of = of2;
      break;
    }
    case PropSourceKind.Mapped: {
      const all = prop.declaredByModifiersProperty();
      let sum: usize = 0;
      for (const item of all) sum += isoDeclarationCount(self, item);
      return sum;
    }
    case PropSourceKind.Type:
      return 0;
  }
  let sum: usize = 0;
  for (const item of of) sum += isoDeclarationCount(self, item);
  return sum;
}

/**
 * True if `getTypeOfExpression(of)` returns a type other than `ty` on every call. It checks the expression again,
 * and `checkObjectLiteral` creates a new type on every call. So does `getWidenedType` for a member of a union.
 * Here that type is identified by the literal. An array, a tuple or a reference is identified by its type
 * arguments.
 */
function isoIsCreatedByChecking(self: Checker, file: FileId, of: Node, ty: TypeId): boolean {
  const hir = checkerHir(self, file);
  let innermost = hir.data(of);
  outer: for (;;) {
    if (innermost.kind !== NodeDataKind.Expr) break;
    const e = innermost.value;
    const kind = hir.exprs[e].kind;
    let nodeData2: NodeData;
    matched: {
      let exprId: ExprId;
      switch (kind.kind) {
        case ExprKindTag.Satisfies: {
          const expr = kind.expr;
          nodeData2 = hir.data(hir.node<ExprId>(expr, exprIdToNode));
          break matched;
        }
        case ExprKindTag.NonNull:
          exprId = kind.value;
          break;
        case ExprKindTag.AsConst:
          exprId = kind.value;
          break;
        case ExprKindTag.Object:
          return true;
        default:
          break outer;
      }
      nodeData2 = hir.data(hir.node<ExprId>(exprId, exprIdToNode));
    }
    innermost = nodeData2;
  }
  return isoHasTypeOfLiteralIn(self, file, of, ty, pinned(new Vec<u32>(64)));
}

/**
 * True if `ty` is identified by the type of an object literal in `of`. `seen` has the references on the way to
 * `ty`, whose type arguments can refer back to them.
 */
function isoHasTypeOfLiteralIn(self: Checker, file: FileId, of: Node, ty: TypeId, seen: Pinned<Vec<TypeId>>): boolean {
  const tyData = data(self, ty);
  let literalFile: u32;
  let literal: u32;
  matched: {
    switch (tyData.it.kind) {
      case TypeDataKind.Anon:
        if (tyData.it.origin.kind === OriginKind.ObjectLiteral || tyData.it.origin.kind === OriginKind.WidenedLiteral) {
          const { first: literalFile2, second: literal2 } = tyData.it.origin;
          literalFile = literalFile2;
          literal = literal2;
          break matched;
        }
        break;
      case TypeDataKind.Synth: {
        const shape = tyData.it.value;
        const symbolDeclaredAt = shape.symbolDeclaredAt;
        if (symbolDeclaredAt === null) return false;
        const [symbolDeclaredAtLiteralFile, , symbolDeclaredAtLiteral] = symbolDeclaredAt;
        if (!exprIdIsSome(symbolDeclaredAtLiteral)) return false;
        literalFile = symbolDeclaredAtLiteralFile;
        literal = symbolDeclaredAtLiteral;
        break matched;
      }
      case TypeDataKind.Ref:
      case TypeDataKind.Tuple: {
        if (seen.all().includes(ty)) return false;
        seen.push(ty);
        const arguments_ = typeArguments(self, ty);
        // Two unions are compared by `compareTypesIdentical`, but not inside another type.
        const found = arguments_.some(x => {
          const members = pinned(vecCopied(parts(self, x)));
          return members.all().some(x => isoHasTypeOfLiteralIn(self, file, of, x, seen));
        });
        if (seen.length > 0) seen.pop();
        return found;
      }
    }
    return false;
  }
  if (literalFile !== file) return false;
  // A call's resolved signature and a function's return type are cached, so what's inside them isn't checked
  // again.
  const hir = checkerHir(self, file);
  let node: Node = hir.node<ExprId>(literal, exprIdToNode);
  while (nodeIsSome(node) && node !== of) {
    node = hir.parent(node);
    switch (hir.withKind(node)) {
      case Kind.CallExpression:
      case Kind.NewExpression:
      case Kind.TaggedTemplateExpression:
      case Kind.FunctionExpression:
      case Kind.ArrowFunction:
      case Kind.MethodDeclaration:
      case Kind.GetAccessor:
      case Kind.SetAccessor:
      case Kind.ClassExpression:
        return false;
    }
  }
  return nodeIsSome(node);
}

/** `pseudoTypeEquivalentToType` */
export function isoIsEquivalent(self: Checker, tx: Pinned<Emit>, pt: Pseudo, ty: TypeId, options: EquivalenceOptions): boolean {
  const { isOptionalAnnotated, reports } = options;
  const forParts = new EquivalenceOptions(false, reports);
  const file = tx.file;
  if (isErrorType(self, ty)) return true;
  const fromIsoTypeOfPseudo = isoTypeOfPseudo(self, file, pt);
  const from =
    fromIsoTypeOfPseudo !== null &&
    pt.kind === PseudoKind.Inferred &&
    !pt.isSignatureReturn &&
    isoIsCreatedByChecking(self, file, pt.of, fromIsoTypeOfPseudo)
      ? null
      : fromIsoTypeOfPseudo;
  if (from === ty) return true;
  // `getTypeWithFacts(ty, TypeFactsNEUndefined)`
  const stripped = isOptionalAnnotated ? filter(self, ty, (given, m) => !typeIdIsUndefined(m) && m !== TYPE_ID_VOID) : ty;
  if (from !== null) {
    if (isOptionalAnnotated && (stripped === from || (isUnion(self, from) && isUnion(self, stripped) && isIdentical(self, from, stripped))))
      return true;
    const regularFrom = check_Regular(self, from);
    const regularTy = check_Regular(self, ty);
    if (regularFrom === regularTy || (isUnion(self, from) && isUnion(self, ty) && isIdentical(self, from, ty))) return true;
  }
  switch (pt.kind) {
    case PseudoKind.Inferred: {
      const { of, errors } = pt;
      if (reports) {
        if (errors.length === 0) tx.inferenceFallbacks.push(of);
        tx.inferenceFallbacks.add(errors.all());
      }
      return false;
    }
    case PseudoKind.Object: {
      const elements = pt.value;
      return isoIsObjectEquivalent(self, tx, elements.all(), stripped, reports);
    }
    case PseudoKind.Tuple: {
      const elements = pt.value;
      const strippedData = data(self, stripped);
      if (strippedData.it.kind !== TypeDataKind.Tuple) return false;
      const flags = strippedData.it.flags;
      const elems = typeArguments(self, stripped);
      if (flags.some(x => !x.and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)) || elements.length !== elems.length) return false;
      const all = elements.all();
      const count = Math.min(all.length, elems.length);
      for (let i = 0; i < count; i++) {
        const element = all[i];
        const ty = elems[i];
        if (!isoIsEquivalent(self, tx, element, ty, forParts)) return false;
      }
      return true;
    }
    case PseudoKind.Signature: {
      const { func, params, returns } = pt;
      const sig = singleCallSignature(self, stripped);
      if (sig === null) return false;
      const node = checkerHir(self, file).node<FnId>(func, fnIdToNode);
      if (listDeref<TypeId>(sigTypeParams(self, sig)).length !== checkerHir(self, file).fns[func].typeParams.len) {
        if (reports) tx.inferenceFallbacks.push(node);
        return false;
      }
      if (!isoAreParamsEquivalent(self, tx, params.all(), sig, reports, node)) return false;
      const predicate = sigPredicate(self, sig);
      if (predicate !== null) {
        const matches = isoMatchesPredicate(self, file, returns.value, predicate);
        if (!matches && reports) tx.inferenceFallbacks.push(node);
        return matches;
      }
      const returned = sigReturn(self, sig);
      return isoIsEquivalent(self, tx, returns.value, returned, forParts);
    }
    case PseudoKind.NoResult: {
      const node = pt.value;
      if (reports) tx.inferenceFallbacks.push(node);
      return false;
    }
    default:
      return false;
  }
}

/**
 * `isoDeclarationCount`, where an object literal of `file` may assign the name more than once. `counts` has what each
 * literal assigns.
 */
function isoDeclarationCountWithRepeated(
  self: Checker,
  prop: Pinned<Prop>,
  file: FileId,
  counts: Pinned<HashMap<ExprId, Pinned<HashMap<SemaAtom, usize, typeof OfU32>>, typeof OfExprId>>,
): usize {
  const source = prop.source;
  if (source.kind === PropSourceKind.Literal) {
    const { first: of, second: p } = source;
    if (of === file && checkerHir(self, file).props[p].kind === PropKind.Init) {
      const literal = checkerBound(self, file).propOwner[p];
      const hir = checkerHir(self, file);
      const entry: Entry<
        ExprId,
        Pinned<HashMap<SemaAtom, usize, typeof OfU32>>,
        VacantEntry<ExprId, Pinned<HashMap<SemaAtom, usize, typeof OfU32>>>
      > = counts.entry(literal);
      let hashMap: Pinned<HashMap<SemaAtom, usize, typeof OfU32>>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        hashMap = it.rows.values.room[it.at];
      } else {
        const it = entry.value;
        const assigned = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
        const kind = hir.exprs[literal].kind;
        if (kind.kind === ExprKindTag.Object) {
          const written = kind.value;
          const from = written.start;
          const end = (written.start + written.len) >>> 0;
          for (let i = from; i < end; i++) {
            const p = propIdFrom(i);
            if (hir.props[p].kind !== PropKind.Init) continue;
            const name = memberName(self, file, hir.props[p].key);
            if (name !== null) {
              const to = entryOrInsertWith2<SemaAtom>(assigned.entry(name), (): usize => {
                return 0;
              });
              aim<usize>(to, aimed<usize>(to) + 1);
            }
          }
        }
        hashMap = it.insert(assigned);
      }
      const assigned: Pinned<HashMap<SemaAtom, usize, typeof OfU32>> = hashMap;
      return assigned.getOr(prop.name, 1);
    }
  }
  if (source.kind === PropSourceKind.Copy || source.kind === PropSourceKind.ReverseMapped || source.kind === PropSourceKind.Intersected) {
    const of = source.second;
    let sum: usize = 0;
    for (const item of of) {
      sum = sum + isoDeclarationCountWithRepeated(self, item, file, counts);
    }
    return sum;
  }
  return isoDeclarationCount(self, prop);
}

/** `pseudoTypeEquivalentToType` for `PseudoTypeKindObjectLiteral` */
function isoIsObjectEquivalent(self: Checker, tx: Pinned<Emit>, elements: Lasting<PseudoElement[]>, ty: TypeId, reports: boolean): boolean {
  const file = tx.file;
  const hir = checkerHir(self, file);
  // `getPropertiesOfType`. A literal has a primitive type if the one around it assigns its name again.
  const ty2 = (checkerFlags(self, ty) & PRIMITIVE) !== 0 ? apparentType(self, ty) : ty;
  const members = checkerMembers(self, ty2);
  let props: Lasting<Pinned<Prop>[]>;
  let mapper: u32;
  if (members !== null) {
    props = members.resolved.shape.props;
    mapper = members.mapper;
  } else {
    props = [];
    mapper = MAPPER_ID_IDENTITY;
  }
  // A getter and a setter are two elements and one property.
  let declared: usize = 0;
  for (const prop of props) {
    const more = isoDeclarationCount(self, prop);
    declared += more;
  }
  const owners: Lasting<ExprId[]> = checkerBound(self, file).propOwner;
  const literal: ExprId | null = elements.length > 0 ? owners[elements[0].prop] : null;
  let holds: boolean = elements.length !== declared;
  if (!holds) {
    const found = props.some(item => {
      const source = item.source;
      return source.kind === PropSourceKind.Literal && source.first === file && literal !== owners[source.second];
    });
    holds = found;
  }
  if (holds) {
    const counts = pinned(HashMap.default2<ExprId, Pinned<HashMap<SemaAtom, usize, typeof OfU32>>, typeof OfExprId>(OfExprId));
    declared = 0;
    for (const prop of props) {
      const more = isoDeclarationCountWithRepeated(self, prop, file, counts);
      declared += more;
    }
    if (elements.length !== declared) return false;
  }
  const silent = new EquivalenceOptions(false, false);
  for (const element of elements) {
    const node = hir.node<PropId>(element.prop, propIdToNode);
    const name = memberName(self, file, hir.props[element.prop].key);
    const result = props.find(item => name === item.name) ?? null;
    let target: Pinned<Prop> | null;
    if (result !== null) {
      target = result;
    } else {
      const prop =
        props.find(item => {
          const source = item.source as PropSource;
          return source.kind === PropSourceKind.Literal && source.first === file && source.second === element.prop;
        }) ?? null;
      target = prop;
    }
    // `e.Optional`: the `?` of a method or a property assignment.
    const question = hir.props[element.prop].postfixToken;
    const kind = hir.props[element.prop].kind;
    const isOptional =
      (kind === PropKind.Method || kind === PropKind.Init) &&
      question !== 0 &&
      holdsFor(cowDeref_U8s(hir.text), all => question < all.length && all[question] === ch("?"));
    if (!(target !== null && ((target.flags & PROP_FLAGS_OPTIONAL) !== 0) === isOptional)) {
      if (reports) tx.inferenceFallbacks.push(node);
      return false;
    }
    const propType = typeOfProp(self, target, mapper);
    const propType2 = removeMissingType(self, propType, isOptional);
    const elementKind = element.kind;
    let isSame: boolean;
    switch (elementKind.kind) {
      case PseudoElementKindTag.Property: {
        const pt = elementKind.value;
        const options: EquivalenceOptions = new EquivalenceOptions(isOptional, silent.reports);
        if (isoIsEquivalent(self, tx, pt, propType2, options)) continue;
        if (reports) {
          if (pt.kind === PseudoKind.Inferred && pt.errors.length !== 0) {
            const errors = pt.errors;
            tx.inferenceFallbacks.add(errors.all());
          } else {
            if (!isoIsStructural(pt)) tx.inferenceFallbacks.push(node);
          }
        }
        return false;
      }
      case PseudoElementKindTag.Method: {
        const { params, returns } = elementKind;
        const sig = singleCallSignature(self, propType2);
        if (sig === null) continue;
        if (!isoAreParamsEquivalent(self, tx, params.all(), sig, reports, node)) return false;
        const predicate = sigPredicate(self, sig);
        if (predicate !== null) {
          isSame = isoMatchesPredicate(self, file, returns, predicate);
        } else {
          const returned = sigReturn(self, sig);
          isSame = isoIsEquivalent(self, tx, returns, returned, silent);
        }
        break;
      }
      case PseudoElementKindTag.Getter:
        isSame = isoIsEquivalent(self, tx, elementKind.ty, propType2, silent);
        break;
      case PseudoElementKindTag.Setter: {
        const param = elementKind.param;
        const writeType = writeTypeOfProp(self, target, mapper);
        isSame = isoIsEquivalent(self, tx, param.ty, writeType, silent);
        break;
      }
    }
    if (!isSame) {
      if (reports) tx.inferenceFallbacks.push(node);
      return false;
    }
  }
  return true;
}

/** `pseudoParametersEquivalentToParameters`. `mismatchNode` is the node where a count mismatch is reported. */
function isoAreParamsEquivalent(
  self: Checker,
  tx: Pinned<Emit>,
  params: Lasting<PseudoParam[]>,
  sig: SigId,
  reports: boolean,
  mismatchNode: Node,
): boolean {
  const thisParameter = sigThisParameter(self, sig);
  if (thisParameter !== null) {
    const this_ = thisParameter[0];
    let pseudoParams: [PseudoParam, Lasting<PseudoParam[]>] | null;
    if (params.length > 0) {
      const first = params[0];
      pseudoParams = isThisParameter(self, tx.file, first.param) ? [params[0], subarray(params, 1)] : null;
    } else {
      pseudoParams = null;
    }
    if (pseudoParams === null) {
      if (reports) tx.inferenceFallbacks.push(mismatchNode);
      return false;
    }
    const [first, rest] = pseudoParams;
    const options = new EquivalenceOptions(first.isOptional, false);
    if (!isoIsEquivalent(self, tx, first.ty, this_, options)) {
      if (reports) tx.inferenceFallbacks.push(checkerHir(self, tx.file).node<ParamId>(first.param, paramIdToNode));
      return false;
    }
    params = rest;
  }
  const targets = sigParams(self, sig);
  if (listDeref<SigParam>(targets).length !== params.length) {
    if (reports) tx.inferenceFallbacks.push(mismatchNode);
    return false;
  }
  const declared = sigDecl(self, sig);
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    const target = listDeref<SigParam>(targets)[i];
    let isOptional: boolean;
    done: {
      if (declared !== null) {
        const [file, func] = declared;
        if (i < checkerHir(self, file).fns[func].params.len) {
          const declared = checkerHir(self, file).fns[func].params.at(i);
          isOptional = isOptionalParameter(self, file, declared);
          break done;
        }
      }
      isOptional = target.optional;
    }
    const options: EquivalenceOptions = new EquivalenceOptions(param.isOptional, false);
    if (param.isOptional !== isOptional || !isoIsEquivalent(self, tx, param.ty, target.ty, options)) {
      if (reports) tx.inferenceFallbacks.push(checkerHir(self, tx.file).node<ParamId>(param.param, paramIdToNode));
      return false;
    }
  }
  return true;
}

/** `pseudoReturnTypeMatchesPredicate` */
export function isoMatchesPredicate(self: Checker, file: FileId, returns: Pseudo, predicate: Predicate): boolean {
  const hir = checkerHir(self, file);
  if (returns.kind !== PseudoKind.Direct) return false;
  const node = returns.value;
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Predicate) return false;
  const { param, ty } = kind;
  if (kind.asserts !== predicate.asserts || (param === KNOWN_this) !== (predicate.param === null)) return false;
  if (predicate.param !== null && param !== predicate.name) return false;
  const narrowed = predicate.ty;
  if (narrowed !== null) {
    if (typeNodeIdIsNone(ty)) return false;
    const predicateType = typeFromNode(self, file, ty);
    return predicateType === narrowed || isIdentical(self, predicateType, narrowed);
  }
  return typeNodeIdIsNone(ty);
}

/** The nodes `pseudoTypeToNode` reports for a `PseudoTypeInferred`. */
export function isoErrorNodesOfInferred(self: Checker, file: FileId, of: Node, errors: Lasting<Node[]>): Vec<Node> {
  const hir = checkerHir(self, file);
  const data = hir.data(of);
  if (errors.length !== 0) return vecCopied<u32>(errors);
  if (data.kind === NodeDataKind.Expr) {
    if (isEntityNameExpression(hir, data.value) && isoIsDeclaration(hir, hir.parent(of))) return vecOf<u32>([hir.parent(of)]);
  }
  return vecOf<u32>([of]);
}

/** `HasInferredType` */
export function isoHasInferredType(self: Checker, file: FileId, node: Node): boolean {
  const hir = checkerHir(self, file);
  const data = hir.data(node);
  switch (data.kind) {
    case NodeDataKind.Param:
    case NodeDataKind.VarDecl:
    case NodeDataKind.PatProp:
    case NodeDataKind.PatElem:
      return true;
    case NodeDataKind.Member: {
      const m = data.value;
      return hir.members[m].kind === MemberKind.Property;
    }
    case NodeDataKind.Prop: {
      const p = data.value;
      const kind = hir.props[p].kind;
      if (kind === PropKind.Init || kind === PropKind.Shorthand) return true;
      return false;
    }
    case NodeDataKind.Stmt: {
      const s = data.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) return true;
      return false;
    }
    case NodeDataKind.Expr: {
      const e = data.value;
      switch (hir.exprs[e].kind.kind) {
        case ExprKindTag.Assign:
        case ExprKindTag.Binary:
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
        case ExprKindTag.Call:
          return true;
        default:
          return false;
      }
      break;
    }
    default:
      return false;
  }
}

/** `transformImportDeclaration`: 9026 */
export function isoTransformImport(self: Checker, tx: Pinned<Emit>, s: StmtId): void {
  const reported = pinned(isoDiagnostic(self, tx.file, checkerHir(self, tx.file).node<StmtId>(s, stmtIdToNode), 9026));
  tx.reported.push(reported);
}

/** `transformEnumDeclaration`: 9020 */
export function isoTransformEnum(checker: Checker, tx: Pinned<Emit>, e: EnumId): void {
  const file = tx.file;
  const hir = checkerHir(checker, file);
  const list = hir.enums;
  const self = (list !== null ? list.all() : [])[e].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = enumMemberIdFrom(i);
    const list = hir.enumMembers;
    const member = (list !== null ? list.all() : [])[m];
    if (exprIdIsSome(member.init) && !shouldStripInternal(checker, file, member.loc.pos)) {
      const all = cowDeref_U8s(hir.text);
      const at = member.pos;
      if (!(at < all.length && all[at] === ch("[")) && getEnumMemberValue(checker, file, m).hasExternalReferences) {
        const [start, end]: [u32, u32] = errorRangeOfEnumMember(checker, file, m);
        tx.reported.push(
          new IsoDiagnostic(
            start,
            end,
            /* code */ 9020,
            /* args */ new Vec<Pinned<Buf>>(),
            /* related */ new Records<Reported>(),
            /* isMerged */ false,
          ),
        );
      }
    }
  }
}

/**
 * `visitDeclarationSubtree` for a member with a dynamic name under `isolatedDeclarations`: 9038, 9014. Returns
 * true if the member is omitted.
 */
export function isoReportDynamicName(self: Checker, tx: Pinned<Emit>, m: MemberId): boolean {
  const file = tx.file;
  const hir = checkerHir(self, file);
  const name = isoDynamicName(self, file, hir.members[m].key);
  if (name !== null && !isoIsGlobalSymbolReference(self, file, name)) {
    const withKind = hir.withKind(hir.parent(hir.node<MemberId>(m, memberIdToNode)));
    let code: u32;
    if (withKind === Kind.ClassDeclaration) code = 9038;
    else if ((withKind === Kind.InterfaceDeclaration || withKind === Kind.TypeLiteral) && !isEntityNameExpression(hir, name)) code = 9014;
    else return false;
    const reported = pinned(isoDiagnostic(self, file, hir.node<MemberId>(m, memberIdToNode), code));
    tx.reported.push(reported);
    return true;
  }
  return false;
}

/** `IsStatement` */
function isStatement(hir: Pinned<FileInInArena>, node: Node): boolean {
  if (hir.data(node).kind === NodeDataKind.Stmt) return true;
  return false;
}

// From src/sema/check/errors_isolated_declarations.rs:
// `isolatedDeclarations`: 9007 to 9039, for declarations whose declaration file output can't be derived from the
// file's syntax alone.
