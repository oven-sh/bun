"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiLower, isAsciiUpper, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { isLowercaseChar, isUppercaseChar } from "../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectArray, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { asJsxElement, getElementType } from "../jsx.ts";
import { isJsx, isReactFunctionCall } from "../react.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsStr, jsonGet } from "../../../sema/json.ts";

/** Disallow certain elements */
export class ForbidElements implements Value {
  constructor(
    /** Each element with its message. If a name is repeated, the last entry counts. */
    readonly forbid: Pinned<Vec<[Bytes, string | null]>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "forbid-elements", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  /** `{ forbid: ["a", { element: "b", message }] }` */
  static new(options: Lasting<Json[]>): ForbidElements {
    const all = objectArray(optionsObject(options, 0), "forbid");
    const forbid = pinned(new Vec<[Bytes, string | null]>());
    for (const item of all) {
      const f = (json: Json): [Bytes, string | null] | null => {
        const json2 = jsonGet(json, letters("message"));
        const bytes = json2 !== null ? jsonAsStr(json2) : null;
        const message = bytes !== null ? asUtf8(bytes) : null;
        const str = jsonAsStr(json);
        let bytes2: Bytes | null;
        if (str !== null) {
          bytes2 = str;
        } else {
          const f = (): Bytes | null => {
            const json2 = jsonGet(json, letters("element"));
            if (json2 === null) return null;
            return jsonAsStr(json2);
          };
          bytes2 = f();
        }
        if (bytes2 === null) return null;
        return [kept(bytes2), message];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      forbid.push(f2);
    }
    return new ForbidElements(forbid);
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    if (!mentionsCreateElement(file)) return on.copy();
    return on.callsNamed(["createElement"]);
  }

  start(file: File): Bytes | null {
    "use inline";
    if (this.forbid.length === 0) return null;
    // oxlint only checks files that can contain JSX, and its only pragma is `React`.
    if (file.language.isOxlint) return isJsx(file) ? letters("React") : null;
    return mentionsCreateElement(file) ? getFromContext(file) : letters("React");
  }

  onExpr(e: Expr, cx: Pinned<Cx<ForbidElements, Bytes>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      const jsx = asJsxElement(e);
      if (jsx !== null) {
        const name = jsx.tag();
        if (name !== null) {
          // oxlint gets the element type from the jsx-a11y settings.
          const element: Cow<Bytes, Pinned<Buf>> = cx.base.file.language.isOxlint
            ? getElementType(cx.base.file, jsx)
            : { kind: CowKind.Borrowed, value: name.text() };
          this.addDiagnosticIfInvalidElement(cowDeref_U8s(element), name.span(), cx);
          return;
        }
      }
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  withCall(e: Expr, cx: Pinned<Cx<ForbidElements, Bytes>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const call = e.asCall();
    if (call === null) return;
    // oxlint treats every `createElement(..)` as React's.
    const createsElement = isOxlint ? isReactFunctionCall(call, "createElement") : isCreateElement(e, cx.state);
    if (!createsElement) return;
    // oxlint's AST keeps parentheses as nodes.
    const it = call.args().first(Expr);
    if (!(it !== null && !it.isChainRoot() && !(isOxlint && it.isParenthesized()))) return;
    const kind = it.kind();
    arm: {
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          const wtf8FirstCodepoint2 = wtf8FirstCodepoint(name.bytes());
          const c = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
          if (c !== null && ((isOxlint ? isUppercaseChar(c) : isAsciiUpper(c)) || c === ch("_"))) {
            // `/^[A-Z_]/`
            // `/^[a-z][^.]*$/`
            // upstream tests `String(value)` of every `Literal`, and uses a member expression's source text.
            this.addDiagnosticIfInvalidElement(name.bytes(), it.span(), cx);
            // oxlint checks Unicode case.
            return;
          }
          break;
        }
        case ExprKindTag.String: {
          const name = kind.value;
          const wtf8FirstCodepoint2 = wtf8FirstCodepoint(name.bytes());
          const c = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
          if (c !== null && (isOxlint ? isLowercaseChar(c) : isAsciiLower(c)) && !containsChar(name.bytes(), ch("."))) {
            this.addDiagnosticIfInvalidElement(name.bytes(), it.span(), cx);
            return;
          }
          break;
        }
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
        case ExprKindTag.Index:
          if (!isOxlint) break arm;
          break;
        case ExprKindTag.Dot: {
          if (!isOxlint) break arm;
          const { obj, name } = kind;
          if (!it.isPrivateMember()) {
            const object = getInnerExpression(obj).asIdent();
            if (object !== null) {
              this.addDiagnosticIfInvalidElement(concat(object.bytes(), letters("."), name.bytes()).bytes(), it.span(), cx);
              return;
            }
            return;
          }
          break;
        }
      }
      return;
    }
    this.addDiagnosticIfInvalidElement(it.text(), it.span(), cx);
  }

  addDiagnosticIfInvalidElement(name: Bytes, span: Span, cx: Pinned<Cx<ForbidElements, Bytes>>): void {
    const all = this.forbid.all();
    let found: [Bytes, string | null] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item[0], name)) {
        found = item;
        break;
      }
    }
    if (found === null) return;
    const message = found[1];
    // oxlint shows the message as the help text.
    if (cx.base.file.language.isOxlint) {
      cx.report(span, FORBID_ELEMENTS)
        .data<Pinned<Buf>>("element", Buf.of(name))
        .helpWith(() => message ?? "")
        .drop();
      return;
    }
    // upstream's table is a plain object, where assigning `__proto__` doesn't add a key.
    if (isText(name, "__proto__")) return;
    if (message !== null && message !== "") {
      cx.report(span, FORBIDDEN_ELEMENT_MESSAGE).data<Pinned<Buf>>("element", Buf.of(name)).data("message", message).drop();
    } else {
      cx.report(span, FORBIDDEN_ELEMENT).data<Pinned<Buf>>("element", Buf.of(name)).drop();
    }
  }
}

const FORBIDDEN_ELEMENT: Message = Message.new("forbiddenElement", "<{{element}}> is forbidden");
const FORBIDDEN_ELEMENT_MESSAGE: Message = Message.new("forbiddenElement_message", "<{{element}}> is forbidden, {{message}}");
const FORBID_ELEMENTS: Message = Message.new("", "<{{element}}> is forbidden.");

/** True if the file can contain a `createElement` call. For upstream `a.#createElement()` is one. */
function mentionsCreateElement(file: File): boolean {
  return mentionsBit(file, CREATE_ELEMENT_BIT_2) || (!file.language.isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT));
}
