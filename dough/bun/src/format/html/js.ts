"use on demand";
"use among threads";
import { Buf, concat, trimAscii } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isAsciiAlphanumeric, isSame, isText, kept } from "../../../rust/bytes.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, isSameList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type SplitIterator, contains, containsChar, indexOfAny, split } from "../../bun-core/string/immutable.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32Cmp } from "../../common/answers.ts";
import { writeMapped } from "./map-strings.ts";
import {
  type FormatWith,
  type Group,
  type Indent,
  type Line,
  type Text,
  buildersText,
  formatWith,
  group,
  indent,
  lineSuffixBoundary,
  softLineBreak,
  softLineBreakOrSpace,
} from "../ir/builders.ts";
import { type Interned, type TextWidth, textWidthMultilineString } from "../ir/element.ts";
import { type IrFormatterFormatter, write } from "../ir/formatter.ts";
import { AstNodesKind, exprAsAstNodes, nodeAsAstNodes } from "../js/ast-nodes.ts";
import { NO_COMMENTS, forFile } from "../js/comments.ts";
import { JsFormatContext } from "../js/context.ts";
import { exprFmt } from "../js/format.ts";
import { FormatStatements, writeHashbang } from "../js/print/program.ts";
import { type SortImports, sortedText } from "../js/sort-imports/index.ts";
import { danglingComments, leadingComments } from "../js/trivia.ts";
import { COLLAPSE_ALL, type Collapse, Texts, collapseAmong, endsInTemplate } from "../js/utils/tailwindcss.ts";
import { Code, type Flavor, FormatOptions, HtmlRoot, InHtml, QuoteStyle, flavorIsOxfmt } from "../options.ts";
import { type Tailwind, Tidies } from "../tailwind.ts";
import { CommentsComment, commentCount } from "../../lint/ast/comments.ts";
import { KeyKindTag, Param, TypeParam } from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { type Iter, body, extension_VecU8Fn, slice } from "../../lint/ast/index.ts";
import { Stmt, StmtKindTag } from "../../lint/ast/stmt.ts";
import { type Node, NodeKind, walk } from "../../lint/ast/walk.ts";
import { TypesInJavaScript, rejectedByPrettierWith } from "../../lint/linter/syntax/index.ts";
import type { File } from "../../lint/runner.ts";
import { Span } from "../../lint/span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { BinOp, ExprTag } from "../../sema/hir.ts";

const PATHS_OF_TABLE: Lasting<Bytes[]> = [letters("dummy.tsx"), letters("dummy.ts")];

const PATHS_OF_DUMMY_TS_ETC: Lasting<Bytes[]> = [letters("dummy.ts"), letters("dummy.tsx")];

/** Prettier's parsers for programs. */
export const enum Syntax {
  /** `babel`: JavaScript with JSX. */
  Babel,
  /** `babel-ts`: TypeScript, with JSX if it parses that way. */
  BabelTs,
  /** `typescript`, for a file whose name doesn't tell whether it has JSX. */
  TypeScript,
  /** Only TypeScript without JSX, which is how oxfmt parses the scripts of a Vue file. */
  Ts,
  /** Only TypeScript with JSX, which is how oxfmt parses them if one has `lang="tsx"`. */
  Tsx,
}

/** `sourceType` */
export const enum SourceType {
  Script,
  Module,
  /** Try a module first, then a script. */
  Unknown,
}

/** The name of a file whose text is `(`, an expression and `)`. See `AstNodes.parent`. */
export const EXPRESSION_JSX: Bytes = bytesOf("\u0000.jsx");

export const EXPRESSION_TS: Bytes = bytesOf("\u0000.ts");

export const EXPRESSION_TSX: Bytes = bytesOf("\u0000.tsx");

/** Prettier's `isProbablyJsx`: `/(?:^[^"'`]*<\/|^[^/]{2}.*\/>)/m` */
export function isProbablyJsx(text: Bytes): boolean {
  // `</` with no quote between it and the start of its line.
  let rest: Bytes = contains(text, letters("</")) ? text : NOTHING;
  let isAfterQuote: boolean = false;
  for (;;) {
    const at: usize | null = indexOfAny(rest, letters("\"'`\n<"));
    if (at === null) break;
    switch (rest[at]) {
      case 10:
        isAfterQuote = false;
        break;
      case ch("<"): {
        if (isAfterQuote) break;
        const at2 = at + 1;
        if (!(at2 < rest.length && rest[at2] === ch("/"))) break;
        return true;
      }
      default:
        isAfterQuote = true;
    }
    rest = cut(rest, at + 1);
  }
  const iterator: Pinned<SplitIterator> = split(text, letters("\n"));
  let found: boolean = false;
  for (let line: Bytes | null = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    if (line.length >= 4 && line[0] !== ch("/") && line[1] !== ch("/") && contains(cut(line, 2), letters("/>"))) {
      found = true;
      break;
    }
  }
  return found;
}

/** Returns the options for code embedded in HTML that's formatted with `options`. */
export function optionsInHtml(options: Pinned<FormatOptions>, inHtml: InHtml): FormatOptions {
  // In an attribute, double quotes would have to be written as entities.
  const base = pinned(options.clone());
  return new FormatOptions(
    base.indentStyle,
    base.indentWidth,
    base.lineEnding,
    base.lineWidth,
    inHtml.isInAttribute || inHtml.hasSingleQuotes ? QuoteStyle.Single : options.quoteStyle,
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
    /* filepath */ null,
    /* parser */ null,
    /* rangeStart */ null,
    /* rangeEnd */ null,
    /* cursorOffset */ null,
    /* insertPragma */ false,
    /* requirePragma */ false,
    /* checkIgnorePragma */ false,
    /* isInMarkdown */ false,
    /* isMdxJsx */ false,
    /* isMdxEsSyntax */ false,
    base.embeddedHtml,
    base.htmlTemplateDepth,
    base.isInHtmlFile,
    base.formatJavascript,
    base.parseJavascript,
    base.parseParts,
    new InHtml(
      inHtml.root,
      inHtml.isInAttribute,
      inHtml.isInInterpolation,
      inHtml.isInlineEventHandler,
      inHtml.isStyleAttribute,
      options.quoteStyle,
      inHtml.hasSingleQuotes,
      inHtml.hasBabelTree,
    ),
    base.flavor,
    base.sortPackageJson,
    /* sortImports */ null,
    /* jsdoc */ null,
    base.tailwind,
    base.toml,
    base.debugComments,
    base.isReduced,
  );
}

/** A way to parse code. */
export const enum ParseKind {
  Function,
  Closure,
}
export type Parse =
  | { readonly kind: ParseKind.Function; readonly value: (a: Code, b: (a: File) => void) => void }
  | { readonly kind: ParseKind.Closure; readonly value: (a: Code, b: (a: File) => void) => void };

/** Uses `parse`, or else the parser in `options`. */
export function newParse(parse: ((a: Code, b: (a: File) => void) => void) | null, options: Pinned<FormatOptions>): Parse | null {
  "use inline";
  if (parse !== null) {
    return { kind: ParseKind.Closure, value: parse };
  }
  const javascript: ((a: Code, b: (a: File) => void) => void) | null = options.parseJavascript;
  return javascript !== null ? { kind: ParseKind.Function, value: javascript } : null;
}

/** Returns the parser for the code in the HTML that `f` writes. */
function parseFromFormatter(f: Pinned<IrFormatterFormatter>): Parse | null {
  return newParse(f.context.parseJavascript, f.options());
}

export function parseCall(self: Parse, path: Bytes, text: Bytes, isScript: boolean, then: (a: File) => void): void {
  "use inline";
  const code = new Code(path, text, isScript);
  if (self.kind === ParseKind.Function) {
    const parse = self.value;
    parse(code, then);
    return;
  }
  const parse = self.value;
  parse(code, then);
}

/** The kind of a piece of code. */
export const enum PieceKind {
  /**
   * The whole contents of a `<script>`, and the flavor to format it in. Import sorting and JSDoc rewriting treat it
   * as a file.
   */
  Script,
  /** The parameters of a function or a type, and the flavor to format them in. */
  Binding,
  Other,
}
export type Piece =
  | { readonly kind: PieceKind.Script; readonly value: Flavor }
  | { readonly kind: PieceKind.Binding; readonly value: Flavor }
  | { readonly kind: PieceKind.Other };

/** The outcome of parsing code one way. */
const enum AttemptKind {
  /** It doesn't parse that way. */
  ParseFailed,
  /** Nothing has been written. Parse this text instead. */
  Sorted,
  /** The return value of `write`. */
  Written,
}
type Attempt =
  | { readonly kind: AttemptKind.ParseFailed }
  | { readonly kind: AttemptKind.Sorted; readonly value: Pinned<Buf> }
  | { readonly kind: AttemptKind.Written; readonly value: boolean };

/**
 * Parses `code` as the file at each of `paths` until one has no errors, then calls `write` with that file and a
 * formatter that continues `f`'s document. Returns what `write` returns, or `false`, with nothing written, if `code`
 * doesn't parse.
 */
export function withFile(
  f: Pinned<IrFormatterFormatter>,
  code: Bytes,
  paths: Lasting<Bytes[]>,
  sourceType: SourceType,
  inHtml: InHtml,
  piece: Piece,
  write: (a: File, b: Pinned<IrFormatterFormatter>) => boolean,
): boolean {
  const parse = parseFromFormatter(f);
  if (parse === null) return false;
  const options = pinned(optionsInHtml(f.options(), inHtml));
  // In Prettier the file name is still the HTML file's, so `<T,>() => {}` keeps its comma because the name isn't
  // `.ts`. oxfmt prints a script like a separate file.
  const holds =
    piece.kind === PieceKind.Script && flavorIsOxfmt(piece.value)
      ? true
      : piece.kind === PieceKind.Binding && flavorIsOxfmt(piece.value)
        ? true
        : false;
  if (!holds) {
    const filepath = f.options().filepath;
    options.filepath = filepath !== null ? kept(filepath) : null;
  }
  // The class-sorting plugin only replaces the parsers for programs and `__js_expression`. oxfmt formats bindings
  // itself and doesn't sort classes there.
  const root = inHtml.root;
  const sortsClasses =
    piece.kind === PieceKind.Binding
      ? options.tailwind !== null && options.tailwind.followsPlugin
      : root === HtmlRoot.Program
        ? true
        : root === HtmlRoot.JsExpression
          ? isSameList<Bytes>(paths, [EXPRESSION_JSX], (x, y) => isSame(x, y))
          : false;
  if (!sortsClasses) options.tailwind = null as Pinned<Tailwind> | null;
  if (piece.kind === PieceKind.Binding) {
    options.flavor = piece.value;
  }
  // Prettier's plugins sort the imports in the text before it's parsed.
  let sortsText: Pinned<SortImports> | null = null;
  if (piece.kind === PieceKind.Script) {
    options.flavor = piece.value;
    options.jsdoc = f.options().jsdoc;
    const how = f.options().sortImports;
    if (how !== null && how.isAppliedByFormat()) {
      options.sortImports = how as Pinned<SortImports> | null;
      sortsText = how as Pinned<SortImports> | null;
    } else {
      sortsText = how as Pinned<SortImports> | null;
    }
  }
  let kinds: Lasting<boolean[]>;
  switch (sourceType) {
    case SourceType.Script:
      kinds = [true];
      break;
    case SourceType.Module:
      kinds = [false];
      break;
    default:
      kinds = [false, true];
      break;
  }
  for (const path of paths) {
    for (const isScript of kinds) {
      const sortsText2 = sortsText;
      let attempt: Attempt = { kind: AttemptKind.ParseFailed } as Attempt;
      parseCall(parse, path, code, isScript, file => {
        if (file.hasParseErrors || rejectedByPrettierWith(file, TypesInJavaScript.Rejected)) return;
        const comments = forFile(file, options);
        // Babel only treats `<!--` and `-->` as comments in code that's known to be a script.
        let holds: boolean = (sourceType as SourceType) !== SourceType.Script;
        if (holds) {
          const end = file.hir.comments.length;
          holds = anyFrom(0, end, i => {
            const comment = new CommentsComment(file, i);
            const at = comment.span().start;
            return at < file.hir.text.length && (file.hir.text[at] === 60 || file.hir.text[at] === 45);
          });
        }
        if (holds) return;
        const sorted = sortsText2 !== null ? sortedText(file, sortsText2) : null;
        if (sorted !== null) {
          attempt = { kind: AttemptKind.Sorted, value: sorted } as Attempt;
          return;
        }
        const context = pinned(JsFormatContext.new(file, options.clone(), comments));
        const count = commentCount(file);
        const isWritten =
          count === 0
            ? f.writeEmbedded(context, file.hir.text, f2 => write(file, f2))
            : f.tryWriteEmbedded(context, file.hir.text, f22 => {
                if (!write(file, f22)) return false;
                f22.comments().count();
                const comments = f22.comments();
                const commentsEnd = comments.count();
                let found: CommentsComment | null = null;
                for (let item = 0; item < commentsEnd; item++) {
                  const comment = comments.comment(item);
                  if (comment === null) continue;
                  if (comments.isPrinted(comment)) continue;
                  found = comment;
                  break;
                }
                return found === null;
              });
        attempt = { kind: AttemptKind.Written, value: isWritten } as Attempt;
      });
      const result = attempt as Attempt;
      let result2: Attempt;
      if (result.kind === AttemptKind.Sorted) {
        const sorted = result.value;
        const code = sorted.bytes();
        const sortsText: Pinned<SortImports> | null = null as Pinned<SortImports> | null;
        let attempt: Attempt = { kind: AttemptKind.ParseFailed } as Attempt;
        parseCall(parse, path, code, isScript, file => {
          if ((file.hasParseErrors as boolean) || rejectedByPrettierWith(file, TypesInJavaScript.Rejected)) return;
          const comments = forFile(file, options);
          let holds: boolean = (sourceType as SourceType) !== SourceType.Script;
          if (holds) {
            const end = file.hir.comments.length;
            holds = anyFrom(0, end, i => {
              const comment = new CommentsComment(file, i);
              const at = comment.span().start;
              return at < file.hir.text.length && (file.hir.text[at] === 60 || file.hir.text[at] === 45);
            });
          }
          if (holds) return;
          const sorted = sortsText !== null ? sortedText(file, sortsText) : null;
          if (sorted !== null) {
            attempt = { kind: AttemptKind.Sorted, value: sorted } as Attempt;
            return;
          }
          const context = pinned(JsFormatContext.new(file, options.clone(), comments));
          // Prettier's `ensureAllCommentsPrinted`. It throws, so the code is left as written:
          // `v-slot="/* comment */"`
          const count = commentCount(file);
          const isWritten =
            count === 0
              ? f.writeEmbedded(context, file.hir.text, f2 => write(file, f2))
              : f.tryWriteEmbedded(context, file.hir.text, f22 => {
                  if (!write(file, f22)) return false;
                  f22.comments().count();
                  const comments = f22.comments();
                  const commentsEnd = comments.count();
                  let found: CommentsComment | null = null;
                  for (let item = 0; item < commentsEnd; item++) {
                    const comment = comments.comment(item);
                    if (comment === null) continue;
                    if (comments.isPrinted(comment)) continue;
                    found = comment;
                    break;
                  }
                  return found === null;
                });
          attempt = { kind: AttemptKind.Written, value: isWritten } as Attempt;
        });
        result2 = attempt;
      } else {
        result2 = result;
      }
      const attempt2 = result2 as Attempt;
      if (attempt2.kind === AttemptKind.Written) {
        return attempt2.value;
      }
    }
  }
  return false;
}

/**
 * Returns `code`, the whole contents of a `<script>`, with its imports sorted. Returns `None` if nothing changes or it
 * doesn't parse.
 */
export function sortedScript(parse: Parse, code: Bytes, how: Pinned<SortImports>): Pinned<Buf> | null {
  for (const path of [letters("dummy.tsx"), letters("dummy.ts"), letters("dummy.jsx")] as const) {
    let sorted: Pinned<Buf> | null | undefined = undefined as Pinned<Buf> | null | undefined;
    parseCall(parse, path, code, false, file => {
      if (!file.hasParseErrors) {
        sorted = sortedText(file, how);
        return;
      }
    });
    const sorted2 = sorted;
    if (sorted2 !== undefined) return sorted2;
  }
  return null;
}

/** The language around an expression with classes. */
const enum Host {
  Vue,
  Angular,
  Svelte,
}

/** Finds the strings and templates in a program and sorts the classes in them. */
class ClassSorter implements Value {
  constructor(
    readonly tailwind: Pinned<Tailwind>,
    readonly host: Host,
    /** Every `+` and template around the current node, outermost first. */
    readonly enclosing: Inline<Pinned<Vec<Expr>>>,
    /** Replacements, as a span and its new text, in source order. */
    readonly changes: Inline<Pinned<Vec<[Span, Pinned<Buf>]>>>,
  ) {}

  /** Returns how to sort the texts of the template or string at `whole`. */
  how(this: Pinned<ClassSorter>, whole: Span): [Collapse, Tidies] {
    switch (this.host) {
      case Host.Angular:
        return [collapseAmong(this.enclosing.all(), whole, this.tailwind, [true, Texts.Unsorted]), this.tailwind.tidies()];
      case Host.Vue:
        return [collapseAmong(this.enclosing.all(), whole, this.tailwind, [false, Texts.Unseen]), this.tailwind.tidies()];
      default:
        // `removeDuplicates: false, collapseWhitespace: false`
        return [COLLAPSE_ALL, new Tidies(false, false)];
    }
  }

  /** `span` covers a string with its quotes, or a template without substitutions. */
  sortLiteral(this: Pinned<ClassSorter>, file: File, span: Span): void {
    const bytes = slice(file, span);
    if (bytes.length >= 2 && (bytes[0] === ch('"') || bytes[0] === ch("'") || bytes[0] === ch("`"))) {
      const content: Bytes = cut(bytes, 1, bytes.length - 1);
      const inner = Span.new((span.start + 1) >>> 0, (span.end - 1) >>> 0);
      const all: Lasting<[Bytes, Span][]> = [[content, inner]];
      const [collapse, tidies]: [Collapse, Tidies] = this.how(span);
      const count = 1;
      for (let index = 0; index < 1; index++) {
        const [text, span] = all[index];
        const ends = endsInTemplate(text, [index === 0, index + 1 === count], collapse);
        const sorted: Cow<Bytes, Pinned<Buf>> = this.tailwind.sortedWith(text, ends, tidies);
        if (!isSame(cowDeref_U8s(sorted), text)) {
          const buf: Pinned<Buf> = sorted.kind === CowKind.Borrowed ? Buf.of(sorted.value) : sorted.value;
          this.changes.push([span, buf]);
        }
      }
    }
  }

  enter(this: Pinned<ClassSorter>, node: Node): void {
    if (node.kind === NodeKind.Expr) {
      const e = node.value;
      const kind = e.kind();
      if (kind.kind === ExprKindTag.String && !e.isJsxText()) {
        this.sortLiteral(e.file, e.span());
      } else if (kind.kind === ExprKindTag.Template) {
        const template = kind.value;
        const count = template.quasiCount();
        const whole = e.span();
        const [collapse, tidies]: [Collapse, Tidies] = this.how(whole);
        for (let i = 0; i < count; i++) {
          const span = template.quasiSpan(i);
          const end = (span.end - (i + 1 === count ? 1 : 2)) >>> 0;
          const text = template.raw(i);
          const span2 = Span.new((span.start + 1) >>> 0, end);
          const ends = endsInTemplate(text, [i === 0, i + 1 === count], collapse);
          const sorted = this.tailwind.sortedWith(text, ends, tidies);
          if (!isSame(cowDeref_U8s(sorted), text)) {
            const buf: Pinned<Buf> = sorted.kind === CowKind.Borrowed ? Buf.of(sorted.value) : sorted.value;
            this.changes.push([span2, buf]);
          }
        }
      }
      if (isConcatenation(e)) {
        this.enclosing.push(e);
        return;
      }
      return;
    }
    if (node.kind === NodeKind.Prop) {
      const property = node.value;
      const key = property.key();
      if (key !== null) {
        const kind = key.kind;
        if (kind.kind === KeyKindTag.String || kind.kind === KeyKindTag.ComputedString) {
          const file = property.file;
          this.sortLiteral(file, key.innerSpan(file));
        }
      }
    }
  }

  exit(this: Pinned<ClassSorter>, node: Node): void {
    if (node.kind === NodeKind.Expr && isConcatenation(node.value)) {
      if (this.enclosing.length > 0) this.enclosing.pop();
    }
  }
}

function isConcatenation(e: Expr): boolean {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Template || (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add)) return true;
  return false;
}

/**
 * Does what `prettier-plugin-tailwindcss` does to `code`, an expression in a Vue or Angular attribute:
 * `transformDynamicJsAttribute`, `transformDynamicAngularAttribute`. Returns `null` if nothing changes or it doesn't
 * parse.
 */
export function withSortedClasses(parse: Parse, code: Bytes, tailwind: Pinned<Tailwind>, isAngular: boolean): Pinned<Buf> | null {
  const source = pinned(concat(BEFORE, code));
  let changes: Pinned<Vec<[Span, Pinned<Buf>]>> | null = null as Pinned<Vec<[Span, Pinned<Buf>]>> | null;
  for (const path of pathsOf(Syntax.BabelTs, code)) {
    parseCall(parse, path, source.bytes(), false, file => {
      if (!file.hasParseErrors) {
        const sorter = pinned(
          new ClassSorter(
            tailwind,
            isAngular ? Host.Angular : Host.Vue,
            /* enclosing */ new Vec<Expr>(),
            /* changes */ new Vec<[Span, Pinned<Buf>]>(),
          ),
        );
        walk(file, sorter);
        changes = sorter.changes;
        return;
      }
    });
    if (changes !== null) break;
  }
  const changes2 = changes;
  if (!(changes2 !== null && changes2.length !== 0)) return null;
  // A template's texts are visited before the expressions between them.
  sortSliceByKey<[Span, Pinned<Buf>], u32>(changes2.all(), it => it[0].start, u32Cmp);
  const sorted = pinned(new Buf(code.length));
  const from = BEFORE.length;
  let from2: usize = from as usize;
  const spans = changes2.all();
  for (const [span, text] of spans) {
    if (!(from2 <= span.start && span.start <= source.length)) return null;
    sorted.add(cut(source.room, from2, span.start));
    sorted.add(text.bytes());
    from2 = span.end;
  }
  if (from2 > source.length) return null;
  sorted.add(cut(source.room, from2, source.length));
  return sorted;
}

const BEFORE: Bytes = bytesOf("let __prettier_temp__ = ");

/**
 * Returns the replacements for `file`, the expression in the braces of a Svelte class attribute. The plugin's
 * `transformSvelte` sorts all its strings and templates, and changes nothing else about them.
 */
export function sortedInSvelte(file: File, tailwind: Pinned<Tailwind>): Vec<[Span, Pinned<Buf>]> {
  if (file.hasParseErrors) return new Vec<[Span, Pinned<Buf>]>();
  const sorter = pinned(
    new ClassSorter(tailwind, Host.Svelte, /* enclosing */ new Vec<Expr>(), /* changes */ new Vec<[Span, Pinned<Buf>]>()),
  );
  walk(file, sorter);
  return sorter.changes.moved();
}

export function pathsOf(syntax: Syntax, code: Bytes): Lasting<Bytes[]> {
  switch (syntax) {
    case Syntax.Babel:
      return [letters("dummy.jsx")];
    case Syntax.BabelTs:
      return PATHS_OF_TABLE;
    case Syntax.TypeScript:
      if (isProbablyJsx(code)) return PATHS_OF_TABLE;
      return PATHS_OF_DUMMY_TS_ETC;
    case Syntax.Ts:
      return [letters("dummy.ts")];
    default:
      return [letters("dummy.tsx")];
  }
}

/** Writes what Prettier prints for a `Program`, without the final line break. */
function writeStatements(file: File, f: Pinned<IrFormatterFormatter>): void {
  const program = nodeAsAstNodes({ kind: NodeKind.File, value: file });
  const owned = f.comments().ofNode(program);
  const isHashbangLast =
    !body(file).some(Stmt, it => it.kind().kind !== StmtKindTag.Empty) && owned.leading.isEmpty() && owned.dangling.isEmpty();
  // The program only owns comments if there's no statement to attach them to.
  writeHashbang(isHashbangLast, f);
  write(f, leadingComments(program), new FormatStatements(body(file)), danglingComments(program));
}

/** `textToDoc(code, { parser })` for a program. `flavor` is the flavor to format it in. Returns true if it was written. */
export function writeProgram(
  f: Pinned<IrFormatterFormatter>,
  code: Bytes,
  syntax: Syntax,
  sourceType: SourceType,
  inHtml: InHtml,
  flavor: Flavor,
): boolean {
  "use inline";
  return withFile(f, code, pathsOf(syntax, code), sourceType, inHtml, { kind: PieceKind.Script, value: flavor }, (file, f2) => {
    writeStatements(file, f2);
    return true;
  });
}

/** The wrapper that `formatAttributeValue` puts around the document. */
export const enum Hug {
  /** `group(doc)` */
  Always,
  /** `printExpand(doc)` */
  Never,
  /** `shouldHugJsExpression` */
  Expression,
  /** Nothing, because `textToDoc` is called directly. */
  Bare,
}

/** `shouldHugJsExpression`, for the node in the root. */
function shouldHugJsExpression(e: Expr, root: HtmlRoot): boolean {
  const astNodes = exprAsAstNodes(e);
  if (astNodes.kind === AstNodesKind.ObjectExpression || astNodes.kind === AstNodesKind.ArrayExpression) return true;
  if (astNodes.kind === AstNodesKind.TemplateLiteral || astNodes.kind === AstNodesKind.StringLiteral) {
    if (root === HtmlRoot.VueExpression || root === HtmlRoot.NgBinding || root === HtmlRoot.NgDirective) return true;
    return false;
  }
  return false;
}

/** Returns whether `formatAttributeValue` hugs a root that contains `e`, or `null` if it isn't called. */
function hugShouldHugExpression(self: Hug, e: Expr, root: HtmlRoot): boolean | null {
  "use inline";
  if (self === Hug.Expression) return shouldHugJsExpression(e, root);
  return hugShouldHugNonExpression(self);
}

/** The same, for a root that `shouldHugJsExpression` rejects. */
export function hugShouldHugNonExpression(self: Hug): boolean | null {
  "use inline";
  switch (self) {
    case Hug.Always:
      return true;
    case Hug.Never:
    case Hug.Expression:
      return false;
    default:
      return null;
  }
}

/** Writes `content` wrapped the way `formatAttributeValue` does. */
function writeHugged(shouldHug: boolean | null, content: FormatWith, f: Pinned<IrFormatterFormatter>): void {
  if (shouldHug === null) {
    content.fmt(f);
    return;
  }
  if (shouldHug !== null && shouldHug) {
    group(content).fmt(f);
    return;
  }
  write(f, indent<[Line, FormatWith]>([softLineBreak(), content]), softLineBreak());
}

/** Returns the expression in `file` if its text is `(`, an expression, a line break and `)`. */
export function expressionOf(file: File): Expr | null {
  const statements = pinned(body(file).iter());
  const statement = statements.next(Stmt);
  const stmt = statements.next(Stmt);
  if (!(statement !== null && stmt === null)) return null;
  const kind = statement.kind();
  if (kind.kind !== StmtKindTag.Expr) return null;
  const e = kind.value;
  const outer = e.outerSpan();
  return e.span().start > 0 && outer.start === 0 && outer.end === file.hir.text.length ? e : null;
}

/** Words that can't be identifiers, or only in some places. */
function isReservedWord(name: Bytes): boolean {
  if (
    isText(name, "arguments") ||
    isText(name, "async") ||
    isText(name, "await") ||
    isText(name, "break") ||
    isText(name, "case") ||
    isText(name, "catch") ||
    isText(name, "class") ||
    isText(name, "const") ||
    isText(name, "continue") ||
    isText(name, "debugger") ||
    isText(name, "default") ||
    isText(name, "delete") ||
    isText(name, "do") ||
    isText(name, "else") ||
    isText(name, "enum") ||
    isText(name, "eval") ||
    isText(name, "export") ||
    isText(name, "extends") ||
    isText(name, "false") ||
    isText(name, "finally") ||
    isText(name, "for") ||
    isText(name, "function") ||
    isText(name, "if") ||
    isText(name, "implements") ||
    isText(name, "import") ||
    isText(name, "in") ||
    isText(name, "instanceof") ||
    isText(name, "interface") ||
    isText(name, "let") ||
    isText(name, "new") ||
    isText(name, "null") ||
    isText(name, "package") ||
    isText(name, "private") ||
    isText(name, "protected") ||
    isText(name, "public") ||
    isText(name, "return") ||
    isText(name, "static") ||
    isText(name, "super") ||
    isText(name, "switch") ||
    isText(name, "this") ||
    isText(name, "throw") ||
    isText(name, "true") ||
    isText(name, "try") ||
    isText(name, "typeof") ||
    isText(name, "var") ||
    isText(name, "void") ||
    isText(name, "while") ||
    isText(name, "with") ||
    isText(name, "yield")
  )
    return true;
  return false;
}

/**
 * Most expressions in templates are `a`, `a.b.c` or `!a`. Those are written here without parsing, the way
 * `printMemberExpression` prints them. Returns true if `code` is one.
 */
export function writePath(f: Pinned<IrFormatterFormatter>, code: Bytes, hug: Hug): boolean {
  const code2 = trimAscii(code);
  let count = 0;
  for (const item of code2) {
    if (item !== ch("!")) break;
    count++;
  }
  const path = cut(code2, count);
  const names = split(path, letters("."));
  const first = names.next();
  if (!(
    first !== null &&
    first.length >= 1 &&
    ((first[0] >= ch("a") && first[0] <= ch("z")) ||
      (first[0] >= ch("A") && first[0] <= ch("Z")) ||
      first[0] === ch("_") ||
      first[0] === ch("$")) &&
    first.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 36) &&
    (!isReservedWord(first) || isText(first, "this"))
  ))
    return false;
  const iterator = pinned(names.clone());
  let found: boolean = true;
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    if (!(
      name.length >= 1 &&
      ((name[0] >= ch("a") && name[0] <= ch("z")) ||
        (name[0] >= ch("A") && name[0] <= ch("Z")) ||
        name[0] === ch("_") ||
        name[0] === ch("$")) &&
      name.every(x => isAsciiAlphanumeric(x) || x === 95 || x === 36)
    )) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  const namesIterator = pinned(names.clone());
  let count2 = 0;
  while (namesIterator.iteratorNext() !== null) count2++;
  const content = formatWith(f2 => {
    // Through the end of the first name.
    let end: usize = code2.length - path.length + first.length;
    buildersText(cut(code2, 0, end)).fmt(f2);
    const iterator = pinned(names.clone());
    for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
      const lookup = buildersText(cut(code2, end, end + 1 + name.length));
      end += 1 + name.length;
      lineSuffixBoundary().fmt(f2);
      if (count2 === 1 && !isText(first, "this")) lookup.fmt(f2);
      else group(indent<[Line, Text]>([softLineBreak(), lookup])).fmt(f2);
    }
  });
  writeHugged(hugShouldHugNonExpression(hug), content, f);
  return true;
}

/**
 * `formatAttributeValue(code, textToDoc, { parser })` for the parsers that take an expression. Returns true if it was
 * written.
 */
export function writeExpression(f: Pinned<IrFormatterFormatter>, code: Bytes, isTypescript: boolean, inHtml: InHtml, hug: Hug): boolean {
  if (writePath(f, code, hug)) return true;
  const wrapped = pinned(concat(letters("("), code, letters("\n)")));
  const path = isTypescript ? EXPRESSION_TS : EXPRESSION_JSX;
  return withFile(f, wrapped.bytes(), [path], SourceType.Module, inHtml, { kind: PieceKind.Other }, (file, f2) => {
    const e = expressionOf(file);
    if (e === null) return false;
    const shouldHug = hugShouldHugExpression(hug, e, inHtml.root);
    const content = formatWith(f3 => {
      exprFmt(e, f3);
    });
    writeHugged(shouldHug, content, f2);
    return true;
  });
}

/** An Angular expression. */
export class AngularExpression implements Value {
  constructor(
    /** `(`, the expression as TypeScript, a line break and `)`. */
    readonly code: Bytes,
    /** A copy of `code` with the same length, with the original names where TypeScript wouldn't accept them. */
    readonly displayCode: Bytes | null,
    /** Written instead of the expression if it has a `prettier-ignore` comment. */
    readonly ignored: Bytes | null,
  ) {}
}

/** Writes what's a single string in Prettier, whatever it contains. */
export function writeString(text: Bytes, f: Pinned<IrFormatterFormatter>): void {
  let width: TextWidth | null;
  if (containsChar(text, 10)) {
    const iterator = split(text, letters("\n"));
    let sum: u32 = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) sum += f.stringWidth(next);
    width = textWidthMultilineString(sum);
  } else {
    width = null;
  }
  f.writeText(text, width);
}

/**
 * `formatAttributeValue(code, textToDoc, { parser })` for the parsers of `angular-estree-parser`, if the root is a
 * single expression. `writeRest` writes what follows the expression. Returns true if it was written.
 */
export function writeAngularExpression(
  f: Pinned<IrFormatterFormatter>,
  expression: AngularExpression,
  inHtml: InHtml,
  hug: Hug,
  writeRest: (a: Pinned<IrFormatterFormatter>) => void,
): boolean {
  const parse = parseFromFormatter(f);
  if (parse === null) return false;
  // The class-sorting plugin doesn't replace the Angular parsers.
  const base = pinned(optionsInHtml(f.options(), inHtml));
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
      base.filepath,
      base.parser,
      base.rangeStart,
      base.rangeEnd,
      base.cursorOffset,
      base.insertPragma,
      base.requirePragma,
      base.checkIgnorePragma,
      base.isInMarkdown,
      base.isMdxJsx,
      base.isMdxEsSyntax,
      base.embeddedHtml,
      base.htmlTemplateDepth,
      base.isInHtmlFile,
      base.formatJavascript,
      base.parseJavascript,
      base.parseParts,
      base.inHtml,
      base.flavor,
      base.sortPackageJson,
      base.sortImports,
      base.jsdoc,
      /* tailwind */ null,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  let isWritten: boolean = false;
  parseCall(parse, EXPRESSION_TS, expression.code, false, file => {
    const expr = expressionOf(file);
    if (!(expr !== null && !file.hasParseErrors)) return;
    const displayCode = expression.displayCode;
    let source: Bytes;
    if (displayCode === null) {
      source = file.hir.text;
    } else {
      const displayCode2 = extension_VecU8Fn(file, () => Buf.of(displayCode));
      if (displayCode2 !== null) source = displayCode2.bytes();
      else return;
    }
    const shouldHug = hugShouldHugExpression(hug, expr, inHtml.root);
    // An assignment only goes without parentheses in an `NGChainedExpression`.
    const needsParentheses = expr.tag() === ExprTag.Assign && inHtml.root !== HtmlRoot.NgAction;
    const content = formatWith(f2 => {
      const text = expression.ignored;
      if (text !== null) writeString(text, f2);
      else write(f2, needsParentheses ? "(" : null, expr, needsParentheses ? ")" : null);
      writeRest(f2);
    });
    const mine = NO_COMMENTS();
    const context = pinned(JsFormatContext.new(file, options.clone(), mine));
    f.writeEmbedded_3(context, source, f2 => {
      writeHugged(shouldHug, content, f2);
    });
    isWritten = true;
  });
  return isWritten;
}

/** The same for a program. `shouldHugJsExpression` sees a `File` as the root, which it doesn't hug. */
export function writeProgramInAttribute(f: Pinned<IrFormatterFormatter>, code: Bytes, syntax: Syntax, inHtml: InHtml, hug: Hug): boolean {
  return withFile(f, code, pathsOf(syntax, code), SourceType.Unknown, inHtml, { kind: PieceKind.Other }, (file, f2) => {
    const content = formatWith(f3 => {
      writeStatements(file, f3);
    });
    writeHugged(hugShouldHugNonExpression(hug), content, f2);
    return true;
  });
}

/** The part that `printHtmlBinding` prints of a program that's a single declaration. */
export const enum Binding {
  /** `__isVueBindings`: the parameters of `function _(..) {}`. */
  Parameters,
  /** `__isVueForBindingLeft`: the same, in parentheses unless there's exactly one. */
  ForLeft,
  /** `__isEmbeddedTypescriptGenericParameters`: the type parameters of `type T<..> = any`. */
  TypeParameters,
}

/**
 * `group(printHtmlBinding(..))` for `before`, `code` and `after` concatenated. `flavor` is the flavor to format it in.
 * Returns true if it was written.
 */
export function writeBinding(
  f: Pinned<IrFormatterFormatter>,
  code: Bytes,
  isTypescript: boolean,
  inHtml: InHtml,
  given: [Binding, Flavor],
): boolean {
  const [binding, flavor] = given;
  let before: Bytes;
  let after: Bytes;
  if (binding === Binding.Parameters || binding === Binding.ForLeft) {
    before = letters("function _(");
    after = letters(") {}");
  } else {
    before = letters("type T<");
    after = letters("> = any");
  }
  const program = pinned(concat(before, code, after));
  const syntax = isTypescript ? Syntax.BabelTs : Syntax.Babel;
  return withFile(
    f,
    program.bytes(),
    pathsOf(syntax, program.bytes()),
    SourceType.Unknown,
    inHtml,
    { kind: PieceKind.Binding, value: flavor },
    (file, f2) => {
      const statement = body(file).iter().next(Stmt);
      if (statement === null) return false;
      const separator = formatWith(f3 => {
        write(f3, ",", softLineBreakOrSpace());
      });
      const kind = statement.kind();
      if (binding === Binding.TypeParameters && kind.kind === StmtKindTag.TypeAlias) {
        const alias = kind.value;
        const content = formatWith(f3 => {
          f3.joinWith(separator).entriesIter<FormatWith, TypeParam, Pinned<Iter<TypeParam>>, typeof TypeParam>(
            alias.typeParams().iter(),
            TypeParam,
          );
        });
        // The root is a `File`, which `shouldHugJsExpression` doesn't hug.
        writeHugged(false, content, f2);
      } else if ((binding === Binding.Parameters || binding === Binding.ForLeft) && kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        // Only TypeScript has a `this` parameter.
        if (func.thisParam() !== null && !isTypescript) return false;
        const content = formatWith(f3 => {
          const room = pinned(f3.joinWith(separator));
          const thisParam = func.thisParam();
          const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
          const iterator: Pinned<Iter<Param>> = func.params().intoIter();
          for (const entry of all) room.entry_2(entry);
          for (let entry: Param | null = iterator.next(Param); entry !== null; entry = iterator.next(Param)) room.entry_2(entry);
        });
        let holds = binding === Binding.ForLeft;
        if (holds) {
          const thisParam = func.thisParam();
          const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
          const iterator: Pinned<Iter<Param>> = func.params().intoIter();
          let count = 0;
          for (const item of all) count++;
          for (let entry: Param | null = iterator.next(Param); entry !== null; entry = iterator.next(Param)) count++;
          holds = count !== 1;
        }
        if (holds) {
          group<[string, Indent<[Line, Group<FormatWith>]>, Line, string]>([
            "(",
            indent<[Line, Group<FormatWith>]>([softLineBreak(), group(content)]),
            softLineBreak(),
            ")",
          ]).fmt(f2);
        } else {
          group(content).fmt(f2);
        }
      } else {
        return false;
      }
      return true;
    },
  );
}

/** `(doc) => (typeof doc === "string" ? doc.replaceAll('"', "&quot;") : doc)` */
class QuoteEntities implements Value {
  unused: u8 = 0;

  changes(this: Pinned<QuoteEntities>, text: Bytes): boolean {
    "use inline";
    return containsChar(text, ch('"'));
  }

  write(this: Pinned<QuoteEntities>, text: Bytes, isOneString: boolean, f: Pinned<IrFormatterFormatter>): void {
    const replaced = pinned(new Buf(text.length + 16));
    const iterator = split(text, letters('"'));
    let count = 0;
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
      const i = count++;
      if (i > 0) replaced.addShort(0x3b746f757126n, 6);
      replaced.add(part);
    }
    if (isOneString) {
      writeString(replaced.bytes(), f);
      return;
    }
    f.writeText(replaced.bytes(), null);
  }
}

/** Writes the captured `content` as an attribute value between double quotes. */
export function writeWithQuoteEntities(content: Interned, f: Pinned<IrFormatterFormatter>): void {
  "use inline";
  writeMapped(content, pinned(new QuoteEntities()), f);
}
