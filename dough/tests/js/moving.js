// Numbers in variables of closures and in properties that loops change, and strings whose form loops depend on.
function random(seed) {
  return () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff);
}
function scanner(text) {
  let pos = 0, words = 0, weight = 0.5;
  const isLetter = c => c >= 97 && c <= 122;
  return {
    word() { while (pos < text.length && isLetter(text.charCodeAt(pos))) pos++; words++; },
    space() { while (pos < text.length) { const c = text.charCodeAt(pos); if (isLetter(c)) break; if (c === 10) words += 2; else weight *= 1.25; pos++; } },
    all() { while (pos < text.length) this.word(), this.space(); return [pos, words, weight].join(); },
    odd(f) { for (let i = 0; i < 9; i++) { pos += i; if (i === 5) f(v => (pos = v)); } return pos; },
  };
}
class Cursor {
  constructor(input) { this.input = input; this.pos = 0; this.sum = 0; }
  digits() { for (;;) { const c = this.input.charCodeAt(this.pos); if (c < 48 || c > 57 || c !== c) return this.sum; this.sum = this.sum * 10 + c - 48; this.pos++; } }
  alias(other, n) { for (let i = 0; i < n; i++) { this.pos++; other.pos += 2; } return this.pos + ":" + other.pos; }
  turns(n, to) { for (let i = 0; i < n; i++) { this.sum += 1; if (i === 3) this.sum = to; } return this.sum; }
  throws(n, o) { try { for (let i = 0; i < n; i++) { this.pos++; this.sum += o[i].x; } } catch { return "at " + this.pos + " " + this.sum; } return "none " + this.pos; }
}
function counted(s, c) { let n = 0; for (let i = 0; i < s.length; i++) if (s[i] === c) n++; return n; }
function hashed(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; }
function common(a, b) { let i = 0; while (i < a.length && i < b.length && a.charCodeAt(i) === b.charCodeAt(i)) i++; return i; }
function changing(s, t) { let h = 0; for (let i = 0; i < s.length; i++) { h += s.charCodeAt(i); if (i === 4) s = t; } return h; }
function pairs(a, n) { for (let i = 0; i < n; i++) { a[0] = a[0] + a[1]; a[1] = (a[1] + i) & 255; } return a.join(); }
function* steps(o, n) { for (let i = 0; i < n; i++) { o.pos++; yield o.pos; } }

const long = "abc def\nghi, jk ".repeat(9), wide = "abc d中f\nghi, jk ".repeat(9);
const forms = round => [long, wide, long.slice(3, 120), wide.slice(3, 120), long + round, wide + round, wide.slice(8, 15) + long.slice(0, 90), "", "a", (long + wide).slice(2, 100)];
for (let round = 0; round < 60; round++) {
  const next = random(round), out = [];
  let t = 0;
  for (let i = 0; i < 50; i++) t ^= next();
  out.push(t);
  for (const s of forms(round).slice(0, round < 30 ? 2 : 10)) out.push(scanner(s).all(), counted(s, "a"), hashed(s), common(s, long), common(wide, s), changing(s, wide), changing(s, long + round));
  out.push(scanner(long).odd(set => set(round < 40 ? 7 : round < 50 ? 1.5 : "s")));
  const c = new Cursor(round < 45 ? "12345x" : "123456789012345678901"), d = new Cursor("");
  out.push(c.digits(), c.alias(round < 50 ? d : c, 6), d.turns(8, round < 35 ? 2 : round < 45 ? 0.5 : round < 55 ? "x" : 2147483645), d.throws(5, round & 1 ? [{ x: 1 }, { x: 2 }] : Array(5).fill({ x: round })));
  out.push(pairs(round < 50 ? [1, 2] : [2147483000, 200], 9));
  const o = { pos: 0 };
  for (const v of steps(o, 4)) o.pos += round & 3, out.push(v);
  console.log(out.join(" "));
}
