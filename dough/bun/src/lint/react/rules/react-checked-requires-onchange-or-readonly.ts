"use on demand";
"use among threads";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { Pulled, pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticName } from "../../oxlint/ast-util.ts";
import { asJsxElement, getElementType, getJsxAttributeName } from "../jsx.ts";
import { isCreateElementCall } from "../react.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CHECKED_BIT: u32 = bitOfName("checked");

/** Enforce using `onChange` or `readonly` attribute when `checked` is used. */
export class CheckedRequiresOnchangeOrReadonly implements Value {
  constructor(
    readonly ignoreMissingProperties: boolean,
    readonly ignoreExclusiveCheckedAttribute: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "checked-requires-onchange-or-readonly", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): CheckedRequiresOnchangeOrReadonly {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new CheckedRequiresOnchangeOrReadonly(
      objectBoolOr(options2, "ignoreMissingProperties", false),
      objectBoolOr(options2, "ignoreExclusiveCheckedAttribute", false),
    );
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    if (!mentionsBit(file, CREATE_ELEMENT_BIT_2)) return on.copy();
    return on.callsNamed(["createElement"]);
  }

  start(file: File): Bytes | null {
    const needsPragma = !file.language.isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT_2);
    return mentionsBit(file, CHECKED_BIT) ? (needsPragma ? getFromContext(file) : NOTHING) : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<CheckedRequiresOnchangeOrReadonly, Bytes>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  jsx(e: Expr, cx: Pinned<Cx<CheckedRequiresOnchangeOrReadonly, Bytes>>): void {
    const self = this;
    const jsx2 = asJsxElement(e);
    if (!(jsx2 !== null && !jsx2.attrs().isEmpty(Prop))) return;
    // oxlint gets the element type from the jsx-a11y settings.
    const isInput = cx.base.file.language.isOxlint
      ? isText(cowDeref_U8s(getElementType(cx.base.file, jsx2)), "input")
      : jsx2.tag()?.isIdent("input") === true;
    if (isInput) {
      // For oxlint the last `checked` counts.
      const iterator: Pinned<Iter<Prop>> = jsx2.attrs().iter();
      self.checkAttributesAndReport(
        jsx2.openingSpan(),
        new Pulled<[Prop, Bytes]>(
          [],
          (function* (): Generator<[Prop, Bytes]> {
            for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
              const f = (it: Prop): [Prop, Bytes] | null => {
                const jsxAttributeName = getJsxAttributeName(it);
                if (jsxAttributeName === null) return null;
                return [it, jsxAttributeName];
              };
              const prop = f(next);
              if (prop === null) continue;
              yield prop;
            }
          })(),
        ),
        true,
        cx,
      );
    }
  }

  withCall(e: Expr, cx: Pinned<Cx<CheckedRequiresOnchangeOrReadonly, Bytes>>): void {
    const self = this;
    const call = e.asCall();
    if (call === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's AST has a node for parentheses.
    const arguments_ = call.args();
    const expr = arguments_.first(Expr);
    const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
    const name = expr2 !== null ? expr2.asString() : null;
    if (!(name !== null && name.is("input"))) return;
    // oxlint accepts any `createElement` except `document.createElement`.
    const isCreation = isOxlint ? isCreateElementCall(call) : isCreateElement(e, cx.state);
    if (isCreation) {
      const expr = arguments_.get(1, Expr);
      const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
      const exprKind = expr2 !== null ? expr2.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Object) {
        const properties = exprKind.value;
        const iterator: Pinned<Iter<Prop>> = properties.iter();
        self.checkAttributesAndReport(
          e.span(),
          new Pulled<[Prop, Bytes]>(
            [],
            (function* (): Generator<[Prop, Bytes]> {
              for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
                const f = (it: Prop): [Prop, Bytes] | null => {
                  const key = it.key();
                  let bytes: Bytes | null;
                  if (key !== null) {
                    if (isOxlint) {
                      // oxlint also accepts `"checked"`, but not `[checked]`.
                      const name = staticName(key);
                      bytes = name !== null ? name.bytes() : null;
                    } else {
                      bytes = nameOfKey(key);
                    }
                  } else {
                    bytes = null;
                  }
                  if (bytes === null) return null;
                  return [it, bytes];
                };
                const prop = f(next);
                if (prop === null) continue;
                yield prop;
              }
            })(),
          ),
          false,
          cx,
        );
      }
    }
  }

  /** upstream's `checkAttributesAndReport`. `props`: the attributes or properties with their names. */
  checkAttributesAndReport(
    node: Span,
    props: Pulled<[Prop, Bytes]>,
    lastCheckedCounts: boolean,
    cx: Pinned<Cx<CheckedRequiresOnchangeOrReadonly, Bytes>>,
  ): void {
    let checked: Prop | null = null;
    let defaultChecked: Prop | null = null;
    let isMissingProperty: boolean = true;
    while (!!props.has()) {
      const [prop, name] = props.take();
      if (isText(name, "checked") && (lastCheckedCounts || checked === null)) checked = prop;
      else if (isText(name, "defaultChecked") && defaultChecked === null) defaultChecked = prop;
      else if (isText(name, "onChange") || isText(name, "readOnly")) isMissingProperty = false;
    }
    if (checked === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint reports `checked`.
    const at = isOxlint ? checked.span() : node;
    if (!this.ignoreExclusiveCheckedAttribute) {
      const defaultChecked2 = defaultChecked;
      if (defaultChecked2 !== null) {
        const gone = pinned(
          cx.report(at, isOxlint ? OXLINT_EXCLUSIVE_CHECKED_ATTRIBUTE : EXCLUSIVE_CHECKED_ATTRIBUTE).labelsWith(labels => {
            labels.push(defaultChecked2, "");
          }),
        );
        gone.drop();
      }
    }
    if (!this.ignoreMissingProperties && isMissingProperty) cx.report(at, isOxlint ? OXLINT_MISSING_PROPERTY : MISSING_PROPERTY).drop();
  }
}

const MISSING_PROPERTY: Message = Message.new("missingProperty", "`checked` should be used with either `onChange` or `readOnly`.");

const EXCLUSIVE_CHECKED_ATTRIBUTE: Message = Message.new(
  "exclusiveCheckedAttribute",
  "Use either `checked` or `defaultChecked`, but not both.",
);

const OXLINT_MISSING_PROPERTY: Message = Message.new("", "`checked` should be used with either `onChange` or `readOnly`.");
const OXLINT_EXCLUSIVE_CHECKED_ATTRIBUTE: Message = Message.new("", "Use either `checked` or `defaultChecked`, but not both.");
