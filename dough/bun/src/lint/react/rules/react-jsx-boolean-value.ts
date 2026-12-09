"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { type Key, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove } from "../../fix.ts";
import { objectBoolOr, objectStrings, optionsObject, optionsStr } from "../../options.ts";
import { isJsx } from "../react.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce boolean attributes notation in JSX */
export class JsxBooleanValue implements Value {
  constructor(
    /** True for `"always"`, false for `"never"`. */
    readonly isAlways: boolean,
    /** The `never` list with `"always"`, the `always` list with `"never"`. */
    readonly exceptions: Pinned<Vec<Bytes>>,
    readonly assumeUndefinedIsFalse: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-boolean-value", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  /** `["always", { never: ["a"], assumeUndefinedIsFalse }]` */
  static new(options: Lasting<Json[]>): JsxBooleanValue {
    const isAlways = optionsStr(options, 0) === "always";
    const options2 = optionsObject(options, 1);
    const exceptions = pinned(objectStrings(options2, isAlways ? "never" : "always"));
    return new JsxBooleanValue(
      isAlways,
      mappedList<string, Bytes>(exceptions.all(), item => bytesNear(item)),
      objectBoolOr(options2, "assumeUndefinedIsFalse", false),
    );
  }

  start(file: File): true | null {
    return isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxBooleanValue>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    for (const attribute of jsx.attrs().each(Prop)) {
      if (attribute.kind() === PropKind.Spread) continue;
      // A `true` or `false` after the `=` is always in braces.
      const attributeExpr = attribute.value();
      const exprTag = attributeExpr !== null ? attributeExpr.tag() : null;
      let boolean_: boolean | null;
      if (exprTag === null) boolean_ = null;
      else if (exprTag !== null && exprTag === ExprTag.True) boolean_ = true;
      else if (exprTag !== null && exprTag === ExprTag.False && this.assumeUndefinedIsFalse) boolean_ = false;
      else continue;
      const attributeKey = attribute.key();
      if (attributeKey === null) continue;
      const f = (key: Key): [Key, Bytes] | null => {
        const name = key.getName();
        if (name === null) return null;
        return [key, name.bytes()];
      };
      const attributeKeyF = f(attributeKey);
      if (attributeKeyF === null) continue;
      const [key, name] = attributeKeyF;
      // For `a:b` upstream uses the node `b` as the name, which never matches a list entry.
      const isNamespaced = containsChar(name, ch(":"));
      const isException = !isNamespaced && this.exceptions.all().some(x => isSame(x, name));
      // True if this attribute has to spell out its value.
      const isAlways = this.isAlways !== isException;
      // oxlint skips `a:b`.
      if (isAlways !== (boolean_ === null) || (isOxlint && isNamespaced)) continue;
      const ident = key.span(cx.base.file);
      const whole = attribute.span();
      const afterName = Span.after(ident, whole.end);
      // oxlint has its own messages, and reports the `={true}` that should be omitted.
      let message: Message;
      let at: Span;
      let removed: Span | null;
      if (boolean_ === null && !isOxlint) {
        message = SET_BOOLEAN;
        at = ident;
        removed = null;
      } else if (boolean_ === null && isOxlint) {
        message = BOOLEAN_VALUE_ALWAYS;
        at = ident;
        removed = null;
      } else if (boolean_ !== null && boolean_ && !isOxlint) {
        message = OMIT_BOOLEAN;
        at = whole;
        removed = afterName;
      } else if (boolean_ !== null && boolean_ && isOxlint) {
        message = BOOLEAN_VALUE;
        at = afterName;
        removed = afterName;
      } else if (boolean_ !== null && !boolean_ && !isOxlint) {
        message = OMIT_PROP_AND_BOOLEAN;
        at = whole;
        removed = whole;
      } else {
        message = BOOLEAN_VALUE_UNDEFINED_FALSE;
        at = whole;
        removed = whole;
      }
      const removed2 = removed;
      const displayName = isNamespaced ? letters("[object Object]") : name;
      const gone = pinned(
        cx
          .report(at, message)
          .data(isOxlint ? "attr" : "propName", displayName)
          .fix((fixer): Pinned<Fix> => {
            if (removed2 !== null) return pinned(fixerRemove(fixer, removed2));
            return pinned(fixerInsertAfter(fixer, ident, "={true}"));
          }),
      );
      gone.drop();
    }
  }
}

const OMIT_BOOLEAN: Message = Message.new("omitBoolean", "Value must be omitted for boolean attribute `{{propName}}`");
const SET_BOOLEAN: Message = Message.new("setBoolean", "Value must be set for boolean attribute `{{propName}}`");
const OMIT_PROP_AND_BOOLEAN: Message = Message.new("omitPropAndBoolean", "Value must be omitted for `false` attribute: `{{propName}}`");
const BOOLEAN_VALUE: Message = Message.new("", 'Value must be omitted for boolean attribute "{{attr}}"');
const BOOLEAN_VALUE_ALWAYS: Message = Message.new("", 'Value must be set for boolean attribute "{{attr}}"');
const BOOLEAN_VALUE_UNDEFINED_FALSE: Message = Message.new("", 'Value must be omitted for `false` attribute "{{attr}}"');
