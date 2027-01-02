// default, open, parts
const kept = [];
const record = {};
for (let n = 0; n < 5e6 * process.argv.length; n++) {
  const symbol = Symbol.for("s" + n);
  if (n % 10000 === 0) kept.push(symbol);
  if (n % 10000 === 1) record[symbol] = n;
}
kept.forEach((symbol, n) => {
  const [first, second, third] = [0, 1, 2].map(k => "s" + (10000 * n + k));
  if (symbol !== Symbol.for(first) || record[Symbol.for(second)] !== 10000 * n + 1) console.log("lost", n);
  if (Symbol.keyFor(Symbol.for(third)) !== third) console.log("mistook", n);
});
console.log("done");
