// for...in over inherited keys, while the prototypes change and die.

import { pick, random, repeat, report, respell, step } from "./random.js";

/** Whether a loop still visits a key that has become so on the way, or the other way round, is not specified. */
function isUnlisted(o, key) {
  while (o && !Object.hasOwn(o, key)) o = Object.getPrototypeOf(o);
  return o && !Object.getOwnPropertyDescriptor(o, key).enumerable;
}

for (let round = 0; round < 150; round++) {
  const keys = ["a", "b", "c", "first", "second", `made${round}`, `鍵${round}`, Symbol()];
  if (round % 8 === 0) keys.push(3, -1, 2 ** 31);
  const anyKey = () => respell(pick(keys));
  function below(above) {
    const o = Object.create(above);
    for (let left = random(4); left--;) Reflect.set(o, anyKey(), left);
    return o;
  }
  const roots = [Object.prototype, Object.prototype, null, Error.prototype, class {}.prototype, { toString: 1 }];
  const chain = [below(pick(roots))];
  for (let left = pick([0, 1, 2, 3, 20]); left--;) chain.push(below(chain.at(-1)));
  for (let left = pick([0, 0, 0, 0, 12, 600]); left--;) chain[0][`filler${left}`] = left;
  function Old() {
    this.first = this.own = 1;
  }
  Old.prototype = chain.at(-1);
  const pool = [
    ...chain.slice(-3),
    new Old(),
    new Old(),
    below(chain.at(-1)),
    below(chain[0]),
    Object.create(chain[0]),
  ];

  const changes = [
    o => Reflect.set(o, anyKey(), 5),
    o => Reflect.deleteProperty(o, anyKey()),
    o => Reflect.defineProperty(o, anyKey(), { enumerable: !random(2), configurable: true }),
    o => Reflect.defineProperty(o, anyKey(), { get: () => 6, enumerable: true, configurable: true }),
    o => Object.assign(o, { second: 7, assigned: 8 }),
    o => Reflect.setPrototypeOf(o, pick([...chain, ...roots, below(chain[0])])),
    o => random(8) || Object.freeze(o),
  ];
  function list(o, meanwhile) {
    let found = "";
    const before = [];
    if (meanwhile) for (const key in o) before.push(key);
    for (const key in o) {
      if (meanwhile && (!before.includes(key) || isUnlisted(o, key))) continue;
      if (key.startsWith("filler")) found += key.at(-1);
      else ((found += ` ${key} ${o[key]} ${Object.hasOwn(o, key)}`), meanwhile?.());
    }
    return found;
  }
  for (let n = 0; n < 25; n++) {
    const o = pick(pool);
    step("change", () => !pick(changes)(pick(pick([chain, pool]))));
    step("all", () => pool.map(o => list(o)));
    if (chain[0].filler20) continue;
    step("again", () => repeat(() => list(o)));
    step("nested", () => list(o, () => list(pick(pool))));
    if (n % 4 === 0) step("deleting", () => list(o, () => Reflect.deleteProperty(pick(pool), anyKey())));
    if (n === 20) step("relinking", () => list(o, () => Reflect.setPrototypeOf(pick(pool), pick(roots))));
    if (n === 10 && round > 100) {
      Object.prototype.everywhere = 9;
      const found = list(o);
      delete Object.prototype.everywhere;
      step("everywhere", () => found + list(o));
    }
  }
  if (round % 30 === 0) Bun.gc(true);
}
report();
