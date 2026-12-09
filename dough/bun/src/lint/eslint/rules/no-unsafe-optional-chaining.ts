"use on demand";
"use among threads";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr, nodeFromExprExpr } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinOp, Chain, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow use of optional chaining in contexts where the `undefined` value is not allowed. */
export class NoUnsafeOptionalChaining implements Value {
  constructor(readonly disallowArithmeticOperators: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unsafe-optional-chaining", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().optionalChains().withExprs([ExprTag.NonNull]);
  }

  /** `chain` is the root of an optional chain. */
  check(chain: Expr, cx: Pinned<Cx<NoUnsafeOptionalChaining, Pinned<AncestorMemo<Outcome>>>>): void {
    "use noinline";
    const isOxlint = cx.base.file.language.isOxlint;
    const outcome = cx.state.find(nodeFromExprExpr(chain), (child, given) => {
      const expr = nodeAsExpr(child);
      return expr !== null ? usageOf(expr, isOxlint) : null;
    });
    switch (outcome ?? Outcome.Safe) {
      case Outcome.Unsafe:
        cx.report(chain, UNSAFE_OPTIONAL_CHAIN).drop();
        return;
      case Outcome.Arithmetic:
        if (this.disallowArithmeticOperators) {
          cx.report(chain, UNSAFE_ARITHMETIC).drop();
          return;
        }
        return;
      default:
        return;
    }
  }

  static new(options: Lasting<Json[]>): NoUnsafeOptionalChaining {
    "use inline";
    return new NoUnsafeOptionalChaining(objectBoolOr(optionsObject(options, 0), "disallowArithmeticOperators", false));
  }

  start(given: File): Pinned<AncestorMemo<Outcome>> | null {
    return AncestorMemo.default();
  }

  onExpr(chain: Expr, cx: Pinned<Cx<NoUnsafeOptionalChaining, Pinned<AncestorMemo<Outcome>>>>): void {
    "use inline";
    if (chain.isChainRoot()) this.check(chain, cx);
  }

  onOptionalChain(chain: Expr, cx: Pinned<Cx<NoUnsafeOptionalChaining, Pinned<AncestorMemo<Outcome>>>>): void {
    "use inline";
    if (chain.isChainRoot()) this.check(chain, cx);
  }
}

const UNSAFE_OPTIONAL_CHAIN: Message = Message.new(
  "unsafeOptionalChain",
  "Unsafe usage of optional chaining. If it short-circuits with 'undefined' the evaluation will throw TypeError.",
);

const UNSAFE_ARITHMETIC: Message = Message.new(
  "unsafeArithmetic",
  "Unsafe arithmetic operation on optional chaining. It can result in NaN.",
);

/** How an expression's value is used. */
export const enum Outcome {
  /** `undefined` throws a `TypeError`. */
  Unsafe,
  /** `undefined` produces `NaN`. */
  Arithmetic,
  Safe,
}

function isArithmetic(op: BinOp): boolean {
  "use inline";
  switch (op) {
    case BinOp.Add:
    case BinOp.Sub:
    case BinOp.Div:
    case BinOp.Mul:
    case BinOp.Rem:
    case BinOp.Pow:
      return true;
    default:
      return false;
  }
}

function isDestructuringPattern(pattern: Pat): boolean {
  const tag = pattern.tag();
  if (tag === PatTag.Object || tag === PatTag.Array) return true;
  return false;
}

/**
 * Upstream walks down from each of these positions to the optional chains. This walks up instead.
 *
 * oxlint 1.87 looks through type-only wrappers, as in `(a?.b as T).c` and `(a?.b)!.c`. It doesn't report a spread
 * argument, a parameter's default value or `#a in b?.c`.
 *
 * Returns `null` if `e` is, or can be, the parent's value.
 */
function usageOf(e: Expr, isOxlint: boolean): Outcome | null {
  const parent = e.parent();
  switch (parent.kind) {
    case NodeKind.Expr: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      let call: Call;
      let obj: Expr;
      let chain: Chain;
      arm2: {
        arm: {
          switch (kind.kind) {
            case ExprKindTag.Binary: {
              const op = kind.op;
              const { left, right } = kind;
              arm3: {
                switch (op) {
                  case BinOp.And:
                    return null;
                  case BinOp.Or:
                  case BinOp.Nullish:
                  case BinOp.Comma:
                    if (right.eq2(e)) return null;
                    break;
                  case BinOp.In:
                    if (isOxlint && left.tag() === ExprTag.PrivateIdentifier) return Outcome.Safe;
                    break arm3;
                  case BinOp.Instanceof:
                    break arm3;
                }
                if (isArithmetic(op)) return Outcome.Arithmetic;
                return Outcome.Safe;
              }
              return right.eq2(e) ? Outcome.Unsafe : Outcome.Safe;
            }
            case ExprKindTag.Cond:
              if (!kind.test.eq2(e)) return null;
              break;
            case ExprKindTag.Await:
              return null;
            case ExprKindTag.As:
            case ExprKindTag.AsConst:
            case ExprKindTag.Satisfies:
            case ExprKindTag.NonNull:
            case ExprKindTag.Instantiation:
              if (isOxlint) return null;
              break;
            case ExprKindTag.Assign: {
              const op = kind.op !== 255 ? (kind.op as BinOp) : null;
              const target = kind.target;
              if (kind.value.eq2(e)) {
                // Also the default value of a pattern in the target of an assignment.
                if (op === null) {
                  const tag = target.tag();
                  return tag === ExprTag.Object || tag === ExprTag.Array ? Outcome.Unsafe : Outcome.Safe;
                }
                if (op !== null && isArithmetic(op)) return Outcome.Arithmetic;
                return Outcome.Safe;
              }
              break;
            }
            case ExprKindTag.Call: {
              const call = kind.value;
              const isUnsafe = call.callee().eq2(e) && !call.isOptional();
              return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
            }
            case ExprKindTag.New:
              call = kind.value;
              break arm;
            case ExprKindTag.TaggedTemplate:
              call = kind.value;
              break arm;
            case ExprKindTag.Dot: {
              const { obj: obj2, chain: chain2 } = kind;
              obj = obj2;
              chain = chain2;
              break arm2;
            }
            case ExprKindTag.Index: {
              const { obj: obj2, chain: chain2 } = kind;
              obj = obj2;
              chain = chain2;
              break arm2;
            }
            case ExprKindTag.Spread: {
              if (isOxlint) {
                // In an array or among arguments, not among the children of a JSX element.
                const parent = parent2.parent();
                return parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Array ? Outcome.Unsafe : Outcome.Safe;
              }
              const isUnsafe = parent2.jsxContainerSpan() === null;
              return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
            }
            case ExprKindTag.Unary:
              if (kind.op === UnOp.Plus || kind.op === UnOp.Minus) return Outcome.Arithmetic;
              break;
          }
          return Outcome.Safe;
        }
        const isUnsafe = call.callee().eq2(e);
        return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
      }
      return obj.eq2(e) && chain !== Chain.Start ? Outcome.Unsafe : Outcome.Safe;
      break;
    }
    case NodeKind.Class: {
      const class_ = parent.value;
      return class_.extends()?.eq2(e) === true ? Outcome.Unsafe : Outcome.Safe;
    }
    case NodeKind.VarDecl: {
      const declaration = parent.value;
      const isUnsafe = isDestructuringPattern(declaration.pat());
      return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
    }
    case NodeKind.Param: {
      const param = parent.value;
      const isUnsafe = !isOxlint && param.default()?.eq2(e) === true && isDestructuringPattern(param.pat());
      return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
    }
    case NodeKind.PatProp: {
      const property = parent.value;
      const isUnsafe = property.default()?.eq2(e) === true && isDestructuringPattern(property.value());
      return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
    }
    case NodeKind.PatElem: {
      const element = parent.value;
      const pattern = element.pat();
      const isUnsafe = pattern !== null && isDestructuringPattern(pattern);
      return isUnsafe ? Outcome.Unsafe : Outcome.Safe;
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ForOf) return kind.expr.eq2(e) ? Outcome.Unsafe : Outcome.Safe;
      if (kind.kind === StmtKindTag.With) return kind.object.eq2(e) ? Outcome.Unsafe : Outcome.Safe;
      return Outcome.Safe;
    }
    default:
      return Outcome.Safe;
  }
}
