"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { recordsOf } from "../../../../rust/records.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray, u64 } from "dough";
import { handleOom } from "../../../bun-core/global.ts";
import { splitAny } from "../../../bun-core/string/immutable.ts";
import { SlicedString } from "../../../semver/index.ts";
import { Group } from "../../../semver/intersects.ts";
import { List, Query, parse } from "../../../semver/semver-query.ts";
import { Comparator, Op, Range as SemverSemverRangeRange } from "../../../semver/semver-range.ts";
import { Tag, VersionType } from "../../../semver/version.ts";

export class Range implements Value {
  constructor(
    /** The source text, with runs of whitespace collapsed to single spaces. */
    readonly raw: Pinned<Buf>,
    /** Its prerelease tags are slices of `raw`. */
    readonly group: Pinned<Group>,
  ) {}

  /** `null` where `new Range(text)` throws. */
  static parse(text: Bytes): Range | null {
    const iterator = splitAny(text, letters(" \t\n\r\u000b\f"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next.length === 0) continue;
      all.push(next);
    }
    const raw = pinned(new Buf());
    let isFirst = true;
    for (const item of all.all()) {
      if (!isFirst) raw.push(ch(" "));
      isFirst = false;
      raw.add(item);
    }
    const group = handleOom<Pinned<Group>>(parse(raw.bytes(), SlicedString.init(raw.bytes(), raw.bytes())));
    if (group.hasSkipped()) return null;
    return new Range(raw, group);
  }

  /** `^a || ^b || >=latest`. The first of `versions` must be the latest. */
  static since(versions: Lasting<Bytes[]>): Range | null {
    if (versions.length === 0) return null;
    const latest = pinned(gte(versionOf(versions[0])));
    const all = recordsOf<SemverSemverRangeRange>([latest.copy()]);
    const vec = pinned(new Vec<Pinned<SemverSemverRangeRange>>());
    for (const version of versions) vec.push(SemverSemverRangeRange.caret(versionOf(version)));
    for (const item of all) vec.push(item);
    let ranges = vec.all();
    const group = pinned(Group.default());
    const left = ranges;
    if (left.length > 0) ranges = subarray(left, 1);
    group.head.head.range.become(left.length > 0 ? left[0] : pinned(SemverSemverRangeRange.default()));
    let tail = group.head;
    for (const range of ranges) {
      const head = pinned(new Query(range.copy(), null));
      tail.next = new List(head.moved(), null);
      tail = tail.next!;
    }
    return new Range(new Buf(), group);
  }

  /** `subset(self, dom)`: every version that satisfies `self` satisfies `dom`. */
  isSubsetOf(dom: Range): boolean {
    "use inline";
    return this.group.isSubsetOf(this.raw.bytes(), dom.group, dom.raw.bytes());
  }
}

function versionOf(given: Bytes): VersionType<u64> {
  const major = given[0];
  const minor = given[1];
  const patch = given[2];
  return new VersionType<u64>(u64(major), u64(minor), u64(patch), Tag.default());
}

/** `>=version` */
function gte(version: VersionType<u64>): SemverSemverRangeRange {
  return new SemverSemverRangeRange(new Comparator(Op.Gte, version), Comparator.default());
}
