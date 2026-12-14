// A stub takes a getter that only reads a field for that field. It would count the elements to keep, and then keep more.
// Flags: --aot-testing=AnalyzeSharing
// Env: BUN_JSC_useJSThreads=1
// STATISTIC: ArrayCallbacksRunByStubs = 0
class Job {
  _on = false;
  get on() {
    return this._on;
  }
}
const job = { __proto__: Job.prototype, _on: false };
let stop = false;
const writer = new Thread(() => {
  while (!stop) job._on = !job._on;
});
function countHoles(text) {
  let holes = 0;
  const list = JSON.parse(text);
  if (!Array.isArray(list)) return -1;
  for (let i = 0; i < 2000; i++) list.push(job);
  for (let i = 0; i < 1000; i++) {
    const kept = list.filter(job => job.on);
    for (let k = 0; k < kept.length; k++) if (kept[k] === undefined) holes++;
  }
  return holes;
}
console.log(countHoles(JSON.stringify([])));
stop = true;
writer.join();
