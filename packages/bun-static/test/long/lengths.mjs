// Strings of all the lengths that are addresses too, at places that have seen objects.

const [from, to, step] = process.argv.slice(2).map(Number);
const objects = Array.from({ length: 16 }, (_, n) => {
  const o = Object.create(null);
  for (let k = 0; k < 40 + 9 * n; k++) o["k" + k] = k;
  return ((o.x = 1), delete o.k0, o);
});
const items = [
  ...objects,
  { x: 1 },
  new Map(),
  /x/,
  Promise.resolve(),
  new (class {
    x = 1;
  })(),
  "",
];
const read = n => +(items[n].x !== undefined) + +(items[n].then !== undefined) + +(items[n] instanceof Map);
const readAll = () => items.reduce((sum, _, n) => sum + read(n), 0);
for (let n = 0; n < 1000; n++) readAll();

const tail = "y".repeat(1000);
let text = "";
const last = items.length - 1;
let wrong = 0;
for (let length = from; length < to; length += step) {
  // A slice that leaves out much would be copied.
  if (length > text.length) text = Buffer.alloc(Math.min(to, length + 2 ** 26), "x").toString("latin1");
  if (length % 4096 === 0) wrong += +(readAll() !== 20);
  items[last] = text.slice(0, length);
  wrong += read(last) + +(items[last].length !== length);
  items[last] = tail + text.slice(1000, length);
  wrong += read(last) + +(items[last].length !== length);
}
console.log(wrong);
