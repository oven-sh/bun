"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, partitionPoint, pinned } from "../../../../rust/vec.ts";
import { bitOf } from "dough";
import { type Func, KeyKindTag } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEq, nodeSpan } from "../../ast/node.ts";
import { type Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { FnKind } from "../../../sema/hir.ts";

const RANK_OF_CHECK_TABLE: Inline<Lasting<u16[]>, 38> = [
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 2, 5, 3, 3, 3,
];

/** When a check runs, relative to the conversion of its node. */
export const enum When {
  /** Before any part of the node is converted. */
  First,
  /** When `convertTypeArguments` is called for the node that owns the list. */
  TypeArguments,
  /** The same for `convertTypeParameters`. */
  TypeParameters,
  /** Before any part of the `CatchClause` is converted. In our tree the clause is part of the `try` statement. */
  CatchClause,
}

export class Candidate implements Value {
  constructor(
    /** The node being checked. For a type list, an empty span at its `<`. */
    readonly node: Span,
    readonly when: When,
    /** Orders checks of the same node. */
    readonly step: u32,
  ) {}
}

function outerSpan(node: Node): Span {
  if (node.kind === NodeKind.Expr) return node.value.outerSpan();
  if (node.kind === NodeKind.Type) return node.value.outerSpan();
  return nodeSpan(node);
}

function contains(outer: Span, inner: Span): boolean {
  "use inline";
  if (inner.isEmpty()) return outer.start <= inner.start && inner.start < outer.end;
  return outer.start <= inner.start && inner.end <= outer.end;
}

/** `MethodDeclaration`, `GetAccessor`, `SetAccessor` that are not signatures. */
function isMethod(func: Func): boolean {
  const kind = func.kind();
  if (!(kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter)) return false;
  const owner = func.owner();
  return !(owner.kind === NodeKind.Member && owner.value.isSignature());
}

/** The ranks of a function's body, parameters, return type and type parameters. */
function ranksInFunction(func: Func): [u16, u16, u16, u16] {
  const kind = func.kind();
  if (isMethod(func)) return [1, 4, 2, 3];
  switch (kind) {
    case FnKind.Decl:
    case FnKind.Expr:
    case FnKind.Arrow:
    case FnKind.Constructor:
    case FnKind.StaticBlock:
      return [1, 2, 3, 4];
  }
  return [4, 1, 2, 3];
}

/**
 * The position of `child` in the order `parent`'s children are converted. Starts at 1 because `parent`'s own checks
 * come first.
 */
function rank(parent: Node, child: Node): u16 {
  switch (parent.kind) {
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      let body: Stmt;
      let expr: Expr;
      let body2: Stmt;
      arm2: {
        switch (kind.kind) {
          case StmtKindTag.If: {
            const yes = kind.yes;
            const no = kind.no;
            const astNodeNode: Node | null = no !== null ? { kind: NodeKind.Stmt, value: no } : null;
            if (astNodeNode !== null && nodeEq(astNodeNode, child)) return 1;
            if (nodeEq({ kind: NodeKind.Stmt, value: yes }, child)) return 2;
            // A method's decorators come before its key. A property's key comes before its decorators.
            return 3;
          }
          case StmtKindTag.For: {
            const body = kind.body;
            const init = kind.init;
            const test = kind.test;
            if (nodeEq({ kind: NodeKind.Stmt, value: body }, child)) return 1;
            const astNodeNode: Node | null = test !== null ? { kind: NodeKind.Expr, value: test } : null;
            if (astNodeNode !== null && nodeEq(astNodeNode, child)) return 3;
            if (init !== null && contains(init.span(), outerSpan(child))) return 2;
            return 4;
          }
          case StmtKindTag.ForIn: {
            const { body: body2, expr: expr2 } = kind;
            body = body2;
            expr = expr2;
            break;
          }
          case StmtKindTag.ForOf: {
            const { body: body2, expr: expr2 } = kind;
            body = body2;
            expr = expr2;
            break;
          }
          case StmtKindTag.While:
            body2 = kind.body;
            break arm2;
          case StmtKindTag.With:
            body2 = kind.body;
            break arm2;
          case StmtKindTag.Switch:
            return 1 + bitOf(nodeEq({ kind: NodeKind.Expr, value: kind.expr }, child));
          case StmtKindTag.Try: {
            const block = kind.block;
            const handler = kind.handler;
            const finalizer = kind.finalizer;
            if (nodeEq({ kind: NodeKind.Stmt, value: block }, child)) return 1;
            const astNodeNode: Node | null = finalizer !== null ? { kind: NodeKind.Stmt, value: finalizer } : null;
            if (astNodeNode !== null && nodeEq(astNodeNode, child)) return 2;
            const it: Node | null = handler !== null ? { kind: NodeKind.Stmt, value: handler } : null;
            if (it !== null && nodeEq(it, child)) return 4;
            return 5;
          }
          case StmtKindTag.Interface:
            if (child.kind === NodeKind.Type) return 1;
            if (child.kind === NodeKind.Member) return 2;
            return 3;
          case StmtKindTag.TypeAlias:
            return 1 + bitOf(child.kind === NodeKind.TypeParam);
          default:
            return 1;
        }
        if (nodeEq({ kind: NodeKind.Stmt, value: body }, child)) return 1;
        if (nodeEq({ kind: NodeKind.Expr, value: expr }, child)) return 3;
        return 2;
      }
      return 2 - bitOf(nodeEq({ kind: NodeKind.Stmt, value: body2 }, child));
      break;
    }
    case NodeKind.Case: {
      const case_ = parent.value;
      const test = case_.test();
      const astNodeNode: Node | null = test !== null ? { kind: NodeKind.Expr, value: test } : null;
      return 1 + bitOf(astNodeNode !== null && nodeEq(astNodeNode, child));
    }
    case NodeKind.Func: {
      const func = parent.value;
      const [body, params, returnType, typeParams]: [u16, u16, u16, u16] = ranksInFunction(func);
      switch (child.kind) {
        case NodeKind.TypeParam:
          return typeParams;
        case NodeKind.Param:
          return params;
        case NodeKind.Type:
          return returnType;
        default:
          return body;
      }
      break;
    }
    case NodeKind.Class: {
      const class_ = parent.value;
      switch (child.kind) {
        case NodeKind.Member:
          return 1;
        case NodeKind.Expr: {
          const it = child.value;
          if (class_.extends()?.eq2(it) === true) return 4;
          return 2;
        }
        case NodeKind.Type: {
          const it = child.value;
          if (class_.implements().some(TypeNode, implement => implement.eq(it))) return 3;
          break;
        }
        case NodeKind.TypeParam:
          return 5;
      }
      return 6;
    }
    case NodeKind.Member: {
      const member = parent.value;
      const key = member.key();
      const keyKind = key !== null ? key.kind : null;
      const isKey =
        keyKind !== null && keyKind.kind === KeyKindTag.Computed && nodeEq({ kind: NodeKind.Expr, value: keyKind.value }, child);
      const func = member.func();
      const isMethod2 = func !== null && isMethod(func);
      switch (child.kind) {
        case NodeKind.Func:
          if (isMethod2) return 1;
          return 3;
        case NodeKind.Type:
          return 4;
        case NodeKind.Expr: {
          const it = child.value;
          if (member.init()?.eq2(it) === true) return 5;
          if (isKey === isMethod2) return 3;
          break;
        }
      }
      return 2;
    }
    case NodeKind.Prop: {
      const prop = parent.value;
      if (prop.func() !== null) {
        const expr = prop.value();
        const astNodeNode: Node | null = expr !== null ? { kind: NodeKind.Expr, value: expr } : null;
        return 2 - bitOf(astNodeNode !== null && nodeEq(astNodeNode, child));
      }
      const expr = prop.value();
      const astNodeNode: Node | null = expr !== null ? { kind: NodeKind.Expr, value: expr } : null;
      return 1 + bitOf(astNodeNode !== null && nodeEq(astNodeNode, child));
    }
    case NodeKind.Param: {
      const param = parent.value;
      switch (child.kind) {
        case NodeKind.Pat:
          return 1;
        case NodeKind.Expr: {
          const it = child.value;
          if (param.default()?.eq2(it) === true) return 2;
          break;
        }
        case NodeKind.Type:
          return 3;
      }
      return 4;
    }
    case NodeKind.VarDecl:
      if (child.kind === NodeKind.Expr) return 1;
      if (child.kind === NodeKind.Pat) return 2;
      return 3;
    case NodeKind.Expr: {
      const expr = parent.value;
      const kind = expr.kind();
      switch (kind.kind) {
        case ExprKindTag.Cond: {
          const yes = kind.yes;
          if (nodeEq({ kind: NodeKind.Expr, value: kind.no }, child)) return 1;
          if (nodeEq({ kind: NodeKind.Expr, value: yes }, child)) return 2;
          return 3;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (child.kind === NodeKind.Type) return 3;
          const astNodeNode: Node = { kind: NodeKind.Expr, value: call.callee() };
          return 2 - bitOf(nodeEq(astNodeNode, child));
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (child.kind === NodeKind.Type) return 1;
          const astNodeNode: Node = { kind: NodeKind.Expr, value: call.callee() };
          return 2 + bitOf(nodeEq(astNodeNode, child));
        }
        case ExprKindTag.TaggedTemplate: {
          const call = kind.value;
          if (child.kind === NodeKind.Type) return 3;
          const astNodeNode: Node = { kind: NodeKind.Expr, value: call.callee() };
          return 1 + bitOf(nodeEq(astNodeNode, child));
        }
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.Instantiation:
          return 1 + bitOf(child.kind === NodeKind.Type);
        case ExprKindTag.Jsx: {
          const jsx = kind.value;
          switch (child.kind) {
            case NodeKind.Prop:
              return 3;
            case NodeKind.Type:
              return 5;
            case NodeKind.Expr: {
              const it = child.value;
              if (jsx.tag()?.eq2(it) === true) return 4;
              const childIt = child.value;
              if (jsx.closeTag()?.eq2(childIt) === true) return 2;
              break;
            }
          }
          return 1;
        }
        default:
          return 1;
      }
      break;
    }
    case NodeKind.Type: {
      const kind = parent.value.kind();
      switch (kind.kind) {
        case TypeKindTag.Cond: {
          const { check_, extends_, no } = kind;
          if (nodeEq({ kind: NodeKind.Type, value: check_ }, child)) return 1;
          if (nodeEq({ kind: NodeKind.Type, value: extends_ }, child)) return 2;
          if (nodeEq({ kind: NodeKind.Type, value: no }, child)) return 3;
          return 4;
        }
        case TypeKindTag.IndexedAccess:
          return 2 - bitOf(nodeEq({ kind: NodeKind.Type, value: kind.index }, child));
        case TypeKindTag.Typeof:
        case TypeKindTag.Heritage:
          return 1 + bitOf(child.kind === NodeKind.Type);
        default:
          return 1;
      }
      break;
    }
    default:
      return 1;
  }
}

/** The rank of a check of `node` itself, on the same scale as `rank`. */
function rankOfCheck(node: Node, when: When): u16 {
  if (when === When.First) return 0;
  if (when === When.CatchClause) return 3;
  switch (node.kind) {
    case NodeKind.Func:
      if (when === When.TypeParameters) {
        const func = node.value;
        return ranksInFunction(func)[3];
      }
      break;
    case NodeKind.Class:
      if (when === When.TypeParameters) return 5;
      if (when === When.TypeArguments) return 6;
      break;
    case NodeKind.Stmt:
      if (when === When.TypeParameters) {
        if (node.value.kind().kind === StmtKindTag.Interface) return 3;
        return 2;
      }
      break;
    case NodeKind.Expr:
      if (when === When.TypeArguments) return RANK_OF_CHECK_TABLE[node.value.kind().kind];
      break;
    case NodeKind.Type:
      if (when === When.TypeArguments) {
        const kind = node.value.kind();
        if (kind.kind === TypeKindTag.Typeof || kind.kind === TypeKindTag.Heritage) return 2;
        return 1;
      }
      break;
  }
  return 1;
}

/** The index of the candidate whose check comes first. */
export function orderFirst(file: File, candidates: Lasting<Candidate[]>): usize | null {
  const end = candidates.length;
  const inside = pinned(new Vec<usize>());
  inside.reserve(end);
  for (let item = 0; item < end; item++) inside.push(item);
  let at: Node = { kind: NodeKind.File, value: file };
  const children = pinned(new Vec<[Span, Node]>());
  for (;;) {
    children.length = 0;
    nodeForEachChild(at, child => {
      children.push([outerSpan(child), child]);
    });
    // A node with this many children is a list, so the children are sorted and don't overlap.
    const areMany = children.length > 16;
    // The earliest candidate so far: its sort key (rank, offset, step), the child containing it (`null` for a check
    // of `at` itself), and its index.
    let best: [[u16, u32, u32], usize | null, usize] | null = null;
    for (const item of inside.all()) {
      const it = candidates[item];
      const f = (node: Span): usize | null => {
        if (areMany) {
          const after = partitionPoint(children.room, 0, children.length, it => it[0].start <= node.start);
          if (after >= 1) {
            const i = after - 1;
            return contains(children.room[i][0], node) ? after - 1 : null;
          }
          return null;
        }
        const end = children.length;
        let best: usize | null = null;
        let top: u32 | null = null;
        for (let item = 0; item < end; item++) {
          if (!contains(children.room[item][0], node)) continue;
          const key = children.room[item][0].len();
          if (top === null || orderOf(key, top) < 0) {
            best = item;
            top = key;
          }
        }
        return best;
      };
      const child = f(it.node);
      const order: [u16, u32, u32] =
        child !== null
          ? [rank(at, children.room[child][1]), children.room[child][0].start, 0]
          : [rankOfCheck(at, it.when), it.node.start, it.step];
      const x = best;
      let holds: boolean;
      if (x !== null) {
        const pair = x[0];
        const orderX = order[0];
        const pairX = pair[0];
        const x2 = order[1];
        const x3 = pair[1];
        const x4 = order[2];
        const x5 = pair[2];
        holds = (orderOf(orderX, pairX) || orderOf(x2, x3) || orderOf(x4, x5)) < 0;
      } else {
        holds = true;
      }
      if (holds) best = [order, child, item];
    }
    const x = best;
    if (x === null) return null;
    const [, child, candidate] = x;
    if (child === null) return candidate;
    inside.retain(given => {
      const f = (node: Span): usize | null => {
        if (areMany) {
          const after = partitionPoint(children.room, 0, children.length, it => it[0].start <= node.start);
          if (after >= 1) {
            const i = after - 1;
            return contains(children.room[i][0], node) ? after - 1 : null;
          }
          return null;
        }
        // A method has the span of the member, with its decorators and its key.
        const end = children.length;
        let best: usize | null = null;
        let top: u32 | null = null;
        for (let item = 0; item < end; item++) {
          if (!contains(children.room[item][0], node)) continue;
          const key = children.room[item][0].len();
          if (top === null || orderOf(key, top) < 0) {
            best = item;
            top = key;
          }
        }
        return best;
      };
      return f(candidates[given].node) === child;
    });
    at = children.room[child][1];
  }
}
