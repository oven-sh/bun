// The frame of a method that is done by a script is found in a text that has been made up too.
const rows = Array.from({ length: 100 }, (_, i) => i), seen = new Set();
const look = () => seen.add(new Error().stack.split("\n").map(line => line.trim().split(" ")[1]).filter(name => name !== "reduce").slice(1, 4).join()).size;
const ways = Array.from({ length: 9 }, (_, k) => new Function("look", `return function way(t, it) { return t + it * ${k} + (it === 70 ? look() : 0); }`)(look));
let all = 0;
for (let k = 0; k < 12; k++) {
  const sum = new Function("a", "f", `${" ".repeat(k)}return a.reduce(f, 0);`);
  for (let i = 0; i < 60; i++) all += sum(rows, ways[i % ways.length]);
}
for (let k = 0; k < 12; k++) all += eval(`let s = ${k}; for (let i = 0; i < 60; i++) s += rows.reduce(ways[i % ways.length], 0); s`);
console.log(all, [...seen]);
