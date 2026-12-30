// A merge of two short lists makes no call to prefetch their strings.
// Flags: --compile-exec-argv=--useJSThreads
// STATISTIC: ArraysPrefetchedByLoops >= 1
// COUNTER: operationAOTPrefetchElements = 0
function countCommon(a, b) {
  let count = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] < b[j]) i++;
    else if (a[i] > b[j]) j++;
    else (count++, i++, j++);
  }
  return count;
}
const lists = (process.env.INPUT ?? "ab cd ef,ab ef gh,cd gh ij").split(",").map(line => line.split(" "));
for (const a of lists) console.log(lists.map(b => countCommon(a, b)).join());
