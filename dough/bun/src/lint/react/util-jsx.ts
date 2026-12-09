"use on demand";
"use among threads";
import { type Bytes, isAsciiLower, isSame, isText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { type Expr, type ExprKind, ExprKindTag, type Jsx } from "../ast/expr.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { getJsxElementName } from "./jsx.ts";
import { Enter, traverse, traverseReturns } from "./util-ast.ts";
import { isCreateElement } from "./util-is-create-element.ts";
import { FoundKind, findVariableByName } from "./util-variable.ts";
import { isLiteral } from "../utils/ast-utils.ts";
import { lastSequenceExpression } from "../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { BinOp, ExprTag } from "../../sema/hir.ts";

/** `strict`: with `Any`, one branch of a `?:`, `&&`, `||` or `??` is enough. With `All`, both have to match. */
export const enum Branches {
  Any,
  All,
}

/** `ignoreNull`: whether `null` counts as JSX. */
export const enum Nulls {
  Count,
  Ignore,
}

/** `isDOMComponent` */
export function isDomComponent(jsx: Jsx): boolean {
  "use inline";
  const all = cowDeref_U8s(getJsxElementName(jsx));
  return all.length > 0 && isAsciiLower(all[0]);
}

/** `name.type === "JSXIdentifier" && name.name === expected` */
function isJsxIdentifier(name: Expr, expected: Bytes): boolean {
  const kind = name.kind();
  if (kind.kind === ExprKindTag.Ident) return isSame(kind.value.bytes(), expected);
  if (kind.kind === ExprKindTag.This) return isText(expected, "this");
  return false;
}

/** `isFragment`: `<Fragment>` or `<React.Fragment>`. Not `<>`. */
export function isFragment(jsx: Jsx, reactPragma: Bytes, fragmentPragma: Bytes): boolean {
  const name = jsx.tag();
  if (name === null) return false;
  const kind = name.kind();
  return kind.kind === ExprKindTag.Dot
    ? isJsxIdentifier(kind.obj, reactPragma) && isSame(kind.name.bytes(), fragmentPragma)
    : isJsxIdentifier(name, fragmentPragma);
}

/** `isJSXValue` in `isReturningJSX`. It has no side effects, so the evaluation order doesn't matter. */
function isJsxValue(node: Expr, pragma: Bytes, branches: Branches, nulls: Nulls): boolean {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(node);
  while (pending.length > 0) {
    const e = pending.pop();
    const kind = e.kind();
    let isJsx: boolean;
    switch (kind.kind) {
      case ExprKindTag.Cond: {
        const { yes, no } = kind;
        pending.pushAll(yes, no);
        continue;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
          const { left, right } = kind;
          pending.pushAll(left, right);
          continue;
        }
        if (kind.op === BinOp.Comma) {
          pending.push(lastSequenceExpression(e));
          continue;
        }
        isJsx = false;
        break;
      case ExprKindTag.Jsx:
        isJsx = true;
        break;
      case ExprKindTag.Call:
        isJsx = !e.isChainRoot() && isCreateElement(e, pragma);
        break;
      case ExprKindTag.Null:
        isJsx = nulls === Nulls.Count;
        break;
      case ExprKindTag.Ident: {
        const name = kind.value;
        const variableByName = findVariableByName({ kind: NodeKind.Expr, value: e }, name);
        if (variableByName !== null && variableByName.kind === FoundKind.Init && variableByName.value.tag() === ExprTag.Jsx) isJsx = true;
        else isJsx = false;
        break;
      }
      default:
        isJsx = false;
    }
    if (isJsx === (branches === Branches.Any)) return isJsx;
  }
  return branches === Branches.All;
}

/** `isReturningJSX`, for any node that `traverseReturns` accepts. */
export function isReturningJsx(node: Node, pragma: Bytes, branches: Branches, nulls: Nulls): boolean {
  let found: boolean = false;
  traverseReturns(node, argument => {
    found = argument !== null && isJsxValue(argument, pragma, branches, nulls);
    if (found) return { kind: ControlFlowKind.Break, value: true };
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return found;
}

/**
 * `isReturningOnlyNull`. It descends into a `?:` whose branches aren't both `null`, including its
 * test, and it ignores literals other than `null`.
 */
export function isReturningOnlyNull(node: Node): boolean {
  let found: boolean = false;
  let foundSomethingElse: boolean = false;
  traverseReturns(node, argument => {
    if (argument === null) return { kind: ControlFlowKind.Continue, value: true };
    traverse({ kind: NodeKind.Expr, value: argument }, (childNode: Node): Enter => {
      switch (childNode.kind) {
        case NodeKind.Expr: {
          if (childNode.value.tag() === ExprTag.Null) {
            found = true;
            break;
          }
          if (isLiteral(childNode.value)) break;
          const kind: ExprKind = childNode.value.kind();
          if (kind.kind === ExprKindTag.Cond && kind.yes.tag() === ExprTag.Null && kind.no.tag() === ExprTag.Null) {
            found = true;
          } else {
            if (kind.kind === ExprKindTag.Cond) return Enter.Children;
            foundSomethingElse = true;
          }
          break;
        }
        default:
          foundSomethingElse = true;
      }
      return Enter.Skip;
    });
    return { kind: ControlFlowKind.Continue, value: true };
  });
  return found && !foundSomethingElse;
}
