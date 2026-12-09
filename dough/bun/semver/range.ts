"use dough";
import { MAX, NO_TAG, Tag, Version, Wildcard, ZERO_PRE } from "./version.ts";

export const enum Op {
  Unset,
  Eql,
  Lt,
  Lte,
  Gt,
  Gte,
}

export class Comparator implements Value {
  constructor(
    readonly op: Op,
    readonly version: Version,
  ) {}

  isSatisfiedBy(version: Version, text: Uint8Array, versionText: Uint8Array): boolean {
    const order = version.orderWithoutBuild(this.version, versionText, text);
    const op = this.op;
    if (order === 0) return op === Op.Lte || op === Op.Gte || op === Op.Eql;
    if (order > 0) return op === Op.Gt || op === Op.Gte;
    return op === Op.Gte ? this.version.isZero && !this.version.tag.hasPre : op === Op.Lt || op === Op.Lte;
  }

  isPrereleaseOf(version: Version): boolean {
    return this.op !== Op.Unset && this.version.tag.hasPre && this.version.hasNumbersOf(version);
  }
}

export function comparator(op: Op, major: u64, minor: u64, patch: u64, tag: Tag): Comparator {
  return new Comparator(op, new Version(major, minor, patch, tag));
}

export const UNSET = comparator(Op.Unset, 0n, 0n, 0n, NO_TAG);
export const NULL_SET = comparator(Op.Lt, 0n, 0n, 0n, ZERO_PRE);

export function belowNextMajor(major: u64): Comparator {
  return major < MAX ? comparator(Op.Lt, major + 1n, 0n, 0n, ZERO_PRE) : comparator(Op.Lte, MAX, MAX, MAX, NO_TAG);
}

export function belowNextMinor(major: u64, minor: u64): Comparator {
  return minor < MAX ? comparator(Op.Lt, major, minor + 1n, 0n, ZERO_PRE) : comparator(Op.Lte, major, MAX, MAX, NO_TAG);
}

export function belowNextPatch(major: u64, minor: u64, patch: u64): Comparator {
  return patch < MAX ? comparator(Op.Lt, major, minor, patch + 1n, ZERO_PRE) : comparator(Op.Lte, major, minor, MAX, NO_TAG);
}

export function fromNextMajor(major: u64, tag: Tag): Comparator {
  return major < MAX ? comparator(Op.Gte, major + 1n, 0n, 0n, tag) : NULL_SET;
}

export function fromNextMinor(major: u64, minor: u64, tag: Tag): Comparator {
  return minor < MAX ? comparator(Op.Gte, major, minor + 1n, 0n, tag) : fromNextMajor(major, tag);
}

export class Range implements Value {
  constructor(
    readonly left: Comparator,
    readonly right: Comparator = UNSET,
  ) {}

  isSatisfiedBy(version: Version, text: Uint8Array, versionText: Uint8Array): boolean {
    if (this.left.op === Op.Unset) return true;
    return (
      this.left.isSatisfiedBy(version, text, versionText) &&
      (this.right.op === Op.Unset || this.right.isSatisfiedBy(version, text, versionText))
    );
  }

  namesPrereleaseOf(version: Version): boolean {
    return this.left.op !== Op.Unset && (this.left.isPrereleaseOf(version) || this.right.isPrereleaseOf(version));
  }
}

export function wildcardRange(v: Version, wildcard: Wildcard, floor: Tag): Range {
  if (wildcard === Wildcard.None) return new Range(new Comparator(Op.Eql, v));
  if (wildcard === Wildcard.Major) return new Range(comparator(Op.Gte, 0n, 0n, 0n, floor));
  if (wildcard === Wildcard.Minor) return new Range(belowNextMajor(v.major), comparator(Op.Gte, v.major, 0n, 0n, floor));
  return new Range(belowNextMinor(v.major, v.minor), comparator(Op.Gte, v.major, v.minor, 0n, floor));
}
