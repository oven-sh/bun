"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { pushCodepointWtf8 } from "../../bun-core/string/immutable/unicode.ts";
import { pushCodepointWtf8Joined } from "../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import type { List } from "../ast/index.ts";
import { NodeKind } from "../ast/walk.ts";
import { getInnerExpression } from "./ast-util.ts";
import { isRegexpCallee } from "./regex-flags.ts";
import { Mode } from "../regex/validator.ts";
import { Span } from "../span.ts";
import { CharInfo, parseStringLiteral, parseTemplateToken } from "../utils/char-source.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ExprTag } from "../../sema/hir.ts";

export class Pattern implements Value {
  constructor(
    readonly text: Cow<Bytes, Pinned<Buf>>,
    readonly mode: Mode,
    /** The pattern's span: between the slashes of a literal, or including the quotes of a string. */
    readonly span: Span,
    /**
     * For a string or a template: the source range of each UTF-16 code unit of `text`, relative to the start of
     * `span`, and its byte offset in `text`.
     */
    readonly units: [Pinned<Vec<CharInfo>>, Pinned<Vec<u32>>] | null,
  ) {}

  withMode(value: Mode): Pattern {
    "use inline";
    return new Pattern(this.text, /* mode */ value, this.span, this.units);
  }

  /** The pattern of a regular expression literal, in the mode its flags select. */
  static fromLiteral(literal: Expr): Pattern | null {
    const regex = literal.asRegex();
    if (regex === null) return null;
    const start = (literal.span().start + 1) >>> 0;
    const pattern = regex.pattern();
    return new Pattern(
      /* text */ { kind: CowKind.Borrowed, value: pattern },
      Mode.fromFlags(regex.flags()),
      Span.new(start, (start + (pattern.length >>> 0)) >>> 0),
      /* units */ null,
    );
  }

  /**
   * `Reader.initialize` for a string literal or a template without substitutions. It doesn't decode the string like
   * JavaScript: `"\n"` is an `n`, a line continuation is a line break, `"\01"` is U+0000 and a `1`, and two escapes
   * are never combined into one character.
   */
  static read(literal: Expr, mode: Mode): Pattern | null {
    const raw = literal.text();
    const kind = literal.kind();
    let isString: boolean;
    let cooked: Pinned<Vec<CharInfo>>;
    if (kind.kind === ExprKindTag.String) {
      isString = true;
      cooked = parseStringLiteral(raw);
    } else if (kind.kind === ExprKindTag.Template && kind.value.getExprs().isEmpty(Expr)) {
      isString = false;
      cooked = parseTemplateToken(raw);
    } else {
      return null;
    }
    const units = pinned(roomy<CharInfo>(cooked.length));
    let read: u32 = 1;
    for (const unit of cooked.all()) {
      pushLineContinuations(units, raw, read, unit.start);
      read = unit.end;
      if (
        unit.start <= unit.end &&
        unit.end <= raw.length &&
        unit.end - unit.start === 2 &&
        raw[unit.start] === ch("\\") &&
        (raw[unit.start + 1] === ch("b") ||
          raw[unit.start + 1] === ch("f") ||
          raw[unit.start + 1] === ch("n") ||
          raw[unit.start + 1] === ch("r") ||
          raw[unit.start + 1] === ch("t") ||
          raw[unit.start + 1] === ch("v"))
      ) {
        const letter = raw[unit.start + 1];
        units.push(new CharInfo(letter, unit.start, unit.end));
      } else {
        if (
          unit.start <= unit.end &&
          unit.end <= raw.length &&
          unit.end - unit.start >= 2 &&
          raw[unit.start] === ch("\\") &&
          raw[unit.start + 1] === ch("0")
        ) {
          const digits = cut(raw, unit.start + 2, unit.end);
          if (isString && digits.length !== 0) {
            const afterZero = (unit.start + 2) >>> 0;
            units.push(new CharInfo(0, unit.start, afterZero));
            const count = digits.length;
            for (let i = 0; i < count; i++) {
              const start = afterZero + i;
              units.push(new CharInfo(digits[i], start, (start + 1) >>> 0));
            }
            continue;
          }
        }
        units.push(unit);
      }
    }
    pushLineContinuations(units, raw, read, ((raw.length >>> 0) - 1) >>> 0);
    const text = pinned(new Buf(units.length));
    const offsets = pinned(roomy<u32>(units.length));
    let before: CharInfo | null = null;
    for (const unit of units.all()) {
      // The two surrogates of a character that's written as one character in the source. It takes four bytes in
      // `text`.
      if (before !== null && before.start === unit.start && offsets.length > 0) {
        const lead = offsets.room[offsets.length - 1];
        offsets.push((lead + 2) >>> 0);
        pushCodepointWtf8Joined(text, unit.codeUnit);
      } else {
        offsets.push(text.length >>> 0);
        pushCodepointWtf8(text, unit.codeUnit);
      }
      before = unit;
    }
    return new Pattern({ kind: CowKind.Owned, value: text }, mode, literal.span(), [units, offsets]);
  }

  /** In WTF-8. */
  getText(): Bytes {
    "use inline";
    return cowDeref_U8s(this.text);
  }

  /** The span in the file of the bytes `start..end` of the text, computed like oxc does. */
  withSpan(start: u32, end: u32): Span {
    const units2 = this.units;
    if (units2 === null) return Span.new((this.span.start + start) >>> 0, (this.span.start + end) >>> 0);
    const [units, offsets] = units2;
    const first = partitionPoint(offsets.room, 0, offsets.length, it => it < start);
    const after = partitionPoint(offsets.room, 0, offsets.length, it => it < end);
    const it = first < units.length ? units.room[first] : null;
    let charInfo: CharInfo | null;
    if (first >= 1) {
      const at = first - 1;
      charInfo = at < units.length ? units.room[at] : null;
    } else {
      charInfo = null;
    }
    let start2: u32;
    if (it !== null && charInfo !== null && charInfo.start === it.start) {
      // The low surrogate of a character.
      start2 = (this.span.start + it.end) >>> 0;
    } else {
      if (it !== null) start2 = (this.span.start + it.start) >>> 0;
      else start2 = (this.span.end - 1) >>> 0;
    }
    let last: CharInfo | null;
    if (after >= 1) {
      const at = after - 1;
      last = at < units.length ? units.room[at] : null;
    } else {
      last = null;
    }
    const end2: u32 = last !== null && after > first ? (this.span.start + last.end) >>> 0 : start2;
    return Span.new(start2, end2);
  }
}

/** Adds the line continuations in `from..to`. Nothing else can be between two characters of a string or a template. */
function pushLineContinuations(units: Pinned<Vec<CharInfo>>, raw: Bytes, from: u32, to: u32): void {
  let start: u32 = from;
  while (start < to) {
    const from2 = start + 1;
    const bytes: Bytes = from2 <= raw.length ? cut(raw, from2) : NOTHING;
    let codeUnit: u16;
    let len: u32;
    if (bytes.length >= 2 && bytes[0] === 13 && bytes[1] === 10) {
      codeUnit = 10;
      len = 3;
    } else if (bytes.length >= 1 && bytes[0] === 13) {
      codeUnit = 13;
      len = 2;
    } else if (bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 128 && bytes[2] === 168) {
      codeUnit = 8232;
      len = 4;
    } else if (bytes.length >= 3 && bytes[0] === 226 && bytes[1] === 128 && bytes[2] === 169) {
      codeUnit = 8233;
      len = 4;
    } else {
      codeUnit = 10;
      len = 2;
    }
    units.push(new CharInfo(codeUnit, start, (start + len) >>> 0));
    start = (start + len) >>> 0;
  }
}

/** `FlagsParser::parse`: `null` for invalid flags. */
function modeOfFlags(flags: Bytes): Mode | null {
  const mode = Mode.fromFlags(flags);
  return flags.every(x => containsChar(letters("dgimsuvy"), x)) &&
    !anyFrom(0, flags.length, i => containsChar(cut(flags, 0, i), flags[i])) &&
    !(mode.unicode && mode.unicodeSets)
    ? mode
    : null;
}

/**
 * `runOnRegexNode`: the pattern that oxlint parses for `e`, a regular expression literal or a `RegExp` call with or
 * without `new`. The caller has to check that the pattern is valid.
 */
export function runOnRegexNode(e: Expr): Pattern | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Regex: {
      // A literal passed to `RegExp` is handled with the call, whose flags take precedence.
      let outer = e.parent();
      for (;;) {
        if (outer.kind !== NodeKind.Expr) break;
        const it = outer.value;
        if (!!getInnerExpression(it).eq2(it)) break;
        outer = it.parent();
      }
      if (outer.kind === NodeKind.Expr && isRegexpCall(outer.value)) return null;
      return Pattern.fromLiteral(e);
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (isRegexpCallee(call.callee())) return runOnArguments(call.args());
      break;
    }
    case ExprKindTag.New: {
      const call = kind.value;
      if (isRegexpCallee(call.callee())) return runOnArguments(call.args());
      break;
    }
  }
  return null;
}

function isRegexpCall(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    if (isRegexpCallee(call.callee())) return true;
  }
  if (kind.kind === ExprKindTag.New) {
    const call = kind.value;
    if (isRegexpCallee(call.callee())) return true;
  }
  return false;
}

function runOnArguments(args: List<Expr>): Pattern | null {
  const first = args.first(Expr);
  if (!(first !== null && first.tag() !== ExprTag.Spread)) return null;
  // The flags argument, if it's a static string. Its text includes the quotes.
  const expr = args.get(1, Expr);
  const flags2 = expr !== null ? getInnerExpression(expr) : null;
  let flags: Expr | null;
  if (flags2 !== null) {
    const kind = flags2.kind();
    switch (kind.kind) {
      case ExprKindTag.String:
        flags = flags2;
        break;
      case ExprKindTag.Template: {
        const template = kind.value;
        if (template.getExprs().isEmpty(Expr)) {
          flags = flags2;
          break;
        }
        return null;
      }
      default:
        flags = null;
    }
  } else {
    flags = null;
  }
  const pattern = Pattern.fromLiteral(getInnerExpression(first));
  if (pattern !== null) {
    let pattern2 = pattern;
    // oxlint tries to read a wrapped literal, like `(/a/)` or `/a/ as T`, as a string, which fails.
    if (first.tag() !== ExprTag.Regex || first.isParenthesized()) return null;
    const own = pattern2.mode;
    const text = flags !== null ? flags.text() : null;
    if (text !== null) {
      const new_ = Mode.fromFlags(text);
      if (!(new_.unicode === own.unicode && new_.unicodeSets === own.unicodeSets)) {
        const to = text.length - 1;
        if (!(1 <= to && to <= text.length)) return null;
        const mode = modeOfFlags(cut(text, 1, to));
        if (mode === null) return null;
        pattern2 = pattern2.withMode(mode);
      }
    }
    return pattern2;
  }
  let mode: Mode;
  if (flags !== null) {
    const read = Pattern.read(flags, Mode.default());
    if (read === null) return null;
    const modeOfFlags2 = modeOfFlags(read.getText());
    if (modeOfFlags2 === null) return null;
    mode = modeOfFlags2;
  } else {
    mode = Mode.default();
  }
  return Pattern.read(getInnerExpression(first), mode);
}
