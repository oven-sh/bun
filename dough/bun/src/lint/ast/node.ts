"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { oneOf } from "../../../rust/pointers.ts";
import { Vec, filled, pinned, searchBy, vecOf } from "../../../rust/vec.ts";
import { subarray, u64, wrapU64 } from "dough";
import { sortSliceUnstableByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { filled20U32 } from "../../common/members.ts";
import {
  Class,
  EnumMember,
  ExportSpec,
  Func as AstDeclFunc,
  ImportSpec,
  Member as AstDeclMember,
  Param as AstDeclParam,
  Prop,
  TypeParam as AstDeclTypeParam,
} from "./decl.ts";
import { Expr as AstExprExpr } from "./expr.ts";
import { type Hir, slice, span } from "./index.ts";
import { Pat, PatElem, PatProp } from "./pat.ts";
import { indexOfImportAttributes, isImportAttribute, isNestedNamespace } from "./reach.ts";
import { Case, Stmt as StmtStmt, StmtTag, VarDecl as AstStmtVarDecl } from "./stmt.ts";
import { ImportAttributes, TupleElem as AstTyTupleElem, TypeNode as AstTyTypeNode } from "./ty.ts";
import { type Node, NodeKind } from "./walk.ts";
import { File } from "../runner.ts";
import { Span as LintSpanSpan } from "../span.ts";
import type { FxHasher } from "../../model/rustc-hash.ts";
import { MemberOwnerKind, type Parent, ParentKind, PatParentKind } from "../../sema/bind/index.ts";
import {
  type CallId,
  EMPTY_ID_LIST,
  type ExprId,
  ExprKindTag,
  type ExprTag,
  type IdList,
  type ModuleId,
  PAT_ID_NONE,
  type ParamId,
  type PatId,
  type PropId,
  Span as HirSpan,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  exprIdCmp,
  exprIdIsSome,
  exprKindTag,
  fnIdIsNone,
  patIdCmp,
  stmtIdIsSome,
  typeNodeIdIsNone,
} from "../../sema/hir.ts";

export function astNodeNodeFrom<T extends FromFrom>(self: T): Node {
  "use inline";
  if (self instanceof AstExprExpr) return nodeFromExprExpr(self);
  if (self instanceof AstTyTypeNode) return nodeFromTyTypeNode(self);
  if (self instanceof StmtStmt) return nodeFromAstStmtStmt(self);
  if (self instanceof AstDeclParam) return nodeFromDeclParam(self);
  if (self instanceof Pat) return nodeFromPatPat(self);
  if (self instanceof File) return nodeFromAstFile(self);
  if (self instanceof Class) return nodeFromDeclClass(self);
  if (self instanceof EnumMember) return nodeFromDeclEnumMember(self);
  if (self instanceof AstDeclFunc) return nodeFromDeclFunc(self);
  if (self instanceof AstDeclMember) return nodeFromDeclMember(self);
  if (self instanceof Prop) return nodeFromDeclProp(self);
  if (self instanceof AstDeclTypeParam) return nodeFromDeclTypeParam(self);
  if (self instanceof PatElem) return nodeFromPatPatElem(self);
  if (self instanceof PatProp) return nodeFromPatPatProp(self);
  if (self instanceof AstStmtVarDecl) return nodeFromStmtVarDecl(self);
  if (self instanceof AstTyTupleElem) return nodeFromTyTupleElem(self);
  unreachable();
}

export type FromFrom =
  | AstExprExpr
  | AstTyTypeNode
  | StmtStmt
  | AstDeclParam
  | Pat
  | File
  | Class
  | EnumMember
  | AstDeclFunc
  | AstDeclMember
  | Prop
  | AstDeclTypeParam
  | PatElem
  | PatProp
  | AstStmtVarDecl
  | AstTyTupleElem;

export function nodeFromAstStmtStmt(it: StmtStmt): Node {
  return { kind: NodeKind.Stmt, value: it };
}

export function nodeFromDeclClass(it: Class): Node {
  return { kind: NodeKind.Class, value: it };
}

export function nodeFromDeclEnumMember(it: EnumMember): Node {
  return { kind: NodeKind.EnumMember, value: it };
}

export function nodeFromDeclExportSpec(it: ExportSpec): Node {
  return { kind: NodeKind.ExportSpec, value: it };
}

export function nodeFromDeclFunc(it: AstDeclFunc): Node {
  "use inline";
  return { kind: NodeKind.Func, value: it };
}

export function nodeFromDeclImportSpec(it: ImportSpec): Node {
  "use inline";
  return { kind: NodeKind.ImportSpec, value: it };
}

export function nodeFromDeclMember(it: AstDeclMember): Node {
  return { kind: NodeKind.Member, value: it };
}

export function nodeFromDeclParam(it: AstDeclParam): Node {
  return { kind: NodeKind.Param, value: it };
}

export function nodeFromDeclProp(it: Prop): Node {
  return { kind: NodeKind.Prop, value: it };
}

export function nodeFromDeclTypeParam(it: AstDeclTypeParam): Node {
  return { kind: NodeKind.TypeParam, value: it };
}

export function nodeFromExprExpr(it: AstExprExpr): Node {
  "use inline";
  return { kind: NodeKind.Expr, value: it };
}

export function nodeFromPatPat(it: Pat): Node {
  return { kind: NodeKind.Pat, value: it };
}

export function nodeFromPatPatElem(it: PatElem): Node {
  return { kind: NodeKind.PatElem, value: it };
}

export function nodeFromPatPatProp(it: PatProp): Node {
  "use inline";
  return { kind: NodeKind.PatProp, value: it };
}

export function nodeFromStmtCase(it: Case): Node {
  return { kind: NodeKind.Case, value: it };
}

export function nodeFromStmtVarDecl(it: AstStmtVarDecl): Node {
  "use inline";
  return { kind: NodeKind.VarDecl, value: it };
}

export function nodeFromTyTupleElem(it: AstTyTupleElem): Node {
  "use inline";
  return { kind: NodeKind.TupleElem, value: it };
}

export function nodeFromTyTypeNode(it: AstTyTypeNode): Node {
  return { kind: NodeKind.Type, value: it };
}

export function nodeFile(self: Node): File {
  switch (self.kind) {
    case NodeKind.File:
      return self.value;
    case NodeKind.Expr:
      return self.value.file;
    case NodeKind.Stmt:
      return self.value.file;
    case NodeKind.Type:
      return self.value.file;
    case NodeKind.Pat:
      return self.value.file;
    case NodeKind.PatProp:
      return self.value.file;
    case NodeKind.PatElem:
      return self.value.file;
    case NodeKind.Func:
      return self.value.file;
    case NodeKind.Param:
      return self.value.file;
    case NodeKind.TypeParam:
      return self.value.file;
    case NodeKind.Class:
      return self.value.file;
    case NodeKind.Member:
      return self.value.file;
    case NodeKind.Prop:
      return self.value.file;
    case NodeKind.VarDecl:
      return self.value.file;
    case NodeKind.Case:
      return self.value.file;
    case NodeKind.EnumMember:
      return self.value.file;
    case NodeKind.ImportSpec:
      return self.value.file;
    case NodeKind.ExportSpec:
      return self.value.file;
    case NodeKind.TupleElem:
      return self.value.file;
  }
}

/** From its first token to the end of its last. Excludes parentheses around an expression or a type. */
export function nodeSpan(self: Node): LintSpanSpan {
  switch (self.kind) {
    case NodeKind.File: {
      const file = self.value;
      return span(file);
    }
    case NodeKind.Expr:
      return self.value.span();
    case NodeKind.Stmt:
      return self.value.span();
    case NodeKind.Type:
      return self.value.span();
    case NodeKind.Pat:
      return self.value.span();
    case NodeKind.PatProp:
      return self.value.span();
    case NodeKind.PatElem:
      return self.value.span();
    case NodeKind.Func:
      return self.value.span();
    case NodeKind.Param:
      return self.value.span();
    case NodeKind.TypeParam:
      return self.value.span();
    case NodeKind.Class:
      return self.value.span();
    case NodeKind.Member:
      return self.value.span();
    case NodeKind.Prop:
      return self.value.span();
    case NodeKind.VarDecl:
      return self.value.span();
    case NodeKind.Case:
      return self.value.span();
    case NodeKind.EnumMember:
      return self.value.span();
    case NodeKind.ImportSpec:
      return self.value.span();
    case NodeKind.ExportSpec:
      return self.value.span();
    case NodeKind.TupleElem:
      return self.value.span();
  }
}

/** Which HIR vector it's in, and its index there. */
export function nodePacked(self: Node): Packed {
  switch (self.kind) {
    case NodeKind.File:
      return PACKED_FILE;
    case NodeKind.Expr:
      return new Packed(Tag.Expr, self.value.id);
    case NodeKind.Stmt:
      return new Packed(Tag.Stmt, self.value.id);
    case NodeKind.Type:
      return new Packed(Tag.Type, self.value.id);
    case NodeKind.Pat:
      return new Packed(Tag.Pat, self.value.id);
    case NodeKind.PatProp:
      return new Packed(Tag.PatProp, self.value.id);
    case NodeKind.PatElem:
      return new Packed(Tag.PatElem, self.value.id);
    case NodeKind.Func:
      return new Packed(Tag.Func, self.value.id);
    case NodeKind.Param:
      return new Packed(Tag.Param, self.value.id);
    case NodeKind.TypeParam:
      return new Packed(Tag.TypeParam, self.value.id);
    case NodeKind.Class:
      return new Packed(Tag.Class, self.value.id);
    case NodeKind.Member:
      return new Packed(Tag.Member, self.value.id);
    case NodeKind.Prop:
      return new Packed(Tag.Prop, self.value.id);
    case NodeKind.VarDecl:
      return new Packed(Tag.VarDecl, self.value.id);
    case NodeKind.Case:
      return new Packed(Tag.Case, self.value.id);
    case NodeKind.EnumMember:
      return new Packed(Tag.EnumMember, self.value.id);
    case NodeKind.ImportSpec:
      return new Packed(Tag.ImportSpec, self.value.id);
    case NodeKind.ExportSpec:
      return new Packed(Tag.ExportSpec, self.value.id);
    case NodeKind.TupleElem:
      return new Packed(Tag.TupleElem, self.value.id);
  }
}

function tagHash(self: Tag, state: Pinned<FxHasher>): void {
  state.writeU8(self);
}

export const enum Tag {
  File,
  Expr,
  Stmt,
  Type,
  Pat,
  PatProp,
  PatElem,
  Func,
  Param,
  TypeParam,
  Class,
  Member,
  Prop,
  VarDecl,
  Case,
  EnumMember,
  ImportSpec,
  ExportSpec,
  TupleElem,
}

/** The number of node kinds. */
const KINDS: usize = 19;

/** The `Node.index` of the first node of each kind, followed by `File.nodeCount`. */
function kindIndexOffsets(self: File): Lasting<u32[]> {
  if (self.lazy.kindIndexOffsets === null) {
    const offsets = filled20U32(0);
    let next: u32 = 1;
    offsets[1] = next;
    next = (next + AstExprExpr.countIn(self)) >>> 0;
    offsets[2] = next;
    next = (next + StmtStmt.countIn(self)) >>> 0;
    offsets[3] = next;
    next = (next + AstTyTypeNode.countIn(self)) >>> 0;
    offsets[4] = next;
    next = (next + Pat.countIn(self)) >>> 0;
    offsets[5] = next;
    next = (next + PatProp.countIn(self)) >>> 0;
    offsets[6] = next;
    next = (next + PatElem.countIn(self)) >>> 0;
    offsets[7] = next;
    next = (next + AstDeclFunc.countIn(self)) >>> 0;
    offsets[8] = next;
    next = (next + AstDeclParam.countIn(self)) >>> 0;
    offsets[9] = next;
    next = (next + AstDeclTypeParam.countIn(self)) >>> 0;
    offsets[10] = next;
    next = (next + Class.countIn(self)) >>> 0;
    offsets[11] = next;
    next = (next + AstDeclMember.countIn(self)) >>> 0;
    offsets[12] = next;
    next = (next + Prop.countIn(self)) >>> 0;
    offsets[13] = next;
    next = (next + AstStmtVarDecl.countIn(self)) >>> 0;
    offsets[14] = next;
    next = (next + Case.countIn(self)) >>> 0;
    offsets[15] = next;
    next = (next + EnumMember.countIn(self)) >>> 0;
    offsets[16] = next;
    next = (next + ImportSpec.countIn(self)) >>> 0;
    offsets[17] = next;
    next = (next + ExportSpec.countIn(self)) >>> 0;
    offsets[18] = next;
    next = (next + AstTyTupleElem.countIn(self)) >>> 0;
    offsets[KINDS] = next;
    self.lazy.kindIndexOffsets = offsets.slice();
  }
  return self.lazy.kindIndexOffsets;
}

/** The total number of nodes of all kinds. */
export function nodeCount(self: File): u32 {
  return kindIndexOffsets(self)[KINDS];
}

/**
 * A number below `File.nodeCount` that's unique within the file. Use it to index a per-node table or
 * bit set, like the file's own bit set of parenthesized expressions.
 */
export function nodeIndex(self: Node): u32 {
  "use inline";
  const packed2 = nodePacked(self);
  const { tag, id } = packed2;
  return (kindIndexOffsets(nodeFile(self))[tag] + id) >>> 0;
}

export function nodeFromAstFile(file: File): Node {
  return { kind: NodeKind.File, value: file };
}

/** A `Node` without the reference to the file. */
export class Packed implements Value {
  constructor(
    readonly tag: Tag,
    readonly id: u32,
  ) {}

  equals(packed: Packed): boolean {
    return this.tag === packed.tag && this.id === packed.id;
  }

  unpack(file: File): Node {
    switch (this.tag) {
      case Tag.File:
        return { kind: NodeKind.File, value: file };
      case Tag.Expr:
        return { kind: NodeKind.Expr, value: AstExprExpr.fromRaw(file, this.id) };
      case Tag.Stmt:
        return { kind: NodeKind.Stmt, value: StmtStmt.fromRaw(file, this.id) };
      case Tag.Type:
        return { kind: NodeKind.Type, value: AstTyTypeNode.fromRaw(file, this.id) };
      case Tag.Pat:
        return { kind: NodeKind.Pat, value: Pat.fromRaw(file, this.id) };
      case Tag.PatProp:
        return { kind: NodeKind.PatProp, value: PatProp.fromRaw(file, this.id) };
      case Tag.PatElem:
        return { kind: NodeKind.PatElem, value: PatElem.fromRaw(file, this.id) };
      case Tag.Func:
        return { kind: NodeKind.Func, value: AstDeclFunc.fromRaw(file, this.id) };
      case Tag.Param:
        return { kind: NodeKind.Param, value: AstDeclParam.fromRaw(file, this.id) };
      case Tag.TypeParam:
        return { kind: NodeKind.TypeParam, value: AstDeclTypeParam.fromRaw(file, this.id) };
      case Tag.Class:
        return { kind: NodeKind.Class, value: Class.fromRaw(file, this.id) };
      case Tag.Member:
        return { kind: NodeKind.Member, value: AstDeclMember.fromRaw(file, this.id) };
      case Tag.Prop:
        return { kind: NodeKind.Prop, value: Prop.fromRaw(file, this.id) };
      case Tag.VarDecl:
        return { kind: NodeKind.VarDecl, value: AstStmtVarDecl.fromRaw(file, this.id) };
      case Tag.Case:
        return { kind: NodeKind.Case, value: Case.fromRaw(file, this.id) };
      case Tag.EnumMember:
        return { kind: NodeKind.EnumMember, value: EnumMember.fromRaw(file, this.id) };
      case Tag.ImportSpec:
        return { kind: NodeKind.ImportSpec, value: ImportSpec.fromRaw(file, this.id) };
      case Tag.ExportSpec:
        return { kind: NodeKind.ExportSpec, value: ExportSpec.fromRaw(file, this.id) };
      default:
        return { kind: NodeKind.TupleElem, value: AstTyTupleElem.fromRaw(file, this.id) };
    }
  }

  hash(state: Pinned<FxHasher>): void {
    "use inline";
    tagHash(this.tag, state);
    state.writeU32(this.id);
  }
}

const PACKED_FILE: Packed = new Packed(Tag.File, 0);

export function nodeEq(self: Node, other: Node): boolean {
  "use inline";
  return nodePacked(self).equals(nodePacked(other));
}

export function nodeHash(self: Node, state: Pinned<FxHasher>): void {
  nodePacked(self).hash(state);
}

export function nodeSpannedSpan(self: Node): LintSpanSpan {
  return nodeSpan(self);
}

export function nodePackedNode(self: Node): Packed | null {
  return nodePacked(self);
}

/** The node's source text. */
export function nodeText(self: Node): Bytes {
  "use inline";
  return slice(nodeFile(self), nodeSpan(self));
}

/** The `Expr`, `Stmt`, `Member` or `Prop` that owns a function or a class. Any other node is returned as is. */
export function nodeOwnerOrSelf(self: Node): Node {
  "use inline";
  if (self.kind === NodeKind.Func) return self.value.owner();
  if (self.kind === NodeKind.Class) return self.value.owner();
  return self;
}

export function nodeAsExpr(self: Node): AstExprExpr | null {
  "use inline";
  if (self.kind === NodeKind.Expr) return self.value;
  return null;
}

export function nodeAsStmt(self: Node): StmtStmt | null {
  "use inline";
  if (self.kind === NodeKind.Stmt) return self.value;
  return null;
}

export function nodeAsType(self: Node): AstTyTypeNode | null {
  "use inline";
  if (self.kind === NodeKind.Type) return self.value;
  return null;
}

export function nodeAsFunc(self: Node): AstDeclFunc | null {
  "use inline";
  if (self.kind === NodeKind.Func) return self.value;
  return null;
}

/** Its direct parent. The file is its own parent. */
export function nodeParent(self: Node): Node {
  "use inline";
  if (self.kind === NodeKind.Expr) return self.value.parent();
  if (self.kind === NodeKind.Stmt) return self.value.parent();
  return nodeParentOfOtherNode(self);
}

/** The node for the binder's `parent`. */
export function nodeFromBinderParent(file: File, parent: Parent): Node {
  const { hir, bound } = file;
  switch (parent.kind) {
    case ParentKind.None:
    case ParentKind.File:
      return { kind: NodeKind.File, value: file };
    case ParentKind.Expr:
      return { kind: NodeKind.Expr, value: AstExprExpr.new(file, parent.value) };
    case ParentKind.Prop: {
      const p = parent.value;
      if (isImportAttribute(file, p)) return parents(file).ofImportAttribute(file, p);
      return { kind: NodeKind.Prop, value: Prop.new(file, parent.value) };
    }
    case ParentKind.Stmt: {
      const statement = StmtStmt.new(file, parent.value);
      return { kind: NodeKind.Stmt, value: statement.tag() === StmtTag.Expr ? (statement.wrappedIn() ?? statement) : statement };
    }
    case ParentKind.VarInit:
      return { kind: NodeKind.VarDecl, value: AstStmtVarDecl.new(file, parent.value) };
    case ParentKind.ParamDefault:
      return { kind: NodeKind.Param, value: AstDeclParam.new(file, parent.value) };
    case ParentKind.ParamDecorator:
      return { kind: NodeKind.Param, value: AstDeclParam.new(file, parent.value) };
    case ParentKind.PatPropDefault:
      return { kind: NodeKind.PatProp, value: PatProp.new(file, parent.value) };
    case ParentKind.PatKey:
      return { kind: NodeKind.PatProp, value: PatProp.new(file, parent.value) };
    case ParentKind.PatElemDefault:
      return { kind: NodeKind.PatElem, value: PatElem.new(file, parent.value) };
    case ParentKind.PropKey:
      return { kind: NodeKind.Prop, value: Prop.new(file, parent.value) };
    case ParentKind.MethodKey:
      return { kind: NodeKind.Prop, value: Prop.new(file, parent.value) };
    case ParentKind.MemberKey:
      return { kind: NodeKind.Member, value: AstDeclMember.new(file, parent.value) };
    case ParentKind.MemberInit:
      return { kind: NodeKind.Member, value: AstDeclMember.new(file, parent.value) };
    case ParentKind.MemberDecorator:
      return { kind: NodeKind.Member, value: AstDeclMember.new(file, parent.value) };
    case ParentKind.FnBody:
      return { kind: NodeKind.Func, value: AstDeclFunc.new(file, parent.value) };
    case ParentKind.EnumInit:
      return { kind: NodeKind.EnumMember, value: EnumMember.new(file, parent.value) };
    case ParentKind.Case:
      return { kind: NodeKind.Case, value: Case.new(file, parent.value) };
    case ParentKind.ClassExtends:
      return { kind: NodeKind.Class, value: Class.new(file, parent.value) };
    case ParentKind.ClassDecorator:
      return { kind: NodeKind.Class, value: Class.new(file, parent.value) };
    case ParentKind.Module: {
      let m: ModuleId = parent.value;
      for (;;) {
        if (m >= hir.modules.length) return { kind: NodeKind.File, value: file };
        const module = hir.modules[m];
        // Walk from the `C` of `namespace A.B.C` up to the `A`.
        const parentOfStmt = bound.parentOfStmt(module.stmt);
        if (parentOfStmt.kind === ParentKind.Module && isNestedNamespace(file, module.stmt)) m = parentOfStmt.value;
        else return { kind: NodeKind.Stmt, value: StmtStmt.new(file, module.stmt) };
      }
      break;
    }
  }
  unreachable();
}

export function nodeParentOfOtherNode(self: Node): Node {
  "use inline";
  if (nodeFile(self).hidesCasts) return nodeParentWithHiddenCasts(self);
  return nodeParentOfAny(self);
}

function nodeParentWithHiddenCasts(self: Node): Node {
  "use noinline";
  return nodeParentOfAny(self);
}

/** The rare cases live in separate functions, so that in a file without hidden casts this one makes no calls. */
function nodeParentOfAny(self: Node): Node {
  "use noinline";
  const file = nodeFile(self);
  const { hir, bound } = file;
  switch (self.kind) {
    case NodeKind.File:
      return self;
    case NodeKind.Expr:
      return self.value.parent();
    case NodeKind.Stmt:
      return self.value.parent();
    case NodeKind.Pat: {
      const at = self.value.id;
      const patParent = at < bound.patParent.length ? bound.patParent[at] : null;
      if (patParent !== null && patParent.kind === PatParentKind.Var) {
        return { kind: NodeKind.VarDecl, value: AstStmtVarDecl.new(file, patParent.value) };
      }
      if (patParent !== null && patParent.kind === PatParentKind.Param) {
        return { kind: NodeKind.Param, value: AstDeclParam.new(file, patParent.value) };
      }
      if (patParent !== null && patParent.kind === PatParentKind.Prop) {
        const prop = patParent.second;
        return { kind: NodeKind.PatProp, value: PatProp.new(file, prop) };
      }
      if (patParent !== null && patParent.kind === PatParentKind.Elem) {
        const elem = patParent.second;
        return { kind: NodeKind.PatElem, value: PatElem.new(file, elem) };
      }
      return nodeParentNotInBinder(self);
    }
    case NodeKind.PatProp: {
      const inner = self.value.value().id;
      const patParent = inner < bound.patParent.length ? bound.patParent[inner] : null;
      const node: Node =
        patParent !== null && (patParent.kind === PatParentKind.Prop || patParent.kind === PatParentKind.Elem)
          ? { kind: NodeKind.Pat, value: Pat.new(file, patParent.first) }
          : { kind: NodeKind.File, value: file };
      return node;
    }
    case NodeKind.PatElem: {
      const at = self.value.id;
      const inner = at < hir.patElems.length ? hir.patElems[at].pat : PAT_ID_NONE;
      const patParent = inner < bound.patParent.length ? bound.patParent[inner] : null;
      const node: Node =
        patParent !== null && (patParent.kind === PatParentKind.Prop || patParent.kind === PatParentKind.Elem)
          ? { kind: NodeKind.Pat, value: Pat.new(file, patParent.first) }
          : { kind: NodeKind.File, value: file };
      return node;
    }
    case NodeKind.Func:
      return self.value.owner();
    case NodeKind.Class:
      return self.value.owner();
    case NodeKind.Param: {
      const func = self.value.func();
      if (func !== null) return { kind: NodeKind.Func, value: func };
      return { kind: NodeKind.File, value: file };
    }
    case NodeKind.Member: {
      const at = self.value.id;
      const memberOwner = at < bound.memberOwner.length ? bound.memberOwner[at] : null;
      if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Class) {
        return { kind: NodeKind.Class, value: Class.new(file, memberOwner.value) };
      }
      if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.Interface) {
        const i = memberOwner.value;
        const s = i < hir.interfaces.length ? hir.interfaces[i].stmt : null;
        return s !== null && stmtIdIsSome(s) ? { kind: NodeKind.Stmt, value: StmtStmt.new(file, s) } : { kind: NodeKind.File, value: file };
      }
      if (memberOwner !== null && memberOwner.kind === MemberOwnerKind.TypeLiteral) {
        return { kind: NodeKind.Type, value: AstTyTypeNode.new(file, memberOwner.value) };
      }
      return { kind: NodeKind.File, value: file };
    }
    case NodeKind.Prop: {
      if (hir.importAttributes.length !== 0) return nodeParentNotInBinder(self);
      const at = self.value.id;
      if (at < bound.propOwner.length) {
        const owner = bound.propOwner[at];
        if (exprIdIsSome(owner)) return { kind: NodeKind.Expr, value: AstExprExpr.new(file, owner) };
      }
      return { kind: NodeKind.File, value: file };
    }
    case NodeKind.VarDecl: {
      const at = self.value.id;
      const s = at < bound.varStmt.length ? bound.varStmt[at] : null;
      return s !== null && stmtIdIsSome(s) ? { kind: NodeKind.Stmt, value: StmtStmt.new(file, s) } : { kind: NodeKind.File, value: file };
    }
    case NodeKind.Case: {
      const at = self.value.id;
      const s = at < bound.caseStmt.length ? bound.caseStmt[at] : null;
      return s !== null && stmtIdIsSome(s) ? { kind: NodeKind.Stmt, value: StmtStmt.new(file, s) } : { kind: NodeKind.File, value: file };
    }
    case NodeKind.EnumMember: {
      const at = self.value.id;
      const owner = at < bound.enumMemberOwner.length ? bound.enumMemberOwner[at] : null;
      const enum2 = owner !== null ? (owner < hir.enums.length ? hir.enums[owner] : null) : null;
      const s = enum2 !== null ? enum2.stmt : null;
      return s !== null && stmtIdIsSome(s) ? { kind: NodeKind.Stmt, value: StmtStmt.new(file, s) } : { kind: NodeKind.File, value: file };
    }
    case NodeKind.ImportSpec:
      return { kind: NodeKind.Stmt, value: self.value.import().stmt() };
    case NodeKind.ExportSpec:
      return { kind: NodeKind.Stmt, value: self.value.export().stmt() };
    case NodeKind.Type:
    case NodeKind.TypeParam:
    case NodeKind.TupleElem:
      return nodeParentNotInBinder(self);
  }
}

/**
 * The parents the binder doesn't record: of type syntax, of the `this` of a `this` parameter, and of a property in
 * a file with import attributes.
 */
function nodeParentNotInBinder(self: Node): Node {
  "use noinline";
  const file = nodeFile(self);
  switch (self.kind) {
    case NodeKind.Type: {
      const t = self.value;
      const all = parents(file).types;
      const at = t.id;
      const parent = at < all.length ? all[at] : null;
      return parent !== null ? parent.unpack(file) : { kind: NodeKind.File, value: file };
    }
    case NodeKind.TypeParam: {
      const p = self.value;
      const all = parents(file).typeParams;
      const at = p.id;
      const parent = at < all.length ? all[at] : null;
      return parent !== null ? parent.unpack(file) : { kind: NodeKind.File, value: file };
    }
    case NodeKind.TupleElem: {
      const e = self.value;
      const all = parents(file).tupleElems;
      const at = e.id;
      const parent = at < all.length ? all[at] : null;
      return parent !== null ? parent.unpack(file) : { kind: NodeKind.File, value: file };
    }
    case NodeKind.Pat: {
      const p = self.value;
      const param = parents(file).ofThis(p.id);
      if (param !== null) return { kind: NodeKind.Param, value: AstDeclParam.new(file, param) };
      return { kind: NodeKind.File, value: file };
    }
    case NodeKind.Prop: {
      const p = self.value;
      if (isImportAttribute(file, p.id)) return parents(file).ofImportAttribute(file, p.id);
      const at = self.value.id;
      if (at < file.bound.propOwner.length) {
        const owner = file.bound.propOwner[at];
        if (exprIdIsSome(owner)) return { kind: NodeKind.Expr, value: AstExprExpr.new(file, owner) };
      }
      return { kind: NodeKind.File, value: file };
    }
    default:
      return { kind: NodeKind.File, value: file };
  }
}

/** Its parent, grandparent and so on, ending with the file. */
export function nodeAncestors(self: Node): Ancestors {
  return new Ancestors(self);
}

/** The innermost function that contains it. A function doesn't contain itself. */
export function nodeEnclosingFunction(self: Node): AstDeclFunc | null {
  const iterator = pinned(nodeAncestors(self));
  let found: AstDeclFunc | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const func = nodeAsFunc(next);
    if (func !== null) {
      found = func;
      break;
    }
  }
  return found;
}

/** The innermost class that contains it. */
export function nodeEnclosingClass(self: Node): Class | null {
  const iterator = pinned(nodeAncestors(self));
  let found: Class | null = null;
  for (let it = iterator.next(); it !== null; it = iterator.next()) {
    const class2 = it.kind === NodeKind.Class ? it.value : null;
    if (class2 !== null) {
      found = class2;
      break;
    }
  }
  return found;
}

export class Ancestors implements Value {
  constructor(public at: Node | null) {}

  next(this: Pinned<Ancestors>): Node | null {
    const at = this.at;
    if (at === null) return null;
    if (at.kind === NodeKind.File) {
      this.at = null as Node | null;
      return null;
    }
    const parent = nodeParent(at);
    this.at = parent;
    return parent;
  }
}

/**
 * The parents the binder doesn't record, mainly those of type syntax. Built in one pass over the HIR's vectors the
 * first time a rule needs one.
 */
export class Parents implements Value {
  constructor(
    public types: Lasting<Packed[]>,
    readonly typeParams: Lasting<Packed[]>,
    readonly tupleElems: Lasting<Packed[]>,
    /** Each `a.b` of a `typeof a.b`, paired with the type. Sorted. */
    readonly typeQueryOperands: Lasting<[ExprId, TypeNodeId][]>,
    /** The `this` of each `this` parameter, paired with the parameter. Sorted. */
    readonly thisNames: Lasting<[PatId, ParamId][]>,
    /** The import, export or import type for each entry of `Hir.importAttributes`. */
    readonly importAttributes: Lasting<Packed[]>,
  ) {}

  ofTypeQueryOperand(this: Pinned<Parents>, e: ExprId): TypeNodeId | null {
    "use inline";
    const at = searchBy(this.typeQueryOperands, x => exprIdCmp(x[0], e));
    const result = at instanceof ThrownUsize ? null : at;
    return result !== null ? this.typeQueryOperands[result][1] : null;
  }

  /** True if the type `id` is inside an error type, which has no children. */
  isInError(this: Pinned<Parents>, hir: Pinned<Hir>, id: TypeNodeId): boolean {
    let at: TypeNodeId = id;
    for (;;) {
      if (!(at < this.types.length && this.types[at].tag === Tag.Type)) break;
      const id = this.types[at].id;
      at = id;
      const typeNodeKind = at < hir.types.length ? hir.types[at].kind : null;
      if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.JSDoc) return true;
    }
    return false;
  }

  ofThis(this: Pinned<Parents>, name: PatId): ParamId | null {
    "use inline";
    const at = searchBy(this.thisNames, x => patIdCmp(x[0], name));
    const result = at instanceof ThrownUsize ? null : at;
    return result !== null ? this.thisNames[result][1] : null;
  }

  /** The import, export or import type that the attribute `prop` belongs to. */
  ofImportAttribute(this: Pinned<Parents>, file: File, prop: PropId): Node {
    // Looked up by its `{ .. }` rather than its position, because an entry can follow a clause nested in the
    // previous entry.
    const object = prop < file.bound.propOwner.length ? file.bound.propOwner[prop] : null;
    const node = object !== null ? this.ofImportAttributes(file, object) : null;
    return node ?? { kind: NodeKind.File, value: file };
  }

  /** The import, export or import type whose attributes are the `{ .. }` expression `object`. */
  ofImportAttributes(this: Pinned<Parents>, file: File, object: ExprId): Node | null {
    "use inline";
    const index = indexOfImportAttributes(file, object);
    if (index === null) return null;
    if (index >= this.importAttributes.length) return null;
    const owner = this.importAttributes[index];
    return owner.unpack(file);
  }

  /**
   * The owner of each entry of `Hir.importAttributes`. Clauses can nest, so an owner claims only its own clause,
   * the one `importAttributes()` returns for it.
   */
  static ownersOfImportAttributes(hir: Pinned<Hir>): Lasting<Packed[]> {
    const owners = vecOf(filled(hir.importAttributes.length, PACKED_FILE)).all();
    if (owners.length === 0) return owners;
    const all = hir.types;
    for (let i = 0; i < all.length; i++) {
      const within = ImportAttributes.searchSpanOfType(hir, all[i]);
      if (within !== null) {
        const owner = new Packed(Tag.Type, i >>> 0);
        const it = ImportAttributes.indexWithin(hir, within);
        const it2 = it !== null ? (it < owners.length ? oneOf(owners, it) : null) : null;
        if (it2 !== null && it2[0].tag === Tag.File) it2[0] = owner;
      }
    }
    const stmts = hir.stmts;
    for (let i = 0; i < stmts.length; i++) {
      const it = stmts[i];
      const kind = it.kind;
      if (kind.kind === StmtKindTag.Import || kind.kind === StmtKindTag.ExportNamed || kind.kind === StmtKindTag.ExportStar) {
        const within = LintSpanSpan.new(it.start, it.loc.end);
        const owner = new Packed(Tag.Stmt, i >>> 0);
        const indexWithin = ImportAttributes.indexWithin(hir, within);
        const it2 = indexWithin !== null ? (indexWithin < owners.length ? oneOf(owners, indexWithin) : null) : null;
        if (it2 !== null && it2[0].tag === Tag.File) it2[0] = owner;
      }
    }
    // The first owner wins, because a type in a JSDoc comment is parsed once per node it annotates.
    return owners;
  }

  static new(file: File): Parents {
    const hir = file.hir;
    const types = vecOf(filled(hir.types.length, PACKED_FILE)).all();
    const typeParams = vecOf(filled(hir.typeParams.length, PACKED_FILE)).all();
    const tupleElems = vecOf(filled(hir.tupleElems.length, PACKED_FILE)).all();
    const typeQueryOperands = pinned(new Vec<[u32, u32]>());
    const all = hir.types;
    for (let i = 0; i < all.length; i++) {
      const ty = all[i];
      const parent: Packed = new Packed(Tag.Type, i >>> 0);
      const tyKind = ty.kind;
      {
        let args: IdList<TypeNodeId>;
        let types2: IdList<TypeNodeId>;
        arm2: {
          switch (tyKind.kind) {
            case TypeNodeKindTag.Heritage:
              args = tyKind.args;
              break;
            case TypeNodeKindTag.Ref:
              args = tyKind.args;
              break;
            case TypeNodeKindTag.Import:
              args = tyKind.args;
              break;
            case TypeNodeKindTag.Typeof: {
              const { args, expr } = tyKind;
              const [from, to]: [usize, usize] = args.range();
              const all: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
              for (const child of all) if (child < types.length) types[child] = parent;
              typeQueryOperands.push([expr, i >>> 0]);
              continue;
            }
            case TypeNodeKindTag.Template:
              types2 = tyKind.types;
              break arm2;
            case TypeNodeKindTag.Union:
              types2 = tyKind.value;
              break arm2;
            case TypeNodeKindTag.Intersection:
              types2 = tyKind.value;
              break arm2;
            case TypeNodeKindTag.Array: {
              const t = tyKind.value;
              if (t < types.length) types[t] = parent;
              continue;
            }
            case TypeNodeKindTag.Keyof: {
              const t = tyKind.value;
              if (t < types.length) types[t] = parent;
              continue;
            }
            case TypeNodeKindTag.Readonly: {
              const t = tyKind.value;
              if (t < types.length) types[t] = parent;
              continue;
            }
            case TypeNodeKindTag.Unique: {
              const t = tyKind.value;
              if (t < types.length) types[t] = parent;
              continue;
            }
            case TypeNodeKindTag.JSDoc: {
              const t = tyKind.ty;
              if (t < types.length) types[t] = parent;
              continue;
            }
            case TypeNodeKindTag.Predicate: {
              const ty = tyKind.ty;
              if (ty < types.length) types[ty] = parent;
              continue;
            }
            case TypeNodeKindTag.Tuple: {
              const elements = tyKind.value;
              const [from, to]: [usize, usize] = elements.range();
              if (from <= to && to <= tupleElems.length) {
                const slots = subarray(tupleElems, from, to);
                slots.fill(parent);
              }
              continue;
            }
            case TypeNodeKindTag.Cond: {
              const { check_, extends_, yes, no } = tyKind;
              for (const item of [check_, extends_, yes, no] as const) if (item < types.length) types[item] = parent;
              continue;
            }
            case TypeNodeKindTag.IndexedAccess: {
              const { obj, index } = tyKind;
              if (obj < types.length) types[obj] = parent;
              if (index < types.length) types[index] = parent;
              continue;
            }
            case TypeNodeKindTag.Infer: {
              const param = tyKind.value;
              const list = HirSpan.new<TypeParamId>(param, 1);
              const [from, to]: [usize, usize] = list.range();
              if (from <= to && to <= typeParams.length) {
                const slots = subarray(typeParams, from, to);
                slots.fill(parent);
              }
              continue;
            }
            case TypeNodeKindTag.Mapped: {
              const m = tyKind.value;
              if (m < hir.mapped.length) {
                const mapped = hir.mapped[m];
                const list = HirSpan.new<TypeParamId>(mapped.param, 1);
                const [from, to]: [usize, usize] = list.range();
                if (from <= to && to <= typeParams.length) {
                  const slots = subarray(typeParams, from, to);
                  slots.fill(parent);
                }
                const child = mapped.nameTy;
                if (child < types.length) types[child] = parent;
                const mappedChild = mapped.ty;
                if (mappedChild < types.length) types[mappedChild] = parent;
              }
              continue;
            }
            case TypeNodeKindTag.Error:
            case TypeNodeKindTag.Keyword:
            case TypeNodeKindTag.StringLit:
            case TypeNodeKindTag.NumberLit:
            case TypeNodeKindTag.BigIntLit:
            case TypeNodeKindTag.BoolLit:
            case TypeNodeKindTag.Fn:
            case TypeNodeKindTag.Object:
            case TypeNodeKindTag.UniqueSymbol:
              continue;
          }
          const [from, to]: [usize, usize] = args.range();
          const all: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
          for (const child of all) if (child < types.length) types[child] = parent;
          continue;
        }
        const [from, to]: [usize, usize] = types2.range();
        const all: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
        for (const child of all) if (child < types.length) types[child] = parent;
      }
    }
    const tupleElems2 = hir.tupleElems;
    for (let i = 0; i < tupleElems2.length; i++) {
      const element = tupleElems2[i];
      const child = element.ty;
      const parent = new Packed(Tag.TupleElem, i >>> 0);
      if (child < types.length) types[child] = parent;
      const elementChild = element.written;
      const parent2 = new Packed(Tag.TupleElem, i >>> 0);
      if (elementChild < types.length) types[elementChild] = parent2;
    }
    const typeParams2 = hir.typeParams;
    for (let i = 0; i < typeParams2.length; i++) {
      const param = typeParams2[i];
      const child = param.constraint;
      const parent = new Packed(Tag.TypeParam, i >>> 0);
      if (child < types.length) types[child] = parent;
      const paramChild = param.default_;
      const parent2 = new Packed(Tag.TypeParam, i >>> 0);
      if (paramChild < types.length) types[paramChild] = parent2;
    }
    const thisNames = pinned(new Vec<[u32, u32]>());
    const fns = hir.fns;
    for (let i = 0; i < fns.length; i++) {
      const func = fns[i];
      const child = func.ret;
      const parent = new Packed(Tag.Func, i >>> 0);
      if (child < types.length) types[child] = parent;
      const list = func.typeParams;
      const parent2 = new Packed(Tag.Func, i >>> 0);
      const [from, to]: [usize, usize] = list.range();
      if (from <= to && to <= typeParams.length) {
        const slots = subarray(typeParams, from, to);
        slots.fill(parent2);
      }
      const at = func.thisParam;
      if (at < hir.params.length) {
        const this_ = hir.params[at];
        thisNames.push([this_.pat, func.thisParam]);
      }
    }
    sortSliceUnstableByKey<[PatId, ParamId], PatId>(thisNames.all(), it => it[0], u32Cmp);
    const params = hir.params;
    for (let i = 0; i < params.length; i++) {
      const param = params[i];
      const child = param.ty;
      const parent = new Packed(Tag.Param, i >>> 0);
      if (child < types.length) types[child] = parent;
    }
    const varDecls = hir.varDecls;
    for (let i = 0; i < varDecls.length; i++) {
      const declaration = varDecls[i];
      const child = declaration.ty;
      const parent = new Packed(Tag.VarDecl, i >>> 0);
      if (child < types.length) types[child] = parent;
    }
    const members = hir.members;
    for (let i = 0; i < members.length; i++) {
      const member = members[i];
      if (fnIdIsNone(member.func)) {
        const child = member.ty;
        const parent = new Packed(Tag.Member, i >>> 0);
        if (child < types.length) types[child] = parent;
      }
    }
    for (let i = 0; i < hir.classes.length; i++) {
      const class_ = hir.classes[i];
      const parent: Packed = new Packed(Tag.Class, i >>> 0);
      const [from, to]: [usize, usize] = class_.typeParams.range();
      if (from <= to && to <= typeParams.length) {
        const slots = subarray(typeParams, from, to);
        slots.fill(parent);
      }
      const [from2, to2]: [usize, usize] = class_.extendsArgs.range();
      const all: Lasting<u32[]> = from2 <= to2 && to2 <= hir.ids.length ? subarray(hir.ids, from2, to2) : [];
      for (const child of all) if (child < types.length) types[child] = parent;
      const [from3, to3]: [usize, usize] = class_.implements_.range();
      const all2: Lasting<u32[]> = from3 <= to3 && to3 <= hir.ids.length ? subarray(hir.ids, from3, to3) : [];
      for (const child of all2) if (child < types.length) types[child] = parent;
      const [from4, to4]: [usize, usize] = class_.otherImplements.range();
      const all3: Lasting<u32[]> = from4 <= to4 && to4 <= hir.ids.length ? subarray(hir.ids, from4, to4) : [];
      for (const child of all3) if (child < types.length) types[child] = parent;
    }
    for (const interface_ of hir.interfaces) {
      const parent: Packed = new Packed(Tag.Stmt, interface_.stmt >>> 0);
      const [from, to]: [usize, usize] = interface_.typeParams.range();
      if (from <= to && to <= typeParams.length) {
        const slots = subarray(typeParams, from, to);
        slots.fill(parent);
      }
      const [from2, to2]: [usize, usize] = interface_.extends_.range();
      const all: Lasting<u32[]> = from2 <= to2 && to2 <= hir.ids.length ? subarray(hir.ids, from2, to2) : [];
      for (const child of all) if (child < types.length) types[child] = parent;
      const [from3, to3]: [usize, usize] = interface_.otherHeritage.range();
      const all2: Lasting<u32[]> = from3 <= to3 && to3 <= hir.ids.length ? subarray(hir.ids, from3, to3) : [];
      for (const child of all2) if (child < types.length) types[child] = parent;
    }
    for (const alias of hir.aliases) {
      const parent: Packed = new Packed(Tag.Stmt, alias.stmt >>> 0);
      const [from, to]: [usize, usize] = alias.typeParams.range();
      if (from <= to && to <= typeParams.length) {
        const slots = subarray(typeParams, from, to);
        slots.fill(parent);
      }
      const child = alias.ty;
      if (child < types.length) types[child] = parent;
    }
    // Few expressions contain a type and this loops over all of them, so the check that only needs the expression's
    // tag comes first.
    const exprs = hir.exprs;
    for (let i = 0; i < exprs.length; i++) {
      const e = exprs[i];
      if ((CAN_HAVE_TYPES & kind(exprKindTag(e.kind))) === 0n) continue;
      const kind2 = e.kind;
      let ty: u32;
      let typeArgs: IdList<TypeNodeId>;
      matched: {
        let c: CallId;
        switch (kind2.kind) {
          case ExprKindTag.As:
            ty = kind2.ty;
            typeArgs = EMPTY_ID_LIST;
            break matched;
          case ExprKindTag.Satisfies:
            ty = kind2.ty;
            typeArgs = EMPTY_ID_LIST;
            break matched;
          case ExprKindTag.Instantiation: {
            const typeArgs2 = kind2.typeArgs;
            ty = TYPE_NODE_ID_NONE;
            typeArgs = hir.listAt(typeArgs2);
            break matched;
          }
          case ExprKindTag.Call:
            c = kind2.value;
            break;
          case ExprKindTag.New:
            c = kind2.value;
            break;
          case ExprKindTag.TaggedTemplate:
            c = kind2.value;
            break;
          case ExprKindTag.Jsx: {
            const j = kind2.value;
            ty = TYPE_NODE_ID_NONE;
            typeArgs = j < hir.jsx.length ? hir.jsx[j].typeArgs : EMPTY_ID_LIST;
            break matched;
          }
          default:
            continue;
        }
        ty = TYPE_NODE_ID_NONE;
        typeArgs = c < hir.calls.length ? hir.listAt(hir.calls[c].typeArgs) : EMPTY_ID_LIST;
      }
      if (typeNodeIdIsNone(ty) && typeArgs.len === 0) continue;
      // An expression the parser abandoned can share its type arguments with a real node.
      if (file.bound.parentOfExpr(i >>> 0).kind === ParentKind.None) continue;
      const parent: Packed = new Packed(Tag.Expr, i >>> 0);
      if (ty < types.length) types[ty] = parent;
      const [from, to]: [usize, usize] = typeArgs.range();
      const all: Lasting<u32[]> = from <= to && to <= hir.ids.length ? subarray(hir.ids, from, to) : [];
      for (const child of all) if (child < types.length) types[child] = parent;
    }
    sortSliceUnstableByKey<[ExprId, TypeNodeId], ExprId>(typeQueryOperands.all(), it => it[0], u32Cmp);
    return new Parents(types, typeParams, tupleElems, typeQueryOperands.all(), thisNames.all(), Parents.ownersOfImportAttributes(hir));
  }
}

function kind(tag: ExprTag): u64 {
  return wrapU64(1n << u64(tag));
}

const CAN_HAVE_TYPES: u64 = 0x660302000n;

/** True if its parent's kind alone shows that the expression statement `id` isn't a [wrapper](Stmt::is_wrapper). */
export function isClearlyNotWrapper(self: File, id: StmtId): boolean {
  "use inline";
  const parentOfStmt = self.bound.parentOfStmt(id);
  if (parentOfStmt.kind !== ParentKind.Stmt) return true;
  const parent = parentOfStmt.value;
  const stmtKind = parent < self.hir.stmts.length ? self.hir.stmts[parent].kind : null;
  return !(
    stmtKind !== null &&
    (stmtKind.kind === StmtKindTag.For || stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf)
  );
}

export function parents(self: File): Pinned<Parents> {
  "use inline";
  return (self.lazy.parents ??= Parents.new(self));
}

/** True if the type `id` is inside an error type whose operand isn't a node, like `T?`. */
export function isInErrorType(self: File, id: TypeNodeId): boolean {
  if (self.lazy.hasErrorTypes === null) {
    const all = self.hir.types;
    self.lazy.hasErrorTypes = all.some(x => {
      return x.kind.kind === TypeNodeKindTag.JSDoc;
    });
  }
  return self.lazy.hasErrorTypes && parents(self).isInError(self.hir, id);
}
