import { rand, pick, vocabulary, start, done } from "../harness.mjs";
import Papa from "papaparse";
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
const data = Array.from({ length: 20000 }, (_, i) => {
  const r = record(i);
  return { id: r.id, name: r.name, age: r.age, score: r.score, tags: r.tags.join(",") };
});
start();
let n = 0;
for (let i = 0; i < 20; i++) n += Papa.parse(Papa.unparse(data), { header: true, dynamicTyping: true }).data[i].age;
done(n);
