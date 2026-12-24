// The sites and the memos of static_tier/dynamic.h, as generated code reads them.

import {
  add,
  and,
  below,
  bitAnd,
  bitOr,
  eq,
  int,
  low,
  mul,
  ne,
  node,
  once,
  seq,
  set,
  shl,
  shr,
  unsigned,
  variable,
  when,
  YES,
  type Node,
} from "../lir";
import { load, place, plainStore, state, store } from "../primitives";
import { RUNTIME } from "../runtime";

/** The runtime and generated code see these at different widths. */
export const word = (base: Node | number, offset: number, rep = "u32") => place(rep, base, offset);
export const half = (base: Node | number, offset: number) => low(load(word(base, offset)));

/** Offsets in a `Site`, which has its message behind it. */
export const SITE = { proto: 4, mask: 8, offset: 12, key: 16, next: 20, message: 24, size: 32 };
export const UNUSUAL = 2;

/** The length of an array or a string is where the shape of another object is. */
export const hits = (o: Node, site: Node, body = 4) => eq(load(word(o, body, "i64")), load(word(site, 0, "i64")));
export const answer = (o: Node, site: Node, body = 4) =>
  load(
    word(
      add(bitAnd(load(word(o, body + 8, "slots")), load(word(site, SITE.mask, "i32"))), load(word(site, SITE.offset))),
      0,
      "V",
    ),
  );

/** The opposite of `wants_answer`. If it is false, the runtime is going to find the same. */
export function keepsAnswer(site: Node) {
  const misses = state("site_misses", "u8");
  const count = low(load(misses));
  return and(ne(half(site, SITE.next), 0), ne(count, 255), seq(plainStore(misses, add(count, 1)), YES));
}

export const MEMO = variable("memo");
export const [MEMO_KEY, MEMO_WHERE] = [8, 12].map(offset => load(word(MEMO, offset)));
/** Sets MEMO as `first_memo` does, and tells whether it is about this body. Only parts have larger tables. */
export function findsMemo(access: "reads" | "stores", body: Node, key: Node) {
  const [first, mask] = access === "reads" ? [0, RUNTIME.READS_MASK] : [16 * RUNTIME.MEMOS, RUNTIME.STORES_MASK];
  const hash = bitAnd(low(shr(mul(load(word(body, 0, "i64")), 0x9e3779b97f4a7c15n), 45)), ~3);
  const at = add(add(load(state("memos")), first), unsigned(bitAnd(add(hash, low(key)), mask)));
  return seq(set(MEMO, at), hits(body, MEMO, 0));
}
export const IS_OWN = below(MEMO_WHERE, RUNTIME.IMAGE);
/** As `value_by`. */
export const valueByMemo = (body: Node) =>
  load(word(add(MEMO_WHERE, node("Select", "i", [IS_OWN, load(word(body, 8, "slots")), int(0)])), 0, "V"));

export const hasRoom = (body: Node, offset: Node) => below(bitOr(shr(low(offset), 2), 1), half(body, 12));
export const storeSlot = (body: Node, offset: Node, value: Node) =>
  store(word(add(load(word(body, 8, "slots")), offset), 0, "V"), value);
/** As `set_shape`. */
export const setShape = (body: Node, shape: Node, proto: Node) =>
  store(word(body, 0, "i64"), bitOr(shape, shl(proto, 32)));
/** Whether the site of a store knows what to do with this body. */
export const takesStore = (body: Node, site: Node) =>
  and(hits(body, site, 0), hasRoom(body, load(word(site, SITE.offset))));
/** As `store_as`. */
export const storeBySite = (body: Node, site: Node, value: Node) =>
  once(load(word(site, SITE.mask)), next => [
    storeSlot(body, load(word(site, SITE.offset)), value),
    when(ne(next, 0), setShape(body, next, load(word(site, SITE.proto)))),
  ]);
