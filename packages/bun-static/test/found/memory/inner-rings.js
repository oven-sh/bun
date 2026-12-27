// parts, sealed, sealed check
import { check, zero } from "./common.js";

// A deep ring of tail calls leads to another, which passes on an object that may be in a frame between them.
const even = (o, n) => (n ? odd(o, n - 1) : o.value);
const odd = (o, n) => (n ? even(o, n - 1) : -1);
const first = (last, n) => (n ? second(last, n - 1) : last());
const second = (last, n) => first(last, n);
check("a call", first(() => 1 + even({ value: zero }, 1e7), 1e6) === 1);
check("a tail call", first(() => even({ value: zero + 2 }, 1e7), 1e6) === 2);
console.log("done");
