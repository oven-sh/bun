"use on demand";
import { areSameUnits } from "../../rust/alike.ts";
import { Buf, indexOfChar, listed, zeros } from "../../rust/buf.ts";
import { type Bytes, cut, isSame, startsWith, storeWtf8 } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, orNull, unreachable } from "../../rust/core.ts";
import { fromU32 } from "../../rust/integers.ts";
import { allFrom, positionFrom } from "../../rust/lists.ts";
import { Ptr, givenUp, serialIn } from "../../rust/pointers.ts";
import { Vec, mappedList, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, bitsOf, floatOf, int, latin1, letters, u64 } from "dough";
import { EArray, type ENumber, EObject, EString, Null, newNumber, ownKeyPropertyFlags } from "../ast/e.ts";
import { DataKind, Expr, booleanIntoDataStore, numberIntoDataStore } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import { LOC_EMPTY, type Loc, type Log, PROPERTY_NONE, type Source } from "../ast/index.ts";
import { storeRefAsPtr, storeStrEq_267 } from "../ast/nodes.ts";
import { MetadataKind } from "../ast/ts.ts";
import { astAllocVec } from "../bun-alloc/index.ts";
import { ThrownParseIntError, hexDigitValueU32, parseUnsigned } from "../bun-core/fmt.ts";
import { SetForScope, yamlParseInc } from "../bun-core/global.ts";
import { encodeSurrogatePair, narrowAsciiU16, u16GetSupplementary, u16IsLead, u16IsTrail } from "../bun-core/index.ts";
import { isHexCodePoint } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { StringHashMap } from "../collections/array-hash-map.ts";
import { vecInitCapacity, vecSlice } from "../collections/vec-ext.ts";
import {
  type AutoHashContext,
  HashMap,
  OfAutoHashContext22,
  OfAutoHashContext26,
  autoHashContextCtxEql_U64,
  autoHashContextCtxHash_U64,
} from "../collections/zig-hash-map.ts";
import { behaviorEq, u64TryFromWide, vecAtomAtomDefault } from "../common/answers.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { ThrownInvalidCharacter, ThrownParsersYamlParseErrorAndUsize, ThrownSourceTooLarge } from "../common/records.ts";
import { BYTES_226_128_168, BYTES_226_128_169 } from "../common/tables.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import type { ThrownSyntaxErrorSyntaxError } from "../format/syntax-error.ts";
import type { Tree } from "../format/yaml/ast.ts";
import { allocSliceCopy2 } from "../model/alloc/mimalloc-arena.ts";
import { initUtf16, slice16 } from "../model/ast/e.ts";
import { append } from "../model/ast/expr/data.ts";
import { fmtParseDouble } from "../model/core/fmt.ts";
import { init, remaining } from "../model/core/util.ts";
import { ErrorKind, type ParsersErrorError } from "./error.ts";

const SCAN_DOUBLE_QUOTED_SCALAR_TABLE: Bytes = listed([194, 133]);
const SCAN_DOUBLE_QUOTED_SCALAR_TABLE_2: Bytes = listed([194, 160]);

class ToBlockIndentOfParser extends Ptr<usize | null> {
  constructor(private readonly it: Pinned<Parser>) {
    super();
  }

  get(): usize | null {
    return this.it.blockIndent;
  }

  set(x: usize | null): void {
    this.it.blockIndent = x;
  }
}

class ToContextOfParser extends Ptr<Context> {
  constructor(private readonly it: Pinned<Parser>) {
    super();
  }

  get(): Context {
    return this.it.context;
  }

  set(x: Context): void {
    this.it.context = x;
  }
}

function cloneNodeScalar(nodeScalar: NodeScalar): NodeScalar {
  switch (nodeScalar.kind) {
    case NodeScalarKind.Null:
      return { kind: NodeScalarKind.Null };
    case NodeScalarKind.Boolean:
      return { kind: NodeScalarKind.Boolean, value: nodeScalar.value };
    case NodeScalarKind.Number:
      return { kind: NodeScalarKind.Number, value: nodeScalar.value };
    case NodeScalarKind.String:
      return { kind: NodeScalarKind.String, value: cloneYamlString(nodeScalar.value) };
  }
}

function cloneYamlString(yamlString: YamlString): YamlString {
  switch (yamlString.kind) {
    case YamlStringKind.Range:
      return { kind: YamlStringKind.Range, value: yamlString.value };
    case YamlStringKind.List:
      return { kind: YamlStringKind.List, value: pinned(yamlString.value.clone()) };
  }
}

function cloneTokenData(tokenData: TokenData): TokenData {
  switch (tokenData.kind) {
    case TokenDataKind.Eof:
      return { kind: TokenDataKind.Eof };
    case TokenDataKind.SequenceEntry:
      return { kind: TokenDataKind.SequenceEntry };
    case TokenDataKind.MappingKey:
      return { kind: TokenDataKind.MappingKey };
    case TokenDataKind.MappingValue:
      return { kind: TokenDataKind.MappingValue };
    case TokenDataKind.CollectEntry:
      return { kind: TokenDataKind.CollectEntry };
    case TokenDataKind.SequenceStart:
      return { kind: TokenDataKind.SequenceStart };
    case TokenDataKind.SequenceEnd:
      return { kind: TokenDataKind.SequenceEnd };
    case TokenDataKind.MappingStart:
      return { kind: TokenDataKind.MappingStart };
    case TokenDataKind.MappingEnd:
      return { kind: TokenDataKind.MappingEnd };
    case TokenDataKind.Anchor:
      return { kind: TokenDataKind.Anchor, value: tokenData.value };
    case TokenDataKind.Alias:
      return { kind: TokenDataKind.Alias, value: tokenData.value };
    case TokenDataKind.Tag:
      return { kind: TokenDataKind.Tag, value: tokenData.value };
    case TokenDataKind.Directive:
      return { kind: TokenDataKind.Directive };
    case TokenDataKind.Reserved:
      return { kind: TokenDataKind.Reserved };
    case TokenDataKind.DocumentStart:
      return { kind: TokenDataKind.DocumentStart };
    case TokenDataKind.DocumentEnd:
      return { kind: TokenDataKind.DocumentEnd };
    case TokenDataKind.Scalar:
      return { kind: TokenDataKind.Scalar, value: tokenData.value.clone() };
  }
}

/**
 * Whether an alias may refer to an anchored collection that encloses it
 * (`&a [*a]`, `&a { key: *a }`, ...).
 */
export const enum CyclicAliases {
  /**
   * The returned `Expr` graph may contain cycles: an `E.Array`/`E.Object`
   * reachable from its own items/properties. Only for consumers that walk
   * it with pointer-identity tracking (`Bun.YAML.parse`).
   */
  Allow,
  /**
   * Cyclic aliases are a syntax error, so the returned `Expr` is acyclic
   * (aliases still share nodes, so it is a DAG rather than a tree).
   */
  Reject,
}

export function yamlParse(source: Pinned<Source>, log: Log, cyclicAliases: CyclicAliases): Expr {
  yamlParseInc();
  try {
    source.checkParseableLen(log, "YAML document");
  } catch (e) {
    if (!(e instanceof ThrownSourceTooLarge)) throw e;
    throw new ThrownYamlParseError(yamlParseErrorFrom());
  }
  const parser = pinned(Parser.init(source.getContents(), cyclicAliases));
  const s = parser.parse();
  if (s instanceof ThrownParsersYamlParseError) {
    const err = parseResultErrorFromParseError(s.error, parser);
    parseResultErrorAddToLog(err, source, log);
    throw new ThrownYamlParseError(YamlParseError.SyntaxError);
  }
  const x = s.docs.length;
  if (x === 0) return Expr.init(new Null(), LOC_EMPTY, ownIntoDataStore);
  if (x === 1) return s.docs.room[0].root;
  // multi-document yaml streams are converted into arrays
  const items = pinned(vecInitCapacity<Expr>(s.docs.length));
  for (const doc of s.docs.all()) items.push(doc.root);
  return Expr.init(
    new EArray(
      items.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBracketLoc */ LOC_EMPTY,
    ),
    LOC_EMPTY,
    ownIntoDataStore,
  );
}

/** A token of a stream, as a range of its text. What is between two tokens is white space. */
export class SourceToken implements Value {
  constructor(
    readonly kind: SourceTokenKind,
    readonly start: u32,
    readonly end: u32,
  ) {}

  equals(sourceToken: SourceToken): boolean {
    return this.kind === sourceToken.kind && this.start === sourceToken.start && this.end === sourceToken.end;
  }
}

export const enum SourceTokenKind {
  Comment,
  /** The `%` of a directive. */
  Directive,
  DocumentStart,
  DocumentEnd,
  SequenceEntry,
  MappingKey,
  MappingValue,
  CollectEntry,
  SequenceStart,
  SequenceEnd,
  MappingStart,
  MappingEnd,
  Anchor,
  Alias,
  Tag,
  /** With its quotes. Of a block scalar: from its `|` or `>` to where the next token can start. */
  Scalar,
}

/**
 * For who wants a stream as it is written: calls `read` with its documents and its tokens, comments among them, in
 * the order of the text. The syntax is what `YAML.parse` takes. What it means is not looked at: a scalar is
 * `true`, an alias is `false` and need not resolve, a node that is not written is `null`, a tag changes nothing, `<<`
 * is a key like another, an escape can be half of a surrogate pair. `Err`: what is wrong, and at which byte.
 */
export function yamlParseAsWritten(
  text: Bytes,
  read: (a: Lasting<Expr[]>, b: Lasting<SourceToken[]>) => Tree | ThrownSyntaxErrorSyntaxError,
): Tree | ThrownSyntaxErrorSyntaxError | ThrownParsersYamlParseErrorAndUsize {
  const parser = pinned(Parser.init(text, CyclicAliases.Reject));
  parser.written = new Vec<SourceToken>();
  const stream = parser.parse();
  if (!(stream instanceof ThrownParsersYamlParseError)) {
    const documents = mappedList<Document, Expr>(stream.docs.all(), item => item.root);
    const written: Pinned<Vec<SourceToken>> | null = parser.written;
    return read(documents.all(), written !== null ? written.all() : []);
  }
  const error = stream.error;
  return new ThrownParsersYamlParseErrorAndUsize([
    error,
    error === ParseError.UnexpectedCharacter ||
    error === ParseError.UnresolvedTagHandle ||
    error === ParseError.UnexpectedDocumentStart ||
    error === ParseError.UnexpectedDocumentEnd
      ? parser.pos
      : parser.token.start,
  ]);
}

export const enum YamlParseError {
  OutOfMemory,
  SyntaxError,
  StackOverflow,
}

function yamlParseErrorFrom(): YamlParseError {
  return YamlParseError.SyntaxError;
}

export function errorFrom(e: YamlParseError): ParsersErrorError {
  "use inline";
  switch (e) {
    case YamlParseError.OutOfMemory:
      return { kind: ErrorKind.Alloc };
    case YamlParseError.SyntaxError:
      return { kind: ErrorKind.SyntaxError };
    default:
      return { kind: ErrorKind.StackOverflow };
  }
}

const enum Context {
  BlockOut,
  BlockIn,
  FlowIn,
  FlowKey,
}

const enum Chomp {
  /**
   * '-'
   * remove all trailing newlines
   */
  Strip,
  /**
   * ''
   * exclude the last trailing newline (default)
   */
  Clip,
  /**
   * '+'
   * include all trailing newlines
   */
  Keep,
}

const CHOMP_DEFAULT: Chomp = Chomp.Clip;

type Indent = usize;

const INDENT_NONE: Indent = 0;

function indentFrom(indent: usize): Indent {
  return indent;
}

function indentInc(self: Indent, n: usize): Indent {
  "use inline";
  self += n;
  return self;
}

function indentAdd(self: Indent, n: usize): Indent {
  return self + n;
}

function indentIsLessThan(self: Indent, other: Indent): boolean {
  return self < other;
}

function indentIsLessThanOrEqual(self: Indent, other: Indent): boolean {
  return self <= other;
}

function indentCmp(self: Indent, r: Indent): int {
  "use inline";
  if (self > r) return 1;
  if (self < r) return -1;
  return 0;
}

const enum IndentIndicator {
  /** trim leading indentation (spaces) (default) */
  Auto,
  N1,
  N2,
  N3,
  N4,
  N5,
  N6,
  N7,
  N8,
  N9,
}

const INDENT_INDICATOR_DEFAULT: IndentIndicator = IndentIndicator.Auto;

function indentIndicatorFromRaw(n: u8): IndentIndicator {
  // The only caller (`read_indentation_indicator`) passes `digit - b'0'`
  // after a `b'1'..=b'9'` guard, so this arm is unreachable.
  switch (n) {
    case 0:
      return IndentIndicator.Auto;
    case 1:
      return IndentIndicator.N1;
    case 2:
      return IndentIndicator.N2;
    case 3:
      return IndentIndicator.N3;
    case 4:
      return IndentIndicator.N4;
    case 5:
      return IndentIndicator.N5;
    case 6:
      return IndentIndicator.N6;
    case 7:
      return IndentIndicator.N7;
    case 8:
      return IndentIndicator.N8;
    case 9:
      return IndentIndicator.N9;
    default:
      unreachable();
  }
}

type Pos = usize;

const POS_ZERO: Pos = 0;

function posFrom(pos: usize): Pos {
  return pos;
}

function posLoc(self: Pos): Loc {
  return self;
}

function posAdd(self: Pos, n: usize): Pos {
  return self + n;
}

function posSub(self: Pos, n: usize): Pos {
  return self - n;
}

function posIsLessThan(self: Pos, other: usize): boolean {
  return self < other;
}

type Line = usize;

function lineFrom(line: usize): Line {
  return line;
}

function lineInc(self: Line, n: usize): Line {
  "use inline";
  self += n;
  return self;
}

const enum EncodingKind {
  Latin1,
  Utf8,
  Utf16,
}

/**
 * Stack buffer for an ASCII literal widened to `Enc::Unit`. Rust cannot do
 * const transcoding behind a trait method, so the literal is widened at the
 * call site into this inline buffer instead.
 * All call sites in this file pass ≤4-byte ASCII; the
 * cap of 8 leaves headroom for new literals.
 */
class EncLit implements Value {
  constructor(
    readonly buf: Inline<Bytes, 8>,
    readonly len: u8,
  ) {}

  asSlice(this: Pinned<EncLit>): Bytes {
    return cut(this.buf, 0, this.len);
  }

  asRef(this: Pinned<EncLit>): Bytes {
    return this.asSlice();
  }
}

/** Widen a unit to u32 for switching. */
function wide(u: u8): u32 {
  return u;
}

/**
 * Reinterpret `&[Unit]` as `&[u16]`. Identity for `Utf16`; the `u8`
 * encodings keep this default `unreachable!()` because every call site is
 * gated on `Enc::KIND == EncodingKind::Utf16` (same pattern as
 * `unitFromU16`). Feeds `narrowAsciiU16`.
 */
function asU16Slice(s: Bytes): Lasting<u16[]> {
  unreachable();
}

function byteLiteral(s: Bytes): Pinned<EncLit> {
  "use inline";
  const buf = zeros(8);
  buf.set(s);
  return new EncLit(buf.slice(), s.length & 255);
}

class Utf8 implements Value {
  static ch(self: u8): u8 {
    return self;
  }

  static keyBytes(self: Bytes): Bytes {
    return self;
  }

  static get KIND(): EncodingKind {
    return UTF8_KIND;
  }

  static get NUL(): 0 {
    return 0;
  }

  static literal(s: Bytes): Pinned<EncLit> {
    "use inline";
    return byteLiteral(s);
  }

  static unitFromU16(u: u16): u8 {
    unreachable();
  }

  static bomLen(input: Bytes): usize {
    "use inline";
    if (input.length >= 3 && input[0] === 239 && input[1] === 187 && input[2] === 191) return 3;
    return 0;
  }
}

const UTF8_KIND: EncodingKind = EncodingKind.Utf8;

function isNsDecDigit(c: u8): boolean {
  switch (wide(c)) {
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
      return true;
    default:
      return false;
  }
}

function isNsHexDigit(c: u8): boolean {
  "use inline";
  // YAML 1.2 production [36] ns-hex-digit — keep spec name, delegate to canonical.
  return isHexCodePoint(wide(c));
}

function isNsWordChar(c: u8): boolean {
  switch (wide(c)) {
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71:
    case 72:
    case 73:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79:
    case 80:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
    case 97:
    case 98:
    case 99:
    case 100:
    case 101:
    case 102:
    case 103:
    case 104:
    case 105:
    case 106:
    case 107:
    case 108:
    case 109:
    case 110:
    case 111:
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
    case 45:
      return true;
    default:
      return false;
  }
}

function isNsChar(c: u8): boolean {
  const cw = wide(c);
  switch (Utf8.KIND) {
    case EncodingKind.Utf8:
      switch (cw) {
        case 32:
        case 9:
        case 10:
        case 13:
          return false;
      }
      if (cw >= 33 && cw <= 126) return true;
      if (cw >= 128 && cw <= 255) return true;
      return false;
    case EncodingKind.Utf16:
      switch (cw) {
        case 32:
        case 9:
        case 10:
        case 13:
          return false;
      }
      if (cw >= 33 && cw <= 126) return true;
      switch (cw) {
        case 133:
          // TODO: exclude BOM
          // TODO: exclude BOM
          // TODO: !!!!
          return true;
      }
      if (cw >= 160 && cw <= 55295) return true;
      if (cw >= 57344 && cw <= 65533) return true;
      // TODO: include 0x85, [0xa0 - 0xd7ff], [0xe000 - 0xfffd], [0x010000 - 0x10ffff]
      // TODO: include [0x010000 - 0x10ffff]
      return false;
    default:
      if (cw === 32 || cw === 9) return false;
      if (cw === 10 || cw === 13) return false;
      return true;
  }
}

/** null if false, length if true */
function isNsTagChar(cs: Bytes): u8 | null {
  if (cs.length === 0) return null;
  const c = wide(cs[0]);
  switch (c) {
    case 35:
    case 59:
    case 47:
    case 63:
    case 58:
    case 64:
    case 38:
    case 61:
    case 43:
    case 36:
    case 95:
    case 46:
    case 126:
    case 42:
    case 39:
    case 40:
    case 41:
      // '#' ';' '/' '?' ':' '@' '&' '=' '+' '$' '_' '.' '~' '*' '\'' '(' ')'
      return 1;
    case 33:
    case 44:
    case 91:
    case 93:
    case 123:
    case 125:
      // '!' ',' '[' ']' '{' '}'
      return null;
    default:
      if (c === 37 && cs.length > 2 && isNsHexDigit(cs[1]) && isNsHexDigit(cs[2])) return 3;
      if (isNsWordChar(cs[0])) return 1;
      return null;
  }
}

function isBChar(c: u8): boolean {
  "use inline";
  const cw = wide(c);
  return cw === 10 || cw === 13;
}

function isSWhite(c: u8): boolean {
  "use inline";
  const cw = wide(c);
  return cw === 32 || cw === 9;
}

function isCFlowIndicator(c: u8): boolean {
  "use inline";
  switch (wide(c)) {
    case 44:
    case 91:
    case 93:
    case 123:
    case 125:
      return true;
    default:
      return false;
  }
}

function isNsUriChar(cs: Bytes): boolean {
  if (cs.length === 0) return false;
  const c = wide(cs[0]);
  switch (c) {
    case 35:
    case 59:
    case 47:
    case 63:
    case 58:
    case 64:
    case 38:
    case 61:
    case 43:
    case 36:
    case 44:
    case 95:
    case 46:
    case 33:
    case 126:
    case 42:
    case 39:
    case 40:
    case 41:
    case 91:
    case 93:
      // '#' ';' '/' '?' ':' '@' '&' '=' '+' '$' ',' '_' '.' '!' '~' '*' '\'' '(' ')' '[' ']'
      return true;
    default:
      if (c === 37 && cs.length > 2 && isNsHexDigit(cs[1]) && isNsHexDigit(cs[2])) return true;
      return isNsWordChar(cs[0]);
  }
}

function isNsAnchorChar(c: u8): boolean {
  "use inline";
  // TODO: inline isCFlowIndicator
  return isNsChar(c) && !isCFlowIndicator(c);
}

export const enum ParseError {
  OutOfMemory,
  UnexpectedToken,
  UnexpectedEof,
  InvalidDirective,
  UnexpectedCharacter,
  TabIndentation,
  UnresolvedTagHandle,
  UnresolvedAlias,
  MultilineImplicitKey,
  MultipleAnchors,
  MultipleTags,
  UnexpectedDocumentStart,
  UnexpectedDocumentEnd,
  MultipleYamlDirectives,
  StackOverflow,
  ExcessiveAliasing,
  CyclicAlias,
  CyclicMerge,
}

class StringRange implements Value {
  constructor(
    readonly off: Pos,
    readonly end: Pos,
  ) {}

  withOff(value: Pos): StringRange {
    "use inline";
    return new StringRange(value, this.end);
  }

  withEnd(value: Pos): StringRange {
    "use inline";
    return new StringRange(this.off, value);
  }

  isEmpty(): boolean {
    return this.off === this.end;
  }

  len(): usize {
    return this.end - this.off;
  }

  slice(input: Bytes): Bytes {
    return cut(input, this.off, this.end);
  }
}

type StringRangeStart = usize;

function stringRangeStartEnd(self: StringRangeStart, end: Pos): StringRange {
  return new StringRange(self, end);
}

const enum YamlStringKind {
  Range,
  List,
}
type YamlString =
  | { readonly kind: YamlStringKind.Range; readonly value: StringRange }
  | { readonly kind: YamlStringKind.List; readonly value: Pinned<Buf> };

function yamlStringLen(self: YamlString): usize {
  "use inline";
  if (self.kind === YamlStringKind.Range) return self.value.len();
  return self.value.length;
}

class StringBuilder implements Value {
  constructor(
    readonly input: Bytes,
    readonly whitespaceBuf: Inline<Pinned<Vec<Whitespace>>>,
    public str: YamlString,
  ) {}

  moved(): StringBuilder {
    return new StringBuilder(this.input, this.whitespaceBuf.moved(), this.str);
  }

  appendSource(this: Pinned<StringBuilder>, unit: u8, pos: Pos): void {
    this.drainWhitespace();
    if (!behaviorEq(this.input[pos], unit)) unreachable();
    const str = this.str;
    if (str.kind === YamlStringKind.Range) {
      let range = str.value;
      if (range.isEmpty()) {
        range = range.withOff(pos);
        this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
        range = range.withEnd(pos);
        this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
      }
      range = range.withEnd(posAdd(pos, 1));
      this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
    } else {
      str.value.push(unit);
    }
  }

  /** Appends the source from the unit `appendSource` just took, exclusive, up to `end`. */
  extendSource(this: Pinned<StringBuilder>, off: Pos, end: Pos): void {
    const str = this.str;
    if (str.kind === YamlStringKind.Range) {
      let range = str.value;
      range = range.withEnd(end);
      this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
      return;
    }
    str.value.add(cut(this.input, off, end));
  }

  drainWhitespace(this: Pinned<StringBuilder>): void {
    if (this.whitespaceBuf.length === 0) return;
    const buf = pinned(this.whitespaceBuf.taken());
    const input = this.input;
    for (const ws of buf.all()) {
      if (ws.kind === WhitespaceKind.Source) {
        const { pos, unit } = ws;
        if (!behaviorEq(input[pos], unit)) unreachable();
        const str = this.str;
        if (str.kind === YamlStringKind.Range) {
          let range = str.value;
          if (range.isEmpty()) {
            range = range.withOff(pos);
            this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
            range = range.withEnd(pos);
            this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
          }
          range = range.withEnd(posAdd(pos, 1));
          this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
        } else {
          str.value.push(unit);
        }
      } else {
        const unit = ws.value;
        const str = this.str;
        if (str.kind === YamlStringKind.Range) {
          const range = str.value;
          const list = pinned(new Buf(range.len() + 1));
          list.add(range.slice(input));
          list.push(unit);
          this.str = { kind: YamlStringKind.List, value: list } as YamlString;
        } else {
          str.value.push(unit);
        }
      }
    }
    buf.length = 0;
    this.whitespaceBuf.become(buf);
  }

  /** Discards pending (not yet drained) whitespace. */
  clearWhitespace(this: Pinned<StringBuilder>): void {
    this.whitespaceBuf.length = 0;
  }

  appendSourceWhitespace(this: Pinned<StringBuilder>, unit: u8, pos: Pos): void {
    this.whitespaceBuf.push({ kind: WhitespaceKind.Source, pos, unit });
  }

  appendWhitespace(this: Pinned<StringBuilder>, unit: u8): void {
    this.whitespaceBuf.push({ kind: WhitespaceKind.New, value: unit });
  }

  appendWhitespaceNTimes(this: Pinned<StringBuilder>, unit: u8, n: usize): void {
    "use inline";
    for (let i = 0; i < n; i++) this.whitespaceBuf.push({ kind: WhitespaceKind.New, value: unit });
  }

  appendExpectedSourceSlice(this: Pinned<StringBuilder>, off: Pos, end: Pos, expected: Bytes): void {
    this.drainWhitespace();
    const input = this.input;
    if (!isSame(cut(input, off, end), expected)) unreachable();
    const str = this.str;
    if (str.kind === YamlStringKind.Range) {
      let range = str.value;
      if (range.isEmpty()) {
        range = range.withOff(off);
        this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
        range = range.withEnd(off);
        this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
      }
      range = range.withEnd(end);
      this.str = { kind: YamlStringKind.Range, value: range } as YamlString;
    } else {
      str.value.add(cut(input, off, end));
    }
  }

  len(this: Pinned<StringBuilder>): usize {
    "use inline";
    return yamlStringLen(this.str);
  }

  /** Returns the built string and hands the whitespace buffer back to the parser. */
  done(this: Pinned<StringBuilder>, parser: Pinned<Parser>): YamlString {
    "use inline";
    this.whitespaceBuf.length = 0;
    const x = pinned(this.whitespaceBuf.taken());
    parser.whitespaceBuf.become(x);
    return this.str;
  }
}

const enum FirstChar {
  Positive,
  Negative,
  Dot,
  Other,
}

class ScalarResolverCtx implements Value {
  constructor(
    readonly strBuilder: Inline<Pinned<StringBuilder>>,
    public resolved: boolean,
    public scalar: NodeScalar | null,
    readonly tag: NodeTag,
    public resolvedScalarLen: usize,
    readonly start: Pos,
    public line: Line,
    public lineIndent: Indent,
    public multiline: boolean,
  ) {}

  done(this: Pinned<ScalarResolverCtx>, parser: Pinned<Parser>): Token {
    const { multiline, start, lineIndent, line, resolvedScalarLen, scalar: scalarOpt } = this;
    const scalarStr = this.strBuilder.moved().done(parser);
    let scalar: TokenScalar;
    // the first characters resolved to something
    // but there were more characters afterwards
    if (scalarOpt !== null && yamlStringLen(scalarStr) === resolvedScalarLen) {
      scalar = new TokenScalar(scalarOpt, { kind: ScalarStyleKind.Plain, multiline });
    } else {
      scalar = new TokenScalar({ kind: NodeScalarKind.String, value: scalarStr }, { kind: ScalarStyleKind.Plain, multiline });
    }
    return Token.scalar(new ScalarInit(start, lineIndent, line, /* resolved */ scalar));
  }

  checkAppend(this: Pinned<ScalarResolverCtx>, parser: Pinned<Parser>): void {
    if (this.strBuilder.len() === 0) {
      this.lineIndent = parser.lineIndent;
      this.line = parser.line;
      return;
    }
    if (this.line !== parser.line) this.multiline = true;
  }

  appendSource(this: Pinned<ScalarResolverCtx>, parser: Pinned<Parser>, unit: u8, pos: Pos): void {
    "use inline";
    this.checkAppend(parser);
    this.strBuilder.appendSource(unit, pos);
  }

  appendSourceWhitespace(this: Pinned<ScalarResolverCtx>, unit: u8, pos: Pos): void {
    this.strBuilder.appendSourceWhitespace(unit, pos);
  }

  appendUnknownSourceSlice(this: Pinned<ScalarResolverCtx>, parser: Pinned<Parser>, off: Pos, end: Pos): void {
    for (let pos = off; pos < end; pos++) {
      const pos2 = posFrom(pos);
      const unit = parser.input[pos2];
      const unitWide = wide(unit);
      if (unitWide === 32 || unitWide === 9 || unitWide === 13 || unitWide === 10) {
        this.strBuilder.appendSourceWhitespace(unit, pos2);
      } else {
        this.checkAppend(parser);
        this.strBuilder.appendSource(unit, pos2);
      }
    }
  }

  appendWhitespace(this: Pinned<ScalarResolverCtx>, unit: u8): void {
    this.strBuilder.appendWhitespace(unit);
  }

  appendWhitespaceNTimes(this: Pinned<ScalarResolverCtx>, unit: u8, n: usize): void {
    "use inline";
    if (n === 0) return;
    this.strBuilder.appendWhitespaceNTimes(unit, n);
  }

  resolve(this: Pinned<ScalarResolverCtx>, scalar: NodeScalar, off: Pos, text: Pinned<EncLit>): void {
    const text2 = text.asRef();
    this.strBuilder.appendExpectedSourceSlice(off, posAdd(off, text2.length), text2);
    this.resolved = true;
    // always becomes string
    // also always becomes a string
    switch (this.tag.kind) {
      case NodeTagKind.None:
        this.resolvedScalarLen = this.strBuilder.len();
        this.scalar = scalar;
        break;
      case NodeTagKind.NonSpecific:
        break;
      case NodeTagKind.Bool:
        // always becomes string
        if (scalar.kind === NodeScalarKind.Boolean) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar as NodeScalar | null;
        }
        break;
      case NodeTagKind.Int:
        if (scalar.kind === NodeScalarKind.Number) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar as NodeScalar | null;
        }
        break;
      case NodeTagKind.Float:
        if (scalar.kind === NodeScalarKind.Number) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar as NodeScalar | null;
        }
        break;
      case NodeTagKind.Null:
        if (scalar.kind === NodeScalarKind.Null) {
          this.resolvedScalarLen = this.strBuilder.len();
          this.scalar = scalar as NodeScalar | null;
        }
        break;
      case NodeTagKind.Str:
      case NodeTagKind.Verbatim:
      case NodeTagKind.Unknown:
        break;
    }
  }

  tryResolveNumber(this: Pinned<ScalarResolverCtx>, parser: Pinned<Parser>, firstChar: FirstChar): void {
    const nan = floatOf(0x7ff8000000000000n);
    const inf = floatOf(0x7ff0000000000000n);
    switch (firstChar) {
      case FirstChar.Dot:
        switch (wide(parser.next())) {
          case 110: {
            const nStart = parser.pos;
            parser.inc(1);
            if (parser.remainStartsWith(Utf8.literal(letters("an")))) {
              this.resolve({ kind: NodeScalarKind.Number, value: nan }, nStart, Utf8.literal(letters("nan")));
              parser.inc(2);
              return;
            }
            this.appendSource(parser, 110, nStart);
            return;
          }
          case 78: {
            const nStart = parser.pos;
            parser.inc(1);
            if (parser.remainStartsWith(Utf8.literal(letters("aN")))) {
              this.resolve({ kind: NodeScalarKind.Number, value: nan }, nStart, Utf8.literal(letters("NaN")));
              parser.inc(2);
              return;
            }
            if (parser.remainStartsWith(Utf8.literal(letters("AN")))) {
              this.resolve({ kind: NodeScalarKind.Number, value: nan }, nStart, Utf8.literal(letters("NAN")));
              parser.inc(2);
              return;
            }
            this.appendSource(parser, 78, nStart);
            return;
          }
          case 105: {
            const iStart = parser.pos;
            parser.inc(1);
            if (parser.remainStartsWith(Utf8.literal(letters("nf")))) {
              this.resolve({ kind: NodeScalarKind.Number, value: inf }, iStart, Utf8.literal(letters("inf")));
              parser.inc(2);
              return;
            }
            this.appendSource(parser, 105, iStart);
            return;
          }
          case 73: {
            const iStart = parser.pos;
            parser.inc(1);
            if (parser.remainStartsWith(Utf8.literal(letters("nf")))) {
              this.resolve({ kind: NodeScalarKind.Number, value: inf }, iStart, Utf8.literal(letters("Inf")));
              parser.inc(2);
              return;
            }
            if (parser.remainStartsWith(Utf8.literal(letters("NF")))) {
              this.resolve({ kind: NodeScalarKind.Number, value: inf }, iStart, Utf8.literal(letters("INF")));
              parser.inc(2);
              return;
            }
            this.appendSource(parser, 73, iStart);
            return;
          }
        }
        break;
      case FirstChar.Negative:
      case FirstChar.Positive:
        if (wide(parser.next()) === 46 && (wide(parser.peek(1)) === 105 || wide(parser.peek(1)) === 73)) {
          this.appendSource(parser, 46, parser.pos);
          parser.inc(1);
          const wide2 = wide(parser.next());
          if (wide2 === 105) {
            const iStart = parser.pos;
            parser.inc(1);
            if (parser.remainStartsWith(Utf8.literal(letters("nf")))) {
              this.resolve(
                { kind: NodeScalarKind.Number, value: (firstChar as FirstChar) === FirstChar.Negative ? -inf : inf },
                iStart,
                Utf8.literal(letters("inf")),
              );
              parser.inc(2);
              return;
            }
            this.appendSource(parser, 105, iStart);
            return;
          }
          if (wide2 === 73) {
            const iStart = parser.pos;
            parser.inc(1);
            if (parser.remainStartsWith(Utf8.literal(letters("nf")))) {
              this.resolve(
                { kind: NodeScalarKind.Number, value: (firstChar as FirstChar) === FirstChar.Negative ? -inf : inf },
                iStart,
                Utf8.literal(letters("Inf")),
              );
              parser.inc(2);
              return;
            }
            if (parser.remainStartsWith(Utf8.literal(letters("NF")))) {
              this.resolve(
                { kind: NodeScalarKind.Number, value: (firstChar as FirstChar) === FirstChar.Negative ? -inf : inf },
                iStart,
                Utf8.literal(letters("INF")),
              );
              parser.inc(2);
              return;
            }
            this.appendSource(parser, 73, iStart);
            return;
          }
          return;
        }
        break;
      default:
        break;
    }
    const start = parser.pos;
    let decimal = wide(parser.next()) === 46;
    let holds: boolean = false;
    let o: boolean = false;
    let e: boolean = false;
    let plus: boolean = false;
    let minus: boolean = false;
    let hex: boolean = false;
    // For Negative/Positive the sign was consumed by the caller; the first
    // body char (digit or `.`) is at `pos`. For Other/Dot the caller left
    // `pos` at the first body char too. Either way, advance past it so the
    // loop starts at the second body char with the `decimal`/digit flags
    // already reflecting the first.
    if (!(firstChar === FirstChar.Negative || firstChar === FirstChar.Positive) || decimal) parser.inc(1);
    let first: boolean = true;
    // labeled-switch loop
    let c: u32 = wide(parser.next());
    let end: usize;
    let valid: boolean;
    outer: for (;;) {
      switch (c) {
        case 32:
        case 9:
        case 0:
        case 10:
        case 13:
        case 58:
          // can only be valid if it ends on:
          // - ' '
          // - '\t'
          // - eof
          // - '\n'
          // - '\r'
          // - ':'
          if (first && (firstChar === FirstChar.Positive || firstChar === FirstChar.Negative)) {
            end = parser.pos;
            valid = false;
            break outer;
          }
          end = parser.pos;
          valid = true;
          break outer;
        case 44:
        case 93:
        case 125: {
          const context = parser.context;
          if (context === Context.FlowIn || context === Context.FlowKey) {
            // it's valid for ',' ']' '}' to end the scalar
            // in flow context
            end = parser.pos;
            valid = true;
            break outer;
          }
          end = parser.pos;
          valid = false;
          break outer;
        }
        case 48: {
          const wasFirst = first;
          first = false;
          parser.inc(1);
          if (wasFirst) {
            const c2 = wide(parser.next());
            if (c2 === 98 || c2 === 66) {
              end = parser.pos;
              valid = false;
              break outer;
            }
            c = c2;
            continue;
          }
          c = wide(parser.next());
          continue;
        }
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
          first = false;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 101:
        case 69:
          first = false;
          if (e) hex = true;
          e = true;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 97:
        case 98:
        case 99:
        case 100:
        case 102:
        case 65:
        case 66:
        case 67:
        case 68:
        case 70:
          hex = true;
          if (first) {
            if (c === 98 || c === 66) {
              end = parser.pos;
              valid = false;
              break outer;
            }
          }
          first = false;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 120:
          first = false;
          if (holds) {
            end = parser.pos;
            valid = false;
            break outer;
          }
          holds = true;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 111:
          first = false;
          if (o) {
            end = parser.pos;
            valid = false;
            break outer;
          }
          o = true;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 46:
          first = false;
          if (decimal) {
            end = parser.pos;
            valid = false;
            break outer;
          }
          decimal = true;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 43:
          first = false;
          if (holds) {
            end = parser.pos;
            valid = false;
            break outer;
          }
          plus = true;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        case 45:
          first = false;
          if (minus) {
            end = parser.pos;
            valid = false;
            break outer;
          }
          minus = true;
          parser.inc(1);
          c = wide(parser.next());
          continue;
        default:
          end = parser.pos;
          valid = false;
          break outer;
      }
    }
    this.appendUnknownSourceSlice(parser, start, end);
    if (!valid) return;
    const lexed = parser.slice(start, end);
    let nodeScalar: NodeScalar;
    if (holds || o || hex) {
      const unsigned = parseUnsignedRadix0(lexed);
      if (unsigned === null) return;
      nodeScalar = { kind: NodeScalarKind.Number, value: Number(unsigned) };
    } else {
      // [10.2.1.4] Core schema float/int regex. The lexer loop above is
      // permissive (accepts `+`/`-`/`e`/`.` at any position) and
      // `wtf::parseDouble` prefix-parses, so `1+1` would resolve as 1.
      // Validate the consumed slice matches the schema before parsing.
      if (!isCoreSchemaNumber(lexed, firstChar)) return;
      const float = parseDoubleGeneric(lexed);
      if (float === null) return;
      nodeScalar = { kind: NodeScalarKind.Number, value: float };
    }
    let scalar = nodeScalar as NodeScalar;
    this.resolved = true;
    const tag = this.tag;
    if (tag.kind === NodeTagKind.None || tag.kind === NodeTagKind.Float || tag.kind === NodeTagKind.Int) {
      this.resolvedScalarLen = this.strBuilder.len();
      if (firstChar === FirstChar.Negative) {
        if (scalar.kind === NodeScalarKind.Number) {
          let n = scalar.value;
          n = -n;
          scalar = { kind: NodeScalarKind.Number, value: n } as NodeScalar;
        }
      }
      this.scalar = scalar as NodeScalar | null;
    }
  }
}

/**
 * [10.2.1.4] Core schema int/float pattern. The slice may already have had a
 * leading `.` or `+`/`-` consumed by the caller before `start` was captured;
 * `firstChar` carries that.
 *   `[-+]? ( \. [0-9]+ | [0-9]+ ( \. [0-9]* )? ) ( [eE] [-+]? [0-9]+ )?`
 */
function isCoreSchemaNumber(s: Bytes, firstChar: FirstChar): boolean {
  let i: usize = 0;
  const len = s.length;
  // Mantissa: \. [0-9]+  |  [0-9]+ ( \. [0-9]* )?
  let sawLeadingDot = firstChar === FirstChar.Dot;
  if (!sawLeadingDot) {
    sawLeadingDot = i < len && wide(s[i]) === 46;
    if (sawLeadingDot) {
      i++;
      sawLeadingDot = true;
    }
  }
  if (sawLeadingDot) {
    if (i >= len) return false;
    const wide2 = wide(s[i]);
    if (!(wide2 >= 48 && wide2 <= 57)) return false;
    while (i < len) {
      const wide2 = wide(s[i]);
      if (!(wide2 >= 48 && wide2 <= 57)) break;
      i++;
    }
  } else {
    if (i >= len) return false;
    const wide2 = wide(s[i]);
    if (!(wide2 >= 48 && wide2 <= 57)) return false;
    while (i < len) {
      const wide2 = wide(s[i]);
      if (!(wide2 >= 48 && wide2 <= 57)) break;
      i++;
    }
    if (i < len && wide(s[i]) === 46) {
      i++;
      while (i < len) {
        const wide2 = wide(s[i]);
        if (!(wide2 >= 48 && wide2 <= 57)) break;
        i++;
      }
    }
  }
  // Optional exponent: [eE] [-+]? [0-9]+
  if (i < len) {
    const wide2 = wide(s[i]);
    if (wide2 === 101 || wide2 === 69) {
      i++;
      if (i < len) {
        const wide2 = wide(s[i]);
        if (wide2 === 43 || wide2 === 45) i++;
      }
      if (i >= len) return false;
      const wide3 = wide(s[i]);
      if (!(wide3 >= 48 && wide3 <= 57)) return false;
      while (i < len) {
        const wide2 = wide(s[i]);
        if (!(wide2 >= 48 && wide2 <= 57)) break;
        i++;
      }
    }
  }
  return i === len;
}

/**
 * Port of `bun.jsc.wtf.parseDouble(slice)` over an encoding-generic slice.
 * `parseDouble` takes `&[u8]`; for `Utf8`/`Latin1` we narrow
 * via `Enc::keyBytes` (identity). For `Utf16` the lexer guarantees the
 * slice is ASCII-only, so it is narrowed via
 * `narrowAsciiU16`.
 */
function parseDoubleGeneric(s: Bytes): number | null {
  const kind = Utf8.KIND;
  if (kind === EncodingKind.Utf8 || kind === EncodingKind.Latin1) {
    return orNull(() => fmtParseDouble(Utf8.keyBytes(s)), ThrownInvalidCharacter);
  }
  const buf = pinned(Buf.filled(s.length, 0));
  narrowAsciiU16(asU16Slice(s), buf.bytes())!;
  return orNull(() => fmtParseDouble(buf.bytes()), ThrownInvalidCharacter);
}

/**
 * Parses a `u64` from an encoding-generic slice with radix
 * auto-detection: `0x`/`0X` (hex), `0o`/`0O` (oct), `0b`/`0B`
 * (bin), else decimal; `_` is a digit separator. Utf8/Latin1 narrow via
 * `Enc::keyBytes`; Utf16 narrows via `narrowAsciiU16`.
 */
function parseUnsignedRadix0(s: Bytes): u64 | null {
  const kind = Utf8.KIND;
  if (kind === EncodingKind.Utf8 || kind === EncodingKind.Latin1) {
    return orNull(() => parseUnsigned<u64>(Utf8.keyBytes(s), 0, u64TryFromWide), ThrownParseIntError);
  }
  const buf = pinned(Buf.filled(s.length, 0));
  narrowAsciiU16(asU16Slice(s), buf.bytes())!;
  return orNull(() => parseUnsigned<u64>(buf.bytes(), 0, u64TryFromWide), ThrownParseIntError);
}

const enum NodeTagKind {
  /** '' */
  None,
  /** '!' */
  NonSpecific,
  /** '!!bool' */
  Bool,
  /** '!!int' */
  Int,
  /** '!!float' */
  Float,
  /** '!!null' */
  Null,
  /** '!!str' */
  Str,
  /** '!<...>' */
  Verbatim,
  /** '!!unknown' */
  Unknown,
}
type NodeTag =
  | { readonly kind: NodeTagKind.None }
  | { readonly kind: NodeTagKind.NonSpecific }
  | { readonly kind: NodeTagKind.Bool }
  | { readonly kind: NodeTagKind.Int }
  | { readonly kind: NodeTagKind.Float }
  | { readonly kind: NodeTagKind.Null }
  | { readonly kind: NodeTagKind.Str }
  | { readonly kind: NodeTagKind.Verbatim; readonly value: StringRange }
  | { readonly kind: NodeTagKind.Unknown; readonly value: StringRange };

function nodeTagResolveNull(self: NodeTag, loc: Loc): Expr {
  switch (self.kind) {
    case NodeTagKind.None:
    case NodeTagKind.Bool:
    case NodeTagKind.Int:
    case NodeTagKind.Float:
    case NodeTagKind.Null:
    case NodeTagKind.Verbatim:
    case NodeTagKind.Unknown:
      return Expr.init(new Null(), loc, ownIntoDataStore);
    case NodeTagKind.NonSpecific:
    case NodeTagKind.Str:
      // non-specific tags become seq, map, or str
      return Expr.init(pinned(EString.default2()), loc, ownIntoDataStore);
  }
}

const enum NodeScalarKind {
  Null,
  Boolean,
  Number,
  String,
}
type NodeScalar =
  | { readonly kind: NodeScalarKind.Null }
  | { readonly kind: NodeScalarKind.Boolean; readonly value: boolean }
  | { readonly kind: NodeScalarKind.Number; readonly value: number }
  | { readonly kind: NodeScalarKind.String; readonly value: YamlString };

function nodeScalarToExpr(self: NodeScalar, pos: Pos, input: Bytes): Expr {
  switch (self.kind) {
    case NodeScalarKind.Null:
      return Expr.init(new Null(), posLoc(pos), ownIntoDataStore);
    case NodeScalarKind.Boolean:
      return Expr.init<boolean>(self.value, posLoc(pos), booleanIntoDataStore);
    case NodeScalarKind.Number:
      return Expr.init<ENumber>(newNumber(self.value), posLoc(pos), numberIntoDataStore);
    case NodeScalarKind.String: {
      const value = self.value;
      // For `Utf16` we route through `E.String.initUtf16`.
      //
      // LIFETIME: `YamlString.List` is a global-alloc `Vec` that is
      // dropped with the local `scalar` immediately after this
      // returns — the resulting `EString.data` would dangle. Dupe
      // the list bytes into the bump arena; `.range` already borrows
      // `input` (source text) which outlives the Expr → JS
      // conversion.
      const s = value.kind === YamlStringKind.Range ? value.value.slice(input) : allocSliceCopy2(value.value.bytes());
      const estring = Utf8.KIND === EncodingKind.Utf16 ? pinned(initUtf16(asU16Slice(s))) : pinned(EString.init(Utf8.keyBytes(s)));
      return Expr.init(estring, posLoc(pos), ownIntoDataStore);
    }
  }
}

/**
 * Only `%YAML` is tracked (at most one per document); `%TAG` directives
 * register their handle as a side effect of parsing and reserved directives
 * are skipped, so neither needs a variant of its own.
 */
const enum Directive {
  Yaml,
  Other,
}

class Document implements Value {
  constructor(readonly root: Expr) {}
}

/**
 * Should only be used with expressions created with the YAML parser. It assumes
 * only null, boolean, number, string, array, object are possible. It also only
 * does pointer comparison with arrays and objects (so exponential merges are avoided).
 * Operates on already-built `Expr`s, so it is independent of the input encoding.
 */
function yamlMergeKeyExprEql(l: Expr, r: Expr): boolean {
  if (l.data.kind !== r.data.kind) return false;
  const data = l.data;
  const data2 = r.data;
  switch (data.kind) {
    case DataKind.ENull:
      return true;
    case DataKind.EBoolean:
      if (data2.kind === DataKind.EBoolean) return data.value === data2.value;
      break;
    case DataKind.ENumber:
      if (data2.kind === DataKind.ENumber) return data.value === data2.value;
      break;
    case DataKind.EString:
      if (data2.kind === DataKind.EString) {
        const ls = data.value;
        const rs = data2.value;
        // UTF-8/UTF-16-aware string equality.
        if (storeRefAsPtr<Pinned<EString>>(ls)!.isUtf16 !== storeRefAsPtr<Pinned<EString>>(rs)!.isUtf16) {
          if (storeRefAsPtr<Pinned<EString>>(ls)!.isUtf16)
            return storeRefAsPtr<Pinned<EString>>(rs)!.eqlBytes(storeRefAsPtr<Pinned<EString>>(ls)!.data);
          return storeRefAsPtr<Pinned<EString>>(ls)!.eqlBytes(storeRefAsPtr<Pinned<EString>>(rs)!.data);
        }
        if (storeRefAsPtr<Pinned<EString>>(ls)!.isUtf16) {
          return areSameUnits(slice16(storeRefAsPtr<Pinned<EString>>(ls)!), slice16(storeRefAsPtr<Pinned<EString>>(rs)!));
        }
        return storeStrEq_267(storeRefAsPtr<Pinned<EString>>(ls)!.data, storeRefAsPtr<Pinned<EString>>(rs)!.data);
      }
      break;
    case DataKind.EArray:
      if (data2.kind === DataKind.EArray) {
        const la = data.value;
        const ra = data2.value;
        // pointer comparison
        return storeRefAsPtr<EArray>(la) === storeRefAsPtr<EArray>(ra);
      }
      break;
    case DataKind.EObject:
      if (data2.kind === DataKind.EObject) {
        const lo = data.value;
        const ro = data2.value;
        return storeRefAsPtr<EObject>(lo) === storeRefAsPtr<EObject>(ro);
      }
      break;
  }
  return false;
}

/** Encoding-independent companion to `yamlMergeKeyExprEql`. */
function yamlMergeKeyExprHash(key: Expr): u64 {
  const data = key.data;
  switch (data.kind) {
    case DataKind.ENull:
      return 0n;
    case DataKind.EBoolean:
      return 1n + u64(bitOf(data.value));
    case DataKind.ENumber: {
      const n = data.value;
      const value = n === 0 ? 0 : n;
      return bitsOf(value);
    }
    case DataKind.EString:
      return storeRefAsPtr<Pinned<EString>>(data.value)!.hash();
    case DataKind.EArray:
      return u64(serialIn(storeRefAsPtr<EArray>(data.value)!.serial));
    case DataKind.EObject:
      return u64(serialIn(storeRefAsPtr<EObject>(data.value)!.serial));
    default:
      return 0xffffffffffffffffn;
  }
}

class Stream implements Value {
  constructor(readonly docs: Pinned<Vec<Document>>) {}
}

class TokenInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
  ) {}
}

class Token implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly data: TokenData,
  ) {}

  withStart(value: Pos): Token {
    "use inline";
    return new Token(/* start */ value, this.indent, this.line, this.data);
  }

  withIndent(value: Indent): Token {
    "use inline";
    return new Token(this.start, /* indent */ value, this.line, this.data);
  }

  withData(value: TokenData): Token {
    "use inline";
    return new Token(this.start, this.indent, this.line, /* data */ value);
  }

  clone(): Token {
    return new Token(this.start, this.indent, this.line, cloneTokenData(this.data));
  }

  static eof(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Eof });
  }

  static sequenceEntry(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.SequenceEntry });
  }

  static mappingKey(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingKey });
  }

  static mappingValue(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingValue });
  }

  static collectEntry(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.CollectEntry });
  }

  static sequenceStart(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.SequenceStart });
  }

  static sequenceEnd(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.SequenceEnd });
  }

  static mappingStart(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingStart });
  }

  static mappingEnd(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.MappingEnd });
  }

  static anchor(init: AnchorInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Anchor, value: init.name });
  }

  static alias(init: AnchorInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Alias, value: init.name });
  }

  static tag(init: TagInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Tag, value: init.tag });
  }

  static directive(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Directive });
  }

  static reserved(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Reserved });
  }

  static documentStart(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.DocumentStart });
  }

  static documentEnd(init: TokenInit): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.DocumentEnd });
  }

  static scalar(init: Pinned<ScalarInit>): Token {
    return new Token(init.start, init.indent, init.line, { kind: TokenDataKind.Scalar, value: init.resolved });
  }
}

const enum TokenDataKind {
  Eof,
  /** `-` */
  SequenceEntry,
  /** `?` */
  MappingKey,
  /** `:` */
  MappingValue,
  /** `,` */
  CollectEntry,
  /** `[` */
  SequenceStart,
  /** `]` */
  SequenceEnd,
  /** `{` */
  MappingStart,
  /** `}` */
  MappingEnd,
  /** `&` */
  Anchor,
  /** `*` */
  Alias,
  /** `!` */
  Tag,
  /** `%` */
  Directive,
  /** `@` or `` ` `` */
  Reserved,
  /** `---` */
  DocumentStart,
  /** `...` */
  DocumentEnd,
  /**
   * might be single or double quoted, or unquoted.
   * might be a literal or folded literal ('|' or '>')
   */
  Scalar,
}
type TokenData =
  | { readonly kind: TokenDataKind.Eof }
  | { readonly kind: TokenDataKind.SequenceEntry }
  | { readonly kind: TokenDataKind.MappingKey }
  | { readonly kind: TokenDataKind.MappingValue }
  | { readonly kind: TokenDataKind.CollectEntry }
  | { readonly kind: TokenDataKind.SequenceStart }
  | { readonly kind: TokenDataKind.SequenceEnd }
  | { readonly kind: TokenDataKind.MappingStart }
  | { readonly kind: TokenDataKind.MappingEnd }
  | { readonly kind: TokenDataKind.Anchor; readonly value: StringRange }
  | { readonly kind: TokenDataKind.Alias; readonly value: StringRange }
  | { readonly kind: TokenDataKind.Tag; readonly value: NodeTag }
  | { readonly kind: TokenDataKind.Directive }
  | { readonly kind: TokenDataKind.Reserved }
  | { readonly kind: TokenDataKind.DocumentStart }
  | { readonly kind: TokenDataKind.DocumentEnd }
  | { readonly kind: TokenDataKind.Scalar; readonly value: TokenScalar };

class TokenScalar implements Value {
  constructor(
    readonly data: NodeScalar,
    readonly style: ScalarStyle,
  ) {}

  withData(value: NodeScalar): TokenScalar {
    "use inline";
    return new TokenScalar(value, this.style);
  }

  clone(): TokenScalar {
    return new TokenScalar(cloneNodeScalar(this.data), this.style);
  }
}

/**
 * How a scalar token was written in the source. Only `Plain` carries
 * `multiline`: the sole reader (`parseBlockIndented`'s tag-neutral
 * rewind) cares exclusively about plain single-line scalars, and the
 * value has no well-defined meaning for quoted or block styles.
 */
const enum ScalarStyleKind {
  /**
   * [131] ns-plain. `multiline` = source text spans more than one line,
   * tracked by `ScalarResolverCtx.checkAppend`.
   */
  Plain,
  /** [170] `|` literal or [174] `>` folded. */
  Block,
  /** [120] single-quoted or [109] double-quoted. */
  Quoted,
}
type ScalarStyle =
  | { readonly kind: ScalarStyleKind.Plain; readonly multiline: boolean }
  | { readonly kind: ScalarStyleKind.Block }
  | { readonly kind: ScalarStyleKind.Quoted };

class AnchorInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly name: StringRange,
  ) {}
}

class TagInit implements Value {
  constructor(
    readonly start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly tag: NodeTag,
  ) {}
}

class ScalarInit implements Value {
  constructor(
    public start: Pos,
    readonly indent: Indent,
    readonly line: Line,
    readonly resolved: TokenScalar,
  ) {}
}

const enum ParseResultErrorKind {
  Oom,
  StackOverflow,
  UnexpectedEof,
  UnexpectedToken,
  UnexpectedCharacter,
  TabIndentation,
  InvalidDirective,
  UnresolvedTagHandle,
  UnresolvedAlias,
  MultilineImplicitKey,
  MultipleAnchors,
  MultipleTags,
  UnexpectedDocumentStart,
  UnexpectedDocumentEnd,
  MultipleYamlDirectives,
  ExcessiveAliasing,
  CyclicAlias,
  CyclicMerge,
}
type ParseResultError =
  | { readonly kind: ParseResultErrorKind.Oom }
  | { readonly kind: ParseResultErrorKind.StackOverflow }
  | { readonly kind: ParseResultErrorKind.UnexpectedEof; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedToken; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedCharacter; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.TabIndentation; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.InvalidDirective; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnresolvedTagHandle; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnresolvedAlias; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultilineImplicitKey; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultipleAnchors; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultipleTags; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedDocumentStart; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.UnexpectedDocumentEnd; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.MultipleYamlDirectives; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.ExcessiveAliasing; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.CyclicAlias; readonly pos: Pos }
  | { readonly kind: ParseResultErrorKind.CyclicMerge; readonly pos: Pos };

function parseResultErrorAddToLog(self: ParseResultError, source: Pinned<Source>, log: Log): void {
  switch (self.kind) {
    case ParseResultErrorKind.Oom:
      throw new ThrownYamlParseError(YamlParseError.OutOfMemory);
    case ParseResultErrorKind.StackOverflow:
      throw new ThrownYamlParseError(YamlParseError.StackOverflow);
    case ParseResultErrorKind.UnexpectedEof: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unexpected EOF"));
      break;
    }
    case ParseResultErrorKind.UnexpectedToken: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unexpected token"));
      break;
    }
    case ParseResultErrorKind.UnexpectedCharacter: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unexpected character"));
      break;
    }
    case ParseResultErrorKind.TabIndentation: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Tab characters cannot be used as indentation"));
      break;
    }
    case ParseResultErrorKind.InvalidDirective: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Invalid directive"));
      break;
    }
    case ParseResultErrorKind.UnresolvedTagHandle: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unresolved tag handle"));
      break;
    }
    case ParseResultErrorKind.UnresolvedAlias: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unresolved alias"));
      break;
    }
    case ParseResultErrorKind.MultilineImplicitKey: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Multiline implicit key"));
      break;
    }
    case ParseResultErrorKind.MultipleAnchors: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Multiple anchors"));
      break;
    }
    case ParseResultErrorKind.MultipleTags: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Multiple tags"));
      break;
    }
    case ParseResultErrorKind.UnexpectedDocumentStart: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unexpected document start"));
      break;
    }
    case ParseResultErrorKind.UnexpectedDocumentEnd: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Unexpected document end"));
      break;
    }
    case ParseResultErrorKind.MultipleYamlDirectives: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Multiple YAML directives"));
      break;
    }
    case ParseResultErrorKind.ExcessiveAliasing: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Excessive aliasing"));
      break;
    }
    case ParseResultErrorKind.CyclicAlias: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Cyclic aliases are only supported by Bun.YAML.parse"));
      break;
    }
    case ParseResultErrorKind.CyclicMerge: {
      const pos = self.pos;
      log.addError(source, posLoc(pos), letters("Merge key cannot reference an enclosing node"));
      break;
    }
  }
}

function parseResultErrorFromParseError(err: ParseError, parser: Pinned<Parser>): ParseResultError {
  switch (err) {
    case ParseError.OutOfMemory:
      return { kind: ParseResultErrorKind.Oom };
    case ParseError.StackOverflow:
      return { kind: ParseResultErrorKind.StackOverflow };
    case ParseError.UnexpectedToken:
      return { kind: ParseResultErrorKind.UnexpectedToken, pos: parser.token.start };
    case ParseError.UnexpectedEof:
      return { kind: ParseResultErrorKind.UnexpectedEof, pos: parser.token.start };
    case ParseError.TabIndentation:
      return { kind: ParseResultErrorKind.TabIndentation, pos: parser.token.start };
    case ParseError.InvalidDirective:
      return { kind: ParseResultErrorKind.InvalidDirective, pos: parser.token.start };
    case ParseError.UnexpectedCharacter:
      if (!posIsLessThan(parser.pos, parser.input.length)) return { kind: ParseResultErrorKind.UnexpectedEof, pos: parser.pos };
      return { kind: ParseResultErrorKind.UnexpectedCharacter, pos: parser.pos };
    case ParseError.UnresolvedTagHandle:
      return { kind: ParseResultErrorKind.UnresolvedTagHandle, pos: parser.pos };
    case ParseError.UnresolvedAlias:
      return { kind: ParseResultErrorKind.UnresolvedAlias, pos: parser.token.start };
    case ParseError.MultilineImplicitKey:
      return { kind: ParseResultErrorKind.MultilineImplicitKey, pos: parser.token.start };
    case ParseError.MultipleAnchors:
      return { kind: ParseResultErrorKind.MultipleAnchors, pos: parser.token.start };
    case ParseError.MultipleTags:
      return { kind: ParseResultErrorKind.MultipleTags, pos: parser.token.start };
    case ParseError.UnexpectedDocumentStart:
      return { kind: ParseResultErrorKind.UnexpectedDocumentStart, pos: parser.pos };
    case ParseError.UnexpectedDocumentEnd:
      return { kind: ParseResultErrorKind.UnexpectedDocumentEnd, pos: parser.pos };
    case ParseError.MultipleYamlDirectives:
      return { kind: ParseResultErrorKind.MultipleYamlDirectives, pos: parser.token.start };
    case ParseError.ExcessiveAliasing:
      return { kind: ParseResultErrorKind.ExcessiveAliasing, pos: parser.token.start };
    case ParseError.CyclicAlias:
      return { kind: ParseResultErrorKind.CyclicAlias, pos: parser.token.start };
    default:
      return { kind: ParseResultErrorKind.CyclicMerge, pos: parser.token.start };
  }
}

const enum WhitespaceKind {
  Source,
  New,
}
type Whitespace =
  | { readonly kind: WhitespaceKind.Source; readonly pos: Pos; readonly unit: u8 }
  | { readonly kind: WhitespaceKind.New; readonly value: u8 };

class Parser implements Value {
  constructor(
    readonly input: Bytes,
    public pos: Pos,
    /**
     * Position of the first byte of the current line (one past the most
     * recently consumed `\n`/`\r`). Set in `newline()`.
     */
    public lineStartPos: Pos,
    public lineIndent: Indent,
    /**
     * A tab was seen between the line's s-indent (or post-indicator
     * additional_parent_indent position) and the current token's content.
     * [62]/[63] s-indent is spaces only; tab here is s-separate-in-line, valid
     * before [197] flow-in-block content but not before a [185] compact
     * construct or a sibling block entry. Reset on newline().
     */
    public tabAfterIndent: boolean,
    public line: Line,
    public token: Token,
    public context: Context,
    /** Of the innermost block collection. */
    public blockIndent: Indent | null,
    public explicitDocumentStartLine: Line | null,
    /** The node of each anchor and the stack it took to parse it; see `parseNode`. */
    readonly anchors: Inline<Pinned<StringHashMap<[Expr, usize], Vec<[Expr, usize]>, typeof OfBytes3>>>,
    /**
     * Anchored collections enclosing the current position, innermost last.
     * Pushed/popped only by `parseCollection`.
     */
    readonly openCollections: Inline<Pinned<Vec<OpenCollection>>>,
    readonly cyclicAliases: CyclicAliases,
    /**
     * An alias in this document resolved to an enclosing collection, so the
     * graph has a cycle and `chargeAliasExpansion` must watch for it.
     */
    public hasCyclicAlias: boolean,
    readonly tagHandles: Inline<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>,
    /** Backing storage lent to `StringBuilder`; empty while a builder is live. */
    readonly whitespaceBuf: Inline<Pinned<Vec<Whitespace>>>,
    readonly stackCheck: StackCheck,
    /** Since the innermost `PendingAnchor` was scanned; an alias counts as its target's stack. */
    public leastStackLeft: usize,
    public mergePropsBudget: usize,
    public aliasExpansionBudget: usize,
    /** The tokens so far, for `YAML.parse_as_written`. */
    public written: Pinned<Vec<SourceToken>> | null,
  ) {}

  static init(input: Bytes, cyclicAliases: CyclicAliases): Parser {
    // [206] l-document-prefix ::= c-byte-order-mark? l-comment*
    const start = posFrom(Utf8.bomLen(input));
    return new Parser(
      input,
      /* pos */ start,
      start,
      /* lineIndent */ INDENT_NONE,
      /* tabAfterIndent */ false,
      lineFrom(1),
      Token.eof(new TokenInit(posFrom(0), INDENT_NONE, lineFrom(1))),
      Context.BlockOut,
      /* blockIndent */ null,
      /* explicitDocumentStartLine */ null,
      /* anchors */ StringHashMap.default2(OfBytes3),
      new Vec<OpenCollection>(),
      cyclicAliases,
      /* hasCyclicAlias */ false,
      /* tagHandles */ StringHashMap.default2(OfBytes3),
      /* whitespaceBuf */ new Vec<Whitespace>(),
      init(),
      /* leastStackLeft */ USIZE_MAX,
      /* mergePropsBudget */ MAPPING_PROPS_MAX_MERGED_PROPERTIES,
      /* aliasExpansionBudget */ 0x1000000,
      /* written */ null,
    );
  }

  static unexpectedToken(): ParseError {
    return ParseError.UnexpectedToken;
  }

  parse(this: Pinned<Parser>): Stream | ThrownParsersYamlParseError {
    "use inline";
    const result = this.scan(
      new ScanOptions(/* additionalParentIndent */ null, { kind: NodeTagKind.None }, /* firstScan */ true, /* outsideContext */ false),
    );
    if (result instanceof ThrownParsersYamlParseError) return result;
    const stream = this.parseStream();
    if (stream instanceof ThrownParsersYamlParseError) return stream;
    return stream;
  }

  parseStream(this: Pinned<Parser>): Stream | ThrownParsersYamlParseError {
    const docs = pinned(new Vec<Document>());
    // we want one null document if eof, not zero documents.
    let first: boolean = true;
    while (first || this.token.data.kind !== TokenDataKind.Eof) {
      first = false;
      const doc = this.parseDocument();
      if (doc instanceof ThrownParsersYamlParseError) return doc;
      docs.push(doc);
    }
    return new Stream(docs);
  }

  peek(this: Pinned<Parser>, n: usize): u8 {
    "use inline";
    const pos = posAdd(this.pos, n);
    if (posIsLessThan(pos, this.input.length)) return this.input[pos];
    return Utf8.NUL;
  }

  inc(this: Pinned<Parser>, n: usize): void {
    "use inline";
    this.pos = posFrom(Math.min(this.pos + n, this.input.length));
  }

  newline(this: Pinned<Parser>): void {
    this.lineIndent = INDENT_NONE;
    this.tabAfterIndent = false;
    // Every caller is `newline(); inc(1);` with `pos` at the b-break byte.
    this.lineStartPos = posAdd(this.pos, 1);
    this.line = lineInc(this.line, 1);
  }

  tokenInit(this: Pinned<Parser>, start: Pos): TokenInit {
    return new TokenInit(start, this.lineIndent, this.line);
  }

  slice(this: Pinned<Parser>, off: Pos, end: Pos): Bytes {
    return cut(this.input, off, end);
  }

  remain(this: Pinned<Parser>): Bytes {
    return cut(this.input, this.pos);
  }

  remainStartsWith(this: Pinned<Parser>, cs: Pinned<EncLit>): boolean {
    "use inline";
    return startsWith(this.remain(), cs.asRef());
  }

  parseDirective(this: Pinned<Parser>): Directive | ThrownParsersYamlParseError {
    if (this.token.indent !== INDENT_NONE) return new ThrownParsersYamlParseError(ParseError.InvalidDirective);
    // yaml directive
    if (this.remainStartsWith(Utf8.literal(letters("YAML"))) && this.isSWhiteAt(4)) {
      this.inc(4);
      const result = this.trySkipSWhite();
      if (result instanceof ThrownParsersYamlParseError) return result;
      const skipNsDecDigits = this.trySkipNsDecDigits();
      if (skipNsDecDigits instanceof ThrownParsersYamlParseError) return skipNsDecDigits;
      const skipChar = this.trySkipChar(46);
      if (skipChar instanceof ThrownParsersYamlParseError) return skipChar;
      const skipNsDecDigits2 = this.trySkipNsDecDigits();
      if (skipNsDecDigits2 instanceof ThrownParsersYamlParseError) return skipNsDecDigits2;
      // s-l-comments
      const skipToNewLine = this.trySkipToNewLine();
      if (skipToNewLine instanceof ThrownParsersYamlParseError) return skipToNewLine;
      return Directive.Yaml;
    }
    // tag directive
    if (this.remainStartsWith(Utf8.literal(letters("TAG"))) && this.isSWhiteAt(3)) {
      this.inc(3);
      const result = this.trySkipSWhite();
      if (result instanceof ThrownParsersYamlParseError) return result;
      const skipChar = this.trySkipChar(33);
      if (skipChar instanceof ThrownParsersYamlParseError) return skipChar;
      // primary tag handle
      if (this.isSWhite()) {
        this.skipSWhite();
        const directiveTagPrefix = this.parseDirectiveTagPrefix();
        if (directiveTagPrefix instanceof ThrownParsersYamlParseError) return directiveTagPrefix;
        const skipToNewLine = this.trySkipToNewLine();
        if (skipToNewLine instanceof ThrownParsersYamlParseError) return skipToNewLine;
        return Directive.Other;
      }
      // secondary tag handle
      if (this.isChar(33)) {
        this.inc(1);
        const skipSWhite = this.trySkipSWhite();
        if (skipSWhite instanceof ThrownParsersYamlParseError) return skipSWhite;
        const directiveTagPrefix = this.parseDirectiveTagPrefix();
        if (directiveTagPrefix instanceof ThrownParsersYamlParseError) return directiveTagPrefix;
        const skipToNewLine = this.trySkipToNewLine();
        if (skipToNewLine instanceof ThrownParsersYamlParseError) return skipToNewLine;
        return Directive.Other;
      }
      // named tag handle
      const range = this.stringRange();
      const skipNsWordChars = this.trySkipNsWordChars();
      if (skipNsWordChars instanceof ThrownParsersYamlParseError) return skipNsWordChars;
      const handle = stringRangeStartEnd(range, this.pos);
      const skipChar2 = this.trySkipChar(33);
      if (skipChar2 instanceof ThrownParsersYamlParseError) return skipChar2;
      const skipSWhite = this.trySkipSWhite();
      if (skipSWhite instanceof ThrownParsersYamlParseError) return skipSWhite;
      this.tagHandles.putTrue(Utf8.keyBytes(handle.slice(this.input)), true);
      const directiveTagPrefix = this.parseDirectiveTagPrefix();
      if (directiveTagPrefix instanceof ThrownParsersYamlParseError) return directiveTagPrefix;
      const skipToNewLine = this.trySkipToNewLine();
      if (skipToNewLine instanceof ThrownParsersYamlParseError) return skipToNewLine;
      return Directive.Other;
    }
    // reserved directive
    const result = this.trySkipNsChars();
    if (result instanceof ThrownParsersYamlParseError) return result;
    this.skipSWhite();
    while (this.isNsChar()) {
      this.skipNsChars();
      this.skipSWhite();
    }
    const skipToNewLine = this.trySkipToNewLine();
    if (skipToNewLine instanceof ThrownParsersYamlParseError) return skipToNewLine;
    return Directive.Other;
  }

  parseDirectiveTagPrefix(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    // local tag prefix
    if (this.isChar(33)) {
      this.inc(1);
      this.skipNsUriChars();
      return true;
    }
    // global tag prefix
    const charLen = this.isNsTagChar();
    if (charLen !== null) {
      this.inc(charLen);
      this.skipNsUriChars();
      return true;
    }
    return new ThrownParsersYamlParseError(ParseError.InvalidDirective);
  }

  parseDocument(this: Pinned<Parser>): Document | ThrownParsersYamlParseError {
    this.anchors.inner.clear();
    this.hasCyclicAlias = false;
    this.tagHandles.inner.clear();
    let hasDirectives: boolean = false;
    let hasYamlDirective: boolean = false;
    while (this.token.data.kind === TokenDataKind.Directive) {
      const result = this.parseDirective();
      if (result instanceof ThrownParsersYamlParseError) return result;
      if (result === Directive.Yaml) {
        if (hasYamlDirective) return new ThrownParsersYamlParseError(ParseError.MultipleYamlDirectives);
        hasYamlDirective = true;
      }
      hasDirectives = true;
      const scan = this.scan(ScanOptions.default());
      if (scan instanceof ThrownParsersYamlParseError) return scan;
    }
    this.explicitDocumentStartLine = null as usize | null;
    if ((this.token.data as TokenData).kind === TokenDataKind.DocumentStart) {
      this.explicitDocumentStartLine = this.token.line;
      const scan = this.scan(ScanOptions.default());
      if (scan instanceof ThrownParsersYamlParseError) return scan;
    } else if (hasDirectives) {
      // if there's directives they must end with '---'
      return new ThrownParsersYamlParseError(Parser.unexpectedToken());
    }
    const root = this.parseNode(ParseNodeOptions.default());
    if (root instanceof ThrownParsersYamlParseError) return root;
    // If document_start it needs to create a new document.
    // If document_end, consume as many as possible. They should
    // not create new documents.
    switch ((this.token.data as TokenData).kind) {
      case TokenDataKind.Eof:
      case TokenDataKind.DocumentStart:
        break;
      case TokenDataKind.DocumentEnd: {
        let documentEndLine: Line = this.token.line;
        const scan = this.scan(ScanOptions.default());
        if (scan instanceof ThrownParsersYamlParseError) return scan;
        // consume all bare documents
        while ((this.token.data as TokenData).kind === TokenDataKind.DocumentEnd) {
          documentEndLine = this.token.line;
          const scan = this.scan(ScanOptions.default());
          if (scan instanceof ThrownParsersYamlParseError) return scan;
        }
        if (this.token.line === documentEndLine && (this.token.data as TokenData).kind !== TokenDataKind.Eof)
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        break;
      }
      default:
        return new ThrownParsersYamlParseError(Parser.unexpectedToken());
    }
    return new Document(root);
  }

  /**
   * [149] c-ns-flow-map-json-key-entry — when a JSON-style key (quoted
   * scalar, flow sequence, flow mapping) appears in flow context, the scan
   * for a following `:` is in `flow-key` (per [150] c-s-implicit-json-key),
   * so an adjacent `:` with no separation is recognized.
   */
  maybeInJsonKey(this: Pinned<Parser>, allowed: boolean): SetForScope<Pinned<Parser>, Context> {
    const this_ = SetForScope.saving<Pinned<Parser>, Context>(this, this_ => new ToContextOfParser(this_));
    let thisLives = true;
    try {
      if (allowed && this_.target.context === Context.FlowIn) this_.target.context = Context.FlowKey as Context;
      thisLives = false;
      return this_.moved();
    } finally {
      if (thisLives) this_.drop();
    }
  }

  inContext(this: Pinned<Parser>, context: Context): SetForScope<Pinned<Parser>, Context> {
    return SetForScope.new<Pinned<Parser>, Context>(this, this_ => new ToContextOfParser(this_), context).moved();
  }

  inBlock(this: Pinned<Parser>, indent: Indent): SetForScope<Pinned<Parser>, Indent | null> {
    return SetForScope.new<Pinned<Parser>, Indent | null>(this, this_ => new ToBlockIndentOfParser(this_), indent).moved();
  }

  /**
   * [142]/[143] Consume the `?` and parse the flow explicit-entry key.
   * Returns e-node `null` when nothing precedes `,` / `}` / `]` / `:`.
   * The caller (parse_flow_mapping / parse_flow_sequence) then handles the
   * optional `:` and value with its normal entry path.
   */
  parseFlowExplicitKey(this: Pinned<Parser>): Expr | ThrownParsersYamlParseError {
    const start = this.token.start;
    // The post-`?` scan stays in the enclosing flow-in context so a
    // `:`-prefixed plain scalar (`[? :b]`) tokenizes as ns-plain-first
    // per [126], not as `c-ns-flow-map-separate-value`.
    const result = this.scan(ScanOptions.default());
    if (result instanceof ThrownParsersYamlParseError) return result;
    const data = this.token.data;
    if (
      data.kind === TokenDataKind.MappingValue ||
      data.kind === TokenDataKind.CollectEntry ||
      data.kind === TokenDataKind.MappingEnd ||
      data.kind === TokenDataKind.SequenceEnd
    )
      return Expr.init(new Null(), posLoc(start), ownIntoDataStore);
    // [143] the explicit key after `?` is ns-flow-map-implicit-entry,
    // whose own key is a ns-flow-yaml-node / c-flow-json-node — neither
    // admits another `?`.
    if (this.token.data.kind === TokenDataKind.MappingKey) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
    // Consume c-ns-properties here (still in flow-in) so the post-property
    // re-scan tokenizes `:b` as ns-plain-first per [126], same as the
    // first scan above. The FlowKey wrap is only for the content parse so
    // a JSON-style key early-returns at the trailing `:`.
    let scannedTag: Token | null = null;
    let scannedAnchor: PendingAnchor | null = null;
    for (;;) {
      const data = this.token.data as TokenData;
      if (data.kind === TokenDataKind.Anchor && scannedAnchor === null) {
        const name = data.value;
        scannedAnchor = this.pendingAnchor(name, remaining(this.stackCheck));
      } else if (data.kind === TokenDataKind.Tag && scannedTag === null) {
        scannedTag = this.token.clone();
      } else {
        break;
      }
      const tag: NodeTag =
        scannedTag !== null && scannedTag.data.kind === TokenDataKind.Tag ? scannedTag.data.value : { kind: NodeTagKind.None };
      const scan = this.scan(new ScanOptions(/* additionalParentIndent */ null, tag, /* firstScan */ false, /* outsideContext */ false));
      if (scan instanceof ThrownParsersYamlParseError) return scan;
      const data2 = this.token.data as TokenData;
      if (
        data2.kind === TokenDataKind.MappingValue ||
        data2.kind === TokenDataKind.CollectEntry ||
        data2.kind === TokenDataKind.MappingEnd ||
        data2.kind === TokenDataKind.SequenceEnd
      ) {
        const propsToENode = this.propsToENode(scannedTag, scannedAnchor, posLoc(start));
        if (propsToENode instanceof ThrownParsersYamlParseError) return propsToENode;
        return propsToENode;
      }
    }
    using made = pinned(this.inContext(Context.FlowKey));
    const node = made.target.parseNode(
      new ParseNodeOptions(
        /* currentMappingIndent */ null,
        /* explicitMappingKey */ true,
        /* flowPairAllowed */ false,
        scannedTag,
        scannedAnchor,
      ),
    );
    if (node instanceof ThrownParsersYamlParseError) return node;
    return node;
  }

  parseFlowSequence(this: Pinned<Parser>, anchor: PendingAnchor | null): Expr | ThrownParsersYamlParseError {
    "use inline";
    const sequenceStart = this.token.start;
    const result = this.parseCollection(anchor, posLoc(sequenceStart), parserParseFlowSequenceEntries, arrayAllocEmpty);
    if (result instanceof ThrownParsersYamlParseError) return result;
    return result;
  }

  parseFlowMapping(this: Pinned<Parser>, anchor: PendingAnchor | null): Expr | ThrownParsersYamlParseError {
    "use inline";
    const mappingStart = this.token.start;
    const result = this.parseCollection(anchor, posLoc(mappingStart), parserParseFlowMappingEntries, objectAllocEmpty);
    if (result instanceof ThrownParsersYamlParseError) return result;
    return result;
  }

  parseBlockSequence(this: Pinned<Parser>, anchor: PendingAnchor | null): Expr | ThrownParsersYamlParseError {
    "use inline";
    const sequenceStart = this.token.start;
    const result = this.parseCollection(anchor, posLoc(sequenceStart), parserParseBlockSequenceEntries, arrayAllocEmpty);
    if (result instanceof ThrownParsersYamlParseError) return result;
    return result;
  }

  /** [190] c-l-block-map-explicit-key. The current token is the `?`. */
  parseBlockExplicitKey(
    this: Pinned<Parser>,
    mappingStart: Pos,
    mappingIndent: Indent,
    mappingLine: Line,
  ): Expr | ThrownParsersYamlParseError {
    using this_ = pinned(this.inBlock(mappingIndent));
    const result = this_.target.scan(
      new ScanOptions(
        /* additionalParentIndent */ indentAdd(mappingIndent, 1),
        { kind: NodeTagKind.None },
        /* firstScan */ false,
        /* outsideContext */ false,
      ),
    );
    if (result instanceof ThrownParsersYamlParseError) return result;
    const blockIndented = this_.target.parseBlockIndented(mappingIndent, mappingLine, mappingStart, {
      kind: BlockIndentedKindTag.MapExplicitKey,
    });
    if (blockIndented instanceof ThrownParsersYamlParseError) return blockIndented;
    return blockIndented;
  }

  /**
   * `anchor` is the [200] block collection's own anchor; an anchor on
   * `firstKey` has already been bound by the caller.
   */
  parseBlockMapping(
    this: Pinned<Parser>,
    anchor: PendingAnchor | null,
    firstKey: Expr,
    mappingStart: Pos,
    mappingIndent: Indent,
    mappingLine: Line,
    flowPairAllowed: boolean,
  ): Expr | ThrownParsersYamlParseError {
    const result = this.parseCollection(
      anchor,
      posLoc(mappingStart),
      p => {
        const blockMappingEntries = p.parseBlockMappingEntries(firstKey, mappingIndent, mappingLine, flowPairAllowed);
        if (blockMappingEntries instanceof ThrownParsersYamlParseError) return blockMappingEntries;
        return blockMappingEntries;
      },
      objectAllocEmpty,
    );
    if (result instanceof ThrownParsersYamlParseError) return result;
    return result;
  }

  /** The current token is the one after `firstKey`. */
  parseBlockMappingEntries(
    this: Pinned<Parser>,
    firstKey: Expr,
    mappingIndent: Indent,
    mappingLine: Line,
    flowPairAllowed: boolean,
  ): EObject | ThrownParsersYamlParseError {
    const explicitDocumentStartLine = this.explicitDocumentStartLine;
    if (explicitDocumentStartLine !== null) {
      // TODO: more specific error
      if (mappingLine === explicitDocumentStartLine) return new ThrownParsersYamlParseError(ParseError.UnexpectedToken);
    }
    // `blockIndent` drives scan()'s flow-context indent guard
    // (continuation lines in a flow collection must be at indent > the
    // enclosing block's). When reached via the implicit-pair path from a
    // flow collection (`["a": b]`), the key's column is not a block
    // boundary — setting it would reject `["a":\nb]` per [149]/[80].
    using block = SetForScope.saving<Pinned<Parser>, Indent | null>(this, this_ => new ToBlockIndentOfParser(this_));
    const this_ = block.target;
    const context = this_.context;
    if (!(context === Context.FlowIn || context === Context.FlowKey)) this_.blockIndent = mappingIndent;
    const props = pinned(MappingProps.init());
    let firstEntryEndLine: Line = mappingLine;
    // get the first value
    const mappingValueStart = this_.token.start;
    const mappingValueLine = this_.token.line;
    const data = this_.token.data;
    let value: Expr;
    if (data.kind === TokenDataKind.MappingKey) {
      // it's a !!set entry
      if (this_.token.line === mappingLine) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      value = Expr.init(new Null(), posLoc(mappingValueStart), ownIntoDataStore);
    } else if (data.kind === TokenDataKind.MappingValue) {
      block2: {
        firstEntryEndLine = mappingValueLine;
        // [191] in block context, the `:` must be at exactly the `?` indent.
        if (mappingValueLine !== mappingLine) {
          const context = this_.context;
          if (
            !(context === Context.FlowIn || context === Context.FlowKey) &&
            (this_.token.indent !== mappingIndent || this_.tabAfterIndent)
          ) {
            if (indentIsLessThan(this_.token.indent, mappingIndent)) {
              // [189] e-node: the `:` belongs to an outer construct.
              value = Expr.init(new Null(), posLoc(mappingValueStart), ownIntoDataStore);
              break block2;
            }
            return new ThrownParsersYamlParseError(this_.tabAfterIndent ? ParseError.TabIndentation : Parser.unexpectedToken());
          }
        }
        // [191] `- ` after an explicit `:` is a compact sequence, indented by column.
        const parentIndent = mappingValueLine !== mappingLine ? indentAdd(mappingIndent, 1) : null;
        const result = this_.scan(
          new ScanOptions(parentIndent, { kind: NodeTagKind.None }, /* firstScan */ false, /* outsideContext */ false),
        );
        if (result instanceof ThrownParsersYamlParseError) return result;
        const blockIndented = this_.parseBlockIndented(mappingIndent, mappingValueLine, mappingValueStart, {
          kind: BlockIndentedKindTag.MapValue,
          flowPairAllowed,
        });
        if (blockIndented instanceof ThrownParsersYamlParseError) return blockIndented;
        value = blockIndented;
        break block2;
      }
    } else {
      // [189] an explicit key with no value. An implicit one always arrives with `:`.
      value = Expr.init(new Null(), posLoc(mappingValueStart), ownIntoDataStore);
    }
    const result = this_.appendEntry(props, firstKey, value);
    if (result instanceof ThrownParsersYamlParseError) return result;
    if (this_.context === Context.FlowIn) {
      const properties = pinned(props.moveList());
      return new EObject(
        properties.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      );
    }
    using scope = pinned(this_.inContext(Context.BlockIn));
    const scopeThis = scope.target;
    let previousLine: Line = firstEntryEndLine;
    for (;;) {
      const data = scopeThis.token.data;
      if (!(
        !(data.kind === TokenDataKind.Eof || data.kind === TokenDataKind.DocumentStart || data.kind === TokenDataKind.DocumentEnd) &&
        scopeThis.token.indent === mappingIndent &&
        scopeThis.token.line !== previousLine
      ))
        break;
      // [192]/[195] each entry sits at s-indent(n) (spaces only).
      if (scopeThis.tabAfterIndent) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
      const keyLine = scopeThis.token.line;
      previousLine = keyLine;
      const explicitKey = scopeThis.token.data.kind === TokenDataKind.MappingKey;
      const key = scopeThis.parseNode(
        new ParseNodeOptions(
          mappingIndent,
          /* explicitMappingKey */ false,
          /* flowPairAllowed */ false,
          /* scannedTag */ null,
          /* scannedAnchor */ null,
        ),
      );
      if (key instanceof ThrownParsersYamlParseError) return key;
      switch ((scopeThis.token.data as TokenData).kind) {
        case TokenDataKind.Eof:
          if (explicitKey) {
            const value = Expr.init(new Null(), posLoc(scopeThis.pos), ownIntoDataStore);
            props.append(
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                key,
                value,
                { kind: MetadataKind.MNone },
              ),
            );
            continue;
          }
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        case TokenDataKind.MappingValue:
          if (explicitKey) {
            // [191] l-block-map-explicit-value ::= s-indent(n) ':' …
            if (scopeThis.token.indent !== mappingIndent || scopeThis.tabAfterIndent) {
              if (indentIsLessThan(scopeThis.token.indent, mappingIndent)) {
                // [189] e-node: the `:` belongs to an outer construct.
                const value = Expr.init(new Null(), posLoc(scopeThis.pos), ownIntoDataStore);
                props.append(
                  new Property(
                    /* initializer */ null,
                    PropertyKind.Normal,
                    /* flags */ PROPERTY_NONE,
                    /* classStaticBlock */ null,
                    /* tsDecorators */ [],
                    key,
                    value,
                    { kind: MetadataKind.MNone },
                  ),
                );
                continue;
              }
              return new ThrownParsersYamlParseError(
                (scopeThis.tabAfterIndent as boolean) ? ParseError.TabIndentation : Parser.unexpectedToken(),
              );
            }
            break;
          }
          if (keyLine !== scopeThis.token.line) return new ThrownParsersYamlParseError(ParseError.MultilineImplicitKey);
          break;
        case TokenDataKind.MappingKey:
          break;
        default:
          if (explicitKey) {
            // [189] no explicit value: the token is the next entry's key.
            const value = Expr.init(new Null(), posLoc(scopeThis.pos), ownIntoDataStore);
            props.append(
              new Property(
                /* initializer */ null,
                PropertyKind.Normal,
                /* flags */ PROPERTY_NONE,
                /* classStaticBlock */ null,
                /* tsDecorators */ [],
                key,
                value,
                { kind: MetadataKind.MNone },
              ),
            );
            continue;
          }
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      }
      const mappingValueLine = scopeThis.token.line;
      const mappingValueStart = scopeThis.token.start;
      // The next entry must start on a later line than the `:`.
      if ((scopeThis.token.data as TokenData).kind === TokenDataKind.MappingValue) previousLine = mappingValueLine;
      const scopeThisData = scopeThis.token.data as TokenData;
      let value: Expr;
      if (scopeThisData.kind === TokenDataKind.MappingKey) {
        // it's a !!set entry
        if (scopeThis.token.line === keyLine) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        value = Expr.init(new Null(), posLoc(mappingValueStart), ownIntoDataStore);
      } else {
        const parentIndent = mappingValueLine !== keyLine ? indentAdd(mappingIndent, 1) : null;
        const scan = scopeThis.scan(
          new ScanOptions(parentIndent, { kind: NodeTagKind.None }, /* firstScan */ false, /* outsideContext */ false),
        );
        if (scan instanceof ThrownParsersYamlParseError) return scan;
        const blockIndented = scopeThis.parseBlockIndented(mappingIndent, mappingValueLine, mappingValueStart, {
          kind: BlockIndentedKindTag.MapValue,
          flowPairAllowed: false,
        });
        if (blockIndented instanceof ThrownParsersYamlParseError) return blockIndented;
        value = blockIndented;
      }
      const appendEntry = scopeThis.appendEntry(props, key, value);
      if (appendEntry instanceof ThrownParsersYamlParseError) return appendEntry;
    }
    const properties = pinned(props.moveList());
    return new EObject(
      properties.moved(),
      /* commaAfterSpread */ LOC_EMPTY,
      /* isSingleLine */ false,
      /* isParenthesized */ false,
      /* wasOriginallyMacro */ false,
      /* closeBraceLoc */ LOC_EMPTY,
    );
  }

  /**
   * Appends `key: value` to `props`, expanding a `<<` merge key. A merge
   * cannot pull in a collection that is still being parsed (its properties
   * are not there yet).
   */
  appendEntry(this: Pinned<Parser>, props: Pinned<MappingProps>, key: Expr, value: Expr): true | ThrownParsersYamlParseError {
    const data = key.data;
    const isMergeKey = data.kind === DataKind.EString && storeRefAsPtr<Pinned<EString>>(data.value)!.eqlComptime(letters("<<"));
    if (isMergeKey) {
      const result = this.rejectOpenMergeSource(value);
      if (result instanceof ThrownParsersYamlParseError) return result;
      const data = value.data;
      if (data.kind === DataKind.EObject) {
        const valueObj = data.value;
        const ref = new Ref<usize>(this.mergePropsBudget);
        props.merge(vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(valueObj)!.properties), ref);
        this.mergePropsBudget = ref.value;
        return true;
      }
      if (data.kind === DataKind.EArray) {
        const valueArr = data.value;
        for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(valueArr)!.items)) {
          const data = item.data;
          if (data.kind === DataKind.EObject) {
            const itemObj = data.value;
            const rejectOpenMergeSource = this.rejectOpenMergeSource(item);
            if (rejectOpenMergeSource instanceof ThrownParsersYamlParseError) return rejectOpenMergeSource;
            const ref = new Ref<usize>(this.mergePropsBudget);
            props.merge(vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(itemObj)!.properties), ref);
            this.mergePropsBudget = ref.value;
          }
        }
        return true;
      }
    }
    props.append(
      new Property(
        /* initializer */ null,
        PropertyKind.Normal,
        /* flags */ PROPERTY_NONE,
        /* classStaticBlock */ null,
        /* tsDecorators */ [],
        key,
        value,
        { kind: MetadataKind.MNone },
      ),
    );
    return true;
  }

  rejectOpenMergeSource(this: Pinned<Parser>, node: Expr): true | ThrownParsersYamlParseError {
    // An open collection is only reachable through a cyclic alias.
    if (!this.hasCyclicAlias || !this.isOpenCollection(node)) return true;
    if (node.loc >= 0) {
      const start = node.loc;
      this.token = this.token.withStart(posFrom(start));
    }
    return new ThrownParsersYamlParseError(ParseError.CyclicMerge);
  }

  /** The `&name` at `this.token`. */
  pendingAnchor(this: Pinned<Parser>, name: StringRange, stackLeft: usize): PendingAnchor {
    "use inline";
    const { start: x, line: x2 } = this.token;
    const old = this.leastStackLeft;
    this.leastStackLeft = stackLeft;
    return new PendingAnchor(name, /* start */ x, /* line */ x2, stackLeft, /* outerLeastStackLeft */ old);
  }

  /** The stack used since `anchor` was scanned. Every anchor must come here: outer ones count it. */
  closeAnchor(this: Pinned<Parser>, anchor: PendingAnchor): usize {
    "use inline";
    const stack = Math.max(anchor.stackLeft - this.leastStackLeft, 0);
    this.leastStackLeft = Math.min(this.leastStackLeft, anchor.outerLeastStackLeft);
    return stack;
  }

  /** For an alias returned as it is: the anchors on the lines before it annotate nothing. */
  dropAnchors(this: Pinned<Parser>, props: Pinned<NodeProperties>): void {
    const all: Lasting<(PendingAnchor | null)[]> = [props.hasAnchor, props.hasMappingAnchor];
    for (const anchor of all) {
      if (anchor === null) continue;
      this.closeAnchor(anchor);
    }
  }

  bindAnchor(this: Pinned<Parser>, anchor: PendingAnchor, node: Expr): void {
    const stack = this.closeAnchor(anchor);
    this.anchors.put<typeof OfBytes3>(Utf8.keyBytes(anchor.name.slice(this.input)), [node, stack]);
  }

  /**
   * Parses a collection node: it is allocated (empty) before `body` parses
   * its entries, which are then moved into it. A node with an `anchor` sits
   * on `openCollections` meanwhile, so an alias to it from inside — a
   * cyclic alias, see `resolveAlias` — copies the same node the returned
   * `Expr` points at. The anchor itself is bound when the node completes,
   * as for any other node. `body` returning the payload rather than an
   * `Expr` is what guarantees every exit either fills the node or fails
   * the parse.
   */
  parseCollection<T extends { become(other: T): void }>(
    this: Pinned<Parser>,
    anchor: PendingAnchor | null,
    loc: Loc,
    body: (a: Pinned<Parser>) => T | ThrownParsersYamlParseError,
    allocEmpty: (loc: Loc) => [Expr, T],
  ): Expr | ThrownParsersYamlParseError {
    const [node, slot] = allocEmpty(loc);
    if (anchor === null) {
      const result = body(this);
      if (result instanceof ThrownParsersYamlParseError) return result;
      storeRefAsPtr<T>(slot)!.become(result);
      return node;
    }
    this.openCollections.push(new OpenCollection(anchor.name, node));
    const result = body(this);
    const closed = this.openCollections.length > 0 ? this.openCollections.pop() : null;
    if (result instanceof ThrownParsersYamlParseError) return result;
    storeRefAsPtr<T>(slot)!.become(result);
    this.bindAnchor(anchor, node);
    return node;
  }

  /**
   * Anchors bind when their node completes, so a name found in `anchors`
   * resolves exactly as it would without cycle support. Only a name that
   * would otherwise be unresolved is looked up among the enclosing
   * collections still being parsed (innermost first): a cyclic alias.
   */
  resolveAlias(this: Pinned<Parser>, name: StringRange): [Expr, usize] | ThrownParsersYamlParseError {
    if (this.written !== null) return [Expr.init<boolean>(false, LOC_EMPTY, booleanIntoDataStore), 0];
    const name2 = name.slice(this.input);
    const anchored = this.anchors.inner.get(Utf8.keyBytes(name2));
    if (anchored !== null) return anchored;
    const all = this.openCollections.all();
    let found: OpenCollection | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (isSame(item.anchor.slice(this.input), name2)) {
        found = item;
        break;
      }
    }
    if (found === null) return new ThrownParsersYamlParseError(ParseError.UnresolvedAlias);
    const node = found.node;
    if (this.cyclicAliases === CyclicAliases.Reject) return new ThrownParsersYamlParseError(ParseError.CyclicAlias);
    this.hasCyclicAlias = true;
    return [node, 0];
  }

  /**
   * Whether `node` is a collection enclosing the current position, i.e.
   * its entries are not there yet.
   */
  isOpenCollection(this: Pinned<Parser>, node: Expr): boolean {
    "use inline";
    const id = collectionId(node);
    if (id === null) return false;
    return this.openCollections.all().some(x => collectionId(x.node) === id);
  }

  /**
   * [185] `s-l+block-indented(n, c)` dispatch shared by the block-mapping
   * value (`:`), explicit key (`?`), and block-sequence item (`-`) paths.
   * The current token is the post-indicator token.
   *
   * Owns the property loop: anchor/tag tokens are consumed here so the
   * indent rules below re-run on what follows ([161] c-ns-properties may
   * stand alone as e-scalar when the next token belongs to the parent).
   * A second anchor or tag falls through to `_` so parse_node's
   * mapping-anchor split applies ([200] collection vs first-key).
   */
  parseBlockIndented(
    this: Pinned<Parser>,
    n: Indent,
    indicatorLine: Line,
    indicatorStart: Pos,
    kind: BlockIndentedKind,
  ): Expr | ThrownParsersYamlParseError {
    let valueTag: Token | null = null;
    let valueAnchor: PendingAnchor | null = null;
    const context = this.context;
    const inFlow = context === Context.FlowIn || context === Context.FlowKey;
    // The [196] indent dispatch below is block-semantics; in flow context
    // ([149]/[80] s-separate(n,FLOW-IN) = s-separate-lines, any indent on
    // a continuation line) it does not apply. Reached via the
    // implicit-pair fallthrough when `parseBlockMapping` is entered
    // from a flow-seq item (`["a":\nb]`).
    for (;;) {
      // [196] s-l+block-node(n) reaches content via [197] flow-in-block
      // (s-separate-lines(n+1)) or [200] block-collection. Either way a
      // token on a later line at indent ≤ n belongs to the parent —
      // properties collected so far attach to e-scalar per [161].
      // [201] seq-space: a nested block sequence may sit at indent n in
      // BLOCK-OUT, but needs n+1 in BLOCK-IN.
      if (!inFlow && this.token.line !== indicatorLine) {
        const data = this.token.data;
        const belongsToParent =
          data.kind === TokenDataKind.SequenceEntry && kind.kind !== BlockIndentedKindTag.SeqEntry
            ? indentIsLessThan(this.token.indent, n)
            : indentIsLessThanOrEqual(this.token.indent, n);
        if (belongsToParent) {
          // The post-property re-scan baked `valueTag` into a plain
          // scalar's resolution (`ScanOptions.tag`); if that scalar
          // is now abandoned to the parent, rewind to its start and
          // re-scan tag-neutral so the sibling key resolves under
          // the default schema. Only plain single-line scalars are
          // tag-resolved at scan time; quoted/block scalars ignore
          // ScanOptions.tag (and their token.start is past the
          // opening indicator, so rewind would be wrong); multiline
          // plain scalars may have advanced parser state across
          // lines that a positional rewind cannot fully restore.
          if (valueTag !== null) {
            const data = this.token.data;
            if (data.kind === TokenDataKind.Scalar && data.value.style.kind === ScalarStyleKind.Plain && !data.value.style.multiline) {
              this.pos = this.token.start;
              this.line = this.token.line;
              this.lineIndent = this.token.indent;
              // tab_after_indent is preserved: the original scan
              // recorded it for this token's leading whitespace,
              // and the re-scan (in_indent_position=false) won't
              // re-detect it since pos is already past the tab.
              const result = this.scan(ScanOptions.default());
              if (result instanceof ThrownParsersYamlParseError) return result;
            }
          }
          const result = this.propsToENode(valueTag, valueAnchor, posLoc(indicatorStart));
          if (result instanceof ThrownParsersYamlParseError) return result;
          return result;
        }
      }
      const data = this.token.data;
      matched: {
        switch (data.kind) {
          case TokenDataKind.Anchor: {
            const name = data.value;
            if (valueAnchor === null) {
              valueAnchor = this.pendingAnchor(name, remaining(this.stackCheck));
              break matched;
            }
            break;
          }
          case TokenDataKind.Tag:
            if (valueTag === null) {
              // [185] a compact construct on the indicator's line must be at
              // indent ≥ n+1 via s-indent (spaces only); tab separation
              // either leaves the token at the line's natural indent (≤ n)
              // or, when spaces preceded the tab, taints tab_after_indent.
              valueTag = this.token.clone();
              break matched;
            }
            break;
          case TokenDataKind.SequenceEntry:
          case TokenDataKind.MappingKey:
            if (this.token.line === indicatorLine && (indentIsLessThanOrEqual(this.token.indent, n) || this.tabAfterIndent))
              return new ThrownParsersYamlParseError(this.tabAfterIndent ? ParseError.TabIndentation : Parser.unexpectedToken());
            break;
          case TokenDataKind.CollectEntry:
          case TokenDataKind.SequenceEnd:
            if (kind.kind === BlockIndentedKindTag.MapValue && kind.flowPairAllowed) {
              const context = this.context;
              if (context === Context.FlowIn || context === Context.FlowKey) {
                // [149] e-node pair value in flow (`"a":,` / `"a":]`). Gated
                // on flow_pair_allowed so this only fires for [139]
                // ns-flow-seq-entry positions.
                const result = this.propsToENode(valueTag, valueAnchor, posLoc(indicatorStart));
                if (result instanceof ThrownParsersYamlParseError) return result;
                return result;
              }
            }
            break;
        }
        const result = this.parseNode(
          new ParseNodeOptions(
            /* currentMappingIndent */ n,
            /* explicitMappingKey */ kind.kind === BlockIndentedKindTag.MapExplicitKey,
            /* flowPairAllowed */ false,
            /* scannedTag */ valueTag,
            /* scannedAnchor */ valueAnchor,
          ),
        );
        if (result instanceof ThrownParsersYamlParseError) return result;
        return result;
      }
      // recorded a property — re-dispatch on what follows
      const tag: NodeTag = valueTag !== null && valueTag.data.kind === TokenDataKind.Tag ? valueTag.data.value : { kind: NodeTagKind.None };
      const result = this.scan(new ScanOptions(/* additionalParentIndent */ null, tag, /* firstScan */ false, /* outsideContext */ false));
      if (result instanceof ThrownParsersYamlParseError) return result;
    }
  }

  /**
   * [161] e-scalar with a property's tag resolved and anchor registered.
   * Used by call-site property loops when the post-property token is not
   * content for this position.
   */
  propsToENode(this: Pinned<Parser>, tag: Token | null, anchor: PendingAnchor | null, loc: Loc): Expr | ThrownParsersYamlParseError {
    const resolvedTag: NodeTag = tag !== null && tag.data.kind === TokenDataKind.Tag ? tag.data.value : { kind: NodeTagKind.None };
    const eNode = nodeTagResolveNull(resolvedTag, loc);
    if (anchor !== null) this.bindAnchor(anchor, eNode);
    return eNode;
  }

  /**
   * Charges the budget for every node reachable from `root`, once per path
   * (a node shared by two aliases under `root` counts twice, as a consumer
   * expanding the tree would visit it twice). An edge back to a collection
   * on the current path — a cyclic alias — counts as a single reference.
   */
  chargeAliasExpansion(this: Pinned<Parser>, root: Expr): true | ThrownParsersYamlParseError {
    if (collectionId(root) === null) return this.chargeAliasNode();
    // Only a document with a cyclic alias can lead the walk back to a
    // collection it is still inside of.
    const onPath: Pinned<HashMap<usize, true, AutoHashContext, typeof OfAutoHashContext26>> | null = this.hasCyclicAlias
      ? HashMap.default2<usize, true, AutoHashContext, typeof OfAutoHashContext26>(OfAutoHashContext26)
      : null;
    const stack = pinned(vecOf<Visit>([{ kind: VisitKind.Enter, value: root }]));
    while (stack.length > 0) {
      const visit = stack.pop();
      if (visit.kind !== VisitKind.Enter) {
        const id = visit.value;
        if (onPath !== null) onPath.removeUsize(id);
        continue;
      }
      const node = visit.value;
      const result = this.chargeAliasNode();
      if (result instanceof ThrownParsersYamlParseError) return result;
      const id = collectionId(node);
      if (onPath !== null && id !== null) {
        if (onPath.containsUsize(id)) continue;
        onPath.putUsize(id, true);
        stack.push({ kind: VisitKind.Exit, value: id });
      }
      const data = node.data;
      if (data.kind === DataKind.EArray) {
        const arr = data.value;
        for (const item of vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(arr)!.items)) stack.push({ kind: VisitKind.Enter, value: item });
      } else if (data.kind === DataKind.EObject) {
        const obj = data.value;
        for (const prop of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties)) {
          const key = prop.key;
          if (key !== null) stack.push({ kind: VisitKind.Enter, value: key });
          const value = prop.value;
          if (value !== null) stack.push({ kind: VisitKind.Enter, value });
        }
      }
    }
    return true;
  }

  chargeAliasNode(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    "use inline";
    if (this.written !== null) return true;
    if (this.aliasExpansionBudget < 1) return new ThrownParsersYamlParseError(ParseError.ExcessiveAliasing);
    this.aliasExpansionBudget -= 1;
    return true;
  }

  /** Walkers of the tree recurse through aliases, so an alias is charged its target's stack. */
  parseNode(this: Pinned<Parser>, opts: Pinned<ParseNodeOptions>): Expr | ThrownParsersYamlParseError {
    const stackLeft = remaining(this.stackCheck);
    if (stackLeft === 0) return new ThrownParsersYamlParseError(ParseError.StackOverflow);
    this.leastStackLeft = Math.min(this.leastStackLeft, stackLeft);
    // c-ns-properties
    const nodeProps = pinned(NodeProperties.default());
    const tag = opts.scannedTag;
    if (tag !== null) {
      const result = nodeProps.setTag(tag);
      if (result instanceof ThrownParsersYamlParseError) return result;
    }
    const anchor = opts.scannedAnchor;
    if (anchor !== null) {
      const result = nodeProps.setAnchor(anchor);
      if (result instanceof ThrownParsersYamlParseError) return result;
    }
    // labeled-switch loop on `this.token.data`: loop and re-match with
    // the new token after scanning.
    let node: Expr;
    outer: for (;;) {
      const data = this.token.data;
      switch (data.kind) {
        case TokenDataKind.Eof:
        case TokenDataKind.DocumentStart:
        case TokenDataKind.DocumentEnd:
          node = Expr.init(new Null(), posLoc(this.token.start), ownIntoDataStore);
          break outer;
        case TokenDataKind.Anchor: {
          const name = data.value;
          const result = nodeProps.setAnchor(this.pendingAnchor(name, stackLeft));
          if (result instanceof ThrownParsersYamlParseError) return result;
          const tag = nodeProps.tag();
          const scan = this.scan(
            new ScanOptions(/* additionalParentIndent */ null, tag, /* firstScan */ false, /* outsideContext */ false),
          );
          if (scan instanceof ThrownParsersYamlParseError) return scan;
          continue;
        }
        case TokenDataKind.Tag: {
          const tag = data.value;
          const result = nodeProps.setTag(this.token.clone());
          if (result instanceof ThrownParsersYamlParseError) return result;
          const scan = this.scan(
            new ScanOptions(/* additionalParentIndent */ null, tag, /* firstScan */ false, /* outsideContext */ false),
          );
          if (scan instanceof ThrownParsersYamlParseError) return scan;
          continue;
        }
        case TokenDataKind.Alias: {
          const alias = data.value;
          const { start: aliasStart, indent: aliasIndent, line: aliasLine } = this.token;
          const aliasTabAfterIndent = this.tabAfterIndent;
          const anchor = nodeProps.hasAnchor;
          if (anchor !== null) {
            if (anchor.line === aliasLine) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
          }
          const tag = nodeProps.hasTag;
          if (tag !== null) {
            if (tag.line === aliasLine) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
          }
          const result = this.resolveAlias(alias);
          if (result instanceof ThrownParsersYamlParseError) return result;
          let copy_ = result[0];
          const stack = result[1];
          if (!(stackLeft >= stack && stackLeft - stack > 0)) return new ThrownParsersYamlParseError(ParseError.StackOverflow);
          this.leastStackLeft = Math.min(stackLeft - stack, this.leastStackLeft);
          const chargeAliasExpansion = this.chargeAliasExpansion(copy_);
          if (chargeAliasExpansion instanceof ThrownParsersYamlParseError) return chargeAliasExpansion;
          // update position from the anchor node to the alias node.
          copy_ = copy_.withLoc(posLoc(aliasStart));
          const scan = this.scan(ScanOptions.default());
          if (scan instanceof ThrownParsersYamlParseError) return scan;
          if (this.token.data.kind === TokenDataKind.MappingValue) {
            if (
              indentIsLessThan(this.token.indent, aliasIndent) ||
              (opts.explicitMappingKey && aliasLine !== this.token.line && indentIsLessThanOrEqual(this.token.indent, aliasIndent))
            ) {
              node = copy_;
              break outer;
            }
            if (this.context === Context.FlowKey) {
              this.dropAnchors(nodeProps);
              return copy_;
            }
            // [192] implicit key sits at s-indent(n) (spaces only).
            if (aliasTabAfterIndent) {
              const context = this.context as Context;
              if (context === Context.BlockOut || context === Context.BlockIn)
                return new ThrownParsersYamlParseError(ParseError.TabIndentation);
            }
            const currentMappingIndent = opts.currentMappingIndent;
            if (currentMappingIndent !== null) {
              if (currentMappingIndent === aliasIndent) {
                this.dropAnchors(nodeProps);
                return copy_;
              }
            }
            // [154] ns-s-implicit-yaml-key uses s-separate-in-line
            // (same line only); [145] in flow-map uses s-separate
            // (spans lines, per yaml-test-suite 4MUZ etc.),
            // handled by the FlowKey return above.
            if (aliasLine !== this.token.line && !opts.explicitMappingKey)
              return new ThrownParsersYamlParseError(ParseError.MultilineImplicitKey);
            // [147] flow-map value is ns-flow-node, not a pair.
            // [147] flow-map value is ns-flow-node, not a pair.
            // [147] flow-map value is ns-flow-node, not a pair.
            // [147] flow-map value is ns-flow-node, not a pair.
            // Return the bare scalar; the leftover `:` reaches the
            // caller's [140] check. The cmi==scalar_indent path
            // above already handles the same-line case; this
            // covers the multiline-property case where they
            // diverge.
            if ((this.context as Context) === Context.FlowIn && !opts.flowPairAllowed) {
              this.dropAnchors(nodeProps);
              return copy_;
            }
            const blockMappingAnchor = nodeProps.takeBlockMappingAnchor(aliasLine);
            if (blockMappingAnchor instanceof ThrownParsersYamlParseError) return blockMappingAnchor;
            const map = this.parseBlockMapping(blockMappingAnchor, copy_, aliasStart, aliasIndent, aliasLine, opts.flowPairAllowed);
            if (map instanceof ThrownParsersYamlParseError) return map;
            return map;
          }
          node = copy_;
          break outer;
        }
        case TokenDataKind.SequenceStart: {
          const { start: sequenceStart, indent: sequenceIndent, line: sequenceLine } = this.token;
          const sequenceTabAfterIndent = this.tabAfterIndent;
          const made = pinned(this.maybeInJsonKey(opts.flowPairAllowed));
          let seq: Expr;
          try {
            const key = made.target.parseFlowSequence(nodeProps.takeFlowNodeAnchor(sequenceLine));
            if (key instanceof ThrownParsersYamlParseError) return key;
            seq = key;
          } finally {
            made.drop();
          }
          if (this.token.data.kind === TokenDataKind.MappingValue) {
            if (
              indentIsLessThan(this.token.indent, sequenceIndent) ||
              (opts.explicitMappingKey && sequenceLine !== this.token.line && indentIsLessThanOrEqual(this.token.indent, sequenceIndent))
            ) {
              node = seq;
              break outer;
            }
            if (this.context === Context.FlowKey) {
              node = seq;
              break outer;
            }
            // [192] implicit key sits at s-indent(n) (spaces only).
            if (sequenceTabAfterIndent) {
              const context = this.context;
              if (context === Context.BlockOut || context === Context.BlockIn)
                return new ThrownParsersYamlParseError(ParseError.TabIndentation);
            }
            const currentMappingIndent = opts.currentMappingIndent;
            if (currentMappingIndent !== null) {
              if (currentMappingIndent === sequenceIndent) {
                node = seq;
                break outer;
              }
            }
            if (sequenceLine !== this.token.line && !opts.explicitMappingKey)
              return new ThrownParsersYamlParseError(ParseError.MultilineImplicitKey);
            if (this.context === Context.FlowIn && !opts.flowPairAllowed) {
              node = seq;
              break outer;
            }
            const blockMappingAnchor = nodeProps.takeBlockMappingAnchor(sequenceLine);
            if (blockMappingAnchor instanceof ThrownParsersYamlParseError) return blockMappingAnchor;
            const map = this.parseBlockMapping(blockMappingAnchor, seq, sequenceStart, sequenceIndent, sequenceLine, opts.flowPairAllowed);
            if (map instanceof ThrownParsersYamlParseError) return map;
            return map;
          }
          node = seq;
          break outer;
        }
        case TokenDataKind.CollectEntry:
        case TokenDataKind.SequenceEnd:
        case TokenDataKind.MappingEnd:
          if (nodeProps.hasAnchorOrTag()) {
            node = Expr.init(new Null(), posLoc(this.pos), ownIntoDataStore);
            break outer;
          }
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        case TokenDataKind.SequenceEntry: {
          const anchorLine = nodeProps.anchorLine();
          if (anchorLine !== null) {
            if (anchorLine === this.token.line) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
          }
          const tagLine = nodeProps.tagLine();
          if (tagLine !== null) {
            if (tagLine === this.token.line) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
          }
          const old = nodeProps.hasAnchor;
          nodeProps.hasAnchor = null as PendingAnchor | null;
          const key = this.parseBlockSequence(old);
          if (key instanceof ThrownParsersYamlParseError) return key;
          node = key;
          break outer;
        }
        case TokenDataKind.MappingStart: {
          const { start: mappingStart, indent: mappingIndent, line: mappingLine } = this.token;
          const mappingTabAfterIndent = this.tabAfterIndent;
          const made = pinned(this.maybeInJsonKey(opts.flowPairAllowed));
          let seq: Expr;
          try {
            const key = made.target.parseFlowMapping(nodeProps.takeFlowNodeAnchor(mappingLine));
            if (key instanceof ThrownParsersYamlParseError) return key;
            seq = key;
          } finally {
            made.drop();
          }
          if (this.token.data.kind === TokenDataKind.MappingValue) {
            if (
              indentIsLessThan(this.token.indent, mappingIndent) ||
              (opts.explicitMappingKey && mappingLine !== this.token.line && indentIsLessThanOrEqual(this.token.indent, mappingIndent))
            ) {
              node = seq;
              break outer;
            }
            if (this.context === Context.FlowKey) {
              node = seq;
              break outer;
            }
            // [192] implicit key sits at s-indent(n) (spaces only).
            if (mappingTabAfterIndent) {
              const context = this.context;
              if (context === Context.BlockOut || context === Context.BlockIn)
                return new ThrownParsersYamlParseError(ParseError.TabIndentation);
            }
            const currentMappingIndent = opts.currentMappingIndent;
            if (currentMappingIndent !== null) {
              if (currentMappingIndent === mappingIndent) {
                node = seq;
                break outer;
              }
            }
            if (mappingLine !== this.token.line && !opts.explicitMappingKey)
              return new ThrownParsersYamlParseError(ParseError.MultilineImplicitKey);
            if (this.context === Context.FlowIn && !opts.flowPairAllowed) {
              node = seq;
              break outer;
            }
            const blockMappingAnchor = nodeProps.takeBlockMappingAnchor(mappingLine);
            if (blockMappingAnchor instanceof ThrownParsersYamlParseError) return blockMappingAnchor;
            const parentMap = this.parseBlockMapping(
              blockMappingAnchor,
              seq,
              mappingStart,
              mappingIndent,
              mappingLine,
              opts.flowPairAllowed,
            );
            if (parentMap instanceof ThrownParsersYamlParseError) return parentMap;
            node = parentMap;
            break outer;
          }
          node = seq;
          break outer;
        }
        case TokenDataKind.MappingKey: {
          const context = this.context;
          if (context === Context.FlowIn || context === Context.FlowKey) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
          // [195] each `?` sits at s-indent(n) (spaces only).
          if (this.tabAfterIndent) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
          const { start: mappingStart, indent: mappingIndent, line: mappingLine } = this.token;
          // A subsequent key of the enclosing mapping, which takes
          // it from the `:`.
          if (opts.currentMappingIndent === mappingIndent) {
            const key = this.parseBlockExplicitKey(mappingStart, mappingIndent, mappingLine);
            if (key instanceof ThrownParsersYamlParseError) return key;
            return key;
          }
          // The first key of a new mapping. The mapping's node exists
          // before its key is parsed so the key may alias it.
          const flowPairAllowed = opts.flowPairAllowed;
          const old = nodeProps.hasAnchor;
          nodeProps.hasAnchor = null as PendingAnchor | null;
          const result = this.parseCollection<EObject>(
            old,
            posLoc(mappingStart),
            p => {
              const key = p.parseBlockExplicitKey(mappingStart, mappingIndent, mappingLine);
              if (key instanceof ThrownParsersYamlParseError) return key;
              const blockMappingEntries = p.parseBlockMappingEntries(key, mappingIndent, mappingLine, flowPairAllowed);
              if (blockMappingEntries instanceof ThrownParsersYamlParseError) return blockMappingEntries;
              return blockMappingEntries;
            },
            objectAllocEmpty,
          );
          if (result instanceof ThrownParsersYamlParseError) return result;
          node = result;
          break outer;
        }
        case TokenDataKind.MappingValue: {
          if (this.context === Context.FlowKey) {
            node = Expr.init(new Null(), posLoc(this.token.start), ownIntoDataStore);
            break outer;
          }
          // [195] block `:` (e-node key) sits at s-indent(n) only.
          if (this.tabAfterIndent && this.context !== Context.FlowIn) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
          const currentMappingIndent = opts.currentMappingIndent;
          if (currentMappingIndent !== null) {
            if (currentMappingIndent === this.token.indent) {
              node = Expr.init(new Null(), posLoc(this.token.start), ownIntoDataStore);
              break outer;
            }
          }
          // [200]/[193] split: a property on the `:` line is the
          // e-node key's (`!!str : x` → key ""); on a prior line
          // it is the [200] block-collection's. Only the key's tag
          // affects resolution.
          const colonLine = this.token.line;
          const keyTag: NodeTag = nodeProps.tagLine() === colonLine ? nodeProps.takeTag() : { kind: NodeTagKind.None };
          const firstKey = nodeTagResolveNull(keyTag, posLoc(this.token.start));
          const anchors = nodeProps.takeImplicitKeyAnchors(colonLine);
          if (anchors instanceof ThrownParsersYamlParseError) return anchors;
          const keyAnchor = anchors.keyAnchor;
          if (keyAnchor !== null) this.bindAnchor(keyAnchor, firstKey);
          const mapping = this.parseBlockMapping(
            anchors.mappingAnchor,
            firstKey,
            this.token.start,
            this.token.indent,
            colonLine,
            opts.flowPairAllowed,
          );
          if (mapping instanceof ThrownParsersYamlParseError) return mapping;
          node = mapping;
          break outer;
        }
        case TokenDataKind.Scalar: {
          const { start: scalarStart, indent: scalarIndent, line: scalarLine } = this.token;
          const scalarTabAfterIndent = this.tabAfterIndent;
          const tokenData = this.token.data;
          this.token = this.token.withData({ kind: TokenDataKind.Eof });
          if (tokenData.kind !== TokenDataKind.Scalar) unreachable();
          const scalar = tokenData.value;
          const canBeJsonKey = scalar.style.kind === ScalarStyleKind.Quoted && opts.flowPairAllowed;
          {
            using made = pinned(this.maybeInJsonKey(canBeJsonKey));
            const tag = nodeProps.tag();
            const scan = made.target.scan(
              new ScanOptions(/* additionalParentIndent */ null, tag, /* firstScan */ false, /* outsideContext */ true),
            );
            if (scan instanceof ThrownParsersYamlParseError) return scan;
          }
          if (this.token.data.kind === TokenDataKind.MappingValue) {
            // this might be the start of a new object with an implicit key
            if (
              indentIsLessThan(this.token.indent, scalarIndent) ||
              (opts.explicitMappingKey && scalarLine !== this.token.line && indentIsLessThanOrEqual(this.token.indent, scalarIndent))
            ) {
              // `:` belongs to an outer construct (e.g. the
              // explicit-value indicator after `? - a` or
              // `? sky\n: blue`). This scalar is not a key.
              node = nodeScalarToExpr(scalar.data, scalarStart, this.input);
              break outer;
            }
            // [192] ns-l-block-map-implicit-entry: the key is at
            // s-indent(n) (spaces only). A tab between s-indent
            // and the key means it cannot be a sibling block-map
            // entry; in compact position ([185]) it cannot be the
            // compact mapping's first key either.
            if (scalarTabAfterIndent) {
              const context = this.context;
              if (context === Context.BlockOut || context === Context.BlockIn)
                return new ThrownParsersYamlParseError(ParseError.TabIndentation);
            }
            const currentMappingIndent = opts.currentMappingIndent;
            if (currentMappingIndent !== null) {
              if (currentMappingIndent === scalarIndent) {
                // 3
                node = nodeScalarToExpr(scalar.data, scalarStart, this.input);
                break outer;
              }
            }
            if (this.context === Context.FlowKey) {
              // 1
              node = nodeScalarToExpr(scalar.data, scalarStart, this.input);
              break outer;
            }
            if (scalarLine !== this.token.line && !opts.explicitMappingKey)
              return new ThrownParsersYamlParseError(ParseError.MultilineImplicitKey);
            if (this.context === Context.FlowIn && !opts.flowPairAllowed) {
              node = nodeScalarToExpr(scalar.data, scalarStart, this.input);
              break outer;
            }
            const implicitKey = nodeScalarToExpr(scalar.data, scalarStart, this.input);
            const anchors = nodeProps.takeImplicitKeyAnchors(scalarLine);
            if (anchors instanceof ThrownParsersYamlParseError) return anchors;
            const keyAnchor = anchors.keyAnchor;
            if (keyAnchor !== null) this.bindAnchor(keyAnchor, implicitKey);
            const mapping = this.parseBlockMapping(
              anchors.mappingAnchor,
              implicitKey,
              scalarStart,
              scalarIndent,
              scalarLine,
              opts.flowPairAllowed,
            );
            if (mapping instanceof ThrownParsersYamlParseError) return mapping;
            return mapping;
          }
          node = nodeScalarToExpr(scalar.data, scalarStart, this.input);
          break outer;
        }
        case TokenDataKind.Directive:
          // Only reachable when a flow `?` appears in a position
          // where ns-flow-pair is not allowed (e.g. as a flow-map
          // value, or after another `?`). Both parse_flow_mapping
          // and parse_flow_sequence intercept `?` themselves for
          // the legitimate paths.
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        case TokenDataKind.Reserved:
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      }
    }
    // Whatever was not claimed above belongs to `node`.
    const nodePropsTag = nodeProps.tag();
    const hasAnchor = nodeProps.hasAnchor;
    const { hasMappingAnchor, hasMappingTag } = nodeProps;
    if (hasMappingAnchor !== null) {
      // for the error position
      this.token = this.token.withStart(hasMappingAnchor.start);
      return new ThrownParsersYamlParseError(ParseError.MultipleAnchors);
    }
    if (hasMappingTag !== null) {
      this.token = hasMappingTag;
      return new ThrownParsersYamlParseError(ParseError.MultipleTags);
    }
    const resolved = node.data.kind === DataKind.ENull ? nodeTagResolveNull(nodePropsTag, node.loc) : node;
    if (hasAnchor !== null) this.bindAnchor(hasAnchor, resolved);
    return resolved;
  }

  next(this: Pinned<Parser>): u8 {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return this.input[pos];
    return Utf8.NUL;
  }

  foldLines(this: Pinned<Parser>): usize {
    let total: usize = 0;
    // labeled-switch loop
    let c: u32 = wide(this.next());
    for (;;) {
      switch (c) {
        case 13:
          if (wide(this.peek(1)) === 10) this.inc(1);
          c = 10;
          continue;
        case 10:
          total++;
          this.newline();
          this.inc(1);
          c = wide(this.next());
          continue;
        case 32: {
          let indent: Indent = indentFrom(1);
          this.inc(1);
          while (wide(this.next()) === 32) {
            this.inc(1);
            indent = indentInc(indent, 1);
          }
          this.lineIndent = indent;
          if (wide(this.next()) === 9) this.tabAfterIndent = true;
          this.skipSWhite();
          c = wide(this.next());
          continue;
        }
        case 9:
          // there's no indentation, but we still skip the whitespace
          this.tabAfterIndent = true;
          this.inc(1);
          this.skipSWhite();
          c = wide(this.next());
          continue;
        default:
          return total;
      }
    }
  }

  /**
   * Skips the units before the first NUL, line break or `isSpecial` unit, leaving out the
   * whitespace they end with: what follows it decides whether it is content.
   */
  skipScalarText(this: Pinned<Parser>, isSpecial: (a: u32) => boolean): void {
    const off = this.pos;
    let len: usize = 0;
    const all = this.input;
    const count = all.length - off;
    outer: for (let i = 0; i < count; i++) {
      const unit = all[off + i];
      const c = wide(unit);
      matched: {
        switch (c) {
          case 0:
          case 10:
          case 13:
            break outer;
          case 32:
          case 9:
            break matched;
        }
        if (isSpecial(c)) break;
        len = i + 1;
      }
    }
    this.inc(len);
  }

  stringBuilder(this: Pinned<Parser>): StringBuilder {
    const x = pinned(this.whitespaceBuf.taken());
    return new StringBuilder(this.input, x.moved(), { kind: YamlStringKind.Range, value: new StringRange(POS_ZERO, POS_ZERO) });
  }

  scanPlainScalar(this: Pinned<Parser>, opts: ScanOptions): Token | ThrownParsersYamlParseError {
    const ctx = pinned(
      new ScalarResolverCtx(
        /* strBuilder */ this.stringBuilder(),
        /* resolved */ false,
        /* scalar */ null,
        opts.tag,
        /* resolvedScalarLen */ 0,
        /* start */ this.pos,
        this.line,
        this.lineIndent,
        /* multiline */ false,
      ),
    );
    // labeled-switch loop
    let c: u32 = wide(this.next());
    for (;;) {
      switch (c) {
        case 0:
          if (!this.isEof()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          // continue (whitespace already stripped)
          // end here. this is the start of a new value.
          return ctx.done(this);
        case 45:
          // [203] c-directives-end is line-starting at column 0.
          if (
            this.isAtLineStart() &&
            this.lineIndent === INDENT_NONE &&
            this.remainStartsWith(Utf8.literal(letters("---"))) &&
            this.isAnyOrEofAt(Utf8.literal(letters(" \t\n\r")), 3)
          )
            return ctx.done(this);
          if (!ctx.resolved && ctx.strBuilder.len() === 0) {
            ctx.appendSource(this, 45, this.pos);
            this.inc(1);
            ctx.tryResolveNumber(this, FirstChar.Negative);
            c = wide(this.next());
            continue;
          }
          ctx.appendSource(this, 45, this.pos);
          this.inc(1);
          c = wide(this.next());
          continue;
        case 46:
          if (
            this.isAtLineStart() &&
            this.lineIndent === INDENT_NONE &&
            this.remainStartsWith(Utf8.literal(letters("..."))) &&
            this.isAnyOrEofAt(Utf8.literal(letters(" \t\n\r")), 3)
          )
            return ctx.done(this);
          if (!ctx.resolved && ctx.strBuilder.len() === 0) {
            const wide2 = wide(this.peek(1));
            if (wide2 === 110 || wide2 === 78 || wide2 === 105 || wide2 === 73) {
              ctx.appendSource(this, 46, this.pos);
              this.inc(1);
              ctx.tryResolveNumber(this, FirstChar.Dot);
              c = wide(this.next());
              continue;
            }
            ctx.tryResolveNumber(this, FirstChar.Other);
            c = wide(this.next());
            continue;
          }
          ctx.appendSource(this, 46, this.pos);
          this.inc(1);
          c = wide(this.next());
          continue;
        case 58: {
          if (this.isSWhiteOrBCharOrEofAt(1)) return ctx.done(this);
          const context = this.context;
          if (!(context === Context.BlockOut || context === Context.BlockIn)) {
            // [130] `:` is ns-plain-char only when followed by
            // ns-plain-safe(c); in flow context that excludes
            // c-flow-indicator.
            switch (wide(this.peek(1))) {
              case 44:
              case 91:
              case 93:
              case 123:
              case 125:
                return ctx.done(this);
            }
          }
          ctx.appendSource(this, 58, this.pos);
          this.inc(1);
          c = wide(this.next());
          continue;
        }
        case 35:
          if (
            this.isAtLineStart() ||
            holdsFor(wide(this.input[posSub(this.pos, 1)]), wide2 => wide2 === 32 || wide2 === 9 || wide2 === 13 || wide2 === 10)
          )
            return ctx.done(this);
          ctx.appendSource(this, 35, this.pos);
          this.inc(1);
          c = wide(this.next());
          continue;
        case 44:
        case 91:
        case 93:
        case 123:
        case 125: {
          const context = this.context;
          if (!(context === Context.BlockIn || context === Context.BlockOut)) return ctx.done(this);
          const c2 = this.next();
          ctx.appendSource(this, c2, this.pos);
          this.inc(1);
          c = wide(this.next());
          continue;
        }
        case 32:
        case 9: {
          const c2 = this.next();
          ctx.appendSourceWhitespace(c2, this.pos);
          this.inc(1);
          c = wide(this.next());
          continue;
        }
        case 13:
          if (wide(this.peek(1)) === 10) this.inc(1);
          c = 10;
          continue;
        case 10: {
          this.newline();
          this.inc(1);
          const lines = this.foldLines();
          const blockIndent = this.blockIndent;
          if (blockIndent !== null) {
            if (!(indentCmp(this.lineIndent, blockIndent) > 0)) return ctx.done(this);
          }
          // clear the leading whitespace before the newline.
          ctx.strBuilder.clearWhitespace();
          if (lines === 0 && !this.isEof()) ctx.appendWhitespace(32);
          ctx.appendWhitespaceNTimes(10, lines);
          c = wide(this.next());
          continue;
        }
        default: {
          const c2 = this.next();
          if (ctx.resolved || ctx.strBuilder.len() !== 0) {
            const start = this.pos;
            this.inc(1);
            ctx.appendSource(this, c2, start);
            const off = this.pos;
            const context = this.context as Context;
            if (context === Context.BlockIn || context === Context.BlockOut) {
              this.skipScalarText((c: u32): boolean => {
                if (c === 58 || c === 35) return true;
                return false;
              });
            } else {
              this.skipScalarText((c: u32): boolean => {
                switch (c) {
                  case 58:
                  case 35:
                  case 44:
                  case 91:
                  case 93:
                  case 123:
                  case 125:
                    return true;
                  default:
                    return false;
                }
              });
            }
            ctx.strBuilder.extendSource(off, this.pos);
            c = wide(this.next());
            continue;
          }
          // first non-whitespace
          // TODO: make more better
          switch (c) {
            case 110: {
              const nStart = this.pos;
              this.inc(1);
              if (this.remainStartsWith(Utf8.literal(letters("ull")))) {
                ctx.resolve({ kind: NodeScalarKind.Null }, nStart, Utf8.literal(letters("null")));
                this.inc(3);
                c = wide(this.next());
                continue;
              }
              ctx.appendSource(this, c2, nStart);
              c = wide(this.next());
              continue;
            }
            case 78: {
              const nStart = this.pos;
              this.inc(1);
              if (this.remainStartsWith(Utf8.literal(letters("ull")))) {
                ctx.resolve({ kind: NodeScalarKind.Null }, nStart, Utf8.literal(letters("Null")));
                this.inc(3);
                c = wide(this.next());
                continue;
              }
              if (this.remainStartsWith(Utf8.literal(letters("ULL")))) {
                ctx.resolve({ kind: NodeScalarKind.Null }, nStart, Utf8.literal(letters("NULL")));
                this.inc(3);
                c = wide(this.next());
                continue;
              }
              ctx.appendSource(this, c2, nStart);
              c = wide(this.next());
              continue;
            }
            case 126: {
              const start = this.pos;
              this.inc(1);
              ctx.resolve({ kind: NodeScalarKind.Null }, start, Utf8.literal(letters("~")));
              c = wide(this.next());
              continue;
            }
            case 116: {
              const tStart = this.pos;
              this.inc(1);
              if (this.remainStartsWith(Utf8.literal(letters("rue")))) {
                ctx.resolve({ kind: NodeScalarKind.Boolean, value: true }, tStart, Utf8.literal(letters("true")));
                this.inc(3);
                c = wide(this.next());
                continue;
              }
              ctx.appendSource(this, c2, tStart);
              c = wide(this.next());
              continue;
            }
            case 84: {
              const tStart = this.pos;
              this.inc(1);
              if (this.remainStartsWith(Utf8.literal(letters("rue")))) {
                ctx.resolve({ kind: NodeScalarKind.Boolean, value: true }, tStart, Utf8.literal(letters("True")));
                this.inc(3);
                c = wide(this.next());
                continue;
              }
              if (this.remainStartsWith(Utf8.literal(letters("RUE")))) {
                ctx.resolve({ kind: NodeScalarKind.Boolean, value: true }, tStart, Utf8.literal(letters("TRUE")));
                this.inc(3);
                c = wide(this.next());
                continue;
              }
              ctx.appendSource(this, c2, tStart);
              c = wide(this.next());
              continue;
            }
            case 102: {
              const fStart = this.pos;
              this.inc(1);
              if (this.remainStartsWith(Utf8.literal(letters("alse")))) {
                ctx.resolve({ kind: NodeScalarKind.Boolean, value: false }, fStart, Utf8.literal(letters("false")));
                this.inc(4);
                c = wide(this.next());
                continue;
              }
              ctx.appendSource(this, c2, fStart);
              c = wide(this.next());
              continue;
            }
            case 70: {
              const fStart = this.pos;
              this.inc(1);
              if (this.remainStartsWith(Utf8.literal(letters("alse")))) {
                ctx.resolve({ kind: NodeScalarKind.Boolean, value: false }, fStart, Utf8.literal(letters("False")));
                this.inc(4);
                c = wide(this.next());
                continue;
              }
              if (this.remainStartsWith(Utf8.literal(letters("ALSE")))) {
                ctx.resolve({ kind: NodeScalarKind.Boolean, value: false }, fStart, Utf8.literal(letters("FALSE")));
                this.inc(4);
                c = wide(this.next());
                continue;
              }
              ctx.appendSource(this, c2, fStart);
              c = wide(this.next());
              continue;
            }
            case 45:
              ctx.appendSource(this, 45, this.pos);
              this.inc(1);
              ctx.tryResolveNumber(this, FirstChar.Negative);
              c = wide(this.next());
              continue;
            case 43:
              ctx.appendSource(this, 43, this.pos);
              this.inc(1);
              ctx.tryResolveNumber(this, FirstChar.Positive);
              c = wide(this.next());
              continue;
            case 48:
            case 49:
            case 50:
            case 51:
            case 52:
            case 53:
            case 54:
            case 55:
            case 56:
            case 57:
              ctx.tryResolveNumber(this, FirstChar.Other);
              c = wide(this.next());
              continue;
            case 46: {
              const wide2 = wide(this.peek(1));
              if (wide2 === 110 || wide2 === 78 || wide2 === 105 || wide2 === 73) {
                ctx.appendSource(this, 46, this.pos);
                this.inc(1);
                ctx.tryResolveNumber(this, FirstChar.Dot);
                c = wide(this.next());
                continue;
              }
              ctx.tryResolveNumber(this, FirstChar.Other);
              c = wide(this.next());
              continue;
            }
            default: {
              const start = this.pos;
              this.inc(1);
              ctx.appendSource(this, c2, start);
              c = wide(this.next());
              continue;
            }
          }
        }
      }
    }
  }

  scanBlockHeader(this: Pinned<Parser>): [IndentIndicator, Chomp] | ThrownParsersYamlParseError {
    let indentIndicator: IndentIndicator | null = null;
    let chomp: Chomp | null = null;
    // labeled-switch loop
    let c: u32 = wide(this.next());
    for (;;) {
      switch (c) {
        case 0:
          if (!this.isEof()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          return [indentIndicator ?? INDENT_INDICATOR_DEFAULT, chomp ?? CHOMP_DEFAULT];
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
          if (indentIndicator !== null) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          indentIndicator = indentIndicatorFromRaw((c - 48) >>> 0);
          this.inc(1);
          c = wide(this.next());
          continue;
        case 45:
          if (chomp !== null) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          chomp = Chomp.Strip;
          this.inc(1);
          c = wide(this.next());
          continue;
        case 43:
          if (chomp !== null) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          chomp = Chomp.Keep;
          this.inc(1);
          c = wide(this.next());
          continue;
        case 32:
        case 9:
          this.inc(1);
          this.skipSWhite();
          if (wide(this.next()) === 35) {
            const start = this.pos;
            this.inc(1);
            while (!this.isBCharOrEof()) {
              if (wide(this.next()) === 0) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
              this.inc(1);
            }
            this.noteWritten(SourceTokenKind.Comment, start);
          }
          c = wide(this.next());
          continue;
        case 13:
          if (wide(this.peek(1)) === 10) this.inc(1);
          c = 10;
          continue;
        case 10:
          // the first newline is always excluded from a literal
          this.newline();
          this.inc(1);
          if (wide(this.next()) === 9) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
          return [indentIndicator ?? INDENT_INDICATOR_DEFAULT, chomp ?? CHOMP_DEFAULT];
        default:
          // tab for indentation
          return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
      }
    }
  }

  scanAutoIndentedLiteralScalar(
    this: Pinned<Parser>,
    indentIndicator: IndentIndicator,
    chomp: Chomp,
    folded: boolean,
    start: Pos,
    line: Line,
  ): Token | ThrownParsersYamlParseError {
    let explicitIndent: Indent | null;
    if (indentIndicator === IndentIndicator.Auto) {
      explicitIndent = null;
    } else {
      const parent = this.blockIndent ?? 0;
      explicitIndent = indentFrom(parent + indentIndicator);
    }
    const ctx = pinned(
      new LiteralScalarCtx(
        chomp,
        /* leadingNewlines */ 0,
        /* text */ new Buf(),
        start,
        /* contentIndent */ explicitIndent ?? INDENT_NONE,
        /* maxLeadingIndent */ INDENT_NONE,
        line,
        folded,
        explicitIndent !== null,
        /* prevMoreIndented */ false,
        /* curMoreIndented */ false,
      ),
    );
    // Phase 1: find content_indent and first non-ws char
    // labeled-switch loop
    let consumedIndentThisLine: boolean = false;
    let contentIndent: usize;
    let first: u32;
    outer: for (;;) {
      const c = wide(this.next());
      switch (c) {
        case 0:
          if (!this.isEof()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          // Official yaml-test-suite JEF9/02: trailing indentation
          // at EOF without a final break counts as one trailing
          // empty line for chomping (matches eemeli/yaml + js-yaml).
          if (consumedIndentThisLine) ctx.leadingNewlines++;
          if (explicitIndent === null) ctx.contentIndent = this.lineIndent;
          return ctx.done();
        case 13:
          if (wide(this.peek(1)) === 10) this.inc(1);
          this.newline();
          this.inc(1);
          if (wide(this.next()) === 9) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
          ctx.leadingNewlines++;
          consumedIndentThisLine = false;
          continue;
        case 10:
          // fallthrough to '\n' handling
          this.newline();
          this.inc(1);
          if (wide(this.next()) === 9) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
          ctx.leadingNewlines++;
          consumedIndentThisLine = false;
          continue;
        case 32: {
          let indent: Indent = indentFrom(1);
          this.inc(1);
          if (explicitIndent !== null) {
            while (indentIsLessThan(indent, explicitIndent) && wide(this.next()) === 32) {
              const ref = new Ref<usize>(indent);
              ref.value = indentInc(ref.value, 1);
              indent = ref.value;
              this.inc(1);
            }
            this.lineIndent = indent;
            if (!indentIsLessThan(indent, explicitIndent)) consumedIndentThisLine = true;
            const wide2 = wide(this.next());
            if (wide2 === 0 || wide2 === 10 || wide2 === 13) continue;
            contentIndent = explicitIndent;
            first = wide(this.next());
            break outer;
          }
          consumedIndentThisLine = true;
          while (wide(this.next()) === 32) {
            const ref = new Ref<usize>(indent);
            ref.value = indentInc(ref.value, 1);
            indent = ref.value;
            this.inc(1);
          }
          if (indentIsLessThan(ctx.maxLeadingIndent, indent)) ctx.maxLeadingIndent = indent;
          this.lineIndent = indent;
          continue;
        }
        default:
          if (explicitIndent !== null) {
            contentIndent = explicitIndent;
            first = c;
            break outer;
          }
          contentIndent = this.lineIndent;
          first = c;
          break outer;
      }
    }
    ctx.contentIndent = contentIndent;
    ctx.curMoreIndented = first === 32 || first === 9;
    if (first === 9) this.tabAfterIndent = true;
    // A line is part of the body iff its indentation is >= content_indent
    // and strictly > the parent block's indent. Collapse both into one
    // bound so the per-character body loop does a single comparison.
    const b = this.blockIndent;
    const minIndent = b !== null ? indentFrom(Math.max(contentIndent, b + 1)) : contentIndent;
    // Phase 2: scan body
    // labeled-switch loop with nested `newlines:` switch
    let c: u32 = first;
    for (;;) {
      switch (c) {
        case 0:
          if (!this.isEof()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          return ctx.done();
        case 13:
          if (wide(this.peek(1)) === 10) this.inc(1);
          c = 10;
          continue;
        case 10:
          ctx.leadingNewlines++;
          this.newline();
          this.inc(1);
          // nested newlines: switch
          outer2: for (;;) {
            const nc = wide(this.next());
            switch (nc) {
              case 13:
                if (wide(this.peek(1)) === 10) this.inc(1);
                ctx.leadingNewlines++;
                this.newline();
                this.inc(1);
                if (wide(this.next()) === 9) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
                continue;
              case 10:
                // fall into '\n'
                ctx.leadingNewlines++;
                this.newline();
                this.inc(1);
                if (wide(this.next()) === 9) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
                continue;
              case 32: {
                let indent: Indent = indentFrom(0);
                while (indentIsLessThan(indent, ctx.contentIndent) && wide(this.next()) === 32) {
                  const ref = new Ref<usize>(indent);
                  ref.value = indentInc(ref.value, 1);
                  indent = ref.value;
                  this.inc(1);
                }
                this.lineIndent = indent;
                const nc = wide(this.next());
                ctx.curMoreIndented = nc === 32 || nc === 9;
                if (nc === 9) this.tabAfterIndent = true;
                c = nc;
                break outer2;
              }
              default:
                ctx.curMoreIndented = nc === 9;
                if (nc === 9) this.tabAfterIndent = true;
                c = nc;
                break outer2;
            }
          }
          continue;
        case 45: {
          if (
            this.isAtLineStart() &&
            this.lineIndent === INDENT_NONE &&
            this.remainStartsWith(Utf8.literal(letters("---"))) &&
            this.isAnyOrEofAt(Utf8.literal(letters(" \t\n\r")), 3)
          )
            return ctx.done();
          if (indentIsLessThan(this.lineIndent, minIndent)) return ctx.done();
          const result = ctx.append(45);
          if (result instanceof ThrownParsersYamlParseError) return result;
          this.inc(1);
          c = wide(this.next());
          continue;
        }
        case 46: {
          if (
            this.isAtLineStart() &&
            this.lineIndent === INDENT_NONE &&
            this.remainStartsWith(Utf8.literal(letters("..."))) &&
            this.isAnyOrEofAt(Utf8.literal(letters(" \t\n\r")), 3)
          )
            return ctx.done();
          if (indentIsLessThan(this.lineIndent, minIndent)) return ctx.done();
          const result = ctx.append(46);
          if (result instanceof ThrownParsersYamlParseError) return result;
          this.inc(1);
          c = wide(this.next());
          continue;
        }
        default: {
          if (indentIsLessThan(this.lineIndent, minIndent)) return ctx.done();
          const unit = this.next();
          const result = ctx.append(unit);
          if (result instanceof ThrownParsersYamlParseError) return result;
          this.inc(1);
          const rest = cut(this.input, this.pos);
          const len =
            positionFrom(0, rest.length, i => {
              const unit = rest[i];
              const unitWide = wide(unit);
              return unitWide === 0 || unitWide === 10 || unitWide === 13;
            }) ?? rest.length;
          ctx.text.add(cut(rest, 0, len));
          this.inc(len);
          c = wide(this.next());
          continue;
        }
      }
    }
  }

  scanLiteralScalar(this: Pinned<Parser>): Token | ThrownParsersYamlParseError {
    const { pos: start, line } = this;
    const result = this.scanBlockHeader();
    if (result instanceof ThrownParsersYamlParseError) return result;
    const [indentIndicator, chomp] = result;
    const result2 = this.scanAutoIndentedLiteralScalar(indentIndicator, chomp, false, start, line);
    this.whitespaceBuf.length = 0;
    if (result2 instanceof ThrownParsersYamlParseError) return result2;
    return result2;
  }

  scanFoldedScalar(this: Pinned<Parser>): Token | ThrownParsersYamlParseError {
    const { pos: start, line } = this;
    const result = this.scanBlockHeader();
    if (result instanceof ThrownParsersYamlParseError) return result;
    const [indentIndicator, chomp] = result;
    const scanAutoIndentedLiteralScalar = this.scanAutoIndentedLiteralScalar(indentIndicator, chomp, true, start, line);
    if (scanAutoIndentedLiteralScalar instanceof ThrownParsersYamlParseError) return scanAutoIndentedLiteralScalar;
    return scanAutoIndentedLiteralScalar;
  }

  scanSingleQuotedScalar(this: Pinned<Parser>): Token | ThrownParsersYamlParseError {
    const start = this.pos;
    const { line: scalarLine, lineIndent: scalarIndent } = this;
    const text = pinned(new Buf());
    // labeled-switch loop
    for (;;) {
      const c = wide(this.next());
      switch (c) {
        case 0:
          return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        case 46:
          if (this.isAtLineStart() && this.remainStartsWith(Utf8.literal(letters("..."))) && this.isSWhiteOrBCharAt(3))
            return new ThrownParsersYamlParseError(ParseError.UnexpectedDocumentEnd);
          text.push(46);
          this.inc(1);
          break;
        case 45:
          if (this.isAtLineStart() && this.remainStartsWith(Utf8.literal(letters("---"))) && this.isSWhiteOrBCharAt(3))
            return new ThrownParsersYamlParseError(ParseError.UnexpectedDocumentStart);
          text.push(45);
          this.inc(1);
          break;
        case 13:
        case 10: {
          this.newline();
          this.inc(1);
          const lines = this.foldLines();
          if (lines === 0) {
            text.push(32);
          } else {
            for (let i = 0; i < lines; i++) text.push(10);
          }
          const blockIndent = this.blockIndent;
          if (blockIndent !== null) {
            if (indentIsLessThanOrEqual(this.lineIndent, blockIndent))
              return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          }
          break;
        }
        case 32:
        case 9: {
          const off = this.pos;
          this.inc(1);
          this.skipSWhite();
          if (!this.isBChar()) text.add(this.slice(off, this.pos));
          break;
        }
        case 39:
          this.inc(1);
          if (wide(this.next()) === 39) {
            text.push(39);
            this.inc(1);
            continue;
          }
          return Token.scalar(
            new ScalarInit(
              start,
              scalarIndent,
              scalarLine,
              /* resolved */ new TokenScalar(
                { kind: NodeScalarKind.String, value: { kind: YamlStringKind.List, value: text } },
                { kind: ScalarStyleKind.Quoted },
              ),
            ),
          );
        default: {
          text.push(this.next());
          this.inc(1);
          const off = this.pos;
          this.skipScalarText((c: u32): boolean => c === 39);
          if (this.pos !== off) text.add(this.slice(off, this.pos));
        }
      }
    }
  }

  scanDoubleQuotedScalar(this: Pinned<Parser>): Token | ThrownParsersYamlParseError {
    const start = this.pos;
    const { line: scalarLine, lineIndent: scalarIndent } = this;
    const text = pinned(new Buf());
    // labeled-switch loop
    for (;;) {
      const c = wide(this.next());
      switch (c) {
        case 0:
          return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        case 46:
          if (this.isAtLineStart() && this.remainStartsWith(Utf8.literal(letters("..."))) && this.isSWhiteOrBCharAt(3))
            return new ThrownParsersYamlParseError(ParseError.UnexpectedDocumentEnd);
          text.push(46);
          this.inc(1);
          break;
        case 45:
          if (this.isAtLineStart() && this.remainStartsWith(Utf8.literal(letters("---"))) && this.isSWhiteOrBCharAt(3))
            return new ThrownParsersYamlParseError(ParseError.UnexpectedDocumentStart);
          text.push(45);
          this.inc(1);
          break;
        case 13:
        case 10: {
          this.newline();
          this.inc(1);
          const lines = this.foldLines();
          if (lines === 0) {
            text.push(32);
          } else {
            for (let i = 0; i < lines; i++) text.push(10);
          }
          const blockIndent = this.blockIndent;
          if (blockIndent !== null) {
            if (indentIsLessThanOrEqual(this.lineIndent, blockIndent))
              return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          }
          break;
        }
        case 32:
        case 9: {
          const off = this.pos;
          this.inc(1);
          this.skipSWhite();
          if (!this.isBChar()) text.add(this.slice(off, this.pos));
          break;
        }
        case 34:
          this.inc(1);
          return Token.scalar(
            new ScalarInit(
              start,
              scalarIndent,
              scalarLine,
              /* resolved */ new TokenScalar(
                { kind: NodeScalarKind.String, value: { kind: YamlStringKind.List, value: text } },
                { kind: ScalarStyleKind.Quoted },
              ),
            ),
          );
        case 92:
          this.inc(1);
          switch (wide(this.next())) {
            case 13:
            case 10: {
              this.newline();
              this.inc(1);
              const lines = this.foldLines();
              const blockIndent = this.blockIndent;
              if (blockIndent !== null) {
                if (indentIsLessThanOrEqual(this.lineIndent, blockIndent))
                  return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
              }
              for (let i = 0; i < lines; i++) text.push(10);
              this.skipSWhite();
              continue;
            }
            case 32:
              // escaped whitespace
              text.push(32);
              break;
            case 9:
              text.push(9);
              break;
            case 48:
              text.push(Utf8.NUL);
              break;
            case 97:
              text.push(7);
              break;
            case 98:
              text.push(8);
              break;
            case 116:
              text.push(9);
              break;
            case 110:
              text.push(10);
              break;
            case 118:
              text.push(11);
              break;
            case 102:
              text.push(12);
              break;
            case 114:
              text.push(13);
              break;
            case 101:
              text.push(27);
              break;
            case 34:
              text.push(34);
              break;
            case 47:
              text.push(47);
              break;
            case 92:
              text.push(92);
              break;
            case 78:
              switch (Utf8.KIND) {
                case EncodingKind.Utf8:
                  text.add(Utf8.literal(SCAN_DOUBLE_QUOTED_SCALAR_TABLE).asSlice());
                  break;
                case EncodingKind.Utf16:
                  text.push(Utf8.unitFromU16(133));
                  break;
                default:
                  return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
              }
              break;
            case 95:
              switch (Utf8.KIND) {
                case EncodingKind.Utf8:
                  text.add(Utf8.literal(SCAN_DOUBLE_QUOTED_SCALAR_TABLE_2).asSlice());
                  break;
                case EncodingKind.Utf16:
                  text.push(Utf8.unitFromU16(160));
                  break;
                default:
                  return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
              }
              break;
            case 76:
              switch (Utf8.KIND) {
                case EncodingKind.Utf8:
                  text.add(Utf8.literal(BYTES_226_128_168).asSlice());
                  break;
                case EncodingKind.Utf16:
                  text.push(Utf8.unitFromU16(8232));
                  break;
                default:
                  return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
              }
              break;
            case 80:
              switch (Utf8.KIND) {
                case EncodingKind.Utf8:
                  text.add(Utf8.literal(BYTES_226_128_169).asSlice());
                  break;
                case EncodingKind.Utf16:
                  text.push(Utf8.unitFromU16(8233));
                  break;
                default:
                  return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
              }
              break;
            case 120: {
              const result = this.decodeHexCodePoint(Escape.X, text);
              if (result instanceof ThrownParsersYamlParseError) return result;
              break;
            }
            case 117: {
              const result = this.decodeHexCodePoint(Escape.LowerU, text);
              if (result instanceof ThrownParsersYamlParseError) return result;
              break;
            }
            case 85: {
              const result = this.decodeHexCodePoint(Escape.UpperU, text);
              if (result instanceof ThrownParsersYamlParseError) return result;
              break;
            }
            default:
              return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          }
          this.inc(1);
          break;
        default: {
          text.push(this.next());
          this.inc(1);
          const off = this.pos;
          this.skipScalarText((c: u32): boolean => {
            if (c === 34 || c === 92) return true;
            return false;
          });
          if (this.pos !== off) text.add(this.slice(off, this.pos));
        }
      }
    }
  }

  readHexDigits(this: Pinned<Parser>, count: u8): u32 | ThrownParsersYamlParseError {
    let value: u32 = 0;
    for (let i = 0; i < count; i++) {
      this.inc(1);
      const digit = wide(this.next());
      const num = hexDigitValueU32(digit);
      if (num === null) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
      value = ((Math.imul(value, 16) >>> 0) + num) >>> 0;
    }
    return value;
  }

  decodeHexCodePoint(this: Pinned<Parser>, escape: Escape, text: Pinned<Buf>): true | ThrownParsersYamlParseError {
    const result = this.readHexDigits(escape);
    if (result instanceof ThrownParsersYamlParseError) return result;
    let cp: u32 = result;
    if (cp > 0x10ffff) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    if (this.written !== null) return true;
    // JSON encodes supplementary code points as a `\uD8xx\uDCxx` surrogate
    // pair; YAML 1.2 is a JSON superset. Lone surrogates remain an error.
    if (cp >= 55296 && cp <= 57343) {
      if (escape !== Escape.LowerU || !u16IsLead(cp & 0xffff) || wide(this.peek(1)) !== 92 || wide(this.peek(2)) !== 117)
        return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
      this.inc(2);
      const low = this.readHexDigits(4 + 0);
      if (low instanceof ThrownParsersYamlParseError) return low;
      if (!u16IsTrail(low & 0xffff)) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
      cp = u16GetSupplementary(cp & 0xffff, low & 0xffff);
    }
    switch (Utf8.KIND) {
      case EncodingKind.Utf8: {
        const ch_ = fromU32(cp);
        if (ch_ === null) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        const buf = zeros(4);
        const length = storeWtf8(buf, ch_);
        const s = latin1(buf.subarray(0, length));
        for (let i = 0; i < s.length; i++) {
          const b = s.charCodeAt(i);
          text.push(Utf8.ch(b));
        }
        break;
      }
      case EncodingKind.Utf16:
        if (cp < 0x10000) {
          text.push(Utf8.unitFromU16(cp & 0xffff));
        } else {
          const [hi, lo]: [u16, u16] = encodeSurrogatePair(cp);
          text.push(Utf8.unitFromU16(hi));
          text.push(Utf8.unitFromU16(lo));
        }
        break;
      default:
        if (cp > 255) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        text.push(Utf8.ch(cp));
        break;
    }
    return true;
  }

  scanTagProperty(this: Pinned<Parser>): Token | ThrownParsersYamlParseError {
    const start = this.pos;
    // already at '!'
    this.inc(1);
    switch (wide(this.next())) {
      case 0:
      case 32:
      case 9:
      case 10:
      case 13:
        // c-non-specific-tag / primary tag handle
        return Token.tag(new TagInit(start, this.lineIndent, this.line, { kind: NodeTagKind.NonSpecific }));
      case 60: {
        // c-verbatim-tag
        this.inc(1);
        let prefix: StringRange;
        if (wide(this.next()) === 33) {
          this.inc(1);
          const range = this.stringRange();
          this.skipNsUriChars();
          prefix = stringRangeStartEnd(range, this.pos);
        } else {
          const len = this.isNsTagChar();
          if (len !== null) {
            const range = this.stringRange();
            this.inc(len);
            this.skipNsUriChars();
            prefix = stringRangeStartEnd(range, this.pos);
          } else {
            return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          }
        }
        const result = this.trySkipChar(62);
        if (result instanceof ThrownParsersYamlParseError) return result;
        return Token.tag(new TagInit(start, this.lineIndent, this.line, { kind: NodeTagKind.Verbatim, value: prefix }));
      }
      case 33: {
        // c-ns-shorthand-tag / secondary tag handle
        this.inc(1);
        const range = this.stringRange();
        const result = this.trySkipNsTagChars();
        if (result instanceof ThrownParsersYamlParseError) return result;
        // s-separate
        switch (wide(this.next())) {
          case 0:
          case 32:
          case 9:
          case 13:
          case 10:
            break;
          case 44:
          case 91:
          case 93:
          case 123:
          case 125: {
            const context = this.context;
            if (context === Context.BlockOut || context === Context.BlockIn)
              return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
            break;
          }
          default:
            return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        }
        const shorthand = stringRangeStartEnd(range, this.pos);
        const tag = this.shorthandToTag(shorthand);
        return Token.tag(new TagInit(start, this.lineIndent, this.line, tag));
      }
      default: {
        // c-ns-shorthand-tag / named tag handle
        let range: StringRangeStart = this.stringRange();
        const off = range;
        const result = this.trySkipNsWordChars();
        if (result instanceof ThrownParsersYamlParseError) return result;
        let handleOrShorthand: StringRange = stringRangeStartEnd(range, this.pos);
        if (wide(this.next()) === 33) {
          this.inc(1);
          if (!this.tagHandles.inner.containsKeyBytes(Utf8.keyBytes(handleOrShorthand.slice(this.input)))) {
            this.pos = off;
            return new ThrownParsersYamlParseError(ParseError.UnresolvedTagHandle);
          }
          range = this.stringRange();
          const skipNsTagChars = this.trySkipNsTagChars();
          if (skipNsTagChars instanceof ThrownParsersYamlParseError) return skipNsTagChars;
          const shorthand = stringRangeStartEnd(range, this.pos);
          return Token.tag(new TagInit(start, this.lineIndent, this.line, { kind: NodeTagKind.Unknown, value: shorthand }));
        }
        // primary
        this.skipNsTagChars();
        handleOrShorthand = new StringRange(off, this.pos);
        const tag = this.shorthandToTag(handleOrShorthand);
        return Token.tag(new TagInit(start, this.lineIndent, this.line, tag));
      }
    }
  }

  shorthandToTag(this: Pinned<Parser>, shorthand: StringRange): NodeTag {
    const s = shorthand.slice(this.input);
    if (eqAscii(s, letters("bool"))) return { kind: NodeTagKind.Bool };
    if (eqAscii(s, letters("int"))) return { kind: NodeTagKind.Int };
    if (eqAscii(s, letters("float"))) return { kind: NodeTagKind.Float };
    if (eqAscii(s, letters("null"))) return { kind: NodeTagKind.Null };
    if (eqAscii(s, letters("str"))) return { kind: NodeTagKind.Str };
    return { kind: NodeTagKind.Unknown, value: shorthand };
  }

  scan(this: Pinned<Parser>, opts: ScanOptions): true | ThrownParsersYamlParseError {
    // ScanCtx state inlined
    let countIndentation: boolean = opts.firstScan || opts.additionalParentIndent !== null;
    // Tracks whether we are still in leading whitespace (after a newline
    // or after an indicator with additional_parent_indent), so a tab at
    // this position can taint `tabAfterIndent`. Unlike count_indentation
    // it stays true through the space arm.
    let inIndentPosition = countIndentation;
    if (inIndentPosition) this.tabAfterIndent = false;
    let additionalParentIndent: Indent | null = opts.additionalParentIndent;
    const previousTokenLine = this.token.line;
    // labeled-switch loop with `inline` whitespace dispatch.
    // We loop on `Enc::wide(this.next())` and break with the resulting token.
    let token: Token;
    outer: for (;;) {
      const c = wide(this.next());
      switch (c) {
        case 0: {
          // [1] c-printable excludes U+0000. `next()` returns NUL as
          // the EOF sentinel, so a literal NUL in the input must be
          // rejected here rather than silently ending the stream.
          if (!this.isEof()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          const start = this.pos;
          token = Token.eof(this.tokenInit(start));
          break outer;
        }
        case 45: {
          const start = this.pos;
          // [203] c-directives-end is line-starting at column 0.
          // `line_indent == 0` is the line's indent, true everywhere
          // on a column-0 line; is_at_line_start() (pos ==
          // line_start_pos) confirms we are at the actual start.
          if (
            this.isAtLineStart() &&
            this.lineIndent === INDENT_NONE &&
            this.remainStartsWith(Utf8.literal(letters("---"))) &&
            this.isSWhiteOrBCharOrEofAt(3)
          ) {
            this.inc(3);
            token = Token.documentStart(this.tokenInit(start));
            break outer;
          }
          // scanPlainScalar
          switch (wide(this.peek(1))) {
            case 0:
            case 10:
            case 13:
            case 32:
            case 9: {
              this.inc(1);
              const context = this.context;
              if (!(context === Context.BlockOut || context === Context.BlockIn)) {
                this.token = this.token.withStart(start);
                return new ThrownParsersYamlParseError(Parser.unexpectedToken());
              }
              token = Token.sequenceEntry(this.tokenInit(start));
              break outer;
            }
            case 44:
            case 93:
            case 91:
            case 125:
            case 123: {
              // scanPlainScalar
              const context = this.context;
              if (context === Context.FlowIn || context === Context.FlowKey) {
                this.inc(1);
                this.token = Token.sequenceEntry(this.tokenInit(start));
                return new ThrownParsersYamlParseError(Parser.unexpectedToken());
              }
              break;
            }
          }
          const result = this.scanPlainScalar(opts);
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 46: {
          const start = this.pos;
          if (
            this.isAtLineStart() &&
            this.lineIndent === INDENT_NONE &&
            this.remainStartsWith(Utf8.literal(letters("..."))) &&
            this.isSWhiteOrBCharOrEofAt(3)
          ) {
            this.inc(3);
            token = Token.documentEnd(this.tokenInit(start));
            break outer;
          }
          const result = this.scanPlainScalar(opts);
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 63: {
          const start = this.pos;
          switch (wide(this.peek(1))) {
            case 0:
            case 32:
            case 9:
            case 10:
            case 13:
              this.inc(1);
              token = Token.mappingKey(this.tokenInit(start));
              break outer;
            case 44:
            case 93:
            case 91:
            case 125:
            case 123: {
              const context = this.context;
              if (!(context === Context.BlockIn || context === Context.BlockOut)) {
                this.inc(1);
                token = Token.mappingKey(this.tokenInit(start));
                break outer;
              }
              break;
            }
          }
          const result = this.scanPlainScalar(opts);
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 58: {
          const start = this.pos;
          switch (wide(this.peek(1))) {
            case 0:
            case 32:
            case 9:
            case 10:
            case 13:
              this.inc(1);
              token = Token.mappingValue(this.tokenInit(start));
              break outer;
            case 44:
            case 93:
            case 91:
            case 125:
            case 123: {
              const context = this.context;
              if (!(context === Context.BlockIn || context === Context.BlockOut)) {
                this.inc(1);
                token = Token.mappingValue(this.tokenInit(start));
                break outer;
              }
              break;
            }
            default: {
              const context = this.context;
              if (!(context === Context.BlockIn || context === Context.BlockOut || context === Context.FlowIn)) {
                this.inc(1);
                token = Token.mappingValue(this.tokenInit(start));
                break outer;
              }
            }
          }
          const result = this.scanPlainScalar(opts);
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 44: {
          const start = this.pos;
          const context = this.context;
          if (context === Context.FlowIn || context === Context.FlowKey) {
            this.inc(1);
            token = Token.collectEntry(this.tokenInit(start));
            break outer;
          }
          const result = this.scanPlainScalar(opts);
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 91: {
          const start = this.pos;
          this.inc(1);
          token = Token.sequenceStart(this.tokenInit(start));
          break outer;
        }
        case 93: {
          const start = this.pos;
          this.inc(1);
          token = Token.sequenceEnd(this.tokenInit(start));
          break outer;
        }
        case 123: {
          const start = this.pos;
          this.inc(1);
          token = Token.mappingStart(this.tokenInit(start));
          break outer;
        }
        case 125: {
          const start = this.pos;
          this.inc(1);
          token = Token.mappingEnd(this.tokenInit(start));
          break outer;
        }
        case 35: {
          const start = this.pos;
          if (!this.isAtLineStart()) {
            const x = wide(this.input[start - 1]);
            if (!(x === 32 || x === 9 || x === 10 || x === 13)) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
          }
          this.inc(1);
          while (!this.isBCharOrEof()) {
            if (wide(this.next()) === 0) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
            this.inc(1);
          }
          this.noteWritten(SourceTokenKind.Comment, start);
          continue;
        }
        case 38: {
          const start = this.pos;
          this.inc(1);
          const range = this.stringRange();
          const result = this.trySkipNsAnchorChars();
          if (result instanceof ThrownParsersYamlParseError) return result;
          const anchor = Token.anchor(new AnchorInit(start, this.lineIndent, this.line, /* name */ stringRangeStartEnd(range, this.pos)));
          switch (wide(this.next())) {
            case 0:
            case 32:
            case 9:
            case 10:
            case 13:
              token = anchor;
              break outer;
            case 44:
            case 93:
            case 91:
            case 125:
            case 123: {
              const context = this.context;
              if (!(context === Context.BlockIn || context === Context.BlockOut)) {
                token = anchor;
                break outer;
              }
              break;
            }
          }
          // TODO: prove this is unreachable
          return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        }
        case 42: {
          const start = this.pos;
          this.inc(1);
          const range = this.stringRange();
          const result = this.trySkipNsAnchorChars();
          if (result instanceof ThrownParsersYamlParseError) return result;
          const alias = Token.alias(new AnchorInit(start, this.lineIndent, this.line, /* name */ stringRangeStartEnd(range, this.pos)));
          switch (wide(this.next())) {
            case 0:
            case 32:
            case 9:
            case 10:
            case 13:
              token = alias;
              break outer;
            case 44:
            case 93:
            case 91:
            case 125:
            case 123: {
              const context = this.context;
              if (!(context === Context.BlockIn || context === Context.BlockOut)) {
                token = alias;
                break outer;
              }
              break;
            }
          }
          return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        }
        case 33: {
          const result = this.scanTagProperty();
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 124: {
          const start = this.pos;
          const context = this.context;
          if (context === Context.BlockOut || context === Context.BlockIn) {
            const indicatorIndent = this.lineIndent;
            this.inc(1);
            const result = this.scanLiteralScalar();
            if (result instanceof ThrownParsersYamlParseError) return result;
            let tok = result;
            // Token.indent for a block scalar is the
            // indicator's s-indent, not the auto-detected
            // content indent — keeps belongs_to_parent and
            // other indent comparisons consistent across
            // scalar kinds.
            tok = tok.withIndent(indicatorIndent);
            token = tok;
            break outer;
          }
          this.token = this.token.withStart(start);
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        }
        case 62: {
          const start = this.pos;
          const context = this.context;
          if (context === Context.BlockOut || context === Context.BlockIn) {
            const indicatorIndent = this.lineIndent;
            this.inc(1);
            const result = this.scanFoldedScalar();
            if (result instanceof ThrownParsersYamlParseError) return result;
            let tok = result;
            tok = tok.withIndent(indicatorIndent);
            token = tok;
            break outer;
          }
          this.token = this.token.withStart(start);
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        }
        case 39: {
          this.inc(1);
          const result = this.scanSingleQuotedScalar();
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 34: {
          this.inc(1);
          const result = this.scanDoubleQuotedScalar();
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
        case 37: {
          const start = this.pos;
          this.inc(1);
          token = Token.directive(this.tokenInit(start));
          break outer;
        }
        case 64:
        case 96: {
          const start = this.pos;
          this.inc(1);
          this.token = Token.reserved(this.tokenInit(start));
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
        }
        case 13:
          // ScanCtx.scanWhitespace inlined.
          if (wide(this.peek(1)) === 10) this.inc(1);
          countIndentation = true;
          inIndentPosition = true;
          additionalParentIndent = null;
          this.newline();
          this.inc(1);
          continue;
        case 10:
          // fallthrough to '\n'
          countIndentation = true;
          inIndentPosition = true;
          additionalParentIndent = null;
          this.newline();
          this.inc(1);
          continue;
        case 32: {
          let total: usize = 1;
          this.inc(1);
          while (wide(this.next()) === 32) {
            this.inc(1);
            total++;
          }
          if (countIndentation) {
            const parentIndent = additionalParentIndent ?? 0;
            this.lineIndent = indentFrom(total + parentIndent);
          }
          countIndentation = false;
          continue;
        }
        case 9:
          if (countIndentation && additionalParentIndent === null && this.context === Context.BlockIn)
            return new ThrownParsersYamlParseError(ParseError.TabIndentation);
          if (inIndentPosition) {
            // [63] s-indent is spaces only. A tab here is
            // s-separate-in-line — valid before [197]
            // flow-in-block content, but not before a [185]
            // compact construct or a sibling block entry. The
            // parser-side checks distinguish; here we record the
            // taint and drop additional_parent_indent (so the
            // resulting token's indent is what the *spaces*
            // reached, not column-based).
            this.tabAfterIndent = true;
            additionalParentIndent = null;
          }
          countIndentation = false;
          this.inc(1);
          continue;
        default: {
          const result = this.scanPlainScalar(opts);
          if (result instanceof ThrownParsersYamlParseError) return result;
          token = result;
          break outer;
        }
      }
    }
    this.token = token;
    if (this.written !== null) this.noteWrittenToken();
    const context = this.context;
    if (!(context === Context.BlockOut || context === Context.BlockIn)) {
      const blockIndent = this.blockIndent;
      if (blockIndent !== null) {
        const holds =
          !opts.outsideContext &&
          this.token.line !== previousTokenLine &&
          indentIsLessThanOrEqual(this.token.indent, blockIndent) &&
          !(this.token.data.kind === TokenDataKind.SequenceEnd || this.token.data.kind === TokenDataKind.MappingEnd);
        if (holds) return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      }
    }
    return true;
  }

  /**
   * Lists a token from `start` to the cursor, in the place of one that starts there too: that has been scanned again.
   * The comment behind the header of a block scalar has been listed before the scalar.
   */
  noteWritten(this: Pinned<Parser>, kind: SourceTokenKind, start: Pos): void {
    const start2 = start >>> 0;
    const end = this.pos >>> 0;
    const token = new SourceToken(kind, start2, end);
    const tokens = this.written;
    if (tokens !== null) {
      const all = tokens.all();
      const x = tokens.length;
      let count = 0;
      for (let i = all.length - 1; i >= 0; i--) {
        if (all[i].start < start2) break;
        count++;
      }
      const at = x - count;
      if (at < tokens.length && tokens.room[at].start === start2) {
        tokens.room[at] = token;
        return;
      }
      tokens.insert(at, token);
    }
  }

  /** Lists the token that has been scanned, and takes from it what it means. */
  noteWrittenToken(this: Pinned<Parser>): void {
    "use cold";
    let start: Pos = this.token.start;
    const data = this.token.data;
    let kind: SourceTokenKind;
    switch (data.kind) {
      case TokenDataKind.Eof:
      case TokenDataKind.Reserved:
        return;
      case TokenDataKind.SequenceEntry:
        kind = SourceTokenKind.SequenceEntry;
        break;
      case TokenDataKind.MappingKey:
        kind = SourceTokenKind.MappingKey;
        break;
      case TokenDataKind.MappingValue:
        kind = SourceTokenKind.MappingValue;
        break;
      case TokenDataKind.CollectEntry:
        kind = SourceTokenKind.CollectEntry;
        break;
      case TokenDataKind.SequenceStart:
        kind = SourceTokenKind.SequenceStart;
        break;
      case TokenDataKind.SequenceEnd:
        kind = SourceTokenKind.SequenceEnd;
        break;
      case TokenDataKind.MappingStart:
        kind = SourceTokenKind.MappingStart;
        break;
      case TokenDataKind.MappingEnd:
        kind = SourceTokenKind.MappingEnd;
        break;
      case TokenDataKind.Anchor:
        kind = SourceTokenKind.Anchor;
        break;
      case TokenDataKind.Alias:
        kind = SourceTokenKind.Alias;
        break;
      case TokenDataKind.Tag: {
        let tag = data.value;
        tag = { kind: NodeTagKind.None } as NodeTag;
        this.token = this.token.withData({ kind: TokenDataKind.Tag, value: tag });
        kind = SourceTokenKind.Tag;
        break;
      }
      case TokenDataKind.Directive:
        kind = SourceTokenKind.Directive;
        break;
      case TokenDataKind.DocumentStart:
        kind = SourceTokenKind.DocumentStart;
        break;
      case TokenDataKind.DocumentEnd:
        kind = SourceTokenKind.DocumentEnd;
        break;
      case TokenDataKind.Scalar: {
        let scalar: TokenScalar = data.value;
        scalar = scalar.withData({ kind: NodeScalarKind.Boolean, value: true });
        this.token = this.token.withData({ kind: TokenDataKind.Scalar, value: scalar });
        if (scalar.style.kind !== ScalarStyleKind.Plain) start = posSub(start, 1);
        kind = SourceTokenKind.Scalar;
        break;
      }
    }
    this.noteWritten(kind, start);
  }

  isChar(this: Pinned<Parser>, ch_: u8): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return behaviorEq(this.input[pos], ch_);
    return false;
  }

  trySkipChar(this: Pinned<Parser>, ch_: u8): true | ThrownParsersYamlParseError {
    if (!this.isChar(ch_)) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    this.inc(1);
    return true;
  }

  isNsWordChar(this: Pinned<Parser>): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isNsWordChar(this.input[pos]);
    return false;
  }

  /** ns-char */
  isNsChar(this: Pinned<Parser>): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isNsChar(this.input[pos]);
    return false;
  }

  skipNsChars(this: Pinned<Parser>): void {
    while (this.isNsChar()) this.inc(1);
  }

  trySkipNsChars(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    "use inline";
    if (!this.isNsChar()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    this.skipNsChars();
    return true;
  }

  isNsTagChar(this: Pinned<Parser>): u8 | null {
    return isNsTagChar(this.remain());
  }

  skipNsTagChars(this: Pinned<Parser>): void {
    for (let len: u8 | null = this.isNsTagChar(); len !== null; len = this.isNsTagChar()) this.inc(len);
  }

  trySkipNsTagChars(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    const firstLen = this.isNsTagChar();
    if (firstLen === null) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    this.inc(firstLen);
    for (let len: u8 | null = this.isNsTagChar(); len !== null; len = this.isNsTagChar()) this.inc(len);
    return true;
  }

  isNsAnchorChar(this: Pinned<Parser>): boolean {
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isNsAnchorChar(this.input[pos]);
    return false;
  }

  trySkipNsAnchorChars(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    if (!this.isNsAnchorChar()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    this.inc(1);
    while (this.isNsAnchorChar()) this.inc(1);
    return true;
  }

  /**
   * s-l-comments
   * positions `pos` on the next newline, or eof.
   */
  trySkipToNewLine(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    let whitespace: boolean = false;
    if (this.isSWhite()) {
      whitespace = true;
      this.skipSWhite();
    }
    if (this.isChar(35)) {
      if (!whitespace) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
      const start = this.pos;
      this.inc(1);
      while (!this.isBCharOrEof()) {
        if (wide(this.next()) === 0) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
        this.inc(1);
      }
      this.noteWritten(SourceTokenKind.Comment, start);
    }
    if (posIsLessThan(this.pos, this.input.length) && !this.isChar(10) && !this.isChar(13))
      return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    return true;
  }

  isSWhiteOrBCharOrEofAt(this: Pinned<Parser>, n: usize): boolean {
    const pos = posAdd(this.pos, n);
    if (posIsLessThan(pos, this.input.length)) {
      const c = wide(this.input[pos]);
      return c === 32 || c === 9 || c === 10 || c === 13;
    }
    return true;
  }

  /**
   * True iff `this.pos` is at column 0 — i.e., start of input or
   * immediately after a b-break. Used by [203]/[204] doc-marker
   * recognition (which is line-starting, not just `line_indent == 0`).
   */
  isAtLineStart(this: Pinned<Parser>): boolean {
    return this.pos === this.lineStartPos;
  }

  isSWhiteOrBCharAt(this: Pinned<Parser>, n: usize): boolean {
    const pos = posAdd(this.pos, n);
    if (posIsLessThan(pos, this.input.length)) {
      const c = wide(this.input[pos]);
      return c === 32 || c === 9 || c === 10 || c === 13;
    }
    return false;
  }

  isAnyOrEofAt(this: Pinned<Parser>, values: Pinned<EncLit>, n: usize): boolean {
    const pos = posAdd(this.pos, n);
    if (posIsLessThan(pos, this.input.length)) {
      const c = this.input[pos];
      return indexOfChar(values.asRef(), c) !== null;
    }
    return true;
  }

  isEof(this: Pinned<Parser>): boolean {
    return !posIsLessThan(this.pos, this.input.length);
  }

  isBChar(this: Pinned<Parser>): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isBChar(this.input[pos]);
    return false;
  }

  isBCharOrEof(this: Pinned<Parser>): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isBChar(this.input[pos]);
    return true;
  }

  isSWhite(this: Pinned<Parser>): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isSWhite(this.input[pos]);
    return false;
  }

  isSWhiteAt(this: Pinned<Parser>, n: usize): boolean {
    const pos = posAdd(this.pos, n);
    if (posIsLessThan(pos, this.input.length)) return isSWhite(this.input[pos]);
    return false;
  }

  skipSWhite(this: Pinned<Parser>): void {
    while (this.isSWhite()) this.inc(1);
  }

  trySkipSWhite(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    if (!this.isSWhite()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    while (this.isSWhite()) this.inc(1);
    return true;
  }

  isNsDecDigit(this: Pinned<Parser>): boolean {
    "use inline";
    const pos = this.pos;
    if (posIsLessThan(pos, this.input.length)) return isNsDecDigit(this.input[pos]);
    return false;
  }

  skipNsDecDigits(this: Pinned<Parser>): void {
    while (this.isNsDecDigit()) this.inc(1);
  }

  trySkipNsDecDigits(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    "use inline";
    if (!this.isNsDecDigit()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    this.skipNsDecDigits();
    return true;
  }

  skipNsWordChars(this: Pinned<Parser>): void {
    while (this.isNsWordChar()) this.inc(1);
  }

  trySkipNsWordChars(this: Pinned<Parser>): true | ThrownParsersYamlParseError {
    "use inline";
    if (!this.isNsWordChar()) return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
    this.skipNsWordChars();
    return true;
  }

  isNsUriChar(this: Pinned<Parser>): boolean {
    return isNsUriChar(this.remain());
  }

  skipNsUriChars(this: Pinned<Parser>): void {
    "use inline";
    while (this.isNsUriChar()) this.inc(1);
  }

  stringRange(this: Pinned<Parser>): StringRangeStart {
    return this.pos;
  }
}

function parserParseFlowSequenceEntries(self: Pinned<Parser>): EArray | ThrownParsersYamlParseError {
  const seq = pinned(astAllocVec<Expr>());
  {
    // The scan after `]` is outside of `FlowIn`.
    using scope = pinned(self.inContext(Context.FlowIn));
    const this_ = scope.target;
    const result = this_.scan(ScanOptions.default());
    if (result instanceof ThrownParsersYamlParseError) return result;
    while (this_.token.data.kind !== TokenDataKind.SequenceEnd) {
      const data = this_.token.data as TokenData;
      let item: Expr;
      if (data.kind === TokenDataKind.MappingKey) {
        // [150] ns-flow-pair ::= '?' s-separate ns-flow-map-explicit-entry
        const pairStart = this_.token.start;
        const key = this_.parseFlowExplicitKey();
        if (key instanceof ThrownParsersYamlParseError) return key;
        const data2 = this_.token.data as TokenData;
        let value: Expr;
        if (data2.kind === TokenDataKind.MappingValue) {
          const scan = this_.scan(ScanOptions.default());
          if (scan instanceof ThrownParsersYamlParseError) return scan;
          const data = this_.token.data as TokenData;
          if (data.kind === TokenDataKind.CollectEntry || data.kind === TokenDataKind.SequenceEnd) {
            value = Expr.init(new Null(), posLoc(this_.token.start), ownIntoDataStore);
          } else {
            // [147] the value is ns-flow-node; threading the
            // value's own indent as current_mapping_indent
            // makes the Scalar arm's cmi==scalar_indent check
            // return the bare scalar instead of consuming a
            // trailing `: …` as a nested mapping.
            const node = this_.parseNode(
              new ParseNodeOptions(
                this_.token.indent,
                /* explicitMappingKey */ false,
                /* flowPairAllowed */ false,
                /* scannedTag */ null,
                /* scannedAnchor */ null,
              ),
            );
            if (node instanceof ThrownParsersYamlParseError) return node;
            value = node;
          }
        } else {
          value = Expr.init(new Null(), posLoc(this_.token.start), ownIntoDataStore);
        }
        const props = pinned(MappingProps.init());
        const appendEntry = this_.appendEntry(props, key, value);
        if (appendEntry instanceof ThrownParsersYamlParseError) return appendEntry;
        const properties = pinned(props.moveList());
        item = Expr.init(
          new EObject(
            properties.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            /* isSingleLine */ false,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBraceLoc */ LOC_EMPTY,
          ),
          posLoc(pairStart),
          ownIntoDataStore,
        );
      } else {
        const node = this_.parseNode(
          new ParseNodeOptions(
            /* currentMappingIndent */ null,
            /* explicitMappingKey */ false,
            /* flowPairAllowed */ true,
            /* scannedTag */ null,
            /* scannedAnchor */ null,
          ),
        );
        if (node instanceof ThrownParsersYamlParseError) return node;
        item = node;
      }
      seq.push(item);
      if ((this_.token.data as TokenData).kind === TokenDataKind.SequenceEnd) break;
      if ((this_.token.data as TokenData).kind !== TokenDataKind.CollectEntry)
        return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      const scan = this_.scan(ScanOptions.default());
      if (scan instanceof ThrownParsersYamlParseError) return scan;
    }
  }
  const scan = self.scan(ScanOptions.default());
  if (scan instanceof ThrownParsersYamlParseError) return scan;
  return new EArray(
    /* items */ seq.moved(),
    /* commaAfterSpread */ LOC_EMPTY,
    /* isSingleLine */ false,
    /* isParenthesized */ false,
    /* wasOriginallyMacro */ false,
    /* closeBracketLoc */ LOC_EMPTY,
  );
}

function parserParseFlowMappingEntries(self: Pinned<Parser>): EObject | ThrownParsersYamlParseError {
  const props = pinned(MappingProps.init());
  {
    // The scan after `}` is outside of `FlowIn`.
    using scope = pinned(self.inContext(Context.FlowIn));
    const this_ = scope.target;
    const result = this_.scan(ScanOptions.default());
    if (result instanceof ThrownParsersYamlParseError) return result;
    while (this_.token.data.kind !== TokenDataKind.MappingEnd) {
      // [142] `? …` and bare `:` are handled here so the key parse
      // never reaches parse_node's MappingKey arm (which routes
      // through block-mapping logic).
      const data = this_.token.data as TokenData;
      let key: Expr;
      if (data.kind === TokenDataKind.MappingKey) {
        const flowExplicitKey = this_.parseFlowExplicitKey();
        if (flowExplicitKey instanceof ThrownParsersYamlParseError) return flowExplicitKey;
        key = flowExplicitKey;
      } else {
        if ((this_.token.data as TokenData).kind === TokenDataKind.MappingValue) {
          // [147] e-node key followed by `:`
          key = Expr.init(new Null(), posLoc(this_.token.start), ownIntoDataStore);
        } else {
          using made = pinned(this_.inContext(Context.FlowKey));
          const node = made.target.parseNode(ParseNodeOptions.default());
          if (node instanceof ThrownParsersYamlParseError) return node;
          key = node;
        }
      }
      switch ((this_.token.data as TokenData).kind) {
        case TokenDataKind.CollectEntry: {
          const value = Expr.init(new Null(), posLoc(this_.token.start), ownIntoDataStore);
          props.append(
            new Property(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              key,
              value,
              { kind: MetadataKind.MNone },
            ),
          );
          const scan = this_.scan(ScanOptions.default());
          if (scan instanceof ThrownParsersYamlParseError) return scan;
          continue;
        }
        case TokenDataKind.MappingEnd: {
          const value = Expr.init(new Null(), posLoc(this_.token.start), ownIntoDataStore);
          props.append(
            new Property(
              /* initializer */ null,
              PropertyKind.Normal,
              /* flags */ PROPERTY_NONE,
              /* classStaticBlock */ null,
              /* tsDecorators */ [],
              key,
              value,
              { kind: MetadataKind.MNone },
            ),
          );
          continue;
        }
        case TokenDataKind.MappingValue:
          break;
        default:
          return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      }
      const scan = this_.scan(ScanOptions.default());
      if (scan instanceof ThrownParsersYamlParseError) return scan;
      const data2 = this_.token.data as TokenData;
      if (data2.kind === TokenDataKind.MappingEnd || data2.kind === TokenDataKind.CollectEntry) {
        const value = Expr.init(new Null(), posLoc(this_.token.start), ownIntoDataStore);
        props.append(
          new Property(
            /* initializer */ null,
            PropertyKind.Normal,
            /* flags */ PROPERTY_NONE,
            /* classStaticBlock */ null,
            /* tsDecorators */ [],
            key,
            value,
            { kind: MetadataKind.MNone },
          ),
        );
      } else {
        // [147] the value is ns-flow-node; threading the value's
        // own indent as current_mapping_indent makes the Scalar
        // arm's cmi==scalar_indent check return the bare scalar
        // instead of consuming a trailing `: …` as a nested
        // mapping (`{a: b: c}`).
        const value = this_.parseNode(
          new ParseNodeOptions(
            this_.token.indent,
            /* explicitMappingKey */ false,
            /* flowPairAllowed */ false,
            /* scannedTag */ null,
            /* scannedAnchor */ null,
          ),
        );
        if (value instanceof ThrownParsersYamlParseError) return value;
        const appendEntry = this_.appendEntry(props, key, value);
        if (appendEntry instanceof ThrownParsersYamlParseError) return appendEntry;
      }
      // [140] ns-s-flow-map-entries: after an entry, only `,` or `}`.
      const data3 = this_.token.data as TokenData;
      if (data3.kind === TokenDataKind.CollectEntry) {
        const scan = this_.scan(ScanOptions.default());
        if (scan instanceof ThrownParsersYamlParseError) return scan;
      } else if (data3.kind !== TokenDataKind.MappingEnd) {
        return new ThrownParsersYamlParseError(Parser.unexpectedToken());
      }
    }
  }
  const scan = self.scan(ScanOptions.default());
  if (scan instanceof ThrownParsersYamlParseError) return scan;
  const properties = pinned(props.moveList());
  return new EObject(
    properties.moved(),
    /* commaAfterSpread */ LOC_EMPTY,
    /* isSingleLine */ false,
    /* isParenthesized */ false,
    /* wasOriginallyMacro */ false,
    /* closeBraceLoc */ LOC_EMPTY,
  );
}

function parserParseBlockSequenceEntries(self: Pinned<Parser>): EArray | ThrownParsersYamlParseError {
  const sequenceIndent = self.token.indent;
  // [200] s-l+block-collection requires s-l-comments (a line break)
  // before l+block-sequence; same-line content after `---` can only be
  // a flow node via s-separate-in-line.
  const explicitDocumentStartLine = self.explicitDocumentStartLine;
  if (explicitDocumentStartLine !== null) {
    if (self.token.line === explicitDocumentStartLine) return new ThrownParsersYamlParseError(ParseError.UnexpectedToken);
  }
  using scope = pinned(self.inBlock(sequenceIndent));
  const this_ = scope.target;
  const seq = pinned(astAllocVec<Expr>());
  let prevLine: Line = lineFrom(0);
  while (this_.token.data.kind === TokenDataKind.SequenceEntry && this_.token.indent === sequenceIndent) {
    // [184] each `-` sits at s-indent(n) (spaces only).
    if (this_.tabAfterIndent) return new ThrownParsersYamlParseError(ParseError.TabIndentation);
    const { line: entryLine, start: entryStart } = this_.token;
    // only the first entry can be another sequence entry on the same line
    if (seq.length !== 0 && prevLine === entryLine) break;
    prevLine = entryLine;
    const result = this_.scan(
      new ScanOptions(
        /* additionalParentIndent */ indentAdd(sequenceIndent, 1),
        { kind: NodeTagKind.None },
        /* firstScan */ false,
        /* outsideContext */ false,
      ),
    );
    if (result instanceof ThrownParsersYamlParseError) return result;
    const item = this_.parseBlockIndented(sequenceIndent, entryLine, posAdd(entryStart, 2), { kind: BlockIndentedKindTag.SeqEntry });
    if (item instanceof ThrownParsersYamlParseError) return item;
    seq.push(item);
  }
  return new EArray(
    /* items */ seq.moved(),
    /* commaAfterSpread */ LOC_EMPTY,
    /* isSingleLine */ false,
    /* isParenthesized */ false,
    /* wasOriginallyMacro */ false,
    /* closeBracketLoc */ LOC_EMPTY,
  );
}

class MappingProps implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<Pinned<Property>>>>,
    readonly mergeIndex: Inline<Pinned<HashMap<u64, Pinned<Vec<u32>>, AutoHashContext, typeof OfAutoHashContext22>>>,
    public mergeIndexed: usize,
  ) {}

  static init(): MappingProps {
    "use inline";
    return new MappingProps(astAllocVec<Pinned<Property>>(), HashMap.default2(OfAutoHashContext22), 0);
  }

  append(this: Pinned<MappingProps>, prop: Pinned<Property>): void {
    const prop2 = pinned(prop.copy());
    const key = prop2.key;
    if (key !== null) prop2.flags = (prop2.flags | ownKeyPropertyFlags(key)) & 255;
    this.list.push(prop2.copy());
  }

  merge(this: Pinned<MappingProps>, mergeProps: Lasting<Pinned<Property>[]>, budget: Ref<usize>): void {
    this.list.reserve(Math.min(mergeProps.length, budget.value));
    while (this.mergeIndexed < this.list.length) {
      const idx = this.mergeIndexed;
      const key = this.list.room[idx].key!;
      const hash = yamlMergeKeyExprHash(key);
      this.mergeIndex.getOrPutVec(hash, vecAtomAtomDefault).valuePtr.push(idx >>> 0);
      this.mergeIndexed++;
    }
    outer: for (let i = mergeProps.length - 1; i >= 0; i--) {
      const mergeProp = mergeProps[i];
      const mergeKey = mergeProp.key!;
      const mergeHash = yamlMergeKeyExprHash(mergeKey);
      const candidates = this.mergeIndex.get(mergeHash, autoHashContextCtxHash_U64, autoHashContextCtxEql_U64);
      if (candidates !== null) {
        for (const existingIdx of candidates.all()) {
          const existingKey = this.list.room[existingIdx].key!;
          if (yamlMergeKeyExprEql(existingKey, mergeKey)) continue outer;
        }
      }
      if (budget.value < 1) givenUp();
      budget.value -= 1;
      this.list.push(mergeProp.copy());
      this.mergeIndex.getOrPutVec(mergeHash, vecAtomAtomDefault).valuePtr.push(this.list.length - 1);
      this.mergeIndexed = this.list.length;
    }
  }

  moveList(this: Pinned<MappingProps>): Vec<Pinned<Property>> {
    "use inline";
    this.mergeIndex.clear();
    this.mergeIndexed = 0;
    const old = pinned(this.list.moved());
    this.list.become(astAllocVec<Pinned<Property>>());
    return old.moved();
  }
}

const MAPPING_PROPS_MAX_MERGED_PROPERTIES: usize = 0x400 * 0x400;

/**
 * A scanned `&name` property not yet bound to the node it annotates. Every
 * value ends in exactly one of `Parser.bindAnchor` (finished node) or
 * `Parser.parseCollection` (the collection it annotates), or is dropped on
 * an error path.
 */
class PendingAnchor implements Value {
  constructor(
    readonly name: StringRange,
    readonly start: Pos,
    readonly line: Line,
    /** `stackCheck.remaining()` where the annotated node begins. */
    readonly stackLeft: usize,
    /** `Parser.leastStackLeft` as it was; see `Parser.closeAnchor`. */
    readonly outerLeastStackLeft: usize,
  ) {}
}

/**
 * An anchored collection whose entries are being parsed: `node` is allocated
 * but still empty (see `parseCollection`). The anchor is not in
 * `Parser.anchors` until the node completes, so it is only found here by
 * aliases that would otherwise be unresolved — the cyclic ones.
 */
class OpenCollection implements Value {
  constructor(
    readonly anchor: StringRange,
    readonly node: Expr,
  ) {}
}

/** A collection node's identity, for pointer comparison. */
function collectionId(node: Expr): usize | null {
  const data = node.data;
  if (data.kind === DataKind.EArray) {
    const arr = data.value;
    return serialIn(storeRefAsPtr<EArray>(arr)!.serial);
  }
  if (data.kind === DataKind.EObject) {
    const obj = data.value;
    return serialIn(storeRefAsPtr<EObject>(obj)!.serial);
  }
  return null;
}

function arrayAllocEmpty(loc: Loc): [Expr, EArray] {
  const slot = append<EArray>(EArray.default());
  return [new Expr(loc, { kind: DataKind.EArray, value: slot }), slot];
}

function objectAllocEmpty(loc: Loc): [Expr, EObject] {
  const slot = append<EObject>(EObject.default2());
  return [new Expr(loc, { kind: DataKind.EObject, value: slot }), slot];
}

class NodeProperties implements Value {
  constructor(
    public hasAnchor: PendingAnchor | null,
    public hasTag: Token | null,
    public hasMappingAnchor: PendingAnchor | null,
    public hasMappingTag: Token | null,
  ) {}

  static default(): NodeProperties {
    return new NodeProperties(/* hasAnchor */ null, /* hasTag */ null, /* hasMappingAnchor */ null, /* hasMappingTag */ null);
  }

  hasAnchorOrTag(this: Pinned<NodeProperties>): boolean {
    "use inline";
    return this.hasAnchor !== null || this.hasTag !== null;
  }

  setAnchor(this: Pinned<NodeProperties>, anchor: PendingAnchor): true | ThrownParsersYamlParseError {
    const previousAnchor = this.hasAnchor;
    this.hasAnchor = null as PendingAnchor | null;
    if (previousAnchor !== null) {
      if (previousAnchor.line === anchor.line || this.hasMappingAnchor !== null)
        return new ThrownParsersYamlParseError(ParseError.MultipleAnchors);
      this.hasMappingAnchor = previousAnchor as PendingAnchor | null;
    }
    this.hasAnchor = anchor;
    return true;
  }

  anchorLine(this: Pinned<NodeProperties>): Line | null {
    "use inline";
    const hasAnchor = this.hasAnchor;
    return hasAnchor !== null ? hasAnchor.line : null;
  }

  /**
   * The anchor annotating a flow collection that starts on `line`
   * regardless of whether the collection turns out to be an implicit key.
   * An anchor on an earlier line stays pending: it is the collection's
   * only if no `:` follows, else the block mapping's, so it is bound once
   * that is known (an alias to it inside the collection stays unresolved).
   */
  takeFlowNodeAnchor(this: Pinned<NodeProperties>, line: Line): PendingAnchor | null {
    const hasAnchor = this.hasAnchor;
    if (hasAnchor !== null && hasAnchor.line === line) {
      const old = this.hasAnchor;
      this.hasAnchor = null;
      return old;
    }
    return null;
  }

  /**
   * `takeImplicitKeyAnchors` for a key that cannot have an anchor of its
   * own left here: an alias ([104]), or a flow collection whose anchor
   * went to `takeFlowNodeAnchor`.
   */
  takeBlockMappingAnchor(this: Pinned<NodeProperties>, implicitKeyLine: Line): PendingAnchor | null | ThrownParsersYamlParseError {
    "use inline";
    const anchors = this.takeImplicitKeyAnchors(implicitKeyLine);
    if (anchors instanceof ThrownParsersYamlParseError) return anchors;
    return anchors.mappingAnchor;
  }

  /**
   * Splits the pending anchors between an implicit key on
   * `implicitKeyLine` and the block mapping it starts.
   */
  takeImplicitKeyAnchors(this: Pinned<NodeProperties>, implicitKeyLine: Line): Pinned<ImplicitKeyAnchors> | ThrownParsersYamlParseError {
    const mappingAnchor = this.hasMappingAnchor;
    this.hasMappingAnchor = null;
    if (mappingAnchor !== null) {
      // Two anchors recorded: the outer anchors the [200] block
      // collection; the inner anchors the implicit first key. The key's
      // c-ns-properties are in BLOCK-KEY context (s-separate-in-line),
      // so the inner anchor must share the key's line.
      const inner = this.hasAnchor;
      this.hasAnchor = null as PendingAnchor | null;
      if (inner !== null && inner.line !== implicitKeyLine) return new ThrownParsersYamlParseError(ParseError.MultipleAnchors);
      return new ImplicitKeyAnchors(inner, mappingAnchor);
    }
    const inner = this.hasAnchor;
    this.hasAnchor = null;
    if (inner !== null) {
      // might be the anchor for the key, or anchor for the mapping
      if (inner.line === implicitKeyLine) return new ImplicitKeyAnchors(inner, null);
      return new ImplicitKeyAnchors(null, inner);
    }
    return new ImplicitKeyAnchors(null, null);
  }

  setTag(this: Pinned<NodeProperties>, tagToken: Token): true | ThrownParsersYamlParseError {
    "use inline";
    const previousTag = this.hasTag;
    if (previousTag !== null) {
      if (previousTag.line === tagToken.line) return new ThrownParsersYamlParseError(ParseError.MultipleTags);
      this.hasMappingTag = previousTag.clone();
    }
    this.hasTag = tagToken;
    return true;
  }

  tag(this: Pinned<NodeProperties>): NodeTag {
    const t = this.hasTag;
    let nodeTag: NodeTag | null;
    if (t !== null) {
      const data = t.data;
      const nodeTag2 = data.kind === TokenDataKind.Tag ? data.value : null;
      nodeTag = nodeTag2;
    } else {
      nodeTag = null;
    }
    return nodeTag ?? { kind: NodeTagKind.None };
  }

  tagLine(this: Pinned<NodeProperties>): Line | null {
    "use inline";
    const hasTag = this.hasTag;
    return hasTag !== null ? hasTag.line : null;
  }

  takeTag(this: Pinned<NodeProperties>): NodeTag {
    "use inline";
    const t = this.tag();
    this.hasTag = null;
    return t;
  }
}

class ImplicitKeyAnchors implements Value {
  unused: u8 = 0;

  constructor(
    readonly keyAnchor: PendingAnchor | null,
    readonly mappingAnchor: PendingAnchor | null,
  ) {}
}

class ParseNodeOptions implements Value {
  constructor(
    public currentMappingIndent: Indent | null,
    readonly explicitMappingKey: boolean,
    /**
     * [139] ns-flow-seq-entry may be a [150] ns-flow-pair, so a JSON-style
     * node followed by an adjacent `:` is a key. Set by parse_flow_sequence;
     * flow-mapping values are plain ns-flow-node and must not become a pair.
     */
    readonly flowPairAllowed: boolean,
    readonly scannedTag: Token | null,
    readonly scannedAnchor: PendingAnchor | null,
  ) {}

  static default(): ParseNodeOptions {
    return new ParseNodeOptions(
      /* currentMappingIndent */ null,
      /* explicitMappingKey */ false,
      /* flowPairAllowed */ false,
      /* scannedTag */ null,
      /* scannedAnchor */ null,
    );
  }
}

class ScanOptions implements Value {
  constructor(
    /** Used by compact sequences. We need to add the parent indentation */
    readonly additionalParentIndent: Indent | null,
    /** If a scalar is scanned, this tag might be used. */
    readonly tag: NodeTag,
    /**
     * The scanner only counts indentation after a newline (or in compact
     * collections). First scan needs to count indentation.
     */
    readonly firstScan: boolean,
    readonly outsideContext: boolean,
  ) {}

  static default(): ScanOptions {
    return new ScanOptions(
      /* additionalParentIndent */ null,
      { kind: NodeTagKind.None },
      /* firstScan */ false,
      /* outsideContext */ false,
    );
  }
}

const enum Escape {
  X = 2,
  LowerU = 4,
  UpperU = 8,
}

/** Spec-level kind of the [185] s-l+block-indented call site. */
const enum BlockIndentedKindTag {
  /** [186] `c-l-block-seq-entry`: c = BLOCK-IN. */
  SeqEntry,
  /** [190] `c-l-block-map-explicit-key`: c = BLOCK-OUT. */
  MapExplicitKey,
  /**
   * [191]/[194] block-map value: c = BLOCK-OUT. Carries the [149]
   * flow-pair gate for the first-value call reached from flow context.
   */
  MapValue,
}
type BlockIndentedKind =
  | { readonly kind: BlockIndentedKindTag.SeqEntry }
  | { readonly kind: BlockIndentedKindTag.MapExplicitKey }
  | { readonly kind: BlockIndentedKindTag.MapValue; readonly flowPairAllowed: boolean };

const enum VisitKind {
  Enter,
  Exit,
}
type Visit = { readonly kind: VisitKind.Enter; readonly value: Expr } | { readonly kind: VisitKind.Exit; readonly value: usize };

class LiteralScalarCtx implements Value {
  constructor(
    readonly chomp: Chomp,
    public leadingNewlines: usize,
    readonly text: Inline<Pinned<Buf>>,
    readonly start: Pos,
    public contentIndent: Indent,
    public maxLeadingIndent: Indent,
    readonly line: Line,
    readonly folded: boolean,
    readonly explicitIndent: boolean,
    /**
     * Folded: was the previous content line more-indented (started with
     * space/tab beyond content_indent)? Breaks adjacent to such lines
     * are not folded.
     */
    public prevMoreIndented: boolean,
    /** Folded: is the line currently being appended more-indented? */
    public curMoreIndented: boolean,
  ) {}

  done(this: Pinned<LiteralScalarCtx>): Token {
    // [165] b-chomped-last(CLIP|KEEP) ::= b-as-line-feed | <end-of-input>
    // When the last content line ends at EOF without a break, treat
    // the EOF as an implicit final break so Clip and Keep agree.
    // This matches the official test suite (L24T/01) and the 1.2.2
    // reference parsers eemeli/yaml + js-yaml.
    if (this.text.length !== 0 && this.leadingNewlines === 0) this.leadingNewlines = 1;
    // no trailing newlines
    switch (this.chomp) {
      case Chomp.Keep: {
        const end = this.leadingNewlines;
        for (let i = 0; i < end; i++) this.text.push(10);
        break;
      }
      case Chomp.Clip:
        if (this.text.length !== 0) this.text.push(10);
        break;
      default:
        break;
    }
    return Token.scalar(
      new ScalarInit(
        this.start,
        this.contentIndent,
        this.line,
        /* resolved */ new TokenScalar(
          { kind: NodeScalarKind.String, value: { kind: YamlStringKind.List, value: pinned(this.text.moved()) } },
          { kind: ScalarStyleKind.Block },
        ),
      ),
    );
  }

  append(this: Pinned<LiteralScalarCtx>, c: u8): true | ThrownParsersYamlParseError {
    if (this.text.length === 0) {
      if (!this.explicitIndent && indentIsLessThan(this.contentIndent, this.maxLeadingIndent))
        return new ThrownParsersYamlParseError(ParseError.UnexpectedCharacter);
      this.text.reserve(this.leadingNewlines + 1);
      const end = this.leadingNewlines;
      for (let i = 0; i < end; i++) this.text.push(10);
      this.text.push(c);
      this.leadingNewlines = 0;
      this.prevMoreIndented = this.curMoreIndented;
      return true;
    }
    if (this.leadingNewlines === 0) {
      this.text.push(c);
      return true;
    }
    // First content of a new line after one or more line breaks:
    // flush them, then remember whether *this* line is more-indented
    // for the next fold decision.
    if (this.folded && !this.prevMoreIndented && !this.curMoreIndented) {
      if (this.leadingNewlines === 1) {
        this.text.push(32);
      } else {
        this.text.reserve(this.leadingNewlines);
        const end = this.leadingNewlines - 1;
        for (let i = 0; i < end; i++) this.text.push(10);
      }
    } else {
      this.text.reserve(this.leadingNewlines + 1);
      const end = this.leadingNewlines;
      for (let i = 0; i < end; i++) this.text.push(10);
    }
    this.text.push(c);
    this.leadingNewlines = 0;
    this.prevMoreIndented = this.curMoreIndented;
    return true;
  }
}

function eqAscii(s: Bytes, lit: Bytes): boolean {
  "use inline";
  if (s.length !== lit.length) return false;
  const count = Math.min(s.length, lit.length);
  return allFrom(0, count, i => wide(s[i]) === lit[i]);
}

class ThrownParsersYamlParseError implements Value {
  constructor(readonly error: ParseError) {}
}

export class ThrownYamlParseError {
  constructor(readonly error: YamlParseError) {}
}
