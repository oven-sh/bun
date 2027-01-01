import { rand, pick, vocabulary, start, done } from "../harness.mjs";
import { parse, stringify } from "yaml";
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
const data = Array.from({ length: 1000 }, (_, i) => record(i));
start();
let n = 0;
for (let i = 0; i < 8; i++) n += parse(stringify(data)).length;
done(n);
