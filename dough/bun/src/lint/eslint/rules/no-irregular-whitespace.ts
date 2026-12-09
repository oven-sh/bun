"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../../rust/core.ts";
import { Formatter, isAsciiCode } from "../../../../rust/formatting.ts";
import { midpointUsize } from "../../../../rust/rare.ts";
import { Vec, filled, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { firstNonAscii, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { KeyKindTag } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeSpan } from "../../ast/node.ts";
import { type Node, NodeKind, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBool, objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, tokenBefore, tokenOrCommentContaining } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow irregular whitespace. */
export class NoIrregularWhitespace implements Value {
  constructor(
    readonly skipComments: boolean,
    readonly skipJsxText: boolean | null,
    readonly skipRegExps: boolean | null,
    readonly skipStrings: boolean,
    readonly skipTemplates: boolean | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-irregular-whitespace", Kind.Problem).recommended().reportsAtTheEnd().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  /**
   * True if the whitespace at `offset` is inside something the options allow it in. Each node that upstream looks at
   * is a single token: a string or regular expression `Literal`, a `TemplateElement`, a `JSXText`.
   *
   * `known` is the kind of the token that contains it.
   */
  isSkipped(file: File, offset: u32, known: TokenKind | null): boolean {
    const token = known !== null ? null : tokenOrCommentContaining(file, offset);
    const kind = known ?? (token !== null ? token.raw.kind : null);
    if (kind === null) return false;
    switch (kind) {
      case TokenKind.String:
        return this.skipStrings;
      case TokenKind.RegularExpression:
        return this.skipRegExps ?? skipsByDefault(file);
      case TokenKind.Template:
        return this.skipTemplates ?? skipsByDefault(file);
      case TokenKind.JsxText: {
        // An attribute's value is a string `Literal`.
        const before = token !== null ? tokenBefore(file, token) : null;
        if (before !== null && before.isPunctuator("=")) return this.skipStrings;
        return this.skipJsxText ?? skipsByDefault(file);
      }
      case TokenKind.Line:
      case TokenKind.Block:
      case TokenKind.Shebang:
        return this.skipComments;
      default:
        return false;
    }
  }

  check(cx: Pinned<Cx<NoIrregularWhitespace>>): void {
    const text = cx.base.file.hir.text;
    // ESLint strips a byte order mark from the text.
    let at: usize = startsWithText(text, "\xef\xbb\xbf") ? 3 : 0;
    // Nearly all text is ASCII, which has only two such characters. This is the end of the ASCII run that contains
    // `at`.
    let asciiEnd: usize = at;
    const found = pinned(new Vec<Span>());
    for (;;) {
      if (at >= text.length) break;
      const byte = text[at];
      const asciiCode = isAsciiCode(byte);
      let ahead: usize;
      if (asciiCode) {
        if (at >= asciiEnd) {
          const x = firstNonAscii(at <= text.length ? cut(text, at) : NOTHING);
          asciiEnd = x !== null ? at + x : text.length;
        }
        const ascii: Bytes = at <= asciiEnd && asciiEnd <= text.length ? cut(text, at, asciiEnd) : NOTHING;
        ahead = indexOfAny(ascii, letters("\u000b\f")) ?? ascii.length;
      } else {
        ahead = 0;
      }
      const start = at + ahead;
      const irregular = irregularAt(start <= text.length ? cut(text, start) : NOTHING);
      if (irregular === null) {
        at = start + 1;
        continue;
      }
      const [kind, len] = irregular;
      at = start + len;
      if (kind === Irregular.Whitespace && !oxlintReportsEachCharacter(cx.base.file)) {
        for (;;) {
          const irregular = irregularAt(at <= text.length ? cut(text, at) : NOTHING);
          if (!(irregular !== null && irregular[0] === Irregular.Whitespace)) break;
          const len = irregular[1];
          at += len;
        }
      }
      found.push(Span.new(start >>> 0, at >>> 0));
    }
    if (found.length === 0) return;
    const all = found.all();
    const tokenKinds = tokenKindsAt(cx.base.file, found.all()).all();
    const count = Math.min(all.length, tokenKinds.length);
    for (let i = 0; i < count; i++) {
      const whitespaceSpan = all[i];
      const kind = tokenKinds[i];
      if (!this.isSkipped(cx.base.file, whitespaceSpan.start, kind)) {
        // oxc's lexer makes the line separator that ends a `//` comment part of the comment, and doesn't record it.
        const before: u32 | null = whitespaceSpan.start >= 1 ? whitespaceSpan.start - 1 : null;
        const holds =
          cx.base.file.language.isOxlint &&
          isSomeAnd(irregularAt(slice(cx.base.file, whitespaceSpan)), irregularAt2 => irregularAt2[0] === Irregular.LineTerminator);
        const holds2 =
          holds &&
          isSomeAnd(
            before !== null ? tokenOrCommentContaining(cx.base.file, before) : null,
            it => it.raw.kind === TokenKind.Line && it.span().end === whitespaceSpan.start,
          );
        if (!holds2) {
          const gone = pinned(
            cx.report(whitespaceSpan, NO_IRREGULAR_WHITESPACE).hintWith(() => {
              const character = wtf8FirstCodepoint(slice(cx.base.file, whitespaceSpan));
              if (character === null) return null;
              const how = Formatter.with(1761607712, 4, null);
              return `This is U+${how.number(character.toString(16).toUpperCase(), "0x")}. Use a plain space or a line break.`;
            }),
          );
          gone.drop();
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoIrregularWhitespace {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new NoIrregularWhitespace(
      /* skipComments */ objectBoolOr(options2, "skipComments", false),
      /* skipJsxText */ objectBool(options2, "skipJSXText"),
      /* skipRegExps */ objectBool(options2, "skipRegExps"),
      /* skipStrings */ objectBoolOr(options2, "skipStrings", true),
      /* skipTemplates */ objectBool(options2, "skipTemplates"),
    );
  }

  finish(cx: Pinned<Cx<NoIrregularWhitespace>>): void {
    this.check(cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_IRREGULAR_WHITESPACE: Message = Message.new("noIrregularWhitespace", "Irregular whitespace not allowed.");

const enum Irregular {
  Whitespace,
  LineTerminator,
}

/** Returns the kind of irregular whitespace character that `text` starts with, and its length in bytes. */
function irregularAt(text: Bytes): [Irregular, usize] | null {
  if (text.length >= 1 && (text[0] === 11 || text[0] === 12)) return [Irregular.Whitespace, 1];
  if (text.length >= 2 && text[0] === 194 && (text[1] === 133 || text[1] === 160)) {
    // U+0085, U+00A0
    return [Irregular.Whitespace, 2];
  }
  if (text.length >= 3 && text[0] === 226 && text[1] === 128 && (text[2] === 168 || text[2] === 169)) {
    // U+2028, U+2029
    return [Irregular.LineTerminator, 3];
  }
  if (
    (text.length >= 3 && text[0] === 225 && text[1] === 154 && text[2] === 128) ||
    (text.length >= 3 && text[0] === 225 && text[1] === 160 && text[2] === 142) ||
    (text.length >= 3 && text[0] === 226 && text[1] === 128 && ((text[2] >= 128 && text[2] <= 139) || text[2] === 175)) ||
    (text.length >= 3 && text[0] === 226 && text[1] === 129 && text[2] === 159) ||
    (text.length >= 3 && text[0] === 227 && text[1] === 128 && text[2] === 128) ||
    (text.length >= 3 && text[0] === 239 && text[1] === 187 && text[2] === 191)
  ) {
    // U+1680, U+180E, U+2000 to U+200B, U+202F, U+205F, U+3000, U+FEFF
    return [Irregular.Whitespace, 3];
  }
  return null;
}

/** The default for `skipJSXText`, `skipRegExps` and `skipTemplates`: on in oxlint 1.87. */
function skipsByDefault(file: File): boolean {
  return file.language.isOxlint;
}

/** oxlint reports each character instead of each run of them. */
function oxlintReportsEachCharacter(file: File): boolean {
  return file.language.isOxlint;
}

/**
 * Returns the kind of the token that contains `offset`, if that's clear from `node`, the innermost node around it in a
 * file without JSX. `piece` caches the last template piece that was looked at.
 */
function kindOfTokenIn(node: Node, offset: u32, piece: Ref<Span>): TokenKind | null {
  if (node.kind === NodeKind.Expr) {
    const kind = node.value.kind();
    switch (kind.kind) {
      case ExprKindTag.String:
        return TokenKind.String;
      case ExprKindTag.Regex:
        return TokenKind.RegularExpression;
      case ExprKindTag.Template: {
        const template = kind.value;
        if (!piece.value.containsOffset(offset)) {
          const exprs = template.getExprs();
          const end = template.getExprs().getLen(Expr);
          let before: usize = 0;
          let end2: usize = end;
          while (before < end2) {
            const middle = midpointUsize(before, end2);
            const expr = exprs.get(middle, Expr);
            if (expr !== null && expr.span().end <= offset) before = middle + 1;
            else end2 = middle;
          }
          piece.value = template.quasiSpan(before);
        }
        return piece.value.containsOffset(offset) ? TokenKind.Template : null;
      }
      default:
        return null;
    }
  } else {
    if (node.kind === NodeKind.Prop) {
      const prop = node.value;
      const it = prop.key();
      const key = it !== null ? (it.kind.kind === KeyKindTag.String ? it : null) : null;
      if (key === null) return null;
      return key.span(prop.file).containsOffset(offset) ? TokenKind.String : null;
    }
    return null;
  }
}

/**
 * For each of `whitespaceSpans`, which are sorted, returns the kind of the token it starts in, where that can be
 * determined without tokenizing the file. Only nodes that contain one of them are visited.
 */
function tokenKindsAt(file: File, whitespaceSpans: Lasting<Span[]>): Vec<TokenKind | null> {
  const kinds = pinned(vecOf<TokenKind | null>(filled<TokenKind | null>(whitespaceSpans.length, null)));
  // In JSX, what counts as a string depends on where it is.
  if (file.hasExprs([ExprTag.Jsx])) return kinds.moved();
  let piece: Span = Span.default();
  const pending = pinned(vecOf<[Node, [usize, usize]]>([[{ kind: NodeKind.File, value: file }, [0, whitespaceSpans.length]]]));
  while (pending.length > 0) {
    const [node, within] = pending.pop();
    let next: usize = within[0];
    nodeForEachChild(node, child => {
      if (next === within[1]) return;
      const childSpan = nodeSpan(child);
      const to = within[1];
      const rest: Lasting<Span[]> = next <= to && to <= whitespaceSpans.length ? subarray(whitespaceSpans, next, to) : [];
      const first = next + partitionPoint(rest, 0, rest.length, it => it.start < childSpan.start);
      const after = next + partitionPoint(rest, 0, rest.length, it => it.start < childSpan.end);
      const from = next;
      const [from2, to2]: [usize, usize] = [from, first];
      const all: Lasting<(TokenKind | null)[]> = from2 <= to2 && to2 <= kinds.length ? subarray(kinds.room, from2, to2) : [];
      const spans: Lasting<Span[]> = from <= first && first <= whitespaceSpans.length ? subarray(whitespaceSpans, from, first) : [];
      const count = Math.min(all.length, spans.length);
      for (let i = 0; i < count; i++) {
        const whitespaceSpan = spans[i];
        const ref = new Ref<Span>(piece);
        const result = kindOfTokenIn(node, whitespaceSpan.start, ref);
        piece = ref.value;
        all[i] = result;
      }
      if (first < after) pending.push([child, [first, after]]);
      next = Math.max(after, first);
    });
    const from = next;
    const to = within[1];
    // These spans are in `node` but in none of its children.
    const [from2, to2]: [usize, usize] = [from, to];
    const all: Lasting<(TokenKind | null)[]> = from2 <= to2 && to2 <= kinds.length ? subarray(kinds.room, from2, to2) : [];
    const spans: Lasting<Span[]> = from <= to && to <= whitespaceSpans.length ? subarray(whitespaceSpans, from, to) : [];
    const count = Math.min(all.length, spans.length);
    for (let i = 0; i < count; i++) {
      const whitespaceSpan = spans[i];
      const ref = new Ref<Span>(piece);
      const result = kindOfTokenIn(node, whitespaceSpan.start, ref);
      piece = ref.value;
      all[i] = result;
    }
  }
  return kinds.moved();
}
