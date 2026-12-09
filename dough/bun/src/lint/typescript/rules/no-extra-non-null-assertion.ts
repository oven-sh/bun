"use on demand";
"use among threads";
import { partitionPoint, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { Chain, type ExprId, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow extra non-null assertions. */
export class NoExtraNonNullAssertion implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-extra-non-null-assertion", Kind.Problem).withFixable(Fixable.Code).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.NonNull]);
  }

  check(e: Expr, cx: Pinned<Cx<NoExtraNonNullAssertion>>): void {
    // All but the last `!` of `x!!!`.
    // oxlint points at the `!`.
    const isOxlint = cx.base.file.language.isOxlint;
    const all = e.file.hir.nonNullEnds;
    const x = all.length === 0;
    let ends: Lasting<[ExprId, u32][]>;
    if (x) {
      ends = all;
    } else {
      const first = partitionPoint(all, 0, all.length, it => it[0] < e.id);
      const count = partitionPoint(all, first, all.length, it => it[0] === e.id);
      ends = subarray(all, first, first + count);
    }
    const start = e.span().start;
    for (const end of ends) {
      const inner = Span.new(start, end[1]);
      const assertion = Span.new((inner.end - 1) >>> 0, inner.end);
      cx.report(isOxlint ? assertion : inner, NO_EXTRA_NON_NULL_ASSERTION)
        .fix(fixer => pinned(fixerRemove(fixer, assertion)))
        .drop();
    }
    const parent2 = e.parent();
    if (parent2.kind !== NodeKind.Expr) return;
    const parent = parent2.value;
    const kind = parent.kind();
    let isExtra: boolean;
    matched: {
      let obj: Expr;
      let chain: Chain;
      switch (kind.kind) {
        case ExprKindTag.Call: {
          const call = kind.value;
          isExtra = call.isOptional() && call.callee().eq2(e);
          break matched;
        }
        case ExprKindTag.Dot: {
          const { obj: obj2, chain: chain2 } = kind;
          obj = obj2;
          chain = chain2;
          break;
        }
        case ExprKindTag.Index: {
          const { obj: obj2, chain: chain2 } = kind;
          obj = obj2;
          chain = chain2;
          break;
        }
        case ExprKindTag.NonNull:
          isExtra = true;
          break matched;
        default:
          isExtra = false;
          break matched;
      }
      isExtra = chain === Chain.Start && obj.eq2(e);
    }
    // `(a?.b!)!` has a `ChainExpression` between the two.
    if (!isExtra || e.isChainRoot()) return;
    const end = e.span().end;
    const assertion = Span.new((end - 1) >>> 0, end);
    cx.report(isOxlint ? assertion : e.span(), NO_EXTRA_NON_NULL_ASSERTION)
      .fix(fixer => pinned(fixerRemove(fixer, assertion)))
      .drop();
  }

  static new(given: Lasting<Json[]>): NoExtraNonNullAssertion {
    return new NoExtraNonNullAssertion();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoExtraNonNullAssertion>>): void {
    this.check(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_EXTRA_NON_NULL_ASSERTION: Message = Message.new("noExtraNonNullAssertion", "Forbidden extra non-null assertion.");
