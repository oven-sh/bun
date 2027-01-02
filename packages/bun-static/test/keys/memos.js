// More pairs of a prototype and a key than a program has memos to begin with. Under stress, it gets more on the way.

import { pick, random, report, step } from "./random.js";

// Each of these is a string of the image.
const keys = Array.from({ length: 150 }, (_, n) => String.fromCharCode(65 + n));
const root = {};
const objects = Array.from({ length: 150 }, () => Object.create(Object.create(root)));

for (let round = 0; round < 30; round++)
  for (const o of objects) {
    const changed = pick(objects);
    const holder = pick([changed, Object.getPrototypeOf(changed), root]);
    if (random(3)) holder[pick(keys)] = random(1000);
    else delete holder[pick(keys)];
    step("sum", () => keys.reduce((sum, key) => sum + (o[key] ?? 0) + (key in o), 0));
  }
report();
