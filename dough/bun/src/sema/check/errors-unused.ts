"use on demand";
"use among threads";
import { Buf, stripPrefixBytes, trimAsciiEnd } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText } from "../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, chunkByList, filled, partitionPoint, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import {
  elementOfDestructured,
  getSymbol,
  isDefiniteAssignmentTarget,
  iteratedType,
  resolveEntityName,
  typeOfExpr,
  typeOfPat,
  valueOfOtherDeclaration,
  withoutUndefined,
} from "../../ahead.ts";
import { indexOf, indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { u32Cmp } from "../../common/answers.ts";
import { ownToNode } from "../../common/traits.ts";
import { type Cow, CowKind, cowDeref, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter } from "../../model/std/collections/hash/set.ts";
import { type Atoms, KNOWN_arguments, KNOWN_this, OfU32, type SemaAtom, atomIsNone, atomIsSome, empty, export_equals } from "../atom.ts";
import {
  type BoundInInArena,
  type ClassOwner,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  type FlowId,
  FlowKind,
  FnOwnerKind,
  MemberOwnerKind,
  type OfBindDecl,
  ParentKind,
  PatParentKind,
  SCOPE_ID_NONE,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_GET_ACCESSOR,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_SET_ACCESSOR,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_PARAMETER,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VARIABLE,
  type Scope,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  classOwnerEnd,
  equalsScopeKind,
  getValueOfDecl,
  scopeIdCmp,
  scopeIdIsNone,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
  symbolIdSome,
} from "../bind/index.ts";
import { checkerIsInCompileBuild, moduleOptions } from "./aot/compiled-file.ts";
import { hasLeftOutFunctions } from "./aot/left-out-bodies.ts";
import { isRenamedBindingElement, returnsBeforeTypeOfSymbol } from "./check-source-file.ts";
import { constantVariableDeclaration, evaluate, resolveEntityNameExpression, typeParamsInScope, uncheckedJsdocTypes } from "./decl.ts";
import { enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import { declarationNameAt, lookupSymbolForPrivateIdentifierDeclaration } from "./errors-access.ts";
import { emitsFirst, emitsJsFile, symbolsOfAliasDeclarations } from "./errors-aliases.ts";
import { type Location, LocationKind, locationNode } from "./errors-enums-names.ts";
import { identifierOfSignatureParameter, isTypeNodeKeyword } from "./errors-implicit.ts";
import { isCheckJs } from "./errors-js.ts";
import { jsxNamespace } from "./errors-jsx.ts";
import { emitModuleFormatOfFile, modulesIsMarkedAsReferenced } from "./errors-modules.ts";
import { checkQualifiedName, rootDeclaration } from "./errors-names-and-exports.ts";
import { getContainingFunction, isEffectiveExternalModule } from "./errors-statements.ts";
import type { Checker } from "./flow.ts";
import {
  atoms as check_Atoms,
  checkerBound,
  checkerHir,
  data,
  exprsByKind,
  isErrorType,
  isStackLow as check_IsStackLow,
  parts,
} from "./index.ts";
import { closingBracketAfter, links } from "./jsdoc.ts";
import { declarationsOfMember } from "./late-bound.ts";
import { isGeneric } from "./mapped.ts";
import { spanOfToken } from "./related.ts";
import {
  apparentType,
  declarationsOfProperty,
  flagsOfProperty,
  memberName,
  membersOfSymbol,
  propRef,
  propertyNameOfType,
  symbolOfMember,
  typeOfProp,
  typeOfProperty,
  valueDeclarationOfProp,
} from "./shape.ts";
import { type Arg, ArgKind, type Reported, errorAt, newDiagnostic } from "./sink.ts";
import {
  Spans,
  endOfMemberName,
  endOfParam,
  endOfPat,
  endOfStmt,
  endOfTypeParam,
  endOfVarDeclList,
  getLeadingCommentRanges,
  getTrailingCommentRanges,
  skipTrivia,
  skipTriviaBack,
  startAfterModifiers,
  startOfTokenBefore,
} from "./spans.ts";
import {
  BinOp,
  type Class,
  type ClassId,
  type Diagnostic,
  DiagnosticKind,
  type Enum,
  type EnumMember,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  type ExprsByKind,
  FLAGS_CONST,
  FLAGS_EXPORT,
  FLAGS_PRIVATE,
  FLAGS_REPARSED,
  FLAGS_REPLACED_BODY,
  FLAGS_STATIC,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type ImportEquals,
  ImportEqualsTargetKind,
  Keyword,
  type Member,
  type MemberId,
  MemberKind,
  type Module,
  ModuleNameKind,
  type NameId,
  type Param,
  type ParamId,
  type PatId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  PropKind,
  type Span,
  type Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TupleElem,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDecl,
  type VarDeclId,
  VarKind,
  arenaFewMapGet,
  caseIdFrom,
  classIdIsSome,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInTemplateOf,
  firstIdentifier,
  fnIdIsNone,
  fnIdIsSome,
  getOpOfExprKind,
  getOpOfExprKind_2,
  getRightOfExprKind,
  getValueOfExprKind,
  isEntityNameExpression,
  isParenthesized,
  isPropertyAccessEntityNameExpression,
  isStringLiteralLike,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  propKeyName,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
  varDeclIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  type NodeData,
  NodeDataKind,
  Part,
  declToNode,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLikeDeclaration,
  memberIdToNode,
  nodeIsNone,
  nodeIsSome,
  nodeRow,
  paramIdToNode,
  rangeSetContain_BoxHirTextRanges,
  stmtIdToNode,
  typeNodeIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import { type FileId, type Files, Sym, type SymbolTable, SymbolTableKind, jsxRuntimeOf } from "../program.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import { JsxEmit, ModuleKind, moduleKindCmp } from "../resolve.ts";
import {
  MAPPER_ID_IDENTITY,
  type MapperId,
  OriginKind,
  type Prop,
  PropSourceKind,
  TYPE_ID_BLANK,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
} from "../types.ts";
import { listDeref, sharedSortUnstable6, sharedSortUnstable_SemaNodeNodeAndSemaNodeNodeAndSymbolId } from "../util.ts";
import { OfExprIdAndMaybeSemaNodeNode } from "../../common/manuals.ts";
import { UnusedImport, getEntityNameForExtendingInterface } from "./errors.ts";

const SEE_OR_LINK_TAGS: [Bytes, Bytes, Bytes, Bytes] = [letters("see"), letters("link"), letters("linkcode"), letters("linkplain")];

const HAS_SEE_OR_LINK_TAG_TABLE: Lasting<Bytes[]> = [SEE_OR_LINK_TAGS[0], SEE_OR_LINK_TAGS[1], SEE_OR_LINK_TAGS[2], SEE_OR_LINK_TAGS[3]];

/** The meanings a name was resolved with. */
const VALUE: u8 = 1;

const TYPE: u8 = 2;

const NAMESPACE: u8 = 4;

const ALL: u8 = 7;

const ALIAS: u8 = 8;

/**
 * True if `getTypeAtFlowNode`, for a property or element access at `flow`, reaches a node where it calls
 * `isMatchingReference` or `getFlowReferenceKey`. For such a reference it doesn't go past the start of the function.
 */
function comparesReferences(bound: Pinned<BoundInInArena>, flow: FlowId, depth: u32): boolean {
  for (;;) {
    const item = bound.flow[flow];
    let flowId: FlowId;
    switch (item.kind) {
      case FlowKind.Unreachable:
      case FlowKind.Start:
        return false;
      case FlowKind.Assign:
      case FlowKind.Cond:
      case FlowKind.Switch:
      case FlowKind.Loop:
        return true;
      case FlowKind.Label: {
        const { start, len } = item;
        const edges = subarray(bound.flowEdges, start, (start + len) >>> 0);
        return depth < 64 && edges.some(x => comparesReferences(bound, x, (depth + 1) >>> 0));
      }
      case FlowKind.StartInvoked:
        flowId = item.outer;
        break;
      case FlowKind.Call:
        flowId = item.before;
        break;
      case FlowKind.Reduce:
        flowId = item.before;
        break;
      case FlowKind.ArrayMutation:
        flowId = item.before;
        break;
    }
    flow = flowId;
  }
}

class Unused implements Value {
  constructor(
    readonly files: Files,
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly atoms: Atoms,
    /** `symbolReferenceLinks`, indexed by symbol: the meanings it was referenced with. */
    readonly referenced: Inline<Pinned<Buf>>,
    /**
     * Indexed by scope: the symbol of the function, class, interface, enum, alias or namespace declaration that owns
     * the scope.
     */
    readonly ownerOfScope: Inline<Pinned<Vec<SymbolId>>>,
    /** True if the file has a `return` whose expression is never checked. See `isInUncheckedReturn`. */
    public hasUncheckedReturns: boolean,
    /** `Checker.neverChecked` after `checkSourceFile`. */
    readonly neverChecked: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The sorted starts of the parser's and the scanner's errors. Empty for a file that parses. */
    readonly syntaxErrors: Inline<Pinned<Vec<u32>>>,
    readonly locals: boolean,
    readonly parameters: boolean,
  ) {}

  noteReferences(this: Pinned<Unused>): void {
    const { hir, bound } = this;
    const end = hir.types.length;
    for (let i = 0; i < end; i++) {
      const scope = bound.typeScope[i];
      const kind = hir.types[i].kind;
      if (kind.kind !== TypeNodeKindTag.Ref) continue;
      const name = kind.name;
      if (bound.isUncheckedType(i) || this.isNeverChecked(hir.types[i].pos)) continue;
      const from = name.range()[0];
      const range = name.range();
      const names = hir.names;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) continue;
      const first = names[rangeFrom].text;
      let meaning: u32;
      let bit: u8;
      if (name.len === 1) {
        meaning = SYM_FLAGS_TYPE;
        bit = TYPE;
      } else {
        meaning = SYM_FLAGS_NAMESPACE;
        bit = NAMESPACE;
      }
      if (meaning === SYM_FLAGS_NAMESPACE) this.noteNamespace(scope, first);
      else this.noteName(scope, first, meaning, bit);
    }
    const all = hir.stmts;
    for (let i = 0; i < all.length; i++) {
      const s = all[i];
      if (bound.parentOfStmt(i >>> 0).kind === ParentKind.None) continue;
      // `export { a }` references `a` with any meaning, past `checkGrammarModuleElementContext`.
      const kind = s.kind;
      if (kind.kind === StmtKindTag.ExportNamed) {
        const id = kind.value;
        if (!hir.exports[id].hasModuleSpecifier) {
          const parentOfStmt = bound.parentOfStmt(i >>> 0);
          if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) {
            const scope = bound.exportScope[id];
            const self = hir.exports[id].items;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            for (let i2 = from; i2 < end; i2++) {
              const item = exportSpecIdFrom(i2);
              this.noteName(scope, hir.exportSpecs[item].local, 0x7fffffff, ALL);
            }
          }
        }
      }
    }
    // `export default I`, `export = I`: a type is accepted too, also an imported one.
    const freeIdents = bound.freeIdents;
    const aliasIdents = bound.aliasIdents;
    for (const [e, scope] of freeIdents) {
      const parentOfExpr = bound.parentOfExpr(e);
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const s = parentOfExpr.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
          const kind2 = hir.exprs[e].kind;
          if (kind2.kind === ExprKindTag.Ident) {
            const name = kind2.value;
            if (!isParenthesized(hir, e) && !this.isNeverChecked(hir.exprs[e].pos)) this.noteName(scope, name, 0x7fffffff, ALL);
          }
        }
      }
    }
    for (const [e, scope] of aliasIdents) {
      const parentOfExpr = bound.parentOfExpr(e);
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const s = parentOfExpr.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
          const kind2 = hir.exprs[e].kind;
          if (kind2.kind === ExprKindTag.Ident) {
            const name = kind2.value;
            if (!isParenthesized(hir, e) && !this.isNeverChecked(hir.exprs[e].pos)) this.noteName(scope, name, 0x7fffffff, ALL);
          }
        }
      }
    }
  }

  /**
   * Property access `.name` on a receiver whose type didn't resolve: conservatively marks every member of the file
   * with that name as referenced.
   */
  noteMembersNamed(this: Pinned<Unused>, name: SemaAtom): void {
    const { hir, bound } = this;
    const end = hir.members.length;
    const end2 = hir.params.length;
    for (let symbol = 0; symbol < end; symbol++) {
      if (propKeyName(hir.members[symbol].key) !== name) continue;
      const boundSymbol = bound.memberSymbol[symbol];
      if (!symbolIdIsSome(boundSymbol)) continue;
      this.referenced.room[boundSymbol] |= ALL;
    }
    for (let symbol = 0; symbol < end2; symbol++) {
      if ((hir.params[symbol].flags & FLAGS_PRIVATE) === 0) continue;
      const kind = hir.pats[hir.params[symbol].pat].kind;
      if (!(kind.kind === PatKindTag.Ident && kind.value === name)) continue;
      const boundSymbol = bound.symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: symbol });
      if (!symbolIdIsSome(boundSymbol)) continue;
      this.referenced.room[boundSymbol] |= ALL;
    }
  }

  /** `isReferenced` */
  isReferenced(this: Pinned<Unused>, symbol: SymbolId): boolean {
    "use inline";
    const kinds = symbol < this.referenced.length ? this.referenced.room[symbol] : null;
    return kinds !== null && kinds !== 0;
  }

  /**
   * The scope that contains `e`. If the binder didn't record it, the scope of the innermost enclosing function,
   * class or namespace.
   */
  scopeOf(this: Pinned<Unused>, e: ExprId): ScopeId {
    const { hir, bound } = this;
    const scope = arenaFewMapGet<ExprId, ScopeId>(bound.exprScope, e, u32Cmp);
    if (scope !== null) return scope;
    let scope2: ScopeId = 0;
    hir.findAncestor(hir.parent(hir.node<ExprId>(e, exprIdToNode)), ancestor => {
      const function_ = hir.functionOf(ancestor);
      const class_ = hir.classOf(ancestor);
      const data = hir.data(ancestor);
      let found: ScopeId;
      if (fnIdIsSome(function_)) {
        found = bound.fns[function_].scope;
      } else if (classIdIsSome(class_)) {
        found = bound.classScope[class_];
      } else if (data.kind === NodeDataKind.Stmt) {
        const s = data.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Module) {
          const m = kind.value;
          const list = bound.moduleScope;
          found = (list !== null ? list.all() : [])[m];
        } else {
          found = SCOPE_ID_NONE;
        }
      } else {
        found = SCOPE_ID_NONE;
      }
      if (scopeIdIsSome(found)) scope2 = found;
      return scopeIdIsSome(found);
    });
    return scope2;
  }

  /**
   * The statement, member, parameter, function type, named tuple member or variable declaration that has `at` in the
   * trivia before its first token, where its JSDoc comments are (`withJSDoc`). Those are the nodes with comments
   * that are passed to `checkSourceElement`.
   */
  jsdocHostAt(this: Pinned<Unused>, at: u32): JSDocHost | null {
    const { hir, bound } = this;
    // A node's range is empty if the parser didn't record it.
    // A query visits a declared name without its declaration.
    const all = hir.stmts;
    let found: [usize, Stmt] | null = null;
    for (let item = 0; item < all.length; item++) {
      const s = all[item];
      const loc = s.loc;
      if (loc.end !== 0 && at >= loc.pos && at < s.start && bound.parentOfStmt(item >>> 0).kind !== ParentKind.None) {
        found = [item, s];
        break;
      }
    }
    if (found !== null) {
      const [i, s] = found;
      const kind = s.kind;
      if (kind.kind === StmtKindTag.Expr) {
        // `parseExpressionOrLabeledStatement`, `hasParen`: the comments only belong to the
        // `ParenthesizedExpression`, which `checkSourceElement` never visits.
        const all = cowDeref_U8s(hir.text);
        const at = s.start;
        if (at < all.length && all[at] === ch("(")) return null;
      } else if (kind.kind === StmtKindTag.Block) {
        // `checkTryStatement` and `checkCatchClause` call `checkBlock` themselves.
        const parentOfStmt = bound.parentOfStmt(i >>> 0);
        if (
          parentOfStmt.kind === ParentKind.Stmt &&
          stmtIdIsSome(parentOfStmt.value) &&
          hir.stmts[parentOfStmt.value].kind.kind === StmtKindTag.Try
        )
          return null;
      }
      const start = s.start;
      const scope = this.scopeOfStatement(i >>> 0);
      return scopeIdIsSome(scope) && !this.isNeverChecked(at) && !this.isNeverChecked(start)
        ? new JSDocHost(s.loc, start, scope, /* ownsTrailingComments */ false)
        : null;
    }
    const members = hir.members;
    let member: [usize, Member] | null = null;
    for (let item = 0; item < members.length; item++) {
      const m = members[item];
      const loc = m.loc;
      if (loc.end !== 0 && at >= loc.pos && at < m.start) {
        member = [item, m];
        break;
      }
    }
    if (member !== null) {
      const [i, m] = member;
      const start = m.start;
      const scope = this.scopeOfMember(i >>> 0);
      return scopeIdIsSome(scope) && !this.isNeverChecked(at) && !this.isNeverChecked(start)
        ? new JSDocHost(m.loc, start, scope, /* ownsTrailingComments */ false)
        : null;
    }
    // `parseClassElement`: a `;` is also a class member, which the HIR doesn't store. Any other `;` in a class ends
    // a member or a statement that starts in the class.
    const text = cowDeref_U8s(hir.text);
    const index = indexOf(cut(text, at), letters("*/"));
    const nextToken: u32 | null = index !== null ? skipTrivia(text, at + index + 2) >>> 0 : null;
    if (nextToken !== null && nextToken < text.length && text[nextToken] === ch(";")) {
      const loc = new TextRange(skipTriviaBack(text, nextToken) >>> 0, (nextToken + 1) >>> 0);
      const classOwner = bound.classOwner;
      const count = Math.min(hir.classes.length, classOwner.length);
      let best: [usize, [Pinned<Class>, ClassOwner]] | null = null;
      let top: u32 | null = null;
      for (let item = 0; item < count; item++) {
        const class_ = hir.classes[item];
        const owner = classOwner[item];
        if (!(nextToken >= class_.start && nextToken < classOwnerEnd(owner, hir))) continue;
        const key = class_.start;
        if (top === null || orderOf(key, top) >= 0) {
          best = [item, [class_, owner]];
          top = key;
        }
      }
      if (best !== null) {
        const i = best[0];
        const class_ = best[1][0];
        if (loc.end !== 0 && at >= loc.pos && at < nextToken) {
          let holds = !hir.members.some(x => {
            const loc = x.loc;
            return x.start > class_.start && nextToken >= loc.pos && nextToken < loc.end;
          });
          if (holds) {
            holds = !hir.stmts.some(x => {
              const loc = x.loc;
              return x.start > class_.start && nextToken >= loc.pos && nextToken < loc.end;
            });
          }
          if (holds) {
            const scope = bound.classScope[i];
            return scopeIdIsSome(scope) && !this.isNeverChecked(at) && !this.isNeverChecked(nextToken)
              ? new JSDocHost(loc, /* start */ nextToken, scope, /* ownsTrailingComments */ false)
              : null;
          }
        }
      }
    }
    const list = hir.enumMembers;
    const enumMembers: Lasting<EnumMember[]> = list !== null ? list.all() : [];
    let enumMember: [usize, EnumMember] | null = null;
    for (let item = 0; item < enumMembers.length; item++) {
      const m = enumMembers[item];
      const loc = m.loc;
      if (loc.end !== 0 && at >= loc.pos && at < m.pos) {
        enumMember = [item, m];
        break;
      }
    }
    if (enumMember !== null) {
      const [i, m] = enumMember;
      const list = bound.enumScope;
      const all: Lasting<u32[]> = list !== null ? list.all() : [];
      const enumMemberOwner = bound.enumMemberOwner;
      const at2 = (enumMemberOwner !== null ? enumMemberOwner.all() : [])[i];
      const scope: ScopeId | null = at2 < all.length ? all[at2] : null;
      const start = m.pos;
      const scope2 = scope ?? SCOPE_ID_NONE;
      return scopeIdIsSome(scope2) && !this.isNeverChecked(at) && !this.isNeverChecked(start)
        ? new JSDocHost(m.loc, start, scope2, /* ownsTrailingComments */ false)
        : null;
    }
    const params = hir.params;
    let param: [usize, Param] | null = null;
    for (let item = 0; item < params.length; item++) {
      const p = params[item];
      const loc = p.loc;
      if (loc.end !== 0 && at >= loc.pos && at < p.pos) {
        param = [item, p];
        break;
      }
    }
    if (param !== null) {
      const [i, p] = param;
      // `parseSimpleArrowFunctionExpression`: the comments only belong to the `ArrowFunction`, which
      // `checkSourceElement` never visits.
      const parameter = hir.node<ParamId>(i >>> 0, paramIdToNode);
      const function_ = hir.parent(parameter);
      if (hir.withKind(function_) === Kind.ArrowFunction && hir.isParameterWithoutParentheses(function_, parameter)) return null;
      const start = p.pos;
      const scope = this.scopeOfParameter(i >>> 0);
      return scopeIdIsSome(scope) && !this.isNeverChecked(at) && !this.isNeverChecked(start)
        ? new JSDocHost(p.loc, start, scope, /* ownsTrailingComments */ true)
        : null;
    }
    // `parseFunctionOrConstructorType`, `parseTupleElementNameOrTupleElementType`: the first token, `node.End()`, a
    // type that's checked if the node is, and the scope. `node.Pos()` isn't stored for either.
    const types = hir.types;
    const tupleElems = hir.tupleElems;
    const tupleElems2: Lasting<TupleElem[]> = tupleElems !== null ? tupleElems.all() : [];
    let best: [u32, u32, usize, u32] | null = null;
    let top: u32 | null = null;
    for (let item = 0; item < types.length; item++) {
      const t = types[item];
      const kind = t.kind;
      const scopeId: [u32, u32, usize, ScopeId] | null =
        kind.kind === TypeNodeKindTag.Fn ? [t.pos, t.end, item, bound.fns[kind.value].scope] : null;
      if (scopeId === null) continue;
      if (scopeId[0] <= at) continue;
      const key = scopeId[0];
      if (top === null || orderOf(key, top) < 0) {
        best = scopeId;
        top = key;
      }
    }
    for (const item of tupleElems2) {
      if (!(atomIsSome(item.name) && typeNodeIdIsSome(item.written))) continue;
      const { written: typeIndex, start: item2, end: item3 } = item;
      const boundItem = bound.typeScope[typeIndex];
      if (item2 <= at) continue;
      if (top === null || orderOf(item2, top) < 0) {
        best = [item2, item3, typeIndex, boundItem];
        top = item2;
      }
    }
    if (best !== null) {
      const [start, end, ty, scope] = best;
      const pos = skipTriviaBack(cowDeref_U8s(hir.text), start) >>> 0;
      if (pos <= at) {
        const isChecked = !bound.isUncheckedType(ty);
        const x: JSDocHost | null =
          scopeIdIsSome(scope) && !this.isNeverChecked(at) && !this.isNeverChecked(start)
            ? new JSDocHost(/* loc */ new TextRange(pos, end), start, scope, /* ownsTrailingComments */ false)
            : null;
        return x !== null && isChecked ? x : null;
      }
    }
    const varDecls = hir.varDecls;
    let varDecl: [usize, VarDecl] | null = null;
    for (let item = 0; item < varDecls.length; item++) {
      const d = varDecls[item];
      const loc = d.loc;
      if (loc.end !== 0 && at >= loc.pos && at < hir.pats[d.pat].pos) {
        varDecl = [item, d];
        break;
      }
    }
    if (varDecl === null) return null;
    const [i, d] = varDecl;
    // `checkVariableDeclarationList`: not the variable of a `catch` clause.
    const s = bound.varStmt[i];
    if (stmtIdIsNone(s) || hir.stmts[s].kind.kind !== StmtKindTag.Var) return null;
    const start = hir.pats[d.pat].pos;
    const scope = bound.scopeOfStmt(s);
    return scopeIdIsSome(scope) && !this.isNeverChecked(at) && !this.isNeverChecked(start)
      ? new JSDocHost(d.loc, start, scope, /* ownsTrailingComments */ true)
      : null;
  }

  /** `Resolve` from a child of `s` that isn't a statement: the scope that `s` creates, or else the scope it's in. */
  scopeOfStatement(this: Pinned<Unused>, s: StmtId): ScopeId {
    const { hir, bound } = this;
    const kind = hir.stmts[s].kind;
    let inside: StmtId;
    matched: {
      switch (kind.kind) {
        case StmtKindTag.Fn: {
          const f = kind.value;
          return bound.fns[f].scope;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          return bound.classScope[class_];
        }
        case StmtKindTag.Interface: {
          const id = kind.value;
          return bound.interfaceScope[id];
        }
        case StmtKindTag.TypeAlias: {
          const alias = kind.value;
          return bound.aliasScope[alias];
        }
        case StmtKindTag.Enum: {
          const e = kind.value;
          const list = bound.enumScope;
          return (list !== null ? list.all() : [])[e];
        }
        case StmtKindTag.Module: {
          const m = kind.value;
          const list = bound.moduleScope;
          return (list !== null ? list.all() : [])[m];
        }
        case StmtKindTag.For: {
          const body = kind.body;
          if (stmtIdIsSome(body)) {
            // An empty block doesn't declare anything.
            inside = body;
            break matched;
          }
          break;
        }
        case StmtKindTag.ForIn: {
          const body = kind.body;
          if (stmtIdIsSome(body)) {
            inside = body;
            break matched;
          }
          break;
        }
        case StmtKindTag.ForOf: {
          const body = kind.body;
          if (stmtIdIsSome(body)) {
            inside = body;
            break matched;
          }
          break;
        }
        case StmtKindTag.Block: {
          const range = kind.value.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          inside = rangeFrom < to ? stmtIdFrom(ids[rangeFrom]) : s;
          break matched;
        }
      }
      inside = s;
    }
    return bound.scopeOfStmt(inside);
  }

  /**
   * `reparseJSDocComment`: in JavaScript the comment of a `@param`, `@property` or `@this` tag that's nested in
   * another tag is the JSDoc of each parameter and property signature made from the tag. Returns the scopes from
   * which the names in the comment of the tag at `tag` are resolved.
   */
  scopesOfReparsedTag(this: Pinned<Unused>, tag: u32): Vec<ScopeId> {
    const hir = this.hir;
    if (!hir.isJs) return new Vec<u32>();
    const all = hir.members;
    const params = hir.params;
    const vec = pinned(new Vec<u32>());
    for (let item = 0; item < all.length; item++) {
      const m = all[item];
      if (!((m.flags & FLAGS_REPARSED) !== 0 && m.loc.pos === tag)) continue;
      const bindScopeId = this.scopeOfMember(item >>> 0);
      if (!scopeIdIsSome(bindScopeId)) continue;
      vec.push(bindScopeId);
    }
    for (let item = 0; item < params.length; item++) {
      const p = params[item];
      if (!((p.flags & FLAGS_REPARSED) !== 0 && p.loc.pos === tag)) continue;
      const bindScopeId = this.scopeOfParameter(item >>> 0);
      if (!scopeIdIsSome(bindScopeId)) continue;
      vec.push(bindScopeId);
    }
    return vec.moved();
  }

  /** `Resolve` from a child of `p`, so that `lastLocation` is a parameter where the function's locals are searched. */
  scopeOfParameter(this: Pinned<Unused>, p: ParamId): ScopeId {
    const bound = this.bound;
    const function_ = bound.paramFn[p];
    if (fnIdIsNone(function_)) return SCOPE_ID_NONE;
    const scope = bound.fns[function_].scope;
    // A function's inner scopes come right after its own.
    const all = bound.scopes;
    const from = scope + 1;
    let found: [usize, Scope] | null = null;
    for (let item = from; item < all.length; item++) {
      const inner = all[item];
      if (!(scopeIdCmp(inner.parent, scope) >= 0)) break;
      if (equalsScopeKind(inner.kind, { kind: ScopeKindTag.Param, value: function_ })) {
        found = [item, inner];
        break;
      }
    }
    return found !== null ? found[0] >>> 0 : scope;
  }

  /**
   * `GetHostSignatureFromJSDoc`: the scope of the signature that `m` is, or that's the type of `m` if it's a
   * property signature. Otherwise the scope that encloses `m`.
   */
  scopeOfMember(this: Pinned<Unused>, m: MemberId): ScopeId {
    const { hir, bound } = this;
    const member = hir.members[m];
    const owner = bound.memberOwner[m];
    if (fnIdIsSome(member.func)) return bound.fns[member.func].scope;
    // A `ParenthesizedType` isn't function-like.
    if (member.kind === MemberKind.Property && owner.kind !== MemberOwnerKind.Class && typeNodeIdIsSome(member.ty)) {
      const kind = hir.types[member.ty].kind;
      if (kind.kind === TypeNodeKindTag.Fn) {
        const f = kind.value;
        const self = Spans.of(hir);
        const floor = member.namePos;
        let at = hir.types[member.ty].pos;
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
        const self2 = Spans.of(hir);
        const memberFloor = member.namePos;
        let at2: usize = hir.types[member.ty].pos;
        const next2 = (): usize | null => {
          for (;;) {
            const end = skipTriviaBack(self2.text, at2);
            if (end === 0 || end <= memberFloor) return null;
            at2 = end - 1;
            const c = self2.text[at2];
            if (c === ch("(")) return at2;
            if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
          }
        };
        let found: usize | null = null;
        for (let item = next2(); item !== null; item = next2()) {
          found = item;
          break;
        }
        if (found === null) return bound.fns[f].scope;
      }
    }
    return bound.memberScope[m];
  }

  /**
   * The lookups of the first of `names`, the `a.b` of `import x = a.b`, that are made whether or not `x` is
   * referenced. Returns true if the target of `x` is `unknownSymbol`.
   */
  noteModuleReference(this: Pinned<Unused>, scope: ScopeId, names: Span<NameId>): boolean {
    const range = names.range();
    const all = this.hir.names;
    const [from, to] = range;
    const names2 = pinned(new Vec<u32>());
    names2.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) names2.push(all[i].text);
    if (names2.length === 0) return false;
    const first = names2.room[0];
    const any_ = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
    // `getSymbolOfPartOfRightHandSideOfImportEquals`
    this.noteNamespace(scope, first);
    // `checkAndReportErrorForResolvingImportAliasToTypeOnlySymbol`
    this.noteName(scope, first, any_, ALL);
    // `checkImportEqualsDeclaration`: "Target is a value symbol, check that it is not hidden by a local declaration
    // with the same name"
    const meaning = names2.length === 1 ? SYM_FLAGS_NAMESPACE : any_;
    const target = this.files.resolveEntity(this.file, scope, names2.all(), meaning);
    if (target !== null) {
      const flags = this.files.symbolFlags(target);
      if (flags !== 0x7fffffff && (flags & SYM_FLAGS_VALUE) !== 0) {
        const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_NAMESPACE;
        this.noteName(scope, first, meaning, VALUE | NAMESPACE);
      }
    }
    return target === null;
  }

  /**
   * `resolveEntityName(name, SymbolFlagsNamespace)`: a name that doesn't resolve to a namespace is looked up again,
   * as an alias, with `isUse`. That lookup skips a variable with that name, so it marks an import that the variable
   * shadows.
   */
  noteNamespace(this: Pinned<Unused>, scope: ScopeId, name: SemaAtom): void {
    const meaning = SYM_FLAGS_NAMESPACE;
    const found = this.resolveUse(scope, name, meaning);
    if (found !== null) {
      this.noteUse(found, NAMESPACE);
      return;
    }
    if (this.files.resolveName(this.file, scope, name, meaning) === null) this.noteName(scope, name, SYM_FLAGS_ALIAS, ALIAS);
  }

  /**
   * `Resolve` with `isUse`. A name that doesn't resolve to a symbol declared in the file doesn't reference anything
   * here.
   */
  noteName(this: Pinned<Unused>, from: ScopeId, name: SemaAtom, meaning: SymFlags, bit: u8): void {
    const found = this.resolveUse(from, name, meaning);
    if (found !== null) this.noteUse(found, bit);
  }

  /** `symbol.isReferenced |= meaning` */
  noteUse(this: Pinned<Unused>, found: Use, bit: u8): void {
    "use inline";
    if (!found.isSelfReference) this.referenced.room[found.symbol] |= bit;
  }

  /** `Resolve`: what the name resolves to, if that's declared in the file. */
  resolveUse(this: Pinned<Unused>, from: ScopeId, name: SemaAtom, meaning: SymFlags): Use | null {
    "use inline";
    const files = this.files;
    return this.resolveUseWith(from, name, meaning, (entry, meaning) => (entry !== null && files.means(entry, meaning) ? entry : null));
  }

  /** Same as `resolveUse`. `getSymbol` is `getSymbol`, given a table's entry for the name. */
  resolveUseWith(
    this: Pinned<Unused>,
    from: ScopeId,
    name: SemaAtom,
    meaning: SymFlags,
    getSymbol: (a: Sym | null, b: SymFlags) => Sym | null,
  ): Use | null {
    const files = this.files;
    // The most recently searched scope.
    let foundIn: ScopeId = SCOPE_ID_NONE;
    const lookup = (table: SymbolTable, entry: Sym | null, meaning: SymFlags): Sym | null => {
      if (table.kind === SymbolTableKind.Locals) foundIn = table.second;
      return getSymbol(entry, meaning);
    };
    const start = this.bound.scopeToResolveFrom(from, name);
    const filesResult = files.resolveWith(this.file, start, name, meaning, false, lookup);
    const result = filesResult instanceof ThrownU32AndMemberId ? undefined : filesResult;
    if (result === undefined) return null;
    if (result === null) return null;
    const sym = listDeref<Sym>(files.parts(result)).find(item => item.file === this.file) ?? null;
    if (sym === null) return null;
    const id = sym.id;
    // `lastSelfReferenceLocation`: the outermost declaration that contains the name, below the scope where it's
    // found.
    let inside: SymbolId = SYMBOL_ID_NONE;
    let scope: ScopeId = from;
    while (scope !== foundIn) {
      const s = this.bound.scopes[scope];
      // The name of a method or an accessor is its child, but the name's scope isn't inside the function's.
      const kind = s.kind;
      if (kind.kind === ScopeKindTag.FunctionName) {
        const f = kind.value;
        if (this.bound.fns[f].scope === foundIn) break;
      }
      if (symbolIdIsSome(this.ownerOfScope.room[scope])) inside = this.ownerOfScope.room[scope];
      scope = s.parent;
    }
    return new Use(id, id === inside);
  }

  /** `IsWriteOnlyAccess` */
  isWriteOnly(this: Pinned<Unused>, e: ExprId): boolean {
    return this.bound.isWriteOnlyAccess(this.hir, e);
  }

  /** `isSelfReferenceLocation`: true if `e` is inside a function, class, enum or namespace declaration of `symbol`. */
  isInsideDeclarationOf(this: Pinned<Unused>, e: ExprId, symbol: SymbolId): boolean {
    const { hir, bound } = this;
    // Tests that the declaration's span contains `e`, instead of walking the ancestors.
    if ((bound.symbol(symbol).flags & (SYM_FLAGS_FUNCTION | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM | SYM_FLAGS_MODULE)) === 0) return false;
    const all = bound.symbol(symbol).decls;
    let found: boolean = false;
    for (const item of all) {
      let holds: boolean =
        item.kind === DeclKind.Fn || item.kind === DeclKind.Class || item.kind === DeclKind.Enum || item.kind === DeclKind.Module;
      if (holds) {
        const data = hir.data(hir.node(item, declToNode));
        done: {
          if (data.kind === NodeDataKind.Stmt) {
            const s = data.value;
            const pos = hir.exprs[e].pos;
            if (pos >= hir.stmts[s].loc.pos && pos < hir.stmts[s].loc.end) {
              holds = true;
              break done;
            }
          }
          holds = false;
        }
      }
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * The class method or accessor that directly contains `e`: `FindAncestor(e, IsFunctionLikeDeclaration)`, if that's
   * one.
   */
  enclosingMemberFn(this: Pinned<Unused>, e: ExprId): MemberId | null {
    const hir = this.hir;
    const function_ = hir.findAncestor(
      hir.parent(hir.node<ExprId>(e, exprIdToNode)),
      n => fnIdIsSome(hir.functionOf(n)) && hir.withKind(n) !== Kind.ClassStaticBlockDeclaration,
    );
    const data = hir.data(function_);
    if (data.kind === NodeDataKind.Member) return data.value;
    return null;
  }

  /** True if the checker never visits `e`, so that nothing in `e` counts as a reference. */
  isUnchecked(this: Pinned<Unused>, e: ExprId): boolean {
    "use inline";
    return (this.hasUncheckedReturns && this.isInUncheckedReturn(e)) || this.isNeverChecked(this.hir.exprs[e].pos);
  }

  isNeverChecked(this: Pinned<Unused>, pos: u32): boolean {
    "use inline";
    return this.neverChecked.all().some(x => pos >= x[0] && pos < x[1]);
  }

  /**
   * The negation of `isNeverChecked` for the node of `scope`, a `ScopeKind.Block`. The scope doesn't store the
   * node. It's `GetEnclosingBlockScopeContainer` of every declaration among its locals
   * (`bindBlockScopedDeclaration`).
   */
  isBlockScopeChecked(this: Pinned<Unused>, scope: ScopeId): boolean {
    if (this.neverChecked.length === 0) return true;
    const { hir, bound } = this;
    const all = bound.table(bound.scopes[scope].locals);
    const first = all.length > 0 ? all[0] : null;
    if (first === null) return true;
    const decls = bound.symbol(first[1]).decls;
    const declaration = decls.length > 0 ? decls[0] : null;
    if (declaration === null) return true;
    const container = hir.getEnclosingBlockScopeContainer(hir.node(declaration, declToNode));
    // A `CaseBlock` is part of its statement.
    return nodeIsNone(container) || !this.isNeverChecked(hir.start(nodeRow(container)));
  }

  /**
   * True if `e` is in the expression of a `return` that's outside a function or directly in a class static block.
   * `checkReturnStatement` reports such a statement and returns before it checks the expression.
   */
  isInUncheckedReturn(this: Pinned<Unused>, e: ExprId): boolean {
    const hir = this.hir;
    // True once a `return` has been visited and the function that contains it hasn't been reached yet.
    let inReturn: boolean = false;
    const staticBlock = hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), ancestor => {
      if (hir.withKind(ancestor) === Kind.ReturnStatement) inReturn = true;
      const function_ = hir.functionOf(ancestor);
      let some = fnIdIsSome(function_);
      if (some) {
        const old = inReturn;
        inReturn = false;
        some = old;
      }
      return some && hir.fns[function_].kind === FnKind.StaticBlock;
    });
    return nodeIsSome(staticBlock) || inReturn;
  }

  startsWithUnderscore(this: Pinned<Unused>, name: SemaAtom): boolean {
    "use inline";
    const all = this.atoms.bytes(name);
    return all.length > 0 && all[0] === ch("_");
  }

  /** `NodeFlagsThisNodeOrAnySubNodesHasError` */
  hasSyntaxError(this: Pinned<Unused>, location: Node): boolean {
    const { hir, bound } = this;
    const data = hir.data(location);
    {
      switch (data.kind) {
        case NodeDataKind.Stmt:
          return this.statementHasSyntaxError(data.value);
        case NodeDataKind.VarDecl: {
          const d = data.value;
          const stmt = bound.varStmt[d];
          const stmtKind = stmt < hir.stmts.length ? hir.stmts[stmt].kind : null;
          if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Var)) return false;
          const decls = stmtKind.value;
          const from = decls.start;
          const end = (decls.start + decls.len) >>> 0;
          const i = positionFrom(from, end, i => varDeclIdFrom(i) === d);
          return i !== null && this.variableHasSyntaxError(stmt, decls, i);
        }
        case NodeDataKind.Param:
          return this.parameterHasSyntaxError(data.value);
        case NodeDataKind.Member: {
          const m = data.value;
          const item = bound.memberOwner[m];
          if (item.kind === MemberOwnerKind.Class) {
            const class_ = item.value;
            return this.memberHasSyntaxError(class_, m);
          }
          return false;
        }
        case NodeDataKind.ImportSpec:
          break;
        case NodeDataKind.Part:
          if (data.first === Part.ImportClause || data.first === Part.NamedBindings) break;
          if (data.first === Part.DeclarationList) {
            const row = data.second;
            const data2 = hir.data(row);
            if (data2.kind === NodeDataKind.Stmt) {
              const s = data2.value;
              const kind = hir.stmts[s].kind;
              if (kind.kind === StmtKindTag.Var) {
                const decls = kind.value;
                const from = decls.start;
                const end = (decls.start + decls.len) >>> 0;
                let found: boolean = false;
                for (let i = from; i < end; i++) {
                  const d = varDeclIdFrom(i);
                  const stmt = bound.varStmt[d];
                  const stmtKind = stmt < hir.stmts.length ? hir.stmts[stmt].kind : null;
                  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
                    const decls = stmtKind.value;
                    const fromStart = decls.start;
                    const end = (decls.start + decls.len) >>> 0;
                    const i2 = positionFrom(fromStart, end, i2 => varDeclIdFrom(i2) === d);
                    if (i2 !== null && this.variableHasSyntaxError(stmt, decls, i2)) {
                      found = true;
                      break;
                    }
                  }
                }
                return found;
              }
              return false;
            }
            return false;
          }
          return false;
        default:
          return false;
      }
      // The error may be in a different part of the import than the unused one, because node ends aren't stored.
      const isStatement = (n: Node): boolean => {
        if (hir.data(n).kind === NodeDataKind.Stmt) return true;
        return false;
      };
      return this.hasSyntaxError(hir.findAncestor(location, isStatement));
    }
  }

  /** True if a syntax error starts in `start..=end`. */
  hasSyntaxErrorIn(this: Pinned<Unused>, start: u32, end: u32): boolean {
    "use inline";
    const first = partitionPoint(this.syntaxErrors.room, 0, this.syntaxErrors.length, given => given < start);
    return first < this.syntaxErrors.length && this.syntaxErrors.room[first] <= end;
  }

  /** True if a name in `pat` is missing (`createMissingIdentifier`). */
  hasMissingName(this: Pinned<Unused>, pat: PatId): boolean {
    const hir = this.hir;
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return false;
      case PatKindTag.Ident: {
        const name = kind.value;
        return name === empty;
      }
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        return anyFrom(from, end, i => this.hasMissingName(hir.patProps[patPropIdFrom(i)].value));
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        return anyFrom(from, end, i => this.hasMissingName(hir.patElems[patElemIdFrom(i)].pat));
      }
    }
  }

  /**
   * Start of the node after the statement `s`, and whether that node is a statement. If nothing follows `s`, the
   * position of the enclosing block's closing bracket.
   */
  startOfNext(this: Pinned<Unused>, s: StmtId): [u32, boolean] {
    const hir = this.hir;
    const parentOfStmt = this.bound.parentOfStmt(s);
    let next: StmtId | null;
    switch (parentOfStmt.kind) {
      case ParentKind.File: {
        const list = hir.body;
        const from = list.range()[0];
        const range = list.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        let found: u32 | null = null;
        let count = 0;
        let skips = true;
        for (let i = rangeFrom; i < to; i++) {
          const item = stmtIdFrom(ids[i]);
          if (skips && item !== s) continue;
          skips = false;
          if (!(count++ >= 1)) continue;
          found = item;
          break;
        }
        next = found;
        break;
      }
      case ParentKind.Module: {
        const m = parentOfStmt.value;
        const list = hir.modules;
        const list2 = (list !== null ? list.all() : [])[m].body;
        const from = list2.range()[0];
        const range = list2.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        let found: u32 | null = null;
        let count = 0;
        let skips = true;
        for (let i = rangeFrom; i < to; i++) {
          const item = stmtIdFrom(ids[i]);
          if (skips && item !== s) continue;
          skips = false;
          if (!(count++ >= 1)) continue;
          found = item;
          break;
        }
        next = found;
        break;
      }
      case ParentKind.FnBody: {
        const f = parentOfStmt.value;
        const body = hir.fns[f].body;
        if (body.kind === FnBodyKind.Block) {
          const list = body.value;
          const from = list.range()[0];
          const range = list.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          let found: u32 | null = null;
          let count = 0;
          let skips = true;
          for (let i = rangeFrom; i < to; i++) {
            const item = stmtIdFrom(ids[i]);
            if (skips && item !== s) continue;
            skips = false;
            if (!(count++ >= 1)) continue;
            found = item;
            break;
          }
          next = found;
        } else {
          next = null;
        }
        break;
      }
      case ParentKind.Stmt: {
        const outer = parentOfStmt.value;
        if (stmtIdIsSome(outer)) {
          const kind = hir.stmts[outer].kind;
          switch (kind.kind) {
            case StmtKindTag.For: {
              const { init, test, update, body } = kind;
              if (init === s) {
                return [
                  exprIdIsSome(test) ? hir.exprs[test].pos : exprIdIsSome(update) ? hir.exprs[update].pos : hir.stmts[body].start,
                  false,
                ];
              }
              next = null;
              break;
            }
            case StmtKindTag.ForIn: {
              const { left, expr } = kind;
              if (left === s) return [hir.exprs[expr].pos, false];
              next = null;
              break;
            }
            case StmtKindTag.ForOf: {
              const { left, expr } = kind;
              if (left === s) return [hir.exprs[expr].pos, false];
              next = null;
              break;
            }
            case StmtKindTag.Block: {
              const list = kind.value;
              const from = list.range()[0];
              const range = list.range();
              const ids = hir.ids;
              const [rangeFrom, to] = range;
              let found: u32 | null = null;
              let count = 0;
              let skips = true;
              for (let i = rangeFrom; i < to; i++) {
                const item = stmtIdFrom(ids[i]);
                if (skips && item !== s) continue;
                skips = false;
                if (!(count++ >= 1)) continue;
                found = item;
                break;
              }
              next = found;
              break;
            }
            case StmtKindTag.Switch: {
              const cases = kind.cases;
              const from = cases.start;
              const end = (cases.start + cases.len) >>> 0;
              let found: u32 | null = null;
              for (let i = from; i < end; i++) {
                const list = hir.cases[caseIdFrom(i)].body;
                const listFrom = list.range()[0];
                const range = list.range();
                const ids = hir.ids;
                const [rangeFrom, to] = range;
                let result: u32 | null = null;
                let count = 0;
                let skips = true;
                for (let i2 = rangeFrom; i2 < to; i2++) {
                  const item = stmtIdFrom(ids[i2]);
                  if (skips && item !== s) continue;
                  skips = false;
                  if (!(count++ >= 1)) continue;
                  result = item;
                  break;
                }
                if (result !== null) {
                  found = result;
                  break;
                }
              }
              next = found;
              break;
            }
            default:
              next = null;
          }
          break;
        }
        next = null;
        break;
      }
      default:
        next = null;
    }
    if (next !== null) return [hir.stmts[next].start, true];
    return [closingBracketAfter(cowDeref_U8s(hir.text), hir.stmts[s].start), false];
  }

  statementHasSyntaxError(this: Pinned<Unused>, stmt: StmtId): boolean {
    if (this.syntaxErrors.length === 0) return false;
    const start = this.hir.stmts[stmt].start;
    // An error at the start of the next statement belongs to that statement.
    const startOfNext = this.startOfNext(stmt);
    const end: u32 = startOfNext[1] ? Math.max(startOfNext[0] - 1, 0) : startOfNext[0];
    return end >= start && this.hasSyntaxErrorIn(start, end);
  }

  /** For declaration `i` of `decls`, the declarations of the variable statement `stmt`. */
  variableHasSyntaxError(this: Pinned<Unused>, stmt: StmtId, decls: Span<VarDeclId>, i: usize): boolean {
    const hir = this.hir;
    const pat = hir.varDecls[decls.at(i)].pat;
    if (this.hasMissingName(pat)) return true;
    if (this.syntaxErrors.length === 0) return false;
    const start = hir.pats[pat].pos;
    if (i + 1 < decls.len) {
      // A missing `,` is reported at the next declaration, and the first node finished after it is in there.
      const next = hir.pats[hir.varDecls[decls.at(i + 1)].pat].pos;
      return next > start && this.hasSyntaxErrorIn(start, (next - 1) >>> 0);
    }
    // A missing type or initializer is reported at the token after the declaration.
    return this.hasSyntaxErrorIn(start, this.startOfNext(stmt)[0]);
  }

  parameterHasSyntaxError(this: Pinned<Unused>, p: ParamId): boolean {
    const hir = this.hir;
    if (this.hasMissingName(hir.params[p].pat)) return true;
    const f = this.bound.paramFn[p];
    if (this.syntaxErrors.length === 0 || fnIdIsNone(f)) return false;
    const start = hir.params[p].pos;
    const next = (p + 1) >>> 0;
    const range = hir.fns[f].params.range();
    if (next >= range[0] && next < range[1])
      return hir.params[next].pos > start && this.hasSyntaxErrorIn(start, (hir.params[next].pos - 1) >>> 0);
    // The last one extends to the `=>` of an arrow function or the `)` of the list.
    const end = hir.fns[f].kind === FnKind.Arrow ? hir.fns[f].anchor : closingBracketAfter(cowDeref_U8s(hir.text), start);
    return this.hasSyntaxErrorIn(start, end);
  }

  memberHasSyntaxError(this: Pinned<Unused>, class_: ClassId, m: MemberId): boolean {
    if (this.syntaxErrors.length === 0) return false;
    const hir = this.hir;
    const start = hir.members[m].start;
    const next = (m + 1) >>> 0;
    const range = hir.classes[class_].members.range();
    if (next >= range[0] && next < range[1])
      return hir.members[next].start > start && this.hasSyntaxErrorIn(start, (hir.members[next].start - 1) >>> 0);
    return this.hasSyntaxErrorIn(start, closingBracketAfter(cowDeref_U8s(hir.text), start));
  }

  /** `isUnreferencedVariableDeclaration` */
  isUnreferenced(this: Pinned<Unused>, pat: PatId): boolean {
    const { hir, bound } = this;
    const kind = hir.pats[pat].kind;
    let name: SemaAtom;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return true;
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        return allFrom(from, end, i => this.isUnreferenced(hir.patProps[patPropIdFrom(i)].value));
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        return allFrom(from, end, i => this.isUnreferenced(hir.patElems[patElemIdFrom(i)].pat));
      }
      case PatKindTag.Ident:
        name = kind.value;
        break;
    }
    const symbol = bound.patSymbol[pat];
    if (symbolIdIsSome(symbol) && (this.referenced.room[symbol] & VALUE) !== 0) return false;
    const item = bound.patParent[pat];
    let excusesUnderscore: boolean;
    switch (item.kind) {
      case PatParentKind.Param:
        excusesUnderscore = true;
        break;
      case PatParentKind.Var: {
        const d = item.value;
        const stmt = bound.varStmt[d];
        let headsALoop = stmtIdIsSome(stmt);
        if (headsALoop) {
          const parentOfStmt = bound.parentOfStmt(stmt);
          done: {
            if (parentOfStmt.kind === ParentKind.Stmt) {
              const outer = parentOfStmt.value;
              if (stmtIdIsSome(outer)) {
                const kind = hir.stmts[outer].kind;
                const holds =
                  kind.kind === StmtKindTag.ForIn && kind.left === stmt
                    ? true
                    : kind.kind === StmtKindTag.ForOf && kind.left === stmt
                      ? true
                      : false;
                if (holds) {
                  headsALoop = true;
                  break done;
                }
              }
            }
            headsALoop = false;
          }
        }
        excusesUnderscore = headsALoop || holdsFor(hir.varDecls[d].kind, kind => kind === VarKind.Using || kind === VarKind.AwaitUsing);
        break;
      }
      case PatParentKind.Prop: {
        const { first: parent, second: p } = item;
        // In `{ a, ...b }`, `a` only exists to be omitted from `b`.
        const kind = hir.pats[parent].kind;
        if (kind.kind === PatKindTag.Object) {
          const props = kind.value;
          const from = props.start;
          const end = (props.start + props.len) >>> 0;
          if (from < end) {
            const last = patPropIdFrom(end - 1 - 0);
            if (last !== p && hir.patProps[last].isRest) return false;
          }
        }
        // Only a binding that follows a property name could choose its name: not `{ _a }`, not `{ ..._a }`.
        excusesUnderscore = !hir.patProps[p].isRest && hir.patProps[p].pos !== hir.pats[pat].pos;
        break;
      }
      case PatParentKind.Elem:
        excusesUnderscore = true;
        break;
      case PatParentKind.None:
        excusesUnderscore = false;
        break;
    }
    return !(excusesUnderscore && this.startsWithUnderscore(name));
  }

  isUnreferencedTypeParameter(this: Pinned<Unused>, p: TypeParamId): boolean {
    const symbol = this.bound.typeParamSymbol[p];
    return symbolIdIsSome(symbol) && (this.referenced.room[symbol] & TYPE) === 0 && !this.startsWithUnderscore(this.hir.typeParams[p].name);
  }
}

/** The symbol a name resolves to at a use site. */
class Use implements Value {
  constructor(
    /** A symbol of the file. */
    readonly symbol: SymbolId,
    /**
     * The name is inside a declaration of the symbol (`lastSelfReferenceLocation`), which doesn't count as a
     * reference.
     */
    readonly isSelfReference: boolean,
  ) {}
}

/** The result of `Checker.privatePropertyRead`. */
const enum PropertyReadKind {
  /** The receiver's type didn't resolve. */
  Unresolved,
  /** No class member is marked. */
  NotPrivate,
  /** A private member, and this access only writes it: it isn't marked. */
  OnlyWritten,
  Private,
}
type PropertyRead =
  | { readonly kind: PropertyReadKind.Unresolved }
  | { readonly kind: PropertyReadKind.NotPrivate }
  | { readonly kind: PropertyReadKind.OnlyWritten }
  | { readonly kind: PropertyReadKind.Private; readonly value: Sym };

/**
 * `resolveEntityName` when a query resolves `alias`, an `export { a }`, `export = a` or `export default a`. A
 * misplaced one isn't checked, so nothing else references `a`.
 */
export function noteNameInExport(self: Checker, alias: Sym): void {
  const declarationOfAliasSymbol = self.files.declarationOfAliasSymbol(alias);
  if (declarationOfAliasSymbol === null) return;
  const file = declarationOfAliasSymbol[0];
  const decl: Decl = declarationOfAliasSymbol[1];
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let scope: u32;
  let name: u32;
  if (decl.kind === DeclKind.ExportSpec && !hir.exports[hir.exportSpecs[decl.value].export_].hasModuleSpecifier) {
    const item = decl.value;
    scope = bound.exportScope[hir.exportSpecs[item].export_];
    name = hir.exportSpecs[item].local;
  } else if (decl.kind === DeclKind.ExportExpr) {
    const s = decl.value;
    const kind = hir.stmts[s].kind;
    if (!(kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign)) return;
    const e = kind.value;
    const kind2 = hir.exprs[e].kind;
    const scope2 = arenaFewMapGet<ExprId, ScopeId>(bound.exprScope, e, u32Cmp);
    if (kind2.kind === ExprKindTag.Ident && scope2 !== null && !isParenthesized(hir, e)) {
      const name2 = kind2.value;
      scope = scope2;
      name = name2;
    } else {
      return;
    }
  } else {
    return;
  }
  const names = self.trackedNames.getOrInsertWith(file, () => new Vec<[u32, u32, u32]>());
  names.push([scope, name, 0x7fffffff]);
}

export function checkUnused(self: Checker, file: FileId): void {
  const options = moduleOptions(self, file);
  const { noUnusedLocals: locals, noUnusedParameters: parameters } = options;
  const renamed = pinned(self.renamedBindingElementsInTypes.taken());
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!(locals || parameters || renamed.length !== 0) || hir.kind === FileKind.Declaration) return;
  // What only a function that is left out refers to would count as unused.
  if (hasLeftOutFunctions(self) || hir.fns.some(x => (x.flags & FLAGS_REPLACED_BODY) !== 0)) return;
  const all = cowDeref<Diagnostic, Records<Diagnostic>>(hir.diagnostics);
  const syntaxErrors = pinned(new Vec<u32>());
  for (const item of all) {
    if (item.kind !== DiagnosticKind.Parse) continue;
    syntaxErrors.push(item.start);
  }
  sharedSortUnstable6<u32>(syntaxErrors.all());
  const u = pinned(
    new Unused(
      self.p.files,
      file,
      hir,
      bound,
      check_Atoms(self),
      /* referenced */ Buf.filled(bound.symbols.len(), 0),
      /* ownerOfScope */ vecOf<u32>(filled<u32>(bound.scopes.length, SYMBOL_ID_NONE)),
      /* hasUncheckedReturns */ false,
      self.neverChecked.clone(),
      syntaxErrors.moved(),
      locals,
      parameters,
    ),
  );
  const scopes = bound.scopes;
  for (let i = 0; i < scopes.length; i++) {
    const s = scopes[i];
    const kind = s.kind;
    let symbolId: SymbolId;
    matched: {
      switch (kind.kind) {
        case ScopeKindTag.Fn: {
          const f = kind.value;
          if (hir.fns[f].kind === FnKind.Decl) {
            symbolId = bound.fnSymbol[f];
            break matched;
          }
          break;
        }
        case ScopeKindTag.Class: {
          const c = kind.value;
          if (bound.classOwner[c].kind === ClassOwnerKind.Stmt) {
            symbolId = bound.classSymbol[c];
            break matched;
          }
          break;
        }
        case ScopeKindTag.Interface: {
          const id = kind.value;
          symbolId = bound.interfaceSymbol[id];
          break matched;
        }
        case ScopeKindTag.Enum: {
          const e = kind.value;
          const list = bound.enumSymbol;
          symbolId = (list !== null ? list.all() : [])[e];
          break matched;
        }
        case ScopeKindTag.Module: {
          const m = kind.value;
          const list = bound.moduleSymbol;
          symbolId = (list !== null ? list.all() : [])[m];
          break matched;
        }
      }
      symbolId = SYMBOL_ID_NONE;
    }
    u.ownerOfScope.room[i] = symbolId;
  }
  const aliasScope = bound.aliasScope;
  for (let a = 0; a < aliasScope.length; a++) {
    const scope = aliasScope[a];
    if (scopeIdIsSome(scope)) u.ownerOfScope.room[scope] = bound.aliasSymbol[a];
  }
  const hasUncheckedReturns = hir.stmts.some(item => {
    const kind = item.kind;
    return kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value) && u.isInUncheckedReturn(kind.value);
  });
  u.hasUncheckedReturns = hasUncheckedReturns;
  const index = exprsByKind(self, file);
  noteIdentifiers(self, file, index, u);
  u.noteReferences();
  // `getExportsOfModule` resolves an `export =`, which can be in a block.
  const equals = self.files.export(self.files.fileSymbol(file), export_equals);
  if (equals !== null) noteNameInExport(self, equals);
  noteModuleReferences(self, file, u);
  noteUnresolvedTypeReferences(self, file, u);
  noteUntypedSignatureParameters(self, file, u);
  const finish = self.trackedNames.lookUp(file);
  const all2: Lasting<Pinned<Vec<[u32, u32, u32]>>[]> = finish !== undefined ? [finish] : [];
  for (const part of all2) {
    const all = part.all();
    for (const [scope, name, meaning] of all) {
      const bit = meaning === SYM_FLAGS_TYPE ? TYPE : meaning === SYM_FLAGS_NAMESPACE ? NAMESPACE : VALUE;
      u.noteName(scope, name, meaning, bit);
    }
  }
  const links = self.p.symbolReferenceLinks;
  for (let i = 0; i < u.referenced.length; i++) {
    const id = i >>> 0;
    if (links.get(self.task, new Sym(file, id)) !== null) u.referenced.room[i] |= ALIAS;
  }
  // `Resolve` records the reference before `OnPropertyWithInvalidInitializer` makes it return nil, and the binder
  // has no symbol for the name.
  if (!moduleOptions(self, file).emitStandardClassFields) {
    const freeIdents = bound.freeIdents;
    for (const [e, scope] of freeIdents) {
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        const result = self.files.resolve(file, scope, name, SYM_FLAGS_VALUE, true);
        if (
          result instanceof ThrownU32AndMemberId &&
          (result.error[0] === 2301 || result.error[0] === 2844) &&
          !bound.isUnchecked(e) &&
          !u.isUnchecked(e) &&
          !u.isWriteOnly(e)
        )
          u.noteName(scope, name, SYM_FLAGS_VALUE, VALUE);
      }
    }
  }
  noteEntityNameExpressions(self, file, index, u);
  noteJsdocLinks(self, file, u);
  const list = hir.jsx;
  if ((list !== null ? list.all() : []).length !== 0) noteJsxFactories(self, file, index, u);
  if (emitsFirst(self)) noteNamesResolvedByEmit(self, file, index, u);
  let holds = locals;
  if (!holds) {
    holds = bound.typeParamSymbol.some(x => {
      // `bindTypeParameter`: a class's type parameter and a member with the same name are one symbol.
      const symbol = bound.symbols.get(x);
      return symbol !== null && (symbol.flags & SYM_FLAGS_CLASS_MEMBER) !== 0;
    });
  }
  if (holds) {
    notePrivateReads(self, file, u);
    const iterator: Pinned<Iter<Sym>> = new Iter<Sym>(self.referencedProperties.all.all(), 0);
    const vec = pinned(new Vec<Sym>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.file !== file) continue;
      vec.push(next);
    }
    for (const symbol of vec.all()) notePropertySymbol(self, u, symbol);
  }
  checkUnusedRenamedBindingElements(self, u, renamed.all());
  if (locals || parameters) checkUnusedIdentifiers(self, u);
}

/** `checkUnusedRenamedBindingElements`: 2842 */
function checkUnusedRenamedBindingElements(self: Checker, u: Pinned<Unused>, renamed: Lasting<PatPropId[]>): void {
  const { file, hir, bound } = u;
  for (const p of renamed) {
    const symbol = bound.patSymbol[hir.patProps[p].value];
    // `WalkUpBindingElementsAndPatterns`
    const declaration = rootDeclaration(bound, hir.patProps[p].value);
    if (declaration.kind !== PatParentKind.Param) continue;
    const param = declaration.value;
    // A type parameter of the signature with that name is the same symbol.
    if (symbolIdIsNone(symbol) || u.isReferenced(symbol)) continue;
    const start = hir.pats[hir.patProps[p].value].pos;
    const kind = hir.pats[hir.patProps[p].value].kind;
    let node: [u32, u32, u32];
    let name: Pinned<Buf>;
    if (kind.kind === PatKindTag.Ident && kind.value !== empty) {
      node = spanOfToken(self, file, start);
      name = declarationNameAt(self, file, start);
    } else {
      node = [file, start, start];
      name = Buf.ofText("(Missing)");
    }
    const property = pinned(declarationNameAt(self, file, hir.patProps[p].keyPos));
    let related: Pinned<Reported> | null;
    if (typeNodeIdIsNone(hir.params[param].ty)) {
      const end = endOfParam(self, file, param);
      related = newDiagnostic(self, [file, end, end], 2843, [{ kind: ArgKind.Bytes, value: property.bytes() }]);
    } else {
      related = null;
    }
    const args: Arg = { kind: ArgKind.Bytes, value: name.bytes() };
    const args2: Arg = { kind: ArgKind.Bytes, value: property.bytes() };
    const diagnostic = errorAt(self, node, 2842, [args, args2]);
    if (related !== null) diagnostic.addRelatedInfo(related);
  }
}

/** `getResolvedSymbol` of every identifier that's checked: `Resolve` with `isUse`. */
function noteIdentifiers(self: Checker, file: FileId, index: Pinned<ExprsByKind>, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (const e of index.of(ExprTag.Ident)) {
    const symbol = bound.symbolOfExpr(e >>> 0);
    if (
      symbolIdIsNone(symbol) ||
      (u.referenced.room[symbol] & VALUE) !== 0 ||
      bound.isUnchecked(e) ||
      u.isUnchecked(e) ||
      u.isWriteOnly(e) ||
      u.isInsideDeclarationOf(e, symbol)
    )
      continue;
    // `checkVariableLikeDeclaration` only validates the alias that `const x = require("m")` declares. It
    // doesn't check the initializer, so it doesn't resolve the callee.
    const parentOfExpr = bound.parentOfExpr(e >>> 0);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const call = parentOfExpr.value;
      if (exprIdIsSome(call)) {
        const parentOfExpr = bound.parentOfExpr(call);
        if (parentOfExpr.kind === ParentKind.VarInit) {
          const d = parentOfExpr.value;
          if (hir.pats[hir.varDecls[d].pat].kind.kind === PatKindTag.Ident && bound.requiredBy(hir, hir.varDecls[d].pat) !== null) continue;
        }
      }
    }
    if (valueOfOtherDeclaration(self, file, e) !== null) continue;
    if ((bound.symbol(symbol).flags & SYM_FLAGS_VALUE) !== 0) {
      u.referenced.room[symbol] |= VALUE;
      continue;
    }
    // `getSymbol` finds an alias only if its target has the meaning. Otherwise the search continues in the
    // outer scopes.
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Ident) continue;
    const name = kind.value;
    const at = searchBy(bound.aliasIdents, x => exprIdCmp(x[0], e));
    if (!!(at instanceof ThrownUsize)) continue;
    const found = u.resolveUseWith(bound.aliasIdents[at][1], name, SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE, (entry, meaning) =>
      getSymbol(self, entry, meaning),
    );
    if (found !== null) u.noteUse(found, VALUE);
  }
  // `checkAndReportErrorForExtendingInterface` resolves the base of a class whose first name isn't a value with
  // `resolveEntityName`.
  for (const classe of hir.classes) {
    let first: ExprId = classe.extends_;
    let meaning: SymFlags = SYM_FLAGS_INTERFACE as u32;
    let bit: u8 = TYPE as u8;
    while (exprIdIsSome(first)) {
      const kind = hir.exprs[first].kind;
      if (kind.kind !== ExprKindTag.Dot) break;
      first = kind.obj;
      meaning = SYM_FLAGS_NAMESPACE;
      bit = NAMESPACE;
    }
    if (exprIdIsSome(first)) {
      const kind = hir.exprs[first].kind as ExprKind;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        if (!bound.isUnchecked(first) && !u.isUnchecked(first)) {
          const symbolId = symbolIdSome(bound.symbolOfExpr(first));
          if (
            (symbolId === null || (u.referenced.room[symbolId] & VALUE) === 0) &&
            getEntityNameForExtendingInterface(self, file, first) !== null
          ) {
            const scope = enclosingScopeOfExpr(self, file, first);
            const value = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
            if (self.files.resolveName(file, scope, name, value) === null) u.noteName(scope, name, meaning, bit);
          }
        }
      }
    }
  }
  // `containsArgumentsReference` also passes it a declaration's name, and such a name is never a write
  // (`IsWriteOnlyAccess`).
  const list = bound.namesResolvedForArguments;
  const all: Lasting<[u32, u32, u32][]> = list !== null ? list.all() : [];
  for (const [, scope, local] of all) {
    if (symbolIdIsSome(local)) {
      const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
      u.noteName(scope, KNOWN_arguments, meaning, VALUE);
    }
  }
}

/**
 * `resolveQualifiedName` where it reports that `names` don't resolve. Unless it suggests another spelling (2724),
 * it calls `tryGetQualifiedNameAsValue`, which resolves the first name as a value with `isUse`.
 */
function noteQualifiedNameAsValue(
  self: Checker,
  file: FileId,
  u: Pinned<Unused>,
  scope: ScopeId,
  names: Span<NameId>,
  meaning: SymFlags,
): void {
  const hir = checkerHir(self, file);
  if (
    hir.withKind(hir.node(names, ownToNode)) !== Kind.QualifiedName ||
    resolveEntityName(self, file, scope, names, meaning, true) !== null
  )
    return;
  const reported = self.reported.length;
  checkQualifiedName(self, file, scope, names, meaning);
  if (self.reported.drainFrom(reported).some(x => x.code !== 2724)) u.noteName(scope, hir.names[names.at(0)].text, SYM_FLAGS_VALUE, VALUE);
}

/** Runs `noteQualifiedNameAsValue` for the type references `a.b` whose type is the error type. */
function noteUnresolvedTypeReferences(self: Checker, file: FileId, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = hir.types;
  for (let i = 0; i < all.length; i++) {
    const node = all[i];
    const kind = node.kind;
    if (kind.kind !== TypeNodeKindTag.Ref) continue;
    const name = kind.name;
    if (name.len < 2 || bound.isUncheckedType(i)) continue;
    const known = self.p.typeNodeTypes.get(self.task, [file, i >>> 0]);
    if (known !== null && isErrorType(self, known)) {
      const scope = bound.typeScope[i];
      noteQualifiedNameAsValue(self, file, u, scope, name, SYM_FLAGS_TYPE);
    }
  }
}

/** Records the lookups of `a` in every `import x = a.b`. */
function noteModuleReferences(self: Checker, file: FileId, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `canCollectSymbolAliasAccessibilityData`
  const marksAliases = !moduleOptions(self, file).verbatimModuleSyntax;
  let aliases: Pinned<HashMap<Decl, Sym, typeof OfBindDecl>> | null = null;
  const list = hir.importEquals;
  const all: Lasting<ImportEquals[]> = list !== null ? list.all() : [];
  for (let i = 0; i < all.length; i++) {
    const import_ = all[i];
    const target = import_.target;
    if (target.kind !== ImportEqualsTargetKind.Entity) continue;
    const names = target.value;
    if (bound.parentOfStmt(import_.stmt).kind === ParentKind.None) continue;
    const list = bound.importEqualsScope;
    const scope = (list !== null ? list.all() : [])[i];
    if (!u.noteModuleReference(scope, names)) continue;
    const any_ = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
    noteQualifiedNameAsValue(self, file, u, scope, names, any_);
    // `markAliasSymbolAsReferenced`: `getResolvedSymbol(a)` if the target is a value, which `unknownSymbol` is.
    // Any other target is exported by a namespace that's itself a value, and `noteModuleReference` has
    // already looked that up as a value.
    if (!marksAliases || hir.names[names.at(0)].text === empty) continue;
    if (aliases === null) aliases = symbolsOfAliasDeclarations(self, file);
    const x = i >>> 0;
    const room = pinned(new Vec<u32>());
    if (modulesIsMarkedAsReferenced(self, file, aliases, x, room)) {
      const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
      u.noteName(scope, hir.names[names.at(0)].text, meaning, VALUE);
    }
  }
}

/**
 * `reportImplicitAny`, `case KindParameter`: `resolveName` of the name as a type, with `isUse`, even where the
 * message is only a suggestion. `checkParameter` requests every parameter's type, and
 * `getTypeForVariableLikeDeclaration` has none for a signature's parameter that has neither an annotation nor an
 * initializer.
 */
function noteUntypedSignatureParameters(self: Checker, file: FileId, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (hir.isJs && !isCheckJs(self, file)) return;
  const all = hir.params;
  for (let i = 0; i < all.length; i++) {
    const param = all[i];
    if (typeNodeIdIsSome(param.ty) || exprIdIsSome(param.default_)) continue;
    const name = identifierOfSignatureParameter(self, file, i >>> 0);
    if (name === null) continue;
    const signature = bound.fns[bound.paramFn[i]];
    const owner = signature.owner;
    let within: TypeNodeId;
    if (owner.kind === FnOwnerKind.Type) {
      within = owner.value;
    } else if (owner.kind === FnOwnerKind.Member) {
      const m = owner.value;
      const item = bound.memberOwner[m];
      if (item.kind === MemberOwnerKind.TypeLiteral) within = item.value;
      else within = TYPE_NODE_ID_NONE;
    } else {
      within = TYPE_NODE_ID_NONE;
    }
    if (
      scopeIdIsNone(signature.scope) ||
      isTypeNodeKeyword(self, name) ||
      (typeNodeIdIsSome(within) && bound.isUncheckedType(within)) ||
      u.isNeverChecked(param.pos)
    )
      continue;
    u.noteName(signature.scope, name, SYM_FLAGS_TYPE, TYPE);
  }
}

/**
 * `RuntimeSyntaxTransformer` writes `x || (x = {})` for an enum or a namespace `x`. In a file that's emitted as
 * CommonJS, `visitAssignmentExpression` requests the target's exports (`getExports`,
 * `GetReferencedImportDeclaration`). Its original is the declaration's name, which has no resolved symbol, so
 * `getReferencedValueOrAliasSymbol` resolves it with `isUse`. From that name `Resolve` passes over the
 * declaration, which then isn't a `lastSelfReferenceLocation`.
 */
function noteNamesResolvedByEmit(self: Checker, file: FileId, index: Pinned<ExprsByKind>, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const options = moduleOptions(self, file);
  // `getScriptTransformers`: otherwise `referenceResolver` is the binder's own.
  const transformsJsx =
    hir.kind === FileKind.Tsx && (options.jsx === JsxEmit.React || options.jsx === JsxEmit.ReactJsx || options.jsx === JsxEmit.ReactJsxDev);
  const asksTheChecker = !options.verbatimModuleSyntax || transformsJsx || options.emitDecoratorMetadata;
  // `getModuleTransformer`, `ImpliedModuleTransformer`, `CommonJSModuleTransformer.visitSourceFile`
  const isCommonjs =
    options.module !== ModuleKind.Preserve &&
    moduleKindCmp(emitModuleFormatOfFile(self, file), ModuleKind.Es2015) < 0 &&
    (isEffectiveExternalModule(self, file) || index.of(ExprTag.ImportCall).length !== 0);
  if (!emitsJsFile(self, file) || !asksTheChecker || !isCommonjs) return;
  // `ShouldPreserveConstEnums`
  const preservesConstEnums = options.preserveConstEnums || options.isolatedModules;
  // `shouldEmitEnumDeclaration`, `shouldEmitModuleDeclaration`
  const list = hir.enums;
  const all: Lasting<Enum[]> = list !== null ? list.all() : [];
  const modules = hir.modules;
  const modules2: Lasting<Module[]> = modules !== null ? modules.all() : [];
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE | SYM_FLAGS_ALIAS;
  for (let i = 0; i < all.length; i++) {
    const it = all[i];
    const isEmitted = (it.flags & FLAGS_CONST) === 0 || preservesConstEnums;
    const list = bound.enumScope;
    const { stmt, name, flags } = it;
    const created = (list !== null ? list.all() : [])[i];
    if (!isEmitted) continue;
    const isExportOfNamespace = (flags & FLAGS_EXPORT) !== 0 && bound.parentOfStmt(stmt).kind === ParentKind.Module;
    if (!isExportOfNamespace && scopeIdIsSome(created) && !hir.isAmbient(hir.node<StmtId>(stmt, stmtIdToNode)))
      u.noteName(bound.scopes[created].parent, name, meaning, VALUE);
  }
  for (let i = 0; i < modules2.length; i++) {
    const it = modules2[i];
    const name2 = it.name;
    const stmtId: [StmtId, SemaAtom, Flags, ScopeId] | null =
      name2.kind === ModuleNameKind.Ident && bound.isInstantiatedModule(i >>> 0, preservesConstEnums)
        ? [it.stmt, name2.value, it.flags, (bound.moduleScope !== null ? bound.moduleScope.all() : [])[i]]
        : null;
    if (stmtId === null) continue;
    const [stmt, name, flags, created] = stmtId;
    // `isExportOfNamespace`: `N.x || (N.x = {})`
    const isExportOfNamespace = (flags & FLAGS_EXPORT) !== 0 && bound.parentOfStmt(stmt).kind === ParentKind.Module;
    if (!isExportOfNamespace && scopeIdIsSome(created) && !hir.isAmbient(hir.node<StmtId>(stmt, stmtIdToNode)))
      u.noteName(bound.scopes[created].parent, name, meaning, VALUE);
  }
}

/**
 * The expressions that tsgo resolves with `resolveEntityName` in addition to checking them. In `a.b` that resolves
 * `a` as a namespace: see `noteNamespace`.
 */
function noteEntityNameExpressions(self: Checker, file: FileId, index: Pinned<ExprsByKind>, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `isValidConstAssertionArgument(e)` resolves the object of a property or element access.
  const all = index.of(ExprTag.Dot);
  const indexAll = index.of(ExprTag.Index);
  const count = all.length;
  const count2 = count + indexAll.length;
  for (let i = 0; i < count2; i++) {
    const e = i < count ? all[i] : indexAll[i - count];
    const kind = fileInCheckedKind(hir, e);
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) continue;
    const obj = kind.obj;
    if (!isPropertyAccessEntityNameExpression(hir, obj) || !(!bound.isUnchecked(e) && !u.isUnchecked(e))) continue;
    // `isConstContext(e)`
    const parentOfExpr = bound.parentOfExpr(e);
    let isTested: boolean;
    matched: {
      switch (parentOfExpr.kind) {
        case ParentKind.Expr: {
          const parent = parentOfExpr.value;
          // `checkExpressionForMutableLocation`, `checkAssertion`,
          // `checkAndAggregateYieldOperandTypes`
          const kind = hir.exprs[parent].kind;
          if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.AsConst) {
            isTested = true;
          } else if (kind.kind === ExprKindTag.Yield) {
            const containingFunction = getContainingFunction(self, file, e);
            isTested = containingFunction !== null && typeNodeIdIsNone(hir.fns[containingFunction].ret);
          } else {
            isTested = false;
          }
          break matched;
        }
        case ParentKind.Prop: {
          const prop = parentOfExpr.value;
          if (hir.props[prop].kind === PropKind.Init) {
            isTested = true;
          } else {
            isTested = false;
          }
          break matched;
        }
        case ParentKind.FnBody: {
          const f = parentOfExpr.value;
          // `getReturnTypeFromBody`
          isTested = typeNodeIdIsNone(hir.fns[f].ret);
          break matched;
        }
        case ParentKind.Stmt: {
          const s = parentOfExpr.value;
          if (hir.stmts[s].kind.kind === StmtKindTag.Return) {
            // `checkAndAggregateReturnExpressionTypes`
            const containingFunction = getContainingFunction(self, file, e);
            isTested = containingFunction !== null && typeNodeIdIsNone(hir.fns[containingFunction].ret);
            break matched;
          }
          break;
        }
      }
      isTested = false;
    }
    if (isTested) noteQualifiedName(self, file, u, obj);
  }
  // `getAccessedPropertyName(e)` resolves the key of `x[a.b]`. `getFlowTypeOfReference` calls it where it
  // compares `e` with another reference.
  for (const e of index.of(ExprTag.Index)) {
    const kind = fileInCheckedKind(hir, e);
    if (kind.kind !== ExprKindTag.Index) continue;
    const key = kind.index;
    if (
      !isParenthesized(hir, key) &&
      isPropertyAccessEntityNameExpression(hir, key) &&
      !bound.isUnchecked(e) &&
      !u.isUnchecked(e) &&
      !isDefiniteAssignmentTarget(self, file, e) &&
      comparesReferences(bound, bound.flowOfExpr(e), 0)
    )
      noteQualifiedName(self, file, u, key);
  }
  const evaluated = pinned(HashSet.default2<[ExprId, Node | null], typeof OfExprIdAndMaybeSemaNodeNode>(OfExprIdAndMaybeSemaNodeNode));
  // `checkTemplateExpression`
  for (const e of index.of(ExprTag.Template)) {
    const parentOfExpr = bound.parentOfExpr(e);
    let isTagged: boolean;
    done: {
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind as ExprKind;
        if (kind.kind === ExprKindTag.TaggedTemplate && fileInTemplateOf(hir, kind.value) === e) {
          isTagged = true;
          break done;
        }
      }
      isTagged = false;
    }
    if (!isTagged && !bound.isUnchecked(e) && !u.isUnchecked(e)) {
      noteEvaluated(self, file, u, evaluated, e, { kind: LocationKind.Expr, first: file, second: e });
    }
  }
  // `checkBinaryLikeExpression`: the right operand of a shift.
  const all2 = index.of(ExprTag.Binary);
  const all3 = index.of(ExprTag.Assign);
  {
    for (const e of all2) {
      const kind = hir.exprs[e].kind;
      if (!(kind.kind === ExprKindTag.Binary || (kind.kind === ExprKindTag.Assign && kind.op !== 255))) continue;
      const op =
        kind.kind === ExprKindTag.Binary
          ? getOpOfExprKind(kind)
          : kind.kind === ExprKindTag.Assign && kind.op !== 255
            ? (getOpOfExprKind_2(kind) as BinOp)
            : unreachable();
      const right =
        kind.kind === ExprKindTag.Binary
          ? getRightOfExprKind(kind)
          : kind.kind === ExprKindTag.Assign && kind.op !== 255
            ? getValueOfExprKind(kind)
            : unreachable();
      if ((op === BinOp.Shl || op === BinOp.Shr || op === BinOp.UShr) && !bound.isUnchecked(e) && !u.isUnchecked(e)) {
        const location: Location = { kind: LocationKind.Expr, first: file, second: right } as Location;
        noteEvaluated(self, file, u, evaluated, right, location);
      }
    }
    for (const e of all3) {
      const kind = hir.exprs[e].kind as ExprKind;
      if (!(kind.kind === ExprKindTag.Binary || (kind.kind === ExprKindTag.Assign && kind.op !== 255))) continue;
      const op =
        kind.kind === ExprKindTag.Binary
          ? getOpOfExprKind(kind)
          : kind.kind === ExprKindTag.Assign && kind.op !== 255
            ? (getOpOfExprKind_2(kind) as BinOp)
            : unreachable();
      const right =
        kind.kind === ExprKindTag.Binary
          ? getRightOfExprKind(kind)
          : kind.kind === ExprKindTag.Assign && kind.op !== 255
            ? getValueOfExprKind(kind)
            : unreachable();
      const binOp = op as BinOp;
      if ((binOp === BinOp.Shl || binOp === BinOp.Shr || binOp === BinOp.UShr) && !bound.isUnchecked(e) && !u.isUnchecked(e)) {
        const location: Location = { kind: LocationKind.Expr, first: file, second: right } as Location;
        noteEvaluated(self, file, u, evaluated, right, location);
      }
    }
  }
  // `computeConstantEnumMemberValue`
  const list = hir.enumMembers;
  const enumMembers: Lasting<EnumMember[]> = list !== null ? list.all() : [];
  for (let i = 0; i < enumMembers.length; i++) {
    const member = enumMembers[i];
    if (exprIdIsSome(member.init)) {
      const location: Location = { kind: LocationKind.Member, first: file, second: i >>> 0 } as Location;
      noteEvaluated(self, file, u, evaluated, member.init, location);
    }
  }
}

/** `resolveEntityName(e, SymbolFlagsValue)` for `e` of the form `a.b`. */
function noteQualifiedName(self: Checker, file: FileId, u: Pinned<Unused>, e: ExprId): void {
  const hir = checkerHir(self, file);
  let first: ExprId = e;
  for (;;) {
    const kind = fileInCheckedKind(hir, first);
    if (kind.kind !== ExprKindTag.Dot) break;
    first = kind.obj;
  }
  const kind = hir.exprs[first].kind;
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    u.noteNamespace(enclosingScopeOfExpr(self, file, first), name);
  }
}

/**
 * The names that `evaluate(e, location)` resolves. It visits what `evaluate` visits, except what is in `evaluated`,
 * and adds that. An expression is there with the declaration that it is evaluated for, if any. An operand of
 * another evaluated expression has the same declarations before it as that one.
 */
function noteEvaluated(
  self: Checker,
  file: FileId,
  u: Pinned<Unused>,
  evaluated: Pinned<HashSet<[ExprId, Node | null], typeof OfExprIdAndMaybeSemaNodeNode>>,
  e: ExprId,
  location: Location,
): void {
  const hir = checkerHir(self, file);
  const operands = pinned(new Vec<[u32, Location]>(128));
  operands.push([e, location]);
  for (;;) {
    const exprId: [ExprId, Location] | null = operands.length > 0 ? operands.pop() : null;
    if (exprId === null) break;
    const e = exprId[0];
    const location: Location = exprId[1];
    const declaration: Node | null = location.kind === LocationKind.Expr ? null : locationNode(location, hir);
    if (!evaluated.insert([e, declaration])) continue;
    const kind = fileInCheckedKind(hir, e);
    matched: {
      let left: ExprId;
      let right: ExprId;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Unary:
            switch (kind.op) {
              case UnOp.Plus:
              case UnOp.Minus:
              case UnOp.BitNot:
              case UnOp.Not:
              case UnOp.PreInc:
              case UnOp.PreDec:
                operands.push([kind.operand, location]);
                break matched;
            }
            break;
          case ExprKindTag.Binary: {
            const { left: left2, right: right2 } = kind;
            left = left2;
            right = right2;
            break arm;
          }
          case ExprKindTag.Assign: {
            const { target: left2, value: right2 } = kind;
            left = left2;
            right = right2;
            break arm;
          }
          case ExprKindTag.Template: {
            // `evaluateTemplateExpression` stops at the first span without a value.
            const range: [usize, usize] = kind.exprs.range();
            const all = hir.ids;
            const from = range[0];
            const to = range[1];
            for (let i = from; i < to; i++) {
              const span = exprIdFrom(all[i]);
              operands.push([span, location]);
              if (evaluate(self, file, span, location).value === null) break;
            }
            break matched;
          }
          case ExprKindTag.Index: {
            const { obj, index } = kind;
            if (
              isStringLiteralLike(hir, index) &&
              !isParenthesized(hir, index) &&
              !isParenthesized(hir, obj) &&
              isPropertyAccessEntityNameExpression(hir, obj)
            )
              noteQualifiedName(self, file, u, obj);
            break matched;
          }
          case ExprKindTag.Dot:
            if (isPropertyAccessEntityNameExpression(hir, e)) {
              noteQualifiedName(self, file, u, e);
              break matched;
            }
            break;
          case ExprKindTag.Ident: {
            // A constant's initializer.
            const symbol = resolveEntityNameExpression(self, file, e, SYM_FLAGS_VALUE);
            if (symbol !== null) {
              const variableDeclaration = constantVariableDeclaration(self, symbol, location);
              if (variableDeclaration !== null) {
                const of = variableDeclaration[0];
                const d = variableDeclaration[1];
                if (of === file) {
                  operands.push([hir.varDecls[d].init, { kind: LocationKind.Variable, first: of, second: d }]);
                }
              }
            }
            break matched;
          }
        }
        break matched;
      }
      operands.push([left, location]);
      operands.push([right, location]);
    }
  }
}

/**
 * `markJsxAliasReferenced`: a tag is a call of the factory, which must be in scope at the tag, unless an existing
 * module is imported for it implicitly (`getJsxNamespaceContainerForImplicitImport`).
 */
function noteJsxFactories(self: Checker, file: FileId, index: Pinned<ExprsByKind>, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const options = moduleOptions(self, file);
  const atoms = check_Atoms(self);
  const runtime = jsxRuntimeOf(options, hir, self.p.files.atoms);
  if (runtime !== null && self.files.moduleOfSpecifier(file, atoms.intern(runtime.bytes())) !== null) return;
  const factory = jsxNamespace(options, check_Atoms(self), hir, false);
  const fragmentFactory = jsxNamespace(options, check_Atoms(self), hir, true);
  // `shouldFactoryRefErr`
  const jsx = options.jsx;
  const meaning = jsx === JsxEmit.Preserve || jsx === JsxEmit.ReactNative ? (SYM_FLAGS_VALUE & ~SYM_FLAGS_ENUM) >>> 0 : SYM_FLAGS_VALUE;
  for (const e of index.of(ExprTag.Jsx)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Jsx) continue;
    const j = kind.value;
    if (bound.isUnchecked(e) || u.isUnchecked(e)) continue;
    const list = hir.jsx;
    const isFragment = exprIdIsNone((list !== null ? list.all() : [])[j].tag);
    const scope = u.scopeOf(e);
    // `symbolReferenced`: the factory is marked as referenced even by a tag inside its own declaration.
    const found = u.resolveUse(scope, isFragment ? fragmentFactory : factory, meaning);
    if (found !== null) u.referenced.room[found.symbol] |= ALL;
    // `getJsxFactoryEntity`: a fragment uses both factories.
    if (isFragment) u.noteName(scope, factory, meaning, VALUE);
  }
}

/**
 * `checkJSDocComment`: the name of each `{@link name}` in the JSDoc of a node that `checkSourceElement` visits is
 * resolved, which references its first identifier.
 */
function noteJsdocLinks(self: Checker, file: FileId, u: Pinned<Unused>): void {
  const atoms = check_Atoms(self);
  const hir = checkerHir(self, file);
  const text = cowDeref_U8s(hir.text);
  const all = SYM_FLAGS_VALUE | SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE;
  let from: usize = 0;
  // `parseJSDocLinkPrefix`: every link starts with these two tokens.
  for (;;) {
    const link = indexOf(cut(text, from), letters("{@"));
    if (link === null) break;
    const host = u.jsdocHostAt((from + link) >>> 0);
    if (host === null) {
      from += link + 2;
      continue;
    }
    from = host.start;
    const comments = pinned(jsdocCommentRanges(text, host, hir.isJs));
    const isStackLow = (): boolean => check_IsStackLow(self);
    const commentsAll = comments.all();
    // `checkSourceElementWorker` visits the comments of `jsdoc` and of `jsdoc.Tags`.
    const namesOfLinks = pinned(new Vec<[u32, Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>]>());
    for (const part of commentsAll) {
      for (const link of links(text, part[0], part[1], isStackLow).all()) {
        const tag = link.nestedTag;
        if (tag === null) {
          namesOfLinks.push([host.scope, link.name]);
        } else {
          for (const item of u.scopesOfReparsedTag(tag >>> 0).all()) {
            namesOfLinks.push([
              item,
              vecOf(
                link.name.all().map(x => {
                  const cow: Cow<Bytes, Pinned<Buf>> = x.kind === CowKind.Borrowed
                    ? { kind: CowKind.Borrowed, value: x.value }
                    : { kind: CowKind.Owned, value: pinned(Buf.of(x.value.bytes())) };
                  return cow;
                }),
              ),
            ]);
          }
        }
      }
    }
    const cows = namesOfLinks.all();
    for (const [scope, names] of cows) {
      const first = atoms.lookup(cowDeref_U8s(names.room[0]));
      if (first === null) continue;
      // `resolveJSDocMemberName`: a qualified name that doesn't resolve as an entity name is a member of the
      // symbol its left side refers to.
      if (names.length > 1) {
        u.noteNamespace(scope, first);
        const cows = names.all();
        const names2 = pinned(new Vec<u32>());
        names2.reserve(cows.length);
        for (const cow of cows) names2.push(atoms.intern(cowDeref_U8s(cow)));
        const end = names2.length + 1;
        let found: boolean = false;
        for (let item = end - 1; item >= 2; item--) {
          if (self.files.resolveEntity(file, scope, subarray(names2.room, 0, item), all) !== null) {
            found = true;
            break;
          }
        }
        if (found) continue;
      }
      u.noteName(scope, first, all, ALL);
    }
  }
}

/** Records the reads of private members: every place where `markPropertyAsReferenced` is called. */
function notePrivateReads(self: Checker, file: FileId, u: Pinned<Unused>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // Only the file's private members are marked, so an access with any other name isn't resolved. A computed name
  // isn't known in advance.
  const all = hir.members;
  const found = all.some(item => {
    if (!((item.flags & FLAGS_PRIVATE) !== 0 || item.key.kind === PropKeyKind.Private)) return false;
    return propKeyName(item.key) === null;
  });
  const params = hir.params;
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  {
    for (const value of all) {
      if (!((value.flags & FLAGS_PRIVATE) !== 0 || value.key.kind === PropKeyKind.Private)) continue;
      const value2 = propKeyName(value.key);
      if (value2 === null) continue;
      set.insert(value2);
    }
    for (const value of params) {
      if ((value.flags & FLAGS_PRIVATE) === 0) continue;
      const kind = hir.pats[value.pat].kind;
      const atom = kind.kind === PatKindTag.Ident ? kind.value : null;
      if (atom === null) continue;
      set.insert(atom as u32);
    }
  }
  if (set.all.length === 0 && !found) return;
  // The symbols that an access to each of `names` can mark, which are the ones that `noteMembersNamed` marks.
  // Once all of them are marked, another access with that name adds nothing. Neither does an access with any
  // other name.
  const markedByName = pinned(HashMap.default2<SemaAtom, Pinned<Vec<SymbolId>>, typeof OfU32>(OfU32));
  const members = hir.members;
  for (let m = 0; m < members.length; m++) {
    const member = members[m];
    const atomAtom = propKeyName(member.key);
    if (atomAtom !== null) {
      const atom = set.has(atomAtom) ? atomAtom : null;
      if (atom !== null) {
        const name = atom as u32;
        const symbolIds = markedByName.getOrInsertWith(name, () => new Vec<u32>(64));
        symbolIds.push(bound.memberSymbol[m]);
      }
    }
  }
  const end = hir.params.length;
  for (let p = 0; p < end; p++) {
    if ((hir.params[p].flags & FLAGS_PRIVATE) !== 0) {
      const kind = hir.pats[hir.params[p].pat].kind;
      if (kind.kind === PatKindTag.Ident) {
        const name = kind.value;
        const symbol = bound.symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: p });
        const symbolIds = markedByName.getOrInsertWith(name, () => new Vec<u32>(64));
        symbolIds.push(symbol);
      }
    }
  }
  const index = exprsByKind(self, file);
  const exprTags: Lasting<ExprTag[]> = [ExprTag.Dot, ExprTag.Index, ExprTag.Assign, ExprTag.PrivateIdentifier];
  for (const part of exprTags) {
    for (const e of index.of(part)) {
      const kind = fileInCheckedKind(hir, e);
      let isSkipped: boolean;
      if (kind.kind === ExprKindTag.Dot) {
        const name = kind.name;
        let holds = !found;
        if (holds) {
          const symbols = markedByName.lookUp(name);
          if (symbols !== undefined) {
            let left = symbols.all();
            let holds2: boolean = true;
            for (;;) {
              const left2 = left;
              if (!(left2.length > 0)) break;
              left = subarray(left2, 1);
              const symbolId = left2[0];
              if (!symbolIdIsSome(symbolId)) continue;
              if ((u.referenced.room[symbolId] & ALL) !== ALL) {
                holds2 = false;
                break;
              }
            }
            holds = holds2;
          } else {
            holds = true;
          }
        }
        isSkipped = holds;
      } else if (kind.kind === ExprKindTag.Assign) {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        isSkipped = op !== null;
      } else {
        isSkipped = false;
      }
      if (isSkipped || bound.isUnchecked(e) || u.isUnchecked(e)) continue;
      const exprKind = fileInCheckedKind(hir, e);
      matched: {
        switch (exprKind.kind) {
          case ExprKindTag.Dot: {
            const { obj, name } = exprKind;
            const receiver = typeOfExpr(self, file, obj);
            const receiver2 = self.nonNullable(receiver);
            noteProperty(self, file, u, receiver2, name, e, null);
            break matched;
          }
          case ExprKindTag.Index: {
            const obj = exprKind.obj;
            const key = typeOfExpr(self, file, exprKind.index);
            // `shouldDeferIndexedAccessType`: no property is looked up for a generic key.
            if (isGeneric(self, key)) continue;
            const receiver = typeOfExpr(self, file, obj);
            const receiver2 = self.nonNullable(receiver);
            // `getIndexedAccessTypeOrUndefined`: each member of a union of keys is a property name.
            for (const k of parts(self, key)) {
              const atomAtom = propertyNameOfType(self, k);
              if (atomAtom !== null) {
                let holds: boolean = found;
                if (!holds) {
                  holds = set.has(atomAtom);
                }
                const atom = holds ? atomAtom : null;
                if (atom !== null) {
                  const name = atom as u32;
                  noteProperty(self, file, u, receiver2, name, e, null);
                }
              }
            }
            break matched;
          }
          case ExprKindTag.Assign:
            if (exprKind.op === 255) {
              const { target, value } = exprKind;
              const kind = hir.exprs[target].kind;
              if (kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) {
                // `({ x } = o)`: `checkBinaryLikeExpression`
                const source = typeOfExpr(self, file, value);
                const fromThis = hir.exprs[value].kind.kind === ExprKindTag.This && !isParenthesized(hir, value) ? e : null;
                noteDestructured(self, file, u, target, source, fromThis);
                break matched;
              }
            }
            break;
          case ExprKindTag.PrivateIdentifier: {
            const name = exprKind.value;
            // `checkPrivateIdentifierExpression`: a read, wherever the expression appears.
            const symbolForPrivateIdentifierDeclaration = lookupSymbolForPrivateIdentifierDeclaration(self, file, e, name);
            if (symbolForPrivateIdentifierDeclaration !== null) {
              const m = symbolForPrivateIdentifierDeclaration[1];
              const symbol = symbolOfMember(self, file, m);
              notePropertySymbol(self, u, symbol);
            }
            break matched;
          }
        }
      }
    }
  }
  // `for ({ x } of os)`: `checkForOfStatement`
  const stmts = hir.stmts;
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    const kind = s.kind;
    if (kind.kind === StmtKindTag.ForOf) {
      const { left, expr, isAwait } = kind;
      if (bound.parentOfStmt(i >>> 0).kind !== ParentKind.None && !u.isNeverChecked(s.start)) {
        const kind = hir.stmts[left].kind;
        if (kind.kind === StmtKindTag.Expr) {
          const target = kind.value;
          const kind2 = hir.exprs[target].kind as ExprKind;
          if (kind2.kind === ExprKindTag.Object || kind2.kind === ExprKindTag.Array) {
            const visited = typeOfExpr(self, file, expr);
            const source = iteratedType(self, visited, isAwait);
            noteDestructured(self, file, u, target, source, null);
          }
        }
      }
    }
  }
  // `const { x } = o`: `checkVariableLikeDeclaration`. `PropertyNameOrName` of every binding element is looked up
  // in the destructured type, even for a rest element or an array pattern element.
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, file);
  const end2 = hir.pats.length;
  for (let i = 0; i < end2; i++) {
    if (
      u.isNeverChecked(hir.pats[i].pos) ||
      bound.patParent[i].kind === PatParentKind.None ||
      rangeSetContain_BoxHirTextRanges(unchecked, hir.pats[i].pos)
    )
      continue;
    const read = pinned(new Vec<u32>());
    const kind = hir.pats[i].kind;
    if (kind.kind === PatKindTag.Object) {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const p = patPropIdFrom(i2);
        // "variable renaming in function type notation is confusing": it returns before it requests the
        // parent's type.
        if (isRenamedBindingElement(self, file, p) && returnsBeforeTypeOfSymbol(self, file, hir.patProps[p].value)) continue;
        const key = hir.patProps[p].key;
        const kind = hir.pats[hir.patProps[p].value].kind;
        const name = key.kind === PropKeyKind.None && kind.kind === PatKindTag.Ident ? kind.value : memberName(self, file, key);
        const name2 = name;
        if (name2 !== null) {
          let holds: boolean = found;
          if (!holds) {
            holds = set.has(name2);
          }
          const atom = holds ? name2 : null;
          if (atom !== null) read.push(atom);
        }
      }
    } else if (kind.kind === PatKindTag.Array) {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      for (let i2 = from; i2 < end; i2++) {
        const element = patElemIdFrom(i2);
        const kind = hir.pats[hir.patElems[element].pat].kind;
        if (kind.kind === PatKindTag.Ident) {
          const name = kind.value;
          let holds: boolean = found;
          if (!holds) {
            holds = set.has(name);
          }
          if (holds) read.push(name);
        }
      }
    }
    if (read.length !== 0) {
      const whole = typeOfPat(self, file, i);
      for (const name of read.all()) {
        noteProperty(self, file, u, whole, name, null, null);
      }
    }
  }
}

/**
 * `checkDestructuringAssignment`: `target`, the pattern of a destructuring assignment or a part of it, is assigned
 * `source`. `fromThis` is the assignment, if `target` is its whole pattern and the right-hand side is `this`.
 */
function noteDestructured(self: Checker, file: FileId, u: Pinned<Unused>, target: ExprId, source: TypeId, fromThis: ExprId | null): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[target].kind;
  switch (kind.kind) {
    case ExprKindTag.Assign:
      if (kind.op === 255) {
        const target = kind.target;
        // The default is assigned too, as an ordinary assignment.
        const source2 = self.p.files.options.strictNullChecks ? withoutUndefined(self, source) : source;
        noteDestructured(self, file, u, target, source2, null);
        return;
      }
      break;
    case ExprKindTag.Object: {
      const props = kind.value;
      // `checkObjectLiteralDestructuringPropertyAssignment`
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = propIdFrom(i);
        const kind = hir.props[p].kind;
        if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) continue;
        const key = hir.props[p].key;
        const pos = hir.props[p].pos;
        const name = self.tryGetNameFromPropertyName(file, key, pos);
        if (name === null) continue;
        noteProperty(self, file, u, source, name, null, fromThis);
        if (exprIdIsSome(hir.props[p].value)) {
          const e = hir.props[p].value;
          const kind = hir.exprs[e].kind;
          const e2 = kind.kind === ExprKindTag.Assign && kind.op === 255 ? kind.target : e;
          const kind2 = hir.exprs[e2].kind;
          if (kind2.kind === ExprKindTag.Object || kind2.kind === ExprKindTag.Array) {
            const element = typeOfProperty(self, source, name);
            if (element !== null) noteDestructured(self, file, u, hir.props[p].value, element, null);
          }
        }
      }
      return;
    }
    case ExprKindTag.Array: {
      // `checkArrayLiteralAssignment`
      const range = kind.value.range();
      const all = hir.ids;
      const [from, to] = range;
      const count = to - from;
      for (let i = 0; i < count; i++) {
        const item = exprIdFrom(all[from + i]);
        const kind = hir.exprs[item].kind;
        let target: u32;
        let isRest: boolean;
        if (kind.kind === ExprKindTag.Spread) {
          target = kind.value;
          isRest = true;
        } else {
          target = item;
          isRest = false;
        }
        // True if `e` is a nested pattern, with or without a default.
        const kind2 = hir.exprs[target].kind;
        const e = kind2.kind === ExprKindTag.Assign && kind2.op === 255 ? kind2.target : target;
        const kind3 = hir.exprs[e].kind;
        if (kind3.kind === ExprKindTag.Object || kind3.kind === ExprKindTag.Array) {
          const element = elementOfDestructured(self, source, i, isRest, null);
          noteDestructured(self, file, u, target, element, null);
        }
      }
      return;
    }
  }
}

/**
 * `markPropertyAsReferenced` for the property `name` of `receiver`. `at` is the `a.b` or `a[b]` that accesses it,
 * if any. `fromThis` is the assignment, for a property named in the pattern of `({ b } = this)`.
 */
function noteProperty(
  self: Checker,
  file: FileId,
  u: Pinned<Unused>,
  receiver: TypeId,
  name: SemaAtom,
  at: ExprId | null,
  fromThis: ExprId | null,
): void {
  const isThisType = data(self, receiver).it.kind === TypeDataKind.ThisParam;
  const receiver2 = apparentType(self, receiver);
  const propertyRead = privatePropertyRead(self, file, receiver2, name, at);
  let symbol: Sym;
  switch (propertyRead.kind) {
    case PropertyReadKind.Unresolved:
      u.noteMembersNamed(name);
      return;
    case PropertyReadKind.NotPrivate:
    case PropertyReadKind.OnlyWritten:
      return;
    case PropertyReadKind.Private:
      symbol = propertyRead.value;
      break;
  }
  // A self-reference from inside any declaration of the member isn't a reference.
  if (fromThis !== null || (at !== null && isSelfTypeAccess(self, file, at, receiver2))) {
    const exprId = at ?? fromThis;
    const inside = exprId !== null ? u.enclosingMemberFn(exprId) : null;
    if (inside !== null && symbolOfMember(self, file, inside).equals(symbol)) {
      if (isThisType) return;
      const members = pinned(membersOfSymbol(self, symbol));
      if (isUninstantiated(self, file, members.all())) return;
    }
  }
  notePropertySymbol(self, u, symbol);
}

/**
 * `markPropertyAsReferenced` where it's called for a member declared in a file other than `file`: the property
 * `name` of `receiver` is accessed in `file`. `notePrivateReads` collects the accesses in the declaration's
 * file. `at` is the same as for `noteProperty`. No declaration of the member contains the access, so
 * `isSelfTypeAccess` doesn't matter. True if the name is that of no private member, which hangs on `receiver` and
 * `name` alone.
 */
export function markPropertyAsReferenced(self: Checker, file: FileId, receiver: TypeId, name: SemaAtom, at: ExprId | null): boolean {
  const visited = self.task.file;
  if (visited === null) return false;
  if (!canMarkPropertiesAsReferenced(self, file)) return false;
  const receiver2 = apparentType(self, receiver);
  const propertyRead = privatePropertyRead(self, file, receiver2, name, at);
  let symbol: Sym;
  switch (propertyRead.kind) {
    case PropertyReadKind.Private:
      symbol = propertyRead.value;
      break;
    case PropertyReadKind.NotPrivate:
      return true;
    case PropertyReadKind.Unresolved:
    case PropertyReadKind.OnlyWritten:
      return false;
  }
  if (!moduleOptions(self, symbol.file).noUnusedLocals) return false;
  // `checkUnusedClassMembers` runs at the end of the declaration's file.
  const files = self.files;
  if (symbol.file === file || files.rankOfFile(visited) > files.rankOfFile(symbol.file)) return false;
  if (self.referencedProperties.insert(symbol)) {
    using made = self.p.propertiesReferencedBefore.lock();
    made.unsynchronizedValue.insert(symbol);
  }
  return false;
}

/** False if no file reports a member as unused that an access in `file` refers to. */
export function canMarkPropertiesAsReferenced(self: Checker, file: FileId): boolean {
  return checkerIsInCompileBuild(self, file) || moduleOptions(self, file).noUnusedLocals;
}

/**
 * The start of `markPropertyAsReferenced`, up to `isSelfTypeAccess`, for the property `name` of the apparent type
 * `receiver`, accessed in `file`. `at` is the same as for `noteProperty`.
 */
function privatePropertyRead(self: Checker, file: FileId, receiver: TypeId, name: SemaAtom, at: ExprId | null): PropertyRead {
  // `createUnionOrIntersectionProperty`: a private property must exist in every member of a union. If all members
  // have the same property, the result is the first member's property. Otherwise there's no property, or a
  // synthesized one, and that one is marked.
  let prop2: [Pinned<Prop>, MapperId] | null = null;
  for (const part of parts(self, receiver)) {
    const part2 = apparentType(self, part);
    if (part2 === TYPE_ID_BLANK) return { kind: PropertyReadKind.Unresolved };
    const ref = propRef(self, part2, name);
    if (ref === null) return { kind: PropertyReadKind.NotPrivate };
    let prop = ref[0];
    let mapper: MapperId = ref[1];
    const source = prop.source;
    if (source.kind === PropSourceKind.Intersected) {
      const list = source.second;
      if (list.length === 0) return { kind: PropertyReadKind.NotPrivate };
      const first = list[0];
      if (list.some(x => !isSameProperty(self, first, MAPPER_ID_IDENTITY, x, MAPPER_ID_IDENTITY))) {
        return { kind: PropertyReadKind.NotPrivate };
      }
      prop = first;
      mapper = MAPPER_ID_IDENTITY;
    }
    const first = prop2;
    if (first === null) {
      const valueDeclaration = valueDeclarationOfProp(self, prop);
      let isPrivate: boolean;
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const f = valueDeclaration[0];
        const m = getValueOfDecl(valueDeclaration[1]);
        const member = checkerHir(self, f).members[m];
        isPrivate = (member.flags & FLAGS_PRIVATE) !== 0 || member.key.kind === PropKeyKind.Private;
      } else if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
        const f = valueDeclaration[0];
        const p = getValueOfDecl(valueDeclaration[1]);
        isPrivate = (checkerHir(self, f).params[p].flags & FLAGS_PRIVATE) !== 0;
      } else {
        isPrivate = false;
      }
      if (!isPrivate) return { kind: PropertyReadKind.NotPrivate };
      prop2 = [prop, mapper];
      continue;
    }
    if (!isSameProperty(self, first[0], first[1], prop, mapper)) return { kind: PropertyReadKind.NotPrivate };
  }
  if (prop2 === null) return { kind: PropertyReadKind.NotPrivate };
  const prop = prop2[0];
  const source = prop.source;
  if (source.kind !== PropSourceKind.Symbol) return { kind: PropertyReadKind.NotPrivate };
  const symbol = source.value;
  // A write-only access isn't a reference, unless the write calls a setter.
  if (
    at !== null &&
    checkerBound(self, file).isWriteOnlyAccess(checkerHir(self, file), at) &&
    (flagsOfProperty(self, symbol) & SYM_FLAGS_SET_ACCESSOR) === 0
  ) {
    return { kind: PropertyReadKind.OnlyWritten };
  }
  return { kind: PropertyReadKind.Private, value: symbol };
}

/**
 * `symbolReferenceLinks.Get(symbol).referenceKinds |= SymbolFlagsAll` for a property's symbol. The marks are on
 * the symbols the binder gave its declarations.
 */
function notePropertySymbol(self: Checker, u: Pinned<Unused>, symbol: Sym): void {
  const file = u.file;
  const declarations = declarationsOfProperty(self, symbol);
  for (const declaration of listDeref<[FileId, Decl]>(declarations)) {
    if (declaration[0] !== file) continue;
    const declaration2 = declaration[1];
    const own = u.bound.symbolOfDeclaration(declaration2);
    if (symbolIdIsSome(own)) u.referenced.room[own] |= ALL;
  }
}

/** True if `createUnionOrIntersectionProperty` treats the two as the same property: same declaration, same type. */
function isSameProperty(self: Checker, a: Pinned<Prop>, aMapper: MapperId, b: Pinned<Prop>, bMapper: MapperId): boolean {
  "use inline";
  if (!equalsPropSource(a.source, b.source)) return false;
  const a2 = typeOfProp(self, a, aMapper);
  const b2 = typeOfProp(self, b, bMapper);
  return a2 === b2;
}

/** `isSelfTypeAccess` for `e`: `obj.name`, or `obj[key]` where `of` is the type a property access uses for `obj`. */
function isSelfTypeAccess(self: Checker, file: FileId, e: ExprId, of: TypeId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = fileInCheckedKind(hir, e);
  let obj: u32;
  let isDot: boolean;
  if (kind.kind === ExprKindTag.Dot) {
    obj = kind.obj;
    isDot = true;
  } else if (kind.kind === ExprKindTag.Index) {
    obj = kind.obj;
    isDot = false;
  } else {
    return false;
  }
  if (isParenthesized(hir, obj)) return false;
  if (hir.exprs[obj].kind.kind === ExprKindTag.This) return true;
  // The symbol of `a` in `a.b` is compared with the symbol of its first identifier. For `a.c.b` the former is the
  // property `c`, which isn't the symbol of `a`.
  if (isDot) {
    if (hir.exprs[obj].kind.kind === ExprKindTag.Ident) return true;
    return false;
  }
  if (!isEntityNameExpression(hir, obj)) return false;
  const first = firstIdentifier(hir, obj);
  // For `a[k]` it's the symbol of the type of `a`: the class.
  const ofData = data(self, of);
  let class_: Sym;
  if (ofData.it.kind === TypeDataKind.Ref) class_ = ofData.it.target;
  else if (ofData.it.kind === TypeDataKind.Anon && ofData.it.origin.kind === OriginKind.ClassStatic) class_ = ofData.it.origin.value;
  else return false;
  const symbol = bound.symbolOfExpr(first);
  // The name of a declaration with an `export` modifier resolves to the local symbol, while the type has the
  // export symbol.
  const kind2 = hir.exprs[first].kind;
  const holds =
    kind2.kind === ExprKindTag.Ident &&
    symbolIdIsSome(symbol) &&
    self.files.sym(file, symbol).equals(class_) &&
    !bound.symbol(symbol).decls.some(item => item.kind === DeclKind.Class && (hir.classes[item.value].flags & FLAGS_EXPORT) !== 0);
  return holds;
}

/**
 * True if the property that `members` declare is the declared symbol in every type it's found in, i.e.
 * `instantiateSymbol` returns it unchanged.
 */
function isUninstantiated(self: Checker, file: FileId, members: Lasting<[FileId, MemberId][]>): boolean {
  // The static side's properties are the class's exports themselves.
  if (members.every(x => (checkerHir(self, x[0]).members[x[1]].flags & FLAGS_STATIC) >>> 0 === FLAGS_STATIC)) return true;
  // `isThisless`, in a class whose only type parameter to instantiate is `this`.
  if (members.length !== 1) return false;
  const of = members[0][0];
  const m = members[0][1];
  if (of !== file) return false;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const item = bound.memberOwner[m];
  if (item.kind !== MemberOwnerKind.Class) return false;
  const class_ = item.value;
  let thisless = isThisless(hir, m);
  if (thisless) {
    thisless = typeParamsInScope(self, file, bound.classScope[class_]).every(x => {
      return data(self, x).it.kind === TypeDataKind.ThisParam;
    });
  }
  return thisless;
}

/** A node whose JSDoc comments `checkSourceElementWorker` visits. */
class JSDocHost implements Value {
  constructor(
    /** `node.Loc` */
    readonly loc: TextRange,
    /** The position of its first token. */
    readonly start: u32,
    /** The scope from which the names in its comments are resolved. */
    readonly scope: ScopeId,
    /** `GetJSDocCommentRanges`: the comments on the previous token's line are its comments too. */
    readonly ownsTrailingComments: boolean,
  ) {}
}

/**
 * `withJSDoc`, `GetJSDocCommentRanges`: the JSDoc comments of `host` that the parser parses while it parses the file
 * (`EagerJSDoc`).
 */
function jsdocCommentRanges(text: Bytes, host: JSDocHost, isJs: boolean): Vec<[usize, usize]> {
  const pos = host.loc.pos;
  const trailing = pinned(getTrailingCommentRanges(text, pos));
  const leading = pinned(getLeadingCommentRanges(text, pos));
  // `jsdocScannerInfo`: every comment before the host's first token sets that token's flags.
  if (!isJs) {
    const all = trailing.all();
    const leadingAll = leading.all();
    let found: boolean = false;
    outer: {
      for (const item of all) {
        const comment = cut(text, item[0], item[1]);
        if (
          comment.length >= 4 &&
          comment[1] === ch("*") &&
          comment[2] === ch("*") &&
          comment[3] !== ch("/") &&
          hasSeeOrLinkTag(cut(text, item[0], item[1]))
        ) {
          found = true;
          break outer;
        }
      }
      for (const item of leadingAll) {
        const comment = cut(text, item[0], item[1]);
        if (
          comment.length >= 4 &&
          comment[1] === ch("*") &&
          comment[2] === ch("*") &&
          comment[3] !== ch("/") &&
          hasSeeOrLinkTag(cut(text, item[0], item[1]))
        ) {
          found = true;
          break outer;
        }
      }
    }
    if (!found) return new Vec<[usize, usize]>();
  }
  const ranges = host.ownsTrailingComments ? trailing : pinned(new Vec<[usize, usize]>());
  ranges.add(leading.all());
  ranges.retain(comment => {
    if (comment[1] > host.loc.end) return false;
    // `isJSDocLikeText`
    const comment2 = cut(text, comment[0], comment[1]);
    return comment2.length >= 4 && comment2[1] === ch("*") && comment2[2] === ch("*") && comment2[3] !== ch("/");
  });
  return ranges.moved();
}

/** `scanJSDocCommentForTags`: true if `comment` sets `TokenFlagsPrecedingJSDocWithSeeOrLink`. */
function hasSeeOrLinkTag(comment: Bytes): boolean {
  "use inline";
  for (;;) {
    const at = indexOfCharUsize(comment, ch("@"));
    if (at === null) break;
    comment = cut(comment, at + 1);
    if (hasJsdocTag(comment, HAS_SEE_OR_LINK_TAG_TABLE)) return true;
  }
  return false;
}

/** `hasJSDocTag` */
function hasJsdocTag(text: Bytes, tags: Lasting<Bytes[]>): boolean {
  return tags.some(x => {
    const rest = stripPrefixBytes(text, x);
    return (
      rest !== null &&
      (rest.length === 0 ||
        (rest.length > 0 && (rest[0] === 32 || rest[0] === 9 || rest[0] === 10 || rest[0] === 13 || rest[0] === 125 || rest[0] === 42)))
    );
  });
}

/** `isThisless` for a method or an accessor. */
export function isThisless(hir: Pinned<FileInInArena>, m: MemberId): boolean {
  const kind = hir.members[m].kind;
  if (!(kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter) || fnIdIsNone(hir.members[m].func))
    return false;
  // `isThislessVariableLikeDeclaration`
  const f = hir.fns[hir.members[m].func];
  let holds: boolean =
    typeNodeIdIsSome(f.ret) && isThislessType(hir, f.ret) && (typeNodeIdIsNone(f.thisTy_2(hir)) || isThislessType(hir, f.thisTy_2(hir)));
  if (holds) {
    const from = f.params.start;
    const end = (f.params.start + f.params.len) >>> 0;
    holds = allFrom(from, end, i => {
      const p = paramIdFrom(i);
      return typeNodeIdIsSome(hir.params[p].ty) ? isThislessType(hir, hir.params[p].ty) : exprIdIsNone(hir.params[p].default_);
    });
  }
  let holds2 = holds;
  if (holds2) {
    const from = f.typeParams.start;
    const end = (f.typeParams.start + f.typeParams.len) >>> 0;
    holds2 = allFrom(from, end, i => {
      const t = typeParamIdFrom(i);
      return typeNodeIdIsNone(hir.typeParams[t].constraint) || isThislessType(hir, hir.typeParams[t].constraint);
    });
  }
  return holds2;
}

/** `isThislessType` */
export function isThislessType(hir: Pinned<FileInInArena>, t: TypeNodeId): boolean {
  // A parenthesized type isn't inspected. Parentheses are only visible in the source text.
  const all = cowDeref_U8s(hir.text);
  const to = hir.types[t].pos;
  if (to <= all.length) {
    const before = cut(all, 0, to);
    if (endsWithText(trimAsciiEnd(before), "(")) return false;
  }
  const kind = hir.types[t].kind;
  switch (kind.kind) {
    case TypeNodeKindTag.Keyword: {
      const keyword = kind.value;
      return !(keyword === Keyword.This || keyword === Keyword.Intrinsic);
    }
    case TypeNodeKindTag.StringLit:
    case TypeNodeKindTag.NumberLit:
    case TypeNodeKindTag.BigIntLit:
    case TypeNodeKindTag.BoolLit:
      return true;
    case TypeNodeKindTag.Array: {
      const element = kind.value;
      return isThislessType(hir, element);
    }
    case TypeNodeKindTag.Ref: {
      const range = kind.args.range();
      const ids = hir.ids;
      const [from, to] = range;
      return allFrom(from, to, i => isThislessType(hir, typeNodeIdFrom(ids[i])));
    }
    default:
      return false;
  }
}

/**
 * `checkUnusedIdentifiers`. tsgo iterates the nodes that `registerForUnusedIdentifiersCheck` collected. Here
 * they're iterated by kind. A node is collected when it's checked, so one that's never checked isn't included,
 * wherever the declarations of its locals are.
 */
function checkUnusedIdentifiers(self: Checker, u: Pinned<Unused>): void {
  const { hir, bound } = u;
  const unchecked: Lasting<TextRange[]> = uncheckedJsdocTypes(self, u.file);
  const all = bound.scopes;
  for (let i = 0; i < all.length; i++) {
    const scope = all[i];
    const kind = scope.kind;
    let checksLocals: boolean;
    switch (kind.kind) {
      case ScopeKindTag.File:
        // `checkSourceFile`: `IsExternalOrCommonJSModule`
        checksLocals = (hir.hasModuleSyntax && !hir.isScriptForProject) || bound.commonjsIndicator !== null;
        break;
      case ScopeKindTag.Module: {
        const m = kind.value;
        // `checkModuleDeclaration`: `!IsGlobalScopeAugmentation(node)`
        const list = hir.modules;
        checksLocals =
          (list !== null ? list.all() : [])[m].name.kind !== ModuleNameKind.Global &&
          !u.isNeverChecked((hir.modules !== null ? hir.modules.all() : [])[m].namePos);
        break;
      }
      case ScopeKindTag.Block:
        checksLocals = u.isBlockScopeChecked(i >>> 0);
        break;
      case ScopeKindTag.Fn: {
        const f = kind.value;
        // Among overloads, only the implementation.
        checksLocals =
          hir.fns[f].body.kind !== FnBodyKind.None &&
          kindIsFunctionLikeDeclaration(hir.withKind(hir.node<FnId>(f, fnIdToNode))) &&
          !u.isNeverChecked(hir.fns[f].start);
        break;
      }
      default:
        checksLocals = false;
    }
    if (checksLocals) checkUnusedLocalsAndParameters(self, u, i >>> 0);
  }
  if (u.parameters) {
    const fns = hir.fns;
    for (let i = 0; i < fns.length; i++) {
      const f = fns[i];
      const owner = bound.fns[i].owner;
      if (owner.kind === FnOwnerKind.None) continue;
      const declaration: Decl =
        owner.kind === FnOwnerKind.Member ? { kind: DeclKind.Member, value: owner.value } : { kind: DeclKind.Fn, value: i >>> 0 };
      if (!rangeSetContain_BoxHirTextRanges(unchecked, f.start)) checkUnusedTypeParameters(self, u, declaration, f.typeParams);
    }
    for (let i = 0; i < hir.classes.length; i++) {
      const c = hir.classes[i];
      checkUnusedTypeParameters(self, u, { kind: DeclKind.Class, value: i >>> 0 }, c.typeParams);
    }
    const aliases = hir.aliases;
    for (let i = 0; i < aliases.length; i++) {
      const a = aliases[i];
      // `checkTypeAliasDeclaration` returns before `registerForUnusedIdentifiersCheck`.
      const isIntrinsic =
        typeNodeIdIsSome(a.ty) &&
        holdsFor(hir.types[a.ty].kind, kind => kind.kind === TypeNodeKindTag.Keyword && kind.value === Keyword.Intrinsic);
      if (!isIntrinsic) {
        const declaration: Decl = { kind: DeclKind.Alias, value: i >>> 0 };
        checkUnusedTypeParameters(self, u, declaration, a.typeParams);
      }
    }
    const interfaces = hir.interfaces;
    for (let i = 0; i < interfaces.length; i++) {
      const id = interfaces[i];
      const declaration: Decl = { kind: DeclKind.Interface, value: i >>> 0 };
      checkUnusedTypeParameters(self, u, declaration, id.typeParams);
    }
    // `checkUnusedInferTypeParameter`
    const types = hir.types;
    for (let i = 0; i < types.length; i++) {
      const t = types[i];
      const kind = t.kind;
      if (kind.kind === TypeNodeKindTag.Infer) {
        const param = kind.value;
        if (
          hir.typeParams[param].name !== empty &&
          !rangeSetContain_BoxHirTextRanges(unchecked, t.pos) &&
          !u.isNeverChecked(t.pos) &&
          u.isUnreferencedTypeParameter(param)
        ) {
          const at = spanOfToken(self, u.file, hir.typeParams[param].pos);
          const args: Arg = { kind: ArgKind.Atom, value: hir.typeParams[param].name };
          reportUnused(self, u, hir.node<TypeNodeId>(i >>> 0, typeNodeIdToNode), true, at, 6196, [args]);
        }
      }
    }
  }
  if (u.locals) checkUnusedClassMembers(self, u);
}

/** `reportUnused` */
function reportUnused(
  self: Checker,
  u: Pinned<Unused>,
  location: Node,
  isParameter: boolean,
  at: [FileId, u32, u32],
  code: u32,
  args: Lasting<Arg[]>,
): void {
  "use inline";
  const isError = isParameter ? u.parameters : u.locals;
  if (isError && !u.hir.isAmbient(location) && !u.hasSyntaxError(location)) errorAt(self, at, code, args).byAnotherNode = true;
}

/** `checkUnusedLocalsAndParameters` */
function checkUnusedLocalsAndParameters(self: Checker, u: Pinned<Unused>, scope: ScopeId): void {
  const { hir, bound, file } = u;
  const variableParents = pinned(new Vec<u32>());
  const importClauses = pinned(new Vec<[u32, u32, u32]>());
  const all = bound.table(bound.scopes[scope].locals);
  for (const [name, local] of all) {
    // A missing name is a syntax error inside its declaration, so `reportUnused` drops its diagnostic.
    if (name === empty || atomIsNone(name)) continue;
    const symbol = bound.symbol(local);
    const kinds = u.referenced.room[local];
    if (
      (symbol.flags & SYM_FLAGS_TYPE_PARAMETER) !== 0
        ? (symbol.flags & SYM_FLAGS_VARIABLE) === 0 || (kinds & VALUE) !== 0
        : kinds !== 0 || symbolIdIsSome(symbol.exportSymbol) || (symbol.flags & SYM_FLAGS_MODULE_EXPORTS) !== 0
    )
      continue;
    for (const decl of symbol.decls) {
      const declaration = hir.node<Decl>(decl, declToNode);
      const withKind = hir.withKind(declaration);
      matched: {
        arm: {
          switch (withKind) {
            case Kind.VariableDeclaration:
            case Kind.Parameter:
            case Kind.BindingElement: {
              const parent = hir.parent(hir.getRootDeclaration(declaration));
              if (!variableParents.all().includes(parent)) variableParents.push(parent);
              break matched;
            }
            case Kind.ImportClause:
            case Kind.ImportSpecifier:
            case Kind.NamespaceImport:
              if (!u.startsWithUnderscore(name)) {
                // `importClauseFromImported`
                const isClause = (n: Node): boolean => hir.withKind(n) === Kind.ImportClause;
                const clause = hir.findAncestor(declaration, isClause);
                importClauses.push([clause, declaration, local]);
              }
              break matched;
            case Kind.ModuleDeclaration:
              if (decl.kind === DeclKind.Module) {
                const m = decl.value;
                const list = hir.modules;
                const moduleName = (list !== null ? list.all() : [])[m].name;
                if (moduleName.kind !== ModuleNameKind.Ident) {
                  break matched;
                }
              }
              break arm;
            case Kind.FunctionDeclaration:
            case Kind.ClassDeclaration:
            case Kind.InterfaceDeclaration:
            case Kind.TypeAliasDeclaration:
            case Kind.JSTypeAliasDeclaration:
            case Kind.EnumDeclaration:
            case Kind.ImportEqualsDeclaration:
            case Kind.ExportSpecifier:
              break arm;
            default:
              break matched;
          }
          unreachable();
        }
        // `IsAmbientModule`
        reportUnusedLocal(self, u, declaration, name);
      }
    }
  }
  for (const parent of variableParents.all()) {
    const data = hir.data(parent);
    const list: NodeData =
      data.kind === NodeDataKind.Part && data.first === Part.DeclarationList ? hir.data(data.second) : { kind: NodeDataKind.None };
    done: {
      if (list.kind === NodeDataKind.Stmt) {
        const stmt = list.value;
        const kind = hir.stmts[stmt].kind;
        if (kind.kind === StmtKindTag.Var) {
          const decls = kind.value;
          // `reportUnusedVariables`
          let holds: boolean = decls.len > 1;
          if (holds) {
            const from = decls.start;
            const end = (decls.start + decls.len) >>> 0;
            holds = allFrom(from, end, i => u.isUnreferenced(hir.varDecls[varDeclIdFrom(i)].pat));
          }
          if (holds) {
            const start = startAfterModifiers(self, file, stmt);
            reportUnused(self, u, parent, false, [file, start, endOfVarDeclList(self, file, decls)], 6199, []);
          } else {
            const from = decls.start;
            const end = (decls.start + decls.len) >>> 0;
            for (let i = from; i < end; i++) {
              const d = varDeclIdFrom(i);
              reportUnusedVariableDeclaration(self, u, hir.node<VarDeclId>(d, varDeclIdToNode), hir.varDecls[d].pat);
            }
          }
          break done;
        }
      }
      const at = hir.functionOf(parent);
      if (at < hir.fns.length) {
        const function_ = hir.fns[at];
        // `reportUnusedParameters`, `reportUnusedVariableDeclarations`: not a parameter property, and not a
        // parameter named `this`.
        const from = function_.params.start;
        const end = (function_.params.start + function_.params.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = paramIdFrom(i);
          if (!hir.isParameterPropertyDeclaration(hir.node<ParamId>(p, paramIdToNode))) {
            const kind = hir.pats[hir.params[p].pat].kind;
            if (!(kind.kind === PatKindTag.Ident && kind.value === KNOWN_this))
              reportUnusedVariableDeclaration(self, u, hir.node<ParamId>(p, paramIdToNode), hir.params[p].pat);
          }
        }
      }
    }
  }
  // `reportUnusedImports`
  sharedSortUnstable_SemaNodeNodeAndSemaNodeNodeAndSymbolId(importClauses.all());
  for (const unuseds of chunkByList(importClauses.all(), (a, b) => a[0] === b[0])) {
    const clause = unuseds[0][0];
    const data = hir.data(nodeRow(clause));
    if (data.kind !== NodeDataKind.Stmt) continue;
    const stmt = data.value;
    const kind = hir.stmts[stmt].kind as StmtKind;
    if (kind.kind !== StmtKindTag.Import) continue;
    const import_ = kind.value;
    const import2 = hir.imports[import_];
    const declarationCount = bitOf(atomIsSome(import2.default_)) + bitOf(atomIsSome(import2.namespace)) + import2.named.len;
    const isWhole = declarationCount > 1 && declarationCount === unuseds.length;
    const start = hir.stmts[stmt].start;
    if (isWhole) {
      reportUnused(self, u, clause, false, [file, start, endOfStmt(self, file, stmt)], 6192, []);
    }
    for (const [, unused, id] of unuseds) {
      reportUnusedLocal(self, u, unused, hir.withText(hir.withName(unused)));
      self.unusedImports.push(new UnusedImport(new Sym(file, id), hir.start(hir.withName(unused)), isWhole ? start : null));
    }
  }
}

/** `reportUnusedLocal` */
function reportUnusedLocal(self: Checker, u: Pinned<Unused>, node: Node, name: SemaAtom): void {
  const hir = u.hir;
  // `IsTypeDeclaration`: the bindings of `import type` are type declarations. (Not those of `import { type T }`,
  // nor `* as ns`.)
  const withKind = hir.withKind(node);
  let isTypeDeclaration: boolean;
  switch (withKind) {
    case Kind.ClassDeclaration:
    case Kind.InterfaceDeclaration:
    case Kind.TypeAliasDeclaration:
    case Kind.JSTypeAliasDeclaration:
    case Kind.EnumDeclaration:
      isTypeDeclaration = true;
      break;
    case Kind.ImportClause:
    case Kind.ImportSpecifier: {
      const isStatement = (n: Node): boolean => {
        if (hir.data(n).kind === NodeDataKind.Stmt) return true;
        return false;
      };
      const data = hir.data(hir.findAncestor(node, isStatement));
      done: {
        if (data.kind === NodeDataKind.Stmt) {
          const s = data.value;
          const kind = hir.stmts[s].kind;
          if (kind.kind === StmtKindTag.Import && hir.imports[kind.value].typeOnly) {
            isTypeDeclaration = true;
            break done;
          }
        }
        isTypeDeclaration = false;
      }
      break;
    }
    case Kind.ExportSpecifier: {
      const data = hir.data(node);
      if (data.kind === NodeDataKind.ExportSpec && hir.exports[hir.exportSpecs[data.value].export_].typeOnly) isTypeDeclaration = true;
      else isTypeDeclaration = false;
      break;
    }
    default:
      isTypeDeclaration = false;
  }
  const at = spanOfToken(self, u.file, hir.start(hir.withName(node)));
  const code = isTypeDeclaration ? 6196 : 6133;
  reportUnused(self, u, node, false, at, code, [{ kind: ArgKind.Atom, value: name }]);
}

/**
 * `reportUnusedVariableDeclarations`, for one of them. `root` is the variable declaration or parameter whose name
 * is or contains `pat`, which is the node `reportUnusedVariable` walks up to.
 */
function reportUnusedVariableDeclaration(self: Checker, u: Pinned<Unused>, root: Node, pat: PatId): void {
  const { hir, file } = u;
  const isParameter = hir.withKind(root) === Kind.Parameter;
  const kind = hir.pats[pat].kind;
  let elements: Pinned<Vec<PatId>>;
  switch (kind.kind) {
    case PatKindTag.Missing:
      return;
    case PatKindTag.Ident: {
      const name = kind.value;
      if (u.isUnreferenced(pat)) {
        reportUnused(self, u, root, isParameter, spanOfToken(self, file, hir.pats[pat].pos), 6133, [{ kind: ArgKind.Atom, value: name }]);
      }
      return;
    }
    case PatKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      const all = pinned(new Vec<u32>());
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(hir.patProps[patPropIdFrom(i)].value);
      elements = all;
      break;
    }
    case PatKindTag.Array: {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      const all = pinned(new Vec<u32>());
      all.reserve(Math.max(end - from, 0));
      for (let i = from; i < end; i++) all.push(hir.patElems[patElemIdFrom(i)].pat);
      elements = all;
      break;
    }
  }
  // `reportUnusedBindingElements`
  if (elements.length > 1 && elements.all().every(x => u.isUnreferenced(x))) {
    reportUnused(self, u, root, isParameter, [file, hir.pats[pat].pos, endOfPat(self, file, pat)], 6198, []);
    return;
  }
  for (const e of elements.all()) reportUnusedVariableDeclaration(self, u, root, e);
}

/** `checkUnusedTypeParameters` for `declaration`, whose type parameters are `params`. */
function checkUnusedTypeParameters(self: Checker, u: Pinned<Unused>, declaration: Decl, params: Span<TypeParamId>): void {
  const { hir, file } = u;
  // `reportUnused` receives the declaration they belong to, which contains the syntax error of a missing name.
  const from = params.start;
  const end = (params.start + params.len) >>> 0;
  if (anyFrom(from, end, i => hir.typeParams[typeParamIdFrom(i)].name === empty)) return;
  // `allDeclarationsInSameSourceFile`
  if (params.isEmpty() || listDeref<[FileId, Decl]>(declarationsOfMember(self, file, declaration)).some(x => x[0] !== file)) return;
  const node = hir.node<Decl>(declaration, declToNode);
  if (u.isNeverChecked(hir.start(node))) return;
  if (params.len > 1) {
    const fromStart = params.start;
    const end = (params.start + params.len) >>> 0;
    if (allFrom(fromStart, end, i => u.isUnreferencedTypeParameter(typeParamIdFrom(i)))) {
      // `rangeOfTypeParameters`: starts at the `<`. A list synthesized from `@template` tags begins at the `@` of
      // the first tag (`gatherTypeParameters`), so the range starts one position before that.
      const first = hir.typeParams[params.at(0)].start;
      let open: u32 | null;
      if ((hir.typeParams[params.at(0)].flags & FLAGS_REPARSED) !== 0) {
        const all = cowDeref_U8s(hir.text);
        const before = first <= all.length ? cut(all, 0, first) : NOTHING;
        const lastIndex = lastIndexOf(before, letters("@template"));
        open = lastIndex !== null ? Math.max(lastIndex - 1, 0) >>> 0 : null;
      } else {
        open = startOfTokenBefore(cowDeref_U8s(hir.text), first, letters("<"));
      }
      const start = open ?? Math.max(first - 1, 0);
      const last = endOfTypeParam(self, file, params.at(params.len - 1));
      let close: usize = skipTrivia(cowDeref_U8s(hir.text), last);
      const all = cowDeref_U8s(hir.text);
      if (close < all.length && all[close] === ch(",")) close = skipTrivia(cowDeref_U8s(hir.text), close + 1);
      reportUnused(self, u, node, true, [file, start, ((close >>> 0) + 1) >>> 0], 6205, []);
      return;
    }
  }
  const fromStart = params.start;
  const end2 = (params.start + params.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = typeParamIdFrom(i);
    if (u.isUnreferencedTypeParameter(p)) {
      reportUnused(self, u, node, true, [file, hir.typeParams[p].start, endOfTypeParam(self, file, p)], 6196, [
        { kind: ArgKind.Atom, value: hir.typeParams[p].name },
      ]);
    }
  }
}

/** `checkUnusedClassMembers` */
function checkUnusedClassMembers(checker: Checker, u: Pinned<Unused>): void {
  const { hir, bound, file } = u;
  const all = hir.members;
  for (let i = 0; i < all.length; i++) {
    const member = all[i];
    const m = i >>> 0;
    if (bound.memberOwner[i].kind !== MemberOwnerKind.Class) continue;
    if (u.isNeverChecked(member.start)) continue;
    switch (member.kind) {
      case MemberKind.Property:
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter: {
        if (!((member.flags & FLAGS_PRIVATE) !== 0 || member.key.kind === PropKeyKind.Private)) continue;
        const symbol = symbolOfMember(checker, file, m);
        // Already reported on the getter. `member.Symbol()` is the binder's symbol.
        if (
          (member.kind as MemberKind) === MemberKind.Setter &&
          (bound.symbol(bound.memberSymbol[i]).flags & SYM_FLAGS_GET_ACCESSOR) >>> 0 === SYM_FLAGS_GET_ACCESSOR
        )
          continue;
        if (!u.isReferenced(bound.memberSymbol[i])) {
          const start = member.namePos;
          const end = endOfMemberName(checker, file, m);
          const all = cowDeref_U8s(hir.text);
          const name = start <= end && end <= all.length ? cut(all, start, end) : null;
          const name2: Arg = { kind: ArgKind.Bytes, value: name ?? NOTHING };
          reportUnused(checker, u, hir.node<MemberId>(m, memberIdToNode), false, [file, start, end], 6133, [name2]);
          checker.unusedPrivateMembers.push([symbol, start]);
        }
        break;
      }
      case MemberKind.Constructor: {
        const self = hir.fns[member.func].params;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i2 = from; i2 < end; i2++) {
          const p = paramIdFrom(i2);
          // Checks the parameter property. The parameter itself may be referenced even if the property
          // isn't.
          const property = bound.symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: p });
          if ((hir.params[p].flags & FLAGS_PRIVATE) !== 0 && !u.isReferenced(property)) {
            const pat = hir.params[p].pat;
            // `ast.SymbolName(parameter.Symbol())`: a pattern (1187) has no name, and its symbol is
            // `InternalSymbolNameMissing`.
            let at: [u32, u32, u32];
            const kind = hir.pats[pat].kind;
            let name: Arg;
            if (kind.kind === PatKindTag.Ident) {
              const name2 = kind.value;
              at = spanOfToken(checker, file, hir.pats[pat].pos);
              name = { kind: ArgKind.Atom, value: name2 };
            } else {
              at = [file, hir.pats[pat].pos, endOfPat(checker, file, pat)];
              name = { kind: ArgKind.Bytes, value: letters("\xfemissing") };
            }
            reportUnused(checker, u, hir.node<ParamId>(p, paramIdToNode), false, at, 6138, [name]);
            if (symbolIdIsSome(property)) {
              const symbol = checker.files.sym(file, property);
              checker.unusedPrivateMembers.push([symbol, at[1]]);
            }
          }
        }
        break;
      }
    }
  }
}
