"use dough";
import { mulHigh, wrapU64 } from "dough";

function mix(a: u64, b: u64): u64 {
  return wrapU64(a * b) ^ mulHigh(a, b);
}

console.log(mix(0xa0761d6478bd642fn, 0xe7037ed1a0b428dbn).toString(16));
