// DOUGH_FORESEE=1   Nothing runs while the profile is made: all of it is guessed, and the guesses go wrong later.
const out = [];
const show = x => (Object.is(x, -0) ? "-0" : typeof x === "object" && x !== null ? Array.prototype.map.call(x, show).join() : String(x));
const say = (...a) => out.push(a.map(show).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const numbers = [1, 2.5, 0, -0, NaN, 2 ** 31, -(2 ** 31) - 1, 1e300, -3, 2 ** 53];
const odd = ["", "7", null, undefined, true, 5n, [], { valueOf: () => -0 }];
const any = n => (n < 40 ? numbers[n % numbers.length] : n & 1 ? odd[(n >> 1) % odd.length] : numbers[(n >> 1) % numbers.length]);

function Box(value) { this.value = value; }
function carry(from, to) { to.value = from.value; return to.value; }
function chain(boxes) { for (let i = 1; i < boxes.length; i++) boxes[i].value = boxes[i - 1].value; return boxes[boxes.length - 1].value; }
function either(x, y) { return x || y; }
function both(x, y) { return x && y; }
function itself(x) { if (x) return x; return x; }
function denied(x) { const no = !x; return no ? x : 1 / x; }
function halves(x) { const y = x * 0.5; if (!y) return 1 / y; return y; }
function masked(x) { const y = x * 0.5; return y ? y | 0 : y; }
function indexed(a, box) { const i = box.value; return a[i]; }
function counted(box) { let t = 0; for (let i = box.value; i < 3; i++) if (++t > 5) break; return t; }
function scaled(x, k) { return x * k + x; }

function four(a) { let t = 0; for (let i = 0; i < 4; i++) t = t * 3 + a[i]; return t; }
function fourDown(a) { let t = 0; for (let i = 3; i >= 0; i--) t = t * 3 + a[i]; return t; }
function byTwo(a) { let t = 0; for (let i = 1; 6 > i; i += 2) t = t * 3 + a[i]; return t; }
function broken(a, stop) { let i = 0; for (i = 0; i < 4; i++) if (a[i] === stop) break; return i; }
function skipping(a, stop) { let t = 0; for (let i = 0; i < 4; i++) { if (a[i] === stop) continue; t += a[i]; } return t; }
function hurried(a, stop) { let t = 0; for (let i = 0; i < 4; i++) { if (a[i] === stop) i++; t += i; } return t; }
function never(a) { let t = 0; for (let i = 4; i < 4; i++) t += a[i]; return t; }
function grid(a) { let t = 0; for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) t = t * 2 + a[i * 3 + j]; return t; }

function sums(to, at, from, n) { let c = 0; while (--n >= 0) { c = (c + from[n] + to[at]) | 0; to[at++] = c & 255; } return c; }
function writes(to, at, from, n) { for (let i = 0; i < n; i++) to[at + i] = from[i] + 1; return to.length; }
function appends(from, n) { const made = []; for (let i = 0; i < n; i++) made[i] = from[i] * 2; return made; }
function twice(a, i, shrink) { const x = a[i]; shrink(a); a[i] = x + 1; return a[i] + a.length; }
function shifts(a, n) { for (let i = 0; i < n; i++) a[i + 1] = a[i] + 1; return a; }

function row(n, f) { const r = new Array(n); for (let i = 0; i < n; i++) r[i] = f(i) * 0.5; return r; }
function given(n, f) { const r = new Array(n); for (let i = 0; i < n; i++) r[i] = f(i); return r; }
function backwards(n) { const r = new Array(n); for (let i = n - 1; i >= 0; i--) r[i] = i * 0.25; return r; }
function strides(n, step) { const r = new Array(n); for (let i = 0; i < n; i += step) r[i] = i * 0.25; return r; }
function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
function again(a) { return [].concat(a); }

function mix(words, n) { let h = 0; for (let i = 0; i < n; i++) h = (h << 5) ^ (h >>> 27) ^ words[i]; return h; }
function lookUp(table, x) { return table[x & 15] ^ table[(x >> 4) & 15]; }
function blend(p, n) { for (let i = 1; i < n; i++) p[i] = (p[i - 1] + p[i]) / 2; return p[n - 1]; }

const machine = { a: 1, b: 2 };
const steps = [
  m => { m.a = (m.a + m.b) & 255; }, m => { m.b ^= m.a; }, m => { m.a <<= 1; }, m => { m.b = (m.b + 1) & 15; }, m => { m.a >>= 1; },
  m => { m.b |= 4; }, m => { m.a -= m.b; }, m => { m.b *= 3; }, m => { m.a %= 7; }, m => { m.b = ~m.b; }, m => { m.a = -m.a; }, m => { m.b >>>= 1; },
  m => { m.a += 0.5; }, m => { m.b = m.a; }, m => { m.a = m.b / 2; }, m => { m.b--; }, m => { m.a++; }, m => { m.b &= m.a; },
];
function execute(program) { for (let pc = 0; pc < program.length; pc++) steps[program[pc]](machine); return machine.a + " " + show(machine.b); }

let heap, view;
function allocate() { heap = new ArrayBuffer(64); view = new Int32Array(heap); }
function peek(at) { return view[at >> 2]; }
function poke(at, x) { view[at >> 2] = x; }
allocate();

function Device(n) { this.level = n; this.size = 2; this.refresh(); this.gain = 3; this.bias = 0; }
Device.prototype.refresh = function () { this.output = this.level * this.gain + this.bias; };
function Part(n) { this.id = n; }
function extend(p, bits) { if (bits & 1) p.a = 1; if (bits & 2) p.b = 2; if (bits & 4) p.c = 3; if (bits & 8) p.d = 4; p.id += 1; return p; }
function retire(p, bits) { if (bits & 8) p.d = 5; if (bits & 4) p.c = 6; if (bits & 1) p.a = 7; return p.id; }
function total(a) { let sum = 0; for (let i = 0; i < a.length; i++) sum += a[i]; return sum; }
function search(node, key) { while (node !== null && node.key !== key) node = node.next; return node === null ? -1 : node.value; }
function restore(d, state) { let i = 0; d.level = state[i++]; d.size = state[i++]; return d; }
function orNothing(node, key) { const v = search(node, key); return v < 0 ? null : v; }
function addAll(node, n) { let sum = 0; for (let i = 0; i < n; i++) sum += orNothing(node, i); return sum; }
function last(node) { let found = null; while (node) { found = node; node = node.next; } return found ? found.key : "none"; }
const SIXTY = 60, ZERO = 0;
function parts(a) { let t = 0; for (let i = 0; i < SIXTY / 20; i++) t += a[i]; return [t, SIXTY / 7, SIXTY / ZERO, ZERO / SIXTY, ZERO / -SIXTY, SIXTY / -20]; }
function absent(x) { try { return missingFunction(x); } catch (e) { return e.name; } }
const Handlers = function () { this.table = []; for (let i = 0; i < 20; i++) this.table[i] = steps[i % steps.length]; };

function objects(n, isLate, x, y) {
  const d = new Device(typeof x === "bigint" ? 5 : x);
  say(d.output, attempt(() => d.refresh()), d.output, restore(d, isLate ? [y, x].slice(n % 3) : [1, 2]).level, d.size);
  const p = extend(new Part(isLate ? d.output : n), n);
  if (isLate && n % 5 === 0) Object.defineProperty(p, "id", { get: () => 9 });
  if (isLate && n % 5 === 1) delete p.id;
  say(retire(p, n >> 1), Object.keys(p), attempt(() => total([n, 2 ** 30, 2 ** 30, isLate ? x : 1])));
  const list = { key: 1, value: x, next: { key: y, value: 2, next: isLate && n % 4 === 0 ? undefined : null } };
  say(search(list, 1), attempt(() => search(list, n)), search(null, 1));
  say(attempt(() => addAll(list, 4)), last(list), last(n & 1 ? null : list.next), attempt(() => parts([1, x, 3].slice(isLate ? n % 2 : 0))));
  if (n === 65) globalThis.missingFunction = v => v;
  say(absent(x), attempt(() => JSON.parse(JSON.stringify({ rows: [[n, 0.5], [x]], name: y })).rows), attempt(() => new Handlers().table[n % 21](machine)));
}

function round(n) {
  const isLate = n > 60, x = any(n), y = any(n * 7 + 3);
  const boxes = [new Box(x), new Box(1), new Box(2.5), new Box(3)];
  say(carry(boxes[0], new Box(0)), chain(boxes), either(x, y), both(x, y), itself(x), attempt(() => denied(x)));
  say(attempt(() => halves(x)), attempt(() => masked(x)), indexed([4, 5, 6], boxes[0]), attempt(() => counted(boxes[0])), attempt(() => scaled(x, y)));

  const six = isLate && n % 3 === 0 ? [1, 2, 3].slice(n % 4) : isLate && n % 3 === 1 ? [1, x, , 4, y, 6] : [1, 2, 3, 4, 5, n];
  say(attempt(() => [four(six), fourDown(six), byTwo(six), broken(six, n & 7), skipping(six, n & 7), hurried(six, n & 7), never(six), grid(six)]));

  const to = [1, 2, 3, 4, 5, 6], from = [9, 8, 7, 6, 5, 4, 3, 2], more = isLate ? n % 9 : 0;
  if (isLate && n % 7 === 0) Object.freeze(to);
  if (isLate && n % 7 === 1) Object.preventExtensions(to);
  say(attempt(() => sums(to, more, from, 4)), to, attempt(() => writes(to, more, from, 4)), to, writes(from, more >> 1, from, 6), from);
  say(appends(from, 3 + more), attempt(() => shifts(to, 3 + more)), to);
  say(twice(from, 2, isLate ? a => void (a.length = n % 5) : a => a.length), from);

  const size = isLate ? n % 6 : 5, f = isLate ? i => any(n + i) : i => i + 0.5;
  const rows = attempt(() => [row(size, f), given(size, f), backwards(size), strides(size, isLate ? 1 + (n & 1) : 1)]);
  say(rows, attempt(() => [dot(rows[0], rows[1]), dot(rows[2], rows[3]), dot(again(rows[0]), again(rows[3])), again(rows[1])]));

  const Words = !isLate ? Int32Array : [Int32Array, Uint32Array, Uint8Array, Float64Array, Array][n % 5];
  const words = Words.from({ length: isLate ? n % 20 : 16 }, (_, i) => (i * 0x9e3779b1 + n) % 2 ** 32);
  say(mix(words, 12), lookUp(words, n * 5), blend(Float64Array.from(words), 8), blend(Words.from(words), 8));

  if (n === 70) steps[3] = m => void (m.b = "3");
  if (n === 80) steps[5] = Object.keys;
  if (n === 90) steps[7] = 7;
  if (n === 100) steps.length = 12;
  machine.a = n;
  machine.b = 2;
  say(attempt(() => execute([n % 18, (n * 5) % 18, (n * 7) % 18, 3, 5])));

  objects(n, isLate, x, y);

  if (n === 75) allocate();
  if (n === 85) view = new Uint32Array(heap, 8, 4);
  if (n === 95) heap.transfer();
  poke(n & 60, -n);
  say(peek(n & 60), peek((n - 4) & 60), peek(n));
  if (n === 105) Object.defineProperty(Array.prototype, 6, { get: () => 66, set(v) { out.length.toString(v & 1 ? 10 : 16); }, configurable: true });
}

const rounds = process.env.DOUGH_PROFILE === undefined ? 120 : 0;
for (let n = 0; n < rounds; n++) round(n);
delete Array.prototype[6];
console.log(out.join("\n"));
