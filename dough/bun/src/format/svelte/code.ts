"use on demand";
"use among threads";
import { Buf, concat, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWithText } from "../../../rust/bytes.ts";
import { failureOf, holdsFor, orderOf } from "../../../rust/core.ts";
import { ThrownUsize, lastPositionFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains, immutableLastIndexOfChar } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey, sortSlice_U32 } from "../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../common/answers.ts";
import { Parser as FormatCssParser, Scratch as FormatCssScratch, format as formatCssFormat } from "../css/index.ts";
import {
  EXPRESSION_JSX,
  EXPRESSION_TS,
  EXPRESSION_TSX,
  Hug,
  type Parse,
  type Piece,
  PieceKind,
  SourceType,
  Syntax,
  expressionOf,
  optionsInHtml,
  parseCall,
  pathsOf,
  withFile,
  writePath,
  writeProgram,
} from "../html/js.ts";
import type { Writer } from "../html/writer.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import { formatWith } from "../ir/builders.ts";
import { type IrFormatterFormatter, write as formatterWrite } from "../ir/formatter.ts";
import { exprAsChainElement } from "../js/ast-nodes.ts";
import type { CommentList } from "../js/comments.ts";
import { ExprOptionsKind, exprFmt, stmtFmt, writeExpression } from "../js/format.ts";
import { needsParentheses } from "../js/parentheses/expression.ts";
import { FunctionCacheMode } from "../js/print/arrow-function-expression.ts";
import { writeFunction } from "../js/print/function.ts";
import { shouldHugFunctionParameters } from "../js/print/parameters.ts";
import { formatLeadingCommentsFmt, formatTrailingCommentsFmt, leadingComments, trailingComments } from "../js/trivia.ts";
import { Parser as FormatJsonParser, Scratch as FormatJsonScratch, format as formatJsonFormat } from "../json/index.ts";
import { type Flavor, FormatOptions, HtmlRoot, InHtml, LineEnding, QuoteStyle } from "../options.ts";
import type { Stack } from "../stack.ts";
import { Brace, type Code, CodeKind, type Js, JsKind, Parser as SvelteDocParser, Write, write as svelteDocWrite } from "./doc.ts";
import { preformattedBody } from "./print.ts";
import { Message, SyntaxError, ThrownSyntaxErrorSyntaxError, messageText } from "../syntax-error.ts";
import { FnBodyKind, Modifier, Param } from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { type Iter, body } from "../../lint/ast/index.ts";
import { Stmt, StmtKindTag } from "../../lint/ast/stmt.ts";
import { TypeNode, TypeTag } from "../../lint/ast/ty.ts";
import { NodeKind } from "../../lint/ast/walk.ts";
import { type Rejection, TypesInJavaScript, prettierRejection } from "../../lint/linter/syntax/index.ts";
import { groupedExpr } from "../../lint/runner.ts";
import type { Span } from "../../lint/span.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ExprTag, UnOp } from "../../sema/hir.ts";

const WRITE_JS_EXPRESSION_TABLE: Lasting<Bytes[]> = [EXPRESSION_TSX, EXPRESSION_TS];

export class CodeSettings implements Value {
  constructor(
    readonly options: Pinned<FormatOptions>,
    /** `_svelte_ts` */
    readonly isTypescript: boolean,
    /** `svelteIndentScriptAndStyle` */
    readonly indentsScriptAndStyle: boolean,
    /** Which formatter's output the scripts must match. */
    readonly scriptFlavor: Flavor,
    readonly stack: Pinned<Stack>,
    /** Parses a program. */
    readonly parse: Parse,
    /**
     * Code that was left unformatted because it doesn't parse. Each entry is the error message and its offset in the
     * component.
     */
    readonly unformatted: Pinned<Vec<[Pinned<Buf>, u32]>>,
  ) {}
}

/**
 * True if `e`'s printed form starts with something that Svelte reads differently right after `brace`:
 * `{/a/.test(b)}` closes a block, `{#a in b}` opens one, `{@a class {}}` is a tag and `{let[0]}` is a declaration.
 * The plugin prints these verbatim.
 */
function startsLikeATag(e: Expr, brace: Brace, f: Pinned<IrFormatterFormatter>): boolean {
  for (;;) {
    if (needsParentheses(e, f)) return false;
    const kind = e.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.Regex:
        return brace === Brace.InMarkup;
      case ExprKindTag.Ident: {
        const name = kind.value;
        return brace === Brace.InMarkup && name.isAny(["let", "interface"]);
      }
      case ExprKindTag.PrivateIdentifier:
        return true;
      case ExprKindTag.Class: {
        const class_ = kind.value;
        const iterator = class_.modifiers().iter();
        let found: Expr | null = null;
        for (const modifier of class_.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          found = decorator;
          break;
        }
        return found !== null;
      }
      case ExprKindTag.Dot:
        expr = kind.obj;
        break;
      case ExprKindTag.Index:
        expr = kind.obj;
        break;
      case ExprKindTag.Call:
        expr = kind.value.callee();
        break;
      case ExprKindTag.TaggedTemplate:
        expr = kind.value.callee();
        break;
      case ExprKindTag.Binary:
        expr = kind.left;
        break;
      case ExprKindTag.Assign:
        expr = kind.target;
        break;
      case ExprKindTag.Cond:
        expr = kind.test;
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
          expr = kind.operand;
          break;
        }
        return false;
      case ExprKindTag.As: {
        const expr2 = kind.expr;
        if (!e.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        return false;
      }
      case ExprKindTag.AsConst: {
        const expr2 = kind.value;
        if (!e.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        return false;
      }
      case ExprKindTag.Satisfies:
        expr = kind.expr;
        break;
      case ExprKindTag.NonNull:
        expr = kind.value;
        break;
      case ExprKindTag.Instantiation:
        expr = kind.expr;
        break;
      default:
        return false;
    }
    e = expr;
  }
}

/**
 * True if one of the `comments` in `text` could be printed last. A comment at the start or end of its line is
 * deferred to the end of a line: `a[0\n/* b * /\n]` prints as `a[0]\n/* b * /`. Any other comment stays before the
 * token after it, unless that token is dropped, like parentheses and a statement's `;`, or is printed before the
 * comment: `a as B[/* c * /]` prints as `a as B[] /* c * /`. So it can end up last only if nothing but closing tokens
 * follows it.
 */
function canEndWithComment(text: Bytes, comments: CommentList): boolean {
  // The list is in print order, not source order.
  const iterator = pinned(comments.iter());
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const end = next.span().end;
    if (top === null || orderOf(end, top) >= 0) {
      best = end;
      top = end;
    }
  }
  if (best === null) return false;
  let after: Bytes = best <= text.length ? cut(text, best) : NOTHING;
  for (;;) {
    after = trimJsWhitespaceEnd(after);
    if (
      after.length >= 1 &&
      (after[after.length - 1] === ch(")") ||
        after[after.length - 1] === ch("]") ||
        after[after.length - 1] === ch("}") ||
        after[after.length - 1] === ch(">") ||
        after[after.length - 1] === ch(";"))
    ) {
      const before = cut(after, 0, after.length - 1);
      after = before;
    } else {
      break;
    }
  }
  if (after.length === 0) return true;
  const commentsIterator = pinned(comments.iter());
  let holds: boolean = false;
  for (let it = commentsIterator.next(); it !== null; it = commentsIterator.next()) {
    if (it.isLine() || it.hasNewlineBefore() || it.hasNewlineAfter()) {
      holds = true;
      break;
    }
  }
  return holds;
}

/** True if `e`'s printed form can end with `as B`. `() => (a as B)` loses its parentheses, for example. */
function canEndWithAssertion(e: Expr): boolean {
  for (;;) {
    const kind = e.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.As: {
        const expr2 = kind.expr;
        if (e.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        return true;
      }
      case ExprKindTag.AsConst: {
        const expr2 = kind.value;
        if (e.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        return true;
      }
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        const body = function_.body();
        if (body.kind === FnBodyKind.Expr) expr = body.value;
        else return false;
        break;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return false;
        expr = kind.operand;
        break;
      case ExprKindTag.Assign:
        expr = kind.value;
        break;
      case ExprKindTag.Binary:
        expr = kind.right;
        break;
      case ExprKindTag.Cond:
        expr = kind.no;
        break;
      case ExprKindTag.Await:
        expr = kind.value;
        break;
      case ExprKindTag.Spread:
        expr = kind.value;
        break;
      case ExprKindTag.Yield:
        if (kind.value !== null) {
          expr = kind.value;
          break;
        }
        return false;
      default:
        return false;
    }
    e = expr;
  }
}

/**
 * `textToDoc(forceIntoExpression(text), ..)`, plus the plugin's post-processing of the document. Returns
 * `Some(true)` if the output ends with a comment that runs to the end of its line, and `null` if nothing was
 * written.
 */
function writeJsExpression(f: Pinned<IrFormatterFormatter>, js: Js, inHtml: InHtml, isTypescript: boolean): boolean | null {
  if (!js.isOnOneLine && writePath(f, cowDeref_U8s(js.text), Hug.Bare)) return false;
  let endsWithLineComment: boolean = false;
  const wrapped = pinned(concat(letters("("), cowDeref_U8s(js.text), letters("\n)")));
  const paths: Lasting<Bytes[]> = isTypescript ? WRITE_JS_EXPRESSION_TABLE : [EXPRESSION_JSX];
  const piece: Piece = { kind: PieceKind.Other };
  const isWritten = withFile(f, wrapped.bytes(), paths, SourceType.Unknown, inHtml, piece, (file, f2) => {
    const e = expressionOf(file);
    if (e === null) return false;
    const comments = f2.comments().all();
    // The source text doesn't end with a comment, but the printed text could: `{#each a[0 // b\n]}`. The
    // source also has no `as` that Svelte would read as the block's own, but `{#each () => (a as B)}` has one
    // once its parentheses are gone.
    if (js.forbidsTrailingComment && (canEndWithComment(wrapped.bytes(), comments) || canEndWithAssertion(e))) return false;
    // A comment on its own line is also printed at the end of a line, and so is every comment after it.
    const iterator = pinned(comments.iter());
    let found: boolean = false;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      if (!(it.span().start >= e.span().end)) continue;
      if (it.isLine() || it.hasNewlineBefore()) {
        found = true;
        break;
      }
    }
    endsWithLineComment = found;
    const brace = js.follows;
    const isInParentheses = brace !== null && startsLikeATag(e, brace, f2);
    const content = formatWith(f3 => {
      if (isInParentheses) {
        formatterWrite(f3, "(", e, ")");
        return;
      }
      if (js.removeParentheses as boolean) {
        // `removeParentheses` mistakes a leading block comment for an unterminated one and keeps the
        // parentheses, which Svelte rejects around the two functions of a `bind:`.
        const node = exprAsChainElement(e);
        formatLeadingCommentsFmt(leadingComments(node), f3);
        writeExpression(e, { kind: ExprOptionsKind.None }, f3);
        formatTrailingCommentsFmt(trailingComments(node), f3);
        return;
      }
      exprFmt(e, f3);
    });
    // After removing the line breaks, the plugin prints whatever follows a `//` comment before it:
    // `{#if a && b} // c`.
    let isOnOneLine = js.isOnOneLine;
    if (isOnOneLine) {
      const iterator = pinned(comments.iter());
      let holds: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next.isLine()) {
          holds = true;
          break;
        }
      }
      isOnOneLine = !holds;
    }
    if (isOnOneLine) f2.writeWithLinesRemoved(f2.capture(content));
    else content.fmt(f2);
    return true;
  });
  return isWritten ? endsWithLineComment : null;
}

/** Same as `writeJsExpression`, for `forceIntoFunction(text)`, where `text` is a name and parameters. */
function writeJsFunction(f: Pinned<IrFormatterFormatter>, js: Js, inHtml: InHtml, isTypescript: boolean): boolean {
  const program = pinned(concat(letters("function "), cowDeref_U8s(js.text), letters(" {}")));
  const paths = pathsOf(syntaxOf(isTypescript), program.bytes());
  const piece: Piece = { kind: PieceKind.Other };
  return withFile(f, program.bytes(), paths, SourceType.Unknown, inHtml, piece, (file, f2) => {
    const stmt = body(file).iter().next(Stmt);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Fn)) return false;
    const function_ = stmtKind.value;
    // This kind of comment is printed after the name, where Svelte requires the `(`:
    // `{#snippet a /* b */(c)}`.
    const thisParam = function_.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator = function_.params().intoIter();
    const thisParam2 = function_.thisParam();
    const params: Lasting<Param[]> = thisParam2 !== null ? [thisParam2] : [];
    const iterator2: Pinned<Iter<Param>> = function_.params().intoIter();
    let first: Param | null = null;
    outer: {
      for (const param of params) {
        first = param;
        break outer;
      }
      for (let next: Param | null = iterator2.next(Param); next !== null; next = iterator2.next(Param)) {
        first = next;
        break outer;
      }
    }
    // When the only parameter is hugged, no line ends before the `)`. A comment deferred to the end of a line
    // is then printed after the `)`, where Svelte requires the `}`: `{#snippet a({ b } = {}) // c\n}`. Inside
    // the brackets of the pattern or the default, and inside a type's braces, a line does end after the
    // comment.
    const hugged = first !== null && shouldHugFunctionParameters(function_, false, f2) ? first : null;
    // Only the outermost ones, in source order.
    let typesWithBraces: Pinned<Vec<Span>> | null = null;
    // Prettier moves a comment after a default's `=` into the parentheses that the default starts with, moves
    // it back out on the next run, and keeps alternating: `a = // b\n(c as D).e`.
    let starts: Pinned<Vec<u32>> | null = null;
    const comments = f2.comments().all();
    const commentsIterator = pinned(comments.iter());
    let holds: boolean = false;
    for (;;) {
      const it = commentsIterator.next();
      if (it === null) break;
      const openParen = function_.openParen();
      let holds2: boolean = openParen !== null && it.span().start < openParen;
      if (!holds2) {
        let holds: boolean = !it.isLine() && !it.hasNewlineBefore();
        if (holds) {
          holds = it.hasNewlineAfter();
          if (!holds) {
            // A comment on its own line is printed before the parameter.
            const from = it.span().end;
            const after = from <= file.hir.text.length ? cut(file.hir.text, from) : null;
            holds = startsWithText(trimJsWhitespaceStart(after ?? NOTHING), "//");
          }
        }
        holds2 = holds && first !== null && it.span().start < first.span().start;
      }
      let holds3 = holds2;
      if (!holds3) {
        holds3 = it.isLine() || it.hasNewlineBefore();
        if (holds3) {
          if (hugged !== null) {
            const part = hugged.pat().span();
            holds3 = !(part.start <= it.span().start && it.span().end <= part.end);
            if (holds3) {
              const expr = hugged.default();
              holds3 = !(expr !== null && holdsFor(expr.span(), part => part.start <= it.span().start && it.span().end <= part.end));
            }
            if (holds3) {
              if (typesWithBraces === null) {
                typesWithBraces = null;
                const spans = pinned(new Vec<Span>());
                for (const part of [TypeTag.Object, TypeTag.Mapped] as const) {
                  for (const item of file.typesOf(part)) spans.push(TypeNode.fromRaw(file, item).span());
                }
                sortSliceByKey(spans.all(), (it: Span): [u32, u32] => [it.start, it.end], u32AndReverseU32CmpOrd2);
                spans.dedupAt((i, k) => spans.room[i].end <= spans.room[k].end);
                typesWithBraces = spans;
              }
              const after = partitionPoint(typesWithBraces.room, 0, typesWithBraces.length, part => part.start <= it.span().start);
              holds3 = !(
                after >= 1 && holdsFor(typesWithBraces.room[after - 1], part => part.start <= it.span().start && it.span().end <= part.end)
              );
            }
          } else {
            holds3 = false;
          }
        }
      }
      let holds4 = holds3;
      if (!holds4) {
        const from = it.span().end;
        const after = from <= file.hir.text.length ? cut(file.hir.text, from) : NOTHING;
        const code = trimJsWhitespaceStart(after);
        const at = (it.span().end + ((after.length - code.length) >>> 0)) >>> 0;
        let holds: boolean = it.isLine() && !it.hasNewlineBefore() && startsWithText(code, "(");
        if (holds) {
          if (starts === null) {
            starts = null;
            const starts2 = pinned(new Vec<u32>());
            for (const part of [ExprTag.Dot, ExprTag.Index, ExprTag.Call] as const) {
              for (const item of file.exprsOf(part)) {
                const it = groupedExpr(file, item);
                if (it.parent().kind === NodeKind.Expr) continue;
                starts2.push(it.span().start);
              }
            }
            sortSlice_U32(starts2.all());
            starts = starts2;
          }
          holds = !(searchBy(starts.all(), x => orderOf(x, at)) instanceof ThrownUsize);
        }
        holds4 = holds;
      }
      if (holds4) {
        holds = true;
        break;
      }
    }
    if (holds) return false;
    writeFunction(function_, FunctionCacheMode.NoCache, f2);
    return true;
  });
}

/** Same as `writeJsExpression`, for a statement, which is printed without its `;`. */
function writeJsStatement(f: Pinned<IrFormatterFormatter>, js: Js, inHtml: InHtml, isTypescript: boolean): boolean {
  const paths = pathsOf(syntaxOf(isTypescript), cowDeref_U8s(js.text));
  const piece: Piece = { kind: PieceKind.Other };
  return withFile(f, cowDeref_U8s(js.text), paths, SourceType.Unknown, inHtml, piece, (file, f2) => {
    const statement = body(file).iter().next(Stmt);
    if (statement === null) return false;
    // The source text doesn't end with a comment, but the printed text could: `{const a = (b /* c */)}`.
    const comments = f2.comments().all();
    if (js.forbidsTrailingComment && canEndWithComment(cowDeref_U8s(js.text), comments)) return false;
    stmtFmt(statement, f2);
    return true;
  });
}

/** `babel` or `babel-ts` */
function syntaxOf(isTypescript: boolean): Syntax {
  "use inline";
  if (isTypescript) return Syntax.BabelTs;
  return Syntax.Babel;
}

function writeJs(js: Js, out: Pinned<Writer>, settings: CodeSettings): void {
  const inHtml = new InHtml(
    js.kind === JsKind.Statement ? HtmlRoot.SvelteStatement : HtmlRoot.SvelteExpression,
    /* isInAttribute */ false,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    js.hasSingleQuotes,
    /* hasBabelTree */ true,
  );
  const endsWithLineComment = out.foreign((f): boolean | null => {
    switch (js.kind) {
      case JsKind.Expression:
        return writeJsExpression(f, js, inHtml, settings.isTypescript);
      case JsKind.Function:
        return !writeJsFunction(f, js, inHtml, settings.isTypescript) && null;
      default:
        return !writeJsStatement(f, js, inHtml, settings.isTypescript) && null;
    }
  });
  if (endsWithLineComment !== null && endsWithLineComment) {
    // The plugin prints whatever follows the code before the comment: `{@const a = b} // c`.
    out.hardline();
    return;
  }
  if (endsWithLineComment !== null && !endsWithLineComment) return;
  // `catch (e) { return getText(node, options, true); }`
  // The text may have lost its parentheses: `{(/a/b)}`.
  let holds = js.follows !== null;
  if (holds) {
    const rest = trimAsciiStart(cowDeref_U8s(js.text));
    holds = rest.length >= 1 && (rest[0] === ch("/") || rest[0] === ch("#") || rest[0] === ch("@") || rest[0] === ch(":"));
  }
  let isInParentheses = holds;
  if (isInParentheses) {
    const rest = trimAsciiStart(cowDeref_U8s(js.text));
    isInParentheses = !(rest.length >= 2 && rest[0] === ch("/") && (rest[1] === ch("/") || rest[1] === ch("*")));
  }
  if (isInParentheses) out.string(concat(letters("("), cowDeref_U8s(js.text), letters(")")).bytes());
  else out.string(cowDeref_U8s(js.text));
  const lastIndex = immutableLastIndexOfChar(cowDeref_U8s(js.text), 10);
  const lastLine = lastIndex !== null ? lastIndex + 1 : 0;
  if (contains(cut(cowDeref_U8s(js.text), lastLine), letters("//"))) out.hardline();
}

/**
 * Writes whatever `format` appends to its vector, minus trailing line breaks. `format` gets options whose line width
 * is reduced by `out`'s current indentation. Returns `Ok(false)` if there's nothing to write.
 */
function writePrintedText(
  out: Pinned<Writer>,
  options: Pinned<FormatOptions>,
  format: (a: Pinned<FormatOptions>, b: Pinned<Buf>) => void,
): boolean | ThrownSyntaxErrorSyntaxError {
  const indentation = out.indentationWidth();
  if (indentation === null) return false;
  const width = Math.max(options.lineWidth - indentation, 0);
  const inHtml = new InHtml(
    HtmlRoot.Program,
    /* isInAttribute */ false,
    /* isInInterpolation */ false,
    /* isInlineEventHandler */ false,
    /* isStyleAttribute */ false,
    QuoteStyle.Double,
    /* hasSingleQuotes */ false,
    /* hasBabelTree */ false,
  );
  const base = pinned(optionsInHtml(options, inHtml));
  const options2 = pinned(
    new FormatOptions(
      base.indentStyle,
      base.indentWidth,
      LineEnding.Lf,
      Math.min(Math.max(width, 1), 0xffffffff) >>> 0,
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
      /* isInMarkdown */ true,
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
      base.tailwind,
      base.toml,
      base.debugComments,
      base.isReduced,
    ),
  );
  const printed = pinned(new Buf());
  const result = failureOf(() => format(options2, printed), ThrownFormatError);
  if (!(result instanceof ThrownFormatError) && printed.length === 0) return false;
  if (!!(result instanceof ThrownFormatError)) {
    if (result instanceof ThrownFormatError && result.error.kind === FormatErrorKind.SyntaxErrorAt) {
      const error = result.error.value;
      return new ThrownSyntaxErrorSyntaxError(error);
    }
    return new ThrownSyntaxErrorSyntaxError(new SyntaxError(Message.CannotBeFormatted, 0));
  }
  const x = lastPositionFrom(0, printed.length, i => {
    const byte = printed.room[i];
    return !(byte === 10 || byte === 13);
  });
  const end = x !== null ? x + 1 : 0;
  out.printedText(cut(printed.room, 0, end));
  return true;
}

/** Returns the error message and offset for `content`, a `<script>` body that can't be formatted. */
function errorInScript(content: Bytes, parse: Parse): [Pinned<Buf>, u32] {
  "use cold";
  let error: Rejection | null = null as Rejection | null;
  parseCall(parse, letters("dummy.ts"), content, false, file => {
    error = prettierRejection(file, TypesInJavaScript.Rejected);
  });
  const it = error;
  return it !== null ? [it.message, it.at] : messageAndOffset(new SyntaxError(Message.CannotBeFormatted, 0));
}

function messageAndOffset(given: SyntaxError): [Pinned<Buf>, u32] {
  "use inline";
  const { first: message, second: at } = given;
  return [Buf.ofText(messageText(message)), at];
}

/** `formatBodyContent` */
function writeBody(given: [Bytes, u32], parser: SvelteDocParser, out: Pinned<Writer>, settings: CodeSettings): void {
  const [content, start] = given;
  const attempt = out.startAttempt();
  if (settings.indentsScriptAndStyle) out.startIndent();
  out.hardline();
  let written: boolean | ThrownVecU8AndU32;
  switch (parser) {
    case SvelteDocParser.TypeScript:
      try {
        const inHtml = new InHtml(
          HtmlRoot.Program,
          /* isInAttribute */ false,
          /* isInInterpolation */ false,
          /* isInlineEventHandler */ false,
          /* isStyleAttribute */ false,
          QuoteStyle.Double,
          /* hasSingleQuotes */ false,
          /* hasBabelTree */ false,
        );
        const flavor = settings.scriptFlavor;
        if (out.foreign(f => writeProgram(f, content, Syntax.TypeScript, SourceType.Unknown, inHtml, flavor))) written = true;
        else throw new ThrownVecU8AndU32(errorInScript(content, settings.parse));
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndU32)) throw e;
        written = e;
      }
      break;
    case SvelteDocParser.BabelTs:
      try {
        const inHtml = new InHtml(
          HtmlRoot.Program,
          /* isInAttribute */ false,
          /* isInInterpolation */ false,
          /* isInlineEventHandler */ false,
          /* isStyleAttribute */ false,
          QuoteStyle.Double,
          /* hasSingleQuotes */ false,
          /* hasBabelTree */ true,
        );
        const flavor = settings.scriptFlavor;
        if (out.foreign(f => writeProgram(f, content, Syntax.BabelTs, SourceType.Unknown, inHtml, flavor))) written = true;
        else throw new ThrownVecU8AndU32(errorInScript(content, settings.parse));
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndU32)) throw e;
        written = e;
      }
      break;
    case SvelteDocParser.Json:
      try {
        const result = writePrintedText(out, settings.options, (options, printed) => {
          formatJsonFormat(content, FormatJsonParser.Json, options, pinned(FormatJsonScratch.default()), printed);
        });
        let e: ThrownSyntaxErrorSyntaxError;
        if (result instanceof ThrownSyntaxErrorSyntaxError) {
          e = result;
          throw new ThrownVecU8AndU32(messageAndOffset(e.error));
        }
        written = result;
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndU32)) throw e;
        written = e;
      }
      break;
    case SvelteDocParser.Css:
      try {
        const result = writePrintedText(out, settings.options, (options, printed) => {
          formatCssFormat(content, FormatCssParser.Css, options, pinned(FormatCssScratch.default()), printed);
        });
        let e: ThrownSyntaxErrorSyntaxError;
        if (result instanceof ThrownSyntaxErrorSyntaxError) {
          e = result;
          throw new ThrownVecU8AndU32(messageAndOffset(e.error));
        }
        written = result;
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndU32)) throw e;
        written = e;
      }
      break;
    case SvelteDocParser.Scss:
      try {
        const result = writePrintedText(out, settings.options, (options, printed) => {
          formatCssFormat(content, FormatCssParser.Scss, options, pinned(FormatCssScratch.default()), printed);
        });
        let e: ThrownSyntaxErrorSyntaxError;
        if (result instanceof ThrownSyntaxErrorSyntaxError) {
          e = result;
          throw new ThrownVecU8AndU32(messageAndOffset(e.error));
        }
        written = result;
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndU32)) throw e;
        written = e;
      }
      break;
    default:
      try {
        const result = writePrintedText(out, settings.options, (options, printed) => {
          formatCssFormat(content, FormatCssParser.Less, options, pinned(FormatCssScratch.default()), printed);
        });
        let e: ThrownSyntaxErrorSyntaxError;
        if (result instanceof ThrownSyntaxErrorSyntaxError) {
          e = result;
          throw new ThrownVecU8AndU32(messageAndOffset(e.error));
        }
        written = result;
      } catch (e) {
        if (!(e instanceof ThrownVecU8AndU32)) throw e;
        written = e;
      }
      break;
  }
  if (settings.indentsScriptAndStyle) out.endIndent();
  out.hardline();
  // The plugin writes the error to stderr and keeps the tag's content as is, except for the line breaks at both
  // ends.
  const y = true as boolean | ThrownVecU8AndU32;
  let isSame2: boolean;
  if (written instanceof ThrownVecU8AndU32) {
    let holds: boolean = false;
    if (y instanceof ThrownVecU8AndU32) {
      const buffer = written.error[0];
      const buffer2 = y.error[0];
      holds = isSame(buffer.bytes(), buffer2.bytes()) && written.error[1] === y.error[1];
    }
    isSame2 = holds;
  } else {
    isSame2 = !(y instanceof ThrownVecU8AndU32) && written === y;
  }
  if (written instanceof ThrownVecU8AndU32) {
    const message = written.error[0];
    const at = written.error[1];
    settings.unformatted.push([message, (start + at) >>> 0]);
  }
  if (!out.endAttempt(attempt, isSame2)) {
    const write = pinned(new Write((given, given2) => {}, settings.stack));
    svelteDocWrite(preformattedBody(content), out, write);
  }
}

export function writeCode(code: Code, out: Pinned<Writer>, settings: CodeSettings): void {
  if (code.kind === CodeKind.Js) {
    writeJs(code.value, out, settings);
    return;
  }
  const { content, parser } = code;
  writeBody([content, code.start], parser, out, settings);
}

class ThrownVecU8AndU32 {
  constructor(readonly error: [Pinned<Buf>, u32]) {}
}
