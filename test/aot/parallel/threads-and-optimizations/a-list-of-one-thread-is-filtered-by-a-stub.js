// A function that touches nothing shared keeps the stubs of filter() and map(), though another calls them on a shared list.
// Flags: --aot-testing=AnalyzeSharing
// Env: BUN_JSC_useJSThreads=1
// STATISTIC: ArrayCallbacksRunByStubs >= 2
const shared = [];
function count(text) {
  let total = 0;
  const own = JSON.parse(text);
  if (!Array.isArray(own)) return 0;
  for (let i = 0; i < 1000; i++) total += own.filter(item => item.a > 3).length + own.map(item => item.a).length;
  return total;
}
const thread = new Thread(() => {
  for (let i = 0; i < 100; i++) shared.push([7]);
});
console.log(count(JSON.stringify([{ a: 1 }, { a: 5 }])));
console.log(shared.filter(item => item.length).length >= 0, shared.map(item => item[0]).length >= 0);
thread.join();
