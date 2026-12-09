"use on demand";
"use among threads";
import { Buf, stripSuffix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiBlank, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { containsChar, indexOfCharPos, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { endsWithHexEscape, endsWithUnescapedBackslash } from "./misc.ts";
import type { Stack } from "../stack.ts";
import { byteSetFind, indexOfFrom, newByteSet } from "../text.ts";

function equalsTokenKind(tokenKind: TokenKind, tokenKind2: TokenKind): boolean {
  switch (tokenKind.kind) {
    case TokenKindTag.Space:
      return tokenKind2.kind === TokenKindTag.Space;
    case TokenKindTag.Combinator:
      return tokenKind2.kind === TokenKindTag.Combinator;
    case TokenKindTag.Control:
      return tokenKind2.kind === TokenKindTag.Control && tokenKind.value === tokenKind2.value;
    case TokenKindTag.String:
      return tokenKind2.kind === TokenKindTag.String;
    case TokenKindTag.AtWord:
      return tokenKind2.kind === TokenKindTag.AtWord;
    case TokenKindTag.Word:
      return tokenKind2.kind === TokenKindTag.Word;
    case TokenKindTag.Comment:
      return tokenKind2.kind === TokenKindTag.Comment;
  }
}

const enum TokenKindTag {
  Space,
  Combinator,
  /** `*`, `&`, `,`, ``, ``, `:`, `;`, `(`, `)` */
  Control,
  String,
  AtWord,
  Word,
  Comment,
}
type TokenKind =
  | { readonly kind: TokenKindTag.Space }
  | { readonly kind: TokenKindTag.Combinator }
  | { readonly kind: TokenKindTag.Control; readonly value: u8 }
  | { readonly kind: TokenKindTag.String }
  | { readonly kind: TokenKindTag.AtWord }
  | { readonly kind: TokenKindTag.Word }
  | { readonly kind: TokenKindTag.Comment };

/** How much it changes the number of open parentheses. */
function tokenKindNesting(self: TokenKind): i32 {
  "use inline";
  if (self.kind === TokenKindTag.Control && self.value === ch("(")) return 1;
  if (self.kind === TokenKindTag.Control && self.value === ch(")")) return -1;
  return 0;
}

class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    readonly start: usize,
    readonly end: usize,
  ) {}
}

const AT_END: Lasting<u64[]> = newByteSet(letters(" \n\t\r{()'\"\\;/"));
const WORD_END: Lasting<u64[]> = newByteSet(letters(" \n\t\r()*:;@!&'\"+|~>,[]\\/"));

function tokenize(css: Bytes, tokens: Pinned<Vec<Token>>): void {
  tokens.length = 0;
  let pos: usize = 0;
  for (;;) {
    const at = pos;
    if (at >= css.length) break;
    const code = css[at];
    let kind: TokenKind;
    let end: usize;
    matched: {
      switch (code) {
        case 10:
        case ch(" "):
        case 9:
        case 13:
        case 12: {
          let at: usize = pos + 1;
          for (;;) {
            if (!(at < css.length && isAsciiBlank(css[at]))) break;
            at++;
          }
          kind = { kind: TokenKindTag.Space } as TokenKind;
          end = at;
          break matched;
        }
        case ch("+"):
        case ch(">"):
        case ch("~"):
        case ch("|"): {
          let at: usize = pos + 1;
          for (;;) {
            if (!(at < css.length && (css[at] === 43 || css[at] === 62 || css[at] === 126 || css[at] === 124))) break;
            at++;
          }
          kind = { kind: TokenKindTag.Combinator } as TokenKind;
          end = at;
          break matched;
        }
        case ch("*"):
        case ch("&"):
        case ch(","):
        case ch("["):
        case ch("]"):
        case ch(":"):
        case ch(";"):
        case ch("("):
        case ch(")"):
          kind = { kind: TokenKindTag.Control, value: code } as TokenKind;
          end = pos + 1;
          break matched;
        case ch("'"):
        case ch('"'): {
          let close: usize = pos;
          for (;;) {
            const x = indexOfCharPos(css, code, close + 1);
            if (x === null) throw new ThrownSelectorParserParseError(true);
            close = x;
            let count = 0;
            for (let i = close - 1; i >= 0; i--) {
              if (css[i] !== ch("\\")) break;
              count++;
            }
            if (count % 2 === 0) break;
          }
          kind = { kind: TokenKindTag.String } as TokenKind;
          end = close + 1;
          break matched;
        }
        case ch("@"): {
          const next: TokenKind = { kind: TokenKindTag.AtWord };
          const next2 = byteSetFind(AT_END, css, pos + 1) ?? css.length;
          kind = next;
          end = next2;
          break matched;
        }
        case ch("\\"): {
          let last: usize = pos;
          let escape: boolean = true;
          for (;;) {
            const at = last + 1;
            if (!(at < css.length && css[at] === ch("\\"))) break;
            last++;
            escape = !escape;
          }
          const at = last + 1;
          const after: u8 | null = at < css.length ? css[at] : null;
          if (escape && after !== ch("/") && !(after !== null && isAsciiBlank(after))) last++;
          const next = Math.min(last + 1, css.length);
          kind = { kind: TokenKindTag.Word } as TokenKind;
          end = next;
          break matched;
        }
        case ch("/"): {
          const at = pos + 1;
          if (at < css.length && css[at] === ch("*")) {
            const close = indexOfFrom(css, letters("*/"), pos + 2);
            if (close === null) throw new ThrownSelectorParserParseError(true);
            kind = { kind: TokenKindTag.Comment } as TokenKind;
            end = close + 2;
            break matched;
          }
          break;
        }
      }
      let at: usize = pos + 1;
      let found: usize;
      for (;;) {
        const next = byteSetFind(WORD_END, css, at);
        if (next === null) {
          found = css.length;
          break;
        }
        at = next;
        if (css[at] !== ch("/") || holdsFor(at + 1, at2 => at2 < css.length && css[at2] === ch("*"))) {
          found = at;
          break;
        }
        at++;
      }
      kind = { kind: TokenKindTag.Word } as TokenKind;
      end = found;
    }
    tokens.push(new Token(kind, pos, end));
    pos = end;
  }
}

export const enum SelectorKind {
  Root,
  Selector,
  Tag,
  Class,
  Id,
  Attribute,
  Pseudo,
  Universal,
  Combinator,
  Nesting,
  String,
  Comment,
  Unknown,
}

export const enum NamespaceKind {
  /** `true` */
  Empty,
  Name,
}
export type Namespace = { readonly kind: NamespaceKind.Empty } | { readonly kind: NamespaceKind.Name; readonly value: [usize, usize] };

class SelectorNode implements Value {
  constructor(
    public kind: SelectorKind,
    public value: [usize, usize],
    public namespace: Namespace | null,
    public parent: u32,
    /** `nodes`: the first child, the last child and the count. */
    public firstChild: u32,
    public lastChild: u32,
    public childCount: u32,
    /** The next node in the parent's `nodes`. */
    public nextSibling: u32,
    /** Attribute only. */
    public attribute: [usize, usize],
    public operator: [usize, usize] | null,
    public hasValue: boolean,
    public insensitive: boolean,
  ) {}

  moved(): SelectorNode {
    return new SelectorNode(
      this.kind,
      this.value,
      this.namespace,
      this.parent,
      this.firstChild,
      this.lastChild,
      this.childCount,
      this.nextSibling,
      this.attribute,
      this.operator,
      this.hasValue,
      this.insensitive,
    );
  }

  become(this: Pinned<SelectorNode>, other: SelectorNode): void {
    this.kind = other.kind;
    this.value = other.value;
    this.namespace = other.namespace;
    this.parent = other.parent;
    this.firstChild = other.firstChild;
    this.lastChild = other.lastChild;
    this.childCount = other.childCount;
    this.nextSibling = other.nextSibling;
    this.attribute = other.attribute;
    this.operator = other.operator;
    this.hasValue = other.hasValue;
    this.insensitive = other.insensitive;
  }

  static new(kind: SelectorKind, value: [usize, usize], parent: u32): SelectorNode {
    "use inline";
    return new SelectorNode(
      kind,
      value,
      /* namespace */ null,
      parent,
      /* firstChild */ 0,
      /* lastChild */ 0,
      /* childCount */ 0,
      /* nextSibling */ 0,
      /* attribute */ [0, 0],
      /* operator */ null,
      /* hasValue */ false,
      /* insensitive */ false,
    );
  }
}

/** The parsed selectors, plus buffers that are reused to parse the next one. */
export class Selectors implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    readonly nodes: Inline<Pinned<Records<SelectorNode>>>,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
  ) {}

  static default(): Selectors {
    "use inline";
    return new Selectors(new Buf(), new Records<SelectorNode>(), new Vec<Token>());
  }

  clear(this: Pinned<Selectors>): void {
    "use inline";
    this.text.length = 0;
    this.nodes.length = 0;
  }

  node(this: Pinned<Selectors>, id: u32): Pinned<SelectorNode> {
    return this.nodes.room[id];
  }

  withText(this: Pinned<Selectors>, given: [usize, usize]): Bytes {
    "use inline";
    const [start, end] = given;
    return start <= end && end <= this.text.length ? cut(this.text.room, start, end) : NOTHING;
  }

  /** `node.value` */
  value(this: Pinned<Selectors>, id: u32): Bytes {
    return this.withText(this.node(id).value);
  }

  /** Prettier's `parseSelector`. */
  parse(this: Pinned<Selectors>, selector: Bytes, stack: Pinned<Stack>): u32 {
    if (this.nodes.length === 0) this.nodes.push(SelectorNode.new(SelectorKind.Unknown, [0, 0], 0));
    const base = this.text.length;
    this.text.add(selector);
    const root = this.nodes.length;
    if (hasComment(selector)) {
      const start = base + selector.length - trimJsWhitespaceStart(selector).length;
      this.nodes.push(SelectorNode.new(SelectorKind.Unknown, [start, start + trimJsWhitespace(selector).length], 0));
      return root;
    }
    let parsed: true | ThrownSelectorParserParseError;
    try {
      tokenize(selector, this.tokens);
      this.nodes.push(SelectorNode.new(SelectorKind.Root, [0, 0], 0));
      const parser = pinned(
        new Parser(/* css */ this.text.bytes(), base, this.tokens.all(), /* position */ 0, this.nodes, /* current */ root, stack),
      );
      parser.current = parser.append(root, SelectorKind.Selector, [0, 0]);
      while (parser.position < parser.tokens.length) parser.parse(true);
      parsed = true;
    } catch (e) {
      if (!(e instanceof ThrownSelectorParserParseError)) throw e;
      parsed = e;
    }
    if (parsed instanceof ThrownSelectorParserParseError) {
      this.nodes.truncate(root);
      this.nodes.push(SelectorNode.new(SelectorKind.Unknown, [base, base + selector.length], 0));
    }
    return root;
  }
}

class Parser implements Value {
  constructor(
    /** All of `Selectors.text`. The selector being parsed starts at `base`, and token positions are relative to that. */
    public css: Bytes,
    readonly base: usize,
    readonly tokens: Lasting<Token[]>,
    public position: usize,
    readonly nodes: Pinned<Records<SelectorNode>>,
    public current: u32,
    readonly stack: Pinned<Stack>,
  ) {}

  token(this: Pinned<Parser>, position: usize): Token | null {
    return position < this.tokens.length ? this.tokens[position] : null;
  }

  currentToken(this: Pinned<Parser>): Token {
    "use inline";
    const token = this.token(this.position);
    if (token === null) throw new ThrownSelectorParserParseError(true);
    return token;
  }

  nextToken(this: Pinned<Parser>): Token | null {
    return this.token(this.position + 1);
  }

  prevToken(this: Pinned<Parser>): Token | null {
    "use inline";
    return this.position >= 1 ? this.token(this.position - 1) : null;
  }

  textOf(this: Pinned<Parser>, token: Token): Bytes {
    "use inline";
    return cut(this.css, this.base + token.start, this.base + token.end);
  }

  node(this: Pinned<Parser>, id: u32): Pinned<SelectorNode> {
    return this.nodes.room[id];
  }

  /** `value` is a range relative to `base`. */
  append(this: Pinned<Parser>, parent: u32, kind: SelectorKind, value: [usize, usize]): u32 {
    const id = this.nodes.length;
    this.nodes.push(SelectorNode.new(kind, [this.base + value[0], this.base + value[1]], parent));
    const parent2 = this.node(parent);
    parent2.childCount = (parent2.childCount + 1) >>> 0;
    const previous = parent2.lastChild;
    parent2.lastChild = id;
    if (previous === 0) parent2.firstChild = id;
    else this.node(previous).nextSibling = id;
    return id;
  }

  newNode(this: Pinned<Parser>, kind: SelectorKind, value: [usize, usize], namespace: Namespace | null): u32 {
    "use inline";
    const id = this.append(this.current, kind, value);
    this.node(id).namespace = namespace;
    return id;
  }

  lastOfCurrent(this: Pinned<Parser>): u32 | null {
    "use inline";
    return this.nodes.room[this.current].lastChild !== 0 ? this.nodes.room[this.current].lastChild : null;
  }

  parse(this: Pinned<Parser>, throwOnParenthesis: boolean): void {
    const token = this.currentToken();
    const kind = token.kind;
    switch (kind.kind) {
      case TokenKindTag.Space:
        this.space(token);
        return;
      case TokenKindTag.Comment:
        this.newNode(SelectorKind.Comment, [token.start, token.end], null);
        this.position++;
        return;
      case TokenKindTag.Control:
        switch (kind.value) {
          case ch("("):
            this.parentheses();
            return;
          case ch(")"):
            if (throwOnParenthesis) throw new ThrownSelectorParserParseError(true);
            return;
          case ch("["):
            this.attribute();
            return;
          case ch("]"):
          case ch(";"):
            throw new ThrownSelectorParserParseError(true);
          case ch(":"):
            this.pseudo();
            return;
          case ch(","):
            if (this.position + 1 !== this.tokens.length) {
              const parent = this.nodes.room[this.current].parent;
              this.current = this.append(parent, SelectorKind.Selector, [0, 0]);
            }
            this.position++;
            return;
          case ch("*"):
            this.universal(null);
            return;
          default:
            this.newNode(SelectorKind.Nesting, [token.start, token.end], null);
            this.position++;
            return;
        }
        unreachable();
      case TokenKindTag.AtWord:
      case TokenKindTag.Word:
        this.word(null);
        return;
      case TokenKindTag.Combinator:
        this.combinator();
        return;
      case TokenKindTag.String:
        this.newNode(SelectorKind.String, [token.start, token.end], null);
        this.position++;
        return;
    }
  }

  attribute(this: Pinned<Parser>): void {
    this.position++;
    const textLen = this.css.length - this.base;
    const token = this.token(this.position);
    const start = token !== null ? token.start : textLen;
    for (;;) {
      const token = this.token(this.position);
      if (!(token !== null && !equalsTokenKind(token.kind, { kind: TokenKindTag.Control, value: ch("]") }))) break;
      this.position++;
    }
    // Without a `]`, the parser reads a token that doesn't exist and throws.
    const end = this.currentToken().start;
    const string_ = cut(this.css, this.base + start, this.base + end);
    // The offset of `string` in the text.
    const start2 = this.base + start;
    // `str.split(/((?:[*~^$|]?=))([^]*)/)`
    const equals = indexOfCharUsize(string_, ch("="));
    let operator: [usize, usize] | null;
    if (equals !== null) {
      let hasPrefix2: boolean = equals > 0;
      if (hasPrefix2) {
        switch (string_[equals - 1]) {
          case 42:
          case 126:
          case 94:
          case 36:
          case 124:
            hasPrefix2 = true;
            break;
          default:
            hasPrefix2 = false;
        }
      }
      operator = [equals - bitOf(hasPrefix2), equals + 1];
    } else {
      operator = null;
    }
    const nameEnd = operator !== null ? operator[0] : string_.length;
    const name = cut(string_, 0, nameEnd);
    const id = this.newNode(SelectorKind.Attribute, [0, 0], null);
    const node = this.nodes.room[id];
    node.value = [0, 0];
    // `parts[0].split(/(\|)/g)`
    const pipe = indexOfCharUsize(name, ch("|"));
    if (pipe !== null) {
      const rest = cut(name, pipe + 1);
      const attributeLen = indexOfCharUsize(rest, ch("|")) ?? rest.length;
      node.attribute = [start2 + pipe + 1, start2 + pipe + 1 + attributeLen];
      node.namespace = pipe === 0 ? { kind: NamespaceKind.Empty } : { kind: NamespaceKind.Name, value: [start2, start2 + pipe] };
    } else {
      node.attribute = [start2, start2 + nameEnd];
    }
    if (operator !== null) {
      const [operatorStart, operatorEnd] = operator;
      node.operator = [start2 + operatorStart, start2 + operatorEnd];
      const text = cut(string_, operatorEnd);
      if (text.length !== 0) {
        // `parts[2].split(/(\s+i\s*?)$/)`
        // The parser mistakes the `i` of `x\31 i`, which means `x1i`, and of `x\ i` for the flag.
        const trimmed = trimJsWhitespaceEnd(text);
        const rest = stripSuffix(trimmed, "i");
        let beforeFlag: Bytes | null;
        if (rest !== null) {
          const unflagged = trimJsWhitespaceEnd(rest);
          const isEscape = endsWithUnescapedBackslash(unflagged) || endsWithHexEscape(unflagged);
          beforeFlag = unflagged.length + bitOf(isEscape) < rest.length ? rest : null;
        } else {
          beforeFlag = null;
        }
        let valueLen: usize;
        if (beforeFlag !== null) {
          const unflagged = trimJsWhitespaceEnd(beforeFlag);
          valueLen = unflagged.length + bitOf(endsWithUnescapedBackslash(unflagged));
        } else {
          valueLen = text.length;
        }
        node.insensitive = beforeFlag !== null;
        node.value = [start2 + operatorEnd, start2 + operatorEnd + valueLen];
        node.hasValue = valueLen > 0;
      }
    }
    this.position++;
  }

  combinator(this: Pinned<Parser>): void {
    if (isText(this.textOf(this.currentToken()), "|")) {
      this.namespace();
      return;
    }
    const id = this.newNode(SelectorKind.Combinator, [0, 0], null);
    for (;;) {
      const token = this.token(this.position);
      if (token === null) break;
      const kind = token.kind;
      if (!(kind.kind === TokenKindTag.Space || kind.kind === TokenKindTag.Combinator)) break;
      // `a |b`: the parser treats the `|` as the combinator, and Prettier prints `a|b`. Failing here keeps the
      // selector as written.
      if (isText(this.textOf(token), "|")) throw new ThrownSelectorParserParseError(true);
      const token2 = this.nextToken();
      if (!(token2 !== null && token2.kind.kind === TokenKindTag.Combinator)) {
        const token3 = this.prevToken();
        if (!(token3 !== null && token3.kind.kind === TokenKindTag.Combinator)) {
          const next = this.base + token.start;
          const next2 = this.base + token.end;
          this.node(id).value = [next, next2];
        }
      }
      this.position++;
    }
  }

  isBeforeNamespaceSeparator(this: Pinned<Parser>): boolean {
    const nextToken = this.nextToken();
    return nextToken !== null && isText(this.textOf(nextToken), "|");
  }

  /** Called at a `|`. In `a|b|c`, `b` is the namespace of `c`, and `a` is dropped. */
  namespace(this: Pinned<Parser>): void {
    for (;;) {
      // The parser uses whatever is before the `|` as the namespace: Prettier prints `a,|b` as `a, ,|b`.
      const prev = this.prevToken();
      let before: Namespace;
      if (
        prev !== null &&
        prev.end > prev.start &&
        (prev.kind.kind === TokenKindTag.Word || (prev.kind.kind === TokenKindTag.Control && prev.kind.value === 42))
      ) {
        before = { kind: NamespaceKind.Name, value: [this.base + prev.start, this.base + prev.end] };
      } else {
        before = { kind: NamespaceKind.Empty };
      }
      const nextToken = this.nextToken();
      if (nextToken === null) throw new ThrownSelectorParserParseError(true);
      const kind = nextToken.kind;
      // The parser wouldn't advance here and would loop forever.
      if (!(kind.kind === TokenKindTag.Word || (kind.kind === TokenKindTag.Control && kind.value === 42)))
        throw new ThrownSelectorParserParseError(true);
      this.position++;
      if (!this.isBeforeNamespaceSeparator()) {
        if (kind.kind === TokenKindTag.Word) {
          this.word(before);
          return;
        }
        this.universal(before);
        return;
      }
      this.position++;
    }
  }

  parentheses(this: Pinned<Parser>): void {
    const last = this.lastOfCurrent();
    if (last !== null && this.nodes.room[last].kind === SelectorKind.Pseudo) {
      if (!this.stack.hasRoom()) throw new ThrownSelectorParserParseError(true);
      const selector = this.append(last, SelectorKind.Selector, [0, 0]);
      const cache = this.current;
      this.current = selector;
      let balanced: i32 = 1;
      this.position++;
      for (;;) {
        const token = this.token(this.position);
        if (token === null) break;
        if (balanced === 0) break;
        balanced = (balanced + tokenKindNesting(token.kind)) | 0;
        if (balanced === 0) this.position++;
        else this.parse(false);
      }
      if (balanced !== 0) throw new ThrownSelectorParserParseError(true);
      this.current = cache;
    } else {
      if (last === null) throw new ThrownSelectorParserParseError(true);
      let balanced: i32 = 1;
      this.position++;
      for (;;) {
        const token = this.token(this.position);
        if (token === null) break;
        if (balanced === 0) break;
        balanced = (balanced + tokenKindNesting(token.kind)) | 0;
        this.position++;
        // Everything up to here is appended to the value. It's adjacent to the current value, unless that's
        // empty.
        const base = this.base;
        const selectornode = this.node(last);
        if (selectornode.value[0] === selectornode.value[1])
          selectornode.value = [base + Math.max(token.start - 1, 0), selectornode.value[1]];
        selectornode.value = [selectornode.value[0], base + token.end];
      }
      if (balanced !== 0) throw new ThrownSelectorParserParseError(true);
    }
  }

  pseudo(this: Pinned<Parser>): void {
    const start = this.currentToken().start;
    for (;;) {
      const token = this.token(this.position);
      if (!(token !== null && equalsTokenKind(token.kind, { kind: TokenKindTag.Control, value: ch(":") }))) break;
      this.position++;
    }
    if (this.currentToken().kind.kind !== TokenKindTag.Word) throw new ThrownSelectorParserParseError(true);
    this.splitWord(null, start);
  }

  space(this: Pinned<Parser>, token: Token): void {
    let holds = this.position === 0;
    if (!holds) {
      const token = this.prevToken();
      const a = ch(",");
      const b = ch("(");
      holds =
        token !== null &&
        (equalsTokenKind(token.kind, { kind: TokenKindTag.Control, value: a }) ||
          equalsTokenKind(token.kind, { kind: TokenKindTag.Control, value: b }));
    }
    if (holds) {
      this.position++;
    } else {
      let holds: boolean = this.position + 1 === this.tokens.length;
      if (!holds) {
        const token = this.nextToken();
        const a = ch(",");
        const b = ch(")");
        holds =
          token !== null &&
          (equalsTokenKind(token.kind, { kind: TokenKindTag.Control, value: a }) ||
            equalsTokenKind(token.kind, { kind: TokenKindTag.Control, value: b }));
      }
      if (holds) {
        if (this.lastOfCurrent() === null) throw new ThrownSelectorParserParseError(true);
        this.position++;
      } else {
        this.combinator();
      }
    }
  }

  universal(this: Pinned<Parser>, namespace: Namespace | null): void {
    if (this.isBeforeNamespaceSeparator()) {
      this.position++;
      this.namespace();
      return;
    }
    const token = this.currentToken();
    this.newNode(SelectorKind.Universal, [token.start, token.end], namespace);
    this.position++;
  }

  word(this: Pinned<Parser>, namespace: Namespace | null): void {
    "use inline";
    if (this.isBeforeNamespaceSeparator()) {
      this.position++;
      this.namespace();
      return;
    }
    this.splitWord(namespace, null);
  }

  /** `pseudoStart` is set if the word follows the colons of a pseudo-class, which start at that offset. */
  splitWord(this: Pinned<Parser>, namespace: Namespace | null, pseudoStart: usize | null): void {
    const first = this.currentToken();
    let end: usize = first.end;
    for (;;) {
      const next = this.nextToken();
      if (!(next !== null && next.kind.kind === TokenKindTag.Word)) break;
      this.position++;
      end = next.end;
      if (endsWithText(this.textOf(next), "\\")) {
        const space = this.nextToken();
        if (space !== null && space.kind.kind === TokenKindTag.Space) {
          end = space.end;
          this.position++;
        }
      }
    }
    const word = cut(this.css, this.base + first.start, this.base + end);
    // Returns the start of the next part after `from`.
    let ind: usize = 0;
    while (ind < word.length || ind === 0) {
      const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([ind + 1, word.length]);
      const lentFrom = lent.value[0];
      const end = lent.value[1];
      let found: usize | null = null;
      for (let item = lentFrom; item < end; item++) {
        if (word[item] === ch(".") || (word[item] === ch("#") && holdsFor(item + 1, at => !(at < word.length && word[at] === ch("{"))))) {
          found = item;
          break;
        }
      }
      const index = found ?? word.length;
      const start = first.start + ind;
      const firstEnd = first.start + index;
      if (ind === 0 && pseudoStart !== null) {
        this.newNode(SelectorKind.Pseudo, [pseudoStart, firstEnd], null);
        const next = this.nextToken();
        const nextIsParen = next !== null && equalsTokenKind(next.kind, { kind: TokenKindTag.Control, value: ch("(") });
        if (index < word.length && nextIsParen) throw new ThrownSelectorParserParseError(true);
      } else {
        if (ind < word.length && word[ind] === ch(".")) {
          this.newNode(SelectorKind.Class, [start + 1, firstEnd], namespace);
        } else {
          done3: {
            if (ind < word.length && word[ind] === ch("#")) {
              const at2 = ind + 1;
              if (!(at2 < word.length && word[at2] === ch("{"))) {
                this.newNode(SelectorKind.Id, [start + 1, firstEnd], namespace);
                break done3;
              }
            }
            this.newNode(SelectorKind.Tag, [start, firstEnd], namespace);
          }
        }
      }
      ind = Math.max(index, 1);
    }
    this.position++;
  }
}

/** `/\/[/*]/.test(selector.replaceAll(/"[^"]+"|'[^']+'/g, ""))` */
function hasComment(selector: Bytes): boolean {
  if (!containsChar(selector, ch("/"))) return false;
  let at: usize = 0;
  for (;;) {
    const at2 = at;
    if (at2 >= selector.length) break;
    const byte = selector[at2];
    if (byte === ch('"') || byte === ch("'")) {
      const close = indexOfCharPos(selector, byte, at + 1);
      if (close !== null && close > at + 1) {
        // The regular expression needs at least one character between the quotes.
        // Removing the string puts the text before and after it side by side.
        if (at > 0 && selector[at - 1] === ch("/")) {
          const at2 = close + 1;
          if (at2 < selector.length && (selector[at2] === 47 || selector[at2] === 42)) return true;
        }
        at = close + 1;
      } else {
        at++;
      }
    } else {
      if (byte === ch("/")) {
        const at2 = at + 1;
        if (at2 < selector.length && (selector[at2] === 47 || selector[at2] === 42)) return true;
      }
      at++;
    }
  }
  return false;
}

class ThrownSelectorParserParseError {
  constructor(readonly error: true) {}
}
