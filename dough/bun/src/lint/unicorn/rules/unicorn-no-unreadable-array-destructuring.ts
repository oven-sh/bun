"use on demand";
"use among threads";
import { ExprExpr as Expr } from "../../../ahead.ts";
import type { Iter } from "../../ast/index.ts";
import { type Pat, PatElem, PatKindTag, PatTag } from "../../ast/pat.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallows destructuring values from an array in ways that are difficult to read. */
export class NoUnreadableArrayDestructuring implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-unreadable-array-destructuring", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withPats([PatTag.Array]).withExprs([ExprTag.Array]);
  }

  static new(given: Lasting<Json[]>): NoUnreadableArrayDestructuring {
    return new NoUnreadableArrayDestructuring();
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoUnreadableArrayDestructuring>>): void {
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Array) return;
    const elements = kind.value;
    const iterator: Pinned<Iter<PatElem>> = elements.iter();
    let len: i32 = 0;
    let hasRest: boolean = false;
    let hasConsecutiveHoles: boolean = false;
    let previous = Element.Value;
    for (let it: PatElem | null = iterator.next(PatElem); it !== null; it = iterator.next(PatElem)) {
      const pat2 = it.pat();
      const element = it.isRest() ? Element.Rest : pat2 !== null ? Element.Value : Element.Hole;
      if ((element as Element) === Element.Rest) {
        hasRest = true;
        continue;
      }
      len = (len + 1) | 0;
      hasConsecutiveHoles ||= (element as Element) === Element.Hole && previous === Element.Hole;
      previous = element;
    }
    if (hasConsecutiveHoles && (len >= 3 || hasRest)) cx.report(pat, NO_UNREADABLE_ARRAY_DESTRUCTURING).drop();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnreadableArrayDestructuring>>): void {
    const elements = e.asArray();
    if (elements === null) return;
    if (elements.getLen(Expr) < 3 || !e.isAssignmentTarget()) return;
    const iterator: Pinned<Iter<Expr>> = elements.iter();
    let len: i32 = 0;
    let hasRest: boolean = false;
    let hasConsecutiveHoles: boolean = false;
    let previous = Element.Value;
    for (let it: Expr | null = iterator.next(Expr); it !== null; it = iterator.next(Expr)) {
      const tag = it.tag();
      const element = tag === ExprTag.Spread ? Element.Rest : tag === ExprTag.Missing ? Element.Hole : Element.Value;
      if ((element as Element) === Element.Rest) {
        hasRest = true;
        continue;
      }
      len = (len + 1) | 0;
      hasConsecutiveHoles ||= (element as Element) === Element.Hole && previous === Element.Hole;
      previous = element;
    }
    if (hasConsecutiveHoles && (len >= 3 || hasRest)) cx.report(e, NO_UNREADABLE_ARRAY_DESTRUCTURING).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_UNREADABLE_ARRAY_DESTRUCTURING: Message = Message.new("", "Array destructuring may not contain consecutive ignored values.");

const enum Element {
  Hole,
  Value,
  Rest,
}
