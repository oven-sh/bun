"use on demand";
"use among threads";
import {
  type Bytes,
  NOTHING,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiLetter,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { checkedShlU32 } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { hexDigitValue, parseHex4 } from "../../bun-core/fmt.ts";
import { indexOf, indexOfAny } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { ThrownRejected } from "../records.ts";
import { checkForTree } from "../stack.ts";
import { Message, SyntaxError, ThrownSyntaxErrorSyntaxError, rejectionNote, rejectionReason } from "../syntax-error.ts";
import { Span } from "../../lint/span.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";

const EXPECTED_TABLE_2: Inline<Lasting<Message[]>, 21> = [
  94, 94, 94, 94, 94, 94, 94, 94, 87, 94, 94, 94, 17, 23, 94, 94, 22, 94, 94, 94, 94,
];

class ToRejectionOfParser extends Ptr<SyntaxError> {
  constructor(private readonly it: Pinned<Parser>) {
    super();
  }

  get(): SyntaxError {
    return this.it.rejection;
  }

  set(x: SyntaxError): void {
    this.it.rejection = x;
  }
}

export const enum Kind {
  Name,
  Document,
  OperationDefinition,
  VariableDefinition,
  Variable,
  SelectionSet,
  Field,
  Argument,
  FragmentArgument,
  FragmentSpread,
  InlineFragment,
  FragmentDefinition,
  IntValue,
  FloatValue,
  StringValue,
  BooleanValue,
  NullValue,
  EnumValue,
  ListValue,
  ObjectValue,
  ObjectField,
  Directive,
  NamedType,
  ListType,
  NonNullType,
  SchemaDefinition,
  OperationTypeDefinition,
  ScalarTypeDefinition,
  ObjectTypeDefinition,
  FieldDefinition,
  InputValueDefinition,
  InterfaceTypeDefinition,
  UnionTypeDefinition,
  EnumTypeDefinition,
  EnumValueDefinition,
  InputObjectTypeDefinition,
  DirectiveDefinition,
  SchemaExtension,
  DirectiveExtension,
  ScalarTypeExtension,
  ObjectTypeExtension,
  InterfaceTypeExtension,
  UnionTypeExtension,
  EnumTypeExtension,
  InputObjectTypeExtension,
}

export function kindIsType(self: Kind): boolean {
  "use inline";
  if (self === Kind.NamedType || self === Kind.ListType || self === Kind.NonNullType) return true;
  return false;
}

export function kindIsValue(self: Kind): boolean {
  switch (self) {
    case Kind.Variable:
    case Kind.IntValue:
    case Kind.FloatValue:
    case Kind.StringValue:
    case Kind.BooleanValue:
    case Kind.NullValue:
    case Kind.EnumValue:
    case Kind.ListValue:
    case Kind.ObjectValue:
      return true;
    default:
      return false;
  }
}

export class Node implements Value {
  constructor(
    readonly kind: Kind,
    readonly flags: u8,
    readonly span: Span,
    readonly firstChild: u32,
    readonly childCount: u32,
  ) {}
}

/** `Field`: its first child is the alias. */
export const HAS_ALIAS: u8 = 1;

/** `StringValue`: `""" .. """` */
export const IS_BLOCK: u8 = 1;

/** `OperationDefinition` and `OperationTypeDefinition` */
const QUERY: u8 = 0;

export const MUTATION: u8 = 1;
export const SUBSCRIPTION: u8 = 2;

/** `OperationDefinition`: it's only a selection set. */
export const IS_SHORTHAND: u8 = 3;

export class Tree implements Value {
  constructor(
    readonly nodes: Inline<Pinned<Vec<Node>>>,
    readonly children: Inline<Pinned<Vec<u32>>>,
    /** From the `#` to the end of the line. */
    readonly comments: Inline<Pinned<Vec<Span>>>,
    /** Finished nodes whose parent isn't finished yet. */
    readonly pending: Inline<Pinned<Vec<u32>>>,
  ) {}

  static default(): Tree {
    "use inline";
    return new Tree(
      /* nodes */ new Vec<Node>(),
      /* children */ new Vec<u32>(),
      /* comments */ new Vec<Span>(),
      /* pending */ new Vec<u32>(),
    );
  }

  /** The `Document`. */
  root(this: Pinned<Tree>): u32 {
    return Math.max(this.nodes.length - 1, 0);
  }

  node(this: Pinned<Tree>, id: u32): Node | null {
    "use inline";
    return id < this.nodes.length ? this.nodes.room[id] : null;
  }

  withChildren(this: Pinned<Tree>, id: u32): Lasting<u32[]> {
    const node = this.node(id);
    if (node === null) return [];
    const start = node.firstChild;
    const to = start + node.childCount;
    return start <= to && to <= this.children.length ? subarray(this.children.room, start, to) : [];
  }

  kind(this: Pinned<Tree>, id: u32): Kind {
    "use inline";
    const node = this.node(id);
    return node !== null ? node.kind : Kind.Name;
  }

  span(this: Pinned<Tree>, id: u32): Span {
    "use inline";
    const node = this.node(id);
    return node !== null ? node.span : Span.default();
  }
}

const enum TokenKind {
  StartOfFile,
  EndOfFile,
  Bang,
  Dollar,
  Amp,
  ParenL,
  ParenR,
  Spread,
  Colon,
  Equals,
  At,
  BracketL,
  BracketR,
  BraceL,
  Pipe,
  BraceR,
  Name,
  Int,
  Float,
  String,
  BlockString,
}

class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

function isNameStart(byte: u8): boolean {
  "use inline";
  return isAsciiLetter(byte) || byte === ch("_");
}

function isNameContinue(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === ch("_");
}

/** Decodes the escape sequence at the start of `text`. Returns the character and the sequence's length. */
export function readEscape(text: Bytes): [u32, usize] | null {
  if (1 >= text.length) return null;
  switch (text[1]) {
    case ch('"'):
      return [ch('"'), 2];
    case ch("\\"):
      return [ch("\\"), 2];
    case ch("/"):
      return [ch("/"), 2];
    case ch("b"):
      return [8, 2];
    case ch("f"):
      return [12, 2];
    case ch("n"):
      return [10, 2];
    case ch("r"):
      return [13, 2];
    case ch("t"):
      return [9, 2];
    case ch("u"): {
      if (2 < text.length && text[2] === ch("{")) {
        // `\u{1F600}`
        let code: u32 = 0;
        for (let size = 3; size < 12; size++) {
          if (size < text.length && text[size] === ch("}")) {
            const x = size >= 4 ? fromU32(code) : null;
            return x !== null ? [x, size + 1] : null;
          }
          const checkedShlU322 = checkedShlU32(code, 4);
          if (checkedShlU322 === null) return null;
          if (size >= text.length) return null;
          const digitValue = hexDigitValue(text[size]);
          if (digitValue === null) return null;
          code = (checkedShlU322 | digitValue) >>> 0;
        }
        return null;
      }
      if (2 > text.length) return null;
      const code = parseHex4(cut(text, 2));
      if (code === null) return null;
      const c = fromU32(code);
      if (c !== null) return [c, 6];
      // A surrogate pair written as two escapes.
      if (!(code >= 55296 && code <= 56319) || !(6 <= 8 && 8 <= text.length && isText(cut(text, 6, 8), "\\u"))) return null;
      if (8 > text.length) return null;
      const trailing = parseHex4(cut(text, 8));
      if (trailing === null) return null;
      if (!(trailing >= 56320 && trailing <= 57343)) return null;
      const x = fromU32((((0x10000 + (((code - 55296) << 10) >>> 0)) >>> 0) + ((trailing - 56320) >>> 0)) >>> 0);
      return x !== null ? [x, 12] : null;
    }
    default:
      return null;
  }
}

class Parser implements Value {
  constructor(
    public text: Bytes,
    readonly tree: Pinned<Tree>,
    public rejection: SyntaxError,
    public token: Token,
    /** The token after `token`, if it has been read already. */
    public next: Token | null,
    /** The end of the token before `token`. */
    public lastEnd: u32,
    readonly stackCheck: StackCheck,
  ) {}

  byte(this: Pinned<Parser>, position: usize): u8 | null {
    return position < this.text.length ? this.text[position] : null;
  }

  /** Reads the token at or after `start`, and records the comments it skips. */
  readToken(this: Pinned<Parser>, start: u32): Token | ThrownRejected {
    let position: usize = start;
    for (;;) {
      const byte = this.byte(position);
      if (byte === null) return new Token(TokenKind.EndOfFile, this.text.length >>> 0, this.text.length >>> 0);
      let punctuator: TokenKind;
      matched: {
        switch (byte) {
          case 9:
          case ch(" "):
          case ch(","):
          case 10:
          case 13:
            position++;
            continue;
          case 239:
            if (startsWithText(cut(this.text, position), "\xef\xbb\xbf")) {
              position += 3;
              continue;
            }
            break;
          case ch("#"): {
            const rest = cut(this.text, position);
            const len = indexOfAny(rest, letters("\n\r")) ?? rest.length;
            this.tree.comments.push(Span.new(position >>> 0, (position + len) >>> 0));
            position += len;
            continue;
          }
          case ch("!"):
            punctuator = TokenKind.Bang;
            break matched;
          case ch("$"):
            punctuator = TokenKind.Dollar;
            break matched;
          case ch("&"):
            punctuator = TokenKind.Amp;
            break matched;
          case ch("("):
            punctuator = TokenKind.ParenL;
            break matched;
          case ch(")"):
            punctuator = TokenKind.ParenR;
            break matched;
          case ch(":"):
            punctuator = TokenKind.Colon;
            break matched;
          case ch("="):
            punctuator = TokenKind.Equals;
            break matched;
          case ch("@"):
            punctuator = TokenKind.At;
            break matched;
          case ch("["):
            punctuator = TokenKind.BracketL;
            break matched;
          case ch("]"):
            punctuator = TokenKind.BracketR;
            break matched;
          case ch("{"):
            punctuator = TokenKind.BraceL;
            break matched;
          case ch("|"):
            punctuator = TokenKind.Pipe;
            break matched;
          case ch("}"):
            punctuator = TokenKind.BraceR;
            break matched;
          case ch("."):
            if (startsWithText(cut(this.text, position), "...")) return new Token(TokenKind.Spread, position >>> 0, (position + 3) >>> 0);
            break;
          case ch('"'): {
            if (startsWithText(cut(this.text, position), '"""')) {
              const result = this.readBlockString(position);
              if (result instanceof ThrownRejected) return result;
              return new Token(TokenKind.BlockString, position >>> 0, result >>> 0);
            }
            const result = this.readString(position);
            if (result instanceof ThrownRejected) return result;
            return new Token(TokenKind.String, position >>> 0, result >>> 0);
          }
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
          case ch("-"): {
            const result = this.readNumber(position);
            if (result instanceof ThrownRejected) return result;
            const [kind, end] = result;
            return new Token(kind, position >>> 0, end >>> 0);
          }
        }
        if (isNameStart(byte)) {
          const rest = cut(this.text, position);
          let count = 0;
          for (const item of rest) {
            if (!isNameContinue(item)) break;
            count++;
          }
          return new Token(TokenKind.Name, position >>> 0, (position + count) >>> 0);
        }
        rejectionNote(new ToRejectionOfParser(this), Message.UnexpectedCharacter, position >>> 0);
        return new ThrownRejected(true);
      }
      return new Token(punctuator, position >>> 0, (position + 1) >>> 0);
    }
  }

  /** Returns the end of the digits at `position`. Fails if there are none. */
  readDigits(this: Pinned<Parser>, position: usize): usize | ThrownRejected {
    const rest = position <= this.text.length ? cut(this.text, position) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    if (count === 0) {
      rejectionNote(new ToRejectionOfParser(this), Message.ExpectedDigit, position >>> 0);
      return new ThrownRejected(true);
    }
    return position + count;
  }

  readNumber(this: Pinned<Parser>, start: usize): [TokenKind, usize] | ThrownRejected {
    let position: usize = start;
    let kind: TokenKind = TokenKind.Int;
    if (this.byte(position) === ch("-")) position++;
    if (this.byte(position) === ch("0")) {
      position++;
      const byte = this.byte(position);
      if (byte !== null && isAsciiDigit(byte)) {
        rejectionNote(new ToRejectionOfParser(this), Message.InvalidNumber, start >>> 0);
        return new ThrownRejected(true);
      }
    } else {
      const result = this.readDigits(position);
      if (result instanceof ThrownRejected) return result;
      position = result;
    }
    if (this.byte(position) === ch(".")) {
      kind = TokenKind.Float;
      const result = this.readDigits(position + 1);
      if (result instanceof ThrownRejected) return result;
      position = result;
    }
    const byte2 = this.byte(position);
    if (byte2 !== null && (byte2 === 69 || byte2 === 101)) {
      kind = TokenKind.Float;
      position++;
      const byte = this.byte(position);
      if (byte !== null && (byte === 43 || byte === 45)) position++;
      const result = this.readDigits(position);
      if (result instanceof ThrownRejected) return result;
      position = result;
    }
    const byte = this.byte(position);
    if (byte !== null && (byte === ch(".") || isNameStart(byte))) {
      rejectionNote(new ToRejectionOfParser(this), Message.InvalidNumber, start >>> 0);
      return new ThrownRejected(true);
    }
    return [kind, position];
  }

  /** Returns the end of the string that starts at `start`. */
  readString(this: Pinned<Parser>, start: usize): usize | ThrownRejected {
    let position: usize = start + 1;
    for (;;) {
      const rest = position <= this.text.length ? cut(this.text, position) : NOTHING;
      const index = indexOfAny(rest, letters('"\\\n\r'));
      if (index === null) {
        rejectionNote(new ToRejectionOfParser(this), Message.UnclosedString, start >>> 0);
        return new ThrownRejected(true);
      }
      position += index;
      const byte = this.byte(position);
      if (byte !== null && byte === ch('"')) return position + 1;
      if (byte !== null && byte === ch("\\")) {
        const escape = readEscape(cut(this.text, position));
        if (escape === null) {
          rejectionNote(new ToRejectionOfParser(this), Message.InvalidEscapeSequence, position >>> 0);
          return new ThrownRejected(true);
        }
        position += escape[1];
      } else {
        rejectionNote(new ToRejectionOfParser(this), Message.UnclosedString, start >>> 0);
        return new ThrownRejected(true);
      }
    }
  }

  readBlockString(this: Pinned<Parser>, start: usize): usize | ThrownRejected {
    let position: usize = start + 3;
    for (;;) {
      const rest = position <= this.text.length ? cut(this.text, position) : NOTHING;
      const index = indexOf(rest, letters('"""'));
      if (index === null) {
        rejectionNote(new ToRejectionOfParser(this), Message.UnclosedString, start >>> 0);
        return new ThrownRejected(true);
      }
      position += index;
      // `\"""` doesn't end the string.
      if (position > start + 3 && this.byte(position - 1) === ch("\\")) position += 3;
      else return position + 3;
    }
  }

  advance(this: Pinned<Parser>): true | ThrownRejected {
    "use inline";
    this.lastEnd = this.token.end;
    const token = this.lookahead();
    if (token instanceof ThrownRejected) return token;
    this.token = token;
    this.next = null;
    return true;
  }

  lookahead(this: Pinned<Parser>): Token | ThrownRejected {
    if (this.token.kind === TokenKind.EndOfFile) return this.token;
    const next = this.next;
    if (next !== null) return next;
    const nextToken = this.readToken(this.token.end);
    if (nextToken instanceof ThrownRejected) return nextToken;
    this.next = nextToken;
    return nextToken;
  }

  textOf(this: Pinned<Parser>, token: Token): Bytes {
    "use inline";
    return token.start <= token.end && token.end <= this.text.length ? cut(this.text, token.start, token.end) : NOTHING;
  }

  peek(this: Pinned<Parser>, kind: TokenKind): boolean {
    return this.token.kind === kind;
  }

  isKeyword(this: Pinned<Parser>, token: Token, keyword: Bytes): boolean {
    "use inline";
    return token.kind === TokenKind.Name && isSame(this.textOf(token), keyword);
  }

  /** Reports `message` at the current token. */
  unexpected(this: Pinned<Parser>, message: Message): void {
    "use cold";
    const message2 = this.token.kind === TokenKind.EndOfFile ? Message.UnexpectedEnd : message;
    rejectionNote(new ToRejectionOfParser(this), message2, this.token.start);
  }

  expect(this: Pinned<Parser>, kind: TokenKind): Token | ThrownRejected {
    const token = this.token;
    if (token.kind !== kind) {
      this.unexpected(expected(kind));
      return new ThrownRejected(true);
    }
    const result = this.advance();
    if (result instanceof ThrownRejected) return result;
    return token;
  }

  eat(this: Pinned<Parser>, kind: TokenKind): boolean | ThrownRejected {
    const isMatch = this.peek(kind);
    if (isMatch) {
      const result = this.advance();
      if (result instanceof ThrownRejected) return result;
    }
    return isMatch;
  }

  expectKeyword(this: Pinned<Parser>, keyword: Bytes): true | ThrownRejected {
    "use inline";
    const result = this.eatKeyword(keyword);
    if (result instanceof ThrownRejected) return result;
    if (result) return true;
    this.unexpected(Message.UnexpectedToken);
    return new ThrownRejected(true);
  }

  eatKeyword(this: Pinned<Parser>, keyword: Bytes): boolean | ThrownRejected {
    const isMatch = this.isKeyword(this.token, keyword);
    if (isMatch) {
      const result = this.advance();
      if (result instanceof ThrownRejected) return result;
    }
    return isMatch;
  }

  /** Returns what `Parser.finish` needs to know about where a node starts. */
  begin(this: Pinned<Parser>): [u32, usize] {
    return [this.token.start, this.tree.pending.length];
  }

  /**
   * Ends the node that started at `begin` just before the current token. The nodes finished since then become its
   * children.
   */
  finish(this: Pinned<Parser>, kind: Kind, flags: u8, given: [u32, usize]): void {
    const [start, firstPending] = given;
    const tree = this.tree;
    const firstChild = tree.children.length;
    const all = tree.pending.drainFrom(Math.min(firstPending, tree.pending.length));
    tree.children.add(all);
    tree.pending.push(tree.nodes.length);
    tree.nodes.push(
      new Node(
        kind,
        flags,
        Span.new(start, Math.max(this.lastEnd, start)),
        firstChild,
        /* childCount */ (tree.children.length - firstChild) >>> 0,
      ),
    );
  }

  /** Makes a node from just the current token. */
  tokenAs(this: Pinned<Parser>, kind: Kind, flags: u8): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.advance();
    if (result instanceof ThrownRejected) return result;
    this.finish(kind, flags, begin2);
    return true;
  }

  checkDepth(this: Pinned<Parser>): true | ThrownRejected {
    "use inline";
    if (isSafeToRecurse(this.stackCheck)) return true;
    rejectionNote(new ToRejectionOfParser(this), Message.NestedTooDeeply, this.token.start);
    return new ThrownRejected(true);
  }

  /** `open item+ close` */
  many(
    this: Pinned<Parser>,
    open: TokenKind,
    parser: (a: Pinned<Parser>) => true | ThrownRejected,
    close: TokenKind,
  ): true | ThrownRejected {
    const result = this.expect(open);
    if (result instanceof ThrownRejected) return result;
    for (;;) {
      const parser2 = parser(this);
      if (parser2 instanceof ThrownRejected) return parser2;
      const eat = this.eat(close);
      if (eat instanceof ThrownRejected) return eat;
      if (eat) return true;
    }
  }

  /** Like `many`, but optional. Returns true if it's present. */
  optionalMany(
    this: Pinned<Parser>,
    open: TokenKind,
    parser: (a: Pinned<Parser>) => true | ThrownRejected,
    close: TokenKind,
  ): boolean | ThrownRejected {
    "use inline";
    const isPresent = this.peek(open);
    if (isPresent) {
      const result = this.many(open, parser, close);
      if (result instanceof ThrownRejected) return result;
    }
    return isPresent;
  }

  /** `open item* close` */
  any(
    this: Pinned<Parser>,
    open: TokenKind,
    parser: (a: Pinned<Parser>) => true | ThrownRejected,
    close: TokenKind,
  ): true | ThrownRejected {
    const result = this.expect(open);
    if (result instanceof ThrownRejected) return result;
    for (;;) {
      const eat = this.eat(close);
      if (eat instanceof ThrownRejected) return eat;
      if (eat) break;
      const parser2 = parser(this);
      if (parser2 instanceof ThrownRejected) return parser2;
    }
    return true;
  }

  /** `delimiter? item (delimiter item)*` */
  delimitedMany(this: Pinned<Parser>, delimiter: TokenKind, parser: (a: Pinned<Parser>) => true | ThrownRejected): true | ThrownRejected {
    const result = this.eat(delimiter);
    if (result instanceof ThrownRejected) return result;
    for (;;) {
      const parser2 = parser(this);
      if (parser2 instanceof ThrownRejected) return parser2;
      const eat = this.eat(delimiter);
      if (eat instanceof ThrownRejected) return eat;
      if (!eat) return true;
    }
  }

  parseName(this: Pinned<Parser>): true | ThrownRejected {
    if (this.peek(TokenKind.Name)) return this.tokenAs(Kind.Name, 0);
    this.unexpected(Message.ExpectedName);
    return new ThrownRejected(true);
  }

  parseDocument(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.many(TokenKind.StartOfFile, parserParseDefinition, TokenKind.EndOfFile);
    if (result instanceof ThrownRejected) return result;
    this.finish(Kind.Document, 0, begin2);
    return true;
  }

  parseOperationDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    let flags: u8 = IS_SHORTHAND;
    if (!this.peek(TokenKind.BraceL)) {
      const result = this.parseDescription();
      if (result instanceof ThrownRejected) return result;
      const operationType = this.parseOperationType();
      if (operationType instanceof ThrownRejected) return operationType;
      flags = operationType;
      if (this.peek(TokenKind.Name)) {
        const name = this.parseName();
        if (name instanceof ThrownRejected) return name;
      }
      const variableDefinitions = this.parseVariableDefinitions();
      if (variableDefinitions instanceof ThrownRejected) return variableDefinitions;
      const directives = this.parseDirectives();
      if (directives instanceof ThrownRejected) return directives;
    }
    const result = this.parseSelectionSet();
    if (result instanceof ThrownRejected) return result;
    this.finish(Kind.OperationDefinition, flags, begin2);
    return true;
  }

  /** `query`, `mutation` or `subscription`. It isn't a node but a flag on the enclosing node. */
  parseOperationType(this: Pinned<Parser>): u8 | ThrownRejected {
    const token = this.expect(TokenKind.Name);
    if (token instanceof ThrownRejected) return token;
    const textOf = this.textOf(token);
    if (isText(textOf, "query")) return QUERY;
    if (isText(textOf, "mutation")) return MUTATION;
    if (isText(textOf, "subscription")) return SUBSCRIPTION;
    rejectionNote(new ToRejectionOfParser(this), Message.ExpectedDefinition, token.start);
    return new ThrownRejected(true);
  }

  parseVariableDefinitions(this: Pinned<Parser>): boolean | ThrownRejected {
    const result = this.optionalMany(TokenKind.ParenL, parserParseVariableDefinition, TokenKind.ParenR);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  parseVariable(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.expect(TokenKind.Dollar);
    if (result instanceof ThrownRejected) return result;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    this.finish(Kind.Variable, 0, begin2);
    return true;
  }

  parseSelectionSet(this: Pinned<Parser>): true | ThrownRejected {
    const result = this.checkDepth();
    if (result instanceof ThrownRejected) return result;
    const begin2 = this.begin();
    const many = this.many(TokenKind.BraceL, parserParseSelection, TokenKind.BraceR);
    if (many instanceof ThrownRejected) return many;
    this.finish(Kind.SelectionSet, 0, begin2);
    return true;
  }

  parseField(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseName();
    if (result instanceof ThrownRejected) return result;
    const hasAlias = this.eat(TokenKind.Colon);
    if (hasAlias instanceof ThrownRejected) return hasAlias;
    if (hasAlias) {
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
    }
    const optionalMany = this.optionalMany(TokenKind.ParenL, parserParseArgument, TokenKind.ParenR);
    if (optionalMany instanceof ThrownRejected) return optionalMany;
    const directives = this.parseDirectives();
    if (directives instanceof ThrownRejected) return directives;
    if (this.peek(TokenKind.BraceL)) {
      const selectionSet = this.parseSelectionSet();
      if (selectionSet instanceof ThrownRejected) return selectionSet;
    }
    this.finish(Kind.Field, hasAlias ? HAS_ALIAS : 0, begin2);
    return true;
  }

  /** `name: value` */
  parseNamedValue(this: Pinned<Parser>, kind: Kind, value: (a: Pinned<Parser>) => true | ThrownRejected): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseName();
    if (result instanceof ThrownRejected) return result;
    const expect = this.expect(TokenKind.Colon);
    if (expect instanceof ThrownRejected) return expect;
    const result2 = value(this);
    if (result2 instanceof ThrownRejected) return result2;
    this.finish(kind, 0, begin2);
    return true;
  }

  parseFragment(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.expect(TokenKind.Spread);
    if (result instanceof ThrownRejected) return result;
    const hasTypeCondition = this.eatKeyword(letters("on"));
    if (hasTypeCondition instanceof ThrownRejected) return hasTypeCondition;
    if (!hasTypeCondition && this.peek(TokenKind.Name)) {
      const fragmentName = this.parseFragmentName();
      if (fragmentName instanceof ThrownRejected) return fragmentName;
      const optionalMany = this.optionalMany(TokenKind.ParenL, parserParseFragmentArgument, TokenKind.ParenR);
      if (optionalMany instanceof ThrownRejected) return optionalMany;
      const directives = this.parseDirectives();
      if (directives instanceof ThrownRejected) return directives;
      this.finish(Kind.FragmentSpread, 0, begin2);
      return true;
    }
    if (hasTypeCondition) {
      const namedType = parserParseNamedType(this);
      if (namedType instanceof ThrownRejected) return namedType;
    }
    const directives = this.parseDirectives();
    if (directives instanceof ThrownRejected) return directives;
    const selectionSet = this.parseSelectionSet();
    if (selectionSet instanceof ThrownRejected) return selectionSet;
    this.finish(Kind.InlineFragment, 0, begin2);
    return true;
  }

  parseFragmentDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("fragment"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const fragmentName = this.parseFragmentName();
    if (fragmentName instanceof ThrownRejected) return fragmentName;
    const variableDefinitions = this.parseVariableDefinitions();
    if (variableDefinitions instanceof ThrownRejected) return variableDefinitions;
    const expectKeyword2 = this.expectKeyword(letters("on"));
    if (expectKeyword2 instanceof ThrownRejected) return expectKeyword2;
    const namedType = parserParseNamedType(this);
    if (namedType instanceof ThrownRejected) return namedType;
    const directives = this.parseDirectives();
    if (directives instanceof ThrownRejected) return directives;
    const selectionSet = this.parseSelectionSet();
    if (selectionSet instanceof ThrownRejected) return selectionSet;
    this.finish(Kind.FragmentDefinition, 0, begin2);
    return true;
  }

  parseFragmentName(this: Pinned<Parser>): true | ThrownRejected {
    if (this.isKeyword(this.token, letters("on"))) {
      this.unexpected(Message.ExpectedName);
      return new ThrownRejected(true);
    }
    return this.parseName();
  }

  parseValueLiteral(this: Pinned<Parser>, isConst: boolean): true | ThrownRejected {
    const value = isConst ? parserParseConstValue : parserParseValue;
    switch (this.token.kind) {
      case TokenKind.BracketL: {
        const result = this.checkDepth();
        if (result instanceof ThrownRejected) return result;
        const begin2 = this.begin();
        const any2 = this.any(TokenKind.BracketL, value, TokenKind.BracketR);
        if (any2 instanceof ThrownRejected) return any2;
        this.finish(Kind.ListValue, 0, begin2);
        return true;
      }
      case TokenKind.BraceL: {
        const result = this.checkDepth();
        if (result instanceof ThrownRejected) return result;
        const begin2 = this.begin();
        const field = isConst ? parserParseConstObjectField : parserParseObjectField;
        const any2 = this.any(TokenKind.BraceL, field, TokenKind.BraceR);
        if (any2 instanceof ThrownRejected) return any2;
        this.finish(Kind.ObjectValue, 0, begin2);
        return true;
      }
      case TokenKind.Int:
        return this.tokenAs(Kind.IntValue, 0);
      case TokenKind.Float:
        return this.tokenAs(Kind.FloatValue, 0);
      case TokenKind.String:
        return this.tokenAs(Kind.StringValue, 0);
      case TokenKind.BlockString:
        return this.tokenAs(Kind.StringValue, IS_BLOCK);
      case TokenKind.Name: {
        const textOf = this.textOf(this.token);
        const kind =
          isText(textOf, "true") || isText(textOf, "false") ? Kind.BooleanValue : isText(textOf, "null") ? Kind.NullValue : Kind.EnumValue;
        return this.tokenAs(kind, 0);
      }
      case TokenKind.Dollar:
        if (!isConst) return this.parseVariable();
        break;
    }
    this.unexpected(Message.ExpectedValue);
    return new ThrownRejected(true);
  }

  /** Returns true if there's at least one directive. */
  parseDirectivesOf(this: Pinned<Parser>, argument: (a: Pinned<Parser>) => true | ThrownRejected): boolean | ThrownRejected {
    const hasAny = this.peek(TokenKind.At);
    while (this.peek(TokenKind.At)) {
      const begin2 = this.begin();
      const result = this.advance();
      if (result instanceof ThrownRejected) return result;
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const optionalMany = this.optionalMany(TokenKind.ParenL, argument, TokenKind.ParenR);
      if (optionalMany instanceof ThrownRejected) return optionalMany;
      this.finish(Kind.Directive, 0, begin2);
    }
    return hasAny;
  }

  parseDirectives(this: Pinned<Parser>): boolean | ThrownRejected {
    "use inline";
    const result = this.parseDirectivesOf(parserParseArgument);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  parseConstDirectives(this: Pinned<Parser>): boolean | ThrownRejected {
    "use inline";
    const result = this.parseDirectivesOf(parserParseConstArgument);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  parseTypeReference(this: Pinned<Parser>): true | ThrownRejected {
    const result = this.checkDepth();
    if (result instanceof ThrownRejected) return result;
    const begin2 = this.begin();
    const eat = this.eat(TokenKind.BracketL);
    if (eat instanceof ThrownRejected) return eat;
    if (eat) {
      const typeReference = this.parseTypeReference();
      if (typeReference instanceof ThrownRejected) return typeReference;
      const expect = this.expect(TokenKind.BracketR);
      if (expect instanceof ThrownRejected) return expect;
      this.finish(Kind.ListType, 0, begin2);
    } else {
      const namedType = parserParseNamedType(this);
      if (namedType instanceof ThrownRejected) return namedType;
    }
    const eat2 = this.eat(TokenKind.Bang);
    if (eat2 instanceof ThrownRejected) return eat2;
    if (eat2) this.finish(Kind.NonNullType, 0, begin2);
    return true;
  }

  peekDescription(this: Pinned<Parser>): boolean {
    "use inline";
    return this.peek(TokenKind.String) || this.peek(TokenKind.BlockString);
  }

  parseDescription(this: Pinned<Parser>): true | ThrownRejected {
    const kind = this.token.kind;
    if (kind === TokenKind.String) return this.tokenAs(Kind.StringValue, 0);
    if (kind === TokenKind.BlockString) return this.tokenAs(Kind.StringValue, IS_BLOCK);
    return true;
  }

  parseSchemaDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("schema"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    const many = this.many(TokenKind.BraceL, parserParseOperationTypeDefinition, TokenKind.BraceR);
    if (many instanceof ThrownRejected) return many;
    this.finish(Kind.SchemaDefinition, 0, begin2);
    return true;
  }

  parseScalarTypeDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("scalar"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    this.finish(Kind.ScalarTypeDefinition, 0, begin2);
    return true;
  }

  /** `type A implements B @c { .. }`, `interface A ..` */
  parseObjectLikeDefinition(this: Pinned<Parser>, keyword: Bytes, kind: Kind): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(keyword);
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    const implementsInterfaces = this.parseImplementsInterfaces();
    if (implementsInterfaces instanceof ThrownRejected) return implementsInterfaces;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    const fieldsDefinition = this.parseFieldsDefinition();
    if (fieldsDefinition instanceof ThrownRejected) return fieldsDefinition;
    this.finish(kind, 0, begin2);
    return true;
  }

  parseImplementsInterfaces(this: Pinned<Parser>): boolean | ThrownRejected {
    "use inline";
    const hasKeyword = this.eatKeyword(letters("implements"));
    if (hasKeyword instanceof ThrownRejected) return hasKeyword;
    if (hasKeyword) {
      const delimitedMany = this.delimitedMany(TokenKind.Amp, parserParseNamedType);
      if (delimitedMany instanceof ThrownRejected) return delimitedMany;
    }
    return hasKeyword;
  }

  parseFieldsDefinition(this: Pinned<Parser>): boolean | ThrownRejected {
    const result = this.optionalMany(TokenKind.BraceL, parserParseFieldDefinition, TokenKind.BraceR);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  parseArgumentDefinitions(this: Pinned<Parser>): boolean | ThrownRejected {
    const result = this.optionalMany(TokenKind.ParenL, parserParseInputValueDefinition, TokenKind.ParenR);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  parseUnionTypeDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("union"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    const unionMemberTypes = this.parseUnionMemberTypes();
    if (unionMemberTypes instanceof ThrownRejected) return unionMemberTypes;
    this.finish(Kind.UnionTypeDefinition, 0, begin2);
    return true;
  }

  parseUnionMemberTypes(this: Pinned<Parser>): boolean | ThrownRejected {
    "use inline";
    const hasEquals = this.eat(TokenKind.Equals);
    if (hasEquals instanceof ThrownRejected) return hasEquals;
    if (hasEquals) {
      const delimitedMany = this.delimitedMany(TokenKind.Pipe, parserParseNamedType);
      if (delimitedMany instanceof ThrownRejected) return delimitedMany;
    }
    return hasEquals;
  }

  parseEnumTypeDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("enum"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    const enumValuesDefinition = this.parseEnumValuesDefinition();
    if (enumValuesDefinition instanceof ThrownRejected) return enumValuesDefinition;
    this.finish(Kind.EnumTypeDefinition, 0, begin2);
    return true;
  }

  parseEnumValuesDefinition(this: Pinned<Parser>): boolean | ThrownRejected {
    const result = this.optionalMany(TokenKind.BraceL, parserParseEnumValueDefinition, TokenKind.BraceR);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  parseInputObjectTypeDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("input"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    const inputFieldsDefinition = this.parseInputFieldsDefinition();
    if (inputFieldsDefinition instanceof ThrownRejected) return inputFieldsDefinition;
    this.finish(Kind.InputObjectTypeDefinition, 0, begin2);
    return true;
  }

  parseInputFieldsDefinition(this: Pinned<Parser>): boolean | ThrownRejected {
    const result = this.optionalMany(TokenKind.BraceL, parserParseInputValueDefinition, TokenKind.BraceR);
    if (result instanceof ThrownRejected) return result;
    return result;
  }

  /** `extend ..`. An extension has to add something. */
  parseTypeSystemExtension(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.expectKeyword(letters("extend"));
    if (result instanceof ThrownRejected) return result;
    const keyword2 = this.expect(TokenKind.Name);
    if (keyword2 instanceof ThrownRejected) return keyword2;
    const keyword = this.textOf(keyword2);
    let kind: Kind;
    let addsSomething: boolean;
    if (isText(keyword, "schema")) {
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      const hasTypes = this.optionalMany(TokenKind.BraceL, parserParseOperationTypeDefinition, TokenKind.BraceR);
      if (hasTypes instanceof ThrownRejected) return hasTypes;
      kind = Kind.SchemaExtension;
      addsSomething = hasDirectives || hasTypes;
    } else if (isText(keyword, "scalar")) {
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      kind = Kind.ScalarTypeExtension;
      addsSomething = hasDirectives;
    } else if (isText(keyword, "type") || isText(keyword, "interface")) {
      const kind2 = isText(keyword, "type") ? Kind.ObjectTypeExtension : Kind.InterfaceTypeExtension;
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const hasInterfaces = this.parseImplementsInterfaces();
      if (hasInterfaces instanceof ThrownRejected) return hasInterfaces;
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      const hasFields = this.parseFieldsDefinition();
      if (hasFields instanceof ThrownRejected) return hasFields;
      kind = kind2;
      addsSomething = hasInterfaces || hasDirectives || hasFields;
    } else if (isText(keyword, "union")) {
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      const hasTypes = this.parseUnionMemberTypes();
      if (hasTypes instanceof ThrownRejected) return hasTypes;
      kind = Kind.UnionTypeExtension;
      addsSomething = hasDirectives || hasTypes;
    } else if (isText(keyword, "enum")) {
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      const hasValues = this.parseEnumValuesDefinition();
      if (hasValues instanceof ThrownRejected) return hasValues;
      kind = Kind.EnumTypeExtension;
      addsSomething = hasDirectives || hasValues;
    } else if (isText(keyword, "input")) {
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      const hasFields = this.parseInputFieldsDefinition();
      if (hasFields instanceof ThrownRejected) return hasFields;
      kind = Kind.InputObjectTypeExtension;
      addsSomething = hasDirectives || hasFields;
    } else if (isText(keyword, "directive")) {
      const expect = this.expect(TokenKind.At);
      if (expect instanceof ThrownRejected) return expect;
      const name = this.parseName();
      if (name instanceof ThrownRejected) return name;
      const hasDirectives = this.parseConstDirectives();
      if (hasDirectives instanceof ThrownRejected) return hasDirectives;
      kind = Kind.DirectiveExtension;
      addsSomething = hasDirectives;
    } else {
      this.unexpected(Message.ExpectedDefinition);
      return new ThrownRejected(true);
    }
    if (!addsSomething) {
      rejectionNote(new ToRejectionOfParser(this), Message.EmptyExtension, this.lastEnd);
      return new ThrownRejected(true);
    }
    this.finish(kind, 0, begin2);
    return true;
  }

  parseDirectiveDefinition(this: Pinned<Parser>): true | ThrownRejected {
    const begin2 = this.begin();
    const result = this.parseDescription();
    if (result instanceof ThrownRejected) return result;
    const expectKeyword = this.expectKeyword(letters("directive"));
    if (expectKeyword instanceof ThrownRejected) return expectKeyword;
    const expect = this.expect(TokenKind.At);
    if (expect instanceof ThrownRejected) return expect;
    const name = this.parseName();
    if (name instanceof ThrownRejected) return name;
    const argumentDefinitions = this.parseArgumentDefinitions();
    if (argumentDefinitions instanceof ThrownRejected) return argumentDefinitions;
    const constDirectives = this.parseConstDirectives();
    if (constDirectives instanceof ThrownRejected) return constDirectives;
    const isRepeatable = this.eatKeyword(letters("repeatable"));
    if (isRepeatable instanceof ThrownRejected) return isRepeatable;
    const expectKeyword2 = this.expectKeyword(letters("on"));
    if (expectKeyword2 instanceof ThrownRejected) return expectKeyword2;
    const delimitedMany = this.delimitedMany(TokenKind.Pipe, parserParseDirectiveLocation);
    if (delimitedMany instanceof ThrownRejected) return delimitedMany;
    this.finish(Kind.DirectiveDefinition, isRepeatable ? IS_BLOCK : 0, begin2);
    return true;
  }
}

export function parse(text: Bytes, tree: Pinned<Tree>): true | ThrownSyntaxErrorSyntaxError {
  tree.nodes.length = 0;
  tree.children.length = 0;
  tree.comments.length = 0;
  tree.pending.length = 0;
  if (text.length > 0xffffffff) return new ThrownSyntaxErrorSyntaxError(new SyntaxError(Message.TooLarge, 0));
  const parser = pinned(
    new Parser(
      text,
      tree,
      /* rejection */ SyntaxError.default(),
      new Token(TokenKind.StartOfFile, 0, 0),
      /* next */ null,
      /* lastEnd */ 0,
      /* stackCheck */ checkForTree(),
    ),
  );
  if (parser.parseDocument() instanceof ThrownRejected) {
    return new ThrownSyntaxErrorSyntaxError(rejectionReason(new ToRejectionOfParser(parser)));
  }

  return true;
}

/** The error for a missing token of `kind`. */
function expected(kind: TokenKind): Message {
  "use cold";
  return EXPECTED_TABLE_2[kind];
}

function parserParseDefinition(self: Pinned<Parser>): true | ThrownRejected {
  if (self.peek(TokenKind.BraceL)) return self.parseOperationDefinition();
  const hasDescription = self.peekDescription();
  let keyword: Token;
  if (hasDescription) {
    const result = self.lookahead();
    if (result instanceof ThrownRejected) return result;
    keyword = result;
  } else {
    keyword = self.token;
  }
  if (keyword.kind !== TokenKind.Name) {
    self.unexpected(Message.ExpectedDefinition);
    return new ThrownRejected(true);
  }
  const textOf = self.textOf(keyword);
  if (isText(textOf, "schema")) return self.parseSchemaDefinition();
  if (isText(textOf, "scalar")) return self.parseScalarTypeDefinition();
  if (isText(textOf, "type")) return self.parseObjectLikeDefinition(letters("type"), Kind.ObjectTypeDefinition);
  if (isText(textOf, "interface")) return self.parseObjectLikeDefinition(letters("interface"), Kind.InterfaceTypeDefinition);
  if (isText(textOf, "union")) return self.parseUnionTypeDefinition();
  if (isText(textOf, "enum")) return self.parseEnumTypeDefinition();
  if (isText(textOf, "input")) return self.parseInputObjectTypeDefinition();
  if (isText(textOf, "directive")) return self.parseDirectiveDefinition();
  if (isText(textOf, "query") || isText(textOf, "mutation") || isText(textOf, "subscription")) return self.parseOperationDefinition();
  if (isText(textOf, "fragment")) return self.parseFragmentDefinition();
  if (isText(textOf, "extend") && !hasDescription) return self.parseTypeSystemExtension();
  self.unexpected(Message.ExpectedDefinition);
  return new ThrownRejected(true);
}

function parserParseVariableDefinition(self: Pinned<Parser>): true | ThrownRejected {
  const begin2 = self.begin();
  const result = self.parseDescription();
  if (result instanceof ThrownRejected) return result;
  const variable = self.parseVariable();
  if (variable instanceof ThrownRejected) return variable;
  const expect = self.expect(TokenKind.Colon);
  if (expect instanceof ThrownRejected) return expect;
  const typeReference = self.parseTypeReference();
  if (typeReference instanceof ThrownRejected) return typeReference;
  const eat = self.eat(TokenKind.Equals);
  if (eat instanceof ThrownRejected) return eat;
  if (eat) {
    const constValue = parserParseConstValue(self);
    if (constValue instanceof ThrownRejected) return constValue;
  }
  const constDirectives = self.parseConstDirectives();
  if (constDirectives instanceof ThrownRejected) return constDirectives;
  self.finish(Kind.VariableDefinition, 0, begin2);
  return true;
}

function parserParseSelection(self: Pinned<Parser>): true | ThrownRejected {
  if (self.peek(TokenKind.Spread)) return self.parseFragment();
  return self.parseField();
}

function parserParseArgument(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseNamedValue(Kind.Argument, parserParseValue);
}

function parserParseConstArgument(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseNamedValue(Kind.Argument, parserParseConstValue);
}

function parserParseFragmentArgument(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseNamedValue(Kind.FragmentArgument, parserParseValue);
}

function parserParseValue(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseValueLiteral(false);
}

function parserParseConstValue(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseValueLiteral(true);
}

function parserParseObjectField(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseNamedValue(Kind.ObjectField, parserParseValue);
}

function parserParseConstObjectField(self: Pinned<Parser>): true | ThrownRejected {
  "use inline";
  return self.parseNamedValue(Kind.ObjectField, parserParseConstValue);
}

function parserParseNamedType(self: Pinned<Parser>): true | ThrownRejected {
  const begin2 = self.begin();
  const result = self.parseName();
  if (result instanceof ThrownRejected) return result;
  self.finish(Kind.NamedType, 0, begin2);
  return true;
}

function parserParseOperationTypeDefinition(self: Pinned<Parser>): true | ThrownRejected {
  const begin2 = self.begin();
  const operation = self.parseOperationType();
  if (operation instanceof ThrownRejected) return operation;
  const expect = self.expect(TokenKind.Colon);
  if (expect instanceof ThrownRejected) return expect;
  const namedType = parserParseNamedType(self);
  if (namedType instanceof ThrownRejected) return namedType;
  self.finish(Kind.OperationTypeDefinition, operation, begin2);
  return true;
}

function parserParseFieldDefinition(self: Pinned<Parser>): true | ThrownRejected {
  const begin2 = self.begin();
  const result = self.parseDescription();
  if (result instanceof ThrownRejected) return result;
  const name = self.parseName();
  if (name instanceof ThrownRejected) return name;
  const argumentDefinitions = self.parseArgumentDefinitions();
  if (argumentDefinitions instanceof ThrownRejected) return argumentDefinitions;
  const expect = self.expect(TokenKind.Colon);
  if (expect instanceof ThrownRejected) return expect;
  const typeReference = self.parseTypeReference();
  if (typeReference instanceof ThrownRejected) return typeReference;
  const constDirectives = self.parseConstDirectives();
  if (constDirectives instanceof ThrownRejected) return constDirectives;
  self.finish(Kind.FieldDefinition, 0, begin2);
  return true;
}

function parserParseInputValueDefinition(self: Pinned<Parser>): true | ThrownRejected {
  const begin2 = self.begin();
  const result = self.parseDescription();
  if (result instanceof ThrownRejected) return result;
  const name = self.parseName();
  if (name instanceof ThrownRejected) return name;
  const expect = self.expect(TokenKind.Colon);
  if (expect instanceof ThrownRejected) return expect;
  const typeReference = self.parseTypeReference();
  if (typeReference instanceof ThrownRejected) return typeReference;
  const eat = self.eat(TokenKind.Equals);
  if (eat instanceof ThrownRejected) return eat;
  if (eat) {
    const constValue = parserParseConstValue(self);
    if (constValue instanceof ThrownRejected) return constValue;
  }
  const constDirectives = self.parseConstDirectives();
  if (constDirectives instanceof ThrownRejected) return constDirectives;
  self.finish(Kind.InputValueDefinition, 0, begin2);
  return true;
}

function parserParseEnumValueDefinition(self: Pinned<Parser>): true | ThrownRejected {
  const begin2 = self.begin();
  const result = self.parseDescription();
  if (result instanceof ThrownRejected) return result;
  const textOf = self.textOf(self.token);
  if (isText(textOf, "true") || isText(textOf, "false") || isText(textOf, "null")) {
    self.unexpected(Message.ExpectedName);
    return new ThrownRejected(true);
  }
  const name = self.parseName();
  if (name instanceof ThrownRejected) return name;
  const constDirectives = self.parseConstDirectives();
  if (constDirectives instanceof ThrownRejected) return constDirectives;
  self.finish(Kind.EnumValueDefinition, 0, begin2);
  return true;
}

function parserParseDirectiveLocation(self: Pinned<Parser>): true | ThrownRejected {
  const textOf = self.textOf(self.token);
  if (LOCATIONS.some(other => isSame(other, textOf))) return self.parseName();
  self.unexpected(Message.ExpectedDirectiveLocation);
  return new ThrownRejected(true);
}

const LOCATIONS: Lasting<Bytes[]> = [
  letters("QUERY"),
  letters("MUTATION"),
  letters("SUBSCRIPTION"),
  letters("FIELD"),
  letters("FRAGMENT_DEFINITION"),
  letters("FRAGMENT_SPREAD"),
  letters("INLINE_FRAGMENT"),
  letters("VARIABLE_DEFINITION"),
  letters("FRAGMENT_VARIABLE_DEFINITION"),
  letters("SCHEMA"),
  letters("SCALAR"),
  letters("OBJECT"),
  letters("FIELD_DEFINITION"),
  letters("ARGUMENT_DEFINITION"),
  letters("INTERFACE"),
  letters("UNION"),
  letters("ENUM"),
  letters("ENUM_VALUE"),
  letters("INPUT_OBJECT"),
  letters("INPUT_FIELD_DEFINITION"),
  letters("DIRECTIVE_DEFINITION"),
];

// From src/format/graphql/parser.rs:
// A port of the lexer and parser of graphql-js 17, which Prettier uses, with `experimentalFragmentArguments` enabled.
