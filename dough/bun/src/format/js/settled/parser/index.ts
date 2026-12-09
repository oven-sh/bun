"use on demand";
"use among threads";
import { orderOfBytes } from "../../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame } from "../../../../../rust/bytes.ts";
import { Ref } from "../../../../../rust/core.ts";
import { saturatingMulU32 } from "../../../../../rust/integers.ts";
import { anyFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { subarray } from "dough";
import { immutableCountChar } from "../../../../bun-core/string/immutable.ts";
import { sortSliceBy } from "../../../../collections/index-sort.ts";
import { ESCAPE as LEXER_ESCAPE, Gap, type Lexer, NEWLINE_BEFORE, type Position, T, UNUSUAL, tIsIdentifier, tIsWord } from "../lexer.ts";
import { Parser } from "./expression.ts";
import { COMMENT, ESCAPE as TREE_ESCAPE, K, MULTILINE, NONE, Node, ODD, TRAILING_COMMA, type Tree } from "../tree.ts";
import type { Tailwind } from "../../../tailwind.ts";
import { init, isSafeToRecurse } from "../../../../model/core/util.ts";

export function require(condition: boolean): true | null {
  return condition ? true : null;
}

export function hasPreferredQuotes(text: Bytes, quote: u8): boolean {
  const to = Math.max(text.length - 1, 0);
  const content: Bytes = 1 <= to && to <= text.length ? cut(text, 1, to) : NOTHING;
  const other = (73 - quote) & 255;
  const prefersOther = immutableCountChar(content, quote) > immutableCountChar(content, other);
  return text.length > 0 && text[0] === (prefersOther ? other : quote);
}

export const RETURN: u32 = 1;
export const AWAIT: u32 = 1 << 1;
export const YIELD: u32 = 1 << 2;
export const BREAK: u32 = 1 << 3;
export const CONTINUE: u32 = 1 << 4;
export const SUPER_MEMBER: u32 = 1 << 5;
export const SUPER_CALL: u32 = 1 << 6;
export const NEW_TARGET: u32 = 1 << 7;
export const NO_ARGUMENTS: u32 = 1 << 8;

/** `in` ends the expression. */
export const NO_IN: u32 = 1 << 9;

/** At any depth in the initializer of a `for` statement. */
export const FOR_INIT: u32 = 1 << 10;

/** A `:` can end the expression: `a ? (b) : c => d`. */
export const BEFORE_COLON: u32 = 1 << 11;

export const NO_CONDITIONAL_TYPE: u32 = 1 << 12;
export const INFER: u32 = 1 << 13;

/** After `declare`, or in a declaration file. */
export const AMBIENT: u32 = 1 << 14;

export const MODULE_ITEM: u32 = 1 << 15;
export const CASE_ITEM: u32 = 1 << 16;

/** What ends at an opening bracket. */
export const UNTIL_BRACKET: u32 = NO_IN | BEFORE_COLON | NO_CONDITIONAL_TYPE;

/** What an arrow function has in common with the code around it. */
export const LEXICAL: u32 = SUPER_MEMBER | SUPER_CALL | NEW_TARGET | NO_ARGUMENTS | FOR_INIT | AMBIENT;

const MAX_DEPTH: u32 = 160;
const USUAL_DEPTH: u32 = 40;

/** What walks a tree calls itself for each level. */
const MAX_HEIGHT: u16 = 600;

/** For `a + b + ..` and `a.b.c..`, which are as deep as they're long. */
const MAX_CHAIN: u32 = 250;

export class Language implements Value {
  constructor(
    readonly isTypescript: boolean,
    readonly hasJsx: boolean,
    readonly allowsModuleSyntax: boolean,
    /** `<T>() => {}` needs a comma or a constraint. */
    readonly reservesAngleBrackets: boolean,
    readonly isDeclarationFile: boolean,
  ) {}
}

/** The options that matter for code on one line. */
export class Style implements Value {
  constructor(
    readonly quote: u8,
    readonly jsxQuote: u8,
    readonly hasSemicolons: boolean,
    readonly insideBraces: Gap,
    readonly avoidsArrowParentheses: boolean,
    readonly hasOneAttributePerLine: boolean,
    readonly hasConsistentKeys: boolean,
  ) {}
}

export class Buffers implements Value {
  constructor(
    readonly stack: Inline<Pinned<Vec<u32>>>,
    readonly privateNames: Inline<Pinned<Vec<[[u32, u32], u8]>>>,
    readonly privateUses: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly exports: Inline<Pinned<Vec<[u32, u32]>>>,
    /** With whether they label loops. */
    readonly labels: Inline<Pinned<Vec<[[u32, u32], boolean]>>>,
    readonly depths: Inline<Pinned<Vec<u16>>>,
  ) {}

  moved(): Buffers {
    return new Buffers(
      this.stack.moved(),
      this.privateNames.moved(),
      this.privateUses.moved(),
      this.exports.moved(),
      this.labels.moved(),
      this.depths.moved(),
    );
  }

  become(this: Pinned<Buffers>, other: Buffers): void {
    this.stack.become(other.stack);
    this.privateNames.become(other.privateNames);
    this.privateUses.become(other.privateUses);
    this.exports.become(other.exports);
    this.labels.become(other.labels);
    this.depths.become(other.depths);
  }

  static default(): Buffers {
    "use inline";
    return new Buffers(
      /* stack */ new Vec<u32>(),
      /* privateNames */ new Vec<[[u32, u32], u8]>(),
      /* privateUses */ new Vec<[u32, u32]>(),
      /* exports */ new Vec<[u32, u32]>(),
      /* labels */ new Vec<[[u32, u32], boolean]>(),
      /* depths */ new Vec<u16>(),
    );
  }
}

export class Snapshot implements Value {
  constructor(
    readonly at: Inline<Pinned<Position>>,
    readonly markupDepth: u32,
    readonly nodes: usize,
    readonly lists: usize,
    readonly stack: usize,
    readonly privateUses: usize,
    readonly ctx: u32,
    readonly depth: u32,
    readonly isUnsure: boolean,
    readonly shorthandDefaults: u32,
  ) {}
}

export function newParser(
  lx: Pinned<Lexer>,
  tree: Pinned<Tree>,
  buffers: Pinned<Buffers>,
  language: Language,
  given: [Style, Pinned<Tailwind> | null],
): Parser {
  const [style, tailwind] = given;
  buffers.stack.length = 0;
  buffers.privateNames.length = 0;
  buffers.privateUses.length = 0;
  buffers.exports.length = 0;
  buffers.labels.length = 0;
  lx.next(Gap.Open, Gap.Open);
  return new Parser(
    lx.moved(),
    tree.moved(),
    buffers.moved(),
    language,
    style,
    /* ctx */ 0,
    /* depth */ 0,
    /* isUnsure */ false,
    /* shorthandDefaults */ 0,
    /* budget */ Math.max(saturatingMulU32(lx.src.length >>> 0, 2), 0x1000),
    /* classDepth */ 0,
    /* firstLabel */ 0,
    /* links */ 0,
    /* mayBeTooHigh */ false,
    init(),
    tailwind,
    /* hasDefaultExport */ false,
    /* hasSkipped */ false,
    /* isAfterSkipped */ false,
    /* hasModuleSyntax */ false,
    /* hasSkippedExport */ false,
    /* isModuleWithoutModuleSyntax */ false,
  );
}

export function parserNewlineBefore(self: Pinned<Parser>): boolean {
  return (self.lx.at.traits & NEWLINE_BEFORE) !== 0;
}

export function parserHasEscape(self: Pinned<Parser>): boolean {
  return (self.lx.at.traits & LEXER_ESCAPE) !== 0;
}

export function parserNext(self: Pinned<Parser>): void {
  "use inline";
  self.lx.next(Gap.Open, Gap.Open);
}

/** Moves on from a token that's printed between these gaps. */
export function parserPass(self: Pinned<Parser>, before: Gap, after: Gap): void {
  "use inline";
  self.lx.next(before, after);
}

/** Moves on from a word that starts something. */
export function parserPassKeyword(self: Pinned<Parser>): void {
  parserPass(self, Gap.Open, Gap.Space);
}

export function parserPassPrefix(self: Pinned<Parser>): void {
  parserPass(self, Gap.Open, Gap.None);
}

export function parserPassInfix(self: Pinned<Parser>): void {
  parserPass(self, Gap.Space, Gap.Space);
}

export function parserEat(self: Pinned<Parser>, token: T): boolean {
  return parserEatBetween(self, Gap.Open, token, Gap.Open);
}

export function parserEatBetween(self: Pinned<Parser>, before: Gap, token: T, after: Gap): boolean {
  "use inline";
  const isIt = self.lx.at.token === token;
  if (isIt) parserPass(self, before, after);
  return isIt;
}

export function parserEatInfix(self: Pinned<Parser>, token: T): boolean {
  return parserEatBetween(self, Gap.Space, token, Gap.Space);
}

export function parserEatSuffix(self: Pinned<Parser>, token: T): boolean {
  return parserEatBetween(self, Gap.None, token, Gap.Open);
}

/** A `,` or `:` */
export function parserEatSeparator(self: Pinned<Parser>, token: T): boolean {
  return parserEatBetween(self, Gap.None, token, Gap.Space);
}

export function parserExpect(self: Pinned<Parser>, token: T): true | null {
  return parserEat(self, token) || null;
}

/** Whatever contains the previous token, and hasn't been added yet, may not be printed as it is. */
export function parserOdd(self: Pinned<Parser>): void {
  self.lx.at.prevOdd = self.lx.at.prevEnd;
}

export function parserOddIf(self: Pinned<Parser>, condition: boolean): void {
  "use inline";
  if (condition) parserOdd(self);
}

export function parserHas(self: Pinned<Parser>, ctx: u32): boolean {
  return (self.ctx & ctx) !== 0;
}

export function parserUnsure(self: Pinned<Parser>): void {
  self.isUnsure = true;
}

export function parserUnsureIf(self: Pinned<Parser>, condition: boolean): void {
  self.isUnsure ||= condition;
}

export function parserRequireTypescript(self: Pinned<Parser>): true | null {
  return require(self.language.isTypescript);
}

export function parserEnter(self: Pinned<Parser>): true | null {
  "use inline";
  self.depth = (self.depth + 1) >>> 0;
  if (self.depth < USUAL_DEPTH) return true;
  return parserEnterDeeper(self);
}

function parserEnterDeeper(self: Pinned<Parser>): true | null {
  "use cold";
  self.mayBeTooHigh = true;
  return require(self.depth <= MAX_DEPTH && isSafeToRecurse(self.stack));
}

/** For a loop that puts a node above the one before it. `count` is the number of times it has. */
export function parserAddLink(self: Pinned<Parser>, count: Ref<u32>): true | null {
  "use inline";
  count.value = (count.value + 1) >>> 0;
  if (count.value > 3) {
    self.links = (self.links + 1) >>> 0;
    self.mayBeTooHigh ||= self.links > MAX_CHAIN;
  }
  return require(count.value <= MAX_CHAIN);
}

export function parserIsTooHigh(self: Pinned<Parser>): boolean {
  "use cold";
  const depths = self.buffers.depths;
  depths.length = 0;
  depths.resize(self.tree.nodes.length, 0);
  const all = self.tree.nodes.all();
  for (let i = all.length - 1; i >= 1; i--) {
    const node = all[i];
    const at = node.parent;
    const depth = at < depths.length ? (depths.room[at] + 1) & 0xffff : 0;
    if (depth > MAX_HEIGHT) return true;
    depths.room[i] = depth;
  }
  return false;
}

export function parserLeave(self: Pinned<Parser>): void {
  self.depth = (self.depth - 1) >>> 0;
}

/** Calls `parse` in the context `ctx`. */
export function parserWith<R>(self: Pinned<Parser>, ctx: u32, parse: (a: Pinned<Parser>) => R | null): R | null {
  "use inline";
  const outer = self.ctx;
  self.ctx = ctx;
  const result = parse(self);
  self.ctx = outer;
  return result;
}

export function parserInBrackets(self: Pinned<Parser>, parse: (a: Pinned<Parser>) => u32 | null): u32 | null {
  if (parserEnter(self) === null) return null;
  const result = parserWith<u32>(self, (self.ctx & ~UNTIL_BRACKET) >>> 0, parse);
  if (result === null) return null;
  parserLeave(self);
  return result;
}

export function parserInBrackets_UnitFn(self: Pinned<Parser>, parse: (a: Pinned<Parser>) => true | null): true | null {
  if (parserEnter(self) === null) return null;
  if (parserWith<true>(self, (self.ctx & ~UNTIL_BRACKET) >>> 0, parse) === null) return null;
  parserLeave(self);
  return true;
}

export function parserSnapshot(self: Pinned<Parser>): Snapshot {
  "use inline";
  return new Snapshot(
    self.lx.at.copy(),
    self.lx.markupDepth,
    self.tree.nodes.length,
    self.tree.lists.length,
    self.buffers.stack.length,
    self.buffers.privateUses.length,
    self.ctx,
    self.depth,
    self.isUnsure,
    self.shorthandDefaults,
  );
}

export function parserRewind(self: Pinned<Parser>, to: Pinned<Snapshot>): void {
  self.budget = Math.max(self.budget - Math.max(self.lx.at.end - to.at.start, 0), 0);
  self.lx.goBack(to.at.copy());
  self.lx.markupDepth = to.markupDepth;
  self.tree.nodes.truncate(to.nodes);
  self.tree.lists.truncate(to.lists);
  self.buffers.stack.truncate(to.stack);
  self.buffers.privateUses.truncate(to.privateUses);
  self.ctx = to.ctx;
  self.depth = to.depth;
  self.isUnsure = to.isUnsure;
  self.shorthandDefaults = to.shorthandDefaults;
}

/** Calls `look`, which only reads tokens, and goes back. */
export function parserLookAhead<R>(self: Pinned<Parser>, look: (a: Pinned<Parser>) => R): R {
  "use inline";
  const at = pinned(self.lx.at.copy());
  const result = look(self);
  self.lx.at.become(at);
  return result;
}

export function parserPeek(self: Pinned<Parser>): [T, boolean] {
  "use inline";
  return self.lx.peek();
}

export function parserNode(self: Pinned<Parser>, id: u32): Node {
  return self.tree.node(id);
}

export function parserKind(self: Pinned<Parser>, id: u32): K {
  return self.tree.kind(id);
}

export function parserText(self: Pinned<Parser>, id: u32): Bytes {
  const node = parserNode(self, id);
  return parserSlice(self, [node.start, node.end]);
}

export function parserSlice(self: Pinned<Parser>, given: [u32, u32]): Bytes {
  "use inline";
  const [start, end] = given;
  return start <= end && end <= self.lx.src.length ? cut(self.lx.src, start, end) : NOTHING;
}

export function parserFlag(self: Pinned<Parser>, id: u32, flags: u32): void {
  "use inline";
  if (id !== NONE && id < self.tree.nodes.length) {
    self.tree.nodes.room[id] = self.tree.nodes.room[id].withFlags((self.tree.nodes.room[id].flags | flags) >>> 0);
  }
}

export function parserAdopt(self: Pinned<Parser>, child: u32, parent: u32): void {
  "use inline";
  if (child !== NONE && child < self.tree.nodes.length) self.tree.nodes.room[child] = self.tree.nodes.room[child].withParent(parent);
}

/** Adds the current token as a node and moves on. */
export function parserLeaf(self: Pinned<Parser>, kind: K): u32 {
  "use inline";
  const id = parserLeafWithoutNext(self, kind);
  parserNext(self);
  return id;
}

export function parserLeafWithoutNext(self: Pinned<Parser>, kind: K): u32 {
  const id = self.tree.nodes.length;
  self.tree.nodes.push(
    new Node(
      kind,
      /* op */ self.lx.at.token,
      /* len */ 0,
      /* flags */ (self.lx.at.traits & UNUSUAL) !== 0 ? ODD : 0,
      self.lx.at.start,
      self.lx.at.end,
      /* a */ NONE,
      /* b */ NONE,
      /* c */ NONE,
      /* d */ NONE,
      /* list */ 0,
      /* parent */ NONE,
    ),
  );
  return id;
}

/** Adds a node that ends with the previous token. */
export function parserAdd(self: Pinned<Parser>, kind: K, op: T, flags: u32, start: u32, given: [u32, u32, u32, u32]): u32 {
  const [a, b, c, d] = given;
  const id = self.tree.nodes.length;
  const at = self.lx.at;
  const flags2 =
    (flags | (at.prevLine > start ? MULTILINE : 0) | (at.prevComment > start ? COMMENT : 0) | (at.prevOdd > start ? ODD : 0)) >>> 0;
  self.tree.nodes.push(new Node(kind, op, /* len */ 0, flags2, start, at.prevEnd, a, b, c, d, /* list */ 0, /* parent */ NONE));
  for (const child of [a, b, c, d] as const) parserAdopt(self, child, id);
  return id;
}

export function parserAdd1(self: Pinned<Parser>, kind: K, start: u32, a: u32): u32 {
  "use inline";
  return parserAdd(self, kind, T.Unknown, 0, start, [a, NONE, NONE, NONE]);
}

export function parserAdd2(self: Pinned<Parser>, kind: K, start: u32, a: u32, b: u32): u32 {
  "use inline";
  return parserAdd(self, kind, T.Unknown, 0, start, [a, b, NONE, NONE]);
}

export function parserListBase(self: Pinned<Parser>): usize {
  return self.buffers.stack.length;
}

export function parserPush(self: Pinned<Parser>, id: u32): void {
  self.buffers.stack.push(id);
}

/** Makes everything pushed since `base` the list of `owner`. */
export function parserTakeList(self: Pinned<Parser>, owner: u32, base: usize): u32 | null {
  if (base > self.buffers.stack.length) return null;
  const items = subarray(self.buffers.stack.room, base, self.buffers.stack.length);
  if (items.length > 0xffff) return null;
  const len = items.length;
  const list = self.tree.lists.length;
  self.tree.lists.add(items);
  for (const item of items) {
    if (item >= self.tree.nodes.length) return null;
    self.tree.nodes.room[item] = self.tree.nodes.room[item].withParent(owner);
  }
  self.buffers.stack.truncate(base);
  if (owner >= self.tree.nodes.length) return null;
  self.tree.nodes.room[owner] = self.tree.nodes.room[owner].withList(list);
  self.tree.nodes.room[owner] = self.tree.nodes.room[owner].withLen(len);
  return owner;
}

export function parserAddList(self: Pinned<Parser>, kind: K, flags: u32, start: u32, base: usize): u32 | null {
  "use inline";
  const id = parserAdd(self, kind, T.Unknown, flags, start, [NONE, NONE, NONE, NONE]);
  return parserTakeList(self, id, base);
}

/** Parses `item`s separated by commas, and the `close` after them. Returns the flags of the list. */
export function parserCommaList(self: Pinned<Parser>, close: T, parser: (a: Pinned<Parser>) => u32 | null): u32 | null {
  if (parserEatSuffix(self, close)) return 0;
  for (;;) {
    const id = parser(self);
    if (id === null) return null;
    parserPush(self, id);
    if (!parserEatSeparator(self, T.Comma)) {
      const before = close === T.CloseBrace ? self.style.insideBraces : Gap.None;
      return parserEatBetween(self, before, close, Gap.Open) ? 0 : null;
    }
    if (parserEat(self, close)) {
      parserOdd(self);
      return TRAILING_COMMA;
    }
  }
}

export function parserPassOpenBrace(self: Pinned<Parser>): void {
  parserPass(self, Gap.Open, self.style.insideBraces);
}

export function parserSemicolon(self: Pinned<Parser>): true | null {
  const hasSemicolon = parserEatSuffix(self, T.Semicolon);
  parserOddIf(self, hasSemicolon !== self.style.hasSemicolons);
  return require(hasSemicolon || self.lx.at.token === T.CloseBrace || self.lx.at.token === T.Eof || parserNewlineBefore(self));
}

/** A name that's being declared. */
export function parserBindingName(self: Pinned<Parser>): u32 | null {
  "use inline";
  const token = self.lx.at.token;
  if (require(tIsIdentifier(token) && token !== T.Eval) === null) return null;
  return parserLeaf(self, K.Ident);
}

export function parserWord(self: Pinned<Parser>): u32 | null {
  "use inline";
  if (require(tIsWord(self.lx.at.token)) === null) return null;
  return parserLeaf(self, K.Ident);
}

export function parserString(self: Pinned<Parser>): u32 | null {
  if (require(self.lx.at.token === T.Str) === null) return null;
  const hasEscape = parserHasEscape(self);
  const at = self.lx.at.start;
  const quote = at < self.lx.src.length ? self.lx.src[at] : null;
  const id = parserLeaf(self, K.Str);
  if (hasEscape || quote !== self.style.quote) {
    parserFlag(self, id, hasEscape ? TREE_ESCAPE : 0);
    parserOddIf(self, !hasPreferredQuotes(parserText(self, id), self.style.quote));
  }
  return id;
}

/** True if leaving out a statement may change how another one is parsed, or hide an error. */
export function parserAreStatementsLinked(self: Pinned<Parser>): boolean {
  "use inline";
  return self.isModuleWithoutModuleSyntax || (self.hasSkippedExport && (self.hasDefaultExport || self.buffers.exports.length !== 0));
}

/** True if two exports may have the same name. */
export function parserHasDuplicateExports(self: Pinned<Parser>): boolean {
  const names = pinned(self.buffers.exports.taken());
  sortSliceBy<[u32, u32]>(names.all(), (a, b) => orderOfBytes(parserSlice(self, a), parserSlice(self, b)));
  const count = Math.max(names.length + 1 - 2, 0);
  const hasDuplicates = anyFrom(0, count, i => {
    const to = i + 2;
    return isSame(parserSlice(self, names.room[i]), parserSlice(self, names.room[i + 1]));
  });
  self.buffers.exports.become(names);
  return hasDuplicates;
}
