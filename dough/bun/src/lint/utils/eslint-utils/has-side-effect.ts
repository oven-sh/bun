"use on demand";
"use among threads";
import { ch } from "dough";
import { type Key, KeyKindTag } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr, nodeFile, nodeFromExprExpr } from "../../ast/node.ts";
import { TypeKindTag } from "../../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { File } from "../../runner.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isAssignmentTarget } from "../estree-compat.ts";
import { BinOp, ExprTag, FLAGS_ABSTRACT, FLAGS_ACCESSOR, FnKind, UnOp } from "../../../sema/hir.ts";

/** eslint-utils' `HasSideEffectOptions`. */
export class HasSideEffectOptions implements Value {
  constructor(
    /** Any member access may run a getter. */
    readonly considerGetters: boolean,
    /**
     * An operator whose operands aren't all literals may run `valueOf`, `toString` or
     * `[Symbol.toPrimitive]`, and so may a computed key.
     */
    readonly considerImplicitTypeConversion: boolean,
  ) {}

  static default(): HasSideEffectOptions {
    return new HasSideEffectOptions(false, false);
  }
}

/**
 * eslint-utils' `hasSideEffect`: true if evaluating `node` may have a side effect. An assignment,
 * `await`, a call, `new`, `import()`, `delete`, `++`, `--` and `yield` have one. The body of a
 * function expression or an arrow function isn't evaluated.
 */
export function hasSideEffect(node: Expr, options: HasSideEffectOptions): boolean {
  "use inline";
  return visit(nodeFromExprExpr(node), options);
}

function visitChildren(node: Node, options: HasSideEffectOptions): boolean {
  "use inline";
  let found: boolean = false;
  nodeForEachChild(node, child => {
    found = found || visit(child, options);
  });
  return found;
}

/** ESTree's `Literal`. */
function isLiteral(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.String:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.Regex:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
      return true;
    default:
      return false;
  }
}

/** True if `key` is computed and not a `Literal`. */
function convertsKey(key: Key | null, file: File, options: HasSideEffectOptions): boolean {
  if (!options.considerImplicitTypeConversion) return false;
  const keyKind = key !== null ? key.kind : null;
  if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) return !isLiteral(keyKind.value);
  if (keyKind !== null && (keyKind.kind === KeyKindTag.ComputedString || keyKind.kind === KeyKindTag.ComputedNumber)) {
    // Also a template without substitutions, and a number with a sign.
    const start = key !== null ? key.span(file).start : 0;
    let at: u32 = skipTrivia(file.hir.text, (start + 1) >>> 0);
    for (;;) {
      if (!(at < file.hir.text.length && file.hir.text[at] === ch("("))) break;
      at = skipTrivia(file.hir.text, (at + 1) >>> 0);
    }
    return !(
      at < file.hir.text.length &&
      (file.hir.text[at] === 34 ||
        file.hir.text[at] === 39 ||
        file.hir.text[at] === 46 ||
        (file.hir.text[at] >= 48 && file.hir.text[at] <= 57))
    );
  }
  return false;
}

function visit(node: Node, options: HasSideEffectOptions): boolean {
  const converts = options.considerImplicitTypeConversion;
  switch (node.kind) {
    case NodeKind.Type:
      if (node.value.kind().kind === TypeKindTag.Typeof) {
        // ESTree's `TSQualifiedName` isn't a member access.
        let found: boolean = false;
        nodeForEachChild(node, child => {
          found = found || (child.kind !== NodeKind.Expr && visit(child, options));
        });
        return found;
      }
      break;
    case NodeKind.Func: {
      const func = node.value;
      // ESTree's `MethodDefinition` and `PropertyDefinition`
      const kind = func.kind();
      return (kind === FnKind.Decl || kind === FnKind.StaticBlock) && visitChildren(node, options);
    }
    case NodeKind.Member: {
      const member = node.value;
      const parent = member.parent();
      if (parent.kind === NodeKind.Class && (member.flags() & (FLAGS_ABSTRACT | FLAGS_ACCESSOR)) === 0)
        return convertsKey(member.key(), nodeFile(node), options) || visitChildren(node, options);
      break;
    }
    case NodeKind.Prop: {
      const prop = node.value;
      return convertsKey(prop.key(), nodeFile(node), options) || visitChildren(node, options);
    }
    case NodeKind.PatProp: {
      const prop = node.value;
      return convertsKey(prop.key(), nodeFile(node), options) || visitChildren(node, options);
    }
    case NodeKind.Expr: {
      const e = node.value;
      const kind = e.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign:
          if (isAssignmentTarget(e)) return visitChildren(node, options);
          return true;
        case ExprKindTag.Await:
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.ImportCall:
        case ExprKindTag.Yield:
          return true;
        case ExprKindTag.Unary:
          switch (kind.op) {
            case UnOp.Delete:
            case UnOp.PreInc:
            case UnOp.PreDec:
            case UnOp.PostInc:
            case UnOp.PostDec:
              return true;
            case UnOp.Minus:
            case UnOp.Plus:
            case UnOp.Not:
            case UnOp.BitNot: {
              const operand = kind.operand;
              if (converts && !isLiteral(operand)) return true;
              break;
            }
          }
          break;
        case ExprKindTag.Binary: {
          const op = kind.op;
          const { left, right } = kind;
          if (converts) {
            let holds: boolean;
            switch (op) {
              case BinOp.EqEqEq:
              case BinOp.NotEqEq:
              case BinOp.Pow:
              case BinOp.Instanceof:
              case BinOp.And:
              case BinOp.Or:
              case BinOp.Nullish:
              case BinOp.Comma:
                holds = true;
                break;
              default:
                holds = false;
            }
            if (!holds && !(isLiteral(left) && isLiteral(right))) return true;
          }
          break;
        }
        case ExprKindTag.Jsx: {
          const jsx = kind.value;
          // The element's name isn't a member access.
          let found: boolean = false;
          nodeForEachChild(node, child => {
            const child2 = nodeAsExpr(child);
            const isName = child2 !== null && (jsx.tag()?.eq2(child2) === true || jsx.closeTag()?.eq2(child2) === true);
            found = found || (!isName && visit(child, options));
          });
          return found;
        }
        case ExprKindTag.Dot:
          if (options.considerGetters) return true;
          break;
        case ExprKindTag.Index: {
          if (options.considerGetters) return true;
          const index = kind.index;
          if (converts && !isLiteral(index)) return true;
          break;
        }
      }
      // ESTree's `AssignmentPattern`
      return visitChildren(node, options);
    }
  }
  return visitChildren(node, options);
}
