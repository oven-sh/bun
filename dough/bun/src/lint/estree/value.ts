"use on demand";
"use among threads";
import { type Bytes, bytesNear } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { EnumMember, ExportSpec, ImportSpec, Member, Modifier, Param, Prop, TypeParam } from "../ast/decl.ts";
import { Expr, ExprKindTag, JsxChildKind, type JsxChildren } from "../ast/expr.ts";
import type { Iter, List } from "../ast/index.ts";
import {
  type FromFrom as NodeFromFrom,
  astNodeNodeFrom,
  nodeAsExpr,
  nodeFromDeclEnumMember,
  nodeFromDeclExportSpec,
  nodeFromDeclImportSpec,
  nodeFromDeclMember,
  nodeFromDeclProp,
  nodeFromDeclTypeParam,
  nodeFromPatPatProp,
  nodeFromStmtCase,
  nodeFromStmtVarDecl,
  nodeFromTyTypeNode,
} from "../ast/node.ts";
import { PatElem, PatProp } from "../ast/pat.ts";
import { Case, Stmt, StmtKindTag, VarDecl } from "../ast/stmt.ts";
import { TupleElem, TypeNode } from "../ast/ty.ts";
import type { Node } from "../ast/walk.ts";
import { PartKind, VNode } from "./vnode.ts";
import type { Fields } from "../js-plugin/ast.ts";
import { BinOp } from "../../sema/hir.ts";

function copyInner(inner: Inner): Inner {
  switch (inner.kind) {
    case InnerKind.Empty:
      return { kind: InnerKind.Empty };
    case InnerKind.One:
      return { kind: InnerKind.One, value: inner.value };
    case InnerKind.Exprs:
      return { kind: InnerKind.Exprs, value: inner.value.copy() };
    case InnerKind.Stmts:
      return { kind: InnerKind.Stmts, value: inner.value.copy() };
    case InnerKind.Types:
      return { kind: InnerKind.Types, value: inner.value.copy() };
    case InnerKind.Heritage:
      return { kind: InnerKind.Heritage, value: inner.value.copy() };
    case InnerKind.Props:
      return { kind: InnerKind.Props, value: inner.value.copy() };
    case InnerKind.Members:
      return { kind: InnerKind.Members, value: inner.value.copy() };
    case InnerKind.Params:
      return { kind: InnerKind.Params, first: inner.first, second: inner.second.copy() };
    case InnerKind.TypeParams:
      return { kind: InnerKind.TypeParams, value: inner.value.copy() };
    case InnerKind.VarDecls:
      return { kind: InnerKind.VarDecls, value: inner.value.copy() };
    case InnerKind.Cases:
      return { kind: InnerKind.Cases, value: inner.value.copy() };
    case InnerKind.EnumMembers:
      return { kind: InnerKind.EnumMembers, value: inner.value.copy() };
    case InnerKind.ExportSpecs:
      return { kind: InnerKind.ExportSpecs, value: inner.value.copy() };
    case InnerKind.TupleElems:
      return { kind: InnerKind.TupleElems, value: inner.value.copy() };
    case InnerKind.PatProps:
      return { kind: InnerKind.PatProps, value: inner.value.copy() };
    case InnerKind.PatElems:
      return { kind: InnerKind.PatElems, value: inner.value.copy() };
    case InnerKind.ImportSpecifiers:
      return { kind: InnerKind.ImportSpecifiers, first: inner.first, second: inner.second, third: inner.third.copy() };
    case InnerKind.Decorators:
      return { kind: InnerKind.Decorators, first: inner.first, second: inner.second.copy() };
    case InnerKind.Attributes:
      return { kind: InnerKind.Attributes, first: inner.first, second: inner.second.copy() };
    case InnerKind.Quasis:
      return { kind: InnerKind.Quasis, first: inner.first, second: inner.second, third: inner.third };
    case InnerKind.Sequence:
      return { kind: InnerKind.Sequence, innermostLeft: inner.innermostLeft, at: inner.at, outermost: inner.outermost };
    case InnerKind.JsxChildren:
      return { kind: InnerKind.JsxChildren, first: inner.first, second: inner.second.copy() };
  }
}

function withAtOfInner(inner: Inner, value: Expr | null): Inner {
  switch (inner.kind) {
    case InnerKind.Sequence:
      return { kind: InnerKind.Sequence, innermostLeft: inner.innermostLeft, at: value, outermost: inner.outermost };
    default:
      unreachable();
  }
}

function withFirstOfInner(inner: Inner, value: Param | null): Inner {
  switch (inner.kind) {
    case InnerKind.Params:
      return { kind: InnerKind.Params, first: value, second: inner.second };
    default:
      unreachable();
  }
}

function withInnermostLeftOfInner(inner: Inner, value: Expr | null): Inner {
  switch (inner.kind) {
    case InnerKind.Sequence:
      return { kind: InnerKind.Sequence, innermostLeft: value, at: inner.at, outermost: inner.outermost };
    default:
      unreachable();
  }
}

function withSecondOfInner(inner: Inner, value: u8): Inner {
  switch (inner.kind) {
    case InnerKind.ImportSpecifiers:
      return { kind: InnerKind.ImportSpecifiers, first: inner.first, second: value, third: inner.third };
    default:
      unreachable();
  }
}

function withSecondOfInner_2(inner: Inner, value: u32): Inner {
  switch (inner.kind) {
    case InnerKind.Quasis:
      return { kind: InnerKind.Quasis, first: inner.first, second: value, third: inner.third };
    default:
      unreachable();
  }
}

export function emitEmit<T extends Emit>(self: T, sink: Pinned<Fields>): void {
  "use inline";
  if (self === null) return sink.null();
  if (typeof self === "boolean") return boolEmit_AstFields(self, sink);
  if (typeof self === "string") return strEmit_AstFields(self, sink);
  if (self instanceof Uint8Array) return u8sEmit_AstFields(self, sink);
  if ("emit" in self) return self.emit(sink);
  return valueEmit(self, sink);
}

export type Emit = null | boolean | string | Bytes | { emit(sink: Pinned<Fields>): void } | LintValue;

export function valueOf<T extends Emit>(self: T): LintValue {
  "use inline";
  if (self === null) return { kind: ValueKind.Null };
  if (typeof self === "boolean") return valueFromBoolean(self);
  if (typeof self === "string") return valueFrom_145(self);
  if (self instanceof Uint8Array) return valueFromBytes(self);
  if (self instanceof VNode) return valueFromVNode(self);
  if (self instanceof Nodes) return valueFromValueNodes(self);
  if ("emit" in self) unreachable();
  return self;
}

function valueValueFrom<T extends FromFrom>(self: T): LintValue {
  "use inline";
  if (typeof self === "string") return valueFrom_145(self);
  if (self instanceof VNode) return valueFromVNode(self);
  unreachable();
}

type FromFrom = string | VNode;

/** The value of a field. */
export const enum ValueKind {
  /** The node has no such field, or the field is `undefined`. */
  Undefined,
  Null,
  Bool,
  Number,
  /** WTF-8: UTF-8 in which a lone surrogate is encoded like any other code point. */
  Str,
  /** The `value` of a regular expression literal: a `RegExp`. */
  Regex,
  /** The `value` of a `bigint` literal, in decimal. */
  BigInt,
  /** An object that isn't a node. */
  Object,
  Node,
  Nodes,
}
export type LintValue =
  | { readonly kind: ValueKind.Undefined }
  | { readonly kind: ValueKind.Null }
  | { readonly kind: ValueKind.Bool; readonly value: boolean }
  | { readonly kind: ValueKind.Number; readonly value: number }
  | { readonly kind: ValueKind.Str; readonly value: Bytes }
  | { readonly kind: ValueKind.Regex; readonly pattern: Bytes; readonly flags: Bytes }
  | { readonly kind: ValueKind.BigInt; readonly value: Bytes }
  | { readonly kind: ValueKind.Object; readonly value: ValueObject }
  | { readonly kind: ValueKind.Node; readonly value: VNode }
  | { readonly kind: ValueKind.Nodes; readonly value: Pinned<Nodes> };

function boolEmit_AstFields(self: boolean, sink: Pinned<Fields>): void {
  sink.bool(self);
}

function u8sEmit_AstFields(self: Bytes, sink: Pinned<Fields>): void {
  sink.str(self);
}

function strEmit_AstFields(self: string, sink: Pinned<Fields>): void {
  sink.str(bytesNear(self));
}

export function optionEmit<T_ extends Emit>(self: T_ | null, sink: Pinned<Fields>): void {
  "use inline";
  if (self !== null) {
    emitEmit(self, sink);
    return;
  }
  sink.null();
}

function valueEmit(self: LintValue, sink: Pinned<Fields>): void {
  switch (self.kind) {
    case ValueKind.Undefined:
      sink.undefined();
      return;
    case ValueKind.Null:
      sink.null();
      return;
    case ValueKind.Bool:
      sink.bool(self.value);
      return;
    case ValueKind.Number:
      sink.number(self.value);
      return;
    case ValueKind.Str:
      sink.str(self.value);
      return;
    case ValueKind.Node: {
      const node = self.value;
      sink.node(node);
      return;
    }
    case ValueKind.Nodes: {
      const nodes = pinned(self.value.copy());
      sink.nodes(nodes);
      return;
    }
    case ValueKind.Regex:
    case ValueKind.BigInt:
    case ValueKind.Object:
      sink.other(self);
      return;
  }
}

/** The objects in an ESTree that aren't nodes. */
export const enum ObjectKind {
  /** The `value` of a `TemplateElement` */
  Template,
  /** The `regex` of a `Literal` */
  Regex,
}
export type ValueObject =
  | { readonly kind: ObjectKind.Template; readonly cooked: Bytes | null; readonly raw: Bytes }
  | { readonly kind: ObjectKind.Regex; readonly pattern: Bytes; readonly flags: Bytes };

export function valueFromBoolean(value: boolean): LintValue {
  return { kind: ValueKind.Bool, value };
}

export function valueFromBytes(value: Bytes): LintValue {
  return { kind: ValueKind.Str, value };
}

export function valueFrom_145(value: string): LintValue {
  return { kind: ValueKind.Str, value: bytesNear(value) };
}

export function valueFromVNode(value: VNode): LintValue {
  return { kind: ValueKind.Node, value };
}

export function valueFromValueNodes(value: Pinned<Nodes>): LintValue {
  return { kind: ValueKind.Nodes, value: value.copy() };
}

export function valueFrom_164<T_ extends FromFrom>(value: T_ | null): LintValue {
  return value !== null ? valueValueFrom(value) : { kind: ValueKind.Null };
}

/** A list of nodes, in which a hole is `null`. It's its own iterator, and each copy iterates independently. */
export class Nodes implements Value {
  constructor(public value: Inner) {}

  copy(): Nodes {
    return new Nodes(copyInner(this.value));
  }

  moved(): Nodes {
    return new Nodes(copyInner(this.value));
  }

  become(this: Pinned<Nodes>, other: Nodes): void {
    this.value = copyInner(other.value);
  }

  emit(this: Pinned<Nodes>, sink: Pinned<Fields>): void {
    sink.nodes(this);
  }

  static cases(list: List<Case>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Cases, value: pinned(list.iter()) });
  }

  static enumMembers(list: List<EnumMember>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.EnumMembers, value: pinned(list.iter()) });
  }

  static exportSpecs(list: List<ExportSpec>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.ExportSpecs, value: pinned(list.iter()) });
  }

  static exprs(list: List<Expr>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Exprs, value: pinned(list.iter()) });
  }

  static heritage(list: List<TypeNode>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Heritage, value: pinned(list.iter()) });
  }

  static members(list: List<Member>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Members, value: pinned(list.iter()) });
  }

  static patElems(list: List<PatElem>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.PatElems, value: pinned(list.iter()) });
  }

  static patProps(list: List<PatProp>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.PatProps, value: pinned(list.iter()) });
  }

  static props(list: List<Prop>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Props, value: pinned(list.iter()) });
  }

  static stmts(list: List<Stmt>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Stmts, value: pinned(list.iter()) });
  }

  static tupleElems(list: List<TupleElem>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.TupleElems, value: pinned(list.iter()) });
  }

  static typeParams(list: List<TypeParam>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.TypeParams, value: pinned(list.iter()) });
  }

  static types(list: List<TypeNode>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Types, value: pinned(list.iter()) });
  }

  static varDecls(list: List<VarDecl>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.VarDecls, value: pinned(list.iter()) });
  }

  static EMPTY(): Pinned<Nodes> {
    return new Nodes({ kind: InnerKind.Empty });
  }

  static one(node: VNode): Nodes {
    return new Nodes({ kind: InnerKind.One, value: node });
  }

  static params(this_: Param | null, params: List<Param>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Params, first: this_, second: pinned(params.iter()) });
  }

  static importSpecifiers(statement: Stmt, named: List<ImportSpec>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.ImportSpecifiers, first: statement, second: 0, third: pinned(named.iter()) });
  }

  /** Returns the decorators among `modifiers`, which are `owner`'s modifiers. */
  static decoratorsNode(owner: Node, modifiers: List<Modifier>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Decorators, first: owner, second: pinned(modifiers.iter()) });
  }

  /** Returns the decorators among `modifiers`, which are `owner`'s modifiers. */
  static decorators<U extends NodeFromFrom>(owner: U, modifiers: List<Modifier>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Decorators, first: astNodeNodeFrom(owner), second: pinned(modifiers.iter()) });
  }

  static attributes(owner: Node, entries: List<Prop>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Attributes, first: owner, second: pinned(entries.iter()) });
  }

  static attributesTypeNode(owner: TypeNode, entries: List<Prop>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Attributes, first: nodeFromTyTypeNode(owner), second: pinned(entries.iter()) });
  }

  static quasisNode(owner: Node, count: usize): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Quasis, first: owner, second: 0, third: count >>> 0 });
  }

  static quasis<U extends NodeFromFrom>(owner: U, count: usize): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.Quasis, first: astNodeNodeFrom(owner), second: 0, third: count >>> 0 });
  }

  /** Returns the operands of the chain of comma operators that ends with `outermost`. */
  static sequence(outermost: Expr): Nodes {
    let innermost = outermost;
    let left: Expr;
    for (;;) {
      const kind = innermost.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
        const left2 = kind.left;
        const kind2 = left2.kind();
        if (kind2.kind === ExprKindTag.Binary && kind2.op === BinOp.Comma && !left2.isParenthesized()) {
          innermost = left2;
        } else {
          left = left2;
          break;
        }
      } else {
        return Nodes.EMPTY().moved();
      }
    }
    return new Nodes({ kind: InnerKind.Sequence, innermostLeft: left, at: innermost, outermost });
  }

  static jsxChildren(element: Expr, children: Pinned<JsxChildren>): Nodes {
    "use inline";
    return new Nodes({ kind: InnerKind.JsxChildren, first: element, second: children.copy() });
  }

  /** `length` */
  len(this: Pinned<Nodes>): usize {
    "use inline";
    const iterator = pinned(this.copy());
    let count = 0;
    while (iterator.next() !== undefined) count++;
    return count;
  }

  /** Returns the element at `i`. The outer `null` means `i` is out of range. */
  get(this: Pinned<Nodes>, i: usize): VNode | null | undefined {
    "use inline";
    const self = pinned(this.copy());
    let found: VNode | null | undefined = undefined;
    let count = 0;
    for (let next = self.next(); next !== undefined; next = self.next()) {
      if (!(count++ >= i)) continue;
      found = next;
      break;
    }
    return found;
  }

  /** `indexOf(node)` */
  indexOf(this: Pinned<Nodes>, node: VNode): usize | null {
    const self = pinned(this.copy());
    let found: usize | null = null;
    let count = 0;
    for (let next = self.next(); next !== undefined; next = self.next()) {
      if (next !== null && next.equals(node)) {
        found = count;
        break;
      }
      count++;
    }
    return found;
  }

  next(this: Pinned<Nodes>): VNode | null | undefined {
    const x = this.value;
    let x2: VNode | null;
    switch (x.kind) {
      case InnerKind.Empty:
        return undefined;
      case InnerKind.One: {
        const node = x.value;
        this.value = { kind: InnerKind.Empty } as Inner;
        x2 = node;
        break;
      }
      case InnerKind.Exprs: {
        const expr = x.value.next(Expr);
        if (expr === null) return undefined;
        x2 = VNode.fromExpr(expr);
        break;
      }
      case InnerKind.Stmts: {
        const stmt = x.value.next(Stmt);
        if (stmt === null) return undefined;
        x2 = VNode.fromStmt(stmt);
        break;
      }
      case InnerKind.Types: {
        const typeNode = x.value.next(TypeNode);
        if (typeNode === null) return undefined;
        x2 = VNode.fromType(typeNode);
        break;
      }
      case InnerKind.Heritage: {
        const typeNode = x.value.next(TypeNode);
        if (typeNode === null) return undefined;
        x2 = VNode.new(typeNode, { kind: PartKind.Heritage });
        break;
      }
      case InnerKind.Props: {
        const prop = x.value.next(Prop);
        if (prop === null) return undefined;
        x2 = VNode.newNode(nodeFromDeclProp(prop), { kind: PartKind.Main });
        break;
      }
      case InnerKind.Members: {
        const member = x.value.next(Member);
        if (member === null) return undefined;
        x2 = VNode.newNode(nodeFromDeclMember(member), { kind: PartKind.Main });
        break;
      }
      case InnerKind.Params: {
        let this_ = x.first;
        const list = x.second;
        const this_2 = this_;
        this_ = null;
        this.value = withFirstOfInner(this.value, this_);
        if (this_2 !== null) {
          x2 = VNode.fromParam(this_2);
        } else {
          const param = list.next(Param);
          if (param === null) return undefined;
          x2 = VNode.fromParam(param);
        }
        break;
      }
      case InnerKind.TypeParams: {
        const typeParam = x.value.next(TypeParam);
        if (typeParam === null) return undefined;
        x2 = VNode.newNode(nodeFromDeclTypeParam(typeParam), { kind: PartKind.Main });
        break;
      }
      case InnerKind.VarDecls: {
        const varDecl = x.value.next(VarDecl);
        if (varDecl === null) return undefined;
        x2 = VNode.newNode(nodeFromStmtVarDecl(varDecl), { kind: PartKind.Main });
        break;
      }
      case InnerKind.Cases: {
        const case2 = x.value.next(Case);
        if (case2 === null) return undefined;
        x2 = VNode.newNode(nodeFromStmtCase(case2), { kind: PartKind.Main });
        break;
      }
      case InnerKind.EnumMembers: {
        const enumMember = x.value.next(EnumMember);
        if (enumMember === null) return undefined;
        x2 = VNode.newNode(nodeFromDeclEnumMember(enumMember), { kind: PartKind.Main });
        break;
      }
      case InnerKind.ExportSpecs: {
        const exportSpec = x.value.next(ExportSpec);
        if (exportSpec === null) return undefined;
        x2 = VNode.newNode(nodeFromDeclExportSpec(exportSpec), { kind: PartKind.Main });
        break;
      }
      case InnerKind.TupleElems: {
        const tupleElem = x.value.next(TupleElem);
        if (tupleElem === null) return undefined;
        x2 = VNode.fromTupleElem(tupleElem);
        break;
      }
      case InnerKind.PatProps: {
        const patProp = x.value.next(PatProp);
        if (patProp === null) return undefined;
        x2 = VNode.newNode(nodeFromPatPatProp(patProp), { kind: PartKind.Main });
        break;
      }
      case InnerKind.PatElems: {
        const patElem = x.value.next(PatElem);
        if (patElem === null) return undefined;
        x2 = VNode.fromPatElem(patElem);
        break;
      }
      case InnerKind.ImportSpecifiers: {
        const statement = x.first;
        let stage: u8 = x.second;
        const named = x.third;
        outer: for (;;) {
          const kind = statement.kind();
          if (kind.kind !== StmtKindTag.Import) return undefined;
          const import_ = kind.value;
          stage = (stage + 1) & 255;
          this.value = withSecondOfInner(this.value, stage);
          switch (stage) {
            case 1:
              if (import_.default() !== null) {
                x2 = VNode.new(statement, { kind: PartKind.DefaultSpecifier });
                break outer;
              }
              break;
            case 2:
              if (import_.namespace() !== null) {
                x2 = VNode.new(statement, { kind: PartKind.NamespaceSpecifier });
                break outer;
              }
              break;
            default: {
              stage = 2;
              this.value = withSecondOfInner(this.value, stage);
              const importSpec = named.next(ImportSpec);
              if (importSpec === null) return undefined;
              x2 = VNode.newNode(nodeFromDeclImportSpec(importSpec), { kind: PartKind.Main });
              break outer;
            }
          }
        }
        break;
      }
      case InnerKind.Decorators: {
        const owner = x.first;
        const modifiers = x.second;
        let decorator: Modifier | null = null;
        for (let next = modifiers.next(Modifier); next !== null; next = modifiers.next(Modifier)) {
          if (next.decorator() !== null) {
            decorator = next;
            break;
          }
        }
        if (decorator === null) return undefined;
        x2 = VNode.newNode(owner, { kind: PartKind.Decorator, value: decorator.id });
        break;
      }
      case InnerKind.Attributes: {
        const owner = x.first;
        const entries = x.second;
        const prop = entries.next(Prop);
        if (prop === null) return undefined;
        x2 = VNode.newNode(owner, { kind: PartKind.Attribute, value: prop.id });
        break;
      }
      case InnerKind.Quasis: {
        const owner = x.first;
        let next: u32 = x.second;
        const count = x.third;
        if (next >= count) return undefined;
        next = (next + 1) >>> 0;
        this.value = withSecondOfInner_2(this.value, next);
        x2 = VNode.newNode(owner, { kind: PartKind.Quasi, value: (next - 1) >>> 0 });
        break;
      }
      case InnerKind.Sequence: {
        let innermostLeft = x.innermostLeft;
        let at = x.at;
        const outermost = x.outermost;
        const left = innermostLeft;
        innermostLeft = null;
        this.value = withInnermostLeftOfInner(this.value, innermostLeft);
        if (left !== null) return VNode.fromExpr(left);
        const operator = at;
        if (operator === null) return undefined;
        const next = operator.eq2(outermost) ? null : nodeAsExpr(operator.parent());
        at = next;
        this.value = withAtOfInner(this.value, at);
        const kind = operator.kind();
        if (kind.kind === ExprKindTag.Binary) x2 = VNode.fromExpr(kind.right);
        else return undefined;
        break;
      }
      case InnerKind.JsxChildren: {
        const element = x.first;
        const children = x.second;
        const jsxChild = children.next();
        if (jsxChild === null) return undefined;
        if (jsxChild.kind === JsxChildKind.Expr) {
          const child = jsxChild.value;
          x2 = VNode.fromExpr(child);
        } else {
          const span = jsxChild.value;
          x2 = VNode.new(element, { kind: PartKind.Whitespace, value: span.start });
        }
        break;
      }
    }
    return x2;
  }
}

const enum InnerKind {
  Empty,
  One,
  Exprs,
  Stmts,
  Types,
  Heritage,
  Props,
  Members,
  Params,
  TypeParams,
  VarDecls,
  Cases,
  EnumMembers,
  ExportSpecs,
  TupleElems,
  PatProps,
  PatElems,
  /** The default import, the namespace import, then the named imports. The number tracks which comes next. */
  ImportSpecifiers,
  Decorators,
  /** The entries of `with { .. }` in a statement or a type. */
  Attributes,
  /** A node's `TemplateElement`s, from a start index up to an end index. */
  Quasis,
  /**
   * The operands of nested comma operators: first the innermost operator's left operand, then each operator's right
   * operand, from the innermost to the outermost.
   */
  Sequence,
  JsxChildren,
}
type Inner =
  | { readonly kind: InnerKind.Empty }
  | { readonly kind: InnerKind.One; readonly value: VNode }
  | { readonly kind: InnerKind.Exprs; readonly value: Pinned<Iter<Expr>> }
  | { readonly kind: InnerKind.Stmts; readonly value: Pinned<Iter<Stmt>> }
  | { readonly kind: InnerKind.Types; readonly value: Pinned<Iter<TypeNode>> }
  | { readonly kind: InnerKind.Heritage; readonly value: Pinned<Iter<TypeNode>> }
  | { readonly kind: InnerKind.Props; readonly value: Pinned<Iter<Prop>> }
  | { readonly kind: InnerKind.Members; readonly value: Pinned<Iter<Member>> }
  | { readonly kind: InnerKind.Params; readonly first: Param | null; readonly second: Pinned<Iter<Param>> }
  | { readonly kind: InnerKind.TypeParams; readonly value: Pinned<Iter<TypeParam>> }
  | { readonly kind: InnerKind.VarDecls; readonly value: Pinned<Iter<VarDecl>> }
  | { readonly kind: InnerKind.Cases; readonly value: Pinned<Iter<Case>> }
  | { readonly kind: InnerKind.EnumMembers; readonly value: Pinned<Iter<EnumMember>> }
  | { readonly kind: InnerKind.ExportSpecs; readonly value: Pinned<Iter<ExportSpec>> }
  | { readonly kind: InnerKind.TupleElems; readonly value: Pinned<Iter<TupleElem>> }
  | { readonly kind: InnerKind.PatProps; readonly value: Pinned<Iter<PatProp>> }
  | { readonly kind: InnerKind.PatElems; readonly value: Pinned<Iter<PatElem>> }
  | { readonly kind: InnerKind.ImportSpecifiers; readonly first: Stmt; readonly second: u8; readonly third: Pinned<Iter<ImportSpec>> }
  | { readonly kind: InnerKind.Decorators; readonly first: Node; readonly second: Pinned<Iter<Modifier>> }
  | { readonly kind: InnerKind.Attributes; readonly first: Node; readonly second: Pinned<Iter<Prop>> }
  | { readonly kind: InnerKind.Quasis; readonly first: Node; readonly second: u32; readonly third: u32 }
  | { readonly kind: InnerKind.Sequence; readonly innermostLeft: Expr | null; readonly at: Expr | null; readonly outermost: Expr }
  | { readonly kind: InnerKind.JsxChildren; readonly first: Expr; readonly second: Pinned<JsxChildren> };
