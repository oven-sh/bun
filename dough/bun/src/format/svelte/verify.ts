"use on demand";
"use among threads";
import { Buf, concat, trimAscii, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiBlank,
  isSame,
  isText,
  startsWithText,
  storeWtf8,
} from "../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { fromU32, parseU32 } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, reversePart, searchBy, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, subarray } from "dough";
import {
  containsChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  splitAny,
} from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey, sortSlice_U32 } from "../../collections/index-sort.ts";
import { usizeCmp } from "../../common/answers.ts";
import { type Parse, parseCall } from "../html/js.ts";
import { Reader, type Signature } from "../html/verify.ts";
import { formatTrimmedNumber } from "../js/utils/number.ts";
import { HtmlWhitespaceSensitivity } from "../options.ts";
import {
  type AstValue,
  ElementKind,
  type Expression,
  ExpressionKind,
  type Pattern,
  Span,
  SvelteAstKindKind,
  type Tree,
  directiveKindName,
  valueParts,
} from "./ast.ts";
import { type Parsers, trimmed } from "./index.ts";
import { BEFORE_PATTERN, patternPathOf, repeatedKeys } from "./pattern.ts";
import { isBlockElementName } from "./print.ts";
import { ThrownOptionSyntaxErrorSyntaxError } from "./records.ts";
import { isInAnotherLanguage, isTable, withoutUnicodeEscapes } from "../verify.ts";
import { KeyKindTag, Prop } from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { type File, groupedExpr } from "../../lint/runner.ts";
import { TokenKind, type Tokens, type TokensToken, comments, tokens } from "../../lint/tokens/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ExprTag } from "../../sema/hir.ts";

function getSecondOfNext(next: Next): Text {
  switch (next.kind) {
    case NextKind.Node:
    case NextKind.Fragment:
      return next.second;
    default:
      unreachable();
  }
}

function withSecondOfNext(next: Next, value: Text): Next {
  switch (next.kind) {
    case NextKind.Node:
      return { kind: NextKind.Node, first: next.first, second: value };
    case NextKind.Fragment:
      return { kind: NextKind.Fragment, first: next.first, second: value };
    default:
      unreachable();
  }
}

function withSecondOfText(text: Text, value: boolean): Text {
  switch (text.kind) {
    case TextKind.Words:
      return { kind: TextKind.Words, first: text.first, second: value };
    default:
      unreachable();
  }
}

const EXPRESSION: [Bytes, Bytes] = [letters("("), letters("\n)")];
const STATEMENT: [Bytes, Bytes] = [NOTHING, letters("\n")];
const DECLARATOR: [Bytes, Bytes] = [letters("const "), letters("\n")];
const FUNCTION: [Bytes, Bytes] = [letters("function "), letters(" {}")];
const PARAMETER: [Bytes, Bytes] = [BEFORE_PATTERN, letters("\n) {}")];

class Check implements Value {
  constructor(
    readonly tree: Pinned<Tree>,
    readonly text: Bytes,
    /** Parses a program. */
    readonly parse: Parse,
    readonly reader: Inline<Pinned<Reader>>,
    public comments: u32,
    readonly sensitivity: HtmlWhitespaceSensitivity,
  ) {}

  span(this: Pinned<Check>, span: Span): void {
    this.reader.count(span.of(this.text));
  }

  /** Counts the comments between `start` and `end`, a range where every `/` is part of a comment. */
  countComments(this: Pinned<Check>, start: u32, end: u32): void {
    let rest: Bytes = new Span(start, end).of(this.text);
    for (;;) {
      const at = indexOfCharUsize(rest, ch("/"));
      if (at === null) break;
      const comment = cut(rest, at);
      let len: usize | null;
      if (1 < comment.length && comment[1] === ch("*")) {
        const index = indexOf(cut(comment, 2), letters("*/"));
        len = index !== null ? index + 4 : null;
      } else {
        len = indexOfAny(comment, letters("\n\r"));
      }
      this.comments = (this.comments + 1) >>> 0;
      const from = len ?? comment.length;
      rest = from <= comment.length ? cut(comment, from) : NOTHING;
    }
  }

  /** Reads the comments around `expression`, but not the expression itself. */
  commentsAround(this: Pinned<Check>, expression: Expression): void {
    const { outer, span: inner } = expression;
    const all: Lasting<[u32, u32][]> = [
      [outer.start, inner.start],
      [inner.end, outer.end],
    ];
    for (const [start, end] of all) {
      this.span(new Span(start, end));
      this.countComments(start, end);
    }
  }

  /**
   * Reads the code at `span`, with its comments. `ignoredKeys` holds the spans of the keys in it
   * that don't count, in order.
   */
  code(this: Pinned<Check>, given: [Bytes, Bytes], span: Span, ignoredKeys: Lasting<[usize, usize][]>): void {
    const [prefix, suffix] = given;
    const program = pinned(concat(prefix, span.of(this.text), suffix));
    const reader = this.reader;
    let isRead: boolean = false;
    const path = patternPathOf(this.tree.usesTypescript);
    parseCall(this.parse, path, program.bytes(), false, file => {
      if (file.hasParseErrors) return;
      const iterator = pinned(tokens(file));
      let found: boolean = false;
      for (let comment = iterator.next(); comment !== null; comment = iterator.next()) {
        const kind = comment.raw.kind;
        if (kind === TokenKind.JsxText || kind === TokenKind.JsxIdentifier) {
          found = true;
          break;
        }
      }
      if (found) return;
      isRead = true;
      reader.mark(50);
      readTokens(file, prefix.length, ignoredKeys, reader);
      const iterator2 = pinned(comments(file));
      for (let comment = iterator2.next(); comment !== null; comment = iterator2.next()) {
        this.comments = (this.comments + 1) >>> 0;
        reader.count(comment.text());
      }
    });
    if (!isRead) {
      this.reader.mark(51);
      this.span(span);
    }
  }

  expression(this: Pinned<Check>, expression: Expression): void {
    this.code(EXPRESSION, expression.outer, []);
  }

  pattern(this: Pinned<Check>, pattern: Pattern | null): void {
    this.reader.mark(bitOf(pattern !== null));
    if (pattern !== null) {
      // `{ a: a }` is the same as `{ a }`.
      const patternText = pattern.span.of(this.text);
      const keys = containsChar(patternText, ch(":"))
        ? pinned(repeatedKeys(this.parse, patternText, this.tree.usesTypescript))
        : pinned(new Vec<[usize, usize]>());
      sortSliceByKey(keys.all(), it => it[0], usizeCmp);
      this.code(PARAMETER, pattern.withAnnotation(), keys.all());
    }
  }

  isName(this: Pinned<Check>, expression: Expression, name: Bytes): boolean {
    "use inline";
    return expression.kind === ExpressionKind.Identifier && isSame(expression.span.of(this.text), name);
  }

  /** The expression of a value that's a single expression tag. */
  loneExpression(this: Pinned<Check>, value: AstValue): Expression | null {
    const parts2 = valueParts(value);
    if (parts2.length !== 1) return null;
    const tag = parts2[0];
    const kind = this.tree.nodes.room[tag].kind;
    if (kind.kind === SvelteAstKindKind.ExpressionTag) return kind.value;
    return null;
  }

  /** `isInWords` means the whitespace in it may change. */
  value(this: Pinned<Check>, value2: AstValue, isInWords: boolean): void {
    const tree = this.tree;
    for (const part of valueParts(value2)) {
      const node = tree.nodes.room[part];
      const kind = node.kind;
      switch (kind.kind) {
        case SvelteAstKindKind.Text: {
          const raw = kind.raw;
          if (isInWords) {
            const iterator = splitAny(cowDeref_U8s(raw), letters(" \t\n\r\f"));
            for (let it = iterator.next(); it !== null; it = iterator.next()) {
              if (it.length === 0) continue;
              this.reader.exact(it);
            }
            break;
          }
          const raw2 = kind.raw;
          this.reader.exact(cowDeref_U8s(raw2));
          break;
        }
        case SvelteAstKindKind.ExpressionTag: {
          const expression = kind.value;
          this.reader.mark(1);
          this.expression(expression);
          break;
        }
        default:
          this.reader.mark(1);
          this.span(new Span(node.start, node.end));
      }
    }
  }

  attributes(this: Pinned<Check>, attributes: Lasting<u32[]>): void {
    const tree = this.tree;
    for (const id of attributes) {
      const node = tree.nodes.room[id];
      const kind = node.kind;
      switch (kind.kind) {
        case SvelteAstKindKind.Attribute: {
          const { name, value } = kind;
          this.reader.mark(2);
          this.reader.withName(NOTHING, name);
          this.value(value, isText(name, "class"));
          break;
        }
        case SvelteAstKindKind.Directive: {
          const { what: kind2, name, modifiers, expression } = kind;
          this.reader.mark(3);
          this.reader.withName(bytesNear(directiveKindName(kind2)), name);
          for (const modifier of modifiers.all()) this.reader.withName(letters("|"), modifier);
          // `let:a={a}` is the same as `let:a`, but `class:a-b={a-b}` isn't the same as `class:a-b`.
          if (expression !== null && this.isName(expression, name)) this.commentsAround(expression);
          else if (expression !== null) this.expression(expression);
          break;
        }
        case SvelteAstKindKind.StyleDirective: {
          const { name, modifiers, value } = kind;
          this.reader.mark(4);
          this.reader.withName(letters("style"), name);
          for (const modifier of modifiers.all()) this.reader.withName(letters("|"), modifier);
          // `style:color={color}` is the same as `style:color`.
          const expression = this.loneExpression(value);
          if (expression !== null && this.isName(expression, name)) this.commentsAround(expression);
          else this.value(value, true);
          break;
        }
        case SvelteAstKindKind.SpreadAttribute: {
          const expression = kind.value;
          this.reader.mark(5);
          this.expression(expression);
          break;
        }
        case SvelteAstKindKind.AttachTag: {
          const expression = kind.value;
          this.reader.mark(52);
          this.expression(expression);
          break;
        }
        default:
          this.reader.mark(53);
          this.span(new Span(node.start, node.end));
      }
    }
  }

  /** True if it holds only whitespace. */
  isWhitespaceOnly(this: Pinned<Check>, fragment: u32): boolean {
    const found = this.tree.withFragment(fragment).every(item => {
      const kind = this.tree.nodes.room[item].kind;
      return kind.kind === SvelteAstKindKind.Text && trimJsWhitespace(cowDeref_U8s(kind.raw)).length === 0;
    });
    return found;
  }

  isBlockElement(this: Pinned<Check>, id: u32): boolean {
    const kind = this.tree.nodes.room[id].kind;
    if (kind.kind === SvelteAstKindKind.Element) {
      const it = kind.value;
      let holds = it.kind === ElementKind.RegularElement;
      if (holds) {
        switch (this.sensitivity) {
          case HtmlWhitespaceSensitivity.Strict:
            holds = false;
            break;
          case HtmlWhitespaceSensitivity.Ignore:
            holds = true;
            break;
          default:
            holds = isBlockElementName(it.name);
            break;
        }
      }
      if (holds) return true;
    }
    return false;
  }

  /**
   * Reads the text nodes in `run`, which otherwise holds only comments. `isFree` is true where whitespace
   * is insignificant: at its start, and at its end. Returns true if it contains a word.
   */
  texts(this: Pinned<Check>, run: Lasting<u32[]>, isFree: [boolean, boolean], isPreformatted: boolean): boolean {
    const tree = this.tree;
    let left = run;
    let found: Bytes | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      const kind = tree.nodes.room[it].kind;
      const bytes = kind.kind === SvelteAstKindKind.Text ? cowDeref_U8s(kind.raw) : null;
      if (bytes === null) continue;
      found = bytes;
      break;
    }
    const first = found ?? NOTHING;
    let before: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: first };
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      const kind = tree.nodes.room[it].kind;
      const bytes = kind.kind === SvelteAstKindKind.Text ? cowDeref_U8s(kind.raw) : null;
      if (bytes === null) continue;
      let all: Cow<Bytes, Pinned<Buf>> = before;
      if (all.kind === CowKind.Borrowed) all = { kind: CowKind.Owned, value: pinned(Buf.of(all.value)) } as Cow<Bytes, Pinned<Buf>>;
      const cow2 = all;
      if (cow2.kind === CowKind.Borrowed) unreachable();
      cow2.value.add(bytes);
      before = all;
    }
    const merged = decodeWhitespaceEntities(before);
    if (isPreformatted) {
      this.reader.exact(cowDeref_U8s(merged));
      return true;
    }
    const left2 = splitAny(cowDeref_U8s(merged), letters(" \t\n\r\f"));
    let bytes: Bytes | null = null;
    for (let word = left2.next(); word !== null; word = left2.next()) {
      if (word.length === 0) continue;
      bytes = word;
      break;
    }
    if (bytes === null) {
      if (cowDeref_U8s(merged).length !== 0 && !isFree[0] && !isFree[1]) this.reader.mark(8);
      return false;
    }
    const all = cowDeref_U8s(merged);
    if (all.length > 0 && isAsciiBlank(all[0]) && !isFree[0]) this.reader.mark(8);
    this.reader.exact(bytes);
    for (let word = left2.next(); word !== null; word = left2.next()) {
      if (word.length === 0) continue;
      this.reader.mark(8);
      this.reader.exact(word);
    }
    const all2 = cowDeref_U8s(merged);
    if (all2.length > 0 && isAsciiBlank(all2[all2.length - 1]) && !isFree[1]) this.reader.mark(8);
    return true;
  }

  /**
   * Reads the text in `fragment` and its position among the other children, which are pushed onto `next` in
   * reverse order.
   */
  enterFragment(this: Pinned<Check>, fragment: u32, mode: Text, next: Pinned<Vec<Next>>): void {
    const tree = this.tree;
    const children = tree.withFragment(fragment);
    const from = next.length;
    if (mode.kind === TextKind.Code) {
      for (let i = children.length - 1; i >= 0; i--) next.push({ kind: NextKind.Node, first: children[i], second: mode });
      return;
    }
    const found = children.every(item => {
      const kind = tree.nodes.room[item].kind;
      const holds =
        kind.kind === SvelteAstKindKind.Text
          ? trimAscii(cowDeref_U8s(kind.raw)).length === 0
          : kind.kind === SvelteAstKindKind.Comment
            ? true
            : false;
      return holds;
    });
    const isFreeAt: [boolean, boolean] = mode.kind === TextKind.Words ? [mode.first, mode.second] : [found, found];
    let from2: usize = 0;
    let previous: u32 | null = null;
    while (from2 < children.length) {
      let count = 0;
      for (let i = from2; i < children.length; i++) {
        const id = children[i];
        const kind = tree.nodes.room[id].kind;
        if (!(kind.kind === SvelteAstKindKind.Text || kind.kind === SvelteAstKindKind.Comment)) break;
        count++;
      }
      const at2 = from2 + count;
      const following: u32 | null = at2 < children.length ? children[at2] : null;
      const isFreeBefore = previous !== null ? this.isBlockElement(previous) : isFreeAt[0];
      const isFreeAfter = following !== null ? this.isBlockElement(following) : isFreeAt[1];
      const run = subarray(children, from2, from2 + count);
      const hasWords = count > 0 && this.texts(run, [isFreeBefore, isFreeAfter], (mode as Text).kind === TextKind.Preformatted);
      // Now we know what comes after `previous`.
      const last = next.length - 1;
      const nextX = next.length > 0 && previous !== null ? next.room[last] : null;
      if (nextX !== null && nextX.kind === NextKind.Node && nextX.second.kind === TextKind.Words) {
        let freeAfterPrevious = nextX.second.second;
        freeAfterPrevious = !hasWords && isFreeAfter;
        next.room[last] = withSecondOfNext(next.room[last], withSecondOfText(getSecondOfNext(next.room[last]), freeAfterPrevious));
      }
      for (const item of run) next.push({ kind: NextKind.Node, first: item, second: mode });
      if (following !== null) {
        this.reader.mark(9);
        // What comes after it is filled in once that has been read, unless it's the last child.
        next.push({
          kind: NextKind.Node,
          first: following,
          second:
            mode.kind === TextKind.Preformatted ? mode : { kind: TextKind.Words, first: !hasWords && isFreeBefore, second: isFreeAt[1] },
        });
      }
      from2 = from2 + count + 1;
      previous = following;
    }
    reversePart(next.room, from, next.length);
  }

  /** Reads `id` and pushes its contents onto `next` in reverse order. */
  enter(this: Pinned<Check>, id: u32, enclosing: Text, next: Pinned<Vec<Next>>): void {
    const isPre = enclosing.kind === TextKind.Preformatted;
    const node = this.tree.nodes.room[id];
    const whole = new Span(node.start, node.end);
    let fragments: [u32 | null | undefined, u32 | null | undefined, u32 | null | undefined] = [undefined, undefined, undefined];
    let mode: Text =
      enclosing.kind === TextKind.Preformatted || enclosing.kind === TextKind.Code ? enclosing : { kind: TextKind.WordsInBlock };
    const kind = node.kind;
    switch (kind.kind) {
      case SvelteAstKindKind.Text: {
        const raw = kind.raw;
        if (enclosing.kind === TextKind.Code) {
          // Other text was already read with its fragment.
          this.reader.count(cowDeref_U8s(raw));
          return;
        }
        return;
      }
      case SvelteAstKindKind.Comment: {
        const data = kind.data;
        this.comments = (this.comments + 1) >>> 0;
        this.reader.count(data);
        return;
      }
      case SvelteAstKindKind.Element: {
        const element = kind.value;
        this.reader.mark((10 + element.kind) & 255);
        this.reader.withName(NOTHING, element.name);
        const { multipartThisAttribute: thisSpan, this_ } = element;
        if (thisSpan !== null) {
          this.span(thisSpan);
        } else if (thisSpan === null && this_ !== null && this_.kind === ExpressionKind.Text) {
          // `this={"a"}` is the same as `this="a"`, unless the text would mean something other than the
          // string.
          this.reader.exact(this_.span.of(this.text));
        } else if (thisSpan === null && this_ !== null && this_.kind === ExpressionKind.StringLiteral) {
          const string_ = pinned(withoutQuotes(this_.span.of(this.text)));
          if (indexOfAny(string_.bytes(), letters("\\&{")) !== null) {
            this.expression(this_);
          } else {
            this.reader.exact(string_.bytes());
            this.commentsAround(this_);
          }
        } else if (thisSpan === null && this_ !== null) {
          this.expression(this_);
        }
        this.attributes(element.attributes.all());
        fragments = [element.fragment, fragments[1], fragments[2]];
        const isRegular = element.kind === ElementKind.RegularElement;
        const name = element.name;
        let text: Text;
        if (enclosing.kind === TextKind.Code) {
          text = { kind: TextKind.Code };
        } else if ((isText(name, "script") || isText(name, "style") || isText(name, "template")) && isRegular) {
          text = { kind: TextKind.Code };
        } else if (isPre) {
          text = { kind: TextKind.Preformatted };
        } else if (isRegular && (eqIgnoreAsciiCase(name, letters("pre")) || eqIgnoreAsciiCase(name, letters("textarea")))) {
          text = { kind: TextKind.Preformatted };
        } else if (isRegular && !this.isBlockElement(id) && this.sensitivity !== HtmlWhitespaceSensitivity.Ignore) {
          if (enclosing.kind === TextKind.Words) text = enclosing;
          else text = { kind: TextKind.Words, first: false, second: false };
        } else {
          text = { kind: TextKind.Words, first: true, second: true };
        }
        mode = text as Text;
        break;
      }
      case SvelteAstKindKind.Script: {
        const { isModule, attributes, content } = kind;
        this.reader.mark(40 + bitOf(isModule));
        this.attributes(attributes.all());
        this.span(content);
        break;
      }
      case SvelteAstKindKind.StyleSheet: {
        const { attributes, content } = kind;
        this.reader.mark(42);
        this.attributes(attributes.all());
        this.span(content);
        break;
      }
      case SvelteAstKindKind.IfBlock: {
        const { isElseIf: isElseIf2, test, consequent, alternate } = kind;
        this.reader.mark(43 + bitOf(isElseIf2));
        this.expression(test);
        fragments = [consequent, alternate, undefined];
        break;
      }
      case SvelteAstKindKind.EachBlock: {
        const { expression, context, index, key, body, fallback } = kind;
        this.reader.mark(45);
        this.expression(expression);
        this.pattern(context);
        this.reader.exact(index ?? NOTHING);
        if (key !== null) this.expression(key);
        fragments = [body, fallback, undefined];
        break;
      }
      case SvelteAstKindKind.AwaitBlock: {
        const { expression, value, error, pending, then, catch_ } = kind;
        this.reader.mark(46);
        this.expression(expression);
        // `{#await a}{:then b}` is the same as `{#await a then b}`, and `{#await a then b}{/await}` is the
        // same as `{#await a}{/await}`. An empty `{:catch}` still counts, and so does an empty
        // `{:then b /* c */}`.
        const hasComment = value !== null && value.hasComments;
        const pending2 = pending !== null && !this.isWhitespaceOnly(pending) ? pending : null;
        const then2 = then !== null && (hasComment || !this.isWhitespaceOnly(then)) ? then : null;
        this.pattern(value !== null && then2 !== null ? value : null);
        this.pattern(error !== null && catch_ !== null ? error : null);
        fragments = [pending2, then2, catch_];
        break;
      }
      case SvelteAstKindKind.KeyBlock: {
        const { expression, fragment } = kind;
        this.reader.mark(47);
        this.expression(expression);
        fragments = [fragment, fragments[1], fragments[2]];
        break;
      }
      case SvelteAstKindKind.SnippetBlock: {
        const { expression, endOfParameters, body } = kind;
        this.reader.mark(48);
        this.code(FUNCTION, new Span(expression.start, endOfParameters), []);
        fragments = [body, fragments[1], fragments[2]];
        break;
      }
      case SvelteAstKindKind.ExpressionTag: {
        const expression = kind.value;
        this.reader.mark(49);
        this.expression(expression);
        return;
      }
      case SvelteAstKindKind.HtmlTag: {
        const expression = kind.value;
        this.reader.mark(54);
        this.expression(expression);
        return;
      }
      case SvelteAstKindKind.RenderTag: {
        const expression = kind.value;
        this.reader.mark(55);
        this.expression(expression);
        return;
      }
      case SvelteAstKindKind.ConstTag: {
        const { first: declarator, second: expression } = kind;
        this.reader.mark(56);
        const end = Math.max(declarator.end, expression.outer.end);
        this.code(DECLARATOR, new Span(declarator.start, end), []);
        return;
      }
      case SvelteAstKindKind.DeclarationTag: {
        const declaration = kind.value;
        this.reader.mark(57);
        this.code(STATEMENT, declaration, []);
        return;
      }
      case SvelteAstKindKind.DebugTag: {
        const names = kind.value;
        this.reader.mark(58);
        for (const name of names.all()) this.reader.exact(name.of(this.text));
        this.countComments(whole.start, whole.end);
        this.span(whole);
        return;
      }
      default:
        this.reader.mark(59);
        this.span(whole);
        return;
    }
    next.push({ kind: NextKind.End });
    const all: Lasting<(u32 | null | undefined)[]> = [fragments[0], fragments[1], fragments[2]];
    for (let i = 3 - 1; i >= 0; i--) {
      const item = all[i];
      if (item === undefined) continue;
      next.push({ kind: NextKind.Fragment, first: item, second: mode });
    }
  }
}

/** How the text in a fragment is compared. */
const enum TextKind {
  /**
   * Words. The flags say whether whitespace is insignificant at the fragment's start and at its end. For a node,
   * they say whether whitespace before it and after it would be insignificant.
   */
  Words,
  /**
   * Words in a Svelte block. Whitespace at the ends counts like whitespace between two words, unless the block
   * holds nothing else.
   */
  WordsInBlock,
  /** `<pre>`, `<textarea>` */
  Preformatted,
  /** A script, a style sheet, a template in another language. */
  Code,
}
type Text =
  | { readonly kind: TextKind.Words; readonly first: boolean; readonly second: boolean }
  | { readonly kind: TextKind.WordsInBlock }
  | { readonly kind: TextKind.Preformatted }
  | { readonly kind: TextKind.Code };

/** An item on the stack of things still to read. */
const enum NextKind {
  /** A node, with the `Text` of the fragment that contains it. */
  Node,
  /** An optional fragment. Present and absent each get their own mark. */
  Fragment,
  End,
}
type Next =
  | { readonly kind: NextKind.Node; readonly first: u32; readonly second: Text }
  | { readonly kind: NextKind.Fragment; readonly first: u32 | null; readonly second: Text }
  | { readonly kind: NextKind.End };

/**
 * True if `token` ends an operand, so an operator can follow. If not, a `|` after it is the one before a union's
 * first type.
 */
function endsOperand(token: TokensToken): boolean {
  const kind = token.raw.kind;
  if (kind === TokenKind.Punctuator) {
    const text = token.text();
    if (
      (text.length === 1 && text[0] === ch(")")) ||
      (text.length === 1 && text[0] === ch("]")) ||
      (text.length === 1 && text[0] === ch("}")) ||
      (text.length === 1 && text[0] === ch(">"))
    )
      return true;
    return false;
  }
  if (kind === TokenKind.Identifier || kind === TokenKind.Keyword) {
    const text = token.text();
    return !(isText(text, "as") || isText(text, "satisfies") || isText(text, "extends") || isText(text, "is"));
  }
  return true;
}

function isSpelledLikeModifier(word: Bytes): boolean {
  if (
    isText(word, "abstract") ||
    isText(word, "accessor") ||
    isText(word, "declare") ||
    isText(word, "override") ||
    isText(word, "private") ||
    isText(word, "protected") ||
    isText(word, "public") ||
    isText(word, "readonly") ||
    isText(word, "static")
  )
    return true;
  return false;
}

/** Sorted start offsets of the expressions with one of `tags` for which `predicate` returns true. */
function startsOf(file: File, tags: Lasting<ExprTag[]>, predicate: (a: Expr) => boolean): Vec<u32> {
  const starts = pinned(new Vec<u32>());
  for (const part of tags) {
    for (const item of file.exprsOf(part)) {
      const expr = groupedExpr(file, item);
      if (!predicate(expr)) continue;
      starts.push(expr.span().start);
    }
  }
  sortSlice_U32(starts.all());
  return starts.moved();
}

/** The content of `string` without its quotes, with escaped quotes unescaped. */
function withoutQuotes(string_: Bytes): Buf {
  const to = Math.max(string_.length - 1, 0);
  let rest: Bytes = 1 <= to && to <= string_.length ? cut(string_, 1, to) : NOTHING;
  const out = pinned(new Buf(rest.length));
  for (;;) {
    const at = indexOfCharUsize(rest, ch("\\"));
    if (at === null) break;
    out.add(cut(rest, 0, at));
    const at2 = at + 1;
    const escaped = at2 < rest.length ? rest[at2] : null;
    if (!(escaped !== null && (escaped === 34 || escaped === 39))) out.push(ch("\\"));
    if (escaped !== null) out.push(escaped);
    const from = at + 2;
    rest = from <= rest.length ? cut(rest, from) : NOTHING;
  }
  out.add(rest);
  return out.moved();
}

/**
 * Reads `file`'s tokens, except for the changes that the module docs allow. `before` is the length of the prefix
 * before the code. For `ignoredKeys`, see `Check.code`.
 */
function readTokens(file: File, before: usize, ignoredKeys: Lasting<[usize, usize][]>, reader: Pinned<Reader>): void {
  let ignoredKeys2 = ignoredKeys;
  // A token is classified from the tree and not from its neighbors, which may change. A string that isn't one of
  // these is a key, a type or a module name.
  const values = pinned(startsOf(file, [ExprTag.String], given => true));
  // `{ ["a"]: b }`: the tree has no expression for it.
  for (const item of file.exprsOf(ExprTag.Object)) {
    const object = groupedExpr(file, item);
    const kind = object.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      for (const property of properties.each(Prop)) {
        const it = property.key();
        if (it === null) continue;
        if (it.kind.kind !== KeyKindTag.ComputedString) continue;
        values.push(it.innerSpan(file).start);
      }
    }
  }
  sortSlice_U32(values.all());
  // A word like `static` that isn't one of these is a modifier or a key.
  const names = pinned(startsOf(file, [ExprTag.Ident], it => isSpelledLikeModifier(it.text())));
  // `` css`a {}` ``, `` /* HTML */ `<a></a>` ``, `` test.each`a | b` ``
  const freeTemplates = pinned(
    startsOf(
      file,
      [ExprTag.Template, ExprTag.String],
      (it: Expr): boolean => startsWithText(it.text(), "`") && (isInAnotherLanguage(it) || isTable(it)),
    ),
  );
  // For each open template, whether it's one of `free_templates`.
  const templates = pinned(new Vec<boolean>());
  let previous: TokensToken | null = null;
  let isAfterKey: boolean = false;
  const iterator: Pinned<Tokens> = tokens(file);
  for (;;) {
    const token: TokensToken | null = iterator.next();
    if (token === null) break;
    const text: Bytes = token.text();
    const at = Math.max(token.raw.start - before, 0);
    const wasAfterKey = isAfterKey;
    isAfterKey = false;
    for (;;) {
      const left: Lasting<[usize, usize][]> = ignoredKeys2;
      if (!(left.length > 0 && left[0][1] <= at)) break;
      ignoredKeys2 = subarray(left, 1);
      if (left[0] === null) break;
    }
    if (ignoredKeys2.length > 0 && ignoredKeys2[0][0] <= at) {
      isAfterKey = true;
      continue;
    }
    const kind = token.raw.kind;
    matched: {
      switch (kind) {
        case TokenKind.Punctuator:
          if (!(
            (text.length === 1 && text[0] === ch("(")) ||
            (text.length === 1 && text[0] === ch(")")) ||
            (text.length === 1 && text[0] === ch(",")) ||
            (text.length === 1 && text[0] === ch(";"))
          )) {
            if (!(text.length === 1 && text[0] === ch(":") && wasAfterKey)) {
              if (!(
                ((text.length === 1 && text[0] === ch("|")) || (text.length === 1 && text[0] === ch("&"))) &&
                !(previous !== null && endsOperand(previous))
              )) {
                reader.exact(text);
              }
            }
          }
          break matched;
        case TokenKind.String:
          // A key can gain or lose its quotes. A value can't: `"a"` isn't `a`.
          if (!(searchBy(values.all(), x => orderOf(x, token.raw.start)) instanceof ThrownUsize)) reader.mark(60);
          reader.exact(withoutQuotes(text).bytes());
          break matched;
        case TokenKind.Numeric:
          reader.exact(cowDeref_U8s(formatTrimmedNumber(text)));
          break matched;
        case TokenKind.RegularExpression: {
          const lastIndex: usize | null = immutableLastIndexOfChar(text, ch("/"));
          const flags = lastIndex !== null ? lastIndex + 1 : text.length;
          reader.exact(cut(text, 0, flags));
          reader.count(cut(text, flags));
          break matched;
        }
        case TokenKind.Template:
          if (startsWithText(text, "`"))
            templates.push(!(searchBy(freeTemplates.all(), x => orderOf(x, token.raw.start)) instanceof ThrownUsize));
          if (templates.length > 0 && templates.room[templates.length - 1]) reader.count(text);
          else reader.exact(text);
          if (text.length > 1 && endsWithText(text, "`")) templates.length > 0 ? templates.pop() : null;
          break matched;
        case TokenKind.Identifier:
        case TokenKind.Keyword:
          if (isSpelledLikeModifier(text) && searchBy(names.all(), x => orderOf(x, token.raw.start)) instanceof ThrownUsize) {
            // `static private` is the same as `private static`.
            reader.count(text);
            break matched;
          }
          break;
      }
      if (containsChar(text, ch("\\"))) {
        reader.exact(withoutUnicodeEscapes(text).bytes());
        break matched;
      }
      reader.exact(text);
    }
    previous = token as TokensToken | null;
  }
}

/** `text` with `&nbsp;`, `&#xA0;` and the like decoded, if the character is whitespace in JavaScript. */
function decodeWhitespaceEntities(text: Cow<Bytes, Pinned<Buf>>): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(cowDeref_U8s(text), ch("&"))) return text;
  const out = pinned(new Buf(cowDeref_U8s(text).length));
  let rest = cowDeref_U8s(text);
  for (;;) {
    const at = indexOfCharUsize(rest, ch("&"));
    if (at === null) break;
    out.add(cut(rest, 0, at));
    rest = cut(rest, at);
    const end = indexOfCharUsize(rest, ch(";")) ?? 0;
    const x = cut(rest, 0, end);
    let decoded: u32 | null;
    if (isText(x, "&nbsp")) {
      decoded = 160;
    } else if (x.length >= 3 && x[0] === ch("&") && x[1] === ch("#") && x[2] === ch("x")) {
      const digits = cut(x, 3);
      const x2 = isUtf8(digits) ? parseU32(latin1(digits), 16) : null;
      decoded = x2 !== null ? fromU32(x2) : null;
    } else {
      decoded = null;
    }
    const bytes = zeros(4);
    let text: Bytes | null;
    if (decoded !== null) {
      const length = storeWtf8(bytes, decoded);
      text = bytesNear(latin1(bytes.subarray(0, length)));
    } else {
      text = null;
    }
    if (text !== null) {
      if (jsWhitespaceLen(text) === text.length && text.length !== 0) {
        out.add(text);
        rest = cut(rest, end + 1);
        continue;
      }
    }
    out.push(ch("&"));
    rest = cut(rest, 1);
  }
  out.add(rest);
  return { kind: CowKind.Owned, value: out };
}

function signature(text: Bytes, parsers: Parsers, sensitivity: HtmlWhitespaceSensitivity): [Pinned<Signature>, u32] | null {
  const text2 = trimmed(text);
  const treeOf = parsers.treeOf(text2);
  const tree = treeOf instanceof ThrownOptionSyntaxErrorSyntaxError ? null : treeOf;
  if (tree === null) return null;
  const check_ = pinned(new Check(tree, text2, parsers.program, Reader.default(), /* comments */ 0, sensitivity));
  const next = pinned(
    vecOf<Next>([{ kind: NextKind.Fragment, first: tree.fragment, second: { kind: TextKind.Words, first: true, second: true } }]),
  );
  const all: Lasting<(u32 | null)[]> = [tree.css, tree.instance, tree.module, tree.options];
  for (const item of all) {
    if (item === null) continue;
    next.push({ kind: NextKind.Node, first: item, second: { kind: TextKind.Words, first: true, second: true } });
  }
  while (next.length > 0) {
    const it = next.pop();
    switch (it.kind) {
      case NextKind.Node: {
        const id = it.first;
        const enclosing = it.second;
        check_.enter(id, enclosing, next);
        break;
      }
      case NextKind.End:
        check_.reader.mark(0);
        break;
      case NextKind.Fragment:
        if (it.first === null) {
          check_.reader.mark(6);
          break;
        }
        if (it.first !== null) {
          const fragment = it.first;
          const mode = it.second;
          check_.reader.mark(7);
          check_.enterFragment(fragment, mode, next);
          break;
        }
        unreachable();
    }
  }
  for (const comment of tree.comments.all()) {
    check_.comments = (check_.comments + 1) >>> 0;
    check_.span(comment.span);
  }
  return [check_.reader.finish(), check_.comments];
}

/**
 * True if `after`, the formatted form of `before`, has the same content as `before`. Both use `\n` line endings and
 * have no byte order mark.
 */
export function hasSameContent(before: Bytes, after: Bytes, parsers: Parsers, sensitivity: HtmlWhitespaceSensitivity): boolean {
  const before2 = signature(before, parsers, sensitivity);
  const after2 = signature(after, parsers, sensitivity);
  if (before2 !== null && after2 !== null) return before2[0].equals(after2[0]) && before2[1] === after2[1];
  return false;
}
