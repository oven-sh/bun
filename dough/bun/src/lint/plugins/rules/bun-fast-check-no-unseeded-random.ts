"use on demand";
"use among threads";
import type { Func } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { isGlobalReference, isImportFromModule, isImportSymbol } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FAST_CHECK: string = "fast-check";
const FAST_CHECK_BIT: u32 = bitOfName(FAST_CHECK);

/**
 * Disallow drawing random values inside the predicate of a fast-check property.
 *
 * See `fc.property()`, `fc.asyncProperty()` and `fc.sample()` in the fast-check documentation.
 */
export class FastCheckNoUnseededRandom implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "fast-check-no-unseeded-random", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): FastCheckNoUnseededRandom {
    return new FastCheckNoUnseededRandom();
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    if (!mentionsBit(file, FAST_CHECK_BIT)) return null;
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<FastCheckNoUnseededRandom, Pinned<AncestorMemo<true>>>>): void {
    const callee = e.callee();
    if (callee === null) return;
    const kind = callee.kind();
    const message =
      kind.kind === ExprKindTag.Dot && kind.name.name.is("random") && kind.obj.isIdent("Math")
        ? isGlobalReference(kind.obj)
          ? RANDOM
          : null
        : isFastCheckFunction(callee, ["sample"])
          ? SAMPLE
          : null;
    const inPredicate = (given: Node, parent: Node): true | null => {
      return parent.kind === NodeKind.Func && isPredicate(parent.value) ? true : null;
    };
    if (message !== null && cx.state.find({ kind: NodeKind.Expr, value: e }, inPredicate) !== null) cx.report(e, message).drop();
  }
}

const SAMPLE: Message = Message.new(
  "sample",
  "`sample()` ignores the seed of the run, so a failure cannot be replayed or shrunk. Make the value a parameter of the property.",
);

const RANDOM: Message = Message.new(
  "random",
  "`Math.random()` ignores the seed of the run, so a failure cannot be replayed or shrunk. Make the value a parameter of the property.",
);

/** True if `callee` is one of the fast-check functions `names`: `fc.sample`, or an imported `sample`. */
function isFastCheckFunction(callee: Expr, names: Lasting<string[]>): boolean {
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    return kind.name.name.isAny(names) && isImportFromModule(obj, FAST_CHECK);
  }
  if (kind.kind === ExprKindTag.Ident) return names.some(x => isImportSymbol(callee, FAST_CHECK, x));
  return false;
}

/** True if `func` is the last argument of `fc.property()` or `fc.asyncProperty()`. */
function isPredicate(func: Func): boolean {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return false;
  const e = owner.value;
  const expr = nodeAsExpr(e.parent());
  const call = expr !== null ? expr.asCall() : null;
  if (call === null) return false;
  const args = call.args().last(Expr);
  return args !== null && args.eq2(e) && isFastCheckFunction(call.callee(), ["property", "asyncProperty"]);
}
