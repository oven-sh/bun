"use on demand";
"use among threads";
import { stripPrefix, trimAsciiStart } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiLetter,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { isSomeAnd, unreachable } from "../../../rust/core.ts";
import { anyFrom, lastPositionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, indexOf, split } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { jsonStringify } from "../../bun-core/string/index.ts";
import { type Part, PartKind } from "./angular/microsyntax.ts";
import { CodeKind, type Expression, Parser, commentStart } from "./angular/parser.ts";
import { type Attribute, FLAGS_IS_INDENTATION_SENSITIVE, FLAGS_IS_WHITESPACE_SENSITIVE } from "./ast.ts";
import { printerPrintAttributeWith, printerPrintExpand } from "./embed.ts";
import { AngularExpression, Hug, hugShouldHugNonExpression, writeAngularExpression, writeString } from "./js.ts";
import type { Printer } from "./printer.ts";
import { ThrownParserFailed } from "./records.ts";
import { htmlTrimPreserveIndentation, minIndentation } from "./utilities.ts";
import { buildersText, emptyLine, expandParent, hardLineBreak, inLineSuffix, space } from "../ir/builders.ts";
import { textWidthSingle } from "../ir/element.ts";
import { type IrFormatterFormatter, write } from "../ir/formatter.ts";
import { HtmlRoot, InHtml, QuoteStyle } from "../options.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

/** The `//` comment at the end of an expression. */
class LineComment implements Value {
  constructor(
    /** Starts at the `//`. Trailing whitespace is trimmed. */
    readonly text: Bytes,
    /** The number of line breaks before it, up to 2. Two means there's an empty line before it. */
    readonly linesBefore: u8,
  ) {}

  /** `start` is its offset in `code`. */
  static new(code: Bytes, start: usize): LineComment {
    // `hasNewline(text, start, { backwards: true })`, `isPreviousLineEmpty(text, start)`
    let before = cut(code, 0, start);
    let linesBefore: u8 = 0;
    while (linesBefore < 2) {
      const x = lastPositionFrom(0, before.length, i => {
        const byte = before[i];
        return !(byte === 32 || byte === 9);
      });
      const lineEnd = x !== null ? x + 1 : 0;
      if (lineEnd > 0 && before[lineEnd - 1] === 10) {
        const rest = cut(before, 0, lineEnd - 1);
        before = rest;
      } else {
        break;
      }
      linesBefore = (linesBefore + 1) & 255;
    }
    return new LineComment(trimJsWhitespaceEnd(cut(code, start)), linesBefore);
  }

  isPrettierIgnore(): boolean {
    "use inline";
    return isText(trimJsWhitespace(cut(this.text, 2)), "prettier-ignore");
  }

  /** Prettier's `printTrailingComment`. */
  write(f: Pinned<IrFormatterFormatter>): void {
    const content = (f2: Pinned<IrFormatterFormatter>): void => {
      if (this.linesBefore === 0) space().fmt(f2);
      else if (this.linesBefore === 1) hardLineBreak().fmt(f2);
      else emptyLine().fmt(f2);
      writeString(this.text, f2);
    };
    inLineSuffix(f, content);
    write(f, expandParent());
  }
}

/** `/^[$_a-z][\w$]*(?:-[$_a-z][\w$])*$/i.test(name)` */
function isPlainMicrosyntaxKey(name: Bytes): boolean {
  if (name.length === 0) return false;
  const first = name[0];
  const rest = cut(name, 1);
  let count = 0;
  for (const item of rest) {
    if (!(isAsciiAlphanumeric(item) || item === 36 || item === 95)) break;
    count++;
  }
  const length = rest.length - count;
  const units = cut(rest, count);
  const count2 = Math.trunc(length / 3);
  const remainder = cut(rest, count + (length - (length % 3)));
  if (!((isAsciiLetter(first) || first === 36 || first === 95) && remainder.length === 0)) return false;
  let found: boolean = true;
  for (let i = 0; i < count2; i++) {
    const group = units.subarray(i * 3, (i + 1) * 3);
    if (!(
      group[0] === ch("-") &&
      (isAsciiLetter(group[1]) || group[1] === 36 || group[1] === 95) &&
      (isAsciiAlphanumeric(group[2]) || group[2] === 36 || group[2] === 95)
    )) {
      found = false;
      break;
    }
  }
  return found;
}

/** Returns the `key.name` of a node in the body of an `NGMicrosyntax`, or `null` if it has no `key`. */
function keyName(part: Part): Bytes | null {
  "use inline";
  if (part.kind === PartKind.Key || part.kind === PartKind.Expression) return null;
  return part.key.bytes();
}

/** `isNgForOf` */
function isNgForOf(part: Part, index: usize): boolean {
  return index === 1 && part.kind === PartKind.KeyedExpression && isText(part.key.bytes(), "of");
}

/** True if `code` has only what Angular considers whitespace. */
function isBlank(code: Bytes): boolean {
  for (;;) {
    if (code.length === 0) return true;
    if ((code.length >= 1 && code[0] <= ch(" ")) || (code.length >= 2 && code[0] === 194 && code[1] === 160)) {
      const rest =
        code.length >= 1 && code[0] <= ch(" ")
          ? cut(code, 1)
          : code.length >= 2 && code[0] === 194 && code[1] === 160
            ? cut(code, 2)
            : unreachable();
      code = rest;
    } else {
      return false;
    }
  }
}

/**
 * `text.split(/\{\{(.+?)\}\}/s)`: returns a text, followed any number of times by the contents of a `{{ }}` and
 * another text.
 */
function splitAtInterpolations(text: Bytes): Vec<Bytes> {
  const parts = pinned(new Vec<Bytes>());
  for (;;) {
    const start = indexOf(text, letters("{{"));
    if (start === null) break;
    const from = start + 3;
    if (from > text.length) break;
    const rest = cut(text, from);
    const index = indexOf(rest, letters("}}"));
    if (index === null) break;
    const len = index + 1;
    parts.push(cut(text, 0, start));
    parts.push(cut(text, start + 2, start + 2 + len));
    text = cut(text, start + 2 + len + 2);
  }
  parts.push(text);
  return parts.moved();
}

/** Runs `write` and wraps its output the way `formatAttributeValue` does. */
function printerWriteHugged(self: Pinned<Printer>, shouldHug: boolean | null, write: (a: Pinned<Printer>) => boolean): boolean {
  if (shouldHug === null) return write(self);
  if (shouldHug !== null && !shouldHug) return printerPrintExpand(self, true, write);
  self.out.startGroup();
  const isWritten = write(self);
  self.out.endGroup();
  return isWritten;
}

/**
 * Writes `expression`, or `ignored` instead of it, followed by the output of `writeRest`, wrapped the way
 * `formatAttributeValue` does.
 */
function printerWriteExpression(
  self: Pinned<Printer>,
  expression: Expression,
  ignored: Bytes | null,
  inHtml: InHtml,
  hug: Hug,
  writeRest: (a: Pinned<IrFormatterFormatter>) => void,
): boolean {
  const code = expression.code;
  if (code.kind === CodeKind.TypeScript) {
    const { code: code2, displayCode } = code;
    const expression = new AngularExpression(code2.bytes(), displayCode !== null ? displayCode.bytes() : null, ignored);
    return self.out.foreign(f => writeAngularExpression(f, expression, inHtml, hug, writeRest));
  }
  const printed = code.value;
  // `shouldHugJsExpression` never hugs this.
  return printerWriteHugged(self, hugShouldHugNonExpression(hug), printer => {
    printer.out.foreignAIrFormatterFormatterVoid(f => {
      writeString(ignored ?? printed.bytes(), f);
      writeRest(f);
    });
    return true;
  });
}

/** Writes an expression that's only a part of the output. */
function printerWritePart(self: Pinned<Printer>, expression: Expression, inHtml: InHtml): boolean {
  "use inline";
  return printerWriteExpression(self, expression, null, inHtml, Hug.Bare, given => {});
}

/** `__ng_action`, `__ng_binding`, `__ng_interpolation` */
function printerWriteChain(self: Pinned<Printer>, code: Bytes, inHtml: InHtml, hug: Hug): boolean {
  const isAction = inHtml.root === HtmlRoot.NgAction;
  const start = commentStart(code);
  const parser = pinned(Parser.new(code, start ?? code.length, isAction, self.stackCheck));
  const result = parser.parseChain();
  if (!!(result instanceof ThrownParserFailed)) return false;
  const [expressions, range] = result;
  const comment = start !== null ? LineComment.new(code, start) : null;
  // The comment is attached to the `NGEmptyExpression`, which doesn't print it.
  if (expressions.length === 0 && comment !== null) return false;
  const ignored = comment !== null && comment.isPrettierIgnore() ? cut(code, range[0], range[1]) : null;
  if (expressions.length === 1 && !isAction) {
    const expression = expressions.room[0];
    return printerWriteExpression(self, expression, ignored, inHtml, hug, f => {
      if (comment !== null) {
        comment.write(f);
        return;
      }
    });
  }
  // An `NGEmptyExpression` or an `NGChainedExpression`.
  return printerWriteHugged(self, hugShouldHugNonExpression(hug), printer => {
    if (!isAction) return true;
    let isWritten: boolean = true;
    if (ignored !== null) {
      printer.out.foreignAIrFormatterFormatterVoid(f => {
        writeString(ignored, f);
      });
    } else {
      printer.out.startGroup();
      if (expressions.length === 0) printer.out.token("()");
      const all = expressions.all();
      for (let index = 0; index < all.length; index++) {
        const expression = all[index];
        if (index > 0) {
          printer.out.token(";");
          printer.out.line();
        }
        if (!expression.hasSideEffect) printer.out.token("(");
        isWritten = isWritten && printerWritePart(printer, expression, inHtml);
        if (!expression.hasSideEffect) printer.out.token(")");
      }
      printer.out.endGroup();
    }
    if (comment !== null) {
      printer.out.foreignAIrFormatterFormatterVoid(f => {
        comment.write(f);
      });
    }
    return isWritten;
  });
}

/** Writes an `NGMicrosyntaxKey`. */
function printerWriteMicrosyntaxKey(self: Pinned<Printer>, name: Bytes): void {
  if (isPlainMicrosyntaxKey(name)) {
    self.out.text(name);
    return;
  }
  self.out.builtText(out => {
    jsonStringify(name, out);
  });
}

/** Writes an `NGMicrosyntaxExpression`. */
function printerWriteMicrosyntaxExpression(self: Pinned<Printer>, expression: Expression, alias: Bytes | null, inHtml: InHtml): boolean {
  "use inline";
  const isWritten = printerWritePart(self, expression, inHtml);
  if (alias !== null) {
    self.out.token(" as ");
    printerWriteMicrosyntaxKey(self, alias);
  }
  return isWritten;
}

/** `__ng_directive` */
function printerWriteMicrosyntax(self: Pinned<Printer>, code: Bytes, inHtml: InHtml, hug: Hug): boolean {
  const body = Parser.new(code, code.length, false, self.stackCheck).parseMicrosyntax();
  if (!!(body instanceof ThrownParserFailed)) return false;
  const item = body.length === 1 ? body.room[0] : null;
  if (body.length === 1 && item !== null && item.kind === PartKind.Expression) {
    const { expression, alias } = item;
    // The JavaScript formatter treats the only expression of an `NGMicrosyntax` like a binding.
    const inHtml2 = new InHtml(
      HtmlRoot.NgBinding,
      inHtml.isInAttribute,
      inHtml.isInInterpolation,
      inHtml.isInlineEventHandler,
      inHtml.isStyleAttribute,
      inHtml.quoteStyle,
      inHtml.hasSingleQuotes,
      inHtml.hasBabelTree,
    );
    return printerWriteExpression(self, expression, null, inHtml2, hug, f => {
      if (alias === null) return;
      write(f, " as ");
      if (isPlainMicrosyntaxKey(alias.bytes())) {
        buildersText(alias.bytes()).fmt(f);
        return;
      }
      f.writeBuiltText(out => {
        jsonStringify(alias.bytes(), out);
      });
    });
  }
  // `isNgForOfTrack` reads the key's name on the second node and throws if there's no key.
  let holds: boolean = 1 < body.length && keyName(body.room[1]) === null;
  if (holds) {
    const all = body.all();
    holds = anyFrom(2, all.length, i => {
      return all[i].kind === PartKind.KeyedExpression;
    });
  }
  if (holds) return false;
  return printerWriteHugged(self, hugShouldHugNonExpression(hug), printer => {
    let isWritten: boolean = true;
    const all = body.all();
    for (let index = 0; index < all.length; index++) {
      const part = all[index];
      if (isNgForOf(part, index)) {
        printer.out.token(" ");
      } else if (index > 0) {
        printer.out.token(";");
        printer.out.line();
      }
      const part2 = part;
      switch (part2.kind) {
        case PartKind.Key: {
          const name = part2.value;
          printerWriteMicrosyntaxKey(printer, name.bytes());
          break;
        }
        case PartKind.Expression: {
          const { expression, alias } = part2;
          isWritten = isWritten && printerWriteMicrosyntaxExpression(printer, expression, alias !== null ? alias.bytes() : null, inHtml);
          break;
        }
        case PartKind.KeyedExpression: {
          const { key, expression, alias } = part2;
          let isNg = isNgForOf(part, index);
          if (!isNg) {
            const bytes: Bytes | null = 1 < body.length ? keyName(body.room[1]) : null;
            isNg = bytes !== null && isText(bytes, "of") && isText(key.bytes(), "track");
          }
          let shouldNotPrintColon = isNg;
          if (!shouldNotPrintColon) {
            const part = body.length > 0 ? body.room[0] : null;
            shouldNotPrintColon = part !== null && part.kind === PartKind.Expression;
            if (shouldNotPrintColon) {
              if (index === 1) {
                if (isText(key.bytes(), "then") || isText(key.bytes(), "else") || isText(key.bytes(), "as")) shouldNotPrintColon = true;
                else shouldNotPrintColon = false;
              } else if (index === 2) {
                shouldNotPrintColon = isText(key.bytes(), "track");
                if (!shouldNotPrintColon) {
                  const holds =
                    isText(key.bytes(), "else") &&
                    isSomeAnd(1 < body.length ? body.room[1] : null, part => part.kind === PartKind.KeyedExpression);
                  shouldNotPrintColon = holds && isSomeAnd(1 < body.length ? keyName(body.room[1]) : null, bytes => isText(bytes, "then"));
                }
              } else {
                shouldNotPrintColon = false;
              }
            }
          }
          printerWriteMicrosyntaxKey(printer, key.bytes());
          printer.out.token(shouldNotPrintColon ? " " : ": ");
          isWritten = isWritten && printerWriteMicrosyntaxExpression(printer, expression, alias !== null ? alias.bytes() : null, inHtml);
          break;
        }
        case PartKind.Let: {
          const { key, value } = part2;
          printer.out.token("let ");
          printerWriteMicrosyntaxKey(printer, key.bytes());
          if (value !== null) {
            printer.out.token(" = ");
            printerWriteMicrosyntaxKey(printer, value.bytes());
          }
          break;
        }
        case PartKind.As: {
          const { key, alias } = part2;
          printerWriteMicrosyntaxKey(printer, key.bytes());
          printer.out.token(" as ");
          printerWriteMicrosyntaxKey(printer, alias.bytes());
          break;
        }
      }
    }
    return isWritten;
  });
}

/** `formatAttributeValue(code, textToDoc, { parser: "__ng_.." })`. Returns true if it was written. */
export function printerWriteAngularExpression(self: Pinned<Printer>, code: Bytes, inHtml: InHtml, hug: Hug): boolean {
  "use inline";
  if (inHtml.root === HtmlRoot.NgDirective) return printerWriteMicrosyntax(self, code, inHtml, hug);
  return printerWriteChain(self, code, inHtml, hug);
}

/** `printAngularI18n` */
function printerPrintAngularI18n(self: Pinned<Printer>, element: u32, value: Bytes): boolean {
  const parent = self.tree.nodes.room[element];
  return printerPrintExpand(self, !contains(value, letters("@@")), printer => {
    // `getTextValueParts`
    const text = trimJsWhitespace(value);
    if (parent.has(FLAGS_IS_WHITESPACE_SENSITIVE)) {
      // All separators in the `fill` are forced line breaks, so a plain array prints the same.
      if (parent.has(FLAGS_IS_INDENTATION_SENSITIVE)) {
        printer.out.text(text);
        return true;
      }
      const value = htmlTrimPreserveIndentation(text);
      const dedent = minIndentation(value);
      const iterator = split(value, letters("\n"));
      let count = 0;
      for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
        const i = count++;
        if (i > 0) printer.out.hardline();
        printer.out.text(dedent <= line.length ? cut(line, dedent) : NOTHING);
      }
      return true;
    }
    printer.out.startFill();
    printer.out.startItem();
    let rest: Bytes | null = text;
    const next = (): Bytes | null => {
      const text = rest;
      if (text === null) return null;
      let count = 0;
      for (const item of text) {
        if (isAsciiBlank(item)) break;
        count++;
      }
      const after = cut(text, count);
      rest = after.length !== 0 ? trimAsciiStart(after) : null;
      return cut(text, 0, count);
    };
    let count = 0;
    for (let index = next(); index !== null; index = next()) {
      const i = count++;
      if (i > 0) {
        printer.out.endItem();
        printer.out.startItem();
        printer.out.line();
        printer.out.endItem();
        printer.out.startItem();
      }
      printer.out.text(index);
    }
    printer.out.endItem();
    printer.out.endFill();
    return true;
  });
}

/** `printAngularInterpolation` */
function printerPrintAngularInterpolation(self: Pinned<Printer>, value: Bytes): boolean {
  const inHtml = new InHtml(
    HtmlRoot.NgInterpolation,
    /* isInAttribute */ true,
    /* isInInterpolation */ true,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const all = splitAtInterpolations(value).all();
  for (let index = 0; index < all.length; index++) {
    const part = all[index];
    if (index % 2 === 0) {
      self.out.text(part);
      continue;
    }
    // Two `line`s with an `NGEmptyExpression`, which prints nothing, between them. When Prettier measures
    // whether something fits, they count as a single space.
    if (isBlank(part)) {
      self.out.startGroup();
      self.out.token("{{");
      self.out.startIf(false, null);
      self.out.foreignAIrFormatterFormatterVoid(f => {
        f.writeText(letters("  "), textWidthSingle(1));
      });
      self.out.endIf();
      self.out.softline();
      self.out.softline();
      self.out.token("}}");
      self.out.endGroup();
      continue;
    }
    const attempt = self.out.startAttempt();
    self.out.startGroup();
    self.out.token("{{");
    self.out.startIndent();
    self.out.line();
    const isWritten = printerWriteAngularExpression(self, part, inHtml, Hug.Always);
    self.out.endIndent();
    self.out.line();
    self.out.token("}}");
    self.out.endGroup();
    if (!self.out.endAttempt(attempt, isWritten)) {
      self.out.token("{{");
      self.out.text(part);
      self.out.token("}}");
    }
  }
  return true;
}

/**
 * The printers in `embed/angular-attributes.js`. `value` has the quote entities decoded. Returns true if the
 * attribute was written.
 */
export function printerEmbedAngularAttribute(
  self: Pinned<Printer>,
  element: u32,
  attr: Pinned<Attribute>,
  rawValue: Bytes,
  value: Bytes,
): boolean {
  const name = attr.fullName();
  const name2 = cowDeref_U8s(name);
  const root: HtmlRoot | null =
    (startsWithText(name2, "(") && endsWithText(name2, ")")) || startsWithText(name2, "on-")
      ? HtmlRoot.NgAction
      : (startsWithText(name2, "[") && endsWithText(name2, "]")) ||
          startsWithText(name2, "bind-") ||
          startsWithText(name2, "bindon-") ||
          isText(name2, "ng-if") ||
          isText(name2, "ng-show") ||
          isText(name2, "ng-hide") ||
          isText(name2, "ng-class") ||
          isText(name2, "ng-style")
        ? HtmlRoot.NgBinding
        : startsWithText(name2, "*")
          ? HtmlRoot.NgDirective
          : null;
  if (root !== null) {
    const inHtml = new InHtml(
      root,
      /* isInAttribute */ true,
      /* isInInterpolation */ false,
      /* isInlineEventHandler */ false,
      /* isStyleAttribute */ false,
      QuoteStyle.Double,
      /* hasSingleQuotes */ false,
      /* hasBabelTree */ false,
    );
    return printerPrintAttributeWith(self, attr, printer => printerWriteAngularExpression(printer, value, inHtml, Hug.Expression));
  }
  // `/^i18n(?:-.+)?$/`
  const rest = stripPrefix(name2, "i18n");
  if (rest !== null && (rest.length === 0 || (rest.length > 1 && startsWithText(rest, "-"))))
    return printerPrintAttributeWith(self, attr, printer => printerPrintAngularI18n(printer, element, value));
  if (pinned(splitAtInterpolations(rawValue)).length > 1)
    return printerPrintAttributeWith(self, attr, printer => printerPrintAngularInterpolation(printer, value));
  return false;
}

/** `printAngularControlFlowBlockParameters` */
export function printerEmbedAngularControlFlowBlockParameters(self: Pinned<Printer>, block: u32, parameters: u32): boolean {
  const all = cowDeref_U8s(self.tree.nodes.room[block].name);
  if (!(isText(all, "if") || isText(all, "else if") || isText(all, "for") || isText(all, "switch") || isText(all, "case"))) return false;
  const content = self.tree.nodes.room[parameters].span.of(self.options.originalText);
  if (trimJsWhitespace(content).length === 0) return false;
  const inHtml = new InHtml(
    HtmlRoot.NgDirective,
    /* isInAttribute */ false,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const attempt = self.out.startAttempt();
  const isWritten = printerWriteAngularExpression(self, content, inHtml, Hug.Expression);
  return self.out.endAttempt(attempt, isWritten);
}

export function printerEmbedAngularLetDeclarationInitializer(self: Pinned<Printer>, id: u32): boolean {
  const tree = self.tree;
  const inHtml = new InHtml(
    HtmlRoot.NgBinding,
    /* isInAttribute */ false,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const attempt = self.out.startAttempt();
  const isWritten = printerWriteAngularExpression(self, cowDeref_U8s(tree.nodes.room[id].value), inHtml, Hug.Always);
  return self.out.endAttempt(attempt, isWritten);
}
