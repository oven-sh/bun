// @bun
// A chain of operators is compiled in a time that goes by its length, and one in parentheses is where it begins.
const spent = make => {
  const start = process.cpuUsage();
  make();
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
};
const grows = (n, make) => {
  const short = Math.min(spent(() => make(n)), spent(() => make(n + 1)));
  return spent(() => make(8 * n)) > 24 * short + 150;
};
for (const [before, unit] of [["", "a+"], ["a-", "1+"], ["0-", "1-"], ["`${a}`+", "1+"], ["0-", "(0-1)-"]])
  console.log(before + unit, grows(1500, n => new Function("a", "return " + before + unit.repeat(n) + "a")(1)));

const o = { valueOf: () => (console.log(/:(\d+:\d+)\)?$/.exec(new Error().stack.split("\n")[2])[1]), 4) };
for (const text of ["return (1 < 2 - o) | 1", "return (7 & 3\n+ o) + 7", "return 1 + (2 * o)", "return ((3 | o - 1) * 2) / 4"]) new Function("o", text)(o);
