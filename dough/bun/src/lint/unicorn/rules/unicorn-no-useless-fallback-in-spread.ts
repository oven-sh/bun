"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow useless fallback when spreading in object literals. */
export class NoUselessFallbackInSpread implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-useless-fallback-in-spread", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Or, BinOp.Nullish]);
  }

  static new(given: Lasting<Json[]>): NoUselessFallbackInSpread {
    return new NoUselessFallbackInSpread();
  }

  onBinary(e: Expr, cx: Pinned<Cx<NoUselessFallbackInSpread>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Binary) return;
    const left = kind.left;
    const kind2 = kind.right.kind();
    if (!(kind2.kind === ExprKindTag.Object && kind2.value.isEmpty(Prop))) return;
    const parent = e.parent();
    if (parent.kind !== NodeKind.Prop) return;
    const spread = parent.value;
    if (spread.kind() !== PropKind.Spread || spread.isJsxAttribute()) return;
    const gone = pinned(
      cx.report(spread, NO_USELESS_FALLBACK).fix((fixer): Pinned<Fix> | null => {
        const leftText = slice(fixer, left.outerSpan());
        return canFix(left) ? fixerReplace<Prop, Pinned<Buf>>(fixer, spread, concat(letters("..."), leftText)) : null;
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_USELESS_FALLBACK: Message = Message.new("", "Empty fallbacks in spreads are unnecessary");

function canFix(left: Expr): boolean {
  let at = left;
  for (;;) {
    const kind = at.kind();
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    at = kind.left;
  }
  const kind = at.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      return !name.isAny(["undefined", "NaN", "Infinity"]);
    }
    case ExprKindTag.Object:
    case ExprKindTag.Call:
    case ExprKindTag.Index:
      return true;
    case ExprKindTag.Dot:
      return at.isChainRoot() || !at.isPrivateMember();
    default:
      return at.isChainRoot();
  }
}
