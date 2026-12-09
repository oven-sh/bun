function run(name, f, n = 3000) {
  let h = 0;
  for (let i = 0; i < n; i++) {
    let r;
    try { r = f(i); } catch (e) { r = e.name; }
    for (const c of String(Object.is(r, -0) ? "-0" : r)) h = (h * 31 + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
}
const all = Array.from({ length: 16 }, (_, i) => new Date(1.6e12 + i * 86400000 * 7.3));
const plus = d => +d, minus = (a, b) => a - b, less = (a, b) => a < b, atLeast = (a, b) => a >= b, sum = (a, b) => a + b;
const usual = when => {
  run("plus " + when, i => plus(all[i & 15]));
  run("minus " + when, i => minus(all[i & 15], all[(i * 3) & 15]));
  run("less " + when, i => less(all[i & 15], all[(i * 3) & 15]));
  run("at least " + when, i => atLeast(all[i & 15], all[(i * 5) & 15]));
  run("a number first " + when, i => i - all[i & 15]);
  run("a number second " + when, i => all[i & 15] / 1000 > i);
  run("isNaN " + when, i => isNaN(all[i & 15]));
  run("sum " + when, i => typeof sum(all[i & 15], 1));
  run("sorted " + when, i => all.slice().reverse().sort((a, b) => a - b)[i & 15].getTime(), 300);
};
usual("at first");

class Later extends Date { valueOf() { return 7; } }
const own = new Date(5);
own.valueOf = () => 9;
const odd = [new Later(1), own, Object.create(Date.prototype), new Date(NaN), null, undefined, "12", 3, { valueOf: () => 4 }, 5n];
run("plus, odd late", i => plus(i > 2500 ? odd[i % 10] : all[i & 15]));
run("minus, odd late", i => minus(i > 2500 ? odd[i % 10] : all[i & 15], i > 2700 ? odd[(i >> 2) % 10] : all[3]));
run("less, odd late", i => less(i > 2500 ? odd[i % 10] : all[i & 15], i > 2700 ? odd[(i >> 2) % 10] : all[3]));

const moved = new Date(0), mover = { valueOf() { moved.setTime(moved.getTime() + 10); return 1; } };
run("the first moves the second", () => mover - moved);
run("the second moves the first", () => moved - mover);
run("likewise, compared", i => (mover < moved) + ":" + (moved > mover) + ":" + +moved);
run("moved in between", i => { const a = +moved; moved.setTime(i); const b = +moved; moved.setUTCHours(i % 30); return a + ":" + b + ":" + +moved + ":" + moved.getUTCHours(); });
run("moved in a loop", i => { let s = 0; for (let k = 0; k < 4; k++) { s += moved.getUTCDate() + +moved; moved.setUTCDate(k + i); } return s; });

const times = [0, -0, 1.9, -1.9, 8.64e15, 8.64e15 + 1, -8.64e15, -8.64e15 - 1, NaN, Infinity, 1e12];
run("new Date(number)", i => new Date(times[i % 11]).getTime());
run("new Date(date)", i => new Date(i > 2500 ? odd[i % 10] : all[i & 15]).getTime());
run("setTime", i => moved.setTime(times[i % 11]));
run("setTime, odd late", i => moved.setTime(i > 2500 ? odd[i % 10] : i));
run("setTime of what is none", i => Date.prototype.setTime.call(i > 2500 ? odd[i % 10] : moved, i));
const parts = [0, 1, -1, 11, 12, 13, -12, -13, 99, 100, 1970, 2024, 275760, -271821, 400001, 1e9, -1e9, 1e20, 0.5, -0.5, NaN, Infinity, 31];
const p = (i, k) => parts[Math.floor(i / k) % 23];
run("UTC of one", i => Date.UTC(p(i, 1)));
run("UTC of two", i => Date.UTC(p(i, 1), p(i, 23)));
run("UTC of three", i => Date.UTC(p(i, 1), p(i, 23), p(i, 7)), 9000);
run("UTC of all", i => Date.UTC(1900 + (i % 300), p(i, 1), p(i, 3), p(i, 5), p(i, 7), p(i, 11), p(i, 13), i), 9000);
run("UTC, odd late", i => Date.UTC(2000, i > 2500 ? odd[i % 10] : i & 7));
for (const zone of ["", "UTC"]) {
  for (const part of ["FullYear", "Month", "Date", "Hours", "Minutes", "Seconds", "Milliseconds"]) {
    const set = new Function("d", "a", "b", "c", "e", `const s = "" + d.set${zone}${part}(a) + d.set${zone}${part}(b, c);
      return s + d.set${zone}${part}(a, c, b) + d.set${zone}${part}(b, a, e, c, a) + d.set${zone}${part}();`);
    run("set" + zone + part, i => set(new Date(i % 9 ? i * 1.3e9 - 1e12 : NaN), p(i, 1), i % 28, p(i, 23), p(i, 5)));
  }
}
run("setYear", i => new Date(i * 1e9).setYear(p(i, 1)));
run("of parts", i => new Date(1950 + (i % 170), i % 12, 1 + (i % 31), i % 24, i % 60).getTime(), 9000);

const { valueOf } = Date.prototype, exotic = Object.getOwnPropertyDescriptor(Date.prototype, Symbol.toPrimitive);
Date.prototype.valueOf = function () { return 1; };
usual("with another valueOf");
Date.prototype.valueOf = valueOf;
usual("as before");
Object.defineProperty(Date.prototype, Symbol.toPrimitive, { value: hint => hint.length, configurable: true });
usual("with another toPrimitive");
delete Date.prototype[Symbol.toPrimitive];
usual("without one");
Object.defineProperty(Date.prototype, Symbol.toPrimitive, exotic);
run("changed on the way", i => { if (i === 2900) Date.prototype.valueOf = () => 2; return plus(all[i & 15]); });
