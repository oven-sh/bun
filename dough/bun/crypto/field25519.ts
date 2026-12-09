"use dough";
// Arithmetic modulo 2^255 - 19. Any four words are a number, and 2^256 is 38.
import { addWords, opaque, subWords, wrapAddWords, wrapSubWords, wrapU64 } from "dough";
import { quotient } from "./inverse.ts";
import { chosen, multiple, product, square } from "./words.ts";
import type { Five, Four } from "./words.ts";

function times38(bit: u64): u64 {
  "use inline";
  return wrapU64(opaque(bit) * 38n);
}

export function add(a: Four, b: Four): Four {
  "use inline";
  const [first, carry] = addWords(a, b);
  const [all, again] = addWords<Four>(first, [times38(carry), 0n, 0n, 0n]);
  return [wrapU64(all[0] + times38(again)), all[1], all[2], all[3]];
}

export function sub(a: Four, b: Four): Four {
  "use inline";
  const [first, borrow] = subWords(a, b);
  const [all, again] = subWords<Four>(first, [times38(borrow), 0n, 0n, 0n]);
  return [wrapU64(all[0] - times38(again)), all[1], all[2], all[3]];
}

/** Of what is narrow */
export function addNarrow(a: Four, b: Four): Four {
  "use inline";
  const [all, carry] = addWords(a, b);
  return [wrapU64(all[0] + times38(carry)), all[1], all[2], all[3]];
}

export function subNarrow(a: Four, b: Four): Four {
  "use inline";
  const [first, borrow] = subWords(a, b);
  return wrapSubWords<Four>(first, [times38(borrow), 0n, 0n, 0n]);
}

/** Less than 2^255 + 2^32, as all products are. `top` is the word above, and less than 2^24. */
function narrow(a: Four, top: u64): Four {
  "use inline";
  return wrapAddWords<Four>(withoutTop(a), [wrapU64((wrapU64(top << 1n) | (a[3] >> 63n)) * 19n), 0n, 0n, 0n]);
}

function narrowed(low: Four, high: Four): Four {
  "use inline";
  const [row, top] = multiple(high, 38n);
  const all = wrapAddWords<Five>([row[0], row[1], row[2], row[3], top], [low[0], low[1], low[2], low[3], 0n]);
  return narrow([all[0], all[1], all[2], all[3]], all[4]);
}

export function mul<D>(d: D, a: Four, b: Four): Four {
  const [low, high] = product(a, b);
  return narrowed(low, high);
}

export function squared<D>(d: D, a: Four): Four {
  const [low, high] = square(a);
  return narrowed(low, high);
}

function squaredOften<D>(d: D, a: Four, times: int): Four {
  let x = a;
  for (let i = 0; i < times; i++) {
    const [low, high] = square(x);
    x = narrowed(low, high);
  }
  return x;
}

export function scaled(a: Four, by: u64): Four {
  "use inline";
  const [row, top] = multiple(a, by);
  return narrow(row, top);
}

/** a^((p - 5) / 8) */
export function nearlyRoot<D>(d: D, a: Four): Four {
  const a2 = squared(d, a);
  const a9 = mul(d, squaredOften(d, a2, 2), a);
  const a11 = mul(d, a9, a2);
  const ones5 = mul(d, squared(d, a11), a9);
  const ones10 = mul(d, squaredOften(d, ones5, 5), ones5);
  const ones20 = mul(d, squaredOften(d, ones10, 10), ones10);
  const ones50 = mul(d, squaredOften(d, mul(d, squaredOften(d, ones20, 20), ones20), 10), ones10);
  const ones100 = mul(d, squaredOften(d, ones50, 50), ones50);
  const ones250 = mul(d, squaredOften(d, mul(d, squaredOften(d, ones100, 100), ones100), 50), ones50);
  return mul(d, squaredOften(d, ones250, 2), a);
}

export function inverse<D>(d: D, a: Four): Four {
  const p: Four = [0xffffffffffffffedn, 0xffffffffffffffffn, 0xffffffffffffffffn, 0x7fffffffffffffffn];
  return quotient<Four, D>(d, [1n, 0n, 0n, 0n], least(a), p, 0x86bca1af286bca1bn);
}

export function withoutTop(a: Four): Four {
  "use inline";
  return [a[0], a[1], a[2], a[3] & 0x7fffffffffffffffn];
}

/** Less than p. */
export function least(a: Four): Four {
  const near = narrow(a, 0n);
  const over = wrapAddWords<Four>(near, [19n, 0n, 0n, 0n]);
  return chosen(opaque(wrapU64(0n - (over[3] >> 63n))), withoutTop(over), near);
}
