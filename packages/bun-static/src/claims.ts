// For BUN_STATIC_CLAIMS. Generated code trusts inference, so a type that is too narrow shows only if it happens to do harm.
// With this, the program tests each result and each stored field against its type, and keeps the bounds checks.

import { STRING_TAG, type Image } from "./image";
import type { Class } from "./infer";
import {
  and,
  below,
  bits,
  choose,
  eq,
  ge,
  le,
  ne,
  NO,
  once,
  or,
  sub,
  toDouble,
  toInteger,
  unsigned,
  YES,
  type Node,
} from "./lir";
import type { Plan, Rep } from "./plan";
import { byteAt, convert, isNumber, STRUCTS, tagOf, unbox } from "./primitives";
import { RUNTIME } from "./runtime";
import * as T from "./types";

const MAX_COMPARED = 8;
/** Of a private name, which inference takes for a symbol. As in dynamic.h. */
const HIDDEN_TAG = 10;
/** What the collector leaves in a weak table: DEAD_KEY of weak.h, which points into the runtime's state. */
const isDeadKey = (x: Node) => below(sub(x, RUNTIME.STATE), 4096);

function isNumberOf(t: T.Type, x: Node) {
  if (t.bits & T.DOUBLE) return YES;
  const isInteger = eq(bits(toDouble(toInteger(x))), bits(x));
  return or(
    t.bits & T.INT ? and(isInteger, ge(x, t.lo), le(x, t.hi)) : NO,
    t.bits & T.NAN ? ne(x, x) : NO,
    t.bits & T.NEGZERO ? eq(bits(x), -(2n ** 63n)) : NO,
  );
}

export class Claims {
  #tables = new Map<string, number>();
  constructor(
    public plan: Plan,
    public image: Image,
  ) {}
  #isTextOf({ bits, atoms }: T.Type, x: Node) {
    if (!(bits & T.ATOM)) return bits & T.STR ? YES : NO;
    if (!atoms || atoms.length > MAX_COMPARED) return below(x, RUNTIME.HEAP);
    return or(...atoms.map(atom => eq(x, this.image.address(atom))));
  }
  #isAmong(classes: Class[], tag: Node) {
    const tags = classes.flatMap(c => this.plan.tags.get(c) ?? []);
    if (classes.some(c => c.kind === "symbol")) tags.push(HIDDEN_TAG);
    if (tags.length <= 2) return or(...tags.map(n => eq(tag, n)));
    const table = this.#tables.getOrInsertComputed(`${tags}`, () => {
      const bytes = new Uint8Array(tags.reduce((a, b) => Math.max(a, b)) + 1);
      for (const n of tags) bytes[n] = 1;
      return this.image.bytes(bytes);
    });
    return and(below(tag, tags.reduce((a, b) => Math.max(a, b)) + 1), byteAt(table, unsigned(tag)));
  }
  /** Whether the value is of this type. One of a value class has no tag to go by. */
  holds(t: T.Type, code: Node, rep: Rep): Node {
    if (STRUCTS.has(rep) || this.plan.valueClass(t)) return YES;
    return once(convert(code, rep, "V"), x => {
      const isSpecial = or(...[0, 1, 2, 3, 4].filter(n => t.bits & (1 << n)).map(n => eq(x, n)));
      const isObject = once(tagOf(x), tag =>
        choose(eq(tag, STRING_TAG), this.#isTextOf(t, x), this.#isAmong(t.cls, tag)),
      );
      return choose(
        isNumber(x),
        once(unbox(x), n => isNumberOf(t, n)),
        choose(below(x, 16), isSpecial, or(isObject, isDeadKey(x))),
      );
    });
  }
}
