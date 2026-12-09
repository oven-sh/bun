"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { isSame } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { unicornConcat } from "../unicorn.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows member access from `await` expressions. */
export class NoAwaitExpressionMember implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-await-expression-member", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]);
  }

  static new(given: Lasting<Json[]>): NoAwaitExpressionMember {
    return new NoAwaitExpressionMember();
  }

  onExpr(awaited: Expr, cx: Pinned<Cx<NoAwaitExpressionMember>>): void {
    // `(await a).b`, not `((await a)).b`
    const parent = awaited.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const memberExpr = parent.value;
    if (memberExpr.object()?.eq2(awaited) !== true) return;
    const rest = awaited.parens();
    if (rest.length !== 1) return;
    const gone = pinned(
      cx.report(memberExpr, NO_AWAIT_EXPRESSION_MEMBER).fixDangerously((fixer): [Pinned<Fix>, Pinned<Fix>] | null => {
        const memberExprParent = memberExpr.parent();
        if (memberExprParent.kind !== NodeKind.VarDecl) return null;
        const parent = memberExprParent.value;
        if (memberExpr.isInOptionalChain() || memberExpr.isParenthesized() || parent.ty() !== null) return null;
        const ident = parent.pat().asIdent();
        if (ident === null) return null;
        const name = ident.bytes();
        const kind = memberExpr.kind();
        let replacement: Pinned<Buf>;
        if (kind.kind === ExprKindTag.Index && kind.index.tag() === ExprTag.Number && !kind.index.isParenthesized()) {
          // `const a = (await b())[0]` becomes `const [a] = await b()`
          const text = kind.index.text();
          if (text.length === 1 && text[0] === ch("0")) replacement = unicornConcat([letters("["), name, letters("]")]);
          else if (text.length === 1 && text[0] === ch("1")) replacement = unicornConcat([letters("[, "), name, letters("]")]);
          else return null;
        } else if (kind.kind === ExprKindTag.Dot && isSame(kind.name.bytes(), name)) {
          // `const a = (await b()).a` becomes `const {a} = await b()`
          replacement = unicornConcat([letters("{"), name, letters("}")]);
        } else {
          return null;
        }
        const innerText = slice(fixer, awaited.outerSpan().shrink(1, 1));
        return [fixerReplace(fixer, parent.pat(), replacement), fixerReplace(fixer, memberExpr, innerText)];
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_AWAIT_EXPRESSION_MEMBER: Message = Message.new("", "Do not access a member directly from an await expression.");
