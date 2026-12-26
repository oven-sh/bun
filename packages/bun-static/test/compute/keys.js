// Counting keys and finding the first take no list, and remember how far they have got.
let seed = process.argv.length;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const count = o => Object.keys(o).length;
function first(o) {
  for (const key in o) return key;
}
function all(o) {
  const keys = [];
  for (const key in o) keys.push(key);
  return keys;
}

const symbol = Symbol("s");
const tables = [{}, {}];
let wrong = 0;
for (let step = 0; step < 30000; step++) {
  const at = random(20) ? 0 : 1;
  const [o, choice] = [tables[at], random(1000)];
  if (choice < 600) o["k" + random(90)] = step;
  else if (choice < 780) delete o["k" + random(90)];
  else if (choice < 970) delete o[first(o)];
  else if (choice < 980) o[random(5)] = step;
  else if (choice < 985) o[4000000000 + random(3)] = step;
  else if (choice < 990) o[symbol] = step;
  else if (choice < 996) delete o[symbol];
  else tables[at] = {};
  if (random(3) && (count(o) !== all(o).length || first(o) !== all(o)[0])) wrong++;
}
console.log(wrong, tables.map(count).join(), tables.map(first).join());

class Point {
  x = seed;
  y = 2;
}
const hidden = {};
for (let n = 0; n < 40; n++) hidden["h" + n] = n;
console.log(count(hidden), first(hidden));
Object.defineProperty(hidden, "h0", { enumerable: false });
const optional = { a: 1, b: seed };
delete optional.a;
const heir = Object.create({ above: seed });
for (const o of [hidden, optional, heir, new Point(), { b: 1, 3: 2 }, [1, , 3], "abc", 5, new Error("e"), new Map()])
  console.log(count(o), first(o));
try {
  count(seed ? null : {});
} catch (error) {
  console.log(error.name, first(null));
}

const byNumber = { 1: "one", 20: "twenty", name: "n" };
byNumber[seed % 2 ? 7 : 8] = "more";
console.log([0, -0, 1, 1.5, 7, 8, 20, -1, NaN].map(n => byNumber[n]).join());

const queue = {};
let total = 0;
for (let n = 0; n < 2e5 && !process.argv[2]; n++)
  queue["q" + (n % 500)] = total += count(queue) + (first(queue)?.length ?? 0);
console.log(total);

for (let n = 0, text = "✔"; n < 110; n += 9, text += "é12345678") console.log(text + n, n + text, `<${text}|${n}→`);

for (let n = 0; n < 70; n++) {
  const bytes = Buffer.from(Array.from({ length: n }, () => random(256)));
  console.log(bytes.toString("hex", 1), bytes.toString("base64"), bytes.toString("base64url", 2));
}
