// A chain of comparisons holds one text twice: written, and worked out by the build.
// STATISTIC: LiteralChainsSwitched >= 1
function count(list) {
  let n = 0;
  for (const x of list) {
    if (x === "ab") n += 1;
    else if (x === "AB".toLowerCase()) n += 10;
    else if (x === "cd") n += 100;
  }
  return n;
}
console.log(count(JSON.parse('["ab","cd",3]')));
