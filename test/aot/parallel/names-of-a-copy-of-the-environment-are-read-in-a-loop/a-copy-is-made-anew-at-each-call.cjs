process.env.MADE_UP_HOME = "/home/made-up";
process.env.MADE_UP_LEVEL = "warn";
const K = JSON.parse('["env"]');
let sum = 0;
function f(t) {
  process[K[0]] = { ...process.env };
  const laid = process.env;
  if (t % 5 === 2) delete laid.MADE_UP_LEVEL;
  let s = t;
  for (let i = 0; i < 20; i++) {
    s =
      (s * 31 +
        (process.env.MADE_UP_HOME === undefined ? 1 : 2) +
        ((process.env.MADE_UP_LEVEL || "info") === "info" ? 3 : 5)) %
      1000003;
  }
  return s;
}
const rounds = Number(process.argv[2] ?? 40);
for (let t = 0; t < rounds; t++) sum = (sum * 31 + f(t)) % 1000003;
console.log(sum);
