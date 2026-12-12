// The compiler finds that the loop always breaks, so no edge leads back to its head.
// Env: BUN_JSC_useJSThreads=1
const table: any = Array.from([0.5, -1, 0.5, 7, 0.5, 4]);
let sum: number = 0;
function clear(start: number, unused: number): any {
  let index: any = start | 0;
  let left: number = 2;
  while (left-- >= 0) {
    table[index & 1] = 0;
    if (+sum !== index >>> 0) break;
  }
}
const thread = new Thread(() => {
  table.push(1);
});
console.log(clear(5, JSON.parse("3")));
thread.join();
console.log(table);
