"use on demand";
"use among threads";
import { Buf, concat, oneByte, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isAsciiDigit, startsWithText } from "../../../rust/bytes.ts";
import { Formatter, eqIgnoreAsciiCase, numberFract, numberIsFinite } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { parseIsize, u128OfFloat } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters } from "dough";
import { jsStringToNumber } from "../../bun-core/fmt.ts";
import { indexOf, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { KeyKindTag, Prop } from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../ast/expr.ts";
import { type List, slice } from "../ast/index.ts";
import { TypeNode } from "../ast/ty.ts";
import { numberToString } from "../utils/text.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import { BinOp, ExprTag, PropKind } from "../../sema/hir.ts";

/**
 * `Codegen.printString` and `print_string_literal`: prints a string literal with the value `value`, quoted with
 * `quote`. oxlint's fixes use `'` (`fixer.codegen()`), or `"` where they use `oxc_codegen`'s default options.
 */
export function printString(out: Pinned<Buf>, value: Bytes, quote: u8): void {
  out.push(quote);
  let rest = value;
  while (rest.length > 0) {
    const byte = rest[0];
    const after = cut(rest, 1);
    let escaped: Bytes;
    let len: usize;
    matched: {
      switch (byte) {
        case 0:
          if (after.length >= 1 && after[0] >= ch("0") && after[0] <= ch("9")) {
            escaped = letters("\\x00");
            len = 1;
            break matched;
          }
          escaped = letters("\\0");
          len = 1;
          break matched;
        case 7:
          escaped = letters("\\x07");
          len = 1;
          break matched;
        case 8:
          escaped = letters("\\b");
          len = 1;
          break matched;
        case 11:
          escaped = letters("\\v");
          len = 1;
          break matched;
        case 12:
          escaped = letters("\\f");
          len = 1;
          break matched;
        case 10:
          escaped = letters("\\n");
          len = 1;
          break matched;
        case 13:
          escaped = letters("\\r");
          len = 1;
          break matched;
        case 27:
          escaped = letters("\\x1B");
          len = 1;
          break matched;
        case ch("\\"):
          escaped = letters("\\\\");
          len = 1;
          break matched;
        case ch("'"):
          if (quote === ch("'")) {
            escaped = letters("\\'");
            len = 1;
            break matched;
          }
          break;
        case ch('"'):
          if (quote === ch('"')) {
            escaped = letters('\\"');
            len = 1;
            break matched;
          }
          break;
        case ch("<"):
          if (after.length >= 1 && after[0] === ch("/")) {
            const tag = cut(after, 1);
            if (6 <= tag.length && eqIgnoreAsciiCase(cut(tag, 0, 6), letters("script"))) {
              escaped = letters("<\\/");
              len = 2;
              break matched;
            }
          }
          break;
        case 226:
          if (after.length >= 2 && after[0] === 128 && after[1] === 168) {
            escaped = letters("\\u2028");
            len = 3;
            break matched;
          }
          if (after.length >= 2 && after[0] === 128 && after[1] === 169) {
            escaped = letters("\\u2029");
            len = 3;
            break matched;
          }
          break;
        case 194:
          if (after.length >= 1 && after[0] === 160) {
            escaped = letters("\\xA0");
            len = 2;
            break matched;
          }
          break;
        case 237:
          if (after.length >= 2 && after[0] >= 160 && after[0] <= 191 && after[1] >= 128 && after[1] <= 191) {
            const second = after[0];
            const third = after[1];
            // A lone surrogate.
            const unit = 53248 | ((second & 63) << 6) | (third & 63);
            const how = Formatter.with(1761607712, 4, null);
            out.addText(`\\u${how.number(unit.toString(16), "0x")}`);
            escaped = NOTHING;
            len = 3;
            break matched;
          }
          break;
      }
      escaped = oneByte(byte);
      len = 1;
    }
    out.add(escaped);
    rest = len <= rest.length ? cut(rest, len) : NOTHING;
  }
  out.push(quote);
}

/** `Codegen.printNonNegativeFloat`: prints the shortest representation of `n`. */
function printNumber(out: Pinned<Buf>, n: number): void {
  const text = pinned(numberToString(n));
  const text2 = text.bytes();
  if (!numberIsFinite(+n) || (n < 1000 && numberFract(+n) === 0)) {
    out.add(text2);
    return;
  }
  const rest = stripPrefix(text2, "0");
  let best: Pinned<Buf> = Buf.of(rest !== null && startsWithText(rest, ".") ? rest : text2);
  const at = indexOf(best.bytes(), letters("e+"));
  if (at !== null) best.remove(at + 1);
  let isHex: boolean = false;
  if (numberFract(+n) === 0) {
    const hex = pinned(Buf.ofText(`0x${u128OfFloat(n).hex()}`));
    isHex = hex.length < best.length;
    best = hex.length < best.length ? hex : best;
  } else if (startsWithText(best.bytes(), ".0")) {
    // `.0005` becomes `5e-4`.
    let count = 0;
    for (let i = 1; i < best.length; i++) {
      if (best.room[i] !== ch("0")) break;
      count++;
    }
    const from = 1 + count;
    const digits = from <= best.length ? cut(best.room, from, best.length) : NOTHING;
    if (digits.length !== 0) {
      const exponent = String(digits.length + count);
      const candidate = pinned(concat(digits, letters("e-"), bytesNear(exponent)));
      best = candidate.length < best.length ? candidate : best;
    }
  }
  let count = 0;
  for (let i = best.length - 1; i >= 0; i--) {
    if (best.room[i] !== ch("0")) break;
    count++;
  }
  if (!isHex && count > 0 && count < best.length) {
    const to = best.length - count;
    const digits = to <= best.length ? cut(best.room, 0, to) : NOTHING;
    const candidate = pinned(concat(digits, letters("e"), bytesNear(String(count))));
    best = candidate.length < best.length ? candidate : best;
  }
  // `1.2e101` becomes `12e100`.
  const parts = splitOnceChar(best.bytes(), ch("."));
  if (parts !== null) {
    const [integer, rest] = parts;
    const onceChar = splitOnceChar(rest, ch("e"));
    if (onceChar !== null) {
      const [fraction, exponent] = onceChar;
      const exponent2 = isUtf8(exponent) ? parseIsize(latin1(exponent), 10) : null;
      if (exponent2 !== null) {
        const exponent = String(exponent2 - fraction.length);
        const candidate = pinned(concat(integer, fraction, letters("e"), bytesNear(exponent)));
        best = candidate.length < best.length ? candidate : best;
      }
    }
  }
  out.add(best.bytes());
}

/**
 * oxc's `Codegen` with single quotes, which oxlint's fixes use to reprint part of the tree. Strings, numbers, objects
 * and arrays are printed like oxc prints them. Everything else is copied from the source, so it only matches oxc's
 * output if the source is already formatted that way.
 */
export class Codegen implements Value {
  constructor(
    readonly code: Inline<Pinned<Buf>>,
    public indent: usize,
  ) {}

  static default(): Codegen {
    return new Codegen(new Buf(), 0);
  }

  /** `printSoftNewline` and `printIndent` */
  printSoftNewline(this: Pinned<Codegen>): void {
    "use inline";
    this.code.push(10);
    const count = this.indent;
    for (let i = 0; i < count; i++) this.code.push(9);
  }

  getIndent(this: Pinned<Codegen>): void {
    this.indent++;
  }

  dedent(this: Pinned<Codegen>): void {
    this.indent = Math.max(this.indent - 1, 0);
  }

  printExpression(this: Pinned<Codegen>, e: Expr): void {
    this.printExpr(e, false);
  }

  /**
   * `inList` means a comma is a separator here, so `a, b` needs parentheses. The parentheses around `e` in the
   * source aren't printed, except around a function.
   */
  printExpr(this: Pinned<Codegen>, e: Expr, inList: boolean): void {
    const isWrapped = e.tag() === ExprTag.Fn ? e.isParenthesized() : inList && e.binaryOp() === BinOp.Comma;
    if (isWrapped) this.code.push(ch("("));
    const kind = e.kind();
    matched: {
      switch (kind.kind) {
        case ExprKindTag.String: {
          const value = kind.value;
          if (!e.isJsxText()) {
            printString(this.code, value.bytes(), ch("'"));
            break matched;
          }
          break;
        }
        case ExprKindTag.Number: {
          const n = kind.value;
          printNumber(this.code, n);
          break matched;
        }
        case ExprKindTag.BigInt: {
          const digits = kind.value;
          // `digits` is in base 10.
          this.code.add(digits.bytes());
          this.code.push(ch("n"));
          break matched;
        }
        case ExprKindTag.Spread: {
          const argument = kind.value;
          if (e.jsxContainerSpan() === null) {
            this.code.addShort(0x2e2e2en, 3);
            this.printExpr(argument, inList);
            break matched;
          }
          break;
        }
      }
      if (!isSafeToRecurse(init())) {
        this.code.add(e.text());
        break matched;
      }
      switch (kind.kind) {
        case ExprKindTag.Object: {
          const properties = kind.value;
          const properties2 = pinned(new Vec<Prop>(96));
          for (const property of properties.each(Prop)) properties2.push(property);
          this.printObjectExpression(properties2.all());
          break matched;
        }
        case ExprKindTag.Array: {
          const elements = kind.value;
          this.printArrayExpression(elements);
          break matched;
        }
      }
      this.code.add(e.text());
    }
    if (isWrapped) this.code.push(ch(")"));
  }

  /** Prints an object literal with `properties`. */
  printObjectExpression(this: Pinned<Codegen>, properties: Lasting<Prop[]>): void {
    const isMultiLine = properties.length > 1;
    this.indent += bitOf(isMultiLine);
    this.code.push(ch("{"));
    for (let i = 0; i < properties.length; i++) {
      const property = properties[i];
      if (i !== 0) this.code.push(ch(","));
      if (isMultiLine) this.printSoftNewline();
      else this.code.push(ch(" "));
      this.printObjectProperty(property);
    }
    this.indent -= bitOf(isMultiLine);
    const x = properties.length;
    if (x !== 0) {
      if (x === 1) this.code.push(ch(" "));
      else this.printSoftNewline();
    }
    this.code.push(ch("}"));
  }

  printObjectProperty(this: Pinned<Codegen>, property: Prop): void {
    const kind = property.kind();
    const key = property.key();
    const argument = property.value();
    if (kind === PropKind.Spread && argument !== null) {
      this.code.addShort(0x2e2e2en, 3);
      this.printExpr(argument, true);
      return;
    }
    if (kind === PropKind.Init && key !== null && argument !== null) {
      const keyText = slice(property.file, key.innerSpan(property.file));
      let open: Bytes;
      let close: Bytes;
      if (key.isComputed()) {
        open = letters("[");
        close = letters("]: ");
      } else {
        open = NOTHING;
        close = letters(": ");
      }
      this.code.add(open);
      const keyKind = key.kind;
      matched: {
        switch (keyKind.kind) {
          case KeyKindTag.Computed:
            this.printExpr(keyKind.value, true);
            break matched;
          case KeyKindTag.String: {
            const name = keyKind.value;
            if (!startsWithText(keyText, "`")) {
              printString(this.code, name.bytes(), ch("'"));
              break matched;
            }
            break;
          }
          case KeyKindTag.ComputedString: {
            const name = keyKind.value;
            if (!startsWithText(keyText, "`")) {
              printString(this.code, name.bytes(), ch("'"));
              break matched;
            }
            break;
          }
          case KeyKindTag.Number: {
            const name = keyKind.value;
            if (!endsWithText(keyText, "n")) {
              printNumber(this.code, jsStringToNumber(name.bytes()));
              break matched;
            }
            break;
          }
          case KeyKindTag.ComputedNumber: {
            const name = keyKind.value;
            if (!endsWithText(keyText, "n")) {
              printNumber(this.code, jsStringToNumber(name.bytes()));
              break matched;
            }
            break;
          }
        }
        this.code.add(keyText);
      }
      this.code.add(close);
      this.printExpr(argument, true);
      return;
    }
    this.code.add(property.text());
  }

  printArrayExpression(this: Pinned<Codegen>, elements: List<Expr>): void {
    const len = elements.getLen(Expr);
    const isMultiLine = elements.getLen(Expr) > 2;
    this.indent += bitOf(isMultiLine);
    this.code.push(ch("["));
    let count = 0;
    for (const element of elements.each(Expr)) {
      const i = count++;
      if (i !== 0) this.code.push(ch(","));
      if (isMultiLine) this.printSoftNewline();
      else if (i !== 0) this.code.push(ch(" "));
      const isMissing = element.isMissing();
      if (isMissing && i + 1 === len) this.code.push(ch(","));
      else if (!isMissing) this.printExpr(element, true);
    }
    this.indent -= bitOf(isMultiLine);
    if (isMultiLine) this.printSoftNewline();
    this.code.push(ch("]"));
  }
}

/**
 * Like `Codegen.printExpression`, which copies a call from the source. This one prints calls, `new`, member
 * expressions and `a, b` like oxc, so their arguments and indices are reprinted too. The parentheses around `e` aren't
 * printed.
 */
export function printExpression(codegen: Pinned<Codegen>, e: Expr): void {
  printExpressionIn(codegen, e, false);
}

/** True if oxc doesn't parenthesize `e` as a callee or as the object of a member access. */
function isPrimary(e: Expr): boolean {
  switch (e.tag()) {
    case ExprTag.Ident:
    case ExprTag.This:
    case ExprTag.New:
    case ExprTag.Array:
    case ExprTag.Object:
    case ExprTag.Class:
    case ExprTag.Template:
    case ExprTag.TaggedTemplate:
    case ExprTag.ImportCall:
    case ExprTag.Regex:
    case ExprTag.String:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.Null:
    case ExprTag.True:
    case ExprTag.False:
      return true;
    case ExprTag.Dot:
    case ExprTag.Index:
    case ExprTag.Call:
    case ExprTag.NonNull:
      return !e.isChainRoot();
    default:
      return false;
  }
}

/** With `isCalleeOfNew`, a call at the start of `e` is parenthesized. */
function printExpressionIn(codegen: Pinned<Codegen>, e: Expr, isCalleeOfNew: boolean): void {
  if (!isSafeToRecurse(init())) {
    codegen.printExpression(e);
    return;
  }
  // `a, (b, c)` is also printed as `a, b, c`.
  if (e.binaryOp() === BinOp.Comma) {
    const all = e.sequence().all();
    for (let i = 0; i < all.length; i++) {
      const item = all[i];
      if (i !== 0) codegen.code.addShort(0x202cn, 2);
      printExpressionIn(codegen, item, false);
    }
    return;
  }
  // A chain like `a.b(c)[d]` can be arbitrarily long, so collect its links iteratively: `[d]`, `(c)`, `.b`, which
  // leaves `a`.
  const links = pinned(new Vec<Expr>(96));
  let at = e;
  while (at.eq2(e) || !at.isParenthesized() || isPrimary(at)) {
    const kind = at.kind();
    let next: Expr;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.Dot: {
          const obj = kind.obj;
          if (!at.isPrivateMember()) {
            next = obj;
            break matched;
          }
          break;
        }
        case ExprKindTag.Index:
          next = kind.obj;
          break matched;
        case ExprKindTag.Call: {
          const call = kind.value;
          if (call.typeArgs().isEmpty(TypeNode)) {
            next = call.callee();
            break matched;
          }
          break;
        }
      }
      break;
    }
    links.push(at);
    at = next;
  }
  // `new (a().b)` is printed as `new (a()).b()`.
  const all = links.all();
  const position = positionFrom(0, all.length, i => all[i].tag() === ExprTag.Call);
  const lastCall = position !== null && isCalleeOfNew ? position : null;
  if (lastCall !== null) codegen.code.push(ch("("));
  const start = codegen.code.length;
  const isInParentheses = !at.eq2(e) && at.isParenthesized() && !isPrimary(at) && at.tag() !== ExprTag.Fn;
  const kind = at.kind();
  if (isInParentheses) {
    codegen.code.push(ch("("));
    printExpressionIn(codegen, at, false);
    codegen.code.push(ch(")"));
  } else {
    if (kind.kind === ExprKindTag.New && kind.value.typeArgs().isEmpty(TypeNode)) {
      const call = kind.value;
      const callee = call.callee();
      const isWrapped = callee.isParenthesized() && !isPrimary(callee) && callee.tag() !== ExprTag.Fn;
      codegen.code.addText(isWrapped ? "new (" : "new ");
      printExpressionIn(codegen, callee, !isWrapped);
      codegen.code.addText(isWrapped ? ")(" : "(");
      printArguments(codegen, call);
    } else {
      codegen.printExpression(at);
    }
  }
  // `1 .a`
  let isInteger: boolean =
    at.tag() === ExprTag.Number &&
    start <= codegen.code.length &&
    cut(codegen.code.room, start, codegen.code.length).every(x => isAsciiDigit(x));
  const exprs = links.all();
  for (let i = exprs.length - 1; i >= 0; i--) {
    const link = exprs[i];
    const isOptional = link.isOptional();
    const kind = link.kind();
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const name = kind.name;
        codegen.code.addText(isOptional ? "?." : isInteger ? " ." : ".");
        codegen.code.add(slice(link.file, name.span()));
        break;
      }
      case ExprKindTag.Index: {
        const index = kind.index;
        codegen.code.addText(isOptional ? "?.[" : "[");
        printExpressionIn(codegen, index, false);
        codegen.code.push(ch("]"));
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        codegen.code.addText(isOptional ? "?.(" : "(");
        printArguments(codegen, call);
        break;
      }
    }
    isInteger = false;
    if (lastCall === i) codegen.code.push(ch(")"));
  }
}

/** Prints the arguments and the `)`. */
function printArguments(codegen: Pinned<Codegen>, call: Call): void {
  let count = 0;
  for (const argument of call.args().each(Expr)) {
    const i = count++;
    if (i !== 0) codegen.code.addShort(0x202cn, 2);
    const kind = argument.kind();
    let argument2: Expr;
    if (kind.kind === ExprKindTag.Spread) {
      const spread = kind.value;
      codegen.code.addShort(0x2e2e2en, 3);
      argument2 = spread;
    } else {
      argument2 = argument;
    }
    const isSequence = argument2.binaryOp() === BinOp.Comma;
    if (isSequence) codegen.code.push(ch("("));
    printExpressionIn(codegen, argument2, false);
    if (isSequence) codegen.code.push(ch(")"));
  }
  codegen.code.push(ch(")"));
}
