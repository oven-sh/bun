"use on demand";
"use among threads";
import { unreachable } from "../../../../rust/core.ts";
import { partitionPoint, pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { Chain, type ExprId, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow non-null assertions after an optional chain expression. */
export class NoNonNullAssertedOptionalChain implements Value {
  static get META(): Pinned<Meta> {
    return Meta.typescript("no-non-null-asserted-optional-chain", Kind.Problem).getHasSuggestions().recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.NonNull]);
  }

  static new(given: Lasting<Json[]>): NoNonNullAssertedOptionalChain {
    return new NoNonNullAssertedOptionalChain();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNonNullAssertedOptionalChain>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.NonNull) return;
    const operand = kind.value;
    if (cx.base.file.language.isOxlint) {
      checkAsOxlint(e, operand, cx);
      return;
    }
    // `(x?.y)!` is reported at the chain, `x?.y!` at the assertion. `(x?.y!)!` gets both reports at the same
    // location, the outer one first.
    if (operand.isChainRoot()) {
      // The first `!` of `(x?.y)!!`.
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
      const nonNullEnds = e.file.hir.nonNullEnds;
      const nonNullEndsX = nonNullEnds.length === 0;
      let ends2: Lasting<[ExprId, u32][]>;
      if (nonNullEndsX) {
        ends2 = nonNullEnds;
      } else {
        const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < e.id);
        const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === e.id);
        ends2 = subarray(nonNullEnds, first, first + count);
      }
      const start2 = e.span().start;
      const assertion = 0 < ends2.length ? Span.new(start2, ends2[0][1]) : e.span();
      const end = assertion.end;
      const gone = pinned(
        cx
          .report(operand, NO_NON_NULL_OPTIONAL_CHAIN)
          .suggestBehaviorChange(SUGGEST_REMOVING_NON_NULL, [], fixer => pinned(fixerRemove(fixer, Span.new(Math.max(end - 1, 0), end)))),
      );
      gone.drop();
      if (operand.tag() === ExprTag.NonNull) {
        const assertion = operand.span();
        const end = assertion.end;
        const gone = pinned(
          cx
            .report(operand, NO_NON_NULL_OPTIONAL_CHAIN)
            .suggestBehaviorChange(SUGGEST_REMOVING_NON_NULL, [], fixer => pinned(fixerRemove(fixer, Span.new(Math.max(end - 1, 0), end)))),
        );
        gone.drop();
        return;
      }
      return;
    }
    if (e.isChainRoot()) {
      const parent = e.parent();
      if (!(parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.NonNull)) {
        const assertion = e.span();
        const end = assertion.end;
        const gone = pinned(
          cx
            .report(e, NO_NON_NULL_OPTIONAL_CHAIN)
            .suggestBehaviorChange(SUGGEST_REMOVING_NON_NULL, [], fixer => pinned(fixerRemove(fixer, Span.new(Math.max(end - 1, 0), end)))),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NON_NULL_OPTIONAL_CHAIN: Message = Message.new(
  "noNonNullOptionalChain",
  "Optional chain expressions can return undefined by design - using a non-null assertion is unsafe and wrong.",
);

const SUGGEST_REMOVING_NON_NULL: Message = Message.new("suggestRemovingNonNull", "You should remove the non-null assertion.");

/** Returns the end of the expression right before the last `?.` in the chain `e`. */
function endBeforeOptionalLink(e: Expr): u32 | null {
  let at = e.skipTypeWrappers();
  for (;;) {
    const kind = at.kind();
    let isOptional: boolean;
    let before: Expr;
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      isOptional = call.isOptional();
      before = call.callee();
    } else if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
      const obj = kind.obj;
      isOptional = at.isOptional();
      before = obj;
    } else {
      return null;
    }
    if (isOptional) return before.outerSpan().end;
    at = before.skipTypeWrappers();
  }
}

/**
 * oxlint 1.87's behavior: each `!` is reported separately, at its own position, and type-only wrappers are looked
 * through, so `(a?.b as T)!` is reported too.
 */
function checkAsOxlint(e: Expr, operand: Expr, cx: Pinned<Cx<NoNonNullAssertedOptionalChain>>): void {
  let inner = operand;
  while (!inner.isChainRoot()) {
    const kind = inner.kind();
    if (!(
      kind.kind === ExprKindTag.As ||
      kind.kind === ExprKindTag.AsConst ||
      kind.kind === ExprKindTag.Satisfies ||
      kind.kind === ExprKindTag.NonNull ||
      kind.kind === ExprKindTag.Instantiation
    ))
      break;
    const expr =
      kind.kind === ExprKindTag.As
        ? kind.expr
        : kind.kind === ExprKindTag.AsConst
          ? kind.value
          : kind.kind === ExprKindTag.Satisfies
            ? kind.expr
            : kind.kind === ExprKindTag.NonNull
              ? kind.value
              : kind.kind === ExprKindTag.Instantiation
                ? kind.expr
                : unreachable();
    inner = expr;
  }
  const isWholeChain = inner.isChainRoot();
  if (!isWholeChain && inner.chain() === Chain.No) return;
  // In `a?.b!.c` the `!` is inside the chain, so it only applies to `a?.b` when `a` exists.
  const last = isWholeChain || e.isChainRoot() ? e.span() : null;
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
  const spans: Lasting<Span[]> = last !== null ? [last] : [];
  for (const end of ends) {
    const assertion = Span.new(start, end[1]);
    const mark = Span.new(Math.max(assertion.end - 1, 0), assertion.end);
    const gone = pinned(
      cx
        .report(mark, NO_NON_NULL_OPTIONAL_CHAIN)
        .labelsWith(labels => {
          const link = endBeforeOptionalLink(inner);
          if (link !== null) {
            labels.push(Span.new(link, (link + 1) >>> 0), "optional chain used");
            return;
          }
        })
        .suggestBehaviorChange(SUGGEST_REMOVING_NON_NULL, [], fixer => pinned(fixerRemove(fixer, mark))),
    );
    gone.drop();
  }
  for (const assertion of spans) {
    const mark = Span.new(Math.max(assertion.end - 1, 0), assertion.end);
    const gone = pinned(
      cx
        .report(mark, NO_NON_NULL_OPTIONAL_CHAIN)
        .labelsWith(labels => {
          const link = endBeforeOptionalLink(inner);
          if (link !== null) {
            labels.push(Span.new(link, (link + 1) >>> 0), "optional chain used");
            return;
          }
        })
        .suggestBehaviorChange(SUGGEST_REMOVING_NON_NULL, [], fixer => pinned(fixerRemove(fixer, mark))),
    );
    gone.drop();
  }
}
