"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, failureOf, holdsFor, unreachable } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { toDigit } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimLeft } from "../../../bun-alloc/index.ts";
import { contains, containsChar } from "../../../bun-core/string/immutable.ts";
import { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { runOnRegexNode } from "../../oxlint/regex-pattern.ts";
import type { EscapeSet, Flags, ModifierFlags, Reference } from "../../regex/ast.ts";
import { Handler, Mode, Options, ThrownValidatorSyntaxError, validatePattern } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REG_EXP_BIT } from "../../tables.ts";
import { isGlobalReference } from "../../utils/ast-utils.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

class NoControlRegexCollectorAsHandler extends Handler {
  constructor(readonly it: Pinned<Collector>) {
    super();
  }

  onLiteralEnter(a: u32): void {}

  onLiteralLeave(a: u32, b: u32): void {}

  onRegexpFlags(a: u32, b: u32, c: Flags): void {}

  onPatternEnter(a: u32): void {
    this.it.onPatternEnter(a);
  }

  onPatternLeave(a: u32, b: u32): void {}

  onDisjunctionEnter(a: u32): void {}

  onDisjunctionLeave(a: u32, b: u32): void {}

  onAlternativeEnter(a: u32, b: u32): void {}

  onAlternativeLeave(a: u32, b: u32, c: u32): void {}

  onGroupEnter(a: u32): void {}

  onGroupLeave(a: u32, b: u32): void {}

  onModifiersEnter(a: u32): void {}

  onModifiersLeave(a: u32, b: u32): void {}

  onAddModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onCapturingGroupEnter(a: u32, b: Bytes | null): void {}

  onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void {}

  onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void {}

  onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void {}

  onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void {}

  onEdgeAssertion(a: u32, b: u32, c: boolean): void {}

  onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void {}

  onAnyCharacterSet(a: u32, b: u32): void {}

  onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void {}

  onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void {}

  onCharacter(a: u32, b: u32, c: u32): void {
    this.it.onCharacter(a, b, c);
  }

  onBackreference(a: u32, b: u32, c: Reference): void {}

  onCharacterClassEnter(a: u32, b: boolean, c: boolean): void {}

  onCharacterClassLeave(a: u32, b: u32, c: boolean): void {}

  onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void {}

  onClassIntersection(a: u32, b: u32): void {}

  onClassSubtraction(a: u32, b: u32): void {}

  onClassStringDisjunctionEnter(a: u32): void {}

  onClassStringDisjunctionLeave(a: u32, b: u32): void {}

  onStringAlternativeEnter(a: u32, b: u32): void {}

  onStringAlternativeLeave(a: u32, b: u32, c: u32): void {}
}

class NoControlRegexFinderAsHandler extends Handler {
  constructor(readonly it: Pinned<Finder>) {
    super();
  }

  onLiteralEnter(a: u32): void {}

  onLiteralLeave(a: u32, b: u32): void {}

  onRegexpFlags(a: u32, b: u32, c: Flags): void {}

  onPatternEnter(a: u32): void {
    this.it.onPatternEnter(a);
  }

  onPatternLeave(a: u32, b: u32): void {}

  onDisjunctionEnter(a: u32): void {}

  onDisjunctionLeave(a: u32, b: u32): void {}

  onAlternativeEnter(a: u32, b: u32): void {}

  onAlternativeLeave(a: u32, b: u32, c: u32): void {}

  onGroupEnter(a: u32): void {}

  onGroupLeave(a: u32, b: u32): void {}

  onModifiersEnter(a: u32): void {}

  onModifiersLeave(a: u32, b: u32): void {}

  onAddModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void {}

  onCapturingGroupEnter(a: u32, b: Bytes | null): void {
    this.it.onCapturingGroupEnter(a, b);
  }

  onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void {}

  onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void {}

  onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void {}

  onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void {}

  onEdgeAssertion(a: u32, b: u32, c: boolean): void {}

  onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void {}

  onAnyCharacterSet(a: u32, b: u32): void {}

  onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void {}

  onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void {}

  onCharacter(a: u32, b: u32, c: u32): void {
    this.it.onCharacter(a, b, c);
  }

  onBackreference(a: u32, b: u32, c: Reference): void {}

  onCharacterClassEnter(a: u32, b: boolean, c: boolean): void {}

  onCharacterClassLeave(a: u32, b: u32, c: boolean): void {}

  onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void {}

  onClassIntersection(a: u32, b: u32): void {}

  onClassSubtraction(a: u32, b: u32): void {}

  onClassStringDisjunctionEnter(a: u32): void {}

  onClassStringDisjunctionLeave(a: u32, b: u32): void {}

  onStringAlternativeEnter(a: u32, b: u32): void {}

  onStringAlternativeLeave(a: u32, b: u32, c: u32): void {}
}

/** Disallow control characters in regular expressions. */
export class NoControlRegex implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-control-regex", Kind.Problem).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex, ExprTag.New]).callsNamed(["RegExp"]);
  }

  static new(given: Lasting<Json[]>): NoControlRegex {
    return new NoControlRegex();
  }

  start(file: File): Name | null | undefined {
    return mentionsBit(file, REG_EXP_BIT) ? fileNameOf(file, "RegExp") : null;
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Regex]));
    // `window.RegExp()`
    const bit = mentionsBit(file, REG_EXP_BIT);
    const isOxlint = file.language.isOxlint;
    if (!bit) return on.copy();
    if (bit && isOxlint) return on.withExprs([ExprTag.New]).callsNamed(["RegExp"]);
    return on.withExprs([ExprTag.New]).functionCalls(["RegExp"]);
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoControlRegex, Name | null>>): void {
    if (cx.base.file.language.isOxlint) {
      checkAsOxlint(e, cx);
      return;
    }
    const tag = e.tag();
    if (tag === ExprTag.Regex) {
      const literal = e.asRegex();
      if (literal !== null) {
        noControlRegexCheck(e, literal.pattern(), literal.flags(), cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Call || tag === ExprTag.New) {
      const call = e.asCallLike();
      if (call === null) return;
      if (cx.state !== null) {
        const ident = call.callee().asIdent();
        if (ident === null || cx.state === null ? ident === null && cx.state === null : ident.eq2(cx.state)) {
          const first = call.args().first(Expr);
          if (first !== null) {
            const pattern = first.asString();
            if (pattern !== null && isGlobalReference(call.callee())) {
              const args = call.args().get(1, Expr);
              const flags = args !== null ? args.asString() : null;
              noControlRegexCheck(first, pattern.bytes(), flags !== null ? flags.bytes() : NOTHING, cx);
            }
          }
        }
      }
    }
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected control character(s) in regular expression: {{controlChars}}.");

/** oxlint's messages. */
const CONTROL_CHARACTER: Message = Message.new("unexpected", "Unexpected control character");

const CONTROL_CHARACTERS: Message = Message.new("unexpected", "Unexpected control characters");

class Collector implements Value {
  constructor(
    readonly source: Bytes,
    readonly controlChars: Inline<Pinned<Buf>>,
  ) {}

  onPatternEnter(this: Pinned<Collector>, given: u32): void {
    this.controlChars.length = 0;
  }

  onCharacter(this: Pinned<Collector>, start: u32, given: u32, value: u32): void {
    const sourceText = start <= this.source.length ? cut(this.source, start) : NOTHING;
    if (
      value <= 31 &&
      ((sourceText.length > 0 && sourceText[0] === (value & 255)) || startsWithText(sourceText, "\\x") || startsWithText(sourceText, "\\u"))
    ) {
      this.controlChars.push(value & 255);
    }
  }
}

function noControlRegexCheck(node: Expr, pattern: Bytes, flags: Bytes, cx: Pinned<Cx<NoControlRegex, Name | null>>): void {
  if (!pattern.some(x => x <= 31) && !contains(pattern, letters("\\x")) && !contains(pattern, letters("\\u"))) return;
  const collector: Gc<Ref<Pinned<Collector>>> = new Ref<Pinned<Collector>>(new Collector(pattern, new Buf()));
  // Characters before a syntax error still count.
  failureOf(
    () => validatePattern(pattern, Mode.fromFlags(flags), Options.default(), new NoControlRegexCollectorAsHandler(collector.value)),
    ThrownValidatorSyntaxError,
  );
  if (collector.value.controlChars.length === 0) return;
  let controlChars: string = "";
  for (const c of collector.value.controlChars.bytes()) {
    if (controlChars !== "") controlChars += ", ";
    const how = Formatter.with(1761607712, 2, null);
    controlChars += `\\x${how.number(c.toString(16), "0x")}`;
  }
  cx.report(node, UNEXPECTED).data("controlChars", controlChars).drop();
}

/** oxlint's `ControlCharacterFinder` */
class Finder implements Value {
  constructor(
    /** Each with its start and end in the pattern. */
    readonly controlChars: Inline<Pinned<Vec<[u8, u32, u32]>>>,
    public captureGroups: u32,
  ) {}

  become(this: Pinned<Finder>, other: Finder): void {
    this.controlChars.become(other.controlChars);
    this.captureGroups = other.captureGroups;
  }

  static default(): Finder {
    return new Finder(new Vec<[u8, u32, u32]>(), 0);
  }

  onPatternEnter(this: Pinned<Finder>, given: u32): void {
    this.become(Finder.default());
  }

  onCharacter(this: Pinned<Finder>, start: u32, end: u32, value: u32): void {
    "use inline";
    if (value <= 31) this.controlChars.push([value & 255, start, end]);
  }

  onCapturingGroupEnter(this: Pinned<Finder>, given: u32, given2: Bytes | null): void {
    this.captureGroups = (this.captureGroups + 1) >>> 0;
  }
}

/**
 * oxlint goes by how a character is written in the file. It has to be written as `\x1b` or `\u001b`, also in a string,
 * or the first character after the backslashes has to be the value as a hexadecimal digit, which is true of `\1`
 * without a group and of `\cL`. It labels each of them.
 */
function checkAsOxlint(e: Expr, cx: Pinned<Cx<NoControlRegex, Name | null>>): void {
  const pattern = runOnRegexNode(e);
  if (pattern === null) return;
  const text = pattern.getText();
  if (!containsChar(text, ch("\\")) && !text.some(x => x <= 31)) return;
  const finder: Gc<Ref<Pinned<Finder>>> = new Ref<Pinned<Finder>>(Finder.default());
  const result = failureOf(
    () => validatePattern(text, pattern.mode, Options.default(), new NoControlRegexFinderAsHandler(finder.value)),
    ThrownValidatorSyntaxError,
  );
  if (result instanceof ThrownValidatorSyntaxError) return;
  const groups = finder.value.captureGroups;
  let left = finder.value.controlChars.all();
  let found: [Span, () => string] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const f = (given: [u8, u32, u32]): [Span, () => string] | null => {
      const [value, start, end] = given;
      // `\0`
      const isOctal =
        start < text.length && text[start] === ch("\\") && holdsFor((start + 1) >>> 0, at => at < text.length && isAsciiDigit(text[at]));
      const isNull = isOctal && end === (start + 2) >>> 0 && value === 0 && !(end < text.length && isAsciiDigit(text[end]));
      if (isNull || (groups > 0 && value > 1 && value <= groups)) return null;
      const charSpan = pattern.withSpan(start, end);
      const sourceText = slice(cx.base.file, charSpan);
      const afterBackslashes = trimLeft(sourceText, letters("\\"));
      const isTheDigit = (afterBackslashes.length > 0 ? toDigit(afterBackslashes[0], 16) : null) === value;
      const escape = stripPrefix(sourceText, "\\\\") ?? stripPrefix(sourceText, "\\");
      if (!isTheDigit && !(escape !== null && escape.length > 0 && (escape[0] === 120 || escape[0] === 117))) return null;
      const label = (): string => {
        const len = (charSpan.end - charSpan.start) >>> 0;
        if (!isOctal) {
          const how = Formatter.with(1761607712, 4, null);
          return `'U+${how.number(value.toString(16).toUpperCase(), "0x")}' is a control character.`;
        }
        if (!isOctal) unreachable();
        const digits = len === 3 || len === 4 ? len - 1 : 1;
        const how = Formatter.with(1761607712, digits, null);
        return `'\\${how.number(value.toString(8))}' is a control character. It looks like a backreference, but there is no corresponding capture group.`;
      };
      return [charSpan, label];
    };
    const span: [Span, () => string] | null = f(left2[0]);
    if (span === null) continue;
    found = span;
    break;
  }
  const span: [Span, () => string] | null = found;
  if (span === null) return;
  const [first, label] = span;
  const others = pinned(new Vec<[Span, () => string]>());
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const f = (given: [u8, u32, u32]): [Span, () => string] | null => {
      const [value, start, end] = given;
      const isOctal =
        start < text.length && text[start] === ch("\\") && holdsFor((start + 1) >>> 0, at => at < text.length && isAsciiDigit(text[at]));
      const isNull = isOctal && end === (start + 2) >>> 0 && value === 0 && !(end < text.length && isAsciiDigit(text[end]));
      if (isNull || (groups > 0 && value > 1 && value <= groups)) return null;
      const charSpan = pattern.withSpan(start, end);
      const sourceText = slice(cx.base.file, charSpan);
      const afterBackslashes = trimLeft(sourceText, letters("\\"));
      const isTheDigit = (afterBackslashes.length > 0 ? toDigit(afterBackslashes[0], 16) : null) === value;
      const escape = stripPrefix(sourceText, "\\\\") ?? stripPrefix(sourceText, "\\");
      if (!isTheDigit && !(escape !== null && escape.length > 0 && (escape[0] === 120 || escape[0] === 117))) return null;
      const label = (): string => {
        const len = (charSpan.end - charSpan.start) >>> 0;
        if (!isOctal) {
          const how = Formatter.with(1761607712, 4, null);
          return `'U+${how.number(value.toString(16).toUpperCase(), "0x")}' is a control character.`;
        }
        if (!isOctal) unreachable();
        const digits = len === 3 || len === 4 ? len - 1 : 1;
        const how = Formatter.with(1761607712, digits, null);
        return `'\\${how.number(value.toString(8))}' is a control character. It looks like a backreference, but there is no corresponding capture group.`;
      };
      return [charSpan, label];
    };
    const span: [Span, () => string] | null = f(left2[0]);
    if (span === null) continue;
    others.push(span);
  }
  const message = others.length === 0 ? CONTROL_CHARACTER : CONTROL_CHARACTERS;
  const gone = pinned(
    cx.report(first, message).labelsWith(labels => {
      labels.first_2(label());
      const spans: Lasting<[Span, () => string][]> = others.all();
      for (const [charSpan, label] of spans) labels.push_2(charSpan, label());
    }),
  );
  gone.drop();
}
