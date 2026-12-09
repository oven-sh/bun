"use on demand";
"use among threads";
import { Buf, concat, stripSuffix, trimAsciiEnd } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiDigit,
  isText,
  kept,
  startsWith,
  startsWithText,
  upper,
} from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, saturatingAddUsize } from "../../../rust/formatting.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { mappedBytes, saturatingMulUsize } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, storeLatin1 } from "dough";
import {
  contains,
  containsChar,
  indexOfAny,
  indexOfCharPos,
  isRegexpWordByte,
  lastIndexOfAny,
  split,
} from "../../bun-core/string/immutable.ts";
import { crlfAsLf, trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { isAngularComponentProperty, isBlank, isEmbedCss } from "../css/embed.ts";
import { hasLanguageComment, isEmbedGraphql } from "../graphql/embed.ts";
import { FLAGS_HAS_END_SPAN, FLAGS_IS_SELF_CLOSING, Kind } from "./ast.ts";
import { type Parser, ParserKind, canBeParsed, optionsOfHost, writeDocument } from "./index.ts";
import { newParse, writeString } from "./js.ts";
import { writeMapped } from "./map-strings.ts";
import { withSortedClasses } from "./tailwind.ts";
import type { Tree } from "./utilities.ts";
import { ThrownFormatError } from "../index.ts";
import { Group, type Interned, LineMode, type Tag, TagKind } from "../ir/element.ts";
import { FormatElementKind, type IrFormatterFormatter, write } from "../ir/formatter.ts";
import { PrinterBuffers, PrinterOptions, ThrownPrintError, print } from "../ir/printer/index.ts";
import { type AstNodes, AstNodesKind, exprAstParent } from "../js/ast-nodes.ts";
import { NO_COMMENTS } from "../js/comments.ts";
import { JsFormatContext } from "../js/context.ts";
import { writeEmbeddedTemplateExpression } from "../js/print/template.ts";
import { EmbeddedLanguageFormatting, FormatOptions, HtmlRoot, HtmlWhitespaceSensitivity, LineEnding, flavorIsOxfmt } from "../options.ts";
import { indexOfFrom, startsWithWhiteSpace } from "../text.ts";
import { type Expr, type ExprKind, ExprKindTag, type Template, getValueOfExprKind } from "../../lint/ast/expr.ts";
import { CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";

export const PLACEHOLDER_START: Bytes = bytesOf("PRETTIER_HTML_PLACEHOLDER_");

const PLACEHOLDER_END: Bytes = bytesOf("_IN_JS");

/** `isAngularComponentTemplate`: `` @Component({ template: `..` }) ``. `parent` is the template's parent. */
function isAngularComponentTemplate(parent: AstNodes): boolean {
  return isAngularComponentProperty(parent, letters("template"));
}

/** `` html`..` ``. `e` is a template and `parent` is its parent. */
function hasHtmlTag(e: Expr, parent: AstNodes): boolean {
  if (parent.kind === AstNodesKind.TaggedTemplateExpression) {
    const tagged = parent.value;
    const kind = tagged.kind();
    const x =
      kind.kind === ExprKindTag.TaggedTemplate &&
      !kind.value.callee().eq2(e) &&
      kind.value.callee().kind().kind === ExprKindTag.Ident &&
      isText(kind.value.callee().text(), "html");
    if (x) return true;
  }
  return false;
}

/**
 * True if the template `e` might be formatted as HTML. Of the comments that mark a template as HTML, this only
 * recognizes one right before the template.
 */
export function canBeHtml(e: Expr): boolean {
  const to = e.span().start;
  let before = trimAsciiEnd(to <= e.file.hir.text.length ? cut(e.file.hir.text, 0, to) : NOTHING);
  for (;;) {
    const outside = stripSuffix(before, "(");
    if (outside === null) break;
    before = trimAsciiEnd(outside);
  }
  const parent = exprAstParent(e);
  return hasHtmlTag(e, parent) || isAngularComponentTemplate(parent) || endsWithText(before, "/* HTML */");
}

/** Returns the parser for the text of the template `e`, if `embed` treats it as HTML. */
function parserOf(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): Parser | null {
  if (!f.options().embeddedHtml || f.options().embeddedLanguageFormatting !== EmbeddedLanguageFormatting.Auto) return null;
  const parent = exprAstParent(e);
  let parser: Parser;
  if (hasHtmlTag(e, parent) || hasLanguageComment(e, parent, letters(" HTML "), f)) parser = { kind: ParserKind.Html };
  else if (isAngularComponentTemplate(parent)) parser = { kind: ParserKind.Angular };
  else return null;
  // CSS and GraphQL take precedence.
  const isInAnotherLanguage = isEmbedCss(e) || isEmbedGraphql(e, f);
  let holds = !isInAnotherLanguage;
  if (holds) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
    const from = ref.value[0];
    const end = ref.value[1];
    holds = allFrom(from, end, i => template.cooked(i) !== null);
  }
  return holds ? parser : null;
}

/**
 * Returns the text of `template` with placeholders. `counter` distinguishes them from the placeholders of an outer
 * template whose text contains this one.
 */
function textWithPlaceholders(template: Template, counter: u32): Buf {
  const text = pinned(new Buf());
  const end = template.quasiCount();
  for (let index = 0; index < end; index++) {
    if (index > 0) {
      text.add(PLACEHOLDER_START);
      text.addText(String(index - 1));
      text.push(ch("_"));
      text.addText(String(counter));
      text.add(PLACEHOLDER_END);
    }
    const cooked = template.cooked(index);
    text.add(cooked !== null ? cooked.bytes() : OF_TEXT_TABLE);
  }
  // An escape can produce a lone surrogate, which becomes U+FFFD once Prettier's output is written as UTF-8.
  let from: usize = 0;
  for (;;) {
    const at = indexOfCharPos(text.bytes(), 237, from);
    if (at === null) break;
    const at2 = at + 1;
    if (at2 < text.length && text.room[at2] >= 160) {
      const to = at + 3;
      if (at <= to && to <= text.length) {
        const half = cut(text.room, at, to);
        storeLatin1(half, 0, "\xef\xbf\xbd");
      }
    }
    from = at + 1;
  }
  if (containsChar(text.bytes(), 13)) {
    const crlf = crlfAsLf(text.bytes());
    const buf: Pinned<Buf> = crlf.kind === CowKind.Borrowed ? Buf.of(crlf.value) : crlf.value;
    return buf.moved();
  }
  return text.moved();
}

/** Returns the line break between the backticks and the text, or `null` if there's none. */
function surroundingLine(text: Bytes, options: Pinned<FormatOptions>): LineMode | null {
  "use inline";
  if (options.htmlWhitespaceSensitivity === HtmlWhitespaceSensitivity.Ignore) return LineMode.Hard;
  return startsWithWhiteSpace(text) && trimJsWhitespaceEnd(text).length < text.length ? LineMode.SoftOrSpace : null;
}

/**
 * Returns the number of `indent`s around the line that `e` starts on, assuming the file is already indented the way
 * it's going to be.
 */
function indentLevelInSource(e: Expr, options: Pinned<FormatOptions>, f: Pinned<IrFormatterFormatter>): u32 {
  const start = e.span().start;
  // A file that's one long line has its templates visited in order, so resume from the last search instead of
  // rescanning the line.
  const [knownAt, known]: [u32, u32] = f.context.lineStart;
  const from = knownAt <= start ? knownAt : 0;
  const text = e.file.hir.text;
  const searched = from <= start && start <= text.length ? cut(text, from, start) : NOTHING;
  const at = lastIndexOfAny(searched, letters("\n\r"));
  const lineStart = at !== null ? (((from + (at >>> 0)) >>> 0) + 1) >>> 0 : at === null && from === 0 ? 0 : known;
  f.context.lineStart = [start, lineStart];
  const indentWidth = Math.max(options.indentWidth, 1);
  let columns: u32 = 0;
  for (const byte of lineStart <= start && start <= text.length ? cut(text, lineStart, start) : NOTHING) {
    if (byte === ch(" ")) columns = (columns + 1) >>> 0;
    else if (byte === 9) columns = (columns + indentWidth) >>> 0;
    else break;
  }
  return Math.trunc(columns / indentWidth);
}

/** The label on a template's document. */
export const enum Label {
  /** `{ embed: true }` */
  Embed,
  /** `{ embed: true, hug: false }` */
  EmbedWithoutHug,
}

/**
 * Returns the label on `e`'s document if `e` is a template, tagged or not, that's formatted as HTML and isn't just
 * ` `` `.
 */
export function label(e: Expr, f: Pinned<IrFormatterFormatter>): Label | null {
  const kind = e.kind();
  const quasi = kind.kind === ExprKindTag.TaggedTemplate ? kind.value.template() : e;
  if (quasi === null) return null;
  const expr: [Expr, ExprKind] | null = [quasi, quasi.kind()];
  if (expr === null) return null;
  if (expr[1].kind !== ExprKindTag.Template) return null;
  const quasi2 = expr[0];
  const template = getValueOfExprKind(expr[1]);
  const parser = parserOf(quasi2, template, f);
  if (!(parser !== null && !isBlank(template))) return null;
  const text = pinned(textWithPlaceholders(template, f.options().htmlTemplateDepth));
  const label2 = canBeParsed(text.bytes(), parser)
    ? surroundingLine(text.bytes(), f.options()) !== null
      ? Label.Embed
      : Label.EmbedWithoutHug
    : null;
  return label2;
}

/** The callback of the `mapDoc` in `printEmbedHtmlLike`. */
class Substitutions implements Value {
  constructor(
    /** The substitutions' documents. */
    readonly expressions: Lasting<Interned[]>,
    /** `_`, the counter and the end of a placeholder. */
    readonly placeholderEnd: Inline<Pinned<Buf>>,
    /** `__embeddedInHtml`: a script's end tag would end the script that contains the template. */
    readonly isInHtml: boolean,
  ) {}

  /** Returns the start, the end and the number of the first placeholder in `text`. */
  findPlaceholder(this: Pinned<Substitutions>, text: Bytes): [usize, usize, usize] | null {
    let from: usize = 0;
    for (;;) {
      const start = indexOfFrom(text, PLACEHOLDER_START, from);
      if (start === null) break;
      const digitsStart = start + PLACEHOLDER_START.length;
      let count = 0;
      for (let i = digitsStart; i < text.length; i++) {
        if (!isAsciiDigit(text[i])) break;
        count++;
      }
      const end = digitsStart + count;
      if (count > 0 && startsWith(cut(text, end), this.placeholderEnd.bytes())) {
        let sum: usize = 0;
        for (let i = digitsStart; i < end; i++) sum = saturatingAddUsize(saturatingMulUsize(sum, 10), (text[i] - ch("0")) & 255);
        return [start, end + this.placeholderEnd.length, sum];
      }
      from = digitsStart;
    }
    return null;
  }

  needsEscapes(this: Pinned<Substitutions>, text: Bytes): boolean {
    "use inline";
    return indexOfAny(text, letters("\\`$")) !== null || (this.isInHtml && containsChar(text, ch("<")));
  }

  /** Writes `text`, which is between placeholders: `uncookTemplateElementValue`. */
  writeText(this: Pinned<Substitutions>, text: Bytes, isOneString: boolean, f: Pinned<IrFormatterFormatter>): void {
    if (text.length === 0) return;
    const needsEscapes = this.needsEscapes(text);
    let escaped: Pinned<Buf>;
    let text2: Bytes;
    if (!needsEscapes) {
      text2 = text;
    } else {
      const withEscapes = pinned(new Buf(text.length + 8));
      for (let index = 0; index < text.length; index++) {
        const byte = text[index];
        matched: {
          switch (byte) {
            case ch("\\"):
            case ch("`"):
              withEscapes.push(ch("\\"));
              break matched;
            case ch("$"): {
              const at = index + 1;
              if (at < text.length && text[at] === ch("{")) {
                withEscapes.push(ch("\\"));
                break matched;
              }
              break;
            }
            case ch("/"):
              if (this.isInHtml && index > 0 && startsWithEndOfScript(cut(text, index - 1))) {
                withEscapes.push(ch("\\"));
                break matched;
              }
              break;
          }
        }
        withEscapes.push(byte);
      }
      escaped = withEscapes;
      text2 = escaped.bytes();
    }
    if (isOneString) {
      writeString(text2, f);
      return;
    }
    f.writeText(text2, null);
  }

  changes(this: Pinned<Substitutions>, text: Bytes): boolean {
    return this.needsEscapes(text) || contains(text, PLACEHOLDER_START);
  }

  write(this: Pinned<Substitutions>, text: Bytes, isOneString: boolean, f: Pinned<IrFormatterFormatter>): void {
    let rest = text;
    for (;;) {
      const placeholder = this.findPlaceholder(rest);
      if (placeholder === null) break;
      const [start, end, number] = placeholder;
      this.writeText(cut(rest, 0, start), isOneString, f);
      if (number < this.expressions.length) {
        const expression = this.expressions[number];
        f.writeElement({ kind: FormatElementKind.Interned, value: expression });
      }
      rest = cut(rest, end);
    }
    this.writeText(rest, isOneString, f);
  }
}

/** `/^<\/(?=script\b)/i.test(text)` */
function startsWithEndOfScript(text: Bytes): boolean {
  "use inline";
  return (
    startsWithText(text, "</") &&
    2 <= 8 &&
    8 <= text.length &&
    eqIgnoreAsciiCase(cut(text, 2, 8), letters("script")) &&
    !(8 < text.length && isRegexpWordByte(text[8]))
  );
}

/**
 * True if an element of `tree` with a substitution in its name has no end tag. Prettier would add one: it turns
 * `<${a}>b` into `<${a}>b</${a}>`, which evaluates `a` twice. Such a template is left as it is.
 */
export function wouldRepeatSubstitution(tree: Pinned<Tree>): boolean {
  const all = tree.nodes.all();
  return all.some(
    x =>
      x.kind === Kind.Element &&
      (x.flags & (FLAGS_IS_SELF_CLOSING | FLAGS_HAS_END_SPAN)) === 0 &&
      cowDeref_U8s(x.name).length > PLACEHOLDER_START.length &&
      contains(mappedBytes(cowDeref_U8s(x.name), upper).bytes(), PLACEHOLDER_START),
  );
}

/**
 * True if `document`, the result of formatting `text`, still has the same number of substitutions. If not, oxfmt
 * leaves the template as it is.
 */
function keepsSubstitutionCount(text: Bytes, document: Interned, options: Pinned<FormatOptions>, f: Pinned<IrFormatterFormatter>): boolean {
  const base = PrinterOptions.new(options, text);
  const printerOptions = new PrinterOptions(
    base.indentWidth,
    base.printWidth,
    LineEnding.Lf,
    base.indentStyle,
    base.flavor,
    /* marksLineBreaksInTexts */ false,
  );
  const source = f.sourceText();
  const printed = pinned(new Buf());
  let result: true | ThrownPrintError;
  {
    const room = pinned(PrinterBuffers.default());
    result = print(document, f.storage, source, printerOptions, room, printed);
  }
  if (result instanceof ThrownPrintError) return false;
  const iterator = split(text, PLACEHOLDER_START);
  let count = 0;
  while (iterator.iteratorNext() !== null) count++;
  const iterator2 = split(printed.bytes(), PLACEHOLDER_START);
  let count2 = 0;
  while (iterator2.iteratorNext() !== null) count2++;
  return count === count2;
}

/**
 * Writes the template `e` as HTML if Prettier treats it as HTML: `printEmbedHtmlLike`. Returns true if it did, and
 * false if the text can't be parsed.
 */
export function writeTemplate(e: Expr, template: Template, f: Pinned<IrFormatterFormatter>): boolean {
  const parser = parserOf(e, template, f);
  if (parser === null) return false;
  if (isBlank(template)) {
    f.writeToken("``");
    return true;
  }
  const counter = f.options().htmlTemplateDepth;
  const text = pinned(textWithPlaceholders(template, counter));
  const how = f.options().tailwind;
  let text2: Pinned<Buf>;
  if (how !== null) {
    const parse = newParse(f.context.parseJavascript, f.options());
    text2 = withSortedClasses(text.bytes(), parser, how, parse) ?? text;
  } else {
    text2 = text;
  }
  const text22 = text2;
  const base = pinned(optionsOfHost(f.options(), parser));
  const htmlTemplateDepth = saturatingAddU32(counter, 1);
  const filepath = kept(f.filepath());
  const options = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      base.lineEnding,
      base.lineWidth,
      base.quoteStyle,
      base.jsxQuoteStyle,
      base.quoteProperties,
      base.trailingCommas,
      base.semicolons,
      base.arrowParentheses,
      base.bracketSpacing,
      base.bracketSameLine,
      base.attributePosition,
      base.expand,
      base.experimentalOperatorPosition,
      base.experimentalTernaries,
      base.embeddedLanguageFormatting,
      base.proseWrap,
      base.htmlWhitespaceSensitivity,
      base.vueIndentScriptAndStyle,
      base.svelte,
      filepath,
      /* parser */ null,
      /* rangeStart */ null,
      /* rangeEnd */ null,
      /* cursorOffset */ null,
      base.insertPragma,
      base.requirePragma,
      base.checkIgnorePragma,
      base.isInMarkdown,
      base.isMdxJsx,
      base.isMdxEsSyntax,
      base.embeddedHtml,
      htmlTemplateDepth,
      base.isInHtmlFile,
      base.formatJavascript,
      base.parseJavascript,
      base.parseParts,
      base.inHtml,
      base.flavor,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const line = surroundingLine(text22.bytes(), options);
  // The printer decides where the lines start. But languages that are printed separately (JSON, YAML, ..) need to
  // know the available width up front, so assume the indentation the file would have if it had been formatted before.
  const indentLevel = (indentLevelInSource(e, options, f) + bitOf(line !== null)) >>> 0;
  const slot = f.startCapture();
  // The code in the text is written with the formatter's options.
  const mine = NO_COMMENTS();
  const context = pinned(JsFormatContext.withoutFile(options.clone(), mine));
  // This is all that's ever checked about the file name.
  const path = options.isInHtmlFile ? letters(".html") : null;
  const writeResult = caught(
    () =>
      f.writeEmbeddedMaybeUsize(context, text22.bytes(), f2 => writeDocument(text22.bytes(), parser, path, options, true, indentLevel, f2)),
    ThrownFormatError,
  );
  const document = f.endCapture(slot);
  if (!!(writeResult instanceof ThrownFormatError)) return false;
  const topLevelCount = writeResult as usize;
  // Both tools format the HTML with Prettier's options.
  if (flavorIsOxfmt(f.options().flavor) && !keepsSubstitutionCount(text22.bytes(), document, options, f)) return false;
  // Written in source order, whatever the order of the placeholders, because comments are consumed in that order.
  const end = Math.max(template.quasiCount() - 1, 0);
  const expressions = pinned(new Vec<Interned>(64));
  expressions.reserve(end);
  for (let i = 0; i < end; i++) {
    expressions.push(
      f.captureWith(f2 => {
        writeEmbeddedTemplateExpression(template, i, f2);
      }),
    );
  }
  const substitutions: Gc<Ref<Pinned<Substitutions>>> = new Ref<Pinned<Substitutions>>(
    new Substitutions(
      expressions.all(),
      concat(letters("_"), bytesNear(String(counter)), PLACEHOLDER_END),
      f.options().inHtml.root !== HtmlRoot.None,
    ),
  );
  const isIndented = line !== null || topLevelCount > 1;
  const tag: Tag = { kind: TagKind.StartGroup, value: Group.new() };
  f.writeElement({ kind: FormatElementKind.Tag, value: tag });
  f.writeToken("`");
  if (line === null && startsWithWhiteSpace(text22.bytes())) f.writeToken(" ");
  if (isIndented) {
    const tag: Tag = { kind: TagKind.StartIndent };
    f.writeElement({ kind: FormatElementKind.Tag, value: tag });
  }
  if (line !== null) {
    f.writeElement({ kind: FormatElementKind.Line, value: line });
  }
  const tag2: Tag = { kind: TagKind.StartGroup, value: Group.new() };
  f.writeElement({ kind: FormatElementKind.Tag, value: tag2 });
  writeMapped(document, substitutions.value, f);
  const tag3: Tag = { kind: TagKind.EndGroup };
  f.writeElement({ kind: FormatElementKind.Tag, value: tag3 });
  if (isIndented) {
    const tag: Tag = { kind: TagKind.EndIndent };
    f.writeElement({ kind: FormatElementKind.Tag, value: tag });
  }
  if (line !== null) {
    f.writeElement({ kind: FormatElementKind.Line, value: line });
  } else if (line === null && trimJsWhitespaceEnd(text22.bytes()).length < text22.length) {
    f.writeToken(" ");
  }
  f.writeToken("`");
  const tag4: Tag = { kind: TagKind.EndGroup };
  f.writeElement({ kind: FormatElementKind.Tag, value: tag4 });
  return true;
}
