// A place that goes by a symbol meets an object that it has not seen, where those that it has seen get their names at run time.
const tag = Symbol.for("tag"), rounds = process.env.DOUGH_PROFILE ? 2 : 5;
function make(names, value) { const o = {}; for (const name of names) o[name] = 1; o[tag] = value; return o; }
const first = o => o[tag], second = o => o[tag], third = (o, v) => void (o[tag] = v);
let sum = 0;
for (let round = 0; round < rounds; round++) {
  const usual = make(["a", "b"], 3), rare = make(round < 2 ? ["a", "b"] : ["c" + round, "tag", ""], 5);
  for (let i = 0; i < 40000; i++) {
    sum += first(i % 100 ? usual : rare);
    const o = i > 30000 && i % 100 === 0 ? rare : usual;
    third(o, i & 7);
    sum = (sum * 3 + second(o)) % 1000003;
  }
  console.log(sum, Reflect.ownKeys(rare).length);
}
