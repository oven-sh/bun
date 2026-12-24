// Much of the heap is free, but in gaps. The arrays that follow only fit at its end, and most of them are garbage.
const [megabytes, rounds, links = 6e6] = process.argv.slice(2).map(Number);
let [chain, last] = [null, []];
for (let n = 0; n < links + rounds; n++) chain = { n, next: chain };
const short = Array.from({ length: 16 * megabytes }, (_, n) => new Array(8000).fill(n + 0.5));
for (let n = 1; n < short.length; n += 2) short[n] = short[0];
const long = [];
for (let n = 0; n < 100 * rounds; n++) if (((last = new Array(20000).fill(n + 0.5)), n % 100 === 0)) long.push(last);
console.log(chain.next.n, short.at(-2)[1], long.at(-1)[1], last[1]);
