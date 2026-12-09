"use on demand";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../rust/core.ts";
import { checkedAddU64 } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { u64 } from "dough";
import { integerBitSetInitEmpty, integerBitSetIsSet } from "../collections/bit-set.ts";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { FLAGS_BUILD, FLAGS_SKIPPED, GroupFormatter, List, Query } from "./semver-query.ts";
import { Comparator, Op, Range } from "./semver-range.ts";
import { TAG_ZERO_PRE, Tag, VersionType, ZERO } from "./version.ts";

class Bound implements Value {
  constructor(
    public version: VersionType<u64>,
    public buf: Bytes,
    public inclusive: boolean,
  ) {}

  copy(): Bound {
    return new Bound(this.version, this.buf, this.inclusive);
  }
}

class Interval implements Value {
  constructor(
    public lower: Pinned<Bound> | null,
    public upper: Pinned<Bound> | null,
  ) {}

  copy(): Interval {
    return new Interval(this.lower === null ? null : pinned(this.lower.copy()), this.upper === null ? null : pinned(this.upper.copy()));
  }

  static default(): Interval {
    return new Interval(null, null);
  }

  raise(this: Pinned<Interval>, b: Pinned<Bound>): void {
    const cur = this.lower;
    let replace: boolean;
    if (cur === null) {
      replace = true;
    } else {
      const cur2 = pinned(cur.copy());
      const orderWithoutBuild = b.version.orderWithoutBuild(cur2.version, b.buf, cur2.buf);
      if (orderWithoutBuild > 0) replace = true;
      else if (orderWithoutBuild === 0) replace = !b.inclusive;
      else replace = false;
    }
    if (replace) this.lower = b.copy();
  }

  cap(this: Pinned<Interval>, b: Pinned<Bound>): void {
    const cur = this.upper;
    let replace: boolean;
    if (cur === null) {
      replace = true;
    } else {
      const cur2 = pinned(cur.copy());
      const orderWithoutBuild = b.version.orderWithoutBuild(cur2.version, b.buf, cur2.buf);
      if (orderWithoutBuild < 0) replace = true;
      else if (orderWithoutBuild === 0) replace = !b.inclusive;
      else replace = false;
    }
    if (replace) this.upper = b.copy();
  }

  narrow(this: Pinned<Interval>, c: Comparator, buf: Bytes): void {
    switch (c.op) {
      case Op.Unset:
        return;
      case Op.Eql:
        this.raise(new Bound(c.version, buf, true));
        this.cap(new Bound(c.version, buf, true));
        return;
      case Op.Gt:
        this.raise(new Bound(c.version, buf, false));
        return;
      case Op.Gte:
        this.raise(new Bound(c.version, buf, true));
        return;
      case Op.Lt:
        this.cap(new Bound(c.version, buf, false));
        return;
      default:
        this.cap(new Bound(c.version, buf, true));
        return;
    }
  }

  andQuery(this: Pinned<Interval>, query: Pinned<Query>, buf: Bytes): void {
    let cur: Pinned<Query> | null = query;
    for (;;) {
      if (cur === null) break;
      this.narrow(cur.range.left, buf);
      this.narrow(cur.range.right, buf);
      cur = cur.next;
    }
  }

  isNonEmpty(this: Pinned<Interval>): boolean {
    const u = this.upper;
    if (u === null) return true;
    const u2 = pinned(u.copy());
    // `0.0.0-0` is the lowest version, so a missing lower bound starts there and `<0.0.0-0` alone is empty.
    const lower = this.lower;
    const l = lower !== null ? pinned(lower.copy()) : pinned(new Bound(Comparator.nullSet().version, NOTHING, true));
    const orderWithoutBuild = l.version.orderWithoutBuild(u2.version, l.buf, u2.buf);
    if (orderWithoutBuild < 0) return true;
    if (orderWithoutBuild === 0) return l.inclusive && u2.inclusive;
    return false;
  }

  /**
   * Returns the same set of versions with each bound written in one canonical way: `>1.MAX.MAX`
   * becomes `>=2.0.0`, `<=1.MAX.MAX` and `<2.0.0` become `<2.0.0-0`, and `>=0.0.0` becomes no
   * bound.
   */
  canonical(this: Pinned<Interval>): Interval {
    const out = pinned(this.copy());
    const lower = out.lower;
    if (lower !== null && !lower.inclusive && isLastPatch(lower.version)) {
      const next = afterLastPatch(lower.version);
      if (next !== null) {
        lower.version = next;
        lower.inclusive = true;
      }
    }
    const outLower = out.lower;
    if (outLower !== null) {
      const it = pinned(outLower.copy());
      if (it.inclusive && it.version.isZero() && !it.version.tag.hasPre()) out.lower = null as Pinned<Bound> | null;
    }
    const upper = out.upper;
    if (upper !== null) {
      const upper2 = pinned(upper.copy());
      if (upper2.inclusive && isLastPatch(upper2.version)) {
        const version = afterLastPatch(upper2.version);
        out.upper = version !== null ? new Bound(version, upper2.buf, false) : null;
      }
    }
    // `parse` makes `<2.0.0-0` of `^1` and `<=1`. Only below a prerelease of `2.0.0` has `<2.0.0` more in it.
    const outUpper = out.upper;
    if (outUpper !== null && !outUpper.inclusive && !outUpper.version.tag.hasPre()) {
      const lower = out.lower;
      const holds =
        lower !== null &&
        holdsFor(
          pinned(lower.copy()),
          lower =>
            lower.version.tag.hasPre() &&
            lower.version.major === outUpper.version.major &&
            lower.version.minor === outUpper.version.minor &&
            lower.version.patch === outUpper.version.patch,
        );
      if (!holds) outUpper.version = outUpper.version.withTag(TAG_ZERO_PRE);
    }
    return out.copy();
  }

  /**
   * Returns true if everything between the bounds of `self` is also between the bounds of
   * `other`.
   */
  isWithin(this: Pinned<Interval>, other: Pinned<Interval>): boolean {
    const a = this.lower;
    const b = other.lower;
    let lower: boolean;
    if (b === null) {
      lower = true;
    } else if (a === null && b !== null) {
      lower = false;
    } else {
      if (!(a !== null && b !== null)) unreachable();
      const a2 = pinned(a.copy());
      const b2 = pinned(b.copy());
      const orderWithoutBuild = a2.version.orderWithoutBuild(b2.version, a2.buf, b2.buf);
      if (orderWithoutBuild > 0) lower = true;
      else if (orderWithoutBuild === 0) lower = b2.inclusive || !a2.inclusive;
      else lower = false;
    }
    const a2 = this.upper;
    const otherB = other.upper;
    let upper: boolean;
    if (otherB === null) {
      upper = true;
    } else if (a2 === null && otherB !== null) {
      upper = false;
    } else {
      if (!(a2 !== null && otherB !== null)) unreachable();
      const a = pinned(a2.copy());
      const b = pinned(otherB.copy());
      const orderWithoutBuild = a.version.orderWithoutBuild(b.version, a.buf, b.buf);
      if (orderWithoutBuild < 0) upper = true;
      else if (orderWithoutBuild === 0) upper = b.inclusive || !a.inclusive;
      else upper = false;
    }
    return lower && upper;
  }

  /**
   * The only prereleases that satisfy a query are those of the `major.minor.patch` of a comparator that is one:
   * whether `query` has such a comparator for each bound of `self` that is one.
   */
  prereleasesCanSatisfy(this: Pinned<Interval>, query: Pinned<Query>): boolean {
    const lower = this.lower;
    const lower2: Pinned<Bound> | null = lower !== null && lower.version.tag.hasPre() ? lower.copy() : null;
    // No version is below `1.2.3-0`.
    const it = this.upper;
    const upper: Pinned<Bound> | null =
      it !== null && it.version.tag.hasPre() && (it.inclusive || !isText(it.version.tag.pre.slice(it.buf), "0")) ? it.copy() : null;
    const all: Lasting<Pinned<Bound>[]> = lower2 !== null ? [lower2.copy()] : [];
    const bounds: Lasting<Pinned<Bound>[]> = upper !== null ? [upper.copy()] : [];
    let found: boolean = true;
    outer: {
      for (const item of all) {
        const bound = pinned(item.copy());
        block: {
          let cur: Pinned<Query> | null = query;
          for (;;) {
            if (cur === null) break;
            const c = cur.range.left;
            const holds =
              (c.op !== Op.Unset &&
                c.version.tag.hasPre() &&
                c.version.major === bound.version.major &&
                c.version.minor === bound.version.minor &&
                c.version.patch === bound.version.patch) ||
              holdsFor(
                cur.range.right,
                c =>
                  c.op !== Op.Unset &&
                  c.version.tag.hasPre() &&
                  c.version.major === bound.version.major &&
                  c.version.minor === bound.version.minor &&
                  c.version.patch === bound.version.patch,
              );
            if (holds) break block;
            cur = cur.next;
          }
          found = false;
          break outer;
        }
      }
      for (const bound of bounds) {
        const bound2 = pinned(bound.copy());
        block: {
          let cur: Pinned<Query> | null = query;
          for (;;) {
            if (cur === null) break;
            const c = cur.range.left;
            const holds =
              (c.op !== Op.Unset &&
                c.version.tag.hasPre() &&
                c.version.major === bound2.version.major &&
                c.version.minor === bound2.version.minor &&
                c.version.patch === bound2.version.patch) ||
              holdsFor(
                cur.range.right,
                c =>
                  c.op !== Op.Unset &&
                  c.version.tag.hasPre() &&
                  c.version.major === bound2.version.major &&
                  c.version.minor === bound2.version.minor &&
                  c.version.patch === bound2.version.patch,
              );
            if (holds) break block;
            cur = cur.next;
          }
          found = false;
          break outer;
        }
      }
    }
    return found;
  }
}

function isLastPatch(version: VersionType<u64>): boolean {
  "use inline";
  return version.patch === 0xffffffffffffffffn && !version.tag.hasPre();
}

/** Returns the version that follows `major.minor.MAX`, if there is one. */
function afterLastPatch(version: VersionType<u64>): VersionType<u64> | null {
  const minor = checkedAddU64(version.minor, 1n);
  if (minor !== null) return new VersionType<u64>(version.major, minor, /* patch */ ZERO, Tag.default());
  const checkedAddU642 = checkedAddU64(version.major, 1n);
  if (checkedAddU642 === null) return null;
  return new VersionType<u64>(/* major */ checkedAddU642, /* minor */ ZERO, /* patch */ ZERO, Tag.default());
}

export class Group implements Value {
  constructor(
    readonly head: Inline<Pinned<List>>,
    public flags: u64,
  ) {}

  moved(): Group {
    return new Group(this.head.moved(), this.flags);
  }

  become(this: Pinned<Group>, other: Group): void {
    this.head.become(other.head);
    this.flags = other.flags;
  }

  clone(this: Pinned<Group>): Group {
    return new Group(this.head.clone(), this.flags);
  }

  /** `satisfies`, except that `*` admits a prerelease too. */
  admits(this: Pinned<Group>, selfBuf: Bytes, version: VersionType<u64>, versionBuf: Bytes): boolean {
    if (this.satisfies(version, selfBuf, versionBuf)) return true;
    if (!version.tag.hasPre()) return false;
    const iterator: Pinned<Successors<Pinned<List>>> = new Successors<Pinned<List>>(this.head, list => list.next);
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.head.isStar()) {
        found = true;
        break;
      }
    }
    return found;
  }

  admitsAnExactVersionOf(this: Pinned<Group>, selfBuf: Bytes, other: Pinned<Group>, otherBuf: Bytes): boolean {
    const iterator: Pinned<Successors<Pinned<List>>> = new Successors<Pinned<List>>(other.head, list => list.next);
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const exactVersion = next.head.exactVersion();
      if (exactVersion === null) continue;
      if (this.admits(selfBuf, exactVersion, otherBuf)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * Returns true if some version satisfies both groups. An exact version goes through
   * `satisfies`, and two ranges only compare their bounds.
   */
  intersects(this: Pinned<Group>, selfBuf: Bytes, other: Pinned<Group>, otherBuf: Bytes): boolean {
    if (this.admitsAnExactVersionOf(selfBuf, other, otherBuf) || other.admitsAnExactVersionOf(otherBuf, this, selfBuf)) return true;
    const iterator: Pinned<Successors<Pinned<List>>> = new Successors<Pinned<List>>(this.head, list => list.next);
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.head.exactVersion() !== null) continue;
      const a = next.head;
      const base = pinned(Interval.default());
      base.andQuery(a, selfBuf);
      if (!base.isNonEmpty()) continue;
      const successors: Pinned<Successors<Pinned<List>>> = new Successors<Pinned<List>>(other.head, list => list.next);
      for (let next = successors.iteratorNext(); next !== null; next = successors.iteratorNext()) {
        if (next.head.exactVersion() !== null) continue;
        const b = next.head;
        const i = pinned(base.copy());
        i.andQuery(b, otherBuf);
        if (i.isNonEmpty()) return true;
      }
    }
    return false;
  }

  /** An exclusive bound counts (`2.0.0` for `^1.0.0`), and so does an unset comparator's `0.0.0`. */
  isSatisfiedByABoundOf(this: Pinned<Group>, selfBuf: Bytes, other: Pinned<Group>, otherBuf: Bytes): boolean {
    const iterator: Pinned<Successors<Pinned<List>>> = new Successors<Pinned<List>>(other.head, list => list.next);
    let found: boolean = false;
    outer: for (let next: Pinned<List> | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const head = next.head;
      const successors: Pinned<Successors<Pinned<Query>>> = new Successors<Pinned<Query>>(head, query => query.next);
      for (let query = successors.iteratorNext(); query !== null; query = successors.iteratorNext()) {
        const all: Lasting<Comparator[]> = [query.range.left, query.range.right];
        for (const item of all) {
          let version = item.version;
          if (item.op === Op.Lt && version.tag.eql(TAG_ZERO_PRE)) version = version.withTag(Tag.default());
          if (this.satisfies(version, selfBuf, otherBuf)) {
            found = true;
            break outer;
          }
        }
      }
    }
    return found;
  }

  /**
   * Returns true if every version that satisfies `self` also satisfies `other`. Like in npm's
   * `subset`, each `||` alternative of `self` has to be within a single alternative of `other`,
   * so `>=1` isn't a subset of `1 || >=2`.
   */
  isSubsetOf(this: Pinned<Group>, selfBuf: Bytes, other: Pinned<Group>, otherBuf: Bytes): boolean {
    let a: Pinned<List> | null = this.head;
    outer: for (;;) {
      const listA: Pinned<List> | null = a;
      if (listA === null) break;
      a = listA.next;
      const sub = pinned(Interval.default());
      sub.andQuery(listA.head, selfBuf);
      const sub2 = pinned(sub.canonical());
      if (!sub2.isNonEmpty()) continue;
      let b: Pinned<List> | null = other.head;
      for (;;) {
        const listB: Pinned<List> | null = b;
        if (listB === null) break;
        b = listB.next;
        const dom = pinned(Interval.default());
        dom.andQuery(listB.head, otherBuf);
        if (sub2.isWithin(dom.canonical()) && sub2.prereleasesCanSatisfy(listB.head)) continue outer;
      }
      return false;
    }
    return true;
  }

  static default(): Group {
    "use inline";
    return new Group(List.default(), integerBitSetInitEmpty());
  }

  fmt(this: Pinned<Group>, buf: Bytes): GroupFormatter {
    return new GroupFormatter(this, buf);
  }

  getExactVersion(this: Pinned<Group>): VersionType<u64> | null {
    if (this.head.next !== null) return null;
    return this.head.head.exactVersion();
  }

  static fromComparator(left: Comparator): Group {
    "use inline";
    return new Group(new List(new Query(new Range(left, Comparator.default()), null), null), integerBitSetInitEmpty());
  }

  static from(version: VersionType<u64>): Group {
    return Group.fromComparator(new Comparator(Op.Eql, version));
  }

  /** A group that no version satisfies. */
  static nullSet(): Group {
    return Group.fromComparator(Comparator.nullSet());
  }

  isExact(this: Pinned<Group>): boolean {
    "use inline";
    return (
      this.head.next === null && this.head.head.next === null && !this.head.head.range.hasRight() && this.head.head.range.left.op === Op.Eql
    );
  }

  isStar(this: Pinned<Group>): boolean {
    const left = this.head.head.range.left;
    return (
      this.head.head.range.right.op === Op.Unset &&
      left.op === Op.Gte &&
      this.head.next === null &&
      this.head.head.next === null &&
      left.version.isZero() &&
      !integerBitSetIsSet(this.flags, FLAGS_BUILD, 3)
    );
  }

  eql(this: Pinned<Group>, rhs: Pinned<Group>): boolean {
    return this.head.eql(rhs.head);
  }

  satisfies(this: Pinned<Group>, version: VersionType<u64>, groupBuf: Bytes, versionBuf: Bytes): boolean {
    "use inline";
    if (version.tag.hasPre()) return this.head.satisfiesPre(version, groupBuf, versionBuf);
    return this.head.satisfies(version, groupBuf, versionBuf);
  }

  /** True when `parse` found no comparator at all (e.g. the input was only unrecognised words). */
  isEmpty(this: Pinned<Group>): boolean {
    "use inline";
    return this.head.next === null && this.head.head.next === null && !this.head.head.range.hasLeft();
  }

  /**
   * True when `parse` passed over a part of the input that is not a comparator (`>=1 && <2`, `1.2.3.4`, `latest`).
   * npm refuses such a range.
   */
  hasSkipped(this: Pinned<Group>): boolean {
    return integerBitSetIsSet(this.flags, FLAGS_SKIPPED, 3);
  }

  /** npm's `includePrerelease`: a prerelease only has to satisfy the comparators. */
  satisfiesIncludingPrerelease(this: Pinned<Group>, version: VersionType<u64>, groupBuf: Bytes, versionBuf: Bytes): boolean {
    "use inline";
    return this.head.satisfies(version, groupBuf, versionBuf);
  }
}
