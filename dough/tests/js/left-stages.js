// Objects that leave their stage where the profile has seen none do so.
const isLate = i => i === 100 && !process.env.DOUGH_PROFILE;
const out = [];

function branching(i) {
  const o = {};
  if (i & 1) { o.a = i; o.c = 1; o.d = 2; } else o.b = i;
  return o;
}
class Holds { constructor(item) { this.item = item; } }
function holdBranch(i) { return new Holds(branching(i * 2)); }
function readBranch(h) { return h.item.b; }
const held = holdBranch(1);
for (let i = 0; i < 200; i++) {
  branching(i);
  if (isLate(i)) held.item.b = "on the other branch";
  out[0] = readBranch(held);
}

class Long { constructor(x) { this.p = x; this.v = 1; } one() {} }
class Short { constructor(x) { this.v = "s" + x; } two() {} }
class Either { constructor(item) { this.item = item; } three() {} }
function holdEither(i) { return new Either(i & 1 ? new Long(i) : new Short(i)); }
function readEither(h) { return h.item.v; }
const both = [holdEither(0), holdEither(1)];
for (let i = 0; i < 200; i++) {
  holdEither(i);
  if (isLate(i)) both[0].item.v = null;
  out[1] = readEither(both[0]) + " " + readEither(both[1]);
}

class Inner { constructor(x) { this.x = x; this.y = 1; } four() {} }
class Outer { constructor(item) { this.item = item; } five() {} }
function holdInner(i) { return new Outer(new Inner(i)); }
function readInner(h) { return h.item.x; }
const unknown = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(n => new Function("return " + n + " + " + isLate(100)));
let kept = null;
for (let i = 0; i < 300; i++) {
  unknown[i % 9]();
  const made = holdInner(i);
  if (i === 90) kept = made;
  if (isLate(i)) kept.item.x = "before the next copies";
  out[2] = readInner(kept ?? made);
}
console.log(out.join("\n"));
