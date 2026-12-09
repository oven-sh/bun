"use on demand";
"use among threads";
import { repeated, trimAsciiEnd, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiHexDigit, isSame, kept, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf, wrappingSub } from "../../../../rust/core.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { allFrom, both } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, reversePart } from "../../../../rust/vec.ts";
import { Wide } from "../../../../rust/wide.ts";
import { bitOf, ch, clz64, ctz64, int, letters, load64, subarray, u64, wrapU64 } from "dough";
import { formatTrimmedNumber } from "../../../ahead.ts";
import { contains, containsChar, immutableCountChar, indexOf, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { type ScannerStops, byteBits, stopsBlock, stopsNext } from "../../../model/highway.ts";

const BYTES_1: Bytes = letters(
  "\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0002\u0001\u0001\u0000\u0002\u0002\u0001\u0000\u0000\u0002\u0002\u0000\u0002\u0004\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0000\u0000\u0002\u0002\b\u0002\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0001\u0000\u0002\u0000\u0001\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0000\u0002\b\u0000\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001",
);

const BYTES_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_2: Bytes = letters(
  "\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0003\u0001\u0001\u0001\u0001\u0003\u0001\u0001\u0001\u0003\u0003\u0001\u0003\u0007\u0001\u0005\u0005\u0005\u0005\u0005\u0005\u0005\u0005\u0005\u0005\u0001\u0001\u0003\u0003\u0003\u0003\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0003\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001\u0001",
);

const FIRST_BYTES: Lasting<u64[]> = [
  0n,
  255n,
  0xffffn,
  0xffffffn,
  0xffffffffn,
  0xffffffffffn,
  0xffffffffffffn,
  0xffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
];

const FIRST_BYTES_AT_HAND: Inline<Lasting<u64[]>, 65> = FIRST_BYTES.slice();

/** More whitespace may hide a line break. */
const UNCLEAR_GAP: u8 = 64;

export const NEWLINE_BEFORE: u8 = 4;

/** Something else is. */
const OTHER_GAP: u8 = 2;

/** One space is between it and the previous token. */
const SPACE: u8 = 1;

/**
 * `[first, second]`: the bits that the entries for the two bytes after a token have in common are traits of the next
 * token.
 */
const GAP_AFTER: [Bytes, Bytes] = ((): [Bytes, Bytes] => {
  const table: [Bytes, Bytes] = [zeros(256), repeated(~UNCLEAR_GAP & 255, 256)];
  table[0][10] = NEWLINE_BEFORE | OTHER_GAP;
  table[0][32] = SPACE | UNCLEAR_GAP;
  table[0][9] = UNCLEAR_GAP << 1;
  table[1][10] = ~SPACE & 255;
  table[1][32] = ~SPACE & 255;
  table[1][9] = ~SPACE & 255;
  return [kept(table[0]), kept(table[1])];
})();

const GAP_AFTER_0_AT_HAND: Inline<Bytes, 256> = GAP_AFTER[0].slice();
const GAP_AFTER_1_AT_HAND: Inline<Bytes, 256> = GAP_AFTER[1].slice();

const IS_NAME_PART: Lasting<boolean[]> = [
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  true,
  false,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
  false,
];

const IS_NAME_PART_AT_HAND: Inline<Lasting<boolean[]>, 256> = IS_NAME_PART.slice();

const KEYS: Lasting<u64[]> = [
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x7265707573n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x7463617274736261n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x726f737365636361n,
  26217n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x7463656a626fn,
  0x74726f707865n,
  0x726576656en,
  0x6d6f7266n,
  0x797274n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x65707974n,
  0x7265676775626564n,
  0xffffffffffffffffn,
  0x65726975716572n,
  0xffffffffffffffffn,
  0x6c6c756en,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  28516n,
  0xffffffffffffffffn,
  0x74756fn,
  0x6b61657262n,
  0xffffffffffffffffn,
  0x68746977n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6863746163n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x77656en,
  0xffffffffffffffffn,
  0x65736c65n,
  0x7373616c63n,
  0x65746365746f7270n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6e7275746572n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6574656c6564n,
  0x656e696665646e75n,
  0x657571696e75n,
  0x686374697773n,
  0x6e776f6e6b6e75n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6361667265746e69n,
  0x65636e6174736e69n,
  0x7265626d756en,
  0x656469727265766fn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6569667369746173n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x646c656979n,
  0x6567616b636170n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x74736e6f63n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x726f66n,
  0x73646e65747865n,
  0x7469617761n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x7265666e69n,
  0x6c6f626d7973n,
  0x65736163n,
  0x666f65707974n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x65757274n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6572616c636564n,
  0x796c6e6f64616572n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x746c7561666564n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x64696f76n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x666f79656bn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x63617073656d616en,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x65736c6166n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x676e697375n,
  0xffffffffffffffffn,
  0x6e656d656c706d69n,
  0xffffffffffffffffn,
  26223n,
  0xffffffffffffffffn,
  0x6c617665n,
  0x74656cn,
  0x636e797361n,
  0xffffffffffffffffn,
  0x726176n,
  0xffffffffffffffffn,
  0x6e656e6f706d6f63n,
  0x746e656d75677261n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x63757274736e6f63n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6d756e65n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x746e69676962n,
  29537n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  28265n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x776f726874n,
  0x73696874n,
  29545n,
  0x676e69727473n,
  0xffffffffffffffffn,
  0x656c75646f6dn,
  0xffffffffffffffffn,
  0x796c6c616e6966n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x63696c627570n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x73747265737361n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x6e6f6974636e7566n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x636974617473n,
  0xffffffffffffffffn,
  0x746567n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x74726f706d69n,
  0x6c61626f6c67n,
  0xffffffffffffffffn,
  0x65756e69746e6f63n,
  0xffffffffffffffffn,
  0x6e61656c6f6f62n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x746573n,
  0xffffffffffffffffn,
  0x69736e6972746e69n,
  0x6b6f6f68n,
  0x65746176697270n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x796e61n,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0xffffffffffffffffn,
  0x656c696877n,
];

const LEXER_KEYS_AT_HAND: Inline<Lasting<u64[]>, 256> = KEYS.slice();

/**
 * `[first, second]`: a token needs a closer look if the entries for its first byte and the one after it have a bit in
 * common.
 */
const NEEDS_LOOK: [Bytes, Bytes] = [kept(BYTES_1), kept(BYTES_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_1_2)];

const NEEDS_LOOK_0_AT_HAND: Inline<Bytes, 256> = NEEDS_LOOK[0].slice();
const NEEDS_LOOK_1_AT_HAND: Inline<Bytes, 256> = NEEDS_LOOK[1].slice();

export const enum T {
  Unknown,
  Eof,
  OpenBrace,
  CloseBrace,
  OpenParen,
  CloseParen,
  OpenBracket,
  CloseBracket,
  Dot,
  DotDotDot,
  Semicolon,
  Comma,
  Question,
  QuestionDot,
  Colon,
  Arrow,
  At,
  Bang,
  Tilde,
  PlusPlus,
  MinusMinus,
  Eq,
  PlusEq,
  MinusEq,
  StarEq,
  StarStarEq,
  SlashEq,
  PercentEq,
  ShlEq,
  ShrEq,
  UShrEq,
  AmpEq,
  BarEq,
  CaretEq,
  AmpAmpEq,
  BarBarEq,
  QuestionQuestionEq,
  QuestionQuestion,
  BarBar,
  AmpAmp,
  Bar,
  Caret,
  Amp,
  EqEq,
  BangEq,
  EqEqEq,
  BangEqEq,
  Lt,
  Gt,
  LtEq,
  GtEq,
  Shl,
  Shr,
  UShr,
  Plus,
  Minus,
  Star,
  Slash,
  Percent,
  StarStar,
  Num,
  BigInt,
  Str,
  Regex,
  Template,
  TemplateHead,
  PrivateName,
  JsxText,
  Ident,
  Abstract,
  Accessor,
  Any,
  As,
  Asserts,
  Async,
  Bigint,
  Boolean,
  Component,
  Constructor,
  Declare,
  Eval,
  From,
  Get,
  Global,
  Hook,
  Infer,
  Intrinsic,
  Is,
  Keyof,
  Module,
  Namespace,
  Never,
  Number,
  Object,
  Of,
  Out,
  Override,
  Readonly,
  Require,
  Satisfies,
  Set,
  String,
  Symbol,
  Type,
  Undefined,
  Unique,
  UnknownWord,
  Using,
  Arguments,
  Await,
  Implements,
  Interface,
  Let,
  Package,
  Private,
  Protected,
  Public,
  Static,
  Yield,
  Break,
  Case,
  Catch,
  Class,
  Const,
  Continue,
  Debugger,
  Default,
  Delete,
  Do,
  Else,
  Enum,
  Export,
  Extends,
  False,
  Finally,
  For,
  Function,
  If,
  Import,
  In,
  Instanceof,
  New,
  Null,
  Return,
  Super,
  Switch,
  This,
  Throw,
  True,
  Try,
  Typeof,
  Var,
  Void,
  While,
  With,
}

/** The token that a byte is or starts, unless `NEEDS_LOOK` says otherwise. */
const TOKEN_OF_BYTE: Lasting<T[]> = [
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Bang,
  T.Unknown,
  T.Unknown,
  T.Ident,
  T.Percent,
  T.Amp,
  T.Unknown,
  T.OpenParen,
  T.CloseParen,
  T.Star,
  T.Plus,
  T.Comma,
  T.Minus,
  T.Dot,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Colon,
  T.Semicolon,
  T.Lt,
  T.Eq,
  T.Gt,
  T.Question,
  T.At,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.OpenBracket,
  T.Unknown,
  T.CloseBracket,
  T.Caret,
  T.Ident,
  T.Unknown,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.Ident,
  T.OpenBrace,
  T.Bar,
  T.CloseBrace,
  T.Tilde,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
];

const TOKEN_OF_BYTE_AT_HAND: Inline<Lasting<T[]>, 256> = TOKEN_OF_BYTE.slice();

const WORD_TOKENS: Lasting<T[]> = [
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Super,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Abstract,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Accessor,
  T.If,
  T.Unknown,
  T.Unknown,
  T.Object,
  T.Export,
  T.Never,
  T.From,
  T.Try,
  T.Unknown,
  T.Unknown,
  T.Type,
  T.Debugger,
  T.Unknown,
  T.Require,
  T.Unknown,
  T.Null,
  T.Unknown,
  T.Unknown,
  T.Do,
  T.Unknown,
  T.Out,
  T.Break,
  T.Unknown,
  T.With,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Catch,
  T.Unknown,
  T.Unknown,
  T.New,
  T.Unknown,
  T.Else,
  T.Class,
  T.Protected,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Return,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Delete,
  T.Undefined,
  T.Unique,
  T.Switch,
  T.UnknownWord,
  T.Unknown,
  T.Unknown,
  T.Interface,
  T.Instanceof,
  T.Number,
  T.Override,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Satisfies,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Yield,
  T.Package,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Const,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.For,
  T.Extends,
  T.Await,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Infer,
  T.Symbol,
  T.Case,
  T.Typeof,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.True,
  T.Unknown,
  T.Unknown,
  T.Declare,
  T.Readonly,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Default,
  T.Unknown,
  T.Unknown,
  T.Void,
  T.Unknown,
  T.Unknown,
  T.Keyof,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Namespace,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.False,
  T.Unknown,
  T.Unknown,
  T.Using,
  T.Unknown,
  T.Implements,
  T.Unknown,
  T.Of,
  T.Unknown,
  T.Eval,
  T.Let,
  T.Async,
  T.Unknown,
  T.Var,
  T.Unknown,
  T.Component,
  T.Arguments,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Constructor,
  T.Unknown,
  T.Unknown,
  T.Enum,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Bigint,
  T.As,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.In,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Throw,
  T.This,
  T.Is,
  T.String,
  T.Unknown,
  T.Module,
  T.Unknown,
  T.Finally,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Public,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Asserts,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Function,
  T.Unknown,
  T.Unknown,
  T.Static,
  T.Unknown,
  T.Get,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Import,
  T.Global,
  T.Unknown,
  T.Continue,
  T.Unknown,
  T.Boolean,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Set,
  T.Unknown,
  T.Intrinsic,
  T.Hook,
  T.Private,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Any,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.Unknown,
  T.While,
];

const WORD_TOKENS_AT_HAND: Inline<Lasting<T[]>, 256> = WORD_TOKENS.slice();

function tCmp(self: T, other: T): int {
  return orderOf(self, other);
}

const WORDS: Lasting<[Bytes, T][]> = [
  [letters("abstract"), T.Abstract],
  [letters("accessor"), T.Accessor],
  [letters("any"), T.Any],
  [letters("as"), T.As],
  [letters("asserts"), T.Asserts],
  [letters("async"), T.Async],
  [letters("bigint"), T.Bigint],
  [letters("boolean"), T.Boolean],
  [letters("component"), T.Component],
  [letters("constructor"), T.Constructor],
  [letters("declare"), T.Declare],
  [letters("eval"), T.Eval],
  [letters("from"), T.From],
  [letters("get"), T.Get],
  [letters("global"), T.Global],
  [letters("hook"), T.Hook],
  [letters("infer"), T.Infer],
  [letters("intrinsic"), T.Intrinsic],
  [letters("is"), T.Is],
  [letters("keyof"), T.Keyof],
  [letters("module"), T.Module],
  [letters("namespace"), T.Namespace],
  [letters("never"), T.Never],
  [letters("number"), T.Number],
  [letters("object"), T.Object],
  [letters("of"), T.Of],
  [letters("out"), T.Out],
  [letters("override"), T.Override],
  [letters("readonly"), T.Readonly],
  [letters("require"), T.Require],
  [letters("satisfies"), T.Satisfies],
  [letters("set"), T.Set],
  [letters("string"), T.String],
  [letters("symbol"), T.Symbol],
  [letters("type"), T.Type],
  [letters("undefined"), T.Undefined],
  [letters("unique"), T.Unique],
  [letters("unknown"), T.UnknownWord],
  [letters("using"), T.Using],
  [letters("arguments"), T.Arguments],
  [letters("await"), T.Await],
  [letters("implements"), T.Implements],
  [letters("interface"), T.Interface],
  [letters("let"), T.Let],
  [letters("package"), T.Package],
  [letters("private"), T.Private],
  [letters("protected"), T.Protected],
  [letters("public"), T.Public],
  [letters("static"), T.Static],
  [letters("yield"), T.Yield],
  [letters("break"), T.Break],
  [letters("case"), T.Case],
  [letters("catch"), T.Catch],
  [letters("class"), T.Class],
  [letters("const"), T.Const],
  [letters("continue"), T.Continue],
  [letters("debugger"), T.Debugger],
  [letters("default"), T.Default],
  [letters("delete"), T.Delete],
  [letters("do"), T.Do],
  [letters("else"), T.Else],
  [letters("enum"), T.Enum],
  [letters("export"), T.Export],
  [letters("extends"), T.Extends],
  [letters("false"), T.False],
  [letters("finally"), T.Finally],
  [letters("for"), T.For],
  [letters("function"), T.Function],
  [letters("if"), T.If],
  [letters("import"), T.Import],
  [letters("in"), T.In],
  [letters("instanceof"), T.Instanceof],
  [letters("new"), T.New],
  [letters("null"), T.Null],
  [letters("return"), T.Return],
  [letters("super"), T.Super],
  [letters("switch"), T.Switch],
  [letters("this"), T.This],
  [letters("throw"), T.Throw],
  [letters("true"), T.True],
  [letters("try"), T.Try],
  [letters("typeof"), T.Typeof],
  [letters("var"), T.Var],
  [letters("void"), T.Void],
  [letters("while"), T.While],
  [letters("with"), T.With],
];

/** Can follow a `.` or be the key of a property. */
export function tIsWord(self: T): boolean {
  return tCmp(self, T.Ident) >= 0;
}

/** Can be the name of a variable anywhere. */
export function tIsIdentifier(self: T): boolean {
  "use inline";
  return tCmp(T.Ident, self) <= 0 && tCmp(self, T.Using) <= 0;
}

/** No expression continues with it. */
export function tEndsExpression(self: T): boolean {
  "use inline";
  switch (self) {
    case T.CloseBrace:
    case T.CloseParen:
    case T.CloseBracket:
    case T.Semicolon:
    case T.Comma:
    case T.Colon:
      return true;
    default:
      return false;
  }
}

export function tIsAssignment(self: T): boolean {
  "use inline";
  return tCmp(T.Eq, self) <= 0 && tCmp(self, T.QuestionQuestionEq) <= 0;
}

/** The first 8 bytes of `word` */
function keyOf(word: Bytes): u64 {
  "use inline";
  let key: u64 = 0n;
  let i: usize = 0;
  while (i < word.length && i < 8) {
    key |= wrapU64(u64(word[i]) << u64(8 * i));
    i++;
  }
  return key;
}

/** A perfect hash */
function slot(key: u64): usize {
  "use inline";
  return int(wrapU64(key * 0xc1345b8ae61306edn) >> 56n);
}

/** `word` starts with the same 8 bytes as the keyword `token`. */
function longWord(word: Bytes, token: T): T {
  "use cold";
  const at = wrappingSub(token, 69);
  if (at < WORDS.length) {
    const keyword = WORDS[at][0];
    if (isSame(keyword, word)) return token;
  }
  return T.Ident;
}

const CLOSING: u8 = 8;

function isNamePart(c: u8): boolean {
  return IS_NAME_PART_AT_HAND[c];
}

/** True if the word at `start` isn't a keyword of any kind, or is `this`. */
export function isPlainNameAt(src: Bytes, start: usize): boolean {
  const rest = start <= src.length ? cut(src, start) : NOTHING;
  let count = 0;
  for (const item of rest) {
    if (!isNamePart(item)) break;
    count++;
  }
  const word = count <= rest.length ? cut(rest, 0, count) : NOTHING;
  const key = keyOf(word);
  if (LEXER_KEYS_AT_HAND[slot(key)] !== key) return true;
  const longWord2 = longWord(word, WORD_TOKENS_AT_HAND[slot(key)]);
  return longWord2 === T.Ident || longWord2 === T.This;
}

export class Comment implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly isLine: boolean,
    /** Only whitespace is before it on its line. */
    readonly isFirstOnLine: boolean,
  ) {}
}

const GAP: u8 = SPACE | OTHER_GAP;
const COMMENT_BEFORE: u8 = 8;
const MULTILINE: u8 = 16;

/** A string with a backslash, or a template with an escape that only a tag allows. */
export const ESCAPE: u8 = 32;

/** It has a character that isn't one column wide, or it's a number that isn't just digits. */
export const UNUSUAL: u8 = 64;

/** What's printed between two tokens that are on the same line. */
export const enum Gap {
  None,
  Space,
  /** It's up to the other token. */
  Open = 4,
}

class Token implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly token: T,
    readonly traits: u8,
  ) {}
}

const TOKEN_NONE: Token = new Token(/* start */ 0, /* end */ 0, /* token */ T.Unknown, /* traits */ 0);

/** One bit for each of 64 bytes */
class Block implements Value {
  constructor(
    /** A token or comment can start here. */
    readonly starts: u64,
    readonly isNotName: u64,
  ) {}
}

/** What a parser that goes back has to restore. */
export class Position implements Value {
  constructor(
    public token: T,
    public traits: u8,
    public start: u32,
    public end: u32,
    public prevEnd: u32,
    /** There's no line break between this offset and `prevEnd`, and it's after the start of a token before one. */
    public prevLine: u32,
    /** The same for comments. */
    public prevComment: u32,
    /** The same for what may not be printed as it is. See `ODD`. */
    public prevOdd: u32,
    /** What the previous token is followed by. */
    public gap: Gap,
    /** The index of the next token. */
    public next: u32,
  ) {}

  copy(): Position {
    return new Position(
      this.token,
      this.traits,
      this.start,
      this.end,
      this.prevEnd,
      this.prevLine,
      this.prevComment,
      this.prevOdd,
      this.gap,
      this.next,
    );
  }

  become(this: Pinned<Position>, other: Position): void {
    this.token = other.token;
    this.traits = other.traits;
    this.start = other.start;
    this.end = other.end;
    this.prevEnd = other.prevEnd;
    this.prevLine = other.prevLine;
    this.prevComment = other.prevComment;
    this.prevOdd = other.prevOdd;
    this.gap = other.gap;
    this.next = other.next;
  }
}

export class Buffers implements Value {
  constructor(
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    readonly blocks: Inline<Pinned<Vec<Block>>>,
    readonly lineFeeds: Inline<Pinned<Vec<u64>>>,
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    readonly wideLines: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly longLines: Inline<Pinned<Vec<[u32, u32]>>>,
  ) {}

  moved(): Buffers {
    return new Buffers(
      this.tokens.moved(),
      this.blocks.moved(),
      this.lineFeeds.moved(),
      this.comments.moved(),
      this.wideLines.moved(),
      this.longLines.moved(),
    );
  }

  become(this: Pinned<Buffers>, other: Buffers): void {
    this.tokens.become(other.tokens);
    this.blocks.become(other.blocks);
    this.lineFeeds.become(other.lineFeeds);
    this.comments.become(other.comments);
    this.wideLines.become(other.wideLines);
    this.longLines.become(other.longLines);
  }

  static default(): Buffers {
    "use inline";
    return new Buffers(
      /* tokens */ new Vec<Token>(),
      /* blocks */ new Vec<Block>(),
      /* lineFeeds */ new Vec<u64>(),
      /* comments */ new Vec<Comment>(),
      /* wideLines */ new Vec<[u32, u32]>(),
      /* longLines */ new Vec<[u32, u32]>(),
    );
  }
}

const BATCH: usize = 64;

/** It works ahead of the parser. Where the tokens depend on the syntax, the parser has it go back. */
export class Lexer implements Value {
  constructor(
    readonly src: Bytes,
    readonly stops: ScannerStops,
    readonly at: Inline<Pinned<Position>>,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    /** The number of `tokens` that are in use. */
    public len: usize,
    readonly blocks: Inline<Pinned<Vec<Block>>>,
    readonly lineFeeds: Inline<Pinned<Vec<u64>>>,
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    /** Start and end of each line that may be wider than the limit, last to first. */
    readonly wideLines: Inline<Pinned<Vec<[u32, u32]>>>,
    /** See `Lexer.findLongLines`. */
    readonly longLines: Inline<Pinned<Vec<[u32, u32]>>>,
    /** Text can follow a `}` or `>` unless it's 0. */
    public markupDepth: u32,
    /** The tokens from this index on depend on a decision of the parser. */
    public lastRescan: u32,
    /** The number of bytes that were scanned in vain. */
    public wasted: u32,
    /** The end of the last token. */
    public scanned: u32,
    readonly lineWidth: u32,
    /** 0 if there are no tabs. */
    readonly columnsPerTab: u32,
  ) {}

  moved(): Lexer {
    return new Lexer(
      this.src,
      this.stops,
      this.at.copy(),
      this.tokens.moved(),
      this.len,
      this.blocks.moved(),
      this.lineFeeds.moved(),
      this.comments.moved(),
      this.wideLines.moved(),
      this.longLines.moved(),
      this.markupDepth,
      this.lastRescan,
      this.wasted,
      this.scanned,
      this.lineWidth,
      this.columnsPerTab,
    );
  }

  static new(src: Bytes, stops: ScannerStops, buffers: Pinned<Buffers>, lineWidth: u32, columnsPerTab: u32): Lexer {
    buffers.comments.length = 0;
    buffers.longLines.length = 0;
    buffers.wideLines.length = 0;
    byteBits(src, 10, buffers.lineFeeds);
    let wasNotName: u64 = 1n;
    buffers.blocks.length = 0;
    const all = buffers.lineFeeds.all();
    let count = 0;
    for (const item of all) {
      const i = count++;
      const isNotName = stopsBlock(stops.afterName, i);
      const isFirst: u64 = isNotName | wrapU64(isNotName << 1n) | wasNotName;
      wasNotName = isNotName >> 63n;
      buffers.blocks.push(new Block(stopsBlock(stops.afterBlanks, i) & wrapU64(~item) & isFirst, isNotName));
    }
    for (const item of [0n, 0n] as const) {
      const i = count++;
      const isNotName = stopsBlock(stops.afterName, i);
      const isFirst: u64 = isNotName | wrapU64(isNotName << 1n) | wasNotName;
      wasNotName = isNotName >> 63n;
      buffers.blocks.push(new Block(stopsBlock(stops.afterBlanks, i) & wrapU64(~item) & isFirst, isNotName));
    }
    const hashbang = startsWithText(src, "#!") ? (indexOfCharUsize(src, 10) ?? src.length) >>> 0 : 0;
    const lexer = pinned(
      new Lexer(
        src,
        stops,
        /* at */ new Position(
          /* token */ T.Unknown,
          /* traits */ 0,
          /* start */ hashbang,
          /* end */ hashbang,
          /* prevEnd */ hashbang,
          /* prevLine */ 0,
          /* prevComment */ 0,
          /* prevOdd */ 0,
          Gap.Open,
          /* next */ 0,
        ),
        buffers.tokens.moved(),
        /* len */ 0,
        buffers.blocks.moved(),
        buffers.lineFeeds.moved(),
        buffers.comments.moved(),
        buffers.wideLines.moved(),
        buffers.longLines.moved(),
        /* markupDepth */ 0,
        /* lastRescan */ 0,
        /* wasted */ 0,
        /* scanned */ hashbang,
        lineWidth,
        bitOf(containsChar(src, 9)) * columnsPerTab,
      ),
    );
    lexer.findWideLines();
    return lexer.moved();
  }

  intoBuffers(this: Pinned<Lexer>): Buffers {
    "use inline";
    return new Buffers(
      this.tokens.moved(),
      this.blocks.moved(),
      this.lineFeeds.moved(),
      this.comments.moved(),
      this.wideLines.moved(),
      this.longLines.moved(),
    );
  }

  isWide(this: Pinned<Lexer>, start: u32, end: u32): boolean {
    let width: u32 = (end - start) >>> 0;
    if (this.columnsPerTab !== 0) {
      const text = start <= end && end <= this.src.length ? cut(this.src, start, end) : NOTHING;
      const more = Math.imul(immutableCountChar(text, 9) >>> 0, this.columnsPerTab) >>> 0;
      width = (width + more) >>> 0;
    }
    return width >= this.lineWidth;
  }

  findWideLines(this: Pinned<Lexer>): void {
    const wideLines = pinned(this.wideLines.taken());
    let line: u32 = 0;
    const onlyFirstCanBeWide = this.lineWidth >= 64 && this.columnsPerTab === 0;
    const all = this.lineFeeds.all();
    for (let i = 0; i < all.length; i++) {
      let lineFeeds = all[i];
      const block = Math.imul(i >>> 0, 64) >>> 0;
      if (onlyFirstCanBeWide) {
        const end = (block + ctz64(lineFeeds)) >>> 0;
        if (both(lineFeeds !== 0n, (end - line) >>> 0 >= this.lineWidth)) wideLines.push([line, end]);
        const next = (((block + 64) >>> 0) - clz64(lineFeeds)) >>> 0;
        line = lineFeeds !== 0n ? next : line;
        continue;
      }
      while (lineFeeds !== 0n) {
        const end = (block + ctz64(lineFeeds)) >>> 0;
        lineFeeds &= wrapU64(lineFeeds - 1n);
        if (this.isWide(line, end)) wideLines.push([line, end]);
        line = (end + 1) >>> 0;
      }
    }
    reversePart(wideLines.room, 0, wideLines.length);
    this.wideLines.become(wideLines);
  }

  /**
   * Adds the start and end of the code on each line that starts before the current token and may be wider than the
   * limit.
   */
  findLongLines(this: Pinned<Lexer>): void {
    const next = this.at.start;
    while (this.wideLines.length > 0 && this.wideLines.room[this.wideLines.length - 1][0] < next) {
      const start = this.wideLines.room[this.wideLines.length - 1][0];
      let end: u32 = this.wideLines.room[this.wideLines.length - 1][1];
      if (end < next) {
        if (this.wideLines.length > 0) this.wideLines.pop();
        const before = partitionPoint(this.comments.room, 0, this.comments.length, it => it.start < end);
        if (before >= 1) {
          const at = before - 1;
          const last = at < this.comments.length ? this.comments.room[at] : null;
          if (last !== null) {
            const comment = last.end >= end && (last.isLine || last.isFirstOnLine || last.start < start) ? last : null;
            if (comment !== null) {
              const code: Bytes | null =
                start <= comment.start && comment.start <= this.src.length ? cut(this.src, start, comment.start) : null;
              end = (start + (trimAsciiEnd(code ?? NOTHING).length >>> 0)) >>> 0;
            }
          }
        }
        if (this.isWide(start, end)) this.longLines.push([start, end]);
      } else {
        this.longLines.push([start, end]);
        return;
      }
    }
  }

  /** The parser won't go back to anything before the current token. */
  forgetPast(this: Pinned<Lexer>): void {
    const next = this.at.next;
    this.longLines.length = 0;
    if (next > 4 * BATCH && next <= this.len && this.len <= this.tokens.length) {
      this.tokens.room.copyWithin(0, next, this.len);
      this.len -= next;
      this.at.next = 0;
      this.lastRescan = 0;
    }
  }

  byte(this: Pinned<Lexer>, at: usize): u8 {
    return at < this.src.length ? this.src[at] : 0;
  }

  leaveToken(this: Pinned<Lexer>, before: Gap, after: Gap): void {
    "use inline";
    const at = this.at;
    const before2 = before === Gap.Open ? at.gap : before;
    const isOdd = (at.traits & GAP) !== before2;
    at.prevOdd = isOdd ? at.start : at.prevOdd;
    at.gap = after;
    at.prevEnd = at.end;
    const hasNewline = (at.traits & NEWLINE_BEFORE) !== 0;
    at.prevLine = hasNewline ? at.start : at.prevLine;
    if ((at.traits & (COMMENT_BEFORE | MULTILINE | UNUSUAL)) !== 0) {
      if ((at.traits & UNUSUAL) !== 0) at.prevOdd = at.end;
      if ((at.traits & COMMENT_BEFORE) !== 0) at.prevComment = at.start;
      if ((at.traits & MULTILINE) !== 0) at.prevLine = at.end;
    }
  }

  upcoming(this: Pinned<Lexer>): Token {
    "use inline";
    const next = this.at.next;
    if (next >= this.len) this.scan();
    return next < this.tokens.length ? this.tokens.room[next] : TOKEN_NONE;
  }

  next(this: Pinned<Lexer>, before: Gap, after: Gap): void {
    "use inline";
    this.leaveToken(before, after);
    const token = this.upcoming();
    const at = this.at;
    at.token = token.token;
    at.traits = token.traits;
    at.start = token.start;
    at.end = token.end;
    at.next = (at.next + 1) >>> 0;
  }

  /** The next token, and whether a line break is before it. */
  peek(this: Pinned<Lexer>): [T, boolean] {
    "use inline";
    const token = this.upcoming();
    return [token.token, (token.traits & NEWLINE_BEFORE) !== 0];
  }

  /** Adds at least one token. */
  scan(this: Pinned<Lexer>): void {
    "use noinline";
    const tokens = pinned(this.tokens.taken());
    if (tokens.length < this.len + BATCH) tokens.resize(2 * (this.len + BATCH), TOKEN_NONE);
    const from = this.len;
    if (this.len <= tokens.length && tokens.length - from >= 64) {
      const out = subarray(tokens.room, from, from + 64);
      const more = this.scanInto(out);
      this.len += more;
    }
    this.tokens.become(tokens);
  }

  /** The traits of the token after `end`, as far as the whitespace there tells. */
  gapAfter(this: Pinned<Lexer>, end: usize, first: u8, second: u8): u8 {
    "use inline";
    const traits = GAP_AFTER_0_AT_HAND[first] & GAP_AFTER_1_AT_HAND[second];
    if (traits < UNCLEAR_GAP) return traits;
    return this.unclearGapAfter(end);
  }

  unclearGapAfter(this: Pinned<Lexer>, end: usize): u8 {
    "use cold";
    if (this.byte(stopsNext(this.stops.afterBlanks, end)) === 10) return OTHER_GAP | NEWLINE_BEFORE;
    return OTHER_GAP;
  }

  scanInto(this: Pinned<Lexer>, out: Lasting<Token[]>): usize {
    "use inline";
    const closing = this.markupDepth > 0 ? CLOSING : 0;
    const { scanned: from, src } = this;
    let count: usize = 0;
    let from2: usize = from;
    let traits: u8 = this.gapAfter(from2, this.byte(from2), this.byte(from2 + 1));
    const padded = zeros(136);
    let isAfterToken: boolean = true;
    for (;;) {
      const base = int(u64(from2) & wrapU64(~u64(63)) & 0x7fffffffffffn);
      const from3 = Math.trunc(from2 / 64);
      if (!(from3 <= this.blocks.length && this.blocks.length - from3 >= 2)) return count;
      const block = this.blocks.room[from3];
      const next = this.blocks.room[from3 + 1];
      let window: Bytes;
      if (base <= src.length && src.length - base >= 136) {
        const window2 = cut(src, base, base + 136);
        window = window2;
      } else {
        padded.fill(0);
        const rest = base <= src.length ? cut(src, base) : NOTHING;
        const count = Math.min(136, rest.length);
        for (let i = 0; i < count; i++) {
          const restFrom = rest[i];
          padded[i] = restFrom;
        }
        window = padded;
      }
      const isNotName: Wide = new Wide(block.isNotName, 0n).or(new Wide(next.isNotName, 0n).shl(64));
      const nameAtFrom: u64 = wrapU64(~block.isNotName) & wrapU64(u64(bitOf(isAfterToken)) << u64(from2 % 64));
      let starts: u64 = (block.starts & wrapU64(0xffffffffffffffffn << u64(from2 % 64))) | nameAtFrom;
      from2 = base + 64;
      isAfterToken = false;
      while (starts !== 0n) {
        const at = ctz64(starts);
        starts &= wrapU64(starts - 1n);
        const to = at + 8;
        const bytes: u64 = to - at >= 8 ? load64(cut(window, at, at + 8), 0) : 0n;
        const first = int(bytes & 255n);
        const second = int((bytes >> 8n) & 255n);
        const nameLen = ctz64(isNotName.shr(at).low);
        const start = base + at;
        if ((NEEDS_LOOK_0_AT_HAND[first] & (NEEDS_LOOK_1_AT_HAND[second] | closing)) !== 0 || nameLen === 64) {
          let end: usize;
          done2: {
            if (first === ch("/") && (second === ch("/") || second === ch("*"))) {
              const end2 = this.comment(start);
              if (end2 !== null) {
                const text: Bytes = start <= end2 && end2 <= src.length ? cut(src, start, end2) : NOTHING;
                traits |= COMMENT_BEFORE | OTHER_GAP;
                if (second === ch("*") && containsChar(text, 10)) traits |= NEWLINE_BEFORE;
                const more = this.gapAfter(end2, this.byte(end2), this.byte(end2 + 1));
                traits |= more;
                end = end2;
                break done2;
              }
            }
            const [token, len, more]: [T, usize, u8] = this.uncommonToken(start, first);
            const end2 = start + len;
            out[count % BATCH] = new Token(start >>> 0, end2 >>> 0, token, traits | more);
            count++;
            if (count === BATCH || this.mayBeRescanned(token, end2)) {
              this.scanned = end2 >>> 0;
              return count;
            }
            traits = this.gapAfter(end2, this.byte(end2), this.byte(end2 + 1));
            end = end2;
          }
          if (end >= from2) {
            from2 = end;
            isAfterToken = true;
            break;
          }
          const bit = wrapU64(1n << u64(end % 64));
          starts = (block.starts & wrapU64(0n - bit)) | (wrapU64(~block.isNotName) & bit);
          continue;
        }
        const key: u64 = bytes & FIRST_BYTES_AT_HAND[nameLen];
        const isKeyword = LEXER_KEYS_AT_HAND[slot(key)] === key;
        let token: T = isKeyword ? WORD_TOKENS_AT_HAND[slot(key)] : TOKEN_OF_BYTE_AT_HAND[first];
        if (both(isKeyword, nameLen >= 8)) token = longWord(cut(window, at, at + nameLen), token);
        const len = Math.max(nameLen, 1);
        out[count % BATCH] = new Token(start >>> 0, /* end */ (start + len) >>> 0, token, traits);
        count++;
        if (count === BATCH) {
          this.scanned = (start + len) >>> 0;
          return count;
        }
        traits = this.gapAfter(start + len, window[at + len], window[at + len + 1]);
      }
    }
  }

  /** True if it's likely that what follows `token`, which ends at `end`, isn't made of ordinary tokens. */
  mayBeRescanned(this: Pinned<Lexer>, token: T, end: usize): boolean {
    "use inline";
    switch (token) {
      case T.Unknown:
      case T.Eof:
      case T.TemplateHead:
      case T.CloseBrace:
      case T.Gt:
      case T.SlashEq:
        return true;
      case T.Slash: {
        const byte = this.byte(end);
        return !(byte === 32 || byte === 62);
      }
      default:
        return false;
    }
  }

  /** Returns the token, its length and its traits. */
  uncommonToken(this: Pinned<Lexer>, start: usize, c: u8): [T, usize, u8] {
    let token: T;
    let len: usize;
    matched: {
      switch (c) {
        case ch('"'):
        case ch("'"):
          return this.string(start, c);
        case ch("`"):
          return this.template(start);
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
          return this.number(start);
        case ch("."): {
          const x = this.byte(start + 1);
          const x2 = this.byte(start + 2);
          matched2: {
            switch (x) {
              case ch("0"):
              case ch("1"):
              case ch("2"):
              case ch("3"):
              case ch("4"):
              case ch("5"):
              case ch("6"):
              case ch("7"):
              case ch("8"):
              case ch("9"):
                return this.number(start);
              case ch("."):
                if (x2 === ch(".")) {
                  token = T.DotDotDot;
                  len = 3;
                  break matched2;
                }
                break;
            }
            token = T.Dot;
            len = 1;
          }
          break matched;
        }
        case ch("}"):
          token = T.CloseBrace;
          len = 1;
          break matched;
        case ch(">"):
          token = T.Gt;
          len = 1;
          break matched;
      }
      if (isNamePart(c)) {
        token = T.Ident;
        len = this.nameLen(start);
        break matched;
      }
      const operator: [T, usize] = this.operator(start, c);
      token = operator[0];
      len = operator[1];
    }
    return [token, len, 0];
  }

  /** Returns the end of the comment at `start`, or `None` if it isn't closed. */
  comment(this: Pinned<Lexer>, start: usize): usize | null {
    const from = start + 2;
    if (from > this.src.length) return null;
    const rest = cut(this.src, from);
    const isLine = this.byte(start + 1) === ch("/");
    if (start > this.src.length) return null;
    const all = this.src;
    let before: u8 | null = null;
    for (let i = start - 1; i >= 0; i--) {
      const b = all[i];
      if (!(b === 32 || b === 9)) {
        before = b;
        break;
      }
    }
    let end: usize;
    if (isLine) {
      end = start + 2 + (indexOfCharUsize(rest, 10) ?? rest.length);
    } else {
      const len = indexOf(rest, letters("*/"));
      if (len === null) {
        this.wasted = saturatingAddU32(this.wasted, rest.length >>> 0);
        return null;
      }
      end = start + 2 + len + 2;
    }
    this.comments.push(
      new Comment(start >>> 0, end >>> 0, isLine, /* isFirstOnLine */ before === null || (before !== null && before === 10)),
    );
    return end;
  }

  /** Drops the tokens after the current one. The next one is looked for from `from` on. */
  scanAgainFrom(this: Pinned<Lexer>, from: u32): void {
    this.lastRescan = this.at.next;
    this.len = this.at.next;
    const scanned = this.scanned;
    this.scanned = from;
    if (scanned !== from) {
      this.wasted = saturatingAddU32(this.wasted, Math.max(scanned - from, 0));
      while (
        (this.comments.length > 0 && this.comments.room[this.comments.length - 1].start >= from ? (() => this.comments.pop())() : null) !==
        null
      ) {}
    }
  }

  goBack(this: Pinned<Lexer>, to: Pinned<Position>): void {
    "use inline";
    this.at.become(to);
    if (this.lastRescan >= to.next) {
      this.scanAgainFrom(to.end);
    }
  }

  /** Makes the current token longer. */
  extendToken(this: Pinned<Lexer>, token: T, end: usize): void {
    const end2 = end >>> 0;
    while (this.at.end < end2) {
      const next = this.upcoming();
      if (next.end > end2 || next.start !== this.at.end) {
        this.scanAgainFrom(this.at.end);
        this.scanned = end2;
        break;
      }
      this.at.end = next.end;
      this.at.next = (this.at.next + 1) >>> 0;
    }
    this.at.token = token;
    this.at.end = end2;
  }

  /** Moves on to the token after `end`, which is at the end of a line. */
  skipTo(this: Pinned<Lexer>, end: u32): void {
    this.scanAgainFrom(this.at.end);
    this.at.end = end;
    this.at.traits |= MULTILINE;
    this.scanned = end;
    this.next(Gap.Open, Gap.Open);
  }

  nameLen(this: Pinned<Lexer>, start: usize): usize {
    "use inline";
    return stopsNext(this.stops.afterName, start) - start;
  }

  operator(this: Pinned<Lexer>, start: usize, c: u8): [T, usize] {
    const second = this.byte(start + 1);
    const third = this.byte(start + 2);
    switch (c) {
      case ch("="):
        if (second === ch("=") && third === ch("=")) return [T.EqEqEq, 3];
        if (second === ch("=")) return [T.EqEq, 2];
        if (second === ch(">")) return [T.Arrow, 2];
        return [T.Eq, 1];
      case ch("!"):
        if (second === ch("=") && third === ch("=")) return [T.BangEqEq, 3];
        if (second === ch("=")) return [T.BangEq, 2];
        return [T.Bang, 1];
      case ch("?"):
        if (second === ch("?") && third === ch("=")) return [T.QuestionQuestionEq, 3];
        if (second === ch("?")) return [T.QuestionQuestion, 2];
        if (second === ch(".") && third >= ch("0") && third <= ch("9")) return [T.Question, 1];
        if (second === ch(".")) return [T.QuestionDot, 2];
        return [T.Question, 1];
      case ch("&"):
        if (second === ch("&") && third === ch("=")) return [T.AmpAmpEq, 3];
        if (second === ch("&")) return [T.AmpAmp, 2];
        if (second === ch("=")) return [T.AmpEq, 2];
        return [T.Amp, 1];
      case ch("|"):
        if (second === ch("|") && third === ch("=")) return [T.BarBarEq, 3];
        if (second === ch("|")) return [T.BarBar, 2];
        if (second === ch("=")) return [T.BarEq, 2];
        return [T.Bar, 1];
      case ch("<"):
        if (second === ch("!") && third === ch("-")) return [T.Unknown, 1];
        if (second === ch("<") && third === ch("=")) return [T.ShlEq, 3];
        if (second === ch("<")) return [T.Shl, 2];
        if (second === ch("=")) return [T.LtEq, 2];
        return [T.Lt, 1];
      case ch("+"):
        if (second === ch("+")) return [T.PlusPlus, 2];
        if (second === ch("=")) return [T.PlusEq, 2];
        return [T.Plus, 1];
      case ch("-"):
        if (second === ch("-") && third === ch(">")) return [T.Unknown, 1];
        if (second === ch("-")) return [T.MinusMinus, 2];
        if (second === ch("=")) return [T.MinusEq, 2];
        return [T.Minus, 1];
      case ch("*"):
        if (second === ch("*") && third === ch("=")) return [T.StarStarEq, 3];
        if (second === ch("*")) return [T.StarStar, 2];
        if (second === ch("=")) return [T.StarEq, 2];
        return [T.Star, 1];
      case ch("/"):
        if (second === ch("*")) return [T.Unknown, 1];
        if (second === ch("=")) return [T.SlashEq, 2];
        return [T.Slash, 1];
      case ch("%"):
        if (second === ch("=")) return [T.PercentEq, 2];
        return [T.Percent, 1];
      case ch("^"):
        if (second === ch("=")) return [T.CaretEq, 2];
        return [T.Caret, 1];
      case ch("#"):
        if (
          (second >= ch("a") && second <= ch("z")) ||
          (second >= ch("A") && second <= ch("Z")) ||
          second === ch("_") ||
          second === ch("$")
        )
          return [T.PrivateName, 1 + this.nameLen(start + 1)];
        break;
    }
    if (start >= this.src.length) return [T.Eof, 0];
    // `<!--` starts a comment in a script.
    return [T.Unknown, 1];
  }

  /** At a `>` in an expression. */
  rescanGreaterThan(this: Pinned<Lexer>): void {
    const start = this.at.start;
    const x = this.byte(start + 1);
    const x2 = this.byte(start + 2);
    const x3 = this.byte(start + 3);
    let token: T;
    let len: usize;
    if (x === ch(">") && x2 === ch(">") && x3 === ch("=")) {
      token = T.UShrEq;
      len = 4;
    } else if (x === ch(">") && x2 === ch(">")) {
      token = T.UShr;
      len = 3;
    } else if (x === ch(">") && x2 === ch("=")) {
      token = T.ShrEq;
      len = 3;
    } else if (x === ch(">")) {
      token = T.Shr;
      len = 2;
    } else if (x === ch("=")) {
      token = T.GtEq;
      len = 2;
    } else {
      token = T.Gt;
      len = 1;
    }
    this.extendToken(token, start + len);
  }

  digits(this: Pinned<Lexer>, i: usize, isDigit: (a: u8) => boolean): usize | null {
    if (!isDigit(this.byte(i))) return null;
    for (;;) {
      i++;
      const c = this.byte(i);
      if (c === ch("_") && isDigit(this.byte(i + 1))) {
        i++;
      } else if (!isDigit(c)) {
        return i;
      }
    }
  }

  number(this: Pinned<Lexer>, start: usize): [T, usize, u8] {
    const numberEnd = this.numberEnd(start);
    if (!(numberEnd !== null && !isNamePart(this.byte(numberEnd[1])))) return [T.Unknown, 1, 0];
    const [token, end] = numberEnd;
    const text = start <= end && end <= this.src.length ? cut(this.src, start, end) : NOTHING;
    const isPlain2 = text.every(x => isAsciiDigit(x)) || (token === T.Num && isSame(cowDeref_U8s(formatTrimmedNumber(text)), text));
    return [token, end - start, isPlain2 ? 0 : UNUSUAL];
  }

  numberEnd(this: Pinned<Lexer>, start: usize): [T, usize] | null {
    const decimal = (c: u8): boolean => isAsciiDigit(c);
    let i: usize = start;
    const byte = this.byte(start);
    switch (this.byte(start + 1)) {
      case ch("x"):
      case ch("X"):
        if (byte === ch("0")) {
          const end = this.digits(start + 2, c => isAsciiHexDigit(c));
          const t: [T, usize] | null = end !== null ? (this.byte(end) === ch("n") ? [T.BigInt, end + 1] : [T.Num, end]) : null;
          return t;
        }
        break;
      case ch("o"):
      case ch("O"):
        if (byte === ch("0")) {
          const x = this.digits(start + 2, c => {
            switch (c) {
              case 48:
              case 49:
              case 50:
              case 51:
              case 52:
              case 53:
              case 54:
              case 55:
                return true;
              default:
                return false;
            }
          });
          const t: [T, usize] | null = x !== null ? (this.byte(x) === ch("n") ? [T.BigInt, x + 1] : [T.Num, x]) : null;
          return t;
        }
        break;
      case ch("b"):
      case ch("B"):
        if (byte === ch("0")) {
          const x = this.digits(start + 2, c => {
            if (c === 48 || c === 49) return true;
            return false;
          });
          const t: [T, usize] | null = x !== null ? (this.byte(x) === ch("n") ? [T.BigInt, x + 1] : [T.Num, x]) : null;
          return t;
        }
        break;
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("_"):
        if (byte === ch("0")) return null;
        break;
    }
    if (byte !== ch(".")) {
      const digits = this.digits(start, decimal);
      if (digits === null) return null;
      i = digits;
      const byte2 = this.byte(i);
      if (!(byte2 === 46 || byte2 === 101 || byte2 === 69)) {
        return this.byte(i) === ch("n") ? [T.BigInt, i + 1] : [T.Num, i];
      }
    }
    if (this.byte(i) === ch(".")) i = this.digits(i + 1, decimal) ?? i + 1;
    const byte2 = this.byte(i);
    if (byte2 === 101 || byte2 === 69) {
      const x = this.byte(i + 1);
      const sign = bitOf(x === 43 || x === 45);
      const x2 = this.digits(i + 1 + sign, decimal);
      if (x2 === null) return null;
      i = x2;
    }
    return [T.Num, i];
  }

  /** Returns the end of the escape sequence whose backslash is at `at`, if it's valid everywhere. */
  escapeEnd(this: Pinned<Lexer>, at: usize): usize | null {
    const x = this.byte(at + 1);
    switch (x) {
      case ch("0"):
        if (!isAsciiDigit(this.byte(at + 2))) return at + 2;
        break;
    }
    if ((x >= ch("0") && x <= ch("9")) || x < ch(" ")) return null;
    switch (x) {
      case ch("x"): {
        const from = at + 2;
        const count = 2 as usize;
        const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([from, from + count]);
        const lentFrom = lent.value[0];
        const end = lent.value[1];
        return allFrom(lentFrom, end, i => isAsciiHexDigit(this.byte(i))) ? from + count : null;
      }
      case ch("u"): {
        if (this.byte(at + 2) === ch("{")) {
          const from = at + 3;
          const end = at + 9;
          let count = 0;
          for (let item = from; item < end; item++) {
            if (!isAsciiHexDigit(this.byte(item))) break;
            count++;
          }
          return count >= 1 && count <= 5 && this.byte(at + 3 + count) === ch("}") ? at + 4 + count : null;
        }
        const from = at + 2;
        const count = 4 as usize;
        const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([from, from + count]);
        const lentFrom = lent.value[0];
        const end = lent.value[1];
        return allFrom(lentFrom, end, i => isAsciiHexDigit(this.byte(i))) ? from + count : null;
      }
    }
    return at + 2;
  }

  string(this: Pinned<Lexer>, start: usize, quote: u8): [T, usize, u8] {
    const i = start + 1;
    let i2: usize = i;
    let traits: u8 = 0;
    for (;;) {
      i2 = stopsNext(this.stops.inString, i2);
      const c = this.byte(i2);
      if (c === quote) return [T.Str, i2 + 1 - start, traits];
      if (c === ch("\\")) {
        traits |= ESCAPE;
        const end = this.escapeEnd(i2);
        if (end === null) return [T.Unknown, 1, 0];
        i2 = end;
      } else {
        if (c < ch(" ")) return [T.Unknown, 1, 0];
        if (c >= 128) {
          i2 += 1;
          traits |= UNUSUAL;
        } else {
          i2++;
        }
      }
    }
  }

  /** `start` is the position of the `` ` `` or the `}`. */
  template(this: Pinned<Lexer>, start: usize): [T, usize, u8] {
    const i = start + 1;
    let i2: usize = i;
    let traits: u8 = 0;
    for (;;) {
      i2 = stopsNext(this.stops.inString, i2);
      const byte = this.byte(i2);
      matched: {
        switch (byte) {
          case ch("`"):
            return [T.Template, i2 + 1 - start, traits];
          case ch("$"):
            if (this.byte(i2 + 1) === ch("{")) return [T.TemplateHead, i2 + 2 - start, traits];
            break;
          case ch("\\"): {
            const end: usize | null = this.escapeEnd(i2);
            if (end !== null) {
              i2 = end;
            } else {
              traits |= this.byte(i2 + 1) === 10 ? 0 : ESCAPE;
              i2++;
            }
            break matched;
          }
          case 10:
            traits |= MULTILINE;
            i2++;
            break matched;
        }
        if (byte === 9 || byte >= 128) {
          i2 += 1;
          traits |= UNUSUAL;
          break matched;
        }
        if (byte < ch(" ")) {
          this.wasted = saturatingAddU32(this.wasted, (i2 - start) >>> 0);
          return [T.Unknown, 1, 0];
        }
        i2++;
      }
    }
  }

  /** At the `}` that ends a substitution. */
  rescanTemplate(this: Pinned<Lexer>): void {
    this.scanAgainFrom(this.at.end);
    const [token, len, traits]: [T, usize, u8] = this.template(this.at.start);
    this.at.token = token;
    this.at.end = (this.at.start + (len >>> 0)) >>> 0;
    this.at.traits |= traits;
    this.scanned = this.at.end;
  }

  /** At a `/` or `/=` that starts an expression. */
  rescanRegex(this: Pinned<Lexer>): void {
    const i = this.at.start + 1;
    let i2: usize = i;
    let isInClass: boolean = false;
    this.at.token = T.Unknown as T;
    outer: for (;;) {
      const byte = this.byte(i2);
      matched: {
        if (byte < ch(" ")) return;
        switch (byte) {
          case ch("\\"):
            if (this.byte(i2 + 1) < 32) return;
            if (this.byte(i2 + 1) >= 128) break matched;
            i2++;
            break matched;
        }
        if (byte >= 128) {
          this.at.traits |= UNUSUAL;
          break matched;
        }
        switch (byte) {
          case ch("["):
            isInClass = true;
            break matched;
          case ch("]"):
            isInClass = false;
            break matched;
          case ch("/"):
            if (!isInClass) break outer;
            break;
        }
      }
      i2++;
    }
    const end = i2 + 1 + this.nameLen(i2 + 1);
    const from = i2 + 1;
    const flags: Bytes = from <= end && end <= this.src.length ? cut(this.src, from, end) : NOTHING;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, flags.length]);
    const refFrom = ref.value[0];
    const refEnd = ref.value[1];
    const areSorted = allFrom(refFrom, refEnd, i3 => flags[i3 - 1] < flags[i3]);
    let found: boolean = true;
    for (const flag of flags) {
      let holds: boolean;
      switch (flag) {
        case 100:
        case 103:
        case 105:
        case 109:
        case 115:
        case 117:
        case 118:
        case 121:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (areSorted && found && !contains(flags, letters("uv"))) {
      this.scanAgainFrom(this.at.end);
      this.at.token = T.Regex;
      this.at.end = end >>> 0;
      this.scanned = end >>> 0;
    }
  }

  /** At a word in a JSX tag, which can contain `-`. */
  rescanJsxName(this: Pinned<Lexer>): void {
    let end: usize = this.at.end;
    while (this.byte(end) === ch("-")) {
      const more = 1 + this.nameLen(end + 1);
      end += more;
    }
    this.extendToken(T.Ident, end);
  }

  /** Like `Lexer.next`, after the `=` of a JSX attribute. A string has no escapes there. */
  nextJsxAttributeValue(this: Pinned<Lexer>): void {
    const start = this.at.end;
    const quote = this.byte(start);
    const next = this.upcoming();
    if (!(quote === 34 || quote === 39) || (next.token === T.Str && next.traits === 0)) {
      this.next(Gap.None, Gap.None);
      return;
    }
    const from = start + 1;
    const rest = from <= this.src.length ? cut(this.src, from) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!(item !== quote && item >= 32)) break;
      count++;
    }
    if (this.byte(start + 1 + count) === quote) this.nextIs(Gap.None, T.Str, start + count + 2);
    else this.nextIs(Gap.None, T.Unknown, start + 1);
    this.at.traits = UNUSUAL;
  }

  /** Moves on to `token`, which is directly after the current one and has no line break. */
  nextIs(this: Pinned<Lexer>, before: Gap, token: T, end: usize): void {
    this.scanAgainFrom(this.at.end);
    this.leaveToken(before, Gap.Open);
    const at = this.at;
    at.token = token;
    at.traits = 0;
    at.start = at.end;
    at.end = end >>> 0;
    this.scanned = at.end;
  }

  /** Like `Lexer.next`, between the tags of a JSX element. */
  nextJsxChild(this: Pinned<Lexer>): void {
    const start = this.at.end;
    const byte = this.byte(start);
    if (byte === 10 || byte === 123 || byte === 60) {
      const next = this.upcoming();
      const token = next.token;
      if ((token === T.OpenBrace || token === T.Lt) && (next.traits & COMMENT_BEFORE) === 0) {
        if (next.start === start) {
          this.next(Gap.None, Gap.Open);
          this.at.traits = 0;
        } else {
          this.leaveToken(Gap.None, Gap.Open);
          const at = this.at;
          at.token = T.JsxText as T;
          at.traits = MULTILINE;
          at.start = start;
          at.end = next.start;
        }
        return;
      }
    }
    this.nextIs(Gap.None, T.Unknown, start);
    let i: usize = start;
    outer: for (;;) {
      const byte = this.byte(i);
      matched: {
        switch (byte) {
          case ch("{"):
          case ch("<"):
            if (i > start) break outer;
            break;
          case 10:
            this.at.traits = MULTILINE;
            break matched;
          case 9:
            break matched;
        }
        if (byte === ch("{") || byte === ch("<") || byte === ch(">") || byte === ch("}") || byte < ch(" ")) return;
      }
      i++;
    }
    this.at.token = T.JsxText;
    this.at.end = i >>> 0;
    this.scanned = i >>> 0;
  }
}
