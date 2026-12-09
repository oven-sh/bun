"use on demand";
"use among threads";
import { Buf, concat, indexOfChar, oneByte, stripPrefixBytes, stripSuffixBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiAlphanumeric, kept, startsWith } from "../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { ThrownUsize, positionFrom } from "../../../rust/lists.ts";
import { Vec, exactCopy, mappedList, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, i64, int, letters, subarray, wrapI64, wrapU64 } from "dough";
import { indexOf } from "../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { KNOWN_this } from "../atom.ts";
import {
  type Class,
  type ClassId,
  type Comment,
  type Expr,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_DEFINITE,
  FLAGS_IN,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  type Flags,
  type Func,
  type IdList,
  type Jsx,
  type Member,
  MemberKind,
  ModifierKindTag,
  type Param,
  type PatId,
  PatKindTag,
  STMT_ID_NONE,
  type Span,
  type StmtId,
  StmtKindTag,
  type TypeNodeId,
  type TypeParamId,
  endOfExpr,
  exprIdIsSome,
  exprIdSome,
  fileInListAt,
  fnIdSome,
  hasBody,
  isNestedNamespace,
  isParenthesized,
  modifierText,
  paramIdFrom,
  patIdSome,
  startOf,
  stmtIdSome,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdSome,
  typeParamIdFrom,
} from "../hir.ts";
import { fileInIsErasedStatement, findRuntimeConstructor, findSuperCallStatement } from "../hir/runtime-syntax.ts";
import type { FileInInArena } from "../node.ts";

const ADD_AROUND_OPERAND_TABLE: Lasting<Bytes[]> = [letters("{"), letters("function"), letters("class"), letters("async")];

const ADD_END_OF_FIELD_NAMED_LIKE_MODIFIER_TABLE: Lasting<Bytes[]> = [letters("static"), letters("get"), letters("set")];

const FIND_OPERAND_THAT_BINDS_LOOSER_TABLE: Inline<Lasting<i32[]>, 26> = [
  3, 3, 4, 4, 4, 4, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
];

const IS_FOLLOWED_BY_OPERATOR_WORD_TABLE: Lasting<Bytes[]> = [letters("instanceof"), letters("in")];

export class TypeRange implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly added: u32,
    readonly removedBefore: i64,
  ) {}

  removedBehind(): i64 {
    "use inline";
    return wrapI64(wrapI64(this.removedBefore + i64((this.end - this.start) >>> 0)) - i64(this.added));
  }
}

export class ReplacedText implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly text: Bytes,
  ) {}

  withText(value: Bytes): ReplacedText {
    "use inline";
    return new ReplacedText(this.start, this.end, value);
  }
}

function writeOver(kept: Bytes, writtenOver: Lasting<[u32, Bytes][]>): void {
  "use inline";
  for (const [at, text] of writtenOver) kept.set(text, at);
}

export class TypeRanges implements Value {
  constructor(
    readonly ranges: Inline<Pinned<Vec<TypeRange>>>,
    readonly writtenOver: Inline<Pinned<Vec<[u32, Bytes]>>>,
  ) {}

  moved(): TypeRanges {
    return new TypeRanges(this.ranges.moved(), this.writtenOver.moved());
  }

  pack(this: Pinned<TypeRanges>): PackedTypeRanges {
    const bytes = pinned(new Buf(this.ranges.length * 2));
    let at: u32 = 0;
    for (const range of this.ranges.all()) {
      pushNumber(bytes, (range.start - at) >>> 0);
      pushNumber(bytes, (range.end - range.start) >>> 0);
      if (range.start === range.end) pushNumber(bytes, range.added);
      at = range.end;
    }
    const removed: i64 = this.ranges.length > 0 ? this.ranges.room[this.ranges.length - 1].removedBehind() : i64(0);
    const list = pinned(vecOf<[u32, Bytes]>(this.writtenOver.all().map(x => [x[0], kept(x[1])])));
    return new PackedTypeRanges(bytes.bytes(), removed, list.all());
  }

  mapOffset(this: Pinned<TypeRanges>, offset: u32): u32 {
    "use inline";
    return this.map(
      offset,
      partitionPoint(this.ranges.room, 0, this.ranges.length, range => range.start < offset),
    );
  }

  mapStart(this: Pinned<TypeRanges>, offset: u32): u32 {
    return this.mapEnd(offset);
  }

  mapEnd(this: Pinned<TypeRanges>, offset: u32): u32 {
    "use inline";
    return this.map(
      offset,
      partitionPoint(this.ranges.room, 0, this.ranges.length, range => range.start <= offset),
    );
  }

  map(this: Pinned<TypeRanges>, offset: u32, before: usize): u32 {
    if (before >= 1) {
      const last = this.ranges.room[before - 1];
      const inRange: i64 = i64((Math.min(last.end, offset) - last.start) >>> 0) - i64(last.added);
      return int(wrapI64(wrapI64(i64(offset) - last.removedBefore) - inRange) & 0xffffffffn);
    }
    return offset;
  }
}

class PackedTypeRanges implements Value {
  constructor(
    readonly bytes: Bytes,
    readonly removed: i64,
    readonly writtenOver: Lasting<[u32, Bytes][]>,
  ) {}

  keptLen(lenOfText: usize): usize {
    "use inline";
    return usizeOf(wrapU64(wrapI64(i64(lenOfText) - this.removed)));
  }

  removeFrom(text: Bytes, kept: Bytes): void {
    let bytes = this.bytes;
    let at: usize = 0;
    let written: usize = 0;
    while (bytes.length !== 0) {
      const ref = new Ref<Bytes>(bytes);
      const result = takeNumber(ref);
      bytes = ref.value;
      const start = at + result;
      const ref2 = new Ref<Bytes>(bytes);
      const removed = takeNumber(ref2);
      bytes = ref2.value;
      let added: usize;
      if (removed === 0) {
        const ref = new Ref<Bytes>(bytes);
        const refNumber = takeNumber(ref);
        bytes = ref.value;
        added = refNumber;
      } else {
        added = 0;
      }
      const part = cut(text, at, start);
      kept.set(part, written);
      written += part.length + added;
      at = start + removed;
    }
    const part = cut(text, at);
    const addedBehind = 0 as usize;
    kept.set(part, written);
    written += part.length + addedBehind;
    writeOver(kept, this.writtenOver);
  }
}

function pushNumber(bytes: Pinned<Buf>, number: u32): void {
  "use inline";
  while (number >= 128) {
    bytes.push((number & 255) | 128);
    number >>>= 7;
  }
  bytes.push(number & 255);
}

function takeNumber(bytes: Ref<Bytes>): u32 {
  let number: u32 = 0;
  let shift: i32 = 0;
  while (bytes.value.length > 0) {
    const byte = bytes.value[0];
    const rest = cut(bytes.value, 1);
    bytes.value = rest;
    number = (number | ((byte & 127) << shift)) >>> 0;
    shift = (shift + 7) | 0;
    if (byte < 128) break;
  }
  return number;
}

const TYPE_MODIFIERS: Flags =
  FLAGS_ABSTRACT | FLAGS_AMBIENT | FLAGS_IN | FLAGS_OUT | FLAGS_OVERRIDE | FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_PUBLIC | FLAGS_READONLY;

const NAME_MARKS: Flags = FLAGS_OPTIONAL | FLAGS_DEFINITE;

export function keepOnlyCommentsBesideTypesAnd(file: Pinned<FileInInArena>, isReadLater: (a: Bytes) => boolean): void {
  let passed: Pinned<Vec<u32>> = new Vec<u32>();
  if (!file.isJs && file.comments.length !== 0) {
    const finder = pinned(Finder.new(file));
    finder.run();
    passed = finder.commentsPassed.moved();
  }
  const all = file.comments;
  for (let index = 0; index < all.length; index++) {
    const comment = all[index];
    const all2 = cowDeref_U8s(file.text);
    const text = comment.pos <= comment.end && comment.end <= all2.length ? cut(all2, comment.pos, comment.end) : null;
    if (text !== null && isReadLater(text)) passed.push(index >>> 0);
  }
  sortPart(passed.room, 0, passed.length, (x, y) => orderOf(x, y));
  passed.dedup((x, y) => x === y);
  const kept = mappedList<u32, Comment>(passed.all(), item => file.comments[item]);
  file.comments = exactCopy(kept.all());
}

export function findTypeRangesBesideWhatIsLaid(
  file: Pinned<FileInInArena>,
  replaced: Pinned<Vec<ReplacedText>>,
  lay: (a: Lasting<[u32, u32][]>, b: Pinned<Vec<ReplacedText>>) => void,
): TypeRanges {
  const finder = pinned(Finder.new(file));
  if (!file.isJs) finder.run();
  sortPart(finder.found.room, 0, finder.found.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  lay(finder.found.all(), replaced);
  finder.leaveWhatStandsIn(replaced);
  replaced.add(finder.replaced.all());
  finder.replaced.length = 0;
  for (const part of replaced.all()) finder.add((part.start + (part.text.length >>> 0)) >>> 0, part.end);
  const found = pinned(finder.found.moved());
  sortPart(found.room, 0, found.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const removed = pinned(roomy<[u32, u32]>(found.length));
  const all = found.all();
  for (const [start, end] of all) {
    const last = removed.length - 1;
    if (removed.length > 0 && start <= removed.room[last][1]) {
      removed.room[last] = [removed.room[last][0], Math.max(removed.room[last][1], end)];
    } else {
      removed.push([start, end]);
    }
  }
  const endsOfStatements = pinned(finder.endsOfStatements.moved());
  sortPart(endsOfStatements.room, 0, endsOfStatements.length, (x, y) => orderOf(x, y));
  let lastWritten: usize | null = null;
  for (const at of endsOfStatements.all()) {
    const next = partitionPoint(removed.room, 0, removed.length, range => range[1] <= at);
    if (lastWritten !== next && next < removed.length && removed.room[next][0] <= at) {
      removed.room[next] = [removed.room[next][0], (removed.room[next][1] - 1) >>> 0];
      replaced.push(new ReplacedText(removed.room[next][1], (removed.room[next][1] + 1) >>> 0, kept(letters(";"))));
      lastWritten = next;
    }
  }
  removed.retain(range => range[0] < range[1]);
  const replacedTexts = replaced.all();
  const replaced2 = pinned(new Vec<ReplacedText>());
  for (const replacedText of replacedTexts) {
    const start = replacedText.start;
    const end = Math.min(replacedText.end, (start + (replacedText.text.length >>> 0)) >>> 0);
    const next = partitionPoint(removed.room, 0, removed.length, range => range[1] < start || (range[1] === start && start < end));
    if (!(replacedText.text.length !== 0 && (next >= removed.length || end <= removed.room[next][0]))) continue;
    replaced2.push(replacedText);
  }
  sortPart(replaced2.room, 0, replaced2.length, (x, y) => orderOf(x.start, y.start) || orderOf(x.end, y.end));
  replaced2.dedup((x, y) => x.start === y.start && x.end === y.end);
  const replacedTexts2 = replaced2.all();
  const removedAll = removed.all();
  const ranges2 = pinned(new Vec<[u32, u32, u32]>());
  for (const item of removedAll) ranges2.push([item[0], item[1], 0]);
  for (const item of replacedTexts2) {
    const f = (part: ReplacedText): [u32, u32, u32] | null => {
      const x = part.text.length >>> 0;
      const y = (part.end - part.start) >>> 0;
      if (x < y) return null;
      const added = x - y;
      return added > 0 ? [part.end, part.end, added] : null;
    };
    const f2 = f(item);
    if (f2 === null) continue;
    ranges2.push(f2);
  }
  sortPart(ranges2.room, 0, ranges2.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  let removedBefore: i64 = 0n;
  const all2 = ranges2.all();
  const vec = pinned(new Vec<TypeRange>());
  vec.reserve(all2.length);
  for (const [start, end, added] of all2) {
    const range: TypeRange = new TypeRange(start, end, added, removedBefore);
    removedBefore = range.removedBehind();
    vec.push(range);
  }
  const ranges = pinned(new TypeRanges(vec.moved(), new Vec<[u32, Bytes]>()));
  const replacedTexts3 = replaced2.all();
  const all3 = mappedList<ReplacedText, [u32, Bytes]>(replacedTexts3, item => [
    item.start === item.end ? ranges.mapOffset(item.start) : ranges.mapStart(item.start),
    item.text,
  ]);
  ranges.writtenOver.become(all3);
  return ranges.moved();
}

class Finder implements Value {
  constructor(
    readonly file: Pinned<FileInInArena>,
    readonly text: Bytes,
    readonly found: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly replaced: Inline<Pinned<Vec<ReplacedText>>>,
    readonly endsOfStatements: Inline<Pinned<Vec<u32>>>,
    readonly commentsPassed: Inline<Pinned<Vec<u32>>>,
    public commentsBeforeLastAsked: usize,
  ) {}

  static new(file: Pinned<FileInInArena>): Finder {
    "use inline";
    return new Finder(
      file,
      cowDeref_U8s(file.text),
      /* found */ new Vec<[u32, u32]>(),
      new Vec<ReplacedText>(),
      /* endsOfStatements */ new Vec<u32>(),
      /* commentsPassed */ new Vec<u32>(),
      /* commentsBeforeLastAsked */ 0,
    );
  }

  run(this: Pinned<Finder>): void {
    const file = this.file;
    const end = file.stmts.length;
    for (let index = 0; index < end; index++) {
      if (fileInIsErasedStatement(file, index) && !isNestedNamespace(file, index)) {
        const end = this.endOfErasedStatement(file.stmts[index].loc.end);
        this.addWhole(file.stmts[index].start, end >>> 0);
      }
      const kind = file.stmts[index].kind;
      let bodies: [StmtId, StmtId];
      switch (kind.kind) {
        case StmtKindTag.If:
          bodies = [kind.yes, kind.no];
          break;
        case StmtKindTag.For:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        case StmtKindTag.ForIn:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        case StmtKindTag.ForOf:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        case StmtKindTag.While:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        case StmtKindTag.DoWhile:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        case StmtKindTag.Labeled:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        case StmtKindTag.With:
          bodies = [kind.body, STMT_ID_NONE];
          break;
        default:
          continue;
      }
      for (const body of [bodies[0], bodies[1]] as const) {
        const body2 = stmtIdSome(body);
        if (body2 === null) continue;
        if (fileInIsErasedStatement(file, body2)) this.endsOfStatements.push(file.stmts[body2].start);
      }
    }
    for (const declaration of file.varDecls) {
      const isDefinite = (declaration.flags & FLAGS_DEFINITE) !== 0;
      this.addAnnotation(declaration.pat, declaration.ty, isDefinite);
    }
    for (const parameter of file.params) this.addParameter(parameter);
    for (const function_ of file.fns) this.addFunction(function_);
    for (const classe of file.classes) this.addClass(classe);
    if (file.modifiersOfParams.length !== 0) {
      const end = file.classes.length;
      for (let index = 0; index < end; index++) this.addParameterProperties(index);
    }
    for (const classe of file.classes) {
      const range = classe.members.range();
      const members = file.members;
      const [from, to] = range;
      for (let i = from; i < to; i++) {
        const member = members[i];
        this.addMember(member);
      }
    }
    for (const specifier of file.importSpecs) {
      if (!specifier.typeOnly) continue;
      this.addListElement(specifier.start, specifier.end);
    }
    for (const specifier of file.exportSpecs) {
      if (!specifier.typeOnly) continue;
      this.addListElement(specifier.start, specifier.end);
    }
    for (const call of file.calls) this.addTypeArguments(fileInListAt(file, call.typeArgs));
    const list = file.jsx;
    const jsxs: Lasting<Jsx[]> = list !== null ? list.all() : [];
    for (const element of jsxs) this.addTypeArguments(element.typeArgs);
    for (const expression of file.exprs) this.addExpression(expression);
    for (const modifier of file.modifiers) {
      const kind = modifier.kind;
      if (kind.kind === ModifierKindTag.Keyword) {
        const flag = kind.value;
        if ((TYPE_MODIFIERS & flag) >>> 0 === flag) {
          const end = modifier.pos + modifierText(flag).length;
          this.add(modifier.pos, this.skipSpaces(end) >>> 0);
        }
      }
    }
  }

  leaveWhatStandsIn(this: Pinned<Finder>, replaced: Pinned<Vec<ReplacedText>>): void {
    if (replaced.length === 0) return;
    sortPart(replaced.room, 0, replaced.length, (x, y) => {
      const isWrittenOver = x.start < x.end;
      const isWrittenOver2 = y.start < y.end;
      return orderOf(x.start, y.start) || bitOf(isWrittenOver) - bitOf(isWrittenOver2) || orderOf(y.end, x.end);
    });
    replaced.dedup((x, y) => x.start === y.start && x.end === y.end);
    const outermost = pinned(roomy<ReplacedText>(replaced.length));
    for (const part of replaced.drainFrom(0)) {
      const last = outermost.length - 1;
      if (!(outermost.length > 0 && part.start < outermost.room[last].end)) {
        if (outermost.length > 0 && part.end === outermost.room[last].end) {
          const buffer = pinned(concat(outermost.room[last].text, part.text));
          outermost.room[last] = outermost.room[last].withText(buffer.bytes());
        } else {
          outermost.push(part);
        }
      }
    }
    replaced.become(outermost);
    this.found.retain(([start, end]) => {
      const behind = partitionPoint(replaced.room, 0, replaced.length, part => part.start < end);
      const last = behind >= 1 ? replaced.room[behind - 1] : null;
      return !(last !== null && last.start <= start && end <= last.end);
    });
    this.replaced.retain(part => {
      const start = part.start;
      const end = part.end;
      const behind = partitionPoint(replaced.room, 0, replaced.length, part => part.start < end);
      const last = behind >= 1 ? replaced.room[behind - 1] : null;
      return !(last !== null && last.start <= start && end <= last.end);
    });
    this.endsOfStatements.retain(given => {
      const end = (given + 1) >>> 0;
      const behind = partitionPoint(replaced.room, 0, replaced.length, part => part.start < end);
      const last = behind >= 1 ? replaced.room[behind - 1] : null;
      return !(last !== null && last.start <= given && end <= last.end);
    });
  }

  endOfErasedStatement(this: Pinned<Finder>, end: usize): usize {
    if (this.byteBefore(end) !== ch(";")) return end;
    const lastTokenEnd = this.skipTriviaBack(end - 1);
    const to = end - 1;
    const between = lastTokenEnd <= to && to <= this.text.length ? cut(this.text, lastTokenEnd, to) : NOTHING;
    if (between.some(x => isLineBreak(x))) return lastTokenEnd;
    return end;
  }

  add(this: Pinned<Finder>, start: u32, end: u32): void {
    "use inline";
    if (start < end && end <= this.text.length) this.found.push([start, end]);
  }

  addListElement(this: Pinned<Finder>, start: u32, end: u32): void {
    const comma = this.skipTrivia(end);
    if (this.byte(comma) === ch(",")) {
      this.add(start, this.skipSpaces(comma + 1) >>> 0);
      return;
    }
    this.add(start, end);
  }

  byte(this: Pinned<Finder>, at: usize): u8 {
    return at < this.text.length ? this.text[at] : 0;
  }

  byteBefore(this: Pinned<Finder>, at: usize): u8 {
    "use inline";
    return at >= 1 ? this.byte(at - 1) : 0;
  }

  skipSpaces(this: Pinned<Finder>, at: usize): usize {
    while (isSpace(this.byte(at))) at++;
    return at;
  }

  skipTrivia(this: Pinned<Finder>, at: usize): usize {
    for (;;) {
      at = this.skipSpaces(at);
      if (this.byte(at) !== ch("/")) return at;
      const rest = at <= this.text.length ? cut(this.text, at) : NOTHING;
      const x = this.byte(at + 1);
      if (x === ch("/")) {
        const length = positionFrom(0, rest.length, i => isLineBreak(rest[i]));
        at += length ?? rest.length;
      } else if (x === ch("*")) {
        const length = indexOf(cut(rest, 2), letters("*/"));
        at += length !== null ? length + 4 : rest.length;
      } else {
        return at;
      }
    }
  }

  countCommentsBefore(this: Pinned<Finder>, at: usize): usize {
    const comments = this.file.comments;
    const lastAsked = this.commentsBeforeLastAsked;
    const last = lastAsked >= 1 ? comments[lastAsked - 1] : null;
    const next = lastAsked < comments.length ? comments[lastAsked] : null;
    if ((last === null || last.pos < at) && !(next !== null && next.pos < at)) return lastAsked;
    const before = partitionPoint(comments, 0, comments.length, comment => comment.pos < at);
    this.commentsBeforeLastAsked = before;
    return before;
  }

  skipTriviaBack(this: Pinned<Finder>, at: usize): usize {
    const comments = this.file.comments;
    for (;;) {
      while (isSpace(this.byteBefore(at))) at--;
      const before = this.countCommentsBefore(at);
      if (before >= 1) {
        const last = before - 1;
        if (comments[last].end >= at) {
          this.commentsPassed.push(last >>> 0);
          at = comments[last].pos;
          continue;
        }
      }
      return at;
    }
  }

  hasLineBreak(this: Pinned<Finder>, from: usize, to: usize): boolean {
    "use inline";
    const between = from <= to && to <= this.text.length ? cut(this.text, from, to) : NOTHING;
    return between.some(x => isLineBreak(x));
  }

  isFollowedByOneOf(this: Pinned<Finder>, end: usize, bytes: Bytes): boolean {
    "use inline";
    return indexOfChar(bytes, this.byte(this.skipTrivia(end))) !== null;
  }

  isFollowedByOperatorWord(this: Pinned<Finder>, end: usize): boolean {
    const from = this.skipTrivia(end);
    const rest = from <= this.text.length ? cut(this.text, from) : NOTHING;
    return IS_FOLLOWED_BY_OPERATOR_WORD_TABLE.some(x => {
      const behind = stripPrefixBytes(rest, x);
      return behind !== null && !(behind.length > 0 && isPartOfName(behind[0]));
    });
  }

  addWhole(this: Pinned<Finder>, start: u32, end: u32): void {
    this.add(start, end);
    const end2 = this.skipTrivia(end);
    if (this.isFollowedByOneOf(end2, letters("([`+-/<*")) || this.isFollowedByOperatorWord(end2)) {
      this.endsOfStatements.push(start);
    }
  }

  skipClosingParentheses(this: Pinned<Finder>, end: usize, count: usize): usize | null {
    for (let i = 0; i < count; i++) {
      const at = this.skipTrivia(end);
      if (this.byte(at) !== ch(")")) return null;
      end = at + 1;
    }
    return end;
  }

  skipOpeningParenthesesBack(this: Pinned<Finder>, start: usize): [usize, usize] {
    let at: usize = this.skipTriviaBack(start);
    let count: usize = 0;
    while (this.byteBefore(at) === ch("(")) {
      at = this.skipTriviaBack(at - 1);
      count++;
    }
    return [at, count];
  }

  findAnnotation(this: Pinned<Finder>, ty: TypeNodeId): [usize, usize] | null {
    const typeNodeId = typeNodeIdSome(ty);
    if (typeNodeId === null) return null;
    const ty2 = this.file.types[typeNodeId];
    const [colonEnd, count]: [usize, usize] = this.skipOpeningParenthesesBack(ty2.pos);
    if (this.byteBefore(colonEnd) !== ch(":")) return null;
    const end = this.skipClosingParentheses(ty2.end, count);
    if (end === null) return null;
    return [this.skipTriviaBack(colonEnd - 1), end];
  }

  addAnnotation(this: Pinned<Finder>, name: PatId, ty: TypeNodeId, hasMark: boolean): void {
    const name2 = patIdSome(name);
    if (name2 === null) return;
    const nameEnd = this.file.pats[name2].end;
    const mark = hasMark ? this.skipTrivia(nameEnd) : nameEnd;
    const markEnd = hasMark && holdsFor(this.byte(mark), byte => byte === 63 || byte === 33) ? mark + 1 : nameEnd;
    const annotation = this.findAnnotation(ty);
    if (annotation !== null) {
      const [start, end] = annotation;
      if (start === markEnd) {
        this.add(nameEnd, end >>> 0);
        return;
      }
    }
    if (annotation === null && typeNodeIdIsNone(ty)) {
      this.add(nameEnd, markEnd >>> 0);
    }
  }

  addMarkBefore(this: Pinned<Finder>, at: usize): void {
    const end = this.skipTriviaBack(at);
    const byteBefore = this.byteBefore(end);
    if (byteBefore === 63 || byteBefore === 33) {
      this.add(this.skipTriviaBack(end - 1) >>> 0, end >>> 0);
    }
  }

  addParameter(this: Pinned<Finder>, parameter: Param): void {
    const isOptional = (parameter.flags & FLAGS_OPTIONAL) !== 0;
    this.addAnnotation(parameter.pat, parameter.ty, isOptional);
    const patId = patIdSome(parameter.pat);
    if (patId === null) return;
    const name = this.file.pats[patId];
    const kind = name.kind;
    if (!(kind.kind === PatKindTag.Ident && kind.value === KNOWN_this)) return;
    const annotation = this.findAnnotation(parameter.ty);
    let end: u32;
    if (annotation !== null) {
      const annotationEnd = annotation[1];
      end = annotationEnd >>> 0;
    } else if (annotation === null && typeNodeIdIsNone(parameter.ty)) {
      end = name.end;
    } else {
      return;
    }
    this.addListElement(parameter.pos, end);
  }

  addFunction(this: Pinned<Finder>, function_: Func): void {
    this.addTypeParameters(function_.typeParams);
    const annotation = this.findAnnotation(function_.ret);
    if (annotation !== null) {
      const [start, end] = annotation;
      this.add(start >>> 0, end >>> 0);
    }
  }

  addClass(this: Pinned<Finder>, class_: Pinned<Class>): void {
    this.addTypeParameters(class_.typeParams);
    this.addTypeArguments(class_.extendsArgs);
    const file = this.file;
    const range = class_.implements_.range();
    const ids = file.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return;
    const first = typeNodeIdFrom(ids[rangeFrom]);
    const keywordEnd = this.skipTriviaBack(file.types[first].pos);
    if (!endsWithText(keywordEnd <= this.text.length ? cut(this.text, 0, keywordEnd) : NOTHING, "implements")) return;
    const start = this.skipTriviaBack(keywordEnd - 10);
    const range2 = class_.implements_.range();
    const fileIds = file.ids;
    const [from2, to2] = range2;
    const range3 = class_.otherImplements.range();
    const ids2 = file.ids;
    const [from3, to3] = range3;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (let i = from2; i < to2; i++) {
      const end = file.types[typeNodeIdFrom(fileIds[i])].end;
      if (top === null || orderOf(end, top) >= 0) {
        best = end;
        top = end;
      }
    }
    for (let i = from3; i < to3; i++) {
      const end = file.types[typeNodeIdFrom(ids2[i])].end;
      if (top === null || orderOf(end, top) >= 0) {
        best = end;
        top = end;
      }
    }
    const end = best ?? 0;
    this.add(start >>> 0, end);
  }

  addParameterProperties(this: Pinned<Finder>, class_: ClassId): void {
    const file = this.file;
    const constructor_ = findRuntimeConstructor(file, class_);
    if (constructor_ === null) return;
    const constructor = file.members[constructor_].func;
    const fields = pinned(new Buf());
    const stores = pinned(new Buf());
    const self = file.fns[constructor].params;
    const from = self.start;
    const end = (self.start + self.len) >>> 0;
    for (let i = from; i < end; i++) {
      const parameter = paramIdFrom(i);
      const node = file.params[parameter];
      if (!((node.flags & FLAGS_PARAMETER_PROPERTY) !== 0 && file.pats[node.pat].kind.kind === PatKindTag.Ident)) continue;
      const name = file.pats[file.params[parameter].pat];
      if (!(name.pos <= name.end && name.end <= this.text.length)) return;
      const name2 = cut(this.text, name.pos, name.end);
      const buffer = pinned(concat(name2, letters("; ")));
      fields.add(buffer.bytes());
      const buffer2 = pinned(concat(letters(" this."), name2, letters(" = "), name2, letters(";")));
      stores.add(buffer2.bytes());
    }
    if (fields.length === 0) return;
    const bodies = file.bodyStarts;
    const body = searchBy(bodies, x => {
      return orderOf(x[0], constructor);
    });
    if (!!(body instanceof ThrownUsize)) return;
    const superCall = exprIdIsSome(file.classes[class_].extends_) ? findSuperCallStatement(file, constructor) : null;
    const storesAt: u32 = superCall !== null ? file.stmts[superCall[0]].loc.end : (bodies[body][1] + 1) >>> 0;
    if (superCall !== null && this.byteBefore(storesAt) !== ch(";")) stores.insert(0, ch(";"));
    const firstMember = file.members[file.classes[class_].members.start];
    const all: Lasting<[u32, Pinned<Buf>][]> = [
      [firstMember.start, fields],
      [storesAt, stores],
    ];
    for (const [at, text] of all) {
      this.replaced.push(new ReplacedText(at, at, text.bytes()));
    }
  }

  addMember(this: Pinned<Finder>, member: Member): void {
    const kind = member.kind;
    let hasNoCode: boolean;
    switch (kind) {
      case MemberKind.CallSignature:
      case MemberKind.ConstructSignature:
      case MemberKind.IndexSignature:
        hasNoCode = true;
        break;
      case MemberKind.Property:
      case MemberKind.StaticBlock:
        hasNoCode = false;
        break;
      default: {
        const fnId = fnIdSome(member.func);
        hasNoCode = fnId !== null && !hasBody(this.file.fns[fnId]);
      }
    }
    if (hasNoCode || (member.flags & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0) {
      this.addWhole(member.start, member.loc.end);
      return;
    }
    const file = this.file;
    const range = member.modifiers.range();
    const all = file.modifiers;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const modifier = all[i];
      const kind = modifier.kind;
      if (kind.kind !== ModifierKindTag.Keyword) break;
      const flag = kind.value;
      if ((TYPE_MODIFIERS & flag) >>> 0 !== flag) break;
      const end = modifier.pos + modifierText(flag).length;
      if (this.isFollowedByOneOf(end, letters("[*")) || this.isFollowedByOperatorWord(end)) this.endsOfStatements.push(modifier.pos);
    }
    const annotation = this.findAnnotation(member.ty);
    if (annotation !== null) {
      const [start, end] = annotation;
      this.add(start >>> 0, end >>> 0);
    }
    const afterMark = annotation !== null ? annotation[0] : this.findStartAfterName(member);
    if ((member.flags & NAME_MARKS) !== 0) this.addMarkBefore(afterMark);
    this.addEndOfFieldNamedLikeModifier(member, afterMark);
  }

  addEndOfFieldNamedLikeModifier(this: Pinned<Finder>, member: Member, afterMark: usize): void {
    if (member.kind !== MemberKind.Property || exprIdSome(member.init) !== null) return;
    let nameEnd: usize = this.skipTriviaBack(afterMark);
    const byteBefore = this.byteBefore(nameEnd);
    if (byteBefore === 63 || byteBefore === 33) nameEnd = this.skipTriviaBack(nameEnd - 1);
    const before: Bytes = nameEnd <= this.text.length ? cut(this.text, 0, nameEnd) : NOTHING;
    if (!(before.length > 0 && (before[before.length - 1] === 99 || before[before.length - 1] === 116))) return;
    const isNamedLikeModifier = ADD_END_OF_FIELD_NAMED_LIKE_MODIFIER_TABLE.some(x => {
      const front = stripSuffixBytes(before, x);
      return front !== null && !(front.length > 0 && isPartOfName(front[front.length - 1]));
    });
    const end = member.loc.end;
    if (isNamedLikeModifier && this.byteBefore(end) !== ch(";") && !this.isFollowedByOneOf(end, letters(";}"))) {
      this.endsOfStatements.push(nameEnd >>> 0);
    }
  }

  findStartAfterName(this: Pinned<Finder>, member: Member): usize {
    const file = this.file;
    const function_ = fnIdSome(member.func);
    if (function_ !== null) {
      const fileFunction = file.fns[function_];
      const end = (fileFunction.typeParams.start + fileFunction.typeParams.len) >>> 0;
      const fromStart = fileFunction.typeParams.start;
      const end2 = (fileFunction.typeParams.start + fileFunction.typeParams.len) >>> 0;
      if (fromStart < end2) {
        const first = typeParamIdFrom(fromStart);
        return Math.max(this.skipTriviaBack(file.typeParams[first].start) - 1, 0);
      }
      return fileFunction.anchor;
    }
    const initializer = exprIdSome(member.init);
    if (initializer !== null) {
      const equalsEnd = this.skipTriviaBack(startOf(file, initializer));
      return Math.max(equalsEnd - 1, 0);
    }
    const end = member.loc.end;
    return end - bitOf(this.byteBefore(end) === ch(";"));
  }

  addAngleBrackets(this: Pinned<Finder>, firstStart: u32, lastEnd: u32): void {
    const openEnd = this.skipOpeningParenthesesBack(firstStart)[0];
    if (this.byteBefore(openEnd) !== ch("<")) return;
    let end: usize = lastEnd;
    for (;;) {
      const at = this.skipTrivia(end);
      const byte = this.byte(at);
      if (byte === ch(")") || byte === ch(",")) {
        end = at + 1;
      } else {
        if (byte === ch(">")) {
          end = at + 1;
          break;
        }
        return;
      }
    }
    const next = this.skipTrivia(end);
    if (this.byte(next) === ch("(") && this.hasLineBreak(end, next)) end = next;
    this.add(((openEnd >>> 0) - 1) >>> 0, end >>> 0);
  }

  addTypeArguments(this: Pinned<Finder>, arguments_: IdList<TypeNodeId>): void {
    const range = arguments_.range();
    const all = this.file.ids;
    const [from, to] = range;
    const vec: Pinned<Vec<TypeNodeId>> = new Vec<u32>();
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) {
      vec.push(typeNodeIdFrom(all[i]));
    }
    let vecArguments = vec.all();
    const left = vecArguments;
    if (left.length > 0) vecArguments = subarray(left, 1);
    if (left.length === 0) return;
    const first = left[0];
    const left2 = vecArguments;
    if (left2.length > 0) vecArguments = subarray(left2, 0, left2.length - 1);
    const last = left2.length > 0 ? left2[left2.length - 1] : first;
    this.addAngleBrackets(this.file.types[first].pos, this.file.types[last].end);
  }

  addTypeParameters(this: Pinned<Finder>, parameters: Span<TypeParamId>): void {
    const from = parameters.start;
    const end = (parameters.start + parameters.len) >>> 0;
    const all: Pinned<Vec<TypeParamId>> = new Vec<u32>();
    all.reserve(Math.max(end - from, 0));
    for (let i = from; i < end; i++) {
      all.push(typeParamIdFrom(i));
    }
    let allParameters = all.all();
    const left = allParameters;
    if (left.length > 0) allParameters = subarray(left, 1);
    if (left.length === 0) return;
    const first = left[0];
    const last = 0 < allParameters.length ? allParameters[allParameters.length - 1 - 0] : first;
    this.addAngleBrackets(this.file.typeParams[first].start, this.file.typeParams[last].end);
  }

  findOperandThatBindsLooser(this: Pinned<Finder>, operand: ExprId, end: usize): ExprId | null {
    const from = this.skipTrivia(end);
    const bytes = from <= this.text.length ? cut(this.text, from) : NOTHING;
    let behind: i32;
    if (bytes.length >= 2 && bytes[0] === ch("*") && bytes[1] === ch("*")) {
      behind = 5;
    } else if (bytes.length >= 1 && (bytes[0] === ch("*") || bytes[0] === ch("/") || bytes[0] === ch("%"))) {
      behind = 4;
    } else if (bytes.length >= 1 && (bytes[0] === ch("+") || bytes[0] === ch("-"))) {
      behind = 3;
    } else if (
      (bytes.length >= 2 && bytes[0] === ch("<") && bytes[1] === ch("<")) ||
      (bytes.length >= 2 && bytes[0] === ch(">") && bytes[1] === ch(">"))
    ) {
      behind = 2;
    } else {
      return null;
    }
    while (!isParenthesized(this.file, operand)) {
      const kind = this.file.exprs[operand].kind;
      if (!(kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies || kind.kind === ExprKindTag.AsConst)) break;
      const expr =
        kind.kind === ExprKindTag.As
          ? kind.expr
          : kind.kind === ExprKindTag.Satisfies
            ? kind.expr
            : kind.kind === ExprKindTag.AsConst
              ? kind.value
              : unreachable();
      operand = expr;
    }
    const kind = this.file.exprs[operand].kind;
    if (kind.kind !== ExprKindTag.Binary) return null;
    const own = FIND_OPERAND_THAT_BINDS_LOOSER_TABLE[kind.op];
    return own < behind && !isParenthesized(this.file, operand) ? operand : null;
  }

  addAroundOperand(this: Pinned<Finder>, expression: Expr, operand: ExprId): void {
    const operandStart = startOf(this.file, operand);
    const isPrefix = this.byte(expression.pos) === ch("<") && expression.pos < operandStart;
    if (!isPrefix) {
      const start = endOfExpr(this.file, operand);
      const looser = this.findOperandThatBindsLooser(operand, expression.end);
      if (looser !== null) {
        const open = startOf(this.file, looser);
        this.replaced.push(new ReplacedText(open, open, kept(letters("("))));
        this.replaced.push(new ReplacedText(start, expression.end, kept(letters(")"))));
      } else {
        this.add(start, expression.end);
      }
      if (this.isFollowedByOneOf(expression.end, letters("([`"))) this.endsOfStatements.push(start);
      return;
    }
    let closeEnd: usize = this.skipTriviaBack(operandStart);
    if (this.byteBefore(closeEnd) !== ch(">")) return;
    if (this.hasLineBreak(closeEnd, operandStart)) closeEnd = operandStart;
    const rest: Bytes = cut(this.text, operandStart);
    const beginsStatement = ADD_AROUND_OPERAND_TABLE.some(x => startsWith(rest, x));
    const joinsNames =
      closeEnd === operandStart && isPartOfName(this.byteBefore(expression.pos)) && rest.length > 0 && isPartOfName(rest[0]);
    if (!beginsStatement && !joinsNames) {
      this.add(expression.pos, closeEnd >>> 0);
      return;
    }
    this.replaced.push(new ReplacedText(expression.pos, closeEnd >>> 0, oneByte(beginsStatement ? ch("(") : ch(" "))));
    if (beginsStatement) {
      const end = endOfExpr(this.file, operand);
      this.replaced.push(new ReplacedText(end, end, kept(letters(")"))));
    }
  }

  addExpression(this: Pinned<Finder>, expression: Expr): void {
    const kind = expression.kind;
    let expr: ExprId;
    switch (kind.kind) {
      case ExprKindTag.As:
        expr = kind.expr;
        break;
      case ExprKindTag.Satisfies:
        expr = kind.expr;
        break;
      case ExprKindTag.AsConst:
        expr = kind.value;
        break;
      case ExprKindTag.Instantiation:
        expr = kind.expr;
        break;
      case ExprKindTag.NonNull: {
        const operand = kind.value;
        this.add(endOfExpr(this.file, operand), expression.end);
        return;
      }
      default:
        return;
    }
    this.addAroundOperand(expression, expr);
  }
}

function isPartOfName(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || byte >= 128;
}

function isSpace(byte: u8): boolean {
  "use inline";
  switch (byte) {
    case 32:
    case 9:
    case 10:
    case 13:
    case 11:
    case 12:
      return true;
    default:
      return false;
  }
}

function isLineBreak(byte: u8): boolean {
  "use inline";
  if (byte === 10 || byte === 13) return true;
  return false;
}
