"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isSame,
  kept,
  startsWith,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { Formatter, numberIsInfinite, numberMin, u32OfFloat } from "../../../rust/formatting.ts";
import { fromU32, saturatingAddI32, saturatingAddU32, saturatingMulI32, toDigit } from "../../../rust/integers.ts";
import { at2, at3, lastPositionFrom, with2, with3 } from "../../../rust/lists.ts";
import { type Aim, ToPlace, aim, aimed } from "../../../rust/pointers.ts";
import { isCharBoundary } from "../../../rust/texts.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, letters } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { pushCodepointWtf8 } from "../../bun-core/string/immutable/unicode.ts";
import { isJsLineTerminator } from "../../bun-core/string/immutable/whitespace.ts";
import { isIdentifierPart, isIdentifierStart } from "../../bun-core/string/index.ts";
import { OfBytes2 } from "../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { EscapeSet, Flags, INFINITY, ModifierFlags, type Reference, ReferenceKind } from "./ast.ts";
import { isValidLoneUnicodeProperty, isValidLoneUnicodePropertyOfString, isValidUnicodeProperty } from "./unicode.ts";
import { codePointAt, pushLossy, unitAt, utf16Index } from "./wtf8.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

export abstract class Handler {
  abstract onLiteralEnter(a: u32): void;
  abstract onLiteralLeave(a: u32, b: u32): void;
  abstract onRegexpFlags(a: u32, b: u32, c: Flags): void;
  abstract onPatternEnter(a: u32): void;
  abstract onPatternLeave(a: u32, b: u32): void;
  abstract onDisjunctionEnter(a: u32): void;
  abstract onDisjunctionLeave(a: u32, b: u32): void;
  abstract onAlternativeEnter(a: u32, b: u32): void;
  abstract onAlternativeLeave(a: u32, b: u32, c: u32): void;
  abstract onGroupEnter(a: u32): void;
  abstract onGroupLeave(a: u32, b: u32): void;
  abstract onModifiersEnter(a: u32): void;
  abstract onModifiersLeave(a: u32, b: u32): void;
  abstract onAddModifiers(a: u32, b: u32, c: ModifierFlags): void;
  abstract onRemoveModifiers(a: u32, b: u32, c: ModifierFlags): void;
  abstract onCapturingGroupEnter(a: u32, b: Bytes | null): void;
  abstract onCapturingGroupLeave(a: u32, b: u32, c: Bytes | null): void;
  abstract onQuantifier(a: u32, b: u32, c: u32, d: u32, e: boolean): void;
  abstract onLookaroundAssertionEnter(a: u32, b: boolean, c: boolean): void;
  abstract onLookaroundAssertionLeave(a: u32, b: u32, c: boolean, d: boolean): void;
  abstract onEdgeAssertion(a: u32, b: u32, c: boolean): void;
  abstract onWordBoundaryAssertion(a: u32, b: u32, c: boolean): void;
  abstract onAnyCharacterSet(a: u32, b: u32): void;
  abstract onEscapeCharacterSet(a: u32, b: u32, c: EscapeSet, d: boolean): void;
  abstract onUnicodePropertyCharacterSet(a: u32, b: u32, c: Bytes, d: Bytes | null, e: boolean, f: boolean): void;
  abstract onCharacter(a: u32, b: u32, c: u32): void;
  abstract onBackreference(a: u32, b: u32, c: Reference): void;
  abstract onCharacterClassEnter(a: u32, b: boolean, c: boolean): void;
  abstract onCharacterClassLeave(a: u32, b: u32, c: boolean): void;
  abstract onCharacterClassRange(a: u32, b: u32, c: u32, d: u32): void;
  abstract onClassIntersection(a: u32, b: u32): void;
  abstract onClassSubtraction(a: u32, b: u32): void;
  abstract onClassStringDisjunctionEnter(a: u32): void;
  abstract onClassStringDisjunctionLeave(a: u32, b: u32): void;
  abstract onStringAlternativeEnter(a: u32, b: u32): void;
  abstract onStringAlternativeLeave(a: u32, b: u32, c: u32): void;
}

const OPEN_AT_TABLE: Lasting<Bytes[]> = [letters("?="), letters("?!"), letters("?<="), letters("?<!")];

/** `RegExpValidator`'s and `RegExpParser`'s options. */
export class Options implements Value {
  constructor(
    /** Disables Annex B syntax. */
    readonly strict: boolean,
    /** 5, or 2015 to 2025. */
    readonly ecmaVersion: u32,
  ) {}

  static default(): Options {
    return new Options(false, 2025);
  }

  static getEcmaVersion(ecmaVersion: u32): Options {
    return new Options(false, ecmaVersion);
  }
}

/** The flags that change how a pattern is parsed. */
export class Mode implements Value {
  constructor(
    /** The `u` flag. */
    readonly unicode: boolean,
    /** The `v` flag. */
    readonly unicodeSets: boolean,
  ) {}

  withUnicode(value: boolean): Mode {
    "use inline";
    return new Mode(value, this.unicodeSets);
  }

  withUnicodeSets(value: boolean): Mode {
    "use inline";
    return new Mode(this.unicode, value);
  }

  static default(): Mode {
    return new Mode(false, false);
  }

  /** `{ unicode: flags.includes("u"), unicodeSets: flags.includes("v") }` */
  static fromFlags(flags: Bytes): Mode {
    return new Mode(containsChar(flags, ch("u")), containsChar(flags, ch("v")));
  }
}

/** regexpp's `RegExpSyntaxError`. */
export class SyntaxError implements Value {
  constructor(
    /** `Invalid regular expression: /(/: Unterminated group` */
    public message: string,
    /** `null` if `oxc_regular_expression` accepts what's rejected here. */
    public oxc: Oxc | null,
    public reason: u32,
  ) {}

  become(this: Pinned<SyntaxError>, other: SyntaxError): void {
    this.message = other.message;
    this.oxc = other.oxc;
    this.reason = other.reason;
  }

  /** The message without the regular expression: `Unterminated group`. */
  getReason(this: Pinned<SyntaxError>): string {
    "use inline";
    const { message: text, reason: from } = this;
    const to = text.length;
    return from <= to && isCharBoundary(text, from) && isCharBoundary(text, to) ? text.slice(from, to) : "";
  }

  static unsupported(reason: string): SyntaxError {
    "use inline";
    let message: string = "Invalid regular expression: ";
    const start = message.length >>> 0;
    message += reason;
    return new SyntaxError(message, null, start);
  }

  fmt(this: Pinned<SyntaxError>, f: Formatter): true | null {
    "use inline";
    f.add(this.message);
    return true;
  }
}

/** An `oxc_regular_expression` diagnostic, as of oxlint 1.87. */
export class Oxc implements Value {
  constructor(
    /** Without `Invalid regular expression: `. */
    readonly message: Cow<string, string>,
    readonly help: Cow<string, string>,
    /** The range it marks, as byte offsets into the source. */
    readonly start: u32,
    readonly end: u32,
    /** A second range it marks. */
    readonly also: [u32, u32] | null,
  ) {}

  static new(oxcText: [string, string], start: usize, end: usize): Oxc {
    "use inline";
    return new Oxc(
      /* message */ { kind: CowKind.Borrowed, value: oxcText[0] },
      /* help */ { kind: CowKind.Borrowed, value: oxcText[1] },
      start >>> 0,
      end >>> 0,
      /* also */ null,
    );
  }
}

const CLOSE_IT: string = "Add the missing closing delimiter";

const NOTHING_TO_REPEAT: string = "Quantifiers must follow an expression. To match literally, escape it with `\\`";

const OUT_OF_ORDER: string = "In a character range `[a-z]`, the first character must have a smaller code point than the second";

const ESCAPE_IT: string = "Escape this character with `\\` or remove it";

const PROPERTY: string = "Check the property name spelling or use a valid Unicode property";

const DUPLICATED_NAMES: [string, string] = ["Duplicated capturing group names", "Duplicate names must be in different alternatives"];

const INCOMPLETE: [string, string] = ["Could not parse the entire pattern", "Check for unbalanced brackets or invalid escape sequences"];

const LONE_QUANTIFIER: [string, string] = ["Lone quantifier found, expected with `Atom`", NOTHING_TO_REPEAT];

const INVALID_BRACED_QUANTIFIER: [string, string] = ["Invalid braced quantifier", NOTHING_TO_REPEAT];

const CAPTURING_GROUP: [string, string] = ["Unterminated capturing group", CLOSE_IT];

const IGNORE_GROUP: [string, string] = ["Unterminated ignore group", CLOSE_IT];

const LOOKAROUND: [string, string] = ["Unterminated lookaround assertion", CLOSE_IT];

const CLASS: [string, string] = ["Unterminated character class", CLOSE_IT];

const NESTED_CLASS: [string, string] = ["Unterminated nested class", CLOSE_IT];

const STRING_DISJUNCTION: [string, string] = ["Unterminated class string disjunction", CLOSE_IT];

const PROPERTY_ESCAPE: [string, string] = ["Unterminated unicode property escape", CLOSE_IT];

const GROUP_NAME: [string, string] = ["Unterminated capturing group name", CLOSE_IT];

const EXTENDED_ATOM_ESCAPE: [string, string] = ["Invalid extended atom escape", "Use a valid escape sequence or remove the backslash"];

const INDEXED_REFERENCE: string = "Invalid indexed reference";

const EMPTY_GROUP_SPECIFIER: [string, string] = ["Group specifier is empty", "Provide a name for the capturing group: `(?<name>...)`"];

const NAMED_REFERENCE: string = "Invalid named reference";

const NEGATED_PROPERTY_OF_STRINGS: string =
  "Negated character classes cannot contain properties that match string related unicode properties";

const NEGATED_CLASS_WITH_STRINGS: [string, string] = [
  "Invalid character class with strings unicode property",
  "Properties that match string related unicode properties require the `v` flag",
];

const NEGATED_NESTED_CLASS_WITH_STRINGS: [string, string] = [
  "Invalid class operands inside of character class contents",
  "Negated character classes cannot contain string related unicode properties",
];

const ATOM_RANGE_OUT_OF_ORDER: [string, string] = ["Character class atom range out of order", OUT_OF_ORDER];

const SET_RANGE_OUT_OF_ORDER: [string, string] = ["Character class set range out of order", OUT_OF_ORDER];

const RANGE_TO_DASH: [string, string] = [
  "Character class range out of order",
  "If you meant to use set subtraction `--`, enable the `v` flag",
];

const RANGE_OF_SETS: [string, string] = [
  "Character class range with invalid atom",
  "Character class ranges must use single characters, not character classes or escape sequences like `\\d`",
];

const CLASS_ATOM: [string, string] = ["Invalid class atom", "This character or escape sequence is not valid inside a character class"];

const EMPTY_CLASS_SET_EXPRESSION: [string, string] = [
  "Expected nonempty class set expression",
  "Add characters or properties to the class set expression",
];

const THIRD_AMPERSAND: [string, string] = [
  "Unexpected `&` inside of class intersection",
  "A third `&` is not allowed after `&&`. Did you mean `[a&&[b]]`?",
];

const IN_INTERSECTION: [string, string] = ["Unexpected character inside of class intersection", ESCAPE_IT];

const IN_SUBTRACTION: [string, string] = ["Unexpected character inside of class subtraction", ESCAPE_IT];

const BRACED_OUT_OF_ORDER: [string, string] = [
  "Numbers out of order in braced quantifier",
  "In `{n,m}`, the minimum `n` must be less than or equal to the maximum `m`",
];

const PROPERTY_NAME: [string, string] = ["Invalid unicode property name", PROPERTY];

const PROPERTY_NAME_OR_VALUE: [string, string] = ["Invalid unicode property name and/or value", PROPERTY];

const PROPERTY_OF_STRINGS: string = "Enable `UnicodeSetsMode` to use this property";

const UNICODE_ESCAPE: [string, string] = ["Invalid unicode escape sequence", "Use `\\uXXXX` or `\\u{XXXXX}` format for unicode escapes"];

const SURROGATE_PAIR: [string, string] = [
  "Invalid surrogate pair",
  "A high surrogate (0xD800-0xDBFF) must be followed by a low surrogate (0xDC00-0xDFFF)",
];

const DUPLICATED_MODIFIER: [string, string] = ["Duplicated modifier", "Each modifier can only appear once"];

const MODIFIER_ON_AND_OFF: [string, string] = ["Invalid modifiers", "A modifier cannot be both enabled and disabled"];

const EMPTY_MODIFIERS: [string, string] = ["Empty modifiers", "Use `(?:...)` for non-capturing groups or add modifiers"];

const UNKNOWN_MODIFIERS: [string, string] = ["Unknown modifiers", "Valid modifiers are: i, m, s"];

/** `new RegExpValidator({ ...options, ...handler }).validateLiteral(source)` */
export function validateLiteral(source: Bytes, options: Options, handler: Handler): void {
  const validator = pinned(Validator.new(source, SourceKind.Literal, options, handler));
  let result: true | ThrownRaised;
  try {
    validator.checkSize();
    validator.validateLiteral();
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownRaised)) throw e;
    result = e;
  }
  validator.finish(result);
}

/** `new RegExpValidator({ ...options, ...handler }).validatePattern(source, 0, source.length, mode)` */
export function validatePattern(source: Bytes, mode: Mode, options: Options, handler: Handler): void {
  const validator = pinned(Validator.new(source, SourceKind.Pattern, options, handler));
  let result: true | ThrownRaised;
  try {
    validator.checkSize();
    validator.validatePattern(0, source.length, mode);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownRaised)) throw e;
    result = e;
  }
  validator.finish(result);
}

/** `new RegExpValidator({ ...options, ...handler }).validateFlags(source)` */
export function validateFlags(source: Bytes, options: Options, handler: Handler): void {
  const validator = pinned(Validator.new(source, SourceKind.Flags, options, handler));
  let result: true | ThrownRaised;
  try {
    validator.checkSize();
    validator.validateFlags(0, source.length);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownRaised)) throw e;
    result = e;
  }
  validator.finish(result);
}

const enum SourceKind {
  Flags,
  Literal,
  Pattern,
}

const EOF: i32 = -1;

/**
 * A disjunction being parsed. It's used to tell whether two groups with the same name can both
 * participate in a match: they can't if they're in different alternatives of it.
 */
class Disjunction implements Value {
  constructor(
    /** Number of named groups before it, and before its current alternative. */
    readonly groupsBefore: u32,
    readonly groupsBeforeAlternative: u32,
  ) {}

  withGroupsBeforeAlternative(value: u32): Disjunction {
    "use inline";
    return new Disjunction(this.groupsBefore, value);
  }
}

class GroupName implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
    /** Its range in the source. */
    readonly nameRange: [u32, u32],
  ) {}
}

/** The name in a `\k<name>`, and the range of the whole `\k<name>`. */
class BackreferenceName implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
    readonly referenceRange: [u32, u32],
  ) {}
}

/** Above this many names, lookups use a map. */
const FEW_NAMES: usize = 16;

/** `{ mayContainStrings }` */
class SetResult implements Value {
  constructor(
    readonly mayContainStrings: boolean,
    /** oxc's message if something follows class contents built with `&&` or `--`. */
    readonly afterOperation: [string, string] | null,
  ) {}

  static default(): SetResult {
    return new SetResult(false, null);
  }

  static new(mayContainStrings: boolean): SetResult {
    return new SetResult(mayContainStrings, null);
  }
}

class PropertyResult implements Value {
  constructor(
    /** `null` is `General_Category`. */
    readonly key: [usize, usize] | null,
    readonly value: [usize, usize] | null,
    readonly strings: boolean,
  ) {}
}

/** Which of the `u` and `v` flags the pattern is parsed with. */
const enum Unicode {
  Neither,
  U,
  V,
}

class Validator implements Value {
  constructor(
    public source: Bytes,
    readonly kind: SourceKind,
    readonly options: Options,
    readonly handler: Handler,
    public error: Pinned<SyntaxError> | null,
    public start: usize,
    public end: usize,
    public index: usize,
    public cp: i32,
    public width: usize,
    public unicode: Unicode,
    public nFlag: boolean,
    public lastIntValue: i32,
    public lastNumber: number,
    public lastRange: [number, number],
    readonly lastStrValue: Inline<Pinned<Buf>>,
    public lastAssertionIsQuantifiable: boolean,
    public numCapturingParens: i32,
    /** Outermost first. */
    readonly disjunctions: Inline<Pinned<Vec<Disjunction>>>,
    readonly names: Inline<Pinned<Buf>>,
    readonly groupNames: Inline<Pinned<Vec<GroupName>>>,
    /** The last group with each name, as an index into `groupNames`. Only filled with more than `FEW_NAMES` groups. */
    readonly lastGroupOfName: Inline<Pinned<HashMap<Bytes, u32, typeof OfBytes2>>>,
    readonly backreferenceNames: Inline<Pinned<Vec<BackreferenceName>>>,
  ) {}

  static new(source: Bytes, kind: SourceKind, options: Options, handler: Handler): Validator {
    "use inline";
    return new Validator(
      source,
      kind,
      options,
      handler,
      /* error */ null,
      /* start */ 0,
      /* end */ 0,
      /* index */ 0,
      /* cp */ EOF,
      /* width */ 1,
      Unicode.Neither,
      /* nFlag */ false,
      /* lastIntValue */ 0,
      /* lastNumber */ 0,
      /* lastRange */ [0, floatOf(0x7ff0000000000000n)],
      /* lastStrValue */ new Buf(),
      /* lastAssertionIsQuantifiable */ false,
      /* numCapturingParens */ 0,
      new Vec<Disjunction>(),
      /* names */ new Buf(),
      new Vec<GroupName>(),
      /* lastGroupOfName */ HashMap.default2(OfBytes2),
      new Vec<BackreferenceName>(),
    );
  }

  /** Offsets are `u32`, which limits the size of the source. */
  checkSize(this: Pinned<Validator>): void {
    "use inline";
    if (this.source.length >= 0x7fffffff) {
      this.source = OF_TEXT_TABLE;
      this.raise_2("Regular expression too large");
    }
  }

  finish(this: Pinned<Validator>, result: true | ThrownRaised): void {
    const error = this.error;
    if (!(result instanceof ThrownRaised)) return;
    if (result instanceof ThrownRaised && error !== null) throw new ThrownValidatorSyntaxError(error);
    throw new ThrownValidatorSyntaxError(SyntaxError.unsupported("Unknown error"));
  }

  validateLiteral(this: Pinned<Validator>): void {
    const end = this.source.length;
    this.unicode = Unicode.Neither;
    this.nFlag = false;
    this.reset(0, end);
    this.handler.onLiteralEnter(0);
    if (this.eat(ch("/")) && this.eatRegexpBody() && this.eat(ch("/"))) {
      const flagStart = this.index;
      const mode = Mode.fromFlags(flagStart <= this.source.length ? cut(this.source, flagStart) : NOTHING);
      this.validateFlags(flagStart, end);
      this.validatePattern(1, flagStart - 1, mode);
    } else {
      if (end === 0) {
        this.raise_2("Empty");
        return;
      }
      this.raiseUnexpectedCharacter();
      return;
    }
    this.handler.onLiteralLeave(0, end >>> 0);
  }

  validatePattern(this: Pinned<Validator>, start: usize, end: usize, mode: Mode): void {
    let unicode: boolean = false;
    let unicodeSets: boolean = false;
    if (this.options.ecmaVersion >= 2015) {
      unicode = mode.unicode;
      if (this.options.ecmaVersion >= 2024) unicodeSets = mode.unicodeSets;
    }
    if (unicode && unicodeSets) {
      this.raiseAt_2("Invalid regular expression flags", end + 1, [true, true]);
      return;
    }
    this.unicode = unicodeSets ? Unicode.V : unicode && !unicodeSets ? Unicode.U : Unicode.Neither;
    this.nFlag = (unicode && this.options.ecmaVersion >= 2018) || unicodeSets || (this.options.strict && this.options.ecmaVersion >= 2023);
    this.reset(start, end);
    this.consumePattern();
    if (!this.nFlag && this.options.ecmaVersion >= 2018 && this.groupNames.length !== 0) {
      this.nFlag = true;
      this.rewind(start);
      this.consumePattern();
    }
  }

  validateFlags(this: Pinned<Validator>, start: usize, end: usize): void {
    "use inline";
    const flags = this.parseFlags(start, end);
    this.handler.onRegexpFlags(start >>> 0, end >>> 0, flags);
  }

  unicodeMode(this: Pinned<Validator>): boolean {
    return this.unicode !== Unicode.Neither;
  }

  unicodeSetsMode(this: Pinned<Validator>): boolean {
    return this.unicode === Unicode.V;
  }

  strict(this: Pinned<Validator>): boolean {
    return this.options.strict || this.unicodeMode();
  }

  at(this: Pinned<Validator>, index: usize): [i32, usize] {
    if (index >= this.end) return [EOF, 1];
    let cp: u32;
    let width: usize;
    if (this.unicodeMode()) {
      const codePoint = codePointAt(this.source, index);
      cp = codePoint[0];
      width = codePoint[1];
    } else {
      const unit = unitAt(this.source, index);
      cp = unit[0];
      width = unit[1];
    }
    return [cp | 0, width];
  }

  reset(this: Pinned<Validator>, start: usize, end: usize): void {
    this.start = start;
    this.end = Math.min(end, this.source.length);
    this.rewind(start);
  }

  rewind(this: Pinned<Validator>, index: usize): void {
    "use inline";
    this.index = index;
    const [lhs, lhs2]: [i32, usize] = this.at(index);
    this.cp = lhs;
    this.width = lhs2;
  }

  advance(this: Pinned<Validator>): void {
    "use inline";
    if (this.cp !== EOF) this.rewind(this.index + this.width);
  }

  nextCodePoint(this: Pinned<Validator>): i32 {
    return this.at(this.index + this.width)[0];
  }

  nextCodePoints(this: Pinned<Validator>): [i32, i32, i32] {
    const [cp, w]: [i32, usize] = this.at(this.index + this.width);
    const [cp2, w2]: [i32, usize] = this.at(this.index + this.width + w);
    const cp3 = this.at(this.index + this.width + w + w2)[0];
    return [cp, cp2, cp3];
  }

  is(this: Pinned<Validator>, byte: u8): boolean {
    return this.cp === byte;
  }

  eat(this: Pinned<Validator>, byte: u8): boolean {
    "use inline";
    if (this.is(byte)) {
      this.advance();
      return true;
    }
    return false;
  }

  eat2(this: Pinned<Validator>, a: u8, b: u8): boolean {
    if (this.is(a) && this.nextCodePoint() === b) {
      this.advance();
      this.advance();
      return true;
    }
    return false;
  }

  eat3(this: Pinned<Validator>, a: u8, b: u8, c: u8): boolean {
    if (this.is(a)) {
      const [cp, cp2]: [i32, i32, i32] = this.nextCodePoints();
      if (cp === b && cp2 === c) {
        this.advance();
        this.advance();
        this.advance();
        return true;
      }
    }
    return false;
  }

  /** For an error where oxc's parser also gets stuck at the current position. */
  raise<T>(this: Pinned<Validator>, message: string): T {
    return this.raiseWhereOxcStops<T>(message, this.index);
  }

  /** For an error where oxc's parser also gets stuck at the current position. */
  raise_2(this: Pinned<Validator>, message: string): void {
    this.raiseWhereOxcStops_2(message, this.index);
  }

  /** For an error where oxc's parser gets stuck at `at`. */
  raiseWhereOxcStops<T>(this: Pinned<Validator>, message: string, at: usize): T {
    const oxc = this.oxcStops(at);
    return this.raiseWith<T>(message, oxc);
  }

  /** For an error where oxc's parser gets stuck at `at`. */
  raiseWhereOxcStops_2(this: Pinned<Validator>, message: string, at: usize): void {
    "use inline";
    const oxc = this.oxcStops(at);
    this.raiseWith_2(message, oxc);
  }

  /** For an error where oxc reports `oxcText` for the range from `start` to the current position. */
  raiseAs<T>(this: Pinned<Validator>, message: string, oxcText: [string, string], start: usize): T {
    return this.raiseWith<T>(message, Oxc.new(oxcText, start, this.index));
  }

  raiseWith<T>(this: Pinned<Validator>, message: string, oxc: Oxc | null): T {
    "use inline";
    this.raisedAt(message, this.index, null);
    const error = this.error;
    if (error !== null) error.oxc = oxc;
    throw new ThrownRaised(true);
  }

  raiseWith_2(this: Pinned<Validator>, message: string, oxc: Oxc | null): void {
    "use inline";
    this.raisedAt(message, this.index, null);
    const error = this.error;
    if (error !== null) error.oxc = oxc;
    throw new ThrownRaised(true);
  }

  /**
   * oxc's diagnostic if nothing matches at `at`: whatever is open there isn't closed. The
   * pattern is valid up to `at`.
   */
  oxcStops(this: Pinned<Validator>, at: usize): Oxc | null {
    "use cold";
    const open = pinned(this.openAt(at));
    const innermost = open.length > 0 ? open.room[open.length - 1] : null;
    const isInClass = innermost !== null && isClass(innermost[0]);
    // Without the flags, the only backslash that isn't an escape is one that ends the pattern.
    if (!this.unicodeMode() && at < this.end && at < this.source.length && this.source[at] === ch("\\")) {
      const oxcText = isInClass ? CLASS_ATOM : EXTENDED_ATOM_ESCAPE;
      return Oxc.new(oxcText, at, at + 1);
    }
    if (innermost !== null) {
      const [oxcText, start] = innermost;
      return Oxc.new(oxcText, start, at);
    }
    if (innermost === null && at >= this.end) return null;
    return Oxc.new(INCOMPLETE, at, at);
  }

  /** oxc's diagnostic for `\x` without two digits, with a flag. `backslash` is its start. */
  oxcHasNoEscape(this: Pinned<Validator>, backslash: usize): Oxc | null {
    "use cold";
    const list = pinned(this.openAt(backslash));
    if (list.length > 0) {
      const oxcText = list.room[list.length - 1][0];
      if (isClass(oxcText) && !this.unicodeSetsMode()) return Oxc.new(CLASS_ATOM, backslash, backslash + 1);
    }
    if (list.length > 0) {
      const oxcText = list.room[list.length - 1][0];
      const start = list.room[list.length - 1][1];
      if (isClass(oxcText)) {
        const at = start + 1;
        const negated = bitOf(at < this.source.length && this.source[at] === ch("^"));
        if (backslash === start + 1 + negated) return Oxc.new(EMPTY_CLASS_SET_EXPRESSION, backslash, backslash);
        // oxc has consumed the backslash.
        return this.oxcStops(backslash);
      }
    }
    return this.oxcStops(backslash + 1);
  }

  /**
   * The groups and classes that enclose `at`, outermost first. Each has oxc's message for
   * leaving it unclosed, and its start.
   */
  openAt(this: Pinned<Validator>, at: usize): Vec<[[string, string], usize]> {
    const open = pinned(new Vec<[[string, string], usize]>());
    let i: usize = this.start;
    while (i < at) {
      const isInClass = open.length > 0 && isClass(open.room[open.length - 1][0]);
      const from = i + 1;
      const rest: Bytes = from <= this.end && this.end <= this.source.length ? cut(this.source, from, this.end) : NOTHING;
      const at2 = i;
      if (at2 < this.source.length && this.source[at2] === ch("\\")) {
        i++;
      } else if (at2 < this.source.length && this.source[at2] === ch("[") && !isInClass) {
        open.push([CLASS, i]);
      } else if (at2 < this.source.length && this.source[at2] === ch("[") && this.unicodeSetsMode()) {
        open.push([NESTED_CLASS, i]);
      } else if (at2 < this.source.length && this.source[at2] === ch("]") && isInClass) {
        if (open.length > 0) open.pop();
      } else if (at2 < this.source.length && this.source[at2] === ch("(") && !isInClass) {
        const isLookaround = OPEN_AT_TABLE.some(x => startsWith(rest, x));
        const oxcText = isLookaround
          ? LOOKAROUND
          : !isLookaround && startsWithText(rest, "?") && !startsWithText(rest, "?<")
            ? IGNORE_GROUP
            : CAPTURING_GROUP;
        open.push([oxcText, i]);
      } else if (at2 < this.source.length && this.source[at2] === ch(")") && !isInClass) {
        if (open.length > 0) open.pop();
      }
      i++;
    }
    return open.moved();
  }

  raiseAt(this: Pinned<Validator>, reason: string, index: usize, flags: [boolean, boolean] | null): Flags {
    "use inline";
    this.raisedAt(reason, index, flags);
    throw new ThrownRaised(true);
  }

  raiseAt_2(this: Pinned<Validator>, reason: string, index: usize, flags: [boolean, boolean] | null): void {
    "use inline";
    this.raisedAt(reason, index, flags);
    throw new ThrownRaised(true);
  }

  raisedAt(this: Pinned<Validator>, reason: string, index: usize, flags: [boolean, boolean] | null): void {
    "use cold";
    const [unicode, unicodeSets]: [boolean, boolean] = flags ?? [this.unicode === Unicode.U, this.unicode === Unicode.V];
    let message: string = "Invalid regular expression";
    const kind = this.kind;
    if (kind === SourceKind.Literal && this.source.length !== 0) {
      message += ": ";
      const ref = new Ref<string>(message);
      ref.value = pushLossy(ref.value, this.source);
      message = ref.value;
    } else if (kind === SourceKind.Pattern) {
      message += ": /";
      const ref = new Ref<string>(message);
      ref.value = pushLossy(ref.value, this.source);
      message = ref.value;
      message += utf8Of(ch("/"));
      if (unicode) message += utf8Of(ch("u"));
      if (unicodeSets) message += utf8Of(ch("v"));
    }
    message += ": ";
    const start = message.length >>> 0;
    message += reason;
    // An index can be past the end, e.g. the index of the flags of a pattern that has none.
    const past = Math.max(index - this.source.length, 0);
    (utf16Index(this.source, index) + past) >>> 0;
    const next = new SyntaxError(message, null, start);
    const old = this.error;
    if (old !== null) old.become(next);
    else this.error = next;
  }

  raiseUnexpectedCharacter(this: Pinned<Validator>): void {
    let message: string = "Unexpected character '";
    message = pushChar(message, this.cp);
    message += utf8Of(ch("'"));
    this.raise_2(message);
  }

  /** Call on entering a group or a class. regexpp overflows its stack instead. */
  enter(this: Pinned<Validator>): void {
    "use inline";
    if (!isSafeToRecurse(init())) this.raise_2("Regular expression too large");
  }

  clearGroupSpecifiers(this: Pinned<Validator>): void {
    this.disjunctions.length = 0;
    this.names.length = 0;
    this.groupNames.length = 0;
    this.lastGroupOfName.clear();
    this.backreferenceNames.length = 0;
  }

  tracksBranches(this: Pinned<Validator>): boolean {
    return this.options.ecmaVersion >= 2025;
  }

  enterDisjunction(this: Pinned<Validator>): void {
    if (this.tracksBranches()) {
      const groups = this.groupNames.length;
      this.disjunctions.push(new Disjunction(groups, groups));
    }
  }

  enterAlternative(this: Pinned<Validator>, index: u32): void {
    "use inline";
    if (index !== 0) {
      const last = this.disjunctions.length - 1;
      if (this.disjunctions.length > 0) {
        this.disjunctions.room[last] = this.disjunctions.room[last].withGroupsBeforeAlternative(this.groupNames.length);
      }
    }
  }

  leaveDisjunction(this: Pinned<Validator>): void {
    if (this.disjunctions.length > 0) this.disjunctions.pop();
  }

  withName(this: Pinned<Validator>, start: u32, len: u32): Bytes {
    "use inline";
    const to = (start + len) >>> 0;
    return start <= to && to <= this.names.length ? cut(this.names.room, start, to) : NOTHING;
  }

  /** The last group so far named `name`. */
  lastGroupNamed(this: Pinned<Validator>, name: Bytes): u32 | null {
    if (this.groupNames.length > FEW_NAMES) {
      return this.lastGroupOfName.get(name);
    }
    const all = this.groupNames.all();
    const x = lastPositionFrom(0, all.length, i => {
      const group = all[i];
      return isSame(this.withName(group.start, group.len), name);
    });
    return x !== null ? x >>> 0 : null;
  }

  addGroupName(this: Pinned<Validator>, nameRange: [u32, u32]): void {
    const [start, len]: [u32, u32] = this.internLastStr();
    this.groupNames.push(new GroupName(start, len, nameRange));
    const count = this.groupNames.length;
    if (count <= FEW_NAMES) return;
    const newlyMapped = count === FEW_NAMES + 1 ? 0 : count - 1;
    const all = this.groupNames.all();
    for (let i = newlyMapped; i < all.length; i++) {
      const group = all[i];
      const to = (group.start + group.len) >>> 0;
      const name = group.start <= to && to <= this.names.length ? cut(this.names.room, group.start, to) : null;
      this.lastGroupOfName.insert(kept(name ?? NOTHING), i >>> 0);
    }
  }

  hasInPattern(this: Pinned<Validator>, name: Bytes): boolean {
    return this.lastGroupNamed(name) !== null;
  }

  /**
   * True if a group named `name` can participate in a match together with what's being parsed.
   * If the last one can't, none can: it was accepted, so the earlier ones are in different
   * alternatives than it is, in disjunctions that are still being parsed.
   */
  hasInScope(this: Pinned<Validator>, name: Bytes): boolean {
    "use inline";
    const lastGroupNamed = this.lastGroupNamed(name);
    return lastGroupNamed !== null && this.isInScope(lastGroupNamed);
  }

  /** True if the group can participate in a match together with what's being parsed. */
  isInScope(this: Pinned<Validator>, group: u32): boolean {
    // Only the innermost disjunction that contains the group matters: each one's
    // `groupsBeforeAlternative` is at most the next inner one's `groupsBefore`.
    const inner = partitionPoint(this.disjunctions.room, 0, this.disjunctions.length, it => it.groupsBefore <= group);
    let enclosing: Disjunction | null;
    if (inner >= 1) {
      const at = inner - 1;
      enclosing = at < this.disjunctions.length ? this.disjunctions.room[at] : null;
    } else {
      enclosing = null;
    }
    return !(enclosing !== null && group < enclosing.groupsBeforeAlternative);
  }

  /** oxc marks the first conflicting group named `lastStrValue`, and the one at `nameRange`. */
  oxcHasDuplicate(this: Pinned<Validator>, nameRange: [u32, u32]): Oxc {
    "use cold";
    const all = this.groupNames.all();
    let first: [usize, GroupName] | null = null;
    for (let item = 0; item < all.length; item++) {
      const group = all[item];
      if (isSame(this.withName(group.start, group.len), this.lastStrValue.bytes()) && this.isInScope(item >>> 0)) {
        first = [item, group];
        break;
      }
    }
    const [start, end]: [u32, u32] = first !== null ? first[1].nameRange : nameRange;
    const base = Oxc.new(DUPLICATED_NAMES, start, end);
    return new Oxc(base.message, base.help, base.start, base.end, /* also */ nameRange);
  }

  internLastStr(this: Pinned<Validator>): [u32, u32] {
    "use inline";
    const start = this.names.length >>> 0;
    this.names.add(this.lastStrValue.bytes());
    return [start, this.lastStrValue.length >>> 0];
  }

  eatRegexpBody(this: Pinned<Validator>): boolean {
    const start = this.index;
    let inClass: boolean = false;
    let escaped: boolean = false;
    for (;;) {
      const cp = this.cp;
      if (cp === EOF || isJsLineTerminator(cp >>> 0))
        return this.raise<boolean>(inClass ? "Unterminated character class" : "Unterminated regular expression");
      if (escaped) escaped = false;
      else if (this.is(ch("\\"))) escaped = true;
      else if (this.is(ch("["))) inClass = true;
      else if (this.is(ch("]"))) inClass = false;
      else if ((this.is(ch("/")) && !inClass) || (this.is(ch("*")) && this.index === start)) break;
      this.advance();
    }
    return this.index !== start;
  }

  consumePattern(this: Pinned<Validator>): void {
    const start = this.index >>> 0;
    this.numCapturingParens = this.countCapturingParens();
    this.clearGroupSpecifiers();
    this.handler.onPatternEnter(start);
    this.consumeDisjunction();
    if (this.cp !== EOF) {
      if (this.is(ch(")"))) {
        this.raise_2("Unmatched ')'");
        return;
      }
      if (this.is(ch("\\"))) {
        this.raise_2("\\ at end of pattern");
        return;
      }
      if (this.is(ch("]")) || this.is(ch("}"))) {
        this.raise_2("Lone quantifier brackets");
        return;
      }
      this.raiseUnexpectedCharacter();
      return;
    }
    const end = this.backreferenceNames.length;
    for (let i = 0; i < end; i++) {
      const name = this.backreferenceNames.room[i];
      if (!this.hasInPattern(this.withName(name.start, name.len))) {
        const oxc = this.oxcUnknownGroup(name.referenceRange);
        this.raiseWith_2("Invalid named capture referenced", oxc);
        return;
      }
    }
    this.handler.onPatternLeave(start, this.index >>> 0);
  }

  /** `referenceRange` is the range of a `\k<name>`. */
  oxcUnknownGroup(this: Pinned<Validator>, referenceRange: [u32, u32]): Oxc {
    "use cold";
    const names = pinned(new Vec<Bytes>());
    for (const group of this.groupNames.all()) {
      const name = this.withName(group.start, group.len);
      if (!names.all().some(other => isSame(other, name))) names.push(name);
    }
    const x = names.length === 0;
    let help: Cow<string, string>;
    if (x) {
      help = { kind: CowKind.Borrowed, value: "There are no named capturing groups defined in this pattern" };
    } else {
      let help2: string = "Valid group names are: ";
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const name of names.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(name);
      }
      help2 = pushLossy(help2, buf.bytes());
      help = { kind: CowKind.Owned, value: help2 };
    }
    const base = Oxc.new([NAMED_REFERENCE, ""], referenceRange[0], referenceRange[1]);
    return new Oxc(base.message, help, base.start, base.end, base.also);
  }

  countCapturingParens(this: Pinned<Validator>): i32 {
    const start = this.index;
    let inClass: boolean = false;
    let escaped: boolean = false;
    let count: i32 = 0;
    while (this.cp !== EOF) {
      if (escaped) {
        escaped = false;
      } else if (this.is(ch("\\"))) {
        escaped = true;
      } else if (this.is(ch("["))) {
        inClass = true;
      } else if (this.is(ch("]"))) {
        inClass = false;
      } else if (this.is(ch("(")) && !inClass) {
        const [cp, cp2, cp3]: [i32, i32, i32] = this.nextCodePoints();
        if (cp !== 63 || (cp2 === 60 && cp3 !== 61 && cp3 !== 33)) count = saturatingAddI32(count, 1);
      }
      this.advance();
    }
    this.rewind(start);
    return count;
  }

  consumeDisjunction(this: Pinned<Validator>): void {
    const start = this.index >>> 0;
    let i: u32 = 0;
    this.enter();
    this.enterDisjunction();
    this.handler.onDisjunctionEnter(start);
    for (;;) {
      this.consumeAlternative(i);
      i = (i + 1) >>> 0;
      if (!this.eat(ch("|"))) break;
    }
    const after = this.index;
    if (this.consumeQuantifier(true)) {
      this.nothingToRepeat(after);
      throw new ThrownRaised(true);
    }
    if (this.eat(ch("{"))) {
      this.raiseWhereOxcStops_2("Lone quantifier brackets", after);
      return;
    }
    this.handler.onDisjunctionLeave(start, this.index >>> 0);
    this.leaveDisjunction();
  }

  /** The text from `start` to the current position is a quantifier, with or without a lazy `?`. */
  nothingToRepeat(this: Pinned<Validator>, start: usize): void {
    "use cold";
    const here = this.index;
    // Its end without the `?`, and with it.
    let eagerEnd: usize;
    const x = start < this.end && start < this.source.length && this.source[start] === ch("{");
    let end: usize;
    done: {
      if (x) {
        const i = here - 1;
        if (i < this.end && i < this.source.length && this.source[i] === ch("?")) {
          eagerEnd = here - 1;
          end = here;
          break done;
        }
      }
      if (x) {
        eagerEnd = here;
        end = here + bitOf(here < this.end && here < this.source.length && this.source[here] === ch("?"));
      } else {
        eagerEnd = here;
        end = here;
      }
    }
    const x2 = start < this.end && start < this.source.length && this.source[start] === ch("{") && this.lastRange[1] < this.lastRange[0];
    const oxc = x2
      ? Oxc.new(BRACED_OUT_OF_ORDER, start, eagerEnd)
      : !x2 && this.unicodeMode()
        ? Oxc.new(LONE_QUANTIFIER, start, end)
        : Oxc.new(INVALID_BRACED_QUANTIFIER, start, end);
    this.raisedAt("Nothing to repeat", here, null);
    const error = this.error;
    if (error !== null) error.oxc = oxc;
  }

  consumeAlternative(this: Pinned<Validator>, i: u32): void {
    const start = this.index >>> 0;
    this.enterAlternative(i);
    this.handler.onAlternativeEnter(start, i);
    while (this.cp !== EOF && this.consumeTerm()) {}
    this.handler.onAlternativeLeave(start, this.index >>> 0, i);
  }

  consumeTerm(this: Pinned<Validator>): boolean {
    if (this.strict()) return this.consumeAssertion() || (this.consumeAtom() && this.consumeOptionalQuantifier());
    return (
      (this.consumeAssertion() && (!this.lastAssertionIsQuantifiable || this.consumeOptionalQuantifier())) ||
      (this.consumeExtendedAtom() && this.consumeOptionalQuantifier())
    );
  }

  consumeOptionalQuantifier(this: Pinned<Validator>): boolean {
    "use inline";
    this.consumeQuantifier(false);
    return true;
  }

  consumeAssertion(this: Pinned<Validator>): boolean {
    const start = this.index;
    this.lastAssertionIsQuantifiable = false;
    if (this.eat(ch("^"))) {
      this.handler.onEdgeAssertion(start >>> 0, this.index >>> 0, false);
      return true;
    }
    if (this.eat(ch("$"))) {
      this.handler.onEdgeAssertion(start >>> 0, this.index >>> 0, true);
      return true;
    }
    if (this.eat2(ch("\\"), ch("B"))) {
      this.handler.onWordBoundaryAssertion(start >>> 0, this.index >>> 0, true);
      return true;
    }
    if (this.eat2(ch("\\"), ch("b"))) {
      this.handler.onWordBoundaryAssertion(start >>> 0, this.index >>> 0, false);
      return true;
    }
    if (this.eat2(ch("("), ch("?"))) {
      const behind = this.options.ecmaVersion >= 2018 && this.eat(ch("<"));
      let negate: boolean = false;
      let eat = this.eat(ch("="));
      if (!eat) {
        negate = this.eat(ch("!"));
        eat = negate;
      }
      if (eat) {
        this.handler.onLookaroundAssertionEnter(start >>> 0, behind, negate);
        this.consumeDisjunction();
        if (!this.eat(ch(")"))) return this.raise<boolean>("Unterminated group");
        this.lastAssertionIsQuantifiable = !behind && !this.strict();
        this.handler.onLookaroundAssertionLeave(start >>> 0, this.index >>> 0, behind, negate);
        return true;
      }
      this.rewind(start);
    }
    return false;
  }

  consumeQuantifier(this: Pinned<Validator>, noConsume: boolean): boolean {
    const start = this.index >>> 0;
    let min: number;
    let max: number;
    if (this.eat(ch("*"))) {
      const next = floatOf(0x7ff0000000000000n);
      min = 0;
      max = next;
    } else if (this.eat(ch("+"))) {
      const next = floatOf(0x7ff0000000000000n);
      min = 1;
      max = next;
    } else if (this.eat(ch("?"))) {
      min = 0;
      max = 1;
    } else if (this.eatBracedQuantifier(noConsume)) {
      const [lhs, lhs2] = this.lastRange;
      min = lhs;
      max = lhs2;
    } else {
      return false;
    }
    const greedy = !this.eat(ch("?"));
    if (!noConsume) this.handler.onQuantifier(start, this.index >>> 0, count(min), count(max), greedy);
    return true;
  }

  eatBracedQuantifier(this: Pinned<Validator>, noError: boolean): boolean {
    const start = this.index;
    if (this.eat(ch("{"))) {
      if (this.eatDecimalDigits()) {
        const min = this.lastNumber;
        let max = min;
        if (this.eat(ch(","))) max = this.eatDecimalDigits() ? this.lastNumber : floatOf(0x7ff0000000000000n);
        if (this.eat(ch("}"))) {
          if (!noError && max < min) return this.raiseAs<boolean>("numbers out of order in {} quantifier", BRACED_OUT_OF_ORDER, start);
          this.lastRange = [min, max];
          return true;
        }
      }
      if (!noError && this.strict()) return this.raiseWhereOxcStops<boolean>("Incomplete quantifier", start);
      this.rewind(start);
    }
    return false;
  }

  consumeAtom(this: Pinned<Validator>): boolean {
    "use inline";
    return (
      this.consumePatternCharacter() ||
      this.consumeDot() ||
      this.consumeReverseSolidusAtomEscape() ||
      this.consumeCharacterClass() !== null ||
      this.consumeCapturingGroup() ||
      this.consumeUncapturingGroup()
    );
  }

  consumeDot(this: Pinned<Validator>): boolean {
    if (this.eat(ch("."))) {
      this.handler.onAnyCharacterSet(((this.index >>> 0) - 1) >>> 0, this.index >>> 0);
      return true;
    }
    return false;
  }

  consumeReverseSolidusAtomEscape(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("\\"))) {
      if (this.consumeAtomEscape()) return true;
      this.rewind(start);
    }
    return false;
  }

  consumeUncapturingGroup(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat2(ch("("), ch("?"))) {
      this.handler.onGroupEnter(start >>> 0);
      if (this.options.ecmaVersion >= 2025 && caught(() => this.consumeModifiers(), ThrownRaised) instanceof ThrownRaised) {
        const oxc = this.oxcRejectsModifiers(start + 2);
        const error = this.error;
        if (error !== null) error.oxc = oxc;
        throw new ThrownRaised(true);
      }
      if (!this.eat(ch(":"))) {
        this.rewind(start + 1);
        const oxc = this.oxcRejectsModifiers(start + 2);
        return this.raiseWith<boolean>("Invalid group", oxc);
      }
      this.consumeDisjunction();
      if (!this.eat(ch(")"))) return this.raise<boolean>("Unterminated group");
      this.handler.onGroupLeave(start >>> 0, this.index >>> 0);
      return true;
    }
    return false;
  }

  /** oxc's diagnostic for the modifiers that start at `start`, which were rejected here. */
  oxcRejectsModifiers(this: Pinned<Validator>, start: usize): Oxc {
    "use cold";
    // The modifiers turned on, and those turned off.
    let seen: [[boolean, boolean, boolean], [boolean, boolean, boolean]] = [
      [false, false, false],
      [false, false, false],
    ];
    let side: usize = 0;
    let hasDuplicate: boolean = false;
    let i: usize = start;
    for (;;) {
      const at = i;
      if (at < this.source.length && i < this.end && this.source[at] === ch(":")) break;
      if (at < this.source.length && i < this.end && this.source[at] === ch("-") && side === 0) {
        side = 1;
        i++;
        continue;
      }
      let modifier: usize;
      if (at < this.source.length && i < this.end && this.source[at] === ch("i")) modifier = 0;
      else if (at < this.source.length && i < this.end && this.source[at] === ch("m")) modifier = 1;
      else if (at < this.source.length && i < this.end && this.source[at] === ch("s")) modifier = 2;
      else return Oxc.new(UNKNOWN_MODIFIERS, start, i);
      const old = at3(at2(seen, side), modifier);
      seen = with2(seen, side, with3(at2(seen, side), modifier, true));
      hasDuplicate ||= old;
      i++;
    }
    const [pair, seenPair] = seen;
    const x =
      pair[0] === false &&
      pair[1] === false &&
      pair[2] === false &&
      seenPair[0] === false &&
      seenPair[1] === false &&
      seenPair[2] === false;
    const oxcText: [string, string] = hasDuplicate ? DUPLICATED_MODIFIER : x ? EMPTY_MODIFIERS : MODIFIER_ON_AND_OFF;
    return Oxc.new(oxcText, start, i);
  }

  consumeModifiers(this: Pinned<Validator>): boolean {
    const start = this.index;
    const hasAddModifiers = this.eatModifiers();
    const addModifiersEnd = this.index;
    const hasHyphen = this.eat(ch("-"));
    if (!hasAddModifiers && !hasHyphen) return false;
    this.handler.onModifiersEnter(start >>> 0);
    const add = this.parseModifiers(start, addModifiersEnd);
    this.handler.onAddModifiers(start >>> 0, addModifiersEnd >>> 0, add);
    if (hasHyphen) {
      const modifiersStart = this.index;
      if (!this.eatModifiers() && !hasAddModifiers && this.is(ch(":"))) return this.raise<boolean>("Invalid empty flags");
      const remove = this.parseModifiers(modifiersStart, this.index);
      const all: Lasting<[boolean, boolean, string][]> = [
        [remove.ignoreCase, add.ignoreCase, "Duplicated flag 'i'"],
        [remove.multiline, add.multiline, "Duplicated flag 'm'"],
        [remove.dotAll, add.dotAll, "Duplicated flag 's'"],
      ];
      for (const [removed, added, flag] of all) if (removed && added) return this.raise<boolean>(flag);
      this.handler.onRemoveModifiers(modifiersStart >>> 0, this.index >>> 0, remove);
    }
    this.handler.onModifiersLeave(start >>> 0, this.index >>> 0);
    return true;
  }

  consumeCapturingGroup(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("("))) {
      let named: boolean = false;
      if (this.options.ecmaVersion >= 2018) {
        if (this.consumeGroupSpecifier()) {
          named = true;
        } else if (this.is(ch("?"))) {
          this.rewind(start);
          return false;
        }
      } else if (this.is(ch("?"))) {
        this.rewind(start);
        return false;
      }
      // The name outlives the groups inside, which overwrite `lastStrValue`.
      let name: [u32, u32] | null;
      if (named) {
        if (this.groupNames.length > 0) {
          const g = this.groupNames.room[this.groupNames.length - 1];
          name = [g.start, g.len];
        } else {
          name = [0, 0];
        }
      } else {
        name = null;
      }
      let text: Bytes | null;
      if (name !== null) {
        const s = name[0];
        const to = (s + name[1]) >>> 0;
        text = s <= to && to <= this.names.length ? cut(this.names.room, s, to) : NOTHING;
      } else {
        text = null;
      }
      this.handler.onCapturingGroupEnter(start >>> 0, text);
      this.consumeDisjunction();
      if (!this.eat(ch(")"))) return this.raise<boolean>("Unterminated group");
      let text2: Bytes | null;
      if (name !== null) {
        const s = name[0];
        const to = (s + name[1]) >>> 0;
        text2 = s <= to && to <= this.names.length ? cut(this.names.room, s, to) : NOTHING;
      } else {
        text2 = null;
      }
      this.handler.onCapturingGroupLeave(start >>> 0, this.index >>> 0, text2);
      return true;
    }
    return false;
  }

  consumeExtendedAtom(this: Pinned<Validator>): boolean {
    return (
      this.consumeDot() ||
      this.consumeReverseSolidusAtomEscape() ||
      this.consumeReverseSolidusFollowedByC() ||
      this.consumeCharacterClass() !== null ||
      this.consumeCapturingGroup() ||
      this.consumeUncapturingGroup() ||
      this.consumeInvalidBracedQuantifier() ||
      this.consumeExtendedPatternCharacter()
    );
  }

  consumeReverseSolidusFollowedByC(this: Pinned<Validator>): boolean {
    const start = this.index >>> 0;
    if (this.is(ch("\\")) && this.nextCodePoint() === 99) {
      this.lastIntValue = this.cp;
      this.advance();
      this.handler.onCharacter(start, this.index >>> 0, 92);
      return true;
    }
    return false;
  }

  consumeInvalidBracedQuantifier(this: Pinned<Validator>): boolean {
    "use inline";
    const start = this.index;
    if (this.eatBracedQuantifier(true)) {
      this.nothingToRepeat(start);
      throw new ThrownRaised(true);
    }
    return false;
  }

  consumePatternCharacter(this: Pinned<Validator>): boolean {
    const start = this.index >>> 0;
    const cp = this.cp;
    if (cp !== EOF && !isSyntaxCharacter(cp)) {
      this.advance();
      this.handler.onCharacter(start, this.index >>> 0, cp >>> 0);
      return true;
    }
    return false;
  }

  consumeExtendedPatternCharacter(this: Pinned<Validator>): boolean {
    const start = this.index >>> 0;
    const cp = this.cp;
    if (
      cp !== EOF &&
      !(
        cp >= 0 &&
        cp <= 255 &&
        (cp === 94 ||
          cp === 36 ||
          cp === 92 ||
          cp === 46 ||
          cp === 42 ||
          cp === 43 ||
          cp === 63 ||
          cp === 40 ||
          cp === 41 ||
          cp === 91 ||
          cp === 124)
      )
    ) {
      this.advance();
      this.handler.onCharacter(start, this.index >>> 0, cp >>> 0);
      return true;
    }
    return false;
  }

  consumeGroupSpecifier(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("?"))) {
      if (this.eatGroupName()) {
        const nameRange = ((start >>> 0) + 2) >>> 0;
        const nameRange2 = ((this.index >>> 0) - 1) >>> 0;
        if (!this.hasInScope(this.lastStrValue.bytes())) {
          this.addGroupName([nameRange, nameRange2]);
          return true;
        }
        const oxc = this.oxcHasDuplicate([nameRange, nameRange2]);
        return this.raiseWith<boolean>("Duplicate capture group name", oxc);
      }
      this.rewind(start);
    }
    return false;
  }

  consumeAtomEscape(this: Pinned<Validator>): boolean {
    if (
      this.consumeBackreference() ||
      this.consumeCharacterClassEscape() !== null ||
      this.consumeCharacterEscape() ||
      (this.nFlag && this.consumeKGroupName())
    )
      return true;
    if (this.strict()) {
      const oxc = this.oxcHasNoAtomEscape();
      return this.raiseWith<boolean>("Invalid escape", oxc);
    }
    return false;
  }

  /** Called after a backslash, with a flag. */
  oxcHasNoAtomEscape(this: Pinned<Validator>): Oxc | null {
    "use cold";
    // oxc supports `\A`, `\z` and `\Z`.
    if (this.cp >= 0 && this.cp <= 255 && (this.cp === 65 || (this.cp as u8) === 122 || (this.cp as u8) === 90)) return null;
    // A reference can start with zeros.
    const digits = this.index <= this.end && this.end <= this.source.length ? cut(this.source, this.index, this.end) : NOTHING;
    let count = 0;
    for (const digit of digits) {
      if (!isAsciiDigit(digit)) break;
      count++;
    }
    const digits2 = count <= digits.length ? cut(digits, 0, count) : NOTHING;
    let sum: i32 = 0;
    for (const item of digits2) sum = saturatingAddI32(saturatingMulI32(sum, 10), (item - ch("0")) & 255);
    if (sum === 0) return this.oxcStops(this.index);
    if (sum <= this.numCapturingParens) return null;
    return this.oxcUnknownGroupNumber(this.index - 1, this.index + digits2.length);
  }

  oxcUnknownGroupNumber(this: Pinned<Validator>, start: usize, end: usize): Oxc {
    "use cold";
    let help: Cow<string, string>;
    if (this.numCapturingParens === 0) {
      help = { kind: CowKind.Borrowed, value: "There are no capturing groups defined in this pattern" };
    } else if (this.numCapturingParens === 1) {
      help = { kind: CowKind.Borrowed, value: "This pattern only has 1 capturing group" };
    } else {
      const count = this.numCapturingParens;
      help = { kind: CowKind.Owned, value: `This pattern only has ${count} capturing groups` };
    }
    const base = Oxc.new([INDEXED_REFERENCE, ""], start, end);
    return new Oxc(base.message, help, base.start, base.end, base.also);
  }

  consumeBackreference(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eatDecimalEscape()) {
      const n = this.lastIntValue;
      if (n <= this.numCapturingParens) {
        this.handler.onBackreference(((start >>> 0) - 1) >>> 0, this.index >>> 0, { kind: ReferenceKind.Number, value: n >>> 0 });
        return true;
      }
      if (this.strict()) {
        const oxc = this.oxcUnknownGroupNumber(start - 1, this.index);
        return this.raiseWith<boolean>("Invalid escape", oxc);
      }
      this.rewind(start);
    }
    return false;
  }

  consumeCharacterClassEscape(this: Pinned<Validator>): SetResult | null {
    const start = this.index >>> 0;
    const all: Lasting<[u8, EscapeSet, boolean][]> = [
      [ch("d"), EscapeSet.Digit, false],
      [ch("D"), EscapeSet.Digit, true],
      [ch("s"), EscapeSet.Space, false],
      [ch("S"), EscapeSet.Space, true],
      [ch("w"), EscapeSet.Word, false],
      [ch("W"), EscapeSet.Word, true],
    ];
    for (const [byte, set, negate] of all) {
      if (this.eat(byte)) {
        this.lastIntValue = -1;
        this.handler.onEscapeCharacterSet((start - 1) >>> 0, this.index >>> 0, set, negate);
        return SetResult.default();
      }
    }
    let negate: boolean = false;
    if (this.unicodeMode() && this.options.ecmaVersion >= 2018) {
      let eat = this.eat(ch("p"));
      if (!eat) {
        negate = this.eat(ch("P"));
        eat = negate;
      }
      if (eat) {
        this.lastIntValue = -1;
        if (this.eat(ch("{"))) {
          const result = this.eatUnicodePropertyValueExpression();
          if (result !== null && this.eat(ch("}"))) {
            if (negate && result.strings) {
              const [from, to]: [usize, usize] = result.key ?? [0, 0];
              let message: string = "Property name `";
              message = pushLossy(message, from <= to && to <= this.source.length ? cut(this.source, from, to) : NOTHING);
              message += "` is not allowed here";
              const base = Oxc.new(["", NEGATED_PROPERTY_OF_STRINGS], start - 1, this.index);
              const oxc = new Oxc({ kind: CowKind.Owned, value: message }, base.help, base.start, base.end, base.also);
              return this.raiseWith<SetResult | null>("Invalid property name", oxc);
            }
            const source = this.source;
            const x = (start - 1) >>> 0;
            const x2 = this.index >>> 0;
            const key = result.key;
            const bytes =
              key !== null
                ? key[0] <= key[1] && key[1] <= source.length
                  ? cut(source, key[0], key[1])
                  : NOTHING
                : letters("General_Category");
            const x3 = result.value;
            const bytes2: Bytes | null =
              x3 !== null ? (x3[0] <= x3[1] && x3[1] <= source.length ? cut(source, x3[0], x3[1]) : NOTHING) : null;
            this.handler.onUnicodePropertyCharacterSet(x, x2, bytes, bytes2, negate, result.strings);
            return SetResult.new(result.strings);
          }
        }
        return this.raiseAs<SetResult | null>("Invalid property name", PROPERTY_ESCAPE, start - 1);
      }
    }
    return null;
  }

  consumeCharacterEscape(this: Pinned<Validator>): boolean {
    const start = this.index >>> 0;
    if (
      this.eatControlEscape() ||
      this.eatCControlLetter() ||
      this.eatZero() ||
      this.eatHexEscapeSequence() ||
      this.eatRegexpUnicodeEscapeSequence(false) ||
      (!this.strict() && this.eatLegacyOctalEscapeSequence()) ||
      this.eatIdentityEscape()
    ) {
      this.handler.onCharacter((start - 1) >>> 0, this.index >>> 0, this.lastIntValue >>> 0);
      return true;
    }
    return false;
  }

  consumeKGroupName(this: Pinned<Validator>): boolean {
    const start = this.index >>> 0;
    if (this.eat(ch("k"))) {
      if (this.eatGroupName()) {
        const [nameStart, len]: [u32, u32] = this.internLastStr();
        this.backreferenceNames.push(new BackreferenceName(nameStart, len, [(start - 1) >>> 0, this.index >>> 0]));
        this.handler.onBackreference((start - 1) >>> 0, this.index >>> 0, { kind: ReferenceKind.Name, value: this.lastStrValue.bytes() });
        return true;
      }
      return this.raiseAs<boolean>("Invalid named reference", EMPTY_GROUP_SPECIFIER, start - 1);
    }
    return false;
  }

  consumeCharacterClass(this: Pinned<Validator>): SetResult | null {
    const start = this.index >>> 0;
    if (this.eat(ch("["))) {
      const negate = this.eat(ch("^"));
      this.handler.onCharacterClassEnter(start, negate, this.unicodeSetsMode());
      const result = this.consumeClassContents();
      if (!this.eat(ch("]"))) {
        const message = this.cp === EOF ? "Unterminated character class" : "Invalid character in character class";
        return this.raiseUnclosedClass(message, result);
      }
      if (negate && result.mayContainStrings)
        return this.raiseAs<SetResult | null>("Negated character class may contain strings", NEGATED_CLASS_WITH_STRINGS, start);
      this.handler.onCharacterClassLeave(start, this.index >>> 0, negate);
      return result;
    }
    return null;
  }

  raiseUnclosedClass(this: Pinned<Validator>, message: string, contents: SetResult): SetResult | null {
    "use inline";
    const oxcText = contents.afterOperation;
    if (oxcText !== null) return this.raiseAs<SetResult | null>(message, oxcText, this.index);
    return this.raise<SetResult | null>(message);
  }

  consumeClassContents(this: Pinned<Validator>): SetResult {
    if (this.unicodeSetsMode()) {
      if (this.is(ch("]"))) return SetResult.default();
      return this.consumeClassSetExpression();
    }
    const strict = this.strict();
    for (;;) {
      const rangeStart = this.index >>> 0;
      if (!this.consumeClassAtom()) break;
      const { lastIntValue: min, index: dash } = this;
      if (!this.eat(ch("-"))) continue;
      this.handler.onCharacter(((this.index >>> 0) - 1) >>> 0, this.index >>> 0, 45);
      if (!this.consumeClassAtom()) break;
      const max = this.lastIntValue;
      if (min === -1 || max === -1) {
        if (strict) return this.raiseAs<SetResult>("Invalid character class", RANGE_OF_SETS, rangeStart);
        continue;
      }
      if (min > max) {
        const oxcText = max === 45 ? RANGE_TO_DASH : ATOM_RANGE_OUT_OF_ORDER;
        return this.raiseAs<SetResult>("Range out of order in character class", oxcText, dash);
      }
      this.handler.onCharacterClassRange(rangeStart, this.index >>> 0, min >>> 0, max >>> 0);
    }
    return SetResult.default();
  }

  consumeClassAtom(this: Pinned<Validator>): boolean {
    const { index: start, cp } = this;
    if (cp !== EOF && !this.is(ch("\\")) && !this.is(ch("]"))) {
      this.advance();
      this.lastIntValue = cp;
      this.handler.onCharacter(start >>> 0, this.index >>> 0, cp >>> 0);
      return true;
    }
    if (this.eat(ch("\\"))) {
      if (this.consumeClassEscape()) return true;
      if (!this.strict() && this.is(ch("c"))) {
        this.lastIntValue = 92;
        this.handler.onCharacter(start >>> 0, this.index >>> 0, 92);
        return true;
      }
      if (this.strict()) {
        // For oxc, a backslash before a `c` is a literal backslash even with the flags.
        const oxc = !this.is(ch("c")) ? Oxc.new(CLASS_ATOM, start, start + 1) : null;
        return this.raiseWith<boolean>("Invalid escape", oxc);
      }
      this.rewind(start);
    }
    return false;
  }

  consumeClassEscape(this: Pinned<Validator>): boolean {
    const start = this.index >>> 0;
    if (this.eat(ch("b"))) {
      this.lastIntValue = 8;
      this.handler.onCharacter((start - 1) >>> 0, this.index >>> 0, 8);
      return true;
    }
    if (this.unicodeMode() && this.eat(ch("-"))) {
      this.lastIntValue = 45;
      this.handler.onCharacter((start - 1) >>> 0, this.index >>> 0, 45);
      return true;
    }
    if (!this.strict() && this.is(ch("c"))) {
      const cp = this.nextCodePoint();
      if (isDecimalDigit(cp) || cp === 95) {
        this.advance();
        this.advance();
        this.lastIntValue = 0 + (cp % 32);
        this.handler.onCharacter((start - 1) >>> 0, this.index >>> 0, this.lastIntValue >>> 0);
        return true;
      }
    }
    return this.consumeCharacterClassEscape() !== null || this.consumeCharacterEscape();
  }

  consumeClassSetExpression(this: Pinned<Validator>): SetResult {
    const start = this.index >>> 0;
    let mayContainStrings: boolean;
    if (this.consumeClassSetCharacter()) {
      if (this.consumeClassSetRangeFromOperator(start)) {
        this.consumeClassUnionRight(SetResult.default());
        return SetResult.default();
      }
      mayContainStrings = false;
    } else {
      const result = this.consumeClassSetOperand();
      if (result !== null) {
        mayContainStrings = result.mayContainStrings;
      } else {
        const cp = this.cp;
        const empty: Oxc | null = Oxc.new(EMPTY_CLASS_SET_EXPRESSION, this.index, this.index);
        if (this.is(ch("\\"))) {
          this.advance();
          return this.raiseWith<SetResult>("Invalid escape", empty);
        }
        if (cp === this.nextCodePoint() && isClassSetReservedDoublePunctuatorCharacter(cp))
          return this.raiseWith<SetResult>("Invalid set operation in character class", empty);
        if (cp === EOF) return this.raise<SetResult>("Invalid character in character class");
        return this.raiseWith<SetResult>("Invalid character in character class", empty);
      }
    }
    if (this.eat2(ch("&"), ch("&"))) {
      while (!this.is(ch("&"))) {
        const result = this.consumeClassSetOperand();
        if (result === null) break;
        this.handler.onClassIntersection(start, this.index >>> 0);
        if (!result.mayContainStrings) mayContainStrings = false;
        if (this.eat2(ch("&"), ch("&"))) continue;
        return new SetResult(mayContainStrings, IN_INTERSECTION);
      }
      const oxc = this.is(ch("&"))
        ? Oxc.new(THIRD_AMPERSAND, this.index, this.index + 1)
        : Oxc.new(IN_INTERSECTION, this.index, this.index);
      return this.raiseWith<SetResult>("Invalid character in character class", oxc);
    }
    if (this.eat2(ch("-"), ch("-"))) {
      while (this.consumeClassSetOperand() !== null) {
        this.handler.onClassSubtraction(start, this.index >>> 0);
        if (this.eat2(ch("-"), ch("-"))) continue;
        return new SetResult(mayContainStrings, IN_SUBTRACTION);
      }
      return this.raiseAs<SetResult>("Invalid character in character class", IN_SUBTRACTION, this.index);
    }
    return this.consumeClassUnionRight(SetResult.new(mayContainStrings));
  }

  consumeClassUnionRight(this: Pinned<Validator>, left: SetResult): SetResult {
    let mayContainStrings = left.mayContainStrings;
    for (;;) {
      const start = this.index >>> 0;
      if (this.consumeClassSetCharacter()) {
        this.consumeClassSetRangeFromOperator(start);
        continue;
      }
      const result = this.consumeClassSetOperand();
      if (result !== null) {
        if (result.mayContainStrings) mayContainStrings = true;
        continue;
      }
      break;
    }
    return SetResult.new(mayContainStrings);
  }

  consumeClassSetRangeFromOperator(this: Pinned<Validator>, start: u32): boolean {
    const { index: currentStart, lastIntValue: min } = this;
    if (this.eat(ch("-"))) {
      if (this.consumeClassSetCharacter()) {
        const max = this.lastIntValue;
        if (min === -1 || max === -1) return this.raise<boolean>("Invalid character class");
        if (min > max) return this.raiseAs<boolean>("Range out of order in character class", SET_RANGE_OUT_OF_ORDER, start);
        this.handler.onCharacterClassRange(start, this.index >>> 0, min >>> 0, max >>> 0);
        return true;
      }
      this.rewind(currentStart);
    }
    return false;
  }

  consumeClassSetOperand(this: Pinned<Validator>): SetResult | null {
    const result = this.consumeNestedClass();
    if (result !== null) return result;
    const result2 = this.consumeClassStringDisjunction();
    if (result2 !== null) return result2;
    if (this.consumeClassSetCharacter()) return SetResult.default();
    return null;
  }

  consumeNestedClass(this: Pinned<Validator>): SetResult | null {
    const start = this.index;
    if (this.eat(ch("["))) {
      const negate = this.eat(ch("^"));
      this.enter();
      this.handler.onCharacterClassEnter(start >>> 0, negate, true);
      const result = this.consumeClassContents();
      if (!this.eat(ch("]"))) return this.raiseUnclosedClass("Unterminated character class", result);
      if (negate && result.mayContainStrings)
        return this.raiseAs<SetResult | null>("Negated character class may contain strings", NEGATED_NESTED_CLASS_WITH_STRINGS, start);
      this.handler.onCharacterClassLeave(start >>> 0, this.index >>> 0, negate);
      return result;
    }
    if (this.eat(ch("\\"))) {
      const result = this.consumeCharacterClassEscape();
      if (result !== null) return result;
      this.rewind(start);
    }
    return null;
  }

  consumeClassStringDisjunction(this: Pinned<Validator>): SetResult | null {
    const start = this.index >>> 0;
    if (this.eat3(ch("\\"), ch("q"), ch("{"))) {
      this.handler.onClassStringDisjunctionEnter(start);
      let i: u32 = 0;
      let mayContainStrings: boolean = false;
      for (;;) {
        if (this.consumeClassString(i).mayContainStrings) mayContainStrings = true;
        i = (i + 1) >>> 0;
        if (!this.eat(ch("|"))) break;
      }
      if (this.eat(ch("}"))) {
        this.handler.onClassStringDisjunctionLeave(start, this.index >>> 0);
        return SetResult.new(mayContainStrings);
      }
      return this.raiseAs<SetResult | null>("Unterminated class string disjunction", STRING_DISJUNCTION, start);
    }
    return null;
  }

  consumeClassString(this: Pinned<Validator>, i: u32): SetResult {
    const start = this.index >>> 0;
    let count: u32 = 0;
    this.handler.onStringAlternativeEnter(start, i);
    while (this.cp !== EOF && this.consumeClassSetCharacter()) count = saturatingAddU32(count, 1);
    this.handler.onStringAlternativeLeave(start, this.index >>> 0, i);
    return SetResult.new(count !== 1);
  }

  consumeClassSetCharacter(this: Pinned<Validator>): boolean {
    const { index: start, cp } = this;
    if ((cp !== this.nextCodePoint() || !isClassSetReservedDoublePunctuatorCharacter(cp)) && cp !== EOF && !isClassSetSyntaxCharacter(cp)) {
      this.lastIntValue = cp;
      this.advance();
      this.handler.onCharacter(start >>> 0, this.index >>> 0, cp >>> 0);
      return true;
    }
    if (this.eat(ch("\\"))) {
      if (this.consumeCharacterEscape()) return true;
      if (isClassSetReservedPunctuator(this.cp)) {
        this.lastIntValue = this.cp;
        this.advance();
        this.handler.onCharacter(start >>> 0, this.index >>> 0, this.lastIntValue >>> 0);
        return true;
      }
      if (this.eat(ch("b"))) {
        this.lastIntValue = 8;
        this.handler.onCharacter(start >>> 0, this.index >>> 0, 8);
        return true;
      }
      this.rewind(start);
    }
    return false;
  }

  eatGroupName(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("<"))) {
      if (this.eatRegexpIdentifierName() && this.eat(ch(">"))) return true;
      const oxc = this.oxcRejectsGroupName(start);
      return this.raiseWith<boolean>("Invalid capture group name", oxc);
    }
    return false;
  }

  /**
   * `start` is the position of the `<`. The current character can't be part of a name, or isn't
   * the expected `>`.
   */
  oxcRejectsGroupName(this: Pinned<Validator>, start: usize): Oxc {
    "use cold";
    const here = this.index;
    if (this.is(ch("\\"))) {
      // If it's a valid escape, it's for a character that isn't allowed in a name.
      this.advance();
      const result = caught(() => this.eatRegexpUnicodeEscapeSequence(true), ThrownRaised);
      const isEscape = !(result instanceof ThrownRaised) && result;
      const end = isEscape ? this.index : here + 1;
      this.rewind(here);
      return Oxc.new(UNICODE_ESCAPE, here, end);
    }
    if (!this.unicodeMode() && isLeadSurrogate(this.cp) && isTrailSurrogate(this.nextCodePoint()))
      return Oxc.new(SURROGATE_PAIR, here, here + 4);
    return Oxc.new(GROUP_NAME, start, here);
  }

  eatRegexpIdentifierName(this: Pinned<Validator>): boolean {
    if (this.eatRegexpIdentifierChar(true)) {
      this.lastStrValue.length = 0;
      pushCodepointWtf8(this.lastStrValue, this.lastIntValue >>> 0);
      while (this.eatRegexpIdentifierChar(false)) pushCodepointWtf8(this.lastStrValue, this.lastIntValue >>> 0);
      return true;
    }
    return false;
  }

  /** `eatRegExpIdentifierStart` and `eatRegExpIdentifierPart` */
  eatRegexpIdentifierChar(this: Pinned<Validator>, first: boolean): boolean {
    const start = this.index;
    const forceUFlag = !this.unicodeMode() && this.options.ecmaVersion >= 2020;
    let cp: i32 = this.cp;
    this.advance();
    if (cp === 92 && this.eatRegexpUnicodeEscapeSequence(forceUFlag)) {
      cp = this.lastIntValue;
    } else if (forceUFlag && isLeadSurrogate(cp) && isTrailSurrogate(this.cp)) {
      cp = combineSurrogatePair(cp, this.cp);
      this.advance();
    }
    if (first ? isIdentifierStartChar(cp) : isIdentifierPartChar(cp)) {
      this.lastIntValue = cp;
      return true;
    }
    if (this.index !== start) this.rewind(start);
    return false;
  }

  eatCControlLetter(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("c"))) {
      if (this.eatControlLetter()) return true;
      this.rewind(start);
    }
    return false;
  }

  eatZero(this: Pinned<Validator>): boolean {
    if (this.is(ch("0")) && !isDecimalDigit(this.nextCodePoint())) {
      this.lastIntValue = 0;
      this.advance();
      return true;
    }
    return false;
  }

  eatControlEscape(this: Pinned<Validator>): boolean {
    const all: Lasting<[u8, i32][]> = [
      [ch("f"), 12],
      [ch("n"), 10],
      [ch("r"), 13],
      [ch("t"), 9],
      [ch("v"), 11],
    ];
    for (const [byte, value] of all) {
      if (this.eat(byte)) {
        this.lastIntValue = value;
        return true;
      }
    }
    return false;
  }

  eatControlLetter(this: Pinned<Validator>): boolean {
    const cp = this.cp;
    if (isLatinLetter(cp)) {
      this.advance();
      this.lastIntValue = 0 + (cp % 32);
      return true;
    }
    return false;
  }

  eatRegexpUnicodeEscapeSequence(this: Pinned<Validator>, forceUFlag: boolean): boolean {
    const start = this.index;
    const uFlag = forceUFlag || this.unicodeMode();
    if (this.eat(ch("u"))) {
      if (
        (uFlag && this.eatRegexpUnicodeSurrogatePairEscape()) ||
        this.eatFixedHexDigits(4) ||
        (uFlag && this.eatRegexpUnicodeCodePointEscape())
      )
        return true;
      if (this.strict() || uFlag) {
        // Without a flag this is inside a group name, and oxc hasn't consumed the `u` yet.
        const read = bitOf(this.unicodeMode());
        const oxc = Oxc.new(UNICODE_ESCAPE, start - 1 + read, start + read);
        return this.raiseWith<boolean>("Invalid unicode escape", oxc);
      }
      this.rewind(start);
    }
    return false;
  }

  eatRegexpUnicodeSurrogatePairEscape(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eatFixedHexDigits(4)) {
      const lead = this.lastIntValue;
      if (isLeadSurrogate(lead) && this.eat(ch("\\")) && this.eat(ch("u")) && this.eatFixedHexDigits(4)) {
        const trail = this.lastIntValue;
        if (isTrailSurrogate(trail)) {
          this.lastIntValue = combineSurrogatePair(lead, trail);
          return true;
        }
      }
      this.rewind(start);
    }
    return false;
  }

  eatRegexpUnicodeCodePointEscape(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("{")) && this.eatHexDigits() && this.eat(ch("}")) && this.lastIntValue >= 0 && this.lastIntValue <= 0x10ffff)
      return true;
    this.rewind(start);
    return false;
  }

  eatIdentityEscape(this: Pinned<Validator>): boolean {
    const cp = this.cp;
    if (this.isValidIdentityEscape(cp)) {
      this.lastIntValue = cp;
      this.advance();
      return true;
    }
    return false;
  }

  isValidIdentityEscape(this: Pinned<Validator>, cp: i32): boolean {
    if (cp === EOF) return false;
    if (this.unicodeMode()) return isSyntaxCharacter(cp) || cp === 47;
    if (this.strict()) return !isIdContinue(cp);
    if (this.nFlag) return !(cp === 99 || cp === 107);
    return cp !== 99;
  }

  eatDecimalEscape(this: Pinned<Validator>): boolean {
    this.lastIntValue = 0;
    if (this.cp >= 49 && this.cp <= 57) {
      while (isDecimalDigit(this.cp)) {
        this.lastIntValue = saturatingAddI32(saturatingMulI32(this.lastIntValue, 10), (this.cp - 48) | 0);
        this.advance();
      }
      return true;
    }
    return false;
  }

  eatUnicodePropertyValueExpression(this: Pinned<Validator>): PropertyResult | null {
    const start = this.index;
    const version = this.options.ecmaVersion;
    if (this.eatWhile(isUnicodePropertyNameCharacter) && this.is(ch("="))) {
      const key = this.index;
      this.advance();
      const valueStart = this.index;
      if (this.eatWhile(isUnicodePropertyValueCharacter)) {
        const { index: value, source } = this;
        if (
          isValidUnicodeProperty(
            version,
            start <= key && key <= source.length ? cut(source, start, key) : NOTHING,
            valueStart <= value && value <= source.length ? cut(source, valueStart, value) : NOTHING,
          )
        )
          return new PropertyResult([start, key], [valueStart, value], false);
        return this.raiseAs<PropertyResult | null>("Invalid property name", PROPERTY_NAME, valueStart);
      }
    }
    this.rewind(start);
    if (this.eatWhile(isUnicodePropertyValueCharacter)) {
      const range = this.index;
      const nameOrValue = start <= this.index && this.index <= this.source.length ? cut(this.source, start, this.index) : NOTHING;
      if (isValidUnicodeProperty(version, letters("General_Category"), nameOrValue)) return new PropertyResult(null, [start, range], false);
      if (isValidLoneUnicodeProperty(version, nameOrValue)) return new PropertyResult([start, range], null, false);
      if (this.unicodeSetsMode() && isValidLoneUnicodePropertyOfString(version, nameOrValue))
        return new PropertyResult([start, range], null, true);
      let oxc: Oxc;
      if (this.cp === EOF) {
        oxc = Oxc.new(PROPERTY_ESCAPE, start - 3, this.index);
      } else if (isValidLoneUnicodePropertyOfString(version, nameOrValue)) {
        let message: string = "Invalid unicode property `";
        message = pushLossy(message, nameOrValue);
        message += utf8Of(ch("`"));
        const base = Oxc.new(["", PROPERTY_OF_STRINGS], start, this.index);
        oxc = new Oxc({ kind: CowKind.Owned, value: message }, base.help, base.start, base.end, base.also);
      } else {
        oxc = Oxc.new(PROPERTY_NAME_OR_VALUE, start, this.index);
      }
      return this.raiseWith<PropertyResult | null>("Invalid property name", oxc);
    }
    return null;
  }

  /** Returns true if it ate any character. */
  eatWhile(this: Pinned<Validator>, accept: (a: i32) => boolean): boolean {
    const start = this.index;
    while (accept(this.cp)) this.advance();
    return this.index !== start;
  }

  eatHexEscapeSequence(this: Pinned<Validator>): boolean {
    const start = this.index;
    if (this.eat(ch("x"))) {
      if (this.eatFixedHexDigits(2)) return true;
      if (this.strict()) {
        const oxc = this.oxcHasNoEscape(start - 1);
        return this.raiseWith<boolean>("Invalid escape", oxc);
      }
      this.rewind(start);
    }
    return false;
  }

  eatDecimalDigits(this: Pinned<Validator>): boolean {
    const start = this.index;
    this.lastNumber = 0;
    while (isDecimalDigit(this.cp)) {
      this.lastNumber = 10 * this.lastNumber + digitToInt(this.cp);
      this.advance();
    }
    return this.index !== start;
  }

  eatHexDigits(this: Pinned<Validator>): boolean {
    const start = this.index;
    this.lastIntValue = 0;
    while (isHexDigit(this.cp)) {
      this.lastIntValue = saturatingAddI32(saturatingMulI32(this.lastIntValue, 16), digitToInt(this.cp));
      this.advance();
    }
    return this.index !== start;
  }

  eatLegacyOctalEscapeSequence(this: Pinned<Validator>): boolean {
    if (this.eatOctalDigit()) {
      const n = this.lastIntValue;
      if (this.eatOctalDigit()) {
        const n2 = this.lastIntValue;
        if (n <= 3 && this.eatOctalDigit()) {
          this.lastIntValue = (this.lastIntValue + (((Math.imul(n, 64) | 0) + (Math.imul(n2, 8) | 0)) | 0)) | 0;
        } else {
          this.lastIntValue = ((Math.imul(n, 8) | 0) + n2) | 0;
        }
      } else {
        this.lastIntValue = n;
      }
      return true;
    }
    return false;
  }

  eatOctalDigit(this: Pinned<Validator>): boolean {
    const cp = this.cp;
    if (isOctalDigit(cp)) {
      this.advance();
      this.lastIntValue = (cp - 48) | 0;
      return true;
    }
    this.lastIntValue = 0;
    return false;
  }

  eatFixedHexDigits(this: Pinned<Validator>, length: u32): boolean {
    const start = this.index;
    this.lastIntValue = 0;
    for (let i = 0; i < length; i++) {
      const cp = this.cp;
      if (!isHexDigit(cp)) {
        this.rewind(start);
        return false;
      }
      this.lastIntValue = ((Math.imul(16, this.lastIntValue) | 0) + digitToInt(cp)) | 0;
      this.advance();
    }
    return true;
  }

  eatModifiers(this: Pinned<Validator>): boolean {
    return this.eatWhile(isRegularExpressionModifier);
  }

  parseModifiers(this: Pinned<Validator>, start: usize, end: usize): ModifierFlags {
    "use inline";
    const flags = this.parseFlags(start, end);
    return new ModifierFlags(flags.ignoreCase, flags.multiline, flags.dotAll);
  }

  parseFlags(this: Pinned<Validator>, start: usize, end: usize): Flags {
    let flags = Flags.default();
    const version = this.options.ecmaVersion;
    let i: usize = start;
    while (i < end) {
      const [unit, width]: [u32, usize] = unitAt(this.source, i);
      i += width;
      const flag: Aim<boolean> | null =
        unit <= 255 && unit === ch("g")
          ? new ToPlace<boolean>(
              () => flags.global,
              x => {
                flags = flags.withGlobal(x);
              },
            )
          : unit <= 255 && unit === ch("i")
            ? new ToPlace<boolean>(
                () => flags.ignoreCase,
                x => {
                  flags = flags.withIgnoreCase(x);
                },
              )
            : unit <= 255 && unit === ch("m")
              ? new ToPlace<boolean>(
                  () => flags.multiline,
                  x => {
                    flags = flags.withMultiline(x);
                  },
                )
              : unit <= 255 && unit === ch("u") && version >= 2015
                ? new ToPlace<boolean>(
                    () => flags.unicode,
                    x => {
                      flags = flags.withUnicode(x);
                    },
                  )
                : unit <= 255 && unit === ch("y") && version >= 2015
                  ? new ToPlace<boolean>(
                      () => flags.sticky,
                      x => {
                        flags = flags.withSticky(x);
                      },
                    )
                  : unit <= 255 && unit === ch("s") && version >= 2018
                    ? new ToPlace<boolean>(
                        () => flags.dotAll,
                        x => {
                          flags = flags.withDotAll(x);
                        },
                      )
                    : unit <= 255 && unit === ch("d") && version >= 2022
                      ? new ToPlace<boolean>(
                          () => flags.hasIndices,
                          x => {
                            flags = flags.withHasIndices(x);
                          },
                        )
                      : unit <= 255 && unit === ch("v") && version >= 2024
                        ? new ToPlace<boolean>(
                            () => flags.unicodeSets,
                            x => {
                              flags = flags.withUnicodeSets(x);
                            },
                          )
                        : null;
      if (flag !== null && !aimed<boolean>(flag)) {
        aim<boolean>(flag, true);
        continue;
      }
      let message: string = flag !== null ? "Duplicated flag '" : "Invalid flag '";
      message = pushChar(message, unit | 0);
      message += utf8Of(ch("'"));
      return this.raiseAt(message, start, null);
    }
    return flags;
  }
}

function isClass(unterminated: [string, string]): boolean {
  "use inline";
  const x = unterminated[0];
  return x === CLASS[0] || x === NESTED_CLASS[0];
}

function isSyntaxCharacter(cp: i32): boolean {
  if (
    cp >= 0 &&
    cp <= 255 &&
    (cp === 94 ||
      cp === 36 ||
      cp === 92 ||
      cp === 46 ||
      cp === 42 ||
      cp === 43 ||
      cp === 63 ||
      cp === 40 ||
      cp === 41 ||
      cp === 91 ||
      cp === 93 ||
      cp === 123 ||
      cp === 125 ||
      cp === 124)
  )
    return true;
  return false;
}

function isClassSetReservedDoublePunctuatorCharacter(cp: i32): boolean {
  if (
    cp >= 0 &&
    cp <= 255 &&
    (cp === 38 ||
      cp === 33 ||
      cp === 35 ||
      cp === 36 ||
      cp === 37 ||
      cp === 42 ||
      cp === 43 ||
      cp === 44 ||
      cp === 46 ||
      cp === 58 ||
      cp === 59 ||
      cp === 60 ||
      cp === 61 ||
      cp === 62 ||
      cp === 63 ||
      cp === 64 ||
      cp === 94 ||
      cp === 96 ||
      cp === 126)
  )
    return true;
  return false;
}

function isClassSetSyntaxCharacter(cp: i32): boolean {
  "use inline";
  if (
    cp >= 0 &&
    cp <= 255 &&
    (cp === 40 || cp === 41 || cp === 91 || cp === 93 || cp === 123 || cp === 125 || cp === 47 || cp === 45 || cp === 92 || cp === 124)
  )
    return true;
  return false;
}

function isClassSetReservedPunctuator(cp: i32): boolean {
  if (
    cp >= 0 &&
    cp <= 255 &&
    (cp === 38 ||
      cp === 45 ||
      cp === 33 ||
      cp === 35 ||
      cp === 37 ||
      cp === 44 ||
      cp === 58 ||
      cp === 59 ||
      cp === 60 ||
      cp === 61 ||
      cp === 62 ||
      cp === 64 ||
      cp === 96 ||
      cp === 126)
  )
    return true;
  return false;
}

function isIdContinue(cp: i32): boolean {
  "use inline";
  return cp >= 0 && cp !== 36 && cp !== 8204 && cp !== 8205 && isIdentifierPart(cp >>> 0);
}

function isIdentifierStartChar(cp: i32): boolean {
  "use inline";
  return cp >= 0 && isIdentifierStart(cp >>> 0);
}

function isIdentifierPartChar(cp: i32): boolean {
  "use inline";
  return cp >= 0 && (isIdentifierPart(cp >>> 0) || cp === 8204 || cp === 8205);
}

function isLatinLetter(cp: i32): boolean {
  "use inline";
  return cp >= 0 && cp <= 255 && isAsciiLetter(cp);
}

function isDecimalDigit(cp: i32): boolean {
  "use inline";
  return cp >= 0 && cp <= 255 && isAsciiDigit(cp);
}

function isOctalDigit(cp: i32): boolean {
  "use inline";
  return cp >= 48 && cp <= 55;
}

function isHexDigit(cp: i32): boolean {
  "use inline";
  return cp >= 0 && cp <= 255 && isAsciiHexDigit(cp);
}

function digitToInt(cp: i32): i32 {
  "use inline";
  const fromU322 = fromU32(cp >>> 0);
  const x = fromU322 !== null ? toDigit(fromU322, 16) : null;
  return (x ?? 0) | 0;
}

function isLeadSurrogate(cp: i32): boolean {
  "use inline";
  return cp >= 55296 && cp <= 56319;
}

function isTrailSurrogate(cp: i32): boolean {
  "use inline";
  return cp >= 56320 && cp <= 57343;
}

function combineSurrogatePair(lead: i32, trail: i32): i32 {
  "use inline";
  return ((((Math.imul((lead - 55296) | 0, 0x400) | 0) + ((trail - 56320) | 0)) | 0) + 0x10000) | 0;
}

function isUnicodePropertyNameCharacter(cp: i32): boolean {
  "use inline";
  return isLatinLetter(cp) || cp === 95;
}

function isUnicodePropertyValueCharacter(cp: i32): boolean {
  "use inline";
  return isUnicodePropertyNameCharacter(cp) || isDecimalDigit(cp);
}

function isRegularExpressionModifier(cp: i32): boolean {
  "use inline";
  if (cp >= 0 && cp <= 255 && (cp === 105 || cp === 109 || cp === 115)) return true;
  return false;
}

function count(number: number): u32 {
  "use inline";
  if (numberIsInfinite(+number)) return INFINITY;
  return u32OfFloat(numberMin(+number, +(INFINITY - 1)));
}

function pushChar(out: string, cp: i32): string {
  "use inline";
  const x = cp >= 0 ? fromU32(cp) : null;
  out += utf8Of(x ?? 65533);
  return out;
}

class ThrownRaised {
  constructor(readonly error: true) {}
}

export class ThrownValidatorSyntaxError {
  constructor(readonly error: Pinned<SyntaxError>) {}
}
