// Owned fields change nothing, wherever a borrow is kept. Old owners get young values in each kind of field.

function motion(speed, label) {
  "use struct Motion { x: number, speed: int, label: string | null, isOn: boolean, readonly log: object, any }";
  const made = { x: 0, speed, label: null, isOn: false, log: [], any: undefined };
  if (label) made.label = label;
  return made;
}
const slow = n => (n % 2 ? motion(1) : motion(2, "even"));
class Body {
  motion;
  bounds = span(0, 9);
  constructor(n) {
    "use class Body { owned motion: Motion, owned bounds: Span, first: int, next: Body | null }";
    this.motion = slow(n);
    this.first = this.motion.speed;
    this.next = null;
  }
  step(n) {
    advance(this.motion, n);
    if (this.motion.x > this.bounds.to) this.bounds.to *= 2;
  }
}
function span(from, to) {
  "use struct Span { from: int, to: number }";
  return { from, to };
}
function token(n) {
  "use struct Token { text: string, owned place: Span }";
  return { text: "t" + n, place: span(n, n + 2) };
}
function advance(it, n) {
  "use let it: Motion";
  it.x += it.speed / 3;
  [it.label, it.isOn, it.any] = ["step " + n, !it.isOn, n % 3 ? { n } : n / 7];
  if (it.log.push(n) > 3) it.log.shift();
}
const width = ({ place: { from, to } }) => to - from;

// These outlive all other references to their owners.
const kept = [];
const byName = new Map();
function counter(n) {
  const { place } = token(n);
  return () => ++place.from;
}
async function later(n) {
  const it = new Body(n).motion;
  await null;
  Bun.gc(true);
  return (advance(it, n), it.label + it.x);
}
function* labels(list) {
  for (let body = list, it; (it = body?.motion); body = body.next) yield it.label + it.isOn + (it.any?.n ?? it.any);
}

const bodies = (globalThis.bodies = Array.from({ length: 300 }, (_, n) => new Body(n)));
bodies.reduce((next, body) => ((body.next = next), body));
const counters = [];
function round(n) {
  globalThis.bodies[n % 300].step(n);
  kept[(n % 50) | 0] = new Body(n).motion;
  advance(kept[(n % 50) >> 1], n);
  byName.set("k" + (n % 40), { inside: token(n).place });
  counters[n % 30] = counter(n);
  return width(token(n)) + counters[(n % 30) >> 1]() + byName.get("k0").inside.from;
}
let sum = 0;
for (let n = 0; n < +(process.env.ROUNDS ?? 40000); n++) sum += round(n);
console.log(sum, await later(3), Bun.hash.crc32([...labels(bodies[299]), ...kept.map(it => it.label + it.log)].join()));
console.log(bodies[0].motion === bodies[0].motion, bodies[0].motion === bodies[1].motion);
console.log(kept.map(it => it === kept[7]).indexOf(true));
console.log(Object.keys(bodies[1]), "place" in token(1), bodies[5].first, bodies[5].bounds.to, span(1, 2));
for (const act of [() => bodies[300].motion.x, () => (bodies[300]?.motion).x, () => ((bodies[300]?.motion).x = 1)])
  try {
    act();
  } catch (error) {
    console.log(error.name);
  }
