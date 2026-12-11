// A pause reads the field in the place of the shape word again, as it does any other, and the burst goes on: it pauses about 48 times in each sum.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=SlimEveryLayout
// COUNTER: operationAOTPauseBurst >= 300
const link = (value, next) => ({ value: value | 0, next });
const head = link(1, link(2, null));
const list = Array.from({ length: 100000 }, (_, i) => i);
function sum(head, list) {
  let total = 0;
  for (let i = 0; i < list.length; i++) total = (total + list[i] + head.next.value) | 0;
  return total;
}
new Thread(() => {
  head.next = link(3, null);
  list.push(1);
}).join();
for (let n = 0; n < 10; n++) console.log(sum(head, list));
