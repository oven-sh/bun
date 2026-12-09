"use on demand";
"use among threads";
import { trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { addressOfBytes } from "dough";
import { parsed as astParsed } from "../../ahead.ts";
import type { Comment, Parsed } from "../languages.ts";
import { Space, parseDirective } from "./comment.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { TokenKind, comments as tokensComments } from "../tokens/index.ts";

/** The label at the start of a comment that configures the linter. */
export const enum Label {
  /** `eslint` */
  Rules,
  /** `eslint-env` */
  Env,
  /** `eslint-enable` */
  Enable,
  /** `eslint-disable` */
  Disable,
  /** `eslint-disable-line` */
  DisableLine,
  /** `eslint-disable-next-line` */
  DisableNextLine,
  /** `exported` */
  Exported,
  /** `global`, `globals` */
  Global,
}

/**
 * `oxlint-disable` and the like mean the same as `eslint-disable` with an oxlint config:
 * `ResolvedConfig.understandsOxlintComments`.
 */
function labelOf(label: Bytes): Label | null {
  if (isText(label, "eslint")) return Label.Rules;
  if (isText(label, "eslint-env")) return Label.Env;
  if (isText(label, "eslint-enable") || isText(label, "oxlint-enable")) return Label.Enable;
  if (isText(label, "eslint-disable") || isText(label, "oxlint-disable")) return Label.Disable;
  if (isText(label, "eslint-disable-line") || isText(label, "oxlint-disable-line")) return Label.DisableLine;
  if (isText(label, "eslint-disable-next-line") || isText(label, "oxlint-disable-next-line")) return Label.DisableNextLine;
  if (isText(label, "exported")) return Label.Exported;
  if (isText(label, "global") || isText(label, "globals")) return Label.Global;
  return null;
}

/** A comment that configures the linter: an element of ESLint's `getInlineConfigNodes()`. */
export class ConfigComment implements Value {
  constructor(
    /** Includes the delimiters. */
    readonly span: Span,
    readonly label: Label,
    readonly labelSpan: Span,
    /** The text after the label, trimmed. */
    readonly value: Span,
    /** The text after ` -- `, trimmed. */
    readonly justification: Span,
    /**
     * `// eslint-disable` or `// eslint-enable`. ESLint doesn't let a line comment apply to more than one line, so it
     * treats these as ordinary comments.
     */
    readonly isOxlintOnly: boolean,
  ) {}
}

/** True if `value`, a comment without its delimiters, could start with a label. */
function mayStartWithLabel(value: Bytes): boolean {
  "use inline";
  const all = trimAsciiStart(value);
  if (all.length > 0 && (all[0] === 101 || all[0] === 111 || all[0] === 103 || all[0] === 11 || all[0] >= 128)) return true;
  return false;
}

/** The range within `outer` of `inner`, which is a slice of it. */
function rangeIn(outer: Bytes, inner: Bytes): Span {
  "use inline";
  const start = Math.min(Math.max(addressOfBytes(inner) - addressOfBytes(outer), 0), outer.length);
  return Span.new(start >>> 0, Math.min(start + inner.length, outer.length) >>> 0);
}

/**
 * `getInlineConfigNodes` as the languages in ESLint's own plugins implement it. Any kind of comment can have any of
 * these labels, and no other labels are recognized.
 */
function configCommentsOfLanguage(text: Bytes, parsed: Parsed): Vec<ConfigComment> {
  const all = parsed.comments.all();
  const vec = pinned(new Vec<ConfigComment>());
  for (const item of all) {
    const f = (comment: Comment): ConfigComment | null => {
      const joined = parsed.joined.all().find(item => item.value.equals(comment.value)) ?? null;
      let value: Bytes;
      if (joined !== null) {
        value = joined.getText();
      } else {
        const [from, to]: [usize, usize] = comment.value.range();
        if (!(from <= to && to <= text.length)) return null;
        value = cut(text, from, to);
      }
      const directive = parseDirective(value, Space.Js);
      if (!(directive !== null && mayStartWithLabel(value))) return null;
      const it = labelOf(directive.label);
      let label: Label | null;
      if (it !== null) {
        let starts = startsWithText(directive.label, "eslint");
        if (starts) {
          switch (it) {
            case Label.Rules:
            case Label.Enable:
            case Label.Disable:
            case Label.DisableLine:
            case Label.DisableNextLine:
              starts = true;
              break;
            default:
              starts = false;
          }
        }
        label = starts ? it : null;
      } else {
        label = null;
      }
      if (label === null) return null;
      const part = directive.label;
      const labelSpan = joined !== null ? joined.spanOf(rangeIn(value, part).range()) : rangeIn(text, part);
      const directivePart = directive.value;
      const x = joined !== null ? joined.spanOf(rangeIn(value, directivePart).range()) : rangeIn(text, directivePart);
      const part2 = directive.justification;
      const span = comment.span;
      const justification = joined !== null ? joined.spanOf(rangeIn(value, part2).range()) : rangeIn(text, part2);
      return new ConfigComment(span, label, labelSpan, /* value */ x, justification, /* isOxlintOnly */ false);
    };
    const configComment = f(item);
    if (configComment === null) continue;
    vec.push(configComment);
  }
  return vec.moved();
}

/** ESLint's `getInlineConfigNodes`. */
export function configComments(file: File): Vec<ConfigComment> {
  const text = file.hir.text;
  const parsed = astParsed(file);
  if (parsed !== null) return configCommentsOfLanguage(text, parsed);
  const space = file.language.isOxlint ? Space.Unicode : Space.Js;
  const comments = pinned(new Vec<ConfigComment>());
  const iterator = pinned(tokensComments(file));
  for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
    const kind = comment.raw.kind;
    let span: Span;
    let isLine: boolean;
    if (kind === TokenKind.Line) {
      span = comment.span();
      isLine = true;
    } else if (kind === TokenKind.Block) {
      span = comment.span();
      isLine = false;
    } else {
      continue;
    }
    const value = comment.commentValue();
    if (!mayStartWithLabel(value)) continue;
    const directive = parseDirective(value, space);
    if (directive === null) continue;
    const label = labelOf(directive.label);
    if (label === null) continue;
    const isOxlintOnly = isLine && (label === Label.Disable || label === Label.Enable);
    if (isLine && !isOxlintOnly && !(label === Label.DisableLine || label === Label.DisableNextLine)) continue;
    comments.push(
      new ConfigComment(
        span,
        label,
        rangeIn(text, directive.label),
        rangeIn(text, directive.value),
        rangeIn(text, directive.justification),
        isOxlintOnly,
      ),
    );
  }
  return comments.moved();
}
