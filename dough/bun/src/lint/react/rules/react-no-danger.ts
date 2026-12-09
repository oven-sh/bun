"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { Minimatch } from "../../glob.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { staticName } from "../../oxlint/ast-util.ts";
import { asJsxElement, getJsxElementName } from "../jsx.ts";
import { isCreateElementCall, isJsx } from "../react.ts";
import { DANGEROUSLY_SET_INNER_HTML_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { isDomComponent } from "../util-jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow usage of dangerous JSX properties. */
export class NoDanger implements Value {
  constructor(readonly customComponentNames: Pinned<Vec<Minimatch>>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-danger", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoDanger {
    const names = pinned(objectStrings(optionsObject(options, 0), "customComponentNames"));
    return new NoDanger(mappedList<string, Minimatch>(names.all(), item => Minimatch.new(bytesNear(item))));
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // oxlint also checks the props passed to `createElement`.
    if (!file.language.isOxlint || !mentionsBit(file, CREATE_ELEMENT_BIT_2)) return on.copy();
    return on.callsNamed(["createElement"]);
  }

  start(file: File): true | null {
    if ((file.language.isOxlint && !isJsx(file)) || !mentionsBit(file, DANGEROUSLY_SET_INNER_HTML_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDanger>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      const jsx = asJsxElement(e);
      if (jsx === null) return;
      const all = pinned(new Vec<Prop>());
      for (const it of jsx.attrs().each(Prop)) {
        if (it.key()?.is("dangerouslySetInnerHTML") !== true) continue;
        all.push(it);
      }
      const dangerous = all.all();
      const first = dangerous.length > 0 ? dangerous[0].key() : null;
      if (first === null) return;
      // oxlint checks every element, and reports the first attribute's name.
      if (cx.base.file.language.isOxlint) {
        cx.report(first.span(cx.base.file), NO_DANGER).drop();
        return;
      }
      if (isDomComponent(jsx) || this.isCustomComponent(jsx)) {
        for (const attribute of dangerous) cx.report(attribute.span(), DANGEROUS_PROP).data("name", "dangerouslySetInnerHTML").drop();
        return;
      }
      return;
    }
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call !== null && isCreateElementCall(call)) {
        const args = call.args().get(1, Expr);
        const expr2 = args !== null && !args.isParenthesized() ? args : null;
        const exprKind = expr2 !== null ? expr2.kind() : null;
        if (exprKind !== null && exprKind.kind === ExprKindTag.Object) {
          const properties = exprKind.value;
          for (const it of properties.each(Prop)) {
            const key = it.key();
            if (key === null) continue;
            if (staticName(key)?.is("dangerouslySetInnerHTML") !== true) continue;
            cx.report(key.innerSpan(cx.base.file), NO_DANGER).drop();
          }
        }
      }
    }
  }

  /** `enableCheckingCustomComponent` */
  isCustomComponent(jsx: Jsx): boolean {
    if (this.customComponentNames.length === 0) return false;
    const name = functionName(jsx);
    return name !== null && this.customComponentNames.all().some(x => x.matches(cowDeref_U8s(name)));
  }
}

const DANGEROUS_PROP: Message = Message.new("dangerousProp", "Dangerous property '{{name}}' found");
const NO_DANGER: Message = Message.new("", "Do not use `dangerouslySetInnerHTML` prop");

/** `functionName`. `null` for `<a:b>`, where upstream has a node instead of a string. */
function functionName(jsx: Jsx): Cow<Bytes, Pinned<Buf>> | null {
  const tag = jsx.tag();
  if (tag === null) return null;
  const kind = tag.kind();
  if (kind.kind === ExprKindTag.String) {
    const name = kind.value;
    if (containsChar(name.bytes(), ch(":"))) return null;
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.tag() === ExprTag.Dot) {
      // Upstream reads the `name` of an `object` that has none.
      return { kind: CowKind.Owned, value: pinned(concat(letters("undefined."), name.bytes())) };
    }
  }
  return getJsxElementName(jsx);
}
