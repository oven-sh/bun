// The stubs that run a simple callback in place of filter() and its like may go over the list twice. They are not for one that other threads change.
// Flags: --aot-testing=AnalyzeSharing
// Env: BUN_JSC_useJSThreads=1
// STATISTIC: ArrayCallbacksRunByStubs = 0
let current = [];
function run(text) {
  let wrong = 0;
  for (let i = 0; i < 3000; i++) {
    const list = current;
    if (!Array.isArray(list)) return -1;
    if (i % 3 === 0) wrong += list.filter(item => item).length > list.filter(item => item.a < item.b).length;
    else if (i % 3 === 1) wrong += list.map(item => item.a).length > list.reduce((sum, item) => sum + item.a, 0);
    else if (list.length < 600) for (let k = 0; k < 70; k++) list.push({ a: 1, b: 2 });
    // For a list of unknown contents, the methods are called and not copied in.
    if (i % 29 === 0) current = JSON.parse(text);
  }
  return wrong;
}
const threads = [1, 2, 3].map(() => new Thread(run, JSON.stringify([])));
console.log(run(JSON.stringify([])), ...threads.map(thread => thread.join()));
