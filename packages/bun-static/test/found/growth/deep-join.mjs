// default, open, parts
const nested = (depth, count) => JSON.parse("[".repeat(depth) + "[[]],".repeat(count) + "0" + "]".repeat(depth));
function timeOf(list) {
  const start = process.cpuUsage().user;
  String(list);
  return process.cpuUsage().user - start;
}
const count = 200000 * process.argv.length;
if (timeOf(nested(3000, count)) > 3 * timeOf(nested(100, count)) + 1e5) console.log("slower with depth");
for (const target of [0, 63, 64, 65, 66, 150, 199]) {
  const chain = Array.from({ length: 200 }, (_, n) => [n]);
  chain.forEach((list, n) => list.push([["a"]], [["b"]], [["c"]], chain[n < 199 ? n + 1 : target]));
  if (String(chain[0]) !== chain.map((_, n) => n + ",a,b,c,").join("")) console.log("a cycle to", target);
}
console.log("done");
