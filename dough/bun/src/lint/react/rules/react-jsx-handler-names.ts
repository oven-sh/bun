"use on demand";
"use among threads";
import { Buf, charIn, stripPrefix, stripPrefixBytes, textOf } from "../../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiUpper,
  isText,
  kept,
  startsWithText,
} from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orNull, orderOf } from "../../../../rust/core.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { Ptr, aim, aimed } from "../../../../rust/pointers.ts";
import { isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, mappedList, partitionPoint, pinned, reversePart } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, subarray } from "dough";
import { indexOfAny, indexOfCharUsize, lastIndexOf, split, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { isJsWhitespace, trimUnicodeWhitespace, withoutJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { wtf8CodepointAt } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import { FnBodyKind, Prop } from "../../ast/decl.ts";
import { type Expr, type ExprKind, ExprKindTag, type Jsx, getValueOfExprKind_2 } from "../../ast/expr.ts";
import { slice, span as astSpan } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import type { Cx, Report } from "../../context.ts";
import { Minimatch } from "../../glob.ts";
import { objectBoolOr, objectGet, objectStrings, optionsObject } from "../../options.ts";
import { globMatch } from "../../oxlint/text.ts";
import { AttributeValueKind, getJsxElementName, getPropValue } from "../jsx.ts";
import { stringOf } from "../util-version.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsStr, jsonEq, jsonIsTruthy } from "../../../sema/json.ts";

class ToColonsOfTextSearchCache extends Ptr<Pinned<Vec<[u32, u32]>> | null> {
  constructor(private readonly it: Pinned<TextSearchCache>) {
    super();
  }

  get(): Pinned<Vec<[u32, u32]>> | null {
    return this.it.colons;
  }

  set(x: Pinned<Vec<[u32, u32]>> | null): void {
    this.it.colons = x;
  }
}

class ToDotsOfTextSearchCache extends Ptr<Pinned<Vec<[u32, u32]>> | null> {
  constructor(private readonly it: Pinned<TextSearchCache>) {
    super();
  }

  get(): Pinned<Vec<[u32, u32]>> | null {
    return this.it.dots;
  }

  set(x: Pinned<Vec<[u32, u32]>> | null): void {
    this.it.dots = x;
  }
}

/** Enforce event handler naming conventions in JSX */
export class JsxHandlerNames implements Value {
  constructor(
    readonly checkInlineFunctions: boolean,
    readonly checkLocalVariables: boolean,
    /** If empty, prop names aren't checked. */
    readonly eventHandlerPropPrefixes: Inline<Pinned<Vec<Bytes>>>,
    /** If empty, handler names aren't checked. */
    readonly eventHandlerPrefixes: Inline<Pinned<Vec<Bytes>>>,
    readonly ignoreComponentNames: Inline<Pinned<Vec<Bytes>>>,
    /** `null` if `Rule.validate` rejected the options, in which case the rule doesn't run. */
    readonly upstreamOptions: UpstreamOptions | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-handler-names", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxHandlerNames {
    const options2 = optionsObject(options, 0);
    const key = "eventHandlerPropPrefix";
    const default_ = "on";
    const value = objectGet(options2, key);
    const prefixes =
      value !== null && value.kind === JsonKind.Bool && !value.value
        ? NOTHING
        : value !== null
          ? (jsonAsStr(value) ?? bytesNear(default_))
          : bytesNear(default_);
    const iterator = split(prefixes, letters("|"));
    const eventHandlerPropPrefixes = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const rest = trimUnicodeWhitespace(next);
      if (rest.length === 0) continue;
      eventHandlerPropPrefixes.push(kept(rest));
    }
    const checkInlineFunctions = objectBoolOr(options2, "checkInlineFunction", false);
    const checkLocalVariables = objectBoolOr(options2, "checkLocalVariables", false);
    const x = eventHandlerPropPrefixes.length === 0;
    let bytess: Pinned<Vec<Bytes>>;
    if (x) {
      bytess = new Vec<Bytes>();
    } else {
      const key = "eventHandlerPrefix";
      const default2 = "handle";
      // `"a|b"`, or `false` for no prefixes.
      const value = objectGet(options2, key);
      const prefixes =
        value !== null && value.kind === JsonKind.Bool && !value.value
          ? NOTHING
          : value !== null
            ? (jsonAsStr(value) ?? bytesNear(default2))
            : bytesNear(default2);
      const iterator = split(prefixes, letters("|"));
      const vec = pinned(new Vec<Bytes>());
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        const rest = trimUnicodeWhitespace(next);
        if (rest.length === 0) continue;
        vec.push(kept(rest));
      }
      bytess = vec;
    }
    const list = mappedList<string, Bytes>(objectStrings(options2, "ignoreComponentNames").all(), item => bytesNear(item));
    const upstreamOptions: UpstreamOptions | null = orNull(() => UpstreamOptions.new(options2), ThrownValidatorSyntaxError);
    return new JsxHandlerNames(
      checkInlineFunctions,
      checkLocalVariables,
      eventHandlerPropPrefixes.moved(),
      /* eventHandlerPrefixes */ bytess.moved(),
      /* ignoreComponentNames */ list.moved(),
      upstreamOptions,
    );
  }

  static validate(options: Lasting<Json[]>): void {
    "use inline";
    try {
      UpstreamOptions.new(optionsObject(options, 0));
    } catch (e) {
      if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
      throw new ThrownVecU8(Buf.ofText(e.error.message));
    }
  }

  start(this: Pinned<JsxHandlerNames>, file: File): Pinned<TextSearchCache> | null {
    // If the prop prefixes are empty, so are the handler prefixes.
    const hasPrefixes = this.eventHandlerPropPrefixes.length !== 0;
    const upstreamOptions = this.upstreamOptions;
    if (upstreamOptions === null) return null;
    const hasRegexes = upstreamOptions.regexes !== null;
    return hasPrefixes || (!file.language.isOxlint && hasRegexes) ? TextSearchCache.default() : null;
  }

  onExpr(this: Pinned<JsxHandlerNames>, e: Expr, cx: Pinned<Cx<Pinned<JsxHandlerNames>, Pinned<TextSearchCache>>>): void {
    this.check(e, cx);
  }

  check(this: Pinned<JsxHandlerNames>, e: Expr, cx: Pinned<Cx<Pinned<JsxHandlerNames>, Pinned<TextSearchCache>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const upstreamOptions = this.upstreamOptions;
    if (upstreamOptions === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const upstreamOptionsRegexes = upstreamOptions.regexes;
    const regexes = upstreamOptionsRegexes !== null && !isOxlint ? upstreamOptionsRegexes : null;
    let isIgnored: boolean | null = null;
    for (const attribute of jsx.attrs().each(Prop)) {
      const propValue = getPropValue(attribute);
      if (!(propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer)) continue;
      const valueExpr = propValue.value;
      let handler: [HandlerName, Span, boolean] | null;
      if (isOxlint) {
        handler = this.handler(valueExpr);
      } else {
        // For upstream the name is a node's source text, whatever the node is.
        const upstreamOptionsSpan = upstreamOptions.handler(valueExpr);
        handler =
          upstreamOptionsSpan !== null ? [{ kind: HandlerNameKind.Text, value: upstreamOptionsSpan }, upstreamOptionsSpan, false] : null;
      }
      if (handler === null) continue;
      const [handlerName, handlerSpan, isPropsHandler] = handler;
      const key = attribute.key();
      if (key === null) continue;
      const keyName = key.getName();
      const bytes = keyName !== null ? keyName.bytes() : null;
      const name = bytes ?? NOTHING;
      const parts = splitOnceChar(name, ch(":"));
      let propKey: Bytes;
      done: {
        if (parts !== null) {
          const local = parts[1];
          if (isOxlint) {
            // For `a:b` oxlint uses `b`.
            propKey = local;
            break done;
          }
        }
        if (parts !== null) {
          // upstream has the node for `b` there, and converts it to a string.
          propKey = letters("[object Object]");
        } else {
          propKey = name;
        }
      }
      const propKey2 = propKey;
      // Any function can be a `ref`.
      if (isText(propKey2, "ref")) continue;
      const propIsEventHandler = regexes !== null ? regexes.propEventHandler.test(propKey2) : this.matchEventHandlerPropsName(propKey2);
      let isHandlerNameCorrect: boolean | null;
      switch (handlerName.kind) {
        case HandlerNameKind.None:
          isHandlerNameCorrect = false;
          break;
        case HandlerNameKind.Name: {
          const name = handlerName.value;
          if (isPropsHandler && this.matchEventHandlerPropsName(name)) {
            // A handler passed down from the props may have a prop's name.
            isHandlerNameCorrect = true;
            break;
          }
          const handlerNameName = handlerName.value;
          isHandlerNameCorrect = this.matchEventHandlerName(handlerNameName);
          break;
        }
        case HandlerNameKind.Text: {
          const span = handlerName.value;
          if (regexes !== null) {
            // Every arrow function whose body isn't a call gets the file's text as its name, so that result
            // is cached.
            const isFile = span.equals(astSpan(cx.base.file));
            if (isFile) {
              cx.state.isHandlerName ??= regexes.eventHandler.test(normalizeHandlerName(slice(cx.base.file, span), isOxlint).bytes());
              isHandlerNameCorrect = cx.state.isHandlerName!;
            } else {
              isHandlerNameCorrect = regexes.eventHandler.test(normalizeHandlerName(slice(cx.base.file, span), isOxlint).bytes());
            }
          } else {
            isHandlerNameCorrect = this.matchEventHandlerNameIn(span, cx);
          }
          break;
        }
      }
      if (isHandlerNameCorrect !== !propIsEventHandler) continue;
      if (isIgnored === null) isIgnored = this.isIgnoredComponent(jsx, isOxlint);
      if (isIgnored) continue;
      // upstream reports the attribute, and its message is what oxlint shows as the help text.
      if (!isOxlint) {
        if (propIsEventHandler) {
          cx.report(attribute.span(), BAD_HANDLER_NAME)
            .data<Bytes>("propKey", propKey2)
            .data<Pinned<Buf>>("handlerPrefix", upstreamOptions.eventHandlerPrefix.clone())
            .drop();
        } else {
          const gone = pinned(
            cx
              .report(attribute.span(), BAD_PROP_KEY)
              .data<Pinned<Buf>>("propValue", normalizeHandlerName(slice(cx.base.file, handlerSpan), isOxlint))
              .data<Pinned<Buf>>("handlerPropPrefix", upstreamOptions.eventHandlerPropPrefix.clone()),
          );
          gone.drop();
        }
        continue;
      }
      let report: Pinned<Report>;
      if (propIsEventHandler && handlerName.kind === HandlerNameKind.Name) {
        const name = handlerName.value;
        report = cx.report(handlerSpan, OXLINT_INVALID_HANDLER_NAME).data<Bytes>("handler_name", name);
      } else if (propIsEventHandler && handlerName.kind === HandlerNameKind.Text) {
        const span = handlerName.value;
        report = cx
          .report(handlerSpan, OXLINT_INVALID_HANDLER_NAME)
          .data<Pinned<Buf>>("handler_name", normalizeHandlerName(slice(cx.base.file, span), isOxlint));
      } else if (propIsEventHandler && handlerName.kind === HandlerNameKind.None) {
        report = pinned(cx.report(handlerSpan, OXLINT_BAD_HANDLER_NAME));
      } else {
        report = cx.report(key.span(cx.base.file), OXLINT_INVALID_HANDLER_PROP_NAME).data<Bytes>("prop_key", propKey2);
      }
      const gone = pinned(
        report.helpWith(() => {
          if (propIsEventHandler) {
            const utf8 = asUtf8(propKey2);
            const it = this.eventHandlerPrefixes.all();
            const all = pinned(new Buf());
            let isFirst = true;
            for (const item of it) {
              if (!isFirst) all.push(ch("|"));
              isFirst = false;
              all.add(item);
            }
            return `Handler function for ${utf8} prop key must be a camelCase name beginning with '${asUtf8(all.bytes())}' only`;
          }
          let propValue: string;
          switch (handlerName.kind) {
            case HandlerNameKind.None:
              propValue = "";
              break;
            case HandlerNameKind.Name: {
              const name = handlerName.value;
              propValue = ` for ${asUtf8(name)}`;
              break;
            }
            case HandlerNameKind.Text: {
              const span = handlerName.value;
              propValue = ` for ${asUtf8(pinned(normalizeHandlerName(slice(cx.base.file, span), isOxlint)).bytes())}`;
              break;
            }
          }
          const it = this.eventHandlerPropPrefixes.all();
          const all = pinned(new Buf());
          let isFirst = true;
          for (const item of it) {
            if (!isFirst) all.push(ch("|"));
            isFirst = false;
            all.add(item);
          }
          return `Prop key${propValue} must begin with '${asUtf8(all.bytes())}'`;
        }),
      );
      gone.drop();
    }
  }

  /**
   * Returns the handler's name if it has one, its span, and whether it's `props.name` or `this.props.name`. `null`
   * if the attribute isn't checked.
   */
  handler(this: Pinned<JsxHandlerNames>, valueExpr: Expr): [HandlerName, Span, boolean] | null {
    const isPlain2 = !valueExpr.isParenthesized() && !valueExpr.isChainRoot();
    const kind = valueExpr.kind();
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const arrowFunction = kind.value;
        if (isPlain2 && arrowFunction.isArrow()) {
          if (!this.checkInlineFunctions) return null;
          // `() => a.b()`, not `() => { a.b() }`
          const body = arrowFunction.body();
          let callee: Expr | null;
          if (body.kind === FnBodyKind.Expr && !body.value.isParenthesized() && !body.value.isChainRoot()) {
            const body2 = body.value;
            const call = body2.asCall();
            callee = call !== null ? call.callee() : null;
          } else {
            callee = null;
          }
          const callee2 = callee !== null && !callee.isParenthesized() ? callee : null;
          if (
            !this.checkLocalVariables &&
            !(callee2 !== null && holdsFor(callee2.tag(), tag => tag === ExprTag.Dot || tag === ExprTag.Index))
          )
            return null;
          const expr: [Expr, ExprKind] | null = callee2 !== null ? [callee2, callee2.kind()] : null;
          if (expr !== null && expr[1].kind === ExprKindTag.Ident) {
            const callee = expr[0];
            const name = getValueOfExprKind_2(expr[1]);
            return [{ kind: HandlerNameKind.Name, value: name.bytes() }, callee.span(), false];
          }
          if (expr !== null && expr[1].kind === ExprKindTag.Dot) {
            const callee = expr[0];
            if (!callee.isPrivateMember()) {
              const eventHandlerNameFromStaticMemberExpression: [Ident, boolean] | null =
                getEventHandlerNameFromStaticMemberExpression(callee);
              const handlerName: [HandlerName, Span, boolean] | null =
                eventHandlerNameFromStaticMemberExpression !== null
                  ? [
                      { kind: HandlerNameKind.Name, value: eventHandlerNameFromStaticMemberExpression[0].bytes() },
                      eventHandlerNameFromStaticMemberExpression[0].span(),
                      eventHandlerNameFromStaticMemberExpression[1],
                    ]
                  : null;
              return handlerName;
            }
          }
          const handlerName: HandlerName = { kind: HandlerNameKind.None };
          const arrowFunctionBody = arrowFunction.body();
          const span: Span | null =
            arrowFunctionBody.kind === FnBodyKind.Expr ? arrowFunctionBody.value.outerSpan() : arrowFunction.bodySpan();
          if (span === null) return null;
          return [handlerName, span, false];
        }
        break;
      }
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (isPlain2) {
          return this.checkLocalVariables ? [{ kind: HandlerNameKind.Name, value: name.bytes() }, valueExpr.span(), false] : null;
        }
        break;
      }
      case ExprKindTag.Dot:
        if (isPlain2 && !valueExpr.isPrivateMember()) {
          const eventHandlerNameFromStaticMemberExpression: [Ident, boolean] | null =
            getEventHandlerNameFromStaticMemberExpression(valueExpr);
          const handlerName: [HandlerName, Span, boolean] | null =
            eventHandlerNameFromStaticMemberExpression !== null
              ? [
                  { kind: HandlerNameKind.Name, value: eventHandlerNameFromStaticMemberExpression[0].bytes() },
                  eventHandlerNameFromStaticMemberExpression[0].span(),
                  eventHandlerNameFromStaticMemberExpression[1],
                ]
              : null;
          return handlerName;
        }
        break;
    }
    // Everything between the braces is the name, and it's a bad one.
    if (!this.checkLocalVariables && !(isPlain2 && holdsFor(valueExpr.tag(), tag => tag === ExprTag.Dot || tag === ExprTag.Index)))
      return null;
    const jsxContainerSpan = valueExpr.jsxContainerSpan();
    if (jsxContainerSpan === null) return null;
    const span = jsxContainerSpan.shrink(1, 1);
    return [{ kind: HandlerNameKind.Text, value: span }, span, false];
  }

  /** `/^(on)[A-Z].*$/` */
  matchEventHandlerPropsName(this: Pinned<JsxHandlerNames>, name: Bytes): boolean {
    "use inline";
    return this.eventHandlerPropPrefixes.all().some(x => {
      const text = stripPrefixBytes(name, x);
      return text !== null && startsWithUpper(text);
    });
  }

  /** `/^((.*\.)?(handle))[0-9]*[A-Z].*$/`. `null` if handler names aren't checked. */
  matchEventHandlerName(this: Pinned<JsxHandlerNames>, name: Bytes): boolean | null {
    if (this.eventHandlerPrefixes.length === 0) return null;
    let rest = name;
    for (;;) {
      const name = rest;
      const all = this.eventHandlerPrefixes.all();
      let found: boolean = false;
      for (const item of all) {
        const rest = stripPrefixBytes(name, item);
        if (rest === null) continue;
        let count = 0;
        for (const item of rest) {
          if (!isAsciiDigit(item)) break;
          count++;
        }
        if (startsWithUpper(count <= rest.length ? cut(rest, count) : NOTHING)) {
          found = true;
          break;
        }
      }
      if (found) return true;
      const parts = splitOnceChar(rest, ch("."));
      if (parts !== null) {
        const after = parts[1];
        rest = after;
      } else {
        return false;
      }
    }
  }

  /**
   * `JsxHandlerNames.matchEventHandlerName` of `normalizeHandlerName` of the text in `span`, without
   * building the normalized text. Attributes can be nested with a lot of text in the innermost one, so that would be
   * quadratic.
   */
  matchEventHandlerNameIn(
    this: Pinned<JsxHandlerNames>,
    span: Span,
    cx: Pinned<Cx<Pinned<JsxHandlerNames>, Pinned<TextSearchCache>>>,
  ): boolean | null {
    if (this.eventHandlerPrefixes.length === 0) return null;
    const text = cx.base.file.hir.text;
    const isOxlint = cx.base.file.language.isOxlint;
    let start: u32;
    if (isOxlint) {
      start = (span.start + (startsWithText(slice(cx.base.file, span), "this.") ? 5 : 0)) >>> 0;
    } else {
      // upstream strips whitespace first, and if there's no `this.` it removes everything up to the last `::`.
      const end = endOfLiteral(text, span.start, letters("this."), isOxlint);
      const x = end !== null && end <= span.end ? end : this.lastMatchEnd(ch(":"), span, cx);
      start = x ?? span.start;
    }
    // For upstream `props.onChange` is a valid name, whatever follows it.
    const prefixes = this.eventHandlerPrefixes.all();
    const end = endOfHandlerNameStart(prefixes, text, start, isOxlint);
    let holds: boolean = end !== null && end <= span.end;
    if (!holds) {
      holds = !isOxlint;
      if (holds) {
        const at = endOfLiteral(text, start, letters("props."), isOxlint);
        if (at !== null) {
          const prefixes = this.eventHandlerPropPrefixes.all();
          const end = endOfHandlerNameStart(prefixes, text, at, isOxlint);
          holds = end !== null && end <= span.end;
        } else {
          holds = false;
        }
      }
    }
    return holds || this.lastMatchEnd(ch("."), Span.new(start, span.end), cx) !== null;
  }

  /**
   * Returns the end of the last match that `JsxHandlerNames.forEachMatch` finds for `byte` entirely inside
   * `within`.
   */
  lastMatchEnd(
    this: Pinned<JsxHandlerNames>,
    byte: u8,
    within: Span,
    cx: Pinned<Cx<Pinned<JsxHandlerNames>, Pinned<TextSearchCache>>>,
  ): u32 | null {
    if (within.len() <= 0x100) {
      let last: u32 | null = null as u32 | null;
      this.forEachMatch(byte, within, cx.base.file, (given, end) => {
        if (end <= within.end) {
          last = end;
          return;
        }
      });
      return last;
    }
    const to = byte === ch(".") ? new ToDotsOfTextSearchCache(cx.state) : new ToColonsOfTextSearchCache(cx.state);
    if (aimed<Pinned<Vec<[u32, u32]>> | null>(to) === null) {
      aim<Pinned<Vec<[u32, u32]>> | null>(to, null);
      const all = pinned(new Vec<[u32, u32]>());
      this.forEachMatch(byte, astSpan(cx.base.file), cx.base.file, (at, end) => {
        all.push([at, end]);
      });
      aim<Pinned<Vec<[u32, u32]>> | null>(to, all);
    }
    const all = aimed<Pinned<Vec<[u32, u32]>> | null>(to)!;
    const first = partitionPoint(all.room, 0, all.length, it => it[0] < within.start);
    const to2 = partitionPoint(all.room, 0, all.length, it => it[0] < within.end);
    if (!(first <= to2 && to2 <= all.length)) return null;
    const inside = subarray(all.room, first, to2);
    let found: [u32, u32] | null = null;
    for (let i = inside.length - 1; i >= 0; i--) {
      const item = inside[i];
      if (item[1] <= within.end) {
        found = item;
        break;
      }
    }
    return found !== null ? found[1] : null;
  }

  /**
   * Calls `visit` with the offset of each `.` in `within` that's followed by a handler name, or each `:` followed by
   * a `:`, and with the end of that match.
   */
  forEachMatch(this: Pinned<JsxHandlerNames>, byte: u8, within: Span, file: File, visit: (a: u32, b: u32) => void): void {
    const text = file.hir.text;
    const isOxlint = file.language.isOxlint;
    const { start: at, end } = within;
    let at2: usize = at;
    while (at2 <= end && end <= text.length) {
      const rest = cut(text, at2, end);
      const index = indexOfCharUsize(rest, byte);
      if (index === null) break;
      at2 += index + 1;
      const matchEnd =
        byte === ch(".")
          ? endOfHandlerNameStart(this.eventHandlerPrefixes.all(), text, at2 >>> 0, isOxlint)
          : endOfLiteral(text, at2 >>> 0, letters(":"), isOxlint);
      if (matchEnd !== null) visit(((at2 >>> 0) - 1) >>> 0, matchEnd);
    }
  }

  /** For `<a.b.c.d>` the name that's compared is `a.c.d`, as in oxlint. */
  isIgnoredComponent(this: Pinned<JsxHandlerNames>, jsx: Jsx, isOxlint: boolean): boolean {
    // upstream uses minimatch, which throws on what upstream passes it for `<a.b>` and `<a:b>`.
    if (!isOxlint) {
      const name = getJsxElementName(jsx);
      const upstreamOptions = this.upstreamOptions;
      const all: Lasting<UpstreamOptions[]> = upstreamOptions !== null ? [upstreamOptions] : [];
      if (indexOfAny(cowDeref_U8s(name), letters(".:")) !== null) return false;
      let found: boolean = false;
      outer: for (const part of all) {
        for (const ignoreComponentName of part.ignoreComponentNames.all()) {
          if (ignoreComponentName.matches(cowDeref_U8s(name))) {
            found = true;
            break outer;
          }
        }
      }
      return found;
    }
    if (this.ignoreComponentNames.length === 0) return false;
    const at = jsx.tag();
    if (at === null) return false;
    let at2 = at;
    const names = pinned(new Vec<Bytes>());
    for (;;) {
      const kind = at2.kind();
      if (kind.kind !== ExprKindTag.Dot) break;
      const obj = kind.obj;
      names.push(kind.name.bytes());
      at2 = obj;
    }
    if (names.length > 0) names.pop();
    names.push(at2.text());
    reversePart(names.room, 0, names.length);
    const componentName = pinned(new Buf());
    let isFirst = true;
    for (const name of names.all()) {
      if (!isFirst) componentName.push(ch("."));
      isFirst = false;
      componentName.add(name);
    }
    return this.ignoreComponentNames.all().some(x => globMatch(x, componentName.bytes()));
  }
}

/** The options that upstream parses differently from oxlint. */
class UpstreamOptions implements Value {
  constructor(
    /** Any truthy value counts as `true`. */
    readonly checkInlineFunction: boolean,
    readonly checkLocal: boolean,
    readonly eventHandlerPrefix: Pinned<Buf>,
    readonly eventHandlerPropPrefix: Pinned<Buf>,
    /** `null` if a prefix is `false`, or if both are plain names, which oxlint's lists already hold as is. */
    readonly regexes: Regexes | null,
    readonly ignoreComponentNames: Pinned<Vec<Minimatch>>,
  ) {}

  /** The error is what `new RegExp(..)` throws. */
  static new(options: Lasting<[Pinned<Buf>, Json][]>): UpstreamOptions {
    // `isPrefixDisabled(prefix) ? null : prefix || default`, which is then interpolated into a template string.
    const key = "eventHandlerPrefix";
    const default_ = "handle";
    const value = objectGet(options, key);
    const eventHandlerPrefix: Pinned<Buf> | null =
      value !== null && value.kind === JsonKind.Bool && !value.value
        ? null
        : value !== null && jsonIsTruthy(value)
          ? stringOf(value)
          : Buf.ofText(default_);
    const key2 = "eventHandlerPropPrefix";
    const default2 = "on";
    const value2 = objectGet(options, key2);
    const eventHandlerPropPrefix: Pinned<Buf> | null =
      value2 !== null && value2.kind === JsonKind.Bool && !value2.value
        ? null
        : value2 !== null && jsonIsTruthy(value2)
          ? stringOf(value2)
          : Buf.ofText(default2);
    let regexes: Regexes | null = null;
    const key3 = "eventHandlerPrefix";
    const value3 = objectGet(options, key3);
    let holds: boolean;
    if (value3 !== null && value3.kind === JsonKind.String) {
      const it = value3.value;
      let holds2 = it.length !== 0;
      if (holds2) {
        let found: boolean = true;
        for (const item of it.bytes()) {
          let holds: boolean;
          switch (item) {
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
            case 56:
            case 57:
            case 65:
            case 66:
            case 67:
            case 68:
            case 69:
            case 70:
            case 71:
            case 72:
            case 73:
            case 74:
            case 75:
            case 76:
            case 77:
            case 78:
            case 79:
            case 80:
            case 81:
            case 82:
            case 83:
            case 84:
            case 85:
            case 86:
            case 87:
            case 88:
            case 89:
            case 90:
            case 95:
            case 97:
            case 98:
            case 99:
            case 100:
            case 101:
            case 102:
            case 103:
            case 104:
            case 105:
            case 106:
            case 107:
            case 108:
            case 109:
            case 110:
            case 111:
            case 112:
            case 113:
            case 114:
            case 115:
            case 116:
            case 117:
            case 118:
            case 119:
            case 120:
            case 121:
            case 122:
              holds = true;
              break;
            default:
              holds = false;
          }
          if (!holds) {
            found = false;
            break;
          }
        }
        holds2 = found;
      }
      holds = holds2;
    } else if (value3 !== null) {
      holds = jsonEq(value3, { kind: JsonKind.Bool, value: false });
    } else {
      holds = true;
    }
    let holds2 = !holds;
    if (!holds2) {
      const key = "eventHandlerPropPrefix";
      const value = objectGet(options, key);
      let holds: boolean;
      if (value !== null && value.kind === JsonKind.String) {
        const it = value.value;
        let holds2 = it.length !== 0;
        if (holds2) {
          let found: boolean = true;
          for (const item of it.bytes()) {
            let holds: boolean;
            switch (item) {
              case 48:
              case 49:
              case 50:
              case 51:
              case 52:
              case 53:
              case 54:
              case 55:
              case 56:
              case 57:
              case 65:
              case 66:
              case 67:
              case 68:
              case 69:
              case 70:
              case 71:
              case 72:
              case 73:
              case 74:
              case 75:
              case 76:
              case 77:
              case 78:
              case 79:
              case 80:
              case 81:
              case 82:
              case 83:
              case 84:
              case 85:
              case 86:
              case 87:
              case 88:
              case 89:
              case 90:
              case 95:
              case 97:
              case 98:
              case 99:
              case 100:
              case 101:
              case 102:
              case 103:
              case 104:
              case 105:
              case 106:
              case 107:
              case 108:
              case 109:
              case 110:
              case 111:
              case 112:
              case 113:
              case 114:
              case 115:
              case 116:
              case 117:
              case 118:
              case 119:
              case 120:
              case 121:
              case 122:
                holds = true;
                break;
              default:
                holds = false;
            }
            if (!holds) {
              found = false;
              break;
            }
          }
          holds2 = found;
        }
        holds = holds2;
      } else if (value !== null) {
        holds = jsonEq(value, { kind: JsonKind.Bool, value: false });
      } else {
        holds = true;
      }
      holds2 = !holds;
    }
    if (holds2) {
      const propPrefix = eventHandlerPropPrefix !== null ? eventHandlerPropPrefix.bytes() : NOTHING;
      let eventHandler: Pinned<Regex> | null;
      if (eventHandlerPrefix !== null) {
        const it = eventHandlerPrefix.bytes();
        const all: Lasting<Bytes[]> = [letters("^((props\\."), propPrefix, letters(")|((.*\\.)?"), it, letters("))[0-9]*[A-Z].*$")];
        const buf = pinned(new Buf());
        for (const part of all) buf.add(part);
        eventHandler = Regex.fromBytes(buf.bytes(), NOTHING);
      } else {
        eventHandler = null;
      }
      let propEventHandler: Pinned<Regex> | null;
      if (eventHandlerPropPrefix !== null) {
        const it = eventHandlerPropPrefix.bytes();
        const all: Lasting<Bytes[]> = [letters("^("), it, letters("[A-Z].*|ref)$")];
        const buf = pinned(new Buf());
        for (const part of all) buf.add(part);
        propEventHandler = Regex.fromBytes(buf.bytes(), NOTHING);
      } else {
        propEventHandler = null;
      }
      regexes = eventHandler !== null && propEventHandler !== null ? new Regexes(eventHandler, propEventHandler) : null;
    }
    const json = objectGet(options, "checkInlineFunction");
    const checkInlineFunction = json !== null && jsonIsTruthy(json);
    const json2 = objectGet(options, "checkLocalVariables");
    const checkLocal = json2 !== null && jsonIsTruthy(json2);
    const buf = eventHandlerPrefix ?? pinned(new Buf());
    const buf2 = eventHandlerPropPrefix ?? pinned(new Buf());
    return new UpstreamOptions(
      checkInlineFunction,
      checkLocal,
      /* eventHandlerPrefix */ buf,
      /* eventHandlerPropPrefix */ buf2,
      regexes,
      /* ignoreComponentNames */ mappedList<string, Minimatch>(objectStrings(options, "ignoreComponentNames").all(), item =>
        Minimatch.new(bytesNear(item)),
      ),
    );
  }

  /** Returns the span whose text upstream uses as the handler's name, or `null` if the attribute isn't checked. */
  handler(expression: Expr): Span | null {
    // True if it has an `object`.
    const arrowFunction = expression.asFn();
    if (!(arrowFunction !== null && arrowFunction.isArrow())) {
      const isMissing = expression.isMissing();
      let span: Span;
      if (isMissing) {
        const jsxContainerSpan = expression.jsxContainerSpan();
        if (jsxContainerSpan === null) return null;
        span = jsxContainerSpan.shrink(1, 1);
      } else {
        span = expression.span();
      }
      return this.checkLocal || (isMemberExpression(expression) && !expression.isChainRoot()) ? span : null;
    }
    // `expression.body.callee`
    const body = arrowFunction.body();
    const callee = body.kind === FnBodyKind.Expr && !body.value.isChainRoot() ? body.value.callee() : null;
    if (
      !this.checkInlineFunction ||
      !(this.checkLocal || (callee !== null && holdsFor(callee, it => isMemberExpression(it) && !it.isChainRoot())))
    )
      return null;
    // `getText(undefined)` returns the whole file's text.
    return callee !== null ? callee.span() : astSpan(expression.file);
  }
}

class Regexes implements Value {
  constructor(
    readonly eventHandler: Pinned<Regex>,
    readonly propEventHandler: Pinned<Regex>,
  ) {}
}

/** Cached searches of the file's text. */
export class TextSearchCache implements Value {
  constructor(
    /** Each `.` followed by a handler name, with the end of the part that makes it one. */
    public dots: Pinned<Vec<[u32, u32]>> | null,
    /** Each `:` followed by another `:`, with the end of the second. */
    public colons: Pinned<Vec<[u32, u32]>> | null,
    /** True if `EVENT_HANDLER_REGEX` matches the whole file's text. */
    public isHandlerName: boolean | null,
  ) {}

  moved(): TextSearchCache {
    return new TextSearchCache(this.dots, this.colons, this.isHandlerName);
  }

  static default(): TextSearchCache {
    return new TextSearchCache(null, null, null);
  }
}

const BAD_HANDLER_NAME: Message = Message.new(
  "badHandlerName",
  "Handler function for {{propKey}} prop key must be a camelCase name beginning with '{{handlerPrefix}}' only",
);

const BAD_PROP_KEY: Message = Message.new("badPropKey", "Prop key for {{propValue}} must begin with '{{handlerPropPrefix}}'");
const OXLINT_BAD_HANDLER_NAME: Message = Message.new("", "Bad handler name");
const OXLINT_INVALID_HANDLER_NAME: Message = Message.new("", "Invalid handler name: {{handler_name}}");
const OXLINT_INVALID_HANDLER_PROP_NAME: Message = Message.new("", "Invalid handler prop name: {{prop_key}}");

const enum HandlerNameKind {
  None,
  Name,
  /** Everything between the braces. It becomes a name after `normalizeHandlerName`. */
  Text,
}
type HandlerName =
  | { readonly kind: HandlerNameKind.None }
  | { readonly kind: HandlerNameKind.Name; readonly value: Bytes }
  | { readonly kind: HandlerNameKind.Text; readonly value: Span };

function startsWithUpper(text: Bytes): boolean {
  return text.length > 0 && isAsciiUpper(text[0]);
}

/** Returns the first non-whitespace character of `text` at or after `at`, and its end. */
function nextCharacter(text: Bytes, at: u32, isOxlint: boolean): [Bytes, u32] | null {
  let at2: usize = at;
  for (;;) {
    const [c, size]: [u32, usize] = wtf8CodepointAt(text, at2);
    const to = at2 + size;
    if (!(at2 <= to && to <= text.length && at2 !== to)) return null;
    const character = cut(text, at2, to);
    at2 += size;
    // oxlint uses Unicode's `White_Space`, upstream uses `\s`.
    const isBlank = isOxlint ? isSomeAnd(fromU32(c), fromU322 => isWhitespaceChar(fromU322)) : isJsWhitespace(c);
    if (!isBlank) return [character, at2 >>> 0];
  }
}

/** Returns where `literal` ends in the text starting at `from`, ignoring whitespace. */
function endOfLiteral(text: Bytes, from: u32, literal: Bytes, isOxlint: boolean): u32 | null {
  let at: u32 = from;
  let rest: Bytes = literal;
  while (rest.length !== 0) {
    const textNextCharacter = nextCharacter(text, at, isOxlint);
    if (textNextCharacter === null) return null;
    const [character, end] = textNextCharacter;
    const prefixBytes = stripPrefixBytes(rest, character);
    if (prefixBytes === null) return null;
    rest = prefixBytes;
    at = end;
  }
  return at;
}

/**
 * Returns where the capital letter of `/^(handle)[0-9]*[A-Z]/` ends in the text starting at `from`, ignoring
 * whitespace.
 */
function endOfHandlerNameStart(prefixes: Lasting<Bytes[]>, text: Bytes, from: u32, isOxlint: boolean): u32 | null {
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const prefixe of prefixes) {
    const f = (prefix: Bytes): u32 | null => {
      const end = endOfLiteral(text, from, prefix, isOxlint);
      if (end === null) return null;
      let at: u32 = end;
      for (;;) {
        const textNextCharacter = nextCharacter(text, at, isOxlint);
        if (textNextCharacter === null) return null;
        const [character, end] = textNextCharacter;
        if (!character.every(x => isAsciiDigit(x))) return startsWithUpper(character) ? end : null;
        at = end;
      }
    };
    const prefixeF = f(prefixe);
    if (prefixeF === null) continue;
    if (top === null || orderOf(prefixeF, top) < 0) {
      best = prefixeF;
      top = prefixeF;
    }
  }
  return best;
}

/** Returns the name, and whether it's a member of `props` or `this.props`. */
function getEventHandlerNameFromStaticMemberExpression(memberExpr: Expr): [Ident, boolean] | null {
  const kind = memberExpr.kind();
  if (kind.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = kind;
  let isPropsHandler = !obj.isParenthesized();
  if (isPropsHandler) {
    const kind = obj.kind();
    const holds =
      kind.kind === ExprKindTag.Ident
        ? kind.value.is("props")
        : kind.kind === ExprKindTag.Dot
          ? kind.obj.tag() === ExprTag.This && !kind.obj.isParenthesized() && kind.name.name.is("props")
          : false;
    isPropsHandler = holds;
  }
  return [name, isPropsHandler];
}

/** Strips a leading `this.` and all whitespace. */
function normalizeHandlerName(s: Bytes, isOxlint: boolean): Buf {
  // upstream: `.replace(/\s*/g, "").replace(/^this\.|.*::/, "")`
  if (!isOxlint) {
    const name = withoutJsWhitespace(s);
    const starts = startsWithText(cowDeref_U8s(name), "this.");
    let start: usize;
    if (starts) {
      start = 5;
    } else {
      const lastIndex = lastIndexOf(cowDeref_U8s(name), letters("::"));
      start = lastIndex !== null ? lastIndex + 2 : 0;
    }
    const all = cowDeref_U8s(name);
    return Buf.of(start <= all.length ? cut(all, start) : NOTHING);
  }
  const s2 = stripPrefix(s, "this.") ?? s;
  if (isUtf8(s2)) {
    const s = latin1(s2);
    const all = pinned(new Vec<u32>());
    for (let next: usize = 0; next < s.length;) {
      const found = charIn(s, next);
      next = next + found[1];
      const item = found[0];
      if (isWhitespaceChar(item)) continue;
      all.push(item);
    }
    return Buf.ofText(textOf(all.all()));
  }
  const all = pinned(new Buf());
  for (const item of s2) {
    if (isAsciiBlank(item)) continue;
    all.push(item);
  }
  return all.moved();
}
