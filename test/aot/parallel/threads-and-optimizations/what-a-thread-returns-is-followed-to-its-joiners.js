// join() and asyncJoin() give the object that the function returned, and what is stored through one of them shows through the others.
// Env: BUN_JSC_useJSThreads=1
const make = count => ({ count, next: count ? make(count - 1) : null });
const first = new Thread(make, 3);
const second = new Thread(() => {
  first.join().next.count = "text";
  return 1.5;
});
console.log(second.join(), first.join().next.count + 1);
(await first.asyncJoin()).count = [7];
console.log(first.join().count + 1, first.join() === (await first.asyncJoin()));

const kept = { value: 1 };
const waits = new Thread(async () => (await null, kept));
(await waits.asyncJoin()).value += "a";
(await waits.join()).value += "b";
console.log(kept.value + 1);

const answer = { number: 1 };
(await new Thread(() => ({ then: resolve => resolve(answer) })).asyncJoin()).number = null;
console.log(answer.number, new Thread(() => {}).join(), new Thread(() => x => x + 1).join()("c"));

const thrown = { code: 1 };
const rejected = { reason: 1 };
try {
  new Thread(() => {
    throw thrown;
  }).join();
} catch (error) {
  error.code = "d";
}
await new Thread(() => Promise.reject(rejected)).asyncJoin().catch(error => (error.reason = "e"));
console.log(thrown.code + 1, rejected.reason + 1);

const shadowed = new Thread(() => 1);
shadowed.join = () => "own";
console.log(shadowed.join());
