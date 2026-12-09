"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isText, kept, lower, startsWith, storeWtf8 } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { floatIn, mappedBytes, parseI32 } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters, popcount64, u64, wrapU64 } from "dough";
import { wtf8ByteSequenceLength } from "../../bun-core/index.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { wtf8FirstCodepoint, wtf8LenUtf16 } from "../../bun-core/string/immutable/wtf8-text.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { NODE_TYPE_ALL, NodeType, nodeTypeName } from "../estree/schema.ts";
import { Regex } from "../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../regex/validator.ts";
import { LintSelectorError, ThrownLintSelectorError } from "./index.ts";
import {
  BoundKind,
  Key,
  Literal,
  type Op,
  OpKind,
  Program,
  Relation,
  Run,
  type Test,
  TestKind,
  copyOp,
  jsTypeNamed,
  typeSetOf,
  typeSetUnion,
  typeSetWhere,
} from "./program.ts";
import { numberToString } from "../utils/text.ts";
import { init, isSafeToRecurse, withAtMost } from "../../model/core/util.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../../threading/thread-pool.ts";

/** PEG.js's descriptions, indexed by `Expected as usize`. Sorted. */
const DESCRIPTIONS: Lasting<string[]> = [
  '" "',
  '"!"',
  '"#"',
  '"\'"',
  '")"',
  '"*"',
  '"+"',
  '","',
  '"."',
  '"/"',
  '":"',
  '":first-child"',
  '":has("',
  '":is("',
  '":last-child"',
  '":matches("',
  '":not("',
  '":nth-child("',
  '":nth-last-child("',
  '"="',
  '">"',
  '"["',
  '"\\""',
  '"\\\\"',
  '"]"',
  '"type("',
  '"~"',
  "[0-9]",
  "[><!]",
  "[><]",
  "[^ )]",
  "[^ [\\],():#!=><~+.]",
  "[^/\\\\[]",
  '[^\\\\"]',
  "[^\\\\']",
  "[^\\]\\\\]",
  "[imsu]",
  "any character",
  "end of input",
];

const DESCRIPTIONS_AT_HAND: Inline<Lasting<string[]>, 39> = DESCRIPTIONS.slice();

/** A terminal of the grammar, ordered by description. */
const enum Expected {
  Space,
  Bang,
  Hash,
  SingleQuote,
  CloseParen,
  Star,
  Plus,
  Comma,
  Dot,
  Slash,
  Colon,
  FirstChild,
  Has,
  Is,
  LastChild,
  Matches,
  Not,
  NthChild,
  NthLastChild,
  Equals,
  Greater,
  OpenBracket,
  DoubleQuote,
  Backslash,
  CloseBracket,
  Type,
  Tilde,
  Digit,
  GreaterLessBang,
  GreaterLess,
  InType,
  InIdentifier,
  InRegex,
  InDoubleQuotes,
  InSingleQuotes,
  InRegexClass,
  Flag,
  Any,
  End,
}

const enum Combinator {
  Child,
  Sibling,
  Adjacent,
  Descendant,
}

/** A position to backtrack to, with the sizes of what had been compiled by then. */
class Mark implements Value {
  constructor(
    readonly at: usize,
    readonly ops: usize,
    readonly lists: usize,
    readonly keys: usize,
    readonly tests: usize,
    readonly bytes: usize,
  ) {}
}

class Parser implements Value {
  constructor(
    readonly text: Bytes,
    public at: usize,
    /** The furthest position where a terminal failed to match, and which terminals failed there. */
    public maxFailAt: usize,
    public expected: u64,
    /** An error that `esquery` throws from an action, which aborts parsing. */
    public error: LintSelectorError | null,
    readonly program: Inline<Pinned<Program>>,
    /**
     * Limited to the stack size of a thread in Bun's pool. On a larger stack, the rest is left for
     * matching the selector.
     */
    readonly stack: StackCheck,
  ) {}

  /** `peg$fail` */
  fail(this: Pinned<Parser>, expected: Expected): void {
    "use inline";
    if (this.at < this.maxFailAt) return;
    if (this.at > this.maxFailAt) {
      this.maxFailAt = this.at;
      this.expected = 0n;
    }
    this.expected |= wrapU64(1n << u64(expected));
  }

  literal(this: Pinned<Parser>, token: Bytes, expected: Expected): boolean {
    const isNext = this.at <= this.text.length && startsWith(cut(this.text, this.at), token);
    if (isNext) this.at += token.length;
    else this.fail(expected);
    return isNext;
  }

  /** Matches a character that's in `set`, or one that isn't if `isInverted`. */
  class(this: Pinned<Parser>, set: Bytes, isInverted: boolean, expected: Expected): boolean {
    const at = this.at;
    if (at < this.text.length) {
      const first = this.text[at];
      if (containsChar(set, first) !== isInverted) {
        this.at += wtf8ByteSequenceLength(first);
        return true;
      }
    }
    this.fail(expected);
    return false;
  }

  /** `.` */
  any(this: Pinned<Parser>): boolean {
    return this.class(NOTHING, true, Expected.Any);
  }

  digit(this: Pinned<Parser>): boolean {
    return this.class(letters("0123456789"), false, Expected.Digit);
  }

  since(this: Pinned<Parser>, start: usize): Bytes {
    "use inline";
    return start <= this.at && this.at <= this.text.length ? cut(this.text, start, this.at) : NOTHING;
  }

  mark(this: Pinned<Parser>): Mark {
    "use inline";
    return new Mark(
      this.at,
      this.program.ops.length,
      this.program.lists.length,
      this.program.keys.length,
      this.program.tests.length,
      this.program.bytes.length,
    );
  }

  /** Backtracks to `mark`. Always returns `null`. */
  reset<T>(this: Pinned<Parser>, mark: Mark): T | null {
    this.at = mark.at;
    this.program.ops.truncate(mark.ops);
    this.program.lists.truncate(mark.lists);
    this.program.keys.truncate(mark.keys);
    this.program.tests.truncate(mark.tests);
    this.program.bytes.truncate(mark.bytes);
    return null;
  }

  op(this: Pinned<Parser>, op: Op): u32 {
    "use inline";
    this.program.ops.push(copyOp(op));
    return (this.program.ops.length - 1) >>> 0;
  }

  list(this: Pinned<Parser>, ids: Lasting<u32[]>): Run {
    "use inline";
    const start = this.program.lists.length;
    this.program.lists.add(ids);
    return Run.toEndOf(this.program.lists.all(), start);
  }

  attribute(this: Pinned<Parser>, path: Run, test: Test): u32 {
    this.program.tests.push(test);
    return this.op({ kind: OpKind.Attribute, path, test: (this.program.tests.length - 1) >>> 0, first: { kind: BoundKind.No } });
  }

  combine(this: Pinned<Parser>, combinator: Combinator, left: [u32, boolean], right: [u32, boolean]): u32 {
    let op: Op;
    switch (combinator) {
      case Combinator.Child:
        op = { kind: OpKind.Child, first: left[0], second: right[0] };
        break;
      case Combinator.Descendant:
        op = { kind: OpKind.Descendant, first: left[0], second: right[0] };
        break;
      case Combinator.Sibling:
        op = { kind: OpKind.Sibling, left: left[0], right: right[0], leftIsSubject: left[1] };
        break;
      default:
        op = { kind: OpKind.Adjacent, left: left[0], right: right[0], rightIsSubject: right[1] };
        break;
    }
    return this.op(op);
  }

  /** `null` if there's nothing but spaces. */
  start(this: Pinned<Parser>): u32 | null {
    const mark = this.mark();
    this.spaces();
    const selectors = this.selectors(false);
    if (selectors !== null) {
      this.spaces();
      const x = selectors.length === 1 ? selectors.room[0] : this.op({ kind: OpKind.Any, value: this.list(selectors.all()) });
      return x;
    }
    this.reset<true>(mark);
    this.spaces();
    return null;
  }

  /** `_` */
  spaces(this: Pinned<Parser>): void {
    "use inline";
    while (this.literal(letters(" "), Expected.Space)) {}
  }

  identifierName(this: Pinned<Parser>): Bytes | null {
    const start = this.at;
    while (this.class(letters(" [],():#!=><~+."), true, Expected.InIdentifier)) {}
    return this.at > start ? this.since(start) : null;
  }

  binaryOp(this: Pinned<Parser>): Combinator | null {
    const start = this.at;
    const operators: [[Bytes, Expected, Combinator], [Bytes, Expected, Combinator], [Bytes, Expected, Combinator]] = [
      [letters(">"), Expected.Greater, Combinator.Child],
      [letters("~"), Expected.Tilde, Combinator.Sibling],
      [letters("+"), Expected.Plus, Combinator.Adjacent],
    ];
    for (const [token, expected, combinator] of [operators[0], operators[1], operators[2]] as const) {
      this.spaces();
      if (this.literal(token, expected)) {
        this.spaces();
        return combinator;
      }
      this.at = start;
    }
    if (this.literal(letters(" "), Expected.Space)) {
      this.spaces();
      return Combinator.Descendant;
    }
    return null;
  }

  /** `selectors`, `hasSelectors` */
  selectors(this: Pinned<Parser>, isInHas: boolean): Pinned<Vec<u32>> | null {
    const all = pinned(new Vec<u32>(64));
    let x: u32 | null;
    if (isInHas) {
      x = this.hasSelector();
    } else {
      const selector = this.selector();
      x = selector !== null ? selector[0] : null;
    }
    let next: u32 | null = x;
    for (;;) {
      const selector = next;
      next = null;
      if (selector === null) break;
      all.push(selector);
      const mark = this.mark();
      this.spaces();
      if (this.literal(letters(","), Expected.Comma)) {
        this.spaces();
        if (isInHas) {
          next = this.hasSelector();
        } else {
          const selector = this.selector();
          next = selector !== null ? selector[0] : null;
        }
      }
      if (next === null) this.reset<true>(mark);
    }
    return all.length !== 0 ? all : null;
  }

  hasSelector(this: Pinned<Parser>): u32 | null {
    const mark = this.mark();
    const combinator = this.binaryOp();
    const right = this.selector();
    if (right === null) return this.reset<u32>(mark);
    if (combinator !== null) {
      const exactNode = this.op({ kind: OpKind.ExactNode });
      return this.combine(combinator, [exactNode, false], right);
    }
    return right[0];
  }

  /** Also returns whether a `!` marks it as the subject. */
  selector(this: Pinned<Parser>): [u32, boolean] | null {
    const sequence = this.sequence();
    if (sequence === null) return null;
    let memo = sequence;
    for (;;) {
      const mark = this.mark();
      const binaryOp = this.binaryOp();
      let right2: [Combinator, [u32, boolean]] | null;
      if (binaryOp !== null) {
        const f = (combinator: Combinator): [Combinator, [u32, boolean]] | null => {
          const sequence = this.sequence();
          if (sequence === null) return null;
          return [combinator, sequence];
        };
        right2 = f(binaryOp);
      } else {
        right2 = null;
      }
      if (right2 === null) {
        this.reset<true>(mark);
        return memo;
      }
      const [combinator, right] = right2;
      memo = [this.combine(combinator, memo, right), false];
    }
  }

  sequence(this: Pinned<Parser>): [u32, boolean] | null {
    const mark = this.mark();
    const isSubject = this.literal(letters("!"), Expected.Bang);
    const atoms = pinned(new Vec<u32>(64));
    for (let atom: u32 | null = this.atom(); atom !== null; atom = this.atom()) atoms.push(atom);
    if (atoms.length === 0) return this.reset<[u32, boolean]>(mark);
    const selector = atoms.length === 1 ? atoms.room[0] : this.op({ kind: OpKind.All, value: this.list(atoms.all()) });
    return [selector, isSubject];
  }

  atom(this: Pinned<Parser>): u32 | null {
    if (!isSafeToRecurse(this.stack)) {
      if (this.error === null) this.error = LintSelectorError.tooDeep();
    }
    if (this.error !== null) return null;
    const group = this.wildcard() ?? this.identifier() ?? this.attr() ?? this.field() ?? this.group(letters(":not("), Expected.Not);
    const group2 =
      group ??
      this.group(letters(":matches("), Expected.Matches) ??
      this.group(letters(":is("), Expected.Is) ??
      this.group(letters(":has("), Expected.Has);
    const x = group2 ?? (this.literal(letters(":first-child"), Expected.FirstChild) ? this.op({ kind: OpKind.NthChild, value: 1 }) : null);
    const x2 = x ?? (this.literal(letters(":last-child"), Expected.LastChild) ? this.op({ kind: OpKind.NthChild, value: -1 }) : null);
    return (
      x2 ??
      this.nth(letters(":nth-child("), Expected.NthChild, 1) ??
      this.nth(letters(":nth-last-child("), Expected.NthLastChild, -1) ??
      this.className()
    );
  }

  wildcard(this: Pinned<Parser>): u32 | null {
    "use inline";
    return this.literal(letters("*"), Expected.Star) ? this.op({ kind: OpKind.Wildcard }) : null;
  }

  identifier(this: Pinned<Parser>): u32 | null {
    const mark = this.mark();
    this.literal(letters("#"), Expected.Hash);
    const name = this.identifierName();
    if (name === null) return this.reset<u32>(mark);
    let nodeType: NodeType | null = null;
    for (const item of NODE_TYPE_ALL) {
      if (eqIgnoreAsciiCase(bytesNear(nodeTypeName(item)), name)) {
        nodeType = item;
        break;
      }
    }
    return this.op({
      kind: OpKind.Identifier,
      nodeType: nodeType ?? 255,
      isExact: nodeType !== null && isText(name, nodeTypeName(nodeType)),
    });
  }

  attr(this: Pinned<Parser>): u32 | null {
    const mark = this.mark();
    if (!this.literal(letters("["), Expected.OpenBracket)) return null;
    this.spaces();
    const value = this.attrValue();
    if (value === null) return this.reset<u32>(mark);
    this.spaces();
    if (this.literal(letters("]"), Expected.CloseBracket)) return value;
    return this.reset<u32>(mark);
  }

  /** `[><!]? "=" / [><]` */
  attrOps(this: Pinned<Parser>): Bytes | null {
    const start = this.at;
    this.class(letters("><!"), false, Expected.GreaterLessBang);
    if (this.literal(letters("="), Expected.Equals)) return this.since(start);
    this.at = start;
    return this.class(letters("><"), false, Expected.GreaterLess) ? this.since(start) : null;
  }

  /** `"!"? "="`. Returns true if there's a `!`. */
  attrEqOps(this: Pinned<Parser>): boolean | null {
    "use inline";
    const start = this.at;
    const isNegated = this.literal(letters("!"), Expected.Bang);
    if (!this.literal(letters("="), Expected.Equals)) {
      this.at = start;
      return null;
    }
    return isNegated;
  }

  /** `identifierName ("." identifierName)*`: `attrName`, and `field` after its first `.`. */
  attrName(this: Pinned<Parser>): Run | null {
    const start = this.program.keys.length;
    const first = this.identifierName();
    if (first === null) return null;
    this.program.keys.push(Key.named(first));
    for (;;) {
      const before = this.at;
      const bytes = this.literal(letters("."), Expected.Dot) ? this.identifierName() : undefined;
      const next = bytes !== undefined ? bytes : null;
      if (next !== null) {
        this.program.keys.push(Key.named(next));
      } else {
        this.at = before;
        return Run.toEndOf(this.program.keys.all(), start);
      }
    }
  }

  attrValue(this: Pinned<Parser>): u32 | null {
    const mark = this.mark();
    const path = this.attrName();
    if (path === null) return null;
    this.spaces();
    const isNegated = this.attrEqOps();
    if (isNegated !== null) {
      this.spaces();
      const name = this.typeValue();
      if (name !== null) {
        const jsType = jsTypeNamed(name);
        return this.attribute(path, { kind: TestKind.Type, jsType, isNegated });
      }
      const regex = this.regex();
      if (regex !== null) return this.attribute(path, { kind: TestKind.Regex, regex, isNegated });
    }
    this.reset<true>(mark);
    const path2 = this.attrName();
    if (path2 === null) return null;
    this.spaces();
    const operator = this.attrOps();
    if (operator !== null) {
      this.spaces();
      const literal = this.string() ?? this.number() ?? this.path();
      if (literal !== null) {
        const relation: Relation | null =
          operator.length === 1 && operator[0] === ch("<")
            ? Relation.Less
            : isText(operator, "<=")
              ? Relation.LessOrEqual
              : operator.length === 1 && operator[0] === ch(">")
                ? Relation.Greater
                : isText(operator, ">=")
                  ? Relation.GreaterOrEqual
                  : null;
        const test: Test =
          relation !== null
            ? { kind: TestKind.Compare, literal, relation }
            : { kind: TestKind.Equals, literal, isNegated: isText(operator, "!=") };
        return this.attribute(path2, test);
      }
    }
    this.reset<true>(mark);
    const path3 = this.attrName();
    if (path3 === null) return null;
    return this.attribute(path3, { kind: TestKind.Exists });
  }

  string(this: Pinned<Parser>): Literal | null {
    "use inline";
    const quoted = this.quoted(letters('"'), Expected.DoubleQuote, letters('\\"'), Expected.InDoubleQuotes);
    return quoted ?? this.quoted(letters("'"), Expected.SingleQuote, letters("\\'"), Expected.InSingleQuotes);
  }

  /** The value is `strUnescape` applied to the text between the quotes. */
  quoted(this: Pinned<Parser>, quote: Bytes, open: Expected, special: Bytes, inside: Expected): Literal | null {
    const start = this.at;
    if (!this.literal(quote, open)) return null;
    const value = pinned(new Buf());
    for (;;) {
      const before = this.at;
      if (this.class(special, true, inside)) {
        value.add(this.since(before));
      } else if (this.literal(letters("\\"), Expected.Backslash)) {
        const escaped = this.at;
        if (!this.any()) {
          this.at = before;
          break;
        }
        const other = this.since(escaped);
        if (other.length === 1 && other[0] === ch("b")) {
          value.push(8);
        } else if (other.length === 1 && other[0] === ch("f")) {
          value.push(12);
        } else if (other.length === 1 && other[0] === ch("n")) {
          value.push(10);
        } else if (other.length === 1 && other[0] === ch("r")) {
          value.push(13);
        } else if (other.length === 1 && other[0] === ch("t")) {
          value.push(9);
        } else if (other.length === 1 && other[0] === ch("v")) {
          value.push(11);
        } else if (
          (other.length === 1 && other[0] === 10) ||
          (other.length === 1 && other[0] === 13) ||
          isText(other, "\xe2\x80\xa8") ||
          isText(other, "\xe2\x80\xa9")
        ) {
          // The `.` in `/\\(.)/g` doesn't match a line terminator.
          value.add(this.since(before));
        } else {
          value.add(other);
        }
      } else {
        break;
      }
    }
    if (!this.literal(quote, open)) {
      this.at = start;
      return null;
    }
    return Literal.new(value.bytes(), false);
  }

  /** `([0-9]* ".")? [0-9]+` */
  number(this: Pinned<Parser>): Literal | null {
    const start = this.at;
    while (this.digit()) {}
    if (!this.literal(letters("."), Expected.Dot)) this.at = start;
    const fraction = this.at;
    while (this.digit()) {}
    if (this.at === fraction) {
      this.at = start;
      return null;
    }
    // `parseFloat` of digits with at most one dot.
    const bytes = this.since(start);
    if (!isUtf8(bytes)) return null;
    const value = floatIn(latin1(bytes));
    if (value === null) return null;
    const buffer = pinned(numberToString(value));
    return Literal.new(buffer.bytes(), true);
  }

  path(this: Pinned<Parser>): Literal | null {
    "use inline";
    const identifierName = this.identifierName();
    return identifierName !== null ? Literal.new(kept(identifierName), false) : null;
  }

  /** `type` */
  typeValue(this: Pinned<Parser>): Bytes | null {
    const start = this.at;
    if (!this.literal(letters("type("), Expected.Type)) return null;
    this.spaces();
    const nameStart = this.at;
    while (this.class(letters(" )"), true, Expected.InType)) {}
    const name = this.since(nameStart);
    if (name.length !== 0) {
      this.spaces();
      if (this.literal(letters(")"), Expected.CloseParen)) return name;
    }
    this.at = start;
    return null;
  }

  regex(this: Pinned<Parser>): Pinned<Regex> | null {
    const start = this.at;
    if (!this.literal(letters("/"), Expected.Slash)) return null;
    const patternStart = this.at;
    while (this.reCharacterClass() || this.reEscape() || this.reChars()) {}
    const pattern = this.since(patternStart);
    if (pattern.length === 0 || !this.literal(letters("/"), Expected.Slash)) {
      this.at = start;
      return null;
    }
    const flagsStart = this.at;
    while (this.class(letters("imsu"), false, Expected.Flag)) {}
    const regex = caught((): Pinned<Regex> => Regex.fromBytes(pattern, this.since(flagsStart)), ThrownValidatorSyntaxError);
    if (!(regex instanceof ThrownValidatorSyntaxError)) return regex;
    const error = regex.error;
    if (this.error === null) this.error = LintSelectorError.new(Buf.ofText(error.message));
    return null;
  }

  reCharacterClass(this: Pinned<Parser>): boolean {
    const start = this.at;
    if (!this.literal(letters("["), Expected.OpenBracket)) return false;
    const inside = this.at;
    while (this.class(letters("]\\"), true, Expected.InRegexClass) || this.reEscape()) {}
    if (this.at === inside || !this.literal(letters("]"), Expected.CloseBracket)) {
      this.at = start;
      return false;
    }
    return true;
  }

  reEscape(this: Pinned<Parser>): boolean {
    "use inline";
    const start = this.at;
    if (this.literal(letters("\\"), Expected.Backslash) && this.any()) return true;
    this.at = start;
    return false;
  }

  reChars(this: Pinned<Parser>): boolean {
    "use inline";
    const start = this.at;
    while (this.class(letters("/\\["), true, Expected.InRegex)) {}
    return this.at > start;
  }

  field(this: Pinned<Parser>): u32 | null {
    const mark = this.mark();
    if (!this.literal(letters("."), Expected.Dot)) return null;
    const path = this.attrName();
    if (path !== null) return this.op({ kind: OpKind.Field, value: path });
    return this.reset<u32>(mark);
  }

  /** `negation`, `matches`, `is`, `has` */
  group(this: Pinned<Parser>, open: Bytes, expected: Expected): u32 | null {
    const mark = this.mark();
    if (!this.literal(open, expected)) return null;
    const isHas = expected === Expected.Has;
    this.spaces();
    const selectors = this.selectors(isHas);
    if (selectors === null) return this.reset<u32>(mark);
    this.spaces();
    if (!this.literal(letters(")"), Expected.CloseParen)) return this.reset<u32>(mark);
    const list = this.list(selectors.all());
    return this.op(
      expected === Expected.Not
        ? { kind: OpKind.NotAny, value: list }
        : expected === Expected.Has
          ? { kind: OpKind.Has, selectors: list, isAboutChildren: false }
          : { kind: OpKind.Any, value: list },
    );
  }

  /** `nthChild`, `nthLastChild` */
  nth(this: Pinned<Parser>, open: Bytes, expected: Expected, sign: i32): u32 | null {
    const start = this.at;
    if (!this.literal(open, expected)) return null;
    this.spaces();
    const digitsStart = this.at;
    while (this.digit()) {}
    const digits = this.since(digitsStart);
    if (digits.length !== 0) {
      this.spaces();
      if (this.literal(letters(")"), Expected.CloseParen)) {
        // No list is that long.
        const x = isUtf8(digits) ? parseI32(latin1(digits), 10) : null;
        const index = x ?? 0x7fffffff;
        return this.op({ kind: OpKind.NthChild, value: Math.imul(sign, index) | 0 });
      }
    }
    this.at = start;
    return null;
  }

  /** `class` */
  className(this: Pinned<Parser>): u32 | null {
    const start = this.at;
    if (!this.literal(letters(":"), Expected.Colon)) return null;
    const name = this.identifierName();
    if (name === null) {
      this.at = start;
      return null;
    }
    const named = classNamed(name);
    if (named !== null) {
      const types: Lasting<u64[]> = named[0].slice();
      const excludesNamesOfMetaProperties = named[1];
      return this.op({
        kind: OpKind.Class,
        types: types.slice(),
        excludesNamesOfMetaProperties,
        isFunctionClass: isText(name, "function"),
      });
    }
    const start2 = this.program.bytes.length;
    this.program.bytes.add(name);
    return this.op({ kind: OpKind.UnknownClass, value: Run.toEndOf(this.program.bytes.bytes(), start2) });
  }

  /** ESLint's message for the error that `peg$buildStructuredError` builds. */
  syntaxError(this: Pinned<Parser>): LintSelectorError {
    const message = pinned(new Buf());
    message.addText('Syntax error in selector "');
    message.add(this.text);
    message.addText('" at position ');
    const before = this.maxFailAt <= this.text.length ? cut(this.text, 0, this.maxFailAt) : this.text;
    message.addText(String(wtf8LenUtf16(before)));
    message.addText(": Expected ");
    const count = popcount64(this.expected);
    let count2 = 0;
    for (let i = 0; i < 39; i++) {
      const description = DESCRIPTIONS_AT_HAND[i];
      if ((this.expected & wrapU64(1n << u64(i))) === 0n) continue;
      const i2 = count2++;
      const i3 = i2 >>> 0;
      const separator =
        i3 === 0 ? NOTHING : i3 === 1 && count === 2 ? letters(" or ") : (i3 + 1) >>> 0 === count ? letters(", or ") : letters(", ");
      message.add(separator);
      message.addText(description);
    }
    message.addShort(0x2074756220n, 5);
    const found = wtf8FirstCodepoint(this.maxFailAt <= this.text.length ? cut(this.text, this.maxFailAt) : NOTHING);
    if (found !== null) {
      message.push(ch('"'));
      pushEscaped(message, found);
      message.push(ch('"'));
    } else {
      message.addText("end of input");
    }
    message.addShort(0x2e646e756f6620n, 7);
    return LintSelectorError.new(message);
  }
}

/**
 * The types in one of the classes of ESLint's `matchesSelectorClass`, and whether an `Identifier`
 * in a `MetaProperty` is excluded.
 */
function classNamed(name: Bytes): [Lasting<u64[]>, boolean] | null {
  const suffix = "Declaration" as string;
  const declarations = typeSetWhere(it => nodeTypeName(it).endsWith(suffix));
  const suffix2 = "Expression" as string;
  const typeSet = typeSetWhere(it => nodeTypeName(it).endsWith(suffix2));
  const suffix3 = "Literal" as string;
  const expressions = typeSetUnion(
    typeSetUnion(
      typeSet,
      typeSetWhere(it => nodeTypeName(it).endsWith(suffix3)),
    ),
    typeSetOf([NodeType.Identifier, NodeType.MetaProperty]),
  );
  const buffer = pinned(mappedBytes(name, lower));
  if (isText(buffer.bytes(), "statement")) {
    const suffix = "Statement" as string;
    return [
      typeSetUnion(
        typeSetWhere(it => nodeTypeName(it).endsWith(suffix)),
        declarations,
      ),
      false,
    ];
  }
  if (isText(buffer.bytes(), "declaration")) return [declarations.slice(), false];
  if (isText(buffer.bytes(), "pattern")) {
    const suffix = "Pattern" as string;
    return [
      typeSetUnion(
        typeSetWhere(it => nodeTypeName(it).endsWith(suffix)),
        expressions,
      ),
      true,
    ];
  }
  if (isText(buffer.bytes(), "expression")) return [expressions.slice(), true];
  if (isText(buffer.bytes(), "function")) {
    return [typeSetOf([NodeType.FunctionDeclaration, NodeType.FunctionExpression, NodeType.ArrowFunctionExpression]), false];
  }
  return null;
}

/** `literalEscape` for the first UTF-16 code unit of the character `c`. */
function pushEscaped(out: Pinned<Buf>, c: u32): void {
  switch (c) {
    case 92:
      out.addShort(0x5c5cn, 2);
      return;
    case 34:
      out.addShort(0x225cn, 2);
      return;
    case 0:
      out.addShort(0x305cn, 2);
      return;
    case 9:
      out.addShort(0x745cn, 2);
      return;
    case 10:
      out.addShort(0x6e5cn, 2);
      return;
    case 13:
      out.addShort(0x725cn, 2);
      return;
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 11:
    case 12:
    case 14:
    case 15:
      out.addText(`\\x0${c.toString(16).toUpperCase()}`);
      return;
  }
  if ((c >= 16 && c <= 31) || (c >= 127 && c <= 159)) {
    out.addText(`\\x${c.toString(16).toUpperCase()}`);
    return;
  }
  if (c >= 0x10000) {
    // The lead surrogate, in WTF-8.
    const lead = 55296 + ((c - 0x10000) >>> 10);
    out.pushAll(237, 128 | ((lead >> 6) & 63), 128 | (lead & 63));
    return;
  }
  const c2 = fromU32(c) ?? 65533;
  const room = zeros(4);
  const length = storeWtf8(room, c2);
  out.addText(latin1(room.subarray(0, length)));
}

/** `esquery.parse`, with the errors of ESLint's `tryParseSelector`. The returned `Id` is the whole selector. */
export function parse(source: Bytes): [Pinned<Program>, u32] {
  const parser = pinned(
    new Parser(
      /* text */ source,
      /* at */ 0,
      /* maxFailAt */ 0,
      /* expected */ 0n,
      /* error */ null,
      Program.default(),
      withAtMost(init(), DEFAULT_THREAD_STACK_SIZE),
    ),
  );
  const root = parser.start();
  const error = parser.error;
  if (error !== null) throw new ThrownLintSelectorError(error);
  if (parser.at < source.length) {
    parser.fail(Expected.End);
    throw new ThrownLintSelectorError(parser.syntaxError());
  }
  if (root !== null) return [parser.program.moved(), root];
  throw new ThrownLintSelectorError(LintSelectorError.empty());
}
