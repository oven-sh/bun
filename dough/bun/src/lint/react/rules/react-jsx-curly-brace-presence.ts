"use on demand";
"use among threads";
import { Buf, listed } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, containsChar, indexOfAny, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import {
  containsJsLineBreak,
  trimJsWhitespace,
  trimJsWhitespaceStart,
  trimUnicodeWhitespace,
  trimUnicodeWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { jsonStringify } from "../../../bun-core/string/index.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type JsxChild, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace } from "../../fix.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { objectStr, optionsObject, optionsStr } from "../../options.ts";
import { printString } from "../../oxlint/codegen.ts";
import { AttributeValueKind, getPropValue } from "../jsx.ts";
import { isJsx } from "../react.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const IN_BRACES_TABLE: Bytes = listed([ch("{")]);

const enum Mode {
  Always,
  Never,
  Ignore,
}

/**
 * Disallow unnecessary JSX expressions when literals alone are sufficient or enforce JSX expressions on literals in
 * JSX children or attributes.
 */
export class JsxCurlyBracePresence implements Value {
  constructor(
    readonly props: Mode,
    readonly children: Mode,
    readonly propElementValues: Mode,
    /** True if the option is a single string that sets both `props` and `children`. */
    readonly isSingleString: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-curly-brace-presence", Kind.None).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  /** `"never"`, or `{ props, children, propElementValues }` */
  static new(options: Lasting<Json[]>): JsxCurlyBracePresence {
    const all = optionsStr(options, 0);
    if (all !== null) {
      const value = all as string | null;
      const props =
        value !== null && value === "always"
          ? Mode.Always
          : value !== null && value === "never"
            ? Mode.Never
            : value !== null && value === "ignore"
              ? Mode.Ignore
              : Mode.Ignore;
      return new JsxCurlyBracePresence(props, /* children */ props, /* propElementValues */ props, /* isSingleString */ true);
    }
    const options2 = optionsObject(options, 0);
    const value = objectStr(options2, "props");
    const props =
      value !== null && value === "always"
        ? Mode.Always
        : value !== null && value === "never"
          ? Mode.Never
          : value !== null && value === "ignore"
            ? Mode.Ignore
            : Mode.Never;
    const value2 = objectStr(options2, "children");
    const children =
      value2 !== null && value2 === "always"
        ? Mode.Always
        : value2 !== null && value2 === "never"
          ? Mode.Never
          : value2 !== null && value2 === "ignore"
            ? Mode.Ignore
            : Mode.Never;
    const value3 = objectStr(options2, "propElementValues");
    return new JsxCurlyBracePresence(
      props,
      children,
      value3 !== null && value3 === "always"
        ? Mode.Always
        : value3 !== null && value3 === "never"
          ? Mode.Never
          : value3 !== null && value3 === "ignore"
            ? Mode.Ignore
            : Mode.Ignore,
      /* isSingleString */ false,
    );
  }

  start(file: File): true | null {
    "use inline";
    return !file.language.isOxlint || isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxCurlyBracePresence>>): void {
    this.check(e, cx);
  }

  /** For oxlint the single string also applies to elements that are attribute values. */
  withPropElementValues(isOxlint: boolean): Mode {
    "use inline";
    if (this.isSingleString && !isOxlint) return Mode.Ignore;
    return this.propElementValues;
  }

  check(e: Expr, cx: Pinned<Cx<JsxCurlyBracePresence>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const necessary = isOxlint ? NECESSARY : MISSING_CURLY;
    for (const attr of jsx.attrs().each(Prop)) {
      const value = getPropValue(attr);
      if (value === null) continue;
      let element: Expr;
      switch (value.kind) {
        case AttributeValueKind.ExpressionContainer: {
          const inner = value.value;
          this.checkExpressionContainer(inner, true, false, isOxlint, cx);
          continue;
        }
        case AttributeValueKind.Fragment:
          if (!isOxlint) continue;
          element = value.value;
          break;
        case AttributeValueKind.Element:
          element = value.value;
          break;
        case AttributeValueKind.StringLiteral: {
          const string_ = value.value;
          if (this.props === Mode.Always) {
            const gone = pinned(
              cx
                .report(string_.span, necessary)
                .bySelector()
                .fix((fixer: File): Pinned<Fix> | null => {
                  // oxlint prints the text as a JavaScript string, even if it has line breaks.
                  let text: Pinned<Buf>;
                  if (isOxlint) {
                    text = inBraces(string_.value, isOxlint);
                  } else {
                    if (!isOxlint && containsJsLineBreak(string_.value)) return null;
                    text = escapedInBraces(string_.value);
                  }
                  return fixerReplace<Span, Pinned<Buf>>(fixer, string_.span, text);
                }),
            );
            gone.drop();
          }
          continue;
        }
      }
      const element2 = element;
      // oxlint also requires braces around a fragment.
      // With "never" oxlint doesn't report it.
      const unreportedMode = isOxlint ? Mode.Never : Mode.Ignore;
      const configuredMode = this.withPropElementValues(isOxlint);
      if (configuredMode !== Mode.Ignore && configuredMode !== unreportedMode) {
        const gone = pinned(
          cx
            .report(element2, necessary)
            .bySelector()
            .fix((fixer: File): [Pinned<Fix>, Pinned<Fix>] => [
              pinned(fixerInsertBefore(fixer, element2, "{")),
              pinned(fixerInsertAfter(fixer, element2, "}")),
            ]),
        );
        gone.drop();
      }
    }
    // oxlint keeps the braces inside a `<script>`.
    const holds =
      this.children === Mode.Ignore || (isOxlint && (this.children as Mode) === Mode.Never && jsx.tag()?.isIdent("script") === true);
    if (holds) return;
    // oxlint searches for the containers next to `{a}` among the children of the element's parent, where `{a}`
    // never is. It only searches the element's own children if the element is an expression statement.
    let checksAdjacent = !isOxlint;
    if (!checksAdjacent) {
      checksAdjacent = !e.isParenthesized();
      if (checksAdjacent) {
        const parent = e.parent();
        checksAdjacent = parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Expr;
      }
    }
    const iterator = pinned(jsx.childrenWithWhitespace());
    const all = pinned(new Vec<JsxChild>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
    let children = all.all();
    let followsContainer: boolean = false;
    for (;;) {
      const left = children;
      if (left.length > 0) children = subarray(left, 1);
      if (left.length === 0) break;
      const child = left[0];
      let hasAdjacent = checksAdjacent;
      if (hasAdjacent) {
        hasAdjacent = followsContainer;
        if (!hasAdjacent) {
          if (children.length > 0) {
            const child = children[0];
            hasAdjacent =
              child.kind === JsxChildKind.Expr && child.value.jsxContainerSpan() !== null && child.value.tag() !== ExprTag.Spread;
          } else {
            hasAdjacent = false;
          }
        }
      }
      followsContainer =
        child.kind === JsxChildKind.Expr && child.value.jsxContainerSpan() !== null && child.value.tag() !== ExprTag.Spread;
      switch (child.kind) {
        case JsxChildKind.Expr: {
          const inner = child.value;
          if (followsContainer) {
            this.checkExpressionContainer(inner, false, hasAdjacent, isOxlint, cx);
            continue;
          }
          break;
        }
      }
      if ((this.children as Mode) !== Mode.Always) continue;
      switch (child.kind) {
        case JsxChildKind.Expr: {
          const text = child.value;
          if (text.tag() === ExprTag.String) {
            reportMissingCurlyForTextNode(text.span(), isOxlint, cx);
            break;
          }
          break;
        }
        case JsxChildKind.Whitespace: {
          const text = child.value;
          // Some characters that the parser treats as whitespace aren't whitespace for the rule.
          reportMissingCurlyForTextNode(text, isOxlint, cx);
          break;
        }
      }
    }
  }

  /** `inner`: the `a` in `{a}`. `hasAdjacent`: `has_adjacent_jsx_expression_containers`. */
  checkExpressionContainer(
    inner: Expr,
    parentIsAttribute: boolean,
    hasAdjacent: boolean,
    isOxlint: boolean,
    cx: Pinned<Cx<JsxCurlyBracePresence>>,
  ): void {
    // oxlint's AST has a node for parentheses.
    const container = inner.jsxContainerSpan();
    if (!(container !== null && (!isOxlint || !inner.isParenthesized()))) return;
    const allowed = parentIsAttribute ? this.props : this.children;
    // The text that replaces the braces and their content. `null` keeps the content.
    const kind = inner.kind();
    let replacement: Bytes | null;
    switch (kind.kind) {
      case ExprKindTag.Jsx: {
        const jsx = kind.value;
        if (parentIsAttribute) {
          // oxlint keeps the braces around an element that has a closing tag.
          if (this.withPropElementValues(isOxlint) !== Mode.Never || jsx.isFragment() || (isOxlint && !jsx.isSelfClosing())) return;
          replacement = null;
          break;
        }
        if (this.children !== Mode.Never || hasAdjacent) return;
        replacement = null;
        break;
      }
      case ExprKindTag.String: {
        const value = kind.value;
        if (allowed === Mode.Never) {
          const rawText = slice(cx.base.file, inner.span().shrink(1, 1));
          if (hasAdjacent || isAllowedStringLikeInContainer(rawText, StringLike.Literal, parentIsAttribute, cx.base.file)) return;
          replacement = value.bytes();
          break;
        }
        return;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        if (allowed === Mode.Never) {
          const templateStatic = template.asStatic();
          const string_ = templateStatic !== null ? templateStatic.bytes() : null;
          if (string_ === null) return;
          // oxlint checks the cooked value.
          const checkedText = isOxlint ? string_ : template.raw(0);
          if (hasAdjacent || isAllowedStringLikeInContainer(checkedText, StringLike.Template, parentIsAttribute, cx.base.file)) return;
          replacement = parentIsAttribute ? checkedText : string_;
          break;
        }
        return;
      }
      default:
        return;
    }
    const string_ = replacement;
    // oxlint also looks for comments next to an element that's an attribute value.
    const mayHaveComments = !isOxlint && parentIsAttribute && string_ === null;
    if (!mayHaveComments && commentsIn(cx.base.file, container).sizeHint()[0] > 0) return;
    // oxlint reports what's inside the braces.
    const report =
      isOxlint && string_ === null && !parentIsAttribute
        ? pinned(cx.report(inner, UNNECESSARY).helpString("remove the curly braces"))
        : isOxlint
          ? pinned(cx.report(inner, UNNECESSARY))
          : pinned(cx.report(container, UNNECESSARY_CURLY));
    const gone = pinned(
      report.fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => {
        if (string_ === null && (parentIsAttribute || !isOxlint)) return vecOf<Pinned<Fix>>([fixerReplace(fixer, container, inner.text())]);
        if (string_ === null)
          return vecOf<Pinned<Fix>>([
            pinned(fixerRemove(fixer, Span.new(container.start, (container.start + 1) >>> 0))),
            pinned(fixerRemove(fixer, Span.new((container.end - 1) >>> 0, container.end))),
          ]);
        if (string_ !== null) {
          if (parentIsAttribute) {
            // oxlint keeps the whitespace between the braces and a child.
            const quote = containsChar(string_, ch('"')) ? ch("'") : ch('"');
            const text = pinned(new Buf(string_.length + 2));
            // oxlint prints a JavaScript string.
            if (isOxlint) {
              printString(text, string_, quote);
            } else {
              text.push(quote);
              text.add(string_);
              text.push(quote);
            }
            return vecOf<Pinned<Fix>>([fixerReplace(fixer, container, text)]);
          }
        }
        if (string_ === null) unreachable();
        return vecOf<Pinned<Fix>>([fixerReplace(fixer, container, string_)]);
      }),
    );
    gone.drop();
  }
}

const UNNECESSARY_CURLY: Message = Message.new("unnecessaryCurly", "Curly braces are unnecessary here.");
const MISSING_CURLY: Message = Message.new("missingCurly", "Need to wrap this literal in a JSX expression.");
const UNNECESSARY: Message = Message.new("", "Curly braces are unnecessary here.");
const NECESSARY: Message = Message.new("", "Curly braces are required here.");

/** The kind of string that's in braces, or could be. */
const enum StringLike {
  Literal,
  Template,
}

/** `{"text"}` */
function inBraces(text: Bytes, isOxlint: boolean): Buf {
  "use inline";
  const out = pinned(Buf.of(IN_BRACES_TABLE));
  // ESLint's rule uses `JSON.stringify`.
  if (isOxlint) printString(out, text, ch('"'));
  else jsonStringify(text, out);
  out.push(ch("}"));
  return out.moved();
}

/**
 * `{"text"}` with upstream's `escapeDoubleQuotes(escapeBackslashes(text))`: doubles each `\`, and adds one before any
 * `"` that doesn't already follow a `\`.
 */
function escapedInBraces(text: Bytes): Buf {
  const out = pinned(Buf.ofText('{"'));
  for (const byte of text) {
    if (byte === ch("\\") || (byte === ch('"') && !(out.length > 0 && out.room[out.length - 1] === ch("\\")))) out.push(ch("\\"));
    out.push(byte);
  }
  out.addShort(0x7d22n, 2);
  return out.moved();
}

/** Doesn't include the `has_adjacent_jsx_expression_containers` check. `s`: without the quotes. */
function isAllowedStringLikeInContainer(s: Bytes, kind: StringLike, isProp: boolean, file: File): boolean {
  const isOxlint = file.language.isOxlint;
  const isTemplate = kind === StringLike.Template;
  // oxlint uses Rust's definition of whitespace, ESLint uses JavaScript's.
  const trimmed = isOxlint ? trimUnicodeWhitespace(s) : trimJsWhitespace(s);
  // typescript-estree keeps `\r` in a template's text, and upstream only looks for `\n`.
  const lineBreaks = !isOxlint && usesTypescriptParser(file) ? letters("\n") : letters("\n\r");
  let holds: boolean =
    (s.length !== 0 && trimmed.length === 0) ||
    indexOfAny(s, lineBreaks) !== null ||
    nextHtmlEntity(s) !== null ||
    (!isProp && (indexOfAny(s, letters("<>{}\\")) !== null || trimmed.length !== s.length));
  if (!holds) {
    if (isOxlint) {
      holds =
        (containsChar(s, ch('"')) && containsChar(s, ch("'")) && isProp) ||
        ((containsChar(s, ch('"')) || containsChar(s, ch("'"))) && isTemplate && !isProp);
      if (!holds) {
        const all: Lasting<Bytes[]> = [letters("/*"), letters("*/"), letters("\\n"), letters("\\r"), letters("\\u")];
        holds = all.some(x => contains(s, x));
      }
    } else if (!isOxlint && isTemplate) {
      holds = containsChar(s, ch("\\")) || containsChar(s, ch('"')) || containsChar(s, ch("'")) || trimmed.length !== s.length;
    } else {
      holds = containsChar(s, ch("\\")) || contains(s, letters("/*"));
    }
  }
  return holds;
}

/** Returns the range of the first `&name;` or `&#1;`: `/&[A-Za-z\d#]+;/` */
function nextHtmlEntity(text: Bytes): [usize, usize] | null {
  let from: usize = 0;
  while (from <= text.length) {
    const rest = cut(text, from);
    const index = indexOfCharUsize(rest, ch("&"));
    if (index === null) break;
    const start = from + index;
    const from2 = start + 1;
    const name = from2 <= text.length ? cut(text, from2) : NOTHING;
    let count = 0;
    for (const item of name) {
      if (!(isAsciiAlphanumeric(item) || item === ch("#"))) break;
      count++;
    }
    if (count > 0 && count < name.length && name[count] === ch(";")) return [start, start + count + 2];
    from = start + 1;
  }
  return null;
}

/** Calls `visit` with each piece of text between `line`'s entities, and its start offset. */
function forEachPart(line: Bytes, visit: (a: usize, b: Bytes) => void): void {
  let from: usize = 0;
  for (;;) {
    const x = from <= line.length ? nextHtmlEntity(cut(line, from)) : null;
    if (x === null) break;
    const [start, end] = x;
    const to = from + start;
    visit(from, from <= to && to <= line.length ? cut(line, from, to) : NOTHING);
    from += end;
  }
  visit(from, from <= line.length ? cut(line, from) : NOTHING);
}

function reportMissingCurlyForTextNode(span: Span, isOxlint: boolean, cx: Pinned<Cx<JsxCurlyBracePresence>>): void {
  const line = slice(cx.base.file, span);
  // oxlint uses Rust's definition of whitespace, ESLint uses JavaScript's.
  const trimStart = isOxlint ? trimUnicodeWhitespaceStart : trimJsWhitespaceStart;
  // Skip text that's only entities and whitespace.
  let hasText: boolean = false;
  forEachPart(line, (given: usize, part: Bytes): void => {
    const more = trimStart(part).length !== 0;
    hasText ||= more;
  });
  if (!hasText) return;
  const gone = pinned(
    cx
      .report(span, isOxlint ? NECESSARY : MISSING_CURLY)
      .bySelector()
      .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => {
        const fixes = pinned(new Vec<Pinned<Fix>>());
        // ESLint's rule wraps single-line text as is.
        const hasLines = isOxlint ? containsChar(line, 10) : containsJsLineBreak(line);
        if (!hasLines) {
          const start = 0 as usize;
          const partText = isOxlint ? trimStart(line) : line;
          if (partText.length !== 0) {
            const start2 = (span.start + ((start + line.length - partText.length) >>> 0)) >>> 0;
            const partSpan = Span.new(start2, (start2 + (partText.length >>> 0)) >>> 0);
            fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, partSpan, inBraces(partText, isOxlint)));
          }
          return fixes;
        }
        let lineStart: usize = 0;
        const iterator = split(line, letters("\n"));
        for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
          // ESLint's rule only keeps a line's leading whitespace outside the braces.
          forEachPart(line, (start: usize, part: Bytes): void => {
            const start2 = lineStart + start;
            const afterBlanks = isOxlint || start === 0;
            // `afterBlanks`: start at the first non-whitespace character.
            const partText = afterBlanks ? trimStart(part) : part;
            if (partText.length !== 0) {
              const start = (span.start + ((start2 + part.length - partText.length) >>> 0)) >>> 0;
              const partSpan = Span.new(start, (start + (partText.length >>> 0)) >>> 0);
              fixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, partSpan, inBraces(partText, isOxlint)));
            }
          });
          lineStart += line.length + 1;
        }
        // ESLint's rule replaces the whole text.
        if (!isOxlint) fixes.pushAll(pinned(fixerRemove(fixer, Span.empty(span.start))), pinned(fixerRemove(fixer, Span.empty(span.end))));
        return fixes;
      }),
  );
  gone.drop();
}
