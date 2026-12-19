import { rand, pick, vocabulary, start, done } from "../harness.mjs";
import { Map as IMap, List } from "immutable";
const words = vocabulary(20000);
start();
let m = IMap(),
  l = List(),
  n = 0;
for (let i = 0; i < 600000; i++) {
  m = m.update(pick(words), 0, v => v + 1);
  l = l.size > 5000 ? l.set(rand(5000), i) : l.push(i);
  if (i % 10000 === 0) n += l.filter(v => v % 3 === 0).size + m.reduce((a, v) => a + v, 0);
}
done(n);
