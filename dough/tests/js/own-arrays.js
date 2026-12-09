// Arrays that a function makes and has to itself, until it does not.
const often = (f, ...odd) => { let s = 0; const mix = v => { for (const c of String(v)) s = (s * 31 + c.charCodeAt(0)) | 0; };
  for (let i = 0; i < 1500; i++) mix(f(i)); for (const i of odd) mix(f(i)); for (let i = 0; i < 200; i++) mix(f(i)); console.log(f.name, s); };
let kept = [0, 0, 0, 0];
const box = { it: [0, 0, 0, 0] }, keep = a => { kept = a; };
often(function apart(i) { const a = new Array(4), s = [[i, 1], [2, 3]]; for (let k = 0; k < 4; k++) a[k] = s[k & 1][0] + k; s[0][0] = a[0] ^ a[1]; s[1][0] = a[0] + a[1] + a[3]; return s.join() + a; });
often(function stored(i) { const a = [i, 1, 2]; const x = a[1]; box.it = a; box.it[1] = i + 5; return x + a[1]; });
often(function laterInLoop(i) { const a = [i, 1, 2, 3]; let s = 0; box.it = [9, 9, 9, 9]; for (let k = 0; k < 4; k++) { s += a[2]; box.it[2] = k * 7 + i; s += a[2]; box.it = a; } return s; });
often(function laterInInnerLoop(i) { const a = new Array(3); a[0] = i; let s = 0; kept = [0]; for (let k = 0; k < 3; k++) { s += a[0]; kept[0] = k + 40; s += a[0]; for (let j = 0; j < 2; j++) if (j === 1) kept = a; } return s; });
often(function seldom(i) { const a = [1, 2, 3]; let s = 0; kept = [0, 0, 0]; for (let k = 0; k < 5; k++) { s += a[1]; kept[1] = i + k; if (i > 9000 && k === 2) keep(a); } return s + a[1]; }, 9001, 9002);
often(function either(i) { const a = [1, 2], b = [3, 4], c = i & 1 ? a : b; const x = a[0]; c[0] = i; return x + a[0] + b[0] * 3; });
often(function swapped(i) { let a = [1, 2], b = [3, 4], s = 0; for (let k = 0; k < 3; k++) { s += a[0]; b[0] = k + i; const t = a; a = b; b = t; } return s; });
often(function inAnother(i) { const a = [i, 2], m = [a, a]; const x = a[0]; m[1][0] = 7; return x + a[0] + m[0][0]; });
often(function inObject(i) { const a = [i, 2], o = { a }; const x = a[0]; o.a[0] = 7; return x + a[0]; });
often(function captured(i) { const a = [i, 2], set = v => { a[0] = v; }; const x = a[0]; set(i + 3); return x + a[0]; });
often(function returned(i) { const same = v => v, a = [i, 2], b = same(a); const x = a[0]; b[0] = 11; return x + a[0]; });
often(function rest(i) { const first = (...all) => all[0], a = [i, 2], b = first(a); const x = a[0]; b[0] = 12; return x + a[0]; });
often(function byArguments(i) { function first() { return arguments[0]; } const a = [i, 2], b = first(a); const x = a[0]; b[0] = 13; return x + a[0]; });
often(function natives(i) { const a = [i, 2, 3]; const x = a[0]; a.reverse(); const y = a[0]; a.unshift(8); const z = a[0]; a.splice(0, 1); return [x, y, z, a[0], a.sort()[0], a[0]].join(); });
often(function self(i) { const a = [i, 2, 3], b = a.reverse(), c = Object(a); const x = a[0]; b[0] = 20; const y = a[0]; c[0] = 30; return [x, y, a[0]].join(); });
often(function pushes(i) { const a = []; a.push(i); const x = a[0]; a.pop(); a.push(5, 6); const y = a[0]; a.shift(); return [x, y, a[0], a.at(-1), a.length].join(); });
often(function pattern(i) { const a = [i, 2]; const [x] = a; a[0] = 4; const [y, z] = a; return x + y * 3 + z; });
often(function walked(i) { const a = [i, 2, 3]; let s = 0; for (const v of a) { s += v; a[2] = 9; } return s + a[2]; });
often(function caught(i) { const a = [i, 2]; try { kept = a; if (i & 1) throw 0; } catch { kept[0] = 5; } return a[0]; });
often(function doubles(i) { const a = [0.5, 1.5, 2.5, 3.5, 4.5, 5.5]; let s = 0; for (let k = 0; k < 3; k++) { s += a[1]; a[1] = k + i / 2; box.it[0] = k; } box.it = a; box.it[1] = 0.25; return s + a[1]; });
often(function holes(i) { const a = new Array(i > 9000 ? 2 : 4), b = new Array(0), c = new Array(1), d = Array(3); a[3] = i; b[0] = 1; c[0] = 2; d[1] = 3; return JSON.stringify([a, b, c, d, a.length, 0 in a, 2 in d]); }, 9001);
often(function beyond(i) { const a = new Array(2); for (let k = 0; k < (i > 9000 ? 7 : 2); k++) a[k] = k + i; return a.join(); }, 9001);
function* paused(i) { const a = [i, 2]; const x = a[0]; yield a; yield x + a[0]; }
often(function yielded(i) { const it = paused(i); it.next().value[0] = 50; return it.next().value; });
class Pair extends Array { constructor() { super(2); kept = this; } }
often(function derived(i) { const a = new Pair(); a[0] = i; const x = a[0]; kept[0] = 3; return x + a[0]; });

function scaled(xs, by) { let s = 0.5; for (let k = 0; k < xs.length; k++) s = (s + xs[k]) * by; return Object.is(s, -0) ? "-0" : s; }
often(function one(i) { return scaled([0.25, i, -0.75], i === 9001 ? 2 : i === 9002 ? "1" : i === 9003 ? 1.5 : i === 9004 ? -1 : i === 9005 ? true : 1); }, 9001, 9002, 9003, 9004, 9005);
often(function oneWritten(i) { const x = i === 9001 ? -0 : i === 9002 ? NaN : i / 8; return [1 / (x * 1), 1 * x].join(); }, 9001, 9002);
function late(i, x, o) { const a = new Array(3); a[0] = 1; a[1] = 2; a[2] = 3; const p = a[0]; a[i] = x; o.k = a; return p + a[0]; }
function lit(i, x, o) { const a = [x, x + 1, x + 2]; const p = a[0]; a[i] = 50; o.k = a; return p + a[0]; }
function orElse(i, x, o, c) { const a = [x, x + 1, x + 2]; const p = a[0]; a[i] = 50; if (c) { o.k = a; return p; } else return p + a[0]; }
function turned(x) { const a = [x, x + 1, x + 2]; const p = a[0]; a.reverse(); return p * 100 + a[0]; }
function shifted(x) { const a = [x, x + 1, x + 2]; const p = a[0]; a.shift(); a.unshift(9, 8); return p * 100 + a[0]; }
function filled(x) { const a = [x, x + 1, x + 2]; const p = a[1], b = a.fill(7); b[1] = 5; return p * 100 + a[1]; }
function walked(x) { const a = [x, x + 1, x + 2]; const it = a.values(); const p = a[1]; a[0] = 40; return p + it.next().value; }
for (const [name, f] of Object.entries({ late, lit, orElse })) { let s = 0; const o = { k: null }; for (let n = 0; n < 3000; n++) s += f(n % 3, n, o, n & 1); console.log(name, s); }
for (const [name, f] of Object.entries({ turned, shifted, filled, walked })) { let s = 0; for (let n = 0; n < 3000; n++) s += f(n); console.log(name, s); }
