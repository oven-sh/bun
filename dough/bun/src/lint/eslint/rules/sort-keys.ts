"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, cut, isText, lower, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../../rust/core.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { isAlphanumericChar } from "../../../../rust/texts.ts";
import { Vec, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, int, letters, subarray } from "dough";
import { containsChar, orderUtf16, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { containsJsLineBreak, jsLineBreakLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { mergeSortSliceBy } from "../../../collections/index-sort.ts";
import { ThrownU32 } from "../../../common/records.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { type Key, KeyKindTag, Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectUsize, optionsObject, optionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import {
  TokenKind,
  type TokensToken,
  commentsBefore,
  commentsIn,
  nextToken,
  tokenBefore as tokensTokenBefore,
  tokensBetween2,
} from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { getStaticKeyName } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { naturalCompare, toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require object keys to be sorted. */
export class SortKeys implements Value {
  constructor(
    readonly isDescending: boolean,
    readonly isInsensitive: boolean,
    readonly isNatural: boolean,
    readonly minKeys: usize,
    readonly allowsLineSeparatedGroups: boolean,
    readonly ignoresComputedKeys: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("sort-keys", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Object]);
  }

  /**
   * oxlint's `collectFixableProperties`: returns `null` unless every property's name is known, they form one
   * group, spreads only come before and after them, and every comment moves with a property. `fixes` has the fixes
   * of the object literals in `props`.
   */
  collectFixableProperties(
    given: [Span, List<Prop>],
    fixes: Pinned<IdMap<Expr, [Span, Pinned<Buf>] | null>>,
  ): Pinned<Vec<FixableProperty>> | null {
    "use cold";
    const [whole, props] = given;
    const prop = props.first(Prop);
    if (prop === null) return null;
    const file = prop.file;
    // Every comment query below is inside the object, so one check up front can skip them all.
    const objectHasComments = commentsIn(file, whole).next() !== null;
    let hasSpreadAfter: boolean = false;
    let hasGroupEnded: boolean = false;
    const found = pinned(roomy<FixableProperty>(props.getLen(Prop)));
    // The span of the previous property, and true if that's a spread.
    const before = Span.empty(whole.start);
    let before2 = before;
    let isAfterSpread: boolean = false;
    let after: Prop | ThrownU32 = new ThrownU32(whole.start);
    let count = 0;
    for (const prop of props.each(Prop)) {
      const i = count++;
      const next = props.get(i + 1, Prop);
      const span = objectHasComments ? liftPropertySpan(file, prop, after, next !== null ? next.span().start : whole.end) : prop.span();
      after = prop as Prop | ThrownU32;
      // Between two spreads there can be comments.
      const key = prop.key();
      const at = before2.between(span);
      if (objectHasComments && commentsIn(file, at).next() !== null && !(isAfterSpread && key === null)) return null;
      before2 = span;
      isAfterSpread = key === null;
      if (key === null) {
        hasSpreadAfter = found.length !== 0;
        continue;
      }
      if (hasSpreadAfter || hasGroupEnded) return null;
      hasGroupEnded = this.allowsLineSeparatedGroups && next !== null && hasEmptyLine(slice(file, prop.span().between(next.span())));
      const it = prop.value();
      const value = it !== null && it.tag() === ExprTag.Object && !it.isParenthesized() ? it : null;
      const propertyName = getPropertyName(key, true);
      if (propertyName === null) return null;
      let nested: [Span, Pinned<Buf>] | null;
      if (value !== null) {
        const f = (it: Expr): [Span, Pinned<Buf>] | null => {
          const span = fixes.get_3(it);
          if (span === undefined) return null;
          return span;
        };
        nested = f(value);
      } else {
        nested = null;
      }
      found.push(new FixableProperty(/* key */ propertyName, span, nested, /* hasComma */ span.end > prop.span().end));
    }
    const at = Span.after(before2, whole.end);
    return !(objectHasComments && commentsIn(file, at).next() !== null) ? found : null;
  }

  /** oxlint's `buildObjectFix`. */
  buildObjectFix(object: Expr, fixes: Pinned<IdMap<Expr, [Span, Pinned<Buf>] | null>>): [Span, Pinned<Buf>] | null {
    "use cold";
    const list = object.asObject();
    if (list === null) return null;
    const file = object.file;
    const props = this.collectFixableProperties([object.span(), list], fixes);
    if (props === null) return null;
    if (props.length === 0) return null;
    if (props.length === 0) return null;
    const first = props.room[0];
    const last = props.room[props.length - 1];
    const sorted = pinned(vecOf(props.all().slice()));
    // With `natural` the comparison isn't transitive: `a10` < `a1b` < `a2` < `a10`. After the sort, a key is still
    // never greater than the next one, which is all the rule checks, so fixed code isn't reported again.
    mergeSortSliceBy(sorted.all(), (a, b) => {
      const order = oxlintCompareKeys(cowDeref_U8s(a.key), cowDeref_U8s(b.key), this.isNatural, this.isInsensitive);
      if (this.isDescending) return 0 - order;
      return order;
    });
    const fixablePropertys = sorted.all();
    const propsFixablePropertys = props.all();
    const count = Math.min(fixablePropertys.length, propsFixablePropertys.length);
    const isInOrder = allFrom(0, count, i => fixablePropertys[i].span.equals(propsFixablePropertys[i].span));
    if (isInOrder && props.all().every(x => x.nested === null)) return null;
    // The text between the first two properties, without the `,`, becomes the separator for all of them.
    const raw: Bytes = 1 < props.length ? slice(file, first.span.between(props.room[1].span)) : letters(" ");
    const between = splitOnceChar(raw, ch(",")) ?? [raw, OF_TEXT_TABLE];
    const replaced = Span.new(first.span.start, last.span.end);
    const text = pinned(new Buf(replaced.len() + 8));
    const sortedFixablePropertys = sorted.all();
    for (let index = 0; index < sortedFixablePropertys.length; index++) {
      const prop = sortedFixablePropertys[index];
      let from: u32 = prop.span.start;
      const nested = prop.nested;
      if (nested !== null) {
        const [nested2, inner] = nested;
        text.add(slice(file, Span.before(from, nested2)));
        text.add(inner.bytes());
        from = nested2.end;
      }
      text.add(slice(file, Span.new(from, prop.span.end)));
      const isLast = index + 1 === sorted.length;
      if (!prop.hasComma && (!isLast || last.hasComma)) text.push(ch(","));
      if (!isLast) {
        text.add(between[0]);
        text.add(between[1]);
      }
    }
    return [replaced, text];
  }

  /** Runs `SortKeys.buildObjectFix` on `root`, after running it on the object literals that are values in it. */
  fixAsOxlint(root: Expr, fixes: Pinned<IdMap<Expr, [Span, Pinned<Buf>] | null>>): [Span, Pinned<Buf>] | null {
    "use cold";
    const pending = pinned(new Vec<Expr>(96));
    if (!fixes.containsKey(root)) pending.push(root);
    while (pending.length > 0) {
      const object = pending.room[pending.length - 1];
      const count = pending.length;
      const props = object.asObject();
      if (props !== null) {
        for (const prop of props.each(Prop)) {
          const value = prop.value();
          if (value === null) continue;
          if (value.tag() === ExprTag.Object && !value.isParenthesized() && !fixes.containsKey(value)) pending.push(value);
        }
      }
      if (pending.length === count) {
        if (pending.length > 0) pending.pop();
        const fix = this.buildObjectFix(object, fixes);
        fixes.insert_2(object, fix);
      }
    }
    const span = fixes.get_3(root);
    if (span === undefined) return null;
    return span !== null ? [span[0], span[1].clone()] : null;
  }

  isValidOrder(a: Bytes, b: Bytes, isOxlint: boolean): boolean {
    if (isOxlint) {
      const order = oxlintCompareKeys(a, b, this.isNatural, this.isInsensitive);
      return order !== (this.isDescending ? -1 : 1);
    }
    let a2: Bytes;
    let b2: Bytes;
    if (this.isDescending) {
      a2 = b;
      b2 = a;
    } else {
      a2 = a;
      b2 = b;
    }
    let a3: Cow<Bytes, Pinned<Buf>>;
    let b3: Cow<Bytes, Pinned<Buf>>;
    if (this.isInsensitive) {
      a3 = toLowerCase(a2);
      b3 = toLowerCase(b2);
    } else {
      a3 = { kind: CowKind.Borrowed, value: a2 };
      b3 = { kind: CowKind.Borrowed, value: b2 };
    }
    const order = this.isNatural ? naturalCompare(cowDeref_U8s(a3), cowDeref_U8s(b3)) : orderUtf16(cowDeref_U8s(a3), cowDeref_U8s(b3));
    return order !== 1;
  }

  static new(options: Lasting<Json[]>): SortKeys {
    const object = optionsObject(options, 1);
    return new SortKeys(
      /* isDescending */ optionsStr(options, 0) === "desc",
      /* isInsensitive */ !objectBoolOr(object, "caseSensitive", true),
      /* isNatural */ objectBoolOr(object, "natural", false),
      /* minKeys */ objectUsize(object, "minKeys") ?? 2,
      /* allowsLineSeparatedGroups */ objectBoolOr(object, "allowLineSeparatedGroups", false),
      /* ignoresComputedKeys */ objectBoolOr(object, "ignoreComputedKeys", false),
    );
  }

  start(given: File): Pinned<IdMap<Expr, [Span, Pinned<Buf>] | null>> | null {
    return IdMap.default_3();
  }

  onExpr(object: Expr, cx: Pinned<Cx<SortKeys, Pinned<IdMap<Expr, [Span, Pinned<Buf>] | null>>>>): void {
    const props = object.asObject();
    if (props === null) return;
    if (props.getLen(Prop) < this.minKeys) return;
    const isOxlint = cx.base.file.language.isOxlint;
    let isPattern: boolean | null = null as boolean | null;
    let prevNode: Prop | null = null as Prop | null;
    let prevName: Cow<Bytes, Pinned<Buf>> | null = null as Cow<Bytes, Pinned<Buf>> | null;
    let prevBlankLine: boolean = false;
    for (const prop of props.each(Prop)) {
      const key = prop.key();
      if (key === null) {
        prevName = null;
        continue;
      }
      if (this.ignoresComputedKeys && key.isComputed()) {
        prevName = null;
        continue;
      }
      let startsGroup = this.allowsLineSeparatedGroups;
      if (startsGroup) {
        startsGroup = prevBlankLine;
        if (!startsGroup) startsGroup = prevNode !== null && isBlankLineBetween(cx.base.file, prevNode, prop);
      }
      prevNode = prop as Prop | null;
      const thisName = getPropertyName(key, isOxlint);
      if (thisName === null) {
        prevBlankLine ||= startsGroup;
        continue;
      }
      const cow = thisName;
      const cow2: Cow<Bytes, Pinned<Buf>> = cow.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: cow.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(cow.value.bytes())) };
      const before: Cow<Bytes, Pinned<Buf>> | null = prevName;
      prevName = cow2 as Cow<Bytes, Pinned<Buf>> | null;
      if (startsGroup) {
        prevBlankLine = false;
        continue;
      }
      if (before !== null && !this.isValidOrder(cowDeref_U8s(before), cowDeref_U8s(thisName), isOxlint)) {
        if (isPattern === null) isPattern = isAssignmentTarget(object);
        if (isPattern) return;
        // oxlint reports an object once, without any names, and points at the whole object.
        if (isOxlint) {
          const gone = pinned(
            cx.report(object, SORT_KEYS).fix((fixer): Pinned<Fix> | null => {
              const fixAsOxlint = this.fixAsOxlint(object, cx.state);
              if (fixAsOxlint === null) return null;
              const [replaced, text] = fixAsOxlint;
              return fixerReplace<Span, Pinned<Buf>>(fixer, replaced, text);
            }),
          );
          gone.drop();
          return;
        }
        const gone = pinned(
          cx
            .report(key.innerSpan(cx.base.file), SORT_KEYS)
            .data("thisName", thisName)
            .data("prevName", before)
            .data("order", this.isDescending ? "desc" : "asc")
            .data("insensitive", this.isInsensitive ? "insensitive " : "")
            .data("natural", this.isNatural ? "natural " : ""),
        );
        gone.drop();
      }
    }
  }
}

const SORT_KEYS: Message = Message.new(
  "sortKeys",
  "Expected object keys to be in {{natural}}{{insensitive}}{{order}}ending order. '{{thisName}}' should be before '{{prevName}}'.",
);

/** Returns the property's static name, or else the name of the identifier in `[name]`, which oxlint skips. */
function getPropertyName(key: Key, isOxlint: boolean): Cow<Bytes, Pinned<Buf>> | null {
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident) {
    const name = kind.value;
    return { kind: CowKind.Borrowed, value: name.bytes() };
  }
  if (kind.kind === KeyKindTag.Computed) {
    const e = kind.value;
    const staticKeyName = getStaticKeyName(key);
    if (staticKeyName !== null) return staticKeyName;
    const ident = e.asIdent();
    return ident !== null && !isOxlint ? { kind: CowKind.Borrowed, value: ident.bytes() } : null;
  }
  return getStaticKeyName(key);
}

/** True if there's a blank line between `previous` and `current` that isn't inside a token or a comment. */
function isBlankLineBetween(file: File, previous: Prop, current: Prop): boolean {
  let line: u32 = lineOf(file, previous.span().end);
  const lastLine = lineOf(file, current.span().start);
  if ((lastLine - line) >>> 0 <= 1) return false;
  const iterator = pinned(tokensBetween2(file, previous, current).withComments());
  for (let token: TokensToken | null = iterator.next(); token !== null; token = iterator.next()) {
    if ((lineOf(file, token.raw.start) - line) >>> 0 > 1) return true;
    line = lineOf(file, token.raw.end);
  }
  return (lastLine - line) >>> 0 > 1;
}

/**
 * oxlint's `takeNumeric`: returns the number that starts with the digit `first` and continues in `rest`. It wraps on
 * overflow, and also consumes the character after the number.
 */
function takeNumeric(rest: Ref<Lasting<u32[]>>, first: u32): u32 {
  let sum: u32 = (first - 48) >>> 0;
  outer: for (;;) {
    const left = rest.value;
    if (left.length === 0) break;
    rest.value = subarray(left, 1);
    const c = left[0];
    switch (c) {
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
        sum = ((Math.imul(sum, 10) >>> 0) + ((c - 48) >>> 0)) >>> 0;
        break;
      default:
        break outer;
    }
  }
  return sum;
}

/**
 * oxlint's `compareKeys`: compares UTF-8 bytes, or uses its own `naturalCompare`. Case folding only applies to ASCII
 * letters.
 */
function oxlintCompareKeys(a: Bytes, b: Bytes, isNatural: boolean, isInsensitive: boolean): int {
  if (!isNatural) {
    const all = pinned(new Buf());
    all.reserve(a.length);
    for (const item of a) all.push(isInsensitive ? lower(item) : item);
    const buf = pinned(new Buf());
    buf.reserve(b.length);
    for (const item of b) buf.push(isInsensitive ? lower(item) : item);
    return orderOfBytes(all.bytes(), buf.bytes());
  }
  let iterator = wtf8Codepoints(a);
  let iterator2 = wtf8Codepoints(b);
  const all = pinned(new Vec<u32>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    all.push(result[1]);
  }
  let allA = all.all();
  const vec = pinned(new Vec<u32>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator2);
    const result = wtf8CodepointsNext(ref);
    iterator2 = ref.value;
    if (result === null) break;
    vec.push(result[1]);
  }
  let vecB = vec.all();
  for (;;) {
    const left = allA;
    if (left.length > 0) allA = subarray(left, 1);
    const it = left.length > 0 ? left[0] : null;
    const left2 = vecB;
    if (left2.length > 0) vecB = subarray(left2, 1);
    if (it === null && left2.length === 0) return 0;
    if (it !== null && left2.length === 0) return 1;
    if (it === null && left2.length > 0) return -1;
    if (!(it !== null && left2.length > 0)) unreachable();
    const y = left2[0];
    const x: u32 = isInsensitive && it >= 65 && it <= 90 ? (it + 32) >>> 0 : it;
    const y2: u32 = isInsensitive && y >= 65 && y <= 90 ? (y + 32) >>> 0 : y;
    if (x === y2) continue;
    if (x >= 48 && x <= 57 && y2 >= 48 && y2 <= 57) {
      const ref = new Ref<Lasting<u32[]>>(allA);
      const result = takeNumeric(ref, x);
      allA = ref.value;
      const ref2 = new Ref<Lasting<u32[]>>(vecB);
      const numeric = takeNumeric(ref2, y2);
      vecB = ref2.value;
      const order = orderOf(result, numeric);
      if (order === 0) continue;
      return order;
    }
    const fromU322 = fromU32(x);
    const fromU323 = fromU32(y2);
    const x2 = fromU322 !== null && isAlphanumericChar(fromU322);
    const x3 = fromU323 !== null && isAlphanumericChar(fromU323);
    if (x2 && !x3) return 1;
    if (!x2 && x3) return -1;
    return orderOf(x, y2);
  }
}

/** oxlint's `FixableProperty`. */
class FixableProperty implements Value {
  constructor(
    readonly key: Cow<Bytes, Pinned<Buf>>,
    /** The result of `liftPropertySpan`. */
    readonly span: Span,
    /** The fix for the value, if it's an object literal. */
    readonly nested: [Span, Pinned<Buf>] | null,
    /** True if `span` extends to a comment after the `,`. */
    readonly hasComma: boolean,
  ) {}
}

/** oxlint's `hasBlankLine`: true if a line after the first is completely empty. */
function hasEmptyLine(text: Bytes): boolean {
  let at: usize = 0;
  let isAfterBreak: boolean = false;
  while (at <= text.length && at !== text.length) {
    const rest = cut(text, at);
    const len = jsLineBreakLen(rest);
    if (len > 0 && isAfterBreak) return true;
    isAfterBreak = len > 0;
    at += Math.max(len, 1);
  }
  return false;
}

/**
 * oxlint's `liftPropertySpan`: returns the property's span, extended back to the first JSDoc comment that oxc
 * attaches to it (the ones before it that aren't on the previous token's line), and forward to the end of a `// ..`
 * after its `,` on the same line. `after` is the previous property, or the object's start. `boundary` is the next
 * property's start, or the object's end.
 */
function liftPropertySpan(file: File, prop: Prop, after: Prop | ThrownU32, boundary: u32): Span {
  "use cold";
  const whole = prop.span();
  let lifted = whole;
  // The `{`, or the `,`.
  let tokenBefore: Span | null;
  if (!(after instanceof ThrownU32)) {
    const span = nextToken(file.hir.text, after.span().end);
    tokenBefore = isText(slice(file, span), ",") ? span : null;
  } else {
    const start = after.error;
    tokenBefore = Span.new(start, (start + 1) >>> 0);
  }
  let tokenBefore2: Span | null;
  if (tokenBefore !== null) {
    tokenBefore2 = tokenBefore;
  } else {
    const before = tokensTokenBefore(file, prop);
    tokenBefore2 = before !== null ? before.span() : null;
  }
  const at = whole.start;
  const isOnPreviousTokenLine = tokenBefore2 !== null && !containsJsLineBreak(slice(file, Span.after(tokenBefore2, at)));
  const iterator = pinned(commentsBefore(file, prop));
  for (;;) {
    const comment = iterator.nextBack();
    if (comment === null) break;
    if (!isOnPreviousTokenLine && tokenBefore2 !== null && !containsJsLineBreak(slice(file, Span.after(tokenBefore2, comment.raw.start))))
      break;
    const value = comment.commentValue();
    if (comment.raw.kind === TokenKind.Block && startsWithText(value, "*") && value.some(x => x !== ch("*")))
      lifted = lifted.withStart(comment.raw.start);
  }
  const comment = commentsIn(file, Span.after(whole, boundary)).next();
  if (comment !== null && comment.raw.kind === TokenKind.Line) {
    const between = slice(file, whole.between(comment.span()));
    if (containsChar(between, ch(",")) && !containsChar(between, 10)) lifted = lifted.withEnd(comment.raw.end);
  }
  return lifted;
}
