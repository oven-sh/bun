// A variable that a plait assigns is counted on only later.
let chosen = x => x + 1;
const first = chosen, other = x => x + 100;
function use(x) {
  return chosen(x);
}
const ways = [x => first(x), use];
let sum = 0;
for (let i = 0; i < 20000; i++) sum += ways[process.env.STOPS_EARLY ? 1 : 0](i & 7);
console.log(sum);
if (process.env.STOPS_EARLY) process.exit(0);
for (let i = 0; i < 300000; i++) {
  chosen = i < 250000 ? first : other;
  sum += [].concat(i & 3).map(ways[i < 249990 ? 0 : 1])[0];
}
console.log(sum);
