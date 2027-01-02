// default
// Yarr takes far longer than the rest of this search.
const source =
  ".?\\s{0,20}[^x]?b?(?:(?<=[a ]*\\w\\w)|((?<=[^x]{1,60}\\w{1,60}x)[^x]{1,3})(?:[^x]{1,60}..*|[a ]{1,3}\\s)+([^x]a{1,3}[^x]+|(?=[ab]+?a{0,20})){1,3})+?\\w{1,60}x|!";
const pattern = new RegExp(source.repeat(process.argv.length - 1), "gm");
let least = Infinity;
for (let round = 0; round < 3; round++) {
  const start = process.cpuUsage().user;
  if (("a".repeat(8192) + "!").replace(pattern, "").length !== 8192) console.log("wrong");
  least = Math.min(least, process.cpuUsage().user - start);
}
console.log(least < 200e3 ? "done" : "slow");
