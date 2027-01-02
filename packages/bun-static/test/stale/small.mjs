// A frame still has the address of an object that it will not read again. The heap stays at a few megabytes.
let weak;
const kept = [];
const ballast = Array.from({ length: 12_000 + process.argv.length }, (_, n) => [n]);
const calls = {
  make: () => (weak = new WeakRef({ count: 0 })),
  churn() {
    // These get old before they die, which makes for full collections.
    for (let n = 0; n < 200_000; n++) [kept[n % 5000]] = Array.from({ length: 100 }, () => ({ n }));
  },
};
function run(list) {
  const object = held.pop();
  [Array.isArray, Number.isNaN][list.length & 1](object, object, object, object, object, object);
  [calls.churn, calls.churn][list.length & 1]();
  console.log(weak.deref(), kept.length < ballast.length);
}
const held = process.argv.slice(0, 1).map(() => calls.make().deref());
setTimeout(run, 1, process.argv);
