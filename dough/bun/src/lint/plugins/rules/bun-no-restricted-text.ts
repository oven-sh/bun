"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ExprKindTag } from "../../../ahead.ts";
import { ThrownVecU8 } from "../../../common/records.ts";
import type { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import type { Literal } from "../../literal.ts";
import { objectArray, objectHas, objectOf, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { type Match, Regex } from "../../regex/index.ts";
import { Subject } from "../../regex/subject.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { comments } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow text that matches a pattern in strings, templates, JSX text, comments and regular expressions. */
export class NoRestrictedText implements Value {
  constructor(readonly patterns: Lasting<Pattern[]>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "no-restricted-text", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Template, ExprTag.String, ExprTag.Regex]).stringLiterals().finish();
  }

  looksAt(textKind: TextKind): boolean {
    "use inline";
    return this.patterns.some(x => (x.textKinds & ((1 << textKind) & 255)) !== 0);
  }

  /** `span` covers the raw text, without its delimiters. */
  check(span: Span, textKind: TextKind, cx: Pinned<Cx<NoRestrictedText>>): void {
    const text = slice(cx.base.file, span);
    for (const pattern of this.patterns) {
      if ((pattern.textKinds & ((1 << textKind) & 255)) === 0) continue;
      const subject = pinned(Subject.new(text, true));
      let next: usize | null = 0;
      const next2 = (): Match | null => {
        const x = next;
        if (x === null) return null;
        const found = pattern.regex.findIn(subject, x);
        next = found !== null ? (found.isEmpty() ? pattern.regex.advance(text, found.end) : found.end) : null;
        return found;
      };
      for (let found = next2(); found !== null; found = next2()) {
        if (found.isEmpty()) continue;
        const at = Span.new((span.start + (found.start >>> 0)) >>> 0, (span.start + (found.end >>> 0)) >>> 0);
        const message = pattern.message;
        if (message !== null) {
          cx.report(at, RESTRICTED_WITH_MESSAGE).data<Pinned<Buf>>("message", Buf.of(message)).drop();
        } else {
          const source = pinned(Buf.of(pattern.regex.source));
          cx.report(at, RESTRICTED).data<Bytes>("text", found.asBytes()).data<Pinned<Buf>>("pattern", source).drop();
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoRestrictedText {
    const all = objectArray(optionsObject(options, 0), "patterns");
    const vec = pinned(new Vec<Pattern>());
    for (const item of all) {
      const f = (it: Lasting<[Pinned<Buf>, Json][]>): Pattern | null => {
        const listed = pinned(objectStrings(it, "in"));
        const regex: Pinned<Regex> | null = orNull(() => regexOf(it), ThrownVecU8);
        if (regex === null) return null;
        const str2 = objectStr(it, "message");
        const message: Bytes | null = str2 !== null ? bytesNear(str2) : null;
        let textKinds: u8 = 0;
        for (const item of [TEXT_KINDS[0], TEXT_KINDS[1], TEXT_KINDS[2], TEXT_KINDS[3], TEXT_KINDS[4]] as const) {
          if (!(!objectHas(it, "in") || listed.all().includes(item[0]))) continue;
          textKinds |= (1 << item[1]) & 255;
        }
        return new Pattern(regex, message, textKinds);
      };
      const pattern = f(objectOf(item));
      if (pattern === null) continue;
      vec.push(pattern);
    }
    return new NoRestrictedText(vec.all());
  }

  static validate(options: Lasting<Json[]>): void {
    for (const item of objectArray(optionsObject(options, 0), "patterns")) {
      const it = objectOf(item);
      pinned(regexOf(it));
    }
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (this.looksAt(TextKind.Strings)) on = on.stringLiterals();
    if (this.looksAt(TextKind.Templates)) on = on.withExprs([ExprTag.Template]);
    if (this.looksAt(TextKind.JsxText)) on = on.withExprs([ExprTag.String]);
    if (this.looksAt(TextKind.RegularExpressions)) on = on.withExprs([ExprTag.Regex]);
    if (this.looksAt(TextKind.Comments)) on = on.finish();
    return on.copy();
  }

  start(given: File): true | null {
    return this.patterns.length !== 0 ? true : null;
  }

  onStringLiteral(literal: Literal, cx: Pinned<Cx<NoRestrictedText>>): void {
    "use inline";
    this.check(literal.span.shrink(1, 1), TextKind.Strings, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRestrictedText>>): void {
    switch (e.tag()) {
      case ExprTag.Template: {
        const kind = e.kind();
        if (kind.kind !== ExprKindTag.Template) return;
        const template = kind.value;
        const end = template.quasiCount();
        for (let at = 0; at < end; at++) {
          // The text starts after the backtick or the `}`.
          const start = (template.quasiSpan(at).start + 1) >>> 0;
          this.check(Span.new(start, (start + (template.raw(at).length >>> 0)) >>> 0), TextKind.Templates, cx);
        }
        return;
      }
      case ExprTag.String:
        if (e.isJsxText()) {
          this.check(e.span(), TextKind.JsxText, cx);
          return;
        }
        return;
      case ExprTag.Regex:
        this.check(e.span(), TextKind.RegularExpressions, cx);
        return;
      default:
        return;
    }
  }

  finish(cx: Pinned<Cx<NoRestrictedText>>): void {
    const iterator = pinned(comments(cx.base.file));
    for (let comment = iterator.next(); comment !== null; comment = iterator.next()) this.check(comment.span(), TextKind.Comments, cx);
  }
}

class Pattern implements Value {
  constructor(
    readonly regex: Pinned<Regex>,
    readonly message: Bytes | null,
    /** Where the pattern applies, with one bit per `TextKind`. */
    readonly textKinds: u8,
  ) {}
}

const enum TextKind {
  Strings,
  Templates,
  JsxText,
  Comments,
  RegularExpressions,
}

const TEXT_KINDS: [[string, TextKind], [string, TextKind], [string, TextKind], [string, TextKind], [string, TextKind]] = [
  ["strings", TextKind.Strings],
  ["templates", TextKind.Templates],
  ["jsxText", TextKind.JsxText],
  ["comments", TextKind.Comments],
  ["regularExpressions", TextKind.RegularExpressions],
];

const RESTRICTED: Message = Message.new("restricted", "`{{text}}` matches the restricted pattern `{{pattern}}`.");
const RESTRICTED_WITH_MESSAGE: Message = Message.new("restrictedWithMessage", "{{message}}");

/** Compiles the regular expression of one `patterns` element. */
function regexOf(pattern: Lasting<[Pinned<Buf>, Json][]>): Regex {
  const source = objectStr(pattern, "pattern") ?? "";
  let result: Pinned<Regex>;
  try {
    result = Regex.new(source, objectStr(pattern, "flags") ?? "u");
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    throw new ThrownVecU8(Buf.ofText(`Invalid pattern "${source}": ${displayed(e.error)}`));
  }
  return result.moved();
}
