// Numbers that have been fractions, large or endless so far, in properties, elements and variables; bytes of buffers.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? Array.prototype.map.call(x, show).join() : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.code ?? e.name; } };
const numbers = [1, 0, -0, 0.5, NaN, 2 ** 31, -(2 ** 31), 2 ** 31 - 1, -(2 ** 31) - 1, 2 ** 30 + 1, 1e300, 5e-324, Infinity, -Infinity, 2 ** 53, 3, -7, 2 ** 21, 1 / 3];
const odd = ["", "7", null, undefined, true, 5n, [], { valueOf: () => -0 }];
const any = n => (n % 4 === 1 ? odd[(n >> 2) % odd.length] : numbers[n % numbers.length]);
const isWhole = new Map(numbers.map(x => [x, typeof x]));

function bodies() {
  function Body(x, v) { this.x = x; this.v = v; }
  Body.prototype.move = function (dt) { this.x += dt * this.v; this.v -= this.x / 3; };
  return [new Body(0, 0), new Body(0.3, 0.7)];
}
function moved(all, dt, n) { for (let i = 0; i < n; i++) for (let j = 0; j < all.length; j++) all[j].move(dt); return all.map(b => [b.x, b.v]); }
let total = 0.1;
function added(list, k) { for (let i = 0; i < list.length; i++) total += list[i] * k; return total; }
function divided(list, by) { const all = ["a"]; for (let i = 0; i < list.length; i++) all.push(list[i] / by); return all; }
function asKey(list, by) { const seen = new Map([[1, "one"], [0, "zero"], [-(2 ** 31), "least"], [2 ** 31, "more"]]), box = {}; return list.map(x => ((box.k = x / by), seen.get(box.k) ?? (box.k === (box.k | 0) ? "whole" : "no"))); }
function asIndex(table, x, by) { const box = { i: "" }; box.i = x / by; return table[box.i]; }
function cut(list) { let t = 0; for (let i = 0; i < list.length; i++) t = (t + (list[i] | 0) + Math.floor(list[i] * 0.3)) | 0; return t; }

const limits = { most: 4294967295, least: -4294967296 };
function within(x) { return x > limits.most || x < limits.least ? "out" : "in"; }
function nearest(list) { let best = Infinity, at = -1; for (let i = 0; i < list.length; i++) if (list[i] < best) (best = list[i]), (at = i); return [best + 1, best * 2, at, list[best]]; }
function band(n, low, high) { let t = 0; for (let d = Math.max(low, -n); d <= Math.min(high, n); d += 2) t += d; return t; }
function strided(data, n, step) { let t = 0; for (let i = 0; i < n; i++) { const at = i * step; t += data[at] + data[at + 1]; } return t; }
function link(last, added) { return last && last.added === added ? { count: last.count + 1, added, before: last.before } : { count: 1, added, before: last }; }
function links(list) { let last; for (const x of list) last = x === 3 ? { count: 0, before: last } : link(last, x > 1); let s = ""; for (; last; last = last.before) s += last.count + ":" + last.added; return s; }
function least(left, above, corner) { const p = left + above - corner, a = Math.abs(p - left), b = Math.abs(p - above), c = Math.abs(p - corner); return a <= b && a <= c ? left : b <= c ? above : corner; }
function filtered(data, width) { let t = 0; for (let x = 0; x < data.length; x++) t += least(x >= 1 ? data[x - 1] : 0, x >= width ? data[x - width] : 0, x > width ? data[x - width - 1] : 0); return t; }

function packed(list, size) { const b = Buffer.alloc(size); let at = 0; for (const x of list) { at = b.writeUInt32LE(x, at); at = b.writeDoubleBE(x, at); } at += b.write("ab", at); return b.subarray(0, at); }
function unpacked(b) { const all = []; for (let at = 0; at + 12 <= b.length; at += 12) all.push(b.readUInt32LE(at), b.readDoubleBE(at + 4), b.readInt8(at)); return all; }
function joined(a, b) { const c = Buffer.concat([a, Buffer.from(b)]), d = Buffer.allocUnsafe(c.length); return [c.copy(d, 0), d.slice(1, 4).toString("hex"), c.equals(d), c.latin1Slice(0, 2).length]; }
function heap(size) { const all = new ArrayBuffer(size), i8 = new Int8Array(all), i16 = new Int16Array(all), i32 = new Int32Array(all); for (let i = 0; i < 4; i++) i32[i] = i * 65793; return [i8[5], i16[3], i32[2], i32[4]]; }

function round(n) {
  const isLate = n >= 60, x = isLate ? any(n) : 0.37 + n, y = isLate ? any(n * 7 + 2) : 0.7;
  const list = isLate ? Array.from({ length: n % 6 }, (_, i) => any(n + i * 5)) : [0.1, 2, 0.3 + n, 4.7];
  const all = bodies();
  if (isLate) (all[0].x = x), (all[1].v = y);
  say(attempt(() => moved(all, isLate ? numbers[n % numbers.length] : 0.01, 3)), attempt(() => added(list, y)), attempt(() => divided(list, y)), attempt(() => asKey(list, y)));
  if (isLate) total = any(n + 3);
  say(attempt(() => asIndex([1, 2, 3], isLate ? n % 7 : 1, isLate ? n % 4 : 3)), attempt(() => cut(list)), isWhole.get(numbers[n % numbers.length] / 1), isWhole.get((numbers[n % numbers.length] * 0.5) / 0.5));
  if (isLate && n % 5 === 0) (limits.most = any(n + 1)), (limits.least = any(n + 2));
  say(attempt(() => within(isLate ? x : n)), attempt(() => nearest(isLate ? list : [3, 1, 2])), band(n % 9, isLate ? [-Infinity, -2.5, "-1", NaN][n % 4] : -Infinity, isLate ? [Infinity, 1.5, null][n % 3] : Infinity));
  say(attempt(() => strided(isLate && n % 3 === 0 ? [1, 2, 3, 4, 5, 6, 7, 8] : new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 4, isLate ? y : 2)), links(isLate ? [1, 3, 2, n % 4, 2, 3, 3, 0] : [1, 1, 2, 2]));
  say(attempt(() => filtered(isLate && n % 2 ? list : Buffer.from([9, 1, n, 7, 200, 3]), 2)), attempt(() => unpacked(packed(isLate ? list : [1, 2 ** 32 - 1, n], isLate ? (n * 5) % 70 : 40))));
  say(attempt(() => joined(Buffer.from("xyz"), isLate ? [x, [1, 2], "é", new Uint8Array(n % 3)][n % 4] : "abc")), attempt(() => heap(isLate ? [16, 3, 0, 20, 18, x][n % 6] : 16 + 8 * (n % 3))));
}

const rounds = process.env.DOUGH_PROFILE === undefined ? 200 : 60;
for (let n = 0; n < rounds; n++) round(n);
console.log(out.join("\n"));
