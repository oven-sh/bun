// default, parts
const one = process.argv.length - 1;
const made = (source, flags) => new RegExp(source + "|z{" + one + "}", flags);
function timeOf(run) {
  let least = Infinity;
  for (let round = 0; round < 3; round++) {
    const start = process.cpuUsage().user;
    run();
    least = Math.min(least, process.cpuUsage().user - start);
  }
  return least;
}
function check(pattern, text, removed, microseconds) {
  const time = timeOf(
    () => text.length - text.replace(pattern, "").length === removed || console.log("wrong", pattern.source),
  );
  if (time > microseconds) console.log("slow", pattern.source);
}
// Each of many short searches goes back a lot.
check(
  made("(?:\\s{0,20}(?:.?)+?|(?:a*|b{1,60}a{1,3}){1,60}a+?)+?a*?(?!\\w*.)a*?bx|a", "g"),
  "ab".repeat(64) + "\n!\nx",
  64,
  150e3,
);
// Every match has a text that comes late, or not at all.
const runs = ("a".repeat(300) + "!\n").repeat(6000 * one);
const late = /^b|(a?a{0,20}\w*|(?:\w*?a{0,20}\w)+?){2}(?:(\w*[ab]\w*?)+|c)!x/g;
check(late, "b" + runs, 1, 600e3);
check(late, "-" + runs + "ab!x", 4, 600e3);
// The text is too long for a table of what has failed.
const words = ("a".repeat(40) + "!").repeat(3200 * one) + "x";
check(
  /^c(?:\w+?(?:[a ]?\w+){1,3})+?b|.{0,20}(?<=a)a[ab]{1,3}\w{0,20}(?:\b.{0,20}(?<=a\w.{1,60}x))\w?[xy]/gm,
  words,
  0,
  8e6,
);
console.log("done");
