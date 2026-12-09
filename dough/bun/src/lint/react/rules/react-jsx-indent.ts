"use on demand";
"use among threads";
import { Buf, oneByte } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiGraphic } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { i32OfFloat } from "../../../../rust/integers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, i64, letters, subarray, wrapI64, wrapU64 } from "dough";
import { trimLeft, trimRight } from "../../../bun-alloc/index.ts";
import { immutableLastIndexOfChar, split } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak, jsWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Func, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, JsxChildKind } from "../../ast/expr.ts";
import { programSpan, slice } from "../../ast/index.ts";
import { nodeAncestors, nodeEnclosingFunction, nodeSpan } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerRepeat, fixerReplace } from "../../fix.ts";
import { usesTypescriptParser } from "../../linter/globals/index.ts";
import { objectBoolOr, optionsNumber, optionsObject, optionsStr } from "../../options.ts";
import { getFirstNodeInLine, isNodeFirstInLine } from "../util-ast.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf, lineSpan, lineText } from "../../source.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, tokenBefore, tokensBefore } from "../../tokens/index.ts";
import { estreeSpan, getNodeByRangeIndex } from "../../utils/estree-compat.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { BinOp, ExprTag, FnKind, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce JSX indentation. */
export class JsxIndent implements Value {
  constructor(
    readonly indentChar: u8,
    readonly indentSize: i64,
    readonly checkAttributes: boolean,
    readonly indentLogicalExpressions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-indent", Kind.None).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]).withStmts([StmtTag.Return]);
  }

  static new(options: Lasting<Json[]>): JsxIndent {
    const size = optionsNumber(options, 0);
    let indentChar: u8;
    let indentSize: i64;
    if (size !== null) {
      indentChar = ch(" ");
      indentSize = i64(i32OfFloat(size));
    } else if (size === null && optionsStr(options, 0) === "tab") {
      indentChar = 9;
      indentSize = 1n;
    } else {
      indentChar = ch(" ");
      indentSize = 4n;
    }
    const config = optionsObject(options, 1);
    return new JsxIndent(
      indentChar,
      indentSize,
      /* checkAttributes */ objectBoolOr(config, "checkAttributes", false),
      /* indentLogicalExpressions */ objectBoolOr(config, "indentLogicalExpressions", false),
    );
  }

  start(file: File): true | null {
    return file.hasExprs([ExprTag.Jsx]) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxIndent>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const file = cx.base.file;
    const start = e.span().start;
    this.handleOpeningElement(e, jsx.openingSpan(), cx);
    const closing = jsx.closingSpan();
    if (closing !== null && isFirstInLine(file, closing)) this.checkNodesIndent(closing, this.getNodeIndent(file, start), e, cx);
    for (const attribute of jsx.attrs().each(Prop)) {
      if (attribute.kind() === PropKind.Spread) continue;
      const attributeExpr = attribute.value();
      const container = attributeExpr !== null ? attributeExpr.jsxContainerSpan() : null;
      if (container !== null) this.handleAttribute(attribute.span().start, container, cx);
    }
    const iterator = pinned(jsx.childrenWithWhitespace());
    for (let child = iterator.next(); child !== null; child = iterator.next()) {
      if (child.kind === JsxChildKind.Whitespace) {
        const node = child.value;
        // A regular expression's `\s` doesn't match all of it.
        this.checkLiteralNodeIndent(node, slice(file, node), start, cx);
      } else {
        const child2 = child.value;
        const container = child2.jsxContainerSpan();
        if (container !== null && child2.tag() !== ExprTag.Spread && isFirstInLine(file, container)) {
          const indent = wrapI64(this.getNodeIndent(file, start) + this.indentSize);
          this.checkNodesIndent(container, indent, e, cx);
        } else if (container === null) {
          const value = child2.jsxTextValue();
          if (value !== null) this.checkLiteralNodeIndent(child2.span(), cowDeref_U8s(value), start, cx);
        }
      }
    }
  }

  /** A `return` of JSX satisfies `isReturningJSX`. */
  onStmt(statement: Stmt, cx: Pinned<Cx<JsxIndent>>): void {
    const kind = statement.kind();
    if (!(kind.kind === StmtKindTag.Return && kind.value !== null)) return;
    const argument = kind.value;
    if (argument.tag() !== ExprTag.Jsx) return;
    const node = statement.span();
    const raw = statement.text();
    const lastLineStart = immutableLastIndexOfChar(raw, 10);
    if (lastLineStart === null) return;
    const lastLine = lastLineStart <= raw.length ? cut(raw, lastLineStart) : NOTHING;
    const openingIndent = this.getNodeIndent(cx.base.file, node.start);
    const closingIndent = this.indentOf(1 <= lastLine.length ? cut(lastLine, 1) : NOTHING);
    if (openingIndent === closingIndent) return;
    const functions = pinned(
      new Successors<Func>(nodeEnclosingFunction({ kind: NodeKind.Stmt, value: statement }), (it: Func): Func | null => it.enclosing()),
    );
    let found: boolean = false;
    for (let it = functions.iteratorNext(); it !== null; it = functions.iteratorNext()) {
      const kind = it.kind();
      if (!(kind === FnKind.Arrow || kind === FnKind.StaticBlock)) {
        found = true;
        break;
      }
    }
    if (!found) return;
    const gone = pinned(
      this.report(node, openingIndent, closingIndent, cx).fix((fixer): Pinned<Fix> | null => {
        const at = Span.new((node.start + (lastLineStart >>> 0)) >>> 0, node.end);
        const indent = this.indent(openingIndent, fixer);
        if (indent === null) return null;
        return fixerReplace<Span, Pinned<Buf>>(fixer, at, withIndent(lastLine, indent.bytes()));
      }),
    );
    gone.drop();
  }

  /** `repeat(indentChar, needed)`. It can't throw here, because `report` has already checked the count. */
  indent(needed: i64, fixer: File): Pinned<Buf> | null {
    "use inline";
    if (!(needed >= 0n)) return null;
    return fixerRepeat(fixer, this.indentChar, wrapU64(needed));
  }

  /** `report`, without the fix. `getFixerFunction` calls `repeat` before anything is reported. */
  report(node: Span, needed: i64, gotten: i64, cx: Pinned<Cx<JsxIndent>>): Report {
    cx.repeatCount(Number(needed), node);
    return cx
      .report(node, WRONG_INDENT)
      .data("needed", needed)
      .data("type", this.indentChar === ch(" ") ? "space" : "tab")
      .data("characters", needed === 1n ? "character" : "characters")
      .data("gotten", gotten);
  }

  /** `report`, for a node that's neither text nor a `return`. */
  reportFirstInLine(node: Span, needed: i64, gotten: i64, cx: Pinned<Cx<JsxIndent>>): Report {
    return this.report(node, needed, gotten, cx).fix((fixer: File): Pinned<Fix> | null => {
      const line = lineSpan(fixer, lineOf(fixer, node.start));
      const before = Span.before(line.start, node);
      const indent = this.indent(needed, fixer);
      if (indent === null) return null;
      return fixerReplace<Span, Pinned<Buf>>(fixer, before, indent);
    });
  }

  /** Returns how many indentation characters `line` starts with. */
  indentOf(line: Bytes): i64 {
    return i64(line.length - trimLeft(line, oneByte(this.indentChar)).length);
  }

  /** `getNodeIndent`, for a node that starts at `offset`. */
  getNodeIndent(file: File, offset: u32): i64 {
    return this.indentOf(lineText(file, lineOf(file, offset)));
  }

  /** `isRightInLogicalExp`, for a node whose parent is `element`. */
  isRightInLogicalExp(element: Expr): boolean {
    if (this.indentLogicalExpressions) return false;
    const parent = element.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (
        kind.kind === ExprKindTag.Binary &&
        (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) &&
        kind.right.eq2(element)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * `checkNodesIndent`, for a node that's first in its line. `element`: its parent, if that's an element or a
   * fragment.
   */
  checkNodesIndent(node: Span, indent: i64, element: Expr | null, cx: Pinned<Cx<JsxIndent>>): void {
    const nodeIndent = this.getNodeIndent(cx.base.file, node.start);
    if (
      nodeIndent !== indent &&
      !(wrapI64(nodeIndent - indent) === this.indentSize && element !== null && this.isRightInLogicalExp(element))
    ) {
      this.reportFirstInLine(node, indent, nodeIndent, cx).drop();
    }
  }

  /** `handleLiteral`, `checkLiteralNodeIndent`. `parent`: the start of the element. */
  checkLiteralNodeIndent(node: Span, value: Bytes, parent: u32, cx: Pinned<Cx<JsxIndent>>): void {
    const iterator = split(value, letters("\n"));
    const iterator2 = split(value, letters("\n"));
    let found: i64 | null = null;
    let count = 0;
    for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      if (afterIndent(next) === null) continue;
      found = this.indentOf(next);
      break;
    }
    if (found === null) return;
    const indent = wrapI64(this.getNodeIndent(cx.base.file, parent) + this.indentSize);
    const iterator3 = split(value, letters("\n"));
    let holds: boolean = true;
    let count2 = 0;
    for (let next = iterator3.iteratorNext(); next !== null; next = iterator3.iteratorNext()) {
      if (!(count2++ >= 1)) continue;
      if (afterIndent(next) === null) continue;
      if (this.indentOf(next) !== indent) {
        holds = false;
        break;
      }
    }
    if (holds) return;
    const iterator4 = split(value, letters("\n"));
    let count3 = 0;
    for (let next = iterator4.iteratorNext(); next !== null; next = iterator4.iteratorNext()) {
      if (!(count3++ >= 1)) continue;
      if (afterIndent(next) === null) continue;
      const nodeIndent = this.indentOf(next);
      const gone = pinned(
        this.report(node, indent, nodeIndent, cx).fix((fixer): Pinned<Fix> | null => {
          const raw = slice(fixer, node);
          const indent2 = this.indent(indent, fixer);
          if (indent2 === null) return null;
          return fixerReplace<Span, Pinned<Buf>>(fixer, node, withIndent(raw, indent2.bytes()));
        }),
      );
      gone.drop();
    }
  }

  /**
   * `handleOpeningElement`. A node that's first in its line has the previous token, and the node containing it, on
   * an earlier line.
   */
  handleOpeningElement(element: Expr, node: Span, cx: Pinned<Cx<JsxIndent>>): void {
    const file = cx.base.file;
    if (!isFirstInLine(file, node)) return;
    const parent = element.parent();
    const ref: Gc<Ref<Lasting<Span[]>>> = new Ref<Lasting<Span[]>>(element.parens());
    const left = ref.value;
    if (left.length > 0) ref.value = subarray(left, 1);
    const parentheses = left.length > 0 ? left[0] : null;
    const isChild = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Jsx;
    // The token before a child is JSX text, and the one before a parenthesized element is a `(`, so neither needs a
    // token lookup.
    let prev: u32;
    if (isChild && element.jsxContainerSpan() === null) {
      prev = nodeSpan(parent).start;
    } else if (parentheses !== null) {
      prev = parentheses.start;
    } else {
      const prevToken = tokenBefore(file, node);
      if (prevToken === null) return;
      if (prevToken.isPunctuator(",")) {
        prev = estreeSpan(getNodeByRangeIndex(file, prevToken.raw.start)).start;
      } else if (prevToken.isPunctuator(":")) {
        const tokens = pinned(tokensBefore(file, prevToken));
        let token: TokensToken | null = null;
        for (let it = tokens.next(); it !== null; it = tokens.next()) {
          if (it.raw.kind !== TokenKind.Punctuator || it.is("/")) {
            token = it;
            break;
          }
        }
        if (token === null) return;
        prev = startInConditionalExpression(file, token.raw.start);
      } else {
        prev = prevToken.raw.start;
      }
    }
    let isAlternateInConditionalExp = parentheses === null;
    if (isAlternateInConditionalExp) {
      done2: {
        if (parent.kind === NodeKind.Expr) {
          const kind = parent.value.kind();
          if (kind.kind === ExprKindTag.Cond && kind.no.eq2(element)) {
            isAlternateInConditionalExp = true;
            break done2;
          }
        }
        isAlternateInConditionalExp = false;
      }
    }
    const isIndented = !isAlternateInConditionalExp && !this.isRightInLogicalExp(element);
    const indent = isIndented ? this.indentSize : i64(0);
    this.checkNodesIndent(node, wrapI64(this.getNodeIndent(file, prev) + indent), element, cx);
  }

  /**
   * `JSXExpressionContainer` for an attribute's value, then `handleAttribute`. `name`: the start of the attribute's
   * name.
   */
  handleAttribute(name: u32, container: Span, cx: Pinned<Cx<JsxIndent>>): void {
    const file = cx.base.file;
    const isContainerFirstInLine = isFirstInLine(file, container);
    if (isContainerFirstInLine) this.checkNodesIndent(container, wrapI64(this.getNodeIndent(file, name) + this.indentSize), null, cx);
    if (!this.checkAttributes || (!isContainerFirstInLine && !containsJsLineBreak(slice(file, container)))) return;
    const lastToken = Span.empty(Math.max(container.end - 1, 0));
    const firstInLine = getFirstNodeInLine(file, lastToken);
    if (firstInLine === null) return;
    if (!isFirstInLine(file, firstInLine.span())) return;
    const nameIndent = this.getNodeIndent(file, name);
    const nodeIndent = this.getNodeIndent(file, firstInLine.raw.start);
    if (nodeIndent !== nameIndent) {
      // For `a={}` it's the `{`, and upstream visits the attribute before its value.
      this.reportFirstInLine(firstInLine.span(), nameIndent, nodeIndent, cx).shorterFirst().drop();
    }
  }
}

const WRONG_INDENT: Message = Message.new(
  "wrongIndent",
  "Expected indentation of {{needed}} {{type}} {{characters}} but found {{gotten}}.",
);

/** `isNodeFirstInLine`. Only looks at the tokens if the text before `node` doesn't settle it. */
function isFirstInLine(file: File, node: Span): boolean {
  const before = node.start <= file.hir.text.length ? cut(file.hir.text, 0, node.start) : NOTHING;
  // A `/` could end a comment, and a `;` could end a character reference, which can stand for whitespace.
  const all = trimRight(before, letters(" \t"));
  if (all.length > 0 && all[all.length - 1] === 10) return true;
  if (all.length > 0) {
    const it = all[all.length - 1];
    if (isAsciiGraphic(it) && !(it === 47 || it === 59)) return false;
  }
  return isNodeFirstInLine(file, node);
}

/** Returns what follows `/^[\t ]* /` in `line`, if `\S` matches there. */
function afterIndent(line: Bytes): Bytes | null {
  const rest = trimLeft(line, letters(" \t"));
  return rest.length !== 0 && jsWhitespaceLen(rest) === 0 ? rest : null;
}

/** ``raw.replace(/\n[\t ]*(\S)/g, (match, p1) => `\n${indent}${p1}`)`` */
function withIndent(raw: Bytes, indent: Bytes): Buf {
  "use cold";
  const lines = split(raw, letters("\n"));
  const fixed = pinned(Buf.of(lines.next() ?? NOTHING));
  for (let line = lines.iteratorNext(); line !== null; line = lines.iteratorNext()) {
    fixed.push(10);
    const rest = afterIndent(line);
    if (rest !== null) {
      fixed.add(indent);
      fixed.add(rest);
    } else {
      fixed.add(line);
    }
  }
  return fixed.moved();
}

/** Returns the start of the operand of the innermost `?:` around `offset`, or of the `Program` if there is none. */
function startInConditionalExpression(file: File, offset: u32): u32 {
  let node = getNodeByRangeIndex(file, offset);
  const iterator = pinned(nodeAncestors(node));
  for (let parent = iterator.next(); parent !== null; parent = iterator.next()) {
    if (parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Cond) return estreeSpan(node).start;
    node = parent;
  }
  // espree's `Program` spans the whole text.
  if (usesTypescriptParser(file)) return programSpan(file).start;
  return 0;
}
