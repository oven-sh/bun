const count = +process.argv[2];
const ballast = Array.from({ length: count }, () => new Array(125e5).fill(count / 7));
function use(n) {
  const bytes = new Uint8Array(600 + (n % 7));
  bytes[n & 63] = n;
  return bytes[5];
}
const before = process.resourceUsage().maxRSS;
let sum = 0;
for (let n = 0; n < 1e7; n++) sum += use(n);
console.log(ballast.length, sum > 0, process.resourceUsage().maxRSS - before < 5e4);
