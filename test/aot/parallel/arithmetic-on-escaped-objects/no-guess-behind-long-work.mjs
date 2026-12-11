// A wrong guess would repeat a search or a loop that came before it, so none is made there.
// STATISTIC: SpeculativeBodies >= 3
// STATISTIC: UnprovenOperandsGuarded = 0
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
const list = Array.from({ length: 100 }, (_, index) => index + 0.5);
function total() {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i];
  return sum;
}
const behindSearch = (rate, scale) => list.indexOf(99.5) * rate * scale;
const behindLoop = (rate, scale) => total() * rate * scale;
function each(values, visit) {
  for (let i = 0; i < values.length; i++) if (visit(values[i])) return i;
  return -1;
}
const behindInlinedLoop = (rate, scale) => each(list, value => value > 99) * rate * scale;
for (const scale of [1.5, "1.5"]) {
  console.log(unseen("apply")(behindSearch, null, [2, scale]), unseen("apply")(behindLoop, null, [2, scale]));
  console.log(unseen("apply")(behindInlinedLoop, null, [2, scale]));
}
