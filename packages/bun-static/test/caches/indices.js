// Ordinary objects with indices among their names, in any order.
import { note, pick, random, report } from "./common.js";

function sum(o, end) {
  let total = 0;
  for (let i = -1; i < end; i++) total += o[i] ?? 0.5;
  return total;
}
function fill(o, from, to, value) {
  for (let i = from; i < to; i++) o[i] = value + i;
  for (let i = from; i > to; i--) o[i] = value - i;
}
const makers = [
  () => ({}),
  () => ({ size: 1 }),
  () => Object.create({ 3: 9 }),
  () => Object.create(null),
  () => new Proxy({}, {}),
];
const things = makers.map(make => make());
const changes = [
  o => delete o[random(40)],
  o => (o.sign = 1),
  o => Object.defineProperty(o, random(40), { get: () => 7, configurable: true }),
  o => Object.defineProperty(o, random(40), { value: 2, writable: false, configurable: true }),
  o => random(9) || Object.freeze(o),
  () => (things[random(5)] = pick(makers)()),
  () => (things[random(5)] = Object.create(Object.setPrototypeOf(pick(things), Object.prototype))),
];
for (let round = 0; round < 8000; round++) {
  note(() => fill(pick(things), random(40) | 0, random(40) | 0, round));
  note(() => sum(pick(things), 42));
  if (!random(3)) note(() => pick(changes)(pick(things)));
  if (round === 7000) Object.prototype[41] = 3;
  if (round % 200 === 0) report(round);
}
