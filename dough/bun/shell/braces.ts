import { ch, swap } from "dough";
import { Vec8, bytesOf, isAllAscii, kept, storeWtf8 } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Err, Ref, exchanged, truncate, unreachable } from "../rust/core.ts";
import { saturatingAdd32, saturatingMul32 } from "../rust/numbers.ts";
import {
  ExpansionVariants,
  InputChar,
  ShellCharIter,
  StringEncoding,
  TokenTag,
  expansionVariantCreate,
  expansionVariantEnd,
  expansionVariantStart,
} from "./brace-tokens.ts";
import type { ExpansionVariant, Token } from "./brace-tokens.ts";

const BYTES_7d = bytesOf("}");

export const enum AtomKind {
  Text,
  Expansion,
}
export type Atom =
  { readonly kind: AtomKind.Text; readonly value: Bytes } | { readonly kind: AtomKind.Expansion; readonly value: Expansion };

export const enum GroupAtomsKind {
  Single,
  Many,
}
export type GroupAtoms =
  { readonly kind: GroupAtomsKind.Single; readonly value: Atom } | { readonly kind: GroupAtomsKind.Many; readonly value: Gc<Atom[]> };

export class Group {
  constructor(
    /** BACKREF: child points back to owning parent Group (LIFETIMES.tsv). */
    public bubbleUp: Group | null,
    public bubbleUpNext: u16 | null,
    readonly atoms: GroupAtoms,
  ) {}
}

class Expansion implements Value {
  constructor(readonly variants: Gc<Group[]>) {}
}

const MAX_BRACE_GROUPS = 256;

function checkBraceGroupCount(tokens: Token[]): Err<ParserError> | undefined {
  let opens: usize = 0;
  for (const x of tokens) if (x.kind === TokenTag.Open) opens++;
  if (opens > MAX_BRACE_GROUPS) return new Err<ParserError>(ParserError.TooManyBraces);
  return undefined;
}

export const enum ParserError {
  UnexpectedToken,
  TooManyBraces,
}

/** `out` is preallocated by using the result from `calculateExpandedAmount` */
export function expand(tokens: Token[], out: Vec8[], containsNested: boolean): Err<ParserError> | undefined {
  const found = checkBraceGroupCount(tokens);
  if (found instanceof Err) return found;
  const outKeyCounter = new Ref<usize>(1);
  if (!containsNested) {
    const expansionsTable = buildExpansionTableAlloc(tokens);
    if (expansionsTable instanceof Err) return expansionsTable;
    return expandFlat(tokens, expansionsTable, out, 0, outKeyCounter, 0, 0, tokens.length);
  }
  const parser = Parser.init(tokens);
  const rootNode = parser.parse();
  if (rootNode instanceof Err) return rootNode;
  return expandNested(rootNode, out, 0, outKeyCounter, 0);
}

function expandNested(root: Group, out: Vec8[], outKey: usize, outKeyCounter: Ref<usize>, start: u32): Err<ParserError> | undefined {
  const atoms = root.atoms;
  if (atoms.kind === GroupAtomsKind.Single) {
    if (start > 0) {
      if (root.bubbleUp !== null) {
        const bubbleUp = root.bubbleUp;
        const next = root.bubbleUpNext!;
        return expandNested(bubbleUp, out, outKey, outKeyCounter, next);
      }
      return undefined;
    }
    const atoms2 = root.atoms;
    if (atoms2.kind === GroupAtomsKind.Single && atoms2.value.kind === AtomKind.Text) {
      const txt = atoms2.value.value;
      out[outKey].add(txt);
      if (root.bubbleUp !== null) {
        const bubbleUp = root.bubbleUp;
        const next = root.bubbleUpNext!;
        return expandNested(bubbleUp, out, outKey, outKeyCounter, next);
      }
      return undefined;
    }
    if (atoms2.kind === GroupAtomsKind.Single && atoms2.value.kind === AtomKind.Expansion) {
      const expansion = atoms2.value.value;
      const length = out[outKey].length;
      for (let j = 0; j < expansion.variants.length; j++) {
        const group = expansion.variants[j];
        group.bubbleUp = root;
        group.bubbleUpNext = 1;
        let newKey: usize;
        if (j === 0) {
          newKey = outKey;
        } else {
          const newKey2 = outKeyCounter.value;
          // new_key > out_key always (counter is bumped past out_key before
          // any recursion into it), and the j==0 recursion only appends to
          // out[out_key], so its [..length] prefix is stable.
          out[newKey2] = Vec8.of(out[outKey].view().subarray(0, length));
          outKeyCounter.value++;
          newKey = newKey2;
        }
        const found = expandNested(group, out, newKey, outKeyCounter, 0);
        if (found instanceof Err) return found;
      }
      return undefined;
    }
    unreachable();
  }
  let many: Gc<Atom[]>;
  const atoms2 = root.atoms;
  if (atoms2.kind === GroupAtomsKind.Many) {
    const m = atoms2.value;
    many = m;
  } else {
    unreachable();
  }
  const manyLen = many.length;
  if (start >= manyLen) {
    if (root.bubbleUp !== null) {
      const bubbleUp = root.bubbleUp;
      const next = root.bubbleUpNext!;
      return expandNested(bubbleUp, out, outKey, outKeyCounter, next);
    }
    return undefined;
  }
  for (let i = start; i < manyLen; i++) {
    const i2 = i;
    const atom = many[i];
    if (atom.kind === AtomKind.Text) {
      const txt = atom.value;
      out[outKey].add(txt);
    } else {
      const expansion = atom.value;
      const length = out[outKey].length;
      for (let j = 0; j < expansion.variants.length; j++) {
        const group = expansion.variants[j];
        group.bubbleUp = root;
        group.bubbleUpNext = i2 + 1;
        let newKey: usize;
        if (j === 0) {
          newKey = outKey;
        } else {
          const newKey2 = outKeyCounter.value;
          out[newKey2] = Vec8.of(out[outKey].view().subarray(0, length));
          outKeyCounter.value++;
          newKey = newKey2;
        }
        const found = expandNested(group, out, newKey, outKeyCounter, 0);
        if (found instanceof Err) return found;
      }
      return undefined;
    }
  }
  // After execution we need to go up a level
  if (root.bubbleUp !== null) {
    const bubbleUp = root.bubbleUp;
    const next = root.bubbleUpNext!;
    return expandNested(bubbleUp, out, outKey, outKeyCounter, next);
  }
  return undefined;
}

/**
 * This function is fast but does not work for nested brace expansions
 * TODO optimization: allocate into one buffer of chars
 */
function expandFlat(
  tokens: Token[],
  expansionTable: ExpansionVariant[],
  out: Vec8[],
  outKey: usize,
  outKeyCounter: Ref<usize>,
  depth: u8,
  start: usize,
  end: usize,
): Err<ParserError> | undefined {
  if (start >= tokens.length || end > tokens.length) return undefined;
  let depth2: u8 = depth;
  for (let i = start; i < end; i++) {
    const atom = tokens[i];
    switch (atom.kind) {
      case TokenTag.Text: {
        const txt = atom.value;
        out[outKey].add(txt.view());
        break;
      }
      case TokenTag.Close:
        depth2--;
        break;
      case TokenTag.Open: {
        const expansionVariants = atom.value;
        depth2++;
        const skipOverIdx = expansionVariantEnd(
          expansionTable[expansionVariants.idx + (expansionVariants.end - expansionVariants.idx - 1)],
        );
        const startingLen = out[outKey].length;
        for (let at = expansionVariants.idx; at < expansionVariants.end; at++) {
          const i2 = at - expansionVariants.idx;
          const variant = expansionTable[at];
          let newKey: usize;
          if (i2 === 0) {
            newKey = outKey;
          } else {
            const newKey2 = outKeyCounter.value;
            out[newKey2] = Vec8.of(out[outKey].view().subarray(0, startingLen));
            outKeyCounter.value++;
            newKey = newKey2;
          }
          const found = expandFlat(
            tokens,
            expansionTable,
            out,
            newKey,
            outKeyCounter,
            depth2,
            expansionVariantStart(variant),
            expansionVariantEnd(variant),
          );
          if (found instanceof Err) return found;
          const found2 = expandFlat(tokens, expansionTable, out, newKey, outKeyCounter, depth2, skipOverIdx, end);
          if (found2 instanceof Err) return found2;
        }
        return undefined;
      }
    }
  }
  return undefined;
}

export class Parser implements Value {
  constructor(
    public current: usize,
    readonly tokens: View<Token[]>,
  ) {}

  static init(tokens: Token[]): Parser {
    return new Parser(0, tokens);
  }

  parse(): Group | Err<ParserError> {
    const found = checkBraceGroupCount(this.tokens);
    if (found instanceof Err) return found;
    const nodes: Atom[] = [];
    while (!this.match(TokenTag.Eof)) {
      const found2 = this.parseAtom();
      if (found2 instanceof Err) return found2;
      if (found2 !== null) {
        nodes.push(found2);
      } else {
        break;
      }
    }
    if (nodes.length === 1) {
      const single: Atom = nodes.shift()!;
      return new Group(null, null, { kind: GroupAtomsKind.Single, value: single });
    }
    const many = nodes;
    return new Group(null, null, { kind: GroupAtomsKind.Many, value: many });
  }

  parseAtom(): Atom | null | Err<ParserError> {
    const advance = this.advance();
    switch (advance.kind) {
      case TokenTag.Open: {
        const expansionPtr = this.parseExpansion();
        if (expansionPtr instanceof Err) return expansionPtr;
        return { kind: AtomKind.Expansion, value: expansionPtr };
      }
      case TokenTag.Text: {
        const txt = advance.value;
        return { kind: AtomKind.Text, value: kept(txt.view()) };
      }
      case TokenTag.Eof:
        return null;
      case TokenTag.Close:
      case TokenTag.Comma:
        return new Err<ParserError>(ParserError.UnexpectedToken);
    }
  }

  parseExpansion(): Expansion | Err<ParserError> {
    const variants: Group[] = [];
    for (;;) {
      const group: Atom[] = [];
      // Only this inner loop consumes Close/Eof so a trailing empty
      // variant (`{a,}`) is pushed before the outer loop exits.
      let close: boolean;
      for (;;) {
        if (this.matchAny([TokenTag.Close, TokenTag.Eof])) {
          close = true;
          break;
        }
        if (this.match(TokenTag.Comma)) {
          close = false;
          break;
        }
        const found = this.parseAtom();
        if (found instanceof Err) return found;
        if (found !== null) {
          group.push(found);
        } else {
          close = true;
          break;
        }
      }
      if (group.length === 1) {
        const single: Atom = group.shift()!;
        variants.push(new Group(null, null, { kind: GroupAtomsKind.Single, value: single }));
      } else {
        const many = group;
        variants.push(new Group(null, null, { kind: GroupAtomsKind.Many, value: many }));
      }
      if (close) break;
    }
    return new Expansion(variants);
  }

  advance(): View<Token> {
    if (!this.isAtEnd()) this.current++;
    if (this.current > 0) return this.prev();
    return this.peek();
  }

  isAtEnd(): boolean {
    const it = this.peek();
    if (it.kind === TokenTag.Eof) return true;
    return false;
  }

  /** Consumes token if it matches */
  match(toktag: TokenTag): boolean {
    if (this.peek().kind === toktag) {
      this.advance();
      return true;
    }
    return false;
  }

  matchAny(toktags: TokenTag[]): boolean {
    const peeked: TokenTag = this.peek().kind;
    for (const tag of toktags) {
      if (peeked === tag) {
        this.advance();
        return true;
      }
    }
    return false;
  }

  peek(): View<Token> {
    return this.tokens[this.current];
  }

  prev(): View<Token> {
    return this.tokens[this.current - 1];
  }
}

export function calculateExpandedAmount(tokens: Token[]): u32 {
  const nestedBraceStack: StackEntry[] = [];
  let variantCount: u32 = 0;
  for (const tok of tokens) {
    switch (tok.kind) {
      case TokenTag.Open:
        nestedBraceStack.push(StackEntry.initial());
        break;
      case TokenTag.Comma: {
        const top = nestedBraceStack[nestedBraceStack.length - 1];
        top.accumulator = saturatingAdd32(top.accumulator, top.segmentProduct);
        top.segmentProduct = 1;
        break;
      }
      case TokenTag.Close: {
        const entry = nestedBraceStack.pop()!;
        const total = saturatingAdd32(entry.accumulator, entry.segmentProduct);
        if (nestedBraceStack.length > 0) {
          const parent = nestedBraceStack[nestedBraceStack.length - 1];
          parent.segmentProduct = saturatingMul32(parent.segmentProduct, total);
        } else if (variantCount === 0) {
          variantCount = total;
        } else {
          variantCount = saturatingMul32(variantCount, total);
        }
        break;
      }
    }
  }
  return variantCount;
}

class StackEntry implements Value {
  constructor(
    public segmentProduct: u32,
    public accumulator: u32,
  ) {}

  static initial(): StackEntry {
    return new StackEntry(1, 0);
  }

  copy(): StackEntry {
    return new StackEntry(this.segmentProduct, this.accumulator);
  }
}

function buildExpansionTableAlloc(tokens: Token[]): ExpansionVariant[] | Err<ParserError> {
  const table: ExpansionVariant[] = [];
  const found = buildExpansionTable(tokens, table);
  if (found instanceof Err) return found;
  return table;
}

function buildExpansionTable(tokens: Token[], table: ExpansionVariant[]): Err<ParserError> | undefined {
  const braceStack: BraceState[] = [];
  if (tokens.length > 0xffff) return new Err<ParserError>(ParserError.UnexpectedToken);
  let i: u16 = 0;
  while (i < tokens.length) {
    const it = tokens[i];
    switch (it.kind) {
      case TokenTag.Open: {
        const open = it.value;
        const tableIdx = table.length;
        open.idx = tableIdx;
        braceStack.push(new BraceState(i, i));
        break;
      }
      case TokenTag.Close: {
        const top = braceStack.pop()!;
        table.push(expansionVariantCreate(top.prevTokEnd + 1, i));
        const it3 = tokens[top.tokIdx];
        if (it3.kind === TokenTag.Open) {
          const open = it3.value;
          open.end = table.length;
        }
        break;
      }
      case TokenTag.Comma: {
        const top = braceStack[braceStack.length - 1];
        table.push(expansionVariantCreate(top.prevTokEnd + 1, i));
        top.prevTokEnd = i;
        break;
      }
    }
    i++;
  }
  return undefined;
}

class BraceState implements Value {
  constructor(
    readonly tokIdx: u16,
    public prevTokEnd: u16,
  ) {}

  copy(): BraceState {
    return new BraceState(this.tokIdx, this.prevTokEnd);
  }
}

export function tokenize(src: Bytes): LexerOutput {
  if (isAllAscii(src)) return NewLexer.tokenize(StringEncoding.Ascii, src);
  return NewLexer.tokenize(StringEncoding.Wtf8, src);
}

class LexerOutput implements Value {
  constructor(
    readonly tokens: Token[],
    readonly containsNested: boolean,
  ) {}
}

class NewLexer implements Value {
  constructor(
    readonly chars: ShellCharIter,
    readonly tokens: Token[],
    public containsNested: boolean,
  ) {}

  static tokenize<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, src: Bytes): LexerOutput {
    const this_ = new NewLexer(ShellCharIter.init(encoding, src), [], false);
    this_.tokenizeImpl(encoding);
    return new LexerOutput(this_.tokens, this_.containsNested);
  }

  tokenizeImpl<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING): void {
    const braceStack: OpenBrace[] = [];
    for (;;) {
      const input = this.eat();
      if (input === null) break;
      const { char, escaped } = input;
      if (!escaped) {
        if (char === ch("{")) {
          braceStack.push(new OpenBrace(this.tokens.length, false));
          this.tokens.push({ kind: TokenTag.Open, value: ExpansionVariants.initial() });
          continue;
        }
        if (char === ch("}")) {
          const top = braceStack.pop();
          if (top !== undefined) {
            if (top.hasComma) {
              this.tokens.push({ kind: TokenTag.Close });
            } else {
              // A `{...}` group with no top-level comma is not a
              // brace expansion (bash semantics): demote the Open
              // back to a literal `{` and emit this `}` as text.
              this.replaceTokenWithString(top.tokIdx);
              this.tokens.push({ kind: TokenTag.Text, value: Vec8.of(BYTES_7d) });
            }
            continue;
          }
        } else if (char === ch(",")) {
          if (braceStack.length > 0) {
            const top = braceStack[braceStack.length - 1];
            top.hasComma = true;
            this.tokens.push({ kind: TokenTag.Comma });
            continue;
          }
        }
      }
      this.appendChar(encoding, char);
    }
    // Unclosed braces
    for (;;) {
      const top = braceStack.pop();
      if (top === undefined) break;
      this.rollbackBraces(top.tokIdx);
    }
    this.flattenTokens();
    this.tokens.push({ kind: TokenTag.Eof });
  }

  flattenTokens(): void {
    let braceCount: u32 = 0;
    let write: usize = 0;
    for (let read = 0; read < this.tokens.length; read++) {
      const it = this.tokens[read];
      if (it.kind === TokenTag.Open) {
        braceCount++;
        if (braceCount > 1) this.containsNested = true;
      } else if (it.kind === TokenTag.Close) {
        braceCount--;
      }
      found: {
        if (write > 0) {
          const it2 = this.tokens[write - 1];
          if (it2.kind === TokenTag.Text) {
            const it3 = this.tokens[read];
            if (it3.kind === TokenTag.Text) {
              const taken: Token = exchanged(this.tokens, read, { kind: TokenTag.Eof });
              const indexMut = this.tokens[write - 1];
              if (indexMut.kind === TokenTag.Text && taken.kind === TokenTag.Text) {
                const prev = indexMut.value;
                const cur = taken.value;
                prev.add(cur.view());
              }
              break found;
            }
          }
        }
        swap(this.tokens, write, read);
        write++;
      }
    }
    truncate(this.tokens, write);
  }

  rollbackBraces(startingIdx: u32): void {
    let braces: u32 = 0;
    this.replaceTokenWithString(startingIdx);
    let i: u32 = startingIdx + 1;
    while (i < this.tokens.length) {
      if (braces > 0) {
        const it = this.tokens[i];
        if (it.kind === TokenTag.Open) {
          braces++;
        } else if (it.kind === TokenTag.Close) {
          braces--;
        }
        i++;
        continue;
      }
      const it = this.tokens[i];
      if (it.kind === TokenTag.Open) {
        braces++;
        i++;
        continue;
      }
      if (it.kind === TokenTag.Close || it.kind === TokenTag.Comma) this.replaceTokenWithString(i);
      i++;
    }
  }

  replaceTokenWithString(tokenIdx: u32): void {
    let it: string;
    const it2 = this.tokens[tokenIdx];
    switch (it2.kind) {
      case TokenTag.Open:
        it = "{";
        break;
      case TokenTag.Comma:
        it = ",";
        break;
      case TokenTag.Close:
        it = "}";
        break;
      case TokenTag.Text:
      case TokenTag.Eof:
        return;
    }
    this.tokens[tokenIdx] = { kind: TokenTag.Text, value: Vec8.of(bytesOf(it)) };
  }

  appendChar<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, char: u32): void {
    const buf: Inline<Uint8Array, 4> = new Uint8Array([char & 0xff, 0, 0, 0]);
    const len = encoding === StringEncoding.Ascii ? 1 : storeWtf8(buf, char);
    let it: View<Token>;
    if (this.tokens.length > 0 && ((it = this.tokens[this.tokens.length - 1]), it.kind === TokenTag.Text)) {
      const last = it.value;
      const items = buf.subarray(0, len);
      for (const x of items) last.push(x);
      return;
    }
    this.tokens.push({ kind: TokenTag.Text, value: Vec8.of(buf.subarray(0, len)) });
  }

  eat(): InputChar | null {
    return this.chars.eat();
  }
}

class OpenBrace implements Value {
  constructor(
    readonly tokIdx: u32,
    public hasComma: boolean,
  ) {}

  copy(): OpenBrace {
    return new OpenBrace(this.tokIdx, this.hasComma);
  }
}
