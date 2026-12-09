"use on demand";
"use among threads";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { isInAppDir } from "../nextjs.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const HEAD_BIT: u32 = bitOfName("head");

/** Prevents the usage of the native `<head>` element inside a Next.js application. */
export class NoHeadElement implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-head-element", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoHeadElement {
    return new NoHeadElement();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, HEAD_BIT) || isInAppDir(file.path)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoHeadElement>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      if (jsx.tag()?.isIdent("head") === true) cx.report(jsx.openingSpan(), NO_HEAD_ELEMENT).drop();
    }
  }
}

const NO_HEAD_ELEMENT: Message = Message.new("", "Do not use `<head>` element. Use `<Head />` from `next/head` instead.");
