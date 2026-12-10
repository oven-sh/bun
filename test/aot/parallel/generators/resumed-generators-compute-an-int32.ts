// A generator that promises an int32 is resumed by a return that a new parent of its prototype brings.
import type { int32 } from "bun";

const engines = Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())), { next } = engines;
function* halves(limit: number) { for (let i = 0; i < limit; i++) { const half: int32 = (i / 2) | 0; yield half; } }
console.log(halves(2).next().value);
const hidden = {
  get value() {
    const resume = function (this: unknown) { console.log(next.call(this).value, next.call(this).value); return {}; };
    Object.setPrototypeOf(halves.prototype, Object.assign(Object.create(engines), { ["RETURN".toLowerCase()]: resume }));
    return 1;
  },
};
function first() { for (const half of halves(4)) if (hidden.value) return half; }
console.log(first(), first());
