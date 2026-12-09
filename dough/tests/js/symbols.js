// Properties of settled objects that are read by settled symbols, and instanceof that a method answers. The profile is only of the first part.
const out = [];
const [a, b, c, d, e, f, g] = ["a", "b", "c", "d", "e", "f", "g"].map(name => Symbol(name));
function Many() {}
const many = (Many.prototype = {});
for (let i = 0; i < 200; i++) many["p" + i] = i;
const few = { [a]: false, [b]: 1, [c]: "text", [d]: () => "first", [e]: { x: 1 }, [f]: 1.5, [g]: null };
Object.assign(many, few);
let key = a;
let holder = { [a]: 5 };

const written = () => [few[a], many[a]].join();
const removed = () => [few[b], many[b]].join();
const defined = () => [few[c], many[c]].join();
const called = () => few[d]() + many[d]();
const inner = () => few[e].x + many[e].x;
const byName = () => few[f] + many[f];
const assigned = () => [few[g], many[g]].join();
const otherKey = () => few[key];
const otherHolder = () => holder[a];
const write = (o, k, v) => void (o[k] = v);

function Duck(x) {
  if (!(this instanceof Duck)) return new Duck(x);
  this.x = x;
}
Object.defineProperty(Duck, Symbol.hasInstance, { value: v => Function.prototype[Symbol.hasInstance].call(Duck, v) || v?.quacks === true });
function Late() {}
const isDuck = v => v instanceof Duck;
const isLate = v => v instanceof Late;

const changes = [
  () => [few, many].forEach(o => write(o, a, true)),
  () => [few, many].forEach(o => delete o[b]),
  () => [few, many].forEach(o => Object.defineProperty(o, c, { get: () => "got" })),
  () => [few, many].forEach(o => Reflect.set(o, d, () => "second")),
  () => [few, many].forEach(o => (o[e] = { y: 0, x: 2 })),
  () => ((few[f] = 7), many[f]++),
  () => [few, many].forEach(o => Object.assign(o, { [g]: "set" })),
  () => (key = c),
  () => (holder = { [b]: 0, [a]: 6 }),
  () => Object.defineProperty(Late, Symbol.hasInstance, { value: v => v === 3 }),
];
for (let round = 0; round < (process.env.DOUGH_PROFILE ? 200 : 500); round++) {
  if (round > 200 && round % 20 === 0) changes.shift()?.();
  write({}, a, round);
  out.push(written(), removed(), defined(), called(), inner(), byName(), assigned(), otherKey(), otherHolder());
  out.push(Duck(round).x, new Duck(round).x, isDuck({ quacks: round % 2 === 0 }), isDuck(new Duck(0)), isDuck(round), isLate(new Late()), isLate(round % 4));
}
console.log(out.map(String).join("\n"));
