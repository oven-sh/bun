// Keeps, drops and cuts strings of a few kilobytes, and checks all that it has kept.
const [count, rounds] = [+process.argv[2], +process.argv[3]];
let seed = 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const fillers = ["abcdefg", "abcde\u3042g"].map(piece => piece.repeat(10000));
const SIZES = [2030, 2100, 2800, 4090, 4200, 5000, 8200, 9000, 13000, 17000, 26000, 33000, 65500];

function make(n) {
  const filler = fillers[+!below(5)];
  const middle = filler.slice(0, SIZES[below(SIZES.length)] + below(40));
  const way = below(4);
  if (way === 0) return [n, middle, n].join(":");
  if (way === 1) return `${n}:${middle}:${n}`.toUpperCase();
  if (way === 2) return JSON.parse(JSON.stringify(`${n}:${middle}\n:${n}`));
  let text = n + ":";
  for (let at = 0; at < middle.length; at += 700) text += middle.slice(at, at + 700);
  return text + ":" + n;
}
function digest(text) {
  let sum = text.length + text.lastIndexOf(":");
  for (let at = text.length - 1; at >= 0; at -= 97) sum = (sum * 31 + text.charCodeAt(at)) | 0;
  return sum;
}

const [all, digests] = [[], []];
const check = n => digest(all[n]) === digests[n] || console.log("changed", n);
for (let n = 0; n < count; n++) (all.push(make(n)), digests.push(digest(all[n])));
for (let round = 0; round < rounds; round++) {
  for (let step = 0; step < count; step++) {
    const [n, way] = [below(count), round % 4 === 2 ? 0 : below(8)];
    check(n);
    all[n] = way === 0 ? "" : way === 1 ? all[n].slice(-100) : way === 2 ? all[n] + "more" : make(step);
    digests[n] = digest(all[n]);
  }
  await new Promise(resolve => setTimeout(resolve, +(process.argv[4] ?? 1)));
  for (let n = 0; n < count; n++) check(n);
}
console.log(digests.reduce((a, b) => a ^ b));
