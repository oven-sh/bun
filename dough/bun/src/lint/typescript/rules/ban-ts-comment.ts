"use on demand";
"use among threads";
import { Buf, concat, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orNull } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, immutableLastIndexOfChar, indexOf, split } from "../../../bun-core/string/immutable.ts";
import {
  type JsLines,
  jsLines,
  jsLinesNext,
  trimJsWhitespace,
  trimJsWhitespaceStart,
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { body } from "../../ast/index.ts";
import { Stmt } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectGet, objectNumber, objectOf, objectStr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, PRESETS_RECOMMENDED, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { TokenKind, type TokensToken, comments } from "../../tokens/index.ts";
import { afterCommentDecoration } from "../../utils/oxlint.ts";
import { numberToString } from "../../utils/text.ts";
import { getStringLength } from "../../utils/ts-utils/nodes.ts";
import { type Json, JsonKind } from "../../../sema/json.ts";

/** Disallow `@ts-<directive>` comments or require descriptions after directives. */
export class BanTsComment implements Value {
  constructor(
    public minimumDescriptionLength: number,
    readonly tsCheck: DirectiveConfig,
    readonly tsExpectError: DirectiveConfig,
    readonly tsIgnore: DirectiveConfig,
    readonly tsNocheck: DirectiveConfig,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("ban-ts-comment", Kind.Problem).getHasSuggestions().withPresets(PRESETS_RECOMMENDED).withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  check(this: Pinned<BanTsComment>, cx: Pinned<Cx<Pinned<BanTsComment>>>): void {
    const file = cx.base.file;
    const isOxlint = file.language.isOxlint;
    const iterator = pinned(comments(file));
    for (;;) {
      const comment = iterator.next();
      if (comment === null) break;
      const found = isOxlint ? oxlintFindDirectiveInComment(comment) : findDirectiveInComment(comment);
      if (found === null) continue;
      const { directive, description } = found;
      // oxlint doesn't care where the comment is.
      if (directive === "nocheck" && !isOxlint) {
        const firstStatement = body(file).first(Stmt);
        if (firstStatement !== null) {
          const start = (firstStatement.exportSpan() ?? firstStatement.span()).start;
          if (lineOf(file, start) <= lineOf(file, comment.raw.start)) continue;
        }
      }
      const option =
        directive === "check"
          ? this.tsCheck
          : directive === "expect-error"
            ? this.tsExpectError
            : directive === "ignore"
              ? this.tsIgnore
              : this.tsNocheck;
      // oxlint points at the comment's content.
      const reportSpan = cx.base.file.language.isOxlint ? comment.commentValueSpan() : comment.span();
      switch (option.kind) {
        case DirectiveConfigKind.Allowed:
          break;
        case DirectiveConfigKind.Banned:
          if (directive === "ignore" && cx.base.file.language.isOxlint) {
            // In oxlint it's a fix. It rewrites the comment's content and replaces every `@ts-ignore` in it.
            const gone = pinned(
              cx.report(reportSpan, TS_IGNORE_INSTEAD_OF_EXPECT_ERROR).fix((fixer: File): Pinned<Fix> => {
                const iterator = split(comment.commentValue(), TS_IGNORE);
                const parts = pinned(new Vec<Bytes>());
                for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) parts.push(next);
                const buf = pinned(new Buf());
                let isFirst = true;
                for (const part of parts.all()) {
                  if (!isFirst) buf.addText("@ts-expect-error");
                  isFirst = false;
                  buf.add(part);
                }
                return fixerReplace<Span, Pinned<Buf>>(fixer, reportSpan, buf);
              }),
            );
            gone.drop();
            break;
          }
          if (directive === "ignore") {
            const gone = pinned(
              cx
                .report(reportSpan, TS_IGNORE_INSTEAD_OF_EXPECT_ERROR)
                .suggestBehaviorChange(REPLACE_TS_IGNORE_WITH_TS_EXPECT_ERROR, [], (fixer: File): Pinned<Fix> | null => {
                  const self_ = comment.commentValue();
                  const at = indexOf(self_, TS_IGNORE);
                  if (at === null) return null;
                  const isLineComment = comment.raw.kind === TokenKind.Line;
                  const open = isLineComment ? letters("//") : letters("/*");
                  const close = isLineComment ? NOTHING : letters("*/");
                  const after = cut(self_, at + TS_IGNORE.length);
                  return fixerReplace<TokensToken, Pinned<Buf>>(
                    fixer,
                    comment,
                    concat(open, cut(self_, 0, at), letters("@ts-expect-error"), after, close),
                  );
                }),
            );
            gone.drop();
            break;
          }
          cx.report(reportSpan, TS_DIRECTIVE_COMMENT).data("directive", directive).drop();
          break;
        case DirectiveConfigKind.AllowedWithDescription: {
          const format = option.value;
          // oxlint counts bytes, and checks the format whatever the length is.
          const length = isOxlint ? trimUnicodeWhitespace(description).length : getStringLength(trimJsWhitespace(description));
          const isShort = length < this.minimumDescriptionLength;
          if (isShort) {
            const gone = pinned(
              cx
                .report(reportSpan, TS_DIRECTIVE_COMMENT_REQUIRES_DESCRIPTION)
                .data("directive", directive)
                .data<Pinned<Buf>>("minimumDescriptionLength", numberToString(this.minimumDescriptionLength)),
            );
            gone.drop();
          }
          if ((isOxlint || !isShort) && format !== null && !format.test(description)) {
            cx.report(reportSpan, TS_DIRECTIVE_COMMENT_DESCRIPTION_NOT_MATCH_PATTERN)
              .data("directive", directive)
              .data<Pinned<Buf>>("format", Buf.of(format.source))
              .drop();
          }
          break;
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): BanTsComment {
    const options2 = optionsObject(options, 0);
    const number2 = objectNumber(options2, "minimumDescriptionLength");
    return new BanTsComment(
      /* minimumDescriptionLength */ number2 ?? 3,
      /* tsCheck */ newDirectiveConfig(objectGet(options2, "ts-check"), { kind: DirectiveConfigKind.Allowed }),
      /* tsExpectError */ newDirectiveConfig(objectGet(options2, "ts-expect-error"), {
        kind: DirectiveConfigKind.AllowedWithDescription,
        value: null,
      }),
      /* tsIgnore */ newDirectiveConfig(objectGet(options2, "ts-ignore"), { kind: DirectiveConfigKind.Banned }),
      /* tsNocheck */ newDirectiveConfig(objectGet(options2, "ts-nocheck"), { kind: DirectiveConfigKind.Banned }),
    );
  }

  start(this: Pinned<BanTsComment>, file: File): true | null {
    const iterator = pinned(comments(file));
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (contains(next.text(), letters("@ts-"))) {
        found = true;
        break;
      }
    }
    return found ? true : null;
  }

  finish(this: Pinned<BanTsComment>, cx: Pinned<Cx<Pinned<BanTsComment>>>): void {
    this.check(cx);
  }
}

const enum DirectiveConfigKind {
  /** `false`, or an object without a `descriptionFormat` */
  Allowed,
  /** `true` */
  Banned,
  /** `"allow-with-description"`, or with the `descriptionFormat` */
  AllowedWithDescription,
}
type DirectiveConfig =
  | { readonly kind: DirectiveConfigKind.Allowed }
  | { readonly kind: DirectiveConfigKind.Banned }
  | { readonly kind: DirectiveConfigKind.AllowedWithDescription; readonly value: Pinned<Regex> | null };

function newDirectiveConfig(option: Json | null, default_: DirectiveConfig): DirectiveConfig {
  if (option === null) return default_;
  if (option !== null && option.kind === JsonKind.Bool && option.value) return { kind: DirectiveConfigKind.Banned };
  if (option !== null && option.kind === JsonKind.String) return { kind: DirectiveConfigKind.AllowedWithDescription, value: null };
  const format = objectStr(objectOf(option), "descriptionFormat");
  if (format === null || (format !== null && format === "")) return { kind: DirectiveConfigKind.Allowed };
  return {
    kind: DirectiveConfigKind.AllowedWithDescription,
    value: orNull(() => Regex.new(format, ""), ThrownValidatorSyntaxError),
  };
}

const REPLACE_TS_IGNORE_WITH_TS_EXPECT_ERROR: Message = Message.new(
  "replaceTsIgnoreWithTsExpectError",
  'Replace "@ts-ignore" with "@ts-expect-error".',
);

const TS_DIRECTIVE_COMMENT: Message = Message.new(
  "tsDirectiveComment",
  'Do not use "@ts-{{directive}}" because it alters compilation errors.',
);

const TS_DIRECTIVE_COMMENT_DESCRIPTION_NOT_MATCH_PATTERN: Message = Message.new(
  "tsDirectiveCommentDescriptionNotMatchPattern",
  'The description for the "@ts-{{directive}}" directive must match the {{format}} format.',
);

const TS_DIRECTIVE_COMMENT_REQUIRES_DESCRIPTION: Message = Message.new(
  "tsDirectiveCommentRequiresDescription",
  'Include a description after the "@ts-{{directive}}" directive to explain why the @ts-{{directive}} is necessary. The description must be {{minimumDescriptionLength}} characters or longer.',
);

const TS_IGNORE_INSTEAD_OF_EXPECT_ERROR: Message = Message.new(
  "tsIgnoreInsteadOfExpectError",
  'Use "@ts-expect-error" instead of "@ts-ignore", as "@ts-ignore" will do nothing if the following line is error-free.',
);

const TS_IGNORE: Bytes = bytesOf("@ts-ignore");

class MatchedTsDirective implements Value {
  constructor(
    readonly directive: string,
    readonly description: Bytes,
  ) {}
}

/**
 * `/^\s*@ts-(?<directive>a|b)(?<description>.*)/` for the `directives` `a` and `b`, on text without line breaks after
 * the directive.
 */
function matchDirective(text: Bytes, directives: [string, string]): MatchedTsDirective | null {
  "use inline";
  return directiveAt(trimJsWhitespaceStart(text), [directives[0], directives[1]]);
}

function directiveAt(text: Bytes, directives: Lasting<string[]>): MatchedTsDirective | null {
  const rest = stripPrefix(text, "@ts-");
  if (rest === null) return null;
  let found: MatchedTsDirective | null = null;
  for (const directive of directives) {
    const f = (given: string): MatchedTsDirective | null => {
      const description = stripPrefix(rest, given);
      if (description === null) return null;
      return new MatchedTsDirective(given, description);
    };
    const matchedTsDirective = f(directive);
    if (matchedTsDirective !== null) {
      found = matchedTsDirective;
      break;
    }
  }
  return found;
}

function findDirectiveInComment(comment: TokensToken): MatchedTsDirective | null {
  const text = comment.commentValue();
  if (comment.raw.kind === TokenKind.Line) {
    // A pragma has two or three slashes.
    let rest: Bytes = stripPrefix(text, "/") ?? text;
    const pragma = matchDirective(rest, ["check", "nocheck"]);
    if (pragma !== null) return pragma;
    for (;;) {
      if (!(rest.length >= 1 && rest[0] === ch("/"))) break;
      const after = cut(rest, 1);
      rest = after;
    }
    return matchDirective(rest, SUPPRESSIONS);
  }
  let iterator = jsLines(text);
  let sum: Bytes | null = null;
  for (;;) {
    const ref = new Ref<JsLines>(iterator);
    const result = jsLinesNext(ref);
    iterator = ref.value;
    if (result === null) break;
    sum = result;
  }
  if (sum === null) return null;
  let rest = trimJsWhitespaceStart(sum);
  for (;;) {
    if (!(rest.length >= 1 && (rest[0] === ch("/") || rest[0] === ch("*")))) break;
    const after = cut(rest, 1);
    rest = after;
  }
  return matchDirective(rest, SUPPRESSIONS);
}

const SUPPRESSIONS: [string, string] = ["expect-error", "ignore"];

/** oxlint's `find_ts_comment_directive`, plus the matches it then ignores. Only a `\n` ends a line. */
function oxlintFindDirectiveInComment(comment: TokensToken): MatchedTsDirective | null {
  const value = comment.commentValue();
  const isBlock = comment.raw.kind === TokenKind.Block;
  if (comment.raw.kind === TokenKind.Shebang) return null;
  const at = immutableLastIndexOfChar(value, 10);
  let line: Bytes;
  if (at !== null && isBlock) {
    const from = at + 1;
    if (from > value.length) return null;
    line = cut(value, from);
  } else {
    line = value;
  }
  const found = directiveAt(afterCommentDecoration(line, isBlock), ["expect-error", "ignore", "nocheck", "check"]);
  if (found === null) return null;
  // A pragma has two slashes.
  const isNotPragma = isBlock || startsWithText(trimUnicodeWhitespaceStart(value), "/");
  return !(isNotPragma && (found.directive === "check" || found.directive === "nocheck")) ? found : null;
}
