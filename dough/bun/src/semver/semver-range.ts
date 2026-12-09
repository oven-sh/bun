"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { checkedAddU64 } from "../../rust/integers.ts";
import { u64 } from "dough";
import { Token, TokenTag, Wildcard } from "./semver-query.ts";
import { ParseResult, PartialU64, TAG_ZERO_PRE, Tag, VersionType, ZERO } from "./version.ts";

export const enum Op {
  Unset,
  Eql,
  Lt = 3,
  Lte,
  Gt,
  Gte,
}

export class Range implements Value {
  constructor(
    public left: Comparator,
    public right: Comparator,
  ) {}

  copy(): Range {
    return new Range(this.left, this.right);
  }

  become(this: Pinned<Range>, other: Range): void {
    this.left = other.left;
    this.right = other.right;
  }

  moved(): Range {
    return new Range(this.left, this.right);
  }

  static default(): Range {
    "use inline";
    return new Range(Comparator.default(), Comparator.default());
  }

  /** `floor` is the tag of the lower bound, see `Token.toRange`. */
  static initWildcard(version: VersionType<u64>, wildcard: Wildcard, floor: Tag): Range {
    switch (wildcard) {
      case Wildcard.None:
        // .raw = version.raw
        return new Range(new Comparator(Op.Eql, version), Comparator.default());
      case Wildcard.Major:
        return new Range(
          new Comparator(Op.Gte, new VersionType<u64>(/* major */ ZERO, /* minor */ ZERO, /* patch */ ZERO, /* tag */ floor)),
          Comparator.default(),
        );
      case Wildcard.Minor:
        return new Range(
          Comparator.ltNextMajor(version.major),
          new Comparator(Op.Gte, new VersionType<u64>(version.major, /* minor */ ZERO, /* patch */ ZERO, /* tag */ floor)),
        );
      default:
        return new Range(
          Comparator.ltNextMinor(version.major, version.minor),
          new Comparator(Op.Gte, new VersionType<u64>(version.major, version.minor, /* patch */ ZERO, /* tag */ floor)),
        );
    }
  }

  hasLeft(this: Pinned<Range>): boolean {
    return this.left.op !== Op.Unset;
  }

  hasRight(this: Pinned<Range>): boolean {
    return this.right.op !== Op.Unset;
  }

  /**
   * Is the Range equal to another Range
   * This does not evaluate the range.
   */
  eql(this: Pinned<Range>, rhs: Pinned<Range>): boolean {
    "use inline";
    return this.left.eql(rhs.left) && this.right.eql(rhs.right);
  }

  fmt(this: Pinned<Range>, buf: Bytes): SemverRangeFormatter {
    return new SemverRangeFormatter(buf, this);
  }

  satisfies(this: Pinned<Range>, version: VersionType<u64>, rangeBuf: Bytes, versionBuf: Bytes): boolean {
    const hasLeft = this.hasLeft();
    const hasRight = this.hasRight();
    if (!hasLeft) return true;
    if (!this.left.satisfies(version, rangeBuf, versionBuf)) return false;
    if (hasRight && !this.right.satisfies(version, rangeBuf, versionBuf)) return false;
    return true;
  }

  satisfiesPre(this: Pinned<Range>, version: VersionType<u64>, rangeBuf: Bytes, versionBuf: Bytes, preMatched: Ref<boolean>): boolean {
    const hasLeft = this.hasLeft();
    const hasRight = this.hasRight();
    if (!hasLeft) return true;
    // If left has prerelease check if major,minor,patch matches with left. If
    // not, check the same with right if right exists and has prerelease.
    preMatched.value =
      preMatched.value ||
      (this.left.version.tag.hasPre() &&
        version.patch === this.left.version.patch &&
        version.minor === this.left.version.minor &&
        version.major === this.left.version.major) ||
      (hasRight &&
        this.right.version.tag.hasPre() &&
        version.patch === this.right.version.patch &&
        version.minor === this.right.version.minor &&
        version.major === this.right.version.major);
    if (!this.left.satisfies(version, rangeBuf, versionBuf)) return false;
    if (hasRight && !this.right.satisfies(version, rangeBuf, versionBuf)) return false;
    return true;
  }

  /** `^version` */
  static caret(version: VersionType<u64>): Range {
    return new Token(TokenTag.Caret, Wildcard.None).toRange(
      new ParseResult(
        Wildcard.None,
        /* valid */ true,
        /* overflow */ false,
        new PartialU64(version.major, version.minor, version.patch, version.tag),
        /* len */ 0,
      ),
      Tag.default(),
    );
  }
}

class SemverRangeFormatter implements Value {
  constructor(
    readonly buffer: Bytes,
    readonly range: Pinned<Range>,
  ) {}

  fmt(f: Formatter): true | null {
    if (this.range.left.op === Op.Unset && this.range.right.op === Op.Unset) return true;
    if (this.range.right.op === Op.Unset) {
      f.add(formatted(f => this.range.left.fmt(this.buffer).fmt(f)));
      return true;
    }
    f.add(`${formatted(f => this.range.left.fmt(this.buffer).fmt(f))} ${formatted(f => this.range.right.fmt(this.buffer).fmt(f))}`);
    return true;
  }
}

export class Comparator implements Value {
  constructor(
    readonly op: Op,
    readonly version: VersionType<u64>,
  ) {}

  withVersion(value: VersionType<u64>): Comparator {
    "use inline";
    return new Comparator(this.op, value);
  }

  static default(): Comparator {
    return new Comparator(Op.Unset, VersionType.default());
  }

  /** `<0.0.0-0`, which no version satisfies. node-semver uses it for the empty set. */
  static nullSet(): Comparator {
    return new Comparator(Op.Lt, new VersionType<u64>(/* major */ ZERO, /* minor */ ZERO, /* patch */ ZERO, TAG_ZERO_PRE));
  }

  /**
   * `< {major+1}.0.0-0`, or `<= u64::MAX.u64::MAX.u64::MAX` when `major+1`
   * would overflow so the desugared range stays non-empty at the ceiling.
   */
  static ltNextMajor(major: u64): Comparator {
    const m = checkedAddU64(major, 1n);
    if (m !== null) return new Comparator(Op.Lt, new VersionType<u64>(/* major */ m, /* minor */ ZERO, /* patch */ ZERO, TAG_ZERO_PRE));
    return new Comparator(
      Op.Lte,
      new VersionType<u64>(
        /* major */ 0xffffffffffffffffn,
        /* minor */ 0xffffffffffffffffn,
        /* patch */ 0xffffffffffffffffn,
        Tag.default(),
      ),
    );
  }

  /** `< {major}.{minor+1}.0-0`, or `<= {major}.u64::MAX.u64::MAX` on overflow. */
  static ltNextMinor(major: u64, minor: u64): Comparator {
    const m = checkedAddU64(minor, 1n);
    if (m !== null) return new Comparator(Op.Lt, new VersionType<u64>(major, /* minor */ m, /* patch */ ZERO, TAG_ZERO_PRE));
    return new Comparator(
      Op.Lte,
      new VersionType<u64>(major, /* minor */ 0xffffffffffffffffn, /* patch */ 0xffffffffffffffffn, Tag.default()),
    );
  }

  /** `< {major}.{minor}.{patch+1}-0`, or `<= {major}.{minor}.u64::MAX` on overflow. */
  static ltNextPatch(major: u64, minor: u64, patch: u64): Comparator {
    const p = checkedAddU64(patch, 1n);
    if (p !== null) return new Comparator(Op.Lt, new VersionType<u64>(major, minor, /* patch */ p, TAG_ZERO_PRE));
    return new Comparator(Op.Lte, new VersionType<u64>(major, minor, /* patch */ 0xffffffffffffffffn, Tag.default()));
  }

  /**
   * node-semver's `>{major}`: `>= {major+1}.0.0`, with the `floor` of `Token.toRange` as
   * `tag`. Matches nothing on overflow.
   */
  static gteNextMajor(major: u64, tag: Tag): Comparator {
    const m = checkedAddU64(major, 1n);
    if (m !== null) return new Comparator(Op.Gte, new VersionType<u64>(/* major */ m, /* minor */ ZERO, /* patch */ ZERO, tag));
    return Comparator.nullSet();
  }

  /**
   * Like `gteNextMajor`, but for `>{major}.{minor}`: `>= {major}.{minor+1}.0`, or the next
   * major on overflow.
   */
  static gteNextMinor(major: u64, minor: u64, tag: Tag): Comparator {
    const m = checkedAddU64(minor, 1n);
    if (m !== null) return new Comparator(Op.Gte, new VersionType<u64>(major, /* minor */ m, /* patch */ ZERO, tag));
    return Comparator.gteNextMajor(major, tag);
  }

  eql(rhs: Comparator): boolean {
    "use inline";
    return this.op === rhs.op && this.version.eql(rhs.version);
  }

  fmt(buf: Bytes): ComparatorFormatter {
    return new ComparatorFormatter(buf, this);
  }

  satisfies(version: VersionType<u64>, comparatorBuf: Bytes, versionBuf: Bytes): boolean {
    const order = version.orderWithoutBuild(this.version, versionBuf, comparatorBuf);
    if (order === 0) {
      const op = this.op;
      if (op === Op.Lte || op === Op.Gte || op === Op.Eql) return true;
      return false;
    }
    if (order > 0) {
      const op = this.op;
      if (op === Op.Gt || op === Op.Gte) return true;
      return false;
    }
    // node-semver treats `>=0.0.0` as matching any version, so `0.0.0-a` satisfies it.
    const op = this.op;
    if (op === Op.Gte) return this.version.isZero() && !this.version.tag.hasPre();
    const op2 = op as Op;
    if (op2 === Op.Lt || op2 === Op.Lte) return true;
    return false;
  }
}

class ComparatorFormatter implements Value {
  constructor(
    public buffer: Bytes,
    readonly comparator: Comparator,
  ) {}

  fmt(this: Pinned<ComparatorFormatter>, f: Formatter): true | null {
    if (this.comparator.op === Op.Unset) return true;
    // see above,
    switch (this.comparator.op as Op) {
      case Op.Unset:
        unreachable();
      case Op.Eql:
        f.add("==");
        break;
      case Op.Lt:
        f.add("<");
        break;
      case Op.Lte:
        f.add("<=");
        break;
      case Op.Gt:
        f.add(">");
        break;
      default:
        f.add(">=");
        break;
    }
    f.add(formatted(f => this.comparator.version.fmt(this.buffer).fmt(f)));
    return true;
  }
}
