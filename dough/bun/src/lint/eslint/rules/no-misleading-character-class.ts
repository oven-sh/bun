"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiHexDigit } from "../../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../../rust/core.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch, letters, subarray } from "dough";
import { contains, containsChar, firstNonAscii } from "../../../bun-core/string/immutable.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { type Ast, type Node, NodeType, RegexAstKindKind } from "../../regex/ast.ts";
import { parsePattern } from "../../regex/parser.ts";
import { Mode, Options, ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileScope } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensIn } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import { type CharInfo, parseStringLiteral, parseTemplateToken } from "../../utils/char-source.ts";
import { getStaticValue } from "../../utils/eslint-utils/get-static-value.ts";
import { getStringIfConstant } from "../../utils/eslint-utils/get-string-if-constant.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { StaticValueKind, staticValueToJsString } from "../../utils/eslint-utils/static-value.ts";
import { isCommaToken } from "../../utils/eslint-utils/token-predicate.ts";
import { UnicodeFlag, isValidWithUnicodeFlag } from "../../utils/regular-expressions.ts";
import { isCombiningCharacter, isEmojiModifier, isRegionalIndicatorSymbol, isSurrogatePair } from "../../utils/unicode.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** ESLint's `kinds`, in the order they're reported. */
const KINDS: Lasting<Message[]> = [
  Message.new("surrogatePairWithoutUFlag", "Unexpected surrogate pair in character class. Use 'u' flag."),
  Message.new("surrogatePair", "Unexpected surrogate pair in character class."),
  Message.new("combiningClass", "Unexpected combined character in character class."),
  Message.new("emojiModifier", "Unexpected modified Emoji in character class."),
  Message.new("regionalIndicatorSymbol", "Unexpected national flag in character class."),
  Message.new("zwj", "Unexpected joined character sequence in character class."),
];

const NO_MISLEADING_CHARACTER_CLASS_KINDS_AT_HAND: Inline<Lasting<Message[]>, 6> = KINDS.slice();

/** Disallow characters which are made with multiple code points in character class syntax. */
export class NoMisleadingCharacterClass implements Value {
  constructor(readonly allowEscape: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-misleading-character-class", Kind.Problem).getHasSuggestions().recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Regex]).finish();
  }

  /** One of the sequences of ESLint's `iterateCharacterSequence`. */
  checkSequence(unfilteredChars: Lasting<Node[]>, node: Pinned<PatternNode>, found: Lasting<Pinned<Vec<[Node, Node]>>[]>): void {
    const chars = pinned(new Vec<Node | null>(128));
    chars.reserve(unfilteredChars.length);
    for (const unfilteredChar of unfilteredChars) {
      chars.push(!(this.allowEscape && node.isAcceptableEscapeSequence(unfilteredChar)) ? unfilteredChar : null);
    }
    findCharacterSequences(chars.all(), unfilteredChars, found, node.node.file.language.isOxlint);
  }

  /** `unicodeFixer` adds the `u` flag. */
  verify(
    node: Expr,
    pattern: Bytes,
    flags: Bytes,
    unicodeFixer: (a: File) => Pinned<Fix> | null,
    cx: Pinned<Cx<NoMisleadingCharacterClass, Pinned<Vec<Expr>>>>,
  ): void {
    if (!mayBeMisleading(pattern)) return;
    const ast = caught((): Pinned<Ast> => parsePattern(pattern, Mode.fromFlags(flags), Options.default()), ThrownValidatorSyntaxError);
    if (!!(ast instanceof ThrownValidatorSyntaxError)) return;
    const node2 = pinned(PatternNode.new(node));
    const found: Lasting<Pinned<Vec<[Node, Node]>>[]> = [
      new Vec<[Node, Node]>(),
      new Vec<[Node, Node]>(),
      new Vec<[Node, Node]>(),
      new Vec<[Node, Node]>(),
      new Vec<[Node, Node]>(),
      new Vec<[Node, Node]>(),
    ];
    const iterator = pinned(ast.getRoot().descendants());
    for (let class_ = iterator.next(); class_ !== null; class_ = iterator.next()) {
      if (class_.ty() !== NodeType.CharacterClass) continue;
      // A range swallows the characters at its ends. This puts `min` back at the end of one sequence and `max` at
      // the start of the next.
      const sequence = pinned(new Vec<Node>(96));
      const iterator2 = pinned(class_.elements().intoIter());
      for (let element = iterator2.next(); element !== null; element = iterator2.next()) {
        const kind = element.kind();
        if (kind.kind === RegexAstKindKind.Character) {
          sequence.push(element);
        } else if (kind.kind === RegexAstKindKind.CharacterClassRange) {
          const { min, max } = kind;
          sequence.push(min);
          this.checkSequence(sequence.all(), node2, found);
          sequence.length = 0;
          sequence.push(max);
        } else {
          this.checkSequence(sequence.all(), node2, found);
          sequence.length = 0;
        }
      }
      this.checkSequence(sequence.all(), node2, found);
    }
    const text = cx.base.file.hir.text;
    const whole = node2.node.span();
    for (let kind = 0; kind < 6; kind++) {
      const matches = found[kind];
      if (node2.literal === null) {
        if (matches.length !== 0) {
          if (kind < 6) {
            const message = NO_MISLEADING_CHARACTER_CLASS_KINDS_AT_HAND[kind];
            // Two kinds can only start at the same offset at an escape that's two code units long. The kind that covers
            // only that escape is first in `KINDS`, so the shorter report goes first.
            const report = pinned(
              cx.report(whole, message).shorterFirst().hint("This is several code points, and the class matches each one separately."),
            );
            let reportLives = true;
            try {
              if (kind === SURROGATE_PAIR_WITHOUT_U_FLAG) {
                reportLives = false;
                report.suggest(SUGGEST_UNICODE_FLAG, unicodeFixer).drop();
              }
            } finally {
              if (reportLives) report.drop();
            }
          }
        }
        continue;
      }
      const all = matches.all();
      for (const [first, last] of all) {
        const rangeOf = node2.rangeOf(first, last);
        if (rangeOf !== null) {
          const [start, end] = rangeOf;
          const span = Span.new(reportableOffset(text, (whole.start + start) >>> 0), reportableOffset(text, (whole.start + end) >>> 0));
          if (kind < 6) {
            const message = NO_MISLEADING_CHARACTER_CLASS_KINDS_AT_HAND[kind];
            const report = pinned(
              cx.report(span, message).shorterFirst().hint("This is several code points, and the class matches each one separately."),
            );
            let reportLives = true;
            try {
              if (kind === SURROGATE_PAIR_WITHOUT_U_FLAG) {
                reportLives = false;
                report.suggest(SUGGEST_UNICODE_FLAG, unicodeFixer).drop();
              }
            } finally {
              if (reportLives) report.drop();
            }
          }
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoMisleadingCharacterClass {
    "use inline";
    return new NoMisleadingCharacterClass(objectBoolOr(optionsObject(options, 0), "allowEscape", false));
  }

  start(given: File): Pinned<Vec<Expr>> | null {
    return new Vec<Expr>();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoMisleadingCharacterClass, Pinned<Vec<Expr>>>>): void {
    const regex = e.asRegex();
    if (regex !== null && mayBeMisleading(regex.pattern())) cx.state.push(e);
  }

  finish(cx: Pinned<Cx<NoMisleadingCharacterClass, Pinned<Vec<Expr>>>>): void {
    const file = cx.base.file;
    const references = pinned(ReferenceTracker.new(file).iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP))));
    const scope = references.length !== 0 ? fileScope(file) : null;
    const ecmaVersion = file.language.ecmaVersion;
    // The literals whose flags are replaced by the ones passed to `RegExp`.
    const checkedPatternNodes = pinned(IdSet.new<Expr>());
    for (const reference of references.all()) {
      const refNode = reference.expr();
      const call = reference.getCall();
      if (!(refNode !== null && call !== null)) continue;
      const args = call.args();
      const patternNode = args.first(Expr);
      if (patternNode === null) continue;
      const flagsNode = args.get(1, Expr);
      const kind = patternNode.kind();
      if (kind.kind === ExprKindTag.Regex && flagsNode === null) continue;
      let pattern: Cow<Bytes, Pinned<Buf>>;
      if (kind.kind === ExprKindTag.Regex && flagsNode !== null) {
        const literal = kind.value;
        checkedPatternNodes.insert(patternNode);
        pattern = { kind: CowKind.Borrowed, value: literal.pattern() };
      } else {
        if (file.language.isOxlint && !oxlintCanRead(patternNode)) continue;
        const value = getStaticValue(patternNode, scope);
        if (value === null || (value !== null && value.kind === StaticValueKind.Regex)) continue;
        const pattern2 = staticValueToJsString(value);
        if (pattern2 !== null) pattern = pattern2;
        else continue;
      }
      const pattern2 = pattern;
      let flags: Cow<Bytes, Pinned<Buf>>;
      if (flagsNode === null) {
        flags = { kind: CowKind.Borrowed, value: NOTHING };
      } else if (flagsNode !== null && file.language.isOxlint && !oxlintCanRead(flagsNode)) {
        // oxlint treats flags it can't read as absent, except for a template with substitutions.
        const kind = flagsNode.skipTypeWrappers().kind();
        const patternNodeKind = patternNode.kind();
        if (kind.kind === ExprKindTag.Template) continue;
        if (patternNodeKind.kind === ExprKindTag.Regex) {
          const literal = patternNodeKind.value;
          flags = { kind: CowKind.Borrowed, value: literal.flags() };
        } else {
          flags = { kind: CowKind.Borrowed, value: NOTHING };
        }
      } else {
        if (flagsNode === null) unreachable();
        const flags2 = getStringIfConstant(flagsNode, scope);
        if (flags2 !== null) flags = flags2;
        else continue;
      }
      // The result is the same for every reported character.
      let isValid: boolean | null = null as boolean | null;
      const unicodeFixer = (fixer: File): Pinned<Fix> | null => {
        if (isValid === null) {
          isValid = null;
          isValid = isValidWithUnicodeFlag(ecmaVersion, cowDeref_U8s(pattern2), UnicodeFlag.U);
        }
        if (!isValid!) return null;
        if (flagsNode === null) {
          // The last token is the closing parenthesis.
          const iterator = pinned(tokensIn(file, refNode));
          let penultimateToken: TokensToken | null = null;
          let count = 0;
          for (let next = iterator.nextBack(); next !== null; next = iterator.nextBack()) {
            if (!(count++ >= 1)) continue;
            penultimateToken = next;
            break;
          }
          if (penultimateToken === null) return null;
          const argument = isCommaToken(penultimateToken) ? ' "u",' : ', "u"';
          return pinned(fixerInsertAfter(fixer, penultimateToken, argument));
        }
        const tag = flagsNode.tag();
        return tag === ExprTag.String || tag === ExprTag.Template
          ? pinned(fixerInsertBefore(fixer, Span.empty((flagsNode.span().end - 1) >>> 0), "u"))
          : null;
      };
      // oxlint finds the characters in the source text under an `as`.
      const sourceNode = (file.language.isOxlint as boolean) ? patternNode.skipTypeWrappers() : patternNode;
      this.verify(sourceNode, cowDeref_U8s(pattern2), cowDeref_U8s(flags), unicodeFixer, cx);
    }
    for (const e of cx.state.taken().all()) {
      const literal = e.asRegex();
      if (literal !== null && !checkedPatternNodes.contains(e)) {
        let isValid: boolean | null = null as boolean | null;
        const unicodeFixer = (fixer: File): Pinned<Fix> | null => {
          if (isValid === null) {
            isValid = null;
            const pattern = literal.pattern();
            isValid = isValidWithUnicodeFlag(ecmaVersion, pattern, UnicodeFlag.U);
          }
          return isValid! ? pinned(fixerInsertAfter(fixer, e, "u")) : null;
        };
        this.verify(e, literal.pattern(), literal.flags(), unicodeFixer, cx);
      }
    }
  }
}

const SUGGEST_UNICODE_FLAG: Message = Message.new("suggestUnicodeFlag", "Add unicode 'u' flag to regex.");
const SURROGATE_PAIR_WITHOUT_U_FLAG: usize = 0;
const SURROGATE_PAIR: usize = 1;
const COMBINING_CLASS: usize = 2;
const EMOJI_MODIFIER: usize = 3;
const REGIONAL_INDICATOR_SYMBOL: usize = 4;
const ZWJ: usize = 5;
const ZERO_WIDTH_JOINER: u32 = 8205;
const TRACE_MAP: TraceMap = TraceMap.new([["RegExp", TRACE_MAP_EMPTY_Unit.withCall(true).withConstruct(true)]]);

function valueOf(char: Node): u32 {
  return char.character() ?? 0;
}

/**
 * True if `pattern` could have anything to report: it has a class, and a character beyond U+00FF, written either
 * literally or as `\u..`.
 */
function mayBeMisleading(pattern: Bytes): boolean {
  return containsChar(pattern, ch("[")) && (firstNonAscii(pattern) !== null || contains(pattern, letters("\\u")));
}

/** ESLint's `isUnicodeCodePointEscape`: `\u{..}` */
function isUnicodeCodePointEscape(char: Node): boolean {
  const rest = stripPrefix(char.raw(), "\\u{");
  const digits = rest !== null ? stripSuffix(rest, "}") : null;
  return digits !== null && digits.length !== 0 && digits.every(x => isAsciiHexDigit(x));
}

/** The combining character blocks that oxlint knows. */
function isCombiningCharacterForOxlint(value: u32): boolean {
  if (
    (value >= 0x300 && value <= 879) ||
    (value >= 6832 && value <= 6911) ||
    (value >= 7616 && value <= 7679) ||
    (value >= 8400 && value <= 8447) ||
    (value >= 65024 && value <= 65039) ||
    (value >= 65056 && value <= 65071) ||
    (value >= 0xe0100 && value <= 0xe01ef)
  )
    return true;
  return false;
}

/**
 * ESLint's `findCharacterSequences`, for all kinds at once. In `chars`, the characters that shouldn't be flagged are
 * `null`.
 */
function findCharacterSequences(
  chars: Lasting<(Node | null)[]>,
  unfilteredChars: Lasting<Node[]>,
  found: Lasting<Pinned<Vec<[Node, Node]>>[]>,
  isOxlint: boolean,
): void {
  const isCombiningCharacter2 = isOxlint ? isCombiningCharacterForOxlint : isCombiningCharacter;
  let zwjSequence: [Node, Node] | null = null as [Node, Node] | null;
  const end = chars.length;
  for (let index = 1; index < end; index++) {
    const char = index < chars.length ? chars[index] : null;
    if (char === null) continue;
    const tail = valueOf(char);
    // The base character counts even if it is escaped.
    if (isCombiningCharacter2(tail)) {
      const at = index - 1;
      if (at < unfilteredChars.length) {
        const previous = unfilteredChars[at];
        if (!isCombiningCharacter2(valueOf(previous))) found[COMBINING_CLASS].push([previous, char]);
      }
    }
    const at = index - 1;
    const previous = at < chars.length ? chars[at] : null;
    if (previous === null) continue;
    const previousValue = valueOf(previous);
    if (isSurrogatePair(previousValue, tail)) {
      const isEscaped = isUnicodeCodePointEscape(previous) || isUnicodeCodePointEscape(char);
      const kind = isEscaped ? SURROGATE_PAIR : SURROGATE_PAIR_WITHOUT_U_FLAG;
      found[kind].push([previous, char]);
    }
    if (isEmojiModifier(tail) && !isEmojiModifier(previousValue)) found[EMOJI_MODIFIER].push([previous, char]);
    if (isRegionalIndicatorSymbol(tail) && isRegionalIndicatorSymbol(previousValue))
      found[REGIONAL_INDICATOR_SYMBOL].push([previous, char]);
    if (tail === ZERO_WIDTH_JOINER && previousValue !== ZERO_WIDTH_JOINER) {
      const at = index + 1;
      const next = at < chars.length ? chars[at] : null;
      if (next !== null && valueOf(next) !== ZERO_WIDTH_JOINER) {
        const finished = zwjSequence;
        if (finished !== null) {
          const [first, last] = finished;
          if (last.eq(previous) && !isOxlint) {
            // oxlint reports each joiner with the characters before and after it.
            zwjSequence = [first, next];
            continue;
          }
        }
        if (finished !== null) {
          found[ZWJ].push(finished);
          zwjSequence = [previous, next];
        } else {
          zwjSequence = [previous, next];
        }
      }
    }
  }
  const list = found[ZWJ];
  if (zwjSequence !== null) list.push(zwjSequence);
}

/**
 * ESLint's `checkForAcceptableEscape`: true if `source`, the source text of the character `value`, is an escape
 * sequence other than backslashes before the character itself.
 */
function checkForAcceptableEscape(value: u32, source: Bytes): boolean {
  let count = 0;
  for (const item of source) {
    if (item !== ch("\\")) break;
    count++;
  }
  if (count === 0) return false;
  // `/(?<=^\\+).$/su`
  const rest = count <= source.length ? cut(source, count) : NOTHING;
  let escaped: u32 | null;
  if (rest.length === 0) {
    escaped = count > 1 ? 92 : null;
  } else if (rest.length === 2 && rest[0] >= 240) {
    // The first half of a character outside the BMP, which can only represent itself.
    escaped = value;
  } else {
    let iterator = wtf8Codepoints(rest);
    const all = pinned(new Vec<u32>());
    for (;;) {
      const ref = new Ref<Wtf8Codepoints>(iterator);
      const result = wtf8CodepointsNext(ref);
      iterator = ref.value;
      if (result === null) break;
      all.push(result[1]);
    }
    let codePoints = all.all();
    const left = codePoints;
    if (left.length > 0) codePoints = subarray(left, 1);
    if (left.length > 0) {
      const left2 = codePoints;
      if (left2.length > 0) codePoints = subarray(left2, 1);
      escaped = left2.length === 0 ? left[0] : null;
    } else {
      escaped = null;
    }
  }
  return escaped !== value;
}

/**
 * True if `unit`'s source text in `literal` ends with a character outside the BMP. Then `unit` is one half of it, and
 * the other half has the same source text.
 */
function isHalfOfCharacter(literal: Bytes, unit: CharInfo): boolean {
  "use inline";
  if (!(unit.end >= (unit.start + 4) >>> 0)) return false;
  const at = unit.end - 4;
  return at < literal.length && literal[at] >= 240;
}

/** ESLint's `codeUnit.start`. The position between a character's halves is its offset plus 2, as in `regex::ast`. */
function startOfUnit(literal: Bytes, unit: CharInfo): u32 {
  if (unit.codeUnit >= 56320 && unit.codeUnit <= 57343 && isHalfOfCharacter(literal, unit)) return (unit.end - 2) >>> 0;
  return unit.start;
}

/** ESLint's `codeUnit.end`. */
function endOfUnit(literal: Bytes, unit: CharInfo): u32 {
  if (unit.codeUnit >= 55296 && unit.codeUnit <= 56319 && isHalfOfCharacter(literal, unit)) return (unit.end - 2) >>> 0;
  return unit.end;
}

/**
 * TODO(api): replace by integrator::File::position, once it accepts the offset of a character outside the BMP plus 2
 * as the position between its two UTF-16 code units. It does with plus 1.
 */
function reportableOffset(text: Bytes, offset: u32): u32 {
  const start: usize | null = offset >= 2 ? offset - 2 : null;
  const x: u8 | null = start !== null ? (start < text.length ? text[start] : null) : null;
  const isBetweenHalves = x !== null && x >= 240;
  return (offset - bitOf(isBetweenHalves)) >>> 0;
}

const enum LiteralKind {
  Regex,
  String,
  /** Without substitutions. */
  Template,
}

/** The node whose value is a pattern. */
class PatternNode implements Value {
  constructor(
    readonly node: Expr,
    /** `null` if the source location of the pattern's characters isn't known. */
    readonly literal: LiteralKind | null,
    public codeUnits: Pinned<Vec<CharInfo>> | null,
  ) {}

  static new(node: Expr): PatternNode {
    const kind = node.kind();
    let literal: LiteralKind | null;
    switch (kind.kind) {
      case ExprKindTag.Regex:
        literal = LiteralKind.Regex;
        break;
      case ExprKindTag.String:
        literal = LiteralKind.String;
        break;
      case ExprKindTag.Template: {
        const template = kind.value;
        if (template.getExprs().isEmpty(Expr)) {
          literal = LiteralKind.Template;
          break;
        }
        literal = null;
        break;
      }
      default:
        literal = null;
    }
    return new PatternNode(node, literal, null);
  }

  /** Returns the source range of the characters from `first` to `last`, relative to the start of the node. */
  rangeOf(this: Pinned<PatternNode>, first: Node, last: Node): [u32, u32] | null {
    const literal2 = this.literal;
    if (literal2 === null) return null;
    let parse: (a: Bytes) => Pinned<Vec<CharInfo>>;
    switch (literal2) {
      case LiteralKind.Regex:
        // Skip the slash.
        return [(first.start() + 1) >>> 0, (last.end() + 1) >>> 0];
      case LiteralKind.String:
        parse = (a: Bytes): Pinned<Vec<CharInfo>> => {
          return parseStringLiteral(a);
        };
        break;
      default:
        parse = (a: Bytes): Pinned<Vec<CharInfo>> => {
          return parseTemplateToken(a);
        };
        break;
    }
    const literal = this.node.text();
    this.codeUnits ??= parse(literal);
    const codeUnits = this.codeUnits;
    const at = first.utf16Start();
    if (at >= codeUnits.length) return null;
    const firstCodeUnit = codeUnits.room[at];
    const utf16End = last.utf16End();
    if (utf16End < 1) return null;
    const at2 = utf16End - 1;
    if (at2 >= codeUnits.length) return null;
    const lastCodeUnit = codeUnits.room[at2];
    return [startOfUnit(literal, firstCodeUnit), endOfUnit(literal, lastCodeUnit)];
  }

  /** ESLint's `isAcceptableEscapeSequence` */
  isAcceptableEscapeSequence(this: Pinned<PatternNode>, char: Node): boolean {
    const rangeOf = this.rangeOf(char, char);
    if (rangeOf === null) return false;
    const all = this.node.text();
    const [from, to] = rangeOf;
    const source = from <= to && to <= all.length ? cut(all, from, to) : NOTHING;
    return checkForAcceptableEscape(valueOf(char), source);
  }
}

/**
 * oxlint reads a pattern that's a string or a template without substitutions, but not the value of `String.raw` or of
 * a constant.
 */
function oxlintCanRead(pattern: Expr): boolean {
  const kind = pattern.skipTypeWrappers().kind();
  if (kind.kind === ExprKindTag.String) return true;
  if (kind.kind === ExprKindTag.Template) return kind.value.getExprs().isEmpty(Expr);
  return false;
}
