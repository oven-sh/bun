"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, endsWithText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { FnBodyKind } from "../../ast/decl.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, body } from "../../ast/index.ts";
import { nodeFromExprExpr, nodeText } from "../../ast/node.ts";
import { Stmt, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { vecIntoText } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import type { File } from "../../runner.ts";
import { isMemberExpression } from "../ast-utils.ts";
import { parenthesize } from "./precedence.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, ExprTag, FnKind, UnOp } from "../../../sema/hir.ts";

/** The parameters of `getWrappingFixer`. */
export class WrappingFixerParams implements Value {
  constructor(
    /** The expression to replace. */
    readonly node: Expr,
    /** Upstream's `innerNode`: the descendants of `node` to keep. Empty means `node` itself. */
    readonly innerNodes: Lasting<Expr[]>,
    /** Receives each inner node's code, parenthesized where necessary, and returns the code that replaces `node`. */
    readonly wrap: (a: Lasting<Bytes[]>) => Pinned<Buf>,
  ) {}
}

/**
 * The code of a wrapping fixer's inner nodes. With `isInChainExpression`, `node` is the call or member access
 * inside the `ChainExpression` that has the same range.
 */
function innerCodes(node: Expr, innerNodes: Lasting<Expr[]>, isInChainExpression: boolean): Vec<Cow<Bytes, Pinned<Buf>>> {
  const innerNodes2: Lasting<Expr[]> = innerNodes.length === 0 ? [node] : innerNodes;
  const all = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>(64));
  all.reserve(innerNodes2.length);
  for (const item of innerNodes2) {
    let needsParentheses: boolean;
    if (isInChainExpression && item.eq2(node)) {
      if (item.tag() === ExprTag.NonNull) needsParentheses = true;
      else needsParentheses = false;
    } else if (isInChainExpression) {
      needsParentheses = !isStrongPrecedenceNode(item);
    } else {
      needsParentheses = !isStrongPrecedenceNode(item) || isObjectExpressionInOneLineReturn(node, item);
    }
    all.push(needsParentheses ? { kind: CowKind.Owned, value: parenthesize(item.text()) } : { kind: CowKind.Borrowed, value: item.text() });
  }
  return all.moved();
}

function wrappingFix(fixer: File, params: WrappingFixerParams, isChainElement: boolean): Fix {
  const node = params.node;
  const innerNodes = params.innerNodes;
  const wrap = params.wrap;
  // Its parent is the `ChainExpression`, which isn't an arrow function, a weak parent or an expression statement, and
  // has no left side.
  const isInChainExpression = isChainElement && node.isChainRoot();
  const codes = pinned(innerCodes(node, innerNodes, isInChainExpression));
  const all = codes.all();
  const codes2 = pinned(new Vec<Bytes>(64));
  codes2.reserve(all.length);
  for (const item of all) codes2.push(cowDeref_U8s(item));
  let code = vecIntoText(wrap(codes2.all()));
  if (!isInChainExpression && isWeakPrecedenceParent(node) && !node.isParenthesized()) {
    code = { kind: CowKind.Owned, value: parenthesize(cowDeref_U8s(code)) } as Cow<Bytes, Pinned<Buf>>;
  }
  const all2 = cowDeref_U8s(code);
  if (all2.length > 0 && (all2[0] === 96 || all2[0] === 40 || all2[0] === 91) && !isInChainExpression && isMissingSemicolonBefore(node)) {
    if (code.kind === CowKind.Borrowed) code = { kind: CowKind.Owned, value: pinned(Buf.of(code.value)) } as Cow<Bytes, Pinned<Buf>>;
    if (code.kind === CowKind.Borrowed) unreachable();
    code.value.insert(0, ch(";"));
  }
  return fixerReplace<Expr, Cow<Bytes, Pinned<Buf>>>(fixer, node, code);
}

/**
 * typescript-eslint's `getWrappingFixer`: replaces `node` with what `wrap` returns for the inner nodes' code, and adds
 * parentheses, and a `;` before, where the result needs them.
 *
 * ```ignore
 * cx.report(node, MESSAGE).fix(|fixer| {
 *     get_wrapping_fixer(fixer, WrappingFixerParams {
 *         node,
 *         inner_nodes: &[],
 *         wrap: |code| [b"Boolean(".as_slice(), code[0], b")"].concat(),
 *     })
 * });
 * ```
 *
 * A `node` that's a whole optional chain represents the `ChainExpression`. Where upstream passes the `CallExpression`
 * or `MemberExpression` inside it, which is what a listener for those receives, use
 * `getWrappingFixerForChainElement`. Without `wrap`, use `getWrappingFixerWithoutWrap`.
 */
export function getWrappingFixer(fixer: File, params: WrappingFixerParams): Fix {
  return wrappingFix(fixer, params, false);
}

/**
 * typescript-eslint's `getWrappingFixer` for a `node` that upstream gets from a listener for `CallExpression` or
 * `MemberExpression`, or from `skipChainExpression`. If it's a whole optional chain, its ESTree parent is the
 * `ChainExpression`, so nothing is added around the result of `wrap`.
 */
export function getWrappingFixerForChainElement(fixer: File, params: WrappingFixerParams): Fix {
  return wrappingFix(fixer, params, true);
}

/**
 * typescript-eslint's `getWrappingFixer` without `wrap`: replaces `node` with the inner nodes' code, each
 * parenthesized unless it's a [strong precedence node](is_strong_precedence_node).
 */
export function getWrappingFixerWithoutWrap(fixer: File, node: Expr, innerNodes: Lasting<Expr[]>): Fix {
  const code = pinned(new Buf());
  for (const inner of innerCodes(node, innerNodes, false).all()) code.add(cowDeref_U8s(inner));
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, code);
}

/**
 * typescript-eslint's `getMovedNodeCode`: `nodeToMove`'s code, parenthesized if it may need that in
 * `destinationNode`'s position. Each is an expression or a type.
 */
export function getMovedNodeCode(destinationNode: Node, nodeToMove: Node): Cow<Bytes, Pinned<Buf>> {
  const code = nodeText(nodeToMove);
  if (isStrongPrecedenceNode_AstNodeNode(nodeToMove) || !isWeakPrecedenceParent_AstNodeNode(destinationNode)) {
    return { kind: CowKind.Borrowed, value: code };
  }
  return { kind: CowKind.Owned, value: parenthesize(code) };
}

/**
 * typescript-eslint's `isStrongPrecedenceNode`: true if the node keeps its meaning no matter what surrounds it. It's a
 * literal, an identifier, an array, an object, a member access, a call, a `new`, a tagged template, `f<T>`, or a type
 * reference.
 *
 * A whole optional chain is a `ChainExpression`, which doesn't qualify. Neither do `this` and a template.
 */
function isStrongPrecedenceNode_AstNodeNode(node: Node): boolean {
  return hasStrongPrecedence(node);
}

/**
 * typescript-eslint's `isStrongPrecedenceNode`: true if the node keeps its meaning no matter what surrounds it. It's a
 * literal, an identifier, an array, an object, a member access, a call, a `new`, a tagged template, `f<T>`, or a type
 * reference.
 *
 * A whole optional chain is a `ChainExpression`, which doesn't qualify. Neither do `this` and a template.
 */
export function isStrongPrecedenceNode(node: Expr): boolean {
  "use inline";
  return hasStrongPrecedence(nodeFromExprExpr(node));
}

function hasStrongPrecedence(node: Node): boolean {
  switch (node.kind) {
    case NodeKind.Expr: {
      const e = node.value;
      switch (e.tag()) {
        case ExprTag.Null:
        case ExprTag.True:
        case ExprTag.False:
        case ExprTag.Number:
        case ExprTag.String:
        case ExprTag.BigInt:
        case ExprTag.Regex:
        case ExprTag.Ident:
        case ExprTag.Array:
        case ExprTag.Object:
        case ExprTag.New:
        case ExprTag.TaggedTemplate:
        case ExprTag.Instantiation:
          return true;
        case ExprTag.Call:
          return !e.isChainRoot();
        case ExprTag.Dot:
        case ExprTag.Index:
          return !e.isChainRoot() && isMemberExpression(e);
        default:
          return false;
      }
      break;
    }
    case NodeKind.Type:
      if (node.value.kind().kind === TypeKindTag.Ref) return true;
      return false;
    case NodeKind.Pat: {
      const pat = node.value;
      return pat.asIdent() !== null;
    }
    default:
      return false;
  }
}

/**
 * typescript-eslint's `isWeakPrecedenceParent`: true if the node's parent could split up whatever replaces the node.
 * The parent is a unary, binary, logical or conditional expression or an `await`, or the node is the object of a
 * member access, the callee of a call or a `new`, or the tag of a template.
 *
 * An expression that's a whole optional chain represents the `ChainExpression`. That's the parent of the
 * `CallExpression` or `MemberExpression` inside it, and it isn't weak, so for such a node upstream returns `false`.
 */
function isWeakPrecedenceParent_AstNodeNode(node: Node): boolean {
  if (node.kind !== NodeKind.Expr) return false;
  const node2 = node.value;
  const parent2 = node2.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const parent = parent2.value;
  const kind = parent.kind();
  let obj: Expr;
  let call: Call;
  arm2: {
    switch (kind.kind) {
      case ExprKindTag.Binary:
        return kind.op !== BinOp.Comma;
      case ExprKindTag.Unary:
      case ExprKindTag.Cond:
      case ExprKindTag.Await:
        return true;
      case ExprKindTag.Dot:
        obj = kind.obj;
        break;
      case ExprKindTag.Index:
        obj = kind.obj;
        break;
      case ExprKindTag.Call:
        call = kind.value;
        break arm2;
      case ExprKindTag.New:
        call = kind.value;
        break arm2;
      case ExprKindTag.TaggedTemplate:
        call = kind.value;
        break arm2;
      default:
        return false;
    }
    return obj.eq2(node2) && isMemberExpression(parent);
  }
  return call.callee().eq2(node2);
}

/**
 * typescript-eslint's `isWeakPrecedenceParent`: true if the node's parent could split up whatever replaces the node.
 * The parent is a unary, binary, logical or conditional expression or an `await`, or the node is the object of a
 * member access, the callee of a call or a `new`, or the tag of a template.
 *
 * An expression that's a whole optional chain represents the `ChainExpression`. That's the parent of the
 * `CallExpression` or `MemberExpression` inside it, and it isn't weak, so for such a node upstream returns `false`.
 */
export function isWeakPrecedenceParent(node: Expr): boolean {
  const node2 = nodeFromExprExpr(node);
  if (node2.kind !== NodeKind.Expr) return false;
  const node3 = node2.value;
  const parent2 = node3.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const parent = parent2.value;
  const kind = parent.kind();
  let obj: Expr;
  let call: Call;
  arm2: {
    switch (kind.kind) {
      case ExprKindTag.Binary:
        return kind.op !== BinOp.Comma;
      case ExprKindTag.Unary:
      case ExprKindTag.Cond:
      case ExprKindTag.Await:
        return true;
      case ExprKindTag.Dot: {
        const obj2 = kind.obj;
        obj = obj2;
        break;
      }
      case ExprKindTag.Index: {
        const obj2 = kind.obj;
        obj = obj2;
        break;
      }
      case ExprKindTag.Call:
        call = kind.value;
        break arm2;
      case ExprKindTag.New:
        call = kind.value;
        break arm2;
      case ExprKindTag.TaggedTemplate:
        call = kind.value;
        break arm2;
      default:
        return false;
    }
    return obj.eq2(node3) && isMemberExpression(parent);
  }
  return call.callee().eq2(node3);
}

/**
 * typescript-eslint's `isMissingSemicolonBefore`: true if `node` is at the start of an expression statement in a
 * block, and the previous statement doesn't end with a `;`.
 */
export function isMissingSemicolonBefore(node: Expr): boolean {
  let node2 = node;
  for (;;) {
    const parent2 = node2.parent();
    if (parent2.kind === NodeKind.Stmt) {
      const statement = parent2.value;
      if (statement.tag() !== StmtTag.Expr) return false;
      const previousStatement = previousStatementInBlock(statement);
      return previousStatement !== null && !endsWithText(previousStatement.text(), ";");
    }
    if (parent2.kind !== NodeKind.Expr) return false;
    const parent = parent2.value;
    // `parent`'s parent is a `ChainExpression`, and `parent` isn't its left side.
    if (!isLeftHandSide(node2) || parent.isChainRoot()) return false;
    node2 = parent;
  }
}

/** The statement before `statement` in the `Program` or `BlockStatement` that directly contains it. */
function previousStatementInBlock(statement: Stmt): Stmt | null {
  const parent = statement.parent();
  let siblings: List<Stmt>;
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      siblings = body(file);
      break;
    }
    case NodeKind.Func: {
      const func = parent.value;
      if (func.kind() !== FnKind.StaticBlock) {
        const bodyStatements = func.bodyStatements();
        if (bodyStatements === null) return null;
        siblings = bodyStatements;
        break;
      }
      return null;
    }
    case NodeKind.Stmt: {
      const block = parent.value;
      const statements = block.asBlock();
      if (statements !== null) siblings = statements;
      else return null;
      break;
    }
    default:
      return null;
  }
  let previous: Stmt | null = null;
  for (const sibling of siblings.each(Stmt)) {
    if (sibling.eq(statement)) return previous;
    previous = sibling as Stmt | null;
  }
  return null;
}

/**
 * typescript-eslint's `isLeftHandSide`: true if `node` is the operand of `++` or `--`, the left side of a binary,
 * logical or assignment expression, the test of a conditional expression, the callee of a call or the tag of a
 * template.
 */
function isLeftHandSide(node: Expr): boolean {
  const nodeParent = node.parent();
  if (nodeParent.kind !== NodeKind.Expr) return false;
  const parent = nodeParent.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Unary: {
      const op = kind.op;
      if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) return true;
      return false;
    }
    case ExprKindTag.Binary: {
      const { op, left } = kind;
      return op !== BinOp.Comma && left.eq2(node);
    }
    case ExprKindTag.Assign:
      return kind.target.eq2(node);
    case ExprKindTag.Cond:
      return kind.test.eq2(node);
    case ExprKindTag.Call:
      return kind.value.callee().eq2(node);
    case ExprKindTag.TaggedTemplate:
      return kind.value.callee().eq2(node);
    default:
      return false;
  }
}

/**
 * typescript-eslint's `isObjectExpressionInOneLineReturn`: `node` is an arrow function's body and `innerNode` is an
 * object literal, which would parse as a block there.
 */
function isObjectExpressionInOneLineReturn(node: Expr, innerNode: Expr): boolean {
  if (innerNode.tag() !== ExprTag.Object) return false;
  const parent = node.parent();
  if (parent.kind === NodeKind.Func) {
    const func = parent.value;
    const body = func.body();
    if (body.kind === FnBodyKind.Expr && body.value.eq2(node)) return true;
  }
  return false;
}
