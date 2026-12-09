"use on demand";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { type Aim, Ptr, aim, aimed } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { bitOf, ch, u64 } from "dough";
import { lengthOfLeadingWhitespaceAscii } from "../bun-core/string/immutable.ts";
import { integerBitSetSet } from "../collections/bit-set.ts";
import { Display } from "../model/core/fmt.ts";
import type { SlicedString } from "./index.ts";
import { Group } from "./intersects.ts";
import { Comparator, Op, Range } from "./semver-range.ts";
import { type ParseResult, TAG_ZERO_PRE, Tag, VersionType, ZERO, versionTypeParse } from "./version.ts";

export class GroupFormatterAsDisplay extends Display {
  constructor(readonly it: Gc<Ref<GroupFormatter>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return this.it.value.fmt(a);
  }
}

class ToNextOfList extends Ptr<Pinned<List> | null> {
  constructor(private readonly it: Pinned<List>) {
    super();
  }

  get(): Pinned<List> | null {
    return this.it.next;
  }

  set(x: Pinned<List> | null): void {
    this.it.next = x;
  }
}

class ToNextOfQuery extends Ptr<Pinned<Query> | null> {
  constructor(private readonly it: Pinned<Query>) {
    super();
  }

  get(): Pinned<Query> | null {
    return this.it.next;
  }

  set(x: Pinned<Query> | null): void {
    this.it.next = x;
  }
}

/**
 * Linked-list of AND ranges
 * "^1 ^2"
 * ----|-----
 * That is two Query
 */
export class Query implements Value {
  constructor(
    readonly range: Inline<Pinned<Range>>,
    public next: Pinned<Query> | null,
  ) {}

  moved(): Query {
    return new Query(this.range.copy(), this.next);
  }

  become(this: Pinned<Query>, other: Query): void {
    this.range.become(other.range);
    this.next = other.next;
  }

  static default(): Query {
    return new Query(Range.default(), null);
  }

  clone(this: Pinned<Query>): Query {
    const out = pinned(new Query(this.range.copy(), null));
    let src = this.next;
    let dst: Aim<Pinned<Query> | null> = new ToNextOfQuery(out);
    for (;;) {
      if (src === null) break;
      aim<Pinned<Query> | null>(dst, new Query(src.range.copy(), null));
      const slot = aimed<Pinned<Query> | null>(dst)!;
      src = src.next;
      dst = new ToNextOfQuery(slot);
    }
    return out.moved();
  }

  fmt(this: Pinned<Query>, buf: Bytes): QueryFormatter {
    return new QueryFormatter(this, buf);
  }

  /** The version when this AND chain is one `=version` comparator. */
  exactVersion(this: Pinned<Query>): VersionType<u64> | null {
    "use inline";
    const range = this.range;
    return this.next === null && range.left.op === Op.Eql && !range.hasRight() ? range.left.version : null;
  }

  eql(this: Pinned<Query>, rhs: Pinned<Query>): boolean {
    let lhs = this;
    let rhs2 = rhs;
    for (;;) {
      if (!lhs.range.eql(rhs2.range)) return false;
      const lhsNext = lhs.next;
      if (lhsNext === null) return rhs2.next === null;
      const rhsNext = rhs2.next;
      if (rhsNext === null) return false;
      lhs = lhsNext;
      rhs2 = rhsNext;
    }
  }

  satisfies(this: Pinned<Query>, version: VersionType<u64>, queryBuf: Bytes, versionBuf: Bytes): boolean {
    let node = this;
    for (;;) {
      if (!node.range.copy().satisfies(version, queryBuf, versionBuf)) return false;
      const next = node.next;
      if (next !== null) node = next;
      else return true;
    }
  }

  satisfiesPre(this: Pinned<Query>, version: VersionType<u64>, queryBuf: Bytes, versionBuf: Bytes, preMatched: Ref<boolean>): boolean {
    let node = this;
    for (;;) {
      if (!node.range.copy().satisfiesPre(version, queryBuf, versionBuf, preMatched)) return false;
      const next = node.next;
      if (next !== null) node = next;
      else return true;
    }
  }

  /** `*` (a lone `>=0.0.0`). `>=0.0.0-0` is not `*`. */
  isStar(this: Pinned<Query>): boolean {
    const range = this.range;
    return (
      this.next === null && range.left.op === Op.Gte && range.left.version.isZero() && !range.left.version.tag.hasPre() && !range.hasRight()
    );
  }
}

class QueryFormatter implements Value {
  constructor(
    readonly query: Pinned<Query>,
    readonly buffer: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    const this_ = this.query;
    const ptr = this_.next;
    if (ptr !== null) {
      if (ptr.range.hasLeft() || ptr.range.hasRight()) {
        f.add(`${formatted(f => this_.range.fmt(this.buffer).fmt(f))} && ${formatted(f => ptr.range.fmt(this.buffer).fmt(f))}`);
        return true;
      }
    }
    f.add(formatted(f => this_.range.fmt(this.buffer).fmt(f)));
    return true;
  }
}

/**
 * Linked-list of Queries OR'd together
 * "^1 || ^2"
 * ----|-----
 * That is two List
 */
export class List implements Value {
  constructor(
    readonly head: Inline<Pinned<Query>>,
    public next: Pinned<List> | null,
  ) {}

  moved(): List {
    return new List(this.head.moved(), this.next);
  }

  become(this: Pinned<List>, other: List): void {
    this.head.become(other.head);
    this.next = other.next;
  }

  static default(): List {
    return new List(Query.default(), null);
  }

  clone(this: Pinned<List>): List {
    const out = pinned(new List(this.head.clone(), null));
    let src = this.next;
    let dst: Aim<Pinned<List> | null> = new ToNextOfList(out);
    for (;;) {
      if (src === null) break;
      aim<Pinned<List> | null>(dst, new List(src.head.clone(), null));
      const slot = aimed<Pinned<List> | null>(dst)!;
      src = src.next;
      dst = new ToNextOfList(slot);
    }
    return out.moved();
  }

  fmt(this: Pinned<List>, buf: Bytes): ListFormatter {
    return new ListFormatter(this, buf);
  }

  satisfies(this: Pinned<List>, version: VersionType<u64>, listBuf: Bytes, versionBuf: Bytes): boolean {
    "use inline";
    let node = this;
    for (;;) {
      if (node.head.satisfies(version, listBuf, versionBuf)) return true;
      const next = node.next;
      if (next !== null) node = next;
      else return false;
    }
  }

  satisfiesPre(this: Pinned<List>, version: VersionType<u64>, listBuf: Bytes, versionBuf: Bytes): boolean {
    // `version` has a prerelease tag:
    // - needs to satisfy each comparator in the query (<comparator> AND <comparator> AND ...) like normal comparison
    // - if it does, also needs to match major, minor, patch with at least one of the other versions
    //   with a prerelease
    // https://github.com/npm/node-semver/blob/ac9b35769ab0ddfefd5a3af4a3ecaf3da2012352/classes/range.js#L505
    let node = this;
    for (;;) {
      let preMatched: boolean = false;
      const ref = new Ref<boolean>(preMatched);
      const result = node.head.satisfiesPre(version, listBuf, versionBuf, ref);
      preMatched = ref.value;
      if (result && preMatched) return true;
      const next = node.next;
      if (next !== null) node = next;
      else return false;
    }
  }

  eql(this: Pinned<List>, rhs: Pinned<List>): boolean {
    let lhs = this;
    let rhs2 = rhs;
    for (;;) {
      if (!lhs.head.eql(rhs2.head)) return false;
      const lhsNext = lhs.next;
      if (lhsNext === null) return rhs2.next === null;
      const rhsNext = rhs2.next;
      if (rhsNext === null) return false;
      lhs = lhsNext;
      rhs2 = rhsNext;
    }
  }
}

class ListFormatter implements Value {
  constructor(
    readonly list: Pinned<List>,
    readonly buffer: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    let this_ = this.list;
    for (;;) {
      const ptr = this_.next;
      if (ptr === null) break;
      const formatter = new Formatter();
      this_.head.fmt(this.buffer).fmt(formatter);
      f.add(`${formatter.text} || `);
      this_ = ptr;
    }
    const formatter = new Formatter();
    this_.head.fmt(this.buffer).fmt(formatter);
    f.add(formatter.text);
    return true;
  }
}

export const FLAGS_PRE: usize = 1;
export const FLAGS_BUILD: usize = 0;
export const FLAGS_SKIPPED: usize = 2;

export class GroupFormatter implements Value {
  constructor(
    readonly group: Pinned<Group>,
    readonly buf: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    const this_ = this.group;
    if (this_.isEmpty()) return true;
    if (this_.head.next === null && this_.head.head.next === null) {
      f.add(formatted(f => this_.head.fmt(this.buf).fmt(f)));
      return true;
    }
    let list = this_.head;
    for (;;) {
      const next = list.next;
      if (next === null) break;
      const formatter = new Formatter();
      list.fmt(this.buf).fmt(formatter);
      f.add(`${formatter.text} && `);
      list = next;
    }
    const formatter = new Formatter();
    list.fmt(this.buf).fmt(formatter);
    f.add(formatter.text);
    return true;
  }
}

export class Token implements Value {
  constructor(
    readonly tag: TokenTag,
    readonly wildcard: Wildcard,
  ) {}

  withTag(value: TokenTag): Token {
    "use inline";
    return new Token(value, this.wildcard);
  }

  withWildcard(value: Wildcard): Token {
    "use inline";
    return new Token(this.tag, value);
  }

  static default(): Token {
    return new Token(TokenTag.None, Wildcard.None);
  }

  /**
   * `floor` is the tag of a lower bound that's derived instead of written. It's empty, or `-0`
   * with `includePrerelease`.
   */
  toRange(parsed: Pinned<ParseResult>, floor: Tag): Range {
    const version = parsed.version;
    // Only read for `Wildcard.Major`, which is valid only when it is a written `x`, `X` or `*`.
    const wildcardIsWritten = parsed.valid;
    switch (this.tag) {
      case TokenTag.Caret: {
        // Allows changes that do not modify the left-most non-zero element in the [major, minor, patch] tuple
        // https://github.com/npm/node-semver/blob/3a8a4309ae986c1967b3073ba88c9e69433d44cb/classes/range.js#L302-L353
        let range: Pinned<Range> = Range.default();
        block: {
          const major = version.major;
          if (major === null) {
            if (wildcardIsWritten) range = Range.initWildcard(version.min(), Wildcard.Major, floor);
            break block;
          }
          range.left = new Comparator(Op.Gte, new VersionType<u64>(major, /* minor */ ZERO, /* patch */ ZERO, /* tag */ floor));
          const minor = version.minor;
          if (minor !== null) {
            range.left = range.left.withVersion(range.left.version.withMinor(minor));
            const patch = version.patch;
            if (patch !== null) {
              range.left = range.left.withVersion(range.left.version.withPatch(patch));
              range.left = range.left.withVersion(range.left.version.withTag(version.tag));
              if (major === 0n) {
                if (!version.tag.hasPre())
                  range.left = range.left.withVersion(range.left.version.withTag(range.left.version.tag.withPre(floor.pre)));
                range.right = minor === 0n ? Comparator.ltNextPatch(0n, 0n, patch) : Comparator.ltNextMinor(0n, minor);
                break block;
              }
            } else if (major === 0n) {
              range.right = Comparator.ltNextMinor(0n, minor);
              break block;
            }
          }
          range.right = Comparator.ltNextMajor(major);
        }
        return range.copy();
      }
      case TokenTag.Tilda: {
        // https://github.com/npm/node-semver/blob/3a8a4309ae986c1967b3073ba88c9e69433d44cb/classes/range.js#L261-L287
        let range: Pinned<Range> = Range.default();
        const major = version.major;
        if (major === null) {
          if (wildcardIsWritten) range = Range.initWildcard(version.min(), Wildcard.Major, floor);
        } else {
          range.left = new Comparator(Op.Gte, new VersionType<u64>(major, /* minor */ ZERO, /* patch */ ZERO, Tag.default()));
          const minor = version.minor;
          if (minor !== null) {
            range.left = range.left.withVersion(range.left.version.withMinor(minor));
            const patch = version.patch;
            if (patch !== null) {
              range.left = range.left.withVersion(range.left.version.withPatch(patch));
              range.left = range.left.withVersion(range.left.version.withTag(version.tag));
            }
            range.right = Comparator.ltNextMinor(major, minor);
          } else {
            range.right = Comparator.ltNextMajor(major);
          }
        }
        return range.copy();
      }
      case TokenTag.None:
        unreachable();
      case TokenTag.Version:
        if (this.wildcard !== Wildcard.None) return Range.initWildcard(version.min(), this.wildcard, floor);
        return new Range(new Comparator(Op.Eql, version.min()), Comparator.default());
    }
    // node-semver's `replaceXRange`
    const tag = this.tag as TokenTag;
    let op: Op;
    switch (tag) {
      case TokenTag.Gt:
        op = Op.Gt;
        break;
      case TokenTag.Gte:
        op = Op.Gte;
        break;
      case TokenTag.Lt:
        op = Op.Lt;
        break;
      case TokenTag.Lte:
        op = Op.Lte;
        break;
      default:
        unreachable();
    }
    const major = version.major ?? 0n;
    const minor = version.minor ?? 0n;
    const op2 = op as Op;
    const wildcard = this.wildcard;
    let left: Comparator;
    if (wildcard === Wildcard.None) {
      left = new Comparator(op, version.min());
    } else if ((op2 === Op.Gt || op2 === Op.Lt) && wildcard === Wildcard.Major && wildcardIsWritten) {
      // An operator before text that is not a version (`>latest`, `>xenial`) also gets here.
      left = Comparator.nullSet();
    } else {
      if (wildcard === Wildcard.Major) return Range.initWildcard(version.min(), Wildcard.Major, floor);
      if (op2 === Op.Gte) left = new Comparator(op, new VersionType<u64>(major, minor, /* patch */ ZERO, /* tag */ floor));
      else if (op2 === Op.Lt) left = new Comparator(op, new VersionType<u64>(major, minor, /* patch */ ZERO, TAG_ZERO_PRE));
      else if (op2 === Op.Gt && wildcard === Wildcard.Minor) left = Comparator.gteNextMajor(major, floor);
      else if (op2 === Op.Gt && wildcard === Wildcard.Patch) left = Comparator.gteNextMinor(major, minor, floor);
      else if (wildcard === Wildcard.Minor) left = Comparator.ltNextMajor(major);
      else left = Comparator.ltNextMinor(major, minor);
    }
    return new Range(left, Comparator.default());
  }
}

export const enum TokenTag {
  None,
  Gt,
  Gte,
  Lt,
  Lte,
  Version,
  Tilda,
  Caret,
}

export const enum Wildcard {
  None,
  Major,
  Minor,
  Patch,
}

export function parse(input: Bytes, sliced: SlicedString): Group {
  return parseWith(input, sliced, Tag.default());
}

/**
 * Like `parse`, but with node-semver's `includePrerelease`, for `satisfiesIncludingPrerelease`.
 * `1.x` starts at `1.0.0-0`, and `>1` at `2.0.0-0`.
 */
export function parseIncludingPrerelease(input: Bytes, sliced: SlicedString): Group {
  return parseWith(input, sliced, TAG_ZERO_PRE);
}

function parseWith(input: Bytes, sliced: SlicedString, floor: Tag): Group {
  let i: usize = 0;
  const list = pinned(Group.default());
  let tail = list.head;
  let nextQuery: Aim<Pinned<Query> | null> = new ToNextOfQuery(tail.head);
  let appended: boolean = false;
  let token = Token.default();
  let isOr: boolean = false;
  // Only spaces lie between the cursor and the last comparator, and that comparator is valid.
  let afterComparator: boolean = false;
  let skipRound: boolean;
  while (i < input.length) {
    skipRound = false;
    let noOperator: boolean = false;
    const c = input[i];
    switch (c) {
      case ch(">"):
      case ch("<"): {
        i++;
        // "< =1" is "<=1"
        while (i < input.length && input[i] === ch(" ")) i++;
        const orEqual = i < input.length && input[i] === ch("=");
        i += bitOf(orEqual);
        token = token.withTag(
          c === ch(">") && !orEqual ? TokenTag.Gt : c === ch(">") && orEqual ? TokenTag.Gte : !orEqual ? TokenTag.Lt : TokenTag.Lte,
        );
        while (i < input.length && input[i] === ch(" ")) i++;
        break;
      }
      case ch("="):
      case ch("v"):
        token = token.withTag(TokenTag.Version);
        noOperator = true;
        i++;
        while (i < input.length && input[i] === ch(" ")) i++;
        break;
      case ch("~"):
        token = token.withTag(TokenTag.Tilda);
        i++;
        if (i < input.length && input[i] === ch(">")) i++;
        while (i < input.length && input[i] === ch(" ")) i++;
        break;
      case ch("^"):
        token = token.withTag(TokenTag.Caret);
        i++;
        while (i < input.length && input[i] === ch(" ")) i++;
        break;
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
      case ch("X"):
      case ch("x"):
      case ch("*"):
        token = token.withTag(TokenTag.Version);
        noOperator = true;
        break;
      case ch("|"):
        i++;
        while (i < input.length && input[i] === ch("|")) i++;
        while (i < input.length && input[i] === ch(" ")) i++;
        isOr = true;
        token = token.withTag(TokenTag.None);
        skipRound = true;
        break;
      case ch("-"):
        i++;
        while (i < input.length && input[i] === ch(" ")) i++;
        break;
      case ch(" "):
        i++;
        while (i < input.length && input[i] === ch(" ")) i++;
        skipRound = true;
        break;
      default: {
        i++;
        token = token.withTag(TokenTag.None);
        afterComparator = false;
        // skip tagged versions
        // we are assuming this is the beginning of a tagged version like "boop"
        // "1.0.0 || boop"
        while (i < input.length && input[i] !== ch(" ") && input[i] !== ch("|")) i++;
        skipRound = true;
        const ref = new Ref<u64>(list.flags);
        ref.value = integerBitSetSet(ref.value, FLAGS_SKIPPED, 3);
        list.flags = ref.value;
      }
    }
    if (!skipRound) {
      const parseResult = pinned(versionTypeParse(sliced.sub(cut(input, i))));
      // node-semver rejects the whole range for a number it cannot hold.
      if (parseResult.overflow) return Group.nullSet();
      if (!parseResult.valid) {
        const ref = new Ref<u64>(list.flags);
        ref.value = integerBitSetSet(ref.value, FLAGS_SKIPPED, 3);
        list.flags = ref.value;
      }
      const version = parseResult.version.min();
      if (version.tag.hasBuild()) {
        const ref = new Ref<u64>(list.flags);
        ref.value = integerBitSetSet(ref.value, FLAGS_BUILD, 3);
        list.flags = ref.value;
      }
      if (version.tag.hasPre()) {
        const ref = new Ref<u64>(list.flags);
        ref.value = integerBitSetSet(ref.value, FLAGS_PRE, 3);
        list.flags = ref.value;
      }
      token = token.withWildcard(parseResult.wildcard);
      i += parseResult.len;
      const rollback = i;
      const maybeHyphenate = i < input.length && (input[i] === ch(" ") || input[i] === ch("-"));
      // TODO: can we do this without rolling back?
      let hyphenate = maybeHyphenate;
      if (hyphenate) {
        block: {
          i += lengthOfLeadingWhitespaceAscii(cut(input, i));
          if (!(i < input.length && input[i] === ch("-"))) {
            hyphenate = false;
            break block;
          }
          i++;
          i += lengthOfLeadingWhitespaceAscii(cut(input, i));
          if (i === input.length) {
            hyphenate = false;
            break block;
          }
          if (input[i] === ch("v") || input[i] === ch("=")) i++;
          if (i === input.length) {
            hyphenate = false;
            break block;
          }
          i += lengthOfLeadingWhitespaceAscii(cut(input, i));
          if (i === input.length) {
            hyphenate = false;
            break block;
          }
          switch (input[i]) {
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
            case 88:
            case 120:
            case 42:
              break;
            default:
              hyphenate = false;
              break block;
          }
          hyphenate = true;
        }
      }
      if (!hyphenate) i = rollback;
      i += bitOf(!hyphenate);
      const valid = parseResult.valid && !hyphenate;
      // Malformed text ("=>16.0.0", "1.2.3.4") starts an alternative so that it cannot narrow the range.
      if (noOperator && !(afterComparator && valid)) isOr = true;
      let range: Pinned<Range>;
      if (hyphenate) {
        const secondParsed = pinned(versionTypeParse(sliced.sub(cut(input, i))));
        if (secondParsed.overflow) return Group.nullSet();
        if (!secondParsed.valid) {
          const ref = new Ref<u64>(list.flags);
          ref.value = integerBitSetSet(ref.value, FLAGS_SKIPPED, 3);
          list.flags = ref.value;
        }
        const secondVersion = secondParsed.version.min();
        if (secondVersion.tag.hasBuild()) {
          const ref = new Ref<u64>(list.flags);
          ref.value = integerBitSetSet(ref.value, FLAGS_BUILD, 3);
          list.flags = ref.value;
        }
        if (secondVersion.tag.hasPre()) {
          const ref = new Ref<u64>(list.flags);
          ref.value = integerBitSetSet(ref.value, FLAGS_PRE, 3);
          list.flags = ref.value;
        }
        i += secondParsed.len + 1;
        let firstVersion = version;
        if (!version.tag.hasPre()) firstVersion = firstVersion.withTag(firstVersion.tag.withPre(floor.pre));
        const left = new Comparator(Op.Gte, firstVersion);
        const wildcard = secondParsed.wildcard;
        let right: Comparator;
        switch (wildcard) {
          case Wildcard.Major:
            // "1.0.0 - x" --> ">=1.0.0"
            right = Comparator.default();
            break;
          case Wildcard.Minor:
            // "1.0.0 - 1.x" --> ">=1.0.0 <2.0.0-0"
            right = Comparator.ltNextMajor(secondVersion.major);
            break;
          case Wildcard.Patch:
            // "1.0.0 - 1.0.x" --> ">=1.0.0 <1.1.0-0"
            right = Comparator.ltNextMinor(secondVersion.major, secondVersion.minor);
            break;
          default:
            if (floor.hasPre() && !secondVersion.tag.hasPre()) {
              right = Comparator.ltNextPatch(secondVersion.major, secondVersion.minor, secondVersion.patch);
              break;
            }
            right = new Comparator(Op.Lte, secondVersion);
            break;
        }
        range = new Range(left, right);
      } else {
        if (token.tag === TokenTag.None) {
          // No pending comparator token for this chunk, so skip it instead of
          // emitting a comparator, the same way skipped tags like "boop" in
          // "1.0.0 || boop" are ignored (any pending "||" is preserved). This
          // covers a leading "--foo" (treat "--foo" the same as "-foo", example:
          // foo/bar@1.2.3@--canary.24) as well as a dangling "-" after a skipped
          // tag, like "1 || - foo".
          token = token.withWildcard(Wildcard.None);
          const ref = new Ref<u64>(list.flags);
          ref.value = integerBitSetSet(ref.value, FLAGS_SKIPPED, 3);
          list.flags = ref.value;
          continue;
        }
        range = token.toRange(parseResult, floor);
      }
      const first = tail.head.range;
      if (!first.hasLeft() && !(isOr && appended)) {
        first.become(range);
      } else if (isOr) {
        const head = pinned(new Query(range.copy(), null));
        tail.next = new List(head.moved(), null);
        tail = tail.next!;
        nextQuery = new ToNextOfQuery(tail.head);
        appended = true;
      } else {
        const query = pinned(new Query(range.copy(), null));
        aim<Pinned<Query> | null>(nextQuery, query);
        nextQuery = new ToNextOfQuery(aimed<Pinned<Query> | null>(nextQuery)!);
      }
      isOr = false;
      token = token.withWildcard(Wildcard.None);
      afterComparator = valid && rollback < input.length && input[rollback] === ch(" ");
    }
  }
  return list.moved();
}
