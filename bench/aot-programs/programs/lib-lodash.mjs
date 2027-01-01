import { rand, pick, vocabulary, start, done } from "../harness.mjs";
import { groupBy, sortBy, cloneDeep, isEqual, uniqBy, sumBy, mapValues } from "lodash-es";
const words = vocabulary(2000);
const record = id => ({
  id,
  name: pick(words) + " " + pick(words),
  age: rand(90),
  score: rand(10000) / 100,
  tags: [pick(words), pick(words)],
  address: { city: words[rand(50)], zip: rand(99999) },
  active: rand(2) === 0,
});
const data = Array.from({ length: 10000 }, (_, i) => record(i));
start();
let n = 0;
for (let i = 0; i < 20; i++) {
  const c = cloneDeep(data);
  n +=
    isEqual(c, data) +
    sortBy(c, ["age", "name"])[0].id +
    uniqBy(c, "name").length +
    Object.keys(mapValues(groupBy(c, "address.city"), g => sumBy(g, "age"))).length;
}
done(n);
