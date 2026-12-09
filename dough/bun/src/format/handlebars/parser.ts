"use on demand";
"use among threads";
import { indexOfChar, oneByte, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, wrappingSub } from "../../../rust/core.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, floatOf, latin1, letters, subarray } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { containsJsLineBreak } from "../../bun-core/string/immutable/whitespace.ts";
import {
  AST_NOTHING,
  CHAINED,
  CLOSE_CLOSE,
  CLOSE_OPEN,
  Call,
  type HandlebarsAstKind,
  HandlebarsAstKindKind,
  Head,
  INVERSE_CLOSE,
  INVERSE_OPEN,
  OPEN_CLOSE,
  OPEN_OPEN,
  Range,
  TEXT_EMPTY,
  Text,
  type Tree,
  withStripOfKind,
} from "./ast.ts";
import { ErrorKind, type HandlebarsError, ThrownHandlebarsError } from "./index.ts";
import { Token, TokenKind, idLen } from "./lexer.ts";
import { Stack } from "../stack.ts";
import { Message, type SyntaxError, rejectionNote } from "../syntax-error.ts";

const EXPECTED_TABLE: Inline<Lasting<Message[]>, 31> = [
  94, 94, 94, 18, 94, 33, 94, 94, 94, 94, 94, 94, 94, 94, 94, 94, 94, 22, 94, 94, 33, 33, 94, 94, 94, 94, 94, 94, 94, 94, 94,
];

export const enum StatementKindTag {
  /** `start..end` is its value. */
  Content,
  Comment,
  Mustache,
  /**
   * The statements after `{{#a}}` come next in the list, up to `firstEnd`. Then come the statements after
   * `{{else}}`, up to `next`.
   */
  Block,
  /** Partials and decorators. */
  Unsupported,
}
export type StatementKind =
  | { readonly kind: StatementKindTag.Content }
  | { readonly kind: StatementKindTag.Comment; readonly value: Text }
  | { readonly kind: StatementKindTag.Mustache; readonly node: u32; readonly isValid: boolean; readonly isVerbatim: boolean }
  | {
      readonly kind: StatementKindTag.Block;
      readonly node: u32;
      readonly firstEnd: u32;
      readonly hasSecond: boolean;
      readonly isInverted: boolean;
      readonly isValid: boolean;
      readonly isVerbatim: boolean;
      readonly blockParams: Range;
    }
  | { readonly kind: StatementKindTag.Unsupported };

export class Statement implements Value {
  constructor(
    readonly kind: StatementKind,
    readonly start: u32,
    readonly end: u32,
    /** Index of the next statement after this one and everything nested in it. */
    readonly next: u32,
  ) {}

  withKind(value: StatementKind): Statement {
    "use inline";
    return new Statement(/* kind */ value, this.start, this.end, this.next);
  }

  withEnd(value: u32): Statement {
    "use inline";
    return new Statement(this.kind, this.start, /* end */ value, this.next);
  }

  withNext(value: u32): Statement {
    "use inline";
    return new Statement(this.kind, this.start, this.end, /* next */ value);
  }
}

/** `original` of a path or a literal. */
const enum OriginalKind {
  Text,
  Number,
  Boolean,
  Undefined,
  Null,
}
type Original =
  | { readonly kind: OriginalKind.Text; readonly value: Text }
  | { readonly kind: OriginalKind.Number; readonly value: number }
  | { readonly kind: OriginalKind.Boolean; readonly value: boolean }
  | { readonly kind: OriginalKind.Undefined }
  | { readonly kind: OriginalKind.Null };

const enum Class {
  Path,
  SubExpression,
  Literal,
  /** `(a=b)` */
  HashLiteral,
}

class Expression implements Value {
  constructor(
    readonly node: u32,
    readonly class_: Class,
    readonly isValid: boolean,
    readonly original: Original,
    /** `original === "...attributes"` */
    readonly isSplat: boolean,
  ) {}
}

/** The `strip` of an opening or closing tag. */
class Strip implements Value {
  constructor(
    readonly open: boolean,
    readonly close: boolean,
  ) {}

  static default(): Strip {
    return new Strip(false, false);
  }

  flags(open: u8, close: u8): u8 {
    "use inline";
    return (this.open ? open : 0) | (this.close ? close : 0);
  }
}

/** `helperName expr* hash? blockParams?` and the closing token. */
class Header implements Value {
  constructor(
    readonly path: Expression,
    readonly call: Call,
    readonly isValid: boolean,
    readonly isVerbatim: boolean,
    readonly blockParams: Range,
    readonly strip: Strip,
  ) {}
}

/** `inverseChain` or `inverseAndProgram`. */
class Inverse implements Value {
  constructor(
    readonly strip: Strip,
    /** `{{else if a}}`: the block it turns into. */
    readonly chained: u32 | null,
    /** The chained block is printed verbatim. It doesn't have its own closing tag, so the enclosing block must be too. */
    readonly isVerbatim: boolean,
  ) {}
}

const enum PrefixKind {
  None,
  /** `@` */
  Data,
  /** `(a).`, which starts at this offset. */
  SubExpression,
}
type Prefix =
  | { readonly kind: PrefixKind.None }
  | { readonly kind: PrefixKind.Data; readonly value: Token }
  | { readonly kind: PrefixKind.SubExpression; readonly value: usize };

class Segment implements Value {
  constructor(
    readonly part: Text,
    readonly isLiteral: boolean,
    readonly separator: Token | null,
    readonly token: Token,
  ) {}
}

/** `/^this(?:\..+)?$/u` */
function isThisPath(original: Bytes): boolean {
  const rest = stripPrefix(original, "this");
  if (rest !== null && rest.length === 0) return true;
  if (rest !== null && rest.length >= 1 && rest[0] === ch(".")) {
    const rest2 = cut(rest, 1);
    return rest2.length !== 0 && !containsJsLineBreak(rest2);
  }
  return false;
}

class Parser implements Value {
  constructor(
    readonly source: Bytes,
    readonly rejection: Aim<SyntaxError>,
    readonly tokens: Lasting<Token[]>,
    public at: usize,
    readonly tree: Pinned<Tree>,
    readonly statements: Pinned<Vec<Statement>>,
    /** The params and pairs of the calls being parsed. */
    readonly pending: Inline<Pinned<Vec<u32>>>,
    readonly stack: Inline<Pinned<Stack>>,
    /** Set when part of what was parsed since the last reset didn't end up in any node. */
    public hasDropped: boolean,
  ) {}

  peek(this: Pinned<Parser>): Token {
    return this.peekAt(0);
  }

  peekAt(this: Pinned<Parser>, ahead: usize): Token {
    "use inline";
    const at = this.at + ahead;
    return at < this.tokens.length ? this.tokens[at] : new Token(TokenKind.Eof, this.source.length >>> 0, this.source.length >>> 0);
  }

  next(this: Pinned<Parser>): Token {
    const token = this.peek();
    this.at++;
    return token;
  }

  /** Reports `message` at the last consumed token. */
  error(this: Pinned<Parser>, message: Message): HandlebarsError {
    "use cold";
    const at = Math.max(this.at - 1, 0);
    const token = at < this.tokens.length ? this.tokens[at] : null;
    const [kind, start]: [TokenKind, u32] = token !== null ? [token.kind, token.start] : [TokenKind.Eof, this.source.length >>> 0];
    rejectionNote(this.rejection, kind === TokenKind.Eof ? Message.UnexpectedEnd : message, start);
    return { kind: ErrorKind.Syntax, value: true };
  }

  expect(this: Pinned<Parser>, kind: TokenKind): Token | ThrownHandlebarsError {
    "use inline";
    const token = this.next();
    if (token.kind === kind) return token;
    return new ThrownHandlebarsError(this.error(expected(kind)));
  }

  /** Call before parsing anything that can nest. */
  enter(this: Pinned<Parser>): true | ThrownHandlebarsError {
    if (this.stack.hasRoom()) return true;
    return new ThrownHandlebarsError({ kind: ErrorKind.NestedTooDeeply });
  }

  slice(this: Pinned<Parser>, token: Token): Bytes {
    "use inline";
    return token.start <= token.end && token.end <= this.source.length ? cut(this.source, token.start, token.end) : NOTHING;
  }

  text(this: Pinned<Parser>, text: Text): Bytes {
    return this.tree.text(this.source, text);
  }

  /** `stripFlags` */
  strip(this: Pinned<Parser>, open: Token, close: Token): Strip {
    const close2 = this.slice(close);
    const all = this.slice(open);
    return new Strip(2 < all.length && all[2] === ch("~"), close2.length >= 3 && close2[close2.length - 3] === ch("~"));
  }

  addStatement(this: Pinned<Parser>, kind: StatementKind, start: u32, end: u32): usize {
    const next = this.statements.length + 1;
    this.statements.push(new Statement(kind, start, end, next));
    return this.statements.length - 1;
  }

  /** Ends statement `index` at the last consumed token. All statements added after it are nested in it. */
  endStatement(this: Pinned<Parser>, index: usize, kind: StatementKind): void {
    const next = this.statements.length;
    const at = wrappingSub(this.at, 1);
    const end = at < this.tokens.length ? this.tokens[at].end : 0;
    if (index < this.statements.length) {
      this.statements.room[index] = this.statements.room[index].withKind(kind);
      this.statements.room[index] = this.statements.room[index].withEnd(end);
      this.statements.room[index] = this.statements.room[index].withNext(next);
    }
  }

  /** Removes the backslash from every backslash followed by one of `escaped`. */
  unescape(this: Pinned<Parser>, start: usize, end: usize, escaped: Bytes): Text {
    const source = this.source;
    const text = start <= end && end <= source.length ? cut(source, start, end) : NOTHING;
    let containsChar2 = !containsChar(text, ch("\\"));
    if (!containsChar2) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, text.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: boolean = false;
      for (let item = from; item < end; item++) {
        if (text[item] === ch("\\")) {
          const at = item + 1;
          if (at < text.length && indexOfChar(escaped, text[at]) !== null) {
            found = true;
            break;
          }
        }
      }
      containsChar2 = !found;
    }
    if (containsChar2) return Text.source(start, end);
    const owned = this.tree.startText();
    let at: usize = 0;
    let copied: usize = 0;
    while (at < text.length) {
      const at2 = at;
      if (text[at2] === ch("\\") && holdsFor(at2 + 1, at => at < text.length && indexOfChar(escaped, text[at]) !== null)) {
        this.tree.write(cut(text, copied, at));
        copied = at + 1;
        at += 2;
      } else {
        at++;
      }
    }
    this.tree.write(cut(text, copied));
    return this.tree.endText(owned);
  }

  /** `yytext` of an `ID`. */
  idText(this: Pinned<Parser>, token: Token): Text {
    "use inline";
    const { start, end } = token;
    if (start < this.source.length && this.source[start] === ch("[")) return this.unescape(start, end, letters("\\]"));
    return Text.source(start, end);
  }

  /** Returns `yy.id(token)`, and whether it differs from the token's text. */
  id(this: Pinned<Parser>, token: Token): [Text, boolean] {
    const text = this.idText(token);
    const text2 = this.text(text);
    if (text2.length >= 2 && text2[0] === ch("[") && text2[text2.length - 1] === ch("]")) {
      const inner = cut(text2, 1, text2.length - 1);
      if (!containsJsLineBreak(inner)) return [text.withoutEnds(), true];
    }
    return [text, false];
  }

  static canStartExpression(kind: TokenKind): boolean {
    switch (kind) {
      case TokenKind.OpenSexpr:
      case TokenKind.Id:
      case TokenKind.Data:
      case TokenKind.String:
      case TokenKind.Number:
      case TokenKind.Boolean:
      case TokenKind.Undefined:
      case TokenKind.Null:
        return true;
      default:
        return false;
    }
  }

  isAtHash(this: Pinned<Parser>): boolean {
    return this.peek().kind === TokenKind.Id && this.peekAt(1).kind === TokenKind.Equals;
  }

  literal(this: Pinned<Parser>, kind: HandlebarsAstKind, original: Original, isSplat: boolean): Expression {
    "use inline";
    const token = this.next();
    return new Expression(/* node */ this.tree.add(kind, token.start, token.end), Class.Literal, /* isValid */ true, original, isSplat);
  }

  /** `expr` */
  expression(this: Pinned<Parser>): Expression | ThrownHandlebarsError {
    const token = this.peek();
    switch (token.kind) {
      case TokenKind.OpenSexpr: {
        const expression2 = this.subExpression();
        if (expression2 instanceof ThrownHandlebarsError) return expression2;
        const kind = this.peek().kind;
        if (kind === TokenKind.Sep || kind === TokenKind.PrivateSep) {
          this.next();
          const path = this.path({ kind: PrefixKind.SubExpression, value: token.start });
          if (path instanceof ThrownHandlebarsError) return path;
          return path;
        }
        return expression2;
      }
      case TokenKind.Id: {
        const result = this.path({ kind: PrefixKind.None });
        if (result instanceof ThrownHandlebarsError) return result;
        return result;
      }
      case TokenKind.Data: {
        this.next();
        const result = this.path({ kind: PrefixKind.Data, value: token });
        if (result instanceof ThrownHandlebarsError) return result;
        return result;
      }
      case TokenKind.String: {
        const all = this.slice(token);
        const quote = all.length > 0 ? all[0] : ch('"');
        const value = this.unescape(token.start + 1, token.end - 1, oneByte(quote));
        const isSplat = isText(this.text(value), "...attributes");
        return this.literal({ kind: HandlebarsAstKindKind.String, value }, { kind: OriginalKind.Text, value }, isSplat);
      }
      case TokenKind.Number: {
        const bytes = this.slice(token);
        const x = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
        const value = x ?? floatOf(0x7ff8000000000000n);
        const token2 = Text.source(token.start, token.end);
        return this.literal({ kind: HandlebarsAstKindKind.Number, token: token2 }, { kind: OriginalKind.Number, value }, false);
      }
      case TokenKind.Boolean: {
        const value = isText(this.slice(token), "true");
        return this.literal({ kind: HandlebarsAstKindKind.Boolean, value }, { kind: OriginalKind.Boolean, value }, false);
      }
      case TokenKind.Undefined:
        return this.literal({ kind: HandlebarsAstKindKind.Undefined }, { kind: OriginalKind.Undefined }, false);
      case TokenKind.Null:
        return this.literal({ kind: HandlebarsAstKindKind.Null }, { kind: OriginalKind.Null }, false);
      default:
        return new ThrownHandlebarsError(this.error(Message.UnexpectedToken));
    }
  }

  /** `helperName`: an expression that isn't entirely in parentheses. */
  helperName(this: Pinned<Parser>): Expression | ThrownHandlebarsError {
    "use inline";
    const expression = this.expression();
    if (expression instanceof ThrownHandlebarsError) return expression;
    const expressionClass = expression.class_;
    if (expressionClass === Class.SubExpression || expressionClass === Class.HashLiteral)
      return new ThrownHandlebarsError(this.error(Message.UnexpectedToken));
    return expression;
  }

  /** Parses `hashSegment+` into `pending`. Returns true if all values are valid. */
  hash(this: Pinned<Parser>): boolean | ThrownHandlebarsError {
    let isValid: boolean = true;
    while (this.isAtHash()) {
      const token = this.next();
      const [key, isLiteral]: [Text, boolean] = this.id(token);
      // Prettier prints the key without brackets even if it needs them.
      const name = this.text(key);
      const isName = name.length !== 0 && idLen(name) === name.length;
      const key2 = isName || (!isLiteral && !startsWithText(name, "[")) ? key : Text.source(token.start, token.end);
      this.next();
      const value = this.expression();
      if (value instanceof ThrownHandlebarsError) return value;
      isValid &&= value.isValid && value.class_ !== Class.HashLiteral;
      const at = this.at - 1;
      const end = at < this.tokens.length ? this.tokens[at].end : 0;
      const add = this.tree.add({ kind: HandlebarsAstKindKind.HashPair, key: key2, value: value.node }, token.start, end);
      this.pending.push(add);
    }
    return isValid;
  }

  /** `expr* hash?` after `path`, plus `acceptCallNodes` from `@glimmer/syntax`. */
  withCall(this: Pinned<Parser>, path: Expression): [Call, boolean] | ThrownHandlebarsError {
    const base = this.pending.length;
    let isValid: boolean = true;
    while (Parser.canStartExpression(this.peek().kind) && !this.isAtHash()) {
      const param = this.expression();
      if (param instanceof ThrownHandlebarsError) return param;
      isValid &&= param.isValid && param.class_ !== Class.HashLiteral;
      this.pending.push(param.node);
    }
    const params = this.tree.addList(subarray(this.pending.room, base, this.pending.length));
    this.pending.truncate(base);
    const result = this.hash();
    if (result instanceof ThrownHandlebarsError) return result;
    isValid &&= result;
    const pairs = this.tree.addList(subarray(this.pending.room, base, this.pending.length));
    this.pending.truncate(base);
    let node: u32;
    let isPathValid: boolean;
    switch (path.class_) {
      case Class.Path:
      case Class.SubExpression:
        node = path.node;
        isPathValid = path.isValid;
        break;
      case Class.Literal:
        node = path.node;
        isPathValid = false;
        break;
      default:
        // It's treated as `undefined`, which only matters where its position is read.
        node = AST_NOTHING;
        isPathValid = !params.isEmpty();
        break;
    }
    this.hasDropped ||= path.class_ === Class.HashLiteral;
    return [new Call(node, params, pairs), isValid && isPathValid];
  }

  /** `sexpr` */
  subExpression(this: Pinned<Parser>): Expression | ThrownHandlebarsError {
    const result = this.enter();
    if (result instanceof ThrownHandlebarsError) return result;
    const open = this.next();
    if (this.isAtHash()) {
      const base = this.pending.length;
      const hash = this.hash();
      if (hash instanceof ThrownHandlebarsError) return hash;
      this.pending.truncate(base);
      const expect = this.expect(TokenKind.CloseSexpr);
      if (expect instanceof ThrownHandlebarsError) return expect;
      return new Expression(
        /* node */ AST_NOTHING,
        Class.HashLiteral,
        /* isValid */ false,
        { kind: OriginalKind.Undefined },
        /* isSplat */ false,
      );
    }
    const path = this.expression();
    if (path instanceof ThrownHandlebarsError) return path;
    const withCall = this.withCall(path);
    if (withCall instanceof ThrownHandlebarsError) return withCall;
    const [call, isValid] = withCall;
    const close = this.expect(TokenKind.CloseSexpr);
    if (close instanceof ThrownHandlebarsError) return close;
    return new Expression(
      /* node */ this.tree.add({ kind: HandlebarsAstKindKind.SubExpression, call }, open.start, close.end),
      Class.SubExpression,
      isValid,
      { kind: OriginalKind.Undefined },
      /* isSplat */ false,
    );
  }

  /** `pathSegments`, `preparePath`, and `PathExpression` from `@glimmer/syntax`. */
  path(this: Pinned<Parser>, prefix: Prefix): Expression | ThrownHandlebarsError {
    const segments = pinned(new Vec<Segment>(128));
    const result = this.expect(TokenKind.Id);
    if (result instanceof ThrownHandlebarsError) return result;
    let token = result;
    let start: usize;
    let isData: boolean;
    switch (prefix.kind) {
      case PrefixKind.None:
        start = token.start;
        isData = false;
        break;
      case PrefixKind.Data:
        start = prefix.value.start;
        isData = true;
        break;
      case PrefixKind.SubExpression:
        start = prefix.value;
        isData = false;
        break;
    }
    // True while `original` is identical to the source text.
    let holds: boolean;
    switch (prefix.kind) {
      case PrefixKind.None:
        holds = true;
        break;
      case PrefixKind.Data: {
        const data = prefix.value;
        holds = data.end === token.start;
        break;
      }
      case PrefixKind.SubExpression:
        holds = false;
        break;
    }
    let isPlain2 = holds;
    let separator: Token | null = null;
    for (;;) {
      const [part, isLiteral]: [Text, boolean] = this.id(token);
      const at = token.start;
      isPlain2 &&= !(at < this.source.length && this.source[at] === ch("["));
      segments.push(new Segment(part, isLiteral, separator, token));
      const kind = this.peek().kind;
      if (!(kind === TokenKind.Sep || kind === TokenKind.PrivateSep)) break;
      const nextSeparator = this.next();
      const next = this.expect(TokenKind.Id);
      if (next instanceof ThrownHandlebarsError) return next;
      isPlain2 &&= token.end === nextSeparator.start && nextSeparator.end === next.start;
      separator = nextSeparator;
      token = next;
    }
    const end = token.end;
    const parts = pinned(new Vec<Text>(64));
    let dropped: usize = 0;
    let hasPrivateName: boolean = false;
    for (const segment of segments.all()) {
      if (!segment.isLiteral) {
        const text = this.text(segment.part);
        if (isText(text, "..") || (text.length === 1 && text[0] === ch(".")) || isText(text, "this")) {
          if (parts.length !== 0) return new ThrownHandlebarsError(this.error(Message.InvalidPath));
          dropped++;
          continue;
        }
      }
      const separator = segment.separator;
      let text: Text;
      if (separator !== null && separator.kind === TokenKind.PrivateSep) {
        hasPrivateName = true;
        const owned = this.tree.startText();
        this.tree.write(letters("#"));
        this.tree.writeText(this.source, segment.part);
        text = this.tree.endText(owned);
      } else {
        text = segment.part;
      }
      parts.push(text);
    }
    // `parts: head ? [head, ...tail] : tail`
    if (parts.length > 0 && parts.room[0].isEmpty()) {
      parts.remove(0);
      dropped += 2;
    }
    const hasDropped = dropped > 0;
    let original: Text;
    if (isPlain2) {
      original = Text.source(start, end);
    } else {
      const owned = this.tree.startText();
      switch (prefix.kind) {
        case PrefixKind.None:
          break;
        case PrefixKind.Data:
          this.tree.write(letters("@"));
          break;
        case PrefixKind.SubExpression:
          this.tree.write(letters("undefined."));
          break;
      }
      for (const segment of segments.all()) {
        const separator = segment.separator;
        if (separator !== null)
          this.tree.write(
            separator.start <= separator.end && separator.end <= this.source.length
              ? cut(this.source, separator.start, separator.end)
              : NOTHING,
          );
        this.tree.writeText(this.source, segment.part);
      }
      original = this.tree.endText(owned);
    }
    const text = this.text(original);
    const hasSlash = containsChar(text, ch("/"));
    const isRejected = hasSlash
      ? startsWithText(text, "./") || startsWithText(text, "../") || containsChar(text, ch("."))
      : isText(text, ".");
    const isThis = isThisPath(text);
    const isSplat = isText(text, "...attributes");
    // Of the dropped segments, only a leading `this` is printed again. And `[a/b]`, a single name, would be printed
    // like `a/b`, which is two.
    const isVerbatim =
      hasPrivateName ||
      dropped !== bitOf(isThis) ||
      (hasSlash && segments.all().some(x => x.isLiteral && containsChar(this.text(x.part), ch("/"))));
    const invalid = new Expression(
      /* node */ AST_NOTHING,
      Class.Path,
      /* isValid */ false,
      { kind: OriginalKind.Text, value: original },
      isSplat,
    );
    if (isRejected || prefix.kind === PrefixKind.SubExpression) return invalid;
    const head = isThis ? Head.This : isData ? Head.At : Head.Var;
    let name: Text;
    let tail: Lasting<Text[]>;
    if (hasSlash) {
      // One part: `path.parts.join("/")`.
      if (hasDropped) {
        const owned = this.tree.startText();
        if (isData) this.tree.write(letters("@"));
        const texts = parts.all();
        for (let index = 0; index < texts.length; index++) {
          const part = texts[index];
          if (index > 0) this.tree.write(letters("/"));
          this.tree.writeText(this.source, part);
        }
        name = this.tree.endText(owned);
      } else {
        name = original;
      }
      tail = [];
    } else if (isThis) {
      name = TEXT_EMPTY;
      tail = parts.all();
    } else {
      if (parts.length === 0) return invalid;
      const first = parts.room[0];
      const tail2 = subarray(parts.room, 1, parts.length);
      if (!isData) {
        name = first;
      } else {
        done4: {
          if (isData && segments.length > 0) {
            const segment = segments.room[0];
            if (isPlain2 && !hasDropped) {
              name = Text.source(start, segment.token.end);
              break done4;
            }
          }
          const owned = this.tree.startText();
          this.tree.write(letters("@"));
          this.tree.writeText(this.source, first);
          name = this.tree.endText(owned);
        }
      }
      tail = tail2;
    }
    const tail2 = this.tree.addNames(tail);
    const node = this.tree.add({ kind: HandlebarsAstKindKind.Path, head, name, tail: tail2 }, start, end);
    if (isVerbatim) this.tree.keepVerbatim(node);
    return new Expression(node, invalid.class_, /* isValid */ true, invalid.original, invalid.isSplat);
  }

  /** `validateClose` */
  closes(this: Pinned<Parser>, open: Original, close: Original): boolean {
    switch (open.kind) {
      case OriginalKind.Text:
        if (close.kind === OriginalKind.Text) {
          const open2 = open.value;
          const close2 = close.value;
          return isSame(this.text(open2), this.text(close2));
        }
        break;
      case OriginalKind.Number:
        if (close.kind === OriginalKind.Number) {
          const open2 = open.value;
          const close2 = close.value;
          return open2 === close2;
        }
        break;
      case OriginalKind.Boolean:
        if (close.kind === OriginalKind.Boolean) {
          const open2 = open.value;
          const close2 = close.value;
          return open2 === close2;
        }
        break;
      case OriginalKind.Undefined:
        return close.kind === OriginalKind.Undefined;
      case OriginalKind.Null:
        return close.kind === OriginalKind.Null;
    }
    return false;
  }

  /** `blockParams` */
  blockParams(this: Pinned<Parser>): Range | ThrownHandlebarsError {
    this.next();
    const names = pinned(new Vec<Text>(64));
    while (this.peek().kind === TokenKind.Id) {
      const token = this.next();
      names.push(Text.source(token.start, token.end));
    }
    const result = this.expect(TokenKind.CloseBlockParams);
    if (result instanceof ThrownHandlebarsError) return result;
    if (!(names.length > 0 && names.length > 0)) return new ThrownHandlebarsError(this.error(Message.ExpectedName));
    const first = names.room[0];
    const last = names.room[names.length - 1];
    // `yy.id` is called with the whole list. It coerces the list to a string and fails if that string is in
    // brackets.
    const holds =
      startsWithText(this.text(first), "[") &&
      endsWithText(this.text(last), "]") &&
      !names.all().some(x => containsJsLineBreak(this.text(x)));
    if (holds) return new ThrownHandlebarsError(this.error(Message.UnexpectedToken));
    return this.tree.addNames(names.all());
  }

  /** Parses what follows `open`: `helperName expr* hash? blockParams?` and `close`. */
  header(this: Pinned<Parser>, open: Token, close: TokenKind, allowsBlockParams: boolean): Header | ThrownHandlebarsError {
    this.hasDropped = false;
    const path = this.helperName();
    if (path instanceof ThrownHandlebarsError) return path;
    const withCall = this.withCall(path);
    if (withCall instanceof ThrownHandlebarsError) return withCall;
    const [call, isValid] = withCall;
    const kind = this.peek().kind;
    let blockParams: Range;
    if (kind === TokenKind.OpenBlockParams && allowsBlockParams) {
      const blockParams2 = this.blockParams();
      if (blockParams2 instanceof ThrownHandlebarsError) return blockParams2;
      blockParams = blockParams2;
    } else {
      blockParams = Range.default();
    }
    const close2 = this.expect(close);
    if (close2 instanceof ThrownHandlebarsError) return close2;
    return new Header(path, call, isValid, /* isVerbatim */ this.hasDropped, blockParams, this.strip(open, close2));
  }

  /** `closeBlock` */
  closeBlock(this: Pinned<Parser>, open: Original): Strip | ThrownHandlebarsError {
    const first = this.expect(TokenKind.OpenEndBlock);
    if (first instanceof ThrownHandlebarsError) return first;
    const path = this.helperName();
    if (path instanceof ThrownHandlebarsError) return path;
    const last = this.expect(TokenKind.Close);
    if (last instanceof ThrownHandlebarsError) return last;
    if (!this.closes(open, path.original)) {
      rejectionNote(this.rejection, Message.WrongNameAtEndOfBlock, first.start);
      return new ThrownHandlebarsError({ kind: ErrorKind.Syntax, value: true });
    }
    return this.strip(first, last);
  }

  /** `inverseAndProgram` */
  inverseAndProgram(this: Pinned<Parser>): Inverse | ThrownHandlebarsError {
    "use inline";
    const token = this.next();
    const result = this.program();
    if (result instanceof ThrownHandlebarsError) return result;
    return new Inverse(this.strip(token, token), null, false);
  }

  setCloseStrip(this: Pinned<Parser>, block: u32, close: Strip): void {
    const x = block < this.tree.nodes.length ? this.tree.nodes.room[block].kind : null;
    if (x !== null && x.kind === HandlebarsAstKindKind.BlockStatement) {
      let strip: u8 = x.strip;
      strip = (strip & (~(CLOSE_OPEN | CLOSE_CLOSE) & 255)) | close.flags(CLOSE_OPEN, CLOSE_CLOSE);
      this.tree.nodes.room[block] = this.tree.nodes.room[block].withKind(withStripOfKind(this.tree.nodes.room[block].kind, strip));
    }
  }

  /** `prepareBlock` for statement `index`, whose first program ends at `firstEnd`. `close` is `close.strip`. */
  endBlock(
    this: Pinned<Parser>,
    index: usize,
    header: Header,
    firstEnd: u32,
    inverse: Inverse | null,
    close: Strip | null,
    isInverted: boolean,
  ): u32 {
    const chained = inverse !== null ? inverse.chained : null;
    if (chained !== null) this.setCloseStrip(chained, close ?? Strip.default());
    const strip =
      header.strip.flags(OPEN_OPEN, OPEN_CLOSE) |
      (inverse !== null ? inverse.strip.flags(INVERSE_OPEN, INVERSE_CLOSE) : 0) |
      (close ?? Strip.default()).flags(CLOSE_OPEN, CLOSE_CLOSE);
    const kind: HandlebarsAstKind = {
      kind: HandlebarsAstKindKind.BlockStatement,
      call: header.call,
      program: AST_NOTHING,
      inverse: AST_NOTHING,
      strip,
    };
    const node = this.tree.add(kind, 0, 0);
    // Without an `{{else}}` part, `{{^a}}` has no `program`.
    const kind2: StatementKind = {
      kind: StatementKindTag.Block,
      node,
      firstEnd,
      hasSecond: inverse !== null,
      isInverted,
      isValid: header.isValid && (!isInverted || inverse !== null),
      isVerbatim: header.isVerbatim || (inverse !== null && inverse.isVerbatim),
      blockParams: header.blockParams,
    };
    this.endStatement(index, kind2);
    return node;
  }

  /** `inverseChain?` */
  inverseChain(this: Pinned<Parser>): Inverse | null | ThrownHandlebarsError {
    const open = this.peek();
    const kind = open.kind;
    if (kind === TokenKind.Inverse) {
      const result = this.inverseAndProgram();
      if (result instanceof ThrownHandlebarsError) return result;
      return result;
    }
    if (kind === TokenKind.OpenInverseChain) {
      const result = this.enter();
      if (result instanceof ThrownHandlebarsError) return result;
      this.next();
      const header = this.header(open, TokenKind.Close, true);
      if (header instanceof ThrownHandlebarsError) return header;
      const index = this.addStatement({ kind: StatementKindTag.Unsupported }, open.start, open.end);
      const program = this.program();
      if (program instanceof ThrownHandlebarsError) return program;
      const firstEnd = this.statements.length;
      const inverse = this.inverseChain();
      if (inverse instanceof ThrownHandlebarsError) return inverse;
      const close = inverse !== null ? inverse.strip : null;
      const node = this.endBlock(index, header, firstEnd, inverse, close, false);
      const x = node < this.tree.nodes.length ? this.tree.nodes.room[node].kind : null;
      if (x !== null && x.kind === HandlebarsAstKindKind.BlockStatement) {
        let strip: u8 = x.strip;
        strip |= CHAINED;
        this.tree.nodes.room[node] = this.tree.nodes.room[node].withKind(withStripOfKind(this.tree.nodes.room[node].kind, strip));
      }
      return new Inverse(header.strip, node, header.isVerbatim || (inverse !== null && inverse.isVerbatim));
    }
    return null;
  }

  /** `block` */
  block(this: Pinned<Parser>): true | ThrownHandlebarsError {
    const result = this.enter();
    if (result instanceof ThrownHandlebarsError) return result;
    const open = this.next();
    const isInverted = open.kind === TokenKind.OpenInverse;
    const isDecorator = containsChar(this.slice(open), ch("*"));
    const header = this.header(open, TokenKind.Close, true);
    if (header instanceof ThrownHandlebarsError) return header;
    const index = this.addStatement({ kind: StatementKindTag.Unsupported }, open.start, open.end);
    const program = this.program();
    if (program instanceof ThrownHandlebarsError) return program;
    const firstEnd = this.statements.length;
    let inverse: Inverse | null;
    if (isInverted && this.peek().kind === TokenKind.Inverse) {
      const inverseAndProgram = this.inverseAndProgram();
      if (inverseAndProgram instanceof ThrownHandlebarsError) return inverseAndProgram;
      inverse = inverseAndProgram;
    } else if (isInverted) {
      inverse = null;
    } else {
      const inverseChain = this.inverseChain();
      if (inverseChain instanceof ThrownHandlebarsError) return inverseChain;
      inverse = inverseChain;
    }
    if (this.peek().kind === TokenKind.Eof) {
      rejectionNote(this.rejection, Message.UnclosedBlock, open.start);
      return new ThrownHandlebarsError({ kind: ErrorKind.Syntax, value: true });
    }
    const close = this.closeBlock(header.path.original);
    if (close instanceof ThrownHandlebarsError) return close;
    if (isDecorator) {
      if (inverse !== null) return new ThrownHandlebarsError(this.error(Message.UnexpectedToken));
      this.endStatement(index, { kind: StatementKindTag.Unsupported });
    } else {
      this.endBlock(index, header, firstEnd, inverse, close, isInverted);
    }
    return true;
  }

  /** `rawBlock` */
  rawBlock(this: Pinned<Parser>): true | ThrownHandlebarsError {
    const open = this.next();
    // `@glimmer/syntax` turns it into an ordinary block, so it's printed verbatim.
    const result = this.header(open, TokenKind.CloseRawBlock, false);
    if (result instanceof ThrownHandlebarsError) return result;
    const header = new Header(result.path, result.call, result.isValid, /* isVerbatim */ true, result.blockParams, Strip.default());
    const index = this.addStatement({ kind: StatementKindTag.Unsupported }, open.start, open.end);
    while (this.peek().kind === TokenKind.Content) {
      const content = this.next();
      this.addStatement({ kind: StatementKindTag.Content }, content.start, content.end);
    }
    const close = this.expect(TokenKind.EndRawBlock);
    if (close instanceof ThrownHandlebarsError) return close;
    const name = Text.source(close.start + 5, close.end - 4);
    if (!this.closes(header.path.original, { kind: OriginalKind.Text, value: name })) {
      rejectionNote(this.rejection, Message.WrongNameAtEndOfBlock, close.start);
      return new ThrownHandlebarsError({ kind: ErrorKind.Syntax, value: true });
    }
    const firstEnd = this.statements.length;
    this.endBlock(index, header, firstEnd, null, null, false);
    return true;
  }

  /** `mustache` */
  mustache(this: Pinned<Parser>): true | ThrownHandlebarsError {
    const open = this.next();
    let close: TokenKind;
    let isTrusting: boolean;
    if (open.kind === TokenKind.OpenUnescaped) {
      close = TokenKind.CloseUnescaped;
      isTrusting = true;
    } else {
      close = TokenKind.Close;
      isTrusting = endsWithText(this.slice(open), "&");
    }
    this.hasDropped = false;
    const noArguments = Range.default();
    const noArguments2 = Range.default();
    let path: Expression | null;
    let call: Call;
    let isValid: boolean;
    if (open.kind === TokenKind.Open && this.isAtHash()) {
      const base = this.pending.length;
      const result = this.hash();
      if (result instanceof ThrownHandlebarsError) return result;
      this.pending.truncate(base);
      path = null;
      call = new Call(AST_NOTHING, noArguments, noArguments2);
      isValid = false;
    } else {
      const path2 = this.expression();
      if (path2 instanceof ThrownHandlebarsError) return path2;
      const withCall = this.withCall(path2);
      if (withCall instanceof ThrownHandlebarsError) return withCall;
      const [withCallCall, withCallIsValid] = withCall;
      path = path2;
      call = withCallCall;
      isValid = withCallIsValid;
    }
    let call2 = call;
    let isValid2 = isValid;
    const close2 = this.expect(close);
    if (close2 instanceof ThrownHandlebarsError) return close2;
    if (containsChar(this.slice(open), ch("*"))) {
      this.addStatement({ kind: StatementKindTag.Unsupported }, open.start, close2.end);
      return true;
    }
    // Anything after a literal is silently dropped.
    if (path !== null && path.class_ === Class.Literal) {
      this.hasDropped = !call2.params.isEmpty() || !call2.pairs.isEmpty();
      call2 = call2.withParams(noArguments);
      call2 = call2.withPairs(noArguments2);
      isValid2 = true;
    }
    const kind: HandlebarsAstKind = {
      kind: HandlebarsAstKindKind.Mustache,
      call: call2,
      isTrusting,
      strip: this.strip(open, close2).flags(OPEN_OPEN, OPEN_CLOSE),
    };
    const node = this.tree.add(kind, open.start, close2.end);
    const isValid3 = isValid2 && !(path !== null && path.isSplat);
    const isVerbatim = this.hasDropped;
    this.addStatement({ kind: StatementKindTag.Mustache, node, isValid: isValid3, isVerbatim }, open.start, close2.end);
    return true;
  }

  /** `partial` or `openPartialBlock`. Returns the name's `original`. */
  partial(this: Pinned<Parser>): Original | ThrownHandlebarsError {
    this.next();
    const path = this.expression();
    if (path instanceof ThrownHandlebarsError) return path;
    const withCall = this.withCall(path);
    if (withCall instanceof ThrownHandlebarsError) return withCall;
    const expect = this.expect(TokenKind.Close);
    if (expect instanceof ThrownHandlebarsError) return expect;
    return path.original;
  }

  /** `stripComment` */
  commentValue(this: Pinned<Parser>, token: Token): Text {
    const text = this.slice(token);
    let start: usize = 2 < text.length && text[2] === ch("~") ? 4 : 3;
    const text2 = start <= text.length ? cut(text, start) : NOTHING;
    const count = Math.min(text2.length, 2);
    let count2 = 0;
    for (let i = 0; i < count; i++) {
      if (text2[i] !== ch("-")) break;
      count2++;
    }
    start += count2;
    let rest: Bytes = start <= text.length ? cut(text, start) : NOTHING;
    rest = stripSuffix(rest, "}}") ?? rest;
    rest = stripSuffix(rest, "~") ?? rest;
    rest = stripSuffix(rest, "-") ?? rest;
    rest = stripSuffix(rest, "-") ?? rest;
    const tokenStart = token.start + start;
    return Text.source(tokenStart, tokenStart + rest.length);
  }

  /** `program` */
  program(this: Pinned<Parser>): true | ThrownHandlebarsError {
    for (;;) {
      const token = this.peek();
      switch (token.kind) {
        case TokenKind.Content:
          this.next();
          this.addStatement({ kind: StatementKindTag.Content }, token.start, token.end);
          break;
        case TokenKind.Comment:
          this.next();
          this.addStatement({ kind: StatementKindTag.Comment, value: this.commentValue(token) }, token.start, token.end);
          break;
        case TokenKind.Open:
        case TokenKind.OpenUnescaped: {
          const result = this.mustache();
          if (result instanceof ThrownHandlebarsError) return result;
          break;
        }
        case TokenKind.OpenBlock:
        case TokenKind.OpenInverse: {
          const result = this.block();
          if (result instanceof ThrownHandlebarsError) return result;
          break;
        }
        case TokenKind.OpenRawBlock: {
          const result = this.rawBlock();
          if (result instanceof ThrownHandlebarsError) return result;
          break;
        }
        case TokenKind.OpenPartial: {
          const result = this.partial();
          if (result instanceof ThrownHandlebarsError) return result;
          this.addStatement({ kind: StatementKindTag.Unsupported }, token.start, token.end);
          break;
        }
        case TokenKind.OpenPartialBlock: {
          const result = this.enter();
          if (result instanceof ThrownHandlebarsError) return result;
          const open = this.partial();
          if (open instanceof ThrownHandlebarsError) return open;
          const index = this.addStatement({ kind: StatementKindTag.Unsupported }, token.start, token.end);
          const program2 = this.program();
          if (program2 instanceof ThrownHandlebarsError) return program2;
          const closeBlock = this.closeBlock(open);
          if (closeBlock instanceof ThrownHandlebarsError) return closeBlock;
          this.endStatement(index, { kind: StatementKindTag.Unsupported });
          break;
        }
        default:
          return true;
      }
    }
  }
}

/** The error for a missing token of `kind`. */
function expected(kind: TokenKind): Message {
  "use cold";
  return EXPECTED_TABLE[kind];
}

/** Parses `tokens` into `statements`, which must be empty, and adds their expressions to `tree`. */
export function parse(
  source: Bytes,
  tokens: Lasting<Token[]>,
  tree: Pinned<Tree>,
  statements: Pinned<Vec<Statement>>,
  rejection: Aim<SyntaxError>,
): true | ThrownHandlebarsError {
  const parser = pinned(
    new Parser(
      source,
      rejection,
      tokens,
      /* at */ 0,
      tree,
      statements,
      /* pending */ new Vec<u32>(),
      Stack.forTree(),
      /* hasDropped */ false,
    ),
  );
  const result = parser.program();
  if (result instanceof ThrownHandlebarsError) return result;
  const outcome = parser.expect(TokenKind.Eof);
  if (outcome instanceof ThrownHandlebarsError) return outcome;
  return true;
}
