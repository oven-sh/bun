"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { int, letters } from "dough";

class Room159Boolean implements Value {
  constructor(readonly all: Inline<Lasting<boolean[]>, 159>) {}
}

const IS_MODIFIER: Lasting<boolean[]> = ((): Lasting<boolean[]> => {
  const table = filled159Boolean(false);
  table[120] = true;
  table[121] = true;
  table[126] = true;
  table[78] = true;
  table[130] = true;
  table[81] = true;
  table[86] = true;
  table[94] = true;
  table[117] = true;
  table[115] = true;
  table[116] = true;
  table[140] = true;
  table[118] = true;
  table[139] = true;
  table[156] = true;
  return copied159Boolean(table);
})();

const IS_MODIFIER_AT_HAND: Inline<Lasting<boolean[]>, 159> = IS_MODIFIER.slice();

const PRECEDENCE: Bytes = ((): Bytes => {
  const table = zeros(159);
  table[55] = 1;
  table[51] = 2;
  table[50] = 3;
  table[46] = 4;
  table[47] = 5;
  table[45] = 6;
  table[29] = 7;
  table[30] = 7;
  table[31] = 7;
  table[32] = 7;
  table[24] = 8;
  table[26] = 8;
  table[27] = 8;
  table[28] = 8;
  table[95] = 8;
  table[94] = 8;
  table[122] = 8;
  table[144] = 8;
  table[42] = 9;
  table[43] = 9;
  table[44] = 9;
  table[34] = 10;
  table[35] = 10;
  table[36] = 11;
  table[38] = 11;
  table[39] = 11;
  table[37] = 12;
  return kept(table);
})();

const PRECEDENCE_AT_HAND: Inline<Bytes, 159> = PRECEDENCE.slice();

function copied159Boolean(x: Lasting<boolean[]>): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room159Boolean(x.slice())).all;
}

function filled159Boolean(x: boolean): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room159Boolean(new Array<boolean>(159).fill(x))).all;
}

export function tCmp(self: TokenT, other: TokenT): int {
  return orderOf(self, other);
}

export const enum TokenT {
  Eof,
  /** `KindUnknown`: a character that can't start a token. Like the next two, only with `recovers`. */
  Invalid,
  /** `KindConflictMarkerTrivia`: JSX text and the conflict marker that ends it. */
  ConflictMarker,
  /** `KindNonTextFileMarkerTrivia`: the rest of a binary file. */
  NotText,
  Number,
  BigInt,
  String,
  JsxText,
  Regex,
  NoSubstitutionTemplate,
  TemplateHead,
  TemplateMiddle,
  TemplateTail,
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
  QuestionDot,
  LessThan,
  LessThanSlash,
  GreaterThan,
  LessThanEquals,
  GreaterThanEquals,
  EqualsEquals,
  ExclamationEquals,
  EqualsEqualsEquals,
  ExclamationEqualsEquals,
  EqualsGreaterThan,
  Plus,
  Minus,
  Asterisk,
  AsteriskAsterisk,
  Slash,
  Percent,
  PlusPlus,
  MinusMinus,
  LessThanLessThan,
  GreaterThanGreaterThan,
  GreaterThanGreaterThanGreaterThan,
  Ampersand,
  Bar,
  Caret,
  Exclamation,
  Tilde,
  AmpersandAmpersand,
  BarBar,
  Question,
  Colon,
  At,
  QuestionQuestion,
  Equals,
  PlusEquals,
  MinusEquals,
  AsteriskEquals,
  AsteriskAsteriskEquals,
  SlashEquals,
  PercentEquals,
  LessThanLessThanEquals,
  GreaterThanGreaterThanEquals,
  GreaterThanGreaterThanGreaterThanEquals,
  AmpersandEquals,
  BarEquals,
  BarBarEquals,
  AmpersandAmpersandEquals,
  QuestionQuestionEquals,
  CaretEquals,
  Identifier,
  PrivateIdentifier,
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
  InstanceOf,
  New,
  Null,
  Return,
  Super,
  Switch,
  This,
  Throw,
  True,
  Try,
  TypeOf,
  Var,
  Void,
  While,
  /** A reserved word written with an escape. It's only valid as a name, and only where any word can be a name. */
  EscapedReservedWord,
  With,
  Implements,
  Interface,
  Let,
  Package,
  Private,
  Protected,
  Public,
  Static,
  Yield,
  Abstract,
  Accessor,
  As,
  Asserts,
  Assert,
  Any,
  Async,
  Await,
  Boolean,
  Constructor,
  Declare,
  Get,
  Infer,
  Intrinsic,
  Is,
  KeyOf,
  Module,
  Namespace,
  Never,
  Out,
  Readonly,
  Require,
  NumberKeyword,
  Object,
  Satisfies,
  Set,
  StringKeyword,
  Symbol,
  Type,
  Undefined,
  Unique,
  Unknown,
  Using,
  From,
  Global,
  BigIntKeyword,
  Override,
  Of,
  Defer,
}

/** `TokenToString`, for a keyword or a punctuator. */
export function tText(self: TokenT): Bytes {
  switch (self) {
    case TokenT.OpenBrace:
      return letters("{");
    case TokenT.CloseBrace:
      return letters("}");
    case TokenT.OpenParen:
      return letters("(");
    case TokenT.CloseParen:
      return letters(")");
    case TokenT.OpenBracket:
      return letters("[");
    case TokenT.CloseBracket:
      return letters("]");
    case TokenT.Dot:
      return letters(".");
    case TokenT.DotDotDot:
      return letters("...");
    case TokenT.Semicolon:
      return letters(";");
    case TokenT.Comma:
      return letters(",");
    case TokenT.LessThan:
      return letters("<");
    case TokenT.GreaterThan:
      return letters(">");
    case TokenT.EqualsGreaterThan:
      return letters("=>");
    case TokenT.Bar:
      return letters("|");
    case TokenT.Question:
      return letters("?");
    case TokenT.Colon:
      return letters(":");
    case TokenT.At:
      return letters("@");
    case TokenT.Equals:
      return letters("=");
    default: {
      let found: [Bytes, TokenT] | null = null;
      for (const item of KEYWORDS) {
        if (item[1] === self) {
          found = item;
          break;
        }
      }
      return found !== null ? found[0] : NOTHING;
    }
  }
}

/** `isReservedWord` */
export function tIsReservedWord(self: TokenT): boolean {
  "use inline";
  return tCmp(self, TokenT.Break) >= 0 && tCmp(self, TokenT.With) <= 0;
}

/** `TokenIsIdentifierOrKeyword`, which is also true for a private name. */
export function tIsIdentifierOrKeyword(self: TokenT): boolean {
  return tCmp(self, TokenT.Identifier) >= 0;
}

/** True if no expression can continue with this token. */
export function tEndsExpression(self: TokenT): boolean {
  "use inline";
  switch (self) {
    case TokenT.Comma:
    case TokenT.CloseParen:
    case TokenT.CloseBracket:
    case TokenT.CloseBrace:
    case TokenT.Semicolon:
    case TokenT.Colon:
    case TokenT.Eof:
      return true;
    default:
      return false;
  }
}

/** True if this token starts a primary expression in every context and dialect, and that expression holds others. */
export function tOpensPrimaryExpression(self: TokenT): boolean {
  "use inline";
  switch (self) {
    case TokenT.New:
    case TokenT.OpenParen:
    case TokenT.OpenBracket:
    case TokenT.OpenBrace:
    case TokenT.Function:
    case TokenT.Class:
    case TokenT.TemplateHead:
      return true;
    default:
      return false;
  }
}

/**
 * True if this token can start a member access, a call, a `!`, type arguments or a template,
 * or the braces of Flow's `match (a) { }` and `R { a: 1 }`.
 */
export function tCanFollowMemberExpression(self: TokenT): boolean {
  "use inline";
  switch (self) {
    case TokenT.Dot:
    case TokenT.OpenBrace:
    case TokenT.OpenParen:
    case TokenT.OpenBracket:
    case TokenT.Exclamation:
    case TokenT.QuestionDot:
    case TokenT.NoSubstitutionTemplate:
    case TokenT.TemplateHead:
    case TokenT.LessThan:
    case TokenT.LessThanLessThan:
      return true;
    default:
      return false;
  }
}

/** `IsAssignmentOperator` */
export function tIsAssignmentOperator(self: TokenT): boolean {
  "use inline";
  return tCmp(self, TokenT.Equals) >= 0 && tCmp(self, TokenT.CaretEquals) <= 0;
}

/** `IsModifierKind` */
export function tIsModifier(self: TokenT): boolean {
  return IS_MODIFIER_AT_HAND[self];
}

/**
 * `GetBinaryOperatorPrecedence`, or 0 for a token that isn't a binary operator. The comma and
 * the assignment operators get 0 too, because the parser handles them where it parses them.
 */
export function tBinaryPrecedence(self: TokenT): u8 {
  return PRECEDENCE_AT_HAND[self];
}

/** The keyword spelled `text`, or `Identifier`. */
export function keyword(text: Bytes): TokenT {
  if (isText(text, "break")) return TokenT.Break;
  if (isText(text, "case")) return TokenT.Case;
  if (isText(text, "catch")) return TokenT.Catch;
  if (isText(text, "class")) return TokenT.Class;
  if (isText(text, "const")) return TokenT.Const;
  if (isText(text, "continue")) return TokenT.Continue;
  if (isText(text, "debugger")) return TokenT.Debugger;
  if (isText(text, "default")) return TokenT.Default;
  if (isText(text, "delete")) return TokenT.Delete;
  if (isText(text, "do")) return TokenT.Do;
  if (isText(text, "else")) return TokenT.Else;
  if (isText(text, "enum")) return TokenT.Enum;
  if (isText(text, "export")) return TokenT.Export;
  if (isText(text, "extends")) return TokenT.Extends;
  if (isText(text, "false")) return TokenT.False;
  if (isText(text, "finally")) return TokenT.Finally;
  if (isText(text, "for")) return TokenT.For;
  if (isText(text, "function")) return TokenT.Function;
  if (isText(text, "if")) return TokenT.If;
  if (isText(text, "import")) return TokenT.Import;
  if (isText(text, "in")) return TokenT.In;
  if (isText(text, "instanceof")) return TokenT.InstanceOf;
  if (isText(text, "new")) return TokenT.New;
  if (isText(text, "null")) return TokenT.Null;
  if (isText(text, "return")) return TokenT.Return;
  if (isText(text, "super")) return TokenT.Super;
  if (isText(text, "switch")) return TokenT.Switch;
  if (isText(text, "this")) return TokenT.This;
  if (isText(text, "throw")) return TokenT.Throw;
  if (isText(text, "true")) return TokenT.True;
  if (isText(text, "try")) return TokenT.Try;
  if (isText(text, "typeof")) return TokenT.TypeOf;
  if (isText(text, "var")) return TokenT.Var;
  if (isText(text, "void")) return TokenT.Void;
  if (isText(text, "while")) return TokenT.While;
  if (isText(text, "with")) return TokenT.With;
  if (isText(text, "implements")) return TokenT.Implements;
  if (isText(text, "interface")) return TokenT.Interface;
  if (isText(text, "let")) return TokenT.Let;
  if (isText(text, "package")) return TokenT.Package;
  if (isText(text, "private")) return TokenT.Private;
  if (isText(text, "protected")) return TokenT.Protected;
  if (isText(text, "public")) return TokenT.Public;
  if (isText(text, "static")) return TokenT.Static;
  if (isText(text, "yield")) return TokenT.Yield;
  if (isText(text, "abstract")) return TokenT.Abstract;
  if (isText(text, "accessor")) return TokenT.Accessor;
  if (isText(text, "as")) return TokenT.As;
  if (isText(text, "asserts")) return TokenT.Asserts;
  if (isText(text, "assert")) return TokenT.Assert;
  if (isText(text, "any")) return TokenT.Any;
  if (isText(text, "async")) return TokenT.Async;
  if (isText(text, "await")) return TokenT.Await;
  if (isText(text, "boolean")) return TokenT.Boolean;
  if (isText(text, "constructor")) return TokenT.Constructor;
  if (isText(text, "declare")) return TokenT.Declare;
  if (isText(text, "get")) return TokenT.Get;
  if (isText(text, "infer")) return TokenT.Infer;
  if (isText(text, "intrinsic")) return TokenT.Intrinsic;
  if (isText(text, "is")) return TokenT.Is;
  if (isText(text, "keyof")) return TokenT.KeyOf;
  if (isText(text, "module")) return TokenT.Module;
  if (isText(text, "namespace")) return TokenT.Namespace;
  if (isText(text, "never")) return TokenT.Never;
  if (isText(text, "out")) return TokenT.Out;
  if (isText(text, "readonly")) return TokenT.Readonly;
  if (isText(text, "require")) return TokenT.Require;
  if (isText(text, "number")) return TokenT.NumberKeyword;
  if (isText(text, "object")) return TokenT.Object;
  if (isText(text, "satisfies")) return TokenT.Satisfies;
  if (isText(text, "set")) return TokenT.Set;
  if (isText(text, "string")) return TokenT.StringKeyword;
  if (isText(text, "symbol")) return TokenT.Symbol;
  if (isText(text, "type")) return TokenT.Type;
  if (isText(text, "undefined")) return TokenT.Undefined;
  if (isText(text, "unique")) return TokenT.Unique;
  if (isText(text, "unknown")) return TokenT.Unknown;
  if (isText(text, "using")) return TokenT.Using;
  if (isText(text, "from")) return TokenT.From;
  if (isText(text, "global")) return TokenT.Global;
  if (isText(text, "bigint")) return TokenT.BigIntKeyword;
  if (isText(text, "override")) return TokenT.Override;
  if (isText(text, "of")) return TokenT.Of;
  if (isText(text, "defer")) return TokenT.Defer;
  return TokenT.Identifier;
}

export const KEYWORDS: Lasting<[Bytes, TokenT][]> = [
  [letters("break"), TokenT.Break],
  [letters("case"), TokenT.Case],
  [letters("catch"), TokenT.Catch],
  [letters("class"), TokenT.Class],
  [letters("const"), TokenT.Const],
  [letters("continue"), TokenT.Continue],
  [letters("debugger"), TokenT.Debugger],
  [letters("default"), TokenT.Default],
  [letters("delete"), TokenT.Delete],
  [letters("do"), TokenT.Do],
  [letters("else"), TokenT.Else],
  [letters("enum"), TokenT.Enum],
  [letters("export"), TokenT.Export],
  [letters("extends"), TokenT.Extends],
  [letters("false"), TokenT.False],
  [letters("finally"), TokenT.Finally],
  [letters("for"), TokenT.For],
  [letters("function"), TokenT.Function],
  [letters("if"), TokenT.If],
  [letters("import"), TokenT.Import],
  [letters("in"), TokenT.In],
  [letters("instanceof"), TokenT.InstanceOf],
  [letters("new"), TokenT.New],
  [letters("null"), TokenT.Null],
  [letters("return"), TokenT.Return],
  [letters("super"), TokenT.Super],
  [letters("switch"), TokenT.Switch],
  [letters("this"), TokenT.This],
  [letters("throw"), TokenT.Throw],
  [letters("true"), TokenT.True],
  [letters("try"), TokenT.Try],
  [letters("typeof"), TokenT.TypeOf],
  [letters("var"), TokenT.Var],
  [letters("void"), TokenT.Void],
  [letters("while"), TokenT.While],
  [letters("with"), TokenT.With],
  [letters("implements"), TokenT.Implements],
  [letters("interface"), TokenT.Interface],
  [letters("let"), TokenT.Let],
  [letters("package"), TokenT.Package],
  [letters("private"), TokenT.Private],
  [letters("protected"), TokenT.Protected],
  [letters("public"), TokenT.Public],
  [letters("static"), TokenT.Static],
  [letters("yield"), TokenT.Yield],
  [letters("abstract"), TokenT.Abstract],
  [letters("accessor"), TokenT.Accessor],
  [letters("as"), TokenT.As],
  [letters("asserts"), TokenT.Asserts],
  [letters("assert"), TokenT.Assert],
  [letters("any"), TokenT.Any],
  [letters("async"), TokenT.Async],
  [letters("await"), TokenT.Await],
  [letters("boolean"), TokenT.Boolean],
  [letters("constructor"), TokenT.Constructor],
  [letters("declare"), TokenT.Declare],
  [letters("get"), TokenT.Get],
  [letters("infer"), TokenT.Infer],
  [letters("intrinsic"), TokenT.Intrinsic],
  [letters("is"), TokenT.Is],
  [letters("keyof"), TokenT.KeyOf],
  [letters("module"), TokenT.Module],
  [letters("namespace"), TokenT.Namespace],
  [letters("never"), TokenT.Never],
  [letters("out"), TokenT.Out],
  [letters("readonly"), TokenT.Readonly],
  [letters("require"), TokenT.Require],
  [letters("number"), TokenT.NumberKeyword],
  [letters("object"), TokenT.Object],
  [letters("satisfies"), TokenT.Satisfies],
  [letters("set"), TokenT.Set],
  [letters("string"), TokenT.StringKeyword],
  [letters("symbol"), TokenT.Symbol],
  [letters("type"), TokenT.Type],
  [letters("undefined"), TokenT.Undefined],
  [letters("unique"), TokenT.Unique],
  [letters("unknown"), TokenT.Unknown],
  [letters("using"), TokenT.Using],
  [letters("from"), TokenT.From],
  [letters("global"), TokenT.Global],
  [letters("bigint"), TokenT.BigIntKeyword],
  [letters("override"), TokenT.Override],
  [letters("of"), TokenT.Of],
  [letters("defer"), TokenT.Defer],
];
