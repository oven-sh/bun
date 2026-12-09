"use on demand";
"use among threads";
import { concat, twoBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiAlphanumeric, isText, kept } from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, mappedList, partitionPoint, pinned, roomy, sortPart, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { containsChar, indexOf, indexOfAny } from "../../../bun-core/string/immutable.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ReplacedText } from "../../../sema/erasure/type-ranges.ts";
import {
  Chain,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_REPARSED,
  FnBodyKind,
  FnKind,
  type Func,
  type FunctionWrittenByLoader,
  type PatId,
  PatKindTag,
  PropKeyKind,
  endOfExpr,
  exprIdIsSome,
  isParenthesized,
  parenthesesAround,
  patIdSome,
  startOf,
} from "../../../sema/hir.ts";
import type { FileInInArena } from "../../../sema/node.ts";

const enum Kind {
  Word,
  Expression,
  Open,
  Close,
  OpenBrace,
  CloseBrace,
  Comma,
  Colon,
  Equals,
  Arrow,
  Dots,
  Star,
}

class Token implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly kind: Kind,
  ) {}
}

function mergeRangesOf(replaced: Lasting<ReplacedText[]>): Vec<[u32, u32]> {
  const others = mappedList<ReplacedText, [u32, u32]>(replaced, item => [item.start, item.end]);
  sortPart(others.room, 0, others.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const merged = pinned(roomy<[u32, u32]>(others.length));
  const all = others.all();
  for (const [start, end] of all) {
    const last = merged.length - 1;
    if (merged.length > 0 && start <= merged.room[last][1]) merged.room[last] = [merged.room[last][0], Math.max(merged.room[last][1], end)];
    else merged.push([start, end]);
  }
  return merged.moved();
}

export function findTextOfHeads(
  hir: Pinned<FileInInArena>,
  types: Lasting<[u32, u32][]>,
  replaced: Lasting<ReplacedText[]>,
): Vec<ReplacedText> {
  const removed = pinned(roomy<[u32, u32]>(types.length));
  for (const [start, end] of types) {
    const last = removed.length - 1;
    if (removed.length > 0 && start <= removed.room[last][1]) {
      removed.room[last] = [removed.room[last][0], Math.max(removed.room[last][1], end)];
    } else {
      removed.push([start, end]);
    }
  }
  const taken = pinned(mergeRangesOf(replaced));
  const writtenByLoader = (index: usize): boolean => {
    const list = hir.functionsWrittenByLoader;
    const all: Lasting<FunctionWrittenByLoader[]> = list !== null ? list.all() : [];
    return all.some(x => x.function_ === index);
  };
  const found = pinned(new Vec<ReplacedText>());
  const head = pinned(
    new HeadsHead(
      hir,
      cowDeref_U8s(hir.text),
      /* types */ removed.all(),
      /* firstType */ 0,
      /* typesThatEndBy */ [0, 0],
      /* expressions */ new Vec<[u32, u32]>(),
      /* tokens */ new Vec<Token>(),
      /* parts */ new Vec<ReplacedText>(),
    ),
  );
  const all = hir.fns;
  for (let index = 0; index < all.length; index++) {
    const function_ = all[index];
    if (
      function_.body.kind === FnBodyKind.None ||
      function_.kind === FnKind.StaticBlock ||
      (function_.flags & FLAGS_REPARSED) !== 0 ||
      writtenByLoader(index)
    )
      continue;
    head.parts.length = 0;
    if (head.lay(function_) === null) continue;
    const replacedTexts = head.parts.all();
    let holds: boolean = false;
    for (const replacedText of replacedTexts) {
      const next = partitionPoint(taken.room, 0, taken.length, other => other[1] <= replacedText.start);
      const firstBehind = Math.max(replacedText.end, replacedText.start);
      if (next < taken.length) {
        const other = taken.room[next];
        if (replacedText.start === replacedText.end ? other[0] < replacedText.start : other[0] < firstBehind) {
          holds = true;
          break;
        }
      }
    }
    if (!holds) {
      found.add(head.parts.all());
      head.parts.length = 0;
    }
  }
  return found.moved();
}

function isNameOrMemberOfName(hir: Pinned<FileInInArena>, expression: ExprId): boolean {
  for (;;) {
    const kind = hir.exprs[expression].kind;
    switch (kind.kind) {
      case ExprKindTag.Ident:
      case ExprKindTag.This:
        return true;
      case ExprKindTag.Dot:
        if (kind.chain === Chain.No) {
          const obj = kind.obj;
          if (!isParenthesized(hir, obj)) {
            expression = obj;
            continue;
          }
        }
        break;
      case ExprKindTag.Index:
        if (kind.chain === Chain.No) {
          const obj = kind.obj;
          if (!isParenthesized(hir, obj)) {
            expression = obj;
            continue;
          }
        }
        break;
    }
    return false;
  }
}

export function findParenthesesLeftByTypes(hir: Pinned<FileInInArena>, replaced: Lasting<ReplacedText[]>): Vec<ReplacedText> {
  const taken = pinned(mergeRangesOf(replaced));
  const found = pinned(new Vec<ReplacedText>());
  const all = hir.exprs;
  for (let index = 0; index < all.length; index++) {
    const expression = all[index];
    const kind = expression.kind;
    if (!(
      kind.kind === ExprKindTag.As ||
      kind.kind === ExprKindTag.Satisfies ||
      kind.kind === ExprKindTag.AsConst ||
      kind.kind === ExprKindTag.NonNull
    )) {
      continue;
    }
    const expr =
      kind.kind === ExprKindTag.As
        ? kind.expr
        : kind.kind === ExprKindTag.Satisfies
          ? kind.expr
          : kind.kind === ExprKindTag.AsConst
            ? kind.value
            : kind.kind === ExprKindTag.NonNull
              ? kind.value
              : unreachable();
    let operand: ExprId = expr;
    const around = parenthesesAround(hir, index >>> 0);
    if (around.length === 0) continue;
    const outermost = around[around.length - 1];
    const pairs = pinned(vecOf(around.slice()));
    pairs.add(parenthesesAround(hir, operand));
    for (;;) {
      const kind = hir.exprs[operand].kind;
      if (!(
        kind.kind === ExprKindTag.As ||
        kind.kind === ExprKindTag.Satisfies ||
        kind.kind === ExprKindTag.AsConst ||
        kind.kind === ExprKindTag.NonNull
      ))
        break;
      const expr =
        kind.kind === ExprKindTag.As
          ? kind.expr
          : kind.kind === ExprKindTag.Satisfies
            ? kind.expr
            : kind.kind === ExprKindTag.AsConst
              ? kind.value
              : kind.kind === ExprKindTag.NonNull
                ? kind.value
                : unreachable();
      operand = expr;
      pairs.add(parenthesesAround(hir, operand));
    }
    if (!isNameOrMemberOfName(hir, operand)) continue;
    const next = partitionPoint(taken.room, 0, taken.length, other => other[1] < outermost[1]);
    if (next < taken.length && taken.room[next][0] <= outermost[2]) continue;
    const inside = cowDeref_U8s(hir.text).subarray(outermost[1], outermost[2]);
    const indexOf2 = (endOfLine: Bytes): boolean => indexOf(inside, endOfLine) !== null;
    if (indexOf2(letters("\n")) || indexOf2(letters("\r")) || indexOf2(letters("\xe2\x80\xa8")) || indexOf2(letters("\xe2\x80\xa9")))
      continue;
    const behind = cowDeref_U8s(hir.text).subarray(outermost[2]);
    let count = 0;
    for (const item of behind) {
      if (!isSpace(item)) break;
      count++;
    }
    const item = count < behind.length ? behind[count] : 0;
    if (!(item === 46 || item === 63)) continue;
    const behindItem = behind[count];
    if (behindItem === ch("?")) {
      const at = count + 1;
      if (!(at < behind.length && behind[at] === ch("."))) continue;
    }
    const name = behindItem === ch("?") ? count + 2 : count + 1;
    if (!(name < behind.length && isPartOfWord(behind[name]))) continue;
    const joinsWords = (at: usize | null): boolean => {
      let byte: u8 | null;
      if (at !== null) {
        const all = cowDeref_U8s(hir.text);
        byte = at < all.length ? all[at] : null;
      } else {
        byte = null;
      }
      return byte !== null && (isPartOfWord(byte) || byte === ch(">"));
    };
    const pairsAll = pairs.all();
    for (const [, start, end] of pairsAll) {
      const before = joinsWords(start >= 1 ? start - 1 : null);
      const behind = joinsWords(end);
      const all: Lasting<[u32, boolean][]> = [
        [start, before],
        [(end - 1) >>> 0, behind],
      ];
      for (const [at, isKeptApart] of all) found.push(new ReplacedText(at, (at + 1) >>> 0, isKeptApart ? kept(letters(" ")) : NOTHING));
    }
  }
  return found.moved();
}

class HeadsHead implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly text: Bytes,
    readonly types: Lasting<[u32, u32][]>,
    public firstType: usize,
    public typesThatEndBy: [usize, usize],
    readonly expressions: Inline<Pinned<Vec<[u32, u32]>>>,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    readonly parts: Inline<Pinned<Vec<ReplacedText>>>,
  ) {}

  removes(this: Pinned<HeadsHead>, at: usize): boolean {
    const [asked, passed]: [usize, usize] = this.typesThatEndBy;
    const from = asked <= at ? passed : this.firstType;
    const all = this.types;
    let count = 0;
    for (let i = from; i < all.length; i++) {
      if (all[i][1] > at) break;
      count++;
    }
    const next = from + count;
    this.typesThatEndBy = [at, next];
    const next2 = next < this.types.length ? this.types[next] : null;
    return next2 !== null && next2[0] <= at;
  }

  addExpression(this: Pinned<HeadsHead>, expression: ExprId): void {
    "use inline";
    if (exprIdIsSome(expression)) {
      const start = startOf(this.hir, expression);
      const end = endOfExpr(this.hir, expression);
      this.expressions.push([start, end]);
    }
  }

  addPattern(this: Pinned<HeadsHead>, pattern: PatId): void {
    const hir = this.hir;
    const pattern2 = patIdSome(pattern);
    if (pattern2 === null) return;
    const kind = hir.pats[pattern2].kind;
    switch (kind.kind) {
      case PatKindTag.Object: {
        const properties = kind.value;
        const range = properties.range();
        const all = hir.patProps;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const property = all[i];
          const key = property.key;
          if (key.kind === PropKeyKind.Computed) {
            const key2 = key.value;
            this.addExpression(key2);
          }
          this.addPattern(property.value);
          this.addExpression(property.default_);
        }
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        const range = elements.range();
        const all = hir.patElems;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const element = all[i];
          this.addPattern(element.pat);
          this.addExpression(element.default_);
        }
        return;
      }
      case PatKindTag.Ident:
      case PatKindTag.Missing:
        return;
    }
  }

  skipComment(this: Pinned<HeadsHead>, at: usize): usize | null {
    const at2 = at + 1;
    if (at2 >= this.text.length) return null;
    const c = this.text[at2];
    if (c === ch("/")) {
      const rest = this.text.subarray(at);
      const length = indexOfAny(rest, letters("\n\r"));
      return at + (length ?? rest.length);
    }
    if (c === ch("*")) {
      const rest = this.text.subarray(at + 2);
      const length = indexOf(rest, letters("*/"));
      if (length === null) return null;
      return at + 2 + length + 2;
    }
    return null;
  }

  skipTrivia(this: Pinned<HeadsHead>, at: usize): usize | null {
    for (;;) {
      if (at >= this.text.length) return null;
      const byte = this.text[at];
      if (this.removes(at) || isSpace(byte)) {
        at++;
      } else {
        if (byte === ch("/")) {
          const end = this.skipComment(at);
          if (end !== null) {
            at = end;
            continue;
          }
        }
        return at;
      }
    }
  }

  takeToken(this: Pinned<HeadsHead>, at: usize, nextExpression: Ref<usize>): Token | null {
    for (;;) {
      const nextExpressionAt = nextExpression.value;
      if (!(nextExpressionAt < this.expressions.length && this.expressions.room[nextExpressionAt][0] < at)) break;
      nextExpression.value++;
    }
    const nextExpressionAt = nextExpression.value;
    if (nextExpressionAt < this.expressions.length) {
      const start = this.expressions.room[nextExpressionAt][0];
      const end = this.expressions.room[nextExpressionAt][1];
      if (start === at) return start < end ? new Token(start, end, Kind.Expression) : null;
    }
    const text = this.text;
    const quote = text[at];
    let kind: Kind;
    let length: usize;
    matched: {
      switch (quote) {
        case ch("("):
        case ch("["):
          kind = Kind.Open;
          length = 1;
          break matched;
        case ch(")"):
        case ch("]"):
          kind = Kind.Close;
          length = 1;
          break matched;
        case ch("{"):
          kind = Kind.OpenBrace;
          length = 1;
          break matched;
        case ch("}"):
          kind = Kind.CloseBrace;
          length = 1;
          break matched;
        case ch(","):
          kind = Kind.Comma;
          length = 1;
          break matched;
        case ch(":"):
          kind = Kind.Colon;
          length = 1;
          break matched;
        case ch("*"):
          kind = Kind.Star;
          length = 1;
          break matched;
        case ch("="): {
          const at2 = at + 1;
          if (at2 < text.length && text[at2] === ch(">")) {
            kind = Kind.Arrow;
            length = 2;
            break matched;
          }
          kind = Kind.Equals;
          length = 1;
          break matched;
        }
        case ch("."): {
          const to = at + 3;
          if (at <= to && to <= text.length && isText(text.subarray(at, to), "...")) {
            kind = Kind.Dots;
            length = 3;
            break matched;
          }
          break;
        }
        case ch('"'):
        case ch("'"): {
          let end: usize = at + 1;
          for (;;) {
            if (end >= text.length) return null;
            if (text[end] === quote) break;
            end += 1 + bitOf(text[end] === ch("\\"));
          }
          kind = Kind.Word;
          length = end + 1 - at;
          break matched;
        }
      }
      if (isPartOfWord(quote)) {
        const rest = text.subarray(at);
        const length2 = positionFrom(0, rest.length, i => !isPartOfWord(rest[i]));
        const length3 = length2 ?? rest.length;
        if (containsChar(rest.subarray(0, length3), ch("\\"))) return null;
        kind = Kind.Word;
        length = length3;
        break matched;
      }
      return null;
    }
    const lent: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([at, at + length]);
    const from = lent.value[0];
    const end = lent.value[1];
    const removesPart = anyFrom(from, end, i => this.removes(i));
    return !removesPart ? new Token(at >>> 0, (at + length) >>> 0, kind) : null;
  }

  leaveOut(this: Pinned<HeadsHead>, start: usize, end: usize): void {
    this.parts.push(new ReplacedText(start >>> 0, end >>> 0, NOTHING));
  }

  layGap(this: Pinned<HeadsHead>, from: usize, to: usize, hasSpace: boolean): void {
    const text = this.text;
    let isWritten = !hasSpace;
    let removesSome: boolean = false;
    let at: usize = from;
    while (at < to) {
      if (this.removes(at)) {
        removesSome = true;
        at++;
        continue;
      }
      let end: usize = at;
      while (end < to && !this.removes(end)) end++;
      if (isWritten) {
        this.leaveOut(at, end);
      } else if (text[at] === ch(" ")) {
        if (at + 1 < end) this.leaveOut(at + 1, end);
      } else {
        this.parts.push(new ReplacedText(at >>> 0, end >>> 0, kept(letters(" "))));
      }
      isWritten = true;
      at = end;
    }
    if (isWritten) return;
    const part = !removesSome
      ? new ReplacedText(to >>> 0, to >>> 0, kept(letters(" ")))
      : new ReplacedText(((from >>> 0) - 1) >>> 0, from >>> 0, twoBytes(text[from - 1], ch(" ")));
    this.parts.push(part);
  }

  lay(this: Pinned<HeadsHead>, function_: Func): true | null {
    const hir = this.hir;
    const isArrow = function_.kind === FnKind.Arrow;
    const isAsync = (function_.flags & FLAGS_ASYNC) !== 0;
    const { textStart: start, anchor } = function_;
    if (start > anchor || anchor >= this.text.length) return null;
    this.firstType = partitionPoint(this.types, 0, this.types.length, range => range[1] <= start);
    this.typesThatEndBy = [0, this.firstType];
    this.expressions.length = 0;
    const range = function_.params.range();
    const all = hir.params;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const parameter = all[i];
      this.addPattern(parameter.pat);
      this.addExpression(parameter.default_);
    }
    sortPart(this.expressions.room, 0, this.expressions.length, (x, y) => {
      const x2 = x[0];
      const x3 = y[0];
      const x4 = x[1];
      const x5 = y[1];
      return orderOf(x2, x3) || orderOf(x4, x5);
    });
    this.tokens.length = 0;
    let nextExpression: usize = 0;
    let depth: u32 = 0;
    const skipTrivia = this.skipTrivia(start);
    if (skipTrivia === null) return null;
    let at: usize = skipTrivia;
    if (at !== start) return null;
    if (!isArrow && containsChar(this.text.subarray(start, anchor), ch("["))) at = anchor;
    let body: usize;
    for (;;) {
      const ref = new Ref<usize>(nextExpression);
      const token = this.takeToken(at, ref);
      nextExpression = ref.value;
      if (token === null) return null;
      const inFrontOfParameters = !isArrow && token.start < anchor;
      const kind = token.kind;
      matched: {
        switch (kind) {
          case Kind.Open:
          case Kind.OpenBrace:
            if (!inFrontOfParameters) {
              depth = (depth + 1) >>> 0;
              break matched;
            }
            break;
          case Kind.Close:
          case Kind.CloseBrace:
            if (!inFrontOfParameters) {
              if (depth < 1) return null;
              depth -= 1;
              break matched;
            }
            break;
          case Kind.Word:
          case Kind.Star:
            if (inFrontOfParameters) break matched;
            break;
        }
        if (inFrontOfParameters) return null;
      }
      this.tokens.push(token);
      const skipTrivia = this.skipTrivia(token.end);
      if (skipTrivia === null) return null;
      at = skipTrivia;
      const endsHead = isArrow ? token.kind === Kind.Arrow && token.start === anchor : token.kind === Kind.Close && depth === 0;
      if (endsHead) {
        body = at;
        break;
      }
      if (isArrow && token.start > anchor) return null;
    }
    if (depth !== 0 || (!isArrow && this.text[body] !== ch("{"))) return null;
    const tokens = pinned(this.tokens.taken());
    const kept = (index: usize): boolean => {
      const at = index + 1;
      let kind: [Kind, u8] | null;
      if (at < tokens.length) {
        const next = tokens.room[at];
        kind = [next.kind, this.text[next.start]];
      } else {
        kind = null;
      }
      const before = index >= 1 ? tokens.room[index - 1].kind : null;
      return (
        tokens.room[index].kind !== Kind.Comma ||
        (!((kind !== null && kind[0] === Kind.Close && kind[1] === ch(")")) || (kind !== null && kind[0] === Kind.CloseBrace)) &&
          (kind !== null && kind[0] === Kind.Close ? before !== null && (before === Kind.Comma || before === Kind.Open) : true))
      );
    };
    const end = tokens.length;
    const kept2 = pinned(new Vec<boolean>());
    kept2.reserve(end);
    for (let i = 0; i < end; i++) kept2.push(kept(i));
    const name = bitOf(isAsync);
    let hasBareParameter: boolean = isArrow && name < tokens.length && tokens.room[name].kind === Kind.Word;
    if (hasBareParameter) {
      const at = name + 1;
      hasBareParameter = at < tokens.length && tokens.room[at].kind === Kind.Arrow;
    }
    if (isArrow && !hasBareParameter) {
      if (name >= tokens.length) return null;
      if (tokens.room[name].kind !== Kind.Open) {
        this.tokens.become(tokens);
        return null;
      }
    }
    if (hasBareParameter) {
      const start = tokens.room[name].start;
      const end = tokens.room[name].end;
      const written = this.text.subarray(start, end);
      const buffer = pinned(concat(letters("("), written, letters(")")));
      this.parts.push(new ReplacedText(start, end, buffer.bytes()));
    }
    let last: usize | null = null;
    const tokensEnd = tokens.length;
    for (let index = 0; index < tokensEnd; index++) {
      if (!kept2.room[index]) continue;
      if (last !== null) {
        const left = tokens.room[last];
        const right = tokens.room[index];
        const kind = left.kind;
        const rightKind = right.kind;
        let hasSpace: boolean;
        matched: {
          if (rightKind === Kind.Comma) {
            hasSpace = false;
            break matched;
          }
          switch (kind) {
            case Kind.Open:
              hasSpace = false;
              break matched;
          }
          if (rightKind === Kind.Close) {
            hasSpace = false;
            break matched;
          }
          switch (kind) {
            case Kind.OpenBrace:
              if (rightKind === Kind.CloseBrace) {
                hasSpace = false;
                break matched;
              }
              hasSpace = true;
              break matched;
            case Kind.Comma:
              hasSpace = true;
              break matched;
          }
          if (rightKind === Kind.CloseBrace) {
            hasSpace = true;
            break matched;
          }
          if (rightKind === Kind.Colon) {
            hasSpace = false;
            break matched;
          }
          switch (kind) {
            case Kind.Dots:
              hasSpace = false;
              break matched;
            case Kind.Colon:
            case Kind.Equals:
            case Kind.Arrow:
              hasSpace = true;
              break matched;
          }
          if (rightKind === Kind.Equals || rightKind === Kind.Arrow) {
            hasSpace = true;
            break matched;
          }
          switch (kind) {
            case Kind.Word:
              if (rightKind === Kind.Word) {
                hasSpace = true;
                break matched;
              }
              if (rightKind === Kind.Open) {
                hasSpace = isArrow;
                break matched;
              }
              break;
            case Kind.Star:
              if (rightKind === Kind.Open) {
                hasSpace = true;
                break matched;
              }
              hasSpace = last !== 0;
              break matched;
          }
          hasSpace = false;
        }
        let fromEnd: usize = left.end;
        const from2 = last + 1;
        for (let dropped = from2; dropped < index; dropped++) {
          this.layGap(fromEnd, tokens.room[dropped].start, false);
          this.leaveOut(tokens.room[dropped].start, tokens.room[dropped].end);
          fromEnd = tokens.room[dropped].end;
        }
        this.layGap(fromEnd, right.start, hasSpace);
      }
      last = index as usize | null;
    }
    if (last === null) return null;
    const end2 = tokens.room[last].end;
    this.tokens.become(tokens);
    this.layGap(end2, body, true);
    return true;
  }
}

function isSpace(byte: u8): boolean {
  "use inline";
  switch (byte) {
    case 32:
    case 9:
    case 13:
    case 10:
    case 11:
    case 12:
      return true;
    default:
      return false;
  }
}

function isPartOfWord(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 36 || byte === 35 || byte === 92 || byte >= 128;
}
