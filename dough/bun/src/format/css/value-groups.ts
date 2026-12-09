"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, lower, startsWithText } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { allFrom, positionFrom } from "../../../rust/lists.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar, immutableLastIndexOfChar, indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { Parser } from "./index.ts";
import { endsWithHexEscape, endsWithUnescapedBackslash } from "./misc.ts";
import { Kind } from "./postcss.ts";
import { type Printer, type Statement, isAtWordPlaceholder as cssPrinterIsAtWordPlaceholder, isListWithCommaGroup } from "./printer.ts";
import { Separator, sinkHardLine, sinkSoftLine } from "./sink.ts";
import { Before, ValueKind, ValueRef } from "./value-parser.ts";
import { Message, SyntaxError } from "../syntax-error.ts";
import { hasNewlineBackwards, isNextLineEmpty } from "../text.ts";
import { toLowerCase } from "../../lint/utils/text.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";

const PRINT_COMMA_SEPARATED_VALUE_GROUP_TABLE: Lasting<Bytes[]> = [letters("=="), letters("!=")];
const PRINT_COMMA_SEPARATED_VALUE_GROUP_TABLE_2: Lasting<Bytes[]> = [letters("<"), letters(">"), letters("<="), letters(">=")];
const PRINT_COMMA_SEPARATED_VA_AND_ETC: Lasting<Bytes[]> = [letters("and"), letters("or"), letters("not")];
const PRINT_COMMA_SEPARATED_VA_FROM_ETC: Lasting<Bytes[]> = [letters("from"), letters("through"), letters("end")];

/** `isAtWordPlaceholderNode` */
function isAtWordPlaceholder(node: ValueRef): boolean {
  return cssPrinterIsAtWordPlaceholder(node.values, node.id);
}

function isOperator(node: ValueRef, operator: u8): boolean {
  "use inline";
  return node.kind() === ValueKind.Operator && node.node().firstByte === operator;
}

function isMultiplication(node: ValueRef): boolean {
  return isOperator(node, ch("*"));
}

function isDivision(node: ValueRef): boolean {
  return isOperator(node, ch("/"));
}

function isAddition(node: ValueRef): boolean {
  return isOperator(node, ch("+"));
}

function isSubtraction(node: ValueRef): boolean {
  return isOperator(node, ch("-"));
}

function isMathOperator(node: ValueRef): boolean {
  let kind = node.kind() === ValueKind.Operator;
  if (kind) {
    switch (node.node().firstByte) {
      case 42:
      case 47:
      case 43:
      case 45:
      case 37:
        kind = true;
        break;
      default:
        kind = false;
    }
  }
  return kind;
}

/** Excludes `/`, which is also a separator, as in `rgb(from a r g b / 50%)` and `font: 1px / 2 a`. */
function isExpressionOperator(node: ValueRef): boolean {
  "use inline";
  return isMathOperator(node) && !isDivision(node);
}

function word(node: ValueRef): Bytes | null {
  const bytes = node.value();
  return bytes !== null && node.kind() === ValueKind.Word ? bytes : null;
}

function isTheWord(node: ValueRef, text: Bytes): boolean {
  "use inline";
  const nodeWord = word(node);
  return nodeWord !== null && isSame(nodeWord, text);
}

function isOneOfTheWords(node: ValueRef, words: Lasting<Bytes[]>): boolean {
  "use inline";
  const nodeWord = word(node);
  return nodeWord !== null && words.some(other => isSame(other, nodeWord));
}

/** `isWordNode` */
function isWordOrAtWord(node: ValueRef): boolean {
  "use inline";
  const kind = node.kind();
  if (kind === ValueKind.Word || kind === ValueKind.AtWord) return true;
  return false;
}

function isFunc(node: ValueRef): boolean {
  "use inline";
  return node.kind() === ValueKind.Func;
}

function isColon(node: ValueRef): boolean {
  return node.kind() === ValueKind.Colon;
}

function isComment(node: ValueRef): boolean {
  return node.kind() === ValueKind.Comment;
}

function isInlineComment(node: ValueRef): boolean {
  "use inline";
  return node.kind() === ValueKind.Comment && node.node().inline;
}

function hasEmptyRawBefore(node: ValueRef): boolean {
  return node.node().before === Before.Empty;
}

/** True if there's no whitespace before `node` in the source. */
function hasNoWhitespaceBefore(node: ValueRef): boolean {
  for (;;) {
    const kind = node.kind();
    const first =
      kind === ValueKind.ParenGroup && node.node().open !== 0
        ? node.at(node.node().open)
        : kind === ValueKind.ParenGroup || kind === ValueKind.CommaGroup
          ? node.group(0)
          : null;
    if (first !== null) node = first;
    else return hasEmptyRawBefore(node);
  }
}

/** `isParenGroupNode`. Returns the `(` if `node` is one. */
function parenGroupOpen(node: ValueRef): ValueRef | null {
  const group = node.node();
  return group.kind === ValueKind.ParenGroup && group.open !== 0 && group.close !== 0 ? node.at(group.open) : null;
}

/** Returns the `)` of a function or a parenthesized group. */
function closingParenthesis(node: ValueRef): ValueRef | null {
  const group = node.kind() === ValueKind.Func ? node.at(node.node().group) : node;
  return parenGroupOpen(group) !== null ? group.at(group.node().close) : null;
}

function lineOfClosingParenthesis(node: ValueRef): u32 | null {
  "use inline";
  const parenthesis = closingParenthesis(node);
  return parenthesis !== null ? parenthesis.node().loc.getStartLine() : null;
}

function endOfClosingParenthesis(node: ValueRef): u32 | null {
  "use inline";
  const parenthesis = closingParenthesis(node);
  return parenthesis !== null ? parenthesis.node().loc.getEndOffset() : null;
}

/** True if `node` ends with a backslash that escapes the whitespace after it. */
function endsWithEscapedWhitespace(node: ValueRef): boolean {
  return (
    node.kind() === ValueKind.Word && isSomeAnd(node.value(), bytes => endsWithUnescapedBackslash(bytes)) && node.whitespaceAfter() > 0
  );
}

function endsWhereStarts(a: ValueRef, b: ValueRef): boolean {
  return a.node().loc.getEndOffset() !== null && a.node().loc.getEndOffset() === b.node().loc.getStartOffset();
}

/** `isColorAdjusterFuncNode` */
function isColorAdjusterFunc(node: ValueRef): boolean {
  if (!isFunc(node)) return false;
  const value = node.value();
  return value !== null && NAMES.some(x => eqIgnoreAsciiCase(value, x));
}

const NAMES: Lasting<Bytes[]> = [
  letters("red"),
  letters("green"),
  letters("blue"),
  letters("alpha"),
  letters("a"),
  letters("rgb"),
  letters("hue"),
  letters("h"),
  letters("saturation"),
  letters("s"),
  letters("lightness"),
  letters("l"),
  letters("whiteness"),
  letters("w"),
  letters("blackness"),
  letters("b"),
  letters("tint"),
  letters("shade"),
  letters("blend"),
  letters("blenda"),
  letters("contrast"),
  letters("hsl"),
  letters("hsla"),
  letters("hwb"),
  letters("hwba"),
];

function isPossibleFontSize(node: ValueRef | null): boolean {
  const valueKind = node !== null ? node.kind() : null;
  if (valueKind !== null && valueKind === ValueKind.Number) return true;
  if (valueKind !== null && valueKind === ValueKind.Func) {
    const bytes = node !== null ? node.value() : null;
    const value = pinned(mappedBytes(bytes ?? NOTHING, lower));
    return (
      isText(value.bytes(), "var") ||
      isText(value.bytes(), "calc") ||
      isText(value.bytes(), "min") ||
      isText(value.bytes(), "max") ||
      isText(value.bytes(), "clamp") ||
      startsWithText(value.bytes(), "--")
    );
  }
  return false;
}

/** `isKeyValuePairNode` */
function isKeyValuePair(node: ValueRef): boolean {
  if (node.kind() !== ValueKind.CommaGroup) return false;
  const group = node.group(1);
  return group !== null && isColon(group);
}

/** `isKeyValuePairInParenGroupNode` */
function isKeyValuePairInParenGroup(node: ValueRef): boolean {
  if (node.kind() !== ValueKind.ParenGroup) return false;
  const group = node.group(0);
  return group !== null && isKeyValuePair(group);
}

/** The wrapper that `printCommaSeparatedValueGroup` puts around the parts. */
const enum Shape {
  /** `group(indent(parts))` */
  GroupIndent,
  /** `group(fill(parts))` */
  GroupFill,
  /** `group(indent(fill(parts)))` */
  GroupIndentFill,
}

/**
 * Returns an ancestor, within the value, of the node being printed. Level 0 is the parent, level 1 the
 * grandparent.
 */
function printerValueAncestor(self: Pinned<Printer>, statement: Statement, level: usize): ValueRef | null {
  const y = level + 1;
  if (self.valueStack.length < y) return null;
  const at = self.valueStack.length - y;
  if (at >= self.valueStack.length) return null;
  const id = self.valueStack.room[at];
  return new ValueRef(statement.values, id);
}

/** `node` is a `value-comma_group`. */
function printerShapeOfCommaGroup(self: Pinned<Printer>, statement: Statement, node: ValueRef): Shape {
  const atRule = self.enclosingAtRule(statement);
  // `insideURLFunctionInImportAtRuleNode`: `@import url("very long") projection,tv`
  if (atRule !== null && self.isScssControlDirective(atRule)) return Shape.GroupIndent;
  if (node.values.withGroups(node.id).length === 2) {
    const group = node.group(0);
    const bytes = group !== null ? group.value() : null;
    if (bytes !== null && isText(bytes, "url") && atRule !== null && isText(atRule.name, "import")) return Shape.GroupFill;
  }
  return Shape.GroupIndentFill;
}

export function printerPrintCommaSeparatedValueGroup(self: Pinned<Printer>, statement: Statement, id: u32): void {
  const node = new ValueRef(statement.values, id);
  const values = statement.values;
  const parent = printerValueAncestor(self, statement, 0);
  const grandparent = printerValueAncestor(self, statement, 1);
  // `getPropOfDeclNode`
  const cssAncestor = statement.cssAncestor(Kind.Decl);
  const declarationProp = cssAncestor !== null ? toLowerCase(cowDeref_U8s(cssAncestor.prop)) : null;
  const isGridValue =
    parent !== null &&
    parent.kind() === ValueKind.Value &&
    declarationProp !== null &&
    (isText(cowDeref_U8s(declarationProp), "grid") || startsWithText(cowDeref_U8s(declarationProp), "grid-template"));
  const atRule = self.enclosingAtRule(statement);
  const isControlDirective = atRule !== null && self.isScssControlDirective(atRule);
  const hasInlineComment = node.values.withGroups(node.id).some(x => isInlineComment(node.at(x)));
  const isCustomProperty = statement.isCustomProperty();
  const isInParenGroup = parent !== null && parent.kind() === ValueKind.ParenGroup;
  // `insideValueFunctionNode`
  const function_ = self.valueFunction(values);
  const insideUrl = function_ !== null && eqIgnoreAsciiCase(function_, letters("url"));
  const insideCalc = function_ !== null && eqIgnoreAsciiCase(function_, letters("calc"));
  const insideType = function_ !== null && eqIgnoreAsciiCase(function_, letters("type"));
  // oxfmt lays out a declaration's value the same way with or without line comments before it. Prettier puts the
  // comments and the value into one indented `fill` as separate items.
  const isInScssIf =
    self.context.syntax === Parser.Scss &&
    isInParenGroup &&
    grandparent !== null &&
    isFunc(grandparent) &&
    isSomeAnd(grandparent.value(), bytes => isText(bytes, "if"));
  const count = node.values.withGroups(node.id).length;
  if (self.isOxfmt && isInParenGroup && atRule === null && count > 1) {
    const withGroups = node.values.withGroups(node.id);
    const count2 = Math.min(withGroups.length, count - 1);
    if (allFrom(0, count2, i => isInlineComment(node.at(withGroups[i])))) {
      node.values.withGroups(node.id);
      const withGroups2 = node.values.withGroups(node.id);
      if (!(0 < withGroups2.length && isInlineComment(node.at(withGroups2[withGroups2.length - 1 - 0])))) {
        let previous: u32 | null = null;
        for (const item of node.values.withGroups(node.id)) {
          const it = node.at(item);
          if (it.id === self.commentAfterComma) {
            self.commentAfterComma = 0;
            continue;
          }
          self.valueStack.push(id);
          const id2 = it.id;
          const old = previous;
          previous = it.id as u32 | null;
          self.printValue(statement, id2, old);
          if (self.valueStack.length > 0) self.valueStack.pop();
          if (isInlineComment(it)) sinkHardLine(self.sink);
        }
        return;
      }
    }
  }
  const shape = printerShapeOfCommaGroup(self, statement, node);
  self.sink.startGroup(false);
  if (shape !== Shape.GroupFill) self.sink.startIndent();
  self.sink.startFill();
  let insideScssInterpolationInString: boolean = false;
  let didBreak: boolean = false;
  // oxfmt treats `$a * 2` in SCSS as one expression. Next to other values it's a single item of the `fill`, and
  // it's a nested `fill` itself.
  const hasExpressions = self.isOxfmt && self.context.syntax === Parser.Scss && !insideCalc;
  let isInExpression: boolean = false;
  const [item, count2] = self.commentsAboveItem;
  const commentsPrintedAbove = item === id ? count2 : 0;
  const withGroups = node.values.withGroups(node.id);
  for (let i = commentsPrintedAbove; i < withGroups.length; i++) {
    const iNode = node.at(withGroups[i]);
    const prevNode = i >= 1 && i - 1 >= commentsPrintedAbove ? node.group(i - 1) : null;
    const nextNode = node.group(i + 1);
    if (iNode.id === self.commentAfterComma) {
      self.commentAfterComma = 0;
      continue;
    }
    // `a -1px` is two values.
    let isBeforeOperator: boolean = hasExpressions && !isMathOperator(iNode) && !isComment(iNode);
    if (isBeforeOperator) {
      const at = i + 1;
      const it = node.group(at);
      if (it !== null) {
        isBeforeOperator = isExpressionOperator(it);
        if (isBeforeOperator) {
          isBeforeOperator = hasEmptyRawBefore(it);
          if (!isBeforeOperator) {
            const valueRef = node.group(at + 1);
            isBeforeOperator = !(valueRef !== null && hasEmptyRawBefore(valueRef));
          }
        }
      } else {
        isBeforeOperator = false;
      }
    }
    if (!isInExpression && isBeforeOperator && (prevNode === null || !isExpressionOperator(prevNode))) {
      let last: usize = i;
      for (;;) {
        const at = last + 1;
        const it = node.group(at);
        if (it === null) break;
        if (!isExpressionOperator(it)) break;
        if (!hasEmptyRawBefore(it)) {
          const valueRef = node.group(at + 1);
          if (!!(valueRef !== null && hasEmptyRawBefore(valueRef))) break;
        }
        const valueRef = node.group(last + 2);
        if (!(valueRef !== null && !isMathOperator(valueRef))) break;
        last += 2;
      }
      if (i > 0 || node.group(last + 1) !== null) {
        isInExpression = true;
        self.sink.startGroup(false);
        self.sink.startIndent();
        self.sink.startFill();
      }
    }
    const isAtEndOfLine = isInlineComment(iNode) && nextNode === null;
    if (isAtEndOfLine) {
      self.sink.startLineSuffix();
      self.sink.token(" ");
    }
    // `100${unit}` and `0.${n}` in a JavaScript template literal become one number, or a number with its unit,
    // once the template is evaluated. Prettier prints `100 ${unit}` and `0 ${n}`.
    const valueRef = nextNode !== null && isAtWordPlaceholder(nextNode) && iNode.isNumberRightBefore(nextNode) ? nextNode : null;
    const numberBeforePlaceholder = valueRef !== null ? iNode.numberSourceText() : null;
    self.indexInCommaGroup = i;
    if (numberBeforePlaceholder !== null) {
      self.sink.text(numberBeforePlaceholder);
    } else {
      self.valueStack.push(id);
      self.printValue(statement, iNode.id, prevNode !== null ? prevNode.id : null);
      if (self.valueStack.length > 0) self.valueStack.pop();
    }
    if (isInExpression && !isBeforeOperator && (!isMathOperator(iNode) || nextNode === null)) {
      isInExpression = false;
      self.sink.endFill();
      self.sink.endIndent();
      self.sink.endGroup();
    }
    if (isAtEndOfLine) {
      self.sink.endLineSuffix();
      continue;
    }
    if (insideUrl) {
      if ((nextNode !== null && isAddition(nextNode)) || isAddition(iNode)) self.sink.token(" ");
      continue;
    }
    // The wildcard in `@forward .. as a-*`.
    if (statement.insideAtRule([letters("forward")])) {
      const iNodeWord = word(iNode);
      if (iNodeWord !== null && iNodeWord.length !== 0 && prevNode !== null && isTheWord(prevNode, letters("as"))) {
        // Prettier assumes that another node follows and throws if there's none.
        if (nextNode === null) self.fail(new SyntaxError(Message.UnreadableAtRule, statement.scope.node.start >>> 0));
        if (nextNode !== null && isMultiplication(nextNode)) continue;
      }
    }
    // Tailwind's `@utility a-*`.
    if (statement.insideAtRule([letters("utility")]) && word(iNode) !== null && nextNode !== null && isMultiplication(nextNode)) continue;
    if (nextNode === null) {
      // `(b a\ )`, which Prettier prints as `(b a\)`. At the end of the whole value, the declaration's
      // printer handles this.
      if (isInParenGroup && endsWithEscapedWhitespace(iNode) && iNode.hasMoreAfter()) self.sink.token(" ");
      continue;
    }
    if (isCustomProperty && hasNoWhitespaceBefore(nextNode)) continue;
    // `if(condition: value; else: value)`
    if (isInScssIf && isTheWord(nextNode, letters(";"))) continue;
    if (numberBeforePlaceholder !== null || (word(iNode) !== null && isAtWordPlaceholder(nextNode) && endsWhereStarts(iNode, nextNode)))
      continue;
    // `"#{my-fn("_")}"`
    const value = iNode.value();
    if (value !== null && iNode.kind() === ValueKind.String) {
      const opening = lastIndexOf(value, letters("#{"));
      const closing = immutableLastIndexOfChar(value, ch("}"));
      if (opening !== null && closing !== null) insideScssInterpolationInString = opening > closing;
      else if (opening !== null && closing === null) insideScssInterpolationInString = true;
      else if (opening === null && closing !== null) insideScssInterpolationInString = false;
    }
    if (insideScssInterpolationInString) continue;
    if (isColon(iNode) || isColon(nextNode)) continue;
    // `@@var`, `@var[ @notVarNested ][notVar]` in Less.
    if (iNode.kind() === ValueKind.AtWord) {
      const value = iNode.value();
      if (value !== null && (value.length === 0 || endsWithText(value, "["))) continue;
    }
    const nextNodeWord = word(nextNode);
    if (nextNodeWord !== null && startsWithText(nextNodeWord, "]")) continue;
    // oxfmt prints `[ a ]` as `[a]`, Prettier as `[ a]`.
    if (self.isOxfmt) {
      const iNodeWord = word(iNode);
      if (iNodeWord !== null && endsWithText(iNodeWord, "[")) continue;
    }
    // `~"escaped"` in Less.
    const bytes = iNode.value();
    if (bytes !== null && isText(bytes, "~")) continue;
    if (self.context.syntax === Parser.Less) {
      if (isTheWord(nextNode, letters("["))) continue;
      const iNodeWord = word(iNode);
      if (iNodeWord !== null && endsWithText(iNodeWord, "[") && isWordOrAtWord(nextNode)) continue;
    }
    const kind = nextNode.kind();
    let isNextWord: boolean;
    switch (kind) {
      case ValueKind.Word:
      case ValueKind.Number:
      case ValueKind.String:
      case ValueKind.Func:
      case ValueKind.AtWord:
        isNextWord = true;
        break;
      default:
        isNextWord = false;
    }
    // The first space after `\31` ends the escape, so `\31 x` is one word and `\31  x` is two. Prettier can
    // break the line there, which splits that word in two. The parser reads `\31` as the unit of a number
    // without digits.
    if (iNode.kind() === ValueKind.Number && isNextWord && iNode.whitespaceAfter() > 0) {
      const text = iNode.numberSourceText();
      if (text !== null && endsWithHexEscape(text)) {
        const whitespaceAfter = iNode.whitespaceAfter();
        self.sink.token(whitespaceAfter === 1 ? " " : "  ");
        continue;
      }
    }
    const iNodeBytes = iNode.value();
    const iValue = iNodeBytes !== null && iNodeBytes.length !== 0 ? iNodeBytes : null;
    if (iNode.kind() !== ValueKind.String && iValue !== null && containsChar(iValue, ch("\\")) && !isComment(nextNode)) {
      // Prettier prints nothing between the two: `Font\ Awesome` becomes `Font\Awesome`, and `a\b c` becomes
      // one word.
      if (nextNode.node().before === Before.Spaces) {
        const ends = endsWithEscapedWhitespace(iNode);
        if (ends && isNextWord && iNode.whitespaceAfter() > 1) {
          self.sink.token("  ");
        } else if (ends) {
          self.sink.token(" ");
        } else if (!ends && isNextWord && iNode.whitespaceAfter() > 1 && iValue !== null && endsWithHexEscape(iValue)) {
          // `\e9  x`
          self.sink.token("  ");
        } else if (!ends && isNextWord) {
          self.sink.token(" ");
        }
      }
      continue;
    }
    // An escaped `/`.
    const it = prevNode !== null ? prevNode.value() : null;
    if (it !== null && it.length !== 0 && indexOfCharUsize(it, ch("\\")) === it.length - 1 && isDivision(iNode)) continue;
    const bytes2 = iNode.value();
    if (bytes2 !== null && isText(bytes2, "\\")) continue;
    // `isPostcssSimpleVarNode`: `$$(style)Color`
    let func = isFunc(iNode);
    if (func) {
      // `--#{$var}`
      const bytes = iNode.value();
      func = bytes !== null && isText(bytes, "$$");
    }
    if (func && word(nextNode) !== null && nextNode.node().before !== Before.Spaces) continue;
    // `#{variable}`
    if (
      isTheWord(iNode, letters("#")) ||
      isTheWord(iNode, letters("{")) ||
      isTheWord(nextNode, letters("}")) ||
      (isTheWord(nextNode, letters("{")) && hasEmptyRawBefore(nextNode)) ||
      (isTheWord(iNode, letters("}")) && hasEmptyRawBefore(nextNode))
    )
      continue;
    const bytes3 = iNode.value();
    if (bytes3 !== null && isText(bytes3, "--") && isTheWord(nextNode, letters("#"))) continue;
    const isMath = isMathOperator(iNode);
    const isNextMath = isMathOperator(nextNode);
    // Next to an interpolation, the spaces around an operator stay as they are.
    if (((isMath && isTheWord(nextNode, letters("#"))) || (isNextMath && isTheWord(iNode, letters("}")))) && hasEmptyRawBefore(nextNode))
      continue;
    // `type(<number>+)`
    if (isAddition(nextNode) && insideType && hasEmptyRawBefore(nextNode)) continue;
    // `-fb-url(/abs/path/)`
    if (prevNode === null && isDivision(iNode)) continue;
    // oxfmt keeps the whitespace around every operator in `calc()` as written, and can break the line after an
    // operator that's followed by whitespace.
    if (self.isOxfmt && insideCalc && (isMath || isNextMath)) {
      const emptyRawBefore = hasEmptyRawBefore(nextNode);
      if (!emptyRawBefore) {
        if (!emptyRawBefore && isNextMath) self.sink.token(" ");
        else self.sink.fillSeparator(Separator.Line);
      }
      continue;
    }
    // In `calc()`, the spaces around `+` and `-` stay as they are.
    if (
      insideCalc &&
      (isAddition(iNode) || isAddition(nextNode) || isSubtraction(iNode) || isSubtraction(nextNode)) &&
      hasEmptyRawBefore(nextNode)
    )
      continue;
    // A unary minus before a function.
    if (self.context.syntax === Parser.Scss && isMath && isSubtraction(iNode) && isFunc(nextNode) && !endsWhereStarts(iNode, nextNode)) {
      // oxfmt treats it like any other operator, so the line can break after it.
      if (self.isOxfmt) self.sink.fillSeparator(Separator.Line);
      else self.sink.token(" ");
      continue;
    }
    const nextNextNode = node.group(i + 2);
    // oxfmt leaves `50%/var(--a)` alone.
    if (self.isOxfmt && self.context.syntax !== Parser.Scss) {
      const before = iNode as ValueRef | null;
      if (isDivision(nextNode) && hasEmptyRawBefore(nextNode) && (nextNextNode === null || hasEmptyRawBefore(nextNextNode))) {
        let found: boolean = false;
        for (const item of [before, nextNextNode] as const) {
          if (item === null) continue;
          if (item.kind() === ValueKind.AtWord) {
            found = true;
            break;
          }
        }
        if (!found) continue;
      }
      const after = nextNode as ValueRef | null;
      if (isDivision(iNode) && hasEmptyRawBefore(iNode) && (after === null || hasEmptyRawBefore(after))) {
        let found: boolean = false;
        for (const item of [prevNode, after] as const) {
          if (item === null) continue;
          if (item.kind() === ValueKind.AtWord) {
            found = true;
            break;
          }
        }
        if (!found) continue;
      }
    }
    // `color(red l(+ 20%))`
    const isColorAdjuster =
      (isAddition(iNode) || isSubtraction(iNode)) &&
      i === 0 &&
      (nextNode.kind() === ValueKind.Number || (nextNode.kind() === ValueKind.Word && nextNode.node().isHex)) &&
      grandparent !== null &&
      isColorAdjusterFunc(grandparent) &&
      !hasEmptyRawBefore(nextNode);
    const requireSpaceBeforeOperator =
      (nextNextNode !== null && (isFunc(nextNextNode) || isWordOrAtWord(nextNextNode))) || isFunc(iNode) || isWordOrAtWord(iNode);
    const requireSpaceAfterOperator =
      isFunc(nextNode) || isWordOrAtWord(nextNode) || (prevNode !== null && (isFunc(prevNode) || isWordOrAtWord(prevNode)));
    // `/`, `+`, `-`
    if (
      !(isMultiplication(nextNode) || isMultiplication(iNode)) &&
      !insideCalc &&
      !isColorAdjuster &&
      ((isDivision(nextNode) && !requireSpaceBeforeOperator) ||
        (isDivision(iNode) && !requireSpaceAfterOperator) ||
        (isAddition(nextNode) && !requireSpaceBeforeOperator) ||
        (isAddition(iNode) && !requireSpaceAfterOperator) ||
        isSubtraction(nextNode) ||
        isSubtraction(iNode)) &&
      (hasEmptyRawBefore(nextNode) || (isMath && (prevNode === null || isMathOperator(prevNode))))
    )
      continue;
    // `-(`
    const syntax = self.context.syntax;
    if ((syntax === Parser.Scss || syntax === Parser.Less) && isMath && isSubtraction(iNode)) {
      const groupOpen = parenGroupOpen(nextNode);
      if (groupOpen !== null && endsWhereStarts(iNode, groupOpen)) continue;
    }
    if (isInlineComment(iNode)) {
      self.sink.fillSeparator(isInParenGroup ? Separator.DedentedHardLine : Separator.HardLine);
      continue;
    }
    // The keywords of `@if`, `@each`, `@for`.
    if (
      isControlDirective &&
      (isOneOfTheWords(nextNode, PRINT_COMMA_SEPARATED_VALUE_GROUP_TABLE) ||
        isOneOfTheWords(nextNode, PRINT_COMMA_SEPARATED_VALUE_GROUP_TABLE_2) ||
        isOneOfTheWords(nextNode, PRINT_COMMA_SEPARATED_VA_AND_ETC) ||
        isTheWord(iNode, letters("in")) ||
        isOneOfTheWords(iNode, PRINT_COMMA_SEPARATED_VA_FROM_ETC))
    ) {
      self.sink.token(" ");
      continue;
    }
    if (atRule !== null && eqIgnoreAsciiCase(atRule.name, letters("namespace"))) {
      self.sink.token(" ");
      continue;
    }
    if (isGridValue) {
      // oxfmt checks for a line break between the two nodes, not between their starts.
      const line = self.isOxfmt ? lineOfClosingParenthesis(iNode) : null;
      if (
        iNode.node().hasSource() &&
        nextNode.node().hasSource() &&
        (line ?? iNode.node().loc.getStartLine()) !== nextNode.node().loc.getStartLine()
      ) {
        self.sink.fillSeparator(Separator.HardLine);
        didBreak = true;
      } else {
        self.sink.token(" ");
      }
      continue;
    }
    // `font: 12px/1.5 a`
    if (
      declarationProp !== null &&
      (isText(cowDeref_U8s(declarationProp), "font") || startsWithText(cowDeref_U8s(declarationProp), "--"))
    ) {
      if (isDivision(nextNode) && hasEmptyRawBefore(nextNode) && isPossibleFontSize(iNode)) continue;
      if (isDivision(iNode) && hasEmptyRawBefore(iNode) && isPossibleFontSize(prevNode)) continue;
    }
    // oxfmt puts no space before a `;` here either.
    if (self.isOxfmt) {
      const bytes = nextNode.value();
      if (bytes !== null && isText(bytes, ";")) continue;
    }
    // oxfmt treats `-600px` after whitespace as one word, and the line can break before it.
    if (
      self.isOxfmt &&
      self.context.syntax === Parser.Css &&
      !insideCalc &&
      (isAddition(nextNode) || isSubtraction(nextNode)) &&
      !hasEmptyRawBefore(nextNode) &&
      nextNextNode !== null &&
      hasEmptyRawBefore(nextNextNode)
    ) {
      self.sink.fillSeparator(Separator.Line);
      continue;
    }
    if (isNextMath) {
      self.sink.token(" ");
      continue;
    }
    // `function(returns-list($list)...)`
    const nextNodeBytes = nextNode.value();
    if (nextNodeBytes !== null && isText(nextNodeBytes, "...")) continue;
    if (isAtWordPlaceholder(iNode) && isAtWordPlaceholder(nextNode) && endsWhereStarts(iNode, nextNode)) continue;
    if (isAtWordPlaceholder(iNode)) {
      const groupOpen = parenGroupOpen(nextNode);
      if (groupOpen !== null && endsWhereStarts(iNode, groupOpen)) {
        self.sink.fillSeparator(Separator.SoftLine);
        continue;
      }
    }
    const bytes4 = iNode.value();
    if (bytes4 !== null && isText(bytes4, "with") && parenGroupOpen(nextNode) !== null) {
      self.sink.nestFill();
      self.sink.token(" ");
      continue;
    }
    // `--a#{(1) + 2}`
    const bytes5 = iNode.value();
    if (bytes5 !== null && endsWithText(bytes5, "#")) {
      const bytes = nextNode.value();
      if (bytes !== null && isText(bytes, "{")) {
        const kind = nextNode.kind();
        if (kind === ValueKind.Func && parenGroupOpen(nextNode.at(nextNode.node().group)) !== null) continue;
        if (kind !== ValueKind.Func) self.fail(new SyntaxError(Message.UnreadableValue, statement.scope.node.start >>> 0));
      }
    }
    // It's printed as a line suffix, which includes the space before it.
    if (isInlineComment(nextNode) && nextNextNode === null) continue;
    // The value lines up with the block comments before it.
    if (atRule === null && isComment(iNode) && !iNode.node().inline) {
      const withGroups = node.values.withGroups(node.id);
      const count = Math.min(withGroups.length, i);
      if (allFrom(0, count, i2 => isComment(node.at(withGroups[i2])))) {
        self.sink.fillSeparator(Separator.DedentedLine);
        // Prettier assumes it's a function and throws.
        continue;
      }
    }
    self.sink.fillSeparator(Separator.Line);
  }
  if (hasInlineComment) self.sink.breakParent();
  if (didBreak) self.sink.startFillWithHardLine();
  if (shape === Shape.GroupIndent) self.sink.endFillAsArray();
  else self.sink.endFill();
  if (shape !== Shape.GroupFill) self.sink.endIndent();
  self.sink.endGroup();
}

/** `printTrailingComma`: true if the source has a comma after the last item in the parentheses of `node`. */
function printerHasCommaBeforeClosingParenthesis(self: Pinned<Printer>, node: ValueRef): boolean {
  const withGroups = node.values.withGroups(node.id);
  const start =
    0 < withGroups.length
      ? node
          .at(withGroups[withGroups.length - 1 - 0])
          .node()
          .loc.getStartOffset()
      : null;
  const result = node.node();
  const end = result.close !== 0 ? node.at(result.close).node().loc.getStartOffset() : null;
  if (!(start !== null && end !== null)) return false;
  return endsWithText(
    trimJsWhitespaceEnd(start <= end && end <= self.context.originalText.length ? cut(self.context.originalText, start, end) : NOTHING),
    ",",
  );
}

/**
 * Prints the comments before the key of `item`, a key-value pair in `list`, the way oxfmt does: as siblings of the
 * pair rather than part of it, each on its own line if the pair takes more than one line. Returns true if it
 * opened a group for that, which the caller must close after the pair.
 */
function printerPrintCommentsAbovePair(self: Pinned<Printer>, statement: Statement, list: u32, valueRef: ValueRef): boolean {
  let holds: boolean = !self.isOxfmt || valueRef.kind() !== ValueKind.CommaGroup;
  if (!holds) {
    const node = valueRef.group(0);
    holds = !(node !== null && isComment(node));
  }
  if (holds || self.enclosingAtRule(statement) !== null) return false;
  const all = valueRef.values.withGroups(valueRef.id);
  let count = 0;
  for (const item of all) {
    if (!isComment(valueRef.at(item))) break;
    count++;
  }
  if (count === 0) return false;
  const node = valueRef.group(count + 1);
  if (!(node !== null && isColon(node))) return false;
  self.sink.startGroup(false);
  const withGroups = valueRef.values.withGroups(valueRef.id);
  const count2 = Math.min(withGroups.length, count);
  for (let i = 0; i < count2; i++) {
    const comment = valueRef.at(withGroups[i]);
    if (comment.id === self.commentAfterComma) {
      self.commentAfterComma = 0;
      continue;
    }
    self.valueStack.push(list);
    self.printChildValue(statement, valueRef.id, comment.id);
    if (self.valueStack.length > 0) self.valueStack.pop();
    if (isInlineComment(comment)) sinkHardLine(self.sink);
    else self.sink.line();
  }
  self.commentsAboveItem = [valueRef.id, count];
  return true;
}

/**
 * oxfmt keeps a `//` comment on the same line as the comma before it. Prettier makes it the first node of `next`,
 * the item after the comma, on its own line. Returns true if the comment was printed.
 */
function printerPrintCommentAfterComma(self: Pinned<Printer>, statement: Statement, next: ValueRef | null): boolean {
  if (!self.isOxfmt) return false;
  const valueRef =
    next !== null ? (next.kind() === ValueKind.CommaGroup && next.values.withGroups(next.id).length > 1 ? next : null) : null;
  const comment = valueRef !== null ? valueRef.group(0) : null;
  if (!(comment !== null && isInlineComment(comment))) return false;
  const end = comment.node().loc.getStartOffset();
  const isOnLineOfComma = end !== null && !hasNewlineBackwards(self.context.originalText, end);
  if (!isOnLineOfComma) return false;
  self.sink.startLineSuffix();
  self.sink.token(" ");
  self.printValue(statement, comment.id, null);
  self.sink.endLineSuffix();
  self.sink.breakParent();
  self.commentAfterComma = comment.id;
  return true;
}

/** `isSCSSMapItemNode` for `node`, whose ancestors are in `this.valueStack`. */
function printerIsScssMapItem(self: Pinned<Printer>, statement: Statement, node: ValueRef): boolean {
  if (self.context.syntax !== Parser.Scss) return false;
  if (node.values.withGroups(node.id).length === 0) return false;
  // `$key: (value)` isn't a list.
  if (parenGroupOpen(node) !== null) {
    const withGroups = node.values.withGroups(node.id);
    if (node.values.withGroups(node.id).length === 1) {
      const group = node.group(0);
      if (group !== null && group.kind() !== ValueKind.CommaGroup) return false;
    }
  }
  const parent = printerValueAncestor(self, statement, 0);
  if (parent !== null && isFunc(parent) && isSomeAnd(parent.value(), bytes => isText(bytes, "if"))) return false;
  const grandparent = printerValueAncestor(self, statement, 1);
  let isInPair: boolean;
  if (grandparent !== null) {
    if (self.isOxfmt) {
      let kind = grandparent.kind() === ValueKind.ParenGroup;
      if (kind) {
        const first = grandparent.group(0);
        if (first !== null) {
          const withGroups = first.values.withGroups(first.id);
          let count = 0;
          for (const withGroup of withGroups) {
            if (!isComment(first.at(withGroup))) break;
            count++;
          }
          kind = first.kind() === ValueKind.CommaGroup && isSomeAnd(first.group(count + 1), valueRef => isColon(valueRef));
        } else {
          kind = false;
        }
      }
      isInPair = kind;
    } else {
      isInPair = isKeyValuePairInParenGroup(grandparent);
    }
  } else {
    isInPair = false;
  }
  let holds: boolean;
  if (self.isOxfmt) {
    // oxfmt still recognizes a map when a comment comes before its first key.
    let kind = node.kind() === ValueKind.ParenGroup;
    if (kind) {
      const first = node.group(0);
      if (first !== null) {
        const withGroups = first.values.withGroups(first.id);
        let count = 0;
        for (const withGroup of withGroups) {
          if (!isComment(first.at(withGroup))) break;
          count++;
        }
        kind = first.kind() === ValueKind.CommaGroup && isSomeAnd(first.group(count + 1), valueRef => isColon(valueRef));
      } else {
        kind = false;
      }
    }
    holds = kind;
  } else {
    holds = isKeyValuePairInParenGroup(node);
  }
  if (!holds && !isInPair) return false;
  // `$map: (key: value, other-key: other-value)`
  const cssAncestor = statement.cssAncestor(Kind.Decl);
  if (cssAncestor !== null && startsWithText(cowDeref_U8s(cssAncestor.prop), "$")) return true;
  // `$map: (key: (value other-value other-other-value))`
  if (isInPair) return !(parent !== null && parent.values.withGroups(parent.id).some(x => isMathOperator(parent.at(x))));
  // `func((key: value, other-key: other-value))`
  return grandparent !== null && isFunc(grandparent);
}

/** `shouldBreakList` for `node`, whose ancestors are in `this.valueStack`. */
function printerShouldBreakList(self: Pinned<Printer>, statement: Statement, node: ValueRef): boolean {
  if (!(isListWithCommaGroup(node.values, node.id, self.isOxfmt) && printerIsTopLevelOfValue(self, statement))) return false;
  const kind = statement.scope.node.kind;
  return kind === Kind.Decl
    ? !startsWithText(cowDeref_U8s(statement.scope.node.prop), "--")
    : kind === Kind.AtRule && statement.scope.node.variable;
}

/** True if the node being printed is `root.group.group` of a value. */
function printerIsTopLevelOfValue(self: Pinned<Printer>, statement: Statement): boolean {
  if (self.valueStack.length === 2) {
    const root = self.valueStack.room[0];
    const value = self.valueStack.room[1];
    if (statement.values.node(root).kind === ValueKind.Root && statement.values.node(value).kind === ValueKind.Value) return true;
  }
  return false;
}

export function printerPrintParenthesizedValueGroup(self: Pinned<Printer>, statement: Statement, id: u32): void {
  const node = new ValueRef(statement.values, id);
  const open = node.node().open;
  const close = node.node().close;
  const parent = printerValueAncestor(self, statement, 0);
  const count = node.values.withGroups(node.id).length;
  const isCustomProperty = statement.isCustomProperty();
  const isUrl = parent !== null && isFunc(parent) && isSomeAnd(parent.value(), bytes => eqIgnoreAsciiCase(bytes, letters("url")));
  if (isUrl) {
    let holds = count === 1;
    if (!holds) {
      const first = node.group(0);
      if (first !== null) {
        holds = first.kind() === ValueKind.CommaGroup;
        if (holds) {
          const node = first.group(0);
          const bytes = node !== null ? word(node) : null;
          holds = bytes !== null && startsWithText(bytes, "data:");
        }
      } else {
        holds = false;
      }
    }
    if (holds) {
      let x: string;
      if (open === 0) {
        x = "";
      } else {
        const bytes = statement.values.value(open);
        if (bytes !== null && isText(bytes, "(")) x = "(";
        else x = ")";
      }
      self.sink.token(x);
      const withGroups = node.values.withGroups(node.id);
      for (let index = 0; index < withGroups.length; index++) {
        const child = node.at(withGroups[index]);
        if (index > 0) self.sink.token(",");
        self.printChildValue(statement, id, child.id);
      }
      let x2: string;
      if (close === 0) {
        x2 = "";
      } else {
        const bytes = statement.values.value(close);
        if (bytes !== null && isText(bytes, "(")) x2 = "(";
        else x2 = ")";
      }
      self.sink.token(x2);
      return;
    }
  }
  if (open === 0) {
    const forceHardLine = printerShouldBreakList(self, statement, node);
    // `shouldPrecededBySoftline`
    const isPrecededBySoftline = printerIsTopLevelOfValue(self, statement) && statement.scope.node.kind === Kind.Decl;
    self.sink.startIndent();
    if (forceHardLine) {
      sinkHardLine(self.sink);
    } else {
      self.sink.startGroup(false);
      if (isPrecededBySoftline) sinkSoftLine(self.sink);
      self.sink.startFill();
    }
    let isAfterComment: boolean = false;
    const withGroups = node.values.withGroups(node.id);
    for (let index = 0; index < withGroups.length; index++) {
      const child = node.at(withGroups[index]);
      if (index > 0) {
        if (forceHardLine) {
          sinkHardLine(self.sink);
        } else if (!forceHardLine && isAfterComment) {
          self.sink.fillSeparator(Separator.HardLine);
        } else if (!(!forceHardLine && !isAfterComment && isCustomProperty && hasNoWhitespaceBefore(child))) {
          self.sink.fillSeparator(Separator.Line);
        }
      }
      self.printChildValue(statement, id, child.id);
      if (index + 1 < count) {
        // Otherwise the backslash would escape the `,`.
        if (endsWithEscapedWhitespace(child)) self.sink.token(" ");
        self.sink.token(",");
        isAfterComment = printerPrintCommentAfterComma(self, statement, node.group(index + 1));
      }
    }
    if (!forceHardLine) {
      self.sink.endFill();
      self.sink.endGroup();
    }
    self.sink.endIndent();
    return;
  }
  const isVar = parent !== null && isFunc(parent) && isSomeAnd(parent.value(), bytes => eqIgnoreAsciiCase(bytes, letters("var")));
  const isScssMapItem = printerIsScssMapItem(self, statement, node);
  // The caller printing the enclosing comma group recorded this node's index. Searching for it instead would be
  // quadratic in a group with many parenthesized members.
  const hint = self.indexInCommaGroup;
  let indexInParent: [ValueRef, usize] | null;
  if (parent !== null && parent.kind() === ValueKind.CommaGroup) {
    const group = parent.group(hint);
    const x = group !== null && group.id === id;
    let x2: usize | null;
    if (x) {
      x2 = hint;
    } else {
      const withGroups = parent.values.withGroups(parent.id);
      x2 = positionFrom(0, withGroups.length, i => parent.at(withGroups[i]).id === id);
    }
    indexInParent = x2 !== null ? [parent, x2] : null;
  } else {
    indexInParent = null;
  }
  // `isKeyInValuePairNode`
  let isKey: boolean;
  if (indexInParent !== null) {
    const parent = indexInParent[0];
    isKey = isKeyValuePair(parent) && isSomeAnd(parent.group(indexInParent[1] + 1), valueRef => isColon(valueRef));
  } else {
    isKey = false;
  }
  // `isConfigurationNode`: `@use "a" with (..)`
  let isConfiguration: boolean = close !== 0 && node.values.withGroups(node.id).every(x => node.at(x).kind() === ValueKind.CommaGroup);
  if (isConfiguration) {
    if (indexInParent !== null) {
      const [parent, index] = indexInParent;
      isConfiguration =
        parent.kind() === ValueKind.CommaGroup &&
        isSomeAnd(index >= 1 ? parent.group(index - 1) : null, valueRef => isTheWord(valueRef, letters("with")));
    } else {
      isConfiguration = false;
    }
  }
  // oxfmt only puts each item on its own line, and adds a trailing comma, for a map or a list with several items.
  // `($a + $b,)` isn't the same as `($a + $b)`. It's a one-item list, so it keeps its comma.
  let isOneValue: boolean = self.isOxfmt && count === 1;
  if (isOneValue) {
    const group = node.group(0);
    isOneValue = !(group !== null && isKeyValuePair(group));
  }
  const isScssMapItem2 = isScssMapItem && !isOneValue;
  const isListOfOne =
    isOneValue &&
    self.context.syntax === Parser.Scss &&
    !(parent !== null && isFunc(parent)) &&
    printerHasCommaBeforeClosingParenthesis(self, node);
  const shouldBreak = isConfiguration || (isScssMapItem2 && !isKey);
  const shouldDedent = isConfiguration || isKey;
  if (shouldDedent) self.sink.startDedent();
  self.sink.startGroup(shouldBreak);
  let x: string;
  if (open === 0) {
    x = "";
  } else {
    const bytes = statement.values.value(open);
    if (bytes !== null && isText(bytes, "(")) x = "(";
    else x = ")";
  }
  self.sink.token(x);
  self.sink.startIndent();
  sinkSoftLine(self.sink);
  const withGroups = node.values.withGroups(node.id);
  for (let index = 0; index < withGroups.length; index++) {
    const child = node.at(withGroups[index]);
    const isLast = index + 1 === count;
    // Prettier turns `f(a,b)` into `f(⏎a,⏎b⏎)`.
    if (index > 0 && !(isCustomProperty && hasNoWhitespaceBefore(child))) self.sink.line();
    // In oxfmt the comments before a key don't affect how the pair is laid out.
    const isInGroupWithComments = printerPrintCommentsAbovePair(self, statement, id, child);
    const [item, count2] = self.commentsAboveItem;
    const key = item === child.id ? count2 : 0;
    // A key-value pair whose value is in parentheses is already indented.
    const holds = child.kind() === ValueKind.CommaGroup && isSomeAnd(child.group(key + 1), valueRef => isColon(valueRef));
    const holds2 = holds && isSomeAnd(child.group(key), group => group.kind() !== ValueKind.ParenGroup);
    const holds3 = holds2 && isSomeAnd(child.group(key + 2), valueRef => valueRef.kind() === ValueKind.ParenGroup);
    const isDedented = holds3 && printerShapeOfCommaGroup(self, statement, child) === Shape.GroupIndentFill;
    if (isDedented) {
      self.sink.startGroup(false);
      self.sink.startDedent();
    }
    self.printChildValue(statement, id, child.id);
    // `(a\ )`, which Prettier prints as `(a\)`. A single word isn't in a comma group, which would otherwise
    // print the space.
    if (endsWithEscapedWhitespace(child)) self.sink.token(" ");
    self.commentsAboveItem = [0, 0];
    if (isDedented) {
      self.sink.endIndent();
      self.sink.endGroup();
    }
    if (isInGroupWithComments) self.sink.endGroup();
    if (!isLast) {
      self.sink.token(",");
      printerPrintCommentAfterComma(self, statement, node.group(index + 1));
    } else {
      const isOnlyComments =
        isComment(child) || (child.kind() === ValueKind.CommaGroup && child.values.withGroups(child.id).every(x => isComment(child.at(x))));
      if (isListOfOne || (isVar && printerHasCommaBeforeClosingParenthesis(self, node))) self.sink.token(",");
      else if (!isOnlyComments && self.trailingComma && isScssMapItem2) self.sink.ifBreak(",");
    }
    // oxfmt does this no matter what kind of node the item ends with.
    if (!isLast && child.kind() === ValueKind.CommaGroup) {
      const withGroups = child.values.withGroups(child.id);
      const childWithGroups = child.values.withGroups(child.id);
      if (0 < childWithGroups.length) {
        const last = child.at(childWithGroups[childWithGroups.length - 1 - 0]);
        const x = self.isOxfmt ? endOfClosingParenthesis(last) : null;
        let end: u32 | null;
        if (x !== null) {
          end = x;
        } else {
          const endOffset = last.node().loc.getEndOffset();
          end = endOffset !== null && last.node().hasSource() ? endOffset : null;
        }
        if (end !== null) {
          // This can read text past the end of the declaration.
          self.isMemoizable = false;
          if (isNextLineEmpty(self.context.originalText, end)) sinkHardLine(self.sink);
        }
      }
    }
  }
  self.sink.endIndent();
  sinkSoftLine(self.sink);
  self.sink.lineSuffixBoundary();
  let x2: string;
  if (close === 0) {
    x2 = "";
  } else {
    const bytes = statement.values.value(close);
    if (bytes !== null && isText(bytes, "(")) x2 = "(";
    else x2 = ")";
  }
  self.sink.token(x2);
  self.sink.endGroup();
  if (shouldDedent) self.sink.endIndent();
}
