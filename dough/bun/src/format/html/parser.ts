"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiUpper, isSame, lower } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { letters } from "dough";
import { trimJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { OfUsize } from "../../common/manuals.ts";
import { Attribute, Kind, Node, StartTagComment } from "./ast.ts";
import { DEFAULT_TAG_DEFINITION, type TagDefinition, tagDefinition as dataTagDefinition } from "./data.ts";
import { ErrorKind, SyntaxError } from "./error.ts";
import {
  ContentType,
  type LexedAttribute,
  type Options as HtmlLexerOptions,
  PartsKind,
  Span,
  Token,
  TokenType,
  tokenize,
} from "./lexer.ts";
import type { Tree } from "./utilities.ts";
import { checkForTree } from "../stack.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

export class Options implements Value {
  constructor(
    readonly lexer: HtmlLexerOptions,
    readonly isTagNameCaseSensitive: boolean,
    /** Prettier's `shouldParseAsRawText(tagName, prefix, hasParent, attrs)` */
    readonly shouldParseAsRawText: ((a: Bytes, b: boolean, c: Lasting<LexedAttribute[]>) => boolean) | null,
  ) {}
}

export class ParseResult implements Value {
  constructor(
    /** Its children are the `rootNodes`. */
    readonly root: u32,
    readonly errors: Inline<Pinned<Vec<SyntaxError>>>,
    readonly isNestedTooDeeply: boolean,
  ) {}

  moved(): ParseResult {
    return new ParseResult(this.root, this.errors.moved(), this.isNestedTooDeeply);
  }
}

class TreeBuilder implements Value {
  constructor(
    readonly text: Bytes,
    readonly tree: Pinned<Tree>,
    readonly tokens: Lasting<Token[]>,
    public index: usize,
    /** The index where this builder's tokens end, and the token it sees there instead. */
    readonly end: usize,
    readonly eof: Token,
    readonly containerStack: Inline<Pinned<Vec<u32>>>,
    /** The parent of nodes that aren't in any container. */
    readonly root: u32,
    readonly errors: Inline<Pinned<Vec<SyntaxError>>>,
    readonly canSelfClose: boolean,
    readonly allowHtmComponentClosingTags: boolean,
    readonly isTagNameCaseSensitive: boolean,
    public isNestedTooDeeply: boolean,
    readonly stackCheck: StackCheck,
    /**
     * Ends of the nested ICU cases that were passed while scanning for the end of an outer one: maps the index of a
     * case's first token to the index of the token that ends it.
     */
    readonly caseEnds: Inline<Pinned<HashMap<usize, usize, typeof OfUsize>>>,
  ) {}

  peek(this: Pinned<TreeBuilder>): Token {
    "use inline";
    if (this.index < this.end) {
      const at = this.index;
      return at < this.tokens.length ? this.tokens[at] : this.eof;
    }
    return this.eof;
  }

  advance(this: Pinned<TreeBuilder>): Token {
    const token = this.peek();
    if (this.index < this.end) this.index++;
    return token;
  }

  advanceIf(this: Pinned<TreeBuilder>, kind: TokenType): Token | null {
    return this.peek().kind === kind ? this.advance() : null;
  }

  /** `_getTagDefinition(node)` */
  definitionOfNode(this: Pinned<TreeBuilder>, id: u32): Pinned<TagDefinition> | null {
    "use inline";
    const node = this.tree.nodes.room[id];
    return node.kind === Kind.Element ? node.tagDefinition : null;
  }

  /** While the tree is being built, an element's name and namespace are substrings of the text. */
  fullNameOf(this: Pinned<TreeBuilder>, id: u32): FullName {
    const node = this.tree.nodes.room[id];
    const name = node.name;
    const bytes = name.kind === CowKind.Borrowed ? name.value : NOTHING;
    return new FullName(node.namespace, bytes);
  }

  /** `this.errors.push(TreeError.create(..))` */
  error(this: Pinned<TreeBuilder>, at: u32, kind: ErrorKind, name: Bytes): void {
    this.errors.push(SyntaxError.new(at, kind, name));
  }

  /** The same, for a message that includes an element's name. */
  errorAbout(this: Pinned<TreeBuilder>, at: u32, kind: ErrorKind, name: FullName): void {
    "use inline";
    const base = SyntaxError.new(at, kind, name.name);
    this.errors.push(new SyntaxError(base.at, base.kind, name.prefix, base.name, base.isInExpansionForm));
  }

  build(this: Pinned<TreeBuilder>): void {
    while (this.peek().kind !== TokenType.Eof && !this.isNestedTooDeeply) {
      const kind = this.peek().kind;
      switch (kind) {
        case TokenType.TagClose:
        case TokenType.CdataStart:
        case TokenType.CommentStart:
        case TokenType.Text:
        case TokenType.RawText:
        case TokenType.EscapableRawText:
        case TokenType.BlockOpenStart:
        case TokenType.BlockClose:
        case TokenType.IncompleteBlockOpen:
        case TokenType.LetStart:
        case TokenType.IncompleteLet:
          this.closeVoidElement();
          break;
      }
      const token = this.advance();
      switch (kind) {
        case TokenType.TagOpenStart:
        case TokenType.IncompleteTagOpen:
          this.consumeElementStartTag(token);
          break;
        case TokenType.TagClose:
          this.consumeElementEndTag(token);
          break;
        case TokenType.CdataStart:
          this.consumeCdata(token);
          break;
        case TokenType.CommentStart:
          this.consumeComment(token);
          break;
        case TokenType.Text:
        case TokenType.RawText:
        case TokenType.EscapableRawText:
          this.consumeText(token);
          break;
        case TokenType.ExpansionFormStart:
          this.consumeExpansion(token);
          break;
        case TokenType.BlockOpenStart:
          this.consumeBlockOpen(token);
          break;
        case TokenType.BlockClose:
          this.consumeBlockClose(token);
          break;
        case TokenType.IncompleteBlockOpen:
          this.consumeIncompleteBlock(token);
          break;
        case TokenType.LetStart:
          this.consumeLet(token);
          break;
        case TokenType.DocTypeStart:
          this.consumeDocType(token);
          break;
        case TokenType.IncompleteLet: {
          const parts = token.parts;
          const name = parts.kind === PartsKind.Value ? parts.value.of(this.text) : NOTHING;
          this.error(token.span.start, ErrorKind.IncompleteLet, name);
          break;
        }
      }
    }
    const end = this.containerStack.length;
    for (let index = 0; index < end; index++) {
      const container = this.containerStack.room[index];
      if (this.tree.nodes.room[container].kind === Kind.AngularControlFlowBlock) {
        const name = this.fullNameOf(container).name;
        this.error(this.tree.nodes.room[container].span.start, ErrorKind.UnclosedBlock, name);
      }
    }
  }

  container(this: Pinned<TreeBuilder>): u32 | null {
    "use inline";
    return this.containerStack.length > 0 ? this.containerStack.room[this.containerStack.length - 1] : null;
  }

  closestElementLikeParent(this: Pinned<TreeBuilder>): u32 | null {
    const all = this.containerStack.all();
    let found: u32 | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (this.tree.nodes.room[item].kind === Kind.Element) {
        found = item;
        break;
      }
    }
    return found;
  }

  addToParent(this: Pinned<TreeBuilder>, node: Pinned<Node>): u32 {
    const id = this.tree.add(node);
    this.tree.appendChild(this.container() ?? this.root, id);
    return id;
  }

  /** True if a line feed at the start of a text in `parent` is ignored. */
  ignoresFirstLf(this: Pinned<TreeBuilder>, parent: u32 | null): boolean {
    return (
      parent !== null &&
      !this.tree.hasChildren(parent) &&
      isSomeAnd(this.definitionOfNode(parent), definitionOfNode => definitionOfNode.ignoreFirstLf)
    );
  }

  consumeCdata(this: Pinned<TreeBuilder>, startToken: Token): void {
    const text = this.advance();
    let value = text.span.of(this.text);
    if (value.length > 0 && value[0] === 10 && this.ignoresFirstLf(this.closestElementLikeParent())) value = cut(value, 1);
    const endToken = this.advanceIf(TokenType.CdataEnd);
    const node = pinned(Node.new(Kind.Cdata, Span.new(startToken.span.start, (endToken ?? text).span.end)));
    node.value = { kind: CowKind.Borrowed, value } as Cow<Bytes, Pinned<Buf>>;
    this.addToParent(node);
  }

  consumeComment(this: Pinned<TreeBuilder>, token: Token): void {
    this.advanceIf(TokenType.RawText);
    const endToken = this.advanceIf(TokenType.CommentEnd);
    const span = Span.new(token.span.start, (endToken ?? token).span.end);
    this.addToParent(Node.new(Kind.Comment, span));
  }

  consumeDocType(this: Pinned<TreeBuilder>, startToken: Token): void {
    const text = this.advanceIf(TokenType.RawText);
    const endToken = this.advanceIf(TokenType.DocTypeEnd);
    const end = (endToken ?? text ?? startToken).span.end;
    const node = pinned(Node.new(Kind.DocType, Span.new(startToken.span.start, end)));
    node.value = { kind: CowKind.Borrowed, value: text !== null ? trimJsWhitespace(text.span.of(this.text)) : NOTHING } as Cow<
      Bytes,
      Pinned<Buf>
    >;
    this.addToParent(node);
  }

  withValueOf(this: Pinned<TreeBuilder>, token: Token): Bytes {
    const parts = token.parts;
    switch (parts.kind) {
      case PartsKind.Value:
        return parts.value.of(this.text);
      case PartsKind.ElseIf:
        return letters("else if");
      case PartsKind.DefaultNever:
        return letters("default never");
      default:
        return token.span.of(this.text);
    }
  }

  consumeExpansion(this: Pinned<TreeBuilder>, token: Token): void {
    const switchValue = this.advance();
    const kind = this.advance();
    const expansion = this.tree.add(Node.new(Kind.AngularIcuExpression, token.span));
    while (this.peek().kind === TokenType.ExpansionCaseValue) {
      const case_ = this.parseExpansionCase();
      if (case_ !== null) this.tree.appendChild(expansion, case_);
      else return;
    }
    if (this.peek().kind !== TokenType.ExpansionFormEnd) {
      this.error(this.peek().span.start, ErrorKind.IcuWithoutClosingBrace, NOTHING);
      return;
    }
    const end = this.advance().span.end;
    const node = this.tree.nodes.room[expansion];
    node.span = node.span.withEnd(end);
    node.value = { kind: CowKind.Borrowed, value: switchValue.span.of(this.text) } as Cow<Bytes, Pinned<Buf>>;
    node.name = { kind: CowKind.Borrowed, value: kind.span.of(this.text) } as Cow<Bytes, Pinned<Buf>>;
    this.tree.appendChild(this.container() ?? this.root, expansion);
  }

  parseExpansionCase(this: Pinned<TreeBuilder>): u32 | null {
    const value = this.advance();
    if (this.peek().kind !== TokenType.ExpansionCaseExpStart) {
      this.error(this.peek().span.start, ErrorKind.IcuWithoutOpeningBrace, NOTHING);
      return null;
    }
    const start = this.advance();
    const first = this.index;
    if (this.skipExpansionExpTokens(start) === null) return null;
    const last = this.index;
    const end = this.advance();
    if (!isSafeToRecurse(this.stackCheck)) {
      this.isNestedTooDeeply = true;
      return null;
    }
    const node = pinned(Node.new(Kind.AngularIcuCase, Span.new(value.span.start, end.span.end)));
    node.value = { kind: CowKind.Borrowed, value: this.withValueOf(value) } as Cow<Bytes, Pinned<Buf>>;
    const case_ = this.tree.add(node);
    const eof = new Token(TokenType.Eof, end.span, { kind: PartsKind.None });
    const { canSelfClose: x, allowHtmComponentClosingTags: x2, isTagNameCaseSensitive: x3, stackCheck: x4 } = this;
    const next = pinned(HashMap.default2<usize, usize, typeof OfUsize>(OfUsize));
    this.caseEnds.swapWith(next);
    const builder = pinned(
      new TreeBuilder(
        this.text,
        this.tree,
        this.tokens,
        /* index */ first,
        /* end */ last,
        eof,
        /* containerStack */ new Vec<u32>(),
        /* root */ case_,
        new Vec<SyntaxError>(),
        /* canSelfClose */ x,
        /* allowHtmComponentClosingTags */ x2,
        /* isTagNameCaseSensitive */ x3,
        /* isNestedTooDeeply */ false,
        /* stackCheck */ x4,
        /* caseEnds */ next.moved(),
      ),
    );
    builder.build();
    const errors = pinned(builder.errors.moved());
    const isNestedTooDeeply = builder.isNestedTooDeeply;
    this.caseEnds.become(builder.caseEnds.moved());
    this.isNestedTooDeeply ||= isNestedTooDeeply;
    if (errors.length !== 0) {
      this.errors.add(errors.all());
      return null;
    }
    return case_;
  }

  /** `_collectExpansionExpTokens`: skips to the token that ends the case. */
  skipExpansionExpTokens(this: Pinned<TreeBuilder>, start: Token): true | null {
    // This case is nested in one that was already scanned without errors.
    const end = this.caseEnds.lookUp(this.index);
    if (end !== undefined) {
      this.index = end;
      return true;
    }
    const stack = pinned(vecOf<[TokenType, usize]>([[TokenType.ExpansionCaseExpStart, this.index]]));
    // The open forms and cases, each with the index of its first token.
    for (;;) {
      const kind = this.peek().kind;
      if (kind === TokenType.ExpansionFormStart || kind === TokenType.ExpansionCaseExpStart) stack.push([kind, this.index + 1]);
      if (kind === TokenType.ExpansionCaseExpEnd) {
        if (!(stack.length > 0 && stack.room[stack.length - 1][0] === TokenType.ExpansionCaseExpStart)) {
          this.error(start.span.start, ErrorKind.IcuWithoutClosingBrace, NOTHING);
          return null;
        }
        const first = stack.room[stack.length - 1][1];
        this.caseEnds.insert(first, this.index);
        if (stack.length > 0) stack.pop();
        if (stack.length === 0) return true;
      }
      if (kind === TokenType.ExpansionFormEnd) {
        if (!(stack.length > 0 && stack.room[stack.length - 1][0] === TokenType.ExpansionFormStart)) {
          this.error(start.span.start, ErrorKind.IcuWithoutClosingBrace, NOTHING);
          return null;
        }
        if (stack.length > 0) stack.pop();
      }
      if (kind === TokenType.Eof) {
        this.error(start.span.start, ErrorKind.IcuWithoutClosingBrace, NOTHING);
        return null;
      }
      this.advance();
    }
  }

  consumeText(this: Pinned<TreeBuilder>, token: Token): void {
    const start = token.span.start;
    let end: u32 = token.span.end;
    let len: u32 = token.span.len();
    const all = token.span.of(this.text);
    if (all.length > 0 && all[0] === 10 && this.ignoresFirstLf(this.container())) len = (len - 1) >>> 0;
    for (;;) {
      const kind = this.peek().kind;
      if (!(kind === TokenType.Interpolation || kind === TokenType.Text || kind === TokenType.EncodedEntity)) break;
      const token = this.advance();
      len = (len + token.span.len()) >>> 0;
      end = token.span.end;
    }
    if (len > 0) this.addToParent(Node.new(Kind.Text, Span.new(start, end)));
  }

  closeVoidElement(this: Pinned<TreeBuilder>): void {
    const container = this.container();
    const tagDefinition = container !== null ? this.definitionOfNode(container) : null;
    if (tagDefinition !== null && tagDefinition.isVoid && this.containerStack.length > 0) this.containerStack.pop();
  }

  /**
   * `_getElementFullName`, plus the definition for that name. With a namespace, the parser looks up `:prefix:name`.
   * No definition has a colon in its name, so that's the default definition.
   */
  fullName(this: Pinned<TreeBuilder>, token: Token, parent: u32 | null): [FullName, Pinned<TagDefinition>] {
    const parts = token.parts;
    if (parts.kind !== PartsKind.Name) return [new FullName(NOTHING, NOTHING), DEFAULT_TAG_DEFINITION];
    const { first: prefix, second: name } = parts;
    const prefix2 = prefix.of(this.text);
    const name2 = name.of(this.text);
    if (prefix2.length !== 0) return [new FullName(prefix2, name2), DEFAULT_TAG_DEFINITION];
    const definition = definitionOf(name2, this.isTagNameCaseSensitive);
    let definitionPrefix: Bytes = definition.implicitNamespacePrefix ?? NOTHING;
    if (definitionPrefix.length === 0 && parent !== null) {
      const parent2 = this.fullNameOf(parent);
      if (parent2.prefix.length !== 0 && !definitionOf(parent2.name, this.isTagNameCaseSensitive).preventNamespaceInheritance)
        definitionPrefix = parent2.prefix;
    }
    if (definitionPrefix.length === 0) return [new FullName(definitionPrefix, name2), definition];
    return [new FullName(definitionPrefix, name2), DEFAULT_TAG_DEFINITION];
  }

  consumeElementStartTag(this: Pinned<TreeBuilder>, startTagToken: Token): void {
    const firstAttr = this.tree.attrs.length;
    const firstComment = this.tree.startTagComments.length;
    for (;;) {
      const kind = this.peek().kind;
      if (kind === TokenType.AttrName) {
        const name = this.advance();
        const attr = pinned(this.consumeAttr(name));
        this.tree.attrs.push(attr);
      } else if (kind === TokenType.InElementComment) {
        const token = this.advance();
        const parts = token.parts;
        if (parts.kind === PartsKind.Comment) {
          const { first: content, second: isSingleLine } = parts;
          this.tree.startTagComments.push(new StartTagComment(token.span, content.of(this.text), isSingleLine));
        }
      } else {
        break;
      }
    }
    const [fullName, definition]: [FullName, Pinned<TagDefinition>] = this.fullName(startTagToken, this.closestElementLikeParent());
    let isSelfClosing: boolean = false;
    if (this.peek().kind === TokenType.TagOpenEndVoid) {
      this.advance();
      isSelfClosing = true;
      if (!(this.canSelfClose || definition.canSelfClose || fullName.prefix.length !== 0 || definition.isVoid)) {
        this.error(startTagToken.span.start, ErrorKind.SelfClosed, fullName.name);
      }
    } else if (this.peek().kind === TokenType.TagOpenEnd) {
      this.advance();
    }
    const span = Span.new(startTagToken.span.start, this.peek().span.start);
    const node = pinned(Node.new(Kind.Element, span));
    node.setStartSpan(span);
    node.nameSpan = Span.new((startTagToken.span.start + 1) >>> 0, startTagToken.span.end);
    node.name = { kind: CowKind.Borrowed, value: fullName.name } as Cow<Bytes, Pinned<Buf>>;
    node.namespace = fullName.prefix;
    node.tagDefinition = definition;
    node.attrs = [firstAttr, this.tree.attrs.length];
    node.startTagComments = [firstComment, this.tree.startTagComments.length];
    // The lookup uses the child's full name, and no list has a name with a namespace.
    const container = this.container();
    const it = container !== null ? this.definitionOfNode(container) : null;
    const isClosedByChild = it !== null && (it.isVoid || (fullName.prefix.length === 0 && it.isClosedByChild(fullName.name)));
    this.pushContainer(node, isClosedByChild);
    if (isSelfClosing) {
      this.popContainer(fullName, Kind.Element, span);
      return;
    }
    if (startTagToken.kind === TokenType.IncompleteTagOpen) {
      this.popContainer(fullName, Kind.Element, null);
      this.errorAbout(span.start, ErrorKind.OpeningTagNotTerminated, fullName);
    }
  }

  pushContainer(this: Pinned<TreeBuilder>, node: Pinned<Node>, isClosedByChild: boolean): void {
    "use inline";
    if (isClosedByChild) this.containerStack.length > 0 ? this.containerStack.pop() : null;
    const id = this.addToParent(node);
    this.containerStack.push(id);
  }

  consumeElementEndTag(this: Pinned<TreeBuilder>, endTagToken: Token): void {
    const x = this.allowHtmComponentClosingTags && endTagToken.parts.kind === PartsKind.None;
    const fullName = x ? null : this.fullName(endTagToken, this.closestElementLikeParent());
    const at = endTagToken.span.start;
    const name = fullName !== null ? fullName[0] : null;
    const fullName2 = fullName !== null ? (fullName[1].isVoid ? fullName : null) : null;
    if (fullName2 !== null) {
      const name = fullName2[0];
      this.error(at, ErrorKind.EndTagOfVoidElement, name.name);
      return;
    }
    if (!this.popContainer(name, Kind.Element, endTagToken.span)) {
      const name2 = fullName !== null ? fullName[0] : new FullName(NOTHING, letters("null"));
      this.errorAbout(at, ErrorKind.UnexpectedClosingTag, name2);
    }
  }

  /** `_popContainer` */
  popContainer(this: Pinned<TreeBuilder>, expectedName: FullName | null, expectedKind: Kind, endSpan: Span | null): boolean {
    let unexpectedCloseTagDetected: boolean = false;
    const end = this.containerStack.length;
    for (let stackIndex = end - 1; stackIndex >= 0; stackIndex--) {
      const id = this.containerStack.room[stackIndex];
      const kind = this.tree.nodes.room[id].kind;
      // A block's name has no namespace and is never compared.
      const name = this.fullNameOf(id);
      const x = kind === Kind.Element && name.prefix.length !== 0;
      const isExpected = x
        ? expectedName !== null && expectedName.equals(name)
        : (expectedName === null || (kind === Kind.Element && expectedName.equals(name))) && kind === expectedKind;
      if (isExpected) {
        const node = this.tree.nodes.room[id];
        node.setEndSpan(endSpan);
        if (endSpan !== null) node.span = node.span.withEnd(endSpan.end);
        this.containerStack.truncate(stackIndex);
        return !unexpectedCloseTagDetected;
      }
      let holds = kind === Kind.AngularControlFlowBlock;
      if (!holds) {
        const definitionOfNode = this.definitionOfNode(id);
        holds = !(definitionOfNode !== null && definitionOfNode.closedByParent);
      }
      if (holds) unexpectedCloseTagDetected = true;
    }
    return false;
  }

  consumeAttr(this: Pinned<TreeBuilder>, attrName: Token): Attribute {
    let attrEnd: u32 = attrName.span.end;
    const startQuote = this.advanceIf(TokenType.AttrQuote);
    let valueStart: u32 | null = null;
    let valueEnd: u32 | null = null;
    if (this.peek().kind === TokenType.AttrValueText) {
      valueStart = this.peek().span.start;
      valueEnd = this.peek().span.end;
      for (;;) {
        const kind = this.peek().kind;
        if (!(kind === TokenType.AttrValueText || kind === TokenType.AttrValueInterpolation || kind === TokenType.EncodedEntity)) break;
        attrEnd = this.advance().span.end;
        valueEnd = attrEnd;
      }
    }
    const quote = this.advanceIf(TokenType.AttrQuote);
    if (quote !== null) {
      attrEnd = quote.span.end;
      valueEnd = attrEnd;
    }
    const parts = attrName.parts;
    let prefix: Bytes;
    let name: Bytes;
    if (parts.kind === PartsKind.Name) {
      const { first: prefix2, second: name2 } = parts;
      prefix = prefix2.of(this.text);
      name = name2.of(this.text);
    } else {
      prefix = NOTHING;
      name = NOTHING;
    }
    return new Attribute(
      Span.new(attrName.span.start, attrEnd),
      attrName.span,
      valueStart !== null && valueEnd !== null ? Span.new(startQuote !== null ? startQuote.span.start : valueStart, valueEnd) : null,
      { kind: CowKind.Borrowed, value: name },
      /* namespace */ prefix,
      /* hasExplicitNamespace */ false,
      /* value */ null,
    );
  }

  /** Makes a block, with its parameters, whose start span ends where the next token starts. */
  block(this: Pinned<TreeBuilder>, token: Token, hasEnd: boolean): [Pinned<Node>, u32 | null] {
    // Prettier's `normalizeAngularControlFlowBlock`.
    let parameters: u32 | null = null;
    for (;;) {
      const token = this.advanceIf(TokenType.BlockParameter);
      if (token === null) break;
      const node = pinned(Node.new(Kind.AngularControlFlowBlockParameter, token.span));
      node.value = { kind: CowKind.Borrowed, value: token.span.of(this.text) } as Cow<Bytes, Pinned<Buf>>;
      const parameter = this.tree.add(node);
      if (parameters === null) parameters = this.tree.add(Node.new(Kind.AngularControlFlowBlockParameters, token.span));
      this.tree.nodes.room[parameters].span = this.tree.nodes.room[parameters].span.withEnd(token.span.end);
      this.tree.appendChild(parameters, parameter);
    }
    if (hasEnd) this.advanceIf(TokenType.BlockOpenEnd);
    const span = Span.new(token.span.start, this.peek().span.start);
    const node = pinned(Node.new(Kind.AngularControlFlowBlock, span));
    node.setStartSpan(span);
    node.nameSpan = token.span;
    node.name = { kind: CowKind.Borrowed, value: this.withValueOf(token) } as Cow<Bytes, Pinned<Buf>>;
    return [node, parameters];
  }

  pushBlock(this: Pinned<TreeBuilder>, given: [Pinned<Node>, u32 | null]): void {
    const [block, parameters] = given;
    this.pushContainer(block, false);
    const block2 = this.container();
    if (block2 !== null && parameters !== null) this.tree.setParameters(block2, parameters);
  }

  consumeBlockOpen(this: Pinned<TreeBuilder>, token: Token): void {
    "use inline";
    const block = this.block(token, true);
    this.pushBlock(block);
  }

  consumeBlockClose(this: Pinned<TreeBuilder>, token: Token): void {
    const depth = this.containerStack.length;
    const top = this.container();
    if (!this.popContainer(null, Kind.AngularControlFlowBlock, token.span)) {
      // An open element was closed along the way.
      const name = top !== null && this.containerStack.length < depth ? this.fullNameOf(top) : new FullName(NOTHING, NOTHING);
      this.errorAbout(token.span.start, ErrorKind.UnexpectedClosingBlock, name);
    }
  }

  consumeIncompleteBlock(this: Pinned<TreeBuilder>, token: Token): void {
    const block = this.block(token, false);
    const start = block[0].span.start;
    this.pushBlock(block);
    this.popContainer(null, Kind.AngularControlFlowBlock, null);
    this.error(start, ErrorKind.IncompleteBlock, this.withValueOf(token));
  }

  consumeLet(this: Pinned<TreeBuilder>, startToken: Token): void {
    const name = this.withValueOf(startToken);
    const at = startToken.span.start;
    const valueToken = this.advanceIf(TokenType.LetValue);
    if (valueToken === null) {
      this.error(at, ErrorKind.LetWithoutValue, name);
      return;
    }
    const endToken = this.advanceIf(TokenType.LetEnd);
    if (endToken === null) {
      this.error(at, ErrorKind.LetNotTerminated, name);
      return;
    }
    // Prettier's `normalizeAngularLetDeclaration`.
    const node = pinned(Node.new(Kind.AngularLetDeclaration, Span.new(startToken.span.start, endToken.span.end)));
    node.name = { kind: CowKind.Borrowed, value: this.withValueOf(startToken) } as Cow<Bytes, Pinned<Buf>>;
    node.nameSpan = valueToken.span;
    node.value = { kind: CowKind.Borrowed, value: valueToken.span.of(this.text) } as Cow<Bytes, Pinned<Buf>>;
    this.addToParent(node);
  }
}

/** A name with its namespace: `:namespace:name`. */
class FullName implements Value {
  constructor(
    readonly prefix: Bytes,
    readonly name: Bytes,
  ) {}

  equals(fullName: FullName): boolean {
    return isSame(this.prefix, fullName.prefix) && isSame(this.name, fullName.name);
  }
}

export function definitionOf(name: Bytes, isCaseSensitive: boolean): Pinned<TagDefinition> {
  "use inline";
  if (isCaseSensitive || !name.some(x => isAsciiUpper(x))) return dataTagDefinition(name);
  return dataTagDefinition(mappedBytes(name, lower).bytes());
}

/** `new HtmlParser().parse(..)`, for the part of `text` from `start` on. */
export function parse(tree: Pinned<Tree>, text: Bytes, start: usize, options: Options): ParseResult {
  const isCaseSensitive = options.isTagNameCaseSensitive;
  const getTagContentType = (name: Bytes, hasParent: boolean, attrs: Lasting<LexedAttribute[]>): ContentType => {
    const should: ((a: Bytes, b: boolean, c: Lasting<LexedAttribute[]>) => boolean) | null = options.shouldParseAsRawText;
    const isRaw =
      should !== null && (isCaseSensitive ? should(name, hasParent, attrs) : should(mappedBytes(name, lower).bytes(), hasParent, attrs));
    if (isRaw) return ContentType.RawText;
    return definitionOf(name, isCaseSensitive).contentType;
  };
  const [tokens, errors]: [Pinned<Vec<Token>>, Pinned<Vec<SyntaxError>>] = tokenize(text, start, getTagContentType, options.lexer);
  // A node is typically three or four tokens.
  tree.nodes.reserve(Math.trunc(tokens.length / 3));
  const root = tree.add(Node.new(Kind.Root, Span.new(0, text.length >>> 0)));
  const end = Math.max(tokens.length - 1, 0);
  const builder = pinned(
    new TreeBuilder(
      text,
      tree,
      tokens.all(),
      /* index */ 0,
      end,
      tokens.length > 0
        ? tokens.room[tokens.length - 1]
        : new Token(TokenType.Eof, Span.new(text.length >>> 0, text.length >>> 0), { kind: PartsKind.None }),
      /* containerStack */ new Vec<u32>(),
      root,
      new Vec<SyntaxError>(),
      options.lexer.canSelfClose,
      options.lexer.allowHtmComponentClosingTags,
      /* isTagNameCaseSensitive */ isCaseSensitive,
      /* isNestedTooDeeply */ false,
      /* stackCheck */ checkForTree(),
      /* caseEnds */ HashMap.default2(OfUsize),
    ),
  );
  builder.build();
  errors.add(builder.errors.all());
  builder.errors.length = 0;
  const ended = builder.eof.span.start;
  if (ended < text.length) errors.push(SyntaxError.new(ended, ErrorKind.TextAfterNul, NOTHING));
  return new ParseResult(root, errors.moved(), builder.isNestedTooDeeply);
}
