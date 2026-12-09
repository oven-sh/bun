"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { cut, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import {
  containsJsLineBreak,
  findJsLineBreak,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { endOfRun, isWhiteSpaceLike, lastChar } from "../../../bun-core/string/index.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertBefore, fixerReplace } from "../../fix.ts";
import { objectBool, objectGet, objectObject, objectOf, objectStr, optionsObject, optionsStr } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentContaining, commentsBefore, tokenAfter, tokenBefore } from "../../tokens/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import { type Json, jsonAsBool } from "../../../sema/json.ts";

/** Enforce or disallow spaces inside of curly braces in JSX attributes and expressions. */
export class JsxCurlySpacing implements Value {
  constructor(
    readonly attributesConfig: Config | null,
    readonly childrenConfig: Config | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-curly-spacing", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxCurlySpacing {
    // `"always", { .. }` is `{ when: "always", .. }`.
    let when: string | null;
    const when2 = optionsStr(options, 0);
    let originalConfig: Lasting<[Pinned<Buf>, Json][]>;
    if (when2 !== null) {
      when = when2;
      originalConfig = optionsObject(options, 1);
    } else {
      when = objectStr(optionsObject(options, 0), "when");
      originalConfig = optionsObject(options, 0);
    }
    const when3 = when;
    const originalConfig2 = originalConfig;
    const f = (key: string, default_: boolean): Config | null => {
      // `normalizeConfig` of the value at `key`, with `normalizeConfig(originalConfig)` as its defaults.
      const configOrBoolean = objectGet(originalConfig2, key);
      if (!(configOrBoolean !== null ? jsonAsBool(configOrBoolean) !== false : default_)) return null;
      const config = objectOf(configOrBoolean);
      const when = spacingFromOption(objectStr(config, "when") ?? when3) ?? Spacing.Never;
      const allowMultiline = objectBool(config, "allowMultiline") ?? objectBool(originalConfig2, "allowMultiline");
      const option = spacingFromOption(objectStr(objectObject(config, "spacing"), "objectLiterals"));
      const objectLiteralSpaces = option ?? spacingFromOption(objectStr(objectObject(originalConfig2, "spacing"), "objectLiterals"));
      return new Config(when, allowMultiline ?? true, objectLiteralSpaces ?? when);
    };
    const attributesConfig = f("attributes", true);
    const f2 = (key: string, default_: boolean): Config | null => {
      const configOrBoolean = objectGet(originalConfig2, key);
      if (!(configOrBoolean !== null ? jsonAsBool(configOrBoolean) !== false : default_)) return null;
      const config = objectOf(configOrBoolean);
      const when = spacingFromOption(objectStr(config, "when") ?? when3) ?? Spacing.Never;
      const allowMultiline = objectBool(config, "allowMultiline") ?? objectBool(originalConfig2, "allowMultiline");
      const option = spacingFromOption(objectStr(objectObject(config, "spacing"), "objectLiterals"));
      const objectLiteralSpaces = option ?? spacingFromOption(objectStr(objectObject(originalConfig2, "spacing"), "objectLiterals"));
      return new Config(when, allowMultiline ?? true, objectLiteralSpaces ?? when);
    };
    return new JsxCurlySpacing(attributesConfig, f2("children", false));
  }

  start(given: File): true | null {
    "use inline";
    return this.attributesConfig !== null || this.childrenConfig !== null ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxCurlySpacing>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const config = this.attributesConfig;
    if (config !== null) {
      for (const attribute of jsx.attrs().each(Prop)) {
        const kind = attribute.kind();
        let node: Span | null;
        if (kind === PropKind.Spread) {
          node = attribute.span();
        } else {
          const attributeExpr = attribute.value();
          node = attributeExpr !== null ? attributeExpr.jsxContainerSpan() : null;
        }
        if (node !== null) config.validateBraceSpacing(node, cx);
      }
    }
    const config2 = this.childrenConfig;
    if (config2 !== null) {
      // A `JSXSpreadChild` isn't checked.
      for (const child of jsx.children().each(Expr)) {
        if (child.tag() === ExprTag.Spread) continue;
        const node = child.jsxContainerSpan();
        if (node !== null) config2.validateBraceSpacing(node, cx);
      }
    }
  }
}

const enum Spacing {
  Always,
  Never,
}

/** The result of `normalizeConfig`'s last pass. */
class Config implements Value {
  constructor(
    readonly when: Spacing,
    readonly allowMultiline: boolean,
    readonly objectLiteralSpaces: Spacing,
  ) {}

  /** `validateBraceSpacing`. Finds the token or comment next to each brace by skipping whitespace. */
  validateBraceSpacing(node: Span, cx: Pinned<Cx<JsxCurlySpacing>>): void {
    const file = cx.base.file;
    const inside = node.shrink(1, 1);
    const between = slice(file, inside);
    // Skips what a parser skips. TypeScript's parser also skips U+0085 and U+200B, which `\s` doesn't match.
    const second = endOfRun(between, 0, isWhiteSpaceLike);
    let penultimateEnd: usize = between.length;
    for (;;) {
      const [lastChar2, start]: [i32, usize] = lastChar(cut(between, 0, penultimateEnd));
      if (!isWhiteSpaceLike(lastChar2)) break;
      penultimateEnd = start;
    }
    const second2 = (inside.start + (second >>> 0)) >>> 0;
    const secondByte = second < between.length ? between[second] : null;
    const penultimateEnd2 = (inside.start + (penultimateEnd >>> 0)) >>> 0;
    let isObjectLiteral: boolean;
    if (secondByte !== null && secondByte === ch("{")) {
      isObjectLiteral = true;
    } else if (secondByte !== null && (secondByte === ch("/") || secondByte === ch("<"))) {
      // The comment `/*{*/` has the same `value` as the brace.
      const containing = commentContaining(file, second2);
      isObjectLiteral = containing !== null && isText(containing.value(), "{");
    } else {
      isObjectLiteral = false;
    }
    const spacing = isObjectLiteral ? this.objectLiteralSpaces : this.when;
    const first = Span.before(node.start, inside);
    const last = Span.after(inside, node.end);
    this.check(Mode.Start, first, Span.after(first, second2), spacing, [node, cx]);
    this.check(Mode.End, last, Span.before(penultimateEnd2, last), spacing, [node, cx]);
  }

  /** `gap`: the whitespace between the brace `token` and its neighbor. */
  check(mode: Mode, token: Span, gap: Span, spacing: Spacing, given: [Span, Pinned<Cx<JsxCurlySpacing>>]): void {
    const [node, cx] = given;
    const isAfter = mode === Mode.Start;
    let problem: Problem;
    let message: Message;
    if (gap.isEmpty()) {
      if (spacing === Spacing.Never) return;
      problem = Problem.SpaceNeeded;
      message = isAfter ? SPACE_NEEDED_AFTER : SPACE_NEEDED_BEFORE;
    } else if (containsJsLineBreak(slice(cx.base.file, gap))) {
      if (this.allowMultiline) return;
      problem = Problem.Newline;
      message = isAfter ? NO_NEWLINE_AFTER : NO_NEWLINE_BEFORE;
    } else {
      if (spacing === Spacing.Always) return;
      problem = Problem.Space;
      message = isAfter ? NO_SPACE_AFTER : NO_SPACE_BEFORE;
    }
    const problem2 = problem;
    const gone = pinned(
      cx
        .reportAt(token.start, message)
        .listenedOn(node)
        .data("token", slice(cx.base.file, token))
        .fix((fixer: File): Pinned<Fix> => {
          if (problem2 === Problem.SpaceNeeded) return pinned(fixerInsertBefore(fixer, gap, " "));
          let range: Span;
          if (problem2 === Problem.Space && mode === Mode.Start) {
            range = gap;
          } else if (problem2 === Problem.Space && mode === Mode.End) {
            // Starts at the first comment before the brace, not the last.
            const before = commentsBefore(fixer, token).next();
            range = Span.before(before !== null ? before.raw.end : gap.start, token);
          } else if (problem2 === Problem.Newline && mode === Mode.Start) {
            // Extends to the next token, so the lines of the comments in between are trimmed too.
            const after = tokenAfter(fixer, token);
            range = Span.after(token, after !== null ? after.raw.start : gap.end);
          } else {
            const before = tokenBefore(fixer, token);
            range = Span.before(before !== null ? before.raw.end : gap.start, token);
          }
          return fixByTrimmingWhitespace(fixer, range, mode, spacing);
        }),
    );
    gone.drop();
  }
}

/** `fixByTrimmingWhitespace`'s `mode`: after the opening brace, or before the closing one. */
const enum Mode {
  Start,
  End,
}

const enum Problem {
  Newline,
  Space,
  SpaceNeeded,
}

const NO_NEWLINE_AFTER: Message = Message.new("noNewlineAfter", "There should be no newline after '{{token}}'");
const NO_NEWLINE_BEFORE: Message = Message.new("noNewlineBefore", "There should be no newline before '{{token}}'");
const NO_SPACE_AFTER: Message = Message.new("noSpaceAfter", "There should be no space after '{{token}}'");
const NO_SPACE_BEFORE: Message = Message.new("noSpaceBefore", "There should be no space before '{{token}}'");
const SPACE_NEEDED_AFTER: Message = Message.new("spaceNeededAfter", "A space is required after '{{token}}'");
const SPACE_NEEDED_BEFORE: Message = Message.new("spaceNeededBefore", "A space is required before '{{token}}'");

function spacingFromOption(value: string | null): Spacing | null {
  "use inline";
  if (value === null) return null;
  if (value === "always") return Spacing.Always;
  if (value === "never") return Spacing.Never;
  return null;
}

/** `fixByTrimmingWhitespace`: `replace(/^\s+/gm, "")` or `replace(/\s+$/gm, "")`, in one pass over the text. */
function fixByTrimmingWhitespace(fixer: File, range: Span, mode: Mode, spacing: Spacing): Fix {
  "use cold";
  let rest = slice(fixer, range);
  const replacementText = pinned(new Buf(rest.length + 1));
  for (;;) {
    if (mode === Mode.Start) rest = trimJsWhitespaceStart(rest);
    const lineBreak = findJsLineBreak(rest);
    const at = lineBreak !== null ? lineBreak[0] : rest.length;
    const line = cut(rest, 0, at);
    const fromLineBreak = cut(rest, at);
    replacementText.add(line);
    if (mode === Mode.End) replacementText.truncate(trimJsWhitespaceEnd(replacementText.bytes()).length);
    if (lineBreak === null) break;
    const len = lineBreak[1];
    // A regular expression treats `\r\n` as two line terminators.
    const at2 = len === 2 ? 1 : len;
    const lineTerminator = cut(fromLineBreak, 0, at2);
    const nextLines = cut(fromLineBreak, at2);
    replacementText.add(lineTerminator);
    rest = nextLines;
  }
  if (spacing === Spacing.Always) {
    if (mode === Mode.Start) replacementText.push(ch(" "));
    else replacementText.insert(0, ch(" "));
  }
  return fixerReplace<Span, Pinned<Buf>>(fixer, range, replacementText);
}
