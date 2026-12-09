"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertBefore, fixerRemove } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { isSpaceBetweenTokens } from "../util-eslint.ts";
import { getTokenBeforeClosingBracket } from "../util-get-token-before-closing-bracket.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, skipTrivia, tokenBefore, tokensIn } from "../../tokens/index.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce whitespace in and around the JSX opening and closing brackets */
export class JsxTagSpacing implements Value {
  constructor(
    readonly closingSlash: Spacing,
    readonly beforeSelfClosing: Spacing,
    readonly afterOpening: Spacing,
    readonly beforeClosing: Spacing,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-tag-spacing", Kind.None).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxTagSpacing {
    const options2 = optionsObject(options, 0);
    return new JsxTagSpacing(
      /* closingSlash */ spacingFromOption(options2, "closingSlash", Spacing.Never),
      /* beforeSelfClosing */ spacingFromOption(options2, "beforeSelfClosing", Spacing.Always),
      /* afterOpening */ spacingFromOption(options2, "afterOpening", Spacing.Never),
      /* beforeClosing */ spacingFromOption(options2, "beforeClosing", Spacing.Allow),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxTagSpacing>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const tag = jsx.tag();
    const name = tag !== null ? tag.span() : null;
    if (name === null) return;
    const file = cx.base.file;
    const node = jsx.openingSpan();
    const isSelfClosing = jsx.isSelfClosing();
    if (isSelfClosing && this.closingSlash !== Spacing.Allow) {
      const slash = punctuator(skipTrivia(file.hir.text, lastToken(jsx, name).end));
      const bracket = punctuator(Math.max(node.end - 1, 0));
      this.validateClosingSlash(slash, bracket, SELF_CLOSE_SLASH_NO_SPACE, SELF_CLOSE_SLASH_NEED_SPACE, cx);
    }
    if (this.afterOpening !== Spacing.Allow) this.validateAfterOpening(punctuator(node.start), name, cx);
    if (isSelfClosing) {
      if (this.beforeSelfClosing !== Spacing.Allow) this.validateBeforeSelfClosing(node, getTokenBeforeClosingBracket(jsx), cx);
      return;
    }
    const isProportional = this.beforeClosing === Spacing.ProportionalAlways;
    if (this.beforeClosing !== Spacing.Allow) {
      const leftToken = isProportional ? getTokenBeforeClosingBracket(jsx) : lastToken(jsx, name);
      this.validateBeforeClosing(node, leftToken, Element.Opening, cx);
    }
    const jsxNode = jsx.closingSpan();
    const closeTag = jsx.closeTag();
    const name2 = closeTag !== null ? closeTag.span() : null;
    if (!(jsxNode !== null && name2 !== null)) return;
    const bracket = punctuator(jsxNode.start);
    const slash = slashOfClosingElement(file, jsxNode);
    if (this.afterOpening !== Spacing.Allow) {
      let span: Span | null;
      if (slash !== null) {
        span = slash;
      } else {
        const before = tokenBefore(file, name2);
        span = before !== null ? before.span() : null;
      }
      if (span !== null) this.validateAfterOpening(span, name2, cx);
    }
    if (this.closingSlash !== Spacing.Allow) {
      let span: Span | null;
      if (slash !== null) {
        span = slash;
      } else {
        const iterator = pinned(tokensIn(file, jsxNode));
        let found: TokensToken | null = null;
        let count = 0;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (!(count++ >= 1)) continue;
          found = next;
          break;
        }
        span = found !== null ? found.span() : null;
      }
      if (span !== null) this.validateClosingSlash(bracket, span, CLOSE_SLASH_NO_SPACE, CLOSE_SLASH_NEED_SPACE, cx);
    }
    if (this.beforeClosing !== Spacing.Allow) {
      const leftToken = isProportional ? name2 : Span.empty(name2.end);
      this.validateBeforeClosing(jsxNode, leftToken, Element.Closing, cx);
    }
  }

  /** `validateClosingSlash`: the `/` and the `>` in `/>`, or the `<` and the `/` in `</`. */
  validateClosingSlash(first: Span, second: Span, noSpace: Message, needSpace: Message, cx: Pinned<Cx<JsxTagSpacing>>): void {
    const spaced = isSpaced(cx.base.file, first, second);
    if (this.closingSlash === Spacing.Never && spaced) {
      cx.report(first.to(second), noSpace)
        .fix(fixer => pinned(fixerRemove(fixer, first.between(second))))
        .drop();
      return;
    }
    if (this.closingSlash === Spacing.Always && !spaced) {
      cx.report(first.to(second), needSpace)
        .fix(fixer => pinned(fixerInsertBefore(fixer, second, " ")))
        .drop();
    }
  }

  validateBeforeSelfClosing(node: Span, leftToken: Span, cx: Pinned<Cx<JsxTagSpacing>>): void {
    const file = cx.base.file;
    // After a name with type arguments, upstream's next token is their `<`.
    const closingSlash = punctuator(skipTrivia(file.hir.text, leftToken.end));
    if (!isOnOneLine(file, leftToken.between(closingSlash))) return;
    if (this.beforeSelfClosing === Spacing.ProportionalAlways && !isOnOneLine(file, node)) {
      cx.reportAt(leftToken.end, BEFORE_SELF_CLOSE_NEED_NEWLINE)
        .fix(fixer => pinned(fixerInsertBefore(fixer, closingSlash, "\n")))
        .drop();
      return;
    }
    const spaced = isSpaced(file, leftToken, closingSlash);
    if (this.beforeSelfClosing === Spacing.Never && spaced) {
      cx.reportAt(closingSlash.start, BEFORE_SELF_CLOSE_NO_SPACE)
        .fix(fixer => pinned(fixerRemove(fixer, leftToken.between(closingSlash))))
        .drop();
      return;
    }
    if (this.beforeSelfClosing !== Spacing.Never && !spaced) {
      cx.reportAt(closingSlash.start, BEFORE_SELF_CLOSE_NEED_SPACE)
        .fix(fixer => pinned(fixerInsertBefore(fixer, closingSlash, " ")))
        .drop();
    }
  }

  /** `validateAfterOpening`. `openingToken` is the token before `name`. */
  validateAfterOpening(openingToken: Span, name: Span, cx: Pinned<Cx<JsxTagSpacing>>): void {
    const at = Span.before(openingToken.start, name);
    const file = cx.base.file;
    if (this.afterOpening === Spacing.AllowMultiline && !isOnOneLine(file, at)) return;
    const spaced = isSpaced(file, openingToken, name);
    if (this.afterOpening === Spacing.Always && !spaced) {
      cx.report(at, AFTER_OPEN_NEED_SPACE)
        .fix(fixer => pinned(fixerInsertBefore(fixer, name, " ")))
        .drop();
      return;
    }
    if (this.afterOpening !== Spacing.Always && spaced) {
      cx.report(at, AFTER_OPEN_NO_SPACE)
        .fix(fixer => pinned(fixerRemove(fixer, openingToken.between(name))))
        .drop();
    }
  }

  validateBeforeClosing(node: Span, leftToken: Span, element: Element, cx: Pinned<Cx<JsxTagSpacing>>): void {
    const file = cx.base.file;
    // After a name with type arguments, upstream's next token is their `<`.
    const closingToken = punctuator(skipTrivia(file.hir.text, leftToken.end));
    const at = leftToken.between(closingToken);
    const isProportional = this.beforeClosing === Spacing.ProportionalAlways;
    const isNodeOnOneLine = !isProportional || isOnOneLine(file, node);
    if (!isNodeOnOneLine && isOnOneLine(file, at)) {
      cx.reportAt(leftToken.end, BEFORE_CLOSE_NEED_NEWLINE)
        .fix(fixer => pinned(fixerInsertBefore(fixer, closingToken, "\n")))
        .drop();
      return;
    }
    if (!isOnOneLine(file, Span.before(leftToken.start, closingToken))) return;
    const spaced = isSpaced(file, leftToken, closingToken);
    const beforeClosing = this.beforeClosing;
    const needsSpace =
      beforeClosing === Spacing.Always
        ? !spaced
        : beforeClosing === Spacing.ProportionalAlways && element === Element.Opening && spaced === isNodeOnOneLine;
    if (needsSpace) {
      cx.report(at, BEFORE_CLOSE_NEED_SPACE)
        .fix(fixer => pinned(fixerInsertBefore(fixer, closingToken, " ")))
        .drop();
      return;
    }
    if (this.beforeClosing === Spacing.Never && spaced) {
      cx.report(at, BEFORE_CLOSE_NO_SPACE)
        .fix(fixer => pinned(fixerRemove(fixer, at)))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Spacing {
  Always,
  ProportionalAlways,
  AllowMultiline,
  Never,
  Allow,
}

const SELF_CLOSE_SLASH_NO_SPACE: Message = Message.new("selfCloseSlashNoSpace", "Whitespace is forbidden between `/` and `>`; write `/>`");

const SELF_CLOSE_SLASH_NEED_SPACE: Message = Message.new(
  "selfCloseSlashNeedSpace",
  "Whitespace is required between `/` and `>`; write `/ >`",
);

const CLOSE_SLASH_NO_SPACE: Message = Message.new("closeSlashNoSpace", "Whitespace is forbidden between `<` and `/`; write `</`");
const CLOSE_SLASH_NEED_SPACE: Message = Message.new("closeSlashNeedSpace", "Whitespace is required between `<` and `/`; write `< /`");
const BEFORE_SELF_CLOSE_NO_SPACE: Message = Message.new("beforeSelfCloseNoSpace", "A space is forbidden before closing bracket");
const BEFORE_SELF_CLOSE_NEED_SPACE: Message = Message.new("beforeSelfCloseNeedSpace", "A space is required before closing bracket");
const BEFORE_SELF_CLOSE_NEED_NEWLINE: Message = Message.new("beforeSelfCloseNeedNewline", "A newline is required before closing bracket");
const AFTER_OPEN_NO_SPACE: Message = Message.new("afterOpenNoSpace", "A space is forbidden after opening bracket");
const AFTER_OPEN_NEED_SPACE: Message = Message.new("afterOpenNeedSpace", "A space is required after opening bracket");
const BEFORE_CLOSE_NO_SPACE: Message = Message.new("beforeCloseNoSpace", "A space is forbidden before closing bracket");
const BEFORE_CLOSE_NEED_SPACE: Message = Message.new("beforeCloseNeedSpace", "Whitespace is required before closing bracket");
const BEFORE_CLOSE_NEED_NEWLINE: Message = Message.new("beforeCloseNeedNewline", "A newline is required before closing bracket");

function spacingFromOption(options: Lasting<[Pinned<Buf>, Json][]>, key: string, default_: Spacing): Spacing {
  const optionsStr = objectStr(options, key);
  if (optionsStr !== null && optionsStr === "always") return Spacing.Always;
  if (optionsStr !== null && optionsStr === "proportional-always") return Spacing.ProportionalAlways;
  if (optionsStr !== null && optionsStr === "allow-multiline") return Spacing.AllowMultiline;
  if (optionsStr !== null && optionsStr === "never") return Spacing.Never;
  if (optionsStr !== null && optionsStr === "allow") return Spacing.Allow;
  return default_;
}

const enum Element {
  Opening,
  Closing,
}

/** Returns the span of the `<`, `/` or `>` at `at`. */
function punctuator(at: u32): Span {
  "use inline";
  return Span.new(at, (at + 1) >>> 0);
}

/**
 * Returns the last token of an opening element before its `>` or `/>`. Only a string token can contain a line break,
 * so for any other token this returns just its end.
 */
function lastToken(jsx: Jsx, name: Span): Span {
  const attribute = jsx.attrs().last(Prop);
  if (attribute === null) {
    const angleBracketsSpan = jsx.typeArgs().angleBracketsSpan();
    return Span.empty(angleBracketsSpan !== null ? angleBracketsSpan.end : name.end);
  }
  const end = attribute.span().end;
  const it = attribute.value();
  const exprTag: [ExprTag, Span] | null = it !== null ? [it.tag(), it.span()] : null;
  if (exprTag !== null && exprTag[0] === ExprTag.String) {
    const value = exprTag[1];
    if (value.end === end) return value;
  }
  return Span.empty(end);
}

/**
 * Returns the `/` of the closing element `node`, if it immediately follows the `<`. Not if a comment starts there,
 * because espree reads `<//` and `</*` as a `<` plus a comment, and typescript-estree has no token for the `/` in
 * `<//`.
 */
function slashOfClosingElement(file: File, node: Span): Span | null {
  const from = node.start + 1;
  if (from <= file.hir.text.length && file.hir.text.length - from >= 2 && file.hir.text[from] === ch("/")) {
    const next = file.hir.text[from + 1];
    if (!(next === 47 || next === 42)) return punctuator((node.start + 1) >>> 0);
  }
  return null;
}

/** `isSpaceBetweenTokens` for `first` and `second`, which is or starts with the next token. */
function isSpaced(file: File, first: Span, second: Span): boolean {
  const all = slice(file, first.between(second));
  if (all.length === 0) return false;
  if (all.length > 0 && all[0] === ch("/")) return isSpaceBetweenTokens(file, first, second);
  return true;
}
