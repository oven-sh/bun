// A burst that has read the field in the place of the shape word in front of its loop ends once another thread stores to it.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=SlimEveryLayout
// COUNTER: operationAOTPauseBurst >= 1
const link = (value, next) => ({ value: value | 0, next });
const head = link(1, null);
const turns = Array.from({ length: 1024 }, () => 0);
function spin(head, turns) {
  for (let i = 0; head.next === null; i = (i + 1) & 1023) turns[i] = (turns[i] + 1) | 0;
}
for (let n = 0; n < 20; n++) {
  head.next = null;
  turns[0] = 0;
  const thread = new Thread(() => spin(head, turns));
  while (turns[0] < 10);
  head.next = link(n, null);
  thread.join();
  console.log(head.next.value);
}
