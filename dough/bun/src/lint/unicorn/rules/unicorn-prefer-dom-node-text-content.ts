"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Key, KeyKindTag, type Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace2 } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const INNER_TEXT_BIT: u32 = bitOfName("innerText");

/** Enforces the use of `.textContent` over `.innerText` for DOM nodes. */
export class PreferDomNodeTextContent implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-dom-node-text-content", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().membersNamed(["innerText"]).withPats([PatTag.Object]).props();
  }

  static new(given: Lasting<Json[]>): PreferDomNodeTextContent {
    return new PreferDomNodeTextContent();
  }

  start(file: File): true | null {
    return mentionsBit(file, INNER_TEXT_BIT) || null;
  }

  onExpr(member: Expr, cx: Pinned<Cx<PreferDomNodeTextContent>>): void {
    const name = member.memberName();
    if (name !== null && name.name.is("innerText") && !member.isJsxTagName() && !member.isInTypeQuery()) {
      // `innerText` skips text hidden by CSS and turns `<br>` into line breaks. `textContent` doesn't.
      cx.report(name, PREFER_TEXT_CONTENT)
        .fixDangerously(fixer => pinned(fixerReplace2(fixer, name, "textContent")))
        .drop();
    }
  }

  onPat(pat: Pat, cx: Pinned<Cx<PreferDomNodeTextContent>>): void {
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const properties = kind.value;
    for (const property of properties.each(PatProp)) {
      const span = innerTextKey(property.key(), cx.base.file);
      if (span === null) continue;
      cx.report(span, PREFER_TEXT_CONTENT).drop();
    }
  }

  onProp(prop: Prop, cx: Pinned<Cx<PreferDomNodeTextContent>>): void {
    const span = innerTextKey(prop.key(), cx.base.file);
    if (!(span !== null && !prop.isJsxAttribute())) return;
    const parent = prop.parent();
    if (parent.kind !== NodeKind.Expr) return;
    const object = parent.value;
    const kind = prop.kind();
    let isReported: boolean;
    if (kind === PropKind.Init) {
      isReported = object.isAssignmentTarget();
    } else if (kind === PropKind.Shorthand) {
      const parent = object.parent();
      done3: {
        if (parent.kind === NodeKind.Expr) {
          const assignment = parent.value;
          if (assignment.tag() === ExprTag.Assign && assignment.left()?.eq2(object) === true && !assignment.isAssignmentTarget()) {
            isReported = true;
            break done3;
          }
        }
        // Only directly on the left of an assignment.
        isReported = false;
      }
    } else {
      isReported = false;
    }
    if (isReported) cx.report(span, PREFER_TEXT_CONTENT).drop();
  }
}

const PREFER_TEXT_CONTENT: Message = Message.new("", "Prefer `.textContent` over `.innerText`.");

/** The key's span, if it's the identifier `innerText`. */
function innerTextKey(key: Key | null, file: File): Span | null {
  if (key === null) return null;
  const kind = key.kind;
  return kind.kind === KeyKindTag.Ident && kind.value.is("innerText") ? key.span(file) : null;
}
