"use dough";
import { Group } from "./query.ts";
import { Comparator, NULL_SET, Op } from "./range.ts";
import { Version } from "./version.ts";

class Bound implements Value {
  constructor(
    readonly version: Version,
    readonly text: View<Uint8Array>,
    readonly isInclusive: boolean,
  ) {}

  order(other: Bound): int {
    return this.version.orderWithoutBuild(other.version, this.text, other.text);
  }

  /** `direction` is 1 for lower bounds, and -1 for upper ones. */
  tighter(other: Bound | null, direction: int): Bound {
    if (other === null) return this;
    const order = this.order(other) * direction;
    return order > 0 || (order === 0 && !this.isInclusive) ? this : other;
  }
}

class Interval implements Value {
  lower: Bound | null = null;
  upper: Bound | null = null;

  private narrow(c: Comparator, text: Uint8Array): void {
    const bound = new Bound(c.version, text, c.op !== Op.Gt && c.op !== Op.Lt);
    if (c.op === Op.Eql || c.op === Op.Gt || c.op === Op.Gte) this.lower = bound.tighter(this.lower, 1);
    if (c.op === Op.Eql || c.op === Op.Lt || c.op === Op.Lte) this.upper = bound.tighter(this.upper, -1);
  }

  and(group: Group, alternative: int, text: Uint8Array): void {
    group.every(alternative, range => {
      this.narrow(range.left, text);
      this.narrow(range.right, text);
      return true;
    });
  }

  get isEmpty(): boolean {
    const upper = this.upper;
    if (upper === null) return false;
    const lower = this.lower ?? new Bound(NULL_SET.version, upper.text, true);
    const order = lower.order(upper);
    return order > 0 || (order === 0 && !(lower.isInclusive && upper.isInclusive));
  }
}

function isStar(c: Comparator | null): boolean {
  return c !== null && c.op === Op.Gte && c.version.isZero && !c.version.tag.hasPre;
}

function admitsExactVersion(group: Group, text: Uint8Array, other: Group, otherText: Uint8Array): boolean {
  return other.some(i => {
    const v = other.exactVersion(i);
    return v !== null && (group.isSatisfiedBy(v, text, otherText) || (v.tag.hasPre && group.some(k => isStar(group.only(k)))));
  });
}

export function intersects(a: Group, aText: Uint8Array, b: Group, bText: Uint8Array): boolean {
  if (admitsExactVersion(a, aText, b, bText) || admitsExactVersion(b, bText, a, aText)) return true;
  return a.some(
    i =>
      a.exactVersion(i) === null &&
      b.some(k => {
        const both = new Interval();
        both.and(a, i, aText);
        both.and(b, k, bText);
        return b.exactVersion(k) === null && !both.isEmpty;
      }),
  );
}
