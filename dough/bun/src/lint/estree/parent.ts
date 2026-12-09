"use on demand";
"use among threads";
import { Vec, partitionPoint, pinned, reversePart } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { type Func, Modifier, type Param, Prop, type TypeParam } from "../ast/decl.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import type { List } from "../ast/index.ts";
import { nodeAsType, nodeEq } from "../ast/node.ts";
import { type Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type ImportAttributes, TypeKindTag, type TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { type NodeType, nodeTypeFields } from "./schema.ts";
import { ValueKind } from "./value.ts";
import { PartKind, VNode } from "./vnode.ts";
import { BinOp, type ExprId, FnKind } from "../../sema/hir.ts";

/** Returns the node that has `func`'s parameters, type parameters and return type as fields. */
export function functionNode(func: Func): VNode {
  const owner = func.owner();
  const kind = func.kind();
  if (
    owner.kind === NodeKind.Member &&
    (kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter || kind === FnKind.Constructor)
  ) {
    const member = owner.value;
    if (!member.isSignature()) return VNode.new(func, { kind: PartKind.Main });
  }
  if (owner.kind === NodeKind.Member || owner.kind === NodeKind.Type) return VNode.newNode(owner, { kind: PartKind.Main });
  return VNode.new(func, { kind: PartKind.Main });
}

/** Returns the `Decorator` whose expression is `e`, among `owner`'s modifiers. */
function decorator(owner: Node, modifiers: List<Modifier>, e: Expr): VNode | null {
  const found = modifiers.find(Modifier, modifier => modifier.decorator()?.eq2(e) === true);
  if (found === null) return null;
  return VNode.newNode(owner, { kind: PartKind.Decorator, value: found.id });
}

/** Returns the mapped type that has `param` as its `K in T`. */
export function mappedType(param: TypeParam): TypeNode | null {
  const ty = nodeAsType(param.parent());
  const typeNode = ty !== null ? (ty.kind().kind === TypeKindTag.Mapped ? ty : null) : null;
  return typeNode;
}

/** Returns the `TSImportType` of the import type `ty`. */
export function importType(ty: TypeNode): VNode {
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Import && kind.isTypeof) return VNode.new(ty, { kind: PartKind.ImportType });
  return VNode.new(ty, { kind: PartKind.Main });
}

/** Returns the parent of `statement`, including any `export` in front of it. */
export function aboveStmt(statement: Stmt): VNode {
  const parent = statement.parent();
  if (parent.kind === NodeKind.Stmt) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    if (kind.kind === StmtKindTag.Module) return VNode.new(parent2, { kind: PartKind.Body });
    if (kind.kind === StmtKindTag.Try) {
      const handler = kind.handler;
      if (handler !== null && handler.eq(statement)) return VNode.new(parent2, { kind: PartKind.Catch });
    }
    return VNode.new(parent2, { kind: PartKind.Main });
  }
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    const kind = func.kind();
    const owner = func.owner();
    if (kind === FnKind.StaticBlock) return VNode.newNode(owner, { kind: PartKind.Main });
    return VNode.new(func, { kind: PartKind.Body });
  }
  return VNode.newNode(parent, { kind: PartKind.Main });
}

/** Returns the parent of `statement`'s main node. */
export function aboveMainOfStmt(statement: Stmt): VNode {
  "use inline";
  if (VNode.isExportedDeclaration(statement)) return VNode.new(statement, { kind: PartKind.Export });
  return aboveStmt(statement);
}

/** Returns the parent of the expression `e`, including every wrapper node that ESTree puts around it. */
export function aboveExpr(e: Expr): VNode | null {
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.File:
      return null;
    case NodeKind.Expr: {
      let above = parent.value;
      const kind = above.kind();
      switch (kind.kind) {
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            // Go up to the outermost comma operator.
            while (!above.isParenthesized()) {
              const parent = above.parent();
              if (parent.kind !== NodeKind.Expr) break;
              const next = parent.value;
              const kind = next.kind();
              if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && kind.left.eq2(above))) break;
              above = next;
            }
            return VNode.new(above, { kind: PartKind.Main });
          }
          break;
        case ExprKindTag.Jsx: {
          const jsx = kind.value;
          if (jsx.tag()?.eq2(e) === true) return VNode.new(above, { kind: PartKind.Opening });
          const jsx2 = kind.value;
          if (jsx2.closeTag()?.eq2(e) === true) return VNode.new(above, { kind: PartKind.Closing });
          break;
        }
        case ExprKindTag.Spread:
          if (above.jsxContainerSpan() !== null) return VNode.new(above, { kind: PartKind.Container });
          break;
        case ExprKindTag.NonNull: {
          const self = above;
          const all = self.file.hir.nonNullEnds;
          const x = all.length === 0;
          let ends: Lasting<[ExprId, u32][]>;
          if (x) {
            ends = all;
          } else {
            const first = partitionPoint(all, 0, all.length, it => it[0] < self.id);
            const count = partitionPoint(all, first, all.length, it => it[0] === self.id);
            ends = subarray(all, first, first + count);
          }
          const start = self.span().start;
          const self2 = above;
          const nonNullEnds = self2.file.hir.nonNullEnds;
          const nonNullEndsX = nonNullEnds.length === 0;
          let ends2: Lasting<[ExprId, u32][]>;
          if (nonNullEndsX) {
            ends2 = nonNullEnds;
          } else {
            const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < self2.id);
            const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === self2.id);
            ends2 = subarray(nonNullEnds, first, first + count);
          }
          const start2 = self2.span().start;
          if (ends2.length > 0) return VNode.new(above, { kind: PartKind.NonNull, value: 0 });
          break;
        }
      }
      return VNode.new(above, { kind: PartKind.Main });
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const f = (owner: Node, attributes: ImportAttributes | null): VNode | null => {
        if (attributes === null) return null;
        const found = attributes.entries().find(Prop, entry => entry.value()?.eq2(e) === true);
        if (found === null) return null;
        return VNode.newNode(owner, { kind: PartKind.Attribute, value: found.id });
      };
      return f(parent, statement.importAttributes()) ?? VNode.new(statement, { kind: PartKind.Main });
    }
    case NodeKind.Type: {
      const ty = parent.value;
      const kind = ty.kind();
      if (kind.kind === TypeKindTag.Import) {
        const f = (owner: Node, attributes: ImportAttributes | null): VNode | null => {
          if (attributes === null) return null;
          const found = attributes.entries().find(Prop, entry => entry.value()?.eq2(e) === true);
          if (found === null) return null;
          return VNode.newNode(owner, { kind: PartKind.Attribute, value: found.id });
        };
        const parentF = f(parent, ty.importAttributes());
        if (parentF === null) return null;
        return parentF;
      }
      if (kind.kind === TypeKindTag.Heritage) return VNode.new(ty, { kind: PartKind.Heritage });
      return VNode.new(ty, { kind: PartKind.Main });
    }
    case NodeKind.Param: {
      const param = parent.value;
      if (param.default()?.eq2(e) === true) return VNode.new(param, { kind: PartKind.Inner });
      const parentParam = parent.value;
      const decorator2 = decorator(parent, parentParam.modifiers(), e);
      if (decorator2 === null) return null;
      return decorator2;
    }
    case NodeKind.Member: {
      const member = parent.value;
      return decorator(parent, member.modifiers(), e) ?? VNode.new(member, { kind: PartKind.Main });
    }
    case NodeKind.Class: {
      const class_ = parent.value;
      return decorator(parent, class_.modifiers(), e) ?? VNode.new(class_, { kind: PartKind.Main });
    }
    case NodeKind.PatProp: {
      const prop = parent.value;
      if (prop.default()?.eq2(e) === true) return VNode.new(prop, { kind: PartKind.Value });
      break;
    }
  }
  return VNode.newNode(parent, { kind: PartKind.Main });
}

/** Returns the parent of `e`'s main node. */
export function aboveMainOfExpr(e: Expr): VNode | null {
  if (e.isChainRoot()) return VNode.new(e, { kind: PartKind.Chain });
  return aboveChain(e);
}

export function aboveChain(e: Expr): VNode | null {
  "use inline";
  if (e.jsxContainerSpan() !== null) return VNode.new(e, { kind: PartKind.Container });
  return aboveExpr(e);
}

/** Returns the parent of `param`'s outermost node. */
export function aboveParam(param: Param): VNode | null {
  const func = param.func();
  return func !== null ? functionNode(func) : null;
}

/** Returns the parent of the type `ty` itself, not counting a `TSTypeAnnotation`. */
export function aboveType(ty: TypeNode): VNode | null {
  const parent = ty.parent();
  switch (parent.kind) {
    case NodeKind.File:
      return null;
    case NodeKind.Type: {
      const above = parent.value;
      const kind = above.kind();
      if (
        kind.kind === TypeKindTag.Ref ||
        kind.kind === TypeKindTag.Heritage ||
        kind.kind === TypeKindTag.Typeof ||
        kind.kind === TypeKindTag.Import
      ) {
        return VNode.new(above, { kind: PartKind.TypeArgs });
      }
      return VNode.new(above, { kind: PartKind.Main });
    }
    case NodeKind.Expr: {
      const above = parent.value;
      const kind = above.kind();
      if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) return VNode.new(above, { kind: PartKind.Main });
      return VNode.new(above, { kind: PartKind.TypeArgs });
    }
    case NodeKind.Class:
      return VNode.newNode(parent, { kind: PartKind.TypeArgs });
    case NodeKind.TypeParam: {
      const param = parent.value;
      const mapped = mappedType(param);
      if (mapped !== null) return VNode.new(mapped, { kind: PartKind.Main });
      return VNode.new(param, { kind: PartKind.Main });
    }
    case NodeKind.TupleElem: {
      const element = parent.value;
      if (element.getName() !== null) return VNode.new(element, { kind: PartKind.Named });
      if (element.isOptional()) return VNode.new(element, { kind: PartKind.Optional });
      if (element.isRest()) return VNode.new(element, { kind: PartKind.Rest });
      return VNode.newNode(element.parent(), { kind: PartKind.Main });
    }
    default:
      return VNode.newNode(parent, { kind: PartKind.Main });
  }
}

export function descend(v: VNode, visit: (a: VNode, b: NodeType) => void): void {
  const pending = pinned(new Vec<VNode>(192));
  pending.push(v);
  // A stack: the next node to visit is the last. No recursion, because the parts of `A.B.C..`, which is one
  // node, nest as deep as the name is long.
  while (pending.length > 0) {
    const v = pending.pop();
    const nodeType = v.nodeType();
    visit(v, nodeType);
    const first = pending.length;
    for (const entry of nodeTypeFields(nodeType)) {
      if (!entry.isChild) break;
      if (!entry.isPart) continue;
      if (!entry.isIn(v.dialect())) continue;
      const value = entry.get(v);
      if (value.kind === ValueKind.Node && nodeEq(value.value.base, v.base)) {
        const child = value.value;
        pending.push(child);
      } else if (value.kind === ValueKind.Nodes) {
        const children = pinned(value.value.copy());
        const iterator = pinned(children.copy());
        for (let next = iterator.next(); next !== undefined; next = iterator.next()) {
          if (next === null) continue;
          if (!nodeEq(next.base, v.base)) continue;
          pending.push(next);
        }
      }
    }
    reversePart(pending.room, first, pending.length);
  }
}
